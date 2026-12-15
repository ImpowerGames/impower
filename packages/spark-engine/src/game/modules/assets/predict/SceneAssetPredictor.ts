import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import {
  type SceneAssets,
  type SceneBeat,
  type SceneImageWrite,
} from "@impower/sparkdown/src/compiler/types/SceneAssets";
import { type ImageInstruction } from "../../../core/types/Instruction";
import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";
import { type AssetItemResolver } from "../resolve/AssetItemResolver";
import { type AssetItem } from "../types/AssetItem";
import {
  loads,
  showsText,
  shownCount,
  shownIndex,
} from "../utils/loadingBeats";
import {
  pictureRuns,
  reachable,
  type PictureRun,
  type PredictedBeat,
} from "../utils/pictureRuns";
import { beatIndexIn, previewWindow } from "../utils/previewWindow";

const MAX_PREDICTED_FLOWS = 16;

export interface PicturePreviewPort {
  readonly program: {
    readonly sceneAssets?: Record<string, SceneAssets>;
  };
  readonly locator: ProgramLocator;
  readonly context: object;
  readonly layerFallback: string | undefined;
  isSceneLoadPinned(flow: string): boolean;
  shown(target: string): { assets: string[]; at?: string } | undefined;
  stylePictures(): readonly { target: string; picture: string }[];
  getFraming(name: string | undefined): { readonly zoom?: number } | undefined;
  effectScale(event: ImageInstruction): number;
  predictPicture(assets: string[]): DrawAheadPicture["content"] | undefined;
}

export interface PrefetchBatch {
  priority: 2 | 3;
  items: AssetItem[];
}

export interface DrawAheadOptions {
  previewing: boolean;
  previewAnchor?: ProgramAddress;
  executingAddress?: ProgramAddress | null;
}

export class SceneAssetPredictor {
  protected readonly _resolver: AssetItemResolver;

  protected readonly _port: PicturePreviewPort;

  protected _beatIndex?: {
    program: object;
    byFlow: Map<string, Map<ProgramAddress, number>>;
  };

  protected _previewWindow: { flow: string; index: number } | null = null;

  protected _effectScales?: { context: object; byWrite: Map<string, number> };

  protected _drawContent?: {
    context: object;
    byNames: Map<string, DrawAheadPicture["content"] | null>;
  };

  constructor(resolver: AssetItemResolver, port: PicturePreviewPort) {
    this._resolver = resolver;
    this._port = port;
  }

  get previewWindow(): { flow: string; index: number } | null {
    return this._previewWindow;
  }

  set previewWindow(value: { flow: string; index: number } | null) {
    this._previewWindow = value;
  }

  clearPreviewWindow(): void {
    this._previewWindow = null;
  }

  resetProgramCache(): void {
    this._beatIndex = undefined;
  }

  protected toPrefetchBatch(
    beats: readonly SceneBeat[],
    priority: 2 | 3,
    timed: boolean,
  ): PrefetchBatch | null {
    if (beats.length === 0) {
      return null;
    }
    const items = this._resolver.itemsForBeats(beats, timed);
    return items.length > 0 ? { priority, items } : null;
  }

  beatIndexFor(
    flow: string,
    address: ProgramAddress | null | undefined,
  ): number {
    if (address == null) {
      return -1;
    }
    const program = this._port.program;
    if (!this._beatIndex || this._beatIndex.program !== program) {
      this._beatIndex = { program, byFlow: new Map() };
    }
    let byAddress = this._beatIndex.byFlow.get(flow);
    const scene = program.sceneAssets?.[flow];
    const beats = scene ? scene.beats : [];
    if (!byAddress) {
      byAddress = new Map();
      beats.forEach((beat, index) => byAddress!.set(beat.address, index));
      this._beatIndex.byFlow.set(flow, byAddress);
    }
    const exact = byAddress.get(address);
    if (exact != null) {
      return exact;
    }
    return beatIndexIn(beats, this._port.locator, address);
  }

