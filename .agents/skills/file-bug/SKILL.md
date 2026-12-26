---
name: file-bug
description: File a Bug from a reported defect after reproducing it. Use for requests to log or ticket wrong behavior; fixing a specified issue belongs to resolve-issue.
---

# File a bug ticket

Produce one actionable Bug or add evidence to an existing open match. Reproduce before filing; do not silently turn an unverified claim into a confirmed defect.

## 1. Read and find context

Collect the surface, script/project, steps, exact symptom and available build information. Inspect supplied artifacts and search open and closed issues by concept before building a reproduction. Add evidence to an open match; cite relevant closed reports in a new ticket. Ask only for missing information that blocks reproduction.

If supported, name the session `FILE bug: <short behavior>`; leave a parent workflow's title unchanged.

## 2. Reproduce and diagnose

Before building a reproduction, read [reproduction and diagnosis](references/diagnosis.md). Use a neighboring passing fixture's syntax, minimize inputs and verify that the failure matches the user's symptom.

Select the existing seam: invoke write-regression-test in reproduction-only mode for compiler/engine tests, drive-web-editor for editor/preview, or drive-vscode-web for extension behavior. Assets require a whole project. Look at captured pixels for visual bugs; measure performance symptoms and nondeterministic failure rates. Before interpreting empty language surfaces or a failing baseline suite, read [surface caveats](references/surface-caveats.md).

Retain script/test, exact command, output, commit and screenshots. A preserved CI test failure (run/attempt URL, commit SHA, job/shard, test name and assertion/stack excerpt) or local `scripts/test-suite.mjs` fail-to-pass flake marker on untouched code already counts as confirmed evidence of an intermittent defect: never drop it as “Not reproduced” merely because a single local run passed; apply the `test: flake` label (`node .agents/repos.mjs flake-label`) and place it under the standing Test Flakes umbrella (`node .agents/repos.mjs flakes`). Once reproduced or confirmed from CI logs, investigate the cause within a bounded effort; label the root cause confirmed only with confirming evidence, otherwise suspected or unknown. Do not implement the fix here.

## 3. If reproduction fails

Tell the user what was tried, where, and what happened instead; ask for the missing artifact/environment. Do not file unless the informed user still requests a ticket. In that case state “Not reproduced” and preserve attempted steps.

## 4. Estimate and publish

Before writing the ticket, read [Bug body requirements](references/publishing.md), [shared publishing rules](../references/publishing.md), and [Effort and issue-field publishing](../references/issue-fields.md). Estimate the complete work, including reproduction, implementation, regression coverage and platform verification; retain a concise rationale and any uncertainty. Use the Bug template in order, confirmed evidence, expected/actual behavior, environment, and bounded analysis with commit-specific source references.

Create with type Bug and current area labels in one call, then assign and read back Effort on the created issue using the shared procedure. Read the body and type back too. Then [place the ticket](../references/publishing.md#place-a-filed-ticket) under an open parent with the parent's milestone and on a project, reading the parent, milestone and project back. The ticket is fully filed only when all six persisted values are verified. If Effort assignment fails after creation, preserve the issue URL and pending estimate, report the incomplete metadata step, and repair the same issue after access recovers; do not create a duplicate.

## 5. Hand off

Put the issue number in the session title when appropriate. Remove only your scratch test/repro artifacts and stop servers you started; preserve unrelated pre-existing changes. Tell the user the issue and finding. If fixing is requested, hand the number to resolve-issue rather than performing a partial fix in this workflow.

At completion, or when yielding for input or help, provide the normal chat handoff and invoke [notify-user](../notify-user/SKILL.md) for an optional companion alert identifying the work and next action. Use `done` when no action is needed, `user_input_needed` for a question or review/merge request, or `blocked` when progress requires help. Preserve this workflow's gates and include evidence, links and missing information in chat. If the notifier is unavailable, skip it silently.
