import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as run from "../../../../.agents/skills/orchestrate-issues/issue-run.mjs";
import * as integration from "../../../../.agents/skills/orchestrate-issues/integration.mjs";
import * as checkpoints from "../../../../.agents/skills/orchestrate-issues/review-checkpoint.mjs";
import { watchFingerprint, watchVerdict } from "../../../../.agents/skills/orchestrate-issues/watch.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HEARTBEAT_FILE, LOCK_FILE, acquireWatchLock, stdoutTarget, watchLiveness, writeHeartbeat } from "../../../../.agents/skills/orchestrate-issues/watch-liveness.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "watch-liveness-")));
const LIVE = { pid: 4242, start: "live-start" }, DEAD = { pid: 4343, start: "dead-start" }, REUSED = { pid: 4242, start: "earlier-start" };
const table = new Map([[LIVE.pid, LIVE]]);
const identify = (pid) => table.get(pid) ?? null;
const pipe = { kind: "pipe", dev: 1, ino: 2 };

function recordIn(name, checkIn) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const file = path.join(dir, "run.json");
  fs.writeFileSync(file, JSON.stringify({ version: run.RECORD_VERSION, revision: 1, coordinator: { session: "coord-1", harness: "claude" }, checkIn, tickets: {} }));
  return { dir, file };
}
const watchCheckIn = { interval: 30, job: null, none: "watch", state: "none" };
const beatAt = (dir, fields) => writeHeartbeat(dir, { pid: LIVE.pid, identity: LIVE, startedAt: new Date(Date.now() - 60000).toISOString(), stdout: pipe, intervalMinutes: 30, checkedAt: new Date().toISOString(), ...fields });
const refusal = /no live watch is observed: (.+)\. Start it with node \.agents\/skills\/orchestrate-issues\/issue-run\.mjs watch --record/;
const common = (file) => ["--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7"];
const past = () => { throw new Error("past the gate"); };

const gated = [
  ["claim", (file) => run.main(["claim", ...common(file), "--plan", path.join(tmp, "absent-plan.json")], { liveness: { identify } }), /coordinator pointer for issue/],
  ["launch", (file) => run.main(["launch", ...common(file)], { liveness: { identify } }), /coordinator pointer for issue/],
  ["start-check", (file) => run.main(["start-check", ...common(file)], { liveness: { identify } }), /reading .replace./],
  ["open", (file) => run.main(["open", ...common(file)], { liveness: { identify } }), /--executable must be the absolute Claude CLI path/],
  ["resume", (file) => run.main(["resume", ...common(file)], { liveness: { identify } }), /--executable and --prompt must be absolute paths/],
  ["release", (file) => run.main(["release", ...common(file)], { liveness: { identify } }), /coordinator pointer for issue/],
  ["result", (file) => run.main(["result", ...common(file), "--report", path.join(tmp, "absent-report.json")], { liveness: { identify } }), /coordinator pointer for issue/],
  ["merge", (file) => integration.main(["merge", ...common(file), "--pr", "70"], { liveness: { identify }, clientFor: past }), /^past the gate$/],
  ["decide", (file) => checkpoints.main(["decide", ...common(file), "--pr", "70"], { liveness: { identify }, clientFor: past }), /^past the gate$/],
];

for (const [command, invoke, downstream] of gated) {
  const missing = recordIn(`${command}-missing`, watchCheckIn);
  assert.throws(() => invoke(missing.file), (e) => refusal.test(e.message) && /no watch heartbeat/.test(e.message), `${command} refuses with no heartbeat`);

  const stale = recordIn(`${command}-stale`, watchCheckIn);
  beatAt(stale.dir, { checkedAt: new Date(Date.now() - 41 * 60000).toISOString() });
  assert.throws(() => invoke(stale.file), (e) => refusal.test(e.message) && /more than 40 minutes ago/.test(e.message), `${command} refuses a stale heartbeat`);

  const dead = recordIn(`${command}-dead`, watchCheckIn);
  beatAt(dead.dir, { pid: DEAD.pid, identity: DEAD });
  assert.throws(() => invoke(dead.file), (e) => refusal.test(e.message) && /pid 4343, which is no longer running/.test(e.message), `${command} refuses a dead watch`);

  const reused = recordIn(`${command}-reused`, watchCheckIn);
  beatAt(reused.dir, { identity: REUSED });
  assert.throws(() => invoke(reused.file), (e) => refusal.test(e.message) && /pid 4242, which is no longer running/.test(e.message), `${command} refuses a heartbeat whose pid another process now holds`);

  const unread = recordIn(`${command}-unread`, watchCheckIn);
  beatAt(unread.dir, { stdout: null });
  assert.throws(() => invoke(unread.file), (e) => refusal.test(e.message) && /writes its output nowhere/.test(e.message), `${command} refuses a watch whose output goes nowhere`);

  const live = recordIn(`${command}-live`, watchCheckIn);
  beatAt(live.dir);
  assert.throws(() => invoke(live.file), (e) => downstream.test(e.message), `${command} passes the gate with a live watch and reaches its own checks`);

  const scheduled = recordIn(`${command}-scheduled`, { interval: 30, job: "job-1", none: null, state: "scheduled" });
  assert.throws(() => invoke(scheduled.file), (e) => downstream.test(e.message), `${command} is not gated on a scheduled check-in`);
}

