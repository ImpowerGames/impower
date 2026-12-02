# Run suites, typechecks and tooling checks

All commands run from the worktree root unless stated otherwise.

## 3. Run the tests, the typecheck, and the standalone checks

Run the test file under work with the single-file command in [Running vitest safely](vitest.md). Package suites are not run locally: `.github/workflows/test-suite.yml` runs when a pull request is marked ready and on every push while it is ready, skips a draft (dispatch it on the branch with `gh workflow run test-suite.yml --ref <branch>` for an earlier result), and its package jobs run one package per job when the change touches `packages/`, `impower-dev/`, `definitions/` or the root package files. On any other change the package jobs are skipped and the workflow's `test-suite` gate job, the required check, passes; say so in the PR rather than citing package jobs that did not execute. The PR's own run for the pushed head is the suite evidence for the PR; a dispatched run informs you but tests the head without its merge with main. Read its conclusion with `gh pr checks` or `gh run view`; a failure there is yours to fix unless you confirm it also fails on `origin/main`. The same gating, in `.github/workflows/changed-paths.yml`, fronts the `typecheck`, `hook-tests` and `notifier-tests` gate jobs so every required check always reports under one stable name. A base-branch baseline also comes from the workflow, from its runs on the base branch; the runner's `start`, which runs a whole package locally, is refused.

Then typecheck. `npm run typecheck` at the repo root runs `tsc --noEmit` over all 41 projects and takes about four minutes. Mid-change you usually want a subset, so it takes filters, each one a substring of a project's config path, not a directory:

```bash
npm run typecheck -- packages/sparkdown/tsconfig.json
```

```
ok   101641ms  packages/sparkdown/tsconfig.json

1/1 project(s) clean in 101.6s
```

Because it is a substring, `packages/sparkdown` matches six projects (`sparkdown`, `sparkdown-language-server`, `sparkdown-document-views`, and three more), which is useful when you want the neighbours too and surprising when you did not. `--list` prints every project without checking any, and `--jobs N` sets how many run at once (default 1; CI explicitly passes `--jobs 2`); the value is capped at the machine's core count, so asking for more than that silently gives you the cores.

Locally, check the projects you touched, plus any project you know imports the code you changed, since an importing project is checked when it runs, not when yours does. The whole gate is the `typecheck` workflow's: `.github/workflows/typecheck.yml` runs the unfiltered command on any pull request that touches code, a `tsconfig`, or a `package.json`, and its result on the pushed head is the whole-gate evidence for the PR. On a branch that changes only docs its `tsc` job is skipped and the required `typecheck` gate job passes. A type error there blocks the merge and is yours to fix, not noise to route around. A repository hook refuses the unfiltered `npm run typecheck` at the root and `scripts/typecheck.mjs` with no filter; a package's own `npm run typecheck` is already filtered to that package and is allowed.

Then run the standalone checks from the repository root:

```bash
node scripts/check-agent-tooling.mjs
```

The inventory has two tiers. `--tier skills` runs the skill prose, hook and GitHub script checks in about a minute; `--tier drivers` runs the worktree, browser, bench and reviewer-process checks under `test/agents/skills/` and `test/scripts/`, which take ten minutes or more; no `--tier` runs both. `--only <path substring>`, repeatable, narrows either selection to the files under work, and an empty selection is refused rather than passing vacuously. Discovery and manifest validation always cover the whole inventory, whatever is selected. The runner discovers tracked checks under `test/agents/`, `test/claude/hooks/`, `test/scripts/` and `test/github/scripts/` with Git, prints the derived count, the selection, and a start and completion result per file, rejects empty discovery and unsupported executable test extensions, and exits nonzero on any failure. Unsupported checks remain in the not-run inventory, including after an earlier timeout. Files ending in lowercase `.json`, `.snap`, `.md` or `.txt` are listed separately as data fixtures and excluded from check coverage; a missing tracked fixture fails the run. Stage new checks before running it. The CI workflow runs the skills tier on Windows and Linux for any agent-tooling change and the drivers tier only when the paths its `driver-changes` job lists change; it also checks the sparse checkout and installation. No dependency install is needed for bare Node checks, but the skill discovery links are: the runner refuses to start without them and names `node scripts/link-agent-skills.mjs`, which creates them in a checkout that skipped the install. A skipped case is listed and is not evidence for that capability. Confirm every added check is discovered and that its inputs are present in the workflow's sparse checkout and path triggers.

Run with the machine otherwise idle. The runner probes Bash before launching checks and prepends its directory to the inherited PATH so nested Node processes can find it. It chooses Git for Windows Bash on Windows; `AGENT_TOOLING_BASH` can select an explicit executable. A missing required interpreter fails the run. Each check has a five-minute bound, configurable with `AGENT_TOOLING_TIMEOUT_MS` from 100 to 3600000 milliseconds. A check whose honest run time is close to that bound declares its own in one of its first ten lines as `// agent-tooling-timeout-ms: N` (or `#` for a shell check), which replaces the default for that file. Each check prints progress every 30 seconds while awaiting exit. Every timeout counts as failure, attempts termination, and aborts subsequent checks with explicit not-run results. The closing run count means attempted invocations, including failed ones; separate timeout and unconfirmed-exit counts identify incomplete attempts. A start or progress line alone proves no completion. Keep logs until the closing counts, failures and every completion result have been read.

The runner compares tracked runnable paths exactly with the sorted, unique entries in `scripts/agent-tooling-checks.txt`, excluding full-tree scanner checks and the notifier's separate workflow. Add or remove the corresponding manifest entry when changing a runnable check, stage both files, and review any lost coverage. Missing paths, unlisted tracked checks and untracked executable checks refuse before tier or path selection. Data fixtures remain outside the runnable manifest. The CI summary lists every skipped case. Portable extension fixtures, real shell classification, directory-link access and launcher-tree shutdown run on both Windows and Linux. POSIX execute-permission and Linux group-ownership probes report their platform skips on Windows. Windows-only held-tree and long-path cases run in the Windows matrix leg; zip fixtures need the workspace dependency install. Directory-link fixtures can also report an environment capability skip with the filesystem error; retain that explanation and do not count the skipped fixture as verified.

If the launched parent has already exited while descendants retain its pipes, the runner cannot safely identify that tree through the parent's process identifier. It refuses the kill, aborts the remaining checks and lists each as not run. Inspect the recorded timeout and processes before retrying; an unconfirmed tree shutdown is not successful cleanup.

Every timeout aborts the aggregate after attempting to stop the active Windows tree or POSIX process group. A detached descendant can escape a POSIX group, and the parent's exit alone cannot prove every descendant stopped. Inspect processes before retrying; the remaining not-run results are incomplete coverage, never passes.

---
