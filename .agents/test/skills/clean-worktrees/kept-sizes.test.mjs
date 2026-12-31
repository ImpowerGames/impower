import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { liveDeps, main } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { jobRootOf } from "../../../scripts/review-job-root.mjs";

const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "kept-sizes-")));
console.log(`Scratch repository: ${scratch}`);
const mainRoot = path.join(scratch, "impower");
const jobRoot = jobRootOf(mainRoot);
const wt = (branch) => path.join(scratch, "impower.worktrees", ...branch.split("/"));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const KB = 1024;
const kept = ["fix/1-open", "fix/2-linked", "fix/3-open"];
const branches = [...kept, "fix/4-merged"];

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

const run = async (argv, { measure = liveDeps.measure, processes = () => [] } = {}) => {
  const lines = [];
  const events = [];
  const at = { ms: 0 };
  const answer = (cmd, ...args) => (cmd === "gh" ? { status: 1, out: "", err: "no GitHub in this check" } : liveDeps.exec(cmd, ...args));
  const deps = {
    ...liveDeps,
    cwd: () => mainRoot,
    clock: () => at.ms,
    tmpdir: () => path.join(scratch, "temp"),
    driverHome: () => path.join(scratch, "driver"),
    reviewerSlotRoot: () => path.join(scratch, "slots"),
    processes: () => {
      events.push({ listed: true });
      return { ok: true, list: processes(events) };
    },
    exec: answer,
    execAsync: async (...args) => answer(...args),
    pidAlive: () => false,
    log: (...a) => lines.push(a.join(" ")),
    measure: async (dir, ms) => {
      events.push({ measured: dir, ms });
      return measure(dir, ms, at);
    },
    rename: (from, to) => {
      events.push({ renamed: from });
      return liveDeps.rename(from, to);
    },
  };
  const status = await main(argv, deps);
  const row = (name) => lines.find((l) => /^(keep|kept|remove|removed|failed)\s/.test(l) && l.split(/\s+/)[1].endsWith(path.join(...name.split("/")))) ?? `(no row for ${name} in:\n${lines.join("\n")})`;
  return { status, out: lines.join("\n"), row, events };
};
const fill = (file, bytes) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x".repeat(bytes));
};
const link = (target, at) => fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");

