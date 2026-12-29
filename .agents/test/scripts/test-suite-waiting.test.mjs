import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { withReservationClock } from "./fixtures/reservation-clock.mjs";
import * as queue from "../../../scripts/test-suite-process.mjs";

const { acquire, acquireWaiting, processIdentity, read, slotFile, waitForUnit, windowsVitestProcesses } = queue;
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-waiting-")));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const windows = { skip: process.platform !== "win32" && "the default readers start PowerShell only on Windows" };
const own = processIdentity(process.pid);
const poolFull = /The writer pool holds its 4 slots/;

const store = name => { const root = path.join(scratch, name);fs.mkdirSync(root);return root; };
const options = root => ({ root, identify: pid => pid === own.pid ? own : null, memory: () => 64000, census: () => [] });
const hold = (root, slot, owner, pool = "writer") => fs.writeFileSync(slotFile(root, slot), JSON.stringify({ version: 2, token: `run-${slot}`, owner,
  run: `run ${slot}`, pool, slot, heldSince: new Date().toISOString(), heldUptime: os.uptime(), phase: "reserved" }));
const wait = (root, token, owner) => fs.writeFileSync(path.join(root, `waiting-${token}.json`),
  JSON.stringify({ token, owner, pool: "writer", run: `run ${token}`, arrivedAt: "2026-01-01T00:00:00.000Z", sequence: 1 }));

function fullPool(name, firstPid) {
  const root = store(name), machine = new Map();
  const start = pid => { machine.set(pid, `6393359930000${String(pid).slice(-5)}`);return { pid, start: machine.get(pid) }; };
  for (let slot = 1; slot <= 4; slot++) hold(root, slot, start(firstPid + slot));
  for (const waiter of [5, 6]) wait(root, `waiter-${waiter}`, start(firstPid + waiter));
  return { root, machine };
}

function lookUp(machine, pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("Invalid process ID");
  if (machine.get(pid) === "unknown") throw Object.assign(new Error("Process start identity unavailable"), { startUnreadable: true });
  return machine.has(pid) ? { pid, start: machine.get(pid) } : null;
}

function remembering(machine, changes = {}) {
  const asked = { alone: 0, together: 0 };
  const identify = queue.rememberingIdentity({
    exists: pid => machine.has(pid),
    identify: pid => { if (pid === own.pid) return own;asked.alone++;return lookUp(machine, pid); },
    findRunning: identities => { asked.together++;return identities.filter(({ pid, start }) => machine.get(pid) === start); },
    ...changes,
  });
  return { asked, identify };
}

async function simulateWindows(machine, run) {
  const launches = { identity: 0, memory: 0, census: 0 };
  const exec = childProcess.execFileSync, kill = process.kill;
  childProcess.execFileSync = (file, args) => {
    assert.equal(file, "powershell.exe");
    const script = args.at(-1);
    if (script.includes("FreeVirtualMemory")) { launches.memory++;return String(64000 * 1024); }
    if (script.includes("Win32_Process")) { launches.census++;return "[]"; }
    launches.identity++;
    const pids = /Get-Process -Id ([\d,]+)/.exec(script)[1].split(",").map(Number);
    if (pids.some(pid => pid > 0x7fffffff)) throw new Error("Command failed: Cannot bind parameter 'Id'");
    const started = pid => pid === own.pid ? own.start : machine.get(pid) ?? "absent";
    if (script.includes("NoProcessFoundForGivenId")) return started(pids[0]);
    return pids.filter(pid => /^\d+$/.test(started(pid))).map(pid => `${pid} ${started(pid)}`).join("\r\n");
  };
  process.kill = (pid, signal) => {
    if (signal !== 0 || pid === own.pid || pid > 0x7fffffff) return kill.call(process, pid, signal);
    if (!machine.has(pid)) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    return true;
  };
  syncBuiltinESMExports();
  try { await withReservationClock(run); }
  finally { childProcess.execFileSync = exec;process.kill = kill;syncBuiltinESMExports(); }
  return { ...launches, total: launches.identity + launches.memory + launches.census };
}

test("a run waiting behind a full pool starts at most three PowerShell processes a minute", windows, async () => {
  const { root, machine } = fullPool("simulated-windows", 4001000);
  let polls = 0;
  const launches = await simulateWindows(machine, () => assert.rejects(acquireWaiting("waiting run", { root, waitMs: 180000, onWait: () => { polls++; } }), poolFull));
  assert.ok(polls >= 80, `the run polls every two seconds for three minutes: ${polls}`);
  assert.ok(launches.total <= 9, `${launches.total} PowerShell launches in three minutes: ${JSON.stringify(launches)}`);
  assert.equal(launches.census, 0);
});

const anotherStart = "639335999999999999", firstStart = 639335993065976064n;
const processesFrom = pid => Object.fromEntries(["owner", "launcher", "helper", "engine"].map((role, index) =>
  [role, { pid: pid + index, start: String(firstStart + BigInt(index) * 10000n) }]));

function supervised(root, slot, { owner, launcher, helper, engine }, evidence = {}) {
  const token = randomUUID(), attempt = randomUUID(), run = path.join(root, `run-${slot}`), directory = path.join(run, attempt);
  const supervision = { version: 1, platform: "win32", reservationToken: token, attemptId: attempt, launchNonce: randomUUID(), directory,
    proofFile: path.join(directory, "tree-proof.json"), authorizationPhase: "root-started", launcher, helper, root: engine, ...evidence };
  fs.writeFileSync(slotFile(root, slot), JSON.stringify({ version: 2, token, owner, run, pool: "writer", slot, heldSince: new Date().toISOString(),
    heldUptime: os.uptime(), phase: "running", attempt, child: engine, supervision }));
  return supervision;
}

