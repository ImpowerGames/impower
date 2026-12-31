#!/usr/bin/env node
// agent-tooling-timeout-ms: 1500000

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GITHUB_CACHE_AGE_MS, SCRATCH_AGE_MS, VSCODE_BUILD_AGE_MS, githubCacheDir, vscodeDataDir } from "../../../skills/drive-web-editor/scratch-locations.mjs";
import { recoveredAgeMs } from "../../../../scripts/test-suite-process.mjs";
import { scratchSlots } from "./fixtures/scratch-slots.mjs";
import { CHECKOUT_OWNER_FILE, PROFILE_CLAIM_FILE, PROFILE_CLAIM_MS, PROFILE_LOCK_STALE_MS, checkoutDir, recordCheckoutOwner } from "../../../skills/drive-web-editor/session-dir.mjs";

const here = fileURLToPath(new URL("../../../skills/clean-worktrees", import.meta.url));
const SCRIPT = path.join(here, "clean-worktrees.mjs");
const { classify, readReflog, parseArgs, serversFrom, serverRows, probeServers, recordedServer, usersOf, strayDirs, strayReason, unfinishedRemovals, strandedBranches, readLogRows, parseWorktreeList, formatBytes, scanTree, linkReason, main, LOG_NAME, jobRootOf, journalProcesses, recordedProcessAlive, removeWorktree, gatherFacts, detachedHistory, cleanJobs, classifyJob, removeJobDir, liveDeps, cleanScratch, cleanMachineScratch, classifyRedgreen, classifyTestRun, classifyDirectRun, parseProcesses, cleanFilerJobs, cleanWriterArtifacts, sessionScratchRoot, classifyBranch, classifyRootFile, embeddedRepoDependency, driverDirKeeps, outsideReason, ticketFolder } = await import(pathToFileURL(SCRIPT));
const liveDepsListDirs = liveDeps.listDirs;
const WIN = process.platform === "win32";
const skip = (name, reason) => console.log(`SKIP: ${name} (Windows only: ${reason})`);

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

await check("parseWorktreeList reads every kind of stanza", () => {
  const text = [
    "worktree C:/repo/impower",
    "HEAD aaaa",
    "branch refs/heads/main",
    "",
    "worktree C:/repo/impower.worktrees/fix/1-x",
    "HEAD bbbb",
    "branch refs/heads/fix/1-x",
    "locked being used",
    "",
    "worktree C:/repo/impower.worktrees/gone",
    "HEAD cccc",
    "detached",
    "prunable gitdir file points to non-existent location",
    "",
  ].join("\n");
  const [main, fix, gone] = parseWorktreeList(text);
  assert.deepEqual(main, { path: "C:/repo/impower", head: "aaaa", branch: "main", detached: false, bare: false, locked: null, prunable: null });
  assert.equal(fix.branch, "fix/1-x");
  assert.equal(fix.locked, "being used");
  assert.equal(gone.branch, null);
  assert.equal(gone.detached, true);
  assert.equal(gone.prunable, "gitdir file points to non-existent location");
});

await check("parseArgs takes --apply only with --root, and --root only with an absolute path", () => {
  const abs = path.resolve("/repo/impower");
  assert.deepEqual(parseArgs([]), { apply: false, root: null, remove: null, worktrees: false, leftovers: false });
  assert.deepEqual(parseArgs(["--apply", "--root", abs]), { apply: true, root: abs, remove: null, worktrees: false, leftovers: false });
  assert.deepEqual(parseArgs([`--root=${abs}`, "--apply"]), { apply: true, root: abs, remove: null, worktrees: false, leftovers: false });
  assert.deepEqual(parseArgs(["--root", abs]), { apply: false, root: abs, remove: null, worktrees: false, leftovers: false });
  const named = path.resolve("/repo/impower.worktrees/fix/1-x");
  assert.deepEqual(parseArgs(["--apply", "--root", abs, "--remove", named]), { apply: true, root: abs, remove: named, worktrees: false, leftovers: false });
  assert.deepEqual(parseArgs(["--apply", "--root", abs, `--remove=${named}`]), { apply: true, root: abs, remove: named, worktrees: false, leftovers: false });
  assert.throws(() => parseArgs(["--remove", named]), /--remove <path> needs --apply --root <path>/);
  assert.throws(() => parseArgs(["--apply", "--root", abs, "--remove"]), /--remove needs the path of the directory to remove after it/);
  assert.throws(() => parseArgs(["--apply", "--root", abs, "--remove", "fix/1-x"]), /--remove fix\/1-x is not an absolute path/);
  assert.throws(() => parseArgs(["--apply"]), /--apply needs --root <path>, the main checkout it is to act on/);
  assert.throws(() => parseArgs(["--apply", "--root"]), /--root needs the path of the main checkout after it/);
  assert.throws(() => parseArgs(["--root="]), /--root needs the path/);
  for (const rel of [".", "..", "impower", "../impower", "./impower"]) assert.throws(() => parseArgs(["--apply", "--root", rel]), /--root .* is not an absolute path; --root names the main checkout in full/, `--root ${rel} was accepted`);
  assert.throws(() => parseArgs(["--root=."]), /is not an absolute path/);
  assert.throws(() => parseArgs(["--all"]), /unknown option --all; the options are --worktrees, --leftovers, --apply, --root <path> and --remove <path>/);
  assert.deepEqual(parseArgs(["--leftovers"]), { apply: false, root: null, remove: null, worktrees: false, leftovers: true });
  assert.deepEqual(parseArgs(["--apply", "--root", abs, "--leftovers"]), { apply: true, root: abs, remove: null, worktrees: false, leftovers: true });
  assert.throws(() => parseArgs(["--apply", "--leftovers"]), /--apply needs --root <path>/);
  assert.throws(() => parseArgs(["--leftovers", "--worktrees"]), /it takes neither --worktrees nor --remove/);
  assert.throws(() => parseArgs(["--apply", "--root", abs, "--leftovers", "--remove", named]), /it takes neither --worktrees nor --remove/);
});

const entry = (over = {}) => ({ path: "C:/repo/impower.worktrees/fix/1-x", head: "bbbb", branch: "fix/1-x", detached: false, bare: false, locked: null, prunable: null, ...over });
const facts = (over = {}) => ({
  isMain: false,
  isDefault: false,
  outside: null,
  missing: false,
  probeLeft: false,
  unborn: false,
  dirty: 0,
  ignored: [],
  ownCommits: 0,
  unpushed: 0,
  remoteExists: false,
  remoteAhead: 0,
  onFirstParent: false,
  committed: true,
  created: false,
  servers: [],
  users: [],
  ...over,
});

await check("a clean merged branch is removed, whether or not its remote still exists, naming every ignored path it takes", () => {
  let v = classify(entry(), facts());
  assert.equal(v.remove, true);
  assert.deepEqual(v.reasons, ["merged into origin/main; no origin/fix/1-x"]);
  v = classify(entry(), facts({ remoteExists: true, ignored: ["node_modules/", ".agents/skills/drive-web-editor/.chrome-profile/"] }));
  assert.equal(v.remove, true);
  assert.deepEqual(v.reasons, ["merged into origin/main; origin/fix/1-x still exists; takes 2 ignored paths with it (node_modules/, .agents/skills/drive-web-editor/.chrome-profile/)"]);
  const many = Array.from({ length: 15 }, (_, i) => `p${i}/`);
  v = classify(entry(), facts({ ignored: many }));
  assert.deepEqual(v.reasons, [`merged into origin/main; no origin/fix/1-x; takes 15 ignored paths with it (${many.join(", ")})`]);
});

const kept = (e, f, ...phrases) => {
  const v = classify(e, f);
  assert.equal(v.remove, false, `removed: ${v.reasons.join("; ")}`);
  for (const p of phrases) assert.ok(v.reasons.some((r) => r.includes(p)), `no reason says '${p}' in: ${v.reasons.join("; ")}`);
  return v;
};

await check("the main checkout is kept and nothing else about it is judged", () => {
  const v = kept(entry({ path: "C:/repo/impower", branch: "main" }), facts({ isMain: true, outside: "outside" }), "the main checkout");
  assert.equal(v.reasons.length, 1);
});

await check("a directory that is not this record's worktree is kept and nothing else about it is judged", () => {
  for (const [over, state] of [[{}, {}], [{ branch: null, detached: true }, {}], [{}, { unborn: true }]]) {
    const v = kept(entry(over), facts({ ...state, elsewhere: "another repository uses it", committed: false, dirty: 2, unpushed: 1, servers: [{ state: "up", url: "u", pid: 1 }] }), "another repository uses it");
    assert.deepEqual(v.reasons, ["another repository uses it"]);
  }
});

await check("a worktree the cleanup does not cover is kept, with the reason", () => {
  const v = kept(entry({ path: "C:/repo/impower/.claude/worktrees/x" }), facts({ outside: "inside the main checkout", reserved: true }));
  assert.deepEqual(v.reasons, ["inside the main checkout"]);
});

await check("a row names --remove only where nothing it lists would stop that command, and says nothing of whose it is where another worktree or repository uses the directory", () => {
  const TIP = "; `--apply --root <main> --remove <path>` removes it by name, unless a link or a repository inside it stops that";
  const outside = { outside: "outside the root", headIdleMs: 0 };
  const loose = entry({ path: "C:/other/bench", branch: null, detached: true });
  assert.deepEqual(classify(loose, facts({ ...outside })).reasons, [`outside the root${TIP}`, "detached head, no branch, and its commit is not known to be on origin/main; left for a person"]);
  assert.equal(classify(entry(), facts({ ...outside, ownCommits: 1, unpushed: 1 })).reasons[0], `outside the root${TIP}`);
  for (const [e, over] of [
    [{ locked: "in use" }, {}],
    [{ prunable: "gone" }, {}],
    [{}, { missing: true }],
    [{}, { isDefault: true }],
    [{}, { dirty: 1 }],
    [{}, { holding: "it holds another worktree" }],
    [{}, { users: null }],
    [{}, { users: [{ pid: 1, name: "node" }] }],
    [{}, { servers: [{ state: "up", url: "u", pid: 1 }] }],
    [{}, { servers: [{ state: "unknown", detail: "d" }] }],
    [{}, { reserved: true }],
  ]) {
    for (const [of, state] of [[entry(e), {}], [{ ...loose, ...e }, {}], [entry(e), { unborn: true }]]) {
      const v = classify(of, facts({ ...outside, ...over, ...state }));
      assert.equal(v.remove, false);
      assert.equal(v.reasons[0], "outside the root", `${JSON.stringify([e, over, state])}: ${v.reasons.join("; ")}`);
      assert.ok(!v.reasons.join("; ").includes("--remove <path>"), v.reasons.join("; "));
      if (over.holding) assert.ok(v.reasons.includes(over.holding), v.reasons.join("; "));
      if (over.dirty) assert.ok(v.reasons.includes("uncommitted changes (1 file)"), v.reasons.join("; "));
    }
  }
  assert.deepEqual(classify(entry(), facts({ ...outside, unborn: true })).reasons, [`outside the root${TIP}`, "unborn branch with no commits; left for a person"]);
  assert.deepEqual(classify(loose, facts({ ...outside, elsewhere: "another repository uses it" })).reasons, ["another repository uses it"]);
  assert.deepEqual(classify(loose, facts({ ...outside, reserved: true, elsewhere: "another repository uses it" })).reasons, ["outside the root", "another repository uses it"]);
});

await check("ticketFolder names the folder that holds a worktree whose path ends with its ticket branch, wherever it is", () => {
  const at = (p, branch) => ticketFolder({ path: path.resolve(p), branch });
  assert.equal(at("/other/trees/fix/1-x", "fix/1-x"), path.resolve("/other/trees"));
  assert.equal(at("/other/trees/codex/test/2-y", "codex/test/2-y"), path.resolve("/other/trees"));
  assert.equal(at("/fix/1-x", "fix/1-x"), path.resolve("/"));
  assert.equal(at("/other/trees/fix/1-x", "fix/2-y"), null);
  assert.equal(at("/other/trees/fix-1-x", "fix/1-x"), null);
  assert.equal(at("/other/trees/prefix/1-x", "fix/1-x"), null);
  assert.equal(at("/1-x", "fix/1-x"), null);
  assert.equal(at("/other/experiment", "experiment"), null, "a branch that is no ticket's was taken for one");
  assert.equal(at("/other/try/experiment", "try/experiment"), null, "a branch without a ticket number was taken for one");
  assert.equal(at("/other/1-x", "1-x"), null, "a branch without a type was taken for a ticket's");
  assert.equal(at("/other/trees/fix/1-x", null), null);
  if (WIN) assert.equal(at("/Other/Trees/FIX/1-X", "fix/1-x"), path.resolve("/Other/Trees"));
});

await check("outsideReason passes the default folder and a ticket worktree in any other, and names why it refuses the rest", () => {
  const ctx = { mainRoot: path.resolve("/repo/impower"), root: path.resolve("/repo/impower.worktrees") };
  const why = (p, branch) => outsideReason({ path: path.resolve(p), branch, detached: !branch }, ctx);
  assert.equal(why("/repo/impower.worktrees/fix/1-x", "fix/1-x"), null);
  assert.equal(why("/repo/impower.worktrees/anything", null), null);
  assert.equal(why("/other/trees/fix/1-x", "fix/1-x"), null);
  assert.match(why("/other/trees/bench", null), /outside .*impower\.worktrees and detached, so whose it is cannot be told$/);
  assert.match(why("/other/trees/experiment", "experiment"), /outside .*impower\.worktrees and its path does not end with a ticket branch .*so whose it is cannot be told$/);
  assert.match(why("/repo/impower/.claude/worktrees/fix/1-x", "fix/1-x"), /inside the main checkout/);
  assert.match(why("/repo/impower.review-jobs/pr-1/fix/1-x", "fix/1-x"), /inside .*impower\.review-jobs/);
  assert.match(why("/repo/impower.filer-jobs/a/fix/1-x", "fix/1-x"), /inside .*impower\.filer-jobs/);
  assert.match(why("/repo/impower.review-jobs", null), /inside .*impower\.review-jobs/);
});

await check("a directory's identity is its device, number and creation time, and nothing that is no directory has one", () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-identity-")));
  console.log(`Scratch directory for a directory's identity: ${dir}`);
  try {
    const [one, two, file, link] = ["one", "two", "file", "link"].map((name) => path.join(dir, name));
    for (const p of [one, two]) fs.mkdirSync(p);
    fs.writeFileSync(file, "");
    fs.symlinkSync(one, link, WIN ? "junction" : "dir");
    const s = fs.lstatSync(one, { bigint: true });
    const identity = liveDeps.dirIdentity(one);
    assert.equal(identity, `${s.dev}:${s.ino}:${s.birthtimeNs}`);
    assert.match(identity, /^\d+:\d+:\d+$/);
    assert.notEqual(liveDeps.dirIdentity(two), identity);
    const renamed = path.join(dir, "renamed");
    fs.renameSync(one, renamed);
    assert.equal(liveDeps.dirIdentity(renamed), identity);
    for (const p of [one, file, link]) assert.equal(liveDeps.dirIdentity(p), null, p);
    fs.unlinkSync(link);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("the main checkout is refused even where its own path ends with a ticket branch", async () => {
  const mainRoot = path.resolve("/repo/fix/1-main");
  const ctx = { mainRoot, root: path.resolve("/repo/fix/1-main.worktrees"), defaultBranches: new Set(["main"]) };
  const e = { path: mainRoot, branch: "fix/1-main", head: "c1", detached: false };
  assert.equal(outsideReason(e, ctx), "the main checkout");
  const touched = [];
  const r = await removeWorktree(e, ctx, { ...liveDeps, exec: () => ({ status: 0, out: "", err: "" }), exists: () => true, rename: (from) => touched.push(from), unlinkLinks: (p) => touched.push(p), removeDir: (p) => touched.push(p) });
  assert.equal(r.outcome, "kept", r.note);
  assert.match(r.note, /the main checkout/);
  assert.deepEqual(touched, []);
});

await check("a worktree holding the default branch is kept and nothing else about it is judged", () => {
  const v = kept(entry({ path: "C:/repo/impower.worktrees/main-copy", branch: "main", head: "m3" }), facts({ isDefault: true, committed: false, onFirstParent: true }), "the default branch main, which is never removed wherever it is checked out");
  assert.equal(v.reasons.length, 1);
  kept(entry({ path: "C:/repo/impower.worktrees/trunk-copy", branch: "trunk" }), facts({ isDefault: true, dirty: 3 }), "the default branch trunk, which is never removed wherever it is checked out");
});

await check("a dirty tree is kept", () => {
  const v = kept(entry(), facts({ dirty: 4 }), "uncommitted changes (4 files)");
  assert.equal(v.reasons.length, 1);
  kept(entry(), facts({ dirty: 1 }), "uncommitted changes (1 file)");
});

await check("commits on neither origin/main nor a remote are kept", () => {
  kept(entry(), facts({ ownCommits: 2, unpushed: 2 }), "2 commits not on origin/main, and no origin/fix/1-x holds them");
  kept(entry(), facts({ ownCommits: 3, unpushed: 1, remoteExists: true, remoteAhead: 2 }), "1 commit on neither origin/main nor origin/fix/1-x");
});

await check("commits on the remote but not on origin/main are kept as an open pull request, whether the local branch holds them or is behind", () => {
  kept(entry(), facts({ ownCommits: 3, unpushed: 0, remoteExists: true, remoteAhead: 3 }), "3 commits not on origin/main (all on origin/fix/1-x; a pull request may be open)");
  kept(entry(), facts({ remoteExists: true, remoteAhead: 2 }), "origin/fix/1-x has 2 commits not on origin/main and this branch is behind it; a pull request may be open");
});

await check("a detached head not known to be on origin/main is kept, with what else would stop a removal and nothing of its history", () => {
  const v = kept(entry({ branch: null, detached: true }), facts({ dirty: 9, servers: [{ state: "up", url: "u", pid: 1 }] }), "detached head");
  assert.deepEqual(v.reasons.slice(1), ["uncommitted changes (9 files)", "dev servers up at u (pid 1)"]);
});

await check("a clean idle detached head on origin/main is removed; a dirty, served or in-use one is kept", () => {
  const det = entry({ branch: null, detached: true });
  const v = classify(det, facts({ headOnMain: true }));
  assert.equal(v.remove, true);
  assert.match(v.reasons[0], /^detached head at a commit already on origin\/main/);
  kept(det, facts({ headOnMain: true, dirty: 2 }), "uncommitted changes (2 files)");
  kept(det, facts({ headOnMain: true, servers: [{ state: "up", url: "u", pid: 1 }] }), "dev servers up at u (pid 1)");
  kept(det, facts({ headOnMain: true, users: [{ pid: 9, name: "node.exe" }] }), "its path is on the command line of pid 9 (node.exe)");
  kept(det, facts({ headOnMain: true, users: null }), "could not be listed");
});

await check("an unborn branch is kept and nothing else about it is judged", () => {
  const v = kept(entry({ head: "0000000000000000000000000000000000000000" }), facts({ unborn: true, committed: false, onFirstParent: true }), "unborn branch with no commits; left for a person");
  assert.equal(v.reasons.length, 1);
});

await check("a worktree with dev servers up or launching, or a driver that cannot answer, is kept; no driver is no reason", () => {
  kept(entry(), facts({ servers: [{ state: "up", url: "http://localhost:40444", pid: 25992 }] }), "dev servers up at http://localhost:40444 (pid 25992)");
  kept(entry(), facts({ servers: [{ state: "launching", url: "http://localhost:38200", pid: 31268, driver: "drive-web-editor" }] }), "dev servers launching (pid 31268 alive", "through drive-web-editor; the worktree's driver `down` settles it");
  kept(entry(), facts({ servers: [{ state: "unknown", detail: "SyntaxError" }] }), "its driver could not report its servers (SyntaxError)");
  assert.equal(classify(entry(), facts({ servers: [] })).remove, true);
  assert.equal(classify(entry(), facts({ servers: [{ state: "down" }] })).remove, true);
});

await check("every driver's answer but a down is its own row, whatever the other drivers said", () => {
  const web = { state: "up", url: "http://localhost:1", pid: 1, driver: "drive-web-editor" };
  const vsc = { state: "launching", url: "http://localhost:2", pid: 2, driver: "drive-vscode-web" };
  const crashed = { state: "unknown", detail: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module", driver: "drive-vscode-web" };
  const recorded = { state: "recorded", url: "http://localhost:3", pid: 3, detail: "no output", driver: "drive-vscode-web" };
  assert.deepEqual(serverRows([web, vsc]), [web, vsc]);
  assert.deepEqual(serverRows([{ state: "down", driver: "drive-web-editor" }, vsc]), [vsc]);
  assert.deepEqual(serverRows([{ state: "down", driver: "drive-web-editor" }, crashed]), [crashed], "one driver's down says nothing about another driver's servers");
  assert.deepEqual(serverRows([{ state: "down", driver: "drive-web-editor" }, recorded]), [recorded]);
  assert.deepEqual(serverRows([crashed]), [crashed]);
  assert.deepEqual(serverRows([crashed, { state: "unknown", detail: "no output", driver: "drive-web-editor" }]), [crashed, { state: "unknown", detail: "no output", driver: "drive-web-editor" }]);
  assert.deepEqual(serverRows([web, crashed]), [web, crashed], "a live server does not hide a driver that could not answer");
  assert.deepEqual(serverRows([{ state: "down", url: "u", pid: 9, driver: "drive-vscode-web" }]), [], "a stale record read from the state file is a down");
  assert.deepEqual(serverRows([]), []);
  const v = kept(entry(), facts({ servers: [web, vsc] }), "dev servers up at http://localhost:1 (pid 1) through drive-web-editor", "dev servers launching (pid 2 alive, http://localhost:2 not answering) through drive-vscode-web");
  assert.equal(v.reasons.length, 2);
  kept(entry(), facts({ servers: [{ state: "down", driver: "drive-web-editor" }, crashed] }), "its driver through drive-vscode-web could not report its servers (Error [ERR_MODULE_NOT_FOUND]: Cannot find module)");
  kept(entry(), facts({ servers: [{ state: "down", driver: "drive-web-editor" }, recorded] }), "its driver through drive-vscode-web could not report its servers (no output), and its state file records pid 3 alive at http://localhost:3; the worktree's driver `down` settles it once the driver runs, or stop the pid by hand");
  assert.equal(classify(entry(), facts({ servers: [{ state: "down", driver: "drive-web-editor" }, { state: "down", driver: "drive-vscode-web" }] })).remove, true);
});

await check("recordedServer judges a driver that could not answer by its own state file: none is down, a live pid is a recorded server, a dead pid is stale, unreadable or empty stays unknown", () => {
  const file = path.join("C:", "wt", ".agents", "skills", "drive-vscode-web", ".state.json");
  const deps = (content) => ({ exists: (p) => content != null && p === file, readFile: (p) => (p === file ? content : (() => { throw new Error("ENOENT"); })()), pidAlive: (pid) => pid === 5 });
  assert.deepEqual(recordedServer(file, deps(null), "why"), { state: "down", detail: "why" });
  assert.deepEqual(recordedServer(file, deps('{"url":"http://localhost:9","pid":5}'), "why"), { state: "recorded", url: "http://localhost:9", pid: 5, detail: "why" });
  assert.deepEqual(recordedServer(file, deps('{"url":"http://localhost:9","pid":6}'), "why"), { state: "down", detail: "why", url: "http://localhost:9", pid: 6 });
  const unreadable = recordedServer(file, deps("{not json"), "why");
  assert.equal(unreadable.state, "unknown");
  assert.match(unreadable.detail, /^why; its state file could not be read \(.+JSON.*\)$/, "the parse error is named, whatever this Node phrases it as");
  assert.deepEqual(recordedServer(file, deps('{"port":9}'), "why"), { state: "unknown", detail: "why; its state file names no server" });
  assert.deepEqual(recordedServer(file, deps("null"), "why"), { state: "unknown", detail: "why; its state file names no server" });
});

await check("probeServers asks every driver the worktree has, in order, names each answer by its driver, and reads the state file of one that could not answer", () => {
  const wt = path.join("C:", "wt");
  const outputs = {
    [path.join(wt, ".agents", "skills", "drive-web-editor", "driver.mjs")]: "DOWN  url=http://localhost:1  pid=7  mode=same-origin",
    [path.join(wt, ".agents", "skills", "drive-vscode-web", "driver.mjs")]: "UP  url=http://localhost:2  pid=8  project=p  log=l",
  };
  const beside = path.join(wt, ".agents", "skills", "drive-web-editor", ".state.json");
  const previous = path.join(wt, ".agents", "skills", "resolve-issue", ".state.json");
  const stateFile = path.join(wt, ".agents", "skills", "drive-vscode-web", ".state.json");
  const files = {
    [beside]: '{"url":"http://localhost:1","pid":7}',
    [stateFile]: '{"url":"http://localhost:2","pid":8}',
  };
  const ran = [];
  const read = [];
  const deps = {
    exists: (p) => Object.hasOwn(outputs, p) || Object.hasOwn(files, p),
    readFile: (p) => {
      read.push(p);
      return files[p];
    },
    exec: (cmd, args, cwd) => {
      ran.push([args[0], args[1], cwd]);
      return { status: 0, out: outputs[args[0]], err: "" };
    },
    pidAlive: (pid) => pid === 7,
    sessionStates: () => [],
  };
  assert.deepEqual(probeServers(wt, deps), [
    { state: "launching", url: "http://localhost:1", pid: 7, driver: "drive-web-editor" },
    { state: "up", url: "http://localhost:2", pid: 8, driver: "drive-vscode-web" },
  ]);
  assert.deepEqual(ran.map((r) => [r[1], r[2]]), [["status", wt], ["status", wt]]);
  assert.deepEqual(read, [], "a driver that answered is not second-guessed by its state file");
  assert.deepEqual(probeServers(path.join("C:", "elsewhere"), deps), [], "a worktree with no driver has no answers");
  delete files[beside];
  delete files[stateFile];
  ran.length = 0;
  outputs[path.join(wt, ".agents", "skills", "drive-vscode-web", "driver.mjs")] = "file:///x/driver.mjs:33\nError [ERR_MODULE_NOT_FOUND]: Cannot find module";
  assert.deepEqual(probeServers(wt, deps)[1], { state: "down", driver: "drive-vscode-web" }, "a driver with no state file is down without spawning Node");
  assert.deepEqual(ran, [], "zero driver subprocesses spawn when all candidate state files are absent");
  files[stateFile] = '{"url":"http://localhost:2","pid":7}';
  assert.deepEqual(probeServers(wt, deps)[1], { state: "recorded", url: "http://localhost:2", pid: 7, detail: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module", driver: "drive-vscode-web" });
  assert.deepEqual(read, [stateFile]);
  outputs[path.join(wt, ".agents", "skills", "drive-web-editor", "driver.mjs")] = "file:///x/driver.mjs:1\nSyntaxError: bad";
  assert.deepEqual(probeServers(wt, deps)[0], { state: "down", driver: "drive-web-editor" });
  files[previous] = '{"url":"http://localhost:3","pid":7}';
  read.length = 0;
  assert.deepEqual(probeServers(wt, deps)[0], { state: "recorded", url: "http://localhost:3", pid: 7, detail: "SyntaxError: bad", driver: "drive-web-editor" }, "the state file under resolve-issue/ is the web editor driver's when none sits beside it");
  files[beside] = '{"url":"http://localhost:4","pid":8}';
  read.length = 0;
  assert.deepEqual(probeServers(wt, deps)[0], { state: "down", detail: "SyntaxError: bad", url: "http://localhost:4", pid: 8, driver: "drive-web-editor" }, "the file beside the driver is the one it reads when both exist");
  assert.deepEqual(read, [beside, stateFile]);
});

await check("the web editor driver is asked for every session's servers, and a crashed one is judged by every session's record", () => {
  const wt = path.join("C:", "wt");
  const driver = path.join(wt, ".agents", "skills", "drive-web-editor", "driver.mjs");
  const mine = path.join("C:", "home", "abc", "mine", "state.json");
  const theirs = path.join("C:", "home", "abc", "theirs", "state.json");
  const files = { [mine]: '{"url":"http://localhost:5","pid":6}', [theirs]: '{"url":"http://localhost:7","pid":7}' };
  let output = "DOWN  url=http://localhost:5  pid=6  mode=same-origin";
  const ran = [];
  const deps = {
    exists: (p) => p === driver || Object.hasOwn(files, p),
    readFile: (p) => files[p],
    exec: (cmd, args) => {
      ran.push(args.slice(1));
      return { status: 0, out: output, err: "" };
    },
    pidAlive: (pid) => pid === 7,
    sessionStates: (root) => (root === wt ? [mine, theirs] : []),
  };
  probeServers(wt, deps);
  assert.deepEqual(ran, [["status", "--all"]]);
  output = "file:///x/driver.mjs:1\nSyntaxError: bad";
  assert.deepEqual(probeServers(wt, deps), [{ state: "recorded", url: "http://localhost:7", pid: 7, detail: "SyntaxError: bad", driver: "drive-web-editor" }], "another session's live record keeps the tree");
  delete files[theirs];
  assert.deepEqual(probeServers(wt, deps), [{ state: "down", detail: "SyntaxError: bad", driver: "drive-web-editor" }], "with only dead records the first file's answer stands");
});

await check("a worktree whose path a running process names is kept, and one whose processes could not be listed", () => {
  kept(entry(), facts({ users: [{ pid: 4012, name: "node.exe" }] }), "its path is on the command line of pid 4012 (node.exe)");
  kept(entry(), facts({ users: [{ pid: 1, name: "a" }, { pid: 2, name: "b" }, { pid: 3, name: "c" }] }), "its path is on the command line of pid 1 (a), pid 2 (b) and 1 more");
  kept(entry(), facts({ users: null }), "the processes on this machine could not be listed");
});

await check("a locked worktree, one whose directory is gone, and one git no longer sees as a worktree are kept", () => {
  kept(entry({ locked: "in use" }), facts(), "locked (in use)");
  kept(entry({ prunable: "gitdir file points to non-existent location" }), facts(), "git no longer sees it as a worktree (gitdir file points to non-existent location) but the directory is still there, so whether it has uncommitted changes cannot be told; check it by hand, then delete it by hand");
  kept(entry({ prunable: "gitdir file points to non-existent location" }), facts({ missing: true }), "its directory is gone; `git worktree prune` drops the record");
  kept(entry(), facts({ missing: true }), "its directory is gone; `git worktree prune` drops the record");
  const v = kept(entry({ prunable: "gitdir file points to non-existent location" }), facts({ missing: true, probeLeft: true }), `its directory is gone and ${path.resolve("C:/repo/impower.worktrees/fix/1-x")}.removing is beside it, which is what an interrupted run's probe leaves; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record the renamed tree points at`);
  assert.ok(!v.reasons.some((r) => r.includes("`git worktree prune` drops the record")), `the row still says to prune: ${v.reasons.join("; ")}`);
});

await check("a branch with no commit made on it is kept as a fresh worktree, by its tip on the first-parent line or by a reflog reaching its creation; one whose reflog can tell neither is left for a person; a merged one with a commit in its reflog goes", () => {
  kept(entry(), facts({ committed: false, onFirstParent: true }), "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (no origin/fix/1-x); a fresh worktree a session may be working in, so remove it by hand when it is done");
  kept(entry(), facts({ committed: false, created: true, remoteExists: true }), "no commit was made on the branch: its reflog holds its creation and no commit since (origin/fix/1-x exists); a fresh worktree a session may be working in, so remove it by hand when it is done");
  kept(entry(), facts({ committed: false }), "its reflog records neither a commit nor its creation, so whether a commit was made on it cannot be told, and its tip is off origin/main's first-parent line (no origin/fix/1-x); left for a person, and `git worktree remove` plus `git branch -D` by hand once its commits are checked");
  assert.equal(classify(entry(), facts({ committed: true, onFirstParent: true })).remove, true, "a branch merged by fast-forward with commits made on it was kept");
  assert.equal(classify(entry(), facts({ committed: true, created: true })).remove, true, "a merged branch with a full reflog was kept");
});

await check("readReflog reads git's own reflog messages", () => {
  const tip = "a5b64c1dfbd108cf93c1aa0cdcc6c99a477d410d";
  const base = "d1d1875d2f595d6d710436dfaa651cfff1fbaadf";
  assert.deepEqual(readReflog(`${tip}\tmerge origin/main: Fast-forward\n${base}\tbranch: Created from origin/main~1`), { committed: false, created: true });
  assert.deepEqual(readReflog(`${tip}\tmerge feat/a: Fast-forward\n${base}\tbranch: Created from main`), { committed: false, created: true });
  assert.deepEqual(readReflog(`${tip}\trebase (finish): refs/heads/task/rebased onto ${tip}\n${base}\tbranch: Created from origin/main~1`), { committed: false, created: true });
  assert.deepEqual(readReflog(`${tip}\tbranch: Created from fix/locked`), { committed: false, created: true });
  assert.deepEqual(readReflog(`${tip}\tcommit: work\n${base}\tbranch: Created from fix/locked`), { committed: true, created: true });
  assert.deepEqual(readReflog(`${base}\treset: moving to HEAD~1\n${tip}\tcommit (amend): work2\nffff\tcommit: work\n${base}\tbranch: Created from fix/locked`), { committed: true, created: true });
  assert.deepEqual(readReflog(`${tip}\tcherry-pick: x\n${base}\tbranch: Created from origin/main`), { committed: true, created: true });
  assert.deepEqual(readReflog(`${tip}\tmerge fix/d: Merge made by the 'ort' strategy.\n${base}\tbranch: Created from origin/main~1`), { committed: true, created: true });
  assert.deepEqual(readReflog(`${tip}\tmerge origin/main: Fast-forward`), { committed: false, created: false });
  assert.deepEqual(readReflog(`${tip}\tcommit: work`), { committed: true, created: false });
  assert.deepEqual(readReflog(""), { committed: false, created: false });
});

await check("every reason that applies is listed", () => {
  const v = kept(entry(), facts({ dirty: 2, ownCommits: 1, unpushed: 1, servers: [{ state: "up", url: "u", pid: 7 }], users: [{ pid: 9, name: "x" }] }), "uncommitted changes", "1 commit not on origin/main", "dev servers up", "its path is on the command line of pid 9 (x)");
  assert.equal(v.reasons.length, 4);
});

await check("serversFrom reads the driver's status line whatever it exits", () => {
  assert.deepEqual(serversFrom("UP  url=http://localhost:40444  pid=25992  mode=same-origin  state=x\n"), { state: "up", url: "http://localhost:40444", pid: 25992 });
  assert.deepEqual(serversFrom("DOWN  url=http://localhost:38200  pid=31268  mode=same-origin", () => true), { state: "launching", url: "http://localhost:38200", pid: 31268 });
  assert.deepEqual(serversFrom("DOWN  url=http://localhost:38200  pid=31268  mode=same-origin", () => false), { state: "down", url: "http://localhost:38200", pid: 31268 });
  assert.deepEqual(serversFrom("down (no state file)\n"), { state: "down" });
  assert.deepEqual(serversFrom("unknown (state file unreadable: x; `down` removes it)"), { state: "unknown", detail: "unknown (state file unreadable: x; `down` removes it)" }, "a record that cannot be read may name a live server");
  assert.deepEqual(serversFrom("down (state file unreadable: x; `down` removes it)"), { state: "unknown", detail: "down (state file unreadable: x; `down` removes it)" }, "an older driver's wording for the same condition");
  assert.deepEqual(serversFrom("file:///x/driver.mjs:1\nSyntaxError: bad\n"), { state: "unknown", detail: "SyntaxError: bad" }, "the error, not the Node frame before it");
  assert.deepEqual(serversFrom("something odd\n"), { state: "unknown", detail: "something odd" });
  assert.deepEqual(serversFrom(""), { state: "unknown", detail: "no output" });
});

await check("usersOf matches a command line naming the directory or a path under it, either slash and case, at a path boundary, never itself", () => {
  const dir = "C:\\repo\\impower.worktrees\\fix\\1-x";
  const procs = [
    { pid: 1, name: "node.exe", cmd: '"node" "C:\\repo\\impower.worktrees\\fix\\1-x\\node_modules\\vite\\bin\\vite.js"' },
    { pid: 2, name: "node.exe", cmd: "node --import file:///C:/REPO/impower.worktrees/fix/1-x/x.mjs" },
    { pid: 3, name: "node.exe", cmd: "node C:\\repo\\impower.worktrees\\fix\\1-x-other\\a.js" },
    { pid: 4, name: "node.exe", cmd: "node C:\\repo\\impower.worktrees\\fix\\1-x" },
    { pid: 5, name: "node.exe", cmd: "node C:\\repo\\impower.worktrees\\fix\\1-x\\clean.mjs" },
    { pid: 6, name: "svchost.exe", cmd: null },
  ];
  assert.deepEqual(usersOf(dir, procs, 5, "win32").map((p) => p.pid), [1, 2, 4]);
});

await check("usersOf preserves POSIX case and literal backslashes while matching native paths", () => {
  const dir = "/repo/impower.worktrees/fix/1-x";
  const procs = [
    { pid: 1, cmd: 'node "/repo/impower.worktrees/fix/1-x/script.mjs"' },
    { pid: 2, cmd: "node /REPO/impower.worktrees/fix/1-x/script.mjs" },
    { pid: 3, cmd: "node /repo/impower.worktrees/fix/1-x-other/script.mjs" },
    { pid: 4, cmd: "node /repo/impower.worktrees/fix/1-x" },
    { pid: 5, cmd: "node /repo/impower.worktrees/fix/1-x/self.mjs" },
    { pid: 6, cmd: "node /repo/impower.worktrees/fix/1-x\\literal" },
  ];
  assert.deepEqual(usersOf(dir, procs, 5, "linux").map((p) => p.pid), [1, 4]);
});

await check("strayDirs lists directories under the root that are not worktrees and hold none", () => {
  const root = path.resolve("/repo/impower.worktrees");
  const at = (...p) => path.join(root, ...p);
  const entries = [{ path: path.resolve("/repo/impower") }, { path: at("fix", "1-x") }, { path: at("flat") }, { path: at("impower", "deep", "3-z") }];
  const tree = { [root]: ["fix", "flat", "leftover", "impower"], [at("fix")]: ["1-x", "husk"], [at("impower")]: ["deep", "stray2"], [at("impower", "deep")]: ["3-z", "not-listed-this-deep"] };
  const listDirs = (p) => tree[path.resolve(p)] ?? [];
  assert.deepEqual(strayDirs(entries, root, listDirs), [at("fix", "husk"), at("leftover"), at("impower", "stray2")]);
  assert.deepEqual(strayDirs(entries, root, () => []), []);
});

await check("strayReason names the probe's leftover and the branch a failed or interrupted removal stranded, from the log, on the leftover or on the type directory holding it", () => {
  const root = path.resolve("/repo/impower.worktrees");
  const at = (...p) => path.join(root, ...p);
  const ctx = { mainRoot: path.resolve("/repo/impower") };
  const entries = [{ path: at("fix", "1-x") }, { path: at("fix", "2-y") }];
  const present = new Set([at("fix", "2-y")]);
  const branches = new Set(["fix/3-z", "perf/7-t"]);
  const deps = { exists: (p) => present.has(p), exec: (cmd, args) => ({ status: branches.has(args[3]?.replace(/^refs\/heads\//, "")) ? 0 : 1, out: "", err: "" }) };
  const log = [
    JSON.stringify({ at: "t1", run: "--apply --root x", main: "x" }),
    "{not json",
    JSON.stringify({ at: "t1", decision: "removing", path: at("fix", "3-z"), branch: "fix/3-z", why: "merged" }),
    JSON.stringify({ at: "t1", decision: "failed", path: at("fix", "3-z"), branch: "fix/3-z", why: "git worktree remove stopped part-way (boom) and dropped its record" }),
    JSON.stringify({ at: "t2", decision: "failed", path: at("fix", "4-w"), branch: "fix/4-w", why: "the directory was renamed" }),
    JSON.stringify({ at: "t3", decision: "removing", path: at("fix", "5-v"), branch: "fix/5-v", why: "merged" }),
    JSON.stringify({ at: "t3", decision: "removed", path: at("fix", "5-v"), branch: "fix/5-v", why: "merged" }),
    JSON.stringify({ at: "t4", decision: "removing", path: at("perf", "7-t"), branch: "perf/7-t", why: "merged into origin/main; no origin/perf/7-t" }),
  ].join("\n");
  assert.equal(readLogRows(log).length, 7);
  assert.deepEqual(unfinishedRemovals(log).map((r) => `${r.decision} ${r.branch} ${r.at}`), ["failed fix/3-z t1", "failed fix/4-w t2", "removing perf/7-t t4"]);
  const rel = (p) => path.relative(path.resolve("/repo"), p);
  assert.equal(strayReason(at("fix", "1-x.removing"), entries, log, deps, ctx), `the worktree ${rel(at("fix", "1-x"))}, renamed by an interrupted run's probe and not renamed back; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record it points at`);
  assert.equal(strayReason(at("fix", "2-y.removing"), entries, log, deps, ctx), `not a registered worktree, named like the probe of ${rel(at("fix", "2-y"))}, which is registered and present; check it before deleting it by hand`);
  assert.equal(strayReason(at("fix", "3-z"), entries, log, deps, ctx), "not a registered worktree; the --apply run at t1 failed to remove it (git worktree remove stopped part-way (boom) and dropped its record); its branch fix/3-z is still local");
  assert.equal(strayReason(at("fix", "4-w.removing"), entries, log, deps, ctx), "not a registered worktree; the --apply run at t2 failed to remove it (the directory was renamed)");
  assert.equal(strayReason(at("fix", "5-v"), entries, log, deps, ctx), "not a registered worktree, which is what an interrupted removal or add leaves behind; check it, then `--apply --root <main> --remove <path>` deletes it");
  assert.equal(strayReason(at("fix", "6-u"), entries, "", deps, ctx), "not a registered worktree, which is what an interrupted removal or add leaves behind; check it, then `--apply --root <main> --remove <path>` deletes it");
  assert.equal(strayReason(at("perf", "7-t"), entries, log, deps, ctx), "not a registered worktree; the --apply run at t4 was removing it when that run stopped (merged into origin/main; no origin/perf/7-t); its branch perf/7-t is still local");
  assert.equal(strayReason(at("perf"), entries, log, deps, ctx), `not a registered worktree; it holds ${rel(at("perf", "7-t"))}, which the --apply run at t4 was removing when that run stopped (merged into origin/main; no origin/perf/7-t); its branch perf/7-t is still local`);
  assert.equal(strayReason(at("fix"), entries, log, deps, ctx), `not a registered worktree; it holds ${rel(at("fix", "3-z"))}, which the --apply run at t1 failed to remove (git worktree remove stopped part-way (boom) and dropped its record); its branch fix/3-z is still local; and ${rel(at("fix", "4-w"))}, which the --apply run at t2 failed to remove (the directory was renamed)`);
});

await check("strandedBranches keys the log by branch, so a worktree recreated at a stranded branch's path does not hide it, and a row with no branch names none", () => {
  const root = path.resolve("/repo/impower.worktrees");
  const at = (...p) => path.join(root, ...p);
  const log = [
    JSON.stringify({ at: "t1", decision: "removing", path: at("fix", "3-z"), branch: "fix/3-z", why: "merged" }),
    JSON.stringify({ at: "t1", decision: "failed", path: at("fix", "3-z"), branch: "fix/3-z", why: "stopped part-way" }),
    JSON.stringify({ at: "t2", decision: "kept", path: at("fix", "3-z"), branch: "fix/3-z-again", why: "uncommitted changes (1 file)" }),
    JSON.stringify({ at: "t3", decision: "removing", path: at("fix", "5-v"), branch: "fix/5-v", why: "merged" }),
    JSON.stringify({ at: "t3", decision: "removed", path: at("fix", "5-v"), branch: "fix/5-v", why: "merged" }),
    JSON.stringify({ at: "t4", decision: "removing", path: at("detached-6"), branch: null, why: "merged" }),
    JSON.stringify({ at: "t5", decision: "removing", path: at("fix", "7-t"), branch: "fix/7-t", why: "merged" }),
  ].join("\n");
  assert.deepEqual(unfinishedRemovals(log).map((r) => `${r.decision} ${r.branch} ${r.at}`), ["removing null t4", "removing fix/7-t t5"]);
  assert.deepEqual(strandedBranches(log).map((r) => `${r.decision} ${r.branch} ${r.at}`), ["failed fix/3-z t1", "removing fix/7-t t5"]);
  assert.deepEqual(strandedBranches(""), []);
});

const FINISH_BY_NAME = "once nothing holds it, `--apply --root <main> --remove <path>` deletes it";
const LINK_ADVICE = "git worktree remove follows a junction and deletes what it points at, so remove the link itself by hand and run again";
await check("linkReason names a link leading outside the tree, or a directory it could not read, and nothing for a tree whose links stay inside it", () => {
  const dir = path.resolve("/repo/impower.worktrees/fix/1-x");
  const at = (...p) => path.join(dir, ...p);
  const scan = (links, unreadable = []) => ({ bytes: 0, links, unreadable });
  assert.equal(linkReason(scan([{ link: at("node_modules", "impower-dev"), target: at("impower-dev") }, { link: at("self"), target: dir }]), dir), null);
  assert.equal(linkReason(scan([]), dir), null);
  const nm = path.resolve("/mnt/d/nm");
  assert.equal(linkReason(scan([{ link: at("node_modules"), target: nm }]), dir), `1 link inside it points outside it (node_modules -> ${nm}); ${LINK_ADVICE}`);
  for (const target of [path.dirname(dir), `${dir}-other`, path.resolve("/repo/impower")]) assert.ok(linkReason(scan([{ link: at("l"), target }]), dir), `a link to ${target} was read as inside ${dir}`);
  const four = ["a", "b", "c", "d"].map((x) => ({ link: at("node_modules", x), target: path.resolve("/elsewhere", x) }));
  assert.equal(linkReason(scan(four), dir), `4 links inside it point outside it (${four.slice(0, 3).map((l) => `${path.join("node_modules", path.basename(l.link))} -> ${l.target}`).join(", ")} and 1 more); ${LINK_ADVICE}`);
  assert.equal(linkReason(scan([], [`${at("node_modules", "x")}: EPERM`]), dir), `1 directory or link inside it could not be read (${path.join("node_modules", "x")}: EPERM), so whether a link inside it points outside it cannot be told; left for a person`);
  assert.equal(linkReason(scan([{ link: at("node_modules"), target: nm }], [`${at("y")}: EPERM`]), dir), `1 link inside it points outside it (node_modules -> ${nm}); ${LINK_ADVICE}`);
});

await check("scanTree reads the bytes under a directory, every link with its target, follows no link, and reports a directory it cannot read", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-scan-"));
  const tree = path.join(d, "tree");
  try {
    fs.mkdirSync(path.join(tree, "sub"), { recursive: true });
    fs.mkdirSync(path.join(d, "outside"));
    fs.writeFileSync(path.join(tree, "a.txt"), "12345");
    fs.writeFileSync(path.join(tree, "sub", "b.txt"), "123");
    fs.writeFileSync(path.join(d, "outside", "big.txt"), "x".repeat(1000));
    fs.symlinkSync(path.join(d, "outside"), path.join(tree, "out-link"), WIN ? "junction" : "dir");
    fs.symlinkSync(path.join(tree, "sub"), path.join(tree, "in-link"), WIN ? "junction" : "dir");
    for (const at of ["sub/clone/.git", "sub/bare"]) for (const name of ["objects", "refs"]) fs.mkdirSync(path.join(tree, at, name), { recursive: true });
    for (const at of [".git", "sub/moved/.GIT", "sub/clone/.git/HEAD", "sub/bare/HEAD"]) {
      fs.mkdirSync(path.dirname(path.join(tree, at)), { recursive: true });
      fs.writeFileSync(path.join(tree, at), "");
    }
    const s = await scanTree(tree);
    assert.deepEqual(s.repos.map((p) => path.relative(tree, p)).sort(), [path.join("sub", "clone"), path.join("sub", "moved")], "a repository inside was missed, or the directory itself was named");
    assert.deepEqual(s.stores.map((p) => path.relative(tree, p)).sort(), [path.join("sub", "bare"), path.join("sub", "clone", ".git")], "a directory that holds a repository's commits was missed");
    assert.equal(s.bytes, 8, "a link's target was walked");
    assert.deepEqual(s.links.map((l) => [path.relative(tree, l.link), l.target]).sort(), [["in-link", path.join(tree, "sub")], ["out-link", path.join(d, "outside")]]);
    assert.deepEqual(s.unreadable, []);
    assert.equal(linkReason(s, tree), `1 link inside it points outside it (out-link -> ${path.join(d, "outside")}); ${LINK_ADVICE}`);
    const missing = await scanTree(path.join(d, "nowhere"));
    assert.equal(missing.bytes, 0);
    assert.equal(missing.unreadable.length, 1, "a directory that cannot be read was not reported");
    assert.match(missing.unreadable[0], /nowhere: ENOENT/);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

await check("formatBytes picks the unit", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(1.1 * 1024 ** 3), "1.1 GB");
  assert.equal(formatBytes(null), "");
});

const R = (...p) => path.resolve("/repo", ...p);
const MAIN = R("impower");
const ROOT = R("impower.worktrees");
const DRIVER = path.join(".agents", "skills", "drive-web-editor", "driver.mjs");
const LIVE_PID = 4242;
const SELF_PID = 100;
const NOW = "2026-09-07T16:00:00.000Z";
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const under = (child, parent) => {
  const rel = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};
const GB = 1024 ** 3;

function makeWorld() {
  const w = {
    cwd: MAIN,
    lines: [],
    log: [],
    trees: [
      { path: R("impower.worktrees/fix/1-merged-gone"), head: "c1", branch: "fix/1-merged-gone", size: 1.1 * GB, ignored: ["node_modules/", ".env.local"] },
      { path: R("impower.worktrees/fix/2-merged-kept-remote"), head: "c2", branch: "fix/2-merged-kept-remote", remote: true, size: 0.9 * GB },
      { path: R("impower.worktrees/fix/3-dirty"), head: "c3", branch: "fix/3-dirty", dirty: ["?? scratch.sd"] },
      { path: R("impower.worktrees/fix/4-unpushed"), head: "c4", branch: "fix/4-unpushed", own: 1, unpushed: 1 },
      { path: R("impower.worktrees/fix/5-open"), head: "c5", branch: "fix/5-open", own: 1, unpushed: 0, remote: true, remoteAhead: 1 },
      { path: R("impower.worktrees/fix/6-fresh"), head: "m3", branch: "fix/6-fresh", reflog: ["m3\tbranch: Created from origin/main"] },
      { path: R("impower.worktrees/fix/7-servers-up"), head: "c7", branch: "fix/7-servers-up", driver: "UP  url=http://localhost:1  pid=1  mode=same-origin  state=s" },
      { path: R("impower.worktrees/fix/8-servers-launching"), head: "c8", branch: "fix/8-servers-launching", driver: `DOWN  url=http://localhost:2  pid=${LIVE_PID}  mode=same-origin  state=s` },
      { path: R("impower.worktrees/fix/9-held"), head: "c9", branch: "fix/9-held", size: 2 * GB, held: true },
      { path: R("impower.worktrees/docs/10-merged-gone"), head: "c10", branch: "docs/10-merged-gone", size: 1 * GB },
      { path: R("impower.worktrees/detached-11"), head: "m2", detached: true },
      { path: R("impower.worktrees/fix/12-locked"), head: "c12", branch: "fix/12-locked", locked: "in use" },
      { path: R("elsewhere/fix-13-outside"), head: "c13", branch: "fix/13-outside" },
      { path: R("impower.worktrees/fix/14-grabbed"), head: "c14", branch: "fix/14-grabbed", size: 2 * GB, grabbed: true, remaining: 1.5 * GB },
      { path: R("impower.worktrees/fix/15-branch-fails"), head: "c15", branch: "fix/15-branch-fails", size: 1 * GB, branchFails: true },
      { path: R("impower.worktrees/fix/16-in-use"), head: "c16", branch: "fix/16-in-use", users: [{ pid: 777, name: "node.exe" }] },
      { path: R("impower.worktrees/fix/17-remote-ahead"), head: "c17", branch: "fix/17-remote-ahead", remote: true, remoteAhead: 2 },
      { path: R("impower.worktrees/fix/18-unborn"), head: "0000000000000000000000000000000000000000", branch: "fix/18-unborn" },
      { path: R("impower.worktrees/fix/19-broken"), head: "c19", branch: "fix/19-broken", prunable: "gitdir file points to non-existent location", size: 0.5 * GB },
      { path: R("impower.worktrees/fix/20-missing"), head: "c20", branch: "fix/20-missing", prunable: "gitdir file points to non-existent location", missing: true },
      { path: R("impower.worktrees/fix/21-no-reflog"), head: "c21", branch: "fix/21-no-reflog", size: 1 * GB, reflog: [] },
      { path: R("impower.worktrees/fix/22-commits-late"), head: "c22", branch: "fix/22-commits-late", size: 1 * GB, commitsLate: true },
      { path: R("impower.worktrees/perf/23-rmdir-busy"), head: "c23", branch: "perf/23-rmdir-busy", size: 1 * GB, rmdirBusy: true },
      { path: R("impower.worktrees/fix/24-size-throws"), head: "c24", branch: "fix/24-size-throws", size: 1 * GB, sizeThrows: 2 },
      { path: R("impower.worktrees/fix/25-dirty-late"), head: "c25", branch: "fix/25-dirty-late", size: 1 * GB, dirtyLate: true },
      { path: R("impower.worktrees/fix/26-old-driver-up"), head: "c26", branch: "fix/26-old-driver-up", driver: "UP  url=http://localhost:3  pid=1  mode=same-origin  state=s", oldDriver: true },
      { path: R("impower.worktrees/fix/27-git-fails"), head: "c27", branch: "fix/27-git-fails", statusFails: "fatal: index file corrupt" },
      { path: R("impower.worktrees/fix/28-fast-forwarded"), head: "m3", branch: "fix/28-fast-forwarded", reflog: ["m3\tmerge origin/main: Fast-forward", "m1\tbranch: Created from origin/main"] },
      { path: R("impower.worktrees/fix/29-stacked-fresh"), head: "c1", branch: "fix/29-stacked-fresh", reflog: ["c1\tbranch: Created from fix/1-merged-gone"] },
      { path: R("impower.worktrees/fix/30-ff-merged"), head: "m2", branch: "fix/30-ff-merged", size: 1 * GB, reflog: ["m2\tcommit: work", "m1\tbranch: Created from origin/main"] },
      { path: R("impower.worktrees/fix/31-blocked-first"), head: "c31", branch: "fix/31-blocked-first", size: 1 * GB, blockedFirst: true },
      { path: R("impower.worktrees/fix/32-probe-taken"), head: "c32", branch: "fix/32-probe-taken", size: 1 * GB },
      { path: R("impower.worktrees/fix/33-switched-late"), head: "c33", branch: "fix/33-switched-late", size: 1 * GB, switchedLate: true },
      { path: R("impower.worktrees/fix/34-no-reflog-fresh"), head: "m3", branch: "fix/34-no-reflog-fresh", reflog: [] },
      { path: R("impower.worktrees/fix/35-refuses-late"), head: "c35", branch: "fix/35-refuses-late", size: 1 * GB, refusesLate: true },
      { path: R("impower.worktrees/fix/36-remove-throws"), head: "c36", branch: "fix/36-remove-throws", size: 1 * GB, removeThrows: 1 },
      { path: R("impower.worktrees/fix/37-stacked-ff"), head: "c1", branch: "fix/37-stacked-ff", reflog: ["c1\tmerge fix/1-merged-gone: Fast-forward", "m1\tbranch: Created from origin/main"] },
      { path: R("impower.worktrees/fix/38-partial-reflog"), head: "c38", branch: "fix/38-partial-reflog", size: 1 * GB, reflog: ["c38\tmerge origin/main: Fast-forward"] },
      { path: R("impower.worktrees/main-copy"), head: "m3", branch: "main", size: 1 * GB },
      { path: R("impower.worktrees/ci/40-grabbed-alone"), head: "c40", branch: "ci/40-grabbed-alone", size: 2 * GB, grabbed: true, remaining: 1.5 * GB },
      { path: R("impower.worktrees/fix/41-probe-left"), head: "c41", branch: "fix/41-probe-left", prunable: "gitdir file points to non-existent location", missing: true },
      { path: R("impower.worktrees/fix/42-list-fails"), head: "c42", branch: "fix/42-list-fails", size: 1 * GB, listFails: 1 },
      { path: R("impower.worktrees/fix/43-rename-back-fails"), head: "c43", branch: "fix/43-rename-back-fails", size: 1 * GB, renameBackFails: true },
      { path: R("impower.worktrees/fix/44-link-out"), head: "c44", branch: "fix/44-link-out", size: 1 * GB, ignored: ["node_modules/"], links: [["node_modules/pkg", R("elsewhere/pkg")]] },
      { path: R("impower.worktrees/fix/45-link-in"), head: "c45", branch: "fix/45-link-in", size: 1 * GB, ignored: ["node_modules/"], links: [["node_modules/impower-dev", R("impower.worktrees/fix/45-link-in/impower-dev")]] },
      { path: R("impower.worktrees/fix/46-unreadable"), head: "c46", branch: "fix/46-unreadable", size: 1 * GB, unreadable: [["node_modules/locked", "EPERM"]] },
      { path: R("impower.worktrees/fix/47-two-servers"), head: "c47", branch: "fix/47-two-servers", driver: "UP  url=http://localhost:5  pid=1  mode=same-origin  state=s", vscodeDriver: "UP  url=http://localhost:6  pid=1  project=p  log=l" },
      { path: R("impower.worktrees/fix/48-crashed-driver"), head: "c48", branch: "fix/48-crashed-driver", size: 1 * GB, driver: "down (no state file)", vscodeDriver: "file:///x/driver.mjs:33\nError [ERR_MODULE_NOT_FOUND]: Cannot find module" },
      { path: R("impower.worktrees/fix/49-recorded-server"), head: "c49", branch: "fix/49-recorded-server", driver: "down (no state file)", vscodeDriver: "file:///x/driver.mjs:33\nError [ERR_MODULE_NOT_FOUND]: Cannot find module", vscodeState: { url: "http://localhost:9", pid: LIVE_PID } },
      { path: R("impower.worktrees/fix/50-unknown-state"), head: "c50", branch: "fix/50-unknown-state", driver: "down (no state file)", vscodeDriver: "file:///x/driver.mjs:33\nError [ERR_MODULE_NOT_FOUND]: Cannot find module", vscodeState: "{not json" },
      { path: R("impower.worktrees/fix/51-web-old-state"), head: "c51", branch: "fix/51-web-old-state", driver: "file:///x/driver.mjs:33\nError [ERR_MODULE_NOT_FOUND]: Cannot find module", webState: { url: "http://localhost:11", pid: LIVE_PID } },
      { path: R("impower.worktrees/trunk-copy"), head: "m3", branch: "trunk", size: 1 * GB },
    ],
    strays: [R("impower.worktrees/fix/husk-old"), R("impower.worktrees/leftover"), R("impower.worktrees/fix/32-probe-taken.removing"), R("impower.worktrees/fix/41-probe-left.removing")],
    processes: [
      { pid: SELF_PID, name: "node.exe", cmd: `node ${R("impower.worktrees/fix/1-merged-gone")}/.agents/skills/clean-worktrees/clean-worktrees.mjs` },
      { pid: 777, name: "node.exe", cmd: `"node" "${path.join(R("impower.worktrees/fix/16-in-use"), "node_modules", "vite", "bin", "vite.js")}"` },
      { pid: 778, name: "node.exe", cmd: `node ${path.join(R("impower.worktrees/fix/16-in-use-2"), "a.js")}` },
    ],
    branches: new Set(["main"]),
    loose: {},
    gone: [],
    removed: [],
    branchesDeleted: [],
    emptyDirsRemoved: [],
    outsideRemoved: [],
    renames: [],
    fetched: 0,
  };
  w.unlinked = [];
  w.pruneCalls = 0;
  for (const t of w.trees) if (t.branch) w.branches.add(t.branch);
  const branchFails = new Set(w.trees.filter((t) => t.branchFails).map((t) => t.branch));
  w.branchFails = branchFails;
  w.aliases = [];
  w.asked = [];
  w.unresolvable = new Map();
  let identities = 0;
  w.disk = new Map();
  for (const t of w.trees) if (!t.missing) w.disk.set(t.path.toLowerCase(), { size: t.size ?? 0, tree: t });
  for (const s of w.strays) w.disk.set(s.toLowerCase(), { size: 0.2 * GB, tree: null });
  const onDisk = (p) => w.disk.get(path.resolve(p).toLowerCase());
  const tree = (p) => w.trees.find((t) => same(t.path, p));
  const byBranch = (b) => w.trees.find((t) => t.branch === b) ?? w.gone.find((t) => t.branch === b);
  const unregister = (t) => {
    if (w.trees.includes(t)) w.gone.push(...w.trees.splice(w.trees.indexOf(t), 1));
  };
  const ok = (out = "") => ({ status: 0, out, err: "" });
  const fail = (err, status = 1) => ({ status, out: "", err });
  const porcelain = () => {
    if (w.emptyList) return "";
    const stanza = (t) => [`worktree ${t.path.replaceAll("\\", "/")}`, `HEAD ${t.head}`, t.bare ? "bare" : null, t.detached ? "detached" : `branch refs/heads/${t.branch}`, t.locked ? `locked ${t.locked}` : null, t.prunable ? `prunable ${t.prunable}` : null, ""].filter((l) => l != null).join("\n");
    return [stanza({ path: MAIN, head: "m3", branch: "main", bare: w.bare }), ...w.trees.map(stanza)].join("\n");
  };
  const gitStatus = (cwd, withIgnored) => {
    const t = tree(cwd);
    if (!t || t.prunable || t.missing || t.noGit) return fail("fatal: not a git repository (or any of the parent directories): .git", 128);
    if (t.gitDir && !onDisk(t.gitDir)) return fail(`fatal: not a git repository: ${t.gitDir}`, 128);
    if (t.statusFails) return fail(t.statusFails, 128);
    const dirty = [...(t.dirty ?? []), ...(t.dirtyLate && !withIgnored ? [" M late.txt"] : [])];
    return ok([...dirty, ...(withIgnored ? (t.ignored ?? []).map((p) => `!! ${p}`) : [])].join("\n"));
  };
  const RECORDS = path.join(MAIN, ".git", "worktrees");
  const OLD_DRIVER = path.join(".agents", "skills", "resolve-issue", "driver.mjs");
  const VSCODE_DRIVER = path.join(".agents", "skills", "drive-vscode-web", "driver.mjs");
  const WEB_STATE = path.join(".agents", "skills", "drive-web-editor", ".state.json");
  const VSCODE_STATE = path.join(".agents", "skills", "drive-vscode-web", ".state.json");
  const WEB_OLD_STATE = path.join(".agents", "skills", "resolve-issue", ".state.json");
  const stateAt = (p) => {
    for (const t of w.trees) {
      if (t.vscodeState != null && same(path.join(t.path, VSCODE_STATE), p)) return t.vscodeState;
      if (t.webState != null && same(path.join(t.path, WEB_OLD_STATE), p)) return t.webState;
      if (t.driver && /^(UP|DOWN)\b/.test(t.driver) && same(path.join(t.path, t.oldDriver ? WEB_OLD_STATE : WEB_STATE), p)) return {};
      if (t.vscodeDriver && /^(UP|DOWN)\b/.test(t.vscodeDriver) && same(path.join(t.path, VSCODE_STATE), p)) return {};
    }
    return undefined;
  };
  w.deps = {
    cwd: () => w.cwd,
    pid: () => SELF_PID,
    now: () => NOW,
    processes: () => (w.processesFail ? { ok: false, err: "powershell.exe not found" } : { ok: true, list: w.processes }),
    exec(cmd, args, cwd) {
      if (cmd === "git" && args.includes("ls-files")) return { status: 0, out: "", err: "" };
      const a = args.join(" ");
      if (cmd !== "git") {
        const t = tree(cwd);
        w.asked.push(cwd);
        assert.ok(t && args[1] === "status", `unexpected command ${cmd} ${a} in ${cwd}`);
        const out = same(args[0], path.join(t.path, VSCODE_DRIVER)) ? t.vscodeDriver : t.driver;
        assert.ok(out != null, `a driver the tree does not have was run: ${args[0]}`);
        return { status: out.startsWith("UP") ? 0 : 1, out, err: "" };
      }
      let m;
      if (a === "rev-parse --show-toplevel") return ok(same(cwd, MAIN) ? MAIN : tree(cwd)?.path ?? cwd);
      if (a === "worktree list --porcelain") {
        if (w.listFailsOnce) {
          w.listFailsOnce = false;
          return { status: null, out: "", err: "spawn git EAGAIN" };
        }
        return ok(porcelain());
      }
      if (a === "symbolic-ref -q refs/remotes/origin/HEAD") return w.noOriginHead ? fail("") : ok("refs/remotes/origin/trunk");
      if (a === "fetch --prune origin") return w.fetched++, w.fetchFails ? fail(w.fetchFails) : ok();
      if (a === "fetch origin main") return ok();
      if (a === "rev-list --first-parent refs/remotes/origin/main") return ok("m3\nm2\nm1");
      if (/^merge-base --is-ancestor \S+ refs\/remotes\/origin\/main$/.test(a)) return fail("");
      if (a === "status --porcelain --ignored=matching") return gitStatus(cwd, true);
      if (a === "status --porcelain") return gitStatus(cwd, false);
      if (a === "symbolic-ref -q HEAD") {
        const t = tree(cwd);
        if (!t || t.detached) return fail("");
        return ok(`refs/heads/${t.switchedLate ? "feat/other" : t.branch}`);
      }
      if ((m = /^rev-parse --verify -q refs\/remotes\/origin\/(.+)$/.exec(a))) return byBranch(m[1])?.remote ? ok("abcd") : fail("");
      if ((m = /^rev-parse --verify -q refs\/heads\/(.+)$/.exec(a))) return w.branches.has(m[1]) ? ok("abcd") : fail("");
      if ((m = /^rev-list --count refs\/remotes\/origin\/(.+?) \^refs\/remotes\/origin\/main$/.exec(a))) return ok(String(byBranch(m[1])?.remoteAhead ?? 0));
      if ((m = /^rev-list --count refs\/heads\/(.+?) \^refs\/remotes\/origin\/main( \^refs\/remotes\/origin\/(.+))?$/.exec(a))) {
        const t = byBranch(m[1]);
        if (!t && w.loose[m[1]] != null) return ok(String(w.loose[m[1]]));
        if (!t) return fail(`fatal: ambiguous argument 'refs/heads/${m[1]}': unknown revision`, 128);
        if (m[2]) return ok(String(t.unpushed ?? 0));
        if (t.run !== w.fetched) Object.assign(t, { run: w.fetched, counted: 0 });
        t.counted++;
        const late = t.commitsLate && (w.fetched > 2 || (w.fetched === 2 && t.counted > 1));
        return ok(String(late ? 1 : (t.own ?? 0)));
      }
      if ((m = /^reflog show --format=%H%x09%gs refs\/heads\/(.+)$/.exec(a))) {
        const t = byBranch(m[1]);
        return ok((t.reflog ?? [`${t.head}\tcommit: work`, "base\tbranch: Created from origin/main"]).join("\n"));
      }
      if ((m = /^-c core\.longpaths=true worktree remove (.+)$/.exec(a))) {
        const t = tree(m[1]);
        if (!t) return fail(`fatal: '${m[1]}' is not a working tree`, 128);
        if (t.removeThrows) {
          t.removeThrows--;
          throw new Error("git could not be started");
        }
        if (t.refusesLate) return fail(`fatal: '${t.path}' contains modified or untracked files, use --force to delete it`, 128);
        if (t.listFails) {
          t.listFails--;
          w.listFailsOnce = true;
          return fail(`fatal: '${t.path}' contains modified or untracked files, use --force to delete it`, 128);
        }
        if (!under(t.path, ROOT)) w.outsideRemoved.push(t.path);
        unregister(t);
        if (t.missing || t.prunable) return ok();
        if (t.held || t.grabbed) {
          onDisk(t.path).size = t.remaining;
          onDisk(t.path).gutted = true;
          return fail(`error: failed to delete '${t.path}': Permission denied`, 255);
        }
        if (t.blockedFirst) return fail(`error: failed to delete '${t.path}': Filename too long`, 255);
        if (t.leaves) {
          Object.assign(onDisk(t.path), { size: 0, gutted: ["held", "unreadable"].includes(t.leaves) });
          if (t.leaves === "unreadable") t.unreadable = [["node_modules", "EACCES"]];
          return ok();
        }
        w.disk.delete(t.path.toLowerCase());
        w.removed.push(t.branch);
        return ok();
      }
      if (a === "worktree prune") {
        w.pruneCalls++;
        for (const t of w.trees.filter((t) => t.prunable)) unregister(t);
        return ok();
      }
      if ((m = /^branch -D (.+)$/.exec(a))) {
        if (branchFails.has(m[1])) return fail(`error: could not delete '${m[1]}'`);
        const holder = w.trees.find((t) => t.prunable && t.branch === m[1]);
        if (holder) return fail(`error: Cannot delete branch '${m[1]}' checked out at '${holder.path}'`);
        w.branches.delete(m[1]);
        w.branchesDeleted.push(m[1]);
        return ok();
      }
      throw new Error(`unexpected command git ${a} in ${cwd}`);
    },
    exists: (p) => {
      if (same(p, MAIN)) return true;
      if (onDisk(p)) return true;
      return w.trees.some((t) => (t.driver && same(path.join(t.path, t.oldDriver ? OLD_DRIVER : DRIVER), p)) || (t.vscodeDriver && same(path.join(t.path, VSCODE_DRIVER), p))) || stateAt(p) !== undefined;
    },
    readFile: (p) => {
      const t = path.basename(p) === ".git" ? tree(path.dirname(p)) : null;
      if (t && !t.missing && !t.prunable && !t.noGit) return `gitdir: ${t.gitDir ?? path.join(RECORDS, path.basename(t.path))}\n`;
      const recorded = path.basename(p) === "gitdir" && under(p, RECORDS) ? w.trees.find((x) => same(path.join(RECORDS, path.basename(x.path)), path.dirname(p))) : null;
      if (recorded) return `${path.join(recorded.path, ".git")}\n`;
      const s = stateAt(p);
      if (s === undefined) throw Object.assign(new Error(`ENOENT: no such file, open '${p}'`), { code: "ENOENT" });
      return typeof s === "string" ? s : JSON.stringify(s);
    },
    realpath: (p) => {
      const abs = path.resolve(p);
      const code = w.unresolvable.get(abs.toLowerCase());
      if (code) throw Object.assign(new Error(`${code}: realpath '${abs}'`), { code });
      const alias = w.aliases.find(([from]) => same(abs, from) || under(abs, from));
      return alias ? path.join(alias[1], path.relative(alias[0], abs)) : abs;
    },
    dirIdentity: (p) => {
      const d = onDisk(p);
      return d ? (d.identity ??= `directory-${++identities}`) : null;
    },
    listDirs: (p) => [...new Set([...w.disk.keys()].filter((d) => under(d, p)).map((d) => path.relative(path.resolve(p).toLowerCase(), d).split(path.sep)[0]))],
    isEmptyDir: (p) => ![...w.disk.keys()].some((d) => under(d, p)),
    rename: (from, to) => {
      const t = tree(from);
      if (t?.held || onDisk(to) || (from.endsWith(".removing") && (tree(to) ?? onDisk(from))?.renameBackFails)) {
        const err = new Error("EPERM: operation not permitted, rename");
        err.code = "EPERM";
        throw err;
      }
      const d = onDisk(from);
      w.disk.delete(path.resolve(from).toLowerCase());
      w.disk.set(path.resolve(to).toLowerCase(), d);
      w.renames.push([from, to]);
    },
    removeDir: (p) => {
      const d = onDisk(p);
      if (!under(p, ROOT)) w.outsideRemoved.push(p);
      if (d?.gutted) {
        const err = new Error("EPERM: operation not permitted, rmdir");
        err.code = "EPERM";
        throw err;
      }
      if (d?.tree) {
        unregister(d.tree);
        w.removed.push(d.tree.branch);
      }
      w.disk.delete(path.resolve(p).toLowerCase());
    },
    isLink: (p) => w.linkTargets?.has(path.resolve(p).toLowerCase()) === true,
    unlinkLinks: (p) => {
      const t = onDisk(p)?.tree;
      if (t?.leaves === "links held") throw Object.assign(new Error("EPERM: operation not permitted, unlink"), { code: "EPERM" });
      w.unlinked.push(path.resolve(p));
      const count = t?.links?.length ?? 0;
      if (t) t.links = [];
      return count;
    },
    removeEmptyDir: (p) => {
      if (w.trees.some((t) => t.rmdirBusy && same(path.dirname(t.path), p)) || w.busyDirs?.has(path.resolve(p).toLowerCase())) {
        const err = new Error("EBUSY: resource busy or locked, rmdir");
        err.code = "EBUSY";
        throw err;
      }
      w.emptyDirsRemoved.push(path.relative(ROOT, p));
    },
    writtenSince: async (dir, sinceMs, stop) => (Number.isFinite(sinceMs) ? null : liveDeps.writtenSince(dir, sinceMs, stop)),
    scan: async (p) => {
      const t = onDisk(p)?.tree;
      if (t?.sizeThrows) {
        t.sizeThrows--;
        throw new Error("the sizing walk failed");
      }
      const abs = path.resolve(p);
      return {
        bytes: [...w.disk.entries()].filter(([d]) => same(d, p) || under(d, p)).reduce((s, [, d]) => s + d.size, 0),
        repos: w.repos ?? [],
        links: (t?.links ?? []).map(([l, target]) => ({ link: path.join(abs, l), target })),
        unreadable: (t?.unreadable ?? []).map(([u, code]) => `${path.join(abs, u)}: ${code}`),
      };
    },
    measure: (p) => w.deps.scan(p),
    lockApply: async () => ({ release: () => {} }),
    runningApply: () => null,
    freeSpace: () => 26 * GB,
    pidAlive: (pid) => pid === LIVE_PID,
    readLog: () => w.log.join("\n"),
    appendLog: (p, line) => {
      assert.equal(p, path.join(MAIN, ".git", LOG_NAME));
      w.log.push(line);
    },
    log: (...a) => w.lines.push(a.join(" ")),
  };
  w.busyDirs = new Set(w.trees.filter((t) => t.rmdirBusy).map((t) => path.dirname(t.path).toLowerCase()));
  return w;
}

const run = async (mainFn, w, cwd, ...argv) => {
  w.cwd = cwd;
  w.lines = [];
  try {
    return { status: await mainFn(argv, w.deps), out: w.lines.join("\n") };
  } catch (err) {
    return { status: 1, out: `${w.lines.join("\n")}\nERROR: ${err.message}` };
  }
};
const rowFor = (out, key) => {
  const row = out.split(/\r?\n/).find((l) => l.includes(key));
  assert.ok(row, `no row for ${key.trim()} in:\n${out}`);
  return { word: row.split(/\s+/)[0], row };
};
const rowProblem = (out, key, word, ...phrases) => {
  try {
    const d = rowFor(out, key.includes(path.sep) ? `${key}  ` : `  ${key}  `);
    if (d.word !== word) return `${key}: expected ${word}, got ${d.word}: ${d.row}`;
    for (const p of phrases) if (!d.row.includes(p)) return `row for ${key} does not say '${p}':\n${d.row}`;
    return null;
  } catch (err) {
    return err.message;
  }
};
const expectRows = (out, rows) => {
  const problems = rows.map((r) => rowProblem(out, ...r)).filter(Boolean);
  assert.equal(problems.length, 0, problems.join("\n"));
};
const rel = (p) => path.relative(path.dirname(MAIN), p);

async function worldChecks(mainFn, report, wanted = () => true) {
  const w = makeWorld();
  const step = async (name, fn) => {
    if (!wanted(name)) return;
    try {
      await fn();
      report(name, null);
    } catch (err) {
      report(name, err);
    }
  };
  const all = [...w.trees];
  const keptRows = ["fix/3-dirty", "fix/4-unpushed", "fix/5-open", "fix/6-fresh", "fix/7-servers-up", "fix/8-servers-launching", "fix/12-locked", "fix/13-outside", "(detached)", "fix/16-in-use", "fix/17-remote-ahead", "fix/18-unborn", "fix/19-broken", "fix/20-missing", "fix/21-no-reflog", "fix/26-old-driver-up", "fix/27-git-fails", "fix/28-fast-forwarded", "fix/29-stacked-fresh", "fix/34-no-reflog-fresh", "fix/37-stacked-ff", "fix/38-partial-reflog", "fix/41-probe-left", "fix/47-two-servers", "fix/49-recorded-server", "fix/50-unknown-state", "fix/51-web-old-state", "main", rel(R("impower.worktrees/main-copy")), rel(R("impower.worktrees/trunk-copy"))];
  const linkOutRow = `1 link inside it points outside it (${path.join("node_modules", "pkg")} -> ${R("elsewhere/pkg")}); ${LINK_ADVICE}`;
  const unreadableRow = `1 directory or link inside it could not be read (${path.join("node_modules", "locked")}: EPERM), so whether a link inside it points outside it cannot be told; left for a person`;
  const untouched = () => {
    assert.equal(w.fetched, 0, "it fetched before refusing");
    assert.deepEqual(w.removed, [], "it removed worktrees");
    assert.deepEqual(w.branchesDeleted, [], "it deleted branches");
    assert.deepEqual(w.log, [], "it wrote the log before refusing");
  };

  await step("an unknown option is refused", async () => {
    const r = await run(mainFn, w, MAIN, "--all");
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /unknown option --all/);
    untouched();
  });

  await step("--apply without --root is refused before anything is fetched", async () => {
    const r = await run(mainFn, w, MAIN, "--apply");
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: --apply needs --root <path>, the main checkout it is to act on/);
    untouched();
  });

  await step("--apply with a --root that is not the main checkout is refused before anything is fetched", async () => {
    const r = await run(mainFn, w, MAIN, "--apply", "--root", R("elsewhere"));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, new RegExp(`ERROR: --root .*elsewhere is not the main checkout the current directory belongs to, .*impower; nothing was touched`));
    untouched();
  });

  await step("--apply with a relative --root is refused before anything is fetched", async () => {
    for (const rel of [".", "impower", "../impower"]) {
      const r = await run(mainFn, w, MAIN, "--apply", "--root", rel);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /ERROR: --root .* is not an absolute path; --root names the main checkout in full/, `--root ${rel}`);
    }
    untouched();
  });

  await step("a bare first worktree, and an empty worktree list, are refused before anything is fetched", async () => {
    w.bare = true;
    let r = await run(mainFn, w, MAIN, "--apply", "--root", MAIN);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /the first worktree is bare; run from the main checkout/);
    w.bare = false;
    w.emptyList = true;
    r = await run(mainFn, w, MAIN, "--apply", "--root", MAIN);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /git worktree list printed nothing; run from the main checkout/);
    w.emptyList = false;
    untouched();
  });

  await step("run from a worktree it refuses, naming the main checkout, and removes nothing", async () => {
    const r = await run(mainFn, w, all[0].path, "--apply", "--root", MAIN);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /run from the main checkout/);
    untouched();
  });

  await step("--apply without a recorded origin/HEAD is refused before anything is fetched", async () => {
    w.noOriginHead = true;
    const r = await run(mainFn, w, MAIN, "--apply", "--root", MAIN);
    w.noOriginHead = false;
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: origin\/HEAD is not recorded in .*impower, so which branch is the default cannot be told beyond main; `git remote set-head origin --auto` records it; nothing was touched/);
    untouched();
  });

  const noSpace = "error: could not delete references: error writing to .git/packed-refs.new: No space left on device";
  await step("a dry run whose fetch fails classifies against the refs it has and says so", async () => {
    const [fetched, unfetched] = [makeWorld(), Object.assign(makeWorld(), { fetchFails: noSpace })];
    const expected = await run(mainFn, fetched, MAIN);
    const r = await run(mainFn, unfetched, MAIN);
    assert.equal(r.status, 0, r.out);
    const rowsOf = (out) => out.split("\n").filter((l) => /^(remove|keep)\s/.test(l));
    assert.ok(rowsOf(expected.out).length > 0, "the fetched run printed no rows");
    assert.deepEqual(rowsOf(r.out), rowsOf(expected.out));
    assert.equal(r.out.split(noSpace).length, 2, r.out);
    assert.equal(r.out.split("refs as of the last successful fetch").length, 3, "it does not say so both before the rows and after the summary: " + r.out);
    assert.doesNotMatch(expected.out, /last successful fetch/);
    assert.deepEqual([unfetched.removed, unfetched.branchesDeleted, unfetched.renames, unfetched.log], [[], [], [], []]);
  });

  await step("--apply whose fetch fails is refused and removes nothing", async () => {
    const unfetched = Object.assign(makeWorld(), { fetchFails: noSpace });
    const r = await run(mainFn, unfetched, MAIN, "--apply", "--root", MAIN);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes(noSpace) && r.out.includes("nothing was removed") && r.out.includes("--remove <path>"), r.out);
    assert.equal(unfetched.pruneCalls, 0, "it pruned worktree records");
    assert.deepEqual([unfetched.removed, unfetched.branchesDeleted, unfetched.renames, unfetched.log], [[], [], [], []]);
  });

  await step("the dry run classifies every worktree and removes nothing", async () => {
    const r = await run(mainFn, w, MAIN);
    assert.deepEqual(w.removed, [], "the dry run removed worktrees");
    assert.deepEqual(w.branchesDeleted, [], "the dry run deleted branches");
    assert.deepEqual(w.renames, [], "the dry run renamed a directory");
    assert.deepEqual(w.log, [], "the dry run wrote the log");
    assert.equal(w.trees.length, all.length, "the dry run removed a directory");
    assert.equal(r.status, 0, r.out);
    assert.equal(w.fetched, 1, "it did not fetch with --prune first");
    expectRows(r.out, [
      ["main", "keep", "the main checkout"],
      ["fix/1-merged-gone", "remove", "1.1 GB", "merged into origin/main; no origin/fix/1-merged-gone; takes 2 ignored paths with it (node_modules/, .env.local)"],
      ["fix/2-merged-kept-remote", "remove", "origin/fix/2-merged-kept-remote still exists"],
      ["fix/9-held", "remove", "merged into origin/main"],
      ["docs/10-merged-gone", "remove", "merged into origin/main"],
      ["fix/14-grabbed", "remove", "2.0 GB", "merged into origin/main"],
      ["fix/15-branch-fails", "remove", "merged into origin/main"],
      ["fix/21-no-reflog", "keep", "its reflog records neither a commit nor its creation, so whether a commit was made on it cannot be told, and its tip is off origin/main's first-parent line (no origin/fix/21-no-reflog); left for a person, and `git worktree remove` plus `git branch -D` by hand once its commits are checked"],
      ["fix/22-commits-late", "remove", "merged into origin/main"],
      ["perf/23-rmdir-busy", "remove", "merged into origin/main"],
      ["fix/24-size-throws", "remove", "could not be sized (the sizing walk failed); merged into origin/main"],
      ["fix/25-dirty-late", "remove", "merged into origin/main"],
      ["fix/26-old-driver-up", "keep", "dev servers up at http://localhost:3 (pid 1)"],
      ["fix/27-git-fails", "keep", `git could not judge it (git status --porcelain --ignored=matching failed in ${R("impower.worktrees/fix/27-git-fails")}: fatal: index file corrupt); left for a person`],
      ["fix/28-fast-forwarded", "keep", "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (no origin/fix/28-fast-forwarded); a fresh worktree a session may be working in"],
      ["fix/29-stacked-fresh", "keep", "no commit was made on the branch: its reflog holds its creation and no commit since (no origin/fix/29-stacked-fresh); a fresh worktree a session may be working in"],
      ["fix/30-ff-merged", "remove", "merged into origin/main; no origin/fix/30-ff-merged"],
      ["fix/31-blocked-first", "remove", "merged into origin/main"],
      ["fix/32-probe-taken", "remove", "merged into origin/main"],
      ["fix/33-switched-late", "remove", "merged into origin/main"],
      ["fix/34-no-reflog-fresh", "keep", "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none"],
      ["fix/35-refuses-late", "remove", "merged into origin/main"],
      ["fix/36-remove-throws", "remove", "merged into origin/main"],
      ["fix/37-stacked-ff", "keep", "no commit was made on the branch: its reflog holds its creation and no commit since (no origin/fix/37-stacked-ff); a fresh worktree a session may be working in"],
      ["fix/38-partial-reflog", "keep", "its reflog records neither a commit nor its creation, so whether a commit was made on it cannot be told, and its tip is off origin/main's first-parent line (no origin/fix/38-partial-reflog); left for a person"],
      [rel(R("impower.worktrees/main-copy")), "keep", "  main  ", "the default branch main, which is never removed wherever it is checked out"],
      ["ci/40-grabbed-alone", "remove", "2.0 GB", "merged into origin/main"],
      ["fix/41-probe-left", "keep", `its directory is gone and ${R("impower.worktrees/fix/41-probe-left")}.removing is beside it, which is what an interrupted run's probe leaves; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record the renamed tree points at`],
      ["fix/42-list-fails", "remove", "merged into origin/main"],
      ["fix/43-rename-back-fails", "remove", "merged into origin/main"],
      ["fix/44-link-out", "keep", "1.0 GB", linkOutRow],
      ["fix/45-link-in", "remove", "1.0 GB", "merged into origin/main; no origin/fix/45-link-in; takes 1 ignored path with it (node_modules/)"],
      ["fix/46-unreadable", "keep", "1.0 GB", unreadableRow],
      ["fix/47-two-servers", "keep", "dev servers up at http://localhost:5 (pid 1) through drive-web-editor", "dev servers up at http://localhost:6 (pid 1) through drive-vscode-web"],
      ["fix/48-crashed-driver", "remove", "merged into origin/main"],
      ["fix/49-recorded-server", "keep", `its driver through drive-vscode-web could not report its servers (Error [ERR_MODULE_NOT_FOUND]: Cannot find module), and its state file records pid ${LIVE_PID} alive at http://localhost:9; the worktree's driver \`down\` settles it once the driver runs, or stop the pid by hand`],
      ["fix/50-unknown-state", "keep", "its driver through drive-vscode-web could not report its servers (Error [ERR_MODULE_NOT_FOUND]: Cannot find module; its state file could not be read ("],
      ["fix/51-web-old-state", "keep", `its driver through drive-web-editor could not report its servers (Error [ERR_MODULE_NOT_FOUND]: Cannot find module), and its state file records pid ${LIVE_PID} alive at http://localhost:11; the worktree's driver \`down\` settles it once the driver runs, or stop the pid by hand`],
      [rel(R("impower.worktrees/trunk-copy")), "keep", "  trunk  ", "the default branch trunk, which is never removed wherever it is checked out"],
      ["fix/3-dirty", "keep", "uncommitted changes (1 file)"],
      ["fix/4-unpushed", "keep", "1 commit not on origin/main, and no origin/fix/4-unpushed holds them"],
      ["fix/5-open", "keep", "1 commit not on origin/main (all on origin/fix/5-open; a pull request may be open)"],
      ["fix/6-fresh", "keep", "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (no origin/fix/6-fresh); a fresh worktree a session may be working in"],
      ["fix/7-servers-up", "keep", "dev servers up at http://localhost:1 (pid 1)"],
      ["fix/8-servers-launching", "keep", `dev servers launching (pid ${LIVE_PID} alive`],
      ["(detached)", "keep", "detached head"],
      ["fix/12-locked", "keep", "locked (in use)"],
      ["fix/13-outside", "keep", `outside ${ROOT} and its path does not end with a ticket branch`],
      ["fix/16-in-use", "keep", "its path is on the command line of pid 777 (node.exe)"],
      ["fix/17-remote-ahead", "keep", "origin/fix/17-remote-ahead has 2 commits not on origin/main and this branch is behind it; a pull request may be open"],
      ["fix/18-unborn", "keep", "unborn branch with no commits; left for a person"],
      ["fix/19-broken", "keep", "512.0 MB", "git no longer sees it as a worktree (gitdir file points to non-existent location) but the directory is still there, so whether it has uncommitted changes cannot be told; check it by hand, then delete it by hand"],
      ["fix/20-missing", "keep", "its directory is gone; `git worktree prune` drops the record"],
      [rel(R("impower.worktrees/fix/husk-old")), "keep", "(not a worktree)", "204.8 MB", "not a registered worktree, which is what an interrupted removal or add leaves behind; check it, then `--apply --root <main> --remove <path>` deletes it"],
      [rel(R("impower.worktrees/leftover")), "keep", "(not a worktree)"],
      [rel(R("impower.worktrees/fix/32-probe-taken.removing")), "keep", "(not a worktree)", `not a registered worktree, named like the probe of ${rel(R("impower.worktrees/fix/32-probe-taken"))}, which is registered and present; check it before deleting it by hand`],
      [rel(R("impower.worktrees/fix/41-probe-left.removing")), "keep", "(not a worktree)", `the worktree ${rel(R("impower.worktrees/fix/41-probe-left"))}, renamed by an interrupted run's probe and not renamed back; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record it points at`],
    ]);
    assert.ok(!r.out.includes("fix/16-in-use-2"), "a process of a directory whose name extends another's was claimed");
    assert.ok(!rowFor(r.out, "  fix/44-link-out  ").row.includes("merged into origin/main"), "the row for a tree kept for its link still reads as merged");
    assert.match(r.out, /52 worktrees besides the main checkout: 21 to remove \(23\.0 GB\), 31 kept; 4 directories under the worktrees root are not worktrees \(819\.2 MB\)\./);
    assert.match(r.out, new RegExp(`Dry run; nothing was removed\\. Run again with --apply --root .*impower to remove the 21\\.`));
  });

  await step("--apply removes the merged clean ones, keeps a held or changed tree untouched, and reports a gutted tree and a failed branch deletion with what is left", async () => {
    const r = await run(mainFn, w, MAIN, "--apply", "--root", MAIN);
    assert.deepEqual(w.outsideRemoved, [], "the script removed a path outside the root");
    expectRows(r.out, [
      ["fix/1-merged-gone", "removed"],
      ["fix/2-merged-kept-remote", "removed"],
      ["docs/10-merged-gone", "removed", `removed the empty docs${path.sep}`],
      ["perf/23-rmdir-busy", "removed", `the empty perf${path.sep} could not be removed (EBUSY)`],
      ["fix/30-ff-merged", "removed"],
      ["fix/31-blocked-first", "failed", `git worktree remove stopped part-way (error: failed to delete '${R("impower.worktrees/fix/31-blocked-first")}': Filename too long) and dropped its record, so ${R("impower.worktrees/fix/31-blocked-first")} is no longer a worktree; 1.0 GB remain there and nothing more was removed; ${FINISH_BY_NAME}, then \`git branch -D fix/31-blocked-first\`; the branch stays until then`],
      ["fix/9-held", "kept", "the directory could not be renamed (EPERM), which on Windows happens while a process has a file open or its current directory inside it; no process names the path, so find what has a file open in it (an editor, an indexer, a shell) and run again"],
      ["fix/22-commits-late", "kept", "changed since it was classified: 1 commit not on origin/main; the tree is untouched"],
      ["fix/24-size-throws", "kept", "could not be sized (the sizing walk failed); the tree is untouched"],
      ["fix/25-dirty-late", "kept", "changed since it was classified: uncommitted changes (1 file); the tree is untouched"],
      ["fix/32-probe-taken", "kept", `${R("impower.worktrees/fix/32-probe-taken.removing")} already exists, which is what an interrupted run leaves beside a worktree; check it and rename it back or delete it by hand, then run again`],
      ["fix/33-switched-late", "kept", "changed since it was classified: now on feat/other; the tree is untouched"],
      ["fix/35-refuses-late", "kept", `git worktree remove refused (fatal: '${R("impower.worktrees/fix/35-refuses-late")}' contains modified or untracked files, use --force to delete it) and kept its record; nothing more was touched`],
      ["fix/14-grabbed", "failed", `git worktree remove stopped part-way (error: failed to delete '${R("impower.worktrees/fix/14-grabbed")}': Permission denied) and dropped its record, so ${R("impower.worktrees/fix/14-grabbed")} is no longer a worktree; 1.5 GB remain there and nothing more was removed; ${FINISH_BY_NAME}, then \`git branch -D fix/14-grabbed\`; the branch stays until then`],
      ["fix/15-branch-fails", "failed", "the directory is gone; git branch -D fix/15-branch-fails failed (error: could not delete 'fix/15-branch-fails'), so delete the branch by hand"],
      ["fix/36-remove-throws", "failed", "git could not be started; the directory is still there"],
      ["ci/40-grabbed-alone", "failed", "1.5 GB remain there"],
      ["fix/42-list-fails", "failed", `git worktree remove failed (fatal: '${R("impower.worktrees/fix/42-list-fails")}' contains modified or untracked files, use --force to delete it) and whether git still holds its record could not be read (git worktree list failed: spawn git EAGAIN); nothing more was touched; check the directory and \`git worktree list\` by hand; the branch stays until then`],
      ["fix/43-rename-back-fails", "failed", `the directory was renamed to ${R("impower.worktrees/fix/43-rename-back-fails")}.removing to test whether a process holds it and could not be renamed back (EPERM); rename it back by hand`],
      ["fix/44-link-out", "kept", linkOutRow],
      ["fix/45-link-in", "removed"],
      ["fix/46-unreadable", "kept", unreadableRow],
      ["fix/48-crashed-driver", "removed"],
      ...keptRows.map((b) => [b, "kept"]),
      [rel(R("impower.worktrees/fix/husk-old")), "kept", "(not a worktree)"],
    ]);
    assert.equal(r.status, 1, `exit code ${r.status} though a removal failed:\n${r.out}`);
    assert.match(r.out, /Removed 7 worktrees and their branches, freeing 9\.0 GB; 38 worktrees kept; 7 failed \(see the rows above for what is left\); 4 directories under the worktrees root are not worktrees \(819\.2 MB\)\. Free space now 26\.0 GB\./);
    assert.deepEqual(w.removed.sort(), ["docs/10-merged-gone", "fix/1-merged-gone", "fix/15-branch-fails", "fix/2-merged-kept-remote", "fix/30-ff-merged", "fix/45-link-in", "fix/48-crashed-driver", "perf/23-rmdir-busy"]);
    assert.deepEqual(w.branchesDeleted.sort(), ["docs/10-merged-gone", "fix/1-merged-gone", "fix/2-merged-kept-remote", "fix/30-ff-merged", "fix/45-link-in", "fix/48-crashed-driver", "perf/23-rmdir-busy"]);
    for (const b of ["ci/40-grabbed-alone", "fix/14-grabbed", "fix/15-branch-fails", "fix/31-blocked-first", "fix/21-no-reflog", "fix/22-commits-late", "fix/25-dirty-late", "fix/32-probe-taken", "fix/33-switched-late", "fix/35-refuses-late", "fix/36-remove-throws", "fix/37-stacked-ff", "fix/38-partial-reflog", "fix/42-list-fails", "fix/43-rename-back-fails", "fix/44-link-out", "fix/46-unreadable", "fix/9-held", "main", "trunk"]) assert.ok(w.branches.has(b), `the branch ${b} was deleted`);
    for (const b of ["fix/21-no-reflog", "fix/25-dirty-late", "fix/32-probe-taken", "fix/33-switched-late", "fix/35-refuses-late", "fix/36-remove-throws", "fix/37-stacked-ff", "fix/38-partial-reflog", "fix/42-list-fails", "fix/44-link-out", "fix/46-unreadable", "fix/9-held", "main-copy", "trunk-copy"]) assert.ok(w.trees.some((t) => same(t.path, R("impower.worktrees", b))) && w.disk.has(R("impower.worktrees", b).toLowerCase()), `the tree ${b} was removed or lost its record`);
    assert.ok(w.disk.get(R("impower.worktrees/fix/14-grabbed").toLowerCase())?.gutted, "the gutted tree's husk is gone");
    assert.equal(w.disk.get(R("impower.worktrees/fix/31-blocked-first").toLowerCase())?.size, 1 * GB, "more was deleted after git stopped part-way");
    assert.ok(w.disk.has(`${R("impower.worktrees/fix/43-rename-back-fails")}.removing`.toLowerCase()), "the probe that could not be renamed back is gone");
    assert.deepEqual(w.emptyDirsRemoved, ["docs"]);
    const probed = ["fix/1-merged-gone", "fix/2-merged-kept-remote", "docs/10-merged-gone", "fix/14-grabbed", "fix/15-branch-fails", "perf/23-rmdir-busy", "fix/30-ff-merged", "fix/31-blocked-first", "fix/35-refuses-late", "fix/36-remove-throws", "ci/40-grabbed-alone", "fix/42-list-fails", "fix/43-rename-back-fails", "fix/45-link-in", "fix/48-crashed-driver"].map((b) => R("impower.worktrees", b));
    assert.deepEqual(w.renames.filter(([f]) => !f.endsWith(".removing")).map(([f]) => f), probed, "every removal probed the directory by rename");
    assert.deepEqual(w.renames.filter(([f]) => f.endsWith(".removing")).map(([, t]) => t), probed.filter((p) => !p.endsWith("43-rename-back-fails")), "every probe but the refused one renamed the directory back");
    const logged = readLogRows(w.log.join("\n"));
    assert.equal(logged[0].run, `--apply --root ${MAIN}`, "the log does not start with the run");
    const grabbed = logged.find((row) => row.branch === "fix/14-grabbed" && row.decision !== "removing");
    assert.ok(grabbed && grabbed.decision === "failed" && grabbed.at === NOW && grabbed.why.includes("stopped part-way"), `the failed row is not in the log:\n${w.log.join("\n")}`);
    for (const p of probed) {
      const i = logged.findIndex((row) => row.decision === "removing" && same(row.path, p));
      assert.ok(i >= 0, `no removing row for ${path.relative(ROOT, p)} in the log:\n${w.log.join("\n")}`);
      const outcome = logged.findIndex((row, j) => j > i && row.decision && row.decision !== "removing" && same(row.path, p));
      assert.ok(outcome > i, `no outcome row after the removing row for ${path.relative(ROOT, p)}`);
    }
    assert.equal(logged.filter((row) => row.decision === "removing").length, 17, "the removing rows are not one per removal that started");
    for (const b of ["fix/22-commits-late", "fix/25-dirty-late", "fix/33-switched-late"]) assert.ok(!logged.some((row) => row.decision === "removing" && row.branch === b), `${b} was recorded as removing, though it had changed`);
    assert.ok(!logged.some((row) => row.decision === "removing" && same(row.path, R("impower.worktrees/fix/44-link-out"))), "a tree kept for its link was recorded as removing");
    assert.equal(logged.filter((row) => row.decision && row.decision !== "removing").length, rows(r.out) - 4, "the log does not hold every worktree row, or holds a stray one");
    assert.ok(!logged.some((row) => row.path && same(row.path, R("impower.worktrees/fix/husk-old"))), "a stray directory was recorded as a decision");
    assert.match(logged.at(-1).summary, /^Removed 7 worktrees/);
  });

  await step("a second --apply lists the gutted tree's husk and the type directory holding another with the branches they stranded, lists the branch a failed deletion left with no directory, keeps the held tree again, and removes what it can now", async () => {
    const r = await run(mainFn, w, MAIN, "--apply", "--root", MAIN);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      [rel(R("impower.worktrees/fix/14-grabbed")), "kept", "(not a worktree)", "1.5 GB", `not a registered worktree; the --apply run at ${NOW} failed to remove it (git worktree remove stopped part-way (error: failed to delete '${R("impower.worktrees/fix/14-grabbed")}': Permission denied) and dropped its record`, "; its branch fix/14-grabbed is still local"],
      [rel(R("impower.worktrees/ci")), "kept", "(not a worktree)", "1.5 GB", `not a registered worktree; it holds ${rel(R("impower.worktrees/ci/40-grabbed-alone"))}, which the --apply run at ${NOW} failed to remove (git worktree remove stopped part-way (error: failed to delete '${R("impower.worktrees/ci/40-grabbed-alone")}': Permission denied) and dropped its record`, "; its branch ci/40-grabbed-alone is still local"],
      [rel(R("impower.worktrees/fix/15-branch-fails")), "kept", "  fix/15-branch-fails  ", `its branch fix/15-branch-fails is still local and no worktree holds it: the --apply run at ${NOW} failed to remove it (the directory is gone; git branch -D fix/15-branch-fails failed (error: could not delete 'fix/15-branch-fails'), so delete the branch by hand; merged into origin/main; no origin/fix/15-branch-fails); every commit on it is on origin/main, so \`git branch -D fix/15-branch-fails\` finishes that removal`],
      ["fix/43-rename-back-fails", "kept", `its directory is gone and ${R("impower.worktrees/fix/43-rename-back-fails")}.removing is beside it, which is what an interrupted run's probe leaves; rename it back by hand`],
      [rel(R("impower.worktrees/fix/43-rename-back-fails.removing")), "kept", "(not a worktree)", "1.0 GB", `the worktree ${rel(R("impower.worktrees/fix/43-rename-back-fails"))}, renamed by an interrupted run's probe and not renamed back; rename it back by hand`],
      ["fix/44-link-out", "kept", linkOutRow],
      ["fix/46-unreadable", "kept", unreadableRow],
      ["fix/9-held", "kept", "the directory could not be renamed (EPERM)"],
      ["fix/22-commits-late", "kept", "1 commit not on origin/main, and no origin/fix/22-commits-late holds them"],
      ["fix/25-dirty-late", "kept", "changed since it was classified: uncommitted changes (1 file)"],
      ["fix/24-size-throws", "removed"],
      ["fix/36-remove-throws", "removed"],
      ["fix/42-list-fails", "removed"],
    ]);
    assert.ok(!rowFor(r.out, `${rel(R("impower.worktrees/fix/15-branch-fails"))}  `).row.includes("(not a worktree)"), "the stranded branch row reads as a directory");
    assert.equal(r.out.split(/\r?\n/).filter((l) => l.includes("  fix/43-rename-back-fails  ")).length, 1, "the branch of the probe that could not be renamed back was listed as stranded too");
    assert.match(r.out, /Removed 3 worktrees and their branches, freeing 3\.0 GB; 38 worktrees kept; 8 directories under the worktrees root are not worktrees \(5\.8 GB\); 1 branch whose worktree is gone is still local \(fix\/15-branch-fails\)\./);
    assert.ok(w.branches.has("fix/15-branch-fails"), "the stranded branch was deleted by the listing");
  });

  await step("when the processes cannot be listed every worktree is kept and the summary says so, and a third run still names the branches the log holds", async () => {
    w.processesFail = true;
    const r = await run(mainFn, w, MAIN);
    w.processesFail = false;
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["fix/9-held", "keep", "the processes on this machine could not be listed, so whether one is using it is unknown"],
      [rel(R("impower.worktrees/fix/14-grabbed")), "keep", "(not a worktree)", "; its branch fix/14-grabbed is still local"],
      [rel(R("impower.worktrees/ci")), "keep", "(not a worktree)", "; its branch ci/40-grabbed-alone is still local"],
      [rel(R("impower.worktrees/fix/15-branch-fails")), "keep", "  fix/15-branch-fails  ", "its branch fix/15-branch-fails is still local and no worktree holds it"],
    ]);
    assert.match(r.out, /0 to remove \(0 B\), 38 kept; 8 directories under the worktrees root are not worktrees \(5\.8 GB\); 1 branch whose worktree is gone is still local \(fix\/15-branch-fails\); the processes on this machine could not be listed \(powershell\.exe not found\), which kept every worktree\./);
  });

  await step("a stranded branch's commits are read again before -D is advised, a branch a registered worktree holds is not listed as stranded, and a branch stranded at a path a later worktree reused is still listed", async () => {
    for (const b of ["task/8-loose", "old/stranded", "task/11-uncounted"]) w.branches.add(b);
    w.loose = { "task/8-loose": 1, "old/stranded": 0 };
    const seed = (obj) => w.log.push(JSON.stringify({ at: "t9", ...obj }));
    seed({ decision: "failed", path: R("impower.worktrees/task/8-loose"), branch: "task/8-loose", why: "merged into origin/main; no origin/task/8-loose" });
    seed({ decision: "removing", path: R("impower.worktrees/fix/3-dirty"), branch: "old/stranded", why: "merged into origin/main; no origin/old/stranded" });
    seed({ decision: "kept", path: R("impower.worktrees/fix/3-dirty"), branch: "fix/3-dirty", why: "uncommitted changes (1 file)" });
    seed({ decision: "failed", path: R("impower.worktrees/task/9-live-old"), branch: "fix/3-dirty", why: "merged into origin/main; no origin/fix/3-dirty" });
    seed({ decision: "removing", path: R("impower.worktrees/task/11-uncounted"), branch: "task/11-uncounted", why: "merged into origin/main; no origin/task/11-uncounted" });
    const r = await run(mainFn, w, MAIN);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["task/8-loose", "keep", "its branch task/8-loose is still local and no worktree holds it: the --apply run at t9 failed to remove it (merged into origin/main; no origin/task/8-loose); it holds 1 commit not on origin/main; left for a person"],
      ["old/stranded", "keep", "its branch old/stranded is still local and no worktree holds it: the --apply run at t9 was removing it when that run stopped (merged into origin/main; no origin/old/stranded); every commit on it is on origin/main, so `git branch -D old/stranded` finishes that removal"],
      ["task/11-uncounted", "keep", "its branch task/11-uncounted is still local and no worktree holds it: the --apply run at t9 was removing it when that run stopped (merged into origin/main; no origin/task/11-uncounted); whether its commits are on origin/main could not be read (fatal: ambiguous argument 'refs/heads/task/11-uncounted': unknown revision); left for a person"],
      ["fix/15-branch-fails", "keep", "every commit on it is on origin/main, so `git branch -D fix/15-branch-fails` finishes that removal"],
    ]);
    for (const b of ["task/8-loose", "task/11-uncounted"]) assert.ok(!rowFor(r.out, `  ${b}  `).row.includes("branch -D"), `${b}, whose commits are not known to be on origin/main, is advised -D`);
    assert.equal(r.out.split(/\r?\n/).filter((l) => l.includes("  fix/3-dirty  ")).length, 1, "a branch a registered worktree holds, fix/3-dirty, was listed as stranded too");
    assert.ok(!r.out.includes("9-live-old"), "the old path of a branch a registered worktree holds was listed");
    assert.match(r.out, /4 branches whose worktree is gone are still local \(fix\/15-branch-fails, task\/8-loose, old\/stranded, task\/11-uncounted\)/);
  });

  await step("a dry run without a recorded origin/HEAD says so and goes on", async () => {
    w.noOriginHead = true;
    const r = await run(mainFn, w, MAIN);
    w.noOriginHead = false;
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^origin\/HEAD is not recorded in .*impower, so main alone counts as the default branch; `git remote set-head origin --auto` records it$/m);
    expectRows(r.out, [
      [rel(R("impower.worktrees/main-copy")), "keep", "  main  ", "the default branch main"],
      ["fix/3-dirty", "keep", "uncommitted changes (1 file)"],
    ]);
  });

  const probeStrays = [R("impower.worktrees/fix/32-probe-taken.removing"), R("impower.worktrees/fix/41-probe-left.removing")];
  await step("dead records are left alone while an interrupted probe's leftover sits beside one", async () => {
    const pw = makeWorld();
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    assert.equal(pw.pruneCalls, 0, "git worktree prune ran with a probe's leftover beside a dead record");
    assert.match(r.out, /dead worktree records were not pruned: .*41-probe-left\.removing is beside a dead record/);
  });
  await step("--apply prunes dead records first, so they cannot block a branch deletion, and records it", async () => {
    const pw = makeWorld();
    const broken = pw.trees.find((t) => t.branch === "fix/19-broken");
    broken.missing = true;
    pw.disk.delete(broken.path.toLowerCase());
    for (const s of probeStrays) pw.disk.delete(s.toLowerCase());
    pw.trees.splice(pw.trees.findIndex((t) => t.branch === "fix/41-probe-left"), 1);
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    assert.equal(pw.pruneCalls, 1, r.out);
    assert.match(r.out, /^pruned 2 dead worktree records: .*19-broken, .*20-missing$/m);
    assert.ok(!r.out.split(/\r?\n/).some((l) => l.includes("  fix/20-missing  ") && l.startsWith("keep")), "a pruned record still shows as a keep row that says to run git worktree prune");
    assert.ok(pw.log.some((l) => JSON.parse(l).pruned?.length === 2), "the prune was not recorded in the log");
  });
  await step("a dry run prunes nothing", async () => {
    const pw = makeWorld();
    for (const s of probeStrays) pw.disk.delete(s.toLowerCase());
    await run(mainFn, pw, MAIN);
    assert.equal(pw.pruneCalls, 0, "a dry run pruned");
  });

  const treeOf = (pw, branch) => pw.trees.find((t) => t.branch === branch);
  const OTHER = R("other-disk", "trees");
  const addTree = (pw, over) => {
    const t = { head: `c-${over.branch ?? "detached"}`, size: 1 * GB, ...over };
    pw.trees.push(t);
    if (t.branch) pw.branches.add(t.branch);
    pw.disk.set(t.path.toLowerCase(), { size: t.size, tree: t });
    return t;
  };
  const refusedRemove = async (label, pick, phrase) => {
    const pw = makeWorld();
    const target = pick(pw);
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", target);
    assert.equal(r.status, 1, `${label}: ${r.out}`);
    assert.match(r.out, phrase, label);
    assert.deepEqual(pw.removed, [], `${label}: it removed a worktree`);
    assert.deepEqual(pw.unlinked, [], `${label}: it unlinked links`);
    assert.deepEqual(pw.branchesDeleted, [], `${label}: it deleted a branch`);
    assert.deepEqual(pw.log, [], `${label}: it recorded a removal it did not make`);
    assert.equal(pw.fetched, 0, `${label}: it ran the whole cleanup`);
  };
  await step("--remove removes an unmerged worktree, unlinking its links first, and keeps its branch", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/5-open");
    const inside = path.join(t.path, "impower-dev");
    t.size = 0.6 * GB;
    t.links = [["node_modules/impower-dev", inside], ["node_modules/other", inside]];
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^removed\s+impower\.worktrees.fix.5-open\s+.*worktree removed by name; 2 links unlinked first, targets untouched$/m);
    assert.match(r.out, /^kept\s+fix\/5-open\s+1 commit not on origin\/main \(all on origin\/fix\/5-open; a pull request may be open\)/m);
    assert.deepEqual(pw.unlinked, [path.resolve(t.path)]);
    assert.deepEqual(pw.removed, ["fix/5-open"]);
    assert.deepEqual(pw.branchesDeleted, [], "the branch was deleted");
    assert.ok(pw.branches.has("fix/5-open"));
    assert.equal(pw.fetched, 0, "a single removal fetched or ran the whole cleanup");
    const logged = pw.log.map((l) => JSON.parse(l)).filter((l) => l.path);
    assert.deepEqual(logged.map((l) => l.decision), ["removing", "removed"]);
    assert.ok(logged.every((l) => same(l.path, t.path) && l.branch === undefined), "a removal by name is recorded under its path only");
    assert.deepEqual(pw.log.map((l) => JSON.parse(l)).filter((l) => l.branch).map((l) => [l.decision, l.branch]), [["kept", "fix/5-open"]]);
  });
  await step("--remove removes a directory git no longer sees as a worktree", async () => {
    const pw = makeWorld();
    const p = R("impower.worktrees/leftover");
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", p);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^removed\s+impower\.worktrees.leftover\s+.*not a registered worktree/m);
    assert.ok(!pw.disk.has(p.toLowerCase()), "the directory is still there");
    assert.deepEqual(pw.removed, []);
  });
  await step("--remove refuses a worktree git can no longer read, since git status cannot say whether it holds uncommitted work", () => refusedRemove("broken", (pw) => treeOf(pw, "fix/19-broken").path, /fix.19-broken is a worktree git can no longer read \(gitdir file points to non-existent location\), so whether it has uncommitted changes cannot be told/));
  await step("--remove refuses an unregistered directory holding its own .git", () => refusedRemove("own .git", (pw) => {
    const p = R("impower.worktrees/leftover");
    pw.disk.set(path.join(p, ".git").toLowerCase(), { size: 0, tree: null });
    return p;
  }, /leftover holds a \.git but is not a registered worktree/));
  await step("--remove refuses a link that leads outside the tree, naming it, and unlinks nothing", () => refusedRemove("link out", (pw) => treeOf(pw, "fix/44-link-out").path, /link inside it points outside it \(.*pkg -> .*elsewhere.*pkg\)/));
  await step("--remove refuses a directory it cannot read", () => refusedRemove("unreadable", (pw) => treeOf(pw, "fix/46-unreadable").path, /could not be read/));
  await step("--remove refuses a tree with uncommitted changes", () => refusedRemove("dirty", (pw) => treeOf(pw, "fix/3-dirty").path, /has uncommitted changes \(1 file\)/));
  await step("--remove refuses a tree a process is using", () => refusedRemove("in use", (pw) => treeOf(pw, "fix/16-in-use").path, /is in use: its path is on the command line of pid 777/));
  await step("--remove refuses a tree whose dev servers are up", () => refusedRemove("servers", (pw) => treeOf(pw, "fix/7-servers-up").path, /is in use: its drive-web-editor reports dev servers up at http:\/\/localhost:1/));
  await step("--remove refuses when the processes cannot be listed", () => refusedRemove("unlisted", (pw) => ((pw.processesFail = true), treeOf(pw, "fix/16-in-use").path), /the processes on this machine could not be listed/));
  await step("--remove refuses a locked worktree", () => refusedRemove("locked", (pw) => treeOf(pw, "fix/12-locked").path, /is locked \(in use\)/));
  await step("--remove refuses the default branch's worktree", () => refusedRemove("default", () => R("impower.worktrees/main-copy"), /holds the default branch main/));
  await step("--remove refuses the main checkout", () => refusedRemove("main", () => MAIN, /that is the main checkout; nothing was touched/));
  await step("--remove refuses a directory outside the worktrees root that neither git nor the log knows as a worktree", async () => {
    const at = R("elsewhere/notes");
    const put = (pw) => (pw.disk.set(at.toLowerCase(), { size: 1, tree: null }), at);
    const phrase = /is not under .*impower\.worktrees, and neither git nor this tool's log knows it as a worktree of this repository; nothing was touched/;
    await refusedRemove("unknown", put, phrase);
    for (const row of [{ decision: "failed" }, { decision: "removing" }, { decision: "kept", worktree: true }, { decision: "removed", worktree: true }, { decision: "failed", worktree: true, dir: "an earlier directory" }, { decision: "failed", worktree: true, dir: undefined }]) {
      const pw = makeWorld();
      put(pw);
      pw.log.push(JSON.stringify({ at: "t9", path: at, why: "seeded", dir: pw.deps.dirIdentity(at), ...row }));
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
      assert.equal(r.status, 1, `${JSON.stringify(row)}: ${r.out}`);
      assert.match(r.out, phrase);
      assert.ok(pw.disk.has(at.toLowerCase()), "the directory was removed");
      assert.equal(pw.log.length, 1);
    }
  });
  await step("--remove removes any worktree git lists outside the worktrees root with its merged branch, and leaves the folder", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/13-outside");
    t.links = [["node_modules/x", path.join(t.path, "x")]];
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^removed\s+elsewhere.fix-13-outside\s+.*worktree removed by name; 1 link unlinked first, targets untouched$/m);
    assert.match(r.out, /^removed\s+fix\/13-outside\s+every commit on it is on origin\/main/m);
    assert.deepEqual(pw.removed, ["fix/13-outside"]);
    assert.deepEqual(pw.branchesDeleted, ["fix/13-outside"]);
    assert.deepEqual(pw.emptyDirsRemoved, []);
    assert.deepEqual(pw.log.map((l) => JSON.parse(l)).filter((l) => l.path).map((l) => [l.decision, l.worktree]), [["removing", true], ["removed", true]]);
  });
  await step("--remove refuses a worktree inside the main checkout or a job folder, which others clean up", async () => {
    for (const [label, at, phrase] of [
      ["app", "impower/.claude/worktrees/fix/80-app", /is inside the main checkout/],
      ["review job", "impower.review-jobs/pr-1/fix/80-app", /is inside .*impower\.review-jobs/],
      ["filer job", "impower.filer-jobs/a/fix/80-app", /is inside .*impower\.filer-jobs/],
    ]) await refusedRemove(label, (pw) => addTree(pw, { path: R(at), branch: "fix/80-app" }).path, phrase);
  });
  await step("--remove keeps every guard outside the worktrees root", async () => {
    const other = (over) => (pw) => addTree(pw, { path: path.join(OTHER, "fix", "81-guarded"), branch: "fix/81-guarded", ...over }).path;
    await refusedRemove("dirty", other({ dirty: ["?? work.sd"] }), /has uncommitted changes \(1 file\)/);
    await refusedRemove("locked", other({ locked: "in use" }), /is locked \(in use\)/);
    await refusedRemove("link out", other({ links: [["node_modules/pkg", R("elsewhere/pkg")]] }), /link inside it points outside it/);
    await refusedRemove("held", other({ held: true }), /could not be renamed \(EPERM\)/);
    await refusedRemove("subdirectory", (pw) => path.join(other({})(pw), "src"), /is inside the worktree .*81-guarded; name the worktree itself/);
    await refusedRemove("default branch", (pw) => addTree(pw, { path: path.join(OTHER, "main-two"), branch: "main" }).path, /holds the default branch main/);
    await refusedRemove("in use", (pw) => {
      const at = other({})(pw);
      pw.processes.push({ pid: 779, name: "node.exe", cmd: `node ${path.join(at, "a.js")}` });
      return at;
    }, /is in use: its path is on the command line of pid 779/);
  });
  const otherWorld = () => {
    const pw = makeWorld();
    const at = (branch, over = {}) => addTree(pw, { path: path.join(OTHER, ...branch.split("/")), branch, ...over });
    at("fix/82-done", { ignored: ["node_modules/"] });
    at("docs/83-done-alone");
    at("fix/84-dirty", { dirty: ["?? work.sd"] });
    at("fix/85-open", { own: 1, unpushed: 0, remote: true, remoteAhead: 1 });
    at("fix/86-link-out", { links: [["node_modules/pkg", R("elsewhere/pkg")]] });
    at("fix/87-in-use");
    pw.processes.push({ pid: 780, name: "node.exe", cmd: `node ${path.join(OTHER, "fix", "87-in-use", "a.js")}` });
    at("fix/88-gutted", { size: 2 * GB, grabbed: true, remaining: 1.5 * GB });
    at("fix/91-holder");
    addTree(pw, { path: path.join(OTHER, "fix", "91-holder", ".claude", "worktrees", "inner"), branch: "claude/inner", dirty: ["?? work.sd"] });
    addTree(pw, { path: path.join(OTHER, "experiment"), branch: "experiment" });
    addTree(pw, { path: path.join(OTHER, "bench"), detached: true, head: "m2" });
    addTree(pw, { path: R("impower/.claude/worktrees/fix/89-app"), branch: "fix/89-app" });
    pw.disk.set(path.join(OTHER, "notes").toLowerCase(), { size: 1, tree: null });
    return pw;
  };
  const otherKept = [
    ["fix/84-dirty", "uncommitted changes (1 file)"],
    ["fix/85-open", "1 commit not on origin/main (all on origin/fix/85-open; a pull request may be open)"],
    ["fix/86-link-out", "1 link inside it points outside it"],
    ["fix/87-in-use", "its path is on the command line of pid 780 (node.exe)"],
    [rel(path.join(OTHER, "fix", "91-holder")), "it holds another worktree (", "inner), which would go with it; remove that one first"],
    ["experiment", `outside ${ROOT} and its path does not end with a ticket branch`, "`--apply --root <main> --remove <path>` removes it by name"],
    [rel(path.join(OTHER, "bench")), `outside ${ROOT} and detached`, "`--apply --root <main> --remove <path>` removes it by name"],
    ["fix/89-app", "inside the main checkout"],
  ];
  await step("the dry run judges a ticket worktree in any other folder as it judges one in the worktrees root, and leaves everything else there alone", async () => {
    const pw = otherWorld();
    const r = await run(mainFn, pw, MAIN);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["fix/82-done", "remove", "1.0 GB", "merged into origin/main; no origin/fix/82-done; takes 1 ignored path with it (node_modules/)"],
      ["docs/83-done-alone", "remove", "merged into origin/main"],
      ...otherKept.map(([key, ...phrases]) => [key, "keep", ...phrases]),
    ]);
    assert.ok(!r.out.includes(path.join("trees", "notes")), "a directory that is no worktree was listed outside the worktrees root");
    assert.deepEqual(pw.removed, []);
  });
  await step("--apply removes a merged ticket worktree in any other folder with its branch and its empty type directory, and keeps the rest", async () => {
    const pw = otherWorld();
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    expectRows(r.out, [
      ["fix/82-done", "removed"],
      ["docs/83-done-alone", "removed", `removed the empty docs${path.sep}`],
      ["fix/88-gutted", "failed", "1.5 GB remain there"],
      ...otherKept.map(([key, ...phrases]) => [key, "kept", ...phrases]),
    ]);
    const outside = pw.outsideRemoved.map((p) => path.relative(OTHER, p).replaceAll("\\", "/")).filter((p) => p !== "fix/88-gutted").sort();
    assert.deepEqual(outside, ["docs/83-done-alone", "fix/82-done"], "the apply run removed something else outside the worktrees root");
    for (const b of ["fix/82-done", "docs/83-done-alone"]) assert.ok(!pw.branches.has(b), `the branch ${b} is still there`);
    for (const b of ["fix/84-dirty", "fix/85-open", "fix/86-link-out", "fix/87-in-use", "fix/88-gutted", "fix/91-holder", "claude/inner", "experiment", "fix/89-app"]) assert.ok(pw.branches.has(b), `the branch ${b} was deleted`);
    assert.ok(pw.disk.has(path.join(OTHER, "notes").toLowerCase()), "a directory that is no worktree went");
    assert.ok(pw.emptyDirsRemoved.includes(path.relative(ROOT, path.join(OTHER, "docs"))), "the empty type directory stays");

    const again = await run(mainFn, pw, MAIN);
    const gutted = path.join(OTHER, "fix", "88-gutted");
    expectRows(again.out, [[rel(gutted), "keep", "(not a worktree)", "1.5 GB", "failed to remove it", "its branch fix/88-gutted is still local"]]);
    assert.ok(!again.out.includes(path.join("trees", "notes")), "a directory the log does not name was listed");
    pw.disk.get(gutted.toLowerCase()).gutted = false;
    const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", gutted);
    assert.equal(named.status, 0, named.out);
    assert.ok(!pw.disk.has(gutted.toLowerCase()), "the rest of a removal that stopped part-way could not be finished by name");
    const after = await run(mainFn, pw, MAIN);
    assert.ok(!after.out.split(/\r?\n/).some((l) => l.includes(rel(gutted)) && l.includes("(not a worktree)")), "the finished removal is still listed as a directory");
  });
  await step("a directory left outside the worktrees root is listed only when the log's last word on it is a worktree's unfinished removal", async () => {
    const pw = makeWorld();
    const put = (name, ...log) => {
      const at = path.join(OTHER, name);
      pw.disk.set(at.toLowerCase(), { size: 1, tree: null });
      for (const row of log) pw.log.push(JSON.stringify({ at: "t9", path: at, why: "seeded", dir: pw.deps.dirIdentity(at), ...row }));
      return rel(at);
    };
    const husk = put("husk", { decision: "removing", worktree: true });
    const scratchpad = put("scratchpad", { decision: "removing" }, { decision: "failed" });
    const reused = put("reused", { decision: "removing", worktree: true }, { decision: "removed", worktree: true });
    const replaced = put("replaced", { decision: "failed", worktree: true, dir: "an earlier directory" });
    const undated = put("undated", { decision: "failed", worktree: true, dir: undefined });
    const job = path.join(R("impower.review-jobs"), "fix", "90-job");
    pw.disk.set(job.toLowerCase(), { size: 1, tree: null });
    pw.log.push(JSON.stringify({ at: "t9", path: job, why: "seeded", decision: "failed", worktree: true, dir: pw.deps.dirIdentity(job) }));
    const r = await run(mainFn, pw, MAIN);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [[husk, "keep", "(not a worktree)", "the log does not say when the run was stopped"]]);
    const listed = (name) => r.out.split(/\r?\n/).some((l) => l.includes(`${name}  `) && l.includes("(not a worktree)"));
    for (const name of [scratchpad, reused, replaced, undated, rel(job)]) assert.ok(!listed(name), `${name} was listed`);
  });
  await step("a directory made where a removed worktree stood is nobody's leftover, though the log still holds the branch that could not be deleted", async () => {
    const pw = makeWorld();
    const t = addTree(pw, { path: path.join(OTHER, "fix", "92-branch-stays"), branch: "fix/92-branch-stays" });
    pw.branchFails.add(t.branch);
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    expectRows(r.out, [["fix/92-branch-stays", "failed"]]);
    assert.ok(!pw.disk.has(t.path.toLowerCase()), "the fixture was not built: the directory is still there");
    pw.disk.set(t.path.toLowerCase(), { size: 3 * GB, tree: null });
    const dry = await run(mainFn, pw, MAIN);
    assert.ok(!dry.out.includes("3.0 GB"), `the new directory was listed:\n${dry.out}`);
    const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(named.status, 1, named.out);
    assert.match(named.out, /neither git nor this tool's log knows it as a worktree of this repository/);
    assert.ok(pw.disk.has(t.path.toLowerCase()), "the new directory was removed");
  });
  await step("--remove takes a worktree registered inside another, which is what the outer one's refusal asks for, and then the outer one", async () => {
    for (const root of [ROOT, OTHER]) {
      const pw = makeWorld();
      const outer = addTree(pw, { path: path.join(root, "fix", "93-outer"), branch: "fix/93-outer" });
      const inner = addTree(pw, { path: path.join(outer.path, ".claude", "worktrees", "inner"), branch: "claude/inner" });
      const first = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", outer.path);
      assert.equal(first.status, 1, first.out);
      assert.match(first.out, /93-outer holds another worktree \(.*inner\); name that worktree instead/);
      const inside = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", inner.path);
      assert.equal(inside.status, 0, inside.out);
      assert.deepEqual(pw.removed, ["claude/inner"]);
      assert.deepEqual(pw.emptyDirsRemoved, [], "a directory of the worktree around it was removed");
      const second = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", outer.path);
      assert.equal(second.status, 0, second.out);
      assert.deepEqual(pw.removed, ["claude/inner", "fix/93-outer"]);
    }
  });
  await step("--remove looks for a worktree inside again after its scan, before it unlinks or deletes anything", async () => {
    const pw = makeWorld();
    const outer = addTree(pw, { path: path.join(OTHER, "fix", "94-outer"), branch: "fix/94-outer", links: [["node_modules/x", path.join(OTHER, "fix", "94-outer", "x")]] });
    const scan = pw.deps.scan;
    pw.deps.scan = async (p) => {
      const found = await scan(p);
      addTree(pw, { path: path.join(outer.path, ".claude", "worktrees", "late"), branch: "claude/late" });
      return found;
    };
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", outer.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /94-outer: it holds another worktree \(.*late\).*nothing was touched/);
    assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log], [[], [], [], []]);
  });
  await step("--remove finishes what an unfinished removal of a worktree inside another left, in every folder, and the dry run lists it", async () => {
    for (const root of [ROOT, OTHER]) {
      const pw = makeWorld();
      const outer = addTree(pw, { path: path.join(root, "fix", "103-outer"), branch: "fix/103-outer" });
      const inner = addTree(pw, { path: path.join(outer.path, ".claude", "worktrees", "inner"), branch: "claude/inner", size: 2 * GB, grabbed: true, remaining: 1.5 * GB });
      const first = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", inner.path);
      assert.match(first.out, /^failed\s/m);
      const dry = await run(mainFn, pw, MAIN);
      expectRows(dry.out, [[rel(inner.path), "keep", "(not a worktree)", "failed to remove it"]]);
      assert.equal(dry.out.split(/\r?\n/).filter((l) => l.includes(`${rel(inner.path)}  `)).length, 1, "the leftover was listed twice");
      pw.disk.get(inner.path.toLowerCase()).gutted = false;
      const second = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", inner.path);
      assert.equal(second.status, 0, second.out);
      assert.ok(!pw.disk.has(inner.path.toLowerCase()) && pw.disk.has(outer.path.toLowerCase()), "the leftover stayed, or the worktree around it went");
    }
  });
  const theirs = R("second-clone/.git/worktrees/taken");
  const duringScan = (pw, at, change) => {
    const scan = pw.deps.scan;
    pw.disk.set(theirs.toLowerCase(), { size: 0, tree: null });
    pw.deps.scan = async (p) => {
      const found = await scan(p);
      if (same(p, at)) change();
      return found;
    };
  };
  await step("a worktree whose directory git leaves behind while reporting success is finished, and is failed with what remains when it cannot be", async () => {
    const leaving = (leaves) => {
      const pw = makeWorld();
      const at = R("impower.worktrees/fix/107-links-left");
      addTree(pw, { path: at, branch: "fix/107-links-left", leaves, links: [["node_modules/a", path.join(at, "packages", "a")], [".claude/skills", path.join(at, ".agents", "skills")]] });
      return { pw, at };
    };
    const { pw, at } = leaving("links");
    expectRows((await run(mainFn, pw, MAIN, "--apply", "--root", MAIN)).out, [["fix/107-links-left", "removed", "git worktree remove reported success but left the directory with 2 links in it; they were unlinked, targets untouched, and the directory was removed directly"]]);
    assert.ok(!pw.disk.has(at.toLowerCase()), "the directory a removed row names is still there");
    assert.ok(!pw.branches.has("fix/107-links-left"), "the branch is still there");
    for (const [leaves, freed, remains] of [["held", "11.0 GB", "(EPERM); 0 B remain there; once"], ["links held", "11.0 GB", "(EPERM); 0 B and 2 links (node_modules/a, .claude/skills) remain there; once"], ["unreadable", "10.0 GB", "(EPERM); 0 B remain there, and 1 directory or link inside it could not be read (node_modules: EACCES); once"]]) {
      const { pw: stuck, at: left } = leaving(leaves);
      const r = await run(mainFn, stuck, MAIN, "--apply", "--root", MAIN);
      assert.equal(r.status, 1, r.out);
      assert.ok(r.out.includes(`, freeing ${freed};`), `${leaves}: the freed space is not ${freed}:\n${r.out}`);
      expectRows(r.out, [["fix/107-links-left", "failed", "git worktree remove reported success but left", remains.replaceAll("/", path.sep), "the branch stays until then"]]);
      assert.ok(stuck.disk.has(left.toLowerCase()), `${leaves}: the directory went`);
      assert.ok(stuck.branches.has("fix/107-links-left"), `${leaves}: the branch of a directory still there was deleted`);
      expectRows((await run(mainFn, stuck, MAIN)).out, [[rel(left), "keep", "(not a worktree)", "failed to remove it", "its branch fix/107-links-left is still local"]]);
    }
    for (const [leaves, status, said] of [["links", 0, "2 links unlinked first, targets untouched; git worktree remove reported success but left the directory, which was removed directly"], ["held", 1, "git worktree remove reported success but left"]]) {
      const { pw: named, at: dir } = leaving(leaves);
      const r = await run(mainFn, named, MAIN, "--apply", "--root", MAIN, "--remove", dir);
      assert.equal(r.status, status, r.out);
      assert.ok(new RegExp(`^${status ? "failed" : "removed"}\\s`, "m").test(r.out) && r.out.includes(said), r.out);
      assert.equal(named.disk.has(dir.toLowerCase()), status === 1, `${leaves}: the row and the disk disagree`);
      if (status === 0) assert.match(r.out, /^removed\s+fix\/107-links-left\s+every commit on it is on origin\/main/m);
      assert.equal(named.branches.has("fix/107-links-left"), status === 1, `${leaves}: the branch goes with its directory, and only with it`);
    }
  });
  await step("a leftover keeps its place in the log when the rename test could not rename it back, and gets none where the file system gives no creation time", async () => {
    const at = path.join(OTHER, "fix", "106-gutted");
    const left = async (identity) => {
      const pw = makeWorld();
      const t = addTree(pw, { path: at, branch: "fix/106-gutted", size: 2 * GB, grabbed: true, remaining: 1.5 * GB });
      if (identity) pw.disk.get(t.path.toLowerCase()).identity = identity;
      expectRows((await run(mainFn, pw, MAIN, "--apply", "--root", MAIN)).out, [["fix/106-gutted", "failed"]]);
      return pw;
    };
    const listed = async (pw) => (await run(mainFn, pw, MAIN)).out.split(/\r?\n/).some((l) => l.includes(rel(at)) && l.includes("(not a worktree)"));
    const undated = await left("1:2:0");
    assert.equal(await listed(undated), false, "a number that may be used again was taken for the leftover");
    const pw = await left();
    const d = pw.disk.get(at.toLowerCase());
    Object.assign(d, { gutted: false, renameBackFails: true });
    assert.match((await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at)).out, /rename it back by hand/);
    const meanwhile = await run(mainFn, pw, MAIN);
    expectRows(meanwhile.out, [[`${rel(at)}.removing`, "keep", "(not a worktree)", "1.5 GB", "could not be renamed back (EPERM); rename it back by hand", "its branch fix/106-gutted is still local"]]);
    assert.ok(!/still local \([^)]*106-gutted|106-gutted is still local and no worktree holds it/.test(meanwhile.out), `the directory was called gone while it has the test's name:\n${meanwhile.out}`);
    const early = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", `${at}.removing`);
    assert.match(early.out, /is the directory an interrupted run's probe renamed; rename it back by hand instead/);
    pw.disk.delete(`${at}.removing`.toLowerCase());
    pw.disk.set(at.toLowerCase(), Object.assign(d, { renameBackFails: false }));
    assert.equal(await listed(pw), true, "the leftover was forgotten");
    const done = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
    assert.equal(done.status, 0, done.out);
  });
  await step("--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned", async () => {
    const at = path.join(OTHER, "fix", "104-late");
    const listed = (pw) => addTree(pw, { path: at, branch: "fix/104-late", links: [["node_modules/x", path.join(at, "x")]] });
    const stray = R("impower.worktrees/leftover");
    const numbered = (pw) => (pw.disk.get(stray.toLowerCase()).identity = "1:2:0");
    const intoJob = (pw) => pw.aliases.push([OTHER, R("impower.review-jobs/pr-1")], [stray, path.join(MAIN, ".claude", "leftover")]);
    for (const [target, make, change, phrase] of [
      [at, listed, (pw, t) => (t.gitDir = path.join(MAIN, ".git", "worktrees", "3-dirty")), /104-late: its .git names the record of another worktree of this repository, .*3-dirty, .*nothing was touched/],
      [at, listed, (pw) => (pw.linkTargets = new Set([at.toLowerCase()])), /104-late: its path is itself a link.*nothing was touched/],
      [at, listed, (pw, t) => pw.disk.set(at.toLowerCase(), { size: 1, tree: t }), /104-late changed while it was checked/],
      [at, listed, (pw, t) => (t.locked = "in use"), /104-late: git no longer lists it as it did when this run read it; nothing was touched/],
      [at, listed, (pw, t) => (t.head = "c-new"), /104-late: git no longer lists it as it did when this run read it; nothing was touched/],
      [at, listed, (pw, t) => (t.dirty = ["?? new.sd"]), /104-late has uncommitted changes \(1 file\).*nothing was touched/],
      [at, listed, intoJob, /104-late: inside .*impower\.review-jobs, where it goes with its job; nothing was touched/],
      [stray, () => null, intoJob, /leftover: inside the main checkout, where whatever made it removes it; nothing was touched/],
      [at, listed, (pw) => addTree(pw, { path: at, branch: "fix/104-twin" }), /104-late: git lists 2 worktrees in this one directory \(.*104-late on fix\/104-late, .*104-late on fix\/104-twin\).*nothing was touched/],
      [stray, () => null, (pw) => pw.aliases.push([stray, addTree(pw, { path: at, branch: "fix/104-late" }).path]), /leftover: it is the worktree .*104-late by another path; name that one instead; nothing was touched/],
      [stray, numbered, (pw) => pw.disk.set(stray.toLowerCase(), { size: 1, tree: null, identity: "1:3:0" }), /leftover changed while it was checked/],
      [stray, (pw) => void (pw.deps.dirIdentity = () => null), () => {}, /leftover could not be read as a directory; nothing was touched/],
      [at, listed, (pw, t) => (t.gitDir = theirs), /104-late: its .git names .*so another repository uses this directory now.*nothing was touched/],
      [at, listed, (pw, t) => (t.prunable = "gitdir file points to non-existent location"), /104-late: its .git is gone; nothing was touched/],
      [stray, () => null, (pw) => pw.disk.set(stray.toLowerCase(), { size: 1, tree: null }), /leftover changed while it was checked/],
      [stray, () => null, (pw) => pw.disk.set(path.join(stray, ".git").toLowerCase(), { size: 1, tree: null }), /leftover changed while it was checked/],
    ]) {
      const pw = makeWorld();
      const t = make(pw);
      duringScan(pw, target, () => change(pw, t));
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", target);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, phrase);
      assert.ok(pw.disk.has(target.toLowerCase()), "the directory was removed");
      assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log], [[], [], [], []]);
    }
  });
  await step("--apply leaves a directory that became another repository's after it was classified, without renaming it", async () => {
    const pw = makeWorld();
    const t = addTree(pw, { path: path.join(OTHER, "fix", "105-late"), branch: "fix/105-late" });
    duringScan(pw, t.path, () => Object.assign(t, { gitDir: theirs, dirty: ["?? theirs.sd"] }));
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    expectRows(r.out, [["fix/105-late", "kept", "changed since it was classified: its .git names ", "so another repository uses this directory now"]]);
    assert.deepEqual(readLogRows(pw.log.join("\n")).filter((l) => same(l.path ?? "/", t.path)).map((l) => l.decision), ["kept"], "a removal was recorded that never started");
    assert.ok(!pw.renames.flat().some((p) => same(p, t.path)), "the other repository's directory was renamed");
    assert.ok(!pw.removed.includes(t.branch) && pw.branches.has(t.branch));
  });
  await step("--apply leaves a worktree that changed after its last commands ran, right before it would rename it", async () => {
    for (const [change, phrase] of [
      [(pw, t) => (t.locked = "in use"), "git no longer lists it as it did when this run read it"],
      [(pw) => pw.aliases.push([OTHER, R("impower.review-jobs/pr-1")]), "where it goes with its job"],
      [(pw, t) => (t.gitDir = theirs), "so another repository uses this directory now"],
    ]) {
      const pw = makeWorld();
      pw.disk.set(theirs.toLowerCase(), { size: 0, tree: null });
      const t = addTree(pw, { path: path.join(OTHER, "fix", "107-late"), branch: "fix/107-late" });
      const answer = pw.deps.exec;
      let counted = 0;
      const seen = (args) => {
        if (args[0] === "rev-list" && args[2] === "refs/heads/fix/107-late" && args[3] === "^refs/remotes/origin/main" && args.length === 4 && ++counted === 2) change(pw, t);
      };
      pw.deps.exec = (cmd, args, ...more) => {
        seen(args);
        return answer(cmd, args, ...more);
      };
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
      assert.equal(counted, 2, "the fixture was not built: its commits were not counted twice");
      expectRows(r.out, [["fix/107-late", "kept", "changed since it was classified: ", phrase]]);
      assert.ok(!pw.renames.flat().some((p) => same(p, t.path)), "the directory was renamed");
    }
  });
  await step("a worktree whose path is a link, whose .git is gone or whose place another worktree of this repository took is kept, and nothing in it is judged or run", async () => {
    const busy = { driver: "UP  url=http://localhost:13  pid=1  mode=same-origin  state=s", links: [["node_modules/x", path.join(OTHER, "x")]] };
    const pw = makeWorld();
    const linked = addTree(pw, { path: path.join(OTHER, "fix", "108-linked"), branch: "fix/108-linked", ...busy });
    const bare = addTree(pw, { path: path.join(OTHER, "fix", "109-no-git"), branch: "fix/109-no-git", noGit: true, ...busy });
    const mover = addTree(pw, { path: path.join(OTHER, "fix", "110-mover"), branch: "fix/110-mover", prunable: "gitdir file points to non-existent location", missing: true });
    pw.disk.delete(mover.path.toLowerCase());
    const taken = addTree(pw, { path: path.join(OTHER, "fix", "111-place"), branch: "fix/111-place", gitDir: path.join(MAIN, ".git", "worktrees", "110-mover"), ...busy });
    const unrecorded = addTree(pw, { path: path.join(OTHER, "fix", "112-unrecorded"), branch: "fix/112-unrecorded", gitDir: path.join(MAIN, ".git", "worktrees", "no-such"), ...busy });
    pw.linkTargets = new Set([linked.path.toLowerCase()]);
    const reasons = [
      [unrecorded, `its .git names ${unrecorded.gitDir}, a record that could not be read (ENOENT)`],
      [linked, "its path is itself a link, so removing it would leave the directory the link leads to; put that directory back in the link's place by hand"],
      [bare, "its .git is gone"],
      [taken, `its .git names the record of another worktree of this repository, ${mover.path}, so that one's directory is here now; move it back there by hand`],
    ];
    const r = await run(mainFn, pw, MAIN);
    for (const [t, why] of reasons) {
      const { row } = rowFor(r.out, `  ${t.branch}  `);
      const said = t === linked ? `${why}; size not read: it is a link, so what is in it lies somewhere else` : why;
      assert.ok(row.startsWith("keep") && row.endsWith(`  ${said}`), `${t.branch}: the row says more or less than '${said}': ${row}`);
    }
    for (const [t, why] of reasons) {
      pw.asked.length = 0;
      const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
      assert.equal(named.status, 1, named.out);
      assert.ok(named.out.includes(`${why}; nothing was touched`), named.out);
      assert.deepEqual(pw.asked, [], `a driver in ${t.branch} was run`);
    }
    assert.ok(![linked, bare, taken, unrecorded].some((t) => pw.asked.some((p) => same(p, t.path))), "a driver was run");
    assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log], [[], [], [], []]);
  });
  const dead = { prunable: "gitdir file points to non-existent location", missing: true };
  const prunableWorld = () => {
    const pw = makeWorld();
    for (const s of probeStrays) pw.disk.delete(s.toLowerCase());
    for (const b of ["fix/41-probe-left", "fix/19-broken"]) {
      const [t] = pw.trees.splice(pw.trees.findIndex((x) => x.branch === b), 1);
      pw.disk.delete(t.path.toLowerCase());
    }
    return pw;
  };
  const addGone = (pw, over) => {
    const t = addTree(pw, { ...dead, ...over });
    pw.disk.delete(t.path.toLowerCase());
    return t;
  };
  const recordOf = (t) => path.join(MAIN, ".git", "worktrees", path.basename(t.path));
  const addMoved = (pw, t, at) => {
    pw.disk.set(at.toLowerCase(), { size: 1, tree: null });
    const readFile = pw.deps.readFile;
    pw.deps.readFile = (p) => (same(p, path.join(at, ".git")) ? `gitdir: ${recordOf(t)}\n` : readFile(p));
  };
  await step("the record of a worktree whose directory was moved by hand is not pruned where the run can see the directory, and the rows say how to recover it", async () => {
    const around = path.join(OTHER, "fix", "124-around");
    const aroundInRoot = path.join(ROOT, "fix", "125-around");
    for (const [root, to, listed] of [[OTHER, "114-place", true], [OTHER, "114-renamed", false], [OTHER, "114-backup.removing", false], [ROOT, "114-renamed", false], [path.join(ROOT, "loose"), "114-renamed", false], [around, "114-inside", false], [aroundInRoot, "114-inside", false], [path.join(around, ".claude", "worktrees"), "114-inside", false]]) {
      const pw = prunableWorld();
      for (const at of [around, aroundInRoot]) addTree(pw, { path: at, branch: `fix/${path.basename(at)}`, own: 1, unpushed: 1 });
      const mover = addGone(pw, { path: path.join(OTHER, "fix", "113-mover"), branch: "fix/113-mover" });
      const at = path.join(root, "fix", to);
      if (listed) addTree(pw, { path: at, branch: "fix/114-place", gitDir: recordOf(mover) });
      else addMoved(pw, mover, at);
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
      assert.equal(pw.pruneCalls, 0, "the record of a moved worktree was pruned");
      assert.match(r.out, new RegExp(`dead worktree records were not pruned: .*${to} is the directory of the dead record .*113-mover; `));
      expectRows(r.out, [["fix/113-mover", "kept", "its directory is ", `${to} now; move it back by hand, and do not run \`git worktree prune\`, which would drop the record it points at`]]);
      assert.ok(pw.branches.has("fix/113-mover"), "the branch of a moved worktree was deleted");
      if (root === path.join(ROOT, "loose")) assert.match(r.out, /impower\.worktrees.loose\s+\(not a worktree\).*loose.fix.114-renamed in it is the worktree .*113-mover, moved here by hand; move it back/);
      if (root === ROOT) assert.match(r.out, /impower\.worktrees.fix.114-renamed\s+\(not a worktree\).*the worktree .*113-mover, moved here by hand; move it back, and do not run .git worktree prune.,/);
      const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", mover.path);
      assert.equal(named.status, 1, named.out);
      assert.match(named.out, new RegExp(`the directory of .*113-mover is .*${to} now; .*nothing was touched`));
    }
  });
  await step("dead records are left alone while a directory's .git cannot be read or git lists one path twice", async () => {
    const unread = prunableWorld();
    const closed = addTree(unread, { path: path.join(OTHER, "fix", "115-closed"), branch: "fix/115-closed" });
    const readFile = unread.deps.readFile;
    unread.deps.readFile = (p) => {
      if (same(p, path.join(closed.path, ".git"))) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      return readFile(p);
    };
    const first = await run(mainFn, unread, MAIN, "--apply", "--root", MAIN);
    assert.match(first.out, /dead worktree records were not pruned: whether a directory belongs to a dead record could not be read: .*115-closed: EACCES/);
    const closing = (root) => {
      const pw = prunableWorld();
      addGone(pw, { path: path.join(root, "fix", "10-mover"), branch: "fix/10-mover" });
      const beside = path.join(root, "fix", "10-renamed");
      pw.disk.set(beside.toLowerCase(), { size: 1, tree: null });
      return { pw, beside };
    };
    const denied = () => Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    for (const [root, pruned] of [[ROOT, 0], [OTHER, 1]]) {
      const { pw, beside } = closing(root);
      const read = pw.deps.readFile;
      pw.deps.readFile = (p) => {
        if (same(p, path.join(beside, ".git"))) throw denied();
        return read(p);
      };
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
      assert.equal(pw.pruneCalls, pruned, `beside a dead record in ${root}: ${r.out}`);
      if (!pruned) assert.match(r.out, /dead worktree records were not pruned: whether a directory belongs to a dead record could not be read: .*10-renamed: EACCES/);
    }
    const shut = closing(ROOT);
    const listDirs = shut.pw.deps.listDirs;
    shut.pw.deps.listDirs = (p, failed) => {
      if (!same(p, shut.beside)) return listDirs(p);
      failed?.(denied());
      return [];
    };
    const third = await run(mainFn, shut.pw, MAIN, "--apply", "--root", MAIN);
    assert.match(third.out, /dead worktree records were not pruned: whether a directory belongs to a dead record could not be read: .*10-renamed: EACCES/);
    assert.equal(shut.pw.pruneCalls, 0);
    const twice = prunableWorld();
    for (const branch of ["fix/116-twice", "fix/116-other"]) addTree(twice, { path: path.join(OTHER, "fix", "116-twice"), branch });
    const second = await run(mainFn, twice, MAIN, "--apply", "--root", MAIN);
    assert.match(second.out, /dead worktree records were not pruned: git lists .*116-twice more than once, and pruning would drop one of those records/);
    assert.deepEqual([unread.pruneCalls, twice.pruneCalls], [0, 0]);
  });
  await step("a directory that holds a worktree git does not list there stays, and --remove takes no unknown directory that holds any repository", async () => {
    const at = path.join(OTHER, "fix", "123-around");
    const stray = R("impower.worktrees/leftover");
    const world = (inside) => {
      const pw = makeWorld();
      addTree(pw, { path: at, branch: "fix/123-around" });
      const readFile = pw.deps.readFile;
      const scan = pw.deps.scan;
      pw.deps.scan = async (p) => ({ ...(await scan(p)), repos: same(p, at) || same(p, stray) ? [path.join(p, "in")] : [] });
      pw.deps.readFile = (p) => {
        if (![at, stray].some((d) => same(p, path.join(d, "in", ".git")))) return readFile(p);
        if (inside.code) throw Object.assign(new Error(inside.code), inside);
        return `gitdir: ${inside.gitDir}\n`;
      };
      pw.deps.lstat = (p) => {
        if (!pw.deps.exists(p)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        return { isSymbolicLink: () => false };
      };
      return pw;
    };
    const own = { gitDir: path.join(MAIN, ".git", "worktrees", "in") };
    const clone = { code: "EISDIR" };
    for (const [inside, why] of [[own, /it holds .*in, a worktree of this repository that git does not list there, moved or copied there by hand; move it out by hand first/], [{ gitDir: path.join(MAIN, ".git", "worktrees", "123-around", "modules", "in") }, /it holds the submodule .*in, and git removes no worktree that has one; left for a person/], [{ code: "EACCES" }, /whether .*in inside it is a worktree of this repository could not be read \(EACCES\)/]]) {
      for (const [argv, word] of [[[], "keep"], [["--apply", "--root", MAIN], "kept"]]) {
        const { row } = rowFor((await run(mainFn, world(inside), MAIN, ...argv)).out, "  fix/123-around  ");
        assert.ok(row.startsWith(word) && why.test(row), `expected ${word} and ${why}: ${row}`);
      }
      const pw = world(inside);
      const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
      assert.equal(named.status, 1, named.out);
      assert.match(named.out, why);
      assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log], [[], [], [], []]);
    }
    const another = path.join(R("second-clone"), ".git", "worktrees", "in");
    const around = (gitDir, there) => {
      const pw = world({ gitDir });
      if (there) pw.disk.set(gitDir.toLowerCase(), { size: 0, tree: null });
      return pw;
    };
    const held = await run(mainFn, around(another, true), MAIN);
    expectRows(held.out, [["fix/123-around", "keep", "in, a worktree of another repository (its .git names ", "); move it out by hand first"]]);
    const refused = await run(mainFn, around(another, true), MAIN, "--apply", "--root", MAIN, "--remove", at);
    assert.equal(refused.status, 1, refused.out);
    assert.match(refused.out, /it holds .*in, a worktree of another repository .*nothing was touched/);
    for (const pw of [world(clone), around(another, false), around(path.join(at, ".tmp", "scratch", ".git", "worktrees", "in"), true)]) expectRows((await run(mainFn, pw, MAIN)).out, [["fix/123-around", "remove"]]);
    const linked = R("elsewhere/linked");
    const storing = ({ to = linked, there = true, locked = false, config, configCode, code, listCode } = {}) => {
      const pw = world(clone);
      const { scan, readFile, listDirs } = pw.deps;
      const records = path.join(at, ".tmp", "r.git", "worktrees");
      pw.deps.scan = async (p) => ({ ...(await scan(p)), repos: [], stores: same(p, at) ? [path.dirname(records)] : same(p, stray) ? [path.join(p, "r.git")] : [] });
      pw.disk.set(path.join(records, "ext").toLowerCase(), { size: 0, tree: null });
      if (there) pw.disk.set(to.toLowerCase(), { size: 0, tree: null });
      if (locked) pw.disk.set(path.join(records, "ext", "locked").toLowerCase(), { size: 0, tree: null });
      pw.deps.readFile = (p) => {
        if (same(p, path.join(path.dirname(records), "config"))) {
          if (config) return config;
          throw Object.assign(new Error("config"), { code: configCode ?? "ENOENT" });
        }
        if (!same(p, path.join(records, "ext", "gitdir"))) return readFile(p);
        if (code) throw Object.assign(new Error(code), { code });
        return `${path.join(to, ".git")}\n`;
      };
      pw.deps.listDirs = (p, failed) => {
        if (!listCode || !same(p, records)) return listDirs(p, failed);
        failed(Object.assign(new Error(listCode), { code: listCode }));
        return [];
      };
      return pw;
    };
    const unread = /whether the repository .*r\.git inside it has a worktree outside it could not be read \(EACCES\); left for a person/;
    for (const [how, why] of [[{}, /it holds the repository .*r\.git, whose worktree .*linked is outside it and would lose its commits; remove that worktree first/], [{ code: "EACCES" }, unread], [{ listCode: "EACCES" }, unread], [{ there: false, configCode: "EACCES" }, unread], [{ there: false, locked: true }, /whose worktree .*linked is outside it/], ...[R("elsewhere/checkout").replaceAll(path.sep, "/"), JSON.stringify(R("elsewhere/checkout")), "../../../../checkout ; moved"].map((value) => [{ there: false, config: `[core]\n\tbare = false\n\tworktree = ${value}\n` }, /whose checkout .*checkout is outside it and would lose its commits; left for a person/])]) {
      for (const [argv, word] of [[[], "keep"], [["--apply", "--root", MAIN], "kept"]]) {
        const { row } = rowFor((await run(mainFn, storing(how), MAIN, ...argv)).out, "  fix/123-around  ");
        assert.ok(row.startsWith(word) && why.test(row), `expected ${word} and ${why}: ${row}`);
      }
      const pw = storing(how);
      const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
      assert.equal(named.status, 1, named.out);
      assert.match(named.out, why);
      assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log], [[], [], [], []]);
    }
    for (const [what, how] of [["whose worktree is gone", { there: false }], ["whose worktree is inside too", { to: path.join(at, ".tmp", "linked") }], ["with a record that names nothing", { code: "ENOENT" }], ["without worktrees", { listCode: "ENOENT" }], ["whose checkout is inside too", { there: false, config: "[core]\n\tworktree = ../checkout\n[extensions]\n\tworktreeConfig = true\n" }]]) {
      const { row } = rowFor((await run(mainFn, storing(how), MAIN)).out, "  fix/123-around  ");
      assert.ok(row.startsWith("remove"), `a repository inside ${what} keeps the whole: ${row}`);
    }
    const bareInStray = storing();
    const unlisted = await run(mainFn, bareInStray, MAIN, "--apply", "--root", MAIN, "--remove", stray);
    assert.equal(unlisted.status, 1, unlisted.out);
    assert.match(unlisted.out, /leftover: it holds a repository at .*r\.git, so whether that one has commits no other has cannot be told.*nothing was touched/);
    assert.ok(bareInStray.disk.has(stray.toLowerCase()), "the directory was removed");
    for (const inside of [own, clone]) {
      const pw = world(inside);
      const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", stray);
      assert.equal(named.status, 1, named.out);
      assert.match(named.out, /leftover: it holds a \.git at .*in, so whether a repository or worktree there has uncommitted changes cannot be told.*nothing was touched/);
      assert.ok(pw.disk.has(stray.toLowerCase()), "the directory was removed");
    }
  });
  await step("worktrees git lists in one directory are all kept, by one path or through a link, and nothing in them is judged, run or renamed", async () => {
    const busy = { driver: "UP  url=http://localhost:14  pid=1  mode=same-origin  state=s", links: [["node_modules/x", path.join(OTHER, "x")]] };
    const early = R("early-disk");
    const late = R("late-disk");
    for (const folder of [early, late]) {
      const pw = makeWorld();
      if (folder === early) pw.aliases.push([early, late]);
      const one = addTree(pw, { path: path.join(folder, "fix", "117-one"), branch: "fix/117-one", ...busy });
      const other = addTree(pw, { path: path.join(late, "fix", "117-one"), branch: "fix/118-other", locked: "in use", ...busy });
      const why = `git lists 2 worktrees in this one directory (${one.path} on fix/117-one, ${other.path} on fix/118-other), so which of them it is cannot be told; left for a person`;
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
      expectRows(r.out, [["fix/117-one", "kept", why], ["fix/118-other", "kept", why]]);
      for (const t of [one, other]) {
        const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
        assert.equal(named.status, 1, named.out);
        assert.ok(named.out.includes(`${why}; nothing was touched`), named.out);
        assert.ok(!pw.asked.some((p) => same(p, t.path)), "a driver was run");
        assert.ok(!pw.renames.flat().concat(pw.unlinked).some((p) => same(p, t.path)), "the directory was renamed or its links were unlinked");
      }
    }
  });
  await step("--remove follows a link in the path it is given: a worktree goes by its own path only, and a directory outside the worktrees root not at all", async () => {
    const alias = path.join(ROOT, "alias");
    const world = () => {
      const pw = makeWorld();
      pw.aliases.push([alias, OTHER]);
      const lost = addTree(pw, { path: path.join(OTHER, "119-lost"), branch: "fix/119-lost", prunable: "gitdir file points to non-existent location" });
      for (const name of ["119-lost", "photos"]) pw.disk.set(path.join(alias, name).toLowerCase(), { size: 1, tree: null });
      return { pw, lost };
    };
    for (const [name, phrase] of [["119-lost", /it is the worktree .*trees.119-lost by another path; name that one instead; nothing was touched/], ["photos", /photos leads through a link out of .*impower\.worktrees, and neither git nor this tool's log knows it/]]) {
      const { pw, lost } = world();
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", path.join(alias, name));
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, phrase);
      assert.ok(pw.disk.has(path.join(alias, name).toLowerCase()) && pw.disk.has(lost.path.toLowerCase()), "the directory was removed");
      assert.deepEqual([pw.removed, pw.unlinked, pw.renames, pw.log, pw.emptyDirsRemoved], [[], [], [], [], []]);
    }
  });
  await step("an empty type directory stays where it is a link, lies behind one or belongs to the worktree around it", async () => {
    for (const [folder, make, goes] of [
      [ROOT, () => {}, true],
      [ROOT, (pw, at) => (pw.linkTargets = new Set([path.dirname(at).toLowerCase()])), false],
      [path.join(ROOT, "far"), (pw) => pw.aliases.push([path.join(ROOT, "far"), R("elsewhere")]), false],
      [ROOT, (pw) => void addTree(pw, { path: path.join(OTHER, "fix", "121-around"), branch: "fix/121-around" }) || pw.aliases.push([ROOT, path.join(OTHER, "fix", "121-around", "trees")]), false],
    ]) {
      const pw = makeWorld();
      const at = path.join(folder, "docs", "120-alone");
      addTree(pw, { path: at, branch: "docs/120-alone" });
      pw.trees.splice(pw.trees.findIndex((t) => t.branch === "docs/10-merged-gone"), 1);
      pw.disk.delete(R("impower.worktrees/docs/10-merged-gone").toLowerCase());
      make(pw, at);
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(pw.emptyDirsRemoved, goes ? ["docs"] : [], r.out);
    }
  });
  await step("the dry run says of a worktree around a dead record what --apply does once it has pruned the record", async () => {
    for (const [blocked, dry, applied] of [[false, "remove", "removed"], [true, "keep", "kept"]]) {
      const pw = prunableWorld();
      const outer = addTree(pw, { path: path.join(OTHER, "fix", "122-outer"), branch: "fix/122-outer" });
      const inner = addGone(pw, { path: path.join(outer.path, ".claude", "worktrees", "inner"), branch: "claude/inner" });
      if (blocked) pw.disk.set(`${inner.path}.removing`.toLowerCase(), { size: 1, tree: null });
      expectRows((await run(mainFn, pw, MAIN)).out, [[rel(outer.path), dry]]);
      expectRows((await run(mainFn, pw, MAIN, "--apply", "--root", MAIN)).out, [[rel(outer.path), applied]]);
    }
  });
  await step("a row offers --remove only where that command would take the directory", async () => {
    const pw = makeWorld();
    addTree(pw, { path: path.join(OTHER, "bench-locked"), detached: true, head: "m2", locked: "in use" });
    addTree(pw, { path: path.join(OTHER, "bench-taken"), detached: true, head: "m2", gitDir: theirs });
    pw.disk.set(theirs.toLowerCase(), { size: 0, tree: null });
    const r = await run(mainFn, pw, MAIN);
    expectRows(r.out, [[rel(path.join(OTHER, "bench-locked")), "keep", "detached, so whose it is cannot be told; locked (in use)"], [rel(path.join(OTHER, "bench-taken")), "keep", "so another repository uses this directory now"]]);
    for (const name of ["bench-locked", "bench-taken"]) assert.ok(!rowFor(r.out, `${name}  `).row.includes("--remove <path>"), `the row of ${name} offers --remove`);
    assert.ok(!rowFor(r.out, "bench-taken  ").row.includes("whose it is cannot be told"), "the row of bench-taken judges whose it is twice");
    const zero = "0".repeat(40);
    for (const [kind, over] of [["loose", { detached: true, head: "m2" }], ["unborn", { branch: "unborn", head: zero }]]) {
      const world = (more, inner) => {
        const each = makeWorld();
        const t = addTree(each, { path: path.join(OTHER, "judged"), ...over, ...more });
        if (more.gitDir) each.disk.set(theirs.toLowerCase(), { size: 0, tree: null });
        if (inner) addTree(each, { path: path.join(t.path, ".claude", "worktrees", "inner"), branch: "claude/inner" });
        return { each, t };
      };
      for (const [more, inner, phrase] of [[{ dirty: ["?? work.sd"] }, false, "uncommitted changes (1 file)"], [{}, true, "it holds another worktree ("], [{ gitDir: theirs }, false, "so another repository uses this directory now"], [{}, false, null]]) {
        const { each, t } = world(more, inner);
        const { row } = rowFor((await run(mainFn, each, MAIN)).out, "judged  ");
        const named = await run(mainFn, each, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
        assert.ok(row.startsWith("keep"), row);
        if (phrase) assert.ok(row.includes(phrase), `${kind}: expected '${phrase}': ${row}`);
        if (more.gitDir) assert.ok(!/unborn branch|detached head/.test(row), `${kind}: the row judges the other repository's tree: ${row}`);
        assert.deepEqual([row.includes("--remove <path>"), named.status], phrase ? [false, 1] : [true, 0], `${kind}: ${row}\n${named.out}`);
      }
    }
  });
  await step("nothing behind a link in the worktrees root counts as in it, and a worktrees root that is a link itself does", async () => {
    const far = R("far-disk");
    const behind = path.join(ROOT, "bench-link");
    const pw = makeWorld();
    pw.aliases.push([behind, far]);
    addTree(pw, { path: path.join(behind, "experiment-2"), branch: "experiment-2" });
    addTree(pw, { path: path.join(behind, "fix", "126-ticket"), branch: "fix/126-ticket" });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    expectRows(r.out, [["experiment-2", "kept", `reached through a link out of ${ROOT} and its path does not end with a ticket branch`], ["fix/126-ticket", "removed", "merged into origin/main"]]);
    assert.ok(!pw.removed.includes("experiment-2"), "a worktree behind a link was removed");
    const whole = makeWorld();
    whole.aliases.push([ROOT, far]);
    addTree(whole, { path: path.join(ROOT, "experiment-3"), branch: "experiment-3" });
    expectRows((await run(mainFn, whole, MAIN)).out, [["experiment-3", "remove", "merged into origin/main"]]);
  });
  const linkedWorld = () => {
    const pw = makeWorld();
    const moved = R("moved-trees");
    const jobs = R("actual-jobs");
    pw.aliases.push([OTHER, moved], [R("impower.review-jobs"), jobs], [path.join(ROOT, "jobs"), jobs], [path.join(ROOT, "moved"), path.join(MAIN, ".claude", "worktrees", "moved")]);
    pw.linked = {
      job: addTree(pw, { path: path.join(jobs, "pr-1", "fix", "95-job"), branch: "fix/95-job" }),
      rootedJob: addTree(pw, { path: path.join(ROOT, "jobs", "pr-2", "fix", "100-job"), branch: "fix/100-job" }),
      inMain: addTree(pw, { path: path.join(ROOT, "moved", "fix", "101-main"), branch: "fix/101-main" }),
      outer: addTree(pw, { path: path.join(OTHER, "fix", "96-outer"), branch: "fix/96-outer" }),
      inner: addTree(pw, { path: path.join(moved, "fix", "96-outer", ".claude", "worktrees", "inner"), branch: "claude/inner", dirty: ["?? work.sd"] }),
    };
    return pw;
  };
  await step("a job folder and a worktree inside another are found where a link leads to them, whichever of the two paths git lists", async () => {
    const pw = linkedWorld();
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    expectRows(r.out, [
      ["fix/95-job", "kept", "inside ", "impower.review-jobs, where it goes with its job"],
      ["fix/100-job", "kept", "inside ", "impower.review-jobs, where it goes with its job"],
      ["fix/101-main", "kept", "inside the main checkout"],
      ["fix/96-outer", "kept", "it holds another worktree (", "inner), which would go with it; remove that one first"],
    ]);
    for (const b of ["fix/95-job", "fix/100-job", "fix/101-main", "fix/96-outer", "claude/inner"]) assert.ok(!pw.removed.includes(b), `${b} was removed`);
    for (const [name, phrase] of [["job", /is inside .*impower\.review-jobs, where it goes with its job/], ["rootedJob", /is inside .*impower\.review-jobs, where it goes with its job/], ["inMain", /is inside the main checkout/], ["outer", /holds another worktree \(.*inner\)/]]) {
      const again = linkedWorld();
      const named = await run(mainFn, again, MAIN, "--apply", "--root", MAIN, "--remove", again.linked[name].path);
      assert.equal(named.status, 1, named.out);
      assert.match(named.out, phrase);
      assert.deepEqual([again.removed, again.unlinked, again.log], [[], [], []]);
    }
  });
  await step("a worktree whose path cannot be resolved is kept, and so is every other, since it may be inside any of them", async () => {
    const pw = makeWorld();
    const t = addTree(pw, { path: path.join(OTHER, "fix", "97-unresolved"), branch: "fix/97-unresolved" });
    pw.unresolvable.set(t.path.toLowerCase(), "EACCES");
    const r = await run(mainFn, pw, MAIN);
    expectRows(r.out, [
      ["fix/97-unresolved", "keep", "at a path that could not be resolved (EACCES)"],
      ["fix/1-merged-gone", "keep", "whether it holds another worktree cannot be told: the registered worktree ", "97-unresolved could not be resolved (EACCES)"],
    ]);
    const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(named.status, 1, named.out);
    assert.match(named.out, /at a path that could not be resolved \(EACCES\)/);
    assert.deepEqual(pw.removed, []);
  });
  await step("a directory whose .git names another repository is kept, since only this repository's stale record says it is a worktree here", async () => {
    const pw = makeWorld();
    pw.disk.set(theirs.toLowerCase(), { size: 0, tree: null });
    const detached = addTree(pw, { path: R("impower.worktrees/taken-detached"), detached: true, gitDir: theirs });
    const lost = addTree(pw, { path: path.join(OTHER, "fix", "99-lost"), branch: "fix/99-lost", gitDir: R("where-it-was/.git/worktrees/99-lost") });
    const t = addTree(pw, { path: path.join(OTHER, "fix", "98-taken"), branch: "fix/98-taken", gitDir: theirs, dirty: ["?? theirs.sd"], driver: "UP  url=http://localhost:12  pid=1  mode=same-origin  state=s", links: [["node_modules/x", path.join(OTHER, "fix", "98-taken", "x")]] });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    assert.ok(!pw.asked.some((p) => same(p, t.path)), "a driver of the other repository was run");
    assert.ok(rowFor(r.out, "  fix/98-taken  ").row.endsWith("`git worktree repair` here would take the directory from the other repository"), "the row judges the other repository's tree");
    expectRows(r.out, [[rel(detached.path), "kept", "so another repository uses this directory now"]]);
    assert.ok(!rowFor(r.out, `${rel(detached.path)}  `).row.includes("detached head"), "the row judges the other repository's tree");
    expectRows(r.out, [
      ["fix/98-taken", "kept", `its .git names ${theirs}, so another repository uses this directory now and the record here is stale`],
      ["fix/99-lost", "kept", "which is gone; if this repository was moved, `git worktree repair` in the main checkout corrects it, and it rewrites every listed worktree's .git, so settle any row that names another repository first"],
    ]);
    assert.ok(!/another repository uses|could not judge/.test(rowFor(r.out, "  fix/99-lost  ").row), "a moved repository was taken for another one, or only git's error is shown");
    assert.ok(pw.disk.has(lost.path.toLowerCase()), "a worktree whose repository was moved was removed");
    const named = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(named.status, 1, named.out);
    assert.match(named.out, /another repository uses this directory now.*nothing was touched/);
    assert.ok(!pw.removed.includes("fix/98-taken") && !pw.unlinked.some((p) => same(p, t.path)), "the other repository's worktree was touched");
  });
  await step("--remove refuses the worktrees root and a directory holding worktrees", async () => {
    await refusedRemove("root", () => ROOT, /is not under/);
    await refusedRemove("holder", () => R("impower.worktrees/fix"), /holds another worktree/);
  });
  await step("--remove refuses an interrupted probe's directory", () => refusedRemove("probe", () => R("impower.worktrees/fix/32-probe-taken.removing"), /rename it back by hand instead/));
  await step("--remove refuses a missing directory", async () => {
    await refusedRemove("gone", () => R("impower.worktrees/fix/99-never"), /does not exist/);
    await refusedRemove("record only", (pw) => treeOf(pw, "fix/20-missing").path, /already gone and git still holds its record/);
  });
  await step("--remove refuses a path inside a registered worktree, whatever its tracked state, so no uncommitted work is cut out", async () => {
    await refusedRemove("subdirectory", (pw) => path.join(treeOf(pw, "fix/3-dirty").path, "src"), /is inside the worktree .*3-dirty; name the worktree itself/);
    await refusedRemove("node_modules", (pw) => path.join(treeOf(pw, "fix/5-open").path, "node_modules"), /is inside the worktree .*5-open/);
    await refusedRemove("git dir", (pw) => path.join(treeOf(pw, "fix/5-open").path, ".git"), /is inside the worktree .*5-open/);
  });
  await step("--remove refuses a worktree a process holds, found by the rename probe, before it unlinks or deletes anything", () => refusedRemove("held", (pw) => treeOf(pw, "fix/9-held").path, /the directory could not be renamed \(EPERM\)/));
  await step("--remove refuses when an interrupted probe's leftover is beside the tree", () => refusedRemove("probe taken", (pw) => treeOf(pw, "fix/32-probe-taken").path, /\.removing already exists, which is what an interrupted run leaves beside a worktree/));
  await step("--remove reports a probe that could not be renamed back as failed and records it", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/43-rename-back-fails");
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^failed\s+.*43-rename-back-fails\s+.*could not be renamed back \(EPERM\); rename it back by hand/m);
    assert.deepEqual(pw.unlinked, []);
    assert.deepEqual(pw.removed, []);
    assert.deepEqual(pw.log.map((l) => JSON.parse(l).decision), ["removing", "failed"]);
  });
  await step("--remove does not count the shells that ran it, whose command lines name the path they were typed with", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/5-open");
    Object.assign(pw.processes.find((p) => p.pid === SELF_PID), { ppid: 90, age: 1_000 });
    pw.processes.push({ pid: 90, ppid: 80, age: 5_000, name: "bash.exe", cmd: `bash -c "node clean-worktrees.mjs --apply --root ${MAIN} --remove ${t.path}"` });
    pw.processes.push({ pid: 80, ppid: 1, age: 9_000, name: "bash.exe", cmd: `"C:/Program Files/Git/bin/bash.exe" -c "cd ${t.path} && node clean-worktrees.mjs --remove ${t.path}"` });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(pw.removed, ["fix/5-open"]);
  });
  await step("--remove still counts a process outside its own ancestry that names the path", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/5-open");
    Object.assign(pw.processes.find((p) => p.pid === SELF_PID), { ppid: 90, age: 1_000 });
    pw.processes.push({ pid: 90, ppid: 1, age: 5_000, name: "bash.exe", cmd: "bash" });
    pw.processes.push({ pid: 91, ppid: 1, age: 5_000, name: "code.exe", cmd: `code ${t.path}` });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /its path is on the command line of pid 91 \(code\.exe\)/);
    assert.deepEqual(pw.removed, []);
  });
  await step("--remove follows the parent pids only while each parent is older than its child, so a recycled pid is not an ancestor", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/5-open");
    Object.assign(pw.processes.find((p) => p.pid === SELF_PID), { ppid: 90, age: 1_000 });
    pw.processes.push({ pid: 90, ppid: 80, age: 5_000, name: "cmd.exe", cmd: `cmd /c node clean-worktrees.mjs --apply --root ${MAIN} --remove ${t.path}` });
    pw.processes.push({ pid: 80, ppid: 1, age: 100, name: "node.exe", cmd: `node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root ${MAIN} --remove ${t.path}` });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /its path is on the command line of pid 80 \(node\.exe\)/);
    assert.deepEqual(pw.removed, []);
  });
  await step("--remove counts an ancestor that names the path without running the script, such as an editor whose terminal ran it", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/5-open");
    Object.assign(pw.processes.find((p) => p.pid === SELF_PID), { ppid: 90, age: 1_000 });
    pw.processes.push({ pid: 90, ppid: 80, age: 5_000, name: "bash.exe", cmd: `bash -c "node clean-worktrees.mjs --remove ${t.path}"` });
    pw.processes.push({ pid: 80, ppid: 1, age: 9_000, name: "code.exe", cmd: `code ${t.path}` });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /its path is on the command line of pid 80 \(code\.exe\)/);
    assert.deepEqual(pw.removed, []);
  });
  await step("--remove tells the script's own command line by its file name and option, not by a word a worktree's path can hold", async () => {
    const pw = makeWorld();
    const live = { path: R("impower.worktrees/fix/1068-clean-worktrees-recycled-pids"), head: "c68", branch: "fix/1068-clean-worktrees-recycled-pids", own: 1, unpushed: 0, remote: true, remoteAhead: 1, size: 1 * GB };
    pw.trees.push(live);
    pw.branches.add(live.branch);
    pw.disk.set(live.path.toLowerCase(), { size: live.size, tree: live });
    Object.assign(pw.processes.find((p) => p.pid === SELF_PID), { ppid: 90, age: 1_000 });
    pw.processes.push({ pid: 90, ppid: 80, age: 5_000, name: "bash.exe", cmd: `bash -c "node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root ${MAIN} --remove ${live.path}"` });
    pw.processes.push({ pid: 80, ppid: 1, age: 9_000, name: "Code.exe", cmd: `"C:/Program Files/Microsoft VS Code/Code.exe" ${live.path}` });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", live.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /its path is on the command line of pid 80 \(Code\.exe\)/);
    assert.deepEqual(pw.removed, []);
  });
  await step("--remove refuses a target that is itself a link, so it never unlinks what the link points at", () => refusedRemove("link", (pw) => {
    const p = R("impower.worktrees/leftover");
    pw.linkTargets = new Set([p.toLowerCase()]);
    return p;
  }, /is itself a link/));
  await step("--apply prunes a dead record that holds a removable worktree's branch, so the branch deletion is not refused", async () => {
    const pw = makeWorld();
    const broken = pw.trees.find((t) => t.branch === "fix/19-broken");
    broken.missing = true;
    pw.disk.delete(broken.path.toLowerCase());
    for (const s of probeStrays) pw.disk.delete(s.toLowerCase());
    pw.trees.splice(pw.trees.findIndex((t) => t.branch === "fix/41-probe-left"), 1);
    const live = { path: R("impower.worktrees/fix/62-shared"), head: "c62", branch: "fix/62-shared", size: 1 * GB };
    const dead = { path: R("impower.worktrees/fix/63-stale"), head: "c62", branch: "fix/62-shared", prunable: "gitdir file points to non-existent location", missing: true };
    pw.trees.push(live, dead);
    pw.disk.set(live.path.toLowerCase(), { size: live.size, tree: live });
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN);
    assert.ok(pw.branchesDeleted.includes("fix/62-shared"), `the branch a dead record held was not deleted:\n${r.out}`);
    assert.match(r.out, /^removed\s+impower\.worktrees.fix.62-shared\s/m);
  });
  await step("a removal git stopped part-way deletes nothing more, stays listed with the command that finishes it, and goes by name with the .git git left", async () => {
    const at = R("impower.worktrees/fix/108-stopped");
    const record = path.join(MAIN, ".git", "worktrees", "108-stopped");
    const world = ({ live = false, ...fails }) => {
      const pw = makeWorld();
      addTree(pw, { path: at, branch: "fix/108-stopped", size: 2 * GB, ...fails });
      const { exists, readFile } = pw.deps;
      pw.deps.exists = (p) => (same(p, path.join(at, ".git")) ? pw.disk.has(at.toLowerCase()) : exists(p));
      pw.deps.readFile = (p) => (same(p, path.join(at, ".git")) ? `gitdir: ${record}\n` : readFile(p));
      pw.deps.lstat = (p) => {
        if (same(p, record) ? live : pw.deps.exists(p)) return {};
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      };
      return pw;
    };
    const stopped = async (names = [], { live = false } = {}) => {
      const pw = world({ live, blockedFirst: true });
      const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, ...names);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /^failed\s+.*108-stopped\s.*stopped part-way.*2\.0 GB remain there and nothing more was removed; once nothing holds it, `--apply --root <main> --remove <path>` deletes it/m);
      assert.equal(pw.disk.get(at.toLowerCase())?.size, 2 * GB, "more was deleted after git stopped part-way");
      assert.ok(pw.branches.has("fix/108-stopped"), "the branch of a directory still there was deleted");
      return pw;
    };
    const finish = (pw) => run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", at);
    for (const names of [[], ["--remove", at]]) {
      const pw = await stopped(names);
      expectRows((await run(mainFn, pw, MAIN)).out, [[rel(at), "keep", "(not a worktree)", "2.0 GB", "failed to remove it (git worktree remove stopped part-way", FINISH_BY_NAME]]);
      const done = await finish(pw);
      assert.equal(done.status, 0, done.out);
      assert.ok(!pw.disk.has(at.toLowerCase()), "the leftover could not be finished by name");
      const held = world({ leaves: "held" });
      const reported = await run(mainFn, held, MAIN, "--apply", "--root", MAIN, ...names);
      assert.equal(reported.status, 1, reported.out);
      assert.ok(reported.out.includes("reported success but left") && reported.out.includes(FINISH_BY_NAME), reported.out);
      held.disk.get(at.toLowerCase()).gutted = false;
      const cleared = await finish(held);
      assert.equal(cleared.status, 0, cleared.out);
      assert.ok(!held.disk.has(at.toLowerCase()), "a directory git left while reporting success could not be finished by name");
    }
    const taken = await stopped([], { live: true });
    assert.match((await finish(taken)).out, /holds a \.git but is not a registered worktree/);
    const undropped = await stopped();
    undropped.log = undropped.log.map((line) => JSON.stringify({ ...JSON.parse(line), dropped: undefined }));
    assert.match((await finish(undropped)).out, /holds a \.git but is not a registered worktree/);
    for (const pw of [taken, undropped]) assert.ok(pw.disk.has(at.toLowerCase()), "a directory whose .git may be in use was deleted");
  });
  await step("--remove reports a removal git could not finish as failed, with what remains", async () => {
    const pw = makeWorld();
    const t = treeOf(pw, "fix/14-grabbed");
    const r = await run(mainFn, pw, MAIN, "--apply", "--root", MAIN, "--remove", t.path);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^failed\s+.*14-grabbed\s+.*stopped part-way.*1\.5 GB remain there and nothing more was removed; once nothing holds it, `--apply --root <main> --remove <path>` deletes it/m);
    assert.deepEqual(pw.branchesDeleted, []);
    assert.equal(JSON.parse(pw.log.at(-1)).decision, "failed");
  });
}
const rows = (out) => out.split(/\r?\n/).filter((l) => /^(keep|remove|kept|removed|failed)\s/.test(l)).length;

const stepNames = [];
await worldChecks(main, (name, err) => {
  stepNames.push(name);
  return check(name, () => (err ? Promise.reject(err) : undefined));
});
const alone = new Map();
const passesAlone = async (name) => {
  if (!alone.has(name)) {
    let passed = false;
    await worldChecks(main, (_, err) => (passed = !err), (n) => n === name);
    alone.set(name, passed);
  }
  return alone.get(name);
};

const source = fs.readFileSync(SCRIPT, "utf8");
const controls = fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-controls-"));
const brokenCopy = async (label, cuts) => {
  let text = source.replace('"../drive-web-editor/session-dir.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "drive-web-editor", "session-dir.mjs")).href));
  text = text.replace('"../drive-web-editor/scratch-locations.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "drive-web-editor", "scratch-locations.mjs")).href));
  text = text.replace('"../../../scripts/test-suite-process.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "..", "scripts", "test-suite-process.mjs")).href));
  text = text.replace('"../drive-web-editor/worktree-temp.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "drive-web-editor", "worktree-temp.mjs")).href));
  text = text.replace('"../../repos.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "repos.mjs")).href));
  text = text.replace('"../../scripts/review-job-root.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "scripts", "review-job-root.mjs")).href));
  text = text.replace('"../../scripts/writer-job-root.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "scripts", "writer-job-root.mjs")).href));
  text = text.replace('"../../../scripts/reviewer-slots.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "..", "scripts", "reviewer-slots.mjs")).href));
  text = text.replace('"./after-merge-records.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "after-merge-records.mjs")).href));
  text = text.replace('"./apply-lock.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "apply-lock.mjs")).href));
  text = text.replace('"../../scripts/link-safe-removal.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "..", "..", "scripts", "link-safe-removal.mjs")).href));
  text = text.replace('"./launcher-leftovers.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "launcher-leftovers.mjs")).href));
  text = text.replace('"./record-folder.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "record-folder.mjs")).href));
  text = text.replace('"./run-identity.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "run-identity.mjs")).href));
  text = text.replace('"./run-limit.mjs"', () => JSON.stringify(pathToFileURL(path.join(here, "run-limit.mjs")).href));
  for (const name of ["killed-removal.mjs", "tree-scan.mjs", "kept-sizes.mjs"]) text = text.replace(`"./${name}"`, () => JSON.stringify(pathToFileURL(path.join(here, name)).href));
  for (const [needle, replacement] of cuts) {
    assert.ok(text.includes(needle), `the fixture was not built: the script no longer contains ${JSON.stringify(needle)}`);
    text = text.replace(needle, () => replacement);
  }
  const copy = path.join(controls, `${label.replace(/\W+/g, "-")}.mjs`);
  fs.writeFileSync(copy, text);
  return (await import(pathToFileURL(copy))).main;
};
async function withTwoClones(label, mainFn, body) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-own-")));
  console.log(`Scratch repositories for ${label}: ${base}`);
  const temp = path.join(base, "temp");
  const mine = path.join(base, "mine");
  const second = path.join(base, "second-clone");
  const trees = path.join(base, "other-disk", "feat");
  fs.mkdirSync(temp);
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
    return r.stdout.trim();
  };
  const gh = (args) => (/\/issues\/\d+$/.test(args[1]) ? { status: 0, out: "closed", err: "" } : { status: 1, out: "", err: "no such request" });
  const deps = {
    ...liveDeps, tmpdir: () => temp, reviewerSlotRoot: () => path.join(base, "slots"), driverHome: () => path.join(base, "driver"), processes: () => ({ ok: true, list: [] }),
    exec: (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest)),
    execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
  };
  const cleanupWith = async (run, cwd, ...argv) => {
    const lines = [];
    try {
      const status = await run(argv, { ...deps, cwd: () => cwd, log: (...a) => lines.push(a.join(" ")) });
      return { status, out: lines.join("\n") };
    } catch (err) {
      return { status: 1, out: `${lines.join("\n")}\nERROR: ${err.message}` };
    }
  };
  const cleanupIn = (cwd, ...argv) => cleanupWith(mainFn, cwd, ...argv);
  try {
    git(base, "init", "-q", "--bare", "origin.git");
    git(base, "init", "-q", "mine");
    git(mine, "remote", "add", "origin", path.join(base, "origin.git"));
    git(mine, "commit", "-q", "--allow-empty", "-m", "one");
    git(mine, "push", "-q", "-u", "origin", "main");
    git(path.join(base, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
    git(mine, "remote", "set-head", "origin", "--auto");
    git(base, "clone", "-q", "origin.git", "second-clone");
    await body({ cleanupWith, base, temp, mine, second, trees, git, cleanupIn });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}
const buildSessions = async ({ temp, mine, second, trees, git, cleanupIn }) => {
  const session = (issue, worktree) => {
    const dir = path.join(temp, "claude", "0123456789abcdef", `session-${issue}`, "scratchpad", `writer-${issue}-x`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ issue, worktree }));
    return dir;
  };
  const done = path.join(session(50, mine), "feat", "50-done");
  git(mine, "worktree", "add", "-q", "-b", "feat/50-done", done, "origin/main");
  git(done, "commit", "-q", "--allow-empty", "-m", "50-done");
  git(mine, "merge", "-q", "--no-ff", "-m", "Merge 50-done", "feat/50-done");
  git(mine, "push", "-q", "origin", "main");
  for (const name of ["31-registered", "32-removed", "33-pruned", "34-taken", "53-plain"]) git(mine, "worktree", "add", "-q", "-b", `feat/${name}`, path.join(trees, name), "origin/main");
  for (const name of ["32-removed", "34-taken", "53-plain"]) assert.equal((await cleanupIn(mine, "--apply", "--root", mine, "--remove", path.join(trees, name))).status, 0, `the fixture was not built: ${name} is still there`);
  fs.rmSync(path.join(trees, "33-pruned"), { recursive: true });
  fs.mkdirSync(path.join(trees, "53-plain"));
  git(second, "worktree", "add", "-q", "-b", "feat/34-taken", path.join(trees, "34-taken"), "origin/main");
  const root = `${mine}.worktrees`;
  const within31 = path.join(trees, "31-registered", ".claude", "worktrees");
  fs.appendFileSync(path.join(mine, ".git", "info", "exclude"), ".claude\n");
  git(second, "worktree", "add", "-q", "--detach", path.join(within31, "36-guest"), "origin/main");
  git(second, "worktree", "add", "-q", "--detach", path.join(root, "37-theirs"), "origin/main");
  git(second, "clone", "-q", path.join(second, "..", "origin.git"), path.join(root, "38-clone"));
  const ours = [session(31, path.join(trees, "31-registered")), session(32, path.join(trees, "32-removed")), session(33, path.join(trees, "33-pruned")), session(39, path.join(within31, "39-gone")), session(40, path.join(root, "feat", "40-gone")), session(57, path.join(root, "..feat", "57-gone")), session(41, path.join(mine, "41-gone"))];
  const inScratch = (issue, name) => path.join(session(issue, mine), name);
  const compare = inScratch(42, "compare");
  git(mine, "worktree", "add", "-q", "--detach", compare, "origin/main");
  const serve = (repo, linked) => {
    git(temp, "init", "-q", repo);
    git(repo, "fetch", "-q", path.join(second, "..", "origin.git"), "main:seed");
    git(repo, "worktree", "add", "-q", "-b", "work", linked, "seed");
  };
  const far = path.join(trees, "43-far");
  serve(inScratch(43, "repo"), far);
  const whole = inScratch(44, "repo");
  serve(whole, path.join(path.dirname(whole), "linked"));
  const bare = inScratch(46, "bare.git");
  git(temp, "init", "-q", "--bare", bare);
  git(bare, "fetch", "-q", path.join(second, "..", "origin.git"), "main:seed");
  const copy = inScratch(52, "copy");
  fs.cpSync(compare, copy, { recursive: true });
  const moved = inScratch(45, "moved");
  git(mine, "worktree", "add", "-q", "-b", "feat/45-moved", path.join(trees, "45-moved"), "origin/main");
  fs.renameSync(path.join(trees, "45-moved"), moved);
  git(second, "worktree", "add", "-q", "--detach", path.join(trees, "45-moved"), "origin/main");
  const link = (from, to) => fs.symlinkSync(to, from, WIN ? "junction" : "dir");
  git(temp, "init", "-q", path.join(trees, "49-repo"));
  const tree = inScratch(49, "tree");
  fs.mkdirSync(tree);
  link(path.join(tree, ".git"), path.join(trees, "49-repo", ".git"));
  const pad = path.dirname(session(54, mine));
  const scratchpad = (issue) => path.dirname(path.join(temp, "claude", "0123456789abcdef", `session-${issue}`, "scratchpad", "x"));
  const [listedPad, barePad] = [55, 56].map(scratchpad);
  git(mine, "worktree", "add", "-q", "--detach", listedPad, "origin/main");
  git(temp, "init", "-q", "--bare", barePad);
  git(barePad, "fetch", "-q", path.join(second, "..", "origin.git"), "main:seed");
  const farFromPad = path.join(trees, "56-far");
  git(barePad, "worktree", "add", "-q", "-b", "work", farFromPad, "seed");
  ours.push(session(50, mine), session(54, mine), session(55, mine), session(56, mine));
  const [asListed, asCopy] = ["launch-54-base", "launch-54-copy"].map((name) => path.join(pad, name));
  git(mine, "worktree", "add", "-q", "--detach", asListed, "origin/main");
  fs.cpSync(asListed, asCopy, { recursive: true });
  const suite = path.join(mine, ".git", "test-suites", "63-suite");
  const driver = path.join(mine, "..", "driver", "64-driver");
  const elsewhere = [path.join(mine, ".tmp", "redgreen-61", "inner"), path.join(suite, "inner"), path.join(driver, "session", "inner")];
  const snapshot = path.join(mine, ".tmp", "redgreen-62");
  for (const at of [...elsewhere, snapshot]) git(mine, "worktree", "add", "-q", "--detach", at, "origin/main");
  fs.writeFileSync(path.join(suite, "run.json"), JSON.stringify({ active: false, attempts: [] }));
  const unsaved = [compare, copy, far, moved, tree, asListed, asCopy, snapshot, listedPad, farFromPad, ...elsewhere];
  for (const at of unsaved) fs.writeFileSync(path.join(at, "unsaved.txt"), "work\n");
  const [listed, aRepo, listedItself, repoItself] = ["it holds another worktree (", "it holds a .git at ", "it is itself a worktree git lists", "it is itself a repository or a worktree of one"];
  const holding = [[42, listed], [43, aRepo], [44, aRepo], [45, aRepo], [46, "it holds a repository at "], [49, aRepo], [52, aRepo]].map(([issue, phrase]) => [session(issue, mine), phrase]);
  holding.push([asListed, listedItself], [asCopy, repoItself], [snapshot, listedItself], ...[path.dirname(elsewhere[0]), suite, driver].map((dir) => [dir, listed]));
  for (const [pad, phrase] of [[listedPad, listedItself], [barePad, repoItself]]) holding.push([path.join(pad, `(${fs.readdirSync(pad, { withFileTypes: true }).filter((e) => e.isFile()).length}`), phrase]);
  const daysAgo = new Date(Date.now() - 3 * 86_400_000);
  for (const dir of [snapshot, path.dirname(elsewhere[0]), driver, path.join(driver, "session")]) fs.utimesSync(dir, daysAgo, daysAgo);
  const theirs = [session(34, path.join(trees, "34-taken")), session(35, path.join(trees, "35-unknown")), session(36, path.join(within31, "36-guest")), session(37, path.join(root, "37-theirs")), session(38, path.join(root, "38-clone", "src")), session(53, path.join(trees, "53-plain"))];
  return { ours, theirs, holding, unsaved, working: [compare, far, asListed, snapshot, listedPad, farFromPad, ...elsewhere] };
};
const rowEnd = (dir) => (path.basename(dir).startsWith("(") ? dir.split(path.sep).slice(-3).join(path.sep) : path.basename(dir));
const judgeSessions = ({ out }, { ours, theirs, holding }, goes, stays) => {
  const rowOf = (dir) => out.split(/\r?\n/).findLast((l) => l.split(/\s+/)[1]?.endsWith(rowEnd(dir))) ?? "";
  for (const [dir, phrase] of holding) {
    const row = rowOf(dir);
    assert.ok(row.startsWith(stays) && row.includes(phrase), `${rowEnd(dir)}, which holds what something else needs: expected ${stays} and '${phrase}': ${row}`);
  }
  for (const dir of ours) assert.equal(rowOf(dir).split(/\s+/)[0], goes, `${path.basename(dir)}, whose worktree is or was this repository's:\n${out}`);
  for (const dir of theirs) assert.ok(!out.includes(path.basename(dir)), `${path.basename(dir)}, whose worktree is not this repository's, was listed:\n${out}`);
};
const sessionsOfOwnWorktrees = (mainFn) => withTwoClones("session ownership", mainFn, async (w) => {
  const { mine, git, cleanupIn } = w;
  const built = await buildSessions(w);
  const { ours, theirs, unsaved, working } = built;
  judgeSessions(await cleanupIn(mine), built, "remove", "keep");
  judgeSessions(await cleanupIn(mine, "--apply", "--root", mine), built, "removed", "kept");
  for (const at of unsaved) assert.ok(fs.existsSync(path.join(at, "unsaved.txt")), `${at} was removed`);
  for (const at of working) assert.match(git(at, "status", "--porcelain"), /^\?\? unsaved\.txt$/m, `${at} lost its repository`);
  for (const dir of ours) assert.ok(!fs.existsSync(dir), `${path.basename(dir)} survived`);
  for (const dir of theirs) assert.ok(fs.existsSync(path.join(dir, "owner.json")), `${path.basename(dir)} was removed`);
});
await check("on real repositories, a worktree another clone took over, one whose repository moved, one in a job folder behind a link and one that holds another behind a link are kept, and nothing of the other clone is run or changed", () => withTwoClones("worktree ownership", main, async ({ base, mine, second, trees, git, cleanupIn }) => {
  const apply = ["--apply", "--root", mine];
  const link = (from, to) => fs.symlinkSync(to, from, WIN ? "junction" : "dir");
  const taken = path.join(trees, "98-taken");
  const loose = path.join(`${mine}.worktrees`, "97-detached");
  for (const [at, ...how] of [[taken, "-b", "feat/98-taken"], [loose, "--detach"]]) {
    git(mine, "worktree", "add", "-q", ...how, at, "origin/main");
    fs.rmSync(at, { recursive: true });
    git(second, "worktree", "add", "-q", ...how, at, "origin/main");
  }
  const ran = path.join(base, "driver-ran");
  const driver = path.join(taken, ".agents", "skills", "drive-web-editor");
  fs.mkdirSync(driver, { recursive: true });
  fs.writeFileSync(path.join(driver, "driver.mjs"), `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(ran)}, "ran");\nconsole.log("down (no state file)");\n`);
  fs.writeFileSync(path.join(driver, ".state.json"), "{}");
  const theirLink = path.join(taken, "linked");
  link(theirLink, driver);
  const jobs = path.join(`${mine}.worktrees`, "jobs");
  const inJob = path.join(jobs, "pr-1", "fix", "10-in-job");
  fs.mkdirSync(jobs, { recursive: true });
  link(`${mine}.review-jobs`, jobs);
  const early = path.join(base, "early");
  const outer = path.join(early, "fix", "96-outer");
  for (const [at, branch] of [[inJob, "fix/10-in-job"], [outer, "fix/96-outer"]]) {
    git(mine, "worktree", "add", "-q", "-b", branch, at, "origin/main");
    git(at, "commit", "-q", "--allow-empty", "-m", branch);
    git(mine, "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch);
  }
  git(mine, "push", "-q", "origin", "main");
  fs.renameSync(early, path.join(base, "late"));
  link(early, path.join(base, "late"));
  fs.appendFileSync(path.join(mine, ".git", "info", "exclude"), ".claude\n");
  const inner = path.join(outer, ".claude", "worktrees", "inner");
  git(mine, "worktree", "add", "-q", "-b", "claude/inner", inner, "origin/main");
  fs.writeFileSync(path.join(inner, "unsaved.txt"), "work\n");
  const mover = path.join(trees, "94-mover");
  const place = path.join(trees, "95-place");
  for (const [at, branch] of [[mover, "feat/94-mover"], [place, "feat/95-place"]]) git(mine, "worktree", "add", "-q", "-b", branch, at, "origin/main");
  fs.writeFileSync(path.join(mover, "staged.txt"), "work\n");
  git(mover, "add", "staged.txt");
  fs.rmSync(place, { recursive: true });
  fs.renameSync(mover, place);
  const renamed = path.join(trees, "91-renamed");
  git(mine, "worktree", "add", "-q", "-b", "feat/91-before", path.join(trees, "91-before"), "origin/main");
  fs.renameSync(path.join(trees, "91-before"), renamed);
  const around = path.join(trees, "88-around");
  const inside = path.join(around, ".claude", "worktrees", "87-inside");
  for (const [at, branch] of [[around, "feat/88-around"], [path.join(trees, "87-inside"), "feat/87-inside"]]) {
    git(mine, "worktree", "add", "-q", "-b", branch, at, "origin/main");
    git(at, "commit", "-q", "--allow-empty", "-m", branch);
    git(mine, "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch);
  }
  git(mine, "push", "-q", "origin", "main");
  fs.mkdirSync(path.dirname(inside), { recursive: true });
  fs.renameSync(path.join(trees, "87-inside"), inside);
  const host = path.join(trees, "85-host");
  const guest = path.join(host, ".claude", "worktrees", "guest");
  git(mine, "worktree", "add", "-q", "-b", "feat/85-host", host, "origin/main");
  git(host, "commit", "-q", "--allow-empty", "-m", "feat/85-host");
  git(mine, "merge", "-q", "--no-ff", "-m", "Merge feat/85-host", "feat/85-host");
  git(mine, "push", "-q", "origin", "main");
  git(second, "worktree", "add", "-q", "-b", "claude/guest", guest, "origin/main");
  fs.writeFileSync(path.join(guest, "unsaved.txt"), "work\n");
  const twin = path.join(base, "one", "feat", "90-twin");
  const other = path.join(base, "two", "feat", "90-twin");
  const twinRan = path.join(base, "driver-90-ran");
  for (const [at, branch] of [[twin, "feat/90-twin"], [other, "feat/89-other"]]) git(mine, "worktree", "add", "-q", "-b", branch, at, "origin/main");
  fs.mkdirSync(path.join(other, ".agents", "skills", "drive-web-editor"), { recursive: true });
  fs.writeFileSync(path.join(other, ".agents", "skills", "drive-web-editor", "driver.mjs"), `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(twinRan)}, "ran");\n`);
  fs.writeFileSync(path.join(other, ".agents", "skills", "drive-web-editor", ".state.json"), "{}");
  const twinLink = path.join(other, "linked");
  link(twinLink, mine);
  fs.rmSync(path.join(base, "one"), { recursive: true });
  link(path.join(base, "one"), path.join(base, "two"));
  const ownLink = path.join(place, "linked");
  fs.appendFileSync(path.join(mine, ".git", "info", "exclude"), "linked\n");
  link(ownLink, mine);
  const linked = path.join(trees, "93-linked");
  git(mine, "worktree", "add", "-q", "-b", "feat/93-linked", linked, "origin/main");
  fs.renameSync(linked, path.join(base, "linked-tree"));
  link(linked, path.join(base, "linked-tree"));
  const headless = path.join(trees, "92-no-git");
  const inHeadless = path.join(headless, ".agents", "skills", "drive-web-editor");
  const lost = path.join(trees, "99-lost");
  git(mine, "worktree", "add", "-q", "-b", "feat/99-lost", lost, "origin/main");

  const rowOf = (out, name) => out.split(/\r?\n/).find((l) => l.split(/\s+/)[1]?.endsWith(name)) ?? "";
  const expected = [["98-taken", "so another repository uses this directory now"], ["97-detached", "so another repository uses this directory now"], ["10-in-job", "review-jobs, where it goes with its job"], ["96-outer", "it holds another worktree ("], ["95-place", "its .git names the record of another worktree of this repository"], ["94-mover", "95-place now; move it back by hand"], ["91-before", "91-renamed now; move it back by hand"], ["88-around", "87-inside, a worktree of this repository that git does not list there"], ["87-inside", "87-inside now; move it back by hand"], ["85-host", "guest, a worktree of another repository (its .git names "], [path.join("one", "feat", "90-twin"), "git lists 2 worktrees in this one directory ("], [path.join("two", "feat", "90-twin"), "git lists 2 worktrees in this one directory ("], ["93-linked", "its path is itself a link"]];
  for (const [argv, word] of [[[], "keep"], [apply, "kept"]]) {
    const r = await cleanupIn(mine, ...argv);
    for (const [name, phrase] of expected) {
      assert.ok(rowOf(r.out, name).startsWith(word) && rowOf(r.out, name).includes(phrase), `${name}: expected ${word} and '${phrase}':\n${r.out}`);
    }
    for (const name of ["98-taken", "97-detached"]) assert.ok(rowOf(r.out, name).endsWith("would take the directory from the other repository"), `the row judges the other repository's tree: ${rowOf(r.out, name)}`);
  }
  for (const [at, phrase] of [[taken, /another repository uses this directory now/], [loose, /another repository uses this directory now/], [inJob, /review-jobs, where it goes with its job/], [outer, /holds another worktree/], [place, /the record of another worktree of this repository, .*94-mover, .*nothing was touched/], [linked, /its path is itself a link.*nothing was touched/], [mover, /the directory of .*94-mover is .*95-place now; move it back by hand; nothing was touched/], [twin, /git lists 2 worktrees in this one directory .*nothing was touched/], [other, /git lists 2 worktrees in this one directory .*nothing was touched/]]) {
    const r = await cleanupIn(mine, ...apply, "--remove", at);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, phrase);
  }
  assert.ok(!fs.existsSync(ran), "the other repository's driver was run");
  assert.ok(!fs.existsSync(twinRan), "a driver was run in a directory two worktrees share");
  for (const at of [theirLink, ownLink, linked, twinLink]) assert.ok(fs.lstatSync(at).isSymbolicLink(), `the link ${at} was removed`);
  assert.match(git(mine, "worktree", "list"), /93-linked/, "the record of a worktree behind a link was dropped");

  fs.unlinkSync(ownLink);
  fs.renameSync(place, mover);
  assert.match(git(mover, "status", "--porcelain"), /^A  staged\.txt$/m, "the staged work of a worktree moved back by hand is lost");
  fs.renameSync(renamed, path.join(trees, "91-before"));
  const back = parseWorktreeList(git(mine, "worktree", "list", "--porcelain")).find((e) => e.branch === "feat/91-before");
  assert.equal(back.prunable, null, "a moved worktree is not whole once it is moved back");

  const ran92 = path.join(base, "driver-92-ran");
  git(mine, "worktree", "add", "-q", "-b", "feat/92-no-git", headless, "origin/main");
  fs.mkdirSync(inHeadless, { recursive: true });
  fs.writeFileSync(path.join(inHeadless, "driver.mjs"), `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(ran92)}, "ran");\n`);
  const listed = (p) => parseWorktreeList(git(mine, "worktree", "list", "--porcelain")).find((e) => path.resolve(e.path) === p);
  const [entry92, entry98] = [headless, taken].map(listed);
  fs.rmSync(path.join(headless, ".git"));
  const ctx = { mainRoot: mine, root: `${mine}.worktrees`, defaultBranches: new Set(["main"]), firstParent: new Set(), processes: { ok: true, list: [] } };
  const quiet = { ...liveDeps, exec: (cmd, args, cwd, t) => (cwd === mine ? liveDeps.exec(cmd, args, cwd, t) : assert.fail(`${cmd} ${args.join(" ")} ran in ${cwd}`)) };
  for (const [e, why] of [[entry92, /^its \.git is gone$/], [entry98, /^its \.git names .*so another repository uses this directory now/]]) {
    const facts = gatherFacts(e, ctx, quiet);
    assert.match(facts.elsewhere, why);
    assert.equal(classify(e, facts).reasons.length, 1);
  }
  assert.ok(!fs.existsSync(ran92), "a driver in a directory without its .git was run");
  for (const at of [path.join(loose, ".git"), path.join(inJob, ".git"), path.join(inner, "unsaved.txt"), path.join(guest, "unsaved.txt")]) assert.ok(fs.existsSync(at), `${at} is gone`);

  const moved = path.join(base, "mine-moved");
  fs.renameSync(mine, moved);
  const r = await cleanupIn(moved);
  assert.match(rowOf(r.out, "99-lost"), /^keep\s.*its \.git names .*99-lost, which is gone; if this repository was moved, `git worktree repair` in the main checkout corrects it/, r.out);
}));
await check("on real repositories, a worktree moved by hand keeps its record, branch and staged work through --apply, whichever place the run looks at it is in", () => withTwoClones("moved worktrees", main, async ({ mine, trees, git, cleanupIn }) => {
  const root = `${mine}.worktrees`;
  fs.appendFileSync(path.join(mine, ".git", "info", "exclude"), ".claude\n");
  const around = path.join(trees, "fix", "88-around");
  const aroundInRoot = path.join(root, "fix", "86-around");
  for (const at of [around, aroundInRoot]) git(mine, "worktree", "add", "-q", "-b", `fix/${path.basename(at)}`, at, "origin/main");
  for (const [from, to] of [
    [path.join(trees, "fix", "70-kept-inside"), path.join(around, ".claude", "worktrees", "70-kept-inside")],
    [path.join(root, "fix", "71-in-folder"), path.join(aroundInRoot, "71-in-folder")],
    [path.join(trees, "fix", "72-suffix"), path.join(trees, "fix", "72-backup.removing")],
    [path.join(trees, "fix", "73-before"), path.join(trees, "fix", "73-renamed")],
    [path.join(trees, "fix", "74-to-root"), path.join(root, "a", "b", "74-to-root")],
  ]) {
    const name = path.basename(from);
    git(mine, "worktree", "add", "-q", "-b", `fix/${name}`, from, "origin/main");
    fs.writeFileSync(path.join(from, "staged.txt"), "work\n");
    git(from, "add", "staged.txt");
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    const r = await cleanupIn(mine, "--apply", "--root", mine);
    assert.ok(r.out.includes(`${to} is the directory of the dead record ${from}; move it back by hand first`), `${name}:\n${r.out}`);
    fs.renameSync(to, from);
    assert.match(git(from, "status", "--porcelain", "--branch"), new RegExp(`^## fix/${name}\\b[^]*^A  staged\\.txt$`, "m"), `${name} is not whole once it is moved back`);
  }
}));
const repositoriesInWorktrees = (mainFn) => withTwoClones("inner repositories", mainFn, async ({ base, mine, trees, git, cleanupIn }) => {
  fs.appendFileSync(path.join(mine, ".git", "info", "exclude"), ".tmp\n");
  const apply = ["--apply", "--root", mine];
  const made = [["60-plain", "outside"], ["61-bare", "outside"], ["62-inside", "inside"], ["63-locked", "outside"], ["64-separate", "outside"], ["65-both", "inside"]].map(([name, where]) => {
    const at = path.join(trees, name);
    git(mine, "worktree", "add", "-q", "-b", `feat/${name}`, at, "origin/main");
    git(at, "commit", "-q", "--allow-empty", "-m", name);
    git(mine, "merge", "-q", "--no-ff", "-m", `Merge ${name}`, `feat/${name}`);
    const repo = path.join(at, ".tmp", "scratch");
    const linked = where === "inside" ? path.join(at, ".tmp", "linked") : path.join(base, "far", name);
    if (["64-separate", "65-both"].includes(name)) {
      fs.mkdirSync(path.dirname(repo));
      git(base, "init", "-q", `--separate-git-dir=${repo}`, linked);
    } else {
      fs.mkdirSync(repo, { recursive: true });
      git(repo, "init", "-q", ...(name === "61-bare" ? ["--bare"] : []));
      git(repo, "fetch", "-q", path.join(base, "origin.git"), "main:seed");
      git(repo, "worktree", "add", "-q", "-b", "work", linked, "seed");
    }
    if (name === "63-locked") git(repo, "worktree", "lock", linked);
    fs.writeFileSync(path.join(linked, "staged.txt"), "work\n");
    git(linked, "add", "staged.txt");
    return { name, at, linked, where };
  });
  git(mine, "push", "-q", "origin", "main");
  const rowOf = (out, name) => out.split(/\r?\n/).find((l) => l.split(/\s+/)[1]?.endsWith(name)) ?? "";
  const outside = made.filter((m) => m.where === "outside");
  const [plain] = outside;
  const inside = made.filter((m) => m.where === "inside");
  const { linked: locked } = made.find((m) => m.name === "63-locked");
  fs.renameSync(locked, `${locked}-disconnected`);
  const dry = await cleanupIn(mine);
  for (const m of inside) assert.match(rowOf(dry.out, m.name), /^remove\s/, dry.out);
  const done = await cleanupIn(mine, ...apply);
  for (const m of inside) assert.match(rowOf(done.out, m.name), /^removed\s/, done.out);
  for (const m of outside) {
    for (const [r, word] of [[dry, "keep"], [done, "kept"]]) assert.ok(rowOf(r.out, m.name).startsWith(word) && / (is outside|is nowhere in) it and would lose its commits; /.test(rowOf(r.out, m.name)), `${m.name}:\n${r.out}`);
    const named = await cleanupIn(mine, ...apply, "--remove", m.at);
    assert.equal(named.status, 1, named.out);
    assert.match(named.out, m.name === "64-separate" ? /whose checkout is nowhere in it and would lose its commits; left for a person; nothing was touched/ : /is outside it and would lose its commits; remove that worktree first; nothing was touched/);
    if (m.linked === locked) fs.renameSync(`${locked}-disconnected`, locked);
    assert.match(git(m.linked, "status", "--porcelain"), /^A  staged\.txt$/m, `${m.linked} lost its repository`);
  }
  fs.rmSync(plain.linked, { recursive: true });
  assert.match(rowOf((await cleanupIn(mine, ...apply)).out, plain.name), /^removed\s/);
});
await check("on real repositories, a worktree that holds the repository of a worktree or checkout outside it stays, bare or not, and goes once that one is gone or where it is inside too", () => repositoriesInWorktrees(main));
await check("a run clears the sessions of the worktrees git lists, the log names as removed or it just pruned, in any folder, and leaves those of a worktree another clone put there since", () => sessionsOfOwnWorktrees(main));
const filesOfARootThatIsAWorktree = (mainFn) => withTwoClones("a worktrees root that is a worktree", mainFn, async ({ mine, git, cleanupIn }) => {
  const root = `${mine}.worktrees`;
  git(mine, "worktree", "add", "-q", "--detach", root, "origin/main");
  const files = [".git", "notes.txt"].map((name) => path.join(root, name));
  fs.writeFileSync(files[1], "work\n");
  const longAgo = new Date(Date.now() - 30 * 86_400_000);
  for (const file of files) fs.utimesSync(file, longAgo, longAgo);
  for (const [argv, word] of [[[], "keep"], [["--apply", "--root", mine], "kept"]]) {
    const { out } = await cleanupIn(mine, ...argv);
    for (const file of files) {
      const row = out.split(/\r?\n/).find((l) => l.split(/\s+/)[1] === path.basename(file)) ?? "";
      assert.ok(row.startsWith(word) && row.includes("the worktrees root cannot be cleaned: it is itself a worktree git lists"), `${path.basename(file)} of a worktrees root that is a worktree:\n${out}`);
    }
  }
  assert.match(git(root, "status", "--porcelain"), /^\?\? notes\.txt$/m);
});
await check("the files of a worktrees root that is itself a worktree stay", () => filesOfARootThatIsAWorktree(main));
const filesInTypeFolders = (mainFn) => withTwoClones("loose files in type folders", mainFn, async ({ mine, git, cleanupWith }) => {
  const at = (...parts) => path.join(`${mine}.worktrees`, ...parts);
  const longAgo = new Date(Date.now() - 30 * 86_400_000);
  const addWorktree = (branch) => git(mine, "worktree", "add", "-q", "-b", branch, at(...branch.split("/")), "origin/main");
  for (const branch of ["docs/2-done", "perf/3-done"]) {
    addWorktree(branch);
    git(at(...branch.split("/")), "commit", "-q", "--allow-empty", "-m", branch);
    git(at(...branch.split("/")), "push", "-q", "origin", "HEAD:main");
    git(mine, "fetch", "-q", "origin");
  }
  for (const branch of ["fix/1-live", "test/4-live"]) addWorktree(branch);
  const going = [["fix", "old.log"], ["docs", "old.log"], ["perf", "old.log"], ["test", "old.log"], ["top.log"]];
  const staying = [[["fix", "young.log"], "under the 24.0 h threshold"], [["fix", "named.log"], "on the command line of pid 77 (node)"]];
  const unlisted = [["fix", "1-live", "inside.log"], ["fix", "husk", "inside.log"], ["perf", "husk", "inside.log"], ["leftover", "inside.log"]];
  for (const parts of [...going, ...staying.map(([parts]) => parts), ...unlisted]) {
    const file = at(...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "log\n");
    if (parts.at(-1) !== "young.log") fs.utimesSync(file, longAgo, longAgo);
  }
  const processes = () => ({ ok: true, list: [{ pid: 77, ppid: 1, name: "node", cmd: `node run.mjs ${at("fix", "named.log")}`, age: 60 }] });
  const run = (argv, deps) => mainFn(argv, { ...deps, processes });
  for (const [argv, gone, kept] of [[[], "remove", "keep"], [["--apply", "--root", mine], "removed", "kept"]]) {
    const { status, out } = await cleanupWith(run, mine, ...argv);
    assert.equal(status, 0, out);
    const rowOf = (parts) => out.split(/\r?\n/).find((l) => l.split(/\s+/)[1] === path.join(...parts)) ?? "";
    for (const parts of going) {
      const row = rowOf(parts);
      assert.ok(row.startsWith(`${gone} `) && row.includes("  4 B  ") && row.includes("last written 720."), `${parts.join("/")} is not listed as going:\n${out}`);
      assert.equal(fs.existsSync(at(...parts)), !argv.length, `${parts.join("/")} after ${argv.join(" ") || "the dry run"}`);
    }
    for (const [parts, why] of staying) {
      const row = rowOf(parts);
      assert.ok(row.startsWith(`${kept} `) && row.includes("  4 B  ") && row.includes(why), `${parts.join("/")} is not listed as staying:\n${out}`);
      assert.ok(fs.existsSync(at(...parts)), `${parts.join("/")} is gone`);
    }
    assert.ok(!out.includes("inside.log"), `a file inside a worktree or another directory is listed as a loose file:\n${out}`);
    for (const parts of unlisted) assert.ok(fs.existsSync(at(...parts)), `${parts.join("/")} is gone`);
    if (argv.length) assert.ok(rowOf(["docs", "old.log"]).includes(`removed the empty docs${path.sep}`), `the row does not say its folder went:\n${out}`);
  }
  assert.ok(!fs.existsSync(at("docs")), "the type folder the removal left empty is still there");
  assert.ok(!fs.existsSync(at("perf", "3-done")), "the fixture was not built: perf/3-done is still there");
  assert.ok(fs.existsSync(at("test", "4-live")), "the worktree beside the removed file is gone");
});
await check("loose files in the type folders go by the worktrees root's rule, and a folder that leaves empty goes too", () => filesInTypeFolders(main));
const filesInFoldersOfARootThatIsAWorktree = (mainFn) => withTwoClones("type folders of a worktrees root that is a worktree", mainFn, async ({ mine, git, cleanupIn }) => {
  const root = `${mine}.worktrees`;
  git(mine, "worktree", "add", "-q", "--detach", root, "origin/main");
  git(mine, "worktree", "add", "-q", "-b", "fix/1-live", path.join(root, "fix", "1-live"), "origin/main");
  const file = path.join(root, "fix", "work.txt");
  const longAgo = new Date(Date.now() - 30 * 86_400_000);
  fs.writeFileSync(file, "work\n");
  fs.utimesSync(file, longAgo, longAgo);
  for (const argv of [[], ["--apply", "--root", mine]]) {
    const { out } = await cleanupIn(mine, ...argv);
    assert.ok(!out.includes("work.txt"), `a file inside a registered worktree is listed as a loose file:\n${out}`);
    assert.ok(fs.existsSync(file), "a file inside a registered worktree is gone");
  }
});
await check("a type folder inside a registered worktree holds no loose files", () => filesInFoldersOfARootThatIsAWorktree(main));
const sessionControl = (label, cuts, name) => check(`control: ${label}`, async () => {
  await assert.rejects(sessionsOfOwnWorktrees(await brokenCopy(label, cuts)), (err) => {
    assert.ok(err.message.includes(name), `the failure does not name ${name}:\n${err.message}`);
    return true;
  });
});
const sessionDryControls = (controls) => withTwoClones("session ownership controls", main, async (w) => {
  let built = null;
  await check("the sessions the controls below share are built", async () => {
    built = await buildSessions(w);
  });
  for (const [label, cuts, name] of controls) await check(`control: ${label}`, async () => {
    assert.ok(built, "the fixture was not built");
    const r = await w.cleanupWith(await brokenCopy(label, cuts), w.mine);
    assert.throws(() => judgeSessions(r, built, "remove", "keep"), (err) => {
      assert.ok(err.message.includes(name), `the failure does not name ${name}:\n${err.message}`);
      return true;
    });
  });
});
const control = async (label, cuts, names) => {
  await check(`control: ${label}`, async () => {
    const failed = [];
    const named = names.map((n) => stepNames.filter((s) => s.startsWith(n)));
    let steps = named.every((found) => found.length) ? new Set(named.flat()) : null;
    for (const name of steps ?? []) if (!(await passesAlone(name))) steps = null;
    const wanted = (name) => (steps ? steps.has(name) : names.some((n) => !failed.join("\n").includes(n)));
    await worldChecks(await brokenCopy(label, cuts), (name, err) => err && failed.push(`${name}\n${err.message}`), wanted);
    const out = failed.join("\n");
    assert.ok(failed.length, "the checks passed against the broken copy");
    for (const name of names) assert.ok(out.includes(name), `the failure does not name ${name}:\n${out}`);
  });
};
try {
  await sessionControl("the records a run pruned are not counted", [["r.pruned ?? (r.worktree ? [r.path] : [])", "r.worktree ? [r.path] : []"]], "writer-33-x, whose worktree is or was this repository's");
  await sessionControl("a run keeps a finished session's folder for a worktree it just removed", [["  ctx.nestingInventory = without(ctx.worktreeInventory, going);\n", "  if (!apply) ctx.nestingInventory = without(ctx.worktreeInventory, going);\n"]], "writer-50-x, whose worktree is or was this repository's");
  await check("control: the files of a worktrees root that is itself a worktree are strays", async () => {
    const broken = await brokenCopy("root-files", [["unless(classifyRootFile(file, deps, ctx, where), () => blocked)", "classifyRootFile(file, deps, ctx, where)"]]);
    await assert.rejects(filesOfARootThatIsAWorktree(broken), /\.git of a worktrees root that is a worktree:/);
  });
  for (const [label, cuts, test, message] of [
    ["the type folders are not looked in", [["...typeFolders(entries, ctx.root, deps.listDirs)", ""]], filesInTypeFolders, /fix\/old\.log is not listed as going/],
    ["the type folders are those left once the worktrees went", [["record, listedAtStart)", "record, branchEntries)"]], filesInTypeFolders, /docs\/old\.log is not listed as going/],
    ["every directory under the root is a type folder", [["&& registered.some((r) => isUnder(r, p)));", ");"]], filesInTypeFolders, /a file inside a worktree or another directory is listed as a loose file/],
    ["a type folder left empty stays", [["removeEmptyParent(file, ctx.root, ctx, deps, notes);", ""]], filesInTypeFolders, /the row does not say its folder went/],
    ["a type folder inside a registered worktree is looked in", [["if (!atRoot && nesting.around) return [];", ""]], filesInFoldersOfARootThatIsAWorktree, /a file inside a registered worktree is listed as a loose file/],
  ]) await check(`control: ${label}`, async () => assert.rejects(test(await brokenCopy(label, cuts)), message));
  await sessionDryControls([
    ["the run does not say which worktrees are its own", [["ctx.ownWorktrees = ownWorktreesOf(entries, earlier);", ""]], "writer-31-x, whose worktree is or was this repository's"],
    ["the worktrees the log names are not counted", [["for (const p of r.pruned ?? (r.worktree ? [r.path] : []))", "for (const p of [])"]], "writer-32-x, whose worktree is or was this repository's"],
    ["a logged path counts whoever uses it now", [["return samePath(at, ctx.mainRoot) || gitLinkOf(at, ctx, deps).ours;", "return true;"]], "writer-34-x, whose worktree is not this repository's, was listed"],
    ["a worktree git lists goes with the finished session's folder it is in", [["itselfReason(dir, ctx, deps, fresh, nesting) ?? heldReason(nesting);", "itselfReason(dir, ctx, deps, fresh, nesting);"]], "writer-42-x, which holds what something else needs"],
    ["a repository goes with the finished session's folder though a worktree outside needs it", [["judged.set(dir, ownWorkReason(dir, inside, ctx, deps))", "judged.set(dir, null)"]], "writer-43-x, which holds what something else needs"],
    ["a bare repository goes with the finished session's folder it is in", [["stores: scan.stores.filter(stays),", "stores: [],"]], "writer-46-x, which holds what something else needs"],
    ["a folder whose name starts with two dots counts as outside", [["filter((p) => isInside(worktree, p));", "filter((p) => !path.relative(p, worktree).startsWith(\"..\"));"]], "writer-57-x, whose worktree"],
    ["a session's loose files go though its scratchpad is a worktree", [["unless(classifySessionFiles(item.scratch, found, deps, now, layout, waiting), () => itselfReason(item.scratch, now, deps, fresh))", "classifySessionFiles(item.scratch, found, deps, now, layout, waiting)"]], `${path.join("session-55", "scratchpad", "(2")}, which holds what something else needs`],
    ["a session's loose files go though its scratchpad is a bare repository", [[" || [\"HEAD\", \"objects\", \"refs\"].every(has)", ""]], `${path.join("session-56", "scratchpad", "(")}`],
    ["a dry run keeps a finished session's folder for a worktree the run removes first", [["  ctx.nestingInventory = without(ctx.worktreeInventory, going);\n", ""]], "writer-50-x, whose worktree is or was this repository's"],
    ["a dry run takes a worktree the run removes first for one moved there", [["repos: scan.repos.filter(stays)", "repos: scan.repos"]], "writer-50-x, whose worktree is or was this repository's"],
    ["a snapshot or test-suite run goes with the worktree in it", [["unless(g.classify(dir, deps, ctx, scan), () => holdingReason(dir, scan, ctx, deps, apply, { any: !g.ownRepositories }))", "g.classify(dir, deps, ctx, scan)"]], "redgreen-62, which holds what something else needs"],
    ["a driver directory goes with the worktree in it", [["      if (holds) keep.push(holds);\n", ""]], "64-driver, which holds what something else needs"],
    ["a session's folder that is itself a worktree git lists is judged by what is in it", [["  if (nesting.self) return", "  if (false) return"]], "launch-54-base, which holds what something else needs"],
    ["a session's folder that is itself a copy of a worktree goes", [["return has(\".git\") || [", "return ["]], "launch-54-copy, which holds what something else needs"],
    ["a path no .git answers for never counts", [["return around.some((p) => own.includes(p) || isGone(p, deps));", "return false;"]], "writer-32-x, whose worktree is or was this repository's"],
    ["a path no .git answers for counts though its directory is still there", [["own.includes(p) || isGone(p, deps));", "own.includes(p) || true);"]], "writer-53-x, whose worktree is not this repository's, was listed"],
    ["a directory inside one of its worktrees counts whoever uses it", [["for (let at = path.resolve(worktree); around", "for (let at = around.at(-1) ?? worktree; around"]], "writer-36-x, whose worktree is not this repository's, was listed"],
    ["a directory in the worktrees root counts whoever uses it", [["if (!isGone(path.join(at, \".git\"), deps)) return", "if (!isGone(path.join(at, \".git\"), deps) && !isInside(at, own[1])) return"]], "writer-37-x, whose worktree is not this repository's, was listed"],
  ]);
  await control("a dirty tree is not refused", [["if (facts.dirty > 0)", "if (false)"]], ["fix/3-dirty: expected keep, got remove"]);
  await control("unpushed commits are not refused", [["if (facts.unpushed > 0) keep.push(", "if (false) keep.push("], ["else if (facts.ownCommits > 0) keep.push(", "else if (false) keep.push("]], ["fix/4-unpushed: expected keep, got remove", "row for fix/5-open does not say"]);
  await control("commits on the remote alone are not refused", [["else if (facts.remoteAhead > 0) keep.push(", "else if (false) keep.push("]], ["fix/17-remote-ahead: expected keep, got remove"]);
  await control("servers up are not refused", [['if (s.state === "up")', "if (false)"]], ["fix/7-servers-up: expected keep, got remove"]);
  await control("servers launching are not refused", [['else if (s.state === "launching")', "else if (false)"]], ["fix/8-servers-launching: expected keep, got remove"]);
  await control("a process naming the directory is not refused", [["else if (facts.users.length) bar(", "else if (false) bar("]], ["fix/16-in-use: expected keep, got remove"]);
  const freshCuts = [["else if (noCommit && facts.onFirstParent) keep.push(", "else if (false) keep.push("], ["else if (noCommit && facts.created) keep.push(", "else if (false) keep.push("], ["else if (noCommit) keep.push(", "else if (false) keep.push("]];
  await control("a branch with no commit made on it is not refused", freshCuts, ["fix/6-fresh: expected keep, got remove", "fix/28-fast-forwarded: expected keep, got remove", "fix/29-stacked-fresh: expected keep, got remove", "fix/34-no-reflog-fresh: expected keep, got remove", "fix/37-stacked-ff: expected keep, got remove", "fix/21-no-reflog: expected keep, got remove", "fix/38-partial-reflog: expected keep, got remove"]);
  await control("a fresh worktree on origin/main's first-parent line is not told by its tip", [freshCuts[0]], ["row for fix/6-fresh does not say", "row for fix/28-fast-forwarded does not say", "row for fix/34-no-reflog-fresh does not say"]);
  await control("a fresh worktree stacked on a merged tip, or fast-forwarded onto one, is not told by its reflog reaching its creation", [freshCuts[1]], ["row for fix/29-stacked-fresh does not say", "row for fix/37-stacked-ff does not say"]);
  await control("a branch whose reflog can tell neither is removed as merged", [freshCuts[2]], ["fix/21-no-reflog: expected keep, got remove", "fix/38-partial-reflog: expected keep, got remove"]);
  await control("the default branch is not refused", [["if (facts.isDefault) bar(", "if (false) bar("]], [`${rel(R("impower.worktrees/main-copy"))}: expected keep, got remove`]);
  await control("the default branch is removed once the classification lets it through", [["if (facts.isDefault) bar(", "if (false) bar("], ["if (entry.branch && ctx.defaultBranches.has(entry.branch)) return kept(", "if (false) return kept("]], [`${rel(R("impower.worktrees/main-copy"))}: expected kept, got removed`]);
  await control("a relative --root is accepted", [["if (!path.isAbsolute(opts.root)) die(", "if (false) die("]], ["--apply with a relative --root is refused before anything is fetched"]);
  await control("the probe's leftover beside a missing worktree is not seen", [["facts.probeLeft = facts.missing && deps.exists(`${abs}${PROBE_SUFFIX}`);", "facts.probeLeft = false;"], ["facts.probeLeft = facts.missing && deps.exists(`${abs}${PROBE_SUFFIX}`);", "facts.probeLeft = false;"]], ["row for fix/41-probe-left does not say"]);
  await control("a detached head is not refused", [['if (entry.detached && !facts.headOnMain) keep.push("detached head', 'if (false) keep.push("detached head']], ["(detached): expected keep, got remove"]);
  await control("an unborn branch is not refused", [['if (facts.unborn) keep.push("unborn branch', 'if (false) keep.push("unborn branch']], ["fix/18-unborn: expected keep, got remove"]);
  await control("a locked worktree is not refused", [["if (entry.locked && facts.staleLockMs == null) bar", "if (false) bar"]], ["fix/12-locked: expected keep, got remove"]);
  await control("the main checkout is not refused", [['if (facts.isMain) keep.push("the main checkout");', 'if (facts.isMain) keep.push("nothing");']], ["row for main does not say 'the main checkout'"]);
  await control("a worktree the cleanup does not cover is not refused", [["else if (facts.outside && !(unclaimed && facts.elsewhere)) keep.push(facts.outside);", ""], ["  if (unclaimed && !barred) keep[0] += BY_NAME;\n", ""]], ["fix/13-outside: expected keep, got remove", "experiment: expected keep, got remove", "fix/89-app: expected keep, got remove"]);
  await control("the removal reaches a worktree the cleanup does not cover", [["else if (facts.outside && !(unclaimed && facts.elsewhere)) keep.push(facts.outside);", ""], ["  if (unclaimed && !barred) keep[0] += BY_NAME;\n", ""], ["if (outside) return kept(", "if (false) return kept("]], ["the script removed a path outside the root", "experiment: expected kept, got removed"]);
  await control("a worktree that holds another is not refused", [["if (facts.holding) bar(", "if (false) bar("]], ["91-holder: expected keep, got remove"]);
  await control("a worktree that holds another is removed once the classification lets it through", [["if (facts.holding) bar(", "if (false) bar("], ["if (changed) return kept(", "if (false) return kept("]], ["91-holder: expected kept, got removed"]);
  await control("a branch that is no ticket's counts as one outside the root", [["!TICKET_BRANCH.test(entry.branch)", "false"]], ["experiment: expected keep, got remove"]);
  await control("a ticket worktree inside the main checkout is taken", [["  if (reserved) return reserved;\n", ""]], ["fix/89-app: expected keep, got remove"]);
  await control("a ticket worktree in another folder is refused", [[" || ticketFolder(entry)) return null;", ") return null;"]], ["fix/82-done: expected remove, got keep", "fix/82-done: expected removed, got kept"]);
  await control("a removal's leftover outside the root is not listed", [["...ownLeftovers(entries, strayRoots, ctx, earlier, deps)", ""]], [`row for ${rel(path.join(R("other-disk", "trees"), "fix", "88-gutted"))} does not say`]);
  await control("a log row that is no worktree's counts as one", [["r.worktree && ", ""]], ["scratchpad was listed", "--remove refuses a directory outside the worktrees root that neither git nor the log knows as a worktree"]);
  await control("any directory at a logged path counts as the leftover", [["r.worktree && r.dir)", "r.worktree)"], ["r.dir === deps.dirIdentity(p)", "deps.dirIdentity(p)"]], ["replaced was listed", "the new directory was listed"]);
  await control("a worktree inside another cannot be named", [["if (inside && !entry && !known) die(", "if (inside) die("]], ["--remove takes a worktree registered inside another"]);
  await control("--remove does not look inside again after its scan", [["  if (changed) die(", "  if (false) die("]], ["--remove looks for a worktree inside again after its scan"]);
  await control("a worktree inside another is not found through a link", [["isUnder(r.entry.path, abs) || (r.physical && isUnder(r.physical, physical))", "isUnder(r.entry.path, abs)"]], ["fix/96-outer: expected kept, got removed"]);
  await control("a job folder is not found through a link", [[" || samePath(physical, at) || isUnder(physical, at)", ""]], ["fix/95-job: expected kept, got removed"]);
  await control("a worktree that cannot be resolved does not hold up the others", [["  if (unresolved) return", "  if (false) return"]], ["fix/1-merged-gone: expected keep, got remove"]);
  const judgeElsewhere = ["  facts.elsewhere = elsewhereReason(abs, ctx, deps);\n", ""];
  await control("another repository's directory is judged by the stale record here", [judgeElsewhere, judgeElsewhere], ["a driver of the other repository was run"]);
  await control("a row about another repository's directory is judged further", [["if (!facts.elsewhere && !facts.isMain && ", "if (!facts.isMain && "]], ["the row judges the other repository's tree"]);
  await control("whose a directory is, is read only before the last commands", [["  if (elsewhere) return elsewhere;\n", ""]], ["fix/107-late: expected kept, got removed"]);
  await control("a directory another repository took is judged before it is kept", [["  if (elsewhere) return kept(`changed since", "  if (false) return kept(`changed since"]], ["row for fix/105-late does not say"]);
  await control("a job folder is not looked for again", [["  const reserved = reservedReason(abs, ctx, deps, { unlessUnrecognised: !entry });\n  if (reserved) return reserved;\n  const inventory", "  const inventory"]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned", "fix/107-late: expected kept, got removed"]);
  await control("git's record is not compared again", [["listed.length === 1 && [\"head\"", "true || [\"head\""]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned", "fix/107-late: expected kept, got removed"]);
  await control("a replaced directory is not noticed", [["if (deps.dirIdentity(abs) !== dir || ", "if ("]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("a path that is no readable directory is removed", [["  if (!dir) die(", "  if (false) die("]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("a new checkout is not noticed", [["!== dir || strangeGit())", "!== dir)"]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("uncommitted changes are not looked for again", [["  const dumps = live ? refuseDirty() : [];", "  const dumps = [];"]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  const oneDirectory = "worktrees git lists in one directory are all kept";
  await control("worktrees that share a directory are judged", [["  if (shared) return shared;\n", ""]], [oneDirectory]);
  await control("only equal paths count as one directory", [["samePath(r.entry.path, abs) || (r.physical && samePath(r.physical, physical))", "samePath(r.entry.path, abs)"]], [oneDirectory, "--remove follows a link in the path it is given"]);
  await control("--remove does not see that a directory is a worktree by another path", [["  if (shared) die(", "  if (false) die("]], ["--remove follows a link in the path it is given"]);
  await control("--remove does not look again whether a directory became a worktree's", [[": sharedReason(abs, false, inventory, deps);", ": null;"]], ["--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("--remove follows a link out of the worktrees root", [["(samePath(parent, top) || isUnder(parent, top))", "true"]], ["--remove follows a link in the path it is given", "an empty type directory stays"]);
  await control("a type directory that is a link goes", [[" || deps.isLink(parent)", ""]], ["an empty type directory stays"]);
  await control("a directory of the worktree around a removed one goes", [["  if (nesting.unknown || nesting.around) return;\n", ""]], ["an empty type directory stays", "--remove takes a worktree registered inside another"]);
  const movedStays = "the record of a worktree whose directory was moved by hand is not pruned";
  await control("the record of a moved worktree is pruned", [["  if (first) return { dead: []", "  if (false) return { dead: []"]], [movedStays]);
  await control("a moved worktree is not looked for beside its record", [["...searched, ...beside", "...searched"]], [movedStays]);
  await control("a moved worktree is not looked for in a worktree's own folders", [["...under(p, 2), ", ""]], [movedStays]);
  await control("a moved worktree is not looked for where a worktree keeps others", [["...under(path.join(p, \".claude\", \"worktrees\"), 2)", ""]], [movedStays]);
  await control("any name ending like the rename test's is taken for one", [["samePath(at, `${from}${PROBE_SUFFIX}`)", "at.endsWith(PROBE_SUFFIX)"]], [movedStays]);
  const unreadStays = "dead records are left alone while a directory's .git cannot be read";
  await control("an unreadable .git in the worktrees root is passed over where it is beside a dead record", [["if (searched.has(at)) unreadable", "if (searched.has(at) && !beside.includes(at)) unreadable"]], [unreadStays]);
  await control("a directory that cannot be listed is passed over", [["(err) => failed(dir, err)", "() => {}"]], [unreadStays]);
  await control("an unreadable .git in any folder stops the pruning", [["if (searched.has(at)) unreadable", "if (true) unreadable"]], [unreadStays]);
  await control("a worktree behind a link in the worktrees root counts as in it", [["if (isWithin(abs, ctx.root, deps) || ticketFolder", "if (isUnder(abs, ctx.root) || ticketFolder"]], ["nothing behind a link in the worktrees root counts as in it"]);
  await control("a moved worktree is looked for in a type directory only", [["...under(ctx.root, 3)", "...under(ctx.root, 2)"]], [movedStays]);
  const embeddedStays = "a directory that holds a worktree git does not list there stays";
  await control("a moved worktree inside another goes with it", [[" ?? repoReason(abs, scan, ctx, deps)) : null", ") : null"]], [embeddedStays]);
  await control("a submodule is taken for a moved worktree", [["=> samePath(path.dirname(gitDir), records) ||", "=> isUnder(gitDir, records) ||"]], [embeddedStays]);
  await control("a submodule is left for git to refuse", [["if (gitDir && isInRecords(", "if (false && isInRecords("]], [embeddedStays]);
  await control("another repository's worktree inside goes with it", [["if (gitDir && !isGone(gitDir, deps) && leadsOut(gitDir, abs, deps)) return", "if (false) return"]], [embeddedStays]);
  await control("a scratch repository's worktree inside keeps the whole", [["if (gitDir && !isGone(gitDir, deps) && leadsOut(gitDir, abs, deps)) return", "if (gitDir && !isGone(gitDir, deps)) return"]], [embeddedStays]);
  await control("a repository that is gone keeps the whole", [["if (gitDir && !isGone(gitDir, deps) && leadsOut(gitDir, abs, deps)) return", "if (gitDir && leadsOut(gitDir, abs, deps)) return"]], [embeddedStays]);
  await control("the repository of a worktree outside goes with the directory it is in", [["if (linked) return `it holds", "if (false) return `it holds"]], [embeddedStays]);
  await control("a repository whose worktrees cannot be listed goes", [["    if (!absent(err)) throw err;", ""]], [embeddedStays]);
  await control("a repository whose worktree record cannot be read goes", [["      if (absent(err)) continue;", "      continue;"]], [embeddedStays]);
  await control("a repository keeps the whole for a worktree inside it", [["if (needed && leadsOut(linked, abs, deps)) return", "if (needed) return"]], [embeddedStays]);
  await control("a repository keeps the whole for a worktree that is gone", [["if (needed && leadsOut(linked, abs, deps)) return", "if (leadsOut(linked, abs, deps)) return"]], [embeddedStays]);
  await control("a locked worktree that cannot be seen counts as gone", [[" || deps.exists(path.join(records, name, \"locked\"));", ";"]], [embeddedStays]);
  await control("a repository goes though its config names a checkout outside", [["  if (outside) return `${outside} is outside`;\n", ""]], [embeddedStays]);
  await check("control: a repository whose checkout is nowhere in the directory goes", async () => {
    const broken = await brokenCopy("separate", [["? null : \"is nowhere in\"", "? null : null"]]);
    await assert.rejects(repositoriesInWorktrees(broken), /64-separate:/);
  });
  await control("a repository whose config cannot be read goes", [["      if ([\"ENOENT\", \"ENOTDIR\"].includes(err.code)) continue;\n      throw err;", "      continue;"]], [embeddedStays]);
  await control("--remove takes an unknown directory with a bare repository in it", [["if (any) return `it holds a repository at", "if (false) return `it holds a repository at"]], [embeddedStays]);
  await control("--remove takes a directory with a repository in it", [["  if (embedded) die(", "  if (false) die("]], [embeddedStays]);
  await control("--remove takes an unknown directory with a clone in it", [["{ any: !live && !known }", "{}"]], [embeddedStays]);
  await control("a moved worktree's row says it is gone", [["  Object.assign(facts, facts.missing ? ctx.moved?.get(norm(abs)) : null);\n", ""], ["  Object.assign(facts, facts.missing ? ctx.moved?.get(norm(abs)) : null);\n", ""]], [movedStays]);
  await control("a moved worktree is offered to --remove as a leftover", [["  if (moved) return `", "  if (false) return `"]], [movedStays]);
  await control("--remove says a moved worktree is gone", [["  if (moved) die(", "  if (false) die("]], [movedStays]);
  await control("records are pruned while a .git cannot be read", [["  if (unread.length) return { dead: []", "  if (false) return { dead: []"]], ["dead records are left alone while a directory's .git cannot be read"]);
  await control("records are pruned while git lists one path twice", [["  if (twice) return { dead: []", "  if (false) return { dead: []"]], ["dead records are left alone while a directory's .git cannot be read"]);
  await control("the dry run counts a record that --apply prunes first", [["ctx.nestingInventory = without(ctx.worktreeInventory, leaving);", "ctx.nestingInventory = ctx.worktreeInventory;"]], ["the dry run says of a worktree around a dead record what --apply does"]);
  await control("a leftover is not found under the test's name", [["[r.path, `${r.path}${PROBE_SUFFIX}`].find(", "[r.path].find("]], ["a leftover keeps its place in the log"]);
  await control("a leftover's row forgets the branch once --remove failed too", [["r.branch ?? strandedBranches(log).find((s) => samePath(s.path, r.path))?.branch", "r.branch"]], ["a leftover keeps its place in the log"]);
  await control("a branch is called stranded while its directory has the test's name", [[" || samePath(p, `${r.path}${PROBE_SUFFIX}`)", ""]], ["a leftover keeps its place in the log"]);
  await control("a worktree nothing is known to be merged of is not asked for its changes", [["if (facts.dirty > 0) bar(", "if (facts.dirty > 0 && !unjudged) bar("]], ["a row offers --remove only where that command would take the directory"]);
  await control("a worktree nothing is known to be merged of is not said to hold another", [["if (facts.holding) bar(", "if (facts.holding && !unjudged) bar("]], ["a row offers --remove only where that command would take the directory"]);
  await control("an unborn worktree's directory is not looked at", [["entry.prunable || facts.missing) return facts;", "entry.prunable || facts.missing || facts.unborn) return facts;"], ["entry.prunable || facts.missing) return facts;", "entry.prunable || facts.missing || facts.unborn) return facts;"]], ["a row offers --remove only where that command would take the directory"]);
  await control("a row about another repository's directory names the unborn branch", [["  else if (facts.unborn) keep.push(", "  if (facts.unborn) keep.push("]], ["a row offers --remove only where that command would take the directory"]);
  await control("every row outside the root offers --remove", [["  if (unclaimed && !barred) ", "  if (unclaimed) "]], ["a row offers --remove only where that command would take the directory"]);
  await control("a row says whose it is cannot be told where another repository uses it", [["facts.outside && !(unclaimed && facts.elsewhere)", "facts.outside"]], ["a row offers --remove only where that command would take the directory"]);
  await control("a worktree behind a link is removed", [["    if (deps.isLink(abs)) return ", "    if (false) return "]], ["a worktree whose path is a link", "--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("another worktree of this repository is taken for the one git lists there", [["why: recordReason(gitDir, p, deps)", "why: null"]], ["a worktree whose path is a link", "--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("a missing .git is not noticed", [["link.why ?? (link.ours ? null : \"its .git is gone\")", "link.why"]], ["a worktree whose path is a link", "--remove leaves a directory that changed hands, lost its .git, moved or was replaced, locked or edited while it was scanned"]);
  await control("a leftover's identity is lost while its directory has the test's name", [[" ?? deps.dirIdentity(`${abs}${PROBE_SUFFIX}`)", ""]], ["a leftover keeps its place in the log"]);
  await control("a directory number without a creation time identifies a leftover", [["return id && !id.endsWith(\":0\") ? id : undefined;", "return id ?? undefined;"]], ["a leftover keeps its place in the log"]);
  await control("the default folder is not checked for a job folder or the main checkout behind a link", [["  const reserved = reservedReason(abs, ctx, deps);\n  if (reserved) return reserved;\n", "  const reserved = isUnder(abs, ctx.root) ? null : reservedReason(abs, ctx, deps);\n  if (reserved) return reserved;\n"], ["  const reserved = reservedReason(abs, ctx, deps, { unlessUnrecognised: !entry });\n  if (reserved) return reserved;\n  const inventory", "  const inventory"]], ["fix/100-job: expected kept, got removed", "fix/101-main: expected kept, got removed"]);
  await control("a leftover inside a worktree of the default folder is not the log's", [["filter((r) => r.at && ", "filter((r) => r.at && !isUnder(r.at, ctx.root) && "]], ["--remove finishes what an unfinished removal of a worktree inside another left"]);
  await control("--remove takes another repository's directory by the stale record here", [["    if (elsewhere) die(", "    if (false) die("]], ["a directory whose .git names another repository is kept"]);
  await control("the dry run removes", [["const { apply, root: namedRoot, remove, worktrees, leftovers } = parseArgs(argv);", "const { root: namedRoot, remove, worktrees, leftovers } = parseArgs(argv); const apply = true;"]], ["the dry run removed worktrees"]);
  await control("--apply runs without --root", [["if (opts.apply && !opts.root) die(", "if (false) die("]], ["--apply without --root is refused before anything is fetched"]);
  await control("--apply runs with a --root that is not the main checkout", [["if (namedRoot && !samePath(namedRoot, mainRoot)) die(", "if (false) die("]], ["--apply with a --root that is not the main checkout is refused before anything is fetched"]);
  await control("the run does not fetch first", [['deps.exec("git", ["fetch", "--prune", "origin"], mainRoot, limit ? FETCH_SHARE_MS : undefined)', '{ status: 0, out: "", err: "" }']], ["it did not fetch with --prune first"]);
  await control("a dry run dies when the fetch fails", [["if (apply) die(`git fetch", "if (true) die(`git fetch"]], ["a dry run whose fetch fails classifies against the refs it has and says so"]);
  await control("--apply goes on when the fetch fails", [["if (apply) die(`git fetch", "if (false) die(`git fetch"]], ["--apply whose fetch fails is refused and removes nothing"]);
  await control("a held directory is not probed before git worktree remove", [["deps.rename(abs, probe);", ""]], ["fix/9-held: expected kept, got failed"]);
  await control("the probe name is not checked before use", [["if (deps.exists(probe)) return kept(", "if (false) return kept("]], ["row for fix/32-probe-taken does not say"]);
  await control("the branch is deleted without reading its commits again", [["if (own.status !== 0 || (Number(own.out) > 0 && !mergedPr)) return kept(", "if (false) return kept("], ["if (Number(own.out) > 0) {", "if (false) {"]], ["fix/22-commits-late: expected kept, got removed"]);
  await control("the checked-out branch is not read again", [["if (head.status !== 0 || head.out !== ref) return kept(", "if (false) return kept("]], ["fix/33-switched-late: expected kept, got removed"]);
  await control("a refusal that kept git's record is removed directly", [["    if (reg.registered) {", "    if (false) {"]], ["fix/35-refuses-late: expected kept, got failed"]);
  await control("a registration that could not be read is read as dropped", [["if (!reg.known) return { ...failed(", "if (false) return { ...failed("]], ["row for fix/42-list-fails does not say"]);
  await control("a removal git stopped part-way is finished directly", [["    const remaining = await bytesUnder(abs, deps);\n    return {", "    const remaining = await bytesUnder(abs, deps);\n    deps.removeDir(abs);\n    return {"]], ["a removal git stopped part-way deletes nothing more"]);
  await control("a record git dropped while reporting success is not logged", [["remaining: scan.unreadable.length ? null : bytes, dropped: true, since }", "remaining: scan.unreadable.length ? null : bytes, since }"]], ["a removal git stopped part-way deletes nothing more"]);
  await control("git removes a worktree without long path support", [['"-c", "core.longpaths=true", ', ""]], ["a removal git stopped part-way deletes nothing more"]);
  await control("a leftover's .git is trusted without a part-way stop in the log", [["(known?.dropped || rest) && namesDroppedRecord", "namesDroppedRecord"]], ["a removal git stopped part-way deletes nothing more"]);
  await control("a leftover's .git is trusted though its record is in use", [[" && isGone(gitDir, deps);\n  } catch {", ";\n  } catch {"]], ["a removal git stopped part-way deletes nothing more"]);
  await control("a removal is not recorded before it starts", [["const starting = () => record(", "const starting = () => (() => {})("]], [`no removing row for ${path.join("fix", "1-merged-gone")} in the log`]);
  await control("a stray type directory is not matched to the removal it holds", [["const held = unfinishedRemovals(log).filter((r) => isUnder(r.path, p));", "const held = [];"]], [`row for ${rel(R("impower.worktrees/ci"))} does not say`]);
  await control("a branch stranded with no directory is not listed", [["for (const r of strandedBranches(earlier)) {", "for (const r of []) {"]], [`no row for ${rel(R("impower.worktrees/fix/15-branch-fails"))}`]);
  await control("a failed branch deletion is reported as removed", [["if (del.status !== 0) return failed(", "if (false) return failed("]], ["fix/15-branch-fails: expected failed, got removed"]);
  await control("a type directory that refuses to go stops the run", [[`  try {\n    deps.removeEmptyDir(parent);\n    notes.push(\`removed the empty \${rel}\`);\n  } catch (err) {\n    notes.push(\`the empty \${rel} could not be removed (\${err.code ?? err.message})\`);\n  }`, "  deps.removeEmptyDir(parent);\n  notes.push(`removed the empty ${rel}`);"]], ["perf/23-rmdir-busy: expected removed, got failed"]);
  await control("a row whose sizing fails is removed or loses its row", [[".catch(sizeError(row))", ""]], ["row for fix/24-size-throws does not say"]);
  await control("a row that throws loses the table", [[".catch(rowError(row))", ""]], ["--apply removes the merged clean ones"]);
  await control("directories that are not worktrees are not listed", [["const strayRoots = strayDirs(entries, ctx.root, deps.listDirs, ctx.emptiedFolders);", "const strayRoots = [];"]], ["no row for impower.worktrees"]);
  await control("the rows are not recorded for the next run", [["if (!row.stray) record({ decision: row.decision, ", "if (false) record({ decision: row.decision, "]], [`row for ${rel(R("impower.worktrees/fix/14-grabbed"))} does not say`]);
  await control("a stray row is recorded over the removal it reports", [["if (!row.stray) record({ decision: row.decision,", "record({ decision: row.decision,"]], ["the log does not hold every worktree row, or holds a stray one", `row for ${rel(R("impower.worktrees/fix/14-grabbed"))} does not say '; its branch fix/14-grabbed is still local'`]);
  await control("a failed removal exits 0", [["return failed || branches.failed || remoteBranches.failed || rootFiles.failed || drivers.failed || jobs.failed || filerJobs.failed || jobFiles.failed || scratch.failed || machine.failed || runs.failed || artifacts.failed || launchers.failed ? 1 : 0;", "return branches.failed || remoteBranches.failed || rootFiles.failed || drivers.failed || jobs.failed || filerJobs.failed || jobFiles.failed || scratch.failed || machine.failed || runs.failed || artifacts.failed || launchers.failed ? 1 : 0;"]], ["exit code 0 though a removal failed"]);
  await control("a tree that turned dirty after classification is removed", [["if (dirty > 0) return kept(", "if (false) return kept("]], ["fix/25-dirty-late: expected kept, got removed"]);
  await control("the older driver location is not looked at", [['".agents/skills/resolve-issue/driver.mjs"', '".agents/skills/resolve-issue/driver-elsewhere.mjs"']], ["fix/26-old-driver-up: expected keep, got remove"]);
  await control("the VS Code driver is not asked", [['  { driver: ".agents/skills/drive-vscode-web/driver.mjs", states: [".agents/skills/drive-vscode-web/.state.json", ".claude/skills/drive-vscode-web/.state.json"] },\n', ""]], ["row for fix/47-two-servers does not say 'dev servers up at http://localhost:6 (pid 1) through drive-vscode-web'"]);
  await control("the web editor driver's older state file location is not looked at", [['states: [".agents/skills/drive-web-editor/.state.json", ".agents/skills/resolve-issue/.state.json", ".claude/skills/drive-web-editor/.state.json", ".claude/skills/resolve-issue/.state.json"]', 'states: [".agents/skills/drive-web-editor/.state.json"]']], ["fix/51-web-old-state: expected keep, got remove"]);
  await control("only one live server is reported", [['  return results.filter((s) => s.state !== "down");', '  return results.filter((s) => s.state !== "down").slice(0, 1);']], ["row for fix/47-two-servers does not say 'dev servers up at http://localhost:6 (pid 1) through drive-vscode-web'"]);
  await control("a driver that cannot answer loses its row to another driver's down", [['  return results.filter((s) => s.state !== "down");', '  return results.some((s) => s.state === "down") ? [] : results.filter((s) => s.state !== "down");']], ["fix/49-recorded-server: expected keep, got remove", "fix/50-unknown-state: expected keep, got remove"]);
  await control("a driver that cannot answer is not judged by its state file", [['    judged = recordedServers([stateFileOf(worktree, d, deps.exists), ...(extra ?? [])], deps, answer.detail);', "    judged = answer;"]], ["row for fix/49-recorded-server does not say", "row for fix/51-web-old-state does not say"]);
  await control("a worktree git cannot answer for stops the run", [["      verdict = { remove: false, reasons: [`git could not judge it (${err.message}); left for a person`] };", "      throw err;"]], ["the dry run classifies every worktree and removes nothing"]);
  await control("a worktree git no longer sees, or whose directory is gone, is asked for its status", [["if (facts.isMain || facts.isDefault || entry.prunable || facts.missing) return facts;", "if (facts.isMain || facts.isDefault) return facts;"], ["if (facts.isMain || facts.isDefault || entry.prunable || facts.missing) return facts;", "if (facts.isMain || facts.isDefault) return facts;"], judgeElsewhere, judgeElsewhere], ["row for fix/19-broken does not say", "row for fix/20-missing does not say"]);
  await control("a link leading outside the tree is not refused", [["if (out.length) return `", "if (false) return `"]], ["fix/44-link-out: expected keep, got remove"]);
  await control("a directory the walk cannot read is not refused", [["if (scan.unreadable.length) return `", "if (false) return `"]], ["fix/46-unreadable: expected keep, got remove"]);
  await control("a probe that could not be renamed back is reported as kept", [["return failed(`the directory was renamed to ${probe} to test whether a process holds it and could not be renamed back", "return kept(`the directory was renamed to ${probe} to test whether a process holds it and could not be renamed back"]], ["fix/43-rename-back-fails: expected failed, got kept"]);
  await control("the branch origin/HEAD names is not refused", [["ctx.defaultBranches.add(originHead.out.slice(", "void (originHead.out.slice("]], [`${rel(R("impower.worktrees/trunk-copy"))}: expected keep, got remove`]);
  await control("--apply runs without a recorded origin/HEAD", [["else if (apply) die(`origin/HEAD is not recorded", "else if (false) die(`origin/HEAD is not recorded"]], ["--apply without a recorded origin/HEAD is refused before anything is fetched"]);
  await control("a stranded branch's commits are not read before -D is advised", [["Number(own.out) > 0 ? `it holds", "false ? `it holds"]], ["row for task/8-loose does not say"]);
  await control("a branch a registered worktree holds is listed as stranded", [["if (entries.some((e) => e.branch === r.branch) || strayPaths.some(", "if (strayPaths.some("]], ["a branch a registered worktree holds, fix/3-dirty, was listed as stranded too"]);
  await control("the stranded branches are read by path, so a worktree recreated at the path hides one", [['export const strandedBranches = (log) => unfinished(log, "branch");', 'export const strandedBranches = (log) => unfinished(log, "path");']], ["no row for old/stranded"]);
  await control("dead records are not pruned", [["const dropped = pruneDeadRecords(entries, ctx, deps);\n    if (dropped.pruned.length) {\n      log(", "const dropped = { pruned: [] };\n    if (dropped.pruned.length) {\n      log("]], ["--apply prunes dead records first"]);
  await control("dead records are pruned beside a probe's leftover", [["if (probe) return {", "if (false) return {"]], ["dead records are left alone while an interrupted probe's leftover"]);
  await control("--remove takes a directory nothing knows as a worktree", [["if (!isWithin(abs, ctx.root, deps) && !entry && !inside && !known && !job && !scratch) die(", "if (false) die("]], ["--remove refuses a directory outside the worktrees root that neither git nor the log knows as a worktree"]);
  await control("--remove takes a worktree others clean up", [["if (reserved) die(", "if (false) die("]], ["--remove refuses a worktree inside the main checkout or a job folder"]);
  await control("--remove takes a path inside a registered worktree", [["if (inside && !entry && !known) die(", "if (false) die("]], ["--remove refuses a path inside a registered worktree"]);
  await control("--remove counts the shells that ran it", [[".filter((p) => !(mine.has(p.pid) && RUNS_SCRIPT.test(p.cmd)))", ""]], ["--remove does not count the shells that ran it"]);
  await control("--remove follows a recycled parent pid", [["parent.age < p.age", "false"]], ["--remove follows the parent pids only while each parent is older than its child"]);
  await control("--remove exempts every ancestor, not the shell that ran the script", [[" && RUNS_SCRIPT.test(p.cmd)", ""]], ["--remove counts an ancestor that names the path without running the script"]);
  await control("--remove tells the script's command line by the skill's name", [["const RUNS_SCRIPT = /clean-worktrees\\.mjs\"?\\s.*--remove\\b/;", "const RUNS_SCRIPT = /clean-worktrees/;"]], ["--remove tells the script's own command line by its file name and option"]);
  await control("--remove follows a link it was named by", [["if (!entry && deps.isLink(abs)) die(", "if (false) die("]], ["--remove refuses a target that is itself a link"]);
  await control("--remove skips the rename probe", [["const held = await probeHeld(abs, deps);\n  if (held?.outcome", "const held = null;\n  if (held?.outcome"]], ["--remove refuses a worktree a process holds", "--remove refuses when an interrupted probe's leftover is beside the tree"]);
  await control("--remove takes a worktree git can no longer read", [["if (entry?.prunable && !killed) die(", "if (false) die("]], ["--remove refuses a worktree git can no longer read"]);
  await control("--remove takes an unregistered directory holding its own .git", [["  if (strangeGit()) die(", "  if (false) die("]], ["--remove refuses an unregistered directory holding its own .git"]);
  await control("--apply leaves a dead record that holds a removable worktree's branch", [["const dropped = pruneDeadRecords(entries, ctx, deps);\n    if (dropped.pruned.length) {\n      log(", "const dropped = { pruned: [] };\n    if (dropped.pruned.length) {\n      log("]], ["--apply prunes a dead record that holds a removable worktree's branch"]);
  await control("--remove takes a tree with uncommitted changes", [["if (dirty > 0) die(", "if (false) die("]], ["--remove refuses a tree with uncommitted changes"]);
  await control("--remove takes a tree that is in use", [["if (used) die(", "if (false) die("]], ["--remove refuses a tree a process is using", "--remove refuses a tree whose dev servers are up", "--remove refuses when the processes cannot be listed"]);
  await control("--remove takes a tree holding a link that leads outside it", [["if (blocked) die(", "if (false) die("]], ["--remove refuses a link that leads outside the tree", "--remove refuses a directory it cannot read"]);
  await control("--remove takes the default branch's worktree", [["if (entry?.branch && ctx.defaultBranches.has(entry.branch)) die(", "if (false) die("]], ["--remove refuses the default branch's worktree"]);
  await control("--remove follows the links inside", [["unlinked = deps.unlinkLinks(abs);\n  } catch (err) {", "unlinked = 0;\n  } catch (err) {"]], ["--remove removes an unmerged worktree, unlinking its links first"]);
  await control("a directory git leaves while reporting success is called removed", [["if (rm.status === 0) return clearLeft(abs, deps, notes, afterHand);", "if (rm.status === 0) return null;"]], ["a worktree whose directory git leaves behind"]);
  await control("the links in a directory git leaves are not unlinked first", [["unlinked = deps.unlinkLinks(abs);\n    deps.removeDir(abs);", "deps.removeDir(abs);"]], ["a worktree whose directory git leaves behind"]);
  await control("--remove deletes the branch", [["const what = live ? \"worktree\" : \"directory\";", "if (entry?.branch) deps.exec(\"git\", [\"branch\", \"-D\", entry.branch], ctx.mainRoot); const what = live ? \"worktree\" : \"directory\";"]], ["--remove removes an unmerged worktree, unlinking its links first"]);
} finally {
  fs.rmSync(controls, { recursive: true, force: true });
}

const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.IMPOWER_SYSTEM_TMPDIR || os.tmpdir(), "clean-worktrees-")));
console.log(`Scratch repository: ${scratch}`);
const mainRoot = path.join(scratch, "impower");
const root = path.join(scratch, "impower.worktrees");
const scratchTemp = path.join(scratch, "temp");
fs.mkdirSync(scratchTemp);
const driverHome = path.join(scratch, "driver-home");
const env = {
  ...process.env,
  TEMP: scratchTemp,
  TMP: scratchTemp,
  TMPDIR: scratchTemp,
  ...scratchSlots(path.join(scratch, "slots"), scratchTemp),
  IMPOWER_DRIVER_HOME: driverHome,
  GIT_AUTHOR_NAME: "check",
  GIT_AUTHOR_EMAIL: "check@example.invalid",
  GIT_COMMITTER_NAME: "check",
  GIT_COMMITTER_EMAIL: "check@example.invalid",
  GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "commit.gpgsign",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "init.defaultBranch",
  GIT_CONFIG_VALUE_1: "main",
  GIT_CONFIG_KEY_2: "core.longpaths",
  GIT_CONFIG_VALUE_2: "false",
};
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const cli = (cwd, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
  return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};
const wt = (branch) => path.join(root, branch);
const commitIn = (branch, name) => {
  fs.writeFileSync(path.join(wt(branch), `${name}.txt`), `${name}\n`);
  git(wt(branch), "add", "-A");
  git(wt(branch), "commit", "-q", "-m", name);
};
const mergedWorktree = (branch, deleteRemote) => {
  git(mainRoot, "worktree", "add", "-q", "-b", branch, wt(branch), "origin/main");
  commitIn(branch, branch.replace("/", "-"));
  git(wt(branch), "push", "-q", "-u", "origin", branch);
  git(mainRoot, "merge", "--no-ff", "-q", "-m", `Merge ${branch}`, branch);
  git(mainRoot, "push", "-q", "origin", "main");
  if (deleteRemote) git(mainRoot, "push", "-q", "origin", "--delete", branch);
};
const branches = () => git(mainRoot, "for-each-ref", "--format=%(refname:short)", "refs/heads/").split(/\r?\n/).filter(Boolean).sort();
const worktreePaths = () => git(mainRoot, "worktree", "list", "--porcelain").split(/\r?\n/).filter((l) => l.startsWith("worktree ")).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const holders = [];
const hold = (cwd, ...args) => {
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()", ...args], { cwd, windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
  holders.push(child);
  return child;
};
const stopHolder = async (child) => {
  child.kill();
  for (let i = 0; i < 40 && child.exitCode === null && child.signalCode === null; i++) await sleep(100);
  await sleep(200);
};

try {
  git(scratch, "init", "-q", "--bare", "origin.git");
  git(scratch, "init", "-q", "impower");
  git(mainRoot, "remote", "add", "origin", path.join(scratch, "origin.git"));
  fs.writeFileSync(path.join(mainRoot, "README.md"), "scratch\n");
  fs.writeFileSync(path.join(mainRoot, ".gitignore"), ".env.local\n.deep/\nnode_modules\n");
  git(mainRoot, "add", "-A");
  git(mainRoot, "commit", "-q", "-m", "initial");
  git(mainRoot, "push", "-q", "-u", "origin", "main");
  mergedWorktree("fix/1-merged-gone", true);
  fs.writeFileSync(path.join(wt("fix/1-merged-gone"), ".env.local"), "SECRET=x\n");
  mergedWorktree("fix/3-dirty", true);
  fs.writeFileSync(path.join(wt("fix/3-dirty"), "scratch.sd"), "left behind\n");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/4-fresh", wt("fix/4-fresh"), "origin/main");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/5-stacked", wt("fix/5-stacked"), "fix/1-merged-gone");
  mergedWorktree("fix/6-in-use", true);
  const inUse = hold(scratch, wt("fix/6-in-use"));
  mergedWorktree("fix/7-held", true);
  fs.mkdirSync(path.join(wt("fix/7-held"), "node_modules", "pkg"), { recursive: true });
  const held = hold(path.join(wt("fix/7-held"), "node_modules", "pkg"));
  mergedWorktree("fix/8-remote-ahead", false);
  commitIn("fix/8-remote-ahead", "after-merge");
  git(wt("fix/8-remote-ahead"), "push", "-q", "origin", "fix/8-remote-ahead");
  git(wt("fix/8-remote-ahead"), "reset", "-q", "--hard", "HEAD~1");
  if (WIN) {
    mergedWorktree("fix/9-deep", true);
    const long = path.join(wt("fix/9-deep"), ".deep", ...Array.from({ length: 12 }, (_, i) => `segment-${i}-abcdefghijklmnopqrstuvwxyz`));
    fs.mkdirSync(long, { recursive: true });
    fs.writeFileSync(path.join(long, "f.txt"), "x");
  }
  git(mainRoot, "worktree", "add", "-q", "-b", "task/10-fast-forwarded", wt("task/10-fast-forwarded"), "origin/main~1");
  git(wt("task/10-fast-forwarded"), "merge", "-q", "--ff-only", "origin/main");
  mergedWorktree("fix/11-no-reflog", true);
  git(mainRoot, "reflog", "expire", "--expire=all", "refs/heads/fix/11-no-reflog");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/12-ff-merged", wt("fix/12-ff-merged"), "origin/main");
  commitIn("fix/12-ff-merged", "fix-12-ff-merged");
  git(wt("fix/12-ff-merged"), "push", "-q", "-u", "origin", "fix/12-ff-merged");
  git(mainRoot, "merge", "-q", "--ff-only", "fix/12-ff-merged");
  git(mainRoot, "push", "-q", "origin", "main");
  git(mainRoot, "push", "-q", "origin", "--delete", "fix/12-ff-merged");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/14-base", wt("fix/14-base"), "origin/main");
  commitIn("fix/14-base", "fix-14-base");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/13-stacked-ff", wt("fix/13-stacked-ff"), "origin/main");
  git(wt("fix/13-stacked-ff"), "merge", "-q", "--ff-only", "fix/14-base");
  git(wt("fix/14-base"), "push", "-q", "-u", "origin", "fix/14-base");
  git(mainRoot, "merge", "--no-ff", "-q", "-m", "Merge fix/14-base", "fix/14-base");
  git(mainRoot, "push", "-q", "origin", "main");
  git(mainRoot, "push", "-q", "origin", "--delete", "fix/14-base");
  mergedWorktree("fix/15-junction", true);
  const outside = path.join(scratch, "outside", "nm");
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "precious.txt"), "do not delete\n");
  fs.symlinkSync(outside, path.join(wt("fix/15-junction"), "node_modules"), WIN ? "junction" : "dir");
  await sleep(800);
  const made = ["fix/1-merged-gone", "fix/11-no-reflog", "fix/12-ff-merged", "fix/13-stacked-ff", "fix/14-base", "fix/15-junction", "fix/3-dirty", "fix/4-fresh", "fix/5-stacked", "fix/6-in-use", "fix/7-held", "fix/8-remote-ahead", ...(WIN ? ["fix/9-deep"] : []), "main", "task/10-fast-forwarded"].sort();
  assert.deepEqual(branches(), made);
  const before = made.length;
  assert.equal(worktreePaths(), before);
  assert.equal(git(mainRoot, "reflog", "show", "--format=%H", "refs/heads/fix/11-no-reflog"), "", "the reflog of fix/11-no-reflog did not expire");
  assert.equal(git(mainRoot, "rev-list", "--count", "refs/heads/fix/13-stacked-ff", "^refs/remotes/origin/main"), "0", "fix/13-stacked-ff is not merged");
  if (WIN) assert.equal(git(wt("fix/15-junction"), "status", "--porcelain", "--ignored=matching"), "!! node_modules/", "the junction is not an ignored directory to git");
  else assert.equal(git(wt("fix/15-junction"), "status", "--porcelain", "--ignored=matching"), "!! node_modules", "git reports the ignored POSIX symlink as a file-type entry");

  const driverDir = (branch) => checkoutDir(wt(branch), { IMPOWER_DRIVER_HOME: driverHome });
  const session = (branch, { claimAt, pid }) => {
    const profile = path.join(driverDir(branch), "abc123", "profile");
    fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
    fs.writeFileSync(path.join(profile, "Default", "cache.bin"), Buffer.alloc(4096));
    if (claimAt != null) fs.writeFileSync(path.join(profile, PROFILE_CLAIM_FILE), JSON.stringify({ session: "s", at: claimAt }));
    if (pid != null) fs.writeFileSync(path.join(driverDir(branch), "abc123", "state.json"), JSON.stringify({ pid, url: "http://localhost:1" }));
  };
  session("fix/1-merged-gone", { claimAt: Date.now() - 2 * 60 * 60_000 });
  session("fix/12-ff-merged", { claimAt: Date.now() - 60_000 });
  session("fix/14-base", { pid: process.pid });
  session("fix/3-dirty", { claimAt: Date.now() - 2 * 60 * 60_000 });
  const extra = (branch, name) => {
    const profile = path.join(driverDir(branch), name, "profile");
    fs.mkdirSync(profile, { recursive: true });
    return profile;
  };
  const staleLock = path.join(extra("fix/1-merged-gone", "lockstale"), `${PROFILE_CLAIM_FILE}.lock`);
  fs.writeFileSync(staleLock, "123-dead");
  fs.utimesSync(staleLock, new Date(Date.now() - 60 * 60_000), new Date(Date.now() - 60 * 60_000));
  const freshLock = path.join(extra("fix/12-ff-merged", "lockfresh"), `${PROFILE_CLAIM_FILE}.lock`);
  fs.writeFileSync(freshLock, "456-live");
  fs.writeFileSync(path.join(extra("fix/12-ff-merged", "badclaim"), PROFILE_CLAIM_FILE), '{"session":');
  extra("fix/12-ff-merged", "linkrecord");
  let linked = true;
  try {
    fs.symlinkSync(path.join(scratch, "no-such-record.json"), path.join(driverDir("fix/12-ff-merged"), "linkrecord", "state.json"), "file");
  } catch (err) {
    if (err.code !== "EPERM") throw err;
    linked = false;
  }
  const profileUser = hold(scratch, path.join(driverDir("fix/14-base"), "abc123", "profile"));
  const orphan = path.join(driverHome, "0123456789ab");
  fs.mkdirSync(path.join(orphan, "shared", "profile"), { recursive: true });
  const owned = (checkout, sessionFiles = {}) => {
    const driverEnv = { IMPOWER_DRIVER_HOME: driverHome };
    recordCheckoutOwner(checkout, driverEnv);
    const dir = checkoutDir(checkout, driverEnv);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, CHECKOUT_OWNER_FILE), "utf8")), { checkout: path.resolve(checkout) });
    fs.mkdirSync(path.join(dir, "s1", "profile"), { recursive: true });
    for (const [rel, text] of Object.entries(sessionFiles)) fs.writeFileSync(path.join(dir, "s1", rel), text);
    return dir;
  };
  const ownerGone = owned(path.join(root, "fix", "99-gone-a"));
  const ownerLive = owned(path.join(root, "fix", "99-gone-b"), { "state.json": JSON.stringify({ pid: process.pid }) });
  const ownerClaimed = owned(path.join(root, "fix", "99-gone-c"), { [path.join("profile", PROFILE_CLAIM_FILE)]: JSON.stringify({ session: "s", at: Date.now() }) });
  const ownerPresent = owned(scratch);
  const refreshFreshClaims = () => {
    const now = Date.now();
    fs.writeFileSync(path.join(driverDir("fix/12-ff-merged"), "abc123", "profile", PROFILE_CLAIM_FILE), JSON.stringify({ session: "s", at: now - 60_000 }));
    fs.writeFileSync(path.join(ownerClaimed, "s1", "profile", PROFILE_CLAIM_FILE), JSON.stringify({ session: "s", at: now }));
    const afterThisRun = new Date(now + 60 * 60_000);
    fs.utimesSync(freshLock, afterThisRun, afterThisRun);
  };
  const driverRow = (out, dir) => out.split(/\r?\n/).find((l) => l.includes(`  ${path.basename(dir)}  `));

  await check("driverDirKeeps enforces profile claim and lock expiry boundaries under a controlled clock", () => {
    const baseMs = 1_700_000_000_000;
    const makeDeps = ({ claimAt = null, lockMtimeMs = null }) => {
      const claimPath = path.join("/driver", "s1", "profile", PROFILE_CLAIM_FILE);
      const lockPath = `${claimPath}.lock`;
      const dirent = (name, dir = true) => ({ name, isDirectory: () => dir, isFile: () => !dir });
      return {
        readEntries: (p) => (p === "/driver" ? [dirent("s1", true)] : []),
        lstat: (p) => {
          if (p === claimPath && claimAt !== null) return { isSymbolicLink: () => false, mtimeMs: claimAt };
          if (p === lockPath && lockMtimeMs !== null) return { isSymbolicLink: () => false, mtimeMs: lockMtimeMs };
          const err = new Error("ENOENT");
          err.code = "ENOENT";
          throw err;
        },
        readFile: (p) => {
          if (p === claimPath && claimAt !== null) return JSON.stringify({ session: "s", at: claimAt });
          throw new Error(`unexpected read ${p}`);
        },
        pidAlive: () => false,
        pid: () => 99999,
      };
    };
    const procs = { ok: true, list: [] };
    assert.deepEqual(
      driverDirKeeps("/driver", makeDeps({ claimAt: baseMs - 60_000 }), baseMs, procs),
      [`session s1: its profile was claimed 1 min ago, under the driver's ${PROFILE_CLAIM_MS / 60_000} min`],
    );
    assert.deepEqual(
      driverDirKeeps("/driver", makeDeps({ claimAt: baseMs - (PROFILE_CLAIM_MS - 1) }), baseMs, procs),
      [`session s1: its profile was claimed ${PROFILE_CLAIM_MS / 60_000} min ago, under the driver's ${PROFILE_CLAIM_MS / 60_000} min`],
    );
    assert.deepEqual(
      driverDirKeeps("/driver", makeDeps({ claimAt: baseMs - PROFILE_CLAIM_MS }), baseMs, procs),
      [],
    );
    assert.deepEqual(
      driverDirKeeps("/driver", makeDeps({ lockMtimeMs: baseMs - PROFILE_LOCK_STALE_MS }), baseMs, procs),
      ["session s1: a launch holds its profile claim lock"],
    );
    assert.deepEqual(
      driverDirKeeps("/driver", makeDeps({ lockMtimeMs: baseMs - (PROFILE_LOCK_STALE_MS + 1) }), baseMs, procs),
      [],
    );
  });

  await check("as a command, --apply on a repository that never recorded origin/HEAD exits 1 and touches nothing, until `git remote set-head` records it", () => {
    const r = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: origin\/HEAD is not recorded in .*, so which branch is the default cannot be told beyond main; `git remote set-head origin --auto` records it; nothing was touched/);
    assert.equal(worktreePaths(), before);
    assert.deepEqual(branches(), made);
    assert.ok(!fs.existsSync(path.join(mainRoot, ".git", LOG_NAME)), "a refused run wrote the log");
    git(mainRoot, "remote", "set-head", "origin", "--auto");
    assert.equal(git(mainRoot, "symbolic-ref", "-q", "refs/remotes/origin/HEAD"), "refs/remotes/origin/main");
  });

  await check("as a command, run from a worktree it exits 1 naming the main checkout", () => {
    const r = cli(wt("fix/1-merged-gone"), "--apply", "--root", mainRoot);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: run from the main checkout/);
    assert.ok(fs.existsSync(wt("fix/1-merged-gone")));
  });

  await check("as a command, --apply without --root, with the wrong one, or with a relative one, exits 1 and touches nothing", () => {
    let r = cli(mainRoot, "--apply");
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: --apply needs --root <path>, the main checkout it is to act on/);
    r = cli(mainRoot, "--apply", "--root", scratch);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: --root .* is not the main checkout the current directory belongs to, .*; nothing was touched/);
    r = cli(mainRoot, "--apply", "--root", ".");
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /ERROR: --root \. is not an absolute path; --root names the main checkout in full/);
    assert.equal(worktreePaths(), before);
    assert.deepEqual(branches(), made);
    assert.ok(!fs.existsSync(path.join(mainRoot, ".git", LOG_NAME)), "a refused run wrote the log");
  });

  await check("as a command, the dry run on a real repository classifies and removes nothing", () => {
    refreshFreshClaims();
    const r = cli(mainRoot);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["main", "keep", "the main checkout"],
      ["fix/1-merged-gone", "remove", "merged into origin/main; no origin/fix/1-merged-gone; takes 1 ignored path with it (.env.local)"],
      ["fix/3-dirty", "keep", "uncommitted changes (1 file)"],
      ["fix/4-fresh", "keep", "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (no origin/fix/4-fresh); a fresh worktree a session may be working in"],
      ["fix/5-stacked", "keep", "no commit was made on the branch: its reflog holds its creation and no commit since (no origin/fix/5-stacked); a fresh worktree a session may be working in"],
      ["fix/6-in-use", "keep", `its path is on the command line of pid ${inUse.pid} (`],
      ["fix/7-held", "remove", "merged into origin/main; no origin/fix/7-held"],
      ["fix/8-remote-ahead", "keep", "origin/fix/8-remote-ahead has 1 commit not on origin/main and this branch is behind it; a pull request may be open"],
      ...(WIN ? [["fix/9-deep", "remove", "merged into origin/main; no origin/fix/9-deep; takes 1 ignored path with it (.deep/)"]] : []),
      ["task/10-fast-forwarded", "keep", "no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (no origin/task/10-fast-forwarded)"],
      ["fix/11-no-reflog", "keep", "its reflog records neither a commit nor its creation, so whether a commit was made on it cannot be told, and its tip is off origin/main's first-parent line (no origin/fix/11-no-reflog); left for a person"],
      ["fix/12-ff-merged", "remove", "merged into origin/main; no origin/fix/12-ff-merged"],
      ["fix/13-stacked-ff", "keep", "no commit was made on the branch: its reflog holds its creation and no commit since (no origin/fix/13-stacked-ff); a fresh worktree a session may be working in"],
      ["fix/14-base", "remove", "merged into origin/main; no origin/fix/14-base"],
      ["fix/15-junction", "keep", `1 link inside it points outside it (node_modules -> ${outside}); ${LINK_ADVICE}`],
    ]);
    assert.match(r.out, new RegExp(`Run again with --apply --root .* to remove the ${WIN ? 5 : 4}\\.`));
    assert.ok(fs.existsSync(wt("fix/1-merged-gone")), "the dry run removed a directory");
    assert.equal(worktreePaths(), before);
    assert.ok(!fs.existsSync(path.join(mainRoot, ".git", LOG_NAME)), "the dry run wrote the log");
    assert.match(r.out, new RegExp(`web editor driver directories under ${driverHome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`));
    assert.match(driverRow(r.out, driverDir("fix/1-merged-gone")) ?? "", /^remove\s+\S+\s+4\.0 KB\s+the driver directory of .*fix.1-merged-gone, which would be removed; no session in it is in use$/);
    assert.match(driverRow(r.out, driverDir("fix/12-ff-merged")) ?? "", /^keep\s.*session abc123: its profile was claimed \d+ min ago, under the driver's 30 min/);
    const kept12 = driverRow(r.out, driverDir("fix/12-ff-merged")) ?? "";
    assert.match(kept12, /session lockfresh: a launch holds its profile claim lock/);
    assert.match(kept12, /session badclaim: its profile claim could not be read/);
    if (linked) assert.match(kept12, /session linkrecord: its server record is a link/);
    else console.log("SKIP: a dangling server record link (creating a symlink needs a privilege this account lacks)");
    assert.match(driverRow(r.out, driverDir("fix/14-base")) ?? "", new RegExp(`^keep\\s.*session abc123: its server record names pid ${process.pid}, still running.*its path is on the command line of pid ${profileUser.pid} \\(`));
    assert.match(driverRow(r.out, orphan) ?? "", /^remove\s.*it matches no worktree and holds no owner record, which every driver launch writes, so no driver has run in it since records began; no session in it is in use$/);
    assert.match(driverRow(r.out, ownerGone) ?? "", /^remove\s.*its recorded checkout .*99-gone-. no longer exists; no session in it is in use$/);
    assert.match(driverRow(r.out, ownerLive) ?? "", new RegExp(`^keep\\s.*99-gone-. no longer exists; session s1: its server record names pid ${process.pid}, still running`));
    assert.match(driverRow(r.out, ownerClaimed) ?? "", /^keep\s.*99-gone-. no longer exists; session s1: its profile was claimed \d+ min ago/);
    assert.match(driverRow(r.out, ownerPresent) ?? "", /^keep\s.*its recorded checkout .* still exists$/);
    assert.equal(driverRow(r.out, driverDir("fix/3-dirty")), undefined, "the directory of a worktree that stays was listed");
    assert.ok(fs.existsSync(driverDir("fix/1-merged-gone")), "the dry run removed a driver directory");
  });

  await check("as a command, --apply removes the merged worktrees and their branches, takes one with paths over 260 characters through git, keeps the dirty one, the fresh ones, the expired one and a held tree untouched, and records every row with a removing row before each removal", () => {
    refreshFreshClaims();
    const r = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["fix/1-merged-gone", "removed"],
      ["fix/3-dirty", "kept"],
      ["fix/5-stacked", "kept"],
      ["fix/6-in-use", "kept", "its path is on the command line of pid"],
      ["fix/11-no-reflog", "kept"],
      ["fix/12-ff-merged", "removed"],
      ["fix/13-stacked-ff", "kept"],
      ["fix/14-base", "removed"],
      ["fix/15-junction", "kept", "1 link inside it points outside it (node_modules -> "],
      ["task/10-fast-forwarded", "kept"],
    ]);
    assert.equal(fs.existsSync(wt("fix/1-merged-gone")), false, "fix/1-merged-gone is still on disk");
    assert.equal(fs.existsSync(wt("fix/12-ff-merged")), false, "fix/12-ff-merged is still on disk");
    assert.equal(fs.existsSync(wt("fix/14-base")), false, "fix/14-base is still on disk");
    assert.ok(fs.existsSync(path.join(outside, "precious.txt")), "the file the junction points at, outside the worktrees root, is gone");
    assert.ok(fs.existsSync(path.join(wt("fix/15-junction"), ".git")), "the tree holding the junction lost its .git link");
    assert.ok(fs.existsSync(path.join(wt("fix/3-dirty"), "scratch.sd")), "the dirty tree lost its file");
    assert.ok(fs.existsSync(wt("task/10-fast-forwarded")), "the fast-forwarded fresh tree is gone");
    assert.ok(fs.existsSync(wt("fix/13-stacked-ff")), "the fresh tree fast-forwarded onto a merged branch is gone");
    assert.ok(fs.existsSync(wt("fix/11-no-reflog")), "the tree whose reflog expired is gone");
    const logged = readLogRows(fs.readFileSync(path.join(mainRoot, ".git", LOG_NAME), "utf8"));
    assert.equal(logged[0].run, `--apply --root ${mainRoot}`);
    const removed = ["fix/1-merged-gone", "fix/12-ff-merged", "fix/14-base", ...(WIN ? ["fix/9-deep"] : ["fix/7-held"])].sort();
    assert.deepEqual(logged.filter((row) => row.decision === "removed" && row.branch).map((row) => row.branch).sort(), removed);
    assert.deepEqual(logged.filter((row) => row.decision === "removing" && row.branch).map((row) => row.branch).sort(), [...removed, ...(WIN ? ["fix/7-held"] : [])].sort(), "a removing row is missing or extra");
    for (const b of removed) assert.ok(logged.findIndex((row) => row.decision === "removing" && row.branch === b) < logged.findIndex((row) => row.decision === "removed" && row.branch === b), `the removing row for ${b} is not before its outcome`);
    assert.match(logged.findLast((row) => row.summary).summary, /^Removed \d worktrees/);
    assert.match(driverRow(r.out, driverDir("fix/1-merged-gone")) ?? "", /^removed\s/);
    assert.equal(fs.existsSync(driverDir("fix/1-merged-gone")), false, "the removed worktree's driver directory is still there");
    for (const b of ["fix/12-ff-merged", "fix/14-base", "fix/3-dirty"]) assert.ok(fs.existsSync(path.join(driverDir(b), "abc123", "profile", "Default", "cache.bin")), `the driver directory of ${b} lost its profile`);
    assert.equal(fs.existsSync(orphan), false, "the unattributed driver directory no session uses is still there");
    assert.match(driverRow(r.out, ownerGone) ?? "", /^removed\s/);
    assert.equal(fs.existsSync(ownerGone), false, "the directory whose recorded checkout is gone is still there");
    for (const d of [ownerLive, ownerClaimed, ownerPresent]) assert.ok(fs.existsSync(d), `--apply removed the retained driver directory ${d}`);
    assert.ok(logged.some((row) => row.decision === "removed" && row.path === driverDir("fix/1-merged-gone")), "the driver directory's removal was not recorded");
    if (!WIN) return skip("the held tree and the part-way failure under --apply", "it depends on the system refusing a rename or a long path");
    expectRows(r.out, [
      ["fix/7-held", "kept", "the directory could not be renamed (EPERM), which on Windows happens while a process has a file open or its current directory inside it; no process names the path"],
      ["fix/9-deep", "removed", "merged into origin/main; no origin/fix/9-deep"],
    ]);
    assert.doesNotMatch(r.out, /stopped part-way|Filename too long/);
    assert.match(r.out, /Removed 4 worktrees and their branches/);
    assert.equal(fs.existsSync(wt("fix/9-deep")), false, "fix/9-deep is still on disk");
    assert.ok(fs.existsSync(path.join(wt("fix/7-held"), ".git")), "the held tree lost its .git link");
    assert.ok(fs.existsSync(path.join(wt("fix/7-held"), "fix-7-held.txt")), "the held tree lost a tracked file");
    assert.equal(git(wt("fix/7-held"), "status", "--porcelain"), "", "the held tree is no longer clean");
    assert.deepEqual(branches(), ["fix/11-no-reflog", "fix/13-stacked-ff", "fix/15-junction", "fix/3-dirty", "fix/4-fresh", "fix/5-stacked", "fix/6-in-use", "fix/7-held", "fix/8-remote-ahead", "main", "task/10-fast-forwarded"]);
    assert.equal(worktreePaths(), before - 4);
  });

  await check("as a command, once the holder is gone the next --apply removes the tree it kept", async () => {
    if (!WIN) return skip("the held tree's second run", "it depends on the system refusing a rename or a long path");
    await stopHolder(held);
    const r = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [["fix/7-held", "removed"]]);
    assert.equal(fs.existsSync(wt("fix/7-held")), false, "fix/7-held is still on disk");
    assert.deepEqual(branches(), ["fix/11-no-reflog", "fix/13-stacked-ff", "fix/15-junction", "fix/3-dirty", "fix/4-fresh", "fix/5-stacked", "fix/6-in-use", "fix/8-remote-ahead", "main", "task/10-fast-forwarded"]);
    assert.equal(worktreePaths(), before - 5);
    const runs = readLogRows(fs.readFileSync(path.join(mainRoot, ".git", LOG_NAME), "utf8")).filter((row) => row.run);
    assert.equal(runs.length, 2, "the log does not hold both runs");
  });

  await check("as a command, a stranded branch's commits are read again before -D is advised, and a branch a worktree holds is not listed as stranded", () => {
    git(mainRoot, "branch", "loose/1", "origin/fix/8-remote-ahead");
    assert.equal(git(mainRoot, "rev-list", "--count", "refs/heads/loose/1", "^refs/remotes/origin/main"), "1");
    const seed = (obj) => `${JSON.stringify({ at: "t9", ...obj })}\n`;
    fs.appendFileSync(path.join(mainRoot, ".git", LOG_NAME), seed({ decision: "failed", path: wt("loose/1"), branch: "loose/1", why: "merged" }) + seed({ decision: "failed", path: wt("fix/4-fresh-old"), branch: "fix/4-fresh", why: "merged" }));
    const r = cli(mainRoot);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [["loose/1", "keep", "its branch loose/1 is still local and no worktree holds it: the --apply run at t9 failed to remove it (merged); it holds 1 commit not on origin/main; left for a person"]]);
    assert.ok(!rowFor(r.out, "  loose/1  ").row.includes("branch -D"), "a branch holding a commit not on origin/main is advised -D");
    assert.equal(r.out.split(/\r?\n/).filter((l) => l.includes("  fix/4-fresh  ")).length, 1, "fix/4-fresh, checked out in a worktree, was listed as stranded too");
    assert.ok(!r.out.includes("4-fresh-old"), "the old path of a branch a worktree holds was listed");
    assert.match(r.out, /1 branch whose worktree is gone is still local \(loose\/1\)\./);
    assert.ok(branches().includes("loose/1"), "the dry run deleted the stranded branch");
  });

  const elsewhere = path.join(scratch, "other-disk", "trees");
  const moveOut = (branch) => {
    const to = path.join(elsewhere, ...branch.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    git(mainRoot, "worktree", "move", wt(branch), to);
    return to;
  };
  const rowOf = (out, name) => out.split(/\r?\n/).find((l) => new RegExp(`^\\w+\\s+\\S*${name}\\s`).test(l)) ?? `(no row for ${name} in:\n${out})`;

  await check("as a command, a merged ticket worktree in any other folder is listed, removed under --apply with its branch, and removed by name", () => {
    mergedWorktree("chore/75-elsewhere", true);
    mergedWorktree("docs/76-elsewhere", true);
    const applied = moveOut("chore/75-elsewhere");
    const named = moveOut("docs/76-elsewhere");
    const dry = cli(mainRoot);
    assert.match(rowOf(dry.out, "75-elsewhere"), /^remove\s.*merged into origin\/main/);
    assert.match(rowOf(dry.out, "76-elsewhere"), /^remove\s.*merged into origin\/main/);
    const byName = cli(mainRoot, "--apply", "--root", mainRoot, "--remove", named);
    assert.equal(byName.status, 0, byName.out);
    assert.match(rowOf(byName.out, "76-elsewhere"), /^removed\s/);
    assert.ok(!fs.existsSync(path.dirname(named)) && fs.existsSync(elsewhere), "the empty type directory stays, or the folder went with it");
    assert.ok(!branches().includes("docs/76-elsewhere"), "the merged branch is still there");
    const run = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(rowOf(run.out, "75-elsewhere"), /^removed\s/);
    assert.ok(!fs.existsSync(path.dirname(applied)) && fs.existsSync(elsewhere), "the empty type directory stays, or the folder went with it");
    assert.ok(!branches().includes("chore/75-elsewhere"), "the branch is still there");
    assert.ok(!git(mainRoot, "worktree", "list", "--porcelain").includes("75-elsewhere"), "git still lists the worktree");
  });

  await check("as a command, --apply leaves no directory of a merged worktree that holds links into itself", () => {
    mergedWorktree("chore/78-links-inside", true);
    const at = wt("chore/78-links-inside");
    const real = path.join(at, ".deep", "real");
    fs.mkdirSync(real, { recursive: true });
    fs.writeFileSync(path.join(real, "f.txt"), "x");
    fs.mkdirSync(path.join(at, "node_modules"));
    for (const name of ["a", "b"]) fs.symlinkSync(real, path.join(at, "node_modules", name), "junction");
    const r = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.equal(r.status, 0, r.out);
    assert.match(rowOf(r.out, "78-links-inside"), /^removed\s/);
    assert.ok(!fs.existsSync(at), `${at} was reported removed and is still there`);
    assert.ok(!branches().includes("chore/78-links-inside"), "the branch is still there");
  });

  await check("as a command, --apply keeps a merged worktree that holds another one, whose uncommitted work stays", () => {
    mergedWorktree("chore/77-holder", true);
    const inner = path.join(wt("chore/77-holder"), ".deep", "inner");
    git(mainRoot, "worktree", "add", "-q", "-b", "try-inner", inner, "origin/main");
    fs.writeFileSync(path.join(inner, "work.txt"), "unsaved\n");
    const r = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(rowOf(r.out, "77-holder"), /^kept\s+\S+\s+chore\/77-holder\s+[\d.]+ K?B\s+it holds another worktree \(\S*inner\), which would go with it; remove that one first$/);
    assert.equal(fs.readFileSync(path.join(inner, "work.txt"), "utf8"), "unsaved\n");
  });

  await check("as a command, a worktree holding main while the main checkout is parked elsewhere is kept as the default branch", () => {
    git(mainRoot, "checkout", "-q", "-b", "wip/parked");
    git(mainRoot, "worktree", "add", "-q", wt("main-copy"), "main");
    const r = cli(mainRoot);
    assert.equal(r.status, 0, r.out);
    expectRows(r.out, [
      ["wip/parked", "keep", "the main checkout"],
      [path.relative(scratch, wt("main-copy")), "keep", "  main  ", "the default branch main, which is never removed wherever it is checked out"],
    ]);
    assert.ok(branches().includes("main"), "the local main is gone");
  });

  await check("job removal refuses a regular file in place of its directory", () => {
    const file = path.join(scratch, "not-a-job-directory");
    fs.writeFileSync(file, "kept");
    assert.throws(() => removeJobDir(file), { code: "ENOTDIR" });
    assert.equal(fs.readFileSync(file, "utf8"), "kept");
  });

  await check("job removal retries a busy link without touching its target", () => {
    const dir = path.join(scratch, "retry-job");
    const outside = path.join(scratch, "retry-target");
    const sentinel = path.join(outside, "kept.txt");
    const link = path.join(dir, "nested", "link");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(sentinel, "kept");
    fs.symlinkSync(outside, link, "junction");
    assert.equal(fs.readFileSync(path.join(link, "kept.txt"), "utf8"), "kept");

    const unlink = fs.unlinkSync;
    const rmdir = fs.rmdirSync;
    const busy = Object.assign(new Error("link is briefly busy"), { code: "EBUSY" });
    let attempts = 0;
    try {
      fs.unlinkSync = (target, ...args) => {
        if (target === link && ++attempts === 1) throw busy;
        return unlink(target, ...args);
      };
      fs.rmdirSync = (target, ...args) => {
        if (target === link && attempts === 1) throw busy;
        return rmdir(target, ...args);
      };
      assert.doesNotThrow(() => assert.equal(removeJobDir(dir), 1));
      assert.equal(attempts, 2);
      assert.ok(!fs.existsSync(dir), "job directory remained after retry");
    } finally {
      fs.unlinkSync = unlink;
      fs.rmdirSync = rmdir;
      assert.equal(fs.readFileSync(sentinel, "utf8"), "kept");
    }
  });

  await check("job removal unlinks a link whose target is gone and finishes when another removal takes a link first", () => {
    const dir = path.join(scratch, "dangling-job");
    const scope = path.join(dir, "round-1", "base-regression", "node_modules", "@impower");
    const target = path.join(scratch, "dangling-job-target");
    const link = path.join(scope, "codemirror-vscode-language");
    const taken = path.join(scope, "taken-first");
    fs.mkdirSync(scope, { recursive: true });
    fs.mkdirSync(target);
    fs.symlinkSync(target, link, "junction");
    fs.symlinkSync(target, taken, "junction");
    fs.rmdirSync(target);
    assert.ok(fs.lstatSync(link).isSymbolicLink() && !fs.existsSync(link), "the fixture's link is not dangling");

    const unlink = fs.unlinkSync;
    let takenAttempts = 0;
    try {
      fs.unlinkSync = (file, ...args) => {
        if (file === taken && ++takenAttempts === 1) unlink(file, ...args);
        return unlink(file, ...args);
      };
      assert.equal(removeJobDir(dir), 1);
    } finally {
      fs.unlinkSync = unlink;
    }
    assert.equal(takenAttempts, 1);
    assert.ok(!fs.existsSync(dir), "job directory with a dangling link remained");
  });

  await check("final job removal retries a transient directory read and rescans a nonempty directory", () => {
    const dir = path.join(scratch, "retry-final-job");
    const nested = path.join(dir, "nested");
    const outside = path.join(scratch, "retry-final-target");
    const sentinel = path.join(outside, "kept.txt");
    const link = path.join(nested, "link");
    fs.mkdirSync(nested, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(sentinel, "kept");
    fs.symlinkSync(outside, link, "junction");
    assert.equal(fs.readFileSync(path.join(link, "kept.txt"), "utf8"), "kept");

    const readdir = fs.readdirSync;
    const rmdir = fs.rmdirSync;
    let guardCalls = 0;
    let finalReads = 0;
    let addedEntry = false;
    try {
      fs.readdirSync = (target, ...args) => {
        if (target === nested && guardCalls === 4 && ++finalReads === 1) {
          throw Object.assign(new Error("directory is briefly unreadable"), { code: "EMFILE" });
        }
        return readdir(target, ...args);
      };
      fs.rmdirSync = (target, ...args) => {
        if (target === nested && !addedEntry) {
          fs.writeFileSync(path.join(nested, "arrived.txt"), "new");
          addedEntry = true;
        }
        return rmdir(target, ...args);
      };
      assert.doesNotThrow(() => assert.equal(removeJobDir(dir, () => { guardCalls++; }), 1));
      assert.equal(guardCalls, 4);
      assert.equal(finalReads, 3);
      assert.ok(addedEntry);
      assert.ok(!fs.existsSync(dir), "job directory remained after final-pass retries");
    } finally {
      fs.readdirSync = readdir;
      fs.rmdirSync = rmdir;
      assert.equal(fs.readFileSync(sentinel, "utf8"), "kept");
    }
  });

  await check("as a command, the dry run lists job directories and --apply removes only the removable one, leaving a junction's target intact", () => {
    const jobs = path.join(scratch, "impower.review-jobs");
    const outside = path.join(scratch, "junction-target");
    fs.mkdirSync(path.join(outside, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(outside, "node_modules", "kept.js"), "kept");
    const deadJob = path.join(jobs, "test-dead");
    fs.mkdirSync(path.join(deadJob, "probe"), { recursive: true });
    fs.writeFileSync(path.join(deadJob, "owner.jsonl"), JSON.stringify({ event: "test-owner", pid: process.pid, start: "1" }) + "\n");
    fs.symlinkSync(path.join(outside, "node_modules"), path.join(deadJob, "probe", "node_modules"), "junction");
    const goneTarget = path.join(scratch, "gone-junction-target");
    const danglingLink = path.join(deadJob, "round-1", "node_modules", "@impower", "codemirror-vscode-language");
    fs.mkdirSync(path.dirname(danglingLink), { recursive: true });
    fs.mkdirSync(goneTarget);
    fs.symlinkSync(goneTarget, danglingLink, "junction");
    fs.rmdirSync(goneTarget);
    assert.ok(fs.lstatSync(danglingLink).isSymbolicLink() && !fs.existsSync(danglingLink), "the fixture's link is not dangling");
    const liveJob = path.join(jobs, "test-live");
    fs.mkdirSync(liveJob, { recursive: true });
    fs.writeFileSync(path.join(liveJob, "owner.jsonl"), JSON.stringify({ event: "test-owner", pid: process.pid }) + "\n");
    fs.mkdirSync(path.join(jobs, "pr-5", "round-1"), { recursive: true });
    const dry = cli(mainRoot);
    assert.equal(dry.status, 0, dry.out);
    assert.match(dry.out, new RegExp(`review job directories under ${jobs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`));
    assert.match(dry.out, /^remove\s+test-dead\s+[\d.]+ K?B\s+a test's scratch directory/m);
    assert.match(dry.out, new RegExp(`^keep\\s+test-live\\s+[\\d.]+ K?B\\s+its journal records 1 process still running \\(pid ${process.pid}\\)`, "m"));
    assert.match(dry.out, /^keep\s+pr-5\s+[\d.]+ K?B\s+the state of #5 could not be read/m);
    assert.ok(fs.existsSync(deadJob), "the dry run removed a job directory");
    const applied = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(applied.out, /^removed\s+test-dead\s+.*2 links unlinked first, targets untouched/m);
    assert.match(applied.out, /^kept\s+test-live/m);
    assert.match(applied.out, /^kept\s+pr-5/m);
    assert.ok(!fs.existsSync(deadJob), "--apply left the removable job directory");
    assert.ok(fs.existsSync(liveJob) && fs.existsSync(path.join(jobs, "pr-5")), "--apply removed a retained job directory");
    assert.equal(fs.readFileSync(path.join(outside, "node_modules", "kept.js"), "utf8"), "kept", "removing the job directory deleted the junction's target");
  });

  await check("as a command, the dry run lists the main checkout's redgreen snapshots under .tmp and its test-suite runs, and --apply removes only the removable ones and logs them", () => {
    const dayAgo = new Date(Date.now() - 30 * 3_600_000);
    const snapshots = path.join(mainRoot, ".tmp");
    const redgreen = (name, files) => {
      const dir = path.join(snapshots, name);
      fs.mkdirSync(dir, { recursive: true });
      for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), text);
      fs.utimesSync(dir, dayAgo, dayAgo);
      return dir;
    };
    const oldSnap = redgreen("redgreen-cmdold", { "red.log": "red", "owner.json": JSON.stringify({ pid: process.pid, start: "1" }) });
    const heldSnap = redgreen("redgreen-cmdheld", { "owner.json": JSON.stringify({ pid: process.pid }) });
    const suites = path.join(mainRoot, ".git", "test-suites");
    const finished = path.join(suites, "finished-run");
    const live = path.join(suites, "live-run");
    fs.mkdirSync(finished, { recursive: true });
    fs.writeFileSync(path.join(finished, "run.json"), JSON.stringify({ version: 1, active: false, owner: { pid: process.pid, start: "1" }, attempts: [] }));
    fs.mkdirSync(live, { recursive: true });
    fs.writeFileSync(path.join(live, "run.json"), JSON.stringify({ version: 1, active: true, owner: { pid: process.pid }, attempts: [] }));
    const dry = cli(mainRoot);
    assert.match(dry.out, new RegExp(`redgreen snapshots under ${snapshots.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`));
    assert.match(dry.out, /^remove\s+redgreen-cmdold\s+\S+ B\s+a redgreen snapshot last written 30\.0 h ago/m);
    assert.match(dry.out, new RegExp(`^keep\\s+redgreen-cmdheld\\s.*its owner\\.json names pid ${process.pid}, which is running`, "m"));
    assert.match(dry.out, /^remove\s+finished-run\s.*a finished test-suite run/m);
    assert.match(dry.out, new RegExp(`^keep\\s+live-run\\s.*its coordinator pid ${process.pid} is running`, "m"));
    assert.ok(fs.existsSync(oldSnap) && fs.existsSync(finished), "the dry run removed a scratch directory");
    const applied = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(applied.out, /^removed\s+redgreen-cmdold/m);
    assert.match(applied.out, /^removed\s+finished-run/m);
    assert.match(applied.out, /^kept\s+redgreen-cmdheld/m);
    assert.match(applied.out, /^kept\s+live-run/m);
    assert.ok(!fs.existsSync(oldSnap) && !fs.existsSync(finished), "--apply left a removable scratch directory");
    assert.ok(fs.existsSync(heldSnap) && fs.existsSync(live), "--apply removed a retained scratch directory");
    const logged = readLogRows(fs.readFileSync(path.join(mainRoot, ".git", LOG_NAME), "utf8")).filter((r) => r.decision === "removed" && r.path).map((r) => path.basename(r.path));
    assert.ok(logged.includes("redgreen-cmdold") && logged.includes("finished-run"), `the log does not record the scratch removals: ${logged.join(", ")}`);
  });

  await check("as a command, the dry run lists the filer job directories with sizes and reasons, and --apply removes the finished runs only and logs them", () => {
    const filerJobs = `${mainRoot}.filer-jobs`;
    const job = (name, record, extra = {}) => {
      const dir = path.join(filerJobs, name);
      fs.mkdirSync(dir, { recursive: true });
      if (record) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(record));
      for (const [rel, text] of Object.entries(extra)) fs.writeFileSync(path.join(dir, rel), text);
      return dir;
    };
    const kept = wt("fix/3-dirty");
    const done = job("job-done", { version: 2, state: "removed", tree: path.join(root, "repro", "filer-done") }, { "repro.log": "x".repeat(100) });
    const gone = job("job-gone", { version: 2, state: "active", tree: path.join(root, "repro", "filer-gone") });
    const live = job("job-live", { version: 2, state: "active", tree: kept });
    const locked = job("job-locked", { version: 2, state: "removed", tree: path.join(root, "repro", "filer-locked") }, { "owner.json.lock": JSON.stringify({ pid: process.pid, owner: "o" }) });
    const bare = job("job-bare", null, { "ticket.md": "t" });
    const dry = cli(mainRoot);
    assert.match(dry.out, new RegExp(`filer job directories under ${filerJobs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`));
    assert.match(dry.out, /^remove\s+job-done\s+\S+ B\s+a finished filing run: its run removed its tree$/m);
    assert.match(dry.out, /^remove\s+job-gone\s+\S+ B\s+a finished filing run: its tree .*filer-gone is gone and registered nowhere$/m);
    assert.match(dry.out, /^keep\s+job-live\s.*its tree .*3-dirty is still a registered worktree/m);
    assert.match(dry.out, new RegExp(`^keep\\s+job-locked\\s.*its ownership lock names pid ${process.pid}, still running`, "m"));
    assert.match(dry.out, /^keep\s+job-bare\s.*holds no owner\.json/m);
    assert.match(dry.out, /^5 filer job directories: 2 to remove \(\S+ B\), 3 kept\.$/m);
    for (const d of [done, gone, live, locked, bare]) assert.ok(fs.existsSync(d), `the dry run removed ${d}`);
    const applied = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(applied.out, /^removed\s+job-done/m);
    assert.match(applied.out, /^removed\s+job-gone/m);
    for (const name of ["job-live", "job-locked", "job-bare"]) assert.match(applied.out, new RegExp(`^kept\\s+${name}\\s`, "m"));
    assert.ok(!fs.existsSync(done) && !fs.existsSync(gone), "--apply left a finished filer job");
    for (const d of [live, locked, bare]) assert.ok(fs.existsSync(d), `--apply removed the retained ${d}`);
    const logged = readLogRows(fs.readFileSync(path.join(mainRoot, ".git", LOG_NAME), "utf8")).filter((r) => r.decision === "removed" && r.path).map((r) => path.basename(r.path));
    assert.ok(logged.includes("job-done") && logged.includes("job-gone"), `the log does not record the filer job removals: ${logged.join(", ")}`);
  });

  await check("parseProcesses keeps a process that started while the listing ran, with its age clamped to zero, and reads the age in the platform's unit", () => {
    const win = parseProcesses(["10\t5\t-16\tnode.exe\tnode a.js", "11\t\t\tSystem\t", "12\t5\t2500\tbash.exe\tbash -c x", "junk"].join("\r\n"), true);
    assert.deepEqual(win, [
      { pid: 10, ppid: 5, age: 0, name: "node.exe", cmd: "node a.js" },
      { pid: 11, ppid: null, age: null, name: "System", cmd: "" },
      { pid: 12, ppid: 5, age: 2500, name: "bash.exe", cmd: "bash -c x" },
    ]);
    assert.deepEqual(parseProcesses("  200   1   90 node node b.js\n  201 200 5 sh sh -c y", false), [
      { pid: 200, ppid: 1, age: 90_000, name: "node", cmd: "node b.js" },
      { pid: 201, ppid: 200, age: 5_000, name: "sh", cmd: "sh -c y" },
    ]);
  });

  await check("as a command, --apply prunes a dead worktree record, so git no longer refuses to delete the branch it held", () => {
    mergedWorktree("fix/70-dead-record", true);
    fs.rmSync(wt("fix/70-dead-record"), { recursive: true, force: true });
    const refused = spawnSync("git", ["branch", "-D", "fix/70-dead-record"], { cwd: mainRoot, env, encoding: "utf8", windowsHide: true });
    assert.notEqual(refused.status, 0, "git deleted a branch a dead record still held");
    const before = worktreePaths();
    const applied = cli(mainRoot, "--apply", "--root", mainRoot);
    assert.match(applied.out, /^pruned 1 dead worktree record: .*70-dead-record/m, applied.out);
    assert.equal(worktreePaths(), before - 1, `the dead record is still listed, or another went with it:\n${applied.out}`);
    git(mainRoot, "branch", "-D", "fix/70-dead-record");
  });

  await check("as a command, --remove takes an unmerged worktree named literally on a shell command line, and keeps its branch", () => {
    const target = wt("fix/71-open-pr");
    git(mainRoot, "worktree", "add", "-q", "-b", "fix/71-open-pr", target, "origin/main");
    commitIn("fix/71-open-pr", "fix-71-open-pr");
    git(target, "push", "-q", "-u", "origin", "fix/71-open-pr");
    fs.writeFileSync(path.join(target, ".env.local"), "SECRET=x\n");
    const probe = path.join(scratchTemp, "who-names-it.mjs");
    fs.writeFileSync(probe, `import { liveDeps, usersOf } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};\nconsole.log("NAMING " + usersOf(process.argv[2], liveDeps.processes().list, process.pid).length);\n`);
    const node = `"${process.execPath}"`;
    const trail = WIN ? "" : "; exit $?";
    const r = spawnSync(`${node} "${probe}" "${target}" && ${node} "${SCRIPT}" --apply --root "${mainRoot}" --remove "${target}"${trail}`, { shell: true, cwd: mainRoot, env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    assert.match(out, /NAMING [1-9]/, `no process other than the probe named the path, so the shell the exemption is for was absent:\n${out}`);
    assert.equal(r.status, 0, out);
    assert.match(out, /^removed\s+.*71-open-pr\s.*worktree removed by name/m);
    assert.match(out, /^kept\s+fix\/71-open-pr\s+1 commit not on origin\/main/m);
    assert.ok(!fs.existsSync(target), "the worktree is still there");
    assert.ok(branches().includes("fix/71-open-pr"), "the branch went with it");
    assert.ok(!git(mainRoot, "worktree", "list", "--porcelain").includes("71-open-pr"), "git still lists the worktree");
  });

  await check("as a command, --remove refuses a subdirectory of a worktree holding uncommitted work and leaves the work in place", () => {
    const target = wt("fix/72-dirty-sub");
    git(mainRoot, "worktree", "add", "-q", "-b", "fix/72-dirty-sub", target, "origin/main");
    const src = path.join(target, "src");
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, "t.txt"), "tracked\n");
    git(target, "add", "-A");
    git(target, "commit", "-q", "-m", "src");
    fs.writeFileSync(path.join(src, "t.txt"), "edited\n");
    fs.writeFileSync(path.join(src, "new-work.txt"), "new\n");
    const r = cli(mainRoot, "--apply", "--root", mainRoot, "--remove", src);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /is inside the worktree .*72-dirty-sub; name the worktree itself/);
    assert.equal(fs.readFileSync(path.join(src, "t.txt"), "utf8"), "edited\n");
    assert.equal(fs.readFileSync(path.join(src, "new-work.txt"), "utf8"), "new\n");
  });

  await check("as a command, --remove refuses a worktree whose .git link is gone and leaves its uncommitted work in place", () => {
    const target = wt("fix/73-dirty-broken");
    git(mainRoot, "worktree", "add", "-q", "-b", "fix/73-dirty-broken", target, "origin/main");
    fs.writeFileSync(path.join(target, "README.md"), "edited, not committed\n");
    fs.renameSync(path.join(target, ".git"), path.join(target, ".git.bak"));
    assert.match(git(mainRoot, "worktree", "list", "--porcelain"), /prunable/, "git does not list the worktree as prunable");
    const r = cli(mainRoot, "--apply", "--root", mainRoot, "--remove", target);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /73-dirty-broken is a worktree git can no longer read/);
    assert.equal(fs.readFileSync(path.join(target, "README.md"), "utf8"), "edited, not committed\n");
    fs.renameSync(path.join(target, ".git.bak"), path.join(target, ".git"));
  });

  await check("as a command, --remove refuses a target that is itself a link and leaves what it points at in place", () => {
    const outside = path.join(scratch, "link-target");
    fs.mkdirSync(path.join(outside, "inner"), { recursive: true });
    fs.writeFileSync(path.join(outside, "keep.txt"), "kept");
    const link = wt("fix/74-a-link");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    try {
      fs.symlinkSync(outside, link, "junction");
    } catch (err) {
      console.log(`SKIP: a link named to --remove (creating a link needs a privilege this account lacks: ${err.code})`);
      return;
    }
    const r = cli(mainRoot, "--apply", "--root", mainRoot, "--remove", link);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /is itself a link/);
    assert.ok(fs.lstatSync(link).isSymbolicLink(), "the link was removed");
    assert.equal(fs.readFileSync(path.join(outside, "keep.txt"), "utf8"), "kept");
    try {
      fs.unlinkSync(link);
    } catch {
      fs.rmdirSync(link);
    }
  });

  if (WIN) {
    await check("as a command, --remove refuses a worktree a process holds as its current directory and leaves every file in place", async () => {
      const target = wt("fix/73-held");
      git(mainRoot, "worktree", "add", "-q", "-b", "fix/73-held", target, "origin/main");
      commitIn("fix/73-held", "fix-73-held");
      fs.mkdirSync(path.join(target, "deep"));
      const child = hold(path.join(target, "deep"));
      try {
        const r = cli(mainRoot, "--apply", "--root", mainRoot, "--remove", target);
        assert.equal(r.status, 1, r.out);
        assert.match(r.out, /the directory could not be renamed \(/);
        assert.ok(fs.existsSync(path.join(target, "fix-73-held.txt")), "a tracked file was deleted before the refusal");
        assert.ok(git(mainRoot, "worktree", "list", "--porcelain").includes("73-held"), "git dropped the worktree's record");
      } finally {
        await stopHolder(child);
      }
    });
  } else skip("a worktree held as a current directory is refused by --remove", "the rename probe only sees a held directory on Windows");
} finally {
  for (const h of holders) await stopHolder(h);
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}

await check("journalProcesses reads every recorded pid and refuses a line that is not JSON", () => {
  const rows = [{ event: "coordinator", pid: 11, processIdentity: { pid: 11, start: "a" } }, { event: "identified", childIdentity: { pid: 12, start: "b" } }, { event: "monitor-started", identity: { pid: 13 } }, { event: "finished" }];
  assert.deepEqual([...journalProcesses(rows.map((r) => JSON.stringify(r)).join("\n") + "\n").keys()].sort(), [11, 12, 13]);
  assert.deepEqual([...journalProcesses("").keys()], []);
  assert.equal(journalProcesses(`${JSON.stringify(rows[0])}\n{"event":"runn`), null, "a torn line must make the journal unreadable");
});

await check("with the production process lookup, a journal's recorded start decides between the process it recorded and a reused pid", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-live-start-"));
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore", windowsHide: true });
  try {
    const { processIdentity } = await import(pathToFileURL(path.join(here, "..", "..", "..", "scripts", "reviewer-slots.mjs")).href);
    let real = null;
    for (let i = 0; i < 50 && !real; i++) {
      real = processIdentity(child.pid);
      if (!real) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(real?.start, "the child's process identity could not be read");
    const deps = { ...liveDeps, exec: (cmd) => ({ status: 0, out: cmd === "git" ? `worktree ${path.dirname(dir)}\nHEAD fixture\nbranch refs/heads/main` : "closed PR", err: "" }), pid: () => 1 };
    const ctx = { mainRoot: path.dirname(dir), processes: { ok: true, list: [] } };
    const jobDir = (name, start) => {
      const d = path.join(dir, name);
      fs.mkdirSync(d);
      fs.writeFileSync(path.join(d, "round-1.journal.jsonl"), `${JSON.stringify({ event: "coordinator", pid: child.pid, processIdentity: { pid: child.pid, start } })}\n`);
      return d;
    };
    const same = classifyJob("pr-9", jobDir("pr-9", real.start), deps, ctx);
    assert.equal(same.remove, false, "a job whose recorded process is still running was removable");
    assert.match(same.reason, new RegExp(`still running \\(pid ${child.pid}\\)`));
    const reused = classifyJob("pr-9", jobDir("pr-9-reused", "1"), deps, ctx);
    assert.equal(reused.remove, true, reused.reason);
    const opaque = classifyJob("pr-9", jobDir("pr-9-opaque", "1"), { ...deps, processStart: () => { throw new Error("access denied"); } }, ctx);
    assert.equal(opaque.remove, false);
    assert.match(opaque.reason, new RegExp(`start time cannot be read, so whether it is the recorded one is unknown \\(pid ${child.pid}\\)`));
    assert.doesNotMatch(opaque.reason, /still running/);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check("a detached head on origin/main stays while an operation is in progress, its reflog reaches commits off origin/main, it moved within a day, or git cannot say", () => {
  const det = entry({ branch: null, detached: true });
  const clean = { headOnMain: true, inProgress: [], headLogUnknown: null, headLogOrphans: 0, headIdleMs: 3 * 24 * 3600_000 };
  assert.equal(classify(det, facts(clean)).remove, true, "an idle detached head with nothing in progress was kept");
  kept(det, facts({ ...clean, inProgress: ["rebase-merge"] }), "an operation is in progress in it (rebase-merge)");
  kept(det, facts({ ...clean, headLogOrphans: 2 }), "its HEAD reflog or per-worktree refs (refs/worktree, bisect, rewritten) reach 2 commits that origin/main, every branch, remote and tag do not");
  kept(det, facts({ ...clean, headIdleMs: 5 * 60_000 }), "its HEAD moved 5 min ago, within 24 hours");
  kept(det, facts({ ...clean, headLogUnknown: "its HEAD reflog could not be read (boom)" }), "its HEAD reflog could not be read (boom)");
});

await check("a journal's recorded process still counts only while the pid's start time matches; a bare pid or an unreadable start keeps the number's word", () => {
  const rows = [{ event: "coordinator", pid: 21, processIdentity: { pid: 21, start: "t1" } }, { event: "bare", pid: 22 }];
  const procs = journalProcesses(rows.map((r) => JSON.stringify(r)).join("\n"));
  assert.deepEqual([...procs.get(21)], ["t1"]);
  assert.deepEqual([...procs.get(22)], []);
  const deps = (start) => ({ pidAlive: () => true, processStart: () => start });
  assert.equal(recordedProcessAlive(21, procs.get(21), deps("t1")), true, "the same process");
  assert.equal(recordedProcessAlive(21, procs.get(21), deps("t2")), false, "a recycled pid");
  assert.equal(recordedProcessAlive(21, procs.get(21), deps(null)), false, "gone between the two checks");
  assert.equal(recordedProcessAlive(21, procs.get(21), { pidAlive: () => true, processStart: () => { throw new Error("x"); } }), "unreadable", "start time unreadable");
  assert.equal(recordedProcessAlive(22, procs.get(22), deps("t9")), true, "a bare pid is judged by its number");
  assert.equal(recordedProcessAlive(21, procs.get(21), { pidAlive: () => false, processStart: () => "t1" }), false, "no such pid");
});

await check("a merged review job whose recorded pid was recycled is removed; one whose process is still the recorded one is kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-recycled-"));
  try {
    const row = { event: "coordinator", pid: 4242, processIdentity: { pid: 4242, start: "original" } };
    fs.writeFileSync(path.join(dir, "round-1.journal.jsonl"), `${JSON.stringify(row)}\n`);
    const base = { exec: (cmd) => ({ status: 0, out: cmd === "git" ? `worktree ${path.dirname(dir)}\nHEAD fixture\nbranch refs/heads/main` : "closed PR", err: "" }), pid: () => 1, pidAlive: () => true, listDirs: () => [] };
    const ctx = { mainRoot: path.dirname(dir), processes: { ok: true, list: [] } };
    const recycled = classifyJob("pr-9", dir, { ...base, processStart: () => "someone-else" }, ctx);
    assert.equal(recycled.remove, true, recycled.reason);
    const same = classifyJob("pr-9", dir, { ...base, processStart: () => "original" }, ctx);
    assert.equal(same.remove, false);
    assert.match(same.reason, /still running \(pid 4242\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

{
  const jobScratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-jobs-"));
  console.log(`Scratch job root parent: ${jobScratch}`);
  const mainRoot = path.join(jobScratch, "repo");
  const root = jobRootOf(mainRoot);
  const target = path.join(jobScratch, "live-worktree");
  fs.mkdirSync(path.join(target, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(target, "node_modules", "pkg", "index.js"), "kept");
  const LIVE = 4242;
  const job = (name, files = {}) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, "round-1"), { recursive: true });
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  };
  const row = (r) => JSON.stringify(r) + "\n";
  job("pr-10", { "round-1/journal.jsonl": row({ event: "coordinator", pid: 9001 }) + row({ event: "finished" }) });
  job("pr-11", { "round-1/journal.jsonl": row({ event: "finished" }) });
  job("pr-12", { "round-1/journal.jsonl": row({ event: "coordinator", pid: 9002 }) + row({ event: "identified", childIdentity: { pid: LIVE, start: "x" } }) });
  const junctionJob = job("pr-13", { "round-1/journal.jsonl": row({ event: "finished" }) });
  const probe = path.join(junctionJob, "round-1", "reviewer-a-1", "probe");
  fs.mkdirSync(probe, { recursive: true });
  fs.symlinkSync(path.join(target, "node_modules"), path.join(probe, "node_modules"), "junction");
  fs.symlinkSync(target, path.join(probe, "whole-worktree"), "junction");
  job("pr-14", { "round-1/journal.jsonl": row({ event: "finished" }) + '{"event":"runn' });
  job("notes");
  job("test-cross-provider-dead", { "owner.jsonl": row({ event: "test-owner", pid: 9003 }) });
  job("test-cross-provider-live", { "owner.jsonl": row({ event: "test-owner", pid: LIVE }) });
  job("test-cross-provider-bare");
  const states = { 10: "closed PR", 11: "open PR", 12: "closed PR", 13: "closed PR", 14: "closed PR" };
  const asked = (args) => (args[0] === "api" ? /^repos\/\{owner\}\/\{repo\}\/issues\/(\d+)$/.exec(args[1])?.[1] : undefined);
  const lines = [];
  const recorded = [];
  const ghCalls = [];
  const deps = {
    exec: (cmd, args) => (ghCalls.push(asked(args)), cmd === "git" ? { status: 0, out: `worktree ${mainRoot}\nHEAD fixture\nbranch refs/heads/main`, err: "" } : cmd === "gh" && states[asked(args)] ? { status: 0, out: states[asked(args)], err: "" } : { status: 1, out: "", err: "not found" }),
    listDirs: liveDepsListDirs,
    isLink: liveDeps.isLink,
    measure: liveDeps.measure,
    processes: () => ({ ok: true, list: [] }),
    exists: (p) => fs.existsSync(p),
    pid: () => 1,
    pidAlive: (pid) => pid === LIVE,
    log: (...a) => lines.push(a.join(" ")),
  };
  const ctx = { mainRoot, processes: { ok: true, list: [] } };
  const decisionOf = (name) => lines.find((l) => l.split(/\s+/)[1] === name) ?? `(no row for ${name})`;
  try {
    await check("the job dry run lists each job directory with its reason and removes nothing", async () => {
      const result = await cleanJobs(ctx, deps, false, (r) => recorded.push(r));
      assert.equal(result.failed, 0);
      assert.match(decisionOf("pr-10"), /^remove\s+pr-10\s+[\d.]+ K?B\s+PR #10 is closed and no process its journals record is running/);
      assert.match(decisionOf("pr-11"), /^keep\s+pr-11\s+[\d.]+ K?B\s+PR #11 is open/);
      assert.match(decisionOf("pr-12"), new RegExp(`^keep\\s+pr-12\\s+[\\d.]+ K?B\\s+its journal records 1 process still running \\(pid ${LIVE}\\)`));
      assert.match(decisionOf("pr-13"), /^remove\s+pr-13/);
      assert.match(decisionOf("pr-14"), /^keep\s+pr-14\s+[\d.]+ K?B\s+the journal round-1.journal\.jsonl could not be read in full/);
      assert.match(decisionOf("notes"), /^keep\s+notes\s+[\d.]+ K?B\s+not a pr-<N> or test-\* job directory/);
      assert.match(decisionOf("test-cross-provider-dead"), /^remove\s+test-cross-provider-dead\s+[\d.]+ K?B\s+a test's scratch directory, and no process its journals record is running/);
      assert.match(decisionOf("test-cross-provider-live"), new RegExp(`^keep\\s+test-cross-provider-live\\s+[\\d.]+ K?B\\s+its journal records 1 process still running \\(pid ${LIVE}\\)`));
      assert.match(decisionOf("test-cross-provider-bare"), /^keep\s+test-cross-provider-bare\s+[\d.]+ K?B\s+a test directory with no journal naming its process/);
      assert.deepEqual([...new Set(ghCalls.filter(Boolean))].sort(), ["10", "11", "12", "13", "14"], "only pr-<N> directories are looked up on GitHub");
      for (const name of ["pr-10", "pr-11", "pr-12", "pr-13", "pr-14", "notes", "test-cross-provider-dead", "test-cross-provider-live", "test-cross-provider-bare"]) assert.ok(fs.existsSync(path.join(root, name)), `the dry run removed ${name}`);
      assert.equal(recorded.length, 0, "the dry run recorded a row");
    });

    await check("a job directory named on a running command line, or with no process listing, is kept; a number that is not a PR is looked up as an issue", () => {
      const dir = path.join(root, "pr-10");
      const named = classifyJob("pr-10", dir, deps, { mainRoot, processes: { ok: true, list: [{ pid: 777, name: "node.exe", cmd: `node probe.mjs "${path.join(dir, "round-1")}"` }] } });
      assert.equal(named.remove, false);
      assert.match(named.reason, /its path is on the command line of pid 777 \(node\.exe\)/);
      const unlisted = classifyJob("pr-10", dir, deps, { mainRoot, processes: { ok: false, err: "fixture" } });
      assert.match(unlisted.reason, /the processes on this machine could not be listed/);
      const issue = classifyJob("pr-10", dir, { ...deps, exec: (cmd, args) => cmd === "git" ? deps.exec(cmd, args) : ({ status: 0, out: "closed issue", err: "" }) }, ctx);
      assert.equal(issue.remove, true, issue.reason);
      assert.match(issue.reason, /^issue #10 is closed/);
      const openIssue = classifyJob("pr-10", dir, { ...deps, exec: (cmd, args) => cmd === "git" ? deps.exec(cmd, args) : ({ status: 0, out: "open issue", err: "" }) }, ctx);
      assert.match(openIssue.reason, /^issue #10 is open/);
      const odd = classifyJob("pr-10", dir, { ...deps, exec: (cmd, args) => cmd === "git" ? deps.exec(cmd, args) : ({ status: 0, out: "MERGED", err: "" }) }, ctx);
      assert.equal(odd.remove, false);
      assert.match(odd.reason, /^the state of #10 could not be read \(unexpected output "MERGED"\)/);
    });

    await check("the job apply run removes only the removable directories, and a junction's target survives", async () => {
      lines.length = 0;
      const result = await cleanJobs(ctx, deps, true, (r) => recorded.push(r));
      assert.equal(result.failed, 0, lines.join("\n"));
      assert.match(decisionOf("pr-10"), /^removed/);
      assert.match(decisionOf("pr-13"), /^removed\s+pr-13\s.*2 links unlinked first, targets untouched/);
      assert.match(decisionOf("test-cross-provider-dead"), /^removed/);
      for (const name of ["pr-10", "pr-13", "test-cross-provider-dead"]) assert.ok(!fs.existsSync(path.join(root, name)), `the removable ${name} is still there`);
      for (const name of ["pr-11", "pr-12", "pr-14", "notes", "test-cross-provider-live", "test-cross-provider-bare"]) {
        assert.match(decisionOf(name), /^kept/);
        assert.ok(fs.existsSync(path.join(root, name)), `the apply run removed the retained ${name}`);
      }
      assert.equal(fs.readFileSync(path.join(target, "node_modules", "pkg", "index.js"), "utf8"), "kept", "removing a job directory deleted a junction's target");
      assert.deepEqual(recorded.filter((r) => r.decision === "removing").map((r) => path.basename(r.path)).sort(), ["pr-10", "pr-13", "test-cross-provider-dead"]);
    });
  } finally {
    for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
      const dir = path.join(root, name);
      if (fs.existsSync(dir)) removeJobDir(dir);
    }
    fs.rmSync(jobScratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-scratch-"));
  console.log(`Scratch temp root and git dir parent: ${scratch}`);
  const mainRoot = path.join(scratch, "repo");
  const tmp = path.join(mainRoot, ".tmp");
  const suites = path.join(mainRoot, ".git", "test-suites");
  const NOW_MS = Date.parse("2026-09-27T12:00:00.000Z");
  const HOUR = 3_600_000;
  const LIVE = 4343;
  const make = (dir, files = {}, ageMs = 0) => {
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), text);
    const t = new Date(NOW_MS - ageMs);
    fs.utimesSync(dir, t, t);
    return dir;
  };
  make(path.join(tmp, "redgreen-old"), { "red.log": "red", "green.log": "green" }, 30 * HOUR);
  make(path.join(tmp, "redgreen-young"), { "red.log": "red" }, 2 * HOUR);
  make(path.join(tmp, "redgreen-named"), { "red.log": "red" }, 48 * HOUR);
  make(path.join(tmp, "redgreen-running"), { "owner.json": JSON.stringify({ pid: LIVE }), "01-lib.mjs": "old" }, 48 * HOUR);
  make(path.join(tmp, "unrelated-old"), {}, 48 * HOUR);
  const run = (r) => JSON.stringify({ version: 1, attempts: [], ...r });
  make(path.join(suites, "finished"), { "run.json": run({ active: false, owner: { pid: LIVE } }) });
  make(path.join(suites, "dead-owner"), { "run.json": run({ active: true, owner: { pid: 9101 } }) });
  make(path.join(suites, "live-owner"), { "run.json": run({ active: true, owner: { pid: LIVE } }) });
  make(path.join(suites, "live-child"), { "run.json": run({ active: false, owner: { pid: 9102 }, attempts: [{ status: "running", child: { pid: LIVE } }] }) });
  make(path.join(suites, "no-run-json"));
  const ago = (file, ms) => fs.utimesSync(file, new Date(NOW_MS - ms), new Date(NOW_MS - ms));
  const direct = (name, record, ageMs) => {
    const dir = make(path.join(tmp, `impower-suite-direct-${name}`), record ? { "run.json": run(record), "output.log": "log" } : {});
    if (record) ago(path.join(dir, "run.json"), ageMs);
  };
  direct("done", { active: false, owner: { pid: LIVE } }, 30 * HOUR);
  direct("dead", { active: true, owner: { pid: 9104 } }, 30 * HOUR);
  direct("young", { active: false, owner: { pid: 9105 } }, 2 * HOUR);
  direct("active", { active: true, owner: { pid: LIVE } }, 30 * HOUR);
  direct("child", { active: false, owner: { pid: 9106 }, attempts: [{ status: "running", child: { pid: LIVE } }] }, 30 * HOUR);
  direct("named", { active: false, owner: { pid: 9107 } }, 30 * HOUR);
  direct("norun");
  const settled = (dir, files, ageMs) => {
    make(dir, files, ageMs);
    for (const name of Object.keys(files)) ago(path.join(dir, name), ageMs);
  };
  settled(path.join(tmp, "impower-suite-direct-stopped"), { "output.log": "log" }, 30 * HOUR);
  settled(path.join(tmp, "impower-suite-direct-writing"), { "output.log": "log" }, 30 * HOUR);
  ago(path.join(tmp, "impower-suite-direct-writing", "output.log"), HOUR);
  settled(path.join(tmp, "impower-suite-direct-held"), { "output.log": "log" }, 30 * HOUR);
  settled(path.join(tmp, "impower-suite-direct-broken"), { "run.json": "{" }, 30 * HOUR);
  settled(path.join(suites, "stopped"), {}, 30 * HOUR);
  settled(path.join(tmp, "node-compile-cache"), { "a.cache": "code" }, 30 * HOUR);
  for (const name of ["tsx-someone", "playwright-artifacts-Ab12Cd", "playwright_chromiumdev_profile-Ab12Cd"]) settled(path.join(tmp, name), { "a.txt": "left" }, 30 * HOUR);
  settled(path.join(tmp, "impower-measure-Ab12Cd"), { "main.sd": "x" }, 30 * HOUR);
  settled(path.join(tmp, "impower-timing-Ab12Cd"), { "main.sd": "x" }, 2 * HOUR);
  const expiredTmp = ["impower-suite-direct-stopped", "node-compile-cache", "impower-measure-Ab12Cd", "tsx-someone", "playwright-artifacts-Ab12Cd", "playwright_chromiumdev_profile-Ab12Cd"];
  fs.writeFileSync(path.join(tmp, "unrelated-old", "inner.log"), "12345");
  ago(path.join(tmp, "unrelated-old", "inner.log"), 5 * HOUR);
  ago(path.join(tmp, "unrelated-old"), 48 * HOUR);
  fs.writeFileSync(path.join(tmp, "loose.txt"), "123");
  ago(path.join(tmp, "loose.txt"), 72 * HOUR);
  fs.writeFileSync(path.join(tmp, ".gitignore"), "*");
  const retainedTmp = ["impower-timing-Ab12Cd", ...["young", "active", "child", "named", "norun", "writing", "held", "broken"].map((name) => `impower-suite-direct-${name}`), "unrelated-old", "loose.txt", ".gitignore"];
  const lines = [];
  const recorded = [];
  const processes = [{ pid: 777, name: "node.exe", cmd: `node inspect.mjs "${path.join(tmp, "redgreen-named", "red.log")}"` }, { pid: 778, name: "node.exe", cmd: `node read.mjs "${path.join(tmp, "impower-suite-direct-named", "output.log")}"` }, { pid: 779, name: "node.exe", cmd: `node read.mjs "${path.join(tmp, "impower-suite-direct-held")}"` }];
  const deps = {
    ...liveDeps,
    now: () => new Date(NOW_MS).toISOString(),
    pid: () => 1,
    pidAlive: (pid) => pid === LIVE,
    exec: (cmd, ...rest) => (cmd === "git" ? { status: 0, out: `worktree ${mainRoot}`, err: "" } : liveDeps.exec(cmd, ...rest)),
    log: (...a) => lines.push(a.join(" ")),
  };
  const ctx = { mainRoot, processes: { ok: true, list: processes } };
  const decisionOf = (name) => lines.find((l) => new RegExp(`^\\S+\\s+${name}\\s`).test(l)) ?? "";
  try {
    await check("the scratch dry run lists old redgreen snapshots and finished test-suite runs with sizes, and keeps the rest with reasons", async () => {
      const result = await cleanScratch(ctx, deps, false, (r) => recorded.push(r));
      assert.equal(result.failed, 0);
      assert.match(decisionOf("redgreen-old"), /^remove\s+redgreen-old\s+8 B\s+a redgreen snapshot last written 30\.0 h ago/);
      assert.match(decisionOf("redgreen-young"), /^keep\s+redgreen-young\s.*written 2\.0 h ago, under the 24\.0 h threshold/);
      assert.match(decisionOf("redgreen-named"), /^keep\s+redgreen-named\s.*its path is on the command line of pid 777 \(node\.exe\)/);
      assert.match(decisionOf("redgreen-running"), /^keep\s+redgreen-running\s.*its owner\.json names pid 4343, which is running/);
      assert.match(decisionOf("impower-suite-direct-done"), /^remove\s+\S+\s+\d+ B\s+a finished test-suite run, last written 30\.0 h ago/);
      assert.match(decisionOf("impower-suite-direct-dead"), /^remove\s.*coordinator pid 9104 is dead, last written 30\.0 h ago/);
      assert.match(decisionOf("impower-suite-direct-young"), /^keep\s.*its run\.json was written 2\.0 h ago, under the 24\.0 h threshold/);
      assert.match(decisionOf("impower-suite-direct-active"), /^keep\s.*its coordinator pid 4343 is running/);
      assert.match(decisionOf("impower-suite-direct-child"), /^keep\s.*child is still running \(pid 4343\)/);
      assert.match(decisionOf("impower-suite-direct-named"), /^keep\s.*its path is on the command line of pid 778/);
      assert.match(decisionOf("impower-suite-direct-norun"), /^keep\s.*its run\.json could not be read/);
      assert.match(decisionOf("impower-suite-direct-stopped"), /^remove\s.*stopped before it wrote its run\.json, last written 30\.0 h ago, past the 24\.0 h limit/);
      assert.match(decisionOf("impower-suite-direct-writing"), /^keep\s.*a run may be starting; last written 1\.0 h ago, under the 24\.0 h limit/);
      assert.match(decisionOf("impower-suite-direct-held"), /^keep\s.*its path is on the command line of pid 779/);
      assert.match(decisionOf("impower-suite-direct-broken"), /^keep\s.*its run\.json could not be read/);
      assert.match(decisionOf("stopped"), /^remove\s.*stopped before it wrote its run\.json/);
      assert.match(decisionOf("node-compile-cache"), /^remove\s.*last written 30\.0 h ago/);
      assert.match(decisionOf("impower-measure-Ab12Cd"), /^remove\s.*driver scratch/);
      assert.match(decisionOf("impower-timing-Ab12Cd"), /^keep\s.*last written 2\.0 h ago, under the 24\.0 h limit/);
      for (const d of expiredTmp) assert.ok(fs.existsSync(path.join(tmp, d)), `the dry run removed ${d}`);
      assert.match(decisionOf("unrelated-old"), /^keep\s+unrelated-old\s+5 B\s+last written 5\.0 h ago; no rule covers it/);
      assert.match(decisionOf("loose.txt"), /^keep\s+loose\.txt\s+3 B\s+last written 72\.0 h ago; no rule covers it/);
      assert.ok(!lines.some((l) => l.includes(".gitignore")), "the .gitignore the redirection writes was listed");
      assert.ok(lines.includes("2 other entries (8 B), all kept."), lines.join("\n"));
      assert.match(decisionOf("finished"), /^remove\s+finished\s.*a finished test-suite run/);
      assert.match(decisionOf("dead-owner"), /^remove\s+dead-owner\s.*coordinator pid 9101 is dead/);
      assert.match(decisionOf("live-owner"), /^keep\s+live-owner\s.*its coordinator pid 4343 is running/);
      assert.match(decisionOf("live-child"), /^keep\s+live-child\s.*an unfinished attempt's child is still running \(pid 4343\)/);
      assert.match(decisionOf("no-run-json"), /^keep\s+no-run-json\s.*its run\.json could not be read/);
      assert.ok(lines.some((l) => /^4 directories: 1 to remove \(8 B\), 3 kept\.$/.test(l)), lines.join("\n"));
      for (const d of ["redgreen-old", "redgreen-young", "redgreen-named", "redgreen-running"]) assert.ok(fs.existsSync(path.join(tmp, d)), `the dry run removed ${d}`);
      for (const d of ["finished", "dead-owner"]) assert.ok(fs.existsSync(path.join(suites, d)), `the dry run removed ${d}`);
      assert.equal(recorded.length, 0, "the dry run recorded a row");
    });

    await check("the scratch apply run removes only the removable directories and records each removal", async () => {
      lines.length = 0;
      const result = await cleanScratch(ctx, deps, true, (r) => recorded.push(r));
      assert.equal(result.failed, 0, lines.join("\n"));
      for (const d of [...expiredTmp.map((name) => path.join(tmp, name)), path.join(suites, "stopped"), path.join(tmp, "redgreen-old"), path.join(tmp, "impower-suite-direct-done"), path.join(tmp, "impower-suite-direct-dead"), path.join(suites, "finished"), path.join(suites, "dead-owner")]) assert.ok(!fs.existsSync(d), `the removable ${d} is still there`);
      for (const d of [path.join(tmp, "redgreen-young"), path.join(tmp, "redgreen-named"), path.join(tmp, "redgreen-running"), ...retainedTmp.map((name) => path.join(tmp, name)), path.join(suites, "live-owner"), path.join(suites, "live-child"), path.join(suites, "no-run-json")]) assert.ok(fs.existsSync(d), `the apply run removed the retained ${d}`);
      assert.deepEqual(recorded.filter((r) => r.decision === "removed").map((r) => path.basename(r.path)).sort(), [...expiredTmp, "stopped", "dead-owner", "finished", "impower-suite-direct-dead", "impower-suite-direct-done", "redgreen-old"].sort());
      assert.deepEqual(recorded.filter((r) => r.decision === "removing").map((r) => path.basename(r.path)).sort(), [...expiredTmp, "stopped", "dead-owner", "finished", "impower-suite-direct-dead", "impower-suite-direct-done", "redgreen-old"].sort());
      assert.equal(recorded.filter((r) => r.decision === "kept").length, 17);
    });

    await check("a scratch removal that throws is a failed row, counted, with the directory's state", async () => {
      const doomed = make(path.join(suites, "undeletable"), { "run.json": run({ active: false, owner: { pid: 9103 } }) });
      lines.length = 0;
      recorded.length = 0;
      const result = await cleanScratch(ctx, { ...deps, removeScratch: () => { throw new Error("EBUSY: resource busy"); } }, true, (r) => recorded.push(r));
      assert.equal(result.failed, 1, lines.join("\n"));
      assert.match(decisionOf("undeletable"), /^failed\s+undeletable\s.*EBUSY: resource busy; the directory is still there; a finished test-suite run/);
      assert.deepEqual(recorded.filter((r) => r.decision === "failed").map((r) => path.basename(r.path)), ["undeletable"]);
      assert.ok(fs.existsSync(doomed));
    });

    await check("an unlisted process table keeps every scratch directory", () => {
      const verdict = classifyRedgreen(path.join(tmp, "redgreen-young"), { ...deps, now: () => new Date(NOW_MS + 100 * HOUR).toISOString() }, { mainRoot, processes: { ok: false, err: "fixture" } });
      assert.equal(verdict.remove, false);
      assert.match(verdict.reason, /the processes on this machine could not be listed/);
      const run = classifyTestRun(path.join(suites, "live-child"), { ...deps, pidAlive: () => false }, { mainRoot, processes: { ok: false, err: "fixture" } });
      assert.equal(run.remove, false);
      const direct = classifyDirectRun(path.join(tmp, "impower-suite-direct-named"), deps, { mainRoot, processes: { ok: false, err: "fixture" } });
      assert.equal(direct.remove, false);
      assert.match(direct.reason, /the processes on this machine could not be listed/);
    });

    await check("a reused pid with a different recorded start is treated as dead for redgreen snapshots and test-suite runs", () => {
      const snap = path.join(tmp, "redgreen-reused");
      fs.mkdirSync(snap, { recursive: true });
      fs.writeFileSync(path.join(snap, "owner.json"), JSON.stringify({ pid: 4242, start: "old-start" }));
      const oldTime = new Date(NOW_MS - 30 * HOUR);
      fs.utimesSync(snap, oldTime, oldTime);
      const baseDeps = { ...deps, pidAlive: (p) => p === 4242, processStart: () => "new-start" };
      const reusedSnap = classifyRedgreen(snap, baseDeps, ctx);
      assert.equal(reusedSnap.remove, true, reusedSnap.reason);
      const sameSnap = classifyRedgreen(snap, { ...baseDeps, processStart: () => "old-start" }, ctx);
      assert.equal(sameSnap.remove, false);
      assert.match(sameSnap.reason, /names pid 4242, which is running/);
      const opaqueSnap = classifyRedgreen(snap, { ...baseDeps, processStart: () => { throw new Error("access denied"); } }, ctx);
      assert.equal(opaqueSnap.remove, false);
      assert.match(opaqueSnap.reason, /start time cannot be read/);

      const runDir = path.join(suites, "reused-run");
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify({ version: 1, active: true, owner: { pid: 4242, start: "old-start" }, attempts: [{ status: "running", child: { pid: 4242, start: "old-start" } }] }));
      const reusedRun = classifyTestRun(runDir, baseDeps, ctx);
      assert.equal(reusedRun.remove, true, reusedRun.reason);
      const sameRun = classifyTestRun(runDir, { ...baseDeps, processStart: () => "old-start" }, ctx);
      assert.equal(sameRun.remove, false);
      assert.match(sameRun.reason, /coordinator pid 4242 is running/);
      assert.match(sameRun.reason, /child is still running \(pid 4242\)/);
      const opaqueRun = classifyTestRun(runDir, { ...baseDeps, processStart: () => { throw new Error("access denied"); } }, ctx);
      assert.equal(opaqueRun.remove, false);
      assert.match(opaqueRun.reason, /start time cannot be read/);
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-machine-")));
  console.log(`Scratch machine-wide roots: ${scratch}`);
  const HOUR = 3_600_000;
  const NOW_MS = Date.parse("2026-12-28T12:00:00.000Z");
  const LIVE = 4343;
  const REUSED = 4444;
  const mainRoot = path.join(scratch, "repo");
  const temp = path.join(scratch, "temp");
  const suite = path.join(scratch, "suite");
  const data = vscodeDataDir(temp);
  const cache = githubCacheDir(temp);
  const put = (file, text, ageMs) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const at = new Date(NOW_MS - ageMs);
    fs.utimesSync(file, at, at);
    fs.utimesSync(path.dirname(file), at, at);
    return file;
  };
  const past = SCRATCH_AGE_MS + HOUR;
  const key = (digit) => `${digit.repeat(64)}.json`;
  const owned = (pid, start) => JSON.stringify({ owner: { pid, start } });
  const made = new Map();
  const checkFolder = (pid, ageMs, linked) => {
    const dir = path.join(temp, `impower-check-${pid}-Ab12Cd`);
    const store = path.join(dir, "repo", ".git");
    put(path.join(store, "HEAD"), "ref: refs/heads/main", ageMs);
    for (const part of ["objects", "refs"]) fs.mkdirSync(path.join(store, part));
    if (linked) put(path.join(store, "worktrees", "w", "gitdir"), path.join(linked, ".git"), ageMs);
    for (const entry of [...fs.readdirSync(dir, { recursive: true }).map((name) => path.join(dir, name)), dir]) fs.utimesSync(entry, new Date(NOW_MS - ageMs), new Date(NOW_MS - ageMs));
    made.set(dir, NOW_MS - ageMs);
    return dir;
  };
  const inside = path.join(temp, "impower-check-9201-Ab12Cd", "tree");
  const outsideTree = path.join(scratch, "outside-tree");
  put(path.join(outsideTree, ".git"), `gitdir: ${path.join(temp, "impower-check-9204-Ab12Cd", "repo", ".git", "worktrees", "w")}`, 0);
  const checkFolders = { killed: checkFolder(9201, past, inside), reused: checkFolder(REUSED, past), fresh: checkFolder(9202, HOUR), running: checkFolder(LIVE, past), named: checkFolder(9203, past), linked: checkFolder(9204, past, outsideTree) };
  const BROWSER = 4747;
  const browserStarted = NOW_MS - past - 10 * HOUR;
  const browserFolder = (name, ageMs, madeMs = NOW_MS - ageMs, text) => {
    const dir = path.join(temp, name);
    fs.mkdirSync(dir, { recursive: true });
    if (text) put(path.join(dir, "Default", "Preferences"), text, ageMs);
    fs.utimesSync(dir, new Date(NOW_MS - ageMs), new Date(NOW_MS - ageMs));
    made.set(dir, madeMs);
    return dir;
  };
  const linkTarget = path.dirname(put(path.join(scratch, "link-target", "kept.txt"), "kept", past));
  const browserFolders = {
    artifacts: browserFolder("playwright-artifacts-Ab12Cd", past),
    profile: browserFolder("playwright_chromiumdev_profile-Ab12Cd", past, undefined, "{}"),
    firefox: browserFolder("playwright_firefoxdev_profile-Ab12Cd", past),
    young: browserFolder("playwright-artifacts-Young1", HOUR),
    youngProfile: browserFolder("playwright_chromiumdev_profile-Young1", HOUR, undefined, "{}"),
    live: browserFolder("playwright_chromiumdev_profile-Live12", past, browserStarted, "{}"),
    liveArtifacts: browserFolder("playwright-artifacts-Live12", past, browserStarted - 1000),
    undated: browserFolder("playwright-artifacts-NoDate", past, 0),
  };
  fs.symlinkSync(linkTarget, path.join(browserFolders.profile, "linked"), "junction");
  fs.utimesSync(browserFolders.profile, new Date(NOW_MS - past), new Date(NOW_MS - past));
  const expired = [
    browserFolders.artifacts,
    browserFolders.profile,
    browserFolders.firefox,
    checkFolders.killed,
    checkFolders.reused,
    path.dirname(put(path.join(temp, "impower-measure-Ab12Cd", "main.sd"), "x", past)),
    path.dirname(put(path.join(temp, "impower-line-timing-out-Ab12Cd", "report.json"), "{}", past)),
    path.dirname(put(path.join(temp, "impower-profile-Ab12Cd", "Preferences"), "{}", past)),
    path.dirname(put(path.join(data, "projects", "34001", "main.sd"), "x", past)),
    path.dirname(put(path.join(data, "builds", "insiders", "version"), "x", VSCODE_BUILD_AGE_MS + HOUR)),
    put(path.join(data, "logs", "serve-34001.log"), "x", past),
    put(path.join(cache, key("a")), "{}", GITHUB_CACHE_AGE_MS + HOUR),
    put(path.join(suite, "recovered-dead.json"), owned(9101, "1"), recoveredAgeMs + HOUR),
    put(path.join(suite, "recovered-waiting-reused.json"), owned(REUSED, "old"), recoveredAgeMs + HOUR),
    put(path.join(suite, "recovered-guard-20261201-ab.json"), "cut", recoveredAgeMs + HOUR),
  ];
  const fresh = [
    browserFolders.young,
    browserFolders.youngProfile,
    checkFolders.fresh,
    path.dirname(put(path.join(temp, "impower-pacing-Ab12Cd", "report.json"), "{}", HOUR)),
    path.dirname(put(path.join(data, "projects", "34002", "main.sd"), "x", HOUR)),
    path.dirname(put(path.join(data, "builds", "stable", "version"), "x", past)),
    put(path.join(data, "logs", "serve-34002.log"), "x", HOUR),
    put(path.join(cache, key("b")), "{}", past),
    put(path.join(suite, "recovered-fresh.json"), owned(9102, "1"), past),
  ];
  const live = [
    path.dirname(put(path.join(temp, "impower-profile-Live12", "Preferences"), "{}", past)),
    path.dirname(put(path.join(data, "projects", "34003", "main.sd"), "x", past)),
    put(path.join(data, "logs", "serve-34003.log"), "x", past),
    checkFolders.running,
    checkFolders.named,
    checkFolders.linked,
    browserFolders.live,
    browserFolders.liveArtifacts,
    browserFolders.undated,
    put(path.join(suite, "recovered-live.json"), JSON.stringify({ owner: { pid: 9103, start: "1" }, child: { pid: LIVE, start: "7" } }), recoveredAgeMs + HOUR),
  ];
  const unruled = [
    path.dirname(put(path.join(temp, "someone-elses", "a.txt"), "x", 900 * HOUR)),
    ...["integration-Ab12Cd", "checkpoint-Ab12Cd", "impower-check-discovery-Ab12Cd"].map((name) => path.dirname(put(path.join(temp, name, "a.txt"), "x", 900 * HOUR))),
    ...["impower-measure-notes", "playwright-artifacts-notes", "playwright-report", "playwright_chromiumdev_profile"].map((name) => path.dirname(put(path.join(temp, name, "a.txt"), "x", 900 * HOUR))),
    put(path.join(suite, "reservation.json"), owned(9104, "1"), 900 * HOUR),
    put(path.join(suite, "waiting-old.json"), owned(9105, "1"), 900 * HOUR),
    put(path.join(cache, "notes.json"), "{}", 900 * HOUR),
  ];
  for (const root of ["projects", "builds", "logs"]) fs.utimesSync(path.join(data, root), new Date(NOW_MS), new Date(NOW_MS));
  const processes = {
    ok: true,
    list: [
      { pid: LIVE, age: past + HOUR, name: "node.exe", start: "7", cmd: `node index.js --port 34003 --testRunnerDataDir "${path.join(data, "builds", "stable")}" "${live[1]}"` },
      { pid: REUSED, age: HOUR, name: "other.exe", start: "new", cmd: "other" },
      { pid: BROWSER, age: NOW_MS - browserStarted, name: "chrome-headless-shell.exe", start: "5", cmd: `chrome-headless-shell --headless --user-data-dir=${browserFolders.live} --remote-debugging-pipe --no-startup-window` },
      { pid: 4646, name: "git.exe", start: "9", cmd: `git -C ${checkFolders.named} status` },
      { pid: 4545, name: "chrome.exe", start: "8", cmd: `chrome --user-data-dir=${live[0]} --type=gpu` },
    ],
  };
  const lines = [];
  const recorded = [];
  const deps = {
    ...liveDeps,
    now: () => new Date(NOW_MS).toISOString(),
    pid: () => 1,
    pidAlive: (pid) => [LIVE, REUSED].includes(pid),
    processStart: () => { throw new Error("the listing already holds every start time"); },
    processes: () => processes,
    lstat: (p) => (made.has(p) ? Object.assign(fs.lstatSync(p), { birthtimeMs: made.get(p) }) : fs.lstatSync(p)),
    tmpdir: () => temp,
    suiteRoot: suite,
    exec: (cmd, ...rest) => (cmd === "git" ? { status: 0, out: `worktree ${mainRoot}`, err: "" } : liveDeps.exec(cmd, ...rest)),
    log: (...a) => lines.push(a.join(" ")),
  };
  const ctx = { mainRoot, processes };
  const everything = [...expired, ...fresh, ...live, ...unruled];
  const rowOf = (name) => lines.find((l) => new RegExp(`^\\S+\\s+${name}\\s`).test(l)) ?? "";
  try {
    await check("the machine-wide dry run lists expired and in-use scratch and removes nothing", async () => {
      const result = await cleanMachineScratch(ctx, deps, false, (r) => recorded.push(r));
      assert.equal(result.failed, 0);
      for (const name of ["impower-measure-Ab12Cd", "impower-line-timing-out-Ab12Cd", "impower-profile-Ab12Cd", "34001"]) assert.match(rowOf(name), /^remove\s.*last written 25\.0 h ago, past the 24\.0 h limit/, name);
      assert.match(rowOf("insiders"), /^remove\s.*past the 720\.0 h limit/);
      assert.match(rowOf("impower-pacing-Ab12Cd"), /^keep\s.*last written 1\.0 h ago, under the 24\.0 h limit/);
      assert.match(rowOf("impower-profile-Live12"), /^keep\s.*command line of pid 4545 \(chrome\.exe\)/);
      assert.match(rowOf("34003"), /^keep\s.*command line of pid 4343/);
      assert.match(rowOf("serve-34003\\.log"), /^keep\s.*pid 4343 \(node\.exe\) serves port 34003/);
      assert.match(rowOf("recovered-live\\.json"), /^keep\s.*it names pid 4343, which is running/);
      assert.ok(lines.some((l) => /^3 files: 1 to remove \(1 B\), 2 kept, 1 of them under the 24\.0 h limit\.$/.test(l)), lines.join("\n"));
      assert.ok(lines.some((l) => /^5 files: 3 to remove \(.*\), 2 kept, 1 of them under the 168\.0 h limit\.$/.test(l)), lines.join("\n"));
      for (const dir of [checkFolders.killed, checkFolders.reused]) assert.match(rowOf(path.basename(dir)), /^remove\s.*B\s+scratch of a tooling check that was stopped, last written 25\.0 h ago, past the 24\.0 h limit/);
      assert.match(rowOf(path.basename(checkFolders.fresh)), /^keep\s.*\s20 B\s+last written 1\.0 h ago, under the 24\.0 h limit/);
      assert.match(rowOf(path.basename(checkFolders.running)), /^keep\s.*\s20 B\s+the check that made it \(pid 4343\) is still running/);
      assert.match(rowOf(path.basename(checkFolders.named)), /^keep\s.*\s20 B\s+its path is on the command line of pid 4646 \(git\.exe\)/);
      assert.match(rowOf(path.basename(checkFolders.linked)), /^keep\s.*B\s+it holds the repository .*outside-tree/);
      for (const name of ["playwright-artifacts-Ab12Cd", "playwright_chromiumdev_profile-Ab12Cd", "playwright_firefoxdev_profile-Ab12Cd"]) assert.match(rowOf(name), /^remove\s.*\d B\s+left by a killed Playwright browser, last written 25\.0 h ago, past the 24\.0 h limit/, name);
      for (const name of ["playwright-artifacts-Young1", "playwright_chromiumdev_profile-Young1"]) assert.match(rowOf(name), /^keep\s.*\d B\s+last written 1\.0 h ago, under the 24\.0 h limit/, name);
      assert.match(rowOf("playwright_chromiumdev_profile-Live12"), /^keep\s.*command line of pid 4747 \(chrome-headless-shell\.exe\)/);
      assert.match(rowOf("playwright-artifacts-Live12"), /^keep\s.*pid 4747 \(chrome-headless-shell\.exe\) is a browser that Playwright started when this folder was made/);
      assert.match(rowOf("playwright-artifacts-NoDate"), /^keep\s.*whether the running browser pid 4747 \(chrome-headless-shell\.exe\) uses it is unknown/);
      for (const name of ["integration-", "checkpoint-", "impower-check-discovery", "someone-elses", "impower-measure-notes", "playwright-artifacts-notes", "playwright-report", "reservation", "waiting-old", "notes"]) assert.ok(!lines.some((l) => l.includes(name)), `${name} was listed`);
      for (const p of everything) assert.ok(fs.existsSync(p), `the dry run removed ${p}`);
      assert.equal(recorded.length, 0, "the dry run recorded a row");
    });

    await check("a file that cannot be removed is a failed row", async () => {
      lines.length = 0;
      const only = { ...deps, removeScratch: () => {}, removeFile: () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); } };
      const result = await cleanMachineScratch(ctx, only, true, () => {});
      assert.equal(result.failed, 5, lines.join("\n"));
      assert.match(rowOf("recovered-dead\\.json"), /^failed\s.*EBUSY; the file is still there/);
    });

    await check("an unlisted process table keeps every machine-wide entry", async () => {
      const result = await cleanMachineScratch(ctx, { ...deps, processes: () => ({ ok: false, err: "fixture" }) }, true, () => {});
      assert.equal(result.failed, 0);
      for (const p of everything) assert.ok(fs.existsSync(p), `removed ${p}`);
    });

    await check("the machine-wide apply run removes what is expired and keeps fresh, in-use and unruled entries", async () => {
      lines.length = 0;
      const result = await cleanMachineScratch(ctx, deps, true, (r) => recorded.push(r));
      assert.equal(result.failed, 0, lines.join("\n"));
      for (const p of expired) assert.ok(!fs.existsSync(p), `the expired ${p} is still there`);
      for (const p of [...fresh, ...live, ...unruled]) assert.ok(fs.existsSync(p), `the apply run removed the retained ${p}`);
      assert.equal(fs.readFileSync(path.join(linkTarget, "kept.txt"), "utf8"), "kept", "the removal followed a link out of a browser's folder");
      assert.deepEqual(recorded.filter((r) => r.decision === "removed").map((r) => r.path).sort(), [...expired].sort());
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-filer-")));
  console.log(`Scratch filer job root parent: ${scratch}`);
  const mainRoot = path.join(scratch, "repo");
  spawnSync("git", ["init", "-q", mainRoot], { windowsHide: true });
  const jobs = `${mainRoot}.filer-jobs`;
  const job = (name) => {
    const dir = path.join(jobs, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ version: 2, state: "removed", tree: path.join(scratch, "gone") }));
    return dir;
  };
  const cloned = job("cloned-while-sized");
  const locked = job("locked-while-sized");
  const plain = job("finished");
  const recorded = [];
  const deps = {
    ...liveDeps,
    pid: () => 1,
    pidAlive: (pid) => pid === process.pid,
    log: () => {},
    scan: async (dir) => {
      if (dir === cloned) fs.mkdirSync(path.join(cloned, "checkout", ".git", "objects"), { recursive: true });
      if (dir === locked) fs.writeFileSync(path.join(locked, "owner.json.lock"), JSON.stringify({ pid: process.pid, owner: "o" }));
      return liveDeps.scan(dir);
    },
  };
  try {
    await check("--apply on filer jobs keeps one that gained a repository or an ownership lock after it was judged removable, and removes the rest", async () => {
      const result = await cleanFilerJobs({ mainRoot, processes: { ok: true, list: [] } }, deps, true, (r) => recorded.push(r));
      assert.equal(result.failed, 0);
      const row = (name) => result.rows.find((r) => r.name === name);
      assert.equal(row("cloned-while-sized").decision, "kept", row("cloned-while-sized").why);
      assert.match(row("cloned-while-sized").why, /protected embedded Git repository/);
      assert.equal(row("locked-while-sized").decision, "kept", row("locked-while-sized").why);
      assert.match(row("locked-while-sized").why, new RegExp(`its ownership lock names pid ${process.pid}, still running`));
      assert.equal(row("finished").decision, "removed", row("finished").why);
      assert.ok(fs.existsSync(path.join(cloned, "checkout", ".git")) && fs.existsSync(locked), "a job that changed during sizing was removed");
      assert.equal(fs.existsSync(plain), false, "the finished job is still there");
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = path.join(fs.realpathSync.native(os.tmpdir()), "wa"); fs.mkdirSync(scratch);
  console.log(`Scratch writer artifact root parent: ${scratch}`);
  const mainRoot = path.join(scratch, "repo");
  fs.mkdirSync(mainRoot);
  const root = sessionScratchRoot(mainRoot, scratch);
  const artifact = (parent, name, owner) => {
    const dir = path.join(root, "session-1", "scratchpad", parent, name);
    fs.mkdirSync(dir, { recursive: true });
    if (owner) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(owner));
    fs.writeFileSync(path.join(dir, "evidence.bin"), "bytes");
    return dir;
  };
  const gone = artifact("", "writer-1-a", { issue: 1, worktree: path.join(scratch, "gone-worktree") });
  const present = artifact("", "writer-2-b", { issue: 2, worktree: mainRoot });
  const nested = artifact("orch-9", "writer-3-c", { issue: 3, worktree: path.join(scratch, "gone-too") });
  const unowned = artifact("", "writer-4-d", null);
  const busy = artifact("", "writer-5-e", { issue: 5, worktree: path.join(scratch, "gone-three") });
  const closed = artifact("", "writer-6-f", { issue: 6, worktree: mainRoot });
  const unknown = artifact("", "writer-7-g", { issue: 7, worktree: mainRoot });
  const recorded = [];
  try {
    await check("writer artifact directories whose worktree is gone or whose issue is closed go under --apply, and one whose worktree stands on an open or unreadable issue, whose owner is unreadable or that a process names stays", async () => {
      const ctx = { mainRoot, processes: { ok: true, list: [{ pid: 777, name: "node.exe", cmd: `node probe.mjs "${busy}"` }] } };
      const states = { 2: "open", 6: "closed" };
      const deps = { ...liveDeps, tmpdir: () => scratch, log: () => {}, pid: () => 1, exec: (cmd, args, cwd, timeout) => {
        if (cmd === "git" && args[0] === "worktree") return { status: 0, out: `worktree ${mainRoot}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/main\n`, err: "" };
        if (cmd !== "gh") return liveDeps.exec(cmd, args, cwd, timeout);
        const issue = /\/issues\/(\d+)$/.exec(args[1])?.[1];
        return states[issue] ? { status: 0, out: states[issue], err: "" } : { status: 1, out: "", err: "not found" };
      } };
      const dry = await cleanWriterArtifacts(ctx, deps, false, (r) => recorded.push(r));
      assert.deepEqual(dry.rows.map((r) => [path.basename(r.path), r.decision]).sort(), [["writer-1-a", "remove"], ["writer-2-b", "keep"], ["writer-3-c", "remove"], ["writer-4-d", "keep"], ["writer-5-e", "keep"], ["writer-6-f", "remove"], ["writer-7-g", "keep"]]);
      assert.match(dry.rows.find((r) => path.basename(r.path) === "writer-2-b").why, /its worktree .* is still there and its issue \S+#2 is open/);
      assert.match(dry.rows.find((r) => path.basename(r.path) === "writer-7-g").why, /the state of its issue #7 could not be read/);
      assert.match(dry.rows.find((r) => path.basename(r.path) === "writer-6-f").why, /whose issue \S+#6 is closed/);
      assert.equal(recorded.length, 0, "a dry run recorded rows");
      assert.ok(fs.existsSync(gone) && fs.existsSync(nested), "the dry run removed a directory");
      const run = await cleanWriterArtifacts(ctx, deps, true, (r) => recorded.push(r));
      assert.equal(run.failed, 0);
      const row = (name) => run.rows.find((r) => path.basename(r.path) === name);
      assert.equal(row("writer-1-a").decision, "removed");
      assert.equal(row("writer-3-c").decision, "removed");
      assert.equal(row("writer-6-f").decision, "removed");
      assert.match(row("writer-2-b").why, /its worktree .* is still there/);
      assert.match(row("writer-4-d").why, /holds no owner.json/);
      assert.match(row("writer-5-e").why, /its path is on the command line of pid 777/);
      assert.ok(!fs.existsSync(gone) && !fs.existsSync(nested) && !fs.existsSync(closed), "a removable directory survived apply");
      assert.ok(fs.existsSync(present) && fs.existsSync(unowned) && fs.existsSync(busy) && fs.existsSync(unknown), "a kept directory was removed");
      assert.ok(recorded.some((r) => r.decision === "removing" && r.path === gone) && recorded.some((r) => r.decision === "removed" && r.path === gone));
      fs.rmdirSync(path.dirname(nested));
      const late = artifact("", "writer-8-h", { issue: 6, worktree: mainRoot });
      let lists = 0;
      const adding = { ...deps, exec: (cmd, args, cwd, timeout) => {
        const r = deps.exec(cmd, args, cwd, timeout);
        return cmd === "git" && ++lists > 1 ? { ...r, out: `${r.out}\nworktree ${path.join(late, "compare")}\nHEAD ${"b".repeat(40)}\ndetached\n` } : r;
      } };
      const lateRow = (r) => r.rows.find((x) => x.path === late);
      const raced = lateRow(await cleanWriterArtifacts(ctx, adding, true, () => {}));
      assert.deepEqual([raced.decision, lists, fs.existsSync(late)], ["kept", 2, true], "a directory went though a worktree was added in it after it was judged");
      assert.match(raced.why, /it holds another worktree \(/);
      const failing = lateRow(await cleanWriterArtifacts(ctx, { ...deps, scan: async () => { throw new Error("unreadable"); } }, true, () => {}));
      assert.deepEqual([failing.decision, fs.existsSync(late)], ["kept", true]);
      assert.match(failing.why, /could not be read, so whether it holds a worktree cannot be told/);
      const target = path.join(scratch, "target");
      const linkToTarget = path.join(late, "a-link");
      const locked = path.join(late, "locked");
      fs.mkdirSync(target);
      fs.mkdirSync(locked);
      fs.symlinkSync(target, linkToTarget, WIN ? "junction" : "dir");
      const access = (...change) => (WIN ? assert.equal(spawnSync("icacls", [locked, ...change], { windowsHide: true }).status, 0) : fs.chmodSync(locked, change[0] === "/deny" ? 0 : 0o700));
      access("/deny", "*S-1-1-0:(RD)");
      try {
        let readable = true;
        try { fs.readdirSync(locked); } catch { readable = false; }
        if (readable) console.log("SKIP: a finished writer directory with a part that cannot be read (this account reads everything)");
        else for (const [applying, word] of [[false, "keep"], [true, "kept"]]) {
          const row = lateRow(await cleanWriterArtifacts(ctx, deps, applying, () => {}));
          assert.deepEqual([row.decision, fs.existsSync(linkToTarget)], [word, true], row.why);
          assert.match(row.why, /^1 directory or link inside it could not be read \(locked: E(PERM|ACCES)\), so whether it holds a worktree cannot be told; left for a person$/);
        }
      } finally {
        access("/remove:d", "*S-1-1-0");
      }
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-layouts-")));
  console.log(`Scratch session layout parent: ${scratch}`);
  const mainRoot = path.join(scratch, "repo");
  const pointers = path.join(mainRoot, ".git", "orchestrate-issues");
  fs.mkdirSync(pointers, { recursive: true });
  const desktop = path.join(scratch, "claude", "0123456789abcdef");
  const foreign = path.join(scratch, "claude", "fedcba9876543210");
  const cli = sessionScratchRoot(mainRoot, scratch);
  const make = (root, session, name, owner, files = {}) => {
    const dir = path.join(root, session, "scratchpad", name);
    fs.mkdirSync(dir, { recursive: true });
    if (owner) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(owner));
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
    return dir;
  };
  const stray = (root, session, name) => {
    const file = path.join(root, session, "scratchpad", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "left over");
    return file;
  };
  const finished = make(desktop, "session-a", "writer-10-a", { issue: 10, worktree: mainRoot });
  const finishedNote = stray(desktop, "session-a", "discover.json");
  const pointed = make(desktop, "session-b", "writer-11-b", { issue: 11, writer: "orchestrator", worktree: mainRoot }, { "run.json": "{}" });
  const pointedNote = stray(desktop, "session-b", "notes.txt");
  const launch = make(desktop, "session-b", "launch-13-c", null, { "stdout.log": "out" });
  const retired = make(desktop, "session-c", "writer-12-d", { issue: 12, writer: "orchestrator", worktree: mainRoot });
  const retiredNote = stray(desktop, "session-c", "discover.json");
  const unattributed = stray(desktop, "session-d", "loose.txt");
  const other = make(foreign, "session-e", "writer-15-e", { issue: 15, worktree: path.join(scratch, "elsewhere") });
  const mixed = make(desktop, "session-g", "writer-16-g", { issue: 16, writer: "orchestrator", worktree: path.join(scratch, "other-checkout") }, { "run.json": "{}" });
  const mixedNote = stray(desktop, "session-g", "brief.md");
  const mixedOurs = make(desktop, "session-g", "writer-17-h", { issue: 17, worktree: mainRoot });
  const mixedLaunch = make(desktop, "session-g", "launch-16-x", null, { "out.jsonl": "{}" });
  const lateSession = make(desktop, "session-h", "writer-18-i", { issue: 18, worktree: mainRoot });
  const lateNote = stray(desktop, "session-h", "brief-19.md");
  const movedTree = path.join(scratch, "other-disk", "feat", "20-moved");
  const goneTree = path.join(scratch, "other-disk", "feat", "21-gone");
  const moved = make(desktop, "session-i", "writer-20-k", { issue: 20, worktree: movedTree });
  const left = make(desktop, "session-j", "writer-21-l", { issue: 21, worktree: goneTree });
  const takenTree = path.join(scratch, "other-disk", "feat", "22-taken");
  const taken = make(desktop, "session-k", "writer-22-m", { issue: 22, worktree: takenTree });
  for (const [tree, repo] of [[movedTree, mainRoot], [takenTree, path.join(scratch, "second-clone")]]) {
    fs.mkdirSync(tree, { recursive: true });
    fs.writeFileSync(path.join(tree, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", path.basename(tree))}\n`);
  }
  const cliWriter = make(cli, "session-f", "writer-14-f", { issue: 14, worktree: path.join(mainRoot, "..", "repo.worktrees", "feat", "14-x") });
  fs.writeFileSync(path.join(pointers, "Owner_tickets-11.json"), JSON.stringify({ record: path.join(pointed, "run.json"), coordinator: "local_x" }));
  const recorded = [];
  try {
    await check("session scratch in both the CLI's checkout folder and the desktop app's hashed project folders is listed and cleared, keeping a run record a coordinator pointer names", async () => {
      const bare = { mainRoot, processes: { ok: true, list: [] } };
      const ctx = { ...bare, ownWorktrees: [movedTree, goneTree, takenTree] };
      const deps = { ...liveDeps, tmpdir: () => scratch, log: () => {}, pid: () => 1, exec: (cmd, args, cwd, timeout) => {
        if (cmd === "git" && args[0] === "worktree") return { status: 0, out: `worktree ${mainRoot}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/main\n`, err: "" };
        if (cmd !== "gh") return liveDeps.exec(cmd, args, cwd, timeout);
        return { status: 0, out: /\/issues\/19$/.test(args[1]) ? "open" : "closed", err: "" };
      } };
      const blind = await cleanWriterArtifacts({ mainRoot, processes: { ok: true, list: [] } }, { ...deps, readEntries: (p) => { if (path.resolve(p) === path.resolve(pointers)) throw Object.assign(new Error("denied"), { code: "EACCES" }); return liveDeps.readEntries(p); } }, false, () => {});
      assert.ok(blind.rows.every((r) => r.decision === "keep"), "an unlistable pointer folder still let a row go");
      assert.match(blind.rows.find((r) => r.path === retired).why, /could not be read \(EACCES\)/);
      const unnamed = await cleanWriterArtifacts(bare, deps, false, () => {});
      for (const dir of [moved, left]) assert.ok(unnamed.rows.every((r) => r.path !== dir), "a session was attributed to this checkout though nothing says its worktree is one of this repository's");
      const dry = await cleanWriterArtifacts(ctx, deps, false, (r) => recorded.push(r));
      const row = (rows, p, files = false) => rows.find((r) => r.path === p && Boolean(r.files) === files);
      const decided = (rows) => Object.fromEntries(rows.map((r) => [path.relative(scratch, r.path) + (r.files ? " files" : ""), r.decision]));
      const at = (p, files = false) => path.relative(scratch, p) + (files ? " files" : "");
      assert.deepEqual(decided(dry.rows), {
        [at(finished)]: "remove",
        [at(path.dirname(finishedNote), true)]: "remove",
        [at(pointed)]: "keep",
        [at(launch)]: "remove",
        [at(path.dirname(pointedNote), true)]: "keep",
        [at(retired)]: "remove",
        [at(path.dirname(retiredNote), true)]: "remove",
        [at(mixedLaunch)]: "keep",
        [at(cliWriter)]: "remove",
        [at(mixed)]: "keep",
        [at(mixedOurs)]: "remove",
        [at(path.dirname(mixedNote), true)]: "keep",
        [at(lateSession)]: "remove",
        [at(path.dirname(lateNote), true)]: "remove",
        [at(moved)]: "remove",
        [at(left)]: "remove",
      });
      assert.match(row(dry.rows, mixed).why, /another checkout's cleanup owns it/);
      assert.match(row(dry.rows, mixedLaunch).why, /its session also holds an owner.json naming .*other-checkout/);
      assert.match(row(dry.rows, path.dirname(mixedNote), true).why, /names .*other-checkout, outside this checkout/);
      assert.match(row(dry.rows, pointed).why, /the coordinator pointer .*Owner_tickets-11\.json names its run record/);
      assert.match(row(dry.rows, path.dirname(pointedNote), true).why, /a directory in it is kept/);
      assert.ok(dry.rows.every((r) => r.path !== path.dirname(unattributed)), "a desktop session no owner record attributes to this checkout was listed");
      assert.ok(dry.rows.every((r) => !r.path.startsWith(foreign)), "a session of another checkout's project folder was listed");
      assert.ok(dry.rows.every((r) => r.path !== taken), "a session was attributed to this checkout though its worktree is another repository's now");
      assert.ok(dry.rows.every((r) => r.size !== null), "a row has no size");
      assert.equal(recorded.length, 0, "a dry run recorded rows");
      const started = path.join(path.dirname(lateSession), "writer-19-j");
      const run = await cleanWriterArtifacts(ctx, { ...deps, scan: async (p) => { if (p === lateSession) { fs.mkdirSync(started); fs.writeFileSync(path.join(started, "owner.json"), JSON.stringify({ issue: 19, worktree: mainRoot })); } return liveDeps.scan(p); } }, true, (r) => recorded.push(r));
      assert.equal(run.failed, 0);
      assert.equal(row(run.rows, path.dirname(lateNote), true).decision, "kept", "loose files went although a writer started in the session during cleanup");
      assert.ok(fs.existsSync(lateNote) && fs.existsSync(mixed) && fs.existsSync(mixedNote) && fs.existsSync(mixedLaunch), "a file of a live or foreign session was removed");
      for (const gone of [finished, finishedNote, launch, retired, retiredNote, cliWriter, moved, left]) assert.equal(fs.existsSync(gone), false, `${gone} survived apply`);
      for (const kept of [pointed, pointedNote, unattributed, other, taken]) assert.ok(fs.existsSync(kept), `${kept} was removed`);
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-clean-short-layout-")));
  console.log(`Scratch short session layout parent: ${scratch}`);
  const mainRoot = path.join(scratch, "repo");
  const pointers = path.join(mainRoot, ".git", "orchestrate-issues");
  fs.mkdirSync(pointers, { recursive: true });
  const short = path.join(scratch, "claude", "s");
  const make = (session, name, owner) => {
    const dir = path.join(short, session, "scratchpad", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "out.jsonl"), "{}");
    if (owner) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(owner));
    return dir;
  };
  const goneTree = path.join(scratch, "repo.worktrees", "fix", "32-gone");
  const elsewhere = path.join(scratch, "elsewhere");
  const closed = make("014512700446", "writer-30-a", { issue: 30, worktree: mainRoot });
  const note = path.join(path.dirname(closed), "notes.txt");
  fs.writeFileSync(note, "left over");
  const nested = make("751926435636", path.join("w", "writer-31-b"), { issue: 31, worktree: mainRoot });
  const gone = make("751926435636", "writer-32-c", { issue: 32, worktree: goneTree });
  const launch = make("751926435636", path.join("w", "launch-31-d"), null);
  const resume = make("751926435636", "resume-31-e", null);
  const open = make("751926435636", "writer-40-f", { issue: 40, worktree: mainRoot });
  const openLaunch = make("751926435636", "launch-40-g", null);
  const pointed = make("751926435636", "writer-33-h", { issue: 33, worktree: mainRoot });
  const running = make("751926435636", "launch-34-i", null);
  const mixedOurs = make("060081644996", "writer-35-j", { issue: 35, worktree: mainRoot });
  const mixedOther = make("060081644996", "writer-36-k", { issue: 36, worktree: elsewhere });
  const other = make("997608918208", "writer-37-l", { issue: 37, worktree: elsewhere });
  const unowned = make("081965448028", "launch-38-m", null);
  const notSession = make("0819654480281", "writer-39-n", { issue: 39, worktree: mainRoot });
  fs.writeFileSync(path.join(pointers, "Owner_tickets-33.json"), JSON.stringify({ record: path.join(pointed, "run.json"), coordinator: "local_x" }));
  try {
    await check("session scratch in the desktop app's claude/s/<12 digits> folders is listed, attributed by owner record and cleared by the rules of the other layouts", async () => {
      const lines = [];
      const ctx = { mainRoot, processes: { ok: true, list: [{ pid: 7, name: "claude.exe", cmd: `claude --add-dir ${running}` }] } };
      const deps = { ...liveDeps, tmpdir: () => scratch, log: (line) => lines.push(line), pid: () => 1, processes: () => ctx.processes, exec: (cmd, args, cwd, timeout) => {
        if (cmd === "git" && args[0] === "worktree") return { status: 0, out: `worktree ${mainRoot}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/main\n`, err: "" };
        if (cmd !== "gh") return liveDeps.exec(cmd, args, cwd, timeout);
        return { status: 0, out: /\/issues\/40$/.test(args[1]) ? "open" : "closed", err: "" };
      } };
      const dry = await cleanWriterArtifacts(ctx, deps, false, () => assert.fail("a dry run recorded rows"));
      const removable = [closed, nested, gone, launch, resume, mixedOurs];
      const kept = [open, openLaunch, pointed, running, mixedOther];
      assert.deepEqual(Object.fromEntries(dry.rows.map((r) => [path.relative(short, r.path), r.decision])), Object.fromEntries([
        ...[...removable, path.dirname(closed)].map((p) => [path.relative(short, p), "remove"]),
        ...kept.map((p) => [path.relative(short, p), "keep"]),
      ]));
      const why = (p) => dry.rows.find((r) => r.path === p).why;
      assert.ok(dry.rows.every((r) => r.size > 0 && r.why), "a row has no size or no reason");
      assert.match(why(closed), /#30 is closed/);
      assert.match(why(gone), /whose worktree .*32-gone is gone/);
      assert.match(why(open), /#40 is open/);
      assert.match(why(openLaunch), /#40 is open/);
      assert.match(why(pointed), /the coordinator pointer .*Owner_tickets-33\.json names its run record/);
      assert.match(why(running), /\b7\b/);
      assert.match(why(mixedOther), /another checkout's cleanup owns it/);
      assert.equal(lines.filter((line) => line === `session scratch under ${short} (the desktop app's folder for the sessions of every project):`).length, 1);
      const run = await cleanWriterArtifacts(ctx, deps, true, () => {});
      assert.equal(run.failed, 0);
      for (const p of [...removable, note]) assert.equal(fs.existsSync(p), false, `${p} survived apply`);
      for (const p of [...kept, other, unowned, notSession]) assert.ok(fs.existsSync(p), `${p} was removed`);
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const dscratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-detached-")));
  console.log(`Scratch repository for detached worktrees: ${dscratch}`);
  const denv = {
    ...process.env,
    TEMP: path.join(dscratch, "temp"),
    TMP: path.join(dscratch, "temp"),
    TMPDIR: path.join(dscratch, "temp"),
    ...scratchSlots(path.join(dscratch, "slots"), path.join(dscratch, "temp")),
    IMPOWER_DRIVER_HOME: path.join(dscratch, "driver"),
    GIT_AUTHOR_NAME: "check",
    GIT_AUTHOR_EMAIL: "check@example.invalid",
    GIT_COMMITTER_NAME: "check",
    GIT_COMMITTER_EMAIL: "check@example.invalid",
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "commit.gpgsign",
    GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "init.defaultBranch",
    GIT_CONFIG_VALUE_1: "main",
    GIT_CONFIG_KEY_2: "core.longpaths",
    GIT_CONFIG_VALUE_2: "false",
  };
  fs.mkdirSync(denv.TEMP, { recursive: true });
  const OLD = "2020-01-01T00:00:00Z";
  const dgit = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, env: denv, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
    return r.stdout.trim();
  };
  const oldGit = (cwd, ...args) => {
    const saved = { a: denv.GIT_AUTHOR_DATE, c: denv.GIT_COMMITTER_DATE };
    denv.GIT_AUTHOR_DATE = OLD;
    denv.GIT_COMMITTER_DATE = OLD;
    try {
      return dgit(cwd, ...args);
    } finally {
      if (saved.a === undefined) delete denv.GIT_AUTHOR_DATE;
      else denv.GIT_AUTHOR_DATE = saved.a;
      if (saved.c === undefined) delete denv.GIT_COMMITTER_DATE;
      else denv.GIT_COMMITTER_DATE = saved.c;
    }
  };
  const dmain = path.join(dscratch, "impower");
  const droot = path.join(dscratch, "impower.worktrees");
  const dcli = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dmain, env: denv, encoding: "utf8", windowsHide: true, timeout: 120_000 });
    return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
  };
  const rowFor = (out, name) => out.split(/\r?\n/).find((l) => new RegExp(`\\b${name}\\s+\\(detached\\)`).test(l)) ?? `(no row for ${name} in:\n${out})`;
  try {
    dgit(dscratch, "init", "-q", "--bare", "origin.git");
    dgit(dscratch, "init", "-q", "impower");
    dgit(dmain, "remote", "add", "origin", path.join(dscratch, "origin.git"));
    oldGit(dmain, "commit", "-q", "--allow-empty", "-m", "one");
    dgit(dmain, "push", "-q", "-u", "origin", "main");
    dgit(path.join(dscratch, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
    dgit(dmain, "remote", "set-head", "origin", "--auto");
    oldGit(dmain, "commit", "-q", "--allow-empty", "-m", "two");
    dgit(dmain, "push", "-q", "origin", "main");
    const add = (name, git = oldGit, at = "origin/main") => {
      git(dmain, "worktree", "add", "-q", "--detach", path.join(droot, name), at);
      return path.join(droot, name);
    };
    add("old-clean");
    add("fresh", dgit);
    add("dirty");
    fs.writeFileSync(path.join(droot, "dirty", "scratch.txt"), "work\n");
    const rebasing = add("rebasing");
    fs.mkdirSync(dgit(rebasing, "rev-parse", "--git-path", "rebase-merge"), { recursive: true });
    const orphan = add("orphan");
    oldGit(orphan, "commit", "-q", "--allow-empty", "-m", "detached experiment");
    oldGit(orphan, "checkout", "-q", "--detach", "origin/main");
    const ahead = add("ahead");
    oldGit(ahead, "commit", "-q", "--allow-empty", "-m", "ahead of main");
    add("revisited", oldGit, "origin/main~1");
    dgit(path.join(droot, "revisited"), "checkout", "-q", "--detach", "origin/main");
    const wtref = add("wtref");
    dgit(wtref, "update-ref", "refs/worktree/keep", dgit(wtref, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "held by a worktree ref"));
    const visited = add("visited-branch");
    oldGit(visited, "commit", "-q", "--allow-empty", "-m", "on a branch");
    dgit(visited, "branch", "side", "HEAD");
    oldGit(visited, "checkout", "-q", "--detach", "origin/main");

    const bench = path.join(dscratch, "other-disk", "bench");
    oldGit(dmain, "worktree", "add", "-q", "--detach", bench, "origin/main");

    await check("a dry run removes only the idle clean detached worktrees on origin/main, and keeps a fresh, revisited, dirty, mid-rebase, reflog- or ref-orphaning or unmerged one with its reason", () => {
      const r = dcli();
      assert.equal(r.status, 0, r.out);
      assert.match(rowFor(r.out, "old-clean"), /^remove\s.*detached head at a commit already on origin\/main/);
      assert.match(rowFor(r.out, "fresh"), /^keep\s.*its HEAD moved .* min ago, within 24 hours/);
      assert.match(rowFor(r.out, "dirty"), /^keep\s.*uncommitted changes \(1 file\)/);
      assert.match(rowFor(r.out, "rebasing"), /^keep\s.*an operation is in progress in it \(rebase-merge\)/);
      assert.match(rowFor(r.out, "revisited"), /^keep\s.*its HEAD moved .* min ago, within 24 hours/);
      assert.match(rowFor(r.out, "visited-branch"), /^remove\s/);
      const reach = /^keep\s.*its HEAD reflog or per-worktree refs \(refs\/worktree, bisect, rewritten\) reach 1 commit that origin\/main, every branch, remote and tag do not/;
      assert.match(rowFor(r.out, "orphan"), reach);
      assert.match(rowFor(r.out, "wtref"), reach);
      assert.match(rowFor(r.out, "ahead"), /^keep\s.*its commit is not known to be on origin\/main/);
      assert.match(rowFor(r.out, "bench"), /^keep\s+other-disk.bench\s+\(detached\)\s+[\d.]+ K?B\s+outside .*impower\.worktrees and detached, so whose it is cannot be told; `--apply --root <main> --remove <path>` removes it by name, unless a link or a repository inside it stops that$/);
    });

    await check("--apply removes that worktree without a branch to delete, and leaves every kept one on disk and registered", () => {
      const before = dgit(dmain, "for-each-ref", "--format=%(refname)", "refs/heads/");
      const r = dcli("--apply", "--root", dmain);
      assert.equal(r.status, 0, r.out);
      assert.match(rowFor(r.out, "old-clean"), /^removed\s/);
      assert.match(r.out, /Removed 2 worktrees \(detached, so no branch\)/);
      for (const name of ["old-clean", "visited-branch"]) assert.equal(fs.existsSync(path.join(droot, name)), false, `${name} is still on disk`);
      for (const name of ["fresh", "revisited", "wtref", "dirty", "rebasing", "orphan", "ahead"]) {
        assert.ok(fs.existsSync(path.join(droot, name)), `${name} was removed`);
        assert.ok(dgit(dmain, "worktree", "list", "--porcelain").replaceAll("\\", "/").includes(`${droot.replaceAll("\\", "/")}/${name}`), `${name} lost its worktree record`);
      }
      assert.equal(dgit(dmain, "for-each-ref", "--format=%(refname)", "refs/heads/"), before, "a branch was deleted");
    });

    await check("a clean idle detached worktree outside the worktrees root stays under --apply and goes by name", () => {
      assert.ok(fs.existsSync(bench), "the apply run removed it");
      const r = dcli("--apply", "--root", dmain, "--remove", bench);
      assert.equal(r.status, 0, r.out);
      assert.match(rowFor(r.out.replace(/^removed\s+\S+/m, "$&  (detached)"), "bench"), /^removed\s/);
      assert.equal(fs.existsSync(bench), false);
      assert.ok(!dgit(dmain, "worktree", "list", "--porcelain").includes("bench"), "git still lists the worktree");
    });

    await check("removeWorktree removes a squash-merged tree only while its tip is still the head of the merged pull request", async () => {
      const ctxS = { root: droot, mainRoot: dmain, defaultBranches: new Set(["main"]), github: { owner: "o", name: "r" } };
      const squashed = path.join(droot, "squashed");
      dgit(dmain, "worktree", "add", "-q", "-b", "fix/9-squashed", squashed, "origin/main");
      oldGit(squashed, "commit", "-q", "--allow-empty", "-m", "squashed elsewhere");
      const tip = dgit(squashed, "rev-parse", "HEAD");
      const entry = { path: squashed, head: tip, branch: "fix/9-squashed", detached: false };
      const withGh = (reply) => ({ ...liveDeps, exec: (cmd, args, cwd, timeout) => cmd === "gh" ? { status: 0, out: reply, err: "" } : liveDeps.exec(cmd, args, cwd, timeout) });
      const unmerged = await removeWorktree(entry, ctxS, withGh(`9\t${"0".repeat(40)}\t2026-01-01T00:00:00Z\t2026-01-01T00:00:00Z`), { mergedPr: { number: 9 } });
      assert.equal(unmerged.outcome, "kept", unmerged.note);
      assert.match(unmerged.note, /1 commit not on origin\/main and the tip is no longer the head pull request #9 merged/);
      assert.ok(fs.existsSync(squashed));
      const plain = await removeWorktree(entry, ctxS, withGh(`9\t${tip}\t2026-01-01T00:00:00Z\t2026-01-01T00:00:00Z`));
      assert.equal(plain.outcome, "kept", "a squash-merged tree was removed without the classification's merged pull request");
      const removed = await removeWorktree(entry, ctxS, withGh(`9\t${tip}\t2026-01-01T00:00:00Z\t2026-01-01T00:00:00Z`), { mergedPr: { number: 9 } });
      assert.equal(removed.outcome, "removed", removed.note);
      assert.equal(fs.existsSync(squashed), false);
      assert.equal(dgit(dmain, "for-each-ref", "refs/heads/fix/9-squashed"), "", "the squash-merged branch stayed");
    });

    await check("removeWorktree re-verifies a detached tree at removal: one that became dirty, mid-rebase, branched, moved or freshly used since it was classified is kept, an unchanged one removed", async () => {
      const ctxD = { root: droot, mainRoot: dmain, defaultBranches: new Set(["main"]) };
      const mk = (name, at = "origin/main") => {
        const p = add(name, oldGit, at);
        return { path: p, head: dgit(p, "rev-parse", "HEAD"), branch: null, detached: true };
      };
      const keptWith = async (e, note) => {
        const r = await removeWorktree(e, ctxD, liveDeps);
        assert.equal(r.outcome, "kept", `${path.basename(e.path)}: ${r.outcome} ${r.note}`);
        assert.match(r.note, note, path.basename(e.path));
        assert.ok(fs.existsSync(e.path), `${path.basename(e.path)} was removed`);
      };
      const ok = mk("late-ok");
      const dirty = mk("late-dirty");
      fs.writeFileSync(path.join(dirty.path, "new.txt"), "work\n");
      const rebase = mk("late-rebase");
      fs.mkdirSync(dgit(rebase.path, "rev-parse", "--git-path", "rebase-merge"), { recursive: true });
      const branch = mk("late-branch");
      oldGit(branch.path, "checkout", "-q", "-b", "latebranch");
      const moved = mk("late-moved", "origin/main~1");
      oldGit(moved.path, "checkout", "-q", "--detach", "origin/main");
      const holder = mk("late-holder");
      dgit(dmain, "worktree", "add", "-q", "--detach", path.join(dgit(holder.path, "rev-parse", "--show-toplevel"), "inner"), "origin/main");
      fs.appendFileSync(path.join(dmain, ".git", "info", "exclude"), "inner\n");
      const fresh = mk("late-fresh");
      dgit(fresh.path, "checkout", "-q", "--detach", "origin/main~1");
      fresh.head = dgit(fresh.path, "rev-parse", "HEAD");
      await keptWith(dirty, /uncommitted changes \(1 file\)/);
      await keptWith(rebase, /an operation is in progress in it \(rebase-merge\)/);
      await keptWith(branch, /now on latebranch/);
      await keptWith(moved, /HEAD is [0-9a-f]{40}/);
      await keptWith(holder, /it holds another worktree \(.*inner\), which would go with it/);
      await keptWith(fresh, /its HEAD moved .* min ago/);
      const listing = (out) => ({ ...liveDeps, exec: (cmd, args, cwd, t) => (args.join(" ") === "worktree list --porcelain" ? { status: 0, out, err: "" } : liveDeps.exec(cmd, args, cwd, t)) });
      for (const out of ["", `worktree ${ok.path}\nHEAD ${ok.head}\ndetached\n`]) {
        const unsure = await removeWorktree(ok, ctxD, listing(out));
        assert.equal(unsure.outcome, "kept", `an incomplete worktree list let a tree go: ${unsure.note}`);
        assert.match(unsure.note, /whether it holds another worktree cannot be told: registered worktree inventory could not be read/);
        assert.ok(fs.existsSync(ok.path));
      }
      const r = await removeWorktree(ok, ctxD, liveDeps);
      assert.equal(r.outcome, "removed", r.note);
      assert.equal(fs.existsSync(ok.path), false);
    });

    await check("gatherFacts reads the worktree list itself when its caller did not", () => {
      const p = add("ungathered");
      dgit(dmain, "worktree", "add", "-q", "--detach", path.join(p, "inner"), "origin/main");
      const e = { path: p, head: dgit(p, "rev-parse", "HEAD"), branch: null, detached: true, locked: null, prunable: null };
      const facts = gatherFacts(e, { root: droot, mainRoot: dmain, defaultBranches: new Set(["main"]), firstParent: new Set(), processes: { ok: true, list: [] } }, liveDeps);
      assert.match(facts.holding, /it holds another worktree \(.*inner\)/);
    });

    await check("gatherFacts fills a detached tree's servers and command-line users, and classify keeps it for them", () => {
      const p = add("gathered");
      const e = { path: p, head: dgit(p, "rev-parse", "HEAD"), branch: null, detached: true, locked: null, prunable: null };
      const ctxG = { root: droot, mainRoot: dmain, defaultBranches: new Set(["main"]), firstParent: new Set(), processes: { ok: true, list: [{ pid: 4242, name: "node.exe", cmd: `node ${p}` }] } };
      const deps = {
        ...liveDeps,
        exists: (q) => liveDeps.exists(q) || q.endsWith(path.join("drive-web-editor", "driver.mjs")) || q.endsWith(path.join("drive-web-editor", ".state.json")),
        lstat: (q) => (q.endsWith(path.join("drive-web-editor", ".state.json")) ? {} : liveDeps.lstat(q)),
        exec: (cmd, args, cwd, t) => (cmd === "git" ? liveDeps.exec(cmd, args, cwd, t) : { status: 0, out: "UP  url=http://localhost:1  pid=1  mode=same-origin  state=s", err: "" }),
      };
      const verdict = classify(e, gatherFacts(e, ctxG, deps));
      assert.equal(verdict.remove, false);
      const text = verdict.reasons.join(" | ");
      assert.match(text, /dev servers up at http:\/\/localhost:1/);
      assert.match(text, /command line of pid 4242/);
    });

    await check("detachedHistory keeps a tree for each operation in progress and each answer git does not give", () => {
      const ok = (out = "") => ({ status: 0, out, err: "" });
      const bad = { status: 1, out: "", err: "boom" };
      const answers = (over = {}) => (args) => {
        const key = args[0];
        if (over[key]) return over[key];
        if (key === "rev-parse") return ok(`/git/${args[2]}`);
        if (key === "reflog") return ok("aaa\tHEAD@{1000}");
        return ok("0");
      };
      const run = (over, present = () => false) => detachedHistory("/w", { mainRoot: "/m" }, { now: () => new Date(2_000_000).toISOString(), exists: (p) => present(p.replaceAll("\\", "/")), exec: (cmd, args) => answers(over)(args) });
      for (const name of ["rebase-merge", "rebase-apply", "BISECT_LOG", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]) assert.deepEqual(run({}, (p) => p.endsWith(`/${name}`)).inProgress, [name], name);
      const clean = run({});
      assert.deepEqual([clean.inProgress, clean.headLogUnknown, clean.headLogOrphans, clean.headIdleMs], [[], null, 0, 1_000_000]);
      assert.match(run({ "rev-parse": bad }).headLogUnknown, /could not locate its rebase-merge state/);
      assert.match(run({ reflog: bad }).headLogUnknown, /HEAD reflog could not be read/);
      assert.match(run({ reflog: ok("") }).headLogUnknown, /reflog is empty/);
      assert.match(run({ reflog: ok("aaa\tnot-a-time") }).headLogUnknown, /too long or unreadable/);
      assert.match(run({ "for-each-ref": bad }).headLogUnknown, /per-worktree refs could not be read/);
      assert.match(run({ "rev-list": bad }).headLogUnknown, /could not be read/);
      assert.equal(run({ "rev-list": ok("3") }).headLogOrphans, 3);
    });
  } finally {
    fs.rmSync(dscratch, { recursive: true, force: true });
  }
}

await check("probeServers skips absent drivers and still probes on non-ENOENT lstat or sessionStates errors", () => {
  const wt = path.join("C:", "wt-probe");
  const webDriver = path.join(wt, ".agents", "skills", "drive-web-editor", "driver.mjs");
  const vscodeDriver = path.join(wt, ".agents", "skills", "drive-vscode-web", "driver.mjs");
  const enoent = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  const eperm = Object.assign(new Error("EPERM"), { code: "EPERM" });
  const ran = [];
  const base = {
    exists: (p) => p === webDriver || p === vscodeDriver,
    lstat: () => { throw enoent; },
    sessionStates: () => [],
    readFile: () => { throw enoent; },
    exec: (cmd, args) => {
      ran.push(args[0]);
      return { status: 1, out: "", err: "boom" };
    },
    pidAlive: () => false,
  };
  assert.deepEqual(probeServers(wt, base), [
    { state: "down", driver: "drive-web-editor" },
    { state: "down", driver: "drive-vscode-web" },
  ]);
  assert.deepEqual(ran, []);
  const onLstatErr = probeServers(wt, {
    ...base,
    lstat: (p) => { if (p.includes("drive-vscode-web")) throw eperm; throw enoent; },
  });
  assert.deepEqual(ran, [vscodeDriver]);
  assert.equal(onLstatErr[0].state, "down");
  assert.equal(onLstatErr[1].state, "down");
  ran.length = 0;
  const onSessionErr = probeServers(wt, {
    ...base,
    sessionStates: () => { throw eperm; },
  });
  assert.deepEqual(ran, [webDriver]);
  assert.equal(onSessionErr[0].state, "unknown");
  assert.match(onSessionErr[0].detail, /session state directory could not be read/);
});

await check("parseProcesses reads 6-column Windows start ticks and classifyJob uses them without calling processStart", () => {
  const parsed = parseProcesses("101\t1\t500\t639328808430113635\tnode.exe\tnode app.js\n102\t1\t200\tnode.exe\tnode legacy.js\n", true);
  assert.equal(parsed[0].start, "639328808430113635");
  assert.equal(parsed[0].name, "node.exe");
  assert.equal(parsed[1].start, undefined);
  assert.equal(parsed[1].name, "node.exe");
  let startCalls = 0;
  const deps = {
    pidAlive: (pid) => pid === 101 || pid === 102,
    processStart: () => { startCalls++; throw new Error("unreadable"); },
  };
  const starts = new Map([[101, "639328808430113635"]]);
  assert.equal(recordedProcessAlive(101, new Set(["639328808430113635"]), deps, starts), true);
  assert.equal(recordedProcessAlive(101, new Set(["999"]), deps, starts), false);
  assert.equal(startCalls, 0);
  assert.equal(recordedProcessAlive(102, new Set(["639328808430113635"]), deps, starts), "unreadable");
  assert.equal(startCalls, 1);
});

await check("cleanJobs shares one registeredWorktrees read during dry-run classification and refreshes on --apply", async () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.IMPOWER_SYSTEM_TMPDIR || os.tmpdir(), "clean-worktrees-inv-")));
  try {
    const mRoot = path.join(tmp, "impower");
    fs.mkdirSync(mRoot);
    const jRoot = jobRootOf(mRoot);
    fs.mkdirSync(jRoot);
    for (const name of ["pr-1", "pr-2", "pr-3"]) {
      const dir = path.join(jRoot, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "job.jsonl"), '{"pid":999999,"start":"1"}\n');
    }
    let worktreeListCalls = 0;
    const deps = {
      ...liveDeps,
      processes: () => ({ ok: true, list: [] }),
      pid: () => 1,
      pidAlive: () => false,
      log: () => {},
      exec: (cmd, args) => {
        if (cmd === "git" && args[0] === "worktree") {
          worktreeListCalls++;
          return { status: 0, out: `worktree ${mRoot}\nHEAD aaaa\nbranch refs/heads/main\n`, err: "" };
        }
        if (cmd === "gh") return { status: 0, out: "closed PR", err: "" };
        return { status: 1, out: "", err: "unexpected" };
      },
    };
    const ctx = { mainRoot: mRoot, processes: { ok: true, list: [] } };
    const dry = await cleanJobs(ctx, deps, false, () => {});
    assert.equal(dry.rows.length, 3);
    assert.equal(worktreeListCalls, 1, "dry-run cleanJobs should run git worktree list once for all job directories");
    worktreeListCalls = 0;
    const applied = await cleanJobs(ctx, deps, true, () => {});
    assert.equal(applied.rows.filter((r) => r.decision === "removed").length, 3);
    assert.ok(worktreeListCalls > 3, "--apply should refresh registeredWorktrees inside each removal guard");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (failures) {
  console.log(`${failures} failing`);
  process.exit(1);
}
console.log("all passing");
