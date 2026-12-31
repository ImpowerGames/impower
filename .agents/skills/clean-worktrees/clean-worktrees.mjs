#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKOUT_OWNER_FILE, PROFILE_CLAIM_FILE, PROFILE_CLAIM_MS, PROFILE_LOCK_STALE_MS, checkoutDir, checkoutStateFiles, driverHome, driverSession } from "../drive-web-editor/session-dir.mjs";
import { CHECKOUT_SCRATCH_NAME, CHECK_SCRATCH_NAME, GITHUB_CACHE_AGE_MS, GITHUB_CACHE_NAME, PLAYWRIGHT_ARTIFACTS_NAME, PLAYWRIGHT_SCRATCH_NAME, SCRATCH_AGE_MS, SCRATCH_NAME, VSCODE_BUILD_AGE_MS, VSCODE_LOG_AGE_MS, VSCODE_LOG_NAME, VSCODE_PROJECT_AGE_MS, checkScratchPid, githubCacheDir, vscodeDataDir, vscodeLayout } from "../drive-web-editor/scratch-locations.mjs";
import { systemTemp } from "../drive-web-editor/worktree-temp.mjs";
import { readRepos, ticketsRepo } from "../../repos.mjs";
import { NOT_JOB_STATE, jobRootOf } from "../../scripts/review-job-root.mjs";
import { scratchRecordsIn, ticketOfFolder, writerJobRootOf } from "../../scripts/writer-job-root.mjs";
import { machineSlotRoot, processIdentity } from "../../../scripts/reviewer-slots.mjs";
import { machineRoot, recoveredAgeMs, recoveredName } from "../../../scripts/test-suite-process.mjs";
import { removeTreeEntries } from "../../scripts/link-safe-removal.mjs";
import { RECORD_VERSION, acquire, emptyRecordFolder, launchDirOf, lockState, pointerName, recordFolderProblem } from "./record-folder.mjs";
import { pullsOf, sessionsOf } from "./run-identity.mjs";
import { cleanLauncherLeftovers } from "./launcher-leftovers.mjs";
import { showRecords } from "./after-merge-records.mjs";
import { lockApply, runningApply } from "./apply-lock.mjs";
import { FETCH_SHARE_MS, limitRun } from "./run-limit.mjs";
import { isWhole, killedTreeView, writtenSince } from "./killed-removal.mjs";
import { scanTree } from "./tree-scan.mjs";
import { JOB_SIZES_MS, KEPT_SIZES_MS, measureTree, sizeReader } from "./kept-sizes.mjs";

export { scanTree };

const norm = (p) => {
  const r = path.resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
};
const samePath = (a, b) => norm(a) === norm(b);
const isUnder = (child, parent) => {
  const rel = path.relative(norm(parent), norm(child));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
const isInside = (p, dir) => samePath(p, dir) || isUnder(p, dir);
const n = (count, noun, plural = `${noun}s`) => `${count} ${count === 1 ? noun : plural}`;

export function pidAlive(pid, kill = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function linkReason(scan, dir, { outward = false } = {}) {
  const rel = (p) => path.relative(dir, p);
  const out = outward ? [] : scan.links.filter((l) => !samePath(l.target, dir) && !isUnder(l.target, dir));
  if (out.length) return `${n(out.length, "link")} inside it ${out.length === 1 ? "points" : "point"} outside it (${listSome(out.map((l) => `${rel(l.link)} -> ${l.target}`), 3)}); git worktree remove follows a junction and deletes what it points at, so remove the link itself by hand and run again`;
  if (scan.unreadable.length) return `${unreadIn(scan, dir)}, so whether a link inside it points outside it cannot be told; left for a person`;
  return null;
}

const unreadIn = (scan, dir) => `${n(scan.unreadable.length, "directory or link", "directories or links")} inside it could not be read (${listSome(scan.unreadable.map((u) => u.replace(`${dir}${path.sep}`, "")), 3)})`;

const MAX_EXEC_BUFFER = 64 * 1024 * 1024;
const GIT_CONCURRENCY = 8;
const GH_CONCURRENCY = 4;
const FETCH_TIMEOUT_MS = 120_000;

function createLimiter(limit) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= limit || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

async function mapLimit(items, limit, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i], i);
    }
  };
  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, worker));
  return results;
}

function spawnAsync(cmd, args, cwd, timeout) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    let child;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      finish({ status: null, out: "", err: String(err?.message ?? err).trim() });
      return;
    }
    const outChunks = [];
    const errChunks = [];
    let outBytes = 0;
    let errBytes = 0;
    let extraErr = "";
    const timer = timeout
      ? setTimeout(() => {
          extraErr = "ETIMEDOUT";
          try { child.kill(); } catch {}
          child.stdout?.destroy();
          child.stderr?.destroy();
          child.unref();
          finish({ status: null, out: Buffer.concat(outChunks).toString("utf8").trim(), err: (Buffer.concat(errChunks).toString("utf8") + extraErr).trim() });
        }, timeout)
      : null;
    child.stdout?.on("data", (chunk) => {
      outBytes += chunk.length;
      if (outBytes <= MAX_EXEC_BUFFER) outChunks.push(chunk);
      else {
        extraErr = "stdout maxBuffer length exceeded";
        try { child.kill(); } catch {}
      }
    });
    child.stderr?.on("data", (chunk) => {
      errBytes += chunk.length;
      if (errBytes <= MAX_EXEC_BUFFER) errChunks.push(chunk);
      else {
        extraErr = "stderr maxBuffer length exceeded";
        try { child.kill(); } catch {}
      }
    });
    child.on("error", (err) => {
      finish({ status: null, out: Buffer.concat(outChunks).toString("utf8").trim(), err: (Buffer.concat(errChunks).toString("utf8") + (err?.message ?? String(err))).trim() });
    });
    child.on("close", (code) => {
      finish({ status: code, out: Buffer.concat(outChunks).toString("utf8").trim(), err: (Buffer.concat(errChunks).toString("utf8") + extraErr).trim() });
    });
  });
}

function listProcesses(exec) {
  const r =
    process.platform === "win32"
      ? /* windows-hide: caller */ exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", '$starts = @{}; Get-Process | ForEach-Object { try { if ($null -ne $_.StartTime) { $starts[$_.Id] = $_.StartTime.ToUniversalTime().Ticks.ToString() } } catch {} }; $all = Get-CimInstance Win32_Process; $now = [DateTime]::UtcNow; $all | ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$(if ($_.CreationDate) { [int64]($now - $_.CreationDate.ToUniversalTime()).TotalMilliseconds })`t$($starts[[int]$_.ProcessId])`t$($_.Name)`t$($_.CommandLine)" }'], undefined, 60_000)
      : /* windows-hide: caller */ exec("ps", ["-eo", "pid=,ppid=,etimes=,comm=,args="], undefined, 60_000);
  if (r.status !== 0) return { ok: false, err: r.err || `exit ${r.status}` };
  return { ok: true, list: parseProcesses(r.out) };
}

export function parseProcesses(text, win = process.platform === "win32") {
  const list = [];
  for (const line of text.split(/\r?\n/)) {
    if (win) {
      const m6 = /^(\d+)\t(\d*)\t(-?\d*)\t(\d*)\t([^\t]*)\t(.*)$/.exec(line);
      if (m6) {
        const row = { pid: Number(m6[1]), ppid: m6[2] === "" ? null : Number(m6[2]), age: m6[3] === "" ? null : Math.max(0, Number(m6[3])), name: m6[5], cmd: m6[6] };
        if (m6[4]) row.start = m6[4];
        list.push(row);
        continue;
      }
      const m5 = /^(\d+)\t(\d*)\t(-?\d*)\t([^\t]*)\t(.*)$/.exec(line);
      if (m5) list.push({ pid: Number(m5[1]), ppid: m5[2] === "" ? null : Number(m5[2]), age: m5[3] === "" ? null : Math.max(0, Number(m5[3])), name: m5[4], cmd: m5[5] });
      continue;
    }
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    list.push({ pid: Number(m[1]), ppid: Number(m[2]), age: Math.max(0, Number(m[3])) * 1000, name: m[4], cmd: m[5] });
  }
  return list;
}

export const LOG_NAME = "clean-worktrees.log";

export const liveDeps = {
  cwd: () => process.cwd(),
  pid: () => process.pid,
  now: () => new Date().toISOString(),
  exec(cmd, args, cwd, timeout, input) {
    const r = spawnSync(cmd, args, { cwd, input, encoding: "utf8", windowsHide: true, timeout, maxBuffer: MAX_EXEC_BUFFER });
    return { status: r.status, out: (r.stdout ?? "").trim(), err: ((r.stderr ?? "") + (r.error ? r.error.message : "")).trim() };
  },
  execAsync(cmd, args, cwd, timeout) {
    return spawnAsync(cmd, args, cwd, timeout);
  },
  processes: (exec = liveDeps.exec) => listProcesses(exec),
  exists: (p) => fs.existsSync(p),
  mtimeMs: (p) => {
    try {
      return fs.statSync(p).mtimeMs;
    } catch {
      return null;
    }
  },
  removeScratch: (p, guard) => removeJobDir(p, guard),
  unlinkLinks: (p) => unlinkLinksIn(p),
  isLink: (p) => fs.lstatSync(p).isSymbolicLink(),
  readFile: (p) => fs.readFileSync(p, "utf8"),
  listDirs: (p, failed = () => {}) => {
    try {
      return fs
        .readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch (err) {
      failed(err);
      return [];
    }
  },
  isEmptyDir: (p) => fs.existsSync(p) && fs.readdirSync(p).length === 0,
  rename: (from, to) => fs.renameSync(from, to),
  removeDir: (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }),
  removeEmptyDir: (p) => fs.rmdirSync(p),
  listFiles: (p) => {
    try {
      return fs
        .readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => d.name);
    } catch {
      return [];
    }
  },
  removeFile: (p) => fs.unlinkSync(p),
  scan: scanTree,
  measure: measureTree,
  writtenSince,
  freeSpace(dir) {
    try {
      const s = fs.statfsSync(dir);
      return s.bavail * s.bsize;
    } catch {
      return null;
    }
  },
  pidAlive,
  processStart: (() => {
    const seen = new Map();
    return (pid) => {
      if (!seen.has(pid)) seen.set(pid, processIdentity(pid)?.start ?? null);
      return seen.get(pid);
    };
  })(),
  lockApply,
  runningApply,
  driverHome: () => driverHome(),
  driverSession: () => driverSession(),
  tmpdir: () => systemTemp(),
  reviewerSlotRoot: () => machineSlotRoot,
  readEntries: (p) => fs.readdirSync(p, { withFileTypes: true }),
  lstat: (p) => fs.lstatSync(p),
  realpath: (p) => fs.realpathSync.native(p),
  dirIdentity: (p) => {
    try {
      const s = fs.lstatSync(p, { bigint: true });
      return s.isDirectory() ? `${s.dev}:${s.ino}:${s.birthtimeNs}` : null;
    } catch {
      return null;
    }
  },
  readLog: (p) => {
    try {
      return fs.readFileSync(p, "utf8");
    } catch {
      return "";
    }
  },
  appendLog: (p, line) => fs.appendFileSync(p, `${line}\n`),
  log: (...a) => {
    const line = `${a.join(" ")}\n`;
    try {
      fs.writeSync(1, line);
    } catch {
      process.stdout.write(line);
    }
  },
};

class Refusal extends Error {}
const die = (msg) => {
  throw new Refusal(msg);
};

export function parseWorktreeList(text) {
  const entries = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line === "") continue;
    const sp = line.indexOf(" ");
    const key = sp < 0 ? line : line.slice(0, sp);
    const value = sp < 0 ? "" : line.slice(sp + 1);
    if (key === "worktree") {
      cur = { path: value, head: null, branch: null, detached: false, bare: false, locked: null, prunable: null };
      entries.push(cur);
      continue;
    }
    if (!cur) continue;
    if (key === "HEAD") cur.head = value;
    else if (key === "branch") cur.branch = value.replace(/^refs\/heads\//, "");
    else if (key === "detached") cur.detached = true;
    else if (key === "bare") cur.bare = true;
    else if (key === "locked") cur.locked = value || "no reason given";
    else if (key === "prunable") cur.prunable = value || "no reason given";
  }
  return entries;
}

export function serversFrom(output, alive = pidAlive) {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /^(UP|DOWN|down)\b/.test(l));
  if (!line) return { state: "unknown", detail: lines.find((l) => /error/i.test(l)) ?? lines[0] ?? "no output" };
  if (/state file unreadable/.test(line)) return { state: "unknown", detail: line };
  if (line.startsWith("down")) return { state: "down" };
  const url = /url=(\S+)/.exec(line)?.[1];
  const pid = Number(/pid=(\d+)/.exec(line)?.[1]);
  if (line.startsWith("UP")) return { state: "up", url, pid };
  return { state: alive(pid) ? "launching" : "down", url, pid };
}

export function usersOf(dir, processes, selfPid, platform = process.platform) {
  const win = platform === "win32";
  const fold = (s) => win ? s.replaceAll("\\", "/").toLowerCase() : s;
  const resolved = (win ? path.win32 : path.posix).resolve(dir);
  const boundary = win ? '(?![^\\s"\'/\\\\])' : '(?![^\\s"\'/])';
  const needle = new RegExp(fold(resolved).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + boundary);
  return processes.filter((p) => p.pid !== selfPid && needle.test(fold(p.cmd ?? "")));
}

const listSome = (items, max) => (items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.join(", "));

const TICKET_BRANCH = /^(?:[^/]+\/)+(\d+)-[^/]+$/;

export function ticketFolder(entry) {
  if (!entry.branch || !TICKET_BRANCH.test(entry.branch)) return null;
  const abs = path.resolve(entry.path);
  const folder = path.resolve(abs, ...entry.branch.split("/").map(() => ".."));
  return samePath(path.join(folder, entry.branch), abs) ? folder : null;
}

function isUnrecognisedJob(p, ctx, deps) {
  const abs = path.resolve(p);
  const root = [jobRootOf(ctx.mainRoot), filerJobRootOf(ctx.mainRoot)].find((r) => samePath(path.dirname(abs), r));
  if (!root) return false;
  const physical = physicalPath(abs, deps);
  if (!samePath(path.dirname(physical), physicalPath(root, deps))) return false;
  if (samePath(root, filerJobRootOf(ctx.mainRoot))) return isGone(path.join(physical, "owner.json"), deps);
  const name = path.basename(physical);
  if (!isTestJob(name)) return !JOB_OF_NUMBER.test(name);
  const { journals, unreadable } = jobJournals(physical);
  return !journals.length && !unreadable.length;
}

function reservedReason(p, ctx, deps, { unlessUnrecognised = false } = {}) {
  if (samePath(p, ctx.mainRoot)) return "the main checkout";
  try {
    const physical = physicalPath(p, deps);
    const leadsInto = (root) => {
      const at = physicalPath(root, deps);
      return samePath(p, root) || isUnder(p, root) || samePath(physical, at) || isUnder(physical, at);
    };
    if (leadsInto(ctx.mainRoot)) return "inside the main checkout, where whatever made it removes it";
    const jobs = [jobRootOf(ctx.mainRoot), filerJobRootOf(ctx.mainRoot)].find(leadsInto);
    return jobs && !(unlessUnrecognised && isUnrecognisedJob(p, ctx, deps)) ? `inside ${jobs}, where it goes with its job` : null;
  } catch (err) {
    return `at a path that could not be resolved (${err.code ?? err.message}), so whether it is in the main checkout or a job folder cannot be told`;
  }
}

export function outsideReason(entry, ctx, deps = liveDeps) {
  const abs = path.resolve(entry.path);
  const reserved = reservedReason(abs, ctx, deps);
  if (reserved) return reserved;
  if (isWithin(abs, ctx.root, deps) || ticketFolder(entry)) return null;
  return `${isUnder(abs, ctx.root) ? "reached through a link out of" : "outside"} ${ctx.root} and ${entry.branch ? "its path does not end with a ticket branch (<type>/<issue>-<slug>)" : "detached"}, so whose it is cannot be told`;
}

const BY_NAME = "; `--apply --root <main> --remove <path>` removes it by name, unless a link or a repository inside it stops that";

const typeFolder = (entry, ctx) => (isUnder(entry.path, ctx.root) ? ctx.root : ticketFolder(entry));

const isAt = (r, abs, physical) => samePath(r.entry.path, abs) || (r.physical && samePath(r.physical, physical));

function nestingOf(abs, inventory, deps) {
  if (inventory.reason) return { unknown: inventory.reason, holds: [], around: null };
  const unresolved = inventory.resolved.find((r) => r.physicalErr && r.physicalErr.code !== "ENOENT");
  if (unresolved) return { unknown: `the registered worktree ${path.resolve(unresolved.entry.path)} could not be resolved (${unresolved.physicalErr.code ?? unresolved.physicalErr.message})`, holds: [], around: null };
  let physical = null;
  try {
    physical = physicalPath(abs, deps);
  } catch (err) {
    return { unknown: `its path could not be resolved (${err.code ?? err.message})`, holds: [], around: null };
  }
  const holds = inventory.resolved.filter((r) => isUnder(r.entry.path, abs) || (r.physical && isUnder(r.physical, physical))).map((r) => path.resolve(r.entry.path));
  const around = inventory.resolved.find((r) => isUnder(abs, r.entry.path) || (r.physical && isUnder(physical, r.physical)));
  const self = inventory.resolved.some((r) => isAt(r, abs, physical));
  return { unknown: null, holds, around: around ? path.resolve(around.entry.path) : null, self };
}

function isWithin(p, folder, deps) {
  try {
    const parent = physicalPath(path.dirname(p), deps);
    const top = physicalPath(folder, deps);
    return isUnder(p, folder) && (samePath(parent, top) || isUnder(parent, top));
  } catch {
    return false;
  }
}

function sharedReason(abs, listed, inventory, deps) {
  let physical;
  try {
    physical = physicalPath(abs, deps);
  } catch {
    return null;
  }
  const here = inventory.resolved.filter((r) => isAt(r, abs, physical));
  if (here.length <= (listed ? 1 : 0)) return null;
  if (!listed) return `it is the worktree ${path.resolve(here[0].entry.path)} by another path; name that one instead`;
  return `git lists ${here.length} worktrees in this one directory (${listSome(here.map((r) => `${path.resolve(r.entry.path)} ${r.entry.branch ? `on ${r.entry.branch}` : "detached"}`), 3)}), so which of them it is cannot be told; left for a person`;
}

function heldReason({ unknown, holds }) {
  if (unknown) return `whether it holds another worktree cannot be told: ${unknown}`;
  if (!holds.length) return null;
  return `it holds ${holds.length === 1 ? "another worktree" : "other worktrees"} (${listSome(holds, 2)}), which would go with it; remove ${holds.length === 1 ? "that one" : "those"} first`;
}

function gitDirNamedIn(p, deps) {
  const named = /^gitdir:\s*(.+?)\s*$/m.exec(deps.readFile(path.join(p, ".git")))?.[1];
  return named ? path.resolve(p, named) : null;
}

const recordsOf = (ctx) => path.join(ctx.mainRoot, ".git", "worktrees");

const recordedPath = (gitDir, deps) => path.dirname(path.resolve(gitDir, deps.readFile(path.join(gitDir, "gitdir")).trim()));

const isRecordOf = (gitDir, records, deps) => samePath(path.dirname(gitDir), records) || samePath(path.dirname(physicalPath(gitDir, deps)), physicalPath(records, deps));

const isInRecords = (gitDir, records, deps) => isUnder(gitDir, records) || isUnder(physicalPath(gitDir, deps), physicalPath(records, deps));

function namesDroppedRecord(p, ctx, deps) {
  try {
    const gitDir = gitDirNamedIn(p, deps);
    return Boolean(gitDir) && samePath(path.dirname(gitDir), recordsOf(ctx)) && isGone(gitDir, deps);
  } catch {
    return false;
  }
}

function recordReason(gitDir, p, deps) {
  let recorded;
  try {
    recorded = recordedPath(gitDir, deps);
  } catch (err) {
    return `its .git names ${gitDir}, a record that could not be read (${err.code ?? err.message})`;
  }
  if (samePath(recorded, p) || samePath(physicalPath(recorded, deps), physicalPath(p, deps))) return null;
  return `its .git names the record of another worktree of this repository, ${recorded}, so that one's directory is here now; move it back there by hand`;
}

function leadsOut(p, dir, deps) {
  try {
    return !isInside(physicalPath(p, deps), physicalPath(dir, deps));
  } catch {
    return true;
  }
}

function coreSettings(gitDir, deps) {
  const found = { worktree: [], bare: [] };
  for (const name of ["config", "config.worktree"]) {
    let text;
    try {
      text = (deps.readFile ?? liveDeps.readFile)(path.join(gitDir, name));
    } catch (err) {
      if (["ENOENT", "ENOTDIR"].includes(err.code)) continue;
      throw err;
    }
    let section = "";
    for (const line of text.split(/\r?\n/)) {
      const [, header, rest] = /^\s*(?:\[([^\]]*)\])?\s*(.*)$/.exec(line);
      if (header !== undefined) section = header.trim().toLowerCase();
      const m = section === "core" ? /^(worktree|bare)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(.*?)\s*(?:[#;].*)?$)/i.exec(rest) : null;
      if (m) found[m[1].toLowerCase()].push((m[2] ?? m[3]).replace(/\\(.)/g, "$1"));
    }
  }
  return found;
}

function isNamedIn(dir, gitDir, deps) {
  const pending = [dir];
  while (pending.length) {
    const at = pending.pop();
    for (const entry of (deps.readEntries ?? liveDeps.readEntries)(at)) {
      if (entry.isDirectory()) pending.push(path.join(at, entry.name));
      else if (entry.name.toLowerCase() === ".git" && entry.isSymbolicLink()) {
        if (samePath(physicalPath(path.join(at, entry.name), deps), physicalPath(gitDir, deps))) return true;
      } else if (entry.name.toLowerCase() === ".git" && entry.isFile()) {
        const named = /^gitdir:\s*(.+?)\s*$/m.exec((deps.readFile ?? liveDeps.readFile)(path.join(at, entry.name)))?.[1];
        if (named && samePath(physicalPath(path.resolve(at, named), deps), physicalPath(gitDir, deps))) return true;
      }
    }
  }
  return false;
}

function checkoutOutside(gitDir, dir, deps) {
  const { worktree, bare } = coreSettings(gitDir, deps);
  const checkouts = worktree.map((p) => path.resolve(gitDir, p));
  const outside = checkouts.find((p) => leadsOut(p, dir, deps));
  if (outside) return `${outside} is outside`;
  const isBare = !bare.length || ["true", "yes", "on", "1"].includes(bare.at(-1).toLowerCase());
  if (checkouts.length || isBare || path.basename(gitDir).toLowerCase() === ".git") return null;
  return isNamedIn(dir, gitDir, deps) ? null : "is nowhere in";
}

function linkedOutside(store, abs, deps) {
  const checkout = checkoutOutside(store, abs, deps);
  if (checkout) return `whose checkout ${checkout} it and would lose its commits; left for a person`;
  const records = path.join(store, "worktrees");
  const absent = (err) => ["ENOENT", "ENOTDIR"].includes(err.code);
  const names = deps.listDirs(records, (err) => {
    if (!absent(err)) throw err;
  });
  for (const name of names) {
    let linked;
    try {
      linked = recordedPath(path.join(records, name), deps);
    } catch (err) {
      if (absent(err)) continue;
      throw err;
    }
    const needed = !isGone(linked, deps) || deps.exists(path.join(records, name, "locked"));
    if (needed && leadsOut(linked, abs, deps)) return `whose worktree ${linked} is outside it and would lose its commits; remove that worktree first`;
  }
  return null;
}

function repoReason(abs, scan, ctx, deps, { any = false } = {}) {
  const records = recordsOf(ctx);
  for (const p of scan.repos ?? []) {
    if (any) return `it holds a .git at ${p}, so whether a repository or worktree there has uncommitted changes cannot be told; check it by hand, then delete it by hand`;
    try {
      const gitDir = gitDirNamedIn(p, deps);
      if (gitDir && isRecordOf(gitDir, records, deps)) return `it holds ${p}, a worktree of this repository that git does not list there, moved or copied there by hand; move it out by hand first`;
      if (gitDir && isInRecords(gitDir, records, deps)) return `it holds the submodule ${p}, and git removes no worktree that has one; left for a person`;
      if (gitDir && !isGone(gitDir, deps) && leadsOut(gitDir, abs, deps)) return `it holds ${p}, a worktree of another repository (its .git names ${gitDir}); move it out by hand first`;
    } catch (err) {
      if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(err.code)) return `whether ${p} inside it is a worktree of this repository could not be read (${err.code ?? err.message}); left for a person`;
    }
  }
  for (const store of scan.stores ?? []) {
    if (any) return `it holds a repository at ${store}, so whether that one has commits no other has cannot be told; check it by hand, then delete it by hand`;
    try {
      const linked = linkedOutside(store, abs, deps);
      if (linked) return `it holds the repository ${store}, ${linked}`;
    } catch (err) {
      return `whether the repository ${store} inside it has a worktree outside it could not be read (${err.code ?? err.message}); left for a person`;
    }
  }
  return null;
}

function gitLinkOf(p, ctx, deps) {
  let gitDir;
  try {
    gitDir = gitDirNamedIn(p, deps);
  } catch (err) {
    return { ours: false, why: ["ENOENT", "ENOTDIR"].includes(err.code) ? null : `its .git could not be read as a worktree's (${err.code ?? err.message})` };
  }
  if (!gitDir) return { ours: false, why: "its .git names no repository" };
  try {
    if (isRecordOf(gitDir, recordsOf(ctx), deps)) return { ours: true, why: recordReason(gitDir, p, deps) };
  } catch (err) {
    return { ours: false, why: `the repository its .git names could not be resolved (${err.code ?? err.message})` };
  }
  if (!deps.exists(gitDir)) return { ours: false, why: `its .git names ${gitDir}, which is gone; if this repository was moved, \`git worktree repair\` in the main checkout corrects it, and it rewrites every listed worktree's .git, so settle any row that names another repository first` };
  return { ours: false, why: `its .git names ${gitDir}, so another repository uses this directory now and the record here is stale; \`--apply\` drops the record once that directory is gone, and \`git worktree repair\` here would take the directory from the other repository` };
}

function elsewhereReason(abs, ctx, deps, inventory = ctx.worktreeInventory ?? worktreeInventory(ctx, deps)) {
  const shared = sharedReason(abs, true, inventory, deps);
  if (shared) return shared;
  try {
    if (deps.isLink(abs)) return `its path is itself a link, so removing it would leave the directory the link leads to; put that directory back in the link's place by hand`;
  } catch (err) {
    return `its path could not be read (${err.code ?? err.message})`;
  }
  const link = gitLinkOf(abs, ctx, deps);
  return link.why ?? (link.ours ? null : "its .git is gone");
}

function changedReason(abs, entry, ctx, deps) {
  const reserved = reservedReason(abs, ctx, deps, { unlessUnrecognised: !entry });
  if (reserved) return reserved;
  const inventory = worktreeInventory(ctx, deps);
  const elsewhere = entry ? elsewhereReason(abs, ctx, deps, inventory) : sharedReason(abs, false, inventory, deps);
  if (elsewhere) return elsewhere;
  const held = heldReason(nestingOf(abs, inventory, deps));
  if (held || !entry) return held;
  if (entry.locked && staleLockAge(entry, deps) == null) return `locked (${entry.locked})`;
  const listed = inventory.entries.filter((e) => samePath(e.path, abs));
  return listed.length === 1 && ["head", "branch", "locked", "prunable"].every((key) => (listed[0][key] ?? null) === (entry[key] ?? null)) ? null : "git no longer lists it as it did when this run read it";
}

const lastingIdentity = (abs, deps) => {
  const id = deps.dirIdentity(abs) ?? deps.dirIdentity(`${abs}${PROBE_SUFFIX}`);
  return id && !id.endsWith(":0") ? id : undefined;
};

function detachedKeeps(facts) {
  const keep = [];
  if (facts.inProgress?.length) keep.push(`an operation is in progress in it (${facts.inProgress.join(", ")}); finish or abort it first`);
  if (facts.headLogUnknown) keep.push(`${facts.headLogUnknown}; left for a person`);
  if (facts.headLogOrphans > 0) keep.push(`its HEAD reflog or per-worktree refs (refs/worktree, bisect, rewritten) reach ${n(facts.headLogOrphans, "commit")} that origin/main, every branch, remote and tag do not, which removing it would leave unreferenced`);
  if (facts.headIdleMs != null && facts.headIdleMs < DETACHED_IDLE_MS) keep.push(`its HEAD moved ${Math.max(0, Math.round(facts.headIdleMs / 60000))} min ago, within ${DETACHED_IDLE_MS / 3600000} hours; a fresh checkout a session may be working in, so remove it by hand when it is done`);
  return keep;
}

const minuteOf = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const leftBehind = ({ closedPr, changedAt }) => `, ${changedAt == null ? "with no file left whose date could be read" : `last written ${minuteOf(changedAt)}`}; pull request #${closedPr.number} from this branch ${closedPr.merged ? "merged" : "was closed without merging"} ${minuteOf(closedPr.at)}, so check whether they hold work it lacks, then commit or discard them`;

const leftoverNotes = ({ dumps = [], staleLockMs = null }) => [
  ...(dumps.length ? [`takes ${n(dumps.length, "crash dump")} with it (${dumps.join(", ")})`] : []),
  ...(staleLockMs != null ? [`releases the lock a killed \`git worktree add\` left ${hours(staleLockMs)} ago`] : []),
];

export function classify(entry, facts) {
  const keep = [];
  const unclaimed = facts.outside && !facts.reserved && !facts.isMain;
  let barred = false;
  const bar = (why) => {
    barred = true;
    keep.push(why);
  };
  if (facts.isMain) keep.push("the main checkout");
  else if (facts.outside && !(unclaimed && facts.elsewhere)) keep.push(facts.outside);
  if (facts.isDefault) bar(`the default branch ${entry.branch}, which is never removed wherever it is checked out`);
  if (entry.locked && facts.staleLockMs == null) bar(`locked (${entry.locked})`);
  if (facts.missing) bar(facts.movedTo ? `its directory is ${facts.movedTo} now; move it back by hand, and do not run \`git worktree prune\`, which would drop the record it points at` : facts.probeLeft ? `its directory is gone and ${path.resolve(entry.path)}${PROBE_SUFFIX} is beside it, which is what an interrupted run's probe leaves; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record the renamed tree points at` : "its directory is gone; `git worktree prune` drops the record");
  else if (entry.prunable) bar(`git no longer sees it as a worktree (${entry.prunable}) but the directory is still there, so whether it has uncommitted changes cannot be told; check it by hand, then delete it by hand`);
  if (facts.elsewhere) bar(facts.elsewhere);
  else if (facts.unborn) keep.push("unborn branch with no commits; left for a person");
  else if (entry.detached && !facts.headOnMain) keep.push("detached head, no branch, and its commit is not known to be on origin/main; left for a person");
  const remote = `origin/${entry.branch}`;
  if (!facts.elsewhere && !facts.isMain && !facts.isDefault && !entry.prunable && !facts.missing) {
    const remoteState = facts.remoteExists ? `${remote} exists` : `no ${remote}`;
    const unjudged = facts.unborn || (!entry.branch && !facts.headOnMain);
    if (facts.holding) bar(facts.holding);
    if (facts.dirty > 0) bar(`uncommitted changes (${n(facts.dirty, "file")})${facts.closedPr ? leftBehind(facts) : ""}`);
    const fresh = !facts.committed && (facts.onFirstParent || facts.created);
    const noCommit = !facts.committed && !(fresh && facts.dirty > 0 && facts.closedPr);
    const freshIdle = fresh && facts.dirty === 0 && !facts.remoteExists && facts.headIdleMs != null && facts.headIdleMs >= DETACHED_IDLE_MS;
    if (!entry.branch && !unjudged) keep.push(...detachedKeeps(facts));
    else if (!unjudged && !facts.mergedPr && !freshIdle) {
      if (facts.unpushed > 0) keep.push(facts.remoteExists ? `${n(facts.unpushed, "commit")} on neither origin/main nor ${remote}` : `${n(facts.unpushed, "commit")} not on origin/main, and no ${remote} holds them`);
      else if (facts.ownCommits > 0) keep.push(`${n(facts.ownCommits, "commit")} not on origin/main (all on ${remote}; a pull request may be open)`);
      else if (facts.remoteAhead > 0) keep.push(`${remote} has ${n(facts.remoteAhead, "commit")} not on origin/main and this branch is behind it; a pull request may be open`);
      else if (noCommit && facts.onFirstParent) keep.push(`no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none (${remoteState}); a fresh worktree a session may be working in, so remove it by hand when it is done`);
      else if (noCommit && facts.created) keep.push(`no commit was made on the branch: its reflog holds its creation and no commit since (${remoteState}); a fresh worktree a session may be working in, so remove it by hand when it is done`);
      else if (noCommit) keep.push(`its reflog records neither a commit nor its creation, so whether a commit was made on it cannot be told, and its tip is off origin/main's first-parent line (${remoteState}); left for a person, and \`git worktree remove\` plus \`git branch -D\` by hand once its commits are checked`);
    }
    for (const s of serverRows(facts.servers)) {
      const via = s.driver ? ` through ${s.driver}` : "";
      if (s.state === "up") bar(`dev servers up at ${s.url} (pid ${s.pid})${via}`);
      else if (s.state === "launching") bar(`dev servers launching (pid ${s.pid} alive, ${s.url} not answering)${via}; the worktree's driver \`down\` settles it`);
      else if (s.state === "recorded") bar(`its driver${via} could not report its servers (${s.detail}), and its state file records pid ${s.pid} alive at ${s.url}; the worktree's driver \`down\` settles it once the driver runs, or stop the pid by hand`);
      else if (s.state === "unknown") bar(`its driver${via} could not report its servers (${s.detail})`);
    }
    if (facts.users === null) bar("the processes on this machine could not be listed, so whether one is using it is unknown");
    else if (facts.users.length) bar(`its path is on the command line of ${listSome(facts.users.map((p) => `pid ${p.pid} (${p.name})`), 2)}`);
  }
  if (unclaimed && !barred) keep[0] += BY_NAME;
  if (keep.length) return { remove: false, reasons: keep };
  const taken = facts.ignored.length ? [`takes ${n(facts.ignored.length, "ignored path")} with it (${facts.ignored.join(", ")})`] : [];
  const ignored = [...taken, ...leftoverNotes(facts)].map((note) => `; ${note}`).join("");
  if (entry.detached) return { remove: true, reasons: [`detached head at a commit already on origin/main${ignored}`] };
  const remoteState = facts.remoteExists ? `${remote} still exists` : `no ${remote}`;
  if (facts.mergedPr) return { remove: true, reasons: [`merged by pull request #${facts.mergedPr.number}, squashed or rebased onto origin/main at this tip; ${remoteState}${ignored}`] };
  if (!facts.committed && (facts.onFirstParent || facts.created)) return { remove: true, reasons: [`no commit was made on the branch and nothing changed in it, and its HEAD last moved ${hours(facts.headIdleMs)} ago, over ${DETACHED_IDLE_MS / 3600000} hours; ${remoteState}${ignored}`] };
  return { remove: true, reasons: [`merged into origin/main; ${remoteState}${ignored}`] };
}

