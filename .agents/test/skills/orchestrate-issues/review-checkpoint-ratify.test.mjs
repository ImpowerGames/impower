import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as rc from "../../../skills/orchestrate-issues/review-checkpoint.mjs";
import { extensionAdmission } from "../../../scripts/checkpoint-blocks.mjs";

const invocation = "Use orchestrate-issues for #40.";
const head = "a".repeat(40);
const at = (minute) => new Date(Date.UTC(2026, 11, 8, 0, minute)).toISOString();
const assessment = { findings: [], mechanisms: "m", regressions: "r", repairOptions: "o", residualRisk: "k", coverage: "c", nextRoundValue: "v", agreedBehavior: "preserved", architecture: "unchanged", rationale: "x", next: "n" };
const base = { version: 1, issue: 40, ticket: 42, pr: 500, coordinator: "local_coord", head, reviewedHead: head, range: null, reports: [], checks: [], due: true, blockers: [], audit: [], limitBefore: 3, assessment };
const decision = (id, kind, round, minute, more = {}) => ({ ...base, id, kind, round, time: at(minute), ...more });
const published = [
  decision("ext00003", "extend", 3, 10, { limit: 4, limitReason: "one round", authority: invocation }),
  decision("ext00004", "extend", 4, 20, { limit: 5, limitReason: "one round", authority: invocation }),
  decision("f116f33d", "repair", 5, 30, { assessment: { ...assessment, scope: "s", verificationChange: "v" } }),
  decision("17eb988b", "maintainer", 6, 50, { maintainerRequest: { number: 9272, url: "https://github.com/acme/widgets/issues/9272", title: "q", kind: "decision" }, assessment: { ...assessment, question: "Does round 6 stand?" } }),
  decision("mnt00007", "maintainer", 7, 70, { maintainerRequest: { number: 9282, url: "https://github.com/acme/widgets/issues/9282", title: "q", kind: "decision" }, assessment: { ...assessment, question: "Merge the unreviewed correction?" } }),
];
const comment = (d, id) => ({ id, created_at: d.time, updated_at: d.time, issue_url: "https://api.github.com/repos/acme/widgets/issues/500", body: rc.renderDecision(d, { plannedReviewers: ["undirected"] }) });
const comments = published.map((d, i) => comment(d, 1000 + i));
const launch = (round, minute) => ({ round, time: at(minute), file: `round-${round}/journal.jsonl`, reviewerId: "undirected", head });
const state = {
  startedRound: 7, completedRound: 7,
  launches: [launch(4, 15), launch(5, 25), launch(6, 40), launch(7, 60)],
  completions: [], changedPlans: [],
  plans: [4, 5, 6, 7].map((round) => ({ file: `round-${round}/plan.json`, round, limit: round, authorization: invocation })),
};

const restored = rc.restore(comments, { trusted: ["local_coord"] });
const violations = rc.audit(state, restored);
assert.ok(violations.some((v) => /^round 6 launched .* the decision in force then was f116f33d \(repair after round 5\)/.test(v)), violations.join("\n"));
assert.ok(violations.some((v) => /^round 7 launched .* the decision in force then was 17eb988b \(maintainer after round 6\)/.test(v)), violations.join("\n"));
assert.ok(violations.some((v) => /round-6\/plan\.json sets reviewRoundLimit 6/.test(v)) && violations.some((v) => /round-7\/plan\.json sets reviewRoundLimit 7/.test(v)), violations.join("\n"));
assert.equal(violations.length, 4, violations.join("\n"));
assert.deepEqual([...new Set(rc.uncoveredRounds(state, restored).map((u) => u.round))], [6, 7], "the uncovered launches and their plans name rounds 6 and 7");

