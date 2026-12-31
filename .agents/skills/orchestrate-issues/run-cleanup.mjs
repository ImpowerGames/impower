import os from "node:os";
import path from "node:path";
import { mainCheckout } from "../../scripts/review-job-root.mjs";
import { ticketOfFolder, writerJobRootOf } from "../../scripts/writer-job-root.mjs";
import { remove as removeFilerTree } from "../../scripts/filer-worktree.mjs";
import { behindLink, checkoutSpellings, cleanTicketLeftovers, filerJobRootOf, formatBytes, jobRootOf, linkGuard, liveDeps, lockOptions, main as cleanWorktrees, parseWorktreeList, removeJobDir, runPointers, usersOf } from "../clean-worktrees/clean-worktrees.mjs";
import { emptyRecordFolder, within } from "../clean-worktrees/record-folder.mjs";
import { checkoutDir } from "../drive-web-editor/session-dir.mjs";
import { artifactParentsOf, cleanArtifacts, readRecord, sessionOf, unreportedOutcome, updateRecord } from "./issue-run.mjs";
import { samePath } from "./watch-liveness.mjs";

const THIS_COMMAND = /integration\.mjs["']?\s+["']?(?:retire|close-issue)\b/;
const ARTIFACT_DIR = /^(?:writer|launch|resume)-(\d+)-/;
const FILER_FILE = /^filer-(\d+)-/;
const UNRECOGNISED = "clean-worktrees does not recognise it, so whose it is cannot be told";
const NOT_HERE = "the run's record names no writer on this machine that it belongs to, so another session may have made it";
const firstLine = (error) => String(error?.message ?? error).split("\n")[0];
const absolute = (p) => typeof p === "string" && path.isAbsolute(p);
const keyOf = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const itemKey = (item) => (item.path ? keyOf(item.path) : `branch ${item.branch}`);

function there(p, deps) {
  try { deps.lstat(p); return true; }
  catch (error) { return !["ENOENT", "ENOTDIR"].includes(error.code); }
}

function cleanupDeps(file, mainRoot, over) {
  const base = { ...liveDeps, ...over };
  const rows = new Map();
  const deps = {
    ...base,
    cwd: () => mainRoot,
    log: () => {},
    appendLog: (at, line) => {
      const row = JSON.parse(line);
      if (row.why && row.decision) rows.set(row.path ? keyOf(row.path) : `branch ${row.branch}`, row);
      base.appendLog(at, line);
    },
    processes: () => {
      const listing = base.processes();
      return listing.ok ? { ...listing, list: listing.list.filter((p) => !(THIS_COMMAND.test(p.cmd ?? "") && usersOf(file, [p], -1).length)) } : listing;
    },
  };
  return { deps, rows };
}

function holdersOf(ticket, host) {
  const holders = [ticket.owner, ticket.pending, ...(ticket.history ?? []).map((h) => h.owner ?? h.pending)].filter((h) => h && absolute(h.worktree));
  const seen = new Map();
  for (const h of holders) {
    const at = h.handle?.host ?? h.host ?? host;
    seen.set(`${at} ${keyOf(h.worktree)} ${h.branch ?? ""}`, { worktree: path.resolve(h.worktree), branch: h.branch ?? null, host: at });
  }
  return [...seen.values()];
}

function sessionsOf(record) {
  const owners = Object.values(record.tickets ?? {}).flatMap((t) => [t.owner, ...(t.history ?? []).map((h) => h.owner)]);
  return new Set([record.coordinator?.session, ...(record.previousCoordinators ?? []).map((c) => c?.session), ...owners.map((o) => sessionOf(o)), ...owners.map((o) => (["session", "task"].includes(o?.handle?.kind) ? o.handle.id : null))].filter((s) => typeof s === "string" && s));
}

const numbersOf = (record, snapshot) => new Set([record.issue, ...Object.keys(record.tickets ?? {}), ...Object.keys(record.filed ?? {}), ...(snapshot.tickets ?? []).map((t) => t.number)].map(Number));

export function runLeftovers({ file, record, snapshot, mainRoot, deps, sessions = sessionsOf(record), host = os.hostname() }) {
  const listed = deps.exec("git", ["worktree", "list", "--porcelain"], mainRoot);
  if (listed.status !== 0) throw new Error(`The worktrees could not be listed (${firstLine(listed.err || listed.out)}); nothing was changed`);
  const entries = parseWorktreeList(listed.out);
  const refs = deps.exec("git", ["for-each-ref", "--format=%(refname:short)", "refs/heads"], mainRoot);
  if (refs.status !== 0) throw new Error(`The local branches could not be listed (${firstLine(refs.err || refs.out)}); nothing was changed`);
  const branches = new Set(refs.out.split(/\r?\n/).filter(Boolean));
  const originHead = deps.exec("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], mainRoot);
  const defaults = new Set(["main", ...(originHead.status === 0 ? [originHead.out.trim().replace(/^origin\//, "")] : [])]);
  const folder = path.dirname(path.resolve(file));
  const driverHome = deps.driverHome?.();
  const known = new Map([...(snapshot.tickets ?? []), ...(snapshot.flakes ?? [])].map((t) => [t.number, t]));
  const items = new Map();
  const add = (item) => { if (!items.has(itemKey(item))) items.set(itemKey(item), item); };
  for (const [key, ticket] of Object.entries(record.tickets ?? {})) {
    const number = Number(key);
    const seen = known.get(number);
    const holders = holdersOf(ticket, host);
    const trees = holders.filter((t) => !samePath(t.worktree, mainRoot));
    const local = trees.filter((t) => t.host === host);
    const unowned = holders.length && holders.every((h) => h.host !== host) ? { foreign: true, reason: NOT_HERE } : {};
    for (const tree of trees) {
      if (tree.host !== host) {
        add({ ticket: number, kind: "worktree", path: tree.worktree, elsewhere: tree.host, reason: `it was made on ${tree.host}, which this machine cannot check` });
        continue;
      }
      const entry = entries.find((e) => samePath(e.path, tree.worktree)) ?? null;
      if (entry || there(tree.worktree, deps)) add({ ticket: number, kind: "worktree", path: tree.worktree, tree: trees.find((t) => samePath(t.worktree, tree.worktree) && t.branch === entry?.branch) ?? tree, entry });
      if (tree.branch && !defaults.has(tree.branch) && branches.has(tree.branch)) add({ ticket: number, kind: "branch", branch: tree.branch, tree });
      if (driverHome) for (const spelling of checkoutSpellings(tree.worktree)) {
        const dir = checkoutDir(spelling, { IMPOWER_DRIVER_HOME: driverHome });
        if (there(dir, deps)) add({ ticket: number, kind: "driver directory", path: dir, tree });
      }
    }
    for (const w of seen?.worktrees ?? []) {
      if (!samePath(w.path, mainRoot) && !trees.some((t) => samePath(t.worktree, w.path)) && there(w.path, deps)) add({ ticket: number, kind: "worktree", path: path.resolve(w.path), foreign: true, reason: "the run's record does not name it, so another session may have made it" });
    }
    const headOf = (pr) => seen?.prs?.find((p) => p.number === pr)?.branch;
    const pulls = new Set([...(seen?.prs ?? []).map((p) => p.number), ...(ticket.results ?? []).map((r) => Number(r.report?.pr)), ...(record.operations ?? []).filter((o) => o.kind === "merge" && o.ticket === number).map((o) => o.pr)].filter((pr) => Number.isSafeInteger(pr) && pr > 0));
    for (const pr of pulls) {
      const dir = path.join(jobRootOf(mainRoot), `pr-${pr}`);
      const tree = headOf(pr) ? local.find((t) => t.branch === headOf(pr)) : local[0];
      if (there(dir, deps)) add({ ticket: number, kind: "review job directory", path: dir, ...(tree ? { tree } : { foreign: true, reason: NOT_HERE }) });
    }
    for (const parent of artifactParentsOf(record, [number])) {
      if (behindLink(parent, { mainRoot }, deps)) { if (there(parent, deps)) add({ ticket: number, kind: "artifact folder", path: parent, ...unowned }); continue; }
      for (const name of deps.listDirs(parent)) if (Number(ARTIFACT_DIR.exec(name)?.[1]) === number && !within(folder, path.join(parent, name))) add({ ticket: number, kind: `${name.split("-")[0]} directory`, path: path.join(parent, name), artifact: true, ...unowned });
    }
    const own = path.join(writerJobRootOf(mainRoot), `issue-${number}`);
    if (number !== record.issue && there(own, deps)) add({ ticket: number, kind: "ticket folder", path: own, ...unowned });
  }
  for (const name of deps.listDirs(filerJobRootOf(mainRoot))) {
    const dir = path.join(filerJobRootOf(mainRoot), name);
    let owner;
    try { owner = JSON.parse(deps.readFile(path.join(dir, "owner.json"))); } catch { continue; }
    if (!sessions.has(owner?.owner)) continue;
    const worktree = absolute(owner.tree) ? path.resolve(owner.tree) : null;
    const branch = typeof owner.branch === "string" && owner.branch.startsWith("repro/filer-") && branches.has(owner.branch) ? owner.branch : null;
    const filer = { name, owner: owner.owner, worktree, branch, live: worktree !== null && (entries.some((e) => samePath(e.path, worktree)) || there(worktree, deps)) };
    add({ kind: "filer job directory", path: dir, filer });
    if (filer.live) add({ kind: "filer worktree", path: worktree, filer });
    if (branch) add({ kind: "branch", branch, filer });
  }
  const numbers = numbersOf(record, snapshot);
  for (const parent of sharedParents(record, folder, deps)) {
    if (behindLink(parent, { mainRoot }, deps)) continue;
    for (const entry of deps.readEntries(parent).filter((e) => !e.isDirectory())) {
      const issue = Number(FILER_FILE.exec(entry.name)?.[1]);
      const mine = entry.isFile() && numbers.has(issue);
      add({ kind: mine ? "filer file" : "loose file", path: path.join(parent, entry.name), mine, issue, ...(!mine && { reason: "it lies beside the run's writer directories, and nothing in its name says that this run made it" }) });
    }
  }
  return [...items.values()];
}

function sharedParents(record, folder, deps) {
  return artifactParentsOf(record, Object.keys(record.tickets ?? {})).filter((p) => ticketOfFolder(p) === null && path.basename(p) !== "scratchpad" && !within(p, folder) && there(p, deps));
}

function otherRuns(file, mainRoot, deps) {
  const { records, unreadable } = runPointers({ mainRoot }, deps);
  const runs = [];
  let unknown = unreadable.length ? `the coordinator pointer ${unreadable[0].pointer} could not be read (${unreadable[0].why}), so whether another run needs it cannot be told` : null;
  for (const named of records.filter((p) => !samePath(p.record, file))) {
    try {
      const record = JSON.parse(deps.readFile(named.record));
      if (!record || typeof record !== "object") throw new Error("it is not a run record");
      runs.push({ record, sessions: sessionsOf(record).add(named.coordinator) });
    } catch (error) {
      if (error.code !== "ENOENT") unknown ??= `the run record ${named.record} could not be read (${firstLine(error)}), so whether another run needs it cannot be told`;
    }
  }
  return { runs, unknown };
}

function heldTicket(file, number, mainRoot, deps) {
  const { runs, unknown } = otherRuns(file, mainRoot, deps);
  if (unknown) return unknown;
  const other = runs.find(({ record }) => record.tickets?.[number]?.owner || record.tickets?.[number]?.pending);
  if (other) return `the run of #${other.record.issue} has a writer or a pending start on #${number}`;
  const record = readRecord(file);
  const unreported = record.tickets?.[number] ? unreportedOutcome(record, number) : null;
  return unreported && !unreported.evidence ? `#${number}'s last writer (${unreported.id}) has no report recorded since it started; record the report with result, or run clean-artifacts with --evidence saying where its outcome is kept` : null;
}

function heldFiler(file, owner, mainRoot, deps) {
  const { runs, unknown } = otherRuns(file, mainRoot, deps);
  const other = runs.find(({ sessions }) => sessions.has(owner));
  return unknown ?? (other ? `its session ${owner} also works for the run of #${other.record.issue}` : null);
}

function usedBy(at, listing, deps) {
  if (!listing.ok) return `the processes on this machine could not be listed (${listing.err})`;
  const users = usersOf(at, listing.list, deps.pid());
  return users.length ? `its path is on the command line of pid ${users.map((p) => p.pid).join(", ")}` : null;
}

async function sized(item, mainRoot, deps) {
  if (!item.path || item.elsewhere || behindLink(item.path, { mainRoot }, deps)) return null;
  try {
    const stat = deps.lstat(item.path);
    return stat.isDirectory() ? (await deps.scan(item.path)).bytes : stat.size;
  } catch { return null; }
}

const ignoredIn = (worktree, deps) => deps.exec("git", ["status", "--porcelain", "--ignored"], worktree).out.split(/\r?\n/).filter((l) => l.startsWith("!! ")).map((l) => l.slice(3));

export async function cleanRun(file, { coordinator, snapshot, left, over = {}, finishFiler = removeFilerTree }) {
  const record = readRecord(file);
  const mainRoot = mainCheckout(record.checkout);
  const { deps, rows } = cleanupDeps(file, mainRoot, over);
  const sessions = sessionsOf(record);
  const look = () => runLeftovers({ file, record, snapshot, mainRoot, deps, sessions });
  const before = look();
  const reasons = new Map(), ignored = new Map();
  const keep = (item, why) => reasons.set(itemKey(item), why);
  const attempt = async (items, action) => {
    try {
      const result = await action();
      if (result?.refused) for (const item of items) keep(item, result.refused);
    } catch (error) { for (const item of items) keep(item, firstLine(error)); }
  };

  const tickets = [...new Set(before.filter((i) => i.ticket && !i.foreign && !i.elsewhere).map((i) => i.ticket))];
  for (const number of tickets) {
    const own = before.filter((i) => i.ticket === number && !i.foreign && !i.elsewhere);
    const held = heldTicket(file, number, mainRoot, deps);
    if (held) { for (const item of own) keep(item, held); continue; }
    if (own.some((i) => i.artifact)) {
      try {
        const { output } = updateRecord(file, { expectRevision: readRecord(file).revision, coordinator }, (r) => cleanArtifacts(r, { ticket: number, evidence: unreportedOutcome(r, number)?.evidence, processes: deps.processes }));
        for (const k of output.kept) keep({ path: k.dir }, k.reason);
      } catch (error) { for (const item of own) keep(item, firstLine(error)); continue; }
    }
    const settled = new Set();
    for (const item of own.filter((i) => i.kind === "worktree")) {
      settled.add(item.tree);
      const mine = own.filter((i) => i.tree === item.tree);
      if (item.entry && item.entry.branch !== item.tree.branch) { for (const i of mine) keep(i, `the worktree ${item.path} has ${item.entry.branch ?? "no branch"} checked out, not the ${item.tree.branch ?? "branch"} the run recorded`); continue; }
      if (item.entry) ignored.set(itemKey(item), ignoredIn(item.path, deps));
      await attempt([item], () => cleanWorktrees(["--apply", "--root", mainRoot, "--remove", item.path], deps));
      if (there(item.path, deps)) { for (const i of mine) if (i !== item) keep(i, `its worktree ${item.path} stays`); continue; }
      if (!item.entry) await attempt(mine, () => cleanTicketLeftovers({ mainRoot, worktree: item.path, branch: item.tree.branch, ticket: number }, deps));
    }
    const loose = [...new Set(own.map((i) => i.tree).filter((t) => t && !settled.has(t)))];
    for (const tree of loose) await attempt(own.filter((i) => i.tree === tree), () => cleanTicketLeftovers({ mainRoot, worktree: tree.worktree, branch: tree.branch, ticket: number }, deps));
    const folder = own.find((i) => i.kind === "ticket folder");
    if (folder && there(folder.path, deps)) await attempt([folder], () => cleanTicketLeftovers({ mainRoot, ticket: number }, deps));
  }

  const jobs = before.filter((i) => i.kind === "filer job directory");
  for (const job of jobs) {
    const { filer } = job, own = before.filter((i) => i.filer === filer);
    const held = heldFiler(file, filer.owner, mainRoot, deps);
    if (held) { for (const item of own) keep(item, held); continue; }
    if (filer.live) { await attempt(own, () => finishFiler(path.join(job.path, "owner.json"), filer.owner, { refuseChanges: true })); continue; }
    if (!filer.branch) continue;
    if (filer.worktree) await attempt(own.filter((i) => i.branch), () => cleanTicketLeftovers({ mainRoot, worktree: filer.worktree, branch: filer.branch }, deps));
    if (deps.exec("git", ["show-ref", "--verify", "--quiet", `refs/heads/${filer.branch}`], mainRoot).status !== 1) keep(job, `its branch ${filer.branch} stays`);
  }
  const ended = new Set(jobs.filter((i) => !reasons.has(itemKey(i))).map((i) => i.filer.name));
  if (ended.size) await attempt(jobs.filter((i) => ended.has(i.filer.name)), () => cleanTicketLeftovers({ mainRoot, filers: (name) => ended.has(name) }, deps));

  const files = before.filter((i) => i.mine);
  const listing = files.length ? deps.processes() : null;
  for (const item of files) await attempt([item], () => {
    const held = heldTicket(file, item.issue, mainRoot, deps) ?? usedBy(item.path, listing, deps);
    if (held) throw new Error(held);
    linkGuard(item.path, { mainRoot }, deps).remove(() => deps.removeFile(item.path));
  });
  const empties = [];
  for (const parent of sharedParents(record, path.dirname(path.resolve(file)), deps)) {
    try {
      if (behindLink(parent, { mainRoot }, deps) || deps.readEntries(parent).length) continue;
      const used = usedBy(parent, deps.processes(), deps);
      if (used) throw new Error(used);
      linkGuard(parent, { mainRoot }, deps).remove(() => deps.removeEmptyDir(parent));
    } catch (error) { empties.push({ kind: "artifact folder", path: parent, reason: firstLine(error) }); }
  }

  const after = look();
  const stays = new Set(after.map(itemKey));
  const listed = new Set([...after, ...empties].map(itemKey));
  const why = (item) => item.reason ?? reasons.get(itemKey(item)) ?? rows.get(itemKey(item))?.why ?? (item.path && rows.get(keyOf(path.dirname(item.path)))?.why) ?? (item.kind === "review job directory" ? `no pull request of ${item.tree.branch ?? "the run's worktree"} is ${path.basename(item.path)}, so nothing ties it to this run` : "the cleanup gave no reason; run retire again");
  const kept = after.map((item) => ({ ...item, reason: why(item) }));
  const unknown = left.folders === null ? [{ kind: "scratch directory", path: null, reason: left.reason }] : left.folders.filter((dir) => there(dir, deps) && !listed.has(keyOf(dir))).map((dir) => ({ kind: "unrecognised folder", path: dir, reason: UNRECOGNISED }));
  return {
    cleaned: before.filter((i) => !stays.has(itemKey(i))).map((i) => ({ ...named(i), ...(ignored.get(itemKey(i))?.length && { ignored: ignored.get(itemKey(i)) }) })),
    kept: await withSizes([...kept, ...empties, ...unknown], mainRoot, deps),
  };
}

const named = ({ ticket, kind, path: at, branch }) => ({ ...(ticket && { ticket }), kind, ...(at && { path: at }), ...(!at && branch && { branch }) });

async function withSizes(items, mainRoot, deps) {
  const out = [];
  for (const item of items) out.push({ ...named(item), bytes: item.bytes === undefined ? await sized(item, mainRoot, deps) : item.bytes, reason: item.reason });
  return out;
}

export function keptReport(kept) {
  if (!kept.length) return "Nothing this run made is left on this machine.";
  return ["This run left these on this machine:", ...kept.map((k) => `- ${k.kind}${k.ticket ? ` of #${k.ticket}` : ""} ${k.path ?? k.branch ?? "(not listed)"}${k.files ? ` (${k.files.length} files)` : ""}, ${k.bytes === null ? (k.branch ? "no files of its own" : "size unknown") : formatBytes(k.bytes)}: ${k.reason}`)].join("\n");
}

export async function sweepLeftovers(file, { record, kept, over = {} }) {
  const mainRoot = mainCheckout(record.checkout);
  const { deps } = cleanupDeps(file, mainRoot, over);
  const lines = [];
  let leftovers;
  try {
    const status = await cleanWorktrees(["--apply", "--root", mainRoot, "--leftovers"], { ...deps, log: (...a) => lines.push(a.join(" ")) });
    leftovers = { summary: lines.at(-1), ...(status !== 0 && { failed: lines.filter((l) => /^failed\s/.test(l)) }) };
  } catch (error) { leftovers = { refused: firstLine(error) }; }
  return { leftovers, kept: kept.filter((k) => !k.path || there(k.path, deps)) };
}

function recordFolderInUse(dir, mainRoot, deps) {
  const { records, unreadable } = runPointers({ mainRoot }, deps);
  const named = records.find((p) => within(p.record, dir));
  if (named) return `the coordinator pointer ${named.pointer} names its run record ${named.record}`;
  if (unreadable.length) return `the coordinator pointer ${unreadable[0].pointer} could not be read (${unreadable[0].why}), so whether it names a run record here cannot be told`;
  return usedBy(dir, deps.processes(), deps);
}

export async function cleanRecordFolder(file, { record, kept, over = {} }) {
  const mainRoot = mainCheckout(record.checkout);
  const dir = path.dirname(path.resolve(file));
  const { deps } = cleanupDeps(file, mainRoot, over);
  const parent = path.dirname(dir);
  const scratch = ticketOfFolder(parent) === null ? [parent, path.dirname(parent)].find((p) => path.basename(p) === "scratchpad") ?? null : null;
  const sweep = async () => {
    try {
      const swept = await cleanTicketLeftovers({ mainRoot, ticket: record.issue, writer: (at) => samePath(at, dir), scratch: (at) => scratch !== null && samePath(at, scratch) }, deps);
      return swept.refused ? [{ kind: "run scratch", path: parent, reason: swept.refused }] : swept.rows.filter((r) => r.decision !== "removed").map((r) => ({ kind: r.files ? "loose files" : "run scratch", path: r.path, files: r.files, bytes: r.size, reason: r.why }));
    } catch (error) { return [{ kind: "run scratch", path: parent, reason: firstLine(error) }]; }
  };
  let rows = await sweep(), problem = null;
  if (there(dir, deps)) {
    const lock = await deps.lockApply(mainRoot, "a retired run's record folder", deps.log, lockOptions(deps));
    if (lock.refused) problem = lock.refused;
    else try {
      problem = recordFolderInUse(dir, mainRoot, deps);
      if (!problem) {
        const guard = linkGuard(dir, { mainRoot }, deps);
        emptyRecordFolder(dir, removeJobDir, [], guard);
        const owner = path.join(dir, "owner.json");
        if (there(owner, deps)) guard.remove(() => deps.removeFile(owner));
        guard.remove(() => deps.removeEmptyDir(dir));
      }
    } catch (error) { problem = firstLine(error); }
    finally { lock.release(); }
    if (!problem) rows = await sweep();
  }
  const seen = new Set(kept.filter((k) => k.path).map((k) => keyOf(k.path)));
  const removed = !there(dir, deps);
  const late = rows.filter((r) => there(r.path, deps) && !samePath(r.path, dir) && (r.files || !seen.has(keyOf(r.path))));
  const own = removed ? [] : [{ kind: "record folder", path: dir, reason: problem ?? rows.find((r) => samePath(r.path, dir))?.reason ?? "it could not be removed" }];
  const sizes = await withSizes([...own, ...late], mainRoot, deps);
  return { removed, ...(problem && !removed && { reason: problem }), kept: sizes.map((k, i) => ({ ...k, ...([...own, ...late][i].files && { files: [...own, ...late][i].files }) })) };
}
