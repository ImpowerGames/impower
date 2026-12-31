#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { currentOwner } from "../../../scripts/process-table.mjs";
import { ticketsRepo } from "../../repos.mjs";
import { scratchRecordsIn, ticketOfFolder, writerJobRootOf } from "../../scripts/writer-job-root.mjs";
import { driverSession } from "../drive-web-editor/session-dir.mjs";
import { addNamedFolders, describeRecord, finishRecord, holderOf, listRecords, lockRow, logLine, namedFolders, readRecord, recordDir, recordFileOf, recordsRoot, removeRecordDir, takeLock, takeOver, writeRecord } from "./after-merge-records.mjs";
import { LOG_NAME, behindLink, cleanTicketLeftovers, foldersLeftIn, killedRemoval, layoutOf, liveDeps, main as cleanWorktrees, outsideLayouts, parseWorktreeList, runPointers } from "./clean-worktrees.mjs";
import { stopSessionServers } from "./session-servers.mjs";

const SELF = fileURLToPath(import.meta.url);
const ENTRY = ".agents/skills/clean-worktrees/after-merge.mjs";
const LAUNCHER = "scripts/detached-launch.mjs";
const CODE_PATHS = [".agents/repos.json", ".agents/repos.mjs", ".agents/scripts", ".agents/skills/clean-worktrees", ".agents/skills/drive-web-editor", "scripts"];
const CODE_FILE = /\.(?:mjs|json)$/;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
export const LIMITS = Object.freeze({ pollMs: 5 * MINUTE_MS, retryMs: 10 * MINUTE_MS, retryForMs: DAY_MS, maxAgeMs: 14 * DAY_MS });
const GIT_TIMEOUT_MS = 2 * MINUTE_MS;
const GH_TIMEOUT_MS = MINUTE_MS;
const ATTEMPT_TIMEOUT_MS = 60 * MINUTE_MS;
const LAUNCH_WAIT_MS = MINUTE_MS;

const HANDED_LOCK = "IMPOWER_AFTER_MERGE_LOCK";
const SESSION_ENV = /^(?:CLAUDE.*|CODEX_.*|IMPOWER_DRIVER_(?:SESSION|OWNER_PID)|GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|PREFIX)|INIT_CWD|OLDPWD|PWD)$/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const firstLine = (text) => String(text ?? "").trim().split(/\r?\n/)[0];
const days = (ms) => `${Number((ms / DAY_MS).toFixed(1))} days`;
const fold = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const samePath = (a, b) => fold(a) === fold(b);
const answer = (r) => ({ status: r.status, out: (r.stdout ?? "").trim(), err: ((r.stderr ?? "") + (r.error ? r.error.message : "")).trim() });
const run = (cmd, args, cwd, timeout, env = process.env) => answer(spawnSync(cmd, args, { cwd, env, encoding: "utf8", windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024 }));
const git = (cwd, args, env) => run("git", args, cwd, GIT_TIMEOUT_MS, env);

function gitOut(cwd, args, env) {
  const r = git(cwd, args, env);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.err || r.out}`);
  return r.out;
}

export function readPull(mainRoot, pr) {
  const r = run("gh", ["api", `repos/{owner}/{repo}/pulls/${pr}`, "--jq", '[.state, .merged_at // "-", .head.sha, .head.ref] | @tsv'], mainRoot, GH_TIMEOUT_MS);
  const [state, mergedAt, sha, branch] = r.out.split("\t");
  if (r.status !== 0 || !/^(?:open|closed)$/.test(state) || !sha || !branch) return { err: firstLine(r.err || r.out) || "gh gave no answer" };
  return { state: state === "open" ? "open" : mergedAt === "-" ? "closed" : "merged", sha, branch };
}

function coordinatedBy(mainRoot, issue) {
  const { records } = runPointers({ mainRoot }, liveDeps);
  for (const { record } of records) {
    let held;
    try {
      held = JSON.parse(fs.readFileSync(record, "utf8"));
    } catch {
      continue;
    }
    if (held?.ticketsRepository && held.ticketsRepository !== ticketsRepo()) continue;
    if (held?.tickets?.[issue]) return held.title ?? `the run of #${held.issue}`;
  }
  return null;
}

