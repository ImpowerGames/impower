// agent-tooling-timeout-ms: 900000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGithub, publishGithub } from "./fixtures/fake-github.mjs";
import { scratchSlots } from "./fixtures/scratch-slots.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const CODE = [".agents/repos.json", ".agents/repos.mjs", ".agents/scripts", ".agents/skills/clean-worktrees", ".agents/skills/drive-web-editor", ".agents/skills/drive-vscode-web", "scripts"];
const GITHUB = "https://github.com/acme/widget.git";
const wanted = process.argv[2] ?? "";
const CHECK_MS = 900_000;
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "after-merge-")));
console.log(`Scratch repository: ${scratch}`);
const github = path.join(scratch, "github");
const temp = path.join(scratch, "temp");
const driverHome = path.join(scratch, "driver");
fs.mkdirSync(temp);
fs.mkdirSync(github);
Object.assign(process.env, {
  TEMP: temp, TMP: temp, TMPDIR: temp, IMPOWER_DRIVER_HOME: driverHome, IMPOWER_DRIVER_SESSION: "session-a",
  GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid",
  GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main", GIT_CONFIG_KEY_2: "core.autocrlf", GIT_CONFIG_VALUE_2: "false",
});
delete process.env.CLAUDE_PID;
delete process.env.IMPOWER_DRIVER_OWNER_PID;
Object.assign(process.env, scratchSlots(path.join(scratch, "slots"), temp));
Object.assign(process.env, fakeGithub(github));

const { attempt, LIMITS, nameScratch, resume, start, watch } = await import("../../../skills/clean-worktrees/after-merge.mjs");
const { addNamedFolders, dropDead, holderOf, identityOf, lockRow, namedFolders, readRecord, recordDir, recordsRoot, removeRecordDir, takeLock, takeOver, writeRecord } = await import("../../../skills/clean-worktrees/after-merge-records.mjs");
const { LOG_NAME, jobRootOf, liveDeps, main } = await import("../../../skills/clean-worktrees/clean-worktrees.mjs");
const { isOnlyOwner, parseConnections, stopSessionServers } = await import("../../../skills/clean-worktrees/session-servers.mjs");
const { checkoutDir, recordCheckoutOwner, sessionDir } = await import("../../../skills/drive-web-editor/session-dir.mjs");
const { processStartedMs } = await import("../../../../scripts/process-table.mjs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const until = async (what, ready, ms = 120_000) => {
  for (const deadline = Date.now() + ms; ; await sleep(100)) {
    const got = await ready();
    if (got) return got;
    assert.ok(Date.now() < deadline, `never happened: ${typeof what === "function" ? what() : what}`);
  }
};
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const killIfRunning = (pid) => {
  try { process.kill(pid, "SIGKILL"); } catch (err) { if (alive(pid)) throw err; }
};
const children = [];
const node = (code, args = [], options = {}) => {
  const child = spawn(process.execPath, ["-e", code, "--", ...args], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"], ...options });
  children.push(child);
  return child;
};
const SLEEPER = "setTimeout(() => {}, 600000)";
const stop = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once("exit", resolve);
  child.kill();
});

let repositories = 0;
function repository({ code = "origin" } = {}) {
  const base = path.join(scratch, `repository-${++repositories}`);
  const repo = path.join(base, "repo");
  const origin = path.join(base, "origin.git");
  const template = path.join(scratch, `template-${code}`);
  if (!fs.existsSync(template)) build(template, code);
  fs.cpSync(template, base, { recursive: true });
  git(repo, "config", "--remove-section", `url.${path.join(template, "origin.git")}`);
  git(repo, "config", `url.${origin}.insteadOf`, GITHUB);
  return repo;
}

