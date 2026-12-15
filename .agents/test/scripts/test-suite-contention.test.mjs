import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { withReservationClock } from "./fixtures/reservation-clock.mjs";
import { acquire, acquireWaiting, atomic, processIdentity, read, recoverReservations, waitForUnit, withProbeCleanupGuard } from "../../../scripts/test-suite-process.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-bounded-contention-"));
console.log(`Bounded contention scratch: ${scratch}`);
const owner = processIdentity(process.pid);
const options = root => ({ root, identify: pid => pid === owner.pid ? owner : null, memory: () => 8192, census: () => [], guardWaitMs: 60 });
const fault = code => Object.assign(new Error(`injected transient ${code}`), { code });
const cases = [];
const check = async (name, action) => {
  try { await action(); console.log(`PASS: ${name}`); }
  catch (error) { cases.push({ name, error }); console.error(`FAIL: ${name}`, error); }
};

await check("a second process holds a live guard until the bounded waiter observes it", async () => {
  const root = path.join(scratch, "live-guard");fs.mkdirSync(root);
  const guard = path.join(root, "guard.json"), stop = path.join(root, "release");
  const source = `import fs from 'node:fs';import {processIdentity} from ${JSON.stringify(new URL("../../../scripts/test-suite-process.mjs", import.meta.url).href)};
const owner=processIdentity(process.pid);fs.writeFileSync(process.argv[2],JSON.stringify({owner}),{flag:'wx'});process.send(owner);
const deadline=Date.now()+20000;while(!fs.existsSync(process.argv[3])&&Date.now()<deadline)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
fs.unlinkSync(process.argv[2]);process.disconnect();`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source, process.argv[1], guard, stop], { windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let stderr = "";child.stderr.on("data", value => { stderr += value; });
  const closed = new Promise((resolve, reject) => { child.once("error", reject);child.once("close", (code, signal) => resolve({ code, signal })); });
  try {
    const peer = await new Promise((resolve, reject) => { child.once("message", resolve);child.once("exit", () => reject(new Error(stderr || "holder exited before publication"))); });
    let waits = 0;
    const reservation = await acquireWaiting("real guard waiter", { ...options(root), waitMs: 1000,
      identify: pid => pid === peer.pid ? peer : pid === owner.pid ? owner : null,
      onWait: row => {
        assert.equal(row.waiting, "guard");
        if (waits++ > 0) return;
        assert.deepEqual(read(guard).owner, peer);
        fs.writeFileSync(stop, "release");
      } });
    assert.ok(waits > 0);reservation.release();
  } finally { fs.writeFileSync(stop, "release");assert.deepEqual(await closed, { code: 0, signal: null }, stderr); }
});

await check("a sub-100 ms admission budget retries a guard that clears early", async () => {
  const root = path.join(scratch, "fractional-guard-wait");
  fs.mkdirSync(root);
  const guard = path.join(root, "guard.json");
  fs.writeFileSync(guard, JSON.stringify({ owner }));
  const now = Date.now, timer = globalThis.setTimeout;
  const start = now();
  let clock = start;
  Date.now = () => clock;
  globalThis.setTimeout = (callback, delay, ...args) => {
    clock += delay;
    if (clock - start >= 10 && fs.existsSync(guard)) fs.unlinkSync(guard);
    return timer(callback, 0, ...args);
  };
  try {
    const reservation = await acquireWaiting("fractional wait", { ...options(root), waitMs: 80 });
    assert.ok(clock >= start + 10 && clock < start + 80);
    reservation.release();
  } finally { Date.now = now;globalThis.setTimeout = timer; }
});

for (const [budget, releaseAt, setupMs = 0] of [[300, 160], [5200, 5050], [5200, 5200], [80, 80, 30], [80, 81, 81], [80, 45, 25], [80, 84, 25]]) {
  await check(`an admitted unit handles guard turnover at ${releaseAt} ms of a ${budget} ms budget after ${setupMs} ms of setup`, async () => {
    const root = path.join(scratch, `unit-guard-${budget}-${releaseAt}`);
    const config = options(root);
    const reservation = acquire("already admitted", config);
    const guard = path.join(root, "guard.json");
    fs.writeFileSync(guard, JSON.stringify({ owner }));
    const now = Date.now, wait = Atomics.wait, timer = globalThis.setTimeout, mkdir = fs.mkdirSync;
    const began = now();
    let clock = began, released = false, observed = 0;
    const advance = delay => {
      clock += delay;
      if (!released && clock - began >= releaseAt) {
        assert.deepEqual(read(guard).owner, owner);
        assert.equal(read(reservation.file).token, reservation.record.token);
        fs.unlinkSync(guard);
        released = true;
      }
    };
    Date.now = () => clock;
    fs.mkdirSync = (directory, ...args) => {
      const result = mkdir(directory, ...args);
      if (directory === root) advance(setupMs);
      return result;
    };
    Atomics.wait = (_view, _index, _expected, delay) => { advance(delay);return "timed-out"; };
    globalThis.setTimeout = (callback, delay, ...args) => { advance(delay);return timer(callback, 0, ...args); };
    try {
      const result = waitForUnit(reservation, { ...config, deadline: began + budget,
        census: () => { observed++;return []; } });
      if (releaseAt >= budget) {
        await assert.rejects(result, /Reservation transaction unavailable/);
        assert.equal(observed, 0);
      } else {
        assert.deepEqual(await result, { freeMb: 8192 });
        assert.equal(observed, 1);
        assert.ok(clock - began < budget, `guard cleared after ${clock - began} ms of the ${budget} ms wait`);
      }
      const clearsWithinAttempt = releaseAt <= budget || setupMs >= releaseAt;
      assert.equal(released, clearsWithinAttempt);
      if (!clearsWithinAttempt) {
        assert.equal(clock - began, budget);
        assert.deepEqual(read(guard).owner, owner);
        assert.equal(read(reservation.file).token, reservation.record.token);
      }
    } finally {
      Date.now = now;Atomics.wait = wait;globalThis.setTimeout = timer;fs.mkdirSync = mkdir;
      if (fs.existsSync(guard)) fs.unlinkSync(guard);
      reservation.release();
    }
  });
}

for (const reason of ["memory", "vitest processes"]) {
  await check(`an admitted unit does not resample ${reason} at expiry`, async () => {
    const root = path.join(scratch, `unit-${reason}-expiry`), config = options(root);
    const reservation = acquire("unit", config);
    try {
      await withReservationClock(async () => {
        let samples = 0;
        await assert.rejects(waitForUnit(reservation, { ...config, deadline: Date.now() + 80,
          memory: () => reason === "memory" && ++samples === 1 ? 1000 : 8192,
          census: () => reason === "vitest processes" && ++samples === 1 ? [800001] : [],
        }), reason === "memory" ? /below the/ : /still present/);
        assert.equal(samples, 1);
      });
    } finally { reservation.release(); }
  });
}

await check("zero-wait admission attempts a live guard once and succeeds when free", async () => {
  const root = path.join(scratch, "zero-wait-live"), config = options(root);
  fs.mkdirSync(root);
  const guard = path.join(root, "guard.json");
  fs.writeFileSync(guard, JSON.stringify({ owner }));
  const wait = Atomics.wait;
  let sleeps = 0;
  Atomics.wait = () => { sleeps++;fs.unlinkSync(guard);return "timed-out"; };
  try {
    await assert.rejects(acquireWaiting("contended", config), error => error.guardHeld === true);
    assert.equal(sleeps, 0);
    assert.deepEqual(read(guard).owner, owner);
  } finally {
    Atomics.wait = wait;
    if (fs.existsSync(guard)) fs.unlinkSync(guard);
  }
  const reservation = await acquireWaiting("free", config);
  reservation.release();
});

await check("zero-wait memory refusal does not invent a queue position", async () => {
  const root = path.join(scratch, "zero-wait-memory");
  await assert.rejects(acquireWaiting("no queue", { ...options(root), memory: () => 1024 }), error => {
    assert.match(error.message, /Free memory 1024 MB is below the 3072 MB required for admission/);
    assert.match(error.message, /holders: none/);
    assert.doesNotMatch(error.message, /queue position/);
    return true;
  });
  assert.deepEqual(fs.readdirSync(root), []);
});

for (const [observation, code] of [["read", "EIO"], ["identity", "EIO"], ["identity", "EACCES"]]) await check(`a hard guard ${observation} error remains visible (${code})`, () => withReservationClock(async () => {
  const root = path.join(scratch, `hard-guard-${observation}-${code}`), config = options(root);
  const guard = path.join(root, "guard.json"), guardOwner = { pid: 800001, start: "live guard" };
  const bytes = JSON.stringify({ owner: guardOwner }), refused = fault(code);
  fs.mkdirSync(root);
  fs.writeFileSync(guard, bytes);
  const open = fs.openSync, readFile = fs.readFileSync;
  let guardFd, attempts = 0;
  fs.openSync = (file, ...args) => {
    const fd = open(file, ...args);
    if (file === guard && observation === "read") guardFd = fd;
    return fd;
  };
  fs.readFileSync = (file, ...args) => {
    if (file === guardFd) { attempts++; throw refused; }
    return readFile(file, ...args);
  };
  try {
    await assert.rejects(acquireWaiting("waiter", { ...config, waitMs: 80,
      identify: pid => {
        if (pid !== guardOwner.pid) return config.identify(pid);
        if (observation === "identity") { attempts++; throw refused; }
        return guardOwner;
      },
      census: () => assert.fail("failed guard inspection must prevent census"),
    }), error => error.cause === refused && error.message.includes(code));
    assert.equal(attempts, 1);
    assert.equal(readFile(guard, "utf8"), bytes);
  } finally { fs.openSync = open; fs.readFileSync = readFile; }
}));

await check("an unavailable process table keeps the guard held and retains the cause", () => withReservationClock(async () => {
  const root = path.join(scratch, "unavailable-guard-owner"), config = options(root);
  const guard = path.join(root, "guard.json"), guardOwner = { pid: 800001, start: "held guard" };
  const bytes = JSON.stringify({ owner: guardOwner }), unavailable = new Error("process table unreadable");
  fs.mkdirSync(root);
  fs.writeFileSync(guard, bytes);
  try {
    assert.throws(() => acquire("unavailable identity", { ...config,
      identify: pid => { if (pid === guardOwner.pid) throw unavailable; return config.identify(pid); },
    }), error => error.guardHeld === true && error.cause === unavailable && /process table unreadable/.test(error.message));
    assert.deepEqual(fs.readdirSync(root), ["guard.json"]);
    assert.equal(fs.readFileSync(guard, "utf8"), bytes);
  } finally { fs.unlinkSync(guard); }
}));

await check("release leaves the owned slot when a retirement retry would reach expiry", () => {
  const root = path.join(scratch, "retirement-expiry"), config = options(root);
  const reservation = acquire("terminal", config);
  reservation.update({ phase: "exited" });
  const before = read(reservation.file);
  const now = Date.now, wait = Atomics.wait, unlink = fs.unlinkSync;
  let clock = now(), attempts = 0;
  Date.now = () => clock;
  Atomics.wait = (_view, _index, _expected, delay) => { clock += delay;return "timed-out"; };
  fs.unlinkSync = file => {
    if (file === reservation.file && ++attempts === 1) { clock += 14999;throw fault("EBUSY"); }
    return unlink(file);
  };
  try {
    assert.throws(() => reservation.release(), /EBUSY/);
    assert.equal(attempts, 1);
    assert.deepEqual(read(reservation.file), before);
  } finally { Date.now = now;Atomics.wait = wait;fs.unlinkSync = unlink; }
  reservation.release();
});

await check("reviewer cleanup counts store inspection against guard turnover", () => {
  const root = path.join(scratch, "probe-inspection-cutoff"), config = options(root);
  const peer = acquire("peer", config);
  const before = read(peer.file);
  const guard = path.join(root, "guard.json");
  fs.writeFileSync(guard, JSON.stringify({ owner }));
  const now = Date.now, wait = Atomics.wait, stat = fs.lstatSync;
  const began = now();
  let clock = began, inspected = false, calls = 0;
  Date.now = () => clock;
  fs.lstatSync = (file, ...args) => {
    if (file === root && !inspected) { inspected = true;clock += 3000; }
    return stat(file, ...args);
  };
  Atomics.wait = (_view, _index, _expected, delay) => {
    clock += delay;
    if (clock >= began + 16000 && fs.existsSync(guard)) fs.unlinkSync(guard);
    return "timed-out";
  };
  try {
    assert.throws(() => withProbeCleanupGuard(() => { calls++;return {}; }, { root }), /Reservation transaction unavailable/);
    assert.equal(calls, 0);
    assert.deepEqual(read(guard).owner, owner);
    assert.deepEqual(read(peer.file), before);
  } finally {
    Date.now = now;Atomics.wait = wait;fs.lstatSync = stat;
    if (fs.existsSync(guard)) fs.unlinkSync(guard);
    peer.release();
  }
});

