# Assign Priority and Effort

Priority and Effort are organization issue fields, available directly on repository issues. Use the existing definitions; Projects access is unnecessary for these assignments.

## Choose values

Read each ticket's scope, evidence, dependencies and verification work. Use current option names from GitHub. The current rubric is:

| Field | Value | Use when |
| --- | --- | --- |
| Priority | Urgent | A confirmed severe problem needs immediate intervention, such as ongoing data loss or a critical workflow blocked without a workaround, or a maintainer request waiting on the maintainer while holding up tickets. |
| Priority | High | Recurring failures, integrity risk or substantial wasted work make this worth resolving soon. |
| Priority | Medium | A useful improvement has a workable alternative or narrower impact. |
| Priority | Low | The benefit is modest or the problem infrequent. |
| Effort | Low | A focused change has a clear fix and limited verification. |
| Effort | Medium | Several interacting changes or a focused investigation need broader verification. |
| Effort | High | New infrastructure, substantial uncertainty or coordination across multiple systems makes the work sizeable. |

Effort includes reproduction, implementation, regression and platform verification; it is an estimate, not a time commitment. Record a concise rationale for the estimate and note meaningful uncertainty.

When triaging the feedback inbox, recurrence informs Priority but does not determine it alone. Record a brief reason for each Priority estimate, especially a changed existing value. Keep triage decisions in a separate private artifact without adding unsupported properties to the triage plan. Present the estimates with the Tasks the triage files.

## Publish and verify

Discover current IDs and options using:

```sh
gh api -H "X-GitHub-Api-Version: 2026-03-10" orgs/ImpowerGames/issue-fields
```

Resolve the exact field definition needed by the calling workflow and validate that it is `single_select`. Read the target's current values and open state before editing.

Write a JSON request with an editor. Its `issue_field_values` array contains only changed fields, each with the discovered integer `field_id` and the selected option name as `value`. If no changes are needed, skip the write. Use POST to preserve unrelated fields; an empty array clears all fields, and PUT replaces them. `<tickets>` is the [tickets repository](publishing.md#the-tickets-repository).

```sh
gh api -X POST -H "X-GitHub-Api-Version: 2026-03-10" repos/<tickets>/issues/<number>/issue-field-values --input <absolute-request.json>
gh api -H "X-GitHub-Api-Version: 2026-03-10" repos/<tickets>/issues/<number>/issue-field-values --paginate
```

Verify `single_select_option.name` for every assigned field before reporting publication complete. A body mention is not field assignment. If publication is uncertain or fails after issue creation, preserve the issue URL and pending value, report the incomplete step, and read before retrying. Repair the same issue; do not create a duplicate. Retain existing unrelated field values.

For feedback triage only, populate missing Priority and Effort on open `workflow: skills` work tickets and assign both on newly filed Tasks. Skip the feedback inbox and closed work; retain other existing values unless reassessment is authorized by the triage skill.

An orchestrate-issues coordinator populates a missing Effort on the open sub-issues of the parent it was invoked for, recording the rationale in a comment on the ticket. It never changes an existing Effort or Priority and never assigns a missing Priority; the only Priority it sets is that of a slice it files, which takes the highest Priority among its Bugs as [slicing](../orchestrate-issues/references/slicing.md) describes.

The [ask-maintainer](../ask-maintainer/SKILL.md) tool sets `Priority` to `Urgent` on every request it files, and on a tagged maintainer task that holds up tickets (`tickets` non-empty), verifying the assignment on read-back; it leaves `Priority` unchanged when `tag` holds up no ticket, and clears `Urgent` `Priority` when a decision's `fallback` goes ahead without the maintainer or when a filed request is withdrawn.

See GitHub's [issue field value API](https://docs.github.com/en/rest/issues/issue-field-values).

## Access setup, only when needed

Check the operations above before changing authentication. The existing repository login may already work.

For a fine-grained token, select resource owner `ImpowerGames`, the [tickets repository](publishing.md#the-tickets-repository) (select both repositories `.agents/repos.json` names so the token keeps working across the cutover), repository **Issues: Read and write**, and organization **Issue Fields: Read-only**. The account must have repository write access. Organization approval may also be required under its token policy. These permissions cover reading definitions and writing values, without permission to alter field definitions. See [organization issue-field access](https://docs.github.com/en/rest/orgs/issue-fields) and the issue field value API above.

For a GitHub CLI OAuth login that already writes repository issues, a missing definition-read permission can be added with `gh auth refresh --hostname github.com --scopes read:org`; complete its browser authorization. This command refreshes the stored OAuth login, not an externally supplied token. For a fine-grained or environment-supplied token, adjust that token's permissions instead. See [GitHub CLI authentication refresh](https://cli.github.com/manual/gh_auth_refresh). Do not request `project` or `read:project` for issue-field assignment.
