export const SUITE_WORKFLOW = "Test Suite";
export const SUITE_GATES = ["test-suite"];
export const PULL_REQUEST_EVENT = "pull_request";

export const runOf = (url) => Number(/\/actions\/runs\/(\d+)/.exec(url ?? "")?.[1]) || null;

export function suiteRunsOf(rollup, readRun) {
  const ids = [...new Set((rollup ?? []).filter((c) => c.workflowName === SUITE_WORKFLOW).map((c) => runOf(c.detailsUrl)).filter(Boolean))];
  return new Map(ids.map((id) => {
    const r = readRun(id);
    return [id, { event: r?.event ?? null, head: r?.head_sha ?? null, prs: (r?.pull_requests ?? []).map((p) => p.number).filter(Number.isSafeInteger) }];
  }));
}

export function rollupChecks(rollup, runs = new Map()) {
  return (rollup ?? []).map((c) => {
    const run = c.workflowName === SUITE_WORKFLOW ? runs.get(runOf(c.detailsUrl)) : undefined;
    return { name: c.name ?? c.context, workflow: c.workflowName ?? null, state: c.conclusion || c.state || c.status, startedAt: c.startedAt ?? null, completedAt: c.completedAt ?? null, ...(c.workflowName === SUITE_WORKFLOW && { event: run?.event ?? null, runHead: run?.head ?? null, runPrs: run?.prs ?? [] }) };
  });
}

export const ownSuiteRun = (c, { pr, head }) => c.workflow === SUITE_WORKFLOW && c.event === PULL_REQUEST_EVENT && c.runHead === head && (c.runPrs ?? []).includes(pr);

export const countedCheck = (c, where) => (c.workflow === SUITE_WORKFLOW ? ownSuiteRun(c, where) : !SUITE_GATES.includes(c.name));

export const countedChecks = (checks, where) => checks.filter((c) => countedCheck(c, where));

export function foreignReason(c, { pr, head }) {
  if (c.workflow !== SUITE_WORKFLOW) return `a ${c.name} check from ${c.workflow ? `the ${c.workflow} workflow` : "a status outside GitHub Actions"}`;
  if (c.event !== PULL_REQUEST_EVENT) return `a ${c.event ?? "run whose event could not be read"}${c.event ? " run" : ""}`;
  if (c.runHead !== head) return `a run of ${c.runHead ?? "an unread commit"}`;
  return `a run of pull request${c.runPrs?.length === 1 ? "" : "s"} ${c.runPrs?.length ? c.runPrs.map((n) => `#${n}`).join(", ") : "none"}, not #${pr}`;
}

const PASSED = new Set(["SUCCESS", "NEUTRAL"]);
const PENDING = new Set(["", "PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED", "WAITING", "REQUESTED"]);

export function suiteGate(checks, where) {
  const when = (c) => Date.parse(c.startedAt ?? c.completedAt ?? "") || 0;
  const own = checks.filter((c) => SUITE_GATES.includes(c.name) && ownSuiteRun(c, where));
  if (!own.length) return { result: "missing", state: null };
  const latest = own.reduce((a, b) => (when(b) >= when(a) ? b : a));
  const s = String(latest.state ?? "").toUpperCase();
  return { result: PASSED.has(s) ? "passed" : s === "SKIPPED" ? "skipped" : PENDING.has(s) ? "pending" : "failed", state: latest.state ?? null };
}