await check("admission waits for changing foreign processes before reclaiming an interrupted slot", async () => {
  const root = path.join(scratch, "foreign-before-recovery");
  fs.mkdirSync(root);
  const file = path.join(root, "reservation.json");
  const previous = { token: "interrupted", owner: { pid: 800001, start: "gone" }, phase: "exited" };
  fs.writeFileSync(file, JSON.stringify(previous));
  const archive = path.join(root, "recovered-interrupted.json");
  const workers = [1, 2].map(() => spawn(process.execPath, ["-e", "process.stdin.resume()"], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] }));
  const exits = workers.map(child => new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => code === 0 && signal === null ? resolve() : reject(new Error("Foreign fixture exited unexpectedly")));
  }));
  try {
    await Promise.all(workers.map(child => new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    })));
    let observed;
    const waits = [];
    const reservation = await acquireWaiting("after foreign processes", {
      ...options(root), slots: 1, waitMs: 2000, pollMs: 5,
      census: () => {
        observed = workers.find(child => child.exitCode === null && child.signalCode === null);
        return observed ? [observed.pid] : [];
      },
      onWait: row => {
        assert.equal(row.waiting, "vitest processes");
        assert.match(row.detail, new RegExp(String(observed.pid)));
        assert.deepEqual(read(file), previous);
        assert.equal(fs.existsSync(archive), false);
        if (!observed.stdin.writableEnded) {
          waits.push(observed.pid);
          observed.stdin.end();
        }
      },
    });
    assert.deepEqual(waits, workers.map(child => child.pid));
    const { recoveredAt, ...archived } = read(archive);
    assert.ok(Number.isFinite(Date.parse(recoveredAt)));
    assert.deepEqual(archived, previous);
    assert.equal(read(file).token, reservation.record.token);
    reservation.release();
  } finally {
    for (const child of workers) child.stdin.end();
    await Promise.all(exits);
  }
});

await check("live guard contention does not publish a recovery claim", async () => {
  const root = path.join(scratch, "healthy-guard");
  fs.mkdirSync(root);
  const guard = path.join(root, "guard.json");
  fs.writeFileSync(guard, JSON.stringify({ owner }));
  const link = fs.linkSync;
  let claims = 0;
  fs.linkSync = (from, to) => {
    if (to === path.join(root, "guard-recovery.json")) claims++;
    return link(from, to);
  };
  try {
    const reservation = await acquireWaiting("wait behind a healthy guard", {
      ...options(root), waitMs: 2000, pollMs: 5,
      onWait: row => {
        assert.equal(row.waiting, "guard");
        assert.match(row.detail, new RegExp(String(owner.pid)));
        assert.deepEqual(read(guard).owner, owner);
        fs.unlinkSync(guard);
      },
    });
    reservation.release();
    assert.equal(claims, 0);
  } finally { fs.linkSync = link; }
});

for (const unknown of [false, true]) await check(`a final held guard preserves the last observed ${unknown ? "unknown slot" : "occupied slot"} blocker`, async () => {
  const root = path.join(scratch, unknown ? "unknown-then-guard" : "slot-then-guard");
  const config = { ...options(root), slots: 1 };
  const holder = unknown ? null : acquire("occupied", config);
  const file = path.join(root, "reservation.json");
  if (unknown) {
    fs.mkdirSync(root);
    fs.writeFileSync(file, JSON.stringify({ phase: "running", owner: { pid: 800001, start: "gone" } }));
  }
  const before = read(file);
  const blocker = unknown ? "unknown reservation" : "reservation";
  const guard = path.join(root, "guard.json");
  const now = Date.now, wait = Atomics.wait;
  let clock = now();
  const waits = [];
  Date.now = () => clock;
  Atomics.wait = (view, index, expected, duration) => {
    clock += duration;
    return "timed-out";
  };
  try {
    await assert.rejects(acquireWaiting("queued", {
      ...config, waitMs: 200, pollMs: 5,
      onWait: row => {
        waits.push(row.waiting);
        if (row.waiting === blocker) fs.writeFileSync(guard, JSON.stringify({ owner }), { flag: "wx" });
        else clock += 200;
      },
    }), unknown
      ? /Existing suite unknown; inspect .*reservation\.json.*last guard observation.*recorded guard owner PID/
      : /Existing suite running in every slot.*last guard observation.*recorded guard owner PID/);
    assert.deepEqual(waits, [blocker, "guard"]);
    assert.deepEqual(read(guard).owner, owner);
    assert.deepEqual(read(file), before);
  } finally {
    Date.now = now;Atomics.wait = wait;
    if (fs.existsSync(guard)) fs.unlinkSync(guard);
    holder?.release();
  }
});

for (const freeMb of [1024, 8192]) await check(`initial admission keeps the truthful refusal after a retry samples ${freeMb} MB at expiry`, async () => {
  const root = path.join(scratch, `late-retry-memory-${freeMb}`);
  const config = options(root);
  const run = "first attempt holder";
  const holder = acquire(run, { ...config, memory: () => 12288 });
  const token = holder.record.token;
  const clock = boundaryClock(80, 0);
  let samples = 0, censuses = 0, waits = 0, released = false;
  try {
    await assert.rejects(acquireWaiting(run, {
      ...config, waitMs: 80, pollMs: 1,
      memory: () => {
        if (++samples === 1) return 12288;
        clock.expire();
        return freeMb;
      },
      census: () => { censuses++; return []; },
      onWait: row => {
        waits++;
        assert.equal(row.waiting, "reservation");
        assert.equal(row.holder.run, run);
        assert.equal(row.freeMb, 12288);
        if (freeMb === 1024) {
          holder.release();
          released = true;
        }
      },
    }), error => {
      if (freeMb === 1024) {
        assert.equal(error.freeMb, 1024);
        assert.equal(error.requiredMb, 3072);
        assert.equal(error.holder, undefined);
        assert.match(error.message, /below the 3072 MB base admission floor/);
        assert.doesNotMatch(error.message, /Existing suite|12288 MB|queue position|holders:/);
        assert.equal(fs.existsSync(holder.file), false);
      } else {
        assert.equal(error.freeMb, 12288);
        assert.equal(error.holder.run, run);
        assert.match(error.message, /Existing suite running/);
        assert.equal(read(holder.file).token, token);
      }
      return true;
    });
    assert.equal(samples, 2);
    assert.equal(censuses, 1);
    assert.equal(waits, 1);
    assert.equal(fs.readdirSync(root).some(name => name.startsWith("waiting-")), false);
  } finally {
    clock.restore();
    if (!released) holder.release();
  }
});

await check("low memory observed before guard entry does not describe unobserved holders", async () => {
  const root = path.join(scratch, "unobserved-live-holder"), config = options(root);
  const holder = acquire("healthy peer", config), clock = boundaryClock(80, 0);
  const bytes = fs.readFileSync(holder.file);
  try {
    await assert.rejects(acquireWaiting("unobserved holder", { ...config, waitMs: 80,
      memory: () => { clock.expire(); return 1024; },
      census: () => assert.fail("expiry before guard must skip census"),
    }), error => {
      assert.match(error.message, /Free memory 1024 MB is below the 3072 MB base admission floor/);
      assert.doesNotMatch(error.message, /holders:|required for admission/);
      return true;
    });
    assert.deepEqual(fs.readFileSync(holder.file), bytes);
  } finally { clock.restore(); holder.release(); }
});

for (const freeMb of [8192, 1024]) await check(`a unit preserves a hard peer read failure at ${freeMb} MB`, async () => {
  const root = path.join(scratch, `hard-peer-read-${freeMb}`), config = options(root);
  const holder = acquire("unit owner", config), peer = acquire("unit peer", config);
  const readFile = fs.readFileSync, bytes = readFile(peer.file), refused = fault("EIO");
  const clock = boundaryClock(80, 0);
  let censuses = 0;
  fs.readFileSync = (file, ...args) => {
    if (file === peer.file) {
      if (freeMb === 1024) clock.expire();
      throw refused;
    }
    return readFile(file, ...args);
  };
  try {
    await assert.rejects(waitForUnit(holder, { ...config, deadline: clock.deadline,
      memory: () => freeMb, census: () => { censuses++; return []; },
    }), error => error === refused);
    assert.equal(censuses, 0);
    assert.deepEqual(readFile(peer.file), bytes);
  } finally { fs.readFileSync = readFile; clock.restore(); peer.release(); holder.release(); }
});

for (const observation of ["read", "identity"]) await check(`a failed waiting-row ${observation} prevents a newcomer passing a live waiter`, async () => {
  const root = path.join(scratch, `hard-queue-${observation}`);
  fs.mkdirSync(root);
  const file = path.join(root, "waiting-older.json"), older = { pid: 800001, start: "older" };
  const bytes = JSON.stringify({ token: "older", owner: older, pool: "writer", run: "older",
    arrivedAt: "2020-01-01T00:00:00Z" });
  fs.writeFileSync(file, bytes);
  const config = options(root), readFile = fs.readFileSync, refused = fault("EIO");
  fs.readFileSync = (target, ...args) => {
    if (target === file && observation === "read") throw refused;
    return readFile(target, ...args);
  };
  try {
    await assert.rejects(acquireWaiting("newcomer", { ...config, waitMs: 80,
      identify: pid => {
        if (pid !== older.pid) return config.identify(pid);
        if (observation === "identity") throw refused;
        return older;
      },
    }).then(reservation => { reservation.release(); }), error => error === refused);
    assert.deepEqual(fs.readdirSync(root), ["waiting-older.json"]);
    assert.equal(readFile(file, "utf8"), bytes);
  } finally { fs.readFileSync = readFile; }
});

await check("an inconclusive slot check cannot grant admission over a live lease", async () => {
  const root = path.join(scratch, "failed-occupied-slot"), config = options(root);
  const holder = acquire("live holder", config);
  acquire("settle marker", config).release();
  const exists = fs.existsSync, lstat = fs.lstatSync, readFile = fs.readFileSync, bytes = readFile(holder.file), refused = fault("EIO");
  let censuses = 0;
  fs.existsSync = file => file === holder.file ? false : exists(file);
  fs.lstatSync = (file, ...args) => {
    if (file === holder.file) throw refused;
    return lstat(file, ...args);
  };
  fs.readFileSync = (file, ...args) => {
    if (file === holder.file) throw refused;
    return readFile(file, ...args);
  };
  try {
    await assert.rejects(acquireWaiting("newcomer", { ...config, waitMs: 80,
      census: () => { censuses++; return []; },
    }), error => error === refused);
    assert.deepEqual(readFile(holder.file), bytes);
    assert.equal(censuses, 0);
  } finally {
    fs.existsSync = exists; fs.lstatSync = lstat; fs.readFileSync = readFile;
    if (exists(holder.file) && read(holder.file).token === holder.record.token) holder.release();
  }
});

await check("a supervised peer with unknown identity prevents unit execution", async () => {
  const root = path.join(scratch, "unknown-supervised-peer"), config = options(root);
  const holder = acquire("unit owner", config), peer = acquire("supervised peer", { ...config, supervised: true });
  const peerOwner = { pid: 800001, start: "supervised peer" }, refused = fault("EIO");
  peer.update({ owner: peerOwner });
  const bytes = fs.readFileSync(peer.file);
  let censuses = 0;
  try {
    await assert.rejects(waitForUnit(holder, { ...config, deadline: Date.now() + 500,
      identify: pid => { if (pid === peerOwner.pid) throw refused; return config.identify(pid); },
      census: () => { censuses++; return []; },
    }), /Existing suite unknown.*reservation-2\.json/);
    assert.equal(censuses, 1);
    assert.deepEqual(fs.readFileSync(peer.file), bytes);
  } finally { peer.release(); holder.release(); }
});

for (const purpose of ["release", "probe cleanup", "manual recovery"]) {
  await check(`${purpose} retries a live guard beyond the original transaction window`, () => {
    const root = path.join(scratch, purpose);
    const config = { ...options(root), guardWaitMs: 5000 };
    const reservation = purpose === "manual recovery" ? null : acquire("terminal", config);
    const file = path.join(root, "reservation.json");
    const stale = { token: "recovery-wait", run: "dead", phase: "exited", owner: { pid: 800001, start: "gone" } };
    if (reservation) reservation.update({ phase: "exited" });
    else {
      fs.mkdirSync(root);
      fs.writeFileSync(file, JSON.stringify(stale));
    }
    const guard = path.join(root, "guard.json");
    fs.writeFileSync(guard, JSON.stringify({ owner }));
    const now = Date.now, wait = Atomics.wait;
    let clock = now(), waits = 0, calls = 0;
    Date.now = () => clock;
    Atomics.wait = (...args) => {
      if (waits === 3) return wait(...args);
      assert.deepEqual(read(guard).owner, owner);
      assert.equal(read(file).phase, "exited");
      clock += waits++ === 0 ? 4900 : 200;
      if (waits === 3) fs.unlinkSync(guard);
      return "timed-out";
    };
    try {
      if (purpose === "release") reservation.release();
      else if (purpose === "manual recovery") {
        assert.deepEqual(recoverReservations(config), [{ file, token: stale.token, run: stale.run }]);
        const { recoveredAt, ...archived } = read(path.join(root, "recovered-recovery-wait.json"));
        assert.ok(Number.isFinite(Date.parse(recoveredAt)));
        assert.deepEqual(archived, stale);
      }
      else withProbeCleanupGuard(() => { calls++;return {}; }, { root });
      assert.equal(waits, 3);
      assert.equal(calls, purpose === "probe cleanup" ? 1 : 0);
      assert.equal(fs.existsSync(file), purpose === "probe cleanup");
    } finally {
      Date.now = now;Atomics.wait = wait;
      if (fs.existsSync(guard)) fs.unlinkSync(guard);
      if (purpose === "probe cleanup") reservation.release();
    }
  });
}

