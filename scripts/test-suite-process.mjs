import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { processIdentity } from "./reviewer-slots.mjs";
import { readTreeProof, readRecordedTreeProof, readWindowsJobRecovery, assertAttemptBinding, confirmedNoHelper } from "./test-suite-child.mjs";

export { processIdentity };
export const machineRoot = process.platform === "win32"
  ? path.join(process.env.ProgramData || "C:\\ProgramData", "Impower", "test-suite")
  : "/var/tmp/impower-test-suite";
export const admissionFloorMb = 3072;
export const admissionReserveMb = 1024;
export const admissionSlots = 6;
export const poolSlotLimit = 4;
const legacyAdmissionSlots = 3;
export const pools = Object.freeze(["writer", "reviewer"]);
export const slotFile = (root, index) => path.join(root, index === 1 ? "reservation.json" : `reservation-${index}.json`);
export const slotFiles = (root = machineRoot, slots = admissionSlots) => Array.from({ length: slots }, (_, index) => slotFile(root, index + 1));
const waitingName = /^waiting-[A-Za-z0-9-]+\.json$/;
const waitingFile = (root, token) => path.join(root, `waiting-${token}.json`);
const lastAdmittedFile = root => path.join(root, "last-admitted.json");

export function freeMemoryMb() {
  if (process.platform === "win32") {
    const script = "$ErrorActionPreference='Stop'; (Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory";
    const raw = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true }).trim();
    if (!/^\d+$/.test(raw)) throw new Error(`Free memory reading unavailable: ${raw.slice(0, 80) || "no value"}`);
    return Math.floor(Number(raw) / 1024);
  }
  if (process.platform !== "linux") throw new Error("Test suites require Windows or Linux");
  const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(fs.readFileSync("/proc/meminfo", "utf8"));
  if (!match) throw new Error("Free memory reading unavailable: /proc/meminfo has no MemAvailable");
  return Math.floor(Number(match[1]) / 1024);
}

export function runPool({ env = process.env, directory } = {}) {
  const declared = env.IMPOWER_TEST_POOL;
  if (declared !== undefined && !pools.includes(declared)) throw new Error(`IMPOWER_TEST_POOL must be writer or reviewer, not ${JSON.stringify(declared)}`);
  if (declared === "reviewer") return "reviewer";
  if (directory && path.resolve(directory).split(/[\\/]+/).some(segment => /\.review-jobs$/i.test(segment))) return "reviewer";
  return "writer";
}
export const same = (a, b) => a && b && a.pid === b.pid && a.start === b.start;
const validIdentity = value => Number.isSafeInteger(value?.pid) && value.pid > 0 && typeof value.start === "string" && value.start.length > 0;
export function atomic(file, value, { admissionRoot, deadline: callerDeadline, work } = {}) {
  work?.check();
  const temp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try { fd = fs.openSync(temp, "wx"); }
  catch (error) { throw admissionRoot ? admissionFailure(admissionRoot, error, callerDeadline, work) : error; }
  let identity, failure, cleanupDeadline = callerDeadline, published = false;
  try {
    try {
      identity = fs.fstatSync(fd, { bigint: true });
      fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n", "utf8");
      fs.fsyncSync(fd);
    } catch (error) { throw admissionRoot ? admissionFailure(admissionRoot, error, callerDeadline, work) : error; }
    finally {
      try { fs.closeSync(fd); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
    }
    const retry = cutoff(Date.now() + 1000);
    if (!admissionRoot) cleanupDeadline = retry.deadline;
    for (;;) {
      work?.check();
      try { fs.renameSync(temp, file); published = true; return admissionRoot ? identity : undefined; }
      catch (error) {
        if (admissionRoot) {
          let privateFilePresent;
          try { privateFilePresent = stillOwned(temp, identity); }
          catch { throw Object.assign(error, { reservationRetryUnsafe: true }); }
          if (!privateFilePresent) {
            Object.defineProperty(error, "atomicPublicationCandidate", { value: { file, identity }, configurable: true });
            let current;
            try { current = publishedIdentity(file, identity, value?.token, callerDeadline ?? Date.now() + guardWaitMs); }
            catch { throw Object.assign(error, { reservationRetryUnsafe: true }); }
            published = true;
            Object.defineProperty(error, "atomicPublication", { value: { file, identity: current }, configurable: true });
            throw error;
          }
          throw admissionFailure(admissionRoot, error, callerDeadline, work);
        }
        if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code) || !waitForFileRetry(retry, 20)) throw error;
      }
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (!published) {
      try {
        if (!identity) throw new Error(`Private reservation file identity unavailable at ${temp}; preserve it for inspection`);
        removeGuard(temp, identity, cleanupDeadline);
      } catch (error) {
        if (admissionRoot || !failure) throw Object.assign(error, { reservationRetryUnsafe: true });
        const detail = `Could not retire the private publication file at ${temp}: ${error.message}`;
        if (Object.isExtensible(failure)) failure.message += `; ${detail}`;
        else console.error(detail);
      }
    }
  }
}
export const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function readAdmissionRecord(file) {
  try { return read(file); }
  catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;
    throw Object.assign(new Error(`Reservation record unreadable at ${file}: ${cause.message}; admission remains blocked; retrying is safe after the record is repaired or its writer finishes`, { cause }), { reservationRecordUnreadable: true });
  }
}

