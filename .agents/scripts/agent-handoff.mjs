import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { reserveReviewerSlot, releaseReviewerSlot, processIdentity, reviewerSlotStatus } from "../../scripts/reviewer-slots.mjs";
import { withJob,retryBusy,git,failureDetails,sameIdentity,readJson as readJobJson } from './review-job-store.mjs';
import { verifyCodexReviewResult,validateCodexReviewer,verifyReviewerExecutable,validateAgyReviewer,assertAgyReviewerShape,verifyAgyReviewResult,agyReportName,agyAppDataDir,geminiLinuxFollowUp,byteOrderMark } from './native-reviewer.mjs';
import {nativeReviewerEnvironment,protectPrivatePath,nativeCodexArgs,codexReviewMode,discardReviewerState,agyProfileEnvironment} from './reviewer-security.mjs';
import { resolveReviewer, applyResolvedReviewer, routeVendor, geminiReviewerModels, canonicalPlanModels, readUsageLimits, routeUnavailable, usageLimitPattern, resolvedRow } from "./reviewer-defaults.mjs";
import { reviewJobRoot, assertInsideJobRoot, assertWalkedJobState, reviewJobFiles } from "./review-job-root.mjs";
import { validateExecutionShape, executionCommands, startExecutionService, executionClientCommand } from "./reviewer-execution.mjs";
import { installFingerprint, installChanges } from "./reviewed-install.mjs";
import { removeProbeCheckouts, snapshotReviewerDirectory } from "./reviewer-probe-cleanup.mjs";
import { readRepos, reviewThread, ticketsRepo } from "../repos.mjs";
import { extensionAdmission, coordinationOf } from "./checkpoint-blocks.mjs";
import { sessionDir } from "../skills/drive-web-editor/session-dir.mjs";
import { useWorktreeTemp } from "../skills/drive-web-editor/worktree-temp.mjs";

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function completionDirectoryIdentity(directory) {
  try {
    const stat = fs.lstatSync(directory, { bigint: true });
    if (!stat.isDirectory() || fs.realpathSync.native(directory) !== directory) throw new Error("not a physical directory");
    return `${stat.dev}:${stat.ino}`;
  } catch (error) {
    throw new Error(`Cannot validate completion directory ${directory}: ${error.message}`);
  }
}

function readCompletion({ completion, reviewerDirectory, workspaceCompletion }) {
  if (workspaceCompletion === undefined) return read(completion);
  const { id, directoryIdentity } = workspaceCompletion ?? {};
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ||
      typeof reviewerDirectory !== "string" || !path.isAbsolute(reviewerDirectory) ||
      completion !== path.join(reviewerDirectory, `completion-${id}.json`)) {
    throw new Error(`Invalid workspace completion artifact path ${completion}`);
  }
  if (completionDirectoryIdentity(reviewerDirectory) !== directoryIdentity) throw new Error(`Completion directory identity changed: ${reviewerDirectory}`);
  const stat = fs.lstatSync(completion, { bigint: true, throwIfNoEntry: false });
  if (!stat) {
    if (completionDirectoryIdentity(reviewerDirectory) !== directoryIdentity) throw new Error(`Completion directory identity changed: ${reviewerDirectory}`);
    throw Object.assign(new Error(`Completion artifact is absent: ${completion}`), { code: "ENOENT" });
  }
  const plain = (file) => file.isFile() && file.nlink === 1n && file.ino !== 0n;
  if (!plain(stat)) throw new Error(`Completion artifact ${completion} must be a plain single-link file`);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = fs.openSync(completion, flags);
    const opened = fs.fstatSync(fd, { bigint: true });
    const current = fs.lstatSync(completion, { bigint: true });
    const sameInode = (file) => plain(file) && file.ino === stat.ino && file.birthtimeNs === stat.birthtimeNs;
    const openedDeviceMatches = opened.dev === stat.dev || (process.platform === "win32" && stat.dev === 0n);
    if (!sameInode(opened) || !openedDeviceMatches || !sameInode(current) || current.dev !== stat.dev ||
        completionDirectoryIdentity(reviewerDirectory) !== directoryIdentity) {
      throw new Error(`Completion artifact ${completion} changed while opening it`);
    }
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read completion artifact ${completion}: ${error.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const gitHead = (cwd) => git(cwd,['rev-parse','HEAD']);
const gitStatus = (cwd) => git(cwd,['status','--porcelain']);
export const configuredRoute = (value) => value.replace(/\[[^\]]+\]$/, "");
const readReviewComment = (thread, id, cwd) => JSON.parse(execFileSync("gh", ["api", `repos/${thread.repo}/issues/comments/${id}`], { cwd, encoding: "utf8", windowsHide: true }));
const readPullState = (repos, pr, cwd) => JSON.parse(execFileSync("gh", ["pr", "view", String(pr), "--repo", repos.code, "--json", "state,isDraft,headRefOid"], { cwd, encoding: "utf8", windowsHide: true }));

export function pullForReview({ coordinatorPosts, readPull, pr, cwd, head, unread = () => {} }) {
  if (!coordinatorPosts) return checkPullForReview(readPull(pr, cwd), head, pr);
  let pull;
  try { pull = readPull(pr, cwd); } catch (error) { unread(String(error?.message ?? error).split("\n")[0]); return; }
  checkPullForReview(pull, head, pr);
}

export function checkPullForReview(pull, head, pr) {
  if (pull?.state !== "OPEN") throw new Error(`Pull request #${pr} is ${pull?.state ?? "unreadable"}; a reviewer launches only on an open pull request`);
  if (pull.headRefOid !== head) throw new Error(`Pull request #${pr}'s pushed head is ${pull.headRefOid ?? "unreadable"}, not the worktree's head ${head}; push the head the reviewer freezes, mark the pull request ready on it with gh pr ready, then launch`);
  if (pull.isDraft !== false) throw new Error(`Pull request #${pr} is a draft at ${head}; mark it ready on the head the reviewer freezes with gh pr ready, which starts its Test Suite run, then launch`);
}

const onThread = (comment, thread) => typeof comment?.issue_url === "string" && comment.issue_url.toLowerCase() === thread.issueUrl.toLowerCase();

export async function verifyReviewComment(id, thread, head, cwd, { readComment = readReviewComment, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), attempts = 6, notBefore } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let comment;try{comment=readComment(thread,id,cwd);}catch(error){if(attempt===attempts)throw error;}
    if (onThread(comment, thread) && typeof comment.body==='string'&&comment.body.includes(head) && (notBefore===undefined||Number.isFinite(Date.parse(comment.created_at))&&Date.parse(comment.created_at)>=Math.floor(Date.parse(notBefore)/1000)*1000)) return comment;
    if (attempt < attempts) await wait(1000);
  }
  const where = `${thread.repo}#${thread.number}`;
  throw new Error(notBefore===undefined?`Comment does not verify review thread ${where} and head`:`Comment does not verify review thread ${where}, head and current reviewer launch time ${notBefore}`);
}

const listThreadComments = (thread, since, cwd) => JSON.parse(execFileSync("gh", ["api", "--paginate", "--slurp", `repos/${thread.repo}/issues/${thread.number}/comments?per_page=100&since=${encodeURIComponent(since)}`], { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 })).flat();

export function threadCoordination(thread, cwd, { listComments = listThreadComments, readIssue = (repo, number) => JSON.parse(execFileSync("gh", ["api", `repos/${repo}/issues/${number}`], { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 })) } = {}) {
  const prefix = `https://api.github.com/repos/${thread.repo}/issues/`;
  return coordinationOf(thread.number, {
    parentOf: (number) => {
      const url = readIssue(thread.repo, number).parent_issue_url;
      return typeof url === "string" && url.startsWith(prefix) && /^\d+$/.test(url.slice(prefix.length)) ? Number(url.slice(prefix.length)) : null;
    },
    commentsOf: (number) => listComments({ repo: thread.repo, number }, "1970-01-01T00:00:00Z", cwd),
  });
}

export function deriveMissingCompletion(step, thread, head, notBefore, reportToken, cwd, excluded, { listComments = listThreadComments } = {}) {
  if (step.role !== "review") return null;
  if (step.next.length !== 1) throw new Error(`Completion artifact missing and the review declares ${step.next.length} transitions; confirm coverage from the review thread's comments`);
  const floor = Math.floor(Date.parse(notBefore) / 1000) * 1000;
  const reports = listComments(thread, notBefore, cwd).filter((comment) => Number.isSafeInteger(comment.id) && !excluded.has(comment.id) && onThread(comment, thread) && typeof comment.body === "string" && comment.body.includes(reportToken) && comment.body.includes(head) && Date.parse(comment.created_at) >= floor);
  if (!reports.length) return null;
  if (reports.length > 1) throw new Error(`Completion artifact missing and ${reports.length} reports name head ${head} since launch (${reports.map((comment) => comment.id).join(", ")}); confirm which one this reviewer posted`);
  return { head, next: step.next[0], commentIds: [reports[0].id], summary: `Derived from posted report ${reports[0].id}; no completion artifact was found at the launcher's path` };
}

export function checkReviewRound(round, completedRound, finalCorrections, reviewRoundLimit = 3) {
  if (!Number.isInteger(round) || round < 1 || round > reviewRoundLimit || round < completedRound) throw new Error(`Review round must be 1..${reviewRoundLimit} and preserve the completed round count`);
  if (round > completedRound + 1) throw new Error("Review round cannot skip ahead of the recorded count");
  if (finalCorrections && completedRound >= reviewRoundLimit) throw new Error(`Final corrections after round ${reviewRoundLimit} require explicit user direction for further review; no automatic review`);
}

export function plannedReviewerPending(round, completedRound, completedRoundReviews, reviewers) {
  const planned = Array.isArray(reviewers) ? reviewers.length : reviewers;
  return round === completedRound && Number.isInteger(completedRoundReviews) && Number.isInteger(planned) && completedRoundReviews < planned;
}

const reviewerIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function validateReviewerIdentity(name, step) {
  const named = Array.isArray(step?.reviewers);
  if (named && (step.reviewers.length < 1 || step.reviewers.length > 3 || !step.reviewers.every((id) => typeof id === "string" && reviewerIdPattern.test(id)) || new Set(step.reviewers).size !== step.reviewers.length)) throw new Error(`Step ${name} reviewers must be its round's planned reviewer count from 1 through 3, or its 1 to 3 distinct planned reviewer ids`);
  if (step?.reviewerId === undefined && step?.attempt === undefined) {
    if (named) throw new Error(`Step ${name} names its round's planned reviewers, so it needs reviewerId, the planned reviewer it launches`);
    return;
  }
  if (!named) throw new Error(`Step ${name} reviewerId and attempt need reviewers listing the round's planned reviewer ids`);
  if (!step.reviewers.includes(step.reviewerId)) throw new Error(`Step ${name} reviewerId must be one of its planned reviewers ${step.reviewers.join(", ")}; a reviewer added after the round was planned needs a new round`);
  if (step.attempt !== undefined && (!Number.isSafeInteger(step.attempt) || step.attempt < 1)) throw new Error(`Step ${name} attempt must be a positive integer`);
}

function validateCompletedRoundReviewers(config) {
  const record = config.completedRoundReviewers, planned = config.plannedRoundReviewers;
  if (record == null && planned == null) return;
  if (!Array.isArray(planned) || planned.length < 1 || planned.length > 3 || !planned.every((id) => typeof id === "string" && reviewerIdPattern.test(id)) || new Set(planned).size !== planned.length) throw new Error("Supply plannedRoundReviewers from the journal with completedRoundReviewers: the completed round's 1 to 3 distinct planned reviewer ids");
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Supply completedRoundReviewers from the journal as an object of planned reviewer ids and their completed attempts");
  const entries = Object.entries(record);
  if (!entries.length || !entries.every(([id, attempt]) => planned.includes(id) && Number.isSafeInteger(attempt) && attempt >= 1)) throw new Error("completedRoundReviewers maps each completed reviewer id of plannedRoundReviewers to its positive completed attempt");
  if (config.completedRoundReviews !== entries.length) throw new Error("Supply completedRoundReviewers with completedRoundReviews equal to its number of reviewers, both from the journal's latest completed row");
}

export function checkReviewerPlace(step, completedRound, completedRoundReviewers, plannedRoundReviewers) {
  if (step.round !== completedRound) return;
  if (step.reviewerId === undefined) {
    if (completedRoundReviewers) throw new Error(`Round ${step.round} records reviewers ${Object.keys(completedRoundReviewers).join(", ")}; its later reviewers need reviewerId and the planned reviewer ids`);
    return;
  }
  if (!completedRoundReviewers || !plannedRoundReviewers) throw new Error(`Supply completedRoundReviewers, plannedRoundReviewers and completedRoundReviews from the journal: reviewer ${step.reviewerId} in round ${step.round} needs the round's record to know whether it retries one`);
  if (step.reviewers.join("\n") !== plannedRoundReviewers.join("\n")) throw new Error(`Round ${step.round} planned reviewers ${plannedRoundReviewers.join(", ")}; the step's planned reviewers ${step.reviewers.join(", ")} differ, and a round's planned reviewers cannot change once it has started`);
  const previous = Object.hasOwn(completedRoundReviewers, step.reviewerId) ? completedRoundReviewers[step.reviewerId] : undefined;
  if (previous !== undefined && (step.attempt ?? 1) <= previous) throw new Error(`Reviewer ${step.reviewerId} completed attempt ${previous} in round ${step.round}; a retry needs a higher attempt`);
}

export function readJournalRows(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line, i) => {
    try { return JSON.parse(line); } catch { throw new Error(`${file} line ${i + 1} is not JSON`); }
  });
}

function firstJournalLine(file) {
  const fd = fs.openSync(file, "r");
  try { const buffer = Buffer.alloc(4096); const n = fs.readSync(fd, buffer, 0, buffer.length, 0); return buffer.subarray(0, n).toString("utf8").split("\n")[0]; }
  finally { fs.closeSync(fd); }
}

