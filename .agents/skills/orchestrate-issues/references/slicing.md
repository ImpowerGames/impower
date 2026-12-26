# Slicing loose Bugs

Step 2 turns a parent's loose Bugs into Task slices before the first plan, so Bugs that share a mechanism go to one writer, one worktree and one review cycle instead of one each. The coordinator files, re-parents and orders the slices itself under the grant in Authority. It does not ask the maintainer to approve the grouping, since organizing the work is its job.

## Which Bugs are loose

A Bug is loose when it is open, sits directly under the parent or under a container in the parent's tree, and has no PR, worktree, writer or pending start: the snapshot shows its PRs and worktrees, and the record shows its writers and pending starts. The step runs when two or more Bugs are loose. A parent that is already sliced, such as a Feature filed through file-feature whose sub-issues are its slices, skips it.

## Grouping on evidence

Group Bugs only when reading the code behind each one shows that they share a mechanism or a file set. Titles and labels are not evidence. A sub-agent may do the reading and return each Bug's mechanism and the files a fix would edit, with `file:line` citations, so the coordinator's long-lived context stays small.

Mis-grouping is the costly failure. A Bug that does not belong holds every other Bug in its slice until the slice's PR merges, because none of them is delivered on its own. When the evidence for one Bug is weak, leave that Bug as its own ticket.

## Rules for a slice

- Each slice is one reviewable PR. A group too large to review as one PR becomes several slices.
- A slice holds only Bugs. The planner delivers a Task or Feature's sub-issues only when they are all Bugs (`delivers` in `issue-run.mjs`). A slice with any other sub-issue is a container and is never dispatched for them.
- A slice holds at least two Bugs. A lone Bug is already its own slice, so it is never wrapped in a Task.
- Never re-parent a Bug that has a PR, worktree, writer or pending start. That work stays with its own ticket.
- The slice's Effort is the Effort of its hardest Bug, since it sets the writer's effort. A Bug with no Effort is estimated first, as [issue fields](../../references/issue-fields.md) describes.
- The slice's Priority is the highest Priority among its Bugs (Urgent, then High, Medium and Low), since the coordinator sets the slice's fields when it files it. When none of its Bugs has a Priority, the slice has none: the coordinator never assigns a missing Priority, and a ticket without one dispatches like any other.
- The slice is `blocked_by` the current tail of the serial chain for the file set it edits, chosen outside its own Bugs. The tail is the last undelivered ticket in the parent's tree whose fix edits those files, other than a Bug the slice will hold or a ticket that waits, directly or through others, on one of those Bugs. A slice blocked by one of its own Bugs never dispatches, because the planner keeps a slice's own blockers (`undelivered` in `issue-run.mjs`) and only the slice's merge can deliver that Bug. With the tail chosen this way, no two slices on one file set are eligible at once. A slice with no such ticket on its file set starts the chain and has no such blocker.
- Never group two Bugs when a ticket outside the slice sits between them, waiting on one and blocking the other. The planner moves the second Bug's blocker onto the slice, so the slice waits on that ticket while that ticket waits on the slice's merge. Leave such Bugs in separate slices, or as their own tickets.

## Filing and re-parenting

1. File each slice as a Task through the [filing routes](../../references/runner-filing.md). The prompt names the coordinated parent issue, the Bugs the slice holds, the shared mechanism with its `file:line` evidence, the file set, the Effort to set and the blocker. Under file-task, the blocker is a "Blocked by" sentence that `record-blockers.mjs` records. The route puts a ticket whose prompt names a coordinated parent on that parent's projects and leaves its parent and milestone to the coordinator, so the steps below attach the slice, copy the milestone and read its parent, milestone and projects back.
2. Attach the slice under the parent, or under the container its Bugs came from, with `gh api -X POST repos/<tickets>/issues/<under>/sub_issues -F sub_issue_id=<id>`, where `<under>` is that ticket's number and `<id>` is `gh api repos/<tickets>/issues/<slice> --jq .id`. Read the link back with `gh api repos/<tickets>/issues/<slice>/parent --jq .number`, which answers `<under>`.
3. Move each Bug under its slice with `gh api -X POST repos/<tickets>/issues/<slice>/sub_issues -F sub_issue_id=<id> -F replace_parent=true`, where `<id>` is `gh api repos/<tickets>/issues/<N> --jq .id`. Then read the slice's sub-issues back.
4. Copy the parent's milestone to the slice, since GitHub copies none from a parent: read its number with `gh api repos/<tickets>/issues/<parent> --jq .milestone.number`, set it with `gh api -X PATCH repos/<tickets>/issues/<slice> -F milestone=<number>`, and read `.milestone.title` back. A parent with no milestone leaves the slice without one.
5. Read the slice's projects back with `gh issue view <slice> -R <tickets> --json projectItems --jq '[.projectItems[].title]'`, and those of the ticket it went under with `gh issue view <under> -R <tickets> --json projectItems --jq '[.projectItems[].title]'`. When the slice is missing from one of that ticket's projects, put it there as the [shared step](../../references/publishing.md#place-a-filed-ticket) describes and read its projects back again.
6. Set the slice's Priority through the [issue-fields procedure](../../references/issue-fields.md) and read it back, since the filing routes set only Effort. A slice whose Bugs carry no Priority is left without one.
7. Run `snapshot` again, so the plan reads the new tree.

## Dispatched slices and Bugs that arrive mid-run

A slice is dispatched once it is claimed. Its brief fixes the tickets its PR delivers when it is printed, so a Bug added afterwards has no closing reference in that PR. The PR then merges and leaves the Bug open, and the planner plans the Bug as `decision-needed`. So a Bug never joins a dispatched slice.

A Bug that a later snapshot shows under the parent goes through this step again, and so does a Bug the coordinator attached after triaging it as one the parent needs ([tickets filed during the run](writer-reports.md#tickets-filed-during-the-run)). Two or more new loose Bugs that share a mechanism get a new slice, and a slice that is not claimed yet may take a Bug on the same evidence. A Bug that is alone stays its own ticket.

## Reporting

The pre-dispatch report in step 0 lists each slice filed, with its Bugs, its file set and its place in that file set's chain (the ticket it is `blocked_by`, or that it starts the chain). A slice filed mid-run is reported the same way at the next report.
