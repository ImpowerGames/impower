import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isProcessId, processExists, processIdentity } from "../../../scripts/reviewer-slots.mjs";

export const recordsRoot = (mainRoot) => path.join(mainRoot, ".git", "after-merge");
export const recordDir = (mainRoot, pr) => path.join(recordsRoot(mainRoot), `pr-${pr}`);
export const recordFileOf = (dir) => path.join(dir, "record.json");
const lockFileOf = (dir) => path.join(dir, "lock");
const logFileOf = (dir) => path.join(dir, "program.log");
const foldersFileOf = (dir) => path.join(dir, "scratch-folders.json");

export function identityOf(pid) {
  if (process.platform !== "darwin") return processIdentity(pid);
  if (!processExists(pid)) return null;
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", windowsHide: true, env: { ...process.env, LC_ALL: "C" } });
  const start = r.stdout?.trim();
  if (start) return { pid, start };
  if (!processExists(pid)) return null;
  throw new Error("Process start identity unavailable");
}

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const BUSY_FOR_MS = 5_000;
const BUSY_PAUSE_MS = 20;
const pause = new Int32Array(new SharedArrayBuffer(4));

function whenFree(act) {
  for (const deadline = Date.now() + BUSY_FOR_MS; ; Atomics.wait(pause, 0, 0, BUSY_PAUSE_MS)) {
    try {
      return act();
    } catch (err) {
      if (!BUSY.has(err.code) || Date.now() >= deadline) throw err;
    }
  }
}

