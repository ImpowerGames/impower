import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson } from "../../scripts/review-job-store.mjs";
import { mainCheckout } from "../../scripts/review-job-root.mjs";
import { scratchRecordsIn, ticketOfFolder } from "../../scripts/writer-job-root.mjs";
import { behindLink, linkGuard, liveDeps, removeJobDir, unrecognisedDirs } from "../clean-worktrees/clean-worktrees.mjs";
import { systemTemp } from "../drive-web-editor/worktree-temp.mjs";
import { readRecord, updateRecord, pointerFile, acquire, branchTicket, coordinatorMerges, parseCriteria, acceptanceHash, verificationGaps, closedBeforeRun, finishedContainers, withDeliveries, deliveryText, deliveryIdentities, writerKnownEnded, HISTORY, takeSnapshot, readIssueScope, snapshotScope, githubClient, repositoriesOf, closingIn, prRef, qualifyPrs, completingTickets, filedActions, requestMet, mainVerdict, failedJobsOf, MAIN_BRANCH, observeWriterMachine, readWriterDefaults } from "./issue-run.mjs";
import { assertLiveWatch, endWatch } from "./watch-liveness.mjs";
import { cleanRecordFolder, cleanRun, keptReport, sweepLeftovers } from "./run-cleanup.mjs";
import { emptyRecordFolder, recordFolderProblem, within } from "../clean-worktrees/record-folder.mjs";
import { intent, outcome, ensureSaved, autoCheckpoint, operationText, landing, landingText, fetchState, stateBranch, archiveRun, RETIRING } from "./checkpoint.mjs";
import { approvalOf, approverLogin, readApproval } from "../review-pr/approval.mjs";
import { SUITE_FILE, SUITE_GATES, SUITE_WORKFLOW, classifyChecks, collectPriorFailedSuiteAttempts, countedChecks, foreignReason, priorAttemptBlockers, rollupChecks, suiteGate, suiteRunsOf } from "./suite-run.mjs";
import { readRepos } from "../../repos.mjs";
import { restore, acceptanceApplies, trustedCoordinators, writersOf, localGit } from "./review-checkpoint.mjs";

export { parseCriteria, mainVerdict };

export const TARGET = MAIN_BRANCH;
export const REPOSITORY_GATES = SUITE_GATES;
export const REPOSITORY_WORKFLOW = SUITE_WORKFLOW;
const MERGEABLE = new Set(["CLEAN", "HAS_HOOKS"]);
const OPEN = new Set(["intent", "uncertain"]);
const SHA = /^[0-9a-f]{40}$/;
const short = (sha) => String(sha ?? "none").slice(0, 9);
const present = (value) => typeof value === "string" && value.trim().length > 0;
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

const label = (c) => (c.workflow ? `${c.workflow} / ${c.name}` : c.name);
function ciBlockers(checks, required, head) {
  const out = [];
  if (!checks.length) out.push(`no CI check has run on ${head}`);
  for (const c of checks) if (c.result === "failed") out.push(`check ${label(c)} concluded ${c.state} on ${head}`);
  const pending = checks.filter((c) => c.result === "pending");
  if (pending.length) out.push(`check${pending.length > 1 ? "s" : ""} ${pending.map(label).join(", ")} still pending on ${head}; readiness may precede CI, but a merge may not`);
  for (const name of required) {
    const runs = checks.filter((c) => c.name === name);
    if (!runs.length) out.push(`required check ${name} has not run on ${head}`);
    for (const c of runs) if (c.result === "skipped") out.push(`required check ${label(c)} was skipped on ${head}, so it did not run`);
  }
  return out;
}

export function redRepair(verdict, client, git, head) {
  if (verdict.verdict !== "red") return null;
  const containsRed = SHA.test(verdict.head ?? "") ? git.isAncestor(verdict.head, head) : false;
  return { containsRed, failedJobs: failedJobsOf(client, verdict.run) };
}

function repairGaps(verdict, repair, checks, head) {
  if (!repair) return [`the red run's jobs were not read`];
  const gaps = [];
  if (!repair.containsRed) gaps.push(`head ${short(head)} does not contain ${short(verdict.head)}, the commit main's run failed on`);
  if (typeof repair.failedJobs === "string") return [...gaps, repair.failedJobs];
  if (!repair.failedJobs.length) return [...gaps, `no failed job of run ${verdict.run} could be read`];
  for (const name of repair.failedJobs) {
    const c = checks.find((x) => x.workflow === REPOSITORY_WORKFLOW && x.name === name);
    if (!c) gaps.push(`job ${name} has not run on ${short(head)}`);
    else if (c.result !== "passed") gaps.push(`job ${name} was ${c.result} on ${short(head)}`);
  }
  return gaps;
}

const MERGE_STATES = {
  BEHIND: "GitHub reports the branch behind main (BEHIND), so the branch protection requires an up-to-date branch; merge main into it and let CI run on the new head",
  BLOCKED: "GitHub reports the merge blocked (BLOCKED): a required review, check or rule of the branch protection is unmet, and it is never bypassed",
  DIRTY: "GitHub reports merge conflicts with main (DIRTY)",
  UNSTABLE: "GitHub reports a failing check (UNSTABLE)",
  DRAFT: "GitHub reports the PR as a draft (DRAFT)",
};
const mergeStateBlocker = (s) => MERGE_STATES[s] ?? `GitHub has not settled whether the PR can merge (${s ?? "no merge state"}); read it again shortly`;

export function gatherFacts({ record, ticket, pr, client, git }) {
  const pull = client.pull(pr);
  const protection = client.protection(TARGET), comments = client.comments(pr, ticket);
  let mainRuns;
  try { mainRuns = client.mainRuns(TARGET); } catch (error) { mainRuns = `${TARGET}'s workflow runs could not be read: ${String(error.stderr || error.message).trim().split("\n")[0]}`; }
  const filed = Object.fromEntries(completingTickets(record, ticket).map((e) => { try { return [e.number, client.issue(e.number).state]; } catch (error) { return [e.number, `unreadable (${String(error.stderr || error.message).trim().split("\n")[0]})`]; } }));
  git.fetch(pr);
  const originMain = git.main();
  const containsMain = git.isAncestor(originMain, pull.head);
  const redRepairFacts = redRepair(mainVerdict(mainRuns), client, git, pull.head);
  const chain = git.cleanChain(pull.head, originMain);
  const treeIdentical = typeof git.treeIdenticalInChain === "function"
    ? git.treeIdenticalInChain(pull.head, chain)
    : typeof git.treeIdenticalChain === "function"
      ? git.treeIdenticalChain(pull.head)
      : [pull.head];
  let priorFailedAttempts = [];
  let flakeIssues = [];
  let ownedFlakes = new Set();
  let priorAttemptsError = null;
  if (typeof client.suiteRunsForSha === "function" && typeof client.attemptJobs === "function") {
    try {
      priorFailedAttempts = collectPriorFailedSuiteAttempts({
        codeRepo: repositoriesOf(record).code,
        pr,
        head: pull.head,
        treeIdenticalShas: treeIdentical,
        checks: pull.checks ?? [],
        runsForSha: (sha) => client.suiteRunsForSha(sha),
        attemptJobs: (runId, attempt) => client.attemptJobs(runId, attempt),
      });
      if (priorFailedAttempts.length && typeof client.flakeIssues === "function") {
        flakeIssues = client.flakeIssues();
        ownedFlakes = collectOwnedFlakes(record, client);
      }
    } catch (error) {
      priorAttemptsError = String(error.stderr || error.message).trim().split("\n")[0];
    }
  }
  return { pull, originMain, protection, comments, mainRuns, redRepair: redRepairFacts, filed, chain, treeIdentical, priorFailedAttempts, priorAttemptsError, flakeIssues, ownedFlakes, containsMain, ciMain: containsMain ? originMain : git.mergeBase(pull.head, originMain) };
}

export function collectOwnedFlakes(record, client = null, machine = null) {
  const owned = new Set();
  for (const [n, t] of Object.entries(record.tickets ?? {})) {
    if (t && (t.owner || t.pending)) owned.add(Number(n));
  }
  let observed = machine;
  if (!observed && record.checkout) {
    try { observed = observeWriterMachine(record); } catch {}
  }
  for (const entry of observed?.records ?? []) {
    const other = entry?.record;
    if (!other) continue;
    for (const [n, t] of Object.entries(other.tickets ?? {})) {
      if (t && (t.owner || t.pending)) owned.add(Number(n));
    }
  }
  if (typeof client?.openFlakePullTickets === "function") {
    for (const n of client.openFlakePullTickets() ?? []) owned.add(Number(n));
  }
  return owned;
}

function acceptanceOn(decisions, chain) {
  const direct = acceptanceApplies(decisions, chain[0]);
  if (direct.applies || !direct.decision || !chain.includes(direct.decision.head)) return direct;
  const there = acceptanceApplies(decisions, direct.decision.head);
  return there.applies ? { ...there, reason: `${there.reason}; the head adds only clean merges of ${TARGET} and tree-identical commits after it` } : direct;
}

const requiresDependencies = (record, t, ticket) => t.number === ticket || (!t.delivered && !closedBeforeRun(record, t));

export function dependencyBlockers(record, snapshot, { t, number, pr, pull }) {
  snapshot = withDeliveries(record, snapshot);
  const blockers = [];
  const delivered = snapshot.tickets.filter((x) => x.deliveredBy?.ticket === number);
  const carried = new Set([number, ...delivered.map((x) => x.number)]);
  const historic = new Set(snapshot.tickets.filter((x) => closedBeforeRun(record, x)).map((x) => x.number));
  for (const n of finishedContainers(record, snapshot).closed) historic.add(n);
  for (const x of [t, ...delivered].filter(Boolean)) {
    const dependencies = requiresDependencies(record, x, number);
    if (!dependencies && !x.recordedDelivery) continue;
    if (dependencies) for (const b of x.blockers ?? []) {
      if (b.delivered || requestMet(b) || historic.has(b.number) || (x.number !== number && carried.has(b.number))) continue;
      blockers.push(b.request ? `#${x.number} is held by maintainer request #${b.number}, which is open; PR #${pr} merges once the maintainer closes it or it goes ahead without them` : `#${x.number} is blocked by #${b.number} (${b.state}); its deliverable must be on origin/${TARGET} before PR #${pr} merges`);
    }
    if (x.number === number) continue;
    if (dependencies && !(pull.closes ?? []).includes(x.number)) blockers.push(`PR #${pr} delivers #${x.number} but does not close it`);
    const held = record.tickets[x.number] ?? {};
    if (held.owner || held.pending || (x.worktrees?.length && !writerKnownEnded(held))) blockers.push(`#${x.number}, delivered by #${number}, still holds a writer, pending start or unsettled worktree`);
  }
  return blockers;
}

