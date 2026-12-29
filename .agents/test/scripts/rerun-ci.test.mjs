import "./fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const modulePath = new URL("../../scripts/rerun-ci.mjs", import.meta.url);
let mod;
try {
  mod = await import(modulePath);
} catch (error) {
  assert.fail(`rerun-ci.mjs could not be loaded: ${error.message}`);
}

const { rerunCi, parseFailedTests, isPreVitestInfraFailure, attemptUrlOf } = mod;

const baseRepos = {
  code: "ImpowerGames/impower",
  internal: "ImpowerGames/impower-internal",
  autolinkPrefix: "I-",
  cutover: true,
  feedbackInbox: 355,
  testFlakesUmbrella: 3741,
  flakeLabel: "test: flake",
  maintainer: {
    login: "lovelle-cardoso",
    labels: { decision: "maintainer: decision", task: "maintainer: task", decidedWithoutYou: "maintainer: decided without you" },
    app: { slug: "impower-agents", id: 5759320, installationId: 181939255 },
  },
};

{
  const ansiLog = [
    "2026-12-19T10:00:00.000Z === packages/spark-web-player ===",
    "2026-12-19T10:00:05.123Z \u001b[31m FAIL \u001b[39m test/previewSavesMenu.test.ts > PreviewSavesMenu > closes menu after unmount",
    "2026-12-19T10:00:05.124Z \u001b[31mReferenceError: window is not defined\u001b[39m",
    "2026-12-19T10:00:05.125Z  ❯ Timeout._onTimeout (src/app/plugins/p.ts:44:9)",
    "2026-12-19T10:00:05.200Z  Test Files  1 failed | 14 passed (15)",
    "2026-12-19T10:00:05.201Z       Tests  1 failed | 88 passed (89)",
  ].join("\n");
  const parsed = parseFailedTests(ansiLog, "packages/spark-web-player (2/5)");
  assert.ok(parsed.tests.some((t) => t.file === "packages/spark-web-player/test/previewSavesMenu.test.ts"));
  assert.ok(parsed.tests.some((t) => t.name.includes("closes menu after unmount")));
  assert.ok(!parsed.excerpt.includes("\u001b["), "ANSI sequences are stripped from excerpt");
}

{
  assert.equal(
    isPreVitestInfraFailure({
      conclusion: "failure",
      steps: [
        { name: "Checkout", conclusion: "success" },
        { name: "Install dependencies", conclusion: "failure" },
        { name: "Run vitest", conclusion: "skipped" },
      ],
    }),
    true,
  );
  assert.equal(
    isPreVitestInfraFailure({
      conclusion: "failure",
      steps: [
        { name: "Checkout", conclusion: "success" },
        { name: "Install dependencies", conclusion: "success" },
        { name: "Run vitest", conclusion: "failure" },
      ],
    }),
    false,
  );
  assert.equal(
    isPreVitestInfraFailure({
      conclusion: "failure",
      steps: [],
    }),
    false,
    "empty steps array fails closed instead of treating missing step conclusions as infra-only",
  );
  assert.equal(
    isPreVitestInfraFailure({
      conclusion: "startup_failure",
      steps: [],
    }),
    true,
    "startup_failure remains infra-only even without step entries",
  );
}

