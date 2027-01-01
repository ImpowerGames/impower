import { inNextTask } from "../../utils/inNextTask";
import { type ForecastChange } from "../assets/DrawingsAhead";
import { DrawingRoom, type KeptDrawing } from "./DrawingRoom";
import { getImageThing } from "@impower/sparkdown/src/compiler/syntax";
import {
  formatImageSlice,
  parseImageSlice,
  resolveImageSliceBands,
  type ImageSliceSpec,
} from "../../../../sparkle-style-transformer/src/utils/imageSlice";
import { readSvgSliceGeometry, sliceSvgMarkup, type SvgSliceGeometry } from "../../../../sparkdown/src/morph/sliceSvgMarkup";
import { createMorphHost, MorphArtifactSlot, type MorphHost } from "../../../../sparkdown/src/morph/hosts";
import {
  morphFrameState,
  morphPosesAt,
  renderMorphAt,
  type MorphFrameState,
  type MorphGroupPose,
} from "../../../../sparkdown/src/morph/render";
import {
  layeredMorphDrawn,
  layeredMorphMotions,
  layeredMorphModel,
  type LayeredMorphDrawn,
  type LayeredMorphModel,
} from "../../../../sparkdown/src/morph/layered";
import { morphEasingJumps, morphEasingRange, morphEasingResume, type MorphEasingRange } from "../../../../sparkdown/src/morph/easing";
import { hashText } from "../../../../sparkdown/src/morph/hash";
import { morphMotionKeyframes, type MorphMotionFrame } from "../../../../sparkdown/src/morph/motion";
import { own } from "../../../../sparkdown/src/morph/own";
import { MorphBakeService } from "../../../../sparkdown/src/morph/service";
import { MorphTimeline, morphRandom } from "../../../../sparkdown/src/morph/timeline";
import { MORPH_DEFAULT_FRAME_RATE, type MorphArtifact, type MorphRef, type MorphTiming } from "../../../../sparkdown/src/morph/types";
import type { MorphStillParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MorphStillMessage";
import {
  HIDDEN_MASK_IMAGE,
  type LayeredPicture,
  type MorphImageContent,
  type MorphLayerPlay,
  type MorphPicture,
  type MorphPlay,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf, pictureZoomReach } from "../../../../spark-dom/src/utils/placePicture";
import { startPendingAround } from "../../../../spark-dom/src/utils/startPendingAround";
import { tickAround } from "../../../../spark-dom/src/utils/tickWithPage";
import { backgroundRect, cssList, layerValue, svgIntrinsicSize, type Rect } from "./backgroundFit";
import { IDENTITY, multiply, type Affine } from "../../../../sparkdown/src/morph/affine";
import {
  departuresFromStart,
  drawsAsRaster,
  StillPieces,
  type DepartingFrame,
  type Departure,
  type DeparturePart,
  type DepartureSource,
  type RasterWant,
  type SliceSourceGeometry,
} from "./departingDrawing";
import { computedMotionPose, type MotionBox, type MotionPose } from "./motionPose";
import { fadeBegun } from "./fadeBegun";
import { FRAME_SECONDS, ToldStart } from "./ToldStart";
import { Holders } from "./Holders";
import { planOffsets, posePlan, type PosePlan } from "./posePlan";
import { ResizeAhead } from "./resizeAhead";
import { browserSvgLayerPainter, type SvgLayerPainter } from "./paintSvgLayer";
import { cssLength, layerPaint, splitTopLevel, type LayerBoxes, type LayerPaint } from "./pictureLayers";
import { dataUrlBytes, pictureFileComplete, pictureFileTraits, streamInflate } from "./pictureFileTraits";
import { browserSvgLayerRasterizer, fittedDraw, readSvgLayer, svgContentRect, type SvgLayerRaster, type SvgLayerRasterizer, type SvgLayerSource } from "./svgLayerFile";

export type { MorphImageContent, MorphLayerPlay };

export interface PictureBitmap {
  image: CanvasImageSource;
  width: number;
  height: number;
  animated?: boolean;
  profile?: boolean;
  unread?: boolean;
  box?: Rect;
  unsized?: boolean;
  styled?: string;
  vector?: SvgLayerSource;
}

export type PictureLoader = (src: string, doc: Document) => Promise<PictureBitmap | undefined>;

export interface PictureCanvasContext {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: CanvasImageSource, x: number, y: number, width: number, height: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, x: number, y: number, width: number, height: number): void;
  globalAlpha: number;
  imageSmoothingEnabled: boolean;
  globalCompositeOperation?: string;
  imageSmoothingQuality?: string;
  fillStyle?: string | CanvasGradient | CanvasPattern;
  save?(): void;
  restore?(): void;
  beginPath?(): void;
  rect?(x: number, y: number, width: number, height: number): void;
  roundRect?(x: number, y: number, width: number, height: number, radii: { x: number; y: number }[]): void;
  clip?(): void;
  fillRect?(x: number, y: number, width: number, height: number): void;
  createPattern?(image: CanvasImageSource, repetition: string): CanvasPattern | null;
}

export type PictureCanvasFactory = (canvas: HTMLCanvasElement) => PictureCanvasContext | null | undefined;

export type OutlineEncoder = (canvas: HTMLCanvasElement) => Promise<{ url: string; image?: HTMLImageElement; release(): void } | undefined>;

function outlineWorker(scope: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }) {
  scope.onmessage = async (event: MessageEvent) => {
    const { id, image } = event.data as { id: number; image: ImageBitmap };
    try {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no context");
      context.drawImage(image, 0, 0);
      image.close();
      scope.postMessage({ id, blob: await canvas.convertToBlob({ type: "image/png" }) });
    } catch {
      image.close();
      scope.postMessage({ id });
    }
  };
}

const OUTLINE_WORKER_IDLE_MS = 5000;
const OUTLINE_WORKER_ANSWER_MS = 5000;

type OutlineWorkerEncode = (canvas: HTMLCanvasElement) => Promise<Blob | undefined>;

const outlineWorkers = new WeakMap<Window, OutlineWorkerEncode | null>();

export function workerOutlineEncode(view: Window & typeof globalThis): OutlineWorkerEncode | undefined {
  const known = outlineWorkers.get(view);
  if (known !== undefined) return known ?? undefined;
  if (
    typeof view.Worker !== "function" ||
    typeof view.Blob !== "function" ||
    typeof view.URL?.createObjectURL !== "function" ||
    typeof view.createImageBitmap !== "function" ||
    typeof (view as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas !== "function"
  ) {
    outlineWorkers.set(view, null);
    return undefined;
  }
  let worker: Worker | undefined;
  let broken = false;
  let next = 0;
  let idle: number | undefined;
  const pending = new Map<number, { settle: (blob: Blob | undefined) => void; deadline: number }>();
  const stop = () => {
    if (idle !== undefined) view.clearTimeout(idle);
    idle = undefined;
    worker?.terminate();
    worker = undefined;
  };
  const fail = () => {
    broken = true;
    stop();
    const waiting = [...pending.values()];
    pending.clear();
    for (const request of waiting) {
      view.clearTimeout(request.deadline);
      request.settle(undefined);
    }
  };
  const settled = () => {
    if (pending.size === 0 && worker) idle = view.setTimeout(stop, OUTLINE_WORKER_IDLE_MS);
  };
  const start = (): Worker | undefined => {
    if (worker || broken) return worker;
    let url: string | undefined;
    try {
      url = view.URL.createObjectURL(new view.Blob([`(${outlineWorker.toString()})(self);\n`], { type: "text/javascript" }));
      worker = new view.Worker(url);
    } catch {
      fail();
      return undefined;
    } finally {
      if (url !== undefined) view.URL.revokeObjectURL(url);
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent) => {
      const { id, blob } = event.data as { id: number; blob?: Blob };
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      view.clearTimeout(request.deadline);
      request.settle(blob);
      settled();
    };
    return worker;
  };
  const encode: OutlineWorkerEncode = async (canvas) => {
    if (broken) return undefined;
    let image: ImageBitmap;
    try {
      image = await view.createImageBitmap(canvas);
    } catch {
      return undefined;
    }
    if (idle !== undefined) view.clearTimeout(idle);
    idle = undefined;
    const target = start();
    if (!target) {
      image.close();
      return undefined;
    }
    const id = ++next;
    return new Promise((resolve) => {
      const deadline = view.setTimeout(fail, OUTLINE_WORKER_ANSWER_MS);
      pending.set(id, { settle: resolve, deadline });
      try {
        target.postMessage({ id, image }, [image]);
      } catch {
        pending.delete(id);
        view.clearTimeout(deadline);
        image.close();
        settled();
        resolve(undefined);
      }
    });
  };
  outlineWorkers.set(view, encode);
  return encode;
}

export const browserOutlineEncoder: OutlineEncoder = async (canvas) => {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const urls = view?.URL;
  if (!view || typeof urls?.createObjectURL !== "function") return undefined;
  const pending = workerOutlineEncode(view)?.(canvas);
  const blob =
    (await pending) ??
    (typeof canvas.toBlob === "function"
      ? await new Promise<Blob | null>((resolve) => {
          try {
            canvas.toBlob(resolve, "image/png");
          } catch {
            resolve(null);
          }
        })
      : null);
  if (!blob) return undefined;
  const url = urls.createObjectURL(blob);
  const image = await decodeImage(doc, url);
  return { url, image, release: () => urls.revokeObjectURL(url) };
};

interface Outline {
  key: string;
  width: number;
  height: number;
  holders: Holders;
  ready: Promise<string | undefined>;
  url?: string;
  image?: HTMLImageElement;
  release?: () => void;
  distance?: number;
  stale?: boolean;
}

type OutlineSource =
  | { state: "waiting" | "none" | "css" }
  | { state: "ready"; key: string; width: number; height: number; natural: { width: number; height: number }; draw: (context: PictureCanvasContext) => void };

interface OutlineLayer {
  bitmap: PictureBitmap;
  raster?: { image?: CanvasImageSource; width: number; height: number };
}

interface OutlineHold {
  readonly outline: Outline;
  release(): void;
}

interface MaskOutline {
  picture: LayeredPicture;
  state: "waiting" | "none" | "css" | "shown";
  shown?: OutlineHold;
  pending?: OutlineHold;
  natural?: { width: number; height: number };
  late?: boolean;
}

interface PictureFiles {
  bitmaps: Map<number, PictureBitmap>;
  width: number;
  height: number;
  rasters: Map<number, FileRaster>;
  released?: boolean;
}

const sameWant = (
  a: { width: number; height: number; sliceKey?: string } | undefined,
  b: { width: number; height: number; sliceKey?: string } | undefined,
): boolean =>
  !!a && !!b && a.width === b.width && a.height === b.height && (a.sliceKey ?? "") === (b.sliceKey ?? "");

const sameSliceSpec = (
  a: ImageSliceSpec | undefined,
  b: ImageSliceSpec | undefined,
): boolean => !!a && !!b && formatImageSlice(a) === formatImageSlice(b);

const sliceKeyOf = (spec: ImageSliceSpec, targetWidth: number, targetHeight: number): string =>
  `${formatImageSlice(spec)}@${Math.round(targetWidth * 100)}x${Math.round(targetHeight * 100)}`;

function rulesMatchCustomProperty(rules: CSSRuleList, el: Element, name: string): boolean {
  for (const rule of Array.from(rules)) {
    const style = (rule as CSSStyleRule).style;
    const selector = (rule as CSSStyleRule).selectorText;
    if (style && selector && style.getPropertyValue(name).trim()) {
      try {
        if (el.matches(selector)) return true;
      } catch {}
    }
    const nested = (rule as CSSGroupingRule).cssRules;
    if (nested && rulesMatchCustomProperty(nested, el, name)) return true;
  }
  return false;
}

function ownCustomProperty(el: HTMLElement, name: string, view: Window & typeof globalThis): string {
  const value = view.getComputedStyle(el).getPropertyValue(name).trim();
  const css = view.CSS as { registerProperty?: unknown } | undefined;
  if (!value || typeof css?.registerProperty === "function") return value;
  if (el.style.getPropertyValue(name).trim()) return value;
  const parent = el.parentElement;
  if (!parent) return value;
  if (view.getComputedStyle(parent).getPropertyValue(name).trim() !== value) return value;
  for (const sheet of Array.from(el.ownerDocument.styleSheets ?? [])) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (rulesMatchCustomProperty(rules, el, name)) return value;
  }
  return "";
}

export function readElementImageSlice(span: HTMLElement): string {
  const view = span.ownerDocument.defaultView;
  if (!view) return "";
  const own = ownCustomProperty(span, "--image-slice", view);
  if (own) return own;
  const parent = span.parentElement;
  if (!parent || !parent.classList.contains("image")) return "";
  const slotValue = ownCustomProperty(parent, "--image-slice", view);
  if (slotValue) return slotValue;
  const holder = parent.parentElement;
  return holder ? ownCustomProperty(holder, "--image-slice", view) : "";
}

interface FileRaster {
  image: CanvasImageSource;
  release(): void;
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  want?: RasterWant;
  next?: RasterWant;
  busy?: boolean;
  refused?: string;
}

interface MorphPictureFiles extends PictureFiles {
  model: LayeredMorphModel;
}

interface StillPicture {
  layer: number;
  span: number;
  picture: LayeredPicture;
  files?: PictureFiles;
  canvases?: StillCanvas[];
  segments?: string;
  loading?: boolean;
  broken?: boolean;
  rasters: Map<number, StillRaster>;
  undrawn?: Undrawn;
  late?: boolean;
  unders: ImageState[];
  reported?: boolean;
  departs?: Map<number, Departure>;
}

interface StillRaster {
  image?: CanvasImageSource;
  release?: () => void;
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  slicedSource?: SvgLayerSource;
  want?: RasterWant;
  next?: RasterWant;
  busy?: boolean;
}

export type UndrawnReason = "unread" | "unsized" | "undrawn" | "styled" | "late" | "unlisted";

interface Undrawn {
  reason: UndrawnReason;
  file: string;
  declaration?: string;
}

const UNDRAWN_LINES: Record<UndrawnReason, string> = {
  unread: "Its file could not be read.",
  unsized: "Its SVG has no size of its own.",
  undrawn: "The browser would not draw it at this size.",
  styled: "Its SVG root has styling the player cannot draw.",
  late: "It was not drawn in time.",
  unlisted: "Its picture has a layer that is not an image file.",
};

const SETTLE_MS = 250;

const SLICE_POSE_SETTLE_MS = 120;

const LATEST_POSE_FRAMES = 1.5;

const LONGEST_FRAME_SECONDS = 0.05;

const UNEVEN_BANDS = 1 / 16;

const MOST_EDGE_SHIFT = 1;

interface StillPaint {
  plans: LayerPaint[];
  layers: number[];
  left: number;
  top: number;
  unitX: number;
  unitY: number;
  backing: { w: number; h: number };
}

interface StillSegment {
  blend: string;
  layers: number[];
}

const STYLE_KEYS = [
  "width",
  "height",
  "box-sizing",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "background-size",
  "background-position",
  "background-repeat",
  "background-origin",
  "background-clip",
  "background-blend-mode",
  "background-color",
  "background-attachment",
  "image-rendering",
];

interface StillCanvas {
  box: HTMLElement;
  canvas: HTMLCanvasElement;
  context: PictureCanvasContext;
  files: PictureFiles;
  segment: StillSegment;
  smooth?: boolean;
  painted?: string;
  still?: StillPaint;
  boxSize?: string;
}

interface CanvasView {
  box: HTMLElement;
  canvas: HTMLCanvasElement;
  context: PictureCanvasContext;
  painted?: string;
  files: MorphPictureFiles;
  drawn: LayeredMorphDrawn[];
  standIns: Map<string, StandIn>;
  groups: { canvas: HTMLCanvasElement; context: PictureCanvasContext }[];
  backing?: { width: number; height: number };
  smooth?: boolean;
  last?: string;
  snap?: { x: number; y: number; width: number; height: number; rect: string };
}

interface PaintedLayer {
  file: number;
  alpha: number;
  matrix?: Affine;
  wrappers: number[];
  fades: number[];
  pose?: {
    id: string;
    image: CanvasImageSource;
    width: number;
    height: number;
    sliceKey?: string;
    slice?: ImageSliceSpec;
    targetWidth?: number;
    targetHeight?: number;
  };
}

interface StandIn {
  element: HTMLElement;
  effect?: MorphMotionEffect | null;
  pose?: MotionPose;
}

export type MorphPoseReader = (element: Element, box: MotionBox) => MotionPose | undefined;

export const browserPictureLoader: PictureLoader = async (src, doc) => {
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const Img = view?.Image;
  if (!view || !Img) return undefined;
  const img = new Img();
  img.decoding = "async";
  img.src = src;
  const decode = async () => {
    try {
      await img.decode();
      return true;
    } catch {
      return false;
    }
  };
  const [decoded, bytes] = await Promise.all([decode(), readPictureBytes(src, view)]);
  const traits = bytes ? await pictureFileTraits(bytes, streamInflate(view)) : undefined;
  const svg = bytes && traits?.svg && view.DOMParser ? readSvgLayer(new TextDecoder().decode(bytes), new view.DOMParser(), { view, natural: { width: img.naturalWidth, height: img.naturalHeight } })
      : undefined;
  const size = { image: img, width: img.naturalWidth, height: img.naturalHeight };
  if (svg && "reason" in svg) {
    return { ...size, animated: svg.reason === "animated", unread: svg.reason === "unread", unsized: svg.reason === "unsized", ...(svg.reason === "styled" ? { styled: svg.declaration } : {}) };
  }
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return undefined;
  if (!decoded && !(img.complete && paintsAnything(img, img.naturalWidth, img.naturalHeight, doc))) return undefined;
  if (bytes && !pictureFileComplete(bytes)) return undefined;
  if (!traits) return { ...size, unread: true };
  return { ...size, animated: traits.animated, profile: traits.profile, ...(traits.unread ? { unread: true } : {}), ...(svg ? { vector: svg.source } : {}) };
};

const PAINT_PROBE_BAND_PIXELS = 1 << 20;

export function paintsAnything(image: CanvasImageSource, width: number, height: number, doc: Document): boolean {
  const shrink = width * height > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (width * height)) : 1;
  const canvas = doc.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * shrink));
  canvas.height = Math.max(1, Math.round(height * shrink));
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const band = Math.max(1, Math.floor(PAINT_PROBE_BAND_PIXELS / canvas.width));
    for (let top = 0; top < canvas.height; top += band) {
      const pixels = context.getImageData(0, top, canvas.width, Math.min(band, canvas.height - top)).data;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 0) return true;
    }
  } catch {
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
  return false;
}

