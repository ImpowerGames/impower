---
name: file-feature
description: Plan new functionality through research and a design interview, then file an agreed Feature ticket. Use before implementing new behavior; specified tickets belong to resolve-issue and defects to file-bug.
---

# Plan and file a feature

Settle the author's intended behavior and file the agreed plan; implementation follows through resolve-issue in a fresh session.

## 1. Find facts

Inspect the existing code, relevant Sparkdown guide chapters, nearest feature's pipeline and prior tracker discussion. Answer factual questions yourself. If substantial exploration benefits from a subagent, delegate that bounded exploration while asking independent design questions. Name the session `FILE feature: <short capability>` when supported.

Before recommending design choices, read [prior-art research](references/prior-art.md) and compare relevant peer systems. Ground specific claims in documentation; fit recommendations to this project's conventions.

## 2. Interview

Before the first round, read [interview format and decision checklist](references/interview.md). Ask currently unblocked decisions together, numbered with a recommended answer and reason. Wait for answers before asking dependent questions. Cover the author's problem, concrete surface, semantics/edge cases, preview versus play, shipping surfaces, reuse, tests and scope where applicable.

Do not file until the user confirms shared understanding. Delegated decisions are marked “decided by default.” If the session is unattended and decisions remain open, post the questions and stop. For uncertainty about facts or incomplete semantic coverage, consult [interview judgment](references/judgment.md).

## 3. Plan the architecture

Once behavior is agreed and before sizing or filing tickets, read [architecture planning](references/architecture.md) and map the design onto the current codebase at `HEAD`. Verify every pipeline seam (`file:line`), check open tickets and remote branches for active collisions, pin cross-package contracts and state ownership across preview scrub, timed play, checkpoint restore and save/load, and place any per-keystroke, per-compile or per-frame cost with its measurement seam.

Proceed straight to sizing when the codebase gives one clear path. Pause for a brief architecture round only when mapping the code exposes a real engineering trade-off, scope multiplier or conflict with the agreed surface; record any resulting choices and rejected alternatives in the ticket. If the session is unattended when a blocking trade-off surfaces, post the round and stop before creating tickets.

## 4. Size, estimate and publish

If the settled architecture needs multiple PRs, read [vertical slicing](references/slicing.md) before filing the parent and dependent Task slices, deriving slice boundaries, per-slice verification seams and blocker dependencies from the verified seams.

Before drafting or publishing, read [Feature body requirements](references/publishing.md), [shared publishing rules](../references/publishing.md), and [Effort and issue-field publishing](../references/issue-fields.md). Estimate the complete work from the verified architecture, including implementation, regression coverage and platform verification (and reproduction where applicable); retain a concise rationale and any uncertainty. For a sliced feature, estimate every created ticket independently and apply the rest of this publication gate to every slice as well as the parent.

Use the template in order, preserve alternatives and decision reasons, specify verifiable acceptance criteria, and create the issue with type Feature and current area labels in one call. Then assign and read back Effort on the created issue using the shared procedure. Read the body and type back too. Then [place each ticket](../references/publishing.md#place-a-filed-ticket): a root Feature gets a milestone and a project, and each slice its parent, the parent's milestone and the parent's project, reading the parent, milestone and project back. A ticket is fully filed only when its body, type, Effort and placement are verified; a slice also needs the recorded dependency read-back for every blocker its body states. If Effort assignment fails after creation, preserve the issue URL and pending estimate, report the incomplete metadata step, and repair the same issue after access recovers; do not create a duplicate. Rename with the issue number when supported.

## 5. Hand off

Give the user the issue number and a short plan. Implementation uses resolve-issue on that ticket in a fresh session; do not begin it here. Retain the design in the ticket, including any draft document as the design of record and the slice dependencies.

At completion, or when yielding for input or help, provide the normal chat handoff and invoke [notify-user](../notify-user/SKILL.md) for an optional companion alert identifying the work and next action. Use `done` when no action is needed, `user_input_needed` for a question or review/merge request, or `blocked` when progress requires help. Preserve this workflow's gates and include evidence, links and missing information in chat. If the notifier is unavailable, skip it silently.
