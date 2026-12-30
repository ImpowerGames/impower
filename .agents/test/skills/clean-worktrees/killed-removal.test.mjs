import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOG_NAME, liveDeps, main, readLogRows, strandedBranches } from "../../../skills/clean-worktrees/clean-worktrees.mjs";

const SELF = fileURLToPath(import.meta.url);
const STATES = ["git-gone", "git-kept", "record-gone", "both-gone"];
const STOPS = ["an error", "a success", "an unread list"];

function depsOf(base, over = {}) {
  const repo = path.join(base, "repo");
  const gh = () => ({ status: 1, out: "", err: "gh: not signed in" });
  return {
    ...liveDeps,
    cwd: () => repo,
    tmpdir: () => path.join(base, "temp"),
    reviewerSlotRoot: () => path.join(base, "slots"),
    driverHome: () => path.join(base, "driver"),
    suiteRoot: path.join(base, "suites"),
    processes: () => ({ ok: true, list: [] }),
    lockApply: async () => ({ release: () => {} }),
    runningApply: () => null,
    exec: (cmd, args, ...rest) => (cmd === "gh" ? gh() : liveDeps.exec(cmd, args, ...rest)),
    execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh() : liveDeps.execAsync(cmd, args, ...rest)),
    log: () => {},
    ...over,
  };
}

function leaveHalf(tree, record, state) {
  if (["git-gone", "both-gone"].includes(state)) fs.unlinkSync(path.join(tree, ".git"));
  for (const name of [".gitignore", "a.txt", path.join("sub", "c.txt")]) fs.unlinkSync(path.join(tree, name));
  if (["record-gone", "both-gone"].includes(state)) fs.rmSync(record, { recursive: true });
}

if (process.argv[2] === "--killed-run") {
  const { base, tree, record, state, argv } = JSON.parse(process.argv[3]);
  const deps = depsOf(base);
  await main(argv, {
    ...deps,
    exec: (cmd, args, ...rest) => {
      if (cmd === "git" && args.includes("worktree") && args.includes("remove")) {
        leaveHalf(tree, record, state);
        process.exit(137);
      }
      return deps.exec(cmd, args, ...rest);
    },
  });
  process.exit(0);
}

if (!process.argv[2]) {
  const groups = await Promise.all([...STATES, ...STOPS.map((stop) => `part-way, ${stop}`), "a dry run", "the worktrees-only"].map((group) => new Promise((resolve) => {
    const child = spawn(process.execPath, [SELF, group], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { out += chunk; });
    child.once("close", (status) => resolve({ group, status, out }));
  })));
  for (const { out } of groups) process.stdout.write(out);
  const failing = groups.filter(({ status, out }) => status !== 0 || !out.includes("PASS: "));
  console.log(failing.length ? `failing: ${failing.map(({ group }) => group).join(", ")}` : "all groups passing");
  process.exit(failing.length ? 1 : 0);
}

const failures = [];
const wanted = process.argv[2];
async function check(name, body) {
  if (!name.startsWith(wanted)) return;
  try {
    await body();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL: ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
  }
}

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "killed-removal-")));
console.log(`Scratch repositories: ${root}`);
const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.autocrlf", GIT_CONFIG_VALUE_1: "false" };
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};

