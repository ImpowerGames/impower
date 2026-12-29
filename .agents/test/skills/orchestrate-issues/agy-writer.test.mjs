import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { processIdentity } from "../../../../scripts/reviewer-slots.mjs";
import { resolveReviewer } from "../../../scripts/reviewer-defaults.mjs";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "agy-writer-")));
const defaults = run.readWriterDefaults();
const GB = 2 ** 30;
const COORDINATOR = "local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const CONV_ID = "5e1d2c3b-4a59-4687-8796-a5b4c3d2e1f0";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const waitFor = (test, what, ms = 30000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`); sleep(100); } };
const write = (name, value) => { const file = path.join(tmp, name); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return file; };
const started = [];

try {
  const standIn = write("fake-agy.mjs", [
    'import fs from "node:fs";',
    'const arg = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : undefined; };',
    'const stop = arg("--stop");',
    'const mode = arg("--mode") || "success";',
    'const model = arg("--model");',
    'const conv = arg("--conversation") || ' + JSON.stringify(CONV_ID) + ";",
    'fs.readFileSync(0, "utf8");',
    'console.log(JSON.stringify({ event: "init", conversation_id: conv, init: { model, permission_mode: "always-proceed" } }));',
    'const finish = () => {',
    '  if (mode === "success") console.log(JSON.stringify({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "done" } }));',
    '  else if (mode === "failed") console.log(JSON.stringify({ event: "result", result: { conversation_id: conv, status: "ERROR", error: "provider failure" } }));',
    '  process.exit(0);',
    '};',
    'if (!stop) finish();',
    'const deadline = Date.now() + 120000;',
    'const tick = () => { if (fs.existsSync(stop) || Date.now() > deadline) finish(); else setTimeout(tick, 100); };',
    "tick();",
  ].join("\n"));

  const fresh = (name, { issue = 300, coordinatorMode = "bypassPermissions", withHooks = true, ticketWriter, writerModel } = {}) => {
    const dir = path.join(tmp, name);
    fs.mkdirSync(path.join(dir, "artifacts"), { recursive: true });
    git(tmp, "init", "-q", "-b", "main", dir);
    if (withHooks) {
      fs.mkdirSync(path.join(dir, ".agents"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".agents", "hooks.json"), "{}\n");
    }
    git(dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "base");
    const file = path.join(dir, "artifacts", "run.json");
    run.initRecord({
      record: file,
      checkout: dir,
      repository: "acme/widgets",
      issue,
      coordinator: COORDINATOR,
      harness: "claude",
      coordinatorModel: "claude-opus-5-6",
      coordinatorEffort: "high",
      coordinatorMode,
      slug: "gemini-writer-test",
      invocation: `Use orchestrate-issues for #${issue}. Assign #12 to neon.`,
      ...(writerModel && { writerModel }),
      ...(ticketWriter && { ticketWriter }),
    }, { defaults, freeBytes: 40 * GB, totalMemory: 64 * GB });
    const change = (fn) => run.updateRecord(file, { expectRevision: run.readRecord(file).revision, coordinator: COORDINATOR }, fn).output;
    return { dir, file, artifacts: path.join(dir, "artifacts"), change };
  };

  const snapFor = (number, effort = "Medium") => ({
    repository: "acme/widgets",
    issue: { number: 300, state: "open" },
    originMain: "abc",
    tickets: [{ number, title: `ticket ${number}`, state: "open", parent: 300, container: false, effort, delivered: false, blockers: [], prs: [], worktrees: [] }],
  });
  const preFor = (model, number, effort = "medium") => [{ route: "agy-cli", model, verdicts: [{ ticket: number, effort, verdict: "available" }] }];
  const agyArgs = (model, effort, extra = []) => [standIn, "--model", model, "--effort", effort, "--output-format", "stream-json", "--dangerously-skip-permissions", ...extra];

  assert.throws(
    () => fresh("bad-effort", { ticketWriter: ["12=carbon:xhigh"] }),
    /Effort xhigh for #12 is not one gemini-4-carbon runs at: low, medium, high/
  );
  const f12 = fresh("ticket-12", { ticketWriter: ["12=neon:medium"] });
  const rec12 = run.readRecord(f12.file);
  assert.deepEqual(rec12.ticketWriters["12"], { model: "gemini-4-neon", effort: "medium", source: "invocation" });
  const plan12 = run.planDispatch({ record: rec12, snapshot: snapFor(12), preflights: preFor("gemini-4-neon", 12), freeBytes: 100 * GB, defaults, env: {} });
  const entry12 = plan12.tickets.find((t) => t.number === 12);
  assert.deepEqual([entry12.action, entry12.route, entry12.model, entry12.effort], ["dispatch", "agy-cli", "gemini-4-neon", "medium"]);
  const rev12 = resolveReviewer({ writer: entry12.model, writerEffort: entry12.effort }, root, { setting: { platform: "win32" } });
  assert.deepEqual([rev12.reviewer, rev12.reviewerEffort], ["claude-opus-5-6", "medium"]);

  const planFile12 = write("plan-12.json", plan12);
  const wt12 = path.join(f12.dir, "wt-12");
  f12.change((r) => run.claim(r, { plan: planFile12, ticket: 12, worktree: wt12, branch: "feat/12-neon-writer", artifactParent: f12.artifacts }));
  const prompt12 = write("prompt-12.txt", run.brief(run.readRecord(f12.file), planFile12, 12, [], defaults));
  assert.match(fs.readFileSync(prompt12, "utf8"), /Route: agy-cli, model gemini-4-neon at effort medium/);
  f12.change((r) => { r.coordinator.permissionMode = "auto"; });
  assert.throws(
    () => f12.change((r) => run.launch(r, { ticket: 12, executable: process.execPath, args: agyArgs("gemini-4-neon", "medium"), prompt: prompt12 })),
    /coordinator runs in auto permission mode, not bypassPermissions/
  );
  f12.change((r) => { r.coordinator.permissionMode = "bypassPermissions"; });
  const noHooks = fresh("no-hooks", { withHooks: false, ticketWriter: ["12=neon:medium"] });
  const noHooksPlan = write("no-hooks-plan.json", run.planDispatch({ record: run.readRecord(noHooks.file), snapshot: snapFor(12), preflights: preFor("gemini-4-neon", 12), freeBytes: 100 * GB, defaults, env: {} }));
  noHooks.change((r) => run.claim(r, { plan: noHooksPlan, ticket: 12, worktree: path.join(noHooks.dir, "wt-12"), branch: "feat/12-no-hooks", artifactParent: noHooks.artifacts }));
  const noHooksPrompt = write("no-hooks-prompt.txt", run.brief(run.readRecord(noHooks.file), noHooksPlan, 12, [], defaults));
  assert.throws(
    () => noHooks.change((r) => run.launch(r, { ticket: 12, executable: process.execPath, args: agyArgs("gemini-4-neon", "medium"), prompt: noHooksPrompt })),
    /lacks \.agents\/hooks\.json/
  );
  fs.mkdirSync(wt12, { recursive: true });
  assert.throws(
    () => f12.change((r) => run.launch(r, { ticket: 12, executable: process.execPath, args: agyArgs("gemini-4-neon", "medium"), prompt: prompt12 })),
    /lacks \.agents\/hooks\.json/
  );
  fs.rmSync(wt12, { recursive: true, force: true });

  const stop1 = path.join(tmp, "stop-1");
  const launched = f12.change((r) => run.launch(r, { ticket: 12, executable: process.execPath, args: agyArgs("gemini-4-neon", "medium", ["--stop", stop1, "--mode", "success"]), prompt: prompt12 })).owner;
  started.push({ stop: stop1, pid: launched.handle.pid });
  assert.ok(Number.isInteger(launched.handle.pid) && launched.handle.start, "launch records process identity");
  const out1 = path.join(launched.handle.launchDir, "out.jsonl");
  waitFor(() => fs.existsSync(out1) && fs.readFileSync(out1, "utf8").includes("conversation_id"), "stand-in agy init row");
  const recAfterSnap = run.recordSessions(f12.file);
  assert.equal(recAfterSnap.tickets[12].owner.conversationId, CONV_ID, "run record captures conversationId from init row");
  assert.equal(recAfterSnap.tickets[12].owner.sessionId, CONV_ID);
  fs.writeFileSync(stop1, "");
  waitFor(() => run.ownerStatus(run.readRecord(f12.file).tickets[12].owner).status === "exited", "stand-in agy writer exit");

  const reconciledSuccess = f12.change((r) => run.reconcile(r, { ticket: 12 }));
  assert.equal(reconciledSuccess.outcome, "started and ended");
  assert.equal(reconciledSuccess.status, "SUCCESS");
  assert.equal(reconciledSuccess.conversationId, CONV_ID);

  assert.throws(
    () => run.openWriter(f12.file, { coordinator: COORDINATOR, expectRevision: run.readRecord(f12.file).revision, ticket: 12 }),
    new RegExp(`has no desktop session.*${CONV_ID}.*transcript\\.jsonl`)
  );

  const answerFile = write("resume-prompt.txt", "Continue after check.");
  for (const flag of ["--conversation", "--resume", "-r", "-c", "--continue", `--conversation=${CONV_ID}`]) {
    assert.throws(
      () => run.resumeWriter(f12.file, { coordinator: COORDINATOR, expectRevision: run.readRecord(f12.file).revision, ticket: 12, executable: process.execPath, args: [flag, ...(flag.includes("=") ? [] : [CONV_ID]), ...agyArgs("gemini-4-neon", "medium")], prompt: answerFile }),
      /supplies --conversation with the conversation id/
    );
  }
  let capturedResume = null;
  const stop2 = path.join(tmp, "stop-2");
  const resumed = run.resumeWriter(f12.file, {
    coordinator: COORDINATOR,
    expectRevision: run.readRecord(f12.file).revision,
    ticket: 12,
    executable: process.execPath,
    args: agyArgs("gemini-4-neon", "medium", ["--stop", stop2, "--mode", "failed"]),
    prompt: answerFile,
    spawner: (opts) => { capturedResume = opts.args; return run.startDetachedWriter(opts); },
  });
  started.push({ stop: stop2, pid: resumed.pid });
  assert.equal(resumed.started, true);
  assert.deepEqual(capturedResume.filter((a, i) => a === "--conversation" || capturedResume[i - 1] === "--conversation"), ["--conversation", CONV_ID], "resume passes --conversation with the recorded id");
  fs.writeFileSync(stop2, "");
  waitFor(() => run.ownerStatus(run.readRecord(f12.file).tickets[12].owner).status === "exited", "resumed agy writer exit");
  const reconciledFailed = f12.change((r) => run.reconcile(r, { ticket: 12 }));
  assert.equal(reconciledFailed.outcome, "failed");
  assert.equal(reconciledFailed.status, "ERROR");
  assert.equal(reconciledFailed.error, "provider failure");

  const fUnc = fresh("unconfirmed", { ticketWriter: ["12=neon:low"] });
  const planUnc = write("plan-unc.json", run.planDispatch({ record: run.readRecord(fUnc.file), snapshot: snapFor(12, "Low"), preflights: preFor("gemini-4-neon", 12, "low"), freeBytes: 100 * GB, defaults, env: {} }));
  const pendingUnc = fUnc.change((r) => run.claim(r, { plan: planUnc, ticket: 12, worktree: path.join(fUnc.dir, "wt-12"), branch: "feat/12-unc", artifactParent: fUnc.artifacts }));
  const launchDirUnc = run.launchDirOf(pendingUnc, 12);
  fs.mkdirSync(launchDirUnc, { recursive: true });
  fs.writeFileSync(path.join(launchDirUnc, "prompt.txt"), "prompt");
  fs.writeFileSync(path.join(launchDirUnc, "out.jsonl"), `${JSON.stringify({ event: "init", conversation_id: CONV_ID, init: { model: "gemini-4-neon", permission_mode: "always-proceed" } })}\n`);
  const uncLaunch = fUnc.change((r) => run.reconcile(r, { ticket: 12, census: () => [] }));
  assert.equal(uncLaunch.outcome, "unconfirmed");
  assert.equal(uncLaunch.conversationId, CONV_ID);
  assert.equal(run.readRecord(fUnc.file).tickets[12].owner, null);
  assert.equal(run.readRecord(fUnc.file).tickets[12].pending, null);

  const resumeUncDir = path.join(f12.artifacts, "resume-unc");
  fs.mkdirSync(resumeUncDir, { recursive: true });
  fs.writeFileSync(path.join(resumeUncDir, "out.jsonl"), `${JSON.stringify({ event: "init", conversation_id: CONV_ID })}\n`);
  f12.change((r) => { r.tickets[12].owner.resuming = { id: "res-unc", launchDir: resumeUncDir, time: new Date().toISOString(), contactNote: "" }; });
  const uncResume = f12.change((r) => run.reconcile(r, { ticket: 12, census: () => [] }));
  assert.equal(uncResume.outcome, "unconfirmed");
  assert.equal(run.readRecord(f12.file).tickets[12].owner.resuming, undefined);

  console.log("PASS: agy-cli writer preflight resolution, launch, resume, reconcile, open and hook/bypass checks");
} finally {
  for (const { stop } of started) try { fs.writeFileSync(stop, ""); } catch {}
  for (const { pid } of started) { try { waitFor(() => !processIdentity(pid), `stand-in ${pid} to exit`, 15000); } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
