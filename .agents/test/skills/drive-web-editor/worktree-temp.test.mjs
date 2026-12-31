#!/usr/bin/env node
// agent-tooling-timeout-ms: 600000

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SYSTEM_TEMP_VARIABLE, TEMP_VARIABLES, checkoutRoot } from "../../../skills/drive-web-editor/worktree-temp.mjs";
import { runTest } from "../../../skills/drive-web-editor/redgreen.mjs";
import { driverHome } from "../../../skills/drive-web-editor/session-dir.mjs";
import { CHECKOUT_SCRATCH_NAME, SCRATCH_NAME, browserScratch, githubCacheDir, scratchDir, vscodeDataDir } from "../../../skills/drive-web-editor/scratch-locations.mjs";

const here = fileURLToPath(new URL("../../../skills/drive-web-editor", import.meta.url));
const systemTemp = process.env[SYSTEM_TEMP_VARIABLE] || os.tmpdir();
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(systemTemp, "worktree-temp-check-")));
console.log(`Scratch directory: ${scratch}`);
let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n${error.stack}`);
  }
};
const node = (args, options = {}) => spawnSync(process.execPath, args, { encoding: "utf8", windowsHide: true, timeout: 120_000, ...options });
const sameDir = (a, b) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== SYSTEM_TEMP_VARIABLE && key !== "GIT_CEILING_DIRECTORIES"));
for (const name of TEMP_VARIABLES) baseEnv[name] = systemTemp;

try {
  const probe = path.join(scratch, "probe.mjs");
  fs.writeFileSync(probe, [
    'import fs from "node:fs";',
    "process.on(\"exit\", () => fs.writeFileSync(process.env.WORKTREE_TEMP_PROBE, JSON.stringify({ TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR, system: process.env.IMPOWER_SYSTEM_TMPDIR, ceiling: process.env.GIT_CEILING_DIRECTORIES })));",
    "",
  ].join("\n"));
  const expected = path.join(checkoutRoot, ".tmp");
  const entryPoints = [
    ["scripts/test-suite.mjs", []],
    [".agents/scripts/check-agent-tooling.mjs", ["--tier", "none"]],
    [".agents/scripts/agent-handoff.mjs", ["recover-lock"]],
    [".agents/scripts/filer-worktree.mjs", ["--no-such-option"]],
    [".agents/skills/drive-vscode-web/driver.mjs", ["no-such-command"]],
    [".agents/skills/drive-web-editor/driver.mjs", ["no-such-command"]],
  ];
  for (const [file, args] of entryPoints) {
    check(`${file} runs with TEMP, TMP and TMPDIR at its checkout's .tmp and keeps the machine's temp directory named`, () => {
      const out = path.join(scratch, `${path.basename(file)}.json`);
      const r = node(["--import", pathToFileURL(probe).href, path.join(checkoutRoot, file), ...args], { cwd: checkoutRoot, env: { ...baseEnv, WORKTREE_TEMP_PROBE: out } });
      assert.ok(fs.existsSync(out), `the probe wrote nothing (exit ${r.status}): ${r.stdout}${r.stderr}`);
      const seen = JSON.parse(fs.readFileSync(out, "utf8"));
      for (const name of TEMP_VARIABLES) assert.ok(sameDir(seen[name], expected), `${name} is ${seen[name]}, not ${expected}`);
      assert.ok(sameDir(seen.system, systemTemp), `${SYSTEM_TEMP_VARIABLE} is ${seen.system}, not ${systemTemp}`);
      assert.ok(seen.ceiling?.split(path.delimiter).some((d) => sameDir(d, expected)), `GIT_CEILING_DIRECTORIES is ${seen.ceiling}`);
    });
  }

  const root = path.join(scratch, "checkout");
  fs.mkdirSync(root);
  const child = path.join(scratch, "child.mjs");
  fs.writeFileSync(child, [
    'import { spawnSync } from "node:child_process";',
    'import fs from "node:fs";',
    'import os from "node:os";',
    'import path from "node:path";',
    `const { useWorktreeTemp } = await import(${JSON.stringify(pathToFileURL(path.join(here, "worktree-temp.mjs")).href)});`,
    `const { driverHome } = await import(${JSON.stringify(pathToFileURL(path.join(here, "session-dir.mjs")).href)});`,
    "useWorktreeTemp(process.argv[2]);",
    'const grandchild = spawnSync(process.execPath, ["-e", "const fs = require(\'node:fs\'), os = require(\'node:os\'), path = require(\'node:path\'); const d = fs.mkdtempSync(path.join(os.tmpdir(), \'x-\')); const g = require(\'node:child_process\').spawnSync(\'git\', [\'rev-parse\', \'--show-toplevel\'], { cwd: d, encoding: \'utf8\', windowsHide: true }); console.log(JSON.stringify({ tmp: os.tmpdir(), made: d, git: g.status }));"], { encoding: "utf8", windowsHide: true });',
    "const env = { ...process.env }; delete env.LOCALAPPDATA; delete env.IMPOWER_DRIVER_HOME;",
    "console.log(JSON.stringify({ ...JSON.parse(grandchild.stdout), driverHome: driverHome(env) }));",
    "",
  ].join("\n"));
  spawnSync("git", ["init", "-q", root], { windowsHide: true });

  check("a child of a redirected process makes its temp directories under <root>/.tmp, which git sees no repository in and status never lists", () => {
    const r = node([child, root], { env: baseEnv });
    assert.equal(r.status, 0, r.stderr);
    const seen = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
    assert.ok(sameDir(seen.tmp, path.join(root, ".tmp")), `the grandchild's os.tmpdir() is ${seen.tmp}`);
    assert.ok(sameDir(path.dirname(seen.made), path.join(root, ".tmp")), `the grandchild made ${seen.made}`);
    assert.notEqual(seen.git, 0, "git resolved the scratch directory to the checkout around it");
    assert.equal(fs.readFileSync(path.join(root, ".tmp", ".gitignore"), "utf8"), "*\n");
    const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(status.stdout, "", `git status lists the scratch: ${status.stdout}`);
    assert.ok(sameDir(seen.driverHome, path.join(systemTemp, "impower-driver")), `the driver home without LOCALAPPDATA moved into the checkout: ${seen.driverHome}`);
  });

  check("redgreen runs its test command with the repository's .tmp as its temp directory", () => {
    const r = runTest(`"${process.execPath.split(path.sep).join("/")}" -e "console.log(require('node:os').tmpdir())"`, root);
    assert.equal(r.exit, 0, r.output);
    assert.ok(r.tail.some((line) => sameDir(line.trim(), path.join(root, ".tmp"))), `the test command saw ${r.tail.join(", ")}`);
  });

  for (const [file, ...args] of [["test-suite-flakes.test.mjs"], ["test-suite-admission.test.mjs"], ["test-suite.test.mjs", "--progress-first"]]) {
    check(`${[file, ...args].join(" ")} leaves nothing in its temp directory`, () => {
      const temp = fs.mkdtempSync(path.join(scratch, "suite-"));
      const env = { ...baseEnv };
      for (const name of TEMP_VARIABLES) env[name] = temp;
      const r = node([path.join(checkoutRoot, ".agents", "test", "scripts", file), ...args], { cwd: checkoutRoot, env, timeout: 300_000 });
      assert.equal(r.status, 0, `${r.stdout}${r.stderr}`.slice(-4000));
      assert.deepEqual(fs.readdirSync(temp), []);
    });
  }

  check("an imported driver module makes its scratch in the checkout's .tmp and its browser profile in the system temp folder, both under names clean-worktrees expires", () => {
    const made = ["measure", "diagnostics", "timing", "line-timing", "pacing"].map((name) => browserScratch(name));
    const reports = ["line-timing-out", "pacing"].map((name) => scratchDir(name));
    try {
      for (const dir of [...made.map((m) => m.dir), ...reports]) {
        assert.ok(sameDir(path.dirname(dir), expected), dir);
        assert.match(path.basename(dir), SCRATCH_NAME);
        assert.match(path.basename(dir), CHECKOUT_SCRATCH_NAME);
      }
      for (const { profile } of made) {
        assert.ok(sameDir(path.dirname(profile), systemTemp), profile);
        assert.match(path.basename(profile), SCRATCH_NAME);
      }
      for (const m of made) m.remove();
      for (const m of made) assert.ok(!fs.existsSync(m.dir) && !fs.existsSync(m.profile), "remove() left a folder");
    } finally {
      for (const dir of [...made.flatMap((m) => [m.dir, m.profile]), ...reports]) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const runner = path.join(scratch, "killed-command.mjs");
  fs.writeFileSync(runner, [
    `const module = await import(${JSON.stringify(pathToFileURL(here).href)} + "/" + process.argv[2]);`,
    "const machine = { acquire: async () => ({ release() {} }), startLoad: () => () => 5, pause: async () => {} };",
    "await module[process.argv[3]](process.argv.slice(4), { machine, log() {}, die(text) { throw new Error(text); }, withEditor: () => process.kill(process.pid, 'SIGKILL') });",
    "",
  ].join("\n"));
  const killable = [
    ["measure.mjs", "measure", "--fixture"],
    ["diagnostics.mjs", "diagnostics", "--fixture"],
    ["timing.mjs", "timing", "input"],
    ["line-timing.mjs", "lineTiming"],
    ["pacing.mjs", "pacing"],
  ];
  for (const args of killable) {
    check(`a killed ${args[0]} run leaves its folders only in the checkout's .tmp or under a name clean-worktrees expires`, () => {
      const temp = fs.mkdtempSync(path.join(scratch, "killed-"));
      const before = new Set(fs.readdirSync(expected));
      const env = { ...baseEnv, [SYSTEM_TEMP_VARIABLE]: temp };
      for (const name of TEMP_VARIABLES) env[name] = temp;
      const r = node([runner, ...args], { cwd: checkoutRoot, env });
      const inside = fs.readdirSync(expected).filter((name) => !before.has(name) && CHECKOUT_SCRATCH_NAME.test(name));
      try {
        assert.notEqual(r.status, 0, "the command was not killed");
        assert.doesNotMatch(r.stderr, /Error/, r.stderr);
        assert.ok(inside.some((name) => name.startsWith(`impower-${args[0].replace(".mjs", "")}-`)), `nothing new in ${expected}: ${inside.join(", ")}`);
        const outside = fs.readdirSync(temp).filter((name) => name !== "node-compile-cache");
        assert.equal(outside.length, 1, outside.join(", "));
        assert.match(outside[0], /^impower-profile-/);
        assert.match(outside[0], SCRATCH_NAME);
      } finally {
        for (const name of inside) if (/^impower-(measure|diagnostics|timing|line-timing|line-timing-out|pacing)-/.test(name)) fs.rmSync(path.join(expected, name), { recursive: true, force: true });
      }
    });
  }

  const importer = path.join(scratch, "importing-script.mjs");
  fs.writeFileSync(importer, [
    'import os from "node:os";',
    "const skills = process.argv[2];",
    "const seen = () => { console.log(os.tmpdir()); process.exit(0); };",
    'const state = () => ({ url: "http://127.0.0.1:1" });',
    "const playwright = async () => ({ chromium: { executablePath: () => process.execPath, launchPersistentContext: seen, launch: seen } });",
    "const runs = {",
    '  withEditor: async () => (await import(skills + "/drive-web-editor/driver.mjs")).withEditor(() => {}, { device: null, state, launch: seen }),',
    '  launchEditorBrowser: async () => (await import(skills + "/drive-web-editor/driver.mjs")).launchEditorBrowser({ headless: true, dir: process.argv[4], playwright }),',
    '  withWorkbench: async () => (await import(skills + "/drive-vscode-web/driver.mjs")).withWorkbench("http://127.0.0.1:1", { launch: seen }, () => {}),',
    "};",
    "await runs[process.argv[3]]();",
    "",
  ].join("\n"));
  for (const entry of ["withEditor", "launchEditorBrowser", "withWorkbench"]) {
    check(`a script that imports the driver and calls ${entry} starts its browser with the checkout's .tmp as the temp folder`, () => {
      const profile = fs.mkdtempSync(path.join(scratch, "p-"));
      const r = node([importer, pathToFileURL(path.join(checkoutRoot, ".agents", "skills")).href, entry, profile], { cwd: checkoutRoot, env: baseEnv });
      assert.equal(r.status, 0, r.stderr);
      const seen = r.stdout.trim().split(/\r?\n/).at(-1);
      assert.ok(sameDir(seen, expected), `the browser would start with ${seen}`);
    });
  }

  check("no driver or coordinator module takes a scratch folder from os.tmpdir()", () => {
    const skills = path.join(checkoutRoot, ".agents", "skills");
    const files = ["drive-web-editor", "drive-vscode-web"].flatMap((skill) => fs.readdirSync(path.join(skills, skill)).filter((f) => f.endsWith(".mjs") && f !== "worktree-temp.mjs").map((f) => path.join(skills, skill, f)));
    for (const file of [...files, path.join(skills, "orchestrate-issues", "issue-run.mjs")]) assert.ok(!/\btmpdir\(/.test(fs.readFileSync(file, "utf8")), file);
  });

  check("the VS Code data folder and the GitHub cache stay in the system temp folder clean-worktrees reads, wherever TEMP points", () => {
    for (const dir of [vscodeDataDir(), githubCacheDir()]) assert.ok(sameDir(path.dirname(dir), systemTemp), dir);
  });

  check("the driver home stays outside every checkout", () => {
    assert.ok(!driverHome().toLowerCase().startsWith(checkoutRoot.toLowerCase()), driverHome());
  });
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}

if (failures) {
  console.log(`${failures} failed`);
  process.exitCode = 1;
} else console.log("all passed");