const tryExec = (deps, cmd, args, cwd, timeout) => {
  try {
    return deps.exec(cmd, args, cwd, timeout);
  } catch (err) {
    return { status: null, out: "", err: String(err?.message ?? err).split("\n")[0] };
  }
};

const runExec = (deps, cmd, args, cwd, timeout) =>
  deps.execAsync && (deps.exec === liveDeps.exec || deps.execAsync !== liveDeps.execAsync)
    ? deps.execAsync(cmd, args, cwd, timeout)
    : Promise.resolve(deps.exec(cmd, args, cwd, timeout));

const tryExecAsync = async (deps, cmd, args, cwd, timeout) => {
  try {
    return await runExec(deps, cmd, args, cwd, timeout);
  } catch (err) {
    return { status: null, out: "", err: String(err?.message ?? err).split("\n")[0] };
  }
};

const ghLimitOf = (ctx) => (ctx.ghLimit ??= createLimiter(GH_CONCURRENCY));

function githubRepo(ctx, deps) {
  if (ctx.github === undefined) {
    const url = tryExec(deps, "git", ["config", "--get", "remote.origin.url"], ctx.mainRoot);
    const m = url.status === 0 ? /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.out) : null;
    ctx.github = m ? { owner: m[1], name: m[2] } : false;
  }
  return ctx.github;
}

const closedPullsArgs = (repo, branch) => ["api", `repos/${repo.owner}/${repo.name}/pulls?state=closed&per_page=30&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`, "--jq", '.[] | [.number, .head.sha, .merged_at // "-", .closed_at] | @tsv'];

function parseClosedPulls(r) {
  if (r.status !== 0) return [];
  return r.out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [number, sha, mergedAt, closedAt] = line.split("\t");
      return { number: Number(number), sha, merged: mergedAt !== "-", at: Date.parse(mergedAt === "-" ? closedAt : mergedAt) };
    })
    .filter((pr) => Number.isInteger(pr.number) && Number.isFinite(pr.at));
}

const mergedAtTip = (pulls, tip) => {
  const pr = pulls.find((p) => p.merged && p.sha === tip);
  return pr ? { number: pr.number } : null;
};

const latestClosed = (pulls) => [...pulls].sort((a, b) => Number(b.merged) - Number(a.merged) || b.at - a.at)[0] ?? null;

function closedPulls(branch, ctx, deps, fresh = false) {
  const repo = githubRepo(ctx, deps);
  if (!repo) return [];
  ctx.closedPulls ??= new Map();
  if (fresh || !ctx.closedPulls.has(branch)) ctx.closedPulls.set(branch, parseClosedPulls(tryExec(deps, "gh", closedPullsArgs(repo, branch), ctx.mainRoot, 60_000)));
  return ctx.closedPulls.get(branch);
}

async function closedPullsAsync(branch, ctx, deps) {
  const repo = githubRepo(ctx, deps);
  if (!repo) return [];
  ctx.closedPulls ??= new Map();
  if (ctx.closedPulls.has(branch)) return ctx.closedPulls.get(branch);
  ctx.closedPullPromises ??= new Map();
  if (!ctx.closedPullPromises.has(branch)) {
    ctx.closedPullPromises.set(branch, ghLimitOf(ctx)(async () => {
      const pulls = parseClosedPulls(await tryExecAsync(deps, "gh", closedPullsArgs(repo, branch), ctx.mainRoot, 60_000));
      ctx.closedPulls.set(branch, pulls);
      return pulls;
    }));
  }
  return ctx.closedPullPromises.get(branch);
}

export const mergedPullRequest = (branch, tip, ctx, deps, { fresh = false } = {}) => (tip ? mergedAtTip(closedPulls(branch, ctx, deps, fresh), tip) : null);

const mergedPullRequestAsync = async (branch, tip, ctx, deps) => (tip ? mergedAtTip(await closedPullsAsync(branch, ctx, deps), tip) : null);

const closedPullRequestAsync = async (branch, ctx, deps) => latestClosed(await closedPullsAsync(branch, ctx, deps));

export function headIdle(abs, deps) {
  const log = tryExec(deps, "git", ["reflog", "show", "--date=unix", "--format=%gd", "-n", "1", "HEAD"], abs);
  const at = log.status === 0 ? /@\{(\d+)\}/.exec(log.out)?.[1] : null;
  return at ? Date.parse(deps.now()) - Number(at) * 1000 : null;
}

async function headIdleAsync(abs, deps) {
  const log = await tryExecAsync(deps, "git", ["reflog", "show", "--date=unix", "--format=%gd", "-n", "1", "HEAD"], abs);
  const at = log.status === 0 ? /@\{(\d+)\}/.exec(log.out)?.[1] : null;
  return at ? Date.parse(deps.now()) - Number(at) * 1000 : null;
}

const gitOrDie = (deps, args, cwd) => {
  const r = deps.exec("git", args, cwd);
  if (r.status !== 0) die(`git ${args.join(" ")} failed in ${cwd}: ${r.err || r.out}`);
  return r.out;
};

const gitOrDieAsync = async (deps, args, cwd) => {
  const r = await runExec(deps, "git", args, cwd);
  if (r.status !== 0) die(`git ${args.join(" ")} failed in ${cwd}: ${r.err || r.out}`);
  return r.out;
};

const DRIVERS = [
  { driver: ".agents/skills/drive-web-editor/driver.mjs", sessions: true, states: [".agents/skills/drive-web-editor/.state.json", ".agents/skills/resolve-issue/.state.json", ".claude/skills/drive-web-editor/.state.json", ".claude/skills/resolve-issue/.state.json"] },
  { driver: ".agents/skills/drive-vscode-web/driver.mjs", states: [".agents/skills/drive-vscode-web/.state.json", ".claude/skills/drive-vscode-web/.state.json"] },
  { driver: ".agents/skills/resolve-issue/driver.mjs", states: [".agents/skills/resolve-issue/.state.json"] },
];

const LEGACY_DRIVERS = DRIVERS.map((d) => ({
  driver: d.driver.replace(".agents", ".claude"),
  states: [...new Set(d.states.map((s) => s.replace(".agents", ".claude")))],
}));

const stateFileOf = (worktree, d, exists) => {
  const files = d.states.map((s) => path.join(worktree, s));
  return files.find(exists) ?? files[0];
};

function driverHasCandidateState(worktree, d, deps) {
  for (const s of d.states) {
    const file = path.join(worktree, s);
    if (deps.lstat) {
      try {
        deps.lstat(file);
        return { needed: true, sessionFiles: null };
      } catch (err) {
        if (err?.code !== "ENOENT") return { needed: true, sessionFiles: null };
      }
    } else {
      try {
        if (deps.exists(file)) return { needed: true, sessionFiles: null };
      } catch {
        return { needed: true, sessionFiles: null };
      }
    }
  }
  if (d.sessions) {
    try {
      const sessionFiles = (deps.sessionStates ?? checkoutStateFiles)(worktree);
      if (sessionFiles.length > 0) return { needed: true, sessionFiles };
      return { needed: false, sessionFiles: [] };
    } catch {
      return { needed: true, sessionFiles: null };
    }
  }
  return { needed: false, sessionFiles: [] };
}

function activeDrivers(worktree, deps) {
  const seen = new Set();
  return [...DRIVERS, ...LEGACY_DRIVERS].filter((d) => {
    const file = path.join(worktree, d.driver);
    if (!deps.exists(file)) return false;
    let identity = file;
    try { identity = fs.realpathSync(file); } catch {}
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

function judgeDriverProbe(worktree, d, r, sessionFiles, deps) {
  const answer = serversFrom(`${r.out}\n${r.err}`, deps.pidAlive);
  let judged = answer;
  if (answer.state === "unknown") {
    let extra = sessionFiles;
    if (extra === null && d.sessions) {
      try {
        extra = (deps.sessionStates ?? checkoutStateFiles)(worktree);
      } catch (err) {
        return { state: "unknown", detail: `${answer.detail}; session state directory could not be read (${String(err?.code ?? err?.message ?? err).split("\n")[0]})`, driver: path.basename(path.dirname(d.driver)) };
      }
    }
    judged = recordedServers([stateFileOf(worktree, d, deps.exists), ...(extra ?? [])], deps, answer.detail);
  }
  return { ...judged, driver: path.basename(path.dirname(d.driver)) };
}

export function probeServers(worktree, deps) {
  return activeDrivers(worktree, deps).map((d) => {
    const candidate = driverHasCandidateState(worktree, d, deps);
    if (!candidate.needed) return { state: "down", driver: path.basename(path.dirname(d.driver)) };
    const r = deps.exec(process.execPath, [path.join(worktree, d.driver), "status", ...(d.sessions ? ["--all"] : [])], worktree, 60_000);
    return judgeDriverProbe(worktree, d, r, candidate.sessionFiles, deps);
  });
}

async function probeServersAsync(worktree, deps) {
  return Promise.all(
    activeDrivers(worktree, deps).map(async (d) => {
      const candidate = driverHasCandidateState(worktree, d, deps);
      if (!candidate.needed) return { state: "down", driver: path.basename(path.dirname(d.driver)) };
      const r = await runExec(deps, process.execPath, [path.join(worktree, d.driver), "status", ...(d.sessions ? ["--all"] : [])], worktree, 60_000);
      return judgeDriverProbe(worktree, d, r, candidate.sessionFiles, deps);
    })
  );
}

export function recordedServer(stateFile, deps, detail) {
  if (!deps.exists(stateFile)) return { state: "down", detail };
  let record;
  try {
    record = JSON.parse(deps.readFile(stateFile));
  } catch (err) {
    return { state: "unknown", detail: `${detail}; its state file could not be read (${String(err.message).split("\n")[0]})` };
  }
  if (!record?.url || record.pid == null) return { state: "unknown", detail: `${detail}; its state file names no server` };
  if (!deps.pidAlive(record.pid)) return { state: "down", detail, url: record.url, pid: record.pid };
  return { state: "recorded", url: record.url, pid: record.pid, detail };
}

export function recordedServers(stateFiles, deps, detail) {
  const judged = stateFiles.map((file) => recordedServer(file, deps, detail));
  return judged.find((j) => j.state !== "down") ?? judged[0];
}

export function serverRows(results) {
  return results.filter((s) => s.state !== "down");
}

const isCrashDump = (line) => /^\?\? .*\.stackdump"?$/.test(line);

function parseStatusOutput(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const dumps = lines.filter(isCrashDump).map((l) => l.slice(3));
  return { dirty: lines.filter((l) => !l.startsWith("!!")).length - dumps.length, dumps, ignored: lines.filter((l) => l.startsWith("!!")).map((l) => l.slice(3)) };
}

function statusOf(worktree, deps) {
  return parseStatusOutput(gitOrDie(deps, ["status", "--porcelain", "--ignored=matching"], worktree));
}

async function statusOfAsync(worktree, deps) {
  return parseStatusOutput(await gitOrDieAsync(deps, ["status", "--porcelain", "--ignored=matching"], worktree));
}

export function readReflog(text) {
  const entries = text.split(/\r?\n/).filter(Boolean).map((l) => {
    const tab = l.indexOf("\t");
    return { sha: tab < 0 ? l : l.slice(0, tab), msg: tab < 0 ? "" : l.slice(tab + 1) };
  });
  return {
    committed: entries.some((e) => /^(commit|cherry-pick)\b|^merge .*: Merge made by/.test(e.msg)),
    created: entries.some((e) => /^branch: Created from/.test(e.msg)),
  };
}

const CHANGES = ["status", "--porcelain", "--branch", "-z", "--untracked-files=all"];

function parseChanges(out) {
  const records = out.split("\0").slice(1).filter(Boolean);
  const changes = [];
  for (let i = 0; i < records.length; i++) {
    const code = records[i].slice(0, 2);
    const file = records[i].slice(3);
    changes.push({ file, dump: code === "??" && file.endsWith(".stackdump") });
    if (/[RC]/.test(code)) i++;
  }
  return changes;
}

function lastWritten(worktree, out, deps) {
  const changes = parseChanges(out);
  const work = changes.filter((c) => !c.dump);
  const times = (work.length ? work : changes).map((c) => deps.mtimeMs(path.join(worktree, c.file)));
  return times.reduce((latest, at) => (at == null || at < latest ? latest : at), null);
}
const DETACHED_IDLE_MS = 24 * 60 * 60 * 1000;

function staleLockAge(entry, deps) {
  if (entry?.locked !== "initializing") return null;
  try {
    const at = deps.mtimeMs(path.join(gitDirNamedIn(path.resolve(entry.path), deps), "locked"));
    const age = Date.parse(deps.now()) - at;
    return at != null && age > DETACHED_IDLE_MS ? age : null;
  } catch {
    return null;
  }
}

function clearLeftovers(entry, dumps, ctx, deps) {
  const abs = path.resolve(entry.path);
  if (entry.locked && staleLockAge(entry, deps) == null) return `locked (${entry.locked})`;
  if (dumps.length) {
    const st = deps.exec("git", CHANGES, abs);
    if (st.status !== 0) return `git status failed (${st.err || st.out})`;
    for (const { file } of parseChanges(st.out).filter((c) => c.dump)) {
      try {
        deps.removeFile(path.join(abs, file));
      } catch (err) {
        return `its crash dump ${file} could not be deleted (${err.code ?? err.message})`;
      }
    }
  }
  if (!entry.locked) return null;
  const unlock = deps.exec("git", ["worktree", "unlock", abs], ctx.mainRoot);
  return unlock.status === 0 ? null : `git worktree unlock failed (${unlock.err || unlock.out})`;
}

const IN_PROGRESS = ["rebase-merge", "rebase-apply", "BISECT_LOG", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"];
const MAX_HEAD_LOG = 200;

export function detachedHistory(abs, ctx, deps) {
  const facts = { inProgress: [], headLogUnknown: null, headLogOrphans: 0, headIdleMs: null };
  for (const name of IN_PROGRESS) {
    const r = deps.exec("git", ["rev-parse", "--git-path", name], abs);
    if (r.status !== 0 || !r.out) {
      facts.headLogUnknown = `git could not locate its ${name} state (${r.err || r.out || `exit ${r.status}`})`;
      return facts;
    }
    if (deps.exists(path.resolve(abs, r.out))) facts.inProgress.push(name);
  }
  const log = deps.exec("git", ["reflog", "show", "--date=unix", "--format=%H%x09%gd", "HEAD"], abs);
  if (log.status !== 0) {
    facts.headLogUnknown = `its HEAD reflog could not be read (${log.err || log.out || `exit ${log.status}`})`;
    return facts;
  }
  const rows = log.out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [hash, sel] = l.split("\t");
    return [hash, /@\{(\d+)\}$/.exec(sel ?? "")?.[1]];
  });
  const hashes = [...new Set(rows.map((r) => r[0]))];
  const newest = Math.max(...rows.map((r) => Number(r[1])));
  if (!rows.length || !Number.isFinite(newest) || hashes.length > MAX_HEAD_LOG) {
    facts.headLogUnknown = rows.length ? "its HEAD reflog is too long or unreadable to check" : "its HEAD reflog is empty, so when it was last used cannot be told";
    return facts;
  }
  facts.headIdleMs = Date.parse(deps.now()) - newest * 1000;
  const own = deps.exec("git", ["for-each-ref", "--format=%(objectname)", "refs/worktree", "refs/bisect", "refs/rewritten"], abs);
  if (own.status !== 0) {
    facts.headLogUnknown = `its per-worktree refs could not be read (${own.err || own.out || `exit ${own.status}`})`;
    return facts;
  }
  const held = [...new Set([...hashes, ...own.out.split(/\r?\n/).filter(Boolean)])];
  const alone = deps.exec("git", ["rev-list", "--count", ...held, "--not", "refs/remotes/origin/main", "--branches", "--remotes", "--tags"], ctx.mainRoot);
  if (alone.status !== 0) facts.headLogUnknown = `whether its HEAD reflog holds commits nothing else reaches could not be read (${alone.err || alone.out})`;
  else facts.headLogOrphans = Number(alone.out);
  return facts;
}

async function detachedHistoryAsync(abs, ctx, deps) {
  const facts = { inProgress: [], headLogUnknown: null, headLogOrphans: 0, headIdleMs: null };
  for (const name of IN_PROGRESS) {
    const r = await runExec(deps, "git", ["rev-parse", "--git-path", name], abs);
    if (r.status !== 0 || !r.out) {
      facts.headLogUnknown = `git could not locate its ${name} state (${r.err || r.out || `exit ${r.status}`})`;
      return facts;
    }
    if (deps.exists(path.resolve(abs, r.out))) facts.inProgress.push(name);
  }
  const [log, own] = await Promise.all([
    runExec(deps, "git", ["reflog", "show", "--date=unix", "--format=%H%x09%gd", "HEAD"], abs),
    runExec(deps, "git", ["for-each-ref", "--format=%(objectname)", "refs/worktree", "refs/bisect", "refs/rewritten"], abs),
  ]);
  if (log.status !== 0) {
    facts.headLogUnknown = `its HEAD reflog could not be read (${log.err || log.out || `exit ${log.status}`})`;
    return facts;
  }
  const rows = log.out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [hash, sel] = l.split("\t");
    return [hash, /@\{(\d+)\}$/.exec(sel ?? "")?.[1]];
  });
  const hashes = [...new Set(rows.map((r) => r[0]))];
  const newest = Math.max(...rows.map((r) => Number(r[1])));
  if (!rows.length || !Number.isFinite(newest) || hashes.length > MAX_HEAD_LOG) {
    facts.headLogUnknown = rows.length ? "its HEAD reflog is too long or unreadable to check" : "its HEAD reflog is empty, so when it was last used cannot be told";
    return facts;
  }
  facts.headIdleMs = Date.parse(deps.now()) - newest * 1000;
  if (own.status !== 0) {
    facts.headLogUnknown = `its per-worktree refs could not be read (${own.err || own.out || `exit ${own.status}`})`;
    return facts;
  }
  const held = [...new Set([...hashes, ...own.out.split(/\r?\n/).filter(Boolean)])];
  const alone = await runExec(deps, "git", ["rev-list", "--count", ...held, "--not", "refs/remotes/origin/main", "--branches", "--remotes", "--tags"], ctx.mainRoot);
  if (alone.status !== 0) facts.headLogUnknown = `whether its HEAD reflog holds commits nothing else reaches could not be read (${alone.err || alone.out})`;
  else facts.headLogOrphans = Number(alone.out);
  return facts;
}

export function gatherFacts(entry, ctx, deps) {
  const abs = path.resolve(entry.path);
  const facts = {
    isMain: samePath(abs, ctx.mainRoot),
    isDefault: false,
    outside: outsideReason(entry, ctx, deps),
    reserved: Boolean(reservedReason(abs, ctx, deps)),
    holding: heldReason(nestingOf(abs, ctx.nestingInventory ?? ctx.worktreeInventory ?? worktreeInventory(ctx, deps), deps)),
    elsewhere: null,
    missing: !deps.exists(abs),
    probeLeft: false,
    unborn: /^0+$/.test(entry.head ?? ""),
    staleLockMs: null,
    dirty: 0,
    dumps: [],
    changedAt: null,
    closedPr: null,
    ignored: [],
    ownCommits: 0,
    unpushed: 0,
    remoteExists: false,
    remoteAhead: 0,
    mergedPr: null,
    headIdleMs: null,
    headOnMain: false,
    onFirstParent: false,
    committed: false,
    created: false,
    servers: [],
    users: [],
  };
  facts.isDefault = !facts.isMain && Boolean(entry.branch) && ctx.defaultBranches.has(entry.branch);
  facts.probeLeft = facts.missing && deps.exists(`${abs}${PROBE_SUFFIX}`);
  Object.assign(facts, facts.missing ? ctx.moved?.get(norm(abs)) : null);
  if (facts.isMain || facts.isDefault || entry.prunable || facts.missing) return facts;
  facts.elsewhere = elsewhereReason(abs, ctx, deps);
  if (facts.elsewhere) return facts;
  facts.staleLockMs = staleLockAge(entry, deps);
  if (entry.detached || facts.unborn) {
    facts.headOnMain = !facts.unborn && deps.exec("git", ["merge-base", "--is-ancestor", entry.head, "refs/remotes/origin/main"], ctx.mainRoot).status === 0;
    if (facts.headOnMain) Object.assign(facts, detachedHistory(abs, ctx, deps));
    Object.assign(facts, statusOf(abs, deps));
    facts.servers = probeServers(abs, deps);
    facts.users = ctx.processes.ok ? usersOf(abs, ctx.processes.list, deps.pid()) : null;
    return facts;
  }
  Object.assign(facts, statusOf(abs, deps));
  const ref = `refs/heads/${entry.branch}`;
  const remoteRef = `refs/remotes/origin/${entry.branch}`;
  facts.remoteExists = deps.exec("git", ["rev-parse", "--verify", "-q", remoteRef], ctx.mainRoot).status === 0;
  facts.ownCommits = Number(gitOrDie(deps, ["rev-list", "--count", ref, "^refs/remotes/origin/main"], ctx.mainRoot));
  facts.unpushed = facts.remoteExists
    ? Number(gitOrDie(deps, ["rev-list", "--count", ref, "^refs/remotes/origin/main", `^${remoteRef}`], ctx.mainRoot))
    : facts.ownCommits;
  facts.remoteAhead = facts.remoteExists ? Number(gitOrDie(deps, ["rev-list", "--count", remoteRef, "^refs/remotes/origin/main"], ctx.mainRoot)) : 0;
  facts.mergedPr = facts.ownCommits > 0 ? mergedPullRequest(entry.branch, entry.head, ctx, deps) : null;
  facts.onFirstParent = ctx.firstParent.has(entry.head);
  const reflog = deps.exec("git", ["reflog", "show", "--format=%H%x09%gs", ref], ctx.mainRoot);
  Object.assign(facts, readReflog(reflog.status === 0 ? reflog.out : ""));
  if (!facts.committed && facts.dirty === 0) facts.headIdleMs = headIdle(abs, deps);
  if (facts.dirty > 0) facts.closedPr = latestClosed(closedPulls(entry.branch, ctx, deps));
  if (facts.closedPr) facts.changedAt = lastWritten(abs, gitOrDie(deps, CHANGES, abs), deps);
  facts.servers = probeServers(abs, deps);
  facts.users = ctx.processes.ok ? usersOf(abs, ctx.processes.list, deps.pid()) : null;
  return facts;
}

async function gatherFactsAsync(entry, ctx, deps) {
  const abs = path.resolve(entry.path);
  const facts = {
    isMain: samePath(abs, ctx.mainRoot),
    isDefault: false,
    outside: outsideReason(entry, ctx, deps),
    reserved: Boolean(reservedReason(abs, ctx, deps)),
    holding: heldReason(nestingOf(abs, ctx.nestingInventory ?? ctx.worktreeInventory ?? worktreeInventory(ctx, deps), deps)),
    elsewhere: null,
    missing: !deps.exists(abs),
    probeLeft: false,
    unborn: /^0+$/.test(entry.head ?? ""),
    staleLockMs: null,
    dirty: 0,
    dumps: [],
    changedAt: null,
    closedPr: null,
    ignored: [],
    ownCommits: 0,
    unpushed: 0,
    remoteExists: false,
    remoteAhead: 0,
    mergedPr: null,
    headIdleMs: null,
    headOnMain: false,
    onFirstParent: false,
    committed: false,
    created: false,
    servers: [],
    users: [],
  };
  facts.isDefault = !facts.isMain && Boolean(entry.branch) && ctx.defaultBranches.has(entry.branch);
  facts.probeLeft = facts.missing && deps.exists(`${abs}${PROBE_SUFFIX}`);
  Object.assign(facts, facts.missing ? ctx.moved?.get(norm(abs)) : null);
  if (facts.isMain || facts.isDefault || entry.prunable || facts.missing) return facts;
  facts.elsewhere = elsewhereReason(abs, ctx, deps);
  if (facts.elsewhere) return facts;
  facts.staleLockMs = staleLockAge(entry, deps);
  if (entry.detached || facts.unborn) {
    facts.headOnMain = !facts.unborn && (await runExec(deps, "git", ["merge-base", "--is-ancestor", entry.head, "refs/remotes/origin/main"], ctx.mainRoot)).status === 0;
    const [history, status, servers] = await Promise.all([facts.headOnMain ? detachedHistoryAsync(abs, ctx, deps) : null, statusOfAsync(abs, deps), probeServersAsync(abs, deps)]);
    Object.assign(facts, history, status);
    facts.servers = servers;
    facts.users = ctx.processes.ok ? usersOf(abs, ctx.processes.list, deps.pid()) : null;
    return facts;
  }
  const ref = `refs/heads/${entry.branch}`;
  const remoteRef = `refs/remotes/origin/${entry.branch}`;
  const [status, remoteCheck, ownStr, reflog, servers] = await Promise.all([
    statusOfAsync(abs, deps),
    runExec(deps, "git", ["rev-parse", "--verify", "-q", remoteRef], ctx.mainRoot),
    gitOrDieAsync(deps, ["rev-list", "--count", ref, "^refs/remotes/origin/main"], ctx.mainRoot),
    runExec(deps, "git", ["reflog", "show", "--format=%H%x09%gs", ref], ctx.mainRoot),
    probeServersAsync(abs, deps),
  ]);
  Object.assign(facts, status);
  facts.remoteExists = remoteCheck.status === 0;
  facts.ownCommits = Number(ownStr);
  facts.onFirstParent = ctx.firstParent.has(entry.head);
  Object.assign(facts, readReflog(reflog.status === 0 ? reflog.out : ""));
  const [unpushedStr, remoteAheadStr, mergedPr, idleMs, closedPr] = await Promise.all([
    facts.remoteExists ? gitOrDieAsync(deps, ["rev-list", "--count", ref, "^refs/remotes/origin/main", `^${remoteRef}`], ctx.mainRoot) : Promise.resolve(null),
    facts.remoteExists ? gitOrDieAsync(deps, ["rev-list", "--count", remoteRef, "^refs/remotes/origin/main"], ctx.mainRoot) : Promise.resolve("0"),
    facts.ownCommits > 0 ? mergedPullRequestAsync(entry.branch, entry.head, ctx, deps) : Promise.resolve(null),
    !facts.committed && facts.dirty === 0 ? headIdleAsync(abs, deps) : Promise.resolve(null),
    facts.dirty > 0 ? closedPullRequestAsync(entry.branch, ctx, deps) : Promise.resolve(null),
  ]);
  facts.unpushed = facts.remoteExists ? Number(unpushedStr) : facts.ownCommits;
  facts.remoteAhead = Number(remoteAheadStr);
  facts.mergedPr = mergedPr;
  facts.headIdleMs = idleMs;
  facts.closedPr = closedPr;
  facts.changedAt = closedPr ? lastWritten(abs, await gitOrDieAsync(deps, CHANGES, abs), deps) : null;
  facts.servers = servers;
  facts.users = ctx.processes.ok ? usersOf(abs, ctx.processes.list, deps.pid()) : null;
  return facts;
}

export function strayDirs(entries, root, listDirs, emptied = []) {
  const registered = entries.map((e) => path.resolve(e.path));
  const known = (p) => registered.some((r) => samePath(r, p));
  const holds = (p) => registered.some((r) => isUnder(r, p));
  const strays = [];
  for (const name of listDirs(root)) {
    const p = path.join(root, name);
    if (known(p)) continue;
    if (!holds(p) && !emptied.some((e) => samePath(e, p))) {
      strays.push(p);
      continue;
    }
    for (const sub of listDirs(p)) {
      const q = path.join(p, sub);
      if (!known(q) && !holds(q)) strays.push(q);
    }
  }
  return strays;
}

function typeFolders(entries, root, listDirs) {
  const registered = entries.map((e) => path.resolve(e.path));
  return listDirs(root).map((name) => path.join(root, name)).filter((p) => !registered.some((r) => samePath(r, p)) && registered.some((r) => isUnder(r, p)));
}

function emptiedTypeFolders(entries, log, ctx, deps) {
  const removed = parseLog(log).rows.filter((r) => r.path && r.decision === "removed" && r.worktree).map((r) => path.resolve(r.path));
  const worktrees = ownWorktreesOf(entries, log);
  const readEntries = deps.readEntries ?? liveDeps.readEntries;
  return deps.listDirs(ctx.root).map((name) => path.join(ctx.root, name)).filter((p) => {
    if (!removed.some((r) => isUnder(r, p)) || worktrees.some((w) => samePath(w, p)) || entries.some((e) => isUnder(e.path, p))) return false;
    const nesting = nestingIn(p, ctx, deps, false);
    if (nesting.around || itselfReason(p, ctx, deps, false, nesting)) return false;
    try {
      return readEntries(p).every((entry) => entry.isFile() || entry.isDirectory());
    } catch {
      return false;
    }
  });
}

const PROBE_SUFFIX = ".removing";

const parseLog = (log) => {
  if (log && typeof log === "object" && Array.isArray(log.rows)) return log;
  return { rows: readLogRows(typeof log === "string" ? log : ""), unfinishedPath: null, unfinishedBranch: null };
};

const unfinished = (log, key) => {
  const snap = parseLog(log);
  const slot = key === "path" ? "unfinishedPath" : "unfinishedBranch";
  if (snap[slot]) return snap[slot];
  const last = new Map();
  for (const r of snap.rows) if (r.decision && !r.unfinished && r.path && (key === "path" || r.branch)) last.set(key === "path" ? norm(r.path) : r.branch, r);
  return (snap[slot] = [...last.values()].filter((r) => r.decision === "failed" || r.decision === "removing"));
};
export const unfinishedRemovals = (log) => unfinished(log, "path");
export const strandedBranches = (log) => unfinished(log, "branch");

const worktreeLeftovers = (log, ctx, deps) => unfinishedRemovals(log).filter((r) => r.worktree && r.dir).map((r) => ({ ...r, row: r, at: [r.path, `${r.path}${PROBE_SUFFIX}`].find((p) => r.dir === deps.dirIdentity(p)) })).filter((r) => r.at && !reservedReason(r.at, ctx, deps));
const ownLeftovers = (entries, strays, ctx, log, deps) => worktreeLeftovers(log, ctx, deps).map((r) => path.resolve(r.at)).filter((p) => !entries.some((e) => samePath(e.path, p)) && !strays.some((s) => samePath(s, p) || isUnder(p, s)));

