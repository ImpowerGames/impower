import { SUITE_FILE, SUITE_WORKFLOW, classifyChecks, countedChecks, mainFailures, rollupChecks, suiteGate, suiteRunsOf } from "./suite-run.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson } from "../../scripts/review-job-store.mjs";
import { assertLiveWatch } from "./watch-liveness.mjs";
import { readJournals, reviewAccounting } from "../../scripts/agent-handoff.mjs";
import { readRepos } from "../../repos.mjs";
import { CHECKPOINT_BLOCK as BLOCK, CHECKPOINT_MARK as MARK, unfenced } from "../../scripts/checkpoint-blocks.mjs";
import { requestFacts } from "../ask-maintainer/maintainer-request.mjs";
import { DETACHED_ROUTES, branchTicket, heldRequest, releaseRaised, launchDirOf, MAIN_BRANCH, readRecord, repositoriesOf, requestsTracker, startRepositories, updateRecord } from "./issue-run.mjs";
import { streamInitSession } from "../clean-worktrees/run-identity.mjs";

export const MAX_REVIEW_ROUNDS = 10;
export const KINDS = ["finish", "repair", "extend", "accept-unreviewed", "maintainer"];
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
    roundsSeen: accounting.rounds.map((r) => r.round),
    changedPlans: accounting.rounds.flatMap((r) => r.changed.map((c) => ({ round: r.round, file: c.file, planned: r.plan, declared: c.declared }))),
    reports: accounting.completions.flatMap((c) => c.comments.map((comment) => ({ round: c.round, reviewerId: c.reviewerId, attempt: c.attempt, reviewedHead: c.reviewedHead, comment }))),
    launches: accounting.launches, completions: accounting.completions,
    plans: journals.filter((j) => j.plan).map(({ file, plan }) => ({ file, round: Math.max(0, ...Object.values(plan.steps).filter((s) => s?.role === "review" && Number.isSafeInteger(s.round)).map((s) => s.round)), limit: plan.reviewRoundLimit ?? 3, authorization: plan.extendedReviewAuthorization ?? null })),
    blockers,
  };
}
const MAX_COMMENT = 65536;
const SHA = /^[0-9a-f]{40}$/;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

