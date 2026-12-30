import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { liveDeps, main, parseArgs, scanTree } from "../../../skills/clean-worktrees/clean-worktrees.mjs";

const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "worktrees-only-")));
console.log(`Scratch repository: ${scratch}`);
const mainRoot = path.join(scratch, "impower");
const wt = (branch) => path.join(scratch, "impower.worktrees", ...branch.split("/"));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const none = { status: 0, out: "", err: "" };
const timedOut = { status: null, out: "", err: "spawnSync git ETIMEDOUT" };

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

const run = async (argv, { intercept = () => null, ...over } = {}) => {
  const lines = [];
  const scans = [];
  const at = { ms: 0 };
  const answer = (cmd, args, cwd, timeout) => (cmd === "gh" ? none : intercept(args, cwd, timeout, at) ?? liveDeps.exec(cmd, args, cwd, timeout));
  const deps = {
    ...liveDeps,
    cwd: () => mainRoot,
    clock: () => at.ms,
    tmpdir: () => path.join(scratch, "temp"),
    driverHome: () => path.join(scratch, "driver"),
    reviewerSlotRoot: () => path.join(scratch, "slots"),
    processes: () => ({ ok: true, list: [] }),
    exec: answer,
    execAsync: async (...args) => answer(...args),
    scan: (dir, options) => {
      scans.push(dir);
      return scanTree(dir, options);
    },
    log: (...a) => lines.push(a.join(" ")),
    ...over,
  };
  const status = await main(argv, deps).catch((err) => {
    lines.push(`ERROR: ${err.message}`);
    return 1;
  });
  return { status, out: lines.join("\n"), lines, scans };
};
const decisions = ({ lines }) => Object.fromEntries(branches.map((b) => [b, lines.find((l) => l.includes(path.join(...b.split("/"))) && /^(keep|remove|skipped)\s/.test(l))?.split(/\s/)[0] ?? "no row"]));
const branches = ["fix/1-merged", "fix/2-linked", "fix/3-unmerged", "fix/4-merged"];
const all = (word) => Object.fromEntries(branches.map((b) => [b, word]));

