// agent-tooling-timeout-ms: 600000
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { acquire, acquireWaiting, waitForUnit, runPool, slotFile, slotFiles, admissionFloorMb, admissionSlots, poolSlotLimit,
  foreignVitestProcesses, windowsVitestProcesses, vitestProcesses, freeMemoryMb, processIdentity, read, withProbeCleanupGuard } from "../../../scripts/test-suite-process.mjs";
import { main } from "../../../scripts/test-suite.mjs";
import { removeProbeCheckouts } from "../../scripts/reviewer-probe-cleanup.mjs";
import { canonicalPath } from "../../../scripts/test-suite-identity.mjs";
import * as processApi from "../../../scripts/test-suite-process.mjs";
import * as suiteApi from "../../../scripts/test-suite.mjs";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { withReservationClock } from "./fixtures/reservation-clock.mjs";

const coordinator = await import("./fixtures/test-suite-coordinator-adapter.mjs");
delete process.env.IMPOWER_TEST_POOL;
const scratch = canonicalPath(fs.mkdtempSync(path.join(os.tmpdir(), "impower-admission-")));
console.log(`Admission scratch: ${scratch}`);
const store = path.join(scratch, "store");
const owner = processIdentity(process.pid);
assert.ok(owner, "this process has an identity");
const live = { root: store, identify: pid => pid === owner.pid ? owner : null, census: () => [], memory: () => 8192 };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const { recoverReservations, releaseDiagnostic } = processApi;
const { tolerateClosedOutput } = suiteApi;
{
  const root = path.join(scratch, "unknown-reservation");fs.mkdirSync(root);
  acquire("identity warmup", { ...live, root }).release();
  const file = slotFile(root, 2), token = "75937960-789a-4906-9fc3-7da9fd21a0a2";
  const unknown = { version: 2, token, owner: { pid: 800004, start: "dead" }, phase: "launching", run: "missing-proof" };
  const bytes = JSON.stringify(unknown);fs.writeFileSync(file, bytes);
  await withReservationClock(async () => {
    const waits = [], began = Date.now();
    await assert.rejects(acquireWaiting("bounded unknown", { ...live, root, waitMs: 80, pollMs: 10,
      onWait: row => waits.push(row.waiting) }), /recover-reservation.*waited.*Test Suite workflow/);
    assert.equal(Date.now() - began, 80);
    assert.deepEqual([...new Set(waits)], ["unknown reservation"]);
  });
  assert.equal(fs.readFileSync(file, "utf8"), bytes);
  assert.throws(() => recoverReservations({ ...live, root }), /Recovery refused.*unknown/);
  assert.equal(fs.readFileSync(file, "utf8"), bytes);
  const completed = { ...unknown, phase: "reserved" };fs.writeFileSync(file, JSON.stringify(completed));
  assert.throws(() => recoverReservations({ ...live, root, census: () => [123] }), /Vitest processes still present/);
  assert.equal(read(file).token, token);
  assert.equal(await main(["recover-reservation"], { ...live, root }), 0);
  assert.equal(fs.existsSync(file), false);
  assert.equal(read(path.join(root, `recovered-${token}.json`)).token, token);
  const archive = path.join(root, `recovered-${token}.json`), archiveBytes = fs.readFileSync(archive, "utf8");
  fs.writeFileSync(file, JSON.stringify(completed));
  recoverReservations({ ...live, root });
  assert.equal(fs.readFileSync(archive, "utf8"), archiveBytes, "Interrupted archive/remove finishes without replacing the original archive");
  fs.writeFileSync(file, JSON.stringify({ ...completed, exit: 1 }));
  assert.throws(() => recoverReservations({ ...live, root }), /archive differs/);
  assert.equal(read(file).exit, 1);assert.equal(fs.readFileSync(archive, "utf8"), archiveBytes);
  fs.unlinkSync(file);
  assert.deepEqual(recoverReservations({ ...live, root }), []);
  await assert.rejects(main(["recover-reservation", "unexpected"], { ...live, root }), /takes no arguments/);
  fs.writeFileSync(file, JSON.stringify(unknown));
  const reservation = await acquireWaiting("unknown resolves", { ...live, root, waitMs: 1000, pollMs: 10,
    onWait: () => fs.writeFileSync(file, JSON.stringify(completed)) });
  reservation.release();
  const fake = { file, record: { token } }, error = new Error("guard busy");
  assert.match(releaseDiagnostic(fake, error), /slot is absent/);
  fs.writeFileSync(file, JSON.stringify(completed));
  assert.match(releaseDiagnostic(fake, error), /slot still holds this token.*recover-reservation/);
  fs.writeFileSync(file, JSON.stringify({ token: "replacement" }));
  assert.match(releaseDiagnostic(fake, error), /another token; preserve it/);
  assert.equal(read(file).token, "replacement");
  fs.writeFileSync(file, "{");
  assert.match(releaseDiagnostic(fake, error), /slot state unavailable/);
  console.log("PASS: unknown reservations wait within their bound, guarded recovery preserves records, and release diagnostics name actual slot state");
}
{
  const root = path.join(scratch, "exclusive-measurement");
  const suite = acquire("running suite", { ...live, root });
  const exclusive = { ...live, root, exclusive: true, supervised: true };
  assert.throws(() => acquire("measurement", exclusive), error => error.waitable === "reservation" && error.holders[0].run === "running suite"
    && /A measurement runs alone, and other runs hold the machine/.test(error.message));
  const order = [], waits = [];
  const measuring = acquireWaiting("measurement", { ...exclusive, waitMs: 60000, pollMs: 10, onWait: row => waits.push(row.waiting) })
    .then(reservation => { order.push("measurement"); return reservation; });
  while (!waits.length) await sleep(5);
  const beside = acquire("suite started meanwhile", { ...live, root });
  suite.release();
  await sleep(50);
  assert.deepEqual(order, [], "a waiting measurement keeps no suite waiting, and starts only once every one has ended");
  beside.release();
  const measurement = await measuring;
  assert.equal(read(measurement.file).exclusive, true);
  for (const pool of ["writer", "reviewer"]) assert.throws(() => acquire("later suite", { ...live, root, pool }), error => error.waitable === "reservation"
    && /A measurement holds the machine alone: measurement/.test(error.message));
  assert.throws(() => acquire("second measurement", exclusive), /A measurement holds the machine alone: measurement/);
  const later = acquireWaiting("later suite", { ...live, root, waitMs: 60000, pollMs: 10 }).then(reservation => { order.push("later suite"); return reservation; });
  await sleep(50);
  assert.deepEqual(order, ["measurement"]);
  measurement.release();
  (await later).release();
  const crashed = acquire("crashed measurement", exclusive);
  fs.writeFileSync(crashed.file, JSON.stringify({ ...read(crashed.file), owner: { pid: 800004, start: "dead" } }));
  acquire("suite after a crash", { ...live, root }).release();
  assert.equal(fs.existsSync(slotFile(root, 1)), false, "a measurement that died is recovered as any dead run is");
  await assert.rejects(acquireWaiting("measurement", { ...exclusive, memory: () => 100, route: "measure again later" }), /holders: none.*; measure again later$/);
  console.log("PASS: an exclusive run keeps no other waiting until every one has ended, then holds the machine alone, and is recovered after a crash");
}
{
  const root = path.join(scratch, "recovery-with-active-suite");
  const active = acquire("active suite", { ...live, root });
  const activeBytes = fs.readFileSync(active.file, "utf8");
  const file = slotFile(root, 2);
  assert.throws(() => recoverReservations({ ...live, root }), /Recovery refused: suite running/);
  const legacy = { token: "expired-suite", owner: { pid: 800004, start: "dead" },
    child: { pid: 800007, start: "original child" }, phase: "exited", run: "expired suite" };
  const expired = { ...legacy, version: 2, heldUptime: 200 };
  const liveRoot = { pid: 800008, start: "original live root" };
  const unrelatedRoot = { pid: 800010, start: "unrelated live process" };
  const deadHelper = { pid: 800012, start: "original Windows helper" };
  const recovery = { ...live, root, uptime: () => 100, identify: pid => {
    if (pid === expired.child.pid) return { pid, start: "reused by another process" };
    if (pid === unrelatedRoot.pid) return unrelatedRoot;
    return pid === liveRoot.pid ? liveRoot : live.identify(pid);
  } };
  fs.writeFileSync(file, JSON.stringify(legacy));
  const archive = path.join(root, "recovered-expired-suite.json");
  assert.throws(() => recoverReservations(recovery), /Recovery refused: suite unknown/,
    "Legacy exit and absent recorded identities cannot prove containment beside an active suite");
  assert.throws(() => acquire("beside unproven slot", recovery), /Existing suite unknown/);
  assert.equal(fs.existsSync(archive), false);
  assert.deepEqual(read(file), legacy);
  fs.writeFileSync(file, JSON.stringify(expired));
  const rows = [
    { pid: owner.pid, created: 1, command: "node test-suite.mjs" },
    { pid: 800005, parent: owner.pid, created: 2, command: "node vitest" },
  ];
  const census = ({ accounted } = {}, identify = recovery.identify) =>
    foreignVitestProcesses(rows, 800009, { accounted, identify });
  assert.throws(() => recoverReservations({ ...recovery, census: options => census(options,
    pid => pid === owner.pid ? { pid, start: "reused after slot scan" } : recovery.identify(pid)) }), /Vitest processes still present: 800005/,
    "A holder PID reused after the slot scan cannot exempt a foreign descendant");
  rows.push({ pid: 800006, created: 3, command: "node vitest" });
  assert.throws(() => recoverReservations({ ...recovery, census }), /Vitest processes still present: 800006/,
    "Only the active suite's verified processes may be excluded from the recovery census");
  assert.equal(fs.existsSync(archive), false);
  assert.equal(read(file).token, expired.token);
  rows.pop();
  const ambiguous = slotFile(root, 3);
  fs.writeFileSync(ambiguous, JSON.stringify({ ...expired, heldUptime: 50, phase: "running" }));
  assert.throws(() => recoverReservations(recovery), /Recovery refused: suite unknown/);
  assert.equal(fs.existsSync(archive), false);
  fs.renameSync(ambiguous, path.join(root, "ambiguous-fixture.json"));
  const peer = { ...legacy, token: "720bbd95-5cd1-43aa-b55e-29e6eea984fa", child: null, root: liveRoot, phase: "running" };
  const peerBytes = JSON.stringify(peer);
  rows.push({ pid: liveRoot.pid, created: 3, command: "node vitest" });
  rows.push({ pid: unrelatedRoot.pid, created: 4, command: "node vitest" });
  const attempt = "df5a8d3d-ce37-4f68-9a13-895af0c631b2", peerRun = path.join(scratch, "peer-run");
  const bound = { version: 1, reservationToken: peer.token, directory: path.join(peerRun, attempt), attemptId: attempt,
    launchNonce: "2d54659f-3c21-48f3-a581-f80b5779c4bf", root: liveRoot };
  const heldChild = { ...peer, root: null, child: liveRoot, version: 2, run: peerRun, attempt };
  for (const [record, message] of [
    [{ ...heldChild, phase: "launching", child: null, supervision: { ...bound, authorizationPhase: "no-launch",
      launcher: unrelatedRoot, helper: unrelatedRoot, root: null } },
      "A supervisor identity requires a supported platform"],
    ...["win32", "linux"].map(platform => [
      { ...heldChild, child: unrelatedRoot, supervision: { ...bound, platform, authorizationPhase: "root-started",
        launcher: platform === "linux" ? unrelatedRoot : legacy.owner, helper: unrelatedRoot, root: unrelatedRoot } },
      "A supervisor cannot account for itself as the engine",
    ]),
    [{ ...heldChild, phase: "launching", child: null, supervision: { ...bound, platform: "win32",
      authorizationPhase: "no-launch", launcher: unrelatedRoot, helper: unrelatedRoot, root: null } },
      "A Windows wrapper and helper cannot be the same process"],
    ...["win32", "linux"].map(platform => [
      { ...heldChild, phase: "launching", child: unrelatedRoot, supervision: { ...bound, platform, authorizationPhase: "may-launch",
        launcher: legacy.owner, helper: platform === "linux" ? legacy.owner : deadHelper, root: unrelatedRoot } },
      "A root cannot be published while authorization is pending",
    ]),
    [{ ...heldChild, phase: "launching", child: null, supervision: { ...bound, platform: "linux",
      authorizationPhase: "no-launch", helper: unrelatedRoot, root: null } },
      "A helper recorded without its launcher cannot vouch for itself"],
    [{ ...heldChild, supervision: { ...bound, platform: "win32", launcher: legacy.owner, authorizationPhase: "root-started" } },
      "Launch authorization requires the ready supervisor helper"],
    [{ ...heldChild, supervision: { ...bound, platform: "linux", launcher: legacy.owner, helper: unrelatedRoot } },
      "A live child cannot vouch for different Linux launcher and helper identities"],
    [{ ...heldChild, phase: "launching", child: null, supervision: { ...bound, platform: "win32", authorizationPhase: "no-launch",
      launcher: legacy.owner, helper: deadHelper, root: unrelatedRoot } },
      "A recorded root before launch authorization cannot vouch for itself"],
    [{ ...heldChild, supervision: { ...bound, reservationToken: "other-token", root: unrelatedRoot } },
      "A live child cannot vouch for inconsistent supervision identities"],
    [{ ...heldChild, supervision: { ...bound, directory: path.join(scratch, "other-run", attempt), helper: unrelatedRoot } },
      "A live child cannot vouch for another attempt directory"],
    [{ ...heldChild, supervision: { ...bound, root: unrelatedRoot } },
      "A live child cannot vouch for a contradictory supervisor root"],
  ]) {
    const inconsistent = JSON.stringify(record);
    fs.writeFileSync(ambiguous, inconsistent);
    const observe = ({ accounted }) => foreignVitestProcesses(
      rows.filter(row => row.pid !== liveRoot.pid || record.child?.pid === liveRoot.pid), 800009, { accounted, identify: recovery.identify });
    assert.throws(() => recoverReservations({ ...recovery, census: observe }), /Recovery refused: suite unknown/,
      message);
    assert.throws(() => acquire("beside inconsistent supervision", { ...recovery, census: observe }), /Existing suite unknown/);
    assert.equal(fs.existsSync(archive), false);
    assert.deepEqual(read(file), expired);
    assert.equal(fs.readFileSync(ambiguous, "utf8"), inconsistent);
  }
  const unboundRoot = JSON.stringify({ ...heldChild, phase: "exited", child: null, supervision: {
    ...bound, platform: "win32", authorizationPhase: "may-launch", launcher: legacy.owner, helper: deadHelper, root: unrelatedRoot,
  } });
  fs.writeFileSync(ambiguous, unboundRoot);
  rows.splice(rows.findIndex(row => row.pid === liveRoot.pid), 1);
  assert.throws(() => recoverReservations({ ...recovery, census }), /Vitest processes still present: 800010/,
    "Supervisor metadata alone cannot account for an unbound root");
  assert.equal(fs.readFileSync(ambiguous, "utf8"), unboundRoot);
  assert.deepEqual(read(file), expired);
  assert.equal(fs.existsSync(archive), false);
  rows.pop();
  rows.push({ pid: liveRoot.pid, created: 3, command: "node vitest" });
  fs.writeFileSync(ambiguous, peerBytes);
  assert.equal(await main(["recover-reservation"], { ...recovery, census }), 0,
    "The recovery command should retire a proven stale slot beside a running suite");
  assert.equal(fs.existsSync(file), false);
  assert.equal(read(archive).token, expired.token);
  assert.equal(fs.readFileSync(active.file, "utf8"), activeBytes);
  assert.equal(fs.readFileSync(ambiguous, "utf8"), peerBytes);
  for (const platform of ["win32", "linux"]) {
    for (const route of ["manual", "admission"]) {
      const token = randomUUID();
      const noSpawn = {
        ...heldChild, token, phase: "exited", child: null, heldUptime: 50,
        supervision: { ...bound, platform, reservationToken: token, authorizationPhase: "no-launch", root: null,
          helperLaunched: false, launchAuthorized: false, exitConfirmed: true, status: "not-run" },
      };
      const noSpawnArchive = path.join(root, `recovered-${token}.json`);
      fs.writeFileSync(file, JSON.stringify(noSpawn));
      if (route === "manual") assert.equal(recoverReservations({ ...recovery, census }).length, 1);
      else acquire("beside confirmed pre-spawn timeout", { ...recovery, census, pool: "reviewer" }).release();
      const { recoveredAt, ...archived } = read(noSpawnArchive);
      assert.ok(Number.isFinite(Date.parse(recoveredAt)));
      assert.deepEqual(archived, noSpawn);
      assert.equal(fs.existsSync(file), false);
      assert.equal(fs.readFileSync(ambiguous, "utf8"), peerBytes);
    }
  }
  const preReadyToken = randomUUID();
  const proofFile = path.join(bound.directory, "tree-proof.json");
  const preReady = {
    ...heldChild, token: preReadyToken, phase: "exited", child: null, heldUptime: 50,
    supervision: { ...bound, platform: "linux", reservationToken: preReadyToken, authorizationPhase: "no-launch", root: null,
      launcher: legacy.owner, helper: legacy.owner, exitConfirmed: true, launchAuthorized: false, status: "not-run",
      launcherClose: { exit: 1, signal: null }, helperExitEvidence: { identity: legacy.owner, observation: "original-identity-absent" }, proofFile },
  };
  const preReadyBytes = JSON.stringify(preReady);
  const preReadyArchive = path.join(root, `recovered-${preReadyToken}.json`);
  fs.writeFileSync(file, preReadyBytes);
  fs.mkdirSync(bound.directory, { recursive: true });
  fs.writeFileSync(proofFile, "{");
  assert.throws(() => recoverReservations({ ...recovery, census }), /Recovery refused: suite unknown/,
    "A terminal no-launch record cannot bypass a present malformed proof");
  assert.throws(() => acquire("beside malformed terminal proof", { ...recovery, census, pool: "reviewer" }), /Existing suite unknown/);
  assert.equal(fs.readFileSync(file, "utf8"), preReadyBytes);
  assert.equal(fs.readFileSync(proofFile, "utf8"), "{");
  assert.equal(fs.existsSync(preReadyArchive), false);
  fs.renameSync(proofFile, path.join(bound.directory, "malformed-fixture.json"));
  assert.equal(recoverReservations({ ...recovery, census }).length, 1);
  assert.equal(read(preReadyArchive).token, preReadyToken);
  for (const kind of ["launcher-proof", "signalled-before-authorization", "omitted-proof-path"]) {
    for (const route of ["manual", "admission"]) {
      const token = randomUUID();
      const attempt = randomUUID();
      const directory = path.join(peerRun, attempt);
      const proofFile = path.join(directory, "tree-proof.json");
      fs.mkdirSync(directory, { recursive: true });
      const supervision = { ...preReady.supervision, reservationToken: token, attemptId: attempt, directory, proofFile };
      const record = { ...preReady, token, attempt, supervision };
      let proof;
      if (kind === "launcher-proof") {
        record.phase = "launching";
        delete supervision.helper;
        delete supervision.helperExitEvidence;
        delete supervision.launcherClose;
        const finishedAt = new Date().toISOString();
        proof = JSON.stringify({ version: 1, reservationToken: token, attemptId: attempt, launchNonce: supervision.launchNonce,
          helper: supervision.launcher, root: null, status: "not-run", finishedAt, timedOut: false, interrupted: false,
          exit: null, signal: null, tree: { mechanism: "linux-subreaper", empty: true, observation: "no-launch" } });
      } else if (kind === "signalled-before-authorization") {
        supervision.launcherClose = { exit: null, signal: "SIGTERM" };
      } else {
        record.phase = "launching";
        record.supervision = { version: 1, directory, attemptId: attempt, reservationToken: token,
          launchNonce: supervision.launchNonce, platform: "linux", authorizationPhase: "no-launch" };
        proof = "{";
      }
      if (proof !== undefined) fs.writeFileSync(proofFile, proof);
      const bytes = JSON.stringify(record);
      fs.writeFileSync(file, bytes);
      const archive = path.join(root, `recovered-${token}.json`);
      const options = { ...recovery, census, pool: "reviewer" };
      const invoke = route === "manual" ? () => recoverReservations(options)
        : () => acquire("beside " + kind, options).release();
      if (kind === "omitted-proof-path") {
        assert.throws(invoke, /suite unknown/, kind + " should preserve contradictory evidence through " + route);
        assert.equal(fs.readFileSync(file, "utf8"), bytes);
        assert.equal(fs.existsSync(archive), false);
        fs.renameSync(file, path.join(directory, "preserved-reservation.json"));
      } else {
        assert.doesNotThrow(invoke, kind + " should recover through " + route);
        const { recoveredAt, ...archived } = read(archive);
        assert.ok(Number.isFinite(Date.parse(recoveredAt)));
        assert.deepEqual(archived, record);
        assert.equal(fs.existsSync(file), false);
      }
      if (proof !== undefined) assert.equal(fs.readFileSync(proofFile, "utf8"), proof);
      assert.equal(fs.readFileSync(ambiguous, "utf8"), peerBytes);
    }
  }
  assert.equal(fs.readFileSync(active.file, "utf8"), activeBytes);
  const releaseError = new Error("guard busy");
  assert.doesNotMatch(releaseDiagnostic({ file, record: expired }, releaseError), /recover-reservation/);
  assert.doesNotMatch(releaseDiagnostic({ file: active.file, record: expired }, releaseError), /recover-reservation/);
  active.release();
  console.log("PASS: guarded recovery retires a stale slot beside a live suite and refuses foreign Vitest processes");
}
{
  const stream = new EventEmitter();tolerateClosedOutput(stream);
  stream.emit("error", Object.assign(new Error("closed reader"), { code: "EPIPE" }));
  assert.throws(() => stream.emit("error", new Error("unrelated output fault")), /unrelated output fault/);
  const marker = path.join(scratch, "broken-output-finished");
  fs.writeFileSync(marker, "pending");
  const source = `import fs from 'node:fs';import {tolerateClosedOutput} from ${JSON.stringify(new URL("../../../scripts/test-suite.mjs", import.meta.url).href)};
tolerateClosedOutput();tolerateClosedOutput(process.stderr);console.log('reader may close');setTimeout(()=>{for(let n=0;n<100;n++){console.log('later output');console.error('later diagnostic');}setTimeout(()=>fs.writeFileSync(process.argv[1],'released'),50);},100);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source, marker], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let diagnostics = "";child.stderr.on("data", chunk => { diagnostics += chunk; });
  child.stdout.once("data", () => { child.stdout.destroy();child.stderr.destroy(); });
  const exit = await new Promise((resolve, reject) => { child.once("error", reject);child.once("close", (code, signal) => resolve({ code, signal })); });
  assert.deepEqual(exit, { code: 0, signal: null }, diagnostics);
  assert.equal(fs.readFileSync(marker, "utf8"), "released");
  console.log("PASS: an early-closing stdout reader cannot interrupt later cleanup");
}
{
  const root = path.join(scratch, "partial-record");
  fs.mkdirSync(root);
  const file = slotFile(root, 2);
  const bytes = '{"progress":';
  fs.writeFileSync(file, bytes);
  const waits = [];
  const reservation = await acquireWaiting("partial read", { ...live, root, waitMs: 10000, pollMs: 10, onWait: row => {
    waits.push(row);
    assert.equal(fs.readFileSync(file, "utf8"), bytes);
    assert.equal(fs.existsSync(slotFile(root, 1)), false, "unreadable evidence cannot admit into an empty slot");
    fs.unlinkSync(file);
  } });
  assert.equal(waits.length, 1, "a partial reservation is retried instead of refused");
  assert.equal(waits[0].waiting, "reservation record");
  assert.ok(waits[0].detail.includes(file), "the diagnostic names the unreadable file");
  reservation.release();

  for (const waitMs of [0, 80]) await withReservationClock(async () => {
    fs.writeFileSync(file, bytes);
    const began = Date.now();
    let attempts = 0;
    await assert.rejects(acquireWaiting("permanent malformed record", { ...live, root, waitMs, pollMs: 10,
      onWait: () => { attempts++; } }), error => {
      assert.ok(error.message.includes(file));
      assert.match(error.message, /retry.*safe/i);
      assert.match(error.message, /Test Suite workflow/);
      return true;
    });
    assert.ok(Date.now() - began >= waitMs, "permanent damage consumes the bounded wait");
    assert.equal(attempts > 0, waitMs > 0);
    assert.equal(fs.readFileSync(file, "utf8"), bytes, "malformed evidence stays intact");
    assert.equal(fs.existsSync(slotFile(root, 1)), false);
    assert.equal(fs.existsSync(path.join(root, "guard.json")), false);
  });
  fs.unlinkSync(file);
  let attempts = 0;
  await assert.rejects(acquireWaiting("unrelated parse failure", { ...live, root, waitMs: 80,
    memory: () => { throw new SyntaxError("memory transport parse failure"); }, onWait: () => { attempts++; } }), /memory transport parse failure/);
  assert.equal(attempts, 0, "unrelated parse errors are not admission retries");
  console.log("PASS: partial reservation reads retry conservatively within the deadline and retain actionable refusal evidence");
}
const waitingRows = () => fs.readdirSync(store).filter(name => name.startsWith("waiting-"));
const until = async (condition, what, ms = 15000) => {
  for (const deadline = Date.now() + ms; !condition();) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
};

{
  const holders = [];
  for (const [index, requiredMb] of [3072, 4096, 5120, 6144, 7168, 8192].entries()) {
    const pool = index % 2 === 0 ? "writer" : "reviewer";
    const freeMb = requiredMb - 1;
    assert.throws(() => acquire("below threshold", { ...live, pool, memory: () => freeMb }), error => {
      assert.equal(error.waitable, "memory");
      assert.equal(error.freeMb, freeMb);
      assert.match(error.message, new RegExp(`${freeMb} MB is below the ${requiredMb} MB required for admission`));
      return true;
    });
    const holder = acquire(`at threshold ${requiredMb}`, { ...live, pool, memory: () => requiredMb });
    if (index >= 3) {
      assert.deepEqual(read(path.join(store, "last-admitted.json")),
        { pool, token: holder.record.token, at: holder.record.heldSince },
        "a three-slot checkout can read the committed marker immediately after an upper-slot admission");
    }
    holders.push(holder);
  }
  assert.deepEqual(holders.map(holder => path.basename(holder.file)), [
    "reservation.json", "reservation-2.json", "reservation-3.json", "reservation-4.json", "reservation-5.json", "reservation-6.json",
  ]);
  assert.throws(() => acquire("seventh", live), error => error.waitable === "reservation"
    && error.holders.length === 6 && /Existing suite running in every slot \(6 of 6\)/.test(error.message));
  const first = holders[0];
  const sixth = holders.at(-1);
  const peer = { pid: 4000030, start: "sixth slot" };
  const identify = pid => pid === peer.pid ? peer : live.identify(pid);
  const record = { ...sixth.record, version: 2, owner: peer };
  fs.writeFileSync(sixth.file, JSON.stringify(record));
  assert.deepEqual(await waitForUnit(first, { ...live, identify, memory: () => 3072, census: ({ accounted }) => {
    assert.deepEqual(accounted.get(peer.pid), peer, "the unit census accounts for the holder in slot six");
    return [];
  } }), { freeMb: 3072 });
  await withReservationClock(async () => {
    const rows = [];
    await assert.rejects(waitForUnit(first, { ...live, identify, memory: () => 3071, deadline: Date.now() + 80,
      pollMs: 10, onWait: row => rows.push(row) }), /3071 MB is below the 3072 MB floor/);
    assert.ok(rows.length > 0 && rows.every(row => row.waiting === "memory" && row.freeMb === 3071 && row.floorMb === 3072));
  });
  assert.equal(read(first.file).token, first.record.token, "the holder was not evicted");
  assert.deepEqual(recoverReservations(live).map(entry => entry.file), [sixth.file], "recovery scans slot six");
  assert.equal(read(path.join(store, `recovered-${record.token}.json`)).token, record.token);
  holders.pop();
  holders.forEach(holder => holder.release());
  console.log("PASS: memory admission boundaries hold for zero through five holders, and a held unit uses the plain floor");
}

assert.equal(admissionFloorMb, 3072);
assert.equal(processApi.admissionReserveMb, 1024);
assert.equal(admissionSlots, 6);
assert.equal(poolSlotLimit, 4);

{
  const root = path.join(scratch, "upper-slot-publication");
  const options = { ...live, root };
  const holders = ["writer", "reviewer", "writer"].map((pool, index) => acquire(`holder ${index + 1}`, { ...options, pool }));
  const marker = path.join(root, "last-admitted.json");
  const fourth = slotFile(root, 4);
  const originalRename = fs.renameSync;
  const prior = { pool: "writer", token: holders[2].record.token, at: holders[2].record.heldSince };
  for (const refusedFile of [fourth, marker]) {
    fs.writeFileSync(marker, JSON.stringify(prior));
    fs.renameSync = (from, to) => {
      if (to === refusedFile) throw Object.assign(new Error("publication refused"), { code: "EIO" });
      return originalRename(from, to);
    };
    try {
      await assert.rejects(acquireWaiting("failed upper admission", { ...options, pool: "reviewer", waitMs: 1000,
        onWait: () => assert.fail("a published slot must never retry admission") }), /publication refused/);
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(fs.existsSync(fourth), false);
    assert.deepEqual(read(marker), prior, "a failed upper-slot admission leaves the previous pool turn");
  }
  const waits = [];
  let refused = false;
  fs.renameSync = (from, to) => {
    if (to === marker && !refused && fs.existsSync(fourth)) {
      refused = true;
      throw Object.assign(new Error("pool marker busy"), { code: "EBUSY" });
    }
    return originalRename(from, to);
  };
  let next;
  try {
    await assert.doesNotReject(async () => {
      next = await withReservationClock(() => acquireWaiting("after transient marker failure", {
        ...options, pool: "reviewer", waitMs: 100, pollMs: 10,
        onWait: row => {
          waits.push(row.waiting);
          assert.equal(fs.existsSync(fourth), false, "retry waits after the slot is withdrawn");
          assert.deepEqual(read(marker), prior);
        },
      }));
    }, "a transient pool marker lock waits and admits after rollback");
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(refused, true);
  assert.deepEqual(waits, ["reservation files"]);
  assert.equal(next.slot, 4);
  next.release();
  holders.forEach(holder => holder.release());
  console.log("PASS: upper-slot publication failures leave the previous turn and a transient marker failure retries after rollback");
}

{
  const writers = Array.from({ length: 4 }, (_, index) => acquire(`writer ${index + 1}`, live));
  assert.throws(() => acquire("fifth writer", live), error => error.waitable === "pool slots"
    && /writer pool holds its 4 slots/.test(error.message));
  const reviewer = acquire("fifth holder", { ...live, pool: "reviewer" });
  assert.equal(reviewer.slot, 5);
  assert.throws(() => acquire("beside a foreign process", { ...live, pool: "reviewer", census: () => [4242] }),
    error => error.waitable === "vitest processes" && /already running: 4242/.test(error.message));
  await withReservationClock(async () => {
    const rows = [];
    await assert.rejects(acquireWaiting("low memory", { ...live, pool: "reviewer", memory: () => 8191,
      waitMs: 80, pollMs: 10, onWait: row => rows.push(row) }), error => error.waitable === "memory"
      && /free memory 8191 MB \(8192 MB required for admission\)/.test(error.message));
    assert.ok(rows.length > 0 && rows.every(row => row.waiting === "memory" && row.freeMb === 8191
      && row.requiredMb === 8192 && /8191 MB is below the 8192 MB required for admission/.test(row.detail)));
  });
  reviewer.release();
  writers.forEach(holder => holder.release());
  console.log("PASS: the pool limit leaves slots for reviewers, foreign processes still block admission, and waits report the admission threshold");
}

{
  const probeClone = path.join(scratch, "impower.review-jobs", "pr-1", "round-1", "codex", "clone", "packages", "sparkdown");
  assert.equal(runPool({ env: {} }), "writer", "an unmarked run is a writer run");
  assert.equal(runPool({ env: { IMPOWER_TEST_POOL: "writer" } }), "writer");
  assert.equal(runPool({ env: { IMPOWER_TEST_POOL: "reviewer" } }), "reviewer", "the launcher's variable names the reviewer pool");
  assert.equal(runPool({ env: {}, directory: probeClone }), "reviewer", "a package under a review-jobs directory is a probe clone");
  assert.equal(runPool({ env: { IMPOWER_TEST_POOL: "writer" }, directory: probeClone }), "reviewer", "a probe clone is a reviewer run whatever the variable says");
  assert.equal(runPool({ env: {}, directory: path.join(scratch, "review-jobs-notes", "pkg") }), "writer", "only a segment ending in .review-jobs marks a probe clone");
  assert.throws(() => runPool({ env: { IMPOWER_TEST_POOL: "both" } }), /must be writer or reviewer, not "both"/);
  assert.throws(() => runPool({ env: { IMPOWER_TEST_POOL: "" } }), /must be writer or reviewer/);
  console.log("PASS: a run's pool comes from IMPOWER_TEST_POOL or a review-jobs package path, writer otherwise");
}

{
  const rows = [
    { pid: 40, parent: 1, created: 100, command: "node scripts/test-suite.mjs run pkg a.test.ts" },
    { pid: 9, parent: 40, created: 110, command: "powershell test-suite-child-windows.ps1 launches vitest", node: false },
    { pid: 10, parent: 9, created: 120, command: "node suite-engine.mjs run-direct pkg vitest.json a.test.ts" },
    { pid: 11, parent: 10, created: 130, command: "node tinypool worker" },
    { pid: 12, parent: 11, created: 140, command: "node tinypool worker" },
    { pid: 20, parent: 2, created: 50, command: "node node_modules/vitest/vitest.mjs run" },
    { pid: 30, parent: 31, created: 60, command: "node tinypool orphan" }, { pid: 31, parent: 30, created: 61, command: "node tinypool orphan" },
    { pid: 50, parent: 9, created: 105, command: "node node_modules/vitest/vitest.mjs run --stale-parent" },
    { pid: 51, parent: 9, created: NaN, command: "node node_modules/vitest/vitest.mjs run --unknown-age" },
  ];
  const identify = pid => ({ pid, start: `original-${pid}` });
  const fromHolder = pid => ({ accounted: new Map([[pid, identify(pid)]]), identify });
  assert.deepEqual(foreignVitestProcesses(rows, 99, fromHolder(40)), [20, 30, 31, 50, 51], "the engine and its forks reach their coordinator through a supervisor that is not Node; a direct Vitest call, a cyclic orphan pair, a process older than its recorded parent and one of unknown age are foreign");
  assert.deepEqual(foreignVitestProcesses(rows, 99, fromHolder(10)), [20, 30, 31, 50, 51], "a verified engine accounts for its forks");
  assert.deepEqual(foreignVitestProcesses(rows, 99), [10, 11, 12, 20, 30, 31, 50, 51], "with no holder every Vitest process is foreign, and the supervisor is never a candidate");
  assert.deepEqual(foreignVitestProcesses(rows, 20, fromHolder(40)), [30, 31, 50, 51], "the census never counts the asking process");
  assert.deepEqual(foreignVitestProcesses(rows, 99, { ...fromHolder(40), within: "orphan" }), [30, 31], "within narrows to command lines naming the path");
  const raw = JSON.stringify([{ ProcessId: 0, ParentProcessId: 0, Name: "System Idle Process", CommandLine: null, Created: null }, { ProcessId: 40, ParentProcessId: 1, Name: "node.exe", CommandLine: "node scripts/test-suite.mjs", Created: 1000 },
    { ProcessId: 9, ParentProcessId: 40, Name: "powershell.exe", CommandLine: "powershell helper vitest", Created: 1100 }, { ProcessId: 10, ParentProcessId: 9, Name: "node.exe", CommandLine: "node vitest", Created: 1200 },
    { ProcessId: 11, ParentProcessId: 10, Name: "node.exe", CommandLine: "node tinypool", Created: 1300 }, { ProcessId: 12, ParentProcessId: null, Name: "node.exe", CommandLine: null, Created: 1400 },
    { ProcessId: 50, ParentProcessId: 9, Name: "node.exe", CommandLine: "node vitest run", Created: 1050 }]);
  assert.deepEqual(windowsVitestProcesses(raw, 99, fromHolder(40)), [12, 50], "the Windows census carries every process's parent and creation time through; a Node process whose command line cannot be read, and one older than its recorded parent, stay foreign");
  assert.deepEqual(windowsVitestProcesses(raw, 99, { ...fromHolder(40), identify: pid => ({ pid, start: "replacement" }) }), [10, 11, 12, 50]);
  assert.deepEqual(windowsVitestProcesses(raw, 99), [10, 11, 12, 50]);
  assert.throws(() => windowsVitestProcesses(JSON.stringify([{ ProcessId: 10, ParentProcessId: "x", CommandLine: "node vitest" }]), 99), /Malformed/);
  assert.throws(() => windowsVitestProcesses(JSON.stringify([{ ProcessId: 10, ParentProcessId: 1, CommandLine: "node vitest", Created: "yesterday" }]), 99), /Malformed/);
  const real = vitestProcesses();
  assert.ok(Array.isArray(real), "the real census answers");
  const reading = freeMemoryMb();
  assert.ok(Number.isSafeInteger(reading) && reading > 0, "the real free-memory reading is a positive whole number of MB");
  console.log(JSON.stringify({ realCensus: real.length, freeMemoryMb: reading }));
  console.log("PASS: the census accounts for a holder's own processes through their ancestry and reads the machine otherwise");
}

{
  const first = acquire("first", { ...live, pool: "writer" });
  assert.equal(first.slot, 1); assert.equal(first.file, slotFile(store, 1)); assert.equal(path.basename(first.file), "reservation.json");
  assert.equal(read(first.file).pool, "writer"); assert.equal(read(first.file).slot, 1);
  const second = acquire("second", { ...live, pool: "reviewer" });
  assert.equal(second.slot, 2);
  const third = acquire("third", { ...live, pool: "writer" });
  assert.equal(third.slot, 3);
  second.release();
  assert.throws(() => acquire("unreadable", { ...live, pool: "reviewer", memory: () => { throw new Error("CIM query failed"); } }), /CIM query failed/, "a reading that cannot be taken refuses");
  assert.throws(() => acquire("not a number", { ...live, pool: "reviewer", memory: () => NaN }), /Free memory reading unavailable/);
  assert.equal(fs.existsSync(slotFile(store, 2)), false, "nothing was admitted");
  first.update({ phase: "running", child: { pid: 777, start: "engine" } });
  const seen = [];
  assert.deepEqual(await waitForUnit(third, { ...live, deadline: Date.now() + 100, pollMs: 20, census: ({ accounted }) => { seen.push([...accounted.keys()].sort()); return accounted.has(777) ? [777] : []; } }), { freeMb: 8192 });
  assert.ok(seen.length > 0 && seen.every(pids => pids.includes(owner.pid) && !pids.includes(777)), `the holders' coordinators are accounted for and the recorded engine pid is not: ${JSON.stringify(seen)}`);
  fs.writeFileSync(slotFile(store, 2), JSON.stringify({ version: 2, token: "dead-peer", owner: { pid: 4000003, start: "gone" }, run: "dead peer", pool: "reviewer", slot: 2, heldSince: new Date().toISOString(), heldUptime: 1, phase: "running", child: { pid: 4000004, start: "orphan" } }));
  const peers = [];
  await assert.rejects(waitForUnit(third, { ...live, deadline: Date.now() + 1500, pollMs: 20, census: ({ accounted }) => { peers.push([...accounted.keys()]); return accounted.has(4000003) ? [] : [4000004]; } }), /still present: 4000004/, "a dead peer's orphan is foreign at the unit gate");
  assert.ok(peers.every(pids => !pids.includes(4000003)));
  fs.unlinkSync(slotFile(store, 2));
  first.update({ phase: "exited", child: null });
  assert.throws(() => acquire("beside a foreign process", { ...live, pool: "reviewer", census: () => [4242] }), error => error.waitable === "vitest processes" && /already running: 4242/.test(error.message), "a Vitest process outside every holder's ancestry blocks admission");
  const accountedCensus = acquire("beside the holders' own processes", { ...live, pool: "reviewer", census: ({ accounted }) => accounted.has(owner.pid) ? [] : [owner.pid] });
  assert.equal(accountedCensus.slot, 2, "a holder's own child does not block admission");
  accountedCensus.release();
  assert.throws(() => acquire("first", { ...live, pool: "reviewer" }), error => error.waitable === "reservation" && /Existing suite running for first; inspect/.test(error.message), "the same run directory is refused while its coordinator holds a slot");
  fs.writeFileSync(path.join(store, "waiting-left-behind.json"), JSON.stringify({ token: "left-behind", owner, pool: "writer", run: "first", arrivedAt: "2020-01-01T00:00:00.000Z" }));
  const unqueued = acquire("not queued behind a holder's stale row", { ...live, pool: "reviewer" });
  assert.equal(unqueued.slot, 2, "a holder's leftover row holds no place in the queue");
  assert.equal(fs.existsSync(path.join(store, "waiting-left-behind.json")), false, "and is removed");
  unqueued.release();
  const resumer = { pid: 4000010, start: "resume" };
  const withResumer = { ...live, identify: pid => pid === owner.pid ? owner : pid === resumer.pid ? resumer : null };
  fs.writeFileSync(path.join(store, "waiting-resume-of-first.json"), JSON.stringify({ token: "resume-of-first", owner: resumer, pool: "reviewer", run: "first", arrivedAt: "2020-01-01T00:00:00.000Z" }));
  const beside = acquire("admitted beside an ineligible resume waiter", { ...withResumer, pool: "reviewer" });
  assert.equal(beside.record.run, "admitted beside an ineligible resume waiter", "the resume waiter does not hold the queue");
  assert.ok(fs.existsSync(path.join(store, "waiting-resume-of-first.json")), "and keeps its row");
  beside.release();
  fs.unlinkSync(path.join(store, "waiting-resume-of-first.json"));
  fs.writeFileSync(path.join(store, "guard.json"), JSON.stringify({ owner }));
  const gated = Date.now();
  await assert.rejects(waitForUnit(first, { ...live, deadline: Date.now() + 100, pollMs: 20 }), /Reservation transaction unavailable/, "a held guard past the unit's deadline refuses");
  const gateElapsed = Date.now() - gated;
  fs.unlinkSync(path.join(store, "guard.json"));
  assert.ok(gateElapsed < 2500, `the unit gate gives up at its deadline, not after a whole guard wait (${gateElapsed} ms)`);
  third.release();
  const orphanToken = "orphaned-supervised", orphanAttempt = "0f6b1a2c-3d4e-4f50-8a9b-c0d1e2f3a4b5", orphanRun = path.join(scratch, "orphaned-run");
  const supervisorIdentity = { launcher: { pid: 4000020, start: "supervisor" }, helper: { pid: 4000021, start: "supervisor" } };
  fs.writeFileSync(slotFile(store, 2), JSON.stringify({ version: 2, token: orphanToken, owner: { pid: 4000011, start: "dead-coordinator" }, run: orphanRun, pool: "reviewer", slot: 2,
    heldSince: new Date().toISOString(), heldUptime: os.uptime(), phase: "running", attempt: orphanAttempt, child: { pid: 4000012, start: "engine" },
    supervision: { platform: "win32", reservationToken: orphanToken, attemptId: orphanAttempt, directory: path.join(orphanRun, orphanAttempt),
      root: { pid: 4000012, start: "engine" }, ...supervisorIdentity } }));
  const recycled = { pid: 4000011, start: "direct-vitest" };
  const orphanLive = { ...live, identify: pid => pid === owner.pid ? owner : pid === 4000011 ? recycled : pid === 4000020 || pid === 4000021 ? { pid, start: "supervisor" } : pid === 4000012 ? { pid: 4000012, start: "engine" } : null };
  const exempt = [];
  const recycledCensus = ({ accounted }) => { exempt.push([...accounted.keys()].sort()); return accounted.has(4000011) ? [] : [4000011]; };
  assert.throws(() => acquire("beside a recycled coordinator pid", { ...orphanLive, pool: "writer", census: recycledCensus }), error => error.waitable === "vitest processes" && /already running: 4000011/.test(error.message), "admission refuses the recycled pid as foreign");
  await assert.rejects(waitForUnit(first, { ...orphanLive, deadline: Date.now() + 1500, pollMs: 20, census: recycledCensus }), /still present: 4000011/, "the unit gate refuses the recycled pid as foreign");
  assert.ok(exempt.length >= 2 && exempt.every(pids => !pids.includes(4000011) && pids.includes(4000020) && pids.includes(4000021) && pids.includes(4000012) && pids.includes(owner.pid)), `the live supervisor and engine are accounted for, the dead coordinator's pid is not: ${JSON.stringify(exempt)}`);
  fs.unlinkSync(slotFile(store, 2));
  first.release();
  assert.deepEqual(slotFiles(store).filter(file => fs.existsSync(file)), [], "every slot is released");
  console.log("PASS: peer identity, foreign processes and queued resumes are checked before admission and at unit boundaries");
}