for (const code of ["EEXIST", "EPERM", "EACCES", "EBUSY", "ENOENT"]) {
  for (const operation of ["waiting-read", "waiting-write", "reservation-read", "reservation-write", "claim-cleanup"]) {
    await check(`${operation} ${code} retries before admission`, async () => {
      const root = path.join(scratch, `${operation}-${code}`);fs.mkdirSync(root);
      const config = options(root);
      let holder;
      if (operation.startsWith("waiting")) holder = acquire("holder", { ...config, slots: 1 });
      if (operation === "reservation-read") fs.writeFileSync(path.join(root, "reservation.json"), JSON.stringify({ token: "dead", owner: { pid: 800001, start: "gone" }, phase: "reserved" }));
      if (operation === "claim-cleanup") fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner: { pid: 800001, start: "gone" } }));
      const method = operation.endsWith("read") ? "readFileSync" : operation === "claim-cleanup" ? "unlinkSync" : "writeFileSync";
      const original = fs[method], open = fs.openSync;
      const files = new Map();let injected = 0, waits = 0;
      fs.openSync = (file, ...args) => { const fd = open(file, ...args);files.set(fd, String(file));return fd; };
      fs[method] = (target, ...args) => {
        const file = typeof target === "number" ? files.get(target) : String(target);
        const affected = operation.startsWith("waiting") ? path.basename(file ?? "").startsWith("waiting-")
          : operation === "claim-cleanup" ? file === path.join(root, "guard-recovery.json")
          : operation === "reservation-write" ? file?.startsWith(path.join(root, "reservation.json.")) : file === path.join(root, "reservation.json");
        if (affected && injected++ === 0) throw fault(code);
        return original(target, ...args);
      };
      let result;
      try {
        result = await acquireWaiting("contention successor", { ...config, slots: 1, waitMs: 2000, pollMs: 5,
          onWait: () => { waits++;if (holder) { holder.release();holder = null; } } });
      } finally { fs[method] = original;fs.openSync = open;if (holder) holder.release(); }
      assert.ok(injected > 0);assert.ok(waits > 0 || operation === "claim-cleanup", "the failure must be retried, not swallowed");
      assert.equal(read(result.file).token, result.record.token);result.release();
      assert.equal(fs.existsSync(path.join(root, "guard.json")), false);
      assert.equal(fs.existsSync(path.join(root, "guard-recovery.json")), false);
    });
  }
}

await check("probe cleanup retries transient guard publication without replaying its callback", () => {
  const root = path.join(scratch, "probe");fs.mkdirSync(root);
  const link = fs.linkSync;let failures = 0, calls = 0;
  fs.linkSync = (from, to) => { if (to === path.join(root, "guard.json") && failures++ < 2) throw fault("EBUSY");return link(from, to); };
  try { withProbeCleanupGuard(() => { calls++;return {}; }, { root }); }
  finally { fs.linkSync = link; }
  assert.equal(calls, 1);assert.ok(failures >= 3);
});

for (const operation of ["readFileSync", "unlinkSync"]) {
  await check(`release retries ${operation} while retaining its terminal result`, () => {
    const root = path.join(scratch, `release-${operation}`), reservation = acquire("terminal", options(root));
    const original = fs[operation];let injected = 0;
    fs[operation] = (target, ...args) => { if (target === reservation.file && injected++ < 2) throw fault("EPERM");return original(target, ...args); };
    try { reservation.release(); } finally { fs[operation] = original; }
    assert.ok(injected >= 3);assert.equal(fs.existsSync(reservation.file), false);
  });
}

await check("published admission never retries when guard cleanup remains blocked", async () => {
  const root = path.join(scratch, "published"), guard = path.join(root, "guard.json");
  const unlink = fs.unlinkSync, rename = fs.renameSync;let publications = 0;
  fs.renameSync = (from, to) => { if (to === path.join(root, "reservation.json")) publications++;return rename(from, to); };
  fs.unlinkSync = file => { if (file === guard) throw fault("EBUSY");return unlink(file); };
  try { await assert.rejects(acquireWaiting("published once", { ...options(root), waitMs: 1000,
    onWait: () => assert.fail("published admission replayed") }), /injected transient EBUSY/); }
  finally { fs.unlinkSync = unlink;fs.renameSync = rename; }
  assert.equal(publications, 1);assert.equal(read(path.join(root, "reservation.json")).run, "published once");
});

await check("a guard replaced during recovery is never archived or removed", async () => {
  const root = path.join(scratch, "recovery-replacement");fs.mkdirSync(root);
  const guard = path.join(root, "guard.json"), saved = path.join(root, "saved-guard");
  fs.writeFileSync(guard, JSON.stringify({ owner: { pid: 800001, start: "dead" } }));
  const peer = { pid: 800002, start: "live" };let replaced = false;
  await assert.rejects(acquireWaiting("cannot steal successor", { ...options(root), waitMs: 100, pollMs: 5,
    identify: pid => {
      if (pid === 800001 && !replaced) { replaced = true;fs.renameSync(guard, saved);fs.writeFileSync(guard, JSON.stringify({ owner: peer })); }
      return pid === peer.pid ? peer : pid === owner.pid ? owner : null;
    } }), /Reservation transaction unavailable/);
  assert.equal(replaced, true);assert.deepEqual(read(guard), { owner: peer });
  assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
  assert.equal(fs.readdirSync(root).some(name => name.startsWith("recovered-guard-")), false);
});

for (const kind of ["guard", "claim"]) {
  for (const operation of ["lstatSync", "renameSync"]) {
    for (const failure of ["EIO", "missing", "EBUSY"]) {
      if (failure === "EBUSY" && process.platform !== "win32") continue;
      await check(`abandoned ${kind} recovery distinguishes ${failure} at ${operation}`, () => withReservationClock(async () => {
        const root = path.join(scratch, `recover-${kind}-${operation}-${failure}`), config = options(root);
        fs.mkdirSync(root);
        const guard = path.join(root, "guard.json");
        const target = kind === "guard" ? guard : path.join(root, "guard-recovery.json");
        const bytes = JSON.stringify({ owner: { pid: 800001, start: "abandoned guard" } });
        const claimBytes = JSON.stringify({ owner: { pid: 800002, start: "abandoned claim" } });
        fs.writeFileSync(guard, bytes);
        if (kind === "claim") fs.writeFileSync(target, claimBytes);
        const expected = fs.readFileSync(target, "utf8");
        const initialGuard = fs.readFileSync(guard, "utf8");
        const original = fs[operation], refused = fault(failure);
        let attempts = 0, waits = 0;
        fs[operation] = (file, ...args) => {
          if (file === target && (failure === "EIO" || attempts === 0)) {
            attempts++;
            if (failure !== "missing") throw refused;
            fs.unlinkSync(file);
          }
          return original(file, ...args);
        };
        const attempt = () => acquireWaiting("recover abandoned owner", { ...config, waitMs: 100, pollMs: 5,
          onWait: row => {
            waits++;
            if (failure !== "EBUSY") return;
            assert.equal(row.waiting, "reservation files");
            assert.match(row.detail, /EBUSY/);
            assert.equal(fs.readFileSync(target, "utf8"), expected);
          },
        });
        let reservation;
        try {
          if (failure === "EIO") {
            await assert.rejects(attempt(), error => error.cause === refused);
            assert.equal(attempts, 1);
            assert.equal(waits, 0);
            assert.equal(fs.readFileSync(target, "utf8"), expected);
            assert.equal(fs.readFileSync(guard, "utf8"), initialGuard);
            assert.deepEqual(fs.readdirSync(root).sort(), kind === "guard" ? ["guard.json"] : ["guard-recovery.json", "guard.json"]);
          } else {
            reservation = await attempt();
            assert.equal(attempts, 1);
            assert.equal(waits, failure === "EBUSY" ? 1 : 0);
          }
        } finally {
          fs[operation] = original;
          reservation?.release();
        }
        if (failure === "EIO") (await attempt()).release();
        const archives = fs.readdirSync(root).filter(name => name.startsWith(`recovered-${kind}-`));
        assert.equal(archives.length, failure === "missing" ? 0 : 1);
        if (archives.length) assert.equal(fs.readFileSync(path.join(root, archives[0]), "utf8"), expected);
      }));
    }
  }
}

await check("failed claim cleanup keeps the original guard recovery error", () => withReservationClock(async () => {
  const root = path.join(scratch, "recovery-and-cleanup-fail"), config = options(root);
  fs.mkdirSync(root);
  const guard = path.join(root, "guard.json"), claim = path.join(root, "guard-recovery.json");
  const bytes = JSON.stringify({ owner: { pid: 800001, start: "abandoned guard" } });
  fs.writeFileSync(guard, bytes);
  const rename = fs.renameSync, unlink = fs.unlinkSync, recoveryError = fault("EIO"), cleanupError = fault("EBUSY");
  let attempts = 0;
  fs.renameSync = (from, to) => {
    if (from === guard) { attempts++; throw recoveryError; }
    return rename(from, to);
  };
  fs.unlinkSync = file => { if (file === claim) throw cleanupError; return unlink(file); };
  try {
    await assert.rejects(acquireWaiting("both failures", { ...config, waitMs: 100, pollMs: 5 }), error => {
      assert.equal(error.reservationRetryUnsafe, true);
      assert.equal(error.cause, recoveryError);
      assert.deepEqual(error.errors, [recoveryError, cleanupError]);
      return true;
    });
    assert.equal(attempts, 1);
    assert.equal(fs.readFileSync(guard, "utf8"), bytes);
    assert.deepEqual(read(claim).owner, owner);
  } finally { fs.renameSync = rename; fs.unlinkSync = unlink; }
}));

if (process.platform === "win32") for (const failClaim of [false, true]) {
  await check(`failed sharing-probe cleanup preserves the rename cause (claim cleanup fails: ${failClaim})`, () => withReservationClock(async () => {
    const root = path.join(scratch, `sharing-probe-cleanup-${failClaim}`), config = options(root);
    fs.mkdirSync(root);
    const guard = path.join(root, "guard.json"), claim = path.join(root, "guard-recovery.json");
    const bytes = JSON.stringify({ owner: { pid: 800001, start: "abandoned guard" } });
    fs.writeFileSync(guard, bytes);
    const rename = fs.renameSync, unlink = fs.unlinkSync;
    const sharing = fault("EBUSY"), probeCleanup = fault("EIO"), claimCleanup = fault("EPERM");
    let attempts = 0, probe;
    fs.renameSync = (from, to) => {
      if (from === guard) { attempts++; throw sharing; }
      return rename(from, to);
    };
    fs.unlinkSync = file => {
      if (path.basename(file).startsWith("write-probe-")) { probe = file; throw probeCleanup; }
      if (failClaim && file === claim) throw claimCleanup;
      return unlink(file);
    };
    try {
      await assert.rejects(acquireWaiting("probe cleanup", { ...config, waitMs: 80 }), error => {
        assert.equal(error.reservationRetryUnsafe, true);
        const failedProbe = failClaim ? error.cause : error;
        assert.equal(failedProbe.cause, sharing);
        assert.deepEqual(failedProbe.errors, [sharing, probeCleanup]);
        if (failClaim) assert.deepEqual(error.errors, [failedProbe, claimCleanup]);
        return true;
      });
      assert.equal(attempts, 1);
      assert.equal(fs.readFileSync(guard, "utf8"), bytes);
      assert.equal(fs.existsSync(claim), failClaim);
      assert.ok(fs.existsSync(probe));
    } finally { fs.renameSync = rename; fs.unlinkSync = unlink; }
  }));
}

await check("cleanup and release preserve replacement guard and reservation owners", () => withReservationClock(async () => {
  const root = path.join(scratch, "cleanup-replacement");fs.mkdirSync(root);
  const guard = path.join(root, "guard.json"), peer = { owner: { pid: 800002, start: "live" } };
  await assert.rejects(acquireWaiting("cleanup must refuse", { ...options(root), waitMs: 500,
    census: () => { fs.renameSync(guard, path.join(root, "old-guard"));fs.writeFileSync(guard, JSON.stringify(peer));return []; },
    onWait: () => assert.fail("replacement guard caused a transaction replay") }), /ownership changed/);
  assert.deepEqual(read(guard), peer);assert.equal(read(path.join(root, "reservation.json")).run, "cleanup must refuse");
  const other = path.join(scratch, "slot-replacement"), reservation = acquire("old slot", options(other));
  fs.writeFileSync(reservation.file, JSON.stringify({ token: "new owner", owner: peer.owner }));
  assert.throws(() => reservation.release(), /ownership changed/);
  assert.equal(read(reservation.file).token, "new owner");
}));