  predictFrom(
    flow: string,
    address: ProgramAddress | null | undefined,
    inclusive: boolean,
    timed: boolean,
  ): PrefetchBatch[] {
    const sceneAssets = this._port.program.sceneAssets;
    const entry = sceneAssets?.[flow];
    if (!sceneAssets || !entry) {
      return [];
    }
    const distance = this._resolver.config.predict_distance;
    const start = this.beatIndexFor(flow, address) + (inclusive ? 0 : 1);
    let remaining = distance === 0 ? Number.POSITIVE_INFINITY : distance;
    const primary: SceneBeat[] = [];
    const beats = entry.beats;
    for (let i = Math.max(0, start); i < beats.length && remaining > 0; i++) {
      primary.push(beats[i]!);
      if (showsText(beats[i]!)) {
        remaining--;
      }
    }
    const spill =
      remaining > 0 && distance !== 0 ? this.spillBeats(flow, remaining) : [];
    const batches: PrefetchBatch[] = [];
    const primaryBatch = this.toPrefetchBatch(primary, 2, timed);
    if (primaryBatch) {
      batches.push(primaryBatch);
    }
    const spillBatch = this.toPrefetchBatch(spill, 3, timed);
    if (spillBatch) {
      batches.push(spillBatch);
    }
    return batches;
  }

  spillBeats(flow: string, remaining: number): SceneBeat[] {
    const sceneAssets = this._port.program.sceneAssets;
    const entry = sceneAssets?.[flow];
    const spill: SceneBeat[] = [];
    if (!sceneAssets || !entry) {
      return spill;
    }
    const visited = new Set<string>([flow]);
    const queue = [...entry.loads, ...entry.successors];
    let flowsVisited = 0;
    while (
      queue.length > 0 &&
      remaining > 0 &&
      flowsVisited < MAX_PREDICTED_FLOWS
    ) {
      const next = queue.shift()!;
      if (visited.has(next)) {
        continue;
      }
      visited.add(next);
      flowsVisited++;
      const nextEntry: SceneAssets | undefined = sceneAssets[next];
      if (!nextEntry) {
        continue;
      }
      const beats = nextEntry.beats;
      for (let i = 0; i < beats.length && remaining > 0; i++) {
        spill.push(beats[i]!);
        if (showsText(beats[i]!)) {
          remaining--;
        }
      }
      queue.push(...nextEntry.loads, ...nextEntry.successors);
    }
    return spill;
  }

  predictAround(
    flow: string,
    address: ProgramAddress | null | undefined,
    wholeScene: boolean,
    timed: boolean,
  ): PrefetchBatch[] {
    const entry = this._port.program.sceneAssets?.[flow];
    if (!entry) {
      return [];
    }
    const distance = this._resolver.config.predict_distance;
    const index = Math.max(0, this.beatIndexFor(flow, address));
    const shown = shownIndex(entry.beats)[index] ?? 0;
    const last = this._previewWindow;
    if (
      !wholeScene &&
      last &&
      last.flow === flow &&
      (distance === 0 ||
        Math.abs(last.index - shown) <= Math.floor(distance / 2))
    ) {
      return [];
    }
    this._previewWindow = { flow, index: shown };
    const { near, rest } = previewWindow(entry, index, distance);
    const batches: PrefetchBatch[] = [];
    const nearBatch = this.toPrefetchBatch(near, 2, timed);
    if (nearBatch) {
      batches.push(nearBatch);
    }
    if (!wholeScene) {
      return batches;
    }
    const restBatch = this.toPrefetchBatch(rest, 3, timed);
    if (restBatch) {
      batches.push(restBatch);
    }
    if (distance > 0) {
      const spillBatch = this.toPrefetchBatch(
        this.spillBeats(flow, distance),
        3,
        timed,
      );
      if (spillBatch) {
        batches.push(spillBatch);
      }
    }
    return batches;
  }

  drawAheadPictures(
    flow: string,
    entry: SceneAssets,
    options: DrawAheadOptions,
  ): DrawAheadPicture[] {
    const beats = entry.beats;
    const distance = this._resolver.config.predict_distance;
    const reach = distance === 0 ? Number.POSITIVE_INFINITY : distance;
    const fallback = this._port.layerFallback;
    const runs = options.previewing
      ? this.predictPreviewRuns(beats, reach, options.previewAnchor, fallback)
      : this.predictPlayRuns(
          flow,
          beats,
          distance,
          reach,
          options.executingAddress,
          fallback,
        );
    for (const { target, picture } of this._port.stylePictures()) {
      runs.push({
        target,
        assets: [picture],
        distance: 1,
        scope: [],
        framings: [],
        effects: [],
      });
    }
    return this.mergeDrawAheadRuns(runs);
  }

