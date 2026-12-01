import type { InkObject } from "../../runtime/Object";
import { ObjectValue } from "../../runtime/Value";
import type {
  FrameLink,
  Literal,
  SavedFrame,
  SavedLocal,
  SaveValue,
  SaveValues,
  SkippedValue,
  StartPreset,
  ValuesApplied,
} from "../../vm";
import { addressOf, chunkId } from "../ProgramChunk";
import type { ProgramRoot } from "../ProgramRoot";
import type { SavedFrameScopes } from "../ProgramSave";
import type { ProgramStory } from "../ProgramStory";
import { SymbolKind } from "../ProgramSymbols";
import { readLocalKey, type SavedFrame as ListedFrame } from "../saveValueSet";
import {
  applySaveValueChanges,
  countFormKey,
  countOfFormKey,
  isFormKey,
  readStoryValues,
  savedFrameValues,
} from "../saveValues";
import { SEED_KEY, formatLiteral, parseLiteral, type StartingValueSet } from "../startingValueLiterals";
import {
  fieldOf,
  startingValueTargets,
  type StartPlan,
  type StartingValueSource,
} from "../startingValues";

const LISTED_FLOWS = new Set<number>([SymbolKind.Scene, SymbolKind.Branch, SymbolKind.Label]);

const sources = new WeakMap<ProgramRoot, StartingValueSource>();

const sourceOf = (root: ProgramRoot): StartingValueSource => {
  let source = sources.get(root);
  if (!source) {
    const uris = new Set<string>();
    for (const sequence of root.sequences()) {
      uris.add(sequence.uri);
    }
    const flows: { name: string; uri: string; line: number }[] = [];
    for (const [name, symbol] of root.table.symbolIds) {
      if (LISTED_FLOWS.has(root.kindOf(symbol))) {
        flows.push({ name, uri: "", line: 0 });
      }
    }
    source = { uris: [...uris], flows, lineText: () => undefined };
    sources.set(root, source);
  }
  return source;
};

export interface LoadedFrames {
  readonly frames: readonly SavedFrameScopes[];
  readonly edits: [key: string, text: string][];
}

const isWholeCount = (value: Literal): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const storeTable = (story: ProgramStory, path: readonly string[]): ObjectValue | null => {
  let value: InkObject | null | undefined = story.state.variablesState.GetGlobalVariableValue(
    path[0]!,
  );
  for (const field of path.slice(1)) {
    value = value instanceof ObjectValue ? fieldOf(value, field) : undefined;
  }
  return value instanceof ObjectValue ? value : null;
};

const countOf = (story: ProgramStory, key: string): number | undefined =>
  isFormKey(key)
    ? countOfFormKey(story.root, key)
    : startingValueTargets(story, sourceOf(story.root)).counts.get(key);

const liveLocalExists = (story: ProgramStory, frame: number, name: string): boolean =>
  story.state.callStack.currentThread.callstack[frame]?.temporaryScopes.some((scope) =>
    scope.has(name),
  ) ?? false;

const loadedLocalExists = (loaded: LoadedFrames, frame: number, name: string): boolean =>
  (loaded.frames[frame]?.scopes as Map<string, unknown>[] | undefined)?.some((scope) =>
    scope.has(name),
  ) ?? false;

const skipReason = (
  story: ProgramStory,
  change: SaveValue,
  loaded: LoadedFrames | null,
): SkippedValue["reason"] | null => {
  const { key, value } = change;
  if (key === SEED_KEY) {
    return typeof value === "number" && Number.isInteger(value) ? null : "wrongType";
  }
  if (key.startsWith("visits:") || key.startsWith("place:") || isFormKey(key)) {
    if (countOf(story, key) === undefined) {
      return "unknownKey";
    }
    return isWholeCount(value) ? null : "wrongType";
  }
  if (key.startsWith("store:")) {
    const path = startingValueTargets(story, sourceOf(story.root)).stores.get(key);
    return path && (path.length === 1 || storeTable(story, path.slice(0, -1)))
      ? null
      : "unknownKey";
  }
  const local = readLocalKey(key);
  if (!local) {
    return "unknownKey";
  }
  const exists = loaded
    ? loadedLocalExists(loaded, local.frame, local.name)
    : liveLocalExists(story, local.frame, local.name);
  return exists ? null : "unknownKey";
};

