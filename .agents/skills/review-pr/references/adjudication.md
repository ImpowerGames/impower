# Adjudicate and reverify

All commands run from the worktree root unless stated otherwise.

## 4. Adjudicate, on the review thread

Reviewer output is a hypothesis, not a verdict; reviewer sessions confidently report defects that do not exist. A reviewer that failed with a rate-limit error did not run: relaunch it after the reset the error names, as the same round and reviewer, before launching the next. Adjudicate each usable report when its reviewer exits, before the round's next planned reviewer launches; the round is complete only when every planned reviewer has reported. If the coordinator exits, recover from the recorded launch IDs and start times before replacing any attempt; a missing comment is not evidence that a process exited.

For every finding, confirm it yourself in the code before acting. A claimed `file:line` that does not say what the reviewer claims is a dead finding, full stop. When two reviewers disagree about the same lines, break the tie by experiment rather than by the more convincing prose: for a claim that a test does not cover a branch, disable that branch and re-run; a suite that stays green proves the claim. Record the mutation and its result in the adjudication.

Give every unverified concern and coverage gap an explicit disposition too: establish a defect, resolve it with evidence, or retain it as an outstanding verification gap with its risk and next action. Do not change code merely to satisfy speculation. A material correctness or safety gap keeps the PR unapproved; a nonblocking limitation must be disclosed with the reason it does not prevent approval. Reviewer agreement is not proof.

Then dispose of every finding where it lives, on the PR's [review thread](../../references/publishing.md#the-review-thread): the PR while the cutover switch is off, the internal ticket (`<T>` in the commands below) once it is on. Adjudicate every comment a reviewer posted, the latest correction winning: a reviewer that posts twice, or corrects itself in a later comment, is answered on its final position, and the earlier comment is named as superseded rather than left looking open. Post one adjudication comment per review on the thread via `--body-file` (`gh issue comment <T> -R <tickets> --body-file <file>`), read back by id, naming the review comment ID, round, reviewed head and every finding's disposition:

- Accepted: fixed, with the commit SHA and verification.
- Rejected: the concrete reason and evidence, including a claim not confirmed at its cited location.
- Already covered: the earlier finding, adjudication ID and fix that cover it.
- Deferred: the Task number filed for it with the file-task skill, and why the PR is finished without it.

A report with no findings still gets an adjudication comment naming its review comment ID, round and reviewed head, explicitly recording no findings and disposing of any coverage gaps or unverified concerns. Put `Adjudication` in the comment's first line so the merge gate recognizes it. A clean report is not its own adjudication.

Reviewers report at two tiers. A defect is answered only by acceptance or rejection. A quality finding (correct code that costs someone later) may instead be deferred, but only when its severity is `should-fix` or `optional`, the consequence the reviewer named is real, and fixing it would widen the PR beyond its issue; a quality finding that is cheap to fix in place is accepted and fixed. A finding that the fix suppresses the symptom while its cause remains is never deferred, whatever its tier or severity: the root-cause fix of the PR's own defect belongs in the PR, even across subsystems, so it is accepted and fixed or rejected with evidence, and only an unsettled behavior decision about it goes to the user (or the orchestrate-issues coordinator) as a question. A `blocking` severity, whichever tier it was reported under, keeps the PR unapproved until it is fixed or rejected with evidence. A quality finding that names no consequence has not met the reporting bar; reject it on that ground and say so.

Adjudicate late or out-of-order reports against current HEAD. For each finding, state whether it remains live, is already fixed (name the commit and verification), or is no longer applicable (explain the current code). Name the commits between that report's reviewed head and current HEAD that the reviewer did not see. Preserve the report and its original round; arrival order does not change coverage or reset the stopping rule. A live finding that needs a code change follows [later-round rules](later-rounds.md) before editing.

The adjudicating writer and every reviewer read comments through the paginated API. List all IDs and headings with `gh api repos/<tickets>/issues/<T>/comments --paginate --jq '.[] | [.id, ((.body // ([]|implode)) | split([10]|implode)[0] | rtrimstr([13]|implode))] | @tsv'`, then fetch each relevant full body with `gh api repos/<tickets>/issues/comments/<id> --jq .body`. Persist long bodies to private files and read them in bounded sections so tool output limits cannot hide later findings. Read back every published review and adjudication body, not only its heading. Do not use `gh pr view P --comments` for adjudication or prompt preparation; once the switch is on the public PR holds no review comments, and the public-repository guard refuses that read.

To correct your own posted adjudication, write its complete replacement body with an editor and run `node .agents/skills/review-pr/edit-comment.mjs <T> <comment-id> <body-file>`. Use the adjudication's comment ID from the review thread. The helper checks the ticket and authenticated author before editing and reads back the same comment to verify its full body. If the read-back fails after the write, inspect the comment before retrying.

When a finding's fix depends on a defect older than the branch, fix the older defect on the branch too and say so under Notes for reviewers; ticket it separately only when the fix can stand without it.

Do not silently drop findings; an unanswered review comment on the thread reads as an open defect.

Once a reviewer has exited and its report is read and adjudicated, reclaim its disposable scratch with `node .agents/scripts/reviewer-probe-cleanup.mjs <absolute-journal>`. Every review launch must record a snapshot and an exit or the verified settlement described below before anything is removed. The command preserves every pre-launch entry including `evidence/`, top-level Markdown reports and notes, and the recorded report, completion, output and diagnostics files. The journal and plan stay in the launch-state directory. Shared reviewer directories use their earliest snapshot. Both automatic and journal cleanup keep direct test-suite evidence at its original absolute paths so report citations and run records still resolve. Cleanup keeps the evidence directories and their ancestors and prunes disposable siblings within its scope. An unreadable or uncertain entry is retained and named. The launcher's automatic cleanup after exit handles probe clones and installs. A reservation entry naming the reviewer directory skips removal. Retry after that run ends. For a reviewer the launcher did not run, delete only the directories its report names as its own scratch.