  predictPreviewRuns(
    beats: readonly SceneBeat[],
    reach: number,
    anchor: ProgramAddress | undefined,
    fallback: string | undefined,
  ): PictureRun[] {
    const at = Math.max(0, beatIndexIn(beats, this._port.locator, anchor));
    const order = shownIndex(beats);
    const centre = order[at] ?? 0;
    let from = at;
    while (from > 0 && order[from - 1]! >= centre - reach) {
      from -= 1;
    }
    let to = at + 1;
    while (to < beats.length && order[to]! <= centre + reach) {
      to += 1;
    }
    const around = (start: number, end: number): PredictedBeat[] =>
      beats.slice(start, end).map((beat, offset) => ({
        beat,
        distance: Math.abs(order[start + offset]! - centre),
      }));
    const shown = (target: string) => this._port.shown(target);
    return [
      ...pictureRuns(around(from, at), () => undefined, fallback),
      ...pictureRuns(around(at, to), shown, fallback),
    ];
  }

  protected executingBeatScope(
    here: SceneBeat | undefined,
    address: ProgramAddress | null | undefined,
  ): readonly (readonly [number, number])[] | undefined {
    if (!here || address == null) {
      return undefined;
    }
    const line = this._port.locator.locationOf(address);
    const beatLine = this._port.locator.locationOf(here.address);
    if (
      line &&
      beatLine &&
      line.uri === beatLine.uri &&
      line.startLine === beatLine.startLine
    ) {
      return here.scope ?? [];
    }
    return undefined;
  }

  predictPlayRuns(
    flow: string,
    beats: readonly SceneBeat[],
    distance: number,
    reach: number,
    executingAddress: ProgramAddress | null | undefined,
    fallback: string | undefined,
  ): PictureRun[] {
    const at = beatIndexIn(beats, this._port.locator, executingAddress);
    const scope = this.executingBeatScope(beats[at], executingAddress);
    const order = shownIndex(beats);
    const base = at >= 0 ? order[at]! - (showsText(beats[at]!) ? 0 : 1) : -1;
    const ahead: PredictedBeat[] = [];
    let counted = 0;
    for (let i = at + 1; i < beats.length && counted < reach; i++) {
      const beat = beats[i]!;
      if (scope && !reachable(beat.scope ?? [], scope)) {
        continue;
      }
      ahead.push({ beat, distance: order[i]! - base });
      if (showsText(beat)) {
        counted += 1;
      }
    }
    const routes =
      distance !== 0 && counted < reach
        ? this.loadedSuccessorRoutes(
            flow,
            reach - counted,
            shownCount(beats) - base,
          )
        : [];
    const shown = (target: string) => this._port.shown(target);
    if (routes.length === 0) {
      return pictureRuns(ahead, shown, fallback);
    }
    const runs: PictureRun[] = [];
    for (const route of routes) {
      runs.push(...pictureRuns([...ahead, ...route], shown, fallback));
    }
    return runs;
  }

  mergeDrawAheadRuns(runs: readonly PictureRun[]): DrawAheadPicture[] {
    const merged = new Map<string, DrawAheadPicture>();
    for (const run of runs) {
      if (run.distance <= 0) {
        continue;
      }
      const content = this.drawContent(run.assets);
      if (!content) {
        continue;
      }
      const zoom = Math.max(
        1,
        ...run.framings.map((name) => this._port.getFraming(name)?.zoom ?? 1),
      );
      const scale = Math.max(
        1,
        ...run.effects.map((write) => this.effectScale(write, run.assets)),
      );
      const key = `${run.target}\n${run.assets.join("+")}`;
      const known = merged.get(key);
      if (known) {
        known.distance = Math.min(known.distance, run.distance);
        known.zoom = Math.max(known.zoom, zoom);
        known.scale = Math.max(known.scale, scale);
      } else {
        merged.set(key, {
          target: run.target,
          distance: run.distance,
          zoom,
          scale,
          content,
        });
      }
    }
    return [...merged.values()].sort((a, b) => a.distance - b.distance);
  }

