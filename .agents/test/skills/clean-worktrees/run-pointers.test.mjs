#!/usr/bin/env node
// agent-tooling-timeout-ms: 600000

import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { main, liveDeps, LOG_NAME } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { observeWriterMachine } from "../../../skills/orchestrate-issues/issue-run.mjs";
import { processIdentity } from "../../../../scripts/reviewer-slots.mjs";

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

const WIN = process.platform === "win32";
const REPO = "acme/tickets";
const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impower-run-pointers-")));
console.log(`Scratch repository for run pointers: ${scratch}`);
const mainRoot = path.join(scratch, "repo");
const pointers = path.join(mainRoot, ".git", "orchestrate-issues");
const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid" };
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};

const issues = new Map();
const processes = [];
const lines = [];
const gh = (args) => {
  const issue = issues.get(Number(/\/issues\/(\d+)$/.exec(args[1] ?? "")?.[1]));
  if (!issue) return { status: 1, out: "", err: "HTTP 404" };
  return { status: 0, out: args.join(" ").includes("closed_at") ? `${issue.state} ${issue.closedAt ?? ""}`.trim() : issue.state, err: "" };
};
const deps = {
  ...liveDeps,
  cwd: () => mainRoot,
  exec: (cmd, args, cwd, timeout) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, cwd, timeout)),
  execAsync: async (cmd, args, cwd, timeout) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, cwd, timeout)),
  processes: () => ({ ok: true, list: [...processes] }),
  driverHome: () => path.join(scratch, "driver"),
  tmpdir: () => scratch,
  reviewerSlotRoot: () => path.join(scratch, "slots"),
  log: (...a) => lines.push(a.join(" ")),
};
const run = async (argv, over = {}) => {
  lines.length = 0;
  const status = await main(argv, { ...deps, ...over });
  return { status, out: lines.join("\n") };
};
const apply = (over) => run(["--apply", "--root", mainRoot], over);

const duringRemoval = (issue, act) => {
  let acted = 0;
  const listing = () => {
    const extra = fs.existsSync(`${pointerOf(issue)}.lock`) && ++acted ? act() || [] : [];
    return { ok: true, list: [...processes, ...extra] };
  };
  return { processes: listing, acted: () => acted };
};
const pointerOf = (issue) => path.join(pointers, `acme_tickets-${issue}.json`);
const rowOf = (out, issue) => out.split("\n").find((l) => new RegExp(`^\\w+\\s+acme/tickets#${issue}\\s`).test(l)) ?? `(no row for #${issue} in:\n${out})`;
const writePointer = (issue, record, { hours = 48, host = "OTHERHOST", coordinator = `local_${issue}` } = {}) => {
  fs.writeFileSync(pointerOf(issue), JSON.stringify({ record, coordinator, host, since: ago(hours).toISOString() }));
  fs.utimesSync(pointerOf(issue), ago(hours), ago(hours));
};
const makeRun = (issue, { parent, tickets = {}, handoff, owner = { issue, worktree: mainRoot }, dir = path.join(scratch, "records", String(issue)) } = {}) => {
  issues.set(issue, parent);
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  if (owner) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify(owner));
  fs.writeFileSync(path.join(dir, "logs", "big.log"), "x".repeat(5000));
  const record = path.join(dir, "run.json");
  fs.writeFileSync(record, JSON.stringify({ version: 2, revision: 4, runId: `run-${issue}`, repository: "acme/code", ticketsRepository: REPO, issue, checkout: mainRoot, coordinator: { session: `local_${issue}`, host: "OTHERHOST" }, tickets, operations: [], log: [], ...(handoff && { handoff }) }));
  writePointer(issue, record);
  return { dir, record };
};
const closed = (hours) => ({ state: "closed", closedAt: ago(hours).toISOString() });
const open = { state: "open" };
const machine = () => {
  const seen = observeWriterMachine({ checkout: mainRoot, repository: REPO, issue: 1 });
  return { diagnosed: seen.diagnostics.map((d) => d.pointerPath), read: seen.records.map((r) => r.record.issue), next: seen.diagnostics.map((d) => d.next) };
};
const writer = (over) => ({ 900: { owner: { handle: { kind: "process", host: os.hostname(), pid: 2 ** 30, start: "gone", ...over } }, pending: null } });

