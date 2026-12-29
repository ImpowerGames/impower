import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isProcessId, processExists, processIdentity } from "../../../scripts/reviewer-slots.mjs";

export const LOCK_NAME = "clean-worktrees.lock";
export const lockPathOf = (mainRoot) => path.join(mainRoot, ".git", LOCK_NAME);

const TOKEN = /^[0-9a-f-]{36}$/;
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const BUSY_TRIES = 5;
const WRITTEN_LONG_AGO_MS = 5 * 60_000;
const BOOT_MARGIN_MS = 60_000;
const RECHECK_MS = 30_000;
const HOLDS_LOCK = /(?:clean-worktrees\.mjs"?\s.*--apply\b|after-merge\.mjs"?\s+"?attempt\b)/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let ownStart;
function startOfThisProcess() {
  if (ownStart === undefined) {
    try { ownStart = processIdentity(process.pid)?.start ?? null; }
    catch { ownStart = null; }
  }
  return ownStart;
}

function readLock(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (err) { return err.code === "ENOENT" ? null : { unreadable: err.code ?? err.message }; }
  try {
    const row = JSON.parse(text);
    if (TOKEN.test(row.token) && isProcessId(row.pid)) return row;
  } catch {
  }
  return { unreadable: "it names no process", unnamed: true };
}

function isLive(holder, identify) {
  if (!processExists(holder.pid)) return false;
  if (!holder.start) return true;
  try { return identify(holder.pid)?.start === holder.start; }
  catch { return true; }
}

const named = (holder, file) => (holder.unreadable ? `an --apply run that ${file} does not identify (${holder.unreadable})` : `the --apply run of pid ${holder.pid}, started ${holder.at}`);

export function runningApply(mainRoot, { identify = processIdentity } = {}) {
  const holder = readLock(lockPathOf(mainRoot));
  return holder && !holder.unreadable && isLive(holder, identify) ? holder : null;
}

const writtenAt = (file) => {
  try { return fs.statSync(file).mtimeMs; }
  catch { return null; }
};

function abandonedLock(file, { processes, bootedAt, now }) {
  const at = writtenAt(file);
  if (at === null) return null;
  const dead = { token: `unnamed-${Math.trunc(at)}`, is: () => Boolean(readLock(file)?.unnamed) && writtenAt(file) === at };
  if (at < bootedAt - BOOT_MARGIN_MS) return dead;
  if (!processes || now - at < WRITTEN_LONG_AGO_MS) return null;
  const listed = processes();
  if (!listed.ok) return null;
  const mayHold = (p) => HOLDS_LOCK.test(p.cmd ?? "") || (/^node(?:\.exe)?$/i.test(p.name ?? "") && !p.cmd);
  return listed.list.some((p) => p.pid !== process.pid && mayHold(p)) ? null : dead;
}

function dropDeadLock(file, dead) {
  const marker = `${file}.stale-${dead.token}`;
  try { fs.writeFileSync(marker, String(process.pid), { flag: "wx" }); }
  catch (err) {
    if (err.code === "EEXIST") return marker;
    throw err;
  }
  try {
    if (dead.is ? dead.is() : readLock(file)?.token === dead.token) fs.unlinkSync(file);
  } finally {
    fs.rmSync(marker, { force: true, maxRetries: 5, retryDelay: 100 });
  }
  return null;
}

function writeLock(file, row) {
  const fd = fs.openSync(file, "wx");
  let failure = null;
  try { fs.writeFileSync(fd, row); }
  catch (err) { failure = err; }
  finally { fs.closeSync(fd); }
  if (!failure) return true;
  if (failure.code === "ENOSPC") return false;
  fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 });
  throw failure;
}

export async function lockApply(mainRoot, run, log, { waitMs = 10 * 60_000, pollMs = 2000, identify = processIdentity, processes = null, bootedAt = Date.now() - os.uptime() * 1000 } = {}) {
  const file = lockPathOf(mainRoot);
  const token = randomUUID();
  let cutShort = false;
  const release = () => {
    const now = readLock(file);
    if (now?.token !== token && !(cutShort && now?.unreadable)) return;
    try { fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 }); }
    catch (err) { log(`the lock ${file} could not be removed (${err.code ?? err.message}); the next --apply run clears it`); }
  };
  const deadline = Date.now() + waitMs;
  const full = () => log(`the disk is full, so ${file} could not record this run; do not start another --apply until this one ends`);
  let busy = 0;
  let waitingOn = null;
  let lookAgainAt = 0;
  for (;;) {
    let blocked;
    try {
      cutShort = !writeLock(file, JSON.stringify({ token, pid: process.pid, start: startOfThisProcess(), at: new Date().toISOString(), run }));
      if (cutShort) full();
      if (waitingOn) log("that run has ended; starting this one");
      return { release };
    } catch (err) {
      if (err.code === "ENOSPC") {
        full();
        return { release };
      }
      if (err.code !== "EEXIST") {
        if (!BUSY.has(err.code) || ++busy > BUSY_TRIES) return { refused: `the lock ${file} could not be taken (${err.code ?? err.message}); nothing was touched` };
        blocked = { holder: { unreadable: err.code }, busy: true };
      }
    }
    if (!blocked) {
      const holder = readLock(file);
      if (!holder) continue;
      let abandoned = null;
      if (holder.unnamed && Date.now() >= lookAgainAt) {
        abandoned = abandonedLock(file, { processes, bootedAt, now: Date.now() });
        lookAgainAt = Date.now() + RECHECK_MS;
      }
      if (!abandoned && (holder.unreadable || isLive(holder, identify))) blocked = { holder };
      else {
        try {
          const marker = dropDeadLock(file, abandoned ?? holder);
          if (!marker) continue;
          blocked = { holder, marker };
        } catch (err) {
          if (!BUSY.has(err.code) || ++busy > BUSY_TRIES) return { refused: `the lock a stopped run left at ${file} could not be cleared (${err.code ?? err.message}); nothing was touched` };
          blocked = { holder: { unreadable: err.code }, busy: true };
        }
      }
    }
    if (!blocked.busy) busy = 0;
    if (waitingOn === null && !blocked.busy) {
      waitingOn = blocked.holder;
      log(`waiting up to ${Math.round(waitMs / 1000)} s for ${named(blocked.holder, file)}, to end; two runs at once would remove the same directories`);
    }
    if (Date.now() >= deadline) {
      const by = blocked.marker ? `a stopped run left ${file}, and ${blocked.marker} says another run is clearing it` : `${named(blocked.holder, file)} is still removing things in this repository`;
      const hand = blocked.marker ? `; delete ${blocked.marker} once no clean-worktrees run is alive` : blocked.holder.unreadable ? `; delete ${file} once no clean-worktrees run is alive` : "; run again once it ends";
      return { refused: `${by}, after a wait of ${Math.round(waitMs / 1000)} s${hand}; nothing was touched` };
    }
    await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}
