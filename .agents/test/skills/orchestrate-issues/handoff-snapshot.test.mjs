// agent-tooling-timeout-ms: 900000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as cp from "../../../skills/orchestrate-issues/checkpoint.mjs";

const COMMAND_LINE = 3000, TIPS = 100, GB = 2 ** 30;
const CLI = fileURLToPath(new URL("../../../skills/orchestrate-issues/checkpoint.mjs", import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "handoff-snapshot-")));
console.log(`scratch: ${tmp}`);
const git = (cwd, args, input) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, input, maxBuffer: 64 * 1024 * 1024 }).trim();
const token = ["gh", "p_", "A1b2C3d4".repeat(5)].join("");

const childProcess = createRequire(import.meta.url)("node:child_process");
function underLimit(action) {
  const original = childProcess.execFileSync, commands = [];
  childProcess.execFileSync = function (command, args, options) {
    if (command === "git") {
      commands.push(args[0]);
      if (args.join(" ").length > COMMAND_LINE) throw Object.assign(new Error("spawnSync git ENAMETOOLONG"), { code: "ENAMETOOLONG" });
    }
    return original.call(this, command, args, options);
  };
  syncBuiltinESMExports();
  try { return { value: action(), commands }; }
  finally { childProcess.execFileSync = original; syncBuiltinESMExports(); }
}

const failures = [];
function check(name, action) {
  try { action(); console.log(`ok: ${name}`); }
  catch (error) { failures.push(name); console.error(`FAILED: ${name}\n${String(error.message).slice(0, 1500)}`); }
}

function repository(name) {
  const remote = path.join(tmp, `${name}.git`), checkout = path.join(tmp, name);
  git(tmp, ["init", "-q", "--bare", "-b", "main", remote]);
  git(tmp, ["clone", "-q", remote, checkout]);
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git(checkout, ["config", k, v]);
  fs.writeFileSync(path.join(checkout, "README.md"), "base\n");
  git(checkout, ["add", "-A"]);
  git(checkout, ["commit", "-q", "-m", "base"]);
  git(checkout, ["push", "-q", "origin", "main"]);
  return { remote, checkout };
}

function handoffRun(checkout, tickets, snapshots = {}) {
  const record = path.join(tmp, `run-${path.basename(checkout)}.json`), coordinator = "local_src";
  run.initRecord({ record, checkout, repository: "acme/widgets", issue: 500, coordinator, harness: "claude", coordinatorModel: "claude-opus-5-6", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", invocation: "Use orchestrate-issues for #500." }, { defaults: run.readWriterDefaults(), freeBytes: 100 * GB, totalMemory: 64 * GB });
  run.updateRecord(record, { expectRevision: 1, coordinator }, (r) => {
    r.checkpoints = { remote: "origin", branch: cp.stateBranch(500) };
    r.handoff = { state: "preparing", since: new Date().toISOString(), by: coordinator };
    r.snapshots = snapshots;
    for (const [n, { worktree, branch }] of Object.entries(tickets)) r.tickets[n] = { owner: { route: "claude-desktop", model: "claude-opus-5-6", effort: "medium", worktree, branch, handle: { kind: "session", id: `local_w${n}`, host: os.hostname() } }, history: [], results: [] };
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GH_|GITHUB_)/i.test(key)));
  const result = spawnSync(process.execPath, [CLI, "prepare-handoff", "--record", record, "--coordinator", coordinator, "--expect-revision", "2", "--step", "publish"], { encoding: "utf8", windowsHide: true, env: { ...env, GH_CONFIG_DIR: path.join(tmp, "no-gh-login"), GH_HOST: "127.0.0.1:1" } });
  return { status: result.status, stderr: result.stderr, output: result.stdout ? JSON.parse(result.stdout) : null };
}
const worktreeOf = (checkout, number, files) => {
  const branch = `feat/${number}-work`, worktree = path.join(tmp, `${path.basename(checkout)}-wt-${number}`);
  git(checkout, ["worktree", "add", "-q", "-b", branch, worktree, "main"]);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(worktree, name), text);
  return { worktree, branch };
};

