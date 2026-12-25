import { ownEntry } from "@impower/spark-engine/src/game/core/utils/ownEntry";
import { type PredictedBatch } from "@impower/spark-engine/src/game/modules/assets/pins/AssetPinCoordinator";
import { resolvedAudioItems } from "@impower/spark-engine/src/game/modules/assets/resolve/AssetItemResolver";
import { type AssetItem } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { itemsByLine } from "@impower/spark-engine/src/game/modules/assets/utils/itemsByLine";
import {
  loads,
  showsText,
  shownIndex,
} from "@impower/spark-engine/src/game/modules/assets/utils/loadingBeats";
import { reachable } from "@impower/spark-engine/src/game/modules/assets/utils/pictureRuns";
import {
  beatIndexIn,
  lineScope,
  predictedBeats,
} from "@impower/spark-engine/src/game/modules/assets/utils/predictedBeats";
import { AudioAssetCatalog } from "@impower/spark-engine/src/game/modules/audio/catalog/AudioAssetCatalog";
import {
  createSceneAssetCapture,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { programLocator } from "@impower/sparkdown/src/compiler/workspace";
import { readDirectiveNode } from "@impower/sparkdown/src/compiler/syntax";
import { scanCompiledDirective } from "@impower/sparkdown/src/compiler/syntax";
import { sortFilteredName } from "@impower/sparkdown/src/compiler/syntax";
import { compileDirective } from "@impower/sparkdown/src/display/storyParts";
import { resolveImageItems } from "./resolveImageItems";

export interface PreviewHintState {
  uri: string;
  version: number | undefined;
  scene: string | undefined;
  beat: number;
  audio: boolean;
}

export interface PreviewPrediction {
  next: AssetItem[];
  scene: AssetItem[];
  successors: AssetItem[];
  lines: { next: number[]; scene: number[]; successors: number[] };
}

export interface PreviewHintItems {
  cursor: AssetItem[];
  predicted: PreviewPrediction | null;
}

export interface PreviewHintPlan extends PreviewHintItems {
  state: PreviewHintState;
}

export interface PreviewHintCache {
  hint(items: AssetItem[]): void;
  predict(
    items: AssetItem[],
    priority: 1 | 2 | 3,
    replace: boolean,
    lines?: number[],
  ): void;
}

export const predictDistanceOf = (program: SparkProgram): number => {
  const value = (program.context as Record<string, any> | undefined)?.[
    "config"
  ]?.["assets"]?.["predict_distance"];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
};

const resolveAudioItems = (
  context: SparkProgram["context"],
  names: readonly string[],
): AssetItem[] =>
  resolvedAudioItems(
    new AudioAssetCatalog(() => context).resolveLoadParams("sound", [
      ...new Set(names.filter((name) => name && name !== "none")),
    ]),
  );

export function planPreviewHint(
  program: SparkProgram,
  uri: string,
  line: number,
  last: PreviewHintState | undefined,
  audio: boolean,
): PreviewHintPlan | null {
  const sceneAssets = program.sceneAssets;
  if (!sceneAssets) {
    return null;
  }
  const locator = programLocator(program);
  const address = locator.addressAt(uri, line, { beat: "last" });
  const named =
    locator.locationOf(address) === undefined ? undefined : locator.sceneAt(address);
  const entry = named === undefined ? undefined : ownEntry(sceneAssets, named);
  const scene = entry && entry.kind !== "function" ? named : undefined;
  const beats = scene === undefined ? [] : entry!.beats;
  const shown = shownIndex(beats);
  const at = Math.max(0, beatIndexIn(beats, locator, address));
  const scope = lineScope(beats, at, locator, address);
  const together = beats.flatMap((b, i) =>
    shown[i] === shown[at] && (!scope || reachable(b.scope ?? [], scope)) ? [i] : [],
  );
  const beat = together.find((i) => i >= at && showsText(beats[i]!)) ?? together.at(-1) ?? -1;
  if (
    last &&
    last.version !== undefined &&
    last.version === program.version &&
    last.uri === uri &&
    last.scene === scene &&
    last.beat === beat &&
    last.audio === audio
  ) {
    return null;
  }
  const itemsOf = (chosen: readonly SceneBeat[]): AssetItem[] => [
    ...resolveImageItems(program, chosen.flatMap((b) => b.image ?? [])),
    ...(audio
      ? resolveAudioItems(program.context, chosen.flatMap((b) => b.audio ?? []))
      : []),
  ];
  const shows = together.map((i) => beats[i]!).filter(loads);
  const before = beats.slice(0, beat + 1).findLast(loads);
  const ahead =
    scene === undefined
      ? { next: [], scene: [], successors: [] }
      : predictedBeats(
          sceneAssets,
          scene,
          beat + 1,
          predictDistanceOf(program),
          [],
          beat === at ? scope : beats[beat]?.scope,
        );
  const [next, inScene, successors] = itemsByLine(
    [ahead.next, ahead.scene, ahead.successors],
    itemsOf,
  );
  return {
    state: { uri, version: program.version, scene, beat, audio },
    cursor: itemsOf(shows.length > 0 || !before ? shows : [before]),
    predicted: {
      next: next!.items,
      scene: inScene!.items,
      successors: successors!.items,
      lines: {
        next: next!.lines,
        scene: inScene!.lines,
        successors: successors!.lines,
      },
    },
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
      !getContextEntry(context, "filteredimage", name)
    ) {
      looks[name] = {
        $type: "filteredimage",
        $name: name,
        image: { $name: base },
        attributes,
      };
    }
  }
  return Object.keys(looks).length > 0
    ? { ...context, filteredimage: { ...context["filteredimage"], ...looks } }
    : context;
};

export function planPreviewCompileHint(
  program: SparkProgram,
  uri: string,
  lines: readonly string[],
  audio: boolean,
): AssetItem[] {
  const capture = createSceneAssetCapture();
  const parser = sharedSparkdownParser(uri);
  for (const line of lines) {
    const cursor = parser.parse(line).cursor();
    do {
      const reading = readDirectiveNode(cursor.node, (from, to) => line.slice(from, to));
      if (reading) {
        scanCompiledDirective(compileDirective(reading), 0, capture);
      }
    } while (cursor.next());
  }
  const names = new Set(
    capture.beats.flatMap((beat) => beat.image ?? []).map(sortFilteredName),
  );
  if (!program.context) {
    return [];
  }
  const context = withImplicitLooks(program.context, [...names]);
  return [
    ...resolveImageItems({ context, morphs: program.morphs }, names),
    ...(audio
      ? resolveAudioItems(
          context,
          capture.beats.flatMap((beat) => beat.audio ?? []),
        )
      : []),
  ];
}

export const predictedBatches = ({
  next,
  scene,
  successors,
  lines,
}: PreviewPrediction): PredictedBatch[] => [
  { items: next, priority: 1, lines: lines.next },
  { items: scene, priority: 2, lines: lines.scene },
  { items: successors, priority: 3, lines: lines.successors },
];

export function applyPreviewHint(
  cache: PreviewHintCache,
  { cursor, predicted }: PreviewHintItems,
): void {
  cache.hint(cursor);
  if (predicted) {
    predictedBatches(predicted).forEach(({ items, priority, lines }, index) => {
      cache.predict(items, priority, index === 0, lines);
    });
  }
}
