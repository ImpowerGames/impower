---
name: write-regression-test
description: Write a behavioral reproduction or regression test. Use reproduction-only mode when filing a bug; use full red/green, filtered typecheck and workflow suite verification when landing a fix.
---

# Write and verify a behavioral test

Commands run from the worktree root unless a package directory is specified.

## Choose the mode

- **Reproduction-only:** for file-bug or initial investigation, use an existing harness, write the smallest assertion matching the symptom, run that file under the resource limits, inspect the failure and retain the evidence. Stop here: do not install a new package harness, run full verification, or require a fix merely to file a bug.
- **Full verification:** for a fix or feature, complete test writing, red/green proof and the typecheck and tooling gates below. Package suites run in the Test Suite workflow once the PR is marked ready.

## 1. Write the test

Copy a neighboring passing test's imports and fixture syntax. Compiler tests live in `packages/sparkdown/test/compiler/`, runtime tests in `packages/sparkdown/test/runtime/`, Luau tests in `packages/sparkdown/test/luau-conformance/`; mirror individual modules under the owning package’s `test/` directory, use `impower-dev/test/` for the editor and `test/` at the repository root for tooling. Compiler helpers have a load-bearing import order that primes Container.

Assert the ticket's behavior rather than patch shape. A file already failing wholesale is not a reproduction; compare its original failure set on the base. If a fixing task needs a package with no harness, read [package setup](references/setup.md) before creating one. A filing task uses a script or driver probe instead.

Assert elapsed wall-clock time only as a hang guard whose limit is at least 100 times the measured passing cost. Measure speed targets in the pull request that meets them and guard them afterwards with a count of the work. Decide scaling growth by counted work, or for work inside a regex engine by interleaved paired samples taken so that a load spike during one sample cannot cross the bound. Keep tests deterministic across the five recurring flake sources:

- **Clocks and sleeps:** Use fake timers (`vi.useFakeTimers()`) or injected clocks instead of wall-clock `Date.now()` or real timers; never sleep for a fixed duration to wait for async work — await an explicit completion event or state condition.
- **Async readiness:** Wait for the concrete ready signal (worker initialized, syntax highlight applied, beat or frame settled) before reading DOM, canvas, or worker state.
- **Teardown and global leaks:** Unmount DOM and Preact trees, cancel pending timers, `requestAnimationFrame` callbacks, and host requests, and restore `globalThis` mutations in `afterEach`/`afterAll` so nothing fires after jsdom teardown or leaks into the next file in a CI shard.
- **Cold-compile and startup budgets:** Do not rely on Vitest's 5 s default for tests paying cold compiler or fixture initialization or child-process startup — reuse immutable compiled fixtures across cases in the file, or set an explicit hang guard matching the 100x rule above.
- **Host and OS isolation:** Never sample live host memory or CPU in unit fixtures, never probe bare PIDs without start-identity checks, never pick hardcoded or random unreserved ports (bind port `0`), and never point unit tests at the real machine-wide reservation store or shared temporary paths.

## Resource gate

In `node scripts/test-suite.mjs run <package-dir> <test-file> --wait <seconds>`, `<package-dir>` is a directory such as `packages/sparkdown`, containing a `package.json` file. `run` and `start` refuse invalid package directories before queue admission.

Transient reservation, waiting-row and guard I/O errors (`EEXIST`, `EPERM`, `EACCES`, `EBUSY`, `ENOENT`) wait within `--wait` only when an exclusive private write probe confirms a writable store and is safely removed. These waits say `reservation files`; a held guard says `guard`, and store-wide write denial refuses immediately as `not run`. Admission retries stop once ownership is published. Updates, release and guard cleanup retry their own file operations under a short bound and retain token and file identity checks; an ownership or release error cannot replay a test child.

The machine-wide reservation admits up to six runs, four per pool. Admission requires 3072 MB of measured free memory plus 1024 MB per already admitted run to cover memory those runs may still commit. Each execution unit checks the 3072 MB floor. Run the test file with `node scripts/test-suite.mjs run <package-dir> <test-file> --wait <seconds>`, which sets the heap and worker caps and queues behind other runs; ask for at most 600 seconds, and on `test-suite: not run` push and read the Test Suite workflow's run for the head instead of queueing again. Run only the test file under work locally, with at most the one or two existing files that exercise the same code; the Test Suite workflow runs whole packages for the pushed head, and a long list of existing files is that package run spelled out, not local work. A repository hook refuses a Vitest call that names no existing test file or more than eight, and a package `npm test` whose script may run Vitest; the runner refuses more than eight files itself, with no override. Where hooks are unavailable, or the command is built from a variable the hook cannot read, this sentence is the rule. Never run a whole package locally: the hook refuses the suite runner's `start` with no override, and a base-branch baseline comes from the workflow's runs on the base branch. Before running Vitest, read [safe commands and result verification](references/vitest.md). Missing summaries, worker crashes or partial manifests are not passes, even with exit status zero.

## 2. Prove red/green

For full verification, read [redgreen execution and recovery](references/redgreen.md) before the driver temporarily changes source files. Never use the shared stash. Name every changed source the test exercises, not the test itself. Use HEAD before committing and origin/main after committing; the driver reverts to its merge base with HEAD.

Inspect the actual failing assertion and full saved logs; a nonzero exit or unrelated failure proves nothing. Require restoration hashes to match before proceeding. After interruption, preserve snapshots and compare source/restoration evidence before resuming. Import-breaking reverts and mutation proofs use the reference's controlled fallback.

For a `test: flake` fix, identify and state the concrete nondeterminism mechanism (async or microtask ordering race, leaked global/jsdom/module state across tests or files, wall-clock or `requestAnimationFrame` timing assumption, ephemeral port or temp-path collision, DOM/worker readiness race, or worker teardown/heap contention). Prefer a deterministic regression test that drives the exact race, ordering or teardown boundary directly so it fails 100% on the base and passes 100% on the fix; when a flake is only statistically reproducible, run a bounded repeated-run or stress loop showing failure on the base and clean passes across the same count on the fix alongside a structural root-cause proof. Never mask a flake with Vitest `retry` options, arbitrary `setTimeout`/sleep delays, weakened assertions, skipped tests, or unjustified timeout bumps outside the 100× hang-guard rule above.

## 3. Broaden verification

Read [suite, typecheck and standalone gates](references/suites.md) when the fix is ready. Run the tests you touched, typecheck the projects you touched with a filter (the typecheck workflow runs the whole gate on the pushed head), and run `node .agents/scripts/check-agent-tooling.mjs` for tooling (`--tier skills` for prose and hook edits). Stage new checks first and confirm discovered inventory, manifest validation, CI triggers and sparse inputs.

Keep the red and green assertions, the files you ran locally, platform skips and any incomplete attempts for the PR; the package suite result comes from the Test Suite workflow on the pushed head. A failure there that you believe pre-exists must be confirmed on `origin/main`, not inferred.
