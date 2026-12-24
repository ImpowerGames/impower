---
name: ask-maintainer
description: File a maintainer decision or maintainer task as a GitHub issue through a tool that refuses an incomplete request, uploads its pictures into place and blocks the tickets it holds up, then reads, records and waits for the maintainer's answer in their own words. Use wherever a coordinator or stand-alone session would otherwise stop or hold work for the maintainer; a writer under a coordinator asks its coordinator instead.
---

# Ask the maintainer

A maintainer request is a Task issue in the tickets repository, labelled `maintainer: decision` or `maintainer: task`, assigned to the maintainer, with no parent or milestone. Its project is [Maintainer Requests](https://github.com/orgs/ImpowerGames/projects/12), whose own workflow adds it by label. It blocks each ticket it names (`blocked_by`) and carries `Urgent` Priority while work waits on it. GitHub is the one list the maintainer reads, on phone or desktop. `maintainer-request.mjs` in this folder files it; never file or edit one by hand.

## When to file

File a request at any point where you would otherwise stop, hold work, or ask the maintainer in chat: a choice between designs, a deviation from a ticket, a rule that does not cover the case, or work only the maintainer can do. A writer dispatched by a coordinator sends its question to the coordinator, which files the request. Interviews the maintainer is taking part in (file-feature and the feature reviews) ask in the conversation, not here.

- **A decision** asks one question with two to five options.
- **A task** is something only the maintainer can do: draw art, test on a real phone, merge a ready pull request when a run stops at ready, create an account. An existing ticket that is itself the maintainer's work is tagged with `tag`, never copied into a new issue.

## Fallback or wait

The maintainer prefers that work keeps moving: a decision names a fallback, the option you go ahead with if no answer comes, and a wait of 30 minutes to 24 hours (two hours when unstated). It waits instead, and never falls back, only for one of four reasons, named in `waits`:

- `deletes-work`: deleting or overwriting work that cannot be restored;
- `leaves-repository`: publishing, sending or spending outside the repository;
- `waives-check`: waiving a failed check, such as a review flag;
- `confirms-built`: confirming something already built.

A task has no fallback and no clock. The wait counts from filing, stops during a maintainer question, and restarts at `revise`. Then only the request's owner goes ahead, through `fallback`; read [fallback](references/fallback.md) first.

## Write the request

Write a JSON request file and put its pictures in one folder (by default the request file's folder). Start from `fixtures/decision.json` or `fixtures/task.json` beside the tool, which show every field.

- **Decision fields:** `question` (one sentence), `tickets`, `askedBy` (the run or session, in words), `owner` (`orchestrate-issues #<parent>` or `resolve-issue #<ticket>`), `parked` (what waits on the answer), `meanwhile` (what carries on), `shortVersion` (one paragraph), optional `background`, `showsOnScreen`, `options` (each with `name`, `pictures` or `example`, `pros`, `cons`, `undo`), `comparison` (a list or a table of at most four columns), `recommendation` (`option` and `reason`), and `fallback` (`option`, optional `waitMinutes`) or `waits`.
- **Task fields:** `action` (one sentence), `tickets` (optional for `tag`), `askedBy`, `owner`, `why` (why only the maintainer can do it), `steps`, optional `expect`, `details` and `parked`.
- **Pictures:** each picture is a block `{ "file", "alt", "width" }`, its file named with letters, digits, `.`, `_`, `-` and `/` only. `background`, `expect` and `details` take a string or a list of strings and picture blocks. Never type picture markup into text; the tool refuses it, since only a block can be uploaded and put in place.

Write for a reader who supervises the work but has not followed your session: plain English, no ticket number without saying what the ticket is, no labels you invented, and every option's Pros, Cons and cost to undo stated concretely. The short version must make sense on its own.

Pictures decide most requests. Capture each option at the same width and in the same theme, cropped to where the options differ, and at the maintainer's phone size for a phone question. Use fixture content only: an uploaded picture is readable by anyone who has its address. Use the editor or extension driver skill to capture them, and look at each picture before filing.

## File it

```sh
node .agents/skills/ask-maintainer/maintainer-request.mjs file <request.json> [<pictures-folder>] --dry-run
node .agents/skills/ask-maintainer/maintainer-request.mjs file <request.json> [<pictures-folder>]
node .agents/skills/ask-maintainer/maintainer-request.mjs tag <ticket> <task.json> [<pictures-folder>]
node .agents/skills/ask-maintainer/maintainer-request.mjs list [--owner=<owner>]
node .agents/skills/ask-maintainer/maintainer-request.mjs identity
```

The dry run validates the request, checks for an open request asking the same question about the same ticket, and prints the body without filing. Correct every refusal it lists and run it again.

`file` uploads the pictures, creates the issue in one typed call with its label, assignee and hosted addresses in place, sets `Urgent` Priority, reads back body and metadata (type, label, assignee, `Urgent` Priority, no parent or milestone), and blocks every named ticket on it. It prints number, address, Priority and fallback time. On failure after creation it rolls back (removes added dependencies, clears Priority and closes as not planned with the reason) so it can be refiled once fixed. On concurrent duplicate filings, the earliest stands and the later withdraws itself naming it.

`tag` adds `maintainer: task`, the assignee and one task comment to an existing ticket, sets `Urgent` Priority when `tickets` is non-empty (leaving Priority unchanged otherwise), and blocks each named ticket on it without creating an issue; on failure it deletes the comment, restores Priority and removes what it added. It refuses a ticket with an existing task comment (delete the old comment first if re-tagging intentionally). `list` prints open requests in three groups (decisions, tasks, went ahead without you) with links, ages and fallback times; `--owner` filters to one owner, `--json` prints JSON.

## Who the tool acts as

The tool acts as its own GitHub App where the App's key is on the machine; elsewhere it files through the maintainer's account and says so on each request. Read [identity](references/identity.md) before setting up the App or deciding whose a comment is.

## After filing

Give the request's number and address wherever you would have raised the question, and carry on with the work it does not hold up. Never comment on, edit, close or reopen a request yourself; a [hook](references/guards.md) refuses it, and the tool marks its comments as its own.

Closing is the answer: with a comment, the maintainer's words decide; with none, the recommendation is accepted; a comment without closing is a question, answered with `revise`. `record` the answer before acting on it, and never write that the maintainer decided anything it has not recorded. Read [answers](references/answers.md) before reading, recording, revising, withdrawing or waiting for a request, or relaying a chat answer.

```sh
node .agents/skills/ask-maintainer/maintainer-request.mjs read <request>
node .agents/skills/ask-maintainer/maintainer-request.mjs record <request>
node .agents/skills/ask-maintainer/maintainer-request.mjs wait <request> [<request> ...]
```

Run `wait` in the background in Claude Code, which wakes the session when it returns, and in the foreground in Codex, which a finished background command does not wake.
