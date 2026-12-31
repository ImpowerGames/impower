// agent-tooling-timeout-ms: 600000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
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
  const own = (name, phrase, build) => {
    const dir = directory();
    const at = build(dir);
    expected.push({ name, dir, phrase });
    return at;
  };
  const init = (repo, ...args) => {
    git(base, "init", "-q", ...args, repo);
    fs.writeFileSync(path.join(repo, "x.txt"), `${repo}\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", `x in ${path.relative(pad, repo)}`);
    return repo;
  };
  const alone = (repo) => git(repo, "remote", "remove", "origin");
  const elsewhere = path.join(base, "elsewhere");
  fs.mkdirSync(elsewhere);
  const history = init(path.join(base, "history"));
  commit(history);

  own("a test repository with uncommitted and untracked files", null, (dir) => {
    const repo = init(path.join(dir, "a"));
    fs.appendFileSync(path.join(repo, "x.txt"), "changed\n");
    fs.writeFileSync(path.join(repo, "new.txt"), "new\n");
  });
  own("a test repository with no commit", null, (dir) => git(base, "init", "-q", path.join(dir, "a")));
  own("a test repository with a linked worktree inside the folder", null, (dir) => git(init(path.join(dir, "a")), "worktree", "add", "-q", "--detach", path.join(dir, "linked")));
  own("a test repository whose linked worktree inside the folder is gone", null, (dir) => {
    git(init(path.join(dir, "a")), "worktree", "add", "-q", "--detach", path.join(dir, "linked"));
    fs.rmSync(path.join(dir, "linked"), { recursive: true });
  });
  own("a test repository whose Git directory is elsewhere in the folder", null, (dir) => {
    fs.mkdirSync(path.join(dir, "in"));
    init(path.join(dir, "out"), "--separate-git-dir", path.join(dir, "in", "a.git"));
  });
  own("a bare test repository that was pushed to", null, (dir) => {
    git(base, "init", "-q", "--bare", path.join(dir, "b.git"));
    git(init(path.join(dir, "a")), "push", "-q", "../b.git", "HEAD:main");
  });
  own("clones of a test repository in the folder", null, (dir) => {
    init(path.join(dir, "a"));
    git(base, "clone", "-q", path.join(dir, "a"), path.join(dir, "copy"));
    git(base, "clone", "-q", "--shared", path.join(dir, "a"), path.join(dir, "borrows"));
    commit(path.join(dir, "borrows"));
  });
  own("a test repository beside a clean clone of this project", null, (dir) => {
    init(path.join(dir, "a"));
    git(base, "clone", "-q", origin, path.join(dir, "copy"));
  });
  clone("a copy of an unrelated repository, with its remote removed", null, { source: otherOrigin }, alone);

  const sharesCommit = /it shares commit [0-9a-f]{12} with the main checkout/;
  clone("a commit of its own on this project's history, with no remote", sharesCommit, {}, (repo) => {
    alone(repo);
    commit(repo);
  });
  clone("a bare copy of this project with no remote", sharesCommit, { args: ["--bare"] }, alone);
  clone("a shallow clone of this project with no remote", sharesCommit, { source: pathToFileURL(origin).href, args: ["--depth", "1"] }, (repo) => {
    alone(repo);
    commit(repo);
  });
  clone("a rewritten history that still has a commit of this project", sharesCommit, {}, (repo) => {
    alone(repo);
    git(repo, "checkout", "-q", "--orphan", "new");
    commit(repo);
    git(repo, "branch", "-q", "-D", "main");
    git(repo, "reflog", "expire", "--expire=now", "--all");
  });
  clone("a history cut off where the main checkout does not know it", /commit [0-9a-f]{12} in its history is not in it, so whether it comes from this project cannot be told/, { source: pathToFileURL(history).href, args: ["--depth", "1"] }, alone);
  own("a test repository beside an unpushed commit of this project", sharesCommit, (dir) => {
    init(path.join(dir, "a"));
    const copy = path.join(dir, "copy");
    git(base, "clone", "-q", origin, copy);
    commit(copy);
    alone(copy);
  });
  own("a test repository with a linked worktree outside", /its linked worktree .*far-linked is outside the folder/, (dir) => git(init(path.join(dir, "a")), "worktree", "add", "-q", "--detach", path.join(elsewhere, "far-linked")));
  own("a checkout whose Git directory is outside", /its Git directory .*far\.git is outside the folder/, (dir) => init(path.join(dir, "a"), "--separate-git-dir", path.join(elsewhere, "far.git")));
  own("a Git directory whose checkout is outside", /it holds a repository at .*near\.git, and its checkout is nowhere in the folder/, (dir) => init(path.join(elsewhere, "far-checkout"), "--separate-git-dir", path.join(dir, "near.git")));
  own("a checkout whose Git directory is gone", /its Git directory .*a\.git is not there or is not a whole repository/, (dir) => {
    init(path.join(dir, "a"), "--separate-git-dir", path.join(dir, "a.git"));
    fs.rmSync(path.join(dir, "a.git"), { recursive: true, force: true });
  });
  clone("objects borrowed from outside", /it borrows objects from .*history.*outside the folder/, { source: history, args: ["--shared"] }, alone);
  own("objects that are a link to outside", /its objects is a link that leads outside the folder/, (dir) => {
    const repo = init(path.join(dir, "a")), kept = path.join(elsewhere, "linked-objects");
    fs.cpSync(path.join(repo, ".git", "objects"), kept, { recursive: true });
    fs.rmSync(path.join(repo, ".git", "objects"), { recursive: true, force: true });
    fs.symlinkSync(kept, path.join(repo, ".git", "objects"), "junction");
  });
  own("a test repository whose objects the main checkout borrows", /main checkout borrows/, (dir) => fs.writeFileSync(path.join(mine, ".git", "objects", "info", "alternates"), `${path.join(init(path.join(dir, "a")), ".git", "objects").replaceAll(path.sep, "/")}\n`));
  for (const [name, phrase, ...settings] of [
    ["a remote outside the folder", /its remote\.far\.url is .*other\.git, outside the folder/, "remote.far.url", otherOrigin],
    ["a remote with a network address", /its remote\.far\.url is a network address/, "remote.far.url", "https://secret@example.invalid/acme/other.git"],
    ["a push address on the network", /its remote\.far\.pushurl is a network address/, "remote.far.pushurl", "git@example.invalid:acme/other.git"],
    ["a remote through a helper program", /its remote\.far\.url is a network address/, "remote.far.url", "s3://bucket/other"],
    ["a branch that follows a network address", /its branch\.main\.remote is a network address/, "branch.main.remote", "https://example.invalid/acme/other.git"],
    ["a network address in brackets", /its remote\.far\.url is a network address/, "remote.far.url", "[::1]:acme/other.git"],
    ["a remote through a helper with a one-letter name", /its remote\.far\.url is a network address/, "remote.far.url", "x::other"],
    ["an address the user's settings rewrite", /its remote\.far\.url is an address that git rewrites/, "remote.far.url", "shortcut/other.git"],
    ["settings read from another file", /its configuration sets include\.path/, "include.path", "../more"],
  ]) own(`a test repository with ${name}`, phrase, (dir) => git(init(path.join(dir, "a")), "config", ...settings));
  for (const rule of ["insteadOf", "pushInsteadOf"]) own(`a test repository with an address its own ${rule} rewrites`, /its remote\.far\.url is an address that git rewrites/, (dir) => {
    const repo = init(path.join(dir, "a"));
    git(repo, "config", `url.https://secret@example.invalid/.${rule}`, "upstream/");
    git(repo, "config", "remote.far.url", "upstream/other.git");
  });
  own("a test repository whose .git is a link inside the folder", null, (dir) => {
    const repo = init(path.join(dir, "a"));
    fs.renameSync(path.join(repo, ".git"), path.join(dir, "store.git"));
    fs.symlinkSync(path.join(dir, "store.git"), path.join(repo, ".git"), "junction");
  });
  own("a test repository that borrows from a path in quotes", /which objects .* borrows could not be read/, (dir) => fs.writeFileSync(path.join(init(path.join(dir, "a")), ".git", "objects", "info", "alternates"), `"${elsewhere.replaceAll(path.sep, "/")}"\n`));
  own("a test repository with a commit that is damaged", /its (?:objects|commits) could not/, (dir) => {
    const repo = init(path.join(dir, "a")), oid = git(repo, "rev-parse", "HEAD"), object = path.join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2));
    fs.chmodSync(object, 0o644);
    fs.writeFileSync(object, "damaged");
  });
  own("a test repository whose commit is gone", /commit [0-9a-f]{12} in its history is not in it/, (dir) => {
    const repo = init(path.join(dir, "a")), oid = git(repo, "rev-parse", "HEAD");
    fs.rmSync(path.join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2)), { force: true });
  });
  const unlisted = own("a test repository whose objects are not listed in time", /its objects could not be read \(no answer in time\)/, (dir) => init(path.join(dir, "a")));
  const unasked = own("a test repository the main checkout does not answer for", /the main checkout's commits could not be read \(no answer in time\)/, (dir) => init(path.join(dir, "a")));
  const unaskedTip = git(unasked, "rev-parse", "HEAD");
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
  const userSettings = path.join(base, "user-settings");
  fs.writeFileSync(userSettings, "[url \"https://example.invalid/\"]\n\tinsteadOf = shortcut/\n");
  process.env.GIT_CONFIG_GLOBAL = userSettings;
  const run = (...argv) => runWith({}, ...argv);
  const runWith = async ({ shallow = false, alternates = null }, ...argv) => {
    const lines = [];
    const status = await main(argv, {
      ...liveDeps, tmpdir: () => temp, reviewerSlotRoot: () => path.join(base, "slots"), driverHome: () => path.join(base, "driver"), processes: () => ({ ok: true, list }), cwd: () => mine, log: (...a) => lines.push(a.join(" ")),
      readFile: (p) => (alternates && p === path.join(mine, ".git", "objects", "info", "alternates") ? alternates : liveDeps.readFile(p)),
      exec: (cmd, args, cwd, ...rest) => {
        if (cmd === "gh") return gh(args);
        if (shallow && cwd === mine && args.includes("--is-shallow-repository")) return { status: 0, out: "true", err: "" };
        if (cwd === slow && args.includes("status")) return noAnswer;
        if (args.includes("rev-list") && args.includes(uncountedTip)) return noAnswer;
        if (args.includes("--batch-all-objects") && args.includes(path.join(unlisted, ".git"))) return noAnswer;
        if (cwd === mine && args.includes("cat-file") && rest[1]?.includes(unaskedTip)) return noAnswer;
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
  const listed = await run();
  judge("dry run", listed, "remove", "keep");
  assert.ok(!listed.lines.join("\n").includes("secret"), "a row shows the address of a remote, which can hold a password");
  assert.ok(expected.every(({ dir }) => fs.existsSync(dir)), "a dry run removed a directory");

  const plain = expected.find(({ name }) => name === "a test repository with uncommitted and untracked files").dir;
  for (const [how, phrase] of [
    [{ shallow: true }, /it does not count as a test repository either: the main checkout does not have its own whole history/],
    [{ alternates: '"quoted"\n' }, /it holds a \.git at \S+, and which objects \S+ borrows could not be read/],
  ]) {
    const row = rowOf((await runWith(how, "--leftovers")).lines, plain);
    if (!row.startsWith("keep ") || !phrase.test(row)) failures.push(`${JSON.stringify(how)}: ${row || "no row"}`);
  }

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
  for (const name of ["far-linked", "far.git", "far-checkout", "linked-objects"]) if (!fs.existsSync(path.join(elsewhere, name))) failures.push(`${name}, outside every folder, went`);
  assert.deepEqual(failures, []);
  console.log(`PASS: a clone in a session directory goes only when it holds nothing of its own or is the session's own test repository (${expected.length} cases), and a folder the tool does not know is listed and kept`);
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