function observePresent(action, observe) {
  try { return observe(action); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

function unlinkOwned(file, identity) {
  const current = fs.lstatSync(file, { bigint: true });
  if (!sameFile(current, identity)) throw new Error(`Private reservation file ownership changed at ${file}; preserve it for inspection`);
  fs.unlinkSync(file);
}

const sameFile = (current, identity) => current.isFile() && identity?.isFile() && current.ino !== 0n
  && current.ino === identity.ino && current.birthtimeNs === identity.birthtimeNs
  && (process.platform === "win32" || current.dev === identity.dev);

function publishedIdentity(file, expected, token, deadline, observe = observeImmediately) {
  const retry = cutoff(deadline);
  for (;;) {
    try {
      const current = observe(() => fs.lstatSync(file, { bigint: true }));
      if (!current.isFile() || !expected?.isFile() || current.ino === 0n || current.ino !== expected.ino
        || (process.platform !== "win32" && current.dev !== expected.dev) || observe(() => read(file))?.token !== token
        || !sameFile(observe(() => fs.lstatSync(file, { bigint: true })), current)) throw new Error("Reservation ownership changed");
      return current;
    } catch (error) {
      if (!transientFileError(error) || error.code === "ENOENT" || !waitForFileRetry(retry)) throw error;
    }
  }
}

function stillOwned(file, identity) {
  try { return sameFile(fs.lstatSync(file, { bigint: true }), identity); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function removeGuard(file, identity, deadline = Date.now() + guardWaitMs) {
  if (!identity) throw new Error(`Reservation guard identity unavailable at ${file}; preserve it for inspection`);
  const retry = cutoff(deadline);
  for (;;) {
    try { unlinkOwned(file, identity); return; }
    catch (error) {
      if (error.code === "ENOENT") {
        let current;
        try { current = fs.lstatSync(file, { bigint: true }); }
        catch (inspection) { if (inspection.code === "ENOENT") return;throw inspection; }
        if (!sameFile(current, identity)) throw new Error(`Private reservation file ownership changed at ${file}; preserve it for inspection`);
      }
      if (!transientFileError(error) || !waitForFileRetry(retry)) throw error;
    }
  }
}

const storeDenied = (root, error) => new Error(`Reservation store not writable at ${root} (${error.code}); this process cannot take the machine-wide Vitest reservation, so it cannot run Vitest here`);
const transientFileError = error => ["EEXIST", "ENOENT", "EPERM", "EACCES", "EBUSY"].includes(error.code);
const admissionExpiry = () => Object.assign(new Error("Reservation files busy; admission wait expired before publication"), { reservationFilesBusy: true, admissionDeadlineExpired: true });
const ordinaryAdmissionExpiry = error => (error.admissionDeadlineExpired || error.guardDeadlineExpired)
  && !error.guardCleanupError && !error.reservationRetryUnsafe;

function sampleAdmissionMemory(memory, floorMb, describeLowMemory) {
  const freeMb = memory();
  if (!Number.isFinite(freeMb)) throw new Error(`Free memory reading unavailable: ${String(freeMb)}`);
  const lowMemory = freeMb < floorMb ? describeLowMemory(freeMb) : null;
  return {
    freeMb, lowMemory,
    expiry(error, previous) {
      return ordinaryAdmissionExpiry(error) ? lowMemory ?? previous ?? error : error;
    },
  };
}

const observationExpired = Symbol("admission observation expired");
const observeImmediately = action => action();

function partialObservation(action) {
  try { return action(); }
  catch (error) { if (error !== observationExpired) throw error; return null; }
}

function cutoff(deadline = Infinity, onExpiry = admissionExpiry) {
  const remaining = () => deadline - Date.now();
  const expired = () => remaining() <= 0;
  return {
    deadline, remaining, expired,
    check(error = onExpiry) { if (expired()) throw error(); },
    observe(action) {
      if (expired()) throw observationExpired;
      return action();
    },
    limit(otherDeadline) { return cutoff(Math.min(deadline, otherDeadline), onExpiry); },
  };
}

function waitForFileRetry(retry, delay = 10) {
  if (retry.expired()) return false;
  Atomics.wait(sleeper, 0, 0, guardRetryDelay(delay, retry));
  return !retry.expired();
}

function waitBudget(deadline, began = Date.now()) {
  const work = cutoff(deadline);
  return { work, retry: work.limit(deadline ?? began) };
}
function admissionFailure(root, error, deadline = Date.now() + guardWaitMs, work) {
  if (error.reservationRetryUnsafe || !transientFileError(error)) return error;
  if (work?.expired()) return admissionExpiry();
  const probe = path.join(root, `write-probe-${randomUUID()}.tmp`);
  let fd, identity;
  try {
    fd = fs.openSync(probe, "wx");
    identity = fs.fstatSync(fd, { bigint: true });
    work?.check();
    fs.writeFileSync(fd, "reservation store write probe");
    work?.check();
    fs.fsyncSync(fd);
  } catch (failure) {
    return failure.admissionDeadlineExpired ? failure : storeDenied(root, failure);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
      if (!identity) throw new Error(`Private reservation probe identity unavailable at ${probe}`);
      try { removeGuard(probe, identity, deadline); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
    }
  }
  return Object.assign(new Error(`Reservation files busy at ${root} (${error.code}); writable store confirmed, but acquisition did not complete`), { reservationFilesBusy: true });
}

const names = (command, within) => !within || command.toLowerCase().includes(within.toLowerCase());

// workaround(windows): a child keeps a dead parent's pid, which a newer process can reuse, so a parent edge needs creation-time order (seen with Windows 11 10.0.26300)
export function foreignVitestProcesses(rows, ownPid = process.pid, { within, accounted = new Map(), identify = processIdentity } = {}) {
  const byPid = new Map(rows.map(row => [row.pid, row]));
  const lookup = memoized(identify);
  const parentOf = row => {
    const parent = byPid.get(row.parent);
    if (!parent || parent.pid === row.pid || !Number.isFinite(row.created) || !Number.isFinite(parent.created) || parent.created > row.created) return undefined;
    return parent;
  };
  const reaches = pid => {
    const seen = new Set();
    for (let current = byPid.get(pid); current && !seen.has(current.pid); current = parentOf(current)) {
      const original = accounted.get(current.pid);
      if (original && same(original, lookup(current.pid))) return true;
      seen.add(current.pid);
    }
    return false;
  };
  return rows.filter(row => row.pid !== ownPid && row.node !== false && (!row.command ? !within : /vitest|tinypool/i.test(row.command) && names(row.command, within)))
    .filter(row => !reaches(row.pid)).map(row => row.pid);
}

export function windowsVitestProcesses(raw, ownPid = process.pid, options = {}) {
  const parsed = JSON.parse(raw.replace(/[\u0000-\u001f]/g, " ").trim() || "[]");
  const rows = Array.isArray(parsed) ? parsed : parsed === null ? [] : [parsed];
  if (rows.some(p => !p || !Number.isSafeInteger(p.ProcessId) || p.ProcessId < 0 || (p.CommandLine !== null && typeof p.CommandLine !== "string")
    || (p.ParentProcessId !== undefined && p.ParentProcessId !== null && !Number.isSafeInteger(p.ParentProcessId))
    || (p.Created !== undefined && p.Created !== null && typeof p.Created !== "number")
    || (p.Name !== undefined && p.Name !== null && typeof p.Name !== "string"))) throw new Error("Malformed Windows process census");
  return foreignVitestProcesses(rows.map(p => ({ pid: p.ProcessId, parent: p.ParentProcessId ?? null, created: typeof p.Created === "number" ? p.Created : NaN, command: p.CommandLine,
    node: p.Name === undefined || p.Name === null || /^node(?:\.exe)?$/i.test(p.Name) })), ownPid, options);
}

export function vitestProcesses({ within, accounted, observe = observeImmediately } = {}) {
  const identify = pid => observe(() => processIdentity(pid));
  if (process.platform === "win32") {
    const script = "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n='Created';e={if($_.CreationDate){[math]::Floor($_.CreationDate.ToFileTimeUtc()/10000)}else{$null}}}) | ConvertTo-Json -Compress";
    const raw = observe(() => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }));
    return windowsVitestProcesses(raw, process.pid, { within, accounted, identify });
  }
  if (process.platform !== "linux") throw new Error("Test suites require Windows or Linux");
  const rows = [];
  for (const name of observe(() => fs.readdirSync("/proc"))) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = observe(() => fs.readFileSync(`/proc/${name}/stat`, "utf8"));
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const parent = Number(fields[1]), created = Number(fields[19]);
      const argv = observe(() => fs.readFileSync(`/proc/${name}/cmdline`, "utf8")).split("\0");
      const executable = path.basename(argv[0] || "");
      const node = /^(?:node(?:js)?(?:\s|$)|vitest)/i.test(executable) && !!identify(Number(name));
      rows.push({ pid: Number(name), parent: Number.isSafeInteger(parent) ? parent : null, created: Number.isFinite(created) ? created : NaN, command: argv.join(" "), node });
    } catch (error) { if (!["ENOENT", "ESRCH"].includes(error.code)) throw error; }
  }
  return foreignVitestProcesses(rows, process.pid, { within, accounted, identify });
}

const publicationStages = new Map([
  ["no-launch", { phase: "launching", activeRoot: "absent", terminalRoot: "absent", terminalAuthorization: "no-launch" }],
  ["may-launch", { phase: "launching", activeRoot: "absent", terminalRoot: "optional", terminalAuthorization: "may-launch", requiresHelper: true }],
  ["root-started", { phase: "running", activeRoot: "required", terminalAuthorization: "may-launch", requiresHelper: true }],
]);

