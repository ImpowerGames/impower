# Commit and open the draft PR

All commands run from the worktree root unless stated otherwise.

## Private writer allocation

At resolve-issue preflight, before writing any artifacts, run:

```sh
node .agents/skills/resolve-issue/writer-artifacts.mjs --issue <N> --writer <writer-identity> --session <session-identity> --scratch <the scratch directory your runner gave your session>
```

Keep the returned absolute `artifactDir`, `commitMessage` and `prBody` paths for the whole attempt. The allocator creates an exclusive `writer-<N>-<suffix>` directory in the ticket's folder, `<main checkout>.writer-jobs/issue-<N>`, from whichever worktree it runs in, protects it for its owner and reads back `owner.json`. It takes no parent, and refuses missing identities and a ticket folder behind a link or inside a checkout or another repository. Each writer and retry allocates anew, even for the same issue and session. Use an editor to fill the returned files and put other artifacts under `artifactDir`.

`--scratch` names the private scratch directory your runner gave your own session (its session prompt names it), or is left out when it gave none. Nothing is written there: the allocator records it as `scratch-<suffix>.json` beside your directory, so that clean-worktrees finds what your session leaves in it. It refuses a directory that does not exist, is behind a link, or is inside a checkout, a Git repository or the ticket folders.

Allocation failure stops artifact creation and removes the directory it created, or names it in the error when it cannot; the error says whether PowerShell timed out (after one retry) or refused the ACL, and a timeout on a loaded machine is safe to run again. This directory already exists before a PR number is available.

Everything you make outside a worktree goes in `artifactDir`: logs, probes, downloads, and copies of other repositories. clean-worktrees knows that directory by its name and `owner.json`, and removes it once the ticket closes or its worktree is gone. Whatever else lies in the ticket's folder, such as a filing route's body files, goes once the ticket is closed. In your session's scratch directory it removes loose files, once your tickets are closed, and `writer-<N>-*`, `launch-<N>-*` and `resume-<N>-*` directories by the same rule; it lists every other folder without removing it, so a stand-alone session [names those it made](../../clean-worktrees/references/after-merge.md#name-the-folders-you-made-in-your-scratch-directory) at its handoff.

Nothing goes directly in the system temp folder (`/tmp`, `$TMPDIR`, `$TEMP`, `%TEMP%`), where no cleanup finds it: not a log, a script, a `mktemp` file nor a folder. A hook refuses a shell command that would write there and names the place to use. It leaves alone your session's scratch directory, the names clean-worktrees covers, commands that only read, and text that mentions such a path. For a temporary folder use `mktemp -d -p '<artifactDir>'`. The hook reads only the command's text, so it misses a path a program or script works out itself, one written in a here-document or a script file that then runs, and one in a variable the command does not set; the rule holds for those too.

To look at merged `main` or another commit, add a worktree rather than a clone, and remove it by name when you are done:

```sh
git worktree add --detach '<main checkout>.worktrees/check/<name>' origin/main
node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root '<main checkout>' --remove '<main checkout>.worktrees/check/<name>'
```

A hook refuses `git worktree add` where clean-worktrees would not remove the worktree, and a clone of this repository anywhere but an allocated `writer-<N>-<suffix>` directory or a review-job or filer-job folder; the refusal names the command to use.

