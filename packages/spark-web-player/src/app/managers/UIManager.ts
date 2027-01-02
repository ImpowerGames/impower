import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import AnimationPlayer, { getEffectTiming } from "../../../../spark-dom/src/classes/AnimationPlayer";
import LayoutMotion, { layoutRuleClasses, namesLayoutTransition, type LayoutBox, type LayoutChanges, type LayoutStart } from "../../../../spark-dom/src/classes/LayoutMotion";
import PresencePlayer from "../../../../spark-dom/src/classes/PresencePlayer";
import { PAGE_TICK_PROPERTY, registerPageTick } from "../../../../spark-dom/src/utils/tickWithPage";
import { appendImageObjects, createImageElement } from "../../../../spark-dom/src/utils/createImageElement";
import { endTravelsWithin, haltPicture, movePictureState, placePicture, scheduleTravel, travelPicture } from "../../../../spark-dom/src/utils/placePicture";
import {
  createCutsceneElement,
  createVideoElement,
} from "../../../../spark-dom/src/utils/createVideoElement";
import { resolveAnimationTargets } from "../../../../spark-dom/src/utils/resolveAnimationTargets";
import { getCssTokenValue } from "../../../../spark-dom/src/utils/getCssTokenValue";
import { getElementContent } from "../../../../spark-dom/src/utils/getElementContent";
import { STYLE_SCOPE, styleScopeOf } from "../utils/styleScopes";
import { ReplacedPictures } from "../utils/ReplacedPictures";
import { leaveToNext, takeOver } from "../utils/takeOver";
import { getHiddenUntilAnimation } from "../../../../spark-dom/src/utils/getHiddenUntilAnimation";
import { getRevealAnimation } from "../../../../spark-dom/src/utils/getRevealAnimation";
import {
  splitBeatWritePhases,
  type BeatWritePhase,
} from "../../../../spark-engine/src/game/core/classes/presenters/beatWrites";
import {
  getTextEffectKeyframes,
  getTextEffectStylesheet,
  getTextEffectTiming,
  isFiniteTextEffect,
} from "../../../../spark-dom/src/utils/textEffectStylesheet";
import type { AnimationTiming } from "../../../../spark-engine/src/game/modules/ui/types/AnimationTiming";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import { presentTime } from "../../../../spark-dom/src/utils/presentTime";
import { whenUnseen } from "../../../../spark-dom/src/utils/whenUnseen";
import { marksOrigin, originIds } from "../utils/streamOrigin";
import { BatchMarks } from "../utils/BatchMarks";
import { BendClock } from "./BendClock";
import { scrollEnd } from "../utils/scrollEnd";
import { streamEntries } from "../utils/streamEntries";
import { noteUpdatedStyle, showsUpdatedStyle, undoUpdatedStyle } from "../utils/updatedStyle";
import { BatchPage, findTargets } from "./BatchPage";
import {
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
  STREAM_STACK_ATTRIBUTE,
  SWAP_STATE_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import type { TextInstruction } from "../../../../spark-engine/src/game/core/types/Instruction";
import type { Animation } from "../../../../spark-engine/src/game/modules/ui/types/Animation";
import { AnimateElementsMessage, type AnimateElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import {
  BatchElementsMessage,
  type BatchElementsParams,
  isPlainBatch,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { ObserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ObserveElementMessage";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { LayoutMotionMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/LayoutMotionMessage";
import { StyleImageMessage, type StyleStanding } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import { StartWordsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import { PictureSwaps } from "./PictureSwaps";
import { PREPARED_FRAME_MS, PreparedStart } from "./PreparedStart";
import { StyleBendsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import { StyleImagesMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImagesMessage";
import { MotionBeginMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MotionBeginMessage";
import { MotionEndedMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MotionEndedMessage";
import { WordsPaintedMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WordsPaintedMessage";
import { playedAnimations, untilMotionEnds } from "../utils/motionEnded";
import {
  type PlayCutsceneParams,
  PlayCutsceneMessage,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/PlayCutsceneMessage";
import {
  SetThemeMessage,
  type ScreenMatchMode,
  type UIReferenceResolution,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import {
  type ShowingParams,
  ShowingMessage,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { ColorSchemeHost } from "../ColorSchemeHost";
import { SkipCutsceneMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SkipCutsceneMessage";
import { EndLeaveMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/EndLeaveMessage";
import { SweepReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SweepReconcileMessage";
import { UnobserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UnobserveElementMessage";
import { UpdateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import {
  type LayeredPicture,
  type MorphImageContent,
  pictureStyleValue,
  type PictureTravel,
  type WriteImageInstruction,
  WriteImageMessage,
  type WriteImageParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { WriteTextMessage, type WriteTextParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { MorphArtifactMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MorphArtifactMessage";
import { MorphNeedMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MorphNeedMessage";
import { MorphStillMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MorphStillMessage";
import {
  SpeechMessage,
  type SpeechParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/SpeechMessage";
import type { ThemeVariables } from "../../../../sparkle-style-transformer/src/types/themeVariables";
import { escapeCssIdentifier } from "../../../../sparkle-style-transformer/src/utils/themeVariableName";
import { PRESENCE_ATTRIBUTE, STYLE_IMAGE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { getCssEquivalent } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { readCssPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import { parseImageSlice } from "../../../../sparkle-style-transformer/src/utils/imageSlice";
import { cssList } from "@impower/sparkdown/src/morph/cssList";
import { addAnimationEffects, type ImageEffect } from "../utils/imageEffects";
import { answeredInBatch } from "../utils/answeredInBatch";
import { endLayerSteps, layerSteps, playLayerStep } from "../utils/layerSteps";
import { leftoverPictures } from "../utils/leftoverPictures";
import { setShown, shownOf, shownPicture, type ShownPicture } from "../utils/shownPictures";
import { onPageFrame, pageHidden } from "../utils/pageFrame";
import { remainingMs } from "../utils/remainingMs";
import { shiftBatch } from "../utils/shiftBatch";
import { showingMarks } from "../utils/showingMarks";
import { getCssPropertyNames } from "../../../../sparkle-style-transformer/src/utils/getCssPropertyNames";
import type { Clock } from "../../../../spark-engine/src/game/core/classes/Clock";
import type { StreamMessage } from "../../../../spark-engine/src/game/core/classes/Connection";
import { isAdvanceKey } from "../../../../spark-engine/src/game/core/utils/isAdvanceKey";
import { Manager } from "../Manager";
import type { LiveClip } from "./AudioManager";
import { WaitingBatches, type Answer, type DirectOp, type Waiting } from "./WaitingBatches";
import { MorphGroup, MorphPlayback, readElementImageSlice, type MorphLayer, type PictureBitmap } from "../morph/MorphPlayback";
import { keyframeScale, keyframesScale } from "@impower/spark-engine/src/game/modules/ui/utils/keyframeScale";
import { ConfigureAssetsMessage } from "../../../../spark-engine/src/game/modules/assets/classes/messages/ConfigureAssetsMessage";
import { drawsOnCanvas } from "../../../../spark-engine/src/game/modules/assets/utils/drawsOnCanvas";
import { DrawAheadMessage, type DrawAheadPicture } from "../../../../spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { BoxForecast } from "./BoxForecast";
import { isSvgFile } from "../assets/AssetCache";
import { BitmapPaint, FAINTEST_PAINTED_OPACITY, framePaint, type BitmapBox, type PictureDrawing } from "./BitmapPaint";
import { DrawAhead, type AheadDrawing } from "./DrawAhead";
import { LeavingElements } from "./LeavingElements";
import { PresenceRequests } from "./PresenceRequests";
import { carriesStyleBends, keepsLayoutMotion, StyleBends } from "./StyleBends";
import { WordsPainted } from "./WordsPainted";
import { WordStarts } from "./WordStarts";
import { getEventData } from "../utils/getEventData";
import { typesLetters, type WriteParams } from "../utils/typesLetters";
import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";

type ContentTarget = { els: HTMLElement[]; property: string };

type WriteDecision =
  | "skip"
  | "same"
  | "write"
  | "rebuild";

type WriteKind = typeof WriteTextMessage.type | typeof WriteImageMessage.type;

const FOLLOW_END_SLACK_PX = 4;

const BOTTOM_STREAM = `[${STREAM_STACK_ATTRIBUTE}="bottom"]`;

const SUBPIXEL_SLACK_PX = 0.5;

const PAINT_ONLY_STYLES = new Set(["opacity", "visibility"]);

const LAYOUT_NEUTRAL_METHODS = new Set<string>([
  LayoutMotionMessage.method,
  MotionBeginMessage.method,
  MotionEndedMessage.method,
  WordsPaintedMessage.method,
  ObserveElementMessage.method,
  UnobserveElementMessage.method,
  StartWordsMessage.method,
  StyleImagesMessage.method,
]);

const READER_SCROLL_SETTLE_MS = 200;

const SCROLL_KEYS = new Map([
  ["ArrowUp", -1],
  ["ArrowDown", 1],
  ["PageUp", -1],
  ["PageDown", 1],
  ["Home", -1],
  ["End", 1],
  [" ", 1],
  ["Spacebar", 1],
]);

const offsetTopOf = (node: HTMLElement) => {
  let top = 0;
  for (let at: HTMLElement | null = node; at; at = at.offsetParent as HTMLElement | null) {
    top += at.offsetTop;
  }
  return top;
};

interface HeldState {
  txt?: string;
  txtFx?: string;
  txtRev?: number;
  all?: unknown[];
  allRev?: number;
  img?: string;
  imgRev?: number;
  leaves: boolean;
  empty: boolean;
}

interface PendingBatch {
  params: BatchElementsParams;
  ops: IMessage[];
  plan: Map<IMessage, WriteDecision>;
  at: number;
  lag: number;
  timer?: ReturnType<typeof setTimeout>;
  owner: UIManager;
  drawing?: PictureDrawing[];
  drawTimer?: ReturnType<typeof setTimeout>;
  veil?: boolean;
  leaving?: boolean;
  later?: LaterDrawing;
  late?: Set<string>;
  lateTimer?: ReturnType<typeof setTimeout>;
}

interface LaterDrawing {
  layers: MorphLayer[];
  paints: BitmapPaint[];
  pictures: Map<MorphLayer, string>;
  waits: Set<MorphLayer>;
  srcs: string[];
  notes: Set<string>;
  late: Set<string>;
  overdue: Set<string>;
  release: () => void;
}

interface PinnedPictures {
  beat?: number;
  late: Set<string>;
  srcs: string[];
  release: () => void;
}

type OverlayWithBatch = HTMLElement & { __sdBatch?: PendingBatch; __sdStaged?: StagedSwap; __sdPinnedSrcs?: string[] };

interface StagedSwap {
  owner: UIManager;
  params: BatchElementsParams;
  ops: Set<IMessage>;
  roots: Set<HTMLElement>;
  initial: Element[];
}

const subtreeAnimations = (roots: Iterable<Element>): globalThis.Animation[] =>
  [...roots].flatMap(
    (el) =>
      (el as Element & { getAnimations?: (options?: { subtree?: boolean }) => globalThis.Animation[] }).getAnimations?.({
        subtree: true,
      }) ?? [],
  );

const finishTransitions = (roots: Iterable<Element>): void => {
  for (const animation of subtreeAnimations(roots)) {
    if ("transitionProperty" in animation) {
      animation.finish();
    }
  }
};

const STAGED_ATTRIBUTE = "data-sd-staged";

const STAGED_PROPERTIES = new Set([
  "position",
  "top",
  "left",
  "right",
  "bottom",
  "visibility",
  "pointer-events",
  "max-height",
  "overflow",
  "overflow-x",
  "overflow-y",
  "animation-play-state",
]);

const STAGED_SHEET = `[${STAGED_ATTRIBUTE}]{position:absolute!important;top:0!important;left:0!important;right:auto!important;bottom:auto!important;max-height:0!important;overflow:hidden!important}[${STAGED_ATTRIBUTE}],[${STAGED_ATTRIBUTE}] *,[${STAGED_ATTRIBUTE}]::before,[${STAGED_ATTRIBUTE}]::after,[${STAGED_ATTRIBUTE}] *::before,[${STAGED_ATTRIBUTE}] *::after{visibility:hidden!important;pointer-events:none!important;animation-play-state:paused!important}`;

const STRUCTURAL = /[+]|~(?!=)|:(first-child|last-child|only-child|nth-child|nth-last-child|first-of-type|last-of-type|only-of-type|nth-of-type|nth-last-of-type|empty|has)\b/;

interface StagedPlace {
  parent: Element;
  next: Element | null;
  root: string;
}

interface StagedShape {
  type: string;
  name: string;
  attributes: Record<string, string>;
  children: string[];
  text: boolean;
}

const PSEUDO_ELEMENT = /::?(before|after|marker|placeholder|selection|backdrop|first-line|first-letter|file-selector-button|-webkit-[a-z-]+|-moz-[a-z-]+)(\([^)]*\))?/g;

const STRUCTURAL_SELECTORS = new WeakMap<CSSStyleSheet, string[]>();

type OverlayWithShowing = HTMLElement & { __sdShowing?: Map<string, number> };

interface Cutscene {
  element: HTMLElement;
  video: HTMLVideoElement;
  end: (immediate?: boolean) => void;
  previewEpoch?: number;
}

type OverlayWithCutscene = HTMLElement & { __sdCutscene?: Cutscene };

interface PreviewReplay {
  id: number;
  cutscene?: Cutscene;
}

const registerStyleImageProperty = (view: (Window & typeof globalThis) | null | undefined) => {
  const css = view?.CSS as { registerProperty?: (definition: { name: string; syntax: string; inherits: boolean }) => void } | undefined;
  if (typeof css?.registerProperty !== "function") {
    return;
  }
  for (const name of ["--image", "--image-slice"]) {
    try {
      css.registerProperty({ name, syntax: "*", inherits: false });
    } catch {
      continue;
    }
  }
};

const NOT_STYLES = ["offset", "computedOffset", "easing", "composite", PAGE_TICK_PROPERTY];

function singleFileSlicePicture(
  content: NonNullable<WriteImageInstruction["content"]>,
): LayeredPicture | undefined {
  const src = content.src ?? content.sources?.[0] ?? content.srcs?.[0];
  if (!src || cssList(content.background).length !== 1) {
    return undefined;
  }
  const name = content.imageNames || src;
  const vector =
    /\.svg(?:$|[?#])/i.test(src) ||
    /\.svg$/i.test(name) ||
    /^data:image\/svg\+xml[;,]/i.test(src);
  return {
    layer: 0,
    span: 1,
    sliced: true,
    ...(vector ? { vector: true } : {}),
    name,
    files: [{ src, name }],
  };
}

const COMMIT_WAIT_LIMIT_MS = 1_000;

const HELD_REVEAL_MS = 3_600_000;

const LATE_GRACE_MS = 100;

const UNENDED_SPEECH = 1e9;

interface Speech {
  clips?: { retime: () => void; stopHearing?: () => void };
}

let playSessions = 0;

const MOVIE_IN_STEP = 0.25;

const WAITING_PAGE = `[${SWAP_STATE_ATTRIBUTE}="waiting"]`;

const MOVIE_AT = 0.01;

function batchOps(params: BatchElementsParams): IMessage[] {
  return params.messages.flatMap((message) =>
    BatchElementsMessage.type.isNotification(message as NotificationMessage)
      ? (((message as NotificationMessage).params as { messages?: IMessage[] })
          ?.messages ?? [])
      : [message],
  );
}

function retiredOnly(msg: IMessage): boolean {
  if (BatchElementsMessage.type.isNotification(msg as NotificationMessage)) {
    const ops = ((msg as NotificationMessage).params as { messages?: IMessage[] })?.messages ?? [];
    return ops.length > 0 && ops.every(retiredOnly);
  }
  return (msg as { params?: { retired?: boolean } }).params?.retired === true;
}

function sameElements(a: HTMLElement[], b: HTMLElement[]): boolean {
  return a.length === b.length && a.every((el) => b.includes(el));
}

function isTextLeafName(name: string | null | undefined): boolean {
  const names = (name ?? "").split(" ");
  return names.includes("text") || names.includes("stroke");
}

function isTextLeaf(el: Element): boolean {
  return isTextLeafName(el.className);
}

function leafOwners(node: Element, overlay: Element | null, isLeaf: (el: Element) => boolean): Element[] {
  const owners = [node];
  for (let n: Element | null = node; n && n !== overlay; n = n.parentElement) {
    if (n.parentElement && n.parentElement !== overlay && isLeaf(n)) {
      owners.push(n.parentElement);
    }
  }
  return owners;
}

type Touch = [node: Element | null | undefined, reshapes: boolean, from?: Element | null];

function touchedLeafOwners(
  [node, reshapes, from]: Touch,
  overlay: Element | null,
  isLeaf: (el: Element) => boolean,
): Element[] {
  if (!node || node === overlay) {
    return [];
  }
  if (reshapes) {
    return leafOwners(node, overlay, isLeaf);
  }
  return from ? leafOwners(from, overlay, isLeaf).slice(1) : [];
}

function movesPicture({ timing }: PictureTravel): boolean {
  const { delay = 0, duration = 0 } = getEffectTiming(timing);
  return Number(delay) > 0 || Number(duration) > 0;
}

const TEXT_EFFECT_SHEET_ID = "spark-texteffect-styles";

const updatedOnly = (el: Element, created: Record<string, unknown> | null | undefined): string[] =>
  [...(((el as any).__sdUpdatedAttrs as Set<string> | undefined) ?? [])].filter(
    (name) =>
      name !== PRESENCE_ATTRIBUTE &&
      name !== "class" &&
      name !== "id" &&
      !(created && name in created) &&
      el.hasAttribute(name),
  );


function pictureKey(target: string, content: NonNullable<WriteImageInstruction["content"]>): string {
  return [target, content.imageNames ?? "", ...(content.srcs?.length ? [...content.srcs].sort() : [content.background])].join("|");
}

function pictureOf(layer: MorphLayer): string | undefined {
  for (let el: HTMLElement | null = layer.span; el; el = el.parentElement) {
    const picture = (el as HTMLElement & { __sdPicture?: string }).__sdPicture;
    if (picture !== undefined) {
      return picture;
    }
  }
  return undefined;
}

function pictureKeys(ops: readonly IMessage[]): string[] {
  return ops.flatMap((op) => {
    const msg = op as RequestMessage<string, WriteImageParams>;
    return WriteImageMessage.type.isRequest(msg)
      ? msg.params.instructions.filter(drawsPicture).map((instruction) => pictureKey(msg.params.target, instruction.content!))
      : [];
  });
}

let travelWrites = 0;

function instantAnimation(animation: Animation | undefined): boolean {
  if (!animation) {
    return true;
  }
  const { delay = 0, duration = 0, endDelay = 0 } = getEffectTiming(animation.timing ?? {});
  return Number(delay) <= 0 && Number(duration) <= 0 && Number(endDelay) <= 0;
}

const UNREAD_PICTURE: PictureBitmap = {
  image: undefined as unknown as CanvasImageSource,
  width: 1,
  height: 1,
  unread: true,
};

type MountArgs = Parameters<MorphPlayback["mount"]>;

interface LeftOut {
  srcs: Set<string>;
  redraws: Map<MorphLayer, { group: MorphGroup; staged?: MorphLayer }>;
}

const STAGE_STYLE = `position:fixed;left:0;top:0;width:64px;height:64px;overflow:hidden;visibility:hidden;opacity:${FAINTEST_PAINTED_OPACITY};pointer-events:none;contain:strict`;

const STAGED_SPAN_STYLE: readonly [string, string][] = [
  ["position", "absolute"],
  ["left", "0px"],
  ["top", "0px"],
  ["width", "64px"],
  ["height", "64px"],
  ["display", "block"],
  ["background-repeat", "no-repeat"],
];

interface StagedPicture {
  morph?: MorphImageContent;
  background: string;
  imageNames: string;
  pictures?: LayeredPicture[];
}

interface StagedSlot {
  property: "background_image" | "mask_image";
  base: string;
}

interface PreparedSpan {
  span: HTMLElement;
  layer: MorphLayer;
  painted: boolean;
  group: MorphGroup;
  property: string;
  base: string;
}

function unstage(span: HTMLElement): void {
  for (const [name] of STAGED_SPAN_STYLE) {
    span.style.removeProperty(name);
  }
  span.style.removeProperty("visibility");
}

type PictureSpan = HTMLElement & { __sdSrcs?: string[] };

const leftOutOf = new WeakMap<Element, LeftOut>();

const mountArgs = new WeakMap<MorphLayer, MountArgs>();

function mountPicture(morphs: MorphPlayback, ...args: MountArgs): MorphLayer {
  const layer: MorphLayer | undefined = morphs.mount(...args);
  if (layer) {
    mountArgs.set(layer, args);
  }
  return layer;
}

function renewMorph(span: Element, epoch = 0): void {
  const layer = (span as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph;
  layer?.renew(epoch);
  const args = layer && mountArgs.get(layer);
  if (args) {
    args[1] = { ...args[1], epoch };
  }
}

function drawsPicture(instruction: WriteImageInstruction): boolean {
  const content = instruction.content;
  return instruction.control !== "hide" && !!content && drawsOnCanvas(content);
}

function bitmapsIn(content: DrawAheadPicture["content"]): string[] {
  if (content.video) {
    return [];
  }
  const canvas = drawsOnCanvas(content);
  const drawn = new Set(
    [...(content.pictures ?? []), ...(content.morph?.plays ?? []).flatMap(({ picture }) => picture ?? [])].flatMap(({ files }) => files.map(({ src }) => src)),
  );
  return content.srcs.filter((src) => !drawn.has(src) && !(canvas && isSvgFile(src)));
}

function standsStill({ control, content, targetAnimations }: WriteImageInstruction): boolean {
  return (
    control === "show" &&
    !content?.video &&
    [...(targetAnimations ?? []), ...(content?.enterAnimations ?? []), ...(content?.previousHideAnimations ?? [])].every(instantAnimation)
  );
}

function imageSignature(instructions: WriteImageInstruction[], travels: readonly PictureTravel[] = []): string {
  const drawn = JSON.stringify(
    instructions.every(standsStill)
      ? instructions.map(({ content, ...rest }) => ({ ...rest, content: content?.morph ? { ...content, morph: { ...content.morph, epoch: undefined } } : content }))
      : instructions,
  );
  const sig = travels.length > 0 ? `${drawn}#${JSON.stringify(travels)}` : drawn;
  if (!travels.some(movesPicture)) {
    return sig;
  }
  travelWrites += 1;
  return `${sig}#travel-${travelWrites}`;
}

function getThemeKey(variables: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const char of [...variables].sort().join("\n")) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  }
  return `${variables.length}:${(hash >>> 0).toString(36)}`;
}

function createSignature(
  themeKey: string,
  params: {
    type: string;
    name?: string;
    content?: unknown;
    style?: unknown;
    attributes?: unknown;
  },
): string {
  const content = params.content;
  const themed =
    params.style != null ||
    (typeof content === "object" &&
      content !== null &&
      ("styles" in content || "animations" in content));
  return JSON.stringify([
    themed ? themeKey : null,
    params.type,
    params.name ?? null,
    params.content ?? null,
    params.style ?? null,
    params.attributes ?? null,
  ]);
}

export function pendingBatchImageSrcs(
  overlay: HTMLElement | null | undefined,
): string[] {
  const holder = overlay as OverlayWithBatch | null | undefined;
  const pinned = holder?.__sdPinnedSrcs ?? [];
  const pending = holder?.__sdBatch;
  if (!pending) {
    return [...pinned];
  }
  return [
    ...new Set([
      ...pinned,
      ...(pending.later?.srcs ?? []),
      ...[...pending.ops, ...(pending.params.waitsForPictures ?? [])].flatMap((op) =>
        WriteImageMessage.type.isRequest(op as RequestMessage)
          ? (op as ReturnType<typeof WriteImageMessage.type.request>).params.instructions.flatMap(
              (i) =>
                (i.content?.srcs ?? []).filter(
                  (src): src is string => typeof src === "string" && !!src,
                ),
            )
          : [],
      ),
    ]),
  ];
}

function applyAttribute(element: Element, k: string, v: string | null): void {
  const tag = element.tagName;
  if (k === "checked" && tag === "INPUT") {
    (element as HTMLInputElement).checked = v != null;
    return;
  }
  if (k === "value" && (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA")) {
    if (element.ownerDocument.activeElement !== element) {
      (element as HTMLInputElement).value = v ?? "";
    }
    return;
  }
  if (v == null) {
    element.removeAttribute(k);
  } else {
    element.setAttribute(k, v);
  }
}

function applyAttributes(
  element: Element,
  attributes: Record<string, string | null>,
): void {
  const deferred: [string, string | null][] = [];
  Object.entries(attributes).forEach(([k, v]) => {
    if (k === "value" || k === "checked") {
      deferred.push([k, v]);
    } else {
      applyAttribute(element, k, v);
    }
  });
  deferred.forEach(([k, v]) => applyAttribute(element, k, v));
}

export interface UIScalingConfig {
  scale_with_screen_size: boolean;
  reference_resolution: UIReferenceResolution;
  screen_match_mode: ScreenMatchMode;
  match: number;
}

const DEFAULT_REFERENCE_RESOLUTION: UIReferenceResolution = { width: 1920, height: 1080 };

export function computeUIScale(
  viewportWidth: number,
  viewportHeight: number,
  config: Partial<UIScalingConfig>,
): number {
  if (config.scale_with_screen_size === false) {
    return 1;
  }
  if (!(viewportWidth > 0) || !(viewportHeight > 0)) {
    return 1;
  }
  const rawWidth = config.reference_resolution?.width;
  const rawHeight = config.reference_resolution?.height;
  const refWidth =
    typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0
      ? rawWidth
      : DEFAULT_REFERENCE_RESOLUTION.width;
  const refHeight =
    typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0
      ? rawHeight
      : DEFAULT_REFERENCE_RESOLUTION.height;
  const rx = viewportWidth / refWidth;
  const ry = viewportHeight / refHeight;
  const mode = config.screen_match_mode ?? "match";
  if (mode === "expand") {
    return Math.min(rx, ry);
  }
  if (mode === "shrink") {
    return Math.max(rx, ry);
  }
  const rawMatch =
    typeof config.match === "number" && Number.isFinite(config.match) ? config.match : 1;
  const m = Math.min(1, Math.max(0, rawMatch));
  if (m === 0) {
    return rx;
  }
  if (m === 1) {
    return ry;
  }
  return Math.pow(rx, 1 - m) * Math.pow(ry, m);
}

export default class UIManager extends Manager {
  protected _breakpoints: Record<string, number> = {};

  protected _theme: ThemeVariables = new Set();

  protected _textEffects = new Map<string, TextEffect>();

  protected _scaling?: UIScalingConfig;

  protected _scaleObserver?: ResizeObserver;

  protected _scaleHost?: HTMLElement;

  protected _hold = new AnimationHold();

  protected _layoutMotion = new LayoutMotion(this._hold);

  protected _originBoxes = new WeakMap<HTMLElement, LayoutBox | null>();

  protected _motion: { before: WeakSet<globalThis.Animation> } = { before: new WeakSet() };

  protected _styleBends = new StyleBends({
    overlay: () => this.app.overlay ?? undefined,
    element: (id) => this.peekElement(id) ?? undefined,
    holder: (id) => {
      const holder = this.peekElement(id);
      return holder?.isConnected && this.styleImageHolderId(holder) !== undefined ? holder : undefined;
    },
    picture: (holder) => this.pictureNamed(holder),
    sample: (holder) => this.sampleStyleImage(holder).picture,
    applying: () => this._applying > 0,
    drawn: (instructions) => !this.morphs || !this.stageSlot() || instructions.every((each) => !drawsPicture(each) || this._prepared.has(each)),
    discard: (instructions) => this.discardPrepared(instructions),
    write: (target, instructions, elements) => this.writeImage(target, instructions, undefined, elements, undefined, { bends: true }),
    show: (holder) => this.showHolder(holder),
    refit: () => this.refitAdopted(),
    report: (params) => this.app.emit(StyleImageMessage.type.notification(params)),
  });

  protected _boxForecast = new BoxForecast({
    overlay: () => this.app.overlay ?? undefined,
    element: (id) => this.peekElement(id) ?? undefined,
    page: () => this.batchPage(true, true),
    standing: (id) => this._styleBends.standing(id),
    write: (leaf, instructions) => this.processText(leaf, instructions, true, [], 0, [], [], []),
  });

  protected _wordStarts = new WordStarts({
    element: (id) => this.peekElement(id) ?? undefined,
    now: () => this.documentNow(),
    preciseNow: (now) => this.preciseNow(now),
    outputLatency: () => this.app.audioClock.reading.outputLatency * 1000,
    paused: () => this._heldAt != null,
    lag: () => this.lag(),
    displayTime: (time) => this.getDisplayTime(time),
    clockTime: (shown) => this.app.audioClock.toClockTime(shown) - this.app.audioClock.reading.outputLatency * 1000,
    waits: (animation) => this._hold.waits(animation),
    restartsAt: (animation) => this._hold.restartsAt(animation),
    firesAt: () => this._unfired.firesAt(),
    bendsFrom: () => this._bendClock.resumedAt,
    layersIn: (root) => this.morphs?.layersIn(root) ?? [],
    reveal: (element, startTime) => this.startHeldReveal([element], startTime),
    keepsSize: (texts, ops, plan) => this._boxForecast.keepsSize(texts, ops, plan),
    answer: (request, starts) => this.app.answer(request, Promise.resolve(StartWordsMessage.type.result(starts))),
  });

  protected _wordsPainted = new WordsPainted({
    overlay: () => (this._disposed ? undefined : (this.app.overlay ?? undefined)),
    waiting: () => this._heldAt != null || this.busy(),
    holds: (animation) => this._hold.held || this._hold.waits(animation) || this._hold.restartsAt(animation) !== undefined,
  });

  protected _presence: PresencePlayer = new PresencePlayer(this._hold, (element) => this.elementAppeared(element), this._styleBends, () => this._swaps.changing(), (element) => this._presenceRequests.turnsFrom(element));

  protected _swaps = new PictureSwaps({
    pictures: (layer) => this.pictureTargets(layer).flatMap(({ els }) => els.flatMap((contentEl) => Array.from(contentEl.children))),
    bending: () => this.morphs?.bending() ?? [],
    drawing: () => this._hold.drawing(),
    gated: () => this._hold.gated,
  });

  protected _heldAt?: number;

  protected _lag = 0;

  protected _leaving = new LeavingElements({
    overlay: () => this.app.overlay ?? undefined,
    element: (id) => this.peekElement(id) ?? undefined,
    motion: this._layoutMotion,
  });

  protected _presenceRequests = new PresenceRequests({
    element: (id) => this.peekElement(id) ?? undefined,
    presence: this._presence,
    motion: this._layoutMotion,
    leaving: this._leaving,
    remove: (id) => this.removeElementById(id),
  });

  protected _leaveCheck?: () => void;

  protected _leaveCut = false;

  protected get stagedSwap(): StagedSwap | undefined {
    return (this.app.overlay as OverlayWithBatch | undefined)?.__sdStaged;
  }

  protected set stagedSwap(staged: StagedSwap | undefined) {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    if (overlay) {
      overlay.__sdStaged = staged;
    }
  }

  protected _fresh?: { made: Set<Element>; initial: Set<Element> };


  readonly _batchMarks = new BatchMarks();

  protected _drawTimeout = 8;

  protected leftOut(overlay: HTMLElement): LeftOut {
    let leftOut = leftOutOf.get(overlay);
    if (!leftOut) {
      leftOut = { srcs: new Set(), redraws: new Map() };
      leftOutOf.set(overlay, leftOut);
    }
    return leftOut;
  }

  protected _drawAhead = new DrawAhead({
    overlay: () => this.app.overlay ?? undefined,
    morphs: () => this.morphs,
    busy: () => this.busy() || this._hold.restarting,
    seconds: () => this.drawSeconds(),
    box: () => {
      const view = this.app.overlay?.ownerDocument.defaultView;
      return `${view?.devicePixelRatio ?? 1} ${view?.screen?.width ?? 0}x${view?.screen?.height ?? 0}`;
    },
    kinds: (picture) =>
      this.kindsOf(this.stagedSlots(picture.target, undefined, this.batchPage()), "ahead", picture.target)
        .map(({ property }) => property)
        .join(","),
    mount: (picture) => this.mountAhead(picture),
    unmount: (layers) => {
      for (const layer of layers) {
        const span = layer.span;
        layer.dispose();
        span?.remove();
      }
    },
  });

  protected _pins: PinnedPictures[] = [];

  protected _stage?: HTMLElement;

  protected _themeKey = getThemeKey([]);

  protected _listeners: Record<string, Record<string, (event: Event) => void>> =
    {};

  protected _elements = new Map<string, HTMLElement>();

  protected _staleIds = new Set<string>();

  protected _staleImageTargets = new Set<HTMLElement>();

  protected _staleTextTargets = new Set<HTMLElement>();

  protected _textWritten = new WeakSet<HTMLElement>();

  protected _placeCursor = new Map<Element, Element>();

  protected _passBegun = false;

  protected _decision?: WriteDecision;

  override async onInit() {
    await super.onInit();
    const overlay = this.app.overlay;
    registerStyleImageProperty(overlay?.ownerDocument.defaultView);
    registerPageTick(overlay?.ownerDocument.defaultView);
    this._hold.watchStarts(overlay);
    const morphs = this.morphs;
    if (morphs && overlay) {
      const leftOut = this.leftOut(overlay);
      morphs.askGame = (key) => this.app.emit(MorphNeedMessage.type.notification({ key }));
      morphs.reportStill = (params) => this.app.emit(MorphStillMessage.type.notification(params));
      morphs.keepWhole = (srcs) => (this.app.assets?.cache ?? this.app.assetCache)?.keepWhole(srcs);
      morphs.placeholders = this.app.placeholders === true;
      morphs.frameBudget = (distance) => (this.app.assets?.cache ?? this.app.assetCache)?.drawingRoom(distance) ?? Infinity;
      morphs.onForecast = (change) => (this.app.assets?.cache ?? this.app.assetCache)?.followDrawings(morphs, change);
      morphs.residentPicture = (src) => {
        const cache = this.app.assets?.cache ?? this.app.assetCache;
        if (cache?.hasGivenUp(src)) {
          leftOut.srcs.add(src);
          return UNREAD_PICTURE;
        }
        const picture = cache?.picture(src);
        return picture ? { ...picture, image: picture.image as unknown as CanvasImageSource } : undefined;
      };
    }
    this.beginReconcilePass();
    this.endCutscene(true);
  }

  beginReconcilePass(content = false) {
    this.releasePins();
    if (content) {
      for (const holder of this._imageHolders) {
        this._styleImageSampled.delete(holder);
      }
    } else {
      this._styleImageSampled = new WeakMap();
    }
    this._staleIds.clear();
    this._staleImageTargets.clear();
    this._staleTextTargets.clear();
    if (!content) {
      this._placeCursor.clear();
    }
    this.morphs?.beginPass();
    const overlay = this.app.overlay;
    if (overlay) {
      overlay.querySelectorAll("*").forEach((node) => {
        const el = node as HTMLElement;
        const structural = (el as any).__sdId;
        if (structural) {
          if (!content) {
            this._staleIds.add(structural);
          }
          this._elements.set(structural, el);
        }
        if ((el as any).__sdImg !== undefined) {
          this._staleImageTargets.add(el);
        }
        if ((el as any).__sdTxt !== undefined) {
          this._staleTextTargets.add(el);
        }
      });
    }
  }

  sweepReconcile() {
    for (const id of this._staleIds) {
      this.touch([[this.getElement(id)?.parentElement, true]]);
      this.removeElementById(id);
    }
    this._staleIds.clear();
    for (const el of this._staleImageTargets) {
      if (el.isConnected) {
        this.clearImageLayers(el);
      }
    }
    this._staleImageTargets.clear();
    for (const el of this._staleTextTargets) {
      if (el.isConnected) {
        this.clearWrittenText(el);
      }
    }
    this._staleTextTargets.clear();
    this.morphs?.endPass();
  }

  protected cancelTextEffectsWithin(root: Element) {
    for (const letter of Array.from(root.querySelectorAll(".textletter"))) {
      for (const anim of ((letter as any).__sdTextEffects as globalThis.Animation[] | undefined) ?? []) {
        anim.cancel();
      }
      delete (letter as any).__sdTextEffects;
    }
  }

  protected clearWrittenText(el: HTMLElement, all = false) {
    for (const leaf of [
      ...this.getContentElements(el, "text"),
      ...this.getContentElements(el, "stroke"),
    ]) {
      if (all) {
        this.cancelTextEffectsWithin(leaf);
        leaf.replaceChildren();
      } else {
        this.removeWritten(leaf);
      }
    }
    (el as any).__sdWait?.cancel();
    delete (el as any).__sdWait;
    delete (el as any).__sdHeldReveal;
    delete (el as any).__sdTxt;
    delete (el as any).__sdTxtFx;
    delete (el as any).__sdTxtRev;
    (el as any).__sdAll = [];
    (el as any).__sdAllRev = (el as any).__sdLeafRev ?? 0;
  }

  protected removeWritten(leaf: HTMLElement) {
    for (const child of Array.from(leaf.children)) {
      if (!(child as any).__sdId) {
        this.cancelTextEffectsWithin(child);
        child.remove();
      }
    }
  }

  protected clearImageLayers(el: HTMLElement) {
    for (const tag of ["image", "mask"]) {
      for (const contentEl of this.getContentElements(el, tag)) {
        this._swaps.removing(contentEl);
        for (const child of Array.from(contentEl.children) as HTMLElement[]) {
          endTravelsWithin(child);
          if (!(child as any).__sdId) {
            this.forgetUnslicedWithin(child);
            this.releaseMovies(child);
            this.morphs?.releaseWithin(child);
            child.remove();
          } else if (child.classList.contains("framed")) {
            placePicture(child, undefined);
            this.morphs?.requestRelayout();
          }
        }
      }
    }
    delete (el as any).__sdImg;
  }

  protected removeListeners(id: string) {
    const byEvent = this._listeners[id];
    if (byEvent) {
      const el = this._elements.get(id);
      if (el) {
        for (const [event, listener] of Object.entries(byEvent)) {
          el.removeEventListener(event, listener);
        }
      }
      delete this._listeners[id];
    }
  }

  protected forgetIdsWithin(root: Element) {
    for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
      const id = (el as any).__sdId;
      if (id && this._elements.get(id) === el) {
        this.removeListeners(id);
        this._elements.delete(id);
        this._staleIds.delete(id);
      }
    }
  }

  protected forgetUnslicedWithin(root: Element) {
    for (const span of [...this._unslicedPictures.keys()]) {
      if (span === root || root.contains(span)) {
        this._unslicedPictures.delete(span);
      }
    }
  }

  protected removePicture(el: HTMLElement) {
    this.forgetUnslicedWithin(el);
    this.releaseMovies(el);
    this.morphs?.releaseWithin(el);
    endTravelsWithin(el);
    this.forgetIdsWithin(el);
    el.remove();
  }

  protected removeElementById(id: string) {
    const el = this._elements.get(id) ?? this.getElement(id);
    if (el) {
      this.removeListeners(id);
      this._elements.delete(id);
      el.querySelectorAll("*").forEach((d) => {
        const childId = (d as any).__sdId;
        if (childId) {
          this.removeListeners(childId);
          this._elements.delete(childId);
          this._staleIds.delete(childId);
        }
      });
      this.forgetUnslicedWithin(el);
      this.releaseMovies(el);
      this.morphs?.releaseWithin(el);
      endTravelsWithin(el);
      this._presence.endWithin(el);
      this._leaving.drop(el);
      this._swaps.removed(el);
      el.remove();
    }
    this._staleIds.delete(id);
  }

  get morphs(): MorphPlayback | undefined {
    const overlay = this.app.overlay;
    return overlay ? MorphPlayback.for(overlay) : undefined;
  }

  override onStart() {
    const morphs = this.morphs;
    morphs?.attachClock(this);
    morphs?.setSession(`play:${++playSessions}`);
    this.endSpeech();
    this._bendClock.clear();
  }

  protected readonly _bendClock = new BendClock({
    advance: (seconds) => this.morphs?.advance(seconds),
    timed: () => Boolean(this.app.overlay?.ownerDocument.timeline),
    now: () => this.presentNow(),
  });

  override onUpdate(time: Clock) {
    this._bendClock.update(time.elapsedTime);
    this._swaps.frame();
    this.settleMovies();
  }

  protected _imageHolders = new Set<HTMLElement>();

  protected _styleImageSampled = new WeakMap<HTMLElement, string>();

  protected _unslicedPictures = new Map<
    HTMLElement,
    { background: string; picture: LayeredPicture; base: string; reach?: { zoom?: number; scale?: number } }
  >();

  protected syncSlicedPictures() {
    if (this._unslicedPictures.size === 0 || !this.morphs) {
      return;
    }
    for (const [span, entry] of [...this._unslicedPictures]) {
      if (!span.isConnected || (span as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph) {
        this._unslicedPictures.delete(span);
        continue;
      }
      if (parseImageSlice(readElementImageSlice(span))) {
        this._unslicedPictures.delete(span);
        mountPicture(
          this.morphs,
          span,
          { plays: [], epoch: 0 },
          entry.background,
          "background",
          entry.base,
          new MorphGroup(),
          [entry.picture],
          false,
          entry.reach !== undefined ? { reach: entry.reach } : undefined,
        );
      }
    }
  }

  protected _styleImagesAsked = new Map<string, number>();

  protected _styleImagesFrame?: object;

  protected holdImage(holder: HTMLElement) {
    this._imageHolders.add(holder);
    this._styleImageSampled.delete(holder);
    this.watchStyleImages();
  }

  protected hasImageSliceStyle(): boolean {
    const overlay = this.app.overlay;
    if (!overlay) {
      return false;
    }
    for (const styleEl of Array.from(overlay.querySelectorAll("style"))) {
      if ((styleEl.textContent ?? "").includes("--image-slice")) {
        return true;
      }
    }
    return false;
  }

  protected watchStyleImages() {
    const watchUnsliced = this._unslicedPictures.size > 0 && this.hasImageSliceStyle();
    if (
      this._styleImagesFrame ||
      (this._imageHolders.size === 0 && !watchUnsliced) ||
      this._disposed
    ) {
      return;
    }
    const view = this.app.overlay?.ownerDocument.defaultView;
    if (!view?.requestAnimationFrame) {
      return;
    }
    const frame = {};
    this._styleImagesFrame = frame;
    view.requestAnimationFrame(() => {
      if (this._styleImagesFrame !== frame) {
        return;
      }
      this._styleImagesFrame = undefined;
      this.readStyleImages();
      this.watchStyleImages();
    });
  }

  protected unwatchStyleImages() {
    this._styleImagesFrame = undefined;
  }

  protected async answerStyleImages(elements: readonly string[]): Promise<Record<string, StyleStanding>> {
    for (const id of elements) {
      this._styleImagesAsked.set(id, (this._styleImagesAsked.get(id) ?? 0) + 1);
    }
    const sampled = this._styleImageSampled;
    try {
      await this.nextFrame();
      return this.readStyleImages(new Set(elements), sampled);
    } finally {
      for (const id of elements) {
        const count = (this._styleImagesAsked.get(id) ?? 1) - 1;
        if (count > 0) {
          this._styleImagesAsked.set(id, count);
        } else {
          this._styleImagesAsked.delete(id);
        }
      }
    }
  }

  protected styleImageHolderId(holder: HTMLElement): string | undefined {
    const id = (holder as { __sdId?: unknown }).__sdId;
    if (typeof id !== "string" || this._elements.get(id) !== holder || !holder.hasAttribute(STYLE_IMAGE_ATTRIBUTE)) {
      this._imageHolders.delete(holder);
      this._styleImageSampled.delete(holder);
      return undefined;
    }
    return id;
  }

  protected pictureNamed(holder: HTMLElement): string {
    const view = holder.ownerDocument.defaultView;
    return view ? readCssPictureName(view.getComputedStyle(holder).getPropertyValue("--image")) : "";
  }

  protected sampleStyleImage(
    holder: HTMLElement,
    sampled = this._styleImageSampled,
  ): { picture: string; last: string | undefined } {
    const picture = this.pictureNamed(holder);
    const last = sampled.get(holder);
    sampled.set(holder, picture);
    return { picture, last };
  }

  protected readStyleImages(
    asked?: ReadonlySet<string>,
    askedSampled = this._styleImageSampled,
  ): Record<string, StyleStanding> {
    const values: Record<string, StyleStanding> = {};
    for (const holder of this._imageHolders) {
      const id = this.styleImageHolderId(holder);
      if (id === undefined || !holder.isConnected) {
        continue;
      }
      if (!asked && (this.withinStaged(holder) || holder.closest(WAITING_PAGE))) {
        continue;
      }
      if (asked?.has(id)) {
        values[id] = { image: this.sampleStyleImage(holder, askedSampled).picture, stands: this._styleBends.standing(id) ?? "" };
        continue;
      }
      if (!asked && this._styleImagesAsked.has(id)) {
        continue;
      }
      const { picture, last } = this.sampleStyleImage(holder);
      if (last === undefined || picture !== last) {
        this.app.emit(StyleImageMessage.type.notification({ element: id, image: picture }));
      }
    }
    this.syncSlicedPictures();
    return values;
  }

  protected elementAppeared(element: HTMLElement) {
    this.morphs?.restartIdleWithin(element);
    this.reportArrivingStyleImages(element);
  }

  protected reportArrivingStyleImages(arriving: HTMLElement) {
    for (const holder of this._imageHolders) {
      const id = this.styleImageHolderId(holder);
      if (id === undefined || !holder.isConnected || !arriving.contains(holder) || this._styleBends.choosing(holder)) {
        continue;
      }
      const { picture } = this.sampleStyleImage(holder);
      this.app.emit(StyleImageMessage.type.notification({ element: id, image: picture, presence: "show" }));
    }
  }

  protected nextFrame(): Promise<void> {
    const view = this.app.overlay?.ownerDocument.defaultView;
    return new Promise((resolve) => {
      if (view?.requestAnimationFrame) {
        view.requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 16);
      }
    });
  }

  override onPause() {
    if (this._heldAt == null) {
      this._heldAt = this.presentNow();
      this._bendClock.pause(this._heldAt);
      this._queue.pause();
    }
    this._hold.pause(this._heldAt);
    this.morphs?.setPaused(true, this._heldAt);
    this.scheduleCommit();
    this._queue.catchPending();
    this.pauseMovies();
  }

  override onUnpause() {
    const now = this.presentNow();
    if (this._heldAt != null) {
      this._queue.markHeld();
      this._lag += now - this._heldAt;
      this._heldAt = undefined;
      this._bendClock.resume(now);
      this._unfired.resume();
    }
    this._hold.resume(now);
    this.morphs?.setPaused(false, now);
    this._speech?.clips?.retime();
    this.resumeMovies();
    this._unfired.tell(this._wordStarts.resume());
    this.scheduleCommit();
    this.drainWaiting();
  }

  protected passesUnseen(): boolean {
    return this._heldAt == null && pageHidden(this.app.overlay?.ownerDocument);
  }

  protected documentNow(): number {
    const doc = this.app.overlay?.ownerDocument;
    return Number(
      doc?.timeline?.currentTime ?? doc?.defaultView?.performance.now(),
    );
  }

  protected lag(now = this.documentNow()): number {
    return this._lag + (this._heldAt != null ? now - this._heldAt : 0);
  }

  override onDispose() {
    this._scaleObserver?.disconnect();
    this._scaleObserver = undefined;
    this._scaleHost = undefined;
    this._scaling = undefined;
    const disposedOverlay = this.app.overlay as (HTMLElement & { __sdScaleOwner?: UIManager }) | undefined;
    if (disposedOverlay?.__sdScaleOwner === this) {
      delete disposedOverlay.__sdScaleOwner;
    }
    this.unwatchStyleImages();
    this._motion = { before: new WeakSet() };
    const prepared = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch;
    if (prepared?.owner === this) {
      prepared.later?.release();
    }
    this.releasePins();
    if (this.morphs) this.morphs.onForecast = undefined;
    (this.app.assets?.cache ?? this.app.assetCache)?.forgetDrawings(this.morphs);
    this._drawAhead.dispose();
    this.endSpeech();
    this._layoutMotion.settle();
    this._presence.endAll();
    this._styleBends.dispose();
    this._swaps.clear();
    this._leaving.removed.forEach((el) => this.removeElementById((el as any).__sdId));
    this._leaving.clear();
    leaveToNext(this._elements.values());
    this._presenceRequests.hiding.clear();
    this._leaveCheck = undefined;
    this._leaveCut = false;
    this._unfired.drop();
    this._hold.release();
    this.morphs?.open(false);
    for (const id of Object.keys(this._listeners)) {
      this.removeListeners(id);
    }
    this._listeners = {};
    this._elements.clear();
    this._followed.clear();
    this._unslicedPictures.clear();
    this._disposed = true;
    this._unsettledMovies.clear();
    this.clearPreviewReplays();
    this.endCutscene(true);
    for (const video of this.movies()) {
      video.pause();
      delete (video as any).__sdMovie;
      delete (video as any).__sdManager;
      delete (video as any).__sdSeek;
    }
    const morphs = this.morphs;
    morphs?.detachClock(this);
    morphs?.setPaused(false);
    this._veil?.drop();
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    const pending = overlay?.__sdBatch;
    if (overlay && pending?.owner === this) {
      overlay.__sdBatch = undefined;
      clearTimeout(pending.timer);
      clearTimeout(pending.drawTimer);
      clearTimeout(pending.lateTimer);
      pending.later?.release();
      this._batchMarks.dropped(pending.params);
      for (const op of pending.ops) {
        if (answeredInBatch(op)) {
          this.app.answer(
            op as RequestMessage,
            Promise.reject(new Error("the batch was called off")),
          );
        }
      }
    }
    this.dropStaged();
    for (const waiting of this._waitingBatches.splice(0)) {
      if (waiting.direct) {
        waiting.direct.settle?.reject(new Error("the batch was called off"));
      } else {
        this._batchMarks.dropped(waiting);
      }
    }
    this.liftVeil();
    this._batchMarks.clear();
    this.releasePins();
    for (const entries of this._prepared.values()) {
      for (const { layer } of entries) {
        layer.dispose();
      }
    }
    this._prepared.clear();
    this._adopted = [];
    this._stage?.remove();
    this._stage = undefined;
    clearTimeout(this._clearingTimer);
    this._clearingTimer = undefined;
    this._clearing.clear();
  }

  protected _followed = new Set<HTMLElement>();

  protected holdFollowedPlaces() {
    for (const el of this._followed) {
      if (el.isConnected) {
        (el as any).__sdFollow?.hold();
      } else {
        this._followed.delete(el);
      }
    }
  }

  protected followEnd(el: HTMLElement) {
    this._followed.add(el);
    if ((el as any).__sdFollow) {
      return;
    }
    let observer: MutationObserver | undefined;
    const follow: {
      pinned: boolean;
      moving: boolean;
      anchors: { node: HTMLElement; view: number }[];
      touching: boolean;
      pressing: boolean;
      readerUntil: number;
      toward: number;
      seen: number;
      hold: () => void;
    } = {
      pinned: true,
      moving: false,
      anchors: [],
      touching: false,
      pressing: false,
      readerUntil: -Infinity,
      toward: 0,
      seen: el.scrollTop,
      hold: () => {
        const turning = this._leaving.turnsPageIn(el);
        if (holdsBottom() || turning) {
          hold(observer?.takeRecords() ?? []);
        }
        if (turning && el.scrollTop > endOf()) {
          jump(endOf());
        }
      },
    };
    (el as any).__sdFollow = follow;
    const endOf = () => this._leaving.without(el, () => scrollEnd(el, inner(), (child) => this._leaving.has(child)));
    const atEnd = () => endOf() - el.scrollTop <= FOLLOW_END_SLACK_PX;
    const view = el.ownerDocument.defaultView;
    const now = () => view?.performance.now() ?? Date.now();
    const settle = () => {
      follow.readerUntil = now() + READER_SCROLL_SETTLE_MS;
    };
    const readerScrolling = () => follow.touching || follow.pressing || now() <= follow.readerUntil;
    const holdsBottom = () =>
      el.matches(BOTTOM_STREAM) || el.querySelector(`:scope > ${BOTTOM_STREAM}`) != null;
    const placed = (node: Element) =>
      Array.from(node.children).filter(
        (child): child is HTMLElement =>
          !child.hasAttribute(STREAM_RESERVED_ATTRIBUTE) && "offsetTop" in child && !this.staged(child) && !this._leaving.has(child),
      );
    const entries = () =>
      el.matches(BOTTOM_STREAM)
        ? placed(el)
        : placed(el).flatMap((child) => (child.matches(BOTTOM_STREAM) ? placed(child) : []));
    const inner = () => streamEntries(el).filter((entry) => !this.staged(entry) && !this._leaving.has(entry));
    const layoutTop = (node: HTMLElement) => offsetTopOf(node) - offsetTopOf(el);
    const jump = (top: number, behavior: ScrollBehavior = "instant") => {
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top, behavior });
      } else {
        el.scrollTop = top;
      }
      follow.seen = el.scrollTop;
    };
    const laidOut = (node: HTMLElement) => node.getClientRects().length > 0;
    const remember = () => {
      const frame = el.getBoundingClientRect();
      const scale = el.offsetHeight > 0 ? frame.height / el.offsetHeight : 1;
      const viewTop = frame.top + el.clientTop * scale;
      const viewBottom = viewTop + el.clientHeight * scale;
      const seen: { node: HTMLElement; top: number }[] = [];
      for (const node of entries()) {
        if (!laidOut(node)) {
          continue;
        }
        const box = node.getBoundingClientRect();
        if (box.bottom > viewTop && box.top < viewBottom) {
          seen.push({ node, top: box.top });
        }
      }
      follow.anchors = seen
        .sort((a, b) => a.top - b.top)
        .map(({ node }) => ({ node, view: layoutTop(node) - el.scrollTop }));
    };
    const holding = (node: HTMLElement) =>
      node !== el &&
      el.contains(node) &&
      !node.hasAttribute(STREAM_RESERVED_ATTRIBUTE) &&
      !this._leaving.has(node) &&
      laidOut(node);
    const hold = (records: MutationRecord[]) => {
      if (!holdsBottom()) {
        if (follow.pinned && records.some((record) => record.type === "childList" || record.attributeName === STAGED_ATTRIBUTE)) {
          toEnd();
        }
        return;
      }
      const unreported = readerScrolling() && !atEnd() ? el.scrollTop - follow.seen : 0;
      if (follow.pinned) {
        if (unreported <= -SUBPIXEL_SLACK_PX) {
          follow.pinned = false;
          follow.seen = el.scrollTop;
          remember();
          return;
        }
        follow.moving = false;
        jump(endOf());
        return;
      }
      follow.anchors = follow.anchors.filter((anchor) => holding(anchor.node));
      const anchor = follow.anchors[0];
      if (!anchor) {
        remember();
        return;
      }
      if (Math.abs(unreported) >= SUBPIXEL_SLACK_PX) {
        anchor.view -= unreported;
      }
      const at = layoutTop(anchor.node);
      const target = at - anchor.view;
      if (Math.abs(target - el.scrollTop) >= SUBPIXEL_SLACK_PX) {
        jump(target);
      } else {
        follow.seen = el.scrollTop;
      }
      for (const kept of follow.anchors) {
        kept.view = anchor.view + layoutTop(kept.node) - at;
      }
    };
    const toEnd = () => {
      follow.moving = !this._leaving.turnsPageIn(el);
      jump(endOf(), follow.moving ? "smooth" : "instant");
      if (atEnd()) {
        follow.moving = false;
      }
    };
    const doc = el.ownerDocument;
    const releases = ["pointerup", "pointercancel"];
    const unpressed = () => {
      for (const event of releases) {
        doc.removeEventListener(event, unpressed, true);
      }
      follow.pressing = false;
      settle();
    };
    const reading = (event: Event) => {
      follow.moving = false;
      if (event.type === "keydown") {
        const key = event as KeyboardEvent;
        const toward = SCROLL_KEYS.get(key.key);
        if (toward === undefined) {
          return;
        }
        follow.toward = key.shiftKey && (key.key === " " || key.key === "Spacebar") ? -1 : toward;
      }
      if (event.type === "wheel") {
        const deltaY = (event as WheelEvent).deltaY;
        if (deltaY === 0) {
          return;
        }
        follow.toward = Math.sign(deltaY);
      }
      if (event.type === "pointerdown") {
        const press = event as PointerEvent;
        if (press.target !== el || (press.offsetX < el.clientWidth && press.offsetY < el.clientHeight)) {
          return;
        }
        follow.pressing = true;
        follow.toward = 0;
        for (const release of releases) {
          doc.addEventListener(release, unpressed, { passive: true, capture: true });
        }
      }
      if (event.type === "touchstart") {
        follow.touching = true;
        follow.toward = 0;
      }
      settle();
      if (event.type === "wheel" && follow.toward > 0 && atEnd() && holdsBottom()) {
        follow.pinned = true;
      }
    };
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      el.addEventListener(event, reading, { passive: true });
    }
    const lifted = (event: Event) => {
      if (follow.touching && (event as TouchEvent).touches.length === 0) {
        follow.touching = false;
        settle();
      }
    };
    for (const event of ["touchend", "touchcancel"]) {
      el.addEventListener(event, lifted, { passive: true });
    }
    el.addEventListener(
      "scroll",
      () => {
        const moved = el.scrollTop - follow.seen;
        follow.seen = el.scrollTop;
        if (follow.moving) {
          if (atEnd()) {
            follow.moving = false;
          }
          return;
        }
        if (holdsBottom()) {
          if (!readerScrolling() || moved * follow.toward <= -SUBPIXEL_SLACK_PX) {
            return;
          }
          settle();
          follow.pinned = atEnd() && (follow.pinned || follow.toward >= 0);
        } else {
          follow.pinned = atEnd();
        }
        if (!follow.pinned && holdsBottom()) {
          remember();
        }
      },
      { passive: true },
    );
    const Observer = el.ownerDocument.defaultView?.MutationObserver;
    if (Observer) {
      observer = new Observer((records) => {
        if (records.some(({ target }) => !this._leaving.has(target as Element))) {
          hold(records);
        }
      });
      observer.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [STREAM_RESERVED_ATTRIBUTE, STREAM_STACK_ATTRIBUTE, STAGED_ATTRIBUTE, "style", "class"],
      });
    }
  }

  getElement(id: string | null | undefined) {
    if (!id) {
      return this.app.overlay;
    }
    const cached = this._elements.get(id);
    if (cached) {
      return cached;
    }
    const found = this.findElement(id);
    if (found) {
      this._elements.set(id, found);
    }
    return found;
  }

  protected peekElement(id: string | null | undefined) {
    return id ? (this._elements.get(id) ?? this.findElement(id)) : this.app.overlay;
  }

  protected findElement(id: string) {
    let found: HTMLElement | undefined;
    this.app.overlay?.querySelectorAll("*").forEach((node) => {
      if (!found && (node as any).__sdId === id) {
        found = node as HTMLElement;
      }
    });
    return found;
  }

  protected _queue = new WaitingBatches({
    paused: () => this._heldAt != null,
    now: () => this.documentNow(),
    lag: (now) => this.lag(now),
    pending: () => this.ownPending()?.params,
    swapLimit: () => this.drawSeconds(),
    drain: () => this.drainWaiting(),
  });

  protected _waitingBatches = this._queue.list;

  protected _runningDirect = false;

  protected _applyingReceived = false;

  protected _draining = false;

  protected _applying = 0;

  protected receiveBatch(params: BatchElementsParams, epoch?: number) {
    this._batchReceived = true;
    clearTimeout(this._clearingTimer);
    this._clearingTimer = undefined;
    this._batchMarks.received(params);
    this._queue.pushBatch(params, this._lag, epoch);
    this.drainWaiting();
  }

  protected busy(): boolean {
    return (
      this._waitingBatches.length > 0 ||
      this._applying > 0 ||
      this._unfired.pending ||
      !!this._veil ||
      !!(this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch
    );
  }

  get batchWaiting(): boolean {
    return this.busy();
  }

  protected drawingPending(): boolean {
    const pending = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch;
    return !!this._veil || (!!pending && pending.owner === this && (!!pending.drawing || !!pending.leaving));
  }

  protected ownPending(): PendingBatch | undefined {
    const pending = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch;
    return pending?.owner === this ? pending : undefined;
  }

  protected drainWaiting() {
    if (this._draining || this._applying > 0) {
      return;
    }
    this._draining = true;
    try {
      while (this._waitingBatches.length > 0) {
        const releases = this._queue.releases();
        if (releases) {
          this._unfired.fire();
        }
        if (this._unfired.pending || this.drawingPending() || this._queue.holdsBeat() || (!releases && this.followsPending())) {
          break;
        }
        const next = this._waitingBatches.shift()!;
        this.flushPendingBatch();
        if (releases) {
          this._unfired.fire();
        }
        if (this._unfired.pending || this.drawingPending()) {
          this._waitingBatches.unshift(next);
          break;
        }
        if (next.direct) {
          this.runDirect(next.direct);
          continue;
        }
        if (next.waitsForSwap) {
          const follower = this._waitingBatches.find(({ follows }) => follows === undefined);
          const parked = this._heldAt != null && !releases;
          if (parked || (!follower && this._queue.awaitSwap(next))) {
            this._waitingBatches.unshift(next);
            break;
          }
          this._queue.endSwapWait();
          if (follower?.swap && !follower.direct) {
            this.stageSwap(follower, next);
          }
        }
        this.processBatch(next);
      }
    } finally {
      this._draining = false;
    }
  }

  protected followsPending(): boolean {
    const pending = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch?.params;
    if (!pending) {
      return false;
    }
    const next = this._waitingBatches.find(({ follows }) => follows === undefined || follows !== pending.beat);
    return !next || (!next.direct && next.beat === pending.beat && this._wordStarts.foresaw(pending));
  }

  protected holdsFollower(follows: number | undefined): boolean {
    if (follows === undefined || this._applying > 0 || this._runningDirect) {
      return false;
    }
    const pending = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch;
    return (pending?.owner === this && pending.params.beat === follows) || this._waitingBatches.some(({ beat }) => beat === follows);
  }

  protected staged(el: Element): boolean {
    return this.stagedSwap?.roots.has(el as HTMLElement) === true;
  }

  protected withinStaged(el: Element): boolean {
    const roots = this.stagedSwap?.roots;
    for (let node: Element | null = el; node && roots; node = node.parentElement) {
      if (roots.has(node as HTMLElement)) {
        return true;
      }
    }
    return false;
  }

  protected stageSwap(params: BatchElementsParams, preceding: BatchElementsParams): void {
    if (this.stagedSwap || params.sweep || preceding.sweep || !this.app.overlay || this.reshapes(batchOps(preceding))) {
      return;
    }
    const ops = batchOps(params);
    const split = this.splitSwap(ops, batchOps(preceding));
    if (!split) {
      return;
    }
    this.stagedSheet();
    const stagedOps = ops.filter((op) => split.staged.has(op));
    const plan = this.planBatch(stagedOps);
    const staged: StagedSwap = { owner: this, params, ops: split.staged, roots: new Set(), initial: [] };
    const fresh = { made: new Set<Element>(), initial: new Set<Element>() };
    this.stagedSwap = staged;
    this._fresh = fresh;
    this._applying += 1;
    try {
      for (const op of stagedOps) {
        const decision = plan.get(op);
        if (decision !== "skip") {
          this.applyBatchMessage(op, decision);
        }
        const doomed = split.roots.get(op);
        if (doomed) {
          this.placeStaged(op as RequestMessage, doomed, staged);
        }
        this.hideStaged(staged);
      }
    } finally {
      this._applying -= 1;
      this._fresh = undefined;
    }
    const initial = [...fresh.initial].filter((el) => el.isConnected);
    staged.initial = initial;
    if (initial.length > 0) {
      for (const el of initial) {
        el.setAttribute(PRESENCE_ATTRIBUTE, "initial");
      }
      finishTransitions(staged.roots);
    }
  }

  protected presentsWithin(op: IMessage, roots: ReadonlySet<HTMLElement>): boolean {
    const msg = op as RequestMessage;
    if (!PresenceElementsMessage.type.isRequest(msg)) {
      return false;
    }
    return msg.params.effects.some((effect) => {
      const el = effect.element ? this.peekElement(effect.element) : undefined;
      return !!el && [...roots].some((root) => root.contains(el));
    });
  }

  protected restage(staged: StagedSwap): void {
    const roots = [...staged.roots].filter((el) => el.isConnected);
    const initial = staged.initial.filter((el) => el.isConnected && el.getAttribute(PRESENCE_ATTRIBUTE) === "initial");
    for (const el of initial) {
      el.removeAttribute(PRESENCE_ATTRIBUTE);
    }
    finishTransitions(roots);
    if (initial.length > 0) {
      const settle = this._presence.enterInitial(initial);
      for (const el of initial) {
        el.setAttribute(PRESENCE_ATTRIBUTE, "initial");
      }
      settle();
    }
    finishTransitions(roots);
  }

  protected deferredPresence(element: HTMLElement, attributes: Record<string, string | null> | null | undefined): boolean {
    const fresh = this._fresh;
    if (!fresh?.made.has(element)) {
      return false;
    }
    if (attributes === null) {
      fresh.initial.delete(element);
      return false;
    }
    if (!attributes || !(PRESENCE_ATTRIBUTE in attributes)) {
      return false;
    }
    if (attributes[PRESENCE_ATTRIBUTE] === "initial") {
      fresh.initial.add(element);
      return true;
    }
    fresh.initial.delete(element);
    return false;
  }

  protected reshapes(ops: IMessage[]): boolean {
    return ops.some((op) => {
      const msg = op as RequestMessage;
      return (
        CreateElementMessage.type.isRequest(msg) ||
        DestroyElementMessage.type.isRequest(msg) ||
        MoveElementMessage.type.isRequest(msg) ||
        (UpdateElementMessage.type.isRequest(msg) && msg.params.content != undefined) ||
        ((WriteTextMessage.type.isRequest(msg) || WriteImageMessage.type.isRequest(msg)) && !msg.params.elements) ||
        BeginReconcileMessage.type.isNotification(op as NotificationMessage) ||
        SweepReconcileMessage.type.isNotification(op as NotificationMessage)
      );
    });
  }

  protected splitSwap(
    ops: IMessage[],
    preceding: IMessage[] = [],
  ): { staged: Set<IMessage>; roots: Map<IMessage, Set<Element>> } | undefined {
    const made = new Map<string, string>();
    const late = new Set<string>();
    const frozen = new Set<string>();
    const placed = new Set<Element>();
    const rewritten = new Set<Element>();
    const doomed = new Set<Element>();
    const staged = new Set<IMessage>();
    const roots = new Map<IMessage, Set<Element>>();
    const found = new Map<string, HTMLElement | null | undefined>();
    const peek = (id: string | null | undefined) => {
      const key = id ?? "";
      if (!found.has(key)) {
        found.set(key, this.peekElement(id));
      }
      return found.get(key);
    };
    for (const op of ops) {
      const msg = op as RequestMessage;
      const p = (msg.params ?? {}) as any;
      if ((CreateElementMessage.type.isRequest(msg) || UpdateElementMessage.type.isRequest(msg)) && p.content != undefined) {
        const existing = p.element ? peek(p.element) : undefined;
        if (existing) {
          rewritten.add(existing);
        }
      }
      if (CreateElementMessage.type.isRequest(msg)) {
        if (String(p.type).toLowerCase() === "style") {
          return undefined;
        }
        const existing = p.element ? peek(p.element) : undefined;
        if (existing && existing.tagName.toLowerCase() !== String(p.type).toLowerCase()) {
          rewritten.add(existing);
        }
        if (!p.element) {
          const parent = peek(p.parent);
          if (parent) {
            placed.add(parent);
          }
        }
        if (existing?.parentElement) {
          placed.add(existing.parentElement);
        }
        const parent = peek(p.parent);
        if (existing && parent && parent !== existing.parentElement) {
          placed.add(parent);
        }
      } else if (MoveElementMessage.type.isRequest(msg)) {
        const parent = peek(p.element)?.parentElement;
        if (parent) {
          placed.add(parent);
        }
      } else if (
        BeginReconcileMessage.type.isNotification(op as NotificationMessage) ||
        SweepReconcileMessage.type.isNotification(op as NotificationMessage)
      ) {
        return undefined;
      }
    }
    const gone = (node: Element | null | undefined) => !!node && [...doomed].some((d) => d === node || d.contains(node));
    const places: StagedPlace[] = [];
    const shapes = new Map<string, StagedShape>();
    const shape = (id: string, attributes: Record<string, string | null> | null | undefined) => {
      const target = shapes.get(id);
      if (!target) {
        return;
      }
      if (attributes === null) {
        target.attributes = {};
        return;
      }
      for (const [name, value] of Object.entries(attributes ?? {})) {
        if (value == null) {
          delete target.attributes[name];
        } else {
          target.attributes[name] = String(value);
        }
      }
    };
    const freeze = (id: unknown) => {
      if (typeof id === "string" && made.has(id)) {
        frozen.add(made.get(id)!);
      }
    };
    const open = (id: unknown) => typeof id === "string" && made.has(id) && !frozen.has(made.get(id)!);
    for (const op of ops) {
      const msg = op as RequestMessage;
      const p = (msg.params ?? {}) as any;
      if (CreateElementMessage.type.isRequest(msg)) {
        const id = p.element as string | undefined;
        if (id && !made.has(id) && !late.has(id) && !peek(id)) {
          if (open(p.parent)) {
            made.set(id, made.get(p.parent)!);
            shapes.set(id, { type: String(p.type || "div"), name: p.name ?? "", attributes: {}, children: [], text: false });
            shape(id, p.attributes);
            shapes.get(p.parent)?.children.push(id);
            staged.add(op);
            continue;
          }
          const parent = made.has(p.parent) || late.has(p.parent) ? undefined : peek(p.parent);
          if (parent && !placed.has(parent) && !gone(parent) && ![...rewritten].some((el) => el === parent || el.contains(parent))) {
            const cursor = this._placeCursor.get(parent);
            const anchor = p.before ? peek(p.before) : undefined;
            const next = p.before
              ? anchor && !gone(anchor)
                ? anchor
                : null
              : cursor
                ? cursor.isConnected && !gone(cursor)
                  ? cursor.nextElementSibling
                  : null
                : parent.firstElementChild;
            places.push({ parent, next, root: id });
            shapes.set(id, { type: String(p.type || "div"), name: p.name ?? "", attributes: {}, children: [], text: false });
            shape(id, p.attributes);
            made.set(id, id);
            roots.set(op, new Set(doomed));
            staged.add(op);
            continue;
          }
          late.add(id);
        }
        freeze(id);
        freeze(p.parent);
        continue;
      }
      if (UpdateElementMessage.type.isRequest(msg)) {
        if (open(p.element)) {
          if (p.attributes !== undefined) {
            shape(p.element, p.attributes);
          }
          staged.add(op);
        } else {
          freeze(p.element);
        }
        continue;
      }
      if (WriteTextMessage.type.isRequest(msg) || WriteImageMessage.type.isRequest(msg)) {
        const elements = p.elements as string[] | undefined;
        if (!elements) {
          return undefined;
        }
        if (
          WriteTextMessage.type.isRequest(msg) &&
          (p.instant || p.held || typeof p.time === "number") &&
          elements.length > 0 &&
          elements.every(open)
        ) {
          staged.add(op);
          if (p.instructions?.length) {
            for (const id of elements) {
              const target = shapes.get(id);
              if (target) {
                target.text = true;
              }
            }
          }
        } else {
          elements.forEach(freeze);
        }
        continue;
      }
      if (DestroyElementMessage.type.isRequest(msg)) {
        freeze(p.element);
        const el = made.has(p.element) ? undefined : peek(p.element);
        if (el && el !== this.app.overlay) {
          doomed.add(el);
        }
        continue;
      }
      if (MoveElementMessage.type.isRequest(msg)) {
        freeze(p.element);
        continue;
      }
      for (const effect of (p.effects ?? []) as { element?: string }[]) {
        freeze(effect.element);
      }
    }
    return roots.size > 0 && !this.structuralRisk(places, shapes, preceding) ? { staged, roots } : undefined;
  }

  protected placeStaged(create: RequestMessage, doomed: Set<Element>, staged: StagedSwap): void {
    const p = create.params as { element: string; parent?: string; before?: string };
    const el = this.peekElement(p.element);
    const parent = el?.parentElement;
    if (!el || !parent) {
      return;
    }
    staged.roots.add(el);
    const gone = (node: Element | null | undefined) => !!node && [...doomed].some((d) => d === node || d.contains(node));
    const after = p.before ? this.peekElement(p.before) : el.previousElementSibling;
    if (p.before ? gone(after) : after != null && gone(after)) {
      parent.appendChild(el);
    }
  }

  protected hideStaged(staged: StagedSwap): void {
    for (const el of staged.roots) {
      if (!el.hasAttribute(STAGED_ATTRIBUTE)) {
        el.setAttribute(STAGED_ATTRIBUTE, "");
      }
    }
  }

  protected revealStaged(params: BatchElementsParams): StagedSwap | undefined {
    const staged = this.stagedSwap;
    if (!staged || staged.params !== params) {
      return undefined;
    }
    this.stagedSwap = undefined;
    for (const el of staged.roots) {
      el.removeAttribute(STAGED_ATTRIBUTE);
    }
    this._swaps.revealed(staged.roots);
    for (const animation of subtreeAnimations(staged.roots)) {
      const property = (animation as CSSTransition).transitionProperty;
      if (typeof property === "string" && STAGED_PROPERTIES.has(property)) {
        animation.finish();
      }
    }
    return staged;
  }

  protected stagedSheet(): void {
    const doc = this.app.overlay?.ownerDocument;
    if (!doc || doc.getElementById(STAGED_ATTRIBUTE)) {
      return;
    }
    const sheet = doc.createElement("style");
    sheet.id = STAGED_ATTRIBUTE;
    sheet.textContent = STAGED_SHEET;
    (doc.head ?? doc.documentElement).appendChild(sheet);
  }

  protected syncTextEffectStyles(textEffects?: Record<string, TextEffect>): void {
    if (!textEffects) {
      return;
    }
    const overlay = this.app.overlay;
    const doc = overlay?.ownerDocument;
    if (!overlay || !doc) {
      return;
    }
    let changed = false;
    for (const [name, effect] of Object.entries(textEffects)) {
      const prev = this._textEffects.get(name);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(effect)) {
        this._textEffects.set(name, effect);
        changed = true;
      }
    }
    const host = doc.head ?? doc.documentElement;
    let sheet = doc.getElementById(TEXT_EFFECT_SHEET_ID) as HTMLStyleElement | null;
    if (!changed && sheet) {
      return;
    }
    const css = getTextEffectStylesheet(this._textEffects, STYLE_SCOPE);
    if (!css) {
      if (sheet) {
        sheet.textContent = "";
      }
      return;
    }
    if (!sheet) {
      sheet = doc.createElement("style");
      sheet.id = TEXT_EFFECT_SHEET_ID;
      host.prepend(sheet);
    }
    if (sheet.textContent !== css) {
      sheet.textContent = css;
    }
  }

  protected structuralSelectors(doc: Document): string[] {
    const selectors: string[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
      const ownerId = (sheet.ownerNode as Element | null)?.id;
      if (ownerId === STAGED_ATTRIBUTE || ownerId === TEXT_EFFECT_SHEET_ID) {
        continue;
      }
      let found = STRUCTURAL_SELECTORS.get(sheet);
      if (!found) {
        const collected: string[] = [];
        const visit = (rules: CSSRuleList, parent?: string) => {
          for (const rule of Array.from(rules)) {
            const own = (rule as CSSStyleRule).selectorText;
            const selector =
              typeof own === "string" && parent
                ? own.includes("&")
                  ? own.split("&").join(`:is(${parent})`)
                  : `:is(${parent}) :is(${own})`
                : own;
            if (typeof selector === "string" && STRUCTURAL.test(selector)) {
              collected.push(selector.replace(PSEUDO_ELEMENT, "").trim() || "*");
            }
            const nested = (rule as CSSGroupingRule).cssRules;
            if (nested) {
              visit(nested, typeof selector === "string" ? selector : parent);
            }
          }
        };
        visit(sheet.cssRules);
        found = collected;
        STRUCTURAL_SELECTORS.set(sheet, found);
      }
      selectors.push(...found);
    }
    return [...new Set(selectors)];
  }

  protected structuralRisk(
    places: readonly StagedPlace[],
    shapes: ReadonlyMap<string, StagedShape>,
    preceding: readonly IMessage[],
  ): boolean {
    const overlay = this.app.overlay;
    const doc = overlay?.ownerDocument;
    if (!overlay || !doc) {
      return true;
    }
    const probes: Element[] = [];
    const restore: [Element, string, string | null][] = [];
    try {
      const selectors = this.structuralSelectors(doc);
      if (selectors.length === 0) {
        return false;
      }
      const set = (el: Element | null | undefined, name: string, value: string | null) => {
        if (!el) {
          return;
        }
        restore.push([el, name, el.getAttribute(name)]);
        if (value == null) {
          el.removeAttribute(name);
        } else {
          el.setAttribute(name, value);
        }
      };
      const changes: [Element | null | undefined, string, string | null][] = [];
      for (const op of preceding) {
        const msg = op as RequestMessage;
        const p = (msg.params ?? {}) as any;
        if (ShowingMessage.type.isNotification(op as NotificationMessage)) {
          return true;
        }
        if (UpdateElementMessage.type.isRequest(msg) && p.attributes !== undefined) {
          if (p.attributes === null) {
            return true;
          }
          const el = this.peekElement(p.element);
          for (const [name, value] of Object.entries(p.attributes as Record<string, string | null>)) {
            changes.push([el, name, value == null ? null : String(value)]);
          }
        } else if (PresenceElementsMessage.type.isRequest(msg)) {
          for (const effect of msg.params.effects.filter(({ arrival }) => arrival == null)) {
            changes.push([this.peekElement(effect.element), PRESENCE_ATTRIBUTE, effect.presence]);
          }
        }
      }
      const matched = () =>
        selectors.map((selector) => {
          const found = new Set<Element>(Array.from(overlay.querySelectorAll(selector)));
          if (overlay.matches(selector)) {
            found.add(overlay);
          }
          return found;
        });
      const build = (id: string, written = false): Element => {
        const model = shapes.get(id)!;
        const el = doc.createElement(model.type);
        el.className = model.name;
        for (const [name, value] of Object.entries(model.attributes)) {
          if (name !== "id") {
            el.setAttribute(name, value);
          }
        }
        for (const child of model.children) {
          el.appendChild(build(child, model.text));
        }
        if (written && model.name.split(" ").some((name) => name === "text" || name === "stroke")) {
          el.appendChild(doc.createTextNode("x"));
        }
        return el;
      };
      const before = matched();
      for (const { parent, next, root } of places) {
        const probe = build(root);
        probe.setAttribute(STAGED_ATTRIBUTE, "");
        parent.insertBefore(probe, next);
        probes.push(probe);
      }
      const after = matched();
      for (const [el, name, value] of changes) {
        set(el, name, value);
      }
      const clickedAfter = matched();
      for (const probe of probes.splice(0)) {
        probe.remove();
      }
      const clickedBefore = matched();
      const differs = (was: Set<Element>[], now: Set<Element>[]) =>
        was.some((found, i) => {
          const kept = [...now[i]!].filter((el) => !el.closest(`[${STAGED_ATTRIBUTE}]`));
          return kept.length !== found.size || kept.some((el) => !found.has(el));
        });
      return differs(before, after) || differs(clickedBefore, clickedAfter);
    } catch {
      return true;
    } finally {
      for (const probe of probes) {
        probe.remove();
      }
      for (const [el, name, value] of restore.reverse()) {
        if (value == null) {
          el.removeAttribute(name);
        } else {
          el.setAttribute(name, value);
        }
      }
    }
  }

  protected dropStaged(): void {
    this._queue.endSwapWait();
    const staged = this.stagedSwap;
    if (staged?.owner !== this) {
      return;
    }
    this.stagedSwap = undefined;
    for (const el of staged.roots.keys()) {
      const id = (el as any).__sdId;
      if (typeof id === "string") {
        this.removeElementById(id);
      } else {
        el.remove();
      }
    }
  }

  protected findArrivedPictures(): void {
    const overlay = this.app.overlay;
    const leftOut = overlay && leftOutOf.get(overlay);
    if (!leftOut || leftOut.srcs.size === 0) {
      return;
    }
    const cache = this.app.assets?.cache ?? this.app.assetCache;
    const arrived = [...leftOut.srcs].filter((src) => !cache?.hasGivenUp(src));
    if (arrived.length === 0) {
      return;
    }
    for (const src of arrived) {
      leftOut.srcs.delete(src);
    }
    const groups = new Map<MorphGroup | undefined, MorphGroup>();
    for (const layer of this.morphs?.layersIn(overlay) ?? []) {
      const srcs: string[] = (layer.span as any).__sdSrcs ?? [];
      const args = mountArgs.get(layer);
      if (args && srcs.some((src) => arrived.includes(src))) {
        const group = groups.get(args[5]) ?? new MorphGroup();
        groups.set(args[5], group);
        leftOut.redraws.set(layer, { group });
      }
    }
  }

  protected redrawSpan(old: HTMLElement, property: string, background: string, parent: HTMLElement): PictureSpan {
    const span = old.cloneNode(false) as PictureSpan;
    for (const img of Array.from(old.querySelectorAll(":scope > img.object"))) {
      span.appendChild(img.cloneNode(false));
    }
    span.style.removeProperty("mask-size");
    this.applyStyle(span, { [property]: pictureStyleValue(property, background) });
    parent.appendChild(span);
    return span;
  }

  protected stageRedraws(): MorphLayer[] {
    const overlay = this.app.overlay;
    const leftOut = overlay && leftOutOf.get(overlay);
    const morphs = this.morphs;
    const stage = this.stageSlot();
    if (!leftOut || !morphs || !stage) {
      return [];
    }
    const groups = new Map<MorphGroup, MorphGroup>();
    const layers: MorphLayer[] = [];
    for (const [layer, redraw] of leftOut.redraws) {
      const args = mountArgs.get(layer);
      if (!args || !layer.active || !layer.span.isConnected) {
        continue;
      }
      if (redraw.staged?.active && redraw.staged.span.parentElement === stage) {
        layers.push(redraw.staged);
        continue;
      }
      const [old, morph, background, kind, base, , pictures, , ahead] = args;
      const span = this.redrawSpan(old, kind === "mask" ? "mask_image" : "background_image", background, stage);
      for (const [name, value] of STAGED_SPAN_STYLE) {
        span.style.setProperty(name, value);
      }
      const group = groups.get(redraw.group) ?? new MorphGroup();
      groups.set(redraw.group, group);
      redraw.staged = mountPicture(morphs, span, morph, background, kind, base, group, pictures, true, ahead?.reach ? { reach: ahead.reach } : {});
      layers.push(redraw.staged);
    }
    return layers;
  }

  protected showRedraws(): void {
    const overlay = this.app.overlay;
    const leftOut = overlay && leftOutOf.get(overlay);
    const morphs = this.morphs;
    const groups = new Map<MorphGroup, MorphGroup>();
    for (const [layer, redraw] of [...(leftOut?.redraws ?? [])]) {
      leftOut!.redraws.delete(layer);
      const old = layer.span as PictureSpan;
      const args = mountArgs.get(layer);
      if (!morphs || !args || !layer.active || !old.isConnected) {
        continue;
      }
      const [, morph, background, kind, base, , pictures, , ahead] = args;
      const property = kind === "mask" ? "mask_image" : "background_image";
      const staged = redraw.staged?.active && redraw.staged.span.parentElement === this._stage ? redraw.staged : undefined;
      let span: PictureSpan & { __sdPicture?: string };
      if (staged) {
        span = staged.span as PictureSpan;
        const drawn = ["background-image", "mask-image", "mask-size"].map((name) => [name, span.style.getPropertyValue(name)] as const);
        span.style.cssText = old.style.cssText;
        for (const [name, value] of drawn) {
          if (value) {
            span.style.setProperty(name, value);
          } else {
            span.style.removeProperty(name);
          }
        }
        old.after(span);
      } else {
        span = this.redrawSpan(old, property, background, old.parentElement!);
        old.after(span);
      }
      span.__sdSrcs = old.__sdSrcs;
      span.__sdPicture = (old as PictureSpan & { __sdPicture?: string }).__sdPicture;
      setShown(span, shownOf(old));
      movePictureState(old, span);
      if (this._clearing.delete(old)) {
        this._clearing.add(span);
      }
      if (staged) {
        staged.release();
        this._adopted.push(staged);
      } else {
        const group = groups.get(redraw.group) ?? new MorphGroup();
        groups.set(redraw.group, group);
        mountPicture(morphs, span, morph, background, kind, base, group, pictures, false, ahead?.reach ? { reach: ahead.reach } : {});
      }
      for (const animation of old.getAnimations?.() ?? []) {
        const effect = animation.effect as KeyframeEffect | null;
        if (effect?.target === old) {
          effect.target = span;
        }
      }
      morphs.releaseWithin(old);
      endTravelsWithin(old);
      old.remove();
    }
  }

  protected processBatch(params: Waiting, force = false) {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    const ops = batchOps(params);
    this.findArrivedPictures();
    const plan = this.planBatch(ops);
    if (this.stagedSwap?.params === params) {
      for (const op of this.stagedSwap.ops) {
        plan.set(op, "skip");
      }
    }
    const now = this.documentNow();
    const lag = params.lag ?? this._lag;
    const storyNow = now - (this.lag(now) - lag);
    const wait = params.swap ? 0 : this.waitToCommit(params, ops, plan, storyNow);
    const leaving = params.swap && !force ? this.leaveEnded(params.after ?? []) : undefined;
    let later: LaterDrawing | undefined;
    if (overlay) {
      if (force) {
        this.appendSettledPictures(params, ops, plan);
      } else {
        later = this.drawBatch(params, ops, plan);
      }
    }
    const drawing = [...(later?.layers ?? []), ...(later?.paints ?? [])].filter((each) => !each.drawn);
    const late = this.latePicturesIn(params.beat, ops, plan);
    const lateLayers = (later?.layers ?? []).filter((layer) => !layer.drawn && late.has(later?.pictures.get(layer) ?? ""));
    const veil = !!overlay && !force && this.veilsBatch(ops, plan);
    if (drawing.length === 0 && !veil) {
      this._batchMarks.ready(params);
    }
    if (!overlay || force || (wait <= 0 && drawing.length === 0 && !leaving)) {
      shiftBatch(params, ops, this.lag(now) - lag);
      this.applyBatch(params, ops, plan, veil, force || params.swap === true);
      this.pinLater(later, params.beat);
      this.releasePinsOutside(params.beat);
      if (force) {
        this._veil?.overdue();
      } else if (late.size > 0) {
        this._veil?.late(late);
      }
      return;
    }
    const pending: PendingBatch = {
      params,
      ops,
      plan,
      at: storyNow + wait,
      lag,
      owner: this,
      ...(veil ? { veil } : {}),
      ...(later ? { later } : {}),
      ...(late.size > 0 ? { late } : {}),
    };
    overlay.__sdBatch = pending;
    if (leaving) {
      pending.leaving = true;
      void leaving.then(() => {
        if (overlay.__sdBatch !== pending || !pending.leaving) {
          return;
        }
        pending.leaving = false;
        pending.owner.scheduleCommit();
        pending.owner.drainWaiting();
      });
    }
    if (drawing.length > 0) {
      pending.drawing = drawing;
      const landed = () => {
        if (overlay.__sdBatch !== pending || !pending.drawing) {
          return;
        }
        pending.drawing = undefined;
        clearTimeout(pending.drawTimer);
        pending.drawTimer = undefined;
        clearTimeout(pending.lateTimer);
        pending.lateTimer = undefined;
        if (!pending.veil) {
          this._batchMarks.ready(params);
        }
        pending.owner.scheduleCommit();
        pending.owner.drainWaiting();
      };
      void Promise.all(drawing.map((layer) => layer.whenDrawn())).then(landed);
      if (lateLayers.length > 0) {
        pending.lateTimer = setTimeout(() => {
          pending.lateTimer = undefined;
          if (overlay.__sdBatch !== pending || !pending.drawing) {
            return;
          }
          this.overdueLater(pending.later, lateLayers);
          if (pending.drawing.every((layer) => layer.drawn)) {
            landed();
          }
        }, LATE_GRACE_MS);
      }
      const seconds = this.drawSeconds();
      if (seconds > 0) {
        pending.drawTimer = setTimeout(() => {
          if (overlay.__sdBatch !== pending || !pending.drawing) {
            return;
          }
          this.overdueLater(pending.later, pending.drawing);
          this.noteLate(pending.later);
          landed();
        }, seconds * 1000);
      }
    }
    this.scheduleCommit();
  }

  protected leaveEnded(after: readonly string[]): Promise<void> | undefined {
    const overlay = this.app.overlay;
    const view = overlay?.ownerDocument.defaultView;
    const named = () =>
      after.flatMap((id) => {
        const el = this.peekElement(id);
        return el?.isConnected ? [el] : [];
      });
    const waiting = () => named().filter((el) => !this._presenceRequests.hidden.has(el));
    const layout = () => named().flatMap((el) => this._layoutMotion.moving(el));
    if (!overlay || !view?.requestAnimationFrame || (waiting().length === 0 && layout().length === 0)) {
      return undefined;
    }
    const outwaited = this._queue.pausableLimit(this.drawSeconds() * 1000);
    return new Promise((resolve) => {
      const check = () => {
        if (this._leaveCheck !== check) {
          return;
        }
        const hiding = waiting();
        const remaining = this._leaveCut || this._queue.releases()
          ? 0
          : Math.max(
              0,
              ...hiding.map((el) => (this._presenceRequests.hiding.has(el) ? remainingMs(el, true) : Infinity)),
              ...layout().map((el) => remainingMs(el, false)),
            );
        if (this._queue.holdsPending() || (remaining > PREPARED_FRAME_MS && !outwaited())) {
          view.requestAnimationFrame(check);
          return;
        }
        this._leaveCheck = undefined;
        for (const el of hiding) {
          this._presence.settle(el);
        }
        resolve();
      };
      this._leaveCheck = check;
      view.requestAnimationFrame(check);
    });
  }
  protected endLeave(): void {
    for (const el of this._presenceRequests.hiding) {
      this._presence.settle(el);
    }
    this._layoutMotion.settle();
    if (this.swapHeld()) {
      this._leaveCut = true;
      this._leaveCheck?.();
    } else {
      this._presence.settleAll();
    }
  }

  protected swapHeld(): boolean {
    const pending = (this.app.overlay as OverlayWithBatch | undefined)?.__sdBatch;
    return (pending?.owner === this && pending.params.swap === true) || this._waitingBatches.some((waiting) => waiting.swap === true);
  }

  protected holdsDirect(msg: IMessage): boolean {
    return this._applying === 0 && !this._runningDirect && (this.swapHeld() || this.drawingPending() || this._queue.holdsDirect(msg));
  }

  protected runDirect(direct: DirectOp): void {
    this._runningDirect = true;
    try {
      if (direct.settle) {
        direct.settle.resolve(this.onReceiveRequest(direct.msg as RequestMessage));
      } else {
        this.onReceiveNotification(direct.msg as NotificationMessage);
      }
    } finally {
      this._runningDirect = false;
    }
  }

  protected drawSeconds(): number {
    return this._drawTimeout;
  }

  protected veilsBatch(ops: IMessage[], plan: Map<IMessage, WriteDecision>): boolean {
    return !this.stageSlot() && pictureKeys(ops.filter((op) => plan.get(op) !== "skip" && plan.get(op) !== "same")).length > 0;
  }

  protected stageSlot(): HTMLElement | undefined {
    const overlay = this.app.overlay;
    const root = overlay?.parentElement ? overlay.ownerDocument.documentElement : undefined;
    if (!overlay || !root) {
      return undefined;
    }
    if (this._stage?.parentElement !== root) {
      this._stage?.remove();
      const stage = overlay.ownerDocument.createElement("div");
      stage.setAttribute("aria-hidden", "true");
      stage.setAttribute("inert", "");
      stage.setAttribute("style", STAGE_STYLE);
      root.appendChild(stage);
      this._stage = stage;
    }
    return this._stage;
  }

  protected stageLayers(
    picture: StagedPicture,
    slots: readonly StagedSlot[],
    reach: { zoom: number; scale: number },
    options: { forecast?: number; notes?: Set<string>; quiet?: boolean } = {},
  ): PreparedSpan[] {
    const morphs = this.morphs;
    const stage = this.stageSlot();
    if (!morphs || !stage || slots.length === 0 || (!picture.morph && !(picture.pictures?.length ?? 0))) {
      return [];
    }
    const group = new MorphGroup();
    const painted = (picture.pictures ?? []).some(({ files }) => files.some(({ src }) => !isSvgFile(src)));
    return slots.map(({ property, base }) => {
      const span = createImageElement(stage, property, picture.background, picture.imageNames, [], this.applyStyle.bind(this));
      for (const [name, value] of STAGED_SPAN_STYLE) {
        span.style.setProperty(name, value);
      }
      if (painted) {
        span.style.setProperty("visibility", "visible");
      }
      const layer = mountPicture(
        morphs,
        span,
        picture.morph ?? { plays: [], epoch: 0 },
        picture.background,
        property === "mask_image" ? "mask" : "background",
        base,
        group,
        picture.pictures ?? [],
        true,
        { reach, ...options },
      );
      return { span, layer, group, property, base, painted };
    });
  }

  protected _inert?: Document;

  protected batchPage(styled = false, lettered = false): BatchPage | undefined {
    const overlay = this.app.overlay;
    if (!overlay) {
      return undefined;
    }
    return new BatchPage(
      {
        overlay,
        element: (id) => this.peekElement(id) ?? undefined,
        cursors: this._placeCursor,
        stale: this._staleIds,
        passBegun: this._passBegun,
        themeKey: this._themeKey,
        themeKeyOf: getThemeKey,
        signature: createSignature,
        ...(styled
          ? {
              applyAttributes,
              updateStyle: (el, style) => this.updateStyle(el, style),
              markShowing: (root, params) => this.markShowing(root as OverlayWithShowing, params),
              schemeOf: (setting) => ColorSchemeHost.for(overlay).schemeOf(setting),
              applyScale: (root, params) =>
                this.applyScaleStyles(root, overlay.parentElement, this.scalingConfigOf(params)),
              writeContent: (el, content, breakpoints) => this.writeContent(el, content, breakpoints),
            }
          : {}),
      },
      () => (this._inert ??= overlay.ownerDocument.implementation.createHTMLDocument("")),
      styled,
      lettered,
    );
  }

  protected stagedSlots(target: string, elements: string[] | undefined, page: BatchPage | undefined): StagedSlot[][] {
    const found = page?.targets(target, elements) ?? [];
    return found.map((targetEl) => {
      const id = (targetEl as Element & { __sdId?: string }).__sdId ?? target;
      return (["image", "mask"] as const).flatMap((kind) => {
        const property = kind === "mask" ? "mask_image" : "background_image";
        return Array.from(targetEl.children)
          .filter((child) => child.classList.contains(kind))
          .map((_, index): StagedSlot => ({ property, base: `${id}:${property}:${index}` }));
      });
    });
  }

  protected kindsOf(slots: StagedSlot[][], prefix: string, fallback?: string): StagedSlot[] {
    if (slots.length === 0 && fallback !== undefined) {
      return [{ property: "background_image", base: `${prefix}:${fallback}:background_image:0` }];
    }
    const first = new Map<string, StagedSlot>();
    for (const slot of slots.flat()) {
      if (!first.has(slot.property)) {
        first.set(slot.property, { property: slot.property, base: `${prefix}:${slot.base}` });
      }
    }
    return [...first.values()];
  }

  protected _prepared = new Map<WriteImageInstruction, PreparedSpan[]>();

  protected _adopted: MorphLayer[] = [];

  protected preparedGroup(instruction: WriteImageInstruction, id: string): MorphGroup | undefined {
    const stage = this._stage;
    const staged = this._prepared.get(instruction)?.filter((entry) => entry.layer.active && !!stage && entry.span.parentElement === stage) ?? [];
    return staged.find((entry) => entry.base.startsWith(`${id}:`))?.group;
  }

  protected discardPrepared(instructions: readonly WriteImageInstruction[]): void {
    for (const instruction of instructions) {
      for (const { layer, span } of this._prepared.get(instruction) ?? []) {
        if (span.parentElement === this._stage) {
          layer.dispose();
          span.remove();
        }
      }
      this._prepared.delete(instruction);
    }
  }

  protected refitAdopted(): void {
    const adopted = this._adopted;
    this._adopted = [];
    for (const layer of adopted) {
      layer.refit();
    }
  }

  protected takePrepared(instruction: WriteImageInstruction, property: string, base: string, contentEl: HTMLElement): PreparedSpan | undefined {
    const entries = this._prepared.get(instruction);
    const stage = this._stage;
    const entry = entries?.find((candidate) => candidate.property === property && candidate.base === base && candidate.layer.active && !!stage && candidate.span.parentElement === stage);
    if (!entry) {
      return undefined;
    }
    entries!.splice(entries!.indexOf(entry), 1);
    unstage(entry.span);
    contentEl.appendChild(entry.span);
    return entry;
  }

  protected _reaches = new WeakMap<WriteImageInstruction, { zoom: number; scale: number }>();

  protected pictureReach(
    target: string,
    instruction: WriteImageInstruction,
    instructions: readonly WriteImageInstruction[],
    page: BatchPage | undefined,
    ops: readonly IMessage[],
    elements?: string[],
    travels: readonly PictureTravel[] = [],
  ): { zoom: number; scale: number } {
    const known = this._reaches.get(instruction);
    if (known) {
      return known;
    }
    const content = instruction.content;
    const ahead = content ? this._drawAhead.reachOf(target, content.background) : undefined;
    const at = instructions.indexOf(instruction);
    const next = instructions.findIndex((other, index) => index > at && !!other.content);
    const end = next < 0 ? instructions.length : next;
    const shown = at < 0 ? [instruction] : instructions.slice(at, end);
    const reached = travels.filter((travel) => shown.includes(instructions[travel.instruction]!));
    const reach = {
      zoom: Math.max(1, ahead?.zoom ?? 1, ...[...shown, ...reached].map(({ framing }) => framing?.zoom ?? 1)),
      scale: Math.max(
        1,
        ahead?.scale ?? 1,
        keyframeScale(content?.enterAnimations ?? []) * Math.max(...shown.map((each) => this.slotScale(target, each, elements, page))) * this.beatScale(target, elements, page, ops),
      ),
    };
    this._reaches.set(instruction, reach);
    return reach;
  }

  protected beatScale(target: string, elements: string[] | undefined, page: BatchPage | undefined, ops: readonly IMessage[]): number {
    const effects = ops.flatMap((op) => (AnimateElementsMessage.type.isRequest(op as RequestMessage) ? (op as RequestMessage<string, AnimateElementsParams>).params.effects : []));
    if (effects.length === 0 || !page) {
      return 1;
    }
    const animated = effects.flatMap((effect) => {
      const el = page.byId(effect.element);
      return el ? [{ el, scale: keyframeScale(effect.animations) }] : [];
    });
    return page
      .targets(target, elements)
      .reduce((most, targetEl) => {
        const slots = Array.from(targetEl.children).filter((child) => child.classList.contains("image") || child.classList.contains("mask"));
        const nodes = slots.length > 0 ? slots : [targetEl];
        return Math.max(
          most,
          ...nodes.map((slot) => animated.reduce((product, { el, scale }) => (el.contains(slot) ? product * scale : product), 1)),
        );
      }, 1);
  }

  protected slotScale(target: string, instruction: WriteImageInstruction, elements: string[] | undefined, page: BatchPage | undefined): number {
    const animations = instruction.targetAnimations ?? [];
    if (animations.length === 0) {
      return 1;
    }
    const roots = page?.targets(target, elements) ?? [];
    if (!page || roots.length === 0) {
      const arms = [...new Set(animations.flatMap(({ arm }) => (arm == null ? [] : [arm])))];
      return arms.reduce(
        (product, arm) => product * keyframeScale(animations.filter((animation) => animation.arm === arm)),
        keyframeScale(animations.filter(({ arm }) => arm == null)),
      );
    }
    const animated = new Map<Element, number>();
    for (const animation of animations) {
      const arms = animation.arm == null ? roots : page.targets(animation.arm);
      for (const el of new Set(arms.flatMap((root) => resolveAnimationTargets(root, animation.target?.$name)))) {
        animated.set(el, (animated.get(el) ?? 1) * keyframesScale(animation.keyframes));
      }
    }
    let reach = 1;
    for (const root of roots) {
      const slots = Array.from(root.children).filter((child) => child.classList.contains("image") || child.classList.contains("mask"));
      for (const slot of slots.length > 0 ? slots : [root]) {
        let product = 1;
        for (const [el, scale] of animated) {
          if (el.contains(slot)) {
            product *= scale;
          }
        }
        reach = Math.max(reach, product);
      }
    }
    return reach;
  }

  protected drawBatch(params: BatchElementsParams, ops: IMessage[], plan: Map<IMessage, WriteDecision>): LaterDrawing | undefined {
    const stage = this.stageSlot();
    if (!this.morphs || !stage) {
      this.appendSettledPictures(params, ops, plan);
      return undefined;
    }
    const writeOf = (op: IMessage): RequestMessage<string, WriteImageParams> | undefined =>
      WriteImageMessage.type.isRequest(op as RequestMessage) ? (op as RequestMessage<string, WriteImageParams>) : undefined;
    const waiting = params.waitsForPictures ?? [];
    const settled = params.settledPictures ?? [];
    const bends = carriesStyleBends(ops);
    const styled = settled.length > 0 || bends || (params.openingPictures?.length ?? 0) > 0;
    const all = [...ops, ...waiting];
    const page = this.batchPage(styled);
    const pictures = new Map<MorphLayer, string>();
    const waits = new Set<MorphLayer>();
    const notes = new Set<string>();
    const srcs = new Set<string>();
    const prepared: WriteImageInstruction[] = [];
    const later = new Set<MorphLayer>();
    const paints = new Map<string, BitmapPaint>();
    const canvases = new Set<MorphLayer>();
    const moves = params.time != null && !params.settled && !this.passesUnseen();
    const paintBitmaps = ({ target, elements, instructions, travels }: Pick<WriteImageParams, "target" | "elements" | "instructions" | "travels">) => {
      for (const instruction of moves ? instructions : []) {
        const srcs = instruction.content && instruction.control !== "hide" ? bitmapsIn(instruction.content) : [];
        if (srcs.length === 0) {
          continue;
        }
        const reach = this.pictureReach(target, instruction, instructions, page, all, elements, travels);
        const box = this.bitmapBox(page?.targets(target, elements) ?? [], reach);
        for (const src of srcs) {
          const key = `${src}|${box.width}|${box.height}|${box.fit}`;
          if (!paints.has(key)) {
            paints.set(key, this.paintBitmap(src, box));
          }
        }
      }
    };
    const stagePrepared = ({ target, elements, instructions, travels }: Pick<WriteImageParams, "target" | "elements" | "instructions" | "travels">, waits = false) => {
      paintBitmaps({ target, elements, instructions, travels });
      for (const instruction of instructions.filter(drawsPicture)) {
        const content = instruction.content!;
        const reach = this.pictureReach(target, instruction, instructions, page, all, elements, travels);
        const entries = this.stagedSlots(target, elements, page).flatMap((slots) => this.stageLayers(content, slots, reach));
        if (entries.length === 0) {
          continue;
        }
        this._prepared.set(instruction, entries);
        if (!waits) {
          prepared.push(instruction);
        }
        for (const { layer, painted } of entries) {
          pictures.set(layer, pictureKey(target, content));
          if (painted) {
            canvases.add(layer);
          }
          if (waits) {
            later.add(layer);
          }
        }
      }
    };
    for (const op of ops) {
      if (plan.get(op) === "skip") {
        continue;
      }
      page?.apply(op);
      const write = plan.get(op) !== "same" ? writeOf(op) : undefined;
      if (write) {
        stagePrepared(write.params);
      }
    }
    if (params.sweep) {
      page?.sweep();
    }
    for (const each of bends ? this._styleBends.drawnAhead(page, ops) : []) {
      stagePrepared(each.write, each.later);
    }
    for (const write of this._styleBends.chooseSettled(page, params.openingPictures ?? [])) {
      ops.push(write);
      stagePrepared(write.params);
    }
    const staged = new Set<string>();
    const stageWaiting = (write: RequestMessage<string, WriteImageParams>) => {
      const { target, elements, instructions, travels } = write.params;
      paintBitmaps(write.params);
      for (const instruction of instructions.filter(drawsPicture)) {
        const content = instruction.content!;
        const picture = pictureKey(target, content);
        const reach = this.pictureReach(target, instruction, instructions, page, all, elements, travels);
        const key = `${picture}|${reach.zoom}|${reach.scale}`;
        if (staged.has(key)) {
          continue;
        }
        staged.add(key);
        for (const src of content.srcs ?? []) {
          if (typeof src === "string" && src) {
            srcs.add(src);
          }
        }
        const slots = this.kindsOf(this.stagedSlots(target, elements, page), "later", target);
        for (const { layer, painted } of this.stageLayers(content, slots, reach, { notes, quiet: true })) {
          pictures.set(layer, picture);
          if (painted) {
            canvases.add(layer);
          }
          waits.add(layer);
        }
      }
    };
    for (const op of waiting) {
      page?.apply(op);
      const write = writeOf(op);
      if (write) {
        stageWaiting(write);
      }
    }
    if (settled.length > 0) {
      for (const write of this.settledWritesFor(page, params)) {
        if (params.settled) {
          ops.push(write);
          stagePrepared(write.params);
        } else {
          stageWaiting(write);
        }
      }
    }
    if (moves && canvases.size > 0) {
      paints.set("", framePaint(stage.ownerDocument, [...canvases]));
    }
    const layers = [...pictures.keys(), ...this.stageRedraws()];
    if (layers.length === 0 && paints.size === 0) {
      return undefined;
    }
    let released = false;
    return {
      layers,
      paints: [...paints.values()],
      pictures,
      waits,
      srcs: [...srcs],
      notes,
      late: new Set(),
      overdue: new Set(),
      release: () => {
        if (released) {
          return;
        }
        released = true;
        for (const paint of paints.values()) {
          paint.dispose();
        }
        for (const instruction of prepared) {
          this._prepared.delete(instruction);
        }
        for (const layer of layers) {
          const span = layer.span;
          if (span.parentElement === stage && !later.has(layer)) {
            layer.dispose();
            span.remove();
          }
        }
      },
    };
  }

  protected appendSettledPictures(
    params: BatchElementsParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
  ): void {
    const settles = params.settled && params.settledPictures?.length;
    if (!settles && !params.openingPictures?.length) {
      return;
    }
    const page = this.batchPage(true);
    for (const op of ops) {
      if (plan.get(op) === "skip") {
        continue;
      }
      page?.apply(op);
    }
    if (params.sweep) {
      page?.sweep();
    }
    ops.push(...this._styleBends.chooseSettled(page, params.openingPictures ?? []));
    for (const op of (settles && params.waitsForPictures) || []) {
      page?.apply(op);
    }
    ops.push(...(settles ? this.settledWritesFor(page, params) : []));
  }

  protected settledWritesFor(
    page: BatchPage | undefined,
    params: BatchElementsParams,
  ): RequestMessage<string, WriteImageParams>[] {
    const settled = params.settledPictures ?? [];
    if (settled.length === 0) {
      return [];
    }
    const settledHidden = new Set<string>();
    for (const op of params.settledBy ?? []) {
      page?.apply(op);
      const msg = op as RequestMessage;
      if (UpdateElementMessage.type.isRequest(msg) && msg.params.style && "display" in msg.params.style) {
        if (msg.params.style["display"] === "none") {
          settledHidden.add(msg.params.element);
        } else {
          settledHidden.delete(msg.params.element);
        }
      }
    }
    return this._styleBends.chooseSettled(page, settled, settledHidden);
  }

  protected overdueLater(later: LaterDrawing | undefined, layers: readonly PictureDrawing[]): void {
    for (const layer of layers) {
      if (layer.drawn) {
        continue;
      }
      const picture = later?.pictures.get(layer as MorphLayer);
      if (picture !== undefined) {
        later!.overdue.add(picture);
      }
      layer.overdue();
    }
  }

  protected noteLate(later: LaterDrawing | undefined): void {
    for (const layer of later?.waits ?? []) {
      const picture = later!.pictures.get(layer);
      if (picture !== undefined && (!layer.drawn || later!.overdue.has(picture))) {
        later!.late.add(picture);
      }
    }
  }

  protected pinLater(later: LaterDrawing | undefined, beat: number | undefined): void {
    if (!later) {
      return;
    }
    this.overdueShown(later);
    if (beat === undefined || later.waits.size === 0) {
      later.release();
      return;
    }
    this.noteLate(later);
    const unpin = this.morphs?.pin(later.notes) ?? (() => {});
    later.release();
    const pinned: PinnedPictures = {
      beat,
      late: later.late,
      srcs: later.srcs,
      release: () => {
        this._pins = this._pins.filter((pin) => pin !== pinned);
        this.notePinnedSrcs();
        unpin();
      },
    };
    this._pins.push(pinned);
    this.notePinnedSrcs();
  }

  protected overdueShown(later: LaterDrawing): void {
    const overlay = this.app.overlay;
    const overdue = new Set(later.overdue);
    for (const [layer, picture] of later.pictures) {
      if (!layer.drawn && !later.waits.has(layer) && !!this._stage && layer.span.parentElement === this._stage) {
        overdue.add(picture);
      }
    }
    if (!overlay || overdue.size === 0) {
      return;
    }
    for (const layer of this.morphs?.layersIn(overlay) ?? []) {
      const picture = pictureOf(layer);
      if (!layer.drawn && picture !== undefined && overdue.has(picture)) {
        layer.overdue();
      }
    }
  }

  protected releasePinsOutside(beat: number | undefined): void {
    for (const pin of [...this._pins]) {
      if (beat === undefined || pin.beat !== beat) {
        pin.release();
      }
    }
  }

  protected notePinnedSrcs(): void {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    if (!overlay) {
      return;
    }
    const srcs = [...new Set(this._pins.flatMap((pin) => pin.srcs))];
    if (srcs.length > 0) {
      overlay.__sdPinnedSrcs = srcs;
    } else {
      delete overlay.__sdPinnedSrcs;
    }
  }

  protected releasePins(): void {
    for (const pin of [...this._pins]) {
      pin.release();
    }
  }

  protected latePicturesIn(beat: number | undefined, ops: IMessage[], plan: Map<IMessage, WriteDecision>): Set<string> {
    const late = new Set<string>();
    if (beat === undefined || ops.some((op) => BeginReconcileMessage.type.isNotification(op as NotificationMessage))) {
      return late;
    }
    for (const picture of pictureKeys(ops.filter((op) => plan.get(op) !== "skip" && plan.get(op) !== "same"))) {
      for (const pin of this._pins) {
        if (pin.beat === beat && pin.late.delete(picture)) {
          late.add(picture);
        }
      }
    }
    return late;
  }

  protected paintBitmap(src: string, box: BitmapBox): BitmapPaint {
    const cache = this.app.assets?.cache ?? this.app.assetCache;
    return new BitmapPaint(this.app.overlay!.ownerDocument, src, box, {
      isResident: (key) => cache?.isResident(key) === true,
      whenLoaded: (key) => cache?.whenLoaded(key) ?? Promise.resolve(),
    });
  }

  protected bitmapBox(targets: readonly HTMLElement[], reach: { zoom: number; scale: number }): BitmapBox {
    const overlay = this.app.overlay!;
    const view = overlay.ownerDocument.defaultView;
    const holders = targets
      .flatMap((target) => this.pictureTargets(this.peekElement((target as HTMLElement & { __sdId?: string }).__sdId ?? "") ?? target))
      .flatMap(({ els }) => els);
    const sized = holders
      .map((holder) => ({ holder, rect: holder.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
      .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0];
    const { width, height } = sized?.rect ?? overlay.getBoundingClientRect();
    const picture = sized?.holder.querySelector("[image]") ?? undefined;
    const fit = picture && view?.getComputedStyle(picture).backgroundSize;
    const grow = reach.zoom * reach.scale;
    return { width: Math.ceil(width * grow), height: Math.ceil(height * grow), fit: fit && !fit.includes(",") ? fit : "cover" };
  }

  protected mountAhead(picture: DrawAheadPicture): AheadDrawing[] {
    const srcs = bitmapsIn(picture.content);
    const box = srcs.length > 0 ? this.bitmapBox(this.batchPage()?.targets(picture.target) ?? [], picture) : undefined;
    const bitmaps = box ? srcs.map((src) => this.paintBitmap(src, box)) : [];
    const slots = this.kindsOf(this.stagedSlots(picture.target, undefined, this.batchPage()), "ahead", picture.target);
    const staged = this.stageLayers(picture.content, slots, { zoom: picture.zoom, scale: picture.scale }, { forecast: picture.distance, quiet: true });
    const layers = staged.map(({ layer }) => layer);
    const canvases = staged.filter(({ painted }) => painted).map(({ layer }) => layer);
    const frames = canvases.length > 0 ? [framePaint(this.app.overlay!.ownerDocument, canvases)] : [];
    return [...layers, ...bitmaps, ...frames];
  }

  protected _veil?: { lift: () => void; overdue: () => void; late: (pictures: ReadonlySet<string>) => void; drop: () => void };

  protected liftVeil() {
    this._veil?.lift();
  }

  protected veilMade(params: BatchElementsParams, before: WeakSet<Element>) {
    const overlay = this.app.overlay;
    const layers = overlay ? (this.morphs?.undrawnWithin(overlay) ?? []) : [];
    const roots: HTMLElement[] = [];
    for (const layer of layers) {
      let root: HTMLElement | undefined;
      for (let el: HTMLElement | null = layer.span; el && el !== overlay; el = el.parentElement) {
        if (!before.has(el)) {
          root = el;
        }
      }
      if (!root || roots.some((other) => other.contains(root!))) {
        continue;
      }
      const kept = roots.filter((other) => !root!.contains(other));
      roots.splice(0, roots.length, ...kept, root);
    }
    if (roots.length === 0) {
      this._batchMarks.ready(params);
      this._batchMarks.fired(params);
      return;
    }
    const veiled = roots.map((el) => ({ el, value: el.style.getPropertyValue("visibility"), priority: el.style.getPropertyPriority("visibility") }));
    for (const { el } of veiled) {
      el.style.setProperty("visibility", "hidden", "important");
    }
    const waiting = layers.filter((layer) => roots.some((root) => root.contains(layer.span)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lateTimer: ReturnType<typeof setTimeout> | undefined;
    const veil = {
      drop: () => {
        clearTimeout(timer);
        clearTimeout(lateTimer);
      },
      lift: () => {
        if (this._veil !== veil) {
          return;
        }
        this._veil = undefined;
        clearTimeout(timer);
        clearTimeout(lateTimer);
        for (const { el, value, priority } of veiled) {
          if (value) {
            el.style.setProperty("visibility", value, priority);
          } else {
            el.style.removeProperty("visibility");
          }
        }
        this._batchMarks.ready(params);
        this._batchMarks.fired(params);
        this.drainWaiting();
      },
      overdue: () => {
        for (const layer of waiting) {
          if (!layer.drawn) {
            layer.overdue();
          }
        }
        veil.lift();
      },
      late: (pictures: ReadonlySet<string>) => {
        clearTimeout(lateTimer);
        lateTimer = setTimeout(() => {
          lateTimer = undefined;
          if (this._veil !== veil) {
            return;
          }
          for (const layer of waiting) {
            const picture = pictureOf(layer);
            if (!layer.drawn && picture !== undefined && pictures.has(picture)) {
              layer.overdue();
            }
          }
          if (waiting.every((layer) => layer.drawn)) {
            veil.lift();
          }
        }, LATE_GRACE_MS);
      },
    };
    this._veil = veil;
    void Promise.all(waiting.map((layer) => layer.whenDrawn())).then(() => veil.lift());
    const seconds = this.drawSeconds();
    if (seconds > 0) {
      timer = setTimeout(() => veil.overdue(), seconds * 1000);
    }
  }

  protected dueAt(pending: PendingBatch, now: number): number {
    return pending.at + this.lag(now) - pending.lag;
  }

  protected scheduleCommit() {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    const pending = overlay?.__sdBatch;
    if (!pending || pending.owner !== this) {
      return;
    }
    clearTimeout(pending.timer);
    pending.timer = undefined;
    if (pending.drawing || pending.leaving || this._queue.holdsPending()) {
      return;
    }
    const now = this.documentNow();
    const due = this.dueAt(pending, now);
    if (due - now <= 0) {
      this.flushPendingBatch();
      return;
    }
    if (this._heldAt == null) {
      this._wordStarts.foresee(pending.params, pending.ops, pending.plan, this.lag(now) - pending.lag);
      pending.timer = setTimeout(() => pending.owner.commitWhenDue(pending), Math.max(0, due - this.preciseNow(now)));
    }
  }

  protected preciseNow(now: number): number {
    const doc = this.app.overlay?.ownerDocument;
    return presentTime(now, doc?.timeline, (doc?.defaultView ?? null) as (Window & typeof globalThis) | null);
  }

  protected presentNow(): number {
    return this.preciseNow(this.documentNow());
  }

  protected _inFrame = false;

  protected inFrame(run: () => void, framed = true) {
    this._inFrame = framed;
    try {
      run();
    } finally {
      this._inFrame = false;
    }
  }

  protected commitWhenDue(pending: PendingBatch) {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    if (overlay?.__sdBatch !== pending || this._heldAt != null || pending.drawing || pending.leaving) {
      return;
    }
    const view = overlay.ownerDocument.defaultView;
    const now = this.documentNow();
    if (view?.requestAnimationFrame && !this.passesUnseen() && now < this.dueAt(pending, now)) {
      onPageFrame(overlay.ownerDocument, (framed) => pending.owner.inFrame(() => pending.owner.commitWhenDue(pending), framed));
      return;
    }
    this.flushPendingBatch();
  }

  protected flushPendingBatch(force = false) {
    if (force) {
      this._unfired.fire();
    }
    this.applyPendingBatch(force);
    if (!force || this._applying > 0) {
      this.drainWaiting();
      return;
    }
    this._veil?.overdue();
    this.applyPendingBatch(true);
    this._queue.endSwapWait();
    for (let next = this._waitingBatches.shift(); next; next = this._waitingBatches.shift()) {
      if (next.direct) {
        this.runDirect(next.direct);
      } else {
        this.processBatch(next, true);
      }
    }
  }

  protected applyPendingBatch(force: boolean) {
    const overlay = this.app.overlay as OverlayWithBatch | undefined;
    const pending = overlay?.__sdBatch;
    if (!overlay || !pending) {
      return;
    }
    overlay.__sdBatch = undefined;
    clearTimeout(pending.timer);
    clearTimeout(pending.drawTimer);
    clearTimeout(pending.lateTimer);
    this.overdueLater(pending.later, pending.drawing ?? []);
    this.noteLate(pending.later);
    pending.drawing = undefined;
    if (pending.leaving) {
      pending.leaving = false;
      this._leaveCheck = undefined;
    }
    shiftBatch(pending.params, pending.ops, this.lag() - pending.lag);
    this.applyBatch(pending.params, pending.ops, pending.plan, pending.veil, force || pending.params.swap === true);
    this.pinLater(pending.later, pending.params.beat);
    this.releasePinsOutside(pending.params.beat);
    if (pending.late) {
      this._veil?.late(pending.late);
    }
  }

  protected applyShowing(params: ShowingParams) {
    const overlay = this.app.overlay as OverlayWithShowing | undefined;
    if (!overlay) {
      return;
    }
    this.markShowing(overlay, params);
    this.syncSlicedPictures();
  }

  protected markShowing(overlay: OverlayWithShowing, params: ShowingParams) {
    const counts = params.reset || !overlay.__sdShowing ? new Map<string, number>() : overlay.__sdShowing;
    overlay.__sdShowing = counts;
    for (const [attribute, mark] of showingMarks(counts, params)) {
      if (mark) {
        overlay.setAttribute(attribute, mark);
      } else {
        overlay.removeAttribute(attribute);
      }
    }
  }

  protected waitToCommit(
    params: BatchElementsParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    now: number,
  ): number {
    if (params.time == null) {
      return 0;
    }
    const shown = this.getDisplayTime(params.time);
    const painted = this.documentNow();
    const missed = this._heldAt != null ? 0 : this.preciseNow(painted) - painted;
    if (!Number.isFinite(now) || shown == null || this.passesUnseen() || shown - now - missed > COMMIT_WAIT_LIMIT_MS) {
      return 0;
    }
    let first = ops.some((op) => StartWordsMessage.type.isRequest(op as RequestMessage) || (op as RequestMessage<string, WriteImageParams>).params?.startsWithLine)
      ? 0
      : undefined;
    for (const op of ops) {
      const msg = op as RequestMessage;
      if (!WriteTextMessage.type.isRequest(msg)) {
        continue;
      }
      const decision = plan.get(op);
      const write = msg.params;
      const releases = decision === "same" && this.releasesHeld(write);
      if (write.held || write.instructions.length === 0 || (decision !== "write" && decision !== "rebuild" && !releases)) {
        continue;
      }
      if (releases && write.instant) {
        first = 0;
        continue;
      }
      for (const instruction of write.instructions.slice(write.shown ?? 0)) {
        if (instruction.text != null && !/\S/.test(instruction.text)) {
          continue;
        }
        const after = instruction.after ?? 0;
        first = first == null ? after : Math.min(first, after);
      }
    }
    const wait = shown + (first ?? 0) * 1000 - now;
    return wait >= 1 ? wait : 0;
  }

  protected releasesHeld(write: WriteTextParams): boolean {
    return this.writeTargets(write.target, write.elements).some((el) => (el as any).__sdHeldReveal);
  }

  protected measureLayouts(params: BatchElementsParams, ops: IMessage[]) {
    const overlay = this.app.overlay;
    if (!overlay || params.time == null || params.settled) {
      if (params.settled || !keepsLayoutMotion(ops)) {
        this._layoutMotion.settle();
      }
      return undefined;
    }
    let written: string[] | undefined;
    const writtenOps = () => (written ??= ops.map((op) => JSON.stringify((op as { params?: unknown }).params ?? null)));
    let names: boolean | undefined;
    const incoming = () => (names ??= writtenOps().some((text) => namesLayoutTransition(text)));
    let styles: boolean | undefined;
    const styling = () => {
      if (styles === undefined) {
        const classes = layoutRuleClasses(overlay);
        styles = incoming() || writtenOps().some((text) => classes.some((name) => text.includes(name)));
      }
      return styles;
    };
    const origins = originIds(ops).map((id) => this.peekElement(id));
    return this._layoutMotion.measure(
      overlay,
      styling,
      (el) => el.closest(`[${STREAM_RESERVED_ATTRIBUTE}]`) != null || this.staged(el) || (this._leaving.has(el) && !this._leaving.still(el) && !origins.some((origin) => origin && el.contains(origin))),
      this.layoutChangesOf(params, ops, incoming),
    );
  }

  protected layoutChangesOf(
    params: BatchElementsParams,
    ops: IMessage[],
    incoming: () => boolean,
  ): LayoutChanges | undefined {
    const overlay = this.app.overlay as OverlayWithShowing | undefined;
    const changed = new Set<Element>();
    const add = (el: Element | null | undefined) => {
      if (el) {
        changed.add(el);
      }
    };
    const made = new Set<string>();
    const peek = (id: string | null | undefined) => (id && made.has(id) ? undefined : this.peekElement(id));
    const points = new Map<Element, Element | null>();
    const insert = (parent: Element, at: Element | null) => add(at ?? parent.lastElementChild ?? parent);
    let showing = overlay?.__sdShowing;
    const sheets = (el: Element | null | undefined) =>
      el != null && (el.tagName === "STYLE" || el.querySelector("style") != null);
    for (const op of ops) {
      const msg = op as RequestMessage;
      const p = (msg.params ?? {}) as any;
      if (WriteTextMessage.type.isRequest(msg) || WriteImageMessage.type.isRequest(msg)) {
        (p.elements ? (p.elements as string[]).map((id) => peek(id)) : this.findTargetElements(p.target)).forEach(add);
      } else if (UpdateElementMessage.type.isRequest(msg)) {
        if (
          p.content != undefined ||
          p.attributes != undefined ||
          Object.keys(p.style ?? {}).some((key) => !PAINT_ONLY_STYLES.has(key))
        ) {
          const element = peek(p.element);
          if (element?.tagName === "STYLE" || (p.content != undefined && sheets(element))) {
            return undefined;
          }
          add(element);
        }
      } else if (CreateElementMessage.type.isRequest(msg)) {
        const existing = p.element ? this._elements.get(p.element) : undefined;
        const type = String(p.type).toLowerCase();
        if (type === "style" || existing?.tagName === "STYLE" || (existing && existing.tagName.toLowerCase() !== type && sheets(existing))) {
          return undefined;
        }
        add(existing);
        if (p.element && !existing) {
          made.add(p.element);
        }
        const parent = peek(p.parent);
        if (parent) {
          const at = p.before
            ? (peek(p.before) ?? null)
            : points.has(parent)
              ? points.get(parent)!
              : (this._placeCursor.get(parent)?.nextElementSibling ?? (this._placeCursor.has(parent) ? null : parent.firstElementChild));
          const placed = existing?.parentElement === parent && (p.before ? existing.nextElementSibling === at : existing === at);
          if (!placed) {
            insert(parent, at);
            points.set(parent, at);
          } else {
            points.set(parent, existing!.nextElementSibling);
          }
        }
      } else if (DestroyElementMessage.type.isRequest(msg)) {
        const element = peek(p.element);
        if (sheets(element)) {
          return undefined;
        }
        add(element);
      } else if (MoveElementMessage.type.isRequest(msg)) {
        const element = peek(p.element);
        add(element);
        if (element?.parentElement) {
          insert(element.parentElement, p.before ? (peek(p.before) ?? null) : null);
        }
      } else if (AnimateElementsMessage.type.isRequest(msg) || PresenceElementsMessage.type.isRequest(msg) || StyleBendsMessage.type.isRequest(msg)) {
        for (const each of p.effects ?? p.choices ?? []) {
          add(peek(each.element));
        }
      } else if (ShowingMessage.type.isNotification(op as NotificationMessage)) {
        const shown = (op as NotificationMessage).params as ShowingParams;
        showing = new Map(shown.reset ? [] : (showing ?? []));
        if (overlay && showingMarks(showing, shown).some(([attribute, value]) => overlay.getAttribute(attribute) !== value)) {
          add(overlay);
        }
      } else if (msg.method.startsWith("ui/") && !LAYOUT_NEUTRAL_METHODS.has(msg.method)) {
        return undefined;
      }
    }
    for (const el of this._clearing) {
      if (sheets(el)) {
        return undefined;
      }
      add(el);
    }
    for (const el of this.stagedSwap?.params === params ? this.stagedSwap.roots.keys() : []) {
      const parent = el.parentElement;
      let next = el.nextElementSibling;
      while (next && this.staged(next)) {
        next = next.nextElementSibling;
      }
      let last = parent?.lastElementChild ?? null;
      while (last && this.staged(last)) {
        last = last.previousElementSibling;
      }
      add(el);
      add(next ?? last ?? parent);
    }
    if (params.sweep && this._passBegun) {
      for (const id of this._staleIds) {
        const element = peek(id);
        if (sheets(element)) {
          return undefined;
        }
        add(element);
      }
      this._staleImageTargets.forEach(add);
      this._staleTextTargets.forEach(add);
    }
    return incoming() ? undefined : { changed };
  }

  protected applyBatch(
    params: BatchElementsParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    veil = false,
    now = false,
  ) {
    this._unfired.fire();
    const overlay = this.app.overlay;
    const staged = this.stagedSwap?.params === params;
    const before =
      veil && overlay
        ? new WeakSet<Element>(Array.from(overlay.querySelectorAll("*")).filter((el) => !staged || !this.withinStaged(el)))
        : undefined;
    const gated = !before;
    if (gated) {
      this._hold.gate();
      this.morphs?.gate();
    }
    let moves = false;
    this._applying += 1;
    try {
      moves = this.applyBatchOps(params, ops, plan);
      if (params.swap && this._leaveCut) {
        this._leaveCut = false;
        this._layoutMotion.settle();
        this._presence.settleAll();
        moves = false;
      }
    } finally {
      this._applying -= 1;
      if (gated) {
        this._unfired.arm(params, now || !moves);
      } else if (!before) {
        this._batchMarks.fired(params);
      }
    }
    if (before) {
      this.veilMade(params, before);
    }
    this._unfired.tell(this._wordStarts.start(params, !this._unfired.pending));
  }

  protected _unfired = new PreparedStart<BatchElementsParams>({
    hold: this._hold,
    morphs: () => this.morphs,
    swaps: this._swaps,
    root: () => this.app.overlay ?? undefined,
    now: () => this.documentNow(),
    preciseNow: (now) => this.preciseNow(now),
    lag: (now) => this.lag(now),
    paused: () => this._heldAt != null,
    framed: () => this._inFrame,
    inFrame: (run) => this.inFrame(run),
    posed: () => [this._layoutMotion, this._leaving].forEach((moved) => moved.posed()),
    marks: this._batchMarks,
    drain: () => this.drainWaiting(),
  });

  protected _batchOps: readonly IMessage[] = [];

  protected showSettledHolder(write: RequestMessage<string, WriteImageParams>): void {
    const id = write.params.elements?.[0];
    const holder = id ? this.peekElement(id) : undefined;
    if (holder) {
      this.showHolder(holder);
    }
  }

  protected showHolder(holder: HTMLElement): void {
    if (holder.style.display === "none") {
      this.updateStyle(holder, { display: null });
    }
  }

  protected applyBatchOps(params: BatchElementsParams, ops: IMessage[], plan: Map<IMessage, WriteDecision>): boolean {
    this._batchOps = ops;
    try {
      return this.applyBatchOpsNow(params, ops, plan);
    } finally {
      this._batchOps = [];
    }
  }

  protected applyBatchOpsNow(params: BatchElementsParams, ops: IMessage[], plan: Map<IMessage, WriteDecision>): boolean {
    this.showRedraws();
    this._leaving.take(ops);
    const layouts = this.measureLayouts(params, ops);
    this._leaving.pin();
    let revealed = this.revealStaged(params);
    for (const op of ops) {
      if (revealed && this.presentsWithin(op, revealed.roots)) {
        this.restage(revealed);
        revealed = undefined;
      }
      const decision = plan.get(op);
      if (decision !== "skip") {
        this.applyBatchMessage(op, decision);
        if (this._styleBends.chose(op)) {
          this.showSettledHolder(op as RequestMessage<string, WriteImageParams>);
        }
      }
    }
    if (revealed) {
      this.restage(revealed);
    }
    this._batchApplied = true;
    this.settleClears();
    if (params.sweep && this._passBegun) {
      this._passBegun = false;
      this.sweepReconcile();
    }
    if (params.settled && this.app.overlay) {
      finishTransitions([this.app.overlay]);
    }
    this._styleBends.run();
    this.refitAdopted();
    this.holdFollowedPlaces();
    const starts = this.startsOf(ops, layouts);
    this._leaving.exclude(layouts);
    this._leaving.pinResized();
    const moves = this._layoutMotion.play(layouts, starts);
    this._leaving.follow();
    return moves;
  }

  protected _lifting = false;

  protected lifting<T>(ops: readonly IMessage[], apply: () => T): T {
    if (this._applying > 0 || this._lifting) {
      return apply();
    }
    this._lifting = true;
    try {
      this._leaving.take(ops);
      this._leaving.pin();
      const applied = apply();
      this._leaving.follow();
      return applied;
    } finally {
      this._lifting = false;
    }
  }

  protected startsOf(
    ops: IMessage[],
    boxes: Map<HTMLElement, LayoutBox> | undefined,
  ): Map<HTMLElement, LayoutStart> {
    const starts = new Map<HTMLElement, LayoutStart>();
    for (const op of ops) {
      const msg = op as RequestMessage;
      if (!UpdateElementMessage.type.isRequest(msg) && !CreateElementMessage.type.isRequest(msg)) {
        continue;
      }
      const p = (msg.params ?? {}) as { element?: string; attributes?: Record<string, string | null> };
      const el = p.element ? this.peekElement(p.element) : undefined;
      if (!el) {
        continue;
      }
      if (marksOrigin(msg)) {
        this._originBoxes.set(el, boxes?.get(el) ?? null);
      }
      const origin = p.attributes?.[STREAM_FROM_ATTRIBUTE];
      const from = origin ? this.peekElement(origin) : undefined;
      if (!from || from === el || el.getAttribute(STREAM_FROM_ATTRIBUTE) !== origin) {
        continue;
      }
      const held = this._originBoxes.get(from);
      const box = held === undefined ? boxes?.get(from) : held;
      if (box) {
        starts.set(el, { box, origin: from });
      }
    }
    return starts;
  }

  protected applyBatchMessage(message: IMessage, decision?: WriteDecision) {
    const outer = this._applyingReceived;
    this._applyingReceived = true;
    try {
      if ("id" in message) {
        const request = message as RequestMessage;
        this._decision = decision;
        let done: Promise<unknown>;
        try {
          done = this.onReceiveRequest(request);
        } finally {
          this._decision = undefined;
        }
        this.settleRequest(request, done);
      } else {
        this.onReceiveNotification(message as NotificationMessage);
      }
    } finally {
      this._applyingReceived = outer;
    }
  }

  protected settleRequest(request: RequestMessage, done: Promise<unknown>) {
    if (answeredInBatch(request)) {
      this.app.answer(request, done);
    } else {
      done.catch((error) => {
        console.error(`${request.method} failed in a batch`, error);
      });
    }
  }

  protected applyDocumentTheme(colorScheme: Parameters<ColorSchemeHost["configure"]>[0]) {
    const overlay = this.app.overlay;
    if (overlay) {
      ColorSchemeHost.for(overlay).configure(colorScheme);
    }
  }

  protected observeScaleHost() {
    const host = this.app.overlay?.parentElement ?? undefined;
    if (host === this._scaleHost) {
      return;
    }
    this._scaleObserver?.disconnect();
    this._scaleObserver = undefined;
    this._scaleHost = host;
    if (host && typeof ResizeObserver !== "undefined") {
      this._scaleObserver = new ResizeObserver(() => {
        this.applyUIScale();
      });
      this._scaleObserver.observe(host);
    }
  }

  protected scalingConfigOf(params: {
    scale_with_screen_size?: boolean;
    reference_resolution?: UIReferenceResolution;
    screen_match_mode?: ScreenMatchMode;
    match?: number;
  }): UIScalingConfig {
    return {
      scale_with_screen_size: params.scale_with_screen_size ?? true,
      reference_resolution: params.reference_resolution ?? DEFAULT_REFERENCE_RESOLUTION,
      screen_match_mode: params.screen_match_mode ?? "match",
      match: params.match ?? 1,
    };
  }

  protected resolveUIScale(
    host: HTMLElement | null,
    config: UIScalingConfig | undefined,
  ): { width: number; height: number; scale: number; scaled: boolean } {
    const width = host?.clientWidth ?? 0;
    const height = host?.clientHeight ?? 0;
    const scale = config ? computeUIScale(width, height, config) : 1;
    const scaled =
      width > 0 &&
      height > 0 &&
      scale > 0 &&
      Number.isFinite(scale) &&
      Math.abs(scale - 1) >= 1e-9;
    return { width, height, scale, scaled };
  }

  protected applyResolvedScaleStyles(
    target: HTMLElement,
    resolved: { width: number; height: number; scale: number; scaled: boolean },
  ): boolean {
    if (resolved.scaled) {
      const logicalWidth = `${resolved.width / resolved.scale}px`;
      const logicalHeight = `${resolved.height / resolved.scale}px`;
      const transform = `scale(${resolved.scale})`;
      const origin = target.style.transformOrigin;
      const originSet = origin === "0 0" || origin === "0px 0px";
      const changed =
        target.style.width !== logicalWidth ||
        target.style.height !== logicalHeight ||
        target.style.transform !== transform ||
        !originSet;
      if (changed) {
        target.style.width = logicalWidth;
        target.style.height = logicalHeight;
        target.style.transform = transform;
        target.style.transformOrigin = "0 0";
      }
      return changed;
    }
    const changed =
      target.style.width !== "" ||
      target.style.height !== "" ||
      target.style.transform !== "" ||
      target.style.transformOrigin !== "";
    if (changed) {
      target.style.width = "";
      target.style.height = "";
      target.style.transform = "";
      target.style.transformOrigin = "";
    }
    return changed;
  }

  protected applyScaleStyles(
    target: HTMLElement,
    host: HTMLElement | null,
    config: UIScalingConfig | undefined,
  ): boolean {
    return this.applyResolvedScaleStyles(target, this.resolveUIScale(host, config));
  }

  protected applyUIScale() {
    const overlay = this.app.overlay as (HTMLElement & { __sdScaleOwner?: UIManager }) | undefined;
    if (!overlay) {
      return;
    }
    const resolved = this.resolveUIScale(overlay.parentElement, this._scaling);
    if (resolved.scaled) {
      overlay.__sdScaleOwner = this;
      if (this.applyResolvedScaleStyles(overlay, resolved)) {
        this.morphs?.requestRelayout();
      }
      return;
    }
    if (overlay.__sdScaleOwner && overlay.__sdScaleOwner !== this) {
      return;
    }
    if (overlay.__sdScaleOwner === this) {
      delete overlay.__sdScaleOwner;
    }
    if (this.applyResolvedScaleStyles(overlay, resolved)) {
      this.morphs?.requestRelayout();
    }
  }

  protected writeContent(el: HTMLElement, content: Parameters<typeof getElementContent>[0], breakpoints: Record<string, number>) {
    el.textContent = getElementContent(content, { breakpoints, scope: styleScopeOf(content), theme: this._theme });
  }

  protected animating(el: Element): boolean {
    return el.getAnimations?.().some((animation) => (animation.playState === "running" && animation.playbackRate !== 0) || animation.pending || this._hold.restartsAt(animation) !== undefined) ?? false;
  }

  protected planBatch(ops: IMessage[]): Map<IMessage, WriteDecision> {
    const plan = new Map<IMessage, WriteDecision>();
    const overlay = this.app.overlay;
    const revs = new Map<Element, number>();
    const rev = (el: Element): number => revs.get(el) ?? (el as any).__sdRev ?? 0;
    const leafRevs = new Map<Element, number>();
    const leafRev = (el: Element): number => leafRevs.get(el) ?? (el as any).__sdLeafRev ?? 0;
    const revOf = (kind: WriteKind, el: Element): number =>
      kind === WriteTextMessage.type ? leafRev(el) : rev(el);
    const states = new Map<HTMLElement, HeldState>();
    const state = (el: HTMLElement): HeldState => {
      let s = states.get(el);
      if (!s && making.has(el)) {
        s = { leaves: making.get(el)!.leaves, empty: true };
        states.set(el, s);
      }
      if (!s) {
        const leaves = [
          ...this.getContentElements(el, "text"),
          ...this.getContentElements(el, "stroke"),
        ];
        const a = el as any;
        s = {
          txt: a.__sdTxt,
          txtFx: a.__sdTxtFx,
          txtRev: a.__sdTxtRev,
          all: a.__sdAll,
          allRev: a.__sdAllRev,
          img: a.__sdImg,
          imgRev: a.__sdImgRev,
          leaves: leaves.length > 0,
          empty: leaves.length > 0 && leaves.every((l) => !l.hasChildNodes()),
        };
        states.set(el, s);
      }
      return s;
    };
    const gone = new Set<Element>();
    const remove = (node: Element | null | undefined) => {
      if (node) {
        gone.add(node);
        node.querySelectorAll("*").forEach((d) => gone.add(d));
      }
    };
    type Made = {
      key: HTMLElement;
      parent?: Made;
      anchor: Element | null | undefined;
      leaves: boolean;
    };
    const made = new Map<string, Made>();
    const making = new Map<HTMLElement, Made>();
    const make = (id: string, parent: Made | undefined, anchor: Element | null | undefined) => {
      const m: Made = { key: {} as HTMLElement, parent, anchor, leaves: false };
      made.set(id, m);
      making.set(m.key, m);
      return m;
    };
    const reshaped = new Set<Element>();
    const classes = new Map<Element, string>();
    const isLeaf = (el: Element) => isTextLeafName(classes.get(el) ?? el.className);
    const bump = (touch: Touch) => {
      let n = touch[0];
      if (n && touch[1]) {
        reshaped.add(n);
      }
      for (const owner of touchedLeafOwners(touch, overlay, isLeaf)) {
        leafRevs.set(owner, leafRev(owner) + 1);
      }
      for (; n && n !== overlay; n = n.parentElement) {
        revs.set(n, rev(n) + 1);
      }
    };
    const bumpMade = (m: Made | undefined, anchor?: Element | null) => {
      let last: Made | undefined;
      if (m) {
        reshaped.add(m.key);
      }
      for (let n = m; n; n = n.parent) {
        revs.set(n.key, rev(n.key) + 1);
        leafRevs.set(n.key, leafRev(n.key) + 1);
        last = n;
      }
      bump([last ? last.anchor : anchor, true]);
    };
    const leafless = (el: HTMLElement) => !state(el).leaves && !reshaped.has(el);
    const leafMade = (name: string, m: Made | undefined, el: Element | null | undefined) => {
      if (!/(^|\s)(text|stroke)(\s|$)/.test(name ?? "")) {
        return;
      }
      if (m) {
        m.leaves = true;
        const st = states.get(m.key);
        if (st) {
          st.leaves = true;
        }
      } else if (el && el !== overlay) {
        const st = state(el as HTMLElement);
        if (!st.leaves) {
          st.leaves = true;
          st.empty = true;
        }
      }
    };
    const cursor = new Map<Element, Element | null>(this._placeCursor);
    const targets = (p: WriteParams): HTMLElement[] | undefined => {
      const els = p.elements
        ? p.elements.map(
            (id) => made.get(id)?.key ?? this._elements.get(id) ?? this.getElement(id),
          )
        : this.findTargetElements(p.target);
      return els.length > 0 &&
        els.every((el) => el && el !== overlay && (making.has(el) || !gone.has(el)))
        ? (els as HTMLElement[])
        : undefined;
    };
    const waiting: {
      clears: IMessage[];
      kind: WriteKind;
      els: HTMLElement[];
      at: Map<HTMLElement, { rev: number; held: HeldState }>;
    }[] = [];
    const applyClear = (w: (typeof waiting)[number]) => {
      for (const clear of w.clears) {
        plan.set(clear, "write");
      }
      for (const el of w.els) {
        const s = state(el);
        const at = w.at.get(el)!.rev;
        if (w.kind === WriteTextMessage.type) {
          s.txt = "[]";
          s.txtFx = "";
          s.txtRev = at;
          s.all = [];
          s.allRev = at;
          s.empty = s.leaves && revOf(w.kind, el) === at;
        } else {
          s.img = "[]";
          s.imgRev = at;
        }
      }
    };
    const join = (kind: WriteKind, els: HTMLElement[]) => {
      const [into, ...rest] = waiting.filter(
        (w) => w.kind === kind && w.els.some((el) => els.includes(el)),
      );
      for (const w of rest) {
        waiting.splice(waiting.indexOf(w), 1);
        into!.clears.push(...w.clears);
        for (const el of w.els) {
          if (!into!.at.has(el)) {
            into!.els.push(el);
            into!.at.set(el, w.at.get(el)!);
          }
        }
      }
      return into;
    };
    let passOpen = this._passBegun;
    let passInBatch = false;
    const passTouched = new Set<HTMLElement>();
    const stale = (el: HTMLElement) =>
      !making.has(el) &&
      (passInBatch ? state(el).txt !== undefined : this._staleTextTargets.has(el));
    for (const op of ops) {
      if (BeginReconcileMessage.type.isNotification(op as NotificationMessage)) {
        if (!(op as NotificationMessage<string, { content?: boolean }>).params?.content) {
          cursor.clear();
        }
        passOpen = true;
        passInBatch = true;
        passTouched.clear();
        continue;
      }
      const msg = op as RequestMessage;
      const kind: WriteKind | undefined = WriteTextMessage.type.isRequest(msg)
        ? WriteTextMessage.type
        : WriteImageMessage.type.isRequest(msg)
          ? WriteImageMessage.type
          : undefined;
      if (!kind) {
        const params = msg.params as any;
        if (CreateElementMessage.type.isRequest(msg)) {
          const inMade = made.get(params.parent);
          const parent = inMade ? undefined : this.getElement(params.parent);
          const existing =
            params.element && !made.has(params.element)
              ? this.getElement(params.element)
              : undefined;
          if (inMade) {
            if (params.element) {
              make(params.element, inMade, inMade.anchor);
            }
            bumpMade(inMade);
            leafMade(params.name, inMade, undefined);
          } else if (!existing || gone.has(existing) || made.has(params.element)) {
            if (params.element) {
              make(params.element, undefined, parent);
            }
            bump([parent, true]);
            leafMade(params.name, undefined, parent);
          } else {
            for (const touch of this.createTouches(params, cursor, isLeaf)) {
              bump(touch);
            }
            if (existing.tagName.toLowerCase() !== params.type.toLowerCase()) {
              remove(existing);
              make(params.element, undefined, parent);
            } else if ((existing as any).__sdCreate !== createSignature(this._themeKey, params)) {
              classes.set(existing, params.name || "");
            }
            leafMade(params.name, undefined, parent);
          }
          if (parent) {
            cursor.set(parent, existing && !gone.has(existing) ? existing : null);
          }
          continue;
        }
        const m = made.get(params.element);
        if (m) {
          if (UpdateElementMessage.type.isRequest(msg) && params.content != undefined) {
            bumpMade(m);
          }
          if (
            !UpdateElementMessage.type.isRequest(msg) ||
            params.style != undefined ||
            params.attributes != undefined
          ) {
            bumpMade(m.parent, m.anchor);
          }
          if (DestroyElementMessage.type.isRequest(msg)) {
            for (const [id, n] of [...made]) {
              for (let a: Made | undefined = n; a; a = a.parent) {
                if (a === m) {
                  made.delete(id);
                  break;
                }
              }
            }
          }
          continue;
        }
        const el = this.getElement(params.element);
        for (const touch of this.touchesOf(msg, cursor, isLeaf)) {
          bump(touch);
        }
        if (
          el &&
          UpdateElementMessage.type.isRequest(msg) &&
          params.attributes != null &&
          "class" in params.attributes
        ) {
          classes.set(el, params.attributes.class ?? "");
        }
        if (DestroyElementMessage.type.isRequest(msg)) {
          remove(el);
        }
        continue;
      }
      const p = msg.params as WriteParams;
      const els = targets(p);
      const sig =
        kind === WriteTextMessage.type
          ? JSON.stringify(p.instructions)
          : imageSignature(p.instructions, (p as WriteImageParams).travels);
      const fxSig =
        kind === WriteTextMessage.type && p.textEffects
          ? JSON.stringify(p.textEffects)
          : "";
      if (kind === WriteTextMessage.type && els) {
        const replaced = els.filter(
          (el) =>
            state(el).txt === undefined ||
            state(el).txt === "[]" ||
            (passOpen && !passTouched.has(el) && stale(el)),
        );
        if (passOpen) {
          for (const el of els) {
            passTouched.add(el);
          }
        }
        if (replaced.length > 0 && p.instructions.length > 0) {
          waiting.push({
            clears: [],
            kind,
            els: replaced,
            at: new Map(replaced.map((el) => [el, { rev: revOf(kind, el), held: { ...state(el) } }])),
          });
        }
      }
      const w = els ? join(kind, els) : undefined;
      if (w && els && p.instructions.length === 0) {
        w.clears.push(op);
        for (const el of els) {
          if (!w.at.has(el)) {
            w.els.push(el);
            w.at.set(el, { rev: revOf(kind, el), held: { ...state(el) } });
          }
        }
        plan.set(op, "skip");
        continue;
      }
      if (w && els) {
        const same = sameElements(w.els, els);
        waiting.splice(waiting.indexOf(w), 1);
        const shows =
          kind === WriteTextMessage.type ||
          (p.instructions as { control?: string; content?: unknown }[]).some(
            (e) => e.control === "show" && e.content != null,
          );
        const types = kind === WriteTextMessage.type && !this.app.previewing && typesLetters(p);
        const undone =
          same &&
          p.instructions.length > 0 &&
          shows &&
          els.every((el) => {
            const at = w.at.get(el)!;
            const h = at.held;
            if (kind === WriteTextMessage.type && leafless(el)) {
              return (
                h.txt === sig &&
                (h.txtFx ?? "") === fxSig &&
                JSON.stringify(h.all) === sig
              );
            }
            return (
              (!types || (passOpen && this._textWritten.has(el))) &&
              revOf(kind, el) === at.rev &&
              (kind === WriteTextMessage.type
                ? h.txt === sig &&
                  (h.txtFx ?? "") === fxSig &&
                  JSON.stringify(h.all) === sig &&
                  h.allRev === at.rev
                : h.img === sig && h.imgRev === at.rev)
            );
          });
        const kept =
          !undone &&
          same &&
          kind === WriteImageMessage.type &&
          shows &&
          els.every((el) => {
            const at = w.at.get(el)!;
            return (
              !making.has(el) &&
              rev(el) === at.rev &&
              at.held.img === (el as any).__sdImg &&
              (p.instructions as WriteImageInstruction[]).every(
                (instruction) => !instruction.content || !!this.keptPictures(instruction, this.pictureTargets(el)),
              )
            );
          });
        if (undone || kept) {
          for (const clear of w.clears) {
            plan.set(clear, "skip");
          }
        }
        if (undone) {
          plan.set(op, "same");
        } else if (!kept) {
          applyClear(w);
        }
      }
      if (plan.has(op)) {
        continue;
      }
      if (!els) {
        plan.set(op, "write");
        continue;
      }
      if (p.instructions.length === 0) {
        plan.set(op, "skip");
        waiting.push({
          clears: [op],
          kind,
          els,
          at: new Map(els.map((el) => [el, { rev: revOf(kind, el), held: { ...state(el) } }])),
        });
        continue;
      }
      let decision: WriteDecision;
      if (kind === WriteTextMessage.type) {
        const sameText = els.every((el) => state(el).txt === sig);
        const sameFx = els.every((el) => (state(el).txtFx ?? "") === fxSig);
        decision = !sameText
          ? "write"
          : !sameFx
            ? "rebuild"
            : els.every((el) => leafless(el) || state(el).txtRev === leafRev(el))
              ? "same"
              : els.every((el) => JSON.stringify(state(el).all) === sig)
                ? "rebuild"
                : "same";
      } else {
        decision = els.every((el) => state(el).img === sig && state(el).imgRev === rev(el))
          ? "same"
          : "write";
      }
      plan.set(op, decision);
      if (decision === "same") {
        continue;
      }
      for (const el of els) {
        const s = state(el);
        if (kind === WriteTextMessage.type) {
          const empty = decision === "rebuild" ? s.leaves : s.empty;
          s.all = empty ? [...p.instructions] : s.all ? [...s.all, ...p.instructions] : undefined;
          if (empty) {
            s.allRev = leafRev(el);
          }
          s.txt = sig;
          s.txtFx = fxSig;
          s.txtRev = leafRev(el);
          s.empty = false;
        } else {
          s.img = sig;
          s.imgRev = rev(el);
        }
      }
    }
    for (const w of waiting) {
      applyClear(w);
    }
    return plan;
  }

  protected writeTargets(target: string, elements?: string[]): HTMLElement[] {
    if (!elements) {
      return this.findTargetElements(target);
    }
    return elements
      .map((id) => this._elements.get(id) ?? this.getElement(id))
      .filter((el): el is HTMLElement => el != null && el !== this.app.overlay);
  }

  protected createTouches(
    params: any,
    cursor: Map<Element, Element | null>,
    isLeaf: (el: Element) => boolean = isTextLeaf,
  ): Touch[] {
    const parent = this.getElement(params.parent);
    const existing = params.element ? this.getElement(params.element) : undefined;
    if (!existing || existing.tagName.toLowerCase() !== params.type.toLowerCase()) {
      return [
        [existing?.parentElement, true],
        [parent, true],
      ];
    }
    const touched: Touch[] = [];
    if (
      (existing as any).__sdCreate !==
      createSignature(this._themeKey, params)
    ) {
      touched.push([params.content ? existing : existing.parentElement, true]);
      if (params.content && isLeaf(existing) !== isTextLeafName(params.name)) {
        touched.push([existing.parentElement, true]);
      }
    } else if ((existing as any).__sdUpdatedContent && params.content) {
      touched.push([existing, true]);
    } else if (
      updatedOnly(existing, params.attributes).length > 0 ||
      showsUpdatedStyle(existing, params.style, (el, style) => this.updateStyle(el, style))
    ) {
      touched.push([existing.parentElement, false, existing]);
    }
    if (parent && existing.parentElement !== parent) {
      touched.push([existing.parentElement, true], [parent, true]);
    } else if (parent) {
      const moves = params.before
        ? existing.nextElementSibling !== this.getElement(params.before)
        : existing.previousElementSibling !== (cursor.get(parent) ?? null);
      if (moves) {
        touched.push([parent, true]);
      }
    }
    return touched;
  }

  protected touchesOf(
    m: IMessage,
    cursor: Map<Element, Element | null> = this._placeCursor,
    isLeaf: (el: Element) => boolean = isTextLeaf,
  ): Touch[] {
    const msg = m as RequestMessage;
    const params = msg.params as any;
    if (CreateElementMessage.type.isRequest(msg)) {
      return this.createTouches(params, cursor, isLeaf);
    }
    if (UpdateElementMessage.type.isRequest(msg)) {
      const element = this.getElement(params.element);
      const reshapes =
        params.content != undefined ||
        (params.attributes != null && "class" in params.attributes);
      return [
        [params.content != undefined ? element : undefined, reshapes],
        [
          params.style != undefined || params.attributes != undefined
            ? element?.parentElement
            : undefined,
          reshapes,
          element,
        ],
      ];
    }
    if (
      DestroyElementMessage.type.isRequest(msg) ||
      MoveElementMessage.type.isRequest(msg)
    ) {
      return [[this.getElement(params.element)?.parentElement, true]];
    }
    return [];
  }

  protected touch(touches: Touch[]) {
    const overlay = this.app.overlay;
    for (const touch of touches) {
      for (let n = touch[0]; n && n !== overlay; n = n.parentElement) {
        (n as any).__sdRev = ((n as any).__sdRev ?? 0) + 1;
      }
      for (const owner of touchedLeafOwners(touch, overlay, isTextLeaf)) {
        (owner as any).__sdLeafRev = ((owner as any).__sdLeafRev ?? 0) + 1;
      }
    }
  }

  override async onReceiveRequest(msg: RequestMessage) {
    if (MotionEndedMessage.type.isRequest(msg)) {
      await this.motionEnded();
      return MotionEndedMessage.type.result(null);
    }
    if (WordsPaintedMessage.type.isRequest(msg)) {
      await this._wordsPainted.painted();
      return WordsPaintedMessage.type.result(null);
    }
    this._drawAhead.arrives(msg, this._applyingReceived || this._runningDirect);
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && this.holdsDirect(msg)) {
      return new Promise<Answer>((resolve, reject) => {
        this._queue.pushDirect({ msg, settle: { resolve, reject } });
      });
    }
    const decision = this._decision;
    this.endPreviewCutscene(msg);
    if (msg.method.startsWith("ui/") && !retiredOnly(msg)) {
      if (!this._runningDirect) {
        this.flushPendingBatch(true);
      }
      this.morphs?.requestRelayout();
    }
    this.touch(this.touchesOf(msg));
    if (SetThemeMessage.type.isRequest(msg)) {
      const params = msg.params;
      this._breakpoints = params.breakpoints;
      this._theme = new Set(params.variables);
      this._themeKey = getThemeKey(params.variables);
      this._scaling = this.scalingConfigOf(params);
      this.applyDocumentTheme(params.color_scheme ?? "system");
      this.observeScaleHost();
      this.applyUIScale();
      return SetThemeMessage.type.result("");
    }
    if (CreateElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      const id = params.element;
      let el: HTMLElement | undefined;
      if (id) {
        const existing = this.getElement(id);
        if (
          existing &&
          existing.tagName.toLowerCase() === params.type.toLowerCase()
        ) {
          el = existing;
        } else if (existing) {
          this.removeElementById(id);
        }
      }
      const reused = el != null;
      if (!el) {
        el = document.createElement(params.type);
        this._fresh?.made.add(el);
      }
      if (id) {
        (el as any).__sdId = id;
        this._elements.set(id, el);
        this._staleIds.delete(id);
      }
      if (reused && !(params.attributes && PRESENCE_ATTRIBUTE in params.attributes)) {
        this._presence.dropArrivals(el);
        if (el.hasAttribute(PRESENCE_ATTRIBUTE)) {
          this._presence.settle(el);
          el.removeAttribute(PRESENCE_ATTRIBUTE);
        }
      }
      if (reused) {
        this._leaving.restore(el);
        for (const name of updatedOnly(el, params.attributes)) {
          applyAttribute(el, name, null);
        }
      }
      takeOver(el, this);
      delete (el as any).__sdUpdatedAttrs;
      undoUpdatedStyle(el, params.style, (target, style) => this.updateStyle(target, style));
      const sig = createSignature(this._themeKey, params);
      const changed = !reused || (el as any).__sdCreate !== sig;
      if (changed) {
        el.className = params.name || "";
        if (params.content) {
          this.morphs?.releaseWithin(el);
          endTravelsWithin(el);
          this.writeContent(el, params.content, params.breakpoints);
        }
        if (params.style) {
          el.style.cssText = Object.entries(params.style)
            .flatMap(([k, v]) => {
              const arr = [];
              if (v != null) {
                const cssEntries = getCssEquivalent(
                  k,
                  getCssTokenValue(v),
                  this._theme,
                );
                for (const [k, v] of cssEntries) {
                  arr.push(`${escapeCssIdentifier(k)}:${v}`);
                }
              }
              return arr;
            })
            .join(";");
        } else if (reused) {
          el.style.cssText = "";
        }
        {
          const written = params.attributes ? Object.keys(params.attributes) : [];
          if (reused) {
            const prior: string[] = (el as any).__sdAttrs ?? [];
            for (const k of prior) {
              if (!written.includes(k)) {
                applyAttribute(el, k, null);
              }
            }
          }
          if (params.attributes) {
            applyAttributes(el, params.attributes);
          }
          (el as any).__sdAttrs = written;
        }
        (el as any).__sdCreate = sig;
      } else if ((el as any).__sdUpdatedContent && params.content) {
        this.morphs?.releaseWithin(el);
        endTravelsWithin(el);
        this.writeContent(el, params.content, params.breakpoints);
      }
      if (params.content) {
        delete (el as any).__sdUpdatedContent;
      }
      if (el.getAttribute("data-follow") === "end") {
        this.followEnd(el);
      }
      const parent = this.getElement(params.parent);
      if (parent) {
        this._swaps.placing(el, parent);
        if (params.before) {
          const before = this.getElement(params.before);
          if (el.parentElement !== parent || el.nextElementSibling !== before) {
            parent.insertBefore(el, before ?? null);
          }
        } else {
          const cursor = this._placeCursor.get(parent) ?? null;
          if (
            el.parentElement !== parent ||
            el.previousElementSibling !== cursor
          ) {
            parent.insertBefore(el, cursor ? cursor.nextSibling : parent.firstChild);
          }
        }
        this._placeCursor.set(parent, el);
        if (el.classList.contains("image") && parent.hasAttribute(STYLE_IMAGE_ATTRIBUTE)) {
          this.holdImage(parent);
        }
      }
      return CreateElementMessage.type.result(params.element);
    }
    if (DestroyElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      this.removeElementById(params.element);
      return DestroyElementMessage.type.result(params.element);
    }
    if (MoveElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      this._staleIds.delete(params.element);
      const element = this.getElement(params.element);
      const parent = element?.parentElement;
      if (element && parent) {
        const before = params.before ? this.getElement(params.before) : null;
        parent.insertBefore(element, before ?? null);
      }
      return MoveElementMessage.type.result(params.element);
    }
    if (UpdateElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      this._staleIds.delete(params.element);
      const element = this.getElement(params.element);
      if (element) {
        const deferred = this.deferredPresence(element, params.attributes) || this._presenceRequests.staysLeaving(element, params.attributes);
        if (
          params.attributes &&
          PRESENCE_ATTRIBUTE in params.attributes &&
          !deferred
        ) {
          this._presenceRequests.forget(element);
        }
        const settled =
          params.attributes && PRESENCE_ATTRIBUTE in params.attributes && !deferred
            ? this._presence.change(
                element,
                params.attributes[PRESENCE_ATTRIBUTE] ?? null,
              )
            : undefined;
        if (params.content != undefined) {
          this.morphs?.releaseWithin(element);
          endTravelsWithin(element);
          (element as any).__sdUpdatedContent = true;
          this.writeContent(element, params.content, params.breakpoints);
        }
        if (params.attributes != undefined) {
          if (params.attributes) {
            const updated: Set<string> = ((element as any).__sdUpdatedAttrs ??= new Set());
            for (const name of Object.keys(params.attributes)) {
              updated.add(name);
            }
            applyAttributes(
              element,
              deferred
                ? Object.fromEntries(Object.entries(params.attributes).filter(([name]) => name !== PRESENCE_ATTRIBUTE))
                : params.attributes,
            );
            if (Object.hasOwn(params.attributes, STREAM_ORIGIN_ATTRIBUTE) && params.attributes[STREAM_ORIGIN_ATTRIBUTE] == null) {
              this._originBoxes.delete(element);
            }
            if (element.getAttribute("data-follow") === "end") {
              this.followEnd(element);
            }
            if (STYLE_IMAGE_ATTRIBUTE in params.attributes) {
              this._styleImageSampled.delete(element);
              if (
                params.attributes[STYLE_IMAGE_ATTRIBUTE] != null &&
                Array.from(element.children).some((child) => child.classList.contains("image"))
              ) {
                this.holdImage(element);
              }
            }
          } else {
            Array.from(element.attributes).forEach((attr) =>
              element.removeAttribute(attr.name),
            );
          }
        }
        noteUpdatedStyle(element, params.style);
        this.updateStyle(element, params.style);
        this.syncSlicedPictures();
        settled?.();
      }
      return UpdateElementMessage.type.result(params.element);
    }
    if (WriteTextMessage.type.isRequest(msg)) {
      const params = msg.params;
      await this.writeText(
        params.target,
        params.instructions,
        params.instant,
        this.getDisplayTime(params.time),
        params.shown,
        params.elements,
        decision,
        params.held,
        params.textEffects,
      );
      return WriteTextMessage.type.result(params.target);
    }
    if (WriteImageMessage.type.isRequest(msg)) {
      const params = msg.params;
      await this.writeImage(
        params.target,
        params.instructions,
        this.getDisplayTime(params.time),
        params.elements,
        decision,
        params,
      );
      return WriteImageMessage.type.result(params.target);
    }
    if (AnimateElementsMessage.type.isRequest(msg)) {
      const params = msg.params;
      if (params.settle) {
        for (const effect of params.effects) {
          const element = this.getElement(effect.element);
          if (element) {
            this._presence.settleFollowed(element);
          }
        }
        return AnimateElementsMessage.type.result([]);
      }
      const player = new AnimationPlayer(this._theme, this._hold);
      const validEffects: number[] = [];
      const played: ReturnType<AnimationPlayer["add"]> = [];
      for (let i = 0; i < params.effects.length; i += 1) {
        const effect = params.effects[i];
        if (effect) {
          const element = this.getElement(effect.element);
          const animations = effect.animations;
          if (element) {
            const added = player.add({ element, animations });
            this._presence.follow(element, added);
            played.push(...added);
            validEffects.push(i);
          }
        }
      }
      await this.lifting([msg], () => player.play());
      for (const animation of played) {
        this.dropSettledAnimation(animation);
      }
      return AnimateElementsMessage.type.result(validEffects);
    }
    if (LayoutMotionMessage.type.isRequest(msg)) {
      if (msg.params.settle) {
        this._layoutMotion.settle();
        return LayoutMotionMessage.type.result([]);
      }
      await Promise.resolve();
      const overlay = this.app.overlay;
      const moving = overlay ? this._layoutMotion.moving(overlay) : [];
      if (overlay && moving.length > 0) {
        await this._layoutMotion.finished(overlay);
      }
      return LayoutMotionMessage.type.result(
        moving.flatMap((el) => {
          const id = (el as any).__sdId;
          return typeof id === "string" ? [id] : [];
        }),
      );
    }
    if (StartWordsMessage.type.isRequest(msg)) {
      return StartWordsMessage.type.result(await this._wordStarts.ask(msg.params));
    }
    if (StyleBendsMessage.type.isRequest(msg)) {
      return StyleBendsMessage.type.result(await this._styleBends.bend(msg.params));
    }
    if (StyleImagesMessage.type.isRequest(msg)) {
      return StyleImagesMessage.type.result(await this.answerStyleImages(msg.params.elements));
    }
    if (PresenceElementsMessage.type.isRequest(msg)) {
      return PresenceElementsMessage.type.result(
        await this.lifting([msg], () => this._styleBends.present(msg.params, () => this._presenceRequests.play(msg.params.effects))),
      );
    }
    if (PlayCutsceneMessage.type.isRequest(msg)) {
      await this.playCutscene(msg.params, (msg as StreamMessage).epoch);
      return PlayCutsceneMessage.type.result(null);
    }
    return undefined;
  }

  protected motionEnded(): Promise<void> {
    const motion = this._motion;
    const view = this.app.overlay?.ownerDocument.defaultView ?? globalThis;
    return untilMotionEnds(
      () => this._motion !== motion,
      () => this._heldAt != null || this._hold.restarting || this.busy() || this._presenceRequests.playing,
      () => playedAnimations(this.app.overlay).filter((animation) => !motion.before.has(animation)),
      () => new Promise((resolve) => view.requestAnimationFrame(resolve)),
    );
  }

  override onReceiveNotification(msg: NotificationMessage) {
    if (MotionBeginMessage.type.isNotification(msg)) {
      this._motion = { before: new WeakSet(playedAnimations(this.app.overlay)) };
      return;
    }
    this._drawAhead.arrives(msg, this._applyingReceived || this._runningDirect);
    if (DrawAheadMessage.type.isNotification(msg)) {
      this._drawAhead.receive(msg.params.pictures, msg.params.previewing, msg.params.linesShown, (msg as StreamMessage).epoch);
      return;
    }
    this.endPreviewCutscene(msg);
    if (ConfigureAssetsMessage.type.isNotification(msg)) {
      const { beatTimeout } = msg.params;
      if (Number.isFinite(beatTimeout) && beatTimeout >= 0) {
        this._drawTimeout = beatTimeout;
      }
      return;
    }
    if (MorphArtifactMessage.type.isNotification(msg)) {
      this.morphs?.deliver(msg.params);
      return;
    }
    if (SpeechMessage.type.isNotification(msg)) {
      this.speak(msg.params);
      return;
    }
    if (BatchElementsMessage.type.isNotification(msg) && !isPlainBatch(msg.params)) {
      this.receiveBatch(msg.params, (msg as StreamMessage).epoch);
      this.morphs?.requestRelayout();
      return;
    }
    if (SkipCutsceneMessage.type.isNotification(msg)) {
      this.skipWaitingCutscenes();
      this.endCutscene();
      return;
    }
    if (EndLeaveMessage.type.isNotification(msg)) {
      this.endLeave();
      return;
    }
    const follows = BatchElementsMessage.type.isNotification(msg) ? msg.params.follows : undefined;
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && (follows === undefined ? this.holdsDirect(msg) : this.holdsFollower(follows))) {
      if (follows === undefined) {
        this._queue.pushDirect({ msg });
      } else {
        this._queue.pushFollower(msg, follows);
      }
      return;
    }
    if (follows !== undefined && !this._runningDirect) {
      this.runDirect({ msg });
      return;
    }
    if (msg.method.startsWith("ui/")) {
      this.morphs?.requestRelayout();
    }
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && !this._runningDirect) {
      this.flushPendingBatch(true);
    }
    if (ShowingMessage.type.isNotification(msg)) {
      this.applyShowing(msg.params);
      return;
    }
    if (BeginReconcileMessage.type.isNotification(msg)) {
      this.beginReconcilePass(msg.params?.content === true);
      this._passBegun = true;
      return;
    }
    if (SweepReconcileMessage.type.isNotification(msg)) {
      if (this._passBegun) {
        this._passBegun = false;
        this.sweepReconcile();
      }
      return;
    }
    if (BatchElementsMessage.type.isNotification(msg)) {
      const ops = msg.params.messages as IMessage[];
      this.lifting(ops, () => ops.forEach((inner) => this.applyBatchMessage(inner)));
      for (const write of msg.params.openingPictures?.length ? this._styleBends.chooseSettled(this.batchPage(true), msg.params.openingPictures) : []) {
        this.applyBatchMessage(write);
        this.showSettledHolder(write);
      }
      if (msg.params.settled && this._applying === 0 && this.app.overlay) {
        finishTransitions([this.app.overlay]);
      }
      return;
    }
    if (ObserveElementMessage.type.isNotification(msg)) {
      const params = msg.params;
      const el = this.getElement(params.element);
      if (el) {
        this._staleIds.delete(params.element);
        const byEvent = (this._listeners[params.element] ??= {});
        const prior = byEvent[params.event];
        if (prior) {
          el.removeEventListener(params.event, prior);
        }
        const listener = (event: Event) => {
          this.app.emit(EventMessage.type.notification(getEventData(event)));
        };
        byEvent[params.event] = listener;
        el.addEventListener(params.event, listener);
      }
    }
    if (UnobserveElementMessage.type.isNotification(msg)) {
      const params = msg.params;
      const el = this.getElement(params.element);
      const byEvent = this._listeners[params.element];
      const listener = byEvent?.[params.event];
      if (listener) {
        el?.removeEventListener(params.event, listener);
        delete byEvent[params.event];
      }
    }
  }

  protected findTargetElements(target: string): HTMLElement[] {
    const overlay = this.app.overlay;
    return overlay ? findTargets(overlay, target) : [];
  }

  protected getContentElements(parent: HTMLElement, tag: string): HTMLElement[] {
    return Array.from(parent.children).filter((c) =>
      c.className.split(" ").includes(tag),
    ) as HTMLElement[];
  }

  protected updateStyle(el: HTMLElement, style: Record<string, unknown> | null | undefined) {
    for (const [k, v] of Object.entries(style ?? {})) {
      if (v == null) {
        for (const cssProp of getCssPropertyNames(k)) {
          el.style.removeProperty(cssProp);
        }
      } else {
        for (const [cssProp, cssValue] of getCssEquivalent(k, getCssTokenValue(v), this._theme)) {
          el.style.setProperty(cssProp, cssValue);
        }
      }
    }
  }

  protected applyStyle(
    el: HTMLElement,
    style: Record<string, string | number | null>,
  ) {
    for (const [k, v] of Object.entries(style)) {
      const cssEntries = getCssEquivalent(k, getCssTokenValue(v), this._theme);
      if (v == null) {
        for (const [cssProp] of cssEntries) {
          el.style.removeProperty(cssProp);
        }
      } else {
        for (const [cssProp, cssValue] of cssEntries) {
          el.style.setProperty(cssProp, cssValue);
        }
      }
    }
  }

  protected hasFiniteTextEffect(instruction: TextInstruction): boolean {
    return Boolean(
      instruction.effects?.some((entry) =>
        isFiniteTextEffect(this._textEffects.get(entry.name)),
      ),
    );
  }

  protected processText(
    contentEl: HTMLElement,
    sequence: TextInstruction[],
    instant: boolean,
    enter: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
    shown: number,
    enterNow: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
    enterFx: {
      letterEl: HTMLElement;
      element: HTMLElement;
      keyframes: Keyframe[];
      timing: AnimationTiming;
    }[],
    instantFx: {
      letterEl: HTMLElement;
      element: HTMLElement;
      keyframes: Keyframe[];
      timing: AnimationTiming;
    }[],
  ) {
    let lineWrapperEl: HTMLElement | undefined = undefined;
    let wordWrapperEl: HTMLElement | undefined = undefined;
    let wasSpace: boolean | undefined = undefined;
    let wasNewline: boolean | undefined = undefined;
    let prevTextAlign: string | undefined = undefined;
    let index = 0;
    const createEl = (
      parent: HTMLElement,
      type: string,
      name: string | undefined,
      style: Record<string, string | number | null> | undefined,
      text: string | undefined,
    ): HTMLElement => {
      const el = document.createElement(type);
      if (name) {
        el.className = name;
      }
      if (text != null) {
        el.textContent = text;
      }
      if (style) {
        this.applyStyle(el, style);
      }
      parent.appendChild(el);
      return el;
    };
    for (const e of sequence) {
      const text = e.text;
      const isNewline = text === "\n";
      const isSpace = text === " " || text === "\t" || text === "\n";
      const textAlign = e.style?.["text-align"];
      const alignStyle = textAlign
        ? {
            "text-align": textAlign,
          }
        : undefined;
      if (textAlign !== prevTextAlign) {
        lineWrapperEl = createEl(
          contentEl,
          "div",
          "textline",
          alignStyle,
          undefined,
        );
      } else if (wasNewline === undefined || isNewline !== wasNewline) {
        lineWrapperEl = createEl(
          contentEl,
          "div",
          "textline",
          undefined,
          undefined,
        );
      }
      const style: Record<string, string | number | null> = {
        display: null,
        opacity: "0",
        ...(e.style || {}),
      };
      if (text === "\n" || text === " " || text === "\t") {
        style["display"] = "inline";
      }
      if (text === "\n" || isSpace) {
        wordWrapperEl = createEl(
          lineWrapperEl || contentEl,
          "span",
          "textspace",
          alignStyle,
          undefined,
        );
      } else if (
        wasSpace === undefined ||
        isSpace !== wasSpace ||
        textAlign !== prevTextAlign
      ) {
        wordWrapperEl = createEl(
          lineWrapperEl || contentEl,
          "span",
          "textword",
          alignStyle,
          undefined,
        );
      }
      prevTextAlign = textAlign;
      wasNewline = isNewline;
      wasSpace = isSpace;
      const textParentEl = wordWrapperEl || lineWrapperEl || contentEl;
      const hasEffects = !isSpace && Boolean(e.effects?.length);
      const letterClassName = e.classes?.length
        ? `textletter ${e.classes.join(" ")}`
        : "textletter";
      const newSpanEl = createEl(
        textParentEl,
        "span",
        letterClassName,
        style,
        text === "\n" ? "" : hasEffects ? undefined : text,
      );
      const atOnce = index < shown;
      index += 1;
      if (hasEffects && e.effects) {
        const primaryIndex = e.effects[0]!.index;
        newSpanEl.style.setProperty("--letter-index", String(primaryIndex));
        let inheritedIndex = primaryIndex;
        let host = newSpanEl;
        for (const entry of e.effects) {
          const fxSpan = document.createElement("span");
          fxSpan.className = `texteffect-${entry.name}`;
          if (entry.index !== inheritedIndex) {
            fxSpan.style.setProperty("--letter-index", String(entry.index));
            inheritedIndex = entry.index;
          }
          host.appendChild(fxSpan);
          host = fxSpan;
          const effect = this._textEffects.get(entry.name);
          if (isFiniteTextEffect(effect) && effect!.keyframes.length > 0) {
            const keyframes = getTextEffectKeyframes(effect!);
            const timing = getTextEffectTiming(effect!, e.after ?? 0, entry.index);
            (instant || atOnce ? instantFx : enterFx).push({
              letterEl: newSpanEl,
              element: fxSpan,
              keyframes,
              timing,
            });
          }
        }
        host.textContent = text;
      }
      (atOnce ? enterNow : enter).push({
        element: newSpanEl,
        animation: getRevealAnimation(
          { after: e.after, over: e.over },
          instant || atOnce,
        ),
      });
    }
  }

  protected _speech?: Speech;

  protected endSpeech() {
    this._speech?.clips?.stopHearing?.();
    this._speech = undefined;
  }

  protected speak({ character, spans, beeps, voiced, revealed, time }: SpeechParams) {
    const morphs = this.morphs;
    if (!morphs) {
      return;
    }
    if (revealed && this._speech?.clips) {
      return;
    }
    this.endSpeech();
    const speech: Speech = {};
    this._speech = speech;
    const clips = voiced && character ? (this.app.audio?.liveClips("voice") ?? []) : [];
    if (character && clips.length > 0) {
      this.speakClips(morphs, character, clips, speech);
      return;
    }
    const shown = this.getDisplayTime(time);
    const doc = this.app.overlay?.ownerDocument;
    const now = Number(
      doc?.timeline?.currentTime ?? doc?.defaultView?.performance.now(),
    );
    const lead =
      shown != null && Number.isFinite(now) ? (shown - now) / 1000 : 0;
    morphs.speak(
      character,
      spans.map(([start, end]): [number, number] => [start + lead, end + lead]),
      (beeps ?? []).map((beep) => beep + lead),
    );
  }

  protected speakClips(
    morphs: MorphPlayback,
    character: string,
    clips: LiveClip[],
    speech: Speech,
  ) {
    const latency = this.app.audioClock.reading.outputLatency;
    const audioNow = () => this.app.audioContext?.currentTime ?? 0;
    const heard: { clip: LiveClip; start: number; end: number; paused: boolean }[] = [];
    const seen = new Set<Promise<unknown>>();
    const update = () => {
      if (this._speech !== speech || this._disposed) {
        return;
      }
      const now = morphs.now;
      morphs.speak(
        character,
        heard.map(({ start, end }): [number, number] => [
          start - now,
          Number.isFinite(end) ? end - now : UNENDED_SPEECH,
        ]),
      );
    };
    const hear = (clip: LiveClip) => {
      if (seen.has(clip.ended)) {
        return;
      }
      seen.add(clip.ended);
      const span = { clip, start: morphs.now + (clip.startedAt - audioNow()) + latency, end: Infinity, paused: this._heldAt != null };
      heard.push(span);
      void clip.ended.then(() => {
        span.end = morphs.now + latency;
        update();
      });
    };
    clips.forEach(hear);
    speech.clips = {
      retime: () => {
        const now = morphs.now;
        const pending = heard.filter((span) => span.paused && span.start > now);
        for (const span of pending) {
          span.paused = false;
          span.start = now + Math.max(0, span.clip.startedAt - audioNow()) + latency;
        }
        if (pending.length > 0) {
          update();
        }
      },
      stopHearing: this.app.audio?.onClipStart("voice", (clip) => {
        hear(clip);
        update();
      }),
    };
    update();
  }

  protected getDisplayTime(time: number | undefined): number | undefined {
    if (time == null) {
      return undefined;
    }
    return (
      this.app.audioClock.toDocumentTime(time) +
      this.app.audioClock.reading.outputLatency * 1000
    );
  }

  protected async writeText(
    target: string,
    instructions: TextInstruction[],
    instant: boolean,
    startTime?: number,
    shown = 0,
    elements?: string[],
    decision?: WriteDecision,
    held = false,
    textEffects?: Record<string, TextEffect>,
  ) {
    this.syncTextEffectStyles(textEffects);
    let targetEls = this.writeTargets(target, elements);
    const stale = this._passBegun
      ? targetEls.filter((el) => this._staleTextTargets.has(el))
      : [];
    if (!instant && !held) {
      this._wordsPainted.written(targetEls);
    }
    for (const el of targetEls) {
      this._staleTextTargets.delete(el);
      this._textWritten.add(el);
    }
    const sig = JSON.stringify(instructions);
    const fxSig = textEffects ? JSON.stringify(textEffects) : "";
    const holdsNoWrite = (el: HTMLElement) => {
      const txt = (el as any).__sdTxt;
      return txt === undefined || txt === "[]";
    };
    const leavesOf = (el: HTMLElement) => [
      ...this.getContentElements(el, "text"),
      ...this.getContentElements(el, "stroke"),
    ];
    const kept = (el: HTMLElement) =>
      leavesOf(el).every((leaf) => (el as any).__sdLeaves?.includes(leaf));
    const holds = (el: HTMLElement) => {
      const a = el as any;
      return (
        a.__sdTxt === sig &&
        (a.__sdTxtFx ?? "") === fxSig &&
        kept(el) &&
        (!stale.includes(el) ||
          (JSON.stringify(a.__sdAll) === sig &&
            (leavesOf(el).length === 0 || a.__sdAllRev === (a.__sdLeafRev ?? 0))))
      );
    };
    const holding =
      decision === "same" ||
      (decision == null && targetEls.length > 0 && targetEls.every(holds));
    const replays =
      holding &&
      !instant &&
      this.app.previewing === true &&
      instructions.slice(shown).some(
        (e) => (e.after ?? 0) > 0 || this.hasFiniteTextEffect(e),
      ) &&
      targetEls.every((el) => (el as any).__sdTxtAtOnce === true);
    if (holding && !replays) {
      if (instant) {
        for (const el of targetEls) {
          this.revealAtOnce(el);
          (el as any).__sdTxtAtOnce = true;
        }
      } else if (!held) {
        this.startHeldReveal(targetEls, startTime);
      }
      return;
    }
    const resumed =
      decision === "rebuild" || held || instructions.length === 0
        ? []
        : targetEls.filter((el) => (el as any).__sdHeldReveal && holds(el));
    if (resumed.length > 0) {
      if (instant) {
        for (const el of resumed) {
          delete (el as any).__sdHeldReveal;
          this.revealAtOnce(el);
          (el as any).__sdTxtAtOnce = true;
        }
      } else {
        this.startHeldReveal(resumed, startTime);
      }
      targetEls = targetEls.filter((el) => !resumed.includes(el));
      if (targetEls.length === 0) {
        return;
      }
    }
    const hasControl = instructions.some((e) => e.control === "erase" || e.replace);
    const phases = hasControl ? splitBeatWritePhases(instructions) : undefined;
    const timedPhased = Boolean(
      !instant &&
        phases &&
        phases.length > 0 &&
        (phases.length > 1 ||
          phases[0]!.kind === "erase" ||
          phases[0]!.after > 0),
    );
    if (hasControl && !timedPhased) {
      const last = phases?.at(-1);
      instructions = last?.kind === "write" ? last.events : [];
    }
    const keepsPriorUntilPhase = Boolean(timedPhased && (phases![0]!.after > 0));
    for (const el of targetEls) {
      if (
        instructions.length > 0 &&
        !keepsPriorUntilPhase &&
        (hasControl ||
          decision === "rebuild" ||
          replays ||
          stale.includes(el) ||
          holdsNoWrite(el) ||
          !kept(el) ||
          ((el as any).__sdTxt === sig && ((el as any).__sdTxtFx ?? "") !== fxSig))
      ) {
        this.clearWrittenText(el, true);
      }
      (el as any).__sdTxt = sig;
      (el as any).__sdTxtFx = fxSig;
      (el as any).__sdLeaves = leavesOf(el);

      (el as any).__sdTxtRev = (el as any).__sdLeafRev ?? 0;
      (el as any).__sdTxtAtOnce = instant;
    }
    const enter: {
      element: HTMLElement;
      animation: ReturnType<typeof getRevealAnimation>;
    }[] = [];
    const enterNow: typeof enter = [];
    const enterFx: {
      letterEl: HTMLElement;
      element: HTMLElement;
      keyframes: Keyframe[];
      timing: AnimationTiming;
    }[] = [];
    const instantFx: typeof enterFx = [];
    const atOnce = !instant && shown > 0;
    const wait = instructions.reduce(
      (min, e) => Math.min(min, e.after ?? 0),
      Infinity,
    );
    const waiting: HTMLElement[] = [];
    for (const targetEl of targetEls) {
      const textEls = this.getContentElements(targetEl, "text");
      const strokeEls = this.getContentElements(targetEl, "stroke");
      const contentEls = [...textEls, ...strokeEls];
      const empty =
        contentEls.length > 0 && contentEls.every((el) => !el.hasChildNodes());
      if (instant) {
        this.revealAtOnce(targetEl);
      } else {
        (targetEl as any).__sdReveal?.cancel();
        delete (targetEl as any).__sdReveal;
        delete (targetEl as any).__sdHeldReveal;
        if (instructions.length === 0 || empty) {
          (targetEl as any).__sdWait?.cancel();
          delete (targetEl as any).__sdWait;
        }
      }
      if (!instant && !atOnce && !held && instructions.length > 0 && empty) {
        waiting.push(targetEl);
      }
      if (timedPhased) {
        for (const contentEl of contentEls) {
          this.processPhasedText(
            contentEl,
            phases!,
            enter,
            enterNow,
            enterFx,
            instantFx,
          );
        }
        const lastPhase = phases!.at(-1);
        if (
          lastPhase?.kind === "erase" &&
          this.getContentElements(targetEl, "image").every(
            (el) => !el.hasChildNodes(),
          )
        ) {
          enter.push({
            element: targetEl,
            animation: {
              $type: "animation",
              $name: "text_phase_hide",
              target: { $type: "layer", $name: "self" },
              keyframes: [{ display: "none" }, { display: "none" }],
              timing: {
                delay: `${lastPhase.after}s`,
                duration: "0s",
                iterations: 1,
                easing: "step-end",
                fill: "forwards",
                direction: "normal",
              },
            },
          });
        }
        (targetEl as any).__sdAll = [...instructions];
        (targetEl as any).__sdAllRev = (targetEl as any).__sdLeafRev ?? 0;
      } else if (instructions.length > 0) {
        for (const textEl of textEls) {
          this.processText(
            textEl,
            instructions,
            instant,
            enter,
            shown,
            enterNow,
            enterFx,
            instantFx,
          );
        }
        for (const strokeEl of strokeEls) {
          this.processText(
            strokeEl,
            instructions,
            instant,
            enter,
            shown,
            enterNow,
            enterFx,
            instantFx,
          );
        }
        const held: unknown[] | undefined = (targetEl as any).__sdAll;
        if (empty) {
          (targetEl as any).__sdAllRev = (targetEl as any).__sdLeafRev ?? 0;
        }
        (targetEl as any).__sdAll = empty
          ? [...instructions]
          : held
            ? [...held, ...instructions]
            : undefined;
      } else {
        for (const contentEl of contentEls) {
          this.removeWritten(contentEl);
        }
        (targetEl as any).__sdAll = [];
        (targetEl as any).__sdAllRev = (targetEl as any).__sdLeafRev ?? 0;
      }
    }
    for (const { letterEl, element, keyframes, timing } of instantFx) {
      const anim = new Animation(
        new KeyframeEffect(element, keyframes, getEffectTiming(timing)),
      );
      anim.finish();
      ((letterEl as any).__sdTextEffects ??= []).push(anim);
    }
    const settle = (reveal: ReturnType<AnimationPlayer["add"]>[number]) =>
      this.settleReveal(reveal);
    const shownNow = new AnimationPlayer(this._theme, this._hold);
    for (const { element, animation } of enterNow) {
      (element as any).__sdReveal = shownNow.add({
        element,
        animations: [animation],
      })[0];
    }
    const showing = enterNow.length > 0 ? shownNow.play(undefined, settle) : undefined;
    if (enter.length > 0 || waiting.length > 0 || enterFx.length > 0) {
      const player = new AnimationPlayer(this._theme, this._hold);
      for (const { element, animation } of enter) {
        (element as any).__sdReveal = player.add({
          element,
          animations: [animation],
        })[0];
      }
      for (const { letterEl, element, keyframes, timing } of enterFx) {
        const anim = player.addKeyframes(element, keyframes, timing);
        ((letterEl as any).__sdTextEffects ??= []).push(anim);
      }
      for (const element of waiting) {
        (element as any).__sdWait = player.add({
          element,
          animations: [getHiddenUntilAnimation(wait)],
        })[0];
      }
      if (held) {
        for (const el of targetEls) {
          (el as any).__sdHeldReveal = player;
        }
      }
      await player.play(
        held ? this.documentNow() + HELD_REVEAL_MS : startTime,
        settle,
      );
    }
    await showing;
  }

  protected startHeldReveal(targetEls: HTMLElement[], startTime?: number) {
    this._wordsPainted.written(targetEls);
    for (const el of targetEls) {
      const reveal: AnimationPlayer | undefined = (el as any).__sdHeldReveal;
      if (reveal) {
        delete (el as any).__sdHeldReveal;
        reveal.retime(startTime ?? this.documentNow());
      }
    }
  }

  protected settleReveal(reveal: ReturnType<AnimationPlayer["add"]>[number]) {
    const effect = reveal.effect;
    const element = effect instanceof KeyframeEffect ? effect.target : null;
    if (
      !(effect instanceof KeyframeEffect) ||
      !(element instanceof HTMLElement) ||
      (element as any).__sdReveal !== reveal
    ) {
      return;
    }
    const time = reveal.currentTime;
    const end = effect.getComputedTiming().endTime;
    const ended =
      reveal.playState === "finished" ||
      (reveal.playState === "paused" &&
        time != null &&
        end != null &&
        Number(time) >= Number(end));
    if (!ended) {
      return;
    }
    const keyframes = effect.getKeyframes();
    const last = keyframes[keyframes.length - 1] ?? {};
    for (const [prop, value] of Object.entries(last)) {
      if (value == null || NOT_STYLES.includes(prop)) {
        continue;
      }
      if (prop.startsWith("--")) {
        element.style.setProperty(prop, String(value));
      } else {
        (element.style as unknown as Record<string, string>)[prop] = String(value);
      }
    }
    reveal.cancel();
    delete (element as any).__sdReveal;
    if (
      element.classList.contains("textphase") &&
      element.dataset["superseded"] === "1" &&
      element.style.display === "none"
    ) {
      this.cancelTextEffectsWithin(element);
      element.remove();
    }
  }

  protected processPhasedText(
    contentEl: HTMLElement,
    phases: readonly BeatWritePhase[],
    enter: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
    enterNow: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
    enterFx: {
      letterEl: HTMLElement;
      element: HTMLElement;
      keyframes: Keyframe[];
      timing: AnimationTiming;
    }[],
    instantFx: {
      letterEl: HTMLElement;
      element: HTMLElement;
      keyframes: Keyframe[];
      timing: AnimationTiming;
    }[],
  ) {
    const phaseAnim = (
      showAt: number,
      hideAt?: number,
    ): ReturnType<typeof getRevealAnimation> => {
      if (hideAt == null) {
        return {
          $type: "animation",
          $name: "text_phase_show",
          target: { $type: "layer", $name: "self" },
          keyframes: [{ display: "contents" }, { display: "contents" }],
          timing: {
            delay: `${showAt}s`,
            duration: "0s",
            iterations: 1,
            easing: "step-end",
            fill: "forwards",
            direction: "normal",
          },
        };
      }
      if (showAt <= 0) {
        return {
          $type: "animation",
          $name: "text_phase_hide",
          target: { $type: "layer", $name: "self" },
          keyframes: [{ display: "none" }, { display: "none" }],
          timing: {
            delay: `${hideAt}s`,
            duration: "0s",
            iterations: 1,
            easing: "step-end",
            fill: "forwards",
            direction: "normal",
          },
        };
      }
      const span = hideAt - showAt;
      return {
        $type: "animation",
        $name: "text_phase_window",
        target: { $type: "layer", $name: "self" },
        keyframes: [{ display: "contents" }, { display: "none" }],
        timing: {
          delay: `${showAt}s`,
          duration: `${span}s`,
          iterations: 1,
          easing: "step-end",
          fill: "forwards",
          direction: "normal",
        },
      };
    };
    const firstAfter = phases[0]!.after;
    if (contentEl.hasChildNodes()) {
      if (firstAfter > 0) {
        const prior = document.createElement("span");
        prior.className = "textphase";
        prior.dataset["superseded"] = "1";
        prior.style.display = "contents";
        while (contentEl.firstChild) {
          prior.appendChild(contentEl.firstChild);
        }
        contentEl.appendChild(prior);
        enter.push({ element: prior, animation: phaseAnim(0, firstAfter) });
      } else {
        this.removeWritten(contentEl);
      }
    }
    for (let i = 0; i < phases.length; i += 1) {
      const phase = phases[i]!;
      if (phase.kind !== "write") continue;
      const next = phases[i + 1];
      if (next && next.after <= phase.after) continue;
      const wrapper = document.createElement("span");
      wrapper.className = "textphase";
      if (next) {
        wrapper.dataset["superseded"] = "1";
      }
      if (phase.after > 0) {
        wrapper.style.display = "none";
        enter.push({ element: wrapper, animation: phaseAnim(phase.after, next?.after) });
      } else {
        wrapper.style.display = "contents";
        if (next) {
          enter.push({ element: wrapper, animation: phaseAnim(0, next.after) });
        }
      }
      contentEl.appendChild(wrapper);
      this.processText(
        wrapper,
        phase.events,
        false,
        enter,
        0,
        enterNow,
        enterFx,
        instantFx,
      );
    }
  }

  protected dropSettledAnimation(
    animation: ReturnType<AnimationPlayer["add"]>[number],
  ) {
    const effect = animation.effect;
    if (animation.playState !== "finished" || !(effect instanceof KeyframeEffect)) {
      return;
    }
    const target = effect.target;
    if (!target) {
      return;
    }
    const props = new Set<string>();
    for (const keyframe of effect.getKeyframes()) {
      for (const prop of Object.keys(keyframe)) {
        if (!NOT_STYLES.includes(prop)) {
          props.add(prop);
        }
      }
    }
    const read = () => {
      const style = getComputedStyle(target);
      return Array.from(props, (prop) =>
        prop.startsWith("--")
          ? style.getPropertyValue(prop)
          : String((style as unknown as Record<string, unknown>)[prop] ?? ""),
      );
    };
    const settled = read();
    animation.cancel();
    const without = read();
    if (settled.some((value, i) => value !== without[i])) {
      animation.finish();
    }
  }

  protected revealAtOnce(targetEl: HTMLElement) {
    (targetEl as any).__sdWait?.cancel();
    delete (targetEl as any).__sdWait;
    (targetEl as any).__sdReveal?.cancel();
    delete (targetEl as any).__sdReveal;
    delete (targetEl as any).__sdHeldReveal;
    for (const contentEl of [
      ...this.getContentElements(targetEl, "text"),
      ...this.getContentElements(targetEl, "stroke"),
    ]) {
      for (const phase of Array.from(contentEl.querySelectorAll(".textphase"))) {
        const el = phase as HTMLElement;
        (el as any).__sdReveal?.cancel();
        delete (el as any).__sdReveal;
        if (el.dataset["superseded"] === "1") {
          this.cancelTextEffectsWithin(el);
          el.remove();
        } else {
          el.style.display = "contents";
        }
      }
      for (const letter of Array.from(
        contentEl.querySelectorAll(".textletter"),
      )) {
        (letter as any).__sdReveal?.finish();
        for (const anim of ((letter as any).__sdTextEffects as globalThis.Animation[] | undefined) ?? []) {
          anim.finish();
        }
      }
    }
  }

  protected _clearing = new Set<HTMLElement>();

  protected _batchApplied = false;

  protected _batchReceived = false;

  protected holdClear(contentEl: HTMLElement): boolean {
    if (this._batchApplied) {
      return false;
    }
    const children = Array.from(contentEl.children) as HTMLElement[];
    const shown = children.filter((el) => shownOf(el) && shownOf(el)!.write.owner !== this);
    if (shown.length === 0) {
      return false;
    }
    for (const el of children) {
      if (shown.includes(el)) {
        this._clearing.add(el);
      } else {
        this._swaps.removing(contentEl);
        this.removePicture(el);
      }
    }
    if (
      this._clearingTimer === undefined &&
      !this._batchReceived &&
      this._drawTimeout > 0
    ) {
      this._clearingTimer = setTimeout(
        () => this.settleClears(),
        this._drawTimeout * 1000,
      );
    }
    return true;
  }

  protected _clearingTimer?: ReturnType<typeof setTimeout>;

  protected settleClears() {
    clearTimeout(this._clearingTimer);
    this._clearingTimer = undefined;
    for (const el of this._clearing) {
      if (el.isConnected) {
        this._swaps.removing(el.parentElement!);
        this.removePicture(el);
      }
    }
    this._clearing.clear();
  }

  protected pictureTargets(targetEl: HTMLElement): [ContentTarget, ContentTarget] {
    return [
      { els: this.getContentElements(targetEl, "image"), property: "background_image" },
      { els: this.getContentElements(targetEl, "mask"), property: "mask_image" },
    ];
  }

  protected keptPictures(
    instruction: WriteImageInstruction,
    contentTargets: ContentTarget[],
  ): Map<HTMLElement, HTMLElement> | undefined {
    const content = instruction.content;
    if (
      instruction.control !== "show" ||
      !content ||
      content.video ||
      !(content.enterAnimations ?? []).every(instantAnimation) ||
      !(content.previousHideAnimations ?? []).every(instantAnimation)
    ) {
      return undefined;
    }
    const kept = new Map<HTMLElement, HTMLElement>();
    let write: ShownPicture["write"] | undefined;
    for (const { els, property } of contentTargets) {
      const key = shownPicture(property, content);
      for (const contentEl of els) {
        const shown = (Array.from(contentEl.children) as HTMLElement[])
          .filter((el) => shownOf(el))
          .at(-1);
        const marker = shown ? shownOf(shown) : undefined;
        if (
          !shown ||
          !marker ||
          marker.key !== key ||
          (write && marker.write !== write) ||
          this.animating(shown)
        ) {
          return undefined;
        }
        write = marker.write;
        kept.set(contentEl, shown);
      }
    }
    return write && kept.size === write.count ? kept : undefined;
  }

  protected keepImages(targetEls: HTMLElement[], instructions: WriteImageInstruction[]) {
    if (
      instructions.some((i) => i.content?.video && !i.content.video.preview)
    ) {
      for (const el of targetEls) {
        for (const imageEl of this.getContentElements(el, "image")) {
          for (const video of Array.from(
            imageEl.querySelectorAll("video.object"),
          ) as HTMLVideoElement[]) {
            if (!(video as any).__sdMovie) {
              video.currentTime = 0;
              this.startMovie(video);
            }
          }
        }
      }
    }
    const epoch = instructions.find(({ content }) => content?.morph)?.content?.morph?.epoch;
    for (const el of targetEls) {
      for (const { els } of this.pictureTargets(el)) {
        for (const contentEl of els) {
          for (const child of Array.from(contentEl.children)) {
            const shown = shownOf(child);
            if (shown) {
              shown.write.owner = this;
              if (epoch !== undefined) {
                renewMorph(child, epoch);
              }
            }
          }
        }
      }
    }
  }

  protected async writeImage(
    target: string,
    instructions: WriteImageInstruction[],
    startTime?: number,
    elements?: string[],
    decision?: WriteDecision,
    { reportsExit, bends, settles, returns, travels = [] }: Pick<WriteImageParams, "reportsExit" | "bends" | "settles" | "returns" | "travels"> = {},
  ) {
    const targetEls = this.writeTargets(target, elements);
    if (settles) {
      targetEls.forEach(endLayerSteps);
    }
    const drawnBefore = targetEls.filter((el) => this._staleImageTargets.delete(el));
    const sig = imageSignature(instructions, travels);
    const leftover = leftoverPictures(instructions, drawnBefore, (el) =>
      this.pictureTargets(el).flatMap(({ els }) => els),
    );
    leftover.forEach((el) => this.clearImageLayers(el));
    const holding =
      this._clearing.size > 0 &&
      targetEls.some((el) =>
        this.pictureTargets(el).some(({ els }) =>
          els.some((contentEl) => Array.from(contentEl.children).some((child) => this._clearing.has(child as HTMLElement))),
        ),
      );
    if (
      (decision === "same" && leftover.length === 0) ||
      (decision == null &&
        !holding &&
        targetEls.length > 0 &&
        targetEls.every(
          (el) =>
            (el as any).__sdImg === sig &&
            (el as any).__sdImgRev === ((el as any).__sdRev ?? 0),
        ))
    ) {
      this.keepImages(targetEls, instructions);
      return;
    }
    for (const el of targetEls) {
      (el as any).__sdImg = sig;
      (el as any).__sdImgRev = (el as any).__sdRev ?? 0;
    }
    const targetPlayers: AnimationPlayer[] = [];
    const now = this.preciseNow(this.documentNow());
    const step = { startTime, now, due: now + PREPARED_FRAME_MS, players: targetPlayers, presence: this._presence, returns: new Set(returns), settle: (own: globalThis.Animation) => this.dropSettledAnimation(own) };
    const enterEffects: ImageEffect[] = [];
    const exitEffects: ImageEffect[] = [];
    const accompanied = new Set<HTMLElement>();
    const toDestroy: HTMLElement[] = [];
    const outgoing: HTMLElement[] = [];
    const layerHides: globalThis.Animation[] = [];
    const hiding: { pictureEl: HTMLElement; exits: ReturnType<AnimationPlayer["add"]> }[] = [];
    const starting: { pictureEl: HTMLElement; animation: globalThis.Animation; start: () => void }[] = [];
    const newMovies: { video: HTMLVideoElement; after: AnimationPlayer }[] = [];
    const hiddenMovies = new Map<HTMLVideoElement, ReturnType<AnimationPlayer["add"]>>();

    const applyStyle = this.applyStyle.bind(this);

    for (const targetEl of targetEls) {
      const contentTargets = this.pictureTargets(targetEl);
      const [{ els: imageEls }, { els: maskEls }] = contentTargets;
      const nextStep = layerSteps(targetEl, instructions, [...imageEls, ...maskEls], targetPlayers, () => new AnimationPlayer(this._theme, this._hold));
      if (instructions.length === 0) {
        for (const contentEl of [...imageEls, ...maskEls]) {
          if (decision == null && !reportsExit && this.holdClear(contentEl)) {
            continue;
          }
          this._swaps.removing(contentEl);
          this.releaseMovies(contentEl);
          this.morphs?.releaseWithin(contentEl);
          endTravelsWithin(contentEl);
          for (const child of Array.from(contentEl.children)) {
            this.forgetIdsWithin(child);
          }
          contentEl.replaceChildren();
        }
        continue;
      }
      for (const [i, instruction] of instructions.entries()) {
        const written = nextStep(instruction);
        const { player: after, pictures: pictureEls } = written;
        const together =
          instruction.control === "animate" ? new AnimationPlayer(this._theme, this._hold, after) : undefined;
        if (together) {
          targetPlayers.push(together);
        }
        const targetAnimations: globalThis.Animation[] = [];
        const replaced = new ReplacedPictures(instruction, (el) => this.removePicture(el));
        for (const animation of instruction.targetAnimations ?? []) {
          const els = animation.arm == null ? [targetEl] : this.findTargetElements(animation.arm);
          const player = animation.arm == null ? after : together;
          if (!player) {
            for (const el of els) {
              addAnimationEffects(enterEffects, el, [animation], after);
              accompanied.add(el);
            }
            continue;
          }
          const effects: ImageEffect[] = [];
          for (const el of els) {
            addAnimationEffects(effects, el, [animation]);
          }
          const created = playLayerStep(targetEl, animation, effects, { ...step, player, arrivals: instruction.arrivals, written, replaced: replaced.forContent });
          if (player === after) {
            targetAnimations.push(...created);
          } else {
            for (const el of els) {
              this._presence.follow(el, created.filter(({ effect }) => (effect as KeyframeEffect).target === el));
            }
          }
        }
        const content = instruction.content;
        if (!content) {
          const travel = travels.find((each) => each.instruction === i);
          if (travel) {
            const timing = { ...travel.timing, fill: "backwards" as const };
            const mover = movesPicture(travel)
              ? new AnimationPlayer(this._theme, this._hold)
              : undefined;
            if (mover) {
              targetPlayers.push(mover);
            }
            const delayed = Number(getEffectTiming(timing).delay ?? 0) > 0;
            for (const pictureEl of pictureEls) {
              if (mover && delayed) {
                const animation = mover.addKeyframes(pictureEl, [], timing);
                const start = scheduleTravel(
                  pictureEl,
                  travel,
                  { animation, drop: () => mover.remove(animation) },
                  travels,
                );
                starting.push({ pictureEl, animation, start });
                continue;
              }
              travelPicture(pictureEl, travel, (keyframes) => {
                if (!mover) {
                  return undefined;
                }
                const animation = mover.addKeyframes(pictureEl, keyframes, timing);
                return { animation, drop: () => mover.remove(animation) };
              }, travels);
            }
          }
          if (instruction.control === "show") {
            for (const pictureEl of pictureEls) {
              placePicture(pictureEl, instruction.framing);
            }
          }
          if (travel || instruction.control === "show") {
            this.morphs?.requestRelayout();
          }
          if (instruction.control === "hide") {
            layerHides.push(...targetAnimations);
            for (const pictureEl of pictureEls) {
              hiding.push({ pictureEl, exits: targetAnimations });
            }
            for (const imageEl of imageEls) {
              for (const video of Array.from(imageEl.querySelectorAll("video"))) {
                hiddenMovies.set(video, [...(hiddenMovies.get(video) ?? []), ...targetAnimations]);
              }
            }
          }
          continue;
        }
        const morphGroup = this.preparedGroup(instruction, (targetEl as any).__sdId ?? target) ?? new MorphGroup();
        const kept = this.keptPictures(instruction, contentTargets);
        const write =
          instruction.control === "show" && !content.video
            ? { count: contentTargets.reduce((count, { els }) => count + els.length, 0), owner: this }
            : undefined;
        const previousHideAnimations = content.previousHideAnimations ?? [];
        const retire = (prevSpanEls: HTMLElement[]) => {
          for (const prevSpanEl of replaced.leaving(prevSpanEls)) {
            if (previousHideAnimations.length === 0) {
              haltPicture(prevSpanEl);
              continue;
            }
            if (!outgoing.includes(prevSpanEl)) {
              outgoing.push(prevSpanEl);
            }
            addAnimationEffects(
              exitEffects,
              prevSpanEl,
              previousHideAnimations,
              after,
            );
            if (!toDestroy.includes(prevSpanEl)) {
              toDestroy.push(prevSpanEl);
            }
          }
        };
        for (const { els, property } of contentTargets) {
          for (const contentEl of els) {
            const keptSpanEl = kept?.get(contentEl);
            const prevSpanEls = (Array.from(contentEl.children) as HTMLElement[]).filter(
              (el) => el !== keptSpanEl,
            );
            for (const prevSpanEl of prevSpanEls) {
              setShown(prevSpanEl, undefined);
            }
            if (keptSpanEl) {
              this._clearing.delete(keptSpanEl);
              renewMorph(keptSpanEl, content.morph?.epoch);
              placePicture(keptSpanEl, instruction.framing);
              setShown(keptSpanEl, { key: shownPicture(property, content), write: write! });
              retire(prevSpanEls);
              continue;
            }
            const video =
              content.video && property === "background_image"
                ? content.video
                : undefined;
            const base = `${(targetEl as any).__sdId ?? target}:${property}:${els.indexOf(contentEl)}`;
            const prepared = !video ? this.takePrepared(instruction, property, base, contentEl) : undefined;
            if (prepared) {
              appendImageObjects(prepared.span, content.sources ?? (content.src ? [content.src] : []));
            }
            const newSpanEl = prepared
              ? prepared.span
              : video
              ? createVideoElement(
                  contentEl,
                  property,
                  content.background,
                  content.imageNames,
                  {
                    src: this.getVideoSrc(video.src),
                    fileSrc: video.src,
                    loop: video.loop,
                    muted: video.muted,
                    preview: video.preview,
                  },
                  applyStyle,
                )
              : createImageElement(
                  contentEl,
                  property,
                  content.background,
                  content.imageNames,
                  content.sources ?? (content.src ? [content.src] : []),
                  applyStyle,
                );
            placePicture(newSpanEl, instruction.framing);
            setShown(newSpanEl, write && { key: shownPicture(property, content), write });
            const videoEl = newSpanEl.querySelector("video");
            if (videoEl && video) {
              (videoEl as any).__sdMixer = {
                mixer: video.mixer,
                mixerGain: video.mixerGain,
              };
            }
            if (videoEl && !video?.preview && instruction.control !== "hide") {
              newMovies.push({ video: videoEl, after });
            }
            (newSpanEl as any).__sdSrcs =
              content.video && !video
                ? content.srcs.filter((src) => src !== content.video?.src)
                : content.srcs;
            (newSpanEl as any).__sdPicture = pictureKey(target, content);
            const morph = instruction.control !== "hide" ? content.morph : undefined;
            const pictures = !video ? (content.pictures ?? []) : [];
            const composited = new Set(
              (property === "background_image" ? pictures : []).flatMap((picture) => picture.files.map((file) => file.src)),
            );
            (this.app.assets?.cache ?? this.app.assetCache)?.keepWhole(content.srcs.filter((src) => !composited.has(src)));
            if (prepared) {
              prepared.layer.release();
              this._adopted.push(prepared.layer);
            } else if (this.morphs && (morph || pictures.length > 0)) {
              mountPicture(
                this.morphs,
                newSpanEl,
                morph ?? { plays: [], epoch: 0 },
                content.background,
                property === "mask_image" ? "mask" : "background",
                base,
                morphGroup,
                pictures,
                false,
                { reach: this.pictureReach(target, instruction, instructions, this.batchPage(), this._batchOps, elements, travels) },
              );
            } else if (
              this.morphs &&
              instruction.control !== "hide" &&
              property === "background_image" &&
              !video
            ) {
              const single = singleFileSlicePicture(content);
              if (single) {
                const reach = this.pictureReach(
                  target,
                  instruction,
                  instructions,
                  this.batchPage(),
                  this._batchOps,
                  elements,
                  travels,
                );
                if (parseImageSlice(readElementImageSlice(newSpanEl))) {
                  mountPicture(
                    this.morphs,
                    newSpanEl,
                    { plays: [], epoch: 0 },
                    content.background,
                    "background",
                    base,
                    morphGroup,
                    [single],
                    false,
                    { reach },
                  );
                } else {
                  this._unslicedPictures.set(newSpanEl, {
                    background: content.background,
                    picture: single,
                    base,
                    reach,
                  });
                  this.watchStyleImages();
                }
              }
            }
            if (instruction.control === "show") {
              retire(prevSpanEls);
              addAnimationEffects(enterEffects, newSpanEl, content.enterAnimations, after);
            } else if (instruction.control === "hide") {
              addAnimationEffects(exitEffects, newSpanEl, content.exitAnimations, after);
              if (!toDestroy.includes(newSpanEl)) {
                toDestroy.push(newSpanEl);
              }
            } else if (instruction.control === "animate") {
              addAnimationEffects(enterEffects, newSpanEl, content.enterAnimations);
            }
          }
        }
      }
    }

    const timed = startTime != null;
    if (targetPlayers.some((player) => player.endTimeUndelayed > 0)) {
      startTime ??= Number(document.timeline.currentTime);
    }
    const ended = new Set<globalThis.Animation>();
    const endWaiters = new Set<() => void>();
    const onExitEnd = (animation: globalThis.Animation) => {
      ended.add(animation);
      for (const check of [...endWaiters]) {
        check();
      }
    };
    const targetsPlayed = new Map(
      targetPlayers.map((player) => [player, player.play(startTime, onExitEnd, timed)]),
    );
    for (const { video, after } of newMovies) {
      void targetsPlayed.get(after)?.then(() => this.startMovie(video));
    }
    const exiting = new Map<HTMLElement, ReturnType<AnimationPlayer["add"]>>();
    const playEffects = (
      effects: ImageEffect[],
      created?: Map<HTMLElement, ReturnType<AnimationPlayer["add"]>>,
      onEnd?: (animation: globalThis.Animation) => void,
    ) => {
      const sequenced = new Map<AnimationPlayer | undefined, AnimationPlayer>();
      const players: { after?: AnimationPlayer; player: AnimationPlayer }[] = [];
      for (const e of effects) {
        let player = sequenced.get(e.after);
        if (!player) {
          player = new AnimationPlayer(this._theme, this._hold);
          sequenced.set(e.after, player);
          players.push({ after: e.after, player });
        }
        const animations = player.add(e);
        created?.set(e.element, [...(created.get(e.element) ?? []), ...animations]);
      }
      return players.map(({ after, player }) =>
        player.play(
          startTime == null
            ? undefined
            : startTime + (after?.endTimeUndelayed ?? 0),
          onEnd,
          timed,
        ),
      );
    };
    const entering = new Map<HTMLElement, ReturnType<AnimationPlayer["add"]>>();
    const played = Promise.all([
      ...targetsPlayed.values(),
      ...playEffects(enterEffects, entering),
      ...playEffects(exitEffects, exiting, onExitEnd),
    ]);
    this._swaps.played(targetEls, { players: targetPlayers, entering, exiting, hides: layerHides });
    for (const el of accompanied) {
      this._presence.follow(el, entering.get(el) ?? []);
    }
    const exitsOf = (el: HTMLElement) =>
      [...exiting].flatMap(([target, animations]) =>
        target === el || el.contains(target) ? animations : [],
      );
    const exitsEnded = (exits: globalThis.Animation[]): Promise<void> => {
      if (exits.length === 0) {
        return played.then(() => undefined);
      }
      return Promise.race([
        played.then(() => undefined),
        new Promise<void>((resolve) => {
          const check = () => {
            if (exits.every((exit) => ended.has(exit))) {
              endWaiters.delete(check);
              resolve();
            }
          };
          endWaiters.add(check);
          check();
        }),
      ]);
    };
    for (const el of outgoing) {
      this.freezeWhenExitStarts(el, exiting.get(el) ?? []);
    }
    for (const { pictureEl, exits } of hiding) {
      this.whenExitStarts(pictureEl, exits, () => haltPicture(pictureEl));
    }
    for (const { pictureEl, animation, start } of starting) {
      this.whenExitStarts(pictureEl, [animation], () => {
        start();
        this.morphs?.requestRelayout();
      });
    }
    const removals = [
      ...toDestroy.map((el) => exitsEnded(exitsOf(el)).then(() => this.removePicture(el))),
      ...[...hiddenMovies].map(([video, exits]) =>
        exitsEnded(exits).then(() => {
          const span = video.closest("span.instance");
          this.releaseMovies(video);
          endTravelsWithin(span ?? video);
          this.forgetIdsWithin(span ?? video);
          (span ?? video).remove();
        }),
      ),
    ];
    const removed = Promise.all([played, ...removals]);
    if (!reportsExit) {
      await (bends ? this.bendEnded(instructions, targetEls, toDestroy, removed) : removed);
      return;
    }
    const shown = targetEls.flatMap((targetEl) =>
      [...this.getContentElements(targetEl, "image"), ...this.getContentElements(targetEl, "mask")].flatMap(
        (contentEl) =>
          (Array.from(contentEl.children) as HTMLElement[]).map((element) => ({ element, target: targetEl })),
      ),
    );
    removed.catch((error) => {
      console.error("a hidden picture could not be removed", error);
    });
    await Promise.race([removed, whenUnseen(shown, removed)]);
  }

  protected async bendEnded(
    instructions: WriteImageInstruction[],
    targetEls: readonly HTMLElement[],
    leaving: readonly HTMLElement[],
    removed: Promise<unknown>,
  ): Promise<void> {
    const span = Math.max(
      0,
      ...instructions.flatMap((instruction) =>
        (instruction.content?.morph?.plays ?? [])
          .filter((play) => play.timing.trigger === "change")
          .map((play) => Math.max(0, play.timing.delay || 0) + Math.max(0, play.timing.duration || 0)),
      ),
    );
    const morphs = this.morphs;
    if (!(span > 0) || !morphs) {
      await removed;
      return;
    }
    const pictures = targetEls.flatMap((targetEl) =>
      this.getContentElements(targetEl, "image").flatMap((contentEl) =>
        Array.from(contentEl.children).filter((child) => !leaving.includes(child as HTMLElement)),
      ),
    );
    await Promise.all([removed, morphs.after(span, pictures)]);
    await morphs.after(0, pictures);
  }

  protected freezeWhenExitStarts(
    el: HTMLElement,
    exits: ReturnType<AnimationPlayer["add"]>,
  ) {
    this.whenExitStarts(el, exits, () => {
      this.morphs?.freezeWithin(el);
      haltPicture(el);
    });
  }

  protected whenExitStarts(
    el: HTMLElement,
    exits: ReturnType<AnimationPlayer["add"]>,
    run: () => void,
  ) {
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    const startOf = (exit: globalThis.Animation, now: number) =>
      exit.startTime != null
        ? Number(exit.startTime)
        : exit.currentTime != null
          ? now - Number(exit.currentTime) / exit.playbackRate
          : NaN;
    const check = () => {
      if (!el.isConnected) {
        return;
      }
      const now = Number(doc.timeline?.currentTime);
      const starts = exits
        .map(
          (exit) =>
            startOf(exit, now) + Number(exit.effect?.getTiming?.().delay ?? 0),
        )
        .filter((at) => Number.isFinite(at));
      const at = starts.length > 0 ? Math.min(...starts) : -Infinity;
      if (!(now < at)) {
        run();
        return;
      }
      if (view?.requestAnimationFrame) {
        view.requestAnimationFrame(check);
      } else {
        setTimeout(check, Math.max(1, at - now));
      }
    };
    check();
  }

  private _tracksPreviewReplays = false;
  private _pendingPreviewReplay?: PreviewReplay;
  private _heldPreviewReplay?: PreviewReplay;

  holdDrawingAhead() {
    this._drawAhead.hold();
  }

  releaseDrawingAhead() {
    this._drawAhead.release();
  }

  beginPreviewReplay(playId?: number) {
    this._tracksPreviewReplays = true;
    this.cancelPreviewReplay();
    if (playId != null) this._pendingPreviewReplay = { id: playId };
  }

  cancelPreviewReplay(playId = this._pendingPreviewReplay?.id) {
    const pending = this._pendingPreviewReplay;
    if (!pending || pending.id !== playId) return;
    this._pendingPreviewReplay = undefined;
    pending.cutscene?.end(true);
  }

  confirmPreviewDisplay(playId: number | undefined, repeating: boolean) {
    const previous = this._heldPreviewReplay;
    if (playId != null) {
      const pending = this._pendingPreviewReplay;
      if (pending?.id !== playId) return;
      this._pendingPreviewReplay = undefined;
      this._heldPreviewReplay = pending;
      if (pending.cutscene) this.app.audio?.confirmPreviewMovie(pending.cutscene.video);
    } else {
      if (repeating) return;
      this._heldPreviewReplay = undefined;
    }
    previous?.cutscene?.end(true);
  }

  clearPreviewReplays() {
    this.cancelPreviewReplay();
    this.confirmPreviewDisplay(undefined, false);
  }

  protected async playCutscene(
    params: PlayCutsceneParams,
    epoch?: number,
  ): Promise<void> {
    const overlay = this.app.overlay as OverlayWithCutscene | undefined;
    if (!overlay || this._disposed) {
      return;
    }
    const pending = this._pendingPreviewReplay;
    const held = this._heldPreviewReplay;
    const replay = params.playId == null ? undefined
      : params.playId === pending?.id ? pending
        : params.playId === held?.id ? held : undefined;
    if (params.playId != null && this._tracksPreviewReplays && !replay) return;
    const behind = replay && replay === held ? pending?.cutscene : undefined;
    const preserve = replay && replay === pending ? held?.cutscene : undefined;
    if (behind) replay?.cutscene?.end(true);
    else if (!preserve || overlay.__sdCutscene !== preserve) this.endCutscene(true);
    const element = createCutsceneElement(overlay, {
      src: this.getVideoSrc(params.src),
      fileSrc: params.src,
      loop: params.loop,
      muted: params.muted,
      preview: params.preview,
    });
    if (behind) overlay.insertBefore(element, behind.element);
    const show = (cutscene: Cutscene) => {
      if (replay) replay.cutscene = cutscene;
      if (replay && replay === this._heldPreviewReplay) this.app.audio?.confirmPreviewMovie(cutscene.video);
      if (!behind) overlay.__sdCutscene = cutscene;
    };
    const release = (cutscene: Cutscene) => {
      if (replay?.cutscene === cutscene) replay.cutscene = undefined;
      if (overlay.__sdCutscene === cutscene) {
        overlay.__sdCutscene = this._heldPreviewReplay?.cutscene;
      }
      if (element.isConnected) {
        this.releaseMovies(element);
        element.remove();
      }
    };
    const video = element.querySelector("video") as HTMLVideoElement;
    if (params.preview) {
      const cutscene: Cutscene = {
        element,
        video,
        previewEpoch: epoch ?? 0,
        end: () => release(cutscene),
      };
      show(cutscene);
      return;
    }
    (video as any).__sdMixer = {
      mixer: params.mixer,
      mixerGain: params.mixerGain,
    };
    let transition: ReturnType<AnimationPlayer["add"]> = [];
    const playTransition = (animation: Animation) => {
      const player = new AnimationPlayer(this._theme, this._hold);
      transition = player.add({ element, animations: [animation] });
      return player.play().finally(() => {
        transition = [];
      });
    };
    const stopTransition = () => {
      for (const animation of transition) {
        try {
          animation.commitStyles();
        } catch {
        }
        animation.cancel();
      }
      transition = [];
    };
    let ending: (() => void) | undefined;
    const ended = new Promise<void>((resolve) => {
      ending = resolve;
    });
    const end = (immediate = false) => {
      stopTransition();
      if (immediate) {
        remove();
      }
      ending?.();
      ending = undefined;
    };
    const skip = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0 && overlay.__sdCutscene === cutscene) {
        skip(e);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isAdvanceKey(e) && overlay.__sdCutscene === cutscene) {
        skip(e);
      }
    };
    const onEnded = () => {
      if (!video.loop) {
        end();
      }
    };
    const win = overlay.ownerDocument.defaultView;
    const cutscene: Cutscene = { element, video, end };
    const remove = () => {
      element.removeEventListener("pointerdown", onPointerDown);
      win?.removeEventListener("keydown", onKeyDown, true);
      video.removeEventListener("ended", onEnded);
      release(cutscene);
    };
    show(cutscene);
    element.addEventListener("pointerdown", onPointerDown);
    win?.addEventListener("keydown", onKeyDown, true);
    video.addEventListener("ended", onEnded);
    if (params.enter) {
      const fades = params.enter.keyframes.some(
        (keyframe) => keyframe != null && "opacity" in keyframe,
      );
      if (fades) {
        element.style.opacity = "0";
      }
      await playTransition(params.enter);
      if (fades && ending) {
        element.style.removeProperty("opacity");
      }
    }
    if (ending) {
      this.startMovie(video);
    }
    await ended;
    if (element.isConnected && params.exit) {
      delete (video as any).__sdMovie;
      video.pause();
      await playTransition(params.exit);
    }
    remove();
  }

  protected endCutscene(immediate = false) {
    const overlay = this.app.overlay as OverlayWithCutscene | undefined;
    overlay?.__sdCutscene?.end(immediate);
  }

  protected skipWaitingCutscenes(supersededBy?: number) {
    for (let i = this._waitingBatches.length - 1; i >= 0; i -= 1) {
      const direct = this._waitingBatches[i]!.direct;
      const msg = direct?.msg as RequestMessage | undefined;
      if (!direct || !msg || !PlayCutsceneMessage.type.isRequest(msg)) {
        continue;
      }
      const epoch = (direct.msg as StreamMessage).epoch ?? 0;
      if (supersededBy !== undefined && !(msg.params.preview && epoch < supersededBy)) {
        continue;
      }
      this._waitingBatches.splice(i, 1);
      direct.settle?.resolve(PlayCutsceneMessage.type.result(null));
    }
  }

  protected endPreviewCutscene(msg: StreamMessage) {
    if (typeof msg.epoch === "number") {
      this.skipWaitingCutscenes(msg.epoch);
    }
    const overlay = this.app.overlay as OverlayWithCutscene | undefined;
    const shown = overlay?.__sdCutscene?.previewEpoch;
    if (
      shown !== undefined &&
      typeof msg.epoch === "number" &&
      msg.epoch > shown
    ) {
      this.endCutscene(true);
    }
  }

  protected getVideoSrc(fileSrc: string): string {
    const cache = this.app.assets?.cache ?? this.app.assetCache;
    return cache?.getVideoUrl(fileSrc) ?? fileSrc;
  }

  protected movies(): HTMLVideoElement[] {
    const overlay = this.app.overlay;
    if (!overlay) {
      return [];
    }
    return (
      Array.from(overlay.querySelectorAll("video.object")) as HTMLVideoElement[]
    ).filter((video) => (video as any).__sdMovie);
  }

  protected startMovie(video: HTMLVideoElement) {
    if (this._disposed || !video.isConnected) {
      return;
    }
    (video as any).__sdMovie = true;
    (video as any).__sdManager = this;
    delete (video as any).__sdSeek;
    this.anchorMovie(video, video.currentTime);
    if (!(video as any).__sdSettles) {
      (video as any).__sdSettles = true;
      const settle = (e: Event) =>
        (video as any).__sdManager?.settleMovie(video, e.type);
      for (const type of [
        "loadedmetadata",
        "durationchange",
        "seeked",
        "ended",
      ]) {
        video.addEventListener(type, settle);
      }
    }
    if (!this.app.paused) {
      this.playMovie(video);
    }
  }

  protected playMovie(video: HTMLVideoElement) {
    const route = (video as any).__sdMixer as
      | { mixer: string; mixerGain: number }
      | undefined;
    if (route) {
      this.app.audio?.connectMovie?.(video, route.mixer, route.mixerGain);
    }
    const played = video.play();
    played?.catch((e: unknown) => {
      if (
        (e as Error)?.name === "NotAllowedError" &&
        !video.muted &&
        (video as any).__sdMovie
      ) {
        video.muted = true;
        video.play()?.catch(() => {});
      }
    });
  }

  protected releaseMovies(root: Element) {
    const videos = (
      root.tagName === "VIDEO"
        ? [root]
        : Array.from(root.querySelectorAll("video"))
    ) as HTMLVideoElement[];
    for (const video of videos) {
      delete (video as any).__sdMovie;
      delete (video as any).__sdManager;
      delete (video as any).__sdSeek;
      video.pause();
      video.removeAttribute("src");
      video.load();
      this.app.audio?.disconnectMovie?.(video);
    }
  }

  protected _disposed = false;

  protected pauseMovies() {
    for (const video of this.movies()) {
      if (!video.paused) {
        video.pause();
      }
      const place = this.moviePlace(video, video.currentTime);
      this.anchorMovie(video, place.anchor);
      if (Math.abs(video.currentTime - place.element) > MOVIE_AT) {
        this.seekMovie(video, place.element);
      }
    }
  }

  protected resumeMovies() {
    for (const video of this.movies()) {
      if (!this.heldAtEnd(video)) {
        this.playMovie(video);
      }
    }
  }

  protected heldAtEnd(video: HTMLVideoElement): boolean {
    if (video.loop) {
      return false;
    }
    const span = this.movieSpan(video);
    return video.ended || (span !== undefined && video.currentTime >= span);
  }

  protected movieSpan(video: HTMLVideoElement): number | undefined {
    const duration = video.duration;
    if (Number.isFinite(duration) && duration > 0) {
      return duration;
    }
    const end = (video as any).__sdEnd;
    return typeof end === "number" && end > 0 ? end : undefined;
  }

  protected moviePlace(
    video: HTMLVideoElement,
    time: number,
  ): { anchor: number; element: number } {
    const span = this.movieSpan(video);
    if (video.loop && span !== undefined) {
      return { anchor: time, element: ((time % span) + span) % span };
    }
    const end = !video.loop && span !== undefined ? span : Infinity;
    const at = Math.min(Math.max(0, time), end);
    return { anchor: at, element: at };
  }

  protected anchorMovie(video: HTMLVideoElement, time: number) {
    const clock = this.app.clock?.elapsedTime;
    (video as any).__sdAnchor =
      clock != null ? { time, clock } : undefined;
  }

  protected clockTime(video: HTMLVideoElement): number {
    const anchor = (video as any).__sdAnchor as
      | { time: number; clock: number }
      | undefined;
    const clock = this.app.clock?.elapsedTime;
    return anchor && clock != null
      ? anchor.time + (clock - anchor.clock)
      : video.currentTime;
  }

  protected settleMovie(video: HTMLVideoElement, event: string) {
    if (!(video as any).__sdMovie) {
      return;
    }
    if (event === "ended") {
      (video as any).__sdEnd = video.currentTime;
      video.pause();
      this.anchorMovie(video, this.moviePlace(video, video.currentTime).anchor);
      return;
    }
    if (event === "seeked") {
      if (video.seeking) {
        return;
      }
      const asked = (video as any).__sdSeek as
        { time: number; span: number | undefined } | undefined;
      delete (video as any).__sdSeek;
      if (!asked) {
        return;
      }
      const landed = video.currentTime;
      if (landed >= asked.time - MOVIE_AT) {
        return;
      }
      if (this.movieSpan(video) === asked.span) {
        if (asked.span === undefined && landed > 0) {
          (video as any).__sdEnd = landed;
        } else {
          this.anchorMovie(video, this.moviePlace(video, landed).anchor);
          return;
        }
      }
    }
    if (this.app.paused) {
      this.placeMovie(video);
    } else {
      this._unsettledMovies.add(video);
    }
  }

  protected _unsettledMovies = new Set<HTMLVideoElement>();

  protected settleMovies() {
    if (!this._unsettledMovies.size) {
      return;
    }
    const videos = Array.from(this._unsettledMovies);
    this._unsettledMovies.clear();
    for (const video of videos) {
      if ((video as any).__sdMovie && (video as any).__sdManager === this) {
        this.placeMovie(video);
      }
    }
  }

  protected placeMovie(video: HTMLVideoElement) {
    const place = this.moviePlace(video, this.clockTime(video));
    this.anchorMovie(video, place.anchor);
    const outOfPlace = video.paused
      ? Math.abs(video.currentTime - place.element) > MOVIE_AT
      : this.movieGap(video, place.element) > MOVIE_IN_STEP;
    if (outOfPlace) {
      this.seekMovie(video, place.element);
    }
  }

  protected movieGap(video: HTMLVideoElement, time: number): number {
    const gap = Math.abs(video.currentTime - time);
    const span = this.movieSpan(video);
    return video.loop && span !== undefined ? Math.min(gap, span - gap) : gap;
  }

  protected seekMovie(video: HTMLVideoElement, time: number) {
    (video as any).__sdSeek = { time, span: this.movieSpan(video) };
    video.currentTime = time;
  }
}