async function readPictureBytes(src: string, view: Window & typeof globalThis): Promise<Uint8Array | undefined> {
  if (/^data:/i.test(src)) return dataUrlBytes(src);
  try {
    const response = await view.fetch(src);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

const browserCanvas: PictureCanvasFactory = (canvas) => {
  try {
    return canvas.getContext("2d") as PictureCanvasContext | null;
  } catch {
    return undefined;
  }
};

export interface Occurrence {
  key: string;
  timing: MorphTiming;
  owner?: string;
  timeline: MorphTimeline;
  start: number;
  cycles: number;
  users: number;
  preempted: number;
  preemptedAt: number;
  unpainted?: boolean;
  resume?: { offset: number; skip: number; from: number; hull?: MorphEasingRange };
}

export interface MorphMotionEffect {
  sample(offset: number): void;
  cancel(): void;
  commit?(): void;
}

export type MorphMotionAnimator = (element: Element, keyframes: Keyframe[]) => MorphMotionEffect | undefined;

const MOTION_DURATION = 1000;

export const browserAnimator: MorphMotionAnimator = (element, keyframes) => {
  const view = element.ownerDocument.defaultView as (Window & typeof globalThis) | null;
  const Effect = view?.KeyframeEffect;
  const Player = view?.Animation;
  if (!Effect || !Player) return undefined;
  let animation: Animation;
  try {
    animation = new Player(new Effect(element, keyframes, { duration: MOTION_DURATION, fill: "both" }), element.ownerDocument.timeline);
  } catch {
    return undefined;
  }
  return {
    sample: (offset) => {
      animation.currentTime = offset * MOTION_DURATION;
    },
    cancel: () => animation.cancel(),
    commit: () => animation.commitStyles(),
  };
};

interface FileState {
  file: number;
  slot: MorphArtifactSlot;
  plays: { play: MorphPlay; occurrence?: Occurrence }[];
  poses?: PoseFrames;
}

interface ImageState {
  layer: number;
  span: number;
  picture?: MorphPicture;
  slot: MorphArtifactSlot;
  plays: { play: MorphLayerPlay; occurrence?: Occurrence; started?: true }[];
  drawn?: MorphRef;
  turned?: boolean;
  resume?: number;
  inner: FileState[];
  canvas?: CanvasView;
  files?: MorphPictureFiles;
  loading?: { artifact: MorphArtifact; done: Promise<void> };
  broken?: boolean;
  reported?: boolean;
  pendingReports?: MorphStillParams[];
  poses?: PoseFrames;
}

type PoseHead = number | "rest";

interface PoseFrame {
  offsets: Record<string, number>;
  motions: { play: number; offset: number }[];
  raster?: SvgLayerRaster;
  request?: DepartureSource;
  refused?: boolean;
  between: boolean;
}

interface PoseSet {
  width: number;
  height: number;
  sliceKey?: string;
  slice?: ImageSliceSpec;
  targetWidth?: number;
  targetHeight?: number;
  grids: (number | undefined)[];
  plans: (number[] | undefined)[];
  overshoots: boolean[];
  cut: Set<string>;
  keys: Map<string, string>;
  frames: Map<string, PoseFrame>;
  queue: string[];
  running: boolean;
  released?: boolean;
}

interface ResizingPose {
  set: PoseSet;
  id: string;
  due: number;
}

interface ResizingPoses {
  drawn: ResizingPose[];
  drawing?: ResizingPose;
  again?: boolean;
  shownAt: number;
}

interface PoseFrames {
  artifact: MorphArtifact;
  image: ImageState;
  index: number;
  still?: StillPicture;
  sets: PoseSet[];
  resizing?: ResizingPoses;
  shown: string;
  showing?: PoseSet;
  source?: PoseSet;
  last?: string;
  reported?: boolean;
}

interface PoseOwner {
  slot: MorphArtifactSlot;
  plays: { play: MorphPlay; occurrence?: Occurrence }[];
  turned?: boolean;
  poses?: PoseFrames;
}

export type PoseTexts = WeakMap<MorphArtifact, Map<string, string>>;

const REST_POSE = "rest";

const FRAME_BYTES_PER_PIXEL = 4;

const MAX_POSE_FRAMES = 256;

const MAX_POSE_COMBINATIONS = 1024;

const restFrame = (): MorphFrameState => ({
  shown: new Set(),
  hidden: new Set(),
  geometry: new Map(),
  paint: new Map(),
  gradients: new Map(),
  opacity: new Map(),
  clips: new Map(),
  reaches: new Map(),
  spread: new Map(),
  masks: new Map(),
});

const MAX_CANVAS_PIXELS = 4096 * 4096;

export function fixedSize(
  natural: { width: number; height: number },
  view: (Window & typeof globalThis) | null | undefined,
  reach = 1,
  uncapped = false,
): { width: number; height: number } {
  const positive = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value > 0;
  const dpr = positive(view?.devicePixelRatio) ? view!.devicePixelRatio : 1;
  const width = positive(natural.width) ? natural.width : 1;
  const height = positive(natural.height) ? natural.height : 1;
  const screen = view?.screen;
  const across = screen && positive(screen.width) ? screen.width * dpr : width * dpr;
  const down = screen && positive(screen.height) ? screen.height * dpr : height * dpr;
  const fit = (uncapped ? Math.min(across / width, down / height) : Math.min(across / width, down / height, dpr)) * Math.max(1, Number.isFinite(reach) ? reach : 1);
  return cappedSize(width * fit, height * fit);
}

function cappedSize(width: number, height: number): { width: number; height: number } {
  const wide = Number.isFinite(width) ? Math.max(1, width) : MAX_CANVAS_PIXELS;
  const tall = Number.isFinite(height) ? Math.max(1, height) : MAX_CANVAS_PIXELS;
  const shrink = wide * tall > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (wide * tall)) : 1;
  let across = Math.max(1, Math.floor(wide * shrink + 1e-6));
  let down = Math.max(1, Math.floor(tall * shrink + 1e-6));
  if (across * down > MAX_CANVAS_PIXELS) {
    if (across >= down) across = Math.max(1, Math.floor(MAX_CANVAS_PIXELS / down));
    else down = Math.max(1, Math.floor(MAX_CANVAS_PIXELS / across));
  }
  return { width: across, height: down };
}

const HOST_STYLE = "position:absolute;inset:0;overflow:hidden;pointer-events:none;mix-blend-mode:normal";

interface HostBox {
  left: number;
  top: number;
  width: number;
  offsetWidth: number;
}

function hostBoxOf(host: HTMLElement | undefined): HostBox | undefined {
  if (!host || typeof host.getBoundingClientRect !== "function") return undefined;
  const bounds = host.getBoundingClientRect();
  return { left: bounds.left, top: bounds.top, width: bounds.width, offsetWidth: host.offsetWidth };
}

export interface AskedDrawing {
  bytes: number;
  between: boolean;
}

interface Drawing extends AskedDrawing {
  key: string;
  holders: Holders;
  distance?: number;
  stale?: boolean;
  made: Promise<SvgLayerRaster | undefined>;
  raster?: SvgLayerRaster;
}

export interface MorphPlaybackOptions {
  host?: MorphHost;
  seed?: string;
  requestFrame?: (callback: (now: number) => void) => number;
  cancelFrame?: (handle: number) => void;
  animate?: MorphMotionAnimator;
  loadPicture?: PictureLoader;
  pictureCanvas?: PictureCanvasFactory;
  readPose?: MorphPoseReader;
  rasterizeSvgLayer?: SvgLayerRasterizer;
  paintSvgLayer?: SvgLayerPainter;
  encodeOutline?: OutlineEncoder;
}

export class MorphPlayback {
  static for(overlay: HTMLElement): MorphPlayback {
    const holder = overlay as HTMLElement & { __sdMorphs?: MorphPlayback };
    holder.__sdMorphs ??= new MorphPlayback(overlay);
    return holder.__sdMorphs;
  }

  protected host: MorphHost;
  protected delivered = new DeliveredArtifacts();
  protected seed = "";
  protected requestFrame: (callback: (now: number) => void) => number;
  protected cancelFrame: (handle: number) => void;
  animate: MorphMotionAnimator;
  loadPicture: PictureLoader;
  pictureCanvas: PictureCanvasFactory;
  readPose: MorphPoseReader;
  rasterizeSvgLayer: SvgLayerRasterizer;
  paintSvgLayer: SvgLayerPainter;
  encodeOutline: OutlineEncoder;
  frameBudget?: (rank: number) => number;
  listedAfter?: number;
  onForecast?: (change: ForecastChange) => void;
  reportStill?: (params: MorphStillParams) => void;
  reportChangeBake?: (ref: MorphRef, artifact: MorphArtifact) => void;
  keepWhole?: (srcs: string[]) => void;
  residentPicture?: (src: string) => PictureBitmap | undefined;
  placeholders = false;
  protected pictures = new Map<string, Promise<PictureBitmap | undefined>>();
  protected loadedPictures = new Map<string, PictureBitmap>();
  protected static readonly PICTURE_LIMIT = 256;

  protected time = 0;
  protected enabled = true;
  protected paused = false;
  protected session = "";
  protected clockOwner?: object;
  protected frame?: number;
  protected frameTime?: number;

  protected layers = new Set<MorphLayer>();
  protected occurrences = new Map<string, Occurrence>();
  protected speech?: { character?: string; spans: [number, number][]; beeps?: number[] };
  protected resizeObserver?: ResizeObserver;

  constructor(
    readonly overlay: HTMLElement,
    options: MorphPlaybackOptions = {},
  ) {
    const view = overlay.ownerDocument.defaultView;
    this.host = options.host ?? defaultHost(this.delivered);
    this.seed = options.seed ?? "";
    this.animate = options.animate ?? browserAnimator;
    this.loadPicture = options.loadPicture ?? browserPictureLoader;
    this.pictureCanvas = options.pictureCanvas ?? browserCanvas;
    this.readPose = options.readPose ?? computedMotionPose;
    this.rasterizeSvgLayer = options.rasterizeSvgLayer ?? browserSvgLayerRasterizer;
    this.paintSvgLayer = options.paintSvgLayer ?? browserSvgLayerPainter;
    this.encodeOutline = options.encodeOutline ?? browserOutlineEncoder;
    const host =(view ?? window) as Window & typeof globalThis;
    const frames = typeof host.requestAnimationFrame === "function";
    this.requestFrame =
      options.requestFrame ??
      (frames ? (cb) => host.requestAnimationFrame(cb) : (cb) => host.setTimeout(() => cb(host.performance.now()), 16));
    this.cancelFrame =
      options.cancelFrame ?? (frames ? (h) => host.cancelAnimationFrame(h) : (h) => host.clearTimeout(h));
    const Observer = (view as (Window & typeof globalThis) | null)?.ResizeObserver;
    if (Observer) {
      this.resizeObserver = new Observer((entries) => {
        for (const entry of entries) (entry.target as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph?.layout();
      });
    }
  }

  configure(options: MorphPlaybackOptions) {
    if (options.host) this.host = options.host;
    if (options.seed !== undefined) this.seed = options.seed;
    if (options.requestFrame) this.requestFrame = options.requestFrame;
    if (options.cancelFrame) this.cancelFrame = options.cancelFrame;
    if (options.animate) this.animate = options.animate;
    if (options.loadPicture) {
      this.loadPicture = options.loadPicture;
      this.pictures.clear();
      this.loadedPictures.clear();
    }
    if (options.pictureCanvas) this.pictureCanvas = options.pictureCanvas;
    if (options.readPose) this.readPose = options.readPose;
    if (options.rasterizeSvgLayer) {
      this.rasterizeSvgLayer = options.rasterizeSvgLayer;
      this.clearDrawings();
    }
    if (options.paintSvgLayer) this.paintSvgLayer = options.paintSvgLayer;
    if (options.encodeOutline) this.encodeOutline = options.encodeOutline;
  }

  protected outlines = new Map<string, Outline>();
  protected static readonly IDLE_OUTLINES = 8;

  outline(source: Extract<OutlineSource, { state: "ready" }>, forecast?: number, notes?: Set<string>): OutlineHold {
    const known = this.outlines.get(source.key);
    const bytes = source.width * source.height * FRAME_BYTES_PER_PIXEL;
    if (forecast !== undefined) this.recording?.set(`outline ${source.key}`, { bytes, between: false });
    notes?.add(`outline ${source.key}`);
    if (known) {
      this.outlines.delete(source.key);
      this.outlines.set(source.key, known);
      if (forecast !== undefined) {
        known.distance = known.stale || known.distance === undefined ? forecast : Math.min(known.distance, forecast);
        known.stale = false;
      }
      const url = known.url;
      if (url && known.holders.idle) known.ready = decodeImage(this.overlay.ownerDocument, url).then(() => known.url);
      return this.holdOutline(known, forecast);
    }
    if (forecast !== undefined && !this.makeRoom(bytes, forecast)) {
      const refused: Outline = { key: source.key, width: source.width, height: source.height, holders: new Holders(), ready: Promise.resolve(undefined) };
      return this.holdOutline(refused, forecast);
    }
    if (forecast === undefined) this.makeRoom(bytes, 0);
    const outline: Outline = {
      key: source.key,
      width: source.width,
      height: source.height,
      holders: new Holders(),
      ready: Promise.resolve(undefined),
      ...(forecast !== undefined ? { distance: forecast } : {}),
    };
    const hold = this.holdOutline(outline, forecast);
    this.outlines.set(source.key, outline);
    if (forecast !== undefined) this.onForecast?.("drawn");
    const canvas = this.overlay.ownerDocument.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = this.pictureCanvas(canvas);
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.clearRect(0, 0, source.width, source.height);
      context.imageSmoothingEnabled = true;
      if ("imageSmoothingQuality" in context) context.imageSmoothingQuality = "high";
      source.draw(context);
      outline.ready = this.encodeOutline(canvas)
        .catch(() => undefined)
        .then((encoded) => {
          canvas.width = 0;
          canvas.height = 0;
          if (!encoded) return undefined;
          if (this.outlines.get(source.key) !== outline) {
            encoded.release();
            return undefined;
          }
          outline.url = encoded.url;
          outline.image = encoded.image;
          outline.release = encoded.release;
          return encoded.url;
        });
    }
    this.trimOutlines();
    return hold;
  }

  protected holdOutline(outline: Outline, forecast?: number): OutlineHold {
    const hold = outline.holders.hold(forecast !== undefined);
    return {
      outline,
      release: () => {
        if (hold.release()) this.settleOutline(outline);
      },
    };
  }

  protected settleOutline(outline: Outline) {
    if (this.outlines.get(outline.key) !== outline) return;
    if (outline.holders.idle && outline.distance !== undefined) this.makeRoom();
    this.trimOutlines();
  }

  protected dropOutline(outline: Outline) {
    if (this.outlines.get(outline.key) === outline) this.outlines.delete(outline.key);
    outline.release?.();
    outline.release = undefined;
    outline.url = undefined;
    outline.image = undefined;
  }

  protected trimOutlines() {
    const idle = [...this.outlines.values()].filter((outline) => outline.holders.idle && outline.distance === undefined);
    for (const outline of idle.slice(0, Math.max(0, idle.length - MorphPlayback.IDLE_OUTLINES))) this.dropOutline(outline);
  }

  pictureNow(src: string): PictureBitmap | undefined {
    return this.residentPicture?.(src) ?? this.loadedPictures.get(src);
  }

  picture(src: string): Promise<PictureBitmap | undefined> {
    const resident = this.residentPicture?.(src);
    if (resident) return Promise.resolve(resident);
    let loading = this.pictures.get(src);
    if (!loading) {
      if (this.pictures.size >= MorphPlayback.PICTURE_LIMIT) {
        const oldest = this.pictures.keys().next().value!;
        this.pictures.delete(oldest);
        this.loadedPictures.delete(oldest);
      }
      loading = this.loadPicture(src, this.overlay.ownerDocument).catch(() => undefined);
      this.pictures.set(src, loading);
      void loading.then((bitmap) => {
        if (this.pictures.get(src) !== loading) return;
        if (bitmap) this.loadedPictures.set(src, bitmap);
        else this.pictures.delete(src);
      });
    }
    return loading;
  }

  protected drawings = new Map<string, Drawing>();
  protected slicedSvgs = new WeakMap<SvgLayerSource, Map<string, string>>();
  protected static readonly SLICED_SVG_LIMIT = 32;
  recording?: Map<string, AskedDrawing>;
  poseTexts?: PoseTexts;
  keptPoseText?: (artifact: MorphArtifact, key: string) => string | undefined;
  protected sources = new WeakMap<SvgLayerSource, number>();
  protected sourceCount = 0;

  slicedSvgText(
    source: SvgLayerSource,
    slice: ImageSliceSpec,
    sliceKey: string,
    targetWidth: number,
    targetHeight: number,
  ): string {
    let entries = this.slicedSvgs.get(source);
    if (!entries) {
      entries = new Map();
      this.slicedSvgs.set(source, entries);
    }
    const cached = entries.get(sliceKey);
    if (cached !== undefined) {
      entries.delete(sliceKey);
      entries.set(sliceKey, cached);
      return cached;
    }
    if (entries.size >= MorphPlayback.SLICED_SVG_LIMIT) {
      entries.delete(entries.keys().next().value!);
    }
    const sliced = sliceSvgMarkup(source.text, slice, targetWidth, targetHeight);
    entries.set(sliceKey, sliced);
    return sliced;
  }

  raster(
    source: SvgLayerSource,
    natural: { width: number; height: number },
    width: number,
    height: number,
    doc: Document,
    forecast?: number,
    byText = false,
    notes?: Set<string>,
    between = false,
  ): Promise<SvgLayerRaster | undefined> {
    const key = this.drawingKey(source, natural, width, height, byText);
    const bytes = width * height * FRAME_BYTES_PER_PIXEL;
    if (forecast !== undefined) this.recording?.set(key, { bytes, between });
    notes?.add(key);
    let drawing = this.drawings.get(key);
    const kept = !!drawing;
    if (!drawing) {
      if (forecast !== undefined) {
        if (!this.makeRoom(bytes, this.room.rank(forecast, between))) return Promise.resolve(undefined);
      } else {
        this.makeRoom(bytes, 0);
      }
      const made: Drawing = { key, bytes, between, holders: new Holders(), made: Promise.resolve(undefined), ...(forecast !== undefined ? { distance: forecast } : {}) };
      made.made = this.rasterizeSvgLayer(source, natural, width, height, doc)
        .catch(() => undefined)
        .then((raster) => {
          if (this.drawings.get(key) !== made) {
            raster?.release();
            return undefined;
          }
          if (!raster) this.drawings.delete(key);
          else made.raster = raster;
          return raster;
        });
      this.drawings.set(key, made);
      drawing = made;
    } else if (forecast !== undefined) {
      drawing.between &&= between;
      drawing.distance = drawing.stale ? forecast : Math.min(drawing.distance ?? forecast, forecast);
      drawing.stale = false;
    }
    const held = drawing;
    const hold = held.holders.hold(forecast !== undefined);
    if (!kept && forecast !== undefined) this.onForecast?.("drawn");
    return held.made.then((raster) => {
      const release = () => {
        if (hold.release()) this.settleDrawing(held);
      };
      if (!raster) {
        release();
        return undefined;
      }
      return { image: raster.image, release };
    });
  }

  atHand(source: SvgLayerSource, natural: { width: number; height: number }, width: number, height: number, byText = false): boolean {
    return !!this.drawings.get(this.drawingKey(source, natural, width, height, byText))?.raster;
  }

  protected drawingKey(source: SvgLayerSource, natural: { width: number; height: number }, width: number, height: number, byText: boolean): string {
    const drawn = byText ? `${source.viewBox ? 1 : 0} ${source.text}` : `file ${this.sourceId(source)}`;
    return `${width}x${height} ${natural.width}x${natural.height} ${drawn}`;
  }

  protected sourceId(source: SvgLayerSource): number {
    let id = this.sources.get(source);
    if (id === undefined) {
      id = ++this.sourceCount;
      this.sources.set(source, id);
    }
    return id;
  }

  protected settleDrawing(drawing: Drawing) {
    if (!drawing.holders.idle || this.drawings.get(drawing.key) !== drawing) return;
    if (drawing.distance === undefined) this.dropDrawing(drawing);
    else this.makeRoom();
  }

  protected dropDrawing(drawing: Drawing) {
    if (this.drawings.get(drawing.key) === drawing) this.drawings.delete(drawing.key);
    drawing.raster?.release();
    drawing.raster = undefined;
  }

  protected room = new DrawingRoom(
    () => this.keptAhead(),
    () => this.frameBudget,
  );

  keptAhead(): KeptDrawing[] {
    const kept: KeptDrawing[] = [];
    for (const drawing of this.drawings.values()) {
      kept.push({
        bytes: drawing.bytes,
        rank: drawing.stale || drawing.distance === undefined ? Infinity : this.room.rank(drawing.distance, drawing.between),
        listed: drawing.distance ?? Infinity,
        idle: drawing.holders.idle,
        shown: drawing.holders.shown,
        drop: () => this.dropDrawing(drawing),
      });
    }
    for (const outline of this.outlines.values()) {
      if (outline.distance === undefined) continue;
      kept.push({
        bytes: outline.width * outline.height * FRAME_BYTES_PER_PIXEL,
        rank: outline.stale ? Infinity : outline.distance,
        listed: outline.distance,
        idle: outline.holders.idle,
        shown: outline.holders.shown,
        drop: () => this.dropOutline(outline),
      });
    }
    return kept;
  }

  makeRoom(bytes = 0, rank = 0): boolean {
    return this.room.make(bytes, rank);
  }

  drawnAheadBytes(): number {
    let bytes = 0;
    for (const kept of this.keptAhead()) if (!kept.shown) bytes += kept.bytes;
    return bytes;
  }

  protected drawnAhead(key: string): Drawing | Outline | undefined {
    return key.startsWith("outline ") ? this.outlines.get(key.slice("outline ".length)) : this.drawings.get(key);
  }

  pin(keys: Iterable<string>): () => void {
    const releases: (() => void)[] = [];
    for (const key of keys) {
      const outline = key.startsWith("outline ") ? this.outlines.get(key.slice("outline ".length)) : undefined;
      if (outline) {
        const hold = outline.holders.hold(false);
        releases.push(() => {
          if (hold.release()) this.settleOutline(outline);
        });
        continue;
      }
      const drawing = this.drawings.get(key);
      if (drawing) {
        const hold = drawing.holders.hold(false);
        releases.push(() => {
          if (hold.release()) this.settleDrawing(drawing);
        });
      }
    }
    let pinned = true;
    return () => {
      if (pinned) {
        pinned = false;
        for (const release of releases) release();
      }
    };
  }

  retain(drawings: ReadonlyMap<string, AskedDrawing>, distance: number): boolean {
    for (const [key, { bytes, between }] of drawings) {
      if (!this.drawnAhead(key) && this.room.fitsLastingly(bytes, this.room.rank(distance, between))) return false;
    }
    this.makeRoom();
    return true;
  }

  beginForecast(listed: readonly { drawings: ReadonlyMap<string, AskedDrawing>; distance: number }[] = [], changed = false, distances: Iterable<number> = []) {
    if (changed) this.room.forget();
    this.room.list(distances);
    for (const drawing of this.drawings.values()) drawing.stale = true;
    for (const outline of this.outlines.values()) if (outline.distance !== undefined) outline.stale = true;
    for (const { drawings, distance } of listed) {
      for (const key of drawings.keys()) {
        const held = this.drawnAhead(key);
        if (!held) continue;
        held.distance = held.stale || held.distance === undefined ? distance : Math.min(held.distance, distance);
        held.stale = false;
      }
    }
    this.onForecast?.("listed");
    this.room.see();
    this.makeRoom();
  }

  endForecast() {
    for (const drawing of [...this.drawings.values()]) {
      if ((drawing.stale || drawing.distance === undefined) && drawing.holders.idle) this.dropDrawing(drawing);
    }
    for (const outline of [...this.outlines.values()]) {
      if (outline.distance !== undefined && outline.stale && outline.holders.idle) this.dropOutline(outline);
    }
    this.makeRoom();
    this.onForecast?.("ended");
  }

  dropForecasts() {
    this.room.forget();
    for (const drawing of [...this.drawings.values()]) {
      if (drawing.holders.idle) this.dropDrawing(drawing);
      else delete drawing.distance;
    }
    for (const outline of [...this.outlines.values()]) {
      if (outline.distance === undefined) continue;
      if (outline.holders.idle) this.dropOutline(outline);
      else delete outline.distance;
    }
  }

  protected clearDrawings() {
    for (const drawing of [...this.drawings.values()]) this.dropDrawing(drawing);
  }

  protected reporting: MorphHost = {
    resolve: (ref, options) => {
      const report = ref.recipes ? this.reportChangeBake : undefined;
      return this.host.resolve(ref, options).then((handle) => {
        if (report && !options?.signal?.aborted) report(ref, handle.artifact);
        return handle;
      });
    },
  };

  get resolver(): MorphHost {
    return this.reporting;
  }

  deliver(params: { key: string; artifact?: MorphArtifact; error?: string }) {
    this.delivered.deliver(params.key, params);
  }

  set askGame(ask: ((key: string) => void) | undefined) {
    this.delivered.ask = ask;
  }

  protected watching?: number;

  watchShown() {
    if (this.watching !== undefined || ![...this.layers].some((layer) => layer.watched)) return;
    this.watching = this.requestFrame(() => {
      this.watching = undefined;
      for (const layer of [...this.layers]) {
        if (!layer.watched) continue;
        if (!layer.span.isConnected) {
          layer.dispose();
          continue;
        }
        if (layer.restyled()) layer.layout();
      }
      this.watchShown();
    });
  }

  protected relayoutQueued = false;

  requestRelayout() {
    if (this.relayoutQueued || ![...this.layers].some((layer) => layer.drawable)) return;
    this.relayoutQueued = true;
    queueMicrotask(() => {
      this.relayoutQueued = false;
      for (const layer of this.layers) layer.layout();
    });
    this.watchShown();
  }

  get now(): number {
    return this.time;
  }

  get animating(): boolean {
    return this.enabled || this.playing;
  }

  protected playing = false;

  setPlaying(playing: boolean) {
    if (this.playing === playing) return;
    const was = this.animating;
    this.playing = playing;
    if (!playing) {
      this.speech = undefined;
      for (const occurrence of this.occurrences.values()) {
        if (occurrence.timing.trigger === "speech") this.restart(occurrence);
      }
      this.render();
    }
    this.animatingChanged(was);
  }

  protected animatingChanged(was: boolean) {
    if (this.animating === was) return;
    if (!this.animating) this.wakeWaiters(true);
    this.restartAll();
    for (const layer of this.layers) layer.showStill();
    this.render();
    this.schedule();
  }

  attachClock(owner: object) {
    this.clockOwner = owner;
    this.stopFrames();
  }

  detachClock(owner: object) {
    if (this.clockOwner !== owner) return;
    this.clockOwner = undefined;
    this.speak(undefined, []);
    this.schedule();
  }

  speak(character: string | undefined, spans: readonly (readonly [number, number])[], beeps?: readonly number[]) {
    this.speech = {
      ...(character ? { character } : {}),
      spans: spans.map(([start, end]): [number, number] => [this.time + start, this.time + end]),
      ...(beeps ? { beeps: beeps.map((beep) => this.time + beep) } : {}),
    };
    for (const occurrence of this.occurrences.values()) this.hear(occurrence);
    this.render();
  }

  protected hear(occurrence: Occurrence) {
    if (occurrence.timing.trigger !== "speech") return;
    const speech = this.speech;
    const heard = speech && occurrence.owner && occurrence.owner === speech.character ? speech : undefined;
    occurrence.timeline.speak(
      heard?.spans.map(([start, end]): [number, number] => [start - occurrence.start, end - occurrence.start]) ?? [],
      this.time - occurrence.start,
      heard?.beeps?.map((beep) => beep - occurrence.start),
    );
  }

  protected step = FRAME_SECONDS;

  get frameStep(): number {
    return this.step;
  }

  advance(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || this.paused) return;
    this.time += seconds;
    if (seconds > 0) this.step = Math.min(LONGEST_FRAME_SECONDS, seconds);
    const unpainted = this.holdUnpainted();
    if (!unpainted && seconds === 0) return;
    this.render();
    if (unpainted) this.startUnpainted();
    else if (!this.told.early) this.told.set(undefined);
    this.wakeWaiters();
  }

  protected gated = false;

  readonly told = new ToldStart();

  gate() {
    this.gated = true;
    this.told.set(undefined);
  }

  protected get late(): number {
    return this.gated ? FRAME_SECONDS : this.told.late;
  }

  pose() {
    if (!this.holdUnpainted()) return;
    this.render();
    this.holdWaiters();
  }

  open(advanced: boolean, lateness?: () => number) {
    this.gated = false;
    this.told.set(lateness ?? (advanced ? () => FRAME_SECONDS : undefined));
    if (advanced && !this.paused && this.holdUnpainted()) {
      this.render();
      this.startUnpainted();
    }
    if (!lateness && !(advanced && this.paused)) this.told.set(undefined);
  }

  protected startUnpainted() {
    this.holdWaiters();
    if (this.gated || this.told.early) return;
    tickAround(this.startingChanges());
    const started = [...this.layers].filter((layer) => layer.paintedChanges()).map((layer) => layer.span);
    startPendingAround(started, this.told.late * 1000);
    this.told.set(undefined);
  }

  protected holdUnpainted(): boolean {
    const { late } = this;
    let held = false;
    for (const occurrence of this.occurrences.values()) {
      if (!occurrence.unpainted || occurrence.preempted) continue;
      occurrence.start = this.time - late;
      held = true;
    }
    return held;
  }

  painted(occurrence: Occurrence) {
    if (!occurrence.preempted) delete occurrence.unpainted;
  }

  protected waiters: { at: number; seconds: number; spans: readonly Element[]; resolve: () => void }[] = [];

  after(seconds: number, spans: readonly Element[] = []): Promise<void> {
    if (!this.animating || (!(seconds > 0) && !this.changing(spans))) return Promise.resolve();
    const wait = Math.max(0, seconds);
    return new Promise((resolve) => {
      this.waiters.push({ at: this.time + wait, seconds: wait, spans, resolve });
      this.schedule();
    });
  }

  protected changing(spans: readonly Element[]): boolean {
    return spans.length > 0 && [...this.layers].some((layer) => spans.includes(layer.span) && layer.changing());
  }

  bending(): Element[] {
    return [...this.layers].filter((layer) => layer.holdsChange() || layer.changing()).map((layer) => layer.span);
  }

  protected startingChanges(): Element[] {
    return [...this.layers].filter((layer) => layer.holdsChange()).map((layer) => layer.span);
  }

  protected holdWaiters() {
    if (this.waiters.length === 0) return;
    const { late } = this;
    const holding = new Set(this.startingChanges());
    if (holding.size === 0) return;
    for (const waiter of this.waiters) {
      if (waiter.spans.some((span) => holding.has(span))) waiter.at = this.time + waiter.seconds - late;
    }
  }

  protected wakeWaiters(all = false) {
    if (this.waiters.length === 0) return;
    const due = this.waiters.filter((waiter) => all || (waiter.at <= this.time && !this.changing(waiter.spans)));
    this.waiters = this.waiters.filter((waiter) => !due.includes(waiter));
    for (const waiter of due) waiter.resolve();
  }

  setPaused(paused: boolean, at?: number) {
    if (this.paused === paused) return;
    if (paused && at !== undefined && this.frameTime !== undefined) this.advance(at / 1000 - this.frameTime);
    this.paused = paused;
    this.frameTime = undefined;
    if (paused) this.stopFrames();
    else this.schedule();
    if (this.frame !== undefined && at !== undefined) this.frameTime = at / 1000;
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    const was = this.animating;
    this.enabled = enabled;
    this.animatingChanged(was);
  }

  setSession(session: string) {
    if (this.session === session) return;
    this.session = session;
    this.speech = undefined;
    for (const occurrence of this.occurrences.values()) {
      if (occurrence.timing.trigger !== "change") this.restart(occurrence);
    }
    this.render();
  }

  startChange(occurrence: Occurrence, offset?: number) {
    this.restart(occurrence);
    occurrence.unpainted = true;
    if (offset === undefined || !Number.isFinite(offset)) return;
    const reach = morphEasingRange(occurrence.timing.easing);
    const overshoots = reach.min < 0 || reach.max > 1;
    if (!overshoots) offset = clamp01(offset);
    const duration = Number.isFinite(occurrence.timing.duration) ? occurrence.timing.duration : 0;
    const start = morphEasingResume(occurrence.timing.easing, offset);
    occurrence.resume = {
      offset,
      skip: start.position * duration,
      from: start.value,
      ...(overshoots ? { hull: { min: Math.min(offset, reach.min, 0), max: Math.max(offset, reach.max, 1) } } : {}),
    };
  }

  protected restartAll() {
    for (const occurrence of this.occurrences.values()) this.restart(occurrence);
  }

  protected restart(occurrence: Occurrence) {
    occurrence.cycles += 1;
    occurrence.start = this.time;
    occurrence.resume = undefined;
    occurrence.timeline = new MorphTimeline(occurrence.timing, morphRandom(`${this.seed}|${occurrence.key}|${occurrence.cycles}`));
    if (occurrence.preempted) occurrence.preemptedAt = this.time;
    this.hear(occurrence);
  }

  protected schedule() {
    if (this.frame !== undefined) return;
    if (this.clockOwner || this.paused || !this.animating || ![...this.layers].some((layer) => layer.live)) {
      this.frameTime = undefined;
      return;
    }
    this.frame = this.requestFrame((now) => {
      this.frame = undefined;
      const seconds = now / 1000;
      const last = this.frameTime;
      this.frameTime = Math.max(seconds, last ?? seconds);
      if (!this.clockOwner && !this.paused) this.advance(last === undefined ? 0 : Math.max(0, seconds - last));
      this.schedule();
    });
  }

  protected stopFrames() {
    if (this.frame !== undefined) this.cancelFrame(this.frame);
    this.frame = undefined;
    this.frameTime = undefined;
  }

  protected acquire(key: string, timing: MorphTiming, owner?: string): Occurrence {
    let occurrence = this.occurrences.get(key);
    if (!occurrence) {
      occurrence = {
        key,
        timing,
        ...(owner ? { owner } : {}),
        timeline: new MorphTimeline(timing, morphRandom(`${this.seed}|${key}|0`)),
        start: this.time,
        cycles: 0,
        users: 0,
        preempted: 0,
        preemptedAt: 0,
      };
      this.occurrences.set(key, occurrence);
      this.hear(occurrence);
    }
    occurrence.users += 1;
    return occurrence;
  }

  protected releaseOccurrence(occurrence: Occurrence) {
    occurrence.users -= 1;
    if (occurrence.users <= 0 && !this.reconciling && this.occurrences.get(occurrence.key) === occurrence) {
      this.occurrences.delete(occurrence.key);
    }
  }

  protected reconciling = false;

  beginPass() {
    this.reconciling = true;
  }

  endPass() {
    this.reconciling = false;
    for (const [key, occurrence] of this.occurrences) {
      if (occurrence.users <= 0) this.occurrences.delete(key);
    }
  }

  preempt(key: string): () => void {
    const occurrence = this.occurrences.get(key);
    if (!occurrence) return () => {};
    if (occurrence.preempted++ === 0) occurrence.preemptedAt = this.time;
    this.render();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      if (--occurrence.preempted === 0) {
        occurrence.start += this.time - occurrence.preemptedAt;
        this.hear(occurrence);
      }
      this.render();
    };
  }

  get occurrenceKeys(): string[] {
    return [...this.occurrences.keys()];
  }

  playhead(occurrence: Occurrence, ahead = 0) {
    if (!this.animating || occurrence.preempted) return { phase: "off" as const };
    const elapsed = this.time + ahead - occurrence.start;
    const resume = occurrence.resume;
    if (!resume) return occurrence.timeline.at(elapsed);
    const delay = Number.isFinite(occurrence.timing.delay) && occurrence.timing.delay > 0 ? occurrence.timing.delay : 0;
    if (elapsed <= delay) return { phase: "waiting" as const, play: 0 as const, offset: resume.offset };
    const head = occurrence.timeline.at(elapsed + resume.skip);
    if (!("offset" in head) || resume.from === resume.offset) return head;
    if (resume.hull) {
      const left = (Number.isFinite(occurrence.timing.duration) ? occurrence.timing.duration : 0) - resume.skip;
      const weight = left > 0 ? Math.max(0, 1 - (elapsed - delay) / left) : 0;
      const offset = weight > 0 ? head.offset - resume.from * weight + resume.offset * weight : head.offset;
      return { ...head, offset: Number.isFinite(offset) ? Math.max(resume.hull.min, Math.min(resume.hull.max, offset)) : head.offset };
    }
    const offset = resume.from < 1 ? clamp01(resume.offset + ((head.offset - resume.from) * (1 - resume.offset)) / (1 - resume.from)) : 1;
    return { ...head, offset };
  }

  changeLeft(occurrence: Occurrence): number {
    const elapsed = occurrence.unpainted ? 0 : this.time - occurrence.start;
    return occurrence.timeline.firstEnd - (occurrence.resume?.skip ?? 0) - elapsed;
  }

  others(layer: MorphLayer): MorphLayer[] {
    return [...this.layers].filter((other) => other !== layer).reverse();
  }

  mount(
    span: HTMLElement,
    content: MorphImageContent,
    background: string,
    kind: "background" | "mask",
    base: string,
    group: MorphGroup = new MorphGroup(),
    pictures: LayeredPicture[] = [],
    held = false,
    ahead: { forecast?: number; reach?: { zoom?: number; scale?: number }; notes?: Set<string>; quiet?: boolean } = {},
  ): MorphLayer {
    const layer = new MorphLayer(this, span, content, background, kind, base, group, pictures, ahead.forecast, ahead.notes, ahead.quiet);
    if (ahead.reach) layer.widen(ahead.reach);
    if (held) layer.hold();
    this.layers.add(layer);
    (span as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph = layer;
    layer.start();
    return layer;
  }

  undrawnWithin(root: Element): MorphLayer[] {
    return this.layersWithin(root).filter((layer) => !layer.drawn);
  }

  freezeWithin(root: Element) {
    for (const layer of this.layersWithin(root)) layer.freeze();
  }

  releaseWithin(root: Element) {
    for (const layer of this.layersWithin(root)) layer.dispose();
  }

  restartIdleWithin(root: Element) {
    const restarted = new Set<Occurrence>();
    for (const layer of this.layersWithin(root)) {
      layer.collectIdleOccurrences(restarted);
    }
    if (restarted.size === 0) return;
    for (const occurrence of restarted) {
      this.restart(occurrence);
    }
    this.render();
    this.schedule();
  }

  layersIn(root: Element): MorphLayer[] {
    return this.layersWithin(root).filter((layer) => layer.span.isConnected);
  }

  protected layersWithin(root: Element): MorphLayer[] {
    return [...this.layers].filter((layer) => root === layer.span || root.contains(layer.span));
  }

  track(layer: MorphLayer) {
    this.resizeObserver?.observe(layer.span);
    this.schedule();
  }

  forget(layer: MorphLayer) {
    this.layers.delete(layer);
    this.resizeObserver?.unobserve(layer.span);
  }

  occurrenceFor(key: string, timing: MorphTiming, owner?: string) {
    return this.acquire(key, timing, owner);
  }

  letGo(occurrence: Occurrence) {
    this.releaseOccurrence(occurrence);
  }

  render() {
    for (const layer of [...this.layers]) {
      if (!layer.span.isConnected) {
        layer.dispose();
        continue;
      }
      layer.render();
    }
  }

  frameBytes(): number {
    let bytes = 0;
    for (const layer of this.layers) if (layer.forecast === undefined) bytes += layer.poseBytes;
    return bytes;
  }

  get stats() {
    const layers = [...this.layers];
    return {
      layers: layers.length,
      live: layers.filter((l) => l.live).length,
      occurrences: [...this.occurrences.values()].filter((o) => o.users > 0).length,
    };
  }
}