function publicationPhase(supervision, terminal, child, root) {
  const stage = publicationStages.get(supervision.authorizationPhase);
  if (!stage) throw new Error("Unknown launch authorization phase");
  if (stage.requiresHelper && !supervision.helper) throw new Error("Launch authorization requires a recorded supervisor helper");
  const rootRule = terminal ? stage.terminalRoot : stage.activeRoot;
  if (!rootRule || rootRule === "absent" && (child || root || supervision.root)
    || rootRule === "required" && (!child || !supervision.root)) throw new Error("Engine identity disagrees with the reservation publication stage");
  return terminal ? "exited" : stage.phase;
}

function assertPublishedRoot(supervision, child, root) {
  if (child && !same(child, supervision.root) || root && !same(root, supervision.root)) {
    throw new Error("Supervision root disagrees with the reservation");
  }
}

export function supervisorPublication(supervision, { terminal = false, child = supervision.root ?? null } = {}) {
  const phase = publicationPhase(supervision, terminal, child);
  assertPublishedRoot(supervision, child);
  return { phase, child, supervision };
}

export function terminalSupervisorEvidence(previous, result) {
  const stage = publicationStages.get(previous.authorizationPhase);
  return { ...previous, ...result, authorizationPhase: stage.terminalAuthorization };
}

function boundSupervision(record) {
  const { child, root, supervision } = record;
  if (child && root && !same(child, root)) throw new Error("Recorded child and root identities disagree");
  if (supervision == null) return null;
  if (record.version !== 2 || typeof record.token !== "string" || !record.token || supervision.reservationToken !== record.token
    || typeof record.run !== "string" || !path.isAbsolute(record.run)) throw new Error("Supervision does not bind to the reservation");
  assertAttemptBinding(supervision, { id: record.attempt, directory: path.join(record.run, record.attempt) });
  if (!["win32", "linux"].includes(supervision.platform)) throw new Error("Unknown supervisor platform");
  for (const identity of [supervision.launcher, supervision.helper, supervision.root]) {
    if (identity != null && !validIdentity(identity)) throw new Error("Invalid supervision process identity");
  }
  if (supervision.helper && !supervision.launcher) throw new Error("Supervisor helper was recorded without its launcher");
  if (supervision.helper) {
    if (supervision.platform === "linux" && !same(supervision.launcher, supervision.helper)) throw new Error("Linux launcher/helper identity differs");
    if (supervision.platform === "win32" && supervision.launcher.pid === supervision.helper.pid) throw new Error("Windows launcher and helper must be distinct processes");
  }
  if (supervision.root && [supervision.launcher?.pid, supervision.helper?.pid].includes(supervision.root.pid)) {
    throw new Error("Supervisor and engine identities must differ");
  }
  if (supervision.authorizationPhase !== undefined
    && record.phase !== publicationPhase(supervision, record.phase === "exited", child, root)) {
    throw new Error("Slot phase disagrees with the reservation publication stage");
  }
  assertPublishedRoot(supervision, child, root);
  return supervision;
}

export function reservationState(record, identify = processIdentity, { uptime = os.uptime, observe = observeImmediately } = {}) {
  if (!record?.owner?.pid || !record.owner.start) return "unknown";
  if (!validIdentity(record.owner) || record.version !== undefined && ![1, 2].includes(record.version)) return "unknown";
  let owner;
  try { owner = identify(record.owner.pid); }
  catch (error) { if (error !== observationExpired && record.version === 2) return "unknown"; throw error; }
  if (same(record.owner, owner)) return "running";
  if (owner !== null && !validIdentity(owner)) return "unknown";
  for (const original of [record.child, record.root].filter(value => value !== undefined && value !== null)) {
    if (!validIdentity(original)) return "unknown";
    let current;
    try { current = identify(original.pid); }
    catch (error) { if (error === observationExpired) throw error; return "unknown"; }
    if (current !== null && !validIdentity(current)) return "unknown";
    if (same(original, current)) return "running";
  }
  if (record.version === 2) {
    const preBoot = () => Number.isFinite(record.heldUptime) && observe(uptime) < record.heldUptime;
    try {
      const expected = boundSupervision(record);
      if (!expected) return record.phase === "reserved" && !record.child && !record.root || preBoot() ? "interrupted" : "unknown";
      const preSpawnExit = record.phase === "exited" && !expected.launcher && !expected.helper && confirmedNoHelper(expected);
      const beforeAuthorization = expected.version === 1 && expected.authorizationPhase === "no-launch"
        && [undefined, false].includes(expected.launchAuthorized) && !expected.root && !record.child
        && ["win32", "linux"].includes(expected.platform)
        && typeof record.run === "string" && path.isAbsolute(record.run)
        && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(expected.launchNonce)
        && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(expected.reservationToken);
      const noLaunch = beforeAuthorization && (record.phase === "launching" || preSpawnExit);
      for (const original of [expected.launcher, expected.helper, ...[expected.root].filter(value => value !== undefined && value !== null)]) {
        if (noLaunch && (original === undefined || original === null)) continue;
        if (!validIdentity(original)) return "unknown";
        const current = identify(original.pid);
        if (current !== null && !validIdentity(current)) return "unknown";
        if (same(original, current)) return "running";
      }
      if (preBoot()) return "interrupted";
      const close = expected.launcherClose;
      const closedBeforeAuthorization = close && (Number.isInteger(close.exit) && !close.signal
        || expected.platform === "linux" && close.exit === null && close.signal === "SIGTERM");
      const terminalNoLaunch = beforeAuthorization && record.phase === "exited" && expected.launchAuthorized === false
        && expected.status === "not-run" && expected.exitConfirmed === true
        && expected.helperExitEvidence?.observation === "original-identity-absent"
        && same(expected.helperExitEvidence.identity, expected.helper)
        && closedBeforeAuthorization;
      if (noLaunch || terminalNoLaunch) {
        const proofFile = path.join(expected.directory, "tree-proof.json");
        if (expected.proofFile !== undefined && expected.proofFile !== proofFile) return "unknown";
        try { observe(() => fs.lstatSync(proofFile)); }
        catch (error) {
          if (error.code === "ENOENT") return "interrupted";
          throw error;
        }
        const helper = expected.helper ?? (expected.platform === "linux" ? expected.launcher : null);
        const proof = readTreeProof({ ...expected, proofFile, helper }, { identify, close, observe });
        return proof.root === null && proof.status === "not-run" ? "interrupted" : "unknown";
      }
      try { readTreeProof(expected, { identify, close: expected.launcherClose, observe }); }
      catch (error) {
        if (error.code !== "ENOENT") throw error;
        if (typeof record.run !== "string" || !path.isAbsolute(record.run)) return "unknown";
        if (expected.exitConfirmed === true) observe(() => readRecordedTreeProof(expected, { identify }));
        else readWindowsJobRecovery(expected, { observe });
      }
      return "interrupted";
    } catch (error) { if (error === observationExpired) throw error; return "unknown"; }
  }
  if (["reserved", "exited"].includes(record.phase)) return "interrupted";
  if (record.phase !== "running" || !record.child?.start) return "unknown";
  return "interrupted";
}

