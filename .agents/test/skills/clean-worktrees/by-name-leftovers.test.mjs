import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { LOG_NAME, jobRootOf, liveDeps, main, readLogRows } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { CHECKOUT_OWNER_FILE, PROFILE_CLAIM_FILE, checkoutDir, recordCheckoutOwner } from "../../../skills/drive-web-editor/session-dir.mjs";

const SESSION_PID = 4242;
const GITHUB = "https://github.com/acme/widget.git";
const CLOSED_PULLS = '.[] | [.number, .head.sha, .merged_at // "-", .closed_at] | @tsv';
const CLOSED_AT = "2026-01-02T03:04:05Z";
const failures = [];
const wanted = process.argv[2] ?? "";

async function check(name, body) {
  if (!name.includes(wanted)) return;
  try {
    await body(shared);
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL: ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
  }
}

function fixture(base) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
    return r.stdout.trim();
  };
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  const driverHome = path.join(base, "driver");
  git(base, "init", "-q", "--bare", "origin.git");
  git(base, "init", "-q", "repo");
  git(repo, "config", `url.${origin}.insteadOf`, GITHUB);
  git(repo, "remote", "add", "origin", GITHUB);
  git(repo, "commit", "-q", "--allow-empty", "-m", "one");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");

  const f = { base, repo, origin, git, driverHome, pulls: [], ghFails: false, live: new Set(), processes: [] };
  f.tree = (branch) => path.join(`${repo}.worktrees`, branch);
  f.driver = (branch) => checkoutDir(f.tree(branch), { IMPOWER_DRIVER_HOME: driverHome });
  f.job = (number) => path.join(jobRootOf(repo), `pr-${number}`);
  f.hasBranch = (branch) => git(repo, "for-each-ref", `refs/heads/${branch}`) !== "";
  let merged = "origin/main";
  f.ticket = (branch, number, { open = false } = {}) => {
    const tree = f.tree(branch);
    git(repo, "worktree", "add", "-q", "-b", branch, tree, merged);
    git(tree, "commit", "-q", "--allow-empty", "-m", branch);
    git(tree, "push", "-q", pathToFileURL(origin).href, branch, ...(open ? [] : [`${branch}:main`]));
    const sha = git(tree, "rev-parse", "HEAD");
    if (!open) merged = sha;
    f.pulls.push({ number, ref: branch, sha, merged: !open, state: open ? "open" : "closed" });
    recordCheckoutOwner(tree, { IMPOWER_DRIVER_HOME: driverHome });
    fs.mkdirSync(path.join(f.driver(branch), "session", "profile"), { recursive: true });
    fs.mkdirSync(f.job(number), { recursive: true });
    fs.writeFileSync(path.join(f.job(number), "round-1.journal.jsonl"), `${JSON.stringify({ event: "coordinator", pid: SESSION_PID })}\n`);
    return tree;
  };
  const gh = (args) => {
    if (f.ghFails) return { status: 1, out: "", err: "gh: not signed in" };
    const issue = /\/issues\/(\d+)$/.exec(args[1]);
    if (issue) return { status: 0, out: `${f.pulls.find((p) => p.number === Number(issue[1])).state} PR`, err: "" };
    const query = new URLSearchParams(args[1].split("?")[1]);
    const found = f.pulls.filter((p) => query.get("head") === `acme:${p.ref}` && (query.get("state") === "all" || p.state === query.get("state")));
    const lines = args[3] === CLOSED_PULLS ? found.map((p) => [p.number, p.sha, p.merged ? CLOSED_AT : "-", CLOSED_AT].join("\t")) : found.map((p) => `${p.number} ${p.ref}`);
    return { status: 0, out: lines.join("\n"), err: "" };
  };
  f.gh = gh;
  f.remove = async (target, over = {}) => {
    const lines = [];
    let atRelease;
    const deps = {
      ...liveDeps,
      cwd: () => repo,
      driverHome: () => driverHome,
      processes: () => ({ ok: true, list: f.processes }),
      pidAlive: (pid) => f.live.has(pid),
      processStart: undefined,
      exec: (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest)),
      execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
      log: (...a) => lines.push(a.join(" ")),
      lockApply: async (...a) => {
        const lock = await liveDeps.lockApply(...a);
        return { ...lock, release: () => { atRelease = lines.at(-1); lock.release?.(); } };
      },
      ...over,
    };
    try {
      const status = await main(["--apply", "--root", repo, "--remove", target], deps);
      return { status, out: lines.join("\n"), last: lines.at(-1), atRelease };
    } catch (err) {
      return { status: 1, out: `${lines.join("\n")}\nERROR: ${err.message}`, last: lines.at(-1) };
    }
  };
  f.logged = () => {
    const file = path.join(repo, ".git", LOG_NAME);
    return fs.existsSync(file) ? readLogRows(fs.readFileSync(file, "utf8")) : [];
  };
  return f;
}