class DeliveredArtifacts {
  static readonly LIMIT = 32;
  protected settled = new Map<string, { artifact?: MorphArtifact; error?: string }>();
  protected waiting = new Map<string, Set<() => void>>();

  ask?: (key: string) => void;

  deliver(key: string, outcome: { artifact?: MorphArtifact; error?: string }) {
    this.settled.delete(key);
    this.settled.set(key, outcome);
    while (this.settled.size > DeliveredArtifacts.LIMIT) {
      this.settled.delete(this.settled.keys().next().value!);
    }
    for (const wake of this.waiting.get(key) ?? []) wake();
    this.waiting.delete(key);
  }

  wait(key: string, signal: AbortSignal): Promise<MorphArtifact> {
    if (!this.settled.has(key)) this.ask?.(key);
    return new Promise((resolve, reject) => {
      const settle = () => {
        signal.removeEventListener("abort", abort);
        const outcome = this.settled.get(key)!;
        if (outcome.artifact) resolve(outcome.artifact);
        else reject(new Error(outcome.error ?? `The game could not bake ${key}.`));
      };
      const abort = () => {
        this.waiting.get(key)?.delete(settle);
        reject(signal.reason);
      };
      if (this.settled.has(key)) {
        settle();
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
      const set = this.waiting.get(key) ?? new Set();
      set.add(settle);
      this.waiting.set(key, set);
    });
  }
}

function defaultHost(delivered: DeliveredArtifacts): MorphHost {
  const service = new MorphBakeService({
    ...(typeof URL.createObjectURL === "function"
      ? { createObjectURL: (blob: Blob) => URL.createObjectURL(blob), revokeObjectURL: (url: string) => URL.revokeObjectURL(url) }
      : {}),
  });
  const served = createMorphHost({ service, channel: () => undefined, fetch: (url, init) => fetch(url, init) });
  return {
    resolve: (ref, options) =>
      ref.src
        ? served.resolve(ref, options)
        : service.request(
            ref.key,
            async (signal) => ({ kind: "artifact", artifact: await delivered.wait(ref.key, signal) }),
            options,
          ),
  };
}

export class MorphGroup {
  protected members = new Set<MorphLayer>();
  protected version = 0;

  add(layer: MorphLayer) {
    this.members.add(layer);
  }

  remove(layer: MorphLayer) {
    if (this.members.delete(layer)) void this.changed();
  }

  outlineOf(picture: LayeredPicture): OutlineSource | undefined {
    for (const member of this.members) {
      const source = member.outlineSource(picture);
      if (source) return source;
    }
    return undefined;
  }

  outlinesChanged() {
    for (const member of [...this.members]) member.refreshOutlines();
  }

  async changed() {
    const version = ++this.version;
    const members = [...this.members].filter((layer) => layer.active);
    if (members.some((layer) => layer.pending)) return;
    await Promise.all(members.map((layer) => layer.prepare()));
    if (version !== this.version) return;
    for (const layer of members) layer.commit();
  }
}

async function decodeImage(doc: Document, url: string): Promise<HTMLImageElement | undefined> {
  const Img = doc.defaultView?.Image;
  if (!Img) return undefined;
  const img = new Img();
  img.crossOrigin = "anonymous";
  img.src = url;
  if (typeof img.decode === "function") await img.decode().catch(() => undefined);
  return img;
}

export class MorphLayer {
  protected images: ImageState[] = [];
  protected stills: StillPicture[] = [];
  protected frozen = false;
  protected disposed = false;
  protected stale = false;
  protected shadowHost?: HTMLElement;
  protected statics: { div: HTMLElement; layer: number }[] = [];

  protected layers: string[];

  constructor(
    protected playback: MorphPlayback,
    readonly span: HTMLElement,
    protected content: MorphImageContent,
    background: string,
    protected kind: "background" | "mask",
    protected base: string,
    protected group: MorphGroup,
    protected pictures: LayeredPicture[] = [],
    readonly forecast?: number,
    protected notes?: Set<string>,
    protected quiet = false,
  ) {
    this.layers = cssList(background).reverse();
    group.add(this);
  }

  get active(): boolean {
    return !this.frozen && !this.disposed;
  }

  protected get reporter(): ((params: MorphStillParams) => void) | undefined {
    return this.forecast === undefined && !this.quiet ? this.playback.reportStill : undefined;
  }

  get pending(): boolean {
    return this.images.some((image) => image.slot.state === "pending");
  }

  protected loadingStill(index: number): boolean {
    return this.stills.some((still) => still.loading && index >= still.layer && index < still.layer + still.span);
  }

  protected shownLayer(index: number): string {
    return this.loadingStill(index) ? "none" : this.layers[index]!;
  }

  showStill() {
    if (!this.stills.length || this.frozen || this.disposed) return;
    if (this.shadowHost) {
      this.layout();
      return;
    }
    const shown = this.layers.map((_, index) => this.shownLayer(index));
    this.span.style.setProperty("background-image", shown.reverse().join(", ") || "none");
  }

  protected styled?: string;

  protected backdrop?: HTMLElement;

  protected imageSliceRaw(): string {
    return this.kind === "background" ? readElementImageSlice(this.span) : "";
  }

  protected imageSlice(): ImageSliceSpec | null {
    const raw = this.imageSliceRaw();
    return raw ? parseImageSlice(raw) : null;
  }

  protected slicedVectorRequest(
    vector: SvgLayerSource,
    want: RasterWant,
  ): { source: SvgLayerSource; byText: boolean } {
    if (want.slice && want.sliceKey && want.targetWidth && want.targetHeight) {
      const text = this.playback.slicedSvgText(
        vector,
        want.slice,
        want.sliceKey,
        want.targetWidth,
        want.targetHeight,
      );
      return { source: { text, viewBox: true }, byText: true };
    }
    return { source: vector, byText: false };
  }

  protected styleKey(computed = this.computed()): string {
    const view = this.span.ownerDocument.defaultView;
    const values = computed ? STYLE_KEYS.map((name) => computed.getPropertyValue(name)).join("|") : "";
    const slice = this.imageSliceRaw();
    return `${values}|${slice}#${view?.devicePixelRatio ?? 1}#${pictureZoomReach(this.span)}`;
  }

  restyled(): boolean {
    const computed = this.computed();
    if (this.styleKey(computed) !== this.styled) return true;
    if (!this.remeasure) return false;
    const area = this.areaOf(computed);
    return area.width > 0 && area.height > 0;
  }

  get live(): boolean {
    return !this.frozen && !this.disposed && this.images.some((image) => image.canvas || image.poses || image.inner.some((inner) => inner.poses));
  }

  get watched(): boolean {
    return this.drawable || (!this.disposed && this.stills.some((still) => still.canvases));
  }

  get drawable(): boolean {
    return (
      !this.frozen &&
      !this.disposed &&
      this.kind === "background" &&
      (this.images.some((image) => !!this.liveArtifact(image.slot) || image.inner.some((inner) => !!this.liveArtifact(inner.slot))) ||
        this.stills.some((still) => still.canvases))
    );
  }

  collectIdleOccurrences(out: Set<Occurrence>) {
    if (this.disposed) return;
    for (const image of this.images) {
      for (const play of this.occurrencesOf(image)) {
        if (
          play.occurrence &&
          play.occurrence.timing.trigger !== "speech" &&
          play.occurrence.timing.trigger !== "change"
        ) {
          out.add(play.occurrence);
        }
      }
    }
  }

  start() {
    for (const play of this.content.plays) {
      if (this.kind === "mask") continue;
      let image = this.images.find((entry) => entry.layer === play.layer);
      if (!image) {
        image = {
          layer: play.layer,
          span: play.picture ? Math.max(1, play.picture.span) : 1,
          ...(play.picture ? { picture: play.picture } : {}),
          slot: new MorphArtifactSlot(this.playback.resolver, () => this.changed()),
          plays: [],
          inner: (play.picture?.files ?? []).flatMap((file, index) =>
            file.plays?.length && this.kind === "background"
              ? [
                  {
                    file: index,
                    slot: new MorphArtifactSlot(this.playback.resolver, () => this.changed()),
                    plays: file.plays.map((own) => ({
                      play: own,
                      occurrence: this.playback.occurrenceFor(this.occurrenceKey(own, `${play.layer}/${index}`), own.timing, own.owner),
                    })),
                  },
                ]
              : [],
          ),
        };
        this.images.push(image);
      }
      image.plays.push({
        play,
        ...(this.kind === "background" ? { occurrence: this.playback.occurrenceFor(this.occurrenceKey(play, play.layer), play.timing, play.owner) } : {}),
      });
    }
    const continued = this.images.map((image) => this.continuation(image));
    if (this.kind === "mask") this.startOutlines();
    this.playback.track(this);
    this.images.forEach((image, index) => {
      const continuing = continued[index];
      if (continuing) {
        image.turned = continuing.turned;
        image.resume = continuing.offset;
      }
      image.drawn = continuing?.ref ?? image.plays[0]!.play.ref;
      image.slot.set(image.drawn);
      for (const inner of image.inner) inner.slot.set(inner.plays[0]!.play.ref);
    });
    this.continuedFrom = new Map(this.images.flatMap((image, index) => (continued[index] ? [[image, continued[index]!] as const] : [])));
    this.startStills();
    this.continuedFrom = undefined;
    this.showStill();
  }

  protected continuedFrom?: Map<ImageState, { layer: MorphLayer; image: ImageState }>;

  protected held = false;

  hold() {
    this.held = true;
  }

  release() {
    if (!this.held) return;
    this.held = false;
    for (const image of this.images) {
      if (image.resume === undefined) continue;
      const again = this.continuation(image);
      if (again && again.ref === image.drawn) {
        image.turned = again.turned;
        image.resume = again.offset;
        this.turnAgain(image, again);
      }
    }
    if (this.active && !this.stale) {
      this.startChanges();
      this.render();
      this.finishDepartures();
    }
  }

  refit() {
    if (!this.active || !this.span.isConnected) return;
    this.resizeMask();
    for (const still of this.stills) if (still.canvases) this.sizeObjects(still);
    const area = this.areaOf(this.computed());
    if (!(area.width > 0 && area.height > 0)) {
      this.remeasure = true;
      this.layout();
      this.playback.watchShown();
      return;
    }
    this.measureStyle();
    this.relayout();
  }

  protected remeasure = false;

  protected continuation(image: ImageState): { ref: MorphRef; turned: boolean; offset: number; layer: MorphLayer; image: ImageState } | undefined {
    const [entry, extra] = image.plays;
    if (this.kind !== "background" || extra || image.inner.length || !entry?.occurrence || entry.play.timing.trigger !== "change") return undefined;
    const play = entry.play;
    const pair = changePair(play.ref, play.morph);
    if (!pair) return undefined;
    for (const layer of this.playback.others(this)) {
      if (!layer.active || layer.kind !== this.kind || layer.base !== this.base) continue;
      const old = layer.images.find((candidate) => candidate.layer === image.layer);
      const [was, more] = old?.plays ?? [];
      if (!old || more || old.inner.length || !was?.occurrence) return undefined;
      const pending = !old.canvas && !old.poses && !was.started && old.resume !== undefined;
      if (!old.canvas && !old.poses && !pending) return undefined;
      const ref = pending || (old.slot.state === "ready" && old.slot.artifact?.status === "live") ? old.drawn : undefined;
      if (!ref || was.play.morph !== play.morph || was.play.owner !== play.owner || ref.image !== play.ref.image) return undefined;
      if (JSON.stringify(was.play.timing) !== JSON.stringify(play.timing)) return undefined;
      if (ref.morphs.length !== 1 || play.ref.morphs.length !== 1) return undefined;
      const drawn = changePair(ref, play.morph);
      if (!drawn || drawn.kept !== pair.kept || !sameOutside(ref.selection, play.ref.selection, pair.groups)) return undefined;
      const turned = drawn.from === pair.to && drawn.to === pair.from;
      if (!turned && !(drawn.from === pair.from && drawn.to === pair.to)) return undefined;
      const head = pending ? { phase: "waiting" as const, offset: old.resume! } : this.playback.playhead(was.occurrence);
      if (head.phase !== "playing" && head.phase !== "waiting") return undefined;
      const shown = onScreen(old, was.play.morph) ?? (old.turned ? 1 - head.offset : head.offset);
      return { ref, turned, offset: turned ? 1 - shown : shown, layer, image: old };
    }
    return undefined;
  }

  protected startStills() {
    if (this.kind !== "background") return;
    const sliced = this.imageSlice() !== null;
    for (const picture of this.pictures) {
      const end = picture.layer + picture.span;
      if (picture.span < (picture.vector || picture.sliced || sliced || picture.start ? 1 : 2) || picture.files.length !== picture.span || picture.layer < 0 || end > this.layers.length) continue;
      const covering = this.images.filter((image) => image.layer < end && picture.layer < image.layer + image.span);
      const whole = covering.length === 1 && covering[0]!.layer === picture.layer && covering[0]!.span === picture.span;
      const layered = covering.every((image) => !image.picture && image.span === 1 && image.inner.length === 0);
      const changes = whole && !!covering[0]!.picture && covering[0]!.plays.some(({ play }) => play.timing.trigger === "change");
      const alone = picture.span === 1 && !(picture.vector || picture.sliced || sliced);
      if ((covering.length > 0 || alone) && !(picture.vector ? whole || layered : changes)) continue;
      const still: StillPicture = { layer: picture.layer, span: picture.span, picture, rasters: new Map(), unders: covering };
      const departs = this.departure(still);
      if (departs.size > 0) {
        still.departs = departs;
        this.startDepartures(still);
      }
      this.stills.push(still);
      const ready = picture.files.map((file) => this.playback.pictureNow(file.src));
      if (ready.every((bitmap) => bitmap)) this.settleStill(still, ready);
      else void this.loadStill(still);
    }
    if (this.stills.some((still) => still.files || still.undrawn)) this.build();
  }

  protected departure(still: StillPicture): Map<number, Departure> {
    const departs = new Map<number, Departure>();
    for (const image of still.unders) {
      if (!image.plays.some(({ play, occurrence }) => !!occurrence && play.timing.trigger === "change")) continue;
      const first = image.layer - still.layer;
      if (image.resume !== undefined) {
        const from = this.continuedFrom?.get(image);
        for (const [index, entry] of from ? this.turnDepartures(still, image, from) : []) departs.set(index, entry);
        continue;
      }
      for (const [index, entry] of departuresFromStart(still.picture, first, first + image.span)) departs.set(index, entry);
    }
    return departs;
  }

  protected turnDepartures(still: StillPicture, image: ImageState, from: { layer: MorphLayer; image: ImageState }): [number, Departure][] {
    const first = image.layer - still.layer;
    if (image.picture) {
      const frame = from.layer.active ? from.layer.shownFrame(from.image) : undefined;
      if (!frame) return [];
      return Array.from({ length: image.span }, (_, k) => [first + k, { parts: [], ...(k === 0 ? { frame } : {}) }]);
    }
    const source = this.turnSource(from);
    return source ? [[first, { parts: [{ source, width: source.width, height: source.height, generation: 0 }] }]] : [];
  }

  protected shownFrame(image: ImageState): DepartingFrame | undefined {
    const view = image.canvas;
    if (!view) {
      const still = this.stills.find((entry) => entry.unders.includes(image));
      const index = still ? image.layer - still.layer : 0;
      return still && this.awaitingAt(still, index) ? still.departs?.get(index)?.frame : undefined;
    }
    if (view.painted === undefined) return undefined;
    const { width, height } = view.canvas;
    const canvas = this.span.ownerDocument.createElement("canvas");
    const context = this.playback.pictureCanvas(canvas);
    if (!context) return undefined;
    canvas.width = width;
    canvas.height = height;
    clearCanvas(context, canvas);
    context.drawImage(view.canvas, 0, 0, width, height);
    return { image: canvas, width, height, generation: ++this.departures };
  }

  protected turnAgain(image: ImageState, from: { layer: MorphLayer; image: ImageState }) {
    const still = this.stills.find((entry) => entry.unders.includes(image));
    if (!still) return;
    const first = image.layer - still.layer;
    const turned = this.turnDepartures(still, image, from);
    if (turned.length === 0) return;
    for (let index = first; index < first + image.span; index++) this.dropDeparture(still, index);
    for (const [index, entry] of turned) {
      (still.departs ??= new Map()).set(index, entry);
      for (const part of entry.parts) if (part.source) this.acquireDeparture(still, index, entry, part, part.source);
    }
    this.repaintStill(still, first, image.span);
  }

  protected turnSource(from: { layer: MorphLayer; image: ImageState }): DepartureSource | undefined {
    if (!from.layer.active) return undefined;
    const still = from.layer.stills.find((entry) => entry.unders.includes(from.image));
    return still ? from.layer.shownSource(still, from.image.layer - still.layer) : undefined;
  }

  protected underAt(still: StillPicture, index: number): ImageState | undefined {
    return still.unders.find((entry) => entry.layer - still.layer <= index && index < entry.layer - still.layer + entry.span);
  }

  protected departureSourceFor(bitmap: PictureBitmap, want: RasterWant): DepartureSource {
    const { source, byText } = this.slicedVectorRequest(bitmap.vector!, want);
    return {
      source,
      byText,
      natural: { width: bitmap.width, height: bitmap.height },
      width: want.width,
      height: want.height,
      ...(want.sliceKey
        ? {
            sliceKey: want.sliceKey,
            slice: want.slice,
            targetWidth: want.targetWidth,
            targetHeight: want.targetHeight,
          }
        : {}),
      sliceGeometry: vectorSliceGeometry(bitmap),
    };
  }

  protected shownSource(still: StillPicture, index: number): DepartureSource | undefined {
    const image = this.underAt(still, index);
    const poses = image?.poses;
    const set = poses?.showing;
    const frame = set && !set.released ? set.frames.get(poses!.shown) : undefined;
    if (frame?.raster && frame.request) return frame.request;
    const departing = still.departs?.get(index)?.parts[0];
    if (departing?.image && this.awaitingAt(still, index)) {
      if (departing.source) return departing.source;
      const bitmap = departing.file?.bitmap;
      if (bitmap?.vector) {
        if (departing.sliceKey && departing.slice && departing.targetWidth && departing.targetHeight) {
          return this.departureSourceFor(bitmap, {
            width: departing.width,
            height: departing.height,
            sliceKey: departing.sliceKey,
            slice: departing.slice,
            targetWidth: departing.targetWidth,
            targetHeight: departing.targetHeight,
          });
        }
        return {
          source: bitmap.vector,
          byText: false,
          natural: { width: bitmap.width, height: bitmap.height },
          width: departing.width,
          height: departing.height,
          sliceGeometry: vectorSliceGeometry(bitmap),
        };
      }
    }
    const bitmap = still.files?.bitmaps.get(index);
    const raster = still.rasters.get(index);
    if (!bitmap?.vector || !raster?.image) return undefined;
    if (raster.slicedSource) {
      return {
        source: raster.slicedSource,
        byText: true,
        natural: { width: bitmap.width, height: bitmap.height },
        width: raster.width,
        height: raster.height,
        ...(raster.sliceKey
          ? {
              sliceKey: raster.sliceKey,
              slice: raster.slice,
              targetWidth: raster.targetWidth,
              targetHeight: raster.targetHeight,
            }
          : {}),
        sliceGeometry: vectorSliceGeometry(bitmap),
      };
    }
    return {
      source: bitmap.vector,
      byText: false,
      natural: { width: bitmap.width, height: bitmap.height },
      width: raster.width,
      height: raster.height,
      sliceGeometry: vectorSliceGeometry(bitmap),
    };
  }

  protected awaitingAt(still: StillPicture, index: number): boolean {
    if (!this.playback.animating) return false;
    const image = this.underAt(still, index);
    if (!image || this.uncomposited(image)) return false;
    if (!image.plays.some((entry) => entry.play.timing.trigger === "change" && (!entry.started || !!entry.occurrence?.unpainted))) return false;
    if (image.picture) return !image.canvas;
    if (!this.posed(still, image) || this.shownPose(image.poses)) return false;
    const poses = image.poses;
    return !(poses && !this.held && !this.stale && poses.shown === REST_POSE && this.readyPoseSet(poses, this.poseShown(poses).want));
  }

  protected finishDepartures() {
    for (const still of this.stills) {
      const ended = [...(still.departs?.keys() ?? [])].filter((index) => !this.awaitingAt(still, index));
      if (ended.length === 0) continue;
      for (const index of ended) this.dropDeparture(still, index);
      for (const view of still.canvases ?? []) if (view.still) this.paintStill(view, view.still, still);
    }
  }

  protected startDepartures(still: StillPicture) {
    for (const [index, entry] of still.departs ?? []) {
      for (const part of entry.parts) {
        if (part.source) this.acquireDeparture(still, index, entry, part, part.source);
        else if (part.file) this.loadDeparture(still, index, entry, part);
      }
    }
  }

  protected loadDeparture(still: StillPicture, index: number, entry: Departure, part: DeparturePart) {
    const file = part.file!;
    void this.playback.picture(file.src).then((bitmap) => {
      if (!this.active || still.departs?.get(index) !== entry) return;
      if (!bitmap || !(bitmap.vector || drawsAsRaster(bitmap))) {
        this.refuseDeparture(still, index);
        return;
      }
      file.bitmap = bitmap;
      this.repaintStill(still, index);
    });
  }

  protected refuseDeparture(still: StillPicture, index: number) {
    if (!still.picture.start?.some((file) => file.layer !== undefined)) {
      this.dropDeparture(still, index);
      this.repaintStill(still, index);
      return;
    }
    this.dropDeparts(still);
    for (const view of still.canvases ?? []) if (view.still) this.paintStill(view, view.still, still);
    this.checkDrawn();
  }

  protected acquireDeparture(still: StillPicture, index: number, entry: Departure, part: DeparturePart, source: DepartureSource) {
    part.busy = true;
    void this.playback
      .raster(source.source, source.natural, source.width, source.height, this.span.ownerDocument, this.forecast, source.byText, this.notes)
      .catch(() => undefined)
      .then((made) => {
        part.busy = false;
        if (!this.active || still.departs?.get(index) !== entry) {
          made?.release();
          return;
        }
        if (!made) {
          if (part.image) {
            part.refused = `${source.width}x${source.height}|${source.sliceKey ?? ""}`;
            return;
          }
          this.refuseDeparture(still, index);
          return;
        }
        part.release?.();
        part.image = made.image;
        part.release = made.release;
        part.width = source.width;
        part.height = source.height;
        part.sliceKey = source.sliceKey;
        part.slice = source.slice;
        part.targetWidth = source.targetWidth;
        part.targetHeight = source.targetHeight;
        part.sliceGeometry = source.sliceGeometry;
        part.generation = ++this.departures;
        this.repaintStill(still, index);
      });
  }

  protected repaintStill(still: StillPicture, first: number, span = 1) {
    for (const view of still.canvases ?? []) {
      if (view.still && view.segment.layers.some((layer) => layer >= first && layer < first + span)) this.paintStill(view, view.still, still);
    }
    this.checkDrawn();
  }

  protected departureAt(still: StillPicture, index: number, wantOf: (bitmap: PictureBitmap) => RasterWant | undefined): Departure | undefined {
    const entry = still.departs?.get(index);
    if (!entry) return undefined;
    if (!this.awaitingAt(still, index)) {
      this.dropDeparture(still, index);
      return undefined;
    }
    for (const part of entry.parts) {
      const bitmap = part.file?.bitmap;
      const want = bitmap?.vector ? wantOf(bitmap) : undefined;
      if (!bitmap || !want || part.busy || sameWant(part, want) || part.refused === `${want.width}x${want.height}|${want.sliceKey ?? ""}`) continue;
      this.acquireDeparture(still, index, entry, part, this.departureSourceFor(bitmap, want));
    }
    return entry;
  }

