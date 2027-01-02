import { ownEntry } from "../../../core/utils/ownEntry";
import { type LineBeat } from "../utils/loadingBeats";
import { type Instructions } from "../../../core/types/Instructions";
import { getTimeValue } from "../../../core/utils/getTimeValue";
import { type LoadAudioPlayerParams } from "../../audio/types/LoadAudioPlayerParams";
import {
  assetItemKey,
  type AssetItem,
  type FontAssetItem,
} from "../types/AssetItem";
import { type AssetsConfig } from "../types/AssetsBuiltins";

export interface AssetVideoEntry {
  readonly src?: unknown;
}

export interface AssetFontEntry {
  readonly src?: unknown;
  readonly font_family?: unknown;
  readonly font_weight?: string | number;
  readonly font_style?: string;
  readonly font_stretch?: string;
  readonly font_display?: string;
  readonly unicode_range?: string;
}

export interface PredictedMedia {
  readonly audio: boolean;
  readonly video: boolean;
}

export interface AssetCatalogPort {
  getImageSrcsByName(
    name: string,
  ): readonly (string | null | undefined)[] | null | undefined;
  layeredImageFiles(name: string): unknown;
  getFontNamesForLayout(layoutName: string): string[];
  layoutsShownWith(layoutName: string): string[];
  clearedPictureNames(
    instructions: Pick<Instructions, "image" | "extended">,
    playing?: boolean,
  ): string[];
  resolveAudioLoadParams(
    channel: string,
    names: string[],
  ): LoadAudioPlayerParams[];
  readonly videos: Record<string, AssetVideoEntry | undefined> | undefined;
  readonly fonts: Record<string, AssetFontEntry | undefined> | undefined;
  readonly rawAssetsConfig:
    | Partial<Record<keyof AssetsConfig, unknown>>
    | undefined;
}

export function parseAssetsConfig(
  raw?: Partial<Record<keyof AssetsConfig, unknown>>,
): AssetsConfig {
  const values = raw ?? {};
  const count = (key: keyof AssetsConfig): number => {
    const v = values[key];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
  };
  const seconds = (key: keyof AssetsConfig): number => {
    const v = values[key];
    const parsed =
      typeof v === "number" || typeof v === "string"
        ? getTimeValue(v)
        : undefined;
    return parsed != null && Number.isFinite(parsed) && parsed >= 0
      ? parsed
      : 0;
  };
  const transition = values["loading_transition"];
  return {
    predict_distance: count("predict_distance"),
    predict_cache_size: count("predict_cache_size"),
    load_cache_size: count("load_cache_size"),
    trim_layers: values["trim_layers"] !== false,
    load_distance: count("load_distance"),
    beat_timeout: seconds("beat_timeout"),
    load_timeout: seconds("load_timeout"),
    loading_min: seconds("loading_min"),
    loading_transition:
      typeof transition === "string" && transition ? transition : undefined,
  };
}

export function appendResolvedImageSrcs(
  srcs: readonly (string | null | undefined)[],
  layer: boolean,
  seen: Set<string>,
  items: AssetItem[],
): void {
  for (const src of srcs) {
    if (typeof src !== "string" || !src || src.startsWith("data:")) {
      continue;
    }
    if (!seen.has(src)) {
      seen.add(src);
      items.push(
        layer ? { kind: "image", src, layer } : { kind: "image", src },
      );
    } else if (layer) {
      const index = items.findIndex(
        (item) => item.kind === "image" && item.src === src,
      );
      if (index >= 0) {
        items[index] = { kind: "image", src, layer };
      }
    }
  }
}

export function resolvedAudioItems(
  resolved: Iterable<LoadAudioPlayerParams>,
): AssetItem[] {
  const items: AssetItem[] = [];
  const seen = new Set<string>();
  for (const params of resolved) {
    if (params.synth || !params.src || seen.has(params.key)) {
      continue;
    }
    seen.add(params.key);
    items.push({ kind: "audio", params });
  }
  return items;
}

