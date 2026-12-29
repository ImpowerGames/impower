import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isProcessId, processExists, processIdentity, windowsRunningIdentities } from "./reviewer-slots.mjs";
import { readTreeProof, readRecordedTreeProof, readWindowsJobRecovery, assertAttemptBinding, confirmedNoHelper } from "./test-suite-child.mjs";

export { processIdentity };
export const machineRoot = process.platform === "win32"
  ? path.join(process.env.ProgramData || "C:\\ProgramData", "Impower", "test-suite")
  : "/var/tmp/impower-test-suite";
export const recoveredAgeMs = 7 * 24 * 60 * 60 * 1000;
export const recoveredName = /^recovered-[A-Za-z0-9-]+\.json$/;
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
export function atomic(file, value, { admissionRoot, deadline: callerDeadline, admissionDeadline } = {}) {
  const temp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try { fd = fs.openSync(temp, "wx"); }
  catch (error) { throw admissionRoot ? admissionFailure(admissionRoot, error, callerDeadline) : error; }
  let identity, published = false;
  try {
    try {
      if (admissionRoot) identity = fs.fstatSync(fd, { bigint: true });
      fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n", "utf8");
      fs.fsyncSync(fd);
    } catch (error) { throw admissionRoot ? admissionFailure(admissionRoot, error, callerDeadline) : error; }
    finally {
      try { fs.closeSync(fd); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
    }
    const deadline = Date.now() + 1000;
    for (;;) {
      if (Number.isFinite(admissionDeadline) && Date.now() >= admissionDeadline) throw admissionExpiry();
      try { fs.renameSync(temp, file); published = true; return identity; }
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
          throw admissionFailure(admissionRoot, error, callerDeadline);
        }
        if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code) || Date.now() >= deadline) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
  } finally {
    if (admissionRoot && !published) {
      if (!identity) throw new Error(`Private reservation file identity unavailable at ${temp}; preserve it for inspection`);
      try { removeGuard(temp, identity, Math.max(0, (callerDeadline ?? Date.now() + guardWaitMs) - Date.now())); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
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

function unlinkOwned(file, identity) {
  const current = fs.lstatSync(file, { bigint: true });
  if (!sameFile(current, identity)) throw new Error(`Private reservation file ownership changed at ${file}; preserve it for inspection`);
  fs.unlinkSync(file);
}

const sameFile = (current, identity) => current.isFile() && identity?.isFile() && current.ino !== 0n
  && current.ino === identity.ino && current.birthtimeNs === identity.birthtimeNs
  && (process.platform === "win32" || current.dev === identity.dev);

function publishedIdentity(file, expected, token, deadline) {
  for (;;) {
    try {
      const current = fs.lstatSync(file, { bigint: true });
      if (!current.isFile() || !expected?.isFile() || current.ino === 0n || current.ino !== expected.ino
        || (process.platform !== "win32" && current.dev !== expected.dev) || read(file)?.token !== token
        || !sameFile(fs.lstatSync(file, { bigint: true }), current)) throw new Error("Reservation ownership changed");
      return current;
    } catch (error) {
      if (!transientFileError(error) || error.code === "ENOENT" || Date.now() >= deadline) throw error;
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
}

function stillOwned(file, identity) {
  try { return sameFile(fs.lstatSync(file, { bigint: true }), identity); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function removeGuard(file, identity, waitMs = guardWaitMs) {
  if (!identity) throw new Error(`Reservation guard identity unavailable at ${file}; preserve it for inspection`);
  const deadline = Date.now() + waitMs;
  for (;;) {
    try { unlinkOwned(file, identity); return; }
    catch (error) {
      if (error.code === "ENOENT") {
        let current;
        try { current = fs.lstatSync(file, { bigint: true }); }
        catch (inspection) { if (inspection.code === "ENOENT") return;throw inspection; }
        if (!sameFile(current, identity)) throw new Error(`Private reservation file ownership changed at ${file}; preserve it for inspection`);
      }
      if (!transientFileError(error) || Date.now() >= deadline) throw error;
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
}

const storeDenied = (root, error) => new Error(`Reservation store not writable at ${root} (${error.code}); this process cannot take the machine-wide Vitest reservation, so it cannot run Vitest here`);
const transientFileError = error => ["EEXIST", "ENOENT", "EPERM", "EACCES", "EBUSY"].includes(error.code);
const admissionExpiry = () => Object.assign(new Error("Reservation files busy; admission wait expired before publication"), { reservationFilesBusy: true, admissionDeadlineExpired: true });
function admissionFailure(root, error, deadline = Date.now() + guardWaitMs) {
  if (error.reservationRetryUnsafe || !transientFileError(error)) return error;
  const probe = path.join(root, `write-probe-${randomUUID()}.tmp`);
  let fd, identity;
  try {
    fd = fs.openSync(probe, "wx");
    identity = fs.fstatSync(fd, { bigint: true });
    fs.writeFileSync(fd, "reservation store write probe");
    fs.fsyncSync(fd);
  } catch (failure) {
    return storeDenied(root, failure);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
      if (!identity) throw new Error(`Private reservation probe identity unavailable at ${probe}`);
      try { removeGuard(probe, identity, Math.max(0, deadline - Date.now())); }
      catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
    }
  }
  return Object.assign(new Error(`Reservation files busy at ${root} (${error.code}); writable store confirmed, but acquisition did not complete`), { reservationFilesBusy: true });
}

const names = (command, within) => !within || command.toLowerCase().includes(within.toLowerCase());

const ticksBeforeFileTime = 504911232000000000n;
const createdAt = ({ start }) => /^\d{18}$/.test(start) ? Number((BigInt(start) - ticksBeforeFileTime) / 10000n) : NaN;

// workaround(windows): a child keeps a dead parent's pid, which a newer process can reuse, so a parent edge needs creation-time order (seen with Windows 11 10.0.26300)
export function foreignVitestProcesses(rows, ownPid = process.pid, { within, accounted = new Map(), identify = processIdentity } = {}) {
  const byPid = new Map(rows.map(row => [row.pid, row]));
  const lookup = memoized(identify);
  const parentOf = row => {
    const parent = byPid.get(row.parent);
    if (!parent || parent.pid === row.pid || !Number.isFinite(row.created) || !Number.isFinite(parent.created) || parent.created > row.created) return undefined;
    return parent;
  };
  const isRunning = original => {
    const row = byPid.get(original.pid);
    if (!row || createdAt(original) === row.created) return !!row;
    try { return same(original, lookup(row.pid)); } catch { return false; }
  };
  const checked = new Map();
  const runs = original => {
    if (!checked.has(original)) checked.set(original, isRunning(original));
    return checked.get(original);
  };
  const counts = original => runs(original) && !(original.insteadOf && runs(original.insteadOf));
  const reaches = pid => {
    const seen = new Set();
    for (let current = byPid.get(pid); current && !seen.has(current.pid); current = parentOf(current)) {
      if ([accounted.get(current.pid) ?? []].flat().some(counts)) return true;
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

export function vitestProcesses({ within, accounted } = {}) {
  if (process.platform === "win32") {
    const script = "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n='Created';e={if($_.CreationDate){[math]::Floor($_.CreationDate.ToFileTimeUtc()/10000)}else{$null}}}) | ConvertTo-Json -Compress";
    const raw = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return windowsVitestProcesses(raw, process.pid, { within, accounted });
  }
  if (process.platform !== "linux") throw new Error("Test suites require Windows or Linux");
  const rows = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const parent = Number(fields[1]), created = Number(fields[19]);
      const argv = fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0");
      const executable = path.basename(argv[0] || "");
      const node = /^(?:node(?:js)?(?:\s|$)|vitest)/i.test(executable) && !!processIdentity(Number(name));
      rows.push({ pid: Number(name), parent: Number.isSafeInteger(parent) ? parent : null, created: Number.isFinite(created) ? created : NaN, command: argv.join(" "), node });
    } catch (error) { if (!["ENOENT", "ESRCH"].includes(error.code)) throw error; }
  }
  return foreignVitestProcesses(rows, process.pid, { within, accounted });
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

export function reservationState(record, identify = processIdentity, { uptime = os.uptime } = {}) {
  if (!record?.owner?.pid || !record.owner.start) return "unknown";
  if (!validIdentity(record.owner) || record.version !== undefined && ![1, 2].includes(record.version)) return "unknown";
  let owner;
  try { owner = identify(record.owner.pid, record.owner); }
  catch (error) { if (record.version === 2) return "unknown"; throw error; }
  if (same(record.owner, owner)) return "running";
  if (owner !== null && !validIdentity(owner)) return "unknown";
  for (const original of [record.child, record.root].filter(value => value !== undefined && value !== null)) {
    if (!validIdentity(original)) return "unknown";
    let current;
    try { current = identify(original.pid, original); }
    catch { return "unknown"; }
    if (current !== null && !validIdentity(current)) return "unknown";
    if (same(original, current)) return "running";
  }
  if (record.version === 2) {
    const preBoot = () => Number.isFinite(record.heldUptime) && uptime() < record.heldUptime;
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
        const current = identify(original.pid, original);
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
        try { fs.lstatSync(proofFile); }
        catch (error) {
          if (error.code === "ENOENT") return "interrupted";
          throw error;
        }
        const helper = expected.helper ?? (expected.platform === "linux" ? expected.launcher : null);
        const proof = readTreeProof({ ...expected, proofFile, helper }, { identify, close });
        return proof.root === null && proof.status === "not-run" ? "interrupted" : "unknown";
      }
      try { readTreeProof(expected, { identify, close: expected.launcherClose }); }
      catch (error) {
        if (error.code !== "ENOENT") throw error;
        if (typeof record.run !== "string" || !path.isAbsolute(record.run)) return "unknown";
        if (expected.exitConfirmed === true) readRecordedTreeProof(expected, { identify });
        else readWindowsJobRecovery(expected);
      }
      return "interrupted";
    } catch { return "unknown"; }
  }
  if (["reserved", "exited"].includes(record.phase)) return "interrupted";
  if (record.phase !== "running" || !record.child?.start) return "unknown";
  return "interrupted";
}

function guarded(root, action, waitMs = guardWaitMs, identify = processIdentity, admitting = false, recover = true, callerDeadline) {
  const denied = (error) => ["EPERM", "EACCES"].includes(error.code)
    ? storeDenied(root, error)
    : null;
  try { fs.mkdirSync(root, { recursive: true }); }
  catch (error) { throw denied(error) || error; }
  const guard = path.join(root, "guard.json");
  const deadline = Date.now() + waitMs;
  const cleanupDeadline = callerDeadline ?? deadline;
  let identity, cause;
  sweepCreating(root, identify);
  for (;;) {
    try { identity = publishOwned(root, guard, cleanupDeadline); break; }
    catch (error) {
      if (error.code === "EEXIST" && recover) {
        try { if (recoverAbandonedGuard(root, guard, identify, admitting, cleanupDeadline) && Date.now() < cleanupDeadline) continue; }
        catch (recoveryError) { error = recoveryError; }
      }
      if (error.reservationRetryUnsafe) throw error;
      if (error.reservationFilesBusy) {
        if (admitting || Date.now() >= deadline) throw error;
        Atomics.wait(sleeper, 0, 0, 10);continue;
      }
      if (error.code !== "EEXIST" && transientFileError(error)) {
        const failure = admissionFailure(root, error, cleanupDeadline);
        if (admitting || !failure.reservationFilesBusy || Date.now() >= deadline) throw failure;
      }
      if (transientFileError(error) && Date.now() < deadline) {
        Atomics.wait(sleeper, 0, 0, error.code === "EEXIST" ? Math.min(guardRetryMs, deadline - Date.now()) : 10);
        continue;
      }
      const refusal = denied(error);
      if (refusal) throw refusal;
      throw Object.assign(new Error(`Reservation transaction unavailable at ${guard}: ${error.message}`), { guardHeld: error.code === "EEXIST" });
    }
  }
  try {
    return action(path.join(root, "reservation.json"));
  } catch (error) { cause = error; throw error; }
  finally {
    try { removeGuard(guard, identity, Math.max(0, cleanupDeadline - Date.now())); }
    catch (error) {
      if (!cause) throw error;
      delete cause.reservationFilesBusy;
      delete cause.reservationRecordUnreadable;
      delete cause.waitable;
      cause.guardCleanupError = error.message;
      console.error(`Reservation guard cleanup failed after ${cause.message}: ${error.message}`);
    }
  }
}

const creatingName = /^creating-(\d+)-(.+)-[0-9a-f]{8}\.tmp$/;
let ownIdentityValue;
const ownIdentity = () => ownIdentityValue ??= processIdentity(process.pid);
function publishOwned(root, file, deadline = Date.now() + guardWaitMs) {
  const owner = ownIdentity();
  const temp = path.join(root, `creating-${owner.pid}-${owner.start}-${randomUUID().slice(0, 8)}.tmp`);
  let fd, identity;
  try {
    fd = fs.openSync(temp, "wx");
    identity = fs.fstatSync(fd, { bigint: true });
    fs.writeFileSync(fd, JSON.stringify({ owner }));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.linkSync(temp, file);
    return identity;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    removeCreating(temp, Math.min(1000, Math.max(0, deadline - Date.now())));
  }
}

const leftCreating = new Set();
let exitRetry = false;
function removeCreating(temp, retryMs = 1000) {
  const deadline = Date.now() + retryMs;
  for (;;) {
    try { fs.unlinkSync(temp); leftCreating.delete(temp); return; }
    catch (error) {
      if (error.code === "ENOENT") { leftCreating.delete(temp); return; }
      if (!["EPERM", "EBUSY", "EACCES"].includes(error.code) || Date.now() >= deadline) {
        if (!exitRetry) {
          exitRetry = true;
          process.once("exit", () => { for (const file of [...leftCreating]) removeCreating(file, 0); });
        }
        leftCreating.add(temp);
        return;
      }
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
}

function sweepCreating(root, identify) {
  for (const file of [...leftCreating]) removeCreating(file, 0);
  let names;
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    const match = creatingName.exec(name);
    if (!match) continue;
    const owner = { pid: Number(match[1]), start: match[2] };
    try {
      if (same(owner, identify(owner.pid, owner))) continue;
      fs.unlinkSync(path.join(root, name));
    } catch {}
  }
}

const claimDepth = 4;

function judge(root, file, identify, admitting, deadline) {
  let fd, identity, text;
  try {
    fd = fs.openSync(file, "r");
    identity = fs.fstatSync(fd, { bigint: true });
    text = fs.readFileSync(fd, "utf8");
  } catch (error) {
    if (admitting && process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw admissionFailure(root, error, deadline);
    return error.code === "ENOENT" ? null : { identity, abandoned: false };
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  let owner;
  try { owner = JSON.parse(text)?.owner; } catch { return { identity, abandoned: false }; }
  if (!owner?.pid || !owner.start) return { identity, abandoned: false };
  try { return { identity, abandoned: !same(owner, identify(owner.pid, owner)) }; }
  catch { return { identity, abandoned: false }; }
}

function setAside(root, file, identity, prefix, admitting, deadline) {
  try {
    if (!sameFile(fs.lstatSync(file, { bigint: true }), identity)) return false;
    const stamp = new Date().toISOString().replace(/[^0-9]/g, "");
    fs.renameSync(file, path.join(root, `${prefix}-${stamp}-${randomUUID().slice(0, 8)}.json`));
    return true;
  } catch (error) {
    if (admitting && process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw admissionFailure(root, error, deadline);
    return error.code === "ENOENT";
  }
}

function withClaim(root, file, identify, admitting, action, deadline, depth = 0) {
  let identity;
  for (let attempt = 0; identity === undefined; attempt++) {
    try { identity = publishOwned(root, file, deadline); }
    catch (error) {
      if (admitting && process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw admissionFailure(root, error, deadline);
      if (error.code !== "EEXIST" || attempt > 0 || depth >= claimDepth) return false;
      const held = judge(root, file, identify, admitting, deadline);
      if (held && !held.abandoned) return false;
      if (held) {
        const takeover = path.join(root, `${path.basename(file, ".json")}-${held.identity.ino}-${held.identity.birthtimeNs}.json`);
        if (!withClaim(root, takeover, identify, admitting, () => setAside(root, file, held.identity, "recovered-claim", admitting, deadline), deadline, depth + 1)) return false;
      }
    }
  }
  try { return action(); }
  finally {
    try { removeGuard(file, identity, Math.max(0, deadline - Date.now())); }
    catch (error) { throw Object.assign(error, { reservationRetryUnsafe: true }); }
  }
}

function recoverAbandonedGuard(root, guard, identify, admitting = false, deadline = Date.now() + guardWaitMs) {
  return withClaim(root, path.join(root, "guard-recovery.json"), identify.ofClaimant ?? identify, admitting, () => {
    const held = judge(root, guard, identify, admitting, deadline);
    if (!held) return true;
    return held.abandoned && setAside(root, guard, held.identity, "recovered-guard", admitting, deadline);
  }, deadline);
}

const guardWaitMs = 5000;
const guardRetryMs = 100;
const guardDoubtShare = 0.3;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
export function withProbeCleanupGuard(action, { root = machineRoot } = {}) {
  const began = Date.now();
  const inspect = allowMissing => {
    const directories = new Map();
    for (let current = path.resolve(root); ; current = path.dirname(current)) {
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
  const result = guarded(root, () => {
    const after = inspect(false);
    for (const [directory, original] of before) {
      const current = after.get(directory);
      if (!current || current.ino !== original.ino || current.dev !== original.dev || current.birthtimeNs !== original.birthtimeNs)
        throw new Error(`Cleanup reservation store changed at ${directory}; preserve reviewer scratch`);
    }
    const waiting = fs.readdirSync(root).filter(name => waitingName.test(name)).sort().map(name => path.join(root, name));
    const value = action([...slotFiles(root), ...waiting]);
    if (value && typeof value.then === "function") {
      Promise.resolve(value).catch(() => {});
      throw new Error("Probe cleanup callback must complete synchronously under its guard");
    }
    return value;
  }, guardWaitMs, processIdentity, false, false);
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

const currentIdentity = pid => pid === process.pid ? ownIdentity() : processIdentity(pid);
const memoized = identify => {
  const seen = new Map();
  const ask = identify === processIdentity ? currentIdentity : identify;
  const lookup = (pid, recorded) => {
    if (seen.has(pid)) return seen.get(pid);
    const recalled = recorded && ask.recall?.(recorded);
    if (recalled !== undefined) return recalled;
    const identity = ask(pid, recorded);
    seen.set(pid, identity);
    return identity;
  };
  lookup.isFresh = pid => seen.has(pid);
  return lookup;
};

const renewalMs = 60_000;
const rememberedMs = 70_000;
const isWithin = (ms, at) => performance.now() - at < ms;
const nameOf = ({ pid, start }) => JSON.stringify([pid, start]);
export function rememberingIdentity({ identify = currentIdentity, findRunning = windowsRunningIdentities, exists = processExists } = {}) {
  const running = new Map(), asked = new Map();
  const recall = recorded => {
    if (asked.get(nameOf(recorded))?.ended) return null;
    const known = running.get(recorded.pid);
    return known && isWithin(rememberedMs, known.at) && same(known.identity, recorded) && exists(recorded.pid) ? recorded : undefined;
  };
  const ask = (pid, recorded) => {
    const at = performance.now();
    const note = answer => { if (recorded) asked.set(nameOf(recorded), { at, ...answer }); };
    let identity;
    try { identity = identify(pid); }
    catch (error) { if (error.startUnreadable) note({ error });throw error; }
    if (validIdentity(identity)) running.set(pid, { identity, at });
    else running.delete(pid);
    note({ ended: identity === null || validIdentity(identity) && !same(identity, recorded) });
    return identity;
  };
  const lookup = (pid, recorded) => {
    if (pid === process.pid) return identify(pid);
    const recalled = recorded && recall(recorded);
    if (recalled !== undefined) return recalled;
    const last = recorded && asked.get(nameOf(recorded));
    if (last?.error && isWithin(rememberedMs, last.at) && exists(pid)) throw last.error;
    return ask(pid, recorded);
  };
  lookup.recall = recall;
  lookup.ask = ask;
  lookup.presume = (pid, recorded) => {
    if (pid === process.pid || !validIdentity(recorded) || !isProcessId(pid)) return identify(pid);
    return asked.get(nameOf(recorded))?.ended || !exists(pid) ? null : recorded;
  };
  lookup.confirm = recorded => {
    const present = recorded.filter(identity => recall(identity) !== null && exists(identity.pid));
    if (present.every(identity => isWithin(renewalMs, asked.get(nameOf(identity))?.at))) return;
    const at = performance.now();
    let found;
    try { found = findRunning(present); } catch { return; }
    for (const identity of present) { running.delete(identity.pid);asked.set(nameOf(identity), { at }); }
    for (const identity of found) running.set(identity.pid, { identity, at });
  };
  return lookup;
}
const queueIdentity = process.platform === "win32" ? rememberingIdentity() : processIdentity;

const askingOncePerHold = (identify, waitMs) => {
  if (!identify.presume) return identify;
  let owner, since, asked;
  const lookup = (pid, recorded) => {
    if (!same(owner, recorded)) { owner = recorded;since = performance.now();asked = false; }
    if (asked || isWithin(guardDoubtShare * waitMs, since)) return identify.presume(pid, recorded);
    asked = true;
    return identify.ask(pid, recorded);
  };
  lookup.ofClaimant = identify.presume;
  return lookup;
};

const recordedOwners = (root, slots) => {
  let waiting = [];
  try { waiting = fs.readdirSync(root).filter(name => waitingName.test(name)).map(name => path.join(root, name)); } catch {}
  return [...slotFiles(root, slots), ...waiting].flatMap(file => { try { return [read(file).owner]; } catch { return []; } })
    .filter(owner => validIdentity(owner) && owner.pid !== process.pid);
};

const accountedIdentities = (records, lookup) => {
  const identities = new Map(), remembered = [];
  const live = value => { try { return validIdentity(value) && same(value, lookup(value.pid, value)); } catch { return false; } };
  const engineProcesses = record => {
    const supervision = boundSupervision(record);
    return [supervision?.launcher, supervision?.helper, record.child, record.root].filter(validIdentity);
  };
  for (const record of records) {
    if (live(record.owner)) {
      identities.set(record.owner.pid, record.owner);
      if (!lookup.isFresh(record.owner.pid)) remembered.push(record);
    } else for (const value of engineProcesses(record)) if (live(value)) identities.set(value.pid, value);
  }
  for (const record of remembered) {
    let values = [];
    try { values = engineProcesses(record); } catch {}
    for (const value of values) identities.set(value.pid, [identities.get(value.pid) ?? [], { ...value, insteadOf: record.owner }].flat());
  }
  return identities;
};

const sequenced = row => Number.isSafeInteger(row.sequence);
const byArrival = (a, b) => (sequenced(a) && sequenced(b) ? a.sequence - b.sequence : 0)
  || Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt) || (a.token < b.token ? -1 : a.token > b.token ? 1 : 0);

const archivable = record => typeof record.token === "string" && /^[A-Za-z0-9-]+$/.test(record.token);

function archiveReservation(root, record, options) {
  if (!archivable(record)) throw new Error("Invalid recovery token; preserve the reservation");
  const file = path.join(root, `recovered-${record.token}.json`);
  let prior, exists = true;
  try { prior = read(file); }
  catch (error) { if (error.code !== "ENOENT") throw options?.admissionRoot ? admissionFailure(root, error, options.deadline) : error; exists = false; }
  if (exists) {
    const { recoveredAt, ...saved } = prior;
    if (JSON.stringify(saved) !== JSON.stringify(record)) throw new Error(`Recovery archive differs at ${file}; preserve both records`);
  } else atomic(file, { ...record, recoveredAt: new Date().toISOString() }, options);
}

function namedProcesses(record, identify) {
  const named = [record.owner, record.child, record.root, record.supervision?.launcher, record.supervision?.helper, record.supervision?.root]
    .filter(value => value !== undefined && value !== null);
  let found = "gone";
  for (const original of named) {
    if (!validIdentity(original)) return "unreadable";
    let current;
    try { current = identify(original.pid, original); } catch { return "unreadable"; }
    if (current !== null && !validIdentity(current)) return "unreadable";
    if (same(original, current)) found = "running";
  }
  return found;
}

function slotState(record, identify, uptime) {
  if (!validIdentity(record?.owner) || !archivable(record)) return { state: "unreadable", reason: "the record names no owner or no token" };
  let state;
  try { state = reservationState(record, identify, { uptime }); } catch { state = "unknown"; }
  if (state === "interrupted") return { state };
  if (state === "running") {
    try {
      if (!same(record.owner, identify(record.owner.pid, record.owner))) boundSupervision(record);
      return { state };
    } catch { return { state: "held", reason: "a process it names still runs, and its supervision does not bind to it" }; }
  }
  const named = namedProcesses(record, identify);
  if (named === "gone") return { state: "interrupted" };
  return { state: "held", reason: named === "running" ? "a process it names still runs" : "a process it names cannot be read" };
}

function scanReservations(root, slots, lookup, uptime) {
  const found = { running: [], interrupted: [], held: [], unreadable: [] };
  for (let index = 1; index <= slots; index++) {
    const file = slotFile(root, index);
    if (!fs.existsSync(file)) continue;
    let record;
    try { record = read(file); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      found.unreadable.push({ index, file, reason: "the record does not parse" });
      continue;
    }
    const { state, reason } = slotState(record, lookup, uptime);
    found[state].push(state === "unreadable" ? { index, file, reason } : { index, file, record, reason });
  }
  const { running: holders, interrupted, held, unreadable } = found;
  return { holders, interrupted, held, unreadable };
}

const bySlot = found => found.sort((a, b) => a.index - b.index);

const censusForHolders = (holders, lookup, census) =>
  census({ accounted: accountedIdentities(holders.map(({ record }) => record), lookup) });

function recoverInterrupted(root, interrupted, publication) {
  for (const { file, record } of interrupted) {
    archiveReservation(root, record, publication);
    try { fs.unlinkSync(file); }
    catch (error) { throw publication ? admissionFailure(root, error, publication.deadline) : error; }
  }
}

function reconcileAdmission(root, options) {
  let marker;
  try { marker = readAdmissionRecord(lastAdmittedFile(root)); }
  catch (error) { if (error.code === "ENOENT") return null;throw error; }
  if (!marker?.pending) {
    if (!pools.includes(marker?.pool)) throw new Error("Ambiguous admission marker; preserve reservation evidence");
    return marker;
  }
  if (!Number.isSafeInteger(marker.slot) || marker.slot < 1 || marker.slot > admissionSlots || !marker.token || !pools.includes(marker.pool)
    || (marker.previous !== null && (!marker.previous || marker.previous.pending || !pools.includes(marker.previous.pool)))) throw new Error("Ambiguous pending admission marker; preserve reservation evidence");
  let record;
  try { record = readAdmissionRecord(slotFile(root, marker.slot)); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (record && record.token !== marker.token) throw new Error("Pending admission slot ownership changed; preserve reservation evidence");
  const committed = record ? { pool: marker.pool, token: marker.token, at: marker.at } : marker.previous;
  if (committed === null) fs.unlinkSync(lastAdmittedFile(root));
  else atomic(lastAdmittedFile(root), committed, options);
  return committed;
}

function waitingQueue(root, identify, holders = []) {
  const rows = [];
  for (const name of fs.readdirSync(root)) {
    if (!waitingName.test(name)) continue;
    const file = path.join(root, name);
    let row;
    try { row = read(file); } catch (error) { if (error.code !== "ENOENT" && transientFileError(error)) throw error;continue; }
    if (typeof row?.token !== "string" || name !== `waiting-${row.token}.json` || !row.owner?.pid || !row.owner.start || !pools.includes(row.pool) || !Number.isFinite(Date.parse(row.arrivedAt))) continue;
    if (holders.some(holder => same(holder.owner, row.owner) && holder.run === row.run)) { try { fs.unlinkSync(file); } catch {} continue; }
    let alive;
    try { alive = same(row.owner, identify(row.owner.pid, row.owner)); } catch { continue; }
    if (alive) { rows.push(row); continue; }
    try { fs.renameSync(file, path.join(root, `recovered-waiting-${row.token}.json`)); } catch {}
  }
  return rows.sort(byArrival);
}

export function acquire(run, { root = machineRoot, pool = "writer", identify = queueIdentity, uptime = os.uptime, census = vitestProcesses, memory = freeMemoryMb,
  floorMb = admissionFloorMb, slots = admissionSlots, waiting = null, guardWaitMs: waitMs = guardWaitMs, admitWaitMs = waitMs, admissionDeadline, supervised = false, exclusive = false } = {}) {
  if (!pools.includes(pool)) throw new Error(`Unknown test pool ${JSON.stringify(pool)}; the pools are writer and reviewer`);
  const measure = () => {
    const freeMb = memory();
    if (!Number.isFinite(freeMb)) throw new Error(`Free memory reading unavailable: ${String(freeMb)}`);
    return freeMb;
  };
  const carried = waiting?.reading && !waiting.turn && isWithin(renewalMs, waiting.reading.at) ? waiting.reading : null;
  const reading = carried ?? { at: performance.now(), freeMb: measure() };
  const { freeMb } = reading;
  if (waiting) waiting.reading = reading;
  identify.confirm?.(recordedOwners(root, slots));
  const publication = { admissionRoot: root, deadline: admissionDeadline ?? Date.now() + admitWaitMs };
  const checkDeadline = () => {
    if (Number.isFinite(admissionDeadline) && Date.now() >= admissionDeadline) throw admissionExpiry();
  };
  let published = false, admissionFile;
  return guarded(root, () => {
    try {
    if (waiting) waiting.turn = false;
    const last = reconcileAdmission(root, publication);
    const observedAt = Date.now();
    const lookup = memoized(identify);
    const { holders, interrupted, held, unreadable } = scanReservations(root, slots, lookup, uptime);
    let foreign;
    const countForeign = () => (foreign ??= censusForHolders(holders, lookup, census)).length;
    if (interrupted.length) {
      if (countForeign()) throw new Error(`Vitest processes still present: ${foreign.join(", ")}`);
      recoverInterrupted(root, interrupted, publication);
    }
    const claims = bySlot([...holders, ...held]), occupied = bySlot([...claims, ...unreadable]);
    const summaries = claims.map(holder => holderSummary(holder.record, holder.index, observedAt));
    const requiredMb = floorMb + admissionReserveMb * occupied.length;
    const owner = lookup(process.pid);
    if (!owner) throw new Error("Coordinator identity unavailable");
    const others = waitingQueue(root, lookup, holders.map(holder => holder.record)).filter(row => !waiting || row.token !== waiting.token);
    if (waiting && !waiting.published) waiting.sequence = Math.max(0, ...others.filter(sequenced).map(row => row.sequence)) + 1;
    const mine = waiting ? { token: waiting.token, owner, pool, run, arrivedAt: waiting.arrivedAt, sequence: waiting.sequence, ...(exclusive ? { exclusive } : {}) } : null;
    const candidates = [...others, ...(mine ? [mine] : [])].sort(byArrival);
    const position = mine ? candidates.findIndex(row => row.token === mine.token) + 1 : candidates.length + 1;
    const poolHolders = name => summaries.filter(holder => holder.pool === name).length;
    const publishRow = () => {
      const file = waitingFile(root, mine.token);
      if (Number.isFinite(waiting.deadline) && Date.now() >= waiting.deadline) {
        if (waiting.published) {
          try { fs.unlinkSync(file); waiting.published = false; }
          catch (error) { if (error.code !== "ENOENT") console.error(`Waiting row not removed at the deadline: ${error.message}`); else waiting.published = false; }
        }
      } else {
        let current = null;
        try { current = read(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
        if (JSON.stringify(current) !== JSON.stringify(mine)) atomic(file, mine, publication);
        waiting.published = true;
      }
    };
    const blocked = (waitable, message) => {
      if (mine) publishRow();
      return Object.assign(new Error(message), { waitable, holders: summaries, holder: summaries[0], freeMb, requiredMb, position, queued: candidates.length });
    };
    const sameRun = claims.find(holder => holder.record.run === run);
    if (sameRun) throw blocked("reservation", `Existing suite running for ${run}; inspect ${sameRun.file}`);
    const alone = claims.find(holder => holder.record.exclusive);
    if (alone) throw blocked("reservation", `A measurement holds the machine alone: ${alone.record.run}; inspect ${alone.file}`);
    if (exclusive && occupied.length) throw blocked("reservation", `A measurement runs alone, and other runs hold the machine; inspect ${occupied.map(holder => holder.file).join(", ")}`);
    if (occupied.length >= slots) throw blocked("reservation", `Existing suite running in every slot (${occupied.length} of ${slots}); inspect ${occupied.map(holder => holder.file).join(", ")}`);
    if (poolHolders(pool) >= poolSlotLimit) throw blocked("pool slots", `The ${pool} pool holds its ${poolSlotLimit} slots`);
    const admissible = candidates.filter(row => !(row.exclusive && occupied.length) && poolHolders(row.pool) < poolSlotLimit && !claims.some(holder => holder.record.run === row.run));
    const preferred = admissible.filter(row => row.pool !== last?.pool);
    const next = (preferred.length ? preferred : admissible)[0];
    if (next && (!mine || next.token !== mine.token)) throw blocked("queue", `Queued behind the ${next.pool} run ${next.run}`);
    if (carried) publishRow();
    if (waiting) waiting.turn = true;
    if (carried) return null;
    if (freeMb < requiredMb) throw blocked("memory", `Free memory ${freeMb} MB is below the ${requiredMb} MB required for admission`);
    if (countForeign()) throw blocked("vitest processes", `Vitest processes already running: ${foreign.join(", ")}`);
    const index = Array.from({ length: slots }, (_, at) => at + 1).find(at => !occupied.some(holder => holder.index === at));
    const file = slotFile(root, index);
    admissionFile = file;
    const record = { ...(supervised ? { version: 2 } : {}), token: randomUUID(), owner, run, pool, slot: index,
      heldSince: new Date().toISOString(), heldUptime: uptime(), phase: "reserved", ...(exclusive ? { exclusive } : {}) };
    const marker = { pool, token: record.token, at: record.heldSince };
    checkDeadline();
    if (index <= legacyAdmissionSlots) {
      atomic(lastAdmittedFile(root), { ...marker, slot: index, pending: true, previous: last }, publication);
      checkDeadline();
    }
    const writtenIdentity = atomic(file, record, { ...publication, admissionDeadline });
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
    if (waiting?.published) {
      try { fs.unlinkSync(waitingFile(root, mine.token)); }
      catch (error) { if (error.code !== "ENOENT") console.error(`Waiting row not removed after admission: ${error.message}`); }
    }
    const verifyOwned = (deadline) => {
      if (pendingIdentity) {
        try { fileIdentity = publishedIdentity(file, pendingIdentity, record.token, deadline); }
        catch (error) {
          if (!stillOwned(file, fileIdentity) || read(file)?.token !== record.token || !stillOwned(file, fileIdentity)) throw error;
        }
        pendingIdentity = undefined;
      }
      if (!stillOwned(file, fileIdentity) || read(file).token !== record.token || !stillOwned(file, fileIdentity)) throw new Error("Reservation ownership changed");
    };
    const update = (values) => {
      const deadline = Date.now() + waitMs;
      for (;;) {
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
          if (written || error.reservationRetryUnsafe || (!transientFileError(error) && !error.reservationFilesBusy) || Date.now() >= deadline) throw error;
          Atomics.wait(sleeper, 0, 0, 10);
        }
      }
    };
    return { record, slot: index, file, freeMb, update, release() {
      guarded(root, () => {
        const deadline = Date.now() + waitMs;
        for (;;) {
          try {
            verifyOwned(deadline);
            reconcileAdmission(root, { admissionRoot: root, deadline });
            if (!["reserved", "exited"].includes(record.phase)) throw new Error("Child exit unconfirmed; preserve reservation");
            fs.unlinkSync(file);
            break;
          } catch (error) {
            if (error.reservationRetryUnsafe || (!transientFileError(error) && !error.reservationFilesBusy) || error.code === "ENOENT" || Date.now() >= deadline) throw error;
            Atomics.wait(sleeper, 0, 0, 10);
          }
        }
      }, waitMs, askingOncePerHold(identify, waitMs));
    } };
    } catch (error) {
      if (error.atomicPublication && error.atomicPublication.file === admissionFile) published = true;
      if (waiting && error.atomicPublication?.file === waitingFile(root, waiting.token)) waiting.published = true;
      throw published ? error : admissionFailure(root, error, publication.deadline);
    }
  }, admitWaitMs, identify, true, true, admissionDeadline);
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
  return guarded(root, () => {
    reconcileAdmission(root);
    const lookup = memoized(identify);
    const { holders, interrupted, held, unreadable } = scanReservations(root, slots, lookup, uptime);
    if (!interrupted.length && holders.length) throw new Error(`Recovery refused: suite running at ${holders[0].file}; preserve the record and its attempt evidence`);
    const foreign = censusForHolders(holders, lookup, census);
    if (foreign.length) throw new Error(`Recovery refused: Vitest processes still present: ${foreign.join(", ")}`);
    recoverInterrupted(root, interrupted);
    return { reservations: interrupted.map(({ file, record }) => ({ file, token: record.token, run: record.run })),
      left: bySlot([...held, ...unreadable]).map(({ file, reason }) => ({ file, reason })) };
  }, guardWaitMs, identify);
}

const pause = (ms, deadline) => new Promise(resolve => setTimeout(resolve, Math.max(0, Math.min(ms, deadline - Date.now()))));

function withdraw(root, token, identify, deadline) {
  const cleanupDeadline = Math.min(deadline, Date.now() + guardWaitMs);
  try {
    guarded(root, () => {
      try { fs.unlinkSync(waitingFile(root, token)); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }, Math.max(0, cleanupDeadline - Date.now()), identify, false, false, cleanupDeadline);
  } catch (error) { console.error(`Waiting row not withdrawn: ${error.message}`); }
}

const describeHolders = holders => holders?.length
  ? holders.map(holder => `${holder.run} (${holder.pool}, slot ${holder.slot}, ${holder.phase}${holder.file ? `, ${path.basename(holder.file)}` : ""})`).join("; ")
  : "none";

const suiteRoute = "the Test Suite workflow on the pushed head is the route for the files that did not run";

function expired(error, waitedMs, route) {
  const message = `${error.message}; waited ${Math.round(waitedMs / 1000)} s`
    + (error.waitable ? `: queue position ${error.position} of ${error.queued}; holders: ${describeHolders(error.holders)}; free memory ${error.freeMb} MB (${error.requiredMb} MB required for admission)` : "")
    + `; ${route}`;
  return Object.assign(new Error(message), error, { message });
}

export async function acquireWaiting(run, { waitMs = 0, pollMs = 2000, onWait = () => {}, route = suiteRoute, ...options } = {}) {
  const began = Date.now(), deadline = began + waitMs;
  const transactionMs = options.guardWaitMs ?? guardWaitMs;
  const waiting = waitMs > 0 ? { token: randomUUID(), arrivedAt: new Date(began).toISOString(), deadline } : null;
  let previousError;
  for (;;) {
    if (previousError && Date.now() >= deadline) {
      if (waiting?.published) withdraw(options.root ?? machineRoot, waiting.token, options.identify ?? queueIdentity, deadline);
      throw expired(previousError, Date.now() - began, route);
    }
    const admitWaitMs = waitMs > 0 ? Math.min(transactionMs, Math.max(0, deadline - Date.now())) : transactionMs;
    try {
      const reservation = acquire(run, { ...options, admitWaitMs, waiting, ...(waitMs > 0 ? { admissionDeadline: deadline } : {}) });
      if (reservation) return reservation;
    } catch (error) {
      if (error.admissionDeadlineExpired && previousError && !error.guardCleanupError && !error.reservationRetryUnsafe) error = previousError;
      const reason = error.reservationRecordUnreadable ? "reservation record" : error.reservationFilesBusy ? "reservation files" : error.guardHeld ? "guard" : error.waitable ?? null;
      if (!reason || Date.now() >= deadline) {
        if (waiting?.published) withdraw(options.root ?? machineRoot, waiting.token, options.identify ?? queueIdentity, deadline);
        throw reason ? expired(error, Date.now() - began, route) : error;
      }
      onWait({ waiting: reason, detail: error.message, ...(error.holder ? { holder: error.holder } : {}),
        ...(error.waitable ? { holders: error.holders, position: error.position, queued: error.queued, freeMb: error.freeMb, requiredMb: error.requiredMb } : {}) });
      previousError = error;
      await pause(pollMs, deadline);
    }
  }
}

export async function waitForUnit(reservation, { deadline = Date.now(), pollMs = 2000, census = vitestProcesses, memory = freeMemoryMb,
  floorMb = admissionFloorMb, root = machineRoot, slots = admissionSlots, identify = queueIdentity, uptime = os.uptime, onWait = () => {} } = {}) {
  for (;;) {
    const freeMb = memory();
    if (!Number.isFinite(freeMb)) throw new Error(`Free memory reading unavailable: ${String(freeMb)}`);
    let foreign = [];
    if (freeMb >= floorMb) try {
      identify.confirm?.(recordedOwners(root, slots));
      foreign = guarded(root, () => {
        const lookup = memoized(identify);
        const records = [reservation.record];
        for (const file of slotFiles(root, slots)) {
          if (file === reservation.file) continue;
          try { const record = read(file); if (slotState(record, lookup, uptime).state === "running") records.push(record); } catch {}
        }
        return census({ accounted: accountedIdentities(records, lookup) });
      }, Math.min(guardWaitMs, Math.max(0, deadline - Date.now())), identify, false, true);
    } catch (error) {
      if ((!error.guardHeld && !error.reservationFilesBusy) || Date.now() >= deadline) throw error;
      onWait({ waiting: error.guardHeld ? "guard" : "reservation files", detail: error.message });
      await pause(pollMs, deadline);
      continue;
    }
    if (freeMb >= floorMb && !foreign.length) return { freeMb };
    const message = freeMb < floorMb ? `Free memory ${freeMb} MB is below the ${floorMb} MB floor` : `Vitest processes still present: ${foreign.join(", ")}`;
    if (Date.now() >= deadline) throw new Error(message);
    onWait({ waiting: freeMb < floorMb ? "memory" : "vitest processes", freeMb, floorMb, ...(foreign.length ? { pids: foreign } : {}) });
    await pause(pollMs, deadline);
  }
}