const waitDies = recordIn("merge-wait-dies", watchCheckIn);
beatAt(waitDies.dir);
const dyingClient = { pull: () => { table.delete(LIVE.pid); return { head: "a".repeat(40), checks: [] }; } };
try {
  assert.throws(() => integration.main(["merge", ...common(waitDies.file), "--pr", "70", "--wait", "0"], { liveness: { identify }, clientFor: () => dyingClient, gitFor: () => ({}), snapshotFor: () => () => ({}), scopeFor: () => () => ({}) }), (e) => refusal.test(e.message) && /no longer running/.test(e.message), "merge --wait checks the watch again after waiting for checks");
} finally { table.set(LIVE.pid, LIVE); }

const startArgs = (r) => ["watch", "--record", r.file, "--coordinator", "coord-1", "--work-dir", r.dir];
const quiet = { tickets: [{ number: 1, action: "done", reason: "merged" }], sweep: { read: [], deadLaunches: [] }, filed: [], checkIn: { state: "none" } };

const detached = recordIn("start-detached", watchCheckIn);
assert.throws(() => run.main(startArgs(detached), { liveness: { stdout: null, identity: LIVE, identify } }), /neither a file nor a pipe/);
assert.equal(fs.existsSync(path.join(detached.dir, LOCK_FILE)), false, "a refused start takes no lock");
assert.equal(fs.existsSync(path.join(detached.dir, HEARTBEAT_FILE)), false, "a refused start writes no heartbeat");

const duplicate = recordIn("start-duplicate", watchCheckIn);
fs.writeFileSync(path.join(duplicate.dir, LOCK_FILE), JSON.stringify({ identity: LIVE, token: "t-live" }));
assert.throws(() => run.main(startArgs(duplicate), { liveness: { stdout: pipe, identity: { pid: 5555, start: "s" }, identify } }), /a watch is already running .* \(pid 4242\)/);

const cli = recordIn("start-cli", watchCheckIn);
const seen = [];
let clock = Date.parse("2026-12-02T00:00:00Z");
const result = await run.main([...startArgs(cli), "--interval-minutes", "30", "--max-hours", "1"], { liveness: {
  stdout: pipe, identity: LIVE, identify, now: () => new Date(clock),
  observe: () => { seen.push(JSON.parse(fs.readFileSync(path.join(cli.dir, HEARTBEAT_FILE), "utf8"))); assert.equal(JSON.parse(fs.readFileSync(path.join(cli.dir, LOCK_FILE), "utf8")).identity.start, LIVE.start, "the running watch holds the lock"); return { plan: quiet, requests: [] }; },
  recordQuiet: () => {}, sleep: async (ms) => { clock += ms; },
} });
assert.equal(result.escalate, true);
assert.ok(seen.length >= 2, "the CLI watch observes after writing its heartbeat");
assert.deepEqual(Object.keys(seen[0]).sort(), ["checkedAt", "identity", "intervalMinutes", "pid", "startedAt", "stdout"]);
assert.deepEqual([seen[0].identity, seen[0].stdout, seen[0].intervalMinutes], [LIVE, pipe, 30], "the CLI heartbeat records the watch's identity, output and interval");
assert.ok(Date.parse(seen.at(-1).checkedAt) > Date.parse(seen[0].checkedAt), "the CLI heartbeat is refreshed on later checks");
assert.equal(fs.existsSync(path.join(cli.dir, LOCK_FILE)), false, "the CLI watch releases its lock when it ends");
assert.equal(watchLiveness(cli.dir, { identify, now: clock }).live, true);

