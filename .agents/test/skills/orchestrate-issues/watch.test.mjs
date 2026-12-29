import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { runWatch, watchFingerprint, watchVerdict } from "../../../skills/orchestrate-issues/watch.mjs";

const now = new Date("2026-11-29T01:00:00Z");
const quiet = { tickets: [{ number: 1, action: "done", reason: "merged" }, { number: 2, action: "observe", reason: "process 5 is running" }, { number: 3, action: "wait-dependency", reason: "waiting for #2 (open)" }], sweep: { read: [], notRead: [] }, filed: [], checkIn: { state: "scheduled" } };
const withAction = (n, action, reason = "r") => ({ ...quiet, tickets: quiet.tickets.map((t) => (t.number === n ? { ...t, action, reason } : t)) });

{
  const baseline = watchFingerprint(quiet, [], now);
  assert.deepEqual(watchVerdict({ plan: quiet, baseline, now }).escalate, false, "nothing changed and nothing waits");
  const ended = watchVerdict({ plan: withAction(2, "collect-report", "the writer ended its turn"), baseline, now });
  assert.equal(ended.escalate, true);
  assert.match(ended.reasons[0], /#2 now plans collect-report \(was observe\): the writer ended its turn/);
  assert.equal(watchVerdict({ plan: { ...quiet, main: { action: "hold-merges" } }, baseline, now }).escalate, true, "a red main always wakes the coordinator");
  assert.equal(watchVerdict({ plan: { ...quiet, sweep: { ...quiet.sweep, deadLaunches: [{ pr: 9 }] } }, baseline, now }).escalate, false, "a reviewer launch in the plan never wakes the coordinator");
  assert.equal(watchVerdict({ plan: { ...quiet, checkIn: { state: "expired" } }, baseline, now }).escalate, true);
  console.log("ok: a quiet plan stays quiet, whatever reviewer launches it carries; a changed action, a red main and a lapsed check-in escalate");
}

{
  const parked = withAction(3, "answer-request", "relayed to the maintainer as #900");
  const waiting = [{ number: 900, group: "decisions", fallback: { option: "B", at: "2026-11-29T03:00:00Z" } }];
  const baseline = watchFingerprint(parked, waiting, now);
  assert.equal(watchVerdict({ plan: parked, requests: waiting, baseline, now }).escalate, false, "a wait the coordinator already saw does not wake it again");
  const due = new Date("2026-11-29T03:01:00Z");
  const fell = watchVerdict({ plan: parked, requests: waiting, baseline: watchFingerprint(parked, waiting, due), now: due });
  assert.match(fell.reasons.join("\n"), /#900's fallback time has passed/, "a due fallback wakes the coordinator even when nothing else changed");
  const answered = watchVerdict({ plan: parked, requests: [], baseline, now });
  assert.match(answered.reasons.join("\n"), /requests changed/, "a request leaving the open list wakes the coordinator");
  assert.equal(watchVerdict({ plan: parked, now }).escalate, true, "without a baseline, any pending action escalates");
  console.log("ok: waits on the maintainer stay quiet until the request changes or its fallback falls due");
}

{
  let t = now.getTime();
  const clock = () => new Date(t);
  const quietCalls = [];
  const plans = [quiet, quiet, withAction(2, "release", "the writer ended")];
  let i = 0;
  const result = await runWatch({ observe: () => ({ plan: plans[Math.min(i++, plans.length - 1)], requests: [] }), recordQuiet: (o) => quietCalls.push(o), sleep: async (ms) => { t += ms; }, now: clock, intervalMinutes: 30, maxHours: 4 });
  assert.equal(result.escalate, true);
  assert.equal(result.checks, 3);
  assert.deepEqual(quietCalls, ["no change (watch check 1)", "no change (watch check 2)"], "each quiet check is recorded");
  assert.match(result.reasons[0], /#2 now plans release/);
  console.log("ok: the watch records quiet checks and exits on the first change");
}

{
  let t = now.getTime();
  const quietCalls = [];
  const result = await runWatch({ observe: () => ({ plan: quiet, requests: [] }), recordQuiet: (o) => quietCalls.push(o), sleep: async (ms) => { t += ms; }, now: () => new Date(t), intervalMinutes: 30, maxHours: 2 });
  assert.equal(result.heartbeat, true, "a watch with nothing to report still exits at its bound, so a dead watcher is noticed");
  assert.equal(quietCalls.length, 5, "checks at 0, 30, 60, 90 and 120 minutes");
  let calls = 0;
  const failed = await runWatch({ observe: () => { calls += 1; if (calls > 1) throw new Error("gh: 403"); return { plan: quiet, requests: [] }; }, recordQuiet: () => {}, sleep: async () => {}, now: () => new Date(t), intervalMinutes: 30, maxHours: 4 });
  assert.match(failed.reasons[0], /a check failed: gh: 403/, "a failed check wakes the coordinator instead of passing silently");
  await assert.rejects(runWatch({ observe: () => ({ plan: quiet }), recordQuiet: () => {}, sleep: async () => {}, intervalMinutes: 0 }), /must be positive/);
  console.log("ok: the watch exits at its bound and on any failed check");
}
