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
import { HEARTBEAT_FILE, acquireWatchLock, stdoutTarget, watchLiveness, writeHeartbeat } from "../../../../.agents/skills/orchestrate-issues/watch-liveness.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "watch-liveness-")));
const LIVE = { pid: 4242, start: "live-start" }, DEAD = { pid: 4343, start: "dead-start" }, REUSED = { pid: 4242, start: "earlier-start" };
const table = new Map([[LIVE.pid, LIVE]]);
const identify = (pid) => table.get(pid) ?? null;
const pipe = { kind: "pipe", dev: 1, ino: 2 };
const locks = (dir) => fs.readdirSync(dir).filter((n) => /^watch\.lock\.\d+$/.test(n)).sort();
const lockOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, locks(dir).at(-1)), "utf8"));

function recordIn(name, checkIn) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const file = path.join(dir, "run.json");
  fs.writeFileSync(file, JSON.stringify({ version: run.RECORD_VERSION, revision: 1, coordinator: { session: "coord-1", harness: "claude" }, checkIn, tickets: {} }));
  return { dir, file };
}
const watchCheckIn = { interval: 30, job: null, none: "watch", state: "none" };
const beatAt = (dir, fields) => writeHeartbeat(dir, { pid: LIVE.pid, identity: LIVE, record: path.join(dir, "run.json"), startedAt: new Date(Date.now() - 60000).toISOString(), stdout: pipe, intervalMinutes: 30, checkedAt: new Date().toISOString(), ...fields });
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

  const foreign = recordIn(`${command}-foreign`, watchCheckIn);
  beatAt(foreign.dir, { record: path.join(tmp, "other-run", "run.json") });
  assert.throws(() => invoke(foreign.file), (e) => refusal.test(e.message) && /belongs to the watch of/.test(e.message), `${command} refuses a heartbeat written by another run's watch`);

  const unread = recordIn(`${command}-unread`, watchCheckIn);
  beatAt(unread.dir, { stdout: null });
  assert.throws(() => invoke(unread.file), (e) => refusal.test(e.message) && /writes its output nowhere/.test(e.message), `${command} refuses a watch whose output goes nowhere`);

  const live = recordIn(`${command}-live`, watchCheckIn);
  beatAt(live.dir);
  assert.throws(() => invoke(live.file), (e) => downstream.test(e.message), `${command} passes the gate with a live watch and reaches its own checks`);

  const carried = recordIn(`${command}-carried`, { interval: 30, job: null, none: "watch", state: "recreate on this coordinator's runner" });
  assert.throws(() => invoke(carried.file), (e) => refusal.test(e.message) && /no watch heartbeat/.test(e.message), `${command} stays gated while a taken-over watch run recreates its check-in`);

  const scheduled = recordIn(`${command}-scheduled`, { interval: 30, job: "job-1", none: null, state: "scheduled" });
  assert.throws(() => invoke(scheduled.file), (e) => downstream.test(e.message), `${command} is not gated on a scheduled check-in`);
}

const waitDies = recordIn("merge-wait-dies", watchCheckIn);
beatAt(waitDies.dir);
const dyingClient = { pull: () => { table.delete(LIVE.pid); return { head: "a".repeat(40), checks: [] }; } };
try {
  assert.throws(() => integration.main(["merge", ...common(waitDies.file), "--pr", "70", "--wait", "0"], { liveness: { identify }, clientFor: () => dyingClient, gitFor: () => ({}), snapshotFor: () => () => ({}), scopeFor: () => () => ({}) }), (e) => refusal.test(e.message) && /no longer running/.test(e.message), "merge --wait checks the watch again after waiting for checks");
} finally { table.set(LIVE.pid, LIVE); }

const finalCheck = recordIn("merge-final-check", watchCheckIn);
beatAt(finalCheck.dir);
let mergeOptions = null;
const admitted = integration.main(["merge", ...common(finalCheck.file), "--pr", "70"], { liveness: { identify }, clientFor: () => ({}), gitFor: () => ({}), snapshotFor: () => () => ({}), scopeFor: () => () => ({}), merge: (file, options) => { mergeOptions = options; return { admitted: false, merged: false, gate: { blockers: [] } }; } });
assert.equal(admitted.merged, false);
assert.equal(typeof mergeOptions.checkWatch, "function", "the merge command hands the final gate a watch check");
mergeOptions.checkWatch();
table.delete(LIVE.pid);
try { assert.throws(() => mergeOptions.checkWatch(), (e) => refusal.test(e.message) && /no longer running/.test(e.message), "the final gate's watch check refuses once the watch has died"); }
finally { table.set(LIVE.pid, LIVE); }

const startArgs = (r) => ["watch", "--record", r.file, "--coordinator", "coord-1", "--work-dir", r.dir];
const quiet = { tickets: [{ number: 1, action: "done", reason: "merged" }], sweep: { read: [], deadLaunches: [] }, filed: [], checkIn: { state: "none" } };

