// agent-tooling-timeout-ms: 600000
import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanFilerJobs, cleanTicketLeftovers, cleanWriterArtifacts, liveDeps, main, sessionScratchRoot } from "../../../skills/clean-worktrees/clean-worktrees.mjs";
import { leftInScratch } from "../../../skills/orchestrate-issues/integration.mjs";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ticket-folders-")));
console.log(`Scratch repositories for ticket folders: ${base}`);
const env = { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@example.invalid", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@example.invalid", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "init.defaultBranch", GIT_CONFIG_VALUE_1: "main" };
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")} in ${cwd}:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const origin = path.join(base, "origin.git");
const LINK = process.platform === "win32" ? "junction" : "dir";
const write = (file, text = "bytes") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

function fixture(name) {
  const at = path.join(base, name);
  const f = { at, repo: path.join(at, "impower"), temp: path.join(at, "temp"), closed: new Set(), processes: [], asked: [] };
  f.jobs = `${f.repo}.writer-jobs`;
  fs.mkdirSync(f.temp, { recursive: true });
  git(at, "init", "-q", f.repo);
  git(f.repo, "remote", "add", "origin", origin);
  git(f.repo, "fetch", "-q", "origin");
  git(f.repo, "checkout", "-q", "-B", "main", "origin/main");
  git(f.repo, "remote", "set-head", "origin", "main");
  f.tree = (branch) => {
    const dir = path.join(`${f.repo}.worktrees`, ...branch.split("/"));
    git(f.repo, "worktree", "add", "-q", "-b", branch, dir, "origin/main");
    return dir;
  };
  f.folder = (issue) => path.join(f.jobs, `issue-${issue}`);
  f.dir = (issue, kind, worktree) => {
    const dir = path.join(f.folder(issue), kind);
    write(path.join(dir, "evidence.bin"));
    if (worktree) fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ issue, session: "session-a", worktree }));
    return dir;
  };
  f.records = (issue, scratch, suffix = "a") => write(path.join(f.folder(issue), `scratch-${suffix}.json`), JSON.stringify({ issue, session: "session-a", scratch }));
  f.session = (digits) => {
    const dir = path.join(f.temp, "claude", "s", digits, "scratchpad");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const gh = (args) => {
    f.asked.push(args[1]);
    const issue = Number(/\/issues\/(\d+)$/.exec(args[1])?.[1]);
    if (!issue) return { status: 0, out: "", err: "" };
    const closedAt = args.join(" ").includes("closed_at") ? ` ${new Date(Date.now() - 48 * 3_600_000).toISOString()}` : "";
    const kind = args.join(" ").includes(".pull_request") ? " PR" : "";
    return { status: 0, out: f.closed.has(issue) ? `closed${closedAt}${kind}` : `open${kind}`, err: "" };
  };
  f.deps = (lines, over = {}) => ({
    ...liveDeps, tmpdir: () => f.temp, reviewerSlotRoot: () => path.join(at, "slots"), driverHome: () => path.join(at, "driver"), processes: () => ({ ok: true, list: f.processes }), cwd: () => f.repo, log: (...a) => lines.push(...a.join(" ").split("\n")),
    exec: (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.exec(cmd, args, ...rest)),
    execAsync: async (cmd, args, ...rest) => (cmd === "gh" ? gh(args) : liveDeps.execAsync(cmd, args, ...rest)),
    ...over,
  });
  f.run = async (argv, over) => {
    const lines = [];
    const status = await main(argv, f.deps(lines, over));
    return { status, lines, out: lines.join("\n") };
  };
  f.dry = (over) => f.run([], over);
  f.apply = (over) => f.run(["--apply", "--root", f.repo], over);
  f.sweep = async (apply, over = {}) => {
    const lines = [];
    const result = await cleanWriterArtifacts({ mainRoot: f.repo, processes: { ok: true, list: f.processes } }, f.deps(lines, over), apply, over.record ?? (() => {}));
    return { ...result, out: lines.join("\n") };
  };
  return f;
}