  protected dropDeparture(still: StillPicture, index: number) {
    const entry = still.departs?.get(index);
    if (!entry) return;
    for (const part of entry.parts) part.release?.();
    still.departs!.delete(index);
    if (still.departs!.size === 0) still.departs = undefined;
  }

  protected departures = 0;

  protected dropDeparts(still: StillPicture) {
    for (const index of [...(still.departs?.keys() ?? [])]) this.dropDeparture(still, index);
  }

  protected async loadStill(still: StillPicture) {
    still.loading = true;
    const loaded = await Promise.all(still.picture.files.map((file) => this.playback.picture(file.src)));
    still.loading = false;
    if (!this.active) return;
    this.settleStill(still, loaded);
    if (still.files || still.undrawn) this.build();
    this.showStill();
    this.checkDrawn();
  }

  protected settleStill(still: StillPicture, loaded: (PictureBitmap | undefined)[]) {
    const bottom = loaded[0];
    if (still.picture.vector) {
      if (loaded.some((bitmap) => bitmap?.animated || bitmap?.profile)) {
        this.fallBack(still, still.picture);
        return;
      }
      const index = loaded.findIndex(
        (bitmap) =>
          !bitmap || bitmap.unread || bitmap.unsized || bitmap.styled !== undefined || bitmap.width !== bottom?.width || bitmap.height !== bottom?.height,
      );
      const refused = index >= 0 ? loaded[index] : undefined;
      if (index >= 0) {
        const reason: UndrawnReason = !refused || refused.unread ? "unread" : refused.unsized ? "unsized" : refused.styled !== undefined ? "styled" : "undrawn";
        this.refuse(still, { reason, file: still.picture.files[index]!.name, ...(refused?.styled !== undefined ? { declaration: refused.styled } : {}) });
        return;
      }
    } else if (
      !bottom ||
      loaded.some(
        (bitmap) =>
          !bitmap ||
          bitmap.animated ||
          bitmap.profile ||
          bitmap.unread ||
          bitmap.unsized ||
          bitmap.styled !== undefined ||
          bitmap.vector !== undefined ||
          bitmap.width !== bottom.width ||
          bitmap.height !== bottom.height,
      )
    ) {
      this.fallBack(still, still.picture);
      return;
    }
    still.files = { bitmaps: new Map(loaded.map((bitmap, index) => [index, bitmap!])), width: bottom!.width, height: bottom!.height, rasters: new Map() };
    const computed = this.computed();
    if (!this.stillPlans(still, computed)) {
      if (still.picture.vector) this.refuse(still, { reason: "undrawn", file: still.picture.files[0]!.name });
      else this.fallBack(still, still.picture);
    }
  }

  protected fallBack(target: { broken?: boolean; unders?: ImageState[] }, picture: { files: { src: string }[] } | undefined) {
    target.broken = true;
    for (const under of target.unders ?? []) this.flushMorphReports(under);
    if (picture) this.playback.keepWhole?.(picture.files.map((file) => file.src));
  }

  protected refuse(still: StillPicture, undrawn: Undrawn) {
    still.undrawn = undrawn;
    still.late = false;
    this.releaseStill(still);
    if (still.unders.length === 0) this.report(still, undrawn);
    for (const under of still.unders) this.flushMorphReports(under);
  }

  protected report(still: StillPicture, undrawn: Undrawn) {
    if (still.reported) return;
    still.reported = true;
    this.reporter?.({
      image: still.picture.name ?? still.picture.files[0]?.name ?? "",
      file: undrawn.file,
      reason: undrawn.reason,
      ...(undrawn.declaration !== undefined ? { declaration: undrawn.declaration } : {}),
      placeholder: true,
    });
  }

  protected reportMorph(image: ImageState, report: MorphStillParams) {
    if (image.inner.length === 0 && this.stills.some((still) => still.unders.includes(image) && !still.broken)) {
      (image.pendingReports ??= []).push(report);
      this.flushMorphReports(image);
      return;
    }
    this.reporter?.(report);
  }

  protected flushMorphReports(image: ImageState | undefined) {
    const pending = image?.pendingReports;
    if (!image || !pending?.length) return;
    const rest = this.stills.find((still) => still.unders.includes(image) && !still.broken);
    if (rest && !rest.undrawn && (rest.loading || !rest.files || [...rest.rasters.values()].some((raster) => raster.busy || !raster.image))) return;
    image.pendingReports = undefined;
    if (rest?.undrawn) return;
    for (const report of pending) this.reporter?.(report);
  }

  protected releaseStill(still: StillPicture) {
    for (const raster of still.rasters.values()) raster.release?.();
    still.rasters.clear();
    this.dropDeparts(still);
  }

  protected canvasPlacement(rect: Rect, dpr: number) {
    let { x, y, width, height } = rect;
    const bounds = this.hostBox();
    if (bounds && bounds.offsetWidth > 0 && Math.abs(bounds.width - bounds.offsetWidth) < 0.5) {
      const snap = (value: number) => Math.round(value * dpr) / dpr;
      const left = snap(bounds.left + x) - bounds.left;
      const top = snap(bounds.top + y) - bounds.top;
      width = snap(bounds.left + x + width) - bounds.left - left;
      height = snap(bounds.top + y + height) - bounds.top - top;
      x = left;
      y = top;
    }
    return { x, y, width, height };
  }

  protected sizing = { zoom: 1, scale: 1, style: 1 };

  protected settleTimer?: number;

  protected slicePoseTimer?: number;

  protected settling = false;

  widen(reach: { zoom?: number; scale?: number }): boolean {
    const zoom = Math.max(this.sizing.zoom, reach.zoom !== undefined && Number.isFinite(reach.zoom) ? reach.zoom : 1);
    const scale = Math.max(this.sizing.scale, reach.scale !== undefined && Number.isFinite(reach.scale) ? reach.scale : 1);
    if (zoom === this.sizing.zoom && scale === this.sizing.scale) return false;
    this.sizing = { ...this.sizing, zoom, scale };
    return true;
  }

  protected relayout() {
    this.settling = true;
    try {
      this.layout();
    } finally {
      this.settling = false;
    }
  }

  protected hostScale(): number {
    const overlay = this.playback.overlay;
    if (!overlay || typeof overlay.getBoundingClientRect !== "function") return 1;
    const zoom = pictureViewOf(overlay).zoom;
    if (!(zoom > 0)) return 1;
    const bounds = overlay.getBoundingClientRect();
    const across = overlay.offsetWidth > 0 && bounds.width > 0 ? bounds.width / overlay.offsetWidth : 0;
    const down = overlay.offsetHeight > 0 && bounds.height > 0 ? bounds.height / overlay.offsetHeight : 0;
    const scale = Math.max(across, down) / zoom;
    return scale > 0 && Number.isFinite(scale) ? scale : 1;
  }

  protected measureStyle() {
    const span = this.span;
    const rect = typeof span.getBoundingClientRect === "function" ? span.getBoundingClientRect() : undefined;
    const zoom = pictureViewOf(span).zoom;
    if (!rect || !(zoom > 0)) return;
    const across = span.offsetWidth > 0 && rect.width > 0 ? rect.width / span.offsetWidth : 0;
    const down = span.offsetHeight > 0 && rect.height > 0 ? rect.height / span.offsetHeight : 0;
    const ratio = Math.max(across, down) / zoom / this.hostScale();
    if (!(ratio > 0) || !Number.isFinite(ratio)) return;
    this.sizing.style = ratio > 1 ? ratio : 1;
  }

  protected styleOf(span: HTMLElement): CSSStyleDeclaration | undefined {
    return span.ownerDocument.defaultView?.getComputedStyle(span);
  }

  protected computed(): CSSStyleDeclaration | undefined {
    return this.styleOf(this.span);
  }

  protected areaOf(computed: CSSStyleDeclaration | undefined) {
    return positioningArea(this.span, computed);
  }

  protected hostBox(): HostBox | undefined {
    return hostBoxOf(this.shadowHost);
  }

  protected rasterSize(natural: { width: number; height: number }, uncapped = false): { width: number; height: number } {
    return fixedSize(natural, this.span.ownerDocument.defaultView as (Window & typeof globalThis) | null, Math.max(1, this.sizing.zoom) * this.sizing.scale, uncapped);
  }

  protected vectorBoundsSize(bitmap: { width: number; height: number; vector?: SvgLayerSource }): { width: number; height: number } {
    return this.rasterSize(bitmap.vector?.intrinsic ?? bitmap, Boolean(bitmap.vector?.intrinsic));
  }

  protected vectorRasterSize(bitmap: { width: number; height: number; vector?: SvgLayerSource }): { width: number; height: number } {
    const size = this.vectorBoundsSize(bitmap);
    const fit = bitmap.vector?.fit;
    if (!fit) return size;
    const content = svgContentRect(fit, size.width, size.height);
    return cappedSize(content.width, content.height);
  }

  protected filesRasterSize(files: PictureFiles): { width: number; height: number } {
    let width = 0;
    let height = 0;
    for (const bitmap of files.bitmaps.values()) {
      const size = bitmap.vector ? this.vectorBoundsSize(bitmap) : this.rasterSize(bitmap);
      width = Math.max(width, size.width);
      height = Math.max(height, size.height);
    }
    return width > 0 && height > 0 ? { width, height } : this.rasterSize(files);
  }

  protected reach(): number {
    return Math.max(pictureZoomReach(this.span), this.sizing.zoom) * this.sizing.scale * this.sizing.style;
  }

  protected settleSoon() {
    const view = this.span.ownerDocument.defaultView;
    if (!view || this.disposed) return;
    if (this.settleTimer !== undefined) view.clearTimeout(this.settleTimer);
    this.settleTimer = view.setTimeout(() => {
      this.settleTimer = undefined;
      if (!this.active || !this.span.isConnected) return;
      this.measureStyle();
      this.relayout();
    }, SETTLE_MS);
  }

  protected readonly resize = new ResizeAhead();

  protected nextWant(want: RasterWant): RasterWant {
    const growth = this.forecast === undefined && this.drawnWaiters.length === 0 ? this.resize.growth(this.playback.now) : undefined;
    const { slice, targetWidth, targetHeight } = want;
    if (!growth || !slice || !targetWidth || !targetHeight) return want;
    const backing = cappedSize(Math.round(want.width * growth.x), Math.round(want.height * growth.y));
    const width = (targetWidth * backing.width) / want.width;
    const height = (targetHeight * backing.height) / want.height;
    return { ...backing, slice, targetWidth: width, targetHeight: height, sliceKey: sliceKeyOf(slice, width, height) };
  }

  protected readonly unpaintable = new WeakSet<object>();

  protected paintNow(picture: object, text: string, { width, height }: RasterWant): SvgLayerRaster | undefined {
    const painted = this.playback.paintSvgLayer(text, width, height, this.span.ownerDocument);
    if (!painted) this.unpaintable.add(picture);
    return painted;
  }

  protected paintWhileResizing(bitmap: PictureBitmap | undefined, raster: { image?: CanvasImageSource; width: number; height: number; sliceKey?: string }, want: RasterWant): { made: SvgLayerRaster; source: SvgLayerSource } | undefined {
    if (this.forecast !== undefined || this.resize.rested || !bitmap?.vector || !want.slice || !raster.image || sameWant(raster, want) || this.unpaintable.has(bitmap)) return undefined;
    const { source } = this.slicedVectorRequest(bitmap.vector, want);
    const made = this.paintNow(bitmap, source.text, want);
    return made && { made, source };
  }

  protected drawAtRest() {
    for (const still of this.stills) {
      for (const [index, raster] of still.rasters) {
        raster.next = undefined;
        this.rasterizeStill(still, index, raster);
      }
    }
    for (const image of this.images) {
      for (const [file, raster] of image.files?.rasters ?? []) {
        raster.next = undefined;
        this.refitRaster(image.files!, file, raster);
      }
    }
  }

  protected settleSlicePosesSoon() {
    const view = this.span.ownerDocument.defaultView;
    if (!view || this.disposed) return;
    if (this.slicePoseTimer !== undefined) view.clearTimeout(this.slicePoseTimer);
    this.slicePoseTimer = view.setTimeout(() => {
      this.slicePoseTimer = undefined;
      if (!this.active || !this.span.isConnected) return;
      this.drawAtRest();
      for (const still of this.stills) {
        for (const image of still.unders) if (image.poses?.still === still) this.wantPoses(image, true);
      }
      for (const image of this.images) {
        for (const inner of image.inner) if (inner.poses) this.wantPoses(inner, true);
      }
    }, SLICE_POSE_SETTLE_MS);
  }

  protected drawnWaiters: (() => void)[] = [];

  get drawn(): boolean {
    if (!this.active) return true;
    if (this.kind === "mask") return this.outlines.every((entry) => entry.state !== "waiting");
    return this.stills.every((still) => this.stillDrawn(still)) && this.images.every((image) => this.canvasDrawn(image));
  }

  whenDrawn(): Promise<void> {
    if (this.drawn) return Promise.resolve();
    return new Promise((resolve) => this.drawnWaiters.push(resolve));
  }

  protected checkDrawn() {
    if (this.kind === "background") this.group.outlinesChanged();
    for (const still of this.stills) {
      if (still.late && this.stillDrawn(still, true)) {
        still.late = false;
        this.build();
      }
    }
    if (!this.drawnWaiters.length || !this.drawn) return;
    for (const resolve of this.drawnWaiters.splice(0)) resolve();
  }

  overdue() {
    if (!this.active) return;
    if (this.outlines.some((entry) => entry.state === "waiting")) {
      for (const entry of this.outlines) {
        entry.late = true;
        if (entry.state === "waiting") entry.state = "none";
      }
      this.paintMask();
    }
    let changed = false;
    for (const still of this.stills) {
      if (this.stillDrawn(still) || still.canvases?.some((view) => view.painted !== undefined)) continue;
      still.late = true;
      changed = true;
      this.report(still, {
        reason: "late",
        file: still.picture.files.find((_, index) => still.files?.bitmaps.get(index)?.vector)?.name ?? still.picture.files[0]!.name,
      });
    }
    for (const image of this.images) {
      if (!image.picture || image.reported || this.canvasDrawn(image)) continue;
      if (this.stills.some((still) => still.unders.includes(image))) continue;
      image.reported = true;
      this.reporter?.({ image: image.plays[0]!.play.ref.image, file: image.picture.files[0]?.name ?? "", reason: "late" });
    }
    if (changed) this.build();
    for (const resolve of this.drawnWaiters.splice(0)) resolve();
  }

  protected stillDrawn(still: StillPicture, ignoreLate = false): boolean {
    if (still.broken || still.undrawn || this.arealess) return true;
    if (still.late && !ignoreLate) return true;
    if (still.loading || !still.files) return !still.loading;
    const canvases = still.canvases;
    if (!canvases) return false;
    if (canvases.some((view) => view.painted === undefined)) return false;
    const ready = (raster: StillRaster) =>
      !raster.busy && !!raster.image && (!raster.want || sameWant(raster, raster.want));
    if (![...still.rasters.values()].every(ready)) return false;
    return still.unders.every((image) => !this.posed(still, image) || this.posesDrawn(image));
  }

  protected canvasDrawn(image: ImageState): boolean {
    if (!image.picture) return true;
    const state = image.slot.state;
    if (state === "idle" || state === "pending") return false;
    if (this.uncomposited(image) || this.arealess) return true;
    if (image.loading && !image.files && !image.broken) return false;
    const view = image.canvas;
    if (!view) return !this.stale;
    if (view.painted === undefined) return false;
    if (!image.inner.every((inner) => this.posesDrawn(inner))) return false;
    return [...view.files.rasters.values()].every((raster) => !raster.busy);
  }

  renew(epoch: number) {
    if (this.content.epoch === epoch || !this.active) return;
    this.content = { ...this.content, epoch };
    this.rekey();
  }

  protected rekey() {
    for (const image of this.images) {
      const keyed = [
        ...image.plays.map((entry) => ({ entry, at: image.layer as number | string })),
        ...image.inner.flatMap((inner) => inner.plays.map((entry) => ({ entry, at: `${image.layer}/${inner.file}` }))),
      ];
      for (const { entry, at } of keyed) {
        if (!entry.occurrence) continue;
        this.playback.letGo(entry.occurrence);
        entry.occurrence = this.playback.occurrenceFor(this.occurrenceKey(entry.play, at), entry.play.timing, entry.play.owner);
      }
    }
    this.render();
  }

  protected occurrenceKey(play: MorphPlay, at: number | string): string {
    return [this.base, at, play.owner ?? getImageThing(play.ref.image), play.morph, play.definition, this.content.epoch].join("|");
  }

  protected occurrencesOf(image: ImageState) {
    return [...image.plays, ...image.inner.flatMap((inner) => inner.plays)];
  }

  get occurrenceKeys(): string[] {
    return this.images.flatMap((image) => this.occurrencesOf(image).flatMap((p) => (p.occurrence ? [p.occurrence.key] : [])));
  }

  protected changed() {
    if (!this.active) return;
    if (!this.span.isConnected) {
      this.dispose();
      return;
    }
    this.stale = true;
    void this.group.changed();
  }

  async prepare() {
    if (!this.stale) return;
    await Promise.all(this.images.map((image) => this.loadPicture(image)));
  }

  protected loadPicture(image: ImageState): Promise<void> {
    const artifact = image.slot.state === "ready" ? image.slot.artifact : undefined;
    if (!image.picture || !artifact || artifact.status !== "live") return Promise.resolve();
    if (image.loading?.artifact === artifact) return image.loading.done;
    releaseFiles(image.files);
    image.files = undefined;
    image.broken = false;
    const done = this.decodePicture(image, image.picture, artifact);
    image.loading = { artifact, done };
    return done;
  }

  protected async decodePicture(image: ImageState, picture: MorphPicture, artifact: MorphArtifact) {
    const model = layeredMorphModel(artifact);
    const files = picture.files;
    const indices = model ? [...new Set([0, ...model.files])] : [];
    if (!model || indices.some((index) => !files[index])) {
      image.broken = true;
      return;
    }
    const loaded = await Promise.all(indices.map((index) => this.playback.picture(files[index]!.src)));
    if (image.loading?.artifact !== artifact) return;
    const bitmaps = new Map<number, PictureBitmap>();
    indices.forEach((index, i) => {
      const bitmap = loaded[i];
      if (bitmap) bitmaps.set(index, bitmap);
    });
    const bottom = bitmaps.get(0);
    const unfaithful = indices.flatMap((index) => {
      const bitmap = bitmaps.get(index);
      const reason = bitmap?.animated
        ? ("animated" as const)
        : bitmap?.profile
          ? ("profile" as const)
          : bitmap?.unread
            ? ("unread" as const)
            : bitmap?.unsized
              ? ("unsized" as const)
              : bitmap?.styled !== undefined
                ? ("styled" as const)
                : undefined;
      return reason ? [{ index, reason }] : [];
    });
    for (const { index, reason } of unfaithful) {
      const declaration = reason === "styled" ? bitmaps.get(index)?.styled : undefined;
      this.reportMorph(image, { image: image.plays[0]!.play.ref.image, file: files[index]!.name, reason, ...(declaration !== undefined ? { declaration } : {}) });
    }
    const declared = svgIntrinsicSize(artifact);
    const width = declared.width || bottom?.width;
    const height = declared.height || bottom?.height;
    if (
      !bottom ||
      !width ||
      !height ||
      unfaithful.length > 0 ||
      bitmaps.size !== indices.length ||
      [...bitmaps.values()].some((bitmap) => bitmap.width !== width || bitmap.height !== height)
    ) {
      image.broken = true;
      return;
    }
    const doc = this.span.ownerDocument;
    const made = await Promise.all(
      [...bitmaps]
        .filter(([, bitmap]) => bitmap.vector)
        .map(async ([index, bitmap]) => {
          const size = this.vectorRasterSize(bitmap);
          const raster = await this.playback
            .raster(bitmap.vector!, { width: bitmap.width, height: bitmap.height }, size.width, size.height, doc, this.forecast, false, this.notes)
            .catch(() => undefined);
          return [index, raster, size] as const;
        }),
    );
    const current = image.loading?.artifact === artifact;
    const refused = made.filter(([, raster]) => !raster);
    if (!current || refused.length > 0) {
      for (const [, raster] of made) raster?.release();
      if (!current) return;
      for (const [index] of refused) {
        this.reportMorph(image, { image: image.plays[0]!.play.ref.image, file: files[index]!.name, reason: "undrawn" });
      }
      image.broken = true;
      return;
    }
    const rasters = new Map<number, FileRaster>();
    for (const [index, raster, size] of made) rasters.set(index, { image: raster!.image, release: raster!.release, ...size });
    image.files = { model, bitmaps, width, height, rasters };
  }

  commit() {
    if (!this.active || !this.stale) return;
    this.stale = false;
    if (!this.span.isConnected) {
      this.dispose();
      return;
    }
    if (this.kind === "mask") return;
    if (!this.held) this.startChanges();
    this.build();
    this.showStill();
    this.playback.track(this);
  }

  paintedChanges(): boolean {
    if (this.frozen || this.disposed) return false;
    const waiting = this.images.filter((image) => image.plays.some(({ occurrence }) => occurrence?.unpainted));
    if (waiting.length === 0 || this.hidden()) return false;
    const shown = waiting.filter((image) => this.changeShown(image));
    for (const image of shown) {
      for (const { occurrence } of image.plays) if (occurrence) this.playback.painted(occurrence);
    }
    this.finishDepartures();
    return shown.length > 0;
  }

  holdsChange(): boolean {
    if (this.frozen || this.disposed) return false;
    return this.images.some((image) => image.plays.some(({ occurrence }) => !!occurrence?.unpainted && !occurrence.preempted));
  }

  changing(): boolean {
    return this.changes().length > 0;
  }

  changeLeft(): number {
    if (!this.playback.animating) return 0;
    return 1000 * Math.max(0, ...this.changes().map((occurrence) => this.playback.changeLeft(occurrence)));
  }

  protected changes(): Occurrence[] {
    if (this.frozen || this.disposed) return [];
    return this.images.flatMap((image) =>
      image.plays.flatMap(({ play, started, occurrence }) => {
        if (!started || !occurrence || occurrence.preempted || play.timing.trigger !== "change") return [];
        const head = this.playback.playhead(occurrence);
        return occurrence.unpainted || head.phase === "waiting" || (head.phase === "playing" && head.play === 0) ? [occurrence] : [];
      }),
    );
  }

  protected hidden(): boolean {
    if (!this.span.isConnected) return true;
    const view = this.span.ownerDocument.defaultView;
    if (!view) return false;
    if (view.getComputedStyle(this.span).visibility === "hidden") return true;
    for (let el: Element | null = this.span; el; el = el.parentElement) {
      const style = view.getComputedStyle(el);
      if (style.display === "none") return true;
      if (style.display !== "contents" && style.opacity !== "" && Number(style.opacity) === 0 && !fadeBegun(el)) return true;
    }
    return false;
  }

  protected changeShown(image: ImageState): boolean {
    if (this.arealess) return false;
    const poses = image.poses;
    if (poses) {
      const want = this.poseShown(poses).want;
      const set =
        poses.showing ??
        (poses.shown === REST_POSE ? (this.readyPoseSet(poses, want) ?? this.compatiblePoseSet(poses, want, true)) : undefined);
      const painted = poses.still
        ? !!poses.still.canvases?.some((view) => view.segment.layers.includes(poses.index) && view.painted !== undefined)
        : image.canvas?.painted !== undefined;
      if (set && !set.released && poseSetFinished(set) && painted) return true;
    } else if (image.canvas?.painted !== undefined) {
      return true;
    }
    return this.drawn;
  }

  protected startChanges() {
    for (const image of this.images) {
      if (image.slot.state !== "ready" || image.slot.artifact?.status !== "live" || (image.picture && (!image.files || image.broken))) continue;
      for (const entry of image.plays) {
        if (entry.started || !entry.occurrence || entry.play.timing.trigger !== "change") continue;
        entry.started = true;
        this.playback.startChange(entry.occurrence, image.resume);
      }
    }
  }

  protected outlines: MaskOutline[] = [];

  protected paintMask() {
    if (this.outlines.length === 0) return;
    const layers = [...this.layers];
    for (const entry of this.outlines) {
      if (entry.state === "css") continue;
      const { layer, span } = entry.picture;
      for (let k = 0; k < span; k++) layers[layer + k] = "none";
      layers[layer] = entry.shown?.outline.url ? `url("${entry.shown.outline.url}")` : HIDDEN_MASK_IMAGE;
    }
    const value = [...layers].reverse().join(", ");
    if (this.span.style.getPropertyValue("mask-image") === value) return;
    this.span.style.setProperty("mask-image", value);
    this.keepIntrinsicSize(this.outlineSizes());
  }

  protected outlineSizes(): { cssIndex: number; natural: { width: number; height: number } }[] {
    return this.outlines.flatMap((entry) =>
      entry.state !== "css" && entry.shown?.outline.url && entry.natural ? [{ cssIndex: this.layers.length - 1 - entry.picture.layer, natural: entry.natural }] : [],
    );
  }

  protected maskSized = false;

  protected resizeMask() {
    if (this.maskSized) {
      this.span.style.removeProperty("mask-size");
      this.maskSized = false;
    }
    this.keepIntrinsicSize(this.outlineSizes());
  }

  protected keepIntrinsicSize(sized: { cssIndex: number; natural: { width: number; height: number } }[]) {
    if (sized.length === 0) return;
    const computed = this.span.ownerDocument.defaultView?.getComputedStyle(this.span);
    const list = computed?.getPropertyValue("mask-size") || computed?.getPropertyValue("-webkit-mask-size") || "";
    const count = this.layers.length;
    const sizes = Array.from({ length: count }, (_, cssIndex) => layerValue(list, cssIndex) || "auto");
    let changed = false;
    for (const { cssIndex, natural } of sized) {
      const parts = sizes[cssIndex]!.split(/\s+/);
      if (!parts.every((part) => part === "auto")) continue;
      sizes[cssIndex] = `${natural.width}px ${natural.height}px`;
      changed = true;
    }
    if (changed) {
      this.span.style.setProperty("mask-size", sizes.join(", "));
      this.maskSized = true;
    }
  }

  protected startOutlines() {
    for (const picture of this.pictures) {
      if (picture.span < 1 || picture.files.length !== picture.span || picture.layer < 0 || picture.layer + picture.span > this.layers.length) continue;
      this.outlines.push({ picture, state: "waiting" });
    }
    this.refreshOutlines();
  }

  outlineSource(picture: LayeredPicture): OutlineSource | undefined {
    if (this.kind !== "background" || !this.active) return undefined;
    const still = this.stills.find(
      (entry) =>
        entry.layer === picture.layer &&
        entry.span === picture.span &&
        entry.picture.files.length === picture.files.length &&
        entry.picture.files.every((file, index) => file.src === picture.files[index]!.src),
    );
    if (!still) return this.morphOutline(picture);
    if (still.broken) return { state: "css" };
    if (still.undrawn) return { state: "none" };
    const files = still.files;
    const unready = this.arealess ? ({ state: "css" } as const) : ({ state: still.late ? "none" : "waiting" } as const);
    if (still.loading || !files) return unready;
    const layers: OutlineLayer[] = [...files.bitmaps.keys()]
      .sort((a, b) => a - b)
      .map((index) => ({ bitmap: files.bitmaps.get(index)!, raster: still.rasters.get(index) }));
    return this.readyOutline(picture, files, layers) ?? unready;
  }