const statesOfTheStore = {
  "a waiting row that names another token": ({ root, machine, pid }) => {
    machine.set(pid, anotherStart);
    fs.writeFileSync(path.join(root, "waiting-misnamed.json"), JSON.stringify({ token: "another", owner: { pid, start: "639335993000000001" }, pool: "writer",
      run: "misnamed", arrivedAt: "2026-01-01T00:00:00.000Z" }));
    return "pool slots";
  },
  "a dead launch whose pid another process has": ({ root, machine, pid }) => {
    machine.set(pid, anotherStart);
    fs.writeFileSync(slotFile(root, 1), JSON.stringify({ ...read(slotFile(root, 1)), owner: { pid, start: "639335993000000001" }, phase: "launching" }));
    return { waiting: "queue", recovered: "run-1" };
  },
  "a running engine whose coordinator's pid another run's coordinator has": ({ root, machine, pid }) => {
    const processes = processesFrom(pid);
    supervised(root, 1, processes);
    machine.set(processes.engine.pid, processes.engine.start);
    machine.set(pid, anotherStart);
    hold(root, 5, { pid, start: anotherStart }, "reviewer");
    return "pool slots";
  },
  "a reservation whose pid belongs to a process that cannot be read": ({ root, machine, pid }) => {
    machine.set(pid, "unknown");
    hold(root, 1, { pid, start: "639335993000000001" });
    return "pool slots";
  },
  "a waiting row whose pid belongs to a process that cannot be read": ({ root, machine, pid }) => {
    machine.set(pid, "unknown");
    wait(root, "unreadable", { pid, start: "639335993000000001" });
    return "pool slots";
  },
  "a contradicted tree proof whose pids other processes have": ({ root, machine, pid }) => {
    const processes = processesFrom(pid), at = "2026-01-01T00:00:00.000Z";
    for (const taken of Object.values(processes)) machine.set(taken.pid, anotherStart);
    const { directory, proofFile, attemptId, reservationToken, launchNonce } = supervised(root, 1, processes, { launcherClose: { exit: 1, signal: null } });
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(proofFile, JSON.stringify({ version: 1, attemptId, reservationToken, launchNonce, helper: processes.helper, root: processes.engine,
      status: "exited", exit: 0, signal: null, timedOut: false, interrupted: false, startedAt: at, finishedAt: at,
      tree: { mechanism: "windows-job", empty: true, observation: "active-processes-zero", observedAt: at, activeProcesses: 0 } }));
    return { waiting: "queue", recovered: reservationToken };
  },
  "a reservation whose pid is too large for Windows": ({ root }) => {
    hold(root, 1, { pid: 0x80000000, start: "639335993000000001" });
    return "pool slots";
  },
  "a waiting row whose pid is too large for Windows": ({ root }) => {
    wait(root, "oversized", { pid: 0x80000000, start: "639335993000000001" });
    return "pool slots";
  },
  "a guard that a live run holds": ({ root, machine, pid }) => {
    start(machine, { pid, start: "639335993000000001" });
    fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner: { pid, start: "639335993000000001" } }));
    return "guard";
  },
  "a guard whose pid belongs to a process that cannot be read": ({ root, machine, pid }) => {
    machine.set(pid, "unknown");
    fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner: { pid, start: "639335993000000001" } }));
    return "guard";
  },
};

test("no state of the store makes a waiting run start PowerShell on every poll", windows, async t => {
  for (const [index, [state, arrange]] of Object.entries(statesOfTheStore).entries()) await t.test(state, async () => {
    const firstPid = 4020000 + index * 100, { root, machine } = fullPool(`state-${index}`, firstPid);
    const arranged = arrange({ root, machine, pid: firstPid + 10 }), reasons = [];
    const { waiting, recovered } = typeof arranged === "string" ? { waiting: arranged } : arranged;
    const records = () => fs.readdirSync(root).filter(name => /^(reservation|recovered|guard)/.test(name)).map(name => [name, fs.readFileSync(path.join(root, name), "utf8")]);
    const before = records();
    const launches = await simulateWindows(machine, () => assert.rejects(acquireWaiting("waiting run", { root, waitMs: 180000, guardWaitMs: 200, onWait: row => reasons.push(row.waiting) })));
    assert.ok(reasons.length >= 80, `the run polls every two seconds for three minutes: ${reasons.length}`);
    assert.deepEqual([...new Set(reasons)], [waiting]);
    assert.ok(launches.total <= 12, `${launches.total} PowerShell launches in three minutes: ${JSON.stringify(launches)}`);
    if (!recovered) return assert.deepEqual(records(), before);
    const first = path.basename(slotFile(root, 1)), archive = `recovered-${recovered}.json`, { recoveredAt, ...archived } = read(path.join(root, archive));
    assert.ok(Number.isFinite(Date.parse(recoveredAt)));
    assert.equal(JSON.stringify(archived), before.find(([name]) => name === first)[1]);
    assert.deepEqual(records().filter(([name]) => name !== archive), before.filter(([name]) => name !== first));
  });
});

test("a run waiting behind a full pool reads memory and confirms the other runs once a minute, and takes no census", async () => {
  const { root, machine } = fullPool("once-a-minute", 4002000);
  const { asked, identify } = remembering(machine);
  const rows = [], readings = [50000, 40000, 30000, 20000];
  let taken = 0, censuses = 0;
  await withReservationClock(() => assert.rejects(acquireWaiting("waiting run", { ...options(root), identify, waitMs: 180000,
    memory: () => readings[taken++], census: () => { censuses++;return []; }, onWait: row => rows.push(row) }),
  /free memory 30000 MB \(7168 MB required for admission\)/));
  assert.equal(rows.length, 90);
  assert.ok(rows.every(row => row.waiting === "pool slots" && row.requiredMb === 7168 && row.queued === 3));
  assert.deepEqual([rows[0], rows[29], rows[30], rows[59], rows[60], rows[89]].map(row => row.freeMb), [50000, 50000, 40000, 40000, 30000, 30000]);
  assert.equal(taken, 3);
  assert.equal(censuses, 0);
  assert.deepEqual(asked, { alone: 0, together: 3 });
});

