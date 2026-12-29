import { newestLocal } from "../../program/localPlaces";
import type {
  Literal,
  SaveValue,
  SaveValues,
  SkippedValue,
  ValuesApplied,
} from "../../vm";
import type { SavedFrameScopes } from "../ProgramSave";
import type { ProgramStory } from "../ProgramStory";
import { readLocalKey } from "../../program/saveValueSet";
import {
  applySaveValueChanges,
  countFormKey,
  countOfFormKey,
  readStoryValues,
  savedFrameValues,
} from "../saveValues";
import { SEED_KEY, isFormKey, isPlaceKey, isWholeCount } from "../../program/startingValueLiterals";
import { readSavedForm } from "./savedForms";
import {
  startingValueTargets,
  storeWritable,
  writeStore,
} from "../startingValues";

export interface LoadedFrames {
  readonly frames: readonly SavedFrameScopes[];
  readonly edits: [key: string, value: Literal][];
}

const countOf = (story: ProgramStory, key: string): number | undefined =>
  isFormKey(key)
    ? (readSavedForm(() => countOfFormKey(story.root, key)) ?? undefined)
    : startingValueTargets(story).counts.get(key);

const liveLocalExists = (story: ProgramStory, frame: number, name: string): boolean =>
  story.state.callStack.currentThread.callstack[frame]?.temporaryScopes.some((scope) =>
    newestLocal(scope, name) !== undefined,
  ) ?? false;

const loadedLocalExists = (loaded: LoadedFrames, frame: number, name: string): boolean =>
  (loaded.frames[frame]?.scopes as Map<string, unknown>[] | undefined)?.some((scope) =>
    newestLocal(scope, name) !== undefined,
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
  if (key.startsWith("visits:") || isPlaceKey(key) || isFormKey(key)) {
    if (countOf(story, key) === undefined) {
      return "unknownKey";
    }
    return isWholeCount(value) ? null : "wrongType";
  }
  if (key.startsWith("store:")) {
    const path = startingValueTargets(story).stores.get(key);
    return path && storeWritable(story, path) ? null : "unknownKey";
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
  for (const change of changes) {
    const reason = skipReason(story, change, loaded);
    if (reason) {
      skipped.push({ key: change.key, reason });
      continue;
    }
    const store = startingValueTargets(story).stores.get(change.key);
    if (store) {
      writeStore(story, store, change.value);
    } else if (loaded && readLocalKey(change.key)) {
      loaded.edits.push([change.key, change.value]);
    } else {
      applySaveValueChanges(story, [change]);
    }
  }
  return { skipped };
};

export const saveValuesOf = (story: ProgramStory, loaded: LoadedFrames | null): SaveValues => {
  const read = readStoryValues(story);
  return loaded
    ? { values: read.values, frames: savedFrameValues(story, loaded.frames, loaded.edits) }
    : read;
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
  const count = readSavedForm(() => countOfFormKey(story.root, key));
  if (count === null) {
    return null;
  }
  for (const [placed, id] of startingValueTargets(story).counts) {
    if (id === count && placed.startsWith("place:")) {
      return placed;
    }
  }
  return null;
};