function ownWorktreesOf(entries, log) {
  const paths = new Map(entries.map((e) => [norm(e.path), path.resolve(e.path)]));
  for (const r of parseLog(log).rows) for (const p of r.pruned ?? (r.worktree ? [r.path] : [])) paths.set(norm(p), path.resolve(p));
  return [...paths.values()];
}

const goingOn = (r, ctx) => Boolean(r.decision === "removing" && ctx?.running && r.at >= ctx.running.at);
const unfinishedWhat = (r, ctx, object = " it") => goingOn(r, ctx) ? `the --apply run of pid ${ctx.running.pid} is removing${object} now (${r.why}); leave it to that run` : `the --apply run at ${r.at} ${r.decision === "removing" ? `was removing${object} when that run stopped (${r.why})` : `failed to remove${object} (${r.why})`}`;
const unfinishedNote = (r, log, deps, ctx, object) => {
  const branch = r.branch ?? strandedBranches(log).find((s) => samePath(s.path, r.path))?.branch;
  const branchStays = branch && deps.exec("git", ["rev-parse", "--verify", "-q", `refs/heads/${branch}`], ctx.mainRoot).status === 0;
  return `${unfinishedWhat(r, ctx, object)}${branchStays && !goingOn(r, ctx) ? `; its branch ${branch} is still local` : ""}`;
};

const began = (row) => row.since ?? row.at;

export function killedRemoval(entry, ctx, deps, log) {
  const abs = path.resolve(entry.path);
  const row = unfinishedRemovals(log).find((r) => samePath(r.path, abs));
  if (row?.decision !== "removing" || !row.worktree || !row.dir || goingOn(row, ctx) || row.dir !== deps.dirIdentity(abs)) return null;
  const link = gitLinkOf(abs, ctx, deps);
  if (link.why) return null;
  const records = recordsOf(ctx);
  const isIts = (gitDir) => {
    try {
      return samePath(recordedPath(gitDir, deps), abs);
    } catch {
      return false;
    }
  };
  const [gitDir, second] = link.ours ? [gitDirNamedIn(abs, deps)] : deps.listDirs(records).map((name) => path.join(records, name)).filter(isIts);
  if (!gitDir || second || (link.ours && isWhole(abs, gitDir, deps))) return null;
  return { since: began(row), deps: killedTreeView(abs, gitDir, deps, runExec) };
}

const killedRests = (entries, ctx, log, deps) => worktreeLeftovers(log, ctx, deps).filter((r) => r.decision === "removing" && samePath(r.at, r.path) && !goingOn(r.row, ctx) && !entries.some((e) => samePath(e.path, r.at)) && (!deps.exists(path.join(r.at, ".git")) || namesDroppedRecord(r.at, ctx, deps)));

function holdsOnly(dir, rests, deps) {
  try {
    const items = (deps.readEntries ?? liveDeps.readEntries)(dir);
    return items.length > 0 && items.every((item) => {
      const p = path.join(dir, item.name);
      return item.isDirectory() && (rests.some((r) => samePath(r.at, p)) || (rests.some((r) => isUnder(r.at, p)) && holdsOnly(p, rests, deps)));
    });
  } catch {
    return false;
  }
}

async function writtenReason(abs, since, deps, { stop, failed = false } = {}) {
  const left = failed ? `it is what a removal that stopped at ${since} left` : `it is what the --apply run at ${since} left when it was stopped`;
  try {
    const file = await deps.writtenSince(abs, Date.parse(since), stop);
    return file ? `${left}, and ${path.relative(abs, file)} in it was written after that; move out what is worth keeping, then delete the rest by hand` : null;
  } catch (err) {
    return `${left}, and whether a file in it was written after that could not be read (${err.code ?? err.message}); left for a person`;
  }
}

export function strayReason(p, entries, log, deps, ctx) {
  log = parseLog(log);
  const rel = (q) => path.relative(path.dirname(ctx.mainRoot), q);
  const base = p.endsWith(PROBE_SUFFIX) ? p.slice(0, -PROBE_SUFFIX.length) : null;
  if (base && entries.some((e) => samePath(e.path, base))) {
    return deps.exists(base)
      ? `not a registered worktree, named like the probe of ${rel(base)}, which is registered and present; check it before deleting it by hand`
      : `the worktree ${rel(base)}, renamed by an interrupted run's probe and not renamed back; rename it back by hand, and do not run \`git worktree prune\`, which would drop the record it points at`;
  }
  const moved = [...(ctx.moved?.values() ?? [])].find((m) => samePath(m.movedTo, p) || isUnder(m.movedTo, p));
  if (moved) return `${samePath(moved.movedTo, p) ? "" : `not a registered worktree; ${rel(moved.movedTo)} in it is `}the worktree ${rel(moved.from)}, moved here by hand; move it back, and do not run \`git worktree prune\`, which would drop the record it points at`;
  const own = unfinishedRemovals(log).filter((r) => [p, base].some((q) => q && samePath(r.path, q)));
  if (own.length) return `not a registered worktree; ${unfinishedNote(own.at(-1), log, deps, ctx)}`;
  const held = unfinishedRemovals(log).filter((r) => isUnder(r.path, p));
  if (held.length) return `not a registered worktree; it holds ${held.map((r) => `${rel(r.path)}, which ${unfinishedNote(r, log, deps, ctx, "")}`).join("; and ")}`;
  return "not a registered worktree, which is what an interrupted removal or add leaves behind; check it, then `--apply --root <main> --remove <path>` deletes it";
}

export function readLogRows(text) {
  if (text && typeof text === "object" && Array.isArray(text.rows)) return text.rows;
  const rows = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
    }
  }
  return rows;
}

export function formatBytes(bytes) {
  if (bytes == null) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

const sizeCell = (size, note) => (size == null && note != null ? "not read" : formatBytes(size));

const FINISH_BY_NAME = "once nothing holds it, `--apply --root <main> --remove <path>` deletes it";

const bytesUnder = async (dir, deps) => (await deps.scan(dir)).bytes;

function registration(abs, ctx, deps) {
  const r = deps.exec("git", ["worktree", "list", "--porcelain"], ctx.mainRoot);
  if (r.status !== 0) return { known: false, err: r.err || r.out || `exit ${r.status}` };
  return { known: true, registered: parseWorktreeList(r.out).some((e) => samePath(e.path, abs)) };
}

// workaround(git): on Windows `git worktree remove` deletes entries before a held one and drops its record before reporting the failure (seen with Git 2.56.0.windows.4)
async function probeHeld(abs, deps) {
  const kept = (note) => ({ outcome: "kept", note, remaining: null });
  const failed = (note, remaining) => ({ outcome: "failed", note, remaining });
  const probe = `${abs}${PROBE_SUFFIX}`;
  if (deps.exists(probe)) return kept(`${probe} already exists, which is what an interrupted run leaves beside a worktree; check it and rename it back or delete it by hand, then run again`);
  try {
    deps.rename(abs, probe);
  } catch (err) {
    return kept(`the directory could not be renamed (${err.code ?? err.message}), which on Windows happens while a process has a file open or its current directory inside it; no process names the path, so find what has a file open in it (an editor, an indexer, a shell) and run again`);
  }
  try {
    deps.rename(probe, abs);
  } catch (err) {
    return failed(`the directory was renamed to ${probe} to test whether a process holds it and could not be renamed back (${err.code ?? err.message}); rename it back by hand`, await bytesUnder(probe, deps));
  }
  return null;
}

async function removeDirect(abs, deps) {
  try {
    deps.removeDir(abs);
  } catch {
  }
  return deps.exists(abs) ? bytesUnder(abs, deps) : null;
}

async function clearLeft(abs, deps, notes, afterHand) {
  if (!deps.exists(abs)) return null;
  let unlinked = 0;
  let stopped = "";
  try {
    unlinked = deps.unlinkLinks(abs);
    deps.removeDir(abs);
  } catch (err) {
    stopped = ` (${err.code ?? err.message})`;
  }
  const since = deps.now();
  if (!deps.exists(abs)) {
    notes.push(`git worktree remove reported success but left the directory${unlinked ? ` with ${n(unlinked, "link")} in it; ${unlinked === 1 ? "it was" : "they were"} unlinked, targets untouched, and the directory` : ", which"} was removed directly`);
    return null;
  }
  const scan = await deps.scan(abs);
  const { bytes, links } = scan;
  const linksLeft = links.length ? ` and ${n(links.length, "link")} (${listSome(links.map((l) => path.relative(abs, l.link)), 3)})` : "";
  return { outcome: "failed", note: `git worktree remove reported success but left ${abs}, which is no longer a worktree, and removing the rest stopped${stopped}; ${formatBytes(bytes)}${linksLeft} remain there${scan.unreadable.length ? `, and ${unreadIn(scan, abs)}` : ""}; ${FINISH_BY_NAME}${afterHand}`, remaining: scan.unreadable.length ? null : bytes, dropped: true, since };
}

const gitWorktreeRemove = (abs, ctx, deps) => deps.exec("git", ["-c", "core.longpaths=true", "worktree", "remove", abs], ctx.mainRoot);

function dropRecord(abs, ctx, deps, notes) {
  if (registration(abs, ctx, deps).registered === false) return;
  const again = gitWorktreeRemove(abs, ctx, deps);
  if (again.status !== 0) notes.push(`its record could not be dropped (${again.err || again.out}); \`git worktree prune\` drops it`);
}

async function removeKilledTree(abs, since, ctx, deps, notes) {
  const st = deps.exec("git", ["status", "--porcelain"], abs);
  const dirty = st.status === 0 ? parseStatusOutput(st.out).dirty : null;
  if (dirty !== 0) return { outcome: "kept", note: `changed since it was classified: ${dirty === null ? `git status failed (${st.err || st.out})` : `uncommitted changes (${n(dirty, "file")})`}; nothing more was touched`, remaining: null };
  let stopped = "";
  try {
    deps.unlinkLinks(abs);
    deps.removeDir(abs);
  } catch (err) {
    stopped = ` (${err.code ?? err.message})`;
  }
  if (deps.exists(abs)) {
    const left = await bytesUnder(abs, deps);
    return { outcome: "failed", note: `the removal the --apply run at ${since} was stopped in could not be finished${stopped}; ${formatBytes(left)} remain there; once nothing holds it, the next --apply finishes it`, remaining: left };
  }
  dropRecord(abs, ctx, deps, notes);
  notes.push(`finished the removal the --apply run at ${since} was stopped in`);
  return null;
}

async function gitRemoveTree(abs, ctx, deps, notes, afterHand) {
  const kept = (note) => ({ outcome: "kept", note, remaining: null });
  const failed = (note, remaining) => ({ outcome: "failed", note, remaining });
  const rm = gitWorktreeRemove(abs, ctx, deps);
  const since = deps.now();
  if (rm.status === 0) return clearLeft(abs, deps, notes, afterHand);
  const gitErr = rm.err || rm.out;
  if (!deps.exists(abs)) notes.push(`git worktree remove reported an error but the directory is gone (${gitErr})`);
  else {
    const reg = registration(abs, ctx, deps);
    if (!reg.known) return { ...failed(`git worktree remove failed (${gitErr}) and whether git still holds its record could not be read (git worktree list failed: ${reg.err}); nothing more was touched; check the directory and \`git worktree list\` by hand${afterHand ? "; the branch stays until then" : ""}`, await bytesUnder(abs, deps)), since };
    if (reg.registered) {
      return kept(`git worktree remove refused (${gitErr}) and kept its record; nothing more was touched`);
    }
    const remaining = await bytesUnder(abs, deps);
    return { ...failed(`git worktree remove stopped part-way (${gitErr}) and dropped its record, so ${abs} is no longer a worktree; ${formatBytes(remaining)} remain there and nothing more was removed; ${FINISH_BY_NAME}${afterHand}`, remaining), dropped: true, since };
  }
  dropRecord(abs, ctx, deps, notes);
  return null;
}

function removeEmptyParent(abs, folder, ctx, deps, notes) {
  const parent = path.dirname(abs);
  if (!folder || !deps.isEmptyDir(parent) || deps.isLink(parent) || !isWithin(parent, folder, deps)) return;
  const nesting = nestingOf(abs, worktreeInventory(ctx, deps), deps);
  if (nesting.unknown || nesting.around) return;
  const rel = `${path.relative(folder, parent)}${path.sep}`;
  try {
    deps.removeEmptyDir(parent);
    notes.push(`removed the empty ${rel}`);
  } catch (err) {
    notes.push(`the empty ${rel} could not be removed (${err.code ?? err.message})`);
  }
}

export async function removeWorktree(entry, ctx, deps, { mergedPr = null, starting = () => {} } = {}) {
  if (entry.killed) deps = entry.killed.deps;
  const abs = path.resolve(entry.path);
  const kept = (note) => ({ outcome: "kept", note, remaining: null });
  const failed = (note, remaining) => ({ outcome: "failed", note, remaining });
  const outside = outsideReason(entry, ctx, deps);
  if (outside) return kept(`refusing to touch it: ${outside}`);
  if (entry.branch && ctx.defaultBranches.has(entry.branch)) return kept(`refusing to touch the default branch ${entry.branch}`);
  const elsewhere = elsewhereReason(abs, ctx, deps);
  if (elsewhere) return kept(`changed since it was classified: ${elsewhere}; the tree is untouched`);
  const st = deps.exec("git", ["status", "--porcelain"], abs);
  if (st.status !== 0) return kept(`git status failed since it was classified (${st.err || st.out}); the tree is untouched`);
  const { dirty, dumps } = parseStatusOutput(st.out);
  if (dirty > 0) return kept(`changed since it was classified: uncommitted changes (${n(dirty, "file")}); the tree is untouched`);
  const ref = `refs/heads/${entry.branch}`;
  const head = deps.exec("git", ["symbolic-ref", "-q", "HEAD"], abs);
  if (entry.detached) {
    if (head.status === 0) return kept(`changed since it was classified: now on ${head.out.replace(/^refs\/heads\//, "")}; the tree is untouched`);
    const tip = deps.exec("git", ["rev-parse", "HEAD"], abs);
    if (tip.status !== 0 || tip.out !== entry.head) return kept(`changed since it was classified: HEAD is ${tip.status === 0 ? tip.out : tip.err || tip.out}; the tree is untouched`);
    const onMain = deps.exec("git", ["merge-base", "--is-ancestor", tip.out, "refs/remotes/origin/main"], ctx.mainRoot);
    if (onMain.status !== 0) return kept("changed since it was classified: its commit is not on origin/main; the tree is untouched");
    const why = detachedKeeps(detachedHistory(abs, ctx, deps));
    if (why.length) return kept(`changed since it was classified: ${why.join("; ")}; the tree is untouched`);
  } else {
    if (head.status !== 0 || head.out !== ref) return kept(`changed since it was classified: ${head.status === 0 && head.out ? `now on ${head.out.replace(/^refs\/heads\//, "")}` : "detached head"}; the tree is untouched`);
    const own = deps.exec("git", ["rev-list", "--count", ref, "^refs/remotes/origin/main"], ctx.mainRoot);
    if (own.status !== 0 || (Number(own.out) > 0 && !mergedPr)) return kept(`changed since it was classified: ${own.status === 0 ? `${n(Number(own.out), "commit")} not on origin/main` : own.err || own.out}; the tree is untouched`);
    if (Number(own.out) > 0) {
      const tip = tryExec(deps, "git", ["rev-parse", ref], ctx.mainRoot);
      const still = tip.status === 0 && tip.out === entry.head ? mergedPullRequest(entry.branch, tip.out, ctx, deps, { fresh: true }) : null;
      if (still?.number !== mergedPr.number) return kept(`changed since it was classified: ${n(Number(own.out), "commit")} not on origin/main and the tip is no longer the head pull request #${mergedPr.number} merged; the tree is untouched`);
    }
  }
  const changed = changedReason(abs, entry, ctx, deps);
  if (changed) return kept(`changed since it was classified: ${changed}; the tree is untouched`);
  const written = entry.killed ? await writtenReason(abs, entry.killed.since, deps) : null;
  if (written) return kept(`changed since it was classified: ${written}; the tree is untouched`);
  starting();
  const held = await probeHeld(abs, deps);
  if (held) return held;
  const uncleared = clearLeftovers(entry, dumps, ctx, deps);
  if (uncleared) return kept(`${uncleared}; nothing else in the tree was touched`);
  const notes = [];
  const stopped = entry.killed ? await removeKilledTree(abs, entry.killed.since, ctx, deps, notes) : await gitRemoveTree(abs, ctx, deps, notes, entry.detached ? "" : `, then \`git branch -D ${entry.branch}\`; the branch stays until then`);
  if (stopped) return stopped;
  const del = entry.detached ? { status: 0 } : deps.exec("git", ["branch", "-D", entry.branch], ctx.mainRoot);
  if (del.status !== 0) return failed(`the directory is gone; git branch -D ${entry.branch} failed (${del.err || del.out}), so delete the branch by hand${notes.length ? `; ${notes.join("; ")}` : ""}`, 0);
  removeEmptyParent(abs, typeFolder(entry, ctx), ctx, deps, notes);
  return { outcome: "removed", note: notes.join("; "), remaining: 0 };
}

function movedWorktrees(entries, ctx, deps) {
  const moved = new Map();
  const unread = [];
  const gone = entries.filter((e) => !deps.exists(path.resolve(e.path)));
  if (!gone.length) return { moved, unread };
  const listed = entries.filter((e) => !gone.includes(e)).map((e) => path.resolve(e.path));
  const known = new Set(listed.map(norm));
  const unreadable = (at, err) => {
    if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(err.code)) unread.push(`${at}: ${err.code ?? err.message}`);
  };
  const under = (dir, depth, failed = unreadable) => deps.listDirs(dir, (err) => failed(dir, err)).filter((name) => ![".git", "node_modules"].includes(name.toLowerCase())).map((name) => path.join(dir, name)).filter((p) => !known.has(norm(p))).flatMap((p) => [p, ...(depth > 1 ? under(p, depth - 1, failed) : [])]);
  const inside = listed.flatMap((p) => [...under(p, 2), ...under(path.join(p, ".claude", "worktrees"), 2)]);
  const searched = new Set([...listed, ...under(ctx.root, 3), ...inside]);
  const beside = gone.flatMap((e) => under(path.dirname(path.resolve(e.path)), 1, () => {}));
  const records = recordsOf(ctx);
  for (const at of new Set([...searched, ...beside])) {
    if (samePath(at, ctx.mainRoot)) continue;
    try {
      const gitDir = gitDirNamedIn(at, deps);
      if (!gitDir || !isRecordOf(gitDir, records, deps)) continue;
      const from = recordedPath(gitDir, deps);
      if (samePath(from, at) || samePath(at, `${from}${PROBE_SUFFIX}`) || !gone.some((e) => samePath(e.path, from))) continue;
      moved.set(norm(from), { from, movedTo: at });
    } catch (err) {
      if (searched.has(at)) unreadable(at, err);
    }
  }
  return { moved, unread };
}

function deadRecords(entries, ctx, deps) {
  if (!entries.some((e) => e.prunable)) return { dead: [] };
  const inventory = registeredWorktrees(ctx, deps);
  if (inventory.reason) return { dead: [], waiting: inventory.reason };
  const dead = inventory.entries.filter((e) => e.prunable);
  if (!dead.length) return { dead };
  const probe = dead.find((e) => deps.exists(`${path.resolve(e.path)}${PROBE_SUFFIX}`));
  if (probe) return { dead: [], waiting: `${path.resolve(probe.path)}${PROBE_SUFFIX} is beside a dead record, which is what an interrupted run's probe leaves; rename it back by hand first, since pruning would drop the record it points at` };
  const uncertain = [];
  const extant = dead.filter((e) => {
    const abs = path.resolve(e.path);
    if (!deps.lstat) return deps.exists(abs);
    try { deps.lstat(abs); return true; }
    catch (err) {
      if (err.code !== "ENOENT") uncertain.push(`${abs}: ${err.code ?? err.message}`);
      return false;
    }
  });
  if (uncertain.length) return { dead: [], waiting: `worktree ownership could not be inspected: ${uncertain.join(", ")}` };
  if (extant.length) return { dead: [], waiting: `protected extant worktree ownership: ${extant.map((e) => path.resolve(e.path)).join(", ")}; repair the missing Git marker before pruning` };
  const twice = inventory.entries.find((e, i) => inventory.entries.some((other, j) => j > i && samePath(other.path, e.path)));
  if (twice) return { dead: [], waiting: `git lists ${path.resolve(twice.path)} more than once, and pruning would drop one of those records, perhaps the one that directory uses; left for a person` };
  const { moved, unread } = movedWorktrees(inventory.entries, ctx, deps);
  if (unread.length) return { dead: [], waiting: `whether a directory belongs to a dead record could not be read: ${unread.join(", ")}` };
  const first = [...moved.values()].find((m) => dead.some((e) => samePath(e.path, m.from)));
  if (first) return { dead: [], waiting: `${first.movedTo} is the directory of the dead record ${first.from}; move it back by hand first, since pruning would drop the record it points at` };
  return { dead };
}

function pruneDeadRecords(entries, ctx, deps) {
  const { dead, waiting } = deadRecords(entries, ctx, deps);
  if (waiting || !dead.length) return { pruned: [], waiting };
  const r = deps.exec("git", ["worktree", "prune"], ctx.mainRoot);
  if (r.status !== 0) return { pruned: [], waiting: `git worktree prune failed (${r.err || r.out})` };
  return { pruned: dead.map((e) => path.resolve(e.path)) };
}

async function scratchFolder(abs, ctx, deps, entries) {
  ctx.ticketStates ??= new Map();
  const at = { ...ctx, pointers: runPointers(ctx, deps), ownWorktrees: ownWorktreesOf(entries, deps.readLog(path.join(ctx.mainRoot, ".git", LOG_NAME))) };
  const jobs = ticketFolders(at, deps);
  const around = scratchesToJudge(at, deps, jobs.folders, jobs.folders, null).filter(({ scratch }) => isInside(abs, scratch));
  const item = around.find(({ layout }) => layout !== null) ?? around[0];
  if (!item) return null;
  const refuse = (reason) => ({ reason });
  if (samePath(abs, item.scratch)) return refuse("it is a session's scratch directory itself, and only a folder in it goes by name");
  const link = behindLink(abs, at, deps);
  if (link) return refuse(link);
  if (item.layout === null) return refuse(outsideLayouts(item.scratch));
  if (isGone(abs, deps)) return refuse("it does not exist");
  if (item.dirs.some((dir) => isInside(abs, dir))) return refuse("it is or lies in a writer, launch or resume directory, which a run without --remove removes once its ticket is finished");
  if (!item.others.some((dir) => samePath(abs, dir))) return refuse(`the dry run does not list it as a folder kept in ${item.scratch}; name one that it lists there`);
  const pointed = pointerReason(abs, at.pointers);
  if (pointed) return refuse(pointed);
  const own = scratchKey(abs, at, deps);
  const nested = jobs.folders.flatMap(({ records }) => records.map(({ key }) => key)).filter((key) => key && (isInside(own, key) || isInside(key, own)));
  const waits = [...new Set([item.key, ...nested])].map((key) => scratchWaits(key, jobs, at, deps, () => true)?.why).find(Boolean);
  if (waits) return refuse(`a session may still be using ${item.scratch}: ${waits}`);
  const foreign = foreignOwner(item, at, deps);
  for (const dir of item.dirs) {
    const scan = await deps.scan(dir).catch(() => null);
    const verdict = unlinked(dir, at, deps, () => judgeArtifactDir(dir, item.layout, foreign, scan, true, new Map(), at, deps));
    if (!verdict.remove) return refuse(`a session may still be using ${item.scratch}: ${path.relative(item.scratch, dir)} in it stays (${verdict.reason})`);
  }
  return { reason: null };
}

function inUse(abs, ctx, deps) {
  const holds = [];
  if (!ctx.processes.ok) holds.push("the processes on this machine could not be listed, so whether one is using it is unknown");
  else {
    const mine = ancestorsOf(deps.pid(), ctx.processes.list);
    const users = usersOf(abs, ctx.processes.list, deps.pid()).filter((p) => !(mine.has(p.pid) && RUNS_SCRIPT.test(p.cmd)));
    if (users.length) holds.push(`its path is on the command line of ${listSome(users.map((p) => `pid ${p.pid} (${p.name})`), 2)}`);
  }
  for (const s of serverRows(probeServers(abs, deps))) holds.push(`its ${s.driver ?? "driver"} reports ${s.state === "unknown" ? `an unknown server state (${s.detail})` : `dev servers ${s.state}${s.url ? ` at ${s.url}` : ""}`}; the driver's \`down\` settles it`);
  return holds.length ? `in use: ${holds.join("; ")}` : null;
}

async function removeOne(target, ctx, deps, entries, record, report = null) {
  const log = deps.log;
  const abs = path.resolve(target);
  const rel = path.relative(path.dirname(ctx.mainRoot), abs);
  if (samePath(abs, ctx.mainRoot)) die("that is the main checkout; nothing was touched");
  const entry = entries.find((e) => samePath(e.path, abs));
  const reserved = reservedReason(abs, ctx, deps, { unlessUnrecognised: !entry });
  if (reserved) die(`${rel} is ${reserved}; nothing was touched`);
  const job = [jobRootOf(ctx.mainRoot), filerJobRootOf(ctx.mainRoot)].some((r) => samePath(path.dirname(abs), r));
  const jobLink = job ? behindLink(path.dirname(abs), ctx, deps) : null;
  if (jobLink) die(`${rel}: ${jobLink}; nothing was touched`);
  const inventory = worktreeInventory(ctx, deps);
  const nesting = nestingOf(abs, inventory, deps);
  const inside = nesting.around;
  const dir = deps.dirIdentity(abs);
  const earlier = parseLog(deps.readLog(path.join(ctx.mainRoot, ".git", LOG_NAME)));
  const known = entry ? null : worktreeLeftovers(earlier, ctx, deps).find((r) => samePath(r.at, abs));
  const killed = entry ? killedRemoval(entry, ctx, deps, earlier) : null;
  if (killed) deps = killed.deps;
  const rest = known?.decision === "removing" ? known : null;
  const since = killed?.since ?? (known ? began(known.row) : undefined);
  const shared = sharedReason(abs, Boolean(entry), inventory, deps);
  if (shared) die(`${rel}: ${shared}; nothing was touched`);
  const scratch = isWithin(abs, ctx.root, deps) || entry || inside || known || job ? null : await scratchFolder(abs, ctx, deps, entries);
  if (scratch?.reason) die(`${rel}: ${scratch.reason}; nothing was touched`);
  if (!isWithin(abs, ctx.root, deps) && !entry && !inside && !known && !job && !scratch) die(`${abs} ${isUnder(abs, ctx.root) ? "leads through a link out of" : "is not under"} ${ctx.root}, and neither git nor this tool's log knows it as a worktree of this repository; nothing was touched`);
  if (abs.endsWith(PROBE_SUFFIX) && !job && !scratch) die(`${abs} is the directory an interrupted run's probe renamed; rename it back by hand instead, since removing it would leave the record it points at`);
  if (nesting.unknown) die(`${rel}: ${heldReason(nesting)}; nothing was touched`);
  if (nesting.holds.length) die(`${abs} holds another worktree (${listSome(nesting.holds, 2)}); name that worktree instead`);
  if (inside && !entry && !known) die(`${rel} is inside the worktree ${path.relative(path.dirname(ctx.mainRoot), inside)}; name the worktree itself, since removing part of a tree deletes uncommitted work the status check never sees; nothing was touched`);
  if (entry?.branch && ctx.defaultBranches.has(entry.branch)) die(`${rel} holds the default branch ${entry.branch}, which is never removed; nothing was touched`);
  if (entry?.locked && staleLockAge(entry, deps) == null) die(`${rel} is locked (${entry.locked}); nothing was touched`);
  const moved = entry && !deps.exists(abs) ? movedWorktrees(entries, ctx, deps).moved.get(norm(abs)) : null;
  if (moved) die(`the directory of ${rel} is ${moved.movedTo} now; move it back by hand; nothing was touched`);
  if (!deps.exists(abs)) die(entry ? `${abs} is already gone and git still holds its record; run this without --remove and it prunes the record` : `${abs} does not exist; nothing was touched`);
  if (!entry && deps.isLink(abs)) die(`${rel} is itself a link, and unlinking the links inside it would act on what it points at, wherever that is; remove the link by hand; nothing was touched`);
  if (entry?.prunable && !killed) die(`${rel} is a worktree git can no longer read (${entry.prunable}), so whether it has uncommitted changes cannot be told; check it by hand, then delete it by hand; nothing was touched`);
  const strangeGit = () => !entry && deps.exists(path.join(abs, ".git")) && !((known?.dropped || rest) && namesDroppedRecord(abs, ctx, deps));
  if (strangeGit()) die(`${rel} holds a .git but is not a registered worktree, so whether it has uncommitted changes cannot be told; check it by hand, then delete it by hand; nothing was touched`);
  const live = Boolean(entry);
  const refuseDirty = () => {
    const st = deps.exec("git", ["status", "--porcelain"], abs);
    if (st.status !== 0) die(`git status failed in ${rel} (${st.err || st.out}), so whether it has changes cannot be told; nothing was touched`);
    const { dirty, dumps } = parseStatusOutput(st.out);
    if (dirty > 0) die(`${rel} has uncommitted changes (${n(dirty, "file")}); commit, push or discard them first; nothing was touched`);
    return dumps;
  };
  const owner = entry ?? known;
  const owedBranch = strandedBranches(earlier).find((r) => owner && r.dir === dir && (owner.branch === undefined || r.branch === owner.branch))?.branch;
  let dropped = known?.dropped;
  let stoppedAt = since;
  const logged = (decision, why) => record({ decision, path: abs, branch: decision === "removed" ? owedBranch : rest?.branch, since: decision === "removed" ? undefined : stoppedAt, unfinished: decision === "failed" && (killed || rest) ? true : undefined, ...(live || known ? { worktree: true, dropped: decision === "removed" ? undefined : dropped, dir: decision === "removed" ? undefined : lastingIdentity(abs, deps) } : {}), why });
  if (live) {
    const elsewhere = elsewhereReason(abs, ctx, deps, inventory);
    if (elsewhere) die(`${rel}: ${elsewhere}; nothing was touched`);
    refuseDirty();
  }
  if (!dir) die(`${rel} could not be read as a directory; nothing was touched`);
  const used = inUse(abs, ctx, deps);
  if (used) die(`${rel} is ${used}; nothing was touched`);
  const scan = await deps.scan(abs);
  const blocked = linkReason(scan, abs, { outward: Boolean(scratch) });
  if (blocked) die(`${rel}: ${blocked}; nothing was touched`);
  const embedded = repoReason(abs, scan, ctx, deps, { any: !live && !known });
  if (embedded) die(`${rel}: ${embedded}; nothing was touched`);
  const written = since ? await writtenReason(abs, since, deps, { failed: Boolean(known && !rest) }) : null;
  if (written) die(`${rel}: ${written}; nothing was touched`);
  const finish = (decision, note, size) => {
    if (report) {
      logged(decision, note);
      return report(decision, note);
    }
    const line = `${decision.padEnd(DECISION_WIDTH)}  ${rel}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${note}`.trimEnd();
    log(line);
    logged(decision, note);
    return decision === "failed" ? 1 : 0;
  };
  const changed = changedReason(abs, entry, ctx, deps);
  if (changed) die(`${rel}: ${changed}; nothing was touched`);
  if (scratch) {
    const now = await scratchFolder(abs, ctx, deps, entries);
    if (!now || now.reason) die(`${rel}: ${now?.reason ?? "the dry run no longer lists its scratch directory"}; nothing was touched`);
  }
  if (deps.dirIdentity(abs) !== dir || strangeGit()) die(`${rel} changed while it was checked: another directory or a new checkout is there now; nothing was touched`);
  const dumps = live ? refuseDirty() : [];
  const barred = deps.barsRemoval?.(abs);
  if (barred) die(`${barred}; nothing was touched`);
  const held = await probeHeld(abs, deps);
  if (held?.outcome === "kept") die(`${rel}: ${held.note}; nothing was touched`);
  if (held) {
    logged("removing", `${entry ? "worktree" : "directory"} ${rel} removed by name`);
    return finish("failed", held.note, scan.bytes);
  }

  const cleared = leftoverNotes({ dumps, staleLockMs: staleLockAge(entry, deps) });
  const uncleared = entry ? clearLeftovers(entry, dumps, ctx, deps) : null;
  if (uncleared) die(`${rel}: ${uncleared}; nothing else in the tree was touched`);
  const what = live ? "worktree" : "directory";
  const why = `${what} ${rel} ${report ? "finished after a stopped run" : "removed by name"}${entry?.branch ? `; its branch ${entry.branch} is judged once it is gone` : ""}`;
  logged("removing", why);
  let unlinked = 0;
  try {
    unlinked = deps.unlinkLinks(abs);
  } catch (err) {
    return finish("failed", `${err.code ?? err.message} while unlinking the links inside it; the directory is still there and no link's target was followed`, scan.bytes);
  }
  const notes = [...cleared];
  if (unlinked) notes.push(`${n(unlinked, "link")} unlinked first, targets untouched`);
  const said = () => (notes.length ? `${notes.join("; ")}; ` : "");
  if (live) {
    const stopped = killed ? await removeKilledTree(abs, since, ctx, deps, notes) : await gitRemoveTree(abs, ctx, deps, notes, "");
    if (stopped) {
      dropped = stopped.dropped;
      stoppedAt ??= stopped.since;
      return finish("failed", `${said()}${stopped.note}`, scan.bytes);
    }
  } else {
    const remaining = await removeDirect(abs, deps);
    if (remaining !== null) return finish("failed", `${said()}${formatBytes(remaining)} remain there; ${FINISH_BY_NAME}`, scan.bytes);
    notes.unshift("not a registered worktree");
  }
  removeEmptyParent(abs, typeFolder(entry ?? known ?? { path: abs }, ctx), ctx, deps, notes);
  return finish("removed", [...(live ? [`${what} removed by name`] : []), ...notes].join("; "), scan.bytes);
}

function pullRequestsOf(branch, ctx, deps) {
  const repo = githubRepo(ctx, deps);
  if (!repo) return { numbers: [], err: "origin is not a GitHub repository" };
  const query = `repos/${repo.owner}/${repo.name}/pulls?state=all&per_page=100&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`;
  const r = tryExec(deps, "gh", ["api", query, "--jq", '.[] | "\\(.number) \\(.head.ref)"'], ctx.mainRoot, 60_000);
  if (r.status !== 0) return { numbers: [], err: r.err || r.out || "no output" };
  return { numbers: r.out.split(/\r?\n/).map((line) => /^(\d+) (.+)$/.exec(line.trim())).filter((m) => m?.[2] === branch).map((m) => Number(m[1])) };
}

const recordNames = (dir, checkout, deps) => {
  try {
    return samePath(JSON.parse(deps.readFile(path.join(dir, CHECKOUT_OWNER_FILE))).checkout, checkout);
  } catch {
    return false;
  }
};

const isWriterOf = (dir, worktree, deps) => {
  const owned = readOwner(dir, deps)?.worktree;
  return typeof owned === "string" && path.isAbsolute(owned) && samePath(owned, worktree);
};

async function cleanLeftoversOf(entry, ctx, deps, record, { writer = null, ticket = null } = {}) {
  const log = deps.log;
  const abs = path.resolve(entry.path);
  const rel = path.relative(path.dirname(ctx.mainRoot), abs);
  const { branch } = entry;
  const stays = [];
  let failed = 0;
  const collect = (result, label) => {
    failed += result.failed;
    for (const r of result.rows) if (r.decision !== "removed") stays.push(label(r));
  };
  const keep = (label, target, why) => {
    log(`${"kept".padEnd(DECISION_WIDTH)}  ${label}  ${why}`);
    record({ decision: "kept", ...target, why });
    stays.push(label);
  };
  if (branch) {
    const fetched = tryExec(deps, "git", ["fetch", "origin", "main"], ctx.mainRoot, FETCH_TIMEOUT_MS);
    if (fetched.status !== 0) log(`origin/main could not be fetched (${fetched.err || fetched.out || "no output"}); the branch is judged by what the last fetch left`);
  }
  ctx.processes = deps.processes();
  ctx.processStarts = processStartsOf(ctx.processes);
  const { entries, reason } = registeredWorktrees(ctx, deps);
  if (branch) {
    const holder = entries.find((e) => e.branch === branch);
    const tip = tryExec(deps, "git", ["rev-parse", "--verify", "-q", `refs/heads/${branch}`], ctx.mainRoot);
    const unread = tip.status === 0 || tip.status === 1 ? null : `its tip could not be read (${tip.err || tip.out || "no output"})`;
    const why = reason ?? (holder ? `the worktree ${path.resolve(holder.path)} holds it` : unread);
    if (why) keep(`its branch ${branch}`, { branch }, why);
    else if (tip.status === 0) collect(settleBranches([{ branch, tip: tip.out, ...classifyBranch(branch, tip.out, ctx, deps) }], ctx, deps, true, record), (r) => `its branch ${r.branch}`);
  }
  const others = entries.map((e) => ({ entry: e, decision: "kept" }));
  collect(await cleanDriverDirs(ctx, deps, true, record, [...others, { entry, decision: "removed" }], abs), (r) => `its driver directory ${r.name}`);
  const jobRoot = jobRootOf(ctx.mainRoot);
  const jobLink = branch ? behindLink(jobRoot, ctx, deps) : null;
  if (jobLink) keep("its review job directory, if it has one", { path: jobRoot }, jobLink);
  else if (branch && deps.listDirs(jobRoot).some((name) => /^pr-\d+$/.test(name))) {
    const { numbers, err } = pullRequestsOf(branch, ctx, deps);
    if (err) keep("its review job directory, if it has one", { path: jobRoot }, `which pull request has the head ${branch} could not be read (${err})`);
    else collect(await cleanJobs(ctx, deps, true, record, new Set(numbers.map((number) => `pr-${number}`))), (r) => `its review job directory ${r.name}`);
  }
  const jobs = ticketFolders(ctx, deps);
  const named = Number(TICKET_BRANCH.exec(branch ?? "")?.[1]);
  const tickets = new Set([named, ticket, ...jobs.folders.filter((folder) => folder.artifacts.some((dir) => isWriterOf(dir, abs, deps))).map((folder) => folder.issue)].filter(Number.isSafeInteger));
  const artifacts = await cleanWriterArtifacts(ctx, deps, true, record, { dirs: writer, tickets });
  collect(artifacts, (r) => samePath(r.path, jobs.root) ? "its ticket folder, if it has one" : (isInside(r.path, jobs.root) ? `its ticket folder ${path.relative(jobs.root, r.path).split(path.sep)[0]}` : r.path));
  const summary = stays.length ? `${rel} is removed; still there, for the reasons above: ${[...new Set(stays)].join(", ")}.` : `${rel} is removed; no branch, driver directory, review job directory or ticket folder of it stays.`;
  log("");
  log(summary);
  record({ summary });
  return { failed: failed ? 1 : 0, lasting: artifacts.lasting };
}

const RUNS_SCRIPT = /clean-worktrees\.mjs"?\s.*--remove\b/;

function ancestorsOf(pid, list) {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const chain = new Set([pid]);
  for (let p = byPid.get(pid); p; ) {
    const parent = byPid.get(p.ppid);
    if (!parent || chain.has(parent.pid) || p.age == null || parent.age == null || parent.age < p.age) break;
    chain.add(parent.pid);
    p = parent;
  }
  return chain;
}

export const lockOptions = (deps) => ({
  processes: () => {
    const listed = deps.processes();
    if (!listed.ok) return listed;
    const mine = ancestorsOf(deps.pid(), listed.list);
    return { ok: true, list: listed.list.filter((p) => !mine.has(p.pid)) };
  },
});

export function checkoutSpellings(p) {
  const r = path.resolve(p);
  const out = new Set([r]);
  if (/^[a-zA-Z]:/.test(r)) {
    out.add(r[0].toUpperCase() + r.slice(1));
    out.add(r[0].toLowerCase() + r.slice(1));
  }
  return [...out];
}

const nestingIn = (dir, ctx, deps, fresh) => nestingOf(dir, (fresh ? null : ctx.nestingInventory) ?? worktreeInventory(ctx, deps), deps);

export function behindLink(p, ctx, deps) {
  const temp = deps.tmpdir?.();
  const tops = [path.dirname(ctx.mainRoot), ...(temp ? [temp, physicalOr(temp, deps)] : [])];
  for (let at = path.resolve(p); !tops.some((top) => samePath(at, top)); at = path.dirname(at)) {
    try { if (deps.isLink(at)) return `${at} is a link, so what is in it lies somewhere else; left for a person`; }
    catch (err) { if (!["ENOENT", "ENOTDIR"].includes(err?.code)) return `whether ${at} is a link could not be read (${errorText(err)})`; }
    if (path.dirname(at) === at) break;
  }
  return null;
}

export function linkGuard(p, ctx, deps) {
  let removed = false;
  const check = () => {
    const link = behindLink(p, ctx, deps);
    if (link) throw removed ? new Error(`${link}; what was removed before the link was there is gone`) : new Refusal(link);
  };
  const remove = (action) => {
    check();
    action();
    removed = true;
  };
  return { check, remove };
}

function unlinked(p, ctx, deps, judge) {
  const reason = behindLink(p, ctx, deps);
  return reason ? { remove: false, reason } : judge();
}

function itselfReason(dir, ctx, deps, fresh, nesting = nestingIn(dir, ctx, deps, fresh)) {
  if (nesting.unknown) return heldReason(nesting);
  if (nesting.self) return "it is itself a worktree git lists, and its own row says what becomes of it";
  const has = (name) => !isGone(path.join(dir, name), deps);
  return has(".git") || ["HEAD", "objects", "refs"].every(has) ? "it is itself a repository or a worktree of one, so whether that has work no other copy has cannot be told; left for a person" : null;
}

const OWN_WORK_TIMEOUT_MS = 60_000;
const LEADS_ELSEWHERE = /^(?:core\.(?:fsmonitor|sshcommand|worktree)|extensions\.worktreeconfig|filter\..*\.(?:clean|smudge|process)|include(?:if)?\..*path)$/i;
const slugOf = (url) => url.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).slice(-2).join("/").toLowerCase();
const isNetworkUrl = (url) => /^(?:https?|ssh|git|ftps?):\/\//i.test(url) || (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && /^[^/\\:]{2,}:(?!:|[/\\]{2})/.test(url));

function remotesOf(at, deps) {
  const list = deps.exec("git", ["remote", "-v"], at, OWN_WORK_TIMEOUT_MS);
  if (list.status !== 0) die(`its remotes could not be listed (${list.err || list.out || "no answer"})`);
  return list.out.split(/\r?\n/).map((line) => /^(\S+)\t(.+) \(fetch\)/.exec(line)).filter(Boolean).map(([, name, url]) => ({ name, url }));
}

function loggedCommits(gitDir, deps) {
  const found = [];
  const pending = [path.join(gitDir, "logs")];
  while (pending.length) {
    const at = pending.pop();
    let entries;
    try {
      entries = (deps.readEntries ?? liveDeps.readEntries)(at);
    } catch (err) {
      if (err.code === "ENOENT" && samePath(at, path.join(gitDir, "logs"))) return found;
      throw err;
    }
    for (const entry of entries) {
      const p = path.join(at, entry.name);
      if (entry.isDirectory()) {
        if (!samePath(p, path.join(gitDir, "logs", "refs", "remotes"))) pending.push(p);
      } else for (const line of (deps.readFile ?? liveDeps.readFile)(p).split("\n")) found.push(...(/^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) /.exec(line)?.slice(1) ?? []));
    }
  }
  return found;
}

function isOursByRemote(remotes, ctx, deps) {
  const code = readRepos().code.toLowerCase();
  const own = remotesOf(ctx.mainRoot, deps).map((r) => r.url);
  return remotes.some(({ url }) => {
    if (isNetworkUrl(url)) return slugOf(url) === code || own.some((o) => isNetworkUrl(o) && slugOf(o) === slugOf(url));
    const local = /^file:\/\//i.test(url) ? fileURLToPath(url) : url;
    return path.isAbsolute(local) && [ctx.mainRoot, path.join(ctx.mainRoot, ".git"), ...own.filter((o) => path.isAbsolute(o))].some((p) => samePath(physicalPath(p, deps), physicalPath(local, deps)));
  });
}

function borrowedObjects(objects, deps) {
  let text;
  try {
    text = (deps.readFile ?? liveDeps.readFile)(path.join(objects, "info", "alternates"));
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes(err.code)) return [];
    throw err;
  }
  const lines = text.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
  const quoted = lines.find((line) => line.startsWith('"'));
  if (quoted) die(`which objects ${objects} borrows could not be read (${quoted})`);
  return lines.map((line) => path.resolve(objects, line));
}

