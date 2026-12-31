// agent-tooling-timeout-ms: 300000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOG_NAME, jobRootOf, liveDeps, main, parseArgs, readLogRows } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { pointerName } from "../../../skills/clean-worktrees/record-folder.mjs";
import { checkoutDir, recordCheckoutOwner } from "../../../skills/drive-web-editor/session-dir.mjs";

const DAY = 86_400_000;
const RUNNING = 4242;
const DEAD = { pid: 2147483644, start: "1" };
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "finished-leftovers-")));
console.log(`Scratch repository: ${base}`);
const repo = path.join(base, "repo");
const temp = path.join(base, "temp");
const driverHome = path.join(base, "driver");
const slots = path.join(base, "slots");
const suite = path.join(base, "suite");
for (const dir of [temp, slots, suite]) fs.mkdirSync(dir);

const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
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
    console.log(`FAIL: ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

const write = (file, content = "bytes", days = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  const at = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, at, at);
  fs.utimesSync(path.dirname(file), at, at);
  return file;
};
const holding = (dir, days, content) => {
  write(path.join(dir, "kept.txt"), content, days);
  return dir;
};

const closed = new Set([7, 12, 50, 101, 103, 104, 105]);
const gh = (args) => {
  const number = Number(/\/issues\/(\d+)$/.exec(args[1])?.[1]);
  if (!number) return { status: 0, out: "", err: "" };
  const state = closed.has(number) ? "closed" : "open";
  return { status: 0, out: args.at(-1) === ".state" ? state : `${state} PR`, err: "" };
};
const clean = async (argv, over = {}) => {
  const lines = [];
  const deps = {
    ...liveDeps,
    cwd: () => repo,
    tmpdir: () => temp,
    driverHome: () => driverHome,
    reviewerSlotRoot: () => slots,
    suiteRoot: suite,
    processes: () => ({ ok: true, list: [{ pid: RUNNING, ppid: 1, name: "node", cmd: "node work.mjs", age: 60 }] }),
    pidAlive: (pid) => pid === RUNNING,
    exec: (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest)),
    execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
    log: (...a) => lines.push(...a.join(" ").split("\n")),
    ...over,
  };
  try {
    return { status: await main(argv, deps), lines, out: lines.join("\n") };
  } catch (err) {
    return { status: 1, lines, out: `${lines.join("\n")}\nERROR: ${err.message}` };
  }
};
const APPLY = ["--apply", "--root", repo, "--leftovers"];
const rowsOf = ({ lines }, word) => lines.filter((l) => l.startsWith(`${word} `)).map((l) => l.split(/\s{2,}/)[1]);
const rowNaming = (r, name) => r.lines.find((l) => /^(?:keep|kept|remove|removed|failed)\s/.test(l) && l.includes(name)) ?? `(no row for ${name} in:\n${r.out})`;

const tree = (branch) => path.join(`${repo}.worktrees`, ...branch.split("/"));
const driverOf = (checkout, state = null) => {
  recordCheckoutOwner(checkout, { IMPOWER_DRIVER_HOME: driverHome });
  const dir = checkoutDir(checkout, { IMPOWER_DRIVER_HOME: driverHome });
  fs.mkdirSync(path.join(dir, "session", "profile"), { recursive: true });
  if (state) write(path.join(dir, "session", "state.json"), state);
  return dir;
};
const filerJob = (id, record) => path.dirname(write(path.join(`${repo}.filer-jobs`, id, "owner.json"), { version: 2, id, owner: "filer", ...record }));
const reviewJob = (name, pid, ticket) => path.dirname(write(path.join(jobRootOf(repo), name, "round-1.journal.jsonl"), `${JSON.stringify({ event: "coordinator", pid, ...(ticket && { thread: { repo: "acme/widget", number: ticket } }) })}\n`));
const writerIn = (folder, issue) => path.dirname(write(path.join(folder, `writer-${issue}-abcdef`, "owner.json"), { issue, session: "ended", worktree: repo }));

try {
  git(base, "init", "-q", "--bare", "origin.git");
  git(base, "init", "-q", "repo");
  git(repo, "remote", "add", "origin", path.join(base, "origin.git"));
  git(repo, "commit", "-q", "--allow-empty", "-m", "one");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");
  git(repo, "worktree", "add", "-q", "-b", "fix/3-merged", tree("fix/3-merged"), "main");
  git(tree("fix/3-merged"), "commit", "-q", "--allow-empty", "-m", "three");
  git(repo, "merge", "-q", "--no-ff", "-m", "merge three", "fix/3-merged");
  git(repo, "branch", "fix/4-loose", "fix/3-merged");
  git(repo, "push", "-q", "origin", "main", "fix/3-merged");

  const scratch = path.join(temp, "claude", "s", "123456789012", "scratchpad");
  const openScratch = path.join(temp, "claude", "s", "210987654321", "scratchpad");
  const ticket = (issue) => path.join(`${repo}.writer-jobs`, `issue-${issue}`);
  const goes = {
    "a finished filing run's job directory": filerJob("33333333-3333-4333-8333-333333333333", { state: "removed" }),
    "a loose file of the filer job folder": write(path.join(`${repo}.filer-jobs`, "body-old.md"), "text", 2),
    "a driver directory whose checkout is gone": driverOf(tree("repro/filer-gone")),
    "a closed pull request's review job directory": reviewJob("pr-101", 1),
    "a killed check's review job directory": reviewJob("test-killed", 1),
    "a finished session's writer directory": writerIn(scratch, 7),
    "a finished session's loose file": write(path.join(scratch, "notes.md")),
    "a closed ticket's folder": path.dirname(writerIn(ticket(7), 7)),
    "a stopped tooling check's scratch": holding(path.join(temp, "impower-check-99-abcdef"), 2),
    "a stopped driver's scratch in system temp": holding(path.join(temp, "impower-profile-abcdef"), 2),
    "a killed browser's artifacts folder": holding(path.join(temp, "playwright-artifacts-abcdef"), 2),
    "a killed browser's profile": holding(path.join(temp, "playwright_chromiumdev_profile-abcdef"), 2),
    "a cached GitHub answer": write(path.join(temp, "impower-gh-conditional", `${"a".repeat(64)}.json`), "{}", 60),
    "a stopped test-suite run in .tmp": path.dirname(write(path.join(repo, ".tmp", "impower-suite-direct-old", "run.json"), { active: false }, 2)),
    "a stopped driver's scratch in .tmp": holding(path.join(repo, ".tmp", "impower-measure-abcdef"), 2),
    "a finished test-suite run over a day old": path.dirname(write(path.join(repo, ".git", "test-suites", "old-run", "run.json"), { active: false }, 2)),
  };
  const outside = {
    worktree: tree("fix/3-merged"),
    "coordinator pointer": write(path.join(repo, ".git", "orchestrate-issues", pointerName("acme/widget", 7)), { record: path.join(base, "gone", "run.json"), coordinator: "c" }, 3),
    "reviewer slot": write(path.join(slots, "slot-0.jsonl"), `${JSON.stringify({ token: "t", phase: "reserved", owner: DEAD })}\n${JSON.stringify({ token: "t", phase: "running", child: DEAD })}\n`),
    "recovery archive": write(path.join(suite, "recovered-old.json"), "{}", 30),
    "loose file among the worktrees": write(path.join(`${repo}.worktrees`, "stray.log"), "text", 3),
    "unrecognised folder": holding(path.join(scratch, "compare-main"), 3),
    "entry of .tmp no rule covers": holding(path.join(repo, ".tmp", "somebody"), 3),
  };
  const runRecord = write(path.join(base, "run-50", "run.json"), { version: 2, issue: 50, coordinator: { session: "local_run" }, tickets: { 12: { owner: { handle: { kind: "process", pid: null, launchDir: path.join(ticket(12), "launch-12-abcdef") } }, pending: null, history: [{ owner: { sessionId: "run-writer" } }], results: [{ report: { pr: 104 } }] } }, operations: [{ kind: "merge", ticket: 12, pr: 105 }] });
  write(path.join(repo, ".git", "orchestrate-issues", pointerName("acme/widget", 50)), { record: runRecord, coordinator: "local_run" });
  const runWriter = writerIn(ticket(12), 12);
  const streamed = "77777777-7777-4777-8777-777777777777";
  const runLaunch = path.dirname(write(path.join(ticket(12), "launch-12-abcdef", "out.jsonl"), `${JSON.stringify({ type: "system", subtype: "init", session_id: streamed })}\n`));
  const runNotes = write(path.join(ticket(12), "filer-12-body.md"));
  const needed = [
    [runWriter, `#12 belongs to the active run of #50`],
    [runLaunch, `#12 belongs to the active run of #50`],
    [ticket(12), `#12 belongs to the active run of #50`],
    [reviewJob("pr-103", 1, 12), `#12 belongs to the active run of #50`],
    [holding(path.join(jobRootOf(repo), "pr-104")), "#12 belongs to the active run of #50"],
    [reviewJob("pr-105", 1, 105), "#12 belongs to the active run of #50"],
    [filerJob("88888888-8888-4888-8888-888888888888", { owner: streamed, state: "removed" }), `its session ${streamed} works for the active run of #50`],
    [filerJob("55555555-5555-4555-8555-555555555555", { owner: "local_run", state: "removed" }), "its session local_run works for the active run of #50"],
    [filerJob("66666666-6666-4666-8666-666666666666", { owner: "run-writer", state: "removed" }), "its session run-writer works for the active run of #50"],
    [driverOf(tree("repro/filer-running"), { pid: RUNNING }), `names pid ${RUNNING}, still running`],
    [filerJob("44444444-4444-4444-8444-444444444444", { state: "active", tree: tree("fix/3-merged") }), "is still a registered worktree"],
    [reviewJob("pr-102", 1), "open"],
    [reviewJob("test-running", RUNNING), `pid ${RUNNING}`],
    [holding(path.join(temp, `impower-check-${RUNNING}-abcdef`), 2), `(pid ${RUNNING}) is still running`],
    [holding(path.join(temp, "impower-profile-young1"), 0), "under the 24.0 h limit"],
    [holding(path.join(temp, "playwright-artifacts-young1"), 0), "under the 24.0 h limit"],
    [writerIn(openScratch, 8), "#8 is open"],
    [writerIn(ticket(9), 9), "#9 is open"],
    [path.dirname(write(path.join(repo, ".git", "test-suites", "young-run", "run.json"), { active: false })), "a session may still be reading the run's logs"],
  ];
  const live = driverOf(tree("fix/3-merged"));
  const openNotes = write(path.join(openScratch, "notes.md"));

  const branches = () => [git(repo, "for-each-ref", "--format=%(refname)", "refs/heads"), git(path.join(base, "origin.git"), "for-each-ref", "--format=%(refname)", "refs/heads")];
  const before = branches();
  const logged = () => readLogRows(fs.existsSync(path.join(repo, ".git", LOG_NAME)) ? fs.readFileSync(path.join(repo, ".git", LOG_NAME), "utf8") : "");
  const standing = () => Object.entries(goes).filter(([, at]) => fs.existsSync(at)).map(([what]) => what);

  await check("the dry run of --leftovers removes nothing, and every row it would remove is one the full dry run would", async () => {
    const full = await clean([]);
    const only = await clean(["--leftovers"]);
    assert.equal(full.status, 0, full.out);
    assert.equal(only.status, 0, only.out);
    const theirs = new Set(rowsOf(full, "remove"));
    const mine = rowsOf(only, "remove");
    assert.ok(mine.length >= Object.keys(goes).length, only.out);
    assert.deepEqual(mine.filter((row) => !theirs.has(row)), [], full.out);
    for (const name of ["3-merged", "fix/4-loose", "acme/widget#7", "stray.log", ...(["win32", "linux"].includes(process.platform) ? ["slot-0"] : [])]) assert.match(rowNaming(full, name), /^remove\s/);
    assert.match(full.out, /test-suite recovery archives[^\n]*\nremove /);
    assert.deepEqual(standing(), Object.keys(goes));
    assert.deepEqual(logged(), []);
  });

  await check("--leftovers does not run while origin cannot be fetched, and removes nothing then", async () => {
    const exec = (cmd, args, ...rest) => (args[0] === "fetch" ? { status: 128, out: "", err: "fatal: offline" } : cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest));
    const r = await clean(APPLY, { exec });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /fatal: offline; nothing was removed/);
    assert.deepEqual(standing(), Object.keys(goes));
  });

  await check("--leftovers refuses while another cleanup holds the lock", async () => {
    const r = await clean(APPLY, { lockApply: async () => ({ refused: "another cleanup is running" }) });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /another cleanup is running/);
    assert.deepEqual(standing(), Object.keys(goes));
  });

  await check("--leftovers removes no ticket's, reviewer's or filing run's directory while an active run's record cannot be read", async () => {
    const readFile = (file, ...rest) => {
      if (file === runRecord) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return liveDeps.readFile(file, ...rest);
    };
    const r = await clean(["--leftovers"], { readFile });
    assert.equal(r.status, 0, r.out);
    for (const what of ["a finished filing run's job directory", "a closed pull request's review job directory", "a finished session's writer directory", "a closed ticket's folder"]) assert.match(rowNaming(r, path.basename(goes[what])), /^keep\s.*run\.json could not be read \(EBUSY\)/, what);
  });

  const applied = await clean(APPLY);
  for (const [what, at] of Object.entries(goes)) {
    await check(`--apply --leftovers removes ${what} and logs it`, () => {
      assert.ok(!fs.existsSync(at), `${at} is still there:\n${applied.out}`);
      assert.ok(logged().some((r) => r.decision === "removed" && (r.path === at || r.path === path.dirname(at))), `the log has no removal of ${at}`);
    });
  }

  await check("it succeeds and says what it removed and kept", () => {
    assert.equal(applied.status, 0, applied.out);
    assert.match(applied.lines.at(-1), /^Removed \d+ leftovers of finished sessions, \d+ kept\./);
  });

  for (const [what, at] of Object.entries(outside)) await check(`it leaves a ${what}`, () => assert.ok(fs.existsSync(at), `${at} is gone:\n${applied.out}`));

  await check("it leaves every local and remote branch and every worktree git lists", () => {
    assert.deepEqual(branches(), before);
    assert.ok(git(repo, "worktree", "list", "--porcelain").includes("refs/heads/fix/3-merged"));
  });

  await check("it names the unrecognised folder it leaves", () => assert.match(rowNaming(applied, "compare-main"), /^kept\s.*not a folder this tool knows/));

  await check("what a session, driver, reviewer, check or open ticket still needs stays, with its reason", () => {
    for (const [at, why] of needed) {
      assert.ok(fs.existsSync(at), `${at} is gone:\n${applied.out}`);
      const row = rowNaming(applied, path.basename(at));
      assert.ok(/^kept\s/.test(row) && row.includes(why), `${path.basename(at)} is not kept because ${JSON.stringify(why)}: ${row}`);
    }
    assert.ok(fs.existsSync(live), "the driver directory of a worktree that stays is gone");
    assert.ok(fs.existsSync(openNotes), "an open ticket's session lost its loose file");
    assert.ok(fs.existsSync(runNotes), "an active run's ticket folder lost its loose file");
  });

  await check("--leftovers takes neither --worktrees nor --remove, and needs --root to apply", () => {
    for (const more of [["--worktrees"], ["--apply", "--root", repo, "--remove", tree("fix/3-merged")]]) assert.throws(() => parseArgs(["--leftovers", ...more]), /takes neither --worktrees nor --remove/);
    assert.throws(() => parseArgs(["--leftovers", "--apply"]), /--apply needs --root/);
  });
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
if (failures) {
  console.log(`${failures} failed`);
  process.exitCode = 1;
}
