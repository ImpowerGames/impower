import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const scratch = fs.mkdtempSync(path.join(process.env.IMPOWER_WRITER_ARTIFACT_DIR || os.tmpdir(), "cleanup-timeout-"));
console.log(`Cleanup timeout scratch directory: ${scratch}`);
const main = path.join(scratch, "main"), linked = path.join(scratch, "linked");
fs.mkdirSync(main);
const fixtureGit = (args) => {
  const result = cp.spawnSync("git", args, { cwd: main, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
};
fixtureGit(["init"]);
fixtureGit(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "fixture"]);
fixtureGit(["worktree", "add", "--detach", linked, "HEAD"]);

const actualSpawn = cp.spawnSync, actualNow = Date.now;
let clock = 1_000_000, cost = () => 0, calls = [];
Date.now = () => clock;
cp.spawnSync = (file, args, options) => {
  if (file !== "git") return actualSpawn(file, args, options);
  const needed = cost(args), allowed = options.timeout || Infinity;
  calls.push([options.cwd, ...args].join(" "));
  clock += Math.min(needed, allowed);
  if (needed > allowed) return { error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }), status: null, stdout: "", stderr: "" };
  return actualSpawn(file, args, { ...options, timeout: undefined });
};
syncBuiltinESMExports();

try {
  const { decide } = await import("../../hooks/worktree-cleanup.mjs");
  const judge = (command, shell, cwd, costOf) => {
    cost = costOf;
    calls = [];
    const from = clock;
    const reason = decide(command, shell, cwd);
    return { reason, elapsed: clock - from, calls };
  };
  const loaded = (args) => (args[0] === "worktree" ? 9000 : 2500);
  const unrelated = path.join(scratch, "unrelated.txt").split(path.sep).join("/");

  for (const shell of ["bash", "powershell", undefined]) {
    for (const [command, cwd] of [["npm ci", linked], [`rm '${unrelated}'`, main], [`rm '${unrelated}'; rm '${unrelated}.2'; rm '${unrelated}.3'`, main]]) {
      const slow = judge(command, shell, cwd, loaded);
      assert.equal(slow.reason, null, `${shell}: a slow git answer still allows ${command}`);
      assert.equal(new Set(slow.calls).size, slow.calls.length, `${shell}: ${command} asks git each question once`);
    }
    const refused = judge(`rm -rf '${linked.split(path.sep).join("/")}'`, shell, main, loaded);
    assert.match(refused.reason ?? "", /contains registered checkout/, `${shell}: a slow git answer still refuses a registered checkout`);
  }

  const hosts = new Map();
  const record = (name, groups) => groups.forEach((group) => group.hooks.forEach((hook) => hosts.set(`${name} ${hosts.size}`, hook.timeout)));
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  record("codex", read(path.join(root, ".codex/hooks.json")).hooks.PreToolUse);
  record("antigravity", read(path.join(root, ".agents/hooks.json")).impower.PreToolUse);
  const { installReviewerHooks, installAgyReviewerHooks } = await import("../../scripts/reviewer-security.mjs");
  const codexHome = path.join(scratch, "codex"), agyHome = path.join(scratch, "agy");
  for (const dir of [codexHome, agyHome]) fs.mkdirSync(dir);
  record("codex reviewer", read(installReviewerHooks(codexHome)).hooks.PreToolUse);
  record("antigravity reviewer", read(installAgyReviewerHooks(agyHome))["impower-reviewer"].PreToolUse);
  assert.equal(hosts.size, 4, "every host that bounds the shared hook is measured");

  for (const [label, stalled] of [["every call", () => Infinity], ["the listing", (args) => (args[0] === "worktree" ? Infinity : 2500)]]) {
    for (const shell of ["bash", "powershell", undefined]) {
      const hung = judge("npm ci; npm ci", shell, linked, stalled);
      assert.match(hung.reason ?? "", /cannot be checked: spawnSync git ETIMEDOUT/, `${shell}: ${label} never answering is refused`);
      for (const [host, timeout] of hosts) assert.ok(hung.elapsed + 30_000 <= timeout * 1000, `${host}: a refusal after ${hung.elapsed} ms leaves 30 s of the ${timeout} s host timeout`);
    }
  }
  console.log("PASS: slow git answers are waited for, hung git is refused inside every host's hook timeout");
} finally {
  cp.spawnSync = actualSpawn;
  Date.now = actualNow;
  syncBuiltinESMExports();
  fs.rmSync(scratch, { recursive: true, force: true });
}