{
  const hold = (name, pool) => acquire(name, { ...live, pool });
  const peers = [hold("held writer", "writer"), hold("held reviewer 1", "reviewer"), hold("held reviewer 2", "reviewer")];
  const a = hold("A", "writer"), b = hold("B", "reviewer"), c = hold("C", "writer");
  const order = [], waits = {};
  const queue = (name, pool) => {
    waits[name] = [];
    return acquireWaiting(name, { ...live, pool, waitMs: 60000, pollMs: 20, onWait: row => waits[name].push(row) }).then(reservation => { order.push(name); return reservation; });
  };
  const w1 = queue("W1", "writer");
  await until(() => waits.W1.length > 0, "W1's first wait");
  const r1 = queue("R1", "reviewer");
  await until(() => waits.R1.length > 0, "R1's first wait");
  const w2 = queue("W2", "writer");
  await until(() => waits.W2.length > 0, "W2's first wait");
  const r2 = queue("R2", "reviewer");
  await until(() => waits.R2.length > 0, "R2's first wait");
  assert.equal(waitingRows().length, 4, "every waiter has a row");
  assert.ok(waits.W1.some(row => row.waiting === "reservation" && row.position === 1 && row.queued >= 1 && row.holders.length === 6 && row.freeMb === 8192), `rows carry the reason, the position, the holders and the reading: ${JSON.stringify(waits.W1[0])}`);
  await until(() => waits.R2.some(row => row.queued === 4), "R2 to see the whole queue");
  assert.ok(waits.R2.some(row => row.position === 4 && row.queued === 4), "the newest waiter is last");
  assert.throws(() => acquire("impatient", { ...live, pool: "reviewer" }), error => error.waitable === "reservation", "no slot, no admission for anyone");
  c.release();
  await until(() => order.length === 1, "the first admission");
  assert.deepEqual(order, ["R1"], "the last admitted run was a writer, so the oldest reviewer goes before the older writer");
  assert.throws(() => acquire("impatient", { ...live, pool: "writer" }), error => error.waitable === "reservation");
  b.release();
  await until(() => order.length === 2, "the second admission");
  assert.deepEqual(order, ["R1", "W1"], "then the oldest writer");
  a.release();
  await until(() => order.length === 3, "the third admission");
  assert.deepEqual(order, ["R1", "W1", "R2"], "then the remaining reviewer, as the last admitted run was a writer");
  const turns = waits.W2.filter(row => row.waiting === "queue");
  assert.ok(turns.every(row => /Queued behind the (?:writer run W1|reviewer run R[12])$/.test(row.detail)), `a waiter told to wait its turn reports whose turn it is: ${JSON.stringify(turns.map(row => row.detail))}`);
  assert.ok(waits.W2.every(row => ["reservation", "queue"].includes(row.waiting)), "a writer behind a full store waits on the store or on its turn");
  const [R1, W1, R2] = await Promise.all([r1, w1, r2]);
  assert.throws(() => acquire("no wait", { ...live, pool: "writer" }), error => error.waitable === "reservation");
  R1.release();
  await until(() => order.length === 4, "the last admission");
  assert.deepEqual(order, ["R1", "W1", "R2", "W2"]);
  const W2 = await w2;
  assert.deepEqual(waitingRows(), [], "admitted runs removed their rows");
  const parked = [];
  const later = acquireWaiting("later waiter", { ...live, pool: "writer", waitMs: 60000, pollMs: 20, onWait: row => parked.push(row) });
  await until(() => parked.length > 0, "the later waiter's first wait");
  assert.equal(parked[0].waiting, "reservation", "every slot is held, so it waits");
  assert.equal(waitingRows().length, 1, "its row is in the store while it waits");
  W1.release();
  const admittedLater = await later;
  assert.equal(admittedLater.record.run, "later waiter");
  W2.release();
  fs.writeFileSync(path.join(store, "waiting-dead-row.json"), JSON.stringify({ token: "dead-row", owner: { pid: 4000002, start: "gone" }, pool: "writer", run: "dead waiter", arrivedAt: "2020-01-01T00:00:00.000Z" }));
  const afterDead = acquire("after a dead waiter", { ...live, pool: "writer" });
  assert.equal(afterDead.record.run, "after a dead waiter", "a dead waiter does not hold the queue");
  assert.ok(fs.existsSync(path.join(store, "recovered-waiting-dead-row.json")), "the dead waiter's row is set aside as recovered evidence");
  assert.equal(fs.existsSync(path.join(store, "waiting-dead-row.json")), false);
  assert.deepEqual([R2, admittedLater, afterDead].map(holder => holder.slot).sort(), [4, 5, 6]);
  await assert.rejects(acquireWaiting("late reviewer", { ...live, pool: "reviewer", waitMs: 1500, pollMs: 50 }), error => {
    assert.match(error.message, /^Existing suite running in every slot \(6 of 6\)/);
    assert.match(error.message, /waited [0-9]+ s: queue position 1 of 1; holders: /);
    assert.match(error.message, /after a dead waiter \(writer, slot \d, reserved\)/);
    assert.match(error.message, /free memory 8192 MB \(9216 MB required for admission\)/);
    assert.match(error.message, /the Test Suite workflow on the pushed head is the route for the files that did not run/);
    return error.waitable === "reservation" && error.holders.length === 6;
  }, "the refusal reports the queue state");
  assert.deepEqual(waitingRows(), [], "a run that gives up withdraws its row");
  R2.release(); admittedLater.release(); afterDead.release();
  peers.forEach(holder => holder.release());
  console.log("PASS: waiters are admitted oldest first alternating between pools, a dead waiter's row is recovered, and the expired wait names position, holders, reading and route");
}