const mainBorrowsFrom = (dir, ctx, deps) => borrowedObjects(path.join(ctx.mainRoot, ".git", "objects"), deps).some((from) => !leadsOut(from, dir, deps));

function ownWork(repo, dir, ctx, deps) {
  const gitDir = path.join(repo, ".git");
  if (deps.exists(path.join(gitDir, "reftable"))) return "whose reflog is in a format this tool does not read";
  const needed = embeddedRepoDependency(repo, "dir", dir, deps);
  if (needed) return `which something outside the directory uses: ${needed}`;
  if ((deps.readEntries ?? liveDeps.readEntries)(gitDir).some((entry) => entry.name === "worktrees")) return "which has linked worktrees of its own on record";
  const git = (what, ...args) => {
    const r = deps.exec("git", ["--no-lazy-fetch", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args], repo, OWN_WORK_TIMEOUT_MS);
    if (r.status !== 0) die(`${what} could not be read (${(r.err || r.out || "no answer in time").split("\n")[0]})`);
    return r.out;
  };
  const runs = git("its configuration", "config", "--file", path.join(gitDir, "config"), "--no-includes", "--name-only", "--list").split(/\r?\n/).find((key) => LEADS_ELSEWHERE.test(key));
  if (runs) return `whose configuration sets ${runs}, which can run a program or point git at other files, so git was not run on its files`;
  if (git("its status", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")) return "which has uncommitted or untracked files";
  const unchecked = git("its index", "ls-files", "-v", "-z").split("\0").find((line) => /^[a-z] /.test(line) || (/^S /.test(line) && deps.exists(path.join(repo, line.slice(2)))));
  if (unchecked) return `in which git was told not to look at ${unchecked.slice(2)} for changes`;
  const refs = git("its refs", "for-each-ref", "--format=%(objectname) %(refname)").split(/\r?\n/).filter((line) => line && !/ refs\/remotes\//.test(line)).map((line) => line.split(" ")[0]);
  const head = git("its HEAD", "rev-parse", "--verify", "HEAD");
  const commits = [...new Set([...refs, head, ...loggedCommits(gitDir, deps)])].filter((oid) => !/^0+$/.test(oid));
  const remotes = remotesOf(repo, deps);
  const ours = isOursByRemote(remotes, ctx, deps);
  const network = remotes.filter((r) => isNetworkUrl(r.url) && /^[\w.-]+$/.test(r.name));
  if (!ours && !network.length) return "which has no remote with a network address, so its commits may be nowhere else";
  const kept = ours ? ["--remotes=origin"] : network.map((r) => `--remotes=${r.name}`);
  const where = ours ? "origin as the main checkout last fetched it" : "its remote-tracking branches";
  for (let at = 0; at < commits.length; at += 200) {
    const batch = commits.slice(at, at + 200);
    const count = deps.exec("git", ["--no-lazy-fetch", "--no-replace-objects", "rev-list", "--count", ...batch, "--not", ...kept], ours ? ctx.mainRoot : repo, OWN_WORK_TIMEOUT_MS);
    const missing = ours && /bad object ([0-9a-f]{12})/.exec(count.err)?.[1];
    if (missing) return `which has commit ${missing} not on ${where}`;
    if (count.status !== 0) return `and whether ${where} has all its commits could not be told (${(count.err || count.out || "no answer in time").split("\n")[0]})`;
    if (count.out !== "0") return `which has ${n(Number(count.out), "commit")} not on ${where}`;
  }
  return null;
}

const READS_ELSEWHERE = /^(?:extensions\.worktreeconfig|include(?:if)?\..*path)$/i;
const NAMES_REMOTE = /^(?:remote\.[^]*\.(?:push)?url|remote\.pushdefault|branch\.[^]*\.(?:push)?remote)$/i;
const isLocalAddress = (url) => /^file:\/\//i.test(url) || (process.platform === "win32" && /^[a-z]:[/\\]/i.test(url)) || !/^(?:~|[^/\\]*:)/.test(url);

function testRepositoryReason(store, { repos, links }, dir, ctx, deps) {
  if (deps.exists(path.join(store, "reftable"))) return "its reflog is in a format this tool does not read";
  if (deps.exists(path.join(store, "commondir"))) return "it keeps its objects in another Git directory";
  const link = links.find((l) => isUnder(l.link, store) && (leadsOut(l.target, dir, deps) || leadsOut(l.link, dir, deps)));
  if (link) return `its ${path.relative(store, link.link)} is a link that leads outside the folder, to ${link.target}`;
  const needed = embeddedRepoDependency(store, "store", dir, deps);
  if (needed) return needed.replaceAll("the job directory", "the folder");
  const seen = new Set();
  for (const pending = [path.join(store, "objects")]; pending.length; ) {
    const objects = pending.pop();
    if (seen.has(norm(objects))) continue;
    seen.add(norm(objects));
    const borrowed = borrowedObjects(objects, deps);
    const outside = borrowed.find((from) => leadsOut(from, dir, deps));
    if (outside) return `it borrows objects from ${outside}, outside the folder`;
    pending.push(...borrowed);
  }
  const git = (what, args, { at = ["--git-dir", store], cwd = store, input } = {}) => {
    const r = deps.exec("git", [...at, "--no-lazy-fetch", "--no-optional-locks", "--no-replace-objects", ...args], cwd, OWN_WORK_TIMEOUT_MS, input);
    if (r.status !== 0 || r.err) die(`${what} could not be read (${(r.err || r.out || "no answer in time").split("\n")[0]})`);
    return r.out;
  };
  const settings = git("its configuration", ["config", "--file", path.join(store, "config"), "--no-includes", "-z", "--list"]).split("\0").filter(Boolean).map((entry) => {
    const at = entry.indexOf("\n");
    return at < 0 ? { key: entry, value: "" } : { key: entry.slice(0, at), value: entry.slice(at + 1) };
  });
  const elsewhere = settings.find(({ key }) => READS_ELSEWHERE.test(key));
  if (elsewhere) return `its configuration sets ${elsewhere.key}, which can point git at other files`;
  const addresses = settings.filter((s) => NAMES_REMOTE.test(s.key));
  const rewrites = addresses.length ? deps.exec("git", ["--git-dir", store, "config", "-z", "--get-regexp", "^url[.].*[.](push)?insteadof$"], store, OWN_WORK_TIMEOUT_MS) : { status: 1, out: "", err: "" };
  if (![0, 1].includes(rewrites.status) || rewrites.err) die(`the addresses git rewrites could not be read (${(rewrites.err || rewrites.out || "no answer in time").split("\n")[0]})`);
  const prefixes = rewrites.out.split("\0").filter(Boolean).map((entry) => entry.slice(entry.indexOf("\n") + 1));
  const bases = [store, ...(path.basename(store).toLowerCase() === ".git" ? [path.dirname(store)] : []), ...repos];
  for (const { key, value } of addresses) {
    if (prefixes.some((prefix) => value.startsWith(prefix))) return `its ${key} is an address that git rewrites to another one`;
    if (!isLocalAddress(value)) return `its ${key} is a network address`;
    const local = /^file:\/\//i.test(value) ? fileURLToPath(value) : value;
    const outside = bases.map((from) => path.resolve(from, local)).find((p) => leadsOut(p, dir, deps));
    if (outside) return `its ${key} is ${outside}, outside the folder`;
  }
  const kinds = new Map(git("its objects", ["cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype)"]).split(/\r?\n/).filter(Boolean).map((line) => {
    const [, oid, kind] = /^([0-9a-f]{40,64}) (commit|tree|blob|tag)$/.exec(line) ?? die(`its objects could not be read (${line})`);
    return [oid, kind];
  }));
  const commits = [...kinds].filter(([, kind]) => kind === "commit").map(([oid]) => oid);
  const records = (deps.listDirs ?? liveDeps.listDirs)(path.join(store, "worktrees")).map((name) => path.join(store, "worktrees", name));
  const heads = [store, ...records].map((at) => (deps.readFile ?? liveDeps.readFile)(path.join(at, "HEAD")).trim()).filter((head) => /^[0-9a-f]{40,64}$/.test(head));
  const refs = git("its refs", ["for-each-ref", "--format=%(objectname)"]).split(/\r?\n/).filter(Boolean);
  const named = [...heads, ...refs, ...[store, ...records].flatMap((at) => loggedCommits(at, deps))].filter((oid) => !/^0+$/.test(oid));
  const content = commits.length ? git("its commits", ["cat-file", "--batch"], { input: `${commits.join("\n")}\n` }) : "";
  const headers = [...content.matchAll(/^tree [0-9a-f]+\n((?:parent [0-9a-f]+\n)*)/gm)];
  if (headers.length < commits.length) return "its commits could not all be read";
  const parents = headers.flatMap(([, lines]) => lines.split("\n").filter(Boolean).map((line) => line.slice("parent ".length)));
  const missing = [...new Set([...named, ...parents])].filter((oid) => !kinds.has(oid));
  const asked = [...commits, ...missing];
  if (!asked.length) return null;
  const main = { at: [], cwd: ctx.mainRoot };
  const answers = git("the main checkout's commits", ["cat-file", "--batch-check"], { ...main, input: `${asked.join("\n")}\n` }).split(/\r?\n/);
  if (answers.length !== asked.length) return "whether the main checkout has its commits could not be told";
  const shared = asked.find((oid, i) => answers[i] !== `${oid} missing`);
  if (shared) return `it shares commit ${shared.slice(0, 12)} with the main checkout`;
  if (missing.length) return `commit ${missing[0].slice(0, 12)} in its history is not in it, so whether it comes from this project cannot be told`;
  if (git("whether the main checkout has its whole history", ["rev-parse", "--is-shallow-repository"], main) !== "false") return "the main checkout does not have its own whole history, so whether this one comes from it cannot be told";
  return null;
}

function ownWorkReason(dir, { repos, stores, links }, ctx, deps) {
  const attempt = (judge) => {
    try {
      return judge();
    } catch (err) {
      return err instanceof Refusal ? err.message : `it could not be read (${err.code ?? err.message})`;
    }
  };
  const borrowed = attempt(() => (mainBorrowsFrom(dir, ctx, deps) ? "the main checkout borrows objects from the folder" : null));
  const judged = new Map();
  const testReason = (store) => {
    if (!judged.has(norm(store))) judged.set(norm(store), borrowed ?? attempt(() => testRepositoryReason(store, { repos, links }, dir, ctx, deps)));
    return judged.get(norm(store));
  };
  const linkedReason = (repo, isLink) => {
    const git = path.join(repo, ".git");
    const gitDir = isLink ? physicalPath(git, deps) : gitDirNamedIn(repo, deps);
    if (!gitDir) return "its .git file names no Git directory";
    if (leadsOut(gitDir, dir, deps)) return `its Git directory ${gitDir} is outside the folder`;
    const physical = physicalPath(gitDir, deps);
    const store = stores.find((s) => {
      const at = physicalPath(s, deps);
      return samePath(at, physical) || samePath(path.join(at, "worktrees"), path.dirname(physical));
    });
    if (!store) return `its Git directory ${gitDir} is not there or is not a whole repository`;
    const why = testReason(store);
    return why && `it belongs to the repository ${store}, of which this is true: ${why}`;
  };
  const byHand = "check it by hand, then delete it by hand";
  for (const repo of repos) {
    const git = path.join(repo, ".git");
    let isDirectory = false;
    const why = attempt(() => {
      const at = (deps.lstat ?? liveDeps.lstat)(git);
      isDirectory = at.isDirectory();
      return isDirectory ? testReason(git) : linkedReason(repo, at.isSymbolicLink());
    });
    if (!why) continue;
    if (!isDirectory) return `it holds a .git at ${repo}, and ${why}; ${byHand}`;
    if (borrowed) return `it holds a .git at ${repo}, and ${borrowed}; ${byHand}`;
    let work;
    try {
      work = ownWork(repo, dir, ctx, deps);
    } catch (err) {
      work = `and ${err instanceof Refusal ? err.message : `it could not be read (${err.code ?? err.message})`}`;
    }
    if (work) return `it holds a .git at ${repo}, ${work}; it does not count as a test repository either: ${why}; ${byHand}`;
  }
  for (const store of stores) {
    if (repos.some((repo) => samePath(path.join(repo, ".git"), store))) continue;
    const why = testReason(store);
    if (why) return `it holds a repository at ${store}, and ${why}; ${byHand}`;
  }
  return null;
}

function holdingReason(dir, scan, ctx, deps, fresh, { judged = null, any = true } = {}) {
  if (!scan) return "it could not be read, so whether it holds a worktree cannot be told";
  if (scan.unreadable.length) return `${unreadIn(scan, dir)}, so whether it holds a worktree cannot be told; left for a person`;
  const nesting = nestingIn(dir, ctx, deps, fresh);
  const stays = (p) => !(ctx.goingFirst ?? []).some((r) => isInside(p, r.entry.path) || (r.physical && isInside(physicalPath(p, deps), r.physical)));
  const around = itselfReason(dir, ctx, deps, fresh, nesting) ?? heldReason(nesting);
  if (around) return around;
  const inside = { repos: scan.repos.filter(stays), stores: scan.stores.filter(stays), links: scan.links ?? [] };
  if (!judged) return repoReason(dir, inside, ctx, deps, { any });
  if (!judged.has(dir)) judged.set(dir, ownWorkReason(dir, inside, ctx, deps));
  return judged.get(dir);
}

function unless(verdict, reasonOf) {
  const reason = verdict.remove ? reasonOf() : null;
  return reason ? { remove: false, reason } : verdict;
}

export function driverDirKeeps(dir, deps, nowMs, processes, ownSession = null) {
  const keep = [];
  const why = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];
  const inspect = (file, label) => {
    try {
      const st = deps.lstat(file);
      if (st.isSymbolicLink()) return { keep: `${label} is a link` };
      return { st };
    } catch (err) {
      if (err?.code === "ENOENT") return { st: null };
      return { keep: `${label} could not be inspected (${why(err)})` };
    }
  };
  const readJson = (file) => {
    try {
      return { value: JSON.parse(deps.readFile(file)) };
    } catch (err) {
      return { err: why(err) };
    }
  };
  let entries;
  try {
    entries = deps.readEntries(dir);
  } catch (err) {
    return [`its sessions could not be listed (${why(err)})`];
  }
  for (const entry of entries) {
    const name = entry.name;
    if (!entry.isDirectory()) {
      if (name === CHECKOUT_OWNER_FILE && entry.isFile()) continue;
      keep.push(`${name} is not a session directory; left for a person`);
      continue;
    }
    const session = path.join(dir, name);
    try {
      deps.readEntries(session);
    } catch (err) {
      keep.push(`session ${name}: its entries could not be listed (${why(err)})`);
      continue;
    }
    const state = path.join(session, "state.json");
    const stateAt = inspect(state, `session ${name}: its server record`);
    if (stateAt.keep) keep.push(stateAt.keep);
    else if (stateAt.st) {
      const r = readJson(state);
      if (r.err) keep.push(`session ${name}: its server record could not be read (${r.err})`);
      else if (deps.pidAlive(r.value?.pid)) keep.push(`session ${name}: its server record names pid ${r.value.pid}, still running`);
    }
    const claim = path.join(session, "profile", PROFILE_CLAIM_FILE);
    const lockAt = inspect(`${claim}.lock`, `session ${name}: its profile claim lock`);
    if (lockAt.keep) keep.push(lockAt.keep);
    else if (lockAt.st && nowMs - lockAt.st.mtimeMs <= PROFILE_LOCK_STALE_MS) keep.push(`session ${name}: a launch holds its profile claim lock`);
    const claimAt = inspect(claim, `session ${name}: its profile claim`);
    if (claimAt.keep) keep.push(claimAt.keep);
    else if (claimAt.st) {
      const r = readJson(claim);
      if (r.err || typeof r.value?.at !== "number") keep.push(`session ${name}: its profile claim could not be read${r.err ? ` (${r.err})` : ""}`);
      else if (nowMs - r.value.at < PROFILE_CLAIM_MS && !(ownSession && r.value.session === ownSession)) keep.push(`session ${name}: its profile was claimed ${Math.max(0, Math.round((nowMs - r.value.at) / 60_000))} min ago, under the driver's ${PROFILE_CLAIM_MS / 60_000} min`);
    }
  }
  if (!processes.ok) keep.push("the processes on this machine could not be listed, so whether one is using it is unknown");
  else {
    const users = usersOf(dir, processes.list, deps.pid());
    if (users.length) keep.push(`its path is on the command line of ${listSome(users.map((p) => `pid ${p.pid} (${p.name})`), 2)}`);
  }
  return keep;
}

export function recordedCheckout(dir, deps) {
  const why = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];
  const file = path.join(dir, CHECKOUT_OWNER_FILE);
  let st;
  try {
    st = deps.lstat(file);
  } catch (err) {
    if (err?.code === "ENOENT") return { legacy: "it matches no worktree and holds no owner record, which every driver launch writes, so no driver has run in it since records began" };
    return { keep: `its owner record could not be inspected (${why(err)})` };
  }
  if (!st.isFile()) return { keep: "its owner record is not a file" };
  let checkout;
  try {
    checkout = JSON.parse(deps.readFile(file))?.checkout;
  } catch (err) {
    return { keep: `its owner record could not be read (${why(err)})` };
  }
  if (typeof checkout !== "string" || !path.isAbsolute(checkout)) return { keep: "its owner record names no absolute checkout path" };
  try {
    deps.lstat(checkout);
    return { keep: `its recorded checkout ${checkout} still exists` };
  } catch (err) {
    if (err?.code === "ENOENT") return { checkout };
    return { keep: `whether its recorded checkout ${checkout} still exists could not be told (${why(err)})` };
  }
}

export async function cleanDriverDirs(ctx, deps, apply, record, rows, only = null) {
  const home = deps.driverHome?.();
  if (!home) return { failed: 0, rows: [] };
  const env = { IMPOWER_DRIVER_HOME: home };
  const hashes = (p) => checkoutSpellings(p).map((s) => path.basename(checkoutDir(s, env)));
  const names = deps.listDirs(home).filter((name) => !only || hashes(only).includes(name) || recordNames(path.join(home, name), only, deps));
  if (!names.length) return { failed: 0, rows: [] };
  const worktrees = rows.filter((r) => !r.stray);
  const goes = (r) => (apply ? r.decision === "removed" : r.decision === "remove");
  const owner = new Map();
  for (const r of worktrees.filter((r) => !goes(r))) for (const h of hashes(r.entry.path)) owner.set(h, null);
  for (const r of worktrees.filter(goes)) for (const h of hashes(r.entry.path)) if (!owner.has(h)) owner.set(h, r.entry.path);
  const rel = (p) => path.relative(path.dirname(ctx.mainRoot), path.resolve(p));
  const nowMs = Date.parse(deps.now());
  const ownSession = only ? deps.driverSession?.() ?? null : null;
  const out = [];
  let failed = 0;
  for (const name of names) {
    if (owner.get(name) === null) continue;
    const dir = path.join(home, name);
    const worktree = owner.get(name);
    const scan = await deps.scan(dir).catch(() => null);
    const size = scan?.bytes ?? null;
    let decision;
    let why;
    const recorded = worktree === undefined ? recordedCheckout(dir, deps) : null;
    const subject = recorded ? recorded.legacy ?? `its recorded checkout ${recorded.checkout} no longer exists` : `the driver directory of ${rel(worktree)}, which ${apply ? "was" : "would be"} removed`;
    if (recorded?.keep) {
      decision = apply ? "kept" : "keep";
      why = recorded.keep;
    } else {
      const keep = driverDirKeeps(dir, deps, nowMs, ctx.processes, ownSession);
      const holds = keep.length ? null : sparedReason(dir, ctx) ?? holdingReason(dir, scan, ctx, deps, apply);
      if (holds) keep.push(holds);
      if (keep.length) {
        decision = apply ? "kept" : "keep";
        why = `${subject}; ${keep.join("; ")}`;
      } else if (!apply) {
        decision = "remove";
        why = `${subject}; no session in it is in use`;
      } else {
        why = `${subject}; no session in it is in use`;
        record({ decision: "removing", path: dir, why });
        try {
          deps.removeDir(dir);
          decision = deps.exists(dir) ? "failed" : "removed";
          if (decision === "failed") why = `the directory is still there; ${why}`;
        } catch (err) {
          decision = "failed";
          why = `${err.code ?? err.message}; the directory is ${deps.exists(dir) ? "still there" : "gone"}; ${why}`;
        }
        if (decision === "failed") failed++;
      }
    }
    if (apply) record({ decision, path: dir, why });
    out.push({ name, decision, size, why });
  }
  if (!out.length) return { failed: 0, rows: [] };
  const log = deps.log;
  log("");
  log(`web editor driver directories under ${home}:`);
  for (const r of out) log(`${r.decision.padEnd(DECISION_WIDTH)}  ${r.name}  ${formatBytes(r.size).padEnd(SIZE_WIDTH)}  ${r.why}`);
  const gone = out.filter((r) => r.decision === "remove" || r.decision === "removed");
  log(`${n(out.length, "driver directory", "driver directories")}: ${gone.length} ${apply ? "removed" : "to remove"} (${formatBytes(gone.reduce((s, r) => s + (r.size ?? 0), 0))}), ${out.length - gone.length} kept.`);
  return { failed, rows: out };
}

export { jobRootOf };

export function jobJournals(dir) {
  const journals = [];
  const unreadable = [];
  const pending = [dir];
  while (pending.length) {
    const d = pending.pop();
    let items;
    try {
      items = fs.readdirSync(d, { withFileTypes: true });
    } catch (err) {
      unreadable.push(`${d}: ${err.code ?? err.message}`);
      continue;
    }
    if (d !== dir && items.some((it) => it.name.toLowerCase() === ".git")) continue;
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isSymbolicLink()) continue;
      if (it.isDirectory()) {
        if (!NOT_JOB_STATE.test(it.name)) pending.push(p);
      } else if (it.isFile() && it.name.endsWith(".jsonl")) journals.push(p);
    }
  }
  return { journals, unreadable };
}