const evidenceOf = (roundState) => rc.checkpointEvidence({ pr: 500, state: { ...roundState, completedRound: 7, reviewedHead: head, plannedReviewers: ["undirected"], reports: [], blockers: [], roundsSeen: [1, 2, 3, 4, 5, 6, 7] }, pull: { state: "OPEN", head, branch: "fix/42-thing", checks: [] }, comments, git: { range: () => null }, trusted: ["local_coord"], ci: false });
assert.deepEqual(evidenceOf(state).ratifiable, { rounds: [6, 7], due: true, acceptanceDue: true }, "the evidence offers rounds 6 and 7 for ratification");
const lowPlan = { ...state, plans: [...state.plans, { file: "implement/plan.json", round: 0, limit: 6, authorization: "the writer's own words" }] };
const low = evidenceOf(lowPlan);
assert.deepEqual(low.ratifiable, { rounds: [6, 7], due: false, acceptanceDue: false }, "a plan with no review round past 3 is never offered for ratification, and its violation still holds the checkpoint");
assert.ok(low.audit.some((v) => /implement\/plan\.json sets reviewRoundLimit 6/.test(v)), low.audit.join("\n"));

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "review-checkpoint-ratify-")));
console.log(`scratch: ${tmp}`);
try {
  fs.mkdirSync(path.join(tmp, "checkout"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: path.join(tmp, "checkout"), windowsHide: true });
  const recordFile = path.join(tmp, "run.json");
  run.initRecord({ record: recordFile, checkout: path.join(tmp, "checkout"), repository: "acme/widgets", issue: 40, coordinator: "local_coord", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "high", invocation }, { freeBytes: 100 * 2 ** 30 });
  run.updateRecord(recordFile, { expectRevision: 1, coordinator: "local_coord" }, (r) => { r.tickets[42] = { owner: { route: "claude-desktop", model: "claude-opus-5-5", effort: "high", worktree: path.join(tmp, "wt-42"), branch: "fix/42-thing", handle: { kind: "session", id: "local_writer", host: os.hostname() }, verified: true }, pending: null, history: [], results: [] }; });
  const record = () => run.readRecord(recordFile);
  const evidence = {
    pr: 500, head, reviewedHead: head, completedRound: 7, limit: 5, range: null, plannedReviewers: ["undirected"], reports: [], checks: [{ name: "test-suite", result: "passed" }],
    blockers: [], audit: violations, due: false, acceptanceDue: false,
    ratifiable: { rounds: [6, 7], due: true, acceptanceDue: true },
    inForce: { id: "mnt00007", kind: "maintainer", maintainerRequest: { number: 9282 } },
  };
  const answer = (over = {}) => ({ number: 9282, url: "https://github.com/acme/widgets/issues/9282", title: "Merge the unreviewed correction? (#42)", kind: "decision", question: "Merge the unreviewed correction?", owner: "orchestrate-issues #40", tickets: [42], holding: 42, holds: false, state: "answered", answered: true, recorded: true, closed: { at: at(80), by: "maintainer", reason: "completed" }, words: [{ url: "https://github.com/acme/widgets/issues/9282#issuecomment-1", at: at(79), body: "Rounds 6 and 7 stand; finish the PR." }], ...over });

  assert.throws(() => rc.decide(structuredClone(record()), { ticket: 42, kind: "finish", assessment, evidence: { ...evidence, inForce: null } }), /No checkpoint is due on PR #500: round 6 launched/, "without a maintainer's answer the uncovered rounds still hold every decision but maintainer");
  assert.throws(() => rc.decide(structuredClone(record()), { ticket: 42, kind: "finish", assessment, evidence }), /waits on the maintainer's answer in request #9282/);
  assert.throws(() => rc.decide(structuredClone(record()), { ticket: 42, kind: "finish", assessment, evidence, maintainerRequest: answer({ state: "withdrawn" }) }), /No checkpoint is due on PR #500/, "a withdrawn request ratifies nothing");
  assert.throws(() => rc.decide(structuredClone(record()), { ticket: 42, kind: "finish", assessment, evidence: { ...evidence, ratifiable: { ...evidence.ratifiable, due: false } }, maintainerRequest: answer() }), /No checkpoint is due/, "ratification lifts only the uncovered rounds, never another unmet condition");

  const r = structuredClone(record());
  const out = rc.decide(r, { ticket: 42, kind: "finish", assessment, evidence, maintainerRequest: answer() });
  const held = r.tickets[42].checkpoints.at(-1);
  assert.deepEqual([held.ratifies, held.released.request, held.audit.length], [[6, 7], 9282, 4], "the decision ratifies rounds 6 and 7 under request #9282 and keeps the audit entries it answered");
  assert.match(out.body, /- Ratified: rounds 6, 7 launched without a published extension that covers them; maintainer request #9282's recorded answer/);

  const ratifying = rc.restore([...comments, { id: 2000, created_at: at(90), updated_at: at(90), body: out.body }], { trusted: ["local_coord"] });
  assert.deepEqual(ratifying.at(-1).ratifies, [6, 7], "the published block carries the ratification");
  assert.deepEqual(rc.audit(state, ratifying), [], "once a trusted decision ratifies them, rounds 6 and 7 no longer hold the checkpoint or the merge gate");
  const lateRound = { ...state, startedRound: 8, launches: [...state.launches, launch(8, 95)], plans: [...state.plans, { file: "round-8/plan.json", round: 8, limit: 8, authorization: invocation }] };
  assert.equal(rc.audit(lateRound, ratifying).length, 2, "a ratification never covers a later round");

  const forgedBody = (ratifies, released) => `<!-- orchestrate-issues-checkpoint\n${JSON.stringify({ ...base, id: "forge001", kind: "finish", round: 7, time: at(91), ratifies, released })}\n-->`;
  for (const [ratifies, released] of [[[6], undefined], [[], { request: 1 }], [[2], { request: 1 }], ["6", { request: 1 }]]) {
    const parsed = rc.restore([{ id: 3000, created_at: at(91), updated_at: at(91), body: forgedBody(ratifies, released) }], { trusted: ["local_coord"] });
    assert.ok(parsed[0].malformed, `ratifies ${JSON.stringify(ratifies)} with ${JSON.stringify(released)} is malformed`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const plan = (round, limit, authorization = invocation) => ({ reviewRoundLimit: limit, extendedReviewAuthorization: authorization, steps: { review: { role: "review", round } } });
assert.equal(extensionAdmission(plan(3, 3), comments), null, "rounds through 3 need no extension");
assert.equal(extensionAdmission(plan(6, 6), []), null, "a review thread with no checkpoint decision is a stand-alone review");
assert.throws(() => extensionAdmission(plan(6, 6), comments.slice(0, 3)), /Round 6 would launch .* the latest, f116f33d in comment 1002, is repair after round 5, not an extension/, "a repair after round 5 never admits round 6");
assert.throws(() => extensionAdmission(plan(7, 7), comments.slice(0, 4)), /the latest, 17eb988b in comment 1003, is maintainer after round 6/);
assert.throws(() => extensionAdmission(plan(6, 6), comments.slice(0, 2)), /extension, ext00004 in comment 1001, was decided after round 4, not round 5/);
const ext5 = comment(decision("ext00005", "extend", 5, 35, { limit: 6, limitReason: "one round", authority: invocation }), 1010);
assert.deepEqual(extensionAdmission(plan(6, 6), [...comments.slice(0, 3), ext5]), { decision: "ext00005", comment: 1010, round: 6, limit: 6 });
assert.throws(() => extensionAdmission(plan(6, 7), [...comments.slice(0, 3), ext5]), /reviewRoundLimit 7 and extendedReviewAuthorization are not extension ext00005's limit 6/);
assert.throws(() => extensionAdmission(plan(6, 6, "the writer's own words"), [...comments.slice(0, 3), ext5]), /are not extension ext00005's/);
assert.throws(() => extensionAdmission({ ...plan(6, 7), steps: { a: { role: "review", round: 6 }, b: { role: "review", round: 7 } } }, [...comments.slice(0, 3), ext5]), /names review rounds 6, 7; each round after 3 needs its own checkpoint/);
console.log("PASS: an uncovered round is refused at launch, and a maintainer's recorded answer ratifies one that already launched");
