import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { liveDeps, main, removeJobDir } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { processIdentity } from "../../../../scripts/reviewer-slots.mjs";

const SCRIPT = fileURLToPath(new URL("../../../skills/clean-worktrees/clean-worktrees.mjs", import.meta.url));
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "apply-lock-")));
console.log(`Scratch repository: ${scratch}`);
const mainRoot = path.join(scratch, "impower");
const root = path.join(scratch, "impower.worktrees");
const temp = path.join(scratch, "temp");
const lockFile = path.join(mainRoot, ".git", "clean-worktrees.lock");
const env = {
  ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, IMPOWER_DRIVER_HOME: path.join(scratch, "driver"),
  GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid",
  GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main",
};
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const children = [];
const sleeper = () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { windowsHide: true, stdio: "ignore" });
  children.push(child);
  return child;
};
const stop = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once("exit", resolve);
  child.kill();
});
const lockRow = (digit, pid, start) => JSON.stringify({ token: `${digit.repeat(8)}-0000-4000-8000-000000000000`, pid, start, at: "2026-01-01T00:00:00.000Z", run: "--apply" });
const command = (...args) => {
  const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: mainRoot, env, windowsHide: true });
  children.push(child);
  const run = { child, out: "" };
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { run.out += chunk; });
  run.exit = new Promise((resolve) => child.once("close", resolve));
  return run;
};
const until = async (what, ready) => {
  const deadline = Date.now() + 60_000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, `never happened: ${what()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const holds = (text, part) => assert.ok(text.includes(part), `${JSON.stringify(part)} is not in:\n${text}`);
const lacks = (text, part) => assert.ok(!text.includes(part), `${JSON.stringify(part)} is in:\n${text}`);

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}\n  ${String(err.message).replaceAll("\n", "\n  ")}`);
  }
};

