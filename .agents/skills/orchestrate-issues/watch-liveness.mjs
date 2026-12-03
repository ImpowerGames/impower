import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { alive, currentIdentity, writeExclusive } from "../../../scripts/review-job-store.mjs";
import { processIdentity } from "../../../scripts/reviewer-slots.mjs";

const S_IFSOCK = 0o140000;
export const HEARTBEAT_FILE = "watch-heartbeat.json";
export const LOCK_FILE = "watch.lock";
export const TAKEOVER_FILE = "watch.lock.takeover";
export const HEARTBEAT_GRACE_MINUTES = 10;
export const WATCH_START = "node .agents/skills/orchestrate-issues/issue-run.mjs watch --record <run.json> --coordinator <session> --work-dir <the record's folder> --observations <file> --preflight <file,file>, started as a background task whose exit wakes this session (never detached, hidden or redirected to nothing)";

function running(identity, identify) {
  try { return alive(identity, identify) ? "running" : "gone"; } catch { return "unknown"; }
}

const readOptional = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return undefined; return null; } };

export function stdoutTarget({ fstat = () => fs.fstatSync(1), readlink = (p) => fs.readlinkSync(p) } = {}) {
  let stat;
  try { stat = fstat(); } catch { return null; }
  const type = stat.mode & fs.constants.S_IFMT;
  const kind = type === fs.constants.S_IFREG ? "file" : type === fs.constants.S_IFIFO || type === S_IFSOCK ? "pipe" : null;
  if (!kind) return null;
  let target = null;
  try { target = readlink("/proc/self/fd/1"); } catch { target = null; }
  return { kind, dev: stat.dev, ino: stat.ino, ...(target && { path: target }) };
}

export function watchMode(record) {
  return record?.checkIn?.state === "none" && record.checkIn.none === "watch";
}

function takeOver(workDir, lock, identity, identify) {
  const marker = path.join(workDir, TAKEOVER_FILE), token = randomUUID();
  try { writeExclusive(marker, { identity, token }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const other = readOptional(marker);
    if (other === undefined) return;
    if (!other || running(other.identity, identify) !== "gone") throw new Error(`another watch start is taking over ${lock} (${marker}); retry once it has finished, or inspect the marker if its process is gone`);
    if (readOptional(marker)?.token === other.token) fs.rmSync(marker, { force: true });
    return;
  }
  try {
    const holder = readOptional(lock);
    if (holder === undefined) return;
    const state = holder ? running(holder.identity, identify) : "unknown";
    if (state === "running") throw new Error(`a watch is already running for ${workDir} (pid ${holder.identity.pid}); stop it or let it end before starting another`);
    if (state === "unknown") throw new Error(`the watch lock ${lock} names an owner whose state cannot be read; inspect it before removing it by hand`);
    if (readOptional(lock)?.token === holder.token) fs.rmSync(lock);
  } finally { if (readOptional(marker)?.token === token) fs.rmSync(marker, { force: true }); }
}

export function acquireWatchLock(workDir, { identity = currentIdentity(), identify = processIdentity } = {}) {
  const file = path.join(workDir, LOCK_FILE), token = randomUUID();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeExclusive(file, { identity, token });
      return { file, release: () => { if (readOptional(file)?.token === token) fs.rmSync(file, { force: true }); } };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      takeOver(workDir, file, identity, identify);
    }
  }
  throw new Error(`could not take the watch lock ${file}; another start took it first`);
}

export function writeHeartbeat(workDir, beat) {
  const file = path.join(workDir, HEARTBEAT_FILE), temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(beat, null, 2) + "\n");
  fs.renameSync(temp, file);
  return file;
}

export function startWatch({ workDir, run, intervalMinutes, stdout = stdoutTarget(), identity = currentIdentity(), identify = processIdentity, now = () => new Date() }) {
  if (!stdout) throw new Error("watch refuses to start: its output is neither a file nor a pipe, so its exit would wake no one; start it as a background task whose exit wakes this session");
  const lock = acquireWatchLock(workDir, { identity, identify });
  try {
    const startedAt = now().toISOString();
    const beat = () => writeHeartbeat(workDir, { pid: identity.pid, identity, startedAt, stdout, intervalMinutes, checkedAt: now().toISOString() });
    return Promise.resolve(run(beat)).finally(() => lock.release());
  } catch (error) { lock.release(); throw error; }
}

export function watchLiveness(workDir, { now = Date.now(), identify = processIdentity } = {}) {
  const file = path.join(workDir, HEARTBEAT_FILE);
  const beat = readOptional(file);
  if (!beat) return { live: false, reason: beat === undefined ? `no watch heartbeat at ${file}` : `the watch heartbeat ${file} is unreadable` };
  const limit = ((beat.intervalMinutes ?? 30) + HEARTBEAT_GRACE_MINUTES) * 60000;
  const age = now - Date.parse(beat.checkedAt);
  if (!(age <= limit)) return { live: false, reason: `the watch heartbeat was last written at ${beat.checkedAt}, more than ${Math.round(limit / 60000)} minutes ago`, beat };
  const state = running(beat.identity, identify);
  if (state !== "running") return { live: false, reason: state === "gone" ? `the watch heartbeat names pid ${beat.identity?.pid}, which is no longer running` : "the watch heartbeat's process identity cannot be confirmed", beat };
  if (!beat.stdout) return { live: false, reason: `watch pid ${beat.identity.pid} writes its output nowhere, so its exit wakes no one`, beat };
  return { live: true, beat };
}

export function assertLiveWatch(record, recordFile, options) {
  if (!watchMode(record)) return null;
  const state = watchLiveness(path.dirname(recordFile), options);
  if (!state.live) throw new Error(`This run's check-in is the watch, and no live watch is observed: ${state.reason}. Start it with ${WATCH_START}, then retry.`);
  return state.beat;
}