await check("a denied private write probe refuses without retrying admission", async () => {
  const root = path.join(scratch, "denied"), open = fs.openSync;let waits = 0;
  fs.openSync = (file, ...args) => { if (String(file).startsWith(root + path.sep)) throw fault("EACCES");return open(file, ...args); };
  try { await assert.rejects(acquireWaiting("denied", { ...options(root), waitMs: 1000, onWait: () => waits++ }), /store not writable/); }
  finally { fs.openSync = open; }
  assert.equal(waits, 0);assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
});

await check("persistent file contention consumes the wait and leaves no admission", () => withReservationClock(async () => {
  const root = path.join(scratch, "persistent"), rename = fs.renameSync;let waits = 0;
  fs.renameSync = (from, to) => { if (to === path.join(root, "reservation.json")) throw fault("EPERM");return rename(from, to); };
  const began = Date.now();
  try { await assert.rejects(acquireWaiting("persistent", { ...options(root), waitMs: 120, pollMs: 5, onWait: () => waits++ }), /Reservation files busy.*EPERM.*waited.*Test Suite workflow/); }
  finally { fs.renameSync = rename; }
  assert.ok(Date.now() - began >= 120);assert.ok(waits > 0);
  assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
  assert.equal(fs.readdirSync(root).some(file => file.endsWith(".tmp") || file === "guard.json"), false);
}));

await check("a transient queue read cannot let a newcomer overtake an eligible waiter", async () => {
  const root = path.join(scratch, "queue-read");fs.mkdirSync(root);
  const row = path.join(root, "waiting-old.json");
  fs.writeFileSync(row, JSON.stringify({ token: "old", owner, pool: "writer", run: "older", arrivedAt: "2020-01-01T00:00:00Z" }));
  const original = fs.readFileSync;let failures = 0, waits = 0;
  fs.readFileSync = (target, ...args) => { if (target === row && failures++ === 0) throw fault("EPERM");return original(target, ...args); };
  let reservation;
  try { reservation = await acquireWaiting("newcomer", { ...options(root), waitMs: 1000, pollMs: 5,
    onWait: event => {
      waits++;assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
      if (event.waiting === "queue") fs.unlinkSync(row);
    } }); }
  finally { fs.readFileSync = original; }
  assert.ok(waits >= 2);reservation.release();
});

await check("an update retries only its own file operation and preserves a same-token replacement", () => withReservationClock(async () => {
  const root = path.join(scratch, "update"), reservation = acquire("update owner", options(root));
  const write = fs.writeFileSync, open = fs.openSync;let fd, failures = 0;
  fs.openSync = (file, ...args) => { const value = open(file, ...args);if (String(file).startsWith(reservation.file + ".")) fd = value;return value; };
  fs.writeFileSync = (target, ...args) => { if (target === fd && failures++ === 0) throw fault("EBUSY");return write(target, ...args); };
  try { reservation.update({ phase: "exited", exit: 0 }); }
  finally { fs.writeFileSync = write;fs.openSync = open; }
  assert.ok(failures >= 2);assert.equal(read(reservation.file).exit, 0);
  const replacement = path.join(root, "replacement");fs.writeFileSync(replacement, JSON.stringify({ ...reservation.record, run: "replacement" }));
  fs.renameSync(replacement, reservation.file);
  assert.throws(() => reservation.update({ exit: 1 }), /ownership changed/);
  assert.throws(() => reservation.release(), /ownership changed/);
  assert.equal(read(reservation.file).run, "replacement");assert.equal(read(reservation.file).exit, 0);
}));

await check("ownership loss takes priority over an unconfirmed local phase", () => {
  const root = path.join(scratch, "release-priority"), reservation = acquire("old owner", options(root));
  reservation.update({ phase: "running" });
  fs.writeFileSync(reservation.file, JSON.stringify({ token: "replacement" }));
  assert.throws(() => reservation.release(), /Reservation ownership changed/);
  assert.equal(read(reservation.file).token, "replacement");
});

for (const boundary of ["claim", "atomic"]) {
  await check(`${boundary} cleanup cannot extend a bounded admission or admit after expiry`, () => withReservationClock(async () => {
    const root = path.join(scratch, `deadline-${boundary}`);fs.mkdirSync(root);
    if (boundary === "claim") fs.writeFileSync(path.join(root, "guard.json"), JSON.stringify({ owner: { pid: 800001, start: "gone" } }));
    const unlink = fs.unlinkSync, write = fs.writeFileSync, open = fs.openSync;let began, fd, publications = 0;
    const started = Date.now();
    fs.openSync = (file, ...args) => { const value = open(file, ...args);if (String(file).startsWith(path.join(root, "reservation.json."))) fd = value;return value; };
    fs.writeFileSync = (target, ...args) => { if (boundary === "atomic" && target === fd && publications++ === 0) throw fault("EBUSY");return write(target, ...args); };
    fs.unlinkSync = file => {
      const affected = boundary === "claim" ? file === path.join(root, "guard-recovery.json") : String(file).startsWith(path.join(root, "reservation.json."));
      if (affected) { began ??= Date.now();if (Date.now() - began < 350) throw fault("EBUSY"); }
      return unlink(file);
    };
    try { await assert.rejects(acquireWaiting("deadline", { ...options(root), waitMs: 100, pollMs: 5 }), /EBUSY|expired|waited/); }
    finally { fs.unlinkSync = unlink;fs.writeFileSync = write;fs.openSync = open; }
    assert.ok(began);
    assert.equal(Date.now() - started, 100, "nested cleanup must share the original admission deadline");
    assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
  }));
}

await check("a failed slot publication does not consume a pool turn", async () => {
  const root = path.join(scratch, "alternation");fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "last-admitted.json"), JSON.stringify({ pool: "reviewer", token: "prior", at: "2020-01-01T00:00:00Z" }));
  fs.writeFileSync(path.join(root, "waiting-reviewer.json"), JSON.stringify({ token: "reviewer", owner, pool: "reviewer", run: "reviewer B", arrivedAt: "2020-01-01T00:00:00Z" }));
  const rename = fs.renameSync;let failures = 0, waits = 0;
  fs.renameSync = (from, to) => { if (to === path.join(root, "reservation.json") && failures++ === 0) throw fault("EPERM");return rename(from, to); };
  let reservation;
  try { reservation = await acquireWaiting("writer A", { ...options(root), waitMs: 1000, pollMs: 5,
    onWait: event => { waits++;assert.notEqual(event.waiting, "queue", "an unsuccessful admission cannot hand the turn back to reviewers"); } }); }
  finally { fs.renameSync = rename; }
  assert.ok(waits > 0);assert.equal(reservation.record.pool, "writer");reservation.release();
  assert.equal(read(path.join(root, "last-admitted.json")).pool, "writer");
});

await check("a transient published-file identity read retries without replaying publication", async () => {
  const root = path.join(scratch, "published-identity"), file = path.join(root, "reservation.json");
  const lstat = fs.lstatSync, rename = fs.renameSync;let publications = 0, failures = 0;
  fs.renameSync = (from, to) => { const result = rename(from, to);if (to === file) publications++;return result; };
  fs.lstatSync = (target, ...args) => { if (target === file && publications > 0 && failures++ === 0) throw fault("EBUSY");return lstat(target, ...args); };
  let reservation;
  try { reservation = await acquireWaiting("one publication", { ...options(root), waitMs: 1000 }); }
  finally { fs.lstatSync = lstat;fs.renameSync = rename; }
  assert.equal(publications, 1);assert.ok(failures >= 2);reservation.release();
});

for (const code of [null, "EPERM"]) {
  await check(`published update failure ${code ?? "untyped"} retains ownership without replay`, () => {
    const root = path.join(scratch, `published-update-${code}`), reservation = acquire("no child", options(root));
    const rename = fs.renameSync;let publications = 0;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      if (to === reservation.file && publications++ === 0) throw Object.assign(new Error("controlled fault after publication"), code ? { code } : {});
      return result;
    };
    try { assert.throws(() => reservation.update({ phase: "launching" }), /controlled fault after publication/); }
    finally { fs.renameSync = rename; }
    assert.equal(publications, 1);assert.equal(read(reservation.file).token, reservation.record.token);
    reservation.update({ phase: "exited" });reservation.release();
    assert.equal(fs.existsSync(reservation.file), false);
  });
}

await check("uncertain initial publication never retries admission", async () => {
  const root = path.join(scratch, "uncertain-admission"), file = path.join(root, "reservation.json"), rename = fs.renameSync;let publications = 0;
  fs.renameSync = (from, to) => { const result = rename(from, to);if (to === file) { publications++;throw fault("EPERM"); }return result; };
  try { await assert.rejects(acquireWaiting("published but refused", { ...options(root), waitMs: 1000,
    onWait: () => assert.fail("a published reservation was retried") }), /EPERM/); }
  finally { fs.renameSync = rename; }
  assert.equal(publications, 1);assert.equal(read(file).run, "published but refused");
});

await check("a foreign replacement is never adopted after a publication fault", () => {
  const root = path.join(scratch, "uncertain-replacement"), reservation = acquire("original", options(root));
  const replacement = path.join(root, "replacement"), peer = { ...reservation.record, run: "foreign generation" };
  fs.writeFileSync(replacement, JSON.stringify(peer));
  const rename = fs.renameSync;let injected = false;
  fs.renameSync = (from, to) => {
    const result = rename(from, to);
    if (to === reservation.file && !injected) { injected = true;rename(replacement, to);throw fault("EPERM"); }
    return result;
  };
  try { assert.throws(() => reservation.update({ phase: "launching" })); }
  finally { fs.renameSync = rename; }
  assert.throws(() => reservation.update({ phase: "exited" }), /ownership changed/);
  assert.throws(() => reservation.release(), /ownership changed/);
  assert.deepEqual(read(reservation.file), peer);
});

for (const bytes of ['{"pending":', "null", '{"pending":true,"pool":"writer"}']) {
  await check(`malformed admission marker stays intact: ${bytes}`, async () => {
    const root = fs.mkdtempSync(path.join(scratch, "malformed-marker-")), file = path.join(root, "last-admitted.json");
    fs.writeFileSync(file, bytes);
    await assert.rejects(acquireWaiting("cannot discard marker", { ...options(root), waitMs: 80, pollMs: 5 }), /record|marker/i);
    assert.equal(fs.readFileSync(file, "utf8"), bytes);assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
  });
}

await check("withdrawing a published waiter shares its deadline with a real live guard holder", async () => {
  const root = path.join(scratch, "withdraw-deadline"), config = { ...options(root), slots: 1 };
  const holder = acquire("occupied", config), guard = path.join(root, "guard.json"), start = path.join(root, "start"), stop = path.join(root, "stop");
  const published = path.join(root, "published"), sleeper = new Int32Array(new SharedArrayBuffer(4));
  const source = `import fs from 'node:fs';import {processIdentity} from ${JSON.stringify(new URL("../../../scripts/test-suite-process.mjs", import.meta.url).href)};
const [guard,start,stop,published]=process.argv.slice(2);
const owner=processIdentity(process.pid),sleeper=new Int32Array(new SharedArrayBuffer(4));process.send(owner);
const awaitMarker=(marker,deadline)=>{while(!fs.existsSync(marker)&&!fs.existsSync(stop)&&Date.now()<deadline)Atomics.wait(sleeper,0,0,5);};
awaitMarker(start,Date.now()+20000);
if(!fs.existsSync(stop)){
  if(!fs.existsSync(start))throw new Error("Waiter did not signal the guard holder");
  fs.writeFileSync(guard,JSON.stringify({owner}),{flag:'wx'});
  try{
    fs.writeFileSync(published,"published",{flag:'wx'});
    awaitMarker(stop,Date.now()+20000);
    if(!fs.existsSync(stop))throw new Error("Waiter did not release the guard holder");
  }finally{fs.unlinkSync(guard);}
}
process.disconnect();`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source, process.argv[1], guard, start, stop, published], { windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let stderr = "";child.stderr.on("data", value => { stderr += value; });
  const closed = new Promise((resolve, reject) => { child.once("error", reject);child.once("close", (code, signal) => resolve({ code, signal })); });
  let peer;
  try {
    peer = await new Promise((resolve, reject) => { child.once("message", resolve);child.once("exit", () => reject(new Error(stderr || "holder exited before readiness"))); });
    assert.equal(peer.pid, child.pid);
    const realNow = Date.now, realWait = Atomics.wait;
    await withReservationClock(async () => {
      let waits = 0;const began = Date.now();
      await assert.rejects(acquireWaiting("expired waiter", { ...config, waitMs: 100, pollMs: 5,
        identify: pid => pid === peer.pid ? peer : pid === owner.pid ? owner : null,
        onWait: () => {
          if (waits++ !== 0) return;
          assert.equal(fs.readdirSync(root).filter(file => file.startsWith("waiting-")).length, 1);
          assert.equal(fs.existsSync(guard), false, "the parent transaction released the guard before onWait");
          const requested = realNow();
          fs.writeFileSync(start, "start");
          while (!fs.existsSync(published) && realNow() - requested < 2000) realWait(sleeper, 0, 0, 5);
          assert.ok(fs.existsSync(published), "the child must publish before the waiter retries");
          assert.deepEqual(read(guard).owner, peer);
        } }), /waited/);
      assert.ok(waits > 0);assert.equal(Date.now() - began, 100, "withdrawal cannot add another guard wait");
    });
    assert.deepEqual(read(guard).owner, peer, "the child still owns the guard after withdrawal");
    assert.equal(fs.readdirSync(root).filter(file => file.startsWith("waiting-")).length, 1, "unavailable withdrawal preserves the waiting evidence");
  } finally {
    fs.writeFileSync(stop, "stop");
    const result = await closed;
    holder.release();
    assert.deepEqual(result, { code: 0, signal: null }, stderr);
    if (peer) console.log(`Withdrawal guard holder PID ${peer.pid}, start ${peer.start}, exited ${result.code}`);
  }
});

