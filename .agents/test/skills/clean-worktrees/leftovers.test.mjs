import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classify, gatherFacts, liveDeps, main } from "../../../skills/clean-worktrees/clean-worktrees.mjs";

const HOUR = 60 * 60 * 1000;
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "clean-worktrees-leftovers-")));
console.log(`Scratch repository: ${scratch}`);
const mainRoot = path.join(scratch, "impower");
const wt = (branch) => path.join(scratch, "impower.worktrees", ...branch.split("/"));
const temp = path.join(scratch, "temp");
fs.mkdirSync(temp);

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "check",
  GIT_AUTHOR_EMAIL: "check@example.invalid",
  GIT_COMMITTER_NAME: "check",
  GIT_COMMITTER_EMAIL: "check@example.invalid",
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "commit.gpgsign",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "init.defaultBranch",
  GIT_CONFIG_VALUE_1: "main",
};
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

const OTHER_TIP = "0".repeat(40);
const mergedPull = (number, at, sha = OTHER_TIP) => [number, sha, at, at].join("\t");
const closed = (number, at) => [number, OTHER_TIP, "-", at].join("\t");
const pulls = new Map();
let asked = [];
const gh = (args) => {
  const listsRemoteBranches = args[1] === "graphql" || (args[1] === "--paginate" && args[2] === "repos/o/r/pulls?state=open&per_page=100");
  if (listsRemoteBranches) return { status: 0, out: "", err: "" };
  const branch = decodeURIComponent(/&head=([^&]+)/.exec(args[1])?.[1] ?? "").replace(/^o:/, "");
  asked.push(branch);
  const reply = pulls.get(branch);
  return reply === undefined ? { status: 0, out: "", err: "" } : reply === null ? { status: 1, out: "", err: "HTTP 502" } : { status: 0, out: reply, err: "" };
};
const answer = (cmd, args) => (cmd === "gh" ? gh(args) : args.join(" ") === "config --get remote.origin.url" ? { status: 0, out: "https://github.com/o/r.git", err: "" } : null);
const cleanup = async (argv, over = {}) => {
  const lines = [];
  const deps = {
    ...liveDeps,
    cwd: () => mainRoot,
    tmpdir: () => temp,
    reviewerSlotRoot: () => path.join(scratch, "slots"),
    driverHome: () => path.join(scratch, "driver"),
    processes: () => ({ ok: true, list: [] }),
    exec: (cmd, args, ...rest) => answer(cmd, args) ?? liveDeps.exec(cmd, args, ...rest),
    execAsync: async (cmd, args, ...rest) => answer(cmd, args) ?? liveDeps.execAsync(cmd, args, ...rest),
    log: (...a) => lines.push(a.join(" ")),
    ...over,
  };
  try {
    return { status: await main(argv, deps), out: lines.join("\n") };
  } catch (err) {
    return { status: 1, out: `${lines.join("\n")}\nERROR: ${err.message}` };
  }
};
const apply = (...more) => cleanup(["--apply", "--root", mainRoot, ...more]);
const rowOf = (out, branch) => out.split("\n").find((l) => l.includes(path.join(...branch.split("/"))) && /^(keep|kept|remove|removed|failed)\s/.test(l)) ?? `(no row for ${branch} in:\n${out})`;
const lockFile = (branch) => path.resolve(wt(branch), git(wt(branch), "rev-parse", "--git-path", "locked"));
const write = (branch, file, text = "x\n", at = null) => {
  const p = path.join(wt(branch), file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  if (at) fs.utimesSync(p, new Date(at), new Date(at));
};
const lock = (branch, reason, ageMs) => {
  fs.writeFileSync(lockFile(branch), `${reason}\n`);
  const at = new Date(Date.now() - ageMs);
  fs.utimesSync(lockFile(branch), at, at);
};
const isListed = (branch) => git(mainRoot, "worktree", "list", "--porcelain").split(/\r?\n/).includes(`branch refs/heads/${branch}`);
const removedWholly = (branch, record, branchStays) => {
  assert.equal(fs.existsSync(wt(branch)), false, `${branch} is still on disk`);
  assert.equal(isListed(branch), false, `git still lists ${branch}`);
  assert.equal(fs.existsSync(record), false, `${record} is still there`);
  assert.equal(git(mainRoot, "for-each-ref", `refs/heads/${branch}`) !== "", branchStays, `the branch ${branch} ${branchStays ? "is gone" : "stayed"}`);
};

const merged = ["fix/1-dump", "fix/2-dump-named", "fix/3-other-name", "fix/4-tracked-dump", "fix/5-stale-lock", "fix/6-stale-named", "fix/7-young-lock", "fix/8-other-lock", "fix/9-dump-held", "fix/15-renewed-lock", "fix/16-unlock-fails"];
const uncommitted = ["fix/10-merged-pr", "fix/11-closed-pr", "fix/12-no-pr", "fix/13-deleted", "fix/14-lookup-fails", "fix/17-dump-folder", "fix/18-squashed"];

try {
  git(scratch, "init", "-q", "--bare", "origin.git");
  git(scratch, "init", "-q", "impower");
  git(mainRoot, "remote", "add", "origin", path.join(scratch, "origin.git"));
  fs.mkdirSync(path.join(mainRoot, "sub dir"));
  fs.writeFileSync(path.join(mainRoot, "sub dir", "kept.txt"), "tracked\n");
  fs.writeFileSync(path.join(mainRoot, "app.exe.stackdump"), "tracked\n");
  git(mainRoot, "add", "-A");
  git(mainRoot, "commit", "-q", "-m", "one");
  for (const branch of merged) {
    git(mainRoot, "worktree", "add", "-q", "-b", branch, wt(branch), "main");
    git(wt(branch), "commit", "-q", "--allow-empty", "-m", branch);
  }
  git(mainRoot, "merge", "-q", "--no-ff", "-m", "Merge", ...merged);
  git(mainRoot, "push", "-q", "-u", "origin", "main");
  git(path.join(scratch, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
  git(mainRoot, "remote", "set-head", "origin", "--auto");
  for (const branch of uncommitted) git(mainRoot, "worktree", "add", "-q", "-b", branch, wt(branch), "origin/main");

  write("fix/1-dump", "grep.exe.stackdump");
  write("fix/1-dump", path.join("sub dir", "bash.exe.stackdump"));
  write("fix/1-dump", "café.exe.stackdump");
  write("fix/2-dump-named", "grep.exe.stackdump");
  write("fix/3-other-name", "grep.exe.stackdump.txt");
  write("fix/4-tracked-dump", "app.exe.stackdump", "edited\n");
  write("fix/4-tracked-dump", "staged.exe.stackdump");
  git(wt("fix/4-tracked-dump"), "add", "staged.exe.stackdump");
  write("fix/9-dump-held", "grep.exe.stackdump");
  lock("fix/5-stale-lock", "initializing", 25 * HOUR);
  lock("fix/6-stale-named", "initializing", 25 * HOUR);
  lock("fix/7-young-lock", "initializing", 23 * HOUR);
  lock("fix/8-other-lock", "initializing the bench", 25 * HOUR);
  for (const branch of ["fix/15-renewed-lock", "fix/16-unlock-fails"]) {
    write(branch, "grep.exe.stackdump");
    lock(branch, "initializing", 25 * HOUR);
  }

  write("fix/10-merged-pr", path.join("sub dir", "kept.txt"), "edited\n", "2026-11-01T08:00:00Z");
  write("fix/10-merged-pr", path.join("new", "deep", "work.txt"), "new\n", "2026-11-03T09:30:00Z");
  write("fix/10-merged-pr", "grep.exe.stackdump", "dump\n", "2026-11-20T00:00:00Z");
  git(wt("fix/10-merged-pr"), "mv", "app.exe.stackdump", "renamed.txt");
  write("fix/10-merged-pr", "renamed.txt", "tracked\n", "2026-11-03T10:15:00Z");
  write("fix/17-dump-folder", path.join("new", "grep.exe.stackdump"), "dump\n", "2026-11-20T00:00:00Z");
  pulls.set("fix/17-dump-folder", mergedPull(33, "2026-11-05T00:00:00Z"));
  fs.appendFileSync(path.join(wt("fix/18-squashed"), "app.exe.stackdump"), "edited\n");
  git(wt("fix/18-squashed"), "commit", "-q", "-am", "squashed elsewhere");
  write("fix/18-squashed", "work.txt", "new\n", "2026-11-03T09:30:00Z");
  pulls.set("fix/18-squashed", mergedPull(34, "2026-11-05T00:00:00Z", git(wt("fix/18-squashed"), "rev-parse", "HEAD")));
  pulls.set("fix/10-merged-pr", [closed(30, "2026-11-09T00:00:00Z"), mergedPull(20, "2026-11-04T04:52:26Z"), mergedPull(10, "2026-10-01T00:00:00Z")].join("\n"));
  write("fix/11-closed-pr", "work.txt", "new\n", "2026-11-03T09:30:00Z");
  pulls.set("fix/11-closed-pr", closed(31, "2026-11-09T10:00:00Z"));
  write("fix/12-no-pr", "work.txt");
  fs.rmSync(path.join(wt("fix/13-deleted"), "sub dir", "kept.txt"));
  pulls.set("fix/13-deleted", mergedPull(32, "2026-11-05T00:00:00Z"));
  write("fix/14-lookup-fails", "work.txt");
  pulls.set("fix/14-lookup-fails", null);

  const records = new Map(merged.map((branch) => [branch, path.dirname(lockFile(branch))]));
  const PRESENT = "uncommitted changes (1 file); no commit was made on the branch: its tip is on origin/main's first-parent line and its reflog records none";
  asked = [];
  const dry = await cleanup([]);
  const lookedUp = [...asked];

  await check("the dry run removes a merged worktree that holds only crash dumps, and names them", () => {
    assert.equal(dry.status, 0, dry.out);
    assert.match(rowOf(dry.out, "fix/1-dump"), /^remove\s.*merged into origin\/main; .*takes 3 crash dumps with it \(.*grep\.exe\.stackdump.*\)$/);
    assert.match(rowOf(dry.out, "fix/2-dump-named"), /^remove\s.*takes 1 crash dump with it \(grep\.exe\.stackdump\)$/);
  });

  await check("a file of another name and a tracked change keep the worktree", () => {
    assert.match(rowOf(dry.out, "fix/3-other-name"), /^keep\s.*uncommitted changes \(1 file\)$/);
    assert.match(rowOf(dry.out, "fix/4-tracked-dump"), /^keep\s.*uncommitted changes \(2 files\)$/);
  });

  await check("only an initializing lock over 24 hours old is ignored", () => {
    assert.match(rowOf(dry.out, "fix/5-stale-lock"), /^remove\s.*merged into origin\/main; .*releases the lock a killed `git worktree add` left 25\.\d h ago$/);
    assert.match(rowOf(dry.out, "fix/7-young-lock"), /^keep\s.*\slocked \(initializing\)$/);
    assert.match(rowOf(dry.out, "fix/8-other-lock"), /^keep\s.*\slocked \(initializing the bench\)$/);
  });

  await check("a row kept for uncommitted changes names the branch's merged or closed pull request and when the files were last written", () => {
    assert.match(rowOf(dry.out, "fix/10-merged-pr"), /^keep\s.*uncommitted changes \(3 files\), last written 2026-11-03 10:15 UTC; pull request #20 from this branch merged 2026-11-04 04:52 UTC, /);
    assert.match(rowOf(dry.out, "fix/11-closed-pr"), /^keep\s.*uncommitted changes \(1 file\), last written 2026-11-03 09:30 UTC; pull request #31 from this branch was closed without merging 2026-11-09 10:00 UTC, /);
    assert.match(rowOf(dry.out, "fix/13-deleted"), /^keep\s.*uncommitted changes \(1 file\), with no file left whose date could be read; pull request #32 from this branch merged 2026-11-05 00:00 UTC, /);
    assert.match(rowOf(dry.out, "fix/17-dump-folder"), /^keep\s.*uncommitted changes \(1 file\), last written 2026-11-20 00:00 UTC; pull request #33 from this branch merged /);
    assert.match(rowOf(dry.out, "fix/18-squashed"), /^keep\s.*uncommitted changes \(1 file\), last written 2026-11-03 09:30 UTC; pull request #34 from this branch merged 2026-11-05 00:00 UTC, so check whether they hold work it lacks, then commit or discard them$/);
    for (const branch of ["fix/10-merged-pr", "fix/11-closed-pr", "fix/13-deleted"]) assert.ok(!rowOf(dry.out, branch).includes("fresh worktree"), rowOf(dry.out, branch));
  });

  await check("a row kept for uncommitted changes stays as it was with no pull request or a failed lookup", () => {
    for (const branch of ["fix/12-no-pr", "fix/14-lookup-fails"]) {
      const row = rowOf(dry.out, branch);
      assert.match(row, /^keep\s/);
      assert.ok(row.includes(PRESENT) && row.endsWith("a fresh worktree a session may be working in, so remove it by hand when it is done"), row);
    }
  });

  await check("gatherFacts reads the same pull request and time as a run, and a clean worktree's row ignores a pull request", () => {
    const entry = { path: wt("fix/10-merged-pr"), branch: "fix/10-merged-pr", head: git(wt("fix/10-merged-pr"), "rev-parse", "HEAD"), detached: false, locked: null, prunable: null };
    const deps = { ...liveDeps, exec: (cmd, args, ...rest) => answer(cmd, args) ?? liveDeps.exec(cmd, args, ...rest) };
    const facts = gatherFacts(entry, { mainRoot, root: path.dirname(path.dirname(entry.path)), defaultBranches: new Set(["main"]), firstParent: new Set([entry.head]), processes: { ok: true, list: [] } }, deps);
    assert.deepEqual([facts.dirty, facts.closedPr?.number, facts.changedAt], [3, 20, Date.parse("2026-11-03T10:15:00Z")]);
    const clean = classify(entry, { ...facts, dirty: 0, headIdleMs: 60_000 });
    assert.equal(clean.remove, false, clean.reasons.join("; "));
    assert.match(clean.reasons.join("; "), /a fresh worktree a session may be working in/);
  });

  await check("each worktree kept for uncommitted changes is looked up once, also with commits of its own, and no other is", () => {
    assert.deepEqual(lookedUp.sort(), ["fix/3-other-name", "fix/4-tracked-dump", ...uncommitted].sort());
  });

  await check("--remove takes a worktree with a crash dump and one with a stale lock, says so, and leaves neither a record nor a branch that is on main", async () => {
    const dump = await apply("--remove", wt("fix/2-dump-named"));
    assert.equal(dump.status, 0, dump.out);
    assert.match(rowOf(dump.out, "fix/2-dump-named"), /^removed\s.*takes 1 crash dump with it \(grep\.exe\.stackdump\)/);
    assert.match(dump.out, /^removed\s+fix\/2-dump-named\s+every commit on it is on origin\/main/m);
    removedWholly("fix/2-dump-named", records.get("fix/2-dump-named"), false);
    const stale = await apply("--remove", wt("fix/6-stale-named"));
    assert.equal(stale.status, 0, stale.out);
    assert.match(rowOf(stale.out, "fix/6-stale-named"), /^removed\s.*releases the lock a killed `git worktree add` left 25\.\d h ago/);
    assert.match(stale.out, /^removed\s+fix\/6-stale-named\s+every commit on it is on origin\/main/m);
    removedWholly("fix/6-stale-named", records.get("fix/6-stale-named"), false);
  });

  await check("--remove refuses the other locks and changes", async () => {
    for (const [branch, why] of [
      ["fix/3-other-name", /has uncommitted changes \(1 file\)/],
      ["fix/4-tracked-dump", /has uncommitted changes \(2 files\)/],
      ["fix/7-young-lock", /is locked \(initializing\); nothing was touched/],
      ["fix/8-other-lock", /is locked \(initializing the bench\); nothing was touched/],
    ]) {
      const r = await apply("--remove", wt(branch));
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, why);
      assert.ok(fs.existsSync(wt(branch)) && isListed(branch), `${branch} was touched`);
    }
  });

  const renewed = "fix/15-renewed-lock";
  const renames = [];
  const renewing = {
    scan: (dir) => {
      if (dir === wt(renewed)) lock(renewed, "initializing", 0);
      return liveDeps.scan(dir);
    },
    rename: (from, to) => {
      renames.push(from);
      return liveDeps.rename(from, to);
    },
  };
  const untouched = () => {
    assert.ok(fs.existsSync(path.join(wt(renewed), "grep.exe.stackdump")), "the crash dump was deleted");
    assert.ok(fs.existsSync(lockFile(renewed)), "the lock was released");
    assert.ok(!renames.includes(wt(renewed)), "the worktree was renamed");
  };

  await check("--remove leaves a worktree whose lock was renewed while it was scanned", async () => {
    const r = await cleanup(["--apply", "--root", mainRoot, "--remove", wt(renewed)], renewing);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /15-renewed-lock: locked \(initializing\); nothing was touched/);
    untouched();
    lock(renewed, "initializing", 25 * HOUR);
  });

  await check("a stale lock that git does not release keeps the worktree", async () => {
    const exec = (cmd, args, ...rest) => (args[1] === "unlock" ? { status: 128, out: "", err: "fatal: no" } : answer(cmd, args) ?? liveDeps.exec(cmd, args, ...rest));
    const r = await cleanup(["--apply", "--root", mainRoot, "--remove", wt("fix/16-unlock-fails")], { exec });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /git worktree unlock failed \(fatal: no\)/);
    assert.ok(fs.existsSync(wt("fix/16-unlock-fails")) && isListed("fix/16-unlock-fails"));
  });

  await check("--apply keeps a worktree with a crash dump that cannot be deleted, and --remove refuses it", async () => {
    const removeFile = () => {
      throw Object.assign(new Error("held"), { code: "EPERM" });
    };
    const named = await cleanup(["--apply", "--root", mainRoot, "--remove", wt("fix/9-dump-held")], { removeFile });
    assert.equal(named.status, 1, named.out);
    assert.match(named.out, /its crash dump grep\.exe\.stackdump could not be deleted \(EPERM\)/);
    assert.ok(isListed("fix/9-dump-held"));
    const all = await cleanup(["--apply", "--root", mainRoot], { ...renewing, removeFile });
    assert.match(rowOf(all.out, renewed), /^kept\s.*changed since it was classified: locked \(initializing\); the tree is untouched/);
    untouched();
    assert.match(rowOf(all.out, "fix/9-dump-held"), /^kept\s.*its crash dump grep\.exe\.stackdump could not be deleted \(EPERM\)/);
    assert.ok(fs.existsSync(path.join(wt("fix/9-dump-held"), "grep.exe.stackdump")) && isListed("fix/9-dump-held"));
    removedWholly("fix/5-stale-lock", records.get("fix/5-stale-lock"), false);
  });

  await check("--apply removes the worktrees with crash dumps and their branches, and keeps the rest", async () => {
    const r = await apply();
    assert.equal(r.status, 0, r.out);
    for (const branch of ["fix/1-dump", "fix/9-dump-held"]) {
      assert.match(rowOf(r.out, branch), /^removed\s.*crash dump/);
      removedWholly(branch, records.get(branch), false);
    }
    for (const branch of ["fix/3-other-name", "fix/4-tracked-dump", "fix/7-young-lock", "fix/8-other-lock", renewed, ...uncommitted]) assert.ok(fs.existsSync(wt(branch)) && isListed(branch), `${branch} was removed`);
    assert.equal(fs.readFileSync(path.join(wt("fix/10-merged-pr"), "grep.exe.stackdump"), "utf8"), "dump\n");
  });

} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

if (failures) {
  console.log(`${failures} failed`);
  process.exitCode = 1;
}