export function readJournals(jobDir) {
  const journalFiles = [], plans = new Map();
  for (const { file, size } of reviewJobFiles(jobDir)) {
    if (size === 0) continue;
    let head;
    try { head = JSON.parse(firstJournalLine(file)); } catch { head = null; }
    if (head?.event === "coordinator") { journalFiles.push(file); continue; }
    if (size > 4 * 2 ** 20) continue;
    let plan;
    try { plan = readJobJson(file); } catch { continue; }
    if (typeof plan?.journal === "string" && plan.steps && typeof plan.steps === "object") plans.set(path.resolve(plan.journal), plan);
  }
  return journalFiles.sort().flatMap((file) => {
    let rows;
    try { rows = readJournalRows(file); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
    return [{ file, rows, plan: plans.get(path.resolve(file)) ?? null }];
  });
}

export function launchEvidence(rows, index) {
  const of = rows.filter((row) => row.index === index);
  const find = (event) => of.find((row) => row.event === event) ?? null;
  const exited = find("exited");
  const notStarted = find("not-started");
  const settledAt = exited ?? (find("running") ? null : notStarted);
  const drainConfirmation = settledAt ? of.slice(of.indexOf(settledAt) + 1).find((row) => row.event === "execution-drained") ?? null : null;
  return { exited, notStarted, ended: settledAt, service: find("execution-service"), drained: settledAt?.executionDrained === true || drainConfirmation !== null, drainConfirmation, running: find("running"), identified: find("identified"), confirmedAbsent: Boolean(find("confirmed-absent")), reserved: Boolean(find("reserved")), last: of.at(-1) ?? null };
}

const TERMINAL_ROWS = new Set(["finished", "blocked", "report-posted"]);

export function appendJournalRow(fd, row) {
  fs.writeSync(fd, JSON.stringify({ time: new Date().toISOString(), ...row }) + "\n");
  fs.fsyncSync(fd);
}

function assertLockRecovered(journal, coordinator, refuse, holdingRecovery) {
  const dir = path.dirname(journal);
  const names = fs.readdirSync(dir);
  const same = (a, b) => typeof a === "string" && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const readJson = (file) => { try { return read(file); } catch { return null; } };
  const copies = names.filter((name) => /^agent-handoff\.lock\.recovered-\d+\.json$/.test(name)).map((name) => readJson(path.join(dir, name)));
  if (!copies.some((copy) => same(copy?.journal, journal) && sameIdentity(copy?.processIdentity, coordinator))) throw refuse(`no recovered lock copy beside it names this journal and its coordinator (PID ${coordinator.pid}); run node .agents/scripts/agent-handoff.mjs recover-lock <worktree> first`);
  for (const name of names.filter((name) => name.endsWith(".json"))) {
    const plan = readJson(path.join(dir, name));
    if (!same(plan?.journal, journal) || typeof plan.worktree !== "string") continue;
    let lock;
    try { lock = git(fs.realpathSync.native(plan.worktree), ["rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock"]); } catch { continue; }
    if (same(readJson(lock)?.journal, journal) || (!holdingRecovery && fs.existsSync(lockRecoveryMarker(lock)))) throw refuse(`the worktree lock ${lock} still names it or is being recovered; run recover-lock first`);
  }
}

export function settleLaunch(journal, { identifyProcess = processIdentity, holdingRecovery = false } = {}) {
  const refuse = (why) => new Error(`Journal ${journal} not settled: ${why}`);
  if (typeof journal !== "string" || !path.isAbsolute(journal)) throw refuse("give the journal as an absolute path");
  let rows;
  try { rows = readJournalRows(journal); } catch (error) { throw refuse(`it is unreadable (${error.message})`); }
  if (!rows.length) throw refuse("it is empty");
  const lastRow = rows.at(-1).event;
  if (TERMINAL_ROWS.has(lastRow)) throw refuse(`it already ends in a terminal ${lastRow} row`);
  const coordinator = rows.find((row) => row.event === "coordinator")?.processIdentity;
  if (!validIdentity(coordinator)) throw refuse("its coordinator row records no OS start identity");
  const launch = rows.findLast((row) => row.event === "launching");
  if (!launch || !Number.isSafeInteger(launch.index)) throw refuse("it records no launch with a step index");
  const evidence = launchEvidence(rows, launch.index);
  const exited = evidence.exited;
  if (exited && rows.at(-1) !== exited) throw refuse(`step ${launch.step} has rows after its exited row, so its launcher went on past the exit; inspect it by hand`);
  if (exited && evidence.service && !evidence.drained) throw refuse(`step ${launch.step} started a delegated execution service (${evidence.service.directory}) whose shutdown failed or was not recorded, so its commands may still run; once they have exited, record that with node .agents/scripts/agent-handoff.mjs confirm-drained ${journal}`);
  if (!exited && evidence.service) throw refuse(`step ${launch.step} started a delegated execution service (${evidence.service.directory}) whose drain was never journalled, so its commands may still run; confirm they have exited by hand`);
  const running = evidence.running;
  if (!running && !exited) throw refuse(`step ${launch.step} records no running row, so there is no started child to settle; inspect it by hand`);
  if (sameIdentity(coordinator, identifyProcess(coordinator.pid))) throw refuse(`its coordinator (PID ${coordinator.pid}) is still running; await its exit`);
  if (exited) {
    assertLockRecovered(journal, coordinator, refuse, holdingRecovery);
    const verifiedAt = new Date().toISOString();
    const fd = fs.openSync(journal, "a");
    try { appendJournalRow(fd, { event: "blocked", reason: `The launcher (PID ${coordinator.pid}) died after journalling that step ${launch.step}'s child exited with code ${exited.code}${exited.signal ? ` (signal ${exited.signal})` : ""}; its coordinator was verified absent by start identity at ${verifiedAt} and the launch was settled by settle-launch`, exitCode: exited.code, coordinatorIdentity: coordinator, verifiedAt, settledBy: "settle-launch" }); }
    finally { fs.closeSync(fd); }
    return { settled: journal, index: launch.index, step: launch.step, coordinator, child: evidence.identified?.childIdentity ?? null, exitCode: exited.code, verifiedAt };
  }
  const identified = evidence.identified;
  const child = identified?.childIdentity ?? null;
  if (identified && (!validIdentity(child) || child.pid !== running.pid)) throw refuse(`it records a malformed OS identity for child PID ${running.pid}; confirm the child's exit by hand`);
  if (!evidence.confirmedAbsent) {
    const live = identifyProcess(child ? child.pid : running.pid);
    if (child ? sameIdentity(child, live) : live) throw refuse(child ? `its child (PID ${child.pid}) is still running; await its exit` : `PID ${running.pid} of its child is in use and the journal records no OS start identity to tell reuse apart; confirm the child's exit by hand`);
  }
  assertLockRecovered(journal, coordinator, refuse, holdingRecovery);
  const verifiedAt = new Date().toISOString();
  const fd = fs.openSync(journal, "a");
  try {
    if (!evidence.confirmedAbsent) appendJournalRow(fd, { event: "confirmed-absent", index: launch.index, step: launch.step, childIdentity: child, childPid: running.pid, coordinatorIdentity: coordinator, verifiedAt, settledBy: "settle-launch" });
    appendJournalRow(fd, { event: "blocked", reason: `The launcher (PID ${coordinator.pid}) died before journalling step ${launch.step}'s exit; its coordinator and child were verified absent by start identity at ${verifiedAt} and the launch was settled by settle-launch`, settledBy: "settle-launch" });
  } finally { fs.closeSync(fd); }
  return { settled: journal, index: launch.index, step: launch.step, coordinator, child, verifiedAt };
}

export function tallyRounds(events) {
  const declares = (e) => e.plannedRoundReviewers ?? e.plannedReviewers;
  const planOf = (e) => (declares(e) ? declares(e).join(", ") : e.plannedCount === null ? null : `${e.plannedCount} unnamed`);
  const rounds = new Map();
  for (const e of events) {
    const r = rounds.get(e.round) ?? { round: e.round, planned: declares(e) ?? null, plannedCount: e.plannedCount, plan: planOf(e), completedReviewers: {}, counted: 0, posted: 0, seen: 0, complete: false, changed: [] };
    rounds.set(e.round, r);
    if (r.plan === null && planOf(e) !== null) { r.plan = planOf(e); r.plannedCount = e.plannedCount; }
    else if (planOf(e) !== null && planOf(e) !== r.plan) r.changed.push({ file: e.file, declared: planOf(e) });
    if (e.launch) continue;
    if (e.reviewerId) r.completedReviewers[e.reviewerId] = Math.max(Object.hasOwn(r.completedReviewers, e.reviewerId) ? r.completedReviewers[e.reviewerId] : 0, e.attempt);
    if (e.posted) r.posted++;
    else r.counted = Math.max(r.counted, e.completedRoundReviews ?? 0);
    r.seen++;
    r.complete = r.planned ? r.planned.every((id) => Object.hasOwn(r.completedReviewers, id)) : r.plannedCount !== null && Math.min(r.counted + r.posted, r.seen) >= r.plannedCount;
    e.complete = r.complete;
  }
  return rounds;
}

export function reviewAccounting(journals) {
  const launches = [], completions = [], files = [];
  const byTime = (a, b) => Date.parse(a.time) - Date.parse(b.time);
  for (const { file, rows, plan } of journals) {
    const last = rows.at(-1)?.event ?? null;
    files.push({ file, last, terminal: TERMINAL_ROWS.has(last), unconfirmedChild: rows.some((row) => row.event === "blocked" && /unconfirmed/.test(row.reason ?? "")) });
    const launchOf = new Map(), completionOf = new Map();
    for (const row of rows) {
      if (row.event === "launching" && row.role === "review") {
        const declared = plan?.steps && Object.hasOwn(plan.steps, row.step) ? plan.steps[row.step]?.reviewers : undefined;
        const launch = { file, index: row.index, time: row.time, round: row.round, reviewerId: row.reviewerId ?? null, attempt: row.attempt ?? 1, plannedReviewers: row.plannedReviewers ?? null, reportToken: typeof row.reportToken === "string" ? row.reportToken : null, reportNotBefore: row.reportNotBefore ?? row.time, plannedCount: !plan ? null : Array.isArray(declared) ? declared.length : Number.isSafeInteger(declared) ? declared : 1, evidence: launchEvidence(rows, row.index), terminal: TERMINAL_ROWS.has(last) };
        launch.head = launch.evidence.running?.head ?? null;
        const after = rows.slice(rows.indexOf(row) + 1), next = after.findIndex((r) => r.event === "launching"), slice = next < 0 ? after : after.slice(0, next);
        const changed = slice.some((r) => (r.event === "review-state-checked" && (r.headUnchanged !== true || r.changedPaths || r.installChanges?.length)) || (r.event === "blocked" && /Review changed|Role left uncommitted work/.test(r.reason ?? "")));
        const verified = !plan || !plan.steps?.[row.step] || row.agyAppDataDir || plan.steps[row.step].nativeResult ? slice.some((r) => r.event === "reviewer-result-verified" && r.index === row.index) : true;
        const exited = launch.evidence.exited;
        launch.reportStands = Boolean(launch.reportToken && launch.head && exited?.code === 0 && !exited.signal && !exited.stopped && verified && !changed);
        launchOf.set(row.index, launch);
        launches.push(launch);
      }
      if (row.event === "completed" && launchOf.has(row.index)) {
        const launch = launchOf.get(row.index);
        const completion = { file, index: row.index, time: row.time, recordedAt: row.recordedAt ?? null, round: launch.round, reviewerId: row.reviewerId ?? null, attempt: row.attempt ?? 1, reviewedHead: row.reviewedHead, comments: [...(row.commentIds ?? [])], completedRoundReviews: row.completedRoundReviews ?? null, plannedCount: launch.plannedCount, plannedRoundReviewers: row.plannedRoundReviewers ?? null, pendingReviewers: row.pendingReviewers ?? null };
        completionOf.set(row.index, completion);
        completions.push(completion);
      }
      if (row.event === "report-posted" && completionOf.has(row.index) && Number.isSafeInteger(row.commentId)) completionOf.get(row.index).comments.push(row.commentId);
    }
  }
  launches.sort(byTime);
  completions.sort(byTime);
  const rounds = tallyRounds([...launches.map((l) => ({ ...l, launch: true })), ...completions].sort(byTime));
  for (const r of rounds.values()) {
    r.completedCount = r.planned ? Object.keys(r.completedReviewers).length : Math.min(r.counted, r.seen);
  }
  const completedRound = Math.max(0, ...completions.map((c) => c.round));
  const latest = completions.filter((c) => c.round === completedRound).at(-1) ?? null;
  const current = rounds.get(completedRound);
  return {
    files, launches, completions, rounds: [...rounds.values()].sort((a, b) => a.round - b.round),
    completedRound, startedRound: Math.max(0, ...launches.map((l) => l.round)), reviewedHead: latest?.reviewedHead ?? null,
    recovery: { completedReviewRound: completedRound, reviewedHead: latest?.reviewedHead ?? null, completedRoundReviews: current ? current.completedCount : null, completedRoundReviewers: current?.planned ? current.completedReviewers : null, plannedRoundReviewers: current?.planned ?? null },
  };
}

export function promptReviewerAdmission(config, resolved = false) {
  for (const [name, step] of Object.entries(config.steps)) {
    if (step.role !== "review" || typeof step.prompt !== "string" || !fs.existsSync(step.prompt)) continue;
    const named = /the reviewer model is `([^`]+)`/.exec(fs.readFileSync(step.prompt, "utf8"))?.[1];
    if (named !== undefined && configuredRoute(named) !== configuredRoute(config.reviewer)) throw new Error(`Step ${name}'s prompt names reviewer ${named}, but this plan launches ${config.reviewer}${resolved ? ", which the launcher resolved from the reviewer defaults" : ""}; rebuild the prompt with build-review-prompt.mjs and reviewer ${config.reviewer} in its context`);
  }
}

export function journalRecoveryAdmission(config, accounting) {
  const recorded = accounting.recovery;
  if (!recorded.completedReviewRound || config.completedReviewRound > recorded.completedReviewRound) return;
  const latest = accounting.completions.filter((c) => c.round === recorded.completedReviewRound).at(-1);
  const carry = `carry completedReviewRound ${recorded.completedReviewRound}, reviewedHead ${recorded.reviewedHead}, completedRoundReviews ${recorded.completedRoundReviews}${recorded.completedRoundReviewers ? `, completedRoundReviewers ${JSON.stringify(recorded.completedRoundReviewers)} and plannedRoundReviewers ${JSON.stringify(recorded.plannedRoundReviewers)}` : ""} from the PR's journals, whose latest completion is in ${latest.file}; completedReviewRound is the latest completed row's completedRound, even while that round still plans a reviewer`;
  if (config.completedReviewRound < recorded.completedReviewRound) throw new Error(`completedReviewRound ${config.completedReviewRound} is below round ${recorded.completedReviewRound}, which already has a reviewer completion; ${carry}`);
  const continuing = config.steps?.[config.first]?.round === recorded.completedReviewRound;
  const reviews = config.completedRoundReviews ?? (continuing ? 0 : recorded.completedRoundReviews);
  if (recorded.completedRoundReviews != null && reviews < recorded.completedRoundReviews) throw new Error(`completedRoundReviews ${config.completedRoundReviews ?? "(omitted)"} is below the ${recorded.completedRoundReviews} completed reviewers of round ${recorded.completedReviewRound}; ${carry}`);
  if (recorded.completedRoundReviewers && (config.completedRoundReviewers || continuing)) {
    const dropped = Object.entries(recorded.completedRoundReviewers).filter(([id, attempt]) => !(config.completedRoundReviewers?.[id] >= attempt)).map(([id, attempt]) => `${id} attempt ${attempt}`);
    if (dropped.length) throw new Error(`completedRoundReviewers drops ${dropped.join(", ")} of round ${recorded.completedReviewRound}; ${carry}`);
  }
}

export function verifyNativeReviewResult(output,format='claude-json',step) {
  if(format==='codex-jsonl')return verifyCodexReviewResult(output);
  if(format==='agy-stream-json')return verifyAgyReviewResult(output,{model:step?.model,effort:step?.effort,appDataDir:step?.appDataDir});
  if(format!=='claude-json')throw new Error('Unsupported native reviewer result transport');
  if(fs.statSync(output).size>16*1024*1024)throw new Error('Native reviewer result exceeds bounded inspection');
  const text=fs.readFileSync(output,'utf8').trim();
  let result;try{result=JSON.parse(text.split('\n').at(-1));}catch{throw new Error('Missing final native reviewer JSON result');}
  if(result.type!=='result'||result.subtype!=='success'||result.is_error!==false||result.stop_reason!=='end_turn')throw new Error('Native reviewer failed or interrupted');
}

function pendingRecoveryReviewer(config) {
  const step = config.steps?.[config.first];
  if (step?.role !== "review" || !plannedReviewerPending(step.round, config.completedReviewRound, config.completedRoundReviews, step.reviewers)) return false;
  const { completedRoundReviewers, plannedRoundReviewers } = config;
  if (!plannedRoundReviewers) return Number.isInteger(step.reviewers) && step.reviewers <= 3 && step.reviewerId === undefined && step.attempt === undefined;
  return Array.isArray(step.reviewers) &&
    step.reviewers.length === plannedRoundReviewers.length &&
    plannedRoundReviewers.every((id, index) => id === step.reviewers[index]) &&
    plannedRoundReviewers.includes(step.reviewerId) &&
    !Object.hasOwn(completedRoundReviewers, step.reviewerId) &&
    (step.attempt === undefined || (Number.isSafeInteger(step.attempt) && step.attempt >= 1));
}

export function validateReviewRecovery(config) {
  const limit=config.reviewRoundLimit??3;
  if(!Number.isInteger(limit)||limit<1||limit>10)throw new Error('reviewRoundLimit must be an integer from 1 through 10');
  if(limit>3&&(typeof config.extendedReviewAuthorization!=='string'||!config.extendedReviewAuthorization.trim()))throw new Error('Rounds beyond 3 require explicit user authorization in extendedReviewAuthorization');
  if(limit<=3&&config.extendedReviewAuthorization!==undefined)throw new Error('extendedReviewAuthorization is only valid when reviewRoundLimit exceeds 3');
  if(!Number.isInteger(config.completedReviewRound)||config.completedReviewRound<0||config.completedReviewRound>limit)throw new Error(`Supply completedReviewRound from 0 through ${limit}, including on recovery`);
  if(config.completedReviewRound>0&&!/^[a-f0-9]{40}$/.test(config.reviewedHead??''))throw new Error('Supply reviewedHead from the journal when recovering a review round');
  if(config.completedRoundReviews!=null&&(!Number.isInteger(config.completedRoundReviews)||config.completedRoundReviews<1||config.completedReviewRound<1))throw new Error('Supply completedRoundReviews from the journal as a positive integer, and only with a nonzero completedReviewRound');
  validateCompletedRoundReviewers(config);
  if (config.finalCorrections !== undefined) {
    if (typeof config.finalCorrections !== "boolean" || (config.finalCorrections && config.completedReviewRound < 3)) throw new Error("Supply the journal's boolean finalCorrections; true is valid at round 3 or later");
    return config.finalCorrections;
  }
  if (config.completedReviewRound !== limit) return false;
  if (config.completedReviewRound >= 3 && pendingRecoveryReviewer(config)) return true;
  throw new Error(`Supply the journal's boolean finalCorrections at the configured limit ${limit}. Only a valid pending serial reviewer in round 3 or later may omit it. Unchanged HEAD does not establish correction state`);
}

const planFields = ["pr", "ticket", "first", "completedReviewRound", "reviewedHead", "completedRoundReviews", "completedRoundReviewers", "plannedRoundReviewers", "finalCorrections", "reviewRoundLimit", "extendedReviewAuthorization", "slotWaitSeconds", "reportPosting"];
const stepFields = new Set(["role", "model", "executable", "args", "prompt", "next", "round", "reviewers", "reviewerId", "attempt", "nativeResult", "effort", "permissions", "execution", "lens"]);
const isCodexStep = (step) => step.nativeResult === "codex-jsonl" || step.args?.[0] === "exec";
const isAgyStep = (step) => step.nativeResult === "agy-stream-json";
const isPrivateReviewStep = (step) => isCodexStep(step) || isAgyStep(step);