  protected morphOutline(picture: LayeredPicture): OutlineSource | undefined {
    const image = this.images.find((entry) => entry.picture && entry.layer === picture.layer && entry.span === picture.span);
    if (!image?.picture) return undefined;
    if (this.uncomposited(image)) return { state: "css" };
    const files = image.files;
    if (!files) return this.arealess ? { state: "css" } : { state: image.reported ? "none" : "waiting" };
    const layers: OutlineLayer[] = [];
    for (const file of picture.files) {
      const index = image.picture.files.findIndex((entry) => entry.src === file.src);
      const bitmap = (index >= 0 ? files.bitmaps.get(index) : undefined) ?? this.playback.pictureNow(file.src);
      if (!bitmap || (bitmap.vector && !files.rasters.get(index))) return { state: "css" };
      layers.push({ bitmap, ...(bitmap.vector ? { raster: files.rasters.get(index) } : {}) });
    }
    return this.readyOutline(picture, files, layers) ?? { state: "css" };
  }

  protected readyOutline(
    picture: LayeredPicture,
    files: PictureFiles,
    layers: OutlineLayer[],
  ): OutlineSource | undefined {
    const sources: PictureBitmap[] = [];
    let width = 0;
    let height = 0;
    for (const { bitmap, raster } of layers) {
      if (!bitmap.vector) {
        sources.push(bitmap);
        continue;
      }
      if (!raster?.image) return undefined;
      sources.push({ ...bitmap, image: raster.image, box: undefined });
      const size = bitmap.vector.fit ? this.vectorBoundsSize(bitmap) : raster;
      width = Math.max(width, size.width);
      height = Math.max(height, size.height);
    }
    if (!(width > 0 && height > 0)) {
      const shrink = files.width * files.height > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (files.width * files.height)) : 1;
      width = Math.max(1, Math.round(files.width * shrink));
      height = Math.max(1, Math.round(files.height * shrink));
    }
    return {
      state: "ready",
      key: `${picture.files.map((file) => file.src).join("\n")}|${width}x${height}`,
      width,
      height,
      natural: { width: files.width, height: files.height },
      draw: (context) => {
        for (const source of sources) drawPicture(context, source, 0, 0, width, height);
      },
    };
  }

  refreshOutlines() {
    if (this.kind !== "mask" || !this.active || this.outlines.length === 0) return;
    for (const entry of this.outlines) {
      const source = this.group.outlineOf(entry.picture);
      const held = entry.shown ?? entry.pending;
      if (!source) {
        if (!held && entry.state === "waiting") entry.state = "css";
        continue;
      }
      if (source.state === "ready") {
        entry.natural = source.natural;
        if (held && (held.outline.key === source.key || (held.outline.width >= source.width && held.outline.height >= source.height))) continue;
        entry.pending?.release();
        const outline = this.playback.outline(source, this.forecast, this.notes);
        entry.pending = outline;
        if (!entry.shown) entry.state = entry.late ? "none" : "waiting";
        void outline.outline.ready.then((url) => this.landOutline(entry, outline, url));
        continue;
      }
      if (source.state === "waiting") {
        if (!held) entry.state = entry.late ? "none" : "waiting";
        continue;
      }
      this.dropOutline(entry);
      entry.state = source.state;
    }
    this.paintMask();
    this.checkDrawn();
  }

  protected landOutline(entry: MaskOutline, outline: OutlineHold, url: string | undefined) {
    if (entry.pending !== outline) return;
    entry.pending = undefined;
    if (!this.active || !url) {
      outline.release();
      if (this.active && !entry.shown) entry.state = "css";
    } else {
      entry.shown?.release();
      entry.shown = outline;
      entry.state = "shown";
    }
    if (!this.active) return;
    this.paintMask();
    this.checkDrawn();
  }

  protected dropOutline(entry: MaskOutline) {
    entry.pending?.release();
    entry.shown?.release();
    entry.pending = undefined;
    entry.shown = undefined;
  }

  protected build() {
    this.releaseMotions();
    const carried = new Map<ImageState, CanvasView>();
    for (const image of this.images) {
      if (image.canvas) carried.set(image, image.canvas);
      image.canvas = undefined;
      for (const inner of image.inner) {
        if (inner.poses && inner.poses.artifact !== this.liveArtifact(inner.slot)) this.releasePoses(inner);
      }
      const still = image.poses?.still;
      if (image.poses && (image.poses.artifact !== this.liveArtifact(image.slot) || !still || !this.posed(still, image))) this.releasePoses(image);
    }
    const ready = this.images.filter(
      (image) =>
        image.slot.state === "ready" &&
        image.slot.artifact?.status === "live" &&
        (!image.picture || (!!image.files && !image.broken)),
    );
    const doc = this.span.ownerDocument;
    const computed = this.computed();
    const canvases = new Map<ImageState, CanvasView>();
    for (const image of ready) {
      if (!image.picture || !this.pictureRect(image.files, image.layer, computed)) continue;
      const canvas = this.canvasView(image, doc);
      const old = carried.get(image);
      if (canvas && old?.files === canvas.files && old.snap) canvas.snap = old.snap;
      if (canvas) canvases.set(image, canvas);
      else image.broken = true;
    }
    for (const image of this.images) if (image.picture && this.uncomposited(image)) this.playback.keepWhole?.(image.picture.files.map((file) => file.src));
    const stills = this.stills.filter(
      (still) =>
        !still.broken &&
        (still.undrawn ||
          still.late ||
          (!!still.files && still.unders.every((image) => this.uncomposited(image) || (image.picture ? !canvases.has(image) : this.posed(still, image))))),
    );
    const unlisted = this.images.filter(
      (image) =>
        !image.picture &&
        (image.slot.state === "ready" || image.slot.state === "failed") &&
        !this.stills.some((still) => image.layer >= still.layer && image.layer < still.layer + still.span),
    );
    if (!canvases.size && !stills.length && !unlisted.length && !this.stills.some((rest) => this.composedUnder(rest))) {
      this.unbuild();
      return;
    }
    if (!this.shadowHost) {
      const host = doc.createElement("span");
      host.className = "morph";
      host.setAttribute("style", HOST_STYLE);
      host.attachShadow({ mode: "open" });
      this.span.insertBefore(host, this.span.firstChild);
      this.shadowHost = host;
    }
    const root = this.shadowHost.shadowRoot!;
    root.replaceChildren();
    this.statics = [];
    const count = this.layers.length;
    const still = (i: number) => {
      const div = doc.createElement("div");
      this.statics.push({ div, layer: i });
      root.appendChild(div);
    };
    for (let i = 0; i < count; i++) {
      const state = ready.find((image) => image.layer === i);
      const canvas = state ? canvases.get(state) : undefined;
      const alone = unlisted.find((image) => image.layer === i);
      if (state && canvas) {
        state.canvas = canvas;
        root.appendChild(canvas.box);
        i += Math.min(state.span, count - i) - 1;
        continue;
      }
      const picture = stills.find((entry) => entry.layer === i);
      if (picture) {
        const span = Math.min(picture.span, count - i);
        if (picture.undrawn || picture.late) {
          if (picture.undrawn) this.report(picture, picture.undrawn);
          if (picture.late && picture.files) this.stillCanvases(picture, computed, doc);
          if (this.playback.placeholders) root.appendChild(this.placeholder(picture, doc));
        } else if (this.stillCanvases(picture, computed, doc)) {
          for (const view of picture.canvases!) root.appendChild(view.box);
        } else if (picture.picture.vector) {
          this.refuse(picture, { reason: "undrawn", file: picture.picture.files[0]!.name });
          if (this.playback.placeholders) root.appendChild(this.placeholder(picture, doc));
        } else {
          this.fallBack(picture, picture.picture);
          for (let k = 0; k < span; k++) still(i + k);
        }
        for (const image of picture.unders) if (this.posed(picture, image)) this.preparePoses(image, image, image.layer - picture.layer, picture);
        i += span - 1;
        continue;
      }
      if (alone) {
        const name = alone.plays[0]!.play.ref.image;
        const undrawn: Undrawn = { reason: "unlisted", file: name };
        if (!alone.reported) {
          alone.reported = true;
          this.reporter?.({ image: name, file: name, reason: undrawn.reason, placeholder: true });
        }
        if (this.playback.placeholders) root.appendChild(this.placeholderBox(name, undrawn, doc));
        continue;
      }
      if (this.stills.some((entry) => !entry.broken && i >= entry.layer && i < entry.layer + entry.span)) continue;
      still(i);
    }
    for (const rest of this.stills) {
      if (this.composedUnder(rest) && !rest.canvases?.some((view) => view.box.isConnected)) this.stillCanvases(rest, computed, doc);
    }
    for (const image of this.images) {
      if (!image.canvas) for (const inner of image.inner) this.releasePoses(inner);
    }
    this.span.style.setProperty("background-image", this.layers.map(() => "none").join(", "));
    this.layout();
    this.render();
    this.playback.watchShown();
    this.checkDrawn();
  }

  protected stillCanvases(picture: StillPicture, computed: CSSStyleDeclaration | undefined, doc: Document): boolean {
    const files = picture.files;
    if (!files) return false;
    const plans = this.stillPlans(picture, computed);
    const segments = plans ? this.stillSegments(plans) : [{ blend: "normal", layers: [...files.bitmaps.keys()] }];
    const signature = JSON.stringify(segments);
    if (!picture.canvases || picture.segments !== signature) {
      const views = segments.map((segment) => this.stillCanvas(files, segment, doc));
      picture.canvases = views.every((view) => view) ? (views as StillCanvas[]) : undefined;
      picture.segments = signature;
    }
    if (picture.canvases) this.sizeObjects(picture);
    return !!picture.canvases;
  }

  protected placeholder(picture: StillPicture, doc: Document): HTMLElement {
    const undrawn = picture.undrawn ?? { reason: "late" as const, file: picture.picture.files[0]?.name ?? "" };
    return this.placeholderBox(picture.picture.name ?? undrawn.file, undrawn, doc);
  }

  protected placeholderBox(title: string, undrawn: Undrawn, doc: Document): HTMLElement {
    const box = doc.createElement("div");
    box.setAttribute("data-undrawn", undrawn.reason);
    box.setAttribute(
      "style",
      "position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:8px;overflow:hidden;border:2px dashed rgba(255,255,255,0.75);outline:1px solid rgba(0,0,0,0.6);outline-offset:-3px;background:rgba(40,40,48,0.55);color:#fff;font:12px/1.3 system-ui,sans-serif;text-align:center;text-shadow:0 1px 2px #000",
    );
    const name = doc.createElement("div");
    name.setAttribute("style", "font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
    name.textContent = title;
    const why = doc.createElement("div");
    why.setAttribute("style", "max-width:100%;opacity:0.9");
    why.textContent =
      undrawn.reason === "styled" && undrawn.declaration
        ? `Its SVG root is styled with ${undrawn.declaration}, which the player cannot draw.`
        : UNDRAWN_LINES[undrawn.reason];
    box.append(name, why);
    return box;
  }

  protected layerBoxes(computed: CSSStyleDeclaration | undefined): LayerBoxes {
    const area = this.areaOf(computed);
    const px = (name: string) => Number.parseFloat(computed?.getPropertyValue(name) ?? "") || 0;
    const width = Number.isFinite(area.width) ? area.width : 0;
    const height = Number.isFinite(area.height) ? area.height : 0;
    const [bl, br, bt, bb] = ["left", "right", "top", "bottom"].map((side) => px(`border-${side}-width`)) as [number, number, number, number];
    const [pl, pr, pt, pb] = ["left", "right", "top", "bottom"].map((side) => px(`padding-${side}`)) as [number, number, number, number];
    return {
      border: { x: 0 - bl, y: 0 - bt, width: width + bl + br, height: height + bt + bb },
      padding: { x: 0, y: 0, width, height },
      content: { x: pl, y: pt, width: Math.max(0, width - pl - pr), height: Math.max(0, height - pt - pb) },
    };
  }

  protected stillSegments(plans: LayerPaint[]): StillSegment[] {
    const segments: StillSegment[] = [];
    plans.forEach((plan, index) => {
      const last = segments.at(-1);
      if (plan.blend === "normal" && last?.blend === "normal") last.layers.push(index);
      else segments.push({ blend: plan.blend, layers: [index] });
    });
    return segments;
  }

  protected composedUnder(still: StillPicture): boolean {
    return still.unders.some((image) => !this.uncomposited(image)) && !!still.files && !still.broken && !still.undrawn;
  }

  protected cornerRadii(computed: CSSStyleDeclaration | undefined, boxes: LayerBoxes, box: Rect): number[] {
    const border = boxes.border;
    const radii = ["top-left", "top-right", "bottom-right", "bottom-left"].flatMap((corner) => {
      const [x = "0", y = x] = splitTopLevel((computed?.getPropertyValue(`border-${corner}-radius`) ?? "").trim());
      return [cssLength(x, border.width) ?? 0, cssLength(y, border.height) ?? 0];
    });
    const sums = [
      [border.width, radii[0]! + radii[2]!],
      [border.width, radii[6]! + radii[4]!],
      [border.height, radii[1]! + radii[7]!],
      [border.height, radii[3]! + radii[5]!],
    ];
    const reduce = Math.min(1, ...sums.map(([side, sum]) => (sum! > 0 ? side! / sum! : 1)));
    const left = box.x - border.x;
    const top = box.y - border.y;
    const right = border.x + border.width - (box.x + box.width);
    const bottom = border.y + border.height - (box.y + box.height);
    const insets = [left, top, right, top, right, bottom, left, bottom];
    return radii.map((radius, index) => Math.max(0, radius * reduce - insets[index]!));
  }

  protected stillPlans(still: StillPicture, computed: CSSStyleDeclaration | undefined): LayerPaint[] | undefined {
    const files = still.files;
    if (!files) return undefined;
    const boxes = this.layerBoxes(computed);
    const count = this.layers.length;
    const value = (name: string, k: number) => (computed ? layerValue(computed.getPropertyValue(name), count - 1 - (still.layer + k)) : "");
    const plans: LayerPaint[] = [];
    for (let k = 0; k < still.span; k++) {
      const plan = layerPaint(
        {
          size: value("background-size", k),
          position: value("background-position", k),
          repeat: value("background-repeat", k) || "no-repeat",
          origin: value("background-origin", k),
          clip: value("background-clip", k) === "text" ? "border-box" : value("background-clip", k),
          blend: value("background-blend-mode", k),
        },
        boxes,
        { width: files.width, height: files.height },
      );
      if (!plan) return undefined;
      plans.push({ ...plan, radii: this.cornerRadii(computed, boxes, plan.clip) });
    }
    return plans;
  }

  protected placeStill(still: StillPicture, computed: CSSStyleDeclaration | undefined) {
    const views = still.canvases;
    const files = still.files;
    const plans = this.stillPlans(still, computed);
    if (!views || !files || !plans) return;
    if (JSON.stringify(this.stillSegments(plans)) !== still.segments) {
      this.build();
      return;
    }
    const area = this.layerBoxes(computed).padding;
    if (!(area.width > 0 && area.height > 0)) return;
    const win = this.span.ownerDocument.defaultView;
    const dpr = win?.devicePixelRatio && win.devicePixelRatio > 0 ? win.devicePixelRatio : 1;
    const boxSize = `${area.width}x${area.height}`;
    const painted = views.some((view) => view.painted !== undefined);
    const resized = views.some((view) => view.boxSize !== boxSize);
    if (painted && !this.settling && !resized) {
      const changed = views.some((view) => {
        const last = view.still;
        if (!last) return false;
        const wanted = this.stillBacking(still, plans, { width: last.backing.w / last.unitX, height: last.backing.h / last.unitY }, dpr);
        return (
          wanted.w > last.backing.w ||
          wanted.h > last.backing.h ||
          wanted.w < last.backing.w - 1 ||
          wanted.h < last.backing.h - 1
        );
      });
      if (changed) this.settleSoon();
      for (const view of views) {
        if (view.still) {
          view.still = { ...view.still, plans: view.segment.layers.map((index) => plans[index]!) };
          this.wantRasters(still, view, view.still);
          this.paintStill(view, view.still, still);
        }
      }
      return;
    }
    if (!painted || resized) this.measureStyle();
    const place = this.stillPlacement(still, plans, area, dpr);
    for (const view of views) {
      const blended = view.segment.blend !== "normal" ? `;mix-blend-mode:${view.segment.blend}` : "";
      const style = `position:absolute;left:${place.left}px;top:${place.top}px;width:${place.width}px;height:${place.height}px${blended}`;
      if (view.box.getAttribute("style") !== style) view.box.setAttribute("style", style);
      view.boxSize = boxSize;
      view.still = this.stillPaint(view, plans, place);
      this.wantRasters(still, view, view.still);
    }
    for (const view of views) this.paintStill(view, view.still!, still);
  }

  protected stillPlacement(still: StillPicture, plans: LayerPaint[], area: { width: number; height: number }, dpr: number) {
    let left = 0;
    let top = 0;
    let { width, height } = area;
    const bounds = this.hostBox();
    if (bounds && bounds.offsetWidth > 0 && Math.abs(bounds.width - bounds.offsetWidth) < 0.5) {
      const snap = (value: number) => Math.round(value * dpr) / dpr;
      left = snap(bounds.left) - bounds.left;
      top = snap(bounds.top) - bounds.top;
      width = snap(bounds.left + width) - bounds.left - left;
      height = snap(bounds.top + height) - bounds.top - top;
    }
    const { w, h } = this.stillBacking(still, plans, { width, height }, dpr);
    return { left, top, width, height, w, h };
  }

  protected stillPaint(view: StillCanvas, plans: LayerPaint[], place: ReturnType<MorphLayer["stillPlacement"]>): StillPaint {
    const { left, top, width, height, w, h } = place;
    return {
      plans: view.segment.layers.map((index) => plans[index]!),
      layers: view.segment.layers,
      left,
      top,
      unitX: w / width,
      unitY: h / height,
      backing: { w, h },
    };
  }

  protected stillBacking(still: StillPicture, plans: LayerPaint[], box: { width: number; height: number }, dpr: number) {
    const effectiveDpr = dpr * this.hostScale();
    const files = still.files!;
    const drawn = still.picture.vector ? this.filesRasterSize(files) : files;
    const tiles = plans.flatMap((plan) => [...plan.tiles.slice(0, 1), ...(plan.pattern ? [plan.pattern.tile] : [])]);
    const resolution = Math.max(
      0,
      ...tiles.map((tile) => Math.max(tile.width > 0 ? drawn.width / tile.width : 0, tile.height > 0 ? drawn.height / tile.height : 0)),
    );
    const scale = Math.max(1, Math.min(this.reach(), resolution / effectiveDpr));
    const pixels = Math.max(1, box.width * effectiveDpr * scale) * Math.max(1, box.height * effectiveDpr * scale);
    const shrink = pixels > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / pixels) : 1;
    return { w: Math.max(1, Math.round(box.width * effectiveDpr * scale * shrink)), h: Math.max(1, Math.round(box.height * effectiveDpr * scale * shrink)) };
  }

  protected rasterWant(view: StillCanvas, paint: StillPaint, at: number): RasterWant | undefined {
    return this.bitmapWant(view.files.bitmaps.get(paint.layers[at]!), paint, at);
  }

  protected bitmapWant(bitmap: PictureBitmap | undefined, paint: StillPaint, at: number): RasterWant | undefined {
    const plan = paint.plans[at];
    if (!bitmap?.vector || !plan) return undefined;
    const tile = plan.pattern?.tile ?? plan.tiles[0];
    if (!tile) return undefined;
    const slice = this.imageSlice();
    if (!slice || !(tile.width > 0 && tile.height > 0)) {
      return this.vectorRasterSize(bitmap);
    }
    const rawBackingW = Math.max(1, Math.round(tile.width * paint.unitX));
    const rawBackingH = Math.max(1, Math.round(tile.height * paint.unitY));
    const backing = cappedSize(rawBackingW, rawBackingH);
    const targetWidth = paint.unitX > 0 ? rawBackingW / paint.unitX : tile.width;
    const targetHeight = paint.unitY > 0 ? rawBackingH / paint.unitY : tile.height;
    return {
      width: backing.width,
      height: backing.height,
      slice,
      targetWidth,
      targetHeight,
      sliceKey: sliceKeyOf(slice, targetWidth, targetHeight),
    };
  }

  protected wantRasters(still: StillPicture, view: StillCanvas, paint: StillPaint) {
    paint.layers.forEach((index, at) => {
      const want = this.rasterWant(view, paint, at);
      if (!want) return;
      let raster = still.rasters.get(index);
      if (!raster) {
        raster = { width: 0, height: 0 };
        still.rasters.set(index, raster);
      }
      raster.want = want;
      const painted = this.paintWhileResizing(still.files?.bitmaps.get(index), raster, want);
      if (painted) {
        raster.next = undefined;
        installRaster(raster, want, painted.made);
        raster.slicedSource = painted.source;
        return;
      }
      raster.next = this.nextWant(want);
      if (raster.next !== want) this.settleSlicePosesSoon();
      this.rasterizeStill(still, index, raster);
    });
    this.wantStillPoses(still);
  }

  protected rasterizeStill(still: StillPicture, index: number, raster: StillRaster) {
    const want = raster.next ?? raster.want;
    const bitmap = still.files?.bitmaps.get(index);
    if (raster.busy || !want || !bitmap?.vector || still.undrawn) return;
    if (raster.image && sameWant(raster, want)) return;
    raster.busy = true;
    const { source, byText } = this.slicedVectorRequest(bitmap.vector, want);
    void this.playback
      .raster(source, { width: bitmap.width, height: bitmap.height }, want.width, want.height, this.span.ownerDocument, this.forecast, byText, this.notes)
      .catch(() => undefined)
      .then((made) => {
        raster.busy = false;
        if (!this.active || still.rasters.get(index) !== raster) {
          made?.release();
          return;
        }
        this.landRaster(still, index, raster, want, made, byText ? source : undefined);
      });
  }

  protected landRaster(
    still: StillPicture,
    index: number,
    raster: StillRaster,
    want: RasterWant,
    made: SvgLayerRaster | undefined,
    slicedSource?: SvgLayerSource,
  ) {
    if (!made) {
      this.refuse(still, { reason: "undrawn", file: still.picture.files[index]!.name });
      this.build();
      this.checkDrawn();
      return;
    }
    const latest = raster.next ?? raster.want;
    if (raster.image && latest && sameWant(raster, latest) && !sameWant(latest, want)) {
      made.release();
      this.checkDrawn();
      return;
    }
    installRaster(raster, want, made);
    raster.slicedSource = slicedSource;
    for (const view of still.canvases ?? []) {
      if (view.still && view.segment.layers.includes(index)) this.paintStill(view, view.still, still);
    }
    const wanted = raster.next ?? raster.want;
    if (wanted && !sameWant(wanted, want)) {
      this.rasterizeStill(still, index, raster);
      return;
    }
    this.wantStillPoses(still);
    for (const under of still.unders) this.flushMorphReports(under);
    this.checkDrawn();
  }

  protected stillPieces(view: StillCanvas, still: StillPaint, picture: StillPicture): StillPieces | undefined {
    const pieces = new StillPieces();
    for (const [at, index] of still.layers.entries()) {
      const bitmap = view.files.bitmaps.get(index);
      if (!bitmap) continue;
      const raster = bitmap.vector ? picture.rasters.get(index) : undefined;
      const want = raster?.want;
      if (bitmap.vector && (!raster?.image || !want || (!want.slice && !raster.sliceKey && !sameWant(raster, want)))) return undefined;
      const pose = bitmap.vector ? this.poseRaster(picture, index) : undefined;
      const wantOf = (own: PictureBitmap) => this.bitmapWant(own, still, at);
      const departing = pose ? undefined : this.departureAt(picture, index, wantOf);
      if (departing) {
        if (!pieces.depart(index, departing, bitmap, want, wantOf)) return undefined;
        continue;
      }
      if (!raster?.image || !want) continue;
      const bends = picture.unders.some((under) => under.poses?.still === picture && under.poses.index === index);
      pieces.show(index, bitmap, want, { ...(pose ?? { ...raster, image: raster.image }), stretched: pose ? true : bends && raster.slice !== undefined });
      pieces.drawn.push(`${index}:${raster.width}x${raster.height}:${raster.sliceKey ?? ""}>${want.sliceKey ?? ""}${pose ? `:${pose.id}@${pose.width}x${pose.height}` : ""}`);
    }
    return pieces;
  }