test("runs that come due while an attempt waits for the guard are still looked up together", async () => {
  const machine = new Map(), owners = [1, 2, 3, 4, 5].map(index => ({ pid: 4041000 + index, start: `63933599300004100${index}` })), { asked, identify } = remembering(machine);
  start(machine, ...owners);
  await withReservationClock(async advance => {
    for (let minute = 1; minute <= 3; minute++) {
      identify.confirm(owners);
      assert.deepEqual(asked, { alone: 0, together: minute });
      advance(59000);
      identify.confirm(owners);
      advance(5000);
      assert.deepEqual(owners.map(owner => identify(owner.pid, owner)), owners);
      assert.deepEqual(asked, { alone: 0, together: minute });
    }
  });
});

test("an admission needs a reading and a census of its own attempt", async () => {
  const root = store("own-attempt"), base = options(root);
  const holders = [1, 2, 3, 4].map(number => acquire(`writer ${number}`, base));
  const readings = [], censuses = [], reasons = [];
  let freeMb = 64000, foreign = [];
  const admitted = await withReservationClock(() => acquireWaiting("fifth writer", { ...base, waitMs: 600000,
    memory: () => { readings.push(freeMb);return freeMb; }, census: () => { censuses.push(foreign);return foreign; },
    onWait: row => {
      reasons.push(row.waiting);
      if (reasons.length === 20) { holders.shift().release();freeMb = 1000; }
      else if (row.waiting === "memory") { assert.equal(row.freeMb, 1000);freeMb = 63000;foreign = [4242]; }
      else if (row.waiting === "vitest processes") foreign = [];
    } }));
  assert.deepEqual(reasons, [...Array(20).fill("pool slots"), "memory", "vitest processes"]);
  assert.deepEqual(readings, [64000, 1000, 63000, 63000], "a reading from before the slot was free admits nobody");
  assert.deepEqual(censuses, [[4242], []]);
  assert.equal(admitted.freeMb, 63000);
  admitted.release();
  holders.forEach(holder => holder.release());
});

test("the run whose turn it is reads the memory while the guard is free, and one entry is then enough to admit it", async () => {
  const root = store("reading-outside"), base = options(root), guard = path.join(root, "guard.json"), peer = { pid: 4030001, start: "639335993000030001" };
  const holders = [1, 2, 3, 4].map(number => acquire(`writer ${number}`, base));
  const held = [], reasons = [], link = fs.linkSync;
  let entries = 0;
  fs.linkSync = (from, to) => { const result = link(from, to);if (to === guard) entries++;return result; };
  try {
    const admitted = await withReservationClock(() => acquireWaiting("fifth writer", { ...base, waitMs: 600000, identify: pid => pid === peer.pid ? peer : base.identify(pid),
      memory: () => {
        held.push(fs.existsSync(guard));
        if (held.length === 2) fs.writeFileSync(guard, JSON.stringify({ owner: peer }));
        return 64000;
      },
      onWait: row => {
        reasons.push(row.waiting);
        if (reasons.length === 1) holders.shift().release();
        if (row.waiting === "guard") { fs.unlinkSync(guard);entries = 0; }
      } }));
    assert.deepEqual(reasons, ["pool slots", "guard"]);
    assert.deepEqual(held, [false, false, false], "every reading is taken while nobody holds the guard");
    assert.equal(entries, 1, "a run that has seen its turn come needs the guard once more");
    admitted.release();
  } finally { fs.linkSync = link; }
  holders.forEach(holder => holder.release());
});

test("a run whose turn passes to another run goes back to one reading a minute", async () => {
  const root = store("lost-turn"), base = options(root), peer = { pid: 4040001, start: "639335993000040001" };
  const holders = [1, 2, 3, 4].map(number => acquire(`writer ${number}`, base));
  let polls = 0, readings = 0;
  await withReservationClock(() => assert.rejects(acquireWaiting("fifth writer", { ...base, waitMs: 120000, identify: pid => pid === peer.pid ? peer : base.identify(pid),
    memory: () => { if (++readings === 2) hold(root, 1, peer);return 64000; },
    onWait: () => { if (++polls === 1) holders.shift().release(); } }), poolFull));
  assert.equal(polls, 60);
  assert.equal(readings, 3);
  holders.forEach(holder => holder.release());
});

test("a memory reading that fails when the turn comes refuses the run at once", async () => {
  const root = store("failed-reading"), base = options(root), holders = [1, 2, 3, 4].map(number => acquire(`writer ${number}`, base)), reasons = [];
  let readings = 0;
  await withReservationClock(() => assert.rejects(acquireWaiting("fifth writer", { ...base, waitMs: 600000,
    memory: () => { if (++readings > 1) throw Object.assign(new Error("spawn powershell.exe EACCES"), { code: "EACCES" });return 64000; },
    onWait: row => { reasons.push(row.waiting);if (reasons.length === 1) holders.shift().release(); } }),
  error => error.message === "spawn powershell.exe EACCES" && error.reservationFilesBusy === undefined));
  assert.deepEqual(reasons, ["pool slots"]);
  assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith("waiting-")), [], "its waiting row is withdrawn");
  holders.forEach(holder => holder.release());
});

