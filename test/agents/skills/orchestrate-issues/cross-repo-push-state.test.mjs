import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as cp from "../../../../.agents/skills/orchestrate-issues/checkpoint.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cross-repo-push-")));
console.log(`scratch: ${tmp}`);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const repo = (name) => {
  const bare = path.join(tmp, `${name}.git`), work = path.join(tmp, name);
  git(tmp, "init", "-q", "--bare", "-b", "main", bare);
  git(tmp, "clone", "-q", bare, work);
  git(work, "config", "user.email", "t@example.invalid");
  git(work, "config", "user.name", "t");
  git(work, "commit", "-q", "--allow-empty", "-m", "root");
  git(work, "push", "-q", "origin", "HEAD:main");
  return work;
};

try {
  const code = repo("code"), other = repo("other");
  const pushedTree = path.join(tmp, "other-pushed"), localTree = path.join(tmp, "other-local");
  git(other, "worktree", "add", "-q", "-b", "feat/385-pushed", pushedTree);
  git(pushedTree, "commit", "-q", "--allow-empty", "-m", "work");
  git(pushedTree, "push", "-q", "-u", "origin", "feat/385-pushed");
  git(other, "worktree", "add", "-q", "-b", "feat/386-local", localTree);
  git(localTree, "commit", "-q", "--allow-empty", "-m", "only here");

  const host = "host-a";
  const record = { checkout: code, tickets: {
    385: { owner: { worktree: pushedTree, branch: "feat/385-pushed", handle: { host } } },
    386: { owner: { worktree: localTree, branch: "feat/386-local", handle: { host } } },
  } };
  const work = cp.inventoryWork(record, { host, remote: "origin" });
  const of = (n) => Object.values(work).find((w) => w.ticket === n);

  assert.equal(of(385).unpushed, false, "a branch pushed to its own repository's remote reads as pushed");
  assert.equal(of(385).remoteHead, git(pushedTree, "rev-parse", "HEAD"));
  assert.equal(of(385).comparedRemote, `origin (${path.join(tmp, "other.git")})`.replaceAll("\\", "/"), "the compared remote is recorded");
  assert.equal(of(386).unpushed, true, "an unpushed branch in the other repository still reads as unpushed");
  const [detail] = cp.onlyHereDetails(of(386), null);
  assert.match(detail, /unpushed commits/);
  assert.ok(detail.includes(of(386).comparedRemote), "the limitation names the remote it compared against");
  assert.equal(cp.onlyHereDetails(of(385), null).length, 0, "a pushed worktree reports no limitation");
  console.log("cross-repo push state: ok");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
