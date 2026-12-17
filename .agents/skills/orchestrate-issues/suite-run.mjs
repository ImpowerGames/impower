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
    return [id, { unread, event: r?.event ?? null, head: r?.head_sha ?? null, path: r?.path ?? null, createdAt: r?.created_at ?? null, prs: (r?.pull_requests ?? []).map((p) => p.number).filter(Number.isSafeInteger) }];
  }));
}

export function rollupChecks(rollup, runs = new Map()) {
  return (rollup ?? []).map((c) => {
    const run = c.workflowName === SUITE_WORKFLOW ? runs.get(runOf(c.detailsUrl)) : undefined;
    return { name: c.name ?? c.context, workflow: c.workflowName ?? null, state: c.conclusion || c.state || c.status, startedAt: c.startedAt ?? null, completedAt: c.completedAt ?? null, ...(c.workflowName === SUITE_WORKFLOW && { runUnread: run?.unread === true, event: run?.event ?? null, runHead: run?.head ?? null, runPath: run?.path ?? null, runCreatedAt: run?.createdAt ?? null, runPrs: run?.prs ?? [] }) };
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
