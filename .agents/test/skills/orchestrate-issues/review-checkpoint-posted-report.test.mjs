import assert from "node:assert/strict";
import * as rc from "../../../skills/orchestrate-issues/review-checkpoint.mjs";

const head = "a".repeat(40);
const later = "b".repeat(40);
const token = (id) => `handoff-report-${id}`;
const at = (n) => `2026-12-08T10:${String(n).padStart(2, "0")}:00.000Z`;
const plan = (reviewerId) => ({ journal: `${reviewerId}.jsonl`, steps: { [reviewerId]: { role: "review", round: 1, reviewers: ["ax", "undirected"], reviewerId } } });
const launch = (reviewerId, start, reviewedHead = head) => [
  { time: at(start), event: "coordinator", pid: 1 },
  { time: at(start), event: "launching", index: 0, step: reviewerId, role: "review", round: 1, reviewerId, attempt: 1, plannedReviewers: ["ax", "undirected"], reportToken: token(reviewerId), reportNotBefore: at(start) },
  { time: at(start + 1), event: "running", index: 0, head: reviewedHead },
  { time: at(start + 3), event: "exited", index: 0, code: 0, signal: null },
];
const completedJournal = { file: "undirected.jsonl", plan: plan("undirected"), rows: [...launch("undirected", 0),
  { time: at(4), event: "completed", index: 0, reviewerId: "undirected", attempt: 1, head, commentIds: [101], completedRound: 1, reviewedHead: head, plannedRoundReviewers: ["ax", "undirected"], pendingReviewers: ["ax"], completedRoundReviewers: { undirected: 1 }, completedRoundReviews: 1 },
  { time: at(5), event: "finished" }] };
const blockedJournal = { file: "ax.jsonl", plan: plan("ax"), rows: [...launch("ax", 10),
  { time: at(14), event: "blocked", reason: "git rev-parse HEAD failed: .git/packed-refs: Permission denied" }] };

const report = (id, reviewerId, time, { reviewedHead = head, ending = token(reviewerId) } = {}) => ({ id, created_at: time, updated_at: time, body: `### Adversarial review - ${reviewerId}\n\nReviewed head ${reviewedHead}.\n\n${ending}` });
const adjudication = (id, of, time) => ({ id, created_at: time, updated_at: time, body: `### Adjudication of review ${of}\n\nNo findings.` });
const evidence = (journals, comments) => rc.checkpointEvidence({ pr: 500, state: rc.roundState(journals), pull: { state: "OPEN", head, branch: "fix/42-thing", checks: [] }, comments, git: { range: () => ({ ancestor: true, commits: [] }) }, trusted: [], firstRound: 1, ci: false });

const state = rc.roundState([completedJournal, blockedJournal]);
assert.deepEqual(state.blockers, [], "a reviewer whose journal has no completed row holds no round open");
assert.deepEqual(state.reports.map((r) => r.comment), [101], "the journals alone know only the completed reviewer's report");

const thread = [report(101, "undirected", at(3)), adjudication(102, 101, at(6)), report(201, "ax", at(12))];
const unadjudicated = evidence([completedJournal, blockedJournal], thread);
assert.deepEqual(unadjudicated.reports.map((r) => [r.comment, r.reviewerId]), [[101, "undirected"], [201, "ax"]], "the report the blocked reviewer posted on the thread counts");
assert.deepEqual(unadjudicated.blockers, ["report 201 (round 1, ax) has no adjudication comment naming it"], "the posted report needs its adjudication like any other");
const adjudicated = evidence([completedJournal, blockedJournal], [...thread, adjudication(202, 201, at(20))]);
assert.deepEqual(adjudicated.blockers, [], adjudicated.blockers.join("; "));
assert.deepEqual([adjudicated.completedRound, adjudicated.reviewedHead], [1, head]);
console.log("PASS: a reviewer that posted its report and exited without a completed row is judged by its posted report and adjudication");

const alone = evidence([blockedJournal], [report(201, "ax", at(12)), adjudication(202, 201, at(20))]);
assert.deepEqual([alone.completedRound, alone.reviewedHead, alone.blockers], [1, head, []], "a round whose only reviewer has no completed row is reviewed through its posted report");
const none = evidence([blockedJournal], []);
assert.equal(none.completedRound, 0);
assert.ok(none.blockers.some((b) => /no review round is complete here/.test(b)), "with no posted report the PR still has no review");
console.log("PASS: a round reviewed only through a posted report reaches the merge gate's review floor");

const strangers = [
  report(301, "ax", at(9)),
  report(302, "ax", at(12), { ending: token("undirected") }),
  report(303, "ax", at(12), { reviewedHead: later }),
];
assert.deepEqual(evidence([blockedJournal], strangers).reports, [], "a comment from before the launch, with another launch's token or naming another head is not this reviewer's report");
console.log("PASS: only a comment carrying the launch's report token and reviewed head, posted after the launch, counts as its report");

const variant = (edit) => ({ ...blockedJournal, rows: blockedJournal.rows.map((r) => ({ ...r })).flatMap(edit) });
const posted = [report(201, "ax", at(12)), adjudication(202, 201, at(20))];
const disqualified = {
  "a nonzero exit": variant((r) => (r.event === "exited" ? [{ ...r, code: 1 }] : [r])),
  "an exit by signal": variant((r) => (r.event === "exited" ? [{ ...r, signal: "SIGTERM" }] : [r])),
  "a reviewer its launcher stopped": variant((r) => (r.event === "exited" ? [{ ...r, stopped: true }] : [r])),
  "no exit on record": variant((r) => (r.event === "exited" ? [] : [r])),
  "a Gemini reviewer": variant((r) => (r.event === "launching" ? [{ ...r, agyAppDataDir: "C:/agy" }] : [r])),
  "a reviewer that changed the reviewed worktree": variant((r) => (r.event === "blocked" ? [{ ...r, reason: "Review changed the frozen head or worktree (1 changed paths; restore them before trusting any evidence)" }] : [r])),
  "a changed head at the exit check": variant((r) => (r.event === "exited" ? [r, { time: r.time, event: "review-state-checked", index: 0, headUnchanged: false, changedPaths: 0, installChanges: [] }] : [r])),
};
for (const [what, journal] of Object.entries(disqualified)) assert.deepEqual(evidence([journal], posted).reports, [], `${what} leaves a posted report to record-report or a relaunch`);
console.log("PASS: a launch whose exit or journal disqualifies its review counts no posted report without a completed row");

