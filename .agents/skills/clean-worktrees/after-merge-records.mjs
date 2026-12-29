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

export function writeRecord(dir, record) {
  const file = recordFileOf(dir);
  const next = `${file}.${randomUUID()}`;
  fs.writeFileSync(next, `${JSON.stringify(record, null, 2)}\n`);
  try {
    whenFree(() => fs.renameSync(next, file));
  } catch (err) {
    fs.rmSync(next, { force: true });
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

export function holderOf(dir, { identify = identityOf } = {}) {
  const text = readText(lockFileOf(dir));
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

function setAside(dir, dead) {
  const lock = lockFileOf(dir);
  const aside = `${lock}.${randomUUID()}`;
  try {
    whenFree(() => fs.renameSync(lock, aside));
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (readText(aside) !== dead.text) {
    try {
      fs.linkSync(aside, lock);
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  fs.rmSync(aside, { force: true });
}

const TAKE_TRIES = 10;

export function takeLock(dir, doing, { identify = identityOf } = {}) {
  const lock = lockFileOf(dir);
  const token = randomUUID();
  const own = `${lock}.${token}`;
  const text = JSON.stringify({ token, pid: process.pid, start: identify(process.pid).start, doing, at: new Date().toISOString() });
  let holder = { state: "none" };
  for (let tries = 0; tries < TAKE_TRIES; tries++) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(own, text);
      fs.linkSync(own, lock);
      const mine = () => lockRow(dir)?.token === token;
      return {
        taken: true,
        mine,
        release: () => {
          if (mine()) fs.rmSync(lock, { force: true, maxRetries: 5, retryDelay: 100 });
        },
      };
    } catch (err) {
      if (err.code !== "EEXIST" && err.code !== "ENOENT") throw err;
    } finally {
      fs.rmSync(own, { force: true, maxRetries: 5, retryDelay: 100 });
    }
    holder = holderOf(dir, { identify });
    if (holder.state === "live" || holder.state === "unknown") break;
    if (holder.state === "dead") setAside(dir, holder);
  }
  return { taken: false, holder };
}

export function removeRecordDir(mainRoot, dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  try {
    fs.rmdirSync(recordsRoot(mainRoot));
  } catch (err) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST", "EPERM", "EBUSY"].includes(err.code)) throw err;
  }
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
