#!/usr/bin/env node

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { desktop, diagnosticFailures, lspHealth, validateScenario, previewRead, settledText, classifyRuntimeErrors, hostCrashes, pollUntil, scriptProvenance, stopDesktop, stopWindowsTree, ensurePreviewVisible } from "../../../skills/drive-vscode-web/desktop.mjs";
import { serverRows, serversFrom } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { partitionConsole } from "../../../skills/drive-web-editor/driver.mjs";
import { runOnce } from "../../../skills/drive-vscode-web/pacing.mjs";
import { SCRATCH_NAME } from "../../../skills/drive-web-editor/scratch-locations.mjs";
import { SYSTEM_TEMP_VARIABLE, checkoutRoot, systemTemp } from "../../../skills/drive-web-editor/worktree-temp.mjs";
import {
  DEFAULT_SETTLE_S,
  LOOPBACKS,
  PORT_SCAN,
  QUALITIES,
  READ_ALLOWANCE_S,
  WORKBENCH_CONSOLE_NOISE,
  READY_POLL_MS,
  REBUILD_STEPS,
  SETTLE,
  SETTLE_FLOOR_S,
  SOURCE_SKIP,
  STAMP_NAME,
  TOP_ROW,
  VIEWPORT,
  aliasWorkbenchCss,
  buildFreshness,
  buildRule,
  caretOnPage,
  checkBuild,
  cursorAt,
  cursorOnWord,
  dataLayout,
  downloadLockPath,
  takeDownloadLock,
  diagnosticsOnPage,
  diagnosticsOutcome,
  editorOpened,
  extensionOnPage,
  hoverImageFailure,
  hoverOnPage,
  isSettled,
  launchPlan,
  liveDeps,
  locateWord,
  nearestDirMtime,
  normalizeMonacoText,
  pageSources,
  parseFlags,
  portBase,
  portFree,
  rebuildCommand,
  rebuildPageFunctions,
  recordFile,
  settleState,
  sharedBuildUsers,
  sourceFiles,
  selfStopArgs,
  spawnServer,
  stampGap,
  status,
  unpackedCommit,
  missingBuildEntries,
  BUILD_ENTRY_FILES,
  up,
  usableReading,
  verify,
  waitReady,
  withWorkbench,
  wordOnPage,
} from "../../../skills/drive-vscode-web/driver.mjs";

const FIXTURE_ROOT = path.parse(process.cwd()).root;
const REPO = path.resolve(import.meta.dirname, "..", "..", "..", "..");

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