test("a run whose turn comes before it has a waiting row writes one before it leaves the guard", async () => {
  const peer = { pid: 4051001, start: "639335993000051001" };
  const rename = fs.renameSync;
  for (const [reasons, name, content] of [[["guard"], "guard.json", { owner: peer }], [["guard", "reservation files"], "guard.json", { owner: peer }],
    [["reservation record"], "last-admitted.json", '{"progress":']]) {
    const root = store(`no-row-behind-${reasons.join("-").replaceAll(" ", "-")}`), base = { ...options(root), identify: pid => pid === own.pid ? own : pid === peer.pid ? peer : null }, waits = [];
    const rows = () => fs.readdirSync(root).filter(entry => entry.startsWith("waiting-")).map(entry => read(path.join(root, entry)).run);
    fs.writeFileSync(path.join(root, name), typeof content === "string" ? content : JSON.stringify(content));
    let readings = 0, refusals = reasons.filter(reason => reason === "reservation files").length;
    fs.renameSync = (from, to) => { if (path.basename(to).startsWith("waiting-") && refusals-- > 0) throw Object.assign(new Error("rename EPERM"), { code: "EPERM" });return rename(from, to); };
    try {
      const admitted = await withReservationClock(() => acquireWaiting("next run", { ...base, waitMs: 60000, guardWaitMs: 200,
        memory: () => {
          if (++readings === 2) {
            assert.deepEqual(rows(), ["next run"]);
            assert.throws(() => acquire("run without a wait", base), /Queued behind the writer run next run/);
          }
          return 64000;
        },
        onWait: row => { waits.push(row.waiting);fs.rmSync(path.join(root, name), { force: true }); } }));
      assert.deepEqual({ waits, readings, rows: rows() }, { waits: reasons, readings: 2, rows: [] });
      admitted.release();
    } finally { fs.renameSync = rename; }
  }
});

const createdAt = start => Number((BigInt(start === "unknown" ? anotherStart : start) - 504911232000000000n) / 10000n);

function processTree(machine, tree) {
  const rows = () => tree.filter(({ pid }) => machine.has(pid)).map(({ pid, parent, command = "node" }) =>
    ({ ProcessId: pid, ParentProcessId: parent, Name: "node.exe", CommandLine: command, Created: createdAt(machine.get(pid)) }));
  return ({ accounted }) => windowsVitestProcesses(JSON.stringify(rows()), own.pid, { accounted, identify: pid => lookUp(machine, pid) });
}

const chain = ({ owner, launcher, helper, engine }) => [{ pid: owner.pid, parent: 1 }, { pid: launcher.pid, parent: owner.pid }, { pid: helper.pid, parent: launcher.pid },
  { pid: engine.pid, parent: helper.pid, command: "node vitest" }];
const start = (machine, ...identities) => identities.forEach(identity => machine.set(identity.pid, identity.start));

test("an engine stays accounted for when its coordinator dies and another process takes the coordinator's pid", async () => {
  for (const successor of [anotherStart, "unknown"]) for (const [name, pid, gate] of [
    ["recovery", 4031000, async (root, given, machine) => {
      hold(root, 2, { pid: 4031999, start: "639335993000031999" });
      const admitted = await acquireWaiting("next run", { ...given, waitMs: 30000, onWait: row => assert.fail(row.detail) });
      assert.equal(read(path.join(root, "recovered-run-2.json")).token, "run-2");
      admitted.release();
    }],
    ["admission", 4032000, async (root, given) => (await acquireWaiting("next run", { ...given, waitMs: 30000, onWait: row => assert.fail(row.detail) })).release()],
    ["unit", 4033000, async (root, given) => {
      const holder = acquire("holder", given);
      assert.deepEqual(await waitForUnit(holder, { ...given, deadline: Date.now() + 30000, onWait: row => assert.fail(JSON.stringify(row)) }), { freeMb: 64000 });
      holder.release();
    }],
  ]) {
    const root = store(`dead-coordinator-${name}-${successor}`), machine = new Map(), processes = processesFrom(pid);
    start(machine, ...Object.values(processes));
    supervised(root, 1, processes);
    const { identify } = remembering(machine), census = processTree(machine, chain(processes));
    await withReservationClock(async advance => {
      identify.confirm([processes.owner]);
      advance(10000);
      machine.set(pid, successor);
      await gate(root, { ...options(root), identify, census });
    });
    assert.equal(read(slotFile(root, 1)).owner.pid, pid);
  }
});

test("an engine stays accounted for when its remembered coordinator exits just before the census", async () => {
  const root = store("exits-before-census"), machine = new Map(), processes = processesFrom(4045000);
  start(machine, ...Object.values(processes));
  supervised(root, 1, processes);
  const { identify } = remembering(machine), census = processTree(machine, chain(processes));
  const admitted = await withReservationClock(() => acquireWaiting("next run", { ...options(root), identify, waitMs: 30000, onWait: row => assert.fail(row.detail),
    census: given => { machine.delete(processes.owner.pid);return census(given); } }));
  assert.equal(admitted.slot, 2);
  admitted.release();
});

test("an engine whose coordinator has ended stays accounted for when a process that cannot be read has its launcher's pid", async () => {
  const root = store("unreadable-launcher"), machine = new Map(), processes = processesFrom(4044000);
  start(machine, processes.helper, processes.engine);
  machine.set(processes.launcher.pid, "unknown");
  supervised(root, 1, processes);
  const { identify } = remembering(machine), census = processTree(machine, chain(processes));
  const admitted = await withReservationClock(() => acquireWaiting("next run", { ...options(root), identify, census, waitMs: 30000, onWait: row => assert.fail(row.detail) }));
  assert.equal(admitted.slot, 2);
  admitted.release();
});

