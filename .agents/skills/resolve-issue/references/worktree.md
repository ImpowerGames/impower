# Prepare an isolated issue worktree

All commands run from the worktree root unless stated otherwise.

## 0. Preflight

Run this first, every time. Each check here fails late and expensively if you skip it: a near-full `C:` silently corrupts a fresh worktree's `node_modules`, and a logged-out `gh` only bites after all the work is done.

```bash
node .agents/skills/drive-web-editor/driver.mjs preflight
```

Expected, all five PASS (the Playwright line names the executable it launched and why; any build it names is a pass, and so is `not installed` on the last one before the install below):

```
PASS  disk headroom  — 61.5 GB free (need ~6 GB for a fresh worktree install)
PASS  playwright chromium  — launches C:\...\ms-playwright\chromium_headless_shell-1228\chrome-headless-shell-win64\chrome-headless-shell.exe (pinned by the installed playwright)
PASS  gh auth  — needed to read the issue and open the PR
PASS  git repo  — C:\...\impower.worktrees\impower\issue-214-fix-455354
PASS  node_modules  — esbuild and vitest both run
```

Resolve-issue preflight inspects candidates through the clean-worktrees skill (`node .agents/skills/clean-worktrees/clean-worktrees.mjs --worktrees`, from the main checkout), before this task's worktree exists. That dry run lists worktrees only, without sizes, and ends after about 90 seconds: a row it did not reach reads `skipped`, which is neither `remove` nor a reason to wait. Once the disk check has passed it is advisory, so a run that fails or leaves rows out holds nothing up; name it in the handoff and go on. No preflight requires or authorizes the broad apply, which is `--apply` without `--remove` or `--leftovers`. Failed disk headroom blocks a new-worktree start; seek explicit authorization for the skill's bounded recovery procedure, then rerun the disk gate. Preserve active agents and their review/testing gates; do not perform automatic cache or machine-wide cleanup beyond the `--leftovers` run below.

### Remove finished worktrees

A resolve-issue session ends before its pull request merges. The program it left [removes its files after the merge](../../clean-worktrees/references/after-merge.md); this section catches what that program could not finish and what older sessions left. A coordinated writer, whose brief names a coordinator, skips this section: its coordinator cleans up each ticket after the merge.

When the dry run says its fetch of origin failed, remove nothing and report that: its rows come from old refs, which can miss commits pushed since, and `--remove` does not check for them.