try {
  git(scratch, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(scratch, "clone", "-q", path.join(scratch, "origin.git"), "impower");
  for (const [key, value] of [["user.name", "check"], ["user.email", "check@example.invalid"], ["commit.gpgsign", "false"]]) git(mainRoot, "config", key, value);
  git(mainRoot, "checkout", "-q", "-B", "main");
  fs.writeFileSync(path.join(mainRoot, ".gitignore"), "node_modules/\n");
  git(mainRoot, "add", ".gitignore");
  git(mainRoot, "commit", "-q", "-m", "base");
  for (const branch of branches) {
    git(mainRoot, "worktree", "add", "-q", "-b", branch, wt(branch), "main");
    git(wt(branch), "commit", "-q", "--allow-empty", "-m", branch);
    if (branch !== "fix/3-unmerged") git(mainRoot, "merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch);
    fs.mkdirSync(path.join(wt(branch), "node_modules"));
    fs.writeFileSync(path.join(wt(branch), "node_modules", "a.js"), "x".repeat(4096));
  }
  git(mainRoot, "push", "-q", "origin", "main");
  git(mainRoot, "remote", "set-head", "origin", "main");
  fs.mkdirSync(path.join(scratch, "elsewhere"));
  fs.symlinkSync(path.join(scratch, "elsewhere"), path.join(wt("fix/2-linked"), "node_modules", "out"), "junction");
  fs.mkdirSync(path.join(mainRoot, ".tmp", "other"), { recursive: true });

  const expected = { "fix/1-merged": "remove", "fix/2-linked": "keep", "fix/3-unmerged": "keep", "fix/4-merged": "remove" };

  await check("--worktrees gives the full dry run's verdicts, without sizes or other locations", async () => {
    const full = await run([]);
    const only = await run(["--worktrees"]);
    assert.equal(full.status, 0, full.out);
    assert.equal(only.status, 0, only.out);
    assert.deepEqual(decisions(full), expected, full.out);
    assert.deepEqual(decisions(only), expected, only.out);
    assert.match(full.out, /to remove \(\d/);
    assert.match(full.out, /other entries under/);
    assert.match(only.out, /sizes are not measured/);
    assert.match(only.out, /4 worktrees besides the main checkout: 2 to remove, 2 kept\./);
    assert.doesNotMatch(only.out, /\d KB|other entries under|--apply --root \S+ to remove/);
    assert.deepEqual(only.scans.map((d) => path.basename(d)).sort(), ["1-merged", "2-linked", "4-merged"], "it scanned something other than the worktrees it may call removable");
  });

  await check("a scan without sizes reads links and repositories and stats no file", async () => {
    const dir = wt("fix/2-linked");
    const sized = await scanTree(dir);
    const unsized = await scanTree(dir, { sizes: false });
    assert.ok(sized.bytes > 0);
    assert.deepEqual(unsized, { ...sized, bytes: null, newestMs: null });
  });

  await check("a command cut at the limit skips the rows it left unjudged and removes none", async () => {
    const given = [];
    const r = await run(["--worktrees"], {
      intercept: (args, cwd, timeout, at) => {
        if (args[0] !== "status") return null;
        given.push(timeout);
        at.ms += timeout;
        return timedOut;
      },
    });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(decisions(r), all("skipped"), r.out);
    assert.match(r.out, /0 to remove, 0 kept, 4 not judged \(this run reached its 90 s limit\)/);
    assert.ok(given.length > 0 && given.every((ms) => ms > 0 && ms <= 90_000), `status ran with ${given}`);
  });

  await check("a failed ref lookup at the limit is not read as a missing remote branch", async () => {
    const r = await run(["--worktrees"], {
      intercept: (args, cwd, timeout, at) => {
        if (args[0] !== "rev-parse" || !args.at(-1).startsWith("refs/remotes/origin/fix/")) return null;
        at.ms = 90_000;
        return timedOut;
      },
    });
    assert.deepEqual(decisions(r), all("skipped"), r.out);
  });

  await check("a scan stopped at the limit turns its row to skipped and keeps the finished ones", async () => {
    const at = { ms: 0 };
    const r = await run(["--worktrees"], {
      clock: () => at.ms,
      scan: (dir, options) => {
        if (dir === wt("fix/2-linked")) at.ms = 90_000;
        return scanTree(dir, options);
      },
    });
    assert.deepEqual(decisions(r), { ...expected, "fix/2-linked": "skipped", "fix/4-merged": "skipped" }, r.out);
  });

  await check("a fetch that hangs is cut before the run's limit, and the rows are still judged", async () => {
    let given = null;
    const r = await run(["--worktrees"], {
      intercept: (args, cwd, timeout, at) => {
        if (args[0] !== "fetch") return null;
        given = timeout;
        at.ms += timeout;
        return timedOut;
      },
    });
    assert.equal(given, 45_000);
    assert.match(r.out, /git fetch --prune origin failed/);
    assert.deepEqual(decisions(r), expected, r.out);
  });

  await check("a live command that never ends is stopped, and the run does not wait for it", async () => {
    const started = Date.now();
    const r = await liveDeps.execAsync(process.execPath, ["-e", "setInterval(() => {}, 1000)"], scratch, 500);
    assert.equal(r.status, null);
    assert.match(r.err, /ETIMEDOUT/);
    assert.ok(Date.now() - started < 20_000);
  });

  await check("--worktrees takes neither --apply nor --remove", () => {
    for (const more of [["--apply", "--root", mainRoot], ["--remove", wt("fix/1-merged")]]) assert.throws(() => parseArgs(["--worktrees", ...more]), /takes neither --apply nor --remove/);
  });

  await check("the full dry run has no limit and says how many worktrees it is judging", async () => {
    const r = await run([], { intercept: (args, cwd, timeout, at) => { at.ms += 60_000; return null; } });
    assert.deepEqual(decisions(r), expected, r.out);
    assert.match(r.out, /judging 5 worktrees \.\.\./);
  });
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
if (failures) {
  console.log(`${failures} failed`);
  process.exitCode = 1;
}
