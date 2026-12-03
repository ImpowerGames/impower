import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../../.agents/skills/orchestrate-issues/issue-run.mjs";
import * as ig from "../../../../.agents/skills/orchestrate-issues/integration.mjs";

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
  const closed = (number, reason = "completed", more = {}) => ticket(number, { state: "closed", stateReason: reason, closedAt: new Date(Date.now() + 60000).toISOString(), ...more });
  const mainSha = sha("a");
  const snapshot = { repository: "acme/widgets", issue: { number: 100, state: "open", criteria: [{ index: 1, text: "The art is migrated." }], acceptanceSha256: "x" }, observedAt: "2026-11-21T00:00:00Z", originMain: mainSha, tickets: [
    closed(101),
    closed(102),
    closed(103, "duplicate"),
    ticket(104, { blockers: [{ number: 101, state: "closed", delivered: false }] }),
    ticket(105, { prs: [{ number: 2492, state: "MERGED", branch: "fix/105-x", mergeCommit: sha("b"), closes: [105], onMain: true }] }),
  ] };
  const request = (tickets, over = {}) => ({ number: 9001, url: "https://github.com/acme/widgets/issues/9001", title: "Delivered elsewhere?", kind: "decision", owner: "orchestrate-issues #100", tickets, state: "answered", answered: true, recorded: true, words: [{ url: "https://github.com/acme/widgets/issues/9001#issuecomment-1", at: "2026-11-21T00:00:00Z", body: "Yes, complete." }], ...over });
  const pull = { repository: "acme/screenplay", number: 7, state: "MERGED", mergeCommit: sha("c"), base: "main", defaultBranch: "main", onDefault: true, url: "https://github.com/acme/screenplay/pull/7" };
  const plan = (record) => run.planDispatch({ record, snapshot, preflights: [{ route: "claude-cli", model: record.writer.model, verdicts: [104, 105].map((n) => ({ ticket: n, effort: "medium", verdict: "available" })) }], freeBytes: 100 * GB, defaults, census: () => [] });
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
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 103, snapshot, evidence, duplicateOf: 101, maintainerRequest: request([103]) }), /record its delivery first/);
  assert.throws(() => run.externalDelivery(structuredClone(base), { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([102]) }), /does not hold up #101/);

  run.externalDelivery(record, { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101]) });
  run.externalDelivery(record, { ticket: 102, snapshot, evidence, maintainerRequest: request([102]) });
  run.externalDelivery(record, { ticket: 103, snapshot, evidence, duplicateOf: 101, maintainerRequest: request([103]) });
  assert.throws(() => run.externalDelivery(record, { ticket: 101, snapshot, evidence, pull, maintainerRequest: request([101]) }), /already recorded/);

  const after = plan(record);
  for (const n of [101, 102, 103]) assert.equal(entry(after, n).action, "done", `#${n} reads done once its delivery is recorded`);
  assert.match(entry(after, 101).reason, /acme\/screenplay#7/);
  assert.equal(entry(after, 104).action, "dispatch", "its dependant is no longer held");
  assert.equal(entry(after, 105).action, "decision-needed");

  const reopened = { ...snapshot, tickets: snapshot.tickets.map((t) => (t.number === 101 ? { ...t, state: "open", stateReason: "reopened" } : t)) };
  assert.equal(run.withDeliveries(record, reopened).tickets.find((t) => t.number === 101).delivered, false, "a reopened ticket no longer counts as delivered");

  const finished = { ...snapshot, tickets: snapshot.tickets.filter((t) => t.number <= 103) };
  const evidenceFile = { criteria: [{ criterion: "The art is migrated.", status: "met", evidence: ["acme/screenplay#7"] }] };
  const v = ig.verifyIssue(structuredClone(record), { snapshot: finished, evidence: evidenceFile, mainSha });
  assert.equal(v.verdict, "complete", `verify-issue counts recorded deliveries: ${JSON.stringify(v.incomplete)}`);
  assert.match(v.report, /#101 \| delivered \|.*delivered outside the code repository: delivered by acme\/screenplay#7/);
  assert.match(v.report, /#103 \| delivered \|.*a duplicate of #101/);
  const unrecorded = ig.verifyIssue(structuredClone(base), { snapshot: finished, evidence: evidenceFile, mainSha });
  assert.equal(unrecorded.verdict, "incomplete");
  console.log("recorded delivery: ok");
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (error) { console.log(`scratch kept: ${error.message}`); }
}