export function journalProcesses(text) {
  const procs = new Map();
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Number.isSafeInteger(value.pid) && value.pid > 0) {
      const starts = procs.get(value.pid) ?? new Set();
      if (typeof value.start === "string" && value.start) starts.add(value.start);
      procs.set(value.pid, starts);
    }
    for (const child of Object.values(value)) visit(child);
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      visit(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return procs;
}

export function recordedProcessAlive(pid, starts, deps, processStarts = null) {
  if (!deps.pidAlive(pid)) return false;
  if (!starts.size || !deps.processStart) return true;
  if (processStarts?.has(pid)) return starts.has(processStarts.get(pid));
  let now;
  try {
    now = deps.processStart(pid);
  } catch {
    return "unreadable";
  }
  return now !== null && starts.has(now);
}

function processStartsOf(processes) {
  if (!processes?.ok || !Array.isArray(processes.list)) return null;
  const starts = new Map();
  for (const p of processes.list) if (typeof p.start === "string" && p.start) starts.set(p.pid, p.start);
  return starts.size ? starts : null;
}

export function numberState(number, deps, cwd) {
  const r = deps.exec("gh", ["api", `repos/{owner}/{repo}/issues/${number}`, "--jq", '.state + " " + (if .pull_request then "PR" else "issue" end)'], cwd, 60_000);
  const m = r.status === 0 ? /^(open|closed) (PR|issue)$/.exec(r.out) : null;
  if (m) return { state: m[1], kind: m[2] };
  return { state: null, err: r.err || (r.status === 0 ? `unexpected output ${JSON.stringify(r.out)}` : "no output") };
}

async function numberStateAsync(number, deps, ctx) {
  const r = await ghLimitOf(ctx)(() => tryExecAsync(deps, "gh", ["api", `repos/{owner}/{repo}/issues/${number}`, "--jq", '.state + " " + (if .pull_request then "PR" else "issue" end)'], ctx.mainRoot, 60_000));
  const m = r.status === 0 ? /^(open|closed) (PR|issue)$/.exec(r.out) : null;
  if (m) return { state: m[1], kind: m[2] };
  return { state: null, err: r.err || (r.status === 0 ? `unexpected output ${JSON.stringify(r.out)}` : "no output") };
}

function registeredWorktrees(ctx, deps) {
  let inventory;
  try { inventory = deps.exec("git", ["worktree", "list", "--porcelain"], ctx.mainRoot); }
  catch (err) { inventory = { status: 1, err: err.message }; }
  const entries = inventory.status === 0 ? parseWorktreeList(inventory.out) : [];
  const reason = !entries.length || entries.some((entry) => !path.isAbsolute(entry.path)) || !entries.some((entry) => samePath(entry.path, ctx.mainRoot)) ? `registered worktree inventory could not be read (${inventory.err || "incomplete inventory"})` : null;
  return { entries, reason };
}

function worktreeInventory(ctx, deps) {
  const { entries, reason } = registeredWorktrees(ctx, deps);
  const resolved = entries.map((entry) => {
    try { return { entry, physical: physicalPath(entry.path, deps), physicalErr: null }; }
    catch (err) { return { entry, physical: null, physicalErr: err }; }
  });
  return { entries, reason, resolved };
}

function physicalPath(value, deps) {
  let current = path.resolve(value);
  const suffix = [];
  while (true) {
    try { return path.join((deps.realpath ?? liveDeps.realpath)(current), ...suffix); }
    catch (err) {
      if (err.code !== "ENOENT" || path.dirname(current) === current) throw err;
      suffix.unshift(path.basename(current));
      current = path.dirname(current);
    }
  }
}

export function embeddedRepoDependency(repo, kind, jobDir, deps) {
  const why = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];
  const readFile = deps.readFile ?? liveDeps.readFile;
  const readEntries = deps.readEntries ?? liveDeps.readEntries;
  if (kind === "file") {
    let text;
    try { text = readFile(path.join(repo, ".git")); }
    catch (err) { return `its .git file could not be read (${why(err)})`; }
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
    if (!m) return "its .git file names no gitdir";
    const gitDir = path.resolve(repo, m[1]);
    return leadsOut(gitDir, jobDir, deps) ? `it is a worktree of a repository outside the job directory (${gitDir})` : null;
  }
  const gitDir = kind === "dir" ? path.join(repo, ".git") : repo;
  let checkout;
  try { checkout = checkoutOutside(gitDir, jobDir, deps); }
  catch (err) { return `where its checkout is could not be read (${why(err)})`; }
  if (checkout) return `its checkout ${checkout} the job directory`;
  const worktrees = path.join(gitDir, "worktrees");
  let entries;
  try { entries = readEntries(worktrees); }
  catch (err) { return err?.code === "ENOENT" ? null : `its linked worktrees could not be listed (${why(err)})`; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(worktrees, entry.name, "gitdir");
    let text;
    try { text = readFile(file); }
    catch (err) { return `its linked worktree record ${file} could not be read (${why(err)})`; }
    const linked = path.dirname(path.resolve(gitDir, text.trim()));
    if (leadsOut(linked, jobDir, deps)) return `its linked worktree ${linked} is outside the job directory`;
  }
  return null;
}

function jobProtection(dir, deps, ctx, { judgeClones = false, fresh = false } = {}) {
  const reasons = [];
  const inv = !fresh && ctx.worktreeInventory ? ctx.worktreeInventory : worktreeInventory(ctx, deps);
  const { resolved, reason } = inv;
  if (reason) reasons.push(reason);
  let physicalDir;
  try { physicalDir = physicalPath(dir, deps); }
  catch (err) { reasons.push(`job ownership path could not be resolved at ${dir}: ${err.code ?? err.message}`); }
  for (const { entry, physical: physicalEntry, physicalErr } of resolved) {
    if (physicalErr) reasons.push(`registered ownership path could not be resolved at ${entry.path}: ${physicalErr.code ?? physicalErr.message}`);
    if (samePath(entry.path, dir) || isUnder(entry.path, dir) || (physicalDir && physicalEntry && (samePath(physicalEntry, physicalDir) || isUnder(physicalEntry, physicalDir)))) reasons.push(`protected registered worktree ${path.resolve(entry.path)}`);
  }
  const pending = [dir];
  while (pending.length) {
    const current = pending.pop();
    try {
      const stat = (deps.lstat ?? liveDeps.lstat)(current);
      if (stat.isSymbolicLink()) {
        if (samePath(current, dir)) reasons.push(`job root is a link: ${current}`);
        continue;
      }
      const children = (deps.readEntries ?? liveDeps.readEntries)(current);
      const names = new Set(children.map((entry) => entry.name.toLowerCase()));
      const protect = (kind) => {
        const why = judgeClones ? kind === "link" ? "its .git is a link" : embeddedRepoDependency(current, kind, dir, deps) : "";
        if (why !== null) reasons.push(`protected embedded Git repository ${current}${why ? ` (${why})` : ""}`);
      };
      if (names.has("head") && names.has("objects") && names.has("refs")) protect("bare");
      for (const entry of children) {
        const child = path.join(current, entry.name);
        if (entry.name.toLowerCase() === ".git") protect(entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "dir" : "file");
        else if (entry.isDirectory() && !entry.isSymbolicLink()) pending.push(child);
      }
    } catch (err) {
      reasons.push(`repository ownership could not be inspected at ${current}: ${err.code ?? err.message}`);
    }
  }
  return reasons.join("; ");
}

function journalThreads(text) {
  return text.split("\n").flatMap((line) => {
    try { return [JSON.parse(line).thread?.number].filter(Number.isSafeInteger); } catch { return []; }
  });
}

function finishClassifyJob(m, test, github, dir, deps, ctx) {
  const keep = [];
  if (m) {
    if (github.state === null) keep.push(`the state of #${m[1]} could not be read (${github.err})`);
    else if (github.state === "open") keep.push(`${github.kind} #${m[1]} is open`);
  }
  const judgeClones = test || github?.state === "closed";
  const protection = jobProtection(dir, deps, ctx, { judgeClones });
  if (protection) keep.unshift(protection);
  const { journals, unreadable } = jobJournals(dir);
  if (unreadable.length) keep.push(`${n(unreadable.length, "directory", "directories")} inside it could not be read (${listSome(unreadable, 2)})`);
  const live = new Set();
  const threads = new Set();
  const unreadableStart = new Set();
  const processStarts = ctx.processStarts ?? processStartsOf(ctx.processes);
  for (const journal of journals) {
    let procs;
    try {
      const text = fs.readFileSync(journal, "utf8");
      procs = journalProcesses(text);
      if (ctx.sparesRuns) for (const number of journalThreads(text)) threads.add(number);
    } catch (err) {
      procs = null;
    }
    if (procs === null) keep.push(`the journal ${path.relative(dir, journal)} could not be read in full`);
    else {
      for (const [pid, starts] of procs) {
        if (pid === deps.pid()) continue;
        const alive = recordedProcessAlive(pid, starts, deps, processStarts);
        if (alive === "unreadable") unreadableStart.add(pid);
        else if (alive) live.add(pid);
      }
    }
  }
  if (unreadableStart.size) keep.push(`its journal records ${n(unreadableStart.size, "process", "processes")} whose pid is now held by a process whose start time cannot be read, so whether it is the recorded one is unknown (pid ${[...unreadableStart].join(", ")})`);
  if (live.size) keep.push(`its journal records ${n(live.size, "process", "processes")} still running (pid ${[...live].join(", ")})`);
  const held = m ? runHold({ tickets: [...threads], pull: Number(m[1]) }, ctx, deps) : null;
  if (held) keep.push(held);
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (test && !journals.length) keep.push(`a test directory with no journal naming its process${keep.length ? "" : BY_NAME}`);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  const why = m ? `${github.kind} #${m[1]} is closed and` : "a test's scratch directory, and";
  return { remove: true, judgeClones, reason: `${why} no process its journals record is running; ${n(journals.length, "journal")}` };
}

const JOB_OF_NUMBER = /^pr-(\d+)$/;
const isTestJob = (name) => /^test-/.test(name);
const UNRECOGNISED_JOB = { remove: false, reason: `not a pr-<N> or test-* job directory${BY_NAME}` };

export function classifyJob(name, dir, deps, ctx) {
  const m = JOB_OF_NUMBER.exec(name);
  const test = isTestJob(name);
  if (!m && !test) return UNRECOGNISED_JOB;
  const github = m ? numberState(Number(m[1]), deps, ctx.mainRoot) : null;
  return finishClassifyJob(m, test, github, dir, deps, ctx);
}

async function classifyJobAsync(name, dir, deps, ctx) {
  const m = JOB_OF_NUMBER.exec(name);
  const test = isTestJob(name);
  if (!m && !test) return UNRECOGNISED_JOB;
  const github = m ? await numberStateAsync(Number(m[1]), deps, ctx) : null;
  return finishClassifyJob(m, test, github, dir, deps, ctx);
}

const jobRemovalRetry = {
  delays: Array.from({ length: 10 }, (_, attempt) => (attempt + 1) * 250),
  retryCodes: new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]),
};

export function removeJobDir(dir, guard = () => {}) {
  let changed = 0;
  const check = () => {
    try { guard(); }
    catch (err) {
      if (changed) throw new Error(`${err.message}; ${n(changed, "link")} already unlinked, targets untouched; preserve remaining artifacts for recovery`);
      throw err;
    }
  };
  const removedLink = () => { changed++; };
  check();
  const unlinked = unlinkLinksIn(dir, check, removedLink);
  check();
  if (unlinkLinksIn(dir, check, removedLink) !== 0) throw new Error(`a link reappeared inside ${dir} while it was being removed; nothing further was deleted`);
  check();
  removeTreeEntries(dir, { ...jobRemovalRetry, force: true, refuseLinks: true, retryTree: true });
  return unlinked;
}

function unlinkLinksIn(dir, guard = () => {}, removedLink = () => {}) {
  let found = 0;
  removeTreeEntries(dir, {
    ...jobRemovalRetry,
    linksOnly: true,
    force: true,
    beforeUnlink: guard,
    onRemoved: () => {
      found++;
      removedLink();
    },
  });
  return found;
}

function settleJobs(root, names, verdicts, sizes, ctx, deps, apply, record) {
  const log = deps.log;
  const rows = [];
  let failed = 0;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const dir = path.join(root, name);
    const verdict = verdicts[i];
    let decision = verdict.remove ? "remove" : "keep";
    const { size, note } = sizes[i];
    let why = note ? `${verdict.reason}; ${note}` : verdict.reason;
    if (apply) {
      if (!verdict.remove) decision = "kept";
      else {
        record({ decision: "removing", path: dir, why });
        try {
          const unlinked = removeJobDir(dir, () => {
            const protection = behindLink(root, ctx, deps) ?? jobProtection(dir, deps, ctx, { judgeClones: verdict.judgeClones, fresh: true });
            if (protection) throw new Refusal(protection);
          });
          decision = "removed";
          if (unlinked) why += `; ${n(unlinked, "link")} unlinked first, targets untouched`;
        } catch (err) {
          if (err instanceof Refusal) decision = "kept";
          else { failed++; decision = "failed"; }
          why = `${err.message}; the directory is ${deps.exists(dir) ? "still there" : "gone"}; ${why}`;
        }
      }
      record({ decision, path: dir, why });
    }
    rows.push({ name, decision, why, size });
    log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${sizeCell(size, note).padEnd(SIZE_WIDTH)}  ${why}`);
  }
  const removable = rows.filter((r) => r.decision === "remove" || r.decision === "removed" || r.decision === "failed");
  const unread = removable.filter((r) => r.size == null).length;
  const bytes = removable.reduce((sum, r) => sum + (r.size ?? 0), 0);
  log(`${n(rows.length, "job directory", "job directories")}: ${removable.length} ${apply ? "removable" : "to remove"} (${formatBytes(bytes)}${unread ? `, without ${unread} whose size was not read` : ""}), ${rows.length - removable.length} kept.`);
  return { failed, rows };
}

function noJobs(label, root, link, deps, apply, record) {
  if (!link) return { failed: 0, rows: [] };
  const name = path.basename(root);
  const decision = apply ? "kept" : "keep";
  if (apply) record({ decision, path: root, why: link });
  deps.log("");
  deps.log(`${label} job directories under ${root}:`);
  deps.log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${link}`);
  return { failed: 0, rows: [{ name, decision, why: link }] };
}

function listProcessesAgain(ctx, deps) {
  ctx.processes = deps.processes();
  ctx.processStarts = processStartsOf(ctx.processes);
}

export async function cleanJobs(ctx, deps, apply, record, only = null) {
  const root = jobRootOf(ctx.mainRoot);
  const names = deps.listDirs(root).filter((name) => !only || only.has(name));
  const link = behindLink(root, ctx, deps);
  if (!names.length) return noJobs("review", root, link, deps, apply, record);
  deps.log("");
  deps.log(`review job directories under ${root}:`);
  const read = sizeReader(deps, JOB_SIZES_MS, "review job directories");
  const sizes = await Promise.all(names.map((name) => (link ? { size: null, note: "" } : read(path.join(root, name)))));
  if (apply && !link) listProcessesAgain(ctx, deps);
  const jobCtx = { ...ctx, worktreeInventory: ctx.worktreeInventory ?? worktreeInventory(ctx, deps) };
  const verdicts = await mapLimit(names, GH_CONCURRENCY, async (name) => (link ? { remove: false, reason: link } : classifyJobAsync(name, path.join(root, name), deps, jobCtx)));
  return settleJobs(root, names, verdicts, sizes, ctx, deps, apply, record);
}

export const filerJobRootOf = (mainRoot) => `${path.resolve(mainRoot)}.filer-jobs`;

export function classifyFilerJob(dir, deps, ctx) {
  const why = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];
  const file = path.join(dir, "owner.json");
  let record;
  try {
    if (!deps.lstat(file).isFile()) return { remove: false, reason: "its owner.json is not a file; left for a person" };
    record = JSON.parse(deps.readFile(file));
  } catch (err) {
    return { remove: false, reason: err?.code === "ENOENT" ? `holds no owner.json, so whose run it was cannot be told${BY_NAME}` : `its owner.json could not be read (${why(err)})` };
  }
  const keep = [];
  const protection = jobProtection(dir, deps, ctx);
  if (protection) keep.push(protection);
  let lock = null;
  try {
    lock = deps.readFile(`${file}.lock`);
  } catch (err) {
    if (err?.code !== "ENOENT") keep.push(`its ownership lock could not be read (${why(err)})`);
  }
  if (lock !== null) {
    let pid;
    try { pid = JSON.parse(lock)?.pid; } catch { pid = undefined; }
    if (!Number.isSafeInteger(pid)) keep.push("its ownership lock names no process");
    else if (deps.pidAlive(pid) && pid !== deps.pid()) keep.push(`its ownership lock names pid ${pid}, still running`);
  }
  let finished;
  if (record?.state === "removed") finished = "its run removed its tree";
  else if (typeof record?.tree !== "string" || !path.isAbsolute(record.tree)) keep.push("its owner.json names no absolute tree and does not report it removed");
  else if (ctx.worktrees.reason) keep.push(ctx.worktrees.reason);
  else if (ctx.worktrees.entries.some((entry) => samePath(entry.path, record.tree))) keep.push(`its tree ${record.tree} is still a registered worktree`);
  else if (deps.exists(record.tree)) keep.push(`its tree ${record.tree} is still there`);
  else finished = `its tree ${record.tree} is gone and registered nowhere`;
  const held = runHold({ session: record?.owner }, ctx, deps);
  if (held) keep.push(held);
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: `a finished filing run: ${finished}` };
}

export async function cleanFilerJobs(ctx, deps, apply, record, only = null) {
  const root = filerJobRootOf(ctx.mainRoot);
  const names = deps.listDirs(root).filter((name) => !only || only(name));
  const link = behindLink(root, ctx, deps);
  if (!names.length) return noJobs("filer", root, link, deps, apply, record);
  const log = deps.log;
  log("");
  log(`filer job directories under ${root}:`);
  const inventory = ctx.worktreeInventory ?? worktreeInventory(ctx, deps);
  const jobCtx = { ...ctx, worktrees: inventory, worktreeInventory: inventory };
  const rows = [];
  let failed = 0;
  let removable = 0;
  let bytes = 0;
  for (const name of names) {
    const dir = path.join(root, name);
    const verdict = link ? { remove: false, reason: link } : classifyFilerJob(dir, deps, jobCtx);
    const size = link ? null : await deps.scan(dir).then((s) => s.bytes, () => null);
    let decision = verdict.remove ? "remove" : "keep";
    let why = verdict.reason;
    if (verdict.remove) {
      removable++;
      bytes += size ?? 0;
    }
    if (apply) {
      if (!verdict.remove) decision = "kept";
      else {
        record({ decision: "removing", path: dir, why });
        try {
          removeJobDir(dir, () => {
            const freshInv = worktreeInventory(ctx, deps);
            const again = unlinked(root, ctx, deps, () => classifyFilerJob(dir, deps, { ...jobCtx, worktrees: freshInv, worktreeInventory: freshInv }));
            if (!again.remove) throw new Refusal(again.reason);
          });
          decision = "removed";
        } catch (err) {
          if (err instanceof Refusal) decision = "kept";
          else { failed++; decision = "failed"; }
          why = `${err.message}; the directory is ${deps.exists(dir) ? "still there" : "gone"}; ${why}`;
        }
      }
      record({ decision, path: dir, why });
    }
    rows.push({ name, decision, why, size });
    log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`);
  }
  log(`${n(names.length, "filer job directory", "filer job directories")}: ${removable} ${apply ? "removable" : "to remove"} (${formatBytes(bytes)}), ${names.length - removable} kept.`);
  return { failed, rows };
}

const REDGREEN_AGE_MS = 24 * 60 * 60 * 1000;

function sparedReason(dir, ctx) {
  const spared = ctx.spared?.find((p) => isInside(p, dir) || isInside(dir, p));
  return spared ? `the retirement that runs this cleanup accepted that ${spared} stays` : null;
}

function useReason(dir, deps, ctx) {
  const spared = sparedReason(dir, ctx);
  if (spared) return spared;
  if (!ctx.processes.ok) return "the processes on this machine could not be listed, so whether one is using it is unknown";
  const users = usersOf(dir, ctx.processes.list, deps.pid());
  return users.length ? `its path is on the command line of ${listSome(users.map((p) => `pid ${p.pid} (${p.name})`), 2)}` : null;
}

const hours = (ms) => `${(ms / 3_600_000).toFixed(1)} h`;

export function classifyRedgreen(dir, deps, ctx) {
  const keep = [];
  const mtime = deps.mtimeMs(dir);
  const age = mtime == null ? null : Date.parse(deps.now()) - mtime;
  if (age == null) keep.push("its age could not be read");
  else if (age < REDGREEN_AGE_MS) keep.push(`written ${hours(age)} ago, under the ${hours(REDGREEN_AGE_MS)} threshold; a run's report may still cite its logs`);
  let owner = null;
  try {
    owner = JSON.parse(deps.readFile(path.join(dir, "owner.json")));
  } catch {
  }
  const ownerPid = owner?.pid;
  if (ownerPid !== deps.pid()) {
    const starts = typeof owner?.start === "string" && owner.start ? new Set([owner.start]) : new Set();
    const alive = recordedProcessAlive(ownerPid, starts, deps);
    if (alive === true) keep.push(`its owner.json names pid ${ownerPid}, which is running; a red/green run may still be restoring from it`);
    else if (alive === "unreadable") keep.push(`its owner.json names pid ${ownerPid}, whose start time cannot be read, so whether it is the recorded one is unknown; a red/green run may still be restoring from it`);
  }
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: `a redgreen snapshot last written ${hours(age)} ago` };
}

export function classifyAged(dir, deps, ctx, scan, what, limitMs) {
  const keep = [];
  const own = deps.mtimeMs(dir);
  const age = own == null || !scan ? null : Date.parse(deps.now()) - Math.max(own, scan.newestMs ?? own);
  if (age == null) keep.push("when anything in it was last written could not be read");
  else if (age < limitMs) keep.push(`last written ${hours(age)} ago, under the ${hours(limitMs)} limit`);
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: `${what}, last written ${hours(age)} ago, past the ${hours(limitMs)} limit` };
}

const aged = (what, limitMs) => (dir, deps, ctx, scan) => classifyAged(dir, deps, ctx, scan, what, limitMs);

const REUSED_PID_MARGIN_MS = 60 * 60 * 1000;

function startedAfterMaking(dir, holder, deps) {
  try {
    const madeMs = deps.lstat(dir).birthtimeMs;
    return madeMs > 0 && Date.parse(deps.now()) - holder.age > madeMs + REUSED_PID_MARGIN_MS;
  } catch {
    return false;
  }
}

const PLAYWRIGHT_BROWSER = /--remote-debugging-p(?:ipe|ort)|-juggler-pipe|--inspector-pipe/;
const BROWSER_START_MS = 3 * 60 * 1000;

function runningBrowserReason(dir, deps, ctx) {
  let madeMs = 0;
  try { madeMs = deps.lstat(dir).birthtimeMs; } catch {}
  for (const p of ctx.processes.list) {
    if (!PLAYWRIGHT_BROWSER.test(p.cmd ?? "") || /--type=/.test(p.cmd)) continue;
    const named = `pid ${p.pid} (${p.name})`;
    if (!(madeMs > 0) || p.age == null) return `whether the running browser ${named} uses it is unknown`;
    if (Math.abs(Date.parse(deps.now()) - p.age - madeMs) <= BROWSER_START_MS) return `${named} is a browser that Playwright started when this folder was made`;
  }
  return null;
}

export function classifyPlaywright(dir, deps, ctx, scan) {
  const verdict = classifyAged(dir, deps, ctx, scan, "left by a killed Playwright browser", SCRATCH_AGE_MS);
  if (!verdict.remove || !PLAYWRIGHT_ARTIFACTS_NAME.test(path.basename(dir))) return verdict;
  const running = runningBrowserReason(dir, deps, ctx);
  return running ? { remove: false, reason: running } : verdict;
}

const playwrightFolders = (root, deps) => ({ label: `Playwright browser folders under ${root}`, root, names: deps.listDirs(root).filter((d) => PLAYWRIGHT_SCRATCH_NAME.test(d)), classify: classifyPlaywright });

export function classifyCheckScratch(dir, deps, ctx, scan) {
  const verdict = classifyAged(dir, deps, ctx, scan, "scratch of a tooling check that was stopped", SCRATCH_AGE_MS);
  const pid = checkScratchPid(path.basename(dir));
  const holder = ctx.processes.ok ? ctx.processes.list.find((p) => p.pid === pid) : null;
  const reused = holder?.age != null && startedAfterMaking(dir, holder, deps);
  if (!holder || reused) return verdict;
  const running = `the check that made it (pid ${pid}) is still running`;
  return { remove: false, reason: verdict.remove ? running : `${running}; ${verdict.reason}` };
}

export function classifyTestRun(dir, deps, ctx, scan = null) {
  let run;
  try {
    run = JSON.parse(deps.readFile(path.join(dir, "run.json")));
  } catch (err) {
    if (err.code === "ENOENT") {
      const verdict = classifyAged(dir, deps, ctx, scan, "a test-suite run that stopped before it wrote its run.json", SCRATCH_AGE_MS);
      return verdict.remove ? verdict : { remove: false, reason: `its run.json could not be read (ENOENT); a run may be starting; ${verdict.reason}` };
    }
    return { remove: false, reason: `its run.json could not be read (${err.code ?? String(err.message).split("\n")[0]}); a run may be starting` };
  }
  const keep = [];
  const ownerPid = run?.owner?.pid;
  if (run?.active !== false) {
    const starts = typeof run?.owner?.start === "string" && run.owner.start ? new Set([run.owner.start]) : new Set();
    const alive = recordedProcessAlive(ownerPid, starts, deps);
    if (alive === true) keep.push(`run.json reports it active and its coordinator pid ${ownerPid} is running`);
    else if (alive === "unreadable") keep.push(`run.json reports it active and its coordinator pid ${ownerPid}'s start time cannot be read, so whether it is the recorded one is unknown`);
    else if (!Number.isInteger(ownerPid)) keep.push("run.json reports it active and names no coordinator pid");
  }
  const children = [];
  const unreadableChildren = [];
  for (const a of Array.isArray(run?.attempts) ? run.attempts : []) {
    if (["passed", "failed", "interrupted"].includes(a?.status)) continue;
    const pid = a?.child?.pid;
    const starts = typeof a?.child?.start === "string" && a.child.start ? new Set([a.child.start]) : new Set();
    const alive = recordedProcessAlive(pid, starts, deps);
    if (alive === true) children.push(pid);
    else if (alive === "unreadable") unreadableChildren.push(pid);
  }
  if (children.length) keep.push(`an unfinished attempt's child is still running (pid ${children.join(", ")})`);
  if (unreadableChildren.length) keep.push(`an unfinished attempt's child pid's start time cannot be read, so whether it is the recorded one is unknown (pid ${unreadableChildren.join(", ")})`);
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: run.active === false ? "a finished test-suite run" : `a test-suite run whose coordinator pid ${ownerPid} is dead` };
}

const DIRECT_RUN_AGE_MS = 24 * 60 * 60 * 1000;

export function classifyDirectRun(dir, deps, ctx, scan = null) {
  const verdict = classifyTestRun(dir, deps, ctx, scan);
  const file = path.join(dir, "run.json");
  const mtime = deps.mtimeMs(file);
  if (mtime == null) return verdict.remove && deps.exists(file) ? { remove: false, reason: "the age of its run.json could not be read" } : verdict;
  const age = Date.parse(deps.now()) - mtime;
  if (age >= DIRECT_RUN_AGE_MS) return { ...verdict, reason: `${verdict.reason}, last written ${hours(age)} ago` };
  const young = `its run.json was written ${hours(age)} ago, under the ${hours(DIRECT_RUN_AGE_MS)} threshold; a session may still be reading the run's logs`;
  return { remove: false, reason: verdict.remove ? young : `${verdict.reason}; ${young}` };
}

async function listOtherScratch(tmp, covered, deps, apply, record) {
  let entries;
  try {
    entries = deps.readEntries(tmp);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    deps.log("");
    deps.log(`other entries under ${tmp} could not be listed (${err.code ?? err.message}).`);
    return [];
  }
  const others = entries.filter((e) => !covered.has(e.name) && e.name !== ".gitignore");
  if (!others.length) return [];
  deps.log("");
  deps.log(`other entries under ${tmp}, which no rule covers:`);
  const rows = [];
  for (const entry of others) {
    const file = path.join(tmp, entry.name);
    let stat = null;
    try { stat = deps.lstat(file); } catch { stat = null; }
    const scan = entry.isDirectory() ? await deps.scan(file).catch(() => null) : null;
    const size = entry.isDirectory() ? scan?.bytes ?? null : stat?.size ?? null;
    const times = [stat?.mtimeMs, scan?.newestMs].filter((t) => t != null);
    const written = times.length ? `last written ${hours(Date.parse(deps.now()) - Math.max(...times))} ago` : "when it was last written could not be read";
    const partial = scan?.unreadable.length ? `; ${unreadIn(scan, file)}, so its size is partial` : "";
    const why = `${written}${partial}; no rule covers it; left for a person`;
    const decision = apply ? "kept" : "keep";
    if (apply) record({ decision, path: file, why });
    rows.push({ path: file, decision, why, size });
    deps.log(`${decision.padEnd(DECISION_WIDTH)}  ${entry.name}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`);
  }
  deps.log(`${n(others.length, "other entry", "other entries")} (${formatBytes(rows.reduce((sum, r) => sum + (r.size ?? 0), 0))}), all kept.`);
  return rows;
}

export async function cleanScratch(ctx, deps, apply, record, { others = true, suiteRun = classifyTestRun } = {}) {
  const tmp = path.join(ctx.mainRoot, ".tmp");
  const suites = path.join(ctx.mainRoot, ".git", "test-suites");
  const groups = [
    { label: `redgreen snapshots under ${tmp}`, root: tmp, names: deps.listDirs(tmp).filter((d) => /^redgreen-/.test(d)), classify: classifyRedgreen },
    { label: `test-suite runs under ${tmp}`, root: tmp, names: deps.listDirs(tmp).filter((d) => /^impower-suite-direct-/.test(d)), classify: classifyDirectRun },
    { label: `test-suite runs under ${suites}`, root: suites, names: deps.listDirs(suites), classify: suiteRun },
    { label: `driver scratch and caches under ${tmp}`, root: tmp, names: deps.listDirs(tmp).filter((d) => CHECKOUT_SCRATCH_NAME.test(d)), classify: aged("driver scratch or a cache", SCRATCH_AGE_MS) },
    playwrightFolders(tmp, deps),
  ];
  const { failed, rows } = await cleanGroups(groups, ctx, deps, apply, record);
  const covered = new Set(groups.filter((g) => g.root === tmp).flatMap((g) => g.names));
  if (others) rows.push(...await listOtherScratch(tmp, covered, deps, apply, record));
  return { failed, rows };
}