for (const code of ["EPERM", "EACCES", "EBUSY", "ENOENT"]) {
  await check(`owned write-probe cleanup ${code} retries without replaying a transaction`, async () => {
    const root = path.join(scratch, `probe-cleanup-${code}`), link = fs.linkSync, unlink = fs.unlinkSync;let guardFailures = 0, cleanupFailures = 0;
    fs.linkSync = (from, to) => { if (to === path.join(root, "guard.json") && guardFailures++ === 0) throw fault("EPERM");return link(from, to); };
    fs.unlinkSync = file => { if (path.basename(file).startsWith("write-probe-") && cleanupFailures++ === 0) throw fault(code);return unlink(file); };
    let reservation;
    try { reservation = await acquireWaiting("safe probe cleanup", { ...options(root), waitMs: 1000, pollMs: 5 }); }
    finally { fs.linkSync = link;fs.unlinkSync = unlink; }
    assert.ok(cleanupFailures >= 2);reservation.release();
    assert.equal(fs.readdirSync(root).some(file => file.startsWith("write-probe-")), false);
  });
}

await check("a waiting-row publication fault retains withdrawal bookkeeping at expiry", () => withReservationClock(async (advance) => {
  const root = path.join(scratch, "published-waiter"), config = { ...options(root), slots: 1 }, holder = acquire("occupied", config);
  const rename = fs.renameSync;
  let injected = false;
  fs.renameSync = (from, to) => {
    const result = rename(from, to);
    if (path.basename(to).startsWith("waiting-") && !injected) { injected = true;advance(90);throw fault("EBUSY"); }
    return result;
  };
  try { await assert.rejects(acquireWaiting("no child", { ...config, waitMs: 60 }), /EBUSY|waited/); }
  finally { fs.renameSync = rename; }
  assert.equal(injected, true);assert.equal(fs.readdirSync(root).some(file => file.startsWith("waiting-")), false);
  assert.equal(read(holder.file).token, holder.record.token);holder.release();
}));

for (const during of ["occupied-slot", "waiting-row"]) await check(`expiry on the ${during} read publishes no waiting row`, async () => {
  const root = path.join(scratch, `unpublished-${during}`), config = { ...options(root), slots: 1 }, holder = acquire("occupied", config);
  const staleFile = path.join(root, "waiting-dead.json");
  const stale = { token: "dead", owner: { pid: 800001, start: "gone" }, pool: "writer", run: "old", arrivedAt: new Date().toISOString() };
  if (during === "occupied-slot") fs.writeFileSync(staleFile, JSON.stringify(stale));
  const readFile = fs.readFileSync, rename = fs.renameSync, now = Date.now;
  let clock = now(), waitingWrites = 0, reads = 0, lookups = 0;
  Date.now = () => clock;
  fs.readFileSync = (file, ...args) => {
    const delayed = during === "occupied-slot" ? file === holder.file : path.basename(String(file)).startsWith("waiting-");
    if (delayed && reads++ === 0) clock += 100;
    return readFile(file, ...args);
  };
  fs.renameSync = (from, to) => {
    if (path.basename(to).startsWith("waiting-")) waitingWrites++;
    return rename(from, to);
  };
  try {
    await assert.rejects(acquireWaiting("no child", { ...config, waitMs: 60,
      identify: pid => { lookups++; return config.identify(pid); },
    }), during === "occupied-slot" ? /observed reservation for occupied in slot 1; identity check pending.*waited/ : /Existing suite running in every slot.*waited/);
    if (during === "occupied-slot") assert.equal(lookups, 0);
    assert.ok(reads > 0);
    assert.equal(waitingWrites, 0);
    assert.deepEqual(read(holder.file), holder.record);
    assert.deepEqual(fs.readdirSync(root).filter(file => file.startsWith("waiting-")), during === "occupied-slot" ? ["waiting-dead.json"] : []);
    if (during === "occupied-slot") assert.deepEqual(read(staleFile), stale);
  } finally {
    Date.now = now;fs.readFileSync = readFile;fs.renameSync = rename;
    holder.release();
  }
});

await check("guard recovery preserves the observed generation if identity verification consumes the deadline", async () => {
  const root = path.join(scratch, "guard-recovery-expiry"), config = options(root);
  fs.mkdirSync(root);
  const guard = path.join(root, "guard.json");
  const old = { owner: { pid: 800001, start: "gone" } };
  fs.writeFileSync(guard, JSON.stringify(old));
  const now = Date.now, start = now();
  let clock = start, observations = 0;
  Date.now = () => clock;
  try {
    await assert.rejects(acquireWaiting("late guard recovery", { ...config, waitMs: 80,
      identify: pid => {
        if (pid === old.owner.pid && ++observations === 2) clock = start + 81;
        return config.identify(pid);
      },
    }), error => error.guardHeld === true);
    assert.equal(observations, 2);
    assert.deepEqual(read(guard), old);
    assert.deepEqual(fs.readdirSync(root), ["guard.json"]);
  } finally { Date.now = now; }
});

for (const during of ["census", "archive publication"]) await check(`expiry during ${during} preserves the interrupted slot`, async () => {
  const root = path.join(scratch, `recovery-expiry-${during}`), config = options(root);
  fs.mkdirSync(root);
  const file = path.join(root, "reservation.json"), archive = path.join(root, "recovered-old.json");
  const previous = { token: "old", owner: { pid: 800001, start: "gone" }, phase: "exited" };
  fs.writeFileSync(file, JSON.stringify(previous));
  const now = Date.now, rename = fs.renameSync;
  const start = now();
  let clock = start;
  Date.now = () => clock;
  fs.renameSync = (from, to) => {
    const result = rename(from, to);
    if (to === archive && during === "archive publication") clock = start + 81;
    return result;
  };
  try {
    await assert.rejects(acquireWaiting("late recovery", { ...config, waitMs: 80,
      census: () => { if (during === "census") clock = start + 81;return []; },
    }), /expired/);
    assert.deepEqual(read(file), previous);
    if (during === "census") assert.equal(fs.existsSync(archive), false);
    else {
      const { recoveredAt, ...archived } = read(archive);
      assert.ok(Number.isFinite(Date.parse(recoveredAt)));
      assert.deepEqual(archived, previous);
    }
  } finally { Date.now = now;fs.renameSync = rename; }
});

await check("a clear census at expiry reports the unit sampling deadline", async () => {
  const root = path.join(scratch, "unit-sample-expiry"), config = options(root);
  const reservation = acquire("unit", config);
  const now = Date.now, start = now();
  let clock = start, samples = 0;
  Date.now = () => clock;
  try {
    await assert.rejects(waitForUnit(reservation, { ...config, deadline: start + 80,
      census: () => { clock = start + 81;samples++;return []; },
    }), /Unit admission deadline elapsed during resource sampling/);
    assert.equal(samples, 1);
    assert.equal(read(reservation.file).token, reservation.record.token);
  } finally { Date.now = now;reservation.release(); }
});

for (const method of ["lstatSync", "readFileSync"]) for (const code of ["EPERM", "EACCES", "EBUSY"]) {
  await check(`a published generation survives ${method} ${code} through authentication expiry`, () => {
    const root = path.join(scratch, `pending-${method}-${code}`), reservation = acquire("no child", options(root));
    const original = fs[method], rename = fs.renameSync;let publications = 0, busy = true;
    fs.renameSync = (from, to) => { const result = rename(from, to);if (to === reservation.file) publications++;return result; };
    fs[method] = (target, ...args) => { if (target === reservation.file && publications > 0 && busy) throw fault(code);return original(target, ...args); };
    try {
      assert.throws(() => reservation.update({ phase: "launching" }), /injected transient/);
      assert.equal(publications, 1, "authentication failure must not replay the publication");
      busy = false;
      reservation.update({ phase: "exited" });reservation.release();
      assert.equal(publications, 2, "only the explicit settlement writes again");
      assert.equal(fs.existsSync(reservation.file), false);
    } finally { fs[method] = original;fs.renameSync = rename; }
  });
}

for (const disposition of ["published", "not-published", "foreign"]) {
  await check(`uncertain publication retains authentication evidence: ${disposition}`, () => {
    const root = path.join(scratch, `pending-uncertain-${disposition}`), reservation = acquire("original", options(root));
    const readFile = fs.readFileSync, rename = fs.renameSync;let attempted = false, busy = true, publications = 0;
    const replacement = path.join(root, "foreign");
    const peer = { ...reservation.record, run: "foreign generation" };fs.writeFileSync(replacement, JSON.stringify(peer));
    fs.renameSync = (from, to) => {
      if (to === reservation.file && !attempted) {
        attempted = true;
        if (disposition === "not-published") fs.unlinkSync(from);
        else { rename(from, to);publications++; }
        if (disposition === "foreign") rename(replacement, to);
        throw fault("EPERM");
      }
      const result = rename(from, to);if (to === reservation.file) publications++;return result;
    };
    fs.readFileSync = (target, ...args) => { if (target === reservation.file && attempted && busy) throw fault("EBUSY");return readFile(target, ...args); };
    try {
      assert.throws(() => reservation.update({ phase: "launching" }), /EPERM/);
      assert.equal(publications, disposition === "not-published" ? 0 : 1);
      busy = false;
      if (disposition === "foreign") {
        assert.throws(() => reservation.update({ phase: "exited" }), /ownership changed/);
        assert.throws(() => reservation.release(), /ownership changed/);
        assert.deepEqual(read(reservation.file), peer);
      } else {
        reservation.update({ phase: "exited" });reservation.release();
        assert.equal(fs.existsSync(reservation.file), false);
      }
    } finally { fs.readFileSync = readFile;fs.renameSync = rename; }
  });
}

for (const token of ["/../../outside", "\\..\\..\\outside", "another-row", { value: "safe-row" }, true]) {
  await check(`a malformed waiting-row identity preserves its original evidence: ${JSON.stringify(token)}`, () => {
    const parent = fs.mkdtempSync(path.join(scratch, "waiting-identity-")), root = path.join(parent, "store");fs.mkdirSync(root);
    const file = path.join(root, "waiting-safe-row.json"), outside = path.join(parent, "outside.json");
    const bytes = JSON.stringify({ token, owner: { pid: 800001, start: "gone" }, pool: "writer", run: "dead waiter", arrivedAt: "2020-01-01T00:00:00Z" });
    fs.writeFileSync(file, bytes);
    const reservation = acquire("preserve malformed waiter", options(root));reservation.release();
    assert.equal(fs.existsSync(outside), false, "recovery must not publish outside the store");
    assert.equal(fs.existsSync(file), true, "a mismatched token must retain the original row");
    assert.equal(fs.readFileSync(file, "utf8"), bytes, "a mismatched token cannot move the original row");
    assert.equal(fs.readdirSync(root).some(name => name.startsWith("recovered-waiting-")), false);
  });
}

await check("a matching dead waiting-row identity is recovered inside its store", () => {
  const root = path.join(scratch, "valid-waiting-identity");fs.mkdirSync(root);
  const file = path.join(root, "waiting-safe-row.json");
  const bytes = JSON.stringify({ token: "safe-row", owner: { pid: 800001, start: "gone" }, pool: "writer", run: "dead waiter", arrivedAt: "2020-01-01T00:00:00Z" });
  fs.writeFileSync(file, bytes);
  const reservation = acquire("recover valid waiter", options(root));reservation.release();
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(path.join(root, "recovered-waiting-safe-row.json"), "utf8"), bytes);
});

