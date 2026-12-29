import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as rc from "../../../skills/orchestrate-issues/review-checkpoint.mjs";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import { extensionAdmission } from "../../../scripts/checkpoint-blocks.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "review-checkpoint-"));
console.log(`scratch: ${tmp}`);

const sha = (ch) => ch.repeat(40);
const head1 = sha("a");
const head2 = sha("b");
const invocation = "Use orchestrate-issues for #40";

const checkout = path.join(tmp, "repo");
fs.mkdirSync(checkout, { recursive: true });
const recordFile = path.join(tmp, "run.json");
const baseRecord = {
  version: run.RECORD_VERSION,
  runId: "run-test-1",
  revision: 1,
  issue: 40,
  repository: "acme/widgets",
  checkout,
  coordinator: { session: "local_coord", harness: "codex", model: "gpt-6.2-sol", effort: "high", host: "host-a" },
  invocation: { text: invocation, merging: "coordinator" },
  tickets: {
    42: { owner: { handle: { kind: "thread", id: "writer-1" } }, pending: null, history: [], results: [] },
  },
  log: [],
};
fs.writeFileSync(recordFile, JSON.stringify(baseRecord, null, 2));

const pull = (head = head1, state = "OPEN") => ({
  state,
  isDraft: false,
  head,
  branch: "fix/42-thing",
  checks: [{ name: "test-suite", workflow: "Test Suite", state: "COMPLETED", result: "passed", event: "pull_request", pr: 500, head }],
});

const comments = [
  { id: 10, body: "Round state: PR #500 (rounds ran on another machine)", created_at: "2026-12-17T00:00:00Z" },
];

const ev = rc.checkpointEvidence({ pr: 500, pull: pull(), comments, trusted: ["local_coord"], record: baseRecord });
assert.deepEqual(ev.blockers, [], "no local journals and arbitrary round-state heading produce no blockers");
assert.equal(ev.head, head1);
assert.equal(ev.inForce, null);

const closedEv = rc.checkpointEvidence({ pr: 500, pull: pull(head1, "CLOSED"), comments, trusted: ["local_coord"], record: baseRecord });
assert.ok(closedEv.blockers.some((b) => /CLOSED/.test(b)), "closed PR is blocked");

const record = run.readRecord(recordFile);
assert.throws(() => rc.decide(record, { ticket: 42, kind: "bogus", reason: "x", evidence: ev }), /--kind must be one of/);
assert.throws(() => rc.decide(record, { ticket: 42, kind: "finish", reason: "", evidence: ev }), /--reason/);
assert.throws(() => rc.decide(record, { ticket: 42, kind: "extend", reason: "more", limit: 3, evidence: ev }), /4 through 10/, "extend refuses limit <= 3 because reviewRoundLimit <= 3 rejects extendedReviewAuthorization");
assert.throws(() => rc.decide(record, { ticket: 42, kind: "extend", reason: "more", limit: 11, evidence: ev }), /4 through 10/);
assert.throws(() => rc.decide(record, { ticket: 42, kind: "finish", reason: "done", evidence: closedEv }), /CLOSED/);

