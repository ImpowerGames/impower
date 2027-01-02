import type { StoryPart } from "../../display/storyParts";
import { PartMark, PartsValue } from "../PartsValue";
import { ObjectValue, StringValue, VariablePointerValue } from "../Value";
import type { ContentWatch, ProgramSnapshot, ProgramSnapshots } from "../ProgramSnapshots";
import type { SnapshotId } from "../../vm";
import type { ThreadCopy } from "../ProgramStoryState";

const OBJECT_BYTES = 64;
const ENTRY_BYTES = 32;
const SLOT_BYTES = 8;

const NO_CHILDREN: readonly unknown[] = [];

interface Parts {
  readonly bytes: number;
  readonly children: readonly unknown[];
}

const runBytes = (run: StoryPart): number =>
  ENTRY_BYTES + ("text" in run ? run.text.length * 2 : OBJECT_BYTES);

const valueParts = (value: unknown, snapshots: ProgramSnapshots): Parts => {
  if (typeof value === "string") {
    return { bytes: value.length * 2, children: NO_CHILDREN };
  }
  if (value instanceof StringValue) {
    return { bytes: OBJECT_BYTES + (value.value?.length ?? 0) * 2, children: NO_CHILDREN };
  }
  if (value instanceof PartsValue) {
    return { bytes: OBJECT_BYTES + value.parts.reduce((sum, run) => sum + runBytes(run), 0), children: NO_CHILDREN };
  }
  if (value instanceof PartMark) {
    return { bytes: OBJECT_BYTES + (value.mark.kind === "raw" ? value.mark.text.length * 2 : 0), children: NO_CHILDREN };
  }
  if (value instanceof ObjectValue) {
    const entries = value.value;
    const pristine = snapshots.pristineTable(value);
    const children: unknown[] = [];
    for (const [key, entry] of entries ?? []) {
      children.push(key, entry);
    }
    for (const [key, entry] of pristine?.entries ?? []) {
      children.push(key, entry);
    }
    if (value.metatable) {
      children.push(value.metatable);
    }
    if (pristine?.metatable) {
      children.push(pristine.metatable);
    }
    return {
      bytes: OBJECT_BYTES + ENTRY_BYTES * ((entries?.size ?? 0) + (pristine?.entries?.size ?? 0)),
      children,
    };
  }
  if (value instanceof VariablePointerValue) {
    const pristine = snapshots.pristineCell(value)?.value;
    return {
      bytes: OBJECT_BYTES,
      children: [...(value.isClosed ? [value.closedValue] : []), ...(pristine ? [pristine] : [])],
    };
  }
  const values = (value as { values?: unknown }).values;
  return { bytes: OBJECT_BYTES, children: Array.isArray(values) ? values : NO_CHILDREN };
};

interface SnapshotParts {
  readonly bytes: number;
  readonly roots: ReadonlySet<unknown>;
}

const measuredSnapshots = new WeakMap<ProgramSnapshot, SnapshotParts>();

const measureSnapshot = (snapshot: ProgramSnapshot): SnapshotParts => {
  const roots = new Set<unknown>();
  let bytes = OBJECT_BYTES;
  const hold = (value: unknown) => {
    if (value && (typeof value === "object" || typeof value === "string")) {
      roots.add(value);
    }
  };
  const holdEntries = (entries: Iterable<[string, unknown]>): number => {
    let count = 0;
    for (const [key, value] of entries) {
      count += 1;
      hold(key);
      hold(value);
    }
    return ENTRY_BYTES * count;
  };
  const thread = (copy: ThreadCopy) => {
    bytes += OBJECT_BYTES * (1 + copy.elements.length);
    for (const element of copy.elements) {
      for (const scope of element.scopes) {
        bytes += OBJECT_BYTES + holdEntries(scope);
      }
      bytes += SLOT_BYTES * (element.open.length + element.borrowed.length);
      element.open.forEach(hold);
      element.borrowed.forEach(hold);
    }
  };
  bytes += snapshot.visits?.byteLength ?? 0;
  bytes += snapshot.turns?.byteLength ?? 0;
  bytes += snapshot.countIds?.byteLength ?? 0;
  bytes += snapshot.countVisits?.byteLength ?? 0;
  bytes += snapshot.countTurns?.byteLength ?? 0;
  bytes += ENTRY_BYTES * (snapshot.globals.size + snapshot.cells.size);
  snapshot.globals.forEach(hold);
  for (const [cell, copy] of snapshot.cells) {
    hold(cell);
    hold(copy.value);
  }
  for (const [table, copy] of snapshot.tables) {
    bytes += OBJECT_BYTES + holdEntries(copy.entries ?? []);
    hold(table);
    hold(copy.metatable);
  }
  const positional = snapshot.positional;
  const carried = positional.carried?.output ?? [];
  bytes +=
    OBJECT_BYTES +
    SLOT_BYTES *
      (positional.evaluationStack.length +
        positional.output.length +
        carried.length +
        positional.heldAddresses.length);
  positional.evaluationStack.forEach(hold);
  positional.output.forEach(hold);
  carried.forEach(hold);
  positional.threads.forEach(thread);
  for (const choice of positional.choices) {
    bytes +=
      OBJECT_BYTES +
      choice.text.length * 2 +
      choice.sourcePath.length * 2 +
      choice.parts.reduce((sum, run) => sum + runBytes(run), 0);
    thread(choice.thread);
  }
  return { bytes, roots };
};

const snapshotParts = (snapshot: ProgramSnapshot): SnapshotParts => {
  let parts = measuredSnapshots.get(snapshot);
  if (!parts) {
    parts = measureSnapshot(snapshot);
    measuredSnapshots.set(snapshot, parts);
  }
  return parts;
};

export class SnapshotTally implements ContentWatch {
  protected readonly _listed: SnapshotId[] = [];
  protected readonly _sizes = new Map<unknown, number>();
  protected readonly _changed = new Set<unknown>();
  protected _bytes = 0;
  get bytes(): number {
    return this._bytes;
  }

  constructor(protected readonly _owner: ProgramSnapshots) {}

  get count(): number {
    return this._listed.length;
  }

  isStartOf(listed: readonly SnapshotId[]): boolean {
    return this._listed.length <= listed.length && this._listed.every((id, i) => id === listed[i]);
  }

  changing(value: ObjectValue | VariablePointerValue): void {
    if (this._sizes.has(value)) {
      this._changed.add(value);
    }
  }

  add(id: SnapshotId, snapshot: ProgramSnapshot): void {
    const parts = snapshotParts(snapshot);
    this._listed.push(id);
    if (!this._sizes.has(snapshot)) {
      this._sizes.set(snapshot, parts.bytes);
      this._bytes += parts.bytes;
      this.reach(parts.roots);
    }
  }

  settle(): void {
    for (const value of this._changed) {
      const parts = valueParts(value, this._owner);
      this._bytes += parts.bytes - this._sizes.get(value)!;
      this._sizes.set(value, parts.bytes);
      this.reach(parts.children);
    }
    this._changed.clear();
  }

  protected reach(values: Iterable<unknown>): void {
    const pending = [...values];
    while (pending.length > 0) {
      const value = pending.pop();
      if (this._sizes.has(value)) {
        continue;
      }
      const parts = valueParts(value, this._owner);
      this._sizes.set(value, parts.bytes);
      this._bytes += parts.bytes;
      for (const child of parts.children) {
        if (!this._sizes.has(child)) {
          pending.push(child);
        }
      }
    }
  }
}
