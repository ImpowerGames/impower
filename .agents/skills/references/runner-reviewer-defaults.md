# Default reviewer routes

Every launcher plan supplies `writer` and `writerEffort` read from the runner, not from the model's own description of itself; the launcher and the supervised route refuse a plan without a valid `writerEffort`: one of the writer family's efforts in the table below, or, for a model the table does not list, `low`, `medium`, `high`, `xhigh` or `max`, and also `ultra` for a Codex writer. The orchestrator and the writer route preflight check writer efforts the same way. When the plan omits `reviewer`, the launcher resolves it from the repository's defaults table.

## Discover the writer's model and effort

- Claude Code desktop: the session metadata tool (`get_session` with `self`) returns `model` (for example `claude-opus-5-6`) and `effort` (for example `medium`). Every shell command also receives `CLAUDE_EFFORT` with the session's effort; no variable carries the model. Whether `CLAUDE_EFFORT` follows an effort change made during the session is unverified, because a session cannot change its own effort; prefer the metadata tool.
- Claude Code on the web (a cloud container): the session metadata tool `get_session` with `session_id` omitted returns `session_context.model` and `session_context.effort_level`, and every shell command receives `CLAUDE_EFFORT`.
- Claude Code CLI: the launch arguments `--model` and `--effort` or the settings they default from, plus `CLAUDE_EFFORT` in shell commands.
- Codex: each session writes a rollout file `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<timestamp>-<thread id>.jsonl`. Its `turn_context` rows carry `payload.model` (for example `gpt-6.2-astra`) and `payload.effort` (for example `max`); the latest row is current. `~/.codex/config.toml` holds only the defaults, as `model` and `model_reasoning_effort`, which a session's launch arguments can override. Codex exports no equivalent environment variable.
- Antigravity CLI: the latest `PLANNER_RESPONSE` row of `$env:ANTIGRAVITY_APP_DATA_DIR/brain/$env:ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl` carries `model` as `<model>-<effort>` (for example `gemini-4-neon-high`). The permission mode is the launch's, reported only in the `init` row of a `--output-format stream-json` run.

## The tier table

`.claude/reviewer-defaults.json` groups models into families. A family belongs to one vendor, lists its ids newest first and names the efforts it runs at as a writer and as a reviewer:

| Tier | Claude | Gemini | Codex | Same-vendor neighbour |
| --- | --- | --- | --- | --- |
| top | `fable`: `claude-fable-5-2` | `carbon`: `gemini-4-carbon` | `astra`: `gpt-6.2-astra` | middle |
| middle | `opus`: `claude-opus-5-6`, `claude-opus-5-5`, `claude-opus-4-8` | `neon`: `gemini-4-neon` | `sol`: `gpt-6.2-sol`, `gpt-5.6-sol` | light |
| light | `sonnet`: `claude-sonnet-5-5` | `hydrogen`: `gemini-4-hydrogen`, `gemini-helium` | `terra`: `gpt-6.1-terra` | middle |

Claude families run at `low` through `max`; Carbon at `low` through `high`; Neon and Hydrogen at `low` through `xhigh`; Codex families write at `low` through `ultra` and review at `low` through `max`. The table also holds each writer vendor's reviewer vendor order (Claude: Gemini then Codex; Gemini: Claude then Codex; Codex: Claude then Gemini). The writer model used when the user names none is in `.claude/writer-defaults.json`, as [runner writing](runner-writing.md) describes.

A family name is accepted wherever a plan names a model: `writer`, `reviewer` and a step's `model` are replaced with the family's newest id before validation, so the stored value is always an id. A context-window suffix such as `[1m]` is kept on the id and ignored for resolution.

## Resolve the reviewer

`.agents/scripts/agent-handoff.mjs` resolves a missing `reviewer` by these rules:

1. The writer is found by id or family name; an older id resolves through its family. A writer in no family is refused with the list of known families.
2. `writerEffort` must be an effort the writer's family runs at as a writer.
3. The reviewer vendor is the first vendor in the writer vendor's order that has neither usage-limit evidence nor a missing route here. A Gemini reviewer has no route on Linux or with coordinator-posted reports ([ImpowerGames/impower-internal#3217](https://github.com/ImpowerGames/impower-internal/issues/3217)) and none on the supervised route ([ImpowerGames/impower-internal#3218](https://github.com/ImpowerGames/impower-internal/issues/3218)). A Claude reviewer has no route with coordinator-posted reports, which run a native Codex reviewer only.
4. The reviewer family is that vendor's family in the writer's tier.
5. When both other vendors are skipped for usage-limit evidence, the reviewer is the writer's own vendor's family in the tier's same-vendor neighbour. When they are skipped and either has no route here, the resolver refuses and names each reason: a missing route is no evidence of a limit, so the same-vendor reviewer then needs the user's request (below), a setting where that vendor has a route, or the limit's reset.
6. The reviewer runs at the writer's effort, or, when its family lacks that effort, at the highest effort the family supports below it, in the order `low`, `medium`, `high`, `xhigh`, `max`, `ultra`.
7. The reviewer route is the reviewer family's newest id.

