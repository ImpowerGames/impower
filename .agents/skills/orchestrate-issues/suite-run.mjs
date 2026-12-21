export const SUITE_WORKFLOW = "Test Suite";
export const SUITE_GATES = ["test-suite"];
export const SUITE_PATH = ".github/workflows/test-suite.yml";
export const SUITE_FILE = SUITE_PATH.split("/").at(-1);
export const PULL_REQUEST_EVENT = "pull_request";

export const runOf = (url) => Number(/\/actions\/runs\/(\d+)/.exec(url ?? "")?.[1]) || null;

export function suiteRunsOf(rollup, readRun) {
  const ids = [...new Set((rollup ?? []).filter((c) => c.workflowName === SUITE_WORKFLOW).map((c) => runOf(c.detailsUrl)).filter(Boolean))];
  return new Map(ids.map((id) => {
    let r = null, unread = false;
    try { r = readRun(id); } catch { unread = true; }
    return [id, { unread, event: r?.event ?? null, head: r?.head_sha ?? null, path: r?.path ?? null, attempt: r?.run_attempt ?? 1, url: r?.html_url ?? null, createdAt: r?.created_at ?? null, prs: (r?.pull_requests ?? []).map((p) => p.number).filter(Number.isSafeInteger) }];
  }));
}

export function rollupChecks(rollup, runs = new Map()) {
  return (rollup ?? []).map((c) => {
    const runId = c.workflowName === SUITE_WORKFLOW ? runOf(c.detailsUrl) : null;
    const run = runId ? runs.get(runId) : undefined;
    return { name: c.name ?? c.context, workflow: c.workflowName ?? null, state: c.conclusion || c.state || c.status, startedAt: c.startedAt ?? null, completedAt: c.completedAt ?? null, ...(c.workflowName === SUITE_WORKFLOW && { runId, runAttempt: run?.attempt ?? 1, runUrl: run?.url ?? null, runUnread: run?.unread === true, event: run?.event ?? null, runHead: run?.head ?? null, runPath: run?.path ?? null, runCreatedAt: run?.createdAt ?? null, runPrs: run?.prs ?? [] }) };
  });
}

export const ownSuiteRun = (c, { pr, head }) => c.workflow === SUITE_WORKFLOW && c.runPath === SUITE_PATH && c.event === PULL_REQUEST_EVENT && c.runHead === head && (c.runPrs ?? []).includes(pr);

export const countedCheck = (c, where) => (c.workflow === SUITE_WORKFLOW ? ownSuiteRun(c, where) : !SUITE_GATES.includes(c.name));

export const countedChecks = (checks, where) => checks.filter((c) => countedCheck(c, where));

export function foreignReason(c, { pr, head }) {
  if (c.workflow !== SUITE_WORKFLOW) return `a ${c.name} check from ${c.workflow ? `the ${c.workflow} workflow` : "a status outside GitHub Actions"}`;
  if (c.runPath !== SUITE_PATH) return `a run of ${c.runPath ?? "a workflow file that could not be read"}, not ${SUITE_PATH}`;
  if (c.event !== PULL_REQUEST_EVENT) return `a ${c.event ?? "run whose event could not be read"}${c.event ? " run" : ""}`;
  if (c.runHead !== head) return `a run of ${c.runHead ?? "an unread commit"}`;
  return `a run of pull request${c.runPrs?.length === 1 ? "" : "s"} ${c.runPrs?.length ? c.runPrs.map((n) => `#${n}`).join(", ") : "none"}, not #${pr}`;
}

const PASSED = new Set(["SUCCESS", "NEUTRAL"]);
const PENDING = new Set(["", "PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED", "WAITING", "REQUESTED"]);

function latestChecks(checks) {
  const when = (c) => Date.parse(c.startedAt ?? c.completedAt ?? "") || 0;
  const latest = new Map();
  for (const c of checks) {
    const key = `${c.workflow ?? ""}/${c.name}`, seen = latest.get(key);
    const gate = c.workflow === SUITE_WORKFLOW && SUITE_GATES.includes(c.name);
    const skippedOverRun = gate && String(c.state ?? "").toUpperCase() === "SKIPPED" && seen && String(seen.state ?? "").toUpperCase() !== "SKIPPED";
    const runOverSkipped = gate && seen && String(seen.state ?? "").toUpperCase() === "SKIPPED" && String(c.state ?? "").toUpperCase() !== "SKIPPED";
    if (!seen || runOverSkipped || (!skippedOverRun && when(c) >= when(seen))) latest.set(key, c);
  }
  return [...latest.values()];
}