function boundaryClock(budget, offset) {
  const now = Date.now, deadline = now() + budget, restore = [];
  let clock = deadline - budget;
  const reach = () => { clock = deadline + offset; };
  Date.now = () => clock;
  return {
    deadline, reach,
    expire() { clock = deadline; },
    after(method, matches) {
      const original = fs[method];
      fs[method] = (...args) => {
        try { return original(...args); }
        finally { if (matches(...args)) reach(); }
      };
      restore.push(() => { fs[method] = original; });
    },
    restore() { Date.now = now; for (const restoreMethod of restore.reverse()) restoreMethod(); },
  };
}

async function expectAdmission(pending, before, refused = /expired/) {
  if (before) (await pending).release();
  else await assert.rejects(pending, refused);
}

const boundaries = {
  async admission({ config, clock, before, allowance }) {
    await expectAdmission(acquireWaiting("successor", { ...config, waitMs: allowance, census: () => { clock.reach();return []; } }), before);
    assert.equal(fs.existsSync(path.join(config.root, "reservation-2.json")), false);
  },
  async "waiting row"({ config, clock, before, allowance }) {
    const rows = () => fs.readdirSync(config.root).filter(file => file.startsWith("waiting-"));
    const rename = fs.renameSync;
    let publications = 0, callbacks = 0;
    fs.renameSync = (from, to) => {
      if (path.basename(to).startsWith("waiting-")) publications++;
      return rename(from, to);
    };
    clock.after("readFileSync", file => path.basename(String(file)).startsWith("waiting-"));
    try {
      await assert.rejects(acquireWaiting("waiting successor", { ...config, slots: 1, waitMs: allowance, onWait: () => {
        callbacks++;
        assert.equal(rows().length, 1);
        assert.equal(read(path.join(config.root, rows()[0])).owner.start, owner.start);
        clock.expire();
      } }), /Existing suite running in every slot/);
      assert.equal(publications, before ? 1 : 0);
      assert.equal(callbacks, before ? 1 : 0);
      assert.deepEqual(rows(), []);
    } finally { fs.renameSync = rename; }
  },
  "recovery archive": recoveryBoundary(false),
  "slot retirement": recoveryBoundary(true),
  async "unit sampling"({ config, clock, before, holder }) {
    let samples = 0;
    const unit = waitForUnit(holder, { ...config, deadline: clock.deadline, census: () => { samples++;clock.reach();return []; } });
    if (before) assert.deepEqual(await unit, { freeMb: 8192 });
    else await assert.rejects(unit, /Unit admission deadline elapsed during resource sampling/);
    assert.equal(samples, 1);
  },
  release({ clock, before, holder, bytes }) {
    clock.after("readFileSync", file => file === holder.file);
    if (before) {
      holder.release();
      assert.equal(fs.existsSync(holder.file), false);
    } else {
      assert.throws(() => holder.release(), /guard wait expired/);
      assert.equal(fs.readFileSync(holder.file, "utf8"), bytes);
    }
  },
  "reviewer cleanup"({ config, clock, before }) {
    let inspections = 0, callbacks = 0;
    clock.after("lstatSync", file => file === config.root && ++inspections === 2);
    const clean = () => withProbeCleanupGuard(() => { callbacks++;return {}; }, { root: config.root });
    if (before) clean();
    else assert.throws(clean, /guard wait expired/);
    assert.equal(callbacks, before ? 1 : 0);
  },
};

function recoveryBoundary(archiveBeforeCutoff) {
  return async ({ config, clock, before, allowance, holder }) => {
    holder.release();
    const interrupted = { ...holder.record, owner: { pid: 800001, start: "gone" }, phase: "exited" };
    const bytes = JSON.stringify(interrupted), archive = path.join(config.root, `recovered-${interrupted.token}.json`);
    fs.writeFileSync(holder.file, bytes);
    if (archiveBeforeCutoff) clock.after("renameSync", (_from, to) => to === archive);
    const census = () => { if (!archiveBeforeCutoff) clock.reach();return []; };
    await expectAdmission(acquireWaiting("recover", { ...config, waitMs: allowance, census }), before);
    assert.equal(fs.existsSync(holder.file), !before);
    if (!before) assert.equal(fs.readFileSync(holder.file, "utf8"), bytes);
    if (before || archiveBeforeCutoff) {
      const { recoveredAt, ...record } = read(archive);
      assert.ok(Number.isFinite(Date.parse(recoveredAt)));
      assert.deepEqual(record, interrupted);
    } else assert.equal(fs.existsSync(archive), false);
    if (!before) fs.unlinkSync(holder.file);
  };
}

for (const [name, exercise] of Object.entries(boundaries)) for (const offset of [-1, 0, 1]) {
  await check(`shared cutoff for ${name} ${offset < 0 ? "before" : offset ? "after" : "at"} expiry`, async () => {
    const root = path.join(scratch, `shared-${name}-${offset}`), config = options(root);
    const holder = acquire("holder", config);
    holder.update({ phase: "exited" });
    const bytes = fs.readFileSync(holder.file, "utf8");
    const allowance = ["release", "reviewer cleanup"].includes(name) ? 15000 : 80;
    const clock = boundaryClock(allowance, offset);
    try {
      await exercise({ config, clock, before: offset < 0, allowance, holder, bytes });
      if (!["release", "recovery archive", "slot retirement"].includes(name)) assert.equal(fs.readFileSync(holder.file, "utf8"), bytes);
    } finally {
      clock.restore();
      if (fs.existsSync(holder.file) && read(holder.file).token === holder.record.token) holder.release();
    }
  });
}

for (const offset of [-1, 0, 1]) await check(`guard link honours the cutoff after flush (${offset})`, async () => {
  const root = path.join(scratch, `guard-link-cutoff-${offset}`);
  const config = options(root), clock = boundaryClock(80, offset), link = fs.linkSync;
  let links = 0;
  clock.after("fsyncSync", () => links === 0);
  fs.linkSync = (from, to) => { if (to === path.join(root, "guard.json")) links++; return link(from, to); };
  try {
    await expectAdmission(acquireWaiting("guard publication", { ...config, waitMs: 80 }), offset < 0);
    assert.equal(links, offset < 0 ? 2 : 0);
    assert.deepEqual(fs.readdirSync(root).filter(name => name === "guard.json" || name.startsWith("creating-")), []);
  } finally { fs.linkSync = link; clock.restore(); }
});

await check("initial admission does not start a census after a slow holder observation", async () => {
  const root = path.join(scratch, "admission-census-cutoff"), config = options(root);
  const holder = acquire("holder", config), bytes = fs.readFileSync(holder.file);
  const clock = boundaryClock(80, 1);
  let samples = 0;
  try {
    await assert.rejects(acquireWaiting("late census", { ...config, waitMs: 80,
      identify: pid => { clock.reach(); return config.identify(pid); },
      census: () => { samples++; return []; },
    }), /expired/);
    assert.equal(samples, 0);
    assert.deepEqual(fs.readFileSync(holder.file), bytes);
  } finally { clock.restore(); holder.release(); }
});

await check("a slow creating-file observation preserves the dead creator's private record at expiry", async () => {
  const root = path.join(scratch, "creating-sweep-cutoff"), config = options(root);
  fs.mkdirSync(root);
  const abandoned = path.join(root, "creating-800001-gone-12345678.tmp");
  const bytes = JSON.stringify({ owner: { pid: 800001, start: "gone" } });
  fs.writeFileSync(abandoned, bytes);
  const clock = boundaryClock(80, 1);
  try {
    await assert.rejects(acquireWaiting("late sweep", { ...config, waitMs: 80,
      identify: pid => { if (pid === 800001) clock.reach(); return config.identify(pid); },
    }), /expired/);
    assert.equal(fs.readFileSync(abandoned, "utf8"), bytes);
  } finally { clock.restore(); }
  acquire("next transaction sweeps", config).release();
  assert.equal(fs.existsSync(abandoned), false);
});

await check("an already-started owned update can complete but a retry must begin before expiry", () => {
  const root = path.join(scratch, "update-retry-cutoff"), config = options(root);
  const holder = acquire("reserved", config), bytes = fs.readFileSync(holder.file);
  const clock = boundaryClock(config.guardWaitMs, 0), readFile = fs.readFileSync, wait = Atomics.wait;
  const busy = fault("EBUSY");
  let reads = 0;
  fs.readFileSync = (file, ...args) => {
    if (file === holder.file && reads++ === 0) throw busy;
    return readFile(file, ...args);
  };
  Atomics.wait = () => { clock.reach(); return "timed-out"; };
  try {
    assert.throws(() => holder.update({ phase: "exited" }), error => error === busy);
    assert.equal(reads, 1);
    assert.deepEqual(readFile(holder.file), bytes);
  } finally { fs.readFileSync = readFile; Atomics.wait = wait; clock.restore(); }
  const slow = boundaryClock(config.guardWaitMs, 1);
  slow.after("readFileSync", file => file === holder.file);
  try {
    holder.update({ phase: "exited" });
    assert.equal(read(holder.file).phase, "exited");
  } finally { slow.restore(); holder.release(); }
});

for (const outcome of ["withdrawal", "blocked again", "admitted", "live peer queued"]) {
  await check(`waiting row replacement survives ${outcome}`, async () => {
    const root = path.join(scratch, `waiting-row-replacement-${outcome}`);
    const peer = { pid: 800001, start: "new" };
    const config = { ...options(root), slots: 1, identify: pid => pid === owner.pid ? owner : outcome === "live peer queued" && pid === peer.pid ? peer : null };
    const holder = acquire("holder", config), clock = boundaryClock(80, 1);
    let file, replaced, calls = 0;
    try {
      const next = acquireWaiting("waiter", { ...config, waitMs: 80, pollMs: 1,
        census: () => { if (replaced && outcome === "blocked again") clock.reach(); return []; },
        onWait: event => {
          if (calls++ > 0) {
            assert.equal(outcome, "live peer queued");
            assert.equal(event.waiting, "queue");
            clock.expire();
            return;
          }
          const row = fs.readdirSync(root).find(name => name.startsWith("waiting-"));
          assert.ok(row);
          file = path.join(root, row);
          const old = `${file}.old`;
          fs.renameSync(file, old);
          replaced = JSON.stringify({ ...read(old), owner: peer, run: "replacement", sequence: 0,
            arrivedAt: "2020-01-01T00:00:00Z" });
          fs.writeFileSync(file, replaced);
          if (outcome === "withdrawal") clock.expire();
          if (outcome === "admitted" || outcome === "live peer queued") holder.release();
        },
      });
      if (outcome === "admitted") (await next).release();
      else await assert.rejects(next, outcome === "live peer queued" ? /Queued behind the writer run replacement/ : /Existing suite running in every slot/);
      assert.equal(calls, outcome === "live peer queued" ? 2 : 1);
      assert.equal(fs.readFileSync(file, "utf8"), replaced);
    } finally {
      clock.restore();
      if (fs.existsSync(holder.file) && read(holder.file).token === holder.record.token) holder.release();
    }
  });
}

for (const heldGuard of [false, true]) await check(`expired withdrawal leaves foreign temporary files alone (held guard ${heldGuard})`, async () => {
  const root = path.join(scratch, `withdraw-no-sweep-${heldGuard}`), config = { ...options(root), slots: 1 };
  const holder = acquire("holder", config), clock = boundaryClock(80, 0);
  const guard = path.join(root, "guard.json"), guardBytes = JSON.stringify({ owner });
  const creator = 800001;
  const orphan = path.join(root, `creating-${creator}-gone-12345678.tmp`), orphanBytes = "foreign temporary file";
  let observations = 0, waitingFile;
  try {
    await assert.rejects(acquireWaiting("withdraw only my row", { ...config, waitMs: 80,
      identify: pid => { if (pid === creator) observations++; return config.identify(pid); },
      onWait: () => {
        const row = fs.readdirSync(root).find(name => name.startsWith("waiting-"));
        assert.ok(row);
        waitingFile = path.join(root, row);
        fs.writeFileSync(orphan, orphanBytes);
        if (heldGuard) fs.writeFileSync(guard, guardBytes);
        clock.expire();
      },
    }), /Existing suite running in every slot/);
    assert.equal(observations, 0);
    assert.equal(fs.readFileSync(orphan, "utf8"), orphanBytes);
    assert.equal(fs.existsSync(waitingFile), heldGuard);
    if (heldGuard) assert.equal(fs.readFileSync(guard, "utf8"), guardBytes);
  } finally {
    clock.restore();
    if (heldGuard && fs.existsSync(guard)) fs.unlinkSync(guard);
    holder.release();
  }
});