A ticket's Effort sets only the writer's effort, and every reviewer in a round runs the same resolved route.

The `launching` journal row records the route as `model`, the effort as `reviewerEffort`, and the selection as `reviewerResolved`: `writerFamily`, `writerEffort`, `reviewerFamily`, `reviewerEffort` and `tier`, plus `effortCeiling` (the reviewer family's highest effort) when the two efforts differ, `skipped` naming each skipped vendor with reason `usage-limit` and its evidence or `no-route` and why, and `sameVendor: true` when the neighbour was taken.

Before launch, `node .agents/scripts/reviewer-defaults.mjs <absolute-plan.json>` prints the same selection as JSON; use its `reviewer` value in the reviewer prompt context.

## Usage-limit evidence

The first vendor in the order is always launched first. When its probe or run ends blocked by a usage limit, author a new plan that adds the blocked plan's journal to `usageLimitJournal`, an absolute path or a list of them; the resolver then takes the next vendor. Each journal must lie under the job root, record a reviewer launch of a vendor other than the writer's and end in a `blocked` row written within the last six hours whose `usageLimit` field records a usage limit the provider reported, with no `completed` row for that launch, as [handoff execution](../review-pr/HANDOFF.md#machine-wide-reviewer-reservations) describes. The list holds one journal per vendor. Evidence on the writer's own vendor, or on a vendor the order does not reach because an earlier vendor is neither blocked nor without a route, is refused. Any other blocked reason (a rejected credential, a CLI too old for the model, no answer in time) is repaired, waited out or reported, never reviewed around.

## A named reviewer

An explicit `reviewer` bypasses the table and is used unchanged; combining it with `reviewerEffort` is refused, since the explicit step's own arguments select the effort (a Codex step carries `--model <route>`, `-c model_reasoning_effort="<effort>"` and matching step `model` and `effort` fields, and a Gemini step `--model <route> --effort <effort>`, as [runner review](runner-review.md) describes), and `reviewer: null` is refused rather than read as a request for the default. A named reviewer of either other vendor overrides the order without evidence; the caller may choose a stronger reviewer than the default when the change is riskier than its ticket label.

A named reviewer of the writer's own vendor needs usage-limit evidence in `usageLimitJournal` for both other vendors, whether or not either has a route here; the `launching` row records it as `sameVendor.usageLimits`. The user's explicit request for a same-vendor reviewer, carried verbatim in `sameVendorAuthorization`, takes the evidence's place and is recorded as `sameVendor.sameVendorAuthorization`. Both fields together, either field on a cross-vendor plan, and `sameVendorAuthorization` on a plan that leaves the reviewer to the defaults are refused.

## Launch shapes

When the reviewer is resolved from the defaults, leave the review step's model and effort unset. The launcher appends `--agent <definition> --effort <effort>` for a Claude reviewer, inserts `--model <route> -c model_reasoning_effort="<effort>"` after `exec` for a Codex reviewer on either the native route or the awaited `codex exec` route, and puts `--model <route> --effort <effort>` before the arguments of a Gemini step (`nativeResult: "agy-stream-json"`). A plan whose resolved step already selects a model or effort (separated, `--flag=value` or attached short forms, or a `model` or `model_reasoning_effort` config override in any `-c` or `--config` spelling, ignoring case and surrounding whitespace), or whose step has another vendor's shape (a Codex step starts with `exec` or declares `nativeResult: "codex-jsonl"`; a Gemini step declares `nativeResult: "agy-stream-json"`), is refused before launch. The launcher does not identify the executable itself; the plan author supplies the matching Claude, Codex or Antigravity program.

## Validation

`node .agents/scripts/generate-reviewer-agents.mjs --check` validates the table: the effort order lists each effort once; each vendor has an id prefix and a reviewer vendor order listing each other vendor once, and no other field; each family name is one lowercase word, and each family has at least one id, carrying its vendor's prefix, and known writer and reviewer efforts; no id belongs to two families; each tier names one family per vendor, of that vendor, and a neighbour that is another tier; each family is in exactly one tier; and each Claude family's newest id has a reviewer definition in `.claude/reviewer-models.json`. The distinct-route check still applies to the resolved reviewer.
