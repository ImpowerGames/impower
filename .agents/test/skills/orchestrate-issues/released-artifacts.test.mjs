import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as run from "../../../skills/orchestrate-issues/issue-run.mjs";
import { observedFrom } from "../../../skills/orchestrate-issues/checkpoint.mjs";
import { watchFingerprint } from "../../../skills/orchestrate-issues/watch.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "released-artifacts-")));
console.log(`scratch: ${tmp}`);
const GB = 2 ** 30;
const defaults = run.readWriterDefaults();
const parent = path.join(tmp, "artifacts");
const checkout = path.join(tmp, "impower"), folder = path.join(tmp, "impower.writer-jobs", "issue-101");
const outside = path.join(tmp, "outside");
const early = "2026-01-01T00:00:00.000Z", later = "2026-01-02T00:00:00.000Z", last = "2026-01-03T00:00:00.000Z";
const quiet = () => ({ ok: true, list: [] });

function artifactDir(name, bytes, issue) {
  const dir = path.join(parent, name);
  fs.mkdirSync(path.join(dir, "nested"), { recursive: true });
  const owner = issue === undefined ? "" : JSON.stringify({ issue });
  if (owner) fs.writeFileSync(path.join(dir, "owner.json"), owner);
  fs.writeFileSync(path.join(dir, "nested", "evidence.bin"), Buffer.alloc(bytes - owner.length));
  return dir;
}
const owner = (over = {}) => ({ launchId: "L1", artifactParent: parent, since: early, handle: { kind: "process", pid: 999999, start: "1", host: os.hostname() }, route: "claude-cli", ...over });
const slot = (over = {}) => ({ owner: null, pending: null, history: [], results: [], ...over });
const released = (over) => ({ owner: owner(over), released: "exited", time: later });
const recordOf = (tickets) => ({
  runId: "run", repository: "acme/widgets", issue: 100, revision: 1, checkout,
  coordinator: { session: "local_a", host: os.hostname(), permissionMode: "bypassPermissions", harness: "claude" },
  writer: { model: "claude-opus-5-6" }, concurrency: { limit: 4, basis: "test" }, log: [], diskRecoveries: [], tickets,
});
const clean = (record, options = {}) => run.cleanArtifacts(record, { ticket: 101, processes: quiet, ...options });