  protected paintStill(view: StillCanvas, still: StillPaint, picture: StillPicture) {
    const { canvas, context } = view;
    const smooth = view.smooth !== false;
    const sliceSpec = this.imageSlice();
    const sliceSig = sliceSpec ? formatImageSlice(sliceSpec) : "";
    const pieces = this.stillPieces(view, still, picture);
    if (!pieces) return;
    const { sources, sizes, reslices, drawn } = pieces;
    if (canvas.width !== still.backing.w || canvas.height !== still.backing.h) {
      canvas.width = still.backing.w;
      canvas.height = still.backing.h;
    }
    const device = (r: Rect): Rect => {
      const x = Math.round((r.x - still.left) * still.unitX);
      const y = Math.round((r.y - still.top) * still.unitY);
      return {
        x,
        y,
        width: Math.round((r.x + r.width - still.left) * still.unitX) - x,
        height: Math.round((r.y + r.height - still.top) * still.unitY) - y,
      };
    };
    const plans = still.plans.map((plan) => ({
      clip: device(plan.clip),
      radii: (plan.radii ?? []).map((radius, index) => radius * (index % 2 === 0 ? still.unitX : still.unitY)),
      tiles: plan.tiles.map(device),
      pattern: plan.pattern
        ? {
            repeatX: plan.pattern.repeatX,
            repeatY: plan.pattern.repeatY,
            tile: {
              x: (plan.pattern.tile.x - still.left) * still.unitX,
              y: (plan.pattern.tile.y - still.top) * still.unitY,
              width: plan.pattern.tile.width * still.unitX,
              height: plan.pattern.tile.height * still.unitY,
            },
            stepX: plan.pattern.stepX * still.unitX,
            stepY: plan.pattern.stepY * still.unitY,
          }
        : undefined,
    }));
    const key = `${canvas.width}x${canvas.height}|${smooth}|${sliceSig}|${still.layers.join(",")}|${drawn.join(",")}|${JSON.stringify(plans)}`;
    if (view.painted === key) return;
    view.painted = key;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = smooth;
    const covers = (r: Rect) => r.x <= 0 && r.y <= 0 && r.x + r.width >= canvas.width && r.y + r.height >= canvas.height;
    const doc = this.span.ownerDocument;
    const Matrix = doc.defaultView?.DOMMatrix;
    const strokes = plans.flatMap((plan, index) => {
      const layer = still.layers[index]!;
      return pieces.namesOf(layer).map((piece) => ({ plan, piece, own: view.files.bitmaps.get(layer) }));
    });
    strokes.forEach(({ plan, piece, own }) => {
      const bitmap = sources.get(piece) ?? own;
      if (!bitmap) return;
      const rounded = plan.radii.some((radius) => radius > 0) && !!context.roundRect;
      const clipped = (rounded || !covers(plan.clip)) && !!(context.save && context.beginPath && context.rect && context.clip && context.restore);
      if (clipped) {
        context.save!();
        context.beginPath!();
        if (rounded) {
          const r = plan.radii;
          context.roundRect!(plan.clip.x, plan.clip.y, plan.clip.width, plan.clip.height, [
            { x: r[0]!, y: r[1]! },
            { x: r[2]!, y: r[3]! },
            { x: r[4]!, y: r[5]! },
            { x: r[6]!, y: r[7]! },
          ]);
        } else {
          context.rect!(plan.clip.x, plan.clip.y, plan.clip.width, plan.clip.height);
        }
        context.clip!();
      }
      const pattern = plan.pattern;
      const sample = pattern?.tile ?? plan.tiles[0];
      const drawn = sizes.get(piece) ?? bitmap;
      if ("imageSmoothingQuality" in context) context.imageSmoothingQuality = sample && (sample.width < drawn.width || sample.height < drawn.height) ? "high" : "low";
      let filled = false;
      const reslice = reslices.get(piece);
      if (pattern && context.createPattern && context.fillRect && Matrix) {
        const periodX = pattern.repeatX ? pattern.stepX : pattern.tile.width;
        const periodY = pattern.repeatY ? pattern.stepY : pattern.tile.height;
        const gapped = Math.abs(periodX - pattern.tile.width) > 0.01 || Math.abs(periodY - pattern.tile.height) > 0.01;
        const raster = sizes.get(piece);
        let source: CanvasImageSource | undefined = bitmap.image;
        let sourceWidth = raster?.width ?? bitmap.width;
        let sourceHeight = raster?.height ?? bitmap.height;
        const rasterSlice = sliceSpec && !bitmap.vector && !sizes.has(piece);
        if (gapped || bitmap.box || rasterSlice || reslice || fittedDraw(bitmap.vector?.fit, { width: sourceWidth, height: sourceHeight }, 0, 0, pattern.tile.width, pattern.tile.height)) {
          const cell = doc.createElement("canvas");
          cell.width = Math.max(1, Math.round(periodX));
          cell.height = Math.max(1, Math.round(periodY));
          const cellContext = this.playback.pictureCanvas(cell);
          if (cellContext) {
            cellContext.imageSmoothingEnabled = smooth;
            const tileW = (pattern.tile.width * cell.width) / periodX;
            const tileH = (pattern.tile.height * cell.height) / periodY;
            const cssW = still.unitX > 0 ? pattern.tile.width / still.unitX : pattern.tile.width;
            const cssH = still.unitY > 0 ? pattern.tile.height / still.unitY : pattern.tile.height;
            if (
              !reslice ||
              !drawReslicedRaster(
                cellContext,
                reslice.image,
                reslice.width,
                reslice.height,
                reslice.slice,
                reslice.targetWidth,
                reslice.targetHeight,
                reslice.bitmap,
                0,
                0,
                tileW,
                tileH,
                reslice.want.slice!,
                cssW,
                cssH,
                reslice.stretched === true,
                reslice.srcGeometry,
              )
            ) {
              drawPicture(
                cellContext,
                bitmap,
                0,
                0,
                tileW,
                tileH,
                rasterSlice ? { spec: sliceSpec, cssWidth: cssW, cssHeight: cssH } : undefined,
              );
            }
            source = cell;
            sourceWidth = cell.width;
            sourceHeight = cell.height;
          } else {
            source = undefined;
          }
        }
        const repetition = pattern.repeatX && pattern.repeatY ? "repeat" : pattern.repeatX ? "repeat-x" : pattern.repeatY ? "repeat-y" : "no-repeat";
        const fill = source ? context.createPattern(source, repetition) : null;
        if (fill) {
          fill.setTransform(new Matrix([periodX / sourceWidth, 0, 0, periodY / sourceHeight, pattern.tile.x, pattern.tile.y]));
          context.fillStyle = fill;
          const x = Math.round(pattern.tile.x);
          const y = Math.round(pattern.tile.y);
          context.fillRect(
            pattern.repeatX ? plan.clip.x : x,
            pattern.repeatY ? plan.clip.y : y,
            pattern.repeatX ? plan.clip.width : Math.round(pattern.tile.x + pattern.tile.width) - x,
            pattern.repeatY ? plan.clip.height : Math.round(pattern.tile.y + pattern.tile.height) - y,
          );
          filled = true;
        }
      }
      if (!filled) {
        const rasterSlice = sliceSpec && !bitmap.vector && !sizes.has(piece);
        for (const tile of plan.tiles) {
          if (tile.width > 0 && tile.height > 0) {
            const cssW = still.unitX > 0 ? tile.width / still.unitX : tile.width;
            const cssH = still.unitY > 0 ? tile.height / still.unitY : tile.height;
            if (
              reslice &&
              drawReslicedRaster(
                context,
                reslice.image,
                reslice.width,
                reslice.height,
                reslice.slice,
                reslice.targetWidth,
                reslice.targetHeight,
                reslice.bitmap,
                tile.x,
                tile.y,
                tile.width,
                tile.height,
                reslice.want.slice!,
                cssW,
                cssH,
                reslice.stretched === true,
                reslice.srcGeometry,
              )
            ) {
              continue;
            }
            drawPicture(
              context,
              bitmap,
              tile.x,
              tile.y,
              tile.width,
              tile.height,
              rasterSlice ? { spec: sliceSpec, cssWidth: cssW, cssHeight: cssH } : undefined,
            );
          }
        }
      }
      if (clipped) context.restore!();
    });
  }

  protected sizeObjects(still: StillPicture) {
    const files = still.files;
    if (!files) return;
    const srcs = new Set(still.picture.files.map((file) => file.src));
    const view = this.span.ownerDocument.defaultView;
    for (const img of Array.from(this.span.querySelectorAll<HTMLElement>(":scope > img.object"))) {
      if (!srcs.has(img.getAttribute("src") ?? "") || img.style.getPropertyValue("aspect-ratio")) continue;
      const authored = view?.getComputedStyle(img).getPropertyValue("aspect-ratio");
      if (authored && authored !== "auto") continue;
      img.style.setProperty("aspect-ratio", `auto ${files.width} / ${files.height}`);
    }
  }

  get poseBytes(): number {
    let bytes = 0;
    for (const owner of this.images.flatMap((image): PoseOwner[] => [image, ...image.inner])) {
      bytes += this.targetPoseBytes(owner);
      for (const { set } of owner.poses?.resizing?.drawn ?? []) bytes += set.width * set.height * FRAME_BYTES_PER_PIXEL;
    }
    return bytes;
  }

  protected targetPoseBytes(owner: PoseOwner): number {
    const set = owner.poses?.sets.filter((entry) => !entry.released).at(-1);
    if (!set) return 0;
    return [...set.frames.values()].filter((frame) => !frame.refused).length * set.width * set.height * FRAME_BYTES_PER_PIXEL;
  }

  protected posed(still: StillPicture, image: ImageState): boolean {
    return (
      still.unders.includes(image) &&
      !image.picture &&
      image.inner.length === 0 &&
      image.span === 1 &&
      !!still.picture.vector &&
      !still.broken &&
      !still.undrawn &&
      !this.uncomposited(image)
    );
  }

  protected preparePoses(owner: PoseOwner, image: ImageState, index: number, still?: StillPicture) {
    const artifact = this.liveArtifact(owner.slot);
    if (!artifact || !(still ? still.files : image.files)) {
      this.releasePoses(owner);
      return;
    }
    const poses = owner.poses;
    if (poses?.artifact !== artifact || poses.still !== still || poses.image !== image || poses.index !== index) {
      this.releasePoses(owner);
      owner.poses = { artifact, image, index, ...(still ? { still } : {}), sets: [], shown: REST_POSE };
    }
    this.wantPoses(owner);
  }

  protected releasePoses(owner: PoseOwner) {
    for (const set of owner.poses?.sets ?? []) this.releasePoseSet(set);
    if (owner.poses) this.releaseResizing(owner.poses);
    owner.poses = undefined;
  }

  protected wantStillPoses(still: StillPicture) {
    for (const image of still.unders) if (image.poses?.still === still) this.wantPoses(image);
  }

  protected wantInnerPoses(image: ImageState) {
    for (const inner of image.inner) if (inner.poses) this.wantPoses(inner);
  }

  protected releaseResizing(poses: PoseFrames) {
    const { resizing } = poses;
    if (!resizing) return;
    poses.resizing = undefined;
    for (const { set } of [...resizing.drawn, ...(resizing.drawing ? [resizing.drawing] : [])]) this.releasePoseSet(set);
  }

  protected releasePoseSet(set: PoseSet) {
    set.released = true;
    set.queue = [];
    for (const frame of set.frames.values()) {
      frame.raster?.release();
      frame.raster = undefined;
    }
  }

  protected canvasVectorWant(bitmap: PictureBitmap, view: CanvasView): RasterWant {
    const slice = this.imageSlice();
    if (!slice || !view.snap || !view.backing || !(view.snap.width > 0 && view.snap.height > 0)) {
      return this.vectorRasterSize(bitmap);
    }
    const backing = cappedSize(view.backing.width, view.backing.height);
    const unitX = view.backing.width / view.snap.width;
    const unitY = view.backing.height / view.snap.height;
    const targetWidth = unitX > 0 ? view.backing.width / unitX : view.snap.width;
    const targetHeight = unitY > 0 ? view.backing.height / unitY : view.snap.height;
    return {
      width: backing.width,
      height: backing.height,
      slice,
      targetWidth,
      targetHeight,
      sliceKey: sliceKeyOf(slice, targetWidth, targetHeight),
    };
  }

  protected poseSizes(poses: PoseFrames): RasterWant[] {
    const still = poses.still;
    if (still) {
      const want = still.rasters.get(poses.index)?.want;
      return want ? [want] : [];
    }
    const size = this.canvasPoseSize(poses);
    return size ? [size] : [];
  }

  protected canvasPoseSize(poses: PoseFrames): RasterWant | undefined {
    const files = poses.image.files;
    const view = poses.image.canvas;
    if (!files || !view) return undefined;
    const bitmap = files.bitmaps.get(poses.index);
    return bitmap?.vector ? this.canvasVectorWant(bitmap, view) : this.rasterSize(files);
  }

  protected poseShown(poses: PoseFrames): { drawn?: RasterWant; want?: RasterWant } {
    if (!poses.still) {
      const size = this.canvasPoseSize(poses);
      return size ? { drawn: size, want: size } : {};
    }
    const raster = poses.still.rasters?.get(poses.index);
    return { ...(raster?.image ? { drawn: raster } : {}), ...(raster?.want ? { want: raster.want } : {}) };
  }

  protected posePicture(poses: PoseFrames): PictureFiles | undefined {
    return poses.still ? poses.still.files : poses.image.files;
  }

  protected poseFile(poses: PoseFrames): string {
    const files = poses.still ? poses.still.picture.files : poses.image.picture?.files;
    return files?.[poses.index]?.name ?? "";
  }

  protected paintPoses(poses: PoseFrames) {
    if (poses.still) {
      for (const view of poses.still.canvases ?? []) if (view.still) this.paintStill(view, view.still, poses.still);
      return;
    }
    if (poses.image.canvas) this.paint(poses.image.canvas);
  }

  protected hasBakedPose(set: PoseSet): boolean {
    for (const frame of set.frames.values()) {
      if (frame.raster) return true;
    }
    return false;
  }

  protected wantPoses(owner: PoseOwner, settled = false) {
    const poses = owner.poses;
    if (!poses || !this.active) return;
    const { drawn, want } = this.poseShown(poses);
    const sizes = this.poseSizes(poses);
    const sized = (set: PoseSet, size: RasterWant | undefined) => sameWant(set, size);
    const replaced = !!this.readyPoseSet(poses, want);
    const compatible = (set: PoseSet, size: RasterWant | undefined) =>
      !set.released && !!size?.slice && sameSliceSpec(set.slice, size.slice);
    const matchesAny = (set: PoseSet) => sizes.some((size) => compatible(set, size));
    const fallback = !replaced
      ? (poses.source && !poses.source.released && matchesAny(poses.source)
          ? poses.source
          : poses.sets.find((set) => !set.released && poseSetFinished(set) && matchesAny(set)) ??
            (poses.showing && poses.sets.includes(poses.showing) && !poses.showing.released && matchesAny(poses.showing)
              ? poses.showing
              : [...poses.sets].reverse().find((set) => !set.released && this.hasBakedPose(set) && matchesAny(set)) ??
                [...poses.sets].reverse().find((set) => !set.released && matchesAny(set))))
      : undefined;
    const kept = (set: PoseSet) =>
      sizes.length === 0 ||
      sizes.some((size) => sized(set, size)) ||
      sized(set, drawn) ||
      (set === poses.source && !replaced) ||
      set === fallback;
    for (const set of poses.sets) if (!kept(set)) this.releasePoseSet(set);
    poses.sets = poses.sets.filter((set) => !set.released);
    let deferSliceSettle = false;
    for (const size of sizes) {
      if (poses.sets.some((set) => sized(set, size))) continue;
      if (!settled && size.slice && poses.sets.some((set) => compatible(set, size))) {
        deferSliceSettle = true;
        continue;
      }
      const set = this.planPoses(owner, poses.artifact, size);
      poses.sets.push(set);
      set.running = true;
      queueMicrotask(() => {
        set.running = false;
        this.drawPoses(owner, set);
      });
    }
    if (deferSliceSettle) {
      this.settleSlicePosesSoon();
      if (this.forecast === undefined) poses.resizing ??= { drawn: [], shownAt: this.playback.now };
    }
    poses.last = undefined;
    this.renderPoses(owner);
    if (!settled) this.drawResizing(owner);
  }

  protected drawResizing(owner: PoseOwner) {
    const poses = owner.poses;
    const resizing = poses?.resizing;
    if (!poses || !resizing || !this.active) return;
    if (resizing.drawing) {
      resizing.again = true;
      return;
    }
    const want = this.poseShown(poses).want;
    const planned = this.compatiblePoseSet(poses, want, false);
    if (!want || !planned || this.readyPoseSet(poses, want) || !this.unpaintable.has(poses.artifact)) return;
    const size = this.nextWant(want);
    const ahead = this.playback.frameStep;
    const id = this.plannedPose(owner, poses, planned, this.poseHeads(owner.plays, owner.turned, ahead));
    const frame = planned.frames.get(id);
    if (!frame || resizing.drawn.some((pose) => pose.id === id && sameWant(pose.set, size))) return;
    const set = onePoseSet(planned, size, id, frame);
    const pose: ResizingPose = { set, id, due: this.playback.now + ahead };
    resizing.drawing = pose;
    resizing.again = false;
    inNextTask(this.span.ownerDocument.defaultView, () => void this.drawResizingPose(owner, poses, resizing, pose));
  }

  protected async drawResizingPose(owner: PoseOwner, poses: PoseFrames, resizing: ResizingPoses, pose: ResizingPose) {
    const { set, id } = pose;
    if (set.released || !this.active || owner.poses !== poses) return;
    const frame = set.frames.get(id)!;
    frame.request = this.poseRequest(owner, poses, set, id, frame);
    await this.drawPose(owner, poses, set, frame, frame.request);
    set.running = false;
    if (set.released || !this.active || owner.poses !== poses) return;
    resizing.drawing = undefined;
    if (!frame.raster) return;
    this.keepResizingPose(poses, resizing, pose);
    poses.last = undefined;
    this.renderPoses(owner);
    if (resizing.again) this.drawResizing(owner);
  }

  protected keepResizingPose(poses: PoseFrames, resizing: ResizingPoses, pose: ResizingPose) {
    const kept = resizing.drawn.filter((drawn) => drawn.set === poses.showing || drawn === resizing.drawn.at(-1));
    for (const drawn of resizing.drawn) if (!kept.includes(drawn)) this.releasePoseSet(drawn.set);
    resizing.drawn = [...kept, pose];
  }

  protected paintedPose(owner: PoseOwner, poses: PoseFrames, resizing: ResizingPoses, planned: PoseSet, id: string, want: RasterWant | undefined): ResizingPose | undefined {
    const frame = planned.frames.get(id);
    if (!frame || !want || this.unpaintable.has(poses.artifact)) return undefined;
    const drawn = resizing.drawn.find((pose) => pose.id === id && sameWant(pose.set, want));
    if (drawn) return drawn;
    const set = onePoseSet(planned, want, id, frame);
    const text = this.poseMarkup(owner, poses.artifact, frame, set);
    const raster = text === undefined ? undefined : this.paintNow(poses.artifact, text, want);
    if (!raster) return undefined;
    set.running = false;
    set.frames.get(id)!.raster = raster;
    const pose: ResizingPose = { set, id, due: this.playback.now };
    this.keepResizingPose(poses, resizing, pose);
    return pose;
  }

  protected resizingPose(owner: PoseOwner, poses: PoseFrames, planned: PoseSet, id: string, want: RasterWant | undefined): ResizingPose | undefined {
    const resizing = poses.resizing;
    if (!resizing) return undefined;
    const painted = this.paintedPose(owner, poses, resizing, planned, id, want);
    if (painted) return painted;
    const { now, frameStep } = this.playback;
    const inTime = ({ due }: ResizingPose) => due <= now + frameStep / 2 && now - due <= frameStep * LATEST_POSE_FRAMES && due >= resizing.shownAt;
    const drawn = [...resizing.drawn].reverse();
    return drawn.find((pose) => pose.id === id) ?? drawn.find(inTime);
  }

  protected plannedPose(owner: PoseOwner, poses: PoseFrames, set: PoseSet, heads: PoseHead[]): string {
    const plays = owner.plays.map(({ play }) => play);
    return set.keys.get(poseKey(poses.artifact, plays, heads.map((head, i) => quantizePose(head, set.grids[i], set.plans[i])), set.cut)) ?? REST_POSE;
  }

  protected planPoses(owner: PoseOwner, artifact: MorphArtifact, size: RasterWant): PoseSet {
    const plays = owner.plays.map(({ play }) => play);
    const cut = plays.map((play) => cutMorph(artifact, play));
    const plans = plays.map((play, i) => (cut[i] ? undefined : playPlan(artifact, play)));
    const overshoots = plans.map((plan) => plan?.overshoots === true);
    const planned = new Map<string, number[]>();
    let stops = true;
    let turnBacks = true;
    const offsetsOf = (i: number, grid: number): number[] | undefined => {
      const plan = plans[i];
      if (!plan) return undefined;
      const key = `${i}:${grid}:${stops}:${turnBacks}`;
      let offsets = planned.get(key);
      if (!offsets) planned.set(key, (offsets = planOffsets(grid, plan, { stops, turnBacks, turned: owner.turned === true })));
      return offsets;
    };
    const full = plays.map((play, i) => {
      if (cut[i]) return undefined;
      const jumps = morphEasingJumps(play.timing.easing);
      if (jumps !== undefined) return Math.min(MAX_POSE_FRAMES, jumps);
      const duration = Number.isFinite(play.timing.duration) && play.timing.duration > 0 ? play.timing.duration : 0;
      const written = play.timing.frame_rate;
      const rate = written !== undefined && Number.isFinite(written) && written > 0 ? written : MORPH_DEFAULT_FRAME_RATE;
      return Math.min(MAX_POSE_FRAMES, Math.max(1, Math.round(duration * rate)));
    });
    const bytes = size.width * size.height * FRAME_BYTES_PER_PIXEL;
    const own = this.forecast === undefined ? this.targetPoseBytes(owner) : 0;
    const room = (this.playback.frameBudget?.(0) ?? Infinity) - this.playback.frameBytes() + own;
    const rest = frameText(morphFrameState(artifact, morphPosesAt(artifact, owner.turned ? Object.fromEntries(plays.map((play) => [play.morph, 0])) : {})));
    const cutOptions = plays.map((play, i) => (cut[i] ? cutOffsets(artifact, play.morph) : []));
    const cutLooks = plays.map((play, i) =>
      cut[i] ? new Set(cutOptions[i]!.map((at) => frameText(morphFrameState(artifact, morphPosesAt(artifact, { [play.morph]: at }))))).add(rest).size : 1,
    );
    const counts = (grids: (number | undefined)[]) => {
      let combinations = 1;
      let looks = 1;
      let cutOnly = 1;
      grids.forEach((grid, i) => {
        if (grid === undefined) {
          combinations *= cutOptions[i]!.length + 1;
          looks *= cutLooks[i]!;
          cutOnly *= cutLooks[i]!;
          return;
        }
        const tween = grid > 0 ? (offsetsOf(i, grid)?.length ?? grid + 1) : 0;
        combinations *= tween + 1;
        looks *= tween + 1;
      });
      return { combinations, frames: looks - 1, tweenFrames: looks - cutOnly };
    };
    const bounded = (grids: (number | undefined)[]) => {
      const { combinations, frames } = counts(grids);
      return combinations <= MAX_POSE_COMBINATIONS && frames <= MAX_POSE_FRAMES;
    };
    const fits = (grids: (number | undefined)[]) => bounded(grids) && counts(grids).tweenFrames * bytes <= room;
    const most = Math.max(0, ...full.map((grid) => grid ?? 0));
    const scaled = (share: number) => full.map((grid) => (grid === undefined ? undefined : most > 0 ? Math.floor((grid * share) / most) : 0));
    const offsetsFor = (grids: (number | undefined)[]) => grids.map((grid, i) => (grid !== undefined && grid > 0 ? offsetsOf(i, grid) : undefined));
    const planMost = Math.max(0, ...full.map((grid, i) => (overshoots[i] ? (grid ?? 0) : 0)));
    const shrunk = (share: number) => full.map((grid, i) => (grid === undefined || !overshoots[i] ? grid : planMost > 0 ? Math.floor((grid * share) / planMost) : 0));
    const ordinaryMost = Math.max(0, ...full.map((grid, i) => (overshoots[i] ? 0 : (grid ?? 0))));
    const lowered = (share: number) =>
      full.map((grid, i) => (grid === undefined ? undefined : overshoots[i] ? 0 : ordinaryMost > 0 ? Math.floor((grid * share) / ordinaryMost) : 0));
    const search = (): (number | undefined)[] | undefined => {
      if (fits(full)) return full;
      turnBacks = false;
      if (fits(full)) return full;
      for (let share = planMost - 1; share >= 1; share--) if (fits(shrunk(share))) return shrunk(share);
      if (overshoots.some(Boolean)) {
        stops = false;
        if (fits(full)) return full;
        for (let share = planMost - 1; share >= 0; share--) if (fits(shrunk(share))) return shrunk(share);
      }
      for (let share = ordinaryMost - 1; share >= 1; share--) if (fits(lowered(share))) return lowered(share);
      return undefined;
    };
    const chosen = search() ?? scaled(0);
    for (let i = plays.length - 1; i >= 0 && !bounded(chosen); i--) if (chosen[i] === undefined) chosen[i] = 0;
    return this.enumeratePoses(artifact, plays, cut, size, chosen, offsetsFor(chosen), overshoots, cutOptions, rest);
  }

  protected enumeratePoses(
    artifact: MorphArtifact,
    plays: MorphPlay[],
    cut: boolean[],
    size: RasterWant,
    grids: (number | undefined)[],
    plans: (number[] | undefined)[],
    overshoots: boolean[],
    cutOptions: number[][],
    rest: string,
  ): PoseSet {
    const cutGroups = new Set(plays.flatMap((play, i) => (cut[i] ? [...morphGroups(artifact, play.morph)] : [])));
    const options = plays.map((_, i): PoseHead[] => {
      const grid = grids[i];
      if (grid === undefined) return [REST_POSE, ...cutOptions[i]!];
      return [REST_POSE, ...(plans[i] ?? (grid > 0 ? Array.from({ length: grid + 1 }, (_, k) => k / grid) : []))];
    });
    const set: PoseSet = {
      width: size.width,
      height: size.height,
      ...(size.sliceKey ? { sliceKey: size.sliceKey, slice: size.slice, targetWidth: size.targetWidth, targetHeight: size.targetHeight } : {}),
      grids: [...grids],
      plans: [...plans],
      overshoots: [...overshoots],
      cut: cutGroups,
      keys: new Map(),
      frames: new Map(),
      queue: [],
      running: false,
    };
    const heads: PoseHead[] = plays.map(() => REST_POSE);
    const visit = (at: number) => {
      if (at < plays.length) {
        for (const head of options[at]!) {
          heads[at] = head;
          visit(at + 1);
        }
        return;
      }
      const key = poseKey(artifact, plays, heads, cutGroups);
      if (set.keys.has(key)) return;
      const offsets = poseOffsets(plays, heads);
      const motions = plays.flatMap((play, i) => {
        const head = heads[i]!;
        return head !== REST_POSE && movesLayers(play) ? [{ play: i, offset: clamp01(head) }] : [];
      });
      const text = offsets ? frameText(morphFrameState(artifact, morphPosesAt(artifact, offsets))) : rest;
      const moved = motions
        .map(({ play, offset }) => Object.entries(plays[play]!.motion ?? {}).map(([label, track]) => `|${label}@${motionOffset(track, offset)}`).join(""))
        .join("");
      const id = motions.length === 0 && text === rest ? REST_POSE : hashText(`${text}${moved}`);
      set.keys.set(key, id);
      if (id === REST_POSE) return;
      const between = heads.some((head, i) => grids[i] !== undefined && head !== REST_POSE);
      const same = set.frames.get(id);
      if (same) {
        same.between &&= between;
        return;
      }
      set.frames.set(id, { offsets: { ...offsets }, motions, between });
      set.queue.push(id);
    };
    visit(0);
    return set;
  }

  protected drawPosesNext(owner: PoseOwner, set: PoseSet) {
    set.running = true;
    inNextTask(this.span.ownerDocument.defaultView, () => {
      set.running = false;
      this.drawPoses(owner, set, true);
    });
  }

  protected drawPoses(owner: PoseOwner, set: PoseSet, ownTask = false) {
    const poses = owner.poses;
    if (!poses || set.running || set.released || !this.active) return;
    const drawing: Promise<void>[] = [];
    while (set.queue.length > 0) {
      const id = set.queue[0]!;
      const frame = set.frames.get(id)!;
      const ahead = this.forecast !== undefined && !frame.request && this.keptText(owner, poses, id, set.sliceKey) === undefined;
      if (ahead && drawing.length > 0) break;
      if (ahead && !ownTask) {
        this.drawPosesNext(owner, set);
        return;
      }
      const request = (frame.request ??= this.poseRequest(owner, poses, set, id, frame));
      const atHand = !!request && this.playback.atHand(request.source, request.natural, request.width, request.height, request.byText);
      if (!atHand && drawing.length > 0) break;
      if (!atHand && !ownTask) {
        this.drawPosesNext(owner, set);
        return;
      }
      set.queue.shift();
      drawing.push(this.drawPose(owner, poses, set, frame, request));
      if (!atHand || ahead) break;
    }
    if (drawing.length === 0) {
      this.wantPoses(owner);
      this.finishDepartures();
      this.checkDrawn();
      return;
    }
    set.running = true;
    void Promise.all(drawing).then(() => {
      set.running = false;
      if (set.released || !this.active || owner.poses !== poses) return;
      poses.last = undefined;
      this.renderPoses(owner);
      this.drawPoses(owner, set, ownTask && this.forecast === undefined);
    });
  }

  protected keptTextKey(owner: PoseOwner, poses: PoseFrames, id: string, sliceKey = ""): string {
    const files = this.posePicture(poses);
    return [id, `${files?.width}x${files?.height}`, sliceKey, ...owner.plays.map(({ play }) => play.definition)].join("|");
  }

