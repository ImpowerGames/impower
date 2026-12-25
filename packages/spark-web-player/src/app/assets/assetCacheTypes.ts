import { type LoadAudioPlayerParams } from "../../../../spark-engine/src/game/modules/audio/types/LoadAudioPlayerParams";
import { type PaintedBox, type TrimmedLayer } from "../morph/layerTrim";
import { type PictureFileTraits } from "../morph/pictureFileTraits";

export interface ImageTarget {
  src: string;
  onload: ((this: any, ev: any) => any) | null;
  onerror: ((this: any, ev: any) => any) | null;
  naturalWidth?: number;
  naturalHeight?: number;
  decode?: () => Promise<void>;
}

export interface ResidentPicture extends PictureFileTraits {
  image: ImageTarget | TrimmedLayer["image"];
  width: number;
  height: number;
  box?: PaintedBox;
}

export interface LayerFile extends PictureFileTraits {
  trimmed?: TrimmedLayer;
}

export interface FontFaceLike {
  family: string;
  load?: () => Promise<unknown>;
}

export interface FontDescriptors {
  weight?: string;
  style?: string;
  stretch?: string;
  display?: string;
  unicodeRange?: string;
}

export interface WarmHandle {
  remove(): void;
}

export interface AssetCacheDeps {
  createImage: () => ImageTarget;
  warmImage?: (src: string) => WarmHandle | undefined;
  decodeAudio?: (params: LoadAudioPlayerParams) => Promise<AudioBuffer | null>;
  fetchBytes?: (src: string) => Promise<{ bytes: ArrayBuffer; type: string }>;
  inspectImage?: (src: string, trim: boolean) => Promise<LayerFile | undefined>;
  createFontFace?: (
    family: string,
    source: ArrayBuffer,
    descriptors: FontDescriptors,
  ) => FontFaceLike;
  fonts?: { add(face: FontFaceLike): unknown; delete(face: FontFaceLike): unknown };
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  now?: () => number;
}

export interface DrawnAhead {
  bytes: number;
  rank: number;
  shown: boolean;
}

export interface DrawingPool {
  listedAfter?: number;
  keptAhead(): DrawnAhead[];
  makeRoom(): boolean;
}

export interface AssetCacheOptions {
  maxConcurrent?: number;
  expressSlots?: number;
  predictBytes?: number;
  loadBytes?: number;
  trimLayers?: boolean;
  decodeTimeoutMs?: number;
  loadTimeoutMs?: number;
}
