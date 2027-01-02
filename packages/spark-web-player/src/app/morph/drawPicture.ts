import {
  formatImageSlice,
  resolveImageSliceBands,
  type ImageSliceSpec,
} from "../../../../sparkle-style-transformer/src/utils/imageSlice";
import { readSvgSliceGeometry, type SvgSliceGeometry } from "../../../../sparkdown/src/morph/sliceSvgMarkup";
import type { ReslicedPiece, SliceSourceGeometry } from "./departingDrawing";
import type { PictureBitmap, PictureCanvasContext } from "./MorphPlayback";
import { fittedDraw, type SvgLayerSource } from "./svgLayerFile";

type DrawContext = Pick<PictureCanvasContext, "drawImage">;

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SliceSize {
  spec: ImageSliceSpec;
  cssWidth: number;
  cssHeight: number;
}

export interface SlicedDrawing {
  image: CanvasImageSource;
  width: number;
  height: number;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
}

interface Edges {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Band extends Area {
  right: number;
  bottom: number;
}

type Cuts = readonly [number, number, number, number];

const UNEVEN_BANDS = 1 / 16;

const MOST_EDGE_SHIFT = 1;

const SAME_EDGE = 1e-6;

const vectorSliceGeometries = new WeakMap<SvgLayerSource, SvgSliceGeometry | null>();

export const sameSliceSpec = (
  a: ImageSliceSpec | undefined,
  b: ImageSliceSpec | undefined,
): boolean => !!a && !!b && formatImageSlice(a) === formatImageSlice(b);

export function vectorSliceGeometry(bitmap: PictureBitmap): SliceSourceGeometry {
  const vector = bitmap.vector;
  if (vector) {
    let cached = vectorSliceGeometries.get(vector);
    if (cached === undefined) {
      cached = readSvgSliceGeometry(vector.text, vector.intrinsic) ?? null;
      vectorSliceGeometries.set(vector, cached);
    }
    if (cached) {
      return {
        srcBox: { width: cached.srcBox.width, height: cached.srcBox.height },
        ...(cached.intrinsicCss ? { intrinsicCss: cached.intrinsicCss } : {}),
      };
    }
  }
  return {
    srcBox: { width: bitmap.width, height: bitmap.height },
    ...(vector?.intrinsic ? { intrinsicCss: vector.intrinsic } : {}),
  };
}

function drawnSize(image: CanvasImageSource, fallback: { width: number; height: number }): { width: number; height: number } {
  const { width, height } = image as { width?: unknown; height?: unknown };
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : fallback;
}

const emptied = (image: CanvasImageSource) => (image as { width?: unknown }).width === 0;

export function drawFitted(context: DrawContext, image: CanvasImageSource, vector: SvgLayerSource | undefined, natural: { width: number; height: number }, area: Area) {
  const { x, y, width, height } = area;
  const fitted = fittedDraw(vector?.fit, drawnSize(image, natural), x, y, width, height);
  if (!fitted) {
    context.drawImage(image, x, y, width, height);
    return;
  }
  const { source, target } = fitted;
  if (source.width > 0 && source.height > 0) context.drawImage(image, source.x, source.y, source.width, source.height, target.x, target.y, target.width, target.height);
}

const sourceCuts = (size: number, lead: number, trail: number): Cuts => [0, lead, size - trail, size];

function wholePixelCuts(start: number, size: number, lead: number, trail: number): Cuts {
  const end = start + size;
  const first = start + lead;
  const second = end - trail;
  const cut = (at: number) =>
    at - start < SAME_EDGE ? start : end - at < SAME_EDGE ? end : Math.min(end, Math.max(start, Math.round(at)));
  const from = cut(first);
  return [start, from, second - first < SAME_EDGE ? from : Math.max(from, cut(second)), end];
}

function eachBand(source: readonly [Cuts, Cuts], drawn: readonly [Cuts, Cuts], draw: (from: Band, to: Area) => void) {
  const [sx, sy] = source;
  const [dx, dy] = drawn;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const from = { x: sx[col]!, y: sy[row]!, width: sx[col + 1]! - sx[col]!, height: sy[row + 1]! - sy[row]!, right: sx[col + 1]!, bottom: sy[row + 1]! };
      const to = { x: dx[col]!, y: dy[row]!, width: dx[col + 1]! - dx[col]!, height: dy[row + 1]! - dy[row]! };
      if (from.width > 0 && from.height > 0 && to.width > 0 && to.height > 0) draw(from, to);
    }
  }
}

function unevenBands(source: readonly number[], drawn: readonly number[]): boolean {
  const scales = source.flatMap((size, i) => (size > SAME_EDGE && drawn[i]! > SAME_EDGE ? [drawn[i]! / size] : []));
  return Math.max(...scales) > Math.min(...scales) * (1 + UNEVEN_BANDS);
}

const shareOf = (edges: Edges, width: number, height: number, image: { width: number; height: number }): Edges => ({
  left: (edges.left / width) * image.width,
  right: (edges.right / width) * image.width,
  top: (edges.top / height) * image.height,
  bottom: (edges.bottom / height) * image.height,
});

const scaledEdges = (edges: Edges, x: number, y: number): Edges => ({ left: edges.left * x, right: edges.right * x, top: edges.top * y, bottom: edges.bottom * y });

