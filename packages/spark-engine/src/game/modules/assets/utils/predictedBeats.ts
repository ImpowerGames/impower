import { ownEntry } from "../../../core/utils/ownEntry";
import {
  type SceneAssets,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { Instructions } from "../../../core/types/Instructions";
import { picturesInOrder } from "../../../core/utils/picturesInOrder";
import { shownCount, showsText, type LineBeat } from "./loadingBeats";
import { reachable, type Scope } from "./pictureRuns";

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

export function lineScope(
  beats: readonly SceneBeat[],
  index: number,
  locator: ProgramLocator,
  address: ProgramAddress | null | undefined,
): Scope | undefined {
  const beat = beats[index];
  if (!beat || address == null) {
    return undefined;
  }
  const line = locator.locationOf(address);
  const beatLine = locator.locationOf(beat.address);
  return line &&
    beatLine &&
    line.uri === beatLine.uri &&
    line.startLine === beatLine.startLine
    ? (beat.scope ?? [])
    : undefined;
}

const namesIn = (assets: readonly string[] | undefined): string[] =>
  (assets ?? []).flatMap((name) => name.split("+")).filter((name) => name && name !== "none");

export function beatOf(instructions: Instructions): LineBeat {
  const pictures = picturesInOrder(instructions);
  const image = [
    ...pictures.flatMap(([, { control, assets }]) => (control === "hide" ? [] : namesIn(assets))),
    ...(instructions.cutscene ?? []).map(({ name }) => name),
  ];
  const audio = Object.values(instructions.audio ?? {})
    .flat()
    .flatMap(({ control, assets }) => (control === "play" || control === "start" || control === "queue" ? namesIn(assets) : []));
  const layouts = Object.values(instructions.layout ?? {})
    .flat()
    .flatMap(({ control, name, to }) => (control === LayoutVerb.open ? (to ?? [name]) : []));
  return {
    ...(Object.keys(instructions.text ?? {}).length > 0 ? { text: true } : {}),
    ...(image.length > 0 ? { image } : {}),
    ...(audio.length > 0 ? { audio } : {}),
    ...(layouts.length > 0 ? { layouts } : {}),
    writes: pictures.map(([target, { control, assets, at, to, using, morph, with: effects }]) => ({
      target,
      ...(control === "hide" ? { hide: true } : { image: namesIn(assets), at, to, morph }),
      ...(control === "animate" ? { animate: true } : {}),
      using,
      with: effects?.map(({ name }) => name),
    })),
  };
}

export function pastFirstLine(beats: readonly LineBeat[]): LineBeat[] {
  const first = beats.findIndex(showsText);
  return first < 0 ? [] : beats.slice(first + 1);
}

export interface LinedBeat<Beat extends LineBeat = SceneBeat> {
  beat: Beat;
  line: number;
}

const MAX_PREDICTED_FLOWS = 16;

export function scenesAhead(scene: SceneAssets, scope?: Scope): string[] {
  return [...scene.loads, ...scene.successors].filter((name) => {
    const arms = scope && ownEntry(scene.arms, name);
    return !arms || arms.some((arm) => reachable(arm, scope));
  });
}

function successorBeats(
  sceneAssets: Record<string, SceneAssets>,
  flow: string,
  remaining: number,
  start: number,
  scope: Scope | undefined,
): LinedBeat[] {
  const entry = sceneAssets[flow]!;
  const successors: LinedBeat[] = [];
  const visited = new Set<string>([flow]);
  const following = (scene: SceneAssets, line: number, from?: Scope) =>
    scenesAhead(scene, from).map((name) => ({ name, line }));
  const queue = following(entry, start, scope);
  while (
    queue.length > 0 &&
    remaining > 0 &&
    visited.size <= MAX_PREDICTED_FLOWS
  ) {
    const nearest = queue.reduce((best, next, index) => (next.line < queue[best]!.line ? index : best), 0);
    const [next] = queue.splice(nearest, 1);
    if (visited.has(next!.name)) {
      continue;
    }
    visited.add(next!.name);
    const nextEntry: SceneAssets | undefined = ownEntry(sceneAssets, next!.name);
    if (!nextEntry) {
      continue;
    }
    let line = next!.line;
    for (const beat of nextEntry.beats) {
      if (remaining <= 0) {
        break;
      }
      successors.push({ beat, line });
      if (showsText(beat)) {
        remaining--;
        line++;
      }
    }
    queue.push(...following(nextEntry, next!.line + shownCount(nextEntry.beats)));
  }
  return successors;
}

export interface PredictedBeats<Beat extends LineBeat = SceneBeat> {
  next: LinedBeat<Beat>[];
  scene: LinedBeat<Beat>[];
  successors: LinedBeat<Beat>[];
}

function nextPictureLine(beats: readonly LinedBeat<LineBeat>[]): number {
  const first = beats.findIndex(({ beat }) => beat.image?.length || beat.layouts);
  if (first < 0) {
    return 0;
  }
  const text = beats.findIndex(({ beat }, i) => i >= first && showsText(beat));
  return text < 0 ? beats.length : text + 1;
}

export function predictedBeats<Read extends LineBeat = SceneBeat>(
  sceneAssets: Record<string, SceneAssets> | undefined,
  flow: string,
  start: number,
  distance: number,
  read: readonly Read[] = [],
  scope?: Scope,
  showing = false,
): PredictedBeats<Read | SceneBeat> {
  const entry = ownEntry(sceneAssets, flow);
  if (!sceneAssets || !entry) {
    return { next: [], scene: [], successors: [] };
  }
  let remaining = distance === 0 ? Number.POSITIVE_INFINITY : distance;
  let line = showing ? 0 : 1;
  const scene: LinedBeat<Read | SceneBeat>[] = [];
  const following = entry.beats
    .slice(Math.max(0, start))
    .filter((beat) => !scope || reachable(beat.scope ?? [], scope));
  for (const beat of [...read, ...following]) {
    if (remaining <= 0) {
      break;
    }
    scene.push({ beat, line: Math.max(1, line) });
    if (showsText(beat)) {
      remaining -= line > 0 ? 1 : 0;
      line++;
    }
  }
  const successors =
    remaining > 0 && distance !== 0
      ? successorBeats(sceneAssets, flow, remaining, Math.max(1, line), scope)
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