class Refusal extends Error {}
const refuses = (promise, re) =>
  assert.rejects(promise, (err) => {
    assert.ok(err instanceof Refusal, `not a refusal: ${err.stack}`);
    assert.match(err.message, re);
    return true;
  });

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "drive-vscode-web-"));
const build = (name) => {
  const dir = path.join(scratch, name, "out", "vs", "workbench");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

await check("the alias is written where the build ships only the internal stylesheet, by a copy to a temporary name and a rename into place", () => {
  const dir = build("vscode-web-stable-aaa");
  fs.writeFileSync(path.join(dir, "workbench.web.main.internal.css"), "body{}");
  const calls = [];
  const io = {
    ...fs,
    copyFileSync: (from, to) => {
      calls.push(["copy", from, to]);
      fs.copyFileSync(from, to);
    },
    renameSync: (from, to) => {
      calls.push(["rename", from, to]);
      fs.renameSync(from, to);
    },
  };
  const result = aliasWorkbenchCss(scratch, io);
  assert.deepEqual(result.aliased, [dir]);
  const linked = path.join(dir, "workbench.web.main.css");
  assert.equal(fs.readFileSync(linked, "utf8"), "body{}");
  assert.equal(calls.length, 2, `two file system calls, not ${calls.length}`);
  assert.equal(calls[0][0], "copy");
  assert.notEqual(calls[0][2], linked, "the copy is written straight to the name the page loads");
  assert.deepEqual(calls[1], ["rename", calls[0][2], linked]);
  assert.ok(!fs.existsSync(calls[0][2]), "the temporary copy is renamed away");
});

await check("a build that already has the linked stylesheet at full size is left alone and reported as present", () => {
  const dir = build("vscode-web-stable-bbb");
  fs.writeFileSync(path.join(dir, "workbench.web.main.internal.css"), "internal");
  fs.writeFileSync(path.join(dir, "workbench.web.main.css"), "8 bytes!");
  const result = aliasWorkbenchCss(scratch);
  assert.ok(result.present.includes(dir));
  assert.ok(!result.aliased.includes(dir));
  assert.equal(fs.readFileSync(path.join(dir, "workbench.web.main.css"), "utf8"), "8 bytes!");
});

await check("a truncated alias is written again", () => {
  const dir = build("vscode-web-stable-ddd");
  fs.writeFileSync(path.join(dir, "workbench.web.main.internal.css"), "body{color:red}");
  fs.writeFileSync(path.join(dir, "workbench.web.main.css"), "");
  const result = aliasWorkbenchCss(scratch);
  assert.ok(result.aliased.includes(dir), "a zero-byte copy is not present");
  assert.equal(fs.readFileSync(path.join(dir, "workbench.web.main.css"), "utf8"), "body{color:red}");
});

await check("a second run touches nothing: every build is present, none aliased", () => {
  const result = aliasWorkbenchCss(scratch);
  assert.deepEqual(result.aliased, []);
  assert.equal(result.present.length, 3);
});

await check("a directory laid out like a build but not named as one, and a build still downloading, are skipped", () => {
  const stray = path.join(scratch, "a-served-project", "out", "vs", "workbench");
  fs.mkdirSync(stray, { recursive: true });
  fs.writeFileSync(path.join(stray, "workbench.web.main.internal.css"), "not a build");
  build("vscode-web-stable-ccc");
  const result = aliasWorkbenchCss(scratch);
  assert.deepEqual(result.aliased, []);
  assert.equal(result.present.length, 3);
  assert.ok(!fs.existsSync(path.join(stray, "workbench.web.main.css")), "the stray directory got an alias");
});

await check("a data directory that does not exist yet aliases nothing and does not throw", () => {
  const result = aliasWorkbenchCss(path.join(scratch, "missing"));
  assert.deepEqual(result, { aliased: [], present: [] });
});

await check("unpackedCommit reads the commit of a build whose download completed, and nothing else", () => {
  const commit = "a".repeat(40);
  fs.mkdirSync(path.join(scratch, `vscode-web-stable-${"b".repeat(40)}`), { recursive: true });
  assert.equal(unpackedCommit(scratch), null);
  fs.mkdirSync(path.join(scratch, `vscode-web-stable-${commit}`), { recursive: true });
  fs.writeFileSync(path.join(scratch, `vscode-web-stable-${commit}`, "version"), `vscode-web-stable-${commit}`);
  assert.equal(unpackedCommit(scratch), commit);
  assert.equal(unpackedCommit(path.join(scratch, "missing")), null);
});

await check("missingBuildEntries names the workbench entry files a build with only its version file lacks, and none once they are there", () => {
  const commit = "d".repeat(40);
  const dir = path.join(scratch, `vscode-web-stable-${commit}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "version"), `vscode-web-stable-${commit}`);
  assert.deepEqual(missingBuildEntries(scratch, commit), { dir, missing: BUILD_ENTRY_FILES });
  fs.mkdirSync(path.dirname(path.join(dir, BUILD_ENTRY_FILES[0])), { recursive: true });
  fs.writeFileSync(path.join(dir, BUILD_ENTRY_FILES[0]), "x");
  assert.deepEqual(missingBuildEntries(scratch, commit), { dir, missing: [BUILD_ENTRY_FILES[1]] }, "a build with the script but not the stylesheet is still incomplete");
  for (const f of BUILD_ENTRY_FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), "x");
  }
  assert.deepEqual(missingBuildEntries(scratch, commit), { dir, missing: [] });
});

await check("sharedBuildUsers names the other worktrees' records that still stand and serve from the directory, whatever the path's case", async () => {
  const dir = path.join(scratch, "data", "builds", "stable");
  const records = [
    { worktree: "a", pid: 1, builds: dir, url: "u1" },
    { worktree: "b", pid: 2, builds: dir.toUpperCase(), url: "u2" },
    { worktree: "c", pid: 3, builds: path.join(scratch, "data", "builds", "insiders") },
    { worktree: "d", pid: 4, builds: dir },
    { worktree: "e", builds: dir },
    null,
  ];
  const asked = [];
  const stands = async (r) => {
    asked.push(r.worktree);
    return r.pid !== 4;
  };
  assert.deepEqual((await sharedBuildUsers(records, dir, stands)).map((r) => r.worktree), ["a", "b"]);
  assert.deepEqual(asked, ["a", "b", "d"], "only a record with a pid on the directory is asked whether it stands");
  assert.deepEqual(await sharedBuildUsers(records, path.join(scratch, "data", "builds"), stands), [], "the parent of a quality directory is not that directory");
});

const repo = path.join(scratch, "repo");
const ext = path.join(repo, "vscode-sparkdown");
const packages = path.join(repo, "packages");
const T0 = Date.now() - 600_000;
const at = (file, ms, content = "x") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  fs.utimesSync(file, new Date(ms), new Date(ms));
};
const touch = (file, ms) => fs.utimesSync(file, new Date(ms), new Date(ms));
for (const f of ["src/extension.ts", "src/deep/a.ts", "language/sparkdown.language-config.json", "webviews/game-webview/game-webview.ts", "webviews/game-webview/package.json", "webviews/sharedBuildOptions.mjs", "data/cheatsheet.css", "data/fonts/a.ttf"]) at(path.join(ext, f), T0 - 5000);
for (const f of ["sparkdown/src/a.ts", "sparkdown/language/sparkdown.language-grammar.json", "sparkdown-language-server/src/b.ts", "no-src/package.json"]) at(path.join(packages, f), T0 - 5000);
for (const f of ["out/extension.js", "out/workers/sparkdown-language-server.js", "out/workers/sparkdown-screenplay-pdf.js", "out/workers/x.js.map", "out/webviews/game-webview.js", "out/data/cheatsheet.css"]) at(path.join(ext, f), T0);
const ruleOf = () => buildRule(ext, packages);
const filesOf = (root) => sourceFiles([root]);
const relOf = (g) => path.relative(ext, g.artifact).replaceAll("\\", "/");
const staleNames = (groups) => buildFreshness(groups, filesOf).stale.map(relOf);
const pkgSrc = [path.join(packages, "sparkdown", "src"), path.join(packages, "sparkdown-language-server", "src")];
const pkgLang = [path.join(packages, "sparkdown", "language")];
const [LS_BUILD, SELF] = REBUILD_STEPS;

await check("the served build rule names the outputs checked for freshness and their rebuild steps", () => {
  const groups = ruleOf();
  const by = Object.fromEntries(groups.map((g) => [relOf(g), g]));
  assert.deepEqual(Object.keys(by).sort(), ["out/data/cheatsheet.css", "out/extension.js", "out/workers/sparkdown-language-server.js"], "webviews, the presence-only PDF worker and data subdirectories are outside served freshness checks");
  assert.deepEqual(by["out/extension.js"].sources, [path.join(ext, "src"), path.join(ext, "language"), ...pkgSrc, ...pkgLang]);
  assert.deepEqual(by["out/workers/sparkdown-language-server.js"].sources, [...pkgSrc, ...pkgLang]);
  assert.deepEqual(by["out/data/cheatsheet.css"].sources, [path.join(ext, "data", "cheatsheet.css")]);
  assert.deepEqual(by["out/extension.js"].steps, [SELF]);
  assert.deepEqual(by["out/workers/sparkdown-language-server.js"].steps, [LS_BUILD, SELF]);
  assert.deepEqual(by["out/data/cheatsheet.css"].steps, [SELF]);
  assert.deepEqual(REBUILD_STEPS, ["npm run build:sparkdown-language-server", "node scripts/esbuild.ts"]);
  const bare = buildRule(path.join(scratch, "nowhere"), packages);
  assert.deepEqual(bare.map((g) => path.basename(g.artifact)), ["extension.js", "sparkdown-language-server.js"], "the extension bundle and the language server are required even before a first build");
  assert.throws(() => buildRule(ext, path.join(scratch, "nowhere")), /holds no package with a src directory/, "a packages directory with no package source is refused rather than guarded by nothing");
});

await check("desktop freshness includes the Game Preview runtime, workers and webviews", async () => {
  const groups = buildRule(ext, packages, fs, "desktop");
  assert.ok(groups.some(g => relOf(g) === "out/webviews/game-webview.js"));
  assert.ok(groups.some(g => relOf(g) === "out/workers/sparkdown-screenplay-pdf.js"));
  const game = groups.find(g => relOf(g) === "out/webviews/game-webview.js");
  assert.ok(game.sources.includes(path.join(packages, "sparkdown", "src")));
  assert.equal(rebuildCommand([game]), "cd vscode-sparkdown && npm run build");
  touch(path.join(ext, "webviews/game-webview/game-webview.ts"), T0 + 100);
  assert.ok(staleNames(groups).includes("out/webviews/game-webview.js"));
  touch(path.join(ext, "webviews/game-webview/game-webview.ts"), T0 - 5000);
  touch(path.join(ext, "webviews/sharedBuildOptions.mjs"), T0 + 100);
  assert.ok(staleNames(groups).includes("out/webviews/game-webview.js"), "a build options file shared by the webview configs feeds every webview bundle");
  touch(path.join(ext, "webviews/sharedBuildOptions.mjs"), T0 - 5000);
  const missing = buildFreshness(groups, filesOf).missing;
  assert.ok(missing.includes(path.join(ext, "out/webviews/inspector-webview.js")));
  const { runtimeBuilders } = await import("../../../../vscode-sparkdown/scripts/f5.mjs");
  const built = runtimeBuilders.filter(([dir]) => dir.startsWith("vscode-sparkdown/webviews/")).map(([dir]) => `out/webviews/${path.basename(dir)}.js`);
  const required = groups.map(relOf).filter(name => name.startsWith("out/webviews/"));
  assert.deepEqual(required.sort(), built.sort(), "desktop freshness requires exactly the webviews the extension builds");
});

for (const configRelative of [
  "packages/spark-web-player/tsconfig.json",
  "packages/sparkdown-language-server/tsconfig.json",
  "packages/sparkdown-screenplay-pdf/tsconfig.json",
  "vscode-sparkdown/tsconfig.json",
  "vscode-sparkdown/webviews/game-webview/tsconfig.json",
]) {
  await check(`desktop freshness refuses unchanged outputs after changing ${configRelative}`, () => {
    const configRepo = path.join(scratch, "consumed-config", configRelative.replaceAll("/", "-"));
    console.log("Scratch freshness fixture: " + configRepo);
    const configExt = path.join(configRepo, "vscode-sparkdown");
    const configPackages = path.join(configRepo, "packages");
    const configFile = path.join(configRepo, configRelative);
    const originalConfig = JSON.stringify({ compilerOptions: { useDefineForClassFields: true } });
    at(path.join(configPackages, "spark-web-player/src/Player.ts"), T0 - 10000, "export class Player { scene = 'known'; }");
    at(path.join(configExt, "src/extension.ts"), T0 - 10000, "export const active = true;");
    at(configFile, T0 - 10000, originalConfig);
    const groups = buildRule(configExt, configPackages, fs, "desktop");
    for (const group of groups) at(group.artifact, T0, "original runtime");
    const configDeps = { repoRoot: configRepo, extDir: configExt, packagesDir: configPackages, surface: "desktop", die(message) { throw new Refusal(message); } };
    const configStamp = path.join(configExt, "out/.drive-vscode-desktop-build.json");
    const accepted = checkBuild(configDeps);
    const stamped = fs.readFileSync(configStamp, "utf8");
    assert.equal(accepted.artifacts, 6);
    touch(configFile, T0 + 10000);
    assert.deepEqual(checkBuild(configDeps), accepted);
    assert.equal(fs.readFileSync(configStamp, "utf8"), stamped);
    at(configFile, T0 + 20000, JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }));
    assert.throws(() => checkBuild(configDeps), err => err instanceof Refusal && /older than/.test(err.message), "a consumed tsconfig changed but every runtime artifact is still the accepted old build");
    assert.equal(fs.readFileSync(configStamp, "utf8"), stamped, "refusal must preserve the accepted config/artifact identities");
    at(path.join(configExt, "out/extension.js"), T0 + 30000, "rebuilt extension");
    assert.throws(() => checkBuild(configDeps), err => err instanceof Refusal && /older than/.test(err.message));
    for (const group of groups) at(group.artifact, T0 + 30000, "rebuilt runtime");
    assert.equal(checkBuild(configDeps).artifacts, 6, "outputs rebuilt after the changed configuration remain usable");
    assert.equal(JSON.parse(fs.readFileSync(configStamp, "utf8")).sources[configRelative], createHash("sha1").update(fs.readFileSync(configFile)).digest("hex"));
  });
}

if (process.platform === "win32") {
  await check("desktop refuses oversized Windows evidence before creating the output directory", async () => {
    const out = path.join(scratch, "a".repeat(160));
    await assert.rejects(
      desktop(["--mode", "full", "--code", "unused.exe", "--out", out, "--timeout", "0"]),
      /Windows.*260.*shorter --out/,
    );
    assert.equal(fs.existsSync(out), false);
  });
  await check("desktop refuses an oversized Windows system temp folder before allocating evidence", async () => {
    const temp = path.join(scratch, "default-".padEnd(125 - scratch.length - 1, "a"));
    fs.mkdirSync(temp);
    const original = process.env[SYSTEM_TEMP_VARIABLE];
    try {
      process.env[SYSTEM_TEMP_VARIABLE] = temp;
      await assert.rejects(
        desktop(["--mode", "full", "--code", "unused.exe", "--timeout", "0"]),
        /Windows.*260.*shorter --out.*122 characters/,
      );
      assert.deepEqual(fs.readdirSync(temp), []);
    } finally {
      if (original === undefined) delete process.env[SYSTEM_TEMP_VARIABLE];
      else process.env[SYSTEM_TEMP_VARIABLE] = original;
    }
  });
} else {
  console.log("SKIP: desktop Windows evidence path limit requires Windows");
}

await check("desktop without --out runs from a checkout too long to hold its profile", () => {
  const short = fs.mkdtempSync(path.join(systemTemp(), "desktop-default-"));
  try {
    const checkout = path.join(short, "c".repeat(Math.max(1, 110 - short.length - 1)));
    const temp = path.join(short, "t");
    fs.mkdirSync(temp);
    for (const dir of [".agents/skills/drive-vscode-web", ".agents/skills/drive-web-editor", ".agents/scripts", "scripts"]) fs.cpSync(path.join(checkoutRoot, dir), path.join(checkout, dir), { recursive: true });
    fs.copyFileSync(path.join(checkoutRoot, "package.json"), path.join(checkout, "package.json"));
    const run = spawnSync(process.execPath, [path.join(checkout, ".agents/skills/drive-vscode-web/driver.mjs"), "desktop", "--mode", "full", "--code", "unused.exe", "--timeout", "0"], { cwd: checkout, env: { ...process.env, [SYSTEM_TEMP_VARIABLE]: temp }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
    assert.match(run.stderr, /--timeout must be/, run.stderr);
    assert.equal(fs.readdirSync(temp).filter((name) => SCRATCH_NAME.test(name) && name.startsWith("impower-desktop-")).length, 1, "the evidence folder is not in the system temp folder under a name clean-worktrees expires");
    assert.deepEqual(fs.readdirSync(path.join(checkout, ".tmp")).filter((name) => name.startsWith("impower-")), []);
  } finally {
    fs.rmSync(short, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

await check("a pacing run keeps its VS Code profile in the system temp folder, however long the report folder is, and removes it", async () => {
  const project = path.join(scratch, "pacing-project");
  const evidence = path.join(scratch, "report".padEnd(40, "r"), "run-1");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ type: "commonjs" }));
  fs.writeFileSync(path.join(project, "index.js"), 'require("node:fs").writeFileSync(require("node:path").join(__dirname, "args.json"), JSON.stringify(process.argv)); setTimeout(() => {}, 60_000);');
  const run = await runOnce({ code: process.execPath, timeout: 3000 }, { project, file: "main.sd", line: 1 }, evidence);
  const args = JSON.parse(fs.readFileSync(path.join(project, "args.json"), "utf8"));
  const profile = args[args.indexOf("--user-data-dir") + 1];
  assert.equal(path.dirname(profile), path.resolve(systemTemp()));
  assert.ok(SCRATCH_NAME.test(path.basename(profile)), profile);
  assert.ok(!fs.existsSync(profile), `${profile} is still there`);
  assert.equal(run.stopped, true, run.failed.join("; "));
});

await check("desktop rejects unexpected diagnostics but accepts the exact expected message and source", () => {
  const diagnostic = { file: path.join(repo, "project/main.sd"), message: "Unknown asset", severity: "warning", source: "sparkdown", line: 4 };
  const expectation = { ...diagnostic, file: "project/main.sd" };
  assert.deepEqual(diagnosticFailures([diagnostic], [expectation], repo), { unexpected: [], missing: [] });
  assert.equal(diagnosticFailures([diagnostic], [], repo).unexpected.length, 1);
  assert.equal(diagnosticFailures([{ ...diagnostic, source: "other" }], [expectation], repo).unexpected.length, 1);
  assert.equal(diagnosticFailures([], [expectation], repo).missing.length, 1);
  const health = lspHealth("[Trace] Received response 'textDocument/semanticTokens/full - (1)' in 20ms.\n[Trace] Received response 'textDocument/semanticTokens/range - (2)' in 20ms. Request failed: Cannot assign to read only property 'name' (-32603).\n[Error] Request textDocument/semanticTokens/range failed.");
  assert.equal(health.semanticResponses.length, 2);
  assert.equal(health.semanticResponses[1].failed, true);
  assert.equal(health.failed.length, 2);
  assert.throws(() => validateScenario({ file: "main.sd", expectedDiagnostics: [] }), /interaction/);
  const playable = { file: "main.sd", expectedDiagnostics: [], preview: { text: "First.", steps: [{ selector: "#game", text: "Hello." }] } };
  validateScenario(playable);
  validateScenario({ ...playable, ending: { badge: "Story ran out", restartText: "First." } });
  assert.throws(() => validateScenario({ ...playable, ending: { badge: "Story ran out" } }), /ending check/);
});

await check("the rebuild command runs the steps of the artifacts named, each once, the language server's build before the extension's script", () => {
  const by = Object.fromEntries(ruleOf().map((g) => [relOf(g), g]));
  assert.equal(rebuildCommand([by["out/extension.js"]]), `cd vscode-sparkdown && ${SELF}`);
  assert.equal(rebuildCommand([by["out/data/cheatsheet.css"], by["out/extension.js"]]), `cd vscode-sparkdown && ${SELF}`);
  assert.equal(rebuildCommand([by["out/extension.js"], by["out/workers/sparkdown-language-server.js"]]), `cd vscode-sparkdown && ${LS_BUILD} && ${SELF}`);
  assert.equal(rebuildCommand([by["out/workers/sparkdown-language-server.js"]]), `cd vscode-sparkdown && ${LS_BUILD} && ${SELF}`);
});

await check("every artifact is fresh when no source is newer, and a copied artifact with its source's time to the millisecond is fresh", () => {
  assert.deepEqual(staleNames(ruleOf()), []);
  at(path.join(ext, "data", "cheatsheet.css"), T0);
  assert.deepEqual(staleNames(ruleOf()), []);
  fs.utimesSync(path.join(ext, "data", "cheatsheet.css"), T0 / 1000 + 0.0009, T0 / 1000 + 0.0009);
  assert.deepEqual(staleNames(ruleOf()), [], "a source a fraction of a millisecond newer than its copy");
  fs.utimesSync(path.join(ext, "data", "cheatsheet.css"), T0 / 1000 + 0.005, T0 / 1000 + 0.005);
  assert.deepEqual(staleNames(ruleOf()), ["out/data/cheatsheet.css"], "a source five milliseconds newer");
  at(path.join(ext, "data", "cheatsheet.css"), T0);
});

await check("a source newer than its artifact makes that artifact stale, and only the artifacts it feeds", () => {
  at(path.join(ext, "src", "deep", "a.ts"), T0 + 5000);
  assert.deepEqual(staleNames(ruleOf()), ["out/extension.js"]);
  at(path.join(ext, "src", "deep", "a.ts"), T0 - 5000);
  at(path.join(ext, "language", "sparkdown.language-config.json"), T0 + 5000);
  assert.deepEqual(staleNames(ruleOf()), ["out/extension.js"], "the extension's language configuration is bundled into the extension");
  at(path.join(ext, "language", "sparkdown.language-config.json"), T0 - 5000);
  at(path.join(packages, "sparkdown-language-server", "src", "b.ts"), T0 + 5000);
  assert.deepEqual(staleNames(ruleOf()).sort(), ["out/extension.js", "out/workers/sparkdown-language-server.js"], "a package feeds both bundles");
  const { stale } = buildFreshness(ruleOf(), filesOf);
  assert.equal(path.basename(stale[0].source), "b.ts");
  assert.deepEqual(stale[0].newer.map((f) => path.basename(f.path)), ["b.ts"]);
  at(path.join(packages, "sparkdown-language-server", "src", "b.ts"), T0 - 5000);
  at(path.join(packages, "sparkdown", "language", "sparkdown.language-grammar.json"), T0 + 5000);
  assert.deepEqual(staleNames(ruleOf()).sort(), ["out/extension.js", "out/workers/sparkdown-language-server.js"], "a regenerated grammar is bundled into both");
  at(path.join(packages, "sparkdown", "language", "sparkdown.language-grammar.json"), T0 - 5000);
  at(path.join(ext, "webviews", "game-webview", "game-webview.ts"), T0 + 5000);
  assert.deepEqual(staleNames(ruleOf()), [], "a webview source feeds nothing the driver shows");
  at(path.join(ext, "webviews", "game-webview", "game-webview.ts"), T0 - 5000);
});

await check("a missing artifact is reported as missing, through the file system handed in", () => {
  fs.rmSync(path.join(ext, "out", "data", "cheatsheet.css"));
  const { missing, stale } = buildFreshness(ruleOf(), filesOf);
  assert.deepEqual(missing.map((p) => path.basename(p)), ["cheatsheet.css"]);
  assert.deepEqual(stale, []);
  at(path.join(ext, "out", "data", "cheatsheet.css"), T0);
  const gone = buildFreshness(ruleOf(), filesOf, { statSync: () => { throw new Error("ENOENT"); } });
  assert.equal(gone.missing.length, 3, "the artifacts were read through the module's own file system, not the one handed in");
  assert.ok(ruleOf().find((g) => g.artifact.endsWith("cheatsheet.css")).copied, "a copy under out/data is not marked as one");
  assert.ok(!ruleOf().find((g) => g.artifact.endsWith("extension.js")).copied);
});

await check("nearestDirMtime is the time of the directory holding the file, or of the nearest one still there, and null when none is up to the top", () => {
  const dir = path.join(packages, "sparkdown", "src", "deep");
  fs.mkdirSync(dir, { recursive: true });
  fs.utimesSync(dir, new Date(T0 - 7000), new Date(T0 - 7000));
  fs.utimesSync(path.join(packages, "sparkdown", "src"), new Date(T0 - 8000), new Date(T0 - 8000));
  assert.equal(nearestDirMtime(path.join(dir, "gone.ts"), repo), T0 - 7000);
  assert.equal(nearestDirMtime(path.join(dir, "gone", "deeper", "gone.ts"), repo), T0 - 7000, "a removed subtree is dated by the directory it went from");
  assert.equal(nearestDirMtime(path.join(scratch, "nowhere", "a.ts"), path.join(scratch, "nowhere")), null);
  fs.rmSync(dir, { recursive: true });
});

await check("every directory in the skip list, test files, links and the unreadable are not sources", () => {
  assert.deepEqual(SOURCE_SKIP, ["node_modules", "dist", "out", "__snapshots__", "tests", "__tests__"]);
  const src = path.join(packages, "sparkdown", "src");
  for (const d of SOURCE_SKIP) at(path.join(src, d, "newer.ts"), T0 + 5000);
  at(path.join(src, "deep", "c.test.ts"), T0 + 5000);
  at(path.join(src, "deep", "c.test.snap"), T0 + 5000);
  fs.symlinkSync(path.join(scratch, "nowhere"), path.join(src, "dangling"), "junction");
  fs.symlinkSync(path.join(ext, "webviews"), path.join(src, "linked"), "junction");
  fs.utimesSync(path.join(src, "linked"), new Date(T0 + 5000), new Date(T0 + 5000));
  assert.deepEqual(staleNames(ruleOf()), []);
  assert.deepEqual(sourceFiles([src]).map((f) => path.basename(f.path)).sort(), ["a.ts"]);
  assert.deepEqual(sourceFiles([path.join(src, "absent")]), []);
  for (const d of SOURCE_SKIP) fs.rmSync(path.join(src, d), { recursive: true });
});

await check("the stamp covers a build when the artifacts, the source set and the content of every newer source are the ones stamped", () => {
  const artifacts = { "out/extension.js": { size: 1, mtimeMs: T0 }, "out/workers/x.js": { size: 2, mtimeMs: T0 } };
  const sources = ["packages/a/src/a.ts", "vscode-sparkdown/src/b.ts"];
  const stamp = { artifacts: { ...artifacts }, sources: { "packages/a/src/a.ts": "sha-a", "vscode-sparkdown/src/b.ts": "sha-b" } };
  assert.equal(stampGap(stamp, artifacts, sources, [{ rel: "packages/a/src/a.ts", sha: "sha-a" }]), null, "a file restored with its stamped content");
  assert.equal(stampGap(stamp, artifacts, sources, []), null, "the same artifacts, nothing newer");
  assert.deepEqual(stampGap(stamp, artifacts, sources, [{ rel: "packages/a/src/a.ts", sha: "sha-a2" }]), { kind: "changed", files: ["packages/a/src/a.ts"] }, "an edited file");
  assert.deepEqual(stampGap(stamp, artifacts, [...sources, "packages/a/src/new.ts"], [{ rel: "packages/a/src/new.ts", sha: "sha-n" }]), { kind: "added", files: ["packages/a/src/new.ts"] }, "a file the stamp never saw");
  assert.deepEqual(stampGap(stamp, artifacts, [...sources, "packages/a/src/old.ts"], []), { kind: "added", files: ["packages/a/src/old.ts"] }, "a file added with an old modification time");
  assert.deepEqual(stampGap(stamp, artifacts, ["vscode-sparkdown/src/b.ts"], []), { kind: "removed", files: ["packages/a/src/a.ts"] }, "a deleted file leaves nothing newer and is still a gap");
  const rebuilt = { ...artifacts, "out/extension.js": { size: 1, mtimeMs: T0 + 1 } };
  assert.deepEqual(stampGap(stamp, rebuilt, sources, []), { kind: "artifacts" }, "a rebuilt artifact");
  assert.deepEqual(stampGap(stamp, { "out/extension.js": artifacts["out/extension.js"] }, sources, []), { kind: "artifacts" }, "an artifact set of another size");
  assert.deepEqual(stampGap(stamp, rebuilt, ["vscode-sparkdown/src/b.ts"], []), { kind: "removed", files: ["packages/a/src/a.ts"] }, "the source set is judged before the artifacts, so a rebuild does not hide a deletion");
  assert.deepEqual(stampGap(stamp, rebuilt, [...sources, "packages/a/src/old.ts"], []), { kind: "added", files: ["packages/a/src/old.ts"] }, "nor an addition");
  const built = (f) => f === "packages/a/src/a.ts" || f === "packages/a/src/old.ts";
  assert.deepEqual(stampGap(stamp, rebuilt, ["vscode-sparkdown/src/b.ts"], [], built), { kind: "artifacts" }, "a deletion the artifacts were built after leaves a stamp that is out of date");
  assert.deepEqual(stampGap(stamp, artifacts, [...sources, "packages/a/src/old.ts"], [], built), { kind: "artifacts" }, "an addition the artifacts were built after, even with the stamped artifacts in place");
  assert.deepEqual(stampGap(stamp, artifacts, ["vscode-sparkdown/src/b.ts", "packages/a/src/new.ts"], [], built), { kind: "added", files: ["packages/a/src/new.ts"] }, "each file is asked about on its own");
  assert.deepEqual(stampGap(null, artifacts, sources, []), { kind: "artifacts" });
  assert.deepEqual(stampGap({ artifacts }, artifacts, sources, []), { kind: "artifacts" }, "a stamp without sources");
});

const buildDeps = { repoRoot: repo, extDir: ext, packagesDir: packages, die: (m) => { throw new Refusal(m); } };
const stampFile = path.join(ext, "out", STAMP_NAME);
const refusesBuild = (re) => assert.throws(() => checkBuild(buildDeps), (err) => err instanceof Refusal && re.test(err.message), `no refusal matching ${re}`);
const relFile = (p) => path.relative(repo, p).replaceAll("\\", "/");

await check("checkBuild accepts a fresh build, writes the stamp, and dates the build by the older bundle, never by a copy under out/data", () => {
  fs.rmSync(stampFile, { force: true });
  touch(path.join(ext, "out", "extension.js"), T0 - 1000);
  at(path.join(ext, "data", "cheatsheet.css"), T0 - 50_000);
  at(path.join(ext, "out", "data", "cheatsheet.css"), T0 - 50_000);
  const build = checkBuild(buildDeps);
  assert.deepEqual(build, { artifacts: 3, oldest: "vscode-sparkdown/out/extension.js", builtAt: new Date(T0 - 1000).toISOString() }, "a data copy carries its source's time, not the build's");
  at(path.join(ext, "data", "cheatsheet.css"), T0 - 5000);
  at(path.join(ext, "out", "data", "cheatsheet.css"), T0);
  assert.deepEqual(checkBuild(buildDeps), build, "the copy's time moved and the build's did not");
  const stamp = JSON.parse(fs.readFileSync(stampFile, "utf8"));
  assert.deepEqual(Object.keys(stamp.artifacts).sort(), ["vscode-sparkdown/out/data/cheatsheet.css", "vscode-sparkdown/out/extension.js", "vscode-sparkdown/out/workers/sparkdown-language-server.js"]);
  assert.deepEqual(Object.keys(stamp.sources).sort(), [
    "packages/sparkdown-language-server/src/b.ts",
    "packages/sparkdown/language/sparkdown.language-grammar.json",
    "packages/sparkdown/src/a.ts",
    "vscode-sparkdown/data/cheatsheet.css",
    "vscode-sparkdown/language/sparkdown.language-config.json",
    "vscode-sparkdown/src/deep/a.ts",
    "vscode-sparkdown/src/extension.ts",
  ]);
});

await check("checkBuild accepts a source touched but not changed, and refuses one edited, naming the artifact, the source and the steps", () => {
  const a = path.join(packages, "sparkdown", "src", "a.ts");
  touch(a, T0 + 5000);
  assert.equal(checkBuild(buildDeps).artifacts, 3, "a touched file with the stamped content");
  fs.writeFileSync(a, "edited");
  touch(a, T0 + 6000);
  refusesBuild(new RegExp(`vscode-sparkdown/out/extension.js \\(built .*\\) is older than packages/sparkdown/src/a.ts \\(.*\\), and 1 more artifact is older than a source; rebuild so the served workbench runs the change: cd vscode-sparkdown && ${LS_BUILD} && ${SELF}`));
  at(a, T0 - 5000);
  assert.equal(checkBuild(buildDeps).artifacts, 3);
});

await check("checkBuild refuses a build whose source set is not the one stamped: a source deleted, or one added with an old time", () => {
  const a = path.join(packages, "sparkdown", "src", "a.ts");
  fs.rmSync(a);
  refusesBuild(new RegExp(`^packages/sparkdown/src/a.ts was removed after the build was stamped, so the served workbench would run a build made from other sources; rebuild: cd vscode-sparkdown && ${LS_BUILD} && ${SELF}$`));
  at(a, T0 - 5000);
  const extra = path.join(ext, "src", "late.ts");
  at(extra, T0 - 5000);
  refusesBuild(new RegExp(`^vscode-sparkdown/src/late.ts was added after the build was stamped, .*; rebuild: cd vscode-sparkdown && ${SELF}$`));
  fs.rmSync(extra);
  assert.equal(checkBuild(buildDeps).artifacts, 3);
});

await check("checkBuild refuses a regenerated grammar that the bundles took in by value", () => {
  const grammar = path.join(packages, "sparkdown", "language", "sparkdown.language-grammar.json");
  fs.writeFileSync(grammar, "{}");
  touch(grammar, T0 + 5000);
  refusesBuild(new RegExp(`is older than packages/sparkdown/language/sparkdown.language-grammar.json .*cd vscode-sparkdown && ${LS_BUILD} && ${SELF}`));
  at(grammar, T0 - 5000);
});

await check("checkBuild writes a new stamp after a rebuild and refuses a tree with no packages", () => {
  for (const f of ["out/extension.js", "out/workers/sparkdown-language-server.js", "out/data/cheatsheet.css"]) at(path.join(ext, f), T0 + 10_000, "rebuilt");
  const before = fs.readFileSync(stampFile, "utf8");
  assert.equal(checkBuild(buildDeps).builtAt, new Date(T0 + 10_000).toISOString());
  assert.notEqual(fs.readFileSync(stampFile, "utf8"), before, "the stamp describes the rebuilt artifacts");
  assert.throws(() => checkBuild({ ...buildDeps, packagesDir: path.join(scratch, "nowhere") }), (err) => err instanceof Refusal && /holds no package with a src directory/.test(err.message));
});

for (const artifact of [
  "out/workers/sparkdown-language-server.js",
  "out/workers/sparkdown-screenplay-pdf.js",
  "out/data/cheatsheet.css",
  "out/extension.js",
]) {
  await check(`checkBuild names the full build when ${artifact} is missing`, () => {
    const file = path.join(ext, artifact);
    const content = fs.readFileSync(file);
    const mtimeMs = fs.statSync(file).mtimeMs;
    fs.rmSync(file);
    try {
      assert.throws(() => checkBuild(buildDeps), {
        message: `vscode-sparkdown/${artifact} is missing; build the extension first: cd vscode-sparkdown && npm run build`,
      });
    } finally {
      at(file, mtimeMs, content);
    }
  });
}

const stampSources = () => Object.keys(JSON.parse(fs.readFileSync(stampFile, "utf8")).sources);

await check("desktop freshness treats a directory at the PDF worker path as a missing artifact", () => {
  const worker = path.join(ext, "out", "workers", "sparkdown-screenplay-pdf.js");
  const content = fs.readFileSync(worker);
  const mtimeMs = fs.statSync(worker).mtimeMs;
  fs.rmSync(worker);
  fs.mkdirSync(worker);
  try {
    const groups = buildRule(ext, packages, fs, "desktop");
    assert.ok(buildFreshness(groups, filesOf).missing.includes(worker));
    for (const surface of ["editor", "desktop"]) {
      assert.throws(() => checkBuild({ ...buildDeps, surface }), {
        message: "vscode-sparkdown/out/workers/sparkdown-screenplay-pdf.js is not a file; move it aside, then run: cd vscode-sparkdown && npm run build",
      });
    }
  } finally {
    fs.rmdirSync(worker);
    at(worker, mtimeMs, content);
  }
});

const ARTIFACTS = ["out/extension.js", "out/workers/sparkdown-language-server.js", "out/data/cheatsheet.css"];

await check("checkBuild judges the source set before the artifacts: a source deleted after a rebuild is refused with the stamp untouched, and the rebuild the refusal names clears it", () => {
  const stamp = JSON.parse(fs.readFileSync(stampFile, "utf8"));
  for (const k of Object.keys(stamp.artifacts)) stamp.artifacts[k].mtimeMs -= 1;
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  const a = path.join(packages, "sparkdown", "src", "a.ts");
  fs.rmSync(a);
  refusesBuild(new RegExp(`^packages/sparkdown/src/a.ts was removed after the build was stamped, so the served workbench would run a build made from other sources; rebuild: cd vscode-sparkdown && ${LS_BUILD} && ${SELF}$`));
  assert.ok(stampSources().includes("packages/sparkdown/src/a.ts"), "the stamp was rewritten over the gap");
  const later = Date.now() + 60_000;
  for (const f of ARTIFACTS) at(path.join(ext, f), later, "rebuilt after the deletion");
  assert.equal(checkBuild(buildDeps).artifacts, 3, "a build made after the deletion");
  assert.ok(!stampSources().includes("packages/sparkdown/src/a.ts"), "the new stamp still names the deleted file");
  at(a, T0 - 5000);
  fs.utimesSync(path.dirname(a), new Date(later + 5000), new Date(later + 5000));
  refusesBuild(new RegExp(`^packages/sparkdown/src/a.ts was added after the build was stamped, .*; rebuild: cd vscode-sparkdown && ${LS_BUILD} && ${SELF}$`));
  assert.ok(!stampSources().includes("packages/sparkdown/src/a.ts"), "the stamp was rewritten over the gap");
  for (const f of ARTIFACTS) at(path.join(ext, f), later + 10_000, "rebuilt after the addition");
  assert.equal(checkBuild(buildDeps).artifacts, 3);
  assert.ok(stampSources().includes("packages/sparkdown/src/a.ts"), "the new stamp does not name the file");
});

await check("a stamp from a driver that watched fewer sources is brought up to date when the artifacts are newer than the directories it never listed", () => {
  const stamp = JSON.parse(fs.readFileSync(stampFile, "utf8"));
  delete stamp.sources["packages/sparkdown/language/sparkdown.language-grammar.json"];
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  fs.utimesSync(path.join(packages, "sparkdown", "language"), new Date(T0 - 9000), new Date(T0 - 9000));
  assert.equal(checkBuild(buildDeps).artifacts, 3);
  assert.ok(stampSources().includes("packages/sparkdown/language/sparkdown.language-grammar.json"), "the stamp still lacks the source");
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  fs.utimesSync(path.join(packages, "sparkdown", "language"), new Date(Date.now() + 120_000), new Date(Date.now() + 120_000));
  refusesBuild(/^packages\/sparkdown\/language\/sparkdown.language-grammar.json was added after the build was stamped/);
});

await check("a source set change that no directory can date is refused, not vouched for", () => {
  const io = {
    ...fs,
    statSync: (p) => {
      const st = fs.statSync(p);
      if (st.isDirectory() && path.relative(path.join(ext, "data"), p).startsWith("..")) throw new Error("EPERM: operation not permitted, stat");
      return st;
    },
  };
  const before = fs.readFileSync(stampFile, "utf8");
  assert.throws(() => checkBuild({ ...buildDeps, io }), (err) => err instanceof Refusal && /was removed after the build was stamped/.test(err.message));
  assert.equal(fs.readFileSync(stampFile, "utf8"), before, "the stamp was rewritten over a change nothing could date");
});

fs.rmSync(scratch, { recursive: true, force: true });

await check("projects and logs sit beside the builds directory, never inside it", () => {
  const { builds, projects, logs } = dataLayout(path.join(FIXTURE_ROOT, "data"));
  const inside = (p) => path.relative(builds, p).startsWith("..") === false;
  assert.equal(path.dirname(builds), path.join(FIXTURE_ROOT, "data"));
  assert.ok(!inside(projects), `${projects} is inside ${builds}, which the server clears on a new download`);
  assert.ok(!inside(logs), `${logs} is inside ${builds}, which the server clears on a new download`);
});

const planFor = (extra) =>
  launchPlan({ data: path.join(FIXTURE_ROOT, "data"), port: 34123, extDir: path.join(FIXTURE_ROOT, "repo", "vscode-sparkdown"), entry: path.join(FIXTURE_ROOT, "repo", "index.js"), ...extra });
const argOf = (args, flag) => args[args.indexOf(flag) + 1];

await check("the launch plan is the server's whole argument list: no browser, the quality, esm, the port, only the quality's builds directory, the commit when there is one, the extension, the project last", () => {
  const plan = planFor({ sd: "repro.sd", quality: "insiders", commit: "c".repeat(40) });
  assert.equal(plan.error, undefined);
  assert.equal(plan.builds, path.join(FIXTURE_ROOT, "data", "builds", "insiders"));
  assert.deepEqual(plan.args, [
    path.join(FIXTURE_ROOT, "repo", "index.js"),
    "--browser", "none",
    "--quality", "insiders",
    "--esm",
    "--port", "34123",
    "--testRunnerDataDir", plan.builds,
    "--commit", "c".repeat(40),
    "--extensionDevelopmentPath", path.join(FIXTURE_ROOT, "repo", "vscode-sparkdown"),
    plan.project,
  ]);
  const stable = planFor({ sd: "repro.sd" });
  assert.equal(argOf(stable.args, "--quality"), "stable");
  assert.equal(stable.builds, path.join(FIXTURE_ROOT, "data", "builds", "stable"));
  assert.ok(!stable.args.includes("--commit"), "no commit is passed when none is unpacked");
});

await check("the served project and the log are outside the builds directory", () => {
  const plan = planFor({ sd: "repro.sd" });
  const { builds } = dataLayout(path.join(FIXTURE_ROOT, "data"));
  const inside = (p) => !path.relative(builds, p).startsWith("..");
  assert.equal(plan.project, path.join(FIXTURE_ROOT, "data", "projects", "34123"));
  assert.equal(plan.ownProject, true);
  assert.ok(!inside(plan.project), `${plan.project} is inside ${builds}`);
  assert.equal(plan.logPath, path.join(FIXTURE_ROOT, "data", "logs", "serve-34123.log"));
  assert.ok(!inside(plan.logPath), `${plan.logPath} is inside ${builds}`);
});

await check("a folder given with --project is served as is, and one inside the builds directory is refused", () => {
  const plan = planFor({ project: path.join(FIXTURE_ROOT, "work", "game") });
  assert.equal(plan.project, path.join(FIXTURE_ROOT, "work", "game"));
  assert.equal(plan.ownProject, false);
  assert.match(planFor({ project: path.join(FIXTURE_ROOT, "data", "builds", "stable", "game") }).error, /inside .*builds/);
  assert.match(planFor({ project: path.join(FIXTURE_ROOT, "data", "builds") }).error, /inside .*builds/);
});

await check("a quality other than stable or insiders is refused before it names a directory", () => {
  assert.deepEqual(QUALITIES, ["stable", "insiders"]);
  assert.match(planFor({ sd: "a.sd", quality: "..\\..\\evil" }).error, /--quality must be stable or insiders/);
  assert.match(planFor({ sd: "a.sd", quality: "Stable" }).error, /--quality must be stable or insiders/);
  assert.match(planFor({ sd: "a.sd", quality: "bogus" }).error, /not "bogus"/);
});

await check("a plan needs exactly one of --sd and --project", () => {
  assert.match(planFor({}).error, /--sd .* or --project/);
  assert.match(planFor({ sd: "a.sd", project: "b" }).error, /not both/);
});

await check("the port is a fixed number for a path, differs between paths, and its scan stays under the web editor driver's 38000", () => {
  assert.equal(portBase("/x/y"), 34075, "the port for a path must not move between runs");
  assert.equal(portBase("C:\\repo\\impower.worktrees\\fix\\1-a"), portBase("C:\\repo\\impower.worktrees\\fix\\1-a"));
  assert.notEqual(portBase("C:\\repo\\impower.worktrees\\fix\\1-a"), portBase("C:\\repo\\impower.worktrees\\fix\\1-b"));
  for (const p of ["C:\\repo\\impower", "/home/x/impower", "C:\\repo\\impower.worktrees\\fix\\1-a", "".padEnd(300, "z")]) {
    const base = portBase(p);
    assert.ok(base >= 1024 && base + PORT_SCAN < 38000, `${base}..${base + PORT_SCAN} for ${p.slice(0, 30)} reaches the web editor driver's range`);
  }
});

const ENTRY = path.join(FIXTURE_ROOT, "repo", "node_modules", "@vscode", "test-web", "out", "server", "index.js");
const EXT = path.join(FIXTURE_ROOT, "repo", "vscode-sparkdown");
const DATA = path.join(FIXTURE_ROOT, "data");
const upDeps = (over = {}) => {
  const calls = [];
  const deps = {
    calls,
    state: null,
    log: (m) => calls.push(["log", m]),
    die: (m) => {
      calls.push(["die", m]);
      throw new Refusal(m);
    },
    sleep: async () => {},
    now: () => 1000,
    repoRoot: path.join(FIXTURE_ROOT, "repo"),
    extDir: EXT,
    packagesDir: path.join(FIXTURE_ROOT, "repo", "packages"),
    serverEntry: ENTRY,
    defaultDataDir: DATA,
    stateFile: path.join(FIXTURE_ROOT, "repo", ".agents", "skills", "drive-vscode-web", ".state.json"),
    readState: () => deps.state,
    writeState: (r) => {
      deps.state = r;
      calls.push(["writeState", r]);
    },
    removeState: () => {
      deps.state = null;
      calls.push(["removeState"]);
    },
    stateUnreadable: () => false,
    recordStands: async (r) => r.pid === 1,
    isUp: async () => true,
    pidAlive: (pid) => pid === 1 || pid === 99,
    isFile: (p) => p.endsWith(".sd"),
    isDir: (p) => p.endsWith("folder"),
    exists: (p) => p === ENTRY,
    readFile: () => "",
    mkdirp: (p) => calls.push(["mkdirp", p]),
    checkBuild: () => {
      calls.push(["checkBuild"]);
      return { artifacts: 3, oldest: "o", builtAt: "t" };
    },
    pickPort: async () => 34123,
    currentOwner: async () => ({ session: "check" }),
    joinRecord: async () => false,
    otherWorktreeRecords: () => [],
    unpackedCommit: () => "c".repeat(40),
    missingBuildEntries: (builds, commit) => ({ dir: path.join(builds, `vscode-web-stable-${commit}`), missing: [] }),
    takeDownloadLock: async (lockPath, record) => {
      calls.push(["takeDownloadLock", lockPath, record]);
      return { held: true };
    },
    releaseDownloadLock: (lockPath) => calls.push(["releaseDownloadLock", lockPath]),
    writeProjectSd: (project, sd) => {
      calls.push(["writeProjectSd", project, sd]);
      return 5;
    },
    spawnServer: (plan) => {
      calls.push(["spawn", plan]);
      return 99;
    },
    waitReady: async (url, builds) => {
      calls.push(["waitReady", url, builds]);
      return true;
    },
    aliasWorkbenchCss: () => ({ aliased: [] }),
    withWorkbench: async () => {
      throw new Error("the check has no browser");
    },
    ...over,
  };
  return deps;
};
const names = (deps) => deps.calls.map((c) => c[0]);
const spawned = (deps) => deps.calls.filter((c) => c[0] === "spawn").map((c) => c[1]);

await check("up checks the build, then spawns exactly the launch plan for the unpacked commit, writes the project file and the record, and waits on the pid", async () => {
  const deps = upDeps();
  await up(["--sd", "repro.sd"], deps);
  const expected = launchPlan({ data: DATA, port: 34123, quality: "stable", sd: "repro.sd", extDir: EXT, entry: ENTRY, commit: "c".repeat(40) });
  assert.deepEqual(names(deps), ["removeState", "checkBuild", "writeProjectSd", "mkdirp", "mkdirp", "spawn", "writeState", "log", "waitReady"], "a record that does not stand goes first, then the build is checked before anything is written");
  assert.deepEqual(spawned(deps)[0].args, expected.args);
  assert.deepEqual(deps.calls[2], ["writeProjectSd", expected.project, "repro.sd"]);
  assert.deepEqual(deps.calls.slice(3, 5), [["mkdirp", expected.builds], ["mkdirp", path.dirname(expected.logPath)]]);
  assert.deepEqual(deps.state, { url: "http://localhost:34123", pid: 99, port: 34123, data: DATA, builds: expected.builds, project: expected.project, ownProject: true, quality: "stable", commit: "c".repeat(40), log: expected.logPath, startedAt: 1000, owners: [{ session: "check" }] });
  assert.deepEqual(deps.calls.at(-1), ["waitReady", "http://localhost:34123", expected.builds]);
});

await check("up refuses a bad option, a --sd that is not a file, a --project that is not a directory, both at once, and a bad quality, before the build is checked", async () => {
  for (const [args, re] of [
    [["--bogus"], /^up: unknown option --bogus$/],
    [["--sd", "notes.txt"], /^up: --sd .*notes\.txt is not a file$/],
    [["--project", "a.sd"], /^up: --project .*a\.sd is not a directory$/],
    [["--sd", "a.sd", "--project", "folder"], /^up: give --sd or --project, not both$/],
    [["--sd", "a.sd", "--quality", "bogus"], /^up: --quality must be stable or insiders, not "bogus"$/],
    [[], /^up: give --sd <file\.sd>/],
  ]) {
    const deps = upDeps();
    await refuses(up(args, deps), re);
    assert.ok(!names(deps).includes("spawn"), `${args.join(" ")} spawned a server`);
    assert.ok(!names(deps).includes("checkBuild") || args.length === 0, `${args.join(" ")} checked the build before refusing`);
  }
});

await check("a stale build, or a missing server entry, ends up before anything is spawned", async () => {
  const stale = upDeps({
    checkBuild: () => {
      throw new Refusal("vscode-sparkdown/out/extension.js (built t) is older than packages/sparkdown/src/a.ts (t2); rebuild so the served workbench runs the change: cd vscode-sparkdown && node scripts/esbuild.ts");
    },
  });
  await refuses(up(["--sd", "repro.sd"], stale), /is older than packages\/sparkdown\/src\/a\.ts/);
  assert.deepEqual(names(stale), ["removeState"], "something was written or spawned after the build refused");
  const noEntry = upDeps({ exists: () => false });
  await refuses(up(["--sd", "repro.sd"], noEntry), /index\.js is missing; run PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci/);
  assert.deepEqual(names(noEntry), ["removeState", "die"]);
});

await check("up refuses an unpacked build missing its workbench entry files, naming the directory and the recovery that fits", async () => {
  const builds = path.join(DATA, "builds", "stable");
  const emptied = (records) =>
    upDeps({
      otherWorktreeRecords: () => records,
      missingBuildEntries: (b, commit) => ({ dir: path.join(b, `vscode-web-stable-${commit}`), missing: BUILD_ENTRY_FILES }),
    });
  const alone = emptied([]);
  await refuses(up(["--sd", "repro.sd"], alone), /^up: the build .*vscode-web-stable-c{40} has a version file but is missing out\/vs\/workbench\/workbench\.web\.main\.internal\.js and out\/vs\/workbench\/workbench\.web\.main\.internal\.css, so the workbench would not load; run `up --fresh` to download it again$/);
  assert.ok(!names(alone).includes("spawn"));
  const shared = emptied([{ worktree: path.join(FIXTURE_ROOT, "w2"), pid: 1, builds, url: "http://localhost:7" }]);
  await refuses(up(["--sd", "repro.sd"], shared), /; (?:[A-Za-z]:)?[\\/]w2 \(pid 1\) serves from that directory, so run `up` with a private `--data <dir>`, which downloads its own copy$/);
  assert.ok(!names(shared).includes("spawn"));
});

await check("up --fresh is refused while another worktree's standing record serves from the quality's directory, and otherwise launches without a commit pin", async () => {
  const builds = path.join(DATA, "builds", "stable");
  const other = { worktree: path.join(FIXTURE_ROOT, "w2"), pid: 1, builds, url: "http://localhost:7" };
  const deps = upDeps({ otherWorktreeRecords: () => [other] });
  await refuses(up(["--sd", "repro.sd", "--fresh"], deps), /^up --fresh would delete .*builds.stable, which (?:[A-Za-z]:)?[\\/]w2 \(pid 1, http:\/\/localhost:7\) serves from; `down` there first, or run `up` without --fresh to serve the build already unpacked$/);
  assert.ok(!names(deps).includes("spawn"));
  const gone = upDeps({ otherWorktreeRecords: () => [{ ...other, pid: 2 }] });
  await up(["--sd", "repro.sd", "--fresh"], gone);
  assert.ok(!spawned(gone)[0].args.includes("--commit"), "a fresh launch downloads rather than pinning the unpacked build");
  assert.equal(gone.state.commit, null);
  const insiders = upDeps({ otherWorktreeRecords: () => [other] });
  await up(["--sd", "repro.sd", "--fresh", "--quality", "insiders"], insiders);
  assert.equal(argOf(spawned(insiders)[0].args, "--quality"), "insiders", "a record on the other quality's directory does not block");
});

await check("the download lock sits beside the builds a download deletes, and only one launch holds it", async () => {
  const layout = dataLayout(DATA);
  const lock = downloadLockPath(layout, "stable");
  assert.equal(path.dirname(lock), layout.locks);
  assert.ok(!lock.startsWith(layout.builds + path.sep), "a lock inside builds would be deleted by the download it guards");
  assert.notEqual(downloadLockPath(layout, "insiders"), lock, "each quality has its own build directory and its own lock");

  const files = new Map();
  const io = {
    mkdirp: () => {},
    writeNew: (file, text) => {
      if (files.has(file)) {
        const err = new Error("EEXIST");
        err.code = "EEXIST";
        throw err;
      }
      files.set(file, text);
    },
    readLock: (file) => (files.has(file) ? JSON.parse(files.get(file)) : null),
    removeLock: (file) => files.delete(file),
  };
  const stands = async (r) => r.pid === 1;
  const mine = { worktree: path.join(FIXTURE_ROOT, "w1"), pid: 1, url: "http://localhost:7", quality: "stable", startedAt: 1 };

  const first = await takeDownloadLock(lock, mine, io, stands);
  assert.deepEqual(first, { held: true });
  assert.deepEqual(io.readLock(lock), mine);

  const second = await takeDownloadLock(lock, { ...mine, worktree: path.join(FIXTURE_ROOT, "w2"), pid: 2 }, io, stands);
  assert.equal(second.held, false, "a launch cannot download into a directory another launch is downloading into");
  assert.deepEqual(second.other, mine, "the refusal knows whose launch to wait for");
  assert.deepEqual(io.readLock(lock), mine, "the standing lock is not overwritten");

  files.set(lock, JSON.stringify({ ...mine, pid: 404 }));
  const afterCrash = await takeDownloadLock(lock, mine, io, stands);
  assert.deepEqual(afterCrash, { held: true }, "a lock whose launch has exited is dropped and retaken");
  assert.deepEqual(io.readLock(lock), mine);

  io.removeLock(lock);
  assert.deepEqual(await takeDownloadLock(lock, mine, io, stands), { held: true }, "a released lock is free again");
});

await check("the workbench captures Chrome's resource location before classifying console errors", async () => {
  const handlers = new Map();
  const page = { on: (event, handler) => handlers.set(event, handler), goto: async () => {} };
  let closed = false;
  const browser = { newPage: async () => page, close: async () => { closed = true; } };
  await withWorkbench("http://localhost:1", { launch: async () => browser }, async ({ consoleLines }) => {
    const missing = "Failed to load resource: the server responded with a status of 404 (Not Found)";
    for (const resource of ["static/devextensions/package.nls.json", "static/devextensions/out/data/spark.d.ts", "cheatsheet.css"]) {
      handlers.get("console")({ type: () => "error", text: () => missing, location: () => ({ url: "http://localhost:1/" + resource }) });
    }
    handlers.get("pageerror")(new Error("unexpected page failure"));
    const { errors, noise } = partitionConsole(consoleLines, WORKBENCH_CONSOLE_NOISE);
    assert.equal(noise["package.nls.json 404"], 1);
    assert.equal(noise["spark.d.ts 404"], 1);
    assert.deepEqual(errors, ["[error] " + missing + " (http://localhost:1/cheatsheet.css)", "[pageerror] unexpected page failure"]);
  });
  assert.equal(closed, true);
});

await check("the workbench noise list names the resources it absorbs, so a 404 the change under test caused is still read", () => {
  const missing = (url) => `[error] Failed to load resource: the server responded with a status of 404 (Not Found) (${url})`;
  const { errors, noise } = partitionConsole(
    [
      missing("http://localhost:1/static/devextensions/package.nls.json"),
      missing("http://localhost:1/static/devextensions/out/data/spark.d.ts"),
      missing("http://localhost:1/static/extensions/sparkdown/out/data/cheatsheet.css"),
      String.raw`[error] %c  ERR color: #f33 [File Watcher ('FileSystemObserver')] Error: Unavailable (FileSystemError): Error: No file system handle registered (\) (file:///) (http://localhost:1/static/build/out/vs/workbench/workbench.web.main.internal.js)`,
      "[pageerror] Not Found",
      "[error] TypeError: cannot read properties of undefined",
      "[log] a log line is not an error",
    ],
    WORKBENCH_CONSOLE_NOISE,
    20,
  );
  assert.deepEqual(errors, [missing("http://localhost:1/static/extensions/sparkdown/out/data/cheatsheet.css"), "[error] TypeError: cannot read properties of undefined"]);
  assert.deepEqual(noise, { "package.nls.json 404": 1, "spark.d.ts 404": 1, "file watcher": 1, "Not Found page error": 1 });
});

await check("known workbench noise cannot hide other statuses, paths or failure messages", () => {
  const errors = [
    "[error] Uncaught SyntaxError: Unexpected token in spark.d.ts",
    "[error] Failed to load resource: the server responded with a status of 500 (Internal Server Error) (http://localhost:1/static/devextensions/out/data/spark.d.ts)",
    "[error] Failed to load resource: the server responded with a status of 404 (Not Found) (http://localhost:1/assets/package.nls.json)",
    "[error] Failed to load resource: the server responded with a status of 404 (Not Found) (http://localhost:1/static/devextensions/out/data/spark.d.ts.map)",
    "[error] Failed to load resource: the server responded with a status of 404 (Not Found) (http://localhost:1/static/devextensions/package.nls.json/child)",
    "[error] Extension activation failed: cannot parse package.nls.json",
    "[error] TypeError: FileSystemObserver is not a constructor",
    "[error] the language client crashed while watching files (File Watcher)",
    "[pageerror] Not Found: the extension host bundle is missing",
  ];
  const captured = partitionConsole(errors, WORKBENCH_CONSOLE_NOISE, 20);
  assert.deepEqual(captured.errors, errors);
  assert.deepEqual(Object.values(captured.noise), [0, 0, 0, 0]);
});

await check("up takes the download lock only when it will download, releases it once the server answers, and is refused while another worktree holds it", async () => {
  const lock = downloadLockPath(dataLayout(path.resolve(DATA)), "stable");
  const pinned = upDeps();
  await up(["--sd", "repro.sd"], pinned);
  assert.ok(!names(pinned).includes("takeDownloadLock"), "a pinned launch does not download, so it does not queue behind one");

  const firstEver = upDeps({ unpackedCommit: () => null });
  await up(["--sd", "repro.sd"], firstEver);
  const order = names(firstEver);
  assert.ok(order.indexOf("takeDownloadLock") < order.indexOf("spawn"), "the lock is taken before the server that deletes the directory starts");
  assert.ok(order.indexOf("releaseDownloadLock") > order.indexOf("waitReady"), "the lock is held until the build is unpacked and the server answers");
  const taken = firstEver.calls.find((c) => c[0] === "takeDownloadLock");
  assert.equal(taken[1], lock);
  assert.equal(taken[2].worktree, firstEver.repoRoot, "the lock names the worktree whose launch holds it, for the refusal to point at");

  const busy = upDeps({
    unpackedCommit: () => null,
    takeDownloadLock: async () => ({ held: false, other: { worktree: path.join(FIXTURE_ROOT, "w2"), pid: 7, url: "http://localhost:9" } }),
  });
  await refuses(up(["--sd", "repro.sd"], busy), /^(?:[A-Za-z]:)?[\\/]w2 \(pid 7\) is downloading the VS Code build into .*builds.stable; two downloads at once delete each other's build, since the server empties that directory before it unpacks\. Wait for that `up` to print READY, then run this again$/);
  assert.ok(!names(busy).includes("spawn"), "nothing is launched into a directory that is being replaced");

  const unreadable = upDeps({
    unpackedCommit: () => null,
    takeDownloadLock: async () => ({ held: false, other: null }),
  });
  await refuses(up(["--sd", "repro.sd"], unreadable), /^the download lock .*download-stable\.lock was taken both times this launch tried for it and its record could not be read back, so who is downloading the VS Code build into .*builds.stable cannot be said; .*Run this again: a lock that was only changing hands is free by then, and one that is still there names its holder$/);
  assert.ok(!names(unreadable).includes("spawn"), "nothing is launched into a directory that may be being replaced");

  const died = upDeps({ unpackedCommit: () => null, waitReady: async () => false });
  await refuses(up(["--sd", "repro.sd"], died), /exited before .* answered; read .*, then `down` and `up` again$/);
  const diedOrder = names(died);
  assert.ok(diedOrder.includes("releaseDownloadLock"), "a failed launch releases the lock rather than wedging every other worktree");
  assert.ok(diedOrder.indexOf("releaseDownloadLock") < diedOrder.indexOf("die"), "the lock is released before the refusal, which in a real run exits the process without running a finally");
  assert.equal(diedOrder.filter((n) => n === "releaseDownloadLock").length, 1, "the lock is released once, so a release cannot remove a lock another launch has since taken");

  const threw = upDeps({
    unpackedCommit: () => null,
    writeProjectSd: () => {
      throw new Error("EACCES");
    },
  });
  await assert.rejects(up(["--sd", "repro.sd"], threw), /EACCES/);
  assert.ok(names(threw).includes("releaseDownloadLock"), "a throw between taking the lock and the server answering gives the lock back");
});

const serving = (extra = {}) => ({ url: "http://localhost:34123", pid: 1, port: 34123, data: DATA, builds: path.join(DATA, "builds", "stable"), project: path.join(DATA, "projects", "34123"), ownProject: true, quality: "stable", commit: "c".repeat(40), log: "l", startedAt: 1, ...extra });

await check("up checks extension artifacts before reusing an active server", async () => {
  const missing = "vscode-sparkdown/out/workers/sparkdown-screenplay-pdf.js is missing; build the extension first: cd vscode-sparkdown && npm run build";
  for (const args of [[], ["--sd", "other.sd"]]) {
    const deps = upDeps({ state: serving(), checkBuild: () => { throw new Refusal(missing); } });
    await assert.rejects(up(args, deps), { message: missing });
    assert.deepEqual(names(deps), []);
    assert.deepEqual(deps.state, serving());
  }
});

await check("while its server is up, up --sd rewrites the served file and nothing is spawned; the flags that need another server are refused", async () => {
  const deps = upDeps({ state: serving() });
  await up(["--sd", "other.sd"], deps);
  assert.deepEqual(names(deps), ["checkBuild", "writeProjectSd", "log"]);
  assert.deepEqual(deps.calls[1], ["writeProjectSd", path.join(DATA, "projects", "34123"), "other.sd"]);
  for (const [args, re] of [
    [["--fresh"], /already serving .*; `down` first to download a new build/],
    [["--quality", "insiders"], /already serving stable .*; `down` first to serve insiders/],
    [["--data", path.join(FIXTURE_ROOT, "elsewhere")], /already serving from .*data .*; `down` first to use .*elsewhere/],
    [["--project", path.join(FIXTURE_ROOT, "otherfolder")], /already serving .*; `down` first to serve another folder/],
  ]) {
    const d = upDeps({ state: serving() });
    await refuses(up(args, d), re);
    assert.deepEqual(names(d), ["die"], `${args.join(" ")} did something before refusing`);
  }
  const same = upDeps({ state: serving() });
  await up(["--data", DATA.toLowerCase()], same);
  assert.deepEqual(names(same), ["checkBuild", "log"], "the recorded data directory, in another case, is the same server");
  const folder = upDeps({ state: serving({ ownProject: false, project: path.join(FIXTURE_ROOT, "folder") }) });
  await refuses(up(["--sd", "a.sd"], folder), /which --sd does not write into; `down` first/);
});

await check("while its server is up on a build that has since lost its workbench entry files, up refuses rather than reusing it", async () => {
  const emptied = { missingBuildEntries: (b, commit) => ({ dir: path.join(b, `vscode-web-stable-${commit}`), missing: BUILD_ENTRY_FILES }) };
  const deps = upDeps({ state: serving(), ...emptied });
  await refuses(up(["--sd", "other.sd"], deps), /^up: the build .*vscode-web-stable-c{40} has a version file but is missing .*workbench\.web\.main\.internal\.js .*; `down`, then run `up --fresh` to download it again$/);
  assert.ok(!names(deps).includes("writeProjectSd"), "the served file was rewritten for a workbench that cannot load");
  const downloaded = upDeps({ state: serving({ commit: null }), ...emptied });
  await refuses(up(["--sd", "other.sd"], downloaded), /has a version file but is missing/);
  const shared = upDeps({ state: serving(), ...emptied, otherWorktreeRecords: () => [{ worktree: path.join(FIXTURE_ROOT, "w2"), pid: 1, builds: path.join(DATA, "builds", "stable"), url: "http://localhost:7" }] });
  await refuses(up([], shared), /serves from that directory, so `down`, then run `up` with a private `--data <dir>`, which downloads its own copy$/);
});

await check("up --data against a record that does not name its data directory is refused rather than compared", async () => {
  const { data, ...rest } = serving();
  const deps = upDeps({ state: rest });
  await refuses(up(["--data", data], deps), /already serving from a data directory the record does not name .*; `down` first/);
});

await check("a record whose pid is not the server it started is removed and a launch follows; an unreadable state file ends up", async () => {
  const deps = upDeps({ state: serving({ pid: 2 }) });
  await up(["--sd", "repro.sd"], deps);
  assert.deepEqual(names(deps).slice(0, 2), ["removeState", "checkBuild"]);
  assert.equal(spawned(deps).length, 1);
  const unreadable = upDeps({ stateUnreadable: () => true });
  await refuses(up(["--sd", "repro.sd"], unreadable), /state file unreadable/);
});

const CHAR_W = 8;
const LINE_H = 20;
const EXT_ID = "impowergames.sparkdown";
const monacoNodes = (text) => (text.match(/ +|[A-Za-z0-9_]+|[^ A-Za-z0-9_]+/g) ?? []).map((t) => ({ nodeType: 3, nodeValue: t }));
const DEFAULT_EXPLORER = [
  { name: "assets", level: 1 },
  { name: "main.sd", level: 2 },
  { name: "main.sd.bak", level: 1 },
  { name: "main.sd", level: 1 },
  { name: "other.sd", level: 1 },
];
const inPage = (fn, arg, doc) => new Function(`return ${fn.toString()}`)()(arg, doc);

function fakeDocument({ lines = [], numbers, problems = () => "0 0", squiggles = {}, cursor = "Ln 1, Col 1", caretX = null, hover = null, hoverAfterReads = 3, tabTitle = null, splitSuffix = false, suffixLate = false, explorer = DEFAULT_EXPLORER, crumbs = () => ["main.sd", "…"], activated = true, extensionId = EXT_ID } = {}) {
  const lineEls = lines.map((text, i) => ({ style: { top: `${i * LINE_H}px` }, textContent: text, childNodes: [{ nodeType: 1, childNodes: monacoNodes(text) }], rect: { x: 100, y: 50 + i * LINE_H } }));
  const domOrder = [...lineEls].reverse();
  const numberEls = (numbers ?? lines.map((_, i) => String(i + 1))).map((n, i) => ({ textContent: n, parentElement: { style: { top: `${i * LINE_H}px` } } }));
  const numberOrder = [...numberEls.slice(1), ...numberEls.slice(0, 1)];
  const doc = {
    state: { problems, squiggles, cursor, caretX, hover, hoverShown: false, hoverReads: 0, hoverAfterReads, marked: null, tabTitle, splitSuffix, suffixLate, suffixWaited: false, explorer, crumbs, activated, extensionId, tabs: [{ title: "Welcome", active: false }] },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel) {
      const s = this.state;
      if (sel === `.statusbar-item[id="${s.extensionId}"]`) return s.activated ? [{ id: s.extensionId }] : [];
      switch (sel) {
        case ".view-line":
          return domOrder;
        case ".margin-view-overlays .line-numbers":
          return numberOrder;
        case '.statusbar-item[id*="status.problems"]': {
          const p = s.problems();
          return p == null ? [] : [{ innerText: p, getAttribute: () => (p === "" ? null : `label ${p}`), querySelector: () => null }];
        }
        case '.statusbar-item[id*="status.editor.selection"]':
          return [{ innerText: s.cursor }];
        case ".monaco-breadcrumbs .monaco-breadcrumb-item":
          return s.crumbs().map((t) => ({ innerText: t }));
        case ".monaco-editor .cursors-layer .cursor":
          return s.caretX == null ? [] : [{ getBoundingClientRect: () => ({ x: s.caretX, width: 2 }) }];
        case ".view-overlays .squiggly-error":
        case ".view-overlays .squiggly-warning":
        case ".view-overlays .squiggly-info":
          return Array(s.squiggles[sel.slice(".view-overlays .squiggly-".length)] ?? 0).fill({});
        case "[data-drive-hover]":
          return s.marked ? [s.marked] : [];
        case ".monaco-hover": {
          const hidden = { getBoundingClientRect: () => ({ width: 0, height: 0 }), innerText: "", querySelector: () => null };
          if (!s.hoverShown || !s.hover || ++s.hoverReads < s.hoverAfterReads) return [hidden];
          const img = s.hover.img && {
            hasAttribute: () => s.hover.img.hasSrc,
            getAttribute: () => s.hover.img.src ?? null,
            getBoundingClientRect: () => ({ width: 319, height: 180 }),
            naturalWidth: s.hover.img.naturalWidth,
            naturalHeight: s.hover.img.naturalHeight,
            complete: s.hover.img.complete,
          };
          const el = {
            getBoundingClientRect: () => ({ width: 200, height: 40 }),
            innerText: s.hover.text ?? "",
            querySelector: (q) => (q === "img" ? img || null : null),
            setAttribute: () => (s.marked = el),
            removeAttribute: () => (s.marked = null),
          };
          return [hidden, el];
        }
        default:
          throw new Error(`the scripted document has no ${sel}`);
      }
    },
    createRange() {
      let a;
      let b;
      const place = (node, off) => {
        for (const line of lineEls) {
          let start = 0;
          for (const n of line.childNodes[0].childNodes) {
            if (n === node) {
              if (off > n.nodeValue.length) throw new Error(`IndexSizeError: The offset ${off} is larger than the node's length (${n.nodeValue.length})`);
              return { line, col: start + off };
            }
            start += n.nodeValue.length;
          }
        }
        throw new Error("the range's node is on no rendered line");
      };
      return {
        setStart: (node, off) => (a = place(node, off)),
        setEnd: (node, off) => (b = place(node, off)),
        getBoundingClientRect: () => ({ x: a.line.rect.x + a.col * CHAR_W, y: a.line.rect.y, width: (b.col - a.col) * CHAR_W, height: LINE_H }),
      };
    },
  };
  return doc;
}

const rendered = ["->\u00a0START", "", "scene\u00a0START", "", "\u00a0\u00a0[[show\u00a0backdrop\u00a0missing_backdrop]]", "", "\u00a0\u00a0ALICE:", "\u00a0\u00a0\u00a0\u00a0Hello\u00a0from\u00a0the\u00a0served\u00a0workbench."];

await check("Monaco's non-breaking spaces normalize to the source's spaces", () => {
  assert.equal(normalizeMonacoText("show\u00a0backdrop\u00a0pair"), "show backdrop pair");
  assert.equal(normalizeMonacoText(""), "");
  assert.equal(normalizeMonacoText(undefined), "");
});

await check("locateWord finds the word's own characters on the first rendered line that holds it as a whole word", () => {
  assert.deepEqual(locateWord(rendered, "Hello"), { index: 7, start: 4, end: 9 });
  assert.deepEqual(locateWord(rendered, "workbench"), { index: 7, start: 26, end: 35 });
  assert.deepEqual(locateWord(rendered, "START"), { index: 0, start: 3, end: 8 });
  assert.deepEqual(locateWord(rendered, "missing_backdrop"), { index: 4, start: 18, end: 34 });
});

await check("a word inside a longer identifier is not that identifier", () => {
  assert.equal(locateWord(rendered, "missing"), null);
  assert.equal(locateWord(rendered, "backdrop]]"), null);
  assert.deepEqual(locateWord(rendered, "[[show"), { index: 4, start: 2, end: 8 });
  assert.deepEqual(locateWord(rendered, "backdrop"), { index: 4, start: 9, end: 17 });
});

await check("a word that begins or ends with punctuation is bounded on that side by itself, even against an identifier character", () => {
  assert.deepEqual(locateWord(rendered, "]]"), { index: 4, start: 34, end: 36 }, "]] follows the p of missing_backdrop");
  assert.deepEqual(locateWord(rendered, "[["), { index: 4, start: 2, end: 4 }, "[[ precedes the s of show");
  assert.deepEqual(locateWord(rendered, "ALICE:"), { index: 6, start: 2, end: 8 });
});

await check("--line restricts the search to lines containing the text, matched across Monaco's spaces", () => {
  assert.deepEqual(locateWord(rendered, "START", "scene START"), { index: 2, start: 6, end: 11 });
  assert.equal(locateWord(rendered, "START", "no such line"), null);
  assert.equal(locateWord([], "START"), null);
});

await check("the page rebuilds locateWord from its source the way wordOnPage does, and the rebuilt function answers as the module's does", () => {
  const sources = pageSources();
  assert.deepEqual(Object.keys(sources).sort(), ["locateSrc", "normSrc", "rebuildSrc"]);
  const { locateWord: inPage, normalizeMonacoText: normInPage } = new Function(`return ${sources.rebuildSrc}`)()(sources);
  assert.notEqual(inPage, locateWord);
  assert.equal(normInPage("a\u00a0b"), "a b");
  for (const [word, line] of [["Hello", undefined], ["missing", undefined], ["]]", undefined], ["START", "scene START"], ["[[show", undefined]]) {
    assert.deepEqual(inPage(rendered, word, line), locateWord(rendered, word, line), `rebuilt locateWord differs on ${word}`);
  }
  assert.deepEqual(rebuildPageFunctions(sources).locateWord(rendered, "workbench"), { index: 7, start: 26, end: 35 });
});

await check("the scripted line is split into text nodes as Monaco splits it, and the lines and gutter rows sit out of order in the DOM", () => {
  const doc = fakeDocument({ lines: rendered });
  assert.deepEqual(monacoNodes(rendered[4]).map((n) => n.nodeValue), ["  ", "[[", "show", " ", "backdrop", " ", "missing_backdrop", "]]"], "line 5 is eight nodes in the workbench");
  assert.notDeepEqual(doc.querySelectorAll(".view-line").map((l) => l.textContent), rendered, "the DOM order is the shown order, so the sort is not exercised");
  const tops = doc.querySelectorAll(".margin-view-overlays .line-numbers").map((n) => n.parentElement.style.top);
  assert.notDeepEqual(tops, doc.querySelectorAll(".view-line").map((l) => l.style.top), "the gutter rows line up with the lines by index, so the match by top is not exercised");
});

await check("wordOnPage places the word through the rebuilt locateWord, across the line's text nodes and the DOM's order: its gutter line, rendered column, pixel edges and a click point in its first character", () => {
  const doc = fakeDocument({ lines: rendered });
  const hit = inPage(wordOnPage, { word: "missing_backdrop", sources: pageSources() }, doc);
  assert.deepEqual(hit, { line: 5, col: 19, left: 100 + 18 * CHAR_W, right: 100 + 34 * CHAR_W, charWidth: CHAR_W, x: 100 + 18 * CHAR_W + CHAR_W * 0.4, y: 50 + 4 * LINE_H + LINE_H / 2 });
  assert.deepEqual(inPage(wordOnPage, { word: "START", lineText: "scene START", sources: pageSources() }, doc).col, 7);
  assert.deepEqual(inPage(wordOnPage, { word: "backdrop", sources: pageSources() }, doc).left, 100 + 9 * CHAR_W, "a word that is a whole node of its own, after other nodes");
  assert.deepEqual(inPage(wordOnPage, { word: "show backdrop", sources: pageSources() }, doc).right, 100 + 17 * CHAR_W, "a range that ends in a later node than it starts in");
  assert.equal(inPage(wordOnPage, { word: "missing", sources: pageSources() }, doc), null, "a word inside an identifier is not found in the page either");
  const elsewhere = { ...pageSources(), locateSrc: "() => ({ index: 0, start: 3, end: 8 })" };
  assert.deepEqual(inPage(wordOnPage, { word: "missing_backdrop", sources: elsewhere }, doc), { line: 1, col: 4, left: 100 + 3 * CHAR_W, right: 100 + 8 * CHAR_W, charWidth: CHAR_W, x: 100 + 3 * CHAR_W + CHAR_W * 0.4, y: 50 + LINE_H / 2 });
  assert.equal(inPage(wordOnPage, { word: "missing_backdrop", sources: pageSources() }, fakeDocument({ lines: rendered, numbers: ["1", "2", "3", "4", "•"] })).line, null, "a gutter row without a number places the word on no line");
});

await check("diagnosticsOnPage reads null before the problems item exists, an empty string while it has no text, and the counter and the squiggles of every severity once it does", () => {
  assert.deepEqual(inPage(diagnosticsOnPage, undefined, fakeDocument({ problems: () => null })), { problems: null, problemsLabel: null, squiggles: { error: 0, warning: 0, info: 0 } });
  assert.deepEqual(inPage(diagnosticsOnPage, undefined, fakeDocument({ problems: () => "" })).problems, "");
  assert.deepEqual(inPage(diagnosticsOnPage, undefined, fakeDocument({ problems: () => " 0  2 ", squiggles: { warning: 2 } })), { problems: "0 2", problemsLabel: "label  0  2 ", squiggles: { error: 0, warning: 2, info: 0 } });
  assert.deepEqual(inPage(diagnosticsOnPage, undefined, fakeDocument({ problems: () => "3 1", squiggles: { error: 3, warning: 1, info: 2 } })).squiggles, { error: 3, warning: 1, info: 2 });
});

await check("extensionOnPage reads the extension's own status bar item and a breadcrumb after the file's name, by the extension id and the file it is given", () => {
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "main.sd" }, fakeDocument()), { activated: true, answered: true });
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "main.sd" }, fakeDocument({ activated: false })), { activated: false, answered: true });
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "main.sd" }, fakeDocument({ crumbs: () => ["main.sd"] })), { activated: true, answered: false }, "the file's name alone is the workbench's own breadcrumb");
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "main.sd" }, fakeDocument({ crumbs: () => [] })).answered, false);
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "other.sd" }, fakeDocument()).answered, false, "a breadcrumb after another file's name is not this file's");
  assert.deepEqual(inPage(extensionOnPage, { id: EXT_ID, file: "main.sd" }, fakeDocument({ crumbs: () => ["assets", "main.sd", "START"] })).answered, true);
  assert.throws(() => inPage(extensionOnPage, { id: "other.extension", file: "main.sd" }, fakeDocument()), /has no \.statusbar-item\[id="other\.extension"\]/, "the item is looked up by the id given");
});