function codeFromMain(mainRoot, to) {
  git(mainRoot, ["fetch", "origin", "main"]);
  if (git(mainRoot, ["cat-file", "-e", `refs/remotes/origin/main:${ENTRY}`]).status !== 0) return false;
  const files = gitOut(mainRoot, ["ls-tree", "-r", "-z", "--name-only", "refs/remotes/origin/main", "--", ...CODE_PATHS]).split("\0").filter((f) => CODE_FILE.test(f));
  const env = { ...process.env, GIT_INDEX_FILE: `${to}.index` };
  try {
    gitOut(mainRoot, ["read-tree", "refs/remotes/origin/main"], env);
    for (let at = 0; at < files.length; at += 100) gitOut(mainRoot, ["checkout-index", "-f", `--prefix=${to.replaceAll("\\", "/")}/`, "--", ...files.slice(at, at + 100)], env);
  } finally {
    fs.rmSync(`${to}.index`, { force: true });
  }
  return true;
}

function codeFromCheckout(mainRoot, to) {
  if (!fs.existsSync(path.join(mainRoot, ENTRY))) return false;
  for (const from of CODE_PATHS) {
    fs.cpSync(path.join(mainRoot, from), path.join(to, from), { recursive: true, filter: (p) => fs.lstatSync(p).isDirectory() ? path.basename(p) !== "node_modules" : CODE_FILE.test(p) && fs.lstatSync(p).isFile() });
  }
  return true;
}

function prepareCode(mainRoot, dir) {
  const to = path.join(dir, `code-${randomUUID().slice(0, 8)}`);
  if (codeFromMain(mainRoot, to) || codeFromCheckout(mainRoot, to)) return to;
  return null;
}

const NO_CODE = `neither origin/main nor the main checkout has ${ENTRY}, so no program could be started; the next stand-alone session's preflight tries again`;

function dropCode(dir, keep = null) {
  for (const name of fs.readdirSync(dir)) {
    if (/^code-/.test(name) && (!keep || !samePath(path.join(dir, name), keep))) fs.rmSync(path.join(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const ownCode = (dir) => fs.readdirSync(dir).map((name) => path.join(dir, name)).find((p) => /^code-/.test(path.basename(p)) && fold(SELF).startsWith(fold(p) + path.sep)) ?? null;

function programEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_ENV.test(name)));
}

export function programCommand(code, dir) {
  return [path.join(code, ENTRY), "run", recordFileOf(dir)];
}

async function launch(mainRoot, dir, code, lock) {
  const { spawnDetached } = await import(pathToFileURL(path.join(code, LAUNCHER)).href);
  const child = spawnDetached(process.execPath, programCommand(code, dir), { cwd: mainRoot, env: { ...programEnv(), [HANDED_LOCK]: lock.token }, stdio: "ignore" });
  let failure = null;
  child.once("error", (err) => { failure = err.message; });
  child.once("exit", (status) => { failure ??= `it exited with ${status}`; });
  child.unref();
  for (const deadline = Date.now() + LAUNCH_WAIT_MS; Date.now() < deadline; await sleep(100)) {
    const row = lockRow(dir);
    if (row?.doing === "wait") return { pid: row.pid };
    if (failure || !fs.existsSync(dir)) break;
  }
  const record = readRecord(dir);
  if (!record) return { finished: "and nothing of the ticket stays" };
  if (record.ended) return { finished: `because ${record.ended.why}` };
  return { failure: failure ?? `it did not take its lock within ${LAUNCH_WAIT_MS / 1000} s` };
}

function save(dir, record) {
  try {
    writeRecord(dir, record);
  } catch (err) {
    if (err.code !== "ENOSPC") throw err;
  }
}

const note = (dir, record, text) => {
  if (record.note?.text === text) return;
  record.note = { at: new Date().toISOString(), text };
  save(dir, record);
  logLine(dir, text);
};

function end(dir, record, state, why) {
  record.ended = { at: new Date().toISOString(), state, why };
  record.note = null;
  save(dir, record);
  logLine(dir, `ended: ${why}`);
}

function ownerOf(artifacts) {
  const file = path.join(artifacts, "owner.json");
  const owner = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Number.isSafeInteger(owner.issue) || owner.issue < 1) throw new Error(`${file} names no ticket`);
  return owner;
}