test("an engine that has lost its parent processes is foreign while its coordinator runs, remembered or not", async () => {
  for (const [name, pid, remember] of [["remembered", 4042000, identify => identify], ["looked-up", 4043000, identify => (pid, recorded) => identify(pid, recorded)]]) {
    const root = store(`orphan-${name}`), machine = new Map(), processes = processesFrom(pid);
    start(machine, processes.owner, processes.helper, processes.engine);
    supervised(root, 1, processes);
    const { identify } = remembering(machine), census = processTree(machine, chain(processes));
    await withReservationClock(() => assert.rejects(acquireWaiting("next run", { ...options(root), identify: remember(identify), census, waitMs: 10000 }),
      new RegExp(`Vitest processes already running: ${processes.engine.pid};`)));
  }
});

test("a Vitest process that takes a remembered coordinator's pid is foreign", async () => {
  for (const successor of [anotherStart, "unknown"]) {
    const pid = 4034000, root = store(`foreign-successor-${successor}`), machine = new Map(), processes = processesFrom(pid);
    start(machine, ...Object.values(processes));
    supervised(root, 1, processes);
    const { identify } = remembering(machine), census = processTree(machine, chain(processes).map(row => row.pid === pid ? { ...row, command: "node vitest" } : row));
    await withReservationClock(async advance => {
      identify.confirm([processes.owner]);
      advance(10000);
      machine.set(pid, successor);
      await assert.rejects(acquireWaiting("next run", { ...options(root), identify, census, waitMs: 10000 }), /Vitest processes already running: 4034000;/);
    });
  }
});

test("an ended launcher in one record does not hide the coordinator that has its pid now", async () => {
  const root = store("shared-pid"), machine = new Map(), first = processesFrom(4035000), second = processesFrom(4035100);
  second.owner = { pid: first.launcher.pid, start: String(firstStart + 90000n) };
  start(machine, first.owner, ...Object.values(second));
  machine.set(second.launcher.pid, String(firstStart + 100000n));
  machine.set(second.helper.pid, String(firstStart + 110000n));
  machine.set(second.engine.pid, String(firstStart + 120000n));
  for (const role of ["launcher", "helper", "engine"]) second[role].start = machine.get(second[role].pid);
  supervised(root, 1, first);
  supervised(root, 2, second);
  const { identify } = remembering(machine), census = processTree(machine, [...chain(second), { pid: first.owner.pid, parent: 1 }]);
  await withReservationClock(async () => {
    identify.confirm([first.owner]);
    const admitted = await acquireWaiting("next run", { ...options(root), identify: Object.assign((pid, recorded) => identify(pid, recorded), { recall: identify.recall }), waitMs: 30000,
      census, onWait: row => assert.fail(row.detail) });
    assert.equal(admitted.slot, 3);
    admitted.release();
  });
});

test("an engine stays accounted for when another record names its pid for a process that has ended", async () => {
  for (const [index, [role, slots]] of [["engine", [1, 2]], ["engine", [2, 1]], ["owner", [1, 2]], ["owner", [2, 1]]].entries()) {
    const root = store(`shared-engine-pid-${index}`), machine = new Map(), other = processesFrom(4047000 + index * 100);
    const owner = { pid: other.owner.pid + 50, start: other.owner.start }, engine = { pid: other[role].pid, start: anotherStart };
    start(machine, other.owner, owner);
    supervised(root, slots[0], other);
    hold(root, slots[1], owner);
    fs.writeFileSync(slotFile(root, slots[1]), JSON.stringify({ ...read(slotFile(root, slots[1])), phase: "running", child: engine }));
    const { identify } = remembering(machine), census = processTree(machine, [{ pid: owner.pid, parent: 1 }, { pid: engine.pid, parent: owner.pid, command: "node vitest" }]);
    const admitted = await withReservationClock(() => {
      identify.confirm([other.owner, owner]);
      start(machine, engine);
      return acquireWaiting("next run", { ...options(root), identify, waitMs: 30000, onWait: row => assert.fail(row.detail),
        census: given => { machine.delete(owner.pid);return census(given); } });
    });
    assert.equal(admitted.slot, 3);
    admitted.release();
  }
});

test("a run behind another waiter's turn neither reads memory again nor takes a census", async () => {
  const root = store("another-turn"), earlier = { pid: 4003001, start: "639335993000003001" };
  wait(root, "earlier", earlier);
  const rows = [];
  let readings = 0, censuses = 0;
  await withReservationClock(() => assert.rejects(acquireWaiting("later run", { ...options(root), identify: pid => pid === earlier.pid ? earlier : own, waitMs: 50000,
    memory: () => { readings++;return 1000; }, census: () => { censuses++;return [4242]; }, onWait: row => rows.push(row) }), /Queued behind the writer run run earlier/));
  assert.equal(rows.length, 25);
  assert.ok(rows.every(row => row.waiting === "queue" && row.position === 2));
  assert.deepEqual({ readings, censuses }, { readings: 1, censuses: 0 });
});

test("a unit stalled by the memory floor takes no census", async () => {
  const root = store("stalled-unit"), base = options(root), holder = acquire("holder", base);
  const rows = [];
  let censuses = 0;
  await withReservationClock(() => assert.rejects(waitForUnit(holder, { ...base, memory: () => 1000, census: () => { censuses++;return []; },
    deadline: Date.now() + 20000, onWait: row => rows.push(row) }), /1000 MB is below the 3072 MB floor/));
  assert.deepEqual([...new Set(rows.map(row => row.waiting))], ["memory"]);
  assert.equal(censuses, 0);
  assert.deepEqual(await waitForUnit(holder, { ...base, memory: () => 3072, census: () => { censuses++;return []; } }), { freeMb: 3072 });
  assert.equal(censuses, 1);
  holder.release();
});

