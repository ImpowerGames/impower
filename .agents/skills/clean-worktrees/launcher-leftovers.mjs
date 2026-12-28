import path from "node:path";
import { inspectReviewerSlot, processIdentity, recoverReviewerSlot, reviewerSlotStatus, slotIdentityLookup } from "../../../scripts/reviewer-slots.mjs";
import { isSecretCodexHomeName, removeSecretCodexHome, secretCodexHomeLauncher } from "../../scripts/reviewer-security.mjs";

const DECISION_WIDTH = "removed".length;

function settle(row, apply, record, remove) {
  if (!apply) return row;
  if (row.decision !== "remove") row.decision = "kept";
  else {
    record({ decision: "removing", path: row.path, why: row.why });
    try {
      const refused = remove(row.path);
      row.decision = refused ? "kept" : "removed";
      if (refused) row.why = refused;
    } catch (err) {
      row.decision = "failed";
      row.why = `${err.code ?? err.message}; ${row.why}`;
    }
  }
  record({ decision: row.decision, path: row.path, why: row.why });
  return row;
}

const reclaimSlot = (file) => {
  try {
    recoverReviewerSlot(file);
    return null;
  } catch (err) {
    if (err.code) throw err;
    return err.message;
  }
};

export function cleanReviewerSlots(slotRoot, deps, apply, record) {
  const identify = slotIdentityLookup(slotRoot);
  const rows = [];
  for (const { index, file, reservation, recovery } of reviewerSlotStatus(slotRoot)) {
    if (!reservation && !recovery) continue;
    const found = inspectReviewerSlot(file, identify);
    if (found.state === "absent") continue;
    const row = { index, name: `slot-${index}`, path: file, decision: found.state === "reclaimable" ? "remove" : "keep", why: found.reason };
    rows.push(settle(row, apply, record, reclaimSlot));
  }
  if (rows.length) {
    deps.log("");
    deps.log(`reviewer slots under ${slotRoot}:`);
    for (const row of rows) deps.log(`${row.decision.padEnd(DECISION_WIDTH)}  ${row.name}  ${row.why}`);
  }
  return { failed: rows.filter((r) => r.decision === "failed").length, rows };
}

function keptSlots(slotRoot) {
  const identify = slotIdentityLookup(slotRoot);
  return reviewerSlotStatus(slotRoot).filter((s) => s.reservation).map(({ index, file }) => ({ name: `slot-${index}`, ...inspectReviewerSlot(file, identify) })).filter((s) => s.state === "kept");
}

function homeKeptReason(entry, slotRoot) {
  if (!entry.isDirectory()) return "it is a link or a file, not a folder a launcher made";
  const launcher = secretCodexHomeLauncher(entry.name);
  if (!launcher) return "its name records no launcher, so whether that launcher is gone is unknown; check it, then remove it by hand";
  let current;
  try {
    current = processIdentity(launcher.pid);
  } catch (err) {
    return `whether its launcher (pid ${launcher.pid}) still runs could not be read (${err.code ?? err.message.split("\n")[0]})`;
  }
  if (launcher.isIdentity(current)) return `its launcher (pid ${launcher.pid}) is still running`;
  const held = keptSlots(slotRoot);
  const own = held.find((s) => launcher.isIdentity(s.owner));
  if (own) return `its launcher (pid ${launcher.pid}) is gone, but ${own.name}, which that launcher reserved, is kept, so its reviewer may still use the folder: ${own.reason}`;
  const unknown = held.find((s) => !s.owner);
  if (unknown) return `its launcher (pid ${launcher.pid}) is gone, but ${unknown.name} has no readable owner and may be that launcher's, so its reviewer may still use the folder`;
  return null;
}

export async function cleanCodexHomes({ slotRoot, tempRoot }, deps, apply, record, formatBytes) {
  let entries;
  try {
    entries = deps.readEntries(tempRoot).filter((e) => isSecretCodexHomeName(e.name));
  } catch (err) {
    if (err.code === "ENOENT") return { failed: 0, rows: [] };
    deps.log("");
    deps.log(`Codex homes under ${tempRoot} could not be listed (${err.code ?? err.message})`);
    return { failed: 1, rows: [] };
  }
  const rows = [];
  for (const entry of entries) {
    const dir = path.join(tempRoot, entry.name);
    const kept = homeKeptReason(entry, slotRoot);
    const size = entry.isDirectory() ? await deps.scan(dir).then((s) => s.bytes, () => null) : null;
    const row = { name: entry.name, path: dir, size, decision: kept ? "keep" : "remove", why: kept ?? `its launcher (pid ${secretCodexHomeLauncher(entry.name).pid}) is gone` };
    rows.push(settle(row, apply, record, (p) => {
      (deps.removeCodexHome ?? removeSecretCodexHome)(p, tempRoot);
      return null;
    }));
  }
  if (rows.length) {
    deps.log("");
    deps.log(`Codex homes of review launchers under ${tempRoot}:`);
    for (const row of rows) deps.log(`${row.decision.padEnd(DECISION_WIDTH)}  ${row.name}  ${formatBytes(row.size)}  ${row.why}`);
  }
  return { failed: rows.filter((r) => r.decision === "failed").length, rows };
}

export async function cleanLauncherLeftovers({ slotRoot, tempRoot }, deps, apply, record, formatBytes) {
  const slots = cleanReviewerSlots(slotRoot, deps, apply, record);
  const homes = await cleanCodexHomes({ slotRoot, tempRoot }, deps, apply, record, formatBytes);
  return { failed: slots.failed + homes.failed, slots: slots.rows, homes: homes.rows };
}
