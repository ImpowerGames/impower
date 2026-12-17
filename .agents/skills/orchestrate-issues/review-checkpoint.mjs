import { SUITE_FILE, SUITE_WORKFLOW, classifyChecks, countedChecks, mainFailures, rollupChecks, suiteGate, suiteRunsOf } from "./suite-run.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson } from "../../scripts/review-job-store.mjs";
import { assertLiveWatch } from "./watch-liveness.mjs";
import { endsWithToken, readJournals, reviewAccounting, tallyRounds } from "../../scripts/agent-handoff.mjs";
import { readRepos } from "../../repos.mjs";
import { CHECKPOINT_BLOCK as BLOCK, CHECKPOINT_MARK as MARK, sameWords as sameText, unfenced } from "../../scripts/checkpoint-blocks.mjs";
import { requestFacts } from "../ask-maintainer/maintainer-request.mjs";
import { DETACHED_ROUTES, branchTicket, heldRequest, releaseRaised, launchDirOf, MAIN_BRANCH, postedReviewRounds, readRecord, repositoriesOf, requestsTracker, startRepositories, streamInitSession, updateRecord } from "./issue-run.mjs";

export const FIRST_CHECKPOINT_ROUND = 3;
export const MAX_REVIEW_ROUNDS = 10;
export const KINDS = ["finish", "repair", "extend", "accept-unreviewed", "maintainer"];
export const ASSESSMENT_FIELDS = ["mechanisms", "regressions", "repairOptions", "residualRisk", "coverage", "nextRoundValue", "rationale", "next"];
export const DISPOSITIONS = ["accepted", "rejected", "covered", "deferred", "none", "open"];
const MAX_COMMENT = 65536;
const SHA = /^[0-9a-f]{40}$/;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const byTime = (a, b) => Date.parse(a.time) - Date.parse(b.time);
const tieRank = (e) => (e.kind === "launching" ? 1 : e.kind === "completed" && e.recordedAt ? 2 : 0);

export { readJournals };

export function roundState(journals) {
  const accounting = reviewAccounting(journals);
  const blockers = [];
  for (const j of accounting.files) {
    if (j.last === "report-awaiting-post") blockers.push(`${j.file}: its reviewer's report still awaits posting on the review thread`);
    else if (!j.terminal) blockers.push(`${j.file}: the launcher has not finished (last row ${j.last ?? "none"}), so a reviewer may still run`);
    if (j.unconfirmedChild) blockers.push(`${j.file}: its launcher reported a child whose exit is unconfirmed`);
  }
  for (const l of accounting.launches) {
    const { exited, notStarted, ended, service, drained, running, confirmedAbsent, reserved } = l.evidence;
    const where = `${l.file}: reviewer launch ${l.index} of round ${l.round}`;
    if (service && !drained) blockers.push(`${where} started a delegated execution service whose shutdown is not confirmed (executionDrained ${ended?.executionDrained ?? "missing"}), so its commands may still run${ended ? `; once they have exited, record that with node .agents/scripts/agent-handoff.mjs confirm-drained ${l.file}` : ""}`);
    else if (!exited && running && !confirmedAbsent) blockers.push(`${where} has no exited row`);
    else if (!exited && !running && reserved && l.terminal && notStarted?.slotReleased !== true) blockers.push(`${where} reserved a slot but recorded neither its start nor its exit, so a reviewer may still run`);
    l.exitedAt = exited?.time ?? null;
  }
  return {
    completedRound: accounting.completedRound, startedRound: accounting.startedRound, reviewedHead: accounting.reviewedHead,
    recovery: accounting.recovery,
    roundsSeen: accounting.rounds.map((r) => r.round), changedPlans: accounting.rounds.flatMap((r) => r.changed.map((c) => ({ round: r.round, file: c.file, planned: r.plan, declared: c.declared }))),
    reports: accounting.completions.flatMap((c) => c.comments.map((comment) => ({ round: c.round, reviewerId: c.reviewerId, attempt: c.attempt, reviewedHead: c.reviewedHead, comment }))),
    launches: accounting.launches, completions: accounting.completions,
    plans: journals.filter((j) => j.plan).map(({ file, plan }) => ({ file, round: Math.max(0, ...Object.values(plan.steps).filter((s) => s?.role === "review" && Number.isSafeInteger(s.round)).map((s) => s.round)), limit: plan.reviewRoundLimit ?? FIRST_CHECKPOINT_ROUND, authorization: plan.extendedReviewAuthorization ?? null })),
    blockers,
  };
}

export const blockHash = (decision) => sha256(JSON.stringify(decision));
const HASH = /^[0-9a-f]{64}$/;
const isSha = (v) => typeof v === "string" && SHA.test(v);
const isHash = (v) => typeof v === "string" && HASH.test(v);
function malformed(d) {
  if (!d || typeof d !== "object" || !KINDS.includes(d.kind)) return "unknown kind";
  if (typeof d.id !== "string" || !d.id || typeof d.coordinator !== "string" || !d.coordinator) return "no id or coordinator";
  if (!Number.isSafeInteger(d.round) || d.round < 0) return "no round";
  if (!isSha(d.head) || (d.reviewedHead !== null && !isSha(d.reviewedHead))) return "no head or reviewed head";
  if (d.range != null && (typeof d.range !== "object" || !isSha(d.range.from) || !isSha(d.range.to) || !Array.isArray(d.range.commits) || !d.range.commits.every(isSha) || !isHash(d.range.diffSha256))) return "a malformed range";
  if (d.kind === "extend" && (!Number.isSafeInteger(d.limit) || d.limit <= d.round || d.limit > MAX_REVIEW_ROUNDS || !present(d.authority))) return "an extension outside the ten-round bound or without its authority";
  if (d.ratifies !== undefined && (!Array.isArray(d.ratifies) || !d.ratifies.length || !d.ratifies.every((r) => Number.isSafeInteger(r) && r > FIRST_CHECKPOINT_ROUND && r <= MAX_REVIEW_ROUNDS) || !Number.isSafeInteger(d.released?.request))) return "a ratification without its rounds or the maintainer request whose answer gives it";
  if (d.kind === "accept-unreviewed" && (d.range == null || !present(d.authority))) return "an acceptance without its range or authority";
  return null;
}
const RECORD_ONLY = new Set(["state", "body", "bodySha256", "blockSha256", "published", "abandoned"]);
export function restore(comments, { trusted = [], record = null, pr = null } = {}) {
  const held = record ? new Map(Object.values(record.tickets).flatMap((t) => (t.checkpoints ?? []).map((d) => [d.id, d]))) : null;
  const parsed = [];
  for (const c of comments) {
    for (const m of unfenced(c.body ?? "").matchAll(BLOCK)) {
      let d;
      try { d = JSON.parse(m[1]); } catch { parsed.push({ comment: c.id, postedAt: c.created_at, malformed: "its block is not JSON", effective: false }); continue; }
      const problem = malformed(d);
      if (problem) { parsed.push({ comment: c.id, postedAt: c.created_at, malformed: problem, effective: false }); continue; }
      const mine = held?.get(d.id);
      const verified = Boolean(mine && mine.state === "published" && mine.published?.comment === c.id && mine.blockSha256 === blockHash(d));
      const edited = Boolean(c.updated_at && c.updated_at !== c.created_at);
      const untrusted = edited ? `comment ${c.id} was edited at ${c.updated_at}, after it was posted`
        : verified ? null
        : mine ? `the run record holds decision ${d.id} ${mine.state === "published" ? "as another comment or with other content" : `${mine.state}, never read back as published`}`
        : record && d.coordinator === record.coordinator.session ? `the run record never published decision ${d.id}, which names its own coordinator`
        : !trusted.includes(d.coordinator) ? `coordinator ${d.coordinator} is not one this restoration trusts`
        : null;
      parsed.push({ ...d, comment: c.id, postedAt: c.created_at, decidedAt: c.created_at, publishedAt: c.created_at, trusted: !untrusted, verified: !untrusted && verified, effective: !untrusted && !verified && !mine, ...(untrusted && { untrusted }) });
    }
  }
  parsed.sort(byPosted);
  if (!record) return parsed;
  const recorded = [];
  for (const ticket of Object.values(record.tickets)) {
    for (const h of ticket.checkpoints ?? []) {
      if ((h.state !== "published" && h.state !== "intent") || (pr !== null && h.pr !== pr)) continue;
      const copy = parsed.find((d) => d.id === h.id && d.comment === h.published?.comment && d.verified);
      const at = h.published ? comments.find((c) => c.id === h.published.comment) : null;
      const timing = { decidedAt: h.time, publishedAt: h.published ? (at?.created_at ?? h.published.time) : null };
      if (copy) { Object.assign(copy, timing, { effective: true }); recorded.push(copy); continue; }
      const decision = Object.fromEntries(Object.entries(h).filter(([key]) => !RECORD_ONLY.has(key)));
      recorded.push({ ...decision, comment: h.published?.comment ?? null, postedAt: at?.created_at ?? null, ...timing, trusted: false, verified: false, effective: true,
        untrusted: h.state === "intent" ? `decision ${h.id} is recorded but not read back as published` : `comment ${h.published.comment} ${at ? "no longer carries exactly" : "is gone, with"} published decision ${h.id}` });
    }
  }
  return [...parsed.filter((d) => !recorded.includes(d)), ...recorded];
}
const byPosted = (a, b) => Date.parse(a.postedAt ?? 0) - Date.parse(b.postedAt ?? 0);
const inEffect = (decisions) => decisions.filter((d) => d.effective);

