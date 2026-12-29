#!/usr/bin/env node
// agent-tooling-timeout-ms: 300000

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOG_NAME, liveDeps, main, readLogRows } from "../../../skills/clean-worktrees/clean-worktrees.mjs";

const WIN = process.platform === "win32";
const DAY = 86_400_000;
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

async function withRepo(label, body) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "clean-job-folders-")));
  console.log(`Scratch repository for ${label}: ${base}`);
  const mine = path.join(base, "mine");
  const temp = path.join(base, "temp");
  fs.mkdirSync(temp);
  const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
    return r.stdout.trim();
  };
  const world = { processes: [], over: {} };
  const run = async (...argv) => {
    const lines = [];
    const gh = () => ({ status: 0, out: "open issue", err: "" });
    const deps = {
      ...liveDeps,
      tmpdir: () => temp,
      driverHome: () => path.join(base, "driver"),
      reviewerSlotRoot: () => path.join(base, "slots"),
      cwd: () => mine,
      processes: () => ({ ok: true, list: world.processes }),
      exec: (cmd, ...rest) => (cmd === "gh" ? gh() : liveDeps.exec(cmd, ...rest)),
      execAsync: async (cmd, ...rest) => (cmd === "gh" ? gh() : liveDeps.execAsync(cmd, ...rest)),
      log: (...a) => lines.push(a.join(" ")),
      ...world.over,
    };
    try {
      const status = await main(argv, deps);
      return { status, out: lines.join("\n") };
    } catch (err) {
      return { status: 1, out: `${lines.join("\n")}\nERROR: ${err.message}` };
    }
  };
  const write = (file, ageMs = 0) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "log\n");
    const at = new Date(Date.now() - ageMs);
    fs.utimesSync(file, at, at);
    return file;
  };
  const apply = () => run("--apply", "--root", mine);
  const removeByName = (dir) => run("--apply", "--root", mine, "--remove", dir);
  try {
    git(base, "init", "-q", "--bare", "origin.git");
    git(base, "init", "-q", "mine");
    git(mine, "remote", "add", "origin", path.join(base, "origin.git"));
    git(mine, "commit", "-q", "--allow-empty", "-m", "one");
    git(mine, "push", "-q", "-u", "origin", "main");
    git(path.join(base, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
    git(mine, "remote", "set-head", "origin", "--auto");
    await body({ base, mine, git, run, apply, removeByName, write, world, review: `${mine}.review-jobs`, filer: `${mine}.filer-jobs`, root: `${mine}.worktrees` });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const rowOf = (out, name) => out.split(/\r?\n/).find((l) => l.split(/\s+/)[1] === name) ?? "";
const owner = (dir, record) => fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(record));

await check("a loose file in either job folder is listed with its size and reason, and goes once it is over a day old and no process names it", () => withRepo("loose job files", async ({ mine, run, apply, write, world, review, filer }) => {
  const named = [];
  for (const [folder, tag] of [[review, "review"], [filer, "filer"]]) {
    write(path.join(folder, `${tag}-old.md`), 30 * DAY);
    write(path.join(folder, `${tag}-young.md`));
    named.push(write(path.join(folder, `${tag}-named.md`), 30 * DAY));
    write(path.join(folder, `${tag}-dir`, `${tag}-inside.md`), 30 * DAY);
  }
  world.processes = named.map((file, i) => ({ pid: 77 + i, ppid: 1, name: "node", cmd: `node run.mjs ${file}`, age: 60 }));
  for (const [argv, gone, kept] of [[[], "remove", "keep"], [["--apply", "--root", mine], "removed", "kept"]]) {
    const { status, out } = argv.length ? await apply() : await run();
    assert.equal(status, 0, out);
    for (const [folder, tag] of [[review, "review"], [filer, "filer"]]) {
      const old = rowOf(out, `${tag}-old.md`);
      assert.ok(old.startsWith(`${gone} `) && old.includes("  4 B  ") && old.includes(`a file directly under the ${tag} job folder`) && old.includes("last written 720."), `${tag}-old.md is not listed as going:\n${out}`);
      assert.equal(fs.existsSync(path.join(folder, `${tag}-old.md`)), !argv.length, `${tag}-old.md after ${argv.join(" ") || "the dry run"}`);
      for (const [name, why] of [[`${tag}-young.md`, "under the 24.0 h threshold"], [`${tag}-named.md`, "on the command line of pid"]]) {
        const row = rowOf(out, name);
        assert.ok(row.startsWith(`${kept} `) && row.includes("  4 B  ") && row.includes(why), `${name} is not listed as staying:\n${out}`);
        assert.ok(fs.existsSync(path.join(folder, name)), `${name} is gone`);
      }
      assert.ok(fs.existsSync(path.join(folder, `${tag}-dir`, `${tag}-inside.md`)), "a file inside a directory is gone");
    }
    assert.ok(!out.includes("inside.md"), `a file inside a directory is listed as a loose file:\n${out}`);
  }
  const logged = readLogRows(fs.readFileSync(path.join(mine, ".git", LOG_NAME), "utf8")).filter((r) => r.decision === "removed").map((r) => path.basename(r.path));
  assert.deepEqual(logged.sort(), ["filer-old.md", "review-old.md"]);
}));

await check("the loose files of a job folder that is a worktree or lies in one stay", () => withRepo("job folders in worktrees", async ({ base, git, mine, run, apply, write, review, filer }) => {
  git(mine, "worktree", "add", "-q", "--detach", review, "origin/main");
  const other = path.join(base, "other");
  git(mine, "worktree", "add", "-q", "--detach", other, "origin/main");
  fs.mkdirSync(path.join(other, "jobs"));
  fs.symlinkSync(path.join(other, "jobs"), filer, WIN ? "junction" : "dir");
  const files = [write(path.join(review, "review-work.txt"), 30 * DAY), write(path.join(filer, "filer-work.txt"), 30 * DAY)];
  for (const [{ out }, word] of [[await run(), "keep"], [await apply(), "kept"]]) for (const file of files) {
    const row = rowOf(out, path.basename(file));
    assert.ok(row.startsWith(`${word} `) && row.includes("cannot be cleaned"), `${path.basename(file)}:\n${out}`);
    assert.ok(fs.existsSync(file), `${file} is gone`);
  }
}));

await check("--remove takes a directory the job rules do not recognise, which its row names, and unlinks its links without following them", () => withRepo("unrecognised job directories", async ({ base, run, apply, removeByName, write, review, filer }) => {
  const target = path.dirname(write(path.join(base, "elsewhere", "kept.txt")));
  const dirs = [path.join(review, "issue-1590"), path.join(review, "pr-967-base"), path.join(review, "test-1688-live"), path.join(filer, "job-bare"), path.join(review, "left.removing")];
  for (const dir of dirs) write(path.join(dir, "inner", "draft.md"), 60 * DAY);
  fs.symlinkSync(path.join(dirs[0], "inner"), path.join(dirs[0], "link"), WIN ? "junction" : "dir");
  const { out } = await run();
  for (const dir of dirs) {
    const row = rowOf(out, path.basename(dir));
    assert.ok(row.startsWith("keep ") && row.includes("`--apply --root <main> --remove <path>` removes it by name") && !row.includes("left for a person"), `the row of ${path.basename(dir)} does not name the command:\n${out}`);
  }
  await apply();
  for (const dir of dirs) assert.ok(fs.existsSync(dir), `the full run removed ${dir}`);
  fs.symlinkSync(target, path.join(dirs[1], "out"), WIN ? "junction" : "dir");
  const out1 = await removeByName(dirs[1]);
  assert.match(out1.out, /1 link inside it points outside it .*nothing was touched/);
  assert.ok(fs.existsSync(path.join(dirs[1], "inner", "draft.md")), "a refused removal touched the directory");
  fs.unlinkSync(path.join(dirs[1], "out"));
  for (const dir of dirs) {
    const r = await removeByName(dir);
    assert.equal(r.status, 0, `${path.basename(dir)}: ${r.out}`);
    assert.match(r.out, /^removed\s/m);
    assert.ok(!fs.existsSync(dir), `${dir} is still there`);
  }
  assert.ok(fs.existsSync(path.join(target, "kept.txt")), "a link was followed");
  assert.ok(fs.existsSync(review) && fs.existsSync(filer), "a job folder went with its last directory");
}));

await check("--remove refuses a recognised job directory, one it cannot read as unrecognised, the job folders and anything deeper", () => withRepo("recognised job directories", async ({ base, removeByName, write, world, review, filer }) => {
  const pr = path.join(review, "pr-12");
  const test = path.join(review, "test-journalled");
  const nested = path.join(review, "issue-1", "deeper");
  const filed = path.join(filer, "job-owned");
  const deepFiled = path.join(filer, "job-bare", "leftovers");
  for (const dir of [pr, test, nested, filed, deepFiled]) write(path.join(dir, "notes.md"), 60 * DAY);
  write(path.join(test, "round-1", "owner.jsonl"));
  owner(filed, { version: 2, state: "removed", tree: path.join(base, "gone") });
  const refusals = [pr, test, nested, filed, deepFiled, review, filer];
  if (WIN) refusals.push(path.join(review, "PR-12"));
  const alias = path.join(`${base}`, "mine.worktrees", "alias");
  fs.mkdirSync(path.dirname(alias));
  fs.symlinkSync(path.join(review, "issue-1"), alias, WIN ? "junction" : "dir");
  const toPr = path.join(review, "looks-new");
  fs.symlinkSync(pr, toPr, WIN ? "junction" : "dir");
  for (const dir of [...refusals, alias, toPr]) {
    const r = await removeByName(dir);
    assert.equal(r.status, 1, `${dir} was accepted: ${r.out}`);
    assert.match(r.out, /ERROR: .*where it goes with its job; nothing was touched/, dir);
  }
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  world.over = { lstat: (p) => { if (path.basename(p) === "owner.json") throw denied; return liveDeps.lstat(p); } };
  assert.match((await removeByName(path.join(filer, "job-bare"))).out, /ERROR: .*nothing was touched/);
  for (const dir of [pr, test, nested, filed, deepFiled]) assert.ok(fs.existsSync(path.join(dir, "notes.md")), `${dir} was touched`);
}));

await check("--remove refuses an unrecognised job directory that is or holds a worktree or a checkout, or that a process names", () => withRepo("held job directories", async ({ mine, git, removeByName, write, world, review, filer }) => {
  const holder = path.join(review, "issue-1");
  git(mine, "worktree", "add", "-q", "--detach", path.join(holder, "tree"), "origin/main");
  const self = path.join(review, "issue-2");
  git(mine, "worktree", "add", "-q", "--detach", self, "origin/main");
  const clone = path.join(filer, "job-clone");
  git(mine, "clone", "-q", path.join(mine, "..", "origin.git"), path.join(clone, "src"));
  const used = path.dirname(write(path.join(review, "issue-3", "draft.md")));
  world.processes = [{ pid: 77, ppid: 1, name: "node", cmd: `node run.mjs ${path.join(used, "draft.md")}`, age: 60 }];
  for (const [dir, why] of [[holder, /holds another worktree/], [self, /where it goes with its job/], [clone, /it holds a \.git at/], [used, /on the command line of pid 77/]]) {
    const keep = write(path.join(dir, "unsaved.txt"));
    const r = await removeByName(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, why);
    assert.ok(fs.existsSync(keep), `${dir} was touched`);
  }
}));

await check("--remove refuses a job directory that became a recognised one while it was checked", () => withRepo("a job that started", async ({ removeByName, write, world, filer }) => {
  const dir = path.dirname(write(path.join(filer, "job-starting", "notes.md")));
  world.over = { scan: async (p) => { owner(dir, { version: 2, state: "active", tree: dir }); return liveDeps.scan(p); } };
  const r = await removeByName(dir);
  assert.match(r.out, /ERROR: .*where it goes with its job; nothing was touched/);
  assert.ok(fs.existsSync(path.join(dir, "notes.md")), "the job was touched");
}));

await check("a type folder whose last worktree went while a file in it was young goes once that file is old, and one the log knows no removed worktree of stays", () => withRepo("emptied type folders", async ({ mine, git, run, apply, removeByName, write, world, root }) => {
  for (const type of ["fix", "docs", "perf", "test"]) {
    const tree = path.join(root, type, `1-${type}`);
    git(mine, "worktree", "add", "-q", "-b", `${type}/1-${type}`, tree, "origin/main");
    write(path.join(root, type, "run.log"));
    const r = await removeByName(tree);
    assert.equal(r.status, 0, r.out);
  }
  fs.unlinkSync(path.join(root, "docs", "run.log"));
  write(path.join(root, "test", "husk", "inside.md"), 30 * DAY);
  write(path.join(root, "manual", "run.log"), 30 * DAY);
  const label = (...parts) => path.join(...parts);
  let r = await apply();
  assert.match(rowOf(r.out, label("fix", "run.log")), /^kept .*under the 24\.0 h threshold/, r.out);
  assert.ok(!fs.existsSync(path.join(root, "docs")), `the emptied type folder is still there:\n${r.out}`);
  for (const type of ["fix", "perf", "test"]) write(path.join(root, type, "run.log"), 2 * DAY);
  world.processes = [{ pid: 77, ppid: 1, name: "node", cmd: `node run.mjs ${path.join(root, "perf", "run.log")}`, age: 60 }];
  r = await run();
  assert.match(rowOf(r.out, label("fix", "run.log")), /^remove .* 4 B /, r.out);
  assert.ok(fs.existsSync(path.join(root, "fix", "run.log")), "the dry run removed a file");
  const dead = path.join(root, "fix", "2-dead");
  git(mine, "worktree", "add", "-q", "--detach", dead, "origin/main");
  fs.rmSync(dead, { recursive: true });
  r = await apply();
  assert.equal(r.status, 0, r.out);
  assert.match(rowOf(r.out, label("fix", "run.log")), /^removed .*removed the empty fix/, r.out);
  assert.ok(!fs.existsSync(path.join(root, "fix")), "the type folder is still there");
  assert.match(rowOf(r.out, label("perf", "run.log")), /^kept .*on the command line of pid 77/, r.out);
  assert.match(rowOf(r.out, label("mine.worktrees", "test", "husk")), /^kept .*not a registered worktree/, r.out);
  assert.ok(!fs.existsSync(path.join(root, "test", "run.log")) && fs.existsSync(path.join(root, "test", "husk", "inside.md")), r.out);
  assert.match(rowOf(r.out, label("mine.worktrees", "manual")), /^kept .*not a registered worktree/, r.out);
  assert.ok(fs.existsSync(path.join(root, "manual", "run.log")), "a folder with no removed worktree lost its file");
}));

await check("when the fetch fails the dry run lists loose files and unrecognised directories, --apply touches neither and --remove still takes the directory", () => withRepo("failed fetch", async ({ base, mine, git, run, apply, removeByName, write, review, filer, root }) => {
  const tree = path.join(root, "fix", "1-fix");
  git(mine, "worktree", "add", "-q", "-b", "fix/1-fix", tree, "origin/main");
  write(path.join(root, "fix", "run.log"));
  assert.equal((await removeByName(tree)).status, 0);
  const files = [path.join(root, "fix", "run.log"), path.join(review, "review-old.md"), path.join(filer, "filer-old.md")].map((file) => write(file, 30 * DAY));
  const dir = path.dirname(write(path.join(review, "issue-1", "draft.md"), 30 * DAY));
  git(mine, "remote", "set-url", "origin", path.join(base, "gone.git"));
  const dry = await run();
  assert.equal(dry.status, 0, dry.out);
  assert.match(dry.out, /git fetch --prune origin failed/);
  for (const name of [path.join("fix", "run.log"), "review-old.md", "filer-old.md"]) assert.match(rowOf(dry.out, name), /^remove /, dry.out);
  assert.match(rowOf(dry.out, "issue-1"), /^keep .*removes it by name/, dry.out);
  const refused = await apply();
  assert.equal(refused.status, 1, refused.out);
  assert.match(refused.out, /ERROR: git fetch --prune origin failed [^]*nothing was removed/);
  for (const file of [...files, dir]) assert.ok(fs.existsSync(file), `${file} is gone`);
  const named = await removeByName(dir);
  assert.equal(named.status, 0, named.out);
  assert.ok(!fs.existsSync(dir), "the named directory is still there");
}));

await check("a directory that was itself a worktree, holds a .git or holds a link is no emptied type folder", () => withRepo("not type folders", async ({ mine, git, apply, write, root }) => {
  const rows = [];
  const removed = (...parts) => rows.push(JSON.stringify({ at: "2026-12-01T00:00:00.000Z", decision: "removed", path: path.join(root, ...parts), worktree: true, why: "fixture" }));
  removed("was-a-tree");
  removed("was-a-tree", "inner");
  removed("cloned", "1-x");
  removed("linked", "1-x");
  fs.writeFileSync(path.join(mine, ".git", LOG_NAME), `${rows.join("\n")}\n`);
  git(mine, "clone", "-q", path.join(mine, "..", "origin.git"), path.join(root, "cloned"));
  const files = ["was-a-tree", "cloned", "linked"].map((name) => write(path.join(root, name, "work.txt"), 30 * DAY));
  fs.symlinkSync(path.join(root, "was-a-tree"), path.join(root, "linked", "link"), WIN ? "junction" : "dir");
  const { out } = await apply();
  for (const file of files) {
    assert.match(rowOf(out, path.join("mine.worktrees", path.basename(path.dirname(file)))), /^kept .*not a registered worktree/, out);
    assert.ok(fs.existsSync(file), `${file} is gone`);
  }
}));

if (failures) {
  console.log(`${failures} failing`);
  process.exit(1);
}
console.log("all passing");