const resultOf = (c) => {
  const s = String(c.state ?? "").toUpperCase();
  return PASSED.has(s) ? "passed" : s === "SKIPPED" ? "skipped" : PENDING.has(s) ? "pending" : "failed";
};

export function classifyChecks(checks, required) {
  return latestChecks(checks).map((c) => ({ name: c.name, workflow: c.workflow ?? null, state: c.state ?? null, result: resultOf(c), required: required.includes(c.name) }));
}

const DECIDED_JOB = new Set(["success", "neutral", "timed_out", "failure"]);

export function mainFailures(checks, mainRuns) {
  const found = { failures: [], waits: [] };
  if (!Array.isArray(mainRuns)) return found;
  const suite = latestChecks(checks).filter((c) => c.workflow === SUITE_WORKFLOW);
  const failed = suite.filter((c) => String(c.state ?? "").toUpperCase() === "FAILURE");
  const jobsFailed = failed.filter((c) => !SUITE_GATES.includes(c.name));
  const jobsNotPassed = suite.filter((c) => !SUITE_GATES.includes(c.name) && resultOf(c) === "failed");
  for (const c of jobsFailed) {
    for (const r of mainRuns) {
      const jobs = r.jobs;
      if (!Array.isArray(jobs)) break;
      const result = String(jobs.find((j) => j.name === c.name)?.conclusion ?? "").toLowerCase();
      const at = { name: c.name, run: r.id ?? null, head: r.headSha ?? null, url: r.url ?? null };
      if (result === "failure") { found.failures.push(at); break; }
      if (DECIDED_JOB.has(result)) break;
      if (String(r.status ?? "").toLowerCase() !== "completed") { found.waits.push(at); break; }
    }
  }
  const explained = found.failures.length + found.waits.length;
  if (jobsFailed.length && explained === jobsNotPassed.length) {
    const into = found.waits.length ? found.waits : found.failures;
    for (const g of failed.filter((c) => SUITE_GATES.includes(c.name))) into.push({ ...into[0], name: g.name });
  }
  return found;
}

export function suiteGate(checks, where) {
  if (checks.some((c) => c.workflow === SUITE_WORKFLOW && c.runUnread)) return { result: "unread", state: null };
  const own = classifyChecks(checks.filter((c) => SUITE_GATES.includes(c.name) && ownSuiteRun(c, where)), SUITE_GATES);
  return own.length ? { result: own[0].result, state: own[0].state } : { result: "missing", state: null };
}

const FAILED_TEST_JOB = new Set(["failure", "timed_out", "startup_failure"]);

export const suiteAttemptUrl = (codeRepo, runId, attempt) => `https://github.com/${codeRepo}/actions/runs/${runId}/attempts/${attempt}`;

export function isInfraOnlyJob(job) {
  if (!job || !FAILED_TEST_JOB.has(String(job.conclusion ?? "").toLowerCase())) return false;
  if (String(job.conclusion ?? "").toLowerCase() === "startup_failure") return true;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  if (!steps.length) return false;
  let sawPreFailure = false;
  for (const step of steps) {
    const name = String(step?.name ?? "");
    const conclusion = String(step?.conclusion ?? "").toLowerCase();
    if (/\b(vitest|check-agent-tooling|test-suite|require summary lines)\b/i.test(name)) {
      if (FAILED_TEST_JOB.has(conclusion)) return false;
      return sawPreFailure && (conclusion === "skipped" || conclusion === "" || conclusion === "cancelled");
    }
    if (FAILED_TEST_JOB.has(conclusion) || conclusion === "cancelled") sawPreFailure = true;
  }
  return sawPreFailure;
}