{
  const root = path.join(scratch, "same-millisecond");fs.mkdirSync(root);
  const tied = { ...live, root };
  const held = ["A", "B", "C", "D", "E", "F"].map((name, index) => acquire(name, { ...tied, pool: index % 2 ? "reviewer" : "writer" }));
  const rows = () => fs.readdirSync(root).filter(name => name.startsWith("waiting-")).map(name => read(path.join(root, name)));
  const realNow = Date.now;
  let inverted = 0;
  for (let attempt = 0; attempt < 20 && inverted < 3; attempt++) {
    const frozen = realNow();
    Date.now = () => frozen;
    const waits = { early: [], late: [] };
    const wait = name => acquireWaiting(`${name} ${attempt}`, { ...tied, pool: "writer", waitMs: 200, pollMs: 10, onWait: row => waits[name].push(row) }).then(() => assert.fail(`${name} is never admitted`), error => error);
    const early = wait("early");
    await until(() => waits.early.length > 0, "the early waiter's first wait");
    const late = wait("late");
    await until(() => waits.late.some(row => row.queued === 2), "the late waiter to see both rows");
    const [first, second] = [`early ${attempt}`, `late ${attempt}`].map(run => rows().find(row => row.run === run));
    assert.equal(first.arrivedAt, second.arrivedAt, "both waiters arrived in the same millisecond");
    if (first.token > second.token) inverted++;
    assert.ok(waits.late.filter(row => row.queued === 2).every(row => row.position === 2), `the later arrival is second whatever its token: early ${first.token}, late ${second.token}, rows ${JSON.stringify(waits.late.map(row => [row.position, row.queued]))}`);
    Date.now = realNow;
    await Promise.all([early, late]);
  }
  Date.now = realNow;
  assert.ok(inverted > 0, "at least one pair drew tokens in the opposite order to arrival");
  held.forEach(holder => holder.release());
  console.log("PASS: waiters arriving in the same millisecond keep their arrival order");
}