try {
  git(scratch, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(scratch, "clone", "-q", path.join(scratch, "origin.git"), "impower");
  for (const [key, value] of [["user.name", "check"], ["user.email", "check@example.invalid"], ["commit.gpgsign", "false"]]) git(mainRoot, "config", key, value);
  git(mainRoot, "checkout", "-q", "-B", "main");
  fs.writeFileSync(path.join(mainRoot, ".gitignore"), "node_modules/\n");
  git(mainRoot, "add", ".gitignore");
  git(mainRoot, "commit", "-q", "-m", "base");
  for (const [i, branch] of branches.entries()) {
    git(mainRoot, "worktree", "add", "-q", "-b", branch, wt(branch), "main");
    git(wt(branch), "commit", "-q", "--allow-empty", "-m", branch);
    if (!kept.includes(branch)) git(mainRoot, "merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch);
    fill(path.join(wt(branch), "node_modules", "a.bin"), (i + 1) * KB * KB);
  }
  git(mainRoot, "push", "-q", "origin", "main");
  git(mainRoot, "remote", "set-head", "origin", "main");
  fill(path.join(scratch, "elsewhere", "big.bin"), 40 * KB * KB);
  link(path.join(scratch, "elsewhere"), path.join(wt("fix/2-linked"), "node_modules", "out"));
  fill(path.join(jobRoot, "test-done", "data.bin"), 3 * KB * KB);
  fs.writeFileSync(path.join(jobRoot, "test-done", "owner.jsonl"), `${JSON.stringify({ event: "test-owner", pid: 9001 })}\n`);
  fill(path.join(jobRoot, "test-unread", "data.bin"), 5 * KB * KB);
  fs.writeFileSync(path.join(jobRoot, "test-unread", "stream.jsonl"), '{"event":"runn');
  link(path.join(scratch, "elsewhere"), path.join(jobRoot, "test-unread", "out"));

  await check("a full dry run prints the size of each kept worktree and each review job, following no link", async () => {
    const r = await run([]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.row("fix/1-open"), /^keep .* 1\.0 MB +1 commit not on origin\/main/);
    assert.match(r.row("fix/2-linked"), /^keep .* 2\.0 MB +1 commit not on origin\/main/);
    assert.match(r.row("fix/3-open"), /^keep .* 3\.0 MB +1 commit not on origin\/main/);
    assert.match(r.row("test-unread"), /^keep +test-unread  5\.0 MB +the journal stream\.jsonl could not be read in full$/);
    assert.match(r.row("test-done"), /^remove +test-done  3\.0 MB +a test's scratch directory/);
    assert.match(r.out, /2 job directories: 1 to remove \(3\.0 MB\), 1 kept\./);
    assert.doesNotMatch(r.out, /not read/);
    assert.ok(!r.events.some((e) => e.measured === mainRoot), "the main checkout was sized");
  });

  await check("--worktrees measures nothing and prints no size", async () => {
    const r = await run(["--worktrees"]);
    assert.equal(r.status, 0, r.out);
    assert.ok(!r.events.some((e) => e.measured), JSON.stringify(r.events));
    assert.match(r.row("fix/1-open"), /^keep +\S+ +fix\/1-open +1 commit not on origin\/main/);
    assert.doesNotMatch(r.out, /\d MB|not read/);
  });

  await check("when a budget runs out the run finishes, judges everything and says which sizes it did not read", async () => {
    const measure = (dir, ms, at) => {
      if (dir === wt("fix/1-open")) return { bytes: 7 * KB, unreadable: [] };
      at.ms += ms;
      return null;
    };
    const r = await run([], { measure });
    assert.equal(r.status, 0, r.out);
    assert.match(r.row("fix/1-open"), / 7\.0 KB +1 commit/);
    for (const branch of ["fix/2-linked", "fix/3-open"]) assert.match(r.row(branch), /^keep .* not read +1 commit not on origin\/main.*; size not read: the 120 s this run gives to the sizes of kept worktrees ran out$/);
    assert.match(r.row("fix/4-merged"), /^remove .* 4\.0 MB +merged into origin\/main/);
    assert.match(r.row("test-unread"), /^keep +test-unread  not read +the journal .*; size not read: the 30 s this run gives to the sizes of review job directories ran out$/);
    assert.match(r.row("test-done"), /^remove +test-done  not read .*; size not read: the 30 s /);
    assert.match(r.out, /1 to remove \(4\.0 MB\), 3 kept/);
    assert.match(r.out, /2 job directories: 1 to remove \(0 B, without 1 whose size was not read\), 1 kept\./);
    const given = r.events.filter((e) => e.measured);
    assert.ok(given.length && given.every((e) => e.ms > 0 && e.ms <= (e.measured.startsWith(jobRoot) ? 30_000 : 120_000)), JSON.stringify(given));
  });

  await check("a size that could not be read, or only in part, says so on its row", async () => {
    const measure = async (dir) => {
      if (dir === wt("fix/1-open")) throw new Error("the walk failed");
      if (dir === wt("fix/2-linked")) return { bytes: 0, unreadable: [`${dir}: EPERM`] };
      return { bytes: 9 * KB, unreadable: [`${path.join(dir, "locked")}: EPERM`] };
    };
    const r = await run([], { measure });
    assert.match(r.row("fix/1-open"), / not read .*; size not read: the walk failed$/);
    assert.match(r.row("fix/2-linked"), / not read .*; size not read: it could not be read \(EPERM\)$/);
    assert.match(r.row("fix/3-open"), / 9\.0 KB .*; 1 directory or link inside it could not be read, so its size is partial$/);
  });

  await check("a measurement is stopped when its time is up", async () => {
    assert.equal(await liveDeps.measure(wt("fix/3-open"), 1), null);
  });

  await check("--apply prints the same sizes, and sizes no kept worktree until the removals are done", async () => {
    const r = await run(["--apply", "--root", mainRoot]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.row("fix/4-merged"), /^removed .* 4\.0 MB /);
    assert.match(r.row("fix/2-linked"), /^kept .* 2\.0 MB +1 commit/);
    assert.match(r.row("test-unread"), /^kept +test-unread  5\.0 MB /);
    assert.match(r.row("test-done"), /^removed +test-done  3\.0 MB /);
    assert.match(r.out, /2 job directories: 1 removable \(3\.0 MB\), 1 kept\./);
    assert.ok(!fs.existsSync(wt("fix/4-merged")) && !fs.existsSync(path.join(jobRoot, "test-done")), "a removable directory is still there");
    const lastRename = r.events.findLastIndex((e) => e.renamed);
    assert.ok(lastRename >= 0 && lastRename < r.events.findIndex((e) => e.measured), JSON.stringify(r.events));
    const sizesOf = (jobs) => r.events.flatMap((e, i) => (e.measured && e.measured.startsWith(jobRoot) === jobs ? [i] : []));
    assert.ok(r.events.some((e, i) => e.listed && i > Math.max(...sizesOf(false)) && i < Math.min(...sizesOf(true))), "the processes were not listed again between the sizes and the other locations");
    assert.ok(fs.existsSync(path.join(scratch, "elsewhere", "big.bin")), "a link's target was deleted");
  });

  await check("a process that starts while the review job sizes are read keeps the job directory it names under --apply", async () => {
    const job = path.join(jobRoot, "test-late");
    fill(path.join(job, "data.bin"), KB);
    fs.writeFileSync(path.join(job, "owner.jsonl"), `${JSON.stringify({ event: "test-owner", pid: 9001 })}\n`);
    const processes = (events) => (events.some((e) => e.measured === job) ? [{ pid: 777, ppid: 1, name: "node.exe", cmd: `node probe.mjs "${job}"` }] : []);
    const r = await run(["--apply", "--root", mainRoot], { processes });
    assert.match(r.row("test-late"), /^kept +test-late  1\.0 KB +its path is on the command line of pid 777 \(node\.exe\)$/);
    assert.ok(fs.existsSync(job), "the job directory a process names was removed");
  });

  await check("a kept worktree that goes away while its size is read is still waited for", async () => {
    let ended = false;
    const gone = wt("fix/3-open");
    const measure = async (dir) => {
      if (dir !== gone) return { bytes: KB, unreadable: [] };
      fs.renameSync(gone, `${gone}-away`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      ended = true;
      return { bytes: 0, unreadable: [`${dir}: ENOENT`] };
    };
    const r = await run([], { measure });
    assert.ok(ended, "the run went on before the measurement ended");
    assert.match(r.row("fix/3-open"), / not read .*; size not read: it could not be read \(ENOENT\)$/);
    fs.renameSync(`${gone}-away`, gone);
  });
} finally {
  liveDeps.unlinkLinks(scratch);
  fs.rmSync(scratch, { recursive: true, force: true });
}

if (failures) {
  console.log(`${failures} failing`);
  process.exit(1);
}
console.log("all passing");
