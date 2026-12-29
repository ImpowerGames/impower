import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function hosts(step) {
  try {
    step();
    return true;
  } catch (error) {
    if (!error.syscall) throw error;
    return false;
  }
}

export function onSecondDrive({ home, target, files = fs }, use) {
  for (const drive of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${drive}:/`;
    if (drive.toLowerCase() === home[0].toLowerCase() || !files.existsSync(root)) continue;
    let scratch;
    if (!hosts(() => { scratch = files.mkdtempSync(`${root}filer-drive-1766-`); })) continue;
    try {
      const probe = path.join(scratch, "junction-probe");
      if (!hosts(() => files.symlinkSync(target, probe, "junction"))) continue;
      files.unlinkSync(probe);
      use(scratch);
      return true;
    } finally {
      files.rmSync(scratch, { recursive: true, force: true });
    }
  }
  return false;
}

export function verifySecondDrive() {
  const simulate = (drives) => {
    const left = new Set();
    const links = new Set();
    const refuse = (code, syscall) => { throw Object.assign(new Error(`${code}: ${syscall}`), { code, syscall }); };
    return {
      left,
      existsSync: (p) => p[0] in drives,
      mkdtempSync: (prefix) => {
        const { mkdtemp } = drives[prefix[0]];
        if (mkdtemp) refuse(mkdtemp, "mkdtemp");
        left.add(`${prefix}made`);
        return `${prefix}made`;
      },
      symlinkSync: (_, at) => {
        const { symlink, defect } = drives[at[0]];
        if (defect) throw new TypeError(defect);
        if (symlink) refuse(symlink, "symlink");
        links.add(at);
      },
      unlinkSync: (at) => assert.ok(links.delete(at), `${at} was never made`),
      rmSync: (at) => assert.ok(left.delete(at), `${at} was never made`),
    };
  };
  const attempt = (drives, use = () => {}) => {
    const files = simulate(drives);
    const used = [];
    let failure = null;
    let found = false;
    try {
      found = onSecondDrive({ home: "C:/", target: "C:/external", files }, (at) => { used.push(at); use(at); });
    } catch (error) { failure = error; }
    assert.deepEqual([...files.left], [], "a scratch folder stays on a drive");
    return { found, used, failure };
  };
  const unready = { mkdtemp: "ENOENT" }, fat = { symlink: "EISDIR" };
  assert.deepEqual(attempt({ C: {}, D: fat, G: unready, H: {} }), { found: true, used: ["H:/filer-drive-1766-made"], failure: null });
  assert.deepEqual(attempt({ C: {}, D: fat, G: unready }), { found: false, used: [], failure: null });
  assert.deepEqual(attempt({ C: {} }), { found: false, used: [], failure: null });
  const failed = attempt({ D: {}, H: {} }, () => assert.fail("git worktree add failed"));
  assert.match(failed.failure.message, /git worktree add failed/);
  assert.deepEqual(failed.used, ["D:/filer-drive-1766-made"]);
  assert.match(attempt({ D: { defect: "not a drive's refusal" }, H: {} }).failure.message, /not a drive's refusal/);
  console.log("PASS: a drive that is not ready or cannot hold a junction is skipped, a failure on a usable one is kept, and no scratch folder stays on any");
}