function guarded(root, action, { work, retry = work, recovery = retry,
  cleanupDeadline = retry.deadline, identify = processIdentity, admitting = false, sweep = true }) {
  const guard = path.join(root, "guard.json");
  let identity, cause, contention;
  const checkCutoff = () => work.check(() => contention ?? guardExpiry(root));
  const denied = (error) => ["EPERM", "EACCES"].includes(error.code)
    ? storeDenied(root, error)
    : null;
  checkCutoff();
  try { fs.mkdirSync(root, { recursive: true }); }
  catch (error) { throw denied(error) || error; }
  checkCutoff();
  if (sweep) sweepCreating(root, identify, work);
  for (let delay = 10; ; delay = Math.min(delay * 2, 200)) {
    const checkAttempt = contention ? () => retry.check(() => contention) : checkCutoff;
    checkAttempt();
    try { identity = publishOwned(root, guard, checkAttempt, cleanupDeadline); break; }
    catch (error) {
      if (error === contention || error.guardDeadlineExpired) throw error;
      let owner, ownerFailure;
      if (error.code === "EEXIST" && recovery) {
        try {
          const held = judge(root, guard, identify, admitting, cleanupDeadline, recovery);
          owner = held?.owner;
          ownerFailure = held?.ownerFailure;
          if (held?.abandoned && recoverAbandonedGuard(root, guard, identify, admitting, recovery, cleanupDeadline) && !recovery.expired()) continue;
        }
        catch (recoveryError) { error = recoveryError; }
      }
      if (error.reservationRetryUnsafe || error.guardOwnerLookupFailed) throw error;
      if (error.reservationFilesBusy) {
        contention = error;
      } else if (error.code === "EEXIST") {
        const holder = owner ? `; recorded guard owner PID ${owner.pid}, start ${owner.start}` : "";
        const inspection = ownerFailure ? `; owner inspection failed: ${ownerFailure.message}` : "";
        contention = Object.assign(new Error(`Reservation transaction unavailable at ${guard}: ${error.message}${holder}${inspection}`,
          { cause: ownerFailure }), { guardHeld: true });
      } else if (transientFileError(error)) {
        contention = admissionFailure(root, error, cleanupDeadline, work);
        if (!contention.reservationFilesBusy) throw contention;
      } else {
        throw new Error(`Reservation transaction unavailable at ${guard}: ${error.message}`, { cause: error });
      }
      if (admitting && !contention.guardHeld) throw contention;
      retry.check(() => contention);
      Atomics.wait(sleeper, 0, 0, guardRetryDelay(delay, retry));
    }
  }
  try {
    checkCutoff();
    return action(path.join(root, "reservation.json"), checkCutoff);
  } catch (error) { cause = error; throw error; }
  finally {
    try { removeGuard(guard, identity, cleanupDeadline); }
    catch (error) {
      if (!cause) throw error;
      delete cause.reservationFilesBusy;
      delete cause.reservationRecordUnreadable;
      delete cause.reservationUnknown;
      delete cause.waitable;
      cause.guardCleanupError = error.message;
      console.error(`Reservation guard cleanup failed after ${cause.message}: ${error.message}`);
    }
  }
}

const creatingName = /^creating-(\d+)-(.+)-[0-9a-f]{8}\.tmp$/;
let ownIdentityValue;
const ownIdentity = () => ownIdentityValue ??= processIdentity(process.pid);
function publishOwned(root, file, checkCutoff, deadline) {
  const owner = ownIdentity();
  const temp = path.join(root, `creating-${owner.pid}-${owner.start}-${randomUUID().slice(0, 8)}.tmp`);
  let fd, identity, created = false;
  try {
    checkCutoff();
    fd = fs.openSync(temp, "wx");
    created = true;
    identity = fs.fstatSync(fd, { bigint: true });
    fs.writeFileSync(fd, JSON.stringify({ owner }));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    checkCutoff();
    fs.linkSync(temp, file);
    return identity;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (created) removeCreating(temp, Math.min(deadline, Date.now() + 1000));
  }
}

const leftCreating = new Set();
let exitRetry = false;
function removeCreating(temp, deadline) {
  const retry = cutoff(deadline);
  for (;;) {
    try { fs.unlinkSync(temp); leftCreating.delete(temp); return; }
    catch (error) {
      if (error.code === "ENOENT") { leftCreating.delete(temp); return; }
      if (!["EPERM", "EBUSY", "EACCES"].includes(error.code) || !waitForFileRetry(retry)) {
        if (!exitRetry) {
          exitRetry = true;
          process.once("exit", () => { for (const file of [...leftCreating]) removeCreating(file, Date.now()); });
        }
        leftCreating.add(temp);
        return;
      }
    }
  }
}

function sweepCreating(root, identify, work) {
  for (const file of leftCreating) {
    if (work.expired()) return;
    removeCreating(file, Date.now());
  }
  let names;
  try { names = work.observe(() => fs.readdirSync(root)); } catch { return; }
  for (const name of names) {
    if (work.expired()) return;
    const match = creatingName.exec(name);
    if (!match) continue;
    const owner = { pid: Number(match[1]), start: match[2] };
    try {
      if (same(owner, work.observe(() => identify(owner.pid)))) continue;
      if (work.expired()) return;
      fs.unlinkSync(path.join(root, name));
    } catch {}
  }
}

const claimDepth = 4;

function recoveryFailure(root, error, admitting, deadline, work) {
  if (!admitting || process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) return error;
  try {
    const failure = admissionFailure(root, error, deadline, work);
    if (failure !== error) failure.cause ??= error;
    return failure;
  } catch (probeError) {
    throw Object.assign(new AggregateError([error, probeError],
      `Recovery and writability probe failed at ${root}: ${error.message}; ${probeError.message}`, { cause: error }),
      { reservationRetryUnsafe: true });
  }
}

