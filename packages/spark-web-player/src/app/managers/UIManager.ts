import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import AnimationPlayer, { getEffectTiming } from "../../../../spark-dom/src/classes/AnimationPlayer";
import LayoutMotion, { layoutRuleClasses, namesLayoutTransition, type LayoutBox, type LayoutChanges, type LayoutStart } from "../../../../spark-dom/src/classes/LayoutMotion";
import PresencePlayer from "../../../../spark-dom/src/classes/PresencePlayer";
import { createImageElement } from "../../../../spark-dom/src/utils/createImageElement";
import { copyPictureState, endTravelsWithin, haltPicture, pictureZoomReach, placePicture, scheduledTravelPreviews, scheduleTravel, travelAnimations, travelPicture, type TravelPreview } from "../../../../spark-dom/src/utils/placePicture";
import {
  createCutsceneElement,
  createVideoElement,
} from "../../../../spark-dom/src/utils/createVideoElement";
import { resolveAnimationTargets } from "../../../../spark-dom/src/utils/resolveAnimationTargets";
import { getCssTokenValue } from "../../../../spark-dom/src/utils/getCssTokenValue";
import { getElementContent } from "../../../../spark-dom/src/utils/getElementContent";
import { getHiddenUntilAnimation } from "../../../../spark-dom/src/utils/getHiddenUntilAnimation";
import { getRevealAnimation } from "../../../../spark-dom/src/utils/getRevealAnimation";
import { whenUnseen } from "../../../../spark-dom/src/utils/whenUnseen";
import { BeatMarks } from "../utils/BeatMarks";
import {
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
  STREAM_STACK_ATTRIBUTE,
} from "../../../../sparkdown/src/compiler/constants/dataAttributeProps";
import type { TextInstruction } from "../../../../spark-engine/src/game/core/types/Instruction";
import type { Animation } from "../../../../spark-engine/src/game/modules/ui/types/Animation";
import { AnimateElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { BatchElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { ObserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ObserveElementMessage";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { LayoutMotionMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/LayoutMotionMessage";
import { StyleImageMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import { StyleImagesMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImagesMessage";
import { MotionBeginMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MotionBeginMessage";
import { MotionEndedMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MotionEndedMessage";
import { scriptDriven, untilMotionEnds } from "../utils/motionEnded";
import {
  type PlayCutsceneParams,
  PlayCutsceneMessage,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/PlayCutsceneMessage";
import { SetThemeMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import {
  type ShowingParams,
  ShowingMessage,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import {
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
} from "../../../../spark-dom/src/utils/getStyleContent";
import { ColorSchemeHost } from "../ColorSchemeHost";
import { SkipCutsceneMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SkipCutsceneMessage";
import { EndLeaveMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/EndLeaveMessage";
import { SweepReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SweepReconcileMessage";
import { UnobserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UnobserveElementMessage";
import { UpdateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import {
  type LayeredPicture,
  type MorphImageContent,
  type WriteImageInstruction,
  WriteImageMessage,
  type WriteImageParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { WriteTextMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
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
import { answeredInBeat } from "../utils/answeredInBeat";
import { getCssPropertyNames } from "../../../../sparkle-style-transformer/src/utils/getCssPropertyNames";
import type { Clock } from "../../../../spark-engine/src/game/core/classes/Clock";
import type { StreamMessage } from "../../../../spark-engine/src/game/core/classes/Connection";
import { isAdvanceKey } from "../../../../spark-engine/src/game/core/utils/isAdvanceKey";
import { Manager } from "../Manager";
import type { LiveClip } from "./AudioManager";
import { MorphGroup, MorphPlayback, pictureGauge, type MorphLayer, type PictureBitmap, type PictureGauge } from "../morph/MorphPlayback";
import { keyframesScale } from "@impower/spark-engine/src/game/modules/ui/utils/keyframeScale";
import { laidOutApart, reachesAcross } from "../utils/laidOutApart";
import { inert, MeasureFrame, type Replica } from "../utils/replicate";
import type { IApplication } from "../IApplication";
import { ConfigureAssetsMessage } from "../../../../spark-engine/src/game/modules/assets/classes/messages/ConfigureAssetsMessage";
import { DrawAheadMessage, type DrawAheadPicture } from "../../../../spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { DrawAhead } from "./DrawAhead";
import { getEventData } from "../utils/getEventData";
import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import {
  BeatMessage,
  type BeatParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeatMessage";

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
  BeatMessage.method,
  MotionBeginMessage.method,
  MotionEndedMessage.method,
  ObserveElementMessage.method,
  UnobserveElementMessage.method,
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

type WriteParams = { target: string; instructions: any[]; elements?: string[] };

interface HeldState {
  txt?: string;
  txtRev?: number;
  all?: unknown[];
  allRev?: number;
  img?: string;
  imgRev?: number;
  leaves: boolean;
  empty: boolean;
}

interface PendingBeat {
  params: BeatParams;
  ops: IMessage[];
  plan: Map<IMessage, WriteDecision>;
  at: number;
  lag: number;
  timer?: ReturnType<typeof setTimeout>;
  owner: UIManager;
  drawing?: MorphLayer[];
  drawTimer?: ReturnType<typeof setTimeout>;
  veil?: boolean;
  leaving?: boolean;
  later?: LaterDrawing;
  late?: Set<string>;
  lateTimer?: ReturnType<typeof setTimeout>;
}

interface LaterDrawing {
  layers: MorphLayer[];
  pictures: Map<MorphLayer, string>;
  resized: Map<MorphLayer, MorphLayer>;
  srcs: string[];
  notes: Set<string>;
  late: Set<string>;
  lateShown: Set<MorphLayer>;
  release: () => void;
}

interface PinnedPictures {
  line?: number;
  late: Set<string>;
  lateShown: Set<MorphLayer>;
  srcs: string[];
  release: () => void;
}

type OverlayWithBeat = HTMLElement & { __sdBeat?: PendingBeat; __sdStaged?: StagedSwap; __sdPinnedSrcs?: string[] };

type Answer = Awaited<ReturnType<Manager["onReceiveRequest"]>>;

interface DirectOp {
  msg: IMessage;
  settle?: { resolve: (value: Answer | PromiseLike<Answer>) => void; reject: (reason: unknown) => void };
}

type Waiting = BeatParams & { direct?: DirectOp };

interface StagedSwap {
  owner: UIManager;
  params: BeatParams;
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

const HALTS_DRAWING_AHEAD = new Set([
  "ui/beat",
  "ui/batch",
  "ui/reconcile-begin",
  "ui/reconcile-sweep",
  "ui/create",
  "ui/destroy",
  "ui/move",
  "ui/layout",
  "ui/theme",
  "ui/write-image",
]);

const INTERRUPTS_DRAWING_AHEAD = new Set(["ui/update", "ui/animate", "ui/presence", "ui/write-text"]);

type OverlayWithShowing = HTMLElement & { __sdShowing?: Map<string, number> };

function showingMarks(counts: Map<string, number>, params: ShowingParams): [string, string | null][] {
  for (const [name, change] of Object.entries(params.changes)) {
    const count = (counts.get(name) ?? 0) + change;
    if (count === 0) {
      counts.delete(name);
    } else {
      counts.set(name, count);
    }
  }
  const value = [...counts]
    .filter(([, count]) => count > 0)
    .map(([name]) => name)
    .sort()
    .join(" ");
  const marks: [string, string | null][] = [[SHOWING_ATTRIBUTE, value || null]];
  if (params.line) {
    marks.push(
      [LINE_VARIANT_ATTRIBUTE, params.line.variant || null],
      [LINE_SPEAKER_ATTRIBUTE, params.line.speaker || null],
    );
  }
  return marks;
}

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

interface ImageEffect {
  element: HTMLElement;
  animations: Animation[];
  after?: AnimationPlayer;
}

const registerStyleImageProperty = (view: (Window & typeof globalThis) | null | undefined) => {
  const css = view?.CSS as { registerProperty?: (definition: { name: string; syntax: string; inherits: boolean }) => void } | undefined;
  if (typeof css?.registerProperty !== "function") {
    return;
  }
  try {
    css.registerProperty({ name: "--image", syntax: "*", inherits: false });
  } catch {
    return;
  }
};

const COMMIT_WAIT_LIMIT_MS = 1_000;

const HELD_REVEAL_MS = 3_600_000;

const PREPARED_FRAME_MS = 1000 / 60;

const PREPARED_FIRE_LIMIT_MS = 100;

const LATE_GRACE_MS = 100;

const UNENDED_SPEECH = 1e9;

interface Speech {
  clips?: { retime: () => void; stopHearing?: () => void };
}

let playSessions = 0;

const MOVIE_IN_STEP = 0.25;

const MOVIE_AT = 0.01;

function beatOps(params: BeatParams): IMessage[] {
  return params.messages.flatMap((message) =>
    BatchElementsMessage.type.isNotification(message as NotificationMessage)
      ? (((message as NotificationMessage).params as { messages?: IMessage[] })
          ?.messages ?? [])
      : [message],
  );
}

function remainingMs(el: Element, subtree: boolean): number {
  const animations = (el as Element & { getAnimations?: (options?: { subtree?: boolean }) => globalThis.Animation[] }).getAnimations?.({ subtree }) ?? [];
  return Math.max(
    0,
    ...animations.map((animation) => {
      const end = Number(animation.effect?.getComputedTiming().endTime);
      if (!Number.isFinite(end) || animation.playState === "finished" || animation.playState === "idle") {
        return 0;
      }
      if (animation.playState === "paused") {
        return Infinity;
      }
      return (end - Number(animation.currentTime ?? 0)) / Math.abs(animation.playbackRate || 1);
    }),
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

function movesPicture(instruction: WriteImageInstruction): boolean {
  if (!instruction.travel) {
    return false;
  }
  const { delay = 0, duration = 0 } = getEffectTiming(instruction.travel.timing);
  return Number(delay) > 0 || Number(duration) > 0;
}

const STYLE_SCOPE = "spark-web-player #game";

const PLAYER_ELEMENT = "spark-web-player";

const updatedOnly = (el: Element, created: Record<string, unknown> | null | undefined): string[] =>
  [...(((el as any).__sdUpdatedAttrs as Set<string> | undefined) ?? [])].filter(
    (name) =>
      name !== PRESENCE_ATTRIBUTE &&
      name !== "class" &&
      name !== "id" &&
      !(created && name in created) &&
      el.hasAttribute(name),
  );


const WRITTEN_STATE = [
  "__sdId",
  "__sdRev",
  "__sdLeafRev",
  "__sdCreate",
  "__sdAttrs",
  "__sdUpdatedAttrs",
  "__sdUpdatedContent",
  "__sdImg",
  "__sdImgRev",
  "__sdTxt",
  "__sdTxtRev",
  "__sdTxtAtOnce",
  "__sdAll",
  "__sdAllRev",
  "__sdLeaves",
  "__sdShows",
  "__sdSrcs",
  "__sdShowing",
];

interface RehearsedMount {
  span: HTMLElement;
  content: MorphImageContent;
  background: string;
  kind: "background" | "mask";
  base: string;
  group: MorphGroup;
  pictures: LayeredPicture[];
  reach?: { zoom?: number; scale?: number };
  instruction?: WriteImageInstruction;
}

function mountHeld(
  morphs: MorphPlayback,
  mount: RehearsedMount,
  reach: { zoom: number; scale: number },
  moves: TravelPreview[],
  extra: { base?: string; notes?: Set<string>; quiet?: boolean } = {},
): MorphLayer {
  const layer = mountPicture(morphs, mount.span, mount.content, mount.background, mount.kind, extra.base ?? mount.base, mount.group, mount.pictures, true, {
    reach: { zoom: Math.max(reach.zoom, mount.reach?.zoom ?? 1), scale: Math.max(reach.scale, mount.reach?.scale ?? 1) },
    ...(extra.notes ? { notes: extra.notes } : {}),
    ...(extra.quiet ? { quiet: true } : {}),
  });
  layer.prepareHeld(moves);
  return layer;
}

function hiddenWithin(el: HTMLElement, root: HTMLElement): boolean {
  const view = el.ownerDocument.defaultView;
  for (let at: HTMLElement | null = el; at && at !== root.parentElement; at = at.parentElement) {
    if (view?.getComputedStyle(at).display === "none") {
      return true;
    }
  }
  return false;
}

function resizedTwin(span: HTMLElement, twin: HTMLElement): boolean {
  if (twin.offsetWidth !== span.offsetWidth || twin.offsetHeight !== span.offsetHeight) {
    return true;
  }
  const shown = span.getBoundingClientRect();
  const settled = twin.getBoundingClientRect();
  if (Math.abs(shown.width - settled.width) > 0.5 || Math.abs(shown.height - settled.height) > 0.5) {
    return true;
  }
  const before = span.ownerDocument.defaultView?.getComputedStyle(span);
  const after = twin.ownerDocument.defaultView?.getComputedStyle(twin);
  return ["background-size", "mask-size", "-webkit-mask-size"].some(
    (property) => (before?.getPropertyValue(property) ?? "") !== (after?.getPropertyValue(property) ?? ""),
  );
}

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

class RehearsedMorphs {
  mounts: RehearsedMount[] = [];

  released = new Set<Element>();

  asked?: { instruction: WriteImageInstruction; base: string };

  mount(
    span: HTMLElement,
    content: MorphImageContent,
    background: string,
    kind: "background" | "mask",
    base: string,
    group: MorphGroup = new MorphGroup(),
    pictures: LayeredPicture[] = [],
    _held = false,
    ahead: { reach?: { zoom?: number; scale?: number } } = {},
  ): undefined {
    const asked = this.asked?.base === base ? this.asked : undefined;
    this.asked = undefined;
    this.mounts.push({
      span,
      content,
      background,
      kind,
      base,
      group,
      pictures,
      ...(ahead.reach ? { reach: ahead.reach } : {}),
      ...(asked ? { instruction: asked.instruction } : {}),
    });
    return undefined;
  }

  releaseWithin(root: Element) {
    this.released.add(root);
    for (const el of Array.from(root.querySelectorAll("*"))) {
      this.released.add(el);
    }
  }

  releases(el: Element): boolean {
    return this.released.has(el);
  }

  requestRelayout() {}

  beginPass() {}

  endPass() {}

  freezeWithin() {}

  adoptPrepared() {}

  undrawnWithin(): MorphLayer[] {
    return [];
  }
}

class RehearsalHold extends AnimationHold {
  added: globalThis.Animation[] = [];

  override add(animation: globalThis.Animation): Promise<unknown> {
    this.added.push(animation);
    return super.add(animation);
  }
}

let travelWrites = 0;

function instantAnimation(animation: Animation | undefined): boolean {
  if (!animation) {
    return true;
  }
  const { delay = 0, duration = 0, endDelay = 0 } = getEffectTiming(animation.timing ?? {});
  return Number(delay) <= 0 && Number(duration) <= 0 && Number(endDelay) <= 0;
}

function shownPicture(property: string, content: NonNullable<WriteImageInstruction["content"]>): string {
  const { enterAnimations, exitAnimations: _exit, previousHideAnimations: _hide, morph, ...drawn } = content;
  const entrance = enterAnimations?.length
    ? enterAnimations.map((animation) => ({
        ...animation,
        timing: { ...animation.timing, delay: undefined, duration: undefined },
      }))
    : null;
  return JSON.stringify([property, drawn, morph ? { ...morph, epoch: undefined } : null, entrance]);
}

interface ShownPicture {
  key: string;
  write: { count: number; owner: object };
}

function shownOf(el: Element): ShownPicture | undefined {
  return (el as Element & { __sdShows?: ShownPicture }).__sdShows;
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
  redraws: Map<MorphLayer, { group: MorphGroup; prepared?: MorphLayer }>;
}

type PictureSpan = HTMLElement & { __sdSrcs?: string[] };

const DRAWN_STYLES = ["background-image", "mask-image", "mask-size"];

function removeMorphHosts(span: HTMLElement): void {
  for (const host of Array.from(span.children)) {
    if (host.classList.contains("morph")) {
      host.remove();
    }
  }
}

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

function setShown(el: Element, shown: ShownPicture | undefined) {
  const holder = el as Element & { __sdShows?: ShownPicture };
  if (shown) {
    holder.__sdShows = shown;
  } else {
    delete holder.__sdShows;
  }
}

function drawsPicture(instruction: WriteImageInstruction): boolean {
  const content = instruction.content;
  return instruction.control !== "hide" && !!content && !content.video && (!!content.morph || (content.pictures?.length ?? 0) > 0);
}

function standsStill({ control, content, targetAnimations, travel }: WriteImageInstruction): boolean {
  return (
    control === "show" &&
    !travel &&
    !content?.video &&
    [...(targetAnimations ?? []), ...(content?.enterAnimations ?? []), ...(content?.previousHideAnimations ?? [])].every(instantAnimation)
  );
}

const PAINT_ONLY = new Set(["opacity", "filter", "background_color", "backgroundColor", "offset", "easing", "composite"]);

const MOVES_ONLY = /^\s*(?:none|(?:(?:translate|rotate)(?:3d|x|y|z)?\([^()]*\)\s*)+)$/i;

function movesInPlace({ control, content, framing, travel, targetAnimations }: WriteImageInstruction): boolean {
  return (
    control === "animate" &&
    !content &&
    !framing &&
    !travel &&
    (targetAnimations ?? []).every(({ keyframes }) =>
      (keyframes ?? []).every((frame) =>
        Object.entries(frame ?? {}).every(
          ([name, value]) =>
            PAINT_ONLY.has(name) || name === "translate" || name === "rotate" || (name === "transform" && typeof value === "string" && MOVES_ONLY.test(value)),
        ),
      ),
    )
  );
}

function imageSignature(instructions: WriteImageInstruction[]): string {
  const sig = JSON.stringify(
    instructions.every(standsStill)
      ? instructions.map(({ content, ...rest }) => ({ ...rest, content: content?.morph ? { ...content, morph: { ...content.morph, epoch: undefined } } : content }))
      : instructions,
  );
  if (!instructions.some(movesPicture)) {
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

export function pendingBeatImageSrcs(
  overlay: HTMLElement | null | undefined,
): string[] {
  const holder = overlay as OverlayWithBeat | null | undefined;
  const pinned = holder?.__sdPinnedSrcs ?? [];
  const pending = holder?.__sdBeat;
  if (!pending) {
    return [...pinned];
  }
  return [...new Set([...pinned, ...(pending.later?.srcs ?? []), ...[...beatOps(pending.params), ...(pending.params.waitsForPictures ?? [])].flatMap((op) =>
    WriteImageMessage.type.isRequest(op as RequestMessage)
      ? (op as ReturnType<typeof WriteImageMessage.type.request>).params.instructions.flatMap(
          (i) =>
            (i.content?.srcs ?? []).filter(
              (src): src is string => typeof src === "string" && !!src,
            ),
        )
      : [],
  )])];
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

export default class UIManager extends Manager {
  protected _breakpoints: Record<string, number> = {};

  protected _theme: ThemeVariables = new Set();

  protected _hold = new AnimationHold();

  protected _layoutMotion = new LayoutMotion(this._hold);

  protected _originBoxes = new WeakMap<HTMLElement, LayoutBox | null>();

  protected _motion: { before: WeakSet<globalThis.Animation> } = { before: new WeakSet() };

  protected _presenting = 0;
  protected _presence = new PresencePlayer(this._hold);

  protected _heldAt?: number;

  protected _lag = 0;

  protected _hiding = new Set<Element>();

  protected _hidden = new WeakSet<Element>();

  protected _presenceTurn = new WeakMap<Element, Promise<void>>();

  protected _leaveCheck?: () => void;

  protected _leaveCut = false;

  protected get stagedSwap(): StagedSwap | undefined {
    return (this.app.overlay as OverlayWithBeat | undefined)?.__sdStaged;
  }

  protected set stagedSwap(staged: StagedSwap | undefined) {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    if (overlay) {
      overlay.__sdStaged = staged;
    }
  }

  protected _fresh?: { made: Set<Element>; initial: Set<Element> };

  protected _swapWait?: { beat: Waiting; timer: ReturnType<typeof setTimeout> | undefined; expired: boolean };

  protected _beatMarks = new BeatMarks();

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
    busy: () => this.busy(),
    seconds: () => this.drawSeconds(),
    box: (picture) =>
      [
        this.app.overlay?.ownerDocument.defaultView?.devicePixelRatio ?? 1,
        ...this.findTargetElements(picture.target).flatMap((el) =>
          [el, ...this.getContentElements(el, "image"), ...this.getContentElements(el, "mask")].map((box) => `${box.offsetWidth}x${box.offsetHeight}`),
        ),
      ].join(" "),
    mount: (picture) => this.mountAhead(picture),
    unmount: (layers) => {
      for (const layer of layers) {
        const span = layer.span;
        layer.dispose();
        span.remove();
      }
    },
  });

  protected _prepared = new Map<WriteImageInstruction, Map<string, HTMLElement>>();

  protected _pins: PinnedPictures[] = [];

  protected _replica?: Replica;

  protected _themeKey = getThemeKey([]);

  protected _listeners: Record<string, Record<string, (event: Event) => void>> =
    {};

  protected _elements = new Map<string, HTMLElement>();

  protected _staleIds = new Set<string>();

  protected _passRedraws = false;

  protected _staleImageTargets = new Set<HTMLElement>();

  protected _staleTextTargets = new Set<HTMLElement>();

  protected _placeCursor = new Map<Element, Element>();

  protected _passBegun = false;

  protected _decision?: WriteDecision;

  override async onInit() {
    await super.onInit();
    const overlay = this.app.overlay;
    if (overlay?.parentElement) {
      MeasureFrame.for(overlay);
    }
    registerStyleImageProperty(overlay?.ownerDocument.defaultView);
    const morphs = this.morphs;
    if (morphs && overlay) {
      const leftOut = this.leftOut(overlay);
      morphs.askGame = (key) => this.app.emit(MorphNeedMessage.type.notification({ key }));
      morphs.reportStill = (params) => this.app.emit(MorphStillMessage.type.notification(params));
      morphs.keepWhole = (srcs) => (this.app.assets?.cache ?? this.app.assetCache)?.keepWhole(srcs);
      morphs.placeholders = this.app.placeholders === true;
      morphs.frameBudget = () => (this.app.assets?.cache ?? this.app.assetCache)?.predictionRoom ?? Infinity;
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
    this._passRedraws = !content;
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

  protected clearWrittenText(el: HTMLElement, all = false) {
    for (const leaf of [
      ...this.getContentElements(el, "text"),
      ...this.getContentElements(el, "stroke"),
    ]) {
      if (all) {
        leaf.replaceChildren();
      } else {
        this.removeWritten(leaf);
      }
    }
    (el as any).__sdWait?.cancel();
    delete (el as any).__sdWait;
    delete (el as any).__sdTxt;
    delete (el as any).__sdTxtRev;
    (el as any).__sdAll = [];
    (el as any).__sdAllRev = (el as any).__sdLeafRev ?? 0;
  }

  protected removeWritten(leaf: HTMLElement) {
    for (const child of Array.from(leaf.children)) {
      if (!(child as any).__sdId) {
        child.remove();
      }
    }
  }

  protected clearImageLayers(el: HTMLElement) {
    for (const tag of ["image", "mask"]) {
      for (const contentEl of this.getContentElements(el, tag)) {
        for (const child of Array.from(contentEl.children) as HTMLElement[]) {
          endTravelsWithin(child);
          if (!(child as any).__sdId) {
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

  protected removePicture(el: HTMLElement) {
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
      this.releaseMovies(el);
      this.morphs?.releaseWithin(el);
      endTravelsWithin(el);
      this._presence.endWithin(el);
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
    this._morphClockSeen = undefined;
  }

  protected _morphClockSeen?: number;

  override onUpdate(time: Clock) {
    const elapsed = time.elapsedTime;
    const seen = this._morphClockSeen;
    this._morphClockSeen = elapsed;
    if (seen !== undefined && elapsed > seen) {
      this.morphs?.advance(elapsed - seen);
    }
    this.settleMovies();
  }

  protected _imageHolders = new Set<HTMLElement>();

  protected _styleImageSampled = new WeakMap<HTMLElement, string>();

  protected _styleImagesAsked = new Map<string, number>();

  protected _styleImagesFrame?: object;

  protected holdImage(holder: HTMLElement) {
    this._imageHolders.add(holder);
    this._styleImageSampled.delete(holder);
    this.watchStyleImages();
  }

  protected watchStyleImages() {
    if (this._styleImagesFrame || this._imageHolders.size === 0 || this._disposed) {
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

  protected async answerStyleImages(elements: readonly string[]): Promise<Record<string, string>> {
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

  protected sampleStyleImage(
    holder: HTMLElement,
    sampled = this._styleImageSampled,
  ): { picture: string; last: string | undefined } {
    const view = holder.ownerDocument.defaultView;
    const picture = view ? readCssPictureName(view.getComputedStyle(holder).getPropertyValue("--image")) : "";
    const last = sampled.get(holder);
    sampled.set(holder, picture);
    return { picture, last };
  }

  protected readStyleImages(
    asked?: ReadonlySet<string>,
    askedSampled = this._styleImageSampled,
  ): Record<string, string> {
    const values: Record<string, string> = {};
    for (const holder of this._imageHolders) {
      const id = this.styleImageHolderId(holder);
      if (id === undefined || !holder.isConnected) {
        continue;
      }
      if (!asked && this.withinStaged(holder)) {
        continue;
      }
      if (asked?.has(id)) {
        values[id] = this.sampleStyleImage(holder, askedSampled).picture;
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
    return values;
  }

  protected reportArrivingStyleImages(arriving: HTMLElement) {
    for (const holder of this._imageHolders) {
      const id = this.styleImageHolderId(holder);
      if (id === undefined || !holder.isConnected || !(arriving === holder || arriving.contains(holder))) {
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
      this._heldAt = this.documentNow();
    }
    this._hold.pause();
    this.scheduleCommit();
    this.morphs?.setPaused(true);
    this.pauseMovies();
  }

  override onUnpause() {
    if (this._heldAt != null) {
      this._lag += this.documentNow() - this._heldAt;
      this._heldAt = undefined;
    }
    this._hold.resume();
    this.morphs?.setPaused(false);
    this._speech?.clips?.retime();
    this.resumeMovies();
    this.scheduleCommit();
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
    this.unwatchStyleImages();
    this._motion = { before: new WeakSet() };
    const beating = (this.app.overlay as OverlayWithBeat | undefined)?.__sdBeat;
    if (beating?.owner === this) {
      beating.later?.release();
    }
    this.releasePins();
    this._drawAhead.dispose();
    this.endSpeech();
    this._layoutMotion.settle();
    this._presence.endAll();
    this._hiding.clear();
    this._leaveCheck = undefined;
    this._leaveCut = false;
    this._unfired?.drop();
    this._hold.release();
    for (const id of Object.keys(this._listeners)) {
      this.removeListeners(id);
    }
    this._listeners = {};
    this._elements.clear();
    this._followed.clear();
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
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    const pending = overlay?.__sdBeat;
    if (overlay && pending?.owner === this) {
      overlay.__sdBeat = undefined;
      clearTimeout(pending.timer);
      clearTimeout(pending.drawTimer);
      clearTimeout(pending.lateTimer);
      morphs?.abandonPrepared();
      this._beatMarks.dropped(pending.params);
      for (const op of pending.ops) {
        if (answeredInBeat(op)) {
          this.app.answer(
            op as RequestMessage,
            Promise.reject(new Error("the beat was called off")),
          );
        }
      }
    }
    this.dropStaged();
    for (const waiting of this._waitingBeats.splice(0)) {
      if (waiting.direct) {
        waiting.direct.settle?.reject(new Error("the beat was called off"));
      } else {
        this._beatMarks.dropped(waiting);
      }
    }
    this.liftVeil();
    this._beatMarks.clear();
    this.discardAllPrepared();
    MeasureFrame.release(overlay);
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
        if (holdsBottom()) {
          hold(observer?.takeRecords() ?? []);
        }
      },
    };
    (el as any).__sdFollow = follow;
    this._followed.add(el);
    const atEnd = () =>
      el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_END_SLACK_PX;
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
          !child.hasAttribute(STREAM_RESERVED_ATTRIBUTE) && "offsetTop" in child && !this.staged(child),
      );
    const entries = () =>
      el.matches(BOTTOM_STREAM)
        ? placed(el)
        : placed(el).flatMap((child) => (child.matches(BOTTOM_STREAM) ? placed(child) : []));
    const layoutTop = (node: HTMLElement) => offsetTopOf(node) - offsetTopOf(el);
    const jump = (top: number) => {
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top, behavior: "instant" });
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
        jump(el.scrollHeight - el.clientHeight);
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
      follow.moving = true;
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        el.scrollTop = el.scrollHeight;
      }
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
      observer = new Observer(hold);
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

  protected _waitingBeats: Waiting[] = [];

  protected _runningDirect = false;

  protected _draining = false;

  protected _applying = 0;

  protected receiveBeat(params: BeatParams) {
    this._beatReceived = true;
    clearTimeout(this._clearingTimer);
    this._clearingTimer = undefined;
    this._beatMarks.received(params);
    this._waitingBeats.push(params);
    this.drainWaiting();
  }

  protected busy(): boolean {
    return (
      this._waitingBeats.length > 0 ||
      this._applying > 0 ||
      !!this._unfired ||
      !!this._veil ||
      !!(this.app.overlay as OverlayWithBeat | undefined)?.__sdBeat
    );
  }

  get beatWaiting(): boolean {
    return this.busy();
  }

  protected drawingPending(): boolean {
    const pending = (this.app.overlay as OverlayWithBeat | undefined)?.__sdBeat;
    return !!this._veil || (!!pending && pending.owner === this && (!!pending.drawing || !!pending.leaving));
  }

  protected drainWaiting() {
    if (this._draining || this._applying > 0) {
      return;
    }
    this._draining = true;
    try {
      while (this._waitingBeats.length > 0 && !this._unfired && !this.drawingPending()) {
        const next = this._waitingBeats.shift()!;
        this.flushPendingBeat();
        if (this._unfired || this.drawingPending()) {
          this._waitingBeats.unshift(next);
          break;
        }
        if (next.direct) {
          this.runDirect(next.direct);
          continue;
        }
        if (next.waitsForSwap) {
          const follower = this._waitingBeats[0];
          if (!follower && this.awaitSwap(next)) {
            this._waitingBeats.unshift(next);
            break;
          }
          this.endSwapWait();
          if (follower?.swap && !follower.direct) {
            this.stageSwap(follower, next);
          }
        }
        this.processBeat(next);
      }
    } finally {
      this._draining = false;
    }
  }

  protected awaitSwap(beat: Waiting): boolean {
    const waiting = this._swapWait;
    if (waiting?.beat === beat) {
      return !waiting.expired;
    }
    this.endSwapWait();
    const seconds = this.drawSeconds();
    const wait: NonNullable<UIManager["_swapWait"]> = {
      beat,
      expired: false,
      timer:
        seconds > 0
          ? setTimeout(() => {
              if (this._swapWait === wait) {
                wait.expired = true;
                this.drainWaiting();
              }
            }, seconds * 1000)
          : undefined,
    };
    this._swapWait = wait;
    return true;
  }

  protected endSwapWait(): void {
    clearTimeout(this._swapWait?.timer);
    this._swapWait = undefined;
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

  protected stageSwap(params: BeatParams, preceding: BeatParams): void {
    if (this.stagedSwap || params.sweep || preceding.sweep || !this.app.overlay || this.reshapes(beatOps(preceding))) {
      return;
    }
    const ops = beatOps(params);
    const split = this.splitSwap(ops, beatOps(preceding));
    if (!split) {
      return;
    }
    this.stagedSheet();
    const stagedOps = ops.filter((op) => split.staged.has(op));
    const plan = this.planBeat(stagedOps);
    const staged: StagedSwap = { owner: this, params, ops: split.staged, roots: new Set(), initial: [] };
    const fresh = { made: new Set<Element>(), initial: new Set<Element>() };
    this.stagedSwap = staged;
    this._fresh = fresh;
    this._applying += 1;
    try {
      for (const op of stagedOps) {
        const decision = plan.get(op);
        if (decision !== "skip") {
          this.applyBeatMessage(op, decision);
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

  protected revealStaged(params: BeatParams): StagedSwap | undefined {
    const staged = this.stagedSwap;
    if (!staged || staged.params !== params) {
      return undefined;
    }
    this.stagedSwap = undefined;
    for (const el of staged.roots) {
      el.removeAttribute(STAGED_ATTRIBUTE);
    }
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

  protected structuralSelectors(doc: Document): string[] {
    const selectors: string[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
      if ((sheet.ownerNode as Element | null)?.id === STAGED_ATTRIBUTE) {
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
          for (const effect of p.effects ?? []) {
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
    this.endSwapWait();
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

  protected prepareRedraw(
    layer: MorphLayer,
    span: HTMLElement,
    reach: { zoom: number; scale: number },
    moves: TravelPreview[],
    groups: Map<MorphGroup, MorphGroup>,
  ): MorphLayer | undefined {
    const overlay = this.app.overlay;
    const redraw = overlay && leftOutOf.get(overlay)?.redraws.get(layer);
    const args = mountArgs.get(layer);
    if (!redraw || !args || !this.morphs) {
      return undefined;
    }
    const [, content, background, kind, base, , pictures, , ahead] = args;
    const group = groups.get(redraw.group) ?? new MorphGroup();
    groups.set(redraw.group, group);
    this.discardRedraw(redraw);
    removeMorphHosts(span);
    const prepared = mountPicture(this.morphs, span, content, background, kind, base, group, pictures, true, {
      reach: { zoom: Math.max(reach.zoom, ahead?.reach?.zoom ?? 1), scale: Math.max(reach.scale, ahead?.reach?.scale ?? 1) },
    });
    prepared.prepareHeld(moves);
    redraw.prepared = prepared;
    return prepared;
  }

  protected discardRedraw(redraw: { prepared?: MorphLayer }): void {
    if (redraw.prepared) {
      this.discardPrepared(redraw.prepared.span);
      redraw.prepared = undefined;
    }
  }

  protected showRedraws(): void {
    const overlay = this.app.overlay;
    const leftOut = overlay && leftOutOf.get(overlay);
    for (const [layer, redraw] of [...(leftOut?.redraws ?? [])]) {
      const prepared = redraw.prepared;
      const old = layer.span as PictureSpan;
      if (!layer.active || !old.isConnected) {
        this.discardRedraw(redraw);
        leftOut!.redraws.delete(layer);
        continue;
      }
      if (!prepared?.active || !prepared.span.isConnected) {
        this.discardRedraw(redraw);
        continue;
      }
      leftOut!.redraws.delete(layer);
      const span = prepared.span as PictureSpan;
      const drawn = DRAWN_STYLES.map((name) => [name, span.style.getPropertyValue(name)] as const);
      span.style.cssText = old.style.cssText;
      for (const [name, value] of drawn) {
        span.style.setProperty(name, value);
      }
      span.__sdSrcs = old.__sdSrcs;
      setShown(span, shownOf(old));
      if (this._clearing.delete(old)) {
        this._clearing.add(span);
      }
      prepared.holdArea();
      old.after(span);
      for (const animation of old.getAnimations?.() ?? []) {
        const effect = animation.effect as KeyframeEffect | null;
        if (effect?.target === old) {
          effect.target = span;
        }
      }
      this.discardPrepared(old);
      prepared.release();
    }
  }

  protected processBeat(params: BeatParams, force = false) {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    const ops = beatOps(params);
    this.findArrivedPictures();
    const plan = this.planBeat(ops);
    if (this.stagedSwap?.params === params) {
      for (const op of this.stagedSwap.ops) {
        plan.set(op, "skip");
      }
    }
    const now = this.documentNow();
    const lag = this._heldAt != null ? this._lag : this.lag(now);
    const storyNow = now - (this.lag(now) - lag);
    const wait = params.swap ? 0 : this.waitToCommit(params, ops, plan, storyNow);
    const leaving = params.swap && !force ? this.leaveEnded(params.after ?? []) : undefined;
    const kept = this._replica;
    const prepared = overlay ? this.prepareDrawing(params, ops, plan) : { layers: [], unprepared: false };
    const later =
      overlay && !force && !prepared.unprepared ? this.drawLater(params, ops, plan, this._replica !== kept ? this._replica : undefined) : undefined;
    let drawing = [...prepared.layers, ...(later?.layers ?? [])].filter((layer) => !layer.drawn);
    const late = this.latePicturesIn(params.line, ops, plan);
    const lateShown = this.lateShownIn(params.line, ops, drawing);
    const lateLayers = drawing.filter((layer) => late.has(prepared.pictures?.get(layer) ?? "") || lateShown.has(layer));
    if (force) {
      for (const layer of drawing) {
        layer.overdue();
      }
      drawing = [];
    }
    const veil = prepared.unprepared;
    if (drawing.length === 0 && !veil) {
      this._beatMarks.ready(params);
    }
    if (!overlay || force || (wait <= 0 && drawing.length === 0 && !leaving)) {
      this.shiftBeat(params, ops, this.lag(now) - lag);
      this.applyBeat(params, ops, plan, veil, force || params.swap === true);
      this.pinLater(later, params.line);
      this.releasePinsOutside(params.line);
      if (force) {
        this._veil?.overdue();
      } else if (late.size > 0) {
        this._veil?.late(late);
      }
      return;
    }
    const pending: PendingBeat = {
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
    overlay.__sdBeat = pending;
    if (leaving) {
      pending.leaving = true;
      void leaving.then(() => {
        if (overlay.__sdBeat !== pending || !pending.leaving) {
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
        if (overlay.__sdBeat !== pending || !pending.drawing) {
          return;
        }
        pending.drawing = undefined;
        clearTimeout(pending.drawTimer);
        pending.drawTimer = undefined;
        clearTimeout(pending.lateTimer);
        pending.lateTimer = undefined;
        if (!pending.veil) {
          this._beatMarks.ready(params);
        }
        pending.owner.scheduleCommit();
        pending.owner.drainWaiting();
      };
      void Promise.all(drawing.map((layer) => layer.whenDrawn())).then(landed);
      if (lateLayers.length > 0) {
        pending.lateTimer = setTimeout(() => {
          pending.lateTimer = undefined;
          if (overlay.__sdBeat !== pending || !pending.drawing) {
            return;
          }
          for (const layer of lateLayers) {
            if (!layer.drawn) {
              layer.overdue();
            }
          }
          if (pending.drawing.every((layer) => layer.drawn)) {
            landed();
          }
        }, LATE_GRACE_MS);
      }
      const seconds = this.drawSeconds();
      if (seconds > 0) {
        pending.drawTimer = setTimeout(() => {
          if (overlay.__sdBeat !== pending || !pending.drawing) {
            return;
          }
          this.noteLate(pending.later);
          for (const layer of pending.drawing) {
            if (!layer.drawn) {
              layer.overdue();
            }
          }
          landed();
        }, seconds * 1000);
      }
    }
    this.scheduleCommit();
  }

  protected leaveEnded(after: readonly string[]): Promise<void> | undefined {
    const overlay = this.app.overlay;
    const view = overlay?.ownerDocument.defaultView;
    const layout = () => (overlay ? this._layoutMotion.moving(overlay) : []);
    const waiting = () =>
      after.flatMap((id) => {
        const el = this.peekElement(id);
        return el && el.isConnected && !this._hidden.has(el) ? [el] : [];
      });
    if (!overlay || !view?.requestAnimationFrame || (waiting().length === 0 && layout().length === 0)) {
      return undefined;
    }
    const giveUp = this.documentNow() + this.drawSeconds() * 1000;
    return new Promise((resolve) => {
      const check = () => {
        if (this._leaveCheck !== check) {
          return;
        }
        const hiding = waiting();
        const remaining = this._leaveCut
          ? 0
          : Math.max(
              0,
              ...hiding.map((el) => (this._hiding.has(el) ? remainingMs(el, true) : Infinity)),
              ...layout().map((el) => remainingMs(el, false)),
            );
        if (remaining > PREPARED_FRAME_MS && this.documentNow() < giveUp) {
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
    for (const el of this._hiding) {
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
    const pending = (this.app.overlay as OverlayWithBeat | undefined)?.__sdBeat;
    return (pending?.owner === this && pending.params.swap === true) || this._waitingBeats.some((waiting) => waiting.swap === true);
  }

  protected holdsDirect(): boolean {
    return this._applying === 0 && !this._runningDirect && (this.swapHeld() || this.drawingPending());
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

  protected prepareDrawing(
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
  ): { layers: MorphLayer[]; unprepared: boolean; pictures?: Map<MorphLayer, string> } {
    const morphs = this.morphs;
    const overlay = this.app.overlay;
    if (!morphs || !overlay) {
      return { layers: [], unprepared: false };
    }
    const drawn = ops.flatMap((op) => {
      const msg = op as RequestMessage;
      return WriteImageMessage.type.isRequest(msg) && plan.get(op) !== "skip" && plan.get(op) !== "same" ? msg.params.instructions.filter(drawsPicture) : [];
    });
    if (drawn.length === 0 && this.leavesPictures(morphs.layersIn(overlay), overlay, params, ops, plan)) {
      return { layers: [], unprepared: false };
    }
    const letGo = morphs.request(drawn.map((instruction) => instruction.content!));
    try {
      return this.measureDrawing(morphs, overlay, params, ops, plan, drawn.length > 0);
    } finally {
      letGo();
    }
  }

  protected drawLater(
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    sheets: Replica | undefined,
  ): LaterDrawing | undefined {
    const morphs = this.morphs;
    const overlay = this.app.overlay;
    const later = (params.waitsForPictures ?? []).filter(
      (op): op is RequestMessage<string, WriteImageParams> =>
        WriteImageMessage.type.isRequest(op as RequestMessage) && (op as RequestMessage<string, WriteImageParams>).params.instructions.some(drawsPicture),
    );
    const settling = params.settledBy ?? [];
    const choices = (params.settledPictures ?? []).filter(
      (op): op is RequestMessage<string, WriteImageParams> =>
        WriteImageMessage.type.isRequest(op as RequestMessage) && (op as RequestMessage<string, WriteImageParams>).params.instructions.some(drawsPicture),
    );
    if (
      !morphs ||
      !overlay?.parentElement ||
      (later.length === 0 && choices.length === 0 && (settling.length === 0 || morphs.layersIn(overlay).length === 0))
    ) {
      return undefined;
    }
    const targets = new Map<WriteImageInstruction, string>(
      later.flatMap((op) => op.params.instructions.filter(drawsPicture).map((instruction): [WriteImageInstruction, string] => [instruction, op.params.target])),
    );
    const letGo = [morphs.request([...targets.keys()].map((instruction) => instruction.content!))];
    let replica: Replica | undefined;
    try {
      const frame = MeasureFrame.for(overlay);
      const all = [...ops, ...settling, ...later];
      const decisions = this.planBeat(all);
      for (const [op, decision] of plan) {
        if (decision === "skip") {
          decisions.set(op, "skip");
        }
      }
      const rehearsal = this.rehearse(frame, params, all, decisions, (rehearsed) => {
        const styled = this.settledStylePictures(rehearsed, choices);
        for (const op of styled) {
          for (const instruction of op.params.instructions.filter(drawsPicture)) {
            targets.set(instruction, op.params.target);
          }
        }
        letGo.push(morphs.request(styled.flatMap((op) => op.params.instructions.filter(drawsPicture).map((instruction) => instruction.content!))));
        return styled;
      });
      if (!rehearsal) {
        return undefined;
      }
      replica = rehearsal.replica;
      const mounted = rehearsal.rehearsed.mounts
        .filter((mount) => mount.instruction && targets.has(mount.instruction) && mount.span.isConnected && !rehearsal.rehearsed.releases(mount.span))
        .map((mount) => ({ mount, zoom: pictureZoomReach(mount.span), moves: scheduledTravelPreviews(mount.span) }));
      const shown =
        settling.length > 0
          ? morphs.layersIn(overlay).flatMap((layer) => {
              const twin = rehearsal.replica.of(layer.span);
              const args = mountArgs.get(layer);
              if (!twin?.isConnected || !args || rehearsal.rehearsed.releases(twin)) {
                return [];
              }
              const spot = twin.cloneNode(false) as HTMLElement;
              copyPictureState(twin, spot);
              twin.after(spot);
              return [{ layer, twin, spot, args, zoom: pictureZoomReach(spot), moves: scheduledTravelPreviews(spot) }];
            })
          : [];
      rehearsal.settle();
      for (const { mount } of mounted) {
        rehearsal.reveal(mount.span);
      }
      replica.align();
      const resized = shown.filter(({ layer, twin }) => !hiddenWithin(twin, replica!.root) && resizedTwin(layer.span, twin));
      for (const { spot } of shown) {
        if (!resized.some((entry) => entry.spot === spot)) {
          spot.remove();
        }
      }
      if ((mounted.length === 0 && resized.length === 0) || !frame.settled()) {
        return undefined;
      }
      const notes = new Set<string>();
      const pictures = new Map<MorphLayer, string>();
      for (const { mount, zoom, moves } of mounted) {
        const layer = mountHeld(morphs, mount, { zoom, scale: rehearsal.scaleOf(mount.span) }, moves, { base: `later:${mount.base}`, notes, quiet: true });
        pictures.set(layer, pictureKey(targets.get(mount.instruction!)!, mount.instruction!.content!));
      }
      const redrawn = new Map<MorphLayer, MorphLayer>();
      const spots = resized.map(({ spot }) => spot);
      const groups = new Map<MorphGroup, MorphGroup>();
      for (const { layer: live, twin, spot, args, zoom, moves } of resized) {
        const [, content, background, kind, base, liveGroup, drawn, , ahead] = args;
        const group = (liveGroup && groups.get(liveGroup)) ?? new MorphGroup();
        if (liveGroup) {
          groups.set(liveGroup, group);
        }
        const layer = mountPicture(morphs, spot, content, background, kind, `later:${base}`, group, drawn, true, {
          reach: {
            zoom: Math.max(zoom, live.sized.zoom, ahead?.reach?.zoom ?? 1),
            scale: Math.max(rehearsal.scaleOf(twin), live.sized.scale, ahead?.reach?.scale ?? 1),
          },
          notes,
          quiet: true,
        });
        layer.prepareHeld(moves);
        redrawn.set(layer, live);
      }
      const kept = replica;
      replica = undefined;
      let released = false;
      return {
        layers: [...pictures.keys(), ...redrawn.keys()],
        pictures,
        resized: redrawn,
        lateShown: new Set(),
        srcs: [...new Set([...targets.keys()].flatMap((instruction) => (instruction.content?.srcs ?? []).filter((src): src is string => typeof src === "string" && !!src)))],
        notes,
        late: new Set(),
        release: () => {
          if (!released) {
            released = true;
            for (const span of [...mounted.map(({ mount }) => mount.span), ...spots]) {
              this.discardPrepared(span);
            }
            kept.dispose();
            sheets?.settleSheets();
          }
        },
      };
    } finally {
      replica?.dispose();
      sheets?.settleSheets();
      for (const release of letGo) {
        release();
      }
    }
  }

  protected settledStylePictures(
    rehearsal: BeatRehearsal,
    choices: readonly RequestMessage<string, WriteImageParams>[],
  ): RequestMessage<string, WriteImageParams>[] {
    const chosen = new Map<string, string>();
    return choices.filter((choice) => {
      const id = choice.params.elements?.[0];
      const twin = id !== undefined ? rehearsal._elements.get(id) : undefined;
      if (!twin?.isConnected || hiddenWithin(twin, rehearsal.replica.root)) {
        return false;
      }
      let picture = chosen.get(id!);
      if (picture === undefined) {
        const view = twin.ownerDocument.defaultView;
        picture = view ? readCssPictureName(view.getComputedStyle(twin).getPropertyValue("--image")) : "";
        chosen.set(id!, picture);
      }
      return !!picture && choice.params.instructions.some((instruction) => instruction.content?.imageNames === picture);
    });
  }

  protected noteLate(later: LaterDrawing | undefined): void {
    for (const [layer, picture] of later?.pictures ?? []) {
      if (!layer.drawn) {
        later!.late.add(picture);
      }
    }
    for (const [copy, live] of later?.resized ?? []) {
      if (!copy.drawn) {
        later!.lateShown.add(live);
      }
    }
  }

  protected pinLater(later: LaterDrawing | undefined, line: number | undefined): void {
    if (!later) {
      return;
    }
    if (line === undefined) {
      later.release();
      return;
    }
    this.noteLate(later);
    const unpin = this.morphs?.pin(later.notes) ?? (() => {});
    later.release();
    const pinned: PinnedPictures = {
      line,
      late: later.late,
      lateShown: later.lateShown,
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

  protected releasePinsOutside(line: number | undefined): void {
    for (const pin of [...this._pins]) {
      if (line === undefined || pin.line !== line) {
        pin.release();
      }
    }
  }

  protected notePinnedSrcs(): void {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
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

  protected latePicturesIn(line: number | undefined, ops: IMessage[], plan: Map<IMessage, WriteDecision>): Set<string> {
    const late = new Set<string>();
    if (line === undefined || ops.some((op) => BeginReconcileMessage.type.isNotification(op as NotificationMessage))) {
      return late;
    }
    for (const picture of pictureKeys(ops.filter((op) => plan.get(op) !== "skip" && plan.get(op) !== "same"))) {
      for (const pin of this._pins) {
        if (pin.line === line && pin.late.delete(picture)) {
          late.add(picture);
        }
      }
    }
    return late;
  }

  protected lateShownIn(line: number | undefined, ops: IMessage[], drawing: readonly MorphLayer[]): Set<MorphLayer> {
    const late = new Set<MorphLayer>();
    if (line === undefined || ops.some((op) => BeginReconcileMessage.type.isNotification(op as NotificationMessage))) {
      return late;
    }
    for (const layer of drawing) {
      for (const pin of this._pins) {
        if (pin.line === line && pin.lateShown.has(layer)) {
          late.add(layer);
        }
      }
    }
    return late;
  }

  protected leavesPictures(
    shown: MorphLayer[],
    overlay: HTMLElement,
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
  ): boolean {
    if (shown.length === 0) {
      return true;
    }
    if ((leftOutOf.get(overlay)?.redraws.size ?? 0) > 0 || !shown.every((layer) => layer.drawn)) {
      return false;
    }
    const parts = this.changedParts(overlay, params, ops, plan);
    return parts !== undefined && !reachesAcross(overlay) && laidOutApart(parts, shown.map((layer) => layer.span), overlay);
  }

  protected changedParts(
    overlay: HTMLElement,
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
  ): Set<Element> | undefined {
    if (params.swap || this.stagedSwap || this._clearing.size > 0 || this._passBegun) {
      return undefined;
    }
    const parts = new Set<Element>();
    const updated = new Map<HTMLElement, HTMLElement>();
    const written = new Set<HTMLElement>();
    const drawn = new Set<HTMLElement>();
    const addText = (el: HTMLElement, clears: boolean) => {
      for (const leaf of [...this.getContentElements(el, "text"), ...this.getContentElements(el, "stroke")]) {
        if (!clears || leaf.hasChildNodes()) {
          parts.add(leaf);
        }
      }
    };
    const holdsPicture = (el: HTMLElement) => this.pictureTargets(el).some(({ els }) => els.some((contentEl) => contentEl.childElementCount > 0));
    let sweeps = false;
    for (const op of ops) {
      const msg = op as RequestMessage;
      if (BeginReconcileMessage.type.isNotification(op as NotificationMessage)) {
        if (!params.sweep || !(op as NotificationMessage<string, { content?: boolean }>).params?.content) {
          return undefined;
        }
        sweeps = true;
        written.clear();
        drawn.clear();
      } else if (WriteTextMessage.type.isRequest(msg)) {
        const { target, elements, instructions } = msg.params;
        const decision = plan.get(op);
        for (const el of this.writeTargets(target, elements)) {
          written.add(el);
          if (decision !== "skip" && decision !== "same") {
            addText(el, instructions.length === 0);
          }
        }
      } else if (WriteImageMessage.type.isRequest(msg)) {
        const { target, elements, instructions } = msg.params;
        const decision = plan.get(op);
        const els = this.writeTargets(target, elements);
        for (const el of els) {
          drawn.add(el);
        }
        if (decision === "skip" || decision === "same") {
          continue;
        }
        if (instructions.length === 0 ? els.some(holdsPicture) : !instructions.every(movesInPlace)) {
          return undefined;
        }
      } else if (UpdateElementMessage.type.isRequest(msg)) {
        const { element, content, attributes, style } = msg.params;
        if (content != undefined || Object.keys(attributes ?? {}).some((name) => name !== "text")) {
          return undefined;
        }
        const el = this.peekElement(element);
        if (el) {
          const twin = updated.get(el) ?? (el.cloneNode(false) as HTMLElement);
          updated.set(el, twin);
          this.updateStyle(twin, style);
          applyAttributes(twin, attributes ?? {});
        }
      } else if (msg.method.startsWith("ui/") && !LAYOUT_NEUTRAL_METHODS.has(msg.method)) {
        return undefined;
      }
    }
    for (const el of sweeps ? Array.from(overlay.querySelectorAll<HTMLElement>("*")) : []) {
      const { __sdTxt, __sdImg } = el as HTMLElement & { __sdTxt?: string; __sdImg?: string };
      if (__sdTxt !== undefined && !written.has(el)) {
        addText(el, true);
      }
      if (__sdImg !== undefined && !drawn.has(el) && holdsPicture(el)) {
        return undefined;
      }
    }
    for (const [el, twin] of updated) {
      if (twin.style.cssText !== el.style.cssText) {
        if (twin.style.cssText.includes("anchor-name")) {
          return undefined;
        }
        parts.add(el.parentElement ?? el);
      }
      if (twin.getAttribute("text") !== el.getAttribute("text")) {
        parts.add(el);
      }
    }
    return parts;
  }

  protected measureDrawing(
    morphs: MorphPlayback,
    overlay: HTMLElement,
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    draws: boolean,
  ): { layers: MorphLayer[]; unprepared: boolean; pictures?: Map<MorphLayer, string> } {
    const shown = morphs.layersIn(overlay);
    const frame = overlay.parentElement ? MeasureFrame.for(overlay) : undefined;
    const rehearsal = frame ? this.rehearse(frame, params, ops, plan) : undefined;
    if (!rehearsal) {
      return { layers: [], unprepared: draws };
    }
    const { replica, rehearsed } = rehearsal;
    try {
      const gauged: [MorphLayer, HTMLElement, number, TravelPreview[]][] = [];
      for (const layer of shown) {
        const span = replica.of(layer.span);
        if (span?.isConnected && !rehearsed.releases(span)) {
          gauged.push([layer, span, pictureZoomReach(span), scheduledTravelPreviews(span)]);
        }
      }
      const mounted = rehearsed.mounts
        .filter((mount) => mount.instruction && mount.span.isConnected && !rehearsed.releases(mount.span))
        .map((mount) => ({ mount, zoom: pictureZoomReach(mount.span), moves: scheduledTravelPreviews(mount.span) }));
      rehearsal.settle();
      for (const span of [...gauged.map(([, gauge]) => gauge), ...mounted.map(({ mount }) => mount.span)]) {
        rehearsal.reveal(span);
      }
      replica.align();
      if (!frame!.settled()) {
        return { layers: [], unprepared: draws };
      }
      const gauges = gauged.map(([layer, span, zoom, moves]): [MorphLayer, HTMLElement, PictureGauge["reach"], TravelPreview[]] => [
        layer,
        span,
        { zoom, scale: rehearsal.scaleOf(span) },
        moves,
      ]);
      const mounts = mounted.map(({ mount, zoom, moves }) => ({ mount, moves, reach: { zoom, scale: rehearsal.scaleOf(mount.span) } }));
      const layers: MorphLayer[] = [];
      const pictures = new Map<MorphLayer, string>();
      const targets = new Map<WriteImageInstruction, string>(
        ops.flatMap((op) => {
          const msg = op as RequestMessage<string, WriteImageParams>;
          return WriteImageMessage.type.isRequest(msg)
            ? msg.params.instructions.map((instruction): [WriteImageInstruction, string] => [instruction, msg.params.target])
            : [];
        }),
      );
      const redrawGroups = new Map<MorphGroup, MorphGroup>();
      for (const [layer, span, reach, moves] of gauges) {
        const redraw = this.prepareRedraw(layer, span, reach as { zoom: number; scale: number }, moves, redrawGroups);
        if (redraw) {
          layers.push(redraw);
          continue;
        }
        if (layer.prepareLayout(pictureGauge(span, reach), moves) && !layer.drawn) {
          layers.push(layer);
        }
      }
      for (const { mount, reach, moves } of mounts) {
        const layer = mountHeld(morphs, mount, reach, moves);
        let byBase = this._prepared.get(mount.instruction!);
        if (!byBase) {
          byBase = new Map();
          this._prepared.set(mount.instruction!, byBase);
        }
        const replaced = byBase.get(mount.base);
        if (replaced) {
          this.discardPrepared(replaced);
        }
        byBase.set(mount.base, mount.span);
        layers.push(layer);
        const target = targets.get(mount.instruction!);
        if (target !== undefined && mount.instruction!.content) {
          pictures.set(layer, pictureKey(target, mount.instruction!.content));
        }
      }
      if (mounts.length > 0 || redrawGroups.size > 0) {
        this._replica?.dispose();
        this._replica = replica;
      }
      return { layers, unprepared: false, pictures };
    } finally {
      if (this._replica !== replica) {
        replica.dispose();
      }
    }
  }

  protected rehearse(
    frame: MeasureFrame,
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    then?: (rehearsal: BeatRehearsal) => IMessage[],
  ): BeatRehearsal | undefined {
    const overlay = this.app.overlay;
    if (!overlay?.parentElement) {
      return undefined;
    }
    frame.sync();
    if (!frame.settled()) {
      return undefined;
    }
    const top = overlay.parentElement.closest(PLAYER_ELEMENT) ?? undefined;
    const replica = frame.replicate(overlay, { carried: WRITTEN_STATE, copy: copyPictureState, ...(top ? { top } : {}) });
    const app = Object.create(this.app, {
      overlay: { value: replica.root },
      answer: { value: () => undefined },
      emit: { value: () => undefined },
      assets: { value: undefined },
      assetCache: { value: undefined },
      audio: { value: undefined },
    }) as IApplication;
    const rehearsal = new BeatRehearsal(app, replica);
    const twin = (el: Element) => replica.of(el);
    const twins = (els: Iterable<HTMLElement>) => new Set([...els].flatMap((el) => twin(el) ?? []));
    rehearsal._breakpoints = this._breakpoints;
    rehearsal._theme = this._theme;
    rehearsal._themeKey = this._themeKey;
    rehearsal._heldAt = this._heldAt;
    rehearsal._lag = this._lag;
    rehearsal._drawTimeout = this._drawTimeout;
    rehearsal._passBegun = this._passBegun;
    rehearsal._beatApplied = this._beatApplied;
    rehearsal._beatReceived = this._beatReceived;
    rehearsal._elements = new Map([...this._elements].flatMap(([id, el]): [string, HTMLElement][] => (twin(el) ? [[id, twin(el)!]] : [])));
    rehearsal._staleIds = new Set(this._staleIds);
    rehearsal._staleImageTargets = twins(this._staleImageTargets);
    rehearsal._passRedraws = this._passRedraws;
    rehearsal._staleTextTargets = twins(this._staleTextTargets);
    rehearsal._clearing = twins(this._clearing);
    rehearsal._placeCursor = new Map(
      [...this._placeCursor].flatMap(([parent, last]): [Element, Element][] => (twin(parent) && twin(last) ? [[twin(parent)!, twin(last)!]] : [])),
    );
    const stagedSwap = this.stagedSwap;
    for (const el of stagedSwap?.roots ?? []) {
      const staged = twin(el);
      if (staged && stagedSwap!.params === params) {
        staged.removeAttribute(STAGED_ATTRIBUTE);
      } else if (staged) {
        staged.remove();
      }
    }
    rehearsal._drawAhead = {
      halt: () => undefined,
      interrupt: () => undefined,
      receive: () => undefined,
      dispose: () => undefined,
      reachOf: (target: string, background: string) => this._drawAhead.reachOf(target, background),
    } as unknown as DrawAhead;
    try {
      rehearsal.applyBeat(params, ops, plan);
      inert(replica.root);
      replica.settleSheets();
      const more = then?.(rehearsal) ?? [];
      if (more.length > 0) {
        rehearsal.applyBeat(params, more, rehearsal.planBeat(more));
      }
    } catch (error) {
      replica.dispose();
      console.warn("a beat could not be measured before it fires", error);
      return undefined;
    } finally {
      ColorSchemeHost.release(replica.root);
    }
    return rehearsal;
  }

  protected mountAhead(picture: DrawAheadPicture): MorphLayer[] {
    const morphs = this.morphs;
    if (!morphs || !this.app.overlay) {
      return [];
    }
    const { target, content } = picture;
    const layers: MorphLayer[] = [];
    const group = new MorphGroup();
    for (const targetEl of this.findTargetElements(target)) {
      if (!targetEl.isConnected) {
        continue;
      }
      for (const [property, els] of [
        ["background_image", this.getContentElements(targetEl, "image")],
        ["mask_image", this.getContentElements(targetEl, "mask")],
      ] as const) {
        els.forEach((contentEl, index) => {
          const span = createImageElement(
            contentEl,
            property,
            content.background,
            content.imageNames,
            content.sources ?? (content.src ? [content.src] : []),
            this.applyStyle.bind(this),
          );
          span.style.setProperty("visibility", "hidden");
          const layer = morphs.mount(
            span,
            content.morph ?? { plays: [], epoch: 0 },
            content.background,
            property === "mask_image" ? "mask" : "background",
            `ahead:${(targetEl as any).__sdId ?? target}:${property}:${index}`,
            group,
            content.pictures ?? [],
            true,
            {
              forecast: picture.distance,
              reach: { zoom: picture.zoom, scale: picture.scale },
              measure: (made) => {
                made.presize();
                this.presizeHidden(span, made);
              },
            },
          );
          if (!layer.measured) {
            layer.dispose();
            span.remove();
            return;
          }
          layers.push(layer);
        });
      }
    }
    return layers;
  }

  protected _veil?: { lift: () => void; overdue: () => void; late: (pictures: ReadonlySet<string>) => void; drop: () => void };

  protected liftVeil() {
    this._veil?.lift();
  }

  protected veilMade(params: BeatParams, before: WeakSet<Element>) {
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
      this._beatMarks.ready(params);
      this._beatMarks.fired(params);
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
        this._beatMarks.ready(params);
        this._beatMarks.fired(params);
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

  protected presizeHidden(span: HTMLElement, layer: MorphLayer) {
    if (span.offsetWidth > 0 || span.offsetHeight > 0) {
      return;
    }
    const lifted: { el: HTMLElement; priority: string }[] = [];
    for (let el = span.parentElement; el && el !== this.app.overlay; el = el.parentElement) {
      if (el.style.getPropertyValue("display") === "none") {
        lifted.push({ el, priority: el.style.getPropertyPriority("display") });
        el.style.removeProperty("display");
      }
    }
    if (lifted.length === 0) {
      return;
    }
    try {
      layer.presize();
    } finally {
      for (const { el, priority } of lifted) {
        el.style.setProperty("display", "none", priority);
      }
    }
  }

  protected takePrepared(instruction: WriteImageInstruction, base: string, contentEl: HTMLElement): HTMLElement | undefined {
    const byBase = this._prepared.get(instruction);
    const span = byBase?.get(base);
    byBase?.delete(base);
    if (!span) {
      return undefined;
    }
    if (!span.isConnected) {
      this.discardPrepared(span);
      return undefined;
    }
    contentEl.appendChild(span);
    return span;
  }

  protected holdPreparedAreas() {
    for (const byBase of this._prepared.values()) {
      for (const span of byBase.values()) {
        if (span.isConnected) {
          (span as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph?.holdArea();
        }
      }
    }
  }

  protected discardPrepared(span: HTMLElement) {
    this.morphs?.releaseWithin(span);
    endTravelsWithin(span);
    span.remove();
  }

  protected discardAllPrepared() {
    for (const byBase of this._prepared.values()) {
      for (const span of byBase.values()) {
        this.discardPrepared(span);
      }
    }
    this._prepared.clear();
    this._replica?.dispose();
    this._replica = undefined;
  }

  protected dueAt(pending: PendingBeat, now: number): number {
    return pending.at + this.lag(now) - pending.lag;
  }

  protected scheduleCommit() {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    const pending = overlay?.__sdBeat;
    if (!pending || pending.owner !== this) {
      return;
    }
    clearTimeout(pending.timer);
    pending.timer = undefined;
    if (pending.drawing || pending.leaving) {
      return;
    }
    const now = this.documentNow();
    const due = this.dueAt(pending, now);
    if (due - now <= 0) {
      this.flushPendingBeat();
      return;
    }
    if (this._heldAt == null) {
      pending.timer = setTimeout(() => pending.owner.commitWhenDue(pending), Math.max(0, due - this.preciseNow(now)));
    }
  }

  protected preciseNow(now: number): number {
    const view = this.app.overlay?.ownerDocument.defaultView as (Window & typeof globalThis) | null | undefined;
    const Timeline = view?.DocumentTimeline;
    if (!view || typeof Timeline !== "function" || !(view.document.timeline instanceof Timeline)) {
      return now;
    }
    return Math.max(now, view.performance.now());
  }

  protected commitWhenDue(pending: PendingBeat) {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    if (overlay?.__sdBeat !== pending || this._heldAt != null || pending.drawing || pending.leaving) {
      return;
    }
    const view = overlay.ownerDocument.defaultView;
    const now = this.documentNow();
    if (view?.requestAnimationFrame && now < this.dueAt(pending, now)) {
      view.requestAnimationFrame(() => pending.owner.commitWhenDue(pending));
      return;
    }
    this.flushPendingBeat();
  }

  protected flushPendingBeat(force = false) {
    if (force) {
      this._unfired?.fire();
    }
    this.applyPendingBeat(force);
    if (!force || this._applying > 0) {
      this.drainWaiting();
      return;
    }
    this._veil?.overdue();
    this.applyPendingBeat(true);
    this.endSwapWait();
    for (let next = this._waitingBeats.shift(); next; next = this._waitingBeats.shift()) {
      if (next.direct) {
        this.runDirect(next.direct);
      } else {
        this.processBeat(next, true);
      }
    }
  }

  protected applyPendingBeat(force: boolean) {
    const overlay = this.app.overlay as OverlayWithBeat | undefined;
    const pending = overlay?.__sdBeat;
    if (!overlay || !pending) {
      return;
    }
    overlay.__sdBeat = undefined;
    clearTimeout(pending.timer);
    clearTimeout(pending.drawTimer);
    clearTimeout(pending.lateTimer);
    this.noteLate(pending.later);
    for (const layer of pending.drawing ?? []) {
      if (!layer.drawn) {
        layer.overdue();
      }
    }
    pending.drawing = undefined;
    if (pending.leaving) {
      pending.leaving = false;
      this._leaveCheck = undefined;
    }
    this.shiftBeat(pending.params, pending.ops, this.lag() - pending.lag);
    this.applyBeat(pending.params, pending.ops, pending.plan, pending.veil, force || pending.params.swap === true);
    this.pinLater(pending.later, pending.params.line);
    this.releasePinsOutside(pending.params.line);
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

  protected shiftBeat(params: BeatParams, ops: IMessage[], shift: number) {
    if (shift === 0 || !Number.isFinite(shift)) {
      return;
    }
    if (params.time != null) {
      params.time += shift;
    }
    for (const op of ops) {
      const stamped = (op as { params?: { time?: unknown } }).params;
      if (typeof stamped?.time === "number") {
        stamped.time += shift;
      }
    }
  }

  protected waitToCommit(
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    now: number,
  ): number {
    if (params.time == null) {
      return 0;
    }
    const shown = this.getDisplayTime(params.time);
    if (!Number.isFinite(now) || shown == null || shown - now > COMMIT_WAIT_LIMIT_MS) {
      return 0;
    }
    let first: number | undefined;
    for (const op of ops) {
      const msg = op as RequestMessage;
      if (!WriteTextMessage.type.isRequest(msg)) {
        continue;
      }
      const decision = plan.get(op);
      const write = msg.params;
      if (
        write.held ||
        write.instructions.length === 0 ||
        (decision !== "write" && decision !== "rebuild")
      ) {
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

  protected measureLayouts(params: BeatParams, ops: IMessage[]) {
    const overlay = this.app.overlay;
    if (!overlay || params.time == null || params.settled) {
      this._layoutMotion.settle();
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
    return this._layoutMotion.measure(
      overlay,
      styling,
      (el) => el.closest(`[${STREAM_RESERVED_ATTRIBUTE}]`) != null || this.staged(el),
      this.layoutChangesOf(params, ops, incoming),
    );
  }

  protected layoutChangesOf(
    params: BeatParams,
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
      } else if (AnimateElementsMessage.type.isRequest(msg) || PresenceElementsMessage.type.isRequest(msg)) {
        for (const effect of p.effects ?? []) {
          add(peek(effect.element));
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

  protected applyBeat(
    params: BeatParams,
    ops: IMessage[],
    plan: Map<IMessage, WriteDecision>,
    veil = false,
    now = false,
  ) {
    this._unfired?.fire();
    const overlay = this.app.overlay;
    const staged = this.stagedSwap?.params === params;
    const before =
      veil && overlay
        ? new WeakSet<Element>(Array.from(overlay.querySelectorAll("*")).filter((el) => !staged || !this.withinStaged(el)))
        : undefined;
    const gated = !before && this.gatesBeat();
    if (gated) {
      this._hold.gate();
    }
    let moves = false;
    this._applying += 1;
    try {
      this.holdPreparedAreas();
      moves = this.applyBeatOps(params, ops, plan);
      if (params.swap && this._leaveCut) {
        this._leaveCut = false;
        this._layoutMotion.settle();
        this._presence.settleAll();
        moves = false;
      }
    } finally {
      this._applying -= 1;
      if (gated) {
        this.armFire(params, now || !moves);
      } else if (!before) {
        this._beatMarks.fired(params);
      }
    }
    if (before) {
      this.veilMade(params, before);
    }
  }

  protected _unfired?: { fire: () => void; drop: () => void };

  protected gatesBeat(): boolean {
    return true;
  }

  protected armFire(params: BeatParams, now: boolean) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = () => {
      if (this._unfired !== unfired) {
        return false;
      }
      this._unfired = undefined;
      clearTimeout(timer);
      return true;
    };
    const drop = () => {
      if (settled()) {
        this._beatMarks.dropped(params);
      }
    };
    const fire = () => {
      if (settled()) {
        this._beatMarks.fired(params);
        this._hold.open();
      }
    };
    const unfired = { fire, drop };
    this._unfired = unfired;
    const view = this.app.overlay?.ownerDocument.defaultView;
    if (now || !view?.requestAnimationFrame) {
      fire();
      return;
    }
    const fireThenDrain = () => {
      if (this._unfired === unfired) {
        fire();
        setTimeout(() => this.drainWaiting(), 0);
      }
    };
    const due = this.preciseNow(this.documentNow()) + PREPARED_FRAME_MS;
    const frame = (time: number) => {
      if (this._unfired !== unfired) {
        return;
      }
      if (time < due) {
        view.requestAnimationFrame(frame);
        return;
      }
      fireThenDrain();
    };
    timer = setTimeout(fireThenDrain, PREPARED_FIRE_LIMIT_MS);
    view.requestAnimationFrame(frame);
  }

  protected applyBeatOps(params: BeatParams, ops: IMessage[], plan: Map<IMessage, WriteDecision>): boolean {
    this.showRedraws();
    const layouts = this.measureLayouts(params, ops);
    let revealed = this.revealStaged(params);
    for (const op of ops) {
      if (revealed && this.presentsWithin(op, revealed.roots)) {
        this.restage(revealed);
        revealed = undefined;
      }
      const decision = plan.get(op);
      if (decision !== "skip") {
        this.applyBeatMessage(op, decision);
      }
    }
    if (revealed) {
      this.restage(revealed);
    }
    this._beatApplied = true;
    this.settleClears();
    this.discardAllPrepared();
    this.morphs?.adoptPrepared();
    if (params.sweep && this._passBegun) {
      this._passBegun = false;
      this.sweepReconcile();
    }
    this.holdFollowedPlaces();
    if (params.settled && this.app.overlay) {
      finishTransitions([this.app.overlay]);
    }
    return this._layoutMotion.play(layouts, this.startsOf(ops, layouts));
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
      if (p.attributes?.[STREAM_ORIGIN_ATTRIBUTE] != null) {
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

  protected applyBeatMessage(message: IMessage, decision?: WriteDecision) {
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
  }

  protected settleRequest(request: RequestMessage, done: Promise<unknown>) {
    if (answeredInBeat(request)) {
      this.app.answer(request, done);
    } else {
      done.catch((error) => {
        console.error(`${request.method} failed in a beat`, error);
      });
    }
  }

  protected applyDocumentTheme(colorScheme: Parameters<ColorSchemeHost["configure"]>[0], rootTextSize: string | undefined) {
    const overlay = this.app.overlay;
    if (overlay) {
      ColorSchemeHost.for(overlay).configure(colorScheme);
    }
    if (rootTextSize) {
      const doc = overlay?.ownerDocument;
      if (doc?.documentElement) {
        doc.documentElement.style.fontSize = rootTextSize;
      }
    }
  }

  protected writeContent(el: HTMLElement, content: Parameters<typeof getElementContent>[0], breakpoints: Record<string, number>) {
    el.textContent = getElementContent(content, { breakpoints, scope: STYLE_SCOPE, theme: this._theme });
  }

  protected animating(el: Element): boolean {
    return el.getAnimations?.().some((animation) => animation.playState === "running" || animation.pending) ?? false;
  }

  protected planBeat(ops: IMessage[]): Map<IMessage, WriteDecision> {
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
    let passInBeat = false;
    const passTouched = new Set<HTMLElement>();
    const stale = (el: HTMLElement) =>
      !making.has(el) &&
      (passInBeat ? state(el).txt !== undefined : this._staleTextTargets.has(el));
    for (const op of ops) {
      if (BeginReconcileMessage.type.isNotification(op as NotificationMessage)) {
        if (!(op as NotificationMessage<string, { content?: boolean }>).params?.content) {
          cursor.clear();
        }
        passOpen = true;
        passInBeat = true;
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
          : imageSignature(p.instructions);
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
        const undone =
          same &&
          p.instructions.length > 0 &&
          shows &&
          els.every((el) => {
            const at = w.at.get(el)!;
            const h = at.held;
            if (kind === WriteTextMessage.type && leafless(el)) {
              return h.txt === sig && JSON.stringify(h.all) === sig;
            }
            return (
              revOf(kind, el) === at.rev &&
              (kind === WriteTextMessage.type
                ? h.txt === sig && JSON.stringify(h.all) === sig && h.allRev === at.rev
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
        const shown = els.every((el) => state(el).txt === sig);
        decision = !shown
          ? "write"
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
    } else if (updatedOnly(existing, params.attributes).length > 0) {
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
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && this.holdsDirect()) {
      return new Promise<Answer>((resolve, reject) => {
        this._waitingBeats.push({ messages: [], direct: { msg, settle: { resolve, reject } } });
      });
    }
    if (HALTS_DRAWING_AHEAD.has(msg.method)) {
      this._drawAhead.halt();
    } else if (INTERRUPTS_DRAWING_AHEAD.has(msg.method)) {
      this._drawAhead.interrupt();
    }
    const decision = this._decision;
    this.endPreviewCutscene(msg);
    if (msg.method.startsWith("ui/") && !retiredOnly(msg)) {
      if (!this._runningDirect) {
        this.flushPendingBeat(true);
      }
      this.morphs?.requestRelayout();
    }
    this.touch(this.touchesOf(msg));
    if (SetThemeMessage.type.isRequest(msg)) {
      const params = msg.params;
      this._breakpoints = params.breakpoints;
      this._theme = new Set(params.variables);
      this._themeKey = getThemeKey(params.variables);
      this.applyDocumentTheme(params.color_scheme ?? "system", params.root_text_size);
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
      if (
        reused &&
        el.hasAttribute(PRESENCE_ATTRIBUTE) &&
        !(params.attributes && PRESENCE_ATTRIBUTE in params.attributes)
      ) {
        this._presence.settle(el);
        el.removeAttribute(PRESENCE_ATTRIBUTE);
      }
      if (reused) {
        for (const name of updatedOnly(el, params.attributes)) {
          applyAttribute(el, name, null);
        }
      }
      delete (el as any).__sdUpdatedAttrs;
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
        if (el.getAttribute("data-follow") === "end") {
          this.followEnd(el);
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
      const parent = this.getElement(params.parent);
      if (parent) {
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
        const deferred = this.deferredPresence(element, params.attributes);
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
        this.updateStyle(element, params.style);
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
        params.reportsExit,
        params.bends,
      );
      return WriteImageMessage.type.result(params.target);
    }
    if (AnimateElementsMessage.type.isRequest(msg)) {
      const params = msg.params;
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
      await player.play();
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
    if (StyleImagesMessage.type.isRequest(msg)) {
      return StyleImagesMessage.type.result(await this.answerStyleImages(msg.params.elements));
    }
    if (PresenceElementsMessage.type.isRequest(msg)) {
      const played: string[] = [];
      const motions: Promise<void>[] = [];
      for (const effect of msg.params.effects) {
        const element = effect.element ? this.getElement(effect.element) : undefined;
        if (element?.isConnected) {
          played.push(effect.element);
          this._hidden.delete(element);
          this._hiding.delete(element);
          const presence = this._presence.play(
            element,
            effect.presence,
            effect.presence === "show" ? () => this.reportArrivingStyleImages(element) : undefined,
          );
          this._presenceTurn.set(element, presence);
          if (effect.presence === "hide") {
            this._hiding.add(element);
            void presence.then(() => {
              if (this._presenceTurn.get(element) === presence) {
                this._hiding.delete(element);
                this._hidden.add(element);
              }
            });
          }
          motions.push(
            effect.presence === "hide"
              ? presence.then(() => this._layoutMotion.finished(element))
              : presence,
          );
        }
      }
      this._presenting += 1;
      try {
        await Promise.all(motions);
      } finally {
        this._presenting -= 1;
      }
      return PresenceElementsMessage.type.result(played);
    }
    if (PlayCutsceneMessage.type.isRequest(msg)) {
      await this.playCutscene(msg.params, (msg as StreamMessage).epoch);
      return PlayCutsceneMessage.type.result(null);
    }
    return undefined;
  }

  protected playedAnimations(): globalThis.Animation[] {
    return this.overlayAnimations(scriptDriven);
  }

  protected overlayAnimations(keep: (animation: globalThis.Animation) => boolean): globalThis.Animation[] {
    const overlay = this.app.overlay;
    const doc = overlay?.ownerDocument as (Document & { getAnimations?: () => globalThis.Animation[] }) | undefined;
    if (!overlay || typeof doc?.getAnimations !== "function") {
      return [];
    }
    return doc.getAnimations().filter((animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target;
      return keep(animation) && target != null && overlay.contains(target);
    });
  }

  protected motionEnded(): Promise<void> {
    const motion = this._motion;
    const view = this.app.overlay?.ownerDocument.defaultView ?? globalThis;
    return untilMotionEnds(
      () => this._motion !== motion,
      () => this._heldAt != null || this.busy() || this._presenting > 0,
      () => this.playedAnimations().filter((animation) => !motion.before.has(animation)),
      () => new Promise((resolve) => view.requestAnimationFrame(resolve)),
    );
  }

  override onReceiveNotification(msg: NotificationMessage) {
    if (MotionBeginMessage.type.isNotification(msg)) {
      this._motion = { before: new WeakSet(this.playedAnimations()) };
      return;
    }
    if (HALTS_DRAWING_AHEAD.has(msg.method)) {
      this._drawAhead.halt();
    } else if (INTERRUPTS_DRAWING_AHEAD.has(msg.method)) {
      this._drawAhead.interrupt();
    }
    if (DrawAheadMessage.type.isNotification(msg)) {
      this._drawAhead.receive(msg.params.pictures);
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
    if (BeatMessage.type.isNotification(msg)) {
      this.receiveBeat(msg.params);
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
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && this.holdsDirect()) {
      this._waitingBeats.push({ messages: [], direct: { msg } });
      return;
    }
    if (msg.method.startsWith("ui/")) {
      this.morphs?.requestRelayout();
    }
    if (msg.method.startsWith("ui/") && !retiredOnly(msg) && !this._runningDirect) {
      this.flushPendingBeat(true);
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
      for (const inner of msg.params.messages as any[]) {
        if (inner && typeof inner === "object" && "id" in inner) {
          void this.onReceiveRequest(inner as RequestMessage);
        } else {
          this.onReceiveNotification(inner as NotificationMessage);
        }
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
    if (!overlay) {
      return [];
    }
    const [name, instance] = target.split("#");
    if (!name) {
      return [];
    }
    const classes = name.split(" ").filter(Boolean);
    const selector = classes.map((c) => `.${CSS.escape(c)}`).join("");
    if (!selector) {
      return [];
    }
    const classed = Array.from(
      overlay.querySelectorAll(selector),
    ) as HTMLElement[];
    const named = classed.filter((el) => el.className === name);
    const matches = named.length > 0 ? named : classed;
    if (instance) {
      const instanceIndex = Number(instance);
      if (Number.isInteger(instanceIndex) && instanceIndex >= 0) {
        const el = matches[instanceIndex];
        return el ? [el] : [];
      }
      return [];
    }
    return matches;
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

  protected processText(
    contentEl: HTMLElement,
    sequence: TextInstruction[],
    instant: boolean,
    enter: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
    shown: number,
    enterNow: { element: HTMLElement; animation: ReturnType<typeof getRevealAnimation> }[],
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
          "text_line",
          alignStyle,
          undefined,
        );
      } else if (wasNewline === undefined || isNewline !== wasNewline) {
        lineWrapperEl = createEl(
          contentEl,
          "div",
          "text_line",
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
          "text_space",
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
          "text_word",
          alignStyle,
          undefined,
        );
      }
      prevTextAlign = textAlign;
      wasNewline = isNewline;
      wasSpace = isSpace;
      const textParentEl = wordWrapperEl || lineWrapperEl || contentEl;
      const newSpanEl = createEl(
        textParentEl,
        "span",
        "text_letter",
        style,
        text === "\n" ? "" : text,
      );
      const atOnce = index < shown;
      index += 1;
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
    const heard: { clip: LiveClip; start: number; end: number }[] = [];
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
      const span = { clip, start: morphs.now + (clip.startedAt - audioNow()) + latency, end: Infinity };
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
        const pending = heard.filter((span) => span.start > now);
        for (const span of pending) {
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
  ) {
    let targetEls = this.writeTargets(target, elements);
    const stale = this._passBegun
      ? targetEls.filter((el) => this._staleTextTargets.has(el))
      : [];
    for (const el of targetEls) {
      this._staleTextTargets.delete(el);
    }
    const sig = JSON.stringify(instructions);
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
      instructions.slice(shown).some((e) => (e.after ?? 0) > 0) &&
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
    for (const el of targetEls) {
      if (
        instructions.length > 0 &&
        (decision === "rebuild" ||
          replays ||
          stale.includes(el) ||
          holdsNoWrite(el) ||
          !kept(el))
      ) {
        this.clearWrittenText(el, true);
      }
      (el as any).__sdTxt = sig;
      (el as any).__sdLeaves = leavesOf(el);

      (el as any).__sdTxtRev = (el as any).__sdLeafRev ?? 0;
      (el as any).__sdTxtAtOnce = instant;
    }
    const enter: {
      element: HTMLElement;
      animation: ReturnType<typeof getRevealAnimation>;
    }[] = [];
    const enterNow: typeof enter = [];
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
      } else if (instructions.length === 0 || empty) {
        (targetEl as any).__sdWait?.cancel();
        delete (targetEl as any).__sdWait;
      }
      if (!instant && !atOnce && !held && instructions.length > 0 && empty) {
        waiting.push(targetEl);
      }
      if (instructions.length > 0) {
        for (const textEl of textEls) {
          this.processText(textEl, instructions, instant, enter, shown, enterNow);
        }
        for (const strokeEl of strokeEls) {
          this.processText(strokeEl, instructions, instant, enter, shown, enterNow);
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
    if (!this.revealsText()) {
      enter.length = 0;
      enterNow.length = 0;
      waiting.length = 0;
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
    if (enter.length > 0 || waiting.length > 0) {
      const player = new AnimationPlayer(this._theme, this._hold);
      for (const { element, animation } of enter) {
        (element as any).__sdReveal = player.add({
          element,
          animations: [animation],
        })[0];
      }
      for (const element of waiting) {
        (element as any).__sdWait = player.add({
          element,
          animations: [getHiddenUntilAnimation(wait)],
        })[0];
      }
      for (const el of targetEls) {
        if (held) {
          (el as any).__sdHeldReveal = player;
        } else {
          delete (el as any).__sdHeldReveal;
        }
      }
      await player.play(
        held ? this.documentNow() + HELD_REVEAL_MS : startTime,
        settle,
      );
    }
    await showing;
  }

  protected revealsText(): boolean {
    return true;
  }

  protected startHeldReveal(targetEls: HTMLElement[], startTime?: number) {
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
      if (
        value == null ||
        ["offset", "computedOffset", "easing", "composite"].includes(prop)
      ) {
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
        if (!["offset", "computedOffset", "easing", "composite"].includes(prop)) {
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
    delete (targetEl as any).__sdHeldReveal;
    for (const contentEl of [
      ...this.getContentElements(targetEl, "text"),
      ...this.getContentElements(targetEl, "stroke"),
    ]) {
      for (const letter of Array.from(
        contentEl.querySelectorAll(".text_letter"),
      )) {
        (letter as any).__sdReveal?.finish();
      }
    }
  }

  protected _clearing = new Set<HTMLElement>();

  protected _beatApplied = false;

  protected _beatReceived = false;

  protected holdClear(contentEl: HTMLElement): boolean {
    if (this._beatApplied) {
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
        this.removePicture(el);
      }
    }
    if (
      this._clearingTimer === undefined &&
      !this._beatReceived &&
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
        this.removePicture(el);
      }
    }
    this._clearing.clear();
  }

  protected pictureTargets(targetEl: HTMLElement): { els: HTMLElement[]; property: string }[] {
    return [
      { els: this.getContentElements(targetEl, "image"), property: "background_image" },
      { els: this.getContentElements(targetEl, "mask"), property: "mask_image" },
    ];
  }

  protected keptPictures(
    instruction: WriteImageInstruction,
    contentTargets: { els: HTMLElement[]; property: string }[],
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

  protected async writeImage(
    target: string,
    instructions: WriteImageInstruction[],
    startTime?: number,
    elements?: string[],
    decision?: WriteDecision,
    reportsExit?: boolean,
    bends?: boolean,
  ) {
    const targetEls = this.writeTargets(target, elements);
    const drawnBefore = targetEls.filter((el) => this._staleImageTargets.delete(el));
    const sig = imageSignature(instructions);
    const holding =
      this._clearing.size > 0 &&
      targetEls.some((el) =>
        this.pictureTargets(el).some(({ els }) =>
          els.some((contentEl) => Array.from(contentEl.children).some((child) => this._clearing.has(child as HTMLElement))),
        ),
      );
    if (
      decision === "same" ||
      (decision == null &&
        !holding &&
        targetEls.length > 0 &&
        targetEls.every(
          (el) =>
            (el as any).__sdImg === sig &&
            (el as any).__sdImgRev === ((el as any).__sdRev ?? 0),
        ))
    ) {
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
      return;
    }
    if (this._passRedraws && instructions.length > 0 && instructions.every((i) => !i.content)) {
      for (const el of drawnBefore) {
        this.clearImageLayers(el);
      }
    }
    for (const el of targetEls) {
      (el as any).__sdImg = sig;
      (el as any).__sdImgRev = (el as any).__sdRev ?? 0;
    }
    const targetPlayers: AnimationPlayer[] = [];
    const enterEffects: ImageEffect[] = [];
    const exitEffects: ImageEffect[] = [];
    const toDestroy: HTMLElement[] = [];
    const outgoing: HTMLElement[] = [];
    const hiding: { pictureEl: HTMLElement; exits: ReturnType<AnimationPlayer["add"]> }[] = [];
    const starting: { pictureEl: HTMLElement; animation: globalThis.Animation; start: () => void }[] = [];
    const newMovies: { video: HTMLVideoElement; after: AnimationPlayer }[] = [];
    const hiddenMovies = new Map<HTMLVideoElement, ReturnType<AnimationPlayer["add"]>>();

    const applyStyle = this.applyStyle.bind(this);

    for (const targetEl of targetEls) {
      const imageEls = this.getContentElements(targetEl, "image");
      const maskEls = this.getContentElements(targetEl, "mask");
      if (instructions.length === 0) {
        for (const contentEl of [...imageEls, ...maskEls]) {
          if (decision == null && !reportsExit && this.holdClear(contentEl)) {
            continue;
          }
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
      const contentTargets: { els: HTMLElement[]; property: string }[] = [
        { els: imageEls, property: "background_image" },
        { els: maskEls, property: "mask_image" },
      ];
      for (const instruction of instructions) {
        const after = new AnimationPlayer(this._theme, this._hold);
        targetPlayers.push(after);
        const together =
          instruction.control === "animate" ? new AnimationPlayer(this._theme, this._hold, after) : undefined;
        if (together) {
          targetPlayers.push(together);
        }
        const targetAnimations: globalThis.Animation[] = [];
        for (const animation of instruction.targetAnimations ?? []) {
          const els = animation.arm == null ? [targetEl] : this.findTargetElements(animation.arm);
          const player = animation.arm == null ? after : together;
          if (!player) {
            for (const el of els) {
              this.addAnimationEffects(enterEffects, el, [animation], after);
            }
            continue;
          }
          const effects: ImageEffect[] = [];
          for (const el of els) {
            this.addAnimationEffects(effects, el, [animation]);
          }
          const created = effects.flatMap((e) => player.add(e));
          if (player === after) {
            targetAnimations.push(...created);
          }
        }
        const content = instruction.content;
        if (!content) {
          const pictureEls = [...imageEls, ...maskEls].flatMap((contentEl) =>
            Array.from(contentEl.children) as HTMLElement[],
          );
          const travel = instruction.travel;
          if (travel) {
            const timing = { ...travel.timing, fill: "backwards" as const };
            const mover = movesPicture(instruction)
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
                  travel.framing,
                  { animation, drop: () => mover.remove(animation) },
                  instructions,
                );
                starting.push({ pictureEl, animation, start });
                continue;
              }
              travelPicture(pictureEl, travel.framing, (keyframes) => {
                if (!mover) {
                  return undefined;
                }
                const animation = mover.addKeyframes(pictureEl, keyframes, timing);
                return { animation, drop: () => mover.remove(animation) };
              }, instructions);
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
        const morphGroup = new MorphGroup();
        const kept = this.keptPictures(instruction, contentTargets);
        const write =
          instruction.control === "show" && !content.video
            ? { count: contentTargets.reduce((count, { els }) => count + els.length, 0), owner: this }
            : undefined;
        const previousHideAnimations = content.previousHideAnimations ?? [];
        const retire = (prevSpanEls: HTMLElement[]) => {
          for (const prevSpanEl of prevSpanEls) {
            if (previousHideAnimations.length === 0) {
              haltPicture(prevSpanEl);
              continue;
            }
            if (!outgoing.includes(prevSpanEl)) {
              outgoing.push(prevSpanEl);
            }
            this.addAnimationEffects(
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
            const prepared = !video ? this.takePrepared(instruction, base, contentEl) : undefined;
            const newSpanEl = prepared ?? (video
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
                ));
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
            const preparedLayer = prepared ? (prepared as HTMLElement & { __sdMorph?: MorphLayer }).__sdMorph : undefined;
            if (preparedLayer) {
              preparedLayer.release();
            } else if (this.morphs && (morph || pictures.length > 0)) {
              const ahead = this._drawAhead.reachOf(target, content.background);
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
                ahead ? { reach: ahead } : {},
              );
            }
            if (instruction.control === "show") {
              retire(prevSpanEls);
              this.addAnimationEffects(enterEffects, newSpanEl, content.enterAnimations, after);
            } else if (instruction.control === "hide") {
              this.addAnimationEffects(exitEffects, newSpanEl, content.exitAnimations, after);
              if (!toDestroy.includes(newSpanEl)) {
                toDestroy.push(newSpanEl);
              }
            } else if (instruction.control === "animate") {
              this.addAnimationEffects(enterEffects, newSpanEl, content.enterAnimations);
            }
          }
        }
      }
    }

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
      targetPlayers.map((player) => [player, player.play(startTime, onExitEnd)]),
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
        ),
      );
    };
    const played = Promise.all([
      ...targetsPlayed.values(),
      ...playEffects(enterEffects),
      ...playEffects(exitEffects, exiting, onExitEnd),
    ]);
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
    for (let i = this._waitingBeats.length - 1; i >= 0; i -= 1) {
      const direct = this._waitingBeats[i]!.direct;
      const msg = direct?.msg as RequestMessage | undefined;
      if (!direct || !msg || !PlayCutsceneMessage.type.isRequest(msg)) {
        continue;
      }
      const epoch = (direct.msg as StreamMessage).epoch ?? 0;
      if (supersededBy !== undefined && !(msg.params.preview && epoch < supersededBy)) {
        continue;
      }
      this._waitingBeats.splice(i, 1);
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

  private addAnimationEffects(
    effects: ImageEffect[],
    element: HTMLElement,
    animations: Animation[] | undefined,
    after?: AnimationPlayer,
  ) {
    if (!animations?.length) {
      return;
    }
    for (const animation of animations) {
      for (const el of resolveAnimationTargets(
        element,
        animation.target?.$name,
      )) {
        effects.push({ element: el, animations: [animation], after });
      }
    }
  }
}

class BeatRehearsal extends UIManager {
  readonly rehearsed = new RehearsedMorphs();

  protected scales?: Map<Element, number>;

  constructor(
    app: IApplication,
    readonly replica: Replica,
  ) {
    super(app);
    const hold = new RehearsalHold();
    this._hold = hold;
    this._layoutMotion = new LayoutMotion(hold);
    this._presence = new PresencePlayer(hold);
    this._beatMarks = { received: () => undefined, ready: () => undefined, fired: () => undefined, dropped: () => undefined, clear: () => undefined } as unknown as BeatMarks;
  }

  override get morphs(): MorphPlayback | undefined {
    return this.rehearsed as unknown as MorphPlayback;
  }

  protected override gatesBeat(): boolean {
    return false;
  }

  protected override holdImage() {}

  protected override answerStyleImages(): Promise<Record<string, string>> {
    return Promise.resolve({});
  }

  protected override async bendEnded(
    _instructions: WriteImageInstruction[],
    _targetEls: readonly HTMLElement[],
    _leaving: readonly HTMLElement[],
    removed: Promise<unknown>,
  ): Promise<void> {
    await removed;
  }

  scaleOf(span: Element): number {
    const scales = this.scales;
    let scale = 1;
    for (let el: Element | null = span; el; el = el === this.replica.root ? null : el.parentElement) {
      scale *= scales?.get(el) ?? 1;
    }
    return scale;
  }

  settle() {
    const root = this.replica.root;
    const scales = new Map<Element, number>();
    const record = (animation: globalThis.Animation) => {
      const effect = animation.effect as KeyframeEffect | null;
      const target = effect?.target;
      if (!target || effect.pseudoElement || typeof effect.getKeyframes !== "function") {
        return;
      }
      scales.set(target, (scales.get(target) ?? 1) * keyframesScale(effect.getKeyframes()));
    };
    const held = (this._hold as RehearsalHold).added;
    const travels = new Set([root, ...Array.from(root.querySelectorAll(".instance"))].flatMap((el) => travelAnimations(el)));
    for (const animation of held) {
      if (!travels.has(animation)) {
        record(animation);
      }
    }
    endTravelsWithin(root);
    for (const animation of held) {
      animation.cancel();
    }
    for (const animation of root.getAnimations?.({ subtree: true }) ?? []) {
      if (typeof (animation as CSSAnimation).animationName === "string") {
        record(animation);
      }
      animation.cancel();
    }
    this.scales = scales;
  }

  reveal(span: HTMLElement) {
    if (span.offsetWidth > 0 || span.offsetHeight > 0) {
      return;
    }
    for (let el = span.parentElement; el && el !== this.replica.root; el = el.parentElement) {
      if (el.style.getPropertyValue("display") === "none") {
        el.style.removeProperty("display");
      }
    }
  }

  protected override revealsText(): boolean {
    return false;
  }

  protected override flushPendingBeat() {}

  protected override takePrepared(instruction: WriteImageInstruction, base: string): HTMLElement | undefined {
    this.rehearsed.asked = { instruction, base };
    return undefined;
  }

  protected override startMovie() {}

  protected override async playCutscene() {}

  protected override endPreviewCutscene() {}

  protected override speak() {}

  protected override followEnd() {}

  protected override getVideoSrc(): string {
    return "";
  }

  protected override settleRequest(_request: RequestMessage, done: Promise<unknown>) {
    done.catch(() => undefined);
  }

  protected override animating(el: Element): boolean {
    const source = this.replica.source(el);
    return source ? super.animating(source) : false;
  }
}
