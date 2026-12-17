import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as rc from "../../../skills/orchestrate-issues/review-checkpoint.mjs";
import { extensionAdmission, statusMarker } from "../../../scripts/checkpoint-blocks.mjs";
import { threadCoordination } from "../../../scripts/agent-handoff.mjs";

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
const repo = "acme/tickets";
const status = (issue, rows) => ({ id: 7000 + issue, body: [statusMarker(issue), "## Orchestration status", "", "| Ticket | Action |", "| --- | --- |", ...rows.map((n) => `| #${n} | done |`)].join("\n") });
const parents = { 3546: 2896, 2896: 2731, 2731: null, 2925: 1739, 1739: 355, 355: null };
const threadComments = { 2731: [{ id: 1, body: "a plain comment" }, status(2731, [2896, 3546])], 2896: [], 1739: [], 355: [status(355, [1739])] };
const readIssue = (r, n) => { assert.equal(r, repo); return { parent_issue_url: parents[n] ? `https://api.github.com/repos/${repo}/issues/${parents[n]}` : null }; };
const listComments = (thread) => threadComments[thread.number] ?? [];
assert.deepEqual(threadCoordination({ repo, number: 3546 }, ".", { readIssue, listComments }), { ticket: 3546, issue: 2731, comment: 9731 }, "a ticket an ancestor's orchestrate-issues status comment lists is coordinated by that run");
assert.equal(threadCoordination({ repo, number: 2925 }, ".", { readIssue, listComments }), null, "a ticket no ancestor's status comment lists is stand-alone, even when its parent is listed");
assert.equal(threadCoordination({ repo, number: 3546 }, ".", { readIssue: () => ({ parent_issue_url: "https://api.github.com/repos/other/repo/issues/2731" }), listComments }), null, "a parent in another repository is not followed");
const coordination = () => ({ ticket: 3546, issue: 2731, comment: 9731 });
assert.throws(() => extensionAdmission(plan(4, 4, "The coordinator approved a fourth round in a message."), [], coordination), /Round 4 would launch for ticket #3546, which the orchestrate-issues run of issue #2731 coordinates \(its status comment 9731 lists the ticket\), and the review thread carries no checkpoint decision/, "a coordinated round past 3 with no checkpoint decision on the thread is refused");
assert.throws(() => extensionAdmission(plan(5, 5), [], coordination), /Round 5 would launch for ticket #3546/, "so is a fifth round");
assert.equal(extensionAdmission(plan(3, 3), [], () => { throw new Error("no lookup through round 3"); }), null, "rounds through 3 never look the coordination up");
assert.deepEqual(extensionAdmission(plan(4, 4), [comments[0]], () => { throw new Error("a published decision settles it"); }), { decision: "ext00003", comment: 1000, round: 4, limit: 4 }, "a published extend decision carrying the plan's limit and authority admits the coordinated round");
const asking = (checkpoints) => ({ coordinator: { session: "local_coord", host: "here" }, log: [], tickets: { 42: { owner: null, requests: [{ id: "q1", text: "May round 4 run?" }], checkpoints } } });
const extend3 = { ...published[0], state: "published", published: { comment: 1000 } };
const repair4 = { ...published[2], round: 4, state: "published", published: { comment: 1002 } };
assert.throws(() => run.answer(asking([]), { ticket: 42, request: "q1", text: "Yes, run round 4: set reviewRoundLimit 4 and extendedReviewAuthorization to this message." }), /sets reviewRoundLimit 4, and the latest decision for #42 is none, not a published extension to 4.*exists only as a published checkpoint decision: run review-checkpoint\.mjs decide --kind extend/, "an answer giving the writer a limit past 3 with no published extension is refused");
assert.throws(() => run.answer(asking([{ ...extend3, state: "intent" }]), { ticket: 42, request: "q1", text: "Set reviewRoundLimit 4." }), /the latest decision for #42 is ext00003, extend to 4, intent/, "an extension recorded but not yet published grants nothing");
assert.throws(() => run.answer(asking([extend3]), { ticket: 42, request: "q1", text: "Set reviewRoundLimit to 5." }), /sets reviewRoundLimit 5.*ext00003, extend to 4, published, not a published extension to 5/, "an extension to round 4 does not give limit 5");
assert.throws(() => run.answer(asking([extend3, repair4]), { ticket: 42, request: "q1", text: "Keep reviewRoundLimit 4 and launch again." }), /the latest decision for #42 is f116f33d, repair, published/, "a later repair withdraws the extension the limit came from");
assert.match(run.answer(asking([extend3]), { ticket: 42, request: "q1", text: `Decision ext00003 extends the review to round 4: set reviewRoundLimit 4 and extendedReviewAuthorization "${invocation}".` }).message, /reviewRoundLimit 4/, "the published extension's own text goes through");
for (const text of ["No, do not start round 4; wait for my acceptance decision.", "After round 3, 4 findings remain; fix them and report back.", "Round 3 - 5 tests failed; fix them before reporting.", "Finish round 3 and 10 remaining lint errors.", "Launch a further round only under its extension, with reviewRoundLimit and extendedReviewAuthorization exactly as that decision gives them."]) {
  assert.doesNotThrow(() => run.answer(asking([]), { ticket: 42, request: "q1", text }), `prose that sets no limit is not refused: ${text}`);
}
for (const [name, question, earlier] of [["plain", "May round 4 run?", []], ["writer's question repeated", "May #42 run round 4 with reviewRoundLimit 4?", []], ["earlier short answer", "May round 4 run?", [{ id: "q0", text: "Done?", answer: { state: "delivered", text: "No" } }]]]) {
  const relayed = asking([]);
  relayed.tickets[42].requests = [...earlier, { id: "q1", text: question, relayed: { maintainerRequest: { number: 9300 } } }];
  const denial = { number: 9300, url: "https://github.com/acme/widgets/issues/9300", title: "Round 4 for #42?", kind: "decision", question: "May #42 run round 4 with reviewRoundLimit 4?", owner: "orchestrate-issues #40", tickets: [42], holding: 42, holds: false, state: "answered", answered: true, recorded: true, closed: { at: at(80), by: "maintainer", reason: "completed" }, words: [{ url: "https://github.com/acme/widgets/issues/9300#issuecomment-1", at: at(79), body: "No; reviewRoundLimit 4 is not granted." }] };
  const { message } = run.answer(relayed, { ticket: 42, request: "q1", maintainerRequest: denial, text: "Finish round 3's corrections." });
  assert.match(message, /reviewRoundLimit 4 is not granted/, `${name}: a relayed answer is checked on the coordinator's own words, never on the maintainer's quoted question and answer`);
  assert.doesNotThrow(() => run.assertExtensionPublished(relayed, 42, `${message}\nResume your work.`), `${name}: a resume prompt delivering that recorded answer is not refused for the maintainer's quoted words`);
  assert.throws(() => run.assertExtensionPublished(relayed, 42, `${message}\nSet reviewRoundLimit 4 and launch.`), /sets reviewRoundLimit 4/, `${name}: words added to the recorded answer in the resume prompt are still checked`);
}
{
  const repaired = asking([extend3]);
  repaired.tickets[42].requests.push({ id: "q2", text: "Launch again?" });
  const { message } = run.answer(repaired, { ticket: 42, request: "q1", text: "Set reviewRoundLimit 4." });
  run.answered(repaired, { ticket: 42, request: "q1" });
  repaired.tickets[42].checkpoints.push(repair4);
  assert.throws(() => run.answer(repaired, { ticket: 42, request: "q2", text: "Set reviewRoundLimit 4." }), /the latest decision for #42 is f116f33d, repair, published/, "a coordinator's earlier answer does not exempt the same limit after a repair withdrew its extension");
  assert.throws(() => run.assertExtensionPublished(repaired, 42, message), /sets reviewRoundLimit 4/, "resending a coordinator's earlier answer after the repair is checked against the decision now in force");
}
assert.doesNotThrow(() => run.assertExtensionPublished({ ...asking([]), tickets: { 42: { requests: [{ id: "q1", text: "Set reviewRoundLimit 4 for me?" }], checkpoints: [] } } }, 42, `Answer to your request q1, which asked: "Set reviewRoundLimit 4 for me?" (delivery abc):\nNot yet.`), "a resume prompt quoting the writer's own question is not a grant");
assert.throws(() => run.assertExtensionPublished(asking([]), 42, "Resume, set reviewRoundLimit 5 and launch."), /sets reviewRoundLimit 5/, "a resume prompt setting a limit is refused like an answer");
console.log("PASS: an uncovered round is refused at launch, a coordinator's message never grants an unpublished extension, a coordinated round past 3 needs a published extension, and a maintainer's recorded answer ratifies one that already launched");
