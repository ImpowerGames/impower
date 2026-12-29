import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startCoordinator } from "../../scripts/start-coordinator.mjs";

const scripts = fileURLToPath(new URL("../../scripts", import.meta.url));
const handoff = path.join(scripts, "agent-handoff.mjs");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-coordinator-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const worktree = path.join(dir, "worktree");
  const job = path.join(dir, "job");
  fs.mkdirSync(worktree);
  fs.mkdirSync(job);
  const plan = path.join(job, "handoff.json");
  fs.writeFileSync(plan, JSON.stringify({ worktree }));
  return { worktree, job, plan };
}

function fakeSpawn(pid) {
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.pid = pid;
    child.unref = () => { child.unrefed = true; };
    calls.at(-1).child = child;
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  return { calls, spawn };
}

function fakeExec(reply = "0 4242\n") {
  const calls = [];
  const exec = (command, args, options) => {
    calls.push({ command, args, options });
    return typeof reply === "function" ? reply(command, args, options) : reply;
  };
  return { calls, exec };
}

test("on Windows the handoff starts through hidden Win32_Process.Create outside the tool process tree", async (t) => {
  const { worktree, job, plan } = fixture(t);
  const { calls: spawnCalls, spawn } = fakeSpawn(1);
  const { calls, exec } = fakeExec("0 4242\n");
  const result = await startCoordinator(plan, job, { spawn, exec, platform: "win32" });
  assert.equal(spawnCalls.length, 0);
  assert.equal(calls.length, 1);
  const [{ command, args, options }] = calls;
  assert.equal(command, "powershell.exe");
  assert.equal(options.windowsHide, true);
  assert.equal(options.env.LAUNCH_CWD, worktree);
  const script = args.at(-1);
  assert.match(script, /\$s = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @\{ ShowWindow = \[uint16\]0 \};/);
  assert.match(script, /Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @\{ [^}]*ProcessStartupInformation = \$s \}/);
  const stdout = path.join(job, "handoff.coordinator.out.log");
  const stderr = path.join(job, "handoff.coordinator.err.log");
  assert.equal(
    options.env.LAUNCH_COMMAND,
    `cmd.exe /d /s /c ""${process.execPath}" "${handoff}" "${plan}" 1> "${stdout}" 2> "${stderr}""`,
  );
  assert.equal(result.pid, 4242);
  assert.equal(result.stdout, stdout);
  assert.equal(result.stderr, stderr);
  assert.ok(fs.existsSync(result.stdout) && fs.existsSync(result.stderr));
});

test("elsewhere the handoff itself starts detached and hidden", async (t) => {
  const { worktree, job, plan } = fixture(t);
  const { calls, spawn } = fakeSpawn(77);
  const result = await startCoordinator(plan, job, { spawn, platform: "linux" });
  const [{ command, args, options, child }] = calls;
  assert.equal(command, process.execPath);
  assert.deepEqual(args, [handoff, plan]);
  assert.equal(options.windowsHide, true);
  assert.equal(options.detached, true);
  assert.equal(options.cwd, worktree);
  assert.equal(child.unrefed, true);
  assert.equal(result.pid, 77);
});

test("a plan already started from this job directory is refused before anything spawns", async (t) => {
  const { job, plan } = fixture(t);
  const { calls, exec } = fakeExec("0 1\n");
  await startCoordinator(plan, job, { exec, platform: "win32" });
  await assert.rejects(startCoordinator(plan, job, { exec, platform: "win32" }), /EEXIST/);
  assert.equal(calls.length, 1);
});

test("a log left by an earlier launch refuses the start and keeps its contents", async (t) => {
  for (const kept of ["handoff.coordinator.out.log", "handoff.coordinator.err.log"]) {
    const { job, plan } = fixture(t);
    fs.writeFileSync(path.join(job, kept), "earlier diagnostics\n");
    const { calls, exec } = fakeExec("0 1\n");
    await assert.rejects(startCoordinator(plan, job, { exec, platform: "win32" }), /EEXIST/);
    assert.equal(calls.length, 0);
    assert.deepEqual(fs.readdirSync(job).sort(), [kept, "handoff.json"].sort());
    assert.equal(fs.readFileSync(path.join(job, kept), "utf8"), "earlier diagnostics\n");
    await assert.rejects(startCoordinator(plan, job, { exec, platform: "win32" }), /EEXIST/);
  }
});

test("relative paths, a missing job directory and a plan without a worktree are refused", async (t) => {
  const { job, plan } = fixture(t);
  const { calls, exec } = fakeExec("0 1\n");
  const io = { exec, platform: "win32" };
  await assert.rejects(startCoordinator("handoff.json", job, io), /absolute/);
  await assert.rejects(startCoordinator(plan, "job", io), /absolute/);
  await assert.rejects(startCoordinator(plan, path.join(job, "missing"), io), /ENOENT|not a directory/);
  fs.writeFileSync(plan, JSON.stringify({}));
  await assert.rejects(startCoordinator(plan, job, io), /worktree/);
  assert.equal(calls.length, 0);
});

test("on Windows a failed Win32_Process.Create cleans up logs so the plan can be started again", async (t) => {
  const { job, plan } = fixture(t);
  await assert.rejects(startCoordinator(plan, job, { exec: () => "2 0\n", platform: "win32" }), /Win32_Process\.Create returned 2/);
  assert.deepEqual(fs.readdirSync(job), ["handoff.json"]);
  const { calls, exec } = fakeExec("0 9\n");
  assert.equal((await startCoordinator(plan, job, { exec, platform: "win32" })).pid, 9);
  assert.equal(calls.length, 1);
});

test("on Windows unsafe command-line characters are refused before creating logs or invoking WMI", async (t) => {
  const { job, plan } = fixture(t);
  fs.writeFileSync(plan, JSON.stringify({ worktree: path.join(job, "bad&dir") }));
  const { calls, exec } = fakeExec("0 9\n");
  await assert.rejects(startCoordinator(plan, job, { exec, platform: "win32" }), /command line would interpret/);
  assert.equal(calls.length, 0);
  assert.deepEqual(fs.readdirSync(job), ["handoff.json"]);
});

test("elsewhere a spawn that never started is reported and the plan can be started again", async (t) => {
  const { job, plan } = fixture(t);
  const spawn = () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("error", new Error("spawn node ENOENT")));
    return child;
  };
  await assert.rejects(startCoordinator(plan, job, { spawn, platform: "linux" }), /ENOENT/);
  assert.deepEqual(fs.readdirSync(job), ["handoff.json"]);
  const { calls, spawn: working } = fakeSpawn(9);
  assert.equal((await startCoordinator(plan, job, { spawn: working, platform: "linux" })).pid, 9);
  assert.equal(calls.length, 1);
});