export const authorExperienceLenses = ["author-experience", "author-experience (short)"];
export const authorEditorGrant = Object.freeze({ id: "author", kind: "editor", maxRequests: 20, timeoutSeconds: 600 });
export function applyLensEditorGrant(config) {
  for (const [name, step] of Object.entries(config.steps ?? {})) {
    if (!step || typeof step !== "object" || step.lens === undefined) continue;
    if (step.role !== "review") throw new Error(`Step ${name} lens is only supported on review steps`);
    if (typeof step.lens !== "string" || !step.lens.trim()) throw new Error(`Step ${name} lens must be the non-empty lens its prompt was built with`);
    if (typeof step.prompt === "string" && fs.existsSync(step.prompt)) {
      const heading = /### Adversarial review — (.+?) \(<MODEL>\)/.exec(fs.readFileSync(step.prompt, "utf8"))?.[1];
      if (heading !== undefined && heading !== step.lens) throw new Error(`Step ${name} lens ${step.lens} disagrees with its prompt heading ${heading}`);
    }
    const lenses = step.lens.split(",").map((lens) => lens.trim());
    if (!lenses.some((lens) => authorExperienceLenses.includes(lens))) continue;
    if (step.execution !== undefined && !Array.isArray(step.execution)) continue;
    if ((step.execution ?? []).some((op) => op?.kind === "editor")) continue;
    step.execution = [...(step.execution ?? []), { ...authorEditorGrant }];
  }
}

export async function driverPreflight({ cwd, env }) {
  const driver = path.join(cwd, ".agents", "skills", "drive-web-editor", "driver.mjs");
  return await new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, [driver, "preflight"], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", (error) => resolve({ passed: false, failing: [`driver preflight did not start: ${error.message}`] }));
    child.on("close", (code) => {
      const failing = output.split(/\r?\n/).filter((line) => /^FAIL\b/.test(line.trim())).map((line) => line.trim());
      resolve({ passed: code === 0 && !failing.length, failing: failing.length ? failing : code === 0 ? [] : [`driver preflight exited ${code}`] });
    });
  });
}

export function validatePlanShape(config) {
  if (!Number.isSafeInteger(config.pr) || config.pr < 1) throw new Error("Supply the top-level pr as a positive integer PR number");
  if (!config.steps || typeof config.steps !== "object" || Array.isArray(config.steps) || !Object.keys(config.steps).length) throw new Error("Supply steps as an object of named steps");
  if (typeof config.first !== "string" || !config.first) throw new Error("Supply the top-level first as the name of a step");
  if (!Object.hasOwn(config.steps, config.first)) throw new Error(`Unknown step: ${config.first}`);
  for (const [name, step] of Object.entries(config.steps)) {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error(`Step ${name} must be an object`);
    validateExecutionShape(step);
    const misplaced = planFields.filter((field) => Object.hasOwn(step ?? {}, field));
    if (misplaced.length) throw new Error(`Move ${misplaced.join(", ")} from step ${name} to the top level of the plan; only round and reviewers, not completedReviewRound, belong on a review step`);
    const unknown = Object.keys(step).filter((field) => !stepFields.has(field));
    if (unknown.length) throw new Error(`Unknown step field${unknown.length === 1 ? "" : "s"} ${unknown.join(", ")} on step ${name}; use nativeResult: "codex-jsonl" for native Codex handling. The supervised route's transport is not a handoff step field`);
    if (step.role === "review" && isPrivateReviewStep(step) && !(isAgyStep(step) && typeof config.reviewer === "string") && (typeof step.permissions?.cwd !== "string" || !path.isAbsolute(step.permissions.cwd))) throw new Error(`${isAgyStep(step) ? "Gemini" : "Codex"} review step ${name} needs an absolute permissions.cwd reviewer directory for its pre-launch snapshot`);
    if (isAgyStep(step) && step.role !== "review") throw new Error(`Step ${name} is a Gemini step with role ${step.role}; the launcher runs a Gemini model only as a reviewer`);
    if (step?.reviewers !== undefined && !Array.isArray(step.reviewers) && (!Number.isInteger(step.reviewers) || step.reviewers < 1 || step.reviewers > 3)) throw new Error(`Step ${name} reviewers must be its round's planned reviewer count, an integer from 1 through 3, or its planned reviewer ids`);
    validateReviewerIdentity(name, step);
  }
  if (config.reportPosting !== undefined) {
    if (config.reportPosting !== "coordinator") throw new Error('reportPosting must be "coordinator" when set; omit it when the reviewer posts its own report');
    const steps = Object.values(config.steps);
    if (steps.some(isAgyStep)) throw new Error(`A Gemini reviewer posts its own report; a coordinator-posted report has no Gemini route yet (${geminiLinuxFollowUp})`);
    if (config.maxSteps !== 1 || steps.length !== 1 || steps[0]?.role !== "review" || steps[0].nativeResult !== "codex-jsonl" || JSON.stringify(steps[0].next) !== "[null]") throw new Error('A coordinator-posted report needs a plan of one native Codex review: maxSteps 1, a single review step with nativeResult "codex-jsonl" and next [null]');
  }
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const normalizeBody = (text) => text.replace(/\r\n/g, "\n").trimEnd();

export function coordinatorReport(file, head, reportToken) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (error) { throw new Error(`Reviewer report missing at ${file}: ${error.message}`); }
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length || !text.includes(head) || lines.at(-1) !== reportToken) throw new Error(`Reviewer report at ${file} must name reviewed head ${head} and end with its report token`);
  return { report: file, reportSha256: sha256(text) };
}

const attributionFooter = /\n+---\n_Generated by [^\n]*_$/;
export const endsWithToken = (body, token) => typeof body === "string" && normalizeBody(normalizeBody(body).replace(attributionFooter, "")).split("\n").map((line) => line.trim()).filter(Boolean).at(-1) === token;

export function completeReviewAccounting(before, step, head) {
  const newRound = step.round > before.completedRound;
  let { completedRoundReviews, completedRoundReviewers, plannedRoundReviewers } = before;
  if (step.reviewerId !== undefined && (newRound || completedRoundReviewers)) {
    completedRoundReviewers = { ...(newRound ? {} : completedRoundReviewers), [step.reviewerId]: step.attempt ?? 1 };
    plannedRoundReviewers = step.reviewers;
    completedRoundReviews = Object.keys(completedRoundReviewers).length;
  } else {
    completedRoundReviewers = null;
    plannedRoundReviewers = null;
    completedRoundReviews = newRound ? 1 : completedRoundReviews === null ? null : completedRoundReviews + 1;
  }
  const finalCorrections = newRound || head !== before.reviewedHead ? false : before.finalCorrections;
  const pendingReviewers = plannedRoundReviewers ? plannedRoundReviewers.filter((id) => !Object.hasOwn(completedRoundReviewers, id)) : undefined;
  return { completedRound: step.round, reviewedHead: head, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, ...(pendingReviewers ? { pendingReviewers } : {}), finalCorrections };
}

const NEEDS_POSTED_IDS = "Review/adjudication needs posted comment IDs";

function blockedReview(rows, blocked) {
  if (blocked.reason !== NEEDS_POSTED_IDS) throw new Error(`Journal does not end awaiting a coordinator-posted report, and its blocked reason is not "${NEEDS_POSTED_IDS}"`);
  const launching = rows.findLast((row) => row.event === "launching");
  if (!launching || launching.role !== "review" || typeof launching.reportToken !== "string" || !Number.isSafeInteger(launching.index)) throw new Error("Blocked journal records no review launch with a report token");
  const { index } = launching;
  const exited = rows.find((row) => row.event === "exited" && row.index === index);
  if (!exited || exited.code !== 0 || typeof exited.time !== "string") throw new Error(`Launch ${index} has no confirmed clean exit (an exited row with code 0), so its report cannot stand`);
  if (rows.some((row) => row.event === "completed" && row.index === index)) throw new Error(`Launch ${index} already has a completed row`);
  const args = Array.isArray(launching.args) ? launching.args : [];
  const at = args.findIndex((arg) => ["--output-last-message", "-o"].includes(arg));
  const saved = at >= 0 ? args[at + 1] : rows.find((row) => row.event === "reviewer-conversation" && row.index === index)?.report;
  if (typeof saved !== "string") throw new Error(`Launch ${index} recorded no reviewer report file (no --output-last-message argument and no reviewer-conversation report), so no saved report is attributable to it`);
  const report = coordinatorReport(saved, launching.head, launching.reportToken);
  let done;
  try { done = readCompletion(launching); }
  catch (error) { throw new Error(`Launch ${index} completion artifact at ${launching.completion} is unreadable: ${error.message}`); }
  if (done?.head !== launching.head || !Array.isArray(done.commentIds) || done.commentIds.length || typeof done.summary !== "string" || !done.summary.trim() || !(done.next === null || typeof done.next === "string")) throw new Error(`Launch ${index} completion artifact at ${launching.completion} must name head ${launching.head}, no comment IDs, a summary and its transition`);
  const completed = { ...lateCompletion(launching, exited, { ...done, commentIds: [] }), postedBy: "coordinator" };
  return { pending: { index, step: launching.step, head: launching.head, ...report }, completed };
}

function settledReview(rows, journalFile) {
  const launching = rows.findLast((row) => row.event === "launching");
  if (!launching || launching.role !== "review" || typeof launching.reportToken !== "string" || !Number.isSafeInteger(launching.index) || !Number.isFinite(Date.parse(launching.reportNotBefore))) throw new Error("Settled journal records no review launch with a report token and launch time");
  const { index } = launching;
  const evidence = launchEvidence(rows, index);
  if (evidence.exited) throw new Error(`Launch ${index} has an exited row, so record-report has no unjournalled exit to settle; inspect the journal by hand`);
  const absent = rows.find((row) => row.event === "confirmed-absent" && row.index === index);
  if (!absent || !Number.isFinite(Date.parse(absent.time))) throw new Error(`Launch ${index} records no child confirmed absent, so its reviewer may still run`);
  if (evidence.running?.head !== launching.head) throw new Error(`Launch ${index} records no running row for reviewed head ${launching.head}`);
  if (rows.some((row) => row.event === "completed" && row.index === index)) throw new Error(`Launch ${index} already has a completed row`);
  const thread = rows.find((row) => row.event === "coordinator")?.thread;
  if (typeof thread?.repo !== "string" || !Number.isSafeInteger(thread.number) || typeof thread.issueUrl !== "string") throw new Error("Settled journal's coordinator row names no review thread on which its reviewer posted");
  const plan = planNaming(journalFile);
  const step = plan && Object.hasOwn(plan.steps, launching.step) ? plan.steps[launching.step] : null;
  if (!step || !Array.isArray(step.next)) throw new Error(`Launch ${index}: no launcher plan in its job directory names this journal and step ${launching.step}`);
  if (isAgyStep(step)) {
    const output = evidence.running?.output ?? launching.output;
    if (typeof output !== "string") throw new Error(`Launch ${index} records no reviewer output, so its Gemini review is not counted`);
    try { verifyNativeReviewResult(output, step.nativeResult, { model: launching.model, effort: launching.reviewerEffort ?? step.effort, appDataDir: launching.agyAppDataDir }); }
    catch (error) { throw new Error(`Launch ${index}'s Gemini review is not counted: ${error.message}`); }
  }
  if (typeof launching.completion !== "string") throw new Error(`Launch ${index} records no completion artifact path`);
  let wroteArtifact = false;
  let done = null;
  try {
    if (launching.workspaceCompletion !== undefined || fs.existsSync(launching.completion)) {
      done = readCompletion(launching);
      wroteArtifact = true;
    }
  } catch (error) {
    if (launching.workspaceCompletion === undefined || error.code !== "ENOENT") throw new Error(`Launch ${index} completion artifact at ${launching.completion} is unreadable: ${error.message}`);
  }
  return { index, step: launching.step, head: launching.head, launching, thread, reportToken: launching.reportToken, notBefore: launching.reportNotBefore, absentAt: absent.time, next: step.next, wroteArtifact, done };
}

function reviewerPostedCompletion(review, posted, body, commentId) {
  if (!body.includes(review.head) || !endsWithToken(body, review.reportToken)) throw new Error(`Comment ${commentId} must be the reviewer's report: it must name reviewed head ${review.head} and end with the launch's report token`);
  const created = Date.parse(posted.created_at);
  if (!Number.isFinite(created)) throw new Error(`The read-back of comment ${commentId} has no created_at; supply the comment as GitHub's REST API returns it`);
  if (created < Math.floor(Date.parse(review.notBefore) / 1000) * 1000 || created > Date.parse(review.absentAt)) throw new Error(`Comment ${commentId} was created at ${posted.created_at}, outside launch ${review.index}'s run from ${review.notBefore} until ${review.failedExit ? "its reviewer exited" : "its child was confirmed absent"} at ${review.absentAt}`);
  let next, summary;
  if (review.wroteArtifact) {
    const done = review.done;
    if (done?.head !== review.head || typeof done.summary !== "string" || !done.summary.trim() || !Array.isArray(done.commentIds) || !(review.failedExit ? done.commentIds.includes(commentId) : done.commentIds.every((id) => id === commentId)) || !review.next.includes(done.next)) throw new Error(`Launch ${review.index} completion artifact at ${review.launching.completion} must name head ${review.head}, a summary, a declared transition and ${review.failedExit ? `comment ${commentId} among its comments` : `no comment but ${commentId}`}`);
    ({ next, summary } = done);
  } else {
    if (review.next.length !== 1) throw new Error(`Launch ${review.index} wrote no completion artifact and its step declares ${review.next.length} transitions, so the transition its report takes is unknown`);
    next = review.next[0];
    summary = `Reviewer-posted report ${commentId}; the launcher died before journalling the reviewer's exit and settle-launch settled the launch`;
  }
  if (review.failedExit) return { ...lateCompletion(review.launching, review.exited, { head: review.head, next, commentIds: [], summary }), postedBy: "reviewer", ...review.failedExit };
  return { ...lateCompletion(review.launching, { time: new Date(created).toISOString() }, { head: review.head, next, commentIds: [], summary }), postedBy: "reviewer" };
}

function failedExitReview(rows, blocked, journalFile) {
  const notAwaiting = (why) => new Error(`Journal does not end awaiting a coordinator-posted report: ${why}`);
  const launching = rows.findLast((row) => row.event === "launching");
  if (!launching || launching.role !== "review" || typeof launching.reportToken !== "string" || !Number.isSafeInteger(launching.index) || !Number.isFinite(Date.parse(launching.reportNotBefore))) throw notAwaiting("it records no review launch with a report token and launch time");
  const { index } = launching;
  const exited = rows.find((row) => row.event === "exited" && row.index === index);
  if (!exited || exited.code === 0 || !Number.isFinite(Date.parse(exited.time))) throw notAwaiting(`launch ${index} records no nonzero exit, and its blocked reason is not "${NEEDS_POSTED_IDS}"`);
  if (exited.stopped) throw new Error(`Launch ${index}'s reviewer was stopped by its launcher (${blocked.reason ?? "no reason recorded"}), so its report is not counted`);
  const exitBlock = /^Role (.+?) failed(?:; route unavailable: .*?)?; inspect [^;]+?(; its report is not counted: .*)?$/s.exec(blocked.reason ?? "");
  if (!exitBlock || exitBlock[1] !== launching.step) throw notAwaiting(`launch ${index} exited with code ${exited.code}, but its launcher blocked it for another reason (${blocked.reason ?? "no reason recorded"}), which a report cannot answer`);
  const evidence = launchEvidence(rows, index);
  if (evidence.service && !evidence.drained) throw new Error(`Launch ${index} started a delegated execution service whose drain is not confirmed, so its commands may still run; resolve that with confirm-drained, not record-report`);
  if (launching.reportPosting === "coordinator") throw new Error(`Launch ${index}'s reviewer had no GitHub access and exited with code ${exited.code}, so it posted no report of its own`);
  if (rows.some((row) => row.event === "completed" && row.index === index)) throw new Error(`Launch ${index} already has a completed row`);
  const state = rows.find((row) => row.event === "review-state-checked" && row.index === index);
  if (!state && exitBlock[2]) throw new Error(`Launch ${index}'s launcher checked its report after the exit but journalled no check of the reviewed head, worktree and install, so the review is not counted`);
  if (state && (state.error || state.headUnchanged !== true || state.changedPaths !== 0 || !Array.isArray(state.installChanges) || state.installChanges.length)) throw new Error(`Launch ${index}'s reviewer left the reviewed head, worktree or install changed or unchecked (${JSON.stringify({ headUnchanged: state.headUnchanged, changedPaths: state.changedPaths, installChanges: state.installChanges, error: state.error })})`);
  const thread = rows.find((row) => row.event === "coordinator")?.thread;
  if (typeof thread?.repo !== "string" || !Number.isSafeInteger(thread.number) || typeof thread.issueUrl !== "string") throw new Error("Journal's coordinator row names no review thread on which its reviewer posted");
  const plan = planNaming(journalFile);
  const step = plan && Object.hasOwn(plan.steps, launching.step) ? plan.steps[launching.step] : null;
  if (!step || !Array.isArray(step.next)) throw new Error(`Launch ${index}: no launcher plan in its job directory names this journal and step ${launching.step}`);
  if (isAgyStep(step)) throw new Error(`Launch ${index}'s Gemini reviewer exited with code ${exited.code}, and a Gemini review counts only with a verified stream ending in SUCCESS, so its report is not counted`);
  let done;
  try { done = readCompletion(launching); }
  catch (error) { throw new Error(`Launch ${index} completion artifact at ${launching.completion} is unreadable: ${error.message}`); }
  if (!Array.isArray(done?.commentIds) || !done.commentIds.length) throw new Error(`Launch ${index} completion artifact at ${launching.completion} names no posted comment, so its reviewer did not report posting before it exited`);
  const output = rows.find((row) => row.event === "running" && row.index === index)?.output ?? launching.output;
  const failedExit = { exitCode: exited.code, ...(exited.signal ? { exitSignal: exited.signal } : {}), providerError: providerError(output, launching.diagnostics) };
  return { index, step: launching.step, head: launching.head, launching, thread, reportToken: launching.reportToken, notBefore: launching.reportNotBefore, absentAt: exited.time, next: step.next, wroteArtifact: true, done, exited, failedExit };
}

