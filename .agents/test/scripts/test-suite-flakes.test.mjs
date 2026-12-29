import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  directTerminalSummary,
  execute,
  flakeMarkerPath,
  main as suiteMain,
  readFlakeMarkers,
  recordLocalFlakeObservation,
  worktreeTreeHash,
} from "../../../scripts/test-suite.mjs";
import { processIdentity } from "../../../scripts/test-suite-process.mjs";
import * as coordinatorAdapter from "./fixtures/test-suite-coordinator-adapter.mjs";

const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "test-suite-flakes-")));
console.log(`Scratch directory: ${scratch}`);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  git(scratch, "init", "-q", "-b", "main");
  git(scratch, "config", "user.email", "test@example.com");
  git(scratch, "config", "user.name", "Test");

  const pkgDir = path.join(scratch, "packages", "demo");
  fs.mkdirSync(path.join(pkgDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "package.json"), '{"name":"demo","type":"module"}\n');
  const specA = path.join(pkgDir, "test", "alpha.test.ts");
  const specB = path.join(pkgDir, "test", "beta.test.ts");
  fs.writeFileSync(specA, "export const a = 1;\n");
  fs.writeFileSync(specB, "export const b = 1;\n");
  git(scratch, "add", ".");
  git(scratch, "commit", "-q", "-m", "init");

  const h1 = worktreeTreeHash(pkgDir);
  assert.ok(h1?.treeHash);
  assert.equal(h1.root, scratch);
  const h1Again = worktreeTreeHash(pkgDir);
  assert.equal(h1Again.treeHash, h1.treeHash, "unchanged worktree yields identical treeHash");

  const firstFail = recordLocalFlakeObservation({
    worktreeRoot: scratch,
    treeHash: h1.treeHash,
    attempts: [
      {
        id: "attempt-fail-a",
        file: specA,
        mode: "run-direct",
        status: "failed",
        endedAt: "2026-12-19T10:00:00Z",
        directory: "/tmp/ev-fail-a",
        failures: [{ name: "alpha > timer", messages: ["expected 1 to be 2"] }],
      },
    ],
  });
  assert.deepEqual(firstFail, [], "a single failure records a pending failure, not a fail-to-pass flake yet");

  const sameTreePass = recordLocalFlakeObservation({
    worktreeRoot: scratch,
    treeHash: h1.treeHash,
    attempts: [
      {
        id: "attempt-pass-a",
        file: specA,
        mode: "run-direct",
        status: "passed",
        endedAt: "2026-12-19T10:00:10Z",
        directory: "/tmp/ev-pass-a",
      },
    ],
  });
  assert.equal(sameTreePass.length, 1, "passing on the exact same treeHash records a confirmed fail-to-pass flake marker");
  assert.equal(sameTreePass[0].file, specA);
  assert.equal(sameTreePass[0].treeHash, h1.treeHash);
  assert.equal(sameTreePass[0].failures[0].name, "alpha > timer");

  const summary = directTerminalSummary(
    {
      exit: 0,
      status: "passed",
      expected: 1,
      completed: [specA],
      unfinished: [],
      notRun: [],
      unitTimeouts: [],
      unitFailures: [],
      directory: "/tmp/run-dir",
      failToPassFlakes: sameTreePass,
      observedAttempts: [],
    },
    30000,
  );
  assert.equal(summary.exit, 0, "local rerun stays unblocked with exit 0");
  assert.equal(summary.failToPassFlakes?.length, 1, "terminal summary surfaces failToPassFlakes");

  recordLocalFlakeObservation({
    worktreeRoot: scratch,
    treeHash: h1.treeHash,
    attempts: [
      {
        id: "attempt-fail-b",
        file: specB,
        mode: "run-direct",
        status: "failed",
        endedAt: "2026-12-19T10:01:00Z",
      },
    ],
  });

  fs.writeFileSync(specB, "export const b = 2;\n");
  const h2 = worktreeTreeHash(pkgDir);
  assert.notEqual(h2.treeHash, h1.treeHash, "editing a file changes the worktree treeHash");

  const editedPass = recordLocalFlakeObservation({
    worktreeRoot: scratch,
    treeHash: h2.treeHash,
    attempts: [
      {
        id: "attempt-pass-b",
        file: specB,
        mode: "run-direct",
        status: "passed",
        endedAt: "2026-12-19T10:01:20Z",
      },
    ],
  });
  assert.deepEqual(editedPass, [], "a failure followed by a code edit and pass is a legitimate fix, not a flake");

  const stored = readFlakeMarkers(scratch);
  assert.equal(stored.markers.length, 1);
  assert.equal(stored.markers[0].file, specA);
  assert.ok(fs.existsSync(flakeMarkerPath(scratch)));

  const printed = [];
  const origLog = console.log;
  console.log = (line) => printed.push(line);
  try {
    const code = await suiteMain(["flakes", scratch]);
    assert.equal(code, 0);
  } finally {
    console.log = origLog;
  }
  const parsedCli = JSON.parse(printed.join("\n"));
  assert.equal(parsedCli.markers.length, 1);
  assert.equal(parsedCli.markers[0].file, specA);

  const specC = path.join(pkgDir, "test", "gamma.test.ts");
  fs.writeFileSync(specC, "export const c = 1;\n");
  fs.mkdirSync(path.join(pkgDir, "node_modules", "vitest"), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "node_modules", "vitest", "package.json"), '{"version":"2.1.9"}\n');
  fs.writeFileSync(path.join(scratch, ".gitignore"), "node_modules/\n");
  git(scratch, "add", ".");
  git(scratch, "commit", "-q", "-m", "add gamma");

  const h3 = worktreeTreeHash(pkgDir);
  const enginePath = path.join(scratch, ".git", "flake-engine.mjs");
  fs.writeFileSync(
    enginePath,
    `import fs from "node:fs";
const [mode, root, output, file] = process.argv.slice(2);
if (mode === "discover") {
  fs.writeFileSync(output, JSON.stringify([${JSON.stringify(specC)}]));
} else {
  const report = {
    success: false,
    numTotalTestSuites: 1,
    numPassedTestSuites: 0,
    numFailedTestSuites: 1,
    numPendingTestSuites: 0,
    numTotalTests: 1,
    numPassedTests: 0,
    numFailedTests: 1,
    numPendingTests: 0,
    numTodoTests: 0,
    testResults: [{ name: file, status: "failed", assertionResults: [{ fullName: "gamma > cross-mode race", status: "failed", failureMessages: ["expected ready"] }] }],
  };
  console.log("Test Files  1 failed (1)\\nTests  1 failed (1)");
  fs.writeFileSync(output, JSON.stringify(report));
  process.exitCode = 1;
}
`,
  );
  const execSummary = await execute({
    directory: path.join(scratch, ".git", "gamma-run"),
    packageRoot: pkgDir,
    enginePath,
    root: path.join(scratch, ".git", "machine"),
    slots: 1,
    memory: () => 65536,
    census: () => [],
    fingerprint: () => "synthetic-fingerprint-not-tree-hash",
    prepareRuntime: coordinatorAdapter.prepareRuntime,
    prepareChild: coordinatorAdapter.prepareChild,
    ownedChild: coordinatorAdapter.ownedChild,
    identify: (pid) => (pid === process.pid ? processIdentity(pid) : null),
  });
  assert.equal(execSummary.status, "failed");

  const crossModeConfirmed = recordLocalFlakeObservation({
    worktreeRoot: h3.root,
    treeHash: h3.treeHash,
    attempts: [
      {
        id: "attempt-pass-c-direct",
        file: specC,
        mode: "run-direct",
        status: "passed",
        endedAt: "2026-12-19T10:05:00Z",
      },
    ],
  });
  assert.equal(crossModeConfirmed.length, 1, "start/resume execute() and runVitest() share worktreeTreeHash so cross-mode fail-to-pass is detected");
  assert.equal(crossModeConfirmed[0].file, specC);
  assert.equal(crossModeConfirmed[0].treeHash, h3.treeHash);

  console.log("PASS: test-suite records per-worktree fail-to-pass flake markers on identical treeHash without blocking local reruns");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