test("a held guard is tried ten times a second for as long as the wait allows", async () => {
  const root = store("held-guard"), guard = path.join(root, "guard.json");
  acquire("identity warmup", options(root)).release();
  const peer = { pid: 4004001, start: "639335993000004001" };
  fs.writeFileSync(guard, JSON.stringify({ owner: peer }));
  let judged = 0;
  await withReservationClock(async () => {
    const began = Date.now();
    assert.throws(() => acquire("behind the guard", { ...options(root), guardWaitMs: 5000,
      identify: pid => { if (pid !== peer.pid) return own;judged++;return peer; } }), error => error.guardHeld === true);
    assert.equal(Date.now() - began, 5000);
  });
  assert.ok(judged >= 50 && judged <= 52, `the guard's owner was looked up ${judged} times`);
  assert.deepEqual(read(guard).owner, peer);
});

const setAsideGuards = root => fs.readdirSync(root).filter(name => name.startsWith("recovered-guard-")).sort().map(name => read(path.join(root, name)).owner);

test("a guard left by a dead run whose pid another process has is recovered by a waiting run within 73 seconds", async () => {
  const root = store("dead-guard"), guard = path.join(root, "guard.json"), machine = new Map(), { asked, identify } = remembering(machine), base = { ...options(root), identify };
  const holdGuard = owner => { start(machine, owner);identify(owner.pid);fs.writeFileSync(guard, JSON.stringify({ owner }));asked.alone = 0; };
  const dead = { pid: 4036001, start: "639335993000036001" }, live = { pid: 4036002, start: "639335993000036002" }, holder = acquire("holder", base), reasons = [];
  await withReservationClock(async () => {
    const began = performance.now();
    holdGuard(dead);
    machine.set(dead.pid, anotherStart);
    const next = await acquireWaiting("next run", { ...base, guardWaitMs: 200, waitMs: 300000, onWait: row => reasons.push(row.waiting) });
    assert.ok(performance.now() - began <= 73000, `the waiting run was admitted after ${performance.now() - began} ms`);
    assert.deepEqual([...new Set(reasons)], ["guard"]);
    assert.deepEqual(setAsideGuards(root), [dead]);
    holdGuard(live);
    await assert.rejects(acquireWaiting("behind a live run", { ...base, waitMs: 6000 }), error => error.guardHeld === true);
    await assert.rejects(waitForUnit(holder, { ...base, deadline: Date.now() + 6000 }), error => error.guardHeld === true);
    assert.equal(asked.alone, 0, "a waiting run and a unit gate rely on the remembered owner");
    assert.deepEqual(read(guard).owner, live);
    fs.unlinkSync(guard);
    next.release();
    holder.release();
  });
});

test("a release looks up a run that has held the guard for 1.5 of the release's 5 seconds, once, and sets the guard of an ended run aside", async () => {
  const [first, second, third, reused, ended, gone] = [1, 2, 3, 4, 5, 6].map(index => ({ pid: 4046000 + index, start: `63933599300004600${index}` }));
  const before = { pid: own.pid, start: "639335993000046007" }, machine = new Map(), guard = "guard.json", claim = "guard-recovery.json", rename = fs.renameSync;
  start(machine, first, second, third);
  machine.set(ended.pid, anotherStart);
  const cases = {
    "a guard held for a second": { events: [[0, guard, first], [1000, guard]], took: 1000 },
    "a guard held for four seconds": { events: [[0, guard, first], [4000, guard]], took: 4000, asked: [[first, 1500]] },
    "a guard that passes from run to run": { events: [[0, guard, first], [1000, guard, second], [2000, guard, third], [3000, guard]], took: 3000 },
    "a guard that passes to a run that ends": { events: [[0, guard, first], [1700, guard, reused]], took: 3200, asked: [[first, 1500], [reused, 3200]], setAside: [reused] },
    "a guard whose owner another run is judging": { events: [[0, guard, first], [0, claim, second], [2000, claim], [4000, guard]], took: 4000, asked: [[first, 3500]] },
    "a wait of one second": { events: [[0, guard, reused]], waitMs: 1000, took: 300, asked: [[reused, 300]], setAside: [reused] },
    "a guard that cannot be set aside at once": { events: [[0, guard, reused]], refusals: 1, took: 1500, asked: [[reused, 1500]], setAside: [reused] },
    "a run that is gone": { events: [[0, guard, gone], [0, claim, gone]], took: 0, setAside: [gone] },
    "a run that is known to have ended": { events: [[0, guard, ended], [0, claim, ended]], took: 0, setAside: [ended] },
    "a run whose pid the release has": { events: [[0, guard, before], [0, claim, before]], took: 0, setAside: [before] },
  };
  for (const [name, { events, waitMs = 5000, refusals = 0, took, asked = [], setAside = [] }] of Object.entries(cases)) {
    const root = store(`release-behind-${name.replaceAll(" ", "-")}`), due = [...events], lookups = [];
    let began = Infinity, refused = 0;
    const happen = () => {
      while (due.length && performance.now() - began >= due[0][0]) {
        const [, file, owner] = due.shift();
        if (owner) fs.writeFileSync(path.join(root, file), JSON.stringify({ owner }));
        else fs.unlinkSync(path.join(root, file));
      }
    };
    const { identify } = remembering(machine, {
      exists: pid => { happen();return pid === own.pid || machine.has(pid); },
      identify: pid => { if (pid === own.pid) return own;lookups.push([pid, performance.now() - began]);return lookUp(machine, pid); },
    });
    start(machine, reused);
    identify(reused.pid);
    machine.set(reused.pid, anotherStart);
    identify(ended.pid, ended);
    const holder = acquire("holder", { ...options(root), identify, guardWaitMs: waitMs });
    fs.renameSync = (...files) => { if (refused++ < refusals) throw Object.assign(new Error("rename EPERM"), { code: "EPERM" });return rename(...files); };
    try {
      await withReservationClock(() => {
        began = performance.now();
        lookups.length = 0;
        happen();
        holder.release();
        const ms = performance.now() - began;
        assert.ok(ms >= took && ms <= took + 200, `${name}: the release took ${ms} ms`);
      });
    } finally { fs.renameSync = rename; }
    assert.deepEqual(lookups.map(([pid]) => pid), asked.map(([{ pid }]) => pid), name);
    lookups.forEach(([, at], index) => assert.ok(at >= asked[index][1] && at <= asked[index][1] + 200, `${name}: asked after ${at} ms`));
    assert.deepEqual(setAsideGuards(root), setAside, name);
  }
});