export function uncoveredRounds(state, decisions) {
  const effective = inEffect(decisions);
  const extensions = effective.filter((d) => d.trusted && d.kind === "extend");
  const ratified = new Set(effective.filter((d) => d.trusted).flatMap((d) => d.ratifies ?? []));
  const uncovered = [];
  for (let r = FIRST_CHECKPOINT_ROUND + 1; r <= Math.min(state.startedRound, MAX_REVIEW_ROUNDS); r++) {
    const first = state.launches.find((l) => l.round === r) ?? state.threadLaunches?.find((l) => l.round === r);
    if (!first || ratified.has(r)) continue;
    const launch = Date.parse(first.time);
    const inForce = effective.filter((d) => Date.parse(d.decidedAt ?? d.postedAt) <= launch).at(-1);
    const covers = inForce && inForce.trusted && inForce.kind === "extend" && inForce.round === r - 1 && inForce.limit >= r;
    if (!covers) uncovered.push({ round: r, launch: true, text: `round ${r} launched at ${first.time} with no published extension, decided at the checkpoint after round ${r - 1}, that covers it${inForce && (inForce.kind !== "extend" || !inForce.trusted) ? `; the decision in force then was ${inForce.id} (${inForce.kind} after round ${inForce.round}${inForce.trusted ? "" : `, untrusted: ${inForce.untrusted}`})` : ""}` });
    else if (!(Date.parse(inForce.publishedAt) <= launch)) uncovered.push({ round: r, launch: true, text: `round ${r} launched at ${first.time}, before extension ${inForce.id} was published at ${inForce.publishedAt}` });
  }
  for (const p of state.plans) {
    if (p.limit <= FIRST_CHECKPOINT_ROUND || ratified.has(p.round)) continue;
    if (!extensions.some((d) => d.limit >= p.limit && sameText(d.authority, p.authorization))) uncovered.push({ round: p.round, launch: false, text: `${p.file} sets reviewRoundLimit ${p.limit} without a published extension whose limit and authority it carries` });
  }
  return uncovered;
}

export function audit(state, decisions) {
  const violations = [];
  const uncovered = uncoveredRounds(state, decisions);
  for (let r = MAX_REVIEW_ROUNDS + 1; r <= state.startedRound; r++) if ([...state.launches, ...(state.threadLaunches ?? [])].some((l) => l.round === r)) violations.push(`round ${r} exceeds the ${MAX_REVIEW_ROUNDS}-round ceiling`);
  violations.push(...uncovered.filter((u) => u.launch).map((u) => u.text));
  for (const c of state.changedPlans ?? []) violations.push(`${c.file} declares round ${c.round}'s planned reviewers as ${c.declared}, but the round was planned with ${c.planned}; a round's planned reviewers never change`);
  const reached = [...state.completions, ...(state.postedReports ?? [])];
  const events = [
    ...[...reached, ...(state.threadReports ?? [])].map((c) => ({ ...c, kind: "reached" })),
    ...reached.map((c) => ({ ...c, exitedAt: c.time, time: c.recordedAt ?? c.time, kind: "completed" })),
    ...state.launches.map((l) => ({ ...l, launch: true, kind: "launching" })),
  ].sort((a, b) => byTime(a, b) || tieRank(a) - tieRank(b));
  tallyRounds(events.filter((e) => e.kind !== "reached"));
  let highest = 0;
  const completeOn = new Map(), latest = new Map();
  for (const e of events) {
    if (e.kind === "reached") { highest = Math.max(highest, e.round); continue; }
    if (e.kind === "completed") {
      if (!latest.has(e.round) || Date.parse(e.exitedAt) >= Date.parse(latest.get(e.round).exitedAt)) latest.set(e.round, e);
      if (e.complete) completeOn.set(e.round, latest.get(e.round).reviewedHead);
      continue;
    }
    if (completeOn.has(e.round) && e.head && e.head !== completeOn.get(e.round)) violations.push(`${e.file} launched a round ${e.round} reviewer on ${e.head} at ${e.time}, after round ${e.round} completed on ${completeOn.get(e.round)}; a reviewer on a corrected head is a new round`);
    if (e.round < highest) violations.push(`${e.file} launched a round ${e.round} reviewer at ${e.time}, after round ${highest} completed; a restarted count is not a new round`);
  }
  for (const l of state.launches) {
    const planned = reached.find((c) => c.round === l.round && c.plannedRoundReviewers)?.plannedRoundReviewers;
    if (planned && l.reviewerId && !planned.includes(l.reviewerId)) violations.push(`${l.file} launched reviewer ${l.reviewerId} in round ${l.round}, which planned ${planned.join(", ")}; an added reviewer needs a new round`);
  }
  violations.push(...uncovered.filter((u) => !u.launch).map((u) => u.text));
  return violations;
}

export function acceptanceApplies(decisions, head) {
  const effective = inEffect(decisions);
  const at = effective.findLastIndex((d) => d.trusted && d.kind === "accept-unreviewed");
  if (at < 0) return { applies: false, reason: "the PR records no trusted acceptance of unreviewed corrections" };
  const d = effective[at], later = effective.slice(at + 1);
  if (later.length) return { applies: false, decision: d, reason: `decision ${later.at(-1).id} (${later.at(-1).kind}) after round ${later.at(-1).round} replaced acceptance ${d.id}` };
  if (!d.verified) return { applies: false, decision: d, reason: `acceptance ${d.id} is restored from the PR but not verified by a run record that published it; restore that record, or decide and publish again after reading the PR` };
  if (d.head !== head) return { applies: false, decision: d, reason: `acceptance ${d.id} applies to ${d.head}, but the PR's head is ${head}; a new push needs a new checkpoint` };
  return { applies: true, decision: d, reason: `acceptance ${d.id} applies to head ${head}, with ${d.range.from}..${d.range.to} unreviewed` };
}