await check("caretOnPage reports the status bar's cursor and the caret's left edge; hoverOnPage reads only a hover with size and content and marks the one it read", () => {
  assert.deepEqual(inPage(caretOnPage, undefined, fakeDocument({ cursor: "Ln 5, Col 19", caretX: 244 })), { text: "Ln 5, Col 19", x: 244 });
  assert.deepEqual(inPage(caretOnPage, undefined, fakeDocument({ cursor: "Ln 5, Col 19" })), { text: "Ln 5, Col 19", x: null });
  const doc = fakeDocument({ hover: { text: "Cannot  find image", img: { hasSrc: true, src: "https://x/a.png", naturalWidth: 96, naturalHeight: 180, complete: true } }, hoverAfterReads: 1 });
  assert.deepEqual(inPage(hoverOnPage, undefined, doc), { present: false }, "the hidden hover element between hovers is not a hover");
  doc.state.hoverShown = true;
  assert.deepEqual(inPage(hoverOnPage, undefined, doc), { present: true, text: "Cannot find image", img: { hasSrc: true, srcHead: "https://x/a.png", rendered: "319 x 180", natural: "96 x 180", naturalWidth: 96, naturalHeight: 180, complete: true } });
  assert.ok(doc.state.marked, "the hover read is marked for the screenshot");
});