const verifiedRow = (r) => (r.event === "exited" ? [r, { time: r.time, event: "reviewer-result-verified", index: 0, step: "ax" }] : [r]);
const native = (nativeResult) => ({ ...plan("ax"), steps: { ax: { ...plan("ax").steps.ax, nativeResult } } });
const gemini = (rows) => rows.flatMap((r) => (r.event === "launching" ? [{ ...r, agyAppDataDir: "C:/agy" }] : [r]));
const verifiedRows = blockedJournal.rows.flatMap(verifiedRow);
const needsVerification = {
  "a Gemini reviewer": { ...blockedJournal, plan: native("agy-stream-json"), rows: gemini(blockedJournal.rows) },
  "a Codex reviewer": { ...blockedJournal, plan: native("codex-jsonl") },
  "a launch whose plan is missing": { ...blockedJournal, plan: null },
};
for (const [what, journal] of Object.entries(needsVerification)) {
  assert.deepEqual(evidence([journal], posted).reports, [], `${what} without a verified native result counts no posted report`);
  const verifiedJournal = { ...journal, rows: journal.plan?.steps.ax.nativeResult === "agy-stream-json" ? gemini(verifiedRows) : verifiedRows };
  assert.deepEqual(evidence([verifiedJournal], posted).reports.map((r) => r.comment), [201], `${what} whose native result was verified counts its posted report`);
}
const dirty = variant((r) => (r.event === "blocked" ? [{ ...r, reason: "Role left uncommitted work" }] : [r]));
assert.deepEqual(evidence([dirty], posted).reports, [], "a reviewer that left uncommitted work counts no posted report");
console.log("PASS: a posted report counts only after the launcher verified the reviewer's native result, and never after it left uncommitted work");

const round2 = { file: "ax-2.jsonl", plan: { ...plan("ax"), steps: { ax: { ...plan("ax").steps.ax, round: 2 } } }, rows: blockedJournal.rows.map((r) => (r.event === "launching" ? { ...r, round: 2 } : r)) };
const restarted = { file: "undirected-late.jsonl", plan: plan("undirected"), rows: completedJournal.rows.map((r) => ({ ...r, time: at(Number(r.time.slice(14, 16)) + 30) })) };
const restartedComments = [report(201, "ax", at(12)), adjudication(202, 201, at(14)), report(101, "undirected", at(33)), adjudication(102, 101, at(36))];
const restartedEvidence = evidence([round2, restarted], restartedComments);
assert.equal(restartedEvidence.completedRound, 2);
assert.ok(restartedEvidence.audit.some((b) => /launched a round 1 reviewer at .* after round 2 completed; a restarted count is not a new round/.test(b)), `a round 1 launch after a round reached only through a posted report is a restarted count: ${restartedEvidence.audit.join("; ")}`);
console.log("PASS: a round reached through a posted report counts in the round audit");

const countPlan = (name) => ({ journal: `${name}.jsonl`, steps: { [name]: { role: "review", round: 1, reviewers: 1 } } });
const countLaunch = (name, start, reviewedHead) => launch(name, start, reviewedHead).map((r) => (r.event === "launching" ? { ...r, step: name, reviewerId: undefined, attempt: undefined, plannedReviewers: undefined, reportToken: token(name) } : r));
const countFirst = { file: "count-a.jsonl", plan: countPlan("count-a"), rows: [...countLaunch("count-a", 10, head), { time: at(14), event: "blocked", reason: "git rev-parse HEAD failed" }] };
const countAgain = { file: "count-b.jsonl", plan: countPlan("count-b"), rows: countLaunch("count-b", 20, later) };
const countEvidence = evidence([countFirst, countAgain], [report(201, "count-a", at(12)), adjudication(202, 201, at(14))]);
assert.deepEqual(countEvidence.reports.map((r) => r.comment), [201], "the count-form reviewer's posted report counts");
assert.ok(countEvidence.audit.some((v) => v.includes(`launched a round 1 reviewer on ${later}`) && v.includes(`after round 1 completed on ${head}`)), `a count-form round completed through a posted report closes it to a launch on another head: ${countEvidence.audit.join("; ")}`);
console.log("PASS: a count-form round completed through a posted report is complete for the round audit");

const added = { file: "extra.jsonl", plan: { journal: "extra.jsonl", steps: { extra: { role: "review", round: 1, reviewers: ["ax", "undirected"], reviewerId: "extra" } } }, rows: launch("extra", 20).map((r) => (r.event === "launching" ? { ...r, step: "extra", reviewerId: "extra" } : r)) };
const addedEvidence = evidence([blockedJournal, added], posted);
assert.ok(addedEvidence.audit.some((v) => v.includes("launched reviewer extra in round 1, which planned ax, undirected; an added reviewer needs a new round")), `a reviewer added to a round reached through a posted report is refused: ${addedEvidence.audit.join("; ")}`);
console.log("PASS: a reviewer added to a round reached only through a posted report is refused by the round audit");