function lateCompletion(launching, exited, done) {
  const before = { completedRound: launching.completedRound, reviewedHead: launching.reviewedHead ?? null, completedRoundReviews: launching.completedRoundReviews ?? null, completedRoundReviewers: launching.completedRoundReviewers ?? null, plannedRoundReviewers: launching.plannedRoundReviewers ?? null, finalCorrections: launching.finalCorrections ?? false };
  const step = { round: launching.round, reviewerId: launching.reviewerId, attempt: launching.attempt, reviewers: launching.plannedReviewers };
  return { time: exited.time, event: "completed", index: launching.index, step: launching.step, head: done.head, next: done.next, commentIds: done.commentIds, summary: done.summary, ...(step.reviewerId !== undefined ? { reviewerId: step.reviewerId, attempt: step.attempt ?? 1 } : {}), ...completeReviewAccounting(before, step, launching.head) };
}

export function processCensus() {
  if (process.platform === "linux") {
    return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((name) => {
      try {
        const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
        const [, ppid, group, sessionId] = stat.slice(stat.lastIndexOf(")") + 2).split(" ").map(Number);
        return [{ pid: Number(name), ppid, group, sessionId, start: null, commandLine: fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" ").trim() }];
      } catch (error) { if (["ENOENT", "ESRCH"].includes(error.code)) return []; throw error; }
    });
  }
  if (process.platform === "win32") {
    const script = 'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2} {3}" -f $_.ProcessId, $_.ParentProcessId, $(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { "-" }), ($_.CommandLine -replace "`r|`n", " ") }';
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return out.split(/\r?\n/).filter(Boolean).map((line) => {
      const match = /^(\d+) (\d+) (\d+|-) ?(.*)$/.exec(line);
      if (!match) throw new Error(`Unreadable process census line: ${line.slice(0, 200)}`);
      return { pid: Number(match[1]), ppid: Number(match[2]), start: match[3] === "-" ? null : match[3], commandLine: match[4] };
    });
  }
  throw new Error("confirm-drained needs a Windows or Linux process census");
}

export async function portAnswers(host, port, { timeoutMs = 10000 } = {}) {
  const addresses = host === "localhost" ? ["127.0.0.1", "::1"] : [host];
  for (const address of addresses) {
    const answered = await new Promise((resolve, reject) => {
      const socket = net.connect({ host: address, port, autoSelectFamily: false });
      const done = (settle) => { socket.destroy(); settle(); };
      socket.setTimeout(timeoutMs, () => done(() => reject(new Error(`no answer from ${address} within ${timeoutMs} ms`))));
      socket.once("connect", () => done(() => resolve(true)));
      socket.once("error", (error) => done(() => (error.code === "ECONNREFUSED" || (address === "::1" && ["EADDRNOTAVAIL", "ENETUNREACH", "EAFNOSUPPORT"].includes(error.code)) ? resolve(false) : reject(error))));
    });
    if (answered) return true;
  }
  return false;
}

function filesUnder(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(file));
    else if (entry.isFile()) found.push(file);
  }
  return found;
}

function planNaming(journalFile) {
  const same = (a, b) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
  const naming = (file, size) => {
    if (size === 0 || size > 4 * 2 ** 20) return null;
    try {
      const plan = read(file);
      return typeof plan?.journal === "string" && plan.steps && typeof plan.steps === "object" && same(plan.journal, journalFile) ? plan : null;
    } catch { return null; }
  };
  const beside = path.dirname(journalFile);
  for (const name of fs.readdirSync(beside).sort()) {
    const file = path.join(beside, name);
    let stat;
    try { stat = fs.lstatSync(file); } catch { continue; }
    const plan = stat.isFile() ? naming(file, stat.size) : null;
    if (plan) return plan;
  }
  let jobDir = beside;
  while (!/^pr-\d+$/.test(path.basename(jobDir)) && path.dirname(jobDir) !== jobDir) jobDir = path.dirname(jobDir);
  if (!/^pr-\d+$/.test(path.basename(jobDir))) return null;
  for (const { file, size } of reviewJobFiles(jobDir)) {
    if (path.dirname(file) === beside) continue;
    const plan = naming(file, size);
    if (plan) return plan;
  }
  return null;
}

const windowsTicks = (ms) => BigInt(Math.floor(ms)) * 10000n + 621355968000000000n;

const COMPLETION_PENDING = "Drain confirmed; the review completion was not recorded: ";

export async function confirmExecutionDrained(journalFile, options = {}) {
  if (!path.isAbsolute(journalFile)) throw new Error("Supply the absolute path of the launch journal");
  const { identifyProcess = processIdentity } = options;
  const marker = `${journalFile}.confirm-drained`;
  const self = identifyProcess(process.pid);
  const claim = () => {
    const fd = fs.openSync(marker, "wx");
    try { fs.writeSync(fd, JSON.stringify({ processIdentity: self, startedAt: new Date().toISOString() })); }
    finally { fs.closeSync(fd); }
  };
  try { claim(); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    let owner = null;
    try { owner = read(marker).processIdentity; } catch {}
    if (!validIdentity(owner)) throw new Error(`Drain not confirmed for ${journalFile}: its marker ${marker} is unreadable; remove it once no confirm-drained runs on this journal`);
    if (sameIdentity(owner, identifyProcess(owner.pid))) throw new Error(`Drain not confirmed for ${journalFile}: another confirm-drained (PID ${owner.pid}) is running on it`);
    fs.unlinkSync(marker);
    claim();
  }
  try { return await confirmDrainedOnce(journalFile, options); }
  finally { fs.rmSync(marker, { force: true }); }
}

async function confirmDrainedOnce(journalFile, { identifyProcess = processIdentity, census = processCensus, probePort = portAnswers, readComment, cwd = process.cwd(), host = os.hostname(), env = process.env } = {}) {
  const rows = readJournalRows(journalFile);
  const refuse = (why) => new Error(`Drain not confirmed for ${journalFile}: ${why}`);
  const coordinator = rows.find((row) => row.event === "coordinator");
  if (!validIdentity(coordinator?.processIdentity)) throw refuse("its coordinator row records no OS start identity");
  if (sameIdentity(coordinator.processIdentity, identifyProcess(coordinator.processIdentity.pid))) throw refuse(`its launcher (PID ${coordinator.processIdentity.pid}) is still running; await its exit`);
  const serviceRow = rows.findLast((row) => row.event === "execution-service");
  if (!serviceRow) throw refuse("it records no delegated execution service");
  const index = serviceRow.index;
  const evidence = launchEvidence(rows, index);
  const { exited, ended } = evidence;
  if (!ended) throw refuse(`launch ${index}'s exit was never journalled, so its reviewer may still run`);
  const now = new Date().toISOString();
  const blockedReason = rows.find((row, i) => i > rows.indexOf(exited) && row.event === "blocked")?.reason;
  const complete = async () => !exited ? [{ event: "blocked", reason: `launch ${index} was refused before its reviewer started (${ended.reason ?? "no reason recorded"}); its execution service has drained` }] : settledCompletion(rows, exited, journalFile, { readComment, cwd, blockedReason }).then((completed) => [{ ...completed, recordedAt: new Date().toISOString(), drainConfirmed: true }, { event: "finished" }], (error) => [{ event: "blocked", reason: COMPLETION_PENDING + error.message, ...(error.usageLimit ? { usageLimit: error.usageLimit } : {}) }]);
  const outcome = (ending) => ({ ended: ending.at(-1).event, ...(ending[0].event === "blocked" ? { reason: ending[0].reason } : {}) });
  if (evidence.drainConfirmation) {
    const unfinished = rows.at(-1) === evidence.drainConfirmation || (rows.at(-1)?.event === "blocked" && rows.at(-1).reason?.startsWith(COMPLETION_PENDING));
    if (!unfinished) throw refuse(`launch ${index}'s drain was already confirmed at ${evidence.drainConfirmation.time}`);
    const ending = await complete();
    appendRows(journalFile, ending, now);
    return { journal: journalFile, index, confirmed: evidence.drainConfirmation, ...outcome(ending) };
  }
  if (ended.executionDrained !== false) throw refuse(`launch ${index}'s ${exited ? "exit" : "not-started"} row records executionDrained ${ended.executionDrained ?? "missing"}, not a failed drain`);
  const exitAt = rows.indexOf(ended);
  const blockedAt = rows.findIndex((row, i) => i > exitAt && row.event === "blocked");
  if (blockedAt >= 0 && blockedAt !== rows.length - 1) throw refuse("rows follow the blocked row after that exit; inspect it by hand");
  if (rows.slice(exitAt + 1, blockedAt < 0 ? rows.length : blockedAt).some((row) => !["probe-checkouts-removed", "probe-cleanup-skipped", "probe-cleanup-failed", "review-state-checked"].includes(row.event))) throw refuse("rows other than probe cleanup and the review state check follow that exit; inspect it by hand");
  const directory = serviceRow.directory;
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw refuse("its execution-service row names no absolute directory");
  let files;
  try { files = filesUnder(directory); }
  catch (error) { throw refuse(`its execution directory ${directory} cannot be read (${error.message}), so the shutdown evidence is gone`); }
  const takeCensus = () => {
    let taken;
    try { taken = census(); }
    catch (error) { throw refuse(`the process census failed (${error.message})`); }
    if (!Array.isArray(taken) || !taken.length) throw refuse("the process census found no process at all, so it cannot be trusted");
    return taken;
  };
  const firstCensus = takeCensus();
  const byPid = new Map(firstCensus.map((p) => [p.pid, p]));
  const probe = (pid) => {
    try { return identifyProcess(pid); }
    catch (error) {
      const row = byPid.get(pid);
      if (row && /^\d+$/.test(row.start ?? "")) return { pid, start: row.start, fromCensus: true };
      throw refuse(`PID ${pid} cannot be probed (${error.message})`);
    }
  };
  const stillRunning = (recorded, live) => {
    if (!live) return false;
    if (!live.fromCensus) return sameIdentity(recorded, live);
    if (!/^\d+$/.test(recorded.start)) return true;
    const gap = BigInt(live.start) - BigInt(recorded.start);
    return gap <= 10000n && gap >= -10000n;
  };
  const readRecord = (file) => {
    try { return read(file); } catch (error) { throw refuse(`${file} is unreadable (${error.message})`); }
  };
  const namedAt = new Map();
  const noteNamed = (pid, file) => { namedAt.set(pid, Math.max(namedAt.get(pid) ?? 0, fs.statSync(file).mtimeMs)); };
  const pids = [];
  const checkPid = (pid, file) => {
    noteNamed(pid, file);
    if (pids.some((entry) => entry.pid === pid)) return;
    const live = probe(pid);
    if (!live) { pids.push({ pid, file, state: "absent" }); return; }
    if (!/^\d+$/.test(live.start) || BigInt(live.start) <= windowsTicks(fs.statSync(file).mtimeMs)) throw refuse(`PID ${pid}, named in ${file}, is in use by a process that may predate that record; await its exit or inspect it by hand`);
    pids.push({ pid, file, state: "reused", start: live.start, ...(live.fromCensus ? { dated: "census" } : {}) });
  };
  const identities = [];
  for (const file of files.filter((file) => file.endsWith(".started.json"))) {
    const started = readRecord(file);
    for (const recorded of [started?.identity, started?.coordinator].filter(validIdentity)) {
      noteNamed(recorded.pid, file);
      const live = probe(recorded.pid);
      if (stillRunning(recorded, live)) throw refuse(`PID ${recorded.pid}, recorded in ${file}, is still running`);
      identities.push({ pid: recorded.pid, start: recorded.start, file, state: live ? "reused" : "absent", ...(live?.fromCensus ? { dated: "census" } : {}) });
    }
  }
  const downLogs = files.filter((file) => path.basename(file) === "down.log");
  for (const file of downLogs) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(/(?:The process with PID|could not stop pid) (\d+)/gi)) checkPid(Number(match[1]), file);
  }
  const ports = [];
  const servers = [];
  for (const sessionFile of files.filter((file) => path.basename(file) === "session.json")) {
    const session = readRecord(sessionFile);
    if (typeof session?.root !== "string" || typeof session.session !== "string") throw refuse(`${sessionFile} names no driver root and session`);
    const upLog = path.join(path.dirname(sessionFile), "up.log");
    if (fs.existsSync(upLog)) {
      for (const match of fs.readFileSync(upLog, "utf8").matchAll(/launching dev servers \([^)]*\) pid (\d+) \S+ (\S+)/g)) {
        checkPid(Number(match[1]), upLog);
        ports.push({ url: match[2], file: upLog });
      }
    }
    const stateFile = path.join(sessionDir({ root: session.root, session: session.session, env }), "state.json");
    if (!fs.existsSync(stateFile)) { servers.push({ session: session.session, state: stateFile, record: "absent" }); continue; }
    const state = readRecord(stateFile);
    if (!Number.isSafeInteger(state?.pid) || !Number.isFinite(state.startedAt)) throw refuse(`${stateFile} records no launcher PID and launch time`);
    noteNamed(state.pid, stateFile);
    const live = probe(state.pid);
    if (live && (!/^\d+$/.test(live.start) || BigInt(live.start) <= windowsTicks(state.startedAt + 2000))) throw refuse(`PID ${state.pid}, the server launcher ${stateFile} records, may still run`);
    if (!pids.some((entry) => entry.pid === state.pid)) pids.push({ pid: state.pid, file: stateFile, state: live ? "reused" : "absent", ...(live ? { start: live.start } : {}) });
    if (typeof state.url === "string") ports.push({ url: state.url, file: stateFile });
    for (const port of Object.values(state.ports ?? {})) if (Number.isSafeInteger(port)) ports.push({ url: `http://localhost:${port}`, file: stateFile });
    servers.push({ session: session.session, state: stateFile, record: "kept", pid: state.pid });
  }
  if (!identities.length && !pids.length) throw refuse(`${directory} holds no started command identity and no recorded PID to check`);
  const checkedPorts = [];
  for (const { url, file } of ports) {
    let address;
    try { address = new URL(url); } catch { throw refuse(`${file} records an unreadable server address ${url}`); }
    const port = Number(address.port || 80);
    if (checkedPorts.some((entry) => entry.port === port)) continue;
    let answers;
    try { answers = await probePort(address.hostname, port); }
    catch (error) { throw refuse(`port ${port}, recorded in ${file}, cannot be probed (${error.message})`); }
    if (answers) throw refuse(`port ${port}, recorded in ${file}, still accepts connections, so a server of the service may still run`);
    checkedPorts.push({ port, file, state: "closed" });
  }
  const processes = takeCensus();
  const current = new Map(processes.map((p) => [p.pid, p]));
  const plain = (text) => { const slashed = String(text ?? "").split(path.win32.sep).join("/"); return process.platform === "win32" ? slashed.toLowerCase() : slashed; };
  const named = processes.filter((p) => p.pid !== process.pid && plain(p.commandLine).includes(plain(directory)));
  if (named.length) throw refuse(`PID${named.length > 1 ? "s" : ""} ${named.map((p) => p.pid).join(", ")} name the execution directory ${directory} and still run`);
  const recorded = new Set([...identities, ...pids].map((entry) => entry.pid));
  const newer = (id) => { const holder = current.get(id); return Boolean(holder) && holder.start !== null && BigInt(holder.start) > windowsTicks(namedAt.get(id) ?? Date.now()); };
  const unproven = [...recorded].filter((id) => current.has(id) && !newer(id));
  if (unproven.length) throw refuse(`recorded PID${unproven.length > 1 ? "s" : ""} ${unproven.join(", ")} ${unproven.length > 1 ? "are" : "is"} held by a process the last census cannot show is newer than the records naming ${unproven.length > 1 ? "them" : "it"}`);
  const seenByPid = new Map();
  for (const p of new Map([...firstCensus, ...processes].map((p) => [`${p.pid}:${p.start}`, p])).values()) seenByPid.set(p.pid, [...(seenByPid.get(p.pid) ?? []), p]);
  const notAfter = (a, b) => a.start === null || b.start === null || BigInt(a.start) <= BigInt(b.start);
  const newerThanRecords = (p) => p.start !== null && BigInt(p.start) > windowsTicks(namedAt.get(p.pid) ?? Date.now());
  const parentOf = (p) => {
    let parent = null;
    for (const other of seenByPid.get(p.ppid) ?? []) {
      if (other === p || !notAfter(other, p)) continue;
      if (!parent || (parent.start !== null && other.start !== null && BigInt(other.start) > BigInt(parent.start))) parent = other;
    }
    return parent;
  };
  const roots = new Map();
  const serviceRoot = (p, visiting = new Set()) => {
    const key = `${p.pid}:${p.start}`;
    if (roots.has(key)) return roots.get(key);
    if (visiting.has(key)) return null;
    visiting.add(key);
    let root = recorded.has(p.pid) && !newerThanRecords(p) ? p.pid : [p.group, p.sessionId].find((id) => id !== p.pid && recorded.has(id)) ?? null;
    if (root === null) {
      const parent = parentOf(p);
      if (parent) root = serviceRoot(parent, visiting);
      else if (recorded.has(p.ppid)) root = p.ppid;
    }
    roots.set(key, root);
    return root;
  };
  const orphans = processes.filter((p) => p.pid !== process.pid && serviceRoot(p) !== null);
  if (orphans.length) throw refuse(`${orphans.map((p) => `PID ${p.pid} (descended from recorded PID ${serviceRoot(p)})`).join(", ")} still ${orphans.length > 1 ? "run" : "runs"}; only a recorded PID now held by a process newer than the records, and older than its child, shows that child is not the service's`);
  let confirmer = null;
  try { confirmer = os.userInfo().username; } catch {}
  const drained = { event: "execution-drained", index, step: ended.step, directory, confirmedBy: { pid: process.pid, processIdentity: identifyProcess(process.pid), host, user: confirmer }, census: { processes: processes.length, namingDirectory: 0, childrenOfRecorded: 0, identities, downLogs, pids, servers, ports: checkedPorts } };
  const ending = await complete();
  appendRows(journalFile, [drained, ...ending], now);
  return { journal: journalFile, index, confirmed: drained, ...outcome(ending) };
}

