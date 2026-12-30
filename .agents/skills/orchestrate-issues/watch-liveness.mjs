import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { alive, currentIdentity } from "../../scripts/review-job-store.mjs";
import { processIdentity } from "../../../scripts/reviewer-slots.mjs";

const S_IFSOCK = 0o140000;
export const HEARTBEAT_FILE = "watch-heartbeat.json";
const HEARTBEAT_GRACE_MINUTES = 10;
const WATCH_START = "node .agents/skills/orchestrate-issues/issue-run.mjs watch --record <run.json> --coordinator <session> --work-dir <the record's folder> --observations <file> --preflight <file,file>, started as a background task whose exit wakes this session (never detached, hidden or redirected to nothing)";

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

function watchMode(record) {
  return record?.checkIn?.none === "watch";
}

export function samePath(a, b) {
  const canonical = (p) => { let real; try { real = fs.realpathSync.native(path.resolve(p)); } catch { real = path.resolve(p); } return process.platform === "win32" ? real.toLowerCase() : real; };
  return canonical(a) === canonical(b);
}

const LOCK_PREFIX = "watch.lock.";
const generationOf = (name) => (name.startsWith(LOCK_PREFIX) && /^\d+$/.test(name.slice(LOCK_PREFIX.length)) ? Number(name.slice(LOCK_PREFIX.length)) : null);

function holders(workDir, identify) {
  return fs.readdirSync(workDir).map((name) => ({ name, n: generationOf(name) })).filter((g) => g.n !== null).sort((a, b) => a.n - b.n).flatMap(({ name, n }) => {
    const file = path.join(workDir, name), holder = readOptional(file);
    return holder === undefined ? [] : [{ n, file, holder, state: holder ? running(holder.identity, identify) : "unknown" }];
  });
}

function refuseHeld(workDir, held) {
  const live = held.find((h) => h.state === "running");
  if (live) throw new Error(`a watch is already running for ${workDir} (pid ${live.holder.identity.pid}); stop it or let it end before starting another`);
  const unknown = held.find((h) => h.state === "unknown");
  if (unknown) throw new Error(`the watch lock ${unknown.file} names an owner whose state cannot be read; inspect it before removing it by hand`);
}

export function acquireWatchLock(workDir, { identity = currentIdentity(), identify = processIdentity, afterRead = () => {} } = {}) {
  const token = randomUUID();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = holders(workDir, identify);
    refuseHeld(workDir, before);
    afterRead();
    const file = path.join(workDir, `${LOCK_PREFIX}${(before.at(-1)?.n ?? 0) + 1}`), temp = path.join(workDir, `.watch-lock-${token}.tmp`);
    fs.writeFileSync(temp, JSON.stringify({ identity, token }) + "\n");
    try { fs.linkSync(temp, file); }
    catch (error) { if (error.code === "EEXIST") continue; throw error; }
    finally { fs.rmSync(temp, { force: true }); }
    const release = () => { if (readOptional(file)?.token === token) fs.rmSync(file, { force: true }); };
    const others = holders(workDir, identify).filter((h) => h.file !== file);
    try { refuseHeld(workDir, others); } catch (error) { release(); throw error; }
    for (const h of others) if (readOptional(h.file)?.token === h.holder.token) fs.rmSync(h.file, { force: true });
    return { file, release };
  }
  throw new Error(`could not take the watch lock in ${workDir}; other starts kept taking it first`);
}
export function writeHeartbeat(workDir, beat) {
  const file = path.join(workDir, HEARTBEAT_FILE), temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(beat, null, 2) + "\n");
  fs.renameSync(temp, file);
  return file;
}

export function startWatch({ workDir, record, run, intervalMinutes, stdout = stdoutTarget(), identity = currentIdentity(), identify = processIdentity, now = () => new Date() }) {
  if (!stdout) throw new Error("watch refuses to start: its output is neither a file nor a pipe, so its exit would wake no one; start it as a background task whose exit wakes this session");
  const lock = acquireWatchLock(workDir, { identity, identify });
  try {
    const startedAt = now().toISOString();
    const beat = () => writeHeartbeat(workDir, { pid: identity.pid, identity, record: path.resolve(record), startedAt, stdout, intervalMinutes, checkedAt: now().toISOString() });
    return Promise.resolve(run(beat)).finally(() => lock.release());
  } catch (error) { lock.release(); throw error; }
}

export function watchLiveness(recordFile, { now = Date.now(), identify = processIdentity } = {}) {
  const file = path.join(path.dirname(recordFile), HEARTBEAT_FILE);
  const beat = readOptional(file);
  if (!beat) return { live: false, reason: beat === undefined ? `no watch heartbeat at ${file}` : `the watch heartbeat ${file} is unreadable` };
  if (typeof beat.record !== "string" || !samePath(beat.record, recordFile)) return { live: false, reason: `the watch heartbeat ${file} belongs to the watch of ${beat.record ?? "no record"}, not ${path.resolve(recordFile)}`, beat };
  const limit = ((beat.intervalMinutes ?? 30) + HEARTBEAT_GRACE_MINUTES) * 60000;
  const age = now - Date.parse(beat.checkedAt);
  if (!(age <= limit)) return { live: false, reason: `the watch heartbeat was last written at ${beat.checkedAt}, more than ${Math.round(limit / 60000)} minutes ago`, beat };
  const state = running(beat.identity, identify);
  if (state !== "running") return { live: false, reason: state === "gone" ? `the watch heartbeat names pid ${beat.identity?.pid}, which is no longer running` : "the watch heartbeat's process identity cannot be confirmed", beat };
  if (!beat.stdout) return { live: false, reason: `watch pid ${beat.identity.pid} writes its output nowhere, so its exit wakes no one`, beat };
  return { live: true, beat };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function endWatch(recordFile, { identify = processIdentity, kill = process.kill, sleep = pause, tries = 40 } = {}) {
  const workDir = path.dirname(path.resolve(recordFile));
  const held = holders(workDir, identify);
  const unknown = held.find((h) => h.state === "unknown");
  if (unknown) throw new Error(`the watch lock ${unknown.file} names an owner whose state cannot be read; inspect it before removing it by hand`);
  const live = held.filter((h) => h.state === "running");
  for (const { holder } of live) {
    try { kill(holder.identity.pid); } catch (error) { if (error.code !== "ESRCH") throw new Error(`the watch, pid ${holder.identity.pid}, could not be stopped (${error.code ?? error.message}); stop it by hand`); }
    for (let i = 0; running(holder.identity, identify) !== "gone"; i += 1) {
      if (i >= tries) throw new Error(`the watch, pid ${holder.identity.pid}, still runs after it was told to stop; stop it by hand`);
      await sleep(250);
    }
  }
  return live.map(({ holder }) => holder.identity.pid);
}

export function assertLiveWatch(record, recordFile, options) {
  if (!watchMode(record)) return null;
  const state = watchLiveness(recordFile, options);
  if (!state.live) throw new Error(`This run's check-in is the watch, and no live watch is observed: ${state.reason}. Start it with ${WATCH_START}, then retry.`);
  return state.beat;
}
