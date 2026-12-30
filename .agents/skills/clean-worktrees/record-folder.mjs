import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { writeExclusive, readJson, alive, currentIdentity } from "../../scripts/review-job-store.mjs";
import { processIdentity } from "../../../scripts/reviewer-slots.mjs";
import { removeTreeEntries } from "../../scripts/link-safe-removal.mjs";

export const RECORD_VERSION = 2;
export const pointerName = (repository, issue) => `${repository.replace(/[^A-Za-z0-9.-]+/g, "_")}-${issue}.json`;
export const launchDirOf = (pending, number) => path.join(pending.artifactParent, `launch-${number}-${pending.launchId}`);

export function lockState(file, identify = processIdentity) {
  const lock = `${file}.lock`;
  let owner;
  try { owner = readJson(lock); } catch { return `The lock ${lock} is unreadable; preserve it and inspect it`; }
  let running;
  try { running = alive(owner.identity, identify); } catch (error) { return `The lock ${lock} names an owner whose state is unknown (${error.message}); preserve it`; }
  return running ? `Process ${owner.identity.pid} holds ${lock}; retry after it exits` : `The lock ${lock} was left by process ${owner.identity.pid}, which has exited; run recover-lock --record ${file}`;
}

export function acquire(file, identify = processIdentity) {
  const lock = `${file}.lock`, token = randomUUID();
  try { writeExclusive(lock, { token, identity: currentIdentity() }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`${lockState(file, identify)}; nothing was changed`);
  }
  const release = () => {
    let held;
    try { held = readJson(lock).token === token; } catch { held = false; }
    if (held) fs.unlinkSync(lock);
  };
  if (fs.existsSync(`${lock}.recovery`)) { release(); throw new Error(`Recovery of ${lock} is in progress or was interrupted; nothing was changed`); }
  return release;
}

export const within = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === "" || (Boolean(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)); };
const physical = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const overlap = (a, b) => within(a, b) || within(b, a);

export function recordFolderProblem(file, { issue, checkout }) {
  const dir = path.dirname(path.resolve(file));
  let owner = null;
  try { owner = readJson(path.join(dir, "owner.json")); } catch { owner = null; }
  if (owner?.issue !== issue) return `${dir} holds no owner.json naming #${issue}, so it is not the coordinator's private record folder`;
  if (overlap(checkout, dir) || overlap(physical(checkout), physical(dir))) return `${dir} overlaps the checkout ${checkout}`;
  return null;
}

const fold = (name) => (process.platform === "win32" ? name.toLowerCase() : name);
const entryRetry = { delays: [250, 500, 1000], retryCodes: new Set(["EBUSY", "EPERM"]) };

export function emptyRecordFolder(dir, removeDir, keep, guard) {
  guard.check();
  const kept = new Set(["owner.json", ...keep].map(fold));
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (kept.has(fold(entry.name))) continue;
    const target = path.join(dir, entry.name);
    guard.remove(() => {
      if (entry.isDirectory() && !entry.isSymbolicLink()) removeDir(target, guard.check);
      else removeTreeEntries(target, entryRetry);
    });
  }
}