try {
  fs.mkdirSync(temp);
  git(scratch, "init", "-q", "--bare", "origin.git");
  git(scratch, "init", "-q", "impower");
  git(mainRoot, "remote", "add", "origin", path.join(scratch, "origin.git"));
  git(mainRoot, "commit", "-q", "--allow-empty", "-m", "initial");
  git(mainRoot, "push", "-q", "-u", "origin", "main");
  git(path.join(scratch, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
  git(mainRoot, "remote", "set-head", "origin", "--auto");
  const worktree = path.join(root, "fix", "1-merged");
  git(mainRoot, "worktree", "add", "-q", "-b", "fix/1-merged", worktree, "origin/main");
  git(worktree, "commit", "-q", "--allow-empty", "-m", "work");
  git(mainRoot, "merge", "-q", "--no-ff", "-m", "Merge fix/1-merged", "fix/1-merged");
  git(mainRoot, "push", "-q", "origin", "main");

  await check("a directory that disappears while job links are being read does not fail the removal", () => {
    const dir = path.join(scratch, "vanishing-job");
    const gone = path.join(dir, "node_modules", "pkg");
    const target = path.join(scratch, "link-target");
    fs.mkdirSync(gone, { recursive: true });
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "kept.txt"), "kept");
    fs.symlinkSync(target, path.join(dir, "zz-link"), "junction");
    const readdir = fs.readdirSync;
    let vanished = 0;
    try {
      fs.readdirSync = (p, ...rest) => {
        if (p === gone && !vanished++) fs.rmdirSync(gone);
        return readdir(p, ...rest);
      };
      assert.equal(removeJobDir(dir), 1);
    } finally {
      fs.readdirSync = readdir;
    }
    assert.equal(vanished, 1);
    assert.ok(!fs.existsSync(dir));
    assert.equal(fs.readFileSync(path.join(target, "kept.txt"), "utf8"), "kept");
  });

  await check("a second --apply waits for the live one, then removes what is left; a dry run reports the live one", async () => {
    const holder = sleeper();
    fs.writeFileSync(lockFile, lockRow("a", holder.pid, processIdentity(holder.pid).start));
    const log = path.join(mainRoot, ".git", "clean-worktrees.log");
    const leftover = path.join(root, "fix", "2-going");
    fs.mkdirSync(leftover);
    fs.writeFileSync(log, `${JSON.stringify({ at: "2026-01-01T00:00:01.000Z", decision: "removing", path: leftover, branch: "fix/2-going", worktree: true, why: "merged" })}\n`);
    const live = `the --apply run of pid ${holder.pid}`;
    const second = command("--apply", "--root", mainRoot);
    await until(() => second.out, () => second.out.includes(live) || second.out.includes("fetching origin"));
    holds(second.out, live);
    const dry = command();
    assert.equal(await dry.exit, 0, dry.out);
    holds(dry.out, `${live}, started 2026-01-01T00:00:00.000Z, is removing things now`);
    holds(dry.out, `${live} is removing it now (merged)`);
    lacks(dry.out, "when that run stopped");
    assert.ok(fs.existsSync(worktree), "the waiting run removed a worktree");
    lacks(second.out, "fetching origin");
    await stop(holder);
    assert.equal(await second.exit, 0, second.out);
    holds(second.out, "that run has ended; starting this one");
    assert.ok(!fs.existsSync(worktree), second.out);
    holds(second.out, "when that run stopped");
    assert.deepEqual(fs.readdirSync(path.dirname(lockFile)).filter((name) => name.startsWith("clean-worktrees.lock")), []);
  });

  await check("--apply releases its lock when the run throws, and --remove takes it too", async () => {
    const seen = [];
    const deps = {
      ...liveDeps, cwd: () => mainRoot, log: () => {},
      lockApply: async () => { seen.push("lock"); return { release: () => seen.push("release") }; },
      processes: () => { seen.push("work"); throw new Error("no process list"); },
    };
    await assert.rejects(main(["--apply", "--root", mainRoot], deps), /no process list/);
    await assert.rejects(main(["--apply", "--root", mainRoot, "--remove", path.join(root, "x")], deps), /no process list/);
    assert.deepEqual(seen, ["lock", "work", "release", "lock", "work", "release"]);
  });

  const { lockApply, runningApply } = await import("../../../skills/clean-worktrees/apply-lock.mjs");
  const quick = { waitMs: 150, pollMs: 20 };

  await check("a wait that runs out refuses, names the holder and leaves its lock", async () => {
    const row = lockRow("b", process.pid, processIdentity(process.pid).start);
    fs.writeFileSync(lockFile, row);
    const lines = [];
    const got = await lockApply(mainRoot, "--apply", (line) => lines.push(line), quick);
    holds(got.refused, `the --apply run of pid ${process.pid}, started 2026-01-01T00:00:00.000Z is still removing things`);
    holds(got.refused, "nothing was touched");
    assert.equal(lines.length, 1);
    assert.equal(fs.readFileSync(lockFile, "utf8"), row);
    fs.unlinkSync(lockFile);
  });

  await check("a lock whose pid now belongs to another process is taken over", async () => {
    fs.writeFileSync(lockFile, lockRow("c", process.pid, "another start"));
    assert.equal(runningApply(mainRoot), null);
    const got = await lockApply(mainRoot, "--apply", () => {}, quick);
    assert.equal(runningApply(mainRoot).pid, process.pid);
    got.release();
    assert.ok(!fs.existsSync(lockFile));
  });

  await check("a start identity that cannot be read counts as a live run", async () => {
    fs.writeFileSync(lockFile, lockRow("d", process.pid, "another start"));
    const got = await lockApply(mainRoot, "--apply", () => {}, { ...quick, identify: () => { throw new Error("unreadable"); } });
    assert.ok(got.refused);
    fs.unlinkSync(lockFile);
  });

  await check("a lock that names no process is kept and named for a person", async () => {
    fs.writeFileSync(lockFile, "{half");
    const got = await lockApply(mainRoot, "--apply", () => {}, quick);
    holds(got.refused, `delete ${lockFile} once no clean-worktrees run is alive`);
    assert.equal(fs.readFileSync(lockFile, "utf8"), "{half");
    fs.unlinkSync(lockFile);
  });

  await check("release leaves a lock another run holds", async () => {
    const got = await lockApply(mainRoot, "--apply", () => {}, quick);
    const row = lockRow("e", process.pid, null);
    fs.writeFileSync(lockFile, row);
    got.release();
    assert.equal(fs.readFileSync(lockFile, "utf8"), row);
    fs.unlinkSync(lockFile);
  });

  await check("of several runs that find one stale lock, one at a time holds it", async () => {
    const dead = sleeper();
    const start = processIdentity(dead.pid).start;
    await stop(dead);
    fs.writeFileSync(lockFile, lockRow("f", dead.pid, start));
    const module = new URL("../../../skills/clean-worktrees/apply-lock.mjs", import.meta.url).href;
    const code = `import fs from "node:fs"; import { lockApply } from ${JSON.stringify(module)};
      const [main, inside] = process.argv.slice(1);
      const got = await lockApply(main, "--apply", () => {}, { waitMs: 60000, pollMs: 20 });
      if (got.refused) throw new Error(got.refused);
      fs.mkdirSync(inside); await new Promise((r) => setTimeout(r, 100)); fs.rmdirSync(inside); got.release();`;
    const runs = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", code, mainRoot, path.join(scratch, "inside")], { windowsHide: true });
      children.push(child);
      let err = "";
      child.stderr.on("data", (chunk) => { err += chunk; });
      child.once("close", (status) => resolve({ status, err }));
    })));
    for (const run of runs) assert.equal(run.status, 0, run.err);
    assert.ok(!fs.existsSync(lockFile));
  });
} finally {
  for (const child of children) await stop(child);
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failures ? `${failures} FAILED` : "all passed");
process.exitCode = failures ? 1 : 0;