await check("a page function that reaches into module scope fails when rebuilt from its source, as it would in the page, and every shipped one runs rebuilt", () => {
  const leaky = (_, doc) => normalizeMonacoText(doc.querySelector('.statusbar-item[id*="status.problems"]').innerText);
  assert.equal(leaky(undefined, fakeDocument()), "0 0", "called as module code the helper is in reach");
  assert.throws(() => inPage(leaky, undefined, fakeDocument()), /normalizeMonacoText is not defined/, "rebuilt from source it is not");
  const doc = fakeDocument({ lines: rendered, caretX: 244 });
  for (const fn of [diagnosticsOnPage, caretOnPage, hoverOnPage, extensionOnPage]) inPage(fn, { id: EXT_ID, file: "main.sd" }, doc);
  inPage(wordOnPage, { word: "Hello", sources: pageSources() }, doc);
});

await check("cursorAt reads the status bar's selection item", () => {
  assert.deepEqual(cursorAt("Ln 8, Col 5"), { line: 8, col: 5 });
  assert.deepEqual(cursorAt("Ln 12, Col 3 (5 selected)"), { line: 12, col: 3 });
  assert.equal(cursorAt(null), null);
  assert.equal(cursorAt("UTF-8"), null);
});

await check("the caret is on the word when it is on the word's line and between the word's pixel edges, whatever column the status bar counts", () => {
  const hit = { line: 7, col: 5, left: 451, right: 495, charWidth: 8.8 };
  assert.equal(cursorOnWord(hit, "Ln 7, Col 5", 451), null);
  assert.equal(cursorOnWord(hit, "Ln 7, Col 5", 449.6), null, "the caret's edge rounds to a pixel or two before the first character");
  assert.equal(cursorOnWord(hit, "Ln 7, Col 2", 451), null, "a tab-indented line: the model column is 2, the caret is on the word");
  assert.equal(cursorOnWord(hit, "Ln 7, Col 9", 486.2), null, "the boundary before the last character");
  assert.match(cursorOnWord(hit, "Ln 7, Col 10", 495), /outside the word's 451\.\.495/, "the boundary after the last character");
  assert.match(cursorOnWord(hit, "Ln 7, Col 4", 442.2), /outside/, "the boundary before the first character");
  assert.match(cursorOnWord({ line: 7, left: 451, right: 495 }, "Ln 7, Col 4", 449), /outside/, "without a character width the slack is a pixel");
  assert.match(cursorOnWord(hit, "Ln 8, Col 5", 451), /line 8, not line 7/);
  assert.match(cursorOnWord(hit, null, 451), /no cursor position/);
  assert.match(cursorOnWord(hit, "Ln 7, Col 5", null), /no caret/);
  assert.match(cursorOnWord({ ...hit, line: null }, "Ln 3, Col 5", 451), /has no gutter number, so the line the caret is on cannot be checked; line numbers are off or relative in the served folder's \.vscode\/settings\.json, so serve a folder without that setting$/, "a word whose line cannot be placed is not vouched for by the pixels alone");
});

await check("opened is true only for the editor titled exactly as the file", () => {
  assert.equal(editorOpened("main.sd", "main.sd"), true);
  assert.equal(editorOpened("a_main.sd", "main.sd"), false);
  assert.equal(editorOpened("MAIN.SD", "main.sd"), false);
  assert.equal(editorOpened(null, "main.sd"), false);
});

await check("a hover image counts as loaded only with a src, complete, and a natural size", () => {
  assert.equal(hoverImageFailure(null), null, "a hover without an image is judged by --hover-image, not here");
  assert.equal(hoverImageFailure({ hasSrc: true, complete: true, naturalWidth: 96, naturalHeight: 180 }), null);
  assert.match(hoverImageFailure({ hasSrc: true, complete: true, naturalWidth: 0, naturalHeight: 0 }), /failed to load: natural size 0 x 0; the src the web workbench could not fetch is in the report's img\.srcHead, and this is the extension's bug rather than the driver's$/);
  assert.match(hoverImageFailure({ hasSrc: true, complete: false, naturalWidth: 0, naturalHeight: 0 }), /not finished loading/);
  assert.match(hoverImageFailure({ hasSrc: false, complete: true, naturalWidth: 0, naturalHeight: 0 }), /no src/);
});

const reading = (problems) => ({ problems, squiggles: { error: 0, warning: 0, info: 0 } });
const same = (n, problems = "0 0") => Array(n).fill(reading(problems));

const ALIVE = { activated: true, answered: true };

await check("a reading counts only when the counter carried a number", () => {
  assert.equal(usableReading(reading("0 0")), true);
  assert.equal(usableReading(reading("Warnings 2")), true);
  assert.equal(usableReading(reading("")), false);
  assert.equal(usableReading(reading("No problems")), false, "text without a count is not a count");
  assert.equal(usableReading(reading(null)), false);
  assert.equal(usableReading(undefined), false);
  assert.deepEqual(SETTLE, { stableReads: 8, minReads: 25 });
});

await check("readings that never change settle only after the floor, and only once the extension activated and the language server answered", () => {
  assert.equal(isSettled(same(7), undefined, ALIVE), false);
  assert.equal(isSettled(same(8), undefined, ALIVE), false, "eight identical readings are the workbench before the server");
  assert.equal(isSettled(same(24), undefined, ALIVE), false);
  assert.equal(isSettled(same(25), undefined, ALIVE), true);
  assert.match(settleState(same(24), undefined, ALIVE).why, /never changed from the workbench's own value and 24 of the 25 a clean file needs were taken/);
  assert.equal(isSettled(same(25)), false, "no signal is no proof the build ran");
  assert.match(settleState(same(25), undefined, { activated: false, answered: true }).why, /never changed from the workbench's own value and the extension never showed itself \(no status bar item of its own in the page\), which is what a build that never ran looks like; read consoleErrors past the pre-existing noise and the server log `status` names, and confirm --file and the served folder/);
  assert.match(settleState(same(25), undefined, { activated: true, answered: false }).why, /no document symbol appeared.*`scene DriverProbe` on the first line followed by `end` on the next line/);
  assert.match(settleState(same(25), undefined, { activated: true, answered: false }).why, /already has a scene.*`breadcrumbs.filePath` and `breadcrumbs.symbolPath` to `on`/);
  assert.match(settleState(same(25), undefined, { activated: true, answered: false }).why, /`up --sd <scratch-file>`.*`down` then `up --project <scratch-folder>`.*Rerun verify/);
  assert.equal(isSettled(same(40), undefined, { activated: true, answered: false }), false, "more readings are not the answer");
  assert.equal(isSettled([...same(3), ...same(8, "0 2")]), true, "a series that changed is the server's own answer and needs no other signal");
});

await check("a reading is the whole snapshot: squiggles still being painted under a settled counter are a change", () => {
  const painted = { problems: "0 2", squiggles: { error: 0, warning: 2, info: 0 } };
  assert.equal(isSettled([...same(3, "0 2"), ...Array(8).fill(painted)]), true, "the squiggles changed under an unchanged counter, then held");
  assert.equal(isSettled([...same(20, "0 2"), ...Array(5).fill(painted)]), false, "the last eight disagree on the squiggles alone");
  assert.equal(isSettled(same(25, "0 2"), undefined, ALIVE), true);
});

await check("readings that change and then hold settle as soon as they have held", () => {
  const series = [...same(3), ...same(8, "0 2")];
  assert.equal(isSettled(series), true);
  assert.equal(isSettled(series.slice(0, -1)), false, "seven held readings are not eight");
  assert.match(settleState(series.slice(0, -1)).why, /the last 8 readings did not agree, so the diagnostics were still changing; raise --settle, and check whether a vitest run is saturating the machine$/);
  assert.match(settleState(same(3)).why, /3 readings carried a count and 8 that agree are needed/);
});

await check("a reading with no count is no reading wherever it falls, and never the settled value", () => {
  assert.equal(isSettled([reading(null), ...same(8)], undefined, ALIVE), false, "null then eight of the workbench's own value is the workbench before the server");
  assert.equal(isSettled([reading(""), ...same(8)], undefined, ALIVE), false, "an item with no text yet is not the workbench's value either");
  assert.equal(isSettled([reading(null), reading(null), ...same(8)], undefined, ALIVE), false);
  assert.equal(isSettled([reading(null), ...same(24)], undefined, ALIVE), false);
  assert.equal(isSettled([reading(""), ...same(24)], undefined, ALIVE), false);
  assert.equal(isSettled([reading(null), ...same(25)], undefined, ALIVE), true);
  assert.equal(isSettled([reading(null), ...same(2), ...same(8, "0 2")]), true);
  assert.equal(isSettled([...same(3), reading(null), ...same(8)], undefined, ALIVE), false, "a counter that vanished for a second is not the change the rule waits for");
  assert.equal(isSettled([...same(3), reading(""), ...same(8)], undefined, ALIVE), false);
  assert.equal(isSettled([...same(3), reading(null), ...same(21)], undefined, ALIVE), false, "twenty-four readings with a count are not the floor");
  assert.equal(isSettled([...same(3), reading(null), ...same(22)], undefined, ALIVE), true, "the readings around a vanished one still count toward the floor");
  assert.equal(isSettled([reading("0 2"), ...same(8, null)]), false, "a null tail is not a settled value");
  assert.equal(isSettled([...same(3), ...same(8, "0 2"), reading(null)]), false, "a last reading with no count settles nothing");
  assert.match(settleState([...same(8, "0 2"), reading("")]).why, /the last reading carried no count \(""\)/);
  assert.equal(isSettled(Array(30).fill(reading(null))), false, "a status bar that never appears never settles");
});

await check("a change inside the tail is not settled", () => {
  const series = [...same(20, "0 1"), ...same(4, "0 2"), ...same(4, "0 3")];
  assert.equal(isSettled(series), false);
});

await check("the settle thresholds are parameters", () => {
  assert.equal(isSettled(same(3, "0 1"), { stableReads: 3, minReads: 3 }, ALIVE), true);
  assert.equal(isSettled([reading("0 1"), reading("0 2"), reading("0 2")], { stableReads: 2, minReads: 10 }), true);
});

await check("an unsettled run reports the last reading and a failure naming the rule not met; a settled one reports no failure", () => {
  const settled = diagnosticsOutcome([...same(3), ...same(8, "0 2")], 11, 60);
  assert.equal(settled.settled, true);
  assert.equal(settled.failure, null);
  assert.deepEqual(settled.diagnostics, reading("0 2"));
  const cut = diagnosticsOutcome(same(1), 0, 30);
  assert.equal(cut.settled, false);
  assert.match(cut.failure, /^the diagnostics had not settled after 0 s \(--settle 30\): 1 reading carried a count and 8 that agree are needed; the numbers reported are the last reading, not a result$/);
  assert.deepEqual(cut.diagnostics, reading("0 0"));
  assert.match(diagnosticsOutcome(same(9, "0 2"), 60, 60).failure, /had not settled after 60 s \(--settle 60\): the readings never changed/, "the floor for a file that never changes is not met");
  assert.match(diagnosticsOutcome(same(30), 60, 60, undefined, { activated: false, answered: false }).failure, /the extension never showed itself/);
  assert.equal(diagnosticsOutcome(same(30), 60, 60, undefined, ALIVE).failure, null);
  assert.equal(diagnosticsOutcome([], 0, 0).diagnostics, null);
  assert.equal(READ_ALLOWANCE_S, 5);
  assert.equal(SETTLE_FLOOR_S, 30, "the floor is the readings a clean file needs, one a second, plus the allowance for taking them");
  assert.equal(DEFAULT_SETTLE_S, 60);
});

const spec = { "--sd": "value", "--settle": "number", "--headed": "flag" };

await check("flags parse into values, numbers and booleans", () => {
  assert.deepEqual(parseFlags(["--sd", "repro.sd", "--headed", "--settle", "0"], spec), { opts: { "--sd": "repro.sd", "--headed": true, "--settle": 0 } });
  assert.deepEqual(parseFlags([], spec), { opts: {} });
});

await check("an unknown flag is refused by name, including one that names an Object property", () => {
  assert.deepEqual(parseFlags(["--shot"], spec), { error: "unknown option --shot" });
  assert.deepEqual(parseFlags(["constructor"], spec), { error: "unknown option constructor" });
});

await check("a value flag with nothing usable after it is refused: the end, an empty string, or another flag", () => {
  assert.deepEqual(parseFlags(["--sd"], spec), { error: "--sd needs a value" });
  assert.deepEqual(parseFlags(["--sd", ""], spec), { error: "--sd needs a value" });
  assert.deepEqual(parseFlags(["--sd", "--headed"], spec), { error: "--sd needs a value" });
});

await check("a value that only looks like a flag is a value", () => {
  assert.deepEqual(parseFlags(["--sd", "-- a Luau comment"], spec), { opts: { "--sd": "-- a Luau comment" } });
  assert.deepEqual(parseFlags(["--sd", "--typo"], spec), { opts: { "--sd": "--typo" } });
  assert.deepEqual(parseFlags(["--sd", "constructor"], spec), { opts: { "--sd": "constructor" } });
});

await check("a number flag takes digits with an optional fraction and refuses everything else", () => {
  assert.deepEqual(parseFlags(["--settle", "12.5"], spec), { opts: { "--settle": 12.5 } });
  assert.deepEqual(parseFlags(["--settle", "60"], spec), { opts: { "--settle": 60 } });
  for (const bad of ["60s", "-1", "abc", " ", "0x10", "+3", "5.", "\n7", "Infinity", "1_0", "1e3"]) {
    assert.deepEqual(parseFlags(["--settle", bad], spec), { error: `--settle needs a number of seconds, not ${JSON.stringify(bad)}` }, `accepted ${JSON.stringify(bad)}`);
  }
});

function fakePage(doc, acts, readCost = () => {}) {
  const s = doc.state;
  let explorerPage = 0;
  const matches = (row, has) => {
    if (!has) return true;
    assert.equal(has.sel, ".label-name", `the row filter looks at ${has.sel}`);
    const t = has.hasText;
    return t instanceof RegExp ? t.test(row.name) : typeof t === "string" ? row.name.toLowerCase().includes(t.toLowerCase()) : true;
  };
  const rows = (sel, has) => {
    const level = /\[aria-level="(\d+)"\]/.exec(sel)?.[1];
    return s.explorer.filter((r) => (level == null || String(r.level) === level) && matches(r, has));
  };
  const rowLocator = (sel, has) => ({
    filter: (opts) => rowLocator(sel, opts.has),
    first: () => rowLocator(sel, has),
    count: async () => rows(sel, has).length,
    waitFor: async () => {
      if (!rows(sel, has).length) throw new Error("Timeout 60000ms exceeded.\n  waiting for locator");
    },
    click: async () => {
      const row = rows(sel, has)[0];
      acts.push(["open", row.name, row.level]);
      for (const t of s.tabs) t.active = false;
      s.tabs.push({ title: s.tabTitle ?? row.name, active: true });
    },
  });
  const text = (value) => ({ first: () => text(value), textContent: async () => value });
  const locator = (sel, opts) => {
    if (sel.startsWith(".explorer-folders-view .monaco-list-row")) return rowLocator(sel, null);
    if (sel === '.explorer-folders-view .monaco-list[role="tree"]') return {
      evaluate: async (read) => read({
        querySelector: () => ({
          getAttribute: (attr) => attr === "data-last-element" ? String(!s.nextExplorerPage) : String(explorerPage),
        }),
        getAttribute: () => "explorer-item",
      }),
      press: async (key) => {
        acts.push(["explorer", key]);
        if (key === "PageDown" && s.nextExplorerPage && !s.explorerStalled) {
          s.explorer = s.nextExplorerPage;
          s.nextExplorerPage = s.lastExplorerPage;
          s.lastExplorerPage = null;
          explorerPage++;
        }
      },
    };
    if (sel === ".label-name") return { sel, hasText: opts?.hasText };
    const active = () => s.tabs.find((t) => t.active)?.title ?? null;
    const dot = (t) => (s.splitSuffix && t != null && t.lastIndexOf(".") > 0 ? t.lastIndexOf(".") : -1);
    if (sel === ".tabs-container .tab.active .label-name") {
      const t = active();
      return text(dot(t) < 0 ? t : t.slice(0, dot(t)));
    }
    if (sel === ".tabs-container .tab.active .label-suffix") {
      const t = active();
      const shown = () => (dot(t) < 0 || (s.suffixLate && !s.suffixWaited) ? [] : [t.slice(dot(t))]);
      const suffixLocator = {
        first: () => suffixLocator,
        waitFor: async () => {
          s.suffixWaited = true;
          if (dot(t) < 0) throw new Error("Timeout 5000ms exceeded.");
        },
        allTextContents: async () => shown(),
      };
      return suffixLocator;
    }
    if (sel === ".tabs-container .tab .label-name") return text(s.tabs[0]?.title ?? null);
    if (sel === "[data-drive-hover]") return { first: () => locator(sel), screenshot: async ({ path: p }) => acts.push(["shot", sel, p]) };
    throw new Error(`the scripted page has no ${sel}`);
  };
  return {
    evaluate: (fn, arg) => {
      acts.push(["evaluate", fn.name, arg]);
      readCost();
      return inPage(fn, arg, doc);
    },
    waitForSelector: async (sel) => acts.push(["wait", sel]),
    locator,
    mouse: { click: async (x, y) => acts.push(["click", x, y]) },
    keyboard: {
      press: async (key) => {
        acts.push(["key", key]);
        if (key === "Control+i") s.hoverShown = true;
      },
    },
    screenshot: async ({ path: p }) => acts.push(["shot", "page", p]),
  };
}

const script = (values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

const RECORD = { url: "http://localhost:34123", pid: 1, builds: path.join(DATA, "builds", "stable"), project: path.join(DATA, "projects", "34123") };
const BUILD = { artifacts: 3, oldest: "vscode-sparkdown/out/extension.js", builtAt: "2026-09-08T00:00:00.000Z" };
const verifyDeps = (doc, over = {}, readCostMs = 0) => {
  let t = 0;
  const acts = [];
  const logs = [];
  const page = fakePage(doc, acts, () => {
    t += readCostMs;
  });
  return {
    acts,
    logs,
    log: (m) => logs.push(m),
    die: (m) => {
      throw new Refusal(m);
    },
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    stateFile: path.join(FIXTURE_ROOT, "repo", ".agents", "skills", "drive-vscode-web", ".state.json"),
    readState: () => RECORD,
    recordStands: async () => true,
    isUp: async () => true,
    extensionId: () => doc.state.extensionId,
    checkBuild: () => BUILD,
    aliasWorkbenchCss: (builds) => {
      acts.push(["alias", builds]);
      return { aliased: [] };
    },
    withWorkbench: async (url, opts, fn) => {
      acts.push(["workbench", url, opts.headless]);
      return fn({ page, consoleLines: ["[log] fine", "[pageerror] Not Found"] });
    },
    readFile: () => "return 1 + 1",
    ...over,
  };
};
const keys = (deps) => deps.acts.filter((a) => a[0] === "key").map((a) => a[1]);
const evaluated = (deps) => deps.acts.filter((a) => a[0] === "evaluate").map((a) => a[1]);
const hoverDoc = (extra = {}) => fakeDocument({ lines: rendered, problems: script([null, "", "0 0", "0 0", "0 2"]), squiggles: { warning: 2 }, cursor: "Ln 5, Col 19", caretX: 100 + 18 * CHAR_W, hover: { text: "Cannot find image named 'missing_backdrop'" }, ...extra });

function completionDeps({
  actual = "Ln 5, Col 8",
  destination = "Press 'Enter' to go to line 5 at column 8.",
  labels = ["happy", "sad"],
  prefixLabels,
  automatic = false,
  caretError,
} = {}) {
  const deps = verifyDeps(hoverDoc({ cursor: actual }));
  const withWorkbench = deps.withWorkbench;
  deps.withWorkbench = (url, opts, run) => withWorkbench(url, opts, ({ page, consoleLines }) => {
    const locator = page.locator;
    let shownLabels = labels;
    const widget = {
      first: () => widget,
      locator: () => widget,
      isVisible: async () => shownLabels.length > 0,
      async waitFor() {
        if (!shownLabels.length || (!automatic && !keys(deps).includes("Control+Space"))) {
          const error = new Error("suggestions did not appear");
          error.name = "TimeoutError";
          throw error;
        }
      },
      evaluate(read) {
        return read({
          querySelectorAll: (selector) => selector === ".monaco-list-row" ? shownLabels.map((label, index) => ({
            querySelector: (child) => ({
              ".label-name": { innerText: label },
              ".details-label": { innerText: "mia attribute" },
            })[child] ?? null,
            matches: (state) => state === ".focused" && index === 0,
          })) : [],
        });
      },
    };
    page.locator = (sel, options) => {
      if (sel === ".quick-input-widget input:visible") return {
        first: () => page.locator(sel),
        fill: async (value) => deps.acts.push(["goto", value]),
        press: async (key) => deps.acts.push(["key", key]),
        waitFor: async () => {},
      };
      if (sel === ".quick-input-widget .quick-input-list .monaco-list-row:visible") return {
        first: () => ({ innerText: async () => destination }),
      };
      if (sel === '.statusbar-item[id*="status.editor.selection"]') return {
        first: () => page.locator(sel),
        innerText: async () => {
          if (caretError) throw caretError;
          return actual;
        },
        filter: ({ hasText }) => ({
          waitFor: async () => {
            if (caretError) throw caretError;
            if (!hasText.test(actual)) {
              const error = new Error("caret did not reach requested position");
              error.name = "TimeoutError";
              throw error;
            }
          },
        }),
      };
      if (sel === ".suggest-widget.visible:visible") return widget;
      return locator(sel, options);
    };
    page.keyboard.type = async (value) => {
      deps.acts.push(["type", value]);
      shownLabels = prefixLabels ?? labels;
    };
    page.keyboard.insertText = async (value) => deps.acts.push(["insert", value]);
    return run({ page, consoleLines });
  });
  return deps;
}

await check("verify types completion text at the requested caret and reports the rendered labels and selected item", async () => {
  const deps = completionDeps();
  const { report, exitCode } = await verify(["--complete", "5:8=:face.=h", "--shot", "suggestions.png"], deps);
  assert.equal(exitCode, 0, JSON.stringify(report.failed));
  assert.deepEqual(report.completion, {
    line: 5, col: 8, cursor: "Ln 5, Col 8", typed: ":face.=h",
    popupPresent: true, options: ["happy", "sad"], selected: { label: "happy", detail: "mia attribute" },
  });
  assert.deepEqual(deps.acts.filter(([kind]) => ["key", "goto", "insert", "shot"].includes(kind)), [
    ["key", "Escape"], ["key", "Control+g"], ["goto", ":5:8"], ["key", "Enter"],
    ["insert", ":face.=h"], ["key", "Control+Space"], ["shot", "page", "suggestions.png"],
  ]);
  assert.equal(report.settled, true);
});

await check("verify keeps automatic suggestions open and reports when neither automatic nor explicit suggestions appear", async () => {
  const auto = completionDeps({ automatic: true });
  assert.equal((await verify(["--complete", "5:8=:"], auto)).exitCode, 0);
  assert.equal(keys(auto).includes("Control+Space"), false);
  const absent = await verify(["--complete", "5:8=:"], completionDeps({ labels: [] }));
  assert.equal(absent.exitCode, 1);
  assert.equal(absent.report.completion.popupPresent, false);
  assert.match(absent.report.failed[0], /no suggestions opened/);
});

await check("verify refuses invalid completion input and avoids typing at a clamped caret", async () => {
  for (const spec of ["5:8", "5:8=", "0:8=x", "5:9007199254740992=x"]) {
    await refuses(verify(["--complete", spec], completionDeps()), /--complete needs <line>:<col>=<text>/);
  }
  const deps = completionDeps({ actual: "Ln 5, Col 7", destination: "Press 'Enter' to go to line 5 at column 7." });
  const { report, exitCode } = await verify(["--complete", "5:8=:"], deps);
  assert.equal(exitCode, 1);
  assert.match(report.failed[0], /requested 5:8.*Go to Line reported.*line 5 at column 7/);
  assert.equal(deps.acts.some(([kind]) => kind === "insert" || kind === "type"), false);
  assert.equal(keys(deps).includes("Enter"), false);
});

await check("verify accepts a Go to Line destination after a wide character even when the status bar counts it differently", async () => {
  const deps = completionDeps({ actual: "Ln 5, Col 7" });
  const { report, exitCode } = await verify(["--complete", "5:8=:"], deps);
  assert.equal(exitCode, 0, JSON.stringify(report.failed));
  assert.equal(report.completion.cursor, "Ln 5, Col 7");
  assert.deepEqual(deps.acts.find(([kind]) => kind === "insert"), ["insert", ":"]);
});

await check("verify inserts the final query in one edit so visible prefix results cannot win over a pending retrigger", async () => {
  const deps = completionDeps({ automatic: true, prefixLabels: ["face"] });
  const { report, exitCode } = await verify(["--complete", "5:8=:face."], deps);
  assert.equal(exitCode, 0, JSON.stringify(report.failed));
  assert.deepEqual(report.completion.options, ["happy", "sad"]);
  assert.equal(report.completion.selected.label, "happy");
});

await check("verify preserves an unexpected browser failure while waiting for the completion caret", async () => {
  const deps = completionDeps({ caretError: new Error("Target page has been closed") });
  const { report, exitCode } = await verify(["--complete", "5:8=:"], deps);
  assert.equal(exitCode, 1);
  assert.deepEqual(report.failed, ["verify threw: Target page has been closed"]);
  assert.equal(deps.acts.some(([kind]) => kind === "insert" || kind === "type"), false);
});

await check("verify fails on an unclassified console error even when diagnostics settle", async () => {
  const deps = verifyDeps(hoverDoc());
  const withWorkbench = deps.withWorkbench;
  deps.withWorkbench = (url, options, fn) => withWorkbench(url, options, context => fn({ ...context, consoleLines: ["[error] semantic token worker crashed"] }));
  const result = await verify([], deps);
  assert.equal(result.exitCode, 1);
  assert.match(result.report.failed.join("\n"), /semantic token worker crashed/);
});

await check("verify opens the file, waits for the counter to change and hold, clicks the word, opens the hover by keyboard, screenshots, prints the report and exits 0", async () => {
  const deps = verifyDeps(hoverDoc());
  const { report, exitCode } = await verify(["--hover", "missing_backdrop", "--shot", "after.png", "--hover-shot", "hover.png", "--probe", "p.js"], deps);
  assert.equal(exitCode, 0, JSON.stringify(report.failed));
  assert.deepEqual(report.failed, []);
  assert.equal(report.url, RECORD.url);
  assert.equal(report.project, RECORD.project);
  assert.deepEqual(report.build, BUILD);
  assert.equal(report.file, "main.sd");
  assert.equal(report.editor, "main.sd");
  assert.equal(report.opened, true);
  assert.equal(report.settled, true);
  assert.equal(report.settledAfterS, 11, "null, an empty item and two of the workbench's own value, then the change held for eight readings a second apart");
  assert.deepEqual(report.diagnostics, { problems: "0 2", problemsLabel: "label 0 2", squiggles: { error: 0, warning: 2, info: 0 } });
  assert.deepEqual(report.hover, { word: "missing_backdrop", line: 5, col: 19, cursor: "Ln 5, Col 19", present: true, text: "Cannot find image named 'missing_backdrop'", img: null });
  assert.deepEqual(report.extension, { activated: true, answered: true });
  assert.equal(report.screenshot, path.resolve("after.png"));
  assert.equal(report.hoverScreenshot, path.resolve("hover.png"));
  assert.equal(report.probe, 2);
  assert.deepEqual(report.consoleErrors, []);
  assert.equal(report.consoleNoise["Not Found page error"], 1);
  assert.equal(report.consoleNoise["package.nls.json 404"], 0);
  assert.deepEqual(deps.acts.slice(0, 4), [["alias", RECORD.builds], ["workbench", RECORD.url, true], ["wait", ".monaco-workbench"], ["open", "main.sd", 1]], "the row clicked is the file's own at the top level, not the subfolder's file of the same name that comes first in the DOM, nor the name that extends it");
  assert.equal(TOP_ROW, '.explorer-folders-view .monaco-list-row[aria-level="1"]');
  assert.equal(evaluated(deps).filter((n) => n === "diagnosticsOnPage").length, 12);
  assert.equal(evaluated(deps).filter((n) => n === "extensionOnPage").length, 12, "the extension's marks are read alongside every diagnostics reading");
  assert.deepEqual(deps.acts.find((a) => a[0] === "evaluate" && a[1] === "extensionOnPage")[2], { id: EXT_ID, file: "main.sd" });
  assert.equal(evaluated(deps).filter((n) => n === "hoverOnPage").length, 3, "the hover opened on the third read after Ctrl+K Ctrl+I, and the driver kept asking until it did");
  const word = deps.acts.find((a) => a[0] === "evaluate" && a[1] === "wordOnPage");
  assert.deepEqual(word[2], { word: "missing_backdrop", lineText: undefined, sources: pageSources() }, "the page rebuilds the word location from the module's own sources");
  assert.deepEqual(deps.acts.find((a) => a[0] === "click"), ["click", 100 + 18 * CHAR_W + CHAR_W * 0.4, 50 + 4 * LINE_H + LINE_H / 2]);
  assert.deepEqual(keys(deps), ["Control+k", "Control+i"]);
  assert.deepEqual(deps.acts.filter((a) => a[0] === "shot"), [["shot", "[data-drive-hover]", "hover.png"], ["shot", "page", "after.png"]]);
  assert.equal(JSON.parse(deps.logs.at(-1)).settledAfterS, 11, "the report is printed");
});

await check("served debugging refuses stale complete-runtime artifacts before opening the browser", async () => {
  const checked = [];
  const deps = verifyDeps(hoverDoc(), { checkBuild: surface => { checked.push(surface); throw new Refusal("stale game webview"); } });
  await assert.rejects(verify(["--debug"], deps), /stale game webview/);
  assert.deepEqual(checked, ["desktop"]);
  assert.equal(deps.acts.some(a => a[0] === "workbench"), false);
});

await check("verify refuses a bad option, a hover flag without --hover, a --settle below the floor, and a server it cannot vouch for, before opening a browser", async () => {
  for (const [args, re] of [
    [["--bogus"], /^verify: unknown option --bogus$/],
    [["--line", "x"], /^verify: --line needs --hover$/],
    [["--hover-shot", "h.png"], /^verify: --hover-shot needs --hover$/],
    [["--hover-image"], /^verify: --hover-image needs --hover$/],
    [["--settle", "abc"], /^verify: --settle needs a number of seconds, not "abc"$/],
    [["--settle", "10"], /^verify: --settle 10 is below 30, the 25 readings \(one a second\) a file the server finds clean needs before the settle rule can call it settled plus 5 s to take them; the default is 60$/],
    [["--settle", "25"], /--settle 25 is below 30/],
    [["--settle", "0"], /--settle 0 is below 30/],
  ]) {
    const deps = verifyDeps(hoverDoc());
    await refuses(verify(args, deps), re);
    assert.deepEqual(deps.acts, [], `${args.join(" ")} reached the browser`);
  }
  await refuses(verify([], verifyDeps(hoverDoc(), { readState: () => null })), /^no server URL; run `node .*driver\.mjs up --sd <file\.sd>` first$/);
  const stale = verifyDeps(hoverDoc(), { recordStands: async () => false });
  await refuses(verify([], stale), /records pid 1, which is not the server it started; `down` then `up`/);
  assert.deepEqual(stale.acts, []);
  await refuses(verify([], verifyDeps(hoverDoc(), { isUp: async () => false })), /does not answer; `down` then `up`/);
  const old = verifyDeps(hoverDoc(), {
    checkBuild: () => {
      throw new Refusal("vscode-sparkdown/out/extension.js (built t) is older than packages/sparkdown/src/a.ts (t2)");
    },
  });
  await refuses(verify(["--hover", "missing_backdrop"], old), /is older than packages\/sparkdown\/src\/a\.ts/);
  assert.deepEqual(old.acts, [], "a stale build opened a browser");
});

await check("verify on a clean file settles at the floor, and a counter that appears empty or vanishes for a second only delays the floor", async () => {
  const clean = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]) }));
  let r = await verify(["--settle", "30"], clean);
  assert.equal(r.exitCode, 0, JSON.stringify(r.report.failed));
  assert.equal(r.report.settledAfterS, 24, "25 readings a second apart");
  assert.deepEqual(r.report.extension, { activated: true, answered: true });
  const empty = verifyDeps(fakeDocument({ lines: rendered, problems: script(["", "0 0"]) }));
  r = await verify(["--settle", "30"], empty);
  assert.equal(r.report.settledAfterS, 25, "the empty first reading is not the value the rest changed from");
  const blink = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0", "0 0", "0 0", null, "0 0"]) }));
  r = await verify(["--settle", "30"], blink);
  assert.equal(r.report.settledAfterS, 25, "a null in the middle is not a change");
  assert.equal(r.exitCode, 0);
});

await check("the floor leaves room for the readings themselves: a clean file settles at --settle 30 when every page evaluation costs 80 ms", async () => {
  const costly = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]) }), {}, 80);
  const r = await verify(["--settle", String(SETTLE_FLOOR_S)], costly);
  assert.equal(r.exitCode, 0, `25 readings at 160 ms each over 24 s of sleeps do not fit the floor: ${JSON.stringify(r.report.failed)}`);
  assert.equal(r.report.settledAfterS, 28, "24 sleeps and 25 readings of two evaluations at 80 ms");
});

