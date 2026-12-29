# Publish issues, pull requests and commit messages

Every issue follows a template under `.agents/templates/issues/` and every pull request the template under `.github/`. Use `file-bug` to reproduce and file a defect, `file-feature` to settle design decisions and file a Feature, and [file-task](../file-task/SKILL.md) to file bounded maintenance or follow-up work without a mandatory interview. `resolve-issue` implements a specified ticket using regression, live verification and review at the applicable steps. GitHub only fills a template in for someone using the web form, so when you file from the command line (`gh api`, `gh pr create`) read the template file yourself and produce a body with the same headings in the same order:

| Filing a…                                       | Template                                      |
| ----------------------------------------------- | --------------------------------------------- |
| Bug (wrong behavior, crash, hang, regression)   | `.agents/templates/issues/bug_report.md`      |
| Feature (new functionality or changed behavior) | `.agents/templates/issues/feature_request.md` |
| Task (refactor, tooling, perf, docs, follow-up) | `.agents/templates/issues/task.md`            |
| Maintainer decision (filed by ask-maintainer)   | `.agents/templates/issues/maintainer_decision.md` |
| Maintainer task (filed by ask-maintainer)       | `.agents/templates/issues/maintainer_task.md` |
| Pull request                                    | `.github/PULL_REQUEST_TEMPLATE.md`            |
| PR report (once the cutover switch is on)       | `.agents/templates/pr-report.md`              |

A maintainer request is never filed by hand: [ask-maintainer](../ask-maintainer/SKILL.md)'s tool builds its body from the template and refuses an incomplete one. Until the cutover below, the public issue form under `.github/ISSUE_TEMPLATE/` serves identical copies of the Bug, Feature and Task templates; edit a template under `.agents/templates/issues/` and mirror it there, which `.agents/test/templates/templates.test.mjs` checks. At the cutover the public form changes to the human-facing bug report and feature request under `.agents/templates/public/`, and the pull request template to the shrunk one staged there as `PULL_REQUEST_TEMPLATE.md`.

## The tickets repository

Tickets (issues, their comments, fields, dependencies and the feedback inbox) live in the tickets repository; code, CI and pull requests always live in the code repository. `.agents/repos.json` names both and holds a cutover switch. While the switch is off, the tickets repository is the code repository; once the cutover commit turns it on, tickets live in the internal repository that file names. `node .agents/repos.mjs tickets` prints the tickets repository for the switch as committed, `node .agents/repos.mjs inbox` the feedback inbox number, `node .agents/repos.mjs flakes` the standing Test Flakes umbrella number (#3741), and `node .agents/repos.mjs flake-label` the dedicated flake label (`test: flake`). Scripts read the same values.

Commands in the skills write `<tickets>` for that slug and `<inbox>` for the inbox number: substitute the printed value literally, not through a shell substitution, which the typed-issue guard cannot read. Give every `gh issue` command `-R <tickets>`, and read tickets through `gh issue -R <tickets>` or the REST API (`gh api repos/<tickets>/issues/N`), never `gh api graphql`, which the guard refuses for ticket reads once the switch is on. A `#N` written inside a ticket names a ticket; written in a pull request body after the cutover it names a pull request.

### The review thread

A pull request's review conversation lives on its review thread: the round state, every reviewer report (including one posted on a reviewer's behalf), the adjudications, the notes that explain each return to draft (`gh pr ready --undo`) and dismissed approval, the outstanding-work statement and the PR report below. While the switch is off, the review thread is the pull request itself, number `P` in the code repository. Once it is on, it is the internal ticket the pull request resolves, or the umbrella of several, and nothing is posted on the public pull request: `gh pr ready` and `gh pr ready --undo` still run there, with no comment. `reviewThread` in `.agents/repos.mjs` resolves it for the scripts.

Commands write `<T>` for the thread's number: `P` while the switch is off, the internal ticket's number once it is on. Its repository is always `<tickets>`:

```sh
gh issue comment <T> -R <tickets> --body-file comment.md                                                        # post; prints the comment's URL, ending in its id
gh api repos/<tickets>/issues/<T>/comments --paginate --jq '.[] | [.id, ((.body // ([]|implode)) | split([10]|implode)[0] | rtrimstr([13]|implode))] | @tsv'    # list ids and first lines
gh api repos/<tickets>/issues/comments/<id> --jq .body                                                         # read one back by id
```

The handoff launcher's plan, the supervised route's plan and the reviewer prompt's context carry `ticket`, the internal ticket number, beside `pr` once the switch is on, and refuse it while the switch is off; each refuses the other position's shape before anything launches.

### The pull request body and the PR report

