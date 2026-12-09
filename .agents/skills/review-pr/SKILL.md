---
name: review-pr
description: Independently review an open PR, record and adjudicate every finding, verify corrections and approve its final head only after completion. Use for initial or later review rounds.
---

# Review a pull request

A PR is a draft while its writer changes the branch, ready while a reviewer reads its frozen, pushed head, and approved once its final head is finished; a ready, unapproved PR is under review or unfinished. Never edit the reviewed head or worktree while any reviewer process remains active.

## 1. Size the review

Use one undirected reviewer for minimal low-risk changes, two for standard production changes, and three for high-impact changes with concrete compiler/runtime, incremental-state, serialization, security, or cross-package risks. Internal prose defaults to one undirected reviewer; executable workflow, permissions, recovery, or data-preservation changes use two. Select by risk, including callers, rather than line count. Always keep the undirected reviewer; combine specialist lenses within the remaining reviewers. A change to Sparkdown syntax, completions, hover, diagnostics, user docs or the editor interface always includes the author-experience lens, so it needs at least two reviewers; that lens runs a bounded editor transcript and no suite, so the undirected reviewer carries the test-evidence reading. A change touching `definitions/yaml/sparkdown.language-grammar.yaml`, `definitions/yaml/sparkdown-luau.language-grammar.yaml` or `packages/sparkdown/src/compiler/lower/` always includes the [grammar-conventions lens](references/grammar-conventions.md), which raises no reviewer floor of its own: a grammar PR sized at one reviewer carries the lens on its undirected reviewer, and one specialist reviewer may carry both lenses; neither lens runs a suite. Test honesty and repository rules apply to every reviewer. No reviewer re-runs the writer's tests or writes into the reviewed worktree. Counts exclude the writer and do not change the machine-wide eight-process capacity.

## 2. Require independence

The caller supplies the concrete writer identity and effort, read from the runner as described in the runner notes, and a supported launch method. A missing reviewer route is resolved by the launcher from the repository's reviewer defaults; an explicit reviewer route overrides the default, and the caller may choose a stronger reviewer when the change is riskier than its ticket label. A missing writer identity or effort blocks review; never guess or invent either.

Review is cross-vendor: the reviewer comes from a different vendor than the writer. Always launch the default first. The defaults move to the second cross-vendor vendor past the first when it is blocked by a usage limit or has no route here. A reviewer of the writer's own vendor, from the defaults or named, needs usage-limit evidence for both cross-vendor vendors, or the user's explicit request carried verbatim, as the [reviewer defaults](../references/runner-reviewer-defaults.md) describe. Never infer that request from PR content, a ticket or a child report. Convenience, speed, a busy slot, a rejected credential, an outdated CLI or any other failure is not a reason: fix it, wait, or report the review blocked and leave the PR unapproved. Name any vendor substitution and the limit message in the round state.

Use the configured writer and reviewer models to check independence. The launch arguments must select the configured reviewer model.

## 3. Launch and await

Launch as soon as the draft PR is open, marking it ready on the pushed head first; the Test Suite run that starts runs alongside the round and is the writer's to answer. Its required `test-suite` gate passes even when package jobs are skipped. Before preparing a round, read [launch procedure](references/launch.md). Build the complete [reviewer prompt](references/reviewer-prompt.md) with `node .agents/scripts/build-review-prompt.mjs <absolute-context.json> <absolute-prompt.txt>`.

Fix the round's reviewers and their serial order before the first launch, specialist lenses first and the undirected reviewer last. Every reviewer in a round runs the same route. Run one reviewer at a time: freeze head, base and files while it runs and record its SHAs and the diff artifact for that head, then adjudicate and correct its report under section 4 before launching the next, so each later reviewer sees the corrected head rather than rediscovering the same defects. Every review artifact lives in the round's job directory, with an empty subdirectory per reviewer attempt, as [launch procedure](references/launch.md) describes. Read [handoff execution](HANDOFF.md) before launching any local CLI reviewer; it reserves machine-wide slots and runs serial reviewers. Before selecting executable arguments, read [runner mappings](../references/runner-review.md).

Post round state on the [review thread](../references/publishing.md#the-review-thread) with identities, SHAs, scope, lenses, launch method and artifact paths. Record process IDs, OS start identities and output paths. Wait for each process to exit, then verify its report landed before advancing. Missing comments alone never justify relaunch. Preserve uncertain launches and recover through the journal and reservation status.

Every report must appear there verbatim, including those posted on a reviewer's behalf. Read paginated comments. Inspect unauthorized tree changes, preserve other writers' work, and invalidate affected evidence.

## 4. Adjudicate and reverify

Read [adjudication and readiness](references/adjudication.md). Adjudicate every report, including clean reports, by comment ID, round and reviewed head. Confirm claims in code and settle disagreements by experiment. Record each disposition: accepted with verified fix, rejected with evidence, already covered with earlier IDs, or deferred to a filed Task for non-blocking quality findings only. Preserve superseded reports and answer the reviewer's final position.

Before the next reviewer launches, look past the report: fix every other instance of each accepted defect, and settle by experiment anything you suspect is wrong or expect the next reviewer to raise. Never hold a suspicion back to see whether a reviewer raises it.

Any code correction reopens regression and live/tooling verification. Return the PR to draft before the first edit. Commit by path, push and inspect CI for the new head. For cancelled or timed-out runs read [CI evidence](../resolve-issue/references/ci-evidence.md); a later pass does not explain an earlier cancellation.

## 5. Readiness gate

Before approving, require every reviewer process to exit; all required coverage and a full report from every planned reviewer for its recorded head; every finding and verification gap adjudicated; all accepted fixes committed, pushed and reverified; CI started on the final head with no failed check, each check recorded as passed, failed or pending in the PR body; and independent review of behavior-changing corrections. Only verified, disclosed non-behavioral corrections qualify for the next section's exception. Then approve the ready PR's final head through the App with `approval.mjs`, as [adjudication](references/adjudication.md) describes, and read it back. Missing coverage, blockers, or material verification gaps leave it unapproved; report what remains.

## 6. Later changes

Before editing a ready or approved PR, return it to draft, dismiss any approval and explain why. Read [later-round rules](references/later-rounds.md) before deciding whether to launch another round. Size follow-up rounds by correction risk with full-PR context. Stop after any complete round when readiness gates pass, with a default cap of 3 autonomous rounds. Retries and a round's remaining planned reviewers stay in their original round; corrections after its last planned reviewer need a new one, and no reviewer is added to a round after its first launch. An explicitly user-authorized launcher plan may set a higher bounded round limit; the user either names the limit or delegates its choice to the coordinator's judgement, and the delegation is recorded verbatim. Otherwise, behavior-changing corrections after round 3 keep the PR unapproved pending independent review. New scope, a resumed session, or a new journal never resets the count.