await check("a clean file settles only once the extension activated and the language server answered; without either the run fails at its budget naming what was missing", async () => {
  const dead = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]), activated: false }));
  let r = await verify(["--settle", "30"], dead);
  assert.equal(r.exitCode, 1);
  assert.equal(r.report.settled, false);
  assert.equal(r.report.settledAfterS, 30);
  assert.deepEqual(r.report.extension, { activated: false, answered: true });
  assert.match(r.report.failed[0], /^the diagnostics had not settled after 30 s \(--settle 30\): the readings never changed from the workbench's own value and the extension never showed itself \(no status bar item of its own in the page\), which is what a build that never ran looks like; read consoleErrors past the pre-existing noise and the server log `status` names, and confirm --file and the served folder; the numbers reported are the last reading, not a result$/);
  const mute = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]), crumbs: () => ["main.sd"] }));
  r = await verify(["--settle", "30"], mute);
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.report.extension, { activated: true, answered: false });
  assert.match(r.report.failed[0], /no document symbol appeared/);
  const late = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]), crumbs: script([...Array(27).fill(["main.sd"]), ["main.sd", "…"]]) }));
  r = await verify(["--settle", "30"], late);
  assert.equal(r.exitCode, 0, JSON.stringify(r.report.failed));
  assert.equal(r.report.settledAfterS, 27, "the readings went on past the floor until the server answered");
  const found = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0", "0 0", "0 2"]), activated: false }));
  r = await verify([], found);
  assert.equal(r.exitCode, 0, "a counter that changed is the server's own answer");
  assert.deepEqual(r.report.extension, { activated: false, answered: true }, "the marks are still reported");
  const acme = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0"]), extensionId: "acme.other", crumbs: () => ["other.sd", "START"] }));
  r = await verify(["--file", "other.sd", "--settle", "30"], acme);
  assert.equal(r.exitCode, 0, `the marks are read for the extension served and the file opened: ${JSON.stringify(r.report.failed)}`);
  assert.deepEqual(acme.acts.find((a) => a[0] === "evaluate" && a[1] === "extensionOnPage")[2], { id: "acme.other", file: "other.sd" });
});

