// agent-tooling-timeout-ms: 600000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { jobRootOf, liveDeps } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { checkoutDir, recordCheckoutOwner } from "../../../skills/drive-web-editor/session-dir.mjs";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import * as ig from "../../../skills/orchestrate-issues/integration.mjs";
import * as watch from "../../../skills/orchestrate-issues/watch-liveness.mjs";
import { processIdentity } from "../../../../scripts/reviewer-slots.mjs";
import { create as createFiler } from "../../../scripts/filer-worktree.mjs";

const GITHUB = "https://github.com/acme/widget.git";
const REPO = "acme/widget";
const SESSION_PID = 4242;
const CLOSED_AT = "2026-01-02T03:04:05Z";
const COORDINATOR = "local_11111111-1111-4111-8111-111111111111";
const WRITER = "22222222-2222-4222-8222-222222222222";
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "retire-cleanup-")));
console.log(`Scratch repositories for retirement: ${base}`);
const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const write = (file, text = "bytes") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

function fixture(name) {
  const at = path.join(base, name);
  fs.mkdirSync(path.join(at, "temp"), { recursive: true });
  const f = { at, repo: path.join(at, "repo"), temp: path.join(at, "temp"), driverHome: path.join(at, "driver"), closed: new Set([40, 41, 42]), pulls: [], processes: [] };
  const origin = path.join(at, "origin.git");
  git(at, "init", "-q", "--bare", origin);
  git(at, "init", "-q", f.repo);
  git(f.repo, "config", `url.${origin}.insteadOf`, GITHUB);
  git(f.repo, "remote", "add", "origin", GITHUB);
  git(f.repo, "commit", "-q", "--allow-empty", "-m", "one");
  git(f.repo, "push", "-q", "-u", "origin", "main");
  git(f.repo, "remote", "set-head", "origin", "main");
  f.scratch = path.join(f.temp, "claude", "s", "123456789012", "scratchpad");
  fs.mkdirSync(f.scratch, { recursive: true });
  f.folder = (issue) => path.join(`${f.repo}.writer-jobs`, `issue-${issue}`);
  f.tree = (branch) => path.join(`${f.repo}.worktrees`, ...branch.split("/"));
  f.driver = (branch) => checkoutDir(f.tree(branch), { IMPOWER_DRIVER_HOME: f.driverHome });
  f.job = (pr) => path.join(jobRootOf(f.repo), `pr-${pr}`);
  f.hasBranch = (branch) => git(f.repo, "for-each-ref", `refs/heads/${branch}`) !== "";
  let merged = "origin/main";
  f.ticket = (branch, pr, { open = false } = {}) => {
    const tree = f.tree(branch);
    git(f.repo, "worktree", "add", "-q", "-b", branch, tree, merged);
    git(tree, "commit", "-q", "--allow-empty", "-m", branch);
    git(tree, "push", "-q", pathToFileURL(origin).href, branch, ...(open ? [] : [`${branch}:main`]));
    const sha = git(tree, "rev-parse", "HEAD");
    if (!open) merged = sha;
    f.pulls.push({ number: pr, ref: branch, sha, merged: !open });
    recordCheckoutOwner(tree, { IMPOWER_DRIVER_HOME: f.driverHome });
    fs.mkdirSync(path.join(f.driver(branch), "session", "profile"), { recursive: true });
    write(path.join(f.job(pr), "round-1.journal.jsonl"), `${JSON.stringify({ event: "coordinator", pid: SESSION_PID, thread: { repo: REPO, number: Number(/\/(\d+)-/.exec(branch)[1]) } })}\n`);
    return tree;
  };
  f.artifacts = (issue, parent = f.folder(issue)) => ["writer", "launch", "resume"].map((kind) => {
    const dir = path.join(parent, `${kind}-${issue}-a`);
    write(path.join(dir, "evidence.bin"));
    if (kind === "writer") write(path.join(dir, "owner.json"), JSON.stringify({ issue, session: WRITER, worktree: f.repo }));
    return dir;
  });
  f.filer = (id, owner) => {
    const dir = path.join(`${f.repo}.filer-jobs`, id);
    write(path.join(dir, "owner.json"), JSON.stringify({ version: 2, id, owner, state: "removed" }));
    return dir;
  };
  f.held = (issue, branch, over = {}) => ({ owner: null, pending: null, history: [{ released: "it ended", owner: { worktree: f.tree(branch), branch, launchId: "l1", since: "2026-01-01T00:00:00Z", sessionId: WRITER, artifactParent: f.folder(issue), handle: { kind: "session", id: WRITER, host: os.hostname() } } }], results: [{ time: "2026-01-02T00:00:00Z", report: { pr: 100 + issue } }], ...over });
  f.start = ({ tickets = {}, parent = f.folder(40), ...over } = {}) => {
    f.private = path.join(parent, "writer-40-run");
    f.record = write(path.join(f.private, "run.json"), JSON.stringify({ version: run.RECORD_VERSION, revision: 1, repository: REPO, issue: 40, checkout: f.repo, coordinator: { session: COORDINATOR, harness: "claude", host: os.hostname() }, tickets, operations: [], log: [], ...over }));
    write(path.join(f.private, "owner.json"), JSON.stringify({ issue: 40, session: COORDINATOR, worktree: f.repo }));
    write(path.join(f.private, "plan.json"));
    if (parent === f.folder(40)) write(path.join(parent, "scratch-run.json"), JSON.stringify({ issue: 40, session: COORDINATOR, scratch: f.scratch }));
    f.pointer = write(run.pointerFile(f.repo, REPO, 40), JSON.stringify({ record: f.record, coordinator: COORDINATOR, since: "t0" }));
  };
  const gh = (args) => {
    const issue = Number(/\/issues\/(\d+)$/.exec(args[1])?.[1]);
    if (issue) {
      const pull = f.pulls.find((p) => p.number === issue);
      if (pull) return { status: 0, out: `${pull.merged ? "closed" : "open"} PR`, err: "" };
      return { status: 0, out: f.closed.has(issue) ? "closed" : "open", err: "" };
    }
    const query = new URLSearchParams(args[1].split("?")[1]);
    const found = f.pulls.filter((p) => query.get("head") === `acme:${p.ref}` && (query.get("state") === "all" || (p.merged ? "closed" : "open") === query.get("state")));
    return { status: 0, out: found.map((p) => (args[3].includes("merged_at") ? [p.number, p.sha, p.merged ? CLOSED_AT : "-", CLOSED_AT].join("\t") : `${p.number} ${p.ref}`)).join("\n"), err: "" };
  };
  f.over = {
    tmpdir: () => f.temp, driverHome: () => f.driverHome, reviewerSlotRoot: () => path.join(at, "slots"), processes: () => ({ ok: true, list: f.processes }), pidAlive: () => false, processStart: undefined,
    exec: (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest)),
    execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
  };
  f.snapshot = () => ({ repository: REPO, issue: { number: 40 }, tickets: [...f.closed].filter((n) => n !== 40).map((number) => ({ number, state: "closed", container: false, prs: [], worktrees: f.worktrees?.[number] ?? [] })) });
  f.retire = (options = {}) => ig.main(["retire", "--record", f.record, "--coordinator", COORDINATOR, "--expect-revision", String(run.readRecord(f.record).revision), "--evidence", "done", ...Object.entries(options).flat()], { snapshotFor: () => f.snapshot, clientFor: () => null, gitFor: () => null, cleanup: { over: f.over } });
  return f;
}

