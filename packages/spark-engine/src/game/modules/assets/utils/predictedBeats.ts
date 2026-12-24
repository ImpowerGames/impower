import {
  type SceneAssets,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import { showsText } from "./loadingBeats";
import { reachable } from "./pictureRuns";

export function beatIndexIn(
  beats: readonly SceneBeat[],
  locator: ProgramLocator,
  address: ProgramAddress | null | undefined,
): number {
  if (address == null) {
    return -1;
  }
  for (let i = 0; i < beats.length; i++) {
    if (beats[i]!.address === address) {
      return i;
    }
  }
  const here = locator.locationOf(address);
  if (!here) {
    return -1;
  }
  let index = -1;
  for (let i = 0; i < beats.length; i++) {
    const at = locator.locationOf(beats[i]!.address);
    if (!at || at.uri !== here.uri) {
      continue;
    }
    const before =
      at.startLine < here.startLine ||
      (at.startLine === here.startLine && at.startColumn <= here.startColumn);
    if (before) {
      index = i;
    }
  }
  return index;
}

export function beatsReadAhead(
  sceneAssets: Record<string, SceneAssets> | undefined,
  locator: ProgramLocator,
  lines: readonly { uri: string; line: number }[],
): SceneBeat[] {
  const read = new Set<SceneBeat>();
  for (const { uri, line } of lines) {
    const address = locator.addressAt(uri, line);
    const beats = sceneAssets?.[locator.sceneAt(address) ?? ""]?.beats ?? [];
    const last = beatIndexIn(beats, locator, address);
    let first = last;
    while (first > 0 && !showsText(beats[first - 1]!)) {
      first -= 1;
    }
    for (const beat of beats.slice(Math.max(0, first), last + 1)) {
      if (reachable(beat.scope ?? [], beats[last]!.scope ?? [])) {
        read.add(beat);
      }
    }
  }
  return [...read];
}

const MAX_PREDICTED_FLOWS = 16;

function successorBeats(
  sceneAssets: Record<string, SceneAssets>,
  flow: string,
  remaining: number,
): SceneBeat[] {
  const entry = sceneAssets[flow]!;
  const successors: SceneBeat[] = [];
  const visited = new Set<string>([flow]);
  const queue = [...entry.loads, ...entry.successors];
  while (
    queue.length > 0 &&
    remaining > 0 &&
    visited.size <= MAX_PREDICTED_FLOWS
  ) {
    const next = queue.shift()!;
    if (visited.has(next)) {
      continue;
    }
    visited.add(next);
    const nextEntry: SceneAssets | undefined = sceneAssets[next];
    if (!nextEntry) {
      continue;
    }
    for (const beat of nextEntry.beats) {
      if (remaining <= 0) {
        break;
      }
      successors.push(beat);
      if (showsText(beat)) {
        remaining--;
      }
    }
    queue.push(...nextEntry.loads, ...nextEntry.successors);
  }
  return successors;
}

export interface PredictedBeats {
  next: SceneBeat[];
  scene: SceneBeat[];
  successors: SceneBeat[];
}

function nextPictureLine(beats: SceneBeat[]): number {
  const first = beats.findIndex((beat) => beat.image?.length || beat.layouts);
  if (first < 0) {
    return 0;
  }
  const text = beats.findIndex((beat, i) => i >= first && showsText(beat));
  return text < 0 ? beats.length : text + 1;
}

export function predictedBeats(
  sceneAssets: Record<string, SceneAssets> | undefined,
  flow: string,
  start: number,
  distance: number,
  read: readonly SceneBeat[] = [],
): PredictedBeats {
  const entry = sceneAssets?.[flow];
  if (!sceneAssets || !entry) {
    return { next: [], scene: [], successors: [] };
  }
  let remaining = distance === 0 ? Number.POSITIVE_INFINITY : distance;
  const scene: SceneBeat[] = [];
  for (const beat of [...read, ...entry.beats.slice(Math.max(0, start))]) {
    if (remaining <= 0) {
      break;
    }
    scene.push(beat);
    if (showsText(beat)) {
      remaining--;
    }
  }
  const successors =
    remaining > 0 && distance !== 0
      ? successorBeats(sceneAssets, flow, remaining)
      : [];
  const inScene = nextPictureLine(scene);
  if (inScene > 0) {
    return { next: scene.slice(0, inScene), scene: scene.slice(inScene), successors };
  }
  const later = nextPictureLine(successors);
  if (later === 0) {
    return { next: [], scene, successors };
  }
  return {
    next: [...scene, ...successors.slice(0, later)],
    scene: [],
    successors: successors.slice(later),
  };
}