const rowOf = (out, start, name) => {
  const row = out.split("\n").find((l) => l.startsWith(start) && l.includes(name));
  assert.ok(row, `no '${start}' row names ${name}:\n${out}`);
  return row;
};
const standing = (f, branch, number) => ({ tree: fs.existsSync(f.tree(branch)), branch: f.hasBranch(branch), driver: fs.existsSync(f.driver(branch)), job: fs.existsSync(f.job(number)) });
const pullOf = (f, number) => f.pulls.find((p) => p.number === number);
const none = { tree: false, branch: false, driver: false, job: false };
const all = { tree: true, branch: true, driver: true, job: true };

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "by-name-leftovers-")));
console.log(`Scratch repository: ${base}`);
const shared = fixture(base);

await check("a merged worktree goes by name with its branch, driver directory and review job, each printed and logged, and another ticket's stay", async (f) => {
  const tree = f.ticket("fix/1-done", 11);
  f.ticket("fix/2-done", 12);
  assert.notEqual(f.git(f.repo, "rev-list", "--count", "fix/1-done", "^origin/main"), "0", "the merge is already known here, so the fixture does not show the fetch");
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/1-done", 11), none, r.out);
  assert.deepEqual(standing(f, "fix/2-done", 12), all, `another ticket's files were touched:\n${r.out}`);
  assert.ok(!/2-done|pr-12/.test(r.out) && !r.out.includes(path.basename(f.driver("fix/2-done"))), `another ticket was judged:\n${r.out}`);
  rowOf(r.out, "removed", path.join("repo.worktrees", "fix", "1-done"));
  rowOf(r.out, "removed", "  fix/1-done  every commit on it is on origin/main");
  rowOf(r.out, "removed", path.basename(f.driver("fix/1-done")));
  assert.match(rowOf(r.out, "removed", "pr-11  "), /pr-11  \d+ B +PR #11 is closed/);
  assert.match(r.last, /is removed; no branch, driver directory, review job directory or ticket folder of it stays\.$/);
  assert.equal(r.atRelease, r.last, "the --apply lock was released before the leftovers were settled");
  const rows = f.logged();
  for (const decision of ["removing", "removed"]) {
    assert.ok(rows.some((l) => l.decision === decision && l.branch === "fix/1-done"), `the branch has no '${decision}' log row`);
    for (const dir of [tree, f.driver("fix/1-done"), f.job(11)]) assert.ok(rows.some((l) => l.decision === decision && l.path === dir), `${dir} has no '${decision}' log row`);
  }
});

await check("a branch squashed into main goes by its merged pull request, though origin cannot be fetched", async (f) => {
  const tree = f.ticket("fix/3-squashed", 13, { open: true });
  Object.assign(pullOf(f, 13), { merged: true, state: "closed" });
  fs.renameSync(f.origin, `${f.origin}.away`);
  const r = await f.remove(tree);
  fs.renameSync(`${f.origin}.away`, f.origin);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^origin\/main could not be fetched \(/m);
  rowOf(r.out, "removed", "merged by pull request #13");
  assert.deepEqual(standing(f, "fix/3-squashed", 13), none, r.out);
});

await check("a branch merged since the last fetch stays when origin cannot be fetched, and the tree goes", async (f) => {
  const tree = f.ticket("fix/47-unfetched", 47);
  pullOf(f, 47).merged = false;
  fs.renameSync(f.origin, `${f.origin}.away`);
  const r = await f.remove(tree);
  fs.renameSync(`${f.origin}.away`, f.origin);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^origin\/main could not be fetched \(.*the branch is judged by what the last fetch left$/ms);
  rowOf(r.out, "kept", "fix/47-unfetched  1 commit not on origin/main");
  assert.deepEqual(standing(f, "fix/47-unfetched", 47), { ...none, branch: true }, r.out);
});

await check("the branch and review job of an open pull request stay with their reasons, and the tree and driver directory go", async (f) => {
  const r = await f.remove(f.ticket("fix/4-open", 14, { open: true }));
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/4-open", 14), { tree: false, branch: true, driver: false, job: true }, r.out);
  rowOf(r.out, "kept", "fix/4-open  1 commit not on origin/main");
  assert.match(rowOf(r.out, "kept", "pr-14  "), /pr-14  \d+ B +PR #14 is open/);
  assert.match(r.last, /still there, for the reasons above: its branch fix\/4-open, its review job directory pr-14\.$/);
  assert.ok(f.logged().some((l) => l.decision === "kept" && l.branch === "fix/4-open"), "the kept branch is not logged");
});

await check("a branch with a commit made after its pull request merged stays", async (f) => {
  const tree = f.ticket("fix/5-later", 15);
  f.git(tree, "commit", "-q", "--allow-empty", "-m", "later");
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/5-later", 15), { ...none, branch: true }, r.out);
  rowOf(r.out, "kept", "fix/5-later  1 commit not on origin/main");
});

await check("a branch another worktree holds stays", async (f) => {
  const tree = f.ticket("fix/6-shared", 16);
  const second = path.join(f.base, "second");
  f.git(f.repo, "worktree", "add", "-q", "--force", second, "fix/6-shared");
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/6-shared", 16), { ...none, branch: true }, r.out);
  assert.ok(rowOf(r.out, "kept", "its branch fix/6-shared").includes(second), r.out);
});

await check("the driver directory stays while a live server or a fresh claim is in it", async (f) => {
  for (const [branch, number, phrase, prepare] of [
    ["fix/7-server", 17, `names pid ${SESSION_PID + 1}, still running`, (dir) => { f.live.add(SESSION_PID + 1); fs.writeFileSync(path.join(dir, "session", "state.json"), JSON.stringify({ pid: SESSION_PID + 1 })); }],
    ["fix/8-claimed", 18, "its profile was claimed 0 min ago", (dir) => fs.writeFileSync(path.join(dir, "session", "profile", PROFILE_CLAIM_FILE), JSON.stringify({ session: "s", at: Date.now() }))],
  ]) {
    const tree = f.ticket(branch, number);
    prepare(f.driver(branch));
    const r = await f.remove(tree);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(standing(f, branch, number), { ...none, driver: true }, r.out);
    assert.ok(rowOf(r.out, "kept", path.basename(f.driver(branch))).includes(phrase), r.out);
    assert.ok(r.last.endsWith(`: its driver directory ${path.basename(f.driver(branch))}.`), r.last);
  }
});

await check("a driver directory goes by the checkout its record names, whatever its own name", async (f) => {
  const tree = f.ticket("fix/9-renamed", 19);
  const renamed = path.join(f.driverHome, "0123456789ab");
  fs.renameSync(f.driver("fix/9-renamed"), renamed);
  const stranger = path.join(f.driverHome, "ba9876543210");
  fs.mkdirSync(stranger);
  fs.writeFileSync(path.join(stranger, CHECKOUT_OWNER_FILE), JSON.stringify({ checkout: `${tree}-other` }));
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.ok(!fs.existsSync(renamed), r.out);
  assert.ok(fs.existsSync(stranger), `the directory of another checkout that is gone went too:\n${r.out}`);
});

await check("the review job directory stays while a recorded process runs or a worktree is inside it", async (f) => {
  const running = f.ticket("fix/20-reviewed", 20);
  f.live.add(SESSION_PID);
  const first = await f.remove(running);
  assert.equal(first.status, 0, first.out);
  assert.deepEqual(standing(f, "fix/20-reviewed", 20), { ...none, job: true }, first.out);
  assert.ok(rowOf(first.out, "kept", "pr-20").includes(`still running (pid ${SESSION_PID})`), first.out);
  f.live.clear();
  const holding = f.ticket("fix/21-inside", 21);
  const inside = path.join(f.job(21), "checkout");
  f.git(f.repo, "worktree", "add", "-q", "--detach", inside, "origin/main");
  const second = await f.remove(holding);
  assert.equal(second.status, 0, second.out);
  assert.deepEqual(standing(f, "fix/21-inside", 21), { ...none, job: true }, second.out);
  assert.ok(rowOf(second.out, "kept", "pr-21").includes(`protected registered worktree ${inside}`), second.out);
});

await check("a pull request lookup that fails keeps every review job directory and says so", async (f) => {
  const tree = f.ticket("fix/22-signed-out", 22);
  f.ghFails = true;
  const r = await f.remove(tree);
  f.ghFails = false;
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/22-signed-out", 22), { ...none, job: true }, r.out);
  assert.ok(rowOf(r.out, "kept", "its review job directory").includes("gh: not signed in"), r.out);
  assert.match(r.last, /its review job directory, if it has one\.$/);
});

await check("each pull request of the branch has its review job judged by its own state", async (f) => {
  const tree = f.ticket("fix/27-reopened", 27);
  f.pulls.push({ ...pullOf(f, 27), number: 28, merged: false, state: "open" });
  fs.mkdirSync(f.job(28));
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/27-reopened", 27), none, r.out);
  assert.ok(fs.existsSync(f.job(28)), r.out);
  assert.match(rowOf(r.out, "kept", "pr-28  "), /pr-28  0 B +PR #28 is open/);
  assert.match(r.last, /still there, for the reasons above: its review job directory pr-28\.$/);
});

await check("nothing is removed after the tree while the worktree list cannot be read", async (f) => {
  const tree = f.ticket("fix/29-unlisted", 29);
  const exec = (cmd, args, ...rest) => {
    if (cmd === "gh") return f.gh(args);
    if (args.join(" ") === "worktree list --porcelain" && !fs.existsSync(tree)) return { status: 128, out: "", err: "fatal: unreadable" };
    return liveDeps.exec(cmd, args, ...rest);
  };
  const r = await f.remove(tree, { exec, removeEmptyDir: () => {} });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(standing(f, "fix/29-unlisted", 29), { ...all, tree: false }, r.out);
  for (const name of ["its branch fix/29-unlisted", path.basename(f.driver("fix/29-unlisted")), "pr-29"]) rowOf(r.out, "kept", name);
});

await check("a leftover that cannot be deleted is a failed row, a nonzero exit, and does not stop the ones after it", async (f) => {
  const tree = f.ticket("fix/23-stuck", 23);
  const stuck = f.driver("fix/23-stuck");
  const r = await f.remove(tree, { removeDir: (p) => { if (p === stuck) throw Object.assign(new Error("busy"), { code: "EBUSY" }); liveDeps.removeDir(p); } });
  assert.equal(r.status, 1, r.out);
  assert.deepEqual(standing(f, "fix/23-stuck", 23), { ...none, driver: true }, r.out);
  rowOf(r.out, "failed", path.basename(stuck));
  assert.ok(r.last.includes(`its driver directory ${path.basename(stuck)}`), r.last);
});

await check("a detached worktree takes only its driver directory", async (f) => {
  f.ticket("fix/24-other", 24);
  const tree = f.tree("bench");
  f.git(f.repo, "worktree", "add", "-q", "--detach", tree, "origin/main");
  recordCheckoutOwner(tree, { IMPOWER_DRIVER_HOME: f.driverHome });
  const r = await f.remove(tree);
  assert.equal(r.status, 0, r.out);
  assert.ok(!fs.existsSync(tree) && !fs.existsSync(f.driver("bench")), r.out);
  assert.deepEqual(standing(f, "fix/24-other", 24), all, r.out);
});

await check("a refusal and an unregistered directory touch no branch, driver directory or review job", async (f) => {
  const tree = f.ticket("fix/25-dirty", 25);
  fs.writeFileSync(path.join(tree, "unsaved.txt"), "work\n");
  const before = f.logged();
  const refused = await f.remove(tree);
  assert.equal(refused.status, 1, refused.out);
  assert.match(refused.out, /has uncommitted changes \(1 file\)/);
  assert.deepEqual(standing(f, "fix/25-dirty", 25), all, refused.out);
  assert.deepEqual(f.logged(), before);
  const husk = f.tree("fix/26-husk");
  fs.mkdirSync(husk);
  recordCheckoutOwner(husk, { IMPOWER_DRIVER_HOME: f.driverHome });
  const r = await f.remove(husk);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^removed\s.*not a registered worktree$/);
  assert.ok(!fs.existsSync(husk) && fs.existsSync(f.driver("fix/26-husk")), r.out);
});

fs.rmSync(base, { recursive: true, force: true });
if (failures.length) {
  console.log(`${failures.length} failing`);
  process.exit(1);
}
console.log("all passing");
