import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { withReservationClock } from "./fixtures/reservation-clock.mjs";
import * as queue from "../../../scripts/test-suite-process.mjs";

const { acquire, acquireWaiting, processIdentity, read, slotFile, waitForUnit, windowsVitestProcesses } = queue;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-waiting-"));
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

function remembering(machine, changes = {}) {
  const asked = { alone: 0, together: 0 };
  const identify = queue.rememberingIdentity({
    exists: pid => machine.has(pid),
    identify: pid => { if (pid === own.pid) return own;asked.alone++;return machine.has(pid) ? { pid, start: machine.get(pid) } : null; },
    findRunning: identities => { asked.together++;return identities.filter(({ pid, start }) => machine.get(pid) === start); },
    ...changes,
  });
  return { asked, identify };
}

test("a run waiting behind a full pool starts at most three PowerShell processes a minute", windows, async () => {
  const { root, machine } = fullPool("simulated-windows", 4001000);
  const launches = { identity: 0, memory: 0, census: 0 };
  const exec = childProcess.execFileSync, kill = process.kill;
  childProcess.execFileSync = (file, args) => {
    assert.equal(file, "powershell.exe");
    const script = args.at(-1);
    if (script.includes("FreeVirtualMemory")) { launches.memory++;return String(64000 * 1024); }
    if (script.includes("Win32_Process")) { launches.census++;return "[]"; }
    launches.identity++;
    const pids = /Get-Process -Id ([\d,]+)/.exec(script)[1].split(",").map(Number);
    const started = pid => pid === own.pid ? own.start : machine.get(pid);
    return script.includes("NoProcessFoundForGivenId") ? started(pids[0]) ?? "absent" : pids.filter(started).map(pid => `${pid} ${started(pid)}`).join("\r\n");
  };
  process.kill = (pid, signal) => {
    if (signal !== 0 || pid === own.pid) return kill.call(process, pid, signal);
    if (!machine.has(pid)) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    return true;
  };
  syncBuiltinESMExports();
  let polls = 0;
  try {
    await withReservationClock(() => assert.rejects(acquireWaiting("waiting run", { root, waitMs: 180000, onWait: () => { polls++; } }), poolFull));
  } finally { childProcess.execFileSync = exec;process.kill = kill;syncBuiltinESMExports(); }
  assert.ok(polls >= 80, `the run polls every two seconds for three minutes: ${polls}`);
  const total = launches.identity + launches.memory + launches.census;
  assert.ok(total <= 9, `${total} PowerShell launches in three minutes: ${JSON.stringify(launches)}`);
  assert.equal(launches.census, 0);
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

test("a dead run's slot is recovered at the next poll, or within a minute when another process has its pid", async () => {
  for (const [name, pid, change, limitMs] of [
    ["gone", 4005000, machine => machine.delete(4005001), 2000],
    ["reused", 4006000, machine => machine.set(4006001, "639335999999999999"), 60000],
  ]) {
    const { root, machine } = fullPool(name, pid);
    for (const file of fs.readdirSync(root).filter(entry => entry.startsWith("waiting-"))) fs.unlinkSync(path.join(root, file));
    let polls = 0, changedAt;
    await withReservationClock(async () => {
      const reservation = await acquireWaiting("next run", { ...options(root), identify: remembering(machine).identify, waitMs: 300000,
        onWait: () => { if (++polls === 5) { change(machine);changedAt = Date.now(); } } });
      const waitedMs = Date.now() - changedAt;
      assert.ok(waitedMs > 0 && waitedMs <= limitMs, `${name}: admitted ${waitedMs} ms later`);
      assert.equal(reservation.slot, 1);
      assert.equal(read(path.join(root, "recovered-run-1.json")).owner.pid, pid + 1);
      reservation.release();
    });
    assert.deepEqual([2, 3, 4].map(slot => read(slotFile(root, slot)).token), ["run-2", "run-3", "run-4"]);
  }
});

test("a run that takes over a dead run's pid keeps its reservation, and the dead run's slot is recovered within two polls", async () => {
  for (const [name, pid, changes] of [
    ["taken-over", 4007000, {}],
    ["taken-over-alone", 4008000, { findRunning: () => { throw new Error("PowerShell did not start"); } }],
  ]) {
    const { root, machine } = fullPool(name, pid);
    for (const file of fs.readdirSync(root).filter(entry => entry.startsWith("waiting-"))) fs.unlinkSync(path.join(root, file));
    const dead = machine.get(pid + 1), successor = { pid: pid + 1, start: "639335999999999999" };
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