Before your final report, delete each clone and scratch repository you made in `artifactDir`, in Git Bash, by its quoted absolute path: `rm -rf -- '<artifactDir>/<clone>'`. The cleanup guard refuses a variable or a glob there. One you leave behind keeps the whole directory on disk unless clean-worktrees can show that [the clone holds nothing of its own](../../clean-worktrees/references/locations.md#a-clone-in-a-session-directory) or that it is a [test repository](../../clean-worktrees/references/locations.md#a-test-repository-in-a-session-directory) unrelated to this project.

Repository refusal covers Git discovery, ancestor `.git` entries and recognizable Git administration storage: Git core configuration with objects or refs, or the canonical objects/info, objects/pack, refs/heads and refs/tags layout. Generic config/objects/refs names with valid unrelated configuration remain allowed. A failed config read, including malformed ordinary config beside objects/refs, is unverifiable and stops allocation. Arbitrarily destroyed metadata cannot always be recognized.

## 7. Commit, push, and open a draft PR

The PR opens before the review so the reviewers have a PR to review; findings live on its [review thread](../../references/publishing.md#the-review-thread) (the PR itself while the cutover switch is off, the internal ticket once it is on), tracked next to the change they criticize, instead of dying in a session transcript. Open it as a draft: `/review-pr` marks it ready on the pushed head right before each reviewer launches, returns it to draft for corrections, and approves its final head once its gates pass. A draft's Test Suite run skips every job, its `test-suite` gate included, so a draft has no suite result: the jobs run when the PR is marked ready and on every push while it is ready, and a push to a ready PR replaces the run of the head it supersedes. Its package jobs run when the change touches a path its `changes` job lists and are otherwise skipped; its `test-suite` gate job is the required check and passes either way. For an earlier result on a draft, dispatch it on the branch head with `gh workflow run test-suite.yml --ref <branch>`: a dispatched run tests the head rather than its merge with main, informs only you, and never stands in for the PR's own run.

Use the paths returned by the [initial writer allocation](../SKILL.md#0-preflight), which exists before a PR number: set `COMMIT_MESSAGE` to `commitMessage` and `PR_BODY` to `prBody`, preserving their absolute paths. Fill these files with an editor. Keep reproductions, screenshots and logs under the same `artifactDir`; remove only your own disposable files. Preserve this directory through publication and read-back. A fresh retry uses a new allocation rather than another writer's directory or a fixed per-issue name.

Look at what you are about to stage (`git status --short`). Stage deliberately, by path; `git add -A` will happily commit a screenshot, a scratch `.sd`, or a crash dump. Stage new files before running any index-based check or pushing: `git ls-files`, the check loops built on it, and CI see only what is tracked, so an unstaged new file passes locally and is absent from the pull request.

```bash
git add packages/sparkdown/src/compiler/utils/filterImage.ts packages/sparkdown/test/compiler/FilterImageLayers.test.ts
git status --short
git commit -F "$COMMIT_MESSAGE"
git push -u origin fix/302-filterimage-layers
gh pr create --draft --title "fix(compiler): accumulate all matching filtered_layers (#302)" --body-file "$PR_BODY"
```

Read [shared publishing rules](../../references/publishing.md) before publication, including [the pull request body and the PR report](../../references/publishing.md#the-pull-request-body-and-the-pr-report): bodies go through `--body-file` (never `@-`), and you read every artifact back. `gh pr create` does not apply a template for you. Which body you write follows the cutover switch (`node .agents/repos.mjs tickets` prints the code repository while it is off):

- Switch off: the body follows `.github/PULL_REQUEST_TEMPLATE.md` (same headings, same order) and must contain the line `Closes #302`, the only thing that makes GitHub close the issue on merge; the `(#302)` in the title is a mention and closes nothing. Read it back with `gh pr view --json number,title,body,isDraft`, then `gh pr view --json body --jq .body | grep -i "closes #302"`.
- Switch on: the body follows `.agents/templates/public/PULL_REQUEST_TEMPLATE.md`, one summary paragraph and `Closes <tickets>#302` (with `Closes #<public>` too when the change also resolves an issue filed in the code repository), and the title ends `(I-302)`. Read it back the same way, grepping for `closes <tickets>#302`. Then post the PR report on the ticket, `gh issue comment 302 -R <tickets> --body-file "$PR_REPORT"`, with `PR_REPORT` an editor-written file under `artifactDir` that follows `.agents/templates/pr-report.md` and names the PR and its head; read it back by the id its printed URL ends in, `gh api repos/<tickets>/issues/comments/<id> --jq .body`. Post a new PR report, read back the same way, whenever you push a new head. A PR closing several tickets uses their umbrella in place of 302, as that section describes.

Where the material from the steps above goes: the summary carries the one-paragraph summary and the closing line; Motivation what broke and why, with `file:line`; Changes the fix and any alternative you rejected; Testing and verification the regression test's path with its red/green evidence, the Test Suite workflow run for the pushed head with its conclusion once it has finished (naming any failure you confirmed also fails on `origin/main`), and the before/after screenshots, embedded and uploaded as [attaching images](../../references/publishing.md#attach-images-and-videos) describes, or the measurement that replaces them; Notes for reviewers any performance cost the fix carries, repeated in the first line of the summary so it is the first thing a reviewer reads. While the switch is off those sections are the body's; once it is on they are the PR report's, and the body keeps only the summary.

---