const rowsFor = (r, label) => r.lines.filter((l) => /^(keep|remove|kept|removed|failed)\s/.test(l) && l.split(/\s{2,}/)[1] === label);
const row = (r, label, decision, why = /./) => {
  const rows = rowsFor(r, label);
  assert.equal(rows.length, 1, `${label} has ${rows.length} rows:\n${r.out}`);
  assert.equal(rows[0].split(/\s/)[0], decision, `${rows[0]}\n${r.out}`);
  assert.match(rows[0], why);
  assert.match(rows[0], /  \d[\d.]* (?:B|KB|MB)\s/, `the row has no size: ${rows[0]}`);
};
const failures = [];
const check = async (name, body) => {
  if (!name.includes(process.argv[2] ?? "")) return;
  try {
    await body(fixture(`f${failures.length}-${Math.random().toString(36).slice(2, 8)}`));
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL: ${name}\n  ${String(err.stack ?? err.message).split("\n").slice(0, 60).join("\n  ")}`);
  }
};

try {
  git(base, "init", "-q", "--bare", origin);
  git(base, "init", "-q", "seed");
  git(path.join(base, "seed"), "commit", "-q", "--allow-empty", "-m", "one");
  git(path.join(base, "seed"), "push", "-q", origin, "HEAD:main");
  const gone = path.join(base, "gone-worktree");

  await check("ticket folders are listed with every directory in them, and what is finished goes by the rules of the session scratch", async (f) => {
    const standing = f.tree("feat/2-stands"), held = path.join(f.folder(7), "tree");
    const label = (dir) => path.relative(f.jobs, dir);
    const writer1 = f.dir(1, "writer-1-a", gone), writer2 = f.dir(2, "writer-2-a", standing);
    const finished = [f.dir(3, "writer-3-a", f.repo), f.dir(3, "launch-3-b"), f.dir(3, "resume-3-c")], notes = f.dir(3, "notes");
    write(path.join(f.folder(3), "filer-3-body.md"));
    const target = path.join(f.at, "target");
    write(path.join(target, "keep.txt"));
    fs.symlinkSync(target, path.join(notes, "inner-link"), LINK);
    fs.symlinkSync(target, path.join(f.folder(3), "a-link"), LINK);
    const pointed = f.dir(4, "writer-4-a", f.repo), busy = f.dir(5, "writer-5-a", f.repo);
    write(path.join(f.repo, ".git", "orchestrate-issues", "acme_widget-4.json"), JSON.stringify({ record: path.join(pointed, "run.json") }));
    f.processes.push({ pid: 777, name: "node.exe", cmd: `node probe.mjs "${busy}"` });
    const writer6 = f.dir(6, "writer-6-a", f.repo), own = path.join(f.folder(6), "copy"), beside = f.dir(6, "beside");
    git(f.folder(6), "clone", "-q", origin, own);
    git(own, "commit", "-q", "--allow-empty", "-m", "own work");
    fs.mkdirSync(f.folder(7), { recursive: true });
    git(f.repo, "worktree", "add", "-q", "--detach", held, "origin/main");
    const clean = path.join(f.folder(8), "copy");
    fs.mkdirSync(f.folder(8));
    git(f.folder(8), "clone", "-q", origin, clean);
    const stranger = path.join(f.jobs, "misc");
    write(path.join(stranger, "note.txt"));
    for (const issue of [3, 4, 5, 6, 7, 8]) f.closed.add(issue);

    const judge = (r, goes, stays) => {
      for (const dir of [writer1, ...finished, writer6, clean]) row(r, label(dir), goes);
      row(r, "issue-1", stays, /its issue \S+#1 is open/);
      row(r, label(writer2), stays, /is still there and its issue \S+#2 is open/);
      row(r, label(notes), goes);
      row(r, path.join("issue-3", "(2 files)"), goes);
      for (const folder of ["issue-3", "issue-8"]) row(r, folder, goes);
      row(r, label(pointed), stays, /the coordinator pointer .* names its run record/);
      row(r, "issue-4", stays, /writer-4-a in it stays/);
      row(r, label(busy), stays, /command line of pid 777/);
      row(r, "issue-5", stays, /writer-5-a in it stays/);
      for (const at of [label(own), label(beside), "issue-6"]) row(r, at, stays, /it holds a \.git at .*copy, which has (?:1 commit|commit [0-9a-f]{12}) not on origin/);
      for (const at of [label(held), "issue-7"]) row(r, at, stays, /it holds another worktree \(/);
      row(r, "misc", stays, /not a ticket folder/);
    };
    judge(await f.dry(), "remove", "keep");
    assert.ok([writer1, ...finished, notes, clean].every((dir) => fs.existsSync(dir)), "a dry run removed a directory");
    const applied = await f.apply();
    assert.equal(applied.status, 0, applied.out);
    judge(applied, "removed", "kept");
    assert.deepEqual(fs.readdirSync(f.jobs).sort(), ["issue-1", "issue-2", "issue-4", "issue-5", "issue-6", "issue-7", "misc"]);
    for (const kept of [writer2, pointed, busy, own, beside, held, stranger, path.join(target, "keep.txt")]) assert.ok(fs.existsSync(kept), `${kept} went`);
  });

  await check("a recorded scratch directory is listed once, its loose files go once every ticket that records it is finished, and its record and ticket folder stay until it is empty", async (f) => {
    const shared = f.session("000000000009"), layout = f.session("000000000010"), absent = path.join(f.at, "absent");
    write(path.join(shared, "brief.md"));
    write(path.join(shared, "compare", "note.txt"));
    write(path.join(layout, "log.txt"));
    write(path.join(layout, "writer-10-old", "owner.json"), JSON.stringify({ issue: 10, worktree: f.repo }));
    f.dir(9, "writer-9-a", f.repo);
    f.dir(10, "writer-10-a", f.repo);
    f.records(9, shared);
    f.records(10, shared);
    f.records(10, layout, "b");
    f.records(12, absent);
    for (const issue of [9, 12]) f.closed.add(issue);
    const files = path.join("000000000009", "scratchpad", "(1 file)"), folder = path.join("000000000009", "scratchpad", "compare");
    const first = await f.apply();
    assert.equal(first.status, 0, first.out);
    row(first, files, "kept", /the work it was recorded for is not finished: issue-10: its issue \S+#10 is open/);
    row(first, folder, "kept", /not a folder this tool knows/);
    row(first, path.join("000000000010", "scratchpad", "(1 file)"), "kept", /issue-10: its issue/);
    row(first, path.join("000000000010", "scratchpad", "writer-10-old"), "kept");
    row(first, "issue-9", "kept", /its scratch record scratch-a\.json names .*000000000009.*, which still holds 2 entries/);
    row(first, "issue-12", "removed");
    assert.ok(fs.existsSync(path.join(shared, "brief.md")) && !fs.existsSync(path.join(f.folder(9), "writer-9-a")) && !fs.existsSync(f.folder(12)));

    f.closed.add(10);
    const dry = await f.dry();
    row(dry, files, "remove");
    row(dry, "issue-9", "keep", /which still holds 1 entry$/);
    row(dry, path.join("issue-10", "scratch-b.json"), "remove", /is gone or empty$/);
    const second = await f.apply();
    assert.equal(second.status, 0, second.out);
    row(second, files, "removed");
    row(second, folder, "kept");
    row(second, "issue-9", "kept", /which still holds 1 entry$/);
    row(second, "issue-10", "kept", /which still holds 1 entry$/);
    assert.deepEqual([fs.readdirSync(shared), fs.readdirSync(layout), fs.readdirSync(f.folder(10))], [["compare"], [], ["scratch-a.json"]]);

    fs.rmSync(path.join(shared, "compare"), { recursive: true });
    const third = await f.apply();
    for (const issue of [9, 10]) row(third, `issue-${issue}`, "removed");
    assert.deepEqual([fs.readdirSync(f.jobs), fs.existsSync(shared)], [[], true]);
  });

  await check("a scratch directory in no session layout, or with no system temp directory, is listed and nothing in it is removed", async (f) => {
    const outside = path.join(f.at, "runner", "scratch"), inside = f.session("000000000011");
    for (const dir of [outside, inside]) {
      write(path.join(dir, "log.txt"));
      write(path.join(dir, "writer-11-old", "owner.json"), JSON.stringify({ issue: 11, worktree: path.join(`${f.repo}.worktrees`, "feat", "11-gone") }));
    }
    const writer = f.dir(11, "writer-11-a", gone);
    f.records(11, outside);
    f.records(11, inside, "b");
    f.closed.add(11);
    const kept = await f.sweep(true, { tmpdir: () => null });
    for (const dir of [outside, inside]) {
      for (const at of [dir, path.join(dir, "writer-11-old")]) assert.deepEqual(kept.rows.filter((r) => r.path === at).map((r) => [r.decision, /in no session scratch folder this tool reads/.test(r.why)]), [["kept", true]], kept.out);
      assert.deepEqual(fs.readdirSync(dir).sort(), ["log.txt", "writer-11-old"]);
    }
    assert.ok(!fs.existsSync(writer), "a writer directory in a ticket folder needs no system temp directory");
    const swept = await f.sweep(true);
    assert.deepEqual([fs.readdirSync(outside).length, fs.readdirSync(inside).length], [2, 0], swept.out);
  });

  await check("what changes between the judgement and the removal keeps what it covers", async (f) => {
    const scratch = f.session("000000000012");
    write(path.join(scratch, "log.txt"));
    f.records(12, scratch);
    f.records(13, path.join(f.at, "absent"));
    write(path.join(f.folder(14), "scratch-a.json"), "{");
    f.dir(15, "notes");
    for (const issue of [12, 13, 14, 15]) f.closed.add(issue);
    const r = await f.sweep(true, { record: ({ decision, path: at }) => {
      if (decision !== "removing") return;
      if (at === scratch) f.records(20, scratch);
      if (at === f.folder(13)) f.dir(13, "writer-13-late", f.repo);
      if (at === path.join(f.folder(15), "notes")) f.dir(15, "writer-15-late", f.repo);
    } });
    const why = (at) => r.rows.find((x) => x.path === at && x.decision === "kept")?.why ?? r.out;
    assert.match(why(scratch), /issue-20: its issue \S+#20 is open/);
    assert.match(why(f.folder(13)), /writer-13-late in it stays/);
    assert.match(why(f.folder(14)), /its scratch record scratch-a\.json could not be read/);
    assert.match(why(path.join(f.folder(15), "notes")), /writer-15-late in it stays/);
    for (const kept of [path.join(scratch, "log.txt"), path.join(f.folder(13), "writer-13-late"), path.join(f.folder(14), "scratch-a.json"), path.join(f.folder(15), "notes")]) assert.ok(fs.existsSync(kept), `${kept} went`);
    assert.equal(r.failed, 0);

    const old = f.session("000000000013"), unread = path.join(f.folder(21), "scratch-a.json");
    write(path.join(old, "log.txt"));
    write(path.join(old, "writer-16-old", "owner.json"), JSON.stringify({ issue: 16, worktree: f.repo }));
    f.closed.add(16);
    write(unread, "{");
    const doubtful = await f.sweep(false);
    const files = (result) => result.rows.find((x) => x.path === old && x.files);
    assert.match(files(doubtful).why, /issue-21, whose scratch record cannot be read: its issue \S+#21 is open/, doubtful.out);
    fs.rmSync(unread);
    const denied = await f.sweep(false, { readEntries: (p) => { if (p === f.jobs) throw Object.assign(new Error("denied"), { code: "EACCES" }); return liveDeps.readEntries(p); } });
    assert.match(files(denied).why, /the ticket folders under .* could not be read \(EACCES\)/);
    assert.equal(denied.rows.find((x) => x.path === f.jobs).decision, "keep");
    const late = await f.sweep(true, { record: ({ decision, path: at }) => { if (decision === "removing" && at === old) f.records(22, old); } });
    assert.match(files(late).why, /issue-22: its issue \S+#22 is open/);
    assert.ok(fs.existsSync(path.join(old, "log.txt")));
    f.closed.add(22);
    assert.equal(files(await f.sweep(true)).decision, "removed");
  });

  const byName = (f, dir, over) => f.run(["--apply", "--root", f.repo, "--remove", dir], over);
  const refuses = (f, dir, why, over) => assert.rejects(byName(f, dir, over), (err) => {
    assert.match(err.message, why, dir);
    assert.match(err.message, /nothing was touched|name that worktree instead/, dir);
    return true;
  }, `${dir} was accepted`);

  await check("--remove takes a folder the dry run lists in a session's scratch directory, unlinks what leads out of it, and the next run finishes the ticket folder", async (f) => {
    const cli = path.join(sessionScratchRoot(f.repo, f.temp), "session-60", "scratchpad"), found = f.session("000000000060"), recorded = f.session("000000000061");
    write(path.join(found, "w", "writer-60-old", "owner.json"), JSON.stringify({ issue: 60, worktree: f.repo }));
    f.records(61, recorded);
    for (const issue of [60, 61]) f.closed.add(issue);
    const folders = [[cli, "bare"], [found, "top"], [found, path.join("w", "beside")], [recorded, "probe"], [recorded, "left.removing"]].map(([scratch, name]) => ({ dir: path.join(scratch, name), label: path.join(path.basename(path.dirname(scratch)), "scratchpad", name) }));
    const target = path.join(f.at, "live-checkout"), bytes = Buffer.from([0, 1, 2, 253, 254, 255]);
    write(path.join(target, "node_modules", "kept.bin"), bytes);
    write(path.join(target, "repo", ".git", "HEAD"));
    for (const { dir } of folders) {
      write(path.join(dir, "inner", "note.txt"));
      fs.symlinkSync(target, path.join(dir, "inner", "out"), LINK);
      fs.symlinkSync(path.join(dir, "inner"), path.join(dir, "around"), LINK);
    }
    const dry = await f.dry();
    for (const { label } of folders) row(dry, label, "keep", /not a folder this tool knows .*`--apply --root <main> --remove <path>` removes it by name/);
    f.closed.delete(60);
    const full = await f.apply();
    f.closed.add(60);
    assert.equal(full.status, 0, full.out);
    assert.deepEqual([folders.filter(({ dir }) => !fs.existsSync(dir)), fs.readdirSync(f.folder(61))], [[], ["scratch-a.json"]], full.out);
    for (const { dir } of folders) {
      const r = await byName(f, dir);
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /^removed\s.*2 links unlinked first, targets untouched/m);
      assert.ok(!fs.existsSync(dir), `${dir} is still there`);
      assert.deepEqual([fs.readFileSync(path.join(target, "node_modules", "kept.bin")), fs.readdirSync(target).sort()], [bytes, ["node_modules", "repo"]], "a link was followed");
    }
    const logged = fs.readFileSync(path.join(f.repo, ".git", "clean-worktrees.log"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.decision === "removed").map((r) => r.path);
    assert.deepEqual(folders.filter(({ dir }) => !logged.includes(dir)), [], "a removal is not in the log");
    assert.deepEqual([fs.readdirSync(recorded), fs.existsSync(f.folder(61))], [[], true]);
    const last = await f.apply();
    row(last, path.join("issue-61", "scratch-a.json"), "removed");
    row(last, "issue-61", "removed");
    assert.ok(!fs.existsSync(f.folder(61)));
  });

  await check("--remove refuses a scratch folder that is or holds a repository or a worktree, that a process or a run pointer names, or that cannot be read, before it unlinks anything", async (f) => {
    const scratch = f.session("000000000062"), target = path.join(f.at, "target");
    f.records(62, scratch);
    f.closed.add(62);
    write(path.join(target, "keep.txt"));
    const folders = ["own", "clone", "bare", "tree", "used", "pointed", "unread", "late"].map((name) => {
      const dir = path.join(scratch, name);
      write(path.join(dir, "note.txt"));
      fs.symlinkSync(target, path.join(dir, "out"), LINK);
      return dir;
    });
    const [own, clone, bare, tree, used, pointed, unread, late] = folders;
    git(own, "init", "-q");
    git(clone, "clone", "-q", origin, "src");
    git(bare, "init", "-q", "--bare", "store");
    git(f.repo, "worktree", "add", "-q", "--detach", path.join(tree, "in"), "origin/main");
    f.processes.push({ pid: 777, name: "node.exe", cmd: `node probe.mjs "${path.join(used, "note.txt")}"` });
    const pointer = path.join(f.repo, ".git", "orchestrate-issues", "acme_widget-62.json");
    const names = (dir) => write(pointer, JSON.stringify({ record: path.join(dir, "run.json") }));
    names(pointed);
    await refuses(f, own, /holds a \.git but is not a registered worktree/);
    await refuses(f, clone, /it holds a \.git at/);
    await refuses(f, bare, /it holds a repository at/);
    await refuses(f, tree, /holds another worktree/);
    await refuses(f, used, /on the command line of pid 777/);
    await refuses(f, pointed, /the coordinator pointer .* names its run record/);
    await refuses(f, unread, /could not be read \(out: EACCES\)/, { scan: async (p) => ({ ...await liveDeps.scan(p), unreadable: ["out: EACCES"] }) });
    let scans = 0;
    await refuses(f, late, /the coordinator pointer .* names its run record/, { scan: async (p) => {
      if (p === late && !scans++) names(late);
      return liveDeps.scan(p);
    } });
    assert.equal(scans, 1, "the pointer was not written between the check and the removal");
    write(pointer, "{");
    await refuses(f, late, /the coordinator pointer .* could not be read/);
    for (const dir of folders) assert.ok(fs.existsSync(path.join(dir, "note.txt")) && fs.lstatSync(path.join(dir, "out")).isSymbolicLink(), `${dir} was touched`);
  });

  await check("--remove refuses a scratch folder while its session may still use it", async (f) => {
    const recorded = f.session("000000000063"), held = f.session("000000000064"), launched = f.session("000000000065");
    f.records(63, recorded);
    f.records(68, recorded);
    f.dir(63, "writer-63-a", f.repo);
    write(path.join(held, "writer-64-a", "owner.json"), JSON.stringify({ issue: 64, worktree: f.repo }));
    write(path.join(launched, "writer-65-a", "owner.json"), JSON.stringify({ issue: 65, worktree: f.repo }));
    write(path.join(launched, "w", "launch-66-a", "out.jsonl"));
    write(path.join(launched, "w", "resume-67-a", "out.jsonl"));
    for (const issue of [63, 65]) f.closed.add(issue);
    const [a, b, c] = [recorded, held, launched].map((dir) => path.dirname(write(path.join(dir, "notes", "note.txt"))));
    await refuses(f, a, /issue-68: its issue \S+#68 is open/);
    await refuses(f, b, /writer-64-a in it stays \(.*#64 is open/);
    await refuses(f, c, /launch-66-a in it stays \(.*#66 is open/);
    f.closed.add(66);
    await refuses(f, c, /resume-67-a in it stays \(.*#67 is open/);
    for (const issue of [64, 67, 68]) f.closed.add(issue);
    const unread = write(path.join(f.folder(69), "scratch-a.json"), "{");
    await refuses(f, a, /issue-69, whose scratch record cannot be read: its issue \S+#69 is open/);
    fs.rmSync(unread);
    for (const dir of [a, b, c]) {
      assert.ok(fs.existsSync(path.join(dir, "note.txt")), `${dir} was touched`);
      const r = await byName(f, dir);
      assert.deepEqual([r.status, fs.existsSync(dir)], [0, false], r.out);
    }
    const nested = path.join(f.session("000000000066"), "w"), holder = path.join(f.session("000000000067"), "holder");
    write(path.join(nested, "writer-65-b", "owner.json"), JSON.stringify({ issue: 65, worktree: f.repo }));
    const beside = path.dirname(write(path.join(nested, "beside", "note.txt")));
    write(path.join(holder, "inner", "note.txt"));
    f.records(71, nested);
    f.records(72, path.join(holder, "inner"));
    f.records(65, path.dirname(holder));
    await refuses(f, beside, /issue-71: its issue \S+#71 is open/);
    await refuses(f, holder, /issue-72: its issue \S+#72 is open/);
    for (const issue of [71, 72]) f.closed.add(issue);
    for (const dir of [beside, holder]) assert.equal((await byName(f, dir)).status, 0, dir);
  });

  await check("--remove refuses whatever in or around a session's scratch directory the dry run does not list as a folder of this checkout", async (f) => {
    const scratch = f.session("000000000070"), outside = path.join(f.at, "runner", "scratch"), foreign = f.session("000000000071"), repository = f.session("000000000072");
    f.records(70, scratch);
    f.records(70, outside, "b");
    f.records(70, repository, "c");
    f.closed.add(70);
    git(repository, "init", "-q");
    const target = path.dirname(write(path.join(f.at, "target", "note.txt"))), link = path.join(scratch, "link"), alias = path.join(f.at, "alias");
    fs.symlinkSync(target, link, LINK);
    const unlisted = /the dry run does not list it/, unknown = /neither git nor this tool's log knows it/;
    const named = [
      [scratch, /scratch directory itself/],
      ...["writer-70-a", "launch-70-a", "resume-70-a", path.join("w", "launch-70-b"), path.join("writer-70-a", "deeper")].map((name) => [path.join(scratch, name), /in a writer, launch or resume directory/]),
      [path.join(scratch, "w"), unlisted],
      [path.join(scratch, "listed", "deeper"), unlisted],
      [path.join(outside, "notes"), /in no session scratch folder this tool reads/],
      [path.join(foreign, "notes"), unknown],
      [foreign, unknown],
      [path.join(repository, "notes"), unlisted],
      [repository, /scratch directory itself/],
    ];
    for (const [dir] of named) write(path.join(dir, "note.txt"));
    fs.symlinkSync(path.join(scratch, "listed"), alias, LINK);
    for (const [dir, why] of [...named, [link, /is a link/], [alias, unknown], [path.join(scratch, "absent"), /it does not exist/]]) await refuses(f, dir, why);
    assert.deepEqual(named.filter(([dir]) => !fs.existsSync(path.join(dir, "note.txt"))), []);
    assert.ok(fs.existsSync(path.join(target, "note.txt")) && fs.existsSync(link) && fs.existsSync(alias));
    const dry = await f.dry();
    for (const label of [path.join("000000000072", "scratchpad"), path.join("scratch", "notes")]) assert.ok(rowsFor(dry, label).length === 1 && !rowsFor(dry, label)[0].includes("--remove"), dry.out);
  });

  await check("a worktree removed by name takes its ticket's folder with it and leaves another ticket's", async (f) => {
    const tree = f.tree("feat/30-named"), scratch = f.session("000000000030");
    f.dir(30, "writer-30-a", f.repo);
    f.dir(31, "writer-31-a", tree);
    f.dir(32, "writer-32-a", gone);
    write(path.join(f.folder(30), "filer-30-body.md"));
    write(path.join(scratch, "log.txt"));
    f.records(30, scratch);
    for (const issue of [30, 31, 32]) f.closed.add(issue);
    const r = await f.run(["--apply", "--root", f.repo, "--remove", tree]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual([fs.existsSync(tree), fs.readdirSync(f.jobs), fs.readdirSync(scratch)], [false, ["issue-32"], []], r.out);
    assert.ok(!r.out.includes("issue-32"), `another ticket was judged:\n${r.out}`);
    assert.match(r.lines.at(-1), /ticket folder of it stays\.$/);

    const waiting = f.tree("feat/33-waits"), shared = f.session("000000000033");
    f.dir(33, "writer-33-a", waiting);
    f.records(33, shared);
    f.records(34, shared);
    write(path.join(shared, "log.txt"));
    f.closed.add(33);
    const held = await f.run(["--apply", "--root", f.repo, "--remove", waiting]);
    assert.match(held.lines.at(-1), /still there, for the reasons above: .*its ticket folder issue-33\.$/);
    assert.ok(fs.existsSync(path.join(shared, "log.txt")));
    const lines = [];
    const left = await cleanTicketLeftovers({ mainRoot: f.repo, worktree: waiting, branch: "feat/33-waits", ticket: 33 }, f.deps(lines));
    const stays = lines.filter((l) => /^kept\s/.test(l));
    assert.equal(left.failed, 0);
    assert.ok(stays.length === 2 && stays.every((l) => left.lasting.includes(l)), `what waits for another ticket or a person is work left:\n${lines.join("\n")}`);
  });

  await check("a link where a job folder belongs loses nothing behind it, and a removal by name says so", async (f) => {
    const old = new Date(Date.now() - 48 * 3_600_000), victims = [];
    for (const kind of ["writer", "review", "filer"]) {
      const target = path.join(f.at, `elsewhere-${kind}`), victim = write(path.join(target, "keep-me.txt"));
      fs.utimesSync(victim, old, old);
      fs.symlinkSync(target, `${f.repo}.${kind}-jobs`, LINK);
      victims.push(victim, write(path.join(target, "recent.txt")));
    }
    const inside = path.join(f.folder(35), "writer-35-a");
    f.dir(35, "writer-35-a", f.repo);
    victims.push(write(path.join(f.at, "elsewhere-review", "pr-7", "round-1", "review.txt")));
    victims.push(write(path.join(f.at, "elsewhere-filer", "filer-7-a", "owner.json"), JSON.stringify({ state: "removed" })));
    const strays = ["review", "filer"].map((kind) => [path.join(`${f.repo}.${kind}-jobs`, `misc-${kind}`), write(path.join(f.at, `elsewhere-${kind}`, `misc-${kind}`, "important.txt"))]);
    victims.push(...strays.map(([, file]) => file));
    for (const number of [7, 35]) f.closed.add(number);
    const scanned = [], seen = (name) => (p, ...rest) => { if (/-jobs\b.+/.test(path.relative(f.at, p)) && !/-jobs$/.test(p)) scanned.push(`${name} ${p}`); return liveDeps[name](p, ...rest); };
    const r = await f.apply(Object.fromEntries(["scan", "lstat", "mtimeMs", "readFile"].map((name) => [name, seen(name)])));
    assert.deepEqual([scanned, f.asked.filter((a) => a.endsWith("/issues/7"))], [[], []], "what lies behind a linked job folder is scanned or looked up");
    for (const name of ["pr-7", "filer-7-a", "misc-review", "misc-filer"]) assert.match(r.lines.find((l) => l.split(/\s+/)[1] === name) ?? r.out, /^kept [^;]*-jobs is a link, so what is in it lies somewhere else; left for a person$/);
    for (const [dir] of strays) await assert.rejects(f.run(["--apply", "--root", f.repo, "--remove", dir]), /-jobs is a link, so what is in it lies somewhere else; left for a person; nothing was touched/);
    for (const name of ["keep-me", "recent"]) assert.equal(r.lines.filter((l) => new RegExp(`^kept\\s+${name}\\.txt\\s+the \\w+ job folder cannot be cleaned: .*-jobs is a link`).test(l)).length, 3, r.out);
    const refused = (result) => assert.equal(result.lines.filter((l) => l.startsWith("kept") && l.includes("impower.writer-jobs ") && l.endsWith("the ticket folders could not be read (it is a link)")).length, 1, result.out);
    refused(r);
    assert.deepEqual(victims.filter((v) => !fs.existsSync(v)), [], r.out);
    const tree = f.tree("feat/35-linked");
    const named = await f.run(["--apply", "--root", f.repo, "--remove", tree]);
    refused(named);
    assert.match(named.lines.at(-1), /still there, for the reasons above: .*its ticket folder, if it has one\.$/);
    assert.ok(named.lines.some((l) => /^kept\s+its review job directory, if it has one\s+.*review-jobs is a link/.test(l)), named.out);
    assert.ok(fs.existsSync(inside));
  });

  await check("a link that leads nowhere at the ticket folders is not taken for their absence", async (f) => {
    const target = path.join(f.at, "unmounted");
    fs.mkdirSync(target);
    fs.symlinkSync(target, f.jobs, LINK);
    fs.rmdirSync(target);
    const notes = write(path.join(f.session("000000000050"), "active-notes.md"));
    write(path.join(path.dirname(notes), "writer-50-old", "owner.json"), JSON.stringify({ issue: 50, worktree: path.join(`${f.repo}.worktrees`, "feat", "50-gone") }));
    const dangling = await f.sweep(true);
    assert.ok(fs.existsSync(notes), dangling.out);
    assert.match(dangling.rows.find((x) => x.path === f.jobs)?.why ?? dangling.out, /^the ticket folders could not be read \(it is a link\)$/);
    for (const kind of ["review", "filer"]) {
      fs.mkdirSync(target);
      fs.symlinkSync(target, `${f.repo}.${kind}-jobs`, LINK);
      fs.rmdirSync(target);
    }
    const says = (r, kind) => r.lines.some((l) => new RegExp(`^(keep|kept)\\s+impower\\.${kind}-jobs\\s+.*${kind}-jobs is a link`).test(l));
    for (const r of [await f.dry(), await f.apply()]) assert.deepEqual(["review", "filer"].map((kind) => says(r, kind)), [true, true], r.out);
    const named = await f.run(["--apply", "--root", f.repo, "--remove", f.tree("feat/50-named")]);
    assert.match(named.lines.at(-1), /still there, for the reasons above: its review job directory, if it has one, its ticket folder, if it has one\.$/);
  });

  await check("a link at a scratch directory or above it loses nothing behind it", async (f) => {
    const slug = path.basename(sessionScratchRoot(f.repo, f.temp)), claude = path.join(f.temp, "claude");
    f.closed.add(36);
    for (const [name, link, inner] of [
      ["desktop scratchpad", path.join(claude, "s", "000000000036", "scratchpad"), "."],
      ["CLI scratchpad", path.join(claude, slug, "session-36", "scratchpad"), "."],
      ["CLI checkout folder", path.join(claude, slug), path.join("session-36", "scratchpad")],
      ["claude folder", claude, path.join("s", "000000000036", "scratchpad")],
    ]) {
      const target = path.join(f.at, `elsewhere ${name}`), scratch = path.join(target, inner);
      const behind = [write(path.join(scratch, "keep-me.txt")), write(path.join(scratch, "launch-36-a", "out.jsonl")), write(path.join(scratch, "writer-36-a", "owner.json"), JSON.stringify({ issue: 36, worktree: f.repo }))];
      fs.rmSync(link, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(target, link, LINK);
      f.asked.length = 0;
      const opened = [], seen = (what) => (p, ...rest) => { if (p.startsWith(link + path.sep) && p !== path.join(link, path.relative(target, scratch))) opened.push(`${what} ${p}`); return liveDeps[what](p, ...rest); };
      const swept = await f.sweep(true, { readFile: seen("readFile"), scan: seen("scan") });
      assert.deepEqual([behind.filter((p) => !fs.existsSync(p)), swept.rows.length], [[], 3], `${name}:\n${swept.out}`);
      const whose = name.startsWith("CLI") ? [] : ["launch-36-a", "writer-36-a"].map((dir) => `readFile ${path.join(link, path.relative(target, scratch), dir, "owner.json")}`);
      assert.deepEqual([opened, f.asked, swept.rows.filter((x) => x.size !== null)], [whose, [], []], `${name}: what lies behind the link is read, sized or looked up`);
      const says = (x) => x.decision === "kept" && x.lasting && x.why.includes(`${link} is a link, so what is in it lies somewhere else`);
      assert.ok(swept.rows.every(says), `${name}:\n${swept.out}`);
      for (const dir of ["launch-36-a", "writer-36-a"]) fs.rmSync(path.join(scratch, dir), { recursive: true });
      const record = f.records(36, path.join(link, path.relative(target, scratch)));
      const alone = await f.sweep(true), files = alone.rows.filter((x) => x.files);
      assert.deepEqual([fs.existsSync(behind[0]), fs.existsSync(record), files.length, files.every(says)], [true, true, 1, true], `${name}, files alone:\n${alone.out}`);
      fs.unlinkSync(link);
      fs.rmSync(f.jobs, { recursive: true });
    }
    const scratch = path.join(claude, "s", "000000000037", "scratchpad"), target = path.join(f.at, "unmounted");
    fs.mkdirSync(target);
    fs.mkdirSync(path.dirname(scratch), { recursive: true });
    fs.symlinkSync(target, scratch, LINK);
    fs.rmdirSync(target);
    fs.unlinkSync(scratch);
    const shared = path.join(f.at, "shared"), listed = [], file = write(path.join(shared, "keep-me.txt"));
    write(path.join(shared, "sub", "launch-36-a", "out.jsonl"));
    fs.symlinkSync(shared, scratch, LINK);
    for (const issue of [36, 99]) f.records(issue, scratch);
    f.asked.length = 0;
    const byName = await cleanWriterArtifacts({ mainRoot: f.repo, processes: { ok: true, list: [] } }, f.deps([], { listDirs: (p, ...rest) => { listed.push(p); return liveDeps.listDirs(p, ...rest); } }), true, () => {}, { dirs: null, tickets: new Set([36]) });
    assert.ok(fs.existsSync(file) && byName.rows.some((x) => x.files && x.why.includes(`${scratch} is a link`)));
    assert.deepEqual([f.asked.filter((a) => a.endsWith("/issues/99")), listed.filter((p) => p === path.join(scratch, "sub")).length], [[], 2], "a linked scratch directory is judged after it is listed");
    fs.rmSync(f.jobs, { recursive: true });
    fs.unlinkSync(scratch);
    fs.mkdirSync(target);
    fs.symlinkSync(target, scratch, LINK);
    fs.rmdirSync(target);
    const kept = f.records(36, scratch), swept = await f.sweep(true);
    assert.ok(fs.existsSync(kept), `a record whose scratch directory is a link that leads nowhere goes:\n${swept.out}`);
  });

  await check("a scratch record that leads through a link says nothing about the session at its end", async (f) => {
    const claude = path.join(f.temp, "claude"), theirs = f.session("000000000099"), cli = path.join(sessionScratchRoot(f.repo, f.temp), "session-99", "scratchpad");
    const victims = [theirs, cli].flatMap((dir) => [write(path.join(dir, "notes.md"))]);
    victims.push(write(path.join(theirs, "launch-36-a", "out.jsonl")), write(path.join(theirs, "secret", "plan.md")));
    f.closed.add(36);
    const session = path.join(claude, "s", "000000000036"), elsewhere = path.join(f.at, "some-link"), above = path.join(f.at, "above");
    for (const [name, link, to, scratch] of [
      ["scratchpad", path.join(session, "scratchpad"), theirs, path.join(session, "scratchpad")],
      ["session folder", session, path.dirname(theirs), path.join(session, "scratchpad")],
      ["a link outside the temp directory", elsewhere, cli, elsewhere],
      ["a link above a path outside the temp directory", above, path.dirname(cli), path.join(above, "scratchpad")],
      ["a session folder that leads nowhere", session, path.join(f.at, "unmounted"), path.join(session, "scratchpad")],
    ]) {
      fs.rmSync(session, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(link), { recursive: true });
      if (!fs.existsSync(to)) fs.mkdirSync(to);
      fs.symlinkSync(to, link, LINK);
      if (to.endsWith("unmounted")) fs.rmdirSync(to);
      const record = f.records(36, scratch), swept = await f.sweep(true);
      assert.deepEqual([victims.filter((v) => !fs.existsSync(v)), fs.existsSync(record)], [[], true], `${name}:\n${swept.out}`);
      const named = swept.rows.filter((x) => x.path === f.folder(36) || x.path.startsWith(scratch));
      assert.equal(named.length, to === path.dirname(theirs) || to === theirs ? 4 : to.endsWith("unmounted") ? 1 : 2, swept.out);
      for (const x of named) assert.match(x.why, /is a link, so what is in it lies somewhere else/, `${name}: ${x.path}`);
      for (const x of named.filter((x) => x.path !== f.folder(36))) assert.equal(x.size, null, `${x.path} was opened`);
      fs.unlinkSync(link);
    }
  });

  await check("a finished run behind a linked ticket folder keeps its record, its files and its pointer", async (f) => {
    f.closed.add(74);
    for (const at of [f.jobs, f.folder(74)]) {
      const target = path.join(f.at, `behind-${path.basename(at)}`), inner = path.relative(at, path.join(f.folder(74), "writer-74-a"));
      const record = path.join(f.folder(74), "writer-74-a", "run.json");
      const files = [
        write(path.join(target, inner, "run.json"), JSON.stringify({ version: 2, revision: 1, runId: "run-74", repository: "acme/code", ticketsRepository: "acme/tickets", issue: 74, checkout: f.repo, coordinator: { session: "local_74", host: "OTHERHOST" }, operations: [], log: [], tickets: {} })),
        write(path.join(target, inner, "owner.json"), JSON.stringify({ issue: 74, worktree: f.repo })),
        write(path.join(target, inner, "plan.json"), "{}"),
      ];
      const old = new Date(Date.now() - 72 * 3_600_000);
      files.push(write(path.join(f.repo, ".git", "orchestrate-issues", "acme_tickets-74.json"), JSON.stringify({ record, coordinator: "local_74", host: "OTHERHOST", since: old.toISOString() })));
      fs.utimesSync(files.at(-1), old, old);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.symlinkSync(target, at, LINK);
      const pointerRow = (r) => r.lines.find((l) => /^\w+\s+acme\/tickets#74\s/.test(l)) ?? r.out;
      const scanned = [], seen = (name) => (p, ...rest) => { if (p.startsWith(f.jobs)) scanned.push(`${name} ${p}`); return liveDeps[name](p, ...rest); };
      f.closed.delete(74);
      const open = await f.apply({ scan: seen("scan"), readFile: seen("readFile") });
      f.closed.add(74);
      const r = await f.apply({ scan: seen("scan"), readFile: seen("readFile") });
      assert.deepEqual(scanned, [], "a run record behind a link is opened");
      assert.match(pointerRow(open), /^kept .* is there; \S*(-jobs|issue-74) is a link, so what is in it lies somewhere else/);
      assert.match(pointerRow(r), /^kept .* is a link, so what is in it lies somewhere else/);
      assert.deepEqual(files.filter((p) => !fs.existsSync(p)), [], r.out);
      fs.renameSync(target, `${target}-unmounted`);
      const away = await f.apply();
      assert.match(pointerRow(away), /^kept .*its record could not be found, and .* is a link/);
      fs.unlinkSync(at);
      fs.rmSync(f.jobs, { recursive: true, force: true });
    }
  });

  await check("a removal by name reads no session scratch but what the ticket's folder records", async (f) => {
    const mine = f.session("000000000043"), other = f.session("000000000044");
    for (const [dir, issue] of [[mine, 43], [other, 44]]) {
      write(path.join(dir, "brief.md"));
      write(path.join(dir, `writer-${issue}-old`, "owner.json"), JSON.stringify({ issue, worktree: f.repo }));
      f.closed.add(issue);
    }
    fs.rmSync(path.join(mine, "writer-43-old"), { recursive: true });
    f.records(43, mine);
    const read = new Set(), seen = (name) => (p, ...rest) => { if (p.startsWith(f.temp)) read.add(p); return liveDeps[name](p, ...rest); };
    const over = Object.fromEntries(["listDirs", "listFiles", "readEntries"].map((name) => [name, seen(name)]));
    const named = await f.run(["--apply", "--root", f.repo, "--remove", f.tree("feat/43-named")], over);
    assert.deepEqual([[...read].filter((p) => !p.startsWith(mine)), fs.readdirSync(mine), fs.existsSync(f.folder(43))], [[], [], false], named.out);
    assert.deepEqual(fs.readdirSync(other).sort(), ["brief.md", "writer-44-old"]);
  });

  await check("a job folder that becomes a link during the run loses nothing the link leads to", async (f) => {
    const elsewhere = path.join(f.at, "elsewhere"), moved = path.join(f.at, "moved");
    const swap = (at) => {
      fs.renameSync(at, moved);
      fs.symlinkSync(elsewhere, at, LINK);
    };
    const back = (at) => {
      fs.unlinkSync(at);
      for (const dir of [moved, elsewhere]) fs.rmSync(dir, { recursive: true, force: true });
    };
    f.closed.add(45);
    for (const [what, fill] of [
      ["a folder", (at) => write(path.join(at, "notes", "plan.md"))],
      ["a loose file", (at) => write(path.join(at, "filer-45-body.md"))],
      ["a scratch record", (at) => write(path.join(at, "scratch-a.json"), JSON.stringify({ issue: 45, scratch: path.join(f.at, "absent") }))],
      ["the ticket folder", (at) => { fs.mkdirSync(at, { recursive: true }); return at; }],
    ]) {
      fill(f.folder(45));
      const behind = fill(path.join(elsewhere, "issue-45"));
      const r = await f.sweep(true, { record: ({ decision }) => { if (decision === "removing" && !fs.existsSync(moved)) swap(f.jobs); } });
      assert.deepEqual([fs.existsSync(moved), fs.existsSync(behind), r.failed], [true, true, 0], `${what}:\n${r.out}`);
      assert.ok(r.rows.every((x) => x.decision === "kept") && r.rows[0].why.includes(`${f.jobs} is a link`), `${what}:\n${r.out}`);
      back(f.jobs);
    }
    const once = (at) => (p, ...rest) => { liveDeps.removeFile(p, ...rest); if (path.dirname(p).startsWith(at) && !fs.existsSync(moved)) swap(at); };
    const both = (dir) => ["a.md", "b.md"].map((name) => write(path.join(dir, name)));
    const scratch = f.session("000000000046");
    f.closed.add(46);
    f.records(46, scratch);
    for (const [at, inner] of [[f.jobs, "issue-45"], [scratch, "."]]) {
      both(path.join(at, inner));
      const behind = both(path.join(elsewhere, inner)), r = await f.sweep(true, { removeFile: once(at) });
      assert.deepEqual([behind.filter((p) => !fs.existsSync(p)), fs.readdirSync(path.join(moved, inner))], [[], ["b.md"]], r.out);
      assert.match(r.rows.find((x) => x.files?.length === 2 && x.decision === "failed")?.why ?? r.out, /is a link, so what is in it lies somewhere else.*; what was removed before the link was there is gone/);
      back(at);
      if (at === f.jobs) f.records(46, scratch);
    }
    const nested = path.join(f.session("000000000047"), "w"), launches = (dir) => ["launch-46-a", "launch-46-b"].map((name) => write(path.join(dir, name, "out.jsonl")));
    launches(nested);
    write(path.join(nested, "writer-46-c", "owner.json"), JSON.stringify({ issue: 46, worktree: f.repo }));
    const streams = launches(elsewhere), swept = await f.sweep(true, { record: ({ decision, path: p }) => { if (decision === "removing" && p.startsWith(nested) && !fs.existsSync(moved)) swap(nested); } });
    assert.deepEqual([fs.existsSync(moved), streams.filter((p) => !fs.existsSync(p))], [true, []], swept.out);
    back(nested);
    const desktop = f.session("000000000049"), late = [];
    write(path.join(desktop, "writer-46-d", "owner.json"), JSON.stringify({ issue: 46, worktree: f.repo }));
    write(path.join(elsewhere, "writer-46-d", "owner.json"), JSON.stringify({ issue: 46, worktree: path.join(f.at, "another") }));
    const swapped = await f.sweep(true, { readFile: (p, ...rest) => { if (p.startsWith(desktop) && fs.existsSync(moved)) late.push(p); return liveDeps.readFile(p, ...rest); }, record: ({ decision, path: p }) => { if (decision === "removing" && p.startsWith(desktop) && !fs.existsSync(moved)) swap(desktop); } });
    assert.deepEqual([fs.existsSync(moved), late], [true, []], "an owner.json behind a link is read before the link is looked for");
    assert.match(swapped.rows.find((x) => x.path.startsWith(desktop))?.why ?? swapped.out, /is a link, so what is in it lies somewhere else/);
    back(desktop);
    const run = path.join("issue-48", "writer-48-a"), fillRun = (at) => [
      write(path.join(at, run, "run.json"), JSON.stringify({ version: 2, revision: 1, runId: "run-48", repository: "acme/code", ticketsRepository: "acme/tickets", issue: 48, checkout: f.repo, coordinator: { session: "local_48", host: "OTHERHOST" }, operations: [], log: [], tickets: {} })),
      write(path.join(at, run, "owner.json"), JSON.stringify({ issue: 48, worktree: f.repo })), write(path.join(at, run, "dir-a", "x.txt")), write(path.join(at, run, "dir-b", "x.txt")),
    ];
    f.closed.add(48);
    const [record] = fillRun(f.jobs), kept = fillRun(elsewhere);
    kept.push(write(path.join(f.repo, ".git", "orchestrate-issues", "acme_tickets-48.json"), JSON.stringify({ record, coordinator: "local_48", host: "OTHERHOST", since: new Date(Date.now() - 72 * 3_600_000).toISOString() })));
    const early = await f.apply({ removeScratch: (p, guard) => { if (p.startsWith(f.jobs) && !fs.existsSync(moved)) swap(f.jobs); liveDeps.removeScratch(p, guard); } });
    const pointed = (r) => r.lines.find((l) => /^\w+\s+acme\/tickets#48\s/.test(l)) ?? r.out;
    assert.deepEqual([fs.existsSync(path.join(moved, run, "dir-a", "x.txt")), kept.filter((p) => !fs.existsSync(p))], [true, []], early.out);
    assert.match(pointed(early), /^kept .* is a link, so what is in it lies somewhere else; left for a person; the pointer is still there/, "a run that lost nothing is reported as cut short");
    fs.unlinkSync(f.jobs);
    fs.renameSync(moved, f.jobs);
    fs.rmSync(`${record}.lock`, { force: true });
    const ran = await f.apply({ removeScratch: (p, guard) => { liveDeps.removeScratch(p, guard); if (p.startsWith(f.jobs) && !fs.existsSync(moved)) swap(f.jobs); } });
    assert.deepEqual([fs.existsSync(moved), kept.filter((p) => !fs.existsSync(p))], [true, []], ran.out);
    assert.match(pointed(ran), /^failed .* is a link, so what is in it lies somewhere else/);
    fs.rmSync(kept.at(-1));
    back(f.jobs);
    const filers = `${f.repo}.filer-jobs`, linkedNow = (root) => ({ decision }) => { if (decision === "removing" && !fs.existsSync(moved)) swap(root); };
    for (const [root, dir, owner, clean] of [
      [f.jobs, path.join("issue-45", "writer-45-a"), { issue: 45, worktree: f.repo }, (hook) => f.sweep(true, { record: hook })],
      [filers, "filer-45-a", { state: "removed" }, (hook) => cleanFilerJobs({ mainRoot: f.repo, processes: { ok: true, list: [] } }, f.deps([]), true, hook)],
    ]) {
      write(path.join(root, dir, "owner.json"), JSON.stringify(owner));
      const behind = write(path.join(elsewhere, dir, "notes.md")), { rows } = await clean(linkedNow(root));
      assert.ok(fs.existsSync(behind) && fs.existsSync(path.join(moved, dir, "owner.json")));
      assert.ok(rows[0].decision === "kept" && rows[0].why.startsWith(`${root} is a link`), `the row gives the state of what lies behind the link: ${rows[0].why}`);
      back(root);
    }
    const old = new Date(Date.now() - 48 * 3_600_000);
    for (const kind of ["review", "filer", "writer"]) {
      const root = `${f.repo}.${kind}-jobs`;
      for (const dir of [root, elsewhere]) for (const name of ["a.txt", "b.txt"]) fs.utimesSync(write(path.join(dir, name)), old, old);
      const r = await f.apply({ removeFile: (p) => { liveDeps.removeFile(p); if (path.dirname(p) === root && !fs.existsSync(moved)) swap(root); } });
      assert.deepEqual([fs.readdirSync(moved), fs.readdirSync(elsewhere)], [["b.txt"], ["a.txt", "b.txt"]], r.out);
      assert.match(r.lines.find((l) => /^kept\s+b\.txt\s/.test(l)) ?? r.out, new RegExp(`${kind}-jobs is a link, so what is in it lies somewhere else`));
      back(root);
    }
  });

  await check("a ticket folder that is a link is listed and never opened", async (f) => {
    const target = path.join(f.at, "elsewhere"), tree = f.tree("feat/42-linked");
    const kept = [write(path.join(target, "keep-me.txt")), write(path.join(target, "writer-42-a", "owner.json"), JSON.stringify({ issue: 42, worktree: f.repo }))];
    fs.mkdirSync(f.jobs);
    for (const name of ["issue-42", "other"]) fs.symlinkSync(target, path.join(f.jobs, name), LINK);
    f.closed.add(42);
    const listed = (r, name) => r.lines.filter((l) => l.startsWith("kept") && l.split(/\s+/)[1] === name);
    const all = await f.apply();
    assert.match(listed(all, "issue-42").join(), /^kept\s+issue-42\s+\S*issue-42 could not be read \(it is a link\)$/, all.out);
    f.asked.length = 0;
    await f.sweep(true);
    assert.deepEqual(f.asked, [], "the issue of a linked ticket folder is looked up");
    assert.match(listed(all, "other").join(), /not a ticket folder/);
    const named = await f.run(["--apply", "--root", f.repo, "--remove", tree]);
    assert.match(named.lines.at(-1), /still there, for the reasons above: its ticket folder issue-42\.$/);
    assert.ok(kept.every((p) => fs.existsSync(p)));
    assert.deepEqual(fs.readdirSync(f.jobs).sort(), ["issue-42", "other"]);
  });

  await check("a removal by name reports ticket folders it could not read as something that stays", async (f) => {
    const tree = f.tree("team/feat/37-unread");
    f.dir(37, "writer-37-a", f.repo);
    f.closed.add(37);
    fs.rmSync(tree, { recursive: true });
    git(f.repo, "worktree", "prune");
    const gives = (over) => {
      const lines = [];
      return cleanTicketLeftovers({ mainRoot: f.repo, worktree: tree, branch: "team/feat/37-unread" }, f.deps(lines, over)).then((left) => ({ left, stays: lines.filter((l) => /^(kept|failed)\s/.test(l)), last: lines.at(-1) }));
    };
    const denied = await gives({ readEntries: (p) => { if (p === f.jobs) throw Object.assign(new Error("denied"), { code: "EACCES" }); return liveDeps.readEntries(p); } });
    assert.match(denied.last, /its ticket folder, if it has one\.$/);
    assert.deepEqual([denied.stays.length, denied.left.lasting], [1, []]);
    assert.match(denied.stays[0], /could not be read \(EACCES\)/);
    const read = await gives({});
    assert.deepEqual([read.stays, fs.readdirSync(f.jobs)], [[], []], read.last);
  });

  await check("a dry run says what an apply does when the temp directory is named by another path", async (f) => {
    const alias = path.join(f.at, "alias");
    fs.symlinkSync(f.temp, alias, LINK);
    const scratch = f.session("000000000038");
    write(path.join(scratch, "brief.md"));
    write(path.join(scratch, "writer-38-old", "owner.json"), JSON.stringify({ issue: 38, worktree: f.repo }));
    f.records(38, scratch);
    f.closed.add(38);
    const over = { tmpdir: () => alias };
    const dry = await f.sweep(false, over);
    assert.ok(dry.rows.length === 4 && dry.rows.every((x) => x.decision === "remove"), dry.out);
    const done = await f.sweep(true, over);
    assert.deepEqual(done.rows.map((x) => [path.basename(x.path), x.decision]), dry.rows.map((x) => [path.basename(x.path), "removed"]), done.out);
    assert.deepEqual([fs.readdirSync(scratch), fs.readdirSync(f.jobs)], [[], []]);
  });

  await check("loose files that only another ticket or checkout keeps are not work left of the merged ticket", async (f) => {
    const theirs = f.session("000000000039"), foreign = f.session("000000000040"), mine = f.session("000000000041");
    write(path.join(theirs, "writer-99-old", "owner.json"), JSON.stringify({ issue: 99, worktree: f.repo }));
    write(path.join(foreign, "writer-98-old", "owner.json"), JSON.stringify({ issue: 98, worktree: path.join(f.at, "another-project") }));
    write(path.join(mine, "writer-39-old", "owner.json"), JSON.stringify({ issue: 39, worktree: f.repo }));
    for (const [i, dir] of [theirs, foreign, mine].entries()) {
      write(path.join(dir, "brief.md"));
      f.records(39, dir, `s${i}`);
    }
    f.dir(39, "writer-39-a", f.repo);
    f.closed.add(39);
    f.processes = [{ pid: 4139, ppid: 1, name: "node.exe", cmd: `node "${path.join(mine, "writer-39-old")}"` }];
    const lines = [];
    const left = await cleanTicketLeftovers({ mainRoot: f.repo, worktree: path.join(`${f.repo}.worktrees`, "feat", "39-gone"), branch: "feat/39-gone", ticket: 39, writer: (dir, owner) => owner?.issue === 39 }, f.deps(lines));
    const files = (dir) => lines.find((l) => l.startsWith("kept") && l.includes(path.join(path.basename(path.dirname(dir)), "scratchpad", "(1 file)")));
    assert.deepEqual([theirs, foreign, mine].map((dir) => left.lasting.includes(files(dir))), [true, true, false], lines.join("\n"));
    assert.ok([theirs, foreign, mine].every((dir) => fs.existsSync(path.join(dir, "brief.md"))));
    assert.ok(!fs.existsSync(path.join(f.folder(39), "writer-39-a")));
  });

  await check("a finished run whose record and launch directories lie in ticket folders goes with its pointer, and stays whole while a writer it lists may run", async (f) => {
    const own = f.dir(70, "writer-70-a", f.repo);
    const launched = f.dir(71, "launch-71-one"), started = f.dir(72, "launch-72-two"), resumed = f.dir(73, "resume-73-three");
    const record = write(path.join(own, "run.json"), JSON.stringify({
      version: 2, revision: 1, runId: "run-70", repository: "acme/code", ticketsRepository: "acme/tickets", issue: 70, checkout: f.repo, coordinator: { session: "local_70", host: "OTHERHOST" }, operations: [], log: [],
      tickets: {
        71: { owner: { handle: { kind: "session", host: os.hostname(), id: "x", launchDir: launched } }, pending: null },
        72: { owner: null, pending: { host: os.hostname(), launchId: "two", artifactParent: f.folder(72) } },
        73: { owner: { handle: { kind: "session", host: "OTHERHOST", id: "y" }, resuming: { launchDir: resumed } }, pending: null },
      },
    }));
    const pointer = write(path.join(f.repo, ".git", "orchestrate-issues", "acme_tickets-70.json"), JSON.stringify({ record, coordinator: "local_70", host: "OTHERHOST", since: new Date(Date.now() - 72 * 3_600_000).toISOString() }));
    for (const issue of [70, 71, 72, 73]) f.closed.add(issue);
    const pointerRow = (r) => r.lines.find((l) => /^\w+\s+acme\/tickets#70\s/.test(l)) ?? r.out;
    for (const [issue, dir] of [[71, launched], [72, started], [73, resumed]]) {
      f.processes = [{ pid: 4171, ppid: 1, name: "node.exe", cmd: `node "${dir}"` }];
      const r = await f.apply();
      assert.match(pointerRow(r), new RegExp(`^kept .*its writer of #${issue} may still run: .*pid 4171`));
      row(r, path.join("issue-70", "writer-70-a"), "kept", /acme_tickets-70\.json names its run record/);
      row(r, "issue-70", "kept");
      row(r, path.join(`issue-${issue}`, path.basename(dir)), "kept", /pid 4171/);
      assert.deepEqual([pointer, record, dir].map((p) => fs.existsSync(p)), [true, true, true], r.out);
      f.dir(71, "launch-71-one");
      f.dir(72, "launch-72-two");
      f.dir(73, "resume-73-three");
    }
    f.processes = [];
    const dry = await f.dry();
    assert.match(pointerRow(dry), /^remove .*its run is over/);
    row(dry, path.join("issue-70", "writer-70-a"), "remove");
    row(dry, "issue-70", "remove");
    assert.ok(fs.existsSync(record));
    const gone = await f.apply();
    assert.match(pointerRow(gone), /^removed /);
    assert.deepEqual([fs.existsSync(pointer), fs.readdirSync(f.jobs)], [false, []], gone.out);
  });

  await check("the end of a run names what is left in each scratch directory its ticket folders record", async (f) => {
    const mine = f.session("000000000040"), writers = f.session("000000000041");
    const own = f.dir(40, "writer-40-a", f.repo), run = write(path.join(own, "run.json"), JSON.stringify({ tickets: { 41: {}, 42: {} } }));
    f.records(40, mine);
    f.records(41, writers);
    f.records(42, path.join(f.at, "absent"));
    for (const dir of [mine, writers]) write(path.join(dir, "compare", "note.txt"));
    const left = leftInScratch(run);
    assert.deepEqual([left.scratch, left.folders], [[mine, writers], [path.join(mine, "compare"), path.join(writers, "compare")]], JSON.stringify(left));
    assert.match(left.next, /--remove.*final report/);
    for (const dir of [mine, writers]) fs.rmSync(path.join(dir, "compare"), { recursive: true });
    assert.deepEqual(leftInScratch(run), { scratch: [mine, writers], folders: [] });
    const theirs = path.join(f.at, "theirs");
    write(path.join(theirs, "secret", "plan.md"));
    fs.rmdirSync(writers);
    fs.symlinkSync(theirs, writers, LINK);
    const linked = leftInScratch(run);
    assert.deepEqual([linked.scratch, linked.folders, linked.next], [[mine, writers], null, undefined], "what lies behind a linked scratch directory is named as left by the run");
    assert.ok(linked.reason.includes(`${writers} is a link`), linked.reason);
    fs.unlinkSync(writers);
    write(path.join(writers, "compare", "note.txt"));
    for (const at of [f.folder(41), f.jobs]) {
      fs.renameSync(at, `${at}-moved`);
      fs.symlinkSync(`${at}-moved`, at, LINK);
      const behind = leftInScratch(run);
      assert.deepEqual([behind.folders, behind.next], [null, undefined], "what a linked ticket folder records is named as left by the run");
      assert.ok(behind.reason.includes(`${at} is a link`), behind.reason);
      fs.unlinkSync(at);
      fs.renameSync(`${at}-moved`, at);
    }
    fs.rmSync(path.join(writers, "compare"), { recursive: true });
    write(path.join(f.folder(41), "scratch-b.json"), "{");
    assert.match(leftInScratch(run).reason, /scratch-b\.json could not be read/);
  });
  assert.deepEqual(failures, []);
  console.log("all passed");
} finally {
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
