import { ownEntry } from "../../../core/utils/ownEntry";
import { fileNameOfUri } from "@impower/sparkdown/src/attributes/filePath";
import {
  resolveImageAttributes,
  resolveImageReference,
  sortFilteredName,
  linePick,
  type ImageLayer,
} from "@impower/sparkdown/src/compiler/syntax";
import { readMorphReplay } from "@impower/sparkdown/src/compiler/morph";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { cssList } from "@impower/sparkdown/src/morph/cssList";
import { resolvePictureLook, shownImageLayers, type PictureLook } from "@impower/sparkdown/src/morph/look";
import { morphPoseAt, morphRestPose } from "@impower/sparkdown/src/morph/recipe";
import { MorphTimeline, morphRandom } from "@impower/sparkdown/src/morph/timeline";
import type { MorphRecipe, MorphTiming } from "@impower/sparkdown/src/morph/types";
import type { GameContext } from "../../../core/types/GameContext";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { LayeredPicture, PictureFraming, PictureTravel } from "../classes/messages/WriteImageMessage";
import { default_morph } from "../constructors/default_morph";
import type { Image } from "../types/Image";
import type { UIBuiltins } from "../types/UIBuiltins";
import { isImageFile, isLayeredImage, isPictureFile, isVectorFile } from "../utils/imageFiles";
import { timingFunction } from "../utils/lineAnimations";
import { imageUrl, themeVariables } from "./themeVariables";

export type UIContext = GameContext<UIBuiltins>;

export type ImagePick = string | ((layer: ImageLayer) => string | undefined);

export interface ShownPicture {
  asset: string;
  pick?: ImagePick;
}

export interface PictureResolverPort {
  context(): UIContext | undefined;
  morphs(): SparkProgram["morphs"];
  noteSources(name: string, srcs: readonly string[] | null): void;
}

const isLiteral = (value: string): boolean => value.at(0) === '"' && value.at(-1) === '"';

const nameOf = (value: unknown): string | undefined =>
  typeof value === "string"
    ? value
    : value != null && typeof value === "object" && "$name" in value && typeof value.$name === "string"
      ? value.$name
      : undefined;

