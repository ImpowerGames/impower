import { ownEntry } from "../../../core/utils/ownEntry";
import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import {
  type SceneAssets,
  type SceneBeat,
  type SceneImageWrite,
} from "@impower/sparkdown/src/compiler/types";
import { type ImageInstruction } from "../../../core/types/Instruction";
import { type Instructions } from "../../../core/types/Instructions";
import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";
import { type AssetItemResolver, type PredictedMedia } from "../resolve/AssetItemResolver";
import { type AssetItem } from "../types/AssetItem";
import { itemsByLine } from "../utils/itemsByLine";
import {
  loads,
  showsText,
  shownCount,
  shownIndex,
} from "../utils/loadingBeats";
import { drawsOnCanvas } from "../utils/drawsOnCanvas";
import { morphPlaysKey } from "../utils/morphPlaysKey";
import {
  pictureRuns,
  reachable,
  within,
  type PictureBefore,
  type PicturePlace,
  type PictureRun,
  type PredictedBeat,
  type Scope,
} from "../utils/pictureRuns";
import { beatIndexIn, beatOf, lineScope, pastFirstLine, predictedBeats, scenesAhead } from "../utils/predictedBeats";

const MAX_PREDICTED_FLOWS = 16;

export interface PicturePreviewPort {
  readonly program: {
    readonly sceneAssets?: Record<string, SceneAssets>;
  };
  readonly locator: ProgramLocator;
  readonly context: object;
  readonly layerFallback: string | undefined;
  isSceneLoadPinned(flow: string): boolean;
  queuedBeats(): readonly Instructions[];
  shown(target: string): { assets: string[]; at?: string; morph?: string } | undefined;
  showing(): readonly { target: string; content: DrawAheadPicture["content"]; at?: string }[];
  standing(target: string, asset: string): readonly PicturePlace[];
  stylePictures(): readonly { target: string; picture: string; before?: readonly (PictureBefore | undefined)[] }[];
  getFraming(name: string | undefined): { readonly zoom?: number } | undefined;
  effectScale(event: ImageInstruction): number;
  predictPicture(assets: string[], speaker?: string, morph?: string, before?: PictureBefore): DrawAheadPicture["content"] | undefined;
}

export interface PrefetchBatch {
  priority: 1 | 2 | 3;
  items: AssetItem[];
  lines: number[];
}

export class SceneAssetPredictor {
  protected readonly _resolver: AssetItemResolver;

  protected readonly _port: PicturePreviewPort;

  protected _beatIndex?: {
    program: object;
    byFlow: Map<string, Map<ProgramAddress, number>>;
  };

  protected _effectScales?: { context: object; byWrite: Map<string, number> };

  protected _drawContent?: {
    context: object;
    byNames: Map<string, DrawAheadPicture["content"] | null>;
  };

  constructor(resolver: AssetItemResolver, port: PicturePreviewPort) {
    this._resolver = resolver;
    this._port = port;
  }

