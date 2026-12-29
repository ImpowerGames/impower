import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { once } from "node:events";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { processIdentity } from "../../../scripts/reviewer-slots.mjs";
import { goneWithin } from "./fixtures/gone-within.mjs";
import { readRepos } from "../../repos.mjs";
import { sessionDir } from "../../skills/drive-web-editor/session-dir.mjs";
import { readJournals, roundState } from "../../skills/orchestrate-issues/review-checkpoint.mjs";
import { stopExitHandler } from "../../skills/drive-web-editor/driver.mjs";
import { readUsageLimitEvidence } from "../../scripts/reviewer-defaults.mjs";

const launcher = fileURLToPath(new URL("../../scripts/agent-handoff.mjs", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-handoff-drain-"));
console.log(`Scratch directory: ${scratch}`);

const stop = async (code, verifyStopped) => {
  const messages = [], failures = [];
  let removed = false;
  await stopExitHandler("state.json", 42324, { remove: () => { removed = true; }, log: (message) => messages.push(message), fail: (failure) => failures.push(failure), verifyStopped })(code);
  return { messages, failures, removed };
};
const gone = await stop(255, async () => ({ stopped: true }));
assert.equal(gone.removed, true, `a 255 exit whose whole tree is gone removes the record: ${gone.messages.join(" | ")}`);
assert.deepEqual(gone.failures, [], "a 255 exit whose whole tree is gone is a successful stop");
assert.ok(gone.messages.includes("stopped"), gone.messages.join(" | "));
const survivor = await stop(255, async () => ({ stopped: false, reason: "pid 47420 of its tree still run" }));
assert.deepEqual([survivor.removed, survivor.failures], [false, [1]], "a survivor keeps the record and fails the stop");
assert.match(survivor.messages.join(" | "), /could not stop pid 42324 \(exit 255; pid 47420 of its tree still run\); the record is kept/);
const unchecked = await stop(255, async () => { throw new Error("census failed"); });
assert.deepEqual([unchecked.removed, unchecked.failures], [false, [1]], "a tree that cannot be checked keeps the record");
const unverified = await stop(255);
assert.deepEqual([unverified.removed, unverified.failures], [false, [1]], "without a census a nonzero exit stays a failure");
assert.deepEqual((await stop(0)).failures, [], "a zero exit still stops");
console.log("PASS: a nonzero taskkill exit is a stop only when no process of the tree remains");

const driver = await import("../../skills/drive-web-editor/driver.mjs");
assert.equal(typeof driver.treeSurvivors, "function", "the driver exports treeSurvivors");
const before = [{ pid: 10, ppid: 1, start: "1000" }, { pid: 11, ppid: 10, start: "1001" }, { pid: 12, ppid: 11, start: "1002" }, { pid: 20, ppid: 10, start: "900" }, { pid: 30, ppid: 1, start: "500" }];
assert.deepEqual(driver.treeSurvivors(before, [{ pid: 20, ppid: 10, start: "900" }, { pid: 30, ppid: 1, start: "500" }], 10), [], "unrelated processes are no survivors");
assert.deepEqual(driver.treeSurvivors(before, [{ pid: 12, ppid: 11, start: "1002" }], 10).map((row) => row.pid), [12], "a member still running survives");
assert.deepEqual(driver.treeSurvivors(before, [{ pid: 12, ppid: 5, start: "3000" }], 10), [], "a member's pid reused by a later process is gone");
assert.deepEqual(driver.treeSurvivors(before, [{ pid: 40, ppid: 11, start: "2000" }], 10).map((row) => row.pid), [40], "a child a member started after the census survives");
assert.deepEqual(driver.treeSurvivors(before, [{ pid: 12, ppid: 11, start: null }], 10).map((row) => row.pid), [12], "a member whose creation time is unknown survives");
assert.equal(driver.treeSurvivors(before, [], 99), null, "a root missing from the census leaves the tree unknown");
let calls = 0;
const settling = await driver.treeStopped(before, 10, { table: async () => (++calls === 1 ? [{ pid: 12, ppid: 11, start: "1002" }] : []), waitMs: 1 });
assert.deepEqual([settling.stopped, calls], [true, 2], "a member still exiting is read again");
const stuck = await driver.treeStopped(before, 10, { table: async () => [{ pid: 12, ppid: 11, start: "1002" }], attempts: 2, waitMs: 1 });
assert.deepEqual(stuck, { stopped: false, reason: "pid 12 of its tree still run" });
const readings = [[{ pid: 40, ppid: 10, start: "2000" }], [{ pid: 41, ppid: 40, start: "2100" }], [{ pid: 41, ppid: 40, start: "2100" }]];
let reading = 0;
const handedOn = await driver.treeStopped([{ pid: 10, ppid: 1, start: "1000" }], 10, { table: async () => readings[Math.min(reading++, 2)], attempts: 3, waitMs: 1 });
assert.deepEqual(handedOn, { stopped: false, reason: "pid 41 of its tree still run" }, "a survivor's own child is still found after the survivor exits");
const generations = [[{ pid: 40, ppid: 10, start: "2000" }, { pid: 41, ppid: 40, start: "2100" }, { pid: 42, ppid: 41, start: "2200" }], [{ pid: 42, ppid: 41, start: "2200" }]];
let generation = 0;
const nested = await driver.treeStopped([{ pid: 10, ppid: 1, start: "1000" }], 10, { table: async () => generations[Math.min(generation++, 1)], attempts: 3, waitMs: 1 });
assert.deepEqual(nested, { stopped: false, reason: "pid 42 of its tree still run" }, "every new generation in a reading stays a member");
const collision = await driver.treeStopped([{ pid: 10, ppid: 1, start: "1000" }, { pid: 40, ppid: 10, start: "1100" }], 10, { table: async () => [{ pid: 40, ppid: 10, start: "2000" }], attempts: 3, waitMs: 1 });
assert.deepEqual(collision, { stopped: false, reason: "pid 40 of its tree still run" }, "a new child reusing a member's pid stays a member");
assert.deepEqual(driver.treeSurvivors([{ pid: 10, ppid: 1, start: "1000" }, { pid: 40, ppid: 10, start: "1100" }], [{ pid: 40, ppid: 5, start: "3000" }, { pid: 50, ppid: 40, start: "3100" }], 10), [], "a child of a reused member pid is not the tree's");
if (process.platform === "win32") {
  const table = await driver.windowsProcessTable();
  const self = table.find((row) => row.pid === process.pid);
  assert.ok(self && self.ppid === process.ppid && /^\d+$/.test(self.start), "the Windows census lists this process with its parent and creation time");
}
console.log("PASS: the tree census names a member still running, a child started after it, and nothing else");

const env = { ...process.env, IMPOWER_DRIVER_HOME: path.join(scratch, "driver-home") };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await goneWithin({ pid: 4242, start: "1000" }, { ms: 0, identify: () => ({ pid: 4242, start: "2000" }) });
await goneWithin({ pid: 4242, start: "1000" }, { ms: 0, identify: () => null });
const exiting = [{ pid: 4242, start: "1000" }, null];
await goneWithin({ pid: 4242, start: "1000" }, { identify: () => exiting.shift() });
assert.equal(exiting.length, 0, "a process still exiting is read again");
const own = processIdentity(process.pid);
await assert.rejects(goneWithin(own, { ms: 0 }), (error) => error.message.includes(`PID ${own.pid} never disappeared: the process started at ${own.start} still runs`) && error.message.includes(path.basename(fileURLToPath(import.meta.url))), "a process that really survives fails the wait by name");
await assert.rejects(goneWithin({ pid: 4242 }, { identify: () => null }), /needs the identity read while the process ran/);
console.log("PASS: the wait for an exited process ends when its PID passes to another process and names a real survivor");

const exitedProcess = async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], { stdio: "ignore", windowsHide: true });
  const identity = processIdentity(child.pid);
  const exitedAt = await new Promise((resolve) => child.once("exit", () => resolve(Date.now())));
  assert.ok(identity, "the stand-in process was identified while it ran");
  await goneWithin(identity);
  return { identity, exitedAt };
};
const standIns = await Promise.all([exitedProcess(), exitedProcess(), exitedProcess(), exitedProcess()]);
const [launcherGone, upChild, stopped, serverLauncher] = standIns.map((standIn) => standIn.identity);
const recordedAt = new Date(Math.min(...standIns.map((standIn) => standIn.exitedAt)) - 1000);
const closedPorts = async (count) => {
  const servers = [];
  try {
    const drawn = [];
    for (let i = 0; i < count; i++) {
      const server = net.createServer();
      servers.push(server);
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      drawn.push(server.address().port);
    }
    return drawn;
  } finally {
    await Promise.all(servers.map((server) => (server.listening ? new Promise((resolve) => server.close(resolve)) : Promise.resolve())));
  }
};
const [editorPort, playerPort, hmrPort] = await closedPorts(3);
const ports = { editor: editorPort, player: playerPort, hmr: hmrPort };
assert.equal(new Set(Object.values(ports)).size, 3, "the fixture draws three distinct closed ports");
const head = "85c2ec9b2930617de3da95c4e78da826498855c4";
const thread = { repo: "ImpowerGames/impower-internal", number: 1091, issueUrl: "https://api.github.com/repos/ImpowerGames/impower-internal/issues/1091" };
const goodComment = (t, id) => ({ id, issue_url: t.issueUrl, body: `Report for ${head}` });