export function pictureFileName(file: { src: string; uri?: string; name?: string }): string {
  if (file.uri !== undefined) return fileNameOfUri(file.uri) || (file.name ?? "");
  const path = file.src;
  const leaf = path.slice(path.lastIndexOf("/") + 1).split(/[?#]/)[0] ?? "";
  const name = file.name ?? "";
  try {
    return decodeURIComponent(leaf) || name;
  } catch {
    return leaf || name;
  }
}

function startLayers(start: readonly { src: string }[], end: readonly { src: string }[]): number[] {
  const layers: number[] = [];
  let free = 0;
  const fill = (upTo: number, count: number) => {
    const last = upTo > free ? upTo - 1 : Math.min(upTo, end.length - 1);
    for (let k = 0; k < count; k++) layers.push(Math.min(free + k, last));
  };
  let unplaced = 0;
  for (const { src } of start) {
    const kept = end.findIndex((layer, index) => index >= free && layer.src === src);
    if (kept < 0) {
      unplaced += 1;
      continue;
    }
    fill(kept, unplaced);
    unplaced = 0;
    layers.push(kept);
    free = kept + 1;
  }
  fill(end.length, unplaced);
  return layers;
}

export class PictureResolver {
  protected _pictureLooks?: Map<string, PictureLook>;

  protected _pictureLookDepth = 0;

  protected _pickFunctions?: Map<ImagePick, number>;

  constructor(protected readonly _port: PictureResolverPort) {}

  protected get context(): UIContext {
    return this._port.context()!;
  }

  getImageAssets(type: string, name: string, poseOf?: (recipe: MorphRecipe) => Record<string, string>, pick?: ImagePick, from?: ShownPicture): Image[] {
    const imageName = sortFilteredName(name);
    const look = this.pictureLook(type, name, pick, from);
    const layers = !look
      ? []
      : !poseOf || poseOf === morphRestPose
        ? look.rest
        : shownImageLayers(this.context, this._port.morphs(), look.struct, poseOf, pick);
    return layers.map((layer) => ({ $type: "image", $name: imageName, src: layer.src }));
  }

  beginPictureLooks() {
    if (this._pictureLookDepth++ === 0) {
      this._pictureLooks = new Map();
      this._pickFunctions = new Map();
    }
  }

  endPictureLooks() {
    if (this._pictureLookDepth > 0 && --this._pictureLookDepth === 0) {
      this._pictureLooks = undefined;
      this._pickFunctions = undefined;
    }
  }

  withPictureLooks<T>(resolve: () => T): T {
    this.beginPictureLooks();
    try {
      return resolve();
    } finally {
      this.endPictureLooks();
    }
  }

  protected pickKey(pick: ImagePick | undefined): string | number | null {
    if (pick === undefined) {
      return null;
    }
    if (typeof pick === "string") {
      return pick;
    }
    const functions = this._pickFunctions;
    if (!functions) {
      return -1;
    }
    let id = functions.get(pick);
    if (id === undefined) {
      id = functions.size;
      functions.set(pick, id);
    }
    return id;
  }

  pictureLook(type: string, name: string, pick?: ImagePick, from?: ShownPicture): PictureLook | undefined {
    const imageName = sortFilteredName(name);
    const key = JSON.stringify([type, imageName, this.pickKey(pick), from === undefined ? null : [sortFilteredName(from.asset), this.pickKey(from.pick)]]);
    const cached = this._pictureLooks?.get(key);
    if (cached) {
      return cached;
    }
    const image = resolveImageReference(this.context, { $type: type, $name: imageName });
    if (!image) {
      return undefined;
    }
    const before = from === undefined ? undefined : resolveImageReference(this.context, { $type: "", $name: sortFilteredName(from.asset) });
    const look = resolvePictureLook(this.context, this._port.morphs(), image, {
      ...(pick === undefined ? {} : { pick }),
      ...(before ? { from: { struct: before, ...(from!.pick === undefined ? {} : { pick: from!.pick }) }, startPose: this.changeStartPose } : {}),
    });
    this._pictureLooks?.set(key, look);
    return look;
  }

  protected changeStartPose = (recipe: MorphRecipe): Record<string, string> => {
    const timing = this.morphTiming(recipe.name);
    if (timing.trigger !== "change") {
      return morphRestPose(recipe);
    }
    const head = new MorphTimeline(timing, morphRandom(recipe.name)).at(0);
    return morphPoseAt(recipe, "offset" in head ? head.offset : 0);
  };

  morphTiming(morph: string): MorphTiming {
    const written = ownEntry(this.context?.morph, morph);
    return {
      ...default_morph().timing,
      ...(written?.timing ?? {}),
      replay: readMorphReplay(written?.replay),
    } as MorphTiming;
  }

  getFraming(name: string | undefined): PictureFraming | undefined {
    const framing = name ? ownEntry(this.context?.framing, name) : undefined;
    if (!framing) {
      return undefined;
    }
    const fraction = (value: string | number | undefined) => {
      const parsed = typeof value === "string" && value.trim().endsWith("%") ? Number.parseFloat(value) / 100 : Number.NaN;
      return Number.isFinite(parsed) ? parsed : 0.5;
    };
    const x = fraction(framing.x);
    const y = fraction(framing.y);
    const zoom = typeof framing.zoom === "number" && framing.zoom > 0 ? framing.zoom : 1;
    return x === 0.5 && y === 0.5 && zoom === 1 ? undefined : { x, y, zoom };
  }

  imagePick(event: ImageInstruction, asset: string): ImagePick | undefined {
    const context = this.context;
    if (event.speaker === undefined || !context || isLiteral(asset)) {
      return event.morph;
    }
    const imageName = sortFilteredName(asset);
    const speaker = event.speaker || undefined;
    const decide = (layer: ImageLayer) => linePick(context, imageName, layer, event.morph, speaker);
    const picks = this.pictureLook("", asset, decide)?.decisions ?? [];
    if (picks.every((pick) => pick === event.morph)) {
      return event.morph;
    }
    return picks.every((pick) => pick === picks[0]) ? picks[0] : decide;
  }

  protected pictureRoot(asset: string): unknown {
    if (isLiteral(asset)) {
      return undefined;
    }
    const image = resolveImageReference(this.context, { $type: "", $name: sortFilteredName(asset) });
    return image ? resolveImageAttributes(this.context, image, { visibility: false }).image : undefined;
  }

  layeredImageFiles(name: string, pick?: ImagePick): ImageLayer[] | undefined {
    const layers = this.pictureLook("", name, pick)?.rest ?? [];
    return isLayeredImage(layers) ? layers : undefined;
  }

  protected rasterImageFiles(name: string, pick?: ImagePick): ImageLayer[] | undefined {
    const layers = this.pictureLook("", name, pick)?.rest ?? [];
    return layers.length > 0 && layers.every(isImageFile) ? layers : undefined;
  }

  vectorImageFiles(name: string, pick?: ImagePick): ImageLayer[] | undefined {
    const layers = this.pictureLook("", name, pick)?.rest ?? [];
    return layers.length > 0 && layers.every(isPictureFile) && layers.some(isVectorFile) ? layers : undefined;
  }

  pairedPictures(assets: string[], shown: readonly ShownPicture[]): (ShownPicture | undefined)[] {
    const unpaired = this._port.morphs()?.change ? shown.map((before) => ({ before, root: this.pictureRoot(before.asset) })) : [];
    return assets.map((asset) => {
      const root = unpaired.length > 0 ? this.pictureRoot(asset) : undefined;
      const at = root === undefined ? -1 : unpaired.findIndex((old) => old.root === root);
      return at < 0 ? undefined : unpaired.splice(at, 1)[0]!.before;
    });
  }

  getLayeredPictures(assets: string[], pickOf: (asset: string) => ImagePick | undefined, shown: readonly ShownPicture[] = []): LayeredPicture[] {
    const pictures: LayeredPicture[] = [];
    const froms = this.pairedPictures(assets, shown);
    let next = 0;
    for (const [index, asset] of assets.entries()) {
      const first = next;
      const pick = pickOf(asset);
      const count = cssList(this.getBackgroundImageFromString(asset, undefined, pick)).length;
      next += count;
      if (isLiteral(asset)) {
        continue;
      }
      const vector = this.vectorImageFiles(asset, pick);
      const layers = vector ?? this.rasterImageFiles(asset, pick);
      if (!layers || layers.length !== count) {
        continue;
      }
      const from = froms[index];
      const start = from ? this.pictureLook("", asset, pick, from)?.start : undefined;
      const starts = !!start && (start.length !== layers.length || start.some((layer, at) => layer.src !== layers[at]!.src));
      if (!vector && layers.length === 1 && !starts) {
        continue;
      }
      const placed = starts && start.length !== layers.length ? startLayers(start, layers) : undefined;
      const fileOf = (layer: ImageLayer) => ({
        src: layer.src,
        name: pictureFileName({ src: layer.src, ...(layer.uri ? { uri: layer.uri } : {}), name: layer.struct?.$name }),
      });
      pictures.push({
        layer: first,
        span: count,
        name: sortFilteredName(asset),
        files: layers.map(fileOf),
        ...(vector ? { vector: true as const } : {}),
        ...(starts ? { start: start.map((layer, at) => ({ ...fileOf(layer), ...(placed ? { layer: placed[at]! } : {}) })) } : {}),
      });
    }
    return pictures;
  }

  getImageSrcsByName(name: string) {
    const assets = this.getImageAssets("", name);
    const srcs = assets.length ? assets.map((asset) => asset.src) : null;
    this._port.noteSources(name, srcs);
    return srcs;
  }

  getImageSrcsFromValue(value: unknown): string[] | null | undefined {
    const name = nameOf(value);
    return name === undefined ? undefined : this.getImageSrcsByName(name);
  }

  getVideoSrcByName(name: string): string | undefined {
    if (this.getImageSrcsByName(name)) {
      return undefined;
    }
    const src = ownEntry<any>((this.context as Record<string, any>)?.["video"], name)?.src;
    return typeof src === "string" && src ? src : undefined;
  }

  getMovieMixer(): { mixer: string; mixerGain: number } {
    const context = this.context as Record<string, any> | undefined;
    const named = context?.["channel"]?.["movie"]?.mixer;
    const mixer =
      (typeof named === "string" ? named : named?.$name) || "movie";
    const gain = ownEntry<any>(context?.["mixer"], mixer)?.gain;
    return { mixer, mixerGain: typeof gain === "number" ? gain : 1 };
  }

  getBackgroundImageFromLiteral(value: string) {
    if (value === "none" || value.includes("(")) {
      return value;
    }
    return `linear-gradient(${value})`;
  }

  getImageUrlsFromBackground(background: string): string[] {
    return cssList(background).flatMap((layer) => {
      const url = layer.trim().match(/^url\(\s*(['"]?)(.*?)\1\s*\)$/s)?.[2];
      return url ? [url] : [];
    });
  }

  getBackgroundImageFromString(value: string, poseOf?: (recipe: MorphRecipe) => Record<string, string>, pick?: ImagePick, from?: ShownPicture) {
    if (isLiteral(value)) {
      const literalStringValue = value.slice(1, -1);
      return this.getBackgroundImageFromLiteral(literalStringValue);
    }
    const named = this.pictureLook("", value, pick, from) !== undefined;
    const posed = named && (poseOf || pick !== undefined) ? this.getImageAssets("", value, poseOf, pick, from).map((asset) => asset.src) : undefined;
    const srcs = posed ?? this.getImageSrcsByName(value);
    if (srcs?.length) {
      return srcs
        .map((src) => imageUrl(src))
        .reverse()
        .join(", ");
    }
    return named ? "none" : this.getBackgroundImageFromLiteral(value);
  }

  getBackgroundImageFromPicture(name: string): string {
    return this.pictureLook("", name) ? this.getBackgroundImageFromString(name) : "none";
  }

  getBackgroundImageFromValue(value: unknown): string | undefined {
    const name = nameOf(value);
    if (name === undefined || (typeof value !== "string" && !this.pictureLook("", name))) {
      return undefined;
    }
    return this.getBackgroundImageFromString(name);
  }

  getTravelTiming(
    event: { after?: number; over?: number; ease?: string },
    instant: boolean,
  ): PictureTravel["timing"] {
    const easeDefinition = event.ease ? ownEntry(this.context?.ease, event.ease) : null;
    return {
      delay: instant ? "0s" : `${event.after ?? 0}s`,
      duration: instant ? "0s" : `${event.over ?? 0}s`,
      easing: easeDefinition != null ? timingFunction(easeDefinition) : "ease",
    };
  }

  themeVariables(): Record<string, string> {
    return themeVariables(this.context, (name) => this.getImageAssets("image", name).map((asset) => asset.src));
  }
}