export function collectPriorFailedSuiteAttempts({
  codeRepo,
  pr,
  head,
  treeIdenticalShas = [head],
  checks = [],
  runsForSha = () => [],
  attemptJobs = () => [],
}) {
  const shas = [...new Set([head, ...(treeIdenticalShas ?? [])].filter(Boolean))];
  const seenRuns = new Map();
  for (const c of checks) {
    if (c.workflow === SUITE_WORKFLOW && c.runId && c.event === PULL_REQUEST_EVENT && shas.includes(c.runHead) && (c.runPrs ?? []).includes(pr)) {
      const prev = seenRuns.get(c.runId);
      seenRuns.set(c.runId, {
        id: c.runId,
        head: c.runHead,
        attempt: Math.max(c.runAttempt ?? 1, prev?.attempt ?? 1),
        status: prev?.status ?? null,
        conclusion: prev?.conclusion ?? null,
      });
    }
  }
  for (const sha of shas) {
    const listed = runsForSha(sha) ?? [];
    for (const r of listed) {
      const id = r.id ?? r.databaseId;
      if (!id) continue;
      const event = r.event ?? PULL_REQUEST_EVENT;
      const rPath = r.path ?? SUITE_PATH;
      const prs = (r.pull_requests ?? r.prs ?? []).map((p) => (typeof p === "number" ? p : p?.number)).filter(Number.isSafeInteger);
      if (event !== PULL_REQUEST_EVENT || rPath !== SUITE_PATH) continue;
      if (prs.length && !prs.includes(pr)) continue;
      const maxAttempt = r.run_attempt ?? r.attempt ?? 1;
      const status = String(r.status ?? "completed").toLowerCase();
      const conclusion = String(r.conclusion ?? "").toLowerCase();
      const existing = seenRuns.get(id);
      seenRuns.set(id, {
        id,
        head: sha,
        attempt: Math.max(maxAttempt, existing?.attempt ?? 1),
        status,
        conclusion,
      });
    }
  }

  const headRunIds = [...seenRuns.values()].filter((r) => r.head === head).map((r) => r.id);
  const latestRunIdOnHead = headRunIds.length ? Math.max(...headRunIds) : null;

  const failures = [];
  for (const run of seenRuns.values()) {
    const isCurrentHeadRun = run.head === head && run.id === latestRunIdOnHead;
    const maxCheckAttempt = isCurrentHeadRun ? run.attempt - 1 : run.attempt;
    if (!isCurrentHeadRun && run.attempt === 1 && run.status === "completed" && run.conclusion === "success") continue;
    for (let a = 1; a <= maxCheckAttempt; a++) {
      const jobs = attemptJobs(run.id, a) ?? [];
      for (const job of jobs) {
        if (SUITE_GATES.includes(job.name) || job.name === "changes") continue;
        const conc = String(job.conclusion ?? "").toLowerCase();
        if (!FAILED_TEST_JOB.has(conc)) continue;
        if (isInfraOnlyJob(job)) continue;
        failures.push({
          runId: run.id,
          attempt: a,
          head: run.head,
          jobName: job.name,
          attemptUrl: suiteAttemptUrl(codeRepo, run.id, a),
          runUrl: `https://github.com/${codeRepo}/actions/runs/${run.id}`,
        });
      }
    }
  }
  return failures;
}

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function textCitesFailure(text, failure) {
  const attemptPattern = new RegExp(`${escapeRegExp(failure.attemptUrl)}(?![0-9])`);
  const runAttempt1Pattern = new RegExp(`${escapeRegExp(failure.runUrl)}(?:/attempts/1(?![0-9])|/job/[0-9]+|(?![0-9/]))`);
  const hasUrl = attemptPattern.test(text) || (failure.attempt === 1 && runAttempt1Pattern.test(text));
  if (!hasUrl) return false;
  if (failure.jobName && !text.includes(failure.jobName)) return false;
  return true;
}

export function matchFlakeBugForAttempt(failure, flakeIssues = []) {
  for (const issue of flakeIssues) {
    const state = String(issue.state ?? "").toLowerCase();
    const reason = String(issue.state_reason ?? issue.stateReason ?? "").toLowerCase();
    const validState = state === "open" || (state === "closed" && reason === "completed");
    if (!validState) continue;
    const entries = [issue.body ?? "", ...((issue.comments ?? []).map((c) => (typeof c === "string" ? c : c?.body ?? "")))];
    if (entries.some((entry) => textCitesFailure(entry, failure))) return issue;
  }
  return null;
}

export function priorAttemptBlockers({
  failures = [],
  flakeIssues = [],
  requireClaim = false,
  ownedFlakes = new Set(),
}) {
  const blockers = [];
  for (const f of failures) {
    const bug = matchFlakeBugForAttempt(f, flakeIssues);
    if (!bug) {
      blockers.push(`prior failed ${SUITE_WORKFLOW} attempt ${f.attemptUrl} (job "${f.jobName}" at ${f.head.slice(0, 9)}) has no open or closed-as-completed flake Bug citing that failed run/attempt URL; file or append it with node .agents/scripts/rerun-ci.mjs`);
      continue;
    }
    if (requireClaim && String(bug.state ?? "").toLowerCase() === "open" && !ownedFlakes.has(bug.number)) {
      blockers.push(`prior failed ${SUITE_WORKFLOW} attempt ${f.attemptUrl} (job "${f.jobName}") cites open flake Bug #${bug.number}, which is not yet claimed by this run or owned by another active writer, PR, or coordinator`);
    }
  }
  return blockers;
}
