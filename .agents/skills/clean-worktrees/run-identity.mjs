import fs from "node:fs";
import path from "node:path";
import { byteOrderMark } from "../../scripts/native-reviewer.mjs";
import { launchDirOf } from "./record-folder.mjs";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function streamInitSession(text, label = "stream") {
  for (const line of String(text ?? "").replace(byteOrderMark, "").split(/\r?\n/)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.type === "system" && row.subtype === "init") {
      if (!SESSION_ID.test(row.session_id ?? "")) throw new Error(`The init line of ${label} names no session id`);
      return row.session_id;
    }
    if (row?.event === "init") {
      if (!SESSION_ID.test(row.conversation_id ?? "")) throw new Error(`The init line of ${label} names no conversation id`);
      return row.conversation_id;
    }
  }
  return null;
}

export function streamSession(launchDir, use = "open") {
  const out = path.join(launchDir ?? "", "out.jsonl");
  if (!launchDir || !fs.existsSync(out)) throw new Error(`No stream at ${out}; the ${use} reads the writer's session from it, and only a detached CLI writer has one`);
  const session = streamInitSession(fs.readFileSync(out, "utf8"), out);
  if (session) return session;
  throw new Error(`${out} has no init line naming the writer's session`);
}

export function sessionOf(owner) {
  if (owner?.sessionId) return owner.sessionId;
  if (owner?.handle?.kind !== "process" || !owner.handle.launchDir) return null;
  try { return streamSession(owner.handle.launchDir); } catch { return null; }
}

const startedBy = (pending, number) => (pending?.artifactParent && pending.launchId ? { handle: { kind: "process", launchDir: launchDirOf(pending, number) } } : null);

export function sessionsOf(record) {
  const owners = Object.entries(record.tickets ?? {}).flatMap(([number, t]) => [t, ...(t.history ?? [])].flatMap((held) => [held.owner, startedBy(held.pending, number)]));
  return new Set([record.coordinator?.session, ...(record.previousCoordinators ?? []).map((c) => c?.session), ...owners.map((o) => sessionOf(o)), ...owners.map((o) => (["session", "task"].includes(o?.handle?.kind) ? o.handle.id : null))].filter((s) => typeof s === "string" && s));
}

export const pullsOf = (record, number) => [...(record.tickets?.[number]?.results ?? []).map((r) => Number(r.report?.pr)), ...(record.operations ?? []).filter((o) => o.kind === "merge" && o.ticket === number).map((o) => o.pr)];