  resetProgramCache(): void {
    this._beatIndex = undefined;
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
    const scene = ownEntry(program.sceneAssets, flow);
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

  showsLine(instructions: Instructions): boolean {
    return showsText(beatOf(instructions));
  }

  showsNext(flow: string, address: ProgramAddress | null | undefined): boolean {
    const beats = ownEntry(this._port.program.sceneAssets, flow)?.beats ?? [];
    return (
      beats[this.beatIndexFor(flow, address)] !== undefined ||
      this._port.queuedBeats().map(beatOf).some(showsText)
    );
  }

  predictFrom(
    flow: string,
    address: ProgramAddress | null | undefined,
    inclusive: boolean,
    media: PredictedMedia,
    entering = false,
  ): PrefetchBatch[] {
    const queued = this._port.queuedBeats().map(beatOf);
    const at = this.beatIndexFor(flow, address);
    const beats = ownEntry(this._port.program.sceneAssets, flow)?.beats ?? [];
    const read = entering ? pastFirstLine(queued) : queued;
    const here = beats[at];
    const isRead = here !== undefined && here.address !== address && showsText(here) && queued.some(showsText);
    const from = inclusive && !isRead ? at : at + 1;
    const showing = entering && here !== undefined && !queued.some(showsText) && !(from > at && showsText(here));
    const { next, scene, successors } = predictedBeats(
      this._port.program.sceneAssets,
      flow,
      from,
      this._resolver.config.predict_distance,
      read,
      lineScope(beats, at, this._port.locator, address),
      showing,
    );
    const priorities = [1, 2, 3] as const;
    return itemsByLine([next, scene, successors], (beats) =>
      this._resolver.itemsForBeats(beats, media),
    )
      .map((batch, index) => ({ priority: priorities[index]!, ...batch }))
      .filter(({ items }) => items.length > 0);
  }

  drawAheadPictures(
    flow: string,
    entry: SceneAssets,
    address: ProgramAddress | null | undefined,
    previewing = false,
  ): DrawAheadPicture[] {
    const beats = entry.beats;
    const distance = this._resolver.config.predict_distance;
    const reach = distance === 0 ? Number.POSITIVE_INFINITY : distance;
    const fallback = this._port.layerFallback;
    const runs = this.predictRuns(flow, beats, distance, reach, address, fallback);
    for (const { target, picture, before } of this._port.stylePictures()) {
      runs.push({
        target,
        assets: [picture],
        speaker: "",
        before,
        distance: 1,
        scope: [],
        framings: [],
        effects: [],
      });
    }
    const pictures = this.mergeDrawAheadRuns(previewing ? runs.map((run) => ({ ...run, before: undefined })) : runs);
    for (const { target, content, at } of previewing ? this._port.showing() : []) {
      if (!drawsOnCanvas(content)) {
        continue;
      }
      const zoom = Math.max(1, this._port.getFraming(at)?.zoom ?? 1);
      const listed = pictures.find(
        (p) =>
          p.target === target &&
          p.content.background === content.background &&
          morphPlaysKey(p.content) === morphPlaysKey(content),
      );
      if (listed) {
        listed.distance = 1;
        listed.zoom = Math.max(listed.zoom, zoom);
        listed.content = content;
        continue;
      }
      pictures.push({ target, distance: 1, zoom, scale: 1, content });
    }
    return pictures.sort((a, b) => a.distance - b.distance);
  }

  predictRuns(
    flow: string,
    beats: readonly SceneBeat[],
    distance: number,
    reach: number,
    address: ProgramAddress | null | undefined,
    fallback: string | undefined,
  ): PictureRun[] {
    const at = beatIndexIn(beats, this._port.locator, address);
    const scope = lineScope(beats, at, this._port.locator, address);
    const path = beats[at]?.scope ?? [];
    const ahead: PredictedBeat[] = [];
    let counted = 0;
    for (const beat of this._port.queuedBeats().map(beatOf)) {
      if (counted >= reach) {
        break;
      }
      ahead.push({ beat, scope: [], distance: counted + 1, next: counted === 0 });
      if (showsText(beat)) {
        counted += 1;
      }
    }
    for (let i = at + 1; i < beats.length && counted < reach; i++) {
      const beat = beats[i]!;
      const own = beat.scope ?? [];
      if (scope && !reachable(own, scope)) {
        continue;
      }
      const certain = within(path, own);
      ahead.push({ beat, scope: certain ? [] : own, distance: counted + 1, next: certain && counted === 0 });
      if (showsText(beat)) {
        counted += 1;
      }
    }
    const routes =
      distance !== 0 && counted < reach
        ? this.loadedSuccessorRoutes(flow, reach - counted, counted + 1, counted === 0, scope)
        : [];
    if (routes.length === 0) {
      return pictureRuns(ahead, this._port, fallback);
    }
    const runs: PictureRun[] = [];
    for (const route of routes) {
      runs.push(...pictureRuns([...ahead, ...route], this._port, fallback));
    }
    return runs;
  }

  mergeDrawAheadRuns(runs: readonly PictureRun[]): DrawAheadPicture[] {
    const merged = new Map<string, DrawAheadPicture>();
    for (const run of runs) {
      if (run.distance <= 0) {
        continue;
      }
      const contents = (run.before?.length ? run.before : [undefined])
        .map((before) => this.drawContent(run.assets, run.speaker, run.morph, before))
        .filter((content) => content !== undefined);
      if (contents.length === 0) {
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
      for (const content of contents) {
        const key = `${run.target}\n${run.assets.join("+")}\n${content.background}\n${morphPlaysKey(content)}`;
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
    }
    return [...merged.values()].sort((a, b) => a.distance - b.distance);
  }

  protected collectSceneSuccessorSlice(
    nextEntry: SceneAssets,
    left: number,
    start: number,
    limit: number,
    follows: boolean,
  ): { beats: PredictedBeat[]; rest: number; covered: number } {
    const beats: PredictedBeat[] = [];
    const order = shownIndex(nextEntry.beats);
    let rest = left;
    let covered = 0;
    let next = follows;
    for (let j = 0; j < nextEntry.beats.length; j++) {
      const beat = nextEntry.beats[j]!;
      if (rest <= 0 || (limit > 0 && covered >= limit)) {
        break;
      }
      const scope = beat.scope ?? [];
      beats.push({ beat, scope, distance: start + order[j]!, next: next && scope.length === 0 });
      if (loads(beat)) {
        covered += 1;
      }
      if (showsText(beat)) {
        rest -= 1;
        next = false;
      }
    }
    return { beats, rest, covered };
  }

  loadedSuccessorRoutes(
    flow: string,
    remaining: number,
    offset: number,
    follows = false,
    scope?: Scope,
  ): PredictedBeat[][] {
    const sceneAssets = this._port.program.sceneAssets;
    const entry = ownEntry(sceneAssets, flow);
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
      follows: boolean,
      from?: Scope,
    ) => {
      let continued = false;
      const ways = new Set(scenesAhead(scene, from));
      const followers = [...ways].filter((name) => scene.successors.includes(name));
      for (const next of ways) {
        const nextEntry = ownEntry(sceneAssets, next);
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
        const only = follows && followers.length === 1 && followers[0] === next;
        const slice = this.collectSceneSuccessorSlice(
          nextEntry,
          left,
          start,
          limit,
          only,
        );
        const through = [...route, ...slice.beats];
        if (slice.rest > 0 && (limit === 0 || slice.covered < limit)) {
          walk(
            nextEntry,
            through,
            new Set([...passed, next]),
            slice.rest,
            start + shownCount(nextEntry.beats),
            only && shownCount(nextEntry.beats) === 0,
          );
        } else {
          routes.push(through);
        }
      }
      if (!continued && route.length > 0) {
        routes.push(route);
      }
    };
    walk(entry, [], new Set([flow]), remaining, offset, follows, scope);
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

  protected drawable(
    made: DrawAheadPicture["content"] | undefined,
  ): DrawAheadPicture["content"] | undefined {
    return made && !made.video && (drawsOnCanvas(made) || made.srcs.length > 0) ? made : undefined;
  }

  drawContent(
    assets: string[],
    speaker?: string,
    morph?: string,
    before?: PictureBefore,
  ): DrawAheadPicture["content"] | undefined {
    const context = this._port.context;
    if (this._drawContent?.context !== context) {
      this._drawContent = { context, byNames: new Map() };
    }
    if (before) {
      return this.drawable(this._port.predictPicture(assets, speaker, morph, before));
    }
    const key = `${assets.join("+")}\n${speaker}\n${morph}`;
    let content = this._drawContent.byNames.get(key);
    if (content === undefined) {
      content = this.drawable(this._port.predictPicture(assets, speaker, morph)) ?? null;
      this._drawContent.byNames.set(key, content);
    }
    return content ?? undefined;
  }
}
