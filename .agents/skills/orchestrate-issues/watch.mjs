export const QUIET_ACTIONS = Object.freeze(["observe", "wait-dependency", "wait-capacity", "wait-handoff", "done", "container"]);
export const QUIET_CHECK_IN = Object.freeze(["scheduled", "none"]);
export const WATCH_DEFAULTS = Object.freeze({ intervalMinutes: 30, maxHours: 4 });

const requestKey = (issue, now) => {
  const due = issue.fallback?.at ? Date.parse(issue.fallback.at) <= now.getTime() : false;
  return `${issue.number}:${issue.group}${due ? ":due" : ""}`;
};

export function watchFingerprint(plan, requests = [], now = new Date()) {
  return JSON.stringify({
    tickets: (plan.tickets ?? []).map((t) => [t.number, t.action, t.reason ?? ""]).sort((a, b) => a[0] - b[0]),
    read: (plan.sweep?.read ?? []).map((r) => r.ticket).sort((a, b) => a - b),
    filed: (plan.filed ?? []).map((f) => [f.number, f.action]),
    main: plan.main ? [plan.main.action, plan.main.head ?? null, plan.main.run ?? null, plan.main.failedJobs ?? null, (plan.main.fix ?? []).map((f) => f.pr).sort((a, b) => a - b)] : null,
    requests: requests.map((issue) => requestKey(issue, now)).sort(),
  });
}

export function watchVerdict({ plan, requests = [], baseline, now = new Date() }) {
  const reasons = [];
  const fingerprint = watchFingerprint(plan, requests, now);
  if (baseline === undefined) {
    for (const t of plan.tickets ?? []) if (!QUIET_ACTIONS.includes(t.action)) reasons.push(`#${t.number} plans ${t.action}: ${t.reason ?? "no reason given"}`);
    for (const f of plan.filed ?? []) reasons.push(`filed #${f.number} plans ${f.action}`);
  } else if (fingerprint !== baseline) reasons.push(...changes(baseline, fingerprint));
  for (const d of plan.sweep?.deadLaunches ?? []) reasons.push(`a reviewer launch died before its journal: ${JSON.stringify(d)}`);
  if (plan.main && (baseline === undefined || JSON.stringify(JSON.parse(baseline).main) !== JSON.stringify(JSON.parse(fingerprint).main))) reasons.push(`main: ${plan.main.action}`);
  if (plan.complete) reasons.push("the plan reports the parent complete");
  if (plan.checkIn && !QUIET_CHECK_IN.includes(plan.checkIn.state)) reasons.push(`check-in: ${plan.checkIn.state}`);
  for (const issue of requests) if (issue.fallback?.at && Date.parse(issue.fallback.at) <= now.getTime() && issue.group === "decisions") reasons.push(`maintainer request #${issue.number}'s fallback time has passed`);
  return { escalate: reasons.length > 0, reasons, fingerprint };
}

function changes(before, after) {
  const a = JSON.parse(before), b = JSON.parse(after), out = [];
  const was = new Map(a.tickets.map(([n, action]) => [n, action]));
  for (const [n, action, reason] of b.tickets) if (was.get(n) !== action) out.push(`#${n} now plans ${action}${was.has(n) ? ` (was ${was.get(n)})` : ""}: ${reason}`);
  for (const [n] of a.tickets) if (!b.tickets.some(([m]) => m === n)) out.push(`#${n} left the plan`);
  for (const key of ["read", "filed", "main", "requests"]) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) out.push(`${key} changed: ${JSON.stringify(b[key])}`);
  return out.length ? out : ["a ticket's reason changed since the coordinator last acted"];
}

export async function runWatch({ observe, recordQuiet, sleep, beat = () => {}, now = () => new Date(), intervalMinutes = WATCH_DEFAULTS.intervalMinutes, maxHours = WATCH_DEFAULTS.maxHours }) {
  if (!(intervalMinutes > 0) || !(maxHours > 0)) throw new Error("--interval-minutes and --max-hours must be positive");
  const started = now().getTime();
  beat(0);
  let first;
  try { first = observe(); } catch (error) { return { escalate: true, reasons: [`the first check failed: ${error.message}`], checks: 1 }; }
  const baseline = watchFingerprint(first.plan, first.requests, now());
  let checks = 0;
  for (;;) {
    const at = now();
    let seen;
    try { seen = checks === 0 ? first : observe(); } catch (error) { return { escalate: true, reasons: [`a check failed: ${error.message}`], checks: checks + 1 }; }
    checks += 1;
    beat(checks);
    const verdict = watchVerdict({ plan: seen.plan, requests: seen.requests, baseline, now: at });
    if (verdict.escalate) return { escalate: true, reasons: verdict.reasons, checks };
    recordQuiet(`no change (watch check ${checks})`);
    if (at.getTime() - started + intervalMinutes * 60000 > maxHours * 3600000) return { escalate: true, reasons: [`no change for ${maxHours} hours; the coordinator confirms the watch is still wanted and starts it again`], checks, heartbeat: true };
    await sleep(intervalMinutes * 60000);
  }
}