const standing = (f, branch, pr) => [fs.existsSync(f.tree(branch)), f.hasBranch(branch), fs.existsSync(f.driver(branch)), fs.existsSync(f.job(pr))];
const NONE = [false, false, false, false], ALL = [true, true, true, true];
const shown = (r) => JSON.stringify(r, null, 1);
const keptAt = (r, at) => {
  const found = r.kept.find((k) => k.path === at || k.branch === at);
  assert.ok(found, `${at} is not in the kept list:\n${shown(r)}`);
  assert.ok(found.reason, `${at} is kept without a reason`);
  if (found.path) assert.ok(Number.isFinite(found.bytes), `${at} is kept without a size:\n${shown(found)}`);
  assert.ok(r.report.includes(at) && r.report.includes(found.reason), `the report leaves out ${at}:\n${r.report}`);
  return found;
};
const failures = [];
const check = async (name, body) => {
  if (!name.includes(process.argv[2] ?? "")) return;
  try {
    await body(fixture(`f${Math.random().toString(36).slice(2, 8)}`));
    console.log(`PASS: ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL: ${name}\n  ${String(error.stack ?? error.message).split("\n").slice(0, 60).join("\n  ")}`);
  }
};

try {
  await check("a finished run's retirement removes everything it made, its record folder and its scratch, and nothing of another run or session", async (f) => {
    f.ticket("feat/41-mine", 141);
    f.ticket("feat/42-theirs", 142);
    const mine = f.artifacts(41), theirs = f.artifacts(42);
    write(path.join(f.folder(41), "filer-41-body.md"));
    const myFiler = f.filer("33333333-3333-4333-8333-333333333333", WRITER), theirFiler = f.filer("44444444-4444-4444-8444-444444444444", "local_other");
    f.start({ tickets: { 41: f.held(41, "feat/41-mine") }, checkIn: { state: "scheduled", job: "cron-7" } });
    write(path.join(f.scratch, "notes.md"));
    const otherRecord = write(path.join(f.folder(43), "writer-43-run", "run.json"), JSON.stringify({ version: run.RECORD_VERSION, issue: 43, tickets: { 42: { owner: { worktree: f.tree("feat/42-theirs") } } } }));
    const otherPointer = write(run.pointerFile(f.repo, REPO, 43), JSON.stringify({ record: otherRecord, coordinator: "local_other", since: "t0" }));

    const waits = await f.retire();
    assert.equal(waits.retired, false, shown(waits));
    assert.deepEqual([waits.kept, waits.checkIn?.job], [[], "cron-7"], shown(waits));
    assert.match(waits.next, /--check-in-removed cron-7/);
    assert.deepEqual(standing(f, "feat/41-mine", 141), NONE, shown(waits));
    assert.deepEqual([...mine, f.folder(41), myFiler].filter((p) => fs.existsSync(p)), [], shown(waits));
    for (const kind of ["worktree", "branch", "driver directory", "review job directory", "writer directory", "launch directory", "resume directory", "ticket folder", "filer job directory"]) assert.ok(waits.cleaned.some((c) => c.kind === kind), `${kind} is not reported as cleaned:\n${shown(waits.cleaned)}`);
    assert.equal(run.readRecord(f.record).retired, undefined, "the record was retired while the check-in job stood");
    assert.ok(fs.existsSync(f.pointer));

    await assert.rejects(async () => f.retire({ "--check-in-removed": "cron-8" }), /names cron-8, but the run's check-in job is cron-7/);
    const done = await f.retire({ "--check-in-removed": "cron-7" });
    assert.deepEqual([done.retired, done.removed, done.kept], [true, true, []], shown(done));
    assert.deepEqual([f.private, f.folder(40), f.pointer, path.join(f.scratch, "notes.md")].filter((p) => fs.existsSync(p)), [], shown(done));
    assert.match(done.report, /Nothing this run made is left/);
    assert.deepEqual(standing(f, "feat/42-theirs", 142), ALL, "another run's ticket was touched");
    assert.deepEqual([...theirs, theirFiler, otherRecord, otherPointer].filter((p) => !fs.existsSync(p)), [], "another run's or session's files were touched");
  });

  await check("a retirement ends by removing what other finished sessions left, and a cleanup that cannot run does not hold it up", async (f) => {
    const theirs = f.filer("44444444-4444-4444-8444-444444444444", "local_other");
    f.start();
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, done.kept, fs.existsSync(theirs)], [true, true, [], false], shown(done));
    assert.match(done.leftovers.summary, /^Removed 1 leftover of finished sessions/);
    const g = fixture("offline");
    const waits = g.filer("44444444-4444-4444-8444-444444444444", "local_other");
    g.start();
    const working = { ...g.over };
    g.over.exec = (cmd, args, ...rest) => (args[0] === "fetch" && args[1] === "--prune" ? { status: 128, out: "", err: "fatal: offline" } : working.exec(cmd, args, ...rest));
    const offline = await g.retire();
    assert.deepEqual([offline.retired, offline.removed, offline.kept, fs.existsSync(waits)], [true, true, [], true], shown(offline));
    assert.match(offline.leftovers.refused, /fatal: offline; nothing was removed/);
  });

  await check("a retirement keeps what it was told to keep when it removes what finished sessions left", async (f) => {
    f.ticket("feat/41-mine", 141);
    const mine = f.artifacts(41), theirs = f.artifacts(42);
    f.start({ tickets: { 41: f.held(41, "feat/41-mine", { results: [] }) } });
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    const done = await f.retire({ "--keep": "the writer's outcome is only there" });
    assert.deepEqual([done.retired, done.removed], [true, true], shown(done));
    for (const at of [...mine, f.folder(41)]) assert.match(keptAt(done, at).reason, /no report recorded/);
    assert.deepEqual(done.kept.filter((k) => k.path && !fs.existsSync(k.path)), [], "something the retirement lists as kept is gone");
    assert.deepEqual(theirs.filter((p) => fs.existsSync(p)), [], shown(done));
  });

  await check("a refused removal blocks the retirement, is listed with its path, size and reason, and is retried through the run", async (f) => {
    const tree = f.ticket("feat/41-mine", 141);
    write(path.join(tree, "unsaved.txt"));
    f.start({ tickets: { 41: f.held(41, "feat/41-mine") } });
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    assert.match(keptAt(refused, tree).reason, /uncommitted changes \(1 file\)/);
    keptAt(refused, "feat/41-mine");
    keptAt(refused, f.job(141));
    assert.deepEqual(standing(f, "feat/41-mine", 141), ALL);
    assert.equal(run.readRecord(f.record).retired, undefined);
    assert.match(refused.next, /--keep/);
    fs.unlinkSync(path.join(tree, "unsaved.txt"));
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, done.kept], [true, true, []], shown(done));
    assert.deepEqual(standing(f, "feat/41-mine", 141), NONE);
  });

  await check("a run retires with an accepted list, which its last saved record holds", async (f) => {
    f.ticket("feat/41-mine", 141, { open: true });
    const other = f.tree("fix/41-elsewhere");
    git(f.repo, "worktree", "add", "-q", "-b", "fix/41-elsewhere", other, "origin/main");
    f.worktrees = { 41: [{ path: other, branch: "fix/41-elsewhere" }] };
    const folder = path.join(f.scratch, "compare-main");
    write(path.join(folder, "note.txt"));
    f.start({ tickets: { 41: f.held(41, "feat/41-mine") } });
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    keptAt(refused, "feat/41-mine");
    assert.match(keptAt(refused, other).reason, /does not name it/);
    assert.match(keptAt(refused, folder).reason, /does not recognise it/);
    assert.equal(fs.existsSync(f.tree("feat/41-mine")), false, "the worktree itself holds nothing to keep");
    let saved = null;
    const record = JSON.parse(fs.readFileSync(f.record, "utf8"));
    fs.writeFileSync(f.record, JSON.stringify({ ...record, checkpoints: { remote: "origin" } }));
    const done = await ig.finishRun(f.record, { coordinator: COORDINATOR, expectRevision: record.revision, evidence: "stopped", snapshot: f.snapshot(), left: ig.leftInScratch(f.record), keep: "the branch waits for its author", save: () => { saved = run.readRecord(f.record); return { saved: true }; }, cleanup: { over: f.over } });
    assert.deepEqual([done.retired, done.removed], [true, true], shown(done));
    for (const at of ["feat/41-mine", other, folder]) keptAt(done, at);
    assert.deepEqual([saved.retired.keep, saved.retired.kept.length], ["the branch waits for its author", refused.kept.length]);
    assert.deepEqual([fs.existsSync(other), f.hasBranch("feat/41-mine"), fs.existsSync(folder), fs.existsSync(f.private), fs.existsSync(f.pointer)], [true, true, true, false, false]);
  });

  await check("a ticket whose writer left no report, that another run works on, or whose worktree holds another branch loses nothing", async (f) => {
    const unreported = f.ticket("feat/41-mine", 141), shared = f.ticket("feat/42-shared", 142), reused = f.ticket("feat/44-mine", 144);
    f.closed.add(44);
    git(reused, "checkout", "-q", "-b", "feat/44-next");
    const [writer] = f.artifacts(41);
    f.start({ tickets: { 41: f.held(41, "feat/41-mine", { results: [] }), 42: f.held(42, "feat/42-shared"), 44: f.held(44, "feat/44-mine") } });
    const otherRecord = write(path.join(f.folder(43), "writer-43-run", "run.json"), JSON.stringify({ issue: 43, tickets: { 42: { pending: { launchId: "x" } } } }));
    write(run.pointerFile(f.repo, REPO, 43), JSON.stringify({ record: otherRecord }));
    const r = await f.retire();
    assert.equal(r.retired, false, shown(r));
    assert.match(keptAt(r, writer).reason, /no report recorded/);
    assert.match(keptAt(r, unreported).reason, /no report recorded/);
    assert.match(keptAt(r, shared).reason, /the run of #43 has a writer or a pending start on #42/);
    assert.match(keptAt(r, reused).reason, /has feat\/44-next checked out, not the feat\/44-mine/);
    for (const [branch, pr] of [["feat/41-mine", 141], ["feat/42-shared", 142], ["feat/44-mine", 144]]) assert.deepEqual(standing(f, branch, pr), ALL, branch);
  });

  await check("a run that keeps its files in its session's scratch directory removes the filer files its tickets name and lists the rest", async (f) => {
    const beside = path.join(f.scratch, "w");
    f.ticket("feat/41-mine", 141);
    const dirs = f.artifacts(41, beside);
    const held = f.held(41, "feat/41-mine");
    held.history[0].owner.artifactParent = beside;
    f.start({ tickets: { 41: held }, parent: f.scratch });
    const mine = write(path.join(beside, "filer-41-body.md")), theirs = write(path.join(beside, "filer-77-body.md")), folder = path.join(beside, "filer-flake");
    write(path.join(folder, "draft.md"));
    write(path.join(f.scratch, "body.md"));
    const other = write(path.join(f.temp, "claude", "s", "210987654321", "scratchpad", "body.md"));
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    assert.deepEqual([mine, ...dirs].filter((p) => fs.existsSync(p)), [], shown(refused));
    assert.match(keptAt(refused, theirs).reason, /nothing in its name says that this run made it/);
    keptAt(refused, folder);
    fs.unlinkSync(theirs);
    fs.rmSync(folder, { recursive: true });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, done.kept], [true, true, []], shown(done));
    assert.deepEqual(fs.readdirSync(f.scratch), [], shown(done));
    assert.ok(fs.existsSync(other), "another session's scratch was touched");
  });

  await check("a run whose parent issue stays open still loses its record folder, and names what waits for the issue", async (f) => {
    f.closed.delete(40);
    f.start();
    write(path.join(f.scratch, "notes.md"));
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, fs.existsSync(f.private)], [true, true, false], shown(done));
    assert.match(keptAt(done, f.scratch).reason, /#40 is open/);
    assert.ok(fs.existsSync(path.join(f.scratch, "notes.md")));
  });

  await check("a filer job a guard keeps is listed, though the launch stream that named its writer's session is gone", async (f) => {
    f.ticket("feat/41-mine", 141);
    const [, launch] = f.artifacts(41);
    write(path.join(launch, "out.jsonl"), `${JSON.stringify({ type: "system", subtype: "init", session_id: WRITER })}\n`);
    const held = f.held(41, "feat/41-mine");
    const { owner } = held.history[0];
    delete owner.sessionId;
    owner.handle = { kind: "process", pid: SESSION_PID, start: "1", host: os.hostname(), launchDir: launch };
    const filer = f.filer("33333333-3333-4333-8333-333333333333", WRITER);
    write(path.join(filer, "owner.json.lock"), "{}");
    f.start({ tickets: { 41: held } });
    const refused = await f.retire();
    assert.deepEqual([refused.retired, fs.existsSync(launch), fs.existsSync(filer)], [false, false, true], shown(refused));
    assert.match(keptAt(refused, filer).reason, /lock names no process/);
  });

  await check("an unfinished filing run loses nothing it has not committed, and goes once its tree is clean", async (f) => {
    const filer = await createFiler({ root: f.repo, owner: COORDINATOR, toolingOnly: true });
    const draft = write(path.join(filer.tree, "repro.txt"), "the only copy");
    f.start();
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    assert.match(keptAt(refused, filer.artifacts).reason, /holds uncommitted changes \(1\); copy out what matters/);
    assert.equal(fs.readFileSync(draft, "utf8"), "the only copy");
    assert.equal(fs.existsSync(path.join(filer.artifacts, "leftovers")), false);
    fs.unlinkSync(draft);
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, fs.existsSync(filer.tree), fs.existsSync(filer.artifacts)], [true, [], false, false], shown(done));
  });

  await check("a ticket whose writer left no report keeps everything without an artifact directory too, until its outcome is accepted", async (f) => {
    const tree = f.ticket("feat/41-mine", 141);
    const notes = write(path.join(f.folder(41), "notes.txt")), draft = write(path.join(f.scratch, "w", "filer-41-body.md"));
    const held = f.held(41, "feat/41-mine", { results: [{ time: "2025-12-15T00:00:00Z", report: { pr: 141 } }] });
    held.history.unshift({ released: "it ended", owner: { ...held.history[0].owner, since: "2025-12-01T00:00:00Z", artifactParent: path.dirname(draft) } });
    f.start({ tickets: { 41: held } });
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    for (const at of [tree, "feat/41-mine", f.driver("feat/41-mine"), f.job(141), f.folder(41), draft]) assert.match(keptAt(refused, at).reason, /no report recorded/);
    assert.deepEqual([standing(f, "feat/41-mine", 141), fs.existsSync(notes)], [ALL, true]);
    run.updateRecord(f.record, { expectRevision: refused.revision, coordinator: COORDINATOR }, (r) => run.cleanArtifacts(r, { ticket: 41, evidence: "its outcome is on the ticket", processes: f.over.processes }));
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, standing(f, "feat/41-mine", 141), fs.existsSync(draft)], [true, [], NONE, false], shown(done));
  });

  await check("a pointer or a run record that cannot be read keeps every ticket, and a missing record keeps none", async (f) => {
    f.ticket("feat/41-mine", 141);
    const filer = f.filer("33333333-3333-4333-8333-333333333333", WRITER);
    f.start({ tickets: { 41: f.held(41, "feat/41-mine") } });
    const pointer = write(run.pointerFile(f.repo, REPO, 43), "{corrupt");
    const damaged = write(path.join(f.at, "elsewhere", "run.json"), "{cut");
    const unreadable = await f.retire();
    assert.deepEqual([unreadable.retired, standing(f, "feat/41-mine", 141)], [false, ALL], shown(unreadable));
    for (const at of [f.tree("feat/41-mine"), filer]) assert.match(keptAt(unreadable, at).reason, /pointer .* could not be read/);
    fs.writeFileSync(pointer, JSON.stringify({ record: damaged }));
    const cut = await f.retire();
    assert.deepEqual([cut.retired, standing(f, "feat/41-mine", 141)], [false, ALL], shown(cut));
    assert.match(keptAt(cut, f.tree("feat/41-mine")).reason, /run record .* could not be read/);
    fs.unlinkSync(damaged);
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, standing(f, "feat/41-mine", 141), fs.existsSync(filer)], [true, [], NONE, false], shown(done));
  });

  await check("filer files of a ticket another run works on, and filer jobs of a session another run has, stay", async (f) => {
    const beside = path.join(f.scratch, "w");
    f.ticket("feat/41-mine", 141);
    const held = f.held(41, "feat/41-mine");
    held.history[0].owner.artifactParent = beside;
    const draft = write(path.join(beside, "filer-42-body.md")), filer = f.filer("33333333-3333-4333-8333-333333333333", COORDINATOR);
    f.start({ tickets: { 41: held } });
    const otherRecord = write(path.join(f.folder(43), "writer-43-run", "run.json"), JSON.stringify({ issue: 43, tickets: { 42: { owner: { worktree: f.repo } } } }));
    write(run.pointerFile(f.repo, REPO, 43), JSON.stringify({ record: otherRecord, coordinator: COORDINATOR }));
    const r = await f.retire();
    assert.deepEqual([r.retired, fs.existsSync(draft), fs.existsSync(filer)], [false, true, true], shown(r));
    assert.match(keptAt(r, draft).reason, /the run of #43 has a writer or a pending start on #42/);
    assert.match(keptAt(r, filer).reason, /also works for the run of #43/);
  });

  await check("a ticket whose only writer ran on another machine loses nothing on this one", async (f) => {
    f.ticket("feat/41-mine", 141);
    const dirs = f.artifacts(41);
    const held = f.held(41, "feat/41-mine");
    held.history[0].owner.handle.host = "another-machine";
    f.start({ tickets: { 41: held } });
    const r = await f.retire();
    assert.deepEqual([r.retired, standing(f, "feat/41-mine", 141), dirs.every((d) => fs.existsSync(d))], [false, ALL, true], shown(r));
    assert.ok(r.kept.some((k) => k.path === f.tree("feat/41-mine") && /made on another-machine/.test(k.reason)), shown(r));
    for (const at of [f.job(141), f.folder(41), ...dirs]) assert.match(keptAt(r, at).reason, /names no writer on this machine/);
  });

  await check("a record folder another process or cleanup holds keeps its owner.json, and is listed", async (f) => {
    f.start();
    f.processes.push({ pid: 777, name: "node.exe", cmd: `node inspect.mjs "${f.private}"` });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, fs.existsSync(path.join(f.private, "owner.json"))], [true, false, true], shown(done));
    assert.match(keptAt(done, f.private).reason, /command line of pid 777/);
    const g = fixture("refused-lock");
    g.start();
    g.over.lockApply = async () => ({ refused: "another cleanup is running" });
    const waits = await g.retire();
    assert.deepEqual([waits.retired, waits.removed, fs.existsSync(path.join(g.private, "owner.json"))], [true, false, true], shown(waits));
    assert.match(keptAt(waits, g.private).reason, /another cleanup is running/);
  });

  await check("an emptied artifact folder that cannot go is listed, and does not stop the retirement half-way", async (f) => {
    const beside = path.join(f.scratch, "w");
    f.ticket("feat/41-mine", 141);
    f.artifacts(41, beside);
    const held = f.held(41, "feat/41-mine");
    held.history[0].owner.artifactParent = beside;
    f.start({ tickets: { 41: held } });
    f.over.removeEmptyDir = (p) => { if (p === beside) throw Object.assign(new Error("EBUSY: busy"), { code: "EBUSY" }); fs.rmdirSync(p); };
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    assert.match(keptAt(refused, beside).reason, /EBUSY/);
    assert.equal(refused.kept.filter((k) => k.path === beside).length, 1, shown(refused));
    delete f.over.removeEmptyDir;
    f.processes.push({ pid: 778, name: "bash.exe", cmd: `bash -c "cd '${beside}'"` });
    assert.match(keptAt(await f.retire(), beside).reason, /command line of pid 778/);
    f.processes.length = 0;
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, fs.existsSync(beside)], [true, [], false], shown(done));
  });

  await check("a removed check-in job is accepted once, though something kept refuses that retirement", async (f) => {
    const folder = path.join(f.scratch, "compare-main");
    write(path.join(folder, "note.txt"));
    f.start({ checkIn: { state: "scheduled", job: "cron-7" } });
    const refused = await f.retire({ "--check-in-removed": "cron-7" });
    assert.deepEqual([refused.retired, refused.checkIn], [false, undefined], shown(refused));
    assert.equal(refused.revision, run.readRecord(f.record).revision);
    const again = await f.retire({ "--check-in-removed": "cron-7" });
    assert.deepEqual([again.retired, again.checkIn], [false, undefined], shown(again));
    await assert.rejects(async () => f.retire({ "--check-in-removed": "cron-8" }), /names cron-8, but the run's check-in job is/);
    fs.rmSync(folder, { recursive: true });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, done.checkIn], [true, true, undefined], shown(done));
  });

  await check("a filing run whose tree is already gone is removed with its branch, unless the branch holds work", async (f) => {
    const plain = await createFiler({ root: f.repo, owner: COORDINATOR, toolingOnly: true });
    const worked = await createFiler({ root: f.repo, owner: COORDINATOR, toolingOnly: true });
    git(worked.tree, "commit", "-q", "--allow-empty", "-m", "only here");
    for (const { tree } of [plain, worked]) git(f.repo, "worktree", "remove", "--force", tree);
    f.start();
    const refused = await f.retire();
    assert.deepEqual([refused.retired, fs.existsSync(plain.artifacts), f.hasBranch(plain.branch)], [false, false, false], shown(refused));
    assert.ok(keptAt(refused, worked.branch).reason);
    assert.match(keptAt(refused, worked.artifacts).reason, /its branch repro\/filer-.* stays/);
    assert.equal(f.hasBranch(worked.branch), true);
    git(f.repo, "branch", "-D", worked.branch);
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, fs.existsSync(worked.artifacts)], [true, [], false], shown(done));
  });

  await check("a review job directory that stays gives the reason GitHub or its folder gave", async (f) => {
    f.ticket("feat/41-mine", 141);
    f.start({ tickets: { 41: f.held(41, "feat/41-mine") } });
    const { exec: answer, execAsync: answerLater } = f.over;
    const offline = (cmd, args) => cmd === "gh" && /\/pulls\?/.test(args[1]);
    f.over.exec = (cmd, args, ...rest) => (offline(cmd, args) ? { status: 1, out: "", err: "rate limit exceeded" } : answer(cmd, args, ...rest));
    f.over.execAsync = async (cmd, args, ...rest) => (offline(cmd, args) ? { status: 1, out: "", err: "rate limit exceeded" } : answerLater(cmd, args, ...rest));
    const refused = await f.retire();
    assert.equal(refused.retired, false, shown(refused));
    assert.match(keptAt(refused, f.job(141)).reason, /rate limit exceeded/);
    Object.assign(f.over, { exec: answer, execAsync: answerLater });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, fs.existsSync(f.job(141))], [true, [], false], shown(done));
  });

  await check("a default branch with another name is neither listed nor removed", async (f) => {
    git(f.repo, "branch", "trunk", "main");
    git(f.repo, "push", "-q", "origin", "trunk");
    git(f.repo, "remote", "set-head", "origin", "trunk");
    f.start({ tickets: { 41: f.held(41, "trunk") } });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.kept, f.hasBranch("trunk")], [true, [], true], shown(done));
  });

  await check("a command that names the record does not keep the run's own folder", async (f) => {
    f.start();
    f.processes.push({ pid: 777, name: "bash.exe", cmd: `bash -c "node .agents/skills/orchestrate-issues/integration.mjs retire --record '${f.record}' --evidence done"` });
    const done = await f.retire();
    assert.deepEqual([done.retired, done.removed, done.kept, fs.existsSync(f.folder(40))], [true, true, [], false], shown(done));
  });

  await check("the retirement stops the run's own watch and leaves every other process alone", async (f) => {
    f.start({ checkIn: { state: "none", job: null, none: "watch" } });
    const sleeper = () => spawn(process.execPath, ["-e", "setTimeout(() => {}, 300000)"], { stdio: "ignore", windowsHide: true });
    const own = sleeper(), other = sleeper();
    try {
      watch.acquireWatchLock(f.private, { identity: processIdentity(own.pid) });
      const done = await f.retire();
      assert.deepEqual([done.retired, done.removed, done.watchStopped], [true, true, [own.pid]], shown(done));
      assert.equal(processIdentity(own.pid), null, "the watch still runs");
      assert.ok(processIdentity(other.pid), "another process was stopped");
    } finally { own.kill(); other.kill(); }
    const stuck = path.join(f.at, "stuck");
    fs.mkdirSync(stuck);
    const identity = processIdentity(process.pid);
    watch.acquireWatchLock(stuck, { identity });
    await assert.rejects(watch.endWatch(path.join(stuck, "run.json"), { kill: () => {}, sleep: async () => {}, tries: 2 }), /still runs after it was told to stop/);
  });

  assert.deepEqual(failures, []);
  console.log("all passed");
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
