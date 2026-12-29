import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "recorded-delivery-")));
console.log(`scratch: ${tmp}`);
process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = path.join(tmp, "request-index");
const GB = 2 ** 30;
const defaults = run.readWriterDefaults();
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const sha = (c) => c.repeat(40);

try {
  const checkout = path.join(tmp, "checkout");
  fs.mkdirSync(checkout);
  git(checkout, "init", "-q", "-b", "main");
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "base");
  const base = run.initRecord({ record: path.join(tmp, "run.json"), checkout, repository: "acme/widgets", issue: 100, coordinator: "local_00000000-0000-4000-8000-000000000001", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "medium", coordinatorMode: "bypassPermissions", slug: "recorded-delivery", invocation: "Use orchestrate-issues for #100." }, { defaults, freeBytes: 100 * GB, totalMemory: 7.9 * GB }).record;
  const ticket = (number, more = {}) => ({ number, title: `ticket ${number}`, state: "open", parent: 100, container: false, effort: "Medium", delivered: false, blockers: [], prs: [], worktrees: [], ...more });
  const closedAt = new Date(Date.now() + 60000).toISOString();
  const closed = (number, reason = "completed", more = {}) => ticket(number, { state: "closed", stateReason: reason, closedAt, ...more });
  const mainSha = sha("a");
  const snapshot = { repository: "acme/widgets", issue: { number: 100, state: "open", criteria: [{ index: 1, text: "The art is migrated." }], acceptanceSha256: "x" }, observedAt: "2026-11-21T00:00:00Z", originMain: mainSha, tickets: [
    closed(101),
    closed(102),
    closed(103, "duplicate"),
    ticket(104, { blockers: [{ number: 101, state: "closed", delivered: false }] }),
    ticket(105, { prs: [{ number: 2492, state: "MERGED", branch: "fix/105-x", mergeCommit: sha("b"), closes: [105], onMain: true }] }),
  ] };
  const request = (tickets, over = {}) => ({ number: 9001, url: "https://github.com/acme/widgets/issues/9001", title: "Delivered elsewhere?", kind: "decision", owner: "orchestrate-issues #100", tickets, holding: tickets[0], holds: true, state: "answered", answered: true, recorded: true, words: [{ url: "https://github.com/acme/widgets/issues/9001#issuecomment-1", at: "2026-11-21T00:00:00Z", body: "Yes, complete." }], ...over });
  const pull = { repository: "acme/screenplay", number: 7, state: "MERGED", mergeCommit: sha("c"), base: "main", defaultBranch: "main", onDefault: true, url: "https://github.com/acme/screenplay/pull/7" };
  const plan = (record) => run.planDispatch({ record, snapshot, preflights: [{ route: "claude-cli", model: record.writer.model, verdicts: [104, 105].map((n) => ({ ticket: n, effort: "medium", verdict: "available" })) }], freeBytes: 100 * GB, defaults });
  const entry = (p, n) => p.tickets.find((t) => t.number === n);

  const before = plan(base);
  assert.equal(entry(before, 101).action, "decision-needed", "base: a ticket delivered in another repository needs a decision");
  assert.equal(entry(before, 104).action, "wait-dependency", "base: its dependant waits");
  assert.notEqual(entry(before, 105).action, "dispatch", "a ticket whose own merged PR closes it is never dispatched again");
  assert.equal(entry(before, 105).action, "decision-needed");
  assert.match(entry(before, 105).reason, /GitHub has not closed it/);

  const record = structuredClone(base);
  const evidence = "https://github.com/acme/widgets/issues/101#issuecomment-2";
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101], { answered: false, recorded: false, state: "waiting" }) }), /no answer yet/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull: { ...pull, state: "OPEN", mergeCommit: null }, maintainerRequest: request([101]) }), /not merged/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull: { ...pull, onDefault: false }, maintainerRequest: request([101]) }), /is not on main/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 104, snapshot, evidence, maintainerRequest: request([104]) }), /closed as completed/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 103, snapshot, evidence, duplicateOf: 101, duplicateMarked: 101, maintainerRequest: request([103]) }), /record its delivery first/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([102]) }), /does not hold up #101/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101], { owner: "orchestrate-issues #999" }) }), /not by this run/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101], { holds: false }) }), /GitHub does not block #101/);

  run.externalDelivery(record, { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101]) });
  run.externalDelivery(record, { ticket: 102, snapshot, evidence, maintainerRequest: request([102]) });
  assert.throws(() => run.externalDelivery(structuredClone(record), { ticket: 103, snapshot, evidence, duplicateOf: 102, duplicateMarked: 101, maintainerRequest: request([103]) }), /names #101 as its original, not #102/);
  run.externalDelivery(record, { ticket: 103, snapshot, evidence, duplicateOf: 101, duplicateMarked: 101, maintainerRequest: request([103]) });
  assert.throws(() => run.externalDelivery(record, { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101]) }), /already recorded/);
  assert.match(record.tickets[101].delivery.maintainerRequest.answer, /Yes, complete/, "the record carries the maintainer's answer");

  const after = plan(record);
  for (const n of [101, 102, 103]) assert.equal(entry(after, n).action, "done", `#${n} reads done once its delivery is recorded`);
  assert.match(entry(after, 101).reason, /acme\/screenplay#7/);
  assert.equal(entry(after, 104).action, "dispatch", "its dependant is no longer held");
  assert.equal(entry(after, 105).action, "decision-needed");

  const reopened = { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 101 ? { ...t, state: "open", stateReason: "reopened" } : t)) };
  const overlay = run.withDeliveries(record, reopened);
  assert.equal(overlay.tickets.find((t) => t.number === 101).delivered, false, "a reopened ticket no longer counts as delivered");
  assert.equal(overlay.tickets.find((t) => t.number === 103).delivered, false, "a duplicate stops counting once its canonical ticket does");
  assert.equal(overlay.tickets.find((t) => t.number === 104).blockers[0].delivered, false, "the dependant is held again");

  const reclosedAt = new Date(Date.now() + 120000).toISOString();
  const reclosed = { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 102 ? { ...t, closedAt: reclosedAt } : t)) };
  assert.equal(run.withDeliveries(record, reclosed).tickets.find((t) => t.number === 102).delivered, false, "a delivery recorded for one closure does not cover a later one");
  const again = structuredClone(record);
  run.externalDelivery(again, { ticket: 102, snapshot: reclosed, evidence, maintainerRequest: request([102]) });
  assert.equal(again.tickets[102].delivery.replaces.closedAt, closedAt, "a later closure is recorded anew and names the one it replaces");
  assert.equal(run.withDeliveries(again, reclosed).tickets.find((t) => t.number === 102).delivered, true);

  const planWith = (tickets) => run.planDispatch({ record, snapshot: { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 105 ? { ...t, ...tickets } : t)) }, preflights: [{ route: "claude-cli", model: record.writer.model, verdicts: [104, 105].map((n) => ({ ticket: n, effort: "medium", verdict: "available" })) }], freeBytes: 100 * GB, defaults });
  const own105 = snapshot.tickets.find((t) => t.number === 105).prs[0];
  assert.equal(entry(planWith({ stateReason: "reopened", prs: [{ ...own105, reopenedAfter: true }] }), 105).action, "dispatch", "a ticket reopened after its PR merged is planned like any open ticket");
  assert.equal(entry(planWith({ stateReason: "reopened", prs: [{ ...own105, reopenedAfter: false }] }), 105).action, "decision-needed", "a ticket reopened before its PR merged is still never dispatched");
  const sameTree = entry(planWith({ worktrees: [{ path: "C:/w/fix-105-x", branch: "fix/105-x" }] }), 105);
  assert.equal(sameTree.action, "decision-needed", "the merged PR's own worktree never makes it continuable");
  assert.match(sameTree.reason, /never dispatch or continue it, and remove its merged worktree/);
  assert.equal(entry(planWith({ worktrees: [{ path: "C:/w/fix-105-more", branch: "fix/105-more" }] }), 105).action, "adopt-worktree", "a follow-up worktree on another branch is adopted");
  const mixed = entry(planWith({ worktrees: [{ path: "C:/w/fix-105-x", branch: "fix/105-x" }, { path: "C:/w/fix-105-more", branch: "fix/105-more" }] }), 105);
  assert.equal(mixed.action, "adopt-worktree");
  assert.deepEqual(mixed.worktrees.map((w) => w.branch), ["fix/105-more"], "the merged PR's own worktree is never offered beside a follow-up");
  const secondLanded = { number: 2493, state: "MERGED", branch: "fix/105-again", mergeCommit: sha("f"), closes: [105], onMain: true };
  const twoLanded = entry(planWith({ prs: [own105, secondLanded], worktrees: [{ path: "C:/w/fix-105-again", branch: "fix/105-again" }] }), 105);
  assert.equal(twoLanded.action, "decision-needed", "a second merged closing PR's worktree is never offered either");
  assert.equal(entry(plan(record), 104).reason, "every blocker is delivered, merged on origin/main or recorded with external-delivery", "the dispatch reason names both ways a blocker is delivered");

  const reopenTime = (at) => [{ event: "reopened", created_at: at }];
  const snapClient = (events, merged) => ({ fetchMain: () => "m1", worktrees: () => [], onMain: () => true, mergedAt: () => merged, timeline: () => events, issue: () => ({ state: "open", title: "Parent", type: { name: "Task" }, body: "" }), subIssues: (n) => (n === 100 ? [{ number: 105, state: "open", state_reason: "reopened", title: "ticket 105" }] : []), blockedBy: () => [], fields: () => ({ effort: "Medium", priority: null }), pulls: () => [{ number: 2492, state: "MERGED", isDraft: false, headRefName: "fix/105-x", headRefOid: sha("b"), baseRefName: "main", mergeCommit: { oid: sha("b") }, closingIssuesReferences: [{ number: 105 }] }], comments: () => [], checks: () => [] });
  const read = (events, merged) => run.takeSnapshot({ repository: "acme/widgets", issue: 100 }, snapClient(events, merged)).tickets.find((t) => t.number === 105).prs[0].reopenedAfter;
  assert.equal(read(reopenTime("2026-11-20T10:00:00Z"), "2026-11-20T09:00:00Z"), true, "the snapshot reads a reopen after GitHub merged the PR");
  assert.equal(read(reopenTime("2026-11-20T17:45:45Z"), "2026-11-20T17:45:46Z"), false, "and a reopen one second before the merge, whatever the commit's own time");
  assert.equal(read(reopenTime("2026-11-20T10:00:00Z"), null), false, "an unreadable merge time never lifts the guard");

  const fence = "```";
  assert.equal(run.duplicateMark([{ event: "commented", body: "Duplicate of #101, same defect." }, { event: "closed", state_reason: "duplicate" }, { event: "commented", body: `Example:\n${fence}\nDuplicate of #102\n${fence}` }, { event: "commented", body: "Duplicate of #102" }]), 101, "the mark is the comment before the closure, not a later one");
  assert.equal(run.duplicateMark([{ event: "commented", body: `${fence}\nDuplicate of #102\n${fence}` }, { event: "closed", state_reason: "duplicate" }]), null, "fenced code is no mark");
  assert.equal(run.duplicateMark([{ event: "commented", body: "Duplicate of #101" }, { event: "closed", state_reason: "duplicate" }, { event: "reopened" }]), null, "a reopen clears the mark");
  assert.equal(run.duplicateMark([{ event: "commented", body: "Duplicate of #101" }, { event: "commented", body: "No, #101 is a different defect." }, { event: "closed", state_reason: "duplicate" }]), null, "only the last comment before the closure counts");
  assert.equal(run.duplicateMark([{ event: "commented", body: `  ${fence}\nDuplicate of #102\n  ${fence}` }, { event: "closed", state_reason: "duplicate" }]), null, "an indented fence is no mark");
  assert.equal(run.duplicateMark([{ event: "commented", body: `${fence}\nDuplicate of #102` }, { event: "closed", state_reason: "duplicate" }]), null, "an unterminated fence is no mark");
  assert.equal(run.duplicateMark([{ event: "commented", body: "Closing.\nDuplicate of #101" }, { event: "closed", state_reason: "duplicate" }]), 101);
  assert.equal(run.duplicateMark([{ event: "commented", body: "Closing as a duplicate\n<!--\nDuplicate of #101\n-->" }, { event: "closed", state_reason: "duplicate" }]), null, "a hidden HTML comment is no mark");

  const blockedByDuplicate = { ...snapshot, tickets: [...snapshot.tickets, ticket(107, { blockers: [{ number: 103, state: "closed", delivered: false }] })] };
  const canonicalReopened = { ...blockedByDuplicate, tickets: blockedByDuplicate.tickets.map((t) => (t.number === 101 ? { ...t, state: "open", stateReason: "reopened", closedAt: null } : t)) };
  assert.notDeepEqual(ig.mergeScope(blockedByDuplicate, 107, record), ig.mergeScope(canonicalReopened, 107, record), "the final merge comparison sees a duplicate blocker lose its canonical delivery");

  const contested = run.planDispatch({ record, snapshot: { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 101 ? { ...t, deliveryConflict: [104, 105] } : t)) }, preflights: [], freeBytes: 100 * GB, defaults });
  assert.equal(entry(contested, 101).action, "done", "a recorded delivery settles a ticket two slices claim");
  const adoptable = { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 105 ? { ...t, prs: [...t.prs, { number: 2500, state: "OPEN", isDraft: true, branch: "fix/105-more", head: sha("d"), closes: [105], rounds: 0, checks: [] }] } : t)) };
  const adoptPlan = run.planDispatch({ record, snapshot: adoptable, preflights: [], freeBytes: 100 * GB, defaults });
  assert.equal(entry(adoptPlan, 105).action, "adopt-pr", "a follow-up draft PR is adopted, not closed by hand");

  const carrierPull = { number: 2600, state: "OPEN", isDraft: false, branch: "feat/106-task", head: sha("e"), closes: [106] };
  const carrier = { ...snapshot, tickets: [...snapshot.tickets.map((t) => (t.number === 102 ? { ...t, worktrees: [{ path: "C:/w/fix-102", branch: "fix/102-x" }], deliveredBy: { ticket: 106, pr: 2600 } } : t)), ticket(106, { prs: [carrierPull] })] };
  const withHolder = structuredClone(record);
  withHolder.tickets[102].owner = { route: "claude-cli", handle: { kind: "process", pid: 1, host: os.hostname() } };
  const blockersFor = (r) => ig.dependencyBlockers(r, carrier, { t: carrier.tickets.find((t) => t.number === 106), number: 106, pr: 2600, pull: carrierPull });
  assert.ok(blockersFor(withHolder).some((b) => /#102, delivered by #106, still holds a writer/.test(b)), `a recorded delivery does not settle the delivered ticket's writer: ${JSON.stringify(blockersFor(withHolder))}`);
  assert.ok(!blockersFor(withHolder).some((b) => /does not close it/.test(b)), "a recorded delivery needs no closing reference from the carrying PR");
  const ownerOnly = { ...carrier, tickets: carrier.tickets.map((t) => (t.number === 102 ? { ...t, worktrees: [] } : t)) };
  const held = (r) => ig.dependencyBlockers(r, ownerOnly, { t: ownerOnly.tickets.find((t) => t.number === 106), number: 106, pr: 2600, pull: carrierPull });
  assert.ok(held(withHolder).some((b) => /#102, delivered by #106, still holds a writer/.test(b)), "a held owner alone blocks");
  const pendingOnly = structuredClone(record);
  pendingOnly.tickets[102].pending = { operation: "dispatch", launchId: "L1", route: "claude-cli", host: os.hostname() };
  assert.ok(held(pendingOnly).some((b) => /#102, delivered by #106, still holds a writer/.test(b)), "a pending start alone blocks");
  assert.ok(!held(record).some((b) => /still holds a writer/.test(b)), "a settled recorded ticket does not");

  const finished = { ...snapshot, tickets: snapshot.tickets.filter((t) => t.number <= 103) };
  const evidenceFile = { criteria: [{ criterion: "The art is migrated.", status: "met", evidence: ["acme/screenplay#7"] }] };
  const v = ig.verifyIssue(structuredClone(record), { snapshot: finished, evidence: evidenceFile, mainSha });
  assert.equal(v.verdict, "complete", `verify-issue counts recorded deliveries: ${JSON.stringify(v.incomplete)}`);
  assert.match(v.report, /#101 \| delivered \|.*recorded delivery, not merged through this run: delivered by acme\/screenplay#7/);
  assert.match(v.report, /#103 \| delivered \|.*a duplicate of #101/);
  const carried = { ...finished, tickets: [...finished.tickets.map((t) => (t.number === 102 ? { ...t, deliveredBy: { ticket: 106, pr: 2600 } } : t)), ticket(106, { state: "closed", stateReason: "completed", closedAt, prs: [{ number: 2600, state: "OPEN", isDraft: false, branch: "feat/106-task", head: sha("e"), closes: [106] }] })] };
  const carriedReport = ig.verifyIssue(structuredClone(record), { snapshot: carried, evidence: evidenceFile, mainSha }).report;
  assert.match(carriedReport, /\| #102 \| delivered \|  \| recorded delivery/, "a recorded delivery names no PR the delivery did not come from");
  const unrecorded = ig.verifyIssue(structuredClone(base), { snapshot: finished, evidence: evidenceFile, mainSha });
  assert.equal(unrecorded.verdict, "incomplete");

  const verified = structuredClone(record);
  ig.verifyIssue(verified, { snapshot: finished, evidence: evidenceFile, mainSha });
  assert.deepEqual(run.verificationGaps(verified, finished), [], "the verification holds while its deliveries are unchanged");
  const laterClose = new Date(Date.now() + 180000).toISOString();
  const reclosedFinished = { ...finished, tickets: finished.tickets.map((t) => (t.number === 102 ? { ...t, closedAt: laterClose } : t)) };
  run.externalDelivery(verified, { ticket: 102, snapshot: reclosedFinished, evidence, maintainerRequest: request([102]) });
  assert.ok(run.verificationGaps(verified, reclosedFinished).includes("the recorded deliveries changed since the verification"), "a delivery recorded after the verification stops it holding");

  {
    const npRecord = structuredClone(base);
    const npSnapshot = { ...snapshot, tickets: [closed(107, "not_planned"), ticket(108, { blockers: [{ number: 107, state: "closed", delivered: false }] })] };
    const npPlan = (r, snap = npSnapshot) => run.planDispatch({ record: r, snapshot: snap, preflights: [{ route: "claude-cli", model: r.writer.model, verdicts: [{ ticket: 108, effort: "medium", verdict: "available" }] }], freeBytes: 100 * GB, defaults });
    assert.equal(entry(npPlan(npRecord), 107).action, "decision-needed", "a not_planned ticket needs maintainer confirmation");
    assert.equal(entry(npPlan(npRecord), 108).action, "wait-dependency", "its dependant waits until confirmed");
    assert.throws(() => run.externalDelivery(structuredClone(npRecord), { ticket: 107, snapshot: npSnapshot, evidence, maintainerRequest: request([107]) }), /closed as completed/);
    assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, notPlanned: true, maintainerRequest: request([101]) }), /closed as not_planned/);
    assert.throws(() => run.externalDelivery(structuredClone(npRecord), { ticket: 107, snapshot: npSnapshot, evidence, pull, notPlanned: true, maintainerRequest: request([107]) }), /exclusive/);
    assert.throws(() => run.externalDelivery(structuredClone(npRecord), { ticket: 107, snapshot: npSnapshot, evidence, duplicateOf: 101, notPlanned: true, maintainerRequest: request([107]) }), /exclusive/);
    run.externalDelivery(npRecord, { ticket: 107, snapshot: npSnapshot, evidence, notPlanned: true, maintainerRequest: request([107], { words: [{ url: "https://github.com/acme/widgets/issues/9001#issuecomment-2", at: "2026-11-21T00:00:00Z", body: "Yes, leave it closed as not planned." }] }) });
    const afterNp = npPlan(npRecord);
    assert.equal(entry(afterNp, 107).action, "done", "a confirmed not_planned ticket plans done");
    assert.match(entry(afterNp, 107).reason, /confirmed as not planned/);
    assert.equal(entry(afterNp, 108).action, "dispatch", "its dependant is unblocked once confirmed");
    const npCompleted = { ...npSnapshot, tickets: npSnapshot.tickets.map((t) => (t.number === 107 ? { ...t, stateReason: "completed" } : t)) };
    assert.equal(run.withDeliveries(npRecord, npCompleted).tickets.find((t) => t.number === 107).delivered, false, "changing stateReason invalidates a not_planned recorded delivery");
    const npFinished = { ...npSnapshot, tickets: [npSnapshot.tickets[0]] };
    const npVerified = ig.verifyIssue(structuredClone(npRecord), { snapshot: npFinished, evidence: evidenceFile, mainSha });
    assert.equal(npVerified.verdict, "complete", `verify-issue counts confirmed not_planned: ${JSON.stringify(npVerified.incomplete)}`);
    assert.match(npVerified.report, /#107 \| delivered \|.*confirmed as not planned/);
    assert.equal(run.parseArgs(["external-delivery", "--not-planned", "--ticket", "107"]).options.notPlanned, true, "CLI parses --not-planned as a boolean flag");
  }
  console.log("recorded delivery: ok");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