const isThere = (p) => Boolean(fs.lstatSync(p, { throwIfNoEntry: false }));

function ownScratches(mainRoot, artifacts, owner) {
  const folder = path.dirname(path.resolve(artifacts));
  if (ticketOfFolder(folder) !== owner.issue || !samePath(path.dirname(folder), writerJobRootOf(mainRoot))) return [];
  const link = behindLink(folder, { mainRoot }, liveDeps);
  if (link) throw new Error(link);
  const records = scratchRecordsIn(folder, fs.readdirSync(folder, { withFileTypes: true }));
  const unread = records.find((r) => r.unread);
  if (unread) throw new Error(`the scratch record ${unread.file} could not be read (${unread.unread})`);
  const own = records.filter((r) => owner.session && r.session === owner.session).map((r) => r.scratch);
  return own.filter((scratch, at) => own.findIndex((other) => samePath(other, scratch)) === at && isThere(scratch));
}

function listScratch(scratch, mainRoot) {
  const link = behindLink(scratch, { mainRoot }, liveDeps);
  if (link) throw new Error(link);
  try {
    return { scratch, inLayout: layoutOf(scratch, { mainRoot }, liveDeps) !== null, folders: foldersLeftIn(scratch, liveDeps) };
  } catch (err) {
    throw new Error(`the scratch directory ${scratch} could not be checked (${firstLine(err.message)}); list it by hand`);
  }
}

function nameRefusal(folder, listed, mainRoot) {
  const around = listed.find(({ scratch }) => samePath(folder, scratch) || fold(folder).startsWith(fold(scratch) + path.sep));
  if (!around) return "it is not in a scratch directory that this session's ticket folder records";
  if (samePath(folder, around.scratch)) return "it is the session's scratch directory itself, and only a folder in it can be named";
  const link = behindLink(folder, { mainRoot }, liveDeps);
  if (link) return link;
  if (!around.inLayout) return outsideLayouts(around.scratch);
  if (!isThere(folder)) return "it does not exist";
  return samePath(path.dirname(folder), around.scratch) && around.folders.some((dir) => samePath(dir, folder)) ? null : `it is not one of the folders listed at the top of ${around.scratch}, and only one of those can be named`;
}

export function nameScratch({ pr, artifacts, folders = [], cwd = process.cwd() }, say = console.log) {
  const mainRoot = path.resolve(parseWorktreeList(gitOut(cwd, ["worktree", "list", "--porcelain"]))[0].path);
  const owner = ownerOf(artifacts);
  const run = coordinatedBy(mainRoot, owner.issue);
  if (run) throw new Error(`#${owner.issue} is a ticket of the coordinated run ${JSON.stringify(run)}, whose coordinator lists what is left in scratch directories; nothing was named`);
  const dir = recordDir(mainRoot, pr);
  const record = readRecord(dir);
  if (record && record.ticket !== owner.issue) throw new Error(`the program for pull request #${pr} cleans up #${record.ticket}, not #${owner.issue}; nothing was named`);
  const listed = ownScratches(mainRoot, artifacts, owner).map((scratch) => listScratch(scratch, mainRoot));
  const refused = folders.map((folder) => ({ folder, why: nameRefusal(folder, listed, mainRoot) })).filter((r) => r.why);
  if (refused.length) throw new Error(`nothing was named: ${refused.map((r) => `${r.folder}: ${r.why}`).join("; ")}`);
  const unwatched = (why) => new Error(`no program waits for pull request #${pr} (${why}), so nothing was named; delete these folders yourself or report them`);
  if (folders.length && record?.ended?.state === "closed") throw unwatched("it was closed without merging");
  const isIn = (list, folder) => list.some((other) => samePath(other, folder));
  const added = folders.length ? addNamedFolders(dir, (before) => folders.map((folder) => path.resolve(folder)).reduce((all, folder) => (isIn(all, folder) ? all : [...all, folder]), before)) : null;
  if (folders.length && !added) throw unwatched(`${recordFileOf(dir)} does not exist`);
  const named = added ?? (record ? namedFolders(dir) : []);
  const isNamed = (folder) => isIn(named, folder);
  if (!listed.length) say(`the ticket folder of #${owner.issue} records no scratch directory of this session that is still there, so none was checked; when your runner gave you one, list it yourself`);
  const unnamed = [];
  for (const { scratch, folders: left } of listed) {
    say(left.length ? `folders in ${scratch}:` : `no folder is left in ${scratch}`);
    for (const folder of left) {
      if (!isNamed(folder)) unnamed.push(folder);
      say(`${isNamed(folder) ? "named  " : "unnamed"}  ${folder}`);
    }
  }
  if (unnamed.length) say("nothing removes an unnamed folder: name each one you made with --folder, delete it, or report it with the reason it stays");
  return { named, unnamed };
}