{
  const older = { version: 2, token: "older-checkout", owner, run: path.join(scratch, "older-run"), heldSince: new Date().toISOString(), heldUptime: os.uptime(), phase: "reserved" };
  fs.writeFileSync(slotFile(store, 1), JSON.stringify(older, null, 2) + "\n");
  assert.throws(() => acquire("single slot", { ...live, pool: "writer", slots: 1 }), error => /Existing suite running/.test(error.message) && error.holder.run === older.run && error.holder.pool === "writer" && error.holder.slot === 1, "a store of one slot honours the older record");
  assert.throws(() => acquire("below reserve for older checkout", { ...live, memory: () => 4095 }),
    error => error.waitable === "memory" && error.holder.run === older.run);
  const beside = acquire("beside the older checkout", { ...live, memory: () => 4096 });
  assert.equal(beside.slot, 2, "the new code takes the next slot");
  assert.deepEqual(read(slotFile(store, 1)), older, "the older record is untouched");
  beside.release();
  fs.unlinkSync(slotFile(store, 1));
  console.log("PASS: an older checkout's reservation.json is honoured as the first slot of the writer pool");
}

{
  const heldSince = new Date().toISOString();
  const heldUptime = os.uptime();
  const oldSlots = ["reservation.json", "reservation-2.json", "reservation-3.json"];
  for (const [index, name] of oldSlots.entries()) {
    const file = path.join(store, name);
    const record = { version: 2, token: randomUUID(), owner, run: path.join(scratch, name),
      pool: index === 1 ? "reviewer" : "writer", slot: index + 1, heldSince, heldUptime, phase: "reserved" };
    fs.writeFileSync(file, JSON.stringify(record));
    assert.throws(() => acquire("below reserve for three-slot checkout", { ...live, memory: () => 4095 }),
      error => error.waitable === "memory" && error.holder.run === record.run);
    acquire("at reserve for three-slot checkout", { ...live, memory: () => 4096 }).release();
    assert.deepEqual(read(file), record);
    fs.unlinkSync(file);
  }
  console.log("PASS: a record from a three-slot checkout is counted toward the reserve in any of its original slots");
}

