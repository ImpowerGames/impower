// agent-tooling-timeout-ms: 600000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { liveDeps, main } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { systemTemp } from "../../../skills/drive-web-editor/worktree-temp.mjs";
import { leftInScratch } from "../../../skills/orchestrate-issues/integration.mjs";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(systemTemp(), "session-clones-")));
console.log(`Scratch repositories for clones in session directories: ${base}`);
const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main", GIT_CONFIG_KEY_2: "core.autocrlf", GIT_CONFIG_VALUE_2: "false" };
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const temp = path.join(base, "temp"), mine = path.join(base, "mine"), pad = path.join(temp, "claude", "0123456789abcdef", "session-1", "scratchpad");
const origin = path.join(base, "origin.git"), otherOrigin = path.join(base, "other.git");

try {
  fs.mkdirSync(pad, { recursive: true });
  for (const [bare, seed] of [[origin, mine], [otherOrigin, path.join(base, "other-seed")]]) {
    git(base, "init", "-q", "--bare", bare);
    git(base, "init", "-q", seed);
    fs.writeFileSync(path.join(seed, ".gitignore"), "ignored/\n");
    fs.writeFileSync(path.join(seed, "file.txt"), `${path.basename(bare)}\n`);
    fs.writeFileSync(path.join(seed, "caf\u00e9.txt"), "one\n");
    git(seed, "add", ".");
    git(seed, "commit", "-q", "-m", "one");
    git(seed, "remote", "add", "origin", bare);
    git(seed, "push", "-q", "-u", "origin", "main");
    git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
    git(seed, "remote", "set-head", "origin", "--auto");
  }
  git(mine, "checkout", "-q", "-b", "gone");
  git(mine, "commit", "-q", "--allow-empty", "-m", "only on gone");
  git(mine, "push", "-q", "origin", "gone");
  git(mine, "checkout", "-q", "main");
  git(mine, "branch", "-q", "-D", "gone");

  const notOnOrigin = /which has (?:\d+ commits?|commit [0-9a-f]{12}) not on origin as the main checkout last fetched it/;
  let issue = 0;
  const expected = [];
  const directory = (kind = "writer") => {
    issue++;
    const dir = path.join(pad, `${kind}-${issue}-x`);
    fs.mkdirSync(dir);
    if (kind === "writer") fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ issue, worktree: mine }));
    return dir;
  };
  const clone = (name, phrase, { source = origin, kind, args = [] } = {}, change = () => {}) => {
    const dir = directory(kind), repo = path.join(dir, "copy");
    git(base, "clone", "-q", ...args, source, repo);
    change(repo, dir);
    expected.push({ name, dir, phrase });
    return repo;
  };
  const network = (repo) => git(repo, "remote", "set-url", "origin", "https://example.invalid/acme/other.git");
  const commit = (repo) => git(repo, "commit", "-q", "--allow-empty", "-m", `own work in ${path.basename(path.dirname(repo))}`);

  clone("a clean clone", null);
  clone("a clean clone with an ignored file", null, {}, (repo) => {
    fs.mkdirSync(path.join(repo, "ignored"));
    fs.writeFileSync(path.join(repo, "ignored", "out.log"), "built\n");
  });
  clone("a clean clone in a launch directory", null, { kind: "launch" });
  clone("a clean clone in a resume directory", null, { kind: "resume" });
  clone("a clean clone of another repository with a network remote", null, { source: otherOrigin }, network);
  clone("an uncommitted change", /which has uncommitted or untracked files/, {}, (repo) => fs.appendFileSync(path.join(repo, "file.txt"), "changed\n"));
  clone("an untracked file", /which has uncommitted or untracked files/, {}, (repo) => fs.writeFileSync(path.join(repo, "new.txt"), "new\n"));
  clone("a commit found nowhere else", notOnOrigin, {}, commit);
  clone("a commit on a tag alone", notOnOrigin, {}, (repo) => {
    commit(repo);
    git(repo, "tag", "kept");
    git(repo, "reset", "-q", "--hard", "origin/main");
  });
  clone("a commit only the reflog names", notOnOrigin, {}, (repo) => {
    commit(repo);
    git(repo, "reset", "-q", "--hard", "origin/main");
  });
  clone("a stash", notOnOrigin, {}, (repo) => {
    fs.appendFileSync(path.join(repo, "file.txt"), "stashed\n");
    git(repo, "stash", "-q");
  });
  clone("a commit whose only copy is a stale remote-tracking ref", notOnOrigin, { args: ["-b", "gone"] });
  clone("a commit another repository's network remote does not have", /which has 1 commit not on its remote-tracking branches/, { source: otherOrigin }, (repo) => {
    network(repo);
    commit(repo);
  });
  clone("a remote that is a path on this machine", /which has no remote with a network address/, { source: otherOrigin });
  clone("no remote", /which has no remote with a network address/, { source: otherOrigin }, (repo) => git(repo, "remote", "remove", "origin"));
  clone("a repository that cannot be read", /could not be read/, {}, (repo) => fs.writeFileSync(path.join(repo, ".git", "config"), "[core\n"));
  clone("a linked worktree outside the directory", /which something outside the directory uses/, {}, (repo) => git(repo, "worktree", "add", "-q", "--detach", path.join(base, "linked")));
  clone("a linked worktree that is gone", /which has linked worktrees of its own on record/, {}, (repo, dir) => {
    git(repo, "worktree", "add", "-q", "--detach", path.join(dir, "gone"));
    fs.rmSync(path.join(dir, "gone"), { recursive: true });
  });
  clone("files git is pointed away from", /whose configuration sets core\.worktree/, {}, (repo, dir) => {
    fs.mkdirSync(path.join(dir, "empty"));
    fs.writeFileSync(path.join(repo, "new.txt"), "new\n");
    git(repo, "config", "core.worktree", path.join(dir, "empty"));
  });
  clone("a filter that runs a program", /whose configuration sets filter\.own\.clean/, {}, (repo) => git(repo, "config", "filter.own.clean", "cat"));
  clone("a change git was told not to look at", /git was told not to look at file\.txt/, {}, (repo) => {
    git(repo, "update-index", "--assume-unchanged", "file.txt");
    fs.appendFileSync(path.join(repo, "file.txt"), "hidden\n");
  });
  clone("a change git was told to skip, in a file whose name git quotes", /git was told not to look at caf\u00e9\.txt/, {}, (repo) => {
    git(repo, "update-index", "--skip-worktree", "caf\u00e9.txt");
    fs.appendFileSync(path.join(repo, "caf\u00e9.txt"), "hidden\n");
  });
  const slow = clone("a status that does not answer in time", /its status could not be read \(no answer in time\)/);
  const uncounted = clone("a commit count that does not answer in time", /could not be told \(no answer in time\)/);
  const uncountedTip = commit(uncounted) || git(uncounted, "rev-parse", "HEAD");
  git(origin, "branch", "-q", "-D", "gone");

  const folder = (...parts) => {
    const dir = path.join(pad, ...parts);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "note.txt"), "twelve bytes");
    return dir;
  };
  const compare = folder("compare-main"), busy = folder("busy-folder"), beside = folder("w", "leftover"), holdsRepo = folder("has-repo");
  folder("w", "launch-900-x");
  git(base, "clone", "-q", origin, path.join(holdsRepo, "copy"));
  const unrecognised = [compare, busy, beside, holdsRepo];

  const noAnswer = { status: null, out: "", err: "" };
  const gh = (args) => (/\/issues\/\d+$/.test(args[1]) ? { status: 0, out: "closed", err: "" } : { status: 1, out: "", err: "no such request" });
  const list = [{ pid: 777, name: "node.exe", cmd: `node probe.mjs "${busy}"` }];
  const run = async (...argv) => {
    const lines = [];
    const status = await main(argv, {
      ...liveDeps, tmpdir: () => temp, reviewerSlotRoot: () => path.join(base, "slots"), driverHome: () => path.join(base, "driver"), processes: () => ({ ok: true, list }), cwd: () => mine, log: (...a) => lines.push(a.join(" ")),
      exec: (cmd, args, cwd, ...rest) => {
        if (cmd === "gh") return gh(args);
        if (cwd === slow && args.includes("status")) return noAnswer;
        if (args.includes("rev-list") && args.includes(uncountedTip)) return noAnswer;
        return liveDeps.exec(cmd, args, cwd, ...rest);
      },
      execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
    });
    return { status, lines: lines.join("\n").split(/\r?\n/) };
  };
  const rowOf = (lines, dir) => lines.find((l) => /^(keep|remove|kept|removed|failed)\s/.test(l) && l.split(/\s+/)[1]?.endsWith(path.relative(pad, dir))) ?? "";
  const failures = [];
  const judge = (label, { lines }, goes, stays) => {
    for (const { name, dir, phrase } of expected) {
      const row = rowOf(lines, dir);
      if (row.split(/\s+/)[0] !== (phrase ? stays : goes) || (phrase && !phrase.test(row))) failures.push(`${label}: ${name}: ${row || "no row"}`);
    }
    for (const dir of unrecognised) {
      const row = rowOf(lines, dir);
      if (!row.startsWith(`${stays} `) || !/\d+ B|KB|MB/.test(row) || !row.includes("not a folder this tool knows")) failures.push(`${label}: unrecognised ${path.basename(dir)}: ${row || "no row"}`);
    }
    for (const [dir, phrase] of [[busy, /pid 777/], [holdsRepo, /it holds a \.git at /]]) if (!phrase.test(rowOf(lines, dir))) failures.push(`${label}: ${path.basename(dir)} does not say ${phrase}: ${rowOf(lines, dir)}`);
  };
  judge("dry run", await run(), "remove", "keep");
  assert.ok(expected.every(({ dir }) => fs.existsSync(dir)), "a dry run removed a directory");

  const orchestrator = path.join(pad, "writer-1-x", "run.json"), nested = path.join(pad, "w", "launch-900-x", "run.json");
  for (const record of [orchestrator, nested]) {
    const left = leftInScratch(record);
    assert.deepEqual([left.scratch, [...left.folders].sort()], [pad, [...unrecognised].sort()], "the end of a run names each unrecognised folder in its scratch");
    assert.match(left.next, /--remove.*final report/);
  }
  assert.deepEqual([leftInScratch(path.join(base, "missing", "scratchpad", "writer-1-x", "run.json")).folders, leftInScratch(path.join(systemTemp(), "writer-1-x", "run.json")).folders], [null, null], "a scratch directory that cannot be listed, or is the system's own, is reported and not guessed");

  judge("--apply", await run("--apply", "--root", mine), "removed", "kept");
  for (const { name, dir, phrase } of expected) if (fs.existsSync(dir) !== Boolean(phrase)) failures.push(`${name}: the directory ${phrase ? "went" : "is still there"}`);
  for (const dir of unrecognised) if (!fs.existsSync(path.join(dir, "note.txt"))) failures.push(`${dir} went`);
  assert.deepEqual(failures, []);
  console.log(`PASS: a clone in a session directory goes only when it holds nothing of its own (${expected.length} cases), and a folder the tool does not know is listed and kept`);
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
