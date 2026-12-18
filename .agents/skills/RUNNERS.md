# Runner notes

| Capability              | Claude Code                                                            | Codex                                                                               | Antigravity CLI |
| ----------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --- |
| Repository instructions | CLAUDE.md imports AGENTS.md                                            | AGENTS.md directly                                                                  | AGENTS.md directly |
| Discover skills         | Installer link under the harness project directory                     | Native .agents/skills discovery, plus the installer's compatibility link            | Native .agents/skills discovery |
| Invoke a skill          | Skill tool, named by frontmatter                                       | Use the discovered skill or read its SKILL.md directly                              | As Codex |
| Read and edit files     | Read, Grep, Glob, Write/Edit                                           | File reading and apply_patch/editor capability exposed by the host                  | `read_file`, `write_file`, `edit_file` |
| Rename a session        | set_session_title via tool search when offered; else the hook's acknowledgement | set_thread_title when offered; else the hook's acknowledgement | `session-title.mjs confirm` calls `product.v1.ConversationService/UpdateConversation` when `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN` and `ANTIGRAVITY_CONVERSATION_ID` are set; else acknowledges headless |
| Own model, effort, mode | Desktop `get_session` on `self`, mode set in the app; CLI launch flags and `CLAUDE_EFFORT` | Latest `turn_context` row of the session rollout file                               | [Transcript](references/runner-reviewer-defaults.md); `--harness antigravity` ([details](references/runner-writing.md)) |
| Periodic check-in       | `CronCreate`, recurring; desktop pauses idle sessions unless tracking it, lost on restart; re-armed every 2 days; see `checkIn` config | None verified; wake routine each turn                                               | None (`watch`/`--none`) |
| Independent review      | Agent tool with caller-supplied subagent_type, or a fresh CLI process  | Caller-supplied collaboration model override when available, or a fresh CLI process | Fresh CLI process |
| Private artifacts       | Exclusive directory per agent/attempt; parent scratchpads may be shared; resolve-issue writers use its [allocator](resolve-issue/SKILL.md#0-preflight) | Same                                                                                | Same |
| Observe completion      | Await task status or CLI process exit, then read the review thread's paginated comments | Same                                                                                | Same |
| Shell rewrites          | Bash collapses `\\`→`\`, rewrites leading `/`; PowerShell preserves both | Not measured                                                                        | PowerShell 5.1 preserves both |
| Android emulator        | Maintainer's machine only ([drive-web-editor](drive-web-editor/SKILL.md#android-emulator)) | Same                                                                                | Same |

## Review execution

Before launching a local CLI reviewer, read [reviewer mappings](references/runner-review.md) (cloud containers: [Codex route](references/runner-review.md#codex-reviewer-in-a-linux-cloud-container)) and [handoff execution](review-pr/HANDOFF.md). Supply the writer route and effort, any caller-selected reviewer route, and use the shared reservation launcher. For the writer's model and effort, or a reviewer left to the defaults, read [default reviewer routes](references/runner-reviewer-defaults.md). Native or remote tasks do not satisfy its enforced capacity contract.

## Delegation

Read [writing routes](references/runner-writing.md) before coordinating or launching a writer, and [filing routes](references/runner-filing.md) before filing a ticket.

## Migration and recovery

If installation refuses populated directories, foreign links or broken links, read [installation recovery](references/runner-recovery.md) before retrying. Preserve local skills, driver state and browser profiles.

## Maintenance

When debugging discovery, shell selection or hooks, read [runner maintenance](references/runner-maintenance.md). Hook trust is separate from skill installation; never claim enforcement merely because links exist.
