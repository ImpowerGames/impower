// agent-tooling-timeout-ms: 600000
import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runHandoff as actualHandoff, checkReviewRound, completeReviewAccounting, verifyReviewComment, reserveWithinBound, validateReviewRecovery } from "../../scripts/agent-handoff.mjs";
import { removeProbeCheckouts } from "../../scripts/reviewer-probe-cleanup.mjs";
import { readRepos, reviewThread } from "../../repos.mjs";
import { validateCodexReviewer } from "../../scripts/native-reviewer.mjs";
import { installReviewerHooks } from "../../scripts/reviewer-security.mjs";
import { reserveReviewerSlot, releaseReviewerSlot, recoverReviewerSlot, processIdentity, reviewerSlotStatus } from "../../../scripts/reviewer-slots.mjs";
import { goneWithin } from "./fixtures/gone-within.mjs";
const offline = { listComments: () => [] };

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-handoff-"));
console.log(`Scratch repository: ${scratch}`);
const committed = readRepos();
const pinRepos = (cutover) => { const file = path.join(scratch, `repos-${cutover ? "on" : "off"}.json`); fs.writeFileSync(file, JSON.stringify({ ...committed, cutover })); return readRepos(file); };
const OFF = pinRepos(false), ON = pinRepos(true);
const probeCleanup = (directory, options) => removeProbeCheckouts(directory, { ...options, reservationRoot: path.join(scratch, "cleanup-reservations") });
const handoff = (file, options = {}) => actualHandoff(file, { repos: OFF, probeCleanup, ...options });
const runHandoff = (file, options = {}) => handoff(file, {jobRoot:scratch,slotRoot:path.join(scratch,"serial-slots"),...options});
const worktree = path.join(scratch, "repo");
fs.mkdirSync(worktree);
const git = (...args) => execFileSync("git", args, { cwd: worktree, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } });
git("init");
git("commit", "--allow-empty", "-m", "fixture");
const child = path.join(scratch, "child.mjs");
fs.writeFileSync(child, `import fs from "node:fs"; let p=""; for await (const chunk of process.stdin) p+=chunk; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} const file=/Write (.*?) with the editor tool/.exec(p)[1]; const head=/reviewed head=([a-f0-9]+)/.exec(p)[1]; fs.writeFileSync(file, JSON.stringify({head,next:process.argv[2]==="first"?"second":null,commentIds:[],summary:"complete"}));`);
const prompt = path.join(scratch, "prompt.txt");
fs.writeFileSync(prompt, "test fixture");
const config = { worktree, pr: 531, completedReviewRound: 0, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", maxSteps: 2, first: "first", journal: path.join(scratch, "journal.jsonl"), steps: {
  first: { role: "implement", model: "writer-test", executable: process.execPath, args: [child, "first", "--model", "writer-test"], prompt, next: ["second"] },
  second: { role: "implement", model: "writer-test", executable: process.execPath, args: [child, "second", "--model", "writer-test"], prompt, next: [null] },
}};
const file = path.join(scratch, "plan.json");
const write = () => fs.writeFileSync(file, JSON.stringify(config));
for (const limit of [3, 6]) {
  const recovery = { ...config, completedReviewRound: limit, reviewedHead: git("rev-parse", "HEAD").trim(), completedRoundReviews: 1, reviewRoundLimit: limit, ...(limit > 3 ? { extendedReviewAuthorization: "User authorized six rounds" } : {}) };
  assert.throws(() => validateReviewRecovery(recovery), /finalCorrections.*pending serial reviewer/);
  for (const finalCorrections of [false, true]) assert.doesNotThrow(() => validateReviewRecovery({ ...recovery, finalCorrections }), "the explicit persisted boolean is accepted without inventing its value");
}
for (const limit of [3, 6]) {
  const planned = ["ax", "undirected"];
  const recovery = {
    ...config, first: "review", completedReviewRound: limit,
    reviewedHead: git("rev-parse", "HEAD").trim(), completedRoundReviews: 1,
    completedRoundReviewers: { ax: 2 }, plannedRoundReviewers: planned,
    reviewRoundLimit: limit,
    ...(limit > 3 ? { extendedReviewAuthorization: "User authorized six rounds" } : {}),
    steps: { review: { role: "review", round: limit, reviewers: planned, reviewerId: "undirected" } },
  };
  assert.doesNotThrow(() => validateReviewRecovery(recovery), "a pending named serial reviewer does not need an admission-irrelevant correction flag");
  assert.equal(recovery.finalCorrections, undefined, "validation does not invent persisted correction state");
  const counted = {
    ...recovery, completedRoundReviewers: null, plannedRoundReviewers: null,
    steps: { review: { role: "review", round: limit, reviewers: 2 } },
  };
  assert.doesNotThrow(() => validateReviewRecovery(counted), "a count-only pending serial reviewer retains its documented admission semantics");
  assert.throws(() => validateReviewRecovery({ ...counted, completedRoundReviews: 2 }), /finalCorrections/, "a completed count-only round still needs persisted correction state");
  for (const finalCorrections of [false, true]) {
    const explicit = { ...recovery, finalCorrections };
    assert.equal(validateReviewRecovery(explicit), finalCorrections);
    assert.equal(explicit.finalCorrections, finalCorrections, "an explicit persisted correction flag is preserved");
  }
  for (const [label, change] of [
    ["implementation first", (plan) => { plan.steps.review.role = "implement"; }],
    ["another round", (plan) => { plan.steps.review.round--; }],
    ["completed reviewer retry", (plan) => { plan.steps.review.reviewerId = "ax"; plan.steps.review.attempt = 3; }],
    ["unplanned reviewer", (plan) => { plan.steps.review.reviewerId = "other"; }],
    ["changed planned reviewers", (plan) => { plan.steps.review.reviewers = ["ax", "other"]; plan.steps.review.reviewerId = "other"; }],
    ["exhausted round", (plan) => { plan.completedRoundReviewers.undirected = 1; plan.completedRoundReviews = 2; }],
  ]) {
    const invalid = structuredClone(recovery);
    change(invalid);
    assert.throws(() => validateReviewRecovery(invalid), /finalCorrections/, label);
  }
  for (const [label, change, pattern] of [
    ["missing reviewed head", (plan) => { delete plan.reviewedHead; }, /reviewedHead/],
    ["missing completed identities", (plan) => { delete plan.completedRoundReviewers; }, /completedRoundReviewers/],
    ["missing planned identities", (plan) => { delete plan.plannedRoundReviewers; }, /plannedRoundReviewers/],
    ["inconsistent completed count", (plan) => { plan.completedRoundReviews = 2; }, /equal to its number/],
    ["invalid correction flag", (plan) => { plan.finalCorrections = "false"; }, /finalCorrections/],
  ]) {
    const invalid = structuredClone(recovery);
    change(invalid);
    assert.throws(() => validateReviewRecovery(invalid), pattern, label);
  }
}
for (const limit of [1, 2]) {
  const recovery = {
    ...config, first: "review", completedReviewRound: limit, reviewRoundLimit: limit,
    reviewedHead: git("rev-parse", "HEAD").trim(), completedRoundReviews: 1,
    steps: { review: { role: "review", round: limit, reviewers: 2 } },
  };
  assert.throws(() => validateReviewRecovery(recovery), /finalCorrections/, "a short custom cap still requires persisted state");
  assert.equal(validateReviewRecovery({ ...recovery, finalCorrections: false }), false);
  assert.throws(() => validateReviewRecovery({ ...recovery, finalCorrections: true }), /finalCorrections.*round 3/);
  assert.equal(validateReviewRecovery({ ...recovery, reviewRoundLimit: 3 }), false, "below-cap omission still defaults to false");
}
let commentReads = 0, waits = 0;
const prThread = reviewThread({ pr: 554 }, OFF);
await verifyReviewComment(1, prThread, "a".repeat(40), worktree, {
  readComment: () => ++commentReads === 1 ? { issue_url: `https://api.github.com/repos/${OFF.code}/issues/554`, body: "pending" } : { issue_url: `https://api.github.com/repos/${OFF.code}/issues/554`, body: "a".repeat(40) },
  wait: async (ms) => { assert.equal(ms, 1000); waits++; },
});
assert.equal(commentReads, 2, "a transient comment mismatch must be read again");
assert.equal(waits, 1, "a transient comment mismatch waits before retrying");
await assert.rejects(verifyReviewComment(1, prThread, "a".repeat(40), worktree, { readComment: () => ({ issue_url: "wrong", body: "wrong" }), wait: async () => {}, attempts: 2 }), /Comment does not verify/);
{
  const ticketThread = reviewThread({ pr: 554, ticket: 12 }, ON);
  const reads = [];
  const comment = (issue_url) => (thread, id) => { reads.push(`${thread.repo} ${id}`); return { issue_url, body: "a".repeat(40) }; };
  await verifyReviewComment(7, ticketThread, "a".repeat(40), worktree, { readComment: comment(`https://api.github.com/repos/${ON.internal}/issues/12`), attempts: 1 });
  assert.deepEqual(reads, [`${ON.internal} 7`], "the report is read by id from the internal repository");
  await assert.rejects(verifyReviewComment(7, ticketThread, "a".repeat(40), worktree, { readComment: comment(`https://api.github.com/repos/${ON.code}/issues/554`), attempts: 1 }), new RegExp(`does not verify review thread ${ON.internal}#12`), "a report on the public pull request is refused with the switch on");
  await assert.rejects(verifyReviewComment(7, prThread, "a".repeat(40), worktree, { readComment: comment(`https://api.github.com/repos/${ON.internal}/issues/12`), attempts: 1 }), /does not verify/, "a ticket comment does not stand in for a pull request comment with the switch off");
}
const launchMarker = path.join(scratch, "malformed-plan-launched");
const markingChild = path.join(scratch, "marking-child.mjs");
fs.writeFileSync(markingChild, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(launchMarker)}, "launched");`);
const malformed = [
  ["missing pr", (plan) => { delete plan.pr; }, /top-level pr/],
  ["zero pr", (plan) => { plan.pr = 0; }, /top-level pr/],
  ["string pr", (plan) => { plan.pr = "531"; }, /top-level pr/],
  ["missing first", (plan) => { delete plan.first; plan.firstStep = "first"; }, /top-level first/],
  ["empty first", (plan) => { plan.first = ""; }, /top-level first/],
  ["unknown first", (plan) => { plan.first = "frist"; }, /Unknown step: frist/],
  ["step transport", (plan) => { plan.steps.first.transport = "native-codex-jsonl"; }, /Unknown step field transport on step first.*nativeResult.*codex-jsonl/],
  ["unknown step field", (plan) => { plan.steps.second.reviwers = 2; }, /Unknown step field reviwers on step second/],
  ["non-object step", (plan) => { plan.steps.second = null; }, /Step second must be an object/],
  ["execution grant on writer", (plan) => { plan.steps.first.execution = [{ id: "tests", kind: "vitest", package: "packages/sparkdown", files: ["a.test.ts"] }]; }, /execution is only supported on review steps/],
  ["step-level completedReviewRound", (plan) => { delete plan.completedReviewRound; plan.steps.first.completedReviewRound = 0; }, /Move completedReviewRound from step first to the top level/],
  ["ticket before the cutover", (plan) => { plan.ticket = 12; }, /ticket applies once the cutover switch .* is on/],
  ["step-level ticket", (plan) => { plan.steps.first.ticket = 12; }, /Move ticket from step first to the top level/],
  ["switch on without a ticket", () => {}, /Supply ticket, the ImpowerGames\/impower-internal ticket number/, ON],
  ["switch on with a string ticket", (plan) => { plan.ticket = "12"; }, /Supply ticket/, ON],
];
for (const [label, change, message, repos = OFF] of malformed) {
  const plan = structuredClone(config);
  plan.journal = path.join(scratch, `malformed-${label.replaceAll(" ", "-")}.jsonl`);
  for (const step of Object.values(plan.steps)) step.args = [markingChild, "--model", "writer-test"];
  change(plan);
  const planFile = path.join(scratch, `malformed-${label.replaceAll(" ", "-")}.json`);
  fs.writeFileSync(planFile, JSON.stringify(plan));
  await assert.rejects(handoff(planFile, { jobRoot: scratch, slotRoot: path.join(scratch, "serial-slots"), repos }), message, label);
  assert.equal(fs.existsSync(launchMarker), false, `${label} must launch no child`);
  assert.equal(fs.existsSync(plan.journal), false, `${label} must leave no journal to block the corrected plan`);
  assert.equal(fs.existsSync(git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock").trim()), false, `${label} must not take the lock`);
}

{
  const reviewer = path.join(scratch, "awaited-reviewer");
  const state = path.join(scratch, "awaited-state");
  fs.mkdirSync(reviewer);
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(reviewer, "prior.md"), "preserve");
  fs.writeFileSync(path.join(worktree, "exec"), `import fs from "node:fs";import path from "node:path";import {execFileSync} from "node:child_process";let p="";for await(const c of process.stdin)p+=c;if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);}const dir=process.argv[process.argv.indexOf("--cd")+1];execFileSync("git",["clone","--quiet",process.cwd(),path.join(dir,"probe")],{windowsHide:true});fs.writeFileSync(path.join(dir,"report.md"),"report");const head=/reviewed head=([a-f0-9]+)/.exec(p)[1];fs.writeFileSync(/Write (.*?) with the editor tool/.exec(p)[1],JSON.stringify({head,next:null,commentIds:[123],summary:"complete"}));`);
  git("add", "exec");
  git("commit", "-m", "awaited Codex fixture");
  const plan = { ...config, reviewer: "gpt-test", maxSteps: 1, journal: path.join(state, "journal.jsonl"), steps: { first: { role: "review", round: 1, model: "gpt-test", executable: process.execPath, args: ["exec", "--model", "gpt-test", "--cd", reviewer, "--output-last-message", path.join(reviewer, "report.md")], permissions: { cwd: reviewer }, prompt, next: [null] } } };
  const planFile = path.join(state, "plan.json");
  fs.writeFileSync(planFile, JSON.stringify(plan));
  const originalExec = childProcess.execFileSync;
  childProcess.execFileSync = (exe, args, options) => exe === "gh" && args[0] !== "pr" ? JSON.stringify({ issue_url: reviewThread(plan, OFF).issueUrl, body: git("rev-parse", "HEAD").trim(), created_at: new Date().toISOString() }) : originalExec(exe, args, options);
  syncBuiltinESMExports();
  const blockedReviewer = path.join(scratch, "blocked-cleanup-reviewer");
  fs.mkdirSync(blockedReviewer);
  const blocked = structuredClone(plan);
  blocked.journal = path.join(state, "blocked-cleanup.jsonl");
  blocked.steps.first.permissions.cwd = blockedReviewer;
  blocked.steps.first.args = blocked.steps.first.args.map((arg) => arg.replace(reviewer, blockedReviewer));
  const blockedFile = path.join(state, "blocked-cleanup.json");
  fs.writeFileSync(blockedFile, JSON.stringify(blocked));
  const printed = [], log = console.log;
  try {
    await runHandoff(planFile);
    console.log = (line) => { printed.push(line); };
    await runHandoff(blockedFile, { probeCleanup: () => { throw new Error("fixture: guard still held"); } });
  }
  finally { console.log = log; childProcess.execFileSync = originalExec; syncBuiltinESMExports(); }
  const failed = fs.readFileSync(blocked.journal, "utf8").trim().split("\n").map(JSON.parse).find((row) => row.event === "probe-cleanup-failed");
  assert.ok(failed.recoveryCommand.includes(path.basename(blocked.journal)), "the journal row names the cleanup command");
  assert.ok(printed.some((line) => line.includes(failed.recoveryCommand) && line.includes(blockedReviewer)), "stdout names the directory left behind and the command that removes it");
  const rows = fs.readFileSync(plan.journal, "utf8").trim().split("\n").map(JSON.parse);
  const launching = rows.find((row) => row.event === "launching");
  assert.equal(launching.reviewerDirectory, reviewer, "awaited Codex records its reviewer directory");
  assert.deepEqual(launching.reviewerHad, ["prior.md"], "awaited Codex records pre-launch contents");
  assert.equal(fs.existsSync(path.join(reviewer, "probe")), false, "the exited reviewer's clone is removed");
  assert.equal(fs.readFileSync(path.join(reviewer, "prior.md"), "utf8"), "preserve");
  assert.equal(fs.readFileSync(path.join(reviewer, "report.md"), "utf8"), "report");
  assert.ok(rows.findIndex((row) => row.event === "exited") < rows.findIndex((row) => row.event === "probe-checkouts-removed"), "cleanup follows confirmed exit");
}

{
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-handoff-outside-"));
  console.log(`Outside-root directory: ${outsideDir}`);
  const cases = [
    ["plan file", (plan) => plan, path.join(outsideDir, "plan.json"), /plan file/],
    ["journal", (plan) => { plan.journal = path.join(outsideDir, "journal.jsonl"); }, path.join(scratch, "outside-journal.json"), /journal .*impower-handoff-outside-/],
    ["prompt", (plan) => { plan.steps.second.prompt = path.join(outsideDir, "prompt.txt"); }, path.join(scratch, "outside-prompt.json"), /step second prompt/],
    ["reviewer directory", (plan) => { plan.steps.second.permissions = { cwd: path.join(outsideDir, "reviewer-a-1") }; }, path.join(scratch, "outside-reviewer.json"), /step second reviewer directory/],
  ];
  const link = path.join(scratch, "linked-out");
  fs.symlinkSync(outsideDir, link, "junction");
  cases.push(["journal through a junction", (plan) => { plan.journal = path.join(link, "journal.jsonl"); }, path.join(scratch, "junction-journal.json"), /journal .*linked-out/]);
  for (const [label, change, planFile, message] of cases) {
    const plan = structuredClone(config);
    plan.journal = path.join(scratch, `outside-${label.replaceAll(" ", "-")}.jsonl`);
    for (const step of Object.values(plan.steps)) step.args = [markingChild, "--model", "writer-test"];
    change(plan);
    fs.writeFileSync(planFile, JSON.stringify(plan));
    await assert.rejects(runHandoff(planFile), (error) => { assert.match(error.message, /Review job paths must lie under/, label); assert.match(error.message, message, label); return true; });
    assert.equal(fs.existsSync(launchMarker), false, `${label} outside the root must launch no child`);
    assert.equal(fs.existsSync(plan.journal), false, `${label} outside the root must leave no journal`);
    assert.equal(fs.existsSync(git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock").trim()), false, `${label} outside the root must not take the lock`);
  }
  try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
  const unseamed = structuredClone(config);
  unseamed.journal = path.join(scratch, "unseamed.jsonl");
  const unseamedFile = path.join(scratch, "unseamed.json");
  fs.writeFileSync(unseamedFile, JSON.stringify(unseamed));
  await assert.rejects(handoff(unseamedFile, { slotRoot: path.join(scratch, "serial-slots") }), (error) => error.message.includes(`under ${path.join(fs.realpathSync.native(scratch), "repo.review-jobs")} `));
  assert.equal(fs.existsSync(unseamed.journal), false, "the default root refuses a scratch plan before writing its journal");
}

const codexDir = path.join(scratch, "codex-private");
fs.mkdirSync(codexDir);
const codexPermissions = { sandbox: "workspace-write", approvalPolicy: "never", networkAccess: true, artifactWrites: "handoff-directory", cwd: codexDir };
const codexPlan = { reviewer: "gpt-test", worktree, jobDir: path.join(scratch, "codex-job") };
const codexReport = path.join(codexDir, "report.md");
assert.throws(() => validateCodexReviewer({ args: ["exec", "--cd", codexDir, "--output-last-message", codexReport, "-"], permissions: codexPermissions }, codexPlan), (error) => {
  for (const flag of ['-c windows.sandbox="elevated"', "--ignore-user-config", "--ignore-rules", "--strict-config", "--json", "--skip-git-repo-check", '-c model_provider="openai"', "-c sandbox_workspace_write.writable_roots=[]", "--disable multi_agent;", "--disable multi_agent_v2", "--model gpt-test", "step effort", "model_reasoning_effort", "--sandbox workspace-write", '-c approval_policy="never"', "-c sandbox_workspace_write.network_access=true"]) assert.ok(error.message.includes(flag), `subset array refusal must name ${flag}: ${error.message}`);
  return true;
});
const fullCodexArgs = ["exec", "-c", 'approval_policy="never"', "--sandbox", "workspace-write", "-c", 'windows.sandbox="elevated"', "-c", "sandbox_workspace_write.network_access=true", "-c", 'model_provider="openai"', "-c", "sandbox_workspace_write.writable_roots=[]", "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true", "-c", "sandbox_workspace_write.exclude_slash_tmp=true", "--cd", codexDir, "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--strict-config", "--json", "--disable", "multi_agent", "--disable", "multi_agent_v2", "--output-last-message", codexReport, "-"];
assert.throws(() => validateCodexReviewer({ args: fullCodexArgs, permissions: codexPermissions }, codexPlan), (error) => {
  assert.match(error.message, /supply: --model gpt-test; step effort .*; -c model_reasoning_effort="<step effort>"$/, "an explicit route without model and effort must name all three");
  return true;
});
assert.throws(() => validateCodexReviewer({ args: ["exec", "--model", "gpt-test", "-c", 'model_reasoning_effort="high"', ...fullCodexArgs.slice(1)], effort: "high", permissions: codexPermissions }, codexPlan), (error) => {
  assert.doesNotMatch(error.message, /supply:/, "a complete array passes the argument preflight");
  return true;
}, "the scratch job directory is not a verified sandbox store, so a later check still refuses");

const codexHome = path.join(scratch, "codex-home");
fs.mkdirSync(codexHome);
fs.writeFileSync(path.join(codexHome, "auth.json"), "{}");
const fullAccessArgs = ["exec", "--model", "gpt-test", "-c", 'model_reasoning_effort="high"', "-c", 'approval_policy="never"', "--sandbox", "danger-full-access", "-c", 'model_provider="openai"', "--cd", codexDir, "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--strict-config", "--json", "--disable", "multi_agent", "--disable", "multi_agent_v2", "--dangerously-bypass-hook-trust", "--output-last-message", codexReport, "-"];
const fullAccessPermissions = { sandbox: "danger-full-access", approvalPolicy: "never", networkAccess: true, artifactWrites: "handoff-directory", cwd: codexDir, codexHome };
assert.doesNotThrow(() => validateCodexReviewer({ args: fullAccessArgs, effort: "high", permissions: fullAccessPermissions }, codexPlan), "the documented full-access grammar is accepted");
{
  const round = path.join(scratch, "pr-531", "round-1");
  const state = path.join(round, "launch-a");
  const reviewer = path.join(round, "reviewer-a-1");
  fs.mkdirSync(state, { recursive: true });
  fs.mkdirSync(reviewer);
  const argsFor = (dir) => fullAccessArgs.map((arg) => arg === codexDir ? dir : arg === codexReport ? path.join(dir, "report.md") : arg);
  const stepFor = (dir) => ({ role: "review", model: "gpt-test", executable: process.execPath, args: argsFor(dir), prompt, next: [null], round: 1, reviewers: 2, nativeResult: "codex-jsonl", effort: "high", permissions: { ...fullAccessPermissions, cwd: dir } });
  assert.doesNotThrow(() => validateCodexReviewer(stepFor(reviewer), { reviewer: "gpt-test", worktree, jobDir: state }), "supported sibling state/reviewer layout passes");
  const physicalState = path.join(round, "physical-state");
  const linkedState = path.join(round, "linked-reviewer");
  fs.mkdirSync(physicalState);
  fs.symlinkSync(physicalState, linkedState, "junction");
  assert.throws(() => validateCodexReviewer(stepFor(linkedState), { reviewer: "gpt-test", worktree, jobDir: physicalState }), /supervisor state.*physical-state.*sibling/i, "physical aliases cannot evade state/reviewer isolation");
  assert.throws(() => validateCodexReviewer(stepFor(physicalState), { reviewer: "gpt-test", worktree, jobDir: linkedState }), /supervisor state.*physical-state.*sibling/i, "an aliased supervisor directory is resolved too");
  const occupied = path.join(round, "occupied");
  fs.mkdirSync(occupied);
  fs.writeFileSync(path.join(occupied, "prior-report.md"), "preserve");
  assert.doesNotThrow(() => validateCodexReviewer(stepFor(occupied), { reviewer: "gpt-test", worktree, jobDir: state }), "existing supervisor-authored artifacts remain supported");
  fs.writeFileSync(path.join(occupied, "report.md"), "existing final report");
  const refused = [
    ["nested-state", reviewer, path.join(round, "journal.jsonl"), /supervisor state.*reviewer-a-1.*round-1.*sibling/i],
    ["missing-dir", path.join(round, "missing"), path.join(state, "missing.jsonl"), /Reviewer directory.*missing.*create.*empty/i],
    ["existing-report", occupied, path.join(state, "occupied.jsonl"), /fresh final report/i],
  ];
  const failures = [];
  for (const [name, dir, journal, expected] of refused) {
    const plan = { ...config, reviewer: "gpt-test", journal, maxSteps: 1, steps: { first: stepFor(dir) } };
    const planFile = path.join(state, `${name}.json`);
    fs.writeFileSync(planFile, JSON.stringify(plan));
    try { await assert.rejects(runHandoff(planFile), expected, name); }
    catch (error) { failures.push(`${name}: ${error.message}`); }
    assert.equal(fs.existsSync(journal), false, `${name}: no journal before input admission`);
    assert.equal(fs.existsSync(git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock").trim()), false, `${name}: no lock before input admission`);
  }
  assert.equal(fs.readFileSync(path.join(occupied, "prior-report.md"), "utf8"), "preserve");
  assert.deepEqual(failures, [], "review layout must fail actionably before any native process probe or launch");
}
assert.throws(() => validateCodexReviewer({ args: [...fullAccessArgs.filter((arg) => arg !== "--dangerously-bypass-hook-trust").slice(0, -1), "-c", 'windows.sandbox="elevated"', "-"], effort: "high", permissions: { ...fullAccessPermissions, codexHome: undefined, sandboxStateHome: codexHome } }, codexPlan), (error) => {
  for (const problem of ["--dangerously-bypass-hook-trust", "no -c windows.sandbox", "no step permissions.sandboxStateHome", "step permissions.codexHome"]) assert.ok(error.message.includes(problem), `partial full-access refusal must name ${problem}: ${error.message}`);
  return true;
});
assert.throws(() => validateCodexReviewer({ args: fullAccessArgs, effort: "high", permissions: { ...fullAccessPermissions, sandbox: "workspace-write" } }, codexPlan), /step permissions.sandbox "danger-full-access"/, "declared permissions must match the full-access argument");
assert.throws(() => validateCodexReviewer({ args: ["exec", "--model", "gpt-test", "-c", 'model_reasoning_effort="high"', ...fullCodexArgs.slice(1, -1), "--dangerously-bypass-hook-trust", "-"], effort: "high", permissions: codexPermissions }, codexPlan), /no --dangerously-bypass-hook-trust/, "the sandboxed grammar stays exact");
assert.throws(() => validateCodexReviewer({ args: fullAccessArgs, effort: "high", permissions: { ...fullAccessPermissions, codexHome: codexDir } }, codexPlan), /credentials must be separate/, "the copied authentication home is separate from the reviewer directory");

{
  const home = fs.mkdtempSync(path.join(scratch, "hook-home-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "impower-hook-cwd-"));
  console.log(`Reviewer hook working directory: ${outside}`);
  const hooks = JSON.parse(fs.readFileSync(installReviewerHooks(home), "utf8")).hooks.PreToolUse;
  assert.equal(hooks.length, 1);
  assert.equal(new RegExp(hooks[0].matcher).test("Bash") && new RegExp(hooks[0].matcher).test("apply_patch"), true);
  const sessionId = `reviewer-hook-test-${process.pid}-${Date.now()}`;
  const runHook = (hook, command) => {
    const payload = JSON.stringify({ session_id: sessionId, hook_event_name: "PreToolUse", tool_name: "Bash", cwd: outside, tool_input: { command } });
    const [shell, args] = process.platform === "win32" ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", hook.commandWindows]] : ["sh", ["-c", hook.command]];
    try { return { status: 0, stdout: execFileSync(shell, args, { cwd: outside, input: payload, encoding: "utf8", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }), stderr: "" }; }
    catch (error) { return { status: error.status, stdout: error.stdout ?? "", stderr: error.stderr ?? "" }; }
  };
  for (const command of ["npx vitest run", "git stash push -m probe", "gh issue create --title probe --body probe"]) {
    const result = runHook(hooks[0].hooks[0], command);
    assert.equal(result.status, 0, `${command}: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, "deny", `the reviewer hook refuses ${command}`);
  }
  const ordinary = runHook(hooks[0].hooks[0], "git status");
  assert.equal(ordinary.status, 0, `an ordinary command passes the reviewer hook: ${ordinary.stderr}`);
  assert.equal(ordinary.stdout.trim(), "", "an ordinary command draws no decision");
  const literalDir = fs.mkdtempSync(path.join(scratch, "hook-literal-"));
  const literalEntry = path.join(literalDir, "$HOME o'k ’q", "policy.mjs");
  fs.mkdirSync(path.dirname(literalEntry));
  fs.writeFileSync(literalEntry, `process.stdout.write(JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "literal policy" } }));`);
  const decoyDir = path.join(literalDir, `${os.homedir()} o'k ’q`);
  if (!fs.existsSync(decoyDir)) try { fs.mkdirSync(decoyDir, { recursive: true }); fs.writeFileSync(path.join(decoyDir, "policy.mjs"), ""); } catch {}
  const literalHook = JSON.parse(fs.readFileSync(installReviewerHooks(fs.mkdtempSync(path.join(scratch, "hook-literal-home-")), { entry: literalEntry }), "utf8")).hooks.PreToolUse[0].hooks[0];
  const literal = runHook(literalHook, "git status");
  assert.equal(literal.status, 0, `the literal policy path runs: ${literal.stderr}`);
  assert.equal(JSON.parse(literal.stdout).hookSpecificOutput.permissionDecisionReason, "literal policy", "the hook runs the policy at its literal path, not an expanded one");
  const brokenHome = fs.mkdtempSync(path.join(scratch, "hook-broken-"));
  const broken = path.join(scratch, "broken-hook.mjs");
  fs.writeFileSync(broken, "process.exit(1);");
  const brokenHook = JSON.parse(fs.readFileSync(installReviewerHooks(brokenHome, { entry: broken }), "utf8")).hooks.PreToolUse[0].hooks[0];
  assert.equal(runHook(brokenHook, "git status").status, 2, "a failing hook exits 2, which blocks the tool call");
  assert.throws(() => installReviewerHooks(fs.mkdtempSync(path.join(scratch, "hook-missing-")), { entry: path.join(scratch, "absent.mjs") }), /entry point missing/);
  fs.rmSync(outside, { recursive: true });
  console.log("PASS: the full-access Codex grammar is exact, and its installed hooks refuse raw vitest, git stash and untyped issues outside a checkout and fail closed");
}

