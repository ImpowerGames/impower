import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as run from "../../../../.agents/skills/orchestrate-issues/issue-run.mjs";
import * as integration from "../../../../.agents/skills/orchestrate-issues/integration.mjs";
import * as checkpoints from "../../../../.agents/skills/orchestrate-issues/review-checkpoint.mjs";
import { runWatch } from "../../../../.agents/skills/orchestrate-issues/watch.mjs";
import { HEARTBEAT_FILE, LOCK_FILE, acquireWatchLock, stdoutTarget, watchLiveness, writeHeartbeat } from "../../../../.agents/skills/orchestrate-issues/watch-liveness.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "watch-liveness-")));
const LIVE = 4242, DEAD = 4343;
const alive = (pid) => pid === LIVE;
const pipe = { kind: "pipe", dev: 1, ino: 2 };

function recordIn(name, checkIn) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const file = path.join(dir, "run.json");
  fs.writeFileSync(file, JSON.stringify({ version: run.RECORD_VERSION, revision: 1, coordinator: { session: "coord-1", harness: "claude" }, checkIn, tickets: {} }));
  return { dir, file };
}
const watchCheckIn = { interval: 30, job: null, none: "watch", state: "none" };
const beatAt = (dir, fields) => writeHeartbeat(dir, { pid: LIVE, startedAt: new Date(Date.now() - 60000).toISOString(), stdout: pipe, intervalMinutes: 30, checkedAt: new Date().toISOString(), ...fields });
const refusal = /no live watch is observed: (.+)\. Start it with node \.agents\/skills\/orchestrate-issues\/issue-run\.mjs watch --record/;