function judge(root, file, identify, admitting, deadline, work) {
  const { observe } = work;
  let fd, identity, text;
  try {
    fd = observe(() => fs.openSync(file, "r"));
    identity = observe(() => fs.fstatSync(fd, { bigint: true }));
    text = observe(() => fs.readFileSync(fd, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error === observationExpired) return { identity, abandoned: false };
    throw recoveryFailure(root, error, admitting, deadline, work);
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  let owner;
  try { owner = JSON.parse(text)?.owner; } catch { return { identity, abandoned: false }; }
  if (!validIdentity(owner)) return { identity, abandoned: false };
  try { return { identity, owner, abandoned: !same(owner, observe(() => identify(owner.pid))) }; }
  catch (error) {
    if (error === observationExpired) return { identity, owner, abandoned: false };
    if (typeof error?.code !== "string") return { identity, owner, abandoned: false, ownerFailure: error };
    throw Object.assign(new Error(`Reservation transaction unavailable at ${file}: ${error.message}`, { cause: error }),
      { guardOwnerLookupFailed: true });
  }
}

function setAside(root, file, identity, prefix, admitting, recovery, cleanupDeadline) {
  try {
    if (!sameFile(recovery.observe(() => fs.lstatSync(file, { bigint: true })), identity)) return false;
    const stamp = new Date().toISOString().replace(/[^0-9]/g, "");
    if (recovery.expired()) return false;
    fs.renameSync(file, path.join(root, `${prefix}-${stamp}-${randomUUID().slice(0, 8)}.json`));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    if (error === observationExpired) return false;
    throw recoveryFailure(root, error, admitting, cleanupDeadline, recovery);
  }
}

function withClaim(root, file, identify, admitting, action, recovery, cleanupDeadline, depth = 0) {
  let identity;
  for (let attempt = 0; identity === undefined; attempt++) {
    if (recovery.expired()) return false;
    try { identity = publishOwned(root, file, () => recovery.check(), cleanupDeadline); }
    catch (error) {
      if (error.reservationRetryUnsafe) throw error;
      if (ordinaryAdmissionExpiry(error)) return false;
      if (error.code !== "EEXIST") throw recoveryFailure(root, error, admitting, cleanupDeadline, recovery);
      if (attempt > 0 || depth >= claimDepth) return false;
      const held = judge(root, file, identify, admitting, cleanupDeadline, recovery);
      if (held && !held.abandoned) return false;
      if (held) {
        const takeover = path.join(root, `${path.basename(file, ".json")}-${held.identity.ino}-${held.identity.birthtimeNs}.json`);
        if (!withClaim(root, takeover, identify, admitting,
          () => setAside(root, file, held.identity, "recovered-claim", admitting, recovery, cleanupDeadline),
          recovery, cleanupDeadline, depth + 1)) return false;
      }
    }
  }
  let failure;
  try { return action(); }
  catch (error) { failure = error; throw error; }
  finally {
    try { removeGuard(file, identity, cleanupDeadline); }
    catch (error) {
      const refusal = failure ? new AggregateError([failure, error],
        `Recovery and claim cleanup failed at ${file}: ${failure.message}; ${error.message}`, { cause: failure }) : error;
      throw Object.assign(refusal, { reservationRetryUnsafe: true });
    }
  }
}

function recoverAbandonedGuard(root, guard, identify, admitting, recovery, cleanupDeadline) {
  return withClaim(root, path.join(root, "guard-recovery.json"), identify, admitting, () => {
    const held = judge(root, guard, identify, admitting, cleanupDeadline, recovery);
    if (!held) return true;
    return held.abandoned && setAside(root, guard, held.identity, "recovered-guard", admitting, recovery, cleanupDeadline);
  }, recovery, cleanupDeadline);
}

const guardWaitMs = 5000;
const guardPollMs = 100;
const maintenanceGuardWaitMs = 15000;
const guardExpiry = root => Object.assign(new Error(`Reservation transaction unavailable at ${path.join(root, "guard.json")}: guard wait expired`), { guardDeadlineExpired: true });
const guardRetryDelay = (delay, retry) => Math.min(delay, Math.max(1, Math.floor(retry.remaining() / 2)));
const maintenanceCutoff = (root, began = Date.now()) => cutoff(began + maintenanceGuardWaitMs, () => guardExpiry(root));
const sleeper = new Int32Array(new SharedArrayBuffer(4));
export function withProbeCleanupGuard(action, { root = machineRoot } = {}) {
  const began = Date.now();
  const work = maintenanceCutoff(root, began);
  const inspect = allowMissing => {
    const directories = new Map();
    for (let current = path.resolve(root); ; current = path.dirname(current)) {
      work.check();
      let stat;
      try { stat = fs.lstatSync(current, { bigint: true }); }
      catch (error) { if (!allowMissing || error.code !== "ENOENT") throw error; }
      if (stat) {
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Ambiguous cleanup reservation store at ${current}; preserve reviewer scratch`);
        directories.set(current, stat);
      }
      if (path.dirname(current) === current) break;
    }
    return directories;
  };
  const before = inspect(true);
  const result = guarded(root, (_file, checkCutoff) => {
    const after = inspect(false);
    for (const [directory, original] of before) {
      const current = after.get(directory);
      if (!current || current.ino !== original.ino || current.dev !== original.dev || current.birthtimeNs !== original.birthtimeNs)
        throw new Error(`Cleanup reservation store changed at ${directory}; preserve reviewer scratch`);
    }
    checkCutoff();
    const waiting = fs.readdirSync(root).filter(name => waitingName.test(name)).sort().map(name => path.join(root, name));
    checkCutoff();
    const value = action([...slotFiles(root), ...waiting]);
    if (value && typeof value.then === "function") {
      Promise.resolve(value).catch(() => {});
      throw new Error("Probe cleanup callback must complete synchronously under its guard");
    }
    return value;
  }, { work, recovery: null });
  return { ...result, elapsedMs: Date.now() - began };
}
const elapsedSince = (value, now) => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, now - time)) : null;
};

const holderSummary = (record, slot, observedAt) => ({ run: record.run, pool: record.pool ?? "writer", slot, phase: record.phase, attempt: record.attempt,
  file: record.file ?? null, mode: record.mode ?? null, unitStartedAt: record.unitStartedAt ?? null,
  progress: record.progress ?? null, timeoutMs: record.timeoutMs ?? null,
  heldSince: record.heldSince ?? null, heldAgeMs: elapsedSince(record.heldSince, observedAt),
  unitElapsedMs: elapsedSince(record.unitStartedAt, observedAt),
  lastProgressAgeMs: elapsedSince(record.progress?.at, observedAt) });

const memoized = (identify, observe = observeImmediately) => {
  const seen = new Map();
  return pid => {
    if (!seen.has(pid)) seen.set(pid, observe(() => identify === processIdentity && pid === process.pid ? ownIdentity() : identify(pid)));
    return seen.get(pid);
  };
};

const accountedIdentities = (records, lookup) => {
  const identities = new Map();
  const live = value => validIdentity(value) && same(value, lookup(value.pid));
  for (const record of records) {
    if (live(record.owner)) { identities.set(record.owner.pid, record.owner); continue; }
    const supervision = boundSupervision(record);
    for (const value of [supervision?.launcher, supervision?.helper, record.child, record.root]) {
      if (live(value)) identities.set(value.pid, value);
    }
  }
  return identities;
};

const sequenced = row => Number.isSafeInteger(row.sequence);
const byArrival = (a, b) => (sequenced(a) && sequenced(b) ? a.sequence - b.sequence : 0)
  || Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt) || (a.token < b.token ? -1 : a.token > b.token ? 1 : 0);

function archiveReservation(root, record, options) {
  if (typeof record.token !== "string" || !/^[A-Za-z0-9-]+$/.test(record.token)) throw new Error("Invalid recovery token; preserve the reservation");
  const file = path.join(root, `recovered-${record.token}.json`);
  let prior, exists = true;
  try { prior = read(file); }
  catch (error) { if (error.code !== "ENOENT") throw options?.admissionRoot ? admissionFailure(root, error, options.deadline, options.work) : error; exists = false; }
  if (exists) {
    const { recoveredAt, ...saved } = prior;
    if (JSON.stringify(saved) !== JSON.stringify(record)) throw new Error(`Recovery archive differs at ${file}; preserve both records`);
  } else atomic(file, { ...record, recoveredAt: new Date().toISOString() }, options);
}

function scanReservations(root, slots, lookup, uptime, refuse, observe = observeImmediately) {
  const holders = [], interrupted = [];
  let pending;
  const complete = partialObservation(() => {
    for (let index = 1; index <= slots; index++) {
      const file = slotFile(root, index);
      if (!observePresent(() => fs.lstatSync(file, { bigint: true }), observe)) continue;
      const record = observe(() => readAdmissionRecord(file));
      const slot = { index, file, record };
      pending = slot;
      const state = reservationState(record, lookup, { uptime, observe });
      if (state === "running") holders.push(slot);
      else if (state === "interrupted") interrupted.push(slot);
      else throw refuse(slot, state);
      pending = undefined;
    }
    return true;
  });
  if (holders.length) {
    const unproven = interrupted.find(({ record }) => record.version !== 2);
    if (unproven) throw refuse(unproven, "unknown");
    for (const slot of holders) {
      try { boundSupervision(slot.record); }
      catch { throw refuse(slot, "unknown"); }
    }
  }
  return { holders, interrupted, pending, complete: complete === true };
}

function censusWithOwners(records, lookup, census, observe = observeImmediately) {
  return partialObservation(() => {
    const accounted = observe(() => accountedIdentities(records, lookup));
    return observe(() => census === vitestProcesses ? census({ accounted, observe }) : census({ accounted }));
  });
}

function recoverInterrupted(root, interrupted, publication = { work: cutoff() }) {
  for (const { file, record } of interrupted) {
    publication.work.check();
    archiveReservation(root, record, publication);
    publication.work.check();
    try { fs.unlinkSync(file); }
    catch (error) { throw publication.admissionRoot ? admissionFailure(root, error, publication.deadline, publication.work) : error; }
  }
}

function reconcileAdmission(root, options = { work: cutoff() }, observe = observeImmediately) {
  let marker;
  try { marker = observe(() => readAdmissionRecord(lastAdmittedFile(root))); }
  catch (error) { if (error.code === "ENOENT") return null;throw error; }
  if (!marker?.pending) {
    if (!pools.includes(marker?.pool)) throw new Error("Ambiguous admission marker; preserve reservation evidence");
    return { marker };
  }
  if (!Number.isSafeInteger(marker.slot) || marker.slot < 1 || marker.slot > admissionSlots || !marker.token || !pools.includes(marker.pool)
    || (marker.previous !== null && (!marker.previous || marker.previous.pending || !pools.includes(marker.previous.pool)))) throw new Error("Ambiguous pending admission marker; preserve reservation evidence");
  let record;
  const file = slotFile(root, marker.slot);
  try { record = observe(() => readAdmissionRecord(file)); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (record && record.token !== marker.token) throw new Error("Pending admission slot ownership changed; preserve reservation evidence");
  const committed = record ? { pool: marker.pool, token: marker.token, at: marker.at } : marker.previous;
  try {
    if (committed === null) {
      options.work.check();
      fs.unlinkSync(lastAdmittedFile(root));
    }
    else atomic(lastAdmittedFile(root), committed, options);
  } catch (error) {
    if (!error.admissionDeadlineExpired || error.reservationRetryUnsafe) throw error;
  }
  return { marker: committed, slot: record ? { index: marker.slot, file, record } : undefined };
}

function waitingQueue(root, identify, holders, work, waiting) {
  const rows = [];
  partialObservation(() => {
    for (const name of work.observe(() => fs.readdirSync(root))) {
      if (!waitingName.test(name)) continue;
      const file = path.join(root, name);
      const row = observePresent(() => readAdmissionRecord(file), work.observe);
      if (typeof row?.token !== "string" || name !== `waiting-${row.token}.json` || !row.owner?.pid || !row.owner.start || !pools.includes(row.pool) || !Number.isFinite(Date.parse(row.arrivedAt))) continue;
      const samePath = waiting?.token === row.token;
      if (samePath && JSON.stringify(row) === JSON.stringify(waiting.row)) continue;
      if (holders.some(holder => same(holder.owner, row.owner) && holder.run === row.run)) {
        if (!samePath && !work.expired()) { try { fs.unlinkSync(file); } catch {} }
        continue;
      }
      if (same(row.owner, identify(row.owner.pid))) { rows.push(row); continue; }
      if (!samePath && !work.expired()) { try { fs.renameSync(file, path.join(root, `recovered-waiting-${row.token}.json`)); } catch {} }
    }
  });
  return rows.sort(byArrival);
}

function hasWaitingRow(waiting) {
  return waiting?.identity || waiting?.candidate;
}

function removeWaitingRow(root, waiting) {
  if (!hasWaitingRow(waiting)) return;
  const file = waitingFile(root, waiting.token);
  try {
    const identity = waiting.identity ?? publishedIdentity(file, waiting.candidate, waiting.token, Date.now());
    if (!stillOwned(file, identity) || JSON.stringify(read(file)) !== JSON.stringify(waiting.row))
      throw new Error(`Waiting row ownership changed at ${file}; preserve it for inspection`);
    unlinkOwned(file, identity);
    waiting.identity = waiting.candidate = undefined;
  } catch (error) {
    if (error.code === "ENOENT") waiting.identity = waiting.candidate = undefined;
    else console.error(`Waiting row not withdrawn: ${error.message}`);
  }
}

export function acquire(run, { root = machineRoot, pool = "writer", identify = processIdentity, uptime = os.uptime, census = vitestProcesses, memory = freeMemoryMb,
  floorMb = admissionFloorMb, slots = admissionSlots, waiting = null, guardWaitMs: waitMs = guardWaitMs, admitWaitMs = waitMs, budget, supervised = false } = {}) {
  if (!pools.includes(pool)) throw new Error(`Unknown test pool ${JSON.stringify(pool)}; the pools are writer and reviewer`);
  const work = budget?.work ?? cutoff();
  work.check();
  const sample = sampleAdmissionMemory(memory, floorMb, freeMb =>
    Object.assign(new Error(`Free memory ${freeMb} MB is below the ${floorMb} MB base admission floor`), {
      waitable: "memory", freeMb, requiredMb: floorMb,
    }));
  const { freeMb } = sample;
  work.check(() => sample.expiry(Object.assign(new Error("Admission deadline elapsed during memory sampling"), { admissionDeadlineExpired: true })));
  const began = Date.now();
  const retry = (budget?.retry ?? work).limit(began + admitWaitMs);
  const bounded = Number.isFinite(work.deadline);
  const recovery = bounded ? work : admitWaitMs > 0 ? retry : null;
  const publication = { admissionRoot: root, deadline: bounded ? work.deadline : began + (admitWaitMs || waitMs), work };
  let published = false, admissionFile;
  const reserve = () => guarded(root, () => {
    try {
    const { observe } = work;
    const reconciled = partialObservation(() => reconcileAdmission(root, publication, observe));
    const last = reconciled?.marker ?? null;
    const reconciledSlot = work.expired() ? reconciled?.slot : undefined;
    const observedAt = Date.now();
    const lookup = memoized(identify, observe);
    const { holders, interrupted, pending, complete } = scanReservations(root, slots, lookup, uptime, ({ file, index, record }, state) =>
      Object.assign(new Error(`Existing suite ${state}; inspect ${file} and ${record.run}; node scripts/test-suite.mjs recover-reservation rechecks containment under the guard and preserves recoverable records; ambiguous evidence stays protected`), { reservationUnknown: true, holder: holderSummary(record, index, observedAt) }), observe);
    const foreign = censusWithOwners(holders.map(({ record }) => record), lookup, census, observe);
    if (interrupted.length && foreign?.length === 0) recoverInterrupted(root, interrupted, publication);
    const summaries = holders.map(holder => holderSummary(holder.record, holder.index, observedAt));
    const requiredMb = floorMb + admissionReserveMb * holders.length;
    const owner = partialObservation(() => lookup(process.pid));
    if (!owner && !work.expired()) throw new Error("Coordinator identity unavailable");
    const others = waitingQueue(root, lookup, holders.map(holder => holder.record), work, waiting);
    const queueObserved = !work.expired();
    if (waiting && owner && !hasWaitingRow(waiting)) waiting.sequence = Math.max(0, ...others.filter(sequenced).map(row => row.sequence)) + 1;
    const mine = waiting && owner ? { token: waiting.token, owner, pool, run, arrivedAt: waiting.arrivedAt, sequence: waiting.sequence } : null;
    const candidates = [...others, ...(mine ? [mine] : [])].sort(byArrival);
    const position = queueObserved && mine ? candidates.indexOf(mine) + 1 : null;
    const poolHolders = name => summaries.filter(holder => holder.pool === name).length;
    const blocked = (waitable, message) => {
      if (work.expired()) removeWaitingRow(root, waiting);
      else if (mine) {
        const file = waitingFile(root, mine.token);
        let present = true;
        try { read(file); } catch (error) { if (error.code !== "ENOENT") throw error; present = false; }
        try {
          if (!present) {
            waiting.identity = waiting.candidate = undefined;
            waiting.row = mine;
            waiting.candidate = atomic(file, mine, publication);
            waiting.identity = publishedIdentity(file, waiting.candidate, waiting.token, publication.deadline);
            waiting.candidate = undefined;
          }
        } catch (error) {
          if (!error.admissionDeadlineExpired || error.reservationRetryUnsafe) throw error;
        }
      }
      return Object.assign(new Error(message), { waitable, holders: summaries, holdersComplete: complete, holder: summaries[0], freeMb, requiredMb, position,
        queued: queueObserved ? candidates.length : null });
    };
    if (interrupted.length && foreign?.length) throw blocked("vitest processes", `Vitest processes still present: ${foreign.join(", ")}`);
    const sameRun = holders.find(holder => holder.record.run === run);
    if (sameRun) throw blocked("reservation", `Existing suite running for ${run}; inspect ${sameRun.file}`);
    if (holders.length >= slots) throw blocked("reservation", `Existing suite running in every slot (${holders.length} of ${slots}); inspect ${holders.map(holder => holder.file).join(", ")}`);
    if (poolHolders(pool) >= poolSlotLimit) throw blocked("pool slots", `The ${pool} pool holds its ${poolSlotLimit} slots`);
    if (freeMb < requiredMb) throw blocked("memory", `Free memory ${freeMb} MB is below the ${requiredMb} MB ${complete ? "required for admission" : "minimum observed for admission"}`);
    if (foreign?.length) throw blocked("vitest processes", `Vitest processes already running: ${foreign.join(", ")}`);
    work.check(() => {
      const error = admissionExpiry();
      if (summaries.length) {
        error.message += `; observed holders: ${describeHolders(summaries)}`;
        error.holder = summaries[0];
      }
      const unverified = pending ?? reconciledSlot;
      if (unverified) error.message += `; observed reservation for ${unverified.record.run} in slot ${unverified.index}; identity check pending`;
      return error;
    });
    const admissible = candidates.filter(row => poolHolders(row.pool) < poolSlotLimit && !holders.some(holder => holder.record.run === row.run));
    const preferred = admissible.filter(row => row.pool !== last?.pool);
    const next = (preferred.length ? preferred : admissible)[0];
    if (next && next !== mine) throw blocked("queue", `Queued behind the ${next.pool} run ${next.run}`);
    const index = Array.from({ length: slots }, (_, at) => at + 1).find(at => !holders.some(holder => holder.index === at));
    const file = slotFile(root, index);
    admissionFile = file;
    const record = { ...(supervised ? { version: 2 } : {}), token: randomUUID(), owner, run, pool, slot: index,
      heldSince: new Date().toISOString(), heldUptime: uptime(), phase: "reserved" };
    const marker = { pool, token: record.token, at: record.heldSince };
    work.check();
    if (index <= legacyAdmissionSlots) {
      atomic(lastAdmittedFile(root), { ...marker, slot: index, pending: true, previous: last }, publication);
      work.check();
    }
    const writtenIdentity = atomic(file, record, publication);
    published = true;
    let fileIdentity = publishedIdentity(file, writtenIdentity, record.token, publication.deadline), pendingIdentity;
    if (index > legacyAdmissionSlots) {
      try { atomic(lastAdmittedFile(root), marker, publication); }
      catch (cause) {
        try { unlinkOwned(file, fileIdentity); }
        catch (cleanup) { throw new AggregateError([cause, cleanup], `Pool turn and reservation cleanup failed at ${file}: ${cause.message}; ${cleanup.message}`); }
        if (cause.reservationFilesBusy && !cause.reservationRetryUnsafe) {
          published = false;
          throw cause;
        }
        throw new Error(`Pool turn could not be recorded at ${file}: ${cause.message}`, { cause });
      }
    }
    removeWaitingRow(root, waiting);
    const verifyOwned = (deadline, work) => {
      const observe = work ? action => { work.check(); return action(); } : observeImmediately;
      const matches = () => observe(() => stillOwned(file, fileIdentity))
        && observe(() => read(file))?.token === record.token && observe(() => stillOwned(file, fileIdentity));
      if (pendingIdentity) {
        try { fileIdentity = publishedIdentity(file, pendingIdentity, record.token, deadline, observe); }
        catch (error) {
          if (work?.expired() || !matches()) throw error;
        }
        pendingIdentity = undefined;
      }
      if (!matches()) throw new Error("Reservation ownership changed");
    };
    const update = (values) => {
      const retry = cutoff(Date.now() + waitMs);
      const { deadline } = retry;
      let previousError;
      for (;;) {
        if (previousError) retry.check(() => previousError);
        let written = false;
        try {
          verifyOwned(deadline);
          Object.assign(record, values);
          const updatedIdentity = atomic(file, record, { admissionRoot: root, deadline });
          written = true;
          pendingIdentity = updatedIdentity;
          fileIdentity = publishedIdentity(file, updatedIdentity, record.token, deadline);
          pendingIdentity = undefined;
          return;
        } catch (error) {
          if (error.atomicPublication?.file === file) { fileIdentity = error.atomicPublication.identity;pendingIdentity = undefined;written = true; }
          else if (error.atomicPublicationCandidate?.file === file) pendingIdentity = error.atomicPublicationCandidate.identity;
          if (written || error.reservationRetryUnsafe || (!transientFileError(error) && !error.reservationFilesBusy)) throw error;
          previousError = error;
          retry.check(() => previousError);
          Atomics.wait(sleeper, 0, 0, guardRetryDelay(10, retry));
        }
      }
    };
    return { record, slot: index, file, freeMb, update, release() {
      const work = maintenanceCutoff(root);
      guarded(root, (_file, checkCutoff) => {
        let previousError;
        for (;;) {
          if (previousError) work.check(() => previousError);
          try {
            verifyOwned(work.deadline, work);
            reconcileAdmission(root, { admissionRoot: root, deadline: work.deadline, work }, action => {
              checkCutoff();
              return action();
            });
            if (!["reserved", "exited"].includes(record.phase)) throw new Error("Child exit unconfirmed; preserve reservation");
            checkCutoff();
            fs.unlinkSync(file);
            break;
          } catch (error) {
            if (error.reservationRetryUnsafe || (!transientFileError(error) && !error.reservationFilesBusy) || error.code === "ENOENT") throw error;
            previousError = error;
            work.check(() => previousError);
            Atomics.wait(sleeper, 0, 0, guardRetryDelay(10, work));
          }
        }
      }, { work, identify });
    } };
    } catch (error) {
      if (error.atomicPublication && error.atomicPublication.file === admissionFile) published = true;
      if (waiting && error.atomicPublication?.file === waitingFile(root, waiting.token)) waiting.identity = error.atomicPublication.identity;
      if (waiting && error.atomicPublicationCandidate?.file === waitingFile(root, waiting.token)) waiting.candidate = error.atomicPublicationCandidate.identity;
      throw published ? error : admissionFailure(root, error, publication.deadline, work);
    }
  }, { work, retry, recovery, identify, admitting: true, cleanupDeadline: publication.deadline });
  try { return reserve(); }
  catch (error) { throw sample.expiry(error); }
}

export function releaseKeeping(reservation, cause) {
  try { reservation.release(); }
  catch (error) { console.error(`Release failed after ${cause.message}: ${releaseDiagnostic(reservation, error)}`); }
}

export function releaseDiagnostic(reservation, error) {
  let state;
  try {
    state = read(reservation.file).token === reservation.record.token
      ? "slot still holds this token; node scripts/test-suite.mjs recover-reservation rechecks containment under the guard"
      : "slot now holds another token; preserve it";
  }
  catch (inspection) { state = inspection.code === "ENOENT" ? "slot is absent" : `slot state unavailable: ${inspection.message}`; }
  return `${error.message}; ${state}; never delete reservation records`;
}

export function recoverReservations({ root = machineRoot, slots = admissionSlots, identify = processIdentity, uptime = os.uptime, census = vitestProcesses } = {}) {
  const work = maintenanceCutoff(root);
  return guarded(root, () => {
    reconcileAdmission(root);
    const lookup = memoized(identify);
    const refuse = ({ file }, state) => new Error(`Recovery refused: suite ${state} at ${file}; preserve the record and its attempt evidence`);
    const { holders, interrupted } = scanReservations(root, slots, lookup, uptime, refuse);
    if (!interrupted.length && holders.length) throw refuse(holders[0], "running");
    const foreign = censusWithOwners(holders.map(({ record }) => record), lookup, census);
    if (foreign.length) throw new Error(`Recovery refused: Vitest processes still present: ${foreign.join(", ")}`);
    recoverInterrupted(root, interrupted);
    return interrupted.map(({ file, record }) => ({ file, token: record.token, run: record.run }));
  }, { work, identify });
}

const pause = (ms, retry) => new Promise(resolve => setTimeout(resolve, Math.max(0, Math.min(ms, retry.remaining()))));

function withdraw(root, waiting, identify, retry) {
  const work = cutoff();
  try {
    guarded(root, () => removeWaitingRow(root, waiting), { work, retry: retry.limit(Date.now() + guardWaitMs), identify, recovery: null, sweep: false });
  } catch (error) { console.error(`Waiting row not withdrawn: ${error.message}`); }
}

const describeHolders = holders => holders?.length
  ? holders.map(holder => `${holder.run} (${holder.pool}, slot ${holder.slot}, ${holder.phase}${holder.file ? `, ${path.basename(holder.file)}` : ""})`).join("; ")
  : "none";

function expired(error, waitedMs, blockedError) {
  const guardDetail = error.guardHeld && blockedError ? `; last guard observation: ${error.message}` : "";
  if (guardDetail) error = blockedError;
  const queue = error.position === null ? blockedError : error;
  const position = Number.isInteger(queue?.position) ? `queue position ${queue.position} of ${queue.queued}; ` : "";
  const resourceDetail = error.waitable && error.holders
    ? `: ${position}${error.holdersComplete ? "holders" : "observed holders"}: ${describeHolders(error.holders)}; free memory ${error.freeMb} MB (${error.requiredMb} MB ${error.holdersComplete ? "required for admission" : "minimum observed for admission"})`
    : "";
  const message = `${error.message}; waited ${Math.round(waitedMs / 1000)} s`
    + resourceDetail
    + guardDetail
    + "; the Test Suite workflow on the pushed head is the route for the files that did not run";
  return Object.assign(new Error(message), error, { message });
}

export async function acquireWaiting(run, { waitMs = 0, pollMs = 2000, onWait = () => {}, ...options } = {}) {
  const began = Date.now();
  const budget = waitBudget(waitMs > 0 ? began + waitMs : undefined, began);
  const { retry } = budget;
  const waiting = waitMs > 0 ? { token: randomUUID(), arrivedAt: new Date(began).toISOString() } : null;
  let previousError, blockedError;
  for (;;) {
    if (previousError && retry.expired()) {
      if (hasWaitingRow(waiting)) withdraw(options.root ?? machineRoot, waiting, options.identify ?? processIdentity, retry);
      throw expired(previousError, Date.now() - began, blockedError);
    }
    try { return acquire(run, { ...options, admitWaitMs: 0, waiting, budget }); }
    catch (error) {
      if (ordinaryAdmissionExpiry(error)) error = previousError ?? (error.guardDeadlineExpired ? admissionExpiry() : error);
      const reason = error.guardCleanupError || error.reservationRetryUnsafe ? null
        : error.reservationRecordUnreadable ? "reservation record" : error.reservationUnknown ? "unknown reservation" : error.reservationFilesBusy ? "reservation files" : error.guardHeld ? "guard" : error.waitable ?? (error.admissionDeadlineExpired ? "deadline" : null);
      if (!reason || retry.expired()) {
        if (hasWaitingRow(waiting)) withdraw(options.root ?? machineRoot, waiting, options.identify ?? processIdentity, retry);
        throw reason ? expired(error, Date.now() - began, blockedError) : error;
      }
      onWait({ waiting: reason, detail: error.message, ...(error.holder ? { holder: error.holder } : {}),
        ...(error.waitable ? { holders: error.holders, position: error.position, queued: error.queued, freeMb: error.freeMb, requiredMb: error.requiredMb } : {}) });
      previousError = error;
      if (!error.guardHeld) blockedError = error;
      const retryMs = error.guardHeld || error.reservationFilesBusy
        ? guardRetryDelay(Math.min(pollMs, guardPollMs), retry)
        : pollMs;
      await pause(retryMs, retry);
    }
  }
}

export async function waitForUnit(reservation, { deadline, pollMs = 2000, census = vitestProcesses, memory = freeMemoryMb,
  floorMb = admissionFloorMb, root = machineRoot, slots = admissionSlots, identify = processIdentity, uptime = os.uptime, onWait = () => {} } = {}) {
  const { work, retry } = waitBudget(deadline);
  let blocker;
  const unitDeadline = () => Object.assign(new Error("Unit admission deadline elapsed during resource sampling"), { admissionDeadlineExpired: true });
  const unitExpiry = () => blocker ?? unitDeadline();
  const memoryBlocker = freeMb => new Error(`Free memory ${freeMb} MB is below the ${floorMb} MB floor`);
  for (;;) {
    (blocker ? retry : work).check(unitExpiry);
    const sample = sampleAdmissionMemory(memory, floorMb, memoryBlocker);
    const { freeMb, lowMemory } = sample;
    work.check(() => sample.expiry(unitDeadline(), blocker));
    let foreign;
    try {
      foreign = guarded(root, (_file, checkCutoff) => {
        const { observe } = work;
        const lookup = memoized(identify, observe);
        const records = [reservation.record];
        let unknownPeer;
        checkCutoff();
        const observed = partialObservation(() => {
          for (const file of slotFiles(root, slots)) {
            if (file === reservation.file) continue;
            const record = observePresent(() => readAdmissionRecord(file), observe);
            if (record === undefined) continue;
            const state = reservationState(record, lookup, { uptime, observe });
            if (state === "running") records.push(record);
            else if (state === "unknown") unknownPeer ??= file;
          }
          return censusWithOwners(records, lookup, census, observe);
        });
        if (unknownPeer && !observed?.length) throw new Error(`Existing suite unknown; inspect ${unknownPeer} before starting this unit`);
        if (observed === null) throw unitDeadline();
        return observed;
      }, { work, retry: retry.limit(Date.now() + guardWaitMs), identify });
    } catch (error) {
      if (ordinaryAdmissionExpiry(error)) throw sample.expiry(error, blocker);
      if (error.guardCleanupError || error.reservationRetryUnsafe) throw error;
      if (!error.guardHeld && !error.reservationFilesBusy) throw error;
      retry.check(() => lowMemory ?? error);
      onWait({ waiting: error.guardHeld ? "guard" : "reservation files", detail: error.message });
      blocker = lowMemory ?? error;
      await pause(guardRetryDelay(Math.min(pollMs, guardPollMs), retry), retry);
      continue;
    }
    if (freeMb >= floorMb && !foreign.length) {
      work.check(unitExpiry);
      return { freeMb };
    }
    blocker = lowMemory ?? new Error(`Vitest processes still present: ${foreign.join(", ")}`);
    retry.check(() => blocker);
    onWait({ waiting: freeMb < floorMb ? "memory" : "vitest processes", freeMb, floorMb, ...(foreign.length ? { pids: foreign } : {}) });
    await pause(pollMs, retry);
  }
}
