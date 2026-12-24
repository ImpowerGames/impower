import {
  type SceneAssets,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { showsText, type LineBeat } from "./loadingBeats";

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

const inOrder = ({ image = {}, imageOrder = [] }: Instructions): [string, ImageInstruction][] => {
  const waiting = new Map(Object.entries(image).map(([target, events]) => [target, [...events]]));
  const ordered = imageOrder.flatMap((target): [string, ImageInstruction][] => {
    const event = waiting.get(target)?.shift();
    return event ? [[target, event]] : [];
  });
  return [...ordered, ...[...waiting].flatMap(([target, events]) => events.map((event): [string, ImageInstruction] => [target, event]))];
};

const namesIn = (assets: readonly string[] | undefined): string[] =>
  (assets ?? []).flatMap((name) => name.split("+")).filter((name) => name && name !== "none");

export function beatOf(instructions: Instructions): LineBeat {
  const pictures = inOrder(instructions);
  const image = [
    ...pictures.flatMap(([, { control, assets }]) => (control === "hide" ? [] : namesIn(assets))),
    ...(instructions.cutscene ?? []).map(({ name }) => name),
  ];
  const audio = Object.values(instructions.audio ?? {})
    .flat()
    .flatMap(({ control, assets }) => (control === "play" || control === "start" || control === "queue" ? namesIn(assets) : []));
  const layouts = Object.values(instructions.layout ?? {})
    .flat()
    .flatMap(({ control, name }) => (control === LayoutVerb.open || control === LayoutVerb.navigate ? [name] : []));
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

export interface PredictedBeats<Beat extends LineBeat = SceneBeat> {
  next: Beat[];
  scene: Beat[];
  successors: Beat[];
}

function nextPictureLine(beats: LineBeat[]): number {
  const first = beats.findIndex((beat) => beat.image?.length || beat.layouts);
  if (first < 0) {
    return 0;
  }
  const text = beats.findIndex((beat, i) => i >= first && showsText(beat));
  return text < 0 ? beats.length : text + 1;
}

export function predictedBeats<Read extends LineBeat = SceneBeat>(
  sceneAssets: Record<string, SceneAssets> | undefined,
  flow: string,
  start: number,
  distance: number,
  read: readonly Read[] = [],
): PredictedBeats<Read | SceneBeat> {
  const entry = sceneAssets?.[flow];
  if (!sceneAssets || !entry) {
    return { next: [], scene: [], successors: [] };
  }
  let remaining = distance === 0 ? Number.POSITIVE_INFINITY : distance;
  const scene: (Read | SceneBeat)[] = [];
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
