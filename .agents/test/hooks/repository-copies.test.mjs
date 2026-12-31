import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decide } from "../../hooks/worktree-cleanup.mjs";
import { readRepos } from "../../repos.mjs";
import { systemTemp } from "../../skills/drive-web-editor/worktree-temp.mjs";
import { create } from "../../scripts/filer-worktree.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(systemTemp(), "repository-copies-")));
console.log(`Scratch repositories for copies of the repository: ${base}`);
const at = (...parts) => path.join(base, ...parts).split(path.sep).join("/");
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=check", "-c", "user.email=check@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

try {
  const main = at("impower"), pad = at("session", "scratchpad"), other = at("other"), bareOther = at("other.git");
  const { code } = readRepos();
  const url = `https://github.com/${code}.git`;
  fs.mkdirSync(pad, { recursive: true });
  for (const repo of [main, other]) {
    git(base, "init", "-q", repo);
    git(repo, "commit", "-q", "--allow-empty", "-m", "one");
  }
  git(main, "remote", "add", "origin", url);
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(other, "remote", "add", "origin", bareOther);
  fs.mkdirSync(`${main}.review-jobs/pr-1`, { recursive: true });
  fs.mkdirSync(`${main}.filer-jobs/job-1`, { recursive: true });
  fs.mkdirSync(at("unrelated.review-jobs"));

  const allocated = spawnSync(process.execPath, [path.join(repoRoot, ".agents/skills/resolve-issue/writer-artifacts.mjs"), "--issue", "7", "--scratch", pad, "--writer", "check", "--session", "check"], { cwd: main, encoding: "utf8", windowsHide: true });
  assert.equal(allocated.status, 0, `the allocator runs: ${allocated.stderr}`);
  const writer = JSON.parse(allocated.stdout).artifactDir.split(path.sep).join("/");
  assert.match(path.basename(writer), /^writer-7-/);
  const unowned = at("session", "scratchpad", "writer-8-unowned");
  fs.mkdirSync(unowned);

  const refused = [
    ["a clone by address in a session scratchpad", `git clone ${url} '${pad}/copy'`],
    ["a clone by SSH address", `git clone git@github.com:${code} '${pad}/copy'`],
    ["a clone by local path", `git clone '${main}' '${pad}/copy'`],
    ["a clone with options before the source", `git clone --depth 1 -b main '${main}' '${pad}/copy'`],
    ["a clone from another working directory", `git -C '${pad}' clone ${url}`],
    ["a clone in a directory only named like a writer's", `git clone ${url} '${unowned}/copy'`],
    ["a clone in the job folder of a repository that is not there", `git clone ${url} '${at("unrelated.review-jobs")}/copy'`],
    ["a clone through gh", `gh repo clone ${code} '${pad}/copy'`],
    ["a detached worktree in a session scratchpad", `git worktree add --detach '${pad}/copy' origin/main`],
    ["a worktree on a branch no ticket names", `git worktree add -b compare '${pad}/copy' origin/main`],
    ["a worktree of this repository in a writer directory", `git worktree add --detach '${writer}/copy' origin/main`],
    ["a worktree inside the main checkout", `git worktree add -b fix/9-x '${main}/inner/fix/9-x' origin/main`],
  ];
  const accepted = [
    ["a worktree under the worktrees root", `git worktree add --detach '${main}.worktrees/check/merged' origin/main`],
    ["a ticket's worktree elsewhere", `git worktree add -b fix/9-x '${at("elsewhere", "fix", "9-x")}' origin/main`],
    ["a worktree in a review-job folder", `git worktree add --detach '${main}.review-jobs/pr-1/tree' origin/main`],
    ["a worktree in a filer-job folder", `git worktree add --detach '${main}.filer-jobs/job-1/tree' origin/main`],
    ["a clone in a review-job folder", `git clone '${main}' '${main}.review-jobs/pr-1/copy'`],
    ["a clone in a filer-job folder", `git clone ${url} '${main}.filer-jobs/job-1/copy'`],
    ["a clone in an allocated writer directory", `git clone ${url} '${writer}/copy'`],
    ["another repository in an allocated writer directory", `git clone https://github.com/acme/other.git '${writer}/other'`],
    ["another repository by local path", `git clone '${other}' '${writer}/other'`],
    ["the review launcher", "node .agents/scripts/agent-handoff.mjs --plan 'C:/jobs/plan.json'"],
    ["the filing helper", "node .agents/scripts/filer-worktree.mjs create --owner session --tooling-only"],
    ["the writer allocator", `node .agents/skills/resolve-issue/writer-artifacts.mjs --issue 7 --scratch '${pad}' --writer check --session check`],
    ["the cleanup program after a merge", `node .agents/skills/clean-worktrees/after-merge.mjs start --pr 7 --artifacts '${writer}'`],
    ["naming a scratch folder for that program", `node .agents/skills/clean-worktrees/after-merge.mjs scratch --pr 7 --artifacts '${writer}' --folder '${pad}/notes'`],
    ["the pickup of what that program left", "node .agents/skills/clean-worktrees/after-merge.mjs resume"],
  ];
  for (const shell of ["bash", "powershell"]) {
    for (const [name, command] of refused) assert.match(decide(command, shell, main) ?? "", /is refused, because clean-worktrees would not remove it there.*git worktree add --detach '.*\.worktrees\/check\/.*--apply --root .* --remove /, `${shell}: ${name}: ${command}`);
    for (const [name, command] of accepted) assert.equal(decide(command, shell, main), null, `${shell}: ${name}: ${command}`);
  }
  assert.match(decide(refused[0][1], undefined, main) ?? "", /is refused/, "a runner that does not name its shell refuses a clone");
  assert.match(decide(refused[8][1], undefined, main) ?? "", /is refused/, "a runner that does not name its shell refuses a worktree");
  assert.equal(decide(accepted[6][1], undefined, main), null, "a runner that does not name its shell accepts a clone in a writer directory");
  assert.match(decide(`cd '${pad}' && git clone ${url}`, "bash", main) ?? "", /is refused/, "a clone after moving to a scratchpad");
  assert.equal(decide(`cd '${writer}' && git clone ${url}`, "bash", main), null, "a clone after moving to a writer directory");
  assert.match(decide(`Set-Location '${pad}'; git clone ${url}`, "powershell", main) ?? "", /is refused/, "a clone after moving in PowerShell");
  assert.match(decide(`git clone "$SOURCE" '${pad}/copy'`, "bash", main) ?? "", /source cannot be read/, "a clone whose source is a variable");
  assert.match(decide(`git clone ${url} "$TARGET"`, "bash", main) ?? "", /destination cannot be read/, "a clone whose destination is a variable");
  for (const shell of ["bash", "powershell"]) {
    for (const cwd of [main, pad]) {
      assert.match(decide(`git -C '${main}' worktree add --detach "$TARGET" origin/main`, shell, cwd) ?? "", /refused/, `${shell}: a worktree whose destination is a variable, from ${cwd}`);
      assert.match(decide(`git -C "$MAIN" worktree add --detach '${pad}/copy' origin/main`, shell, cwd) ?? "", /refused/, `${shell}: a worktree of a repository named by a variable, from ${cwd}`);
      assert.match(decide(`git --git-dir="$GITDIR" worktree add --detach '${pad}/copy' origin/main`, shell, cwd) ?? "", /refused/, `${shell}: a worktree of a Git directory named by a variable, from ${cwd}`);
      assert.match(decide(`git clone "$SOURCE" '${pad}/copy'`, shell, cwd) ?? "", /source cannot be read/, `${shell}: a clone whose source is a variable, from ${cwd}`);
    }
    assert.match(decide(`git --git-dir='${main}/.git' worktree add --detach '${pad}/copy' origin/main`, shell, pad) ?? "", /is refused/, `${shell}: a worktree of a named Git directory`);
    assert.match(decide(`gh repo clone ${code} '${writer}/copy' -- --separate-git-dir='${pad}/gitdir'`, shell, main) ?? "", /is refused/, `${shell}: gh forwarding a Git directory in a scratchpad`);
    assert.equal(decide(`gh repo clone ${code} '${writer}/copy' -- --depth 1`, shell, main), null, `${shell}: gh forwarding other options`);
  }
  for (const [command, from] of [
    [`(cd '${writer}' && true); git clone ${url}`, pad],
    [`false && cd '${writer}'; git clone ${url}`, pad],
    [`true || cd '${writer}' && git clone ${url}`, pad],
    [`cd '${writer}' | true; git clone ${url}`, pad],
    [`true | cd '${writer}' && git clone ${url}`, pad],
    [`true |& cd '${writer}' && git clone ${url}`, pad],
    [`env cd '${writer}' && git clone ${url}`, pad],
    [`(cd '${writer}') && git clone ${url}`, pad],
    [`cd '${writer}' && (cd '${pad}') && cd '${pad}' && git clone ${url}`, main],
    [`cd '${writer}' & git clone ${url}`, pad],
    [`if false; then cd '${writer}'; fi; git clone ${url}`, pad],
    [`cd '${writer}' && cd '${pad}' && git clone ${url}`, main],
    [`cd '${writer}'; bash -c "cd '${pad}'; git clone ${url}"`, main],
    [`gh repo clone ${code} -- '${pad}/copy'`, writer],
    [`gh repo clone ${code} -- --depth 1 '${pad}/copy'`, writer],
  ]) assert.match(decide(command, "bash", from) ?? "", /is refused/, `from ${from}: ${command}`);
  for (const [command, from] of [
    [`mkdir -p '${writer}/a' && cd '${writer}' && git clone ${url}`, pad],
    [`cd '${writer}'; git clone ${url}`, pad],
    [`(cd '${writer}' && git clone ${url})`, pad],
    [`cd '${pad}'; cd '${writer}'; git clone ${url}`, main],
  ]) assert.equal(decide(command, "bash", from), null, `from ${from}: ${command}`);
  assert.match(decide(`if ($false) { Set-Location '${writer}' }; git clone ${url}`, "powershell", pad) ?? "", /is refused/, "a move in a PowerShell branch that may not run");
  assert.equal(decide(`Set-Location '${writer}'; git clone ${url}`, "powershell", pad), null, "a clone after moving to a writer directory in PowerShell");
  assert.match(decide(`GIT_DIR='${main}/.git' git worktree add --detach '${pad}/copy' origin/main`, "bash", pad) ?? "", /refused/, "a worktree of the repository GIT_DIR names");
  assert.equal(decide(`git -C '${other}' worktree add --detach '${pad}/copy' HEAD`, "bash", pad), null, "a worktree of another repository");
  assert.equal(decide(`echo git clone ${url}`, "bash", main), null, "a command that only prints the words");
  console.log("PASS: copies of the repository are refused where clean-worktrees would not remove them, in Bash and PowerShell, and accepted where it would");

  const [command] = accepted.find(([name]) => name === "a worktree under the worktrees root").slice(1);
  const [, , , , target, commit] = command.split(" ");
  git(main, "worktree", "add", "--detach", target.slice(1, -1), commit);
  assert.ok(fs.existsSync(`${main}.worktrees/check/merged/.git`), "the command the refusal names works");
  const filed = await create({ root: main, owner: "copies-check", toolingOnly: true });
  assert.ok(fs.existsSync(path.join(filed.tree, ".git")), "the filing helper makes its worktree");
  assert.equal(decide(`git worktree add -b repro/x '${filed.tree.split(path.sep).join("/")}-again' origin/main`, "bash", main), null, "the hook accepts the place the filing helper uses");
  assert.equal(decide(`git clone '${main}' '${filed.artifacts.split(path.sep).join("/")}/copy'`, "bash", main), null, "the hook accepts a clone beside the filing helper's record");
  console.log("PASS: the filing helper and the writer allocator put copies only where the hook accepts them");
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
