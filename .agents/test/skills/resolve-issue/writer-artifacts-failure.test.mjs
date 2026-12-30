import "../../scripts/fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { allocateWriterArtifacts } from '../../../skills/resolve-issue/writer-artifacts.mjs';
import { protectPrivatePath } from '../../../scripts/reviewer-security.mjs';

const scratch = fs.mkdtempSync(path.join(process.env.IMPOWER_SYSTEM_TMPDIR || os.tmpdir(), 'impower-writer-artifacts-failure-'));
console.log(`Scratch artifact directory: ${scratch}`);
const main = path.join(scratch, 'impower'), runnerScratch = path.join(scratch, 'runner-scratch');
childProcess.execFileSync('git', ['init', '--quiet', main], { windowsHide: true });
fs.mkdirSync(runnerScratch);
const root = path.join(fs.realpathSync.native(scratch), 'impower.writer-jobs'), folder = path.join(root, 'issue-1720');
const options = { issue: 1720, writer: 'writer-A', session: 'session-A', worktree: main, scratch: runnerScratch };
const failure = action => {
  try { action(); } catch (error) { return error; }
  return assert.fail('the injected failure must be reported');
};

const originalExecFileSync = childProcess.execFileSync;
const withPowerShell = (outcomes, action) => {
  let calls = 0;
  childProcess.execFileSync = (executable, args, settings) => {
    if (executable !== 'powershell.exe') return originalExecFileSync(executable, args, settings);
    const outcome = outcomes[Math.min(calls++, outcomes.length - 1)];
    if (outcome === 'timeout') return originalExecFileSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...settings, timeout: 50 });
    if (outcome === 'refused') return originalExecFileSync(process.execPath, ['-e', 'console.error("Unexpected owner"); console.error("At line:1 char:1"); process.exit(1)'], { ...settings, timeout: 0 });
    return outcome;
  };
  syncBuiltinESMExports();
  try { return { value: action(), calls }; }
  finally {
    childProcess.execFileSync = originalExecFileSync;
    syncBuiltinESMExports();
  }
};

if (process.platform === 'win32') {
  withPowerShell(['timeout'], () => {
    const error = failure(() => allocateWriterArtifacts(options));
    assert.match(error.message, /timed out/i, 'a PowerShell timeout is reported as a timeout');
    assert.doesNotMatch(error.message, /Cannot establish owner-only/, 'a timeout does not read as an ACL failure');
    assert.ok(!fs.existsSync(root), 'a timed-out allocation leaves no directory');
  });
  withPowerShell(['refused'], () => {
    const error = failure(() => allocateWriterArtifacts(options));
    assert.match(error.message, /Cannot establish owner-only private storage ACL: Unexpected owner$/, 'an ACL failure names what PowerShell reported');
    assert.ok(!fs.existsSync(root), 'a refused allocation leaves no directory');
  });
  assert.equal(withPowerShell(['timeout', 'owner-only\n'], () => protectPrivatePath(scratch)).calls, 2, 'one timeout is retried');
  assert.equal(withPowerShell(['timeout'], () => failure(() => protectPrivatePath(scratch))).calls, 2, 'a second timeout ends the attempt');
  assert.equal(withPowerShell(['refused'], () => failure(() => protectPrivatePath(scratch))).calls, 1, 'an ACL failure is not retried');
  assert.equal(withPowerShell(['unexpected'], () => failure(() => protectPrivatePath(scratch))).calls, 1, 'an unverified ACL is not retried');
}

const originalWriteFileSync = fs.writeFileSync;
const originalRmdirSync = fs.rmdirSync;
const failBodyWrite = () => {
  fs.writeFileSync = (file, ...rest) => {
    if (path.basename(String(file)) === 'pr-body.md') throw new Error('injected write failure');
    return originalWriteFileSync(file, ...rest);
  };
};
try {
  failBodyWrite();
  assert.match(failure(() => allocateWriterArtifacts(options)).message, /^injected write failure$/);
  assert.ok(!fs.existsSync(root), 'a failure after the first files were written leaves no directory');
  fs.rmdirSync = () => { throw Object.assign(new Error('injected removal failure'), { code: 'EPERM' }); };
  const kept = failure(() => allocateWriterArtifacts(options));
  const left = fs.readdirSync(folder);
  assert.equal(left.length, 1);
  assert.match(kept.message, /^injected write failure/, 'the original failure is still reported');
  assert.ok(kept.message.includes(path.join(folder, left[0])), 'a directory that cannot be removed is named');
} finally {
  fs.writeFileSync = originalWriteFileSync;
  fs.rmdirSync = originalRmdirSync;
}
for (const name of fs.readdirSync(folder)) fs.rmdirSync(path.join(folder, name));
fs.writeFileSync = (file, ...rest) => {
  if (path.basename(String(file)).startsWith('scratch-')) { originalWriteFileSync(file, 'part', { flag: 'wx' }); throw new Error('injected record failure'); }
  return originalWriteFileSync(file, ...rest);
};
try { assert.match(failure(() => allocateWriterArtifacts(options)).message, /^injected record failure$/); }
finally { fs.writeFileSync = originalWriteFileSync; }
assert.deepEqual(fs.readdirSync(folder), [], 'a scratch directory that cannot be recorded leaves neither a record nor a directory');
const normal = allocateWriterArtifacts(options);
assert.ok(fs.existsSync(normal.ownerFile) && fs.existsSync(normal.scratchRecord), 'a normal allocation still succeeds');
console.log(`PASS: failed allocations leave no unnamed directory${process.platform === 'win32' ? ', and a PowerShell timeout is retried once and reported apart from an ACL failure' : ''}`);