const detached = recordIn("start-detached", watchCheckIn);
assert.throws(() => run.main(startArgs(detached), { liveness: { stdout: null, identity: LIVE, identify } }), /neither a file nor a pipe/);
assert.deepEqual(locks(detached.dir), [], "a refused start takes no lock");
assert.equal(fs.existsSync(path.join(detached.dir, HEARTBEAT_FILE)), false, "a refused start writes no heartbeat");

const duplicate = recordIn("start-duplicate", watchCheckIn);
fs.writeFileSync(path.join(duplicate.dir, "watch.lock.1"), JSON.stringify({ identity: LIVE, token: "t-live" }));
assert.throws(() => run.main(startArgs(duplicate), { liveness: { stdout: pipe, identity: { pid: 5555, start: "s" }, identify } }), /a watch is already running .* \(pid 4242\)/);

const cli = recordIn("start-cli", watchCheckIn);
const seen = [];
let clock = Date.parse("2026-12-02T00:00:00Z");
const result = await run.main([...startArgs(cli), "--interval-minutes", "30", "--max-hours", "1"], { liveness: {
  stdout: pipe, identity: LIVE, identify, now: () => new Date(clock),
  observe: () => { seen.push(JSON.parse(fs.readFileSync(path.join(cli.dir, HEARTBEAT_FILE), "utf8"))); assert.equal(lockOf(cli.dir).identity.start, LIVE.start, "the running watch holds the lock"); return { plan: quiet, requests: [] }; },
  recordQuiet: () => {}, sleep: async (ms) => { clock += ms; },
} });
assert.equal(result.escalate, true);
assert.ok(seen.length >= 2, "the CLI watch observes after writing its heartbeat");
assert.deepEqual(Object.keys(seen[0]).sort(), ["checkedAt", "identity", "intervalMinutes", "pid", "record", "startedAt", "stdout"]);
assert.equal(seen[0].record, path.resolve(cli.file), "the CLI heartbeat names the record its watch observes");
assert.deepEqual([seen[0].identity, seen[0].stdout, seen[0].intervalMinutes], [LIVE, pipe, 30], "the CLI heartbeat records the watch's identity, output and interval");
assert.ok(Date.parse(seen.at(-1).checkedAt) > Date.parse(seen[0].checkedAt), "the CLI heartbeat is refreshed on later checks");
assert.deepEqual(locks(cli.dir), [], "the CLI watch releases its lock when it ends");
assert.equal(watchLiveness(cli.file, { identify, now: clock }).live, true);

const dotted = recordIn("start-dotted", watchCheckIn);
fs.writeFileSync(path.join(dotted.dir, "watch.lock.1"), JSON.stringify({ identity: LIVE, token: "t-live" }));
assert.throws(() => run.main(["watch", "--record", path.join(dotted.dir, ".", "run.json"), "--coordinator", "coord-1", "--work-dir", dotted.dir], { liveness: { stdout: pipe, identity: { pid: 5555, start: "s" }, identify } }), /a watch is already running/, "a record path with a dot segment is the same folder as the work directory");
const spelled = recordIn("gate-spelled", watchCheckIn);
beatAt(spelled.dir);
assert.equal(watchLiveness(path.join(spelled.dir, ".", "run.json"), { identify }).live, true, "an equivalent record path finds its watch");
if (process.platform === "win32") assert.equal(watchLiveness(path.join(spelled.dir, "RUN.JSON"), { identify }).live, true, "another casing of the record path finds its watch on Windows");

const elsewhere = recordIn("start-elsewhere", watchCheckIn), otherDir = recordIn("start-other-dir", watchCheckIn);
assert.throws(() => run.main(["watch", "--record", elsewhere.file, "--coordinator", "coord-1", "--work-dir", otherDir.dir], { liveness: { stdout: pipe, identity: LIVE, identify } }), /--work-dir must be the record.s folder/);
assert.deepEqual([locks(otherDir.dir), fs.existsSync(path.join(otherDir.dir, HEARTBEAT_FILE))], [[], false], "a watch pointed at another run's folder writes nothing there");

const lockDir = path.join(tmp, "lock");
fs.mkdirSync(lockDir);
fs.writeFileSync(path.join(lockDir, "watch.lock.1"), JSON.stringify({ identity: DEAD, token: "t-dead" }));
const taken = acquireWatchLock(lockDir, { identity: LIVE, identify });
assert.deepEqual([locks(lockDir), lockOf(lockDir).identity.start], [["watch.lock.2"], LIVE.start], "a dead holder's generation is superseded and cleared");
assert.throws(() => acquireWatchLock(lockDir, { identity: { pid: 6666, start: "x" }, identify }), /already running/);
taken.release();
assert.deepEqual(locks(lockDir), [], "release frees the lock");

fs.writeFileSync(path.join(lockDir, "watch.lock.3"), JSON.stringify({ identity: REUSED, token: "t-reused" }));
acquireWatchLock(lockDir, { identity: LIVE, identify }).release();
assert.deepEqual(locks(lockDir), [], "a lock whose pid another process now holds is superseded");