test("a release leaves a guard in place whose owner no process can be", async () => {
  for (const pid of [-4, "4052001", true, ...(process.platform === "win32" ? [0x80000000] : [])]) {
    const root = store(`guard-of-${pid}`), guard = path.join(root, "guard.json"), owner = { pid, start: "639335993000052001" };
    const { identify } = remembering(new Map(), { exists: value => value === own.pid, identify: value => value === own.pid ? own : processIdentity(value) });
    const holder = acquire("holder", { ...options(root), identify });
    fs.writeFileSync(guard, JSON.stringify({ owner }));
    await withReservationClock(() => assert.throws(() => holder.release(), error => error.guardHeld === true));
    assert.deepEqual(read(guard).owner, owner);
    fs.unlinkSync(guard);
    holder.release();
  }
});

test("a damaged record costs the run it names nothing and ends as a lookup of its own would end it", async () => {
  const damages = {
    "a start time in a list": ({ pid, start }) => ({ pid, start: [start] }),
    "a start time as a number": ({ pid, start }) => ({ pid, start: Number(start) }),
    "a pid as text": ({ pid, start }) => ({ pid: String(pid), start }),
  };
  const places = {
    "a guard": (root, owner) => fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner })),
    "a claim": (root, owner) => {
      fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner: { pid: 4053999, start: "639335993000053999" } }));
      fs.writeFileSync(path.join(root, "guard-recovery.json"), JSON.stringify({ owner }));
    },
    "a waiting row": (root, owner) => wait(root, "damaged", owner),
  };
  let cases = 0;
  for (const [damage, spoil] of Object.entries(damages)) for (const [place, put] of Object.entries(places)) for (const running of [true, false]) {
    const owner = { pid: 4053001 + cases++, start: "639335993000053000" }, machine = new Map([[owner.pid, running ? owner.start : anotherStart]]), outcomes = [];
    for (const identify of [pid => pid === own.pid ? own : lookUp(machine, pid), remembering(machine).identify]) {
      const [full, releasing] = ["full", "releasing"].map(name => store(`damaged-${cases}-${outcomes.length}-${name}`)), base = { identify, guardWaitMs: 200 }, reasons = [];
      const files = root => fs.readdirSync(root).map(name => name.replace(/^(recovered-(?:guard|claim))-.+/, "$1")).sort();
      hold(full, 1, owner);
      identify(owner.pid, owner);
      put(full, spoil(owner));
      const holder = acquire("holder", { ...options(releasing), ...base });
      put(releasing, spoil(owner));
      outcomes.push(await withReservationClock(async () => {
        const began = Date.now();
        let released = true;
        try { holder.release(); } catch (error) { if (!error.guardHeld) throw error;released = false; }
        const took = Date.now() - began;
        const reservation = await acquireWaiting("next run", { ...options(full), ...base, slots: 1, waitMs: 4000, onWait: row => reasons.push(row.waiting) })
          .catch(error => { if (!reasons.length) throw error; });
        return { released, took, releasing: files(releasing), admitted: !!reservation, reasons, full: files(full) };
      }));
      if (running) assert.equal(read(slotFile(full, 1)).token, "run-1", `${damage}, ${place}`);
    }
    assert.deepEqual(outcomes[1], outcomes[0], `${damage}, ${place}, ${running ? "running" : "ended"}`);
  }
});

test("an answer that names no process leaves every reservation holding its slot at every poll", async () => {
  const { root } = fullPool("malformed-answer", 4037000), reasons = [], before = fs.readFileSync(slotFile(root, 1), "utf8");
  const identify = queue.rememberingIdentity({ exists: () => true, findRunning: () => [], identify: pid => pid === own.pid ? own : { pid } });
  await withReservationClock(() => assert.rejects(acquireWaiting("waiting run", { ...options(root), identify, waitMs: 130000, onWait: row => reasons.push(row.waiting) }), poolFull));
  assert.deepEqual([...new Set(reasons)], ["pool slots"]);
  assert.equal(fs.readFileSync(slotFile(root, 1), "utf8"), before);
});

test("a wall clock set back does not lengthen the minute", async () => {
  const { root, machine } = fullPool("clock-set-back", 4038000), { asked, identify } = remembering(machine);
  let polls = 0, readings = 0;
  await withReservationClock((_advance, setBack) => assert.rejects(acquireWaiting("waiting run", { ...options(root), identify, waitMs: 180000,
    memory: () => { readings++;return 64000; }, onWait: () => { if (++polls === 5) setBack(300000); } }), poolFull));
  assert.equal(polls, 240);
  assert.deepEqual({ readings, ...asked }, { readings: 8, alone: 0, together: 8 });
});