  protected keptText(owner: PoseOwner, poses: PoseFrames, id: string, sliceKey = ""): string | undefined {
    const key = this.keptTextKey(owner, poses, id, sliceKey);
    return this.playback.poseTexts?.get(poses.artifact)?.get(key) ?? this.playback.keptPoseText?.(poses.artifact, key);
  }

  protected keepText(owner: PoseOwner, poses: PoseFrames, id: string, text: string, sliceKey = "") {
    const kept = this.playback.poseTexts;
    if (!kept) return;
    let texts = kept.get(poses.artifact);
    if (!texts) kept.set(poses.artifact, (texts = new Map()));
    texts.set(this.keptTextKey(owner, poses, id, sliceKey), text);
  }

  protected poseRequest(owner: PoseOwner, poses: PoseFrames, set: PoseSet, id: string, frame: PoseFrame): DepartureSource | undefined {
    const files = this.posePicture(poses);
    const ahead = this.forecast !== undefined;
    const text = files ? (this.keptText(owner, poses, id, set.sliceKey) ?? this.poseMarkup(owner, poses.artifact, frame, set)) : undefined;
    if (ahead && text !== undefined) this.keepText(owner, poses, id, text, set.sliceKey);
    const poseBitmap = files?.bitmaps.get(poses.index);
    return text && files
      ? {
          source: { text, viewBox: !!poses.artifact.viewBox || Boolean(set.slice) },
          byText: true,
          natural: { width: files.width, height: files.height },
          width: set.width,
          height: set.height,
          ...(set.sliceKey
            ? {
                sliceKey: set.sliceKey,
                slice: set.slice,
                targetWidth: set.targetWidth,
                targetHeight: set.targetHeight,
              }
            : {}),
          ...(poseBitmap ? { sliceGeometry: vectorSliceGeometry(poseBitmap) } : {}),
        }
      : undefined;
  }

  protected async drawPose(owner: PoseOwner, poses: PoseFrames, set: PoseSet, frame: PoseFrame, request: DepartureSource | undefined) {
    const raster = request
      ? await this.playback
          .raster(request.source, request.natural, request.width, request.height, this.span.ownerDocument, this.forecast, request.byText, this.notes, frame.between)
          .catch(() => undefined)
      : undefined;
    if (set.released || !this.active || owner.poses !== poses) {
      raster?.release();
      return;
    }
    if (raster) {
      frame.raster = raster;
      return;
    }
    frame.refused = true;
    if (poses.reported) return;
    poses.reported = true;
    this.reportMorph(poses.image, { image: poses.image.plays[0]!.play.ref.image, file: this.poseFile(poses), reason: "undrawn" });
  }

  protected poseMarkup(owner: PoseOwner, artifact: MorphArtifact, frame: PoseFrame, set?: PoseSet): string | undefined {
    const markup = renderMorphAt(artifact, frame.offsets);
    const files = owner.poses ? this.posePicture(owner.poses) : undefined;
    let output: string | undefined = markup;
    if (frame.motions.length > 0 && files) {
      const moves = (label: string) =>
        frame.motions.flatMap(({ play, offset }) => {
          const motion = owner.plays[play]?.play.motion;
          const track = motion ? own(motion, label) : undefined;
          return track ? [{ track, offset }] : [];
        });
      output = movedMarkup(markup, this.playback.overlay, files, moves, this.playback.animate);
    }
    if (output && set?.slice && set.targetWidth && set.targetHeight) {
      output = sliceSvgMarkup(output, set.slice, set.targetWidth, set.targetHeight);
    }
    return output;
  }

  protected poseHeads(plays: { occurrence?: Occurrence }[], turned?: boolean, ahead = 0): PoseHead[] {
    return plays.map(({ occurrence }) => {
      const head = occurrence ? this.playback.playhead(occurrence, ahead) : undefined;
      if (!head || !("offset" in head)) return turned ? 0 : REST_POSE;
      return turned ? 1 - head.offset : head.offset;
    });
  }

  protected shownPoseSet(poses: PoseFrames): PoseSet | undefined {
    const { drawn, want } = this.poseShown(poses);
    return poses.sets.find((set) => sameWant(set, drawn)) ?? poses.sets.find((set) => sameWant(set, want));
  }

  protected readyPoseSet(poses: PoseFrames, size: RasterWant | undefined): PoseSet | undefined {
    if (!size) return undefined;
    return poses.sets.find((set) => !set.released && sameWant(set, size) && poseSetFinished(set));
  }

  protected compatiblePoseSet(poses: PoseFrames, size: RasterWant | undefined, finishedOnly: boolean): PoseSet | undefined {
    if (!size?.slice) return undefined;
    for (let i = poses.sets.length - 1; i >= 0; i--) {
      const set = poses.sets[i]!;
      if (set.released || !sameSliceSpec(set.slice, size.slice)) continue;
      if (finishedOnly && !poseSetFinished(set)) continue;
      return set;
    }
    return undefined;
  }

  protected compatiblePoseSets(poses: PoseFrames, size: RasterWant | undefined): PoseSet[] {
    if (!size?.slice) return [];
    const finished: PoseSet[] = [];
    const partial: PoseSet[] = [];
    for (let i = poses.sets.length - 1; i >= 0; i--) {
      const set = poses.sets[i]!;
      if (set.released || !sameSliceSpec(set.slice, size.slice)) continue;
      if (poseSetFinished(set)) finished.push(set);
      else partial.push(set);
    }
    return [...finished, ...partial];
  }

  protected renderPoses(owner: PoseOwner) {
    const poses = owner.poses;
    if (!poses || this.frozen || this.disposed) return;
    const { want } = this.poseShown(poses);
    const ready = this.readyPoseSet(poses, want);
    const outgrown = ready ? poses.resizing : undefined;
    if (ready) poses.source = ready;
    else if (!poses.source || poses.source.released) {
      const fallbackReady = this.compatiblePoseSet(poses, want, true);
      if (fallbackReady) poses.source = fallbackReady;
    }
    const source = poses.source && !poses.source.released ? poses.source : undefined;
    const currentShowing =
      poses.showing && poses.sets.includes(poses.showing) && !poses.showing.released && sameSliceSpec(poses.showing.slice, want?.slice)
        ? poses.showing
        : undefined;
    const sets = [ready, source, this.shownPoseSet(poses), currentShowing, ...this.compatiblePoseSets(poses, want)];
    const sliced = (set: PoseSet) => sameSliceSpec(set.slice, want?.slice);
    const distinct = sets.filter((set, i): set is PoseSet => !!set && sets.indexOf(set) === i);
    const candidates = [...distinct.filter(sliced), ...distinct.filter((set) => !sliced(set))];
    const heads = this.poseHeads(owner.plays, owner.turned);
    const signature = `${candidates.map((set) => `${set.width}x${set.height}:${set.sliceKey ?? ""}`).join(";")}|${heads.join(",")}${poses.resizing ? `|${this.playback.now}` : ""}`;
    if (poses.last === signature) return;
    poses.last = signature;
    let shown = REST_POSE;
    let showing: PoseSet | undefined;
    for (const set of candidates) {
      const id = this.plannedPose(owner, poses, set, heads);
      if (id === REST_POSE) break;
      const exact = sameWant(set, want) && !!set.frames.get(id)?.raster;
      const resized = ready || exact ? undefined : this.resizingPose(owner, poses, set, id, want);
      if (resized) {
        shown = resized.id;
        showing = resized.set;
        poses.resizing!.shownAt = Math.max(poses.resizing!.shownAt, Math.min(resized.due, this.playback.now));
        break;
      }
      if (!set.frames.get(id)?.raster) continue;
      shown = id;
      showing = set;
      if (poses.resizing) poses.resizing.shownAt = this.playback.now;
      break;
    }
    if (shown !== poses.shown || showing !== poses.showing) {
      poses.shown = shown;
      poses.showing = showing;
      this.paintPoses(poses);
    }
    if (outgrown) this.releaseResizing(poses);
  }

  protected shownPose(poses: PoseFrames | undefined):
    | {
        id: string;
        image: CanvasImageSource;
        width: number;
        height: number;
        sliceKey?: string;
        slice?: ImageSliceSpec;
        targetWidth?: number;
        targetHeight?: number;
      }
    | undefined {
    const set = poses?.showing;
    if (!poses || !set || set.released) return undefined;
    const raster = set.frames.get(poses.shown)?.raster;
    return raster
      ? {
          id: set.sliceKey ? `${poses.shown}#${set.sliceKey}` : poses.shown,
          image: raster.image,
          width: set.width,
          height: set.height,
          ...(set.sliceKey
            ? {
                sliceKey: set.sliceKey,
                slice: set.slice,
                targetWidth: set.targetWidth,
                targetHeight: set.targetHeight,
              }
            : {}),
        }
      : undefined;
  }

  protected poseRaster(picture: StillPicture, index: number):
    | {
        id: string;
        image: CanvasImageSource;
        width: number;
        height: number;
        sliceKey?: string;
        slice?: ImageSliceSpec;
        targetWidth?: number;
        targetHeight?: number;
      }
    | undefined {
    const image = picture.unders.find((entry) => entry.poses?.still === picture && entry.poses.index === index);
    return this.shownPose(image?.poses);
  }

  protected posesDrawn(owner: PoseOwner): boolean {
    const state = owner.slot.state;
    if (state === "idle" || state === "pending") return false;
    if (!this.liveArtifact(owner.slot)) return true;
    const poses = owner.poses;
    if (!poses) return false;
    const sizes = this.poseSizes(poses);
    if (!poses.still && sizes.length === 0) return false;
    return sizes.every((size) => poses.sets.some((set) => sameWant(set, size) && poseSetFinished(set)));
  }

  protected liveArtifact(slot: MorphArtifactSlot): MorphArtifact | undefined {
    return slot.state === "ready" && slot.artifact?.status === "live" ? slot.artifact : undefined;
  }

  protected uncomposited(image: ImageState): boolean {
    return image.slot.state === "failed" || (image.slot.state === "ready" && image.slot.artifact?.status !== "live") || !!image.broken;
  }

  protected unbuild() {
    if (!this.shadowHost) return;
    this.shadowHost.remove();
    this.shadowHost = undefined;
    this.statics = [];
    this.backdrop = undefined;
    this.span.style.setProperty("background-image", this.layers.map((layer, index) => (this.loadingStill(index) ? "none" : layer)).reverse().join(", "));
  }

  protected layerStyle(computed: CSSStyleDeclaration | undefined, cssIndex: number): string {
    if (!computed) return "background-repeat:no-repeat";
    const value = (name: string) => layerValue(computed.getPropertyValue(name), cssIndex);
    const blend = value("background-blend-mode");
    return [
      ...["background-size", "background-position", "background-repeat", "background-origin", "background-clip"].map((name) => {
        const v = value(name);
        return v ? `${name}:${v}` : "";
      }),
      blend && blend !== "normal" ? `mix-blend-mode:${blend}` : "",
    ]
      .filter(Boolean)
      .join(";");
  }

  protected rectFor(
    size: { width?: number; height?: number; ratio?: number },
    computed: CSSStyleDeclaration | undefined,
    cssIndex: number,
    area: { width: number; height: number },
  ) {
    const value = (name: string) => (computed ? layerValue(computed.getPropertyValue(name), cssIndex) : "");
    const repeat = value("background-repeat");
    if (repeat && repeat !== "no-repeat" && repeat !== "no-repeat no-repeat") return undefined;
    return backgroundRect(area, size, value("background-size") || "auto", value("background-position") || "0% 0%");
  }

  protected pictureRect(
    files: PictureFiles | undefined,
    layer: number,
    computed: CSSStyleDeclaration | undefined,
    area = { width: 100, height: 100 },
  ) {
    if (!files) return undefined;
    const size = { width: files.width, height: files.height, ratio: files.width / files.height };
    return this.rectFor(size, computed, this.layers.length - 1 - layer, area);
  }

  protected stillCanvas(files: PictureFiles, segment: StillSegment, doc: Document): StillCanvas | undefined {
    const canvas = doc.createElement("canvas");
    const context = this.playback.pictureCanvas(canvas);
    if (!context) return undefined;
    canvas.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;display:block");
    const box = doc.createElement("div");
    box.setAttribute("style", "position:absolute;left:0;top:0;width:0;height:0");
    box.appendChild(canvas);
    return { box, canvas, context, files, segment };
  }

  protected canvasView(state: ImageState, doc: Document): CanvasView | undefined {
    const files = state.files!;
    const box = doc.createElement("div");
    box.setAttribute("style", "position:absolute;left:0;top:0;width:0;height:0;overflow:hidden");
    const canvas = doc.createElement("canvas");
    const context = this.playback.pictureCanvas(canvas);
    if (!context) return undefined;
    canvas.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;display:block");
    box.appendChild(canvas);
    for (const inner of state.inner) if (this.liveArtifact(inner.slot)) this.preparePoses(inner, state, inner.file);
    const motions = layeredMorphMotions(files.model);
    const standIns = new Map<string, StandIn>();
    const labels = new Set(motions.flatMap((chain) => chain.map(({ label }) => label)));
    if (labels.size) {
      const stage = doc.createElement("div");
      stage.setAttribute("style", "position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none");
      for (const label of labels) {
        const element = doc.createElement("div");
        element.setAttribute("style", `position:absolute;left:0;top:0;width:${files.width}px;height:${files.height}px;transform-origin:50% 50%`);
        stage.appendChild(element);
        standIns.set(label, { element });
      }
      box.appendChild(stage);
    }
    return { box, canvas, context, files, drawn: layeredMorphDrawn(files.model), standIns, groups: [] };
  }

