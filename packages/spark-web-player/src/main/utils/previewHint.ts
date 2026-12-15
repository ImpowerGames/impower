import { appendResolvedImageSrcs } from "@impower/spark-engine/src/game/modules/assets/resolve/AssetItemResolver";
import { type AssetItem } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import {
  loads,
  shownIndex,
} from "@impower/spark-engine/src/game/modules/assets/utils/loadingBeats";
import {
  beatIndexIn,
  previewWindow,
} from "@impower/spark-engine/src/game/modules/assets/utils/previewWindow";
import { isLayeredImage } from "@impower/spark-engine/src/game/modules/ui/utils/imageFiles";
import {
  createSceneAssetCapture,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types/SceneAssets";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { programLocator } from "@impower/sparkdown/src/compiler/utils/programLocator";
import { resolveImageReference } from "@impower/sparkdown/src/compiler/utils/resolveImageReference";
import { scanAssetDirectives } from "@impower/sparkdown/src/compiler/utils/scanAssetDirectives";
import { sortFilteredName } from "@impower/sparkdown/src/compiler/utils/sortFilteredName";
import { resolvePictureLook } from "@impower/sparkdown/src/morph/look";
import { resolveImageSrcs } from "./resolveImageSrcs";

export const HINT_BEATS = 2;

export interface PreviewHintState {
  uri: string;
  version: number | undefined;
  scene: string | undefined;
  beat: number;
  hinted: number;
  line: number;
  nearBeat: number;
}

export interface PreviewHintPlan {
  state: PreviewHintState;
  cursor: AssetItem[];
  near: AssetItem[];
  rest: AssetItem[] | null;
}

export interface PreviewHintCache {
  hint(items: AssetItem[]): void;
  prefetch(items: AssetItem[], priority: 2 | 3): void;
}

const loadingMemo = new WeakMap<
  readonly SceneBeat[],
  { loading: SceneBeat[]; positions: number[]; before: number[] }
>();

const loadingOf = (beats: readonly SceneBeat[]) => {
  let known = loadingMemo.get(beats);
  if (!known) {
    known = { loading: [], positions: [], before: [] };
    for (let i = 0; i < beats.length; i++) {
      if (loads(beats[i]!)) {
        known.loading.push(beats[i]!);
        known.positions.push(i);
      }
      known.before.push(known.loading.length - 1);
    }
    loadingMemo.set(beats, known);
  }
  return known;
};

export const predictDistanceOf = (program: SparkProgram): number => {
  const value = (program.context as Record<string, any> | undefined)?.[
    "config"
  ]?.["assets"]?.["predict_distance"];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
};

export function planPreviewHint(
  program: SparkProgram,
  uri: string,
  line: number,
  last: PreviewHintState | undefined,
): PreviewHintPlan | null {
  const sceneAssets = program.sceneAssets;
  if (!sceneAssets) {
    return null;
  }
  const sameProgram =
    last != null &&
    last.uri === uri &&
    last.version !== undefined &&
    last.version === program.version;
  if (sameProgram && last!.line === line) {
    return null;
  }
  const locator = programLocator(program);
  const address = locator.addressAt(uri, line, { beat: "last" });
  const scene = locator.sceneAt(address);
  const entry = scene === undefined ? undefined : sceneAssets[scene];
  const known = locator.locationOf(address) !== undefined;
  const beats = entry?.beats ?? [];
  const at = entry && known ? beatIndexIn(beats, locator, address) : -1;
  const { loading, positions, before } = loadingOf(beats);
  const beat = Math.max(0, before[at] ?? 0);
  const shown = shownIndex(beats);
  const centre = shown[Math.max(0, at)] ?? 0;
  const distance = predictDistanceOf(program);
  const hinted: SceneBeat[] = [];
  for (let j = beat; j < loading.length && j < beat + HINT_BEATS; j++) {
    const position = positions[j]!;
    if (
      position > at &&
      distance > 0 &&
      shown[position]! > centre + distance
    ) {
      break;
    }
    hinted.push(loading[j]!);
  }
  const sameScene = last != null && last.uri === uri && last.scene === scene;
  const sameHint =
    sameScene && last!.beat === beat && last!.hinted === hinted.length;
  const state: PreviewHintState = {
    uri,
    version: program.version,
    scene,
    beat,
    hinted: hinted.length,
    line,
    nearBeat: sameScene ? last!.nearBeat : centre,
  };
  const nothing = { state, cursor: [], near: [], rest: null };
  if (!entry || !known || entry.kind === "function") {
    return nothing;
  }
  const moved =
    !sameScene ||
    (distance > 0 && Math.abs(centre - last!.nearBeat) > Math.floor(distance / 2));
  if (sameHint && sameProgram && !moved) {
    return nothing;
  }
  const items = (names: Iterable<string>): AssetItem[] =>
    resolveImageSrcs(program.context, [...names]).map((src) => ({
      kind: "image" as const,
      src,
    }));
  const namesOf = (beats: SceneBeat[]) => beats.flatMap((b) => b.image ?? []);
  const cursor = sameHint && sameProgram ? [] : items(namesOf(hinted));
  if (!moved) {
    return { state, cursor, near: [], rest: null };
  }
  state.nearBeat = centre;
  const { near, rest } = previewWindow(entry, Math.max(0, at), distance);
  const nearNames = new Set(namesOf(near));
  return {
    state,
    cursor,
    near: items(nearNames),
    rest: sameScene
      ? null
      : items(namesOf(rest).filter((name) => !nearNames.has(name))),
  };
}

type PictureContext = { [type: string]: { [name: string]: any } };

const withImplicitLooks = (
  context: PictureContext,
  names: readonly string[],
): PictureContext => {
  const looks: Record<string, unknown> = {};
  for (const name of names) {
    const [base, ...attributes] = name.split(":");
    if (
      attributes.length > 0 &&
      !getContextEntry(context, "filtered_image", name)
    ) {
      looks[name] = {
        $type: "filtered_image",
        $name: name,
        image: { $name: base },
        attributes,
      };
    }
  }
  return Object.keys(looks).length > 0
    ? { ...context, filtered_image: { ...context["filtered_image"], ...looks } }
    : context;
};

export function planPreviewCompileHint(
  program: SparkProgram,
  slices: readonly string[],
): AssetItem[] {
  const capture = createSceneAssetCapture();
  for (const slice of slices) {
    scanAssetDirectives(slice, 0, capture);
  }
  const names = new Set(
    capture.beats.flatMap((beat) => beat.image ?? []).map(sortFilteredName),
  );
  const items: AssetItem[] = [];
  if (names.size === 0 || !program.context) {
    return items;
  }
  const context = withImplicitLooks(program.context, [...names]);
  const seen = new Set<string>();
  for (const $name of names) {
    const struct = resolveImageReference(context, { $name });
    if (struct) {
      const { rest } = resolvePictureLook(context, program.morphs, struct);
      appendResolvedImageSrcs(
        rest.map((layer) => layer.src),
        isLayeredImage(rest),
        seen,
        items,
      );
    }
  }
  return items;
}

export function applyPreviewHint(
  cache: PreviewHintCache,
  plan: PreviewHintPlan | Omit<PreviewHintPlan, "state">,
): void {
  cache.hint(plan.cursor);
  if (plan.near.length > 0) {
    cache.prefetch(plan.near, 2);
  }
  if (plan.rest && plan.rest.length > 0) {
    cache.prefetch(plan.rest, 3);
  }
}