Cleanup also accepts a launch settled by `recover-lock` or `settle-launch` when its recorded coordinator and child identities match and remain absent. A delegated execution service still requires the recorded exit and confirmed drain; a bare `confirmed-absent` event does not authorize removal. Follow [handoff recovery](../HANDOFF.md) for transient retries, residue diagnostics and evidence retention.

Before the next reviewer launches, or the round closes, look past the findings you were given. For each accepted finding, search the rest of the change for the same class of defect and fix every instance, not only the cited line. Then list whatever you yourself suspect may be wrong, including anything you expect the next reviewer to raise, and settle each item now: confirm it by reading the code or by experiment and fix it, or dismiss it with the evidence. Never hold a suspicion back to see whether a reviewer raises it: a reviewer spent rediscovering what the writer already doubted is wasted, and a doubt no reviewer happens to raise ships unexamined. This is a check, not licence to change code on speculation; a suspicion changes code only once it is established. Record what you checked and what it showed in the adjudication comment.

---

## 5. Re-verify, then approve

Any change made in response to review re-opens verification and the tests: re-run the regression test (the write-regression-test skill's `redgreen`, with `--base origin/main` once the fix is committed; for a change pinned by a standalone check under the shared tooling directories, re-run that check in place of `redgreen`) and re-take the live evidence (the drive-web-editor skill, or the checks that exercise a change with nothing to boot). A review fix is a code change like any other, and it is the one most likely to be committed unverified. Return the PR to draft (`gh pr ready --undo`) before the first edit, commit by path and push; mark it ready again on the corrected, pushed head right before the next reviewer launches, whether that is the round's next planned reviewer or the next round's first. The diff lives in the round's job directory, so there is nothing in the tree to clean up.

When the check imports a name the base revision does not export, `redgreen`'s revert fails at import: stage the base revision's file in a scratch directory beside the current check, with any sibling it imports and a junction to `node_modules`, and run the check there, reporting the failing case count. A base file that exits the process on a refusal hides every case after it; patch the scratch copy's exit into a throw, say so in the adjudication, and count the failures from the full run.

An approval of the PR's head means this diff is finished and ready to be reviewed by a human. Make that claim only when every one of these is true:

- Every reviewer you spawned has exited, and every planned reviewer has supplied a usable report for the head recorded for it.
- Every report is on the review thread with an adjudication naming it, including no-findings reports and the ones you posted on a reviewer's behalf (see [launch procedure](launch.md)).
- Every finding is adjudicated in your adjudication comment, accepted, rejected, already covered, or deferred to a filed Task under the conditions above, with nothing left unanswered.
- Every fix you made in response is committed, pushed, and re-verified as above, and the last push is on the PR.
- No required lens is missing or outstanding from an aborted or retried attempt (see [independence](../SKILL.md)).
- Behavior-changing fix commits have themselves been independently reviewed under [later-round rules](later-rounds.md). A correction made between a round's reviewers counts as reviewed when a later reviewer of that round whose lens covers the changed code reviewed a head containing it; the undirected reviewer covers the whole change. Only verified non-behavioral corrections qualify for its disclosed exception.
- The PR is ready on its final pushed head, CI has started on that head and no check on it has failed (`gh pr checks`), and no blocking finding or material verification gap remains. A head pushed while the PR was a draft has no Test Suite run of its own until the PR is marked ready on it. Approval does not wait for pending checks: whoever merges (the maintainer, or an orchestrated Feature's coordinator through its merge gate) merges only after CI finishes. Read `gh pr checks` once before approving, and record each check as passed, failed or still pending in the PR body's Testing and verification section (the latest PR report's once the switch is on) and in the handoff. A failed check on the final head, including one that fails after the approval, is the writer's correction to make. The one exception is [a failure that is main's own](../../resolve-issue/references/ci-evidence.md#a-failure-that-is-mains-own): it is no correction on this branch and stops no round, adjudication or reverification; it holds the approval alone, which follows the merge of main once main is green.
- No external blocker remains. Under Notes for reviewers (the PR report's once the switch is on), name any prerequisite outside review (such as another PR holding required files), what must happen first, and the remaining work in the order a follow-up session should perform it. Leave the PR unapproved until that prerequisite and the remaining gates are satisfied.

Only then approve the head, naming it in full:

```bash
node .agents/skills/review-pr/approval.mjs approve <P> --head <full sha>
```

The tool approves as the ask-maintainer App, impower-agents (`impower-agents[bot]` on the public PR), with an empty body; GitHub refuses an approval by the PR's author, and agents open PRs through the maintainer's login. It needs the App's key (`ASK_MAINTAINER_APP_KEY`, see [ask-maintainer's identity](../../ask-maintainer/references/identity.md)), a token limited to pull requests on the code repository, an open PR that is not a draft, and a head equal to the PR's current head; it refuses otherwise and names the reason. There is no fallback through the maintainer's account: without the key the PR stays ready and unapproved, and the handoff says so. The public-repository guard refuses `gh pr review`, so the tool is the only route to a review there. Read the approval back:

```bash
node .agents/skills/review-pr/approval.mjs status <P>
```

An approval counts only for the head it names. If you run out of budget, get blocked, or hand the session back with any of the above unfinished, leave the PR unapproved (a draft while corrections remain) and say plainly on the review thread and to the user what is still outstanding.

---
