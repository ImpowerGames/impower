---
name: clean-worktrees
description: Classify and remove merged idle worktrees through the guarded cleanup script. Use for requested cleanup, low-disk recovery, orchestrate-issues post-merge cleanup or the resolve-issue preflight; dry run first, never otherwise automatic after resolution.
---

# Clean up merged worktrees

Run from the main checkout, dry run first:

```sh
node .agents/skills/clean-worktrees/clean-worktrees.mjs
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout>
```

The dry run fetches origin with prune and prints remove/keep reasons and sizes. Inspect every proposed removal, including ignored paths such as browser profiles and node_modules; move valuable ignored data out before applying. Both judge every worktree under `<main checkout>.worktrees`, and in any other folder each one whose path ends with its ticket branch (`<any folder>/fix/302-filterimage-layers`); there is no folder to configure. Apply requires the explicit absolute main root and removes eligible worktrees and local branches, the merged local branches no worktree holds, and stray files under the worktrees root. It records outcomes in the main checkout's `.git/clean-worktrees.log`.

Routine resolve-issue preflight uses the dry run only. For blocked disk headroom, follow [bounded recovery](references/classification.md#bounded-low-disk-recovery) with explicit authorization.

## Dead records and one named directory

`--apply` first runs `git worktree prune`, so a record whose directory is gone never blocks a branch deletion or shows as a row that only says to run it. It waits, and says why, while [pruning](references/classification.md#pruning) could drop a record that a directory still uses, such as a `<path>.removing` or a worktree moved by hand. A dry run prunes nothing.

To give one directory back whatever its branch has merged (an abandoned ticket, an open pull request), to remove a worktree in another folder that has no ticket branch or path (a detached benchmark checkout), or to clear a leftover that is not a registered worktree:

```sh
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout> --remove <absolute-directory>
```

It takes any worktree of this repository that git lists, in any folder. It refuses the main checkout and anything inside it, the review-job and filer-job folders, a directory outside the worktrees root that git does not list and the log does not record as what an unfinished removal of a worktree left, a link, one holding another worktree (name the inner one first), the repository of a worktree elsewhere or a submodule, a directory inside a worktree that is neither a worktree itself nor what an unfinished removal of one left (name the worktree), one that is not the worktree git lists there (its `.git` is gone or names another repository or worktree, or git lists a second worktree in it), the default branch, a locked worktree, uncommitted changes, a tree `git status` cannot answer for (a worktree git can no longer read, or an unlisted directory with a `.git` anywhere in it), a process or driver using it (only the shell whose own command line runs this script does not count), a directory the rename probe finds held, a link inside it that leads outside (named), a directory it cannot read, and a `.removing` probe. Otherwise it unlinks every link inside without following it and removes the tree (through `git worktree remove` while git knows it, directly after).

When the directory was a registered worktree, the same call then fetches `origin/main` and judges what that worktree leaves behind, each by the rule the full run applies to it: its local branch, the driver directory of its checkout, and the `pr-<N>` review job directory of every pull request whose head is that branch. Each prints and logs a row; one that stays (an unmerged branch, a live server, an open pull request, a running reviewer) gives its reason there, and the last line names everything that stays. No other worktree's branch or directory is judged. A detached worktree has only its driver directory, and a directory that was not a registered worktree has none of these judged.

There is no dry run and it does not list the ignored paths it takes (`node_modules/`, `.env.local`): check `git status --ignored` in the tree first. It records the removal in the log like `--apply`, and prints a `failed` row with what remains when the tree cannot be finished.

## Eligibility and preservation

Only clean, idle worktrees whose branch and remote commits are on origin/main qualify, or whose tip is the head of a pull request GitHub reports merged (a squash or rebase merge leaves the branch's own commits off origin/main), or that are fresh (no commit made on the branch), clean, without a remote and with a HEAD that last moved over 24 hours ago. A detached worktree qualifies when its commit is an ancestor of origin/main and it passes the same clean, idle and link checks, nothing is in progress in it (rebase, bisect, merge), its HEAD reflog and per-worktree refs reach no commit that only they hold, and HEAD last moved over 24 hours ago. A worktree that holds another registered worktree stays until that one is gone, and all stay while the worktree list or a listed path cannot be read. Preserve uncommitted/untracked work, unmerged/unpushed commits, fresh branches, uncertain process state, external symlink/junction targets and unreadable directories. Main/default branches stay, and so does a worktree outside the worktrees root whose path does not end with its ticket branch, unless `--remove` names it.

Before interpreting a keep/refusal, manually reconciling a link, or recovering interrupted/partial removal, read [classification and recovery](references/classification.md). Never bypass refusal with recursive deletion or remove a junction using a trailing separator. A failed removal is a recovery task; preserve its log and remaining branch/data.

## Other locations

After the worktrees, the same run lists, with sizes and reasons, and under `--apply` removes when nothing still uses them: the local branches no worktree holds whose commits are all on origin/main or whose tip a merged pull request carried, files left directly under the worktrees root, the web editor driver's checkout directories (once their worktree goes, the checkout their owner record names is gone, or they hold no owner record), the review job directories under `<main checkout>.review-jobs` (a closed PR's, whatever its reviewers' probe repositories hold, unless something outside the directory depends on one), the filer job directories under `<main checkout>.filer-jobs`, redgreen snapshots under the main checkout's `.tmp/`, test-suite runs under its `.git/test-suites/`, and the session scratch of both runner layouts (the CLI's checkout folder and the desktop app's project folders, as the [runner notes](../RUNNERS.md) give them): `writer-N-*` directories whose worktree is gone or whose ticket is closed, `launch-N-*` and `resume-N-*` directories whose ticket is closed, and the loose files of a session whose every writer directory goes. A directory holding a run record that a coordinator pointer under `.git/orchestrate-issues/` names stays, with the pointer on its row, until `integration.mjs retire` retires that run. The entry points agents run point `TEMP`, `TMP` and `TMPDIR` at the ignored `.tmp/` of their own checkout, so a worktree's scratch goes with the worktree. Before interpreting a row for one of these, read [other locations](references/locations.md).

## Apply and verify

Run apply only for authorized cleanup after inspecting the dry run. Review removed/kept/failed rows, exit status and the recorded leftovers. Do not claim success for a partial failure. Stop owned dev servers through their drivers and rerun classification; do not force a tree with changes.

Resolve-issue preflight inspects candidates before creating its worktree. Cleanup is never an automatic post-resolution or archive step; unmerged work and other sessions remain protected.

Review jobs containing registered worktrees, embedded repositories with work or uncertain ownership are protected, with inventory refreshed before removal; see [ownership protection](references/classification.md#review-job-ownership).

When modifying cleanup behavior, run its Node test against printed scratch repositories; retain Windows-only and unavailable-filesystem skips as limitations. Put preventable traps into the script/check rather than warning prose.
