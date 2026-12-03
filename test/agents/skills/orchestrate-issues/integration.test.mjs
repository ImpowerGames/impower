// agent-tooling-timeout-ms: 900000
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { readRepos } from "../../../../.agents/repos.mjs";
import * as run from "../../../../.agents/skills/orchestrate-issues/issue-run.mjs";
import * as cp from "../../../../.agents/skills/orchestrate-issues/checkpoint.mjs";
import * as rc from "../../../../.agents/skills/orchestrate-issues/review-checkpoint.mjs";
import * as ig from "../../../../.agents/skills/orchestrate-issues/integration.mjs";
import { approverLogin } from "../../../../.agents/skills/review-pr/approval.mjs";
import { countedChecks, suiteGate } from "../../../../.agents/skills/orchestrate-issues/suite-run.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "integration-")));
console.log(`scratch: ${tmp}`);
const traceDir = process.env.INTEGRATION_TRACE;
if (traceDir) fs.mkdirSync(traceDir, { recursive: true });
const traces = [];
const trace = (name, value) => { traces.push(name); if (traceDir) fs.writeFileSync(path.join(traceDir, `${String(traces.length).padStart(2, "0")}-${name}.${typeof value === "string" ? "md" : "json"}`), typeof value === "string" ? `${value}\n` : `${JSON.stringify(value, null, 2)}\n`); };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const defaults = run.readWriterDefaults();

