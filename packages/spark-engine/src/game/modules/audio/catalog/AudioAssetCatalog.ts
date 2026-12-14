import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { AudioBuiltins } from "../types/AudioBuiltins";
import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";
import type { Synth } from "../types/Synth";
import type { Tone } from "../types/Tone";
import { parseTones } from "../utils/parseTones";

export const isSynth = (asset: object, type: string): boolean =>
  ("$type" in asset && asset.$type === "synth") ||
  type === "synth" ||
  "shape" in asset;

export interface AudioCatalogPort {
  getMixerName(channel: string | undefined): string;
  getMixerGain(mixer: string): number;
  getCues(syncedTo: string): number[] | undefined;
  getAudioData(channel: string, key: string): LoadAudioPlayerParams[];
  getAllAudioData(channel: string, keys: string[]): LoadAudioPlayerParams[];
}

export interface AudioCatalogHooks {
  getData?: (channel: string, asset: unknown, suffix: string) => LoadAudioPlayerParams | null;
  parseTones?: (key: string) => Tone[];
}

export class AudioAssetCatalog implements AudioCatalogPort {
  private readonly _getContext: () => Partial<AudioBuiltins> | undefined;
  private readonly _hooks?: AudioCatalogHooks;

  constructor(
    getContext: () => Partial<AudioBuiltins> | undefined,
    hooks?: AudioCatalogHooks,
  ) {
    this._getContext = getContext;
    this._hooks = hooks;
  }

  getMixerName(channel: string | undefined): string {
    const context = this._getContext();
    const mixer = channel ? ownEntry(context?.channel, channel)?.mixer : undefined;
    const mixerName = (typeof mixer === "string" ? mixer : mixer?.$name) || "";
    return mixerName || channel || "";
  }

  getMixerGain(mixer: string): number {
    return ownEntry(this._getContext()?.mixer, mixer)?.gain ?? 1;
  }

  getCues(syncedTo: string): number[] | undefined {
    const [syncedToType, syncedToName] = syncedTo?.split(".") || [];
    if (syncedToType && syncedToName) {
      const entry = getContextEntry(this._getContext(), syncedToType, syncedToName);
      if (entry && "cues" in entry && Array.isArray(entry.cues)) {
        return entry.cues as number[];
      }
    }
    return undefined;
  }

  parseTones(key: string): Tone[] {
    const indexOfFirstSeparator = key.indexOf("~");
    const suffix =
      indexOfFirstSeparator >= 0 ? key.slice(indexOfFirstSeparator + 1) : "";
    if (suffix) {
      return parseTones(suffix, "~");
    }
    return [];
  }

  private populateResolvedAsset(
    d: LoadAudioPlayerParams,
    resolvedAsset: object,
  ): void {
    if ("src" in resolvedAsset && typeof resolvedAsset.src === "string") {
      d.src = resolvedAsset.src;
    }
    if ("volume" in resolvedAsset && typeof resolvedAsset.volume === "number") {
      d.volume = resolvedAsset.volume;
    }
    if (
      "cues" in resolvedAsset &&
      Array.isArray(resolvedAsset.cues) &&
      resolvedAsset.cues.length > 0
    ) {
      d.syncedTo = `${d.type}.${d.name}`;
      d.cues = resolvedAsset.cues as number[];
    }
    if ("loop" in resolvedAsset && typeof resolvedAsset.loop === "boolean") {
      d.loop = resolvedAsset.loop;
    }
    if ("loop_start" in resolvedAsset) {
      d.loopStart = resolvedAsset.loop_start as number | undefined;
    }
    if ("loop_end" in resolvedAsset) {
      d.loopEnd = resolvedAsset.loop_end as number | undefined;
    }
    if (isSynth(resolvedAsset, d.type ?? "")) {
      d.synth = resolvedAsset as unknown as Synth;
    }
    d.tones = this._hooks?.parseTones ? this._hooks.parseTones(d.key) : this.parseTones(d.key);
  }

  private resolveData(channel: string, asset: unknown, suffix: string): LoadAudioPlayerParams | null {
    return this._hooks?.getData
      ? this._hooks.getData(channel, asset, suffix)
      : this.getData(channel, asset, suffix);
  }

  getData(
    channel: string,
    asset: unknown,
    suffix: string,
  ): LoadAudioPlayerParams | null {
    if (!asset) {
      return null;
    }
    const d: LoadAudioPlayerParams = {
      channel,
      key: "",
      type: "audio",
      name: "",
      volume: 1,
    };
    if (typeof asset === "string") {
      d.type = "audio";
      d.name = asset;
    } else if (typeof asset === "object") {
      if (
        "$type" in asset &&
        typeof asset.$type === "string" &&
        asset.$type
      ) {
        d.type = asset.$type;
      }
      if (
        "$name" in asset &&
        typeof asset.$name === "string" &&
        asset.$name
      ) {
        d.name = asset.$name;
      }
    }
    d.key = `${d.type}.${d.name}${suffix}`;
    if (d.name) {
      const resolvedAsset = getContextEntry(
        this._getContext(),
        d.type!,
        d.name,
      );
      if (resolvedAsset) {
        this.populateResolvedAsset(d, resolvedAsset);
      }
    }
    return d;
  }

  private resolveLayeredAssets(
    channel: string,
    compiled: Record<string, unknown>,
    suffix: string,
  ): LoadAudioPlayerParams[] {
    const assets = compiled["assets"] as unknown[];
    const cues = compiled["cues"];
    const hasCues = Array.isArray(cues) && cues.length > 0;
    const dataArray: LoadAudioPlayerParams[] = [];
    for (const asset of assets) {
      const d = this.resolveData(channel, asset, suffix);
      if (d) {
        if (hasCues && !d.cues) {
          d.syncedTo = `${String(compiled["$type"])}.${String(compiled["$name"])}`;
          d.cues = cues as number[];
        }
        dataArray.push(d);
      }
    }
    return dataArray;
  }

  getAudioData(channel: string, key: string): LoadAudioPlayerParams[] {
    const indexOfFirstSeparator = key.indexOf("~");
    const asset =
      indexOfFirstSeparator >= 0 ? key.slice(0, indexOfFirstSeparator) : key;
    const suffix =
      indexOfFirstSeparator >= 0 ? key.slice(indexOfFirstSeparator) : "";
    const [type, name] = asset.includes(".") ? asset.split(".") : ["", asset];
    if (!name) {
      return [];
    }
    const context = this._getContext();
    const compiled = type
      ? getContextEntry(context, type, name)
      : getContextEntry(context, "audio", name) ||
        getContextEntry(context, "layered_audio", name) ||
        getContextEntry(context, "synth", name);
    if (!compiled || typeof compiled !== "object") {
      return [];
    }
    if (Array.isArray(compiled)) {
      const dataArray: LoadAudioPlayerParams[] = [];
      for (const item of compiled) {
        const d = this.resolveData(channel, item, suffix);
        if (d) {
          dataArray.push(d);
        }
      }
      return dataArray;
    }
    if ("assets" in compiled && Array.isArray(compiled["assets"])) {
      return this.resolveLayeredAssets(channel, compiled, suffix);
    }
    const d = this.resolveData(channel, compiled, suffix);
    return d ? [d] : [];
  }

  getAllAudioData(channel: string, keys: string[]): LoadAudioPlayerParams[] {
    return keys.flatMap((n) => this.getAudioData(channel, n));
  }

  resolveLoadParams(channel: string, names: string[]): LoadAudioPlayerParams[] {
    return this.getAllAudioData(channel, names);
  }
}