const EDITOR_SHUTDOWN = /Editor shutdown unverified; preserve [^;]+ and inspect [^;]+/g;
export function onlyDrainFailures(reason) {
  if (typeof reason !== "string" || !reason.match(EDITOR_SHUTDOWN)) return false;
  return reason.replace(EDITOR_SHUTDOWN, "").split(";").every((part) => part.trim() === "");
}

async function settledCompletion(rows, exited, journalFile, { readComment, cwd, blockedReason }) {
  const launching = rows.find((row) => row.event === "launching" && row.index === exited.index);
  if (launching?.role !== "review") throw new Error(`launch ${exited.index} is not a review`);
  if (blockedReason === undefined) throw new Error("its launcher ended without journalling why the launch blocked, so the review is not counted; relaunch that reviewer with a higher attempt");
  if (!onlyDrainFailures(blockedReason)) throw new Error(`its launcher was blocked by more than the drain, which confirming the drain does not answer: ${blockedReason ?? "no reason recorded"}`);
  if (exited.code !== 0 || exited.signal) {
    const output = rows.find((row) => row.event === "running" && row.index === exited.index)?.output ?? launching.output;
    const failure = typeof output === "string" ? exitFailure(launching.step, output, launching.diagnostics ?? output) : null;
    throw Object.assign(new Error(`its reviewer exited with code ${exited.code}${exited.signal ? ` (signal ${exited.signal})` : ""}${failure ? `; ${failure.message}` : ""}`), failure?.usageLimit ? { usageLimit: failure.usageLimit } : {});
  }
  if (rows.some((row) => row.event === "completed" && row.index === exited.index)) throw new Error(`launch ${exited.index} already has a completed row`);
  const state = rows.find((row) => row.event === "review-state-checked" && row.index === exited.index);
  if (!state) throw new Error("its launcher recorded no check of the reviewed head, worktree and install at the reviewer's exit (it predates that record), so the review is not counted; relaunch that reviewer with a higher attempt");
  if (state.error || state.headUnchanged !== true || state.changedPaths !== 0 || !Array.isArray(state.installChanges) || state.installChanges.length) throw new Error(`its reviewer left the reviewed head, worktree or install changed or unchecked (${JSON.stringify({ headUnchanged: state.headUnchanged, changedPaths: state.changedPaths, installChanges: state.installChanges, error: state.error })})`);
  const thread = rows.find((row) => row.event === "coordinator")?.thread;
  if (typeof thread?.repo !== "string" || !Number.isSafeInteger(thread.number) || typeof thread.issueUrl !== "string") throw new Error("its coordinator row names no review thread");
  const plan = planNaming(journalFile);
  const step = plan && Object.hasOwn(plan.steps, launching.step) ? plan.steps[launching.step] : null;
  if (!step) throw new Error(`no launcher plan in its job directory names it and step ${launching.step}`);
  const output = rows.find((row) => row.event === "running" && row.index === exited.index)?.output ?? launching.output;
  if (step.nativeResult) verifyNativeReviewResult(output, step.nativeResult, { model: launching.model, effort: launching.reviewerEffort ?? step.effort, appDataDir: launching.agyAppDataDir });
  let done;
  try { done = readCompletion(launching); }
  catch (error) { throw new Error(`its completion artifact ${launching.completion} is unreadable (${error.message})`); }
  if (done?.head !== launching.head || typeof done.summary !== "string" || !done.summary.trim() || !Array.isArray(done.commentIds) || !done.commentIds.length || !done.commentIds.every(Number.isSafeInteger)) throw new Error(`its completion artifact must name head ${launching.head}, a summary and the posted report IDs`);
  if (!(Array.isArray(step.next) && step.next.includes(done.next))) throw new Error("its completion artifact names an undeclared transition");
  for (const id of done.commentIds) await verifyReviewComment(id, thread, done.head, cwd, readComment ? { readComment } : {});
  return lateCompletion(launching, exited, done);
}

function appendRows(file, rows, time) {
  const fd = fs.openSync(file, "a");
  try {
    fs.writeSync(fd, rows.map((row) => JSON.stringify({ time, ...row }) + "\n").join(""));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function reportPlace(rows, repos) {
  const thread = rows.find((row) => row.event === "coordinator")?.thread;
  if (thread !== undefined) {
    if (typeof thread?.repo !== "string" || !Number.isSafeInteger(thread.number) || typeof thread.issueUrl !== "string") throw new Error("Journal's coordinator row names a malformed review thread; inspect the journal by hand");
    return { repo: thread.repo, thread };
  }
  if (ticketsRepo(repos) !== repos.code) throw new Error(`Journal's coordinator row names no review thread: it was written before the launcher recorded one, when reviews were posted on the pull request, and with the cutover switch on its report cannot be recorded against ${repos.internal}`);
  return { repo: repos.code, thread: null };
}

export function writeReportReadBack(journalFile, commentId, readBackFile, { repos = readRepos(), run = (args) => execFileSync("gh", args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }) } = {}) {
  if (!/^[1-9][0-9]*$/.test(String(commentId)) || !Number.isSafeInteger(Number(commentId))) throw new Error("Supply the posted comment's numeric ID");
  const { repo } = reportPlace(readJournalRows(journalFile), repos);
  const bytes = Buffer.from(run(["api", `repos/${repo}/issues/comments/${commentId}`]));
  let comment;
  try { comment = JSON.parse(bytes.toString("utf8")); }
  catch (error) { throw new Error(`gh returned no comment object for comment ${commentId} in ${repo}: ${error.message}`); }
  if (Number(comment?.id) !== Number(commentId) || typeof comment.body !== "string") throw new Error(`gh returned no comment ${commentId} from ${repo}`);
  fs.writeFileSync(readBackFile, bytes);
  return { readBack: readBackFile, repository: repo, issueUrl: comment.issue_url };
}

function readBackText(file) {
  const bytes = fs.readFileSync(file);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  const text = bytes.toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function recordCoordinatorReport(journalFile, commentId, readBackFile, { repos = readRepos() } = {}) {
  if (!/^[1-9][0-9]*$/.test(String(commentId)) || !Number.isSafeInteger(Number(commentId))) throw new Error("Supply the posted comment's numeric ID");
  const rows = fs.readFileSync(journalFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const anchorAt = rows.findLastIndex((row) => row.event === "report-awaiting-post" || row.event === "blocked");
  const anchor = anchorAt < 0 ? undefined : rows[anchorAt];
  const written = anchorAt < 0 ? [] : rows.slice(anchorAt + 1);
  const expected = anchor?.event === "blocked" ? ["completed", "report-posted"] : ["report-posted"];
  if (!anchor || written.length > expected.length || !written.every((row, i) => row.event === expected[i])) throw new Error("Journal does not end awaiting a coordinator-posted report");
  const settled = anchor.event === "blocked" && anchor.settledBy === "settle-launch";
  const failedExit = anchor.event === "blocked" && !settled && anchor.reason !== NEEDS_POSTED_IDS;
  const reviewerPosted = settled || failedExit;
  let pending, completed;
  if (settled) pending = settledReview(rows.slice(0, anchorAt + 1), journalFile);
  else if (failedExit) pending = failedExitReview(rows.slice(0, anchorAt + 1), anchor, journalFile);
  else if (anchor.event === "blocked") ({ pending, completed } = blockedReview(rows.slice(0, anchorAt + 1), anchor));
  else pending = anchor;
  const report = reviewerPosted ? null : fs.readFileSync(pending.report, "utf8");
  if (!reviewerPosted && sha256(report) !== pending.reportSha256) throw new Error(`Reviewer report at ${pending.report} changed since the launcher recorded it`);
  let posted;
  try { posted = JSON.parse(readBackText(readBackFile)); }
  catch (error) { throw new Error(`The read-back ${readBackFile} must be the posted comment as GitHub's REST API returns it, with its id, issue_url and body (gh api repos/<repository>/issues/comments/<id>): ${error.message}`); }
  if (typeof posted?.body !== "string") throw new Error(`The read-back ${readBackFile} has no comment body; supply the comment as GitHub's REST API returns it, with its id, issue_url and body`);
  const body = normalizeBody(posted.body);
  if (reviewerPosted) completed = reviewerPostedCompletion(pending, posted, body, Number(commentId));
  else {
    const content = normalizeBody(body.replace(attributionFooter, ""));
    const split = content.indexOf("\n\n");
    const prefix = split > 0 ? content.slice(0, split) : "";
    if (!prefix || prefix.includes("\n") || !/behalf/i.test(prefix) || content.slice(split + 2) !== normalizeBody(report)) throw new Error("The posted comment must be one line saying it is posted on the reviewer's behalf and why, a blank line, then the reviewer's report verbatim");
  }
  const record = { event: "report-posted", index: pending.index, step: pending.step, head: pending.head, commentId: Number(commentId), postedBy: reviewerPosted ? "reviewer" : "coordinator", readBackSha256: sha256(body) };
  const recorded = written.findLast((row) => row.event === "report-posted" || row.event === "completed");
  if (recorded && (recorded.commentId !== record.commentId || recorded.readBackSha256 !== record.readBackSha256)) throw new Error(`Journal already records comment ${recorded.commentId} for this report; a different comment or read-back cannot complete it`);
  if (Number(posted.id) !== record.commentId) throw new Error(`The read-back is comment ${posted.id ?? "with no id"}, not comment ${commentId}`);
  const { repo, thread } = reportPlace(rows, repos);
  if (thread) {
    if (!onThread(posted, thread)) throw new Error(`Comment ${commentId} is on ${posted.issue_url ?? "no issue"}, not review thread ${thread.repo}#${thread.number}; post the report there`);
  } else {
    const prefix = `https://api.github.com/repos/${repo}/issues/`;
    if (typeof posted.issue_url !== "string" || !posted.issue_url.toLowerCase().startsWith(prefix.toLowerCase()) || !/^[1-9][0-9]*$/.test(posted.issue_url.slice(prefix.length))) throw new Error(`Comment ${commentId} is on ${posted.issue_url ?? "no issue"}, not a pull request in ${repo}, where this journal's launcher posted reviews; post the report there`);
  }
  const now = new Date().toISOString();
  const missing = [
    ...(completed && !written.some((row) => row.event === "completed") ? [{ ...completed, recordedAt: now, commentId: record.commentId, readBackSha256: record.readBackSha256 }] : []),
    ...(written.some((row) => row.event === "report-posted") ? [] : [record]),
    { event: "finished" },
  ];
  const fd = fs.openSync(journalFile, "a");
  try {
    for (const row of missing) {
      fs.writeSync(fd, JSON.stringify({ time: now, ...row }) + "\n");
      fs.fsyncSync(fd);
    }
  } finally { fs.closeSync(fd); }
}

export function recoverHandoffLock(worktree, { identifyProcess = processIdentity, host = os.hostname() } = {}) {
  const lock = git(fs.realpathSync.native(worktree), ["rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock"]);
  const recovery = lockRecoveryMarker(lock);
  let marker;
  try { marker = fs.openSync(recovery, "wx"); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error(`Recovery marker exists at ${recovery}: another recovery is running or was interrupted; inspect its owner before removing it`);
    throw error;
  }
  try {
    fs.writeSync(marker, JSON.stringify({ pid: process.pid, processIdentity: identifyProcess(process.pid), host, startedAt: new Date().toISOString(), lock }) + "\n");
    fs.fsyncSync(marker);
    return recoverMarkedLock(lock, identifyProcess, host);
  } catch (error) {
    if (error.keepMarker) { fs.closeSync(marker); marker = undefined; error.message += `; the recovery marker ${recovery} is kept until that record is restored by hand`; }
    throw error;
  } finally { if (marker !== undefined) { fs.closeSync(marker); fs.unlinkSync(recovery); } }
}

export const lockRecoveryMarker = (lock) => lock + ".recovery";
const validIdentity = (value) => !!value && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.start === "string" && value.start.length > 0;

function recoverMarkedLock(lock, identifyProcess, host) {
  let text;
  try { text = fs.readFileSync(lock, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return { alreadyAbsent: lock }; throw error; }
  const refuse = (why) => new Error(`Lock kept at ${lock}: ${why}`);
  let record;
  try { record = JSON.parse(text); } catch { throw refuse("its record is empty or unreadable, so its coordinator may still be starting; inspect it by hand"); }
  const owner = record?.processIdentity;
  if (!validIdentity(owner) || owner.pid !== record.pid) throw refuse("it records no OS start identity for its coordinator");
  if (typeof record.host !== "string" || !record.host) throw refuse("it records no source host, so a locally absent PID does not show its coordinator is gone");
  if (record.host !== host) throw refuse(`it was written on host ${record.host}, not ${host}; recover it from that host`);
  if (typeof record.journal !== "string" || !path.isAbsolute(record.journal)) throw refuse("it names no absolute journal path");
  if (sameIdentity(owner, identifyProcess(owner.pid))) throw refuse(`its coordinator (PID ${owner.pid}) is still running; await its exit`);
  let rows = [], journalFound = true;
  try { rows = readJournalRows(record.journal); }
  catch (error) {
    journalFound = false;
    if (error.code !== "ENOENT") throw refuse(`its journal ${record.journal} is unreadable (${error.message}); a child it launched may still run`);
  }
  const coordinatorRow = rows.find((row) => row.event === "coordinator");
  if (journalFound && !sameIdentity(coordinatorRow?.processIdentity, owner)) throw refuse(`its journal ${record.journal} ${rows.length ? "names a different coordinator" : "is empty, so the rows of a child it launched may be lost"}`);
  if (rows.some((row) => row.event === "blocked" && /unconfirmed/.test(row.reason ?? ""))) throw refuse("its coordinator reported a child whose exit is unconfirmed; confirm that child's exit by hand");
  const launch = rows.findLast((row) => row.event === "launching");
  if (launch && !Number.isSafeInteger(launch.index)) throw refuse(`its journal ${record.journal} records a launch without a step index`);
  const evidence = launch ? launchEvidence(rows, launch.index) : null;
  const exited = evidence?.exited;
  const service = evidence?.service;
  if (service && !evidence.drained) throw refuse(`step ${launch.step} started a delegated execution service (${service.directory}) ${evidence.ended ? "whose shutdown failed or was not recorded" : "and its exit was never journalled"}, so its commands may still run; ${evidence.ended ? `once they have exited, record that with node .agents/scripts/agent-handoff.mjs confirm-drained ${record.journal}` : "confirm they have exited by hand"}`);
  if (launch && !exited) {
    const running = evidence.running;
    if (!running) {
      if (!evidence.notStarted && !["waiting", "route-probed"].includes(evidence.last.event)) throw refuse(`step ${launch.step} may have spawned a child before its running row; confirm no child of the coordinator runs and inspect it by hand`);
    } else if (!evidence.confirmedAbsent) {
      const identified = evidence.identified;
      const child = identified?.childIdentity;
      if (identified && (!validIdentity(child) || child.pid !== running.pid)) throw refuse(`its journal records a malformed OS identity for child PID ${running.pid}; confirm the child's exit by hand`);
      const live = child ? identifyProcess(child.pid) : identifyProcess(running.pid);
      if (child ? sameIdentity(child, live) : live) throw refuse(child ? `its child (PID ${child.pid}) is still running; await its exit` : `PID ${running.pid} of its child is in use and the journal records no OS start identity to tell reuse apart; confirm the child's exit by hand`);
    }
  }
  const claimed = `${lock}.recovering-${randomUUID()}`;
  try { fs.renameSync(lock, claimed); }
  catch (error) { if (error.code === "ENOENT") return { alreadyAbsent: lock }; throw error; }
  const restore = (why) => {
    try { fs.linkSync(claimed, lock); }
    catch (error) { return Object.assign(refuse(`${why}; restoring it failed (${error.message}), so the claimed record is at ${claimed}`), { keepMarker: true }); }
    try { fs.unlinkSync(claimed); }
    catch (error) { return refuse(`${why}; the lock is restored, and a duplicate of it remains at ${claimed} (${error.message})`); }
    return refuse(why);
  };
  const copy = path.join(path.dirname(record.journal), `agent-handoff.lock.recovered-${Date.now()}.json`);
  let failure;
  try { if (fs.readFileSync(claimed, "utf8") !== text) failure = "it changed during recovery; inspect it again"; }
  catch (error) { failure = `the claimed record could not be read back (${error.message})`; }
  if (!failure) {
    try { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(claimed, copy, fs.constants.COPYFILE_EXCL); }
    catch (error) { failure = `its copy could not be kept at ${copy}: ${error.message}`; }
  }
  if (failure) throw restore(failure);
  let result = { recovered: lock, copy, coordinator: owner };
  try { fs.unlinkSync(claimed); }
  catch (error) { result = { ...result, leftover: claimed, leftoverError: error.message }; }
  if (launch && ((evidence.running && !exited) || (exited && rows.at(-1) === exited)) && !TERMINAL_ROWS.has(rows.at(-1)?.event)) {
    try { result.settled = settleLaunch(record.journal, { identifyProcess, holdingRecovery: true }); }
    catch (error) { result.settleError = error.message; }
  }
  return result;
}

export function validateNativeReviewArgs(review) {
  if(!['default','acceptEdits','plan','dontAsk'].includes(review.permissions))throw new Error('Unsupported native reviewer permission mode');
  const values=new Set(['--model','-m','--effort','--permission-mode','--output-format','--allowedTools','--disallowedTools','--tools']);
  const switches=new Set(['-p','--print','--verbose','--no-session-persistence']);
  for(let i=0;i<review.args.length;i++) {
    const arg=review.args[i];
    if(switches.has(arg))continue;
    if(values.has(arg)&&typeof review.args[i+1]==='string'&&!review.args[i+1].startsWith('-')){i++;continue;}
    throw new Error(`Unsupported automatic native reviewer argument: ${arg}`);
  }
}

export async function reserveWithinBound(root, seconds, onWaiting, pollMs = 1000) {
  const deadline = Date.now() + seconds * 1000;
  for (let attempt = 0; ; attempt++) {
    try { return reserveReviewerSlot(root); }
    catch (error) {
      if (error.code !== "ESLOTSFULL" || seconds === 0) throw error;
      if (attempt === 0) onWaiting(reviewerSlotStatus(root).filter((slot) => slot.reservation || slot.recovery).map((slot) => slot.index));
      const remaining = deadline - Date.now();
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, remaining)));
      if (Date.now() >= deadline) {
        error.message += ` after waiting ${seconds} seconds`;
        throw error;
      }
    }
  }
}

export function validateSlotWait(value) {
  if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 3600)) throw new Error("slotWaitSeconds must be an integer from 0 through 3600");
}

