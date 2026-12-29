// agent-tooling-timeout-ms: 300000
import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess, { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { runHandoff as actualRunHandoff, recordCoordinatorReport as actualRecord, reviewAccounting, readJournalRows } from "../../scripts/agent-handoff.mjs";
import { readRepos } from "../../repos.mjs";
import { roundState } from "../../skills/orchestrate-issues/review-checkpoint.mjs";

const launcher = fileURLToPath(new URL("../../scripts/agent-handoff.mjs", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-handoff-refused-"));
console.log(`Scratch repository: ${scratch}`);
const reposFile = path.join(scratch, "repos-off.json");
fs.writeFileSync(reposFile, JSON.stringify({ ...readRepos(), cutover: false }));
const OFF = readRepos(reposFile);
const runHandoff = (file) => actualRunHandoff(file, { repos: OFF, jobRoot: scratch, slotRoot: path.join(scratch, "slots") });
const recordCoordinatorReport = (journal, id, file) => actualRecord(journal, id, file, { repos: OFF });
const worktree = path.join(scratch, "repo");
fs.mkdirSync(worktree);
const git = (...args) => execFileSync("git", args, { cwd: worktree, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } });
git("init");
git("commit", "--allow-empty", "-m", "fixture");
const head = git("rev-parse", "HEAD").trim();
const jobDir = path.join(scratch, "repo.review-jobs", "pr-1948", "round-1");
fs.mkdirSync(jobDir, { recursive: true });
const threadUrl = `https://api.github.com/repos/${OFF.code}/issues/1948`;
const refusal = "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt: https://platform.openai.com/docs/guides/reasoning#advice-on-prompting";

const postedFile = path.join(jobDir, "posted.json");
{
  const real = childProcess.execFileSync;
  childProcess.execFileSync = function execFileSync(file, args, options) {
    const match = file === "gh" && args?.[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/.exec(args[1] ?? "");
    if (!match) return real.apply(this, arguments);
    const posted = fs.existsSync(postedFile) ? JSON.parse(fs.readFileSync(postedFile, "utf8")) : null;
    if (posted?.id !== Number(match[1])) throw new Error(`gh: comment ${match[1]} not found`);
    return options?.encoding ? JSON.stringify(posted) : Buffer.from(JSON.stringify(posted));
  };
  syncBuiltinESMExports();
}

const child = path.join(jobDir, "reviewer.mjs");
fs.writeFileSync(child, `import fs from "node:fs";
let p = ""; for await (const chunk of process.stdin) p += chunk;
if (p.startsWith("Reviewer route probe")) { console.log("OK"); process.exit(0); }
const [mode, posted, id, issueUrl, worktree] = process.argv.slice(2);
const completion = /Write (.*?) with the editor tool/.exec(p)[1];
const head = /reviewed head=([a-f0-9]+)/.exec(p)[1];
const token = /End your posted report with the line .(handoff-report-[0-9a-f-]+)./.exec(p)[1];
if (mode !== "refuse-early") {
  const body = ["### Adversarial review — undirected (reviewer-test)", "", "Round 1; reviewed head " + head + ".", "", "No findings.", ...(mode === "no-token" ? [] : ["", token])].join("\\n");
  fs.writeFileSync(posted, JSON.stringify({ id: Number(id), issue_url: issueUrl, created_at: new Date().toISOString(), body }));
  fs.writeFileSync(completion, JSON.stringify({ head: mode === "other-head" ? "0".repeat(40) : head, next: null, commentIds: [Number(id)], summary: "No findings; report posted." }));
}
console.log(JSON.stringify({ type: "error", message: ${JSON.stringify(refusal)} }));
console.log(JSON.stringify({ type: "turn.failed", error: { message: ${JSON.stringify(refusal)} } }));
if (mode === "dirty") fs.writeFileSync(worktree + "/stray.txt", "probe");
process.exit(1);
`);
const prompt = path.join(jobDir, "prompt.txt");
fs.writeFileSync(prompt, "test fixture");

const launch = (mode) => {
  const dir = path.join(jobDir, `launch-${mode}`);
  fs.mkdirSync(dir);
  fs.rmSync(postedFile, { force: true });
  const journal = path.join(dir, "journal.jsonl");
  const planFile = path.join(dir, "plan.json");
  const plan = { worktree, pr: 1948, completedReviewRound: 0, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", maxSteps: 1, first: "review-undirected", journal, steps: {
    "review-undirected": { role: "review", round: 1, reviewerId: "undirected", reviewers: ["undirected"], model: "reviewer-test", executable: process.execPath, args: [child, mode, postedFile, "7369398317", threadUrl, worktree, "--model", "reviewer-test"], prompt, next: [null] },
  } };
  fs.writeFileSync(planFile, JSON.stringify(plan));
  return { journal, planFile, plan, rows: () => readJournalRows(journal) };
};

{
  const { planFile, plan, rows, journal } = launch("post-then-refuse");
  await assert.doesNotReject(runHandoff(planFile), "a reviewer that posted its report before a refused final turn completes its launch");
  const list = rows();
  assert.deepEqual(list.map((row) => row.event).slice(-2), ["completed", "finished"], "the journal ends completed then finished");
  assert.equal(list.find((row) => row.event === "exited").code, 1);
  const completed = list.find((row) => row.event === "completed");
  assert.deepEqual(completed.commentIds, [7369398317]);
  assert.equal(completed.exitCode, 1, "the completion records the nonzero exit");
  assert.equal(completed.providerError, refusal, "the completion records the provider's error");
  assert.deepEqual(completed.completedRoundReviewers, { undirected: 1 });
  const accounting = reviewAccounting([{ file: journal, rows: list, plan }]);
  assert.deepEqual(accounting.rounds[0].completedReviewers, { undirected: 1 }, "the round counts the reviewer");
  assert.deepEqual(roundState([{ file: journal, rows: list, plan }]).blockers, []);
  console.log("PASS: a reviewer that posted its report and wrote its completion artifact before a refused final turn is journalled completed with its exit code and provider error");
}

for (const [mode, pattern, what] of [
  ["refuse-early", /Role review-undirected failed/, "a reviewer refused before it posted or wrote its artifact"],
  ["other-head", /Role review-undirected failed.*completion artifact/, "a reviewer whose artifact names another head"],
  ["no-token", /Role review-undirected failed.*report token/, "a reviewer whose posted comment does not end with the launch's report token"],
]) {
  const { planFile, rows } = launch(mode);
  await assert.rejects(runHandoff(planFile), pattern, what);
  const list = rows();
  assert.equal(list.at(-1).event, "blocked", `${what} is blocked`);
  assert.ok(!list.some((row) => row.event === "completed"), `${what} is not counted`);
}
{
  const { planFile, rows, journal } = launch("dirty");
  await assert.rejects(runHandoff(planFile), /Role review-undirected failed.*Review changed the frozen head or worktree/, "a reviewer that changed the worktree before its nonzero exit");
  const list = rows();
  assert.deepEqual(list.find((row) => row.event === "review-state-checked"), { ...list.find((row) => row.event === "review-state-checked"), headUnchanged: true, changedPaths: 1, installChanges: [] }, "the launcher journals the worktree it found");
  assert.equal(list.at(-1).event, "blocked");
  const before = fs.readFileSync(journal, "utf8");
  assert.throws(() => recordCoordinatorReport(journal, 7369398317, postedFile), /changed/, "record-report refuses a launch whose reviewer changed the worktree");
  assert.equal(fs.readFileSync(journal, "utf8"), before);
  fs.rmSync(path.join(worktree, "stray.txt"));
}
console.log("PASS: a nonzero exit without a posted report, a valid artifact, the launch's token or an unchanged worktree is still a failed launch, and record-report refuses it too");

const blockedDir = path.join(jobDir, "launch-undirected-1");
fs.mkdirSync(path.join(blockedDir, "handoff-0-review-RvULjf"), { recursive: true });
fs.mkdirSync(path.join(blockedDir, "completion-0-zqu1ya"), { recursive: true });
const blockedJournal = path.join(blockedDir, "journal.jsonl");
const blockedPlanFile = path.join(blockedDir, "plan.json");
const realHead = "3829cc86d48a98d7e85a993ab03499c24073590d";
const token = "handoff-report-7d0f0abc-53b7-4e90-b1f7-fc1741bb3ae8";
const output = path.join(blockedDir, "handoff-0-review-RvULjf", "process.log");
const completionFile = path.join(blockedDir, "completion-0-zqu1ya", "completion.json");
const thread = { repo: OFF.internal, number: 3016, issueUrl: `https://api.github.com/repos/${OFF.internal}/issues/3016` };
const coordinator = { pid: 45600, start: "639318735913166923" };
const blockedPlan = { worktree, pr: 3205, ticket: 3016, writer: "writer-test", writerEffort: "high", journal: blockedJournal, maxSteps: 1, first: "review", completedReviewRound: 1, reviewedHead: "806700f3093f749cb45bd8e7c52ad0d0e9af6e31", completedRoundReviews: 2, completedRoundReviewers: { blast: 1, boundaries: 1 }, plannedRoundReviewers: ["blast", "boundaries", "undirected"], finalCorrections: false, steps: {
  review: { role: "review", round: 1, reviewerId: "undirected", attempt: 1, reviewers: ["blast", "boundaries", "undirected"], model: "gpt-6.2-sol", executable: process.execPath, args: [], prompt, next: [null] },
} };
fs.writeFileSync(blockedPlanFile, JSON.stringify(blockedPlan));
const blockedRows = [
  { time: "2026-12-03T05:46:33.208Z", event: "coordinator", pid: coordinator.pid, processIdentity: coordinator, thread },
  { time: "2026-12-03T05:46:34.249Z", event: "launching", index: 0, step: "review", role: "review", model: "gpt-6.2-sol", round: 1, reviewerId: "undirected", attempt: 1, plannedReviewers: ["blast", "boundaries", "undirected"], completedRound: 1, reviewedHead: "806700f3093f749cb45bd8e7c52ad0d0e9af6e31", completedRoundReviews: 2, completedRoundReviewers: { blast: 1, boundaries: 1 }, plannedRoundReviewers: ["blast", "boundaries", "undirected"], finalCorrections: false, head: realHead, output, diagnostics: path.join(blockedDir, "handoff-0-review-RvULjf", "stderr.log"), completion: completionFile, args: ["exec", "--output-last-message", path.join(jobDir, "reviewer-undirected-1", "report.md"), "-"], reportNotBefore: "2026-12-03T05:46:34.249Z", reportToken: token },
  { time: "2026-12-03T05:46:41.823Z", event: "route-probed", index: 0, model: "gpt-6.2-sol" },
  { time: "2026-12-03T05:46:42.452Z", event: "reserved", index: 0, slot: path.join(scratch, "slots", "slot-1.jsonl"), token: "4f19b09b-e70f-4fde-a4f1-60144b27af82", owner: coordinator },
  { time: "2026-12-03T05:46:43.045Z", event: "running", index: 0, step: "review", pid: 46620, startedAt: "2026-12-03T05:46:43.045Z", head: realHead, output, completion: completionFile },
  { time: "2026-12-03T05:46:43.046Z", event: "identified", index: 0, step: "review", childIdentity: { pid: 46620, start: "639318736024591226" }, token: "4f19b09b-e70f-4fde-a4f1-60144b27af82" },
  { time: "2026-12-03T06:03:36.986Z", event: "exited", index: 0, step: "review", code: 1, signal: null },
  { time: "2026-12-03T06:04:31.986Z", event: "probe-checkouts-removed", index: 0, step: "review", directory: path.join(jobDir, "reviewer-undirected-1"), files: 53299, links: 36, elapsedMs: 54174 },
  { time: "2026-12-03T06:04:31.987Z", event: "blocked", reason: `Role review failed; inspect ${output}` },
];
const writeRows = (list) => fs.writeFileSync(blockedJournal, list.map((row) => JSON.stringify(row)).join("\n") + "\n");
const completion = { head: realHead, next: null, commentIds: [7369398317], summary: "Hold PR #3205 at the reviewed head. Two behavior regressions and a choice-test mutation gap were confirmed." };
const readBack = path.join(blockedDir, "read-back-7369398317.json");
const report = `### Adversarial review — undirected (gpt-6.2-sol)\n\nRound 1; reviewed head ${realHead}.\n\nTwo behavior regressions.\n\n${token}`;
const comment = ({ id = 7369398317, issue_url = thread.issueUrl, created_at = "2026-12-03T06:03:00Z", body = report } = {}) => fs.writeFileSync(readBack, JSON.stringify({ id, issue_url, created_at, body }));
const reset = () => {
  writeRows(blockedRows);
  fs.writeFileSync(completionFile, JSON.stringify(completion));
  fs.writeFileSync(output, [{ type: "item.completed", item: { type: "command_execution", status: "completed" } }, { type: "error", message: refusal }, { type: "turn.failed", error: { message: refusal } }].map((row) => JSON.stringify(row)).join("\n") + "\n");
  fs.writeFileSync(blockedPlanFile, JSON.stringify(blockedPlan));
  comment();
};
const refuses = (pattern, what, prepare) => {
  reset();
  prepare();
  const before = fs.readFileSync(blockedJournal, "utf8");
  assert.throws(() => recordCoordinatorReport(blockedJournal, 7369398317, readBack), pattern, what);
  assert.equal(fs.readFileSync(blockedJournal, "utf8"), before, `a refusal writes nothing (${what})`);
};
const withRows = (edit) => () => { const list = structuredClone(blockedRows); edit(list); writeRows(list); };

refuses(/completion artifact/, "a launch whose completion artifact is missing is refused", () => fs.rmSync(completionFile));
refuses(/completion artifact/, "a completion artifact naming another head is refused", () => fs.writeFileSync(completionFile, JSON.stringify({ ...completion, head: "0".repeat(40) })));
refuses(/completion artifact/, "a completion artifact naming another comment is refused", () => fs.writeFileSync(completionFile, JSON.stringify({ ...completion, commentIds: [7] })));
refuses(/completion artifact/, "a completion artifact naming no comment is refused", () => fs.writeFileSync(completionFile, JSON.stringify({ ...completion, commentIds: [] })));
refuses(/end with the launch's report token/, "a comment without the launch's report token is refused", () => comment({ body: report.replace(token, "") }));
refuses(/name reviewed head/, "a comment naming another head is refused", () => comment({ body: report.split(realHead).join("0".repeat(40)) }));
refuses(/not review thread/, "a comment on another thread is refused", () => comment({ issue_url: `https://api.github.com/repos/${OFF.internal}/issues/77` }));
refuses(/read-back is comment/, "a read-back of another comment is refused", () => comment({ id: 7369398318 }));
refuses(/outside launch 0's run/, "a comment created before the launch is refused", () => comment({ created_at: "2026-12-03T05:40:00Z" }));
refuses(/outside launch 0's run/, "a comment created after the reviewer exited is refused", () => comment({ created_at: "2026-12-03T06:05:00Z" }));
refuses(/does not end/, "a launch that exited 0 and was blocked for another reason is refused", withRows((list) => { list.find((row) => row.event === "exited").code = 0; }));
refuses(/stopped/, "a launch the launcher stopped is refused", withRows((list) => { list.find((row) => row.event === "exited").stopped = true; }));
refuses(/changed/, "a launch whose reviewer changed the reviewed worktree is refused", withRows((list) => { list.splice(list.findIndex((row) => row.event === "exited") + 1, 0, { time: "2026-12-03T06:03:37.000Z", event: "review-state-checked", index: 0, step: "review", headUnchanged: true, changedPaths: 3, installChanges: [] }); }));
refuses(/no launcher plan/, "a journal no plan names is refused", () => fs.writeFileSync(blockedPlanFile, JSON.stringify({ ...blockedPlan, journal: path.join(blockedDir, "other.jsonl") })));
refuses(/another reason/, "a nonzero exit blocked by a delegated execution failure is refused", withRows((list) => { list.at(-1).reason = "Delegated test run failed to drain; inspect the service log"; }));
refuses(/another reason/, "a nonzero exit blocked for another step is refused", withRows((list) => { list.at(-1).reason = list.at(-1).reason.replace("Role review failed", "Role implement failed"); }));
refuses(/journalled no check/, "a report checked after the exit with no journalled worktree check is refused", withRows((list) => { list.at(-1).reason += "; its report is not counted: git status failed"; }));
refuses(/drain is not confirmed/, "a launch with an undrained execution service is refused", withRows((list) => { list.splice(list.findIndex((row) => row.event === "running"), 0, { time: "2026-12-03T05:46:42.900Z", event: "execution-service", index: 0, step: "review", directory: path.join(scratch, "service") }); }));
refuses(/does not end/, "a journal with no exited row is refused", withRows((list) => { list.splice(list.findIndex((row) => row.event === "exited"), 1); }));
console.log("PASS: record-report refuses a nonzero exit without a valid artifact, the launch's own report on its thread during its run, or an unchanged worktree");

reset();
const sibling = (reviewerId, completedRoundReviewers, minute) => {
  const at = (second) => `2026-12-03T05:${minute}:${second}.000Z`;
  const reviewed = "806700f3093f749cb45bd8e7c52ad0d0e9af6e31";
  const before = Object.keys(completedRoundReviewers).filter((id) => id !== reviewerId);
  return { file: path.join(jobDir, `launch-${reviewerId}-1`, "journal.jsonl"), plan: { ...blockedPlan, steps: { review: { ...blockedPlan.steps.review, reviewerId } } }, rows: [
    { time: at("00"), event: "coordinator", thread },
    { time: at("01"), event: "launching", index: 0, step: "review", role: "review", round: 1, reviewerId, attempt: 1, plannedReviewers: ["blast", "boundaries", "undirected"], completedRound: before.length ? 1 : 0, reviewedHead: before.length ? reviewed : null, head: reviewed },
    { time: at("02"), event: "running", index: 0, step: "review", head: reviewed },
    { time: at("03"), event: "exited", index: 0, step: "review", code: 0 },
    { time: at("04"), event: "completed", index: 0, step: "review", head: reviewed, next: null, commentIds: [minute], summary: "Findings posted.", reviewerId, attempt: 1, completedRound: 1, reviewedHead: reviewed, completedRoundReviews: Object.keys(completedRoundReviewers).length, completedRoundReviewers, plannedRoundReviewers: ["blast", "boundaries", "undirected"], finalCorrections: false },
    { time: at("05"), event: "finished" },
  ] };
};
const siblings = [sibling("blast", { blast: 1 }, 10), sibling("boundaries", { blast: 1, boundaries: 1 }, 20)];
const accountingBefore = reviewAccounting([...siblings, { file: blockedJournal, rows: readJournalRows(blockedJournal), plan: blockedPlan }]);
assert.deepEqual(accountingBefore.rounds[0].completedReviewers, { blast: 1, boundaries: 1 }, "before the record, the refused reviewer has no completion");
execFileSync(process.execPath, [launcher, "record-report", blockedJournal, "7369398317", readBack], { encoding: "utf8", windowsHide: true });
const recorded = readJournalRows(blockedJournal);
assert.deepEqual(recorded.map((row) => row.event).slice(-4), ["blocked", "completed", "report-posted", "finished"]);
const completed = recorded.find((row) => row.event === "completed");
assert.deepEqual({ ...completed, readBackSha256: undefined, recordedAt: undefined }, { time: "2026-12-03T06:03:36.986Z", event: "completed", index: 0, step: "review", head: realHead, next: null, commentIds: [], summary: completion.summary, reviewerId: "undirected", attempt: 1, completedRound: 1, reviewedHead: realHead, completedRoundReviews: 3, completedRoundReviewers: { blast: 1, boundaries: 1, undirected: 1 }, plannedRoundReviewers: ["blast", "boundaries", "undirected"], pendingReviewers: [], finalCorrections: false, postedBy: "reviewer", exitCode: 1, providerError: refusal, commentId: 7369398317, readBackSha256: undefined, recordedAt: undefined }, "the completion is dated at the reviewer's exit and records its exit code and provider error");
const postedRow = recorded.find((row) => row.event === "report-posted");
assert.deepEqual({ ...postedRow, time: undefined, readBackSha256: undefined }, { time: undefined, readBackSha256: undefined, event: "report-posted", index: 0, step: "review", head: realHead, commentId: 7369398317, postedBy: "reviewer" });
const after = [...siblings, { file: blockedJournal, rows: recorded, plan: blockedPlan }];
assert.deepEqual(reviewAccounting(after).rounds[0].completedReviewers, { blast: 1, boundaries: 1, undirected: 1 }, "the round counts the refused reviewer");
assert.deepEqual(reviewAccounting(after).completions.find((entry) => entry.file === blockedJournal).comments, [7369398317]);
assert.deepEqual(roundState(after).blockers, []);
assert.throws(() => recordCoordinatorReport(blockedJournal, 7369398317, readBack), /does not end/, "a recorded journal is not recorded twice");
reset();
fs.writeFileSync(completionFile, JSON.stringify({ ...completion, commentIds: [7369398316, 7369398317] }));
recordCoordinatorReport(blockedJournal, 7369398317, readBack);
assert.deepEqual(readJournalRows(blockedJournal).map((row) => row.event).slice(-3), ["completed", "report-posted", "finished"], "an artifact naming the report among several comments completes from the report's read-back");
console.log("PASS: record-report completes a journal blocked by a nonzero exit after the reviewer posted, and the round counts the reviewer");
fs.rmSync(scratch, { recursive: true, force: true });