async function cleanGroups(groups, ctx, deps, apply, record) {
  const log = deps.log;
  let failed = 0;
  const rows = [];
  for (const g of groups) {
    if (!g.names.length) continue;
    log("");
    log(`${g.label}:`);
    let removable = 0;
    let bytes = 0;
    for (const name of g.names) {
      const dir = path.join(g.root, name);
      const scan = await deps.scan(dir).catch(() => null);
      const size = scan?.bytes ?? null;
      const verdict = unless(g.classify(dir, deps, ctx, scan), () => holdingReason(dir, scan, ctx, deps, apply, { any: !g.ownRepositories }));
      let decision = verdict.remove ? "remove" : "keep";
      let why = verdict.reason;
      if (verdict.remove) {
        removable++;
        bytes += size ?? 0;
      }
      if (apply) {
        if (!verdict.remove) decision = "kept";
        else {
          record({ decision: "removing", path: dir, why });
          try {
            deps.removeScratch(dir);
            decision = "removed";
          } catch (err) {
            failed++;
            decision = "failed";
            why = `${err.message}; the directory is ${deps.exists(dir) ? "still there" : "gone"}; ${why}`;
          }
        }
        record({ decision, path: dir, why });
      }
      rows.push({ path: dir, decision, why, size });
      log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`);
    }
    log(`${n(g.names.length, "directory", "directories")}: ${removable} ${apply ? "removable" : "to remove"} (${formatBytes(bytes)}), ${g.names.length - removable} kept.`);
  }
  return { failed, rows };
}

export function recoveredReason(file, deps, ctx) {
  let text;
  try {
    text = deps.readFile(file);
  } catch (err) {
    return `it could not be read (${err.code ?? err.message}), so whether a process it names still runs is unknown`;
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  const helpers = record?.supervision;
  for (const named of [record?.owner, record?.child, record?.root, helpers?.launcher, helpers?.helper, helpers?.root]) {
    if (!named?.pid) continue;
    const alive = recordedProcessAlive(named.pid, new Set(named.start ? [String(named.start)] : []), deps, ctx.processStarts);
    if (alive === true) return `it names pid ${named.pid}, which is running`;
    if (alive === "unreadable") return `it names pid ${named.pid}, whose start time cannot be read, so whether it is the recorded one is unknown`;
  }
  return null;
}

export function servedLogReason(file, data, deps, ctx) {
  const port = VSCODE_LOG_NAME.exec(path.basename(file))[1];
  const serves = new RegExp(`--port[\\s"=]+${port}(?!\\d)`);
  const server = usersOf(data, ctx.processes.list, deps.pid()).find((p) => serves.test(p.cmd));
  return server ? `pid ${server.pid} (${server.name}) serves port ${port} and writes it` : null;
}

function cleanAgedFiles({ label, root, match, limitMs, usedBy = () => null }, ctx, deps, apply, record) {
  const names = (deps.listFiles?.(root) ?? []).filter((name) => match.test(name));
  if (!names.length) return { failed: 0, rows: [] };
  const ageOf = (stat) => Date.parse(deps.now()) - stat.mtimeMs;
  const past = `last written over ${hours(limitMs)} ago, the limit`;
  const rows = [];
  const gone = [];
  let failed = 0;
  let young = 0;
  deps.log("");
  deps.log(`${label}:`);
  const row = (decision, name, size, why) => {
    rows.push({ path: path.join(root, name), decision, why, size });
    deps.log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`);
  };
  for (const name of names) {
    const file = path.join(root, name);
    let size = null;
    let why;
    try {
      const stat = deps.lstat(file);
      size = stat.size;
      if (ageOf(stat) < limitMs) {
        young++;
        continue;
      }
      why = useReason(file, deps, ctx) ?? usedBy(file);
    } catch (err) {
      why = `its age could not be read (${err.code ?? err.message})`;
    }
    if (!why && apply) {
      record({ decision: "removing", path: file, why: past });
      try {
        deps.removeFile(file);
        record({ decision: "removed", path: file, why: past });
      } catch (err) {
        failed++;
        const note = `${err.code ?? err.message}; the file is ${deps.exists(file) ? "still there" : "gone"}; ${past}`;
        record({ decision: "failed", path: file, why: note });
        row("failed", name, size, note);
        continue;
      }
    }
    if (why) {
      if (apply) record({ decision: "kept", path: file, why });
      row(apply ? "kept" : "keep", name, size, why);
    } else gone.push(size);
  }
  const bytes = gone.reduce((sum, size) => sum + size, 0);
  if (gone.length) row(apply ? "removed" : "remove", `(${n(gone.length, "file")})`, bytes, past);
  deps.log(`${n(names.length, "file")}: ${gone.length} ${apply ? "removed" : "to remove"} (${formatBytes(bytes)}), ${names.length - gone.length} kept, ${young} of them under the ${hours(limitMs)} limit.`);
  return { failed, rows };
}

export async function cleanMachineScratch(ctx, deps, apply, record) {
  const temp = deps.tmpdir?.();
  if (!temp) return { failed: 0, rows: [] };
  const data = vscodeDataDir(temp);
  const { projects, builds, logs } = vscodeLayout(data);
  const cache = githubCacheDir(temp);
  const suite = deps.suiteRoot;
  const processes = apply ? deps.processes() : ctx.processes;
  const now = { ...ctx, processes, processStarts: processStartsOf(processes) };
  const dirs = await cleanGroups([
    { label: `driver scratch under ${temp}`, root: temp, names: deps.listDirs(temp).filter((d) => SCRATCH_NAME.test(d)), classify: aged("driver scratch", SCRATCH_AGE_MS) },
    playwrightFolders(temp, deps),
    { label: `tooling-check scratch under ${temp}`, root: temp, names: deps.listDirs(temp).filter((d) => CHECK_SCRATCH_NAME.test(d)), classify: classifyCheckScratch, ownRepositories: true },
    { label: `VS Code projects under ${projects}`, root: projects, names: deps.listDirs(projects), classify: aged("a served project", VSCODE_PROJECT_AGE_MS) },
    { label: `VS Code builds under ${builds}`, root: builds, names: deps.listDirs(builds), classify: aged("a VS Code build, which `up` downloads again", VSCODE_BUILD_AGE_MS) },
  ], now, deps, apply, record);
  const files = [
    { label: `VS Code server logs under ${logs}`, root: logs, match: VSCODE_LOG_NAME, limitMs: VSCODE_LOG_AGE_MS, usedBy: (file) => servedLogReason(file, data, deps, now) },
    { label: `GitHub answers cached under ${cache}`, root: cache, match: GITHUB_CACHE_NAME, limitMs: GITHUB_CACHE_AGE_MS },
    ...(suite ? [{ label: `test-suite recovery archives under ${suite}`, root: suite, match: recoveredName, limitMs: recoveredAgeMs, usedBy: (file) => recoveredReason(file, deps, now) }] : []),
  ].map((group) => cleanAgedFiles(group, now, deps, apply, record));
  return { failed: files.reduce((sum, r) => sum + r.failed, dirs.failed), rows: [dirs, ...files].flatMap((r) => r.rows) };
}

export function classifyBranch(branch, tip, ctx, deps) {
  const remote = `origin/${branch}`;
  const remoteExists = tryExec(deps, "git", ["rev-parse", "--verify", "-q", `refs/remotes/${remote}`], ctx.mainRoot).status === 0;
  const remoteState = remoteExists ? `${remote} still exists` : `no ${remote}`;
  const own = tryExec(deps, "git", ["rev-list", "--count", `refs/heads/${branch}`, "^refs/remotes/origin/main"], ctx.mainRoot);
  if (own.status !== 0) return { remove: false, reason: `whether its commits are on origin/main could not be read (${own.err || own.out}); left for a person` };
  const count = Number(own.out);
  if (count === 0) return { remove: true, reason: `every commit on it is on origin/main and no worktree holds it; ${remoteState}` };
  const pr = mergedPullRequest(branch, tip, ctx, deps);
  if (pr) return { remove: true, reason: `merged by pull request #${pr.number}, squashed or rebased onto origin/main at this tip, and no worktree holds it; ${remoteState}` };
  const unpushed = remoteExists ? tryExec(deps, "git", ["rev-list", "--count", `refs/heads/${branch}`, "^refs/remotes/origin/main", `^refs/remotes/${remote}`], ctx.mainRoot) : own;
  const pushed = unpushed.status === 0 && Number(unpushed.out) === 0;
  return { remove: false, reason: `${n(count, "commit")} not on origin/main${remoteExists ? pushed ? ` (all on ${remote}; a pull request may be open)` : ` (${unpushed.status === 0 ? n(Number(unpushed.out), "commit") : "some"} on neither origin/main nor ${remote})` : `, and no ${remote} holds them`}; no worktree holds it; left for a person` };
}

async function classifyBranchAsync(branch, tip, ctx, deps) {
  const remote = `origin/${branch}`;
  const [remoteCheck, own] = await Promise.all([
    tryExecAsync(deps, "git", ["rev-parse", "--verify", "-q", `refs/remotes/${remote}`], ctx.mainRoot),
    tryExecAsync(deps, "git", ["rev-list", "--count", `refs/heads/${branch}`, "^refs/remotes/origin/main"], ctx.mainRoot),
  ]);
  const remoteExists = remoteCheck.status === 0;
  const remoteState = remoteExists ? `${remote} still exists` : `no ${remote}`;
  if (own.status !== 0) return { remove: false, reason: `whether its commits are on origin/main could not be read (${own.err || own.out}); left for a person` };
  const count = Number(own.out);
  if (count === 0) return { remove: true, reason: `every commit on it is on origin/main and no worktree holds it; ${remoteState}` };
  const pr = await mergedPullRequestAsync(branch, tip, ctx, deps);
  if (pr) return { remove: true, reason: `merged by pull request #${pr.number}, squashed or rebased onto origin/main at this tip, and no worktree holds it; ${remoteState}` };
  const unpushed = remoteExists ? await tryExecAsync(deps, "git", ["rev-list", "--count", `refs/heads/${branch}`, "^refs/remotes/origin/main", `^refs/remotes/${remote}`], ctx.mainRoot) : own;
  const pushed = unpushed.status === 0 && Number(unpushed.out) === 0;
  return { remove: false, reason: `${n(count, "commit")} not on origin/main${remoteExists ? pushed ? ` (all on ${remote}; a pull request may be open)` : ` (${unpushed.status === 0 ? n(Number(unpushed.out), "commit") : "some"} on neither origin/main nor ${remote})` : `, and no ${remote} holds them`}; no worktree holds it; left for a person` };
}

function settleBranches(rows, ctx, deps, apply, record) {
  const log = deps.log;
  if (!rows.length) return { failed: 0, rows: [] };
  log("");
  log(`local branches no worktree holds in ${ctx.mainRoot}:`);
  const width = Math.max(...rows.map((r) => r.branch.length));
  let failed = 0;
  for (const r of rows) {
    r.decision = r.remove ? "remove" : "keep";
    if (apply) {
      if (!r.remove) r.decision = "kept";
      else {
        record({ decision: "removing", branch: r.branch, why: r.reason });
        const again = classifyBranch(r.branch, r.tip, ctx, deps);
        if (!again.remove) {
          r.decision = "kept";
          r.reason = `changed since it was classified: ${again.reason}`;
        } else {
          const del = deps.exec("git", ["branch", "-D", r.branch], ctx.mainRoot);
          r.decision = del.status === 0 ? "removed" : "failed";
          if (del.status !== 0) {
            failed++;
            r.reason = `git branch -D ${r.branch} failed (${del.err || del.out}); ${r.reason}`;
          }
        }
      }
      record({ decision: r.decision, branch: r.branch, why: r.reason });
    }
    log(`${r.decision.padEnd(DECISION_WIDTH)}  ${r.branch.padEnd(width)}  ${r.reason}`);
  }
  const gone = rows.filter((r) => r.decision === "remove" || r.decision === "removed").length;
  log(`${n(rows.length, "local branch", "local branches")} no worktree holds: ${gone} ${apply ? "removed" : "to remove"}, ${rows.length - gone} kept${failed ? `, ${failed} failed` : ""}.`);
  return { failed, rows };
}

export function cleanBranches(ctx, deps, apply, record, entries, stranded = []) {
  const log = deps.log;
  const list = tryExec(deps, "git", ["for-each-ref", "--format=%(refname:short)%09%(objectname)", "refs/heads"], ctx.mainRoot);
  if (list.status !== 0) {
    log("");
    log(`local branches could not be listed (${list.err || list.out}); none was judged`);
    return { failed: 0, rows: [] };
  }
  const held = new Set([...entries.map((e) => e.branch), ...stranded].filter(Boolean));
  const candidates = [];
  for (const line of list.out.split(/\r?\n/)) {
    const [branch, tip] = line.split("\t");
    if (!branch || ctx.defaultBranches.has(branch) || held.has(branch)) continue;
    candidates.push({ branch, tip });
  }
  const rows = candidates.map(({ branch, tip }) => ({ branch, tip, ...classifyBranch(branch, tip, ctx, deps) }));
  return settleBranches(rows, ctx, deps, apply, record);
}

async function cleanBranchesAsync(ctx, deps, apply, record, entries, stranded = []) {
  const log = deps.log;
  const list = await tryExecAsync(deps, "git", ["for-each-ref", "--format=%(refname:short)%09%(objectname)", "refs/heads"], ctx.mainRoot);
  if (list.status !== 0) {
    log("");
    log(`local branches could not be listed (${list.err || list.out}); none was judged`);
    return { failed: 0, rows: [] };
  }
  const held = new Set([...entries.map((e) => e.branch), ...stranded].filter(Boolean));
  const candidates = [];
  for (const line of list.out.split(/\r?\n/)) {
    const [branch, tip] = line.split("\t");
    if (!branch || ctx.defaultBranches.has(branch) || held.has(branch)) continue;
    candidates.push({ branch, tip });
  }
  const rows = await mapLimit(candidates, GIT_CONCURRENCY, async ({ branch, tip }) => ({ branch, tip, ...(await classifyBranchAsync(branch, tip, ctx, deps)) }));
  return settleBranches(rows, ctx, deps, apply, record);
}

const REMOTE_BRANCHES_QUERY = "query($owner:String!,$name:String!,$endCursor:String){repository(owner:$owner,name:$name){refs(refPrefix:\"refs/heads/\",first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{name target{oid} branchProtectionRule{id} rules(first:1){totalCount} associatedPullRequests(first:50,states:[OPEN,MERGED]){nodes{number state headRefOid baseRefName}}}}}}";
const REMOTE_BRANCH_ROWS = ".data.repository.refs.nodes[] | {name, tip: .target.oid, protected: (.branchProtectionRule != null or (.rules.totalCount // 0) > 0), pulls: [.associatedPullRequests.nodes[] | {number, state, head: .headRefOid, base: .baseRefName}]}";
const OPEN_PULL_ROWS = ".[] | {number, head: .head.ref, headRepo: (.head.repo.full_name // null), base: .base.ref}";

const jsonLines = (out) => out.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));

export function classifyRemoteBranch({ name, tip, ahead, listed, bases, defaultBranches }) {
  const keep = (reason) => ({ remove: false, reason });
  if (!listed) return keep("GitHub's branch list does not hold it; left for a person");
  if (listed.tip !== tip) return keep(`it moved to ${listed.tip} during this run`);
  if (listed.protected) return keep("a branch protection rule or ruleset covers it");
  const open = [...new Set([...listed.pulls.filter((p) => p.state === "OPEN").map((p) => p.number), ...(bases.get(name) ?? [])])];
  if (open.length) return keep(`open ${open.map((p) => `pull request #${p}`).join(", ")} uses it`);
  if (ahead === null) return keep("whether its commits are on origin/main could not be read; left for a person");
  const merged = listed.pulls.find((p) => p.state === "MERGED" && p.head === tip && defaultBranches.has(p.base));
  if (merged) return { remove: true, pr: merged.number, reason: `its tip is the head of merged pull request #${merged.number}${ahead ? ", squashed or rebased onto origin/main" : ", and every commit on it is on origin/main"}` };
  if (ahead) return keep(`${n(ahead, "commit")} not on origin/main that no pull request merged into it carried; the remote holds ${ahead === 1 ? "it" : "them"}; left for a person`);
  return keep("every commit on it is on origin/main, but no pull request merged into it came from this tip, which the approval to delete merged branches does not cover; left for a person");
}

function remoteBranchUse(name, tip, ctx, deps) {
  const { owner, name: repository } = githubRepo(ctx, deps);
  for (const filter of [`head=${encodeURIComponent(`${owner}:${name}`)}`, `base=${encodeURIComponent(name)}`]) {
    const r = tryExec(deps, "gh", ["api", `repos/${owner}/${repository}/pulls?state=open&per_page=100&${filter}`, "--jq", ".[].number"], ctx.mainRoot, 60_000);
    if (r.status !== 0) return `whether an open pull request uses it could not be read (${r.err || r.out})`;
    if (r.out) return `open pull request #${r.out.split(/\s+/)[0]} uses it`;
  }
  return mergedPullRequest(name, tip, ctx, deps, { fresh: true }) ? null : "no merged pull request with this tip was found";
}

export async function cleanRemoteBranches(ctx, deps, apply, record) {
  const log = deps.log;
  const repo = githubRepo(ctx, deps);
  if (!repo) return { failed: 0, rows: [] };
  log("");
  const none = (why) => {
    log(`remote branches were not judged: ${why}`);
    return { failed: 0, rows: [] };
  };
  const [list, listing, pulls] = await Promise.all([
    tryExecAsync(deps, "git", ["for-each-ref", "--format=%(refname:lstrip=3)%09%(objectname)%09%(symref)", "refs/remotes/origin"], ctx.mainRoot),
    tryExecAsync(deps, "gh", ["api", "graphql", "--paginate", "-f", `owner=${repo.owner}`, "-f", `name=${repo.name}`, "-f", `query=${REMOTE_BRANCHES_QUERY}`, "--jq", REMOTE_BRANCH_ROWS], ctx.mainRoot, 120_000),
    tryExecAsync(deps, "gh", ["api", "--paginate", `repos/${repo.owner}/${repo.name}/pulls?state=open&per_page=100`, "--jq", OPEN_PULL_ROWS], ctx.mainRoot, 60_000),
  ]);
  for (const [what, r] of [["origin's branches", list], ["GitHub's branch list", listing], ["the open pull requests", pulls]]) if (r.status !== 0) return none(`${what} could not be read (${r.err || r.out})`);
  let listed, bases;
  try {
    listed = new Map(jsonLines(listing.out).map((b) => [b.name, b]));
    bases = new Map();
    for (const p of jsonLines(pulls.out)) {
      const sameRepo = p.headRepo?.toLowerCase() === `${repo.owner}/${repo.name}`.toLowerCase();
      for (const name of [p.base, ...(sameRepo ? [p.head] : [])]) bases.set(name, [...(bases.get(name) ?? []), p.number]);
    }
  } catch (err) {
    return none(`GitHub's answer could not be read (${err.message})`);
  }
  const candidates = list.out.split(/\r?\n/).filter(Boolean).map((line) => line.split("\t")).filter(([name, , symref]) => name && !symref && !ctx.defaultBranches.has(name));
  const rows = await mapLimit(candidates, GIT_CONCURRENCY, async ([name, tip]) => {
    const own = await tryExecAsync(deps, "git", ["rev-list", "--count", tip, "^refs/remotes/origin/main"], ctx.mainRoot);
    return { branch: name, tip, ...classifyRemoteBranch({ name, tip, ahead: own.status === 0 ? Number(own.out) : null, listed: listed.get(name), bases, defaultBranches: ctx.defaultBranches }) };
  });
  if (!rows.length) return { failed: 0, rows };
  log(`branches on origin (${repo.owner}/${repo.name}):`);
  const width = Math.max(...rows.map((r) => r.branch.length));
  let failed = 0;
  for (const r of rows) {
    r.decision = r.remove ? "remove" : "keep";
    if (apply) {
      if (!r.remove) r.decision = "kept";
      else {
        const used = remoteBranchUse(r.branch, r.tip, ctx, deps);
        if (used) {
          r.decision = "kept";
          r.reason = `changed since it was classified: ${used}`;
        } else {
          record({ decision: "removing", remoteBranch: r.branch, tip: r.tip, why: r.reason });
          const del = tryExec(deps, "git", ["push", "-q", `--force-with-lease=refs/heads/${r.branch}:${r.tip}`, "origin", `:refs/heads/${r.branch}`], ctx.mainRoot, 60_000);
          r.decision = del.status === 0 ? "removed" : "failed";
          if (del.status !== 0) {
            failed++;
            r.reason = `the remote did not delete it (${del.err || del.out}); ${r.reason}`;
          }
        }
        record({ decision: r.decision, remoteBranch: r.branch, tip: r.tip, why: r.reason });
      }
    }
    log(`${r.decision.padEnd(DECISION_WIDTH)}  ${r.branch.padEnd(width)}  ${r.reason}`);
  }
  const gone = rows.filter((r) => r.decision === "remove" || r.decision === "removed").length;
  log(`${n(rows.length, "remote branch", "remote branches")}: ${gone} ${apply ? "removed" : "to remove"}, ${rows.length - gone} kept${failed ? `, ${failed} failed` : ""}.`);
  return { failed, rows };
}

const ROOT_FILE_AGE_MS = 24 * 60 * 60 * 1000;

export function classifyRootFile(file, deps, ctx, where = "under the worktrees root, where only worktrees live") {
  const keep = [];
  const mtime = deps.mtimeMs(file);
  const age = mtime == null ? null : Date.parse(deps.now()) - mtime;
  if (age == null) keep.push("its age could not be read");
  else if (age < ROOT_FILE_AGE_MS) keep.push(`written ${hours(age)} ago, under the ${hours(ROOT_FILE_AGE_MS)} threshold; a session may still be writing it`);
  const using = useReason(file, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: `a file ${where}, last written ${hours(age)} ago` };
}

function classifyEmptiedFolder(dir, deps, ctx) {
  const using = useReason(dir, deps, ctx);
  return using ? { remove: false, reason: using } : { remove: true, reason: "an empty type folder whose worktrees are gone" };
}

export function cleanRootFiles(ctx, deps, apply, record, entries) {
  const emptied = (ctx.emptiedFolders ?? []).filter((p) => deps.exists(p) && !entries.some((e) => isUnder(e.path, p)));
  const files = [ctx.root, ...typeFolders(entries, ctx.root, deps.listDirs), ...emptied].flatMap((folder) => {
    const names = deps.listFiles?.(folder) ?? [];
    if (!names.length) return [];
    const atRoot = folder === ctx.root;
    const nesting = nestingIn(folder, ctx, deps, apply);
    if (!atRoot && nesting.around) return [];
    const itself = itselfReason(folder, ctx, deps, apply, nesting);
    const blocked = itself && `${atRoot ? "the worktrees root" : folder} cannot be cleaned: ${itself}`;
    return names.map((name) => ({ file: path.join(folder, name), blocked }));
  });
  const folders = emptied.filter((p) => deps.isEmptyDir(p)).map((p) => ({ file: p, folder: true }));
  return settleFiles([...files, ...folders], ctx, deps, apply, record, { base: ctx.root, place: "under the worktrees root" });
}

export function cleanJobFiles(ctx, deps, apply, record) {
  const results = [["review", jobRootOf(ctx.mainRoot)], ["filer", filerJobRootOf(ctx.mainRoot)], ["writer", writerJobRootOf(ctx.mainRoot)]].map(([kind, root]) => {
    const names = deps.listFiles?.(root) ?? [];
    if (!names.length) return { failed: 0, rows: [] };
    const nesting = nestingIn(root, ctx, deps, apply);
    const link = behindLink(root, ctx, deps);
    const itself = link ?? (nesting.around ? `it is inside the worktree ${nesting.around}` : itselfReason(root, ctx, deps, apply, nesting));
    const blocked = itself && `the ${kind} job folder cannot be cleaned: ${itself}`;
    const place = `directly under the ${kind} job folder`;
    return settleFiles(names.map((name) => ({ file: path.join(root, name), blocked, unopened: Boolean(link), late: () => behindLink(root, ctx, deps) })), ctx, deps, apply, record, { base: root, place, where: `${place}, where only job directories live` });
  });
  return { failed: results.reduce((sum, r) => sum + r.failed, 0), rows: results.flatMap((r) => r.rows) };
}

function settleFiles(files, ctx, deps, apply, record, { base, place, where }) {
  if (!files.length) return { failed: 0, rows: [] };
  const log = deps.log;
  log("");
  log(`files under ${base}:`);
  const rows = [];
  let failed = 0;
  let removable = 0;
  let bytes = 0;
  for (const { file, blocked, folder, unopened, late } of files) {
    const name = path.relative(base, file);
    const verdict = unopened ? { remove: false, reason: blocked } : folder ? classifyEmptiedFolder(file, deps, ctx) : unless(classifyRootFile(file, deps, ctx, where), () => blocked);
    let size = null;
    try { size = unopened ? null : folder ? 0 : deps.lstat(file).size; } catch { size = null; }
    let decision = verdict.remove ? "remove" : "keep";
    let why = verdict.reason;
    if (verdict.remove) {
      removable++;
      bytes += size ?? 0;
    }
    if (apply) {
      if (!verdict.remove) decision = "kept";
      else {
        record({ decision: "removing", path: file, why });
        try {
          const link = late?.();
          if (link) throw new Refusal(link);
          if (folder) deps.removeEmptyDir(file);
          else deps.removeFile(file);
          decision = "removed";
          const notes = [];
          removeEmptyParent(file, ctx.root, ctx, deps, notes);
          why = [why, ...notes].join("; ");
        } catch (err) {
          if (err instanceof Refusal) decision = "kept";
          else { failed++; decision = "failed"; }
          why = `${err.code ?? err.message}; the ${folder ? "folder" : "file"} is ${deps.exists(file) ? "still there" : "gone"}; ${why}`;
        }
      }
      record({ decision, path: file, why });
    }
    rows.push({ name, decision, why, size });
    log(`${decision.padEnd(DECISION_WIDTH)}  ${name}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`);
  }
  const folders = files.filter((f) => f.folder).length;
  log(`${n(files.length - folders, "file")}${folders ? ` and ${n(folders, "empty type folder")}` : ""} ${place}: ${removable} ${apply ? "removable" : "to remove"} (${formatBytes(bytes)}), ${files.length - removable} kept.`);
  return { failed, rows };
}

export const sessionScratchRoot = (mainRoot, tmpdir) => path.join(tmpdir, "claude", path.resolve(mainRoot).replace(/[^A-Za-z0-9]/g, "-"));

function ticketState(issue, ctx, deps) {
  ctx.ticketStates ??= new Map();
  if (!ctx.ticketStates.has(issue)) {
    let repo = null;
    try { repo = ticketsRepo(); } catch { repo = null; }
    const r = repo ? tryExec(deps, "gh", ["api", `repos/${repo}/issues/${issue}`, "--jq", ".state"], ctx.mainRoot, 60_000) : { status: null, err: "the tickets repository could not be read from .agents/repos.json" };
    ctx.ticketStates.set(issue, /^(open|closed)$/.test(r.out) && r.status === 0 ? { repo, state: r.out } : { repo, err: r.err || `unexpected output ${JSON.stringify(r.out)}` });
  }
  return ctx.ticketStates.get(issue);
}

async function prefetchTicketStates(items, ctx, deps, folderIssues = []) {
  const issues = new Set(folderIssues);
  for (const item of items) {
    for (const dir of item.dirs) {
      const [, kind, number] = SESSION_ARTIFACT.exec(path.basename(dir)) ?? [null, "writer", null];
      if (kind !== "writer") {
        const issue = Number(number);
        if (Number.isSafeInteger(issue) && issue >= 1) issues.add(issue);
      } else {
        const owner = readOwner(dir, deps);
        if (Number.isSafeInteger(owner?.issue) && owner.issue >= 1 && typeof owner?.worktree === "string" && path.isAbsolute(owner.worktree)) {
          try {
            deps.lstat(owner.worktree);
            issues.add(owner.issue);
          } catch {}
        }
      }
    }
  }
  ctx.ticketStates ??= new Map();
  const missing = [...issues].filter((issue) => !ctx.ticketStates.has(issue));
  if (!missing.length) return;
  let repo = null;
  try { repo = ticketsRepo(); } catch { repo = null; }
  await mapLimit(missing, GH_CONCURRENCY, async (issue) => {
    const r = repo
      ? await ghLimitOf(ctx)(() => tryExecAsync(deps, "gh", ["api", `repos/${repo}/issues/${issue}`, "--jq", ".state"], ctx.mainRoot, 60_000))
      : { status: null, err: "the tickets repository could not be read from .agents/repos.json" };
    ctx.ticketStates.set(issue, /^(open|closed)$/.test(r.out) && r.status === 0 ? { repo, state: r.out } : { repo, err: r.err || `unexpected output ${JSON.stringify(r.out)}` });
  });
}

const CLI_LABEL = "the CLI's checkout folder";
const OUTSIDE_LABEL = "recorded by a ticket folder, in no session scratch folder this tool reads";
const DESKTOP_FOLDERS = [
  { folder: /^[0-9a-f]{16}$/, session: /./, label: "a desktop app project folder" },
  { folder: /^s$/, session: /^[0-9]{12}$/, label: "the desktop app's folder for the sessions of every project" },
];
const SESSION_ARTIFACT = /^(writer|launch|resume)-(\d+)-/;
const worktreesRootOf = (ctx) => ctx.root ?? path.join(path.dirname(ctx.mainRoot), `${path.basename(ctx.mainRoot)}.worktrees`);
const isGone = (p, deps) => {
  try {
    deps.lstat(p);
    return false;
  } catch (err) {
    return ["ENOENT", "ENOTDIR"].includes(err.code);
  }
};
function namesCheckout(worktree, ctx, deps) {
  if (typeof worktree !== "string" || !path.isAbsolute(worktree)) return false;
  const own = [ctx.mainRoot, worktreesRootOf(ctx)];
  const around = [...own, ...(ctx.ownWorktrees ?? [])].filter((p) => isInside(worktree, p));
  for (let at = path.resolve(worktree); around.some((p) => isInside(at, p)); at = path.dirname(at)) {
    if (!isGone(path.join(at, ".git"), deps)) return samePath(at, ctx.mainRoot) || gitLinkOf(at, ctx, deps).ours;
    if (path.dirname(at) === at) break;
  }
  return around.some((p) => own.includes(p) || isGone(p, deps));
}
const readOwner = (dir, deps) => {
  try { return JSON.parse(deps.readFile(path.join(dir, "owner.json"))); } catch { return null; }
};

export function sessionArtifactDirs(scratch, deps) {
  const parents = [scratch, ...deps.listDirs(scratch).filter((name) => !SESSION_ARTIFACT.test(name)).map((name) => path.join(scratch, name))];
  const dirs = [];
  for (const parent of parents) for (const name of deps.listDirs(parent)) if (SESSION_ARTIFACT.test(name)) dirs.push(path.join(parent, name));
  return dirs;
}

export function unrecognisedDirs(scratch, deps, failed) {
  const top = deps.listDirs(scratch, failed);
  if (!isGone(path.join(scratch, ".git"), deps) || ["HEAD", "objects", "refs"].every((name) => !isGone(path.join(scratch, name), deps))) return [scratch];
  const found = [];
  for (const name of top) {
    if (SESSION_ARTIFACT.test(name)) continue;
    const dir = path.join(scratch, name);
    const inside = deps.listDirs(dir);
    if (!inside.some((sub) => SESSION_ARTIFACT.test(sub))) found.push(dir);
    else for (const sub of inside) if (!SESSION_ARTIFACT.test(sub)) found.push(path.join(dir, sub));
  }
  return found;
}

export function foldersLeftIn(scratch, deps) {
  if (scratch === path.dirname(scratch) || isInside(systemTemp(), scratch)) throw new Error("it is not a session's scratch directory");
  return unrecognisedDirs(scratch, deps, (err) => { throw err; });
}

const SCRATCH_BY_NAME = "; `--apply --root <main> --remove <path>` removes it by name, unless its session's work is not finished or a repository inside it stops that";

function unrecognisedReason(dir, scan, foreign, ctx, deps, named) {
  const reasons = [`not a folder this tool knows (writer-<N>-, launch-<N>- or resume-<N>-), so whose it is cannot be told${named ? SCRATCH_BY_NAME : "; left for a person"}`];
  if (foreign) reasons.push(`its session also holds an owner.json naming ${foreign}, outside this checkout`);
  const holding = holdingReason(dir, scan, ctx, deps, false);
  if (holding) reasons.push(holding);
  const using = useReason(dir, deps, ctx);
  if (using) reasons.push(using);
  return reasons.join("; ");
}

export function sessionScratches(ctx, deps) {
  const tmpdir = deps.tmpdir?.();
  if (!tmpdir) return [];
  const sessions = [];
  const cli = sessionScratchRoot(ctx.mainRoot, tmpdir);
  for (const session of deps.listDirs(cli)) sessions.push({ layout: "cli", label: CLI_LABEL, root: cli, scratch: path.join(cli, session, "scratchpad") });
  const claude = path.join(tmpdir, "claude");
  for (const name of deps.listDirs(claude)) {
    const kind = DESKTOP_FOLDERS.find(({ folder }) => folder.test(name));
    if (!kind) continue;
    const root = path.join(claude, name);
    for (const session of deps.listDirs(root).filter((entry) => kind.session.test(entry))) {
      const scratch = path.join(root, session, "scratchpad");
      const worktrees = sessionArtifactDirs(scratch, deps).map((dir) => readOwner(dir, deps)?.worktree).filter((w) => typeof w === "string");
      if (worktrees.some((w) => namesCheckout(w, ctx, deps))) sessions.push({ layout: "desktop", label: kind.label, root, scratch });
    }
  }
  return sessions;
}

export function runPointers(ctx, deps) {
  const dir = path.join(ctx.mainRoot, ".git", "orchestrate-issues");
  const records = [];
  const unreadable = [];
  let names;
  try {
    names = deps.readEntries ? deps.readEntries(dir).filter((e) => e.isFile()).map((e) => e.name) : deps.listFiles?.(dir) ?? [];
  } catch (err) {
    if (err?.code === "ENOENT") names = [];
    else return { records, unreadable: [{ pointer: dir, why: String(err?.code ?? err?.message ?? err).split("\n")[0] }] };
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const pointer = path.join(dir, name);
    if (ctx.leavingPointers?.has(pointer)) continue;
    try {
      const { record, coordinator = null, host = null, since = null } = JSON.parse(deps.readFile(pointer)) ?? {};
      if (typeof record !== "string" || !path.isAbsolute(record)) throw new Error("it names no absolute run record");
      records.push({ pointer, record, coordinator, host, since });
    } catch (err) {
      unreadable.push({ pointer, why: String(err?.code ?? err?.message ?? err).split("\n")[0] });
    }
  }
  return { records, unreadable };
}

function runHold({ tickets = [], pull = null, session = null }, ctx, deps) {
  if (!ctx.sparesRuns) return null;
  const { records, unreadable } = runPointers(ctx, deps);
  if (unreadable.length) return `the coordinator pointer ${unreadable[0].pointer} could not be read (${unreadable[0].why}), so whether its run still needs this cannot be told`;
  for (const named of records) {
    let run;
    try {
      run = JSON.parse(deps.readFile(named.record));
      if (!run || typeof run !== "object") throw new Error("it is not a run record");
    } catch (err) {
      if (err?.code === "ENOENT") continue;
      return `the run record ${named.record} could not be read (${errorText(err)}), so whether its run still needs this cannot be told`;
    }
    const ticket = tickets.find((number) => number === run.issue || run.tickets?.[number]) ?? Object.keys(run.tickets ?? {}).find((number) => pullsOf(run, Number(number)).includes(pull));
    if (ticket) return `#${ticket} belongs to the active run of #${run.issue}, which cleans up after itself`;
    if (session && sessionsOf(run).add(named.coordinator).has(session)) return `its session ${session} works for the active run of #${run.issue}, which cleans up after itself`;
  }
  return null;
}

function pointerReason(dir, pointers) {
  const named = pointers.records.filter((p) => isInside(p.record, dir));
  if (named.length) return named.map((p) => `the coordinator pointer ${p.pointer} names its run record ${p.record}`).join("; ");
  if (pointers.unreadable.length) return `the coordinator pointer ${pointers.unreadable[0].pointer} could not be read (${pointers.unreadable[0].why}), so whether it names a run record here cannot be told`;
  return null;
}

const RUN_AGE_MS = 24 * 60 * 60 * 1000;
const errorText = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];

function parentOf(pointer) {
  const m = /^([A-Za-z0-9-]+)_(.+)-([1-9]\d*)\.json$/.exec(path.basename(pointer));
  return m ? { repo: `${m[1]}/${m[2]}`, issue: Number(m[3]) } : null;
}

async function parentState(pointer, ctx, deps) {
  const parent = parentOf(pointer);
  if (!parent) return { state: null, err: "its file name gives no repository and issue" };
  const r = await ghLimitOf(ctx)(() => tryExecAsync(deps, "gh", ["api", `repos/${parent.repo}/issues/${parent.issue}`, "--jq", '.state + " " + (.closed_at // "")'], ctx.mainRoot, 60_000));
  const m = r.status === 0 ? /^(open|closed)(?: (\S+))?$/.exec(r.out.trim()) : null;
  if (!m) return { state: null, err: r.err || `unexpected output ${JSON.stringify(r.out)}` };
  if (m[1] === "closed" && Number.isNaN(Date.parse(m[2]))) return { state: null, err: "it is closed at no readable time" };
  return { state: m[1], closedAt: m[1] === "closed" ? m[2] : null };
}

function readRunRecord(named, deps) {
  if (isGone(named.record, deps)) return { gone: true };
  try {
    const record = JSON.parse(deps.readFile(named.record));
    if (record?.version !== RECORD_VERSION || !Number.isSafeInteger(record.issue) || typeof record.checkout !== "string" || !path.isAbsolute(record.checkout) || typeof (record.ticketsRepository ?? record.repository) !== "string") throw new Error(`it is not a version ${RECORD_VERSION} issue run record`);
    return { record };
  } catch (err) {
    return { err: errorText(err) };
  }
}

function recordedWriters(record, ctx, deps) {
  const host = os.hostname();
  const starts = processStartsOf(ctx.processes);
  const running = [];
  for (const [number, ticket] of Object.entries(record.tickets ?? {})) {
    const { owner, pending } = ticket ?? {};
    const handle = owner?.handle;
    const here = (at) => !at || at === host;
    const dirs = [];
    const before = running.length;
    if (handle && here(handle.host)) {
      if (handle.kind === "process") {
        const alive = recordedProcessAlive(handle.pid, new Set(handle.start ? [handle.start] : []), deps, starts);
        if (alive === "unreadable") running.push(`its writer of #${number} may still run: the start time of pid ${handle.pid} cannot be read`);
        else if (alive) running.push(`its writer of #${number}, pid ${handle.pid}, is running on this host`);
      }
      dirs.push(handle.launchDir);
    }
    dirs.push(owner?.resuming?.launchDir, owner?.unconfirmedResume?.launchDir);
    if (pending && here(pending.host) && typeof pending.artifactParent === "string" && pending.launchId) dirs.push(launchDirOf(pending, number));
    for (const dir of dirs.filter((d) => typeof d === "string" && path.isAbsolute(d))) {
      if (running.length > before) break;
      const using = useReason(dir, deps, ctx);
      if (using) running.push(`its writer of #${number} may still run: for its launch directory ${dir}, ${using}`);
    }
  }
  return running;
}

const physicalOr = (p, deps) => {
  try { return physicalPath(p, deps); } catch { return path.resolve(p); }
};

function classifyRunPointer(named, parent, scan, deps, ctx, fresh = false) {
  const link = behindLink(path.dirname(path.resolve(named.record)), ctx, deps);
  if (link) return { remove: false, reason: isGone(named.record, deps) ? `its record could not be found, and ${link}` : link };
  const now = Date.parse(deps.now());
  const run = readRunRecord(named, deps);
  if (run.gone) {
    const mtime = deps.mtimeMs(named.pointer);
    if (mtime == null) return { remove: false, reason: "its record is gone, but when the pointer was last written could not be read" };
    const age = now - mtime;
    if (age <= RUN_AGE_MS) return { remove: false, reason: `its record is gone, but the pointer was written ${hours(age)} ago, under the ${hours(RUN_AGE_MS)} threshold` };
    return { remove: true, gone: true, reason: `no record remains for it to guard, and it was last written ${hours(age)} ago` };
  }
  if (run.err) return { remove: false, reason: `its record could not be read (${run.err}), so what its run still holds cannot be told; left for a person` };
  const { record } = run;
  const dir = path.dirname(path.resolve(named.record));
  if (parent.state === "open") return { remove: false, reason: `its parent issue is open; its record shows ${record.handoff?.state === "ready" ? `a handoff published ${record.handoff.published ?? "at an unrecorded time"}` : "no published handoff"}` };
  const keep = [];
  if (!parent.state) keep.push(`the state of its parent issue could not be read (${parent.err})`);
  else {
    const age = now - Date.parse(parent.closedAt);
    if (age <= RUN_AGE_MS) keep.push(`its parent issue closed ${hours(age)} ago, under the ${hours(RUN_AGE_MS)} its coordinating session has to retire the run`);
  }
  if (path.basename(named.pointer) !== pointerName(record.ticketsRepository ?? record.repository, record.issue)) keep.push(`its record is of ${record.ticketsRepository ?? record.repository}#${record.issue}, another run`);
  const problem = recordFolderProblem(named.record, record) ?? recordFolderProblem(named.record, { issue: record.issue, checkout: ctx.mainRoot });
  if (problem) keep.push(problem);
  const pointers = runPointers(ctx, deps);
  const others = pointers.records.filter((p) => !samePath(p.pointer, named.pointer));
  const pointed = pointerReason(dir, { ...pointers, records: others }) ?? pointerReason(physicalOr(dir, deps), { records: others.map((p) => ({ ...p, record: physicalOr(p.record, deps) })), unreadable: [] });
  if (pointed) keep.push(pointed);
  const { around } = nestingIn(dir, ctx, deps, fresh);
  if (around) keep.push(`it is inside the worktree ${around}`);
  keep.push(...recordedWriters(record, ctx, deps));
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (!keep.length) {
    const holding = holdingReason(dir, scan, ctx, deps, fresh);
    if (holding) keep.push(holding);
  }
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: `its run is over: its parent issue closed ${hours(now - Date.parse(parent.closedAt))} ago, no writer process it lists runs on this host and no process names its folder` };
}

const pointerLocks = (named, gone) => (gone ? [named.pointer] : [named.pointer, named.record]);

function removeRunPointer(named, parent, scan, gone, ctx, deps) {
  const releases = [];
  const dir = path.dirname(path.resolve(named.record));
  const guard = linkGuard(dir, ctx, deps);
  try {
    if (!gone) guard.check();
    for (const file of pointerLocks(named, gone)) {
      try { releases.unshift(acquire(file)); }
      catch (err) { throw err.code && err.code !== "ENOENT" ? err : new Refusal(err.code ? `${file} went during cleanup` : err.message); }
    }
    const fresh = { ...ctx, processes: deps.processes?.() ?? ctx.processes };
    let now;
    try { now = JSON.parse(deps.readFile(named.pointer)); }
    catch (err) { throw new Refusal(`the pointer could not be read again (${errorText(err)})`); }
    if (["record", "coordinator", "since"].some((key) => (now?.[key] ?? null) !== named[key])) throw new Refusal(`the pointer was replaced during cleanup and now names ${now?.record} (coordinator ${now?.coordinator})`);
    const again = classifyRunPointer(named, parent, scan, deps, fresh, true);
    if (!again.remove || Boolean(again.gone) !== gone) throw new Refusal(again.remove ? "its record changed during cleanup" : again.reason);
    if (!gone) {
      const file = path.basename(named.record);
      emptyRecordFolder(dir, deps.removeScratch, [file, `${file}.lock`], guard);
      guard.remove(() => deps.removeFile(named.record));
    }
    deps.removeFile(named.pointer);
  } finally {
    const stuck = [];
    for (const release of releases) {
      try { release(); } catch (err) { stuck.push(errorText(err)); }
    }
    if (stuck.length) deps.log(`a lock of ${named.pointer} could not be released (${stuck.join(", ")}); the next run names it`);
  }
}

export async function cleanRunPointers(ctx, deps, apply, record) {
  const { records, unreadable } = runPointers(ctx, deps);
  if (!records.length && !unreadable.length) return { failed: 0, rows: [] };
  const log = deps.log;
  log("");
  log(`coordinator pointers under ${path.join(ctx.mainRoot, ".git", "orchestrate-issues")}:`);
  const parents = await mapLimit(records, GH_CONCURRENCY, (named) => parentState(named.pointer, ctx, deps));
  const rows = [];
  let failed = 0;
  let removable = 0;
  let bytes = 0;
  const settle = (pointer, label, verdict, size, facts, remove) => {
    let decision = verdict.remove ? "remove" : "keep";
    let why = verdict.reason;
    if (verdict.remove) {
      removable++;
      bytes += size ?? 0;
    }
    if (apply) {
      if (!verdict.remove) decision = "kept";
      else {
        record({ decision: "removing", path: pointer, why });
        try {
          remove();
          decision = "removed";
        } catch (err) {
          if (err instanceof Refusal) decision = "kept";
          else { failed++; decision = "failed"; }
          why = `${err.message}; the pointer is ${isGone(pointer, deps) ? "gone" : "still there"}; ${why}`;
        }
      }
      record({ decision, path: pointer, why });
    }
    rows.push({ path: pointer, decision, why, size });
    log(`${decision.padEnd(DECISION_WIDTH)}  ${label}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${[...facts, why].join("; ")}`);
  };
  for (const [i, named] of records.entries()) {
    const parent = parents[i];
    const at = parentOf(named.pointer);
    const absent = isGone(named.record, deps);
    const dir = path.dirname(path.resolve(named.record));
    const scan = absent || behindLink(dir, ctx, deps) ? null : await deps.scan(dir).catch(() => null);
    const verdict = classifyRunPointer(named, parent, scan, deps, ctx);
    const lockOf = (file) => {
      if (!isGone(`${file}.lock.recovery`, deps)) return `recovery of ${file}.lock is in progress or was interrupted`;
      return isGone(`${file}.lock`, deps) ? null : lockState(file);
    };
    const locked = verdict.remove ? pointerLocks(named, Boolean(verdict.gone)).map(lockOf).find(Boolean) : null;
    const facts = [
      `parent ${parent.state === "closed" ? `closed ${parent.closedAt}` : parent.state ?? `state unknown (${parent.err})`}`,
      `pointer of ${named.host ?? "an unrecorded host"} since ${named.since ?? "an unrecorded time"}`,
      `record ${named.record} ${absent ? "is gone" : "is there"}`,
    ];
    settle(named.pointer, at ? `${at.repo}#${at.issue}` : path.basename(named.pointer), locked ? { remove: false, reason: locked } : verdict, scan?.bytes ?? null, facts, () => removeRunPointer(named, parent, scan, Boolean(verdict.gone), ctx, deps));
  }
  for (const { pointer, why } of unreadable) settle(pointer, path.basename(pointer), { remove: false, reason: `it could not be read (${why}); left for a person` }, null, []);
  log(`${n(rows.length, "coordinator pointer")}: ${removable} ${apply ? "removable" : "to remove"} (${formatBytes(bytes)}), ${rows.length - removable} kept.`);
  return { failed, rows };
}

export function classifyWriterArtifacts(dir, deps, ctx, layout = "cli", foreign = null) {
  const why = (err) => String(err?.code ?? err?.message ?? err).split("\n")[0];
  ctx.pointers ??= runPointers(ctx, deps);
  const [, kind, number] = SESSION_ARTIFACT.exec(path.basename(dir)) ?? [null, "writer", null];
  const keep = [];
  let finished = null;
  let issue = Number(number);
  if (kind !== "writer") {
    if (foreign) return { remove: false, reason: `its session also holds an owner.json naming ${foreign}, outside this checkout, so whose launch this was cannot be told` };
    const ticket = ticketState(issue, ctx, deps);
    if (ticket.state === "closed") finished = `whose issue ${ticket.repo}#${issue} is closed`;
    else keep.push(ticket.state === "open" ? `its issue ${ticket.repo}#${issue} is open` : `the state of its issue #${issue} could not be read (${ticket.err})`);
  } else {
    let owner;
    try { owner = JSON.parse(deps.readFile(path.join(dir, "owner.json"))); }
    catch (err) { return { remove: false, reason: err?.code === "ENOENT" ? "holds no owner.json, so whose it was cannot be told; left for a person" : `its owner.json could not be read (${why(err)})` }; }
    issue = owner?.issue;
    if (typeof owner?.worktree !== "string" || !path.isAbsolute(owner.worktree)) keep.push("its owner.json names no absolute worktree");
    else if (layout === "desktop" && !namesCheckout(owner.worktree, ctx, deps)) return { remove: false, reason: `its owner.json names ${owner.worktree}, which is neither this checkout nor one of its worktrees; another checkout's cleanup owns it` };
    else {
      let present = false;
      try {
        deps.lstat(owner.worktree);
        present = true;
      } catch (err) {
        if (err?.code !== "ENOENT") keep.push(`whether its worktree ${owner.worktree} still exists could not be told (${why(err)})`);
        else finished = `whose worktree ${owner.worktree} is gone`;
      }
      if (present) {
        if (!Number.isSafeInteger(owner.issue) || owner.issue < 1) keep.push(`its worktree ${owner.worktree} is still there and its owner.json names no issue`);
        else {
          const ticket = ticketState(owner.issue, ctx, deps);
          if (ticket.state === "closed") finished = `whose issue ${ticket.repo}#${owner.issue} is closed`;
          else keep.push(`its worktree ${owner.worktree} is still there and ${ticket.state === "open" ? `its issue ${ticket.repo}#${owner.issue} is open` : `the state of its issue #${owner.issue} could not be read (${ticket.err})`}`);
        }
      }
    }
  }
  const pointed = pointerReason(dir, ctx.pointers);
  if (pointed) keep.push(pointed);
  const held = runHold({ tickets: [issue] }, ctx, deps);
  if (held) keep.push(held);
  const using = useReason(dir, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  const what = kind === "writer" ? "a writer's private artifacts" : kind === "launch" ? "a writer launch's streams" : "a writer resume's streams";
  return { remove: true, reason: `${what} for #${issue}, ${finished}` };
}

export function classifySessionFiles(scratch, verdicts, deps, ctx, layout = "cli", recorded = null) {
  ctx.pointers ??= runPointers(ctx, deps);
  const keep = [];
  if (layout === "desktop") {
    const foreign = sessionArtifactDirs(scratch, deps).map((dir) => readOwner(dir, deps)?.worktree).filter((w) => typeof w === "string" && !namesCheckout(w, ctx, deps));
    if (foreign.length) keep.push(`an owner.json in it names ${foreign[0]}, outside this checkout`);
  }
  if (recorded?.why) keep.push(recorded.why);
  if (!recorded && !verdicts.some((v) => v.writer)) keep.push("it holds no writer directory whose owner.json says whose session it was, so whether the session finished cannot be told");
  else if (verdicts.some((v) => !v.remove)) keep.push("a directory in it is kept, so its session's work is not finished");
  const pointed = pointerReason(scratch, ctx.pointers);
  if (pointed) keep.push(pointed);
  const using = useReason(scratch, deps, ctx);
  if (using) keep.push(using);
  if (keep.length) return { remove: false, reason: keep.join("; ") };
  return { remove: true, reason: recorded ? "files left at the top of a session's scratch directory, whose every ticket folder that records it is finished" : "files left at the top of a finished session's scratchpad, whose every writer directory goes" };
}

function readTicketFolder(dir, ctx, deps) {
  const folder = { dir, issue: ticketOfFolder(dir), artifacts: [], others: [], loose: [], records: [], unread: null };
  let entries;
  try {
    const link = deps.isLink(dir) ? "it is a link" : behindLink(dir, ctx, deps);
    if (link) return { ...folder, unread: link };
    entries = deps.readEntries(dir);
  } catch (err) { return { ...folder, unread: errorText(err) }; }
  folder.records = scratchRecordsIn(dir, entries, deps.readFile).map((r) => ({ ...r, key: r.scratch ? scratchKey(r.scratch, ctx, deps) : null }));
  for (const entry of entries) {
    const at = path.join(dir, entry.name);
    if (folder.records.some((r) => r.file === at)) continue;
    (!entry.isDirectory() ? folder.loose : SESSION_ARTIFACT.test(entry.name) ? folder.artifacts : folder.others).push(at);
  }
  return folder;
}

export function ticketFolders(ctx, deps) {
  const root = writerJobRootOf(ctx.mainRoot);
  const found = { root, folders: [], strangers: [], unread: null };
  if (!deps.readEntries) return found;
  let entries;
  try {
    if (deps.isLink(root)) return { ...found, unread: "it is a link" };
    entries = deps.readEntries(root);
  } catch (err) {
    return err?.code === "ENOENT" ? found : { ...found, unread: errorText(err) };
  }
  for (const entry of entries.filter((e) => e.isDirectory() || e.isSymbolicLink())) {
    const dir = path.join(root, entry.name);
    if (ticketOfFolder(dir) === null) found.strangers.push(dir);
    else found.folders.push(readTicketFolder(dir, ctx, deps));
  }
  return found;
}

function scratchKey(scratch, ctx, deps) {
  if (behindLink(scratch, ctx, deps)) return norm(scratch);
  try { return norm(physicalPath(scratch, deps)); } catch { return norm(scratch); }
}

const recordsScratch = (folder, key) => folder.records.some((r) => r.key === key);

export function layoutOf(scratch, ctx, deps) {
  const tmpdir = deps.tmpdir?.();
  if (!tmpdir || behindLink(scratch, ctx, deps)) return null;
  const claude = path.join(tmpdir, "claude");
  let parts;
  try { parts = path.relative(physicalPath(claude, deps), physicalPath(scratch, deps)).split(path.sep); } catch { return null; }
  const [folder, session, last] = parts;
  if (parts.length !== 3 || last !== "scratchpad") return null;
  const root = path.join(claude, folder);
  const at = { root, scratch: path.join(root, session, last) };
  if (samePath(root, sessionScratchRoot(ctx.mainRoot, tmpdir))) return { layout: "cli", label: CLI_LABEL, ...at };
  const kind = DESKTOP_FOLDERS.find((k) => k.folder.test(folder) && k.session.test(session));
  return kind ? { layout: "desktop", label: kind.label, ...at } : null;
}

export const outsideLayouts = (scratch) => `it is in ${scratch}, which a ticket folder records and which is in no session scratch folder this tool reads, so nothing in it is removed`;

const foreignOwner = (item, ctx, deps) => (item.layout === "desktop" ? sessionArtifactDirs(item.scratch, deps).map((d) => readOwner(d, deps)?.worktree).find((w) => typeof w === "string" && !namesCheckout(w, ctx, deps)) ?? null : null);

const judgeArtifactDir = (dir, layout, foreign, scan, fresh, judged, ctx, deps) => unless(classifyWriterArtifacts(dir, deps, ctx, layout, foreign), () => holdingReason(dir, scan, ctx, deps, fresh, { judged }));

function scratchesToJudge(ctx, deps, folders, chosen, only) {
  const recorded = new Map();
  for (const folder of folders) for (const { key, scratch } of folder.records) {
    if (!scratch) continue;
    if (!recorded.has(key)) recorded.set(key, { key, scratch, chosen: false });
    if (chosen.includes(folder)) recorded.get(key).chosen = true;
  }
  const sessions = only && !only.dirs ? [] : sessionScratches(ctx, deps);
  const found = sessions.map((session) => {
    const key = scratchKey(session.scratch, ctx, deps);
    const named = recorded.get(key);
    recorded.delete(key);
    return { ...session, key, recorded: Boolean(named), whole: !only || Boolean(named?.chosen) || Boolean(only.scratch?.(session.scratch)) };
  });
  for (const { key, scratch, chosen: whole } of recorded.values()) {
    if ((only && !whole) || isGone(scratch, deps)) continue;
    found.push({ key, recorded: true, whole: true, ...(layoutOf(scratch, ctx, deps) ?? { layout: null, label: OUTSIDE_LABEL, root: path.dirname(scratch), scratch }) });
  }
  const items = [];
  for (const session of found) {
    const all = sessionArtifactDirs(session.scratch, deps);
    const dirs = only ? all.filter((dir) => only.dirs?.(dir, readOwner(dir, deps))) : all;
    const files = session.whole ? deps.listFiles?.(session.scratch) ?? [] : [];
    const others = session.whole ? unrecognisedDirs(session.scratch, deps) : [];
    if (dirs.length || files.length || others.length) items.push({ ...session, dirs, files, others });
  }
  const roots = [...new Set(items.map((item) => item.root))];
  return roots.flatMap((root) => items.filter((item) => item.root === root));
}

function folderWaits(folder, ctx, deps, gone = (dir) => isGone(dir, deps)) {
  if (folder.unread) return `${folder.dir} could not be read (${folder.unread})`;
  const ticket = ticketState(folder.issue, ctx, deps);
  if (ticket.state === "open") return `its issue ${ticket.repo}#${folder.issue} is open`;
  if (ticket.state !== "closed") return `the state of its issue #${folder.issue} could not be read (${ticket.err})`;
  const held = runHold({ tickets: [folder.issue] }, ctx, deps);
  if (held) return held;
  const left = folder.artifacts.filter((dir) => !gone(dir));
  return left.length ? `${listSome(left.map((dir) => path.basename(dir)), 2)} in it ${left.length === 1 ? "stays" : "stay"}` : null;
}

function scratchWaits(key, jobs, ctx, deps, gone) {
  if (jobs.unread) return { folders: [], why: `the ticket folders under ${jobs.root} could not be read (${jobs.unread}), so whether one records it cannot be told` };
  const naming = jobs.folders.filter((folder) => folder.unread || recordsScratch(folder, key) || folder.records.some((r) => r.unread));
  const waiting = naming.map((folder) => ({ folder, why: folderWaits(folder, ctx, deps, gone) })).filter((w) => w.why);
  if (waiting.length) return { folders: waiting.map((w) => w.folder), why: `the work it was recorded for is not finished: ${waiting.map((w) => `${path.basename(w.folder.dir)}${recordsScratch(w.folder, key) || w.folder.unread ? "" : ", whose scratch record cannot be read"}: ${w.why}`).join("; ")}` };
  return naming.some((folder) => recordsScratch(folder, key)) ? { folders: [], why: null } : null;
}

function recordStays(record, ctx, deps, going) {
  if (record.unread) return `its scratch record ${path.basename(record.file)} could not be read (${record.unread}); left for a person`;
  const link = behindLink(record.scratch, ctx, deps);
  if (link) return `its scratch record ${path.basename(record.file)} names ${record.scratch}, and ${link}`;
  let left;
  try { left = deps.readEntries(record.scratch).filter((e) => !going.has(norm(path.join(record.key, e.name)))); }
  catch (err) {
    if (err?.code === "ENOENT") return null;
    return `its scratch record ${path.basename(record.file)} names ${record.scratch}, which could not be read (${errorText(err)})`;
  }
  return left.length ? `its scratch record ${path.basename(record.file)} names ${record.scratch}, which still holds ${n(left.length, "entry", "entries")}` : null;
}

function artifactSettler(ctx, deps, apply, record) {
  const sweep = { failed: 0, rows: [], lasting: [] };
  const section = (title, noun, nouns) => {
    const tally = { count: 0, removable: 0, bytes: 0 };
    let shown = null;
    const header = (text) => {
      if (text === shown) return;
      shown = text;
      deps.log("");
      deps.log(text);
    };
    const settle = async (entry, label, verdict, size, remove, { files, lasting = false } = {}) => {
      if (title) header(title);
      tally.count++;
      let decision = verdict.remove ? "remove" : "keep";
      let why = verdict.reason;
      if (verdict.remove) {
        tally.removable++;
        tally.bytes += size ?? 0;
      }
      if (apply) {
        if (!verdict.remove) decision = "kept";
        else {
          record({ decision: "removing", path: entry, why });
          try {
            remove();
            decision = "removed";
          } catch (err) {
            if (err instanceof Refusal) decision = "kept";
            else { sweep.failed++; decision = "failed"; }
            why = `${err.message}; ${deps.exists(entry) ? "it is still there" : "it is gone"}; ${why}`;
          }
        }
        record({ decision, path: entry, why });
      }
      const line = `${decision.padEnd(DECISION_WIDTH)}  ${label}  ${formatBytes(size).padEnd(SIZE_WIDTH)}  ${why}`;
      sweep.rows.push({ path: entry, ...(files && { files }), decision, why, size, ...(lasting && !verdict.remove && { lasting }) });
      if (lasting && !verdict.remove) sweep.lasting.push(line);
      deps.log(line);
      return decision === "remove" || decision === "removed";
    };
    const total = () => { if (tally.count) deps.log(`${n(tally.count, noun, nouns)}: ${tally.removable} ${apply ? "removable" : "to remove"} (${formatBytes(tally.bytes)}), ${tally.count - tally.removable} kept.`); };
    return { header, settle, total };
  };
  return { sweep, section };
}

export async function cleanWriterArtifacts(ctx, deps, apply, record, only = null) {
  const jobs = ticketFolders(ctx, deps);
  const chosen = only ? jobs.folders.filter((folder) => only.tickets.has(folder.issue)) : jobs.folders;
  const items = scratchesToJudge(ctx, deps, jobs.folders, chosen, only);
  ctx.pointers = runPointers(ctx, deps);
  const opened = items.filter((item) => item.layout !== null && !behindLink(item.scratch, ctx, deps));
  await prefetchTicketStates([...opened, ...chosen.map((folder) => ({ dirs: folder.artifacts }))], ctx, deps, [...chosen, ...jobs.folders.filter((folder) => opened.some((item) => recordsScratch(folder, item.key)))].filter((folder) => !folder.unread).map((folder) => folder.issue));
  const { sweep, section } = artifactSettler(ctx, deps, apply, record);
  const lost = new Set();
  const sizes = new Map();
  const going = new Set();
  const gone = (dir) => lost.has(dir) || isGone(dir, deps);
  const goes = (item, entry) => going.add(norm(path.join(item.key, path.relative(item.scratch, entry))));
  const judge = (dir, layout, foreign, scan, fresh, judged = new Map()) => judgeArtifactDir(dir, layout, foreign, scan, fresh, judged, ctx, deps);
  const recheck = (classify) => () => {
    ctx.pointers = runPointers(ctx, deps);
    const again = classify();
    if (!again.remove) throw new Refusal(again.reason);
  };
  const scanOf = (dir) => deps.scan(dir).catch(() => null);
  const freshNow = () => ({ ...ctx, pointers: runPointers(ctx, deps), processes: deps.processes?.() ?? ctx.processes });

  const written = section(`ticket folders under ${jobs.root}:`, "writer, launch or resume directory", "writer, launch and resume directories");
  for (const folder of chosen) for (const dir of folder.artifacts) {
    const scan = await scanOf(dir);
    const judged = new Map();
    const went = await written.settle(dir, path.relative(jobs.root, dir), judge(dir, "cli", null, scan, false), scan?.bytes ?? null, () => removeJobDir(dir, recheck(() => unlinked(dir, ctx, deps, () => judge(dir, "cli", null, scan, true, judged)))));
    if (went && !apply) lost.add(dir);
    if (!went) sizes.set(folder.dir, (sizes.get(folder.dir) ?? 0) + (scan?.bytes ?? 0));
  }
  written.total();

  const sessions = section(null, "session scratch entry", "session scratch entries");
  for (const item of items) {
    sessions.header(`session scratch under ${item.root} (${item.label}):`);
    const inLayout = item.layout !== null;
    const link = behindLink(item.scratch, ctx, deps);
    const outside = link || !inLayout ? { remove: false, reason: link ?? outsideLayouts(item.scratch) } : null;
    const lasting = Boolean(outside);
    const sizeOf = async (dir) => (link ? null : scanOf(dir));
    const verdicts = [];
    const foreignOf = () => foreignOwner(item, ctx, deps);
    const foreign = link ? null : foreignOf();
    const label = (dir) => path.relative(item.root, dir) || path.basename(dir);
    const judgeDir = (dir, from, scan, fresh, judged) => unlinked(dir, ctx, deps, () => judge(dir, item.layout, from(), scan, fresh, judged));
    for (const dir of item.dirs) {
      const scan = await sizeOf(dir);
      const writer = !link && path.basename(dir).startsWith("writer-") && readOwner(dir, deps) !== null;
      const judged = new Map();
      const went = await sessions.settle(dir, label(dir), outside ?? judgeDir(dir, () => foreign, scan, false), scan?.bytes ?? null, () => removeJobDir(dir, recheck(() => judgeDir(dir, foreignOf, scan, true, judged))), { lasting });
      if (went) goes(item, dir);
      verdicts.push({ writer, remove: went });
    }
    for (const dir of item.others) {
      const scan = await sizeOf(dir);
      await sessions.settle(dir, label(dir), { remove: false, reason: link ?? unrecognisedReason(dir, scan, foreign, ctx, deps, inLayout && !samePath(dir, item.scratch)) }, scan?.bytes ?? null, null, { lasting: true });
    }
    if (item.files.length) {
      const unjudged = outside ? [] : sessionArtifactDirs(item.scratch, deps).filter((dir) => !item.dirs.includes(dir)).map(() => ({ writer: false, remove: false }));
      const waits = outside ? null : scratchWaits(item.key, jobs, ctx, deps, gone);
      const judgeFiles = (found, now, fresh, waiting, layout = item.layout) => unlinked(item.scratch, ctx, deps, () => unless(classifySessionFiles(item.scratch, found, deps, now, layout, waiting), () => itselfReason(item.scratch, now, deps, fresh)));
      const verdict = outside ?? judgeFiles([...verdicts, ...unjudged], ctx, false, waits);
      let size = link ? null : 0;
      if (!link) for (const name of item.files) { try { size += deps.lstat(path.join(item.scratch, name)).size ?? 0; } catch {} }
      const elsewhere = Boolean(waits?.folders.length) && waits.folders.every((folder) => !chosen.includes(folder));
      const othersKeepIt = Boolean(only) && !outside && judgeFiles(verdicts, ctx, false, elsewhere ? { folders: [], why: null } : waits, "cli").remove;
      const went = await sessions.settle(item.scratch, path.join(label(item.scratch), `(${n(item.files.length, "file")})`), verdict, size, () => {
        const guard = linkGuard(item.scratch, ctx, deps);
        guard.check();
        const fresh = freshNow();
        const now = sessionArtifactDirs(item.scratch, deps).map((dir) => ({ ...classifyWriterArtifacts(dir, deps, fresh, item.layout, foreignOf()), writer: path.basename(dir).startsWith("writer-") && readOwner(dir, deps) !== null }));
        const jobsNow = ticketFolders(fresh, deps);
        if (item.recorded && !jobsNow.folders.some((folder) => recordsScratch(folder, item.key))) throw new Refusal("no ticket folder records it any more, so whose it is cannot be told");
        const again = judgeFiles([...verdicts.filter((v) => v.writer && v.remove), ...now], fresh, true, scratchWaits(item.key, jobsNow, fresh, deps));
        if (!again.remove) throw new Refusal(again.reason);
        if (now.length) throw new Refusal("a directory is still in it at removal time, so its session's work is not finished");
        for (const name of item.files) guard.remove(() => deps.removeFile(path.join(item.scratch, name)));
      }, { files: item.files, lasting: lasting || othersKeepIt });
      if (went) for (const name of item.files) goes(item, path.join(item.scratch, name));
    }
  }
  sessions.total();

  const rest = section(`what else is in the ticket folders under ${jobs.root}:`, "ticket folder entry", "ticket folder entries");
  for (const { dir } of chosen) {
    const folder = readTicketFolder(dir, ctx, deps);
    const scan = folder.unread ? null : await scanOf(dir);
    const waitsFor = (now, fresh, judged, left) => folderWaits(left, now, deps, fresh ? undefined : gone) ?? pointerReason(dir, now.pointers) ?? useReason(dir, deps, now) ?? holdingReason(dir, scan, now, deps, fresh, { judged });
    const waiting = waitsFor(ctx, false, new Map(), folder);
    const verdict = (what) => (waiting ? { remove: false, reason: `its ticket folder is not finished: ${waiting}` } : { remove: true, reason: `${what} of a ticket whose issue is closed and whose writer directories are gone` });
    const fresh = waiting || !apply ? null : freshNow();
    const judged = new Map();
    const again = () => {
      const why = waitsFor({ ...fresh, pointers: runPointers(ctx, deps) }, true, judged, readTicketFolder(dir, ctx, deps));
      if (why) throw new Refusal(`its ticket folder is not finished: ${why}`);
    };
    const name = path.relative(jobs.root, dir);
    let stays = 0;
    let held = sizes.get(dir) ?? 0;
    for (const other of folder.others) {
      const size = (await scanOf(other))?.bytes ?? null;
      if (await rest.settle(other, path.relative(jobs.root, other), verdict("a folder"), size, () => removeJobDir(other, again))) continue;
      stays++;
      held += size ?? 0;
    }
    if (folder.loose.length) {
      let size = 0;
      for (const file of folder.loose) { try { size += deps.lstat(file).size ?? 0; } catch {} }
      const went = await rest.settle(dir, path.join(name, `(${n(folder.loose.length, "file")})`), verdict("loose files"), size, () => {
        again();
        const guard = linkGuard(dir, ctx, deps);
        for (const file of folder.loose) guard.remove(() => deps.removeFile(file));
      }, { files: folder.loose.map((file) => path.basename(file)) });
      if (!went) {
        stays++;
        held += size;
      }
    }
    const kept = [];
    if (!waiting) for (const scratchRecord of folder.records) {
      const why = recordStays(scratchRecord, ctx, deps, going);
      if (why) {
        kept.push({ why, lasting: !scratchRecord.unread });
        continue;
      }
      let size = null;
      try { size = deps.lstat(scratchRecord.file).size ?? null; } catch {}
      if (!(await rest.settle(scratchRecord.file, path.relative(jobs.root, scratchRecord.file), { remove: true, reason: `the scratch directory it names, ${scratchRecord.scratch}, is gone or empty` }, size, () => {
        again();
        const now = recordStays(scratchRecord, ctx, deps, new Set());
        if (now) throw new Refusal(now);
        deps.removeFile(scratchRecord.file);
      }))) stays++;
    }
    const reasons = [...(waiting ? [waiting] : []), ...(stays && !waiting ? ["something in it stays"] : []), ...kept.map((k) => k.why)];
    await rest.settle(dir, name, reasons.length ? { remove: false, reason: reasons.join("; ") } : { remove: true, reason: "a ticket folder with nothing left in it, whose issue is closed" }, folder.unread ? null : reasons.length ? held : 0, () => {
      again();
      if (deps.readEntries(dir).length) throw new Refusal("something was put in it during cleanup");
      deps.removeEmptyDir(dir);
    }, { lasting: !waiting && !stays && kept.length > 0 && kept.every((k) => k.lasting) });
  }
  if (!only) {
    for (const dir of jobs.strangers) {
      const scan = behindLink(dir, ctx, deps) ? null : await scanOf(dir);
      await rest.settle(dir, path.relative(jobs.root, dir), { remove: false, reason: "not a ticket folder (issue-<N>), so whose it is cannot be told; left for a person" }, scan?.bytes ?? null, null);
    }
  }
  if (jobs.unread) await rest.settle(jobs.root, path.basename(jobs.root), { remove: false, reason: `the ticket folders could not be read (${jobs.unread})` }, null, null);
  rest.total();
  return sweep;
}

const DECISION_WIDTH = "removed".length;
const SIZE_WIDTH = "1023.9 MB".length;
function rowPrinter(rows, ctx, log) {
  const rel = (p) => path.relative(path.dirname(ctx.mainRoot), path.resolve(p)) || ".";
  const branchCell = (r) => (r.stray && !r.stranded ? "(not a worktree)" : r.entry.branch ?? (r.entry.detached ? "(detached)" : ""));
  const widths = [DECISION_WIDTH, Math.max(...rows.map((r) => rel(r.entry.path).length)), Math.max(...rows.map((r) => branchCell(r).length)), SIZE_WIDTH];
  return (r) => log([r.decision, rel(r.entry.path), branchCell(r), sizeCell(r.size, r.sizeNote)].map((v, i) => v.padEnd(widths[i])).concat(r.why).join("  ").trimEnd());
}

export function parseArgs(argv) {
  const opts = { apply: false, root: null, remove: null, worktrees: false, leftovers: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") opts.apply = true;
    else if (a === "--worktrees") opts.worktrees = true;
    else if (a === "--leftovers") opts.leftovers = true;
    else if (a === "--root" || a.startsWith("--root=")) {
      opts.root = a === "--root" ? argv[++i] : a.slice("--root=".length);
      if (!opts.root) die("--root needs the path of the main checkout after it");
      if (!path.isAbsolute(opts.root)) die(`--root ${opts.root} is not an absolute path; --root names the main checkout in full, so that a relative path resolved against whatever directory the shell is in never passes for it`);
    } else if (a === "--remove" || a.startsWith("--remove=")) {
      opts.remove = a === "--remove" ? argv[++i] : a.slice("--remove=".length);
      if (!opts.remove) die("--remove needs the path of the directory to remove after it");
      if (!path.isAbsolute(opts.remove)) die(`--remove ${opts.remove} is not an absolute path; --remove names the directory in full, so that a relative path resolved against whatever directory the shell is in never names the wrong one`);
    } else die(`unknown option ${a}; the options are --worktrees, --leftovers, --apply, --root <path> and --remove <path>`);
  }
  if (opts.worktrees && (opts.apply || opts.remove)) die("--worktrees is a dry run that lists worktrees only; it takes neither --apply nor --remove");
  if (opts.leftovers && (opts.worktrees || opts.remove)) die("--leftovers judges only what finished sessions left in the agents' scratch folders, never a worktree; it takes neither --worktrees nor --remove");
  if (opts.apply && !opts.root) die("--apply needs --root <path>, the main checkout it is to act on, so the repository comes from the command line and never from the current directory alone; the dry run needs no --root");
  if (opts.remove && !opts.apply) die("--remove <path> needs --apply --root <path>: it removes the one directory it names and has no dry run");
  return opts;
}

export async function main(argv, given = liveDeps) {
  const { apply, root: namedRoot, remove, worktrees, leftovers } = parseArgs(argv);
  const { deps, limit } = worktrees ? limitRun(given, runExec) : { deps: given, limit: null };
  const log = deps.log;

  const cwd = deps.cwd();
  const top = deps.exec("git", ["rev-parse", "--show-toplevel"], cwd);
  if (top.status !== 0) die("not inside a git repository; run from the main checkout");
  const entries = parseWorktreeList(gitOrDie(deps, ["worktree", "list", "--porcelain"], cwd));
  const mainEntry = entries[0];
  if (!mainEntry) die("git worktree list printed nothing; run from the main checkout");
  if (mainEntry.bare) die("the first worktree is bare; run from the main checkout");
  if (!samePath(top.out, mainEntry.path)) die(`run from the main checkout, ${mainEntry.path}; this is the worktree ${top.out}`);
  const mainRoot = path.resolve(mainEntry.path);
  if (namedRoot && !samePath(namedRoot, mainRoot)) die(`--root ${namedRoot} is not the main checkout the current directory belongs to, ${mainRoot}; nothing was touched`);
  const ctx = {
    mainRoot,
    root: path.join(path.dirname(mainRoot), `${path.basename(mainRoot)}.worktrees`),
    firstParent: new Set(),
    defaultBranches: new Set(["main"]),
    processes: { ok: false, err: "not listed" },
    limit,
  };
  const originHead = deps.exec("git", ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"], mainRoot);
  if (originHead.status === 0 && originHead.out.startsWith("refs/remotes/origin/")) ctx.defaultBranches.add(originHead.out.slice("refs/remotes/origin/".length));
  else if (apply) die(`origin/HEAD is not recorded in ${mainRoot}, so which branch is the default cannot be told beyond main; \`git remote set-head origin --auto\` records it; nothing was touched`);
  else log(`origin/HEAD is not recorded in ${mainRoot}, so main alone counts as the default branch; \`git remote set-head origin --auto\` records it`);
  if (!apply) {
    ctx.running = deps.runningApply(mainRoot);
    if (ctx.running) log(`the --apply run of pid ${ctx.running.pid}, started ${ctx.running.at}, is removing things now, so rows may be out of date; run this again once it ends`);
    return leftovers ? cleanFinishedLeftovers(argv, apply, ctx, deps, entries) : cleanAll(argv, { apply, remove }, ctx, deps, entries, cwd);
  }
  const lock = await deps.lockApply(mainRoot, argv.join(" "), log, lockOptions(deps));
  if (lock.refused) die(lock.refused);
  try {
    const current = parseWorktreeList(gitOrDie(deps, ["worktree", "list", "--porcelain"], cwd));
    return await (leftovers ? cleanFinishedLeftovers(argv, apply, ctx, deps, current) : cleanAll(argv, { apply, remove }, ctx, deps, current, cwd));
  } finally {
    lock.release();
  }
}

const recorder = (logPath, ctx, deps) => (obj) => {
  try {
    deps.appendLog(logPath, JSON.stringify({ at: deps.now(), ...obj }));
  } catch (err) {
    if (!ctx.logFailed) deps.log(`the run is not being recorded in ${logPath} (${err.code ?? err.message})`);
    ctx.logFailed = true;
  }
};

export async function cleanTicketLeftovers({ mainRoot, worktree = null, branch = null, writer = null, ticket = null, launchers = false, filers = null, scratch = null }, deps = liveDeps) {
  const lock = await deps.lockApply(mainRoot, "what a merged ticket left", deps.log, lockOptions(deps));
  if (lock.refused) return { failed: 1, refused: lock.refused };
  try {
    const logPath = path.join(mainRoot, ".git", LOG_NAME);
    const record = recorder(logPath, {}, deps);
    if (launchers) return await cleanLauncherLeftovers({ slotRoot: deps.reviewerSlotRoot(), tempRoot: deps.tmpdir() }, deps, true, record, formatBytes);
    const entries = parseWorktreeList(gitOrDie(deps, ["worktree", "list", "--porcelain"], mainRoot));
    const originHead = deps.exec("git", ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"], mainRoot);
    if (originHead.status !== 0) die(`origin/HEAD is not recorded in ${mainRoot}, so which branch is the default cannot be told beyond main; \`git remote set-head origin --auto\` records it; nothing was touched`);
    const ctx = {
      mainRoot,
      root: path.join(path.dirname(mainRoot), `${path.basename(mainRoot)}.worktrees`),
      firstParent: new Set(),
      defaultBranches: new Set(["main", originHead.out.slice("refs/remotes/origin/".length)]),
      ownWorktrees: ownWorktreesOf(entries, parseLog(deps.readLog(logPath))),
    };
    if (worktree === null) {
      ctx.processes = deps.processes();
      ctx.processStarts = processStartsOf(ctx.processes);
      return filers ? await cleanFilerJobs(ctx, deps, true, record, filers) : await cleanWriterArtifacts(ctx, deps, true, record, { dirs: writer, tickets: new Set([ticket]), scratch });
    }
    return await cleanLeftoversOf({ path: worktree, branch: ctx.defaultBranches.has(branch) ? null : branch }, ctx, deps, record, { writer, ticket });
  } finally {
    lock.release();
  }
}

async function cleanFinishedLeftovers(argv, apply, ctx, deps, entries) {
  const { log } = deps;
  const { mainRoot } = ctx;
  const logPath = path.join(mainRoot, ".git", LOG_NAME);
  const record = apply ? recorder(logPath, ctx, deps) : () => {};
  ctx.sparesRuns = true;
  ctx.spared = deps.spared ?? [];
  log("fetching origin with --prune ...");
  const fetched = deps.exec("git", ["fetch", "--prune", "origin"], mainRoot, FETCH_TIMEOUT_MS);
  if (fetched.status !== 0) {
    const why = `git fetch --prune origin failed in ${mainRoot}: ${fetched.err || fetched.out || "no output"}`;
    if (apply) die(`${why}; nothing was removed`);
    log(`${why}; the rows below are judged against the origin refs as of the last successful fetch`);
  }
  ctx.processes = deps.processes();
  ctx.processStarts = processStartsOf(ctx.processes);
  record({ run: argv.join(" "), main: mainRoot });
  ctx.ownWorktrees = ownWorktreesOf(entries, parseLog(deps.readLog(logPath)));
  ctx.worktreeInventory = worktreeInventory(ctx, deps);
  ctx.nestingInventory = ctx.worktreeInventory;
  const results = [
    await cleanDriverDirs(ctx, deps, apply, record, entries.map((entry) => ({ entry, decision: apply ? "kept" : "keep" }))),
    await cleanJobs(ctx, deps, apply, record),
    await cleanFilerJobs(ctx, deps, apply, record),
    cleanJobFiles(ctx, deps, apply, record),
    await cleanScratch(ctx, deps, apply, record, { others: false, suiteRun: classifyDirectRun }),
    await cleanMachineScratch(ctx, { ...deps, suiteRoot: null }, apply, record),
    await cleanWriterArtifacts(ctx, deps, apply, record),
  ];
  const rows = results.flatMap((r) => r.rows);
  const going = rows.filter((r) => r.decision === (apply ? "removed" : "remove"));
  const failed = results.reduce((sum, r) => sum + r.failed, 0);
  const count = n(going.length, "leftover");
  const kept = rows.length - going.length - failed;
  const summary = `${apply ? `Removed ${count}` : `Dry run; nothing was removed. ${count} to remove`} of finished sessions, ${kept} kept${failed ? `, ${failed} failed` : ""}. No worktree, branch, coordinator pointer or reviewer slot was judged.`;
  log("");
  log(summary);
  record({ summary });
  return failed ? 1 : 0;
}

async function cleanAll(argv, { apply, remove }, ctx, deps, entries, cwd) {
  const log = deps.log;
  const { mainRoot } = ctx;
  let mainEntry = entries[0];
  const logPath = path.join(mainRoot, ".git", LOG_NAME);
  const record = apply ? recorder(logPath, ctx, deps) : () => {};

  if (remove) {
    ctx.processes = deps.processes();
    const named = entries.find((e) => samePath(e.path, remove));
    const status = await removeOne(remove, ctx, deps, entries, record);
    if (status !== 0 || !named) return status;
    ctx.ownWorktrees = ownWorktreesOf(entries, parseLog(deps.readLog(logPath)));
    return (await cleanLeftoversOf(named, ctx, deps, record)).failed;
  }

  const { limit } = ctx;
  if (limit) log(`worktrees only, within ${limit.seconds}: sizes are not measured and the other locations are not listed`);
  log("fetching origin with --prune ...");
  const listedAtStart = entries;
  const fetched = deps.exec("git", ["fetch", "--prune", "origin"], mainRoot, limit ? FETCH_SHARE_MS : undefined);
  const stale = fetched.status !== 0;
  if (stale) {
    const why = fetched.err || fetched.out;
    if (apply) die(`git fetch --prune origin failed in ${mainRoot}: ${why}; nothing was removed. Without --remove, --apply judges only against refs it just fetched; the dry run still classifies without them, and --remove <path> removes one directory whether or not a fetch succeeds`);
    log(`git fetch --prune origin failed: ${why}`);
    log("the rows below are judged against the origin refs as of the last successful fetch, so a branch merged since then can still show as unmerged");
  }
  if (apply) {
    const dropped = pruneDeadRecords(entries, ctx, deps);
    if (dropped.pruned.length) {
      log(`pruned ${n(dropped.pruned.length, "dead worktree record")}: ${dropped.pruned.map((p) => path.relative(path.dirname(mainRoot), p)).join(", ")}`);
      record({ pruned: dropped.pruned });
      entries = parseWorktreeList(gitOrDie(deps, ["worktree", "list", "--porcelain"], cwd));
      mainEntry = entries[0];
    } else if (dropped.waiting) log(`dead worktree records were not pruned: ${dropped.waiting}`);
  }
  ctx.firstParent = new Set(gitOrDie(deps, ["rev-list", "--first-parent", "refs/remotes/origin/main"], mainRoot).split(/\s+/).filter(Boolean));
  ctx.processes = deps.processes();
  ctx.processStarts = processStartsOf(ctx.processes);
  record({ run: argv.join(" "), main: mainRoot });
  const earlier = parseLog(deps.readLog(logPath));
  ctx.worktreeInventory = worktreeInventory(ctx, deps);
  ctx.moved = movedWorktrees(entries, ctx, deps).moved;
  const leaving = apply ? [] : deadRecords(entries, ctx, deps).dead;
  const without = (inventory, gone) => ({ ...inventory, resolved: inventory.resolved.filter((r) => !gone.some((e) => samePath(e.path, r.entry.path))) });
  ctx.nestingInventory = without(ctx.worktreeInventory, leaving);
  ctx.ownWorktrees = ownWorktreesOf(entries, earlier);

  log(`judging ${n(entries.length, "worktree")} ...`);
  const unjudged = () => ({ verdict: { remove: false, reasons: [`not judged: ${limit.why}`] }, sized: false, decision: "skipped", why: `not judged: ${limit.why}` });
  const rows = await mapLimit(entries, GIT_CONCURRENCY, async (entry) => {
    let facts = null;
    let verdict;
    try {
      entry.killed = killedRemoval(entry, ctx, deps, earlier);
      const judged = entry.killed ? { ...entry, prunable: null } : entry;
      facts = await gatherFactsAsync(judged, ctx, entry.killed?.deps ?? deps);
      verdict = classify(judged, facts);
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      verdict = { remove: false, reasons: [`git could not judge it (${err.message}); left for a person`] };
    }
    const row = { entry, verdict, facts, stray: false, sized: verdict.remove || Boolean(!limit && entry.prunable && facts && !facts.missing), size: null, decision: verdict.remove ? "remove" : "keep", why: [...verdict.reasons, ...(entry.killed ? [`the --apply run at ${entry.killed.since} was stopped while removing it`] : [])].join("; "), since: entry.killed?.since };
    return limit?.over() ? { ...row, ...unjudged() } : row;
  });
  ctx.emptiedFolders = emptiedTypeFolders(entries, earlier, ctx, deps);
  const strayRoots = strayDirs(entries, ctx.root, deps.listDirs, ctx.emptiedFolders);
  const rests = killedRests(entries, ctx, earlier, deps);
  for (const r of rests) {
    const held = heldReason(nestingOf(r.at, ctx.worktreeInventory, deps)) ?? inUse(r.at, ctx, deps);
    const left = `what the --apply run at ${began(r.row)} left of a worktree when it was stopped`;
    rows.push({ entry: { path: r.at, branch: null, detached: false }, verdict: { remove: !held }, stray: true, rest: true, since: began(r.row), sized: true, size: null, decision: held ? "keep" : "remove", why: held ? `${left}; ${held}` : left });
  }
  const strayPaths = [...strayRoots, ...ownLeftovers(entries, strayRoots, ctx, earlier, deps)].filter((p) => !rests.some((r) => samePath(r.at, p)) && !holdsOnly(p, rests, deps));
  for (const p of strayPaths) {
    rows.push({ entry: { path: p, branch: null, detached: false }, verdict: { remove: false }, stray: true, sized: !limit, size: null, decision: "keep", why: strayReason(p, entries, earlier, deps, ctx) });
  }
  for (const r of strandedBranches(earlier)) {
    if (entries.some((e) => e.branch === r.branch) || strayPaths.some((p) => samePath(p, r.path) || samePath(p, `${r.path}${PROBE_SUFFIX}`) || isUnder(r.path, p)) || rests.some((rest) => samePath(rest.at, r.path))) continue;
    if (deps.exec("git", ["rev-parse", "--verify", "-q", `refs/heads/${r.branch}`], mainRoot).status !== 0) continue;
    const own = deps.exec("git", ["rev-list", "--count", `refs/heads/${r.branch}`, "^refs/remotes/origin/main"], mainRoot);
    const finish = own.status !== 0 ? `whether its commits are on origin/main could not be read (${own.err || own.out}); left for a person` : Number(own.out) > 0 ? `it holds ${n(Number(own.out), "commit")} not on origin/main; left for a person` : `every commit on it is on origin/main, so \`git branch -D ${r.branch}\` finishes that removal`;
    rows.push({ entry: { path: r.path, branch: r.branch, detached: false }, verdict: { remove: false }, stray: true, stranded: true, sized: false, size: null, decision: "keep", why: `its branch ${r.branch} is still local and no worktree holds it: ${unfinishedWhat(r, ctx)}${goingOn(r, ctx) ? "" : `; ${finish}`}` });
  }

  const print = rowPrinter(rows, ctx, log);
  const readKept = limit ? null : sizeReader(deps, KEPT_SIZES_MS, "kept worktrees");
  const wantsSize = (row) => Boolean(readKept) && !row.stray && !row.sized && row.entry !== mainEntry && deps.exists(path.resolve(row.entry.path));
  const startReading = () => {
    for (const row of rows.filter(wantsSize)) row.keptSize = readKept(path.resolve(row.entry.path));
  };
  let freed = 0;
  let failed = 0;
  const sizeError = (row) => (err) => {
    row.sizeNote = `could not be sized (${err.message})`;
    return null;
  };
  const rowError = (row) => (err) => ({ outcome: apply ? "failed" : row.decision, note: `${err.message}; the directory is ${deps.exists(path.resolve(row.entry.path)) ? "still there" : "gone"}`, remaining: null });
  const settle = async (row) => {
    if (row.sized) {
      const abs = path.resolve(row.entry.path);
      const scan = await deps.scan(abs).catch(sizeError(row));
      const written = scan && row.since && row.verdict.remove ? await writtenReason(abs, row.since, deps, { stop: limit?.over }) : null;
      if (limit?.over()) {
        Object.assign(row, unjudged());
        return null;
      }
      row.size = scan?.bytes ?? null;
      const reason = scan && row.verdict.remove ? (written ?? linkReason(scan, abs) ?? repoReason(abs, scan, ctx, deps)) : null;
      if (reason) Object.assign(row, { verdict: { remove: false, reasons: [reason] }, decision: "keep", why: reason });
    }
    if (!apply) return row.sizeNote ? { outcome: row.decision, note: row.sizeNote, remaining: null } : null;
    if (!row.verdict.remove) return { outcome: "kept", note: row.sizeNote ?? "", remaining: null };
    if (row.sizeNote) return { outcome: "kept", note: `${row.sizeNote}; the tree is untouched`, remaining: null };
    if (row.rest) {
      const settled = {};
      try {
        await removeOne(row.entry.path, ctx, deps, entries, record, (decision, note) => Object.assign(settled, { outcome: decision, note, remaining: decision === "removed" ? 0 : null }));
      } catch (err) {
        if (!(err instanceof Refusal)) throw err;
        return { outcome: "kept", note: err.message, remaining: null };
      }
      return settled;
    }
    const starting = () => record({ decision: "removing", since: row.since, path: path.resolve(row.entry.path), branch: row.entry.branch, worktree: true, dir: lastingIdentity(path.resolve(row.entry.path), deps), why: row.why });
    return removeWorktree(row.entry, ctx, deps, { mergedPr: row.facts?.mergedPr ?? null, starting });
  };
  const removalsFirst = apply ? [...rows.filter((r) => r.verdict.remove), ...rows.filter((r) => !r.verdict.remove)] : rows;
  let readingKept = false;
  for (const row of removalsFirst) {
    if (!readingKept && !row.verdict.remove) {
      readingKept = true;
      startReading();
    }
    if (apply && row.stray && !row.rest && !row.stranded && rests.some((r) => isUnder(r.at, row.entry.path))) row.why = strayReason(row.entry.path, entries, deps.readLog(logPath), deps, ctx);
    const r = await settle(row).catch(rowError(row));
    if (r) {
      row.decision = r.outcome;
      row.dropped = r.dropped;
      row.stoppedAt = r.since;
      if (r.outcome === "failed") failed++;
      if (r.outcome === "removed" || (r.outcome === "failed" && r.remaining !== null)) freed += Math.max(0, (row.size ?? 0) - (r.remaining ?? 0));
      if (r.note) row.why = r.outcome === "removed" ? `${row.why}; ${r.note}` : `${r.note}; ${row.why}`;
    }
    if (row.keptSize) {
      const { size, note } = await row.keptSize;
      row.size = size;
      row.sizeNote = note;
      if (note) row.why = `${row.why}; ${note}`;
    }
    print(row);
    if (!row.stray) record({ decision: row.decision, unfinished: row.since && row.decision !== "removed" ? true : undefined, path: path.resolve(row.entry.path), branch: row.entry.branch, worktree: true, dropped: row.dropped, since: row.stoppedAt, dir: row.decision === "failed" ? lastingIdentity(path.resolve(row.entry.path), deps) : undefined, why: row.why });
  }

  const worktrees = rows.filter((r) => !r.stray && r.entry !== mainEntry);
  const removable = worktrees.filter((r) => r.verdict.remove);
  const strays = rows.filter((r) => r.stray && !r.stranded && r.decision !== "removed");
  const toFinish = rows.filter((r) => r.rest && r.decision === (apply ? "removed" : "remove")).length;
  const restNote = toFinish ? `; ${apply ? "finished " : ""}${n(toFinish, "removal")} an earlier run was stopped in${apply ? "" : " to finish"}` : "";
  const stranded = rows.filter((r) => r.stranded);
  const skipped = worktrees.filter((r) => r.decision === "skipped").length;
  const kept = worktrees.length - removable.length - skipped;
  const sizeText = (bytes) => (limit ? "" : ` (${formatBytes(bytes)})`);
  const strayPlace = strays.every((r) => isUnder(r.entry.path, ctx.root)) ? " under the worktrees root" : "";
  const strayNote = (strays.length ? `; ${n(strays.length, "directory", "directories")}${strayPlace} ${strays.length === 1 ? "is not a worktree" : "are not worktrees"}${sizeText(strays.reduce((s, r) => s + (r.size ?? 0), 0))}` : "") + (stranded.length ? `; ${n(stranded.length, "branch", "branches")} whose worktree is gone ${stranded.length === 1 ? "is" : "are"} still local (${stranded.map((r) => r.entry.branch).join(", ")})` : "");
  const scanNote = ctx.processes.ok ? "" : `; the processes on this machine could not be listed (${ctx.processes.err}), which kept every worktree`;
  log("");
  let summary;
  if (!apply) {
    const toFree = removable.reduce((sum, r) => sum + (r.size ?? 0), 0);
    summary = `${n(worktrees.length, "worktree")} besides the main checkout: ${removable.length} to remove${sizeText(toFree)}, ${kept} kept${skipped ? `, ${skipped} not judged (${limit.why})` : ""}${restNote}${strayNote}${scanNote}.`;
    log(summary);
    log(limit ? `Dry run; nothing was removed. --apply --root ${mainRoot} --remove <path> removes one of them by name.` : `Dry run; nothing was removed. Run again with --apply --root ${mainRoot} to remove the ${removable.length}.`);
    if (stale) log("The fetch failed, so this used the origin refs as of the last successful fetch; --apply refuses until a fetch succeeds, except with --remove <path>.");
    if (limit) {
      showRecords(mainRoot, log);
      return 0;
    }
  } else {
    const removed = removable.filter((r) => r.decision === "removed").length;
    const free = deps.freeSpace(mainRoot);
    const detached = removable.filter((r) => r.decision === "removed" && r.entry.detached).length;
    const withBranch = removed - detached;
    const branches = detached === 0 ? (removed === 1 ? " and its branch" : " and their branches") : withBranch > 0 ? ` and ${n(withBranch, "branch", "branches")} (${n(detached, "detached worktree")} had none)` : " (detached, so no branch)";
    summary = `Removed ${n(removed, "worktree")}${branches}, freeing ${formatBytes(freed)}; ${n(removable.length - removed - worktrees.filter((r) => r.decision === "failed").length + kept, "worktree")} kept${failed ? `; ${failed} failed (see the rows above for what is left)` : ""}${restNote}${strayNote}${scanNote}.${free != null ? ` Free space now ${formatBytes(free)}.` : ""}`;
    log(summary);
    record({ summary });
    listProcessesAgain(ctx, deps);
  }
  const postLog = apply ? parseLog(deps.readLog(logPath)) : earlier;
  const branchEntries = apply ? parseWorktreeList(gitOrDie(deps, ["worktree", "list", "--porcelain"], cwd)) : entries;
  const branches = await cleanBranchesAsync(ctx, deps, apply, record, branchEntries, [...unfinishedRemovals(postLog), ...strandedBranches(postLog)].map((r) => r.branch));
  const remoteBranches = await cleanRemoteBranches(ctx, deps, apply, record);
  const rootFiles = cleanRootFiles(ctx, deps, apply, record, listedAtStart);
  ctx.worktreeInventory = worktreeInventory(ctx, deps);
  const going = apply ? [] : [...leaving, ...removable.map((r) => r.entry)];
  ctx.nestingInventory = without(ctx.worktreeInventory, going);
  ctx.goingFirst = ctx.worktreeInventory.resolved.filter((r) => !ctx.nestingInventory.resolved.includes(r));
  const drivers = await cleanDriverDirs(ctx, deps, apply, record, rows);
  const jobs = await cleanJobs(ctx, deps, apply, record);
  const filerJobs = await cleanFilerJobs(ctx, deps, apply, record);
  const jobFiles = cleanJobFiles(ctx, deps, apply, record);
  const scratch = await cleanScratch(ctx, deps, apply, record);
  const machine = await cleanMachineScratch(ctx, deps, apply, record);
  const runs = await cleanRunPointers(ctx, deps, apply, record);
  if (!apply) ctx.leavingPointers = new Set(runs.rows.filter((r) => r.decision === "remove").map((r) => r.path));
  const artifacts = await cleanWriterArtifacts(ctx, deps, apply, record);
  const launchers = deps.reviewerSlotRoot ? await cleanLauncherLeftovers({ slotRoot: deps.reviewerSlotRoot(), tempRoot: deps.tmpdir() }, deps, apply, record, formatBytes) : { failed: 0 };
  showRecords(mainRoot, log);
  return failed || branches.failed || remoteBranches.failed || rootFiles.failed || drivers.failed || jobs.failed || filerJobs.failed || jobFiles.failed || scratch.failed || machine.failed || runs.failed || artifacts.failed || launchers.failed ? 1 : 0;
}

if (process.argv[1] && samePath(fs.realpathSync(fileURLToPath(import.meta.url)), fs.realpathSync(process.argv[1]))) {
  try {
    process.exitCode = await main(process.argv.slice(2), { ...liveDeps, suiteRoot: process.env.IMPOWER_CLEAN_SUITE_ROOT || machineRoot });
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    console.error("ERROR: " + err.message);
    process.exitCode = 1;
  }
}
