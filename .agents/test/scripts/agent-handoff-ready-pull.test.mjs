import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as handoff from "../../scripts/agent-handoff.mjs";
import { readRepos } from "../../repos.mjs";
import { reviewerSlotStatus } from "../../../scripts/reviewer-slots.mjs";
import { roundState } from "../../skills/orchestrate-issues/review-checkpoint.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-ready-pull-"));
console.log(`Scratch directory: ${scratch}`);
const repos = (() => { const file = path.join(scratch, "repos-off.json"); fs.writeFileSync(file, JSON.stringify({ ...readRepos(), cutover: false })); return readRepos(file); })();
const repo = path.join(scratch, "repo");
fs.mkdirSync(repo);
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } }).trim();
git("init", "-q");
fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
git("add", ".");
git("commit", "-q", "-m", "fixture");
const head = git("rev-parse", "HEAD");
const other = "f".repeat(40);
const child = path.join(scratch, "child.mjs");
fs.writeFileSync(child, `import fs from "node:fs"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} fs.writeFileSync(process.argv[2], p); process.exit(1);`);
const prompt = path.join(scratch, "prompt.txt");
fs.writeFileSync(prompt, "test fixture");

const launch = async (name, pull) => {
  const seen = path.join(scratch, `${name}.prompt`);
  const journal = path.join(scratch, `${name}.jsonl`);
  const plan = { worktree: repo, pr: 531, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", completedReviewRound: 0, maxSteps: 1, first: "review", journal, steps: { review: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [child, seen, "--model", "reviewer-test"], prompt, next: [null] } } };
  const planFile = path.join(scratch, `${name}.json`);
  fs.writeFileSync(planFile, JSON.stringify(plan));
  const reads = [];
  let error;
  const answers = Array.isArray(pull) ? pull : [pull];
  const slotRoot = path.join(scratch, `${name}-slots`);
  const reserved = () => reviewerSlotStatus(slotRoot).some((slot) => slot.reservation);
  const slotHeld = [];
  try { await handoff.runHandoff(planFile, { repos, jobRoot: scratch, slotRoot, readPull: (pr, dir) => { reads.push([pr, dir]); slotHeld.push(reserved()); return answers[Math.min(reads.length, answers.length) - 1]; } }); } catch (caught) { error = caught; }
  return { error, reads, slotHeld, slotLeft: reserved(), launched: fs.existsSync(seen), journal: fs.existsSync(journal), lock: fs.existsSync(git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock")) };
};

try {
  {
    const draft = await launch("draft", { state: "OPEN", isDraft: true, headRefOid: head });
    assert.match(draft.error?.message ?? "", new RegExp(`Pull request #531 is a draft at ${head}; mark it ready on the head the reviewer freezes with gh pr ready`));
    assert.deepEqual([draft.launched, draft.journal, draft.lock], [false, false, false], "a draft is refused before the journal, the lock and any reviewer");
    assert.equal(draft.reads.length, 1);
    assert.equal(draft.reads[0][0], 531);
    console.log("ok: the launcher refuses to launch a reviewer on a draft pull request");
  }
  {
    const moved = await launch("moved", { state: "OPEN", isDraft: false, headRefOid: other });
    assert.match(moved.error?.message ?? "", new RegExp(`Pull request #531's pushed head is ${other}, not the worktree's head ${head}; push the head the reviewer freezes`));
    assert.deepEqual([moved.launched, moved.journal, moved.lock], [false, false, false]);
    const unpushed = await launch("unpushed-draft", { state: "OPEN", isDraft: true, headRefOid: other });
    assert.match(unpushed.error?.message ?? "", /pushed head is f{40}, not the worktree's head/, "a draft whose pushed head differs is refused for its head first");
    console.log("ok: the launcher refuses to launch a reviewer on a head that is not the pull request's pushed head");
  }
  {
    const closed = await launch("closed", { state: "MERGED", isDraft: false, headRefOid: head });
    assert.match(closed.error?.message ?? "", /Pull request #531 is MERGED; a reviewer launches only on an open pull request/);
    assert.throws(() => handoff.checkPullForReview(undefined, head, 531), /is unreadable/);
    assert.throws(() => handoff.checkPullForReview({ state: "OPEN", headRefOid: head }, head, 531), /is a draft/, "a pull request whose draft state is not read as false is treated as a draft");
    assert.doesNotThrow(() => handoff.checkPullForReview({ state: "OPEN", isDraft: false, headRefOid: head }, head, 531));
    const unread = [];
    assert.doesNotThrow(() => handoff.pullForReview({ coordinatorPosts: true, readPull: () => { throw new Error("gh: To get started with GitHub CLI, please run: gh auth login\nmore"); }, pr: 531, cwd: repo, head, unread: (reason) => unread.push(reason) }), "a coordinator-posted launch whose coordinator cannot read GitHub goes ahead on the writer's own read-back");
    assert.deepEqual(unread, ["gh: To get started with GitHub CLI, please run: gh auth login"], "and records why the pull request went unread");
    assert.throws(() => handoff.pullForReview({ coordinatorPosts: true, readPull: () => ({ state: "OPEN", isDraft: true, headRefOid: head }), pr: 531, cwd: repo, head }), /is a draft/, "a coordinator-posted launch whose coordinator can read GitHub is refused on a draft like any other");
    assert.throws(() => handoff.pullForReview({ coordinatorPosts: false, readPull: () => { throw new Error("HTTP 502"); }, pr: 531, cwd: repo, head }), /HTTP 502/, "any other launch refuses a pull request it cannot read");
    console.log("ok: a closed or unreadable pull request is refused, and only an open, ready pull request at the worktree's head passes");
  }
  {
    const readyState = { state: "OPEN", isDraft: false, headRefOid: head };
    const drafted = await launch("drafted-before-launch", [readyState, { ...readyState, isDraft: true }]);
    assert.match(drafted.error?.message ?? "", new RegExp(`Pull request #531 is a draft at ${head}`), "the read right before the reviewer launches is checked, not only the one before the lock");
    assert.equal(drafted.reads.length, 2);
    assert.equal(drafted.launched, false, "a pull request returned to draft after the lock was taken launches no reviewer");
    const pushedMeanwhile = await launch("pushed-before-launch", [readyState, { ...readyState, headRefOid: other }]);
    assert.match(pushedMeanwhile.error?.message ?? "", /pushed head is f{40}, not the worktree's head/);
    assert.equal(pushedMeanwhile.launched, false);
    const draftedAtSpawn = await launch("drafted-at-spawn", [readyState, readyState, { ...readyState, isDraft: true }]);
    assert.match(draftedAtSpawn.error?.message ?? "", new RegExp(`Pull request #531 is a draft at ${head}`));
    assert.deepEqual(draftedAtSpawn.slotHeld, [false, false, true], "the last read happens after the route probe and with the reviewer's slot already held, right before the spawn");
    assert.equal(draftedAtSpawn.launched, false, "a pull request returned to draft while the launcher probed the route or waited for a slot launches no reviewer");
    assert.equal(draftedAtSpawn.slotLeft, false, "a refusal at the spawn releases the reviewer's slot");
    const journalFile = path.join(scratch, "drafted-at-spawn.jsonl");
    const rows = handoff.readJournalRows(journalFile);
    const notStarted = rows.find((row) => row.event === "not-started");
    assert.deepEqual([notStarted?.slotReleased, notStarted?.executionDrained, /is a draft/.test(notStarted?.reason ?? "")], [true, null, true], "a launch refused before its reviewer started records that, with its slot released");
    const state = roundState([{ file: journalFile, rows, plan: JSON.parse(fs.readFileSync(path.join(scratch, "drafted-at-spawn.json"), "utf8")) }]);
    assert.deepEqual(state.blockers.filter((b) => /may still run|reserved a slot|has no exited row|shutdown is not confirmed/.test(b)), [], "checkpoint accounting reads a launch refused before its reviewer started as settled, never as a reviewer that may still run");
    const coordinatorRow = rows.find((row) => row.event === "coordinator");
    const lockFile = git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: coordinatorRow.processIdentity.pid, processIdentity: coordinatorRow.processIdentity, host: os.hostname(), startedAt: coordinatorRow.time, journal: journalFile }));
    let recovered;
    assert.doesNotThrow(() => { recovered = handoff.recoverHandoffLock(repo, { identifyProcess: () => null, host: os.hostname() }); }, "recover-lock accepts a journal whose launch was refused before its reviewer started");
    assert.equal(fs.existsSync(lockFile), false, `a lock left by a coordinator that died after a launch refused before its reviewer started is recovered: ${JSON.stringify(recovered)}`);
    const undrainedFile = path.join(scratch, "drafted-at-spawn-undrained.jsonl");
    const refusedAt = rows.findIndex((row) => row.event === "not-started");
    const undrainedRows = [...rows.slice(0, refusedAt), { time: rows[refusedAt].time, event: "execution-service", index: rows[refusedAt].index, head, directory: path.join(scratch, "execution-undrained"), operations: [] }, { ...rows[refusedAt], executionDrained: false }, ...rows.slice(refusedAt + 1)];
    fs.writeFileSync(undrainedFile, undrainedRows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: coordinatorRow.processIdentity.pid, processIdentity: coordinatorRow.processIdentity, host: os.hostname(), startedAt: coordinatorRow.time, journal: undrainedFile }));
    assert.throws(() => handoff.recoverHandoffLock(repo, { identifyProcess: () => null, host: os.hostname() }), /whose shutdown failed or was not recorded, so its commands may still run; once they have exited, record that with node \.agents\/scripts\/agent-handoff\.mjs confirm-drained/, "recover-lock directs a refused launch whose service did not drain to confirm-drained, as the checkpoint does");
    assert.equal(fs.existsSync(lockFile), true, "the refusal keeps the lock");
    fs.rmSync(lockFile);
    const movedHere = [];
    const moved = await launch("moved-at-spawn", [readyState, readyState, (() => { const answer = readyState; return answer; })()].map((answer, i) => (i === 2 ? new Proxy(answer, { get: (target, key) => { if (!movedHere.length) { movedHere.push(true); git("commit", "-q", "--allow-empty", "-m", "moved during the last read"); } return target[key]; } }) : answer)));
    assert.match(moved.error?.message ?? "", new RegExp(`The worktree moved to [0-9a-f]{40} after this step froze ${head}; no reviewer starts on a head other than the one it was given`), "a checkout that moves during the last pull read starts no reviewer, even while GitHub still reports the frozen head");
    assert.equal(moved.launched, false);
    git("reset", "-q", "--hard", head);
    console.log("ok: a pull request that turns draft or moves between any earlier read and the spawn launches no reviewer and keeps no slot");
  }
  {
    const ready = await launch("ready", { state: "OPEN", isDraft: false, headRefOid: head });
    assert.equal(ready.launched, true, "a ready pull request at the worktree's head launches its reviewer");
    assert.equal(ready.journal, true);
    assert.deepEqual(ready.slotHeld, [false, false, true], "the state is read before the lock, before the route probe and again with the slot held, right before the spawn");
    assert.ok(ready.reads.every(([pr, dir]) => pr === 531 && fs.realpathSync.native(dir) === fs.realpathSync.native(repo)), "the read names the plan's pull request and runs in its worktree");
    console.log("ok: a ready pull request at the worktree's head launches, after the state is read before the lock and again at launch");
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
