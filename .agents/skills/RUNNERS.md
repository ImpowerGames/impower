# Runner notes

| Capability              | Claude Code                                                            | Codex                                                                               | Antigravity CLI (`agy`) |
| ----------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --- |
| Repository instructions | CLAUDE.md imports AGENTS.md                                            | AGENTS.md directly                                                                  | AGENTS.md directly, read from the start folder up to the repository root |
| Discover skills         | Installer link under the harness project directory                     | Native .agents/skills discovery, plus the installer's compatibility link            | Native .agents/skills discovery |
| Invoke a skill          | Skill tool, named by frontmatter                                       | Use the discovered skill or read its SKILL.md directly                              | Use the discovered skill or read its SKILL.md directly |
| Read and edit files     | Read, Grep, Glob, Write/Edit                                           | File reading and apply_patch/editor capability exposed by the host                  | `view_file`, `grep_search`, `find_by_name`; `write_file` and `edit_file` |
| Rename a session        | set_session_title via tool search when offered; else the hook's acknowledgement | set_thread_title when offered; else the hook's acknowledgement | None; the hook's acknowledgement |
| Own model, effort, mode | Desktop `get_session` on `self`, mode set in the app; CLI launch flags and `CLAUDE_EFFORT` | Latest `turn_context` row of the session rollout file                               | Latest `PLANNER_RESPONSE` row of `$env:ANTIGRAVITY_APP_DATA_DIR/brain/$env:ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl`, whose `model` is `<model>-<effort>`; the mode is the launch's, reported only in the `init` row of a `--output-format stream-json` run |
| Periodic check-in       | `CronCreate`, recurring; desktop pauses idle sessions unless tracking it, lost on restart; re-armed every 2 days; see `checkIn` config | None verified; wake routine each turn                                               | None |
| Independent review      | Agent tool with caller-supplied subagent_type, or a fresh CLI process  | Caller-supplied collaboration model override when available, or a fresh CLI process | A fresh CLI process |
| Private artifacts       | Exclusive directory per agent/attempt; parent scratchpads may be shared; resolve-issue writers use its [allocator](resolve-issue/SKILL.md#0-preflight) | Same                                                                                | Same |
| Observe completion      | Await task status or CLI process exit, then read the review thread's paginated comments | Same                                                                                | Await CLI process exit, then read the review thread's paginated comments |
| Shell rewrites          | Bash collapses `\\`→`\`, rewrites leading `/`; PowerShell preserves both | Not measured                                                                        | `run_command` runs Windows PowerShell 5.1, which preserves `\\` and a leading `/` (measured with 1.5.25); the hooks still refuse a doubled backslash |
| Android emulator        | Maintainer's machine only ([drive-web-editor](drive-web-editor/SKILL.md#android-emulator)) | Same                                                                                | Same |

## Review execution

Before launching a local CLI reviewer, read [reviewer mappings](references/runner-review.md) (cloud containers: [Codex route](references/runner-review.md#codex-reviewer-in-a-linux-cloud-container)) and [handoff execution](review-pr/HANDOFF.md). Supply the writer route and effort, any caller-selected reviewer route, and use the shared reservation launcher. For the writer's model and effort, or a reviewer left to the defaults, read [default reviewer routes](references/runner-reviewer-defaults.md). Native or remote tasks do not satisfy its enforced capacity contract.

## Delegation

Read [writing routes](references/runner-writing.md) before launching a separate writer, and [filing routes](references/runner-filing.md) before the outstanding-work sweep files a ticket.

## Migration and recovery

If installation refuses populated directories, foreign links or broken links, read [installation recovery](references/runner-recovery.md) before retrying. Preserve local skills, driver state and browser profiles.

## Maintenance

When debugging discovery, shell selection or hooks, read [runner maintenance](references/runner-maintenance.md). Hook trust is separate from skill installation; never claim enforcement merely because links exist.