test("a dead run's slot is recovered at the next poll, or within a minute when another process has its pid", async () => {
  for (const [name, pid, change, limitMs] of [
    ["gone", 4005000, machine => machine.delete(4005001), 2000],
    ["reused", 4006000, machine => machine.set(4006001, anotherStart), 60000],
    ["reused while the clock is set back", 4009000, (machine, setBack) => { machine.set(4009001, anotherStart);setBack(300000); }, 60000],
  ]) {
    const { root, machine } = fullPool(name, pid);
    for (const file of fs.readdirSync(root).filter(entry => entry.startsWith("waiting-"))) fs.unlinkSync(path.join(root, file));
    let polls = 0, changedAt;
    await withReservationClock(async (_advance, setBack) => {
      const reservation = await acquireWaiting("next run", { ...options(root), identify: remembering(machine).identify, waitMs: 300000,
        onWait: () => { if (++polls === 5) { change(machine, setBack);changedAt = performance.now(); } } });
      const waitedMs = performance.now() - changedAt;
      assert.ok(waitedMs > 0 && waitedMs <= limitMs, `${name}: admitted ${waitedMs} ms later`);
      assert.equal(reservation.slot, 1);
      assert.equal(read(path.join(root, "recovered-run-1.json")).owner.pid, pid + 1);
      reservation.release();
    });
    assert.deepEqual([2, 3, 4].map(slot => read(slotFile(root, slot)).token), ["run-2", "run-3", "run-4"]);
  }
});

test("a dead run's slot whose pid belongs to a process that cannot be read is recovered at the next poll after that process exits", windows, async () => {
  const { root, machine } = fullPool("unreadable-exits", 4039000), reasons = [];
  for (const file of fs.readdirSync(root).filter(entry => entry.startsWith("waiting-"))) fs.unlinkSync(path.join(root, file));
  machine.set(4039001, "unknown");
  await simulateWindows(machine, async () => {
    const reservation = await acquireWaiting("next run", { root, waitMs: 60000, onWait: row => { if (reasons.push(row.waiting) === 5) machine.delete(4039001); } });
    assert.equal(reservation.slot, 1);
    reservation.release();
  });
  assert.deepEqual(reasons, Array(5).fill("pool slots"));
  assert.equal(read(path.join(root, "recovered-run-1.json")).token, "run-1");
});

test("a run that takes over a dead run's pid keeps its reservation, and the dead run's slot is recovered within two polls", async () => {
  for (const [name, pid, changes] of [
    ["taken-over", 4007000, {}],
    ["taken-over-alone", 4008000, { findRunning: () => { throw new Error("PowerShell did not start"); } }],
  ]) {
    const { root, machine } = fullPool(name, pid);
    for (const file of fs.readdirSync(root).filter(entry => entry.startsWith("waiting-"))) fs.unlinkSync(path.join(root, file));
    const dead = machine.get(pid + 1), successor = { pid: pid + 1, start: anotherStart };
    let polls = 0;
    const reservation = await withReservationClock(() => acquireWaiting("next run", { ...options(root), identify: remembering(machine, changes).identify, waitMs: 300000,
      onWait: () => { if (++polls === 5) { machine.set(successor.pid, successor.start);hold(root, 5, successor, "reviewer"); } } }));
    assert.ok(polls <= 6, `${name}: admitted after ${polls} waits`);
    assert.equal(reservation.slot, 1);
    assert.equal(read(path.join(root, "recovered-run-1.json")).owner.start, dead);
    assert.deepEqual(read(slotFile(root, 5)).owner, successor);
    assert.equal(fs.existsSync(path.join(root, "recovered-run-5.json")), false);
    reservation.release();
  }
});

test("the Windows census proves a slot owner by its creation time and looks it up only when that differs", () => {
  const coordinator = { pid: 40, start: "639335993065976064" };
  const census = created => JSON.stringify([
    { ProcessId: 40, ParentProcessId: 1, Name: "node.exe", CommandLine: "node scripts/test-suite.mjs", Created: created },
    { ProcessId: 41, ParentProcessId: 40, Name: "node.exe", CommandLine: "node vitest", Created: created + 1000 }]);
  const asked = [];
  const foreign = (created, current) => windowsVitestProcesses(census(created), 99, { accounted: new Map([[40, coordinator]]),
    identify: pid => { asked.push(pid);return current; } });
  assert.deepEqual(foreign(13442476106597, { pid: 40, start: "639335999999999999" }), []);
  assert.deepEqual(asked, []);
  assert.deepEqual(foreign(13442476106598, { pid: 40, start: "639335999999999999" }), [41]);
  assert.deepEqual(foreign(13442476106598, coordinator), []);
  assert.deepEqual(asked, [40, 40]);
});

test("a process that cannot be read proves nothing to the Windows census, which asks about it once", () => {
  const coordinator = { pid: 40, start: "639335993065976064" }, asked = [];
  const raw = JSON.stringify([{ ProcessId: 40, ParentProcessId: 1, Name: "service.exe", CommandLine: null, Created: 13442476106598 },
    ...[41, 42, 43].map(pid => ({ ProcessId: pid, ParentProcessId: 40, Name: "node.exe", CommandLine: "node vitest", Created: 13442476107000 }))]);
  assert.deepEqual(windowsVitestProcesses(raw, 99, { accounted: new Map([[40, coordinator]]),
    identify: pid => { asked.push(pid);throw new Error("Process start identity unavailable"); } }), [41, 42, 43]);
  assert.deepEqual(asked, [40]);
});