export function admission(record, { ticket: number, pr, snapshot, facts, git, running = null }) {
  snapshot = withDeliveries(record, snapshot);
  const { pull, comments, originMain, chain, protection, ciMain, containsMain } = facts;
  const head = pull.head, blockers = [];
  if (record.invocation?.merging !== "coordinator") blockers.push(`the run records that the maintainer merges (merging ${record.invocation?.merging ?? "not recorded"}), so no PR of this run merges here`);
  else if (!coordinatorMerges(record)) blockers.push(`the run's recorded grant ("${record.authority?.merge}") or its quoted request ("${record.invocation?.text}") does not let the coordinator merge`);
  if (!record.checkpoints) blockers.push("checkpoints are not enabled for this run, so a merge's intent could not be saved where another machine finds it; run checkpoint.mjs enable first");
  const own = record.tickets[number];
  let writers = [];
  if (own) { try { writers = writersOf(own, number); } catch (error) { writers = null; blockers.push(error.message); } }
  if (writers?.includes(record.coordinator.session)) blockers.push(`${record.coordinator.session} wrote for #${number}, and a writer never merges its own work`);
  const isFlakeLane = Boolean(record.flakes?.[number]);
  const reposConfig = readRepos();
  const t = snapshot.repository === record.repository && snapshot.issue?.number === record.issue
    ? (isFlakeLane ? (snapshot.flakes ?? []).find((x) => x.number === number) : snapshot.tickets.find((x) => x.number === number))
    : undefined;
  if (snapshot.repository !== record.repository || snapshot.issue?.number !== record.issue) blockers.push("the snapshot is of another repository or parent issue");
  else if (!t) blockers.push(isFlakeLane ? `flake Bug #${number} is missing from the snapshot of ${snapshot.observedAt}; snapshot again` : `#${number} is not a sub-issue of issue #${record.issue} in the snapshot of ${snapshot.observedAt}`);
  else if (isFlakeLane && t.parent !== reposConfig.testFlakesUmbrella) blockers.push(`flake Bug #${number} is ${t.parent ? `parented under #${t.parent}` : "unparented"}, not a sub-issue of the standing Test Flakes umbrella #${reposConfig.testFlakesUmbrella}`);
  else if (isFlakeLane && (t.type !== "Bug" || !(t.labels ?? []).includes(reposConfig.flakeLabel))) blockers.push(`flake Bug #${number} must have issue type Bug and carry label "${reposConfig.flakeLabel}" (found type=${t.type ?? "none"}, labels=[${(t.labels ?? []).join(", ")}])`);
  else if (t.container) blockers.push(`#${number} is a container; its sub-issues merge their own PRs`);
  else if (t.deliveredBy) blockers.push(`#${number} is delivered by #${t.deliveredBy.ticket}'s PR; the merge is #${t.deliveredBy.ticket}'s`);
  else if (!t.prs.some((p) => p.number === pr)) blockers.push(`PR #${pr} is not one of #${number}'s PRs in the snapshot of ${snapshot.observedAt}`);
  else if (t.prs.filter((p) => p.state === "OPEN").length > 1) blockers.push(`#${number} has open PRs ${t.prs.filter((p) => p.state === "OPEN").map((p) => `#${p.number}`).join(", ")}; which one delivers it is the maintainer's decision`);
  if (branchTicket(pull.branch) !== number) blockers.push(`PR #${pr}'s branch ${pull.branch} is not #${number}'s`);
  const names = repositoriesOf(record), ref = names.split ? `${names.tickets}#${number}` : `#${number}`;
  if (!(pull.closes ?? []).includes(number)) blockers.push(`PR #${pr} does not close ${ref} (its body has no Closes ${ref}), so merging it would leave the ticket open`);
  blockers.push(...dependencyBlockers(record, snapshot, { t, number, pr, pull }));
  for (const e of completingTickets(record, number)) {
    const fref = names.split ? `${names.tickets}#${e.number}` : `#${e.number}`;
    if (e.outcome.kind === "maintainer") { const asked = e.outcome.maintainerRequest; blockers.push(`${fref}, filed during the run, waits on the maintainer's answer to "${e.outcome.question}"${asked ? ` in maintainer request ${names.split ? `${names.tickets}#${asked.number}` : `#${asked.number}`} (${asked.url})` : ""}, and the PR holds until it is recorded (triage, or interim for an accepted narrow fix)`); continue; }
    const seen = facts.filed?.[e.number] ?? "unread";
    if (seen === "closed" || (pull.closes ?? []).includes(e.number)) continue;
    blockers.push(`${fref}, filed during the run, completes #${number}'s fix (${e.outcome.reason}) and is ${seen}, but PR #${pr} does not close it; send the PR back to its writer for the proper fix with Closes ${fref}, or record the maintainer's interim decision with issue-run.mjs interim`);
  }
  if (pull.state !== "OPEN") blockers.push(`PR #${pr} is ${pull.state}`);
  if (pull.isDraft) blockers.push(`PR #${pr} is a draft; it merges only once it is ready and approved at its head`);
  else if (pull.approved !== true) blockers.push(`PR #${pr} is ready but carries no approval of its head ${head} by ${pull.approver ?? "the App"}, so it is still under review or unfinished; its writer approves the head through review-pr's approval tool once every readiness condition holds`);
  if (pull.base !== TARGET) blockers.push(`PR #${pr} targets ${pull.base}, not ${TARGET}`);
  for (const op of (record.operations ?? []).filter((o) => o.pr === pr && o.kind !== "close" && OPEN.has(o.state) && o.id !== running)) blockers.push(`${operationText(op)} ${op.id} at ${op.expectHead} is ${op.state}; settle it with checkpoint.mjs reconcile-operations before any new merge`);
  const trusted = writers === null ? [] : trustedCoordinators(record, number);
  const decisions = restore(comments, { trusted, record, pr });
  const latest = decisions.filter((d) => d.effective).at(-1);
  if (latest && ["maintainer", "repair"].includes(latest.kind)) blockers.push(`decision ${latest.id} (${latest.kind}) is in force; ${latest.kind === "maintainer" ? `the ticket waits for the maintainer's answer${latest.maintainerRequest ? ` in maintainer request #${latest.maintainerRequest.number} (${latest.maintainerRequest.url})` : ""}` : "the repair is decided again once it is verified"}, and a later coordinator decision replaces it`);
  const a = acceptanceOn(decisions, chain);
  const disposition = a.applies ? "accepted-unreviewed" : "reviewed";
  const covered = a.applies ? a.decision.head : head;
  const acceptance = a.applies ? { id: a.decision.id, comment: a.decision.comment, head: a.decision.head } : null;
  const required = [...new Set([...REPOSITORY_GATES, ...protection.required])];
  const where = { pr, head };
  const counted = countedChecks(pull.checks, where);
  const checks = classifyChecks(counted, required);
  blockers.push(...ciBlockers(checks, required, head));
  if (facts.priorAttemptsError) {
    blockers.push(`prior ${REPOSITORY_WORKFLOW} attempts on ${short(head)} could not be read (${facts.priorAttemptsError}); read the pull request again`);
  } else if (Array.isArray(facts.priorFailedAttempts) && facts.priorFailedAttempts.length) {
    const owned = facts.ownedFlakes instanceof Set ? facts.ownedFlakes : collectOwnedFlakes(record);
    blockers.push(...priorAttemptBlockers({
      failures: facts.priorFailedAttempts,
      flakeIssues: facts.flakeIssues ?? [],
      requireClaim: true,
      ownedFlakes: owned,
    }));
  }
  const foreign = pull.checks.filter((c) => !counted.includes(c));
  if (pull.checks.some((c) => c.runUnread)) blockers.push(`a ${REPOSITORY_WORKFLOW} run in PR #${pr}'s checks could not be read, so it may be the PR's own run of ${head} and newer than any run that passed; read the pull request again`);
  if (foreign.length && suiteGate(pull.checks, where).result !== "passed") blockers.push(`only the PR's own ${REPOSITORY_WORKFLOW} run counts, a pull_request run of ${head} that names PR #${pr}, and the checks here come from ${[...new Set(foreign.map((c) => foreignReason(c, where)))].join("; ")}; a dispatched run informs its writer but never stands in for the PR's own run, which starts when the PR is marked ready on that head`);
  const verdict = mainVerdict(facts.mainRuns);
  const unrepaired = verdict.verdict === "red" ? repairGaps(verdict, facts.redRepair, checks, head) : [];
  const mainCi = verdict.verdict === "red" ? { ...verdict, repair: unrepaired.length === 0 } : verdict;
  if (unrepaired.length) blockers.push(`${TARGET}'s own CI is red: the latest completed push run of ${REPOSITORY_WORKFLOW} on ${TARGET} concluded ${mainCi.conclusion} at ${mainCi.head ?? "an unknown commit"}${mainCi.url ? ` (${mainCi.url})` : ""}; only a PR that repairs it merges on a red ${TARGET}, and this one does not: ${unrepaired.join("; ")}`);
  if (pull.mergeable === "CONFLICTING") blockers.push(`PR #${pr} conflicts with ${TARGET}`);
  if (!MERGEABLE.has(pull.mergeState)) blockers.push(mergeStateBlocker(pull.mergeState));
  if (protection.mergeQueue) blockers.push(`${TARGET} requires a merge queue, which this gate does not drive; the maintainer merges`);
  const unique = [...new Set(blockers)];
  return {
    ticket: number, pr, head, base: pull.base, originMain, admitted: unique.length === 0,
    disposition, ...(acceptance && { acceptance }),
    mergedSince: covered ? chain.slice(0, chain.indexOf(covered)) : [],
    ciMain, containsMain, mainCi,
    checks, required, requiredFrom: protection.source, blockers: unique,
  };
}

export const gateSummary = (g) => ({ disposition: g.disposition, ...(g.acceptance && { acceptance: g.acceptance }), mergedSince: g.mergedSince, originMain: g.originMain, ciMain: g.ciMain, containsMain: g.containsMain, mainCi: g.mainCi, checks: g.checks.map(({ name, workflow, result }) => ({ name, workflow, result })) });

export function remoteOwnership(record, opId) {
  const state = fetchState(record.checkout, record.checkpoints.remote, record.repository, record.issue, repositoriesOf(record).tickets);
  if (!state) return [`${stateBranch(record.issue)} is missing on ${record.checkpoints.remote}`];
  if (state.checkpoint.coordinator.session !== record.coordinator.session) return [`issue #${record.issue} has been taken over: checkpoint ${state.checkpoint.seq} names coordinator ${state.checkpoint.coordinator.session}`];
  if (!(state.checkpoint.operations ?? []).some((o) => o.id === opId && o.state === "intent")) return [`operation ${opId}'s intent is not on ${stateBranch(record.issue)}`];
  return [];
}

export function finalGate({ current, opId, ownership, takeSnapshot, premises, readScope, git, main, call, scopeOf = snapshotScope, refreshMain = false, lastCheck = () => [] }) {
  for (;;) {
    let owned, snapshot, held, scope, now;
    try {
      owned = ownership(current(), opId);
      snapshot = takeSnapshot();
      held = premises(current(), snapshot);
      scope = readScope();
      now = (git.fetch(), git.main());
    } catch (error) { return { called: false, error }; }
    const judged = scopeOf(snapshot);
    const moved = [
      ...(scope.slices.join() === judged.slices.join() ? [] : [`the parent issue's slices changed during the final checks, from ${judged.slices.join(", ") || "none"} to ${scope.slices.join(", ") || "none"}`]),
      ...(scope.acceptanceSha256 === judged.acceptanceSha256 ? [] : ["the parent issue's acceptance criteria changed during the final checks"]),
    ];
    const admittedMain = refreshMain ? held.again.originMain : main;
    if (refreshMain && !owned.length && (now !== admittedMain || (snapshot.originMain && snapshot.originMain !== now))) continue;
    const blockers = [...owned, ...held.blockers, ...moved, ...(now === admittedMain ? [] : [`origin/${TARGET} moved from ${admittedMain} to ${now}`])];
    if (blockers.length) return { called: false, blockers, held };
    const late = lastCheck();
    if (late.length) return { called: false, blockers: late, held };
    try { return { called: true, value: call(), held }; }
    catch (error) { return { called: true, error, held }; }
  }
}

export function mergeScope(snapshot, ticket, record = {}) {
  snapshot = withDeliveries(record, snapshot);
  const allTickets = [...(snapshot.tickets ?? []), ...(snapshot.flakes ?? [])];
  const members = allTickets.filter((t) => t.number === ticket || t.deliveredBy?.ticket === ticket);
  const history = (t) => t ? {
    state: t.state, stateReason: t.stateReason ?? null, closedAt: t.closedAt ?? null,
    prs: (t.prs ?? []).filter((p) => branchTicket(p.branch) === t.number && ["OPEN", "MERGED"].includes(p.state)).map((p) => [p.number, p.state]).sort((a, b) => a[0] - b[0]),
    worktrees: t.worktrees?.length ?? 0,
  } : null;
  const finished = finishedContainers(record, snapshot).closed;
  const slices = members.map((t) => JSON.stringify({
    number: t.number, state: t.state, stateReason: t.stateReason ?? null, closedAt: t.closedAt ?? null,
    container: t.container, deliveredBy: t.deliveredBy ? { ticket: t.deliveredBy.ticket, via: t.deliveredBy.via, pr: t.deliveredBy.pr } : null,
    blockers: [...(requiresDependencies(record, t, ticket) ? t.blockers ?? [] : [])].sort((a, b) => a.number - b.number).map((b) => ({ ...b, history: history(allTickets.find((x) => x.number === b.number)), finishedContainer: finished.has(b.number) })),
    delivered: t.delivered ?? false, recorded: t.recordedDelivery ? `${t.recordedDelivery.closedAt} ${t.recordedDelivery.time}` : null, worktrees: (t.worktrees ?? []).map((w) => w.path).sort(),
    prs: (t.prs ?? []).map((p) => ({ number: p.number, state: p.state, head: p.head, branch: p.branch })).sort((a, b) => a.number - b.number),
  })).sort();
  return { slices, acceptanceSha256: null };
}

export function deleteMergedBranch({ pr, back, head, onMain, client, git }) {
  const branch = back.branch, said = (state, reason) => ({ name: branch ?? null, state, reason });
  if (!branch) return said("kept", `PR #${pr} names no head branch`);
  if (back.crossRepository) return said("kept", "it is in another repository");
  if (branch === back.base || branch === TARGET) return said("kept", "it is a base branch");
  try {
    const tip = git.remoteTip(branch);
    if (tip === null) return said("gone", "it was already deleted on the remote");
    if (tip !== head) return said("kept", `its tip ${tip} is not the admitted head ${head}`);
    if (onMain !== true || !git.isAncestor(head, git.main())) return said("kept", `the admitted head ${head} is not known to be on origin/${TARGET}`);
    const using = client.openPullsUsing(branch);
    if (using.length) return said("kept", `open ${using.map((n) => `PR #${n}`).join(", ")} still uses it`);
  } catch (error) { return said("kept", `whether it may go could not be read: ${norm(error.stderr || error.message)}`); }
  let refusal = null;
  try { git.deleteRemoteBranch(branch, head); } catch (error) { refusal = norm(error.stderr || error.message); }
  try {
    const left = git.remoteTip(branch);
    if (left === null) return refusal ? said("gone", `it was deleted on the remote, though this deletion failed: ${refusal}`) : said("deleted", `its tip was the admitted head ${head}, which is on origin/${TARGET}`);
    return said("failed", `it reads back at ${left}${refusal ? `: ${refusal}` : ""}`);
  } catch (error) { return said("uncertain", `it could not be read back: ${norm(error.stderr || error.message)}`); }
}

export function mergeAdmitted(file, { coordinator, expectRevision, ticket, pr, expectHead, takeSnapshot, readScope, client, git, afterIntent, ownership = remoteOwnership, checkWatch = () => {} }) {
  const record = readRecord(file);
  if (record.coordinator.session !== coordinator) throw new Error(`Issue #${record.issue} is coordinated by ${record.coordinator.session}; ${coordinator} may not merge for it`);
  let gate = admission(record, { ticket, pr, snapshot: takeSnapshot(), facts: gatherFacts({ record, ticket, pr, client, git }), git });
  if (expectHead !== undefined && gate.head !== expectHead) gate = { ...gate, admitted: false, blockers: [...gate.blockers, `the head moved from ${expectHead}, whose checks were awaited, to ${gate.head}`] };
  if (!gate.admitted) return { admitted: false, merged: false, gate };
  const planned = updateRecord(file, { expectRevision, coordinator }, (r) => {
    const op = intent(r, { kind: "merge", ticket, pr, expectHead: gate.head, evidence: `admitted as ${gate.disposition}` });
    op.gate = gateSummary(gate);
    return op;
  });
  const op = planned.output;
  const notRun = (reason) => { updateRecord(file, { expectRevision: planned.record.revision, coordinator }, (r) => { outcome(r, { id: op.id, state: "failed", evidence: `not run: ${reason}` }); }); };
  try { afterIntent?.(); }
  catch (error) { notRun(error.message); throw error; }
  const final = finalGate({
    current: () => readRecord(file), opId: op.id, ownership, takeSnapshot, git, main: gate.originMain,
    readScope: () => mergeScope(takeSnapshot(), ticket, readRecord(file)), scopeOf: (snapshot) => mergeScope(snapshot, ticket, readRecord(file)), refreshMain: true,
    premises: (rec, snapshot) => {
      const again = admission(rec, { ticket, pr, snapshot, facts: gatherFacts({ record: rec, ticket, pr, client, git }), git, running: op.id });
      const blockers = !again.admitted ? again.blockers : again.head !== gate.head ? [`the head moved from ${gate.head} to ${again.head}`] : [];
      return { blockers, again };
    },
    lastCheck: () => { try { checkWatch(); return []; } catch (error) { return [error.message]; } },
    call: () => {
      let last;
      try { last = client.approval(pr); } catch (error) { return { ok: false, notCalled: true, message: `right before the merge call PR #${pr}'s state and approval could not be read (${String(error.stderr || error.message).trim().split("\n")[0]})` }; }
      if (last.state !== "OPEN" || last.isDraft || last.approved !== true || last.head !== gate.head) return { ok: false, notCalled: true, message: `right before the merge call PR #${pr} was ${last.state === "OPEN" ? (last.isDraft ? "a draft" : last.approved !== true ? "ready without an approval of its head" : "ready") : last.state} at ${last.head}, not ready and approved at ${gate.head}` };
      return client.merge(pr, gate.head);
    },
  });
  if (!final.called && final.error) { notRun(`the gate could not be checked again after the intent was saved: ${final.error.message}`); throw final.error; }
  if (!final.called) {
    const why = final.blockers.join("; ");
    notRun(`while the intent was saved, ${why}; run the gate again`);
    return { admitted: true, merged: false, operation: op.id, state: "failed", evidence: `not run: ${why}`, gate, recheck: final.held?.again };
  }
  gate = final.held.again;
  const call = final.error ? { ok: false, interrupted: true, message: final.error.message } : final.value;
  let back = null, readError = null;
  try { back = client.pull(pr); } catch (error) { readError = error.message; }
  const refused = !call.ok && !call.interrupted && GITHUB_REFUSAL.test(call.message ?? "");
  const said = call.ok ? "returned success" : `${refused ? "was refused by GitHub" : call.interrupted ? "was interrupted" : "failed without GitHub's answer"} (${call.message})`;
  let state, evidence, merged = null;
  if (call.notCalled) { state = "failed"; evidence = `not run: ${call.message}; nothing was merged`; }
  else if (!back) { state = "uncertain"; evidence = `the merge call ${said}, and PR #${pr} could not be read back (${readError})`; }
  else if (back.state === "MERGED" && back.head === gate.head && back.mergeCommit) {
    let onMain = null;
    try { git.fetch(); onMain = git.isAncestor(back.mergeCommit, git.main()); } catch (error) { onMain = null; readError = error.message; }
    merged = { ...landing({ gate: gateSummary(gate) }, back.mergeCommit, git.firstParent), onMain };
    state = "confirmed";
    evidence = `PR #${pr} reads back merged as ${back.mergeCommit} at ${gate.head}${onMain ? `; the merge commit is on origin/${TARGET}` : onMain === false ? `; the merge commit is not on origin/${TARGET} yet` : `; whether it is on origin/${TARGET} could not be read (${readError})`}${landingText(merged, gate.ciMain)}`;
  } else if (back.state === "MERGED") { state = "uncertain"; evidence = `PR #${pr} reads back merged at ${back.head}, not at ${gate.head}; reconcile-operations settles it`; }
  else if (refused) { state = "failed"; evidence = `the merge call ${said}, and PR #${pr} reads back ${back.state} at ${back.head}; nothing was merged`; }
  else { state = "uncertain"; evidence = `the merge call ${said}, and PR #${pr} reads back ${back.state} at ${back.head}; the request may still land, so reconcile-operations settles it`; }
  const settled = updateRecord(file, { expectRevision: planned.record.revision, coordinator }, (r) => { const o = outcome(r, { id: op.id, state, evidence }); o.gate = gateSummary(gate); if (merged) Object.assign(o, merged); });
  let revision = settled.record.revision, headBranch = null;
  if (state === "confirmed") {
    headBranch = deleteMergedBranch({ pr, back, head: gate.head, onMain: merged.onMain, client, git });
    try {
      revision = updateRecord(file, { expectRevision: revision, coordinator }, (r) => {
        r.operations.find((o) => o.id === op.id).headBranch = headBranch;
        r.log.push({ time: new Date().toISOString(), event: "head-branch", id: op.id, pr, ...headBranch });
      }).record.revision;
    } catch (error) { headBranch = { ...headBranch, unrecorded: error.message }; }
  }
  return { admitted: true, merged: state === "confirmed", operation: op.id, state, evidence, ...(merged ?? {}), ...(headBranch && { headBranch }), revision, gate };
}

function slices(record, snapshot) {
  snapshot = withDeliveries(record, snapshot);
  const prOf = (t) => (t.deliveredBy?.pr ? snapshot.tickets.find((x) => x.number === t.deliveredBy.ticket)?.prs.find((p) => p.number === t.deliveredBy.pr) ?? null : null);
  return snapshot.tickets.filter((t) => !t.container).map((t) => {
    const viaDeliverer = prOf(t);
    const prs = t.recordedDelivery ? [] : t.deliveredBy ? (viaDeliverer ? [viaDeliverer] : []) : t.prs;
    const merged = prs.find((p) => p.state === "MERGED" && p.mergeCommit);
    const op = merged && (record.operations ?? []).find((o) => o.kind === "merge" && o.pr === merged.number && o.state === "confirmed");
    const history = !(t.state === "closed" && t.delivered) && closedBeforeRun(record, t);
    return { number: t.number, title: t.title, deliveredBy: t.deliveredBy ?? null, recorded: t.recordedDelivery ?? null, history, delivered: (t.state === "closed" && t.delivered) || history, pr: merged?.number ?? prs.find((p) => p.state === "OPEN")?.number ?? null, mergeCommit: merged?.mergeCommit ?? null, gate: op?.gate ?? null, operation: op?.id ?? null, baseMoved: op ? op.baseMoved ?? null : false, mergedOnto: op?.mergedOnto ?? null, state: t.state, open: prs.filter((p) => p.state === "OPEN").map((p) => p.number) };
  });
}

function containerLines(record, snapshot) {
  const finished = finishedContainers(record, snapshot).closed;
  return snapshot.tickets.filter((t) => t.container).map((t) => {
    const op = (record.operations ?? []).filter((o) => o.kind === "close" && o.pr === t.number && o.state === "confirmed").at(-1);
    if (t.state !== "closed") return `- #${t.number}: open${record.containers?.[t.number] ? `; ${record.containers[t.number].unmet.map((c) => `unmet on ${TARGET} \`${short(record.containers[t.number].mainSha)}\`: ${c.criterion} (${norm(c.gap)})`).join("; ")}` : ""}`;
    if (!finished.has(t.number)) return `- #${t.number}: closed before all of its sub-issues were delivered`;
    if (!op?.container) return `- #${t.number}: closed outside this run's helper, with every sub-issue delivered`;
    const moved = op.container.criteria.filter((c) => c.status === "moved").map((c) => `; "${c.criterion}" moved to #${c.movedTo}`).join("");
    return `- #${t.number}: closed by the coordinator, with every sub-issue delivered and its criteria checked on ${TARGET} \`${short(op.container.mainSha)}\`${moved}`;
  });
}

function acceptances(record, snapshot) {
  const merged = new Map(snapshot.tickets.flatMap((t) => t.prs.filter((p) => p.state === "MERGED").map((p) => [p.number, p.head])));
  return Object.entries(record.tickets).filter(([n]) => !record.flakes?.[n]).flatMap(([n, t]) => (t.checkpoints ?? []).filter((d) => d.kind === "accept-unreviewed" && d.state === "published").map((d) => ({ ticket: Number(n), pr: d.pr, id: d.id, comment: d.published.comment, head: d.head, reason: d.reason ?? null, merged: merged.has(d.pr) ? merged.get(d.pr) : null })));
}

const REPORT_MARK = (id) => `<!-- orchestrate-issues final report: verification ${id} -->`;
export function finalReport(record, snapshot, v) {
  const names = repositoriesOf(record), link = (a) => names.commentUrl(names.thread(a.pr, a.ticket), a.comment);
  const rows = slices(record, snapshot).map((s) => {
    const how = s.history ? HISTORY : s.recorded ? `recorded delivery, not merged through this run: ${deliveryText(s.recorded)}` : !s.mergeCommit ? (s.open.length ? `open: PR ${s.open.map((p) => `#${p}`).join(", ")}` : "no merged PR")
      : !s.gate ? `merged as \`${short(s.mergeCommit)}\` outside this run's merge gate (by the maintainer or before this run merged)`
      : s.gate.disposition === "reviewed" ? `merged by the coordinator as \`${short(s.mergeCommit)}\`${s.gate.mergedSince.length ? ` plus ${s.gate.mergedSince.length} content-preserving commit${s.gate.mergedSince.length > 1 ? "s" : ""} (clean merges of ${TARGET} or tree-identical commits)` : ""}`
      : `merged by the coordinator as \`${short(s.mergeCommit)}\` under acceptance \`${s.gate.acceptance.id}\``;
    const landed = !s.gate ? "" : s.baseMoved ? `; it landed on ${TARGET} \`${short(s.mergedOnto)}\`, while its CI covered ${TARGET} \`${short(s.gate.ciMain ?? s.gate.originMain)}\`, so CI never ran on that combination before ${TARGET}'s own run` : s.baseMoved === null ? `; where it landed on ${TARGET} could not be read` : "";
    const by = s.deliveredBy && !s.history && !s.recorded ? `delivered by #${s.deliveredBy.ticket}'s PR: ` : "";
    return `| #${s.number} | ${s.delivered ? "delivered" : s.state} | ${s.pr ? prRef(names, s.pr) : ""} | ${qualifyPrs(names, by + how + landed).replace(/\|/g, "/")} |`;
  });
  const accepted = acceptances(record, snapshot), containers = containerLines(record, snapshot).map((line) => qualifyPrs(names, line));
  const missing = [...v.incomplete.map((t) => `- #${t.number}: ${t.action}`), ...v.unsettled.map((o) => `- unsettled ${o}`)].map((line) => qualifyPrs(names, line));
  return [
    REPORT_MARK(v.id),
    `## Final report: issue #${record.issue}`,
    "",
    `Verdict: ${v.verdict}. Verified on ${TARGET} at \`${v.mainSha}\` at ${v.time} by coordinator \`${v.coordinator}\`, from the snapshot of ${v.snapshotAt}.`,
    "",
    "### Slices",
    "",
    "| Ticket | State | PR | Integration |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "### Containers",
    "",
    ...(containers.length ? containers : ["None."]),
    "",
    "### Accepted unreviewed corrections",
    "",
    ...(accepted.length ? accepted.map((a) => `- #${a.ticket}, PR ${prRef(names, a.pr)}: decision \`${a.id}\` ([comment](${link(a)})) accepted head \`${short(a.head)}\`${a.reason ? ` (${a.reason})` : ""}; ${a.merged === null ? "the PR is not merged" : a.merged === a.head ? "that head merged" : `the PR merged at \`${short(a.merged)}\`, another head`}.`) : ["None."]),
    "",
    "### Acceptance criteria",
    "",
    ...v.criteria.map((c) => (c.status === "met" ? `- [x] ${c.criterion} Evidence: ${c.evidence.map(norm).join("; ")}` : `- [ ] ${c.criterion} Gap: ${norm(c.gap)}`)),
    "",
    "### Incomplete work",
    "",
    ...(missing.length ? missing : ["None."]),
    "",
    "### Next action",
    "",
    v.verdict === "complete" ? `None: every slice is delivered, on ${TARGET} or as the Slices table records, and every criterion has evidence, so this report accompanies the parent issue's closure.` : `The parent issue stays open. Resolve the incomplete work and the unmet criteria above, then verify again.`,
  ].join("\n");
}

export function verifyIssue(record, { snapshot, evidence, mainSha }) {
  if (snapshot.repository !== record.repository || snapshot.issue?.number !== record.issue) throw new Error("The snapshot is of another repository or parent issue");
  const criteria = snapshot.issue.criteria ?? [];
  if (!SHA.test(mainSha ?? "")) throw new Error("The verified main commit must be a full SHA");
  if (snapshot.originMain !== mainSha) throw new Error(`The snapshot saw origin/${TARGET} at ${snapshot.originMain}, but it is now ${mainSha}; snapshot again so the tickets and ${TARGET} agree`);
  if (snapshot.issue.acceptanceSha256 == null) throw new Error(`Issue #${record.issue} has no "Acceptance criteria" section, so nothing can be verified and the parent issue stays open on its merged PRs alone; add a heading named Acceptance criteria with the checklist to verify, then verify again`);
  if (!criteria.length) throw new Error(`Issue #${record.issue} lists no checklist under its "Acceptance criteria" heading, so nothing can be verified; add the criteria there, then verify again`);
  const rows = judgeCriteria(criteria, evidence, { shape: "{ \"criteria\": [ { \"criterion\", \"status\": \"met\" | \"unmet\", \"evidence\": [...], \"gap\" } ] }", owner: "the parent issue", shows: "list what shows it (a test, a check, a live run, a merged commit)", statuses: "met or unmet" });
  const incomplete = slices(record, snapshot).filter((s) => !s.delivered).map((s) => ({ number: s.number, action: s.state === "closed" ? `closed without a merged deliverable on ${TARGET}` : s.open.length ? `open, PR ${s.open.map((p) => `#${p}`).join(", ")} not merged` : "open with no merged PR" }));
  incomplete.push(...filedActions(record).map((f) => ({ number: f.number, action: f.unplaced ? "triaged separate with no umbrella it was attached under" : f.action === "triage-filed" ? "filed during the run, with no triage outcome" : `named as filed in #${f.from}'s writer's report, not confirmed and triaged` })));
  const unsettled = (record.operations ?? []).filter((o) => OPEN.has(o.state)).map((o) => `${operationText(o)} ${o.id} (${o.state})`);
  const verdict = !incomplete.length && !unsettled.length && rows.every((r) => r.status === "met") ? "complete" : "incomplete";
  const v = { id: randomUUID().slice(0, 8), time: new Date().toISOString(), coordinator: record.coordinator.session, mainSha, snapshotAt: snapshot.observedAt, verdict, criteria: rows, acceptanceSha256: snapshot.issue.acceptanceSha256 ?? null, incomplete, unsettled, tickets: snapshot.tickets.filter((t) => !t.container).map((t) => t.number) };
  v.deliveries = deliveryIdentities(record, snapshot);
  v.report = finalReport(record, snapshot, v);
  (record.verifications ??= []).push(v);
  record.log.push({ time: v.time, event: "issue-verification", id: v.id, verdict, mainSha });
  return { id: v.id, verdict, report: v.report };
}

export function closeIssue(file, { coordinator, expectRevision, verification: id, takeSnapshot, readScope, client, git, afterIntent, ownership = remoteOwnership }) {
  const record = readRecord(file);
  if (record.coordinator.session !== coordinator) throw new Error(`Issue #${record.issue} is coordinated by ${record.coordinator.session}; ${coordinator} may not close it`);
  if (!record.checkpoints) throw new Error("Checkpoints are not enabled for this run, so the closure's intent could not be saved where another machine finds it; run checkpoint.mjs enable first");
  const v = (record.verifications ?? []).at(-1);
  if (!v || v.id !== id) throw new Error(`Verification ${id} is not the run's latest${v ? ` (${v.id} is)` : ""}; close only on the latest verification`);
  if (v.verdict !== "complete") throw new Error(`Verification ${id} found the parent issue incomplete (${[...v.incomplete.map((t) => `#${t.number} ${t.action}`), ...v.criteria.filter((c) => c.status !== "met").map((c) => `unmet: ${c.criterion}`), ...v.unsettled].join("; ")}); the parent issue stays open`);
  const gaps = (rec, snapshot, running = null) => {
    if (snapshot.repository !== rec.repository || snapshot.issue?.number !== rec.issue) throw new Error("The snapshot is of another repository or parent issue");
    return { blockers: verificationGaps(rec, snapshot, { running }) };
  };
  const before = gaps(record, takeSnapshot()).blockers;
  if (!before.length) { git.fetch(); const now = git.main(); if (now !== v.mainSha) before.push(`origin/${TARGET} is ${now}, not the verified ${v.mainSha}`); }
  if (before.length) throw new Error(`Verification ${id} no longer holds: ${before.join("; ")}; verify the parent issue again`);
  if (client.issue(record.issue).state === "closed") throw new Error(`Issue #${record.issue} is already closed; nothing was recorded`);
  const planned = updateRecord(file, { expectRevision, coordinator }, (r) => intent(r, { kind: "close", ticket: r.issue, pr: r.issue, expectHead: v.mainSha, evidence: `verification ${v.id}` }));
  const op = planned.output;
  const notRun = (reason) => { updateRecord(file, { expectRevision: planned.record.revision, coordinator }, (r) => { outcome(r, { id: op.id, state: "failed", evidence: `not run: ${reason}` }); }); };
  try { afterIntent?.(); }
  catch (error) { notRun(error.message); throw error; }
  const gated = (call) => finalGate({ current: () => readRecord(file), opId: op.id, ownership, takeSnapshot, readScope, git, main: v.mainSha, premises: (rec, snapshot) => gaps(rec, snapshot, op.id), call });
  let existing;
  try { existing = client.comments(record.issue).find((c) => (c.body ?? "").includes(REPORT_MARK(v.id))) ?? null; }
  catch (error) { notRun(`the parent issue's comments could not be read for an earlier copy of the report: ${error.message}`); throw error; }
  return closeWithComment(file, { coordinator, planned, op, client, number: record.issue, body: v.report, existing, gated, notRun, text: {
    report: "the report",
    recheck: (when, error) => `the verification could not be checked again ${when === "post" ? "after the intent was saved" : "before the close call"}: ${error.message}`,
    stop: (blockers, comment) => (comment ? `after the report was posted in comment ${comment.id}, ${blockers.join("; ")}; that report's verification no longer holds, so verify the parent issue again` : `while the intent was saved, ${blockers.join("; ")}; verify the parent issue again`),
    notPosted: "the final report was not posted",
    subject: "the parent issue",
    evidence: ({ issue, comment, problem, called, state }) => (issue?.state === "closed" ? `Issue #${record.issue} reads back closed${comment ? `, with the final report in comment ${comment.id}` : ""}` : `${issue ? `Issue #${record.issue} reads back ${issue.state}` : "the parent issue was not read back"}${problem ? `: ${problem}` : called ? ": the close call returned success" : ""}${state === "uncertain" ? "; the request may still land, so reconcile-operations settles it" : ""}`),
  } });
}

function closeWithComment(file, { coordinator, planned, op, client, number, body, existing, gated, notRun, text }) {
  const stopped = (result, comment) => { notRun(text.stop(result.blockers, comment)); return { closed: false, operation: op.id, state: "failed", evidence: `not run: ${result.blockers.join("; ")}`, comment }; };
  const posted = gated(() => existing ?? client.createComment(number, body));
  if (!posted.called && posted.error) { notRun(text.recheck("post", posted.error)); throw posted.error; }
  if (!posted.called) return stopped(posted, null);
  let comment = null, problem = null, called = false, refused = false;
  try {
    if (posted.error) throw posted.error;
    const back = client.getComment(posted.value.id);
    if (norm(back.body) !== norm(body)) throw new Error(`comment ${posted.value.id} does not read back as ${text.report}`);
    comment = { id: back.id, url: back.url, reused: Boolean(existing) };
  } catch (error) { problem = `${text.notPosted}, so the close was not called: ${error.message}`; }
  if (comment) {
    const close = gated(() => client.closeIssue(number));
    if (!close.called && close.error) { notRun(text.recheck("close", close.error)); throw close.error; }
    if (!close.called) return stopped(close, comment);
    called = true;
    if (close.error) { refused = GITHUB_REFUSAL.test(`${close.error.stderr ?? ""} ${close.error.message}`); problem = `the close call ${refused ? "was refused by GitHub" : "failed without GitHub's answer"}: ${close.error.message}`; }
  }
  let issue = null;
  try { issue = client.issue(number); } catch (error) { problem = `${problem ? `${problem}; ` : ""}${text.subject} could not be read back: ${error.message}`; }
  const state = issue?.state === "closed" ? "confirmed" : !called || refused ? "failed" : "uncertain";
  const evidence = text.evidence({ issue, comment, problem, called, state });
  const settled = updateRecord(file, { expectRevision: planned.record.revision, coordinator }, (r) => { const o = outcome(r, { id: op.id, state, evidence }); if (comment) o.comment = comment; });
  return { closed: state === "confirmed", operation: op.id, state, evidence, comment, revision: settled.record.revision };
}

const containerProblems = (record, snapshot, number, running = null) => {
  if (snapshot.repository !== record.repository || snapshot.issue?.number !== record.issue) throw new Error("The snapshot is of another repository or parent issue");
  const t = snapshot.tickets.find((x) => x.number === number);
  if (!t?.container) return [`#${number} is not a container in issue #${record.issue}'s tree`];
  const own = record.tickets?.[number] ?? {};
  return [
    ...(t.state === "closed" ? [`#${number} is already closed`] : !finishedContainers(record, snapshot).ready.has(number) ? [`#${number} still has a sub-issue that is not closed with its deliverable on ${TARGET}`] : []),
    ...(t.claimedContainer ? [`a closing reference still claims #${number}`] : []),
    ...(own.owner || own.pending || t.worktrees?.length || t.prs?.some((p) => p.state === "OPEN") ? [`#${number} still has a writer, pending start, worktree or open PR`] : []),
    ...(record.operations ?? []).filter((o) => o.kind === "close" && o.pr === number && o.id !== running && OPEN_STATES.has(o.state)).map((o) => `${operationText(o)} (${o.id}) is ${o.state}; settle it with checkpoint.mjs reconcile-operations`),
  ];
};

function judgeCriteria(criteria, evidence, { shape, owner, shows, statuses, other = null }) {
  const given = evidence?.criteria;
  if (!Array.isArray(given)) throw new Error(`--evidence must hold ${shape}`);
  const unknown = given.filter((g) => !criteria.some((c) => norm(c.text) === norm(g?.criterion)));
  if (unknown.length) throw new Error(`The evidence names criteria ${owner} does not list: ${unknown.map((g) => JSON.stringify(g?.criterion)).join(", ")}`);
  return criteria.map((c) => {
    const matches = given.filter((g) => norm(g.criterion) === norm(c.text));
    if (matches.length !== 1) throw new Error(`The evidence ${matches.length ? `lists criterion ${c.index} ${matches.length} times` : `omits criterion ${c.index}`}: "${c.text}"`);
    const g = matches[0], row = { index: c.index, criterion: c.text, status: g.status };
    if (g.status === "met") {
      if (!Array.isArray(g.evidence) || !g.evidence.length || !g.evidence.every(present)) throw new Error(`Criterion ${c.index} is met only with evidence: ${shows}`);
      return { ...row, evidence: g.evidence };
    }
    if (g.status === "unmet") {
      if (!present(g.gap)) throw new Error(`Criterion ${c.index} is unmet; name the gap in gap`);
      return { ...row, gap: g.gap, ...(Array.isArray(g.evidence) && { evidence: g.evidence }) };
    }
    const extra = other?.(c, g, row);
    if (extra) return extra;
    throw new Error(`Criterion ${c.index}'s status must be ${statuses}`);
  });
}

const movedOwnerHolds = (snapshot, number, to) => { const t = snapshot.tickets.find((x) => x.number === to); return Boolean(t) && t.state !== "closed" && (t.blockers ?? []).some((b) => b.number === number); };

function judgeContainer(number, criteria, evidence, snapshot) {
  return judgeCriteria(criteria, evidence, {
    shape: '{ "criteria": [ { "criterion", "status": "met" | "unmet" | "moved", "evidence": [...], "gap", "movedTo", "reason" } ] }',
    owner: `#${number}`, shows: `list what on ${TARGET} shows it`, statuses: "met, unmet or moved",
    other: (c, g, row) => {
      if (g.status !== "moved") return null;
      if (!movedOwnerHolds(snapshot, number, g.movedTo)) throw new Error(`Criterion ${c.index} can move only to an open ticket in the tree that #${number} blocks; #${g.movedTo} is not one`);
      if (!present(g.reason)) throw new Error(`Criterion ${c.index} moves to #${g.movedTo}; say why in reason`);
      return { ...row, movedTo: g.movedTo, reason: g.reason };
    },
  });
}

export function containerComment(number, rows, mainSha, coordinator) {
  return [
    `<!-- orchestrate-issues container closure: #${number} at ${mainSha} -->`,
    "## Container closed",
    "",
    `Every sub-issue is closed with its deliverable on ${TARGET} or a delivery the run recorded with the maintainer's confirmation. Coordinator \`${coordinator}\` checked this container's acceptance criteria on ${TARGET} at \`${mainSha}\`.`,
    "",
    ...(rows.length ? rows.map((r) => (r.status === "met" ? `- [x] ${r.criterion} Evidence: ${r.evidence.map(norm).join("; ")}` : `- [ ] ${r.criterion} Moved to #${r.movedTo}, which this container blocks and which now owns this criterion: ${norm(r.reason)}`)) : ["This container lists no acceptance criteria."]),
  ].join("\n");
}

export function closeContainer(file, { coordinator, expectRevision, ticket, evidence, takeSnapshot, readScope, client, git, afterIntent, ownership = remoteOwnership }) {
  const record = readRecord(file);
  if (record.coordinator.session !== coordinator) throw new Error(`Issue #${record.issue} is coordinated by ${record.coordinator.session}; ${coordinator} may not close its containers`);
  if (!record.checkpoints) throw new Error("Checkpoints are not enabled for this run, so the closure's intent could not be saved where another machine finds it; run checkpoint.mjs enable first");
  const snapshot = takeSnapshot();
  const problems = containerProblems(record, snapshot, ticket);
  if (problems.length) throw new Error(`#${ticket} cannot close: ${problems.join("; ")}; nothing was recorded`);
  git.fetch();
  const mainSha = git.main();
  if (snapshot.originMain !== mainSha) throw new Error(`The snapshot saw origin/${TARGET} at ${snapshot.originMain}, but it is now ${mainSha}; check the criteria on the new ${TARGET} and run this again`);
  const judgedBody = client.issue(ticket).body;
  const acceptance = acceptanceHash(judgedBody);
  const rows = judgeContainer(ticket, parseCriteria(judgedBody), evidence, snapshot);
  const unmet = rows.filter((r) => r.status === "unmet").map((r) => ({ criterion: r.criterion, gap: r.gap }));
  if (unmet.length) {
    const held = updateRecord(file, { expectRevision, coordinator }, (r) => {
      (r.containers ??= {})[ticket] = { mainSha, time: new Date().toISOString(), unmet };
      r.log.push({ time: r.containers[ticket].time, event: "container-held", ticket, mainSha });
    });
    return { closed: false, verdict: "unmet", unmet, revision: held.record.revision };
  }
  const body = containerComment(ticket, rows, mainSha, coordinator);
  const planned = updateRecord(file, { expectRevision, coordinator }, (r) => {
    const o = intent(r, { kind: "close", ticket, pr: ticket, expectHead: mainSha, evidence: "container criteria checked" });
    o.container = { mainSha, acceptanceSha256: acceptance, criteria: rows };
    if (r.containers) delete r.containers[ticket];
    return o;
  });
  const op = planned.output;
  const notRun = (reason) => updateRecord(file, { expectRevision: planned.record.revision, coordinator }, (r) => { outcome(r, { id: op.id, state: "failed", evidence: `not run: ${reason}` }); });
  try { afterIntent?.(); }
  catch (error) { notRun(error.message); throw error; }
  const checked = (rec, snap) => [
    ...containerProblems(rec, snap, ticket, op.id),
    ...(acceptanceHash(client.issue(ticket).body) === acceptance ? [] : [`#${ticket}'s acceptance criteria changed after they were checked; check them again`]),
    ...rows.filter((r) => r.status === "moved" && !movedOwnerHolds(snap, ticket, r.movedTo)).map((r) => `#${r.movedTo}, which was to own criterion ${r.index}, is no longer an open ticket that #${ticket} blocks`),
  ];
  const scopeOf = (snap, hash = acceptance) => {
    const base = snapshotScope(snap);
    const tree = new Set([ticket]);
    for (let grew = true; grew;) { grew = false; for (const t of snap.tickets) if (tree.has(t.parent) && !tree.has(t.number)) { tree.add(t.number); grew = true; } }
    const members = snap.tickets.filter((t) => tree.has(t.number) && t.number !== ticket).map((t) => `#${t.number} under #${t.parent} ${t.state} ${t.stateReason ?? "-"} ${t.delivered ? "delivered" : "undelivered"}`).sort();
    members.push(`#${ticket} ready ${finishedContainers(readRecord(file), snap).ready.has(ticket)}`);
    const root = snap.tickets.find((t) => t.number === ticket);
    const self = `#${ticket} ${root?.state} ${root?.container ? "container" : "not-container"} claimed ${Boolean(root?.claimedContainer)} worktrees ${(root?.worktrees ?? []).map((w) => w.path).sort().join(",")} open ${(root?.prs ?? []).filter((p) => p.state === "OPEN").map((p) => p.number).sort().join(",")}`;
    const owners = rows.filter((r) => r.status === "moved").map((r) => `#${r.movedTo} owns criterion ${r.index} ${movedOwnerHolds(snap, ticket, r.movedTo) ? "holds" : "lost"}`);
    return { ...base, slices: [...base.slices, ...members, self, ...owners, `#${ticket} acceptance ${hash}`] };
  };
  const gated = (call) => finalGate({ current: () => readRecord(file), opId: op.id, ownership, takeSnapshot, readScope: () => scopeOf(takeSnapshot(), acceptanceHash(client.issue(ticket).body)), scopeOf, git, main: mainSha, premises: (rec, snap) => ({ blockers: checked(rec, snap) }), call });
  let existing;
  try { existing = client.comments(ticket).find((c) => norm(c.body) === norm(body)) ?? null; }
  catch (error) { notRun(`the container's comments could not be read: ${error.message}`); throw error; }
  return closeWithComment(file, { coordinator, planned, op, client, number: ticket, body, existing, gated, notRun, text: {
    report: "the closure comment",
    recheck: (_, error) => error.message,
    stop: (blockers) => blockers.join("; "),
    notPosted: "the closure comment was not posted",
    subject: "the container",
    evidence: ({ issue, comment, problem }) => (issue?.state === "closed" ? `#${ticket} reads back closed, with comment ${comment?.id}` : `#${ticket} ${issue ? `reads back ${issue.state}` : "was not read back"}${problem ? `: ${problem}` : ""}`),
  } });
}

const OPEN_STATES = new Set(["intent", "uncertain"]);

const NEXT_FOR_LEFT = "Remove each folder this run made (a registered worktree through clean-worktrees --remove) or name it in the final report";

function foldersLeftIn(scratch, own, deps) {
  if (scratch === path.dirname(scratch) || within(systemTemp(), scratch)) throw new Error("it is not a session's scratch directory");
  return unrecognisedDirs(scratch, deps, (error) => { throw error; }).filter((dir) => !within(own, dir) && !within(dir, own));
}

function recordedScratches(file, ticket, at, deps) {
  const root = path.dirname(ticket);
  const numbers = new Set([ticketOfFolder(ticket), ...Object.keys(JSON.parse(deps.readFile(file)).tickets ?? {}).map(Number)]);
  const found = new Map();
  for (const number of numbers) {
    const folder = path.join(root, `issue-${number}`);
    const link = behindLink(folder, at, deps);
    if (link) throw new Error(link);
    let entries;
    try { entries = deps.readEntries(folder); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    for (const { file: record, scratch, unread } of scratchRecordsIn(folder, entries, deps.readFile)) {
      if (unread) throw new Error(`${record} could not be read (${unread})`);
      found.set(process.platform === "win32" ? scratch.toLowerCase() : scratch, scratch);
    }
  }
  return [...found.values()].filter((scratch) => {
    try { deps.lstat(scratch); return true; }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
  });
}

export function leftInScratch(file, deps = liveDeps) {
  const folder = path.dirname(path.resolve(file));
  const parent = path.dirname(folder);
  if (ticketOfFolder(parent) !== null && path.basename(path.dirname(parent)).endsWith(".writer-jobs")) {
    let scratch = null;
    try {
      const at = { mainRoot: path.dirname(parent).slice(0, -".writer-jobs".length) };
      scratch = recordedScratches(file, parent, at, deps);
      const folders = scratch.flatMap((dir) => {
        const link = behindLink(dir, at, deps);
        if (link) throw new Error(link);
        return foldersLeftIn(dir, folder, deps);
      });
      return { scratch, folders, ...(folders.length && { next: NEXT_FOR_LEFT }) };
    } catch (error) { return { scratch, folders: null, reason: `the scratch directories this run's sessions recorded could not be checked: ${error.message}; list them by hand` }; }
  }
  const scratch = [parent, path.dirname(parent)].find((dir) => path.basename(dir) === "scratchpad") ?? parent;
  try {
    const folders = foldersLeftIn(scratch, folder, deps);
    return { scratch, folders, ...(folders.length && { next: NEXT_FOR_LEFT }) };
  } catch (error) { return { scratch, folders: null, reason: `the run's scratch directory could not be checked: ${error.message}; list it by hand` }; }
}

export function retireBlockers(record, snapshot) {
  const blockers = [];
  for (const [n, t] of Object.entries(record.tickets ?? {})) {
    if (t.owner) blockers.push(`#${n} still has a writer; release it first`);
    if (t.pending) blockers.push(`#${n} has a pending start; settle it first`);
  }
  for (const op of record.operations ?? []) if (OPEN_STATES.has(op.state)) blockers.push(`${operationText(op)} (${op.id}) is ${op.state}; settle it with checkpoint.mjs reconcile-operations`);
  if (snapshot.repository !== record.repository || snapshot.issue?.number !== record.issue) throw new Error("The snapshot is of another repository or parent issue");
  for (const t of snapshot.tickets ?? []) if (!t.container && t.state !== "closed") blockers.push(`slice #${t.number} is open`);
  const flakeByNumber = new Map((snapshot.flakes ?? []).map((f) => [f.number, f]));
  for (const [n, meta] of Object.entries(record.flakes ?? {})) {
    if (!meta?.claimed) continue;
    if (record.handoff?.state === "ready") continue;
    const num = Number(n);
    const snap = flakeByNumber.get(num);
    if (!snap) blockers.push(`claimed flake Bug #${num} is missing from the snapshot; snapshot again before retiring`);
    else if (snap.state !== "closed" || (!snap.delivered && snap.stateReason !== "completed")) {
      blockers.push(`claimed flake Bug #${num} is ${snap.state}${snap.state === "closed" ? " without a merged fix on origin/main" : ""}; finish and merge its PR (or complete a planned handoff) before retiring`);
    }
  }
  return blockers;
}

function retirePremises(file, { coordinator, evidence, snapshot }) {
  const record = readRecord(file);
  if (record.coordinator.session !== coordinator) throw new Error(`Issue #${record.issue} is coordinated by ${record.coordinator.session}; ${coordinator} may not retire its run`);
  if (!evidence) throw new Error("--evidence must say why the run is finished");
  const blockers = retireBlockers(record, snapshot);
  if (blockers.length) throw new Error(`Issue #${record.issue}'s run cannot retire: ${blockers.join("; ")}; nothing was changed`);
  const dir = path.dirname(path.resolve(file));
  const problem = recordFolderProblem(file, record);
  if (problem) throw new Error(`${problem}; nothing was changed`);
  const at = { mainRoot: mainCheckout(record.checkout) };
  const linked = () => behindLink(dir, at, liveDeps);
  const link = linked();
  if (link) throw new Error(`${link}; nothing was changed`);
  const pointer = pointerFile(record.checkout, repositoriesOf(record).tickets, record.issue);
  let named = null;
  try { named = readJson(pointer); } catch (error) { if (error.code !== "ENOENT") throw new Error(`The coordinator pointer ${pointer} is unreadable; preserve it and inspect it`); }
  if (named && path.resolve(String(named.record)) !== path.resolve(file)) throw new Error(`The coordinator pointer ${pointer} names ${named.record}, not this record; nothing was changed`);
  if (!record.retired && !named) throw new Error(`The coordinator pointer ${pointer} is missing, so this record no longer coordinates #${record.issue}; nothing was changed`);
  return { record, dir, at, linked, pointer, named };
}

export function retireRun(file, { coordinator, expectRevision, evidence, snapshot, save, archive = () => null, removeDir = removeJobDir, left = null }) {
  const { record, dir, at, linked, pointer, named } = retirePremises(file, { coordinator, evidence, snapshot });
  let revision = record.revision;
  if (!record.retired) {
    revision = updateRecord(file, { expectRevision, coordinator }, (r) => {
      r.retired = { time: new Date().toISOString(), evidence, ...left };
      r.log.push({ time: r.retired.time, event: "retired", evidence });
    }).record.revision;
  }
  const checkpoint = record.checkpoints ? save() : null;
  if (checkpoint && !checkpoint.saved) throw new Error(`The retirement is recorded at revision ${revision}, but its checkpoint was not saved (${checkpoint.reason}); the pointer and the record folder stay. Run retire again once the remote is reachable`);
  const late = linked();
  if (late) throw new Error(`The retirement is recorded at revision ${revision}, but ${late}; the pointer and the record folder stay`);
  const releaseRecord = acquire(file);
  try {
    const now = readRecord(file);
    const late = now.retired ? retireBlockers(now, snapshot) : ["the record is no longer marked retired"];
    if (now.revision !== revision || late.length) throw new Error(`The run record changed during retirement (revision ${now.revision}, retired at ${revision}${late.length ? `; ${late.join("; ")}` : ""}); the pointer and the record folder stay`);
  } finally { releaseRecord(); }
  let archived = null;
  if (checkpoint) {
    try { archived = archive(checkpoint.commit); }
    catch (error) { throw new Error(`The retirement is saved at revision ${revision}, but its state branch was not archived (${norm(error.message)}); the pointer and the record folder stay. Run retire again once that is settled`); }
  }
  if (named) {
    const release = acquire(pointer);
    try {
      let now = null;
      try { now = readJson(pointer); } catch (error) { if (error.code !== "ENOENT") throw new Error(`The coordinator pointer ${pointer} became unreadable during retirement; preserve it and inspect it`); }
      if (now && (path.resolve(String(now.record)) !== path.resolve(file) || now.coordinator !== named.coordinator || now.since !== named.since)) throw new Error(`The coordinator pointer ${pointer} was replaced during retirement and now names ${now.record} (coordinator ${now.coordinator}); it and the record folder stay`);
      if (now) fs.unlinkSync(pointer);
    } finally { release(); }
  }
  let removed = true, reason = null;
  try { emptyRecordFolder(dir, removeDir, [], linkGuard(dir, at, liveDeps)); }
  catch (error) { removed = false; reason = linked() ? error.message : `${error.message}; clean-worktrees removes what is left, since no pointer names it`; }
  return { retired: true, revision, ...(checkpoint && { checkpoint }), ...(archived && { archive: archived }), pointer, folder: dir, removed, ...(reason && { reason }) };
}

function checkInLeft(record, removedJob, defaults, now = Date.now()) {
  const { job, expires, removed } = record.checkIn ?? {};
  if (removedJob !== undefined && removedJob !== job && removedJob !== removed) throw new Error(`--check-in-removed names ${removedJob}, but the run's check-in job is ${job ?? "none"}; nothing was changed`);
  if (!job || job === removedJob || (expires && now > Date.parse(expires))) return null;
  return { job, remove: defaults.orchestrators[record.coordinator.harness]?.checkIn?.remove ?? "your runner's scheduling capability" };
}

export async function finishRun(file, { coordinator, expectRevision, evidence, snapshot, save, archive, keep, checkInRemoved, left, cleanup = {}, defaults = readWriterDefaults() }) {
  const { record } = retirePremises(file, { coordinator, evidence, snapshot });
  if (!record.retired && record.revision !== expectRevision) throw new Error(`The run record is at revision ${record.revision}, not ${expectRevision}; nothing was changed`);
  const checkIn = record.retired ? null : checkInLeft(record, checkInRemoved, defaults);
  if (!record.retired && checkInRemoved && record.checkIn.job === checkInRemoved) updateRecord(file, { expectRevision, coordinator }, (r) => {
    r.checkIn = { ...r.checkIn, job: null, state: "none", none: "removed for the run's retirement", removed: checkInRemoved };
    r.log.push({ time: new Date().toISOString(), event: "check-in-removed", job: checkInRemoved });
  });
  const { cleaned, kept } = record.retired ? { cleaned: [], kept: record.retired.kept ?? [] } : await cleanRun(file, { coordinator, snapshot, left, ...cleanup });
  const held = kept.length > 0 && !keep && !record.retired;
  if (held || checkIn) {
    const next = [
      ...(held ? ['settle each kept item as its reason says, or accept the list with --keep "<why it stays>"'] : []),
      ...(checkIn ? [`remove the check-in job ${checkIn.job} (${checkIn.remove}) and pass --check-in-removed ${checkIn.job}`] : []),
    ];
    return { retired: false, revision: readRecord(file).revision, cleaned, kept, ...(checkIn && { checkIn }), report: keptReport(kept), next: `Run retire again: ${next.join("; ")}` };
  }
  const watch = await endWatch(file, cleanup.watch);
  const retired = retireRun(file, { coordinator, expectRevision: readRecord(file).revision, evidence, snapshot, save, archive, left: kept.length ? { kept, keep } : null });
  const folder = await cleanRecordFolder(file, { record, kept, ...cleanup });
  const stays = [...kept, ...folder.kept];
  const leftovers = await sweepLeftovers(file, { record, kept: stays, ...cleanup });
  const { reason: _, ...result } = retired;
  return { ...result, removed: folder.removed, ...(folder.reason && { reason: folder.reason }), ...(watch.length && { watchStopped: watch }), cleaned, kept: stays, leftovers, ...(keep && kept.length && { keep }), report: keptReport(stays) };
}

export const GITHUB_REFUSAL = /GraphQL:|HTTP 4[0-9][0-9]/;
export const mergeArgs = (repository, pr, head) => ["pr", "merge", String(pr), "--repo", repository, "--merge", "--match-head-commit", head];

export function integrationClient(names, checkout, { exec = execFileSync, spawn = spawnSync, approver = approverLogin(readRepos()) } = {}) {
  const { code: repository, tickets, split, thread } = repositoriesOf(names);
  const run = (args, input) => exec("gh", args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], ...(input !== undefined && { input }) });
  const shape = (c) => ({ id: c.id, body: c.body ?? "", url: c.html_url });
  return {
    pull: (pr) => {
      const p = JSON.parse(run(["pr", "view", String(pr), "--repo", repository, "--json", "state,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,mergeable,mergeStateStatus,mergeCommit,closingIssuesReferences,statusCheckRollup"]));
      const reviews = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/pulls/${pr}/reviews?per_page=100`])).flat();
      const runs = suiteRunsOf(p.statusCheckRollup, (id) => JSON.parse(run(["api", `repos/${repository}/actions/runs/${id}`])));
      return {
        state: p.state, isDraft: p.isDraft, head: p.headRefOid, approver, approved: approvalOf(reviews, { login: approver, head: p.headRefOid }) !== null, branch: p.headRefName, crossRepository: p.isCrossRepository === true, base: p.baseRefName, mergeable: p.mergeable, mergeState: p.mergeStateStatus, mergeCommit: p.mergeCommit?.oid ?? null,
        closes: (split ? closingIn(p.closingIssuesReferences, tickets, repository) : p.closingIssuesReferences ?? []).map((r) => r.number),
        checks: rollupChecks(p.statusCheckRollup, runs),
      };
    },
    approval: (pr) => {
      const read = readApproval(pr, { repos: { code: repository }, login: approver, run });
      return { state: read.state, isDraft: read.isDraft, head: read.head, approved: read.approval !== null };
    },
    comments: (n, ticket) => { const t = ticket === undefined ? { repo: tickets, number: n } : thread(n, ticket); return JSON.parse(run(["api", "--paginate", "--slurp", `repos/${t.repo}/issues/${t.number}/comments`])).flat(); },
    openPullsUsing: (branch) => {
      const owner = repository.split("/")[0], named = encodeURIComponent(branch);
      return [...new Set([`head=${encodeURIComponent(`${owner}:`)}${named}`, `base=${named}`].flatMap((filter) => JSON.parse(run(["api", `repos/${repository}/pulls?state=open&per_page=100&${filter}`])).map((p) => p.number)))];
    },
    protection: (branch) => {
      const required = new Set(), sources = [];
      try {
        const p = JSON.parse(run(["api", `repos/${repository}/branches/${branch}/protection/required_status_checks`]));
        for (const c of p.contexts ?? []) required.add(c);
        for (const c of p.checks ?? []) required.add(c.context);
        sources.push("branch protection");
      } catch (error) {
        if (/HTTP 404|not enabled|not protected/i.test(`${error.stderr ?? ""} ${error.message}`)) sources.push("branch protection (no required checks)");
        else sources.push(`branch protection unreadable (${String(error.stderr || error.message).trim().split("\n")[0]}); GitHub's merge state still applies it`);
      }
      let mergeQueue = false;
      for (const rule of JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/rules/branches/${branch}`])).flat()) {
        if (rule.type === "required_status_checks") for (const c of rule.parameters?.required_status_checks ?? []) required.add(c.context);
        if (rule.type === "merge_queue") mergeQueue = true;
      }
      sources.push("rulesets");
      return { required: [...required], mergeQueue, source: sources.join("; ") };
    },
    mainRuns: (branch) => JSON.parse(run(["run", "list", "--repo", repository, "--workflow", SUITE_FILE, "--branch", branch, "--event", "push", "--limit", "10", "--json", "databaseId,headSha,status,conclusion,createdAt,url"])).map((r) => ({ id: r.databaseId, headSha: r.headSha, status: r.status, conclusion: r.conclusion, createdAt: r.createdAt, url: r.url })),
    mainRunJobs: (id) => JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/actions/runs/${id}/jobs?per_page=100`])).flatMap((p) => p.jobs ?? []).map((j) => ({ name: j.name, conclusion: j.conclusion })),
    suiteRunsForSha: (sha) => JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/actions/workflows/${SUITE_FILE}/runs?head_sha=${sha}&event=pull_request&per_page=100`])).flatMap((p) => p?.workflow_runs ?? []),
    attemptJobs: (id, attempt) => JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`])).flatMap((p) => p?.jobs ?? []),
    flakeIssues: () => {
      const flakeLabel = encodeURIComponent(readRepos().flakeLabel ?? "test: flake");
      const raw = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${tickets}/issues?state=all&labels=${flakeLabel}&per_page=100`])).flat().filter((i) => !i.pull_request);
      return raw.map((issue) => ({
        ...issue,
        comments: issue.comments > 0 ? JSON.parse(run(["api", "--paginate", "--slurp", `repos/${tickets}/issues/${issue.number}/comments?per_page=100`])).flat() : [],
      }));
    },
    openFlakePullTickets: () => {
      const openPrs = JSON.parse(run(["pr", "list", "--repo", repository, "--state", "open", "--limit", "100", "--json", "headRefName,closingIssuesReferences"]));
      const out = new Set();
      for (const p of openPrs) {
        const b = branchTicket(p.headRefName);
        if (b) out.add(b);
        const refs = split ? closingIn(p.closingIssuesReferences, tickets, repository) : p.closingIssuesReferences ?? [];
        for (const r of refs) if (Number.isSafeInteger(r.number)) out.add(r.number);
      }
      return [...out];
    },
    merge: (pr, head) => {
      const r = spawn("gh", mergeArgs(repository, pr, head), { cwd: checkout, encoding: "utf8", windowsHide: true, timeout: 120000 });
      if (r.error) throw r.error;
      return { ok: r.status === 0, message: (r.stderr || r.stdout || "").trim() || `exit ${r.status}` };
    },
    issue: (n) => { const i = JSON.parse(run(["api", `repos/${tickets}/issues/${n}`])); return { state: i.state, title: i.title, body: i.body ?? "" }; },
    createComment: (n, body) => shape(JSON.parse(run(["api", "-X", "POST", `repos/${tickets}/issues/${n}/comments`, "--input", "-"], JSON.stringify({ body })))),
    getComment: (id) => shape(JSON.parse(run(["api", `repos/${tickets}/issues/comments/${id}`]))),
    closeIssue: (n) => { run(["api", "-X", "PATCH", `repos/${tickets}/issues/${n}`, "-f", "state=closed", "-f", "state_reason=completed"]); },
  };
}

export function integrationGit(checkout, { fetch, main } = {}) {
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024 }).trim();
  const isAncestor = (a, b) => spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: checkout, windowsHide: true }).status === 0;
  fetch ??= (pr) => execFileSync("git", ["fetch", "-q", "origin", ...(pr ? [`refs/pull/${pr}/head`] : []), TARGET], { cwd: checkout, windowsHide: true });
  main ??= () => git("rev-parse", `origin/${TARGET}`);
  return {
    ...localGit(checkout, { fetch, base: main }), fetch, main, isAncestor,
    firstParent: (sha) => git("rev-parse", `${sha}^1`),
    remoteTip: (branch) => git("ls-remote", "origin", `refs/heads/${branch}`).split(/\r?\n/).map((line) => line.split("\t")).find(([, ref]) => ref === `refs/heads/${branch}`)?.[0] ?? null,
    deleteRemoteBranch: (branch, tip) => { execFileSync("git", ["push", "-q", `--force-with-lease=refs/heads/${branch}:${tip}`, "origin", `:refs/heads/${branch}`], { cwd: checkout, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); },
    mergeBase: (a, b) => git("merge-base", a, b),
    cleanChain(head, target) {
      const chain = [head];
      for (let at = head; ;) {
        const parents = git("rev-list", "--parents", "-n", "1", at).split(" ").slice(1);
        if (parents.length === 1 && git("rev-parse", `${at}^{tree}`) === git("rev-parse", `${parents[0]}^{tree}`)) { chain.push(parents[0]); at = parents[0]; continue; }
        if (parents.length !== 2 || !isAncestor(parents[1], target)) return chain;
        if (git("show", "--remerge-diff", "--format=", at) !== "") return chain;
        chain.push(parents[0]);
        at = parents[0];
      }
    },
    treeIdenticalChain(head) {
      const headTree = git("rev-parse", `${head}^{tree}`);
      const chain = [head];
      for (let at = head; ;) {
        const parents = git("rev-list", "--parents", "-n", "1", at).split(" ").slice(1);
        if (parents.length !== 1 || git("rev-parse", `${parents[0]}^{tree}`) !== headTree) return chain;
        chain.push(parents[0]);
        at = parents[0];
      }
    },
    treeIdenticalInChain(head, chain) {
      const headTree = git("rev-parse", `${head}^{tree}`);
      return (chain ?? [head]).filter((sha) => git("rev-parse", `${sha}^{tree}`) === headTree);
    },
  };
}

function parse(argv) {
  const [command, ...rest] = argv, o = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--") || i + 1 >= rest.length) throw new Error(`Unexpected argument ${rest[i]}`);
    const key = rest[i].slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (Object.hasOwn(o, key)) throw new Error(`${rest[i]} given twice`);
    o[key] = rest[++i];
  }
  return { command, o };
}
const int = (v, name) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`); return n; };
const abs = (v, name) => { if (typeof v !== "string" || !path.isAbsolute(v)) throw new Error(`--${name} must be an absolute path`); return v; };

const liveSnapshot = (record, scope = null) => () => takeSnapshot({ repository: record.repository, issue: record.issue, tickets: repositoriesOf(record).tickets, scope, flakeNumbers: Object.keys(record.flakes ?? {}).map(Number) }, githubClient(record, record.checkout));

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function waitForChecks({ client, pr, seconds, interval = 15, sleep = pause, now = Date.now }) {
  const deadline = now() + seconds * 1000;
  const first = client.pull(pr).head;
  for (;;) {
    const pull = client.pull(pr);
    if (pull.head !== first) return { head: first, moved: pull.head, pending: [] };
    const pending = classifyChecks(countedChecks(pull.checks, { pr, head: pull.head }), []).filter((c) => c.result === "pending").map(label);
    if (!pending.length || now() >= deadline) return { head: first, pending };
    sleep(Math.min(interval * 1000, Math.max(0, deadline - now())));
  }
}
const liveScope = (record) => () => readIssueScope({ issue: record.issue, tickets: repositoriesOf(record).tickets, split: repositoriesOf(record).split }, githubClient(record, record.checkout));

export function main(argv, { clientFor = integrationClient, gitFor = integrationGit, github, snapshotFor = liveSnapshot, scopeFor = liveScope, liveness = {}, merge = mergeAdmitted, cleanup } = {}) {
  const { command, o } = parse(argv);
  if (command === "merge") assertLiveWatch(readRecord(abs(o.record, "record")), abs(o.record, "record"), liveness);
  const file = () => abs(o.record, "record");
  const context = () => { const record = readRecord(file()); return { record, client: clientFor(record, record.checkout), git: gitFor(record.checkout), snapshotNow: snapshotFor(record), scopeNow: scopeFor(record) }; };
  const saved = () => ensureSaved(file(), { coordinator: o.coordinator, github });
  const retireSave = () => autoCheckpoint(file(), { coordinator: o.coordinator, transition: RETIRING, github });
  const finish = async (options) => finishRun(file(), { coordinator: o.coordinator, snapshot: context().snapshotNow(), save: retireSave, archive: (commit) => archiveRun(file(), commit), cleanup, ...options() });
  const checkpointAfter = (transition) => { const c = autoCheckpoint(file(), { coordinator: o.coordinator, transition, github }); return c ? { checkpoint: c } : {}; };
  switch (command) {
    case "gate": {
      const { record, client, git } = context(), pr = int(o.pr, "pr"), ticket = int(o.ticket, "ticket");
      return admission(record, { ticket, pr, snapshot: snapshotFor(record, ticket)(), facts: gatherFacts({ record, ticket, pr, client, git }), git });
    }
    case "merge": {
      const { record, client, git, scopeNow } = context(), pr = int(o.pr, "pr"), ticket = int(o.ticket, "ticket");
      const expectRevision = int(o.expectRevision, "expect-revision");
      let waited = null;
      if (o.wait !== undefined) {
        const seconds = Number(o.wait);
        if (!Number.isFinite(seconds) || seconds < 0) throw new Error("--wait must be a number of seconds, 0 or more");
        waited = waitForChecks({ client, pr, seconds });
        assertLiveWatch(readRecord(file()), file(), liveness);
        if (waited.moved) return { admitted: false, merged: false, waited, gate: { blockers: [`the head moved from ${waited.head} to ${waited.moved} while its checks were awaited`] } };
      }
      const result = merge(file(), { coordinator: o.coordinator, expectRevision, ticket, pr, expectHead: waited?.head, takeSnapshot: snapshotFor(record, ticket), readScope: scopeNow, client, git, afterIntent: saved, checkWatch: () => assertLiveWatch(readRecord(file()), file(), liveness) });
      if (waited) result.waited = waited;
      return result.admitted ? { ...result, ...checkpointAfter(`the merge of PR #${pr} (${result.state})`) } : result;
    }
    case "criteria": { const { record, client } = context(), issue = o.ticket === undefined ? record.issue : int(o.ticket, "ticket"); return { issue, criteria: parseCriteria(client.issue(issue).body) }; }
    case "verify-issue": {
      const { git, snapshotNow } = context();
      const snapshot = snapshotNow(), evidence = readJson(abs(o.evidence, "evidence"));
      git.fetch();
      const mainSha = git.main();
      const { record: next, output } = updateRecord(file(), { expectRevision: int(o.expectRevision, "expect-revision"), coordinator: o.coordinator }, (r) => verifyIssue(r, { snapshot, evidence, mainSha }));
      if (o.out) fs.writeFileSync(abs(o.out, "out"), `${output.report}\n`);
      return { revision: next.revision, id: output.id, verdict: output.verdict, ...(o.out && { report: o.out }), leftInScratch: leftInScratch(file()), ...checkpointAfter(`issue verification ${output.id} (${output.verdict})`) };
    }
    case "close-issue": {
      const { client, git, snapshotNow, scopeNow } = context(), left = leftInScratch(file());
      const result = closeIssue(file(), { coordinator: o.coordinator, expectRevision: int(o.expectRevision, "expect-revision"), verification: o.verification, takeSnapshot: snapshotNow, readScope: scopeNow, client, git, afterIntent: saved });
      const closed = { ...result, leftInScratch: left, ...checkpointAfter(`closing the parent issue (${result.state})`) };
      if (!result.closed || closed.checkpoint?.saved === false) return closed;
      return finish(() => ({ expectRevision: result.revision, evidence: closed.evidence, left })).then((retire) => ({ ...closed, retire }), (error) => ({ ...closed, retire: { retired: false, reason: error.message } }));
    }
    case "close-container": {
      const { client, git, snapshotNow, scopeNow } = context(), ticket = int(o.ticket, "ticket");
      const result = closeContainer(file(), { coordinator: o.coordinator, expectRevision: int(o.expectRevision, "expect-revision"), ticket, evidence: readJson(abs(o.evidence, "evidence")), takeSnapshot: snapshotNow, readScope: scopeNow, client, git, afterIntent: saved });
      return { ...result, ...checkpointAfter(`closing container #${ticket} (${result.state ?? result.verdict})`) };
    }
    case "retire": {
      const left = leftInScratch(file());
      return finish(() => ({ expectRevision: int(o.expectRevision, "expect-revision"), evidence: o.evidence, left, keep: o.keep, checkInRemoved: o.checkInRemoved })).then((result) => ({ ...result, leftInScratch: left }));
    }
    default: throw new Error("Usage: integration.mjs gate|merge|criteria|close-container|verify-issue|close-issue|retire --option value ...");
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = await main(process.argv.slice(2));
    console.log(JSON.stringify(output, null, 2));
    if (output?.admitted === false) process.exitCode = 2;
    else if (output?.state && output.state !== "confirmed") process.exitCode = 1;
    if (output?.retire?.retired === false || output?.retire?.removed === false || output?.retired === false || output?.removed === false) process.exitCode ||= 1;
    if (output?.checkpoint?.saved === false) { console.error(`The record changed locally, but its checkpoint was not saved: ${output.checkpoint.reason}`); process.exitCode = 3; }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
