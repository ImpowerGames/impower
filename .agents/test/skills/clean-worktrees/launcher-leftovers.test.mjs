import "../../scripts/fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { liveDeps, main } from '../../../skills/clean-worktrees/clean-worktrees.mjs';
import { scratchSlots } from './fixtures/scratch-slots.mjs';
import { discardReviewerState, nativeReviewerEnvironment } from '../../../scripts/reviewer-security.mjs';
import { processIdentity } from '../../../../scripts/reviewer-slots.mjs';

const supported = { skip: !['win32', 'linux'].includes(process.platform) && 'reviewer launchers support Windows and Linux' };
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-leftovers-')));
console.log(`Scratch repository, slot and temp roots: ${scratch}`);
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const own = supported.skip ? null : processIdentity(process.pid);
const missing = { pid: 2147483644, start: '1' };
const credential = `fixture-credential-${randomUUID()}`;
const mainRoot = path.join(scratch, 'repo');
fs.mkdirSync(mainRoot);
const git = (...args) => {
  const r = spawnSync('git', args, { cwd: mainRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
};
git('init', '-q', '-b', 'main');
git('-c', 'user.name=check', '-c', 'user.email=check@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'fixture');
git('remote', 'add', 'origin', mainRoot);
git('fetch', '-q', 'origin');
git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

let worlds = 0;
function world() {
  const base = path.join(scratch, `world-${++worlds}`);
  const temp = path.join(base, 'temp'), slotRoot = path.join(base, 'slots');
  for (const dir of [temp, slotRoot]) fs.mkdirSync(dir, { recursive: true });
  const slot = (index, owner, ...rows) => {
    const file = path.join(slotRoot, `slot-${index}.jsonl`);
    fs.writeFileSync(file, [{ phase: 'reserved', owner }, ...rows].map((row) => `${JSON.stringify({ token: `token-${index}`, ...row })}\n`).join(''));
    return file;
  };
  const folder = (name) => {
    const dir = path.join(temp, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'auth.json'), credential);
    return dir;
  };
  const home = ({ pid, start }, suffix) => folder(`impower-codex-home-${pid}-${createHash('sha256').update(start).digest('hex').slice(0, 16)}-${suffix}`);
  const clean = async (apply, over = {}) => {
    const lines = [], logged = [];
    const deps = {
      ...liveDeps, cwd: () => mainRoot, tmpdir: () => temp, reviewerSlotRoot: () => slotRoot, driverHome: () => path.join(base, 'driver'),
      processes: () => ({ ok: true, list: [] }), log: (...a) => lines.push(a.join(' ')), appendLog: (_, line) => logged.push(line), ...over,
    };
    const status = await main(apply ? ['--apply', '--root', mainRoot] : [], deps);
    const out = lines.join('\n');
    assert.ok(!`${out}\n${logged.join('\n')}`.includes(credential), 'a credential reached the output or the log');
    return { status, out, row: (name) => lines.find((l) => l.includes(`  ${path.basename(name, '.jsonl')}  `)) ?? `(no row for ${name} in:\n${out})` };
  };
  return { temp, slotRoot, slot, folder, home, clean };
}

test('a cleanup run reports each slot with its reason, and only --apply reclaims a dead launcher\'s', supported, async () => {
  const w = world();
  const dead = w.slot(0, missing, { phase: 'running', child: missing });
  const live = w.slot(1, own);
  const reviewing = w.slot(2, missing, { phase: 'running', child: own });
  const marked = w.slot(3, missing, { phase: 'exited' });
  fs.writeFileSync(`${marked}.recovery`, 'fixture');
  const unreadable = path.join(w.slotRoot, 'slot-4.jsonl');
  fs.writeFileSync(unreadable, '{"partial":');
  const before = fs.readdirSync(w.slotRoot);
  for (const apply of [false, true]) {
    const r = await w.clean(apply);
    assert.equal(r.status, 0, r.out);
    assert.match(r.row(dead), apply ? /^removed .*launcher \(pid 2147483644\) and its reviewer are gone/ : /^remove .*are gone/);
    for (const [file, why] of [[live, /Coordinator still running/], [reviewing, /Reviewer still running/], [marked, /Recovery marker already exists/], [unreadable, /Uncertain slot record/]]) {
      assert.match(r.row(file), apply ? /^kept / : /^keep /);
      assert.match(r.row(file), why);
    }
    assert.deepEqual(fs.readdirSync(w.slotRoot), apply ? before.filter((name) => name !== 'slot-0.jsonl') : before);
  }
});

test('a cleanup run removes only the Codex homes whose recorded launcher is gone', supported, async () => {
  const w = world();
  const gone = w.home(missing, 'aaaaaa');
  const reused = w.home({ pid: own.pid, start: `${own.start}0` }, 'bbbbbb');
  const running = w.home(own, 'cccccc');
  const unrecorded = w.folder('impower-codex-home-dddddd');
  const unrelated = w.folder('someone-else');
  const all = fs.readdirSync(w.temp);
  const dry = await w.clean(false);
  assert.match(dry.row(gone), /^remove .*its launcher \(pid 2147483644\) is gone/);
  assert.deepEqual(fs.readdirSync(w.temp), all);
  const r = await w.clean(true);
  assert.equal(r.status, 0, r.out);
  for (const dir of [gone, reused]) {
    assert.match(r.row(dir), /^removed /);
    assert.ok(!fs.existsSync(dir));
  }
  assert.match(r.row(running), /^kept .*is still running/);
  assert.match(r.row(unrecorded), /^kept .*records no launcher/);
  assert.ok(!r.out.includes('someone-else'));
  for (const dir of [running, unrecorded, unrelated]) assert.equal(fs.readFileSync(path.join(dir, 'auth.json'), 'utf8'), credential);
});

test('a dead launcher\'s Codex home stays while the slot it reserved is kept, and goes with a slot that is reclaimed', supported, async () => {
  const w = world();
  const orphan = { pid: 2147483640, start: '1' };
  w.slot(0, orphan, { phase: 'running', child: own });
  w.slot(1, missing, { phase: 'running', child: missing });
  const used = w.home(orphan, 'aaaaaa'), unused = w.home(missing, 'bbbbbb');
  assert.match((await w.clean(false)).row(unused), /^remove /);
  const r = await w.clean(true);
  assert.match(r.row(used), /^kept .*slot-0.*Reviewer still running/);
  assert.ok(fs.existsSync(path.join(used, 'auth.json')));
  assert.ok(!fs.existsSync(unused));
  const unreadable = w.home(missing, 'cccccc');
  fs.writeFileSync(path.join(w.slotRoot, 'slot-2.jsonl'), '');
  assert.match((await w.clean(true)).row(unreadable), /^kept .*slot-2 has no readable owner/);
});

test('a Codex home stays when its launcher reserved a slot for a live reviewer and died after the slots were listed', supported, async () => {
  const w = world();
  const dir = w.home(missing, 'aaaaaa');
  let reserved = 0;
  const r = await w.clean(true, { readEntries: (p) => {
    const entries = liveDeps.readEntries(p);
    if (p === w.temp && !reserved++) w.slot(0, missing, { phase: 'running', child: own });
    return entries;
  } });
  assert.equal(reserved, 1);
  assert.ok(!r.out.includes('reviewer slots under'), r.out);
  assert.match(r.row(dir), /^kept .*slot-0.*Reviewer still running/);
  assert.ok(fs.existsSync(path.join(dir, 'auth.json')));
});

test('a cleanup command run on its own sweeps the scratch slot store and temp folder the fixture names', supported, () => {
  const w = world();
  const slot = w.slot(0, missing, { phase: 'exited' }), dir = w.home(missing, 'aaaaaa');
  const script = fileURLToPath(new URL('../../../skills/clean-worktrees/clean-worktrees.mjs', import.meta.url));
  const env = { ...process.env, TEMP: w.temp, TMP: w.temp, TMPDIR: w.temp, IMPOWER_DRIVER_HOME: path.join(scratch, 'driver'), ...scratchSlots(w.slotRoot, w.temp) };
  const r = spawnSync(process.execPath, [script, '--apply', '--root', mainRoot], { cwd: mainRoot, env, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  assert.ok(r.stdout.includes(`reviewer slots under ${w.slotRoot}:`), r.stdout + r.stderr);
  assert.ok(!r.stdout.includes(credential));
  assert.deepEqual([slot, dir].filter((p) => fs.existsSync(p)), []);
});

test('a swept Codex home has its links unlinked without following them and nothing inside it opened', supported, async () => {
  const w = world();
  const dir = w.home(missing, 'aaaaaa');
  const target = path.join(w.temp, 'target');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'keep.txt'), 'kept');
  fs.symlinkSync(target, path.join(dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const linked = path.join(w.temp, `${path.basename(dir).slice(0, -6)}bbbbbb`);
  fs.symlinkSync(target, linked, process.platform === 'win32' ? 'junction' : 'dir');
  const opened = [], original = { readFileSync: fs.readFileSync, openSync: fs.openSync, createReadStream: fs.createReadStream };
  for (const [name, call] of Object.entries(original)) fs[name] = (file, ...rest) => { opened.push(String(file)); return call(file, ...rest); };
  let r;
  try { r = await w.clean(true); }
  finally { Object.assign(fs, original); }
  assert.match(r.row(dir), /^removed /);
  assert.ok(!fs.existsSync(dir));
  assert.match(r.row(linked), /^kept .*link or a file/);
  assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'kept');
  assert.deepEqual(opened.filter((file) => path.resolve(file).startsWith(dir)), []);
});

test('a Codex home that cannot be removed is reported as failed and fails the run', supported, async () => {
  const w = world();
  const dir = w.home(missing, 'aaaaaa');
  const r = await w.clean(true, { removeCodexHome: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } });
  assert.equal(r.status, 1);
  assert.match(r.row(dir), /^failed .*EBUSY/);
});

test('the launcher names its Codex home for itself, a cleanup run keeps it, and the launcher still removes it', supported, async () => {
  const w = world();
  const cwd = path.join(scratch, 'reviewer'), codexHome = path.join(scratch, 'login');
  for (const dir of [cwd, codexHome]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(codexHome, 'auth.json'), credential);
  const previous = process.env.IMPOWER_SYSTEM_TMPDIR;
  process.env.IMPOWER_SYSTEM_TMPDIR = w.temp;
  try {
    const step = { nativeResult: 'codex-jsonl', args: ['exec', '--sandbox', 'danger-full-access'], permissions: { cwd, codexHome } };
    const env = nativeReviewerEnvironment(step, scratch, process.env, { worktree: mainRoot, reportPosting: 'coordinator' });
    const [name, ...others] = fs.readdirSync(w.temp);
    assert.deepEqual(others, []);
    assert.equal(fs.realpathSync.native(env.CODEX_HOME), path.join(w.temp, name));
    assert.ok(name.startsWith(`impower-codex-home-${process.pid}-`), name);
    assert.equal(fs.readFileSync(path.join(env.CODEX_HOME, 'auth.json'), 'utf8'), credential);
    assert.match((await w.clean(true)).row(name), /^kept .*is still running/);
    discardReviewerState(step, env);
    assert.deepEqual(fs.readdirSync(w.temp), []);
  } finally {
    if (previous === undefined) delete process.env.IMPOWER_SYSTEM_TMPDIR;
    else process.env.IMPOWER_SYSTEM_TMPDIR = previous;
  }
});