await check("a run whose readings never settle is a failed entry naming the rule, exit 1, with the last reading as its numbers", async () => {
  const flapping = verifyDeps(hoverDoc({ problems: script(Array.from({ length: 40 }, (_, i) => (i % 2 ? "0 2" : "0 1"))) }));
  let r = await verify(["--settle", "30", "--hover", "missing_backdrop"], flapping);
  assert.equal(r.exitCode, 1);
  assert.equal(r.report.settled, false);
  assert.equal(r.report.settledAfterS, 30);
  assert.deepEqual(r.report.failed, ["the diagnostics had not settled after 30 s (--settle 30): the last 8 readings did not agree, so the diagnostics were still changing; raise --settle, and check whether a vitest run is saturating the machine; the numbers reported are the last reading, not a result"]);
  assert.equal(r.report.diagnostics.problems, "0 1");
  assert.ok(r.report.hover.present, "the hover is still asked for, so the report says what the workbench shows");
  const vanished = verifyDeps(fakeDocument({ lines: rendered, problems: script(["0 0", "0 0", "0 2", "0 2", "0 2", "0 2", "0 2", "0 2", "0 2", null]) }));
  r = await verify(["--settle", "30"], vanished);
  assert.equal(r.exitCode, 1);
  assert.match(r.report.failed[0], /the last reading carried no count \(null\)/);
});