{
  fs.writeFileSync(path.join(store, "waiting-row-one.json"), JSON.stringify({ token: "row-one", owner, pool: "writer", run: "somewhere", arrivedAt: new Date().toISOString() }));
  const seen = withProbeCleanupGuard(files => ({ files, guard: fs.existsSync(path.join(store, "guard.json")) }), { root: store });
  assert.deepEqual(seen.files, [...slotFiles(store), path.join(store, "waiting-row-one.json")], "the callback sees the six slots and the waiting row");
  assert.equal(seen.guard, true, "the guard is held while the callback runs");
  assert.equal(fs.existsSync(path.join(store, "guard.json")), false, "and released afterwards");
  fs.unlinkSync(path.join(store, "waiting-row-one.json"));
  const reviewerDirectory = path.join(scratch, "impower.review-jobs", "pr-2", "round-1", "codex");
  const clone = path.join(reviewerDirectory, "clone");
  const probe = () => { fs.mkdirSync(path.join(clone, ".git"), { recursive: true }); fs.writeFileSync(path.join(clone, ".git", "HEAD"), "ref: refs/heads/main\n"); fs.writeFileSync(path.join(clone, "probe.test.ts"), "probe"); };
  probe();
  const other = acquire(path.join(scratch, "elsewhere"), { ...live, pool: "writer" });
  const reviewerRun = acquire(path.join(clone, ".git", "run"), { ...live, pool: "reviewer" });
  assert.equal(reviewerRun.slot, 2);
  const preserved = removeProbeCheckouts(reviewerDirectory, { reservationRoot: store });
  assert.equal(preserved.skipped, true, "a reservation in the second slot naming the directory preserves it");
  assert.match(preserved.reason, /reservation-2\.json/);
  reviewerRun.release();
  fs.writeFileSync(path.join(store, "waiting-row-two.json"), JSON.stringify({ token: "row-two", owner, pool: "reviewer", run: path.join(clone, ".git", "run"), arrivedAt: new Date().toISOString() }));
  const queued = removeProbeCheckouts(reviewerDirectory, { reservationRoot: store });
  assert.equal(queued.skipped, true, "a waiting row naming the directory preserves it");
  assert.match(queued.reason, /waiting-row-two\.json/);
  fs.unlinkSync(path.join(store, "waiting-row-two.json"));
  const removed = removeProbeCheckouts(reviewerDirectory, { reservationRoot: store });
  assert.equal(removed.skipped, undefined, removed.reason);
  assert.equal(fs.existsSync(clone), false, "without a reservation or row the probe clone goes");
  other.release();
  console.log("PASS: probe cleanup reads every slot and waiting row and a reservation or row naming the directory preserves it");
}

