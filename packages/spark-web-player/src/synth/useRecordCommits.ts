import { useEffect, useRef } from "preact/hooks";
import type { DefinitionChange } from "../inspector/fieldOperations";
import type { SynthCommitView } from "./SynthPreviewController";
import type { SynthEditor } from "./SynthInspector";

export type ListRecord = Record<string, unknown>;

export type Landed =
  | { kind: "insert" | "remove"; index: number }
  | { kind: "set"; index: number; key: string; value: unknown }
  | { kind: "move"; index: number; to: number };

export interface RecordFocus {
  index?: number;
  control?: string;
}

export interface RecordCommit {
  change: DefinitionChange;
  focus?: RecordFocus;
  landed?: Landed;
}

export interface RecordsView {
  synth: Record<string, unknown>;
  records: ListRecord[];
  local: boolean;
}

function follow(index: number, record: ListRecord, landed: readonly Landed[]) {
  let at = index;
  let expected = record;
  for (const entry of landed) {
    if (entry.kind === "insert") {
      if (at >= entry.index) at += 1;
    } else if (entry.kind === "remove") {
      if (at === entry.index) return undefined;
      if (at > entry.index) at -= 1;
    } else if (entry.kind === "move") {
      if (at === entry.index) at = entry.to;
      else if (entry.index < at && at <= entry.to) at -= 1;
      else if (entry.to <= at && at < entry.index) at += 1;
    } else if (entry.kind === "set" && entry.index === at) {
      expected = entry.value === undefined
        ? Object.fromEntries(Object.entries(expected).filter(([key]) => key !== entry.key))
        : { ...expected, [entry.key]: entry.value };
    }
  }
  return { at, expected };
}

const canonical = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(canonical)
    : value != null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
      : value;

const sameRecord = (a: ListRecord | undefined, b: ListRecord) =>
  a != null && JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export const moved = (noun: string) => `The ${noun} changed in the script before this edit could be written.`;

export function useRecordCommits(
  editor: SynthEditor,
  read: (view: SynthCommitView) => RecordsView,
) {
  const focus = useRef<RecordFocus>();
  const addRef = useRef<HTMLButtonElement>(null);
  const landed = useRef<Landed[]>([]);
  const settleFocus = () => {
    const wanted = focus.current;
    if (!wanted) return;
    const list = addRef.current?.closest(".synth-records");
    const row = wanted.index == null ? undefined : list?.querySelector(`[data-record-row="${wanted.index}"]`);
    if (wanted.index != null && !row) return;
    const usable = (element: HTMLElement | null | undefined) =>
      element && !(element as HTMLButtonElement).disabled ? element : undefined;
    const target = usable(wanted.control ? row?.querySelector<HTMLElement>(wanted.control) : undefined) ??
      usable(row?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)")) ??
      usable(addRef.current) ??
      list?.querySelector<HTMLElement>(".synth-records-toggle");
    if (!target) return;
    focus.current = undefined;
    target.focus();
  };
  useEffect(settleFocus);
  const since = () => landed.current.length;
  const locate = (view: RecordsView, index: number, from: number, record: ListRecord | undefined) => {
    const followed = record && follow(index, record, landed.current.slice(from));
    if (!followed) return undefined;
    if (sameRecord(view.records[followed.at], followed.expected)) return followed.at;
    const matches = view.records.flatMap((item, i) => (sameRecord(item, followed.expected) ? [i] : []));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const commit = async (make: (view: RecordsView) => RecordCommit | string | undefined) => {
    let entry: Landed | undefined;
    const done = await editor.commit((view) => {
      const made = make(read(view));
      if (typeof made === "string") return made;
      focus.current = made?.focus;
      entry = made?.landed;
      return made?.change;
    });
    if (done && entry) landed.current.push(entry);
    if (!done) {
      focus.current = undefined;
      return;
    }
    settleFocus();
  };
  return { addRef, commit, locate, since };
}