const lockDir = path.join(tmp, "lock");
fs.mkdirSync(lockDir);
fs.writeFileSync(path.join(lockDir, LOCK_FILE), JSON.stringify({ identity: DEAD, token: "t-dead" }));
const taken = acquireWatchLock(lockDir, { identity: LIVE, identify });
assert.equal(JSON.parse(fs.readFileSync(path.join(lockDir, LOCK_FILE), "utf8")).identity.start, LIVE.start, "a lock left by a dead process is taken over");
assert.throws(() => acquireWatchLock(lockDir, { identity: { pid: 6666, start: "x" }, identify }), /already running/);
taken.release();
assert.equal(fs.existsSync(path.join(lockDir, LOCK_FILE)), false, "release frees the lock");

fs.writeFileSync(path.join(lockDir, LOCK_FILE), JSON.stringify({ identity: REUSED, token: "t-reused" }));
acquireWatchLock(lockDir, { identity: LIVE, identify }).release();
assert.equal(fs.existsSync(path.join(lockDir, LOCK_FILE)), false, "a lock whose pid another process now holds is taken over");

fs.writeFileSync(path.join(lockDir, LOCK_FILE), JSON.stringify({ identity: DEAD, token: "t-dead" }));
const B = { pid: 8888, start: "b-start" };
table.set(B.pid, B);
const afterRead = () => { const b = acquireWatchLock(lockDir, { identity: B, identify }); assert.equal(JSON.parse(fs.readFileSync(path.join(lockDir, LOCK_FILE), "utf8")).identity.start, B.start); afterRead.held = b; };
assert.throws(() => acquireWatchLock(lockDir, { identity: LIVE, identify, afterRead }), /a watch is already running .* \(pid 8888\)/, "a start whose dead holder was replaced while it paused refuses the new live holder");
assert.equal(JSON.parse(fs.readFileSync(path.join(lockDir, LOCK_FILE), "utf8")).identity.start, B.start, "the paused start restores the lock it set aside");
assert.deepEqual(fs.readdirSync(lockDir).filter((n) => n.includes("stale")), [], "no set-aside lock is left behind");
afterRead.held.release();
table.delete(B.pid);

const sameRed = { ...quiet, main: { action: "hold-merges", head: "a".repeat(40), run: 1, failedJobs: ["typecheck"] } };
const baseline = watchFingerprint(sameRed, []);
assert.equal(watchVerdict({ plan: sameRed, baseline }).escalate, false, "a red main already present at the first check does not end a restarted watch");
assert.equal(watchVerdict({ plan: { ...sameRed, main: { ...sameRed.main, head: "b".repeat(40), run: 2, failedJobs: ["tests"] } }, baseline }).escalate, true, "a later failing run under the same action wakes the coordinator");
assert.equal(watchVerdict({ plan: sameRed, baseline: watchFingerprint(quiet, []) }).escalate, true, "main turning red wakes the coordinator");

const issueRun = fileURLToPath(new URL("../../../../.agents/skills/orchestrate-issues/issue-run.mjs", import.meta.url));
const discarded = recordIn("start-discarded", watchCheckIn);
const child = spawnSync(process.execPath, [issueRun, ...startArgs(discarded)], { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: 60000 });
assert.equal(child.status, 1, `a watch started with its output discarded exits 1: ${child.stderr}`);
assert.match(child.stderr, /neither a file nor a pipe/, "the real stdout probe refuses a discarded output");
assert.equal(fs.existsSync(path.join(discarded.dir, LOCK_FILE)), false, "the refused real start takes no lock");
const fake = (kind) => () => ({ mode: { file: fs.constants.S_IFREG, fifo: fs.constants.S_IFIFO, tty: fs.constants.S_IFCHR }[kind] | 0o644, isFile: () => false, isFIFO: () => false, dev: 3, ino: 9 });
assert.equal(stdoutTarget({ fstat: fake("file"), readlink: () => "/tmp/watch.log" }).path, "/tmp/watch.log");
assert.equal(stdoutTarget({ fstat: fake("fifo"), readlink: () => { throw new Error("no proc"); } }).kind, "pipe");
assert.equal(stdoutTarget({ fstat: fake("tty"), readlink: () => "/dev/pts/0" }), null, "a terminal or console is not a reader");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("watch-liveness tests passed");
