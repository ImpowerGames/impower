import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { liveDeps } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as cp from "../../../skills/orchestrate-issues/checkpoint.mjs";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "state-archive-")));
console.log(`scratch: ${tmp}`);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const comments = new Map();
const github = {
  list: (issue) => [...comments.values()].filter((c) => c.issue === issue),
  get: (id) => comments.get(id),
  create: (issue, body) => { const c = { id: comments.size + 1, issue, body, url: `https://example.invalid/${comments.size + 1}` }; comments.set(c.id, c); return c; },
  update: (id, body) => Object.assign(comments.get(id), { body }),
};
const noGh = (exec) => (cmd, ...rest) => (cmd === "gh" ? { status: 1, out: "", err: "no GitHub here" } : exec(cmd, ...rest));
const cleanup = { over: { exec: noGh(liveDeps.exec), execAsync: noGh(liveDeps.execAsync), tmpdir: () => tmp, processes: () => ({ ok: true, list: [] }) } };
const GB = 2 ** 30, REPO = "acme/widgets", DAY = 24 * 60 * 60 * 1000;

try {
  const remote = path.join(tmp, "remote.git");
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  const clone = (name) => {
    const dir = path.join(tmp, name);
    git(tmp, "clone", "-q", remote, dir);
    for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"]]) git(dir, "config", k, v);
    return dir;
  };
  const src = clone("src");
  git(src, "commit", "-q", "--allow-empty", "-m", "base");
  git(src, "push", "-q", "origin", "main");
  const refs = () => new Map(git(src, "ls-remote", "origin").split(/\r?\n/).map((line) => line.split("\t").reverse()));
  const localRefs = () => git(src, "for-each-ref", "--format=%(refname)", "refs/orchestrate-issues");
  const branchOf = (n) => `refs/heads/orchestrate-state/issue-${n}`, tagOf = (n) => `refs/tags/orchestrate-state/issue-${n}`;

  const start = (issue, coordinator = "local_a") => {
    const dir = path.join(tmp, `run-${issue}`, "private");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ issue }));
    const record = path.join(dir, "run.json");
    run.initRecord({ record, checkout: src, repository: REPO, issue, coordinator, harness: "claude", coordinatorModel: "claude-opus-5-6", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", invocation: `Use orchestrate-issues for #${issue}.`, merging: "coordinator" }, { defaults: run.readWriterDefaults(), freeBytes: 100 * GB, totalMemory: 64 * GB });
    const enabled = cp.enable(record, { coordinator, expectRevision: 1, github });
    assert.equal(enabled.checkpoint.saved, true);
    return { record, dir, first: enabled.checkpoint.commit, pointer: run.pointerFile(src, REPO, issue) };
  };
  const retire = (r, issue, coordinator = "local_a") => ig.main(["retire", "--record", r.record, "--coordinator", coordinator, "--expect-revision", String(run.readRecord(r.record).revision), "--evidence", "finished"], { github, clientFor: () => ({}), gitFor: () => ({}), snapshotFor: () => () => ({ repository: REPO, issue: { number: issue }, tickets: [] }), scopeFor: () => () => ({}), cleanup });

  const a = start(40);
  assert.equal(refs().get(branchOf(40)), a.first);
  assert.match(localRefs(), /issue-40/);
  const retired = await retire(a, 40);
  assert.deepEqual([retired.retired, retired.removed, retired.checkpoint.saved], [true, true, true]);
  const last = retired.checkpoint.commit;
  assert.notEqual(last, a.first, "the retirement saved one more checkpoint");
  assert.equal(refs().has(branchOf(40)), false, "the state branch is gone");
  assert.equal(refs().get(tagOf(40)), last, "its tag holds the last checkpoint");
  assert.deepEqual([retired.archive.tag, retired.archive.commit, retired.archive.localRef], ["orchestrate-state/issue-40", last, "deleted"], "the output says where the history went");
  assert.equal(localRefs(), "", "the local ref is gone");
  assert.equal(fs.existsSync(a.pointer), false);

  const reader = clone("reader");
  for (const at of [a.first, last, "orchestrate-state/issue-40"]) assert.match(git(reader, "show", `${at}:brief.md`), /\S/, `a link to ${at} still resolves in a fresh clone`);

  const found = cp.discover({ repository: REPO, issue: 40, checkout: src });
  assert.deepEqual([found.found, found.commit, Boolean(found.checkpoint.retired)], [true, last, true], "a retired run is still found, through its tag");
  assert.equal(localRefs(), "", "reading the archive leaves no local ref");
  assert.match(cp.renderSummary({ checkpoint: found.checkpoint, commit: last }, REPO), /the run retired, so this name is a tag/);

  const second = path.join(tmp, "run-40-again", "private");
  fs.mkdirSync(second, { recursive: true });
  fs.writeFileSync(path.join(second, "owner.json"), JSON.stringify({ issue: 40 }));
  const b = { record: path.join(second, "run.json"), dir: second };
  const resumed = cp.resume({ record: b.record, checkout: src, repository: REPO, issue: 40, coordinator: "local_b", harness: "claude", coordinatorModel: "claude-opus-5-6", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", invocation: "Use orchestrate-issues for #40.", merging: "coordinator", evidence: "the parent issue was reopened" }, { github });
  assert.equal(refs().get(branchOf(40)), resumed.commit, "a takeover of an archived run publishes on the branch again");
  assert.equal(git(src, "rev-parse", `${resumed.commit}^1`), last, "and continues the archived history");
  assert.equal(refs().get(tagOf(40)), last);
  const again = await retire(b, 40, "local_b");
  assert.deepEqual([refs().has(branchOf(40)), refs().get(tagOf(40))], [false, again.checkpoint.commit], "the second retirement moves the same tag forward");
  git(src, "merge-base", "--is-ancestor", last, again.checkpoint.commit);

  const c = start(41);
  const hook = path.join(remote, "hooks", "update");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\ncase \"$1\" in refs/tags/*) exit 1;; esac\nexit 0\n", { mode: 0o755 });
  await assert.rejects(() => retire(c, 41), /its state branch was not archived \(.*\); the pointer and the record folder stay\. Run retire again/);
  assert.ok(refs().get(branchOf(41)), "a refused archive leaves the state branch");
  assert.equal(refs().has(tagOf(41)), false);
  assert.ok(fs.existsSync(c.record) && fs.existsSync(c.pointer), "and the pointer and record, for another try");
  fs.unlinkSync(hook);
  assert.equal((await retire(c, 41)).archive.archived, true, "the retry finishes the retirement");
  assert.equal(refs().has(branchOf(41)), false);

  const d = start(42);
  const saves = refs().get(branchOf(42));
  assert.throws(() => cp.archiveState({ checkout: src, remote: "origin", repository: REPO, issue: 42, commit: "0".repeat(40) }), /not at the last checkpoint .*; nothing was archived/);
  assert.equal(refs().get(branchOf(42)), saves, "a branch that is not at the named checkpoint stays");
  const failing = path.join(tmp, "unsaved");
  git(src, "remote", "set-url", "--push", "origin", failing);
  await assert.rejects(() => retire(d, 42), /its checkpoint was not saved/);
  git(src, "remote", "set-url", "--push", "origin", remote);
  assert.deepEqual([refs().get(branchOf(42)), refs().has(tagOf(42))], [saves, false], "nothing is archived before the last checkpoint is saved");

  for (const n of [43, 44, 45, 48]) start(n);
  const now = Date.now(), iso = (ago) => new Date(now - ago).toISOString();
  const saved = retired.checkpoint.commit;
  git(src, "push", "-q", "origin", `${saved}:${branchOf(46)}`, `${saved}:${branchOf(47)}`);
  const tipAndMessage = (n) => ({ commit: refs().get(branchOf(n)), message: git(src, "log", "-1", "--format=%B", refs().get(branchOf(n))) });
  const states = new Map([[42, { state: "open", closedAt: null, ...tipAndMessage(42) }], [46, { state: "open", closedAt: null, ...tipAndMessage(46) }], [47, { state: "open", closedAt: null, ...tipAndMessage(47), commit: "0".repeat(40) }], [43, { state: "closed", closedAt: iso(2 * DAY), ...tipAndMessage(43) }], [44, { state: "closed", closedAt: iso(DAY / 2), ...tipAndMessage(44) }], [48, { state: "closed", closedAt: iso(2 * DAY), ...tipAndMessage(48), commit: "0".repeat(40) }]]);
  const finished = (apply) => cp.archiveFinished({ repository: REPO, checkout: src, remote: "origin", apply, now, statesOf: () => states });
  const before = [...refs()].join();
  git(src, "update-ref", "-d", "refs/orchestrate-issues/orchestrate-state/issue-45");
  const localBefore = localRefs();
  assert.deepEqual(finished(false).rows.map((r) => [r.issue, r.decision]), [[42, "keep"], [43, "archive"], [44, "keep"], [45, "keep"], [46, "archive"], [47, "keep"], [48, "keep"]]);
  assert.deepEqual([[...refs()].join(), localRefs()], [before, localBefore], "the dry run changes no remote or local ref");
  const tip43 = refs().get(branchOf(43));
  assert.deepEqual(finished(true).rows.map((r) => [r.issue, r.decision]), [[42, "keep"], [43, "archived"], [44, "keep"], [45, "keep"], [46, "archived"], [47, "keep"], [48, "keep"]]);
  assert.deepEqual([refs().has(branchOf(43)), refs().get(tagOf(43))], [false, tip43]);
  for (const n of [42, 44, 45, 47, 48]) assert.ok(refs().has(branchOf(n)), `#${n}'s branch stays`);

  git(src, "update-ref", "refs/orchestrate-issues/orchestrate-state/issue-40", last);
  git(src, "update-ref", "refs/orchestrate-issues/orchestrate-state/issue-99", last);
  assert.deepEqual(finished(true).localRefs.map((r) => [r.issue, r.decision]), [[40, "deleted"], [99, "keep"]], "a leftover local ref goes only when the remote tag holds it");
  assert.match(localRefs(), /issue-99/);

  const partial = JSON.stringify({ data: { repository: { i1: { number: 1, state: "CLOSED", closedAt: iso(2 * DAY) }, b1: { target: { oid: "a".repeat(40), message: "m" } }, i2: null, b2: { target: { oid: "b".repeat(40), message: "m" } } } }, errors: [{ type: "NOT_FOUND", path: ["repository", "i2"] }] });
  const refuse = (stdout) => () => { throw Object.assign(new Error("gh exited 1"), { stdout }); };
  assert.deepEqual([...cp.parentStates(REPO, src, [1, 2], refuse(partial))], [[1, { state: "closed", closedAt: iso(2 * DAY), commit: "a".repeat(40), message: "m" }]], "an issue GitHub cannot resolve is left out and the others are still read");
  for (const stdout of ["", JSON.stringify({ data: { repository: null }, errors: [{}] }), JSON.stringify({ message: "Bad credentials" })]) assert.throws(() => cp.parentStates(REPO, src, [1], refuse(stdout)), /gh exited 1/, "an answer without the repository is an error");

  const e = start(49);
  const local49 = "refs/orchestrate-issues/orchestrate-state/issue-49";
  const elsewhere = git(src, "commit-tree", "HEAD^{tree}", "-p", e.first, "-m", "only here");
  git(src, "update-ref", local49, elsewhere);
  const kept = cp.archiveState({ checkout: src, remote: "origin", repository: REPO, issue: 49, commit: e.first });
  assert.deepEqual([kept.archived, kept.localRef, refs().get(tagOf(49))], [true, "kept", e.first]);
  assert.equal(git(src, "rev-parse", local49), elsewhere, "a local ref holding a commit the tag does not is kept");

  console.log("PASS: retire archives the state branch as a tag after its last checkpoint, links resolve, an archived run resumes, and finished runs are listed before they are archived");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