{
  const enginePath = fileURLToPath(new URL("./fixtures/test-suite-engine-control.mjs", import.meta.url));
  const fixture = (directory, files) => {
    fs.mkdirSync(path.join(directory, ".git"), { recursive: true });
    fs.mkdirSync(path.join(directory, "node_modules", "vitest"), { recursive: true });
    fs.writeFileSync(path.join(directory, "node_modules", "vitest", "package.json"), '{"version":"2.1.9"}');
    fs.writeFileSync(path.join(directory, "package.json"), "{}");
    for (const file of files) fs.writeFileSync(path.join(directory, file), "bounded fixture");
    return canonicalPath(directory);
  };
  const clone = fixture(path.join(scratch, "impower.review-jobs", "pr-3", "round-1", "codex", "clone"), ["a.test.ts", "b.test.ts"]);
  const worktree = fixture(path.join(scratch, "worktree"), ["c.test.ts"]);
  const units = [];
  const dependencies = (pool, extra = {}) => ({ root: store, census: () => [], memory: () => 8192, stdio: "ignore", pollMs: 20, identify: live.identify,
    prepareRuntime: coordinator.prepareRuntime, prepareChild: coordinator.prepareChild, enginePath, ...extra,
    ownedChild: async value => {
      const [, , mode, , , file] = value.prepared.args;
      units.push({ pool, mode, file: file ? path.basename(file) : null, slotsHeld: slotFiles(store).filter(slot => fs.existsSync(slot)).length });
      return coordinator.ownedChild(value);
    } });
  const lines = [], log = console.log;
  console.log = (...args) => { lines.push(args.join(" ")); };
  let reviewerExit, writerExit;
  try {
    let writerRun;
    const reviewerDependencies = dependencies("reviewer");
    const inner = reviewerDependencies.ownedChild;
    reviewerDependencies.ownedChild = async value => {
      if (!writerRun) {
        writerRun = main(["run", worktree, "c.test.ts", "--wait", "30"], dependencies("writer"));
        await until(() => slotFiles(store).filter(slot => fs.existsSync(slot)).length === 2, "the writer's admission beside the reviewer");
      }
      return inner(value);
    };
    reviewerExit = await main(["run", clone, "a.test.ts", "b.test.ts", "--wait", "5"], reviewerDependencies);
    writerExit = await writerRun;
  } finally { console.log = log; }
  assert.equal(reviewerExit, 0, `the reviewer run passes: ${lines.filter(line => line.includes('"exit"')).join("\n")}`);
  assert.equal(writerExit, 0, "the writer run passes");
  assert.ok(lines.includes(JSON.stringify({ status: "admitted", pool: "reviewer", slot: 1, freeMb: 8192 })), "the probe clone's run announces the reviewer pool, its slot and the reading");
  assert.ok(lines.includes(JSON.stringify({ status: "admitted", pool: "writer", slot: 2, freeMb: 8192 })), "the worktree's run announces the writer pool, its slot and the reading");
  assert.equal(lines.filter(line => line === '{"status":"acquired"}').length, 2, "each run announces its admission once");
  assert.ok(units.some(unit => unit.pool === "writer" && unit.slotsHeld === 2), `the writer executed while the reviewer held its slot: ${JSON.stringify(units)}`);
  assert.deepEqual(units.filter(unit => unit.pool === "reviewer").map(unit => unit.mode), ["select", "run-direct", "run-direct", "merge"]);
  assert.deepEqual(units.filter(unit => unit.pool === "writer").map(unit => unit.mode), ["select", "run-direct", "merge"]);
  assert.deepEqual(slotFiles(store).filter(slot => fs.existsSync(slot)), [], "both slots are released");
  console.log("PASS: a probe clone's run and a worktree's run are admitted together and both complete");

  const marked = [];
  console.log = (...args) => { marked.push(args.join(" ")); };
  process.env.IMPOWER_TEST_POOL = "reviewer";
  try { assert.equal(await main(["run", worktree, "c.test.ts", "--wait", "5"], dependencies("reviewer")), 0); }
  finally { console.log = log; delete process.env.IMPOWER_TEST_POOL; }
  assert.ok(marked.includes(JSON.stringify({ status: "admitted", pool: "reviewer", slot: 1, freeMb: 8192 })), "IMPOWER_TEST_POOL=reviewer puts a worktree run in the reviewer pool");

  const events = path.join(worktree, ".git", "engine-control-events.jsonl");
  const before = fs.readFileSync(events, "utf8").split("\n").filter(Boolean).length;
  const holders = ["one", "two", "three", "four", "five", "six"].map((name, index) => acquire(name, { ...live, pool: index % 2 ? "reviewer" : "writer" }));
  const refused = [];
  console.log = (...args) => { refused.push(args.join(" ")); };
  try {
    await assert.rejects(main(["run", worktree, "c.test.ts", "--wait", "5"], dependencies("writer")), error => error.notRun === true
      && /Existing suite running in every slot \(6 of 6\)/.test(error.message) && /queue position 1 of 1/.test(error.message)
      && /holders: one \(writer, slot 1, reserved\); .*; six \(reviewer, slot 6, reserved\)/.test(error.message)
      && /free memory 8192 MB \(9216 MB required for admission\)/.test(error.message) && /Test Suite workflow on the pushed head/.test(error.message), "the expired wait is a not-run that reports the queue state");
  } finally { console.log = log; }
  assert.ok(refused.some(line => line.includes('"waiting":"reservation"') && line.includes('"position":1')), `the wait rows carried the position: ${refused.join(" | ")}`);
  assert.ok(!refused.includes('{"status":"acquired"}'), "nothing was admitted");
  assert.equal(fs.readFileSync(events, "utf8").split("\n").filter(Boolean).length, before, "no engine ran");
  assert.deepEqual(waitingRows(), [], "the refused run withdrew its row");
  for (const holder of holders) holder.release();
  console.log("PASS: a run refused within --wait has not run and names the queue position, holders, reading and route");

  let readings = 0;
  const stalled = [];
  console.log = (...args) => { stalled.push(args.join(" ")); };
  let exit;
  try { exit = await main(["run", clone, "a.test.ts", "b.test.ts", "--wait", "1"], dependencies("reviewer", { memory: () => ++readings <= 3 ? 8192 : 1000 })); }
  finally { console.log = log; }
  assert.equal(exit, 1, "the stalled run is an ordinary incomplete failure");
  const summary = JSON.parse(stalled.find(line => line.includes('"coordinationError"')) ?? "{}");
  assert.match(summary.diagnostics?.coordinationError ?? "", /1000 MB is below the 3072 MB floor/, `the stall is named: ${stalled.join("\n")}`);
  assert.deepEqual(summary.completed?.map(file => path.basename(file.file ?? file)), ["a.test.ts"], `the completed file keeps its result: ${JSON.stringify(summary.completed)}`);
  assert.deepEqual(summary.unfinished?.map(file => [path.basename(file.file), file.status]), [["b.test.ts", "not-run"]], "the remaining file ends not run");
  assert.ok(stalled.some(line => line.includes('"waiting":"memory"') && line.includes('"freeMb":1000')), "the unit wait reported the reading");
  assert.deepEqual(slotFiles(store).filter(slot => fs.existsSync(slot)), [], "the stalled holder released its slot at the end");
  console.log("PASS: a holder stalled by the floor at a unit boundary keeps its slot until it ends and reports the stall");
}