  protected canvasBacking(view: CanvasView, width: number, height: number, dpr: number) {
    const effectiveDpr = dpr * this.hostScale();
    const inner = this.images.find((entry) => entry.canvas === view)?.inner ?? [];
    const vector = [...view.files.bitmaps.values()].some((bitmap) => bitmap.vector) || inner.some((entry) => entry.poses);
    const drawn = vector ? this.filesRasterSize(view.files) : view.files;
    const resolution = Math.max(drawn.width / Math.max(1, width * effectiveDpr), drawn.height / Math.max(1, height * effectiveDpr));
    const scale = Math.max(1, Math.min(this.reach(), resolution));
    const pixels = Math.max(1, width * effectiveDpr * scale) * Math.max(1, height * effectiveDpr * scale);
    const shrink = pixels > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / pixels) : 1;
    return { w: Math.max(1, Math.round(width * effectiveDpr * scale * shrink)), h: Math.max(1, Math.round(height * effectiveDpr * scale * shrink)) };
  }

  protected placeCanvas(view: CanvasView, rect: Rect) {
    const win = this.span.ownerDocument.defaultView;
    const dpr = win?.devicePixelRatio && win.devicePixelRatio > 0 ? win.devicePixelRatio : 1;
    const rectKey = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    const snapped = view.snap;
    if (snapped && !this.settling && view.painted !== undefined && snapped.rect === rectKey) {
      const wanted = this.canvasBacking(view, snapped.width, snapped.height, dpr);
      if (
        wanted.w > view.canvas.width ||
        wanted.h > view.canvas.height ||
        wanted.w < view.canvas.width - 1 ||
        wanted.h < view.canvas.height - 1
      ) {
        this.settleSoon();
      }
      this.paint(view);
      return;
    }
    const { x, y, width, height } = this.canvasPlacement(rect, dpr);
    const style = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden`;
    if (view.box.getAttribute("style") !== style) view.box.setAttribute("style", style);
    if (view.painted === undefined || snapped?.rect !== rectKey) this.measureStyle();
    const { w, h } = this.canvasBacking(view, width, height, dpr);
    view.snap = { x, y, width, height, rect: rectKey };
    if (view.canvas.width !== w || view.canvas.height !== h) {
      view.canvas.width = w;
      view.canvas.height = h;
      view.painted = undefined;
    }
    view.backing = { width: w, height: h };
    for (const [file, raster] of view.files.rasters) {
      const bitmap = view.files.bitmaps.get(file);
      raster.want = bitmap?.vector ? this.canvasVectorWant(bitmap, view) : { width: raster.width, height: raster.height };
      const painted = this.paintWhileResizing(bitmap, raster, raster.want);
      if (painted) {
        raster.next = undefined;
        installRaster(raster, raster.want, painted.made);
        continue;
      }
      raster.next = this.nextWant(raster.want);
      if (raster.next !== raster.want) this.settleSlicePosesSoon();
      this.refitRaster(view.files, file, raster);
    }
    const image = this.images.find((entry) => entry.canvas === view);
    if (image) this.wantInnerPoses(image);
    this.paint(view);
  }

  protected refitRaster(files: PictureFiles, file: number, raster: FileRaster) {
    const want = raster.next ?? raster.want;
    const bitmap = files.bitmaps.get(file);
    if (raster.busy || files.released || !want || !bitmap?.vector) return;
    const key = `${want.width}x${want.height}|${want.sliceKey ?? ""}`;
    if (sameWant(raster, want) || raster.refused === key) return;
    raster.busy = true;
    const { source, byText } = this.slicedVectorRequest(bitmap.vector, want);
    void this.playback
      .raster(source, { width: bitmap.width, height: bitmap.height }, want.width, want.height, this.span.ownerDocument, this.forecast, byText, this.notes)
      .catch(() => undefined)
      .then((made) => {
        raster.busy = false;
        if (files.released) {
          made?.release();
          return;
        }
        const latest = raster.next ?? raster.want;
        if (made && latest && sameWant(raster, latest) && !sameWant(latest, want)) {
          made.release();
        } else if (made) {
          installRaster(raster, want, made);
          const view = this.images.find((image) => image.files === files)?.canvas;
          if (view) {
            view.painted = undefined;
            this.paint(view);
          }
          this.checkDrawn();
        } else {
          raster.refused = key;
          const image = this.images.find((entry) => entry.files === files);
          if (image) {
            image.broken = true;
            releaseFiles(files);
            const name = image.picture?.files[file]?.name;
            if (name !== undefined) this.reportMorph(image, { image: image.plays[0]!.play.ref.image, file: name, reason: "undrawn" });
            this.build();
            return;
          }
        }
        this.refitRaster(files, file, raster);
      });
  }

  protected paint(view: CanvasView) {
    const inner = this.images.find((entry) => entry.canvas === view)?.inner ?? [];
    const sliceSpec = this.imageSlice();
    const sliceSig = sliceSpec ? formatImageSlice(sliceSpec) : "";
    const layers = view.drawn.map(({ file, opacity, motions }): PaintedLayer => {
      let matrix: Affine | undefined;
      for (const { label } of motions) {
        const pose = view.standIns.get(label)?.pose;
        if (pose) matrix = multiply(matrix ?? IDENTITY, pose.matrix);
      }
      const pose = this.shownPose(inner.find((entry) => entry.file === file)?.poses);
      return {
        file,
        alpha: opacity,
        ...(matrix ? { matrix } : {}),
        wrappers: motions.map(({ wrapper }) => wrapper),
        fades: motions.map(({ label }) => view.standIns.get(label)?.pose?.opacity ?? 1),
        ...(pose
          ? {
              pose: {
                id: `${pose.id}@${pose.width}x${pose.height}`,
                image: pose.image,
                width: pose.width,
                height: pose.height,
                ...(pose.sliceKey
                  ? {
                      sliceKey: pose.sliceKey,
                      slice: pose.slice,
                      targetWidth: pose.targetWidth,
                      targetHeight: pose.targetHeight,
                    }
                  : {}),
              },
            }
          : {}),
      };
    });
    const { canvas, context } = view;
    const smooth = view.smooth !== false;
    const snapSig = view.snap ? `${Math.round(view.snap.width * 100)}x${Math.round(view.snap.height * 100)}` : "";
    const key = `${canvas.width}x${canvas.height}|${snapSig}|${smooth}|${sliceSig}|${layers.map(({ file, alpha, matrix, fades, pose }) => `${file}:${alpha}:${fades.join(" ")}${matrix ? `:${matrix.join(" ")}` : ""}${pose ? `:${pose.id}` : ""}:${view.files.rasters.get(file)?.sliceKey ?? ""}`).join(",")}`;
    if (view.painted === key) return;
    view.painted = key;
    clearCanvas(context, canvas, smooth);
    this.paintLayers(view, context, layers, 0, 1);
  }

  protected paintLayers(view: CanvasView, context: PictureCanvasContext, layers: PaintedLayer[], depth: number, alpha: number) {
    for (let start = 0; start < layers.length; ) {
      const first = layers[start]!;
      const wrapper = first.wrappers[depth];
      let end = start + 1;
      while (wrapper !== undefined && end < layers.length && layers[end]!.wrappers[depth] === wrapper) end += 1;
      const span = layers.slice(start, end);
      start = end;
      if (span.length === 1) {
        this.paintLayer(view, context, first, first.fades.slice(depth).reduce((product, fade) => product * fade, alpha));
        continue;
      }
      const fade = first.fades[depth]!;
      if (fade <= 0) continue;
      const group = fade < 1 ? this.groupCanvas(view, depth) : undefined;
      if (!group) {
        this.paintLayers(view, context, span, depth + 1, alpha * fade);
        continue;
      }
      clearCanvas(group.context, group.canvas, view.smooth !== false);
      this.paintLayers(view, group.context, span, depth + 1, 1);
      context.globalAlpha = alpha * fade;
      context.drawImage(group.canvas, 0, 0, view.canvas.width, view.canvas.height);
      context.globalAlpha = 1;
    }
  }

  protected paintLayer(view: CanvasView, context: PictureCanvasContext, layer: PaintedLayer, alpha: number) {
    const { canvas, files } = view;
    const bitmap = files.bitmaps.get(layer.file);
    const opacity = layer.alpha * alpha;
    if (!bitmap || opacity <= 0) return;
    const assembled = layer.matrix && this.drawnInPieces(view, layer, bitmap) ? this.groupCanvas(view, layer.wrappers.length) : undefined;
    if (assembled) {
      clearCanvas(assembled.context, assembled.canvas, view.smooth !== false);
      this.drawLayer(view, assembled.context, layer, bitmap);
    }
    context.globalAlpha = opacity;
    if (layer.matrix) {
      const [a, b, c, d, e, f] = layer.matrix;
      const sx = canvas.width / files.width;
      const sy = canvas.height / files.height;
      context.setTransform(a, (b * sy) / sx, (c * sx) / sy, d, e * sx, f * sy);
    }
    if (assembled) context.drawImage(assembled.canvas, 0, 0, canvas.width, canvas.height);
    else this.drawLayer(view, context, layer, bitmap);
    if (layer.matrix) context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
  }

  protected resliceWant(view: CanvasView, raster: { sliceKey?: string }, bitmap: PictureBitmap): RasterWant | undefined {
    const want = bitmap.vector ? this.canvasVectorWant(bitmap, view) : undefined;
    return want?.slice && (raster.sliceKey ?? "") !== (want.sliceKey ?? "") ? want : undefined;
  }

  protected bends(view: CanvasView): boolean {
    const image = this.images.find((entry) => entry.canvas === view);
    return !!image && [image, ...image.inner].some((owner) => owner.poses !== undefined);
  }

  protected drawnInPieces(view: CanvasView, layer: PaintedLayer, bitmap: PictureBitmap): boolean {
    const raster = layer.pose ?? view.files.rasters.get(layer.file);
    return raster ? !!this.resliceWant(view, raster, bitmap) : !bitmap.vector && !!this.imageSlice();
  }

  protected drawLayer(view: CanvasView, context: PictureCanvasContext, layer: PaintedLayer, bitmap: PictureBitmap) {
    const { canvas, files } = view;
    const raster = layer.pose ?? files.rasters.get(layer.file);
    const sliceSpec = this.imageSlice();
    if ("imageSmoothingQuality" in context) context.imageSmoothingQuality = raster && (raster.width > canvas.width || raster.height > canvas.height) ? "high" : "low";
    if (raster) {
      const want = this.resliceWant(view, raster, bitmap);
      const resliced =
        !!want?.slice &&
        drawReslicedRaster(
          context,
          raster.image,
          raster.width,
          raster.height,
          raster.slice,
          raster.targetWidth,
          raster.targetHeight,
          bitmap,
          0,
          0,
          canvas.width,
          canvas.height,
          want.slice,
          view.snap?.width ?? canvas.width,
          view.snap?.height ?? canvas.height,
          layer.pose !== undefined || (raster.slice !== undefined && this.bends(view)),
        );
      if (!resliced) {
        const slicedVector = sliceSpec ? undefined : bitmap.vector;
        drawFitted(context, raster.image, slicedVector, bitmap, 0, 0, canvas.width, canvas.height);
      }
    } else {
      drawPicture(
        context,
        bitmap,
        0,
        0,
        canvas.width,
        canvas.height,
        sliceSpec
          ? { spec: sliceSpec, cssWidth: view.snap?.width ?? canvas.width, cssHeight: view.snap?.height ?? canvas.height }
          : undefined,
      );
    }
  }

  protected groupCanvas(view: CanvasView, depth: number) {
    let group = view.groups[depth];
    if (!group) {
      const canvas = view.canvas.ownerDocument.createElement("canvas");
      const context = this.playback.pictureCanvas(canvas);
      if (!context) return undefined;
      group = { canvas, context };
      view.groups[depth] = group;
    }
    if (group.canvas.width !== view.canvas.width || group.canvas.height !== view.canvas.height) {
      group.canvas.width = view.canvas.width;
      group.canvas.height = view.canvas.height;
    }
    return group;
  }

  layout() {
    if (!this.shadowHost) {
      if (this.images.some((state) => state.picture && this.liveArtifact(state.slot) && !state.broken && state.files && this.pictureRect(state.files, state.layer, this.computed()))) this.build();
      return;
    }
    const live = this.computed();
    const computed = live && styleSnapshot(live, true);
    const count = this.layers.length;
    for (const state of this.images) {
      if (!state.picture || !this.liveArtifact(state.slot) || state.broken || !state.files) continue;
      if (!!this.pictureRect(state.files, state.layer, computed) !== !!state.canvas) {
        this.build();
        return;
      }
    }
    const content = this.layerBoxes(computed).content;
    const padding = this.layerBoxes(computed).padding;
    const inner = this.cornerRadii(computed, this.layerBoxes(computed), padding);
    const rounding = inner.some((radius) => radius > 0)
      ? `;border-radius:${inner[0]}px ${inner[2]}px ${inner[4]}px ${inner[6]}px / ${inner[1]}px ${inner[3]}px ${inner[5]}px ${inner[7]}px`
      : "";
    const frame = `inset:0;box-sizing:border-box;padding:${content.y}px ${padding.width - content.x - content.width}px ${padding.height - content.y - content.height}px ${content.x}px${rounding}`;
    for (const { div, layer } of this.statics) {
      const style = `position:absolute;${frame};background-image:${this.shownLayer(layer)};${this.layerStyle(computed, count - 1 - layer)}`;
      if (div.getAttribute("style") !== style) div.setAttribute("style", style);
    }
    this.isolateBackground(computed, frame);
    const area = this.areaOf(computed);
    const arealess = !(area.width > 0 && area.height > 0);
    if (arealess && this.placed) {
      this.styled = this.styleKey(computed);
      this.remeasure = true;
      return;
    }
    this.arealess = arealess;
    if (!arealess) this.resize.see(area, this.playback.now);
    if (this.arealess) {
      this.checkDrawn();
      return;
    }
    this.placed = true;
    if (this.remeasure) {
      this.remeasure = false;
      const style = this.sizing.style;
      this.measureStyle();
      if (this.sizing.style !== style && !this.settling) {
        this.relayout();
        return;
      }
    }
    const rendering = computed?.getPropertyValue("image-rendering") ?? "";
    const smooth = rendering !== "pixelated" && rendering !== "crisp-edges";
    for (const view of [...this.stills.flatMap((still) => still.canvases ?? []), ...this.images.map((image) => image.canvas)]) {
      if (view) view.smooth = smooth;
    }
    this.styled = this.styleKey(computed);
    for (const still of this.stills) {
      if (still.canvases) this.placeStill(still, computed);
    }
    for (const state of this.images) {
      if (!state.canvas) continue;
      const rect = this.pictureRect(state.files, state.layer, computed, area);
      if (rect) this.placeCanvas(state.canvas, rect);
    }
    this.checkDrawn();
  }

  protected arealess = false;

  protected placed = false;

  protected isolateBackground(computed: CSSStyleDeclaration | undefined, frame: string) {
    const host = this.shadowHost!;
    const blending = (computed?.getPropertyValue("background-blend-mode") ?? "")
      .split(",")
      .some((mode) => mode.trim() !== "" && mode.trim() !== "normal");
    const hostStyle = blending ? `${HOST_STYLE};isolation:isolate` : HOST_STYLE;
    if (host.getAttribute("style") !== hostStyle) host.setAttribute("style", hostStyle);
    if (!blending) {
      this.backdrop?.remove();
      this.backdrop = undefined;
      return;
    }
    const backdrop = (this.backdrop ??= this.span.ownerDocument.createElement("div"));
    const clip = layerValue(computed?.getPropertyValue("background-clip") ?? "", this.layers.length - 1);
    const color = computed?.getPropertyValue("background-color") || "transparent";
    const style = `position:absolute;${frame};background-color:${color}${clip ? `;background-clip:${clip}` : ""}`;
    if (backdrop.getAttribute("style") !== style) backdrop.setAttribute("style", style);
    const root = host.shadowRoot!;
    if (root.firstChild !== backdrop) root.insertBefore(backdrop, root.firstChild);
  }

  protected followResize() {
    if (!this.resize.rested) {
      this.resize.frame(this.playback.now);
      if (!this.resize.rested) return;
      this.drawAtRest();
    }
    for (const image of this.images) {
      for (const owner of [image, ...image.inner]) if (owner.poses?.resizing) this.drawResizing(owner);
    }
  }

  render() {
    if (this.frozen || this.disposed) return;
    this.renderHeads();
    this.followResize();
  }

  protected renderHeads() {
    for (const image of this.images) {
      if (image.canvas) {
        const canvas = image.canvas;
        this.renderFrame(
          canvas,
          image.slot.artifact,
          image.plays,
          (frame, heads) => {
            canvas.drawn = layeredMorphDrawn(canvas.files.model, frame);
            image.plays.forEach(({ play }, i) => this.moveStandIns(canvas, play, heads[i]!));
            this.paint(canvas);
          },
          image.turned,
        );
      }
      if (image.poses) this.renderPoses(image);
      for (const inner of image.inner) if (inner.poses) this.renderPoses(inner);
    }
  }

  protected renderFrame(
    target: { last?: string },
    artifact: MorphArtifact | undefined,
    plays: { play: MorphPlay; occurrence?: Occurrence }[],
    draw: (frame: MorphFrameState, heads: (number | "rest")[]) => void,
    turned?: boolean,
  ) {
    if (!artifact || !plays.some((p) => p.occurrence)) return;
    const heads = plays.map(({ occurrence }) => {
      const head = occurrence ? this.playback.playhead(occurrence) : undefined;
      if (!head || !("offset" in head)) return turned ? 0 : ("rest" as const);
      return turned ? 1 - head.offset : head.offset;
    });
    const signature = heads.join(",");
    if (target.last === signature) return;
    target.last = signature;
    const offsets: Record<string, number> = Object.create(null);
    plays.forEach(({ play }, i) => {
      const at = heads[i]!;
      if (at !== "rest") offsets[play.morph] = at;
    });
    draw(Object.keys(offsets).length ? morphFrameState(artifact, morphPosesAt(artifact, offsets)) : restFrame(), heads);
  }

  protected moveStandIns(view: CanvasView, play: MorphLayerPlay, at: number | "rest") {
    const box = { width: view.files.width, height: view.files.height };
    for (const [label, standIn] of view.standIns) {
      const track = play.motion && own(play.motion, label);
      if (!track) continue;
      if (at === "rest") {
        standIn.effect?.cancel();
        standIn.pose = undefined;
        continue;
      }
      if (standIn.effect === undefined) standIn.effect = this.playback.animate(standIn.element, morphMotionKeyframes(track) as Keyframe[]) ?? null;
      if (!standIn.effect) continue;
      standIn.effect.sample(clamp01(at));
      standIn.pose = this.playback.readPose(standIn.element, box);
    }
  }

  protected releaseMotions() {
    for (const image of this.images) {
      for (const standIn of image.canvas?.standIns.values() ?? []) standIn.effect?.cancel();
    }
  }

  freeze() {
    if (this.frozen || this.disposed) return;
    this.frozen = true;
    if (this.slicePoseTimer !== undefined) this.span.ownerDocument.defaultView?.clearTimeout(this.slicePoseTimer);
    this.slicePoseTimer = undefined;
    for (const image of this.images) {
      for (const entry of this.occurrencesOf(image)) {
        if (entry.occurrence) this.playback.letGo(entry.occurrence);
        entry.occurrence = undefined;
      }
    }
    this.group.remove(this);
    for (const resolve of this.drawnWaiters.splice(0)) resolve();
  }

  dispose() {
    if (this.disposed) return;
    this.freeze();
    this.disposed = true;
    this.releaseMotions();
    for (const image of this.images) {
      image.slot.dispose();
      image.loading = undefined;
      releaseFiles(image.files);
      image.canvas = undefined;
      this.releasePoses(image);
      for (const inner of image.inner) {
        inner.slot.dispose();
        this.releasePoses(inner);
      }
    }
    for (const still of this.stills) {
      still.canvases = undefined;
      this.releaseStill(still);
    }
    for (const entry of this.outlines) this.dropOutline(entry);
    if (this.settleTimer !== undefined) this.span.ownerDocument.defaultView?.clearTimeout(this.settleTimer);
    this.settleTimer = undefined;
    if (this.slicePoseTimer !== undefined) this.span.ownerDocument.defaultView?.clearTimeout(this.slicePoseTimer);
    this.slicePoseTimer = undefined;
    this.playback.forget(this);
    delete (this.span as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph;
  }
}

function sameOutside(a: string, b: string, groups: readonly string[]): boolean {
  let first: unknown;
  let second: unknown;
  try {
    first = JSON.parse(a);
    second = JSON.parse(b);
  } catch {
    return false;
  }
  if (!first || !second || typeof first !== "object" || typeof second !== "object") return false;
  const left = first as Record<string, unknown>;
  const right = second as Record<string, unknown>;
  const names = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...names].every((name) => groups.includes(name) || left[name] === right[name]);
}

function changePair(ref: MorphRef, morph: string): { from: string; to: string; kept: string; groups: string[] } | undefined {
  const text = own(ref.recipes, morph);
  if (text === undefined) return undefined;
  let recipe: unknown;
  try {
    recipe = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!recipe || typeof recipe !== "object") return undefined;
  const { keyframes, ...kept } = recipe as { keyframes?: { offset?: unknown; states?: unknown }[] };
  if (!Array.isArray(keyframes) || keyframes.length !== 2 || keyframes[0]?.offset !== 0 || keyframes[1]?.offset !== 1) return undefined;
  const { states: from } = keyframes[0];
  const { states: to } = keyframes[1];
  if (!from || !to || typeof from !== "object" || typeof to !== "object") return undefined;
  const groups = [...new Set([...Object.keys(from), ...Object.keys(to)])];
  return { from: JSON.stringify(from), to: JSON.stringify(to), kept: JSON.stringify(kept), groups };
}

function morphGroups(artifact: MorphArtifact, morph: string): Set<string> {
  return new Set(Object.entries(artifact.groups).flatMap(([group, owner]) => (owner === morph ? [group] : [])));
}

function movesLayers(play: MorphPlay): boolean {
  return Object.keys(play.motion ?? {}).length > 0;
}

function cutMorph(artifact: MorphArtifact, play: MorphPlay): boolean {
  if (movesLayers(play)) return false;
  const groups = morphGroups(artifact, play.morph);
  return (
    !(artifact.paints ?? []).some((entry) => groups.has(entry.group)) &&
    artifact.segments.every(
      (segment) => !groups.has(segment.group) || (segment.clips.length === 0 && segment.transitions.every((t) => t.kind === "cut" || t.kind === "hold")),
    )
  );
}

function cutOffsets(artifact: MorphArtifact, morph: string): number[] {
  const groups = morphGroups(artifact, morph);
  const marks = new Set([0, 1]);
  for (const segment of artifact.segments) {
    if (!groups.has(segment.group)) continue;
    marks.add(segment.from.offset);
    marks.add(segment.to.offset);
  }
  for (const [group, entries] of Object.entries(artifact.schedules)) {
    if (groups.has(group)) for (const entry of entries) marks.add(entry.offset);
  }
  const sorted = [...marks].filter((at) => Number.isFinite(at) && at >= 0 && at <= 1).sort((a, b) => a - b);
  return sorted.flatMap((at, i) => {
    const next = sorted[i + 1];
    return next !== undefined && next > at ? [at, (at + next) / 2] : [at];
  });
}

export function movedMarkup(
  markup: string,
  host: Element,
  natural: { width: number; height: number },
  moves: (label: string) => { track: readonly MorphMotionFrame[]; offset: number }[],
  animate: MorphMotionAnimator,
): string | undefined {
  const doc = host.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  if (!view?.DOMParser || !view.XMLSerializer) return undefined;
  const svg = doc.importNode(new view.DOMParser().parseFromString(markup, "image/svg+xml").documentElement, true);
  inert(svg);
  const stage = doc.createElement("div");
  stage.setAttribute("style", `position:absolute;left:0;top:0;width:${natural.width}px;height:${natural.height}px;overflow:hidden;visibility:hidden;pointer-events:none`);
  stage.appendChild(svg);
  host.appendChild(stage);
  try {
    for (const element of Array.from(svg.querySelectorAll("[data-morph-motion]"))) {
      for (const { track, offset } of moves(element.getAttribute("data-morph-motion")!)) {
        const effect = animate(element, morphMotionKeyframes(track) as Keyframe[]);
        if (!effect?.commit) return undefined;
        try {
          effect.sample(offset);
          effect.commit();
        } finally {
          effect.cancel();
        }
      }
    }
    return new view.XMLSerializer().serializeToString(svg);
  } catch {
    return undefined;
  } finally {
    stage.remove();
  }
}

function motionOffset(track: readonly MorphMotionFrame[], offset: number): number {
  if (offset < 1) return offset;
  const keys = new Set(track.flatMap(({ values }) => Object.keys(values)));
  const loops = [...keys].every((key) => {
    const set = track.filter(({ values }) => (values as Record<string, string | undefined>)[key] !== undefined);
    return (set[0]?.values as Record<string, string | undefined>)[key] === (set.at(-1)?.values as Record<string, string | undefined>)[key];
  });
  return loops ? 0 : offset;
}

function poseOffsets(plays: readonly MorphPlay[], heads: readonly PoseHead[]): Record<string, number> | undefined {
  const offsets: Record<string, number> = Object.create(null);
  plays.forEach((play, i) => {
    const at = heads[i];
    if (at !== undefined && at !== REST_POSE) offsets[play.morph] = at;
  });
  return Object.keys(offsets).length ? offsets : undefined;
}

function poseSetFinished(set: PoseSet): boolean {
  return !set.running && set.queue.length === 0;
}

function quantizePose(head: PoseHead, grid: number | undefined, plan: readonly number[] | undefined): PoseHead {
  if (head === REST_POSE) return head;
  if (grid === undefined) return clamp01(head);
  if (!(grid > 0)) return REST_POSE;
  if (!plan || plan.length === 0) return Math.round(clamp01(head) * grid) / grid;
  let lo = 0;
  let hi = plan.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (plan[mid]! <= head) lo = mid;
    else hi = mid;
  }
  return Math.abs(plan[hi]! - head) < Math.abs(head - plan[lo]!) ? plan[hi]! : plan[lo]!;
}

const clamp01 = (offset: number) => Math.max(0, Math.min(1, offset));

function playPlan(artifact: MorphArtifact, play: MorphPlay): PosePlan | undefined {
  const groups = morphGroups(artifact, play.morph);
  const overshootDrawn = artifact.segments.some((segment) => groups.has(segment.group) && segment.transitions.some((t) => t.kind === "morph" && t.overshoot));
  return posePlan(play.timing, overshootDrawn);
}

function onScreen(image: ImageState, morph: string): number | undefined {
  const poses = image.poses;
  const set = poses?.showing;
  if (!poses || !set || poses.shown === REST_POSE || !set.overshoots[0]) return undefined;
  const at = set.frames.get(poses.shown)?.offsets[morph];
  return at !== undefined && Number.isFinite(at) ? at : undefined;
}

function groupPoseText(group: string, pose: MorphGroupPose, cut: boolean): string {
  if (!("segment" in pose)) return `${group}=${pose.state}/${pose.last ?? ""}`;
  const at = cut ? (pose.progress <= 0 ? "0" : pose.progress >= 1 ? "1" : "m") : String(pose.progress);
  return `${group}@${pose.segment}:${at}`;
}

function poseKey(artifact: MorphArtifact, plays: readonly MorphPlay[], heads: readonly PoseHead[], cut: ReadonlySet<string>): string {
  const offsets = poseOffsets(plays, heads);
  if (!offsets) return REST_POSE;
  const poses = morphPosesAt(artifact, offsets);
  const parts = Object.keys(poses)
    .sort()
    .map((group) => groupPoseText(group, poses[group]!, cut.has(group)));
  plays.forEach((play, i) => {
    const head = heads[i];
    if (head !== undefined && head !== REST_POSE && movesLayers(play)) parts.push(`~${i}@${clamp01(head)}`);
  });
  return parts.join("|");
}

function frameText(state: MorphFrameState): string {
  const byName = <V>(map: Map<string, V>): [string, V][] => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([
    [...state.shown].sort(),
    [...state.hidden].sort(),
    byName(state.geometry),
    byName(state.paint).map(([node, values]) => [node, Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]),
    byName(state.gradients),
    byName(state.opacity).filter(([, opacity]) => opacity !== 1),
    byName(state.clips),
    byName(state.reaches),
    byName(state.spread),
    byName(state.masks),
  ]);
}

function releaseFiles(files: PictureFiles | undefined) {
  if (!files || files.released) return;
  files.released = true;
  for (const raster of files.rasters.values()) raster.release();
}

function clearCanvas(context: PictureCanvasContext, canvas: HTMLCanvasElement, smooth = true) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = smooth;
}

function styleSnapshot(computed: CSSStyleDeclaration, settled: boolean): CSSStyleDeclaration {
  const values = new Map(STYLE_KEYS.map((name) => [name, computed.getPropertyValue(name)]));
  return {
    getPropertyValue: (name: string) => {
      let value = values.get(name);
      if (value === undefined) {
        value = computed.getPropertyValue(name);
        if (settled) values.set(name, value);
      }
      return value;
    },
  } as unknown as CSSStyleDeclaration;
}

function positioningArea(span: HTMLElement, computed: CSSStyleDeclaration | undefined) {
  const px = (name: string) => Number.parseFloat(computed?.getPropertyValue(name) ?? "");
  const width = px("width");
  const height = px("height");
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return { width: span.clientWidth, height: span.clientHeight };
  }
  const sum = (...names: string[]) => names.reduce((total, name) => total + (px(name) || 0), 0);
  const borderBox = computed?.getPropertyValue("box-sizing") === "border-box";
  return borderBox
    ? {
        width: width - sum("border-left-width", "border-right-width"),
        height: height - sum("border-top-width", "border-bottom-width"),
      }
    : {
        width: width + sum("padding-left", "padding-right"),
        height: height + sum("padding-top", "padding-bottom"),
      };
}

const EXECUTABLE = new Set(["script", "iframe", "object", "embed"]);

function inert(root: Element) {
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    if (EXECUTABLE.has(element.localName.toLowerCase())) {
      element.remove();
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const link = name === "href" || name.endsWith(":href") || name === "src";
      const scheme = [...attribute.value].filter((c) => c.charCodeAt(0) > 32 && c.charCodeAt(0) !== 127).join("");
      if (name.startsWith("on") || (link && /^javascript:/i.test(scheme))) {
        element.removeAttribute(attribute.name);
      }
    }
  }
}

function drawnSize(image: CanvasImageSource, fallback: { width: number; height: number }): { width: number; height: number } {
  const { width, height } = image as { width?: unknown; height?: unknown };
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : fallback;
}

function drawFitted(context: Pick<PictureCanvasContext, "drawImage">, image: CanvasImageSource, vector: SvgLayerSource | undefined, natural: { width: number; height: number }, x: number, y: number, width: number, height: number) {
  const fitted = fittedDraw(vector?.fit, drawnSize(image, natural), x, y, width, height);
  if (!fitted) {
    context.drawImage(image, x, y, width, height);
    return;
  }
  const { source, target } = fitted;
  if (source.width > 0 && source.height > 0) context.drawImage(image, source.x, source.y, source.width, source.height, target.x, target.y, target.width, target.height);
}

const SAME_EDGE = 1e-6;

const vectorSliceGeometries = new WeakMap<SvgLayerSource, SvgSliceGeometry | null>();

function vectorSliceGeometry(bitmap: PictureBitmap): SliceSourceGeometry {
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

function wholePixelBands(start: number, size: number, lead: number, trail: number): readonly [number, number, number, number] {
  const end = start + size;
  const first = start + lead;
  const second = end - trail;
  const cut = (at: number) =>
    at - start < SAME_EDGE ? start : end - at < SAME_EDGE ? end : Math.min(end, Math.max(start, Math.round(at)));
  const from = cut(first);
  return [start, from, second - first < SAME_EDGE ? from : Math.max(from, cut(second)), end];
}

function installRaster(raster: StillRaster | FileRaster, want: RasterWant, made: SvgLayerRaster) {
  raster.release?.();
  raster.image = made.image;
  raster.release = made.release;
  raster.width = want.width;
  raster.height = want.height;
  raster.sliceKey = want.sliceKey;
  raster.slice = want.slice;
  raster.targetWidth = want.targetWidth;
  raster.targetHeight = want.targetHeight;
}

function onePoseSet(planned: PoseSet, size: RasterWant, id: string, frame: PoseFrame): PoseSet {
  return {
    ...planned,
    width: size.width,
    height: size.height,
    sliceKey: size.sliceKey,
    slice: size.slice,
    targetWidth: size.targetWidth,
    targetHeight: size.targetHeight,
    frames: new Map([[id, { offsets: frame.offsets, motions: frame.motions, between: frame.between }]]),
    queue: [],
    running: true,
    released: false,
  };
}

function unevenBands(source: readonly number[], drawn: readonly number[]): boolean {
  const scales = source.flatMap((size, i) => (size > SAME_EDGE && drawn[i]! > SAME_EDGE ? [drawn[i]! / size] : []));
  return Math.max(...scales) > Math.min(...scales) * (1 + UNEVEN_BANDS);
}

function drawReslicedRaster(
  context: Pick<PictureCanvasContext, "drawImage">,
  image: CanvasImageSource,
  imgW: number,
  imgH: number,
  srcSlice: ImageSliceSpec | undefined,
  srcTargetW: number | undefined,
  srcTargetH: number | undefined,
  bitmap: PictureBitmap,
  x: number,
  y: number,
  width: number,
  height: number,
  dstSlice: ImageSliceSpec,
  dstCssW: number,
  dstCssH: number,
  stretched: boolean,
  srcGeometry?: SliceSourceGeometry,
): boolean {
  if (!(imgW > 0 && imgH > 0 && width > 0 && height > 0 && dstCssW > 0 && dstCssH > 0)) return false;
  if ((image as { width?: unknown }).width === 0) return true;
  if (srcSlice && !sameSliceSpec(srcSlice, dstSlice)) return false;
  const geom = srcGeometry ?? vectorSliceGeometry(bitmap);
  const dstBands = resolveImageSliceBands(dstSlice, geom.srcBox.width, geom.srcBox.height, dstCssW, dstCssH, geom.intrinsicCss);
  if (!dstBands) return false;
  let srcL: number;
  let srcR: number;
  let srcT: number;
  let srcB: number;
  if (srcSlice && srcTargetW && srcTargetH && srcTargetW > 0 && srcTargetH > 0) {
    const srcBands = resolveImageSliceBands(srcSlice, geom.srcBox.width, geom.srcBox.height, srcTargetW, srcTargetH, geom.intrinsicCss);
    if (!srcBands) return false;
    srcL = (srcBands.dst.left / srcTargetW) * imgW;
    srcR = (srcBands.dst.right / srcTargetW) * imgW;
    srcT = (srcBands.dst.top / srcTargetH) * imgH;
    srcB = (srcBands.dst.bottom / srcTargetH) * imgH;
  } else {
    srcL = (dstBands.src.left / dstBands.srcW) * imgW;
    srcR = (dstBands.src.right / dstBands.srcW) * imgW;
    srcT = (dstBands.src.top / dstBands.srcH) * imgH;
    srcB = (dstBands.src.bottom / dstBands.srcH) * imgH;
  }
  const dstUnitX = width / dstCssW;
  const dstUnitY = height / dstCssH;
  const dstL = dstBands.dst.left * dstUnitX;
  const dstR = dstBands.dst.right * dstUnitX;
  const dstT = dstBands.dst.top * dstUnitY;
  const dstB = dstBands.dst.bottom * dstUnitY;
  const shift = Math.max(
    Math.abs((srcL * width) / imgW - dstL) / dstUnitX,
    Math.abs((srcR * width) / imgW - dstR) / dstUnitX,
    Math.abs((srcT * height) / imgH - dstT) / dstUnitY,
    Math.abs((srcB * height) / imgH - dstB) / dstUnitY,
  );
  if (stretched && shift <= MOST_EDGE_SHIFT && (unevenBands([srcL, imgW - srcL - srcR, srcR], [dstL, width - dstL - dstR, dstR]) || unevenBands([srcT, imgH - srcT - srcB, srcB], [dstT, height - dstT - dstB, dstB]))) {
    context.drawImage(image, 0, 0, imgW, imgH, x, y, width, height);
    return true;
  }
  const sx = [0, srcL, imgW - srcR, imgW] as const;
  const sy = [0, srcT, imgH - srcB, imgH] as const;
  const dx = wholePixelBands(x, width, dstL, dstR);
  const dy = wholePixelBands(y, height, dstT, dstB);
  for (let row = 0; row < 3; row++) {
    const sy0 = sy[row]!;
    const sy1 = sy[row + 1]!;
    const sh = sy1 - sy0;
    const dy0 = dy[row]!;
    const dy1 = dy[row + 1]!;
    const dh = dy1 - dy0;
    if (!(sh > 0 && dh > 0)) continue;
    for (let col = 0; col < 3; col++) {
      const sx0 = sx[col]!;
      const sx1 = sx[col + 1]!;
      const sw = sx1 - sx0;
      const dx0 = dx[col]!;
      const dx1 = dx[col + 1]!;
      const dw = dx1 - dx0;
      if (!(sw > 0 && dw > 0)) continue;
      context.drawImage(image, sx0, sy0, sw, sh, dx0, dy0, dw, dh);
    }
  }
  return true;
}

function drawSlicedRaster(
  context: Pick<PictureCanvasContext, "drawImage">,
  bitmap: PictureBitmap,
  x: number,
  y: number,
  width: number,
  height: number,
  slice: ImageSliceSpec,
  cssWidth: number,
  cssHeight: number,
): boolean {
  if (bitmap.vector) return false;
  if ((bitmap.image as { width?: unknown }).width === 0) return true;
  const bands = resolveImageSliceBands(
    slice,
    bitmap.width,
    bitmap.height,
    cssWidth,
    cssHeight,
    { width: bitmap.width, height: bitmap.height },
  );
  if (!bands) return false;
  const unitX = cssWidth > 0 ? width / cssWidth : 1;
  const unitY = cssHeight > 0 ? height / cssHeight : 1;
  const dstL = bands.dst.left * unitX;
  const dstR = bands.dst.right * unitX;
  const dstT = bands.dst.top * unitY;
  const dstB = bands.dst.bottom * unitY;
  const sx = [0, bands.src.left, bitmap.width - bands.src.right, bitmap.width] as const;
  const sy = [0, bands.src.top, bitmap.height - bands.src.bottom, bitmap.height] as const;
  const dx = wholePixelBands(x, width, dstL, dstR);
  const dy = wholePixelBands(y, height, dstT, dstB);
  const box = bitmap.box;
  for (let row = 0; row < 3; row++) {
    const sy0 = sy[row]!;
    const sy1 = sy[row + 1]!;
    const sh = sy1 - sy0;
    const dy0 = dy[row]!;
    const dy1 = dy[row + 1]!;
    const dh = dy1 - dy0;
    if (!(sh > 0 && dh > 0)) continue;
    for (let col = 0; col < 3; col++) {
      const sx0 = sx[col]!;
      const sx1 = sx[col + 1]!;
      const sw = sx1 - sx0;
      const dx0 = dx[col]!;
      const dx1 = dx[col + 1]!;
      const dw = dx1 - dx0;
      if (!(sw > 0 && dw > 0)) continue;
      if (!box) {
        context.drawImage(bitmap.image, sx0, sy0, sw, sh, dx0, dy0, dw, dh);
        continue;
      }
      const ix0 = Math.max(sx0, box.x);
      const ix1 = Math.min(sx1, box.x + box.width);
      const iy0 = Math.max(sy0, box.y);
      const iy1 = Math.min(sy1, box.y + box.height);
      if (!(ix1 > ix0 && iy1 > iy0)) continue;
      const tx0 = dx0 + ((ix0 - sx0) / sw) * dw;
      const tx1 = dx0 + ((ix1 - sx0) / sw) * dw;
      const ty0 = dy0 + ((iy0 - sy0) / sh) * dh;
      const ty1 = dy0 + ((iy1 - sy0) / sh) * dh;
      context.drawImage(
        bitmap.image,
        ix0 - box.x,
        iy0 - box.y,
        ix1 - ix0,
        iy1 - iy0,
        tx0,
        ty0,
        tx1 - tx0,
        ty1 - ty0,
      );
    }
  }
  return true;
}

function drawPicture(
  context: Pick<PictureCanvasContext, "drawImage">,
  bitmap: PictureBitmap,
  x: number,
  y: number,
  width: number,
  height: number,
  slice?: { spec: ImageSliceSpec; cssWidth: number; cssHeight: number },
) {
  if (slice && drawSlicedRaster(context, bitmap, x, y, width, height, slice.spec, slice.cssWidth, slice.cssHeight)) {
    return;
  }
  const box = bitmap.box;
  if (!box) {
    drawFitted(context, bitmap.image, bitmap.vector, bitmap, x, y, width, height);
    return;
  }
  if ((bitmap.image as { width?: unknown }).width === 0) return;
  const scaleX = width / bitmap.width;
  const scaleY = height / bitmap.height;
  context.drawImage(bitmap.image, x + box.x * scaleX, y + box.y * scaleY, box.width * scaleX, box.height * scaleY);
}