{
  const clock = { t: 0 }, sleep = (ms) => { clock.t += ms; }, now = () => clock.t;
  const sequence = (pulls) => { let i = 0; return { pull: () => pulls[Math.min(i++, pulls.length - 1)] }; };
  const pending = { head: "h1", checks: [{ name: "comments", workflow: "Comment Check", state: "IN_PROGRESS" }] };
  const done = { head: "h1", checks: [{ name: "comments", workflow: "Comment Check", state: "SUCCESS" }] };
  assert.deepEqual(ig.waitForChecks({ client: sequence([pending, pending, pending, done]), pr: 1, seconds: 600, sleep, now }), { head: "h1", pending: [] }, "the wait returns once no check is pending");
  assert.equal(clock.t, 30000, "it polls at the interval");
  clock.t = 0;
  assert.deepEqual(ig.waitForChecks({ client: sequence([pending]), pr: 1, seconds: 40, sleep, now }), { head: "h1", pending: ["Comment Check / comments"] }, "a timeout reports what is still pending and leaves the refusal to the gate");
  clock.t = 0;
  const ownGreen = { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", event: "pull_request", runHead: "h1", runPath: ".github/workflows/test-suite.yml", runPrs: [1] };
  const dispatchRunning = { name: "test-suite", workflow: "Test Suite", state: "IN_PROGRESS", event: "workflow_dispatch", runHead: "h1", runPath: ".github/workflows/test-suite.yml", runPrs: [] };
  assert.deepEqual(ig.waitForChecks({ client: sequence([{ head: "h1", checks: [ownGreen, dispatchRunning] }]), pr: 1, seconds: 600, sleep, now }), { head: "h1", pending: [] }, "the wait ignores a dispatched run the gate ignores");
  assert.equal(clock.t, 0, "and returns without waiting on it");
  assert.deepEqual(ig.waitForChecks({ client: sequence([{ head: "h1", checks: [{ ...ownGreen, state: "IN_PROGRESS" }, dispatchRunning] }]), pr: 1, seconds: 40, sleep, now }).pending, ["Test Suite / test-suite"], "the PR's own run still holds the wait");
  assert.deepEqual(ig.waitForChecks({ client: sequence([pending, pending, { ...done, head: "h2" }]), pr: 1, seconds: 600, sleep, now }), { head: "h1", moved: "h2", pending: [] }, "a head that moves during the wait is reported");
  const waitSource = fs.readFileSync(new URL("../../../../.agents/skills/orchestrate-issues/integration.mjs", import.meta.url), "utf8");
  const body = waitSource.slice(waitSource.indexOf("export function waitForChecks"), waitSource.indexOf("export function main"));
  assert.doesNotMatch(body, /updateRecord|acquire|readRecord/, "the wait takes no record lock");
  for (const [workflow, kept] of [["comment-check.yml", "synchronize"], ["check-linked-issue.yml", "edited"]]) {
    const text = fs.readFileSync(new URL(`../../../../.github/workflows/${workflow}`, import.meta.url), "utf8");
    assert.match(text, new RegExp(`types: \\[[^\\]]*${kept}`), `${workflow} still runs on ${kept}`);
    assert.doesNotMatch(text, /ready_for_review/, `${workflow} does not rerun when an unchanged PR is marked ready`);
  }
}
const GB = 2 ** 30;
const REPO = "acme/widgets", ISSUE = 40, SRC = "src-host", DST = "dst-host";
const write = (name, value) => { const file = path.join(tmp, name); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return file; };

try {
  const ORDER = ["ownership", "snapshot", "premises", "scope", "fetch", "main", "call"];
  const checkGate = (finalGate) => {
    const drive = ({ owned = [], blockers = [], scope = { slices: ["#41 open"], acceptanceSha256: "h1" }, main = "m1", call = () => "done" } = {}) => {
      const log = [];
      const snap = { observedAt: "now", tickets: [{ number: 41, state: "open", container: false }, { number: 50, state: "open", container: true }], issue: { acceptanceSha256: "h1" } };
      const result = finalGate({
        current: () => ({ revision: 1 }), opId: "op1",
        ownership: (record, opId) => { log.push("ownership"); assert.deepEqual([record.revision, opId], [1, "op1"]); return owned; },
        takeSnapshot: () => { log.push("snapshot"); return snap; },
        premises: (record, snapshot) => { log.push("premises"); assert.equal(snapshot, snap, "the premises are judged on the snapshot the gate just took"); return { blockers }; },
        readScope: () => { log.push("scope"); return scope; },
        git: { fetch: () => log.push("fetch"), main: () => { log.push("main"); return main; } },
        main: "m1", call: () => { log.push("call"); return call(); },
      });
      return { log, result };
    };
    const held = drive();
    assert.deepEqual(held.log, ORDER);
    assert.deepEqual([held.result.called, held.result.value], [true, "done"]);
    for (const [name, options, blocker] of [["ownership", { owned: ["taken over"] }, "taken over"], ["a premise", { blockers: ["head moved"] }, "head moved"], ["a slice that left", { scope: { slices: [], acceptanceSha256: "h1" } }, "the parent issue's slices changed during the final checks, from #41 open to none"], ["a reopened slice", { scope: { slices: ["#41 closed"], acceptanceSha256: "h1" } }, "the parent issue's slices changed during the final checks, from #41 open to #41 closed"], ["a changed criterion", { scope: { slices: ["#41 open"], acceptanceSha256: "h2" } }, "the parent issue's acceptance criteria changed during the final checks"], ["main", { main: "m2" }, `origin/${ig.TARGET} moved from m1 to m2`]]) {
      const stopped = drive(options);
      assert.deepEqual([stopped.result.called, stopped.result.blockers], [false, [blocker]], `${name} stops the call`);
      assert.deepEqual(stopped.log, ORDER.slice(0, -1), `every read still runs, in order, when ${name} stops the call`);
    }
    const thrown = drive({ call: () => { throw new Error("socket closed"); } });
    assert.deepEqual([thrown.result.called, thrown.result.error?.message], [true, "socket closed"], "a call that throws was made");
  };
  checkGate(ig.finalGate);
  const source = fs.readFileSync(new URL("../../../../.agents/skills/orchestrate-issues/integration.mjs", import.meta.url), "utf8");
  const readLines = ["      owned = ownership(current(), opId);", "      snapshot = takeSnapshot();", "      held = premises(current(), snapshot);", "      scope = readScope();", "      now = (git.fetch(), git.main());"];
  const block = readLines.join("\n");
  assert.equal(source.split(block).length, 2, "the final gate's five reads appear once, in order");
  const permutations = (items) => (items.length <= 1 ? [items] : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
  const mutants = [
    ...permutations(readLines).filter((p) => p.join("\n") !== block).map((p) => ({ name: `reads in the order ${p.map((l) => readLines.indexOf(l) + 1).join("")}`, lines: p })),
    ...readLines.map((l, i) => ({ name: `read ${i + 1} removed`, lines: readLines.filter((x) => x !== l) })),
  ];
  const here = new URL("../../../../.agents/skills/orchestrate-issues/", import.meta.url).href, scripts = new URL("../../../../scripts/", import.meta.url).href, agents = new URL("../../../../.agents/", import.meta.url).href, skills = new URL("../../../../.agents/skills/", import.meta.url).href;
  const mutantDir = fs.mkdtempSync(path.join(tmp, "gate-mutants-"));
  const load = async (name, lines) => {
    const file = path.join(mutantDir, `${name}.mjs`);
    fs.writeFileSync(file, source.replace(block, lines.join("\n")).replaceAll('from "./', `from "${here}`).replaceAll('from "../../../scripts/', `from "${scripts}`).replaceAll('from "../../', `from "${agents}`).replaceAll('from "../', `from "${skills}`));
    return (await import(pathToFileURL(file).href)).finalGate;
  };
  checkGate(await load("control", readLines));
  for (const [i, mutant] of mutants.entries()) {
    const gate = await load(`mutant-${i}`, mutant.lines);
    assert.throws(() => checkGate(gate), Error, `the order check catches the mutant with ${mutant.name}`);
  }
  console.log(`final gate: ${mutants.length} reordered or removed reads, each caught`);
  for (const change of ["unrelated", "main", "red-main", "ownership", "head", "blocker", "delivered"]) {
    let passes = 0, called = false;
    const initial = { originMain: "m1", tickets: [{ number: 41, state: "open", container: false, blockers: [] }] };
    const latest = structuredClone(initial);
    latest.tickets.push({ number: 49, state: "open", container: false, blockers: [] });
    if (change === "blocker") latest.tickets[0].blockers.push({ number: 49, state: "open", delivered: false });
    if (change === "delivered") latest.tickets[1].deliveredBy = { ticket: 41, via: "pr", pr: 141 };
    const refresh = ["main", "red-main", "ownership", "head"].includes(change);
    const result = ig.finalGate({
      current: () => ({}), opId: "refresh",
      ownership: () => change === "ownership" && passes > 0 ? ["taken over"] : [],
      takeSnapshot: () => ({ ...initial, originMain: refresh && passes > 0 ? "m2" : "m1" }),
      premises: () => {
        passes++;
        return { blockers: passes > 1 && ["red-main", "head"].includes(change) ? [change] : [], again: { originMain: refresh && passes > 1 ? "m2" : "m1" } };
      },
      readScope: () => ig.mergeScope(latest, 41), scopeOf: (s) => ig.mergeScope(s, 41), refreshMain: true,
      git: { fetch() {}, main: () => refresh ? "m2" : "m1" }, main: "m1",
      call: () => { called = true; },
    });
    assert.equal(called, ["unrelated", "main"].includes(change), `${change}: ${JSON.stringify(result)}`);
    assert.equal(passes, refresh ? 2 : 1, `${change} reruns all premises only when main moved`);
  }
  const historicalBlocker = { tickets: [
    { number: 41, state: "open", blockers: [{ number: 49, state: "closed", delivered: false }] },
    { number: 49, state: "closed", stateReason: "completed", closedAt: "2020-01-01T00:00:00Z", prs: [], worktrees: [] },
  ] };
  const reclosed = structuredClone(historicalBlocker);
  reclosed.tickets[1].closedAt = "2030-01-01T00:00:00Z";
  assert.notDeepEqual(ig.mergeScope(historicalBlocker, 41), ig.mergeScope(reclosed, 41), "a blocker's changed history remains a relevant premise");

  const remote = path.join(tmp, "remote.git");
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  const clone = (name) => {
    const dir = path.join(tmp, name);
    git(tmp, "clone", "-q", remote, dir);
    for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git(dir, "config", k, v);
    return dir;
  };
  const src = clone("src");
  fs.writeFileSync(path.join(src, "README.md"), "base\n");
  git(src, "add", "-A");
  git(src, "commit", "-q", "-m", "base");
  git(src, "push", "-q", "origin", "main");
  const server = clone("github");
  const commitIn = (dir, file, text, message) => { fs.appendFileSync(path.join(dir, file), text); git(dir, "add", file); git(dir, "commit", "-q", "-m", message); return git(dir, "rev-parse", "HEAD"); };
  const originMain = (dir = src) => { git(dir, "fetch", "-q", "origin", "+refs/heads/*:refs/remotes/origin/*"); return git(dir, "rev-parse", "origin/main"); };
  const advanceMain = (file, text, message) => { git(server, "fetch", "-q", "origin"); git(server, "checkout", "-q", "-B", "main", "origin/main"); commitIn(server, file, text, message); git(server, "push", "-q", "origin", "main"); return originMain(); };

  let clock = 0;
  const at = () => new Date(Date.UTC(2026, 9, 13, 0, clock++)).toISOString();
  const gh = { pulls: new Map(), comments: new Map(), issues: new Map(), protection: { required: [], mergeQueue: false, source: "branch protection (no required checks); rulesets" }, mergeCalls: [], mode: "ok", readFail: 0, closeFail: 0 };
  let nextId = 5000;
  const post = (n, body) => { const time = at(); const c = { id: nextId++, created_at: time, updated_at: time, body, html_url: `https://github.com/${REPO}/issues/${n}#issuecomment-${nextId - 1}`, issue: n }; (gh.comments.get(n) ?? gh.comments.set(n, []).get(n)).push(c); return c; };
  const allComments = () => [...gh.comments.values()].flat();
  const githubMerge = (pr) => {
    const p = gh.pulls.get(pr);
    git(server, "fetch", "-q", "origin");
    git(server, "checkout", "-q", "-B", "main", "origin/main");
    git(server, "merge", "-q", "--no-ff", "-m", `Merge pull request #${pr} from ${p.branch}`, p.head);
    git(server, "push", "-q", "origin", "main");
    Object.assign(p, { state: "MERGED", mergeCommit: git(server, "rev-parse", "HEAD"), mergeState: "UNKNOWN" });
    for (const n of p.closes) gh.issues.get(n).state = "closed";
    return p.mergeCommit;
  };
  const APPROVER = approverLogin(readRepos());
  const client = {
    pull: (pr) => { if (gh.readFail > 0) { gh.readFail--; throw new Error("HTTP 502 while reading the PR"); } const p = structuredClone(gh.pulls.get(pr)); return { ...p, checks: p.checks.map((c) => (c.workflow === "Test Suite" && !("runHead" in c) ? { runPath: ".github/workflows/test-suite.yml", ...c, runHead: p.head, runPrs: [pr] } : c)), approver: APPROVER, approved: p.approvedHead !== undefined && p.approvedHead === p.head }; },
    approval: (pr) => { if (gh.approvalFail) { const message = gh.approvalFail; gh.approvalFail = null; throw new Error(message); } const p = gh.pulls.get(pr); return { state: p.state, isDraft: p.isDraft, head: p.head, approved: p.approvedHead !== undefined && p.approvedHead === p.head }; },
    comments: (n) => { gh.onComments?.(n); return structuredClone(gh.comments.get(n) ?? []); },
    protection: () => structuredClone(gh.protection),
    mainRuns: () => { if (gh.mainRunsFail) throw new Error(gh.mainRunsFail); return structuredClone(gh.mainRuns ?? []); },
    mainRunJobs: () => { if (gh.mainRunJobsFail) throw new Error(gh.mainRunJobsFail); return structuredClone(gh.mainRunJobs ?? []); },
    merge: (pr, head) => {
      gh.mergeCalls.push(ig.mergeArgs(REPO, pr, head));
      gh.beforeMerge?.(pr, head);
      const p = gh.pulls.get(pr);
      if (gh.mode === "main-moves") { gh.mode = "ok"; advanceMain("racing.txt", "a racing PR\n", "feat: a racing PR"); }
      if (gh.mode === "main-moves-then-throw") { gh.mode = "merge-then-throw"; advanceMain("racing2.txt", "another racing PR\n", "feat: another racing PR"); }
      if (gh.mode === "refuse") return { ok: false, message: "GraphQL: Pull request is not mergeable: the base branch policy prohibits the merge" };
      if (gh.mode === "throw") throw new Error("connection reset before GitHub answered");
      if (gh.mode === "no-answer") return { ok: false, message: "unexpected EOF" };
      if (gh.mode === "push-no-answer") { gh.mode = "ok"; p.head = gh.pushTo; return { ok: false, message: "unexpected EOF" }; }
      if (p.head !== head) return { ok: false, message: "GraphQL: Head branch was modified. Review and try the merge again." };
      githubMerge(pr);
      if (gh.mode === "merge-then-throw") { gh.readFail = 1; throw new Error("connection reset after the request was sent"); }
      return { ok: true, message: "" };
    },
    issue: (n) => structuredClone(gh.issues.get(n)),
    createComment: (n, body) => { gh.onCreateComment?.(); const c = post(n, body); return { id: c.id, body: c.body, url: c.html_url }; },
    getComment: (id) => { const c = allComments().find((x) => x.id === id); if (!c) throw new Error("HTTP 404"); return { id: c.id, body: c.body, url: c.html_url }; },
    closeIssue: (n) => { gh.closeCalls = (gh.closeCalls ?? 0) + 1; gh.beforeClose?.(n); if (gh.closeFail > 0) { gh.closeFail--; throw new Error(gh.closeError); } if (gh.closeSilent > 0) { gh.closeSilent--; return; } gh.issues.get(n).state = "closed"; },
  };
  const statusGithub = {
    list: (n) => (gh.comments.get(n) ?? []).map((c) => ({ id: c.id, body: c.body, url: c.html_url })),
    get: (id) => client.getComment(id),
    create: (n, body) => client.createComment(n, body),
    update: (id, body) => { const c = allComments().find((x) => x.id === id); c.body = body; c.updated_at = at(); return { id, body, url: c.html_url }; },
  };
  const gitOf = (dir) => ig.integrationGit(dir, { fetch: (pr) => { gh.onFetch?.(pr); return originMain(dir); }, main: () => git(dir, "rev-parse", "origin/main") });
  const rcGit = (dir) => rc.localGit(dir, { fetch: () => originMain(dir), base: () => git(dir, "rev-parse", "origin/main") });

  const criteria = ["Each slice merges only through the gate.", "An accepted unreviewed correction is named in the final report.", "The parent issue closes only with evidence for every criterion."];
  gh.issues.set(ISSUE, { state: "open", title: "Widgets", body: `## Problem\n\nx\n\n## Acceptance criteria\n\n${criteria.map((c) => `- [ ] ${c}`).join("\n")}\n\n## Additional context\n\n- [ ] not a criterion\n` });
  const slices = { 41: "alpha", 42: "beta", 43: "gamma" };
  gh.slices = new Set(Object.keys(slices).map(Number));
  for (const n of Object.keys(slices)) gh.issues.set(Number(n), { state: "open", title: `slice ${n}`, body: "" });
  const snapClient = (dir) => ({
    fetchMain: () => originMain(dir), worktrees: () => [],
    issue: (n) => ({ ...gh.issues.get(n), number: n }),
    subIssues: (n) => (n === ISSUE && gh.onSubIssues?.(), n === ISSUE ? [...gh.slices].map((k) => ({ number: k, title: `slice ${k}`, state: gh.issues.get(k).state })) : []),
    blockedBy: (n) => gh.blockers?.get(n) ?? (n === 42 ? [{ number: 41, state: gh.issues.get(41).state }] : []),
    fields: () => ({ effort: "High", priority: null }),
    pulls: (n) => [...gh.pulls.values()].filter((p) => p.closes.includes(n)).map((p) => ({ number: p.number, state: p.state, isDraft: p.isDraft, headRefName: p.branch, headRefOid: p.head, baseRefName: p.base, closingIssuesReferences: p.closes.map((c) => ({ number: c })), mergeCommit: p.mergeCommit ? { oid: p.mergeCommit } : null })),
    comments: (pr) => client.comments(pr),
    checks: (pr) => gh.pulls.get(pr).checks.map((c) => ({ name: c.name, state: c.state })),
    reviews: (pr) => (gh.pulls.get(pr).approvedHead ? [{ id: pr, user: { login: APPROVER }, state: "APPROVED", commit_id: gh.pulls.get(pr).approvedHead }] : []),
    onMain: (sha) => { try { execFileSync("git", ["merge-base", "--is-ancestor", sha, "origin/main"], { cwd: dir, stdio: "ignore", windowsHide: true }); return true; } catch { return false; } },
  });
  const snapshotNow = (dir = src) => run.takeSnapshot({ repository: REPO, issue: ISSUE }, snapClient(dir));
  const scopeNow = (dir = src) => run.readIssueScope({ issue: ISSUE }, snapClient(dir));

  const srcPrivate = path.join(tmp, "src-private");
  fs.mkdirSync(srcPrivate);
  const recordFile = path.join(srcPrivate, "run.json");
  const invocation = `Use orchestrate-issues for #${ISSUE}.`;
  assert.throws(() => run.main(["init", "--invocation", invocation]), /--merging must record who merges: coordinator or maintainer/);
  assert.throws(() => run.mergingFor(invocation, "maybe"), /--merging must be coordinator or maintainer/);
  const quoted = (text) => ({ invocation: { text }, issue: ISSUE });
  assert.equal(ig.invokes(quoted(`Use orchestrate-issues for #${ISSUE}`)), true, "an explicit invocation names the skill and the parent");
  assert.equal(ig.invokes(quoted(`Use orchestrate-issues for #${ISSUE}, the Task whose sub-issues are the slices.`)), true, "the parent's type does not matter to the check");
  assert.equal(ig.invokes(quoted(`Use orchestrate-issues for #${ISSUE + 1}`)), false, "another number is not this parent");
  assert.equal(ig.invokes(quoted(`Use orchestrate-issues for #${ISSUE}1`)), false, "a longer number is not this parent");
  assert.equal(ig.invokes(quoted("Can you explain how orchestrate-issues merges PRs?")), false, "a discussion of the skill grants nothing");
  assert.equal(ig.invokes(quoted(`Please orchestrate #${ISSUE} for me.`)), false, "a request that does not name the skill grants nothing");
  const split = (text) => ({ ...quoted(text), repository: "o/code", ticketsRepository: "o/tickets" });
  for (const record of [quoted, split]) {
    for (const form of [`${ISSUE}`, `#${ISSUE}`, `#I-${ISSUE}`, `I-${ISSUE}`, `(I-${ISSUE})`, `o/tickets#${ISSUE}`, `https://github.com/o/tickets/issues/${ISSUE}`, `https://github.com/o/tickets/issues/${ISSUE}#issuecomment-9`]) {
      assert.equal(ig.invokes(record(`/orchestrate-issues ${form}`)), true, `the parent is named by ${form}`);
    }
    for (const form of [`${ISSUE}1`, `1${ISSUE}`, `#${ISSUE + 1}`, `I-${ISSUE}1`, `https://github.com/o/tickets/issues/${ISSUE}1`, `https://github.com/o/tickets/issues/1${ISSUE}`]) {
      assert.equal(ig.invokes(record(`/orchestrate-issues ${form}`)), false, `another number is not this parent: ${form}`);
    }
    assert.equal(ig.invokes(record(`Please orchestrate https://github.com/o/tickets/issues/${ISSUE}`)), false, "a link without the skill's name grants nothing");
  }
  for (const text of ["Use orchestrate-issues for #40, but stop at ready PRs.", "Use orchestrate-issues for #40 and do not merge anything.", "Use orchestrate-issues for #40 --stop-at-ready."]) assert.throws(() => run.mergingFor(text, "coordinator"), /asks to stop at ready PRs or not to merge; record --merging maintainer/, text);
  run.initRecord({ record: recordFile, checkout: src, repository: REPO, issue: ISSUE, coordinator: "local_coord", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", writerModel: "gpt-6.2-sol", invocation, merging: "coordinator" }, { defaults, freeBytes: 100 * GB, totalMemory: 64 * GB, host: SRC });
  assert.deepEqual([run.readRecord(recordFile).invocation.merging, run.readRecord(recordFile).authority.merge], ["coordinator", run.MERGE_GRANT], "an explicit invocation, recorded as such, grants the coordinator the scoped merge");
  assert.equal(run.coordinatorMerges(run.readRecord(recordFile)), true);
  assert.equal(cp.enable(recordFile, { coordinator: "local_coord", expectRevision: 1, github: statusGithub, host: SRC }).checkpoint.saved, true);
  gh.intentsSeen = [];
  gh.beforeMerge = (pr, head) => {
    const op = run.readRecord(recordFile).operations.filter((o) => o.kind === "merge" && o.pr === pr).at(-1);
    gh.intentsSeen.push({ pr, head, saved: cp.fetchState(src, "origin", REPO, ISSUE).checkpoint.operations.some((o) => o.id === op?.id && o.expectHead === head && o.state === "intent") });
  };
  const record = () => run.readRecord(recordFile);
  const change = (fn, file = recordFile, coordinator = "local_coord") => run.updateRecord(file, { expectRevision: run.readRecord(file).revision, coordinator }, fn).output;

  const stopFile = path.join(tmp, "stop-checkout");
  git(tmp, "clone", "-q", remote, stopFile);
  const stopRecordFile = path.join(srcPrivate, "stop.json");
  run.initRecord({ record: stopRecordFile, checkout: stopFile, repository: REPO, issue: ISSUE, coordinator: "local_stop", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", writerModel: "gpt-6.2-sol", invocation: `${invocation} Stop at ready PRs.`, merging: "maintainer" }, { defaults, freeBytes: 100 * GB, totalMemory: 64 * GB, host: SRC });
  const stopRecord = run.readRecord(stopRecordFile);
  assert.deepEqual([stopRecord.invocation.merging, stopRecord.authority.merge, run.coordinatorMerges(stopRecord)], ["maintainer", run.AUTHORITY.merge, false]);

  const preflights = [{ route: "codex-cli", model: "gpt-6.2-sol", verdicts: [41, 42, 43].map((n) => ({ ticket: n, effort: "high", verdict: "available" })) }];
  const plan = (rec = record(), snapshot = snapshotNow()) => run.planDispatch({ record: rec, snapshot, preflights, freeBytes: 100 * GB, defaults, host: SRC });
  const actions = (p) => Object.fromEntries(p.tickets.map((t) => [t.number, t.action]));
  let p = plan();
  assert.deepEqual(actions(p), { 41: "dispatch", 42: "wait-dependency", 43: "dispatch" });
  assert.equal(p.complete, false);
  assert.match(p.remaining.join(" "), /merges only through integration\.mjs's merge gate/);
  const worktrees = {};
  for (const n of [41, 43]) {
    const planFile = write(`plan-${n}.json`, plan());
    worktrees[n] = path.join(tmp, `wt-${n}`);
    change((r) => run.claim(r, { plan: planFile, ticket: n, worktree: worktrees[n], branch: `feat/${n}-${slices[n]}`, artifactParent: srcPrivate, host: SRC }));
    change((r) => run.launched(r, { ticket: n, handleKind: "session", handle: `local_w${n}`, host: SRC }));
  }

  const startBranch = (n) => { git(src, "worktree", "add", "-q", "-b", `feat/${n}-${slices[n]}`, worktrees[n] ?? (worktrees[n] = path.join(tmp, `wt-${n}`)), "origin/main"); };
  const push = (n) => { git(worktrees[n], "push", "-q", "-f", "origin", `feat/${n}-${slices[n]}`); return git(worktrees[n], "rev-parse", "HEAD"); };
  const passing = () => [{ name: "test-suite", workflow: "Test Suite", state: "SUCCESS", startedAt: at(), event: "pull_request" }, { name: "packages (sparkdown)", workflow: "Test Suite", state: "SKIPPED", startedAt: at(), event: "pull_request" }, { name: "hook-tests", workflow: "Hook Tests", state: "SUCCESS", startedAt: at() }];
  const openPr = (n, head) => { gh.pulls.set(100 + n, { number: 100 + n, state: "OPEN", isDraft: false, head, branch: `feat/${n}-${slices[n]}`, base: "main", mergeable: "MERGEABLE", mergeState: "CLEAN", mergeCommit: null, closes: [n], checks: passing(), approvedHead: head }); gh.comments.set(100 + n, gh.comments.get(100 + n) ?? []); };
  const setHead = (n, head, checks = passing(), approvedHead = head) => Object.assign(gh.pulls.get(100 + n), { head, checks, approvedHead });
  const journal = (pr, round, reviewerId, planned, { head, pending = [], completed = {}, exited = true, finished = true, attempt = 1 } = {}) => {
    const dir = path.join(`${src}.review-jobs`, `pr-${pr}`, `round-${round}`, `launch-${reviewerId}-${attempt}`);
    fs.mkdirSync(dir, { recursive: true });
    if (!(gh.comments.get(pr) ?? []).some((x) => x.body.startsWith(`### Review round ${round} state`))) post(pr, `### Review round ${round} state\n\nplanned: ${planned.join(", ")}`);
    const launchedAt = at();
    const report = exited ? post(pr, `### Adversarial review: ${reviewerId}\n\nRound ${round} report on ${head}.`) : null;
    const rows = [
      { time: launchedAt, event: "coordinator", pid: 1 },
      { time: launchedAt, event: "launching", index: 0, step: reviewerId, role: "review", round, reviewerId, attempt, plannedReviewers: planned },
      { time: launchedAt, event: "running", index: 0, step: reviewerId, pid: 2, head },
      ...(exited ? [{ time: at(), event: "exited", index: 0, step: reviewerId, code: 0, signal: null }] : []),
      ...(exited ? [{ time: at(), event: "completed", index: 0, step: reviewerId, reviewerId, attempt, head, commentIds: [report.id], completedRound: round, reviewedHead: head, plannedRoundReviewers: planned, pendingReviewers: pending, completedRoundReviewers: completed, completedRoundReviews: Object.keys(completed).length }] : []),
      ...(finished ? [{ time: at(), event: "finished" }] : []),
    ];
    fs.writeFileSync(path.join(dir, "journal.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ pr, journal: path.join(dir, "journal.jsonl"), steps: { [reviewerId]: { role: "review", round, reviewers: planned, reviewerId } } }));
    return { dir, report };
  };
  const reviewed = (pr, round, head) => { const j = journal(pr, round, "undirected", ["undirected"], { head, completed: { undirected: 1 } }); post(pr, `### Adjudication of review ${j.report.id}\n\nEvery finding accepted and fixed, or rejected with evidence.`); return j; };
  const report = (n, reviewedHead, findings = "None") => change((r) => run.result(r, { ticket: n, report: write(`report-${n}-${clock}.json`, { model: "gpt-6.2-sol", effort: "high", permissionMode: null, pr: 100 + n, reviewedHead, rounds: { "claude-opus-5-5": 1 }, findings, verification: "red/green regression and tooling checks", ci: "all passed", filed: "None", next: "await the coordinator's merge" }) }));
  const snapshotFile = (s = snapshotNow()) => write(`snapshot-${clock}.json`, s);
  const gate = (n, rec = record(), facts) => {
    const pr = 100 + n, g = gitOf(src);
    return ig.admission(rec, { ticket: n, pr, snapshot: snapshotNow(), facts: facts ?? ig.gatherFacts({ record: rec, pr, client, git: g }), git: g });
  };
  const blocked = (result, pattern, why) => assert.ok(!result.admitted && result.blockers.some((b) => pattern.test(b)), `${why}: ${result.blockers.join(" | ")}`);
  const INTERNAL = "acme/widgets-internal";
  const threadGate = (n, onTicket) => {
    const rec = { ...record(), ticketsRepository: INTERNAL }, pr = 100 + n, g = gitOf(src), asked = [];
    const routed = { ...client, comments: (m, ticket) => { asked.push([m, ticket]); return ticket === undefined ? client.comments(m) : ticket === n && onTicket ? client.comments(pr) : []; } };
    return { result: ig.admission(rec, { ticket: n, pr, snapshot: snapshotNow(), facts: ig.gatherFacts({ record: rec, ticket: n, pr, client: routed, git: g }), git: g }), asked };
  };
  const merge = (n, file = recordFile, coordinator = "local_coord", dir = src, afterIntent = () => cp.ensureSaved(file, { coordinator, github: statusGithub, host: dir === src ? SRC : DST })) => ig.mergeAdmitted(file, { coordinator, expectRevision: run.readRecord(file).revision, ticket: n, pr: 100 + n, takeSnapshot: () => snapshotNow(dir), readScope: () => scopeNow(dir), client, git: gitOf(dir), afterIntent });

  startBranch(41);
  commitIn(worktrees[41], "alpha.txt", "alpha\n", "feat: alpha (#41)");
  let h41 = push(41);
  openPr(41, h41);
  reviewed(141, 1, h41);
  report(41, h41);
  let g41 = gate(41);
  trace("gate-41-normal", g41);
  assert.deepEqual(g41.blockers, [], "a reviewed head with passed CI, current main, every reviewer exited and nothing outstanding is admitted");
  assert.deepEqual([g41.admitted, g41.disposition, g41.reviewedHead, g41.mergedSince], [true, "reviewed", h41, []]);
  assert.deepEqual(g41.checks.map((c) => [c.name, c.result, c.required]), [["test-suite", "passed", true], ["packages (sparkdown)", "skipped", false], ["hook-tests", "passed", false]], "a skipped package job is reported as skipped, not as a check that ran");
  {
    const facts = ig.gatherFacts({ record: record(), pr: 141, client, git: gitOf(src) });
    for (const completion of ["historical", "delivered", "unfinished"]) {
      const snapshot = snapshotNow();
      snapshot.tickets.push({
        number: 49, state: completion === "unfinished" ? "open" : "closed", stateReason: "completed", closedAt: completion === "historical" ? "2020-01-01T00:00:00Z" : "2030-01-01T00:00:00Z",
        deliveredBy: { ticket: 41, via: "sub-issue", pr: null }, delivered: completion === "delivered", prs: [], worktrees: [],
        blockers: [{ number: 900, state: "closed", delivered: false }],
      });
      const result = ig.admission(record(), { ticket: 41, pr: 141, snapshot, facts, git: gitOf(src) });
      if (completion === "unfinished") blocked(result, /#49 is blocked by #900/, "an unfinished delivered Bug's external blocker still holds its Task");
      else assert.equal(result.admitted, true, `${completion} child dependencies do not block an otherwise admissible Task: ${result.blockers.join(" | ")}`);
      const changed = structuredClone(snapshot);
      changed.tickets.find((t) => t.number === 49).blockers = [{ number: 901, state: "open", delivered: false }];
      if (completion === "unfinished") assert.notDeepEqual(ig.mergeScope(snapshot, 41, record()), ig.mergeScope(changed, 41, record()), "unfinished child dependencies remain final-check premises");
      else assert.deepEqual(ig.mergeScope(snapshot, 41, record()), ig.mergeScope(changed, 41, record()), `${completion} child dependencies are excluded from the final comparison`);
    }
    const recordedAt = "2030-01-01T00:00:00Z";
    const recordedSnapshot = snapshotNow();
    recordedSnapshot.tickets.push({ number: 49, state: "closed", stateReason: "completed", closedAt: recordedAt, deliveredBy: { ticket: 41, via: "sub-issue", pr: null }, delivered: false, prs: [], worktrees: [], blockers: [] });
    const withDelivery = (extra = {}) => { const r = structuredClone(record()); r.tickets[49] = { delivery: { closedAt: recordedAt, time: "2030-01-02T00:00:00Z", evidence: "https://example.invalid/49", maintainerRequest: { request: 1 } }, history: [], results: [], ...extra }; return r; };
    blocked(ig.admission(withDelivery({ owner: { route: "claude-cli", handle: { kind: "process", pid: 1, host: os.hostname() } } }), { ticket: 41, pr: 141, snapshot: recordedSnapshot, facts, git: gitOf(src) }), /#49, delivered by #41, still holds a writer/, "a recorded delivery's held writer still blocks the carrying PR's merge");
    blocked(ig.admission(withDelivery({ pending: { operation: "dispatch", launchId: "L49", route: "claude-cli", host: os.hostname() } }), { ticket: 41, pr: 141, snapshot: recordedSnapshot, facts, git: gitOf(src) }), /#49, delivered by #41, still holds a writer/, "and so does its pending start");
    const settled = ig.admission(withDelivery(), { ticket: 41, pr: 141, snapshot: recordedSnapshot, facts, git: gitOf(src) });
    assert.ok(!settled.blockers.some((b) => /#49/.test(b)), `a settled recorded delivery adds no blocker: ${settled.blockers.join(" | ")}`);
  }
  const split41 = threadGate(41, true);
  assert.deepEqual([split41.result.blockers, split41.asked], [[], [[141, 41]]], "the gate asks for PR #141's review thread on ticket #41 and admits the head from it");
  blocked(threadGate(41, false).result, new RegExp(`report \\d+ \\(round 1, undirected\\) is not on review thread ${INTERNAL}#41`), "a report left on the PR alone, once tickets live apart");
  gh.pulls.get(141).closes = [];
  blocked(threadGate(41, true).result, new RegExp(`does not close ${INTERNAL}#41 \\(its body has no Closes ${INTERNAL}#41\\)`), "a PR whose closing references name no internal ticket");
  gh.pulls.get(141).closes = [41];
  {
    const ref = (slug, number) => ({ number, repository: { name: slug.split("/")[1], owner: { login: slug.split("/")[0] } } });
    const calls = [];
    const exec = (cmd, args) => {
      calls.push(`${cmd} ${args.join(" ")}`);
      if (args[0] === "pr") return JSON.stringify({ state: "OPEN", isDraft: false, headRefOid: "h", headRefName: "feat/41-alpha", baseRefName: "main", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", mergeCommit: null, closingIssuesReferences: [ref(REPO, 41), ref(INTERNAL, 43), ref("acme/other", 41), { number: 42 }], statusCheckRollup: [] });
      if (args[0] === "run") return "[]";
      if (args.includes("--slurp")) return "[[]]";
      if (/protection/.test(args.at(-1))) throw Object.assign(new Error("HTTP 404"), { stderr: "HTTP 404" });
      return JSON.stringify({ id: 9, state: "open", title: "t", body: "b", html_url: "u" });
    };
    const spawn = (cmd, args) => { calls.push(`${cmd} ${args.join(" ")}`); return { status: 0, stdout: "", stderr: "" }; };
    const exercise = (names) => {
      calls.length = 0;
      const c = ig.integrationClient(names, src, { exec, spawn });
      const closes = c.pull(141).closes;
      c.comments(141, 41); c.comments(ISSUE); c.protection("main"); c.mainRuns("main"); c.merge(141, "h"); c.issue(ISSUE); c.createComment(ISSUE, "report"); c.getComment(9); c.closeIssue(ISSUE);
      return { closes, calls: [...calls] };
    };
    const one = exercise({ repository: REPO }), split = exercise({ repository: REPO, ticketsRepository: INTERNAL });
    {
      const rollup = [{ name: "test-suite", workflowName: "Test Suite", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/71/job/1" }, { name: "test-suite", workflowName: "Test Suite", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/72/job/2" }, { name: "hook-tests", workflowName: "Hook Tests", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/80/job/3" }, { context: "legacy", state: "SUCCESS" }, { context: "test-suite", state: "SUCCESS" }, { name: "test-suite", workflowName: "Test Suite", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/73/job/4" }, { name: "test-suite", workflowName: "Test Suite", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/74/job/5" }, { name: "test-suite", workflowName: "Test Suite", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/75/job/6" }];
      const runReads = [];
      const suitePath = ".github/workflows/test-suite.yml";
      const runsById = { 71: { event: "pull_request", head_sha: "h", path: suitePath, pull_requests: [{ number: 141 }] }, 72: { event: "workflow_dispatch", head_sha: "h", path: suitePath, pull_requests: [] }, 73: { event: "pull_request", head_sha: "h", path: suitePath, pull_requests: [{ number: 999 }] }, 74: { event: "pull_request", head_sha: "older", path: suitePath, pull_requests: [{ number: 141 }] }, 75: { event: "pull_request", head_sha: "h", path: ".github/workflows/other.yml", pull_requests: [{ number: 141 }] } };
      const mapped = (reviews) => ig.integrationClient({ repository: REPO }, src, { approver: APPROVER, spawn, exec: (cmd, args) => {
        if (args[0] === "pr") return JSON.stringify({ state: "OPEN", isDraft: false, headRefOid: "h", headRefName: "feat/41-alpha", baseRefName: "main", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", mergeCommit: null, closingIssuesReferences: [], statusCheckRollup: rollup });
        const runRead = /^repos\/acme\/widgets\/actions\/runs\/(\d+)$/.exec(args[1] ?? "");
        if (runRead) { runReads.push(Number(runRead[1])); return JSON.stringify({ id: Number(runRead[1]), ...runsById[runRead[1]] }); }
        return JSON.stringify([reviews]);
      } }).pull(141);
      const seen = mapped([{ id: 1, user: { login: APPROVER }, state: "APPROVED", commit_id: "h" }]);
      assert.deepEqual(runReads, [71, 72, 73, 74, 75], "each Test Suite run a check names is read once, by its id, and no other workflow's run is read");
      assert.deepEqual(seen.checks.map((c) => [c.event ?? null, c.runHead ?? null, c.runPrs ?? null]), [["pull_request", "h", [141]], ["workflow_dispatch", "h", []], [null, null, null], [null, null, null], [null, null, null], ["pull_request", "h", [999]], ["pull_request", "older", [141]], ["pull_request", "h", [141]]], "each Test Suite check carries the event, commit and pull requests of the run its details link names");
      assert.deepEqual(seen.checks.filter((c) => c.workflow === "Test Suite").map((c) => c.runPath), [suitePath, suitePath, suitePath, suitePath, ".github/workflows/other.yml"], "and the workflow file of that run");
      assert.deepEqual(countedChecks(seen.checks, { pr: 141, head: "h" }).map((c) => [c.workflow, c.name]), [["Test Suite", "test-suite"], ["Hook Tests", "hook-tests"], [null, "legacy"]], "only the Test Suite's own pull_request run of this head and PR counts, and a same-name status or another workflow file's run named Test Suite never does; other checks are unaffected");
      assert.deepEqual(suiteGate(seen.checks, { pr: 141, head: "h" }), { result: "passed", state: "SUCCESS" });
      assert.deepEqual(suiteGate(seen.checks, { pr: 142, head: "h" }), { result: "missing", state: null }, "another PR's run is not this PR's gate");
      assert.equal(seen.approved, true, "an approval by the App of the head is read from the PR's reviews");
      assert.equal(mapped([{ id: 1, user: { login: APPROVER }, state: "APPROVED", commit_id: "older" }]).approved, false, "an approval of an older head is none");
      assert.equal(mapped([{ id: 1, user: { login: "someone" }, state: "APPROVED", commit_id: "h" }]).approved, false, "another account's approval is none");
      const guardCalls = [];
      const guard = ig.integrationClient({ repository: REPO }, src, { approver: APPROVER, spawn, exec: (cmd, args) => { guardCalls.push(`${cmd} ${args.join(" ")}`); return args[0] === "pr" ? JSON.stringify({ state: "OPEN", isDraft: false, headRefOid: "h", statusCheckRollup: rollup }) : JSON.stringify([[{ id: 1, user: { login: APPROVER }, state: "APPROVED", commit_id: "h" }]]); } }).approval(141);
      assert.deepEqual(guard, { state: "OPEN", isDraft: false, head: "h", approved: true });
      assert.deepEqual(guardCalls, [`gh pr view 141 --repo ${REPO} --json state,isDraft,headRefOid`, `gh api --paginate --slurp repos/${REPO}/pulls/141/reviews?per_page=100`], "the read right before the merge call is the pull request's state and then its reviews, with no Actions read after them");
    }
    assert.deepEqual(one.closes, [41, 43, 41, 42], "with one repository closing references count by number, as before");
    assert.deepEqual(split.closes, [43], "with tickets apart only the tickets repository's references close a ticket: not the code repository's #41, another repository's, or a bare one");
    const pull = [`gh pr view 141 --repo ${REPO} --json state,isDraft,headRefOid,headRefName,baseRefName,mergeable,mergeStateStatus,mergeCommit,closingIssuesReferences,statusCheckRollup`, `gh api --paginate --slurp repos/${REPO}/pulls/141/reviews?per_page=100`];
    const shared = [`gh api repos/${REPO}/branches/main/protection/required_status_checks`, `gh api --paginate --slurp repos/${REPO}/rules/branches/main`, `gh run list --repo ${REPO} --workflow test-suite.yml --branch main --event push --limit 10 --json databaseId,headSha,status,conclusion,createdAt,url`, `gh ${ig.mergeArgs(REPO, 141, "h").join(" ")}`];
    const ticketsCalls = (t) => [`gh api repos/${t}/issues/${ISSUE}`, `gh api -X POST repos/${t}/issues/${ISSUE}/comments --input -`, `gh api repos/${t}/issues/comments/9`, `gh api -X PATCH repos/${t}/issues/${ISSUE} -f state=closed -f state_reason=completed`];
    assert.deepEqual(one.calls, [...pull, `gh api --paginate --slurp repos/${REPO}/issues/141/comments`, `gh api --paginate --slurp repos/${REPO}/issues/${ISSUE}/comments`, ...shared, ...ticketsCalls(REPO)], "with one repository every call is today's");
    assert.deepEqual(split.calls, [...pull, `gh api --paginate --slurp repos/${INTERNAL}/issues/41/comments`, `gh api --paginate --slurp repos/${INTERNAL}/issues/${ISSUE}/comments`, ...shared, ...ticketsCalls(INTERNAL)], "with tickets apart the review thread, the parent issue and its closure are on the tickets repository, and the merge stays on the code repository");
  }

  blocked(gate(41, { ...record(), invocation: { ...record().invocation, merging: "maintainer" }, authority: run.authorityFor("maintainer") }), /the run records that the maintainer merges \(merging maintainer\)/, "stop-at-ready disables merging");
  blocked(gate(41, { ...record(), invocation: { text: invocation } }), /the run records that the maintainer merges \(merging not recorded\)/, "a record without the decision does not merge");
  blocked(gate(41, { ...record(), authority: { ...record().authority, merge: "the maintainer merges ready PRs" } }), /does not let the coordinator merge/, "a record made under another grant does not merge");
  for (const text of ["Use orchestrate-issues for #40, but stop at ready PRs.", "Use orchestrate-issues for #40 --stop-at-ready."]) blocked(gate(41, { ...record(), invocation: { text, merging: "coordinator" } }), /does not let the coordinator merge/, `a request to stop at ready never merges, whatever decision sits beside it: ${text}`);
  blocked(gate(41, { ...record(), checkpoints: undefined }), /checkpoints are not enabled for this run/, "no merge without a durable intent");
  blocked(gate(41, { ...record(), invocation: { text: "Can you explain how orchestrate-issues merges PRs?" } }), /does not name orchestrate-issues and issue 40 /, "a discussion of the skill grants nothing");
  {
    const delivered = snapshotNow();
    delivered.tickets = delivered.tickets.map((t) => (t.number === 41 ? { ...t, deliveredBy: { ticket: 42, via: "pr", pr: 142 } } : t));
    blocked(ig.admission(record(), { ticket: 41, pr: 141, snapshot: delivered, facts: ig.gatherFacts({ record: record(), pr: 141, client, git: gitOf(src) }), git: gitOf(src) }), /#41 is delivered by #42's PR; the merge is #42's/, "a delivered ticket is merged through its slice");
  }
  const selfWritten = structuredClone(record());
  selfWritten.tickets[41].history.push({ owner: { handle: { kind: "session", id: "local_coord" } }, released: "x" });
  blocked(gate(41, selfWritten), /local_coord wrote for #41, and a writer never merges its own work/, "a coordinator that wrote for the ticket");
  const cliDir = path.join(tmp, "cli-launch-41");
  fs.mkdirSync(cliDir, { recursive: true });
  fs.writeFileSync(path.join(cliDir, "out.jsonl"), `${JSON.stringify({ type: "system", subtype: "init", session_id: "6f1e2d3c-4b5a-4968-8778-9a8b7c6d5e4f" })}\n`);
  const cliWritten = structuredClone(record());
  cliWritten.tickets[41].history.push({ owner: { route: "claude-cli", handle: { kind: "process", pid: null, launchDir: cliDir } }, released: "x" });
  cliWritten.coordinator.session = "local_6f1e2d3c-4b5a-4968-8778-9a8b7c6d5e4f";
  blocked(gate(41, cliWritten), /local_6f1e2d3c-4b5a-4968-8778-9a8b7c6d5e4f wrote for #41, and a writer never merges its own work/, "a coordinator whose session was the ticket's CLI writer, opened in the app");
  const unknownWriter = structuredClone(record());
  unknownWriter.tickets[41].history.push({ owner: { route: "claude-cli", handle: { kind: "process", pid: 4242, start: "1" } }, released: "x" });
  blocked(gate(41, unknownWriter), /#41's writer process 4242 has no recorded session and no stream was recorded for it, so whether its session wrote for the ticket is unknown/, "a writer whose session is unknown never counts as not having written");
  assert.throws(() => ig.mergeAdmitted(recordFile, { coordinator: "local_w41", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src) }), /coordinated by local_coord; local_w41 may not merge/, "a writer session cannot use the coordinator's exception");
  {
    const filedGate = (rec) => ig.admission(rec, { ticket: 41, pr: 141, snapshot: snapshotNow(), facts: ig.gatherFacts({ record: rec, ticket: 41, pr: 141, client, git: gitOf(src) }), git: gitOf(src) });
    gh.issues.set(48, { state: "open", title: "the proper fix", body: "" });
    const withFiled = structuredClone(record());
    run.filed(withFiled, { filed: 48, ticket: 41, pr: 141, source: "PR #141's report, Notes for reviewers" });
    run.triage(withFiled, { filed: 48, outcome: "completes", slice: 41, reason: "it removes the guard PR #141 adds" });
    const held = filedGate(withFiled);
    blocked(held, /^#48, filed during the run, completes #41's fix \(it removes the guard PR #141 adds\) and is open, but PR #141 does not close it/, "an open completing ticket the PR does not close");
    assert.equal(held.blockers.length, 1, `nothing else holds the head: ${held.blockers.join(" | ")}`);
    gh.pulls.get(141).closes = [41, 48];
    assert.deepEqual(filedGate(withFiled).blockers, [], "a PR that closes the completing ticket delivers it");
    gh.pulls.get(141).closes = [41];
    gh.issues.get(48).state = "closed";
    assert.deepEqual(filedGate(withFiled).blockers, [], "a closed completing ticket holds nothing");
    gh.issues.get(48).state = "open";
    const legacyRaised = structuredClone(withFiled);
    legacyRaised.filed[48].outcome = { kind: "maintainer", question: "Does the proper fix change agreed behavior?", slice: 41, time: "2026-11-01T00:00:00.000Z" };
    blocked(filedGate(legacyRaised), /^#48, filed during the run, waits on the maintainer's answer to "Does the proper fix change agreed behavior\?", and the PR holds until it is recorded/, "a record written before requests still holds its slice on the old question");
    const asked48 = { number: 9048, url: "https://github.com/acme/widgets/issues/9048", title: "Does the proper fix change agreed behavior? (#48)", kind: "decision", question: "Does the proper fix change agreed behavior?", owner: `orchestrate-issues #${ISSUE}`, tickets: [48], holding: 48, holds: true, state: "waiting", answered: false, recorded: false, words: [] };
    const raised = structuredClone(withFiled);
    run.triage(raised, { filed: 48, outcome: "maintainer", question: "Does the proper fix change agreed behavior?", slice: 41, maintainerRequest: asked48 });
    blocked(filedGate(raised), /^#48, filed during the run, waits on the maintainer's answer to "Does the proper fix change agreed behavior\?" in maintainer request #9048 \(https:\/\/github\.com\/acme\/widgets\/issues\/9048\), and the PR holds until it is recorded/, "a ticket raised with the maintainer holds its slice, and the gate names the request");
    gh.pulls.get(141).closes = [41, 48];
    blocked(filedGate(raised), /^#48, filed during the run, waits on the maintainer's answer/, "a closing reference does not answer the maintainer's question");
    gh.issues.get(48).state = "closed";
    blocked(filedGate(raised), /^#48, filed during the run, waits on the maintainer's answer/, "nor does the ticket's closure");
    gh.issues.get(48).state = "open";
    gh.pulls.get(141).closes = [41];
    run.interim(raised, { filed: 48, maintainerRequest: { ...asked48, state: "answered", answered: true, recorded: true, closed: { at: "2026-11-13T16:10:05Z", by: "maintainer", reason: "completed" }, words: [{ url: "https://github.com/acme/widgets/issues/9048#issuecomment-1", at: "2026-11-13T16:09:00Z", body: "Merge the narrow fix as an interim." }] } });
    assert.deepEqual(filedGate(raised).blockers, [], "the maintainer's interim decision admits the head");
    assert.deepEqual(filedGate(record()).blockers, [], "the record as it is holds no filed ticket");
    gh.issues.delete(48);
  }

  for (const [state, pattern] of [["IN_PROGRESS", /still pending .* a merge may not/], ["FAILURE", /test-suite concluded FAILURE/], ["CANCELLED", /test-suite concluded CANCELLED/], ["SKIPPED", /required check Test Suite \/ test-suite was skipped/]]) {
    setHead(41, h41, passing().map((c) => (c.name === "test-suite" ? { ...c, state } : c)));
    blocked(gate(41), pattern, `required CI ${state}`);
  }
  setHead(41, h41, []);
  blocked(gate(41), /no CI check has run/, "no CI at all");
  setHead(41, h41, [...passing(), { name: "test-suite", workflow: "Test Suite", state: "FAILURE", startedAt: "2026-10-12T00:00:00Z", event: "pull_request" }]);
  assert.ok(gate(41).admitted, "an earlier failed run of a check that later passed does not count");
  gh.protection.required = ["typecheck"];
  blocked(gate(41), /required check typecheck has not run/, "a check branch protection requires");
  gh.protection.required = [];
  setHead(41, h41);

  const dispatched = (state, startedAt = at()) => ({ name: "test-suite", workflow: "Test Suite", state, startedAt, event: "workflow_dispatch" });
  setHead(41, h41, [...passing().filter((c) => c.workflow !== "Test Suite"), dispatched("SUCCESS")]);
  blocked(gate(41), /required check test-suite has not run on/, "a head whose only green Test Suite run was dispatched has no run of its own");
  blocked(gate(41), /only the PR's own Test Suite run counts, a pull_request run of [0-9a-f]{40} that names PR #141, and the checks here come from a workflow_dispatch run; a dispatched run informs its writer but never stands in/, "the refusal names the dispatched run");
  setHead(41, h41, [...passing().filter((c) => c.workflow !== "Test Suite"), { ...dispatched("SUCCESS"), event: null }]);
  blocked(gate(41), /checks here come from a run whose event could not be read/, "a Test Suite run whose event could not be read does not count");
  setHead(41, h41, [...passing(), dispatched("FAILURE")]);
  assert.ok(gate(41).admitted, "a later dispatched run neither stands in for the PR's own green run nor overrides it");
  setHead(41, h41, [...passing(), { name: "test-suite", workflow: "Test Suite", state: "FAILURE", startedAt: at(), runUnread: true, event: null, runHead: null, runPath: null, runPrs: [] }]);
  blocked(gate(41), /a Test Suite run in PR #141's checks could not be read, so it may be the PR's own run of [0-9a-f]{40} and newer than any run that passed/, "a run that cannot be read holds the gate even beside the PR's own green run");
  const nonSuite = passing().filter((c) => c.workflow !== "Test Suite");
  setHead(41, h41, [...nonSuite, { name: "test-suite", workflow: null, state: "SUCCESS", startedAt: at() }]);
  blocked(gate(41), /required check test-suite has not run on/, "a same-name commit status does not satisfy the Test Suite gate");
  blocked(gate(41), /checks here come from a test-suite check from a status outside GitHub Actions/, "the refusal names the status");
  setHead(41, h41, [...nonSuite, { name: "test-suite", workflow: "Other Workflow", state: "SUCCESS", startedAt: at() }]);
  blocked(gate(41), /required check test-suite has not run on .*|a test-suite check from the Other Workflow workflow/, "a same-name job of another workflow does not satisfy the gate");
  setHead(41, h41, [...nonSuite, { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", startedAt: at(), event: "pull_request", runHead: h41, runPath: ".github/workflows/test-suite.yml", runPrs: [999] }]);
  blocked(gate(41), /a run of pull request #999, not #141/, "another pull request's run of the same head does not count");
  setHead(41, h41, [...nonSuite, { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", startedAt: at(), event: "pull_request", runHead: "0".repeat(40), runPath: ".github/workflows/test-suite.yml", runPrs: [141] }]);
  blocked(gate(41), /a run of 0{40}/, "a run of another commit does not count");
  setHead(41, h41, [...nonSuite, { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", startedAt: at(), event: "pull_request", runHead: h41, runPath: ".github/workflows/other.yml", runPrs: [141] }]);
  blocked(gate(41), /a run of \.github\/workflows\/other\.yml, not \.github\/workflows\/test-suite\.yml/, "another workflow file whose display name is Test Suite does not count");
  setHead(41, h41, [...passing(), { name: "packages (sparkdown)", workflow: "Test Suite", state: "FAILURE", startedAt: "2026-10-12T00:00:00Z", event: "pull_request" }]);
  assert.ok(gate(41).admitted, "a package job that failed in an earlier ready run and was skipped by a later one does not hold the merge once the later gate passed");
  setHead(41, h41);

  Object.assign(gh.pulls.get(141), { isDraft: true });
  blocked(gate(41), /is a draft; it merges only once it is ready and approved at its head/, "a draft");
  Object.assign(gh.pulls.get(141), { isDraft: false, approvedHead: undefined });
  assert.equal(APPROVER, "impower-agents[bot]");
  blocked(gate(41), /PR #141 is ready but carries no approval of its head [0-9a-f]{40} by impower-agents\[bot\], so it is still under review or unfinished/, "a ready, unapproved head");
  Object.assign(gh.pulls.get(141), { approvedHead: "0".repeat(40) });
  blocked(gate(41), /is ready but carries no approval of its head/, "an approval of an older head is read as none");
  Object.assign(gh.pulls.get(141), { approvedHead: h41 });
  assert.ok(gate(41).admitted, "an approval of the head admits it");
  Object.assign(gh.pulls.get(141), { isDraft: false, closes: [] });
  blocked(gate(41), /does not close #41/, "a PR without Closes");
  Object.assign(gh.pulls.get(141), { closes: [41], mergeState: "BLOCKED" });
  blocked(gate(41), /blocked \(BLOCKED\).*never bypassed/, "branch protection blocks it");
  Object.assign(gh.pulls.get(141), { mergeState: "UNKNOWN" });
  blocked(gate(41), /has not settled whether the PR can merge/, "mergeability not computed yet");
  Object.assign(gh.pulls.get(141), { mergeState: "CLEAN" });
  gh.protection.mergeQueue = true;
  blocked(gate(41), /requires a merge queue/, "a merge queue is honoured, not bypassed");
  gh.protection.mergeQueue = false;

  const live = journal(141, 2, "undirected", ["undirected"], { head: h41, exited: false, finished: false });
  blocked(gate(41), /launcher has not finished/, "a reviewer that may still run");
  fs.rmSync(live.dir, { recursive: true });
  gh.comments.set(141, gh.comments.get(141).filter((c) => !c.body.startsWith("### Review round 2")));
  const unadjudicated = journal(141, 2, "undirected", ["undirected"], { head: h41, completed: { undirected: 1 } });
  blocked(gate(41), new RegExp(`report ${unadjudicated.report.id} .* has no adjudication`), "an unadjudicated report");
  post(141, `### Adjudication of review ${unadjudicated.report.id}\n\nNo findings.`);
  report(41, h41, "one material verification gap: the Windows path was not exercised");
  blocked(gate(41), /outstanding findings or verification gaps/, "a material verification gap");
  report(41, h41);
  const noReport = structuredClone(record());
  noReport.tickets[41].results = [];
  blocked(gate(41, noReport), /holds no writer report for PR #141/, "no writer report");
  assert.ok(gate(41).admitted);

  const mainBefore = git(src, "rev-parse", "origin/main");
  const mainAfter = advanceMain("other.txt", "another PR\n", "feat: another PR");
  g41 = gate(41);
  assert.deepEqual([g41.admitted, g41.containsMain, g41.ciMain, g41.originMain], [true, false, mainBefore, mainAfter], `a head behind main is admitted and the main its CI covered is named: ${g41.blockers.join(" | ")}`);
  const mainRun = (more) => ({ id: 1, headSha: mainAfter, status: "completed", conclusion: "success", createdAt: at(), url: "https://github.com/x/y/actions/runs/1", ...more });
  gh.mainRuns = [mainRun({ conclusion: "failure" })];
  blocked(gate(41), /main's own CI is red: the latest completed push run of Test Suite on main concluded failure at .*; only a PR that repairs it merges on a red main, and this one does not: head [0-9a-f]{9} does not contain/, "a red main");
  gh.mainRuns = [mainRun({ conclusion: "failure" }), mainRun({ id: 2, conclusion: "cancelled" })];
  blocked(gate(41), /main's own CI is red/, "a cancelled newer run does not clear a red main");
  gh.mainRuns = [mainRun({ conclusion: "failure" }), mainRun({ id: 2 })];
  assert.deepEqual([gate(41).admitted, gate(41).mainCi.verdict], [true, "green"], "a later green run clears it");
  gh.mainRuns = [mainRun({ id: 3, status: "in_progress", conclusion: "" })];
  assert.deepEqual([gate(41).admitted, gate(41).mainCi.verdict], [true, "none"], "a pending run on the newest main does not hold the gate");
  gh.mainRunsFail = "HTTP 502 while listing runs";
  assert.deepEqual([gate(41).admitted, gate(41).mainCi.verdict], [true, "none"], "unreadable runs do not hold the gate");
  gh.mainRunsFail = null;
  gh.mainRuns = [mainRun()];
  git(worktrees[41], "fetch", "-q", "origin");
  git(worktrees[41], "merge", "-q", "--no-edit", "origin/main");
  const h41m = push(41);
  setHead(41, h41m);
  g41 = gate(41);
  trace("gate-41-after-main-merge", g41);
  assert.deepEqual([g41.admitted, g41.disposition, g41.reviewedHead, g41.mergedSince, g41.containsMain, g41.ciMain], [true, "reviewed", h41, [h41m], true, mainAfter], "a clean merge of main on the reviewed head is admitted, and named");
  {
    const failedJob = { name: "packages (sparkdown)", conclusion: "failure" };
    gh.mainRuns = [mainRun({ conclusion: "failure" })];
    gh.mainRunJobs = [failedJob, { name: "test-suite", conclusion: "failure" }, { name: "hook-tests", conclusion: "success" }];
    blocked(gate(41), /main's own CI is red.*job packages \(sparkdown\) was skipped on/, "a head that contains the red commit but skipped the failing job does not repair it");
    setHead(41, h41m, passing().map((c) => (c.name === "packages (sparkdown)" ? { ...c, state: "SUCCESS" } : c)));
    g41 = gate(41);
    assert.deepEqual([g41.admitted, g41.mainCi.verdict, g41.mainCi.repair], [true, "red", true], `a head that contains the red commit and passes every job main failed repairs it: ${g41.blockers.join(" | ")}`);
    gh.mainRunJobs = [];
    blocked(gate(41), /main's own CI is red.*no failed job of run 1 could be read/, "a red run without a failed job read holds the gate");
    gh.mainRunJobsFail = "HTTP 502 while reading jobs";
    blocked(gate(41), /main's own CI is red.*HTTP 502 while reading jobs/, "unreadable jobs of the red run hold the gate");
    gh.mainRunJobsFail = null;
    gh.mainRunJobs = [failedJob];
    gh.mainRuns = [mainRun({ conclusion: "failure", headSha: "f".repeat(40) })];
    blocked(gate(41), /main's own CI is red.*does not contain f{9}/, "a head without the red commit stays held");
    gh.mainRuns = [mainRun()];
    gh.mainRunJobs = null;
    setHead(41, h41m);
  }
  git(worktrees[41], "commit", "-q", "--allow-empty", "-m", "ci: rebuild the merge");
  const h41e = push(41);
  setHead(41, h41e);
  g41 = gate(41);
  assert.deepEqual([g41.admitted, g41.disposition, g41.reviewedHead, g41.mergedSince], [true, "reviewed", h41, [h41e, h41m]], `an empty commit on a clean merge of the reviewed head is admitted as reviewed: ${g41.blockers.join(" | ")}`);
  const h41x = commitIn(worktrees[41], "README.md", "after the empty commit\n", "fix: a tail change");
  git(worktrees[41], "commit", "-q", "--allow-empty", "-m", "ci: rebuild again");
  setHead(41, push(41));
  blocked(gate(41), new RegExp(`not the last independently reviewed head ${h41}.*unreviewed after it: .*${h41x.slice(0, 9)} fix: a tail change`), "a file change between empty commits");
  git(worktrees[41], "reset", "-q", "--hard", h41e);
  setHead(41, push(41));

  change((r) => run.release(r, { ticket: 41, observations: { sessions: { local_w41: { state: "archived" } } }, evidence: "the writer's session ended", host: SRC }));
  p = plan();
  assert.deepEqual([actions(p)[41], actions(p)[42]], ["merge-gate", "wait-dependency"]);
  const stopPlan = plan(run.readRecord(stopRecordFile));
  assert.deepEqual([actions(stopPlan)[41], actions(stopPlan)[42]], ["await-maintainer", "wait-dependency"], "stop-at-ready leaves the merge to the maintainer and the dependent waiting");
  assert.match(stopPlan.tickets.find((t) => t.number === 41).reason, /is ready and approved at [0-9a-f]{40}.*; the invocation stops at finished pull requests, so the maintainer merges it/);
  assert.match(stopPlan.remaining.join(" "), /wait for the maintainer to merge them/);

  let callsBeforeSave = gh.mergeCalls.length;
  assert.throws(() => ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src), afterIntent: () => { throw new Error("the remote is unreachable"); } }), /the remote is unreachable/);
  assert.equal(gh.mergeCalls.length, callsBeforeSave, "no merge call without a saved intent");
  assert.deepEqual([record().operations.at(-1).state, record().operations.at(-1).evidence], ["failed", "not run: the remote is unreachable"]);
  const opsBeforeAwaited = record().operations.length;
  const awaitedElsewhere = ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, expectHead: "0".repeat(40), takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src) });
  assert.deepEqual([awaitedElsewhere.admitted, gh.mergeCalls.length, record().operations.length], [false, callsBeforeSave, opsBeforeAwaited], "a head other than the one whose checks were awaited records nothing and calls nothing");
  assert.match(awaitedElsewhere.gate.blockers.join("; "), /the head moved from 0{40}, whose checks were awaited/);
  const unscoped =merge(41, recordFile, "local_coord", src, () => { gh.slices.delete(41); cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); });
  gh.slices.add(41);
  assert.deepEqual([unscoped.merged, unscoped.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], unscoped.evidence);
  assert.match(unscoped.evidence, /not run: #41 is not a sub-issue of issue #40/);
  gh.mode = "refuse";
  const unrelated = merge(41, recordFile, "local_coord", src, () => {
    cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC });
    gh.onComments = () => {
      gh.onComments = null;
      gh.issues.set(49, { state: "open", title: "unrelated Bug", body: "" });
      gh.slices.add(49);
    };
  });
  trace("merge-unrelated-sibling", unrelated);
  assert.equal(gh.mergeCalls.length, callsBeforeSave + 1, "an unrelated sibling added during the final checks does not void an admitted merge");
  assert.match(unrelated.evidence, /was refused by GitHub/);
  callsBeforeSave = gh.mergeCalls.length;
  gh.slices.delete(49);
  gh.issues.delete(49);
  gh.mode = "ok";
  gh.mode = "refuse";
  const moved = merge(41, recordFile, "local_coord", src, () => { advanceMain("other2.txt", "another PR\n", "feat: a PR merged during the save"); cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); });
  assert.deepEqual([moved.merged, moved.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave + 1], moved.evidence);
  assert.match(moved.evidence, /was refused by GitHub/);
  trace("merge-main-moved-during-save", moved);
  callsBeforeSave = gh.mergeCalls.length;
  git(worktrees[41], "fetch", "-q", "origin");
  git(worktrees[41], "merge", "-q", "--no-edit", "origin/main");
  let h41n = push(41);
  setHead(41, h41n);
  const catchUp = () => { git(worktrees[41], "fetch", "-q", "origin"); git(worktrees[41], "merge", "-q", "--no-edit", "origin/main"); h41n = push(41); setHead(41, h41n); };
  const duringReads = merge(41, recordFile, "local_coord", src, () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); gh.onComments = () => { gh.onComments = null; advanceMain("during-reads.txt", "lands during the gate's reads\n", "feat: a PR merged during the second gate"); }; });
  assert.deepEqual([duringReads.merged, duringReads.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave + 1], duringReads.evidence);
  assert.match(duringReads.evidence, /was refused by GitHub/);
  trace("merge-main-moved-during-reads", duringReads);
  callsBeforeSave = gh.mergeCalls.length;
  catchUp();
  const beforeCall = merge(41, recordFile, "local_coord", src, () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); gh.onFetch = (pr) => { if (pr === undefined) { gh.onFetch = null; advanceMain("before-call.txt", "lands just before the call\n", "feat: a PR merged just before the call"); } }; });
  assert.deepEqual([beforeCall.merged, beforeCall.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave + 1], beforeCall.evidence);
  assert.match(beforeCall.evidence, /was refused by GitHub/);
  trace("merge-main-moved-before-call", beforeCall);
  callsBeforeSave = gh.mergeCalls.length;
  gh.mode = "ok";
  catchUp();
  const disowned = ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src), afterIntent: () => cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }), ownership: () => ["issue #40 has been taken over: checkpoint 99 names coordinator local_other"] });
  assert.deepEqual([disowned.merged, disowned.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], disowned.evidence);
  assert.match(disowned.evidence, /not run: issue #40 has been taken over/);
  let watchAlive = true;
  const watchDied = ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src), afterIntent: () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); watchAlive = false; }, checkWatch: () => { if (!watchAlive) throw new Error("This run's check-in is the watch, and no live watch is observed: the watch exited"); } });
  assert.deepEqual([watchDied.merged, watchDied.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], watchDied.evidence);
  assert.match(watchDied.evidence, /not run: .*no live watch is observed: the watch exited/, "the final gate checks the watch again before the merge call");
  watchAlive = true;
  let armed = false, snapshots = 0;
  const diesLate = ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => { if (armed && ++snapshots === 2) watchAlive = false; return snapshotNow(); }, readScope: () => scopeNow(), client, git: gitOf(src), afterIntent: () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); armed = true; }, checkWatch: () => { if (!watchAlive) throw new Error("This run's check-in is the watch, and no live watch is observed: the watch exited during the final reads"); } });
  assert.deepEqual([diesLate.merged, diesLate.state, gh.mergeCalls.length, snapshots >= 2], [false, "failed", callsBeforeSave, true], diesLate.evidence);
  assert.match(diesLate.evidence, /not run: .*the watch exited during the final reads/, "the watch check follows the final gate's last reads");
  const dismissedBeforeCall = merge(41, recordFile, "local_coord", src, () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); gh.onFetch = (pr) => { if (pr === undefined) { gh.onFetch = null; gh.pulls.get(141).approvedHead = undefined; } }; });
  assert.deepEqual([dismissedBeforeCall.merged, dismissedBeforeCall.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], dismissedBeforeCall.evidence);
  assert.match(dismissedBeforeCall.evidence, /not run: right before the merge call PR #141 was ready without an approval of its head at [0-9a-f]{40}, not ready and approved at [0-9a-f]{40}; nothing was merged/, "an approval dismissed after the final checks read it stops the merge before it is called");
  gh.pulls.get(141).approvedHead = gh.pulls.get(141).head;
  const unreadBeforeCall = merge(41, recordFile, "local_coord", src, () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); gh.approvalFail = "HTTP 502 while reading the PR"; });
  assert.deepEqual([unreadBeforeCall.merged, unreadBeforeCall.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], unreadBeforeCall.evidence);
  assert.match(unreadBeforeCall.evidence, /not run: right before the merge call PR #141's state and approval could not be read \(HTTP 502 while reading the PR\); nothing was merged/, "a last read that fails records a merge that was never called, not an interrupted one");
  const leftDuringOwnership = ig.mergeAdmitted(recordFile, { coordinator: "local_coord", expectRevision: record().revision, ticket: 41, pr: 141, takeSnapshot: () => snapshotNow(), readScope: () => scopeNow(), client, git: gitOf(src), afterIntent: () => cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }), ownership: (r, id) => { gh.slices.delete(41); return ig.remoteOwnership(r, id); } });
  gh.slices.add(41);
  assert.deepEqual([leftDuringOwnership.merged, leftDuringOwnership.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], leftDuringOwnership.evidence);
  assert.match(leftDuringOwnership.evidence, /not run: .*#41 is not a sub-issue of issue #40/);
  const leftDuringReads = merge(41, recordFile, "local_coord", src, () => { cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC }); gh.onComments = () => { gh.onComments = null; gh.slices.delete(41); }; });
  gh.slices.add(41);
  assert.deepEqual([leftDuringReads.merged, leftDuringReads.state, gh.mergeCalls.length], [false, "failed", callsBeforeSave], leftDuringReads.evidence);
  assert.match(leftDuringReads.evidence, /not run: .*the parent issue's slices changed during the final checks/);
  gh.blockers = new Map();
  const blockedDuringReads = merge(41, recordFile, "local_coord", src, () => {
    cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC });
    gh.onComments = () => { gh.onComments = null; gh.blockers.set(41, [{ number: 43, state: "open" }]); };
  });
  assert.equal(gh.mergeCalls.length, callsBeforeSave, "a new relevant blocker still stops the call");
  assert.match(blockedDuringReads.evidence, /not run: .*(slices changed|#41 is blocked by #43)/);
  blocked(gate(41), /#41 is blocked by #43/, "a stable relevant blocker refuses admission");
  gh.blockers.set(41, [{ number: 9041, state: "open", labels: [{ name: readRepos().maintainer.labels.decision }] }]);
  blocked(gate(41), /#41 is held by maintainer request #9041, which is open; PR #141 merges once the maintainer closes it or it goes ahead without them/, "an open maintainer request holds the merge, named as a request");
  gh.blockers.set(41, [{ number: 9041, state: "closed", labels: [{ name: readRepos().maintainer.labels.decision }] }]);
  assert.ok(!gate(41).blockers.some((b) => /9041/.test(b)), "a closed maintainer request is a met blocker");
  gh.blockers.clear();
  const deliveredDuringReads = merge(41, recordFile, "local_coord", src, () => {
    cp.ensureSaved(recordFile, { coordinator: "local_coord", github: statusGithub, host: SRC });
    gh.onComments = () => {
      gh.onComments = null;
      gh.issues.set(49, { state: "open", title: "delivered Bug", body: "" });
      gh.slices.add(49);
      gh.pulls.get(141).closes.push(49);
    };
  });
  assert.equal(gh.mergeCalls.length, callsBeforeSave, "new deliverer membership still stops the call");
  assert.match(deliveredDuringReads.evidence, /not run: .*slices changed/);
  gh.blockers.set(49, [{ number: 43, state: "open" }]);
  blocked(gate(41), /#49 is blocked by #43/, "a delivered Bug's blocker holds its deliverer");
  gh.blockers.clear();
  gh.pulls.get(141).closes = [41];
  gh.slices.delete(49);
  gh.issues.delete(49);

  const merged41 = ig.main(["merge", "--record", recordFile, "--coordinator", "local_coord", "--expect-revision", String(record().revision), "--ticket", "41", "--pr", "141"], { clientFor: () => client, gitFor: () => gitOf(src), github: statusGithub, snapshotFor: () => () => snapshotNow(), scopeFor: () => () => scopeNow() });
  trace("merge-41", merged41);
  assert.deepEqual([merged41.merged, merged41.state, merged41.onMain, merged41.baseMoved, merged41.checkpoint?.saved], [true, "confirmed", true, false, true]);
  assert.deepEqual(gh.mergeCalls.at(-1), ["pr", "merge", "141", "--repo", REPO, "--merge", "--match-head-commit", h41n]);
  assert.ok(!gh.mergeCalls.flat().some((a) => ["--admin", "--auto", "--rebase", "--squash"].includes(a)), "the merge call never bypasses protection or defers the merge");
  const op41 = record().operations.find((o) => o.id === merged41.operation);
  assert.deepEqual([op41.state, op41.expectHead, op41.gate.disposition, op41.gate.mergedSince.length, op41.mergeCommit], ["confirmed", h41n, "reviewed", 5, gh.pulls.get(141).mergeCommit]);
  assert.deepEqual(gh.intentsSeen.at(-1), { pr: 141, head: h41n, saved: true }, "the public command saved the intent on the state branch before GitHub was called");
  p = plan();
  assert.deepEqual([actions(p)[41], actions(p)[42]], ["done", "dispatch"]);
  assert.deepEqual([actions(plan(run.readRecord(stopRecordFile)))[42]], ["dispatch"], "a dependent is released by the merge on main, whoever merged");

  const plan42 = write("plan-42.json", plan());
  worktrees[42] = path.join(tmp, "wt-42");
  change((r) => run.claim(r, { plan: plan42, ticket: 42, worktree: worktrees[42], branch: "feat/42-beta", artifactParent: srcPrivate, host: SRC }));
  change((r) => run.launched(r, { ticket: 42, handleKind: "session", handle: "local_w42", host: SRC }));
  startBranch(42);
  const h42 = {};
  const findingsOf42 = () => rc.roundState(rc.readJournals(path.join(`${src}.review-jobs`, "pr-142"))).reports.map((r) => ({ comment: r.comment, finding: `round ${r.round}`, disposition: "accepted" }));
  const earlyAssessment = () => ({ mechanisms: "One finding.", regressions: "None.", repairOptions: "None simpler.", residualRisk: "A comment fix is unreviewed.", coverage: "Checks pass on the head.", nextRoundValue: "Little.", rationale: "A verified non-behavioral tail after a clean round.", next: "Continue.", agreedBehavior: "preserved", architecture: "unchanged", verification: ["every CI check passed"], findings: findingsOf42() });
  for (const r of [1, 2]) { h42[r] = commitIn(worktrees[42], "beta.txt", `beta ${r}\n`, `feat: beta round ${r} change (#42)`); push(42); if (r === 1) openPr(42, h42[1]); setHead(42, h42[r]); reviewed(142, r, h42[r]); }
  const tail2 = commitIn(worktrees[42], "beta.txt", "beta round 2 tail\n", "docs: round 2 tail (#42)");
  setHead(42, push(42));
  const e42early = rc.gatherEvidence({ record: record(), ticket: 42, pr: 142, client, git: rcGit(src) });
  assert.deepEqual([e42early.completedRound, e42early.due, e42early.acceptanceDue], [2, false, true], e42early.blockers.join("; "));
  assert.throws(() => rc.decide(structuredClone(record()), { ticket: 42, kind: "finish", assessment: earlyAssessment(), evidence: e42early }), /No formal checkpoint before round 3/);
  const early42 = change((r) => rc.decide(r, { ticket: 42, kind: "accept-unreviewed", assessment: earlyAssessment(), inspected: e42early.range.diffSha256, evidence: e42early }));
  assert.doesNotMatch(early42.body, /no checkpoint is due/);
  const postedEarly = post(142, early42.body);
  change((r) => rc.published(r, { ticket: 42, id: early42.id, comment: postedEarly.id, readBack: early42.body, head: tail2 }));
  const g42early = gate(42);
  assert.deepEqual([g42early.admitted, g42early.disposition, g42early.acceptance?.id, g42early.reviewedHead], [true, "accepted-unreviewed", early42.id, h42[2]], `an acceptance after round 2 admits its head: ${g42early.blockers.join(" | ")}`);
  h42[3] = commitIn(worktrees[42], "beta.txt", "beta 3\n", "feat: beta round 3 change (#42)"); push(42); setHead(42, h42[3]); reviewed(142, 3, h42[3]);
  const correction = commitIn(worktrees[42], "beta.txt", "beta correction\n", "fix: round 3 correction (#42)");
  setHead(42, push(42));
  report(42, h42[3], "round 3's correction is unreviewed; the checkpoint decides it");
  blocked(gate(42), new RegExp(`not the last independently reviewed head ${h42[3]}.*unreviewed after it: ${correction.slice(0, 9)}`), "an unreviewed correction without an acceptance");
  const e42 = rc.gatherEvidence({ record: record(), ticket: 42, pr: 142, client, git: rcGit(src) });
  assert.equal(e42.due, true, e42.blockers.join("; "));
  const assessment = { mechanisms: "Three rounds found unrelated defects; none share a mechanism.", regressions: "No correction introduced a defect.", repairOptions: "None simpler.", residualRisk: "The one-line correction is unreviewed.", coverage: "Its regression test is red before and green after.", nextRoundValue: "Little: the correction is one line under a direct test.", rationale: "Diminishing benefit.", next: "Merge through the gate.", agreedBehavior: "preserved", architecture: "unchanged", verification: ["the regression test passed on the head", "every CI check passed"], findings: rc.roundState(rc.readJournals(path.join(`${src}.review-jobs`, "pr-142"))).reports.map((r) => ({ comment: r.comment, finding: `round ${r.round}`, disposition: "accepted" })) };
  const decided = change((r) => rc.decide(r, { ticket: 42, kind: "accept-unreviewed", assessment, inspected: e42.range.diffSha256, evidence: e42 }));
  blocked(gate(42), /no acceptance covers it/, "an acceptance recorded but not yet read back as published grants nothing");
  const posted = post(142, decided.body);
  change((r) => rc.published(r, { ticket: 42, id: decided.id, comment: posted.id, readBack: decided.body, head: correction }));
  const g42 = gate(42);
  trace("gate-42-accepted", g42);
  assert.deepEqual([g42.admitted, g42.disposition, g42.acceptance?.id, g42.reviewedHead], [true, "accepted-unreviewed", decided.id, h42[3]], g42.blockers.join(" | "));
  const split42 = threadGate(42, true).result;
  assert.deepEqual([split42.admitted, split42.disposition, split42.acceptance?.id], [true, "accepted-unreviewed", decided.id], split42.blockers.join(" | "));
  blocked(threadGate(42, false).result, /no acceptance covers it/, "an acceptance left on the PR alone, once tickets live apart");
  const stale = commitIn(worktrees[42], "beta.txt", "late change\n", "fix: late change (#42)");
  setHead(42, stale);
  blocked(gate(42), /applies to .*but the PR's head is/, "a head pushed after the acceptance");
  git(worktrees[42], "reset", "-q", "--hard", correction);
  setHead(42, push(42));
  change((r) => run.release(r, { ticket: 42, observations: { sessions: { local_w42: { state: "archived" } } }, evidence: "the writer's session ended", host: SRC }));
  gh.mode = "main-moves";
  const merged42 = merge(42);
  assert.deepEqual([merged42.state, merged42.gate.disposition, merged42.baseMoved], ["confirmed", "accepted-unreviewed", true], merged42.evidence);
  assert.match(merged42.evidence, /landed on [0-9a-f]{40}, while its CI covered main [0-9a-f]{40}, so CI never ran on that combination before main's own run/);

  startBranch(43);
  const h43a = commitIn(worktrees[43], "README.md", "gamma\n", "feat: gamma (#43)");
  openPr(43, push(43));
  reviewed(143, 1, h43a);
  const h43b = commitIn(worktrees[43], "README.md", "gamma behaviour fix\n", "fix: behaviour (#43)");
  setHead(43, push(43));
  report(43, h43a);
  blocked(gate(43), new RegExp(`not the last independently reviewed head ${h43a}.*${h43b.slice(0, 9)} fix: behaviour`), "a behaviour change after the reviewed head");
  reviewed(143, 2, h43b);
  report(43, h43b);
  advanceMain("README.md", "main's own line\n", "feat: main edits the README");
  git(worktrees[43], "fetch", "-q", "origin");
  try { git(worktrees[43], "merge", "-q", "--no-edit", "origin/main"); } catch {}
  fs.writeFileSync(path.join(worktrees[43], "README.md"), "base\ngamma\ngamma behaviour fix\nmain's own line\n");
  git(worktrees[43], "add", "README.md");
  git(worktrees[43], "commit", "-q", "--no-edit");
  const h43c = push(43);
  setHead(43, h43c);
  blocked(gate(43), new RegExp(`not the last independently reviewed head ${h43b} or reached from it only through clean merges of main`), "a conflict-resolving merge of main");
  reviewed(143, 3, h43c);
  report(43, h43c);
  blocked(gate(43), /round 3's checkpoint has no published finish or acceptance decided at it/, "an undecided round 3 checkpoint");
  const decide43 = (kind, more = {}, extra = {}) => {
    const e = rc.gatherEvidence({ record: record(), ticket: 43, pr: 143, client, git: rcGit(src) });
    const findings = rc.roundState(rc.readJournals(path.join(`${src}.review-jobs`, "pr-143"))).reports.map((x) => ({ comment: x.comment, finding: `round ${x.round}`, disposition: "accepted" }));
    const d = change((r) => rc.decide(r, { ticket: 43, kind, assessment: { ...assessment, findings, ...more }, evidence: e, ...extra }));
    const c = post(143, d.body);
    change((r) => rc.published(r, { ticket: 43, id: d.id, comment: c.id, readBack: d.body, head: h43c }));
    return d;
  };
  const hold = decide43("maintainer", { question: "Should the README keep main's line last?" }, { maintainerRequest: { number: 9043, url: "https://github.com/acme/widgets/issues/9043", title: "Should the README keep main's line last? (#43)", kind: "decision", owner: `orchestrate-issues #${ISSUE}`, tickets: [43], holding: 43, holds: true, state: "waiting" } });
  blocked(gate(43), new RegExp(`decision ${hold.id} \\(maintainer after round 3\\) is in force; the ticket waits for the maintainer's answer in maintainer request #9043 \\(https://github\\.com/acme/widgets/issues/9043\\)`), "a question to the maintainer holds a reviewed head, and the gate names the request");
  blocked(gate(43), /in maintainer request #9043/, "still held before the answer");
  decide43("finish", {}, { maintainerRequest: { number: 9043, url: "https://github.com/acme/widgets/issues/9043", title: "Should the README keep main's line last? (#43)", kind: "decision", question: "Should the README keep main's line last?", owner: `orchestrate-issues #${ISSUE}`, tickets: [43], state: "answered", answered: true, recorded: true, recommended: null, wentAhead: null, closed: { at: "2026-11-13T16:10:05Z", by: "maintainer", reason: "completed" }, words: [{ url: "https://github.com/acme/widgets/issues/9043#issuecomment-1", at: "2026-11-13T16:09:00Z", body: "Keep it last." }] } });
  setHead(43, h43c, passing().map((c) => (c.name === "hook-tests" ? { ...c, state: "FAILURE" } : c)));
  blocked(gate(43), /Hook Tests \/ hook-tests concluded FAILURE/, "a failed check that is not the required gate still refuses");
  setHead(43, h43c);
  change((r) => run.release(r, { ticket: 43, observations: { sessions: { local_w43: { state: "archived" } } }, evidence: "the writer's session ended", host: SRC }));
  gh.mode = "refuse";
  const refused = merge(43);
  assert.deepEqual([refused.merged, refused.state], [false, "failed"]);
  assert.match(refused.evidence, /was refused .*reads back OPEN at .*nothing was merged/);
  assert.equal(gh.pulls.get(143).state, "OPEN");
  for (const mode of ["throw", "no-answer"]) {
    gh.mode = mode;
    const unsure = merge(43);
    assert.deepEqual([unsure.merged, unsure.state], [false, "uncertain"], `${mode}: ${unsure.evidence}`);
    assert.match(unsure.evidence, /reads back OPEN at .*may still land/);
    const calls = gh.mergeCalls.length;
    const waiting = merge(43);
    assert.equal(waiting.admitted, false);
    assert.equal(waiting.gate.blockers.length, 1, waiting.gate.blockers.join(" | "));
    assert.match(waiting.gate.blockers[0], new RegExp(`merge of PR #143 ${unsure.operation} at ${h43c} is uncertain; settle it with checkpoint\\.mjs reconcile-operations`), "the unsettled merge alone holds the next one");
    assert.equal(gh.mergeCalls.length, calls, "no blind retry");
    assert.deepEqual(change((r) => cp.reconcileOperations(r, { snapshot: snapshotNow() })).map((s) => [s.id, s.state, s.retry]), [[unsure.operation, "not-applied", true]], "GitHub shows it did not apply, so the gate may run again");
  }
  gh.mode = "push-no-answer";
  gh.pushTo = h43b;
  const pushed = merge(43);
  assert.deepEqual([pushed.merged, pushed.state], [false, "uncertain"], pushed.evidence);
  assert.match(pushed.evidence, new RegExp(`reads back OPEN at ${h43b}; the request may still land`));
  assert.deepEqual(change((r) => cp.reconcileOperations(r, { snapshot: snapshotNow() })).map((s) => [s.id, s.state]), [[pushed.operation, "superseded"]], "a moved head means the expected-head merge did not apply");
  setHead(43, h43c);
  gh.mode = "main-moves-then-throw";
  const lost = merge(43);
  trace("merge-43-interrupted", lost);
  assert.deepEqual([lost.merged, lost.state], [false, "uncertain"]);
  assert.match(lost.evidence, /was interrupted .*could not be read back/);
  gh.mode = "ok";
  const callsBefore = gh.mergeCalls.length;
  const again = merge(43);
  assert.equal(again.admitted, false);
  assert.equal(gh.mergeCalls.length, callsBefore, "an unsettled merge is never retried blind");
  const behind = snapshotNow();
  behind.tickets = behind.tickets.map((t) => (t.number === 43 ? { ...t, state: "open", delivered: false, prs: t.prs.map((x) => ({ ...x, state: "OPEN", isDraft: false, approved: true, mergeCommit: null, rounds: 3, checks: [] })) } : t));
  assert.equal(actions(plan(record(), behind))[43], "reconcile-pending");
  cp.autoCheckpoint(recordFile, { coordinator: "local_coord", transition: "the interrupted merge of PR #143", github: statusGithub, host: SRC });

  const dst = clone("dst");
  const dstPrivate = path.join(tmp, "dst-private");
  fs.mkdirSync(dstPrivate);
  fs.writeFileSync(path.join(dstPrivate, "owner.json"), JSON.stringify({ issue: ISSUE, writer: "orchestrator", worktree: dst }));
  const dstRecord = path.join(dstPrivate, "run.json");
  const found = cp.discover({ repository: REPO, issue: ISSUE, checkout: dst, github: statusGithub });
  assert.ok(cp.limitations(found.checkpoint).some((l) => l.kind === "operation" && l.ticket === 43), "the destination is told the merge is unsettled");
  const taken = cp.resume({ record: dstRecord, checkout: dst, repository: REPO, issue: ISSUE, coordinator: "local_dst", harness: "claude", coordinatorModel: "claude-opus-5-5", coordinatorEffort: "high", coordinatorMode: "bypassPermissions", invocation: `Use orchestrate-issues for #${ISSUE}; take over from the exhausted account.`, merging: "coordinator", evidence: "the maintainer reports the source account reached its usage limit" }, { github: statusGithub, host: DST, defaults, totalMemory: 64 * GB });
  assert.equal(taken.action, "takeover");
  assert.equal(run.coordinatorMerges(run.readRecord(dstRecord)), true, "the new coordinator's own invocation grants the merge");
  assert.match(ig.remoteOwnership(run.readRecord(recordFile), lost.operation).join(" "), /issue #40 has been taken over: checkpoint [0-9]+ names coordinator local_dst/);
  assert.match(ig.remoteOwnership(run.readRecord(dstRecord), "no-such-op").join(" "), /operation no-such-op's intent is not on orchestrate-state\/issue-40/);
  const overUnsettled = ig.mergeAdmitted(dstRecord, { coordinator: "local_dst", expectRevision: run.readRecord(dstRecord).revision, ticket: 43, pr: 143, takeSnapshot: () => snapshotNow(dst), readScope: () => scopeNow(dst), client, git: gitOf(dst) });
  blocked(overUnsettled.gate, /is uncertain; settle it with checkpoint\.mjs reconcile-operations before any new merge/, "the destination does not merge over an unsettled operation");
  const settled = change((r) => cp.reconcileOperations(r, { snapshot: snapshotNow(dst), firstParent: (sha) => git(dst, "rev-parse", `${sha}^1`) }), dstRecord, "local_dst");
  trace("reconcile-43", settled);
  assert.deepEqual(settled.filter((s) => s.pr === 143).map((s) => s.state), ["confirmed"], "GitHub's merged state confirms the merge, with no second call");
  assert.match(settled.find((s) => s.pr === 143).evidence, /it landed on [0-9a-f]{40}, while its CI covered main [0-9a-f]{40}, so CI never ran on that combination before main's own run/, "the recovery keeps where the merge landed");
  assert.equal(run.readRecord(dstRecord).operations.find((o) => o.id === lost.operation).baseMoved, true);
  const unread = structuredClone(run.readRecord(dstRecord));
  Object.assign(unread.operations.find((o) => o.id === lost.operation), { state: "uncertain" });
  assert.match(cp.reconcileOperations(unread, { snapshot: snapshotNow(dst) }).find((s) => s.id === lost.operation).evidence, /where it landed could not be read/);
  assert.equal(gh.mergeCalls.length, callsBefore);
  assert.equal(actions(plan(run.readRecord(dstRecord), snapshotNow(dst)))[43], "done");
  const elsewhere = structuredClone(run.readRecord(dstRecord));
  elsewhere.operations.push({ id: "elsewhere", kind: "merge", ticket: 43, pr: 143, expectHead: h43b, state: "uncertain" });
  assert.equal(cp.reconcileOperations(elsewhere, { snapshot: snapshotNow(dst) }).find((r) => r.id === "elsewhere").state, "superseded", "a merge at another head is not this operation's success");

  assert.deepEqual(ig.parseCriteria(gh.issues.get(ISSUE).body).map((c) => c.text), criteria, "only the checklist under the Acceptance criteria heading");
  const nested = "## Acceptance criteria\n\n- [ ] The widget works\n  on Windows and Linux.\n\n### Recovery\n\n- [x] It recovers.\n\n## Additional context\n\n- [ ] not a criterion\n";
  assert.deepEqual(ig.parseCriteria(nested).map((c) => c.text), ["The widget works on Windows and Linux.", "It recovers."]);
  assert.notEqual(run.acceptanceHash(nested), run.acceptanceHash(nested.replace("Windows and Linux", "Windows, Linux and macOS")));
  assert.notEqual(run.acceptanceHash(nested), run.acceptanceHash(nested.replace("### Recovery\n", "### Recovery\n\nAlso on a cold start.\n")));
  assert.equal(run.acceptanceHash(nested), run.acceptanceHash(nested.replace("## Additional context\n\n- [ ] not a criterion", "## Additional context\n\n- [ ] still not a criterion")), "text after the section is not part of it");
  const fencedBody = "## Acceptance criteria\n\n- [ ] Basic operation works.\n\n```markdown\n## Example output\n- [ ] not a criterion inside the example\n```\n\n- [ ] Recovery after interruption works.\n\n## Additional context\n";
  assert.deepEqual(ig.parseCriteria(fencedBody).map((c) => c.text), ["Basic operation works.", "Recovery after interruption works."]);
  assert.notEqual(run.acceptanceHash(fencedBody), run.acceptanceHash(fencedBody.replace("after interruption", "after power loss")), "a criterion after a fenced heading is inside the section's hash");
  const commentedBody = "## Acceptance criteria\n\n- [ ] Basic operation works.\n\n<!--\n## A heading left in a comment\n- [ ] a commented-out checkbox\n-->\n\n- [ ] Recovery after interruption works.\n\n## Additional context\n";
  assert.deepEqual(ig.parseCriteria(commentedBody).map((c) => c.text), ["Basic operation works.", "Recovery after interruption works."]);
  assert.notEqual(run.acceptanceHash(commentedBody), run.acceptanceHash(commentedBody.replace("after interruption", "after power loss")), "a criterion after a commented heading is inside the section's hash");
  const markersBody = "## Acceptance criteria\n\n- [ ] Basic works.\n+ [ ] Interrupted recovery works.\n* [x] Windows works.\n1. [ ] Linux works.\n2) [ ] macOS works.\n   on both architectures.\n> - [ ] Quoted works.\n\n## Additional context\n";
  assert.deepEqual(ig.parseCriteria(markersBody).map((c) => c.text), ["Basic works.", "Interrupted recovery works.", "Windows works.", "Linux works.", "macOS works. on both architectures.", "Quoted works."]);
  const verify = (evidence, snapshot = snapshotNow(dst)) => change((r) => ig.verifyIssue(r, { snapshot, evidence, mainSha: originMain(dst) }), dstRecord, "local_dst");
  const met = (c, evidence) => ({ criterion: c, status: "met", evidence });
  assert.throws(() => verify({ criteria: [met(criteria[0], ["x"])] }), /omits criterion 2/);
  assert.throws(() => verify({ criteria: criteria.map((c, i) => met(c, i === 1 ? [] : ["x"])) }), /Criterion 2 is met only with evidence/);
  assert.throws(() => verify({ criteria: criteria.map((c, i) => (i === 2 ? { criterion: c, status: "unmet" } : met(c, ["x"]))) }), /Criterion 3 is unmet; name the gap/);
  assert.throws(() => verify({ criteria: [...criteria.map((c) => met(c, ["x"])), met("An invented criterion.", ["x"])] }), /criteria the parent issue does not list/);
  {
    const withSection = gh.issues.get(ISSUE).body;
    gh.issues.get(ISSUE).body = withSection.replace(/## Acceptance criteria[\s\S]*?(?=## Additional context)/, "");
    const bare = snapshotNow(dst);
    assert.equal(bare.issue.acceptanceSha256, null, "the snapshot sees no section");
    const closeCallsBefore = gh.closeCalls ?? 0, verificationsBefore = (run.readRecord(dstRecord).verifications ?? []).length;
    assert.throws(() => verify({ criteria: [] }, bare), /Issue #40 has no "Acceptance criteria" section, so nothing can be verified and the parent issue stays open on its merged PRs alone; add a heading named Acceptance criteria/);
    assert.equal((run.readRecord(dstRecord).verifications ?? []).length, verificationsBefore, "a refused verification records nothing");
    assert.deepEqual([gh.closeCalls ?? 0, gh.issues.get(ISSUE).state, plan(run.readRecord(dstRecord), bare).complete], [closeCallsBefore, "open", false], "close-issue is never reached: the parent stays open on its merged PRs");
    gh.issues.get(ISSUE).body = withSection.replace(/(## Acceptance criteria\n\n)[\s\S]*?(?=\n\n## Additional context)/, "$1Nothing to tick here.");
    assert.throws(() => verify({ criteria: [] }), /lists no checklist under its "Acceptance criteria" heading/, "a section without a checklist is refused too");
    gh.issues.get(ISSUE).body = withSection;
  }
  const unmet = verify({ criteria: [met(criteria[0], ["merge operations of PRs #141, #142 and #143 carry the gate's admission"]), met(criteria[1], ["the final report lists decision on PR #142"]), { criterion: criteria[2], status: "unmet", gap: "the closing run has not been exercised" }] });
  assert.equal(unmet.verdict, "incomplete");
  const close = (id, extra = {}) => ig.closeIssue(dstRecord, { coordinator: "local_dst", expectRevision: run.readRecord(dstRecord).revision, verification: id, takeSnapshot: () => snapshotNow(dst), readScope: () => scopeNow(dst), client, git: gitOf(dst), afterIntent: () => cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }), ...extra });
  assert.throws(() => close(unmet.id), /found the parent issue incomplete .*unmet: The parent issue closes only/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "merged slices with an unmet criterion are not completion");
  const missing = snapshotNow(dst);
  missing.tickets = missing.tickets.map((t) => (t.number === 43 ? { ...t, state: "open", delivered: false, prs: [] } : t));
  const partial = verify({ criteria: criteria.map((c) => met(c, ["evidence"])) }, missing);
  assert.equal(partial.verdict, "incomplete");
  assert.match(partial.report, /#43: open with no merged PR/);
  {
    const old = { title: "closed before the run", state: "closed", stateReason: "completed", closedAt: "2020-01-01T00:00:00Z", type: "Bug", parent: ISSUE, container: false, effort: null, delivered: false, blockers: [], prs: [], worktrees: [] };
    const withHistory = snapshotNow(dst);
    withHistory.tickets.push({ ...old, number: 46 });
    const historic = verify({ criteria: criteria.map((c) => met(c, ["evidence"])) }, withHistory);
    assert.equal(historic.verdict, "complete", "history does not count against completion");
    assert.match(historic.report.split("\n").find((l) => l.startsWith("| #46 |")), /closed before the run, delivered outside it/);
    const recent = snapshotNow(dst);
    recent.tickets.push({ ...old, number: 47, closedAt: new Date(Date.now() + 3600000).toISOString() });
    const late = verify({ criteria: criteria.map((c) => met(c, ["evidence"])) }, recent);
    assert.equal(late.verdict, "incomplete", "a ticket closed during the run without a PR still holds completion back");
  }
  const doneEvidence = { criteria: [met(criteria[0], ["merge operations of PRs #141, #142 and #143 carry the gate's admission and read-back"]), met(criteria[1], ["the final report names decision on PR #142 with its range"]), met(criteria[2], ["the unmet run above stayed open; this run closes with evidence"])] };
  const done = verify(doneEvidence);
  assert.equal(done.verdict, "complete");
  {
    const withDelivered = snapshotNow(dst);
    const slice43 = withDelivered.tickets.find((t) => t.number === 43), merged43 = slice43.prs.find((p) => p.state === "MERGED");
    withDelivered.tickets.push({ number: 45, title: "bug #43 delivered", state: "closed", type: "Bug", parent: ISSUE, container: false, effort: "High", delivered: true, blockers: [], prs: [{ number: 990, state: "MERGED", isDraft: false, branch: "fix/999-elsewhere", head: "h990", base: "main", mergeCommit: "c".repeat(40), closes: [45] }], worktrees: [], deliveredBy: { ticket: 43, via: "pr", pr: merged43.number, merged: true } });
    const report = ig.finalReport(run.readRecord(dstRecord), withDelivered, run.readRecord(dstRecord).verifications.find((v) => v.id === done.id));
    const row = report.split("\n").find((l) => l.startsWith("| #45 |"));
    assert.ok(row, "the delivered ticket has a row");
    assert.doesNotMatch(row, /#990|ccccccccc/, "an unrelated merged PR in the ticket's own list is not its delivery");
    const noPr = { ...withDelivered, tickets: withDelivered.tickets.map((t) => (t.number === 45 ? { ...t, state: "open", delivered: false, deliveredBy: { ticket: 43, via: "body", pr: null, merged: false } } : t)) };
    const noPrRow = ig.finalReport(run.readRecord(dstRecord), noPr, run.readRecord(dstRecord).verifications.find((v) => v.id === done.id)).split("\n").find((l) => l.startsWith("| #45 |"));
    assert.match(noPrRow, /^\| #45 \| open \|  \| delivered by #43's PR: no merged PR/, "a deliverer with no PR borrows nothing");
    assert.match(row, new RegExp(`^\\| #45 \\| delivered \\| #${merged43.number} \\| delivered by #43's PR: merged by the coordinator as \\\`${String(merged43.mergeCommit).slice(0, 9)}\\\``), "the row names the deliverer, its PR and its merge through the gate");
  }
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, true);
  gh.slices.delete(43);
  assert.throws(() => close(done.id), /no longer holds: the parent issue's slices are #41, #42, not the verified #41, #42, #43/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "a slice left the parent issue");
  gh.slices.add(43);
  gh.issues.set(44, { state: "closed", title: "slice 44", body: "" });
  gh.pulls.set(144, { number: 144, state: "MERGED", isDraft: false, head: h43a, branch: "feat/44-delta", base: "main", mergeable: "UNKNOWN", mergeState: "UNKNOWN", mergeCommit: originMain(dst), closes: [44], checks: [] });
  gh.slices.add(44);
  assert.throws(() => close(done.id), /no longer holds: the parent issue's slices are #41, #42, #43, #44, not the verified #41, #42, #43/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "a delivered slice joined the parent issue");
  gh.slices.delete(44);
  gh.pulls.delete(144);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, true);
  change((r) => run.filed(r, { filed: 49, ticket: 43, pr: 143, source: "PR #143's report, Notes for reviewers" }), dstRecord, "local_dst");
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "an untriaged filed ticket is not completion");
  assert.throws(() => close(done.id), /no longer holds: #49 was filed during the run and has no triage outcome; triage it with issue-run\.mjs triage/);
  change((r) => run.triage(r, { filed: 49, outcome: "separate", under: 1243, reason: "a worktree-cleanup defect outside the parent issue's scope" }), dstRecord, "local_dst");
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, true);
  const body = gh.issues.get(ISSUE).body;
  gh.issues.get(ISSUE).body = body.replace("## Additional context", "- [ ] A criterion added after the verification.\n\n## Additional context");
  assert.throws(() => close(done.id), /no longer holds: the parent issue's acceptance criteria changed/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "a new criterion");
  gh.issues.get(ISSUE).body = body.replace("- [ ] Each slice merges", "Every criterion holds on Windows and Linux alike.\n\n- [ ] Each slice merges");
  assert.deepEqual(ig.parseCriteria(gh.issues.get(ISSUE).body).map((c) => c.text), criteria);
  assert.throws(() => close(done.id), /no longer holds: the parent issue's acceptance criteria changed/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "prose added to the acceptance section");
  gh.issues.get(ISSUE).body = body;
  const late = change((r) => cp.intent(r, { kind: "merge", ticket: 43, pr: 143, expectHead: h43c, evidence: "a probe recorded after the verification" }), dstRecord, "local_dst");
  assert.throws(() => close(done.id), new RegExp(`no longer holds: merge ${late.id} of PR #143 is unsettled`));
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "an unsettled operation");
  change((r) => cp.outcome(r, { id: late.id, state: "failed", evidence: "a probe operation, never run" }), dstRecord, "local_dst");
  advanceMain("revert.txt", "a later change on main\n", "revert: a later change on main");
  assert.throws(() => close(done.id), /no longer holds: origin\/main is [0-9a-f]{40}, not the verified/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "main moved on");
  let final = verify(doneEvidence);
  trace("final-report", final.report);
  assert.equal(final.verdict, "complete");
  assert.match(final.report, /\| #41 \| delivered \| #141 \| merged by the coordinator as `[0-9a-f]{9}`; independently reviewed through `[0-9a-f]{9}` plus 5 content-preserving commits \(clean merges of main or tree-identical commits\) \|/);
  assert.match(final.report, /\| #42 \| delivered \| #142 \| .*; it landed on main `[0-9a-f]{9}`, while its CI covered main `[0-9a-f]{9}`, so CI never ran on that combination before main's own run \|/, "a merge that landed on a main CI never checked is named");
  assert.match(final.report, new RegExp(`#42, PR #142: decision \`${decided.id}\` .* accepted \`${h42[3].slice(0, 9)}\\.\\.${correction.slice(0, 9)}\` \\(1 commit\\) unreviewed on head \`${correction.slice(0, 9)}\`; that head merged`));
  assert.match(final.report, new RegExp(`\\| #43 \\| delivered \\| #143 \\| merged by the coordinator as \`[0-9a-f]{9}\`; independently reviewed through \`${h43c.slice(0, 9)}\`; it landed on main \`[0-9a-f]{9}\`, while its CI covered main \`[0-9a-f]{9}\`, so CI never ran on that combination before main's own run \\|`), "the merge the previous coordinator made through the gate, confirmed from GitHub after the takeover with where it landed");
  const withoutGate = { ...run.readRecord(dstRecord), operations: [] };
  assert.match(ig.finalReport(withoutGate, snapshotNow(dst), run.readRecord(dstRecord).verifications.at(-1)), /\| #41 \| delivered \| #141 \| merged as `[0-9a-f]{9}` outside this run's merge gate/);
  const splitReport = ig.finalReport({ ...run.readRecord(dstRecord), ticketsRepository: INTERNAL }, snapshotNow(dst), run.readRecord(dstRecord).verifications.at(-1));
  assert.match(splitReport, new RegExp(`\\| #41 \\| delivered \\| ${REPO}#141 \\|`));
  assert.match(splitReport, new RegExp(`#42, PR ${REPO}#142: decision \`${decided.id}\` \\(\\[comment\\]\\(https://github\\.com/${INTERNAL}/issues/42#issuecomment-${posted.id}\\)\\)`));
  assert.ok(!/\| #14\d \||PR #14\d/.test(splitReport.split("### Acceptance criteria")[0]), "no pull request the report itself names is left as a bare number; the coordinator's evidence stays as written");
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, true);
  assert.throws(() => close(final.id, { takeSnapshot: () => ({ ...snapshotNow(dst), repository: "acme/other" }) }), /another repository or parent issue/);
  const disownedClose = close(final.id, { afterIntent: () => cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }), ownership: () => ["issue #40 has been taken over: checkpoint 99 names coordinator local_other"] });
  assert.deepEqual([disownedClose.closed, disownedClose.state, gh.closeCalls ?? 0, gh.issues.get(ISSUE).state], [false, "failed", 0, "open"], disownedClose.evidence);
  assert.match(disownedClose.evidence, /not run: issue #40 has been taken over/);
  final = verify(doneEvidence);
  const closeCallsBefore = gh.closeCalls ?? 0, reportsBefore = gh.comments.get(ISSUE).length;
  const racing = close(final.id, { afterIntent: () => { advanceMain("late.txt", "lands during the closure\n", "feat: a PR merged during the closure"); cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); } });
  assert.deepEqual([racing.closed, racing.state, gh.closeCalls ?? 0, gh.comments.get(ISSUE).length, gh.issues.get(ISSUE).state], [false, "failed", closeCallsBefore, reportsBefore, "open"], racing.evidence);
  assert.match(racing.evidence, /not run: origin\/main is [0-9a-f]{40}, not the verified/);
  final = verify(doneEvidence);
  const reopened = close(final.id, { afterIntent: () => { gh.issues.get(41).state = "open"; cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); } });
  assert.deepEqual([reopened.closed, reopened.state, gh.closeCalls ?? 0, gh.comments.get(ISSUE).length], [false, "failed", closeCallsBefore, reportsBefore], reopened.evidence);
  assert.match(reopened.evidence, /not run: #41 is no longer closed with its deliverable on main/);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "a reopened slice");
  gh.issues.get(41).state = "closed";
  const duringSnapshot = close(final.id, { afterIntent: () => { cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); gh.onSubIssues = () => { gh.onSubIssues = null; advanceMain("during-snapshot.txt", "lands during the snapshot\n", "feat: a PR merged during the closure's snapshot"); }; } });
  assert.deepEqual([duringSnapshot.closed, duringSnapshot.state, gh.closeCalls ?? 0, gh.comments.get(ISSUE).length], [false, "failed", closeCallsBefore, reportsBefore], duringSnapshot.evidence);
  assert.match(duringSnapshot.evidence, /not run: origin\/main moved from [0-9a-f]{40} to [0-9a-f]{40}/);
  final = verify(doneEvidence);
  const afterReport = close(final.id, { afterIntent: () => { cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); gh.onCreateComment = () => { gh.onCreateComment = null; advanceMain("after-report.txt", "lands after the report\n", "feat: a PR merged after the report was posted"); }; } });
  assert.deepEqual([afterReport.closed, afterReport.state, gh.closeCalls ?? 0, gh.issues.get(ISSUE).state], [false, "failed", closeCallsBefore, "open"], afterReport.evidence);
  assert.match(run.readRecord(dstRecord).operations.find((o) => o.id === afterReport.operation).evidence, /not run: after the report was posted in comment [0-9]+, origin\/main is [0-9a-f]{40}, not the verified/);
  final = verify(doneEvidence);
  const duringReport = close(final.id, { afterIntent: () => { cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); gh.onCreateComment = () => { gh.onCreateComment = null; gh.issues.get(ISSUE).body = body.replace("## Additional context", "- [ ] A criterion added while the report posts.\n\n## Additional context"); }; } });
  assert.deepEqual([duringReport.closed, duringReport.state, gh.closeCalls ?? 0, gh.issues.get(ISSUE).state], [false, "failed", closeCallsBefore, "open"], duringReport.evidence);
  assert.match(run.readRecord(dstRecord).operations.find((o) => o.id === duringReport.operation).evidence, /not run: after the report was posted in comment [0-9]+, the parent issue's acceptance criteria changed/);
  gh.issues.get(ISSUE).body = body;
  final = verify(doneEvidence);
  const reportsBeforeWalk = gh.comments.get(ISSUE).length;
  const duringWalk = close(final.id, { afterIntent: () => { cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); gh.onSubIssues = () => { gh.onSubIssues = null; gh.issues.get(ISSUE).body = body.replace("## Additional context", "- [ ] A criterion added while the snapshot walks the slices.\n\n## Additional context"); }; } });
  assert.deepEqual([duringWalk.closed, duringWalk.state, gh.closeCalls ?? 0, gh.comments.get(ISSUE).length, gh.issues.get(ISSUE).state], [false, "failed", closeCallsBefore, reportsBeforeWalk, "open"], duringWalk.evidence);
  assert.match(duringWalk.evidence, /not run: the parent issue's acceptance criteria changed during the final checks/);
  gh.issues.get(ISSUE).body = body;
  final = verify(doneEvidence);
  const reportsBeforeLookup = gh.comments.get(ISSUE).length;
  const duringLookup = close(final.id, { afterIntent: () => { cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }); gh.onComments = () => { gh.onComments = null; advanceMain("during-lookup.txt", "lands during the report lookup\n", "feat: a PR merged during the report lookup"); }; } });
  assert.deepEqual([duringLookup.closed, duringLookup.state, gh.closeCalls ?? 0, gh.comments.get(ISSUE).length, gh.issues.get(ISSUE).state], [false, "failed", closeCallsBefore, reportsBeforeLookup, "open"], duringLookup.evidence);
  assert.match(duringLookup.evidence, /not run: origin\/main is [0-9a-f]{40}, not the verified/);
  final = verify(doneEvidence);
  gh.closeFail = 1;
  gh.closeError = "HTTP 502 while closing";
  const lostClose = close(final.id, { afterIntent: () => cp.ensureSaved(dstRecord, { coordinator: "local_dst", github: statusGithub, host: DST }) });
  assert.deepEqual([lostClose.closed, lostClose.state, gh.issues.get(ISSUE).state], [false, "uncertain", "open"], lostClose.evidence);
  const pending = plan(run.readRecord(dstRecord), snapshotNow(dst));
  assert.equal(pending.complete, false, "an unsettled closure is not completion");
  assert.match(pending.remaining.join(" "), new RegExp(`Closing issue #40 \\(${lostClose.operation}\\) is uncertain: settle it with checkpoint\\.mjs reconcile-operations`));
  assert.throws(() => close(final.id), /closing issue #40 (.*) is unsettled; settle it with checkpoint.mjs reconcile-operations/, "no blind retry of an uncertain close");
  assert.deepEqual(change((r) => cp.reconcileOperations(r, { snapshot: snapshotNow(dst) }), dstRecord, "local_dst").map((s) => [s.kind, s.state, s.retry]), [["close", "not-applied", true]]);
  gh.closeFail = 1;
  gh.closeError = "HTTP 403: Resource not accessible by integration";
  const refusedClose = close(final.id);
  assert.deepEqual([refusedClose.closed, refusedClose.state], [false, "failed"], refusedClose.evidence);
  gh.closeSilent = 1;
  const silentClose = close(final.id);
  assert.deepEqual([silentClose.closed, silentClose.state], [false, "uncertain"], silentClose.evidence);
  assert.equal(plan(run.readRecord(dstRecord), snapshotNow(dst)).complete, false, "a close that reported success while the parent issue reads back open is not completion");
  assert.match(silentClose.evidence, /the close call returned success; the request may still land/);
  assert.throws(() => close(final.id), /closing issue #40 (.*) is unsettled; settle it with checkpoint.mjs reconcile-operations/);
  assert.deepEqual(change((r) => cp.reconcileOperations(r, { snapshot: snapshotNow(dst) }), dstRecord, "local_dst").map((s) => [s.kind, s.state]), [["close", "not-applied"]]);
  gh.beforeClose = () => {
    const op = run.readRecord(dstRecord).operations.filter((o) => o.kind === "close").at(-1);
    gh.closeIntentSeen = cp.fetchState(dst, "origin", REPO, ISSUE).checkpoint.operations.some((o) => o.id === op?.id && o.expectHead === op?.expectHead && o.state === "intent");
  };
  const closed = ig.main(["close-issue", "--record", dstRecord, "--coordinator", "local_dst", "--expect-revision", String(run.readRecord(dstRecord).revision), "--verification", final.id], { clientFor: () => client, gitFor: () => gitOf(dst), github: statusGithub, snapshotFor: () => () => snapshotNow(dst), scopeFor: () => () => scopeNow(dst) });
  gh.beforeClose = null;
  assert.equal(gh.closeIntentSeen, true, "the public command saved the closure's intent on the state branch before the close call");
  assert.deepEqual([closed.closed, closed.state, closed.comment.reused, gh.issues.get(ISSUE).state, closed.checkpoint?.saved], [true, "confirmed", true, "closed", true]);
  assert.equal(gh.comments.get(ISSUE).filter((c) => c.body.includes(`final report: verification ${final.id}`)).length, 1, "every retried close reuses the posted report");
  assert.deepEqual([closed.retire?.retired, closed.retire?.removed, closed.retire?.checkpoint?.saved], [true, true, true], `the confirmed closure retires the run: ${JSON.stringify(closed.retire)}`);
  assert.deepEqual(fs.readdirSync(dstPrivate), ["owner.json"], "the coordinator's record folder keeps only its owner.json, for clean-worktrees to attribute the session");
  assert.throws(() => run.updateRecord(dstRecord, { expectRevision: 1, coordinator: "local_dst" }, () => {}), /no such file|ENOENT|retired/);
  assert.equal(fs.existsSync(run.pointerFile(dst, REPO, ISSUE)), false, "the coordinator pointer is gone");
  const last = cp.fetchState(dst, "origin", REPO, ISSUE).checkpoint;
  assert.equal(last.transition, "retiring the run");
  assert.equal(last.retired?.evidence, closed.evidence, "the state branch's last checkpoint records the retirement");
  assert.ok(last.log.some((e) => e.event === "retired"));
  assert.match(statusGithub.get(closed.retire.checkpoint.summary.commentId).body, new RegExp(`Issue verification ${final.id} on main .*: complete\\.`), "the status comment shows the verification");
  assert.equal(cp.reconcileOperations(structuredClone(last), { snapshot: { observedAt: "now", issue: { number: ISSUE, state: "closed" }, tickets: [] } }).length, 0, "nothing is left unsettled");
  const machine = run.observeWriterMachine({ checkout: dst, repository: REPO, issue: ISSUE + 1 });
  assert.deepEqual([machine.diagnostics, machine.records.filter((r) => r.record.issue === ISSUE)], [[], []], "another coordinator's next plan finds no pointer or diagnostic for the retired run");
  {
    const base = { repository: REPO, issue: ISSUE, tickets: { 41: { owner: { kind: "writer" } }, 42: { pending: { launchId: "x" } }, 43: {} }, operations: [{ id: "op9", kind: "merge", pr: 143, state: "uncertain" }, { id: "op8", kind: "merge", pr: 142, state: "confirmed" }] };
    const snap = { repository: REPO, issue: { number: ISSUE }, tickets: [{ number: 44, state: "open", container: false }, { number: 48, state: "open", container: true }, { number: 43, state: "closed", container: false }] };
    assert.deepEqual(ig.retireBlockers(base, snap), ["#41 still has a writer; release it first", "#42 has a pending start; settle it first", "merge of PR #143 (op9) is uncertain; settle it with checkpoint.mjs reconcile-operations", "slice #44 is open"]);
    assert.throws(() => ig.retireBlockers(base, { ...snap, repository: "acme/other" }), /another repository/);
    const held = path.join(tmp, "held-private");
    fs.mkdirSync(held);
    fs.writeFileSync(path.join(held, "owner.json"), JSON.stringify({ issue: 77 }));
    const heldRecord = path.join(held, "run.json");
    fs.writeFileSync(heldRecord, JSON.stringify({ version: run.RECORD_VERSION, revision: 3, repository: REPO, issue: 77, checkout: dst, coordinator: { session: "local_held" }, tickets: { 78: { owner: { kind: "writer" } } }, operations: [], log: [] }));
    assert.throws(() => ig.retireRun(heldRecord, { coordinator: "local_held", expectRevision: 3, evidence: "stopped", snapshot: { repository: REPO, issue: { number: 77 }, tickets: [{ number: 79, state: "open", container: false }] }, save: () => assert.fail("saved") }), /cannot retire: #78 still has a writer; release it first; slice #79 is open; nothing was changed/);
    assert.equal(run.readRecord(heldRecord).revision, 3, "a refused retirement changes nothing");
    assert.ok(fs.existsSync(held), "a refused retirement removes nothing");
    const raced = path.join(tmp, "raced-private");
    fs.mkdirSync(raced);
    fs.writeFileSync(path.join(raced, "owner.json"), JSON.stringify({ issue: 88 }));
    const racedRecord = path.join(raced, "run.json");
    fs.writeFileSync(racedRecord, JSON.stringify({ version: run.RECORD_VERSION, revision: 1, repository: REPO, issue: 88, checkout: dst, coordinator: { session: "local_old" }, checkpoints: { remote: "origin" }, tickets: {}, operations: [], log: [] }));
    const racedPointer = run.pointerFile(dst, REPO, 88);
    fs.writeFileSync(racedPointer, JSON.stringify({ record: racedRecord, coordinator: "local_old", since: "t0" }));
    const successor = { record: path.join(tmp, "successor", "run.json"), coordinator: "local_new", since: "t1" };
    assert.throws(() => ig.retireRun(racedRecord, { coordinator: "local_old", expectRevision: 1, evidence: "done", snapshot: { repository: REPO, issue: { number: 88 }, tickets: [] }, save: () => { fs.writeFileSync(racedPointer, JSON.stringify(successor)); return { saved: true }; } }), /was replaced during retirement and now names .*successor.* \(coordinator local_new\); it and the record folder stay/);
    assert.deepEqual(JSON.parse(fs.readFileSync(racedPointer, "utf8")), successor, "a successor's pointer survived retirement");
    assert.ok(fs.existsSync(racedRecord), "the record folder stays when the pointer was replaced");
    fs.unlinkSync(racedPointer);
    const claimed = path.join(tmp, "claimed-private");
    fs.mkdirSync(claimed);
    fs.writeFileSync(path.join(claimed, "owner.json"), JSON.stringify({ issue: 89 }));
    const claimedRecord = path.join(claimed, "run.json");
    fs.writeFileSync(claimedRecord, JSON.stringify({ version: run.RECORD_VERSION, revision: 1, repository: REPO, issue: 89, checkout: dst, coordinator: { session: "local_c" }, checkpoints: { remote: "origin" }, tickets: {}, operations: [], log: [] }));
    const claimedPointer = run.pointerFile(dst, REPO, 89);
    fs.writeFileSync(claimedPointer, JSON.stringify({ record: claimedRecord, coordinator: "local_c", since: "t0" }));
    let late = null;
    const result = ig.retireRun(claimedRecord, { coordinator: "local_c", expectRevision: 1, evidence: "done", snapshot: { repository: REPO, issue: { number: 89 }, tickets: [] }, save: () => {
      try { run.updateRecord(claimedRecord, { expectRevision: 2, coordinator: "local_c" }, (r) => { r.tickets[90] = { pending: { launchId: "late" }, history: [], results: [] }; }); } catch (error) { late = error.message; }
      return { saved: true };
    } });
    assert.match(late ?? "", /run retired at .*takes no further changes/, "a claim during the retirement's save is refused");
    assert.deepEqual([result.retired, result.removed, fs.existsSync(claimedPointer), fs.readdirSync(claimed)], [true, true, false, ["owner.json"]]);
  }

  assert.equal(gh.intentsSeen.length, gh.mergeCalls.length);
  assert.deepEqual(gh.intentsSeen.filter((s) => !s.saved), [], "every merge call found its intent already on the state branch");

  console.log(`PASS: merge gate (normal, clean main merge, accepted unreviewed, stale head, changed head, conflicting main merge, failed and pending CI, skipped jobs, authority, scope, review state, protection), expected-head merges with refused and interrupted outcomes, takeover settling an uncertain merge from GitHub, dependency release, and the parent issue's verification and closure${traceDir ? `; ${traces.length} traces in ${traceDir}` : ""}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