let made = 0;
function fixture() {
  const base = path.join(root, String(++made));
  const repo = path.join(base, "repo");
  fs.mkdirSync(path.join(base, "temp"), { recursive: true });
  git(base, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(base, "init", "-q", "-b", "main", "repo");
  git(repo, "remote", "add", "origin", path.join(base, "origin.git"));
  fs.mkdirSync(path.join(repo, "sub"));
  for (const [name, text] of [[".gitignore", "node_modules/\n"], ["a.txt", "a\n"], ["b.txt", "b\n"], ["sub/c.txt", "c\n"], ["sub/d.txt", "d\n"]]) fs.writeFileSync(path.join(repo, name), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "one");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");
  const branch = "fix/1-done";
  const tree = path.join(`${repo}.worktrees`, "fix", "1-done");
  git(repo, "worktree", "add", "-q", "-b", branch, tree, "origin/main");
  git(tree, "commit", "-q", "--allow-empty", "-m", "work");
  git(tree, "push", "-q", "origin", `${branch}:main`);
  git(repo, "fetch", "-q", "origin");
  fs.mkdirSync(path.join(tree, "node_modules"));
  fs.writeFileSync(path.join(tree, "node_modules", "m.js"), "m\n");
  const record = git(tree, "rev-parse", "--absolute-git-dir");
  const f = { base, repo, tree, branch, record: path.resolve(record) };
  f.argv = (how) => (how === "dry" ? [] : ["--apply", "--root", repo, ...(how === "name" ? ["--remove", tree] : [])]);
  f.kill = (state, how = "apply") => {
    const r = spawnSync(process.execPath, [SELF, "--killed-run", JSON.stringify({ base, tree, record: f.record, state, argv: f.argv(how) })], { env, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 137, `the run was not stopped inside git worktree remove:\n${r.stdout}${r.stderr}`);
    assert.equal(f.rows().at(-1).decision, "removing", "the log's last row is not the removing row");
    assert.deepEqual([fs.existsSync(path.join(tree, "a.txt")), fs.existsSync(path.join(tree, "b.txt"))], [false, true]);
  };
  f.rows = () => readLogRows(fs.readFileSync(path.join(repo, ".git", LOG_NAME), "utf8")).filter((r) => r.path && path.resolve(r.path) === tree);
  f.run = async (how, over = {}) => {
    const lines = [];
    try {
      const status = await main(f.argv(how), depsOf(base, { log: (...a) => lines.push(a.join(" ")), ...over }));
      return { status, out: lines.join("\n") };
    } catch (err) {
      return { status: 1, out: `${lines.join("\n")}\nERROR: ${err.message}` };
    }
  };
  f.listed = () => git(repo, "worktree", "list", "--porcelain").includes("1-done");
  f.hasBranch = () => git(repo, "for-each-ref", `refs/heads/${branch}`) !== "";
  f.rowsOf = (out) => out.split("\n").filter((l) => l.includes(path.join("repo.worktrees", "fix")));
  f.finished = (r) => {
    assert.equal(r.status, 0, r.out);
    assert.deepEqual([fs.existsSync(tree), f.listed()], [false, false], r.out);
    assert.equal(f.rows().at(-1).decision, "removed", r.out);
    assert.deepEqual(fs.readdirSync(path.join(base, "temp")), [], "a copy of the record was left in the temp folder");
  };
  f.stays = (r, files) => {
    for (const file of files) assert.ok(fs.existsSync(path.join(tree, file)), `${file} is gone:\n${r.out}`);
  };
  return f;
}

for (const state of STATES) {
  await check(`${state}: a full --apply finishes the removal, with its branch and its emptied type folder`, async () => {
    const f = fixture();
    f.kill(state);
    const dry = await f.run("dry");
    const rows = f.rowsOf(dry.out);
    assert.equal(rows.length, 1, dry.out);
    assert.match(rows[0], /^remove\s.*1-done/, dry.out);
    assert.ok(rows[0].includes(f.rows().at(-1).at), dry.out);
    f.stays(dry, ["b.txt"]);
    const r = await f.run("apply");
    f.finished(r);
    assert.equal(f.hasBranch(), false, r.out);
    assert.equal(fs.existsSync(path.dirname(f.tree)), false, r.out);
  });

  await check(`${state}: --remove finishes the removal`, async () => {
    const f = fixture();
    f.kill(state, "name");
    f.finished(await f.run("name"));
  });

  await check(`${state}: a branch that outlives --remove goes with a later full run, once it is merged`, async () => {
    const f = fixture();
    f.kill(state);
    const more = git(f.repo, "commit-tree", "-p", f.branch, "-m", "more", `${f.branch}^{tree}`);
    git(f.repo, "update-ref", `refs/heads/${f.branch}`, more);
    f.finished(await f.run("name"));
    assert.ok(f.hasBranch(), "the unmerged branch went too");
    git(f.repo, "push", "-q", "origin", `${f.branch}:main`);
    const r = await f.run("apply");
    assert.equal(f.hasBranch(), false, r.out);
  });

  await check(`${state}: a file written since the stop keeps the directory, whichever run looks, until it is gone`, async () => {
    const f = fixture();
    f.kill(state);
    const late = path.join("node_modules", "late.js");
    fs.writeFileSync(path.join(f.tree, late), "work\n");
    const applied = await f.run("apply");
    f.stays(applied, [late, "b.txt"]);
    assert.ok(f.rowsOf(applied.out).some((l) => /^kept\s/.test(l) && l.includes(late)), applied.out);
    const named = await f.run("name");
    f.stays(named, [late, "b.txt"]);
    assert.ok(named.status === 1 && named.out.includes(late) && named.out.includes("nothing was touched"), named.out);
    fs.unlinkSync(path.join(f.tree, late));
    f.finished(await f.run("apply"));
  });

  await check(`${state}: a file written between the first look and the deletion keeps the directory`, async () => {
    const f = fixture();
    f.kill(state);
    const late = path.join("node_modules", "late.js");
    let looks = 0;
    const writtenSince = async (...args) => {
      const seen = await liveDeps.writtenSince(...args);
      if (++looks === 1) fs.writeFileSync(path.join(f.tree, late), "work\n");
      return seen;
    };
    const r = await f.run("apply", { writtenSince });
    f.stays(r, [late, "b.txt"]);
    assert.ok(f.rowsOf(r.out).some((l) => /^kept\s/.test(l) && l.includes(late)), r.out);
  });

  await check(`${state}: another directory at the same path is not finished`, async () => {
    const f = fixture();
    f.kill(state);
    const away = path.join(f.base, "away");
    fs.renameSync(f.tree, away);
    fs.mkdirSync(f.tree);
    for (const name of fs.readdirSync(away)) fs.renameSync(path.join(away, name), path.join(f.tree, name));
    const r = await f.run("apply");
    f.stays(r, ["b.txt"]);
    assert.ok(!/^removed\s.*1-done\s+(?:fix|\(not)/m.test(r.out), r.out);
  });
}

for (const state of ["git-gone", "git-kept"]) {
  for (const [what, file, write] of [
    ["an untracked file", "new.txt", (p) => fs.writeFileSync(p, "work\n")],
    ["a recreated file with other content", "a.txt", (p) => fs.writeFileSync(p, "work\n")],
    ["a changed file", "b.txt", (p) => fs.writeFileSync(p, "work\n")],
  ]) {
    await check(`${state}: ${what} refuses, though its dates are older than the stop`, async () => {
      const f = fixture();
      f.kill(state);
      write(path.join(f.tree, file));
      const over = { writtenSince: async () => null };
      const applied = await f.run("apply", over);
      f.stays(applied, [file, "b.txt"]);
      assert.match(applied.out, /^kept\s.*uncommitted changes \(1 file\)/m);
      const named = await f.run("name", over);
      f.stays(named, [file, "b.txt"]);
      assert.match(named.out, /has uncommitted changes \(1 file\)/);
    });
  }

  await check(`${state}: a change staged for commit refuses`, async () => {
    const f = fixture();
    f.kill(state);
    git(f.repo, `--git-dir=${f.record}`, `--work-tree=${f.tree}`, "rm", "-q", "--cached", "b.txt");
    const r = await f.run("name", { writtenSince: async () => null });
    f.stays(r, ["b.txt"]);
    assert.match(r.out, /has uncommitted changes/);
  });

  await check(`${state}: a branch that is not merged keeps the directory from a full run, and --remove finishes it`, async () => {
    const f = fixture();
    git(f.tree, "commit", "-q", "--allow-empty", "-m", "more");
    f.kill(state, "name");
    const applied = await f.run("apply");
    f.stays(applied, ["b.txt"]);
    assert.match(applied.out, /^kept\s.*1 commit not on origin\/main/m);
    f.finished(await f.run("name"));
    assert.ok(f.hasBranch(), "the unmerged branch went too");
  });
}

for (const [what, leave] of [
  ["a directory that is no worktree", (f) => {
    git(f.repo, "worktree", "remove", "--force", f.tree);
    fs.mkdirSync(f.tree, { recursive: true });
    fs.writeFileSync(path.join(f.tree, "x.txt"), "x\n");
  }],
  ["what is left of a detached worktree", (f) => {
    git(f.tree, "checkout", "-q", "--detach");
    f.kill("record-gone", "name");
    fs.appendFileSync(path.join(f.repo, ".git", LOG_NAME), JSON.stringify({ ...f.rows().at(-1), branch: null }) + os.EOL);
  }],
  ["what is left of another branch's worktree", (f) => f.kill("record-gone", "name")],
]) {
  await check(`record-gone: removing ${what} keeps the branch an earlier directory at that path stranded on the list`, async () => {
    const f = fixture();
    const log = path.join(f.repo, ".git", LOG_NAME);
    git(f.repo, "branch", "fix/9-old", "main");
    fs.appendFileSync(log, `${JSON.stringify({ at: "2026-01-01T00:00:00.000Z", decision: "failed", path: f.tree, branch: "fix/9-old", worktree: true, dir: "1:2:3", why: "held" })}\n`);
    leave(f);
    const r = await f.run("name");
    assert.deepEqual([r.status, fs.existsSync(f.tree)], [0, false], r.out);
    assert.deepEqual(strandedBranches(fs.readFileSync(log, "utf8")).map((s) => s.branch), ["fix/9-old"], r.out);
  });
}

await check("record-gone: a removal by name that was stopped too, over a stopped full run, settles that run's branch", async () => {
  const f = fixture();
  f.kill("git-kept");
  const removeDir = () => {
    throw Object.assign(new Error("busy"), { code: "EBUSY" });
  };
  assert.equal((await f.run("name", { removeDir })).status, 1);
  fs.rmSync(f.record, { recursive: true });
  const r = await f.run("name");
  f.finished(r);
  assert.deepEqual(strandedBranches(fs.readFileSync(path.join(f.repo, ".git", LOG_NAME), "utf8")), [], r.out);
});

await check("git-gone: the .git that git's record stands in for is read from the disk once one is there", async () => {
  const f = fixture();
  f.kill("git-gone");
  const dotGit = path.join(f.tree, ".git");
  const { killedTreeView } = await import("../../../skills/clean-worktrees/killed-removal.mjs");
  const { readFile } = killedTreeView(f.tree, f.record, liveDeps);
  assert.equal(readFile(dotGit), `gitdir: ${f.record}\n`);
  fs.writeFileSync(dotGit, "gitdir: elsewhere\n");
  assert.equal(readFile(dotGit), "gitdir: elsewhere\n");
  fs.unlinkSync(dotGit);
  fs.mkdirSync(dotGit);
  assert.throws(() => readFile(dotGit), { code: "EISDIR" });
});

await check("git-gone: a deleted file whose name starts with a space does not hold the removal up", async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.tree, " lead.txt"), "l\n");
  git(f.tree, "add", "-A");
  git(f.tree, "commit", "-q", "-m", "a name with a space");
  git(f.tree, "push", "-q", "origin", `${f.branch}:main`);
  git(f.repo, "fetch", "-q", "origin");
  f.kill("git-gone");
  fs.unlinkSync(path.join(f.tree, " lead.txt"));
  f.finished(await f.run("apply"));
});

