import type { LayeredPicture } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { ImageSliceSpec } from "../../../../sparkle-style-transformer/src/utils/imageSlice";
import type { PictureBitmap } from "./MorphPlayback";
import type { SvgLayerSource } from "./svgLayerFile";

export interface RasterWant {
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
}

export interface SliceSourceGeometry {
  srcBox: { width: number; height: number };
  intrinsicCss?: { width: number; height: number };
}

export interface DepartureSource {
  source: SvgLayerSource;
  byText: boolean;
  natural: { width: number; height: number };
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  sliceGeometry?: SliceSourceGeometry;
}

export interface DepartingFrame {
  image: HTMLCanvasElement;
  width: number;
  height: number;
  generation: number;
}

export interface DeparturePart {
  source?: DepartureSource;
  file?: { src: string; bitmap?: PictureBitmap };
  image?: CanvasImageSource;
  release?: () => void;
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  sliceGeometry?: SliceSourceGeometry;
  generation: number;
  busy?: boolean;
  refused?: string;
}

export interface Departure {
  parts: DeparturePart[];
  frame?: DepartingFrame;
}

interface ShownRaster {
  image: CanvasImageSource;
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  stretched?: boolean;
}

export interface ReslicedPiece extends Omit<ShownRaster, "sliceKey"> {
  srcGeometry?: SliceSourceGeometry;
  bitmap: PictureBitmap;
  want: RasterWant;
}

export type PieceName = number | string;

export function departuresFromStart(picture: LayeredPicture, from: number, to: number): [number, Departure][] {
  const start = picture.start;
  if (!start) return [];
  const departs: [number, Departure][] = [];
  for (let index = Math.max(0, from); index < Math.min(picture.span, to); index++) {
    const files = start.filter((file, at) => (file.layer ?? at) === index);
    if (files.length === 1 && files[0]!.src === picture.files[index]?.src) continue;
    departs.push([index, { parts: files.map((file) => ({ file: { src: file.src }, width: 0, height: 0, generation: 0 })) }]);
  }
  return departs;
}

export function drawsAsRaster(bitmap: PictureBitmap): boolean {
  return !bitmap.animated && !bitmap.profile && !bitmap.unread && !bitmap.unsized && bitmap.styled === undefined;
}

export class StillPieces {
  readonly drawn: string[] = [];

  readonly sources = new Map<PieceName, PictureBitmap>();

  readonly sizes = new Map<PieceName, { width: number; height: number }>();

  readonly reslices = new Map<PieceName, ReslicedPiece>();

  protected readonly _departing = new Map<number, string[]>();

  namesOf(layer: number): PieceName[] {
    return this._departing.get(layer) ?? [layer];
  }

  show(piece: PieceName, bitmap: PictureBitmap, want: RasterWant, shown: ShownRaster, srcGeometry?: SliceSourceGeometry) {
    this.sources.set(piece, {
      ...bitmap,
      image: shown.image,
      box: undefined,
      ...(shown.sliceKey ? { vector: undefined } : {}),
    });
    this.sizes.set(piece, shown);
    if (want.slice && (shown.sliceKey ?? "") !== (want.sliceKey ?? "")) {
      this.reslices.set(piece, {
        image: shown.image,
        width: shown.width,
        height: shown.height,
        slice: shown.slice,
        targetWidth: shown.targetWidth,
        targetHeight: shown.targetHeight,
        stretched: shown.stretched,
        ...(srcGeometry ? { srcGeometry } : {}),
        bitmap,
        want,
      });
    }
  }

  depart(layer: number, { frame, parts }: Departure, bitmap: PictureBitmap, want: RasterWant | undefined, wantOf: (bitmap: PictureBitmap) => RasterWant | undefined): boolean {
    const names = parts.map((_, k) => `${layer}/${k}`);
    for (const [k, part] of parts.entries()) {
      const own = part.file?.bitmap;
      if (own && !own.vector) {
        this.sources.set(names[k]!, own);
        continue;
      }
      const partWant = own ? wantOf(own) : want;
      if (!part.image || !partWant) return false;
      this.show(names[k]!, own ?? bitmap, partWant, { ...part, image: part.image }, part.sliceGeometry);
    }
    if (frame) {
      const name = `${layer}/frame`;
      names.push(name);
      this.sources.set(name, { image: frame.image, width: frame.width, height: frame.height });
      this.sizes.set(name, frame);
    }
    this._departing.set(layer, names);
    const shown = parts.map((part) => `:${part.file?.bitmap && !part.image ? part.file.src : `${part.generation}@${part.width}x${part.height}`}`);
    this.drawn.push(`${layer}:departing${frame ? `:frame${frame.generation}` : ""}${shown.join("")}>${want?.sliceKey ?? ""}`);
    return true;
  }
}