function fakeTracker({
  run = {
    id: 9001,
    name: "Test Suite",
    path: ".github/workflows/test-suite.yml",
    event: "pull_request",
    head_branch: "feat/100-other-work",
    head_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    status: "in_progress",
    conclusion: null,
    run_attempt: 1,
    html_url: "https://github.com/ImpowerGames/impower/actions/runs/9001",
    pull_requests: [{ number: 500 }],
  },
  jobs = [
    {
      id: 7001,
      name: "packages/spark-web-player (2/5)",
      status: "completed",
      conclusion: "failure",
      html_url: "https://github.com/ImpowerGames/impower/actions/runs/9001/job/7001",
      steps: [
        { name: "Checkout", conclusion: "success" },
        { name: "Run vitest", conclusion: "failure" },
      ],
    },
    {
      id: 7002,
      name: "packages/sparkdown (1/8)",
      status: "in_progress",
      conclusion: null,
      html_url: "https://github.com/ImpowerGames/impower/actions/runs/9001/job/7002",
      steps: [],
    },
  ],
  jobLogs = {
    7001: "=== packages/spark-web-player ===\n\u001b[31m FAIL \u001b[39m test/previewSavesMenu.test.ts > menu timer > cleans up\nAssertionError: expected false to be true\n Test Files  1 failed (1)\n      Tests  1 failed (1)\n",
  },
  prFiles = [{ filename: "packages/sparkdown/src/compiler/lexer.ts" }],
  commitFiles = [{ filename: "packages/sparkdown/src/compiler/lexer.ts" }],
  existingIssues = [],
  umbrella = { number: 3741, state: "open", milestone: { number: 8 }, body: "## Description\n\nUmbrella.\n\n## Scope\n\nIncluded:\n\n## Acceptance criteria\n\n- [ ] ok\n" },
  otherRuns = {},
} = {}) {
  const issues = new Map(existingIssues.map((i) => [i.number, structuredClone(i)]));
  issues.set(umbrella.number, structuredClone(umbrella));
  const comments = new Map();
  const subIssues = new Map();
  const reruns = [];
  let nextIssue = 4100;
  let nextComment = 8100;

  const api = {
    reruns,
    issues,
    comments,
    subIssues,
    getRun: (id) => (Number(id) === run.id ? run : otherRuns[id]?.run ?? (() => { throw new Error(`unknown run ${id}`); })()),
    getAttemptJobs: (id, attempt) => (Number(id) === run.id && Number(attempt) === run.run_attempt ? jobs : otherRuns[id]?.jobs ?? []),
    getJobLog: (jobId) => jobLogs[jobId] ?? otherRuns.logs?.[jobId] ?? "",
    getPrFiles: () => prFiles,
    getCommitFiles: () => commitFiles,
    listFlakeIssues: () => [...issues.values()].filter((i) => i.number !== umbrella.number),
    getIssueComments: (number) => structuredClone(comments.get(Number(number)) ?? []),
    getIssue: (number) => {
      const found = issues.get(Number(number));
      if (!found) throw new Error(`HTTP 404 issue ${number}`);
      return structuredClone(found);
    },
    createIssue: ({ title, body, type, labels }) => {
      const number = nextIssue++;
      const created = {
        id: 100000 + number,
        number,
        title,
        body,
        state: "open",
        state_reason: null,
        type: { name: type },
        labels: labels.map((name) => ({ name })),
        milestone: null,
        html_url: `https://github.com/ImpowerGames/impower-internal/issues/${number}`,
      };
      issues.set(number, created);
      return structuredClone(created);
    },
    updateIssue: (number, patch) => {
      const found = issues.get(Number(number));
      if (patch.milestone !== undefined) found.milestone = { number: patch.milestone };
      if (patch.body !== undefined) found.body = patch.body;
      if (patch.labels !== undefined) found.labels = patch.labels.map((name) => ({ name }));
      return structuredClone(found);
    },
    attachSubIssue: (parentNumber, subIssueId) => {
      const child = [...issues.values()].find((i) => i.id === subIssueId);
      subIssues.set(child.number, Number(parentNumber));
    },
    getParent: (number) => {
      const p = subIssues.get(Number(number));
      if (!p) throw new Error("No parent issue found (HTTP 404)");
      return { number: p };
    },
    createComment: (number, body) => {
      const id = nextComment++;
      const entry = { id, body, html_url: `https://github.com/ImpowerGames/impower-internal/issues/${number}#issuecomment-${id}` };
      const list = comments.get(Number(number)) ?? [];
      list.push(entry);
      comments.set(Number(number), list);
      return structuredClone(entry);
    },
    getComment: (id) => {
      for (const list of comments.values()) {
        const found = list.find((c) => c.id === Number(id));
        if (found) return structuredClone(found);
      }
      throw new Error(`HTTP 404 comment ${id}`);
    },
    triggerRerunFailed: (id) => {
      reruns.push(Number(id));
    },
  };
  return api;
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-test-"));
  try {
    const tracker = fakeTracker({
      existingIssues: [
        {
          id: 103508,
          number: 3508,
          title: "previewSavesMenu.test.ts intermittently fails on menu timer cleanup",
          body: "Prior failure in packages/spark-web-player/test/previewSavesMenu.test.ts",
          state: "closed",
          state_reason: "completed",
          type: { name: "Bug" },
          labels: [{ name: "test: flake" }],
          milestone: { number: 8 },
          html_url: "https://github.com/ImpowerGames/impower-internal/issues/3508",
        },
      ],
    });
    const res = rerunCi({ runId: 9001, pr: 500, repos: baseRepos, tracker, scratchDir: scratch });
    assert.equal(res.reran, true);
    assert.deepEqual(tracker.reruns, [9001]);
    assert.equal(res.bugs.length, 1);
    assert.equal(res.bugs[0].action, "created");
    const created = tracker.issues.get(res.bugs[0].number);
    assert.equal(created.type.name, "Bug");
    assert.ok(created.labels.some((l) => l.name === "test: flake"));
    assert.equal(created.milestone?.number, 8);
    assert.equal(tracker.subIssues.get(created.number), 3741);
    assert.ok(created.body.includes(attemptUrlOf("ImpowerGames/impower", 9001, 1)));
    assert.ok(created.body.includes("#3508"), "links closed prior flake Bug as recurrence");
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-append-"));
  try {
    const tracker = fakeTracker({
      existingIssues: [
        {
          id: 104050,
          number: 4050,
          title: "packages/spark-web-player/test/previewSavesMenu.test.ts fails intermittently in menu timer",
          body: "## Description\n\nFlaky failure in `packages/spark-web-player/test/previewSavesMenu.test.ts`.",
          state: "open",
          type: { name: "Bug" },
          labels: [{ name: "test: flake" }],
          milestone: { number: 8 },
          html_url: "https://github.com/ImpowerGames/impower-internal/issues/4050",
        },
      ],
    });
    const res = rerunCi({ runId: 9001, pr: 500, repos: baseRepos, tracker, scratchDir: scratch });
    assert.equal(res.reran, true);
    assert.equal(res.bugs.length, 1);
    assert.equal(res.bugs[0].action, "commented");
    assert.equal(res.bugs[0].number, 4050);
    const posted = tracker.comments.get(4050) ?? [];
    assert.equal(posted.length, 1);
    assert.ok(posted[0].body.includes(attemptUrlOf("ImpowerGames/impower", 9001, 1)));
    assert.ok(posted[0].body.includes("packages/spark-web-player (2/5)"));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-touched-"));
  try {
    const tracker = fakeTracker({
      prFiles: [{ filename: "packages/spark-web-player/src/app/plugins/p.ts" }],
      otherRuns: {
        8888: {
          run: {
            id: 8888,
            event: "push",
            head_branch: "main",
            head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            run_attempt: 1,
            html_url: "https://github.com/ImpowerGames/impower/actions/runs/8888",
          },
          jobs: [
            {
              id: 6888,
              name: "packages/spark-web-player (2/5)",
              status: "completed",
              conclusion: "failure",
              html_url: "https://github.com/ImpowerGames/impower/actions/runs/8888/job/6888",
              steps: [{ name: "Run vitest", conclusion: "failure" }],
            },
          ],
        },
        logs: {
          6888: "=== packages/spark-web-player ===\n FAIL  test/previewSavesMenu.test.ts > menu timer > cleans up\nAssertionError: expected false to be true\n",
        },
      },
    });
    assert.throws(
      () => rerunCi({ runId: 9001, pr: 500, repos: baseRepos, tracker, scratchDir: scratch }),
      /touched/i,
      "refuses flake rerun when PR touched the failing package without verified origin/main evidence",
    );
    assert.deepEqual(tracker.reruns, []);

    const ok = rerunCi({ runId: 9001, pr: 500, preexistingMainRun: 8888, repos: baseRepos, tracker, scratchDir: scratch });
    assert.equal(ok.reran, true);
    assert.deepEqual(tracker.reruns, [9001]);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-infra-"));
  try {
    const vitestFailed = fakeTracker();
    assert.throws(
      () => rerunCi({ runId: 9001, pr: 500, infra: true, reason: "network blip", repos: baseRepos, tracker: vitestFailed, scratchDir: scratch }),
      /pre-Vitest|Vitest/i,
    );

    const setupFailed = fakeTracker({
      jobs: [
        {
          id: 7001,
          name: "packages/spark-web-player (2/5)",
          status: "completed",
          conclusion: "failure",
          html_url: "https://github.com/ImpowerGames/impower/actions/runs/9001/job/7001",
          steps: [
            { name: "Checkout", conclusion: "success" },
            { name: "Install dependencies", conclusion: "failure" },
            { name: "Run vitest", conclusion: "skipped" },
          ],
        },
      ],
    });
    const res = rerunCi({ runId: 9001, pr: 500, infra: true, reason: "npm registry 503 during npm ci", repos: baseRepos, tracker: setupFailed, scratchDir: scratch });
    assert.equal(res.reran, true);
    assert.equal(res.infra, true);
    assert.equal(res.bugs.length, 0);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-main-"));
  try {
    const mainTouched = fakeTracker({
      run: {
        id: 9050,
        name: "Test Suite",
        path: ".github/workflows/test-suite.yml",
        event: "push",
        head_branch: "main",
        head_sha: "cccccccccccccccccccccccccccccccccccccccc",
        status: "completed",
        conclusion: "failure",
        run_attempt: 1,
        html_url: "https://github.com/ImpowerGames/impower/actions/runs/9050",
        pull_requests: [],
      },
      commitFiles: [{ filename: "packages/spark-web-player/src/index.ts" }],
    });
    assert.throws(
      () => rerunCi({ runId: 9050, repos: baseRepos, tracker: mainTouched, claimedBugs: new Set([4100]), scratchDir: scratch }),
      /repair-main|touched/i,
    );

    const mainUnclaimed = fakeTracker({
      run: {
        id: 9051,
        name: "Test Suite",
        path: ".github/workflows/test-suite.yml",
        event: "push",
        head_branch: "main",
        head_sha: "dddddddddddddddddddddddddddddddddddddddd",
        status: "completed",
        conclusion: "failure",
        run_attempt: 1,
        html_url: "https://github.com/ImpowerGames/impower/actions/runs/9051",
        pull_requests: [],
      },
      commitFiles: [{ filename: "packages/sparkdown/src/compiler/lexer.ts" }],
    });
    assert.throws(
      () => rerunCi({ runId: 9051, repos: baseRepos, tracker: mainUnclaimed, claimedBugs: new Set(), scratchDir: scratch }),
      /claimed by a coordinator/i,
    );
    assert.deepEqual(mainUnclaimed.reruns, [], "unclaimed main flake files the Bug but refuses to rerun main yet");
    assert.equal(mainUnclaimed.issues.has(4100), true, "flake Bug was created so the coordinator can claim it");

    const ok = rerunCi({ runId: 9051, repos: baseRepos, tracker: mainUnclaimed, claimedBugs: new Set([4100]), scratchDir: scratch });
    assert.equal(ok.reran, true);
    assert.equal(ok.bugs[0].action, "already-recorded", "retry after claiming does not post a duplicate recurrence comment for the same run attempt and job");
    assert.equal((mainUnclaimed.comments.get(4100) ?? []).length, 0);
    assert.deepEqual(mainUnclaimed.reruns, [9051]);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-pr-guard-"));
  try {
    const noPrResolved = fakeTracker({
      run: {
        id: 9060,
        name: "Test Suite",
        path: ".github/workflows/test-suite.yml",
        event: "workflow_dispatch",
        head_branch: "feat/100-other-work",
        head_sha: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        status: "completed",
        conclusion: "failure",
        run_attempt: 1,
        html_url: "https://github.com/ImpowerGames/impower/actions/runs/9060",
        pull_requests: [],
      },
      prFiles: [{ filename: "packages/spark-web-player/src/app/plugins/p.ts" }],
    });
    assert.throws(
      () => rerunCi({ runId: 9060, repos: baseRepos, tracker: noPrResolved, scratchDir: scratch }),
      /could not resolve a pull request.*--pr/i,
      "fails closed when a non-main run has no resolved PR instead of bypassing touched-file guards",
    );
    assert.deepEqual(noPrResolved.reruns, []);

    const mismatchPr = fakeTracker({
      prFiles: [{ filename: "packages/sparkdown/src/compiler/lexer.ts" }],
    });
    assert.throws(
      () => rerunCi({ runId: 9001, pr: 999, repos: baseRepos, tracker: mismatchPr, scratchDir: scratch }),
      /does not match the run's pull request/i,
      "refuses explicit --pr when it conflicts with the run's linked pull_requests",
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

console.log("PASS: rerun-ci.mjs guards PR and main reruns, strips ANSI from in-progress job logs, files/updates flake Bugs, and verifies infra/claim gates");