const fixture = (name, { thread, coordinator = launcherGone, state, planName = "plan.json", session: withSession = true, startedIdentity = upChild, downPids = [stopped.pid], datedAt = recordedAt, alsoBlockedBy = null, stateChecked = true, stateRow = {}, probeCleanup = "removed", planStep = {}, launchingRow = {}, runningRow = {}, exitedRow = {} } = {}) => {
  const launchDir = path.join(scratch, name, "round-1", "launch-ax-1");
  const execution = path.join(launchDir, "handoff-0-review", "execution-x");
  const session = path.join(execution, "editor-author-x");
  fs.mkdirSync(session, { recursive: true });
  fs.writeFileSync(path.join(session, "up.started.json"), JSON.stringify({ phase: "running", pid: startedIdentity.pid, identity: startedIdentity }));
  const sessionId = `review-${name}`;
  let stateFile = null;
  if (withSession) {
    fs.writeFileSync(path.join(session, "session.json"), JSON.stringify({ root: scratch, session: sessionId, driver: "driver.mjs" }));
    fs.writeFileSync(path.join(session, "up.log"), `launching dev servers (same-origin) pid ${serverLauncher.pid} → http://localhost:${ports.editor}\nREADY http://localhost:${ports.editor}   (mode: same-origin)\n`);
    if (state) {
      stateFile = path.join(sessionDir({ root: scratch, session: sessionId, env }), "state.json");
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify({ url: `http://localhost:${ports.editor}`, pid: serverLauncher.pid, mode: "same-origin", ports, startedAt: Date.now() - 600000, session: sessionId, ...state }));
    }
  }
  fs.writeFileSync(path.join(session, "down.log"), downPids.map((pid) => `SUCCESS: The process with PID ${pid} (child process of PID ${startedIdentity.pid}) has been terminated.`).join("\n") + `\ncould not stop pid ${downPids.at(-1)} (exit 255); the record is kept\n`);
  for (const file of [path.join(session, "up.started.json"), path.join(session, "down.log"), path.join(session, "up.log"), stateFile]) if (file && fs.existsSync(file)) fs.utimesSync(file, datedAt, datedAt);
  const journal = path.join(launchDir, "journal.jsonl");
  const completion = path.join(launchDir, "completion.json");
  fs.writeFileSync(completion, JSON.stringify({ head, next: null, commentIds: [6302234332], summary: "Author-experience review complete; no findings." }));
  fs.writeFileSync(path.join(launchDir, planName), JSON.stringify({ journal, steps: { "review-ax": { role: "review", next: [null], ...planStep } } }));
  const at = (s) => `2026-10-20T21:${String(s).padStart(2, "0")}:00.000Z`;
  const rows = [
    { time: at(37), event: "coordinator", pid: coordinator.pid, processIdentity: coordinator, ...(thread ? { thread } : {}) },
    { time: at(37), event: "launching", index: 0, step: "review-ax", role: "review", round: 1, reviewerId: "ax", attempt: 1, plannedReviewers: ["ax"], completedRound: 0, reviewedHead: null, completedRoundReviews: null, completedRoundReviewers: null, plannedRoundReviewers: null, finalCorrections: false, head, completion, ...launchingRow },
    { time: at(37), event: "reserved", index: 0 },
    { time: at(37), event: "execution-service", index: 0, head, directory: execution, operations: [{ id: "author", kind: "editor" }] },
    { time: at(37), event: "running", index: 0, step: "review-ax", pid: 1, head, ...runningRow },
    { time: at(43), event: "exited", index: 0, step: "review-ax", code: 0, signal: null, executionDrained: false, ...exitedRow },
    ...(stateChecked ? [{ time: at(43), event: "review-state-checked", index: 0, step: "review-ax", headUnchanged: true, changedPaths: 0, installChanges: [], ...stateRow }] : []),
    {
      removed: { time: at(43), event: "probe-checkouts-removed", index: 0, step: "review-ax" },
      failed: { time: at(43), event: "probe-cleanup-failed", index: 0, step: "review-ax", directory: execution, reason: "Reservation transaction unavailable at guard.json: EEXIST", recoveryCommand: "node .agents/scripts/reviewer-probe-cleanup.mjs" },
      skipped: { time: at(43), event: "probe-cleanup-skipped", index: 0, step: "review-ax", directory: execution, skipped: true },
    }[probeCleanup],
    { time: at(43), event: "blocked", reason: `Editor shutdown unverified; preserve ${session} and inspect ${path.join(session, "down.log")}${alsoBlockedBy ? `; ${alsoBlockedBy}` : ""}` },
  ];
  fs.writeFileSync(journal, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  return { journal, execution, session, stateFile, jobDir: path.join(scratch, name) };
};
const journalRows = (journal) => fs.readFileSync(journal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const confirm = (journal) => spawnSync(process.execPath, [launcher, "confirm-drained", journal], { encoding: "utf8", windowsHide: true, env });
const refusedUnchanged = async (journal, act, pattern, label) => {
  const before = fs.readFileSync(journal, "utf8");
  const outcome = await Promise.resolve().then(act).then((value) => (value && "status" in value && "stderr" in value ? value : { status: 0, stderr: JSON.stringify(value) }), (error) => ({ status: 1, stderr: error.message }));
  assert.notEqual(outcome.status, 0, `${label}: confirm-drained refuses (${outcome.stderr})`);
  assert.match(outcome.stderr, pattern, `${label}: ${outcome.stderr}`);
  assert.equal(fs.readFileSync(journal, "utf8"), before, `${label}: the journal is unchanged`);
};

const plain = fixture("launch-plain", { state: {} });
assert.ok(roundState(readJournals(plain.jobDir)).blockers.some((b) => /shutdown is not confirmed \(executionDrained false\)/.test(b)), "the checkpoint refuses the journal before the confirmation");

const handoff = await import("../../scripts/agent-handoff.mjs");
const quietCensus = () => [{ pid: process.pid, ppid: process.ppid, start: null, commandLine: "node" }];
const standInPids = new Set([launcherGone, upChild, stopped, serverLauncher].map((identity) => identity.pid));
const probeStandIns = (pid) => (standInPids.has(pid) ? null : processIdentity(pid));
const confirmWith = (journal, options) => handoff.confirmExecutionDrained(journal, { identifyProcess: probeStandIns, env, ...options });

const withLiveProcess = async (args, check) => {
  const child = spawn(process.execPath, ["-e", "process.on('disconnect', () => process.exit(0)); process.send(process.pid)", ...args], {
    stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true,
  });
  const exited = once(child, "exit");
  try {
    const [pid] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(30_000) }),
      exited.then(([code]) => { throw new Error(`child exited before reporting its PID (${code})`); }),
    ]);
    assert.equal(pid, child.pid);
    const identity = processIdentity(pid);
    assert.equal(identity?.pid, pid, "the ready child has a process identity");
    const identifyProcess = candidate => candidate === pid ? processIdentity(pid) : probeStandIns(candidate);
    return await check(identity, identifyProcess);
  } finally {
    if (child.connected) child.disconnect();
    await exited;
  }
};
await withLiveProcess([plain.execution], async (identity, identifyProcess) => {
  await refusedUnchanged(plain.journal, () => confirm(plain.journal), /name the execution directory/, "a process naming the execution directory");
  const started = path.join(plain.session, "attempt.started.json");
  fs.writeFileSync(started, JSON.stringify({ phase: "running", pid: identity.pid, identity }));
  await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: quietCensus, identifyProcess }), /recorded in .*attempt\.started\.json, is still running/, "a recorded identity still running");
  fs.rmSync(started);
  const laterLog = path.join(plain.session, "retry", "down.log");
  fs.mkdirSync(path.dirname(laterLog));
  fs.writeFileSync(laterLog, `ERROR: The process with PID ${identity.pid} could not be terminated.\n`);
  await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: quietCensus, identifyProcess }), /named in .*down\.log, is in use by a process that may predate that record/, "a down.log PID still in use");
  fs.rmSync(path.dirname(laterLog), { recursive: true });
});
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: () => { throw new Error("CIM unavailable"); }, env }), /process census failed \(CIM unavailable\)/, "a census that fails");
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: quietCensus, env, identifyProcess: () => { throw new Error("Process start identity unavailable"); } }), /cannot be probed|start identity/, "an identity probe that fails");
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: quietCensus, env, probePort: async () => { throw new Error("no answer"); } }), /port \d+, recorded in .*, cannot be probed \(no answer\)/, "a port that cannot be probed");
const orphanOf = (pid, start) => () => [...quietCensus(), { pid: 999999, ppid: pid, group: 0, sessionId: 0, start, commandLine: "node vite" }];
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: orphanOf(serverLauncher.pid, "1"), env }), new RegExp(`PID 999999 \\(descended from recorded PID ${serverLauncher.pid}\\) still runs`), "a server orphaned by its launcher");
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: () => [...quietCensus(), { pid: 999999, ppid: 1, group: serverLauncher.pid, sessionId: serverLauncher.pid, start: null, commandLine: "node vite" }], env }), /descended from recorded PID/, "a reparented server still in its launcher's session");
await refusedUnchanged(plain.journal, () => confirmWith(plain.journal, { census: orphanOf(serverLauncher.pid, null), env }), /descended from recorded PID/, "a child whose creation time is unknown");
const keptLive = fixture("launch-kept-live", { state: { pid: process.pid, startedAt: Date.now() } });
await refusedUnchanged(keptLive.journal, () => confirmWith(keptLive.journal, { census: quietCensus, env }), /the server launcher .*state\.json records, may still run/, "the driver record's launcher still running");
const listener = net.createServer((socket) => socket.end("alive"));
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
try {
  const answering = fixture("launch-answering", { state: { ports: { ...ports, hmr: listener.address().port } } });
  await refusedUnchanged(answering.journal, () => confirm(answering.journal), new RegExp(`port ${listener.address().port}, recorded in .*state\\.json, still accepts connections`), "a server still answering on a recorded port");
} finally { await new Promise((resolve) => listener.close(resolve)); }
const marked = fixture("launch-marked");
fs.writeFileSync(`${marked.journal}.confirm-drained`, JSON.stringify({ processIdentity: processIdentity(process.pid) }));
await refusedUnchanged(marked.journal, () => confirm(marked.journal), /another confirm-drained \(PID \d+\) is running on it/, "a confirmation already running");
fs.writeFileSync(`${marked.journal}.confirm-drained`, JSON.stringify({ processIdentity: launcherGone }));
const replaced = await confirmWith(marked.journal, { census: quietCensus, env });
assert.equal(replaced.confirmed.event, "execution-drained", "a marker whose run is gone is replaced");
assert.equal(fs.existsSync(`${marked.journal}.confirm-drained`), false, "the marker goes when the run ends");
const running = fixture("launch-running", { coordinator: processIdentity(process.pid) });
await refusedUnchanged(running.journal, () => confirm(running.journal), /launcher \(PID \d+\) is still running/, "a launcher still running");
console.log("PASS: confirm-drained refuses while any process of the service may run, and writes nothing");

