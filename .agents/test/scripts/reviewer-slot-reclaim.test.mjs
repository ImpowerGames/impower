import "./fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import * as slots from '../../../scripts/reviewer-slots.mjs';

const {processIdentity, releaseReviewerSlot, reserveReviewerSlot, reviewerSlotCount} = slots;
const supported = {skip: !['win32', 'linux'].includes(process.platform) && 'reviewer slots support Windows and Linux'};
const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reviewer-slot-reclaim-')));
console.log(`Scratch slot roots: ${scratch}`);
after(() => fs.rmSync(scratch, {recursive: true, force: true}));

const own = supported.skip ? null : processIdentity(process.pid);
const reused = own && {pid: own.pid, start: `${own.start}0`};
const missing = {pid: 2147483644, start: '1'};
const fileOf = (root, index) => path.join(root, `slot-${index}.jsonl`);
let roots = 0;
const slotRoot = () => {
  const root = path.join(scratch, `root-${++roots}`);
  fs.mkdirSync(root);
  return root;
};
const write = (root, index, owner, ...rows) => {
  const token = `token-${index}`;
  fs.writeFileSync(fileOf(root, index), [{phase: 'reserved', owner}, ...rows].map(row => `${JSON.stringify({token, ...row})}\n`).join(''));
};
const kept = {
  'its owner still runs': [(root, i) => write(root, i, own, {phase: 'running', child: missing}), /Coordinator still running/],
  'its child still runs': [(root, i) => write(root, i, missing, {phase: 'running', child: own}), /Reviewer still running/],
  'no child was recorded': [(root, i) => write(root, i, missing, {phase: 'launching'}), /Uncertain reviewer launch/],
  'its record is unreadable': [(root, i) => fs.writeFileSync(fileOf(root, i), '{"partial":'), /Uncertain slot record/],
  'its record is empty': [(root, i) => fs.writeFileSync(fileOf(root, i), ''), /Uncertain slot record/],
  'its record has no valid owner': [(root, i) => write(root, i, {pid: missing.pid}, {phase: 'exited'}), /Uncertain slot record/],
  'a recovery marker exists': [(root, i) => { write(root, i, missing, {phase: 'exited'}); fs.writeFileSync(`${fileOf(root, i)}.recovery`, 'fixture'); }, /Recovery marker already exists/],
};

for (const [name, owner, ...rows] of [
  ['whose launcher and reviewer are absent', missing, {phase: 'running', child: missing}],
  ['whose recorded pids now belong to other processes', reused, {phase: 'running', child: reused}],
  ['whose dead launcher recorded its reviewer\'s exit', missing, {phase: 'exited'}],
]) test(`the next reservation reclaims a slot ${name} and returns it`, supported, () => {
  const root = slotRoot();
  write(root, 0, owner, ...rows);
  const slot = reserveReviewerSlot(root);
  assert.equal(slot.file, fileOf(root, 0));
  assert.deepEqual(JSON.parse(fs.readFileSync(slot.file, 'utf8')).owner, own);
  assert.deepEqual(fs.readdirSync(root), ['slot-0.jsonl']);
  releaseReviewerSlot(slot);
});

for (const [name, [arrange]] of Object.entries(kept)) test(`a reservation leaves a slot alone when ${name} and takes the next one`, supported, () => {
  const root = slotRoot();
  arrange(root, 0);
  const before = fs.readFileSync(fileOf(root, 0), 'utf8');
  const slot = reserveReviewerSlot(root);
  assert.equal(slot.file, fileOf(root, 1));
  assert.equal(fs.readFileSync(fileOf(root, 0), 'utf8'), before);
  releaseReviewerSlot(slot);
});

test('a full store refuses with ESLOTSFULL and names why each slot is kept', supported, () => {
  const root = slotRoot(), cases = Object.values(kept);
  const expected = Array.from({length: reviewerSlotCount}, (_, index) => cases[index % cases.length]);
  expected.forEach(([arrange], index) => arrange(root, index));
  const before = fs.readdirSync(root).sort();
  assert.throws(() => reserveReviewerSlot(root), error => {
    assert.equal(error.code, 'ESLOTSFULL');
    const reasons = error.message.split(/slot (?=\d: )/).slice(1);
    assert.equal(reasons.length, reviewerSlotCount, error.message);
    expected.forEach(([, reason], index) => { assert.ok(reasons[index].startsWith(`${index}: `)); assert.match(reasons[index], reason); });
    return true;
  });
  assert.deepEqual(fs.readdirSync(root).sort(), before);
});

test('a slot whose token changes during recovery is kept with the reason', supported, () => {
  const root = slotRoot();
  for (let index = 0; index < reviewerSlotCount; index++) write(root, index, own);
  write(root, 0, missing, {phase: 'exited'});
  const file = fileOf(root, 0), read = fs.readFileSync;
  let guarded = 0;
  fs.readFileSync = (target, ...rest) => {
    const text = read(target, ...rest);
    return target === file && fs.existsSync(`${file}.recovery`) && ++guarded > 1 ? text.replaceAll('token-0', 'token-next') : text;
  };
  try { assert.throws(() => reserveReviewerSlot(root), /slot 0: Slot generation changed; preserve it/); }
  finally { fs.readFileSync = read; }
  assert.equal(guarded, 2);
  assert.ok(fs.existsSync(file));
  assert.ok(!fs.existsSync(`${file}.recovery`));
});

test('inspecting a slot changes nothing and tells a reclaimable one from a kept one', supported, () => {
  const root = slotRoot();
  write(root, 0, missing, {phase: 'exited'});
  write(root, 1, own);
  const before = fs.readdirSync(root);
  assert.equal(slots.inspectReviewerSlot(fileOf(root, 0)).state, 'reclaimable');
  assert.equal(slots.inspectReviewerSlot(fileOf(root, 1)).state, 'kept');
  assert.equal(slots.inspectReviewerSlot(fileOf(root, 2)).state, 'absent');
  assert.deepEqual(fs.readdirSync(root), before);
});