for (const expireIn of ["census", "queue lookup"]) await check(`queue observation stops when ${expireIn} consumes the budget`, async () => {
  const root = path.join(scratch, `queue-stop-${expireIn}`), config = { ...options(root), slots: 1 };
  const holder = acquire("holder", config), clock = boundaryClock(80, 0);
  const observations = [], rows = new Map();
  for (const pid of [800001, 800002, 800003]) {
    const token = `peer-${pid}`, file = path.join(root, `waiting-${token}.json`);
    const bytes = JSON.stringify({ token, owner: { pid, start: "live" }, run: token, pool: "writer", arrivedAt: "2020-01-01T00:00:00Z" });
    fs.writeFileSync(file, bytes);
    rows.set(file, bytes);
  }
  try {
    await assert.rejects(acquireWaiting("another waiter", { ...config, waitMs: 80,
      census: () => { if (expireIn === "census") clock.expire(); return []; },
      identify: pid => {
        if (pid === owner.pid) return owner;
        observations.push(pid);
        if (expireIn === "queue lookup") clock.expire();
        return { pid, start: "live" };
      },
    }), /Existing suite running in every slot/);
    assert.equal(observations.length, expireIn === "census" ? 0 : 1);
    for (const [file, bytes] of rows) assert.equal(fs.readFileSync(file, "utf8"), bytes);
    assert.equal(fs.readdirSync(root).filter(name => name.startsWith("waiting-")).length, rows.size);
  } finally { clock.restore(); holder.release(); }
});

await check("expired admission does not create a store after its memory observation", async () => {
  const root = path.join(scratch, "late-store-creation"), config = options(root), clock = boundaryClock(80, 0);
  try {
    await assert.rejects(acquireWaiting("late store", { ...config, waitMs: 80,
      memory: () => { clock.expire(); return 8192; },
    }), /expired|deadline elapsed/);
    assert.equal(fs.existsSync(root), false);
  } finally { clock.restore(); }
});

await check("bounded admission stops occupied-slot lookup and still grants after an ordinary handoff", async () => {
  const root = path.join(scratch, "two-process-observation-cutoff");
  const config = { root, slots: 2, memory: () => 8192, census: () => [] };
  const source = `import { acquireWaiting } from ${JSON.stringify(new URL("../../../scripts/test-suite-process.mjs", import.meta.url).href)};
const reservation = await acquireWaiting(process.argv[3], {
  root: process.argv[2], slots: 2, memory: () => 8192, census: () => [],
});
const timer = setTimeout(() => { reservation.release(); process.disconnect(); }, 20000);
process.once("message", () => { clearTimeout(timer); reservation.release(); process.disconnect(); });
process.send({ file: reservation.file, owner: reservation.record.owner });
`;
  const holders = [];
  const stop = async holder => {
    if (holder.child.connected && !holder.releaseRequested) {
      holder.releaseRequested = true;
      holder.child.send("release");
    }
    assert.deepEqual(await holder.closed, { code: 0, signal: null });
  };
  try {
    for (const name of ["first holder", "second holder"]) {
      const child = spawn(process.execPath, ["--input-type=module", "-e", source, process.argv[1], root, name],
        { windowsHide: true, stdio: ["ignore", "ignore", "inherit", "ipc"] });
      const closed = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => resolve({ code, signal }));
      });
      const holder = { child, closed };
      holders.push(holder);
      Object.assign(holder, await Promise.race([
        new Promise(resolve => child.once("message", resolve)),
        closed.then(() => { throw new Error("Holder exited before publishing its reservation"); }),
      ]));
    }
    const baseline = holders.map(holder => fs.readFileSync(holder.file));
    for (const expire of [true, false]) {
      const clock = boundaryClock(600, 1), observed = [];
      let censuses = 0, refusal;
      try {
        await assert.rejects(acquireWaiting("first holder", { ...config, waitMs: 600,
          identify: pid => {
            const result = processIdentity(pid);
            if (holders.some(holder => holder.owner.pid === pid)) observed.push({ pid, at: Date.now() });
            if (expire && pid === holders[0].owner.pid) clock.reach();
            return result;
          },
          census: () => { censuses++; clock.reach(); return []; },
        }), error => {
          assert.match(error.message, /Existing suite running for first holder/);
          refusal = error.message;
          return true;
        });
        assert.deepEqual(observed.map(({ pid }) => pid), holders.slice(0, expire ? 1 : 2).map(holder => holder.owner.pid));
        assert.doesNotMatch(refusal, /queue position 1 of 0/);
        assert.ok(observed.every(({ at }) => at < clock.deadline));
        assert.equal(censuses, expire ? 0 : 1);
        for (const [index, holder] of holders.entries()) assert.deepEqual(fs.readFileSync(holder.file), baseline[index]);
        assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith("waiting-")), []);
      } finally { clock.restore(); }
    }
    const unitOwner = acquire("unit owner", { ...config, slots: 3, pool: "reviewer" });
    const unitClock = boundaryClock(600, 1), seen = [];
    try {
      await assert.rejects(waitForUnit(unitOwner, { ...config, slots: 3, deadline: unitClock.deadline,
        identify: pid => {
          seen.push(pid);
          const result = processIdentity(pid);
          unitClock.reach();
          return result;
        },
        census: () => assert.fail("An expired unit must skip census"),
      }), /Unit admission deadline elapsed during resource sampling/);
      assert.deepEqual(seen, [holders[0].owner.pid]);
      for (const [index, holder] of holders.entries()) assert.deepEqual(fs.readFileSync(holder.file), baseline[index]);
    } finally { unitClock.restore(); unitOwner.release(); }
    let stopFirst;
    const successor = await acquireWaiting("ordinary successor", { ...config, waitMs: 5000, pollMs: 20,
      onWait: event => {
        assert.equal(event.waiting, "reservation");
        stopFirst ??= stop(holders[0]);
      },
    });
    await stopFirst;
    assert.equal(successor.file, holders[0].file);
    assert.deepEqual(fs.readFileSync(holders[1].file), baseline[1]);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith("waiting-")), []);
    successor.release();
  } finally {
    for (const holder of holders) await stop(holder);
  }
});

if (process.platform === "win32") {
  await check("bounded admission stops between Windows job proof artifacts", async () => {
    const root = fs.mkdtempSync(path.join(scratch, "proof-observations-"));
    const attempt = randomUUID(), token = randomUUID(), directory = path.join(root, attempt);
    fs.mkdirSync(directory);
    const proofFile = path.join(directory, "tree-proof.json");
    const gone = pid => ({ pid, start: "gone" });
    const record = { version: 2, token, attempt, run: root, phase: "running", owner: gone(800001), child: gone(800002),
      supervision: { version: 1, platform: "win32", authorizationPhase: "root-started", attemptId: attempt, directory, proofFile,
        reservationToken: token, launchNonce: randomUUID(), launcher: gone(800003), helper: gone(800004), root: gone(800002) } };
    const slot = path.join(root, "reservation.json"), bytes = JSON.stringify(record);
    fs.writeFileSync(slot, bytes);
    const prepared = path.join(directory, "prepared.json"), request = path.join(directory, "child-request.json");
    fs.writeFileSync(prepared, "{}");
    fs.writeFileSync(request, "{}");
    const clock = boundaryClock(80, 0), observed = [];
    clock.after("readFileSync", file => {
      if (file === prepared || file === request) observed.push(file);
      return file === prepared;
    });
    try {
      const refusal = await acquireWaiting("bounded proof", { ...options(root), waitMs: 80 }).then(
        () => assert.fail("Incomplete proof must refuse admission"), error => error.message);
      assert.deepEqual(observed, [prepared]);
      assert.match(refusal, /identity check pending/);
      assert.equal(fs.readFileSync(slot, "utf8"), bytes);
    } finally { clock.restore(); }
  });
}

for (const expireOn of ["slot read", "probe open"]) await check(`admission bounds a transient-error diagnostic at ${expireOn}`, async () => {
  const root = path.join(scratch, `diagnostic-${expireOn}`), config = options(root);
  const holder = acquire("holder", config), bytes = fs.readFileSync(holder.file);
  const clock = boundaryClock(80, 0), readFile = fs.readFileSync, open = fs.openSync, sync = fs.fsyncSync;
  let opened = 0, synced = 0, probeFd;
  fs.readFileSync = (file, ...args) => {
    if (file === holder.file) {
      if (expireOn === "slot read") clock.expire();
      throw fault("EBUSY");
    }
    return readFile(file, ...args);
  };
  fs.openSync = (file, ...args) => {
    const fd = open(file, ...args);
    if (path.basename(String(file)).startsWith("write-probe-")) {
      opened++;
      probeFd = fd;
      if (expireOn === "probe open") clock.expire();
    }
    return fd;
  };
  fs.fsyncSync = fd => { if (fd === probeFd) synced++; return sync(fd); };
  try {
    const refusal = await acquireWaiting("busy slot", { ...config, waitMs: 80 }).then(
      () => assert.fail("A busy slot must refuse admission"), error => error.message);
    assert.equal(opened, expireOn === "slot read" ? 0 : 1);
    assert.equal(synced, 0);
    assert.match(refusal, /expired/);
    assert.deepEqual(readFile(holder.file), bytes);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith("write-probe-")), []);
  } finally {
    fs.readFileSync = readFile; fs.openSync = open; fs.fsyncSync = sync;
    clock.restore();
    holder.release();
  }
});

await check("expired units skip memory while zero wait still samples immediately", async () => {
  const root = path.join(scratch, "unit-memory-cutoff"), config = options(root), holder = acquire("owner", config);
  let samples = 0;
  const memory = () => { samples++; return 8192; };
  try {
    const refusal = await waitForUnit(holder, { ...config, deadline: Date.now() - 1, memory }).then(
      () => assert.fail("An expired unit must refuse admission"), error => error.message);
    assert.equal(samples, 0);
    assert.match(refusal, /Unit admission deadline/);
    assert.deepEqual(await waitForUnit(holder, { ...config, memory }), { freeMb: 8192 });
    assert.equal(samples, 1);
  } finally { holder.release(); }
});

await check("a partial queue scan does not report an unproven predecessor", async () => {
  const root = path.join(scratch, "partial-queue-order"), config = options(root);
  fs.mkdirSync(root);
  const queue = new Map();
  for (const [token, pid, sequence] of [["a-later", 800001, 2], ["b-first", 800002, 1]]) {
    const file = path.join(root, `waiting-${token}.json`);
    const bytes = JSON.stringify({ token, run: token, pool: "writer", owner: { pid, start: "live" }, sequence,
      arrivedAt: "2020-01-01T00:00:00Z" });
    fs.writeFileSync(file, bytes);
    queue.set(file, bytes);
  }
  const clock = boundaryClock(80, 1), readdir = fs.readdirSync, observations = [];
  fs.readdirSync = (...args) => readdir(...args).sort();
  try {
    await assert.rejects(acquireWaiting("current", { ...config, waitMs: 80,
      identify: pid => {
        if (pid === owner.pid) return owner;
        observations.push(pid);
        clock.reach();
        return { pid, start: "live" };
      },
    }), /admission wait expired/);
    assert.deepEqual(observations, [800001]);
    for (const [file, bytes] of queue) assert.equal(fs.readFileSync(file, "utf8"), bytes);
  } finally { fs.readdirSync = readdir; clock.restore(); }
});

await check("an upper slot rolls back its owned publication when the pool marker runs out of time", async () => {
  const root = path.join(scratch, "upper-slot-marker-expiry"), config = options(root);
  const holders = ["writer", "reviewer", "writer"].map((pool, index) => acquire(`holder ${index}`, { ...config, pool }));
  const previous = { pool: holders[2].record.pool, token: holders[2].record.token, at: holders[2].record.heldSince };
  const marker = path.join(root, "last-admitted.json"), fourth = path.join(root, "reservation-4.json");
  const bytes = holders.map(holder => fs.readFileSync(holder.file));
  const clock = boundaryClock(80, 0);
  clock.after("renameSync", (_from, to) => to === fourth);
  try {
    await assert.rejects(acquireWaiting("late upper slot", { ...config, pool: "reviewer", waitMs: 80 }), /expired/);
    assert.equal(fs.existsSync(fourth), false);
    assert.deepEqual(read(marker), previous);
    for (const [index, holder] of holders.entries()) assert.deepEqual(fs.readFileSync(holder.file), bytes[index]);
  } finally {
    clock.restore();
    for (const holder of holders) holder.release();
  }
});

await check("bounded classification skips uptime after the owner observation reaches expiry", async () => {
  const root = path.join(scratch, "late-classification-uptime"), config = options(root);
  fs.mkdirSync(root);
  const slot = path.join(root, "reservation.json"), pid = 800001;
  const bytes = JSON.stringify({ version: 2, token: "peer", owner: { pid, start: "gone" }, run: "before reboot", phase: "running", heldUptime: 50 });
  fs.writeFileSync(slot, bytes);
  const clock = boundaryClock(80, 0);
  let samples = 0;
  try {
    await assert.rejects(acquireWaiting("late uptime", { ...config, waitMs: 80,
      identify: value => { if (value === pid) clock.expire(); return config.identify(value); },
      uptime: () => { samples++; return 30; },
    }), /observed reservation for before reboot in slot 1/);
    assert.equal(samples, 0);
    assert.equal(fs.readFileSync(slot, "utf8"), bytes);
  } finally { clock.restore(); }
});

