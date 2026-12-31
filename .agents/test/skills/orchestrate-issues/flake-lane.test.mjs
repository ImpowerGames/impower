import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { readRepos } from "../../../repos.mjs";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";
import { collectPriorFailedSuiteAttempts, priorAttemptBlockers, suiteAttemptUrl } from "../../../skills/orchestrate-issues/suite-run.mjs";
import { readMachineClaimedBugs } from "../../../scripts/rerun-ci.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "flake-lane-")));
console.log(`Scratch directory: ${tmp}`);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  const repoDir = path.join(tmp, "repo");
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, "init", "-q", "-b", "main");
  git(repoDir, "config", "user.email", "test@example.com");
  git(repoDir, "config", "user.name", "Test");
  fs.writeFileSync(path.join(repoDir, "README.md"), "init\n");
  git(repoDir, "add", "README.md");
  git(repoDir, "commit", "-q", "-m", "initial");
  const mainSha = git(repoDir, "rev-parse", "HEAD");

  const defaults = run.readWriterDefaults();
  const repos = readRepos();
  const umbrella = repos.testFlakesUmbrella;

  const coord1Dir = path.join(tmp, "coord-1");
  fs.mkdirSync(coord1Dir, { recursive: true });
  const record1File = path.join(coord1Dir, "run.json");
  fs.writeFileSync(path.join(coord1Dir, "owner.json"), JSON.stringify({ issue: 100 }));

  const coord1Id = "11111111-1111-4111-8111-111111111111";
  const coord2Id = "22222222-2222-4222-8222-222222222222";

  run.initRecord(
    {
      record: record1File,
      checkout: repoDir,
      repository: repos.code,
      ticketsRepository: repos.internal,
      issue: 100,
      coordinator: coord1Id,
      harness: "antigravity",
      coordinatorModel: "gemini-4-carbon",
      coordinatorEffort: "low",
      coordinatorMode: "bypassPermissions",
      slug: "parent-feature-work",
      invocation: "/orchestrate-issues #100",
      merging: "coordinator",
      concurrency: 4,
    },
    { defaults, freeBytes: 80 * 2 ** 30, totalMemory: 32 * 2 ** 30 },
  );

  const coord2Dir = path.join(tmp, "coord-2");
  fs.mkdirSync(coord2Dir, { recursive: true });
  const record2File = path.join(coord2Dir, "run.json");
  fs.writeFileSync(path.join(coord2Dir, "owner.json"), JSON.stringify({ issue: 200 }));
  run.initRecord(
    {
      record: record2File,
      checkout: repoDir,
      repository: repos.code,
      ticketsRepository: repos.internal,
      issue: 200,
      coordinator: coord2Id,
      harness: "antigravity",
      coordinatorModel: "gemini-4-carbon",
      coordinatorEffort: "low",
      coordinatorMode: "bypassPermissions",
      slug: "second-parent-work",
      invocation: "/orchestrate-issues #200",
      merging: "coordinator",
      concurrency: 4,
    },
    { defaults, freeBytes: 80 * 2 ** 30, totalMemory: 32 * 2 ** 30 },
  );

  let rec1 = run.readRecord(record1File);
  rec1 = run.updateRecord(record1File, { expectRevision: rec1.revision, coordinator: coord1Id }, (r) => {
    run.registerFlake(r, { ticket: 901, source: "ci", runId: 7771, pr: 501 });
    run.registerFlake(r, { ticket: 902, source: "ci", runId: 7772, pr: 501 });
    r.checkpoints = { remote: "origin", branch: "orchestrate-state/issue-100" };
  }).record;

  const preflights = [
    {
      route: "agy-cli",
      model: rec1.writer.model,
      verdicts: [
        { ticket: 101, effort: "low", verdict: "available" },
        { ticket: 901, effort: "low", verdict: "available" },
        { ticket: 902, effort: "low", verdict: "available" },
      ],
    },
  ];

  const baseSnapshot = (overrides = {}) => ({
    repository: repos.code,
    issue: {
      number: 100,
      state: "open",
      title: "Parent Feature",
      type: "Feature",
      criteria: [{ index: 1, text: "Parent slice works." }],
      acceptanceSha256: run.acceptanceHash("## Acceptance criteria\n\n- [ ] Parent slice works.\n"),
    },
    observedAt: "2026-12-19T12:00:00Z",
    originMain: mainSha,
    tickets: [
      {
        number: 101,
        parent: 100,
        title: "Slice 101",
        state: "open",
        type: "Task",
        container: false,
        effort: "Low",
        priority: "Medium",
        delivered: false,
        blockers: [],
        prs: [],
        worktrees: [],
      },
    ],
    flakes: [
      {
        number: 901,
        parent: umbrella,
        title: "Flake 901",
        state: "open",
        type: "Bug",
        labels: [repos.flakeLabel],
        container: false,
        effort: null,
        priority: null,
        delivered: false,
        blockers: [],
        prs: [],
        worktrees: [],
      },
      {
        number: 902,
        parent: umbrella,
        title: "Flake 902",
        state: "open",
        type: "Bug",
        labels: [repos.flakeLabel],
        container: false,
        effort: "Low",
        priority: null,
        delivered: false,
        blockers: [],
        prs: [],
        worktrees: [],
      },
    ],
    ...overrides,
  });

  const observePlenty = (r) => ({
    ...run.observeWriterMachine(r),
    resources: { totalBytes: 64 * 2 ** 30, physicalAvailableBytes: 32 * 2 ** 30, commitHeadroomBytes: 32 * 2 ** 30 },
  });

  const planMissingEffort = run.planDispatch({
    record: rec1,
    snapshot: baseSnapshot(),
    preflights,
    freeBytes: 80 * 2 ** 30,
    defaults,
    machine: observePlenty(rec1),
  });
  assert.equal(planMissingEffort.flakes.find((f) => f.number === 901)?.action, "assign-effort", "missing Effort on flake Bug plans assign-effort");
  assert.equal(planMissingEffort.flakes.find((f) => f.number === 902)?.action, "dispatch", "second flake with Effort plans dispatch while 901 awaits Effort");

  {
    const snapUnparented = baseSnapshot();
    snapUnparented.flakes[1].parent = null;
    const planUnparented = run.planDispatch({
      record: rec1,
      snapshot: snapUnparented,
      preflights,
      freeBytes: 80 * 2 ** 30,
      defaults,
      machine: observePlenty(rec1),
    });
    assert.equal(planUnparented.flakes.find((f) => f.number === 902)?.action, "decision-needed", "unparented issue is refused by flake lane");

    const snapWrongType = baseSnapshot();
    snapWrongType.flakes[1].type = "Task";
    const planWrongType = run.planDispatch({
      record: rec1,
      snapshot: snapWrongType,
      preflights,
      freeBytes: 80 * 2 ** 30,
      defaults,
      machine: observePlenty(rec1),
    });
    assert.equal(planWrongType.flakes.find((f) => f.number === 902)?.action, "decision-needed", "non-Bug issue is refused by flake lane");

    const snapMissingLabel = baseSnapshot();
    snapMissingLabel.flakes[1].labels = ["workflow: testing"];
    const planMissingLabel = run.planDispatch({
      record: rec1,
      snapshot: snapMissingLabel,
      preflights,
      freeBytes: 80 * 2 ** 30,
      defaults,
      machine: observePlenty(rec1),
    });
    assert.equal(planMissingLabel.flakes.find((f) => f.number === 902)?.action, "decision-needed", "Bug missing test: flake label is refused by flake lane");
  }

  const snapBothEffort = baseSnapshot();
  snapBothEffort.flakes[0].effort = "Low";
  const planCapped = run.planDispatch({
    record: rec1,
    snapshot: snapBothEffort,
    preflights,
    freeBytes: 80 * 2 ** 30,
    defaults,
    machine: observePlenty(rec1),
  });
  assert.equal(planCapped.flakes.find((f) => f.number === 901)?.action, "dispatch");
  assert.equal(planCapped.flakes.find((f) => f.number === 902)?.action, "wait-flake-capacity", "second eligible flake is capped at 1 active flake writer per coordinator");

  const planFile = path.join(coord1Dir, "plan-1.json");
  fs.writeFileSync(planFile, JSON.stringify(planCapped));
  rec1 = run.updateRecord(record1File, { expectRevision: rec1.revision, coordinator: coord1Id }, (r) => {
    run.claim(r, {
      plan: planFile,
      ticket: 901,
      worktree: path.join(tmp, "wt-901"),
      branch: "fix/901-stabilize-timer",
      machine: observePlenty(r),
      freeBytes: 80 * 2 ** 30,
    });
  }).record;
  assert.equal(rec1.flakes[901].claimed, true);

  let rec2 = run.readRecord(record2File);
  rec2 = run.updateRecord(record2File, { expectRevision: rec2.revision, coordinator: coord2Id }, (r) => {
    run.registerFlake(r, { ticket: 901, source: "ci", runId: 7779, pr: 601 });
  }).record;
  const snap2 = {
    ...snapBothEffort,
    issue: { ...snapBothEffort.issue, number: 200 },
    tickets: [],
  };
  const plan2 = run.planDispatch({
    record: rec2,
    snapshot: snap2,
    preflights,
    freeBytes: 80 * 2 ** 30,
    defaults,
    machine: observePlenty(rec2),
  });
  assert.equal(plan2.flakes.find((f) => f.number === 901)?.action, "owned-elsewhere", "second coordinator sees machine-wide claim and does not launch a duplicate writer");

  const head101 = "a".repeat(40);
  const emptyParent101 = "b".repeat(40);
  const attemptUrl = suiteAttemptUrl(repos.code, 7771, 1);
  const priorFailures = collectPriorFailedSuiteAttempts({
    codeRepo: repos.code,
    pr: 501,
    head: head101,
    treeIdenticalShas: [head101, emptyParent101],
    checks: [
      {
        name: "packages/spark-web-player (2/5)",
        workflow: "Test Suite",
        state: "SUCCESS",
        runId: 7771,
        runAttempt: 2,
        event: "pull_request",
        runHead: head101,
        runPath: ".github/workflows/test-suite.yml",
        runPrs: [501],
      },
    ],
    runsForSha: (sha) => (sha === emptyParent101 ? [{ id: 7770, event: "pull_request", path: ".github/workflows/test-suite.yml", run_attempt: 1, status: "completed", conclusion: "failure", pull_requests: [{ number: 501 }] }] : []),
    attemptJobs: (id, a) => {
      if (id === 7771 && a === 1) return [{ name: "packages/spark-web-player (2/5)", conclusion: "failure", steps: [{ name: "Run vitest", conclusion: "failure" }] }];
      if (id === 7770 && a === 1) return [{ name: "packages/sparkdown (1/8)", conclusion: "failure", steps: [{ name: "Run vitest", conclusion: "failure" }] }];
      return [];
    },
  });
  assert.equal(priorFailures.length, 2, "detects both prior attempt on head and failed run on tree-identical commit");
  assert.equal(
    priorAttemptBlockers({ failures: [priorFailures[0]], flakeIssues: [], requireClaim: true, ownedFlakes: new Set([901]) }).length,
    1,
    "blocks admission when no flake Bug cites the failed attempt",
  );
  assert.equal(
    priorAttemptBlockers({
      failures: [priorFailures[0]],
      flakeIssues: [{ number: 901, state: "open", body: `Failure in packages/spark-web-player (2/5) at ${attemptUrl}` }],
      requireClaim: true,
      ownedFlakes: new Set(),
    }).length,
    1,
    "blocks admission under orchestrate-issues when open flake Bug is unowned",
  );
  assert.equal(
    priorAttemptBlockers({
      failures: [priorFailures[0]],
      flakeIssues: [{ number: 901, state: "open", body: `Failure in packages/sparkdown (1/8) at ${attemptUrl}` }],
      requireClaim: true,
      ownedFlakes: ig.collectOwnedFlakes(rec1),
    }).length,
    1,
    "a flake Bug citing the same run attempt for a DIFFERENT job does not excuse an unfiled failed job",
  );
  assert.equal(
    priorAttemptBlockers({
      failures: [priorFailures[0]],
      flakeIssues: [{ number: 901, state: "closed", state_reason: "not_planned", body: `Failure in packages/spark-web-player (2/5) at ${attemptUrl}` }],
      requireClaim: true,
      ownedFlakes: ig.collectOwnedFlakes(rec1),
    }).length,
    1,
    "a flake Bug closed as not_planned does not excuse a failed test attempt",
  );
  assert.deepEqual(
    priorAttemptBlockers({
      failures: [priorFailures[0]],
      flakeIssues: [{ number: 901, state: "open", body: `Failure in packages/spark-web-player (2/5) at ${attemptUrl}` }],
      requireClaim: true,
      ownedFlakes: ig.collectOwnedFlakes(rec1),
    }),
    [],
    "unrelated parent-tree PR is admitted once rerun passes and flake Bug #901 is filed and claimed",
  );

  const head901 = "c".repeat(40);
  const snapWithFlakePr = structuredClone(snapBothEffort);
  snapWithFlakePr.flakes[0].prs = [
    {
      number: 590,
      state: "OPEN",
      isDraft: false,
      branch: "fix/901-stabilize-timer",
      head: head901,
      base: "main",
      mergeCommit: null,
      closes: [901],
      approved: true,
    },
  ];
  const flakeGate = ig.admission(rec1, {
    ticket: 901,
    pr: 590,
    snapshot: snapWithFlakePr,
    facts: {
      pull: {
        state: "OPEN",
        isDraft: false,
        head: head901,
        approver: "impower-agents[bot]",
        approved: true,
        branch: "fix/901-stabilize-timer",
        base: "main",
        mergeable: "MERGEABLE",
        mergeState: "CLEAN",
        closes: [901],
        checks: [
          { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", event: "pull_request", runHead: head901, runPath: ".github/workflows/test-suite.yml", runPrs: [590] },
        ],
      },
      comments: [],
      originMain: mainSha,
      chain: [head901],
      protection: { required: ["test-suite"], mergeQueue: false, source: "rulesets" },
      mainRuns: [{ id: 1, headSha: mainSha, status: "completed", conclusion: "success", createdAt: "2026-12-19T11:00:00Z" }],
      redRepair: null,
      filed: {},
      priorFailedAttempts: [],
      flakeIssues: [],
      ownedFlakes: new Set([901]),
      containsMain: true,
      ciMain: mainSha,
    },
    git: {},
  });
  assert.equal(flakeGate.admitted, true, `claimed flake Bug parented under #${umbrella} is admitted by integration.mjs: ${flakeGate.blockers.join("; ")}`);

  {
    const snapUnparentedGate = structuredClone(snapWithFlakePr);
    snapUnparentedGate.flakes[0].parent = null;
    const unparentedGate = ig.admission(rec1, {
      ticket: 901,
      pr: 590,
      snapshot: snapUnparentedGate,
      facts: {
        pull: {
          state: "OPEN",
          isDraft: false,
          head: head901,
          approver: "impower-agents[bot]",
          approved: true,
          branch: "fix/901-stabilize-timer",
          base: "main",
          mergeable: "MERGEABLE",
          mergeState: "CLEAN",
          closes: [901],
          checks: [
            { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", event: "pull_request", runHead: head901, runPath: ".github/workflows/test-suite.yml", runPrs: [590] },
          ],
        },
        comments: [],
        originMain: mainSha,
        chain: [head901],
        protection: { required: ["test-suite"], mergeQueue: false, source: "rulesets" },
        mainRuns: [{ id: 1, headSha: mainSha, status: "completed", conclusion: "success", createdAt: "2026-12-19T11:00:00Z" }],
        redRepair: null,
        filed: {},
        priorFailedAttempts: [],
        flakeIssues: [],
        ownedFlakes: new Set([901]),
        containsMain: true,
        ciMain: mainSha,
      },
      git: {},
    });
    assert.equal(unparentedGate.admitted, false, "integration.mjs refuses unparented flake lane ticket");

    const snapNonBugGate = structuredClone(snapWithFlakePr);
    snapNonBugGate.flakes[0].type = "Task";
    const nonBugGate = ig.admission(rec1, {
      ticket: 901,
      pr: 590,
      snapshot: snapNonBugGate,
      facts: {
        pull: {
          state: "OPEN",
          isDraft: false,
          head: head901,
          approver: "impower-agents[bot]",
          approved: true,
          branch: "fix/901-stabilize-timer",
          base: "main",
          mergeable: "MERGEABLE",
          mergeState: "CLEAN",
          closes: [901],
          checks: [
            { name: "test-suite", workflow: "Test Suite", state: "SUCCESS", event: "pull_request", runHead: head901, runPath: ".github/workflows/test-suite.yml", runPrs: [590] },
          ],
        },
        comments: [],
        originMain: mainSha,
        chain: [head901],
        protection: { required: ["test-suite"], mergeQueue: false, source: "rulesets" },
        mainRuns: [{ id: 1, headSha: mainSha, status: "completed", conclusion: "success", createdAt: "2026-12-19T11:00:00Z" }],
        redRepair: null,
        filed: {},
        priorFailedAttempts: [],
        flakeIssues: [],
        ownedFlakes: new Set([901]),
        containsMain: true,
        ciMain: mainSha,
      },
      git: {},
    });
    assert.equal(nonBugGate.admitted, false, "integration.mjs refuses non-Bug flake lane ticket");
  }

  const recPending = structuredClone(rec1);
  rec1 = run.updateRecord(record1File, { expectRevision: rec1.revision, coordinator: coord1Id }, (r) => {
    run.withdraw(r, { ticket: 901, evidence: "no writer launched on first pending start" });
  }).record;
  assert.equal(rec1.flakes[901].claimed, undefined, "withdrawing a never-launched pending start clears the claim marker");
  assert.equal(ig.collectOwnedFlakes(rec1).has(901), false, "withdrawn flake Bug without an active writer or open PR is no longer counted as actively owned");
  assert.equal(readMachineClaimedBugs(repoDir).has(901), false, "withdrawn flake Bug is not treated as actively claimed for red-main reruns");

  const replan = run.planDispatch({
    record: rec1,
    snapshot: snapBothEffort,
    preflights,
    freeBytes: 80 * 2 ** 30,
    defaults,
    machine: observePlenty(rec1),
  });
  const replanFile = path.join(coord1Dir, "plan-2.json");
  fs.writeFileSync(replanFile, JSON.stringify(replan));
  const writerSession = "33333333-3333-4333-8333-333333333333";
  rec1 = run.updateRecord(record1File, { expectRevision: rec1.revision, coordinator: coord1Id }, (r) => {
    run.claim(r, {
      plan: replanFile,
      ticket: 901,
      worktree: path.join(tmp, "wt-901"),
      branch: "fix/901-stabilize-timer",
      machine: observePlenty(r),
      freeBytes: 80 * 2 ** 30,
    });
    r.tickets[901].pending.route = "codex-app";
    run.launched(r, { ticket: 901, handleKind: "session", handle: writerSession });
  }).record;
  assert.equal(rec1.flakes[901].claimed, true);
  assert.equal(ig.collectOwnedFlakes(rec1).has(901), true);
  assert.equal(readMachineClaimedBugs(repoDir).has(901), true);

  const recWriter = structuredClone(rec1);
  const snapParentDoneFlakeOpen = structuredClone(snapBothEffort);
  snapParentDoneFlakeOpen.tickets[0] = {
    ...snapParentDoneFlakeOpen.tickets[0],
    state: "closed",
    stateReason: "completed",
    delivered: true,
    prs: [{ number: 501, state: "MERGED", branch: "feat/101-slice", head: head101, base: "main", mergeCommit: mainSha, closes: [101], onMain: true }],
  };
  const verified = ig.verifyIssue(rec1, {
    snapshot: snapParentDoneFlakeOpen,
    evidence: { criteria: [{ criterion: "Parent slice works.", status: "met", evidence: ["Merged PR #501 verified on main"] }] },
    mainSha,
  });
  assert.equal(verified.verdict, "complete", "parent issue verify-issue succeeds while cross-tree flake Bug #901 is still in progress");

  rec1 = run.updateRecord(record1File, { expectRevision: rec1.revision, coordinator: coord1Id }, (r) => {
    run.release(r, {
      ticket: 901,
      observations: { sessions: { [writerSession]: { state: "completed", host: r.coordinator.host } } },
      evidence: "writer exited before opening a PR",
    });
  }).record;
  assert.equal(ig.collectOwnedFlakes(rec1).has(901), false, "released flake writer with no open PR is no longer counted as actively owned");
  assert.equal(readMachineClaimedBugs(repoDir).has(901), false, "released flake writer with no open PR does not satisfy red-main active claim check");

  const retireWhileFlakeActive = ig.retireBlockers(rec1, snapParentDoneFlakeOpen);
  assert.ok(retireWhileFlakeActive.some((b) => b.includes("#901")), `retire still refuses while coordinator-spawned flake Bug #901 remains open: ${retireWhileFlakeActive.join("; ")}`);

  const snapAllDone = structuredClone(snapParentDoneFlakeOpen);
  snapAllDone.flakes[0] = {
    ...snapAllDone.flakes[0],
    state: "closed",
    stateReason: "completed",
    delivered: true,
    prs: [{ number: 590, state: "MERGED", branch: "fix/901-stabilize-timer", head: head901, base: "main", mergeCommit: mainSha, closes: [901], onMain: true }],
  };
  assert.deepEqual(ig.retireBlockers(rec1, snapAllDone), [], "retire succeeds once the claimed flake writer finishes and its fix is merged");

  const flakeClosed = (stateReason, overrides = {}) => {
    const snap = structuredClone(snapParentDoneFlakeOpen);
    snap.flakes[0] = { ...snap.flakes[0], state: "closed", stateReason, delivered: false, prs: [], ...overrides };
    return snap;
  };
  const planned = (record, snapshot, observations) => run.planDispatch({ record, snapshot, preflights, observations, freeBytes: 80 * 2 ** 30, defaults, machine: observePlenty(record) }).flakes.find((t) => t.number === 901);
  const writerIs = (state) => ({ sessions: { [writerSession]: { state, host: recWriter.coordinator.host } } });
  for (const reason of ["completed", "duplicate", "not_planned", null]) {
    for (const [shape, overrides] of Object.entries({ "under the umbrella": {}, "without a parent": { parent: null }, "without the flake label": { labels: [] } })) {
      const snap = flakeClosed(reason, overrides);
      const label = `a claimed flake Bug closed as ${reason} ${shape}`;
      assert.deepEqual(ig.retireBlockers(rec1, snap), [], `${label} does not hold up retire`);
      const entry = planned(rec1, snap);
      assert.equal(entry.action, "done", `${label} is not work left for the run: ${entry.reason}`);
      assert.equal(entry.decides, undefined, `${label} asks nobody for a decision`);
    }
    const snap = flakeClosed(reason);
    assert.deepEqual(ig.retireBlockers(recWriter, snap), ["#901 still has a writer; release it first"], `a writer holds up retire on a flake Bug closed as ${reason}`);
    assert.equal(planned(recWriter, snap, writerIs("running")).action, "observe", `a running writer on a flake Bug closed as ${reason} is work left for the run`);
    assert.equal(planned(recWriter, snap, writerIs("idle")).action, "collect-report", `an idle writer on a flake Bug closed as ${reason} is work left for the run`);
    assert.equal(planned(recWriter, snap).action, "blocked-owner-unknown", `an unobserved writer on a flake Bug closed as ${reason} is work left for the run`);
    assert.equal(planned(recWriter, snap, writerIs("completed")).action, "release", `an ended writer on a flake Bug closed as ${reason} is released`);
    assert.deepEqual(ig.retireBlockers(recPending, snap), ["#901 has a pending start; settle it first"], `a pending start holds up retire on a flake Bug closed as ${reason}`);
    assert.equal(planned(recPending, snap).action, "reconcile-pending", `a pending start on a flake Bug closed as ${reason} is work left for the run`);
  }
  const snapFlakeMissing = structuredClone(snapParentDoneFlakeOpen);
  snapFlakeMissing.flakes = snapFlakeMissing.flakes.filter((t) => t.number !== 901);
  assert.ok(ig.retireBlockers(rec1, snapFlakeMissing).some((b) => b.includes("#901") && b.includes("missing from the snapshot")), "retire refuses while a claimed flake Bug is missing from the snapshot");
  assert.equal(planned(rec1, { ...structuredClone(snapParentDoneFlakeOpen), flakes: [{ ...snapParentDoneFlakeOpen.flakes[0], parent: null }] }).action, "decision-needed", "an open flake Bug outside the umbrella still needs a decision");

  console.log("PASS: cross-tree flakes lane caps concurrency at 1, deduplicates across coordinators, admits flake PRs under Test Flakes umbrella, unblocks parent verify-issue, and gates retire");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