const selfWriter = structuredClone(record);
selfWriter.tickets[42].owner.handle.id = "local_coord";
assert.throws(() => rc.decide(selfWriter, { ticket: 42, kind: "finish", reason: "done", evidence: ev }), /wrote for #42/);

const ext = rc.decide(record, { ticket: 42, kind: "extend", reason: "One more round on the new fix.", limit: 5, evidence: ev });
assert.ok(ext.id && ext.body.includes("One more round on the new fix."));
assert.throws(() => rc.decide(record, { ticket: 42, kind: "finish", reason: "done", evidence: ev }), /not published/);

assert.throws(() => rc.published(record, { ticket: 42, id: ext.id, comment: 101, readBack: "wrong", head: head1 }), /differs/);
rc.published(record, { ticket: 42, id: ext.id, comment: 101, readBack: ext.body, head: head1 });

const threadComments = [...comments, { id: 101, body: ext.body, created_at: "2026-12-17T01:00:00Z" }];
const admitted = extensionAdmission(
  { reviewRoundLimit: 5, extendedReviewAuthorization: invocation, steps: { review: { role: "review", round: 4 } } },
  threadComments,
);
assert.equal(admitted.decision, ext.id, "writer's next round launches under published extend with arbitrary round-state comments and no local journals");

const restored = rc.restore(threadComments, { trusted: ["local_coord"], record, pr: 500 });
assert.equal(restored.length, 1);
assert.equal(restored[0].verified, true);
assert.equal(restored[0].kind, "extend");

const acc = rc.decide(record, { ticket: 42, kind: "accept-unreviewed", reason: "Small verified tail.", evidence: ev });
rc.published(record, { ticket: 42, id: acc.id, comment: 102, readBack: acc.body, head: head1 });
const accComments = [...threadComments, { id: 102, body: acc.body, created_at: "2026-12-17T02:00:00Z" }];
const accRestored = rc.restore(accComments, { trusted: ["local_coord"], record, pr: 500 });
assert.equal(rc.acceptanceApplies(accRestored, head1).applies, true, "published acceptance applies to its head");
assert.equal(rc.acceptanceApplies(accRestored, head2).applies, false, "acceptance does not apply to a newer head");

const fin = rc.decide(record, { ticket: 42, kind: "finish", reason: "Ready to merge.", evidence: ev });
rc.abandon(record, { ticket: 42, id: fin.id, evidence: "never posted" });
const fin2 = rc.decide(record, { ticket: 42, kind: "finish", reason: "Ready to merge.", evidence: ev });
rc.published(record, { ticket: 42, id: fin2.id, comment: 103, readBack: fin2.body, head: head1 });
const finComments = [...accComments, { id: 103, body: fin2.body, created_at: "2026-12-17T03:00:00Z" }];
const finRestored = rc.restore(finComments, { trusted: ["local_coord"], record, pr: 500 });
assert.equal(rc.acceptanceApplies(finRestored, head1).applies, false, "later decision replaces earlier acceptance");

rc.trustPredecessor(record, { ticket: 42, session: "prev_coord", source: "status comment 1" });
assert.ok(rc.trustedCoordinators(record, 42).includes("prev_coord"));

run.assertExtensionPublished(record, 42, "Continue with reviewRoundLimit 3");
assert.throws(() => run.assertExtensionPublished(record, 42, "Continue with reviewRoundLimit 5"), /not a published extension/, "finish replaced extend so reviewRoundLimit 5 is refused");
const ext6 = rc.decide(record, { ticket: 42, kind: "extend", reason: "Up to 6.", limit: 6, evidence: ev });
rc.published(record, { ticket: 42, id: ext6.id, comment: 104, readBack: ext6.body, head: head1 });
run.assertExtensionPublished(record, 42, "Continue with reviewRoundLimit 5");
run.assertExtensionPublished(record, 42, "Continue with reviewRoundLimit 6");
assert.throws(() => run.assertExtensionPublished(record, 42, "Continue with reviewRoundLimit 7"), /not a published extension/);

const edited = rc.restore([{ id: 104, body: ext6.body, created_at: "2026-12-17T04:00:00Z", updated_at: "2026-12-17T04:05:00Z" }], { trusted: ["local_coord"] });
assert.equal(edited[0].trusted, false, "edited comment is untrusted");
assert.match(edited[0].untrusted, /was edited/);

const rep = rc.decide(record, { ticket: 42, kind: "repair", reason: "Fix root cause first.", evidence: ev });
rc.published(record, { ticket: 42, id: rep.id, comment: 105, readBack: rep.body, head: head1 });
assert.equal(rc.checkpointEvidence({ pr: 500, pull: pull(), comments: [...finComments, { id: 104, body: ext6.body, created_at: "2026-12-17T04:00:00Z" }, { id: 105, body: rep.body, created_at: "2026-12-17T05:00:00Z" }], trusted: ["local_coord"], record }).inForce.kind, "repair");

const unrelatedHead = sha("c");
const mainRunsClient = {
  mainRuns: () => [
    { id: 1, headSha: unrelatedHead, status: "completed", conclusion: "failure", createdAt: "2026-12-17T02:00:00Z", url: "https://example.invalid/1" },
    { id: 2, headSha: head1, status: "in_progress", conclusion: "", createdAt: "2026-12-17T01:00:00Z", url: "https://example.invalid/2" },
  ],
  mainRunJobs: () => [{ name: "packages (sparkdown)", conclusion: "failure" }],
};
const runsFiltered = rc.mainRunsOf(mainRunsClient, (a, b) => a === b, head1);
assert.equal(runsFiltered.length, 1, "mainRunsOf filters out main commits not contained in pull.head");
assert.equal(runsFiltered[0].id, 2, "in_progress run is retained with lazy jobs getter");
assert.equal(Array.isArray(runsFiltered[0].jobs), true);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("PASS: coordinator decisions without journal/round-count gating, extend launch admission, acceptance, abandon, restore and trust");