for (const operation of ["publication authentication", "guard removal"]) {
  await check(`completed owned work prevents a late retry of ${operation}`, async () => {
    const root = path.join(scratch, `late-owned-${operation}`), config = options(root);
    const slot = path.join(root, "reservation.json"), guard = path.join(root, "guard.json");
    const auth = operation === "publication authentication", holder = auth ? null : acquire("owner", config);
    const rename = fs.renameSync, stat = fs.lstatSync, unlink = fs.unlinkSync;
    let published = false, attempts = 0;
    try {
      await withReservationClock(async advance => {
        fs.renameSync = (from, to) => {
          const result = rename(from, to);
          if (to === slot) published = true;
          return result;
        };
        fs.lstatSync = (file, ...args) => {
          if (auth && file === slot && published && attempts++ === 0) { advance(79); throw fault("EBUSY"); }
          return stat(file, ...args);
        };
        fs.unlinkSync = file => {
          if (!auth && file === guard && attempts++ === 0) { advance(14999); throw fault("EBUSY"); }
          return unlink(file);
        };
        if (auth) await assert.rejects(acquireWaiting("owner", { ...config, waitMs: 80 }), /EBUSY/);
        else assert.throws(() => holder.release(), /EBUSY/);
        assert.equal(attempts, 1);
        assert.equal(fs.existsSync(slot), auth);
        assert.equal(fs.existsSync(guard), !auth);
      });
    } finally {
      fs.renameSync = rename; fs.lstatSync = stat; fs.unlinkSync = unlink;
      if (fs.existsSync(guard)) fs.unlinkSync(guard);
    }
  });
}

for (const mode of ["initial", "unit"]) {
  for (const boundary of ["sample", "guard setup", "peer read", "hard store error"]) {
    for (const freeMb of boundary === "hard store error" ? [1024] : [1024, 8192]) {
      await check(`${mode} admission preserves the observed refusal at ${boundary} (${freeMb} MB)`, async () => {
        const root = path.join(scratch, `sampled-blocker-${mode}-${boundary}-${freeMb}`);
        const config = options(root);
        const holder = mode === "unit" ? acquire("owner", config) : null;
        const peer = boundary === "peer read" ? acquire("peer", config) : null;
        const records = [holder, peer].filter(Boolean).map(lease => [lease.file, fs.readFileSync(lease.file)]);
        const expectedFiles = fs.existsSync(root) ? fs.readdirSync(root) : [];
        const clock = boundaryClock(80, 0);
        const mkdir = fs.mkdirSync, readFile = fs.readFileSync;
        let samples = 0, peerReads = 0;
        fs.mkdirSync = (file, ...args) => {
          if (file === root) {
            assert.ok(Date.now() < clock.deadline, "store setup began after expiry");
            if (boundary === "hard store error") { clock.expire(); throw fault("EIO"); }
          }
          const result = mkdir(file, ...args);
          if (file === root && boundary === "guard setup") clock.expire();
          return result;
        };
        fs.readFileSync = (file, ...args) => {
          if (file !== peer?.file) return readFile(file, ...args);
          assert.ok(Date.now() < clock.deadline, "a second peer read began after expiry");
          peerReads++;
          const result = readFile(file, ...args);
          clock.expire();
          return result;
        };
        try {
          const attempt = {
            ...config,
            memory: () => { samples++; if (boundary === "sample") clock.expire(); return freeMb; },
            census: () => assert.fail("expiry must prevent census"),
            identify: pid => {
              assert.ok(Date.now() < clock.deadline, "identity observation began after expiry");
              return config.identify(pid);
            },
          };
          const result = holder
            ? waitForUnit(holder, { ...attempt, deadline: clock.deadline })
            : acquireWaiting("new caller", { ...attempt, waitMs: 80 });
          if (boundary === "hard store error") await assert.rejects(result, { code: "EIO", message: /injected transient EIO/ });
          else if (freeMb < 3072) await assert.rejects(result, /Free memory 1024 MB.*3072 MB/);
          else await assert.rejects(result, error => /deadline elapsed|wait expired/.test(error.message) && !/Free memory/.test(error.message));
          assert.equal(samples, 1);
          assert.equal(peerReads, Number(Boolean(peer)));
        } finally {
          clock.restore(); fs.mkdirSync = mkdir; fs.readFileSync = readFile;
          try {
            for (const [file, bytes] of records) assert.deepEqual(fs.readFileSync(file), bytes);
            assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root) : [], expectedFiles);
          } finally { peer?.release(); holder?.release(); }
        }
      });
    }
  }
}

await check("an elapsed guard cleanup handoff cannot restart the release deadline", () => {
  const root = path.join(scratch, "guard-cleanup-handoff"), holder = acquire("owned", options(root));
  const guard = path.join(root, "guard.json"), unlink = fs.unlinkSync, now = Date.now;
  const start = now();
  let retiring = false, readings = 0, attempts = 0;
  Date.now = () => start + (retiring ? (++readings === 1 ? 14990 : 15020) : 0);
  fs.unlinkSync = file => {
    if (file === guard && ++attempts === 1) throw fault("EBUSY");
    const result = unlink(file);
    if (file === holder.file) retiring = true;
    return result;
  };
  try {
    assert.throws(() => holder.release(), /EBUSY/);
    assert.equal(attempts, 1);
    assert.equal(fs.existsSync(holder.file), false);
    assert.equal(fs.existsSync(guard), true);
  } finally {
    fs.unlinkSync = unlink; Date.now = now;
    if (fs.existsSync(guard)) unlink(guard);
  }
});

await check("a bounded admission leaves remaining deferred temporary files for another transaction", async () => {
  const root = path.join(scratch, "deferred-cleanup-budget"), config = { ...options(root), guardWaitMs: 0 };
  const unlink = fs.unlinkSync, files = new Set(), sampled = [];
  const holders = [];
  fs.unlinkSync = file => {
    if (path.dirname(file) === root && path.basename(file).startsWith("creating-")) { files.add(file); throw fault("EBUSY"); }
    return unlink(file);
  };
  try {
    for (const run of ["first", "second"]) holders.push(acquire(run, config));
    assert.equal(files.size, 2);
    const clock = boundaryClock(80, 0);
    fs.unlinkSync = file => {
      if (files.has(file)) { sampled.push(file); clock.expire(); }
      return unlink(file);
    };
    try {
      await assert.rejects(acquireWaiting("expired sweep", { ...config, waitMs: 80 }), /expired/);
      assert.equal(sampled.length, 1);
      assert.equal([...files].filter(file => fs.existsSync(file)).length, 1);
    } finally { clock.restore(); }
  } finally {
    fs.unlinkSync = unlink;
    for (const holder of holders) holder.release();
  }
});

await check("exhausted ordinary publication retires its private file and keeps the original error", () => withReservationClock(advance => {
  const root = path.join(scratch, "ordinary-publication-cleanup"), file = path.join(root, "progress.json");
  fs.mkdirSync(root);
  fs.writeFileSync(file, "original");
  const rename = fs.renameSync, refused = fault("EBUSY");
  fs.renameSync = (from, to) => {
    if (to === file) { advance(1000); throw refused; }
    return rename(from, to);
  };
  try {
    assert.throws(() => atomic(file, { progress: 1 }), error => error === refused);
    assert.equal(fs.readFileSync(file, "utf8"), "original");
    assert.deepEqual(fs.readdirSync(root), ["progress.json"]);
  } finally { fs.renameSync = rename; }
}));

for (const boundary of ["first stat", "token", "last stat", "pending stat", "marker"]) await check(`release stops new ownership and reconciliation reads after ${boundary} uses its deadline`, () => {
  const root = path.join(scratch, `release-observation-${boundary}`), config = options(root), holder = acquire("owner", config);
  const marker = path.join(root, "last-admitted.json"), readFile = fs.readFileSync, lstat = fs.lstatSync, rename = fs.renameSync;
  if (boundary === "pending stat") {
    let published = false;
    fs.renameSync = (from, to) => { const result = rename(from, to); if (to === holder.file) published = true; return result; };
    fs.lstatSync = (file, ...args) => {
      if (file === holder.file && published) throw fault("EIO");
      return lstat(file, ...args);
    };
    try { assert.throws(() => holder.update({ phase: "reserved" }), /EIO/); }
    finally { fs.lstatSync = lstat; fs.renameSync = rename; }
  }
  const bytes = readFile(holder.file), clock = boundaryClock(15000, 0);
  const lateReads = [];
  let expired = false, stats = 0;
  const observed = (kind, file) => {
    if (expired) lateReads.push([kind, file]);
    if (kind === boundary) { expired = true; clock.expire(); }
  };
  fs.lstatSync = (file, ...args) => {
    const value = lstat(file, ...args);
    if (file === holder.file) {
      stats++;
      observed(stats === 1 ? boundary === "pending stat" ? "pending stat" : "first stat" : "last stat", file);
    }
    return value;
  };
  fs.readFileSync = (file, ...args) => {
    const value = readFile(file, ...args);
    if (file === holder.file || file === marker) observed(file === marker ? "marker" : "token", file);
    return value;
  };
  try {
    assert.throws(() => holder.release(), /guard wait expired/);
    assert.equal(expired, true);
    assert.deepEqual(lateReads, []);
    assert.deepEqual(readFile(holder.file), bytes);
  } finally { fs.readFileSync = readFile; fs.lstatSync = lstat; clock.restore(); holder.release(); }
});

await check("probe cleanup stops ancestor observations and listing when inspection uses the deadline", () => {
  const root = path.join(scratch, "probe-inspection-expiry");
  fs.mkdirSync(root);
  const clock = boundaryClock(15000, 0), lstat = fs.lstatSync, readdir = fs.readdirSync;
  let rootReads = 0, expired = false, lateReads = 0;
  fs.lstatSync = (file, ...args) => {
    const result = lstat(file, ...args);
    if (expired && file === path.dirname(root)) lateReads++;
    if (file === root && ++rootReads === 2) { expired = true; clock.expire(); }
    return result;
  };
  fs.readdirSync = (file, ...args) => {
    if (expired && file === root) lateReads++;
    return readdir(file, ...args);
  };
  try {
    assert.throws(() => withProbeCleanupGuard(() => assert.fail("expired cleanup must skip callback"), { root }), /guard wait expired/);
    assert.equal(lateReads, 0);
    assert.deepEqual(readdir(root), []);
  } finally { fs.lstatSync = lstat; fs.readdirSync = readdir; clock.restore(); }
});

await check("failed ordinary publication reports its retained temporary file beside the original error", () => withReservationClock(advance => {
  const root = path.join(scratch, "ordinary-publication-retained"), file = path.join(root, "progress.json");
  fs.mkdirSync(root);
  fs.writeFileSync(file, "original");
  const rename = fs.renameSync, unlink = fs.unlinkSync, refused = fault("EBUSY");
  let temp;
  fs.renameSync = (from, to) => {
    if (to === file) { temp = from; advance(1000); throw refused; }
    return rename(from, to);
  };
  fs.unlinkSync = target => { if (target === temp) throw fault("EPERM"); return unlink(target); };
  try {
    assert.throws(() => atomic(file, { progress: 1 }), error => error === refused
      && error.message.includes(temp) && error.message.includes("EPERM"));
    assert.equal(fs.readFileSync(file, "utf8"), "original");
    assert.equal(read(temp).progress, 1);
  } finally { fs.renameSync = rename; fs.unlinkSync = unlink; if (temp && fs.existsSync(temp)) unlink(temp); }
}));

await check("durable discovery unit refusal keeps exit 75 and releases its reservation", async () => {
  const { execute, notRunExit } = await import("../../../scripts/test-suite.mjs");
  const { prepareRuntime } = await import("./fixtures/test-suite-coordinator-adapter.mjs");
  const packageRoot = path.join(scratch, "durable-discovery-refusal");
  fs.mkdirSync(packageRoot);
  execFileSync("git", ["init", "--quiet", packageRoot], { windowsHide: true });
  fs.writeFileSync(path.join(packageRoot, "package.json"), "{}");
  const directory = path.join(packageRoot, ".git", "run");
  const root = path.join(packageRoot, ".git", "reservation");
  await withReservationClock(async advance => {
    let readings = 0;
    const stderr = [];
    await assert.rejects(execute({ ...options(root), directory, packageRoot, prepareRuntime, waitMs: 80,
      fingerprint: () => "unchanged", memory: () => { if (++readings === 2) advance(80); return 8192; },
      ownedChild: () => assert.fail("expired discovery must not start"),
    }), error => notRunExit(error, line => stderr.push(line)) === 75);
    assert.match(stderr[0], /^test-suite: not run: Unit admission deadline/);
    assert.equal(readings, 2);
    const journal = read(path.join(directory, "run.json"));
    assert.equal(journal.active, false);
    assert.deepEqual(journal.attempts, []);
    assert.equal(fs.existsSync(path.join(root, "reservation.json")), false);
  });
});

assert.equal(cases.length, 0, cases.map(value => value.name).join("; "));