First [pick up the programs' records](../../clean-worktrees/references/after-merge.md#pick-up-what-a-program-left), which the dry run lists:

```bash
node .agents/skills/clean-worktrees/after-merge.mjs resume
```

Next remove [what finished sessions left](../../clean-worktrees/references/classification.md#what-finished-sessions-left) in the agents' scratch folders:

```bash
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout> --leftovers
```

It is advisory: when it refuses or fails, name that in the handoff and go on.

Then a stand-alone session, for each worktree row the dry run marks `remove`, one at a time from the main checkout:

1. Read the ignored paths its row names and move out any file worth keeping, such as a local settings file; leave the worktree and report it when you cannot tell.
2. Remove it by name, which also takes its branch, driver directory and review job directory, each only when nothing still needs it:

   ```bash
   node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root <absolute-main-checkout> --remove <absolute-worktree>
   ```

3. Read its rows before the next one. A directory that no longer exists was removed by another session: go on.

Name worktree rows only. `--remove` does not ask whether a branch has merged, so never name a `keep` row, a directory that is not a worktree (unless its row says `remove`: a killed run left it), or anything the run lists under other locations. A refusal or failure stays a recovery blocker for that worktree: leave it and never force it. Report in the handoff what was removed and what a guard kept, with its reason.

---

## 2. Create the worktree

Never work on `main`, and never reuse another issue's worktree.

The branch is `<type>/<issue>-<slug>`, and the worktree path is that same string under `../impower.worktrees/` (a sibling of the repo checkout): `fix/302-filterimage-layers` lives at `../impower.worktrees/fix/302-filterimage-layers`. `<type>` is the commit-prefix vocabulary (`fix`, `feat`, `perf`, `docs`, `test`, `refactor`, `ci`); a Bug takes `fix`, a Feature `feat`, and a Task the type of the work it produces (`refactor`, `docs`, `test`, `perf`, `ci`). `<issue>` is the bare number, first, so branches sort by ticket. `<slug>` is 2–4 dash-separated words naming the defect or capability, not the area (`filterimage-layers`, not `sparkdown-compiler`).

```bash
git fetch origin main
git worktree add -b fix/302-filterimage-layers ../impower.worktrees/fix/302-filterimage-layers origin/main
```

If the checkout you are launched from is itself a worktree, resolve the sibling directory from the main checkout (`git worktree list | head -1`) rather than from `../`. Where worktrees live is a local preference: follow whatever `git worktree list` already shows rather than creating a second layout. In any folder the path ends with the branch, which is how clean-worktrees tells a ticket worktree from a checkout kept on purpose. `git worktree add` creates the `<type>/` directory, and removing the worktree leaves it behind empty; `rmdir` it.

A fresh worktree has no `node_modules`. Install dependencies when the work will run anything from `node_modules` (a build, a test, the driver's browser commands); a hooks-only, skills-only or docs-only change skips the install, runs `node .agents/skills/drive-web-editor/driver.mjs preflight --tooling-only` (which keeps the disk, `gh` and Git checks and skips the browser and install probes), and runs `node .agents/scripts/link-agent-skills.mjs` so the standalone checks find the skill discovery links the install would have created. The monorepo is npm workspaces, so install once at the new worktree's root, always with the variable set:

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
```

On Windows, Git Bash accepts a literal MSYS `/c/...` or drive-qualified `C:/...` worktree path, including a log redirect:

```bash
cd "C:/absolute/worktree" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci > "C:/absolute/artifacts/npm-install.log" 2>&1
```

PowerShell accepts the direct shell form:

```powershell
Set-Location 'C:/absolute/worktree'; $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1'; npm ci *> 'C:/absolute/artifacts/npm-install.log'
```

Replace the paths with literal absolute paths whose parent directories exist. Git Bash accepts `> /dev/null 2>&1`, and PowerShell accepts `*> $null`. Run directly in the named shell; `cmd /c` remains refused. Owned filing trees use their guarded lifecycle. `npm ci` installs from the committed lockfile without rewriting it.

If the runner supplies no shell identity to the hook, use drive-qualified paths in Git Bash. In PowerShell, run without a redirect or use `> 'C:/absolute/artifacts/npm-install.log'` for stdout. The `*>` form above logs all streams when the runner identifies PowerShell.

Run the first install and any reinstall after a lockfile change from the worktree root. On Windows, the hook refuses dependency setup with `--prefix` or `-C` targeting a registered checkout root. A prefixed install from another checkout can add that checkout as a local dependency and link it into the worktree. If [guarded cleanup](../../clean-worktrees/SKILL.md) refuses an external junction, stop and keep the worktree, link path and target for recovery.

For read-only help, run `npm ci --help` from the worktree root. The hook can also recognize prefixed help when it can verify the installed npm and its effective usage option. This check uses the Node installation's npm before any worktree dependencies are installed.

Installing without `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` fails outright here: a workspace pulls in `@playwright/browser-chromium`, whose install script fetches a Chromium build from `cdn.playwright.dev`, a host outside this network's allowlist, and npm aborts the whole install on that 403. Skipping the download is safe; the driver runs against the Chromium build the sandbox pre-installs under `PLAYWRIGHT_BROWSERS_PATH`.

The install takes several minutes and roughly 2–3 GB. Run the preflight again afterwards: its `node_modules` line executes `esbuild` and `vitest` rather than measuring them, because a full disk leaves an install that looks complete and is not (truncated binaries, empty package directories, a missing `dist/*.mjs`) and surfaces much later as a baffling build error. A `FAIL` there names the one-pass repair; the line also passes, with a note, in a worktree that deliberately has no install.

Everything from here runs inside the new worktree.

If postinstall or the standalone installer refuses a copied canonical skills directory in an app-created worktree, follow [copy adoption](../../references/runner-recovery.md) using the refusal's `--adopt-copy` command and an existing private backup parent outside the checkout, then rerun the installer and preflight. A postinstall refusal alone does not establish that dependencies are missing.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| `git worktree remove` reports `Directory not empty` | Use clean-worktrees `--remove <path>` (unmerged too; keeps an unmerged branch), which refuses external targets. Never bypass refusal with recursive deletion. |

---