export const applySaveValuesTo = (
  story: ProgramStory,
  changes: readonly SaveValue[],
  loaded: LoadedFrames | null,
): ValuesApplied => {
  const skipped: SkippedValue[] = [];
  const applied: StartingValueSet = {};
  for (const change of changes) {
    const reason = skipReason(story, change, loaded);
    if (reason) {
      skipped.push({ key: change.key, reason });
      continue;
    }
    const text = formatLiteral(change.value);
    if (loaded && readLocalKey(change.key)) {
      loaded.edits.push([change.key, text]);
    } else {
      applied[change.key] = text;
    }
  }
  applySaveValueChanges(story, sourceOf(story.root), applied);
  return { skipped };
};

export const presetPlan = (
  story: ProgramStory,
  preset: StartPreset,
): { plan: StartPlan; skipped: SkippedValue[] } => {
  const plan: StartPlan = { from: "", seed: preset.seed, stores: [], counts: [] };
  const skipped: SkippedValue[] = [];
  const targets = startingValueTargets(story, sourceOf(story.root));
  for (const { key, value } of preset.values) {
    const path = key.startsWith("store:") ? targets.stores.get(key) : undefined;
    const count =
      key.startsWith("visits:") || key.startsWith("place:") ? targets.counts.get(key) : undefined;
    if (path) {
      plan.stores.push([path, value]);
    } else if (count === undefined) {
      skipped.push({ key, reason: "unknownKey" });
    } else if (isWholeCount(value)) {
      plan.counts.push([count, value as number]);
    } else {
      skipped.push({ key, reason: "wrongType" });
    }
  }
  plan.stores.sort((a, b) => a[0].length - b[0].length);
  return { plan, skipped };
};

const literalOf = (text: string): Literal | undefined => {
  const parsed = parseLiteral(text);
  return parsed.ok ? parsed.value : undefined;
};

const surfaceFrame = (frame: ListedFrame, address: number | null): SavedFrame => {
  const scopes = frame.scopes.map((scope): SavedLocal[] =>
    Object.entries(scope).map(([name, text]) => {
      const value = text === null ? undefined : literalOf(text);
      return value === undefined ? { name } : { name, value };
    }),
  );
  const links = Object.entries(frame.links ?? {}).map(
    ([name, [linked, scope]]): FrameLink => ({ name, frame: linked, scope }),
  );
  return {
    flow: frame.flow ?? null,
    address,
    scopes,
    scopeFlows: frame.scopeFlows,
    links,
  };
};

const liveFrameAddresses = (story: ProgramStory): (number | null)[] => {
  const state = story.state;
  const elements = state.callStack.currentThread.callstack;
  return elements.map((_, i) => {
    const position =
      i === elements.length - 1 ? state.position : state.frameOf(elements[i + 1]!)?.returnTo;
    const chunk = position?.sequence.arrays.chunks[position.entry];
    return position && chunk ? addressOf(chunkId(chunk), position.offset) : null;
  });
};

export const saveValuesOf = (story: ProgramStory, loaded: LoadedFrames | null): SaveValues => {
  const read = readStoryValues(story, sourceOf(story.root));
  const values: SaveValue[] = [];
  for (const [key, text] of Object.entries(read.values)) {
    const value = readLocalKey(key) ? undefined : literalOf(text);
    if (value !== undefined) {
      values.push({ key, value });
    }
  }
  if (loaded) {
    const saved = savedFrameValues(story, loaded.frames, loaded.edits).frames;
    return { values, frames: saved.map((frame) => surfaceFrame(frame, null)) };
  }
  const addresses = liveFrameAddresses(story);
  return {
    values,
    frames: read.frames.map((frame, i) => surfaceFrame(frame, addresses[i] ?? null)),
  };
};

export const savedKeyOf = (story: ProgramStory, key: string): string | null => {
  if (!key.startsWith("place:")) {
    return null;
  }
  const count = countOf(story, key);
  return count === undefined ? null : countFormKey(story.root, count);
};

export const placedKeyOf = (story: ProgramStory, key: string): string | null => {
  if (!isFormKey(key)) {
    return null;
  }
  const count = countOfFormKey(story.root, key);
  if (count === undefined) {
    return null;
  }
  for (const [placed, id] of startingValueTargets(story, sourceOf(story.root)).counts) {
    if (id === count && placed.startsWith("place:")) {
      return placed;
    }
  }
  return null;
};