const routeFailurePattern = /invalid model selection|hit your .*limit|usage limit|rate limit|too many requests|\b(401|429)\s+(unauthori[sz]ed|too many)|(status|http|error)\W{0,3}(401|429)\b|unauthori[sz]ed|incorrect api key|invalid api key|not logged in|please run .*login|failed to authenticate|authentication (failed|error|required|expired)|API Error: 400|requires (a newer|claude code|version)|update claude code|model .*(not found|not available|not supported|does not exist)|quota exceeded|exceeded .*quota/i;
export const reviewerProbePrompt = "Reviewer route probe: reply with the single word OK and do nothing else.";

function providerMessages(line) {
  let parsed;
  try { parsed = JSON.parse(line); } catch { return undefined; }
  if (!parsed || typeof parsed !== "object") return [];
  const fields = [parsed.is_error === true ? parsed.result : undefined, parsed.result?.error, parsed.error, parsed.error?.message, parsed.type === "error" ? parsed.message : undefined];
  return fields.filter((field) => typeof field === "string");
}

function failureExcerpt(text) {
  const match = usageLimitPattern.exec(text) ?? routeFailurePattern.exec(text);
  if (!match || match.index + match[0].length <= 400) return text.trim().slice(0, 400);
  const span = match[0].length > 400 ? `${match[0].slice(0, 190)} … ${match[0].slice(-190)}` : text.slice(Math.max(0, match.index - Math.min(20, 400 - match[0].length)));
  return span.trim().slice(0, 400);
}

const isRouteFailure = (text) => usageLimitPattern.test(text) || routeFailurePattern.test(text);

export function routeFailure(text) {
  for (const line of text.split(/\r?\n/).reverse()) {
    const messages = providerMessages(line);
    if (!messages) {
      if (isRouteFailure(line)) return failureExcerpt(line);
      continue;
    }
    for (const message of messages) {
      const found = message.split(/\r?\n/).reverse().find(isRouteFailure);
      if (found) return failureExcerpt(found);
    }
  }
  return undefined;
}

function logTail(file, bytes = 16384) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size, length = Math.min(size, bytes), buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, size - length);
      return buffer.toString("utf8");
    } finally { fs.closeSync(fd); }
  } catch { return ""; }
}

export function providerError(output, diagnostics) {
  for (const file of [output, diagnostics]) {
    if (typeof file !== "string") continue;
    for (const line of logTail(file).split("\n").reverse()) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const message = row?.type === "turn.failed" ? row.error?.message : row?.type === "error" ? row.message : row?.type === "result" && row.is_error ? row.result : row?.event === "result" && row.result?.status === "ERROR" ? row.result.error : undefined;
      if (typeof message === "string" && message.trim()) return message.trim().slice(0, 2000);
    }
  }
  return null;
}

const withUsageLimit = (error, found) => {
  if (found && usageLimitPattern.test(found)) error.usageLimit = found;
  return error;
};

export function exitFailure(name, output, diagnostics) {
  const found = routeFailure(logTail(output) + (diagnostics === output ? "" : "\n" + logTail(diagnostics)));
  return withUsageLimit(new Error(`Role ${name} failed${found ? `; route unavailable: ${found}` : ""}; inspect ${output}`), found);
}

const reviewerVendorNames = ["claude", "gemini", "codex"];

export function checkCrossVendor(config, root, now = Date.now(), setting = {}) {
  const vendor = routeVendor(String(config.writer ?? ""));
  const evidence = config.usageLimitJournal;
  const authorization = config.sameVendorAuthorization;
  if (vendor === null || vendor !== routeVendor(String(config.reviewer ?? ""))) {
    if (evidence !== undefined || authorization !== undefined) throw new Error("usageLimitJournal and sameVendorAuthorization apply only to a reviewer of the writer's vendor");
    return undefined;
  }
  if (authorization !== undefined) {
    if (typeof authorization !== "string" || !authorization.trim()) throw new Error("sameVendorAuthorization must carry the user's request for a same-vendor reviewer verbatim");
    if (evidence !== undefined) throw new Error("Supply usageLimitJournal or sameVendorAuthorization, not both");
    return { sameVendorAuthorization: authorization };
  }
  const refuse = (why) => new Error(`Reviewer ${config.reviewer} shares the writer's vendor, which is allowed only when both other vendors are blocked by a usage limit, or on the user's explicit request carried in sameVendorAuthorization: ${why}`);
  const others = reviewerVendorNames.filter((name) => name !== vendor);
  if (evidence === undefined) throw refuse("launch the cross-vendor default first and, if its journal ends blocked by a usage limit, supply that journal's absolute path as usageLimitJournal");
  let usageLimits;
  try { usageLimits = readUsageLimits(config, root, now); }
  catch (error) { throw refuse(error.message); }
  const missing = others.find((name) => !usageLimits.some((entry) => entry.vendor === name));
  if (missing) throw refuse(`no usage-limit evidence for ${missing}${routeUnavailable(missing, setting) ? ` (${routeUnavailable(missing, setting)}, so no evidence can exist for it here)` : ""}; a named same-vendor reviewer needs evidence for both other vendors`);
  return { usageLimits };
}