try {
  const many = repository("many");
  const missing = path.join(tmp, "elsewhere");
  git(tmp, ["clone", "-q", many.remote, missing]);
  const stream = [];
  for (let i = 0; i < TIPS; i++) stream.push(`commit refs/heads/b${i}\ncommitter t <t@example.invalid> ${1700000000 + i} +0000\ndata ${`tip ${i}`.length}\ntip ${i}\nfrom refs/heads/main^0\n`);
  git(many.remote, ["fast-import", "--quiet"], `${stream.join("\n")}\n`);
  git(many.checkout, ["fetch", "-q", "origin"]);
  git(missing, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "never fetched"]);
  git(missing, ["push", "-q", "origin", "HEAD:refs/heads/never-fetched"]);

  const plain = worktreeOf(many.checkout, 501, { "notes.txt": "unfinished\n" });
  check("a worktree's unfinished files are snapshotted however many branches the remote holds", () => {
    const { value, commands } = underLimit(() => cp.snapshotWorktree(plain.worktree, { ticket: 501, branch: plain.branch }));
    assert.equal(value.clean, false);
    assert.equal(git(many.checkout, ["show", `${value.commit}:notes.txt`]), "unfinished");
    assert.ok(commands.length < TIPS, `${commands.length} git processes for ${TIPS} branches`);
  });

  const secretFile = worktreeOf(many.checkout, 502, { "config.txt": `token ${token}\n` });
  check("a credential in an unfinished file is still refused", () => {
    assert.throws(() => underLimit(() => cp.snapshotWorktree(secretFile.worktree, { ticket: 502, branch: secretFile.branch })), /would publish credentials: config\.txt holds a GitHub token/);
  });

  const secretCommit = worktreeOf(many.checkout, 503, { "key.txt": `token ${token}\n` });
  git(secretCommit.worktree, ["add", "-A"]);
  git(secretCommit.worktree, ["commit", "-q", "-m", "local only"]);
  const heads = () => cp.snapshotCredentials(secretCommit.worktree, git(secretCommit.worktree, ["rev-parse", "HEAD"]), [], "origin", { live: true });
  check("a credential in a commit the remote does not hold is found, and one it holds is not", () => {
    assert.match(underLimit(heads).value.join("; "), /key\.txt holds a GitHub token/);
    git(secretCommit.worktree, ["push", "-q", "origin", `HEAD:refs/heads/${secretCommit.branch}`]);
    assert.deepEqual(underLimit(heads).value, []);
  });

  check("a failed git command is named without its argument list", () => {
    const shas = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(40, "0"));
    assert.throws(() => underLimit(() => cp.git(many.checkout, ["rev-list", "HEAD", "--not", ...shas])), (error) => {
      assert.match(error.message, /^git rev-list .*failed: spawnSync git ENAMETOOLONG$/);
      assert.ok(error.message.length < 300, `${error.message.length} characters`);
      return true;
    });
    assert.throws(() => cp.git(many.checkout, ["merge-base", "--is-ancestor", "origin/b0", ...Array(20).fill("origin/b1")]), (error) => error.message.length < 2000 && !/Command failed/.test(error.message));
  });

  const clean = repository("clean");
  const saved = handoffRun(clean.checkout, { 501: worktreeOf(clean.checkout, 501, { "notes.txt": "unfinished\n" }) });
  check("a publish that snapshots everything exits 0", () => {
    assert.deepEqual([saved.status, saved.output.checkpoint.saved, saved.output.snapshots[501].clean, saved.output.notSnapshotted], [0, true, false, undefined], saved.stderr);
  });

  const refused = repository("refused");
  const names = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`config-${i}.txt`, `token ${i} ${token}\n`]));
  const failed = handoffRun(refused.checkout, { 501: worktreeOf(refused.checkout, 501, names), 502: worktreeOf(refused.checkout, 502, { "notes.txt": "unfinished\n" }) });
  check("a publish that leaves unfinished files behind saves its checkpoint, exits 4 and names the ticket on stderr", () => {
    assert.equal(failed.output.checkpoint.saved, true);
    assert.equal(cp.fetchState(refused.checkout, "origin", "acme/widgets", 500).commit, failed.output.checkpoint.commit);
    assert.equal(failed.status, 4);
    assert.match(failed.stderr, /#501.*would publish credentials/);
    assert.doesNotMatch(failed.stderr, /#502/);
    assert.deepEqual(failed.output.notSnapshotted.map((x) => x.ticket), [501]);
  });
  check("the recorded reason is a line or two", () => {
    const { reason } = failed.output.uncertain.find((u) => u.ticket === 501 && u.status === "not snapshotted");
    assert.match(reason, /would publish credentials: config-0\.txt holds a GitHub token.*it stays on this host only$/);
    assert.ok(reason.length <= 400 && !reason.includes("\n"), `${reason.length} characters`);
  });

  const later = repository("later");
  const kept = worktreeOf(later.checkout, 503, { "key.txt": `token ${token}\n` });
  const head = git(kept.worktree, ["rev-parse", "HEAD"]);
  git(kept.worktree, ["add", "-A"]);
  git(kept.worktree, ["commit", "-q", "-m", "recorded snapshot"]);
  const commit = git(kept.worktree, ["rev-parse", "HEAD"]);
  const dropped = handoffRun(later.checkout, {}, { 503: { clean: false, commit, indexCommit: commit, head, branch: kept.branch, paths: ["key.txt"], host: os.hostname() } });
  check("a recorded snapshot the publish itself refuses is reported the same way", () => {
    assert.deepEqual([dropped.status, dropped.output.checkpoint.saved], [4, true], dropped.stderr);
    assert.match(dropped.stderr, /#503.*key\.txt holds a GitHub token/);
  });

  const offline = repository("offline");
  const stranded = worktreeOf(offline.checkout, 501, { "config.txt": `token ${token}\n` });
  git(offline.checkout, ["remote", "set-url", "origin", path.join(tmp, "absent.git")]);
  const unsaved = handoffRun(offline.checkout, { 501: stranded });
  check("an unsaved checkpoint keeps exit 3 and still names the files left behind", () => {
    assert.deepEqual([unsaved.status, unsaved.output.checkpoint.saved], [3, false], unsaved.stderr);
    assert.match(unsaved.stderr, /#501/);
  });

  assert.deepEqual(failures, []);
  console.log("PASS: snapshots with many remote branches, and a planned handoff that leaves unfinished files behind");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
