import "./fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {test} from 'node:test';
import * as slots from '../../../scripts/reviewer-slots.mjs';

const {processIdentity, windowsProcessIdentity} = slots;
const windows = {skip: process.platform !== 'win32' && 'PowerShell probe runs only on Windows'};
const missingPid = 2147483644;
const systemPid = 4;

test('a pid that does not exist reads as absent without starting PowerShell, and any other pid is looked up', windows, () => {
  const exec = childProcess.execFileSync, scripts = [];
  childProcess.execFileSync = (file, args) => { scripts.push(args.at(-1)); return '638727840000000000'; };
  syncBuiltinESMExports();
  try {
    assert.equal(processIdentity(missingPid), null);
    assert.equal(scripts.length, 0);
    for (const pid of [process.pid, systemPid]) assert.deepEqual(processIdentity(pid), {pid, start: '638727840000000000'});
    assert.equal(scripts.length, 2);
  } finally { childProcess.execFileSync = exec; syncBuiltinESMExports(); }
});

test('one lookup returns the recorded processes that still run', windows, () => {
  const own = processIdentity(process.pid);
  const recorded = [{pid: missingPid, start: own.start}, own, {pid: own.pid, start: `${own.start.slice(0, -1)}x`}, {pid: systemPid, start: own.start}, {pid: own.pid, start: [own.start]}];
  assert.deepEqual(slots.windowsRunningIdentities(recorded), [own]);
  assert.deepEqual(slots.windowsRunningIdentities([{pid: missingPid, start: own.start}]), []);
});

test('a lookup with nothing to ask starts no PowerShell, and a pid no Windows process can have does not spoil the others', windows, () => {
  const own = processIdentity(process.pid), impossible = [2147483648, null, '', false, 0, -4, 1.5].map(pid => ({pid, start: own.start}));
  assert.deepEqual(slots.windowsRunningIdentities([...impossible, own]), [own]);
  const exec = childProcess.execFileSync;
  childProcess.execFileSync = (file, args) => assert.fail(`PowerShell was started: ${args.at(-1)}`);
  syncBuiltinESMExports();
  try {
    assert.deepEqual(slots.windowsRunningIdentities([]), []);
    assert.deepEqual(slots.windowsRunningIdentities(impossible), []);
    for (const {pid} of impossible) assert.throws(() => processIdentity(pid), /Invalid process ID/);
  } finally { childProcess.execFileSync = exec; syncBuiltinESMExports(); }
});

test('a process whose start time cannot be read says so, and a lookup that fails to run does not', windows, () => {
  assert.throws(() => windowsProcessIdentity(1234, '[pscustomobject]@{StartTime=$null;HasExited=$null}'), error => error.startUnreadable === true);
  assert.throws(() => windowsProcessIdentity(1234, '$(throw "unexpected")'), error => error.startUnreadable === undefined);
});

test('an exited process whose StartTime is null reads as absent', windows, () => {
  assert.equal(windowsProcessIdentity(1234, '[pscustomobject]@{StartTime=$null;HasExited=$true}'), null);
});

test('a null StartTime that never resolves stays unknown, not absent', windows, () => {
  assert.throws(() => windowsProcessIdentity(1234, '[pscustomobject]@{StartTime=$null;HasExited=$null}'), /Process start identity unavailable/);
});

test('a process that finishes exiting on a later lookup reads as absent', windows, () => {
  const gone = '$(if($i -lt 2){[pscustomobject]@{StartTime=$null;HasExited=$false}}else{Get-Process -Id 2147483647 -ErrorAction Stop})';
  assert.equal(windowsProcessIdentity(1234, gone), null);
});

test('a live process still reports its start ticks', windows, () => {
  const ticks = '638727840000000000';
  const identity = windowsProcessIdentity(1234, `[pscustomobject]@{StartTime=[datetime]::new(${ticks}, 'Utc');HasExited=$false}`);
  assert.deepEqual(identity, {pid: 1234, start: ticks});
});

test('an unrecognized lookup error is still rethrown', windows, () => {
  assert.throws(() => windowsProcessIdentity(1234, '$(throw "unexpected")'), /unexpected/);
});