fs.writeFileSync(path.join(lockDir, "watch.lock.1"), JSON.stringify({ identity: DEAD, token: "t-dead" }));
const B = { pid: 8888, start: "b-start" }, C = { pid: 9999, start: "c-start" };
table.set(B.pid, B); table.set(C.pid, C);
const held = [];
const pausedA = () => { pausedA.calls = (pausedA.calls ?? 0) + 1; if (pausedA.calls === 1) { held.push(acquireWatchLock(lockDir, { identity: B, identify })); assert.throws(() => acquireWatchLock(lockDir, { identity: C, identify }), /pid 8888/, "a third start sees B's live lock"); } };
assert.throws(() => acquireWatchLock(lockDir, { identity: LIVE, identify, afterRead: pausedA }), /a watch is already running .* \(pid 8888\)/, "a start whose dead holder was superseded while it paused refuses the new live holder");
assert.deepEqual([locks(lockDir), lockOf(lockDir).identity.start], [["watch.lock.2"], B.start], "only B holds the lock after the interleaving");
held.forEach((h) => h.release());
held.length = 0;

fs.writeFileSync(path.join(lockDir, "watch.lock.1"), JSON.stringify({ identity: DEAD, token: "t-dead" }));
const resetA = () => { resetA.calls = (resetA.calls ?? 0) + 1; if (resetA.calls === 1) { acquireWatchLock(lockDir, { identity: B, identify }).release(); assert.deepEqual(locks(lockDir), [], "B cleared the dead generation and released its own"); held.push(acquireWatchLock(lockDir, { identity: C, identify })); assert.deepEqual(locks(lockDir), ["watch.lock.1"], "C restarted the numbering at 1"); } };
assert.throws(() => acquireWatchLock(lockDir, { identity: LIVE, identify, afterRead: resetA }), /a watch is already running .* \(pid 9999\)/, "a start whose number was reused while it paused backs out on the live holder");
assert.deepEqual([locks(lockDir), lockOf(lockDir).identity.start], [["watch.lock.1"], C.start], "C keeps its lock and the backed-out start leaves nothing");
held.forEach((h) => h.release());
table.delete(B.pid); table.delete(C.pid);

fs.writeFileSync(path.join(lockDir, ".watch-lock-interrupted.tmp"), "");
acquireWatchLock(lockDir, { identity: LIVE, identify }).release();
assert.deepEqual(locks(lockDir), [], "a start interrupted before publishing its lock leaves nothing that blocks the next start");
const sameRed = { ...quiet, main: { action: "hold-merges", head: "a".repeat(40), run: 1, failedJobs: ["typecheck"] } };
const baseline = watchFingerprint(sameRed, []);
assert.equal(watchVerdict({ plan: sameRed, baseline }).escalate, false, "a red main already present at the first check does not end a restarted watch");
assert.equal(watchVerdict({ plan: { ...sameRed, main: { ...sameRed.main, head: "b".repeat(40), run: 2, failedJobs: ["tests"] } }, baseline }).escalate, true, "a later failing run under the same action wakes the coordinator");
assert.equal(watchVerdict({ plan: sameRed, baseline: watchFingerprint(quiet, []) }).escalate, true, "main turning red wakes the coordinator");
assert.equal(watchVerdict({ plan: { ...sameRed, main: { ...sameRed.main, fix: [{ ticket: 9, pr: 90, head: "c".repeat(40) }] } }, baseline }).escalate, true, "a repair becoming eligible on the same red main wakes the coordinator");

const issueRun = fileURLToPath(new URL("../../../../.agents/skills/orchestrate-issues/issue-run.mjs", import.meta.url));
const discarded = recordIn("start-discarded", watchCheckIn);
const child = spawnSync(process.execPath, [issueRun, ...startArgs(discarded)], { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: 60000, windowsHide: true });
assert.equal(child.status, 1, `a watch started with its output discarded exits 1: ${child.stderr}`);
assert.match(child.stderr, /neither a file nor a pipe/, "the real stdout probe refuses a discarded output");
assert.deepEqual(locks(discarded.dir), [], "the refused real start takes no lock");
const fake = (kind) => () => ({ mode: { file: fs.constants.S_IFREG, fifo: fs.constants.S_IFIFO, tty: fs.constants.S_IFCHR }[kind] | 0o644, isFile: () => false, isFIFO: () => false, dev: 3, ino: 9 });
assert.equal(stdoutTarget({ fstat: fake("file"), readlink: () => "/tmp/watch.log" }).path, "/tmp/watch.log");
assert.equal(stdoutTarget({ fstat: fake("fifo"), readlink: () => { throw new Error("no proc"); } }).kind, "pipe");
assert.equal(stdoutTarget({ fstat: fake("tty"), readlink: () => "/dev/pts/0" }), null, "a terminal or console is not a reader");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("watch-liveness tests passed");