await check("a hover is judged by the caret: off the word, or on a line with no gutter number, is a failure and no hover is asked for", async () => {
  const off = verifyDeps(hoverDoc({ caretX: 100 }));
  let r = await verify(["--hover", "missing_backdrop"], off);
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.report.failed, ['the cursor did not land on "missing_backdrop" at Ln 5, Col 19: the caret is at x=100, outside the word\'s 244..372']);
  assert.deepEqual(keys(off), []);
  const unnumbered = verifyDeps(hoverDoc({ numbers: ["1", "2", "3", "4", "•"] }));
  r = await verify(["--hover", "missing_backdrop"], unnumbered);
  assert.match(r.report.failed[0], /the word's line has no gutter number, so the line the caret is on cannot be checked; line numbers are off or relative in the served folder's \.vscode\/settings\.json, so serve a folder without that setting$/);
  assert.equal(r.report.hover.line, null);
  const absent = verifyDeps(hoverDoc());
  r = await verify(["--hover", "nowhere"], absent);
  assert.deepEqual(r.report.failed, ['"nowhere" is not a whole word on a rendered line; give the whole identifier when the word sits inside a longer one, and keep the line near the top of the file, since only the lines in the viewport are rendered']);
  const wrongLine = verifyDeps(hoverDoc({ cursor: "Ln 6, Col 19" }));
  r = await verify(["--hover", "missing_backdrop"], wrongLine);
  assert.match(r.report.failed[0], /the cursor is on line 6, not line 5/);
});

await check("--hover-image fails a hover without an image; an image that did not load fails whether or not it was required", async () => {
  const none = verifyDeps(hoverDoc());
  let r = await verify(["--hover", "missing_backdrop", "--hover-image"], none);
  assert.deepEqual(r.report.failed, ['the hover on "missing_backdrop" carries no image (--hover-image)']);
  const broken = verifyDeps(hoverDoc({ hover: { text: "", img: { hasSrc: true, src: "https://x/a.png", naturalWidth: 0, naturalHeight: 0, complete: true } } }));
  r = await verify(["--hover", "missing_backdrop"], broken);
  assert.deepEqual(r.report.failed, ["the hover's image failed to load: natural size 0 x 0; the src the web workbench could not fetch is in the report's img.srcHead, and this is the extension's bug rather than the driver's"]);
  const loaded = verifyDeps(hoverDoc({ hover: { text: "", img: { hasSrc: true, src: "https://x/a.png", naturalWidth: 96, naturalHeight: 180, complete: true } } }));
  r = await verify(["--hover", "missing_backdrop", "--hover-image"], loaded);
  assert.deepEqual(r.report.failed, []);
  assert.equal(r.report.hover.img.natural, "96 x 180");
  const never = verifyDeps(hoverDoc({ hover: null }));
  r = await verify(["--hover", "missing_backdrop"], never);
  assert.deepEqual(r.report.failed, ['no hover opened on "missing_backdrop" within 10 s of Ctrl+K Ctrl+I: the extension answers a hover only on an image reference or a word under a diagnostic, so read the report\'s diagnostics and pick such a word']);
});

await check("verify reaches an off-screen root file even with a visible nested namesake", async () => {
  const doc = fakeDocument({ lines: rendered, explorer: [
    { name: "nested", level: 1 },
    { name: "main.sd", level: 2 },
    { name: "extra1.sd", level: 1 },
  ] });
  doc.state.nextExplorerPage = [{ name: "extra2.sd", level: 1 }, { name: "main.sd", level: 1 }];
  const deps = verifyDeps(doc);
  const result = await verify([], deps);
  assert.equal(result.report.opened, true, result.report.failed.join("\n"));
  assert.equal(result.report.editor, "main.sd");
  assert.deepEqual(deps.acts.find((act) => act[0] === "open"), ["open", "main.sd", 1]);
});

await check("verify reports stalled scrolling before collecting evidence from another tab", async () => {
  const doc = fakeDocument({ lines: rendered, explorer: [{ name: "extra1.sd", level: 1 }] });
  doc.state.nextExplorerPage = [{ name: "main.sd", level: 1 }];
  doc.state.explorerStalled = true;
  const deps = verifyDeps(doc);
  const result = await verify([], deps);
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.opened, false);
  assert.match(result.report.failed[0], /Explorer stopped scrolling.*may still be off-screen/);
  assert.doesNotMatch(result.report.failed[0], /served folder/);
  assert.deepEqual(deps.acts.filter(([act]) => act === "explorer"), [["explorer", "Home"], ["explorer", "PageDown"]]);
  assert.ok(!evaluated(deps).includes("diagnosticsOnPage"));
});

await check("verify reports an expired Explorer scan that was still advancing", async () => {
  const doc = fakeDocument({ lines: rendered, explorer: [{ name: "extra1.sd", level: 1 }] });
  doc.state.nextExplorerPage = [{ name: "extra2.sd", level: 1 }];
  doc.state.lastExplorerPage = [{ name: "main.sd", level: 1 }];
  const deps = verifyDeps(doc, { now: script([0, 0, 60_000]) });
  const result = await verify([], deps);
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.opened, false);
  assert.match(result.report.failed[0], /Explorer scan exceeded 60 seconds.*may still be off-screen/);
  assert.doesNotMatch(result.report.failed[0], /served folder/);
  assert.deepEqual(deps.acts.filter(([act]) => act === "explorer"), [["explorer", "Home"], ["explorer", "PageDown"]]);
  assert.ok(!evaluated(deps).includes("diagnosticsOnPage"));
});

await check("a file that does not open, or opens under another title, is a failure and nothing is read from it; the title read is the active tab's", async () => {
  const noRow = verifyDeps(fakeDocument({ lines: rendered, explorer: [] }));
  let r = await verify(["--hover", "missing_backdrop", "--shot", "after.png"], noRow);
  assert.equal(r.exitCode, 1);
  assert.equal(r.report.opened, false);
  assert.match(r.report.failed[0], /^could not open main\.sd from the Explorer: Timeout 60000ms exceeded\./);
  assert.equal(r.report.settled, undefined);
  assert.ok(!evaluated(noRow).includes("diagnosticsOnPage"));
  assert.equal(r.report.screenshot, path.resolve("after.png"), "the screenshot still shows the workbench as it was");
  const nested = verifyDeps(fakeDocument({ lines: rendered, explorer: [{ name: "assets", level: 1 }, { name: "main.sd", level: 2 }] }));
  r = await verify([], nested);
  assert.equal(r.report.opened, false, "a file of that name in a subfolder is not the file at the top level");
  assert.match(r.report.failed[0], /no exact match at the top level after scanning the Explorer/);
  assert.match(r.report.failed[0], /status.*served folder/);
  const other = verifyDeps(fakeDocument({ lines: rendered }));
  r = await verify(["--file", "other.sd"], other);
  assert.equal(r.report.opened, true);
  assert.deepEqual(other.acts.find((a) => a[0] === "open"), ["open", "other.sd", 1]);
  r = await verify([], verifyDeps(fakeDocument({ lines: rendered, tabTitle: "other.sd" })));
  assert.deepEqual(r.report.failed, ['the editor that opened is titled "other.sd", not main.sd']);
  const split = verifyDeps(fakeDocument({ lines: rendered, splitSuffix: true }));
  r = await verify([], split);
  assert.equal(r.report.opened, true, "a tab whose extension sits in .label-suffix is the file that opened");
  assert.equal(r.report.editor, "main.sd");
  const late = verifyDeps(fakeDocument({ lines: rendered, splitSuffix: true, suffixLate: true }));
  r = await verify([], late);
  assert.equal(r.report.opened, true, "a suffix that renders after the name is waited for");
  assert.equal(r.report.editor, "main.sd");
  r = await verify([], verifyDeps(fakeDocument({ lines: rendered, tabTitle: "other.sd", splitSuffix: true })));
  assert.deepEqual(r.report.failed, ['the editor that opened is titled "other.sd", not main.sd']);  const dotted = verifyDeps(fakeDocument({ lines: rendered, explorer: [{ name: "a+b.sd", level: 1 }, { name: "a.b.sd", level: 1 }] }));
  r = await verify(["--file", "a.b.sd"], dotted);
  assert.deepEqual(dotted.acts.find((a) => a[0] === "open"), ["open", "a.b.sd", 1], "the name is matched as text, not as a pattern");
});

await check("whatever throws inside the page lands in failed with the report printed, and --headed opens a visible browser", async () => {
  const doc = hoverDoc();
  doc.querySelectorAll = () => {
    throw new Error("the page went away");
  };
  const deps = verifyDeps(doc);
  const r = await verify(["--headed"], deps);
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.report.failed, ["verify threw: the page went away"]);
  assert.deepEqual(deps.acts[1], ["workbench", RECORD.url, false]);
  assert.equal(JSON.parse(deps.logs.at(-1)).failed[0], "verify threw: the page went away");
});

await check("status prints the one line clean-worktrees reads, which its parser turns into up, launching, down or unknown, and exits 0 only when the URL answers", async () => {
  const lines = [];
  const base = { log: (m) => lines.push(m), stateFile: "S", stateUnreadable: () => false, readState: () => ({ url: "http://localhost:9", pid: 1, project: "p", log: "l" }), isUp: async () => true };
  assert.equal(await status(base), 0);
  assert.deepEqual(lines, ["UP  url=http://localhost:9  pid=1  project=p  log=l"]);
  assert.deepEqual(serversFrom(lines[0]), { state: "up", url: "http://localhost:9", pid: 1 });
  lines.length = 0;
  assert.equal(await status({ ...base, isUp: async () => false }), 1);
  assert.deepEqual(serversFrom(lines[0], () => true), { state: "launching", url: "http://localhost:9", pid: 1 });
  assert.deepEqual(serversFrom(lines[0], () => false), { state: "down", url: "http://localhost:9", pid: 1 });
  lines.length = 0;
  assert.equal(await status({ ...base, readState: () => null }), 1);
  assert.deepEqual(lines, ["down (no state file)"]);
  assert.deepEqual(serverRows([serversFrom(lines[0])]), [], "no record is no row");
  lines.length = 0;
  assert.equal(await status({ ...base, stateUnreadable: () => true }), 1);
  assert.deepEqual(lines, ["unknown (state file unreadable: S; `down` removes it)"]);
  const unknown = serversFrom(lines[0]);
  assert.equal(unknown.state, "unknown", "a record that cannot be read may name a live server, so it is not a down");
  assert.deepEqual(serverRows([unknown]), [unknown]);
});

await check("the server is spawned detached and unreferenced, in the extension directory, with its output on the plan's log", () => {
  const calls = [];
  const child = { pid: 77, unref: () => calls.push(["unref"]) };
  const io = {
    openSync: (p, flag) => {
      calls.push(["open", p, flag]);
      return 5;
    },
    closeSync: (fd) => calls.push(["close", fd]),
    spawnDetached: (cmd, args, opts) => {
      calls.push(["spawnDetached", cmd, args, opts]);
      return child;
    },
  };
  const plan = planFor({ sd: "repro.sd" });
  assert.equal(plan.cwd, path.join(FIXTURE_ROOT, "repo", "vscode-sparkdown"));
  assert.equal(spawnServer(plan, [{ session: "check" }], io), 77);
  assert.deepEqual(calls, [
    ["open", plan.logPath, "a"],
    ["spawnDetached", process.execPath, [...selfStopArgs(path.join(REPO, ".agents", "skills", "drive-vscode-web", ".state.json"), [{ session: "check" }]), ...plan.args], { cwd: plan.cwd, stdio: ["ignore", 5, 5], linger: true }],
    ["unref"],
    ["close", 5],
  ]);
});

await check("waitReady polls until the URL answers, then writes the stylesheet alias under the builds directory; keep ends it early; the deadline refuses", async () => {
  const wait = (answers, keep) => {
    const log = [];
    const aliased = [];
    let t = 0;
    let i = 0;
    const io = {
      isUp: async () => answers[Math.min(i++, answers.length - 1)],
      alias: (b) => {
        aliased.push(b);
        return { aliased: [path.join(b, "vscode-web-x", "out", "vs", "workbench")] };
      },
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
      log: (m) => log.push(m),
      die: (m) => {
        throw new Refusal(m);
      },
    };
    return { log, aliased, elapsed: () => t, run: (opts) => waitReady("http://localhost:1", "B", keep, opts, io) };
  };
  const ready = wait([false, false, true]);
  assert.equal(await ready.run({ downloading: false }), true);
  assert.deepEqual(ready.aliased, ["B"], "the alias is written under the builds directory once the server answers");
  assert.equal(ready.elapsed(), 2 * READY_POLL_MS);
  assert.deepEqual(ready.log, ["Waiting for the server...", `stylesheet alias written in ${path.join("B", "vscode-web-x", "out", "vs", "workbench")}`, "READY http://localhost:1"]);
  const downloading = wait([true]);
  await downloading.run({});
  assert.equal(downloading.log[0], "downloading the VS Code build (about 55 MB). Waiting...");
  const gone = wait([false], async () => false);
  assert.equal(await gone.run({}), false);
  assert.deepEqual(gone.aliased, [], "the alias was written for a server that exited");
  const never = wait([false]);
  await refuses(never.run({}), /^timed out after 10 min waiting for http:\/\/localhost:1; read the server log the state file names, then `down`$/);
});

await check("a port is free only when both loopback addresses take a listener and nothing answers HTTP on it", async () => {
  const asked = [];
  const probes = (busyOn, up) => ({
    listens: async (port, host) => {
      asked.push(host);
      return host === busyOn ? "busy" : "free";
    },
    isUp: async () => up,
  });
  assert.equal(await portFree(1, probes(null, false)), true);
  assert.deepEqual(asked, ["127.0.0.1", "::1"]);
  assert.deepEqual(LOOPBACKS, ["127.0.0.1", "::1"]);
  assert.equal(await portFree(1, probes("::1", false)), false, "the IPv6 loopback alone holding the port, which is where the server binds");
  assert.equal(await portFree(1, probes("127.0.0.1", false)), false);
  assert.equal(await portFree(1, probes(null, true)), false, "something answers HTTP on it");
});

await check("the page is 1400 x 900, a record names its own worktree's state file, and the extension id is read from its package.json", () => {
  assert.deepEqual(VIEWPORT, { width: 1400, height: 900 });
  assert.equal(recordFile({ worktree: path.join(FIXTURE_ROOT, "w2") }), path.join(FIXTURE_ROOT, "w2", ".agents", "skills", "drive-vscode-web", ".state.json"));
  assert.equal(path.basename(path.dirname(recordFile({}))), "drive-vscode-web");
  assert.equal(liveDeps.extensionId(), EXT_ID);
});