export const blockHash = (decision) => sha256(JSON.stringify(decision));
const isSha = (v) => typeof v === "string" && SHA.test(v);
const present = (value) => typeof value === "string" && value.trim().length > 0;
const fenced = (text) => { const ticks = "`".repeat(Math.max(3, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${ticks}text\n${text}\n${ticks}`; };
const line = (text) => String(text).replace(/\s*\r?\n\s*/g, " ").trim();

function malformed(d) {
  if (!d || typeof d !== "object" || !KINDS.includes(d.kind)) return "unknown kind";
  if (typeof d.id !== "string" || !d.id || typeof d.coordinator !== "string" || !d.coordinator) return "no id or coordinator";
  if (!isSha(d.head)) return "no head";
  if (d.kind === "extend" && (!Number.isSafeInteger(d.limit) || d.limit < 4 || d.limit > MAX_REVIEW_ROUNDS || !present(d.authority))) return "an extension outside the 4..10 round bound or without its authority";
  if (d.kind === "accept-unreviewed" && !present(d.authority)) return "an acceptance without its authority";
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

export function acceptanceApplies(decisions, head) {
  const effective = inEffect(decisions);
  const at = effective.findLastIndex((d) => d.trusted && d.kind === "accept-unreviewed");
  if (at < 0) return { applies: false, reason: "the PR records no trusted acceptance of unreviewed corrections" };
  const d = effective[at], later = effective.slice(at + 1);
  if (later.length) return { applies: false, decision: d, reason: `decision ${later.at(-1).id} (${later.at(-1).kind}) replaced acceptance ${d.id}` };
  if (!d.verified) return { applies: false, decision: d, reason: `acceptance ${d.id} is restored from the PR but not verified by a run record that published it; restore that record, or decide and publish again after reading the PR` };
  if (d.head !== head) return { applies: false, decision: d, reason: `acceptance ${d.id} applies to ${d.head}, but the PR's head is ${head}; a new push needs a new decision` };
  return { applies: true, decision: d, reason: `acceptance ${d.id} applies to head ${head}` };
}

export const threadName = (thread) => `review thread ${thread.repo}#${thread.number}`;
export function checkpointEvidence({ pr, pull, comments, trusted = [], record = null, mainRuns = null }) {
  const blockers = [];
  if (pull.state !== "OPEN") blockers.push(`PR #${pr} is ${pull.state}`);
  const counted = countedChecks(pull.checks ?? [], { pr, head: pull.head });
  const classified = classifyChecks(counted, []);
  const checks = classified.map((c) => ({ name: c.name, state: c.state, result: c.result === "skipped" ? "passed" : c.result }));
  const gate = suiteGate(pull.checks ?? [], { pr, head: pull.head });
  const fromMain = mainFailures(counted, mainRuns);
  const decisions = restore(comments, { trusted, record, pr });
  return {
    pr, head: pull.head, branch: pull.branch,
    checks, suiteGate: gate,
    mainFailures: fromMain.failures.length ? fromMain.failures : null,
    mainWaits: fromMain.waits.length ? fromMain.waits : null,
    decisions: decisions.map(({ id, kind, head, comment, limit, trusted: t, malformed: bad }) => ({ id, kind, head, comment, ...(limit !== undefined && { limit }), trusted: t, ...(bad && { malformed: bad }) })),
    inForce: inForceOf(decisions),
    blockers,
  };
}

const inForceOf = (decisions) => {
  const d = decisions.filter((x) => x.effective).at(-1);
  return d ? { id: d.id, kind: d.kind, ...(d.maintainerRequest && { maintainerRequest: d.maintainerRequest }) } : null;
};

export function decide(record, { ticket: number, kind, reason, limit, question, assessment, evidence: e, maintainerRequest, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
  const ticket = record.tickets[number];
  if (!ticket) throw new Error(`#${number} is not in the run record`);
  if (writersOf(ticket, number).includes(record.coordinator.session)) throw new Error(`${record.coordinator.session} wrote for #${number}, and is now its coordinator; a writer never decides its own review checkpoint`);
  if (e.blockers?.length) throw new Error(`Cannot decide on PR #${e.pr}: ${e.blockers.join("; ")}`);
  const prior = e.inForce !== undefined ? e.inForce : (ticket.checkpoints ?? []).filter((d) => d.state !== "abandoned").at(-1);
  const held = prior?.kind === "maintainer" ? prior.maintainerRequest ?? null : null;
  if (held && kind === "maintainer" && Number.isSafeInteger(maintainerRequest?.number) && maintainerRequest.number !== held.number) throw new Error(`Decision ${prior.id} waits on the maintainer's answer in request #${held.number}; a new decision of kind maintainer keeps that request, and another question waits until a decision of another kind has released it with its recorded answer or withdrawal`);
  if (kind !== "maintainer" && !held && maintainerRequest !== undefined) throw new Error("--maintainer-request belongs to a decision of kind maintainer, or to the decision after one, which names that decision's request");
  const released = kind !== "maintainer" && held ? releaseRaised(held, maintainerRequest, number, `decide ${kind}`, { fallback: true }) : null;
  const earlier = ticket.checkpoints ?? [];
  const unsettled = earlier.find((d) => d.state === "intent");
  if (unsettled) throw new Error(`Decision ${unsettled.id} is not published; publish it and record published, or record abandon with evidence that it was never posted`);
  const decisionReason = reason ?? assessment?.reason ?? assessment?.rationale;
  if (!present(decisionReason)) throw new Error("--reason (or assessment.reason) is required");
  const extra = {};
  if (kind === "extend") {
    const chosenLimit = limit ?? assessment?.limit;
    if (!Number.isSafeInteger(chosenLimit) || chosenLimit < 4 || chosenLimit > MAX_REVIEW_ROUNDS) throw new Error(`An extension's limit must be an integer from 4 through ${MAX_REVIEW_ROUNDS}`);
    if (!present(record.invocation?.text)) throw new Error("The run record holds no invocation to authorize an extension");
    Object.assign(extra, { limit: chosenLimit, authority: record.invocation.text });
  }
  if (kind === "accept-unreviewed") {
    if (!present(record.invocation?.text)) throw new Error("The run record holds no invocation to authorize an acceptance");
    extra.authority = record.invocation.text;
  }
  if (kind === "maintainer") {
    const q = question ?? assessment?.question ?? decisionReason;
    if (!present(q)) throw new Error("A maintainer decision records the question in --question or --reason");
    extra.question = line(q);
    extra.maintainerRequest = heldRequest(record, maintainerRequest, number, { what: "A checkpoint decision of kind maintainer", kinds: ["decision"] });
  }
  if (released) extra.released = { request: released.request, state: released.state };
  const decision = {
    version: 2, id: randomUUID().slice(0, 8), kind, issue: record.issue, ticket: number, pr: e.pr,
    coordinator: record.coordinator.session, runId: record.runId, time: now.toISOString(),
    head: e.head, reason: line(decisionReason), ...extra,
  };
  const body = renderDecision(decision);
  if (body.length > MAX_COMMENT) throw new Error(`The decision's comment would be ${body.length} characters, beyond GitHub's ${MAX_COMMENT}; shorten the reason`);
  ticket.checkpoints = [...earlier, { ...decision, state: "intent", body, bodySha256: sha256(body), blockSha256: blockHash(decision) }];
  record.log.push({ time: decision.time, event: "checkpoint-intent", ticket: number, id: decision.id, kind, head: decision.head });
  return { id: decision.id, body };
}

const TITLES = { finish: "finish through ordinary readiness", repair: "direct a repair", extend: "authorize another review round", "accept-unreviewed": "accept the current head without another independent round", maintainer: "ask the maintainer" };

export function renderDecision(d) {
  const block = JSON.stringify(d, null, 1).replace(/--/g, "-\\u002d");
  return [
    `### Coordinator decision: ${TITLES[d.kind]}`,
    "",
    `Decision \`${d.id}\` by coordinator \`${d.coordinator}\` of issue #${d.issue} for #${d.ticket}.${d.authority ? " Authority: the orchestrate-issues invocation from the run record, exactly as recorded:" : ""}`,
    ...(d.authority ? ["", fenced(d.authority)] : []),
    "",
    `- Head: \`${d.head}\``,
    `- Reason: ${line(d.reason)}`,
    ...(d.kind === "extend" ? [`- Review round limit: \`${d.limit}\` (set \`reviewRoundLimit\` to \`${d.limit}\` and \`extendedReviewAuthorization\` to the authority block above).`] : []),
    ...(d.kind === "accept-unreviewed" ? [`- Applies to head \`${d.head}\` only: any later push invalidates this acceptance.`] : []),
    ...(d.kind === "maintainer" ? [`- Question for the maintainer: ${line(d.question)} ${d.maintainerRequest ? `Filed as maintainer request #${d.maintainerRequest.number} (${d.maintainerRequest.url}); this ticket waits for its answer.` : "This ticket waits for the answer."}`] : []),
    ...(d.released ? [`- Releases maintainer request #${d.released.request} (${d.released.state}).`] : []),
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
    contains: isAncestor,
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
  if (git?.fetch && client.mainRuns) git.fetch(pr);
  const contains = git?.contains ?? (() => true);
  return checkpointEvidence({ pr, pull, comments: client.comments(pr, ticket), trusted: trustedCoordinators(record, ticket), record, mainRuns: client.mainRuns ? mainRunsOf(client, contains, pull.head) : null });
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
      return gatherEvidence({ record, ticket: int(o.ticket, "ticket"), pr: int(o.pr, "pr"), client, git });
    }
    case "decide": {
      const { file, record, client, git } = withRecord();
      const evidence = gatherEvidence({ record, ticket: int(o.ticket, "ticket"), pr: int(o.pr, "pr"), client, git });
      const assessment = o.assessment ? readJson(abs(o.assessment, "assessment")) : undefined;
      const limit = o.limit === undefined ? undefined : int(o.limit, "limit");
      const out = abs(o.out, "out");
      const maintainerRequest = o.maintainerRequest === undefined ? undefined : requestFacts(int(String(o.maintainerRequest).replace(/^#/, ""), "maintainer-request"), { tracker: requestsFor(record), holding: int(o.ticket, "ticket") });
      const done = mutate(file, (r) => decide(r, { ticket: int(o.ticket, "ticket"), kind: o.kind, reason: o.reason, limit, question: o.question, assessment, evidence, maintainerRequest }));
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
    default: throw new Error("Usage: review-checkpoint.mjs evidence|decide|published|abandon|trust-predecessor|restore|acceptance-check --option value ...");
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