export function withPostedReports(state, comments) {
  const known = new Set(state.reports.map((r) => r.comment));
  const posted = state.launches.filter((l) => l.reportStands && !state.completions.some((c) => c.file === l.file && c.index === l.index)).flatMap((l) => {
    const floor = Math.floor(Date.parse(l.reportNotBefore) / 1000) * 1000;
    return comments.filter((c) => !known.has(c.id) && Date.parse(c.created_at) >= floor && (c.body ?? "").includes(l.head) && endsWithToken(c.body, l.reportToken))
      .map((c) => ({ file: l.file, round: l.round, reviewerId: l.reviewerId, attempt: l.attempt, plannedRoundReviewers: l.plannedReviewers, plannedCount: l.plannedCount, reviewedHead: l.head, comment: c.id, time: c.created_at, posted: true }));
  });
  if (!posted.length) return state;
  const reviewed = [...state.completions.map((c) => ({ round: c.round, reviewedHead: c.reviewedHead, time: c.time })), ...posted].sort(byTime);
  const completedRound = Math.max(state.completedRound, ...posted.map((p) => p.round));
  return { ...state, completedRound, reviewedHead: reviewed.filter((r) => r.round === completedRound).at(-1).reviewedHead, reports: [...state.reports, ...posted.map((p) => ({ round: p.round, reviewerId: p.reviewerId, attempt: p.attempt, reviewedHead: p.reviewedHead, comment: p.comment }))], postedReports: posted };
}

const hostOf = (owner) => owner?.handle?.host ?? owner?.host ?? null;
export const runHosts = (record) => new Set([
  ...(record.previousCoordinators ?? []).map((c) => c.host),
  ...Object.values(record.tickets ?? {}).flatMap((t) => [hostOf(t.owner), t.pending?.host, ...(t.history ?? []).map((h) => hostOf(h.owner))]),
].filter(Boolean));

export function declareLostJournals(record, { host, evidence, now = new Date() }) {
  if (!present(host)) throw new Error("--host must name the machine whose review journals are lost, as the run record names it");
  if (!present(evidence)) throw new Error("--evidence must say how the machine's loss is known: who confirmed it, where and when");
  if (host === record.coordinator.host) throw new Error(`${host} is this coordinator's own machine; its journals are read here`);
  if ((record.lostHosts ?? []).some((h) => h.host === host)) throw new Error(`${host} is already declared lost`);
  if (!runHosts(record).has(host)) throw new Error(`no writer or coordinator of this run ran on ${host}, so no round of the run can have run there`);
  const entry = { host, evidence: evidence.trim(), coordinator: record.coordinator.session, time: now.toISOString() };
  record.lostHosts = [...(record.lostHosts ?? []), entry];
  record.log.push({ time: entry.time, event: "journals-lost", host, coordinator: entry.coordinator });
  return entry;
}

export function roundHost(ticket, time) {
  const at = Date.parse(time);
  const tenures = [...(ticket?.history ?? []).map((h) => ({ owner: h.owner, to: h.time })), ...(ticket?.owner ? [{ owner: ticket.owner, to: null }] : [])];
  const hosts = new Set(tenures.filter(({ owner, to }) => owner?.since && Date.parse(owner.since) <= at && (to === null || at <= Date.parse(to))).map(({ owner }) => hostOf(owner)));
  return hosts.size === 1 ? [...hosts][0] : null;
}

const ADJUDICATED_ROUND = /\bround (\d+)\b/i;
const firstLine = (c) => (c.body ?? "").split(/\r?\n/)[0];
const isAdjudication = (c) => /^(?:#{1,6}\s+)?\**adjudication\b/i.test(firstLine(c)) && !(c.body ?? "").includes(MARK);
export function threadRounds({ rounds, comments, record, ticket }) {
  const lost = new Map((record?.lostHosts ?? []).map((h) => [h.host, h]));
  const counted = [], refused = [];
  for (const round of rounds) {
    const state = comments.filter((c) => postedReviewRounds([c]).has(round)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
    const host = roundHost(record?.tickets?.[ticket], state.created_at);
    const reports = [];
    for (const c of comments) {
      const first = firstLine(c);
      if (!isAdjudication(c) || Number(first.match(ADJUDICATED_ROUND)?.[1]) !== round) continue;
      const head = first.match(/\b[0-9a-f]{40}\b/)?.[0];
      if (!head) continue;
      for (const report of comments.filter((r) => r.id !== c.id && !isAdjudication(r) && !postedReviewRounds([r]).size && Date.parse(r.created_at) >= Date.parse(state.created_at) && Date.parse(r.created_at) <= Date.parse(c.created_at) && new RegExp(`\\b${r.id}\\b`).test(first))) {
        if (!reports.some((r) => r.comment === report.id)) reports.push({ comment: report.id, reviewedHead: head, time: report.created_at });
      }
    }
    if (!host) refused.push(`round ${round}'s round-state comment ${state.id} falls in no single writer's tenure in the run record, so the machine that ran it is unknown`);
    else if (!lost.has(host)) refused.push(`round ${round} ran on ${host}, which is not declared lost`);
    else if (!reports.length) refused.push(`round ${round} ran on ${host}, declared lost, but no adjudication on the thread names its report, round and reviewed head`);
    else counted.push({ round, host, roundState: state.id, stateAt: state.created_at, reports: reports.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)) });
  }
  return { counted, refused };
}

function withThreadRounds(state, counted) {
  if (!counted.length) return state;
  const reports = counted.flatMap((t) => t.reports.map((r) => ({ round: t.round, reviewerId: null, attempt: null, reviewedHead: r.reviewedHead, comment: r.comment, time: r.time })));
  const top = Math.max(...counted.map((t) => t.round));
  const latest = top > state.completedRound ? reports.filter((r) => r.round === top).at(-1) : null;
  return {
    ...state,
    roundsSeen: [...state.roundsSeen, ...counted.map((t) => t.round)],
    startedRound: Math.max(state.startedRound, top),
    ...(latest && { completedRound: top, reviewedHead: latest.reviewedHead }),
    reports: [...state.reports, ...reports.map(({ time, ...r }) => r)],
    threadLaunches: counted.map((t) => ({ round: t.round, time: t.stateAt })),
    threadReports: reports,
  };
}