export async function start({ pr, artifacts, cwd = process.cwd(), limits = LIMITS, env = process.env }, say = console.log) {
  const top = gitOut(cwd, ["rev-parse", "--show-toplevel"]);
  const entries = parseWorktreeList(gitOut(cwd, ["worktree", "list", "--porcelain"]));
  const mainRoot = path.resolve(entries[0].path);
  const entry = entries.find((e) => samePath(e.path, top));
  if (samePath(top, mainRoot) || !entry?.branch) throw new Error("run this from the root of the ticket's worktree, with its branch checked out");
  const owner = ownerOf(artifacts);
  const run = coordinatedBy(mainRoot, owner.issue);
  if (run) {
    say(`#${owner.issue} is a ticket of the coordinated run ${JSON.stringify(run)}, whose coordinator cleans up after the merge; nothing was started`);
    return { started: false };
  }
  const dir = recordDir(mainRoot, pr);
  const already = (holder) => {
    say(`the cleanup of pull request #${pr} is already under way (pid ${holder.pid}); nothing was started`);
    return { started: false };
  };
  const running = holderOf(dir);
  if (running.state === "live" || running.state === "unknown") return already(running);
  const pull = readPull(mainRoot, pr);
  if (pull.err) throw new Error(`pull request #${pr} could not be read (${pull.err}); nothing was started`);
  if (pull.branch !== entry.branch) throw new Error(`pull request #${pr} has the head ${pull.branch}, not this worktree's ${entry.branch}; nothing was started`);
  const lock = takeLock(dir, "start");
  if (!lock.taken) return already(lock.holder);
  let got;
  try {
    const record = {
      pr, ticket: owner.issue, branch: entry.branch, mainRoot, worktree: path.resolve(entry.path), directory: liveDeps.dirIdentity(entry.path),
      writer: { dir: path.resolve(artifacts), session: owner.session ?? null }, owner: await currentOwner({ session: driverSession(env), env }),
      startedAt: new Date().toISOString(), limits, note: null, ended: null,
    };
    writeRecord(dir, record);
    const code = prepareCode(mainRoot, dir);
    if (!code) {
      end(dir, record, "no-code", NO_CODE);
      say(`${NO_CODE}. Its record is ${recordFileOf(dir)}`);
      return { started: false };
    }
    got = await launch(mainRoot, dir, code, lock);
  } finally {
    lock.release();
  }
  if (got.failure) throw new Error(`the program for pull request #${pr} did not start (${got.failure}); its record ${recordFileOf(dir)} stays for the next stand-alone session's preflight`);
  if (got.finished) {
    say(`the program for pull request #${pr} has already ended, ${got.finished}`);
    return { started: true, dir };
  }
  say(`pid ${got.pid} removes this worktree, its branch, driver directory, review job directory and private writer directory once pull request #${pr} merges. It looks every ${limits.pollMs / MINUTE_MS} min for up to ${days(limits.maxAgeMs)}; its record is ${recordFileOf(dir)}`);
  const ignored = gitOut(top, ["status", "--porcelain", "--ignored"]).split(/\r?\n/).filter((l) => l.startsWith("!! ")).map((l) => l.slice(3));
  if (ignored.length) say(`ignored paths that go with the worktree, so move out any worth keeping: ${ignored.join(", ")}`);
  return { started: true, pid: got.pid, dir };
}