function buildFontAssetItem(
  fontName: string,
  font: AssetFontEntry | undefined,
): FontAssetItem | null {
  const src = font?.src;
  const family = font?.font_family || fontName;
  if (typeof src !== "string" || !src || typeof family !== "string") {
    return null;
  }
  return {
    kind: "font",
    src,
    family,
    weight: font?.font_weight ? String(font.font_weight) : undefined,
    style: font?.font_style || undefined,
    stretch: font?.font_stretch || undefined,
    display: font?.font_display || undefined,
    unicodeRange: font?.unicode_range || undefined,
  };
}

export class AssetItemResolver {
  protected readonly _port: AssetCatalogPort;

  protected readonly _fontNamesByLayout = new Map<string, string[]>();

  constructor(port: AssetCatalogPort) {
    this._port = port;
  }

  get config(): AssetsConfig {
    return parseAssetsConfig(this._port.rawAssetsConfig);
  }

  clearFontCache(): void {
    this._fontNamesByLayout.clear();
  }

  resolveImageItems(names: Iterable<string>): AssetItem[] {
    const items: AssetItem[] = [];
    const seen = new Set<string>();
    const videos = this._port.videos;
    for (const name of names) {
      if (!name || name === "none") {
        continue;
      }
      const srcs = this._port.getImageSrcsByName(name);
      if (srcs) {
        const layer = this._port.layeredImageFiles(name) !== undefined;
        appendResolvedImageSrcs(srcs, layer, seen, items);
        continue;
      }
      const src = ownEntry(videos, name)?.src;
      if (typeof src === "string" && src && !seen.has(src)) {
        seen.add(src);
        items.push({ kind: "video", src });
      }
    }
    return items;
  }

  resolveAudioItems(names: Iterable<string>): AssetItem[] {
    const list = [...names].filter((n) => n && n !== "none");
    return list.length === 0
      ? []
      : resolvedAudioItems(this._port.resolveAudioLoadParams("sound", list));
  }

  resolveFontItems(layoutNames: Iterable<string>): AssetItem[] {
    const items: AssetItem[] = [];
    const seen = new Set<string>();
    const fonts = this._port.fonts;
    if (!fonts) {
      return items;
    }
    for (const layoutName of layoutNames) {
      let fontNames = this._fontNamesByLayout.get(layoutName);
      if (!fontNames) {
        fontNames = this._port.getFontNamesForLayout(layoutName);
        this._fontNamesByLayout.set(layoutName, fontNames);
      }
      for (const fontName of fontNames) {
        const item = buildFontAssetItem(fontName, ownEntry(fonts, fontName));
        if (!item) {
          continue;
        }
        const key = assetItemKey(item);
        if (!seen.has(key)) {
          seen.add(key);
          items.push(item);
        }
      }
    }
    return items;
  }

  itemsForBeats(beats: Iterable<LineBeat>, media: PredictedMedia): AssetItem[] {
    const images: string[] = [];
    const layouts: string[] = [];
    const audios: string[] = [];
    for (const beat of beats) {
      if (beat.image) {
        images.push(...beat.image);
      }
      if (beat.layouts) {
        layouts.push(...beat.layouts.flatMap((name) => this._port.layoutsShownWith(name)));
      }
      if (beat.audio) {
        audios.push(...beat.audio);
      }
    }
    const items = [
      ...this.resolveImageItems(images),
      ...this.resolveFontItems(layouts),
      ...(media.audio ? this.resolveAudioItems(audios) : []),
    ];
    const seen = new Set<string>();
    return items.filter((item) => {
      if (!media.video && item.kind === "video") {
        return false;
      }
      const key = assetItemKey(item);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  imageNamesOf(instructions: Instructions, timed: boolean, playing = false): string[] {
    const names: string[] = [...this._port.clearedPictureNames(instructions, playing)];
    for (const events of Object.values(instructions.image ?? {})) {
      for (const event of events) {
        if (event.control !== "hide" && event.assets?.length) {
          names.push(...event.assets);
        }
      }
    }
    if (timed) {
      for (const cutscene of instructions.cutscene ?? []) {
        names.push(cutscene.name);
      }
    }
    return names;
  }
}
