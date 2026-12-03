import fs from "node:fs";
import path from "node:path";

const S_IFSOCK = 0o140000;
export const HEARTBEAT_FILE = "watch-heartbeat.json";
export const LOCK_FILE = "watch.lock";
export const HEARTBEAT_GRACE_MINUTES = 10;
export const WATCH_START = "node .agents/skills/orchestrate-issues/issue-run.mjs watch --record <run.json> --coordinator <session> --work-dir <the record's folder> --observations <file> --preflight <file,file>, started as a background task whose exit wakes this session (never detached, hidden or redirected to nothing)";

export function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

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

export function acquireWatchLock(workDir, { pid = process.pid, alive = pidAlive } = {}) {
  const file = path.join(workDir, LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid }), { flag: "wx" });
      return { file, release: () => { try { if (JSON.parse(fs.readFileSync(file, "utf8")).pid === pid) fs.rmSync(file); } catch {} } };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let holder = null;
      try { holder = JSON.parse(fs.readFileSync(file, "utf8")).pid; } catch {}
      if (alive(holder)) throw new Error(`a watch is already running for ${workDir} (pid ${holder}); stop it or let it end before starting another`);
      fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`could not take the watch lock ${file}`);
}

export function writeHeartbeat(workDir, beat) {
  const file = path.join(workDir, HEARTBEAT_FILE), temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(beat, null, 2) + "\n");
  fs.renameSync(temp, file);
  return file;
}

export function watchLiveness(workDir, { now = Date.now(), alive = pidAlive } = {}) {
  const file = path.join(workDir, HEARTBEAT_FILE);
  let beat;
  try { beat = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { live: false, reason: `no watch heartbeat at ${file}` }; }
  const limit = ((beat.intervalMinutes ?? 30) + HEARTBEAT_GRACE_MINUTES) * 60000;
  const age = now - Date.parse(beat.checkedAt);
  if (!(age <= limit)) return { live: false, reason: `the watch heartbeat was last written at ${beat.checkedAt}, more than ${Math.round(limit / 60000)} minutes ago`, beat };
  if (!alive(beat.pid)) return { live: false, reason: `the watch heartbeat names pid ${beat.pid}, which is not running`, beat };
  if (!beat.stdout) return { live: false, reason: `watch pid ${beat.pid} writes its output nowhere, so its exit wakes no one`, beat };
  return { live: true, beat };
}

export function assertLiveWatch(record, recordFile, options) {
  if (!watchMode(record)) return null;
  const state = watchLiveness(path.dirname(recordFile), options);
  if (!state.live) throw new Error(`This run's check-in is the watch, and no live watch is observed: ${state.reason}. Start it with ${WATCH_START}, then retry.`);
  return state.beat;
}