  protected collectSceneSuccessorSlice(
    nextEntry: SceneAssets,
    left: number,
    start: number,
    limit: number,
  ): { beats: PredictedBeat[]; rest: number; covered: number } {
    const beats: PredictedBeat[] = [];
    const order = shownIndex(nextEntry.beats);
    let rest = left;
    let covered = 0;
    for (let j = 0; j < nextEntry.beats.length; j++) {
      const beat = nextEntry.beats[j]!;
      if (rest <= 0 || (limit > 0 && covered >= limit)) {
        break;
      }
      beats.push({ beat, distance: start + order[j]! });
      if (loads(beat)) {
        covered += 1;
      }
      if (showsText(beat)) {
        rest -= 1;
      }
    }
    return { beats, rest, covered };
  }

  loadedSuccessorRoutes(
    flow: string,
    remaining: number,
    offset: number,
  ): PredictedBeat[][] {
    const sceneAssets = this._port.program.sceneAssets;
    const entry = sceneAssets?.[flow];
    const routes: PredictedBeat[][] = [];
    if (!sceneAssets || !entry) {
      return routes;
    }
    const limit = this._resolver.config.load_distance;
    let flowsVisited = 0;
    const walk = (
      scene: SceneAssets,
      route: PredictedBeat[],
      passed: ReadonlySet<string>,
      left: number,
      start: number,
    ) => {
      let continued = false;
      for (const next of new Set([...scene.loads, ...scene.successors])) {
        const nextEntry = sceneAssets[next];
        if (
          passed.has(next) ||
          !this._port.isSceneLoadPinned(next) ||
          !nextEntry
        ) {
          continue;
        }
        if (flowsVisited >= MAX_PREDICTED_FLOWS) {
          break;
        }
        flowsVisited++;
        continued = true;
        const slice = this.collectSceneSuccessorSlice(
          nextEntry,
          left,
          start,
          limit,
        );
        const through = [...route, ...slice.beats];
        if (slice.rest > 0 && (limit === 0 || slice.covered < limit)) {
          walk(
            nextEntry,
            through,
            new Set([...passed, next]),
            slice.rest,
            start + shownCount(nextEntry.beats),
          );
        } else {
          routes.push(through);
        }
      }
      if (!continued && route.length > 0) {
        routes.push(route);
      }
    };
    walk(entry, [], new Set([flow]), remaining, offset);
    return routes;
  }

  protected resolveWriteAssetsAndControl(
    write: SceneImageWrite,
    assets: string[],
  ): { names: string[]; control: ImageInstruction["control"] } {
    const names = write.hide
      ? []
      : write.image?.length
        ? write.image
        : write.animate
          ? []
          : assets;
    const control: ImageInstruction["control"] = write.hide
      ? "hide"
      : write.animate || names.length === 0
        ? "animate"
        : "show";
    return { names, control };
  }

  effectScale(write: SceneImageWrite, assets: string[]): number {
    const context = this._port.context;
    if (this._effectScales?.context !== context) {
      this._effectScales = { context, byWrite: new Map() };
    }
    const { names, control } = this.resolveWriteAssetsAndControl(write, assets);
    const key = [
      control,
      write.using ?? "",
      (write.with ?? []).join(","),
      names.join("+"),
    ].join("|");
    let scale = this._effectScales.byWrite.get(key);
    if (scale === undefined) {
      scale = this._port.effectScale({
        control,
        ...(names.length ? { assets: names } : {}),
        ...(write.with?.length
          ? { with: write.with.map((name) => ({ name })) }
          : {}),
        ...(write.using ? { using: write.using } : {}),
      });
      this._effectScales.byWrite.set(key, scale);
    }
    return scale;
  }

  drawContent(assets: string[]): DrawAheadPicture["content"] | undefined {
    const context = this._port.context;
    if (this._drawContent?.context !== context) {
      this._drawContent = { context, byNames: new Map() };
    }
    const key = assets.join("+");
    let content = this._drawContent.byNames.get(key);
    if (content === undefined) {
      const made = this._port.predictPicture(assets);
      content =
        made && !made.video && (made.pictures?.length || made.morph)
          ? made
          : null;
      this._drawContent.byNames.set(key, content);
    }
    return content ?? undefined;
  }
}