write(); await runHandoff(file);
const rows = fs.readFileSync(config.journal, "utf8").trim().split("\n").map(JSON.parse);
assert.equal(rows.at(-1).event, "finished");
assert.ok(rows.findIndex((r) => r.event === "exited") < rows.findIndex((r) => r.index === 1), "second child must launch after first exits");
await assert.rejects(runHandoff(file), /Journal exists/);
config.journal = path.join(scratch, "second.jsonl");
config.steps.first.next = [null];
write(); await assert.rejects(runHandoff(file), /Undeclared transition/);
config.journal = path.join(scratch, "third.jsonl");
config.writer = config.reviewer;
write(); await assert.rejects(runHandoff(file), /distinct/);
config.journal = path.join(scratch, "effort-qualified-same-route.jsonl");
config.writer = config.reviewer + "[medium]";
write(); await assert.rejects(runHandoff(file), /distinct/, "an effort suffix must not disguise the same configured route");
config.writer = "writer-test";
const lock = git("rev-parse", "--path-format=absolute", "--git-path", "agent-handoff.lock").trim();
fs.writeFileSync(lock, "active coordinator");
write(); await assert.rejects(runHandoff(file), /EEXIST/);
fs.unlinkSync(lock);
config.journal = path.join(scratch, "invalid\0journal.jsonl");
write(); await assert.rejects(runHandoff(file));
assert.equal(fs.existsSync(lock), false, "journal initialization failure must release the acquired lock");
config.journal = path.join(scratch, "recovered.jsonl");
config.steps.first.next = ["second"];
write(); await runHandoff(file);
config.journal = path.join(scratch, "review.jsonl");
config.steps.first.role = "review";
config.steps.first.round = 1;
config.steps.first.model = "reviewer-test";
config.steps.first.args = [child, "first", "--model", "reviewer-test"];
config.steps.first.next = ["second"];
write(); await assert.rejects(runHandoff(file), /posted comment IDs/);
assert.doesNotThrow(() => checkReviewRound(3, 2, false), "round 3 remains available");
assert.doesNotThrow(() => checkReviewRound(3, 3, false), "serial lenses share a round");
assert.throws(() => checkReviewRound(4, 3, false), /1..3/, "round 4 must not launch automatically");
assert.doesNotThrow(() => checkReviewRound(4, 3, false, 4), "an explicitly authorized fourth round is available");
assert.throws(() => checkReviewRound(3, 3, true), /no automatic review/);
assert.throws(() => checkReviewRound(1, 3, false), /preserve/);
assert.throws(() => checkReviewRound(3, 1, false), /skip/);
config.journal = path.join(scratch, "final-corrections.jsonl");
config.completedReviewRound = 3;
config.reviewedHead = git("rev-parse", "HEAD").trim();
config.finalCorrections = true;
config.steps.first.round = 3;
write(); await assert.rejects(runHandoff(file), /no automatic review/);
assert.ok(!fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'), "recovery after final corrections must stop before spawning");
config.journal = path.join(scratch, "missing-extended-authorization.jsonl");
config.reviewRoundLimit = 4;
config.steps.first.round = 4;
write(); await assert.rejects(runHandoff(file, offline), /extendedReviewAuthorization/);
assert.equal(fs.existsSync(config.journal), false, "an extension without explicit authorization must fail before launch");
config.journal = path.join(scratch, "authorized-fourth-round.jsonl");
config.extendedReviewAuthorization = "User explicitly requested a fourth review round.";
write(); await assert.rejects(runHandoff(file, offline), /posted comment IDs/, "an authorized fourth-round lens launches before its empty fixture report is rejected");
assert.ok(fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'));
config.journal = path.join(scratch, "uncovered-fourth-round.jsonl");
const repairBlock = (thread) => [{ id: 7, created_at: "2026-12-08T00:00:00Z", issue_url: thread.issueUrl, body: `<!-- orchestrate-issues-checkpoint\n${JSON.stringify({ id: "rep00003", kind: "repair", round: 3 })}\n-->` }];
write(); await assert.rejects(runHandoff(file, { listComments: repairBlock }), /Round 4 would launch .* the latest, rep00003 in comment 7, is repair, not an extension/);
assert.equal(fs.existsSync(config.journal), false, "a coordinated fourth round without a published extension must fail before launch");
{
  const asked = [];
  const coordinated = (thread) => { asked.push(thread.number); return { ticket: thread.number, issue: 2731, comment: 99 }; };
  config.journal = path.join(scratch, "coordinated-fourth-round-no-decision.jsonl");
  config.ticket = 3546;
  write(); await assert.rejects(runHandoff(file, { repos: ON, listComments: () => [], readCoordination: coordinated }), /Round 4 would launch for ticket #3546, which the orchestrate-issues run of issue #2731 coordinates \(its status comment 99 lists the ticket\), and the review thread carries no checkpoint decision.*decide --kind extend/, "a coordinated ticket's fourth round with no decision on its thread is refused, whatever the free-text authorization says");
  assert.equal(fs.existsSync(config.journal), false, "the coordinated refusal comes before any journal");
  assert.deepEqual(asked, [3546], "the launcher asks whether the review thread's ticket is coordinated");
  delete config.ticket;
  config.journal = path.join(scratch, "stand-alone-fourth-round.jsonl");
  write(); await assert.rejects(runHandoff(file, { listComments: () => [], readCoordination: coordinated }), /posted comment IDs/, "with the cutover switch off there is no ticket to look up and the user's own authorization governs");
  assert.deepEqual(asked, [3546], "no coordination lookup runs without a ticket thread");
}
{
  const jobDir = path.join(scratch, `pr-${config.pr}`, "round-2", "launch-undirected-1");
  fs.mkdirSync(jobDir, { recursive: true });
  const head = git("rev-parse", "HEAD").trim();
  const planned = ["boundaries", "undirected"];
  fs.writeFileSync(path.join(jobDir, "journal.jsonl"), [
    { event: "coordinator", time: "2026-12-01T00:00:00.000Z" },
    { event: "launching", index: 0, step: "boundaries", role: "review", round: 2, reviewerId: "boundaries", attempt: 1, plannedReviewers: planned, time: "2026-12-01T00:00:01.000Z", reportToken: "handoff-report-fixture" },
    { event: "running", index: 0, head, time: "2026-12-01T00:00:02.000Z" },
    { event: "exited", index: 0, code: 0, time: "2026-12-01T00:00:03.000Z" },
    { event: "completed", index: 0, step: "boundaries", reviewerId: "boundaries", attempt: 1, completedRound: 2, reviewedHead: head, completedRoundReviews: 1, completedRoundReviewers: { boundaries: 1 }, plannedRoundReviewers: planned, pendingReviewers: ["undirected"], finalCorrections: false, time: "2026-12-01T00:00:04.000Z" },
    { event: "finished", time: "2026-12-01T00:00:05.000Z" },
  ].map((row) => JSON.stringify(row)).join("\n") + "\n");
  const saved = structuredClone(config);
  Object.assign(config, { journal: path.join(scratch, "serial-second-reviewer-round-one.jsonl"), completedReviewRound: 1, reviewedHead: head, completedRoundReviews: 1, completedRoundReviewers: { boundaries: 1 }, plannedRoundReviewers: planned, finalCorrections: false });
  delete config.reviewRoundLimit; delete config.extendedReviewAuthorization;
  config.steps.first = { ...config.steps.first, round: 2, reviewers: planned, reviewerId: "undirected" };
  write(); await assert.rejects(runHandoff(file, offline), /completedReviewRound 1 is below round 2, which already has a reviewer completion; carry completedReviewRound 2, .*completedRoundReviewers \{"boundaries":1\}.*journal\.jsonl; completedReviewRound is the latest completed row's completedRound, even while that round still plans a reviewer/, "a serial reviewer's plan that carries the round's record under an earlier completedReviewRound is refused before launch");
  assert.equal(fs.existsSync(config.journal), false, "the recovery refusal comes before any journal");
  config.completedReviewRound = 2;
  config.completedRoundReviewers = { undirected: 1 };
  write(); await assert.rejects(runHandoff(file, offline), /completedRoundReviewers drops boundaries attempt 1 of round 2/, "a plan cannot drop a recorded reviewer's completion");
  {
    const named = { step: config.steps.first, reviews: config.completedRoundReviews, reviewers: config.completedRoundReviewers, planned: config.plannedRoundReviewers };
    delete config.completedRoundReviews; delete config.completedRoundReviewers; delete config.plannedRoundReviewers;
    config.steps.first = { ...named.step, reviewers: 2 }; delete config.steps.first.reviewerId;
    write(); await assert.rejects(runHandoff(file, offline), /completedRoundReviews \(omitted\) is below the 1 completed reviewers of round 2; carry/, "an unnamed plan continuing the round cannot omit the round's recorded completions");
    assert.equal(fs.existsSync(config.journal), false, "the omission refusal comes before any journal");
    Object.assign(config, { completedRoundReviews: named.reviews, plannedRoundReviewers: named.planned }); config.steps.first = named.step;
  }
  config.completedRoundReviewers = { boundaries: 1 };
  config.journal = path.join(scratch, "serial-second-reviewer-carried.jsonl");
  write(); await assert.rejects(runHandoff(file, offline), /posted comment IDs/, "the plan carrying the journal's round launches the pending serial reviewer");
  fs.rmSync(path.join(scratch, `pr-${config.pr}`), { recursive: true, force: true });
  for (const key of Object.keys(config)) delete config[key];
  Object.assign(config, saved);
}
{
  const named = path.join(scratch, "prompt-named-reviewer.txt");
  fs.writeFileSync(named, "The writer model is `writer-test`; the reviewer model is `gpt-6.1-sol`. Review using these configured models.");
  const original = config.steps.first.prompt;
  config.steps.first.prompt = named;
  config.journal = path.join(scratch, "prompt-names-other-reviewer.jsonl");
  write(); await assert.rejects(runHandoff(file, offline), /Step first's prompt names reviewer gpt-6\.1-sol, but this plan launches reviewer-test; rebuild the prompt/, "a prompt naming another reviewer than the launched route is refused");
  assert.equal(fs.existsSync(config.journal), false, "the reviewer-name refusal comes before any journal");
  fs.writeFileSync(named, "The writer model is `writer-test`; the reviewer model is `reviewer-test`. Review using these configured models.");
  config.journal = path.join(scratch, "prompt-names-launched-reviewer.jsonl");
  write(); await assert.rejects(runHandoff(file, offline), /posted comment IDs/, "a prompt naming the launched reviewer launches");
  config.steps.first.prompt = original;
}
config.journal = path.join(scratch, "after-admission-checks.jsonl");
delete config.reviewRoundLimit;
delete config.extendedReviewAuthorization;
config.steps.first.round = 3;
config.journal = path.join(scratch, "pending-third-lens.jsonl");
config.finalCorrections = false;
write(); await assert.rejects(runHandoff(file), /posted comment IDs/, "a pending third-round lens must launch before its fixture's empty report is rejected");
assert.ok(fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'));
config.journal = path.join(scratch, "changed-third-round-head.jsonl");
git("commit", "--allow-empty", "-m", "correction after review");
write(); await assert.rejects(runHandoff(file), /same round requires the recorded reviewed head/);
assert.ok(!fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'));
config.completedRoundReviews = 1;
config.steps.first.reviewers = 2;
for (const finalCorrections of [false, true]) {
  config.finalCorrections = finalCorrections;
  config.journal = path.join(scratch, `planned-reviewer-after-correction-${finalCorrections}.jsonl`);
  write(); await assert.rejects(runHandoff(file), /posted comment IDs/, "a planned reviewer must launch on the corrected head before its fixture's empty report is rejected");
  assert.ok(fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'));
}
config.completedRoundReviews = 2;
config.journal = path.join(scratch, "spent-reviewers-final-corrections.jsonl");
write(); await assert.rejects(runHandoff(file), /no automatic review/);
config.finalCorrections = false;
config.journal = path.join(scratch, "spent-reviewers-changed-head.jsonl");
write(); await assert.rejects(runHandoff(file), /same round requires the recorded reviewed head/);
assert.ok(!fs.readFileSync(config.journal, "utf8").includes('"event":"launching"'));
config.steps.first.reviewers = 4;
config.journal = path.join(scratch, "oversized-reviewer-count.jsonl");
write(); await assert.rejects(runHandoff(file), /planned reviewer count/);
delete config.steps.first.reviewers;
config.completedRoundReviews = 0;
write(); await assert.rejects(runHandoff(file), /completedRoundReviews/);
assert.equal(fs.existsSync(config.journal), false);
delete config.completedRoundReviews;
config.journal = path.join(scratch, "missing-recovery-state.jsonl");
delete config.finalCorrections;
write(); await assert.rejects(runHandoff(file), /finalCorrections/);
assert.equal(fs.existsSync(config.journal), false);
config.finalCorrections = false;
config.journal = path.join(scratch, "missing-reviewed-head.jsonl");
delete config.reviewedHead;
write(); await assert.rejects(runHandoff(file), /Supply reviewedHead/);
assert.equal(fs.existsSync(config.journal), false);

{
  fs.writeFileSync(path.join(worktree, ".gitignore"), "node_modules\n");
  git("add", ".gitignore");
  git("commit", "-m", "ignore the install");
  const packages = path.join(scratch, "install-packages");
  for (const name of ["sparkdown", "elsewhere"]) fs.mkdirSync(path.join(packages, name), { recursive: true });
  fs.mkdirSync(path.join(worktree, "node_modules", "@impower"), { recursive: true });
  fs.mkdirSync(path.join(worktree, "node_modules", ".bin"));
  fs.writeFileSync(path.join(worktree, "node_modules", ".bin", "vitest"), "");
  const link = path.join(worktree, "node_modules", "@impower", "sparkdown");
  fs.symlinkSync(path.join(packages, "sparkdown"), link, "junction");
  const damagingChild = path.join(scratch, "damaging-reviewer.mjs");
  fs.writeFileSync(damagingChild, `import fs from "node:fs"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} fs.unlinkSync(${JSON.stringify(link)}); fs.symlinkSync(${JSON.stringify(path.join(packages, "elsewhere"))}, ${JSON.stringify(link)}, "junction"); fs.rmSync(${JSON.stringify(path.join(worktree, "node_modules", ".bin", "vitest"))}); const head=/reviewed head=([a-f0-9]+)/.exec(p)[1]; fs.writeFileSync(/Write (.*?) with the editor tool/.exec(p)[1], JSON.stringify({head,next:"second",commentIds:[],summary:"nothing changed"}));`);
  const damaged = { ...structuredClone(config), completedReviewRound: 0, finalCorrections: false, journal: path.join(scratch, "damaged-install.jsonl"), steps: {
    first: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [damagingChild, "--model", "reviewer-test"], prompt, next: ["second"] },
    second: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [markingChild, "--model", "reviewer-test"], prompt, next: [null] },
  } };
  delete damaged.reviewedHead;
  fs.writeFileSync(file, JSON.stringify(damaged));
  await assert.rejects(runHandoff(file), (error) => /Review changed the reviewed install/.test(error.message) && error.message.includes(`@impower/sparkdown resolves to ${fs.realpathSync.native(path.join(packages, "elsewhere"))}`) && error.message.includes("node_modules/.bin removed 1 (vitest)"));
  assert.equal(fs.existsSync(launchMarker), false, "the next reviewer must not start on a damaged install");
  const blocked = fs.readFileSync(damaged.journal, "utf8").trim().split("\n").map(JSON.parse).at(-1);
  assert.equal(blocked.event, "blocked");
  assert.match(blocked.reason, /@impower\/sparkdown/);
  const cli = fileURLToPath(new URL("../../scripts/reviewed-install.mjs", import.meta.url));
  const snapshot = path.join(scratch, "install-snapshot.json");
  execFileSync(process.execPath, [cli, "snapshot", worktree, snapshot], { windowsHide: true });
  assert.match(execFileSync(process.execPath, [cli, "compare", worktree, snapshot], { encoding: "utf8", windowsHide: true }), /Reviewed install unchanged/);
  fs.unlinkSync(link);
  fs.symlinkSync(path.join(packages, "sparkdown"), link, "junction");
  assert.throws(() => execFileSync(process.execPath, [cli, "compare", worktree, snapshot], { encoding: "utf8", windowsHide: true, stdio: "pipe" }), (error) => error.status === 1 && error.stdout.includes(`@impower/sparkdown resolves to ${fs.realpathSync.native(path.join(packages, "sparkdown"))}`));
  fs.unlinkSync(link);
  fs.rmSync(path.join(worktree, "node_modules"), { recursive: true });
}

const lifecycleChild = path.join(scratch, "round-lifecycle.mjs");
fs.writeFileSync(lifecycleChild, `import fs from "node:fs"; import {execFileSync} from "node:child_process"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} const role=/role=(\\w+)/.exec(p)[1]; if(role==="implement" && process.argv[2]!=="noop")execFileSync("git",["-c","user.name=test","-c","user.email=test@example.invalid","commit","--allow-empty","-m","verified correction"],{windowsHide:true}); const head=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",windowsHide:true}).trim(); fs.writeFileSync(/Write (.*?) with the editor tool/.exec(p)[1],JSON.stringify({head,next:role==="implement"?"review":process.argv[2]==="first-review"?"next-review":null,commentIds:role==="review"?[123]:[],summary:"fixture completed"}));`);
const lifecycle = { ...config, pr:531, first:"review", maxSteps:2, reviewedHead:git("rev-parse","HEAD").trim(), journal:path.join(scratch,"completed-third.jsonl"), steps:{
  review:{role:"review",round:3,model:"reviewer-test",executable:process.execPath,args:[lifecycleChild,"--model","reviewer-test"],prompt,next:[null]},
  implement:{role:"implement",model:"writer-test",executable:process.execPath,args:[lifecycleChild,"--model","writer-test"],prompt,next:["review"]},
}};
const originalExec = childProcess.execFileSync;
try {
  childProcess.execFileSync = (exe, args, options) => exe === "gh" && args[0] !== "pr"
    ? JSON.stringify({issue_url:"https://api.github.com/repos/ImpowerGames/impower/issues/531",body:git("rev-parse","HEAD").trim()})
    : originalExec(exe,args,options);
  syncBuiltinESMExports();
  const freshCycle={...lifecycle,completedReviewRound:0,reviewedHead:null,finalCorrections:false,journal:path.join(scratch,"fresh-two-reviewers.jsonl"),steps:{
    review:{...lifecycle.steps.review,round:1,args:[lifecycleChild,"first-review","--model","reviewer-test"],next:["next-review"]},
    "next-review":{...lifecycle.steps.review,round:1},
  }};
  fs.writeFileSync(file,JSON.stringify(freshCycle)); await runHandoff(file);
  const freshRows=fs.readFileSync(freshCycle.journal,"utf8").trim().split("\n").map(JSON.parse);
  const freshCompleted=freshRows.filter(row=>row.event==="completed");
  assert.equal(freshCompleted.length,2,"a fresh cycle completes both same-round reviewers");
  assert.ok(freshCompleted.every(row=>row.completedRound===1 && row.reviewedHead===lifecycle.reviewedHead),"the first review records the head needed by the second");
  fs.writeFileSync(file,JSON.stringify(lifecycle)); await runHandoff(file);
  const completed=fs.readFileSync(lifecycle.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="completed");
  assert.equal(completed.completedRound,3);
  assert.equal(completed.reviewedHead,lifecycle.reviewedHead);
  assert.equal(completed.finalCorrections,false);
  lifecycle.journal=path.join(scratch,"recovered-third.jsonl");
  lifecycle.completedReviewRound=completed.completedRound;
  lifecycle.reviewedHead=completed.reviewedHead;
  lifecycle.finalCorrections=completed.finalCorrections;
  fs.writeFileSync(file,JSON.stringify(lifecycle)); await runHandoff(file);
  lifecycle.journal=path.join(scratch,"corrected-third.jsonl"); lifecycle.first="implement";
  fs.writeFileSync(file,JSON.stringify(lifecycle));
  await assert.rejects(runHandoff(file),/no automatic review/);
  const corrected=fs.readFileSync(lifecycle.journal,"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(corrected.find(row=>row.event==="completed").finalCorrections,true);
  assert.equal(corrected.filter(row=>row.event==="launching").length,1,"correction cannot trigger another third-round review");
  lifecycle.journal=path.join(scratch,"preexisting-head-drift.jsonl");
  lifecycle.steps.implement.args=[lifecycleChild,"noop","--model","writer-test"];
  fs.writeFileSync(file,JSON.stringify(lifecycle));
  await assert.rejects(runHandoff(file),/no automatic review/);
  const drifted=fs.readFileSync(lifecycle.journal,"utf8").trim().split("\n").map(JSON.parse);
  const driftCompletion=drifted.find(row=>row.event==="completed");
  assert.equal(driftCompletion.head,drifted.find(row=>row.event==="launching").head,"no-op implementation leaves its launch head unchanged");
  assert.equal(driftCompletion.finalCorrections,true,"drift before the implementation step still invalidates final-round coverage");

  const extendedLifecycle={...lifecycle,first:"review",reviewRoundLimit:4,extendedReviewAuthorization:"User explicitly requested a fourth review round.",completedReviewRound:3,reviewedHead:git("rev-parse","HEAD").trim(),finalCorrections:false,journal:path.join(scratch,"completed-fourth.jsonl"),steps:{
    review:{...lifecycle.steps.review,round:4},
    implement:{...lifecycle.steps.implement,args:[lifecycleChild,"--model","writer-test"]},
  }};
  fs.writeFileSync(file,JSON.stringify(extendedLifecycle)); await runHandoff(file, offline);
  const extendedCompleted=fs.readFileSync(extendedLifecycle.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="completed");
  assert.equal(extendedCompleted.completedRound,4,"an authorized fourth round records its configured limit");
  assert.equal(extendedCompleted.reviewedHead,extendedLifecycle.reviewedHead);
  assert.equal(extendedCompleted.finalCorrections,false);
  extendedLifecycle.journal=path.join(scratch,"recovered-fourth.jsonl");
  extendedLifecycle.completedReviewRound=extendedCompleted.completedRound;
  extendedLifecycle.reviewedHead=extendedCompleted.reviewedHead;
  extendedLifecycle.finalCorrections=extendedCompleted.finalCorrections;
  fs.writeFileSync(file,JSON.stringify(extendedLifecycle)); await runHandoff(file, offline);
  extendedLifecycle.first="implement";
  extendedLifecycle.journal=path.join(scratch,"corrected-fourth.jsonl");
  fs.writeFileSync(file,JSON.stringify(extendedLifecycle));
  await assert.rejects(runHandoff(file, offline),/no automatic review/);
  const extendedCorrected=fs.readFileSync(extendedLifecycle.journal,"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(extendedCorrected.find(row=>row.event==="completed").finalCorrections,true,"a correction after the configured limit invalidates its review coverage");
  assert.equal(extendedCorrected.filter(row=>row.event==="launching").length,1,"a correction after an authorized fourth round cannot launch another review automatically");

  const raisedCap = { ...extendedLifecycle, first:"review", reviewRoundLimit:6, extendedReviewAuthorization:"User explicitly authorized six total review rounds.", completedReviewRound:5, reviewedHead:git("rev-parse","HEAD").trim(), finalCorrections:true, journal:path.join(scratch,"raised-cap-two-lenses.jsonl"), steps:{
    review:{...lifecycle.steps.review,round:6,args:[lifecycleChild,"first-review","--model","reviewer-test"],next:["next-review"]},
    "next-review":{...lifecycle.steps.review,round:6},
    implement:{...extendedLifecycle.steps.implement},
  }};
  fs.writeFileSync(file,JSON.stringify(raisedCap)); await assert.doesNotReject(runHandoff(file, offline), "both final-round lenses must run after the user raises the cap");
  const raisedCompleted=fs.readFileSync(raisedCap.journal,"utf8").trim().split("\n").map(JSON.parse).filter(row=>row.event==="completed");
  assert.equal(raisedCompleted.length,2,"both lenses at the authorized final round must finish after the earlier cap was raised");
  assert.ok(raisedCompleted.every(row=>row.completedRound===6 && row.finalCorrections===false),"a validated later round supersedes the earlier final-correction flag");
  raisedCap.completedReviewRound=6; raisedCap.reviewedHead=raisedCompleted.at(-1).reviewedHead; raisedCap.finalCorrections=false;
  raisedCap.first="implement"; raisedCap.journal=path.join(scratch,"raised-cap-final-correction.jsonl");
  fs.writeFileSync(file,JSON.stringify(raisedCap)); await assert.rejects(runHandoff(file, offline),/no automatic review/);
  const raisedCorrected=fs.readFileSync(raisedCap.journal,"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(raisedCorrected.find(row=>row.event==="completed").finalCorrections,true);
  assert.equal(raisedCorrected.filter(row=>row.event==="launching").length,1,"actual corrections after round six still block another lens");

  const betweenReviewers = (reviewers, journal) => ({ ...lifecycle, first:"first", maxSteps:3, completedReviewRound:0, reviewedHead:null, finalCorrections:false, journal:path.join(scratch,journal), steps:{
    first:{...lifecycle.steps.review,round:1,reviewers,args:[lifecycleChild,"first-review","--model","reviewer-test"],next:["next-review"]},
    "next-review":{...extendedLifecycle.steps.implement},
    review:{...lifecycle.steps.review,round:1,reviewers},
  }});
  const corrected2 = betweenReviewers(2,"correction-between-reviewers.jsonl");
  fs.writeFileSync(file,JSON.stringify(corrected2)); await runHandoff(file, offline);
  const betweenCompleted=fs.readFileSync(corrected2.journal,"utf8").trim().split("\n").map(JSON.parse).filter(row=>row.event==="completed");
  assert.deepEqual(betweenCompleted.map(row=>row.completedRoundReviews),[1,1,2],"each validated reviewer of the round is counted");
  assert.ok(betweenCompleted.every(row=>row.completedRound===1),"a correction between planned reviewers stays in its round");
  assert.notEqual(betweenCompleted[2].reviewedHead,betweenCompleted[0].reviewedHead,"the second reviewer records the corrected head");
  const unplanned = betweenReviewers(1,"correction-after-last-reviewer.jsonl");
  fs.writeFileSync(file,JSON.stringify(unplanned)); await assert.rejects(runHandoff(file, offline),/same round requires the recorded reviewed head/);
  assert.equal(fs.readFileSync(unplanned.journal,"utf8").trim().split("\n").map(JSON.parse).filter(row=>row.event==="launching").length,2,"a correction after the last planned reviewer cannot launch another in its round");

  const retryChild = path.join(scratch, "retry-lifecycle.mjs");
  fs.writeFileSync(retryChild, `import fs from "node:fs"; import {execFileSync} from "node:child_process"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} const role=/role=(\\w+)/.exec(p)[1]; if(role==="implement")execFileSync("git",["-c","user.name=test","-c","user.email=test@example.invalid","commit","--allow-empty","-m","verified correction"],{windowsHide:true}); const head=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",windowsHide:true}).trim(); fs.writeFileSync(/Write (.*?) with the editor tool/.exec(p)[1],JSON.stringify({head,next:process.argv[2]==="null"?null:process.argv[2],commentIds:role==="review"?[123]:[],summary:"fixture completed"}));`);
  const planned = ["ax-1", "undirected-1"];
  const retryStep = (reviewerId, attempt, next, role="review") => role === "review"
    ? { ...lifecycle.steps.review, round:1, reviewers:planned, reviewerId, ...(attempt ? { attempt } : {}), args:[retryChild,next,"--model","reviewer-test"], next:[next==="null"?null:next] }
    : { ...lifecycle.steps.implement, args:[retryChild,next,"--model","writer-test"], next:[next] };
  const retried = { ...lifecycle, first:"ax", maxSteps:4, completedReviewRound:0, reviewedHead:null, finalCorrections:false, journal:path.join(scratch,"retried-planned-reviewer.jsonl"), steps:{
    ax:retryStep("ax-1",undefined,"ax-retry"),
    "ax-retry":retryStep("ax-1",2,"fix"),
    fix:retryStep(null,null,"undirected","implement"),
    undirected:retryStep("undirected-1",undefined,"null"),
  }};
  fs.writeFileSync(file,JSON.stringify(retried)); await runHandoff(file, offline);
  const retriedRows=fs.readFileSync(retried.journal,"utf8").trim().split("\n").map(JSON.parse);
  const retriedCompleted=retriedRows.filter(row=>row.event==="completed");
  assert.deepEqual(retriedCompleted.map(row=>row.completedRoundReviews),[1,1,1,2],"a retry keeps its reviewer's place, leaving the other planned reviewer's place free");
  assert.deepEqual(retriedCompleted[1].completedRoundReviewers,{"ax-1":2},"the retry records its attempt against the same planned reviewer");
  assert.deepEqual(retriedCompleted[1].pendingReviewers,["undirected-1"],"the journal names the planned reviewer that has not run");
  assert.deepEqual(retriedCompleted[3].completedRoundReviewers,{"ax-1":2,"undirected-1":1});
  assert.deepEqual(retriedCompleted[3].pendingReviewers,[]);
  assert.ok(retriedCompleted.filter((row,index)=>index!==2).every(row=>row.plannedRoundReviewers.join()===planned.join()),"each review completion records the round's planned reviewers");
  assert.ok(retriedCompleted.every(row=>row.completedRound===1),"the retry and the correction stay in round 1");
  assert.deepEqual(retriedRows.filter(row=>row.event==="launching"&&row.role==="review").map(row=>[row.reviewerId,row.attempt]),[["ax-1",1],["ax-1",2],["undirected-1",1]]);

  const resumeAt = retriedCompleted[1];
  git("commit","--allow-empty","-m","correction after the retry");
  const resumed = (overrides, journal) => ({ ...lifecycle, first:"undirected", maxSteps:1, completedReviewRound:1, reviewedHead:resumeAt.reviewedHead, completedRoundReviews:resumeAt.completedRoundReviews, completedRoundReviewers:resumeAt.completedRoundReviewers, plannedRoundReviewers:resumeAt.plannedRoundReviewers, finalCorrections:false, journal:path.join(scratch,journal), steps:{ undirected:retryStep("undirected-1",undefined,"null") }, ...overrides });
  const resumedPlan = resumed({}, "resumed-round.jsonl");
  fs.writeFileSync(file,JSON.stringify(resumedPlan)); await runHandoff(file, offline);
  assert.deepEqual(fs.readFileSync(resumedPlan.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="completed").completedRoundReviewers,{"ax-1":2,"undirected-1":1},"a resumed plan completes the round's remaining planned reviewer");
  for (const limit of [3, 6]) {
    for (const changedHead of [false, true]) {
      const reviewedHead = git("rev-parse", "HEAD").trim();
      if (changedHead) git("commit", "--allow-empty", "-m", "correction between final round reviewers");
      const pending = resumed({
        completedReviewRound: limit, reviewedHead, finalCorrections: undefined,
        maxSteps: 3,
        reviewRoundLimit: limit,
        ...(limit > 3 ? { extendedReviewAuthorization: "User authorized six rounds" } : {}),
        steps: {
          undirected: { ...retryStep("undirected-1", undefined, changedHead ? "fix" : "extra"), round: limit },
          ...(changedHead ? { fix: retryStep(null, null, "extra", "implement") } : {}),
          extra: { ...retryStep("undirected-1", 2, "null"), round: limit },
        },
      }, `pending-limit-${limit}-${changedHead}.jsonl`);
      fs.writeFileSync(file, JSON.stringify(pending));
      await assert.rejects(runHandoff(file, offline), /no automatic review/);
      const rows = fs.readFileSync(pending.journal, "utf8").trim().split("\n").map(JSON.parse);
      const launches = rows.filter(row => row.event === "launching");
      const [launch] = launches;
      const completion = rows.find(row => row.event === "completed");
      assert.equal(launch.finalCorrections, true, "the journal records the conservative flag for interrupted completion");
      assert.equal(completion.completedRound, limit);
      assert.equal(completion.reviewedHead, launch.head, "the pending reviewer covers the launch head");
      assert.deepEqual(completion.completedRoundReviewers, { "ax-1": 2, "undirected-1": 1 });
      assert.deepEqual(completion.pendingReviewers, []);
      assert.equal(completion.finalCorrections, !changedHead, "only a review of a corrected head clears the effective flag");
      const replay = completeReviewAccounting(launch, { ...launch, reviewers: launch.plannedReviewers }, launch.head);
      assert.deepEqual(replay.completedRoundReviewers, completion.completedRoundReviewers);
      assert.equal(replay.finalCorrections, completion.finalCorrections, "replaying the journaled launch preserves correction accounting");
      assert.deepEqual(launches.map(row => row.step), changedHead ? ["undirected", "fix"] : ["undirected"]);
      if (changedHead) assert.equal(rows.filter(row => row.event === "completed").at(-1).finalCorrections, true, "a later implementation correction restores the flag");
      assert.ok(rows.find(row => row.event === "exited"), "the Windows child exit is journalled");
    }
  }
  const refusedResume = async (overrides, steps, pattern, journal) => {
    const plan = resumed({ ...overrides, ...(steps ? { steps } : {}) }, journal);
    fs.writeFileSync(file,JSON.stringify(plan)); await assert.rejects(runHandoff(file, offline),pattern);
    assert.ok(!fs.existsSync(plan.journal) || !fs.readFileSync(plan.journal,"utf8").includes('"event":"launching"'), `${journal} must refuse before launch`);
  };
  await refusedResume({ completedRoundReviewers:undefined }, null, /Supply completedRoundReviewers from the journal as an object/, "resume-without-record.jsonl");
  await refusedResume({ plannedRoundReviewers:undefined }, null, /Supply plannedRoundReviewers/, "resume-without-planned.jsonl");
  await refusedResume({ completedRoundReviews:undefined, completedRoundReviewers:undefined, plannedRoundReviewers:undefined }, { undirected:retryStep("ax-1",3,"null") }, /needs the round's record/, "resume-without-any-record.jsonl");
  await refusedResume({ completedRoundReviewers:{"ax-1":2,"undirected-1":1} }, null, /equal to its number of reviewers/, "resume-mismatched-count.jsonl");
  await refusedResume({}, { undirected:retryStep("ax-1",2,"null") }, /needs a higher attempt/, "resume-stale-attempt.jsonl");
  await refusedResume({}, { undirected:{ ...retryStep("blast-1",undefined,"null"), reviewers:["blast-1","undirected-1"] } }, /cannot change once it has started/, "resume-replanned-round.jsonl");
  await refusedResume({}, { undirected:{ ...retryStep("blast-1",undefined,"null"), reviewers:["ax-1","blast-1"] } }, /cannot change once it has started/, "resume-replaced-pending.jsonl");
  await refusedResume({ completedRoundReviews:2, completedRoundReviewers:{"ax-1":2,"undirected-1":1} }, { undirected:{ ...retryStep("third-1",undefined,"null"), reviewers:[...planned,"third-1"] } }, /cannot change once it has started/, "resume-expanded-round.jsonl");
  await refusedResume({}, { undirected:{ ...retryStep("third-1",undefined,"null") } }, /must be one of its planned reviewers/, "resume-added-reviewer.jsonl");
  await refusedResume({}, { undirected:{ ...lifecycle.steps.review, round:1, reviewers:2 } }, /later reviewers need reviewerId/, "resume-unnamed-reviewer.jsonl");
  await refusedResume({}, { undirected:{ ...retryStep("undirected-1",undefined,"null"), reviewerId:undefined } }, /needs reviewerId/, "resume-missing-id.jsonl");

  const countFirst = { ...lifecycle, first:"review", maxSteps:1, completedReviewRound:0, reviewedHead:null, finalCorrections:false, journal:path.join(scratch,"count-form-first.jsonl"), steps:{ review:{ ...lifecycle.steps.review, round:1, reviewers:2 } } };
  fs.writeFileSync(file,JSON.stringify(countFirst)); await runHandoff(file, offline);
  const countRow = fs.readFileSync(countFirst.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="completed");
  assert.equal(countRow.completedRoundReviewers,null); assert.equal(countRow.plannedRoundReviewers,null);
  const { completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, finalCorrections } = countRow;
  const countResume = { ...countFirst, completedReviewRound:completedRound, reviewedHead, completedRoundReviews, completedRoundReviewers, plannedRoundReviewers, finalCorrections, journal:path.join(scratch,"count-form-resumed.jsonl") };
  fs.writeFileSync(file,JSON.stringify(countResume)); await runHandoff(file, offline);
  assert.equal(fs.readFileSync(countResume.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="completed").completedRoundReviews,2,"the count-form round's second reviewer completes from the emitted journal state");
  for (const limit of [3, 6]) {
    const reviewedHead = git("rev-parse", "HEAD").trim();
    git("commit", "--allow-empty", "-m", "correction between count-only reviewers");
    const pending = {
      ...countResume, completedReviewRound: limit, reviewedHead, finalCorrections: undefined,
      reviewRoundLimit: limit,
      ...(limit > 3 ? { extendedReviewAuthorization: "User authorized six rounds" } : {}),
      journal: path.join(scratch, `count-pending-limit-${limit}.jsonl`),
      steps: { review: { ...countResume.steps.review, round: limit } },
    };
    fs.writeFileSync(file, JSON.stringify(pending)); await runHandoff(file, offline);
    const completed = fs.readFileSync(pending.journal, "utf8").trim().split("\n").map(JSON.parse).find(row => row.event === "completed");
    assert.equal(completed.completedRoundReviews, 2, "count-only pending recovery advances its validated completion count");
    assert.equal(completed.completedRoundReviewers, null);
    assert.equal(completed.plannedRoundReviewers, null);
    assert.equal(completed.reviewedHead, git("rev-parse", "HEAD").trim());
    assert.equal(completed.finalCorrections, false);
  }

} finally { childProcess.execFileSync=originalExec; syncBuiltinESMExports(); }
config.completedReviewRound = 0;
delete config.finalCorrections;
delete config.reviewedHead;
config.steps.first.role = "implement";
config.steps.first.model = "writer-test";
config.steps.first.args = [child, "first", "--model", "writer-test"];
config.steps.second.role = "review";
config.steps.second.model = "reviewer-test";
config.steps.second.args = [child, "second", "--model", "reviewer-test"];
for (const badRound of [undefined, "3", 4]) {
  config.journal = path.join(scratch, `invalid-round-${badRound}.jsonl`);
  config.steps.second.round = badRound;
  write(); await assert.rejects(runHandoff(file, offline), /round must be 1..3/);
  assert.equal(fs.existsSync(config.journal), false, "invalid future review must fail before an implementation launch");
}
console.log("PASS: sequential completion, replay refusal, distinct routes, declared transitions, coordinator lock and missing-review refusal");

{
  const full = path.join(scratch, "deadline-slots");
  const held = Array.from({length:8}, () => reserveReviewerSlot(full));
  assert.throws(() => reserveReviewerSlot(full), /All 8 machine-wide reviewer slots/);
  const waits = [];
  const blockPast = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
  await assert.rejects(reserveWithinBound(full, 1, (occupied) => { waits.push(occupied); releaseReviewerSlot(held.shift()); blockPast(1200); }), /after waiting 1 seconds/, "a slot freed while the loop is held past the deadline is not taken");
  assert.equal(waits.length, 1, "the wait is reported once");
  assert.equal(reviewerSlotStatus(full).filter((slot) => slot.reservation).length, 7, "the freed slot stays free");
  const taken = await reserveWithinBound(full, 5, () => {}, 50);
  assert.ok(taken.file, "a free slot within the bound is taken");
  held.push(taken);
  await assert.rejects(reserveWithinBound(full, 0, () => assert.fail("a zero bound does not wait")), /All 8 machine-wide reviewer slots are unavailable \(/);
  for (const slot of held) releaseReviewerSlot(slot);
  assert.equal(fs.readdirSync(full).length, 0);
}
console.log("PASS: a bounded slot wait refuses after its deadline, reports the wait once, takes a slot within the bound, and a zero bound does not wait");

const pool = path.join(scratch, "machine-slots");
const release = path.join(scratch, "release-reviewers");
const reviewer = path.join(scratch, "holding-reviewer.mjs");
fs.writeFileSync(reviewer, `import fs from 'node:fs'; let p=''; for await (const c of process.stdin) p+=c; if(p.startsWith('Reviewer route probe')){console.log('OK');process.exit(0);} fs.writeFileSync(process.argv[2], 'review posted'); setTimeout(()=>process.exit(2),60000).unref(); const timer=setInterval(()=>{if(fs.existsSync(process.argv[3])){clearInterval(timer);process.exit(0)}},25);`);
const coordinator = path.join(scratch, "coordinator.mjs");
fs.writeFileSync(coordinator, `import {runHandoff} from ${JSON.stringify(pathToFileURL(path.resolve(".agents/scripts/agent-handoff.mjs")).href)}; runHandoff(process.argv[2], {repos:${JSON.stringify(OFF)},jobRoot:${JSON.stringify(scratch)},slotRoot:process.argv[3],identifyProcess:process.argv[4]==='uncertain'?()=>{throw new Error('fixture registration failure')}:undefined}).catch(e=>{console.error(e.message);process.exitCode=1});`);
const launched = [];
const launch = (i, extra = {}) => {
  const repo = path.join(scratch, `concurrent-repo-${i}`);
  execFileSync("git", ["clone", "--quiet", worktree, repo], { windowsHide: true });
  const plan = path.join(scratch, `concurrent-${i}.json`);
  const posted = path.join(scratch, `posted-${i}`);
  fs.writeFileSync(plan, JSON.stringify({worktree:repo, pr:531, writer:"writer-test", writerEffort:"medium", reviewer:"reviewer-test", completedReviewRound:0, maxSteps:1, first:"review", journal:path.join(scratch,`concurrent-${i}.jsonl`), steps:{review:{role:"review",round:1,model:"reviewer-test",executable:process.execPath,args:[reviewer,posted,release,"--model","reviewer-test"],prompt,next:[null]}},...extra}));
  const proc = spawn(process.execPath, [coordinator, plan, pool, i===0?"uncertain":"recorded"], {windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let output=""; proc.stdout.on("data",c=>output+=c); proc.stderr.on("data",c=>output+=c);
  const done = new Promise(resolve=>proc.once("close",code=>resolve({code,output})));
  const item={proc,done,posted}; launched.push(item); return item;
};
const bounded = (promise) => new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Fixture process did not exit within 60 seconds")),60000);promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});});
const until = async (predicate) => { const end=Date.now()+60000; while(!predicate()){ if(Date.now()>end)throw new Error("Timed out waiting for fixture"); await new Promise(r=>setTimeout(r,25)); } };
try {
  for(let i=0;i<8;i++)launch(i);
  await until(()=>launched.every(p=>fs.existsSync(p.posted)));
  const ninth=launch(8);
  await until(()=>fs.existsSync(ninth.posted)||ninth.proc.exitCode!==null);
  assert.equal(fs.existsSync(ninth.posted),false,"a ninth reviewer must not launch while eight posted reviewers are still running");
  assert.match((await bounded(ninth.done)).output,/All 8 machine-wide reviewer slots are unavailable/);
  const expired=launch(9,{slotWaitSeconds:1});
  const expiredResult=await bounded(expired.done);
  assert.equal(fs.existsSync(expired.posted),false,"a reviewer whose wait bound expires must not launch");
  assert.match(expiredResult.output,/All 8 machine-wide reviewer slots are unavailable.*after waiting 1 seconds/);
  const expiredWaits=fs.readFileSync(path.join(scratch,"concurrent-9.jsonl"),"utf8").trim().split("\n").map(JSON.parse).filter(row=>row.event==="waiting");
  assert.equal(expiredWaits.length,1,"a bounded wait journals exactly one waiting row");
  assert.deepEqual(expiredWaits[0].occupied,[0,1,2,3,4,5,6,7],"the waiting row names the occupied slots");
  const waiter=launch(19,{slotWaitSeconds:120});
  await until(()=>fs.existsSync(path.join(scratch,"concurrent-19.jsonl"))&&/"waiting"/.test(fs.readFileSync(path.join(scratch,"concurrent-19.jsonl"),"utf8")));
  assert.equal(fs.existsSync(waiter.posted),false,"a waiting reviewer has not launched");
  fs.writeFileSync(release,"exit");
  await until(()=>fs.existsSync(waiter.posted)||waiter.proc.exitCode!==null);
  assert.equal(fs.existsSync(waiter.posted),true,"a waiting reviewer launches once a slot frees within its bound");
  const waiterRows=fs.readFileSync(path.join(scratch,"concurrent-19.jsonl"),"utf8").trim().split("\n").map(JSON.parse).map(row=>row.event);
  assert.deepEqual(waiterRows.filter(event=>event==="waiting"||event==="reserved"),["waiting","reserved"],"one waiting row precedes the reservation");
  assert.match(fs.readFileSync(path.join(scratch,"concurrent-0.jsonl"),"utf8"),/identity-uncertain/,"a real post-spawn registration failure must retain capacity while its child runs");
  const identified=fs.readFileSync(path.join(scratch,"concurrent-1.jsonl"),"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="identified");
  assert.ok(identified.childIdentity.start,"actual OS start identity remains in the journal after slot release");
} finally {
  fs.writeFileSync(release,"exit");
  try { await bounded(Promise.all(launched.map(p=>p.done))); }
  catch(error) { for(const item of launched)if(item.proc.exitCode===null)item.proc.kill("SIGKILL"); await bounded(Promise.all(launched.map(p=>p.done)));throw error; }
}
console.log("PASS: real concurrent coordinators reject a ninth reviewer after eight reports appear and before process exit, block once a slot wait expires, and launch a waiting reviewer when a slot frees");
assert.equal(fs.readdirSync(pool).length,0,"confirmed exits release every reservation");
fs.unlinkSync(release);
const contenders=[];
try {
  for(let i=20;i<32;i++)contenders.push(launch(i));
  await until(()=>contenders.every(item=>fs.existsSync(item.posted)||item.proc.exitCode!==null));
  assert.equal(contenders.filter(item=>fs.existsSync(item.posted)).length,8,"twelve racing coordinators acquire exactly eight slots");
} finally {
  fs.writeFileSync(release,"exit");
  try { await bounded(Promise.all(contenders.map(item=>item.done))); }
  catch(error) {for(const item of contenders)if(item.proc.exitCode===null)item.proc.kill("SIGKILL");await bounded(Promise.all(contenders.map(item=>item.done)));throw error;}
}
assert.equal(fs.readdirSync(pool).length,0);
console.log("PASS: twelve simultaneous coordinators reserve exactly eight slots and release them on exit");

const slotWorker=path.join(scratch,"slot-worker.mjs");
fs.writeFileSync(slotWorker,`import fs from 'node:fs'; import {spawnDetached} from ${JSON.stringify(pathToFileURL(path.resolve("scripts/detached-launch.mjs")).href)}; import {reserveReviewerSlot,releaseReviewerSlot,processIdentity} from ${JSON.stringify(pathToFileURL(path.resolve("scripts/reviewer-slots.mjs")).href)}; const slot=reserveReviewerSlot(process.argv[2]);slot.append({phase:'launching'}); const child=spawnDetached(process.execPath,[${JSON.stringify(reviewer)},process.argv[3]+'.posted',process.argv[3]+'.release'],{stdio:'ignore'});child.once('close',()=>releaseReviewerSlot(slot)); const identity=processIdentity(child.pid);if(process.argv[4]!=='uncertain')slot.append({phase:'running',child:identity});fs.writeFileSync(process.argv[3],JSON.stringify({file:slot.file,child:identity}));`);
for(const mode of ["recorded","uncertain"]){
  const ready=path.join(scratch,`interrupted-${mode}`);
  const worker=spawn(process.execPath,[slotWorker,path.join(scratch,`pool-${mode}`),ready,mode],{stdio:"ignore",windowsHide:true});
  const done=new Promise(resolve=>worker.once("close",resolve));
  let state;
  try {
    await until(()=>fs.existsSync(ready));
    state=JSON.parse(fs.readFileSync(ready,"utf8"));
    await until(()=>fs.existsSync(ready+".posted"));
    assert.deepEqual(processIdentity(state.child.pid),state.child);
    assert.throws(()=>recoverReviewerSlot(state.file),/Coordinator still running/);
    worker.kill(); await bounded(done);
    assert.throws(()=>recoverReviewerSlot(state.file),mode==="recorded"?/Reviewer still running/:/Uncertain reviewer launch/);
  } finally {
    fs.writeFileSync(ready+".release","exit");
    if(worker.exitCode===null)worker.kill();
    await bounded(done);
    if(state)await goneWithin(state.child,{ms:60000});
  }
  if(mode==="recorded")assert.equal(recoverReviewerSlot(state.file).recovered,state.file);
  else assert.throws(()=>recoverReviewerSlot(state.file),/Uncertain reviewer launch/,"an interrupted spawn-registration gap remains occupied even after a probe says its child exited");
}
const isolated=path.join(scratch,"ownership-slots");
const owned=reserveReviewerSlot(isolated);
const original=fs.readFileSync(owned.file,"utf8");
fs.writeFileSync(owned.file,original.replace(owned.token,"different-generation"));
assert.throws(()=>releaseReviewerSlot(owned),/ownership changed/);
assert.ok(fs.existsSync(owned.file),"release cannot delete a replacement generation");
fs.writeFileSync(owned.file,original);
releaseReviewerSlot(owned);
const reused=reserveReviewerSlot(isolated);
const reusedRecord=JSON.parse(fs.readFileSync(reused.file,"utf8"));
reused.close();
reusedRecord.owner.start+="-older-process";
fs.writeFileSync(reused.file,JSON.stringify(reusedRecord)+"\n"+JSON.stringify({token:reused.token,phase:"running",child:{...reusedRecord.owner}})+"\n");
const recoveryWorker=path.join(scratch,"recover-slot.mjs");
fs.writeFileSync(recoveryWorker,`import {recoverReviewerSlot} from ${JSON.stringify(pathToFileURL(path.resolve("scripts/reviewer-slots.mjs")).href)}; try{if(recoverReviewerSlot(process.argv[2]).alreadyAbsent)process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=1}`);
const recoveries=[0,1].map(()=>new Promise(resolve=>{
  const child=spawn(process.execPath,[recoveryWorker,reused.file],{stdio:"ignore",windowsHide:true});
  child.once("close",resolve);
}));
const recoveryResults=await bounded(Promise.all(recoveries));
assert.equal(recoveryResults.filter(code=>code===0).length,1,"racing recoveries remove one dead generation exactly once, using OS start identity to distinguish PID reuse");
assert.ok(recoveryResults.every(code=>[0,1,2].includes(code)));
assert.equal(recoverReviewerSlot(reused.file).alreadyAbsent,reused.file,"an already-released reservation is absence, not corruption");
const openSync=fs.openSync;
try{
  fs.openSync=(target,...args)=>{if(target===reused.file+".recovery")throw new Error("an absent slot must not create a recovery marker");return openSync(target,...args);};
  assert.equal(recoverReviewerSlot(reused.file).alreadyAbsent,reused.file);
}finally{fs.openSync=openSync;}
const neverCreated=path.join(scratch,"never-created-store","slot-0.jsonl");
assert.equal(recoverReviewerSlot(neverCreated).alreadyAbsent,neverCreated);
const replacement=reserveReviewerSlot(isolated);
assert.throws(()=>recoverReviewerSlot(replacement.file),/Coordinator still running/);
releaseReviewerSlot(replacement);
const ambiguous=reserveReviewerSlot(isolated); ambiguous.close();
fs.appendFileSync(ambiguous.file,'{"partial":');
assert.throws(()=>recoverReviewerSlot(ambiguous.file));
assert.ok(fs.existsSync(ambiguous.file),"partial records are retained");
assert.throws(()=>recoverReviewerSlot(ambiguous.file),/Uncertain slot record/);
const empty=path.join(isolated,"slot-2.jsonl");fs.writeFileSync(empty,"");
assert.throws(()=>recoverReviewerSlot(empty),/Uncertain slot record.*preserve/);
const marker=path.join(isolated,"slot-3.jsonl.recovery");
fs.writeFileSync(marker,JSON.stringify({owner:processIdentity(process.pid),token:"fixture-marker"}));
assert.throws(()=>recoverReviewerSlot(marker.slice(0,-9)),/Recovery marker already exists/);
assert.equal(reviewerSlotStatus(isolated)[3].recovery.records[0].token,"fixture-marker");
console.log("PASS: interrupted coordinator retains live children, uncertain registration fails closed, PID reuse and generation-safe release");

config.steps.second.role="implement";config.steps.second.model="writer-test";config.steps.second.args=[child,"second","--model","writer-test"];
config.steps.first.role="review";config.steps.first.round=1;config.steps.first.model="reviewer-test";config.steps.first.next=[null];
config.steps.first.args=["-e","process.stdout.write('OK',()=>process.exit(0))","--","--model","reviewer-test"];
config.journal=path.join(scratch,"fast-exit.jsonl");write();
await assert.rejects(handoff(file,{jobRoot:scratch,slotRoot:path.join(scratch,"fast-slots"),identifyProcess:(pid)=>{
  const end=Date.now()+10000;while(processIdentity(pid)!==null){if(Date.now()>end)throw new Error("fast child did not exit");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}return null;
},listComments:()=>[]}),/ENOENT.*no report naming head/);
assert.match(fs.readFileSync(config.journal,"utf8"),/confirmed-absent/);
assert.equal(fs.readdirSync(path.join(scratch,"fast-slots")).length,0);
{
  const reviewedHead=execFileSync("git",["rev-parse","HEAD"],{cwd:config.worktree,encoding:"utf8",windowsHide:true}).trim();
  const token=()=>fs.readFileSync(config.journal,"utf8").trim().split("\n").map(JSON.parse).find(row=>row.event==="launching").reportToken;
  const heading="### Adversarial review — undirected (reviewer-test)";
  const genuine=()=>`${heading}\n\nRound 1; reviewed head ${reviewedHead}.\n\n${token()}`;
  const report=(id,body,created_at=new Date(Date.now()+60000).toISOString(),issue_url=`https://api.github.com/repos/${OFF.code}/issues/${config.pr}`)=>({id,body,created_at,issue_url});
  const listed=[];
  const run=async(name,comments,repos=OFF)=>{config.journal=path.join(scratch,`${name}.jsonl`);write();return handoff(file,{jobRoot:scratch,slotRoot:path.join(scratch,`${name}-slots`),repos,listComments:(thread)=>{listed.push(`${thread.repo}#${thread.number}`);return comments();}});};
  const realExec=childProcess.execFileSync;
  try {
    childProcess.execFileSync=(exe,args,options)=>exe==="gh"&&args[0]!=="pr"?JSON.stringify(report(Number(/comments\/(\d+)/.exec(args[1])[1]),`${reviewedHead}`)):realExec(exe,args,options);
    syncBuiltinESMExports();
    await run("missing-artifact",()=>[report(43,genuine())]);
    const rows=fs.readFileSync(config.journal,"utf8").trim().split("\n").map(JSON.parse);
    assert.match(rows.find(row=>row.event==="launching").reportToken,/^handoff-report-[0-9a-f-]{36}$/);
    assert.deepEqual(rows.find(row=>row.event==="completion-artifact-missing").commentIds,[43],"a clean exit without an artifact records the report carrying this launch's token");
    assert.deepEqual(rows.find(row=>row.event==="completed").commentIds,[43]);
    assert.equal(rows.at(-1).event,"finished");
    await assert.rejects(run("unrelated-comment",()=>[report(45,`${heading}\n\nNotes on ${reviewedHead}`)]),/ENOENT.*no report naming head/,"a lone comment with a copied heading and the head is not this reviewer's report");
    await assert.rejects(run("stale-report",()=>[report(46,genuine(),"2000-01-01T00:00:00Z")]),/ENOENT.*no report naming head/,"a report older than the launch is refused");
    await assert.rejects(run("other-head",()=>[report(47,genuine().split(reviewedHead).join("0".repeat(40)))]),/ENOENT.*no report naming head/,"a report for another head is refused");
    await assert.rejects(run("ambiguous-artifact",()=>[report(43,genuine()),report(44,genuine())]),/2 reports name head .*43, 44/);
    config.steps.first.next=[null,"second"];
    await assert.rejects(run("branching-artifact",()=>[report(43,genuine())]),/declares 2 transitions/);
    config.steps.first.next=[null];
    assert.ok(listed.every((thread)=>thread===`${OFF.code}#${config.pr}`),"with the switch off the launcher lists the pull request's comments");
    const ticketUrl=`https://api.github.com/repos/${ON.internal}/issues/12`, reads=[];
    let byId=ticketUrl;
    childProcess.execFileSync=(exe,args,options)=>{if(exe!=="gh"||args[0]==="pr")return realExec(exe,args,options);reads.push(args[1]);return JSON.stringify(report(Number(/comments\/(\d+)/.exec(args[1])[1]),`${reviewedHead}`,undefined,byId));};
    syncBuiltinESMExports();
    config.ticket=12;listed.length=0;
    await run("ticket-report",()=>[report(48,genuine(),undefined,ticketUrl)],ON);
    const ticketRows=fs.readFileSync(config.journal,"utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(ticketRows.find(row=>row.event==="coordinator").thread,{repo:ON.internal,number:12,issueUrl:ticketUrl},"the journal records the review thread");
    assert.deepEqual(ticketRows.find(row=>row.event==="completed").commentIds,[48]);
    assert.deepEqual(listed,[`${ON.internal}#12`]);
    assert.deepEqual(reads,[`repos/${ON.internal}/issues/comments/48`],"the report is read back by id from the internal repository");
    await assert.rejects(run("public-report",()=>[report(49,genuine())],ON),/ENOENT.*no report naming head/,"a report on the public pull request is not adopted with the switch on");
    byId=`https://api.github.com/repos/${ON.code}/issues/${config.pr}`;
    await assert.rejects(run("public-by-id",()=>[report(50,genuine(),undefined,ticketUrl)],ON),new RegExp(`does not verify review thread ${ON.internal}#12`),"a comment whose read-back is on the public pull request is refused");
    delete config.ticket;
  } finally {childProcess.execFileSync=realExec;syncBuiltinESMExports();}
}
console.log("PASS: a cleanly exited review without its completion artifact completes from its one posted report");
config.steps.first.args=["-e","setTimeout(()=>process.exit(2),60000).unref();let p='';process.stdin.on('data',c=>p+=c);process.stdin.on('end',()=>{if(p.startsWith('Reviewer route probe'))console.log('OK');})","--","--model","reviewer-test"];
config.journal=path.join(scratch,"journal-failure.jsonl");write();
let ownedChild;
const writeSync=fs.writeSync;
try {
  fs.writeSync=(fd,data,...args)=>{if(typeof data==="string" && data.includes('"event":"running"')){ownedChild=processIdentity(JSON.parse(data).pid);throw new Error("injected post-spawn journal failure");}return writeSync(fd,data,...args);};
  await assert.rejects(handoff(file,{jobRoot:scratch,slotRoot:path.join(scratch,"failure-slots")}),/injected post-spawn journal failure/);
} finally {fs.writeSync=writeSync;}
assert.ok(ownedChild,"the child was identified while it awaited its prompt");
assert.notDeepEqual(processIdentity(ownedChild.pid),ownedChild,"a journal failure cannot leave a child awaiting its prompt");
assert.equal(fs.readdirSync(path.join(scratch,"failure-slots")).length,0,"confirmed termination releases its reservation");
assert.equal(fs.existsSync(lock),false,"confirmed child close releases the worktree lock");
console.log("PASS: confirmed-absent children, marker diagnostics, and actual post-spawn journal failure cleanup");

const failureWorker=path.join(scratch,"failure-worker.mjs");
fs.writeFileSync(failureWorker,`import fs from 'node:fs';import cp,{ChildProcess} from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';import {runHandoff} from ${JSON.stringify(pathToFileURL(path.resolve(".agents/scripts/agent-handoff.mjs")).href)}; const realWrite=fs.writeSync;let failing=false;fs.writeSync=(fd,data,...args)=>{if(typeof data==='string'&&data.includes('"event":"running"')){failing=true;throw new Error('primary journal failure')}if(failing&&process.argv[4]==='combined')throw new Error('secondary storage failure');return realWrite(fd,data,...args)};if(process.argv[4]==='retained'){const spawn=cp.spawn;cp.spawn=(exe,args,options)=>/* windows-hide: caller */spawn(exe,args,{...options,detached:true});syncBuiltinESMExports();ChildProcess.prototype.kill=function(){this.emit('error',new Error('fixture signal-delivery failure'));return false;};}runHandoff(process.argv[2],{repos:${JSON.stringify(OFF)},jobRoot:${JSON.stringify(scratch)},slotRoot:process.argv[3]}).catch(error=>{console.error(error.message);process.exitCode=1});`);
for(const mode of ["combined","retained"]){
  const repo=path.join(scratch,`failure-repo-${mode}`);execFileSync("git",["clone","--quiet",worktree,repo],{windowsHide:true});
  const taskRelease=path.join(scratch,`failure-${mode}.release`);
  const taskPlan=path.join(scratch,`failure-${mode}.json`);
  const taskPool=path.join(scratch,`failure-${mode}-slots`);
  fs.writeFileSync(taskPlan,JSON.stringify({...config,worktree:repo,journal:path.join(scratch,`failure-${mode}.jsonl`),steps:{review:{...config.steps.first,args:[reviewer,path.join(scratch,`failure-${mode}.posted`),taskRelease,"--model","reviewer-test"]}},first:"review"}));
  const started=Date.now();
  const proc=spawn(process.execPath,[failureWorker,taskPlan,taskPool,mode],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let output="";proc.stdout.on("data",chunk=>output+=chunk);proc.stderr.on("data",chunk=>output+=chunk);
  const done=new Promise(resolve=>proc.once("close",resolve));
  let record;
  try {
    assert.equal(await bounded(done),1);
    assert.match(output,/primary journal failure/);
    const slotFile=path.join(taskPool,"slot-0.jsonl");
    const rows=fs.readFileSync(slotFile,"utf8").trim().split("\n").map(JSON.parse);
    record=rows.find(row=>row.phase==="running");
    assert.ok(record.child.start,"identity must survive a failure of every later durable write");
    if(mode==="combined"){
      assert.match(output,/reservation retained at .*secondary storage failure/);
      assert.notDeepEqual(processIdentity(record.child.pid),record.child);
      assert.equal(recoverReviewerSlot(slotFile).recovered,slotFile);
    }else{
      assert.match(output,/child exit unconfirmed/);
      assert.match(output,/fixture signal-delivery failure/);
      assert.ok(output.includes(slotFile),"retained-child diagnostics point directly to durable identity");
      assert.match(fs.readFileSync(path.join(scratch,`failure-${mode}.jsonl`),"utf8"),/fixture signal-delivery failure/);
      assert.ok(Date.now()-started<25000,"the coordinator returns after bounded cleanup while the controlled child remains alive");
      assert.deepEqual(processIdentity(record.child.pid),record.child);
      assert.ok(fs.existsSync(path.join(repo,".git","agent-handoff.lock")));
      assert.throws(()=>recoverReviewerSlot(slotFile),/Reviewer still running/);
    }
  } finally {
    fs.writeFileSync(taskRelease,"exit");
    await bounded(done);
    if(record)await goneWithin(record.child,{ms:60000});
  }
  if(mode==="retained")assert.equal(recoverReviewerSlot(path.join(taskPool,"slot-0.jsonl")).recovered,path.join(taskPool,"slot-0.jsonl"));
}
console.log("PASS: combined storage failure preserves primary diagnosis and recoverable identity; unconfirmed child detaches while ownership stays reserved");

const finishedRelease=path.join(scratch,"finished-release");
const finishedPool=path.join(scratch,"finished-slots");
config.journal=path.join(scratch,"finished-release-failure.jsonl");
config.steps.first.args=[reviewer,path.join(scratch,"finished.posted"),finishedRelease,"--model","reviewer-test"];write();
let finishedChild;
try{
  fs.writeSync=(fd,data,...args)=>{
    if(typeof data==="string"&&data.includes('"event":"running"')){finishedChild=processIdentity(JSON.parse(data).pid);fs.writeFileSync(finishedRelease,"exit");}
    if(typeof data==="string"&&data.includes('"phase":"exited"'))throw new Error("injected slot release failure");
    return writeSync(fd,data,...args);
  };
  await assert.rejects(handoff(file,{jobRoot:scratch,slotRoot:finishedPool}),/Child exit confirmed \(code 0\).*reservation retained at .*injected slot release failure.*validation has not run/);
}finally{fs.writeSync=writeSync;fs.writeFileSync(finishedRelease,"exit");}
assert.ok(finishedChild,"the reviewer was identified before its release");
assert.notDeepEqual(processIdentity(finishedChild.pid),finishedChild);
const finishedRows=fs.readFileSync(config.journal,"utf8").trim().split("\n").map(JSON.parse);
assert.ok(finishedRows.findIndex(row=>row.event==="exited")>=0);
assert.ok(finishedRows.findIndex(row=>row.event==="exited")<finishedRows.findIndex(row=>row.event==="blocked"));
assert.equal(finishedRows.some(row=>row.event==="completed"),false,"a bookkeeping failure cannot claim unvalidated completion");
assert.ok(fs.existsSync(path.join(finishedPool,"slot-0.jsonl")));
console.log("PASS: absent recovery creates no marker; successful child exit remains journalled when slot release blocks completion");

for(const mode of ["already-exited","uncertain-exit-journal"]){
  const pool=path.join(scratch,mode+"-slots");
  config.journal=path.join(scratch,mode+".jsonl");
  config.steps.first.args=["-e","process.stdout.write('OK',()=>process.exit(0))","--","--model","reviewer-test"];write();
  let exitObserved=false;
  try{
    fs.writeSync=(fd,data,...args)=>{
      if(typeof data==="string"&&data.includes(mode==="already-exited"?'"event":"running"':'"event":"exited"'))throw new Error("injected final journal failure");
      return writeSync(fd,data,...args);
    };
    await assert.rejects(handoff(file,{jobRoot:scratch,slotRoot:pool,identifyProcess:(pid)=>{
      const end=Date.now()+10000;
      while(processIdentity(pid)!==null){if(Date.now()>end)throw new Error("fixture child did not exit");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}
      exitObserved=true;
      if(mode==="uncertain-exit-journal")throw new Error("injected identity uncertainty");
      return null;
    }}),error=>{
      assert.match(error.message,/injected final journal failure/);
      assert.doesNotMatch(error.message,/termination request was not delivered|child exit unconfirmed/);
      if(mode==="uncertain-exit-journal")assert.match(error.message,/Child exit confirmed.*validation has not run/);
      return true;
    });
  }finally{fs.writeSync=writeSync;}
  assert.equal(exitObserved,true);
  assert.equal(fs.readdirSync(pool).length,0,"confirmed close releases capacity even when identity and exit journal writes failed");
  assert.equal(fs.existsSync(lock),false);
}
console.log("PASS: real already-exited children have no false termination warning; uncertain registration plus exit-journal failure releases capacity");

{
  const { routeFailure } = await import("../../scripts/agent-handoff.mjs");
  assert.equal(routeFailure("working\nYou've hit your weekly limit - resets Sep 28\n"), "You've hit your weekly limit - resets Sep 28");
  assert.match(routeFailure('{"type":"error","message":"401 Unauthorized: Incorrect API key provided: sk-svcac***"}'), /401 Unauthorized/);
  assert.match(routeFailure("API Error: 400 claude-opus-5-5 requires Claude Code 2.1.280 or later"), /2\.1\.280/);
  assert.equal(routeFailure("TypeError: cannot read properties of undefined"), undefined, "an ordinary crash is not a route failure");
  for (const benign of ["GitHub authentication configured", "processed 401 files", "listening on port 429", "authentication succeeded"]) assert.equal(routeFailure(`crash\n${benign}`), undefined, `a benign line is not a route failure: ${benign}`);
  for (const failing of ["HTTP 429 from the API", "error: status 401", "Failed to authenticate: OAuth session expired and could not be refreshed", "authentication failed for this account"]) assert.equal(routeFailure(`working\n${failing}\n`), failing, `a route failure is named: ${failing}`);
  {
    const metadata = { type: "result", subtype: "success", is_error: true, terminal_reason: "api_error", session_id: "e7c82e28", modelUsage: { filler: "x".repeat(900) } };
    const limit = "You've hit your weekly limit · resets Oct 5, 1am (America/New_York)";
    const version = "API Error: 400 claude-opus-5-5 requires Claude Code 2.1.280 or later";
    assert.equal(routeFailure(JSON.stringify({ ...metadata, result: limit })), limit, "a long JSON metadata prefix does not hide the weekly-limit result");
    assert.match(routeFailure(JSON.stringify({ ...metadata, result: version }) + "\n" + JSON.stringify({ ...metadata, result: limit })), /weekly limit/, "the last failing result is named");
    assert.match(routeFailure(JSON.stringify({ ...metadata, result: version })), /2\.1\.280/, "a minimum-version result is named");
    assert.match(routeFailure(JSON.stringify({ ...metadata, error: { message: limit } })), /weekly limit/, "a nested error message is named");
    assert.match(routeFailure(JSON.stringify({ ...metadata, result: limit }).slice(300)), /weekly limit/, "a line cut mid-metadata still names the limit");
    assert.equal(routeFailure(JSON.stringify({ ...metadata, is_error: false, result: "OK" })), undefined, "an answered probe is not a route failure");
    assert.match(routeFailure(JSON.stringify({ ...metadata, result: "x".repeat(600) + " rate limit reached" })), /rate limit/, "a match beyond the display length stays in the excerpt");
    const retried = "Authentication failed; " + "retry context ".repeat(40) + "You've hit your weekly limit";
    assert.match(routeFailure(JSON.stringify({ ...metadata, result: retried })), /weekly limit/, "a usage limit after an earlier failure in one long message stays in the excerpt");
    assert.match(routeFailure(retried), /weekly limit/, "the same holds for a text line");
    for (const spanning of ["You have exceeded " + "allocation details; ".repeat(30) + "quota", "You've hit your " + "plan detail ".repeat(40) + "limit"]) {
      for (const input of [spanning, JSON.stringify({ ...metadata, result: spanning })]) {
        const excerpt = routeFailure(input);
        assert.ok(excerpt.length <= 400, "the excerpt stays capped");
        assert.match(excerpt, /exceeded .*quota|hit your .*limit/, "a usage-limit match longer than the cap keeps its classification");
      }
    }
  }
  const routeChild = path.join(scratch, "route-child.mjs");
  const launchedMarker =path.join(scratch, "route-child-launched");
  fs.writeFileSync(routeChild, `import fs from "node:fs"; let p=""; for await (const c of process.stdin) p+=c; const mode=process.argv[2]; const probe=p.startsWith("Reviewer route probe");
if(probe&&mode==="limited"){console.error("You've hit your weekly limit - resets Sep 28");process.exit(1);}
if(probe&&mode==="jsonlimited"){console.log(JSON.stringify({type:"result",is_error:true,terminal_reason:"api_error",modelUsage:{filler:"x".repeat(900)},result:"Authentication failed; "+"retry context ".repeat(40)+"You've hit your weekly limit - resets Oct 5"}));process.exit(1);}
if(probe&&mode==="silent"){setInterval(()=>{},1000);}
else if(probe&&mode==="mute"){process.exit(0);}
else if(probe){console.log("OK");process.exit(0);}
else{fs.writeFileSync(${JSON.stringify(launchedMarker)},"launched");console.log("reviewing");console.error("401 Unauthorized: Incorrect API key provided");process.exit(1);}`);
  const routeSlots = path.join(scratch, "route-slots");
  const plan = (mode) => ({ worktree, pr: 531, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", completedReviewRound: 0, maxSteps: 1, first: "review", journal: path.join(scratch, `route-${mode}.jsonl`), steps: { review: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [routeChild, mode, "--model", "reviewer-test"], prompt, next: [null] } } });
  const journalRows = (mode) => fs.readFileSync(path.join(scratch, `route-${mode}.jsonl`), "utf8").trim().split("\n").map(JSON.parse);
  const run = (mode) => { const planFile = path.join(scratch, `route-${mode}.json`); fs.writeFileSync(planFile, JSON.stringify(plan(mode))); return handoff(planFile, { jobRoot: scratch, slotRoot: routeSlots, probeTimeoutMs: 2000 }); };

  await assert.rejects(run("limited"), /Reviewer route reviewer-test unavailable before slot reservation: You've hit your weekly limit/);
  let rows = journalRows("limited");
  assert.equal(rows.some((row) => row.event === "reserved"), false, "a failed probe reserves no slot");
  assert.equal(fs.existsSync(launchedMarker), false, "a failed probe launches no reviewer");
  assert.match(rows.at(-1).reason, /weekly limit/, "the blocked row names the route's own error");

  await assert.rejects(run("jsonlimited"), /unavailable before slot reservation: .*weekly limit - resets Oct 5.*wait for the limit to reset/s, "a native JSON limit behind long metadata is named and classified as a usage limit");
  assert.match(journalRows("jsonlimited").at(-1).reason, /weekly limit - resets Oct 5.*wait for the limit to reset/s, "the blocked row keeps the limit classification");

  await assert.rejects(run("silent"), /unavailable before slot reservation: no answer within 2 seconds/);
  assert.equal(journalRows("silent").some((row) => row.event === "reserved"), false, "a probe timeout reserves no slot");

  await assert.rejects(run("mute"), /unavailable before slot reservation: exited 0 without answering OK \(no output\)/);
  assert.equal(journalRows("mute").some((row) => row.event === "reserved"), false, "a clean exit without an answer reserves no slot");
  assert.equal(fs.existsSync(launchedMarker), false, "a clean exit without an answer launches no reviewer");

  const { probeReviewerRoute } = await import("../../scripts/agent-handoff.mjs");
  const codexDir = fs.mkdtempSync(path.join(scratch, "probe-codex-"));
  fs.writeFileSync(path.join(codexDir, "exec"), `const i=process.argv.indexOf("-o");if(i>0)require("fs").writeFileSync(process.argv[i+1],"probe wrote the report");console.log("OK");`);
  for (const [label, extra] of [["awaited", {}], ["native", { nativeResult: "codex-jsonl" }]]) {
    const report = path.join(codexDir, `${label}-final.md`);
    const args = ["exec", "--json", "-o", report, "-"];
    await probeReviewerRoute({ model: "gpt-test", executable: process.execPath, args, ...extra }, args, { cwd: codexDir, env: process.env, timeoutMs: 10000 });
    assert.equal(fs.existsSync(report), false, `the ${label} Codex probe leaves the reviewer's report file unwritten`);
  }

  await assert.rejects(run("failing"), /Role review failed; route unavailable: 401 Unauthorized: Incorrect API key provided; inspect /);
  rows = journalRows("failing");
  assert.ok(rows.findIndex((row) => row.event === "route-probed") < rows.findIndex((row) => row.event === "reserved"), "the probe answers before the slot is reserved");
  assert.equal(fs.existsSync(launchedMarker), true);
  assert.match(rows.at(-1).reason, /route unavailable: 401 Unauthorized/, "the blocked row names the route failure from the process log");
  assert.equal(fs.readdirSync(routeSlots).length, 0, "the failed reviewer's slot is released");
}
console.log("PASS: an unanswering reviewer route is refused before slot reservation with its own error, and a reviewer's route failure is named in the blocked row");

{
  const lensRepo = path.join(scratch, "lens-repo");
  fs.mkdirSync(path.join(lensRepo, ".agents", "skills", "drive-web-editor"), { recursive: true });
  fs.writeFileSync(path.join(lensRepo, ".agents", "skills", "drive-web-editor", "driver.mjs"), "");
  const lensGit = (...args) => execFileSync("git", args, { cwd: lensRepo, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } });
  lensGit("init"); lensGit("add", "."); lensGit("commit", "-m", "lens fixture");
  const lensChild = path.join(scratch, "lens-child.mjs");
  fs.writeFileSync(lensChild, `import fs from "node:fs"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} fs.writeFileSync(process.argv[2], p); process.exit(1);`);
  const lensSlots = path.join(scratch, "lens-slots");
  let calls = 0;
  const passing = async () => { calls++; return { passed: true, failing: [] }; };
  const failing = async () => { calls++; return { passed: false, failing: ["FAIL  playwright chromium  — cannot launch"] }; };
  const run = async (name, step, editorPreflight) => {
    const seen = path.join(scratch, `lens-${name}.prompt`);
    const lensPrompt = path.join(scratch, `lens-${name}-prompt.txt`);
    fs.writeFileSync(lensPrompt, step.heading ? `Report format. Start with the heading \`### Adversarial review — ${step.heading} (<MODEL>)\`.` : "test fixture");
    delete step.heading;
    const plan = { worktree: lensRepo, pr: 531, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", completedReviewRound: 0, maxSteps: 1, first: "review", journal: path.join(scratch, `lens-${name}.jsonl`), steps: { review: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [lensChild, seen, "--model", "reviewer-test"], prompt: lensPrompt, next: [null], ...step } } };
    const planFile = path.join(scratch, `lens-${name}.json`);
    fs.writeFileSync(planFile, JSON.stringify(plan));
    let error;
    try { await handoff(planFile, { jobRoot: scratch, slotRoot: lensSlots, editorPreflight }); } catch (caught) { error = caught; }
    return { error, prompt: fs.existsSync(seen) ? fs.readFileSync(seen, "utf8") : null, journal: path.join(scratch, `lens-${name}.jsonl`) };
  };

  let result = await run("refused", { lens: "author-experience" }, failing);
  assert.match(result.error?.message ?? "", /Editor driver preflight failed.*playwright chromium/s, "a failing preflight names its check");
  assert.equal(result.prompt, null, "a failing preflight launches no reviewer");
  assert.equal(fs.existsSync(result.journal), false, "a failing preflight refuses before the journal");
  assert.equal(fs.existsSync(lensSlots) ? fs.readdirSync(lensSlots).length : 0, 0, "a failing preflight reserves no slot");

  calls = 0;
  result = await run("granted", { lens: "author-experience (short)", heading: "author-experience (short)" }, passing);
  assert.equal(calls, 1, "a lens step runs the driver preflight once");
  assert.match(result.prompt ?? "", /authorized these operations: author\b/, "a lens step gains the author editor operation");
  assert.match(result.prompt, /Editor delegation:/, "the reviewer prompt names the editor delegation");

  calls = 0;
  result = await run("declared", { lens: "author-experience", execution: [{ id: "ui", kind: "editor", maxRequests: 2, timeoutSeconds: 60 }] }, passing);
  assert.match(result.prompt ?? "", /authorized these operations: ui\./, "a declared editor operation is kept as written, without a second grant");
  assert.equal(calls, 1, "a declared editor operation is also preflighted");

  calls = 0;
  result = await run("plain", {}, passing);
  assert.equal(calls, 0, "a step without the lens runs no driver preflight");
  assert.doesNotMatch(result.prompt ?? "", /Editor delegation|Launcher execution service/, "a step without the lens is unchanged");

  result = await run("mismatch", { lens: "author-experience", heading: "undirected" }, passing);
  assert.match(result.error?.message ?? "", /lens author-experience disagrees with its prompt heading undirected/, "a lens that disagrees with the prompt heading is refused");
  assert.equal(result.prompt, null);
}
console.log("PASS: an author-experience lens step gains the editor delegation after a passing driver preflight, a failing preflight refuses before launch, and other steps are unchanged");
