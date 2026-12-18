# Review decisions

Review rounds, extensions and acceptance of unreviewed corrections are the coordinator's decision, with no fixed checkpoint after round 3. The coordinator judges the PR from its design, diff, review thread and CI, and publishes its decision on the review thread through `node .agents/skills/orchestrate-issues/review-checkpoint.mjs <command>`. Commands that change the run record take `--record`, `--coordinator` and `--expect-revision` like the run helper's.

## Inspecting PR state

`evidence --record <run.json> --ticket N --pr P` reads the PR's state, head, checks and review-thread decisions and prints them without reading local review journals or parsing round-state headings.

## Deciding

`decide --record --coordinator --expect-revision --ticket N --pr P --kind <kind> --reason "<why>" [--limit <N>] [--question "<text>"] [--maintainer-request R] --out <body.md>` records a decision and writes the comment to post on the review thread. Every decision is refused when the coordinator's own session wrote for the ticket, when the PR is not open, or when an earlier decision is still unpublished.

| Kind | When | What it records |
| --- | --- | --- |
| `finish` | Ordinary review-pr readiness decides the PR. | Head and reason. |
| `repair` | Findings call for a broader or simpler repair before continuing. | Head and reason. Holds the merge until a later decision replaces it. |
| `extend` | Another review round is needed past the default cap. | Head, reason, `--limit <N>` (1..10) and the run's invocation as authority. The writer launches its next round with `reviewRoundLimit` and `extendedReviewAuthorization` matching the published decision. |
| `accept-unreviewed` | Remaining unreviewed corrections on the current head are accepted without another independent round. | Head, reason and the run's invocation as authority. Applies to that head only; any later push invalidates it. |
| `maintainer` | A material concern, agreed-behavior change or architectural commitment needs the maintainer. | Head, reason, `--question` and `--maintainer-request R`. Holds the merge until a later decision releases R with its recorded answer, fallback or withdrawal. |

## Accepted unreviewed corrections

Only the coordinator accepts unreviewed corrections. With a published acceptance that applies to the PR's current head (`acceptance-check --record <run.json> --pr P`), the coordinator approves that head itself with `node .agents/skills/review-pr/approval.mjs approve P --head <full sha>`, recorded first with `checkpoint.mjs intent --kind ready` as [checkpoints](checkpoints.md) describes, and merges it through the merge gate in [integration](integration.md).

## Publish, read back and restore

Post the body on the PR's [review thread](../../references/publishing.md#the-review-thread) with the command `decide` prints, read the comment back into a file through the paginated API, and record `published --ticket N --id <decision> --comment <id> --read-back <file>`. Until it is published, no other decision for the ticket is recorded; an unpublished decision can be cleared with `abandon --id --evidence`.

`restore --pr P` reads coordinator decisions from the review thread. With a run record, the record is the authority on order and verification. `trust-predecessor --record --coordinator --expect-revision --ticket N --session <predecessor> --source "<where the parent issue names it>"` trusts a predecessor coordinator's decisions on that ticket.
