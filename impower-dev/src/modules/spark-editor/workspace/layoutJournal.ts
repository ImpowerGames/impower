import { hasLuauExtension } from "@impower/sparkdown/src/program/luauExtensions";
import { isScriptPath } from "../utils/scriptFiles";
import { LAYOUT_JOURNAL } from "../utils/fileTree";

export interface LayoutMove {
  from: string;
  to: string;
}

export interface ScriptRepair {
  path: string;
  before: string;
  after: string;
}

export interface LayoutPlan {
  batches: LayoutMove[][];
  emptyFolders: string[];
  repairs: ScriptRepair[];
}

export const batchDoneMarker = (batch: number): string => `${LAYOUT_JOURNAL}.${batch}`;

const isText = (value: unknown): value is string => typeof value === "string";

const isListOf = <T>(value: unknown, holds: (item: any) => boolean): value is T[] =>
  Array.isArray(value) && value.every((item) => item !== null && item !== undefined && holds(item));

export const parseLayoutPlan = (text: string | undefined): LayoutPlan | undefined => {
  try {
    const plan = JSON.parse(text ?? "") as LayoutPlan | null;
    return plan &&
      isListOf(plan.batches, (batch) => isListOf(batch, (move) => isText(move.from) && isText(move.to))) &&
      isListOf(plan.emptyFolders, isText) &&
      isListOf(plan.repairs, (repair) => isText(repair.path) && isText(repair.before) && isText(repair.after))
      ? plan
      : undefined;
  } catch {
    return undefined;
  }
};

export const pendingMoves = (
  batch: readonly LayoutMove[],
  paths: readonly string[],
): (LayoutMove & { overwrite: boolean })[] => {
  const present = new Set(paths);
  return batch
    .filter((move) => present.has(move.from))
    .map((move) => ({ ...move, overwrite: present.has(move.to) }));
};

const startsWithBytes = (bytes: Uint8Array, start: Uint8Array) =>
  start.length <= bytes.length && start.every((byte, i) => byte === bytes[i]);

export const repairedBytes = (stored: ArrayBuffer, repair: ScriptRepair): Uint8Array<ArrayBuffer> | undefined => {
  const current = new Uint8Array(stored);
  const encoder = new TextEncoder();
  const before = encoder.encode(repair.before);
  const after = encoder.encode(repair.after);
  const unrepaired = current.length === before.length && startsWithBytes(before, current);
  const cutShort = current.length < after.length && startsWithBytes(after, current);
  return unrepaired || cutShort ? after : undefined;
};

export const planScriptRepairs = async (
  scripts: readonly { path: string; text?: string }[],
  batches: readonly (readonly LayoutMove[])[],
  paths: readonly string[],
  read: (path: string) => Promise<ArrayBuffer>,
): Promise<ScriptRepair[]> => {
  const candidates = scripts.filter(
    ({ path, text }) => isScriptPath(path) && !hasLuauExtension(path) && text?.includes("run"),
  );
  if (batches.length === 0 || candidates.length === 0 || !paths.some(hasLuauExtension)) {
    return [];
  }
  const { runPathRepairer } = await import("../utils/runPathRepairs");
  const finalPaths = new Map(paths.map((path) => [path, path]));
  for (const batch of batches) {
    const moved = new Map(batch.map((move) => [move.from, move.to]));
    finalPaths.forEach((at, path) => finalPaths.set(path, moved.get(at) ?? at));
  }
  const finalPathOf = (path: string) => finalPaths.get(path) ?? path;
  const repair = runPathRepairer(paths, finalPathOf);
  const repairs: ScriptRepair[] = [];
  for (const { path } of candidates) {
    let before: string;
    try {
      before = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await read(path));
    } catch (err) {
      console.warn(`[workspace] the run paths of ${path} were not checked:`, err);
      continue;
    }
    const after = repair(path, before);
    if (after !== before) {
      repairs.push({ path: finalPathOf(path), before, after });
    }
  }
  return repairs;
};
