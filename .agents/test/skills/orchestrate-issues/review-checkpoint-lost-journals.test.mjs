import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as cp from "../../../skills/orchestrate-issues/checkpoint.mjs";
import * as rc from "../../../skills/orchestrate-issues/review-checkpoint.mjs";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "review-checkpoint-lost-")));
console.log(`scratch: ${tmp}`);
const LOST = "lost-host", HERE = os.hostname();
const sha = (c) => c.repeat(40);
const at = (n) => new Date(Date.UTC(2026, 11, 17, 6, n)).toISOString();
const MISSING = "the PR posts the state of rounds 1, 2, but no journal here records their reviews; read those journals where they ran";

try {
  const checkout = path.join(tmp, "checkout");
  fs.mkdirSync(checkout);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: checkout, windowsHide: true });
  const recordFile = path.join(tmp, "run.json");
  run.initRecord({ record: recordFile, checkout, repository: "acme/widgets", issue: 40, coordinator: "local_coord", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "medium", invocation: "Use orchestrate-issues for #40." }, { freeBytes: 100 * 2 ** 30 });
  const writer = (host, since, session) => ({ route: "claude-cli", model: "claude-opus-5-5", effort: "high", worktree: path.join(tmp, "wt-42"), branch: "feat/42-thing", handle: { kind: "process", pid: 1, host }, verified: true, since, sessionId: session });
  run.updateRecord(recordFile, { expectRevision: 1, coordinator: "local_coord" }, (r) => {
    r.previousCoordinators.push({ session: "local_old", host: LOST, since: at(0), ended: "gone" }, { session: "local_older", host: "away-host", since: at(0), ended: "handed over" });
    r.tickets[42] = { owner: writer(HERE, at(40), "writer-here"), pending: null, history: [{ owner: writer(LOST, at(0), "writer-lost"), released: "its host is gone", time: at(30) }], results: [] };
  });
  const record = () => run.readRecord(recordFile);
  const change = (fn) => run.updateRecord(recordFile, { expectRevision: record().revision, coordinator: "local_coord" }, fn).output;

  let id = 1000;
  const thread = [];
  const post = (minute, body) => { const c = { id: id++, created_at: at(minute), updated_at: at(minute), body }; thread.push(c); return c; };
  const roundState = (round, minute) => post(minute, `Review round state: acme/widgets#500, round ${round}.\n\n- Planned reviewers: undirected.`);
  const report = (round, minute, head) => post(minute, `### Adversarial review - undirected\n\nRound ${round} - reviewed head \`${head}\`.\n\nNo findings.`);
  const adjudicate = (r, round, minute, head) => post(minute, `Adjudication of review comment ${r.id} (round ${round}, undirected) at reviewed head ${head}.\n\nNo findings.`);

  const r1State = roundState(1, 2), r1 = report(1, 5, sha("1")); adjudicate(r1, 1, 6, sha("1"));
  const r2State = roundState(2, 10), r2 = report(2, 15, sha("2")); adjudicate(r2, 2, 16, sha("2"));
  const r3State = roundState(3, 42), r3 = report(3, 45, sha("3")); adjudicate(r3, 3, 46, sha("3"));

  const journal = (round, start, head, comment) => ({
    file: `round-${round}.jsonl`,
    plan: { journal: `round-${round}.jsonl`, steps: { undirected: { role: "review", round, reviewers: ["undirected"], reviewerId: "undirected" } } },
    rows: [
      { time: at(start), event: "coordinator", pid: 1 },
      { time: at(start), event: "launching", index: 0, step: "undirected", role: "review", round, reviewerId: "undirected", attempt: 1, plannedReviewers: ["undirected"] },
      { time: at(start), event: "running", index: 0, step: "undirected", pid: 2, head },
      { time: at(start + 2), event: "exited", index: 0, step: "undirected", code: 0, signal: null },
      { time: at(start + 3), event: "completed", index: 0, step: "undirected", reviewerId: "undirected", attempt: 1, head, commentIds: [comment], completedRound: round, reviewedHead: head, plannedRoundReviewers: ["undirected"], pendingReviewers: [], completedRoundReviewers: { undirected: 1 }, completedRoundReviews: 1 },
      { time: at(start + 3), event: "finished" },
    ],
  });
  const round3Only = [journal(3, 43, sha("3"), r3.id)];
  const pull = { state: "OPEN", head: sha("3"), branch: "feat/42-thing", checks: [] };
  const git = { range: () => ({ from: sha("3"), to: sha("3"), base: sha("0"), ancestor: true, commits: [], diff: "", diffSha256: "0".repeat(64) }) };
  const evidence = (journals, comments = thread, rec = record()) => rc.checkpointEvidence({ pr: 500, ticket: 42, state: rc.roundState(journals), pull, comments, git, trusted: rc.trustedCoordinators(rec, 42), record: rec, ci: false });

  const before = evidence(round3Only);
  assert.ok(before.blockers.includes(MISSING), `without a declaration the lost rounds block as before: ${before.blockers.join("; ")}`);
  assert.equal(before.due, false);
  assert.equal("threadRounds" in before, false);
  console.log("PASS: rounds on the thread without a journal block the checkpoint while no host is declared lost");

  for (const [what, options, message] of [
    ["no evidence", { host: LOST, evidence: " " }, /--evidence/],
    ["no host", { host: "", evidence: "gone" }, /--host/],
    ["this coordinator's own machine", { host: HERE, evidence: "gone" }, /this coordinator's own machine/],
    ["a machine the run never used", { host: "stranger", evidence: "gone" }, /no writer or coordinator of this run ran on stranger/],
  ]) assert.throws(() => change((r) => rc.declareLostJournals(r, options)), message, `a declaration with ${what} is refused`);
  assert.equal(record().lostHosts, undefined, "a refused declaration records nothing");
  console.log("PASS: a declaration without evidence, for this machine or for a machine the run never used is refused");

  change((r) => rc.declareLostJournals(r, { host: "away-host", evidence: "the maintainer says it is only offline" }));
  const otherHost = evidence(round3Only);
  assert.ok(otherHost.blockers.some((b) => b.startsWith(MISSING) && /round 1 ran on lost-host, which is not declared lost/.test(b)), `a declaration for another host leaves the rounds blocked: ${otherHost.blockers.join("; ")}`);
  console.log("PASS: a round whose host is not declared lost still blocks after another host's declaration");

  const cli = rc.main(["journals-lost", "--record", recordFile, "--host", LOST, "--evidence", "The maintainer confirmed in chat on 2026-12-17 that the machine is permanently gone.", "--expect-revision", String(record().revision), "--coordinator", "local_coord"]);
  assert.deepEqual([cli.revision, cli.host], [record().revision, LOST], "the command records the declaration under the record's revision check");
  assert.throws(() => change((r) => rc.declareLostJournals(r, { host: LOST, evidence: "again" })), /already declared lost/);
  const declared = record().lostHosts.find((h) => h.host === LOST);
  assert.deepEqual([declared.coordinator, declared.evidence], ["local_coord", "The maintainer confirmed in chat on 2026-12-17 that the machine is permanently gone."]);
  assert.ok(record().log.some((l) => l.event === "journals-lost" && l.host === LOST));
  console.log("PASS: the declaration is recorded in the run record with its host, evidence and coordinator");

  const after = evidence(round3Only);
  assert.deepEqual(after.blockers, [], after.blockers.join("; "));
  assert.deepEqual(after.audit, [], after.audit.join("; "));
  assert.equal(after.due, true, "the checkpoint becomes due once its other conditions hold");
  assert.deepEqual([after.completedRound, after.reviewedHead], [3, sha("3")], "the journals still decide the latest round");
  assert.deepEqual(after.threadRounds, [
    { round: 1, host: LOST, roundState: r1State.id, reports: [{ comment: r1.id, reviewedHead: sha("1") }] },
    { round: 2, host: LOST, roundState: r2State.id, reports: [{ comment: r2.id, reviewedHead: sha("2") }] },
  ]);
  assert.deepEqual(after.reports.map((r) => [r.round, r.comment, Boolean(r.adjudication)]), [[3, r3.id, true], [1, r1.id, true], [2, r2.id, true]], "the lost rounds' reports and adjudications count from the thread");
  console.log("PASS: after the declaration the lost host's rounds count from their thread reports, adjudications and round-state comments");

  const noJournals = evidence([], thread.filter((c) => Date.parse(c.created_at) < Date.parse(at(30))));
  assert.deepEqual([noJournals.completedRound, noJournals.startedRound, noJournals.reviewedHead], [2, 2, sha("2")], "with every journal lost, the thread's latest counted round is the last complete one");
  assert.ok(noJournals.blockers.includes("round 2 is the last complete round; the first formal checkpoint follows round 3's verified fixes, and before it only an acceptance of verified final corrections may be decided"), noJournals.blockers.join("; "));
  const restarted = evidence([journal(1, 50, sha("3"), r3.id)], thread.filter((c) => c.id !== r3State.id));
  assert.ok(restarted.audit.some((v) => /launched a round 1 reviewer at .* after round 2 completed; a restarted count is not a new round/.test(v)), `a journal round below a thread-counted round is a restarted count: ${restarted.audit.join("; ")}`);
  console.log("PASS: thread-counted rounds set the completed round when no journal is later, and a restarted count after them is refused");

  const lone = (round, minute, extra = (s, r) => [adjudicateText(r, round, s)]) => {
    const s = { id: 5000 + round * 10, created_at: at(minute), updated_at: at(minute), body: `Review round state: acme/widgets#500, round ${round}.` };
    const r = { id: s.id + 1, created_at: at(minute + 1), updated_at: at(minute + 1), body: `### Adversarial review - undirected\n\nRound ${round}.` };
    return [s, r, ...extra(s, r)];
  };
  const adjudicateText = (r, round, s, ids = [r.id], minute = 3) => ({ id: s.id + minute, created_at: at(Date.parse(s.created_at) / 60000 - Date.parse(at(0)) / 60000 + minute), updated_at: at(0), body: `Adjudication of review comments ${ids.join(" and ")} (round ${round}) at reviewed head ${sha("a")}, after round-state comment ${s.id}.` });
  const ceiling = evidence([], lone(11, 4));
  assert.ok(ceiling.audit.includes("round 11 exceeds the 10-round ceiling"), `a thread-counted round past the ceiling is refused: ${ceiling.audit.join("; ")}`);
  assert.equal(ceiling.due, false);
  const unextended = evidence([], lone(4, 4));
  assert.ok(unextended.audit.some((v) => v.startsWith(`round 4 launched at ${at(4)} with no published extension`)), `a thread-counted round after the third needs its extension: ${unextended.audit.join("; ")}`);
  const untenured = evidence([], lone(1, 33));
  assert.ok(untenured.blockers.some((b) => b.endsWith(`round 1's round-state comment 5010 falls in no single writer's tenure in the run record, so the machine that ran it is unknown`)), untenured.blockers.join("; "));
  const second = { id: 5013, created_at: at(6), updated_at: at(6), body: "### Adversarial review - ax\n\nRound 1." };
  const both = evidence([], [...lone(1, 4, (s, r) => [second, adjudicateText(r, 1, s, [r.id, second.id], 5)])]);
  assert.deepEqual(both.threadRounds?.[0].reports.map((r) => r.comment), [5011, 5013], `one adjudication naming two reports counts both, and never the round-state comment it names: ${JSON.stringify(both.threadRounds)}`);
  console.log("PASS: thread-counted rounds meet the ten-round ceiling and the extension audit, an untenured round stays blocked, and one adjudication may name several reports");

  const unadjudicated = thread.filter((c) => !c.body.startsWith(`Adjudication of review comment ${r2.id}`));
  const stillOpen = evidence(round3Only, unadjudicated);
  assert.ok(stillOpen.blockers.includes(`the PR posts the state of round 2, but no journal here records its reviews; read those journals where they ran; round 2 ran on ${LOST}, declared lost, but no adjudication on the thread names its report, round and reviewed head`), `a lost round with no adjudicated report is not counted: ${stillOpen.blockers.join("; ")}`);
  assert.deepEqual(stillOpen.threadRounds.map((t) => t.round), [1]);
  console.log("PASS: a lost round whose report has no adjudication on the thread still blocks");

  const lateRound = roundState(4, 41);
  const laterHere = evidence(round3Only, [...thread, lateRound]);
  assert.ok(laterHere.blockers.some((b) => /posts the state of round 4, but no journal here records its reviews; read those journals where they ran; round 4 ran on /.test(b)), `a round this machine's writer ran without a journal still blocks: ${laterHere.blockers.join("; ")}`);
  thread.splice(thread.indexOf(lateRound), 1);
  console.log("PASS: a journal-less round attributed to a host that is not lost still blocks");

  const assessment = { mechanisms: "none", regressions: "none", repairOptions: "none", residualRisk: "low", coverage: "full", nextRoundValue: "little", rationale: "Every round is reviewed.", next: "Finish through readiness.", agreedBehavior: "preserved", architecture: "unchanged", findings: after.reports.map((r) => ({ comment: r.comment, disposition: "none" })) };
  const decided = change((r) => rc.decide(r, { ticket: 42, kind: "finish", assessment, evidence: after }));
  assert.match(decided.body, new RegExp(`- Counted from the review thread: round 1 \\(ran on ${LOST}, declared lost; round-state comment ${r1State.id}, report ${r1.id}\\); round 2 \\(ran on ${LOST}, declared lost; round-state comment ${r2State.id}, report ${r2.id}\\)\\.`), decided.body);
  const stored = record().tickets[42].checkpoints.at(-1);
  assert.deepEqual(stored.threadRounds, after.threadRounds, "the decision records the rounds counted from the thread");
  change((r) => rc.abandon(r, { ticket: 42, id: decided.id, evidence: "test" }));
  console.log("PASS: the checkpoint decision names the rounds counted from the review thread");

  const snapshot = { repository: "acme/widgets", issue: { number: 40 }, observedAt: at(50), tickets: [{ number: 42, state: "open", container: false, blockers: [], prs: [{ number: 500, state: "OPEN", branch: "feat/42-thing" }], worktrees: [] }] };
  const facts = (journals) => ({ pull: { ...pull, isDraft: false, approved: true, base: "main", closes: [42], mergeable: "MERGEABLE", mergeState: "CLEAN" }, state: rc.roundState(journals), comments: thread, originMain: sha("0"), chain: [sha("3")], protection: { required: [], source: "test", mergeQueue: false }, ciMain: sha("0"), containsMain: true, mainRuns: [], filed: {} });
  const gate = (rec, journals = round3Only) => ig.admission(rec, { ticket: 42, pr: 500, snapshot, facts: facts(journals), git });
  const withoutDeclaration = structuredClone(record());
  delete withoutDeclaration.lostHosts;
  const refused = gate(withoutDeclaration);
  assert.ok(refused.blockers.includes(MISSING), `the merge gate refuses the lost rounds without a declaration: ${refused.blockers.join("; ")}`);
  assert.equal("threadRounds" in refused, false);
  const admitted = gate(record());
  assert.ok(!admitted.blockers.some((b) => b.includes("no journal here records")), `the merge gate accepts the declared host's rounds: ${admitted.blockers.join("; ")}`);
  assert.deepEqual(admitted.threadRounds, after.threadRounds, "the gate's outcome names the rounds counted from the thread");
  assert.deepEqual(ig.gateSummary(admitted).threadRounds, after.threadRounds, "and so does the outcome the merge records");
  assert.equal("threadRounds" in ig.gateSummary(refused), false);
  console.log("PASS: the merge gate accepts the declared host's rounds the same way and names them");

  const allPresent = [journal(1, 3, sha("1"), r1.id), journal(2, 11, sha("2"), r2.id), ...round3Only];
  const presentBefore = JSON.stringify({ ...evidence(allPresent, thread, withoutDeclaration), range: null });
  const presentAfter = JSON.stringify({ ...evidence(allPresent), range: null });
  assert.equal(presentAfter, presentBefore, "a declaration changes nothing for a run whose journals are all present");
  assert.equal("threadRounds" in JSON.parse(presentAfter), false);
  assert.equal(JSON.stringify(gate(record(), allPresent)), JSON.stringify(gate(withoutDeclaration, allPresent)), "nor its gate outcome");
  console.log("PASS: a run whose journals are all present produces the same evidence and gate outcome");

  const checkpoint = cp.buildCheckpoint(record(), { seq: 1, previous: null, kind: "auto", transition: "test", host: HERE });
  assert.deepEqual(checkpoint.lostHosts, record().lostHosts, "a checkpoint carries the declarations");
  const carried = run.carriedRun(checkpoint, { file: recordFile, record: { issue: 40, coordinator: { session: "local_next", harness: "claude" } }, defaults: run.readWriterDefaults() });
  assert.deepEqual(carried.lostHosts, record().lostHosts, "a takeover carries them into its new record");
  const plain = structuredClone(record());
  delete plain.lostHosts;
  assert.equal("lostHosts" in cp.buildCheckpoint(plain, { seq: 1, previous: null, kind: "auto", transition: "test", host: HERE }), false, "a run with no declaration publishes no field for it");
  assert.ok(cp.renderSummary({ checkpoint, commit: sha("c") }, "acme/widgets").includes(`Lost hosts: away-host (declared by local_coord at ${record().lostHosts[0].time}: the maintainer says it is only offline); ${LOST} (declared by local_coord at ${declared.time}: ${declared.evidence}); their rounds count from the review thread.`), "the status summary names the declared hosts");
  assert.ok(cp.takeoverBrief(checkpoint).includes(`${LOST} (by local_coord at ${declared.time}: ${declared.evidence})`), "the takeover brief names the declared host");
  console.log("PASS: checkpoints and takeovers carry the declarations");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