While the switch is off, the body follows `.github/PULL_REQUEST_TEMPLATE.md`: a summary with the closing reference, then every section, and the title ends with the issue number, `(#N)`. Once it is on, the body follows the shrunk template, one summary paragraph and the closing lines, `Closes <tickets>#N` and, when the change also resolves an issue filed in the code repository, `Closes #<public>`; the title ends with the internal ticket, `(I-N)`, which the code repository's autolink resolves. The sections the body loses go in the PR report, a comment on the review thread that follows `.agents/templates/pr-report.md` and names the pull request and its head. Post it when the pull request opens and again whenever its head changes, and read each back by id. Wherever a skill says the PR body's Changes, Testing and verification or Notes for reviewers, read the latest PR report once the switch is on.

Once the switch is on, a pull request that closes several tickets gets an umbrella: a Task in the internal repository (filed with file-task and typed at creation) whose sub-issues are those tickets, each added with `gh api -X POST repos/<tickets>/issues/<umbrella>/sub_issues -F sub_issue_id=<id>`, where `<id>` is `gh api repos/<tickets>/issues/<N> --jq .id`. The body's closing lines name the umbrella and each sub-issue, the title carries the umbrella's `(I-N)`, the review thread is the umbrella (`<T>` and the plans' `ticket` are its number), and nothing about the pull request is posted on the sub-issues. While the switch is off, a pull request closing several issues repeats the keyword for each (`Closes #12, closes #34`), its conversation stays on the pull request, and no umbrella is filed.

Each template's leading comment gives the title convention and the label list; its `type:` front matter names the issue type to set (`Bug`, `Feature`, or `Task`). GitHub applies that type through the web form, through `gh issue create --type`, and through the REST create call's `type` field. From the command line, create the issue with one call that carries the type, so the issue never exists untyped; the REST call also sets the labels and returns the type for checking:

```sh
gh api -X POST repos/<tickets>/issues -f title="<title>" -F body=@ticket.md -f type=Bug -f "labels[]=system: sparkdown"   # type is Bug, Feature, or Task; repeat labels[] per label
```

The shared typed-issue guard in `.agents/hooks/typed-issue-hook.mjs` refuses untyped issue creation through direct CLI and REST calls and refuses GraphQL createIssue mutations. Harness hook definitions invoke the same policy; see `../RUNNERS.md` for activation and coverage. The guard reads command text statically: an endpoint or method built from a shell variable, an alias or a wrapper script is outside its coverage. The typed-creation rule applies even when hooks are unavailable or not trusted.

Keep every heading, write "None", "Unknown", or "Not applicable" with a short reason under one you cannot fill, tick only the issue template's checkbox items you actually did, fill in the pull request template's Type of change and Checklist lines as plain text rather than checkboxes, and strip the HTML comments before filing. A maintainer request keeps its last line, the hidden `<!-- maintainer-request {...} -->` data line its tool writes and reads back; stripping the template's comments never removes it. After filing, read the artifact back (`gh issue view N -R <tickets> --json body`, `gh pr view N --json body`).

A pull request that resolves an issue must carry a closing reference in its body (the template's line under Summary): `Closes #N` while the cutover switch is off, and `Closes <tickets>#N` once it is on, since a bare `#N` in the code repository then names a pull request. GitHub closes the issue on merge only when a closing keyword and the reference appear together in the body; the issue number in the title is a mention and closes nothing. To add a closing line after the pull request has opened, write the whole new body to a file with an editor capability, run `gh pr edit <P> -R <code repo> --body-file <file>`, and read the body back with `gh pr view <P> -R <code repo> --json body`; the public-repository guard permits `--title`, `--body` and `--body-file` edits. The PR's writer makes the edit while it holds the PR, and an orchestrate-issues coordinator makes it once the writer is released. The "Check Linked Issue" workflow reads the switch and fails any pull request whose body has neither a closing reference (once the switch is on, at least one to the tickets repository; a bare `#N` passes only beside one) nor the sentence "No linked issue."; the check is `.github/scripts/check-linked-issue.mjs`, runnable locally with `PR_BODY="$(cat pr-body.md)" node .github/scripts/check-linked-issue.mjs`.

## Place a filed ticket

A Bug or Task, other than a maintainer request (below), is fully filed only when it has an open parent whose Scope covers it, carries that parent's milestone, is on a project, and all three are read back from the tracker. Every filing route finishes this step before it reports the ticket filed; a reused open issue that already has a parent keeps it. Pick an open parent from the tracker: the Feature or umbrella that owns the area, or the standing umbrellas for flaky tests (#3741, `node .agents/repos.mjs flakes`, with label `test: flake`), tooling defects (#1243), tooling maintenance (#1259), missing checks (#1260) and skill-process feedback (`<inbox>`). An orchestrate-issues coordinator that files or triages during its run places the ticket through its [triage](../orchestrate-issues/references/writer-reports.md#tickets-filed-during-the-run), and a slice it files through its [slicing steps](../orchestrate-issues/references/slicing.md#filing-and-re-parenting); both end in the same read-backs. A filing route whose prompt names a coordinated parent issue leaves the ticket's parent and milestone to that coordinator and puts the ticket on a project itself, as the project rules below describe.

```sh
gh api repos/<tickets>/issues/<parent> --jq .state                                       # confirm the parent is open
gh api repos/<tickets>/issues/<N> --jq .id                                                # the database id, not the #number
gh api -X POST repos/<tickets>/issues/<parent>/sub_issues -F sub_issue_id=<id>          # attach
gh api repos/<tickets>/issues/<parent> --jq .milestone.number                            # the parent's milestone
gh api -X PATCH repos/<tickets>/issues/<N> -F milestone=<number>                         # copy it
gh api repos/<tickets>/issues/<N>/parent --jq .number                                    # read back the parent
gh api repos/<tickets>/issues/<N> --jq .milestone.number                                 # read back the milestone
```

The parent read-back answers `No parent issue found (HTTP 404)` when the attach did not land. Then append a line to the parent's Scope, `Added on <date> from <where it was found>: #<N> (<summary>)`, through an editor-authored body file, and read the parent's body back. A parent with no milestone gives none to copy; say so in the report. Never attach a ticket under a closed parent or reopen a closed umbrella to place one. When no open issue's Scope covers the ticket, report the ticket as filed without a parent and name the missing placement for the maintainer rather than claiming it fully filed.

A maintainer request (label `maintainer: decision` or `maintainer: task`, filed by [ask-maintainer](../ask-maintainer/SKILL.md)) is the stated exception: it takes no parent and no milestone, because a sub-issue would be planned as work to hand to a writer. Its project is [Maintainer Requests](https://github.com/orgs/ImpowerGames/projects/12) and no other; that project's own workflow adds it by label. Its tool sets its Priority to `Urgent` while it holds up tickets (clearing it when a decision's fallback goes ahead without the maintainer or when a request is withdrawn) and links it to each ticket it holds up with a `blocked_by` dependency instead, and that link is its placement.

A root Feature filed by `file-feature` has no parent: it needs a milestone, set with the same PATCH call and read back, and a project, read back like every other ticket's.

A sub-issue goes on each project its parent is on, and that project's own workflow normally adds it within seconds of the attach. A ticket with no parent (a root Feature, an umbrella Task, or a ticket no open Scope covers) goes on a project its milestone's tickets are on, other than Maintainer Requests and Performance Requests, which add their tickets by label. Of those projects it takes the one named for its area that holds most of the milestone's tickets, or the one that holds most of them when none is named for its area. When the milestone's tickets are on no such project, or it has no milestone, it goes on the project named for its area. A ticket labelled `perf: request` goes on [Performance Requests](https://github.com/orgs/ImpowerGames/projects/13) and no other project. Any agent may add any ticket to a project.

```sh
gh issue view <N> -R <tickets> --json projectItems --jq '[.projectItems[].title]'         # read back the ticket's projects
gh issue list -R <tickets> --milestone "<milestone>" --state all --limit 1000 --json projectItems --jq '[.[].projectItems[].title] | group_by(.) | map({project: .[0], tickets: length})'   # how many of a milestone's tickets each project holds
gh project list --owner ImpowerGames                                                      # find the project number
gh project item-add <project-number> --owner ImpowerGames --url https://github.com/<tickets-owner>/<tickets-repo>/issues/<N>
gh project item-add <project-number> --owner ImpowerGames --url https://github.com/<tickets-owner>/<tickets-repo>/issues/<N> --format json --jq .id   # the ticket's item id on that project
gh project item-delete <project-number> --owner ImpowerGames --id <item-id>               # take the ticket off that project
```

The project read-back answers `[]` for a ticket on no project: its parent is on none, or the workflow did not run. Read the parent's projects with the same call, place a parent that is on none first by the rules above, then add the ticket and read its projects back again. Adding a ticket to a project it is already on changes nothing.

A ticket that a filing route files for an orchestrate-issues run and leaves without a parent, for that run's coordinator to triage, goes on each project the coordinated parent is on when it is filed, so it is on a board while it waits. The route reads the coordinated parent's projects with the read-back call, adds the ticket to each and reads the ticket's projects back; a coordinated parent on no project is placed first by the rules above. An open issue with no parent that the route reuses keeps the projects it is on, and goes on the coordinated parent's the same way when it is on none.

When the coordinator's triage attaches that ticket under a parent, the ticket takes that parent's projects. The coordinator reads the projects of the ticket, of its parent and of the coordinated parent, adds the ticket to each of its parent's projects it is missing from, takes it off each of the coordinated parent's projects that its parent is not on, and reads the ticket's projects back. Taking a ticket off a project needs its item id there, which the add call answers with `--format json --jq .id`, for a ticket already on the project too.

The milestone listing reads closed tickets as well as open ones, up to 1000 of them, because `gh issue list` otherwise reads only the 30 newest open tickets: that leaves most of a large milestone uncounted and answers `[]` for a milestone whose tickets are all closed.

These calls need the `project` scope. On a login without it the read-back answers `[]` with no error, while `gh project list` fails and names the missing scope, so an empty read-back counts only on a login where `gh project list --owner ImpowerGames` succeeds. When `gh` answers that the scope is missing, run `gh auth refresh --hostname github.com --scopes project` once and complete the browser authorization (an interactive step: stop and ask the maintainer to do it, then continue), then repeat every read that answered `[]`; never report the project step as impossible or leave it to the maintainer.

## Multi-line bodies for `gh` and `git` (silent-corruption footgun)

Allocate a private attempt directory before authoring publication files. Resolve-issue writers use its [initial allocator](../resolve-issue/SKILL.md#0-preflight) and returned absolute `commitMessage` and `prBody` paths, including for the first commit and draft PR before a PR number exists. Other filing routes use their own exclusive per-agent allocation. A filing route puts a body file or log it makes outside its own allocation in the ticket folder its caller names, never in the session's scratch directory. A coordinating session's scratch directory may be shared by subagents; generic example names below belong inside the allocated directory. Each retry gets a fresh directory, including retries for the same issue. Logs, reproductions and image attachments use that same private directory.

`@-` means "read stdin" to **curl**, not to `gh` or `git`. Both accept it as a
**literal string** and exit 0, so the command looks like it worked:

```sh
gh pr create --body @- <<'EOF'    # WRONG — body is the 2 chars "@-"
git commit -m @- <<'EOF'          # WRONG — message is the 2 chars "@-"
```

Use the file flags instead (`-` means stdin):

```sh
gh pr create    --body-file body.md     # or --body-file -
gh api -X POST repos/<tickets>/issues -f title="x" -F body=@body.md -f type=Bug   # -F reads the file
gh issue edit N -R <tickets> --body-file body.md     # also how you repair a mangled one
git commit -F msg.txt                   # or -F -
```

Inline `--body "..."` / `-m "..."` is fine; it's only the `@-` form that breaks.

**Failure signature:** `gh` prints a real issue/PR URL and returns 0, and `git`
creates a real commit — the damage is only visible if you read the artifact
back. This has already shipped a merged PR with an empty description.

**So: after publishing anything, read it back.** `gh pr view N --json body`,
`gh issue view N -R <tickets> --json body`, `git log -1`. Prefer writing the body to a file
first — it survives a bad invocation and can be re-applied with `--body-file`.

## Attach images and videos

`gh issue create`, `gh issue edit`, `gh issue comment`, `gh pr create`, `gh pr edit` and `gh pr comment` upload files with `--attach`, which needs GitHub CLI 2.99.0 or later (`gh --version`); an older `gh` refuses the flag as unknown, and upgrading it is the fix. Embed each file in the body where it belongs, using the same relative path you pass to `--attach`, and run the command from the directory that holds the files. The upload rewrites each reference to the hosted file, so the image renders in place:

```sh
cd <scratch-dir-with-the-pngs>
gh issue edit N -R <tickets> --body-file body.md --attach ./before.png --attach ./after.png   # body.md contains ![Before the fix](./before.png)
```

Alt text written in the body is kept. A file passed to `--attach` that the body does not reference is appended at the end, with its file name as alt text unless you add `#<alt text>` after the path. The uploaded file is readable by anyone who has its URL, so crop out anything private before uploading. Read the body back: every reference should now start with `https://github.com/user-attachments/`. A relative path still in the body means that upload failed; the command then exits non-zero but still applies the uploads that worked.

A runner's shell tool may also collapse every doubled backslash in a command to
one before the shell sees it, inside quotes and quoted heredocs alike; the
[runner notes](../RUNNERS.md) say which tools do. A hook refuses such a command.
For anything with code in it, write the file with the editor capability rather
than piping a heredoc; a heredoc with no doubled backslash is fine.
