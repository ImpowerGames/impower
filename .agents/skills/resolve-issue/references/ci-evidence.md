# Read CI evidence

All commands run from the worktree root unless stated otherwise.

## A cancelled or timed-out run

Read CI results for the current head before declaring completion. For a job reported as `cancelled` or `timed_out`, retain its run and attempt IDs and inspect jobs, steps, logs and check annotations. `gh api repos/ImpowerGames/impower/actions/runs/<run-id>/attempts/<attempt>/jobs --paginate` supplies job timestamps and conclusions. Read the workflow at that run's `head_sha`, including job and step `timeout-minutes`, and compare the affected interval with its configured bound. Also inspect concurrency settings and newer runs on the branch. An explicit timeout annotation or log establishes a timeout; elapsed time near a bound is only supporting evidence. A cancelled conclusion or absence of a newer run does not establish the cause: manual cancellation and other interruptions remain possible. If evidence is incomplete, report the cancellation as unexplained and retain the failed verification gate. Diagnose the cause before changing a timeout or rerunning; a later green run does not explain the earlier cancellation.

## A failure that is main's own

A red main holds merges into main and nothing before them. A failed Test Suite job on your head is main's own failure, and no correction of yours, when all three of these hold:

- Main's latest completed, uncancelled push run of the Test Suite failed the same job. List the runs with `gh run list -R ImpowerGames/impower --workflow test-suite.yml --branch main --event push --limit 10 --json databaseId,headSha,status,conclusion,createdAt,url` and take the newest whose status is `completed` and whose conclusion is not `cancelled`; its failed jobs are in `gh api repos/ImpowerGames/impower/actions/runs/<run-id>/jobs --paginate`.
- Your run tested the commit that run failed on. A pull request's run tests the head merged with main as main stood when the run was created, so a run created after main's failing run was created includes that commit, and one created before it does not.
- Your run fails no test that main's run passes. Read both runs' failing tests for the job with `gh run view <run-id> -R ImpowerGames/impower --log-failed` and compare the names as an exact inventory; equal totals are insufficient. A test that fails only on your head is your own failure, whatever else the job shares with main.

While all three hold:

- Record the failure under Testing and verification as main's own, naming main's run, the job and the failing tests. Change no code, test or time bound to get around it.
- Leave the repair to whoever merged the commit, and start no fix of your own. Search the tickets repository for an open ticket naming the failing test. When there is none, a writer under a coordinator reports the failure to it, and a stand-alone session hands it to the [filing route](../../references/runner-filing.md) at once, without waiting for the outstanding-work sweep, because a red main holds every merge.
- Keep working. Launch, adjudicate and correct review rounds as on a green main: no round, correction or verification waits for main.
- Keep a head whose checks pass clear of the failure. Merge a red main into the branch only to resolve a conflict.
- Hold the approval alone. Readiness requires no failed check on the final head, so once every other gate holds, leave the PR ready and unapproved, name main's red run as the prerequisite outside review, and hand off or report to the coordinator with that as the one thing left.

Once main's push run is green, the failed checks on the head are stale: return the PR to draft, merge main, push, mark it ready and approve the new head under the usual readiness gate. A clean merge of main keeps the review's coverage. Any failure on that head is yours.

## A flaky CI failure and guarded reruns

Direct workflow reruns (`gh run rerun` and `POST .../actions/{runs,jobs}/.../rerun*`) are refused by a PreToolUse hook so intermittent test failures are never erased without a filed Bug. Never toggle draft/ready or push an empty commit (`git commit --allow-empty`) to discard a failed `Test Suite` run: both `review-pr`'s approval tool and `orchestrate-issues`'s merge gate inspect earlier `run_attempt`s and completed `pull_request` runs on `head` and tree-identical commits, refusing approval or merge unless every failed test job is cited on an open or closed-as-completed `test: flake` Bug.

When a CI job fails on an intermittent test in code your PR did not touch, run the non-blocking guarded helper:

```sh
node .agents/scripts/rerun-ci.mjs --run <run-id-or-url> --pr <P>
```

- It fetches the failed job's log via `actions/jobs/<id>/logs` (even while other shards in the run are still `in_progress`, stripping ANSI escape sequences), extracts the failing test file(s), test name(s), commit SHA, job name and attempt URL, and compares them against the PR's changed files and package scopes.
- If your PR touched the failing test file or its package, `rerun-ci.mjs` refuses the flake rerun: diagnose and fix the failure in your PR. Only when you have verified that the exact same job and test already failed on `origin/main` may you pass `--preexisting-main-run <main-run-id-or-url>` to prove pre-existence.
- Otherwise, it searches the tickets repository for an existing `test: flake` Bug matching the test: appending a recurrence comment with the run/attempt URL and log excerpt to an open match, or creating one typed `Bug` with `test: flake` under the standing Test Flakes umbrella (`node .agents/repos.mjs flakes`) carrying its milestone (linking any closed prior flake Bug as a recurrence, never reopening a closed umbrella)—and immediately triggers `gh run rerun <id> --failed` without pausing your current work. Under `orchestrate-issues`, include the filed or updated flake Bug number in your report (or message the coordinator) so the coordinator registers and claims it in its `flakes` lane (`issue-run.mjs flake --ticket <B>`).
- For a verified pre-Vitest runner or network outage (checkout, setup, or `npm ci` failed and Vitest never ran), pass `--infra --reason "<outage>"`; `rerun-ci.mjs` verifies the step conclusions before rerunning without filing a flake Bug, and refuses `--infra` whenever a test execution step ran and failed.
- On a red `main` push run caused by an unrelated flake (not touched by the merge commit), `rerun-ci.mjs` files or updates the flake Bug first and permits rerunning `main` only after a coordinator claims that flake Bug in its run record; failures in code touched by the merge commit remain refused and stay under `repair-main`.