const readText = (file) => {
  try {
    return whenFree(() => fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
};

export function readRecord(dir) {
  const text = readText(recordFileOf(dir));
  return text === null ? null : JSON.parse(text);
}

function writeJson(file, value) {
  const next = `${file}.${randomUUID()}`;
  try {
    fs.writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`);
    whenFree(() => fs.renameSync(next, file));
  } catch (err) {
    fs.rmSync(next, { force: true });
    throw err;
  }
}

export const writeRecord = (dir, record) => writeJson(recordFileOf(dir), record);

export function namedFolders(dir) {
  const text = readText(foldersFileOf(dir));
  const folders = text === null ? [] : JSON.parse(text);
  if (!Array.isArray(folders) || !folders.every((folder) => typeof folder === "string" && path.isAbsolute(folder))) throw new Error(`${foldersFileOf(dir)} is not a list of folders`);
  return folders;
}

export function addNamedFolders(dir, change) {
  try {
    return whileMarked(foldersFileOf(dir), () => {
      if (!readRecord(dir)) return null;
      const before = namedFolders(dir);
      const after = change(before);
      if (after.length !== before.length) writeJson(foldersFileOf(dir), after);
      return after;
    });
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

export function logLine(dir, line) {
  try {
    fs.appendFileSync(logFileOf(dir), `${new Date().toISOString()}  ${line}\n`);
  } catch (err) {
    if (err.code !== "ENOENT" && err.code !== "ENOSPC") throw err;
  }
}

function parseHolder(text) {
  try {
    const row = JSON.parse(text);
    return isProcessId(row.pid) && typeof row.start === "string" && typeof row.token === "string" ? row : null;
  } catch {
    return null;
  }
}

export const lockRow = (dir) => parseHolder(readText(lockFileOf(dir)));

export const holderOf = (dir, options) => holderAt(lockFileOf(dir), options);

function holderAt(file, { identify = identityOf } = {}) {
  const text = readText(file);
  if (text === null) return { state: "none" };
  const row = parseHolder(text);
  if (!row) return { state: "dead", text };
  if (!processExists(row.pid)) return { state: "dead", text, pid: row.pid };
  try {
    return { state: identify(row.pid)?.start === row.start ? "live" : "dead", text, pid: row.pid };
  } catch (err) {
    return { state: "unknown", text, pid: row.pid, why: String(err.message).split("\n")[0] };
  }
}

let ownStart;
const lockText = (token, doing) => JSON.stringify({ token, pid: process.pid, start: (ownStart ??= identityOf(process.pid).start), doing, at: new Date().toISOString() });

function linkNew(file, token, text) {
  const own = `${file}.${token}`;
  try {
    fs.writeFileSync(own, text);
    fs.linkSync(own, file);
    return true;
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    return false;
  } finally {
    fs.rmSync(own, { force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const MARKER_FOR_MS = 30_000;

function whileMarked(file, act, options) {
  const marker = `${file}.change`;
  for (const deadline = Date.now() + MARKER_FOR_MS; !linkNew(marker, randomUUID(), lockText(randomUUID(), "change")); Atomics.wait(pause, 0, 0, BUSY_PAUSE_MS)) {
    const holder = holderAt(marker, options);
    if (holder.state === "dead") dropDead(marker, holder.text, options);
    else if (Date.now() >= deadline) throw new Error(`pid ${holder.pid} has been changing ${file} for ${MARKER_FOR_MS / 1000} s`);
  }
  try {
    return act();
  } finally {
    fs.rmSync(marker, { force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export function dropDead(file, text, options) {
  whileMarked(file, () => {
    if (readText(file) === text) fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 });
  }, options);
}

function held(dir, token) {
  const lock = lockFileOf(dir);
  const mine = () => lockRow(dir)?.token === token;
  return {
    taken: true,
    token,
    mine,
    release: () => {
      if (!mine()) return;
      try {
        whileMarked(lock, () => {
          if (mine()) fs.rmSync(lock, { force: true, maxRetries: 5, retryDelay: 100 });
        });
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
    },
  };
}

const TAKE_TRIES = 10;

export function takeLock(dir, doing, { identify = identityOf, create = true } = {}) {
  const lock = lockFileOf(dir);
  const token = randomUUID();
  let holder = { state: "none" };
  for (let tries = 0; tries < TAKE_TRIES; tries++) {
    try {
      if (create) fs.mkdirSync(dir, { recursive: true });
      if (linkNew(lock, token, lockText(token, doing))) return held(dir, token);
      holder = holderOf(dir, { identify });
      if (holder.state === "live" || holder.state === "unknown") break;
      if (holder.state === "dead") dropDead(lock, holder.text, { identify });
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      if (!create) return { taken: false, holder: { state: "none" }, gone: true };
    }
  }
  return { taken: false, holder };
}

export function takeOver(dir, from, doing) {
  const lock = lockFileOf(dir);
  const token = randomUUID();
  try {
    return whileMarked(lock, () => {
      if (lockRow(dir)?.token !== from) return null;
      const next = `${lock}.${token}`;
      fs.writeFileSync(next, lockText(token, doing));
      try {
        whenFree(() => fs.renameSync(next, lock));
      } finally {
        fs.rmSync(next, { force: true });
      }
      return held(dir, token);
    });
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

export function removeRecordDir(mainRoot, dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  try {
    fs.rmdirSync(recordsRoot(mainRoot));
  } catch (err) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST", "EPERM", "EBUSY"].includes(err.code)) throw err;
  }
}

export function finishRecord(mainRoot, dir, isLeft) {
  return whileMarked(foldersFileOf(dir), () => {
    const left = namedFolders(dir).filter(isLeft);
    if (!left.length) {
      whenFree(() => fs.rmSync(recordFileOf(dir), { force: true }));
      removeRecordDir(mainRoot, dir);
    }
    return left;
  });
}

export function listRecords(mainRoot) {
  let names;
  try {
    names = fs.readdirSync(recordsRoot(mainRoot));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  return names
    .map((name) => /^pr-(\d+)$/.exec(name))
    .filter(Boolean)
    .map((m) => ({ pr: Number(m[1]), dir: path.join(recordsRoot(mainRoot), m[0]) }))
    .sort((a, b) => a.pr - b.pr);
}

export function describeRecord({ pr, dir }, { identify = identityOf } = {}) {
  let record;
  let holder;
  try {
    record = readRecord(dir);
    holder = holderOf(dir, { identify });
  } catch (err) {
    return { state: "unread", text: `#${pr}: its record ${recordFileOf(dir)} could not be read (${err.code ?? err.message})` };
  }
  if (!record) return { state: holder.state === "live" ? "running" : "unread", text: `#${pr}: ${dir} holds no record` };
  const of = `#${pr} (${record.worktree})`;
  const said = record.note?.text ? `: ${record.note.text}` : "";
  if (holder.state === "live") return { state: "running", text: `${of}  pid ${holder.pid}${said}` };
  if (holder.state === "unknown") return { state: "unknown", text: `${of}  whether pid ${holder.pid} is still its program could not be read (${holder.why})${said}` };
  if (record.ended) return { state: "ended", text: `${of}  ended ${record.ended.at}: ${record.ended.why}` };
  return { state: "stopped", text: `${of}  its program is no longer running, and did not finish${said}` };
}

export function showRecords(mainRoot, log) {
  let records;
  try {
    records = listRecords(mainRoot);
  } catch (err) {
    log("");
    log(`the after-merge records under ${recordsRoot(mainRoot)} could not be listed (${err.code ?? err.message})`);
    return;
  }
  if (!records.length) return;
  log("");
  log(`programs that clean up after a pull request merges, under ${recordsRoot(mainRoot)}:`);
  for (const at of records) {
    const { state, text } = describeRecord(at);
    log(`${state.padEnd("running".length)}  ${text}`);
  }
}