for (const [what, put] of [
  ["a repository", (p) => fs.mkdirSync(p)],
  ["another repository's .git file", (p) => fs.writeFileSync(p, "gitdir: elsewhere\n")],
]) {
  await check(`git-gone: ${what} put there after the first look keeps the directory`, async () => {
    for (const how of ["apply", "name"]) {
      const f = fixture();
      f.kill("git-gone");
      const dotGit = path.join(f.tree, ".git");
      const writtenSince = async () => {
        if (!fs.existsSync(dotGit)) put(dotGit);
        return null;
      };
      f.stays(await f.run(how, { writtenSince }), [".git", "b.txt"]);
    }
  });
}

for (const state of STATES) {
  await check(`${state}: a finish that is itself stopped, or cannot delete a file, is finished by the next run`, async () => {
    const f = fixture();
    f.kill(state);
    const removeDir = (p) => {
      if (p !== f.tree) return liveDeps.removeDir(p);
      fs.unlinkSync(path.join(p, "sub", "d.txt"));
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    const held = await f.run("apply", { removeDir });
    assert.equal(held.status, 1, held.out);
    assert.ok(f.rowsOf(held.out).some((l) => /^failed\s/.test(l)), held.out);
    f.stays(held, ["b.txt"]);
    f.finished(await f.run("apply"));
  });
}

const busy = () => Object.assign(new Error("busy"), { code: "EBUSY" });

function stopIn(f, stop) {
  const written = path.join(f.tree, "during.txt");
  let removing = false;
  const exec = (cmd, args, ...rest) => {
    if (cmd !== "git" || !args.includes("worktree")) return depsOf(f.base).exec(cmd, args, ...rest);
    if (args.includes("remove")) {
      leaveHalf(f.tree, f.record, stop === "an unread list" ? "both-gone" : "record-gone");
      fs.writeFileSync(written, "changed by the removal\n");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      removing = true;
      return stop === "a success" ? { status: 0, out: "", err: "" } : { status: 255, out: "", err: "error: failed to delete: Filename too long" };
    }
    if (removing && stop === "an unread list" && args.includes("list")) return { status: 1, out: "", err: "no list" };
    return liveDeps.exec(cmd, args, ...rest);
  };
  const removeDir = (p) => {
    if (p !== f.tree) return liveDeps.removeDir(p);
    throw busy();
  };
  return { exec, removeDir, written };
}

for (const stop of STOPS) {
  for (const how of ["apply", "name"]) {
    const leave = async () => {
      const f = fixture();
      const { exec, removeDir, written } = stopIn(f, stop);
      const r = await f.run(how, { exec, removeDir });
      assert.equal(r.status, 1, r.out);
      f.stays(r, ["b.txt", "during.txt"]);
      const row = f.rows().at(-1);
      assert.deepEqual([row.decision, row.dropped, f.listed()], ["failed", stop === "an unread list" ? undefined : true, false], r.out);
      assert.ok(Date.parse(row.since) > fs.statSync(written).mtimeMs && row.since <= row.at, `since ${row.since} is not when the removal stopped`);
      return f;
    };

    await check(`part-way, ${stop}: what a ${how} run left is finished by name when nobody wrote in it, crash dumps aside`, async () => {
      const f = await leave();
      fs.writeFileSync(path.join(f.tree, "node.exe.stackdump"), "dump\n");
      f.finished(await f.run("name"));
    });

    await check(`part-way, ${stop}: a file written since a ${how} run keeps what it left, and is named`, async () => {
      const f = await leave();
      const { since } = f.rows().at(-1);
      const mine = path.join("sub", "mine.txt");
      fs.writeFileSync(path.join(f.tree, mine), "work\n");
      for (const again of ["name", "apply", "name"]) {
        const r = await f.run(again);
        f.stays(r, ["b.txt", mine]);
        if (again === "name") assert.ok(r.out.includes(`it is what a removal that stopped at ${since} left, and ${mine} in it was written after that`), r.out);
      }
      fs.unlinkSync(path.join(f.tree, mine));
      f.finished(await f.run("name"));
    });

    await check(`part-way, ${stop}: a try that fails after a ${how} run keeps the first time, so a file written before it failed still counts`, async () => {
      const f = await leave();
      const { since } = f.rows().at(-1);
      const removeDir = (p) => {
        if (p !== f.tree) return liveDeps.removeDir(p);
        fs.writeFileSync(path.join(p, "mine.txt"), "work\n");
        throw busy();
      };
      const held = await f.run("name", { removeDir });
      assert.equal(held.status, 1, held.out);
      assert.deepEqual([f.rows().at(-1).decision, f.rows().at(-1).since], ["failed", since], held.out);
      const r = await f.run("name");
      f.stays(r, ["b.txt", "mine.txt"]);
      assert.ok(r.out.includes("mine.txt in it was written after that"), r.out);
    });
  }
}

await check("a dry run beside the run that is removing the tree does not offer to finish it", async () => {
  const f = fixture();
  f.kill("git-gone");
  const r = await f.run("dry", { runningApply: () => ({ pid: 1, at: f.rows().at(-1).at }) });
  assert.ok(f.rowsOf(r.out).every((l) => /^keep\s/.test(l)), r.out);
});

await check("the worktrees-only dry run lists what is to finish", async () => {
  for (const state of STATES) {
    const f = fixture();
    f.kill(state);
    const lines = [];
    assert.equal(await main(["--worktrees"], depsOf(f.base, { log: (...a) => lines.push(a.join(" ")) })), 0);
    assert.match(f.rowsOf(lines.join("\n")).join("\n"), /^remove\s.*1-done/, lines.join("\n"));
  }
});

fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (failures.length) {
  console.log(`${failures.length} failing`);
  process.exit(1);
}
console.log("all passing");
