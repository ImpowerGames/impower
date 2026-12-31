---
name: clean-worktrees
description: Classify and remove merged idle worktrees through the guarded cleanup script. Use for requested cleanup, low-disk recovery, orchestrate-issues post-merge cleanup or the resolve-issue preflight; dry run first.
---

# Clean up merged worktrees

Run from the main checkout, dry run first:

```sh
node .agents/skills/clean-worktrees/clean-worktrees.mjs
node .agents/skills/clean-worktrees/clean-worktrees.mjs --worktrees
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout>
```

The dry run fetches origin with prune and prints reasons and sizes. When the fetch fails it says so and judges existing refs; `--apply` then refuses, except with `--remove` ([why](references/classification.md#gotchas)). Inspect every proposed removal, including ignored paths such as browser profiles and node_modules; move valuable ignored data out before applying. Both judge every worktree under `<main checkout>.worktrees`, and in any other folder each one whose path ends with its ticket branch (`<any folder>/fix/302-filterimage-layers`). Apply requires the explicit absolute main root and removes eligible worktrees and local branches, the merged local branches no worktree holds, [merged branches on origin](references/locations.md#branches-on-origin), and stray files under the worktrees root. It records outcomes in the main checkout's `.git/clean-worktrees.log`.

One `--apply` runs at a time; a second waits for it, then judges afresh ([concurrent runs](references/classification.md#concurrent-runs)).

`--worktrees` is the preflight's dry run: worktree rows only, without sizes, [stopped after 90 seconds](references/classification.md#the-worktrees-only-dry-run).

`--leftovers` judges only [finished sessions' scratch](references/classification.md#what-finished-sessions-left), never a worktree or branch; sessions run it themselves.

In its preflight a stand-alone resolve-issue session removes each worktree its dry run marks `remove`, one at a time with `--remove`, or none when that dry run could not fetch, and [no preflight runs `--apply` without `--remove` or `--leftovers`](../resolve-issue/references/worktree.md#remove-finished-worktrees). For blocked disk headroom, follow [bounded recovery](references/classification.md#bounded-low-disk-recovery) with explicit authorization.

## Dead records and one named directory

`--apply` first runs `git worktree prune`, so a record whose directory is gone never blocks a branch deletion. It waits, and says why, while [pruning](references/classification.md#pruning) could drop a record that a directory still uses, such as a `<path>.removing` or a worktree moved by hand. A dry run prunes nothing.

To give one directory back whatever its branch has merged (an abandoned ticket, an open pull request), to remove one elsewhere without a ticket branch or path (a detached benchmark checkout), or to clear a leftover that is not a registered worktree:

```sh
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout> --remove <absolute-directory>
```

It takes any worktree of this repository that git lists, in any folder, a job folder's [unrecognised directory](references/locations.md#review-job-directories), and a finished session's [scratch folder](references/locations.md#other-folders-in-a-sessions-scratch) the dry run lists. It refuses, among others, the main checkout, the default branch, a locked worktree, uncommitted changes, one holding another worktree (name the inner one first), one a process or driver is using, and, except in session scratch, one with a link inside that leads outside; [what it refuses](references/classification.md#what-a-removal-by-name-refuses) lists every case. Otherwise it unlinks every link inside without following it and removes the tree (through `git worktree remove` while git knows it, directly after). For a registered worktree it then judges [only its branch, driver directory, review job and ticket folder](references/classification.md#what-goes-with-a-worktree-removed-by-name) by full-run rules; its last line names what stays. There is no dry run and it does not list the ignored paths it takes (`node_modules/`, `.env.local`): check `git status --ignored` in the tree first. It records the removal in the log like `--apply`, and prints a `failed` row with what remains when the tree cannot be finished or git stops part-way; look, then rerun; `--apply` finishes [a killed one](references/classification.md#a-removal-that-was-killed).

## Eligibility and preservation

Only clean, idle worktrees whose branch and remote commits are on origin/main qualify, or whose tip is the head of a pull request GitHub reports merged (a squash or rebase merge leaves the branch's own commits off origin/main), or that are fresh (no commit made on the branch), clean, without a remote and with a HEAD that last moved over 24 hours ago. A detached worktree qualifies when its commit is an ancestor of origin/main and it passes the same clean, idle and link checks, nothing is in progress in it (rebase, bisect, merge), its HEAD reflog and per-worktree refs reach no commit that only they hold, and HEAD last moved over 24 hours ago. A worktree that holds another registered worktree stays until that one is gone, and all stay while the worktree list or a listed path cannot be read. Preserve uncommitted/untracked work, unmerged/unpushed commits, fresh branches, uncertain process state, external symlink/junction targets and unreadable directories. Main/default branches stay, and so does a worktree outside the worktrees root whose path does not end with its ticket branch, unless `--remove` names it.

Before interpreting a keep/refusal, manually reconciling a link, or recovering interrupted/partial removal, read [classification and recovery](references/classification.md). Never bypass refusal with recursive deletion or remove a junction using a trailing separator. A failed removal is a recovery task; preserve its log and remaining branch/data.

## Other locations

After the worktrees, the same run lists, with sizes and reasons, and under `--apply` removes when nothing still uses them:

- the local branches no worktree holds whose commits are all on origin/main or whose tip a merged pull request carried
- files left directly under the worktrees root, its type folders or the job folders
- the web editor driver's checkout directories (once their worktree goes, the checkout their owner record names is gone, or they hold no owner record)
- the review job directories under `<main checkout>.review-jobs` (a closed PR's, whatever its reviewers' probe repositories hold, unless something outside the directory depends on one)
- the filer job directories under `<main checkout>.filer-jobs`
- redgreen snapshots, test-suite runs, driver scratch and caches under the main checkout's `.tmp/` (whose other entries it lists and keeps)
- test-suite runs under its `.git/test-suites/`
- the [ticket folders](references/locations.md#ticket-folders) under `<main checkout>.writer-jobs`: `writer-N-*` directories whose worktree is gone or whose ticket is closed, `launch-N-*` and `resume-N-*` directories whose ticket is closed, then the rest of a closed ticket's folder
- the session scratch a ticket folder records or a [runner layout](../references/runner-writing.md) holds: the same directories, and a finished session's loose files; other folders are listed, and go only by name
- finished runs' [coordinator pointers](references/locations.md#coordinator-pointers), with their run records
- expired entries in the [machine-wide folders](references/locations.md#machine-wide-folders)
- killed review launchers' reviewer slots and `impower-codex-home-*` login copies

A directory whose run record a pointer names stays, with the pointer on its row. `--remove` touches no pointer.

Before interpreting a row for one of these, read [other locations](references/locations.md).

## Apply and verify

Run apply only for authorized cleanup after inspecting the dry run. Review removed/kept/failed rows, exit status and the recorded leftovers; a `removed` row is printed only once the directory is gone. Do not claim success for a partial failure. Stop owned dev servers through their drivers and rerun classification; do not force a tree with changes.

A stand-alone resolve-issue session leaves [a program that removes its own files and named scratch folders once its pull request merges](references/after-merge.md); the next one's preflight finishes what that left. Cleanup is never a step at the end or archiving of the session itself; unmerged work and other sessions remain protected.

Review jobs containing registered worktrees, embedded repositories with work or uncertain ownership are protected, with inventory refreshed before removal; see [ownership protection](references/classification.md#review-job-ownership).

When modifying cleanup behavior, run its Node tests; report skips as limitations.