const gated = [
  ["claim", (file) => run.main(["claim", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7", "--plan", path.join(tmp, "absent-plan.json")], { liveness: { alive } })],
  ["launch", (file) => run.main(["launch", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7"], { liveness: { alive } })],
  ["release", (file) => run.main(["release", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7"], { liveness: { alive } })],
  ["result", (file) => run.main(["result", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7", "--report", path.join(tmp, "absent-report.json")], { liveness: { alive } })],
  ["merge", (file) => integration.main(["merge", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7", "--pr", "70"], { liveness: { alive }, clientFor: () => { throw new Error("past the gate"); } })],
  ["decide", (file) => checkpoints.main(["decide", "--record", file, "--coordinator", "coord-1", "--expect-revision", "1", "--ticket", "7", "--pr", "70"], { liveness: { alive }, clientFor: () => { throw new Error("past the gate"); } })],
];

for (const [command, invoke] of gated) {
  const missing = recordIn(`${command}-missing`, watchCheckIn);
  assert.throws(() => invoke(missing.file), (e) => refusal.test(e.message) && /no watch heartbeat/.test(e.message), `${command} refuses with no heartbeat`);

  const stale = recordIn(`${command}-stale`, watchCheckIn);
  beatAt(stale.dir, { checkedAt: new Date(Date.now() - 41 * 60000).toISOString() });
  assert.throws(() => invoke(stale.file), (e) => refusal.test(e.message) && /more than 40 minutes ago/.test(e.message), `${command} refuses a stale heartbeat`);

  const dead = recordIn(`${command}-dead`, watchCheckIn);
  beatAt(dead.dir, { pid: DEAD });
  assert.throws(() => invoke(dead.file), (e) => refusal.test(e.message) && /pid 4343, which is not running/.test(e.message), `${command} refuses a dead watch`);

  const unread = recordIn(`${command}-unread`, watchCheckIn);
  beatAt(unread.dir, { stdout: null });
  assert.throws(() => invoke(unread.file), (e) => refusal.test(e.message) && /writes its output nowhere/.test(e.message), `${command} refuses a watch whose output goes nowhere`);

  const live = recordIn(`${command}-live`, watchCheckIn);
  beatAt(live.dir);
  assert.throws(() => invoke(live.file), (e) => !/no live watch/.test(e.message), `${command} passes the gate with a live watch`);

  const scheduled = recordIn(`${command}-scheduled`, { interval: 30, job: "job-1", none: null, state: "scheduled" });
  assert.throws(() => invoke(scheduled.file), (e) => !/no live watch/.test(e.message), `${command} is not gated on a scheduled check-in`);
}

const startArgs = (r) => ["watch", "--record", r.file, "--coordinator", "coord-1", "--work-dir", r.dir];

const detached = recordIn("start-detached", watchCheckIn);
assert.throws(() => run.main(startArgs(detached), { liveness: { stdoutTarget: () => null, alive } }), /neither a file nor a pipe/);
assert.equal(fs.existsSync(path.join(detached.dir, LOCK_FILE)), false, "a refused start takes no lock");
assert.equal(fs.existsSync(path.join(detached.dir, HEARTBEAT_FILE)), false, "a refused start writes no heartbeat");

const duplicate = recordIn("start-duplicate", watchCheckIn);
fs.writeFileSync(path.join(duplicate.dir, LOCK_FILE), JSON.stringify({ pid: LIVE }));
assert.throws(() => run.main(startArgs(duplicate), { liveness: { stdoutTarget: () => pipe, alive, pid: 5555 } }), /a watch is already running .* \(pid 4242\)/);

const lockDir = path.join(tmp, "lock");
fs.mkdirSync(lockDir);
fs.writeFileSync(path.join(lockDir, LOCK_FILE), JSON.stringify({ pid: DEAD }));
const taken = acquireWatchLock(lockDir, { pid: LIVE, alive });
assert.equal(JSON.parse(fs.readFileSync(path.join(lockDir, LOCK_FILE), "utf8")).pid, LIVE, "a lock left by a dead pid is taken over");
assert.throws(() => acquireWatchLock(lockDir, { pid: 6666, alive }), /already running/);
taken.release();
assert.equal(fs.existsSync(path.join(lockDir, LOCK_FILE)), false, "release frees the lock");
acquireWatchLock(lockDir, { pid: 6666, alive: () => false }).release();

const beats = [];
let t = Date.parse("2026-12-02T00:00:00Z");
const quiet = { tickets: [{ number: 1, action: "done", reason: "merged" }], sweep: { read: [], deadLaunches: [] }, filed: [], checkIn: { state: "none" } };
await runWatch({ observe: () => ({ plan: quiet, requests: [] }), recordQuiet: () => {}, beat: (n) => beats.push(n), sleep: async (ms) => { t += ms; }, now: () => new Date(t), intervalMinutes: 30, maxHours: 1 });
assert.deepEqual(beats, [0, 1, 2, 3], "the watch beats at start and on each check");

const beatDir = path.join(tmp, "beat");
fs.mkdirSync(beatDir);
beatAt(beatDir);
const read = JSON.parse(fs.readFileSync(path.join(beatDir, HEARTBEAT_FILE), "utf8"));
assert.deepEqual(Object.keys(read).sort(), ["checkedAt", "intervalMinutes", "pid", "startedAt", "stdout"]);
assert.equal(watchLiveness(beatDir, { alive }).live, true);

const fake = (kind) => () => ({ mode: { file: fs.constants.S_IFREG, fifo: fs.constants.S_IFIFO, tty: fs.constants.S_IFCHR }[kind] | 0o644, isFile: () => false, isFIFO: () => false, dev: 3, ino: 9 });
assert.equal(stdoutTarget({ fstat: fake("file"), readlink: () => "/tmp/watch.log" }).path, "/tmp/watch.log");
assert.equal(stdoutTarget({ fstat: fake("fifo"), readlink: () => { throw new Error("no proc"); } }).kind, "pipe");
assert.equal(stdoutTarget({ fstat: fake("tty"), readlink: () => "/dev/pts/0" }), null, "a terminal or console is not a reader");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("watch-liveness tests passed");
