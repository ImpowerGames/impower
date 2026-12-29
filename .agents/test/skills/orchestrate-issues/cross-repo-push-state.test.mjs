import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as cp from "../../../skills/orchestrate-issues/checkpoint.mjs";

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

  const merger = path.join(tmp, "merger");
  git(tmp, "clone", "-q", path.join(tmp, "other.git"), merger);
  git(merger, "config", "user.email", "t@example.invalid");
  git(merger, "config", "user.name", "t");
  git(merger, "merge", "-q", "--no-ff", "-m", "merge", "origin/feat/385-pushed");
  git(merger, "push", "-q", "origin", "HEAD:main", ":refs/heads/feat/385-pushed");
  const merged = () => Object.values(cp.inventoryWork(record, { host, remote: "origin" })).find((w) => w.ticket === 385);
  assert.equal(merged().remoteHead, null, "the merged branch is gone from the remote");
  const freshTree = path.join(tmp, "other-fresh");
  git(other, "fetch", "-q", "origin");
  git(other, "worktree", "add", "-q", "--no-track", "-b", "feat/390-fresh", freshTree, "origin/main");
  const [fresh] = Object.values(cp.inventoryWork({ checkout: code, tickets: { 390: { owner: { worktree: freshTree, branch: "feat/390-fresh", handle: { host } } } } }, { host, remote: "origin" }));
  assert.equal(fresh.unpushed, true, "a branch that was never pushed and only starts at main is not taken for a merged one");
  assert.equal(merged().unpushed, false, "a merged branch deleted from the remote reads as pushed, because main holds its commits");
  git(pushedTree, "commit", "-q", "--allow-empty", "-m", "after the merge");
  assert.equal(merged().unpushed, true, "a commit made after the merge still reads as unpushed");
  git(pushedTree, "reset", "-q", "--hard", "HEAD~1");
  git(pushedTree, "push", "-q", "origin", "feat/385-pushed");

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

  const fork = endpoint("solo-fork");
  const forkTree = path.join(tmp, "solo-fork-tree");
  git(solo, "worktree", "add", "-q", "-b", "feat/393-fork", forkTree);
  git(forkTree, "config", "--worktree", "remote.origin.url", firstEnd);
  git(forkTree, "config", "--worktree", "remote.fork.url", fork);
  git(forkTree, "config", "--worktree", "branch.feat/393-fork.remote", "origin");
  git(forkTree, "config", "--worktree", "branch.feat/393-fork.merge", "refs/heads/main");
  git(forkTree, "config", "--worktree", "branch.feat/393-fork.pushRemote", "fork");
  git(forkTree, "commit", "-q", "--allow-empty", "-m", "fork");
  git(forkTree, "push", "-q", "fork", "feat/393-fork");

  const relative = (name) => {
    const dir = path.join(tmp, `rel-${name}`);
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "--bare", "-b", "main", path.join(dir, "published.git"));
    const tree = path.join(dir, "tree");
    git(solo, "worktree", "add", "-q", "-b", `feat/39${name}-rel`, tree);
    git(tree, "config", "--worktree", "remote.origin.url", "../published.git");
    git(tree, "commit", "-q", "--allow-empty", "-m", name);
    git(tree, "push", "-q", "origin", `feat/39${name}-rel`);
    return tree;
  };
  const relFirst = relative("4"), relSecond = relative("5");

  const secret = "s3cr3t-token";
  const brokenTree = path.join(tmp, "solo-broken");
  git(solo, "worktree", "add", "-q", "-b", "feat/396-broken", brokenTree);
  git(brokenTree, "config", "--worktree", "remote.origin.url", `https://agent:${secret}@127.0.0.1:9/none.git`);

  const currentTree = path.join(tmp, "solo-current");
  git(solo, "worktree", "add", "-q", "-b", "feat/397-current", currentTree);
  git(currentTree, "config", "--worktree", "remote.origin.url", secondEnd);
  git(currentTree, "config", "--worktree", "branch.feat/397-current.remote", "origin");
  git(currentTree, "config", "--worktree", "branch.feat/397-current.merge", "refs/heads/main");
  git(currentTree, "config", "--worktree", "push.default", "current");
  git(currentTree, "commit", "-q", "--allow-empty", "-m", "current");
  git(currentTree, "push", "-q");

  const more2 = cp.inventoryWork({ checkout: code, tickets: {
    397: { owner: { worktree: currentTree, branch: "feat/397-current", handle: { host } } },
    393: { owner: { worktree: forkTree, branch: "feat/393-fork", handle: { host } } },
    394: { owner: { worktree: relFirst, branch: "feat/394-rel", handle: { host } } },
    395: { owner: { worktree: relSecond, branch: "feat/395-rel", handle: { host } } },
    396: { owner: { worktree: brokenTree, branch: "feat/396-broken", handle: { host } } },
  } }, { host, remote: "origin" });
  const by = (n) => Object.values(more2).find((w) => w.ticket === n);
  assert.equal(by(393).unpushed, false, "a branch pushed to its push remote reads as pushed");
  assert.equal(by(397).unpushed, false, "a plain push under push.default=current is read under the branch's own name");
  assert.equal(by(394).unpushed, false);
  assert.equal(by(395).unpushed, false, "relative remote URLs resolve against each worktree");
  assert.ok(by(396).error, "an unreachable remote is reported");
  assert.ok(!JSON.stringify(more2).includes(secret), "a failed read never records the remote's credentials");
  assert.ok(!cp.onlyHereDetails(by(396), null).join(" ").includes(secret));

  assert.equal(cp.displayUrl("https://user:secret@github.com/acme/screenplay.git"), "https://github.com/acme/screenplay.git", "credentials never reach the work entry");
  assert.equal(cp.displayUrl("git@github.com:acme/screenplay.git"), "github.com:acme/screenplay.git");
  assert.equal(cp.displayUrl("C:\\repos\\other.git"), "C:/repos/other.git");
  console.log("cross-repo push state: ok");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