function uncarried(record, pull, deps) {
  const at = record.worktree;
  if (!record.directory) return `whether the directory at ${at} is still this ticket's worktree cannot be told, since its identity was not recorded`;
  if (deps.dirIdentity(at) !== record.directory) return `another directory stands at ${at} now`;
  const listed = git(record.mainRoot, ["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) return `the worktrees could not be listed (${firstLine(listed.err)})`;
  const entry = parseWorktreeList(listed.out).find((e) => samePath(e.path, at));
  if (!entry) return null;
  if (entry.branch !== record.branch) return `the worktree ${at} has ${entry.branch ?? "no branch"} checked out now, not ${record.branch}`;
  const killed = killedRemoval(entry, { mainRoot: record.mainRoot }, deps, deps.readLog(path.join(record.mainRoot, ".git", LOG_NAME)));
  const inTree = (args) => (killed ? killed.deps.exec("git", args, at, GIT_TIMEOUT_MS) : git(at, args));
  const head = inTree(["rev-parse", "HEAD"]);
  if (head.status !== 0) return `the last commit in ${at} could not be read (${firstLine(head.err)})`;
  if (head.out !== pull.sha && git(record.mainRoot, ["merge-base", "--is-ancestor", head.out, "refs/remotes/origin/main"]).status !== 0) return `the worktree ${at} has work the merge did not carry: its commit ${head.out.slice(0, 12)} is neither the head that merged nor on origin/main`;
  const status = inTree(["status", "--porcelain"]);
  if (status.status !== 0) return `git status failed in ${at} (${firstLine(status.err)})`;
  const changes = status.out.split(/\r?\n/).filter((l) => l && !/^\?\? .*\.stackdump"?$/.test(l));
  if (changes.length) return `the worktree ${at} has uncommitted changes (${changes.length} ${changes.length === 1 ? "file" : "files"})`;
  return null;
}

function worktreeAt(mainRoot, folder) {
  const listed = git(mainRoot, ["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) return `the worktrees could not be listed (${firstLine(listed.err)})`;
  return parseWorktreeList(listed.out).some((e) => samePath(e.path, folder)) ? `${folder} is a registered worktree` : null;
}

async function removeNamed({ mainRoot, pr }, deps, lines) {
  let folders;
  try {
    folders = namedFolders(recordDir(mainRoot, pr));
  } catch (err) {
    return [`the folders the session named could not be read (${firstLine(err.message)})`];
  }
  const kept = [];
  for (const folder of folders) {
    const from = lines.length;
    try {
      if (!isThere(folder)) continue;
      await cleanWorktrees(["--apply", "--root", mainRoot, "--remove", folder], { ...deps, barsRemoval: () => worktreeAt(mainRoot, folder) });
      if (isThere(folder)) throw new Error(lines.slice(from).find((l) => /^failed\b/.test(l))?.replace(/\s{2,}/g, "  ") ?? "it is still there");
    } catch (err) {
      kept.push(`the named folder ${folder} (${firstLine(err.message)})`);
    }
  }
  return kept;
}

function finish(mainRoot, dir) {
  const left = finishRecord(mainRoot, dir, isThere);
  return left.length ? `the session named ${left.join(", ")} while the cleanup ran` : null;
}

async function removeTicket(record, deps, lines) {
  const { mainRoot, worktree, branch } = record;
  const pull = readPull(mainRoot, record.pr);
  if (pull.err) return `pull request #${record.pr} could not be read (${pull.err})`;
  if (pull.state !== "merged") return `pull request #${record.pr} is ${pull.state}, not merged`;
  const fetched = git(mainRoot, ["fetch", "origin", "main"]);
  if (fetched.status !== 0) return `origin/main could not be fetched (${firstLine(fetched.err || fetched.out)}), so nothing was removed`;
  if (fs.existsSync(worktree)) {
    const kept = uncarried(record, pull, deps) ?? stopSessionServers(worktree, record.owner, deps);
    if (kept) return kept;
    const from = lines.length;
    try {
      await cleanWorktrees(["--apply", "--root", mainRoot, "--remove", worktree], { ...deps, barsRemoval: () => uncarried(record, pull, deps) });
    } catch (err) {
      return firstLine(err.message);
    }
    if (fs.existsSync(worktree)) return lines.slice(from).find((l) => /^failed\b/.test(l)) ?? `the worktree ${worktree} is still there`;
  }
  const named = await removeNamed(record, deps, lines);
  const from = lines.length;
  const left = await cleanTicketLeftovers({ mainRoot, worktree, branch, ticket: record.ticket, writer: (dir, owner) => samePath(dir, record.writer.dir) || Boolean(record.writer.session && owner?.issue === record.ticket && owner.session === record.writer.session) }, deps);
  if (left.refused) return left.refused;
  const stays = lines.slice(from).filter((l) => /^(?:kept|failed)\s/.test(l) && !left.lasting.includes(l)).map((l) => l.replace(/\s{2,}/g, "  ")).concat(named);
  if (stays.length) return `the worktree is gone, and this stays: ${stays.join("; ")}`;
  if (fs.existsSync(record.writer.dir)) {
    const row = left.lasting.find((l) => l.includes(path.basename(record.writer.dir)));
    return `the worktree is gone, and the private writer directory ${record.writer.dir} stays: ${row ? row.replace(/\s{2,}/g, "  ") : "it is neither in the ticket's folder nor in a session scratch folder clean-worktrees reads"}`;
  }
  return null;
}

export async function attempt(record, over = {}) {
  const lines = [];
  const deps = {
    ...liveDeps,
    cwd: () => record.mainRoot,
    log: (...a) => lines.push(...a.join(" ").split("\n")),
    runNode: (args, { env, timeout }) => run(process.execPath, args, record.mainRoot, timeout, env),
    ...over,
  };
  let reason;
  try {
    reason = await removeTicket(record, deps, lines);
  } catch (err) {
    reason = firstLine(err.message);
  }
  let launchers = Boolean(record.launchersChecked);
  if (!launchers) {
    try {
      launchers = !(await cleanTicketLeftovers({ mainRoot: record.mainRoot, launchers: true }, deps)).refused;
    } catch (err) {
      lines.push(`review launchers' leftovers could not be checked (${firstLine(err.message)})`);
    }
  }
  return { reason, launchers, lines: lines.filter(Boolean) };
}

function runScript(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: ATTEMPT_TIMEOUT_MS });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.once("error", (e) => { err += e.message; });
    child.once("close", (status) => resolve({ status, out, err }));
  });
}

const errorLine = (err) => err.trim().split(/\r?\n/).find((l) => /error/i.test(l)) ?? (firstLine(err) || "no output");

async function runAttempt(record, dir, script) {
  const { status, out, err } = await runScript([script, "attempt", recordFileOf(dir)], record.mainRoot);
  let result;
  try {
    result = JSON.parse(out.trim().split(/\r?\n/).at(-1));
  } catch {
    result = { reason: `the cleanup did not finish (exit ${status}): ${errorLine(err)}`, lines: [] };
  }
  for (const line of result.lines) logLine(dir, line);
  if (result.launchers && !record.launchersChecked) {
    record.launchersChecked = true;
    save(dir, record);
  }
  return result;
}

async function sweepLeftovers({ mainRoot }, script) {
  const { status, out, err } = await runScript([path.join(path.dirname(script), "clean-worktrees.mjs"), "--apply", "--root", mainRoot, "--leftovers"], mainRoot);
  if (status !== 0) throw new Error(`exit ${status}: ${err.trim() ? errorLine(err) : out.trim().split(/\r?\n/).at(-1)}`);
}

function logSweepFailure({ mainRoot, pr }, dir, why) {
  const failed = `what finished sessions left was not all removed after pull request #${pr} merged (${why})`;
  try {
    fs.appendFileSync(path.join(mainRoot, ".git", LOG_NAME), `${JSON.stringify({ at: new Date().toISOString(), failed })}\n`);
  } catch {
    logLine(dir, failed);
  }
}

export async function watch(dir, lock, { script = SELF, pull = readPull, tryCleanup = runAttempt, sweep = sweepLeftovers, now = Date.now } = {}) {
  let mergedAt = null;
  for (;;) {
    if (!lock.mine()) return "replaced";
    const record = readRecord(dir);
    const { limits, pr, mainRoot } = record;
    const old = now() - Date.parse(record.startedAt) >= limits.maxAgeMs;
    const found = pull(mainRoot, pr);
    let wait = limits.pollMs;
    if (found.state === "closed") {
      end(dir, record, "closed", `pull request #${pr} was closed without merging, so nothing was removed`);
      return "ended";
    }
    if (found.state === "merged") {
      mergedAt ??= now();
      wait = limits.retryMs;
      let { reason } = await tryCleanup(record, dir, script);
      if (!reason) {
        try {
          await sweep(record, script);
        } catch (err) {
          logSweepFailure(record, dir, firstLine(err.message));
        }
        reason = finish(mainRoot, dir);
        if (!reason) return "done";
      }
      if (old || now() - mergedAt >= limits.retryForMs) {
        end(dir, record, "kept", `pull request #${pr} merged, and after the last try something stays: ${reason}`);
        return "ended";
      }
      note(dir, record, `pull request #${pr} merged; trying again, because ${reason}`);
    } else {
      const said = found.err ? `pull request #${pr} could not be read (${found.err})` : `pull request #${pr} is open`;
      if (old) {
        end(dir, record, "age", `it reached its age limit of ${days(limits.maxAgeMs)}: ${said}`);
        return "ended";
      }
      note(dir, record, said);
    }
    await sleep(wait);
  }
}

async function runProgram(dir) {
  const code = ownCode(dir);
  const handed = process.env[HANDED_LOCK];
  delete process.env[HANDED_LOCK];
  const lock = handed ? takeOver(dir, handed, "wait") : null;
  if (!lock) {
    if (code) fs.rmSync(code, { recursive: true, force: true });
    return;
  }
  try {
    dropCode(dir, code);
    const outcome = await watch(dir, lock);
    if (outcome === "ended") dropCode(dir);
  } catch (err) {
    logLine(dir, `stopped by an error: ${err.stack ?? err.message}`);
    const record = readRecord(dir);
    if (record && lock.mine()) note(dir, record, `its program stopped on an error (${firstLine(err.message)})`);
    throw err;
  } finally {
    lock.release();
  }
}

async function resumeOne({ pr, dir }, mainRoot) {
  const lock = takeLock(dir, "resume", { create: false });
  if (lock.gone) return `cleared  #${pr}  its cleanup finished meanwhile`;
  if (!lock.taken) return `running  #${pr}  pid ${lock.holder.pid} has it`;
  let got;
  try {
    const record = readRecord(dir);
    if (!record) return `kept     #${pr}  ${dir} holds no record; delete it by hand`;
    const of = `#${pr} (${record.worktree})`;
    const pull = readPull(mainRoot, pr);
    if (pull.err) return `kept     ${of}  the pull request could not be read (${pull.err})${record.ended ? `; it ended because ${record.ended.why}` : ""}`;
    if (pull.state === "closed") {
      if (!fs.existsSync(record.worktree) && git(mainRoot, ["rev-parse", "--verify", "-q", `refs/heads/${record.branch}`]).status !== 0) {
        removeRecordDir(mainRoot, dir);
        return `cleared  ${of}  the pull request was closed without merging, and its worktree and branch are gone`;
      }
      if (record.ended?.state !== "closed") end(dir, record, "closed", `pull request #${pr} was closed without merging, so nothing was removed`);
      return `kept     ${of}  ${record.ended.why}`;
    }
    dropCode(dir);
    const code = prepareCode(mainRoot, dir);
    if (!code) {
      end(dir, record, "no-code", NO_CODE);
      return `kept     ${of}  ${NO_CODE}`;
    }
    if (pull.state === "merged") {
      const reason = (await runAttempt(record, dir, path.join(code, ENTRY))).reason ?? finish(mainRoot, dir);
      if (!reason) {
        return `cleaned  ${of}  the pull request merged, and nothing of the ticket stays`;
      }
      if (record.ended) {
        end(dir, record, "kept", `pull request #${pr} merged, and something stays: ${reason}`);
        dropCode(dir);
        return `kept     ${of}  ${record.ended.why}`;
      }
    }
    Object.assign(record, { startedAt: new Date().toISOString(), ended: null });
    writeRecord(dir, record);
    got = await launch(mainRoot, dir, code, lock);
  } finally {
    lock.release();
  }
  if (got.failure) return `kept     #${pr}  its program did not start again (${got.failure})`;
  return got.finished ? `ended    #${pr}  its program started again and has already ended, ${got.finished}` : `started  #${pr}  pid ${got.pid} waits for it again`;
}

export async function resume({ cwd = process.cwd() } = {}, say = console.log) {
  const mainRoot = path.resolve(parseWorktreeList(gitOut(cwd, ["worktree", "list", "--porcelain"]))[0].path);
  const records = listRecords(mainRoot);
  if (!records.length) say(`no after-merge records under ${recordsRoot(mainRoot)}`);
  for (const at of records) {
    const { state, text } = describeRecord(at);
    if (state === "running" || state === "unknown") say(`${state.padEnd("cleaned".length)}  ${text}`);
    else {
      try {
        say(await resumeOne(at, mainRoot));
      } catch (err) {
        say(`kept     #${at.pr}  ${firstLine(err.message)}`);
      }
    }
  }
}

const USAGE = "Usage: after-merge.mjs start --pr <number> --artifacts <private writer directory>   (from the ticket's worktree)\n       after-merge.mjs scratch --pr <number> --artifacts <private writer directory> [--folder <folder in your scratch directory>]...\n       after-merge.mjs resume";

function scratchArgs(argv) {
  const folders = [];
  const rest = [];
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] !== "--folder") rest.push(...argv.slice(i, i + 2));
    else if (path.isAbsolute(argv[i + 1] ?? "")) folders.push(argv[i + 1]);
    else throw new Error(USAGE);
  }
  return { ...startArgs(rest), folders };
}

function startArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--pr", "--artifacts"].includes(argv[i]) || !argv[i + 1] || opts[argv[i]]) throw new Error(USAGE);
    opts[argv[i]] = argv[i + 1];
  }
  const pr = Number(opts["--pr"]);
  if (!Number.isSafeInteger(pr) || pr < 1 || !path.isAbsolute(opts["--artifacts"] ?? "")) throw new Error(USAGE);
  return { pr, artifacts: opts["--artifacts"] };
}

async function cli([command, ...rest]) {
  if (command === "start") await start(startArgs(rest));
  else if (command === "scratch") nameScratch(scratchArgs(rest));
  else if (command === "resume" && !rest.length) await resume();
  else if (command === "run" && rest.length === 1) await runProgram(path.dirname(rest[0]));
  else if (command === "attempt" && rest.length === 1) {
    const result = await attempt(readRecord(path.dirname(rest[0])));
    fs.writeSync(1, `${JSON.stringify(result)}\n`);
  } else throw new Error(USAGE);
}

if (process.argv[1] && samePath(fs.realpathSync(SELF), fs.realpathSync(process.argv[1]))) {
  try {
    await cli(process.argv.slice(2));
  } catch (err) {
    console.error(`after-merge: ${err.message}`);
    process.exitCode = 1;
  }
}