try {
  git(scratch, "init", "-q", "--bare", "origin.git");
  git(scratch, "init", "-q", "repo");
  git(mainRoot, "remote", "add", "origin", path.join(scratch, "origin.git"));
  git(mainRoot, "commit", "-q", "--allow-empty", "-m", "one");
  git(mainRoot, "push", "-q", "-u", "origin", "HEAD:main");
  git(path.join(scratch, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
  git(mainRoot, "remote", "set-head", "origin", "--auto");
  fs.mkdirSync(pointers, { recursive: true });

  const outside = path.join(scratch, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "precious.txt"), "keep");

  const finished = makeRun(101, { parent: closed(48), tickets: writer(), dir: path.join(scratch, "claude", "0123456789abcdef", "session", "scratchpad", "writer-101-abc") });
  fs.symlinkSync(outside, path.join(finished.dir, "link"), WIN ? "junction" : "dir");
  const movedAway = makeRun(102, { parent: closed(48), handoff: { state: "ready", published: ago(72).toISOString() }, tickets: writer({ host: "OTHERHOST", pid: process.pid }) });
  const gone = path.join(scratch, "records", "gone", "run.json");
  issues.set(103, closed(48));
  writePointer(103, gone);
  issues.set(104, open);
  writePointer(104, gone);
  issues.set(105, closed(48));
  writePointer(105, gone, { hours: 2 });

  fs.mkdirSync(path.join(mainRoot, ".tmp"));
  const alias = path.join(scratch, "alias");
  fs.symlinkSync(path.join(mainRoot, ".tmp"), alias, WIN ? "junction" : "dir");
  const live = path.join(scratch, "live-worktree");
  git(mainRoot, "worktree", "add", "-q", "-b", "feat/8-live", live, "origin/main");
  const linkedDir = path.join(scratch, "records", "linked");
  fs.mkdirSync(path.join(scratch, "real-123"), { recursive: true });
  fs.mkdirSync(path.dirname(linkedDir), { recursive: true });
  fs.symlinkSync(path.join(scratch, "real-123"), linkedDir, WIN ? "junction" : "dir");
  const shared = path.join(scratch, "records", "124");

  const kept = {
    121: [makeRun(121, { parent: closed(48), dir: path.join(alias, "record-121") }), /alias is a link, so what is in it lies somewhere else/],
    122: [makeRun(122, { parent: closed(48), dir: path.join(live, "sub") }), /it is inside the worktree .*live-worktree/],
    123: [makeRun(123, { parent: closed(48), dir: linkedDir }), /linked is a link/],
    124: [makeRun(124, { parent: closed(48), dir: shared }), /acme_tickets-125\.json names its run record/],
    125: [makeRun(125, { parent: open, dir: path.join(shared, "live") }), /its parent issue is open/],
    126: [makeRun(126, { parent: closed(48) }), /its record is of acme\/tickets#999, another run/],
    127: [makeRun(127, { parent: closed(48), tickets: { 900: { owner: { handle: { kind: "session", host: "OTHERHOST", id: "x" }, resuming: { launchDir: path.join(scratch, "resume-900-y") } } } } }), /its writer of #900 may still run: .*pid 4127 \(node\.exe\)/],
    137: [makeRun(137, { parent: closed(48), tickets: { 900: { owner: { handle: { kind: "session", host: "OTHERHOST", id: "x" }, unconfirmedResume: { id: "r", launchDir: path.join(scratch, "resume-900-z") } } } } }), /its writer of #900 may still run: .*pid 4137 \(node\.exe\)/],
    128: [makeRun(128, { parent: closed(48) }), /Process \d+ holds .*acme_tickets-128\.json\.lock/],
    129: [makeRun(129, { parent: closed(48) }), /recovery of .*run\.json\.lock is in progress or was interrupted/],
    106: [makeRun(106, { parent: open }), /its parent issue is open; its record shows no published handoff/],
    107: [makeRun(107, { parent: open, handoff: { state: "ready", published: "2026-12-01T00:00:00.000Z" } }), /its parent issue is open; its record shows a handoff published 2026-12-01T00:00:00\.000Z/],
    108: [makeRun(108, { parent: closed(1) }), /its parent issue closed 1\.0 h ago, under the 24\.0 h/],
    109: [makeRun(109, { parent: closed(48), tickets: writer({ pid: process.pid, start: processIdentity(process.pid).start }) }), new RegExp(`its writer of #900, pid ${process.pid}, is running on this host`)],
    110: [makeRun(110, { parent: closed(48) }), /its path is on the command line of pid 4110 \(tail\.exe\)/],
    111: [makeRun(111, { parent: closed(48), owner: null }), /holds no owner\.json naming #111/],
    112: [makeRun(112, { parent: closed(48), dir: path.join(mainRoot, ".tmp", "record") }), /overlaps the checkout/],
    113: [makeRun(113, { parent: closed(48) }), /Process \d+ holds .*run\.json\.lock/],
    114: [makeRun(114, { parent: undefined }), /the state of its parent issue could not be read \(HTTP 404\)/],
    115: [makeRun(115, { parent: closed(48), tickets: writer({ launchDir: path.join(scratch, "launch-900-x") }) }), /its writer of #900 may still run: .*pid 4115 \(node\.exe\)/],
    116: [makeRun(116, { parent: closed(48) }), /repository/],
    117: [makeRun(117, { parent: closed(48), owner: { issue: 999 } }), /holds no owner\.json naming #117/],
    118: [makeRun(118, { parent: closed(48) }), /could not be read/],
    119: [makeRun(119, { parent: closed(48), tickets: { 900: { owner: null, pending: { host: os.hostname(), launchId: "abc", artifactParent: scratch } } } }), /its writer of #900 may still run: .*pid 4119 \(node\.exe\)/],
  };
  fs.writeFileSync(kept[126][0].record, fs.readFileSync(kept[126][0].record, "utf8").replace('"issue":126', '"issue":999'));
  fs.writeFileSync(`${pointerOf(128)}.lock`, JSON.stringify({ token: "t", identity: processIdentity(process.pid) }));
  fs.writeFileSync(`${kept[129][0].record}.lock.recovery`, "{}");
  processes.push(
    { pid: 4127, ppid: 1, name: "node.exe", cmd: `node "${path.join(scratch, "resume-900-y")}"` },
    { pid: 4137, ppid: 1, name: "node.exe", cmd: `node "${path.join(scratch, "resume-900-z")}"` },
    { pid: 4110, ppid: 1, name: "tail.exe", cmd: `tail -f "${path.join(kept[110][0].dir, "logs", "big.log")}"` },
    { pid: 4115, ppid: 1, name: "node.exe", cmd: `node "${path.join(scratch, "launch-900-x")}"` },
    { pid: 4119, ppid: 1, name: "node.exe", cmd: `node "${path.join(scratch, "launch-900-abc")}"` },
  );
  fs.writeFileSync(`${kept[113][0].record}.lock`, JSON.stringify({ token: "t", identity: processIdentity(process.pid) }));
  git(kept[116][0].dir, "init", "-q", "probe");
  fs.writeFileSync(kept[118][0].record, "{");
  const everyPointer = fs.readdirSync(pointers).sort();

  await check("the dry run lists every pointer with its parent's state, host, date, record state and reason, a present folder's size, and changes nothing", async () => {
    const before = machine();
    assert.ok([103, 104, 105].every((n) => before.diagnosed.includes(pointerOf(n))), "the fixture's missing records are not diagnosed");
    const r = await run([]);
    assert.equal(r.status, 0, r.out);
    for (const n of [101, 102, 103, 104]) assert.match(rowOf(r.out, n), /^remove\s/);
    for (const [n, [, reason]] of Object.entries(kept)) {
      assert.match(rowOf(r.out, n), /^keep\s/);
      assert.match(rowOf(r.out, n), reason);
    }
    assert.match(rowOf(r.out, 105), /^keep\s.*written 2\.0 h ago, under the 24\.0 h/);
    assert.match(rowOf(r.out, 101), /\s\d+\.\d KB\s.*closed \d{4}-\d\d-\d\dT\S+; pointer of OTHERHOST since \d{4}-\d\d-\d\dT\S+; record .*run\.json/);
    assert.match(rowOf(r.out, 103), /parent closed .*; record .*run\.json is gone/);
    assert.match(rowOf(r.out, 104), /parent open; .*is gone/);
    assert.match(r.out, /^remove\s+session.scratchpad.writer-101-abc\s/m, "the dry run says the record folder stays, though apply takes it once its pointer goes");
    assert.deepEqual(fs.readdirSync(pointers).sort(), everyPointer);
    assert.ok(fs.existsSync(finished.record) && fs.existsSync(movedAway.record));
  });

  await check("--remove <directory> removes no pointer", async () => {
    const stray = path.join(scratch, "repo.worktrees", "fix", "7-stray");
    fs.mkdirSync(path.dirname(stray), { recursive: true });
    git(mainRoot, "worktree", "add", "-q", "-b", "fix/7-stray", stray, "origin/main");
    const r = await run(["--apply", "--root", mainRoot, "--remove", stray]);
    assert.equal(r.status, 0, r.out);
    assert.equal(fs.existsSync(stray), false, r.out);
    assert.deepEqual(fs.readdirSync(pointers).sort(), everyPointer);
  });

  await check("--apply removes the pointer and record of a finished run and a stale pointer without a record, keeps every other, and the next plan reports nothing for them", async () => {
    const r = await apply();
    assert.equal(r.status, 0, r.out);
    for (const n of [101, 102, 103, 104]) {
      assert.match(rowOf(r.out, n), /^removed\s/);
      assert.equal(fs.existsSync(pointerOf(n)), false, `#${n}'s pointer survived`);
    }
    assert.equal(fs.existsSync(finished.dir), false, "a finished session's record folder outlived its pointer in the same run");
    assert.deepEqual(fs.readdirSync(movedAway.dir), ["owner.json"]);
    assert.equal(fs.readFileSync(path.join(outside, "precious.txt"), "utf8"), "keep", "a link was followed out of the record folder");
    for (const [n, [{ dir, record }, reason]] of Object.entries(kept)) {
      assert.match(rowOf(r.out, n), /^kept\s/);
      assert.match(rowOf(r.out, n), reason);
      assert.ok(fs.existsSync(pointerOf(n)) && fs.existsSync(record) && fs.existsSync(path.join(dir, "logs", "big.log")), `#${n} lost something`);
    }
    assert.ok(fs.existsSync(pointerOf(105)));
    assert.deepEqual(fs.readdirSync(pointers).filter((f) => f.endsWith(".lock")), [path.basename(`${pointerOf(128)}.lock`)], "a lock was left behind, or another process's went");
    fs.unlinkSync(`${pointerOf(128)}.lock`);
    fs.writeFileSync(kept[128][0].record, "{");
    const after = machine();
    assert.ok([101, 102].every((n) => !after.read.includes(n)), "the next plan still reads a finished run");
    assert.ok([101, 102, 103, 104].every((n) => !after.diagnosed.includes(pointerOf(n))), "the next plan still reports a finished run");
    assert.ok(after.next.every((text) => text.includes("clean-worktrees")), "the diagnostic does not name the cleanup that removes a stale pointer");
    const logged = fs.readFileSync(path.join(mainRoot, ".git", LOG_NAME), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(logged.some((l) => l.path === pointerOf(101) && l.decision === "removed"), "the removal was not logged");
  });

  await check("a pointer a new coordinator replaces while it is being removed stays, with the record it named", async () => {
    const { dir, record } = makeRun(130, { parent: closed(48) });
    const during = duringRemoval(130, () => writePointer(130, path.join(scratch, "successor", "run.json"), { hours: 0, coordinator: "local_new" }));
    const r = await apply({ processes: during.processes });
    assert.equal(during.acted(), 1, "the processes were not listed again before the removal");
    assert.equal(r.status, 0, r.out);
    assert.match(rowOf(r.out, 130), /^kept\s.*was replaced during cleanup and now names .*successor.* \(coordinator local_new\)/);
    assert.equal(JSON.parse(fs.readFileSync(pointerOf(130), "utf8")).coordinator, "local_new");
    for (const file of [record, path.join(dir, "logs", "big.log")]) assert.ok(fs.existsSync(file), `${file} went`);
  });

  await check("a process that starts using the record after the run is judged keeps its pointer and record", async () => {
    const { dir, record } = makeRun(132, { parent: closed(48) });
    const during = duringRemoval(132, () => [{ pid: 4132, ppid: 1, name: "node.exe", cmd: `node "${record}"` }]);
    const r = await apply({ processes: during.processes });
    assert.equal(during.acted(), 1, "the processes were not listed again before the removal");
    assert.match(rowOf(r.out, 132), /^kept\s.*pid 4132 \(node\.exe\)/);
    assert.ok(fs.existsSync(pointerOf(132)) && fs.existsSync(record) && fs.existsSync(path.join(dir, "logs", "big.log")));
    fs.unlinkSync(pointerOf(132));
  });

  await check("a removal that stops part-way fails, and keeps the pointer and record for the next run", async () => {
    const { dir, record } = makeRun(131, { parent: closed(48) });
    const r = await apply({ removeScratch: () => { throw Object.assign(new Error("EBUSY: held"), { code: "EBUSY" }); } });
    assert.equal(r.status, 1, r.out);
    assert.match(rowOf(r.out, 131), /^failed\s.*EBUSY/);
    assert.ok(fs.existsSync(pointerOf(131)) && fs.existsSync(record));
    assert.deepEqual([...fs.readdirSync(dir), ...fs.readdirSync(pointers)].filter((f) => f.endsWith(".lock")), [], "a lock was left behind");
    assert.equal((await apply()).status, 0);
    assert.deepEqual([fs.existsSync(pointerOf(131)), fs.readdirSync(dir)], [false, ["owner.json"]]);
  });

  await check("a record or pointer that cannot be deleted fails, and the next run lists and finishes it", async () => {
    for (const [n, target] of [[134, (r) => r.record], [135, () => pointerOf(135)]]) {
      const run = makeRun(n, { parent: closed(48) });
      const blocked = target(run);
      const r = await apply({ removeFile: (p) => { if (path.resolve(p) === path.resolve(blocked)) throw Object.assign(new Error("EBUSY: held"), { code: "EBUSY" }); liveDeps.removeFile(p); } });
      assert.equal(r.status, 1, r.out);
      assert.match(rowOf(r.out, n), /^failed\s.*EBUSY/);
      assert.ok(fs.existsSync(pointerOf(n)), `#${n}'s pointer went before its record, so no run lists what is left`);
      assert.match(rowOf((await apply()).out, n), /^removed\s/);
      assert.deepEqual([fs.existsSync(pointerOf(n)), fs.readdirSync(run.dir)], [false, ["owner.json"]]);
    }
  });

  await check("a record that goes or comes back while its pointer is being removed keeps the pointer, without a failure", async () => {
    const going = makeRun(136, { parent: closed(48) });
    const leaves = duringRemoval(136, () => fs.unlinkSync(going.record));
    const r = await apply({ processes: leaves.processes });
    assert.deepEqual([r.status, leaves.acted()], [0, 1], r.out);
    assert.match(rowOf(r.out, 136), /^kept\s.*its record changed during cleanup/);
    const text = JSON.stringify({ version: 2 });
    const returns = duringRemoval(136, () => fs.writeFileSync(going.record, text));
    const back = await apply({ processes: returns.processes });
    assert.deepEqual([back.status, returns.acted()], [0, 1], back.out);
    assert.match(rowOf(back.out, 136), /^kept\s/);
    assert.equal(fs.readFileSync(going.record, "utf8"), text);
    fs.unlinkSync(pointerOf(136));
  });

  await check("a pointer that cannot be read is listed and stays, and so does a finished run while the processes cannot be listed", async () => {
    const { record } = makeRun(133, { parent: closed(48) });
    fs.writeFileSync(path.join(pointers, "acme_tickets-120.json"), "not json");
    const r = await apply({ processes: () => ({ ok: false, err: "denied" }) });
    assert.match(r.out, /kept\s+acme_tickets-120\.json\s.*could not be read/);
    assert.match(rowOf(r.out, 133), /^kept\s.*processes on this machine could not be listed/);
    assert.ok(fs.existsSync(pointerOf(120)) && fs.existsSync(pointerOf(133)) && fs.existsSync(record));
    const listed = await apply();
    assert.match(rowOf(listed.out, 133), /^kept\s.*acme_tickets-120\.json could not be read/, "a run went though a pointer that cannot be read may name a record in its folder");
  });
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exitCode = failures ? 1 : 0;
