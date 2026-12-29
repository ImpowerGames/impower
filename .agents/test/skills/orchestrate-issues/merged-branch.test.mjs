import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "merged-branch-")));
console.log(`scratch: ${tmp}`);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  const remote = path.join(tmp, "remote.git"), src = path.join(tmp, "src");
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  git(tmp, "clone", "-q", remote, src);
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"]]) git(src, "config", k, v);
  git(src, "checkout", "-q", "-B", "main");
  git(src, "commit", "-q", "--allow-empty", "-m", "base");
  git(src, "push", "-q", "origin", "main");
  const pushBranch = (name, merged) => {
    git(src, "checkout", "-q", "-b", name, "main");
    git(src, "commit", "-q", "--allow-empty", "-m", name);
    const head = git(src, "rev-parse", "HEAD");
    git(src, "push", "-q", "origin", name);
    git(src, "checkout", "-q", "main");
    if (merged) { git(src, "merge", "-q", "--no-ff", "-m", `merge ${name}`, name); git(src, "push", "-q", "origin", "main"); }
    return head;
  };
  const adapter = ig.integrationGit(src);
  const tip = (name) => adapter.remoteTip(name);
  const drop = (name, head, { back = {}, onMain = true, using = [], over = {} } = {}) => ig.deleteMergedBranch({ pr: 7, back: { branch: name, base: "main", ...back }, head, onMain, client: { openPullsUsing: () => using }, git: { ...adapter, ...over } });

  const a = pushBranch("feat/1-a", true), twin = pushBranch("feat/1-a-twin", true);
  assert.deepEqual(drop("feat/1-a", a), { name: "feat/1-a", state: "deleted", reason: `its tip was the admitted head ${a}, which is on origin/main` });
  assert.deepEqual([tip("feat/1-a"), tip("feat/1-a-twin")], [null, twin], "only the named branch goes");
  assert.equal(drop("feat/1-a", a).state, "gone", "a branch GitHub deleted first is not an error");

  const stays = (name, head, options, reason) => {
    const before = tip(name), result = drop(name, head, options);
    assert.equal(result.state, "kept", JSON.stringify(result));
    assert.match(result.reason, reason);
    assert.equal(tip(name), before, `${name} stays`);
  };
  const b = pushBranch("feat/2-b", true);
  git(src, "checkout", "-q", "feat/2-b");
  git(src, "commit", "-q", "--allow-empty", "-m", "pushed after the merge");
  git(src, "push", "-q", "origin", "feat/2-b");
  git(src, "checkout", "-q", "main");
  stays("feat/2-b", b, {}, /its tip [0-9a-f]{40} is not the admitted head/);
  const c = pushBranch("feat/3-c", false);
  stays("feat/3-c", c, {}, /is not known to be on origin\/main/);
  stays("feat/1-a-twin", twin, { onMain: null }, /is not known to be on origin\/main/);
  stays("feat/1-a-twin", twin, { using: [12] }, /open PR #12 still uses it/);
  stays("feat/1-a-twin", twin, { back: { crossRepository: true } }, /another repository/);
  stays("main", git(src, "rev-parse", "main"), {}, /a base branch/);
  stays("feat/1-a-twin", twin, { over: { remoteTip: () => { throw new Error("offline"); } } }, /could not be read: offline/);

  const d = pushBranch("feat/4-d", true);
  let pushes = 0;
  const raced = drop("feat/4-d", d, { over: { deleteRemoteBranch: (branch, expected) => {
    pushes++;
    git(src, "push", "-q", "origin", `${c}:refs/heads/feat/4-d`, "--force");
    adapter.deleteRemoteBranch(branch, expected);
  } } });
  assert.deepEqual([raced.state, pushes, tip("feat/4-d")], ["failed", 1, c], "a push that lands during the deletion survives it, and nothing is retried");
  const lost = drop("feat/1-a-twin", twin, { over: { deleteRemoteBranch: (branch, expected) => { adapter.deleteRemoteBranch(branch, expected); throw new Error("connection reset"); } } });
  assert.equal(lost.state, "gone", lost.reason);

  const asked = [];
  const client = ig.integrationClient({ repository: "acme/widgets" }, src, { approver: "x", exec: (cmd, args) => { asked.push(args.at(-1)); return JSON.stringify(args.at(-1).includes("base=") ? [{ number: 9 }] : []); } });
  assert.deepEqual(client.openPullsUsing("feat/5-e"), [9]);
  assert.deepEqual(asked, ["repos/acme/widgets/pulls?state=open&per_page=100&head=acme%3Afeat%2F5-e", "repos/acme/widgets/pulls?state=open&per_page=100&base=feat%2F5-e"]);
  console.log("PASS: a merged head branch is deleted only at the admitted head, on main and unused, and never retried");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