{
  const helper = pathToFileURL(fileURLToPath(new URL("../../../scripts/detached-launch.mjs", import.meta.url))).href;
  const slots = new URL("../../../scripts/reviewer-slots.mjs", import.meta.url).href;
  const serve = "require('node:net').createServer((c) => c.end('alive')).listen(0, '127.0.0.1')";
  const lead = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(serve)}], { stdio: 'ignore', windowsHide: true }).unref(); setTimeout(() => process.exit(0), 500)`;
  const body = process.platform === "win32" ? serve : lead;
  const launch = `const { spawnDetached } = await import(${JSON.stringify(helper)}); const { processIdentity } = await import(${JSON.stringify(slots)}); const p = spawnDetached(process.execPath, ['-e', ${JSON.stringify(body)}], { stdio: 'ignore' }); console.log(JSON.stringify(processIdentity(p.pid))); p.unref(); setTimeout(() => process.exit(0), 1500);`;
  const starter = spawn(process.execPath, ["--input-type=module", "-e", launch], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const starterIdentity = processIdentity(starter.pid);
  let printed = "";
  starter.stdout.on("data", (data) => { printed += data; });
  const starterExitedAt = await new Promise((resolve) => starter.once("exit", () => resolve(Date.now())));
  const detachedIdentity = JSON.parse(printed);
  const detached = detachedIdentity.pid;
  await sleep(1500);
  const recorded = process.platform === "win32" ? starterIdentity : detachedIdentity;
  await goneWithin(recorded);
  const census = handoff.processCensus();
  const survivors = census.filter((p) => (process.platform === "win32" ? p.pid === detached && p.ppid === starterIdentity.pid : p.sessionId === detached));
  try {
    assert.ok(survivors.length, `the detached server outlives the recorded launcher ${recorded.pid}`);
    const orphaned = fixture("launch-detached", { session: false, startedIdentity: recorded, downPids: [recorded.pid], datedAt: new Date(starterExitedAt - 1000) });
    await refusedUnchanged(orphaned.journal, () => confirm(orphaned.journal), new RegExp(`PID ${survivors[0].pid} \\(descended from recorded PID ${recorded.pid}\\)`), "a real detached server whose launcher is gone");
  } finally {
    for (const p of handoff.processCensus().filter((p) => p.ppid === detached || p.pid === detached || p.sessionId === detached)) {
      console.log(`Stopping fixture process ${p.pid} under ${scratch}`);
      try { process.kill(p.pid); } catch {}
    }
  }
}
console.log("PASS: a detached server outliving its recorded launcher holds the confirmation");

let settled = confirm(plain.journal);
for (let attempt = 1; settled.status !== 0 && /descended from recorded PID/.test(settled.stderr) && attempt < 10; attempt++) {
  console.log(`retrying after a transient child of a reused PID: ${settled.stderr.trim()}`);
  await sleep(2000);
  settled = confirm(plain.journal);
}
assert.equal(settled.status, 0, settled.stderr);
const drained = journalRows(plain.journal).find((row) => row.event === "execution-drained");
assert.ok(drained && drained.index === 0 && drained.directory === plain.execution, "the confirmation names the launch and its execution directory");
assert.equal(drained.confirmedBy.host, os.hostname(), "the confirmation records who confirmed it");
assert.deepEqual(drained.census.identities.map((entry) => entry.pid), [upChild.pid], "the evidence lists each recorded identity");
assert.ok([...drained.census.identities, ...drained.census.pids].every((entry) => ["absent", "reused"].includes(entry.state)), "each is absent or, when its PID passed to a newer process, reused");
assert.deepEqual(drained.census.pids.map((entry) => entry.pid).sort((a, b) => a - b), [stopped.pid, serverLauncher.pid].sort((a, b) => a - b), "the evidence lists each PID taskkill acted on and the server launcher, not a down.log parent");
assert.deepEqual(drained.census.servers.map((entry) => [entry.record, entry.pid]), [["kept", serverLauncher.pid]], "the evidence names the driver's kept record");
assert.deepEqual(drained.census.ports.map((entry) => entry.port).sort((a, b) => a - b), Object.values(ports).sort((a, b) => a - b), "the evidence lists each recorded port as closed");
assert.match(journalRows(plain.journal).at(-1).reason ?? "", /Drain confirmed; the review completion was not recorded: its coordinator row names no review thread/);
const state = roundState(readJournals(plain.jobDir));
assert.ok(!state.blockers.some((b) => /shutdown is not confirmed/.test(b)), `the checkpoint accepts the confirmed drain: ${state.blockers.join("; ")}`);
const retried = confirm(plain.journal);
assert.equal(retried.status, 0, retried.stderr);
assert.equal(journalRows(plain.journal).filter((row) => row.event === "execution-drained").length, 1, "a retry records no second confirmation");
const ticks = (ms) => String(BigInt(Math.floor(ms)) * 10000n + 621355968000000000n);
const reusedParent = fixture("launch-reused-parent");
const childOf = (pid, at) => ({ pid: 999999, ppid: pid, start: ticks(at), commandLine: "node" });
const heldAt = Date.now();
const holder = { pid: stopped.pid, ppid: 4, start: ticks(heldAt), commandLine: "svchost" };
await refusedUnchanged(reusedParent.journal, () => confirmWith(reusedParent.journal, { census: () => [...quietCensus(), childOf(stopped.pid, Date.now())], env }), /PID 999999 \(descended from recorded PID \d+\)/, "a newer child of an absent recorded PID");
await refusedUnchanged(reusedParent.journal, () => confirmWith(reusedParent.journal, { census: () => [...quietCensus(), holder, childOf(stopped.pid, heldAt - 1000)], env }), /PID 999999 \(descended from recorded PID \d+\)/, "a child older than the PID's new holder");
const later = await confirmWith(reusedParent.journal, { census: () => [...quietCensus(), holder, childOf(stopped.pid, heldAt + 1000)], env });
assert.equal(later.confirmed.event, "execution-drained", "a child of a PID held by a newer process does not hold the confirmation");
if (process.platform === "win32") {
  const unreadable = (pid) => (asked) => { if (asked === pid) throw new Error("Process start identity unavailable"); return probeStandIns(asked); };
  const censusDated = fixture("launch-census-dated");
  const withRow = (start) => () => [...quietCensus(), { pid: upChild.pid, ppid: 4, start, commandLine: "" }];
  await refusedUnchanged(censusDated.journal, () => confirmWith(censusDated.journal, { census: withRow(String(BigInt(upChild.start) + 5000n)), identifyProcess: unreadable(upChild.pid), env }), /recorded in .*up\.started\.json, is still running/, "a census creation time matching the recorded identity");
  await refusedUnchanged(censusDated.journal, () => confirmWith(censusDated.journal, { census: quietCensus, identifyProcess: unreadable(upChild.pid), env }), new RegExp(`PID ${upChild.pid} cannot be probed`), "an unreadable PID the census does not list");
  const dated = await confirmWith(censusDated.journal, { census: withRow(ticks(Date.now())), identifyProcess: unreadable(upChild.pid), env });
  assert.deepEqual(dated.confirmed.census.identities.map((entry) => [entry.pid, entry.state, entry.dated]), [[upChild.pid, "reused", "census"]], "a later census creation time is a reuse");
}
const raced = fixture("launch-raced");
const sequence = (...readings) => { let reading = 0; return () => readings[Math.min(reading++, readings.length - 1)](); };
await refusedUnchanged(raced.journal, () => confirmWith(raced.journal, { census: sequence(quietCensus, () => [...quietCensus(), childOf(stopped.pid, Date.now())]), env }), /PID 999999 \(descended from recorded PID \d+\)/, "a child started after the first census");
await refusedUnchanged(raced.journal, () => confirmWith(raced.journal, { census: sequence(quietCensus, () => [...quietCensus(), { pid: stopped.pid, ppid: 4, start: ticks(recordedAt.getTime() - 60000), commandLine: "node" }]), env }), new RegExp(`recorded PID ${stopped.pid} is held by a process the last census cannot show is newer than the records naming it`), "a recorded PID the last census shows held by an older process");
const chained = fixture("launch-chained");
const chain = [{ pid: 999001, ppid: stopped.pid, start: ticks(Date.now() - 3000), commandLine: "cmd" }, { pid: 999002, ppid: 999001, start: ticks(Date.now() - 2000), commandLine: "npm" }, { pid: 999003, ppid: 999002, start: ticks(Date.now() - 1000), commandLine: "vite" }];
await refusedUnchanged(chained.journal, () => confirmWith(chained.journal, { census: sequence(() => [...quietCensus(), ...chain], () => [...quietCensus(), chain[2]]) }), /PID 999003 \(descended from recorded PID \d+\)/, "a leaf whose intermediates exited between the censuses");
assert.equal(handoff.onlyDrainFailures("Editor shutdown unverified; preserve C:/x/editor-a and inspect C:/x/editor-a/down.log"), true);
assert.equal(handoff.onlyDrainFailures("Editor shutdown unverified; preserve C:/x/editor-a and inspect C:/x/editor-a/down.log; Editor shutdown unverified; preserve C:/x/editor-b and inspect driver state"), true, "two editor sessions that failed to stop");
assert.equal(handoff.onlyDrainFailures("Editor shutdown unverified; preserve C:/x/editor-a and inspect C:/x/editor-a/down.log; Execution refused: reviewed head or worktree changed"), false, "a changed frozen worktree as well");
assert.equal(handoff.onlyDrainFailures("Execution refused: reviewed head or worktree changed"), false, "no shutdown failure at all");
assert.equal(handoff.onlyDrainFailures("Child exit confirmed (code 0); reservation retained at C:/slot: busy; Editor shutdown unverified; preserve C:/x and inspect C:/x/down.log"), false, "a retained reservation as well");
const frozenChanged = fixture("launch-frozen-changed", { thread, alsoBlockedBy: "Execution refused: reviewed head or worktree changed" });
const notCompleted = await confirmWith(frozenChanged.journal, { census: quietCensus, env, readComment: goodComment });
assert.equal(notCompleted.confirmed.event, "execution-drained", "the drain itself is still confirmed");
assert.equal(notCompleted.ended, "blocked", "a review blocked by more than its drain is not completed");
assert.match(notCompleted.reason, /blocked by more than the drain.*Execution refused: reviewed head or worktree changed/);
assert.equal(journalRows(frozenChanged.journal).some((row) => row.event === "completed"), false);
if (process.platform === "win32") {
  const helper = pathToFileURL(fileURLToPath(new URL("../../../scripts/detached-launch.mjs", import.meta.url))).href;
  const serve = "setInterval(() => {}, 1000)";
  const late = `const { spawnDetached } = await import(${JSON.stringify(helper)}); setTimeout(() => { const p = spawnDetached(process.execPath, ['-e', ${JSON.stringify(serve)}], { stdio: 'ignore' }); console.log(p.pid); p.unref(); setTimeout(() => process.exit(0), 500); }, 2500);`;
  const original = spawn(process.execPath, ["--input-type=module", "-e", late], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const originalIdentity = processIdentity(original.pid);
  const lateChild = fixture("launch-late-child", { startedIdentity: originalIdentity, downPids: [originalIdentity.pid], session: false, datedAt: new Date() });
  let printed = "";
  original.stdout.on("data", (data) => { printed += data; });
  await new Promise((resolve) => original.once("exit", resolve));
  await goneWithin(originalIdentity);
  const wrapper = Number(printed.trim());
  try {
    assert.ok(handoff.processCensus().some((p) => p.pid === wrapper && p.ppid === originalIdentity.pid), "the late child outlives the original that started it");
    await refusedUnchanged(lateChild.journal, () => confirm(lateChild.journal), new RegExp(`descended from recorded PID ${originalIdentity.pid}`), "a child an original process started after the records");
  } finally {
    for (const p of handoff.processCensus().filter((p) => p.pid === wrapper || p.ppid === wrapper)) {
      console.log(`Stopping fixture process ${p.pid} under ${scratch}`);
      try { process.kill(p.pid); } catch {}
    }
  }
}
console.log("PASS: confirm-drained records the drain, who confirmed it and the evidence, and the checkpoint accepts it");

const reviewed = fixture("launch-reviewed", { thread, planName: "handoff.plan", state: {} });
const offThread = await confirmWith(reviewed.journal, { census: quietCensus, env, readComment: () => ({ issue_url: thread.issueUrl.replace("1091", "1092"), body: `Report for ${head}` }) });
assert.equal(offThread.ended, "blocked", "a report that does not verify on the review thread leaves the completion unrecorded");
let verifiedAt = null;
const slowComment = (...args) => { const until = Date.now() + 20; while (Date.now() < until); verifiedAt = Date.now(); return goodComment(...args); };
const result = await confirmWith(reviewed.journal, { census: quietCensus, env, readComment: slowComment });
assert.equal(result.ended, "finished", `a retry records the completion: ${result.reason ?? ""}`);
const rows = journalRows(reviewed.journal);
assert.equal(rows.filter((row) => row.event === "execution-drained").length, 1, "the drain is confirmed once");
const completed = rows.find((row) => row.event === "completed");
assert.deepEqual([completed.time, completed.reviewerId, completed.commentIds, completed.completedRound, completed.reviewedHead, completed.drainConfirmed], ["2026-10-20T21:43:00.000Z", "ax", [6302234332], 1, head, true], "the completion is dated at the reviewer's exit");
assert.ok(Date.parse(completed.recordedAt) >= verifiedAt, "recordedAt is taken after the report was verified");
assert.deepEqual(roundState(readJournals(reviewed.jobDir)).blockers, [], "the round completes and nothing blocks the checkpoint");
await refusedUnchanged(reviewed.journal, () => confirm(reviewed.journal), /already confirmed/, "a finished journal");
console.log("PASS: a clean review blocked only by its drain completes once the drain is confirmed and its report verifies");

{
  const model = "gemini-4-neon", effort = "high", conversationId = "0f6c2a51-9b7e-4d3a-8c21-5e4f3a2b1c0d";
  const launchProfile = path.join(scratch, "agy-launch-profile");
  const logs = path.join(launchProfile, "brain", conversationId, ".system_generated", "logs");
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, "transcript.jsonl"), [{ type: "USER_INPUT", content: "prompt" }, { type: "PLANNER_RESPONSE", model: `${model}-${effort}` }].map((row) => JSON.stringify(row)).join("\n") + "\n");
  const stream = path.join(scratch, "gemini-drained-process.log");
  fs.writeFileSync(stream, [{ event: "init", conversation_id: conversationId, init: { permission_mode: "always-proceed", model } }, { event: "result", result: { status: "SUCCESS", response: `Report for ${head}` } }].map((row) => JSON.stringify(row)).join("\n") + "\n");
  const gemini = fixture("launch-gemini", { thread, state: {}, planStep: { nativeResult: "agy-stream-json", effort }, launchingRow: { model, reviewerEffort: effort, agyAppDataDir: launchProfile }, runningRow: { output: stream } });
  const prior = process.env.ANTIGRAVITY_APP_DATA_DIR;
  process.env.ANTIGRAVITY_APP_DATA_DIR = path.join(scratch, "agy-recovery-profile");
  let recovered;
  try { recovered = await confirmWith(gemini.journal, { census: quietCensus, env, readComment: goodComment }); }
  finally { if (prior === undefined) delete process.env.ANTIGRAVITY_APP_DATA_DIR; else process.env.ANTIGRAVITY_APP_DATA_DIR = prior; }
  assert.equal(recovered.ended, "finished", `a Gemini review completes from a shell with another app data directory: ${recovered.reason ?? ""}`);
  assert.equal(journalRows(gemini.journal).filter((row) => row.event === "completed").length, 1, "the Gemini review is counted once");
}
{
  const quotaStream = path.join(scratch, "gemini-quota-process.log");
  fs.writeFileSync(quotaStream, [{ event: "init", conversation_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", init: { permission_mode: "always-proceed", model: "gemini-4-neon" } }, { event: "result", result: { status: "ERROR", response: "", error: "RESOURCE_EXHAUSTED: quota reached" } }].map((row) => JSON.stringify(row)).join("\n") + "\n");
  const quota = fixture("launch-gemini-quota", { thread, state: {}, planStep: { nativeResult: "agy-stream-json", effort: "high" }, launchingRow: { model: "gemini-4-neon", reviewerEffort: "high" }, runningRow: { output: quotaStream }, exitedRow: { code: 1 } });
  const drained = await confirmWith(quota.journal, { census: quietCensus, env, readComment: goodComment });
  assert.equal(drained.ended, "blocked", "a Gemini reviewer that exited with a usage limit is not counted once its drain is confirmed");
  assert.match(journalRows(quota.journal).at(-1).reason, /exited with code 1; Role review-ax failed; route unavailable: RESOURCE_EXHAUSTED: quota reached/, "the drain's blocked row keeps the provider's usage limit");
  assert.equal(readUsageLimitEvidence(quota.journal, "claude", scratch).vendor, "gemini", "the drained journal still counts as Gemini usage-limit evidence");
}
console.log("PASS: confirm-drained verifies a Gemini review's transcript in the app data directory its launch recorded, and keeps a Gemini usage limit as evidence after the drain");

for (const probeCleanup of ["failed", "skipped"]) {
  const cleanup = fixture(`launch-probe-${probeCleanup}`, { probeCleanup });
  await withLiveProcess([], async (identity, identifyProcess) => {
    const started = path.join(cleanup.session, "attempt.started.json");
    fs.writeFileSync(started, JSON.stringify({ phase: "running", pid: identity.pid, identity }));
    await refusedUnchanged(cleanup.journal, () => confirmWith(cleanup.journal, { census: quietCensus, identifyProcess }), new RegExp(`PID ${identity.pid}.*recorded in .*attempt\\.started\\.json, is still running`), `a probe cleanup ${probeCleanup} with a recorded process still running`);
    fs.rmSync(started);
  });
  const confirmed = await confirmWith(cleanup.journal, { census: quietCensus, env });
  assert.equal(confirmed.confirmed.event, "execution-drained", `a probe cleanup ${probeCleanup} does not hold the drain confirmation`);
  assert.equal(journalRows(cleanup.journal).filter((row) => row.event === "execution-drained").length, 1);
}
console.log("PASS: a failed or skipped probe cleanup leaves the drain confirmable and a live recorded process still refuses it");

const stateUnchecked = fixture("launch-unchecked", { thread, stateChecked: false });
const historical = await confirmWith(stateUnchecked.journal, { census: quietCensus, readComment: goodComment });
assert.equal(historical.confirmed.event, "execution-drained", "a historical journal's drain is still confirmed");
assert.match(historical.reason ?? "", /recorded no check of the reviewed head, worktree and install/, "a historical journal's review is not counted");
const stateChanged = fixture("launch-state-changed", { thread, stateRow: { installChanges: ["node_modules added 1 (added-by-review)"] } });
const changedState = await confirmWith(stateChanged.journal, { census: quietCensus, readComment: goodComment });
assert.match(changedState.reason ?? "", /left the reviewed head, worktree or install changed or unchecked/, "a recorded install change holds the completion even when the reason names only the drain");
const exitUnblocked = fixture("launch-exit-unblocked", { thread });
fs.writeFileSync(exitUnblocked.journal, journalRows(exitUnblocked.journal).slice(0, -1).map((row) => JSON.stringify(row)).join("\n") + "\n");
const exitUnblockedResult = await confirmWith(exitUnblocked.journal, { census: quietCensus, readComment: goodComment });
assert.equal(exitUnblockedResult.confirmed.event, "execution-drained", "the drain of a launch whose launcher died before its blocked row is confirmed");
assert.match(exitUnblockedResult.reason ?? "", /ended without journalling why the launch blocked/, "a review whose blocked reason was never journalled is not counted");
assert.equal(journalRows(exitUnblocked.journal).at(-1).event, "blocked");
{
  const OFF = readRepos((() => { const file = path.join(scratch, "repos-off.json"); fs.writeFileSync(file, JSON.stringify({ ...readRepos(), cutover: false })); return file; })());
  const repo = path.join(scratch, "exec-repo");
  fs.mkdirSync(repo);
  const repoGit = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } });
  fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n");
  fs.mkdirSync(path.join(repo, ".agents", "skills", "drive-web-editor"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".agents", "skills", "drive-web-editor", "driver.mjs"), "");
  fs.mkdirSync(path.join(repo, "node_modules", "present"), { recursive: true });
  repoGit("init"); repoGit("add", "."); repoGit("commit", "-m", "execution fixture");
  const repoHead = repoGit("rev-parse", "HEAD").trim();
  const reviewerScript = path.join(scratch, "clean-reviewer.mjs");
  fs.writeFileSync(reviewerScript, `import fs from "node:fs"; let p=""; for await (const c of process.stdin) p+=c; if(p.startsWith("Reviewer route probe")){console.log("OK");process.exit(0);} if(process.argv.includes("--damage")) fs.mkdirSync("node_modules/added-by-review", { recursive: true }); process.exit(0);`);
  const jobs = path.join(scratch, "exec-repo.review-jobs", "pr-962", "round-1");
  fs.mkdirSync(jobs, { recursive: true });
  const prompt = path.join(jobs, "prompt.txt");
  fs.writeFileSync(prompt, "test fixture");
  const launched = async (name, damage) => {
    const journal = path.join(jobs, `launch-${name}`, "journal.jsonl");
    fs.mkdirSync(path.dirname(journal), { recursive: true });
    const plan = path.join(path.dirname(journal), "plan.json");
    fs.writeFileSync(plan, JSON.stringify({ worktree: repo, pr: 962, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", completedReviewRound: 0, maxSteps: 1, first: "review", journal, steps: { review: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [reviewerScript, "--model", "reviewer-test", ...(damage ? ["--damage"] : [])], prompt, next: [null], execution: [{ id: "ui", kind: "editor", maxRequests: 1, timeoutSeconds: 60 }] } } }));
    let session;
    const startExecution = async ({ directory }) => {
      session = path.join(directory, "editor-ui-x");
      fs.mkdirSync(session);
      fs.writeFileSync(path.join(session, "up.started.json"), JSON.stringify({ phase: "running", pid: upChild.pid, identity: upChild }));
      fs.utimesSync(path.join(session, "up.started.json"), recordedAt, recordedAt);
      return { environment: {}, close: async () => { throw new Error(`Editor shutdown unverified; preserve ${session} and inspect ${path.join(session, "down.log")}`); } };
    };
    await assert.rejects(handoff.runHandoff(plan, { repos: OFF, jobRoot: scratch, slotRoot: path.join(scratch, "exec-slots"), editorPreflight: async () => ({ passed: true, failing: [] }), startExecution }), /Editor shutdown unverified/, `${name}: the run ends blocked on the drain`);
    const rows = journalRows(journal);
    fs.writeFileSync(rows.find((row) => row.event === "launching").completion, JSON.stringify({ head: repoHead, next: null, commentIds: [123], summary: "Review complete." }));
    if (damage) fs.rmSync(path.join(repo, "node_modules", "added-by-review"), { recursive: true });
    return { journal, rows };
  };
  const gone = (pid) => (pid === process.pid ? null : probeStandIns(pid));
  const clean = await launched("clean", false);
  assert.deepEqual(clean.rows.filter((row) => row.event === "review-state-checked").map((row) => [row.headUnchanged, row.changedPaths, row.installChanges]), [[true, 0, []]], "a clean review's state is checked and journalled before the drain failure stops it");
  const cleanResult = await confirmWith(clean.journal, { identifyProcess: gone, census: quietCensus, readComment: (t, id) => ({ id, issue_url: t.issueUrl, body: `Report for ${repoHead}` }) });
  assert.equal(cleanResult.ended, "finished", `a clean review blocked only by its drain completes: ${cleanResult.reason ?? ""}`);
  const damaged = await launched("damaged", true);
  const checked = damaged.rows.find((row) => row.event === "review-state-checked");
  assert.match(checked.installChanges.join("; "), /node_modules added 1 \(added-by-review\)/, "the install change is journalled");
  assert.match(damaged.rows.at(-1).reason, /Review changed the reviewed install: node_modules added 1/, "the install change joins the blocked reason");
  const damagedResult = await confirmWith(damaged.journal, { identifyProcess: gone, census: quietCensus, readComment: (t, id) => ({ id, issue_url: t.issueUrl, body: `Report for ${repoHead}` }) });
  assert.equal(damagedResult.confirmed.event, "execution-drained", "the drain of a review that changed the install is still confirmed");
  assert.equal(damagedResult.ended, "blocked", "a review that changed the install is never completed");
  assert.equal(journalRows(damaged.journal).some((row) => row.event === "completed"), false);
  console.log("PASS: a review is completed only on the launcher's own check of the reviewed head, worktree and install");

  const refusedJournal = path.join(jobs, "launch-refused", "journal.jsonl");
  fs.mkdirSync(path.dirname(refusedJournal), { recursive: true });
  const refusedPlan = path.join(path.dirname(refusedJournal), "plan.json");
  fs.writeFileSync(refusedPlan, JSON.stringify({ worktree: repo, pr: 962, writer: "writer-test", writerEffort: "medium", reviewer: "reviewer-test", completedReviewRound: 0, maxSteps: 1, first: "review", journal: refusedJournal, steps: { review: { role: "review", round: 1, model: "reviewer-test", executable: process.execPath, args: [reviewerScript, "--model", "reviewer-test"], prompt, next: [null], execution: [{ id: "ui", kind: "editor", maxRequests: 1, timeoutSeconds: 60 }] } } }));
  let serviceStarted = false;
  const refusedStart = async ({ directory }) => {
    const session = path.join(directory, "editor-ui-x");
    fs.mkdirSync(session);
    fs.writeFileSync(path.join(session, "up.started.json"), JSON.stringify({ phase: "running", pid: upChild.pid, identity: upChild }));
    fs.utimesSync(path.join(session, "up.started.json"), recordedAt, recordedAt);
    serviceStarted = true;
    return { environment: {}, close: async () => { throw new Error(`Editor shutdown unverified; preserve ${session} and inspect ${path.join(session, "down.log")}`); } };
  };
  const draftOnceServed = () => ({ state: "OPEN", isDraft: serviceStarted, headRefOid: repoHead });
  await assert.rejects(handoff.runHandoff(refusedPlan, { repos: OFF, jobRoot: scratch, slotRoot: path.join(scratch, "exec-slots"), editorPreflight: async () => ({ passed: true, failing: [] }), startExecution: refusedStart, readPull: draftOnceServed }), /draft[\s\S]*Editor shutdown unverified/, "a launch refused at spawn after its service started reports the failed drain");
  const refusedRows = journalRows(refusedJournal);
  assert.equal(refusedRows.some((row) => row.event === "running"), false, "no reviewer started");
  const refusal = refusedRows.find((row) => row.event === "not-started");
  assert.deepEqual([refusal?.executionDrained, refusal?.slotReleased], [false, true], "the refusal records the failed drain and the released slot");
  assert.equal(refusedRows.at(-1).event, "blocked", "the journal ends blocked");
  const refusedBlockers = roundState(readJournals(path.dirname(jobs))).blockers.filter((b) => b.includes("launch-refused"));
  assert.ok(refusedBlockers.some((b) => /shutdown is not confirmed \(executionDrained false\).*confirm-drained/.test(b)), `the checkpoint names the failed drain and its confirmation command: ${refusedBlockers.join("; ")}`);
  const unconfirmedRows = journalRows(refusedJournal);
  const copyJournal = (name, rows) => {
    const file = path.join(jobs, name, "journal.jsonl");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    return file;
  };
  const refusedResult = await confirmWith(refusedJournal, { identifyProcess: gone, census: quietCensus });
  assert.equal(refusedResult.confirmed.event, "execution-drained", "the drain of a refused launch is confirmed");
  assert.equal(refusedResult.ended, "blocked", "a refused launch is never completed");
  assert.match(refusedResult.reason, /launch 0 was refused before its reviewer started \([^)]*draft[\s\S]*\); its execution service has drained/);
  const confirmedRows = journalRows(refusedJournal);
  assert.deepEqual(confirmedRows.slice(-2).map((row) => row.event), ["execution-drained", "blocked"], "the journal ends with the confirmation and a blocked row");
  assert.equal(confirmedRows.at(-1).reason, refusedResult.reason, "the blocked row saved in the journal carries the refusal");
  assert.equal(confirmedRows.some((row) => row.event === "completed"), false, "no completion is recorded");
  assert.equal(confirmedRows.filter((row) => row.event === "execution-drained").length, 1, "the drain is confirmed once");
  assert.deepEqual(roundState(readJournals(path.dirname(jobs))).blockers.filter((b) => b.includes("launch-refused")), [], "the checkpoint accepts the confirmed drain and the ended launch");
  await refusedUnchanged(refusedJournal, () => confirmWith(refusedJournal, { identifyProcess: gone, census: quietCensus }), /already confirmed/, "a refused launch whose drain is confirmed");

  const unblocked = copyJournal("launch-died-unblocked", unconfirmedRows.slice(0, -1));
  assert.equal(journalRows(unblocked).at(-1).event, "not-started", "the launcher died after its refusal row");
  const unblockedResult = await confirmWith(unblocked, { identifyProcess: gone, census: quietCensus });
  assert.deepEqual(journalRows(unblocked).slice(-2).map((row) => row.event), ["execution-drained", "blocked"], `a refusal whose launcher died before its blocked row is confirmed and ended: ${unblockedResult.reason ?? ""}`);
  assert.match(journalRows(unblocked).at(-1).reason, /refused before its reviewer started/);
  const interrupted = copyJournal("launch-confirm-interrupted", [...unconfirmedRows, confirmedRows.find((row) => row.event === "execution-drained")]);
  const resumed = await confirmWith(interrupted, { identifyProcess: gone, census: quietCensus });
  assert.deepEqual([resumed.ended, journalRows(interrupted).filter((row) => row.event === "execution-drained").length, journalRows(interrupted).at(-1).event], ["blocked", 1, "blocked"], "a confirmation interrupted after its drain row is finished by running it again");
  await refusedUnchanged(interrupted, () => confirmWith(interrupted, { identifyProcess: gone, census: quietCensus }), /already confirmed/, "a finished interrupted confirmation");
  assert.deepEqual(roundState(readJournals(path.dirname(jobs))).blockers.filter((b) => /launch-died-unblocked|launch-confirm-interrupted/.test(b) && /may still run|shutdown is not confirmed|has not finished/.test(b)), [], "the checkpoint accepts both recovered journals as ended and drained");

  const frozenJournal = path.join(jobs, "launch-frozen-at-close", "journal.jsonl");
  fs.mkdirSync(path.dirname(frozenJournal), { recursive: true });
  const frozenPlan = path.join(path.dirname(frozenJournal), "plan.json");
  fs.writeFileSync(frozenPlan, JSON.stringify({ ...JSON.parse(fs.readFileSync(refusedPlan, "utf8")), journal: frozenJournal }));
  let frozenStarted = false;
  const frozenStart = async () => { frozenStarted = true; return { environment: {}, close: async () => { throw Object.assign(new Error("Execution refused: reviewed head or worktree changed"), { drained: true }); } }; };
  await assert.rejects(handoff.runHandoff(frozenPlan, { repos: OFF, jobRoot: scratch, slotRoot: path.join(scratch, "exec-slots"), editorPreflight: async () => ({ passed: true, failing: [] }), startExecution: frozenStart, readPull: () => ({ state: "OPEN", isDraft: frozenStarted, headRefOid: repoHead }) }), /draft[\s\S]*Execution refused: reviewed head or worktree changed/, "the changed worktree joins the refusal");
  const frozenRefusal = journalRows(frozenJournal).find((row) => row.event === "not-started");
  assert.equal(frozenRefusal?.executionDrained, true, "a service that shut down but found the worktree changed records its drain");
  assert.deepEqual(roundState(readJournals(path.dirname(jobs))).blockers.filter((b) => b.includes("launch-frozen-at-close") && /shutdown is not confirmed|may still run/.test(b)), [], "the checkpoint holds no drain blocker for it");
}
console.log("PASS: confirm-drained confirms the failed drain of a launch refused before its reviewer started, finishes interrupted journals, and a worktree change at close is no drain failure");

fs.rmSync(scratch, { recursive: true });