function stretchesWhole(drawing: SlicedDrawing, source: Edges, area: Area, drawn: Edges, unitX: number, unitY: number): boolean {
  const { width: imgW, height: imgH } = drawing;
  const { width, height } = area;
  const shift = Math.max(
    Math.abs((source.left * width) / imgW - drawn.left) / unitX,
    Math.abs((source.right * width) / imgW - drawn.right) / unitX,
    Math.abs((source.top * height) / imgH - drawn.top) / unitY,
    Math.abs((source.bottom * height) / imgH - drawn.bottom) / unitY,
  );
  return (
    shift <= MOST_EDGE_SHIFT &&
    (unevenBands([source.left, imgW - source.left - source.right, source.right], [drawn.left, width - drawn.left - drawn.right, drawn.right]) ||
      unevenBands([source.top, imgH - source.top - source.bottom, source.bottom], [drawn.top, height - drawn.top - drawn.bottom, drawn.bottom]))
  );
}

export function drawReslicedRaster(context: DrawContext, drawing: SlicedDrawing, geometry: SliceSourceGeometry, area: Area, size: SliceSize, stretched: boolean): boolean {
  const { image, width: imgW, height: imgH, slice, targetWidth, targetHeight } = drawing;
  const { spec, cssWidth, cssHeight } = size;
  if (![imgW, imgH, area.width, area.height, cssWidth, cssHeight].every((length) => length > 0)) return false;
  if (emptied(image)) return true;
  if (slice && !sameSliceSpec(slice, spec)) return false;
  const { srcBox, intrinsicCss } = geometry;
  const bands = resolveImageSliceBands(spec, srcBox.width, srcBox.height, cssWidth, cssHeight, intrinsicCss);
  if (!bands) return false;
  let source = shareOf(bands.src, bands.srcW, bands.srcH, drawing);
  if (slice && targetWidth && targetHeight && targetWidth > 0 && targetHeight > 0) {
    const made = resolveImageSliceBands(slice, srcBox.width, srcBox.height, targetWidth, targetHeight, intrinsicCss);
    if (!made) return false;
    source = shareOf(made.dst, targetWidth, targetHeight, drawing);
  }
  const unitX = area.width / cssWidth;
  const unitY = area.height / cssHeight;
  const drawn = scaledEdges(bands.dst, unitX, unitY);
  if (stretched && stretchesWhole(drawing, source, area, drawn, unitX, unitY)) {
    context.drawImage(image, 0, 0, imgW, imgH, area.x, area.y, area.width, area.height);
    return true;
  }
  eachBand(
    [sourceCuts(imgW, source.left, source.right), sourceCuts(imgH, source.top, source.bottom)],
    [wholePixelCuts(area.x, area.width, drawn.left, drawn.right), wholePixelCuts(area.y, area.height, drawn.top, drawn.bottom)],
    (from, to) => context.drawImage(image, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height),
  );
  return true;
}

export const drawReslicedPiece = (context: DrawContext, piece: ReslicedPiece, area: Area, cssWidth: number, cssHeight: number): boolean =>
  drawReslicedRaster(context, piece, piece.srcGeometry ?? vectorSliceGeometry(piece.bitmap), area, { spec: piece.want.slice!, cssWidth, cssHeight }, piece.stretched === true);

function drawSlicedRaster(context: DrawContext, bitmap: PictureBitmap, area: Area, { spec, cssWidth, cssHeight }: SliceSize): boolean {
  if (bitmap.vector) return false;
  if (emptied(bitmap.image)) return true;
  const { image, width, height, box } = bitmap;
  const bands = resolveImageSliceBands(spec, width, height, cssWidth, cssHeight, { width, height });
  if (!bands) return false;
  const drawn = scaledEdges(bands.dst, cssWidth > 0 ? area.width / cssWidth : 1, cssHeight > 0 ? area.height / cssHeight : 1);
  eachBand(
    [sourceCuts(width, bands.src.left, bands.src.right), sourceCuts(height, bands.src.top, bands.src.bottom)],
    [wholePixelCuts(area.x, area.width, drawn.left, drawn.right), wholePixelCuts(area.y, area.height, drawn.top, drawn.bottom)],
    (from, to) => {
      if (!box) {
        context.drawImage(image, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
        return;
      }
      const ix0 = Math.max(from.x, box.x);
      const ix1 = Math.min(from.right, box.x + box.width);
      const iy0 = Math.max(from.y, box.y);
      const iy1 = Math.min(from.bottom, box.y + box.height);
      if (!(ix1 > ix0 && iy1 > iy0)) return;
      const tx0 = to.x + ((ix0 - from.x) / from.width) * to.width;
      const tx1 = to.x + ((ix1 - from.x) / from.width) * to.width;
      const ty0 = to.y + ((iy0 - from.y) / from.height) * to.height;
      const ty1 = to.y + ((iy1 - from.y) / from.height) * to.height;
      context.drawImage(image, ix0 - box.x, iy0 - box.y, ix1 - ix0, iy1 - iy0, tx0, ty0, tx1 - tx0, ty1 - ty0);
    },
  );
  return true;
}

export function drawPicture(context: DrawContext, bitmap: PictureBitmap, area: Area, slice?: SliceSize) {
  if (slice && drawSlicedRaster(context, bitmap, area, slice)) return;
  const box = bitmap.box;
  if (!box) {
    drawFitted(context, bitmap.image, bitmap.vector, bitmap, area);
    return;
  }
  if (emptied(bitmap.image)) return;
  const scaleX = area.width / bitmap.width;
  const scaleY = area.height / bitmap.height;
  context.drawImage(bitmap.image, area.x + box.x * scaleX, area.y + box.y * scaleY, box.width * scaleX, box.height * scaleY);
}
