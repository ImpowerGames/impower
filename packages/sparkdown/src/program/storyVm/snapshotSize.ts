import { ObjectValue, StringValue, VariablePointerValue } from "../../runtime/Value";
import { chainOf, type ProgramImage, type ProgramImages } from "../ProgramImages";
import type { ThreadCopy } from "../ProgramStoryState";

const OBJECT_BYTES = 64;
const ENTRY_BYTES = 32;
const SLOT_BYTES = 8;

const NO_CHILDREN: readonly unknown[] = [];

interface Parts {
  readonly bytes: number;
  readonly children: readonly unknown[];
}

const valueParts = (value: unknown, images: ProgramImages): Parts => {
  if (typeof value === "string") {
    return { bytes: value.length * 2, children: NO_CHILDREN };
  }
  if (value instanceof StringValue) {
    return { bytes: OBJECT_BYTES + (value.value?.length ?? 0) * 2, children: NO_CHILDREN };
  }
  if (value instanceof ObjectValue) {
    const entries = value.value;
    const pristine = images.pristineTable(value);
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
    const pristine = images.pristineCell(value)?.value;
    return {
      bytes: OBJECT_BYTES,
      children: [...(value.isClosed ? [value.closedValue] : []), ...(pristine ? [pristine] : [])],
    };
  }
  const values = (value as { values?: unknown }).values;
  return { bytes: OBJECT_BYTES, children: Array.isArray(values) ? values : NO_CHILDREN };
};

interface ImageParts {
  readonly bytes: number;
  readonly roots: ReadonlySet<unknown>;
}

const measuredImages = new WeakMap<ProgramImage, ImageParts>();

const measureImage = (image: ProgramImage): ImageParts => {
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
  bytes += image.visits?.byteLength ?? 0;
  bytes += image.turns?.byteLength ?? 0;
  bytes += image.countIds?.byteLength ?? 0;
  bytes += image.countVisits?.byteLength ?? 0;
  bytes += image.countTurns?.byteLength ?? 0;
  bytes += ENTRY_BYTES * (image.globals.size + image.cells.size);
  image.globals.forEach(hold);
  for (const [cell, copy] of image.cells) {
    hold(cell);
    hold(copy.value);
  }
  for (const [table, copy] of image.tables) {
    bytes += OBJECT_BYTES + holdEntries(copy.entries ?? []);
    hold(table);
    hold(copy.metatable);
  }
  const positional = image.positional;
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
    bytes += OBJECT_BYTES + choice.text.length * 2 + choice.sourcePath.length * 2;
    thread(choice.thread);
  }
  return { bytes, roots };
};

const imageParts = (image: ProgramImage): ImageParts => {
  let parts = measuredImages.get(image);
  if (!parts) {
    parts = measureImage(image);
    measuredImages.set(image, parts);
  }
  return parts;
};

const withBridges = (images: readonly ProgramImage[]): Set<ProgramImage> => {
  const all = new Set(images);
  const keyframes = new Set<ProgramImage>();
  const pending = [...all].map((image) => image.keyframe);
  while (pending.length > 0) {
    const keyframe = pending.pop()!;
    if (keyframes.has(keyframe)) {
      continue;
    }
    keyframes.add(keyframe);
    if (keyframe.previous) {
      for (const link of chainOf(keyframe.previous)) {
        all.add(link);
      }
      pending.push(keyframe.previous.keyframe);
    }
  }
  return all;
};

export const snapshotsSize = (owner: ProgramImages, images: readonly ProgramImage[]): number => {
  let bytes = 0;
  const pending: unknown[] = [];
  for (const image of withBridges(images)) {
    const parts = imageParts(image);
    bytes += parts.bytes;
    for (const root of parts.roots) {
      pending.push(root);
    }
  }
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (seen.has(value)) {
      continue;
    }
    seen.add(value);
    const parts = valueParts(value, owner);
    bytes += parts.bytes;
    for (const child of parts.children) {
      if (!seen.has(child)) {
        pending.push(child);
      }
    }
  }
  return bytes;
};