export const threadName = (thread) => `review thread ${thread.repo}#${thread.number}`;
export function checkpointEvidence({ pr, ticket = null, state, pull, comments, git, trusted, record = null, firstRound = FIRST_CHECKPOINT_ROUND, ci = true, where = `PR #${pr}`, mainRuns = null }) {
  state = withPostedReports(state, comments);
  const blockers = [...state.blockers];
  if (pull.state !== "OPEN") blockers.push(`PR #${pr} is ${pull.state}`);
  const posted = [...postedReviewRounds(comments)].filter((r) => !state.roundsSeen.includes(r)).sort((a, b) => a - b);
  const thread = record?.lostHosts?.length ? threadRounds({ rounds: posted, comments, record, ticket }) : { counted: [], refused: [] };
  state = withThreadRounds(state, thread.counted);
  const missing = posted.filter((r) => !thread.counted.some((t) => t.round === r));
  if (missing.length) blockers.push(`${where === `PR #${pr}` ? "the PR" : where} posts the state of round${missing.length > 1 ? "s" : ""} ${missing.join(", ")}, but no journal here records ${missing.length > 1 ? "their" : "its"} reviews; read those journals where they ran${thread.refused.length ? `; ${thread.refused.join("; ")}` : ""}`);
  const early = firstRound === FIRST_CHECKPOINT_ROUND && state.completedRound >= 1 && state.completedRound < FIRST_CHECKPOINT_ROUND;
  const floor = early ? `round ${state.completedRound} is the last complete round; the first formal checkpoint follows round ${FIRST_CHECKPOINT_ROUND}'s verified fixes, and before it only an acceptance of verified final corrections may be decided` : null;
  if (!early && state.completedRound < firstRound) blockers.push(firstRound === FIRST_CHECKPOINT_ROUND ? `round ${state.completedRound} is the last complete round; the first formal checkpoint follows round ${FIRST_CHECKPOINT_ROUND}'s verified fixes` : `no review round is complete here; the PR has no independent review this checkout can show`);
  const reports = state.reports.map((r) => {
    const report = comments.find((c) => c.id === r.comment);
    if (!report) { blockers.push(`report ${r.comment} (round ${r.round}, ${r.reviewerId ?? "reviewer"}) is not on ${where}`); return r; }
    const adjudication = comments.find((c) => c.id !== r.comment && Date.parse(c.created_at) >= Date.parse(report.created_at) && /adjudicat/i.test((c.body ?? "").split("\n")[0]) && !(c.body ?? "").includes(MARK) && (c.body ?? "").includes(String(r.comment)));
    if (!adjudication) blockers.push(`report ${r.comment} (round ${r.round}, ${r.reviewerId ?? "reviewer"}) has no adjudication comment naming it`);
    return { ...r, adjudication: adjudication?.id ?? null, adjudicatedAt: adjudication?.created_at ?? null };
  });
  const counted = countedChecks(pull.checks, { pr, head: pull.head });
  const classified = classifyChecks(counted, []);
  const checks = classified.map((c) => ({ name: c.name, state: c.state, result: c.result === "skipped" ? "passed" : c.result }));
  const gate = suiteGate(pull.checks, { pr, head: pull.head });
  if (ci && !checks.length) blockers.push(`no CI check has started on ${pull.head}`);
  const fromMain = mainFailures(counted, mainRuns);
  const onMain = (c) => c.workflow === SUITE_WORKFLOW && [...fromMain.failures, ...fromMain.waits].some((m) => m.name === c.name);
  const failed = classified.filter((c) => c.result === "failed" && !onMain(c));
  if (ci && failed.length) blockers.push(`CI failed on ${pull.head}: ${failed.map((c) => `${c.name} ${c.state}`).join(", ")}`);
  if (ci && fromMain.waits.length) blockers.push(`CI failed on ${pull.head} in ${fromMain.waits.map((w) => w.name).join(", ")}, which main has not finished since its last result: waiting on ${[...new Set(fromMain.waits.map((w) => `main's push run ${w.run} at ${w.head}${w.url ? ` (${w.url})` : ""}`))].join(", ")} to show whether main fails ${fromMain.waits.length > 1 ? "them" : "it"} too`);
  const range = state.reviewedHead ? git.range(state.reviewedHead, pull.head) : null;
  if (range && !range.ancestor) blockers.push(`the reviewed head ${state.reviewedHead} is not an ancestor of ${pull.head}; the history was rewritten`);
  const decisions = restore(comments, { trusted, record, pr });
  const violations = audit(state, decisions);
  const ratifiable = uncoveredRounds(state, decisions).filter((u) => u.round > FIRST_CHECKPOINT_ROUND && u.round <= MAX_REVIEW_ROUNDS);
  const rest = violations.filter((v) => !ratifiable.some((u) => u.text === v));
  const extension = decisions.filter((d) => d.trusted && d.kind === "extend").at(-1);
  return {
    pr, head: pull.head, branch: pull.branch, completedRound: state.completedRound, startedRound: state.startedRound, limit: Math.max(FIRST_CHECKPOINT_ROUND, extension?.limit ?? 0),
    reviewedHead: state.reviewedHead, range, checks, suiteGate: gate, mainFailures: fromMain.failures.length ? fromMain.failures : null, mainWaits: fromMain.waits.length ? fromMain.waits : null, reports,
    lastExit: state.launches.map((l) => l.exitedAt).filter(Boolean).sort().at(-1) ?? null, lastAdjudication: reports.map((r) => r.adjudicatedAt).filter(Boolean).sort().at(-1) ?? null,
    decisions: decisions.map(({ id, kind, round, head, comment, trusted: t, malformed }) => ({ id, kind, round, head, comment, trusted: t, ...(malformed && { malformed }) })),
    inForce: inForceOf(decisions),
    audit: violations, blockers: floor ? [...blockers, floor] : blockers, due: !floor && !blockers.length && !violations.length, acceptanceDue: !blockers.length && !violations.length,
    ratifiable: ratifiable.length ? { rounds: [...new Set(ratifiable.map((u) => u.round))].sort((a, b) => a - b), due: !floor && !blockers.length && !rest.length, acceptanceDue: !blockers.length && !rest.length } : null,
    ...(thread.counted.length && { threadRounds: thread.counted.map(({ round, host, roundState, reports: rs }) => ({ round, host, roundState, reports: rs.map(({ comment, reviewedHead }) => ({ comment, reviewedHead })) })) }),
  };
}

const inForceOf = (decisions) => {
  const d = decisions.filter((x) => x.effective).at(-1);
  return d ? { id: d.id, kind: d.kind, ...(d.maintainerRequest && { maintainerRequest: d.maintainerRequest }) } : null;
};

const present = (value) => typeof value === "string" && value.trim().length > 0;
const fenced = (text) => { const ticks = "`".repeat(Math.max(3, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${ticks}text\n${text}\n${ticks}`; };
const line = (text) => String(text).replace(/\s*\r?\n\s*/g, " ").trim();

function checkAssessment(kind, a, evidence) {
  if (!a || typeof a !== "object") throw new Error("--assessment must be a JSON object");
  const missing = ASSESSMENT_FIELDS.filter((f) => !present(a[f]));
  if (missing.length) throw new Error(`The assessment lacks ${missing.join(", ")}; every checkpoint answers each one from the PR's whole review history`);
  if (!["preserved", "changed"].includes(a.agreedBehavior) || !["unchanged", "major-change"].includes(a.architecture)) throw new Error("The assessment must say whether the parent issue's agreed behavior is preserved or changed, and whether the architecture is unchanged or takes a major change");
  if ((a.agreedBehavior === "changed" || a.architecture === "major-change") && kind !== "maintainer") throw new Error("A change to the parent issue's agreed behavior or a major architectural commitment is the maintainer's decision; record kind maintainer with the question and the number of the maintainer request that asks it");
  if (!Array.isArray(a.findings) || a.findings.some((f) => !Number.isSafeInteger(f?.comment) || !DISPOSITIONS.includes(f.disposition) || !present(f.finding ?? (f.disposition === "none" ? "no findings" : "")))) throw new Error(`The assessment's findings must list every finding as { comment, finding, disposition } with a disposition among ${DISPOSITIONS.join(", ")}`);
  if (kind !== "maintainer") {
    const listed = new Set(a.findings.map((f) => f.comment));
    const unlisted = evidence.reports.filter((r) => !listed.has(r.comment));
    if (unlisted.length) throw new Error(`The assessment's findings omit report${unlisted.length > 1 ? "s" : ""} ${unlisted.map((r) => r.comment).join(", ")}; list each report's findings, or a disposition none for a report with none`);
  }
  const open = a.findings.filter((f) => f.disposition === "open");
  if (open.length && (kind === "finish" || kind === "accept-unreviewed")) throw new Error(`Finding${open.length > 1 ? "s" : ""} ${open.map((f) => `${f.comment} (${line(f.finding)})`).join(", ")} ${open.length > 1 ? "are" : "is"} still open; a known defect is resolved before ${kind}`);
}

export function decide(record, { ticket: number, kind, assessment: a, inspected, evidence: e, maintainerRequest, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
  const ticket = record.tickets[number];
  if (!ticket) throw new Error(`#${number} is not in the run record`);
  if (writersOf(ticket, number).includes(record.coordinator.session)) throw new Error(`${record.coordinator.session} wrote for #${number}, and is now its coordinator; a writer never decides its own review checkpoint`);
  const prior = e.inForce !== undefined ? e.inForce : (ticket.checkpoints ?? []).filter((d) => d.state !== "abandoned").at(-1);
  const held = prior?.kind === "maintainer" ? prior.maintainerRequest ?? null : null;
  if (held && kind === "maintainer" && Number.isSafeInteger(maintainerRequest?.number) && maintainerRequest.number !== held.number) throw new Error(`Decision ${prior.id} waits on the maintainer's answer in request #${held.number}; a new decision of kind maintainer keeps that request, and another question waits until a decision of another kind has released it with its recorded answer or withdrawal`);
  if (kind !== "maintainer" && !held && maintainerRequest !== undefined) throw new Error("--maintainer-request belongs to a decision of kind maintainer, or to the decision after one, which names that decision's request");
  const accepting = kind === "accept-unreviewed";
  if (e.completedRound < (accepting ? 1 : FIRST_CHECKPOINT_ROUND)) throw new Error(accepting ? `No review round is complete on PR #${e.pr}; an acceptance follows a completed round` : `No formal checkpoint before round ${FIRST_CHECKPOINT_ROUND}: round ${e.completedRound} is the last complete round, and the writer's ordinary review continues; only an acceptance of verified final corrections may be decided before it`);
  const released = kind !== "maintainer" && held ? releaseRaised(held, maintainerRequest, number, `decide ${kind}`, { fallback: true }) : null;
  const ratifies = released && e.ratifiable && !["withdrawn", "went-ahead"].includes(released.state) ? e.ratifiable.rounds : null;
  const due = e.due || (accepting && e.acceptanceDue) || Boolean(ratifies && (e.ratifiable.due || (accepting && e.ratifiable.acceptanceDue)));
  if (kind !== "maintainer" && !due) throw new Error(`No checkpoint is due on PR #${e.pr}: ${[...e.blockers, ...e.audit].join("; ")}`);
  const earlier = ticket.checkpoints ?? [];
  const unsettled = earlier.find((d) => d.state === "intent");
  if (unsettled) throw new Error(`Decision ${unsettled.id} is not published; publish it and record published, or record abandon with evidence that it was never posted`);
  const previous = earlier.filter((d) => d.state !== "abandoned").at(-1);
  if (previous && previous.round > e.completedRound) throw new Error(`Decision ${previous.id} was made after round ${previous.round}, but the journals now show round ${e.completedRound}; a count never goes back`);
  checkAssessment(kind, a, e);
  const extra = {};
  if (kind === "extend") {
    if (e.completedRound >= MAX_REVIEW_ROUNDS) throw new Error(`Round ${e.completedRound} reached the ${MAX_REVIEW_ROUNDS}-round ceiling; no further round is authorized. Accept the final corrections only if that decision's own conditions hold, or ask the maintainer`);
    if (!Number.isSafeInteger(a.limit) || a.limit <= e.completedRound || a.limit > MAX_REVIEW_ROUNDS) throw new Error(`An extension's limit must exceed the completed round ${e.completedRound} and stay within ${MAX_REVIEW_ROUNDS}`);
    if (!present(a.limitReason)) throw new Error("An extension records the reason for its limit in limitReason");
    if (!present(record.invocation?.text)) throw new Error("The run record holds no invocation to authorize an extension");
    Object.assign(extra, { limit: a.limit, limitReason: line(a.limitReason), authority: record.invocation.text });
  }
  if (kind === "repair" && (!present(a.scope) || !present(a.verificationChange))) throw new Error("A root-cause repair records the scope it widens in scope and how verification changes in verificationChange");
  if (kind === "maintainer" && !present(a.question)) throw new Error("A maintainer decision records the question in question");
  if (kind === "maintainer") extra.maintainerRequest = heldRequest(record, maintainerRequest, number, { what: "A checkpoint decision of kind maintainer", kinds: ["decision"] });
  if (released) extra.released = { request: released.request, state: released.state };
  if (ratifies) extra.ratifies = ratifies;
  if (kind === "accept-unreviewed") {
    if (!e.range || e.head === e.reviewedHead || !e.range.commits.length) throw new Error(`Nothing after ${e.reviewedHead} is unreviewed; finish through ordinary readiness instead`);
    if (!present(record.invocation?.text)) throw new Error("The run record holds no invocation to authorize an acceptance");
    const notPassed = e.checks.filter((c) => c.result !== "passed");
    if (!e.checks.length || notPassed.length) throw new Error(`Every CI check on ${e.head} must have passed: ${notPassed.length ? notPassed.map((c) => `${c.name} ${c.result}`).join(", ") : "none has started"}${e.mainFailures ? "; a failure that is main's own clears once main's run is green and the writer has merged main" : ""}`);
    if (e.suiteGate?.result !== "passed") throw new Error(`The PR's own Test Suite run must have passed on ${e.head}, a pull_request run of that head naming PR #${e.pr} whose test-suite gate succeeded; it is ${e.suiteGate?.result ?? "missing"}${e.suiteGate?.state ? ` (${e.suiteGate.state})` : ""}. A draft's run skips the gate and a dispatched run never counts: mark the PR ready on that head and let its run finish`);
    if (inspected !== e.range.diffSha256) throw new Error(`--inspected must be the SHA-256 of the unreviewed diff you read (${e.range.from}..${e.range.to}), which evidence prints; it is ${inspected ?? "missing"}`);
    if (!Array.isArray(a.verification) || !a.verification.length || !a.verification.every(present)) throw new Error("An acceptance lists the verification that passed on the final head in verification");
    extra.authority = record.invocation.text;
  }
  const decision = {
    version: 1, id: randomUUID().slice(0, 8), kind, issue: record.issue, ticket: number, pr: e.pr, coordinator: record.coordinator.session, runId: record.runId, time: now.toISOString(),
    round: e.completedRound, limitBefore: e.limit, reviewedHead: e.reviewedHead, head: e.head,
    range: e.range ? { from: e.range.from, to: e.range.to, base: e.range.base, commits: e.range.commits.map((c) => c.sha), diffSha256: e.range.diffSha256 } : null,
    reports: e.reports.map(({ comment, round, reviewerId, adjudication }) => ({ comment, round, reviewerId, adjudication })),
    checks: e.checks.map(({ name, result }) => ({ name, result })), ...(e.mainFailures && { mainFailures: e.mainFailures }), ...(e.threadRounds && { threadRounds: e.threadRounds }), due, blockers: e.blockers, audit: e.audit, ...extra, assessment: a,
  };
  const body = renderDecision(decision, e);
  if (body.length > MAX_COMMENT) throw new Error(`The decision's comment would be ${body.length} characters, beyond GitHub's ${MAX_COMMENT}; shorten the assessment`);
  ticket.checkpoints = [...earlier, { ...decision, state: "intent", body, bodySha256: sha256(body), blockSha256: blockHash(decision) }];
  record.log.push({ time: decision.time, event: "checkpoint-intent", ticket: number, id: decision.id, kind, round: decision.round, head: decision.head });
  return { id: decision.id, body };
}

const TITLES = { finish: "finish through ordinary readiness", repair: "direct a root-cause repair", extend: "authorize another bounded round", "accept-unreviewed": "accept the final verified corrections without another independent round", maintainer: "ask the maintainer" };

export function renderDecision(d, e) {
  const a = d.assessment;
  const counts = DISPOSITIONS.map((s) => [s, a.findings.filter((f) => f.disposition === s).length]).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(", ");
  const open = a.findings.filter((f) => f.disposition === "open");
  const commits = e.range?.commits ?? [];
  const block = JSON.stringify(d, null, 1).replace(/--/g, "-\\u002d");
  return [
    `### Coordinator checkpoint after review round ${d.round}: ${TITLES[d.kind]}`,
    "",
    `Decision \`${d.id}\` by coordinator \`${d.coordinator}\` of issue #${d.issue} for #${d.ticket}.${d.authority ? " Authority: the orchestrate-issues invocation from the run record, exactly as recorded:" : ""}`,
    ...(d.authority ? ["", fenced(d.authority)] : []),
    "",
    d.due
      ? `- Round state: round ${d.round} is complete (limit ${d.limitBefore} before this decision); every reviewer launch exited, and every report has its adjudication (${d.reports.map((r) => `${r.comment} in ${r.adjudication}`).join(", ") || "none"}).`
      : `- Round state: no checkpoint is due, so this question reaches the maintainer before the review gates hold: ${[...d.blockers, ...d.audit].map(line).join("; ")}. Reports and their adjudications: ${d.reports.map((r) => `${r.comment} ${r.adjudication ? `in ${r.adjudication}` : "not adjudicated"}`).join(", ") || "none"}.`,
    ...(d.threadRounds ? [`- Counted from the review thread: ${d.threadRounds.map((t) => `round ${t.round} (ran on ${t.host}, declared lost; round-state comment ${t.roundState}, report${t.reports.length > 1 ? "s" : ""} ${t.reports.map((r) => r.comment).join(", ")})`).join("; ")}. Their journals were lost with that machine, so their round-state comments, reports and adjudications stand in for them.`] : []),
    `- Independently reviewed through \`${d.reviewedHead}\`${d.due ? "" : " (the last reviewer to complete; the round's coverage is as stated above)"}.`,
    `- Head \`${d.head}\`. ${commits.length ? `Unreviewed: \`${d.range.from.slice(0, 9)}..${d.range.to.slice(0, 9)}\`, ${commits.length} commit${commits.length > 1 ? "s" : ""} (${commits.map((c) => `\`${c.sha.slice(0, 9)}\` ${line(c.subject)}${c.via ? ` (merged in by \`${c.via.slice(0, 9)}\`)` : c.merge === "base" ? " (base merge, shown as its remerge diff)" : c.merge ? " (merge of commits no review saw, shown in full)" : ""}`).join("; ")}), diff SHA-256 \`${d.range.diffSha256}\`.` : "Nothing after the reviewed head is unreviewed."}`,
    `- CI on the head: ${d.checks.map((c) => `${c.name} ${c.result}`).join(", ") || "no check has started"}.${d.mainFailures ? ` Main's own failures, which hold no checkpoint: ${d.mainFailures.map((m) => `${m.name} (main's push run ${m.run} failed it at \`${String(m.head).slice(0, 9)}\`${m.url ? `, ${m.url}` : ""})`).join(", ")}; each is the job's latest result among main's push runs of commits this head contains, whatever order the runs were created in. The head's own result on them follows a merge of main once main's run is green.` : ""}`,
    `- Findings across all rounds: ${counts || "none"}; unresolved: ${open.length ? open.map((f) => `${f.comment} (${line(f.finding)})`).join(", ") : "none"}.`,
    `- Shared mechanisms: ${line(a.mechanisms)}`,
    `- Defects introduced by corrections: ${line(a.regressions)}`,
    `- Broader or simpler repair: ${line(a.repairOptions)}`,
    `- Residual risk: ${line(a.residualRisk)}`,
    `- Verification coverage: ${line(a.coverage)}`,
    `- What another round would establish: ${line(a.nextRoundValue)}`,
    `- Agreed behavior ${a.agreedBehavior}; architecture ${a.architecture === "unchanged" ? "unchanged" : "takes a major change"}.`,
    `- Decision: ${line(a.rationale)} Next: ${line(a.next)}`,
    ...(d.kind === "extend" ? [`- Round ${d.round + 1} may launch with \`reviewRoundLimit\` ${d.limit} and \`extendedReviewAuthorization\` set to the authority in the fenced block above, exactly as it appears there. Limit reason: ${d.limitReason} The next checkpoint follows round ${d.round + 1}'s verified fixes, and the count never resets.`] : []),
    ...(d.kind === "repair" ? [`- Repair scope: ${line(a.scope)} Verification change: ${line(a.verificationChange)} The round count stays at ${d.round}; the coordinator reassesses the changed risk once the repair is verified, before choosing the next action.`] : []),
    ...(d.kind === "accept-unreviewed" ? [`- Verification on the head: ${a.verification.map(line).join("; ")}.`, `- This is the coordinator's exception for an orchestrated parent issue: not ordinary readiness and not an independent review. Reviewed code ends at \`${d.reviewedHead}\`; the range above is accepted unreviewed. It applies to head \`${d.head}\` only: any later push invalidates it and needs a new checkpoint.`] : []),
    ...(d.kind === "maintainer" ? [`- Question for the maintainer: ${line(a.question)} ${d.maintainerRequest ? `Filed as maintainer request #${d.maintainerRequest.number} (${d.maintainerRequest.url}); this ticket waits for its answer` : "This ticket waits for the answer"}; independent tickets continue.`] : []),
    ...(d.ratifies ? [`- Ratified: round${d.ratifies.length > 1 ? "s" : ""} ${d.ratifies.join(", ")} launched without a published extension that covers ${d.ratifies.length > 1 ? "them" : "it"}; maintainer request #${d.released.request}'s recorded answer, which releases this decision, settles ${d.ratifies.length > 1 ? "them" : "it"}. The audit entries above stay in the decision's record.`] : []),
    ...(d.kind === "finish" ? ["- Ordinary review-pr readiness decides the PR; this decision grants nothing beyond it."] : []),
    "",
    `<!-- ${MARK}`,
    block,
    "-->",
  ].join("\n");
}

const normalize = (text) => String(text).replace(/\r\n/g, "\n").trim();

export function published(record, { ticket: number, id, comment, readBack, head }) {
  const d = (record.tickets[number]?.checkpoints ?? []).find((c) => c.id === id);
  if (!d) throw new Error(`#${number} has no checkpoint decision ${id}`);
  if (d.state !== "intent") throw new Error(`Decision ${id} is already ${d.state}`);
  if (!Number.isSafeInteger(comment) || comment <= 0) throw new Error("--comment must be the posted comment's id");
  if (normalize(readBack) !== normalize(d.body)) throw new Error(`The read-back of comment ${comment} differs from decision ${id}'s body; that comment is not this decision`);
  d.state = "published";
  d.published = { comment, time: new Date().toISOString(), headAtPublish: head };
  record.log.push({ time: d.published.time, event: "checkpoint-published", ticket: number, id, comment, ...(head !== d.head && { headMoved: head }) });
  return { id, comment, ...(head !== d.head && { warning: `the PR's head moved to ${head} after the decision on ${d.head}; ${d.kind === "accept-unreviewed" ? "the acceptance does not apply to it" : "decide again for the new head"}` }) };
}

export function abandon(record, { ticket: number, id, evidence }) {
  const d = (record.tickets[number]?.checkpoints ?? []).find((c) => c.id === id);
  if (!d || d.state !== "intent") throw new Error(`#${number} has no unpublished decision ${id}`);
  if (!present(evidence)) throw new Error("--evidence must say how you know the decision was never posted");
  d.state = "abandoned";
  d.abandoned = { time: new Date().toISOString(), evidence };
  record.log.push({ time: d.abandoned.time, event: "checkpoint-abandoned", ticket: number, id });
}

export const writersOf = (ticket, number) => [ticket.owner, ...(ticket.history ?? []).map((h) => h.owner), ticket.pending].flatMap((o) => {
  if (!o) return [];
  const session = o.sessionId ?? o.opened?.sessionId ?? processSession(o, o === ticket.pending, number);
  return [o.handle?.id, o.opened?.session, ...(session ? [session, `local_${session}`] : [])];
}).filter(Boolean);

function processSession(o, pending, number) {
  if (pending ? !DETACHED_ROUTES.has(o.route) || !o.artifactParent : o.handle?.kind !== "process") return null;
  const dir = pending ? launchDirOf(o, number) : o.handle.launchDir;
  const out = dir ? path.join(dir, "out.jsonl") : null;
  let unreadable = null;
  if (out && fs.existsSync(out)) {
    try { return streamInitSession(fs.readFileSync(out, "utf8"), out); } catch (error) { unreadable = `its stream ${out} cannot be read here (${error.code ?? error.message})`; }
  } else if (pending && !fs.existsSync(dir) && (!o.host || o.host === os.hostname())) return null;
  const which = pending ? `pending start ${o.launchId}` : `writer ${o.launchId ?? `process ${o.handle.pid}`}`;
  const where = unreadable ?? (out ? `its stream ${out} cannot be read here` : "no stream was recorded for it");
  const fix = pending ? `settle the start with issue-run.mjs reconcile or withdraw on ${o.host ?? "its host"}` : `record its session with issue-run.mjs writer-session --ticket ${number} --writer ${o.launchId ?? o.handle.pid} --session <id> --evidence <where it was read>`;
  throw new Error(`#${number}'s ${which} has no recorded session and ${where}, so whether its session wrote for the ticket is unknown; ${fix} first`);
}

export function trustPredecessor(record, { ticket: number, session, source }) {
  if (!present(session) || !present(source)) throw new Error("--session must name the predecessor coordinator, and --source where the parent issue names it (its status comment)");
  const ticket = (record.tickets[number] ??= { owner: null, pending: null, history: [], results: [] });
  if (session === record.coordinator.session) throw new Error(`${session} is this coordinator; its own decisions are verified by its record`);
  if (writersOf(ticket, number).includes(session)) throw new Error(`${session} wrote for #${number}; a writer never decides its own review checkpoint`);
  if ((ticket.trustedPredecessors ?? []).some((p) => p.session === session)) throw new Error(`${session} is already a trusted predecessor for #${number}`);
  ticket.trustedPredecessors = [...(ticket.trustedPredecessors ?? []), { session, source, time: new Date().toISOString() }];
  record.log.push({ time: new Date().toISOString(), event: "checkpoint-predecessor", ticket: number, session, source });
}

export const trustedCoordinators = (record, number = null) => {
  const ticket = number === null ? null : record.tickets[number];
  const writers = ticket ? writersOf(ticket, number) : [];
  return [record.coordinator.session, ...(record.previousCoordinators ?? []).map((c) => c.session), ...(ticket?.trustedPredecessors ?? []).map((p) => p.session)].filter((s) => !writers.includes(s));
};

export function checkpointClient(names, checkout, { run = (cmd, args) => execFileSync(cmd, args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024 }) } = {}) {
  const { code, thread } = repositoriesOf(names);
  return {
    pull: (pr) => {
      const p = JSON.parse(run("gh", ["pr", "view", String(pr), "--repo", code, "--json", "state,isDraft,headRefOid,headRefName,statusCheckRollup"]));
      const runs = suiteRunsOf(p.statusCheckRollup, (id) => JSON.parse(run("gh", ["api", `repos/${code}/actions/runs/${id}`])));
      return { state: p.state, isDraft: p.isDraft, head: p.headRefOid, branch: p.headRefName, checks: rollupChecks(p.statusCheckRollup, runs) };
    },
    comments: (pr, ticket) => { const t = thread(pr, ticket); return JSON.parse(run("gh", ["api", "--paginate", "--slurp", `repos/${t.repo}/issues/${t.number}/comments`])).flat(); },
    mainRuns: (branch) => JSON.parse(run("gh", ["run", "list", "--repo", code, "--workflow", SUITE_FILE, "--branch", branch, "--event", "push", "--limit", "10", "--json", "databaseId,headSha,status,conclusion,createdAt,url"])).map((r) => ({ id: r.databaseId, headSha: r.headSha, status: r.status, conclusion: r.conclusion, createdAt: r.createdAt, url: r.url })),
    mainRunJobs: (id) => JSON.parse(run("gh", ["api", "--paginate", "--slurp", `repos/${code}/actions/runs/${id}/jobs?per_page=100`])).flatMap((p) => p.jobs ?? []).map((j) => ({ name: j.name, conclusion: j.conclusion })),
  };
}

const defaultFetch = (checkout) => (pr) => execFileSync("git", ["fetch", "-q", "origin", `refs/pull/${pr}/head`, "main"], { cwd: checkout, windowsHide: true });
export function localGit(checkout, { fetch = defaultFetch(checkout), base = () => execFileSync("git", ["rev-parse", "origin/main"], { cwd: checkout, encoding: "utf8", windowsHide: true }).trim() } = {}) {
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  const isAncestor = (a, b) => spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: checkout, windowsHide: true }).status === 0;
  const log = (...args) => git("log", "--format=%H%x09%P%x09%s", ...args).split("\n").filter(Boolean).map((l) => { const [sha, parents, ...s] = l.split("\t"); return { sha, parents: parents.split(" "), subject: s.join("\t") }; }).reverse();
  return {
    fetch,
    contains: (ancestor, head) => isAncestor(ancestor, head),
    range(from, to) {
      for (const sha of [from, to]) if (spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: checkout, windowsHide: true }).status !== 0) throw new Error(`Commit ${sha} is not in ${checkout}; fetch the PR head first`);
      const baseSha = base();
      const commits = [], parts = [];
      for (const c of log("--first-parent", `${from}..${to}`)) {
        const merge = c.parents.length > 1;
        const baseMerge = c.parents.length === 2 && isAncestor(c.parents[1], baseSha);
        commits.push({ sha: c.sha, subject: c.subject, ...(merge && { merge: baseMerge ? "base" : "other" }) });
        if (merge && !baseMerge) {
          for (const m of log(`${c.parents[0]}..${c.sha}`, "--not", baseSha).filter((m) => m.sha !== c.sha)) commits.push({ sha: m.sha, subject: m.subject, via: c.sha });
          parts.push(`commit ${c.sha}\n${c.subject}\nmerges commits no review saw; its whole change against its first parent:\n\n${git("diff", "--binary", c.parents[0], c.sha)}`);
        } else parts.push(git("show", "--binary", "--format=commit %H%n%s%n", ...(baseMerge ? ["--remerge-diff"] : []), c.sha));
      }
      const diff = parts.join("\n");
      return { from, to, base: baseSha, ancestor: isAncestor(from, to), commits, diff, diffSha256: sha256(diff) };
    },
  };
}

export function mainRunsOf(client, contains, head) {
  let runs;
  try { runs = client.mainRuns(MAIN_BRANCH); } catch { return null; }
  const newest = runs.filter((r) => r.headSha && contains(r.headSha, head)).sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
  return newest.map((r) => {
    let jobs, done = false;
    const read = () => {
      try { return client.mainRunJobs(r.id); } catch (error) { return `the jobs of run ${r.id} could not be read: ${String(error.stderr || error.message).trim().split("\n")[0]}`; }
    };
    return { id: r.id, headSha: r.headSha, status: r.status, conclusion: r.conclusion, url: r.url ?? null, get jobs() { if (!done) { jobs = read(); done = true; } return jobs; } };
  });
}

export function gatherEvidence({ record, ticket, pr, client, git }) {
  const pull = client.pull(pr);
  if (branchTicket(pull.branch) !== ticket) throw new Error(`PR #${pr}'s branch ${pull.branch} is not #${ticket}'s`);
  git.fetch(pr);
  const state = roundState(readJournals(path.join(`${record.checkout}.review-jobs`, `pr-${pr}`)));
  const names = repositoriesOf(record);
  return checkpointEvidence({ pr, ticket, state, pull, comments: client.comments(pr, ticket), git, trusted: trustedCoordinators(record, ticket), record, mainRuns: client.mainRuns ? mainRunsOf(client, git.contains, pull.head) : null, ...(names.split && { where: threadName(names.thread(pr, ticket)) }) });
}

function parse(argv) {
  const [command, ...rest] = argv, o = { trust: [] };
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--") || i + 1 >= rest.length) throw new Error(`Unexpected argument ${rest[i]}`);
    const key = rest[i].slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), value = rest[++i];
    if (key === "trust") o.trust.push(value);
    else if (Object.hasOwn(o, key)) throw new Error(`--${key} given twice`);
    else o[key] = value;
  }
  return { command, o };
}
const int = (v, name) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`); return n; };
const abs = (v, name) => { if (typeof v !== "string" || !path.isAbsolute(v)) throw new Error(`--${name} must be an absolute path`); return v; };

export function postCommand(record, pr, ticket, file) {
  const names = repositoriesOf(record), thread = names.thread(pr, ticket);
  return names.split ? `gh issue comment ${thread.number} -R ${thread.repo} --body-file ${file}` : `gh pr comment ${pr} --body-file ${file}`;
}

export function main(argv, { clientFor = checkpointClient, gitFor = localGit, repos, requestsFor = requestsTracker, liveness = {} } = {}) {
  const { command, o } = parse(argv);
  if (command === "decide") assertLiveWatch(readRecord(abs(o.record, "record")), abs(o.record, "record"), liveness);
  const withRecord = () => { const file = abs(o.record, "record"), record = readRecord(file); return { file, record, client: clientFor(record, record.checkout), git: gitFor(record.checkout) }; };
  const mutate = (file, fn) => { const { record, output } = updateRecord(file, { expectRevision: Number(o.expectRevision), coordinator: o.coordinator }, fn); return { revision: record.revision, ...output }; };
  switch (command) {
    case "evidence": {
      const { record, client, git } = withRecord();
      const e = gatherEvidence({ record, ticket: int(o.ticket, "ticket"), pr: int(o.pr, "pr"), client, git });
      if (o.diffOut && e.range) fs.writeFileSync(abs(o.diffOut, "diff-out"), e.range.diff);
      return { ...e, range: e.range && { ...e.range, diff: undefined } };
    }
    case "decide": {
      const { file, record, client, git } = withRecord();
      const evidence = gatherEvidence({ record, ticket: int(o.ticket, "ticket"), pr: int(o.pr, "pr"), client, git });
      const assessment = readJson(abs(o.assessment, "assessment"));
      const out = abs(o.out, "out");
      const maintainerRequest = o.maintainerRequest === undefined ? undefined : requestFacts(int(String(o.maintainerRequest).replace(/^#/, ""), "maintainer-request"), { tracker: requestsFor(record), holding: int(o.ticket, "ticket") });
      const done = mutate(file, (r) => decide(r, { ticket: int(o.ticket, "ticket"), kind: o.kind, assessment, inspected: o.inspected, evidence, maintainerRequest }));
      fs.writeFileSync(out, done.body + "\n");
      return { revision: done.revision, id: done.id, body: out, next: `post it with ${postCommand(record, evidence.pr, int(o.ticket, "ticket"), out)}, read the comment back to a file, then record published` };
    }
    case "published": {
      const { file, record, client } = withRecord();
      const ticket = int(o.ticket, "ticket"), d = record.tickets[ticket]?.checkpoints?.find((c) => c.id === o.id);
      if (!d) throw new Error(`#${ticket} has no checkpoint decision ${o.id}`);
      const head = client.pull(d.pr).head;
      return mutate(file, (r) => published(r, { ticket, id: o.id, comment: int(o.comment, "comment"), readBack: fs.readFileSync(abs(o.readBack, "read-back"), "utf8"), head }));
    }
    case "trust-predecessor": return mutate(abs(o.record, "record"), (r) => trustPredecessor(r, { ticket: int(o.ticket, "ticket"), session: o.session, source: o.source }));
    case "journals-lost": return mutate(abs(o.record, "record"), (r) => declareLostJournals(r, { host: o.host, evidence: o.evidence }));
    case "abandon": return mutate(abs(o.record, "record"), (r) => abandon(r, { ticket: int(o.ticket, "ticket"), id: o.id, evidence: o.evidence }));
    case "restore":
    case "acceptance-check": {
      let client, trusted = o.trust, record = null;
      const ticket = o.ticket === undefined ? undefined : int(o.ticket, "ticket");
      if (o.record) { const r = withRecord(); client = r.client; record = r.record; trusted = [...trusted, ...trustedCoordinators(record, ticket ?? null)]; }
      else abs(o.checkout, "checkout");
      if (!trusted.length) throw new Error("Name the trusted coordinators with --record or --trust <session> (the parent issue's status names them)");
      client ??= clientFor({ repository: o.repo, ...startRepositories(o.repo, repos ?? readRepos()) }, abs(o.checkout, "checkout"));
      const pr = int(o.pr, "pr"), decisions = restore(client.comments(pr, ticket), { trusted, record, pr });
      return command === "restore" ? { pr, decisions } : { pr, ...acceptanceApplies(decisions, client.pull(pr).head) };
    }
    default: throw new Error("Usage: review-checkpoint.mjs evidence|decide|published|abandon|trust-predecessor|journals-lost|restore|acceptance-check --option value ...");
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