export async function probeReviewerRoute(step, args, { cwd, env, timeoutMs = 120000, onUnconfirmedExit = () => {} }) {
  const codex = isCodexStep(step);
  const probeArgs = [];
  for (let index = 0; index < args.length; index++) {
    if (codex && ["--output-last-message", "-o"].includes(args[index])) index++;
    else probeArgs.push(args[index]);
  }
  const child = spawn(step.executable, probeArgs, { cwd, env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let text = "", stdout = "";
  child.stdout.on("data", (chunk) => { text = (text + chunk).slice(-65536); stdout = (stdout + chunk).slice(-65536); });
  child.stderr.on("data", (chunk) => { text = (text + chunk).slice(-65536); });
  child.stdin.on("error", () => {});
  child.stdin.end(reviewerProbePrompt + "\n");
  let timedOut = false, error, drainTimer;
  let timer;
  const { code, unconfirmed } = await new Promise((resolve) => {
    child.on("error", (childError) => {
      error ??= childError;
      if (!child.pid && !timedOut) resolve({ code: null });
    });
    child.once("close", (exitCode) => resolve({ code: exitCode }));
    timer = setTimeout(() => {
      timedOut = true;
      drainTimer = setTimeout(() => resolve({ code: null, unconfirmed: true }), 5000);
      try { child.kill("SIGKILL"); }
      catch (killError) { error ??= killError; }
    }, timeoutMs);
  });
  clearTimeout(timer);
  clearTimeout(drainTimer);
  if (unconfirmed) {
    onUnconfirmedExit(child);
    child.stdout.destroy();
    child.stderr.destroy();
    child.unref();
    throw new Error(`Reviewer route ${step.model} probe child exit unconfirmed (PID ${child.pid}); preserve the worktree lock and confirm exit by hand${error ? `: ${error.message}` : ""}`);
  }
  const agyResult = isAgyStep(step) ? stdout.replace(byteOrderMark, "").split(/\r?\n/).map((line) => { try { return JSON.parse(line); } catch { return null; } }).findLast((row) => row?.event === "result")?.result : undefined;
  const answered = isAgyStep(step) ? agyResult?.status === "SUCCESS" && /\bOK\b/i.test(String(agyResult.response ?? "")) : /\bOK\b/i.test(text);
  if (code === 0 && !timedOut && !error && answered) return;
  const found = error || timedOut ? undefined : routeFailure(text);
  const detail = error ? error.message : timedOut ? `no answer within ${Math.round(timeoutMs / 1000)} seconds` : found ?? (code === 0 ? `exited 0 without answering OK${text.trim() ? `: ${text.trim().split(/\r?\n/).at(-1).slice(0, 400)}` : " (no output)"}` : text.trim().split(/\r?\n/).at(-1)?.slice(0, 400));
  let version = "";
  if (!codex) {
    try { version = `; installed CLI ${execFileSync(step.executable, ["--version"], { cwd, env: isAgyStep(step) ? agyProfileEnvironment(env) : env, encoding: "utf8", timeout: 15000, windowsHide: true }).trim()}`; } catch {}
  }
  throw withUsageLimit(new Error(`Reviewer route ${step.model} unavailable before slot reservation: ${detail || `exit code ${code}`}${version}; ${found && usageLimitPattern.test(found) ? "wait for the limit to reset, or add this plan's journal to usageLimitJournal in a new plan, which takes the next reviewer vendor" : "repair the route or wait for it to recover; this failure does not permit another reviewer vendor"}`), found);
}

export function withholdCodexAuthSecrets(config, env = process.env) {
  const names = [...new Set(Object.values(config.steps ?? {}).map((step) => step?.permissions?.codexAuthEnv).filter((name) => typeof name === "string"))];
  const values = Object.fromEntries(names.filter((name) => Object.hasOwn(env, name)).map((name) => [name, env[name]]));
  for (const name of names) delete env[name];
  return { names, values, restore: () => { for (const [name, value] of Object.entries(values)) env[name] = value; } };
}

export async function runHandoff(configFile, options = {}) {
  const config = read(configFile);
  const withheld = withholdCodexAuthSecrets(config);
  try { return await runHandoffWithheld(configFile, config, options, withheld); }
  finally { withheld.restore(); }
}

function journalUnansweredReviewer(journal, thread, step, error) {
  let fd;
  try {
    fs.mkdirSync(path.dirname(journal), { recursive: true });
    fd = fs.openSync(journal, "wx");
    appendJournalRow(fd, { event: "coordinator", pid: process.pid, processIdentity: processIdentity(process.pid), thread });
    appendJournalRow(fd, { event: "not-started", index: 0, step, executable: error.unansweredExecutable, reason: error.message, slotReleased: null, executionDrained: null });
    appendJournalRow(fd, { event: "blocked", ...failureDetails(error) });
  } catch (journalError) { error.message += `; not-started row not journalled: ${journalError.message}`; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

async function runHandoffWithheld(configFile, config, { slotRoot, identifyProcess = processIdentity, automaticJob, jobRoot, repos = readRepos(), listComments = listThreadComments, readCoordination = (thread, dir) => threadCoordination(thread, dir), readPrJournals = readJournals, readPull = (pr, dir) => readPullState(repos, pr, dir), probeTimeoutMs, editorPreflight = driverPreflight, probeCleanup = removeProbeCheckouts, startExecution = startExecutionService } = {}, withheld) {
  if (config.continuation) throw new Error('Automatic continuation requires review-supervisor capability preflight');
  applyLensEditorGrant(config);
  validatePlanShape(config);
  const thread = reviewThread(config, repos);
  const cwd = fs.realpathSync.native(config.worktree);
  const journal = path.resolve(config.journal);
  const relative = path.relative(cwd, journal);
  if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) throw new Error("Journal must be outside the worktree");
  canonicalPlanModels(config, cwd);
  if (typeof config.reviewer === "string") for (const step of Object.values(config.steps)) if (step.role === "review" && isAgyStep(step)) assertAgyReviewerShape(step, { reviewer: config.reviewer });
  const root = jobRoot ?? reviewJobRoot(cwd);
  assertInsideJobRoot([["plan file", configFile], ["journal", journal], ...Object.entries(config.steps).flatMap(([name, step]) => [[`step ${name} prompt`, step?.prompt], ...(step?.permissions?.cwd !== undefined ? [[`step ${name} reviewer directory`, step.permissions.cwd]] : [])])], root, `in pr-${config.pr}${path.sep}round-<R>`);
  assertWalkedJobState([["plan file", configFile, "file"], ["journal", journal, "file"]], root);
  const setting = { platform: process.platform, supervised: Boolean(automaticJob), coordinatorPosts: config.reportPosting === "coordinator" };
  const usageLimits = config.reviewer === undefined ? readUsageLimits(config, root) : [];
  const selection = resolveReviewer(config, cwd, { usageLimits, setting });
  config.reviewer = selection.reviewer;
  if (!config.writer || !config.reviewer || configuredRoute(config.writer) === configuredRoute(config.reviewer)) throw new Error("Supply distinct writer and reviewer model routes");
  if (selection.resolved) for (const [name, step] of Object.entries(config.steps)) if (step.role === "review") config.steps[name] = applyResolvedReviewer(step, selection);
  const sameVendor = selection.resolved ? undefined : checkCrossVendor(config, root, Date.now(), setting);
  const reviewerRow = { ...(selection.resolved ? { reviewerEffort: selection.reviewerEffort, reviewerResolved: resolvedRow(selection) } : {}), ...(sameVendor ? { sameVendor } : {}) };
  const reviewRoundLimit = config.reviewRoundLimit ?? 3;
  promptReviewerAdmission(config, selection.resolved);
  let finalCorrections = validateReviewRecovery(config);
  journalRecoveryAdmission(config, reviewAccounting(readPrJournals(path.join(root, `pr-${config.pr}`))));
  if (reviewRoundLimit > 3) extensionAdmission(config, listComments(thread, "1970-01-01T00:00:00Z", cwd).filter((comment) => onThread(comment, thread)), () => repos.cutover ? readCoordination(thread, cwd) : null);
  if (!Number.isInteger(config.maxSteps) || config.maxSteps < 1 || config.maxSteps > 30) throw new Error("maxSteps must be 1..30");
  validateSlotWait(config.slotWaitSeconds);
  const slotWaitSeconds = config.slotWaitSeconds ?? 0;
  if (fs.existsSync(journal)) throw new Error("Journal exists; inspect recorded process and completion before authoring a recovery plan");
  const authSecrets = withheld.names;
  const probeEnv = { ...process.env };
  for (const name of authSecrets) delete probeEnv[name];
  const secretSourceFor = (step) => {
    const name = step.permissions?.codexAuthEnv;
    return name !== undefined && Object.hasOwn(withheld.values, name) ? { ...process.env, [name]: withheld.values[name] } : { ...process.env };
  };
  const completionDirectories = new Map();
  for (const step of Object.values(config.steps)) {
    if (step.execution) executionCommands(step.execution, cwd);
    if(step.nativeResult!==undefined&&!['claude-json','codex-jsonl','agy-stream-json'].includes(step.nativeResult))throw new Error('Unsupported native reviewer result transport');
    if (routeVendor(String(step.model ?? "")) === "gemini" && !isAgyStep(step)) throw new Error(`A step running Gemini model ${step.model} needs nativeResult "agy-stream-json"; the launcher runs a Gemini model only as a reviewer through the Antigravity CLI`);
    if(step.nativeResult==='agy-stream-json') validateAgyReviewer(step,{reviewer:config.reviewer,models:geminiReviewerModels(cwd),worktree:cwd,jobDir:path.dirname(journal)});
    if(step.nativeResult==='codex-jsonl') {
      validateCodexReviewer(step,{reviewer:config.reviewer,worktree:cwd,jobDir:path.dirname(journal),secretSource:secretSourceFor(step)});
      if (step.role === "review" && codexReviewMode(step) === "sandboxed") {
        const directory = fs.realpathSync.native(step.permissions.cwd);
        completionDirectories.set(step, { directory, identity: completionDirectoryIdentity(directory) });
      }
    }
    if (step.role === "review" && (!Number.isInteger(step.round) || step.round < 1 || step.round > reviewRoundLimit)) throw new Error(`Review round must be 1..${reviewRoundLimit} on every review step before launch`);
    if (!["implement", "review", "adjudicate"].includes(step.role) || !path.isAbsolute(step.executable) || !Array.isArray(step.args) || !step.args.every((a) => typeof a === "string") || !path.isAbsolute(step.prompt)) throw new Error("Each role needs an absolute executable, argument array and prompt file");
    if (!step.model || step.model !== (step.role === "review" ? config.reviewer : config.writer)) throw new Error("Step model must match its caller-supplied role route");
    const explicit = step.args.findIndex((a) => a === "--model" || a === "-m");
    const agent = step.args.indexOf("--agent");
    if (explicit >= 0) {
      if (step.args[explicit + 1] !== step.model) throw new Error("Model argument does not match the declared route");
    } else if (agent >= 0 && /^reviewer-[a-z0-9-]+$/.test(step.args[agent + 1] ?? "")) {
      const definition = fs.readFileSync(path.join(cwd, ".claude", "agents", step.args[agent + 1] + ".md"), "utf8");
      if (/^model:\s*(.+)$/m.exec(definition)?.[1].trim() !== step.model) throw new Error("Agent definition does not match the declared route");
    } else throw new Error("Launch must explicitly select its model or a checked pinned agent definition");
    if (!Array.isArray(step.next) || !step.next.length || !step.next.every((name) => name === null || Object.hasOwn(config.steps, name))) throw new Error("Each step needs declared next transitions");
  }
  for (const [name, step] of Object.entries(config.steps)) {
    try {
      if (step.nativeResult === "agy-stream-json") verifyReviewerExecutable({ ...step, transport: "native-agy-stream-json" }, { env: agyProfileEnvironment(probeEnv) });
      if (step.nativeResult === "codex-jsonl") verifyReviewerExecutable({ ...step, transport: "native-codex-jsonl" }, { env: probeEnv });
    } catch (error) {
      if (error.unansweredExecutable) journalUnansweredReviewer(journal, thread, name, error);
      throw error;
    }
  }
  if (Object.values(config.steps).some((step) => step.execution?.some((op) => op.kind === "editor"))) {
    const preflight = await editorPreflight({ cwd, env: probeEnv });
    if (!preflight?.passed) throw new Error(`Editor driver preflight failed before launch: ${(preflight?.failing ?? []).join("; ") || "no passing result"}; repair the coordinator environment (run node .agents/skills/drive-web-editor/driver.mjs preflight) before granting an editor operation`);
  }
  if (config.steps[config.first]?.role === "review") pullForReview({ coordinatorPosts: config.reportPosting === "coordinator", readPull, pr: config.pr, cwd, head: gitHead(cwd) });
  fs.mkdirSync(path.dirname(journal), { recursive: true });
  const lock =git(cwd,['rev-parse','--path-format=absolute','--git-path','agent-handoff.lock']);
  let owner;
  try { owner = fs.openSync(lock, "wx"); }
  catch(error) {
    if(error.code==="EEXIST")throw new Error(`EEXIST: a coordinator already owns this worktree; inspect ${lock} and await confirmed exit, or, once its coordinator is gone, run node .agents/scripts/agent-handoff.mjs recover-lock ${cwd}`);
    throw error;
  }
  let recovering = true;
  try { fs.lstatSync(lockRecoveryMarker(lock)); }
  catch (error) { if (error.code === "ENOENT") recovering = false; else { fs.closeSync(owner); fs.unlinkSync(lock); throw error; } }
  if (recovering) { fs.closeSync(owner); fs.unlinkSync(lock); throw new Error(`A lock recovery is running for this worktree (${lockRecoveryMarker(lock)}); await it, then launch again`); }
  let fd;
  const append = (row) => appendJournalRow(fd, row);
  let current = config.first;
  let completedRound = config.completedReviewRound;
  let reviewedHead = config.reviewedHead ?? null;
  let completedRoundReviews = config.completedRoundReviews ?? null;
  let completedRoundReviewers = config.completedRoundReviewers ?? null;
  let plannedRoundReviewers = config.plannedRoundReviewers ?? null;
  let activeChild, pendingReport;
  let pendingProbeCleanup = null;
  const runProbeCleanup = () => {
    const cleanup = pendingProbeCleanup;
    pendingProbeCleanup = null;
    if (!cleanup) return;
    const { index, step, directory, preserve, keep, workspace } = cleanup;
    try {
      if (workspace && completionDirectoryIdentity(directory) !== workspace.identity) throw new Error(`Completion directory identity changed: ${directory}`);
      const result = probeCleanup(directory, { preserve, keep: keep && fs.existsSync(keep) ? [keep] : [] });
      append({ event: result.skipped ? "probe-cleanup-skipped" : "probe-checkouts-removed", index, step, directory, ...result });
    } catch (error) {
      const recoveryCommand = `node .agents/scripts/reviewer-probe-cleanup.mjs ${JSON.stringify(journal.split(path.sep).join('/'))}`;
      append({ event: "probe-cleanup-failed", index, step, directory, reason: error.message, recoveryCommand });
      console.error(`Probe cleanup incomplete: ${error.message}. Recovery: ${recoveryCommand}`);
      console.log(`Reviewer scratch remains at ${directory}. From the repository root, remove it with: ${recoveryCommand}`);
    }
  };
  const usedReports=new Set();
  const coordinatorPosts = config.reportPosting === "coordinator";
  try {
    const freeze=git(cwd,['rev-parse','--path-format=absolute','--git-path','agent-review-job.json']);
    if(fs.existsSync(freeze)) {
      const claim=read(freeze);
      if(claim.jobId!==automaticJob?.jobId||fs.realpathSync.native(claim.jobDir)!==fs.realpathSync.native(automaticJob.jobDir))throw new Error('Worktree reserved by automatic review job; claim or cancel that job first');
    } else if(automaticJob)throw new Error('Automatic review ownership marker missing');
    fs.writeFileSync(owner, JSON.stringify({ pid: process.pid, processIdentity: processIdentity(process.pid), host: os.hostname(), startedAt: new Date().toISOString(), journal }));
    fd = fs.openSync(journal, "wx");
    append({ event: "coordinator", pid: process.pid, processIdentity: processIdentity(process.pid), thread });
    for (let index = 0; current; index++) {
      if(automaticJob)await retryBusy(()=>withJob(automaticJob.jobDir,rows=>{if(rows.some(row=>row.event==='workflow-cancelled'))throw new Error('Automatic review workflow cancelled; no further reviewer dispatch');}));
      if (index >= config.maxSteps) throw new Error("Handoff step budget reached; human review required");
      const step = config.steps[current];
      if (!step) throw new Error(`Unknown step: ${current}`);
      const plannedPending = step.role === "review" && plannedReviewerPending(step.round, completedRound, completedRoundReviews, step.reviewers);
      if (step.role === "review") {
        checkReviewRound(step.round, completedRound, finalCorrections && !plannedPending, reviewRoundLimit);
        checkReviewerPlace(step, completedRound, completedRoundReviewers, plannedRoundReviewers);
      }
      const head = gitHead(cwd), status = gitStatus(cwd);
      if (status) throw new Error("Handoff requires a clean committed worktree");
      const install = step.role === "review" ? installFingerprint(cwd) : null;
      if (step.role === "review") pullForReview({ coordinatorPosts, readPull, pr: config.pr, cwd, head, unread: (reason) => append({ event: "pull-unread", index, stage: "before-probe", reason }) });
      if (step.role === "review" && step.round === completedRound && head !== reviewedHead && !plannedPending) throw new Error("A pending lens in the same round requires the recorded reviewed head unless the round still plans a reviewer (the step's reviewers above completedRoundReviews); corrections after its last planned reviewer need a new round");
      const artifacts = fs.mkdtempSync(path.join(path.dirname(journal), `handoff-${index}-${step.role}-`));
      if(step.nativeResult==='codex-jsonl'||isAgyStep(step))protectPrivatePath(artifacts);
      const native = step.nativeResult === "codex-jsonl";
      const processCwd = isAgyStep(step) ? fs.realpathSync.native(step.permissions.cwd) : cwd;
      const workspace = completionDirectories.get(step);
      const reviewerDirectory = workspace?.directory ?? step.permissions?.cwd;
      const writable = workspace?.directory ?? (native ? fs.mkdtempSync(path.join(path.dirname(journal), `completion-${index}-`)) : artifacts);
      const workspaceCompletion = workspace ? { id: randomUUID(), directoryIdentity: workspace.identity } : undefined;
      const completion = path.join(writable, workspaceCompletion ? `completion-${workspaceCompletion.id}.json` : "completion.json");
      const assertFreshCompletion = () => {
        if (!workspace) return;
        if (fs.realpathSync.native(step.permissions.cwd) !== reviewerDirectory || completionDirectoryIdentity(reviewerDirectory) !== workspace.identity) {
          throw new Error(`Completion directory identity changed: ${reviewerDirectory}`);
        }
        if (fs.lstatSync(completion, { throwIfNoEntry: false })) throw new Error(`Completion artifact path is already occupied: ${completion}`);
      };
      assertFreshCompletion();
      const output = path.join(artifacts, "process.log");
      const reportToken = `handoff-report-${randomUUID()}`;
      const args=step.nativeResult==='codex-jsonl'?nativeCodexArgs(step,writable):step.args;
      const reportFile = coordinatorPosts ? args[args.findIndex((arg) => ["--output-last-message", "-o"].includes(arg)) + 1] : undefined;
      const prompt = fs.readFileSync(step.prompt, "utf8") + (coordinatorPosts
        ? `\n\nHandoff contract: role=${step.role}, configured model=${step.model}, reviewed head=${head}. This launch gives you no GitHub access: do not post, and do not run gh. Your final message is your complete report, which the coordinator posts verbatim on your behalf; end it with the line \`${reportToken}\`. Write ${completion} with the editor tool as JSON: {"head":"<actual HEAD>","next":null,"commentIds":[],"summary":"<result>"}. ${step.role === "implement" ? "Return the pull request to draft (gh pr ready --undo) before your first edit, and mark it ready (gh pr ready) on your pushed head before you finish. " : "Do not change the pull request's draft state. "}Do not approve or merge. Do not modify repository files during review.\n`
        : `\n\nHandoff contract: role=${step.role}, configured model=${step.model}, reviewed head=${head}.${step.role === "review" ? ` End your posted report with the line \`${reportToken}\`.` : ""} Write ${completion} with the editor tool as JSON: {"head":"<actual HEAD>","next":"<declared transition or null>","commentIds":[<numeric GitHub comment IDs>],"summary":"<result>"}. Allowed next steps: ${JSON.stringify(step.next)}. Review and adjudication must post their complete report/dispositions before completion; include those IDs. ${step.role === "implement" ? "Return the pull request to draft (gh pr ready --undo) before your first edit, and mark it ready (gh pr ready) on your pushed head before you finish. " : "Do not change the pull request's draft state. "}Do not approve or merge. Do not modify repository files during review.\n`);
      const diagnostics=step.nativeResult?path.join(artifacts,'stderr.log'):output;
      const reportNotBefore=new Date().toISOString();
      const reviewerHad = step.role === "review" && isPrivateReviewStep(step) ? snapshotReviewerDirectory(reviewerDirectory) : null;
      const completionEvidence = { completion, reviewerDirectory, workspaceCompletion };
      const appDataDir = isAgyStep(step) ? path.resolve(agyAppDataDir(secretSourceFor(step))) : undefined;
      append({ event: "launching", index, step: current, role: step.role, model: step.model, ...(appDataDir ? { agyAppDataDir: appDataDir } : {}), ...(step.role === "review" ? reviewerRow : {}), ...(reviewerHad ? { reviewerDirectory, reviewerHad: [...reviewerHad] } : {}), round: step.round, ...(step.reviewerId !== undefined ? { reviewerId: step.reviewerId, attempt: step.attempt ?? 1, plannedReviewers: step.reviewers } : {}), completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, finalCorrections, head, output, diagnostics, completion, workspaceCompletion, args,reportNotBefore,reportToken,...(coordinatorPosts ? { reportPosting: "coordinator", report: reportFile } : {}) });
      const log = fs.openSync(output, "wx");
      let stderr;
      try{stderr=diagnostics===output?log:fs.openSync(diagnostics,'wx');}catch(error){fs.closeSync(log);throw error;}
      const closeLogs=()=>{try{fs.closeSync(log);}finally{if(stderr!==log)fs.closeSync(stderr);}};
      let slot,env;
      const discardAuth=()=>{try{discardReviewerState(step,env);return null;}catch(error){return error;}};
      const retainedState=()=>{const failure=discardAuth();return failure?`; reviewer state not removed: ${failure.message}`:"";};
      try {
        env=step.role==='review'?nativeReviewerEnvironment(step,artifacts,secretSourceFor(step),{worktree:cwd,reportPosting:config.reportPosting}):{...process.env};
        for (const name of authSecrets) delete env[name];
        for (const key of Object.keys(env)) if (/^IMPOWER_REVIEW_EXECUTION_/i.test(key)) delete env[key];
        if (step.role === "review") {
          await probeReviewerRoute(step, args, { cwd: processCwd, env, timeoutMs: probeTimeoutMs, onUnconfirmedExit: child => { activeChild = child; } });
          append({event:"route-probed",index,model:step.model});
        }
      } catch (error) { closeLogs(); if (!activeChild) error.message += retainedState(); throw error; }
      try { slot = step.role === "review" ? await reserveWithinBound(slotRoot, slotWaitSeconds, (occupied) => append({event:"waiting",index,slotWaitSeconds,occupied})) : null; }
      catch (error) { closeLogs(); error.message += retainedState(); throw error; }
      if (slot) {
        try {
          slot.append({phase:"launching",head,output,completion,journal});
          append({event:"reserved",index,slot:slot.file,token:slot.token,owner:slot.owner});
        } catch (error) {
          closeLogs(); error.message += retainedState();
          try { releaseReviewerSlot(slot); } catch (releaseError) { error.message += `; reservation retained at ${slot.file}: ${releaseError.message}`; }
          throw error;
        }
      }
      let child,childError,exited,launchError,executionService,executionClose,executionFailure;
      const executionDrained = () => !executionFailure || executionFailure.drained === true;
      const drainExecution = async () => {
        if (!executionService) return;
        executionClose ??= executionService.close().catch(error => { executionFailure = error; });
        await executionClose;
      };
      const executionClient = executionClientCommand(cwd);
      const executionPrompt = step.execution ? `\nLauncher execution service: the caller authorized these operations: ${step.execution.map(op => op.id).join(", ")}. Use the command ${executionClient} with no argument to list their exact commands. For tests and benchmarks, one operation ID requests and awaits its fixed-input result; each such ID runs once and later requests return its retained result. Editor operations instead require the bounded request JSON described below, with a separate requestId for each attempt. Requests execute outside the reviewer sandbox through the coordinator, against reviewed head ${head}; Vitest retains its machine-wide reservation (admission by measured free memory, in the reviewer pool) and process census. Read the actual test summaries or benchmark report in output; exit zero alone does not establish coverage. Do not print the service environment token. Other commands, arbitrary flags, external projects and reviewer-authored probes are not delegated.\n` : "";
      const accessPrompt = (step.nativeResult === "codex-jsonl" && codexReviewMode(step) === "full-access") || isAgyStep(step) ? `\nExecution access: you run without a sandbox, as the user, under the repository's shared hook policy (typed issues, shared stash, local test runs, write hazards). The reviewed checkout ${cwd} is frozen: do not modify it, and read it in place. The only tests you run are probes you write; never pass a committed test file to the runner, since the writer's recorded red/green and the head's workflow runs are its evidence. When you write a probe, clone reviewed head ${head} into your private directory, install dependencies there with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1, and run the probe only through node scripts/test-suite.mjs run <package-dir> <test-file> [test-file ...] --wait <seconds> (with a package directory such as packages/sparkdown), which takes the machine-wide reservation in the reviewer pool (admission by measured free memory; ask for at most 600 seconds of wait, and record a not run as a verification gap rather than queueing again); make no clone otherwise. Record each command and its result in your report.${step.execution?.some(op => op.kind === "editor") ? ` For the editor, the delegated operation described below is the primary route. As a secondary route, the drive-web-editor skill is at ${path.join(cwd, ".agents", "skills", "drive-web-editor", "SKILL.md")}; running its driver from the frozen checkout is permitted, because driver state and the browser profile live outside the checkout.` : ""}\n` : "";
      const editorPrompt = step.execution?.some(op => op.kind === "editor") ? `\nEditor delegation: read ${path.join(cwd, ".agents/skills/review-pr/references/editor-delegation.md")}. For an editor operation, use ${executionClient} <operation-id> <absolute-request.json>. Write that JSON with your editor tool in your private directory. The coordinator starts the supported editor/player driver, applies bounded UI data and returns its transcript. The client saves PNG copies in your current private directory; open and inspect those images. Each requestId runs once; use a fresh requestId for a new attempt and repeat the identical request to retrieve retained evidence. The operation's maxRequests bounds attempts. The coordinator owns and stops this separate session after your process exits. Do not run up/down directly for this delegation or claim the lens was performed without inspecting successful task evidence and screenshots.\n` : "";
      try {
        if (step.execution) {
          const directory = fs.mkdtempSync(path.join(artifacts, "execution-"));
          executionService = await startExecution({ operations: step.execution, root: cwd, directory, head });
          Object.assign(env, executionService.environment);
          append({ event: "execution-service", index, head, directory, operations: step.execution });
        }
        const launch=()=>{
          if (step.role === "review") pullForReview({ coordinatorPosts, readPull, pr: config.pr, cwd, head, unread: (reason) => append({ event: "pull-unread", index, stage: "spawn", reason }) });
          const frozen = gitHead(cwd);
          if (frozen !== head || gitStatus(cwd)) throw new Error(`The worktree moved to ${frozen}${gitStatus(cwd) ? " with uncommitted changes" : ""} after this step froze ${head}; no reviewer starts on a head other than the one it was given`);
          assertFreshCompletion();
          child=spawn(step.executable,args,{cwd:processCwd,env,shell:false,windowsHide:true,stdio:['pipe',log,stderr]});
          activeChild=child;
          exited=new Promise(resolve=>{child.on('error',error=>{childError=error.message;});child.once('close',(code,signal)=>resolve({code,signal,error:childError}));});
        };
        if(automaticJob)await retryBusy(()=>{if(child)throw new Error('Spawn completed but admission cleanup failed; preserve owned child');return withJob(automaticJob.jobDir,rows=>{if(rows.some(row=>row.event==='workflow-cancelled'))throw new Error('Automatic review workflow cancelled');launch();});});else launch();
      } catch(error){
        if(child)launchError=error;
        else {
          closeLogs();error.message+=retainedState();await drainExecution();if(executionFailure)error.message+=`; delegated execution: ${executionFailure.message}`;
          let slotReleased=null;if(slot){try{releaseReviewerSlot(slot);slotReleased=true;}catch(releaseError){slotReleased=false;error.message+=`; reservation retained at ${slot.file}: ${releaseError.message}`;}}
          try{append({event:"not-started",index,step:current,reason:error.message,slotReleased,executionDrained:executionService?executionDrained():null});}catch(journalError){error.message+=`; not-started row not journalled: ${journalError.message}`;}
          throw error;
        }
      }
      let result;
      const reportFlag = args.findIndex((arg) => ["--output-last-message", "-o"].includes(arg));
      const probeCleanupAfterExit = reviewerHad ? { index, step: current, directory: reviewerDirectory, preserve: reviewerHad, keep: !isAgyStep(step) && reportFlag >= 0 ? args[reportFlag + 1] : undefined, workspace } : null;
      try {
        child.stdin.on("error", () => {});
        let identityRow;
        if (slot && child.pid) {
          try {
            const childIdentity = identifyProcess(child.pid);
            slot.append({phase:childIdentity ? "running" : "exited",child:childIdentity,head,output,completion,journal});
            identityRow={event:childIdentity ? "identified" : "confirmed-absent",index,step:current,childIdentity,slot:slot.file,token:slot.token};
          }
          catch (error) { identityRow={event:"identity-uncertain",index,reason:error.message}; }
        }
        append({ event: "running", index, step: current, pid: child.pid, startedAt: new Date().toISOString(), head, output, completion });
        if(identityRow)append(identityRow);
        if(launchError)throw launchError;
        child.stdin.end(prompt + accessPrompt + executionPrompt + editorPrompt);
        result = await exited;
        activeChild = null;
        pendingProbeCleanup = probeCleanupAfterExit;
      } catch(error) {
        child.stdin.destroy();
        const waitForClose = (ms) => new Promise(resolve=>{
          const timer=setTimeout(()=>resolve(null),ms);
          exited.then(value=>{clearTimeout(timer);resolve(value);});
        });
        let undelivered=false;
        const terminate=(signal)=>{try{if(!child.kill(signal))undelivered=true;}catch(killError){error.message += `; owned-child termination failed: ${killError.message}`;}};
        terminate();
        let stopped=await waitForClose(5000);
        if(!stopped){terminate("SIGKILL");stopped=await waitForClose(5000);}
        await drainExecution();
        if(executionFailure)error.message += `; delegated execution: ${executionFailure.message}`;
        if(stopped){
          activeChild=null;
          try { append({ event: "exited", index, step: current, ...stopped, stopped: true }); }
          catch(journalError){error.message += `; stopped-child exit journal write failed: ${journalError.message}`;}
          pendingProbeCleanup = probeCleanupAfterExit;
          if(slot){try{releaseReviewerSlot(slot);}catch(releaseError){error.message += `; reservation retained at ${slot.file}: ${releaseError.message}`;}}
        } else {
          child.unref();
          if(undelivered)error.message += "; owned-child termination request was not delivered";
          error.message += `; child exit unconfirmed (PID ${child.pid}): preserve the worktree lock${slot ? " and reviewer reservation at " + slot.file + "; inspect any recorded OS identity in that slot" : ""}`;
        }
        if(childError)error.message += `; child process error: ${childError}`;
        throw error;
      } finally {
        closeLogs();
        if (!activeChild) {
          const failure = discardAuth();
          if (failure) { try { append({ event: "reviewer-state-retained", index, step: current, reason: failure.message }); } catch (journalError) { console.error(`Reviewer state was not removed (${failure.message}) and the journal write naming it failed: ${journalError.message}`); } }
        }
        await drainExecution();
      }
      try { append({ event: "exited", index, step: current, ...result, ...(executionService ? { executionDrained: executionDrained() } : {}) }); }
      catch(error){
        error.message=`Child exit confirmed (code ${result.code}); exit journal write failed: ${error.message}; completion and report validation has not run`;
        if(executionFailure)error.message += `; delegated execution: ${executionFailure.message}`;
        if(slot){try{releaseReviewerSlot(slot);}catch(releaseError){error.message += `; reservation retained at ${slot.file}: ${releaseError.message}`;}}
        throw error;
      }
      if(slot){try{releaseReviewerSlot(slot);}catch(error){throw new Error(`Child exit confirmed (code ${result.code}); reservation retained at ${slot.file}: ${error.message}; completion and report validation has not run${executionFailure ? `; delegated execution: ${executionFailure.message}` : ""}`);}}
      if (executionFailure && step.role === "review" && result.code === 0 && !result.signal) {
        let state;
        try { state = { headUnchanged: gitHead(cwd) === head, changedPaths: gitStatus(cwd).split("\n").filter(Boolean).length, installChanges: installChanges(install, installFingerprint(cwd)) }; }
        catch (error) { state = { error: error.message }; }
        try { append({ event: "review-state-checked", index, step: current, ...state }); }
        catch (error) { executionFailure.message += `; review state journal write failed: ${error.message}`; }
        if (state.headUnchanged === false || state.changedPaths) executionFailure.message += `; Review changed the frozen head or worktree${state.changedPaths ? ` (${state.changedPaths} changed paths; restore them before trusting any evidence)` : ""}`;
        if (state.installChanges?.length) executionFailure.message += `; Review changed the reviewed install: ${state.installChanges.join("; ")}; restore these before any later step or local test`;
      }
      if(executionFailure)throw executionFailure;
      const failedExit = result.code !== 0 ? { exitCode: result.code, ...(result.signal ? { exitSignal: result.signal } : {}), providerError: providerError(output, diagnostics) } : null;
      if (failedExit && (step.role !== "review" || coordinatorPosts || isAgyStep(step))) throw exitFailure(current, output, diagnostics);
      let done, awaiting;
      try {
        if (failedExit) append({ event: "review-state-checked", index, step: current, headUnchanged: gitHead(cwd) === head, changedPaths: gitStatus(cwd).split("\n").filter(Boolean).length, installChanges: installChanges(install, installFingerprint(cwd)) });
        if(!failedExit&&step.nativeResult){
          const native=verifyNativeReviewResult(output,step.nativeResult,{...step,appDataDir});
          if(native?.warnings?.length)append({event:"reviewer-warnings",index,step:current,warnings:native.warnings});
          if(isAgyStep(step)){
            const report=path.join(artifacts,agyReportName);
            fs.writeFileSync(report,native.response,{flag:'wx'});
            append({event:"reviewer-conversation",index,step:current,conversationId:native.conversationId,effective:native.effective,report});
          }
          if(step.role==="review")append({event:"reviewer-result-verified",index,step:current});
        }
        if (step.role === "review") {
          const changedPaths = gitStatus(cwd).split("\n").filter(Boolean).length;
          if (gitHead(cwd) !== head || changedPaths) throw new Error(`Review changed the frozen head or worktree${changedPaths ? ` (${changedPaths} changed paths; restore them before trusting any evidence)` : ""}`);
          const damage = installChanges(install, installFingerprint(cwd));
          if (damage.length) throw new Error(`Review changed the reviewed install: ${damage.join("; ")}; restore these before any later step or local test`);
        }
        awaiting = coordinatorPosts ? { index, step: current, head, ...coordinatorReport(reportFile, head, reportToken) } : undefined;
        try { done = readCompletion(completionEvidence); }
        catch (error) {
          if (error.code !== "ENOENT" || failedExit) throw error;
          done = awaiting ? { head, next: null, commentIds: [], summary: `Derived from the reviewer's final report ${reportFile}; no completion artifact was found at the launcher's path` } : deriveMissingCompletion(step, thread, head, reportNotBefore, reportToken, cwd, usedReports, { listComments });
          if (!done) { error.message += `; no report naming head ${head} was posted since launch`; throw error; }
          append({ event: "completion-artifact-missing", index, step: current, completion, commentIds: done.commentIds });
        }
        if (done.head !== gitHead(cwd) || typeof done.summary !== "string" || !done.summary.trim() || !Array.isArray(done.commentIds) || !done.commentIds.every(Number.isSafeInteger)) throw new Error("Invalid or stale completion artifact");
        if (!(step.next.includes(done.next))) throw new Error("Undeclared transition");
        if (awaiting && done.commentIds.length) throw new Error("A reviewer without GitHub access reported posted comment IDs; its report is posted by the coordinator");
        if (step.role !== "implement" && !awaiting && !done.commentIds.length) throw new Error(NEEDS_POSTED_IDS);
        const posted = [];
        for (const id of done.commentIds) {
          if(automaticJob&&usedReports.has(id))throw new Error('Each automatic reviewer requires distinct report IDs');
          posted.push(await verifyReviewComment(id, thread, done.head, cwd,{notBefore:automaticJob||failedExit?reportNotBefore:undefined}));
          usedReports.add(id);
        }
        if (failedExit && !posted.some((comment) => endsWithToken(comment.body, reportToken))) throw new Error(`no posted comment ${done.commentIds.join(", ")} ends with the launch's report token ${reportToken}`);
      } catch (error) {
        if (failedExit) {
          const failure = exitFailure(current, output, diagnostics);
          error.message = `${failure.message}; its report is not counted: ${error.message}`;
          if (failure.usageLimit) error.usageLimit = failure.usageLimit;
        }
        throw error;
      }
      if (gitStatus(cwd)) throw new Error("Role left uncommitted work");
      runProbeCleanup();
      let pendingReviewers;
      if (step.role === "review") {
        const after = completeReviewAccounting({ completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, finalCorrections }, step, head);
        ({ completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, finalCorrections, pendingReviewers } = after);
      }
      if (step.role !== "review" && completedRound === reviewRoundLimit && done.head !== reviewedHead) finalCorrections = true;
      append({ head:done.head,next:done.next,commentIds:done.commentIds,summary:done.summary,event: "completed", index, step: current, ...(step.role === "review" && step.reviewerId !== undefined ? { reviewerId: step.reviewerId, attempt: step.attempt ?? 1 } : {}), completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, ...(pendingReviewers ? { pendingReviewers } : {}), finalCorrections, ...(failedExit ?? {}) });
      pendingReport = awaiting;
      current = done.next;
    }
    if (pendingReport) append({ event: "report-awaiting-post", ...pendingReport });
    else append({ event: "finished" });
  } catch (error) {
    if (fd !== undefined) {
      try { runProbeCleanup(); }
      catch(journalError){error.message += `; probe cleanup journal write failed: ${journalError.message}`;}
      try { append({ event: "blocked", ...failureDetails(error), ...(typeof error.usageLimit === "string" ? { usageLimit: error.usageLimit } : {}) }); }
      catch(journalError){error.message += `; blocked journal write failed: ${journalError.message}`;}
    }
    throw error;
  } finally {
    try { if (fd !== undefined) fs.closeSync(fd); }
    finally { try { fs.closeSync(owner); } finally { if (!activeChild) fs.unlinkSync(lock); } }
  }
  return { journal, pendingReport, thread };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  useWorktreeTemp();
  if (process.argv[2] === "record-report") {
    try {
      if (process.argv.length !== 6) throw new Error("Usage: node .agents/scripts/agent-handoff.mjs record-report <absolute-journal> <comment-id> <read-back.json>");
      recordCoordinatorReport(process.argv[3], process.argv[4], process.argv[5]);
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else if (process.argv[2] === "read-back") {
    try {
      if (process.argv.length !== 6) throw new Error("Usage: node .agents/scripts/agent-handoff.mjs read-back <absolute-journal> <comment-id> <read-back.json>");
      console.log(JSON.stringify(writeReportReadBack(process.argv[3], process.argv[4], process.argv[5])));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else if (process.argv[2] === "confirm-drained") {
    if (process.argv.length !== 4) { console.error("Usage: node .agents/scripts/agent-handoff.mjs confirm-drained <absolute-journal>"); process.exitCode = 1; }
    else confirmExecutionDrained(process.argv[3]).then((result) => console.log(JSON.stringify(result)), (error) => { console.error(error.message); process.exitCode = 1; });
  } else if (process.argv[2] === "recover-lock") {
    try {
      if (process.argv.length !== 4) throw new Error("Usage: node .agents/scripts/agent-handoff.mjs recover-lock <worktree>");
      const result = recoverHandoffLock(process.argv[3]);
      console.log(JSON.stringify(result));
      if (result.settleError) { console.error(`The lock was recovered, but its launch was not settled: ${result.settleError}`); process.exitCode = 1; }
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else if (process.argv[2] === "settle-launch") {
    try {
      if (process.argv.length !== 4) throw new Error("Usage: node .agents/scripts/agent-handoff.mjs settle-launch <absolute-journal>");
      console.log(JSON.stringify(settleLaunch(process.argv[3])));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else runHandoff(process.argv[2]).then(({ journal, pendingReport, thread }) => {
    if (pendingReport) console.log(`Reviewer report awaiting the coordinator's post: ${pendingReport.report}. Post it verbatim on review thread ${thread.repo}#${thread.number} after one line saying it is posted on the reviewer's behalf and why, read the comment back with node .agents/scripts/agent-handoff.mjs read-back ${journal} <comment-id> <read-back.json> (or, without a gh login, write the comment object your GitHub integration returns, with its id, issue_url and body, to that file), then run: node .agents/scripts/agent-handoff.mjs record-report ${journal} <comment-id> <read-back.json>`);
  }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