try {
  execFileSync("git", ["init", "-q", checkout], { windowsHide: true });
  fs.mkdirSync(parent);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep.bin"), Buffer.alloc(5000));

  {
    const dir = artifactDir("writer-101-a", 300, 101);
    const ran = artifactDir("launch-101-ran", 40);
    fs.writeFileSync(path.join(ran, "out.jsonl"), "{}");
    for (const [what, own] of [
      ["no report at all", slot({ history: [released()] })],
      ["a report older than the last resume", slot({ history: [released({ resumes: [{ id: "r", time: later }] })], results: [{ time: early, report: {} }] })],
      ["a report older than an unconfirmed resume", slot({ history: [released({ unconfirmedResume: { id: "r", time: last } })], results: [{ time: later, report: {} }] })],
      ["a later start that wrote a stream and never became an owner", slot({ history: [released(), { pending: { launchId: "ran", artifactParent: parent, time: last }, ended: "the process census found none" }], results: [{ time: later, report: {} }] })],
    ]) {
      const record = recordOf({ 101: own });
      assert.throws(() => clean(record), /has no report recorded since it started/, `${what} keeps the artifacts`);
      assert.throws(() => clean(record, { evidence: " " }), /has no report recorded/, "blank evidence is none");
      assert.ok(fs.existsSync(dir), `${what}: the directory was removed`);
    }
    const reported = recordOf({ 101: slot({ history: [released({ resumes: [{ id: "r", time: later }] })], results: [{ time: last, report: {} }] }) });
    const cleaned = clean(reported);
    assert.deepEqual([cleaned.removed.sort(), cleaned.kept], [[ran, dir].sort(), []]);
    assert.equal(reported.log.at(-1).unreported, undefined);
  }

  {
    const dir = artifactDir("writer-101-b", 300, 101);
    fs.symlinkSync(outside, path.join(dir, "link"), "junction");
    const record = recordOf({ 101: slot({ history: [released()] }) });
    assert.deepEqual(clean(record, { evidence: "the outcome is on PR 7" }).removed, [dir]);
    assert.ok(fs.existsSync(path.join(outside, "keep.bin")), "the link's target was deleted");
    assert.deepEqual([record.log.at(-1).unreported, record.log.at(-1).evidence], ["L1", "the outcome is on PR 7"]);
  }

  {
    const dir = artifactDir("launch-101-L3", 40);
    const record = recordOf({ 101: slot({ history: [{ pending: { launchId: "L3", artifactParent: parent, time: early }, withdrawn: "no process names it" }] }) });
    assert.deepEqual(clean(record).removed, [dir], "a withdrawn start's launch directory goes, though no writer was ever owned");
  }

  {
    const launchId = "00000000-0000-4000-8000-000000000009";
    const record = recordOf({ 101: slot({ history: [released()], results: [{ time: later, report: {} }], pending: { operation: "dispatch", route: "claude-cli", launchId, artifactParent: parent, time: last, host: os.hostname() } }) });
    assert.equal(run.reconcile(record, { ticket: 101 }).outcome, "not started");
    assert.deepEqual(clean(record), { removed: [], kept: [] }, "a start that never ran leaves the earlier report standing");
  }

  {
    const id = "00000000-0000-4000-8000-000000000010";
    const launchDir = artifactDir(`resume-101-${id}`, 40);
    fs.writeFileSync(path.join(launchDir, "out.jsonl"), `${JSON.stringify({ type: "init", conversation_id: "11111111-1111-4111-8111-111111111111" })}\n`);
    const record = recordOf({ 101: slot({ results: [{ time: later, report: {} }], owner: owner({ route: "agy-cli", sessionId: "s", handle: { kind: "process", pid: null, start: null, host: os.hostname(), launchDir }, resuming: { id, launchDir, route: "agy-cli", time: last } }) }) });
    assert.equal(run.reconcile(record, { ticket: 101, census: () => [] }).outcome, "unconfirmed");
    record.tickets[101].history.push({ owner: record.tickets[101].owner, released: "exited", time: last });
    record.tickets[101].owner = null;
    assert.throws(() => clean(record), /has no report recorded/, "a resume whose outcome is unconfirmed keeps its stream");
    assert.deepEqual(clean(record, { evidence: "read: it did nothing" }).removed, [launchDir]);
  }

  {
    const old = artifactDir("writer-101-old", 300, 101);
    const launch = path.join(folder, "launch-101-L2"), record = path.join(folder, "scratch-x.json"), another = path.join(folder, "notes");
    for (const dir of [launch, another]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(record, "{}");
    const { removed, kept } = clean(recordOf({ 101: slot({ history: [released()], results: [{ time: later, report: {} }] }) }));
    assert.deepEqual([removed.sort(), kept], [[old, launch].sort(), []], "a run under way loses the directories under its recorded parent and in the ticket's folder");
    assert.deepEqual(fs.readdirSync(folder).sort(), ["notes", "scratch-x.json"], "only writer, launch and resume directories go");
    fs.rmSync(folder, { recursive: true });
  }

  {
    const above = path.join(tmp, "linked-session"), target = path.join(outside, "session"), behind = path.join(target, "scratchpad", "launch-101-L6");
    fs.mkdirSync(behind, { recursive: true });
    fs.symlinkSync(target, above, "junction");
    const recorded = path.join(above, "scratchpad");
    const { removed, kept } = clean(recordOf({ 101: slot({ history: [released({ artifactParent: recorded })], results: [{ time: later, report: {} }] }) }));
    assert.deepEqual([removed, kept.map((k) => k.dir), fs.existsSync(behind)], [[], [recorded], true], "a link above a recorded parent loses what lies behind it");
    fs.unlinkSync(above);
  }

  {
    const target = path.join(outside, "swapped"), moved = `${folder}-moved`, names = ["launch-101-a", "launch-101-b"];
    for (const at of [folder, target]) for (const name of names) fs.mkdirSync(path.join(at, name), { recursive: true });
    const { removed, kept } = clean(recordOf({ 101: slot({ history: [released()], results: [{ time: later, report: {} }] }) }), { remove: (dir) => {
      fs.rmSync(dir, { recursive: true });
      if (fs.existsSync(moved)) return;
      fs.renameSync(folder, moved);
      fs.symlinkSync(target, folder, "junction");
    } });
    assert.deepEqual([removed.length, kept.map((k) => k.dir), fs.readdirSync(target)], [1, [path.join(folder, names[1])], names], "a folder that becomes a link between two removals loses what the link leads to");
    fs.unlinkSync(folder);
    fs.rmSync(moved, { recursive: true });
  }

  {
    const target = path.join(outside, "late"), moved = `${folder}-moved`, name = "launch-101-late";
    for (const at of [folder, target]) fs.mkdirSync(path.join(at, name), { recursive: true });
    const { removed, kept } = clean(recordOf({ 101: slot({ history: [released()], results: [{ time: later, report: {} }] }) }), { remove: (dir, guard) => {
      fs.renameSync(folder, moved);
      fs.symlinkSync(target, folder, "junction");
      guard?.();
      fs.rmSync(dir, { recursive: true });
    } });
    assert.deepEqual([removed, kept.map((k) => [k.dir, "bytes" in k]), fs.readdirSync(target)], [[], [[path.join(folder, name), false]], [name]], "a folder that becomes a link as a removal starts loses what the link leads to");
    fs.unlinkSync(folder);
    fs.rmSync(moved, { recursive: true });
  }

  for (const at of [folder, path.dirname(folder)]) {
    const target = path.join(outside, `behind-${path.basename(at)}`), behind = path.join(target, path.relative(at, folder), "launch-101-L4");
    fs.mkdirSync(behind, { recursive: true });
    if (at === folder) fs.mkdirSync(path.dirname(folder), { recursive: true });
    else fs.rmdirSync(at);
    fs.symlinkSync(target, at, "junction");
    const { removed, kept } = clean(recordOf({ 101: slot({ history: [released()], results: [{ time: later, report: {} }] }) }));
    assert.deepEqual([removed, kept.map((k) => [k.dir, k.reason.startsWith(`${at} is a link`), "bytes" in k]), fs.existsSync(behind)], [[], [[folder, true, false]], true], `a linked ${path.basename(at)} loses what lies behind it, or it is sized`);
    fs.unlinkSync(at);
  }

  {
    const stuck = artifactDir("writer-101-c", 300, 101);
    const record = recordOf({ 101: slot({ history: [released(), released({ artifactParent: parent + path.sep })], results: [{ time: later, report: {} }] }) });
    const { kept } = clean(record, { remove: () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); } });
    assert.deepEqual(kept.map((k) => [k.dir, k.bytes]), [[stuck, 300]], "a remnant is named with its size");
    assert.match(kept[0].reason, /EBUSY/);
    fs.rmSync(stuck, { recursive: true });
  }

  {
    const finished = artifactDir("writer-101-d", 3000, 101);
    fs.symlinkSync(outside, path.join(finished, "link"), "junction");
    artifactDir("launch-101-L1", 500);
    artifactDir("writer-102-a", 700, 102);
    artifactDir("loose", 30);
    fs.writeFileSync(path.join(parent, "launch-102-note"), Buffer.alloc(20));
    const file = path.join(tmp, "a-file");
    fs.writeFileSync(file, "");
    const record = recordOf({
      101: slot({ history: [released()], results: [{ time: later, report: {} }] }),
      102: slot({ owner: owner({ launchId: "L9", handle: { kind: "session", id: "local_w" } }) }),
      103: slot({ history: [released({ artifactParent: path.join(tmp, "gone") }), released({ artifactParent: file })] }),
    });
    const ticket = (number) => ({ number, title: `T${number}`, state: "open", effort: "Medium", blockers: [], prs: [], worktrees: [], children: [], labels: [] });
    const plan = (freeBytes, options = {}) => run.planDispatch({
      record, snapshot: { repository: record.repository, issue: { number: 100, state: "open" }, tickets: [ticket(102), ticket(104)] },
      preflights: [{ route: "claude-cli", model: "claude-opus-5-6", verdicts: [{ ticket: 104, effort: "medium", verdict: "available" }] }],
      observations: { sessions: { local_w: { state: "running" } } }, freeBytes, defaults, ...options,
    });
    const full = plan(7 * GB);
    const waiting = full.tickets.find((t) => t.number === 104);
    assert.equal(waiting.action, "wait-capacity", JSON.stringify(waiting));
    assert.deepEqual(full.disk, { free: 7 * GB, artifacts: [{ parent, bytes: 4250, tickets: [{ ticket: 101, bytes: 3500, held: false }, { ticket: 102, bytes: 700, held: true }] }, { parent: file, unlisted: "ENOTDIR" }] });
    artifactDir("writer-101-e", 900, 101);
    const grown = plan(7 * GB);
    assert.equal(grown.disk.artifacts[0].bytes, 5150);
    assert.equal(watchFingerprint(grown), watchFingerprint(full), "a size change alone wakes no watch");
    assert.deepEqual({ ...observedFrom(grown), at: null }, { ...observedFrom(full), at: null }, "a size change alone saves no checkpoint");
    const cut = plan(7 * GB, { artifactScanMs: 0 });
    assert.deepEqual([cut.disk.artifacts[0].bytes, cut.disk.artifacts[0].partial], [0, true], "a measuring cut short says so");
    assert.equal(watchFingerprint(cut), watchFingerprint(full));
    const linkedParent = path.join(tmp, "linked-parent");
    fs.symlinkSync(outside, linkedParent, "junction");
    record.tickets[103].history = [released({ artifactParent: linkedParent })];
    const { unlisted, bytes } = plan(7 * GB).disk.artifacts.find((a) => a.parent === linkedParent);
    assert.deepEqual([unlisted?.startsWith(`${linkedParent} is a link`), bytes], [true, undefined], "what lies behind a linked parent is not measured");
    const roomy = plan(100 * GB);
    assert.equal(roomy.tickets.find((t) => t.number === 104).action, "dispatch");
    assert.equal(roomy.disk, undefined, "nothing is measured while disk admits a writer");
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log("PASS: a released writer's artifacts go only once its outcome is kept, and a disk-blocked plan sizes them");
