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
