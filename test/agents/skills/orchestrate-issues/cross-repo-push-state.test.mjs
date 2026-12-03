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

  const renamedTree = path.join(tmp, "other-renamed");
  git(other, "worktree", "add", "-q", "-b", "feat/387-prep", renamedTree);
  git(renamedTree, "commit", "-q", "--allow-empty", "-m", "shared");
  git(renamedTree, "push", "-q", "origin", "HEAD:feat/387-shared");
  git(renamedTree, "branch", "-q", "--set-upstream-to", "origin/feat/387-shared");

  const mirror = path.join(tmp, "mirror.git");
  git(tmp, "init", "-q", "--bare", "-b", "main", mirror);
  git(other, "config", "extensions.worktreeConfig", "true");
  const mirroredTree = path.join(tmp, "other-mirrored");
  git(other, "worktree", "add", "-q", "-b", "feat/388-mirror", mirroredTree);
  git(mirroredTree, "config", "--worktree", "remote.mirror.url", mirror);
  git(mirroredTree, "commit", "-q", "--allow-empty", "-m", "mirrored");
  git(mirroredTree, "push", "-q", "-u", "mirror", "feat/388-mirror");

  const tickets = {
    385: record.tickets[385],
    387: { owner: { worktree: renamedTree, branch: "feat/387-prep", handle: { host } } },
    388: { owner: { worktree: mirroredTree, branch: "feat/388-mirror", handle: { host } } },
  };
  const more = cp.inventoryWork({ checkout: code, tickets }, { host, remote: "origin" });
  const at = (n) => Object.values(more).find((w) => w.ticket === n);
  assert.equal(at(387).unpushed, false, "a branch whose upstream has another name reads as pushed");
  assert.equal(at(385).unpushed, false);
  assert.equal(at(388).unpushed, false, "a worktree-specific remote URL is compared on its own endpoint");
  assert.equal(at(388).comparedRemote, `mirror (${mirror.replaceAll("\\", "/")})`);

  const pushOnly = path.join(tmp, "push-only.git");
  git(tmp, "init", "-q", "--bare", "-b", "main", pushOnly);
  const pushTree = path.join(tmp, "other-pushurl");
  git(other, "worktree", "add", "-q", "-b", "feat/389-pushurl", pushTree);
  git(pushTree, "config", "--worktree", "remote.origin.pushurl", pushOnly);
  git(pushTree, "commit", "-q", "--allow-empty", "-m", "pushed elsewhere");
  git(pushTree, "push", "-q", "origin", "feat/389-pushurl");
  git(pushTree, "config", "--worktree", "branch.feat/389-pushurl.remote", "origin");
  git(pushTree, "config", "--worktree", "branch.feat/389-pushurl.merge", "refs/heads/feat/389-pushurl");

  const solo = path.join(tmp, "solo");
  git(tmp, "init", "-q", "-b", "main", solo);
  git(solo, "config", "user.email", "t@example.invalid");
  git(solo, "config", "user.name", "t");
  git(solo, "config", "extensions.worktreeConfig", "true");
  git(solo, "commit", "-q", "--allow-empty", "-m", "root");
  const endpoint = (name) => { const bare = path.join(tmp, `${name}.git`); git(tmp, "init", "-q", "--bare", "-b", "main", bare); return bare; };
  const firstEnd = endpoint("solo-first"), secondEnd = endpoint("solo-second");
  const soloTree = (name, url) => {
    const tree = path.join(tmp, `solo-${name}`);
    git(solo, "worktree", "add", "-q", "-b", `feat/39${name}-solo`, tree);
    git(tree, "config", "--worktree", "remote.origin.url", url);
    git(tree, "commit", "-q", "--allow-empty", "-m", name);
    git(tree, "push", "-q", "origin", `feat/39${name}-solo`);
    return tree;
  };
  const soloFirst = soloTree("1", firstEnd), soloSecond = soloTree("2", secondEnd);

  const endpoints = cp.inventoryWork({ checkout: code, tickets: {
    389: { owner: { worktree: pushTree, branch: "feat/389-pushurl", handle: { host } } },
    391: { owner: { worktree: soloFirst, branch: "feat/391-solo", handle: { host } } },
    392: { owner: { worktree: soloSecond, branch: "feat/392-solo", handle: { host } } },
  } }, { host, remote: "origin" });
  const on = (n) => Object.values(endpoints).find((w) => w.ticket === n);
  assert.equal(on(389).unpushed, false, "a branch pushed through a separate push URL reads as pushed");
  assert.equal(on(391).unpushed, false);
  assert.equal(on(392).unpushed, false, "two worktrees whose origin names different endpoints are each read on their own");
  assert.equal(on(392).comparedRemote, `origin (${secondEnd.replaceAll("\\", "/")})`);

  assert.equal(cp.displayUrl("https://user:secret@github.com/acme/screenplay.git"), "https://github.com/acme/screenplay.git", "credentials never reach the work entry");
  assert.equal(cp.displayUrl("git@github.com:acme/screenplay.git"), "github.com:acme/screenplay.git");
  assert.equal(cp.displayUrl("C:\\repos\\other.git"), "C:/repos/other.git");
  console.log("cross-repo push state: ok");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
