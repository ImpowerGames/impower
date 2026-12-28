import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { writeExclusive, readJson, alive, currentIdentity } from "../../scripts/review-job-store.mjs";
import { processIdentity } from "../../../scripts/reviewer-slots.mjs";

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

const within = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === "" || (Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel)); };

export function recordFolderProblem(file, { issue, checkout }) {
  const dir = path.dirname(path.resolve(file));
  let owner = null;
  try { owner = readJson(path.join(dir, "owner.json")); } catch { owner = null; }
  if (owner?.issue !== issue) return `${dir} holds no owner.json naming #${issue}, so it is not the coordinator's private record folder`;
  if (within(checkout, dir) || within(dir, checkout)) return `${dir} overlaps the checkout ${checkout}`;
  return null;
}

export function emptyRecordFolder(dir, removeDir, keep = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "owner.json" || keep.includes(entry.name)) continue;
    const target = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeDir(target);
    else fs.unlinkSync(target);
  }
}
