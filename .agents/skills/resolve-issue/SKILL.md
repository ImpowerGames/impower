---
name: resolve-issue
description: Resolve a specified GitHub ticket through reproduction, an isolated fix, regression and live verification, a draft PR, independent review and approval. Use when asked to implement or fix an issue by number.
---

# Resolve a GitHub issue

Run these steps in order in a dedicated worktree. Commands run from the repository root. Load step skills when reached.

## 0. Preflight

Run `node .agents/skills/drive-web-editor/driver.mjs preflight`. All checks must pass. Tooling/docs-only work without an install uses `preflight --tooling-only`.

Then run the [clean-worktrees](../clean-worktrees/SKILL.md) dry run with `--worktrees` from the main checkout; past the disk check it is advisory. A stand-alone session [runs `--leftovers` and removes each removable worktree](references/worktree.md#remove-finished-worktrees) by name; a coordinated writer removes nothing. Never run the broad apply. Blocked disk headroom requires explicitly authorized bounded recovery; preserve active agents. Refusals and failures remain blockers. Before creating or repairing a worktree, read [worktree setup](references/worktree.md).

Before artifacts, run `writer-artifacts.mjs` via [private allocation](references/publishing.md#private-writer-allocation), naming your runner's scratch directory; scratch goes there.

## 1. Read the ticket

Read the full body, labels and type with `gh issue view N -R <tickets> --json number,title,body,labels` and REST ([tickets](../references/publishing.md#the-tickets-repository)). Verify cited code still supports the claim; investigate missing evidence.

## 2. Create the worktree

Follow [worktree setup](references/worktree.md), failed removals included: never work on main or reuse another issue's worktree. After worktree creation, a repository hook names the session title derived from the branch and the rename call, and refuses shell commands until the session is renamed. All later work runs there.

## 3. Reproduce before you fix

Establish the reported failure before editing and retain before-evidence.

- Compiler/parser/engine: invoke `/write-regression-test` (skill name `write-regression-test`) in reproduction-only mode to write the failing case.
- Editor/preview/visual: invoke `/drive-web-editor` (skill name `drive-web-editor`) and inspect a screenshot of the broken state.
- Extension: invoke `/drive-vscode-web` (skill name `drive-vscode-web`), select served or desktop verification for the reported surface, and inspect its screenshots.
- Tooling/docs with nothing to boot: exercise the pre-change behavior with the relevant standalone check. A newly written check must fail against the base, not merely pass after editing. For prose with no executable check, compare the relevant rules before and after and disclose that manual verification.

## 4. Fix it

Make the scoped change. Follow repository-wide artifact, generated-source, concurrency and comment rules; a comment the code seems to need means the code is unfinished. On a `test: flake` ticket, classify the nondeterminism mechanism and fix the root cause (retries, sleeps, weakened assertions and unjustified timeouts are forbidden). Note out-of-scope findings in one line with `file:line`; filing waits for the post-review sweep. Stage new standalone checks and confirm discovery by `node .agents/scripts/check-agent-tooling.mjs` alongside manifest, trigger and sparse-checkout inputs.

## 5. Regression test

Invoke `/write-regression-test` now (skill name `write-regression-test`). Use full verification for fixes; for tooling, run the checks that exercise the change. Record the failing assertion and green result; wait at most 600 seconds locally, and on `test-suite: not run` push and read the Test Suite workflow rather than queue again. The unfiltered typecheck runs in its workflow once the PR is open, and package suites in the Test Suite workflow once it is marked ready; locally run the test files under work and the typecheck filtered to the projects you touched.

## 6. See the change where it runs

Invoke `/drive-web-editor` now (skill name `drive-web-editor`) for changes under `impower-dev/` or `packages/`. Use the actual project for assets and installed-worker verification for service-worker changes. Inspect before/after pixels; use measured evidence for changes with no visual signature and still inspect for visual regressions.

For `vscode-sparkdown/` changes and the shared language server, invoke `/drive-vscode-web` (skill name `drive-vscode-web`); shared language-server changes use both drivers. Select desktop mode for F5, commands, Game Preview or debugging; disclose an unavailable host as an unverified surface in the PR. Tooling/docs-only work has nothing to boot: run its checks and say so.

## 7. Commit, push, and open a draft PR

Read [commit and publishing](references/publishing.md) before publishing. Stage deliberately by path, remove only your scratch files, read the commit back, push and create a draft from its template. Include the closing reference, test evidence, limitations and any known performance cost. Read the PR back.

A stand-alone session then starts the [program that removes its files after the merge](../clean-worktrees/references/after-merge.md) and names it in the handoff.

The draft starts every workflow except Test Suite, which [runs while the PR is ready](references/publishing.md#7-commit-push-and-open-a-draft-pr). Without waiting, read `gh pr checks`, cite each check as passed, failed or pending (and whether package jobs ran) in Testing and verification, and fix any failure except [main's own](references/ci-evidence.md#a-failure-that-is-mains-own).

## 8. Adversarial review

Check CI for the current head. For cancelled, timed-out or flaky runs, read [CI evidence](references/ci-evidence.md) and diagnose first; guarded reruns use `node .agents/scripts/rerun-ci.mjs`, and unexplained cancellations fail verification.

Invoke `/review-pr` now (skill name `review-pr`), supplying the writer identity and effort read from the runner. The launcher resolves a missing reviewer route from the reviewer defaults; an explicit cross-vendor route from the user or caller overrides it. It owns reviewer counts, risk selection, correction rounds, readiness and approval. Do not approve before its gates pass; invoking it again does not reset the cycle count. The default review cap is three rounds; only an explicit user request (a named bounded limit or a delegated choice) may extend it.

## Waiting on the maintainer

A stand-alone session that would stop for the maintainer's decision or action files a request through [ask-maintainer](../ask-maintainer/SKILL.md) instead, owned by `resolve-issue #<N>` and holding up the ticket, sends the notify-user alert once on filing, continues what the request does not hold, and reads the answer or takes the fallback as that skill describes. A coordinated writer asks its coordinator.

## The completion gate

Implementation is ready for human review only when a behavior test is red on the base and green on the fix (or the relevant tooling check proves the change); live or measured evidence is inspected and limitations disclosed; the PR carries its closing reference and verification; and review has approved its final head.

Report the last independently reviewed commit, rounds used, outstanding findings or verification gaps (or None), changes after that commit, and each final-head CI check as passed, failed or pending. Where the runner wakes the session on check failures, fix a later failure as a correction under the later-round rules; otherwise the pending state in the handoff is the notice. If a gate remains unfinished, leave the PR unapproved and describe the remaining work and next action. Disclosing blockers completes neither the implementation nor the ticket.

After review's last correction is adjudicated, just before approving the PR or asking the user to authorize more rounds, read [outstanding work](references/follow-ups.md) once: fix what this PR can carry and ticket only the rest.

A stand-alone session then [names its leftover scratch folders](../clean-worktrees/references/after-merge.md#name-the-folders-you-made-in-your-scratch-directory), reporting what stays and why.

Before any handoff, read [feedback reporting](../references/feedback-reporting.md) and post any friction from this session that meets its bar.

At completion, or when yielding for input or help, give the chat handoff and invoke [notify-user](../notify-user/SKILL.md) for an optional alert naming the work and next action. Use `done` when no action is needed, `user_input_needed` for a question or review/merge request, or `blocked` when progress requires help. Put evidence, links and missing information in chat.