function build(base, code) {
  const repo = path.join(base, "repo");
  const origin = path.join(base, "origin.git");
  fs.mkdirSync(base);
  git(base, "init", "-q", "--bare", "origin.git");
  git(base, "init", "-q", "repo");
  git(repo, "config", `url.${origin}.insteadOf`, GITHUB);
  git(repo, "remote", "add", "origin", GITHUB);
  git(repo, "commit", "-q", "--allow-empty", "-m", "one");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");
  const put = (to) => {
    for (const from of CODE) fs.cpSync(path.join(ROOT, from), path.join(to, from), { recursive: true, filter: (p) => !/node_modules|[\\/]\.(?:state|chrome)/.test(p) });
    fs.writeFileSync(path.join(to, ".gitignore"), ".state.json\n");
  };
  if (code === "origin") {
    const seed = path.join(base, "seed");
    git(repo, "worktree", "add", "-q", "--detach", seed, "origin/main");
    put(seed);
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", "code");
    git(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
    git(repo, "worktree", "remove", "--force", seed);
    git(repo, "fetch", "-q", "origin");
  }
  if (code === "checkout") put(repo);
}

const pulls = [];
const tickets = {};
const publish = (fails = false) => publishGithub(github, { fails, pulls, tickets });

let sessions = 0;
function ticketIn(repo, issue, number) {
  const branch = `fix/${issue}-work`;
  const tree = path.join(`${repo}.worktrees`, "fix", `${issue}-work`);
  git(repo, "worktree", "add", "-q", "-b", branch, tree, "origin/main");
  git(tree, "commit", "-q", "--allow-empty", "-m", `work ${issue}`);
  git(tree, "push", "-q", "origin", branch);
  const pull = { number, branch, sha: git(tree, "rev-parse", "HEAD"), state: "open" };
  pulls.push(pull);
  tickets[issue] = "open";
  publish();
  recordCheckoutOwner(tree);
  const driver = checkoutDir(tree);
  const job = path.join(jobRootOf(repo), `pr-${number}`);
  fs.mkdirSync(job, { recursive: true });
  const w = path.join(temp, "claude", "s", String(100000000000 + sessions++), "scratchpad", "w");
  const writer = path.join(w, `writer-${issue}-abcdef`);
  fs.mkdirSync(writer, { recursive: true });
  fs.writeFileSync(path.join(writer, "owner.json"), JSON.stringify({ issue, session: "session-a", worktree: repo }));
  const t = { repo, issue, number, branch, tree, pull, driver, job, writer, dir: recordDir(repo, number) };
  t.standing = () => ({ tree: fs.existsSync(tree), branch: git(repo, "for-each-ref", `refs/heads/${branch}`) !== "", driver: fs.existsSync(driver), job: fs.existsSync(job), writer: fs.existsSync(writer) });
  t.settle = (state) => {
    pull.state = state;
    if (state === "merged") {
      git(repo, "push", "-q", "origin", `${pull.sha}:refs/heads/merging-${issue}`);
      const merged = git(repo, "commit-tree", `${pull.sha}^{tree}`, "-p", git(path.join(repo, "..", "origin.git"), "rev-parse", "main"), "-p", pull.sha, "-m", `merge ${issue}`);
      git(repo, "push", "-q", "origin", `${merged}:refs/heads/main`);
      tickets[issue] = "closed";
    }
    publish();
  };
  t.said = [];
  t.start = (limits = {}, over = {}) => start({ pr: number, artifacts: writer, cwd: tree, limits: { ...LIMITS, maxAgeMs: CHECK_MS, pollMs: 200, retryMs: 300, retryForMs: 0, ...limits }, env: { ...process.env, ...over } }, (line) => t.said.push(line));
  t.ended = () => until(() => `the program for #${number} ends:\n${fs.existsSync(path.join(t.dir, "program.log")) ? fs.readFileSync(path.join(t.dir, "program.log"), "utf8") : "no log"}`, () => fs.existsSync(t.dir) && readRecord(t.dir)?.ended && holderOf(t.dir).state === "none" && readRecord(t.dir));
  t.finished = () => until(() => `the cleanup of #${number} finishes: ${JSON.stringify(t.standing())}\n${fs.existsSync(path.join(t.dir, "program.log")) ? fs.readFileSync(path.join(t.dir, "program.log"), "utf8") : "no log"}`, () => !fs.existsSync(t.dir));
  return t;
}
const all = { tree: true, branch: true, driver: true, job: true, writer: true };
const none = { tree: false, branch: false, driver: false, job: false, writer: false };

async function dryRun(repo) {
  const lines = [];
  assert.equal(await main([], { ...liveDeps, cwd: () => repo, log: (...a) => lines.push(a.join(" ")) }), 0, lines.join("\n"));
  return lines.join("\n");
}
async function preflight(repo) {
  const lines = [];
  await resume({ cwd: repo }, (line) => lines.push(line));
  return lines.join("\n");
}
const holds = (text, part) => assert.ok(text.includes(part), `${JSON.stringify(part)} is not in:\n${text}`);

const AT_ONCE = 4;
const cases = [];
const aloneCases = [];
const check = (name, fn, { alone = false } = {}) => {
  if (name.includes(wanted)) (alone ? aloneCases : cases).push({ name, fn });
};
let failures = 0;
const runCase = async ({ name, fn }) => {
  const from = Date.now();
  try {
    await fn();
    console.log(`PASS: ${name} (${Date.now() - from} ms)`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}\n  ${String(err.stack ?? err.message).replaceAll("\n", "\n  ")}`);
  }
};

const homeOf = ({ pid, start }) => {
  const dir = path.join(temp, `impower-codex-home-${pid}-${createHash("sha256").update(start).digest("hex").slice(0, 16)}-abcdef`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "auth.json"), "not read");
  return dir;
};

try {
  check("a merged pull request takes every file of the ticket and the program's own, from a lagging main checkout", async () => {
    const repo = repository();
    const t = ticketIn(repo, 1, 101);
    assert.ok(!fs.existsSync(path.join(repo, ".agents")), "the main checkout has the scripts, so it does not lag");
    const got = await t.start();
    assert.ok(got.started && alive(got.pid), t.said.join("\n"));
    const listed = liveDeps.processes();
    assert.ok(listed.ok, listed.err);
    const mine = listed.list.filter((p) => p.cmd.includes("after-merge.mjs") && p.cmd.replaceAll("\\\\", "\\").includes(t.dir));
    assert.ok(mine.some((p) => p.pid === got.pid), JSON.stringify(mine));
    for (const p of mine) assert.ok(!p.cmd.replaceAll("\\", "/").toLowerCase().includes("repo.worktrees"), p.cmd);
    if (process.platform === "linux") assert.equal(fs.readlinkSync(`/proc/${got.pid}/cwd`), repo);
    if (process.platform === "win32") {
      fs.renameSync(t.tree, `${t.tree}.moved`);
      fs.renameSync(`${t.tree}.moved`, t.tree);
    }
    const again = await t.start();
    assert.deepEqual([again.started, holderOf(t.dir).pid], [false, got.pid]);
    holds(t.said.at(-1), `already under way (pid ${got.pid})`);
    assert.deepEqual(t.standing(), all);
    t.settle("merged");
    await t.finished();
    assert.deepEqual(t.standing(), none);
    await until("the program exits", () => !alive(got.pid));
  });

  check("the program then removes what a filing run of the session left, and no other worktree or branch", async () => {
    const repo = repository();
    const t = ticketIn(repo, 30, 130);
    const other = ticketIn(repo, 31, 131);
    const id = "33333333-3333-4333-8333-333333333333";
    const filerTree = path.join(`${repo}.worktrees`, "repro", "filer-33333333333343338333333333333333");
    const job = path.join(`${repo}.filer-jobs`, id);
    fs.mkdirSync(job, { recursive: true });
    fs.writeFileSync(path.join(job, "owner.json"), JSON.stringify({ version: 2, id, owner: "session-a", tree: filerTree, state: "removed" }));
    recordCheckoutOwner(filerTree);
    const driver = checkoutDir(filerTree);
    await t.start();
    assert.deepEqual([fs.existsSync(job), fs.existsSync(driver)], [true, true]);
    t.settle("merged");
    await t.finished();
    assert.deepEqual([t.standing(), fs.existsSync(job), fs.existsSync(driver), other.standing()], [none, false, false, all]);
  });

  check("a sweep of finished sessions' leftovers that fails does not hold up the program", async () => {
    const dir = path.join(scratch, "failed-sweep");
    const lock = takeLock(dir, "wait");
    writeRecord(dir, { pr: 32, mainRoot: scratch, startedAt: new Date().toISOString(), limits: LIMITS, note: null, ended: null });
    let swept = 0;
    fs.mkdirSync(path.join(scratch, ".git"), { recursive: true });
    try {
      assert.equal(await watch(dir, lock, { pull: () => ({ state: "merged" }), tryCleanup: async () => ({ reason: null }), sweep: async () => { swept++; throw new Error("held"); } }), "done");
    } finally {
      lock.release();
    }
    assert.deepEqual([swept, fs.existsSync(path.join(dir, "record.json"))], [1, false]);
    assert.match(JSON.parse(fs.readFileSync(path.join(scratch, ".git", LOG_NAME), "utf8").trim().split("\n").at(-1)).failed, /after pull request #32 merged \(held\)/);
  });

  check("a pull request closed without merging keeps everything, and its record says why until the files are gone", async () => {
    const repo = repository();
    const t = ticketIn(repo, 2, 102);
    const got = await t.start();
    t.settle("closed");
    const record = await t.ended();
    holds(record.ended.why, "closed without merging, so nothing was removed");
    await until("the program exits", () => !alive(got.pid));
    assert.deepEqual(t.standing(), all);
    holds(await dryRun(repo), record.ended.why);
    holds(await preflight(repo), record.ended.why);
    git(repo, "worktree", "remove", "--force", t.tree);
    git(repo, "branch", "-D", t.branch);
    holds(await preflight(repo), "cleared  #102");
    assert.ok(!fs.existsSync(t.dir));
  });

  check("a process naming the worktree keeps everything, its reason is shown, launchers' leftovers still go, and the next preflight finishes", async () => {
    const repo = repository();
    const t = ticketIn(repo, 3, 103);
    const user = node(SLEEPER, [t.tree]);
    const gone = node(SLEEPER);
    const home = homeOf(identityOf(gone.pid));
    await stop(gone);
    const running = homeOf(identityOf(process.pid));
    await t.start();
    t.settle("merged");
    const record = await t.ended();
    holds(record.ended.why, `on the command line of pid ${user.pid}`);
    assert.deepEqual(t.standing(), all);
    assert.ok(!fs.existsSync(home), "a gone launcher's folder stays");
    assert.ok(fs.existsSync(path.join(running, "auth.json")), "a running launcher's folder went");
    fs.rmSync(running, { recursive: true });
    holds(await dryRun(repo), record.ended.why);
    holds(await preflight(repo), `on the command line of pid ${user.pid}`);
    assert.deepEqual(t.standing(), all);
    await stop(user);
    holds(await preflight(repo), "cleaned  #103");
    assert.deepEqual([t.standing(), fs.existsSync(t.dir)], [none, false]);
  }, { alone: true });

  check("uncommitted changes, and a commit the merge did not carry, keep everything with the reason", async () => {
    const repo = repository();
    const dirty = ticketIn(repo, 4, 104);
    const ahead = ticketIn(repo, 5, 105);
    await Promise.all([dirty.start(), ahead.start()]);
    fs.writeFileSync(path.join(dirty.tree, "unsaved.txt"), "work\n");
    dirty.settle("merged");
    ahead.settle("merged");
    git(ahead.tree, "commit", "-q", "--allow-empty", "-m", "later");
    const records = [await dirty.ended(), await ahead.ended()];
    if (!/later|did not carry/.test(records[1].ended.why)) assert.fail(records[1].ended.why);
    holds(records[0].ended.why, "has uncommitted changes (1 file)");
    assert.deepEqual([dirty.standing(), ahead.standing()], [all, all]);
    const shown = [await dryRun(repo), await preflight(repo)];
    for (const text of shown) for (const r of records) holds(text, r.ended.why.split("something stays: ").at(-1).split("after the last try ").at(-1));
    fs.rmSync(path.join(dirty.tree, "unsaved.txt"));
    git(ahead.tree, "reset", "-q", "--hard", ahead.pull.sha);
    await preflight(repo);
    assert.deepEqual([dirty.standing(), ahead.standing()], [none, none]);
  });

  check("a record whose program is dead, or whose pid is another process now, is picked up by the next preflight", async () => {
    const repo = repository();
    const t = ticketIn(repo, 6, 106);
    const got = await t.start();
    process.kill(got.pid, "SIGKILL");
    await until("the program dies", () => !alive(got.pid));
    holds(await dryRun(repo), `stopped  #106 (${t.tree})  its program is no longer running`);
    const lock = path.join(t.dir, "lock");
    fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, "utf8")), pid: process.pid, start: "another start" }));
    assert.equal(holderOf(t.dir).state, "dead");
    holds(await preflight(repo), "started  #106");
    const second = holderOf(t.dir);
    assert.deepEqual([second.state, second.pid !== got.pid && second.pid !== process.pid], ["live", true]);
    holds(await preflight(repo), `#106 (${t.tree})  pid ${second.pid}`);
    process.kill(second.pid, "SIGKILL");
    await until("the second program dies", () => !alive(second.pid));
    t.settle("merged");
    holds(await preflight(repo), "cleaned  #106");
    assert.deepEqual([t.standing(), fs.existsSync(t.dir)], [none, false]);
  });

  check("the program ends at its age limit and leaves its record, which the next preflight takes up", async () => {
    const repo = repository();
    const t = ticketIn(repo, 7, 107);
    const got = await t.start({ maxAgeMs: 1500 });
    const record = await t.ended();
    holds(record.ended.why, "age limit");
    holds(record.ended.why, "pull request #107 is open");
    await until("the program exits", () => !alive(got.pid));
    assert.deepEqual(t.standing(), all);
    writeRecord(t.dir, { ...record, limits: { ...record.limits, maxAgeMs: CHECK_MS } });
    holds(await preflight(repo), "started  #107");
    t.settle("merged");
    await t.finished();
    assert.deepEqual(t.standing(), none);
  });

  check("retries stop after their limit, and a failed read of the pull request is not taken for a merge", async () => {
    const dir = path.join(scratch, "timing");
    let clock = Date.parse("2026-01-01T00:00:00Z");
    const record = { pr: 9, mainRoot: scratch, worktree: "x", startedAt: new Date(clock).toISOString(), limits: { pollMs: 1, retryMs: 1, retryForMs: 3000, maxAgeMs: 60_000 }, note: null, ended: null };
    const lock = takeLock(dir, "wait");
    writeRecord(dir, record);
    const answers = [{ err: "offline" }, { state: "open" }];
    let tries = 0;
    const outcome = await watch(dir, lock, {
      now: () => (clock += 1000),
      pull: () => answers.shift() ?? { state: "merged" },
      tryCleanup: async () => { assert.equal(answers.length, 0); tries++; return { reason: "a guard" }; },
    });
    assert.equal(outcome, "ended");
    assert.ok(tries > 1 && tries < 5, `${tries} tries`);
    assert.match(readRecord(dir).ended.why, /a guard$/);
    lock.release();
  });

  check("a writer of a coordinated run starts none", async () => {
    const repo = repository();
    const t = ticketIn(repo, 8, 108);
    const pointers = path.join(repo, ".git", "orchestrate-issues");
    const run = path.join(scratch, "run.json");
    fs.mkdirSync(pointers);
    fs.writeFileSync(run, JSON.stringify({ issue: 50, title: "ORCH #50", tickets: { 8: { owner: null } } }));
    fs.writeFileSync(path.join(pointers, "run-50.json"), JSON.stringify({ record: run }));
    const got = await t.start();
    fs.rmSync(pointers, { recursive: true });
    assert.equal(got.started, false);
    holds(t.said.join("\n"), 'a ticket of the coordinated run "ORCH #50"');
    assert.ok(!fs.existsSync(t.dir));
  });

  check("a pull request of another branch starts none", async () => {
    const repo = repository();
    const t = ticketIn(repo, 9, 109);
    t.pull.branch = "fix/9-other";
    publish();
    await assert.rejects(t.start(), /has the head fix\/9-other, not this worktree's fix\/9-work/);
    assert.ok(!fs.existsSync(t.dir));
  });

  check("without the scripts on origin/main the main checkout's are used, and with neither the record waits for the next session", async () => {
    const own = ticketIn(repository({ code: "checkout" }), 10, 110);
    const got = await own.start();
    assert.ok(got.started);
    own.settle("merged");
    await own.finished();
    assert.deepEqual(own.standing(), none);
    const bare = ticketIn(repository({ code: "none" }), 11, 111);
    assert.equal((await bare.start()).started, false);
    holds(readRecord(bare.dir).ended.why, "neither origin/main nor the main checkout has");
    holds(await dryRun(bare.repo), "neither origin/main nor the main checkout has");
    assert.deepEqual(bare.standing(), all);
  });

  check("an empty lock a killed cleanup left does not stop the unattended one", async () => {
    const alone = repository();
    const t = ticketIn(alone, 12, 112);
    const lock = path.join(alone, ".git", "clean-worktrees.lock");
    fs.writeFileSync(lock, "");
    const before = new Date(Date.now() - os.uptime() * 1000 - 3_600_000);
    fs.utimesSync(lock, before, before);
    await t.start();
    t.settle("merged");
    await t.finished();
    assert.deepEqual(t.standing(), none);
    assert.ok(!fs.existsSync(lock));
    assert.ok(!fs.existsSync(recordsRoot(alone)), "the records folder stays");
  });

  const SERVER = `require("node:net").createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1", function () { console.log(this.address().port); }); setTimeout(() => process.exit(), ${CHECK_MS})`;
  const serve = async () => {
    const child = node(SERVER, [], { detached: process.platform !== "win32" });
    const port = Number(await new Promise((resolve) => child.stdout.once("data", (d) => resolve(String(d)))));
    return { child, port, record: { url: `http://localhost:${port}`, pid: child.pid, port, ports: { editor: port }, startedAt: Date.now(), session: "session-a" } };
  };
  const session = node(SLEEPER);
  const owner = { pid: session.pid, startedMs: await processStartedMs(session.pid) };

  check("a server only this session used is stopped though the session still runs, once no browser is connected", async () => {
    const repo = repository();
    const t = ticketIn(repo, 13, 113);
    const s = await serve();
    const state = path.join(sessionDir({ root: t.tree, session: "session-a" }), "state.json");
    fs.mkdirSync(path.dirname(state), { recursive: true });
    fs.writeFileSync(state, JSON.stringify({ ...s.record, owners: [owner] }));
    const browser = node(`require("node:net").connect(${s.port}, "127.0.0.1", () => console.log("on")); ${SLEEPER}`);
    await new Promise((resolve) => browser.stdout.once("data", resolve));
    await t.start({ retryForMs: 600_000 }, { CLAUDE_PID: String(session.pid) });
    t.settle("merged");
    await until(() => JSON.stringify(readRecord(t.dir)), () => readRecord(t.dir).note?.text.includes(`still has a browser or another program connected (pid ${browser.pid})`));
    assert.deepEqual(t.standing(), all);
    assert.ok(alive(s.child.pid));
    await stop(browser);
    await t.finished();
    assert.deepEqual([t.standing(), alive(session.pid)], [none, true]);
    await until("the server stops", () => !alive(s.child.pid));
  });

  check("a server with a second owner is kept, and so is the worktree, with that reason", async () => {
    const repo = repository();
    const t = ticketIn(repo, 14, 114);
    const s = await serve();
    fs.writeFileSync(path.join(t.tree, ".agents", "skills", "drive-vscode-web", ".state.json"), JSON.stringify({ ...s.record, owners: [owner, { person: true }] }));
    await t.start({}, { CLAUDE_PID: String(session.pid) });
    t.settle("merged");
    const { ended } = await t.ended();
    holds(ended.why, `its drive-vscode-web server (pid ${s.child.pid}`);
    holds(ended.why, `is not only this session's: its record names pid ${session.pid}, a person`);
    assert.deepEqual([t.standing(), alive(s.child.pid)], [all, true]);
  });

  check("an owner that cannot be checked is not taken for this session", () => {
    const mine = { pid: 5, startedMs: 100_000 };
    assert.equal(isOnlyOwner([{ pid: 5, startedMs: 101_000 }], mine), true);
    assert.equal(isOnlyOwner([{ session: "a" }], { session: "a" }), true);
    for (const owners of [undefined, [], [{ pid: 5, startedMs: null }], [{ pid: 5, startedMs: 900_000 }], [{ pid: 6, startedMs: 100_000 }], [{ person: true }], [{ session: "a" }], [{}], [mine, { session: "a" }]]) assert.equal(isOnlyOwner(owners, mine), false, JSON.stringify(owners));
    assert.equal(isOnlyOwner([{ person: true }], { person: true }), false);
  });

  check("each platform's connection listing is read", () => {
    const row = { local: "127.0.0.1:50000", peer: "127.0.0.1:38000", pid: 42 };
    assert.deepEqual(parseConnections("  Proto  Local\r\n  TCP    127.0.0.1:38000   0.0.0.0:0   LISTENING   7\r\n  TCP    127.0.0.1:50000   127.0.0.1:38000   ESTABLISHED   42\r\n", "win32"), [row]);
    assert.deepEqual(parseConnections('LISTEN 0 511 127.0.0.1:38000 0.0.0.0:*\nESTAB 0 0 127.0.0.1:50000 127.0.0.1:38000 users:(("chrome",pid=42,fd=9))\n', "linux"), [row]);
    assert.deepEqual(parseConnections("p42\nf9\nn127.0.0.1:50000->127.0.0.1:38000\n", "darwin"), [row]);
  });

  check("of several programs started for one record one holds it, also over a dead one's lock", async () => {
    const repo = repository();
    const dir = path.join(scratch, "contended");
    const dead = node(SLEEPER);
    const start = identityOf(dead.pid).start;
    await stop(dead);
    fs.mkdirSync(dir);
    for (const name of ["lock", "lock.change", "lock.change.change"]) fs.writeFileSync(path.join(dir, name), JSON.stringify({ token: "old", pid: dead.pid, start, doing: "wait" }));
    const module = new URL("../../../skills/clean-worktrees/after-merge-records.mjs", import.meta.url).href;
    const code = `import { takeLock } from ${JSON.stringify(module)}; const got = takeLock(process.argv[1], "wait"); console.log(got.taken); setTimeout(() => {}, got.taken ? 600000 : 0);`;
    const took = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", code, dir], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
      children.push(child);
      child.stdout.once("data", (d) => resolve(String(d).trim()));
    })));
    assert.deepEqual(took.sort(), ["false", "false", "false", "false", "false", "true"]);
  });

  check("another directory at the worktree's path is kept", async () => {
    const repo = repository();
    const t = ticketIn(repo, 15, 115);
    await t.start();
    git(repo, "worktree", "remove", "--force", t.tree);
    fs.mkdirSync(t.tree, { recursive: true });
    const file = path.join(t.tree, "someone-elses.txt");
    fs.writeFileSync(file, "keep");
    t.settle("merged");
    holds((await t.ended()).ended.why, `another directory stands at ${t.tree} now`);
    assert.equal(fs.readFileSync(file, "utf8"), "keep");
  });

  check("work that arrives while the cleanup waits for its lock is kept", async () => {
    const repo = repository();
    const t = ticketIn(repo, 16, 116);
    const got = await t.start();
    const record = readRecord(t.dir);
    process.kill(got.pid, "SIGKILL");
    t.settle("merged");
    const late = {
      commit: () => git(t.tree, "commit", "-q", "--allow-empty", "-m", "late"),
      branch: () => git(t.tree, "switch", "-q", "-c", "fix/16-other", t.pull.sha),
    };
    for (const [change, why] of [["commit", "has work the merge did not carry"], ["branch", "has fix/16-other checked out now"]]) {
      git(t.tree, "reset", "-q", "--hard", t.pull.sha);
      let changed = false;
      const lockApply = (...args) => {
        if (!changed) late[change]();
        changed = true;
        return liveDeps.lockApply(...args);
      };
      holds((await attempt(record, { lockApply })).reason, why);
      assert.ok(changed && t.standing().tree && t.standing().branch, change);
    }
  });

  check("the lock is never free while a program starts, so a start or preflight then leaves it alone", async () => {
    const repo = repository();
    const t = ticketIn(repo, 17, 117);
    let over = false;
    const first = t.start().finally(() => { over = true; });
    let unlocked = 0;
    for (; !over; await sleep(5)) if (fs.existsSync(path.join(t.dir, "record.json")) && !fs.readdirSync(t.dir).includes("lock")) unlocked++;
    const got = await first;
    assert.equal(unlocked, 0, "the lock was free while the program was starting");
    assert.deepEqual([got.started, (await t.start()).started, holderOf(t.dir).pid], [true, false, got.pid]);
    holds(await preflight(repo), "running  #117");
    t.settle("merged");
    await t.finished();
    assert.deepEqual(t.standing(), none);
  });

  check("a lock is handed over once, and never taken from a live program or brought back with its directory", () => {
    const dir = path.join(scratch, "handed");
    const first = takeLock(dir, "start");
    dropDead(path.join(dir, "lock"), "a dead program's lock, read earlier");
    assert.ok(first.mine());
    const second = takeOver(dir, first.token, "wait");
    assert.deepEqual([first.mine(), second.mine(), lockRow(dir).doing, takeOver(dir, first.token, "wait")], [false, true, "wait", null]);
    first.release();
    assert.ok(second.mine());
    removeRecordDir(scratch, dir);
    second.release();
    assert.deepEqual([takeOver(dir, second.token, "wait"), takeLock(dir, "resume", { create: false }).gone, fs.existsSync(dir)], [null, true, false]);
  });

  check("a server whose record names no port is kept", async () => {
    const tree = path.join(scratch, "no-port");
    const server = node(SLEEPER);
    const at = path.join(tree, ".agents", "skills", "drive-vscode-web");
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, ".state.json"), JSON.stringify({ pid: server.pid, owners: [owner] }));
    holds(stopSessionServers(tree, owner, liveDeps), "records no port");
    assert.ok(alive(server.pid));
  });

  check("a record is written although another process has it open for a moment", async () => {
    const dir = path.join(scratch, "open-while-written");
    fs.mkdirSync(dir);
    writeRecord(dir, { at: 0 });
    const holder = node("const fd = require('node:fs').openSync(process.argv[1]); process.stdout.write('open'); setTimeout(() => {}, 1000);", [path.join(dir, "record.json")]);
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    writeRecord(dir, { at: 1 });
    assert.deepEqual([readRecord(dir), fs.readdirSync(dir)], [{ at: 1 }, ["record.json"]]);
    await stop(holder);
  });

  check("a removal git stops part-way is tried again with its reason, and the next try finishes it, unless a file was written since", async () => {
    const repo = repository();
    const t = ticketIn(repo, 41, 141);
    const got = await t.start();
    const record = readRecord(t.dir);
    process.kill(got.pid, "SIGKILL");
    t.settle("merged");
    const probe = path.join(t.tree, ".git");
    const file = path.join(t.tree, ".gitignore");
    let stops = 0;
    const exec = (cmd, args, ...rest) => {
      const at = cmd === "git" ? args.indexOf("worktree") : -1;
      if (at < 0 || args[at + 1] !== "remove") return liveDeps.exec(cmd, args, ...rest);
      stops++;
      fs.rmSync(git(t.tree, "rev-parse", "--absolute-git-dir"), { recursive: true });
      fs.unlinkSync(file);
      return { status: 255, out: "", err: `error: failed to delete '${t.tree}': Filename too long` };
    };
    const first = await attempt(record, { exec });
    holds(first.reason, "git worktree remove stopped part-way (error: failed to delete");
    assert.match(first.reason, /^failed\b.*nothing more was removed; once nothing holds it, .*--remove <path>. deletes it$/);
    assert.deepEqual([stops, t.standing(), fs.existsSync(probe), fs.existsSync(file)], [1, all, true, false], first.lines.join("\n"));
    assert.ok(!git(repo, "worktree", "list", "--porcelain").includes("41-work"), "git still lists the worktree");
    const mine = path.join(t.tree, "notes-written-after-the-stop.txt");
    fs.writeFileSync(mine, "later work");
    for (const kept of [await attempt(record), await attempt(record)]) {
      holds(kept.reason, "notes-written-after-the-stop.txt in it was written after that");
      assert.deepEqual([t.standing(), fs.existsSync(mine)], [all, true], kept.lines.join("\n"));
    }
    fs.unlinkSync(mine);
    const last = await attempt(record);
    assert.deepEqual([last.reason, t.standing()], [null, none], last.lines.join("\n"));
  });

  for (const [state, gone] of [["git holds", [".git"]], ["git dropped", ["record"]], ["git dropped after its .git", [".git", "record"]]]) {
    check(`a removal killed inside git worktree remove, whose record ${state}, is finished by the next try, unless a file was written since`, async () => {
      const repo = repository();
      const dropped = gone.includes("record");
      const n = dropped ? 42 + gone.length : 42;
      const t = ticketIn(repo, n, 100 + n);
      const got = await t.start();
      const record = readRecord(t.dir);
      process.kill(got.pid, "SIGKILL");
      t.settle("merged");
      const exec = (cmd, args, ...rest) => {
        if (cmd !== "git" || !args.includes("worktree") || !args.includes("remove")) return liveDeps.exec(cmd, args, ...rest);
        const its = git(t.tree, "rev-parse", "--absolute-git-dir");
        for (const name of [".gitignore", ...gone.filter((name) => name === ".git")]) fs.unlinkSync(path.join(t.tree, name));
        if (dropped) fs.rmSync(its, { recursive: true });
        throw new Error("killed here");
      };
      holds((await attempt(record, { exec })).reason, "killed here");
      const late = path.join(t.tree, "late.txt");
      fs.writeFileSync(late, "work");
      const kept = await attempt(record);
      holds(kept.reason, dropped ? "late.txt in it was written after that" : "has uncommitted changes (1 file)");
      assert.deepEqual([t.standing(), fs.existsSync(late)], [all, true], kept.lines.join("\n"));
      fs.unlinkSync(late);
      const last = await attempt(record);
      assert.deepEqual([last.reason, t.standing()], [null, none], last.lines.join("\n"));
    });
  }

  check("a full disk stops the log and the record, not the removal", async () => {
    const repo = repository();
    const t = ticketIn(repo, 18, 118);
    const got = await t.start();
    const record = readRecord(t.dir);
    process.kill(got.pid, "SIGKILL");
    t.settle("merged");
    const full = () => { throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
    const { reason, launchers, lines } = await attempt(record, { appendLog: full });
    assert.deepEqual([reason, launchers, t.standing()], [null, true, none], lines.join("\n"));
    const dir = path.join(scratch, "full");
    const lock = takeLock(dir, "wait");
    writeRecord(dir, { pr: 18, mainRoot: scratch, startedAt: new Date().toISOString(), limits: { pollMs: 1, retryMs: 1, retryForMs: 0, maxAgeMs: 60_000 }, note: null, ended: null });
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, ...rest) => (String(file).startsWith(path.join(dir, "record.json.")) ? full() : write(file, ...rest));
    let tries = 0;
    try {
      assert.equal(await watch(dir, lock, { pull: () => ({ state: tries ? "merged" : "open" }), tryCleanup: async () => ({ reason: null }), sweep: async () => {}, now: () => { tries++; return Date.now(); } }), "done");
    } finally {
      fs.writeFileSync = write;
      lock.release();
    }
  });

  check("a clone in the writer directory stays while it has work of its own, and another folder beside the directory holds nothing up", async () => {
    const repo = repository();
    const t = ticketIn(repo, 19, 119);
    const copy = path.join(t.writer, "copy");
    git(scratch, "-c", `url.${path.join(repo, "..", "origin.git")}.insteadOf=${GITHUB}`, "clone", "-q", "-b", t.branch, GITHUB, copy);
    git(copy, "commit", "-q", "--allow-empty", "-m", "only in the clone");
    const beside = path.join(path.dirname(t.writer), "notes");
    fs.mkdirSync(beside);
    fs.writeFileSync(path.join(beside, "note.txt"), "keep");
    await t.start();
    t.settle("merged");
    const { ended } = await t.ended();
    holds(ended.why, `it holds a .git at ${copy}, which has `);
    assert.ok(!ended.why.includes(beside), ended.why);
    assert.deepEqual(t.standing(), { ...none, writer: true });
    git(copy, "reset", "-q", "--hard", t.pull.sha);
    git(copy, "reflog", "expire", "--expire=now", "--all");
    holds(await preflight(repo), "cleaned  #119");
    assert.deepEqual([t.standing(), fs.existsSync(t.dir), fs.existsSync(path.join(beside, "note.txt"))], [none, false, true]);
  });

  check("a writer directory in the ticket's folder goes with the rest of that folder, and a folder left in the recorded scratch directory holds nothing up", async () => {
    const repo = repository();
    const t = ticketIn(repo, 20, 120);
    const pad = path.dirname(t.writer), folder = path.join(`${repo}.writer-jobs`, "issue-20"), another = path.join(`${repo}.writer-jobs`, "issue-21", "writer-21-x");
    for (const dir of [folder, another]) fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(t.writer, path.join(folder, path.basename(t.writer)));
    fs.writeFileSync(path.join(folder, "filer-20-body.md"), "a body");
    fs.writeFileSync(path.join(folder, "scratch-abcdef.json"), JSON.stringify({ issue: 20, session: "session-a", scratch: path.dirname(pad) }));
    fs.writeFileSync(path.join(path.dirname(pad), "brief.md"), "left over");
    fs.mkdirSync(path.join(pad, "notes"));
    await start({ pr: 120, artifacts: path.join(folder, path.basename(t.writer)), cwd: t.tree, limits: { ...LIMITS, pollMs: 200, retryMs: 300, retryForMs: 0 }, env: process.env }, () => {});
    t.settle("merged");
    await t.finished();
    assert.deepEqual([t.standing(), fs.readdirSync(folder), fs.readdirSync(path.dirname(pad)), fs.existsSync(path.join(pad, "notes")), fs.existsSync(another)], [none, ["scratch-abcdef.json"], ["w"], true, true]);
  });

  check("a writer directory behind a linked scratch directory stays, and the program says that the link is why", async () => {
    const repo = repository();
    const t = ticketIn(repo, 22, 122);
    const pad = path.dirname(path.dirname(t.writer)), elsewhere = path.join(path.dirname(repo), "elsewhere");
    fs.renameSync(pad, elsewhere);
    fs.symlinkSync(elsewhere, pad, process.platform === "win32" ? "junction" : "dir");
    await t.start();
    t.settle("merged");
    const { ended } = await t.ended();
    holds(ended.why, `${pad} is a link, so what is in it lies somewhere else`);
    assert.deepEqual([t.standing(), fs.existsSync(path.join(elsewhere, "w", path.basename(t.writer), "owner.json"))], [{ ...none, writer: true }, true]);
    fs.unlinkSync(pad);
  });

  const LINK = process.platform === "win32" ? "junction" : "dir";
  const LIMITS_HERE = { ...LIMITS, maxAgeMs: CHECK_MS, pollMs: 200, retryMs: 300, retryForMs: 0 };
  const recordedTicket = (issue, number) => {
    const repo = repository();
    const t = ticketIn(repo, issue, number);
    const pad = path.dirname(path.dirname(t.writer)), folder = path.join(`${repo}.writer-jobs`, `issue-${issue}`);
    fs.mkdirSync(folder, { recursive: true });
    const artifacts = path.join(folder, path.basename(t.writer));
    fs.renameSync(t.writer, artifacts);
    fs.rmdirSync(path.dirname(t.writer));
    fs.writeFileSync(path.join(folder, "scratch-abcdef.json"), JSON.stringify({ issue, session: "session-a", scratch: pad }));
    const make = (name, under = pad) => {
      const dir = path.join(under, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "note.txt"), name);
      return dir;
    };
    const said = [];
    return {
      ...t, pad, folder, artifacts, make, said,
      begin: () => start({ pr: number, artifacts, cwd: t.tree, limits: LIMITS_HERE, env: process.env }, () => {}),
      name: (...folders) => nameScratch({ pr: number, artifacts, folders, cwd: t.tree }, (line) => said.push(line)),
    };
  };

  check("folders the session named go after the merge with the scratch record and ticket folder that waited for them", async () => {
    const t = recordedTicket(50, 150);
    const named = [t.make("compare"), t.make("probe")];
    fs.writeFileSync(path.join(t.pad, "brief.md"), "left over");
    await t.begin();
    const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, ".agents/skills/clean-worktrees/after-merge.mjs"), "scratch", "--pr", "150", "--artifacts", t.artifacts, ...args], { cwd: t.tree, encoding: "utf8", windowsHide: true });
    const listed = cli();
    assert.equal(listed.status, 0, listed.stderr);
    for (const dir of named) holds(listed.stdout, `unnamed  ${dir}`);
    const first = cli("--folder", named[0]);
    assert.equal(first.status, 0, first.stderr);
    holds(first.stdout, `named    ${named[0]}`);
    holds(first.stdout, `unnamed  ${named[1]}`);
    assert.deepEqual(t.name(named[1], named[1]), { named, unnamed: [] });
    assert.deepEqual(t.name(), { named, unnamed: [] }, "a later listing drops no name");
    holds((await attempt(readRecord(t.dir))).reason, "is open, not merged");
    assert.ok(named.every((dir) => fs.existsSync(dir)), "a named folder went before the merge");
    t.settle("merged");
    await t.finished();
    assert.deepEqual([t.standing(), fs.readdirSync(t.pad), fs.existsSync(t.folder)], [none, [], false]);
  });

  check("a folder nobody named is printed and stays", async () => {
    const t = recordedTicket(51, 151);
    const mine = t.make("mine"), other = t.make("other");
    await t.begin();
    assert.deepEqual(t.name(mine), { named: [mine], unnamed: [other] });
    holds(t.said.join("\n"), `unnamed  ${other}`);
    holds(t.said.at(-1), "nothing removes an unnamed folder");
    t.settle("merged");
    await t.finished();
    assert.deepEqual([t.standing(), fs.readdirSync(t.pad), fs.readdirSync(t.folder)], [none, ["other"], ["scratch-abcdef.json"]]);
  });

  check("only a whole folder of the session's own recorded scratch directory can be named, and one refusal names none", async () => {
    const t = recordedTicket(52, 152);
    const mine = t.make("mine"), deeper = t.make("deeper", mine), beside = t.make("beside", path.join(t.pad, "w"));
    fs.mkdirSync(path.join(t.pad, "w", "launch-52-old"));
    const elsewhere = path.join(path.dirname(t.repo), "elsewhere"), behind = path.join(t.pad, "linked");
    const target = t.make("target", elsewhere);
    fs.symlinkSync(elsewhere, behind, LINK);
    const theirs = path.join(temp, "claude", "s", String(200000000052), "scratchpad"), foreign = t.make("theirs", theirs);
    fs.writeFileSync(path.join(t.folder, "scratch-earlier.json"), JSON.stringify({ issue: 52, session: "session-b", scratch: theirs }));
    assert.throws(() => t.name(mine), /no program waits for pull request #152/);
    await t.begin();
    const outside = /not in a scratch directory that this session's ticket folder records/;
    for (const [folder, why] of [
      [target, outside], [foreign, outside], [t.artifacts, outside], [path.join(t.pad, "..", "beside"), outside],
      [t.pad, /the session's scratch directory itself/],
      [behind, /linked is a link/], [path.join(behind, "target"), /linked is a link/],
      [beside, /not one of the folders listed/], [deeper, /not one of the folders listed/], [path.join(mine, "note.txt"), /not one of the folders listed/],
      [path.join(t.pad, "absent"), /does not exist/],
    ]) assert.throws(() => t.name(mine, folder), why, folder);
    assert.deepEqual(t.name(), { named: [], unnamed: [mine, beside] }, "a refused call named a folder");
    fs.unlinkSync(behind);
  });

  check("a named folder a guard keeps stays with its reason, the ticket's other files go, and the next preflight finishes", async () => {
    const t = recordedTicket(53, 153);
    const [plain, repo, tree, held, run] = ["plain", "repo", "tree", "held", "run"].map((name) => t.make(name));
    git(repo, "init", "-q");
    fs.rmSync(tree, { recursive: true });
    git(t.repo, "worktree", "add", "-q", "--detach", tree, "origin/main");
    const pointers = path.join(t.repo, ".git", "orchestrate-issues");
    fs.mkdirSync(pointers);
    fs.writeFileSync(path.join(run, "run.json"), JSON.stringify({ issue: 90, title: "ORCH #90", tickets: {} }));
    fs.writeFileSync(path.join(pointers, "acme_widget-90.json"), JSON.stringify({ record: path.join(run, "run.json") }));
    const user = node(SLEEPER, [held]);
    await t.begin();
    t.name(plain, repo, tree, held, run);
    t.settle("merged");
    const { ended } = await t.ended();
    for (const part of [`${repo} (`, "holds a .git", `${tree} is a registered worktree`, `on the command line of pid ${user.pid}`, "acme_widget-90.json names its run record"]) holds(ended.why, part);
    assert.ok(!ended.why.includes(plain), ended.why);
    assert.deepEqual([t.standing(), fs.readdirSync(t.pad).sort(), fs.readdirSync(t.folder)], [none, ["held", "repo", "run", "tree"], ["scratch-abcdef.json"]]);
    await stop(user);
    git(t.repo, "worktree", "remove", "--force", tree);
    fs.rmSync(path.join(repo, ".git"), { recursive: true });
    fs.rmSync(pointers, { recursive: true });
    holds(await preflight(t.repo), "cleaned  #153");
    assert.deepEqual([fs.readdirSync(t.pad), fs.existsSync(t.folder), fs.existsSync(t.dir)], [[], false, false]);
  }, { alone: true });

  check("a folder named while the cleanup ends keeps the program's record until it is gone, and a record that went takes no name", async () => {
    const dir = path.join(scratch, "named-late"), folders = ["one", "two"].map((name) => path.join(scratch, `late-${name}`));
    for (const folder of folders) fs.mkdirSync(folder);
    const lock = takeLock(dir, "wait");
    writeRecord(dir, { pr: 56, mainRoot: scratch, startedAt: new Date().toISOString(), limits: { pollMs: 1, retryMs: 1, retryForMs: 600_000, maxAgeMs: 600_000 }, note: null, ended: null });
    const add = (folder) => addNamedFolders(dir, (before) => [...before, folder]);
    let tries = 0;
    const outcome = await watch(dir, lock, {
      pull: () => ({ state: "merged" }),
      tryCleanup: async () => {
        if (tries++) holds(readRecord(dir).note.text, `the session named ${folders[tries - 2]} while the cleanup ran`);
        for (const folder of tries > 1 ? namedFolders(dir) : []) fs.rmSync(folder, { recursive: true, force: true });
        return { reason: null };
      },
      sweep: async () => { if (folders[tries - 1]) assert.deepEqual(add(folders[tries - 1]), folders.slice(0, tries)); },
    });
    lock.release();
    assert.deepEqual([outcome, tries, folders.some((folder) => fs.existsSync(folder)), fs.existsSync(dir), add(folders[0]), fs.existsSync(dir)], ["done", 3, false, false, null, false]);
  });

  check("folders named by several calls at once are all kept", async () => {
    const dir = path.join(scratch, "named-at-once");
    fs.mkdirSync(dir);
    writeRecord(dir, { pr: 57 });
    const module = new URL("../../../skills/clean-worktrees/after-merge-records.mjs", import.meta.url).href;
    const code = `import { addNamedFolders } from ${JSON.stringify(module)}; for (let i = 0; i < 5; i++) addNamedFolders(process.argv[1], (before) => [...before, process.argv[2] + i]);`;
    const names = ["a", "b", "c", "d"].map((name) => path.join(scratch, name));
    const ended = await Promise.all(names.map((name) => new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", code, dir, name], { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
      children.push(child);
      child.once("exit", resolve);
    })));
    assert.deepEqual([ended, namedFolders(dir).sort()], [[0, 0, 0, 0], names.flatMap((name) => [0, 1, 2, 3, 4].map((i) => name + i))]);
  });

  check("a coordinated ticket and another ticket's program take no names, and a session that recorded no scratch directory is told so", async () => {
    const t = recordedTicket(54, 154);
    const mine = t.make("mine");
    const got = await t.begin();
    process.kill(got.pid, "SIGKILL");
    await until("the program dies", () => !alive(got.pid));
    const pointers = path.join(t.repo, ".git", "orchestrate-issues"), run = path.join(scratch, "run-54.json");
    fs.mkdirSync(pointers);
    fs.writeFileSync(run, JSON.stringify({ issue: 91, title: "ORCH #91", tickets: { 54: {} } }));
    fs.writeFileSync(path.join(pointers, "acme_widget-91.json"), JSON.stringify({ record: run }));
    assert.throws(() => t.name(mine), /a ticket of the coordinated run "ORCH #91"/);
    fs.rmSync(pointers, { recursive: true });
    const record = readRecord(t.dir);
    writeRecord(t.dir, { ...record, ticket: 55 });
    assert.throws(() => t.name(mine), /cleans up #55, not #54/);
    writeRecord(t.dir, { ...record, ended: { at: record.startedAt, state: "closed", why: "closed" } });
    assert.throws(() => t.name(mine), /no program waits for pull request #154 \(it was closed without merging\)/);
    writeRecord(t.dir, record);
    fs.rmSync(path.join(t.folder, "scratch-abcdef.json"));
    assert.deepEqual(t.name(), { named: [], unnamed: [] });
    holds(t.said.join("\n"), "records no scratch directory of this session");
    assert.throws(() => t.name(mine), /not in a scratch directory/);
  });

  for (const one of aloneCases) await runCase(one);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (cases.length) await runCase(cases.shift());
  }));
} finally {
  for (const dir of fs.readdirSync(scratch)) {
    const root = path.join(scratch, dir, "repo", ".git", "after-merge");
    if (!fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root)) {
      const { state, pid } = holderOf(path.join(root, name));
      if (state === "live" && pid !== process.pid) killIfRunning(pid);
    }
  }
  for (const child of children) await stop(child);
  await until("the check's after-merge programs end", () => {
    const { ok, list } = liveDeps.processes();
    const left = (list ?? []).filter((p) => p.pid !== process.pid && p.cmd.includes("after-merge.mjs") && p.cmd.includes(path.basename(path.dirname(scratch))) && p.cmd.includes("record.json"));
    for (const p of left) killIfRunning(p.pid);
    return ok && !left.length;
  }, 60_000);
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