await check("desktop preview reads per-character story spans without inventing spaces and excludes hidden content", () => {
  const saved = globalThis.document;
  const element = (text, opacity = "1") => ({ id: "", tagName: "SPAN", textContent: text, opacity, getBoundingClientRect: () => ({ x: 0, y: 0, width: 10, height: 10 }), querySelector: () => null, closest: selector => selector === "#game-view, #game-ui" ? {} : null });
  const player = element("");
  const spans = [..."Story text"].map(c => element(c));
  spans.push(element("hidden", "0"));
  const hits = [];
  const d = { defaultView: { getComputedStyle: el => ({ opacity: el.opacity }), addEventListener: () => {} }, querySelector: () => player, querySelectorAll: () => spans, elementFromPoint: (x, y) => (hits.push([x, y]), spans[0]), images: [], body: { innerText: "Story text", className: "ready" } };
  globalThis.document = { getElementById: () => ({ contentDocument: d }) };
  try {
    const read = previewRead();
    assert.equal(read.text, "Story text");
    assert.deepEqual(read.center, { id: "", tag: "span", inPlayer: true });
    assert.deepEqual(hits, [[5, 5]]);
  }
  finally { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; }
});

await check("a desktop text button is the first copy a pointer reaches, never one an open layout covers", () => {
  const saved = globalThis.document;
  const element = (id, text, x, y) => ({ id, tagName: "DIV", textContent: text, getBoundingClientRect: () => ({ x, y, width: 20, height: 10 }), querySelector: () => null, closest: () => ({}), contains: other => other === element.all[id] || other?.parent === element.all[id] });
  element.all = {};
  const make = (...args) => (element.all[args[0]] = element(...args));
  const player = make("player", "", 0, 0);
  const page = make("page", "", 0, 0);
  const boxChoice = make("box-choice", "Go on", 0, 100);
  const pageOption = make("page-option", "Go on", 200, 300);
  const pageLabel = { id: "", tagName: "SPAN", parent: pageOption };
  const atPoint = { "10,105": page, "210,305": pageLabel };
  const buttons = [boxChoice, pageOption];
  const d = { defaultView: { getComputedStyle: () => ({ opacity: "1" }), addEventListener: () => {} }, querySelector: () => player, querySelectorAll: selector => selector === ".choice, button, [role=button]" ? buttons : [], elementFromPoint: (x, y) => atPoint[`${x},${y}`] ?? null, images: [], body: { innerText: "", className: "ready" } };
  globalThis.document = { getElementById: () => ({ contentDocument: d }) };
  try {
    assert.deepEqual(previewRead({ textButton: "Go on" }).target, { x: 210, y: 305 }, "the page's own option, not the dialogue box's covered copy");
    buttons.pop();
    assert.equal(previewRead({ textButton: "Go on" }).target, null, "a covered copy alone is no control to click");
  }
  finally { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; }
});

await check("a desktop step's text counts only once two readings in a row show it unchanged and, while playing, the player reports the shown beat finished", async () => {
  const readings = [
    { visible: true, text: "Go onGo on" },
    { visible: true, text: "Go onGo onThe line" },
    { visible: true, text: "Go onGo onThe line types out." },
    { visible: true, text: "Go onGo onThe line types out." },
  ];
  let i = 0;
  const shown = settledText(async () => readings[i++], "Go on");
  assert.equal(await shown(), null, "a first reading has nothing to compare with");
  assert.equal(await shown(), null, "the beat after the pick is still typing");
  assert.equal(await shown(), null);
  assert.equal(await shown(), readings[3]);
  let hidden = 0;
  const never = settledText(async () => (hidden++ % 2 ? { visible: false, text: "Go on" } : { visible: true, text: "Go on" }), "Go on");
  for (let n = 0; n < 4; n++) assert.equal(await never(), null, "a hidden preview breaks the run of matching readings");
  const missing = settledText(async () => ({ visible: true, text: "Elsewhere" }), "Go on");
  assert.equal(await missing(), null);
  assert.equal(await missing(), null, "a steady screen without the text is not the step's result");
  const playing = [
    { visible: true, playing: true, beatFinished: false, text: "Go onGo" },
    { visible: true, playing: true, beatFinished: false, text: "Go onGo" },
    { visible: true, playing: true, beatFinished: false, text: "Go onGo" },
    { visible: true, playing: true, beatFinished: true, text: "Go onGo" },
    { visible: true, playing: true, beatFinished: true, text: "Go onGo" },
  ];
  let p = 0;
  const lastPause = settledText(async () => playing[p++], "Go on");
  for (let n = 0; n < 3; n++) assert.equal(await lastPause(), null, "a complete line whose beat is still in its last letter's pause has not finished");
  assert.equal(await lastPause(), null);
  assert.equal(await lastPause(), playing[4]);
});

await check("a desktop preview reading reports the shown beat finished from the player's latest game state", () => {
  const saved = globalThis.document;
  const listeners = [];
  const player = { id: "", tagName: "DIV", textContent: "", getBoundingClientRect: () => ({ x: 0, y: 0, width: 10, height: 10 }), querySelector: () => null, closest: () => ({}) };
  const w = { getComputedStyle: () => ({ opacity: "1" }), addEventListener: (type, listener) => listeners.push({ type, listener }) };
  const d = { defaultView: w, querySelector: () => player, querySelectorAll: () => [], elementFromPoint: () => null, images: [], body: { innerText: "", className: "ready" } };
  globalThis.document = { getElementById: () => ({ contentDocument: d }) };
  const publish = (method, params) => { for (const { listener } of listeners) listener({ detail: { jsonrpc: "2.0", method, params } }); };
  try {
    assert.equal(previewRead().beatFinished, false, "no game state heard yet");
    previewRead();
    assert.deepEqual(listeners.map(l => l.type), ["jsonrpc"], "one watcher, installed on the first reading");
    publish("preview/didChangeGameState", { shownBeatFinished: true });
    assert.equal(previewRead().beatFinished, true);
    publish("game/awaitingInteraction", { shownBeatFinished: false });
    assert.equal(previewRead().beatFinished, true, "other messages leave it");
    publish("preview/didChangeGameState", { shownBeatFinished: false });
    assert.equal(previewRead().beatFinished, false);
    publish("preview/didChangeGameState", {});
    assert.equal(previewRead().beatFinished, false, "a state without the field is not finished");
  }
  finally { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; }
});

await check("desktop polling fails on host exit or a request that never completes, and captures crashes", async () => {
  assert.equal(await pollUntil(() => "ready", "timeout", { timeout: 100 }), "ready");
  await assert.rejects(pollUntil(() => new Promise(() => {}), "request timeout", { timeout: 10 }), /request timeout/);
  await assert.rejects(pollUntil(() => true, "timeout", { timeout: 100, exited: () => true }), /Owned desktop process exited/);
  assert.deepEqual(hostCrashes("Extension host with pid 7 exited with code: 0, signal: unknown"), []);
  assert.equal(hostCrashes("Extension host with pid 7 exited with code: 134, signal: unknown").length, 1);
});

await check("loaded scripts must match this checkout, including only the exact VS Code CommonJS wrapper", () => {
  const checkout = path.resolve("fixture");
  const url = `${pathToFileURL(path.join(checkout, "vscode-sparkdown/out/extension.js")).href}#vscode-extension`;
  const disk = "module.exports = 42;";
  const io = { readFileSync: () => disk };
  const wrapped = `(function anonymous(module,exports,require\n) {\n${disk}\n//# sourceURL=${url}\n})`;
  assert.equal(scriptProvenance(url, disk, checkout, io).matches, true);
  assert.equal(scriptProvenance(url, wrapped, checkout, io).matches, true);
  assert.equal(scriptProvenance(url, wrapped + "changed", checkout, io).matches, false);
  assert.equal(scriptProvenance(url, disk, path.resolve("other"), io).matches, false);
  assert.equal(scriptProvenance(url.replace("/vscode-sparkdown/", "-stale/vscode-sparkdown/"), disk, checkout, io).matches, false);
});

await check("desktop classifies bundled Copilot proposals across versions and preserves unrelated errors", () => {
  const known = { error: "%c  ERR color: #f33 Proceeding with EXTRA proposals (authIssuers) because extension is in development mode. Still, this EXTENSION WILL BE BROKEN unless product.json is updated." };
  assert.equal(classifyRuntimeErrors([{ error: known.error + " changed" }], "1.140.0").unexpected.length, 1);

  const copilot = {
    target: "workbench",
    error: "%c  ERR color: #f33 Extension 'github.copilot-chat' appears in product.json but enables LESS API proposals than the extension wants.\npackage.json (LOSES): structuralDiff\nproduct.json (WINS): speech\nDELTA: structuralDiff",
  };
  const extra = { target: "workbench", error: known.error.replace("authIssuers", "structuralDiff") };
  const otherTarget = { ...extra, target: "another-target" };
  const otherProposal = { ...extra, error: extra.error.replace("structuralDiff", "otherProposal") };
  const unrelated = [
    { target: "workbench", error: copilot.error.replace("github.copilot-chat", "other.extension") },
    extra,
    known,
    { error: "Game Preview crashed" },
  ];
  for (const version of ["1.140.0", "1.147.0", undefined]) {
    const { noise, unexpected } = classifyRuntimeErrors([copilot, extra, ...unrelated], version);
    assert.deepEqual(noise, [copilot, extra].map(error => ({ ...error, classification: "bundledCopilotProposals" })));
    assert.deepEqual(unexpected, unrelated);
  }
  assert.deepEqual(classifyRuntimeErrors([copilot, otherTarget], "1.147.0").unexpected, [otherTarget]);
  assert.deepEqual(classifyRuntimeErrors([copilot, otherProposal], "1.147.0").unexpected, [otherProposal]);
  const multiple = {
    ...copilot,
    error: [
      "Extension 'github.copilot-chat' appears in product.json but enables LESS API proposals than the extension wants.",
      "package.json (LOSES): structuralDiff",
      "authIssuers",
      "product.json (WINS): ",
      "DELTA: structuralDiff",
      "authIssuers",
    ].join("\n"),
  };
  const multipleExtra = { ...extra, error: extra.error.replace("structuralDiff", "structuralDiff, authIssuers") };
  assert.equal(classifyRuntimeErrors([multiple, multipleExtra], "1.147.0").noise.length, 2);
  assert.deepEqual(classifyRuntimeErrors([copilot, unrelated[0], extra], "1.147.0").unexpected, [unrelated[0], extra]);
});

await check("desktop shutdown requires owned identity, a successful tree stop and observed exit", async () => {
  const owner = { pid: 42, startedMs: 100 };
  let alive = true, stops = 0;
  const deps = { alive: () => alive, started: async () => 100, platform: "win32", stopWindows: () => { stops++; alive = false; }, timeout: 10 };
  await stopDesktop(owner, deps);
  assert.equal(stops, 1);
  await assert.rejects(stopDesktop(owner, deps), /descendant shutdown is unverified/);
  alive = true;
  await assert.rejects(stopDesktop(owner, { ...deps, started: async () => 200 }), /PID identity changed/);
  assert.equal(stops, 1, "a reused PID is never signalled");
  await assert.rejects(stopDesktop(owner, { ...deps, stopWindows: () => {} }), /did not exit/);
  await assert.rejects(stopDesktop(owner, { ...deps, stopWindows: () => { throw new Error("denied"); } }), /denied/);
  const refused = { table: async () => [{ pid: 42, ppid: 1, start: "1" }], kill: () => { throw new Error("denied"); } };
  await stopWindowsTree(42, { ...refused, stopped: async () => ({ stopped: true }) });
  await assert.rejects(stopWindowsTree(42, { ...refused, stopped: async () => ({ stopped: false, reason: "pid 43 of its tree still run" }) }), /denied; pid 43 of its tree/);
  let killed = 0;
  await stopWindowsTree(42, { table: async () => { throw new Error("no census"); }, kill: () => killed++ });
  assert.equal(killed, 1, "a failed census does not keep the tree from being stopped");
  await assert.rejects(stopWindowsTree(42, { ...refused, table: async () => { throw new Error("no census"); } }), /denied/);
  await stopDesktop(owner, { ...deps, platform: "linux", stopLinux: async () => { alive = false; } });
});

await check("desktop preview reveals a covered panel and refuses to read one that remains hidden", async () => {
  let visible = true, active = false, reveals = 0;
  const page = {
    locator: () => ({ isVisible: async () => visible }),
    getByRole: () => ({ first: () => ({ getAttribute: async () => String(active) }) }),
  };
  assert.equal(await ensurePreviewVisible(page, async () => { reveals++; active = true; }), true, "retained off-screen webviews still need their tab revealed");
  assert.equal(reveals, 1);
  assert.equal(await ensurePreviewVisible(page, async () => { reveals++; }), true);
  assert.equal(reveals, 1, "an already visible preview is left active");
  visible = false;
  assert.equal(await ensurePreviewVisible(page, async () => { reveals++; }), false);
});

async function desktopDebugReport(advances) {
  const commands = new Map();
  let frameLine = 10, clock = 0, report, ended = false;
  const session = {
    id: "scenario-game",
    type: "game",
    async customRequest(method) {
      if (method === "threads") return { threads: [{ id: 1 }] };
      if (method === "stackTrace") {
        if (ended) throw new Error("No debugger available");
        return { stackFrames: [{ id: 1, source: { path: "main.sd" }, line: frameLine, column: 1 }] };
      }
      if (method === "scopes") return { scopes: [{ name: "Vars", variablesReference: 1 }] };
      if (method === "variables") return { variables: [{ name: "driver_score", value: "42" }] };
      if (method === "evaluate") return { result: "42" };
      if (method === "next") frameLine = 20;
      if (method === "continue") {
        if (advances === "ended") ended = true;
        else if (advances) frameLine = 30;
      }
      return {};
    },
  };
  const vscode = {
    debug: {
      activeDebugSession: session, registerDebugConfigurationProvider: () => ({}), onDidTerminateDebugSession: () => ({ dispose() {} }), stopDebugging: async () => true,
    },
    commands: { registerCommand: (id, command) => { commands.set(id, command); return {}; } },
  };
  const api = {};
  vm.runInNewContext(fs.readFileSync(new URL("../../../skills/drive-vscode-web/desktop-harness/extension.cjs", import.meta.url), "utf8"), {
    exports: api, process: { env: { IMPOWER_DESKTOP_SCENARIO: "scenario.json" } },
    Date: { now: () => clock += 1000 }, setTimeout: callback => queueMicrotask(callback),
    require: name => {
      if (name === "vscode") return vscode;
      if (name === "node:path") return path;
      if (name === "node:fs") return {
        readFileSync: () => JSON.stringify({ evidence: FIXTURE_ROOT, debug: { expression: "driver_score", result: "42" } }),
        writeFileSync: (_file, contents) => { report = JSON.parse(contents); },
      };
      throw new Error(`Unexpected harness import: ${name}`);
    },
  });
  api.activate({ subscriptions: [] });
  await commands.get("impower.driver.debug")();
  return report;
}

await check("desktop Continue rejects an acknowledged request that leaves execution at the same frame", async () => {
  const report = await desktopDebugReport(false);
  assert.ok(report.failed.some(message => /Continue did not advance/.test(message)), "an acknowledgment without execution progress must fail");
  assert.notEqual(report.continued, true);
});

await check("desktop Continue accepts execution advancing to another frame", async () => {
  const report = await desktopDebugReport(true);
  assert.deepEqual(report.failed, []);
  assert.equal(report.continued, true);
});

await check("desktop Continue does not equate a vanished adapter with verified progress", async () => {
  const failed = await desktopDebugReport("ended");
  assert.ok(failed.failed.some(message => /No debugger available/.test(message)));
  assert.notEqual(failed.continued, true);
});

await check("F5 waits for all runtime producers before starting the worker copier", async () => {
  const { watchRuntime, runtimeBuilders } = await import("../../../../vscode-sparkdown/scripts/f5.mjs");
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const children = [], logs = [];
  const start = (_executable, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.killed = true; child.stdout.end(); child.stderr.end(); child.emit("exit", 0); };
    children.push({ child, args, options });
    return child;
  };
  const promise = watchRuntime(FIXTURE_ROOT, { start, log: line => logs.push(line), io: { readFileSync: () => Buffer.from("current worker"), statSync: () => ({ size: 42 }) } });
  assert.equal(children.length, 5);
  assert.equal(runtimeBuilders.length, 5);
  children[0].child.stdout.write("worker: build failed\n");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(children.length, 5, "failure must not release the copier");
  for (const { child } of children.slice(0, 4)) child.stdout.write("producer: build finished\n");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(children.length, 5, "last webview is still building");
  children[4].child.stdout.write("producer: build finished\n");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(children.length, 6);
  assert.deepEqual(children[5].args, ["scripts/esbuild.ts", "--watch"]);
  assert.ok(!logs.includes("[watch] F5: build finished"));
  children[5].child.stdout.write("extension: build finished\n");
  const watcher = await promise;
  assert.equal(logs.at(-1), "[watch] F5: build finished");
  watcher.stop();
  assert.ok(children.every(({ child }) => child.killed));
});

await check("every F5 runtime builder script exists in the repository", async () => {
  const { runtimeBuilders } = await import("../../../../vscode-sparkdown/scripts/f5.mjs");
  const root = path.resolve(import.meta.dirname, "../../../..");
  for (const [dir, script] of runtimeBuilders) assert.ok(fs.existsSync(path.join(root, dir, script)), `${dir}/${script} is missing`);
});

await check("diagnostics attaches to the extension host's language server worker by its title and waits for it to start", async () => {
  const { serverSession } = await import("../../../skills/drive-vscode-web/diagnostics.mjs");
  const sent = [];
  let polls = 0;
  const wire = {
    async send(method, params) {
      sent.push([method, params]);
      if (method === "Target.getTargets") {
        polls++;
        const workers = [
          { targetId: "a", type: "worker", title: "ExtensionHostWorker", url: "blob:http://localhost/1" },
          { targetId: "b", type: "worker", title: "ExtensionHostWorker -> sparkdown-screenplay-pdf.js", url: "blob:http://localhost/2" },
        ];
        if (polls > 1) workers.push({ targetId: "c", type: "worker", title: "ExtensionHostWorker -> sparkdown-language-server.js", url: "blob:http://localhost/3" });
        return { targetInfos: [{ targetId: "p", type: "page", title: "VS Code", url: "http://localhost/" }, ...workers] };
      }
      if (method === "Target.attachToTarget") return { sessionId: `session-${params.targetId}` };
      throw new Error(`unexpected ${method}`);
    },
  };
  const found = await serverSession(wire, 10_000, async () => {});
  assert.deepEqual(found, { sessionId: "session-c", title: "ExtensionHostWorker -> sparkdown-language-server.js" });
  assert.deepEqual(sent.at(-1), ["Target.attachToTarget", { targetId: "c", flatten: true }]);
  const none = { send: async () => ({ targetInfos: [] }) };
  await assert.rejects(serverSession(none, 0, async () => {}), /no sparkdown-language-server worker started within 0 ms/);
});

await check("diagnostics reads a line of the focused editor by its line number, wherever Monaco has scrolled it", async () => {
  const { lineOnPage } = await import("../../../skills/drive-vscode-web/diagnostics.mjs");
  const el = (text, top, parentTop) => ({ textContent: text, style: { top }, parentElement: { style: { top: parentTop } } });
  const editor = {
    querySelectorAll: (selector) =>
      selector.includes("line-numbers") ? [el("302", "", "38px"), el("303", "", "57px")] : [el("  width = 100%", "38px"), el("  height = 100%", "57px")],
  };
  const doc = { querySelector: (selector) => (selector.includes(".focused") ? editor : null) };
  assert.equal(lineOnPage({ line: 303 }, doc), "  height = 100%");
  assert.equal(lineOnPage({ line: 9 }, doc), null);
  assert.equal(lineOnPage({ line: 303 }, { querySelector: () => null }), null);
});

if (failures) {
  console.log(`${failures} failing`);
  process.exit(1);
}
console.log("All drive-vscode-web driver assertions passed.");
