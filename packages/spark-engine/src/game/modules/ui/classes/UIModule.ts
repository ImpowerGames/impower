import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { StartingDisplayMode } from "../../../core/classes/messages/SetStartingDisplayModeMessage";
import {
  LAYOUT_VERBS,
  LayoutVerb,
  isLayoutVerb,
} from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { resolveImageAttributes } from "@impower/sparkdown/src/compiler/syntax";
import { PICTURE_ELEMENT_NAME } from "@impower/sparkdown/src/compiler/syntax";
import type { ImageLayer } from "@impower/sparkdown/src/compiler/syntax";
import { resolveImageReference } from "@impower/sparkdown/src/compiler/syntax";
import { sortFilteredName } from "@impower/sparkdown/src/compiler/syntax";
import type { ChangeShare } from "@impower/sparkdown/src/morph/channel";
import { resolvePictureLook, shownImageLayers, type PictureLook } from "@impower/sparkdown/src/morph/look";
import { morphOverlaps, morphPoseAt, morphRestPose, parseMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphTimeline, morphRandom } from "@impower/sparkdown/src/morph/timeline";
import { readMorphReplay } from "@impower/sparkdown/src/compiler/morph";
import { cssList } from "@impower/sparkdown/src/morph/cssList";
import { buildMorphMotion } from "@impower/sparkdown/src/morph/motion";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import {
  MorphArtifactMessage,
  type MorphArtifactParams,
} from "./messages/MorphArtifactMessage";
import { MorphNeedMessage } from "./messages/MorphNeedMessage";
import { MorphStillMessage, type MorphStillParams } from "./messages/MorphStillMessage";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import type { MorphRecipe, MorphRef, MorphTiming } from "@impower/sparkdown/src/morph/types";
import { linePick } from "@impower/sparkdown/src/compiler/syntax";
import { default_morph } from "../constructors/default_morph";
import { pageKey } from "../../../core/utils/pageKey";
import { streamSettings, type StreamRun } from "../../../core/classes/presenters/streamRuns";
import {
  finalBeatWritePhase,
  splitBeatWritePhases,
} from "../../../core/classes/presenters/beatWrites";
import { isLayeredImage, isPictureFile, isVectorFile } from "../utils/imageFiles";
import { holdsWords, lineLabelled, streamAt, streamKey, streamTemplate, writesWords } from "../utils/streamTemplate";
import { ownEntry, ownList } from "../../../core/utils/ownEntry";
import {
  BOOLEAN_ATTRIBUTES,
  DISPLAY_TARGET_ATTRIBUTE,
  DISPLAY_TARGETS,
  ENGINE_PROPS,
  HANDLER_ATTRIBUTE,
  HELD_ROOM_ATTRIBUTE,
  isAttributeProp,
  isReservedAttribute,
  PRESENCE_ATTRIBUTE,
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
  STREAM_STACK_ATTRIBUTE,
  STYLE_IMAGE_ATTRIBUTE,
  toDataAttributeName,
  WIDGET_CONTROL_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import { hyphenateName } from "../../../../../../sparkle-style-transformer/src/utils/hyphenateName";
import type {
  Binding,
  BodyNode,
  ComponentNode,
  ContentPart,
  ElementNode,
  EventBinding,
  ForNode,
  IfNode,
  MatchNode,
  PropValue,
  SlotNode,
  LayoutNode,
  ScreenNode,
  StreamNode,
  TextEffect,
} from "@impower/sparkdown/src/compiler/types";
import {
  addsAfter,
  chooseCastTemplate,
  findTemplate,
  fromWord,
  isCast,
  isStream,
  isTemplated,
  layoutCasts,
  layoutStreamCallers,
  layoutStreams,
  templateSignature,
  templatesReadScope,
  type TemplateCaller,
  type TemplateLabel,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  holdsElement,
  holdsLine,
  claimsVariantLine,
  limitsLine,
  showsLine,
} from "@impower/sparkdown/src/compiler/syntax";
import { foldLayoutTree } from "@impower/sparkdown/src/compiler/syntax";
import type {
  Argument,
  CallRecord,
  Deps,
  Ending as StoryEnding,
  TableId,
  ValueMap,
  ValueRef,
} from "@impower/sparkdown/src/vm";
import type { Game } from "../../../core/classes/Game";
import type { BeatSpeech, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { EventMessage } from "../../../core/classes/messages/EventMessage";
import { SUPERSEDED } from "../../../core/classes/Connection";
import { Module } from "../../../core/classes/Module";
import type { Event } from "../../../core/types/Event";
import {
  TEXT_REASONS,
  type TextClearReason,
  type TextReason,
  type TextReasonRule,
  type TextWriteReason,
} from "../types/TextReason";
import type { EventMap } from "../../../core/types/EventMap";
import type {
CutsceneInstruction,
ImageInstruction,
LayoutInstruction,
TextInstruction,
WithInstruction,
} from "../../../core/types/Instruction";
import { endingStatusText } from "../../../core/utils/endingStatusText";
import { getAllProperties } from "../../../core/utils/getAllProperties";
import { hasFiniteHideMotion, presenceLooks, type PresenceLooks, type PresenceScope } from "../../../core/utils/presenceStyleBlocks";
import { BEAT_LEAD_MS } from "../../../core/utils/sharedClock";
import type { Animation } from "../types/Animation";
import { keyframeScale } from "../utils/keyframeScale";
import {
  animationDefinition,
  beatOffset,
  layoutAnimation,
  layoutAnimations,
  heldPose,
  layoutArrivesByStyle,
  layoutTransitionParts,
  pictureLineAnimations,
  pictureLineEnd,
  timingFunction,
  withEntries,
  withTiming,
  type AnimationContext,
  type AnimationEvent,
  type LayoutClauses,
} from "../utils/lineAnimations";
import type { AnimationTiming } from "../types/AnimationTiming";
import type { Ease } from "../types/Ease";
import type { ElementContent } from "../types/ElementContent";
import type { ElementState } from "../types/ElementState";
import type { Image } from "../types/Image";
import type { ImageState } from "../types/ImageState";
import {
  PAGE_ENTRY_KINDS,
  type PageEntry,
  type PageRecord,
  type PageState,
} from "../types/PageState";
import type {
  StreamAheadLine,
  StreamEntry,
  StreamRestart,
  StreamRunState,
  StreamState,
} from "../types/StreamState";
import type { CastEntry, CastLine, CastState } from "../types/CastState";
import type { TextState } from "../types/TextState";
import type { UIBuiltins } from "../types/UIBuiltins";
import builtinBreakpoints from "../builtinBreakpoints.json";
import {
  identName,
  parseComponentValues,
  significant,
  splitAt,
  tokenOf,
  TokenType,
} from "../../../../../../sparkle-style-transformer/src/utils/cssSyntax";
import { escapeCssIdentifier } from "../../../../../../sparkle-style-transformer/src/utils/themeVariableName";
import { getImageOwner } from "@impower/sparkdown/src/compiler/syntax";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { collectLayerNames } from "@impower/sparkdown/src/compiler/validators";
import { sameShownParts, shownText } from "@impower/sparkdown/src/display/storyParts";
import { finishedProgramView } from "@impower/sparkdown/src/compiler/validators";
import { bodyChildLists } from "../utils/bodyChildren";
import { getVarName } from "../utils/getVarName";
import {
  isPlainRichText,
  richTextWriter,
  sameClasses,
  storyTextSegments,
  type RichTextSegment,
} from "../utils/parseRichText";
import { Element } from "./helpers/Element";
import {
  AnimateElementsMessage,
  type AnimateElementsMessageMap,
} from "./messages/AnimateElementsMessage";
import {
  BatchElementsMessage,
  type BatchElementsMessageMap,
  type BatchElementsParams,
} from "./messages/BatchElementsMessage";
import {
  BeginReconcileMessage,
  type BeginReconcileMessageMap,
} from "./messages/BeginReconcileMessage";
import {
  CreateElementMessage,
  type CreateElementMessageMap,
} from "./messages/CreateElementMessage";
import {
  DestroyElementMessage,
  type DestroyElementMessageMap,
} from "./messages/DestroyElementMessage";
import {
  MoveElementMessage,
  type MoveElementMessageMap,
} from "./messages/MoveElementMessage";
import {
  ObserveElementMessage,
  type ObserveElementMessageMap,
} from "./messages/ObserveElementMessage";
import {
  LayoutMotionMessage,
  type LayoutMotionMessageMap,
} from "./messages/LayoutMotionMessage";
import { StyleImageMessage, type StyleImageMessageMap, type StyleImageParams } from "./messages/StyleImageMessage";
import {
  collectStylePictures,
  type StyleImageConditions,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  matchesStyleSubject,
  parseStyleSubject,
  type StyleSubject,
  type StyleSubjectTree,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  IMAGE_HOLDER_TREE,
  imageHolders,
  type ImageHolderEntry,
} from "@impower/sparkdown/src/compiler/syntax";
import { StyleImagesMessage, type StyleImagesMessageMap } from "./messages/StyleImagesMessage";
import {
  MotionBeginMessage,
  type MotionBeginMessageMap,
} from "./messages/MotionBeginMessage";
import {
  MotionEndedMessage,
  type MotionEndedMessageMap,
} from "./messages/MotionEndedMessage";
import {
  PresenceElementsMessage,
  type PresenceElementsMessageMap,
  type PresenceMotion,
} from "./messages/PresenceElementsMessage";
import {
  PlayCutsceneMessage,
  type PlayCutsceneMessageMap,
  type PlayCutsceneParams,
} from "./messages/PlayCutsceneMessage";
import {
  SCREEN_MATCH_MODES,
  SetThemeMessage,
  type ScreenMatchMode,
  type SetThemeMessageMap,
  type UIReferenceResolution,
} from "./messages/SetThemeMessage";
import {
  COLOR_SCHEME_SETTINGS,
  type ColorSchemeSetting,
} from "../../../core/classes/messages/SetSimulatedColorSchemeMessage";
import {
  ShowingMessage,
  type ShowingMessageMap,
} from "./messages/ShowingMessage";
import {
  SkipCutsceneMessage,
  type SkipCutsceneMessageMap,
} from "./messages/SkipCutsceneMessage";
import {
  EndLeaveMessage,
  type EndLeaveMessageMap,
} from "./messages/EndLeaveMessage";
import {
  SweepReconcileMessage,
  type SweepReconcileMessageMap,
} from "./messages/SweepReconcileMessage";
import {
  UnobserveElementMessage,
  type UnobserveElementMessageMap,
} from "./messages/UnobserveElementMessage";
import {
  UpdateElementMessage,
  type UpdateElementMessageMap,
} from "./messages/UpdateElementMessage";
import {
  type MorphImageContent,
  type MorphLayerPlay,
  type MorphPicture,
  type LayeredPicture,
  type LineAnimation,
  type MorphPlay,
  type PictureFraming,
  type PictureTravel,
  type WriteImageInstruction,
  pictureStyleValue,
  WriteImageMessage,
  type WriteImageMessageMap,
  type WriteImageParams,
} from "./messages/WriteImageMessage";
import {
  WriteTextMessage,
  type WriteTextMessageMap,
  type WriteTextParams,
} from "./messages/WriteTextMessage";
import { SpeechMessage, type SpeechMessageMap } from "./messages/SpeechMessage";

function pictureFileName(file: { src: string; uri?: string; name?: string }): string {
  const path = file.uri ?? file.src;
  const leaf = path.slice(path.lastIndexOf("/") + 1).split(/[?#]/)[0] ?? "";
  const name = file.name ?? "";
  try {
    return decodeURIComponent(leaf) || name;
  } catch {
    return leaf || name;
  }
}

function marksClear(node: ElementNode): boolean {
  const clear = node.props["clear"];
  return clear?.kind === "literal" && clear.value === true;
}

function nodeShape(
  node: BodyNode,
  components: Readonly<Record<string, ComponentNode | undefined>>,
  calls: readonly string[],
): unknown {
  if (node.kind === "element" && isTemplated(node)) {
    return [node.kind, node.tag, node.classes];
  }
  const head = node.kind === "element" ? [node.tag, node.classes, marksClear(node)] : ["name" in node ? (node.name ?? null) : null];
  const lists = bodyChildLists(node).map(([suffix, children]) => [
    suffix,
    (children ?? []).map((child) => nodeShape(child, components, calls)),
  ]);
  const comp = node.kind === "element" ? components[node.tag] : undefined;
  const body =
    comp && !calls.includes(comp.name)
      ? comp.children.map((child) => nodeShape(child, components, [...calls, comp.name]))
      : null;
  return [node.kind, ...head, lists, body];
}

function callBase(base: string, path: string, component: string): string {
  return `${base}${path}>${component}`;
}

function bodyShape(
  nodes: readonly BodyNode[] | undefined,
  components: Readonly<Record<string, ComponentNode | undefined>>,
): string {
  return JSON.stringify((nodes ?? []).map((node) => nodeShape(node, components, [])));
}

const sameEntries = (a: ShownValues, b: ShownValues): boolean =>
  a.size === b.size && [...a].every(([name, value]) => b.has(name) && Object.is(value, b.get(name)));

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return false;
  }
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameValue(v, b[i]))
    );
  }
  if (Array.isArray(b)) {
    return false;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((k) => k in y && sameValue(x[k], y[k]))
  );
}

type ImagePick = string | ((layer: ImageLayer) => string | undefined);

interface PictureView {
  framing?: PictureFraming;
  picture: boolean;
  travelStart?: number;
  show?: ImageInstruction;
}

interface ShownPicture {
  asset: string;
  pick?: ImagePick;
}


interface MorphBaking {
  controller: AbortController;
  shown: boolean;
}

interface Retirement {
  name?: string;
  held: Set<string>;
  element: Element;
  epoch: number;
  root: Element | undefined;
  pin?: string;
  holders?: Set<"presence" | "beside">;
  swaps?: boolean;
}

interface PictureExit {
  elements: Element[];
  epoch: number;
}

type ContentKind = "text" | "image";

type LeaveHide = (keepShown: boolean) => void;

interface Leave {
  kind: ContentKind;
  hide: LeaveHide;
  moves: boolean;
}

interface PresenceRecord {
  presence: PresenceMotion;
  leave?: Leave;
  retiring?: Retirement;
  bend?: StyleBend;
}

const presenceAttributes = (mark: Record<string, string | null>) =>
  Object.keys(mark).length > 0 ? { attributes: mark } : {};

const pictureHide = (
  sequence: ImageInstruction[],
  timed: (e: ImageInstruction) => boolean,
): "plain" | "timed" | undefined => {
  let hide: "plain" | "timed" | undefined;
  for (const e of sequence) {
    if (e.control === "show" && e.assets?.length) {
      hide = undefined;
    } else if (e.control === "hide" && !e.assets?.length) {
      hide = timed(e) ? "timed" : "plain";
    }
  }
  return hide;
};

type MotionPhase = "leave" | "move" | "arrive";

interface OwnedMotion {
  phase: MotionPhase;
  removes?: boolean;
  drops?: boolean;
  ahead?: boolean;
  hides?: Element[];
  late?: boolean;
  resumes?: boolean;
  started?: Promise<unknown>;
  start: () => Promise<unknown>;
  finish: () => void;
  settle: () => void;
}

interface BeatPicture {
  elements: Element[];
  write: RequestMessage<string, WriteImageParams>;
}

interface BeatWait {
  time: number;
  number: number;
  presenting: boolean;
  composition?: Composition;
  held: IMessage[];
  motions: OwnedMotion[];
  leavePlayed?: boolean;
  swapping?: boolean;
  swapSent?: boolean;
  cut?: boolean;
  cutPending?: boolean;
  afterLeave?: (() => void)[];
  joins?: Promise<void>[];
  arriving?: boolean;
  entering?: Element[];
  settledBySent?: boolean;
  settling: Promise<void>;
  settle: () => void;
  resolve: (time: number | null) => void;
}

type PresenceBlock = NonNullable<StyleImageConditions["presence"]>[number];

interface StyleBend {
  beat?: BeatWait;
  number?: number;
  elements: Set<Element>;
  queued: Map<Element, string>;
  pending: Map<Element, string>;
  settled: boolean;
  sampled?: boolean;
  presence?: true;
  leaving?: Map<Element, StyleImageRecord>;
  showing?: { elements: Set<Element>; writes: Promise<unknown>[] };
}

const namesLayout = (value: string): boolean =>
  /(^|[\s,])layout([\s,]|$)/.test(value);

const moved = (result: unknown): boolean =>
  result instanceof Set
    ? result.size > 0
    : Array.isArray(result)
      ? result.length > 0
      : false;

interface Composition {
  kind: "display" | "beat";
  number: number;
  beat?: BeatWait;
  adopted?: BeatWait;
  messages: IMessage[];
  realizing: { done: boolean }[];
  afterSent: (() => void)[];
  expected: (string | number)[];
  ending?: boolean;
  time?: number;
  sweep?: boolean;
  swap?: boolean;
  settled?: boolean;
  after?: string[];
  source?: ScriptLocation;
  standing?: StandingScreen;
  empty?: { text: Set<Element>; image: Set<Element> };
  bending?: Element[];
  settledStyleElements?: Element[];
}

interface UITree {
  build: number;
  program: Game["program"];
  declarations: number;
  calls: boolean;
  pure: boolean;
  pictures: Map<string, string>;
  globals: Set<string>;
  computed: boolean;
  shownValues?: ShownValues;
}

type ShownValues = ReadonlyMap<string, string | number | boolean | null>;

type ScreenState = Omit<UIState, ContentStateKey | "page"> & { page: Omit<PageState, "shown" | "beat" | "key"> };

export interface StandingScreen {
  build: number;
  program: Game["program"];
  contentOnly: boolean;
  pictures: string[];
  holding: { text: string[]; image: string[] };
  movable?: { values: ShownValues; state: ScreenState; content: ContentRecords };
}

export interface LineLabels {
  variant?: string;
  speaker?: string;
}

const sameLabels = (a: LineLabels | undefined, b: LineLabels | undefined): boolean =>
  a?.variant === b?.variant && a?.speaker === b?.speaker;

const aheadLine = (beat: Instructions): StreamAheadLine => {
  const line: StreamAheadLine = { text: beat.text ?? {} };
  if (beat.variant) line.variant = beat.variant;
  if (beat.speaker?.character) line.speaker = beat.speaker.character;
  return line;
};

export interface LineText extends LineLabels {
  text: TextState[];
}

export interface OpenLayout {
  name: string;
  screen?: string;
  auto?: true;
}

export interface StyleImageRecord {
  at?: string;
  wrote?: string;
  shows?: ImageState[];
  held?: true;
  due?: true;
  passing?: true;
}

export interface StyleImageNameState {
  holds: Record<string, string[]>;
}

interface StyleImageSubject {
  subject: StyleSubject;
  conditions: StyleImageConditions;
}

const ELEMENT_SUBJECT_TREE: StyleSubjectTree<Element> = {
  words: (element) => element.name.split(" "),
  parent: (element) => element.parent ?? undefined,
  previousSiblings: (element) => {
    const siblings = element.parent?.children ?? [];
    return siblings.slice(0, Math.max(0, siblings.indexOf(element))).reverse();
  },
};

export interface UIState {
  text?: Record<string, TextState[]>;
  writtenTexts?: Record<string, true>;
  lineText?: Record<string, LineText[]>;
  line?: LineLabels;
  textLine?: number;
  textWritten?: Record<string, number>;
  textCleared?: Record<string, number>;
  pictureCleared?: string[];
  image?: Record<string, ImageState[]>;
  styleImage?: Record<string, StyleImageRecord>;
  styleImageNames?: Record<string, StyleImageNameState>;
  styleConditions?: Record<string, boolean>;
  style?: Record<string, Record<string, string | null>>;
  attributes?: Record<string, Record<string, string | null>>;
  layout?: OpenLayout[];
  screensClosed?: string[];
  displayMode?: StartingDisplayMode;
  page?: PageState;
  streams?: Record<string, StreamState>;
  streamRuns?: Record<string, StreamRunState>;
  streamAhead?: Record<string, StreamAheadLine[]>;
  casts?: Record<string, CastState>;
}

type ContentStateKey =
  | "text"
  | "writtenTexts"
  | "lineText"
  | "line"
  | "textLine"
  | "textWritten"
  | "textCleared"
  | "pictureCleared"
  | "image";

const screenStateOf = (state: UIState): ScreenState => {
  const { text, writtenTexts, lineText, line, textLine, textWritten, textCleared, pictureCleared, image, page, ...screen } = state;
  const { shown, beat, key, ...entries } = page ?? { entries: [], current: 0 };
  return { ...screen, page: entries };
};

type ContentRecords = Pick<UIState, ContentStateKey>;

const contentRecordsOf = (state: UIState): ContentRecords => {
  const { text, writtenTexts, lineText, line, textLine, textWritten, textCleared, pictureCleared, image } = state;
  return { text, writtenTexts, lineText, line, textLine, textWritten, textCleared, pictureCleared, image };
};

const changedKeys = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): string[] =>
  [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter(
    (key) => !sameValue(ownEntry(a, key), ownEntry(b, key)),
  );

const changedEntries = (a: readonly string[] = [], b: readonly string[] = []): string[] => [
  ...a.filter((entry) => !b.includes(entry)),
  ...b.filter((entry) => !a.includes(entry)),
];

const READS_ONLY_GLOBALS = /^{?[\w\s.+\-*/%<>=~]+}?$/;

const STRING_LITERALS = /"[^"\\\n]*"|'[^'\\\n]*'/g;

export type ImageRecords = Pick<UIState, "image" | "pictureCleared">;

export type StyleImageRecords = Pick<UIState, "styleImage" | "styleImageNames" | "styleConditions">;

export function pickImageRecords(state: UIState): ImageRecords {
  return { image: state.image, pictureCleared: state.pictureCleared };
}

export function pickStyleImageRecords(state: UIState): StyleImageRecords {
  return {
    styleImage: state.styleImage,
    styleImageNames: state.styleImageNames,
    styleConditions: state.styleConditions,
  };
}

export function writeImageRecords(state: UIState, records: ImageRecords): void {
  const { image, pictureCleared } = structuredClone(records);
  if (image) {
    state.image = image;
  } else {
    delete state.image;
  }
  if (pictureCleared) {
    state.pictureCleared = pictureCleared;
  } else {
    delete state.pictureCleared;
  }
}

export function writeStyleImageRecords(state: UIState, records: StyleImageRecords): void {
  const { styleImage, styleImageNames, styleConditions } = structuredClone(records);
  if (styleImage) {
    state.styleImage = styleImage;
  } else {
    delete state.styleImage;
  }
  if (styleImageNames) {
    state.styleImageNames = styleImageNames;
  } else {
    delete state.styleImageNames;
  }
  if (styleConditions) {
    state.styleConditions = styleConditions;
  } else {
    delete state.styleConditions;
  }
}

const PAGE_COLUMN = "textstreamcolumn";

const PAGE_SCROLLER = "textstream";

type ReactiveEnv = Record<string, unknown>;

type ReactiveDeps = { globals: Set<string>; tables: Set<TableId> };

type StoryRef = Extract<ValueRef, { kind: "table" | "function" }>;

type StoryTextRef = Extract<ValueRef, { kind: "text" }>;

const isStoryTextRef = (value: unknown): value is StoryTextRef =>
  typeof value === "object" && value !== null && (value as ValueRef).kind === "text";

const noDeps = (): ReactiveDeps => ({ globals: new Set(), tables: new Set() });

const depsOf = (deps: Deps): ReactiveDeps => ({
  globals: new Set(deps.globals),
  tables: new Set(deps.tables),
});

const isStoryRef = (value: unknown): value is StoryRef =>
  typeof value === "object" &&
  value !== null &&
  ((value as ValueRef).kind === "table" || (value as ValueRef).kind === "function");

const refKey = (ref: StoryRef): bigint =>
  ref.kind === "table" ? BigInt(ref.table) * 2n : BigInt(ref.function) * 2n + 1n;

const sameResult = (a: unknown, b: unknown): boolean =>
  isStoryRef(a) && isStoryRef(b)
    ? refKey(a) === refKey(b)
    : isStoryTextRef(a) && isStoryTextRef(b)
      ? sameShownParts(a.text, b.text)
      : a === b;

const resultOf = (ref: ValueRef | undefined): unknown =>
  ref === undefined ? null : ref.kind === "value" ? ref.value : ref;

const argumentOf = (value: unknown): Argument =>
  typeof value === "object" && value !== null
    ? (value as Argument)
    : {
        kind: "value",
        value:
          typeof value === "boolean" || typeof value === "number" || typeof value === "string"
            ? value
            : null,
      };

interface ReactiveText {
  element: Element;
  content: ContentPart[];
  last: string;
  deps: ReactiveDeps;
}

interface ReactiveAttr {
  element: Element;
  prop: string;
  propValue: PropValue;
  boolean: boolean;
  last: string | null;
  deps: ReactiveDeps;
}

interface ReactiveSliderFill {
  element: Element;
  value: PropValue;
  min: PropValue;
  max: PropValue;
  last: string;
  deps: ReactiveDeps;
}

interface ReactiveStyle {
  element: Element;
  prop: string;
  propValue: PropValue;
  last: string | null;
  deps: ReactiveDeps;
}

type ReactiveItem = { el: Element } | { region: ReactiveRegion };
type ReactiveGroup = ReactiveItem[];

interface CondRegion {
  kind: "cond";
  parent: Element;
  node: IfNode | MatchNode;
  active: number;
  scope: ReactiveScope;
  deps: ReactiveDeps;
  siblings: ReactiveGroup;
  content: ReactiveGroup;
  owner?: ReactiveRegion;
}

interface ForIteration {
  key: unknown;
  scope: ReactiveScope;
  content: ReactiveGroup;
}

interface ForRegion {
  kind: "for";
  parent: Element;
  node: ForNode;
  iterations: ForIteration[];
  siblings: ReactiveGroup;
  elseScope?: ReactiveScope;
  elseContent?: ReactiveGroup;
  slots?: SlotMap;
  base?: string;
  labels?: EntryLabels;
  owner?: ReactiveRegion;
}

interface ComponentRegion {
  kind: "component";
  parent: Element;
  node: ElementNode;
  comp: ComponentNode;
  scope: ReactiveScope;
  content: ReactiveGroup;
  siblings: ReactiveGroup;
  owner?: ReactiveRegion;
}

interface SlotRegion {
  kind: "slot";
  parent: Element;
  content: ReactiveGroup;
  siblings: ReactiveGroup;
  owner?: ReactiveRegion;
}

type ReactiveRegion = CondRegion | ForRegion | ComponentRegion | SlotRegion;

type SlotMap = Map<
  string,
  {
    children: BodyNode[];
    scope: ReactiveScope;
    host?: (region: SlotRegion) => void;
  }
>;

interface ElementPlace {
  name?: string;
  path?: string;
  certain: boolean;
  children: ElementPlace[];
}

interface ScreenFrame {
  element: Element;
  scope: ReactiveScope;
  hosts: WeakSet<SlotRegion>;
  fallback?: SlotRegion;
}

const CONTENT_TAGS: ReadonlySet<string> = new Set(["text", "stroke", "image", "mask"]);

const holdsContent = (el: Element): boolean => el.name.split(" ").some((c) => CONTENT_TAGS.has(c));

const isEmptyContent = (node: BodyNode): boolean =>
  node.kind === "element" &&
  CONTENT_TAGS.has(node.tag) &&
  !node.content?.length &&
  !node.params?.length &&
  !node.children.length &&
  Object.keys(node.props).length === 0;

const CONTENT_OF: Record<ContentKind, readonly string[]> = { text: ["text", "stroke"], image: ["image", "mask"] };

const ownsContent = (
  kind: ContentKind,
  nodes: readonly BodyNode[] | undefined,
  components: Record<string, ComponentNode>,
): boolean =>
  (nodes ?? []).some((node) => {
    if (node.kind === "slot") {
      return true;
    }
    if (node.kind !== "element") {
      return bodyChildLists(node).some(([, children]) => ownsContent(kind, children, components));
    }
    if (components[node.tag]) {
      return true;
    }
    return (
      [node.tag, ...node.classes].some((name) => CONTENT_OF[kind].includes(name)) &&
      (!!node.content?.length || !!node.params?.length || node.children.length > 0)
    );
  });

const isStruct = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const renderedProps = (node: ElementNode) =>
  Object.entries(node.props).filter(([prop]) => !ENGINE_PROPS.has(prop));

interface ReactiveScope {
  env: ReactiveEnv;
  texts: ReactiveText[];
  regions: ReactiveRegion[];
  attrs: ReactiveAttr[];
  styles: ReactiveStyle[];
  sliderFills: ReactiveSliderFill[];
  streams: MountedStream[];
  casts: MountedCast[];
  slots?: SlotMap;
  base?: string;
  labels?: EntryLabels;
}

interface EntryLabels {
  parent: Element;
  entry: StreamEntry;
}

type ScopeContext = Pick<ReactiveScope, "slots" | "base" | "labels">;

const AVATAR_ELEMENT = "avatar";

interface StreamEntryView {
  group: ReactiveGroup;
  scope: ReactiveScope;
  reserved?: boolean;
  carried?: boolean;
  repeated?: boolean;
  avatar?: string;
}

interface Presented {
  time?: number;
  lag?: number;
  complete: boolean;
  held?: true;
}

interface PresentedText extends Presented {
  sequence: TextInstruction[];
  shown: number;
  current: TextInstruction[];
  currentShown: number;
  line?: LineLabels;
}

interface CastEntryView {
  group: ReactiveGroup;
  scope: ReactiveScope;
  written: Map<string, string>;
  marks: string;
}

interface StreamAt {
  layout: string;
  index: number;
}

interface MountedCast {
  key: string;
  element: Element;
  node: StreamNode;
  scope: ReactiveScope;
  views: Map<number, CastEntryView>;
}

interface CastWrite {
  key: string;
  only?: "marked" | "unmarked";
  id: number;
  kind: "image" | "text";
  target: string;
  image?: ImageInstruction[] | null;
  text?: TextInstruction[] | null;
  view?: PictureView;
  exits?: boolean;
  shown?: number;
}

interface MountedStream {
  at: StreamAt;
  key: string;
  element: Element;
  node: StreamNode;
  scope: ReactiveScope;
  entries: StreamEntryView[];
  rendered: string[];
  latest?: StreamEntryView;
  bottom: boolean;
  awaitingLeave?: boolean;
  growing?: { index: number; shown: StreamEntry; reused: boolean };
}

export const INPUT_WIDGETS: Record<
  string,
  { inputType: string; attributes?: Record<string, string> }
> = {
  input: { inputType: "text" },
  slider: { inputType: "range" },
  checkbox: { inputType: "checkbox" },
  radio: { inputType: "radio" },
  switch: { inputType: "checkbox", attributes: { role: "switch" } },
};

const ELEMENT_TAGS: Record<string, string> = {
  link: "a",
  button: "button",
  label: "label",
  span: "span",
  divider: "hr",
  list: "ul",
  orderedlist: "ol",
  item: "li",
  table: "table",
  tablehead: "thead",
  tablebody: "tbody",
  tablefoot: "tfoot",
  tablerow: "tr",
  head: "th",
  cell: "td",
  strong: "strong",
  emphasis: "em",
  quote: "blockquote",
  citation: "cite",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  code: "code",
  kbd: "kbd",
  preformatted: "pre",
  paragraph: "p",
  small: "small",
  sub: "sub",
  sup: "sup",
  figure: "figure",
  caption: "figcaption",
  picture: "img",
  article: "article",
  section: "section",
  header: "header",
  footer: "footer",
  form: "form",
  fieldset: "fieldset",
  legend: "legend",
  foldout: "details",
  modal: "dialog",
  progress: "progress",
};

const IMPLICIT_LABEL_TAGS: Record<string, { type: string; name: string }> = {
  foldout: { type: "summary", name: "foldoutlabel" },
};


const CUTSCENE_MUSIC_FADE = 0.5;

const keysByWord = (keys: Iterable<string>): Map<string, string[]> => {
  const index = new Map<string, string[]>();
  for (const key of keys) {
    for (const word of new Set(key.split(" "))) {
      let list = index.get(word);
      if (!list) {
        list = [];
        index.set(word, list);
      }
      list.push(key);
    }
  }
  return index;
};

const keysCovering = (index: ReadonlyMap<string, readonly string[]>, target: string): string[] => {
  const words = target.split(" ");
  let fewest: readonly string[] | undefined;
  for (const word of words) {
    const keys = index.get(word) ?? [];
    if (!fewest || keys.length < fewest.length) {
      fewest = keys;
    }
  }
  return (fewest ?? []).filter(
    (key) => key === target || words.every((w) => key.split(" ").includes(w)),
  );
};

const SHOWING_CONDITION =
  /@showing\(\s*([_\p{L}][\p{L}\p{N}_-]*(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)\s*\)/gu;

const LINE_CONDITION = /@(variant|speaker)\(/gu;

export const UNKNOWN_COLOR_SCHEME_MESSAGE =
  "ui.color_scheme must be system, light or dark. Using system.";

export const INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE =
  "ui.scale_with_screen_size must be true or false. Using true.";

export const UNKNOWN_SCREEN_MATCH_MODE_MESSAGE =
  "ui.screen_match_mode must be match, expand or shrink. Using match.";

export const INVALID_SCREEN_MATCH_MESSAGE =
  "ui.match must be a number between 0 and 1. Clamping to [0, 1].";

export const INVALID_REFERENCE_RESOLUTION_MESSAGE =
  "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.";

export type UIMessageMap = AnimateElementsMessageMap &
  BatchElementsMessageMap &
  BeginReconcileMessageMap &
  CreateElementMessageMap &
  DestroyElementMessageMap &
  MoveElementMessageMap &
  ObserveElementMessageMap &
  PlayCutsceneMessageMap &
  PresenceElementsMessageMap &
  LayoutMotionMessageMap &
  StyleImageMessageMap &
  StyleImagesMessageMap &
  MotionBeginMessageMap &
  MotionEndedMessageMap &
  SetThemeMessageMap &
  ShowingMessageMap &
  SkipCutsceneMessageMap &
  EndLeaveMessageMap &
  SpeechMessageMap &
  SweepReconcileMessageMap &
  UnobserveElementMessageMap &
  UpdateElementMessageMap &
  WriteImageMessageMap &
  WriteTextMessageMap;

export class UIModule extends Module<UIState, UIMessageMap, UIBuiltins> {
  protected _root?: Element;

  protected _uiBatch: IMessage[] = [];
  protected _uiBatchScheduled = false;

  protected _compose?: Composition;

  protected _mountOwners = new Map<Promise<void>, Composition>();

  protected _pendingOpens = new Map<
    string,
    Set<{ cancelled: boolean; cancel: () => void }>
  >();

  protected _retiring = new Set<Retirement>();

  protected _leavingRoots = new WeakSet<Element>();

  protected _vacating = new WeakMap<Element, BeatWait>();

  protected _awaitingEntry = new WeakSet<Element>();


  protected _exits = new Set<PictureExit>();

  protected _exitReports = new WeakMap<IMessage, Promise<unknown>>();

  protected _motion = false;

  protected _still = false;

  protected _endsTransitions = true;

  protected _settlingMotion = false;

  protected _contents = new WeakMap<Element, Set<ContentKind>>();

  protected _slots = new WeakMap<Element, Element[]>();

  protected _presence = new Map<Element, PresenceRecord>();

  protected _leaving = new Map<Element, Leave>();

  protected _leavingScheduled = false;

  protected _beat?: BeatWait;

  protected _beatSerial = 0;

  protected _inlineLayout = false;

  protected _beatRemovals = false;

  protected _beatTimed = new WeakSet<IMessage>();

  protected _beatPictures?: BeatPicture[];

  protected _collectingBeatPictures = false;

  protected _realizationChange?: { promise: Promise<void>; resolve: () => void };

  protected _events: Partial<
    Record<string, Record<string, (event: Event) => void>>
  > = {};

  protected _clearOnContinue: Set<string> = new Set();

  protected _keptThroughConnect: string[] = [];

  protected _contentSlots: Set<string> = new Set();

  protected _slotPaths: Set<string> = new Set();

  protected _ownPaths: Record<ContentKind, Set<string>> = { text: new Set(), image: new Set() };

  protected _clearPaths: Map<string, string[]> = new Map();

  protected _unmarkedKeys: Set<string> = new Set();

  protected _nodePaths = new WeakMap<object, string>();

  protected _elementPaths = new WeakMap<Element, string>();

  protected _roots: Map<string, string> = new Map();

  protected _showingStyles?: unknown;

  protected _showingWatched: ReadonlySet<string> = new Set();

  protected _showingSent?: Map<string, number>;

  protected _showingHidden = new WeakSet<Element>();

  protected _showingContent = new WeakSet<Element>();

  protected _overwritten: Record<ContentKind, WeakSet<Element>> = { text: new WeakSet(), image: new WeakSet() };

  protected _lineWatched: ReadonlySet<string> = new Set();

  protected _lineSent?: string;

  protected _limits = new WeakMap<Element, LineLabels>();

  protected _reactive = false;

  protected _refreshAll = false;

  protected _screenEdits = 0;

  protected _displayTargetsChanged = false;

  protected _displayTargetMarks = new WeakMap<Element, string | null>();

  protected _refreshing = false;

  protected _tree?: UITree;

  protected _treeBuilds = 0;

  protected _building?: UITree & { writes: boolean };

  protected _restoredEdits?: number;

  protected _reconcileLayouts = false;

  protected _standing?: StandingScreen;

  protected _clearedPictures?: Record<string, ImageState[]>;

  protected _clearedStyleShows?: Record<string, Record<string, ImageState[]>>;

  protected _imageRecordsBeforeWrite?: ImageRecords;

  protected _styleReports?: Map<string, StyleImageRecord | undefined>;

  protected _uiOps = 0;

  protected _standingOps?: number;

  protected _sweptBeforePlay = false;

  constructor(game: Game) {
    super(game);
    this.initLayouts();
  }

  override onProgramUpdate(): void {
    this.initLayouts();
  }

  override onStart(): void {
    this._refreshAll = true;
    this.page.started();
    this.casts.forget();
    this.casts.started();
    this.streams.started();
  }

  protected _reads?: ReactiveDeps;

  protected tracked<T>(work: () => T): { value: T; deps: ReactiveDeps } {
    const outer = this._reads;
    const deps = noDeps();
    this._reads = deps;
    try {
      return { value: work(), deps };
    } finally {
      this._reads = outer;
      if (outer) {
        deps.globals.forEach((name) => outer.globals.add(name));
        deps.tables.forEach((table) => outer.tables.add(table));
      }
    }
  }

  protected evalBinding(binding: Binding, env?: ReactiveEnv): unknown {
    const exprId = binding?.exprId;
    if (!exprId) {
      return undefined;
    }
    const tree = this._building ?? this._tree;
    if (tree && !READS_ONLY_GLOBALS.test((binding.source ?? "(").replace(STRING_LITERALS, "0"))) {
      tree.computed = true;
    }
    const what = `Error evaluating \`${binding.source ?? exprId}\``;
    const params = binding.params ?? [];
    const unset = params.find((name) => env?.[name] == null);
    if (unset !== undefined) {
      if (this._game.vm.hasFunction(exprId)) {
        this.noteFailedBinding();
        this.reportRuntimeError(what, `\`${unset}\` has no value`);
      }
      return undefined;
    }
    const args = params.map((name) => argumentOf(env?.[name]));
    let called: ReturnType<Game["vm"]["callTracked"]>;
    try {
      called = this._game.vm.callTracked(exprId, args);
    } catch (e) {
      this.noteFailedBinding();
      this.reportRuntimeError(what, e);
      return undefined;
    }
    if (called.ok) {
      this.noteReads(called.reads);
      this.noteCall(called);
      return resultOf(called.values[0]);
    }
    const failure = called.failure;
    if (failure.kind === "unknownFunction") {
      return undefined;
    }
    this.noteFailedBinding();
    if (failure.kind === "raised") {
      this.noteReads(failure.reads);
      this.noteCall(failure);
    } else if (failure.kind === "paused") {
      this.reportRuntimeError(what, "the story is paused inside a line");
    } else {
      this.reportRuntimeError(what, `argument ${failure.index + 1} is no longer held by the story`);
    }
    return undefined;
  }

  protected noteReads(reads: Deps): void {
    const tree = this._building ?? this._tree;
    if (tree) {
      reads.globals.forEach((name) => tree.globals.add(name));
      tree.computed ||= reads.tables.length > 0;
    }
    const into = this._reads;
    if (into) {
      reads.globals.forEach((name) => into.globals.add(name));
      reads.tables.forEach((table) => into.tables.add(table));
    }
  }

  protected noteCall(record: CallRecord): void {
    const watch = this._buildWatch;
    if (watch && (record.draws > 0 || record.ambientReads > 0 || record.diagnostics.length > 0)) {
      watch.touched = true;
    }
    this._game.noteCall(record);
  }

  protected noteFailedBinding(): void {
    if (this._building) {
      this._building.writes = true;
    }
  }

  protected reportRuntimeError(what: string, e: unknown): void {
    const detail = e instanceof Error ? e.message : String(e);
    this._game.reportDiagnostics([
      { severity: "error", message: `${what}: ${detail}`, address: null },
    ]);
  }

  protected readonly _envRefs = new WeakMap<ReactiveEnv, Map<string, StoryRef>>();

  protected readonly _envRefsReleased = new FinalizationRegistry<Map<string, StoryRef>>(
    (refs) => {
      for (const ref of refs.values()) {
        this._game.vm?.releaseRef(ref);
      }
    },
  );

  protected bindEnv(env: ReactiveEnv, name: string, value: unknown): void {
    let refs = this._envRefs.get(env);
    const before = refs?.get(name);
    if (before && isStoryRef(value) && refKey(before) === refKey(value)) {
      env[name] = value;
      return;
    }
    if (before) {
      refs!.delete(name);
      this._game.vm.releaseRef(before);
    }
    if (isStoryRef(value) && this._game.vm.holdRef(value)) {
      if (!refs) {
        refs = new Map();
        this._envRefs.set(env, refs);
        this._envRefsReleased.register(env, refs, env);
      }
      refs.set(name, value);
    }
    env[name] = value;
  }

  protected get breakpoints(): Record<string, number> {
    return this.context.config?.ui?.breakpoints ?? builtinBreakpoints;
  }

  override getStored(): string[] {
    return [];
  }

  override onReset() {
    this._carriedStylePictures = undefined;
    this._carriedStyleConditions = undefined;
    this._transientStyleImages?.clear();
    this.settleBeat();
    this._exits.clear();
    this._inlineLayout = false;
    this._events = {};
    this._mountedLayouts = new Map();
    this._mountedScreens = new Map();
    this._premounts = new Map();
    this._morphEpoch += 1;
    this._clearedPictures = undefined;
    this._clearedStyleShows = undefined;
  }

  override async onLoad() {
    this._carriedStylePictures = undefined;
    this._carriedStyleConditions = undefined;
    this._transientStyleImages?.clear();
    this._morphEpoch += 1;
    this._clearedPictures = undefined;
    this._clearedStyleShows = undefined;
    this.page.loaded();
    this.streams.loaded();
    this.casts.loaded();
  }

  protected _returnMounts?: () => void;

  override onReplay(): void {
    this._returnMounts = this.setMountsAside();
  }

  override onReplayEnd(): void {
    this._returnMounts?.();
    this._returnMounts = undefined;
  }

  protected setMountsAside(): () => void {
    const layouts = this._mountedLayouts;
    const screens = this._mountedScreens;
    const returnStreams = this.streams.setMountsAside();
    const returnCasts = this.casts.setMountsAside();
    this._mountedLayouts = new Map();
    this._mountedScreens = new Map();
    return () => {
      this._mountedLayouts = layouts;
      this._mountedScreens = screens;
      returnStreams();
      returnCasts();
    };
  }

  override onPreview() {
    this._clearedPictures = undefined;
    this._clearedStyleShows = undefined;
  }

  protected keptTargets(
    beat: Pick<Instructions, "image" | "extended">,
  ): string[] {
    const cleared = this._clearedPictures;
    if (!cleared) {
      return [];
    }
    const image = beat.image ?? {};
    const targets = new Set([...Object.keys(cleared), ...Object.keys(this._clearedStyleShows ?? {})]);
    return [...targets].filter(
      (target) =>
        (beat.extended || image[target]) &&
        !image[target]?.some(
          (event) => event.control === "show" && event.assets?.length,
        ),
    );
  }

  clearedPictureNames(
    beat: Pick<Instructions, "image" | "extended">,
  ): string[] {
    const names: string[] = [];
    const cleared = this._clearedPictures;
    if (cleared) {
      for (const target of this.keptTargets(beat)) {
        for (const event of cleared[target] ?? []) {
          if (event.control !== "hide" && event.assets?.length) {
            names.push(...event.assets);
          }
        }
      }
    }
    return names;
  }

  protected clearTransientPictures(targets: string[]): Promise<void> {
    const cleared: Record<string, ImageState[]> = {};
    const shows: Record<string, Record<string, ImageState[]>> = {};
    for (const target of targets) {
      const state = this._state.image?.[target];
      if (state?.length) {
        cleared[target] = state;
      }
      for (const element of this.styleImageReach(target)) {
        const held = this._state.styleImage?.[element.id]?.shows;
        if (held) {
          (shows[target] ??= {})[element.id] = structuredClone(held);
        }
      }
    }
    this._clearedPictures = cleared;
    this._clearedStyleShows = shows;
    return this.image.clearMarked(targets);
  }

  override onRestart() {
    this._morphEpoch += 1;
  }

  imageRecords(): ImageRecords {
    return structuredClone(pickImageRecords(this._state));
  }

  restoreImageRecords(records: ImageRecords): void {
    writeImageRecords(this._state, records);
  }

  trackStyleReports(): void {
    this._styleReports = new Map();
  }

  untrackStyleReports(): void {
    this._styleReports = undefined;
  }

  withStyleReports(records: StyleImageRecords): StyleImageRecords {
    const reports = this._styleReports;
    if (!reports?.size) {
      return records;
    }
    const styleImage = { ...records.styleImage };
    const picture = (record: StyleImageRecord | undefined) =>
      this.image.shownIn(record?.shows ?? [])?.assets.join(" ") ?? "";
    for (const [id, record] of reports) {
      const carried = styleImage[id];
      if (carried && picture(carried) === picture(record)) {
        continue;
      }
      if (record) {
        styleImage[id] = structuredClone(record);
      } else {
        delete styleImage[id];
      }
    }
    return { ...records, styleImage };
  }

  carryReportedStyleImages(): void {
    this._carriedStylePictures = new Map(this._reportedStylePictures);
    this._carriedStyleConditions = this._reportedStyleConditions ? { ...this._reportedStyleConditions } : undefined;
  }

  protected replayCarriedStylePictures(): Promise<void>[] {
    const carried = this._carriedStylePictures;
    const carriedConditions = this._carriedStyleConditions;
    this._carriedStylePictures = undefined;
    this._carriedStyleConditions = undefined;
    if (!carried) {
      return [];
    }
    const truth = this.styleConditionTruth();
    const parked = new Map<string, Record<string, ImageState[]>>();
    for (const shows of Object.values(this._clearedStyleShows ?? {})) {
      for (const id of Object.keys(shows)) {
        parked.set(id, shows);
      }
    }
    const tasks: Promise<void>[] = [];
    for (const element of this.styleImageElements()) {
      const picture = carried.get(element.id);
      const record = this._state.styleImage?.[element.id];
      if (picture === undefined || record?.wrote !== undefined) {
        continue;
      }
      const conditionKeys = this.styleImagesOf(element).flatMap((conditions) => this.styleConditionKeys(conditions));
      const conditionsChanged =
        conditionKeys.length > 0 &&
        (!carriedConditions || conditionKeys.some((key) => Boolean(truth[key]) !== Boolean(carriedConditions[key])));
      if (conditionsChanged) {
        if (this._compose) {
          (this._compose.settledStyleElements ??= []).push(element);
        }
        continue;
      }
      const slot = parked.get(element.id);
      if (record?.held && slot) {
        record.wrote = picture;
        continue;
      }
      const written = this.applyStyleImage(element, picture);
      const shows = this._state.styleImage?.[element.id]?.shows;
      if (slot && shows) {
        slot[element.id] = structuredClone(shows);
      }
      if (written) {
        tasks.push(written);
      }
    }
    return tasks;
  }

  styleImageRecords(): StyleImageRecords {
    return structuredClone(pickStyleImageRecords(this.state as UIState));
  }

  noteImageRecordsBeforeWrite(): void {
    this._imageRecordsBeforeWrite ??= this.imageRecords();
  }

  takeImageRecordsBeforeWrite(): ImageRecords | undefined {
    const records = this._imageRecordsBeforeWrite;
    this._imageRecordsBeforeWrite = undefined;
    return records;
  }

  forgetDisplayedImages() {
    delete this._state.image;
  }

  protected reconcileRoutedLayouts(): void {
    if (!this._reconcileLayouts) {
      return;
    }
    this._reconcileLayouts = false;
    const edits = this._screenEdits;
    const open = new Set((this._state.layout ?? []).map((s) => s.name));
    const stale = [...this._mountedLayouts.keys()].filter(
      (name) => !UIModule.MANAGED_LAYOUTS.has(name) && !open.has(name),
    );
    const missing = [...open].filter((name) => !this._mountedLayouts.has(name));
    if (missing.length > 0) {
      const epoch = this._game.connection.epoch;
      const presentation = this._presentation;
      const mounted = this.applyLayoutInstructions(
        missing.map((name) => ({ control: LayoutVerb.open, name, auto: true })),
        true,
      );
      this.composeWait(
        mounted.then(async () => {
          if (!this.superseded(epoch) && this.isCurrentPresentation(presentation)) {
            await Promise.all([...this.restoreTexts(), ...this.restoreProperties()]);
          }
        }),
      );
    }
    for (const name of stale) {
      void this.closeLayout(name, undefined, true, true);
    }
    this._screenEdits = edits;
  }

  sweepBeforePlay() {
    this.sweepReconcile();
    this._sweptBeforePlay = true;
  }

  async finishConnect(epoch?: number): Promise<void> {
    if (
      (epoch !== undefined && this.superseded(epoch)) ||
      !this._compose ||
      this._compose.kind !== "display"
    ) {
      return;
    }
    this.reconcileRoutedLayouts();
    this._compose.standing = this.standingScreen();
    this._sweptBeforePlay = true;
    await this.endCompose({ sweep: true });
  }

  sweepReconcile() {
    const swept = this._sweptBeforePlay;
    this._sweptBeforePlay = false;
    this.reconcileRoutedLayouts();
    const standing = this.standingScreen();
    if (this._compose) {
      this._compose.standing = standing;
      if (!swept) {
        void this.endCompose({ sweep: true });
      }
      return;
    }
    this.flushUIBatch();
    if (!swept) {
      this.emit(SweepReconcileMessage.type.notification({}));
    }
    this._standing = standing;
    this._standingOps = this._uiOps;
  }

  protected standingScreen(): StandingScreen | undefined {
    const tree = this._tree;
    if (!tree || this._restoredEdits === undefined) {
      return undefined;
    }
    const waiting = [...this._pendingOpens.values()].some((s) => s.size > 0);
    const movable = this.movableScreen(tree);
    return {
      ...(movable ? { movable } : {}),
      holding: {
        text: Object.keys(this._state.text ?? {}),
        image: Object.keys(this._state.image ?? {}),
      },
      build: tree.build,
      program: this._game.program,
      contentOnly:
        this._screenEdits === this._restoredEdits &&
        this._retiring.size === 0 &&
        !waiting &&
        this._mountOwners.size === 0,
      pictures: this.restoredPictureNames(),
    };
  }

  protected shownValues(tree: UITree): ShownValues | undefined {
    if (tree.computed) {
      return undefined;
    }
    const values = new Map<string, string | number | boolean | null>();
    for (const name of tree.globals) {
      const read = this._game.vm.global(name);
      if (!read.ok || (typeof read.value === "object" && read.value !== null)) {
        return undefined;
      }
      values.set(name, read.value);
    }
    return values;
  }

  protected movableScreen(tree: UITree): StandingScreen["movable"] {
    const values = this.shownValues(tree);
    if (
      !values ||
      !tree.shownValues ||
      !sameEntries(values, tree.shownValues) ||
      this.styleImageElements().length > 0 ||
      Object.values(this._events).some((handlers) => Object.keys(handlers ?? {}).length > 0)
    ) {
      return undefined;
    }
    return {
      values,
      state: structuredClone(screenStateOf(this._state)),
      content: structuredClone(contentRecordsOf(this._state)),
    };
  }

  protected imagedElements(shown: boolean): Set<Element> {
    return new Set(
      Object.entries(this._state.image ?? {}).flatMap(([target, events]) =>
        (shown ? this.image.shownIn(events) : events?.length) ? this.textElements(target) : [],
      ),
    );
  }

  protected reachedElements(targets: Record<ContentKind, readonly string[]>): Record<ContentKind, Set<Element>> {
    return {
      text: new Set([...new Set(targets.text)].flatMap((target) => this.textElements(target))),
      image: new Set([...new Set(targets.image)].flatMap((target) => this.textElements(target))),
    };
  }

  protected changedContent(shown: ContentRecords): Record<ContentKind, Set<Element>> {
    const loaded = contentRecordsOf(this._state);
    const relabeled = sameValue(shown.line, loaded.line)
      ? []
      : [...Object.keys(shown.lineText ?? {}), ...Object.keys(loaded.lineText ?? {})];
    const changed = this.reachedElements({
      text: [
        ...changedKeys(shown.text, loaded.text),
        ...changedKeys(shown.lineText, loaded.lineText),
        ...changedKeys(shown.textWritten, loaded.textWritten),
        ...relabeled,
      ],
      image: changedKeys(shown.image, loaded.image),
    });
    const paths: Record<ContentKind, Set<string>> = {
      text: new Set(changedKeys(shown.textCleared, loaded.textCleared)),
      image: new Set(changedEntries(shown.pictureCleared, loaded.pictureCleared)),
    };
    if (paths.text.size > 0 || paths.image.size > 0) {
      const visit = (el: Element) => {
        const path = this.elementPath(el);
        for (const kind of ["text", "image"] as const) {
          if (path !== undefined && paths[kind].has(path)) {
            changed[kind].add(el);
          }
        }
        el.children.forEach(visit);
      };
      visit(this.getOrCreateRootLayoutElement());
    }
    return changed;
  }

  protected restoresContent(shown: ContentRecords): boolean {
    const ownOf = (elements: Set<Element>, kind: ContentKind) =>
      new Set([...elements].filter((el) => this._ownPaths[kind].has(this.elementPath(el) ?? "")));
    const held = this.reachedElements({
      text: [...Object.keys(shown.text ?? {}), ...Object.keys(shown.lineText ?? {})],
      image: Object.keys(shown.image ?? {}),
    });
    const ownHeld = { text: ownOf(held.text, "text"), image: ownOf(held.image, "image") };
    if (this._ownPaths.text.size > 0 || this._ownPaths.image.size > 0) {
      const lost = (el: Element): boolean =>
        (Object.keys(ownHeld) as ContentKind[]).some(
          (kind) =>
            this._overwritten[kind].has(el) &&
            !ownHeld[kind].has(el) &&
            this._ownPaths[kind].has(this.elementPath(el) ?? ""),
        ) || el.children.some(lost);
      if (lost(this.getOrCreateRootLayoutElement())) {
        return false;
      }
    }
    const changed = this.changedContent(shown);
    const checked = {
      text: new Set([...changed.text, ...ownHeld.text]),
      image: new Set([...changed.image, ...ownHeld.image]),
    };
    if (checked.text.size === 0 && checked.image.size === 0) {
      return true;
    }
    const saved = this.savedElements();
    const unsaved = [...this._contentSlots].filter((target) => !this.holdsSaved(target, saved));
    const texts = this.heldTextElements();
    const pictured = this.imagedElements(true);
    const imaged = this.imagedElements(false);
    const emptied: Record<ContentKind, Set<Element>> = {
      text: new Set(unsaved.flatMap((target) => this.clearReach(target, "unmarked"))),
      image: new Set(
        unsaved.filter((target) => !this._clearOnContinue.has(target)).flatMap((target) => this.textElements(target)),
      ),
    };
    const cleared = new Set(this._state.pictureCleared ?? []);
    return (["text", "image"] as const).every((kind) =>
      [...checked[kind]].every((el) => {
        const path = this.elementPath(el) ?? "";
        const own = this._ownPaths[kind].has(path);
        const restores =
          kind === "text" ? texts.has(el) : (own ? pictured : imaged).has(el) && !cleared.has(path);
        if (own) {
          return !ownHeld[kind].has(el) || (!this._clearMarked.has(el) && restores);
        }
        return this._clearMarked.has(el) || restores || emptied[kind].has(el);
      }),
    );
  }

  protected layoutsInOpenOrder(): boolean {
    const open = (this._state.layout ?? []).flatMap(({ name }) =>
      name && !UIModule.MANAGED_LAYOUTS.has(name) ? [name] : [],
    );
    const names = new Map([...this._mountedLayouts].map(([name, { element }]) => [element, name]));
    const placed: string[] = [];
    const visit = (element: Element) => {
      const name = names.get(element);
      if (name === undefined) {
        element.children.forEach(visit);
      } else if (!UIModule.MANAGED_LAYOUTS.has(name)) {
        placed.push(name);
      }
    };
    visit(this.getOrCreateRootLayoutElement());
    return placed.length === open.length && placed.every((name, i) => name === open[i]);
  }

  standsForLoadedState(): boolean {
    const tree = this._tree;
    const movable = this._standing?.movable;
    if (!movable || !tree) {
      return false;
    }
    const values = this.shownValues(tree);
    return (
      values !== undefined &&
      sameEntries(values, movable.values) &&
      sameValue(movable.state, screenStateOf(this._state)) &&
      this.layoutsInOpenOrder() &&
      this.restoresContent(movable.content)
    );
  }

  get standing(): StandingScreen | undefined {
    return this._standing;
  }

  restoredPictureNames(): string[] {
    const names: string[] = [];
    const imageState = this._state.image;
    if (imageState) {
      const cleared = new Set(this.getTransientTargets());
      for (const [target, events] of Object.entries(imageState)) {
        if (cleared.has(target)) {
          continue;
        }
        for (const event of events ?? []) {
          if (event.control === "show" && event.assets?.length) {
            names.push(...event.assets);
          }
        }
      }
    }
    for (const record of Object.values(this._state.styleImage ?? {})) {
      for (const event of record.shows ?? []) {
        if (event.control === "show" && event.assets?.length) {
          names.push(...event.assets);
        }
      }
    }
    names.push(...this.casts.pictureNames());
    return names;
  }

  beatOnlyRefusal(): string | null {
    const standing = this._standing;
    const tree = this._tree;
    if (!standing || !tree || standing.build !== tree.build) {
      return "unshown";
    }
    if (!standing.contentOnly || this._uiOps !== this._standingOps) {
      return "screen";
    }
    if (tree.calls) {
      return "calls";
    }
    if (!tree.pure) {
      return "bindings";
    }
    const before = tree.program;
    const after = this._game.program;
    if (tree.declarations !== this._game.declarationsRun) {
      return "declarations";
    }
    const base = (program: Game["program"]) => {
      const revision = program?.contextRevision;
      return revision ? revision.slice(0, revision.lastIndexOf(":")) : undefined;
    };
    if (before !== after && (base(before) === undefined || base(before) !== base(after))) {
      return "context";
    }
    const sameTrees = (
      a: Record<string, unknown> | undefined,
      b: Record<string, unknown> | undefined,
    ) => {
      if (a === b) {
        return true;
      }
      const keys = Object.keys(a ?? {});
      return (
        keys.length === Object.keys(b ?? {}).length &&
        keys.every((k) => sameValue(a?.[k], b?.[k]))
      );
    };
    if (
      !sameTrees(before.sparkle?.layouts, after.sparkle?.layouts) ||
      !sameTrees(before.sparkle?.screens, after.sparkle?.screens) ||
      !sameTrees(before.sparkle?.components, after.sparkle?.components) ||
      before.styles !== after.styles ||
      before.layouts !== after.layouts ||
      before.components !== after.components ||
      before.screens !== after.screens
    ) {
      return "layouts";
    }
    for (const [name, resolved] of tree.pictures) {
      if (JSON.stringify(this.getImageSrcsByName(name)) !== resolved) {
        return "layouts";
      }
    }
    return null;
  }

  async onRedisplay(moved = false) {
    const standing = this._standing;
    this.discardCompose();
    this.setMotion(false);
    this._presentation += 1;
    this._standing = undefined;
    this._building = undefined;
    this._restoredEdits = undefined;
    const previewing = this.context?.system?.previewing;
    if (previewing != null && previewing !== false) {
      this.beginCompose("display");
    }
    this._reconcileLayouts = true;
    const transient = this.getTransientTargets();
    const holding = standing?.holding ?? { text: transient, image: transient };
    const c = this._compose;
    const saved = moved ? this.savedElements() : undefined;
    const emptySlots = saved
      ? [...this._contentSlots].filter((target) => !this.holdsSaved(target, saved))
      : [];
    const heldText = this.savedElements({ text: holding.text, image: [] });
    if (c && moved) {
      const cleared = [...transient, ...emptySlots].flatMap((target) => this.textElements(target));
      const without = (kind: ContentKind) =>
        new Set(
          cleared.filter((el) => {
            const contents = this.contentsOf(el);
            return !contents.has(kind) && (contents.size > 0 || this._showingHidden.has(el));
          }),
        );
      c.empty = { text: without("text"), image: without("image") };
    } else if (c && standing) {
      const held = this.savedElements(holding);
      const emptyOf = (holds: (target: string) => boolean) =>
        new Set(
          transient
            .filter((t) => !holds(t))
            .flatMap((t) => this.textElements(t))
            .filter((el) => !held.has(el)),
        );
      c.empty = {
        text: emptyOf((t) => this.holdsSaved(t, heldText)),
        image: emptyOf((t) => holding.image.includes(t)),
      };
    }
    this.flushUIBatch();
    this._sweptBeforePlay = false;
    this.emit(BeginReconcileMessage.type.notification({ content: true }));
    for (const room of this._heldRoom.values()) {
      room.signature = "";
    }
    this._game.vm.takeChanges();
    if (moved) {
      this._contents = new WeakMap();
      await this.clearUnsaved(transient, emptySlots);
      return;
    }
    await Promise.all([
      this.text.change(
        "redisplay",
        transient.filter((t) => this.holdsSaved(t, heldText)),
      ),
      this.clearTransientPictures(
        transient.filter((t) => holding.image.includes(t)),
      ),
    ]);
  }

  protected async clearUnsaved(transient: string[], emptySlots: string[]): Promise<void> {
    await Promise.all([
      this.text.change("connect reset", transient),
      this.text.change("unwritten slot", emptySlots),
      this.clearTransientPictures(transient),
      this.image.clearAll(
        emptySlots.filter((target) => !this._clearOnContinue.has(target) && this.textElements(target).length > 0),
      ),
    ]);
  }

  protected knownEmpty(kind: "text" | "image", elements: Element[]): boolean {
    const empty = this._compose?.empty?.[kind];
    return (
      empty !== undefined &&
      elements.length > 0 &&
      elements.every((el) => empty.has(el))
    );
  }

  protected noteContent(
    kind: "text" | "image",
    elements: Element[],
    empty: boolean,
  ): void {
    const set = this._compose?.empty?.[kind];
    if (set) {
      for (const el of elements) {
        if (empty) {
          set.add(el);
        } else {
          set.delete(el);
        }
      }
    }
  }

  markRestored() {
    const building = this._building;
    if (building) {
      this._building = undefined;
      this._tree = {
        build: building.build,
        program: building.program,
        declarations: building.declarations,
        calls: building.calls,
        pure: !building.writes,
        pictures: building.pictures,
        globals: building.globals,
        computed: building.computed,
      };
      this._tree.shownValues = this.shownValues(this._tree);
    }
    this._restoredEdits = this._screenEdits;
  }

  protected _buildWatch?: { reported: number; touched: boolean };

  protected watchBuild() {
    const vm = this._game.vm;
    vm.takeChanges();
    vm.trackWrites("off");
    vm.trackWrites("on");
    this._buildWatch = {
      reported: this._game.runtimeErrorsReported,
      touched: false,
    };
  }

  protected noteBuildWrites(changes: Deps) {
    const building = this._building;
    const watch = this._buildWatch;
    this._buildWatch = undefined;
    const vm = this._game.vm;
    const writes = vm.takeWriteSummary();
    vm.trackWrites("off");
    if (!building) {
      return;
    }
    if (!watch || writes.calls > 0) {
      building.calls = true;
    }
    if (
      !watch ||
      watch.touched ||
      changes.globals.length > 0 ||
      changes.tables.length > 0 ||
      writes.globals.length > 0 ||
      writes.tables.length > 0 ||
      writes.captures > 0 ||
      writes.visits.length > 0 ||
      writes.random ||
      this._game.runtimeErrorsReported !== watch.reported
    ) {
      building.writes = true;
    }
  }

  override onDestroy(): void {
    this.dropMorphBakes(() => true);
  }

  override async onConnected() {
    this._morphSent.clear();
    this._morphWritten.clear();
    this._morphsAhead = [];
    this.discardCompose();
    this._showingSent = undefined;
    this._lineSent = undefined;
    this.forgetPresence();
    this._standing = undefined;
    this._restoredEdits = undefined;
    this._reconcileLayouts = false;
    this._styleImageSeen = new WeakSet();
    this._styleImageRestored = new WeakSet();
    this._bends.clear();
    this.revertPassingStyleImages();
    this._tree = undefined;
    this._building = {
      build: ++this._treeBuilds,
      program: this._game.program,
      declarations: this._game.declarationsRun,
      calls: false,
      pure: true,
      pictures: new Map(),
      globals: new Set(),
      computed: false,
      writes: false,
    };
    this.beginCompose("display");
    this.flushUIBatch();
    this._sweptBeforePlay = false;
    this.emit(BeginReconcileMessage.type.notification({}));
    for (const r of [...this._retiring]) {
      this._retiring.delete(r);
      this.destroyElement(r.element);
      if (r.pin) {
        this._game.module.assets?.releaseRetiredLayout(r.pin);
      }
    }
    this._exits.clear();
    const epoch = this._game.connection.epoch;
    const themeVariables = this.getThemeVariables();
    this.loadTheme(themeVariables);
    this._root = undefined;
    this.page.forget();
    this.streams.forget();
    this._heldRoom.clear();
    this.casts.unmount();
    this._root = this.getOrCreateRootElement();
    this._events = {};
    this._reactive = true;
    this.constructStyles(themeVariables);
    if (this._game.program?.sparkle?.layouts) {
      const fonts = this._game.module.assets?.prepareLayout("main");
      if (fonts) {
        await fonts;
        if (this.superseded(epoch)) {
          return;
        }
      }
      this.constructLayoutsFromAst();
    } else {
      void this._game.module.assets?.prepareLayout("main");
      this.constructLayouts();
    }
    this.adoptStyleImageRecords();
    const kept = this._keptThroughConnect;
    this._keptThroughConnect = [];
    const transientTargets = this.getTransientTargets().filter(
      (target) => !kept.includes(target),
    );
    const saved = this.savedElements();
    const emptySlots = [...this._contentSlots].filter(
      (target) => !this.holdsSaved(target, saved),
    );
    await this.clearUnsaved(transientTargets, emptySlots);
  }

  override async onRestore() {
    this._layoutsAfterBeat = undefined;
    const epoch = this._game.connection.epoch;
    if (this._state.layout && this._reactive) {
      let remounted = false;
      for (const { name, auto } of this._state.layout) {
        if (
          name &&
          !UIModule.MANAGED_LAYOUTS.has(name) &&
          !this._mountedLayouts.has(name) &&
          !(auto && this._reconcileLayouts)
        ) {
          const layout = this._game.program?.sparkle?.layouts?.[name];
          if (layout) {
            const fonts = this._game.module.assets?.prepareLayout(name);
            if (fonts) {
              await fonts;
              if (this.superseded(epoch)) {
                return;
              }
            }
            if (this._building) {
              this.watchBuild();
            }
            this.hideUnwrittenTargets(this.constructLayoutFromAst(layout));
            if (this._building) {
              this.noteBuildWrites(this._game.vm.takeChanges());
            }
            remounted = true;
          }
        }
      }
      if (remounted) {
        this._game.vm.takeChanges();
        this.reveal();
      }
    }
    this.text.settle();
    this.recordNamedStyleImages();
    const tasks: Promise<void>[] = [
      ...this.restoreTexts(),
      ...Object.keys(this._state.image ?? {}).map((target) => this.image.restore(target)),
      ...this.restoreProperties(),
    ];
    this.page.restore();
    this.streams.restore();
    this.casts.restore();
    tasks.push(...this.restoreStyleImages(), ...this.replayCarriedStylePictures());
    this.noteRestoredStyleImages();
    await Promise.all(tasks);
  }

  protected restoreProperties(within?: (element: Element) => boolean): Promise<void>[] {
    return [
      ...Object.keys(this._state.style ?? {}).map((target) => this.style.restore(target, within)),
      ...Object.keys(this._state.attributes ?? {}).map((target) => this.attributes.restore(target, within)),
    ];
  }

  protected sanitizeIdPart(s: string): string {
    return s.trim().replace(/[^A-Za-z0-9]+/g, "_") || "el";
  }

  protected generateId(parent: Element | null, name: string, type: string): string {
    if (!parent) {
      return "e";
    }
    const base = this.sanitizeIdPart(name || type);
    const index = parent.nextChildIndex(base);
    return `${parent.id}-${base}-${index}`;
  }

  protected enqueueUI(msg: IMessage): void {
    if (this._game.replaying) {
      return;
    }
    this._uiBatch.push(msg);
    if (!this._uiBatchScheduled) {
      this._uiBatchScheduled = true;
      queueMicrotask(() => this.flushUIBatch());
    }
  }

  protected flushUIBatch(lineMarks = true, composing = false): void {
    this._uiBatchScheduled = false;
    this.markDisplayTargets();
    this.noteShowing();
    if (lineMarks && (composing || (!this._compose && !this.deferringLineMarks()))) {
      this.noteLine();
    }
    if (this._uiBatch.length === 0) {
      return;
    }
    const messages = this._uiBatch;
    this._uiBatch = [];
    this.emit(this.directBatch(messages));
  }

  protected showingWatched(): ReadonlySet<string> {
    const styles = this.context?.style;
    if (styles !== this._showingStyles) {
      this._showingStyles = styles;
      const watched = new Set<string>();
      const lineWatched = new Set<string>();
      const scan = (value: unknown) => {
        if (!value || typeof value !== "object") {
          return;
        }
        for (const [key, inner] of Object.entries(value)) {
          for (const match of key.matchAll(SHOWING_CONDITION)) {
            watched.add(match[1]!);
          }
          for (const match of key.matchAll(LINE_CONDITION)) {
            lineWatched.add(match[1]!);
          }
          scan(inner);
        }
      };
      scan(styles);
      this._showingWatched = watched;
      this._lineWatched = lineWatched;
    }
    return this._showingWatched;
  }

  protected lineWatched(): ReadonlySet<string> {
    this.showingWatched();
    return this._lineWatched;
  }

  line(instructions: Instructions): void {
    if (
      !this.context?.system?.composeBeats ||
      this._game.replaying ||
      this.context?.system?.simulating ||
      !this._state.styleConditions
    ) {
      this.noteStyleConditions();
    }
    const targets = Object.keys(instructions.text ?? {});
    if (!targets.some((target) => !instructions.choices?.includes(target))) {
      return;
    }
    const line: LineLabels = {};
    if (instructions.variant) line.variant = instructions.variant;
    if (instructions.speaker?.character) line.speaker = instructions.speaker.character;
    if (line.variant || line.speaker) {
      this._state.line = line;
    } else {
      delete this._state.line;
    }
  }

  protected limit(element: Element, props: Record<string, unknown>): void {
    const labels: LineLabels = {};
    for (const key of ["variant", "speaker"] as const) {
      const value = props[key];
      if (value != null && value !== "") labels[key] = String(value);
    }
    if (labels.variant || labels.speaker) {
      this._limits.set(element, labels);
    }
  }

  protected relimit(element: Element, attribute: string, value: string | null): void {
    for (const key of ["variant", "speaker"] as const) {
      if (attribute === toDataAttributeName(key)) {
        const labels: LineLabels = { ...this._limits.get(element) };
        if (value) {
          labels[key] = value;
        } else {
          delete labels[key];
        }
        if (labels.variant || labels.speaker) {
          this._limits.set(element, labels);
        } else {
          this._limits.delete(element);
        }
      }
    }
  }

  protected admits(element: Element, line: LineLabels | undefined): boolean {
    const limit = this._limits.get(element);
    return (
      !limit ||
      ((!limit.variant || limit.variant === line?.variant) &&
        (!limit.speaker || limit.speaker === line?.speaker))
    );
  }

  protected _slotCallers = new WeakMap<SlotMap, TemplateCaller>();

  protected slotCaller(slots: SlotMap | undefined): TemplateCaller | undefined {
    if (!slots) {
      return undefined;
    }
    let caller = this._slotCallers.get(slots);
    if (!caller) {
      const outer = slots.values().next().value?.scope.slots;
      caller = {
        fills: new Map([...slots].map(([name, slot]) => [name, slot.children])),
        slots: this.slotCaller(outer),
        stack: [],
      };
      this._slotCallers.set(slots, caller);
    }
    return caller;
  }

  protected templateLabel(template: ElementNode, key: TemplateLabel, envOf: () => ReactiveEnv): string | undefined {
    const prop = Object.hasOwn(template.props ?? {}, key) ? template.props[key] : undefined;
    if (!prop) {
      return undefined;
    }
    let value: unknown;
    if (prop.kind === "literal") {
      value = prop.value;
    } else {
      const env = envOf();
      const bindings =
        prop.kind === "binding"
          ? [prop.binding]
          : prop.content.flatMap((part) => (part.kind === "binding" ? [part.binding] : []));
      if (!bindings.every((binding) => (binding.params ?? []).every((name) => name in env))) {
        return undefined;
      }
      value = this.resolveProp(prop, env);
    }
    return value == null || value === "" ? undefined : String(value);
  }

  protected limited(element: Element): boolean {
    return this._limits.has(element);
  }

  protected textFor(target: string, element: Element): TextState[] | undefined {
    if (!this.limited(element)) {
      return ownEntry(this._state.text, target);
    }
    const current = this._state.line;
    return (ownEntry(this._state.lineText, target) ?? []).findLast(
      (written) =>
        this.admits(element, written) &&
        (!this._clearMarked.has(element) || sameLabels(written, current)) &&
        this.lineTargets(target, written).includes(element),
    )?.text;
  }

  protected replaceLineText(target: string): void {
    const current = this._state.line;
    this.keepLineText(
      target,
      (line) => !sameLabels(line, current) && this.lineHeld(target, line, true),
    );
  }

  protected pruneLineText(): void {
    const layouts = Object.keys(this._game.program?.sparkle?.layouts ?? {});
    for (const target of Object.keys(this._state.lineText ?? {})) {
      this.keepLineText(
        target,
        (line) =>
          this.lineHeld(target, line, false) || !this.lineHeld(target, line, false, layouts),
      );
    }
  }

  protected lineHeld(
    target: string,
    line: LineLabels,
    unmarked: boolean,
    layouts: readonly string[] = this.openedLayoutsAfter([]),
  ): boolean {
    if (target.includes(" ") || !this._game.program?.sparkle?.layouts) {
      return true;
    }
    const sparkle = this._game.program.sparkle;
    return layouts.some((name) =>
      foldLayoutTree(
        sparkle,
        name,
        (element) =>
          limitsLine(element.node) &&
          !(unmarked && marksClear(element.node)) &&
          showsLine(element, target, line, { boundShows: true }),
        "some",
      ),
    );
  }

  protected keepLineText(target: string, keep: (line: LineText) => boolean): void {
    const saved = this._state.lineText;
    const written = ownEntry(saved, target);
    if (!saved || !written) {
      return;
    }
    const kept = written.filter(keep);
    if (kept.length > 0) {
      saved[target] = kept;
    } else {
      delete saved[target];
    }
    if (Object.keys(saved).length === 0) {
      delete this._state.lineText;
    }
  }

  protected noteLine(): void {
    if (this._game.replaying || this.context?.system?.simulating) {
      return;
    }
    const watched = this.lineWatched();
    if (watched.size === 0 && this._lineSent === undefined) {
      return;
    }
    const line = this._state.line;
    const marks: LineLabels = {};
    if (watched.has("variant") && line?.variant) marks.variant = line.variant;
    if (watched.has("speaker") && line?.speaker) marks.speaker = line.speaker;
    const key = JSON.stringify(marks);
    if (key === this._lineSent) {
      return;
    }
    this._lineSent = key;
    this._uiBatch.push(ShowingMessage.type.notification({ changes: {}, line: marks }));
  }

  protected _styleImageSeen = new WeakSet<Element>();

  protected _styleImageRestored = new WeakSet<Element>();

  protected _reportedStylePictures = new Map<string, string>();

  protected _reportedStyleConditions?: Record<string, boolean>;

  protected _carriedStylePictures?: Map<string, string>;

  protected _carriedStyleConditions?: Record<string, boolean>;

  protected _bends = new Set<StyleBend>();

  protected _transientStyleImages = new Map<string, StyleImageRecord | undefined>();

  protected revertPassingStyleImages(): void {
    const records = this._state.styleImage;
    for (const [id, prior] of this._transientStyleImages) {
      if (!records) {
        break;
      }
      if (prior) {
        records[id] = prior;
      } else {
        delete records[id];
      }
    }
    this._transientStyleImages?.clear();
  }

  override get state() {
    const base = super.state;
    const records = this._state.styleImage;
    if (!this._transientStyleImages?.size || !records) {
      return base;
    }
    const styleImage = { ...records };
    for (const [id, prior] of this._transientStyleImages) {
      if (prior) {
        styleImage[id] = prior;
      } else {
        delete styleImage[id];
      }
    }
    return { ...base, styleImage } as typeof base;
  }

  protected _styleSubjects?: { program: unknown; subjects: StyleImageSubject[] };

  protected styleSubjects(): StyleImageSubject[] {
    const program = this._game.program;
    const styles = program?.styleImages;
    if (!styles) {
      return [];
    }
    if (this._styleSubjects?.program !== program) {
      const subjects = Object.entries(styles).map(([key, conditions]) => ({ subject: parseStyleSubject(key), conditions }));
      this._styleSubjects = { program, subjects };
    }
    return this._styleSubjects.subjects;
  }

  protected _styleHolderEntries?: { program: unknown; entries: ImageHolderEntry[] };

  protected styleHolderEntries(): ImageHolderEntry[] {
    const program = this._game.program;
    if (this._styleHolderEntries?.program !== program) {
      this._styleHolderEntries = { program, entries: imageHolders(program) };
    }
    return this._styleHolderEntries.entries;
  }

  protected styleImagesOf(element: Element): StyleImageConditions[] {
    return this.styleSubjects().flatMap(({ subject, conditions }) =>
      matchesStyleSubject(subject, element, ELEMENT_SUBJECT_TREE) ? [conditions] : [],
    );
  }

  protected nameStyleImages(name: string): StyleImageConditions[] {
    const entries = this.styleHolderEntries().filter((entry) => entry.holds && entry.words[0] === name);
    return this.styleSubjects().flatMap(({ subject, conditions }) =>
      entries.some((entry) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE)) ? [conditions] : [],
    );
  }

  protected holdsStyleImage(element: Element): boolean {
    return this.getContentElements(element, "image").length > 0 && this.styleImagesOf(element).length > 0;
  }

  protected styleImageElements(): Element[] {
    const found: Element[] = [];
    if (!this._game.program?.styleImages) {
      return found;
    }
    const visit = (element: Element) => {
      if (this.holdsStyleImage(element)) {
        found.push(element);
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    if (this._root) {
      visit(this._root);
    }
    return found;
  }

  protected _stylePictureSubjects?: { styles: unknown; subjects: { subject: StyleSubject; pictures: string[] }[] };

  protected stylePictureSubjects(): { subject: StyleSubject; pictures: string[] }[] {
    const styles = this.context?.style as Record<string, unknown> | undefined;
    const cached = this._stylePictureSubjects;
    if (cached && cached.styles === styles) {
      return cached.subjects;
    }
    const subjects = Object.entries(collectStylePictures(styles)).map(([key, pictures]) => ({
      subject: parseStyleSubject(key),
      pictures,
    }));
    this._stylePictureSubjects = { styles, subjects };
    return subjects;
  }

  stylePictures(): { target: string; picture: string }[] {
    const subjects = this.stylePictureSubjects();
    if (subjects.length === 0) {
      return [];
    }
    const found: { target: string; picture: string }[] = [];
    const seen = new Set<string>();
    for (const element of this.styleImageElements()) {
      const target = this.styleImageTarget(element);
      const shows = this._state.styleImage?.[element.id]?.shows;
      const showing = shows ? this.image.shownIn(shows)?.assets.join(" ") : undefined;
      for (const { subject, pictures } of subjects) {
        if (!matchesStyleSubject(subject, element, ELEMENT_SUBJECT_TREE)) {
          continue;
        }
        for (const picture of pictures) {
          const key = `${target}\n${picture}`;
          if (picture !== showing && !seen.has(key)) {
            seen.add(key);
            found.push({ target, picture });
          }
        }
      }
    }
    return found;
  }

  protected styleImageTarget(element: Element): string {
    return element.name.split(" ")[0] || element.name;
  }

  protected styleImageHolders(target: string): Element[] {
    return this.styleImageElements().filter((element) => this.styleImageTarget(element) === target);
  }

  protected _styleImagePlaces?: { edits: number; program: unknown; places: Map<Element, string> };

  protected styleImagePlaces(): Map<Element, string> {
    const program = this._game.program;
    if (this._styleImagePlaces?.edits !== this._screenEdits || this._styleImagePlaces.program !== program) {
      const places = new Map<Element, string>();
      const counts = new Map<string, number>();
      for (const element of this.styleImageElements()) {
        const path = this.elementPath(element);
        if (path !== undefined && !this.inside(element, this._leavingRoots)) {
          const count = counts.get(path) ?? 0;
          counts.set(path, count + 1);
          places.set(element, `${path}@${count}`);
        }
      }
      this._styleImagePlaces = { edits: this._screenEdits, program, places };
    }
    return this._styleImagePlaces.places;
  }

  protected placeStyleImageRecord(element: Element, record: StyleImageRecord): void {
    const at = this.styleImagePlaces().get(element);
    if (at !== undefined) {
      record.at = at;
    } else {
      delete record.at;
    }
  }

  protected styleImageRecord(element: Element): StyleImageRecord {
    const records = (this._state.styleImage ??= {});
    let record = records[element.id];
    if (!record) {
      record = records[element.id] = {};
      const name = this.styleImageTarget(element);
      const named = this._state.styleImageNames?.[name];
      if (named) {
        const tested = new Set(this.styleImagesOf(element).flatMap((conditions) => this.styleConditionKeys(conditions)));
        let reached = false;
        let kept = false;
        for (const [key, changed] of Object.entries(named.holds)) {
          if (this.textElements(key === "*" ? name : `${name}#${key}`).includes(element)) {
            reached = true;
            kept ||= !changed.some((condition) => tested.has(condition));
          }
        }
        const cleared = this._state.pictureCleared?.includes(this.elementPath(element) ?? "") ?? false;
        if (kept && !cleared) {
          record.held = true;
        } else if (reached) {
          record.due = true;
        }
      }
    }
    this.placeStyleImageRecord(element, record);
    return record;
  }

  protected adoptStyleImageRecords(): void {
    const records = this._state.styleImage;
    if (!records) {
      return;
    }
    const places = this.styleImagePlaces();
    const byPlace = new Map<string, Element>();
    const placedIds = new Set<string>();
    for (const [element, at] of places) {
      byPlace.set(at, element);
      placedIds.add(element.id);
    }
    const adopted: Record<string, StyleImageRecord> = {};
    const unplaced: [string, StyleImageRecord][] = [];
    for (const [key, record] of Object.entries(records)) {
      const element = record.at !== undefined ? byPlace.get(record.at) : undefined;
      if (element) {
        adopted[element.id] = record;
      } else if (record.at === undefined || !placedIds.has(key)) {
        unplaced.push([key, record]);
      }
    }
    for (const [key, record] of unplaced) {
      adopted[key] ??= record;
    }
    this._state.styleImage = adopted;
  }

  protected recordNamedStyleImages(): void {
    if (!this._state.styleImageNames) {
      return;
    }
    this.adoptStyleImageRecords();
    for (const element of this.styleImageElements()) {
      if (
        this._state.styleImage?.[element.id] ||
        !this._state.styleImageNames[this.styleImageTarget(element)] ||
        this.inside(element, this._leavingRoots)
      ) {
        continue;
      }
      const record = this.styleImageRecord(element);
      if (record.held || record.due) {
        record.shows = structuredClone(this.nameShownOn(element));
      }
    }
  }

  protected styleConditionKeys(conditions: StyleImageConditions): string[] {
    return [
      ...(conditions.showing ?? []).map((name) => `showing:${name}`),
      ...(conditions.variant ?? []).map((name) => `variant:${name}`),
      ...(conditions.speaker ?? []).map((name) => `speaker:${name}`),
    ];
  }

  protected styleConditionTruth(settled = false): Record<string, boolean> {
    const truth: Record<string, boolean> = {};
    const keys = new Set(this.styleSubjects().flatMap((subject) => this.styleConditionKeys(subject.conditions)));
    if (keys.size === 0) {
      return truth;
    }
    const claims = [...keys].some((key) => key.startsWith("showing:")) ? this.styleShowingNames(settled) : undefined;
    const line = this._state.line;
    for (const key of keys) {
      const [kind, name] = key.split(/:(.*)/s) as [string, string];
      if (kind === "showing") {
        truth[key] = Boolean(claims?.has(name));
      } else {
        truth[key] = (kind === "variant" ? line?.variant : line?.speaker) === name;
      }
    }
    return truth;
  }

  protected styleShowingNames(settled = false): Set<string> {
    if (!this.context?.system?.simulating) {
      return new Set(this.showingClaims(settled).keys());
    }
    const names = new Set<string>();
    for (const open of this._state.layout ?? []) {
      names.add(open.name);
      if (open.screen) {
        names.add(open.screen);
      }
    }
    for (const [target, written] of Object.entries(this._state.text ?? {})) {
      if (written?.some((state) => state.text)) {
        names.add(this.targetElementName(target));
      }
    }
    for (const [target, events] of Object.entries(this._state.image ?? {})) {
      if (this.pictureShown(events)) {
        names.add(this.targetElementName(target));
      }
    }
    for (const name of this.unconditionalStyleImageNames()) {
      names.add(name);
    }
    return names;
  }

  protected unconditionalStyleImageNames(): Set<string> {
    const names = new Set<string>();
    const always = this.styleSubjects().filter(({ conditions }) => conditions.always);
    const roots = new Set(
      (this._state.layout ?? []).flatMap((open) =>
        (open.screen ? [open.name, open.screen] : [open.name]).flatMap((name) => [`layouts:${name}`, `screens:${name}`]),
      ),
    );
    for (const entry of this.styleHolderEntries()) {
      if (
        entry.holds &&
        !entry.branch &&
        roots.has(entry.root) &&
        (entry.inline === "shows" ||
          (entry.inline === undefined && always.some(({ subject }) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE))))
      ) {
        for (let at: ImageHolderEntry | undefined = entry; at; at = at.parent) {
          const tag = at.words[0];
          if (tag) {
            names.add(tag);
          }
        }
      }
    }
    return names;
  }

  protected noteStyleConditions(): Element[] {
    if (!this._game.program?.styleImages) {
      return [];
    }
    const now = this.styleConditionTruth();
    const before = this._state.styleConditions;
    this._state.styleConditions = now;
    if (!before) {
      return [];
    }
    const changed = new Set(Object.keys(now).filter((key) => now[key] !== (before[key] ?? false)));
    if (changed.size === 0) {
      return [];
    }
    const tests = (list: StyleImageConditions[]) =>
      list.some((conditions) => this.styleConditionKeys(conditions).some((key) => changed.has(key)));
    const affected = this.styleImageElements().filter((element) => tests(this.styleImagesOf(element)));
    for (const element of affected) {
      const record = this._state.styleImage?.[element.id];
      if (record?.held) {
        delete record.held;
        record.due = true;
      }
    }
    for (const named of Object.values(this._state.styleImageNames ?? {})) {
      for (const [key, before] of Object.entries(named.holds)) {
        named.holds[key] = [...new Set([...before, ...changed])].sort();
      }
    }
    if (this._compose && affected.length > 0) {
      (this._compose.bending ??= []).push(...affected);
    }
    return affected;
  }

  protected targetElementName(target: string): string {
    const word = target.split(" ")[0] ?? target;
    return word.split("#")[0] ?? word;
  }

  protected targetIndex(target: string): number | undefined {
    const index = target.includes("#") ? Number(target.split("#")[1]) : NaN;
    return Number.isInteger(index) ? index : undefined;
  }

  protected styleImageReach(target: string): Element[] {
    return this.textElements(target).filter((element) => this.holdsStyleImage(element));
  }

  holdStyleImages(target: string): void {
    const name = target.split("#")[0] ?? target;
    const reached = this.styleImageReach(target);
    if (reached.length === 0 && this.nameStyleImages(name).length === 0) {
      return;
    }
    this.holdStyleImageElements(reached, this._state.image?.[target] ?? []);
    const named = ((this._state.styleImageNames ??= {})[name] ??= { holds: {} });
    const index = this.targetIndex(target);
    if (index === undefined) {
      named.holds = { "*": [] };
    } else {
      named.holds[String(index)] = [];
    }
  }

  holdStyleImageElements(elements: readonly Element[], state: ImageState[] | null): void {
    for (const element of elements) {
      if (this.holdsStyleImage(element)) {
        const record = this.styleImageRecord(element);
        this._transientStyleImages.delete(element.id);
        record.held = true;
        delete record.due;
        record.shows = structuredClone(state ?? []);
      }
    }
  }

  restoreStyleImageShows(target: string, shows: Record<string, ImageState[]>): void {
    for (const element of this.styleImageReach(target)) {
      const record = this._state.styleImage?.[element.id];
      if (!record) {
        continue;
      }
      const kept = shows[element.id];
      if (kept) {
        record.shows = structuredClone(kept);
      } else {
        delete record.shows;
      }
    }
  }

  redrawStyleImageHolders(target: string, shows: Record<string, ImageState[]>): void {
    for (const element of this.styleImageReach(target)) {
      const kept = shows[element.id];
      if (kept) {
        this.redrawStyleImageHolder(element, kept);
      }
    }
  }

  keepStyleImageRecords(kept: StyleImageRecords): void {
    const { styleImage, styleImageNames, styleConditions } = structuredClone(kept);
    writeStyleImageRecords(this._state, { styleImage: this._state.styleImage, styleImageNames, styleConditions });
    for (const [id, record] of Object.entries(styleImage ?? {})) {
      const element = this.findElementById(id);
      if (!element) {
        continue;
      }
      const records = (this._state.styleImage ??= {});
      if (JSON.stringify(records[id]) === JSON.stringify(record)) {
        continue;
      }
      records[id] = record;
      this.redrawStyleImageHolder(element, record.shows ?? []);
    }
  }

  protected redrawStyleImageHolder(element: Element, shows: ImageState[]): void {
    void this.image.restoreOn(this.styleImageTarget(element), element, this.pictureShown(shows) ? shows : null);
  }

  forgetStyleImageShows(target: string, kept: ReadonlySet<Element> = new Set()): void {
    for (const element of this.styleImageReach(target)) {
      if (!kept.has(element)) {
        delete this._state.styleImage?.[element.id]?.shows;
      }
    }
  }

  protected showsOwnStylePicture(element: Element): boolean {
    const record = this._state.styleImage?.[element.id];
    return this.holdsStyleImage(element) && !!record && !record.held && this.pictureShown(record.shows);
  }

  followStyleImageShows(target: string, sequence: ImageInstruction[]): void {
    this.followStyleImageElements(this.styleImageReach(target), sequence);
  }

  followStyleImageElements(elements: readonly Element[], sequence: ImageInstruction[]): void {
    for (const element of elements) {
      const record = this._state.styleImage?.[element.id];
      if (record?.shows) {
        record.shows = this.image.recorded(structuredClone(record.shows), sequence);
      }
    }
  }

  emptyStyleImageShows(target: string, paths: readonly string[]): void {
    for (const element of this.styleImageHolders(target)) {
      const record = this._state.styleImage?.[element.id];
      if (record?.shows && paths.includes(this.elementPath(element) ?? "")) {
        record.shows = [];
      }
    }
  }

  protected pruneStyleImageRecords(): void {
    const records = this._state.styleImage;
    if ((!records && !this._transientStyleImages.size) || !this._root || this._game.replaying || this.context?.system?.simulating) {
      return;
    }
    const live = new Map(
      this.styleImageElements()
        .filter((element) => !this.inside(element, this._leavingRoots))
        .map((element) => [element.id, element]),
    );
    for (const key of [...this._transientStyleImages.keys()]) {
      if (!live.has(key)) {
        this._transientStyleImages.delete(key);
      }
    }
    if (!records) {
      return;
    }
    for (const [key, record] of Object.entries(records)) {
      const element = live.get(key);
      if (element) {
        this.placeStyleImageRecord(element, record);
      } else {
        delete records[key];
      }
    }
  }

  stylePinned(element: Element): boolean {
    return Boolean(this._state.styleImage?.[element.id]?.shows);
  }

  protected nameShownOn(element: Element): ImageState[] {
    const target = this.styleImageTarget(element);
    const index = this.textElements(target).indexOf(element);
    if (index < 0) {
      return [];
    }
    return this._state.image?.[`${target}#${index}`] ?? this._state.image?.[target] ?? [];
  }

  protected restoreStyleImages(within?: (element: Element) => boolean): Promise<void>[] {
    this.adoptStyleImageRecords();
    const tasks: Promise<void>[] = [];
    const emptied = new Set(this._state.pictureCleared ?? []);
    for (const element of this.styleImageElements()) {
      const shows = this._state.styleImage?.[element.id]?.shows;
      if (shows && (!within || within(element))) {
        const cleared = emptied.has(this.elementPath(element) ?? "");
        tasks.push(
          this.image.restoreOn(this.styleImageTarget(element), element, !cleared && this.pictureShown(shows) ? shows : null),
        );
      }
    }
    return tasks;
  }

  protected restorePicturesIn(root: Element): Promise<void>[] {
    if (!this._state.image && !this._state.styleImage && !this._state.styleImageNames) {
      return [];
    }
    const within = (element: Element) => this.isWithin(element, root);
    this.recordNamedStyleImages();
    return [
      ...Object.keys(this._state.image ?? {}).map((target) => this.image.restore(target, within)),
      ...this.restoreStyleImages(within),
    ];
  }

  redrawStylePictures(targets: readonly string[]): void {
    if (!this._state.styleImage) {
      return;
    }
    for (const element of new Set(targets.flatMap((target) => this.clearReach(target, "marked")))) {
      if (
        !this.holdsStyleImage(element) ||
        this.showsOwnStylePicture(element) ||
        [...this._bends].some((bend) => bend.elements.has(element))
      ) {
        continue;
      }
      const record = this._state.styleImage?.[element.id];
      const picture = record?.wrote;
      if (!record || !picture || picture === "none") {
        continue;
      }
      delete record.held;
      delete record.due;
      this.refillClearedPicture(element);
      record.shows = this.image.recorded([], [{ control: "show", assets: [picture], speaker: "" }]);
      void this.image.writeStyle(this.styleImageTarget(element), element, picture, [], true, false);
    }
  }

  protected refillClearedPicture(element: Element): void {
    const path = this.elementPath(element);
    const cleared = this._state.pictureCleared;
    if (path === undefined || !cleared?.includes(path) || this.inside(element, this._leavingRoots)) {
      return;
    }
    const kept = cleared.filter((entry) => entry !== path);
    if (kept.length > 0) {
      this._state.pictureCleared = kept;
    } else {
      delete this._state.pictureCleared;
    }
  }

  protected findElementById(id: string): Element | undefined {
    let node = this._root;
    while (node && node.id !== id) {
      node = node.children.find((child) => id === child.id || id.startsWith(`${child.id}-`));
    }
    return node;
  }

  protected receiveStyleImage(params: StyleImageParams): void {
    const element = this.findElementById(params.element);
    if (!element || !this.holdsStyleImage(element) || this.inside(element, this._leavingRoots)) {
      return;
    }
    const reports = this._styleReports;
    const durable = () => (this.state as UIState).styleImage?.[element.id];
    const before = reports ? JSON.stringify(durable()) : undefined;
    this.applyReceivedStyleImage(element, params);
    if (params.presence !== "show") {
      this._reportedStylePictures.set(element.id, params.image);
      this._reportedStyleConditions = this.styleConditionTruth();
    }
    if (reports) {
      const after = durable();
      if (JSON.stringify(after) !== before) {
        reports.set(element.id, structuredClone(after));
      }
    }
  }

  protected applyReceivedStyleImage(element: Element, params: StyleImageParams): void {
    if (params.presence === "show" && this.receiveShowingImage(element, params.image)) {
      return;
    }
    for (const bend of this._bends) {
      if (bend.elements.has(element)) {
        bend.queued.set(element, params.image);
        return;
      }
    }
    void this.applyStyleImage(element, params.image, false, false, this._beat?.number);
  }

  protected receiveShowingImage(element: Element, picture: string): boolean {
    for (const bend of this._bends) {
      const showing = bend.showing;
      if (!showing?.elements.delete(element)) {
        continue;
      }
      if (bend.settled || !this.ownsPresence(bend, element)) {
        return true;
      }
      const settled =
        !this.presenceImages(element).has("initial") ||
        bend.settled ||
        (bend.beat !== undefined && this._beat !== bend.beat);
      const written = this.applyStyleImage(element, picture, settled, true, bend.number ?? bend.beat?.number);
      if (written) {
        showing.writes.push(written);
      }
      return true;
    }
    return false;
  }

  protected heldPictureGone(element: Element, record: StyleImageRecord): boolean {
    if (record.shows) {
      return false;
    }
    const target = this.styleImageTarget(element);
    const index = this.textElements(target).indexOf(element);
    return !this._state.image?.[target] && !(index >= 0 && this._state.image?.[`${target}#${index}`]);
  }

  protected applyStyleImage(
    element: Element,
    picture: string,
    settled = false,
    transient = false,
    beat?: number,
  ): Promise<void> | undefined {
    if (!transient) {
      this._transientStyleImages.delete(element.id);
    } else if (!this._transientStyleImages.has(element.id)) {
      this._transientStyleImages.set(element.id, structuredClone(this._state.styleImage?.[element.id]));
    }
    this.noteStyleConditions();
    const first = !this._styleImageSeen.has(element);
    this._styleImageSeen.add(element);
    const appeared = first && !this._styleImageRestored.has(element);
    const target = this.styleImageTarget(element);
    const record = this.styleImageRecord(element);
    if (record.held && this.heldPictureGone(element, record)) {
      delete record.held;
      record.due = true;
    }
    if (!transient && record.passing) {
      delete record.passing;
      if (record.held) {
        record.wrote = picture;
        return undefined;
      }
    }
    const wrote = record.wrote;
    const restored = first && !appeared;
    const drawn = picture && picture !== "none" ? picture : undefined;
    const before = record.shows ?? this.nameShownOn(element);
    const shown = restored ? (this.image.shownIn(before)?.assets.join(" ") ?? "") : undefined;
    const writes = record.held
      ? wrote !== undefined && picture !== wrote
      : Boolean(record.due) || appeared || (restored ? (drawn ?? "") !== shown : picture !== wrote);
    if (!writes) {
      if (wrote === undefined) {
        record.wrote = picture;
      }
      record.shows ??= structuredClone(before);
      return undefined;
    }
    delete record.held;
    delete record.due;
    record.wrote = picture;
    if (drawn) {
      this.refillClearedPicture(element);
    }
    this.pruneStyleImageRecords();
    record.shows = drawn ? this.image.recorded([], [{ control: "show", assets: [drawn], speaker: "" }]) : [];
    if (transient) {
      record.passing = true;
    }
    const instant = first || settled || !this.moving();
    return this.image.writeStyle(target, element, drawn, before, instant, !instant, false, beat);
  }

  protected registerStyleBends(
    beat: BeatWait | undefined,
    c: Composition | undefined,
    phase: MotionPhase,
  ): boolean {
    this.pruneStyleImageRecords();
    const changed = this.noteStyleConditions();
    const bending = [
      ...new Set([...(c?.bending ?? []), ...changed]),
    ].filter((element) => this.attached(element));
    if (c) {
      c.bending = bending;
    }
    if (!beat || bending.length === 0 || !this.moving()) {
      return false;
    }
    const fresh = bending.filter(
      (element) => ![...this._bends].some((b) => b.beat === beat && b.elements.has(element)),
    );
    if (fresh.length === 0) {
      return false;
    }
    this.ownStyleBend(beat, fresh, phase);
    return true;
  }

  protected ownStyleBend(beat: BeatWait, elements: Element[], phase: MotionPhase): void {
    const bend: StyleBend = { beat, elements: new Set(elements), queued: new Map(), pending: new Map(), settled: false };
    this._bends.add(bend);
    this.own(beat, {
      phase,
      start: () => this.sampleStyleBend(bend),
      finish: () => {
        this._bends.delete(bend);
      },
      settle: () => this.settleStyleBend(bend),
    });
  }

  protected sampleStyleBend(
    bend: StyleBend,
    release = true,
    instant: (element: Element) => boolean = () => false,
    elements: readonly Element[] = [...bend.elements],
  ): Promise<string[]> {
    if (release) {
      bend.sampled = true;
    }
    const askedSettled = bend.settled;
    this.flushUIBatch();
    return this.emitSettled(StyleImagesMessage.type.request({ elements: elements.map((element) => element.id) })).then(
      (values) => this.endStyleBend(bend, values ?? {}, release, instant, elements, askedSettled),
    );
  }

  protected settleStyleBend(bend: StyleBend): void {
    bend.settled = true;
    this._bends.delete(bend);
    for (const [element, picture] of bend.pending) {
      this.writeStyleImageNow(element, picture);
    }
    bend.pending.clear();
  }

  protected presenceImages(element: Element): Set<PresenceBlock> {
    return new Set(this.styleImagesOf(element).flatMap((conditions) => conditions.presence ?? []));
  }

  protected presenceBend(elements: readonly Element[], presence: PresenceMotion): StyleBend | undefined {
    if (!this._game.program?.styleImages) {
      return undefined;
    }
    const blocks: PresenceBlock[] = presence === "show" ? ["initial", "show"] : ["hide"];
    const holders = new Set<Element>();
    const visit = (element: Element) => {
      if (this.holdsStyleImage(element)) {
        const images = this.presenceImages(element);
        if (blocks.some((block) => images.has(block))) {
          holders.add(element);
        }
      }
      element.children.forEach(visit);
    };
    elements.forEach(visit);
    if (holders.size === 0) {
      return undefined;
    }
    const bend: StyleBend = {
      elements: holders,
      queued: new Map(),
      pending: new Map(),
      settled: false,
      presence: true,
      ...(presence === "hide"
        ? {
            leaving: new Map(
              [...holders].flatMap((holder) => {
                const record = this._state.styleImage?.[holder.id];
                return record ? [[holder, record] as const] : [];
              }),
            ),
          }
        : {}),
    };
    this._bends.add(bend);
    return bend;
  }

  protected settlePresenceBend(bend: StyleBend): void {
    if (bend.settled) {
      return;
    }
    this.settleStyleBend(bend);
    if (!bend.leaving) {
      this._bends.add(bend);
      void this.sampleStyleBend(bend);
    }
  }

  protected writeStyleImageNow(element: Element, picture: string): void {
    const record = this._state.styleImage?.[element.id];
    if (!picture || picture === "none" || !record?.shows || record.held || record.wrote !== picture) {
      return;
    }
    void this.image.restoreOn(this.styleImageTarget(element), element, record.shows);
  }

  protected async endStyleBend(
    bend: StyleBend,
    values: Record<string, string>,
    release = true,
    instant: (element: Element) => boolean = () => false,
    elements: Iterable<Element> = bend.elements,
    askedSettled = bend.settled,
  ): Promise<string[]> {
    if (release) {
      this._bends.delete(bend);
    }
    const writes: Promise<string>[] = [];
    for (const element of elements) {
      const answered = Object.hasOwn(values, element.id);
      const picture = answered ? values[element.id] : bend.queued.get(element);
      if (answered) {
        bend.queued.delete(element);
        if (!bend.presence) {
          this._reportedStylePictures.set(element.id, values[element.id]!);
          this._reportedStyleConditions = this.styleConditionTruth();
        }
      }
      if (picture === undefined || !(bend.leaving || this.attached(element))) {
        continue;
      }
      if (bend.presence && (bend.settled ? !release || !askedSettled : !this.ownsPresence(bend, element))) {
        continue;
      }
      const settled = instant(element) || bend.settled || (bend.beat !== undefined && this._beat !== bend.beat);
      if (bend.leaving) {
        const departed = settled ? undefined : this.bendDeparture(element, picture, bend.leaving.get(element), bend.number ?? bend.beat?.number);
        if (departed) {
          writes.push(departed.then(() => element.id));
        }
        continue;
      }
      const written = this.applyStyleImage(element, picture, settled, instant(element), bend.number ?? bend.beat?.number);
      if (written) {
        if (!settled) {
          bend.pending.set(element, picture);
        }
        writes.push(written.then(() => element.id));
      }
    }
    const done = await Promise.all(writes);
    bend.pending.clear();
    return done;
  }

  protected ownsPresence(bend: StyleBend, element: Element): boolean {
    for (let node: Element | null = element; node; node = node.parent) {
      const record = this._presence.get(node);
      if (record) {
        return record.bend === bend;
      }
    }
    return false;
  }

  protected bendDeparture(element: Element, picture: string, record: StyleImageRecord | undefined, beat?: number): Promise<void> | undefined {
    const drawn = picture && picture !== "none" ? picture : undefined;
    const last = (record?.shows ?? this.nameShownOn(element)).findLast((e) => e.control === "show" && e.assets?.length);
    const wrote = record?.wrote && record.wrote !== "none" ? record.wrote : undefined;
    const before: ImageState[] = last ? [last] : wrote ? [{ control: "show", assets: [wrote], speaker: "" }] : [];
    if (!drawn || !this.moving() || this.image.shownIn(before)?.assets.join(" ") === drawn) {
      return undefined;
    }
    return this.image.writeStyle(this.styleImageTarget(element), element, drawn, before, false, true, true, beat);
  }

  protected noteRestoredStyleImages(): void {
    for (const element of this.styleImageElements()) {
      this._styleImageRestored.add(element);
    }
  }

  protected pictureShown(events: ImageState[] | undefined): boolean {
    const picture = events?.findLast((e) => e.assets?.length);
    const layer = events?.findLast(
      (e) => !e.assets?.length && e.control !== "animate",
    );
    return picture?.control === "show" && layer?.control !== "hide";
  }

  showingNames(): string[] {
    return [...this.showingClaims().keys()].sort();
  }

  protected showingClaims(settled = false): Map<string, number> {
    const watched = this.showingWatched();
    const claims = new Map<string, number>();
    const claim = (names: Iterable<string>) => {
      for (const name of new Set(names)) {
        if (watched.has(name)) {
          claims.set(name, (claims.get(name) ?? 0) + 1);
        }
      }
    };
    claim([
      ...[...this._mountedLayouts]
        .filter(([name, entry]) => !this._premounts.has(name) && (settled || !this._awaitingEntry.has(entry.element)))
        .map(([name]) => name),
      ...(this._root ? this.heldNames(this._root, settled) : []),
    ]);
    if (!settled) {
      for (const retiring of this._retiring) {
        claim(retiring.name ? [retiring.name, ...retiring.held] : [...retiring.held]);
      }
    }
    return claims;
  }

  protected heldNames(root: Element, settled = false): Set<string> {
    const held = new Set<string>();
    const written = new Set<Element>();
    const writeElement = (el: Element, leaves: ("text" | "stroke" | "image" | "mask")[]) => {
      written.add(el);
      for (const leaf of leaves) {
        for (const child of this.getContentElements(el, leaf)) {
          written.add(child);
        }
      }
    };
    const write = (elements: Element[], leaves: ("text" | "stroke" | "image" | "mask")[]) => {
      for (const el of elements) {
        writeElement(el, leaves);
      }
    };
    for (const exit of this._exits) {
      if (this.superseded(exit.epoch)) {
        this._exits.delete(exit);
        continue;
      }
      if (settled) {
        continue;
      }
      for (const el of exit.elements) {
        writeElement(el, ["image", "mask"]);
      }
    }
    for (const [target, elements] of this.textRestorePlan()) {
      if (ownEntry(this._state.text, target)?.length) {
        write(elements, ["text", "stroke"]);
      }
    }
    const emptied = new Set(this._state.pictureCleared ?? []);
    for (const [target, events] of Object.entries(this._state.image ?? {})) {
      if (this.pictureShown(events)) {
        write(
          this.textElements(target).filter((el) => !emptied.has(this.elementPath(el) ?? "") && !this.stylePinned(el)),
          ["image", "mask"],
        );
      }
    }
    if (this._state.styleImage) {
      write(
        this.styleImageElements().filter(
          (el) =>
            this.pictureShown(this._state.styleImage?.[el.id]?.shows) && !emptied.has(this.elementPath(el) ?? ""),
        ),
        ["image", "mask"],
      );
    }
    const premounted = new Set([...this._premounts.values()].map((entry) => entry.hidden));
    const visit = (el: Element): boolean => {
      if (premounted.has(el)) {
        return false;
      }
      if (this._showingHidden.has(el) && !(settled && this._awaitingEntry.has(el))) {
        return false;
      }
      if (settled && this._leavingRoots.has(el)) {
        return false;
      }
      let holds = this._showingContent.has(el) || written.has(el);
      for (const child of el.children) {
        if (visit(child)) {
          holds = true;
        }
      }
      const tag = el.name.split(" ")[0];
      if (holds && tag) {
        held.add(tag);
      }
      return holds;
    };
    visit(root);
    return held;
  }

  protected noteHidden(element: Element, hidden: boolean): void {
    if (hidden) {
      this._showingHidden.add(element);
    } else {
      this._showingHidden.delete(element);
    }
  }

  protected noteElementShowing(
    element: Element,
    state: ElementState | undefined,
  ): void {
    const content = state?.content;
    if (content && "text" in content) {
      if (content.text) {
        this._showingContent.add(element);
      } else {
        this._showingContent.delete(element);
      }
    }
  }

  protected noteShowing(retired = false): void {
    if (this._game.replaying || this.context?.system?.simulating) {
      return;
    }
    const sent = this._showingSent;
    if (this.showingWatched().size === 0 && !sent?.size) {
      return;
    }
    const claims = this.showingClaims();
    const changes: Record<string, number> = {};
    for (const name of [...new Set([...claims.keys(), ...(sent?.keys() ?? [])])].sort()) {
      const change = (claims.get(name) ?? 0) - (sent?.get(name) ?? 0);
      if (change !== 0) {
        changes[name] = change;
      }
    }
    if (sent && Object.keys(changes).length === 0) {
      return;
    }
    this._showingSent = claims;
    this._uiBatch.push(
      ShowingMessage.type.notification({
        changes,
        ...(sent ? {} : { reset: true }),
        ...(retired ? { retired } : {}),
      }),
    );
  }

  protected displayTargetElements(root: Element, target: string): Element[] {
    if (target !== "choice") {
      return [
        ...this.findElements(target, true),
        ...this.writeTargets(
          this.searchForAll(root, target).filter((el) => this.insideCast(el)),
          target,
          true,
        ),
      ];
    }
    const indexes = new Set<string>();
    for (const element of this.searchForAll(root, target)) {
      for (const c of element.name.split(" ")) {
        if (/^\d+$/.test(c)) {
          indexes.add(c);
        }
      }
    }
    return [...indexes].flatMap((i) =>
      this.findElements(`${target} ${i}`, true),
    );
  }

  protected carriesDisplayTarget(element: Element): boolean {
    return element.name.split(" ").some((c) => DISPLAY_TARGETS.includes(c));
  }

  protected markDisplayTargets(): void {
    if (!this._displayTargetsChanged || this._game.replaying) {
      return;
    }
    this._displayTargetsChanged = false;
    const root = this._root;
    if (!root) {
      return;
    }
    const reached = new Map<Element, string[]>();
    for (const target of DISPLAY_TARGETS) {
      for (const element of this.displayTargetElements(root, target)) {
        const targets = reached.get(element);
        if (targets) {
          if (!targets.includes(target)) {
            targets.push(target);
          }
        } else {
          reached.set(element, [target]);
        }
      }
    }
    const visit = (element: Element) => {
      if (this.carriesDisplayTarget(element)) {
        const mark = reached.get(element)?.join(" ") ?? null;
        if (this._displayTargetMarks.get(element) !== mark) {
          this._displayTargetMarks.set(element, mark);
          this._uiBatch.push(
            UpdateElementMessage.type.request({
              element: element.id,
              attributes: { [DISPLAY_TARGET_ATTRIBUTE]: mark },
              breakpoints: this.breakpoints,
            }),
          );
        }
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    visit(root);
  }

  beginCompose(kind: "display" | "beat" = "beat", number?: number): boolean {
    if (
      !this.context?.system?.composeBeats ||
      this._game.replaying ||
      this.context?.system?.simulating
    ) {
      return false;
    }
    const open = this._compose;
    if (
      open &&
      ((open.kind === "display" && !(open.ending && this._beatPlaying)) ||
        !open.ending ||
        (open.beat === this._beat && open.beat?.presenting))
    ) {
      return false;
    }
    this.flushUIBatch(false);
    const next: Composition = {
      kind,
      number: 0,
      messages: [],
      realizing: [],
      afterSent: [],
      expected: [],
    };
    const beat = this._beat;
    if (kind === "beat" && beat && !beat.composition) {
      beat.composition = next;
      next.beat = beat;
    }
    next.number = number ?? next.beat?.number ?? this.startBeat();
    if (open) {
      next.realizing.push(...open.realizing.filter((e) => !e.done));
      for (const [mount, owner] of this._mountOwners) {
        if (owner === open) {
          this._mountOwners.set(mount, next);
        }
      }
      this.sendCompose(open, false);
    }
    this._compose = next;
    return true;
  }

  composeWait(work: Promise<unknown>): void {
    const settled = work.then(
      () => undefined,
      (e) => this.reportRuntimeError("Could not change the screen for this beat", e),
    );
    const c = this._compose;
    if (!c) {
      return;
    }
    const entry = { done: false };
    c.realizing.push(entry);
    void settled.finally(() => {
      entry.done = true;
      this.notifyRealization();
    });
  }

  afterCompose(work: () => void): void {
    const c = this._compose;
    if (c) {
      c.afterSent.push(work);
    } else {
      work();
    }
  }

  composeSource(source: ScriptLocation | undefined): void {
    if (this._compose && source) {
      this._compose.source = source;
    }
  }

  async endCompose(options: { time?: number; sweep?: boolean; swap?: boolean; after?: string[] } = {}) {
    const c = this._compose;
    if (!c || c.ending) {
      return;
    }
    c.ending = true;
    c.settled = this.endsTransitions();
    c.time = options.time;
    c.sweep = options.sweep;
    c.swap = options.swap;
    c.after = options.after;
    await this.realized(c);
    if (this._compose !== c) {
      return;
    }
    const beat = this.beatOf(c);
    this.registerStyleBends(beat, c, beat?.motions.some((m) => m.removes) ? "move" : "leave");
    if (beat) {
      if (this.transitionsLayout()) {
        this.ownLayoutMotion(beat, "leave");
      }
      if (!beat.motions.some((m) => m.phase === "leave")) {
        this.startPhase(beat, beat.motions.some((m) => m.phase === "move") ? "move" : "arrive");
      }
    }
    this.sendCompose(c);
  }

  protected sendCompose(c: Composition, lineMarks = true) {
    const defersLine = this.deferringLineMarks(c);
    if (this._compose === c) {
      this.flushUIBatch(lineMarks && !defersLine, true);
      this._compose = undefined;
    }
    const beat = this.beatOf(c);
    const holder = beat ?? this.adoptedBeat(c);
    const waits = holder != null && holder.motions.length > 0;
    const swaps = beat != null && waits && this.swapsAfterLeave(beat);
    const pictures = waits
      ? c.messages.filter((m) => holder.held.includes(m) && WriteImageMessage.type.isRequest(m as RequestMessage))
      : [];
    const settling = beat != null && waits && !swaps && !beat.settledBySent;
    const isSettled = c.settled ?? this.endsTransitions();
    const uninitializedStyleElements =
      !settling && isSettled
        ? this.styleImageElements().filter((element) => {
            const record = this._state.styleImage?.[element.id];
            return record?.wrote === undefined && !record?.held;
          })
        : [];
    const settledStyleElements = !settling && isSettled
      ? [...new Set([...(c.settledStyleElements ?? []), ...(c.bending ?? []), ...uninitializedStyleElements])]
      : [];
    const settledStyleIds = new Set(settledStyleElements.map((element) => element.id));
    const settledPictures = settling
      ? this.settledPictures(beat, c.bending ?? [])
      : settledStyleElements.length > 0
        ? this.settledStylePictures(settledStyleElements)
        : [];
    const settledBy = settling && settledPictures.length > 0 ? this.settledBy(beat) : undefined;
    if (beat != null && waits) {
      beat.settledBySent = true;
    }
    const baseMessages =
      settledStyleIds.size > 0
        ? c.messages.filter((m) => {
            if (!WriteImageMessage.type.isRequest(m as RequestMessage)) {
              return true;
            }
            const elements = (m as RequestMessage<string, WriteImageParams>).params.elements;
            return !(elements?.length === 1 && settledStyleIds.has(elements[0]!));
          })
        : c.messages;
    this.emitBatch({
        messages: waits
          ? baseMessages.flatMap((m) =>
              !holder.held.includes(m)
                ? [m]
                : WriteTextMessage.type.isRequest(m as RequestMessage)
                  ? [this.heldWrite(m as RequestMessage<string, WriteTextParams>)]
                  : [],
            )
          : baseMessages,
        ...(c.time != null ? { time: c.time } : {}),
        ...(c.sweep ? { sweep: true } : {}),
        ...(c.swap ? { swap: true } : {}),
        ...(isSettled ? { settled: true } : {}),
        ...(c.after ? { after: c.after } : {}),
        ...(swaps ? { waitsForSwap: true } : {}),
        ...(pictures.length > 0 ? { waitsForPictures: structuredClone(pictures) } : {}),
        ...(settledBy ? { settledBy } : {}),
        ...(settledPictures.length > 0 ? { settledPictures } : {}),
        ...(c.source
          ? { source: this._game.getDocumentLocation(c.source) }
          : {}),
      }, c.number);
    if (c.standing) {
      this._standing = c.standing;
      this._standingOps = this._uiOps;
    }
    this.runAfterSent(c);
    if (beat && waits) {
      void this.playOut(beat);
    } else if (beat) {
      this.endBeat(beat, beat.time);
    }
  }

  protected emitBend<M extends string, P, R>(request: RequestMessage<M, P, R>, beat = this.startBeat()): Promise<R | undefined> {
    this._uiOps += 1;
    const answered = this._game.connection.expect(request) as Promise<R>;
    this.emitBatch({ messages: [request] }, beat);
    return this.settled(request.method, answered);
  }

  protected emitBatch(params: Omit<BatchElementsParams, "beat">, beat: number): void {
    void super.emit(BatchElementsMessage.type.notification({ ...params, beat }));
  }

  protected leaveHidden(beat: BeatWait): Element[] {
    return [
      ...new Set(beat.motions.flatMap((motion) => (motion.phase === "leave" && !motion.late ? (motion.hides ?? []) : []))),
    ];
  }

  protected settledHidden(element: Element, hidden: WeakSet<Element>): boolean {
    if (this._leavingRoots.has(element) || this.inside(element, this._leavingRoots) || hidden.has(element) || this.inside(element, hidden)) {
      return true;
    }
    for (let at: Element | null = element.parent; at; at = at.parent) {
      if (this._showingHidden.has(at) && !this._awaitingEntry.has(at)) {
        return true;
      }
    }
    return false;
  }

  protected settledBy(beat: BeatWait): IMessage[] | undefined {
    const leaving: Element[] = [];
    const visit = (element: Element) => {
      if (this._leavingRoots.has(element)) {
        leaving.push(element);
        return;
      }
      element.children.forEach(visit);
    };
    if (this._root) {
      visit(this._root);
    }
    const retired = [...this._retiring].filter((retiring) => retiring.root === this._root).map((retiring) => retiring.element);
    const gone = [...retired, ...leaving];
    const goneRoots = new WeakSet(gone);
    const hidden = this.leaveHidden(beat).filter(
      (element) => this.attached(element) && !goneRoots.has(element) && !this.inside(element, goneRoots),
    );
    const entering = (beat.entering ?? []).filter((element) => this._awaitingEntry.has(element) && this.attached(element));
    const claims = this.showingClaims(true);
    const sent = this._showingSent ?? new Map<string, number>();
    const same = claims.size === sent.size && [...claims].every(([name, count]) => sent.get(name) === count);
    if (gone.length === 0 && hidden.length === 0 && entering.length === 0 && same) {
      return undefined;
    }
    return [
      ...gone.map((element) => DestroyElementMessage.type.request({ element: element.id, retired: true })),
      ...hidden.map((element) =>
        UpdateElementMessage.type.request({ element: element.id, style: { display: "none" }, breakpoints: this.breakpoints }),
      ),
      ...entering.map((element) =>
        UpdateElementMessage.type.request({ element: element.id, style: { display: "flex" }, breakpoints: this.breakpoints }),
      ),
      ShowingMessage.type.notification({ changes: Object.fromEntries(claims), reset: true }),
    ];
  }

  protected settledPictures(beat: BeatWait, bending: readonly Element[]): IMessage[] {
    if (!this._game.program?.styleImages) {
      return [];
    }
    const now = this._state.styleConditions ?? this.styleConditionTruth();
    const settled = this.styleConditionTruth(true);
    const changed = new Set(Object.keys(settled).filter((key) => settled[key] !== (now[key] ?? false)));
    const bent = new Set(bending);
    if (changed.size === 0 && bent.size === 0) {
      return [];
    }
    const hidden = new WeakSet(this.leaveHidden(beat));
    const elements = this.styleImageElements().filter(
      (element) =>
        !this.settledHidden(element, hidden) &&
        (bent.has(element) ||
          this.styleImagesOf(element).some((conditions) => this.styleConditionKeys(conditions).some((key) => changed.has(key)))),
    );
    return this.candidateStylePictures(elements, false);
  }

  protected settledStylePictures(elements: readonly Element[]): IMessage[] {
    return this.candidateStylePictures(
      elements.filter((element) => this.attached(element)),
      true,
    );
  }

  protected candidateStylePictures(elements: readonly Element[], instant: boolean): IMessage[] {
    if (!this._game.program?.styleImages || elements.length === 0) {
      return [];
    }
    const writes: IMessage[] = [];
    const changes = this._morphChanges;
    for (const element of elements) {
      const before = this._state.styleImage?.[element.id]?.shows ?? this.nameShownOn(element);
      const shown = instant ? undefined : this.image.shownIn(before)?.assets.join(" ");
      const pictures = new Set(
        this.stylePictureSubjects().flatMap(({ subject, pictures }) =>
          matchesStyleSubject(subject, element, ELEMENT_SUBJECT_TREE) ? pictures : [],
        ),
      );
      for (const picture of pictures) {
        if (!instant && picture === shown) {
          continue;
        }
        try {
          writes.push(
            WriteImageMessage.type.request({
              target: this.styleImageTarget(element),
              instructions: this.image.styleInstructions(
                element,
                picture,
                before,
                instant || !this._styleImageSeen.has(element) || !this.moving(),
              ),
              instant,
              elements: [element.id],
            }),
          );
        } finally {
          this._morphChanges = changes;
        }
      }
    }
    return writes;
  }

  startBeat(): number {
    this._beatSerial += 1;
    return this._beatSerial;
  }

  protected heldWrite(
    write: RequestMessage<string, WriteTextParams>,
  ): RequestMessage<string, WriteTextParams> {
    return { ...write, params: { ...write.params, held: true } };
  }

  protected discardCompose() {
    const c = this._compose;
    if (c) {
      if (c.beat) {
        this.settleBeat(c.beat);
      }
      this._compose = undefined;
      this._uiBatch = [];
      this._showingSent = undefined;
      this._lineSent = undefined;
      for (const id of c.expected.splice(0)) {
        this._game.connection.cancel(id, {
          code: SUPERSEDED,
          message: "the batch that carried it was dropped",
        });
      }
      for (const [mount, owner] of this._mountOwners) {
        if (owner === c) {
          this._mountOwners.delete(mount);
        }
      }
      this.runAfterSent(c);
    }
  }

  protected runAfterSent(c: Composition) {
    const work = c.afterSent.splice(0);
    for (const w of work) {
      w();
    }
  }

  protected mountsWaiting(c: Composition): boolean {
    for (const owner of this._mountOwners.values()) {
      if (owner === c) {
        return true;
      }
    }
    return false;
  }

  protected async realized(c: Composition): Promise<void> {
    for (;;) {
      if (this._compose !== c) {
        return;
      }
      if (!c.realizing.some((e) => !e.done) && !this.mountsWaiting(c)) {
        await Promise.resolve();
        if (!c.realizing.some((e) => !e.done) && !this.mountsWaiting(c)) {
          return;
        }
        continue;
      }
      await this.realizationChanged();
    }
  }

  protected realizationChanged(): Promise<void> {
    if (!this._realizationChange) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      this._realizationChange = { promise, resolve };
    }
    return this._realizationChange.promise;
  }

  protected notifyRealization() {
    const change = this._realizationChange;
    this._realizationChange = undefined;
    change?.resolve();
  }

  override async emit<M extends string, P, R>(
    msg: RequestMessage<M, P, R> | NotificationMessage<M, P>,
    transfer?: ArrayBuffer[],
  ): Promise<R> {
    this._uiOps += 1;
    const c = this._compose;
    if (c) {
      const captured = this.capture(c, msg);
      if (captured) {
        return (await captured.result) as R;
      }
    }
    return super.emit(msg, transfer);
  }

  override async emitSettled<M extends string, P, R>(
    msg: RequestMessage<M, P, R>,
    transfer?: ArrayBuffer[],
  ): Promise<R | undefined> {
    this._uiOps += 1;
    const c = this._compose;
    if (c) {
      const captured = this.capture(c, msg);
      if (captured) {
        return this.settled(msg.method, Promise.resolve(captured.result as R));
      }
    }
    return super.emitSettled(msg, transfer);
  }

  protected capture(
    c: Composition,
    msg: IMessage,
  ): { result: unknown } | undefined {
    const params = (msg as { params?: any }).params;
    if (
      BatchElementsMessage.type.isNotification(msg as any) ||
      BeginReconcileMessage.type.isNotification(msg as any) ||
      ObserveElementMessage.type.isNotification(msg as any) ||
      UnobserveElementMessage.type.isNotification(msg as any) ||
      SpeechMessage.type.isNotification(msg as any)
    ) {
      this.captureInto(c, msg);
      return { result: undefined };
    }
    if (
      WriteTextMessage.type.isRequest(msg as any) ||
      WriteImageMessage.type.isRequest(msg as any)
    ) {
      this.captureInto(c, msg);
      if (params.reportsExit) {
        c.expected.push((msg as RequestMessage).id);
        this._exitReports.set(msg, this._game.connection.expect(msg as RequestMessage));
      }
      return { result: params.target };
    }
    if (
      AnimateElementsMessage.type.isRequest(msg as any) ||
      PresenceElementsMessage.type.isRequest(msg as any) ||
      LayoutMotionMessage.type.isRequest(msg as any) ||
      StyleImagesMessage.type.isRequest(msg as any)
    ) {
      c.messages.push(structuredClone(msg));
      c.expected.push((msg as RequestMessage).id);
      return {
        result: this._game.connection.expect(msg as RequestMessage),
      };
    }
    return undefined;
  }

  protected captureInto(c: Composition, msg: IMessage): void {
    const captured = structuredClone(msg);
    c.messages.push(captured);
    const beat = c.beat ?? c.adopted;
    if (beat && this._beatTimed.has(msg)) {
      beat.held.push(captured);
    }
  }

  protected onBeat<T extends IMessage>(msg: T, timed: boolean): T {
    if (timed) {
      this._beatTimed.add(msg);
    }
    return msg;
  }

  protected createElement(
    parent: Element | null,
    state?: ElementState,
    before?: Element | null,
  ): Element {
    const name = state?.name || "";
    const type = state?.type || "div";
    const id = this.generateId(parent, name, type);
    const content = state?.content;
    const style = state?.style;
    this.noteLayoutStyle(style);
    const breakpoints = this.breakpoints;
    const el = new Element(parent, id, type, name, before);
    const marked = Boolean(name) && this.styleImagesOf(el).length > 0;
    if (marked) {
      this._styleMarked.add(el);
    }
    const attributes = marked ? { ...state?.attributes, [STYLE_IMAGE_ATTRIBUTE]: "" } : state?.attributes;
    this.noteElementShowing(el, state);
    this._screenEdits += 1;
    if (this.carriesDisplayTarget(el)) {
      this._displayTargetsChanged = true;
    }
    const isRootElement = !parent;
    if (isRootElement) {
      this._root = el;
    }
    this.enqueueUI(
      CreateElementMessage.type.request({
        parent: parent?.id ?? null,
        element: id,
        type,
        name,
        content,
        style,
        attributes,
        breakpoints,
        ...(before ? { before: before.id } : {}),
      }),
    );
    if (parent && before && this.styleMatchesSiblings()) {
      this.remarkStyleImages(parent.children.slice(parent.children.indexOf(el) + 1));
    }
    return el;
  }

  protected createImage(
    parent: Element | null,
    imageAssets: unknown[],
    property: string,
    state?: ElementState,
  ): Element {
    const { background, src } = this.withPictureLooks(() => ({
      background: imageAssets
        .map((a) => this.getBackgroundImageFromValue(a))
        .reverse()
        .join(", "),
      src: imageAssets.flatMap((a) => this.getImageSrcsFromValue(a))[0],
    }));
    const el = this.createElement(parent, {
      name: PICTURE_ELEMENT_NAME,
      type: "span",
      ...state,
      style: { ...(state?.style || {}), [property]: pictureStyleValue(property, background) },
    });
    if (background) {
      this._showingContent.add(el);
    }
    if (src) {
      this.createElement(el, {
        name: "object",
        type: "img",
        attributes: { src },
      });
    }
    return el;
  }

  protected _styleMarked = new WeakSet<Element>();

  protected styleMatchesSiblings(): boolean {
    return this.styleSubjects().some(({ subject }) => subject.combinators.some((c) => c === "+" || c === "~"));
  }

  protected remarkStyleImages(elements: readonly Element[]): void {
    const visit = (element: Element) => {
      const marks = this.styleImagesOf(element).length > 0;
      if (marks !== this._styleMarked.has(element)) {
        if (marks) {
          this._styleMarked.add(element);
        } else {
          this._styleMarked.delete(element);
          this.releaseStyleImage(element);
        }
        this.updateElement(element, { attributes: { [STYLE_IMAGE_ATTRIBUTE]: marks ? "" : null } });
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    for (const element of elements) {
      visit(element);
    }
  }

  protected releaseStyleImage(element: Element): void {
    const record = this._state.styleImage?.[element.id];
    if (!record) {
      return;
    }
    delete this._state.styleImage![element.id];
    if (!record.held && this.pictureShown(record.shows)) {
      void this.image.writeStyle(this.styleImageTarget(element), element, undefined, record.shows!, true, false);
    }
  }

  protected destroyElement(element: Element, retired = false) {
    const siblingParent = element.parent;
    const siblingIndex = siblingParent ? siblingParent.children.indexOf(element) : -1;
    this._screenEdits += 1;
    const isRootElement = !element.parent;
    if (isRootElement) {
      this._root = undefined;
    }
    const subtree: string[] = [];
    const destroyed = new Set<Element>();
    const collect = (el: Element) => {
      subtree.push(el.id);
      destroyed.add(el);
      if (this.carriesDisplayTarget(el)) {
        this._displayTargetsChanged = true;
      }
      for (const child of el.children) {
        collect(child);
      }
    };
    collect(element);
    for (const el of destroyed) {
      const done = this._onDestroyed.get(el);
      if (done) {
        this._onDestroyed.delete(el);
        done();
      }
    }
    if (this._exits.size > 0) {
      this.dropExits((el) => destroyed.has(el));
    }
    for (const [event, byId] of Object.entries(this._events)) {
      if (!byId) {
        continue;
      }
      for (const id of subtree) {
        if (id in byId) {
          delete byId[id];
          this.enqueueUI(
            UnobserveElementMessage.type.notification({
              element: id,
              event,
              ...(retired ? { retired } : {}),
            }),
          );
        }
      }
    }
    const records = this._state.styleImage;
    if (records) {
      for (const id of subtree) {
        delete records[id];
      }
    }
    element.remove();
    this.enqueueUI(
      DestroyElementMessage.type.request({
        element: element.id,
        ...(retired ? { retired } : {}),
      }),
    );
    if (siblingParent && siblingIndex >= 0 && this.styleMatchesSiblings()) {
      this.remarkStyleImages(siblingParent.children.slice(siblingIndex));
    }
  }

  protected clearElement(element: Element) {
    this.updateElement(element, {
      content: { text: "" },
    });
    for (const child of element.children) {
      this.destroyElement(child);
    }
  }

  protected moveElement(element: Element, before: Element | null, force = false): void {
    const parent = element.parent;
    if (!parent) {
      return;
    }
    const siblings = parent.children;
    const idx = siblings.indexOf(element);
    const beforeIdx = before ? siblings.indexOf(before) : siblings.length;
    if (!force && idx >= 0 && idx + 1 === beforeIdx) {
      return;
    }
    parent.moveChildBefore(element, before);
    this._screenEdits += 1;
    this.enqueueUI(
      MoveElementMessage.type.request({
        element: element.id,
        before: before?.id ?? null,
      }),
    );
    if (this.styleMatchesSiblings()) {
      this.remarkStyleImages(parent.children);
    }
  }

  protected _entryUpdates = new Map<string, { style: Set<string>; attributes: Set<string> }>();

  protected noteEntryUpdate(element: Element, state: ElementState | undefined): void {
    const style = state?.style ? Object.keys(state.style) : [];
    const attributes = Object.keys(state?.attributes ?? {}).filter(
      (name) => name !== PRESENCE_ATTRIBUTE && name !== DISPLAY_TARGET_ATTRIBUTE,
    );
    if ((style.length === 0 && attributes.length === 0) || !this.insideStream(element)) {
      return;
    }
    let updated = this._entryUpdates.get(element.id);
    if (!updated) {
      updated = { style: new Set(), attributes: new Set() };
      this._entryUpdates.set(element.id, updated);
    }
    style.forEach((key) => updated!.style.add(key));
    attributes.forEach((name) => updated!.attributes.add(name));
  }

  protected clearEntryUpdates(
    element: Element,
    style: Record<string, string | null>,
    attributes: Record<string, string | null>,
  ): void {
    const updated = this._entryUpdates.get(element.id);
    if (!updated) {
      return;
    }
    this._entryUpdates.delete(element.id);
    const restated = (keys: Set<string>, created: Record<string, string | null>) =>
      Object.fromEntries([...keys].map((key) => [key, ownEntry(created, key) ?? null]));
    this.updateElement(element, {
      ...(updated.style.size > 0 ? { style: restated(updated.style, style) } : {}),
      ...(updated.attributes.size > 0 ? { attributes: restated(updated.attributes, attributes) } : {}),
    });
  }

  protected updateElement(element: Element, state?: ElementState): void {
    if (this._restoredEdits !== undefined) {
      this._screenEdits += 1;
    }
    this.updateElementUncounted(element, state);
  }

  protected updateElementUncounted(element: Element, state?: ElementState): void {
    const content = state?.content;
    const style = state?.style;
    this.noteLayoutStyle(style);
    this.noteEntryUpdate(element, state);
    const attributes =
      state?.attributes && Object.hasOwn(state.attributes, "class") && state.attributes["class"] == null
        ? { ...state.attributes, class: element.name }
        : state?.attributes;
    const breakpoints = this.breakpoints;
    if (this._refreshing) {
      this._screenEdits += 1;
    }
    const empty = this._compose?.empty;
    if (empty) {
      empty.text.delete(element);
      empty.image.delete(element);
    }
    this.noteElementShowing(element, state);
    this.enqueueUI(
      UpdateElementMessage.type.request({
        element: element.id,
        content,
        style,
        attributes,
        breakpoints,
      }),
    );
  }

  protected async animateElements(
    effects: { element: Element; animations: Animation[] }[],
  ) {
    if (effects.length === 0 || this._game.replaying) {
      return [];
    }
    this._screenEdits += 1;
    this.flushUIBatch();
    const played = this.emitSettled(
      AnimateElementsMessage.type.request({
        effects: effects.map((e) => ({
          element: e.element.id,
          animations: e.animations,
        })),
      }),
    );
    return played;
  }

  setMotion(motion: boolean, still = false, endsTransitions = true): void {
    this._endsTransitions = endsTransitions;
    if (!motion) {
      this.settleBeat();
      this.settlePresence();
    }
    this._motion = motion;
    this._still = still;
  }

  protected endsTransitions(): boolean {
    return (!this._motion || this._settlingMotion) && this._endsTransitions;
  }

  protected directBatch(messages: IMessage[]) {
    return BatchElementsMessage.type.notification({
      messages,
      ...(this.endsTransitions() ? { settled: true } : {}),
    });
  }

  get still(): boolean {
    return this._still;
  }

  beginBeat(time: number, number = this.startBeat()): Promise<number | null> | undefined {
    this.abandonBeat();
    this._beatPictures = [];
    this._collectingBeatPictures = true;
    if (!this.context?.system?.composeBeats || !this.moving()) {
      return undefined;
    }
    return new Promise<number | null>((resolve) => {
      let settle = () => {};
      const settling = new Promise<void>((done) => {
        settle = done;
      });
      this._beat = {
        time,
        number,
        presenting: true,
        held: [],
        motions: [],
        settling,
        settle,
        resolve,
      };
    });
  }

  closeBeat(): void {
    this._collectingBeatPictures = false;
    const beat = this._beat;
    if (beat) {
      beat.presenting = false;
    }
    if (beat && !beat.composition) {
      this.endBeat(beat, beat.time);
    }
  }

  protected beatOf(c: Composition): BeatWait | undefined {
    return c.beat && c.beat === this._beat ? c.beat : undefined;
  }

  protected adoptedBeat(c: Composition): BeatWait | undefined {
    return c.adopted && c.adopted === this._beat ? c.adopted : undefined;
  }

  joinBeat(): void {
    const c = this._compose;
    const beat = this._beat;
    if (!c || c.beat || c.adopted || !beat || beat.arriving || beat.motions.length === 0) {
      return;
    }
    c.adopted = beat;
    c.number = beat.number;
    (beat.joins ??= []).push(
      new Promise<void>((resolve) => {
        c.afterSent.push(resolve);
      }),
    );
  }

  protected enterAfterVacate(element: Element, frame: Element): void {
    const beat = this._vacating.get(frame);
    if (!beat || beat !== this._beat || beat.leavePlayed) {
      return;
    }
    this.updateElement(element, { style: { display: "none" } });
    this._awaitingEntry.add(element);
    (beat.entering ??= []).push(element);
    this.noteHidden(element, true);
    let entered = false;
    const enter = () => {
      if (!entered) {
        entered = true;
        this._awaitingEntry.delete(element);
        this.noteHidden(element, false);
        if (this.attached(element)) {
          this.updateElement(element, { style: { display: "flex" } });
        }
      }
    };
    this.own(beat, {
      phase: "move",
      start: () => {
        enter();
        return Promise.resolve();
      },
      finish: enter,
      settle: enter,
    });
  }

  protected composingBeat(): BeatWait | undefined {
    const c = this._compose;
    return c ? (this.beatOf(c) ?? this.adoptedBeat(c)) : undefined;
  }

  protected endBeat(beat: BeatWait, time: number | null): void {
    if (this._beat === beat) {
      this._beat = undefined;
    }
    beat.resolve(time);
  }

  protected leavesEnded(beat: BeatWait, waited = new Set<OwnedMotion>(), late = true): Promise<void> | undefined {
    const pending = () => {
      const found = beat.motions.filter(
        (motion) =>
          motion.phase === "leave" && !motion.resumes && (late || !motion.late) && motion.started && !waited.has(motion),
      );
      for (const motion of found) {
        waited.add(motion);
      }
      return found;
    };
    const first = pending();
    if (first.length === 0) {
      return undefined;
    }
    return (async () => {
      for (let leaving = first; leaving.length > 0; leaving = pending()) {
        const settled = await Promise.race([
          Promise.allSettled(leaving.map((motion) => motion.started)).then(() => false),
          beat.settling.then(() => true),
        ]);
        if (settled) {
          return;
        }
      }
    })();
  }

  protected own(beat: BeatWait, motion: OwnedMotion): void {
    if (motion.phase === "leave" && (beat.leavePlayed || beat.swapping)) {
      let done = false;
      const once = (end: () => void) => () => {
        if (!done) {
          done = true;
          end();
        }
      };
      const late: OwnedMotion = { ...motion, late: true, finish: once(motion.finish), settle: once(motion.settle) };
      beat.motions.push(late);
      late.started = late.start();
      void late.started.then(late.finish, late.settle);
      return;
    }
    beat.motions.push(motion);
    if (motion.phase === "leave") {
      motion.started = motion.start();
    }
  }

  protected ownLayoutMotion(beat: BeatWait, phase: MotionPhase): void {
    this.own(beat, {
      phase,
      ahead: true,
      start: () => {
        this.flushUIBatch();
        return this.emitSettled(LayoutMotionMessage.type.request({}));
      },
      finish: () => {},
      settle: () => {
        this.flushUIBatch();
        void this.emitSettled(
          LayoutMotionMessage.type.request({ settle: true }),
        );
      },
    });
  }

  protected noteLayoutStyle(
    style: Record<string, unknown> | null | undefined,
  ): void {
    if (this._inlineLayout || !style) {
      return;
    }
    for (const [key, value] of Object.entries(style)) {
      if (
        key.includes("transition") &&
        typeof value === "string" &&
        namesLayout(value)
      ) {
        this._inlineLayout = true;
        return;
      }
    }
  }

  protected transitionsLayout(): boolean {
    if (this._inlineLayout) {
      return true;
    }
    for (const layout of this._mountedLayouts.keys()) {
      if (this.looksOf({ layout }).layout) {
        return true;
      }
    }
    for (const screen of this._mountedScreens.keys()) {
      if (this.looksOf({ screen }).layout) {
        return true;
      }
    }
    return false;
  }

  protected startPhase(beat: BeatWait, phase: MotionPhase): OwnedMotion[] {
    if (phase === "arrive") {
      beat.arriving = true;
    }
    const due = beat.motions.filter((m) => m.phase === phase);
    for (const motion of due) {
      motion.started ??= motion.start();
    }
    return due;
  }

  settleBeatPictures(): void {
    const pictures = (this._beatPictures ?? [])
      .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => this.attached(el)) }))
      .filter((picture) => picture.elements.length > 0);
    this._beatPictures = undefined;
    if (pictures.length === 0) {
      return;
    }
    const settled = new Set(pictures.flatMap((picture) => picture.elements));
    this.dropExits((element) => settled.has(element));
    this.flushUIBatch();
    for (const { elements, write } of pictures) {
      void this.emitSettled({ ...write, params: { ...write.params, elements: elements.map((el) => el.id) } });
    }
  }

  protected supersedeBeatPictures(elements: Element[]): void {
    if (this._beatPictures && elements.length > 0) {
      this._beatPictures = this._beatPictures
        .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => !elements.includes(el)) }))
        .filter((picture) => picture.elements.length > 0);
    }
  }

  protected settleBeat(beat = this._beat): void {
    if (beat && this._beat === beat) {
      this.whileSettling(() => {
        beat.settle();
        this.endBeat(beat, null);
        for (const motion of beat.motions) {
          motion.settle();
        }
        this.endLeave(beat);
        this.runAfterLeave(beat);
      });
    }
  }

  protected whileSettling(work: () => void): void {
    const settling = this._settlingMotion;
    this._settlingMotion = true;
    try {
      work();
    } finally {
      this._settlingMotion = settling;
    }
  }

  afterLeave(work: () => void): void {
    const beat = this._beat;
    if (beat?.swapping && !beat.leavePlayed) {
      (beat.afterLeave ??= []).push(work);
    } else {
      work();
    }
  }

  protected runAfterLeave(beat: BeatWait): void {
    for (const work of beat.afterLeave?.splice(0) ?? []) {
      work();
    }
  }

  protected abandonBeat(beat = this._beat): void {
    if (beat && this._beat === beat) {
      this.endBeat(beat, null);
      for (const motion of beat.motions) {
        if (motion.started) {
          void motion.started.then(() => motion.finish());
        } else {
          motion.settle();
        }
      }
      if (beat.afterLeave?.length) {
        void Promise.allSettled(
          beat.motions.filter((m) => m.phase === "leave" && m.started).map((m) => m.started),
        ).then(() => this.runAfterLeave(beat));
      }
    }
  }

  protected dropHeld(beat: BeatWait): void {
    for (const message of beat.held) {
      if ((message as { params?: WriteImageParams }).params?.reportsExit) {
        this._game.connection.cancel((message as RequestMessage).id, {
          code: SUPERSEDED,
          message: "the beat that held it was settled",
        });
      }
    }
  }

  protected async playOut(beat: BeatWait): Promise<void> {
    let anyMoved = false;
    const left = new Set<OwnedMotion>();
    const play = async (phase: MotionPhase) => {
      const due = this.startPhase(beat, phase);
      if (phase === "leave") {
        for (const motion of due) {
          left.add(motion);
        }
      }
      const results = await Promise.all(due.map((m) => m.started));
      if (this._beat !== beat) {
        this.dropHeld(beat);
        return false;
      }
      anyMoved = anyMoved || results.some(moved);
      if (phase !== "leave") {
        for (const motion of due) {
          motion.finish();
        }
      }
      return true;
    };
    const removes = beat.motions.some((m) => m.removes);
    const swaps = this.swapsAfterLeave(beat);
    if (swaps) {
      beat.swapping = true;
      this.composeRemovals(beat, true);
    }
    if (!(await play("leave"))) {
      return;
    }
    beat.leavePlayed = true;
    this.runAfterLeave(beat);
    if (removes && !swaps) {
      this.composeRemovals(beat, false);
    }
    if ((removes || beat.motions.some((m) => m.phase === "move")) && !(await play("move"))) {
      return;
    }
    const leaving = this.leavesEnded(beat, left);
    if (leaving) {
      await leaving;
      if (this._beat !== beat) {
        this.dropHeld(beat);
        return;
      }
    }
    for (let joins = beat.joins?.splice(0) ?? []; joins.length > 0; joins = beat.joins?.splice(0) ?? []) {
      await Promise.race([Promise.all(joins), beat.settling]);
      if (this._beat !== beat) {
        this.dropHeld(beat);
        return;
      }
    }
    if (!(await play("arrive"))) {
      return;
    }
    const time = anyMoved
      ? this.context.system.now() + BEAT_LEAD_MS
      : beat.time;
    const shift = time - beat.time;
    for (const message of beat.held) {
      const params = (message as { params?: { time?: unknown } }).params;
      if (typeof params?.time === "number") {
        params.time += shift;
      }
    }
    if (shift !== 0) {
      this.text.retime(beat.time, time);
      this.streams.retime(beat.time, time);
      this.page.retime(beat.time, time);
    }
    this.endBeat(beat, time);
    if (beat.held.length > 0) {
      this.emitBatch({ messages: beat.held, time }, beat.number);
    }
  }

  protected deferringLineMarks(c?: Composition): boolean {
    const beat = this._beat;
    if (!beat || beat.leavePlayed || this._beatRemovals || beat.swapSent || c?.swap) {
      return false;
    }
    return beat.motions.some((m) => m.removes);
  }

  protected swapsAfterLeave(beat: BeatWait): boolean {
    return (
      beat.motions.some((m) => m.drops) &&
      beat.motions.every((m) => m.phase !== "leave" || m.late || m.ahead)
    );
  }

  protected composeRemovals(beat: BeatWait, swap: boolean): void {
    const after = this.leaveHidden(beat).map((el) => el.id);
    const composed = this.beginCompose("beat", beat.number);
    this._beatRemovals = true;
    try {
      for (const motion of beat.motions) {
        if (motion.phase === "leave" && !motion.late) {
          motion.finish();
        }
      }
    } finally {
      this._beatRemovals = false;
    }
    if (this.transitionsLayout()) {
      this.ownLayoutMotion(beat, "move");
    }
    if (swap || this.transitionsLayout() || Boolean(beat.entering?.length)) {
      this.startPhase(beat, "move");
    }
    if (this.registerStyleBends(beat, composed ? this._compose : undefined, "move")) {
      this.startPhase(beat, "move");
    }
    if (swap) {
      this.afterCompose(() => {
        beat.swapSent = true;
        if (beat.cutPending) {
          beat.cutPending = false;
          void super.emit(EndLeaveMessage.type.notification({}));
        }
      });
    }
    if (composed) {
      void this.endCompose({
        time: this.context.system.now() + BEAT_LEAD_MS,
        ...(swap ? { swap, after } : {}),
      });
    }
  }

  endLeave(beat = this._beat): boolean {
    if (!beat?.swapping || beat.leavePlayed) {
      return false;
    }
    if (beat.cut) {
      return true;
    }
    beat.cut = true;
    if (beat.swapSent) {
      void super.emit(EndLeaveMessage.type.notification({}));
    } else {
      beat.cutPending = true;
    }
    return true;
  }

  protected replayTime(presented: { time?: number; lag?: number }): number | undefined {
    return presented.time == null
      ? undefined
      : presented.time + (this._game.storyLag() - (presented.lag ?? 0));
  }

  protected canMove(): boolean {
    return (
      this._reactive &&
      !this._still &&
      !this._game.replaying &&
      !this.context?.system?.simulating &&
      this.context?.system?.transitions !== false
    );
  }

  protected moving(): boolean {
    return (
      this._motion &&
      this.canMove() &&
      (this._compose?.kind !== "display" || this._beatPlaying)
    );
  }

  protected saveTargetState(
    bucket: "style" | "attributes",
    target: string,
    patch: Record<string, string | null> | null,
  ): void {
    const map = (this._state[bucket] ??= {});
    map[target] ??= {};
    const state = map[target]!;
    if (patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (v) {
          state[k] = v;
        } else {
          delete state[k];
        }
      }
    } else {
      map[target] = {};
    }
  }

  protected readonly _presenceRoots = new WeakMap<Element, PresenceScope>();

  protected styled(presence: PresenceMotion, elements: readonly Element[]): boolean {
    return elements.some((element) => this.looksOf(this.presenceScope(element))[presence]);
  }

  protected looksOf(scope: PresenceScope): PresenceLooks {
    return presenceLooks(this._game.program?.sparkle, this.context?.style as Record<string, unknown> | undefined, scope);
  }

  protected presenceScope(element: Element): PresenceScope {
    for (let node: Element | null = element; node; node = node.parent) {
      const scope = this._presenceRoots.get(node);
      if (scope) {
        return scope;
      }
    }
    return {};
  }

  protected attached(element: Element): boolean {
    let node = element;
    while (node.parent) {
      if (!node.parent.children.includes(node)) {
        return false;
      }
      node = node.parent;
    }
    return node === this._root;
  }

  protected contentsOf(element: Element): Set<ContentKind> {
    let contents = this._contents.get(element);
    if (!contents) {
      contents = new Set();
      this._contents.set(element, contents);
    }
    return contents;
  }

  protected arrives(element: Element, kind: ContentKind, moving: boolean): boolean {
    const contents = this.contentsOf(element);
    const pending = this._leaving.get(element);
    this._leaving.delete(element);
    const outgoing = pending ?? this._presence.get(element)?.leave;
    if (outgoing && (outgoing.kind !== kind || (pending && kind === "text"))) {
      outgoing.hide(true);
    }
    const shown = Boolean(pending) || contents.size > 0;
    contents.add(kind);
    return !shown && moving && this.styled("show", [element]);
  }

  protected leaves(element: Element, kind: ContentKind, hide: LeaveHide): boolean {
    const departing =
      this._leaving.get(element) ?? this._presence.get(element)?.leave;
    if (this.moving() && departing) {
      if (this.contentsOf(element).delete(kind) && departing.kind !== kind) {
        const first = departing.hide;
        departing.hide = (keepShown) => {
          hide(true);
          first(keepShown);
        };
      }
      return true;
    }
    const contents = this.contentsOf(element);
    if (!contents.delete(kind) || contents.size > 0 || !this.moving()) {
      return false;
    }
    const moves = this.styled("hide", [element]);
    if (!moves && !this.styled("show", [element])) {
      return false;
    }
    this._leaving.set(element, { kind, hide, moves });
    if (!this._leavingScheduled) {
      this._leavingScheduled = true;
      queueMicrotask(() => this.startLeaving());
    }
    return true;
  }

  protected startLeaving(): void {
    this._leavingScheduled = false;
    const leaving = new Map<Element, Leave>();
    for (const [element, leave] of this._leaving) {
      if (leave.moves) {
        leaving.set(element, leave);
      } else if (this.attached(element)) {
        this._presence.delete(element);
        leave.hide(false);
      }
    }
    this._leaving.clear();
    if (leaving.size === 0) {
      return;
    }
    void this.present([...leaving.keys()], "hide", (element) => ({
      leave: leaving.get(element),
    })).then((ended) => {
      for (const [element, leave] of leaving) {
        if (ended.has(element) && this.attached(element)) {
          leave.hide(false);
        }
      }
    });
  }

  protected settlePresence(): void {
    const leaving = [...this._leaving];
    this._leaving.clear();
    const motions = [...this._presence];
    this._presence.clear();
    this.whileSettling(() => {
      for (const [element, leave] of leaving) {
        if (this.attached(element)) {
          leave.hide(false);
        }
      }
      for (const [element, motion] of motions) {
        this.settleElement(element, motion);
      }
    });
  }

  protected settleElement(element: Element, motion: PresenceRecord): void {
    this.settlePresenceRecord(element, motion);
    if (motion.bend) {
      this.settlePresenceBend(motion.bend);
    }
  }

  protected settlePresenceRecord(element: Element, motion: PresenceRecord): void {
    if (this._presence.get(element) === motion) {
      this._presence.delete(element);
    }
    if (motion.retiring) {
      this.retire(motion.retiring, "presence");
    } else if (!this.attached(element)) {
      return;
    } else if (motion.leave) {
      motion.leave.hide(false);
    } else {
      this.updateElement(element, {
        attributes: { [PRESENCE_ATTRIBUTE]: null },
      });
    }
  }

  protected presenceMark(
    element: Element,
    arrives: boolean,
  ): Record<string, string | null> {
    this._leaving.delete(element);
    if (arrives) {
      this._presence.delete(element);
      return { [PRESENCE_ATTRIBUTE]: "initial" };
    }
    if (this._presence.get(element)?.presence === "hide") {
      this._presence.delete(element);
      return { [PRESENCE_ATTRIBUTE]: null };
    }
    return {};
  }

  protected settleMark(element: Element): Record<string, string | null> {
    this._leaving.delete(element);
    return this._presence.delete(element) ? { [PRESENCE_ATTRIBUTE]: null } : {};
  }

  protected present(
    elements: Element[],
    presence: PresenceMotion,
    record?: (element: Element) => Omit<PresenceRecord, "presence">,
    beat: BeatWait | null = this.composingBeat() ?? null,
    owner: BeatWait | undefined = beat ?? undefined,
  ): Promise<Set<Element>> {
    const bend = this.presenceBend(elements, presence);
    const motions = new Map<Element, PresenceRecord>();
    for (const element of elements) {
      const motion = { presence, ...record?.(element), ...(bend ? { bend } : {}) };
      motions.set(element, motion);
      this._presence.set(element, motion);
    }
    if (bend && beat) {
      bend.beat = beat;
    }
    if (bend && owner) {
      bend.number = owner.number;
    }
    const starting = bend && presence === "show" ? [...bend.elements].filter((element) => this.presenceImages(element).has("initial")) : [];
    const initial = starting.length > 0 ? this.sampleStyleBend(bend!, false, () => true, starting) : undefined;
    const play = initial
      ? () =>
          initial.then(() => {
            const owned = elements.filter((element) => this._presence.get(element) === motions.get(element));
            return bend!.settled || owned.length === 0
              ? new Set<Element>()
              : this.emitPresence(owned, presence, motions, bend);
          })
      : () => this.emitPresence(elements, presence, motions, bend);
    if (!beat) {
      return play();
    }
    let done = false;
    const end = () => {
      if (done) {
        return;
      }
      done = true;
      for (const [element, motion] of motions) {
        if (this._presence.get(element) === motion) {
          this.settleElement(element, motion);
        }
      }
    };
    if (presence === "show") {
      return new Promise((resolve) => {
        this.own(beat, {
          phase: "arrive",
          start: play,
          finish: () => {
            done = true;
            resolve(new Set(elements));
          },
          settle: () => {
            end();
            resolve(new Set());
          },
        });
      });
    }
    this.own(beat, {
      phase: "leave",
      removes: true,
      ...([...motions.values()].some((motion) => motion.retiring?.name) ? {} : { ahead: true }),
      ...([...motions.values()].some((motion) => motion.retiring?.swaps) ? { drops: true } : {}),
      hides: elements,
      start: () =>
        play().then((ended) => {
          if (done) {
            return new Set(elements);
          }
          for (const element of ended) {
            this._presence.set(element, motions.get(element)!);
          }
          return ended;
        }),
      finish: end,
      settle: end,
    });
    return Promise.resolve(new Set());
  }

  protected emitPresence(
    elements: Element[],
    presence: PresenceMotion,
    motions: Map<Element, PresenceRecord>,
    bend?: StyleBend,
  ): Promise<Set<Element>> {
    this.flushUIBatch();
    const showing =
      bend && presence === "show" ? [...bend.elements].filter((element) => this.presenceImages(element).has("show")) : [];
    const rest = bend ? [...bend.elements].filter((element) => !showing.includes(element)) : [];
    if (bend && showing.length > 0) {
      bend.showing = { elements: new Set(showing), writes: [] };
    }
    const played = this.emitSettled(
      PresenceElementsMessage.type.request({
        effects: elements.map((element) => ({
          element: element.id,
          presence,
        })),
      }),
    );
    const bent =
      bend && rest.length > 0 && !bend.settled
        ? this.sampleStyleBend(bend, showing.length === 0, undefined, rest)
        : undefined;
    const returned =
      bend && showing.length > 0
        ? played
            .then(() => Promise.all(bend.showing?.writes ?? []))
            .then(() => (bend.settled ? undefined : this.sampleStyleBend(bend, true, undefined, showing)))
        : undefined;
    return Promise.all([played, bent, returned]).then(() => {
      const ended = new Set<Element>();
      for (const [element, motion] of motions) {
        if (this._presence.get(element) === motion) {
          this._presence.delete(element);
          ended.add(element);
        }
      }
      return ended;
    });
  }

  protected _waitingIndicatorState = new WeakMap<Element, "initial" | "hiding" | "shown">();

  protected _waitingIndicatorTurn = new WeakMap<Element, number>();

  protected _waitingIndicatorSeq = 0;

  setWaitingIndicator(
    target: string,
    mode: "initial" | "show" | "settled" | "hidden",
    all = false,
    animate = false,
  ): void {
    const waiting = !all;
    const stylePatch: Record<string, string | null> =
      mode === "hidden" ? { display: "none" } : { display: null };
    const attrPatch: Record<string, string | null> =
      mode === "hidden" || mode === "initial"
        ? { [PRESENCE_ATTRIBUTE]: "initial" }
        : { [PRESENCE_ATTRIBUTE]: null };
    this.saveTargetState("style", target, stylePatch);
    this.saveTargetState("attributes", target, attrPatch);
    this.streams.saveEntryStyle(target, stylePatch, waiting);
    this.streams.saveEntryAttributes(target, attrPatch, waiting);
    if (this.context?.system?.simulating) {
      return;
    }
    const targets = this.findElements(target).filter(
      (el) => el && (!waiting || this.streams.waits(el)),
    );
    const hiding: Array<{ el: Element; turn: number }> = [];
    const showing: Array<{ el: Element; turn: number }> = [];
    const moving = animate ? this.canMove() : this.moving();
    const styles = this.context?.style as Record<string, unknown> | undefined;
    for (const el of targets) {
      const turn = ++this._waitingIndicatorSeq;
      this._waitingIndicatorTurn.set(el, turn);
      if (mode === "hidden") {
        this._waitingIndicatorState.set(el, "initial");
        this.updateElementUncounted(el, {
          style: { display: "none" },
          attributes: { [PRESENCE_ATTRIBUTE]: "initial" },
        });
      } else if (mode === "settled") {
        this._waitingIndicatorState.set(el, "shown");
        this.updateElementUncounted(el, {
          style: { display: null },
          attributes: { [PRESENCE_ATTRIBUTE]: null },
        });
      } else if (mode === "initial") {
        const prev = this._waitingIndicatorState.get(el);
        const elNames = [...new Set([target, ...el.name.split(/\s+/).filter(Boolean)])];
        const canHide = moving && hasFiniteHideMotion(styles, elNames);
        if (prev === "shown" && canHide) {
          this._waitingIndicatorState.set(el, "hiding");
          this.updateElementUncounted(el, { style: { display: null } });
          hiding.push({ el, turn });
        } else {
          this._waitingIndicatorState.set(el, "initial");
          this.updateElementUncounted(el, {
            style: { display: null },
            attributes: { [PRESENCE_ATTRIBUTE]: "initial" },
          });
        }
      } else {
        const prev = this._waitingIndicatorState.get(el);
        this._waitingIndicatorState.set(el, "shown");
        if (moving) {
          if (prev !== "shown") {
            if (prev !== "initial") {
              this.updateElementUncounted(el, {
                style: { display: null },
                attributes: { [PRESENCE_ATTRIBUTE]: "initial" },
              });
            } else {
              this.updateElementUncounted(el, { style: { display: null } });
            }
            showing.push({ el, turn });
          } else {
            this.updateElementUncounted(el, { style: { display: null } });
          }
        } else {
          this.updateElementUncounted(el, {
            style: { display: null },
            attributes: { [PRESENCE_ATTRIBUTE]: null },
          });
        }
      }
    }
    if (hiding.length > 0) {
      this.afterCompose(() => {
        const active = hiding.filter(
          ({ el, turn }) => this._waitingIndicatorTurn.get(el) === turn && this.attached(el),
        );
        if (active.length === 0) {
          return;
        }
        this.flushUIBatch();
        void this.emitSettled(
          PresenceElementsMessage.type.request({
            effects: active.map(({ el }) => ({
              element: el.id,
              presence: "hide" as const,
            })),
          }),
        ).then(() => {
          for (const { el, turn } of active) {
            if (this._waitingIndicatorTurn.get(el) === turn && this.attached(el)) {
              this._waitingIndicatorState.set(el, "initial");
              this.updateElementUncounted(el, {
                attributes: { [PRESENCE_ATTRIBUTE]: "initial" },
              });
            }
          }
        });
      });
    }
    if (showing.length > 0) {
      this.afterCompose(() => {
        const active = showing.filter(
          ({ el, turn }) => this._waitingIndicatorTurn.get(el) === turn && this.attached(el),
        );
        if (active.length === 0) {
          return;
        }
        this.flushUIBatch();
        void this.emitSettled(
          PresenceElementsMessage.type.request({
            effects: active.map(({ el }) => ({
              element: el.id,
              presence: "show" as const,
            })),
          }),
        );
      });
    }
  }

  protected arrive(elements: Element[]): void {
    if (elements.length === 0) {
      return;
    }
    for (const element of elements) {
      this.updateElement(element, {
        attributes: this.presenceMark(element, true),
      });
    }
    void this.present(elements, "show");
  }

  protected retireElement(
    element: Element,
    name?: string,
    pin?: string,
    beside: { element: Element; animations: Animation[] }[] = [],
    swaps = false,
  ): void {
    const retiring: Retirement = {
      ...(swaps ? { swaps } : {}),
      ...(name ? { name } : {}),
      held: this.heldNames(element),
      element,
      epoch: this._game.connection.epoch,
      root: this._root,
      ...(pin ? { pin } : {}),
      ...(beside.length ? { holders: new Set<"presence" | "beside">(["presence", "beside"]) } : {}),
    };
    element.remove();
    this._retiring.add(retiring);
    const beat = this.composingBeat();
    const ended = this.present([element], "hide", () => ({ retiring }));
    if (!beat) {
      void ended.then(() => this.retire(retiring, "presence"));
    }
    if (!beside.length) {
      return;
    }
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        this.retire(retiring, "beside");
      }
    };
    if (beat) {
      this.own(beat, {
        phase: "leave",
        removes: true,
        start: () => this.animateElements(beside),
        finish: release,
        settle: release,
      });
    } else {
      void this.animateElements(beside).then(release);
    }
  }

  protected forgetPresence(): void {
    this.settleBeat();
    this._motion = false;
    this._endsTransitions = true;
    this._presence.clear();
    this._leaving.clear();
  }

  protected conceal() {
    const target = this.context.config?.ui?.layouts_element_name;
    if (target) {
      const uiRoot = this._root?.findChild(target);
      if (uiRoot) {
        this.updateElement(uiRoot, { style: { opacity: "0" } });
      }
    }
  }

  reveal() {
    const target = this.context.config?.ui.layouts_element_name;
    if (target) {
      const uiRoot = this._root?.findChild(target);
      if (uiRoot) {
        this.updateElementUncounted(uiRoot, { style: { opacity: "1" } });
      }
    }
  }

  show(target: string): void {
    for (const targetEl of this.findElements(target)) {
      this.noteHidden(targetEl, false);
      this.updateElement(targetEl, { style: { display: "flex" } });
    }
  }

  showAll(targets: string[]): void {
    for (const target of targets) {
      this.show(target);
    }
  }

  hide(target: string): void {
    for (const targetEl of this.findElements(target)) {
      this.noteHidden(targetEl, true);
      this.updateElement(targetEl, {
        style: { display: "none" },
      });
    }
  }

  clearChoices(reason: TextClearReason, targets: string[]): void {
    void this.text.change(reason, targets);
    void this.image.clearAll(targets);
    for (const target of targets) {
      for (const targetEl of this.findElements(target)) {
        const path = this.elementPath(targetEl) ?? "";
        const hidden = { style: { display: "none" } };
        this.noteHidden(targetEl, true);
        if (!this.isSlotElement(targetEl) || this._ownPaths.text.has(path) || this._ownPaths.image.has(path)) {
          this.updateElement(targetEl, hidden);
        } else {
          this.updateElementUncounted(targetEl, hidden);
        }
      }
    }
  }

  markFocused(targets: string[], index: number | null): void {
    if (this.context?.system?.simulating) {
      return;
    }
    targets.forEach((target, i) => {
      for (const el of this.findElements(target)) {
        this.updateElement(el, {
          attributes: { "data-focused": i === index ? "" : null },
        });
      }
    });
  }

  hideAll(targets: string[]): void {
    for (const target of targets) {
      this.hide(target);
    }
  }

  getUrl(src: string) {
    return `url("${src}")`;
  }

  getTimingFunction(ease: Ease) {
    return timingFunction(ease);
  }

  getAnimationShorthand(name: string, timing: AnimationTiming | undefined) {
    const time = (value: number | string | undefined) =>
      typeof value === "number" || (typeof value === "string" && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value))
        ? `${value}s`
        : value || "0s";
    const easing = timing?.easing;
    const ease = easing ? this.context?.ease?.[easing] : undefined;
    const iterations = timing?.iterations;
    const fill = timing?.fill;
    return [
      time(timing?.duration),
      (ease && !easing!.startsWith("$") ? this.getTimingFunction(ease) : easing) || "ease",
      time(timing?.delay),
      iterations === Infinity ? "infinite" : (iterations?.toString() ?? "1"),
      timing?.direction || "normal",
      !fill || fill === "auto" ? "none" : fill,
      "running",
      escapeCssIdentifier(name),
    ].join(" ");
  }

  getImageAssets(type: string, name: string, poseOf?: (recipe: MorphRecipe) => Record<string, string>, pick?: ImagePick, from?: ShownPicture): Image[] {
    const imageName = sortFilteredName(name);
    const look = this.pictureLook(type, name, pick, from);
    const layers = !look
      ? []
      : !poseOf || poseOf === morphRestPose
        ? look.rest
        : shownImageLayers(this.context, this._game.program?.morphs, look.struct, poseOf, pick);
    return layers.map((layer) => ({ $type: "image", $name: imageName, src: layer.src }));
  }

  protected _pictureLooks?: Map<string, PictureLook>;

  protected _pictureLookDepth = 0;

  protected _pickFunctions?: Map<ImagePick, number>;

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
    const look = resolvePictureLook(this.context, this._game.program?.morphs, image, {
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

  protected morphTiming(morph: string): MorphTiming {
    const written = this.context.morph?.[morph];
    return {
      ...default_morph().timing,
      ...(written?.timing ?? {}),
      replay: readMorphReplay(written?.replay),
    } as MorphTiming;
  }

  getFontNamesForLayout(layoutName: string): string[] {
    const fonts = this.context?.font;
    if (!fonts) {
      return [];
    }
    const fontNames = Object.keys(fonts).filter((n) => !n.startsWith("$"));
    if (fontNames.length === 0) {
      return [];
    }
    const layout = this._game.program?.sparkle?.layouts?.[layoutName];
    const components = this._game.program?.sparkle?.components ?? {};
    const classes = new Set<string>([
      "layouts",
      "main",
      layoutName,
      this.layoutRootName(layoutName),
    ]);
    const propValues: [string, string][] = [];
    const expanded = new Set<string>();
    const visit = (nodes: unknown[] | undefined) => {
      for (const node of nodes ?? []) {
        if (!node || typeof node !== "object") {
          continue;
        }
        const n = node as Record<string, any>;
        if (typeof n["tag"] === "string") {
          classes.add(n["tag"]);
          const body = components[n["tag"]];
          if (body && !expanded.has(n["tag"])) {
            expanded.add(n["tag"]);
            visit(body.children);
          }
        }
        if (typeof n["name"] === "string") {
          classes.add(n["name"]);
        }
        for (const cls of n["classes"] ?? []) {
          if (typeof cls === "string") {
            classes.add(cls);
          }
        }
        for (const [key, prop] of Object.entries(n["props"] ?? {})) {
          const value = (prop as Record<string, unknown>)?.["value"];
          if (typeof value === "string") {
            propValues.push([key, value]);
          }
        }
        visit(n["children"]);
        visit(n["templates"]);
        visit(n["else"]);
        for (const branch of n["branches"] ?? []) {
          visit(branch?.children);
        }
        for (const c of n["cases"] ?? []) {
          visit(c?.children);
        }
      }
    };
    visit(layout?.children);
    const screen = layout?.screen
      ? this._game.program?.sparkle?.screens?.[layout.screen]
      : undefined;
    if (screen?.children?.length) {
      classes.add(this.screenRootName(screen));
      visit(screen.children);
    }
    const byFamily = new Map<string, string[]>();
    for (const fontName of fontNames) {
      const family = fonts[fontName]?.font_family;
      if (typeof family === "string" && family) {
        const list = byFamily.get(family) ?? [];
        list.push(fontName);
        byFamily.set(family, list);
      }
    }
    const referenced = new Set<string>();
    const scan = (value: unknown, depth: number, key: string) => {
      if (depth > 8 || value == null) {
        return;
      }
      if (typeof value === "string") {
        const fontKey = key.includes("font");
        if (fontKey && fonts[value] && !value.startsWith("$")) {
          referenced.add(value);
          return;
        }
        const named = fontKey ? byFamily.get(value) : undefined;
        if (named) {
          for (const fontName of named) {
            referenced.add(fontName);
          }
          return;
        }
        if (fontKey && value.includes(",")) {
          for (const part of splitAt(parseComponentValues(value), TokenType.Comma)) {
            const nodes = significant(part);
            const only = nodes.length === 1 ? tokenOf(nodes[0]!) : undefined;
            const idents = nodes.map(identName);
            const family =
              only?.[0] === TokenType.String
                ? (only[4] as { value: string }).value
                : nodes.length > 0 && idents.every((name) => name !== undefined)
                  ? idents.join(" ")
                  : part.map(String).join("").trim();
            if (fonts[family] && !family.startsWith("$")) {
              referenced.add(family);
            }
            for (const fontName of byFamily.get(family) ?? []) {
              referenced.add(fontName);
            }
          }
        }
        for (const fontName of fontNames) {
          if (value.includes(`--font-${fontName}`)) {
            referenced.add(fontName);
          }
        }
        return;
      }
      if (typeof value !== "object") {
        return;
      }
      const v = value as Record<string, unknown>;
      if (v["$type"] === "font" && typeof v["$name"] === "string") {
        referenced.add(v["$name"]);
        return;
      }
      for (const [innerKey, inner] of Object.entries(v)) {
        scan(inner, depth + 1, Array.isArray(v) ? key : innerKey);
      }
    };
    const styles = this.context?.style ?? {};
    for (const cls of classes) {
      const style = (styles as Record<string, unknown>)[cls];
      if (style) {
        scan(style, 0, "");
      }
    }
    for (const [key, value] of propValues) {
      scan(value, 0, key);
    }
    for (const fontName of [...referenced]) {
      for (const sibling of byFamily.get(fonts[fontName]?.font_family ?? "") ?? []) {
        referenced.add(sibling);
      }
    }
    return [...referenced];
  }

  protected _morphEpoch = 0;

  protected _morphChanges = 0;

  protected _colorSchemeReported = false;

  protected _scaleWithScreenSizeReported = false;

  protected _screenMatchModeReported = false;

  protected _screenMatchReported = false;

  protected _referenceResolutionReported = false;

  protected _morphConflicts = new Set<string>();

  protected _unknownLayoutVerbs = new Set<string>();

  protected _morphHost?: MorphHost;

  protected _morphSent = new Set<string>();

  protected _morphWritten = new Map<string, MorphRef>();

  protected _morphAnswered = new Set<string>();

  protected _morphBakes = new Map<string, MorphBaking>();

  protected _morphsAhead: MorphRef[] = [];

  protected bakedHere(contents: (WriteImageInstruction["content"] | undefined)[]): MorphRef[] {
    const plays = contents.flatMap((content) => content?.morph?.plays ?? []);
    const refs = [...plays, ...plays.flatMap((play) => play.picture?.files.flatMap((file) => file.plays ?? []) ?? [])]
      .map((play) => play.ref)
      .filter((ref) => !ref.src);
    for (const ref of refs) {
      this._morphWritten.set(ref.key, ref);
    }
    return refs;
  }

  protected dropMorphBakes(drops: (bake: MorphBaking, key: string) => boolean) {
    for (const [key, bake] of [...this._morphBakes]) {
      if (drops(bake, key)) {
        this._morphBakes.delete(key);
        bake.controller.abort();
      }
    }
  }

  protected bakeShownMorphs(instructions: WriteImageInstruction[]) {
    for (const ref of this.bakedHere(instructions.map((instruction) => instruction.content))) {
      const baking = this._morphBakes.get(ref.key);
      if (baking) {
        baking.shown = true;
      } else if (!this._morphSent.has(ref.key)) {
        this.bakeMorph(ref, true);
      } else {
        continue;
      }
      this.dropMorphBakes((bake) => !bake.shown);
    }
  }

  forecastMorphs(contents: WriteImageInstruction["content"][]) {
    this._morphsAhead = this.bakedHere(contents);
    const listed = new Set(this._morphsAhead.map((ref) => ref.key));
    if (this._morphBakes.size > 0) {
      const styled = Object.values(this._state.styleImage ?? {}).map(({ shows }) => this.image.shownIn(shows ?? [])?.assets);
      const contents = [
        ...this.image.showing().map((shown) => shown.content),
        ...styled.map((assets) => assets && this.image.predict(assets)),
      ];
      const onScreen = new Set(this.bakedHere(contents).map((ref) => ref.key));
      for (const [key, bake] of this._morphBakes) {
        bake.shown = onScreen.has(key);
      }
    }
    const waits = this.bakesShownMorph();
    this.dropMorphBakes((bake, key) => !bake.shown && (waits || !listed.has(key)));
    this.bakeMorphsAhead();
  }

  protected bakesShownMorph(): boolean {
    return [...this._morphBakes.values()].some((bake) => bake.shown);
  }

  protected bakeMorphsAhead() {
    if (this.bakesShownMorph()) {
      return;
    }
    for (const ref of this._morphsAhead) {
      if (!this._morphBakes.has(ref.key) && !this._morphAnswered.has(ref.key)) {
        this.bakeMorph(ref, false);
      }
    }
  }

  protected needMorph(key: string) {
    const ref = this._morphWritten.get(key);
    if (!ref || this._morphBakes.has(key)) {
      return;
    }
    if (!this._morphsAhead.some((ahead) => ahead.key === key)) {
      this._morphsAhead.unshift(ref);
    }
    if (this._morphAnswered.delete(key)) {
      this.bakeMorph(ref, false);
    } else {
      this.bakeMorphsAhead();
    }
  }

  protected bakeMorph(ref: MorphRef, shown: boolean) {
    const bake: MorphBaking = { controller: new AbortController(), shown };
    const { signal } = bake.controller;
    this._morphBakes.set(ref.key, bake);
    this._morphHost ??= createMorphHost({
      service: new MorphBakeService(),
      channel: () => this._game.program?.morphs,
      readSource: inlineMorphSource(() => this.context as any),
    });
    const send = (params: MorphArtifactParams) => {
      if (signal.aborted) {
        return;
      }
      this._morphBakes.delete(ref.key);
      this._morphSent.add(ref.key);
      this._morphAnswered.add(ref.key);
      void this._game.connection.emit(MorphArtifactMessage.type.notification(params));
      this.bakeMorphsAhead();
    };
    this._morphHost.resolve(ref, { signal }).then(
      (handle) => {
        send({ key: ref.key, artifact: JSON.parse(JSON.stringify(handle.artifact)) });
        handle.release();
      },
      (error) => {
        send({ key: ref.key, error: error instanceof Error ? error.message : String(error) });
      },
    );
  }

  getFraming(name: string | undefined): PictureFraming | undefined {
    const framing = name ? this.context?.framing?.[name] : undefined;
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
    if (event.speaker === undefined || !context || (asset.at(0) === '"' && asset.at(-1) === '"')) {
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
    if (asset.at(0) === '"' && asset.at(-1) === '"') {
      return undefined;
    }
    const image = resolveImageReference(this.context, { $type: "", $name: sortFilteredName(asset) });
    return image ? resolveImageAttributes(this.context, image, { visibility: false }).image : undefined;
  }

  getMorphContent(
    assets: string[],
    pickOf: (asset: string) => ImagePick | undefined,
    shown: readonly ShownPicture[] = [],
  ): MorphImageContent | undefined {
    const channel = this._game.program?.morphs;
    if (!channel || !this.context) {
      return undefined;
    }
    if (channel.change && shown.length > 0) {
      this._morphChanges += 1;
    }
    const froms = this.pairedPictures(assets, shown);
    const plays: MorphLayerPlay[] = [];
    const playsOf = (ref: MorphRef, owner: string | undefined): MorphPlay[] => {
      return ref.morphs.map((morph) => {
        const timing = this.morphTiming(morph);
        const changed = ref.recipes?.[morph];
        const motion = changed === undefined ? buildMorphMotion(this.context.morph?.[morph]?.keyframes) : undefined;
        const recipe = changed ?? channel.recipes[morph] ?? "";
        return {
          ref,
          morph,
          timing,
          ...(motion ? { motion } : {}),
          ...(owner ? { owner } : {}),
          definition: hashText(
            `${recipe}\n${JSON.stringify(timing)}${motion ? `\n${JSON.stringify(motion)}` : ""}${changed === undefined ? "" : `\n${this._morphChanges}`}`,
          ),
        };
      });
    };
    const play = (ref: MorphRef, layer: number, owner: string | undefined, picture?: MorphPicture) => {
      for (const each of playsOf(ref, owner)) plays.push({ layer, ...(picture ? { picture } : {}), ...each });
    };
    let next = 0;
    for (const [index, asset] of assets.entries()) {
      const first = next;
      const pick = pickOf(asset);
      const count = cssList(this.getBackgroundImageFromString(asset, undefined, pick)).length;
      next += count;
      if (asset.at(0) === '"' && asset.at(-1) === '"') {
        continue;
      }
      const imageName = sortFilteredName(asset);
      const look = this.pictureLook("", asset, pick, froms[index]);
      if (!look) {
        continue;
      }
      const owner = getImageOwner(this.context, imageName);
      if (look.conflict === "overlap") {
        this.reportMorphConflict(imageName, look.refs);
      }
      for (const share of look.shared ?? []) {
        this.reportMorphShare(imageName, share);
      }
      if (look.plays) {
        if (count > 0) {
          const files = look.artwork!.files.map((file, index) => {
            const refs = look.files[index]?.refs ?? [];
            if (refs.length > 1) this.reportMorphConflict(file.struct?.$name ?? pictureFileName(file), refs);
            const own = refs.length === 1 ? playsOf(refs[0]!, owner ?? getImageOwner(this.context, file.struct?.$name)) : [];
            const at = own.length && look.rest.length === count ? look.files[index]?.rest : undefined;
            return { src: file.src, name: pictureFileName(file), ...(own.length ? { plays: own } : {}), ...(at === undefined ? {} : { layer: first + at }) };
          });
          play(look.refs[0]!, first, owner ?? getImageOwner(this.context, look.root?.$name), { span: count, files });
        }
        continue;
      }
      if (look.layers.length !== count) {
        continue;
      }
      for (const [offset, layer] of look.layers.entries()) {
        const refs = layer.refs;
        if (refs.length > 1) {
          this.reportMorphConflict(layer.struct?.$name ?? asset, refs);
          continue;
        }
        const ref = refs[0];
        if (ref) {
          play(ref, first + offset, owner ?? getImageOwner(this.context, layer.struct?.$name));
        }
      }
    }
    if (plays.length === 0) {
      return undefined;
    }
    return { plays, epoch: this._morphEpoch };
  }

  layeredImageFiles(name: string, pick?: ImagePick): ImageLayer[] | undefined {
    const layers = this.pictureLook("", name, pick)?.rest ?? [];
    return isLayeredImage(layers) ? layers : undefined;
  }

  vectorImageFiles(name: string, pick?: ImagePick): ImageLayer[] | undefined {
    const layers = this.pictureLook("", name, pick)?.rest ?? [];
    return layers.length > 0 && layers.every(isPictureFile) && layers.some(isVectorFile) ? layers : undefined;
  }

  protected pairedPictures(assets: string[], shown: readonly ShownPicture[]): (ShownPicture | undefined)[] {
    const unpaired = this._game.program?.morphs?.change ? shown.map((before) => ({ before, root: this.pictureRoot(before.asset) })) : [];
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
      if (asset.at(0) === '"' && asset.at(-1) === '"') {
        continue;
      }
      const vector = this.vectorImageFiles(asset, pick);
      const layers = vector ?? this.layeredImageFiles(asset, pick);
      if (!layers || layers.length !== count) {
        continue;
      }
      const from = froms[index];
      const start = vector && from ? this.pictureLook("", asset, pick, from)?.start : undefined;
      const starts = start?.length === layers.length && start.some((layer, at) => layer.src !== layers[at]!.src);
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
        ...(starts ? { start: start.map(fileOf) } : {}),
      });
    }
    return pictures;
  }

  protected _morphStills = new Set<string>();

  reportMorphStill(params: MorphStillParams) {
    const key = JSON.stringify([params.image, params.file, params.reason, params.declaration ?? "", params.placeholder ?? false]);
    if (this._morphStills.has(key)) {
      return;
    }
    this._morphStills.add(key);
    const why =
      params.reason === "animated"
        ? "is animated, so its layers cannot be drawn together faithfully"
        : params.reason === "profile"
          ? "carries a colour profile wider than sRGB, so its layers cannot be drawn together faithfully"
          : params.reason === "unsized"
            ? "is an SVG with neither a viewBox nor a width and height of its own, so it cannot be fitted to the picture"
            : params.reason === "undrawn"
              ? "is an SVG the browser would not draw at the picture's size"
              : params.reason === "late"
                ? "was not drawn before the line's wait for it ran out"
                : params.reason === "styled"
                  ? `is an SVG whose root is styled with \`${params.declaration ?? "an unknown declaration"}\`, which the player only draws faithfully for colour and stroke properties and a width and height`
                  : params.reason === "unlisted"
                    ? "is shown in a picture with a layer that is not an image file, so the player cannot draw the picture on a canvas"
                    : "could not be read to check that it is a still sRGB image";
    if (params.placeholder) {
      this._game.log(`\`${params.image}\` is not drawn: its file \`${params.file}\` ${why}. The previews show a placeholder in its place, and an exported game shows nothing there.`, "warning");
      return;
    }
    if (params.reason === "late") {
      this._game.log(`\`${params.image}\` was drawn late: its morph's drawing was not ready before the line's wait for it ran out, so the line showed its still picture until it was.`, "warning");
      return;
    }
    this._game.log(`\`${params.image}\` stays still: its layer file \`${params.file}\` ${why}, and no morph plays on it.`, "warning");
  }

  protected _speaking = false;

  protected _voicedSpeech?: BeatSpeech;

  protected _beatPlaying = false;

  setBeatPlaying(playing: boolean) {
    this._beatPlaying = playing;
    if (playing) {
      void this.emit(MotionBeginMessage.type.notification({}));
    }
  }

  async motionEnded(): Promise<void> {
    await this.emitSettled(MotionEndedMessage.type.request({}));
  }

  protected showsMovieStill(): boolean {
    const previewing = this.context?.system?.previewing;
    return previewing != null && previewing !== false && !this._beatPlaying;
  }

  speak(speech: BeatSpeech | undefined, instant = false, time?: number) {
    if (this.context?.system?.simulating) {
      return;
    }
    const voiced = Boolean(speech?.voiced) && (!instant || speech === this._voicedSpeech);
    const spans = instant ? [] : (speech?.spans ?? []);
    const beeps = instant ? undefined : speech?.beeps;
    const speaking = voiced || spans.length > 0;
    this._voicedSpeech = voiced ? speech : undefined;
    if (!speaking && !this._speaking) {
      return;
    }
    this._speaking = speaking;
    void this.emit(
      this.onBeat(
        SpeechMessage.type.notification({
          ...(speech?.character ? { character: speech.character } : {}),
          spans,
          ...(beeps ? { beeps } : {}),
          ...(voiced ? { voiced: true as const } : {}),
          ...(voiced && instant ? { revealed: true as const } : {}),
          ...(time != null ? { time } : {}),
        }),
        !instant && time != null,
      ),
    );
  }

  protected reportMorphConflict(image: string, refs: MorphRef[]) {
    const names = refs.flatMap((r) => r.morphs).sort();
    const key = `${image}\n${names.join("\n")}`;
    if (this._morphConflicts.has(key)) {
      return;
    }
    this._morphConflicts.add(key);
    const recipes = refs
      .flatMap((ref) =>
        ref.morphs.flatMap((name) => {
          const recipe = parseMorphRecipe(ref.recipes?.[name] ?? this._game.program?.morphs?.recipes[name] ?? "");
          return recipe ? [recipe] : [];
        }),
      )
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const quote = (list: string[]) => list.map((n) => `\`${n}\``).join(", ");
    const shares = morphOverlaps(recipes).map(({ morphs, groups, moved, clips }) => {
      const what = [
        ...(groups.length ? [`${groups.length > 1 ? "groups" : "group"} ${quote(groups)}`] : []),
        ...(moved.length ? [`moved ${moved.length > 1 ? "labels" : "label"} ${quote(moved)}`] : []),
        ...(clips.length ? [`clip ${clips.length > 1 ? "labels" : "label"} ${quote(clips)}`] : []),
      ];
      return `${quote(morphs)} share ${what.join(" and ")}`;
    });
    this._game.log(
      `\`${image}\` stays still: ${quote(names)} play on it, and ${shares.join("; ")}. Morphs play together on one image only where they drive different groups, move different labels and name different clip labels.`,
      "warning",
    );
  }

  protected reportMorphShare(image: string, share: ChangeShare) {
    const key = JSON.stringify(["share", image, share.morphs, share.groups]);
    if (this._morphConflicts.has(key)) {
      return;
    }
    this._morphConflicts.add(key);
    const quote = (list: string[]) => list.map((n) => `\`${n}\``).join(", ");
    this._game.log(
      `\`${image}\` cuts ${share.groups.length > 1 ? "groups" : "group"} ${quote(share.groups)} on this change: ${quote(share.morphs)} share ${share.groups.length > 1 ? "groups" : "group"} ${quote(share.groups)}, and none of them names the change more exactly than the others. A change morph plays on a group only when it is the one most specific change morph for that group's change.`,
      "warning",
    );
  }

  getImageSrcsByName(name: string) {
    const assets = this.getImageAssets("", name);
    const srcs = assets.length ? assets.map((asset) => asset.src) : null;
    this._building?.pictures.set(name, JSON.stringify(srcs));
    return srcs;
  }

  getImageSrcsFromValue(value: unknown) {
    if (value != null && typeof value === "string") {
      return this.getImageSrcsByName(value);
    }
    if (
      value != null &&
      typeof value === "object" &&
      "$name" in value &&
      typeof value.$name === "string"
    ) {
      return this.getImageSrcsByName(value.$name);
    }
    return undefined;
  }

  getVideoSrcByName(name: string): string | undefined {
    if (this.getImageSrcsByName(name)) {
      return undefined;
    }
    const src = (this.context as Record<string, any>)?.["video"]?.[name]?.src;
    return typeof src === "string" && src ? src : undefined;
  }

  getMovieMixer(): { mixer: string; mixerGain: number } {
    const context = this.context as Record<string, any> | undefined;
    const named = context?.["channel"]?.["movie"]?.mixer;
    const mixer =
      (typeof named === "string" ? named : named?.$name) || "movie";
    const gain = context?.["mixer"]?.[mixer]?.gain;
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
    if (value.at(0) === '"' && value.at(-1) === '"') {
      const literalStringValue = value.slice(1, -1);
      return this.getBackgroundImageFromLiteral(literalStringValue);
    }
    const named = this.pictureLook("", value, pick, from) !== undefined;
    const posed = named && (poseOf || pick !== undefined) ? this.getImageAssets("", value, poseOf, pick, from).map((asset) => asset.src) : undefined;
    const srcs = posed ?? this.getImageSrcsByName(value);
    if (srcs?.length) {
      return srcs
        .map((src) => this.getUrl(src))
        .reverse()
        .join(", ");
    }
    return named ? "none" : this.getBackgroundImageFromLiteral(value);
  }

  getBackgroundImageFromValue(value: unknown) {
    if (value != null && typeof value === "string") {
      return this.getBackgroundImageFromString(value);
    }
    if (
      value != null &&
      typeof value === "object" &&
      "$name" in value &&
      typeof value.$name === "string"
    ) {
      return this.getBackgroundImageFromString(value.$name);
    }
    return undefined;
  }

  createRootStyle() {
    const style: Record<string, string> = {
      position: "absolute",
      inset: "0",
    };
    return style;
  }

  getOrCreateRootElement(): Element {
    if (this._root) {
      return this._root;
    }
    const style = this.createRootStyle();
    return this.createElement(null, { style });
  }

  protected getOrCreateRootStyleElement(): Element {
    if (!this._root) {
      this._root = this.getOrCreateRootElement();
    }
    const target = this.context.config?.ui.styles_element_name;
    const existingElement = target ? this._root.findChild(target) : undefined;
    return (
      existingElement ||
      this.createElement(this._root, {
        name: target,
      })
    );
  }

  protected getOrCreateRootLayoutElement(): Element {
    const style = {
      position: "absolute",
      inset: "0",
      opacity: "0",
    };
    if (!this._root) {
      this._root = this.getOrCreateRootElement();
    }
    const target = this.context.config?.ui.layouts_element_name;
    const existingElement = target ? this._root.findChild(target) : undefined;
    return (
      existingElement ||
      this.createElement(this._root, {
        name: target,
        style,
      })
    );
  }

  protected getLayoutElement(uiName: string): Element | undefined {
    const rootLayoutElement = this.getOrCreateRootLayoutElement();
    return rootLayoutElement.findChild(this.layoutRootName(uiName));
  }

  protected layoutRootName(layoutName: string): string {
    return this._clearOnContinue.has(layoutName) ||
      this.layoutHolds(layoutName, [layoutName])
      ? `layout${layoutName}`
      : layoutName;
  }

  protected textEffectsFor(
    instructions: readonly TextInstruction[] | null | undefined,
  ): Record<string, TextEffect> | undefined {
    if (!instructions?.length) {
      return undefined;
    }
    let effects: Record<string, TextEffect> | undefined;
    for (const instruction of instructions) {
      for (const entry of instruction.effects ?? []) {
        if (effects && Object.hasOwn(effects, entry.name)) {
          continue;
        }
        const def = getContextEntry(
          this.context as any,
          "texteffect",
          entry.name,
        ) as TextEffect | undefined;
        if (def) {
          (effects ??= {})[entry.name] = def;
        }
      }
    }
    return effects;
  }

  protected getThemeVariables(): Record<string, string> {
    const variablesStyle: Record<string, string> = {};
    const images = this.context?.image;
    if (images) {
      for (const [name, image] of Object.entries(images)) {
        if (!name.startsWith("$")) {
          const varName = getVarName("image", name);
          const varValue = this.getUrl(image.src);
          if (varValue) {
            variablesStyle[varName] = varValue;
          }
        }
      }
    }
    for (const name of Object.keys(this.context?.layeredimage ?? {})) {
      const varName = getVarName("image", name);
      if (name.startsWith("$") || Object.hasOwn(variablesStyle, varName)) {
        continue;
      }
      const srcs = this.getImageAssets("image", name).map((asset) => asset.src);
      if (srcs.length) {
        variablesStyle[varName] = srcs.map((src) => this.getUrl(src)).reverse().join(", ");
      }
    }
    const colors = this.context?.color;
    if (colors) {
      for (const [name, color] of Object.entries(colors)) {
        if (!name.startsWith("$")) {
          const varName = getVarName("color", name);
          const varValue = color.value;
          if (varValue) {
            variablesStyle[varName] = varValue;
          }
        }
      }
    }
    const eases = this.context?.ease;
    if (eases) {
      for (const [name, ease] of Object.entries(eases)) {
        if (!name.startsWith("$")) {
          const varName = getVarName("ease", name);
          const varValue = this.getTimingFunction(ease);
          if (varValue) {
            variablesStyle[varName] = varValue;
          }
        }
      }
    }
    const animations = this.context?.animation;
    if (animations) {
      for (const [name, animation] of Object.entries(animations)) {
        if (!name.startsWith("$")) {
          variablesStyle[getVarName("animation", name)] =
            this.getAnimationShorthand(name, animation.timing);
        }
      }
    }
    const fonts = this.context?.font;
    if (fonts) {
      for (const [name, font] of Object.entries(fonts)) {
        if (!name.startsWith("$")) {
          const varName = getVarName("font", name);
          const family = font?.font_family;
          const varValue = escapeCssIdentifier(
            typeof family === "string" && family ? family : name,
          );
          if (varValue) {
            variablesStyle[varName] = varValue;
          }
        }
      }
    }
    return variablesStyle;
  }

  constructStyles(variablesStyle: Record<string, string>): void {
    this.constructStyle("variables", {
      styles: {
        "": variablesStyle,
      },
    });
    const animations = this.context?.animation;
    if (animations) {
      const authored = Object.fromEntries(
        Object.entries(animations).filter(([name]) => !name.startsWith("$")),
      );
      this.constructStyle("animations", { animations: authored });
    }
    const styles = this.context?.style;
    if (styles) {
      this.constructStyle("styles", { styles });
    }
  }

  protected constructStyle(
    structName: string,
    content: ElementContent,
  ): Element | undefined {
    const style = {
      display: "none",
    };
    const parent = this.getOrCreateRootStyleElement();
    return this.createElement(parent, {
      type: "style",
      name: "style-" + structName,
      content,
      style,
    });
  }

  constructLayouts(...structNames: string[]): void {
    const targetAllStructs = !structNames || structNames.length === 0;
    const validStructNames = targetAllStructs
      ? Object.keys(this.context?.layout || {}).filter(
          (name) => !this.context.layout?.[name]?.["$screen"],
        )
      : structNames;
    for (const structName of validStructNames) {
      if (structName && !structName.startsWith("$")) {
        const layout = this.context.layout?.[structName];
        if (layout) {
          this.constructLayout(layout);
        }
      }
    }
  }

  protected constructLayout(layout: Record<string, any>): Element {
    const structName = layout["$name"];
    const properties = getAllProperties(layout);
    const parent = this.getOrCreateRootLayoutElement();
    const uiEl = this.createElement(parent, {
      type: "div",
      name: this.layoutRootName(structName),
      style: {
        position: "absolute",
        inset: "0",
        display: "flex",
        flex_direction: "column",
      },
    });
    for (const [k, value] of Object.entries(properties)) {
      const fullPath = k.startsWith(".") ? k.split(".").slice(1) : k.split(".");
      const marksClear = fullPath.at(-1) === "$clear";
      const path = marksClear ? fullPath.slice(0, -1) : fullPath;
      const v = marksClear ? {} : value;
      const isValidNode = path.length > 0 && !path.at(-1)?.startsWith("$");
      if (isValidNode) {
        let stack: Element[] = [uiEl];
        for (let i = 0; i < path.length; i += 1) {
          const name = path[i]!;
          const child = stack.at(-1)!.children.find((c) => c.name === name);
          if (child) {
            stack.push(child);
          } else {
            stack.push(
              this.createElement(stack.at(-1)!, {
                type: "div",
                name,
              }),
            );
            const parent = stack.at(-1)!;
            const isLast = i === path.length - 1;
            if (isLast) {
              const parentName = path.at(-1);
              const parentClasses = parentName?.split(" ") || [];
              const isText = parentClasses.includes("text");
              const isStroke = parentClasses.includes("stroke");
              const isImage = parentClasses.includes("image");
              const isMask = parentClasses.includes("mask");
              const text =
                (isText || isStroke) && typeof v === "string" ? v : undefined;
              if (text) {
                this.createElement(parent, {
                  type: "span",
                  content: { text },
                  style: { display: "inline" },
                });
              }
              if (isImage) {
                this.createImage(parent, [v], "background_image");
              }
              if (isMask) {
                this.createImage(parent, [v], "mask_image");
              }
            }
          }
        }
      }
    }
    if (this.searchForAll(uiEl, PAGE_COLUMN).length > 0) {
      this.page.mounted();
    }
    return uiEl;
  }

  protected _layoutWork: Set<Promise<void>> = new Set();

  protected _presentation = 0;

  protected _mountedLayouts: Map<
    string,
    {
      element: Element;
      scope: ReactiveScope;
      screen?: string;
      slot?: SlotRegion;
    }
  > = new Map();

  protected _mountedScreens: Map<string, ScreenFrame> = new Map();

  protected _screenHolds: Map<string, number> = new Map();

  static readonly MANAGED_LAYOUTS = new Set(["main", "loading", "ending"]);

  constructLayoutsFromAst(...structNames: string[]): void {
    this._mountedLayouts = new Map();
    this._mountedScreens = new Map();
    this._premounts = new Map();
    const layouts = this._game.program?.sparkle?.layouts;
    if (!layouts) {
      return;
    }
    if (this._building) {
      this.watchBuild();
    }
    const targetAllLayouts = !structNames || structNames.length === 0;
    const validLayoutNames = !targetAllLayouts
      ? structNames
      : Object.keys(layouts).filter((name) => name === "main");
    for (const layoutName of validLayoutNames) {
      if (layoutName && !layoutName.startsWith("$")) {
        const layout = layouts[layoutName];
        if (layout) {
          this.constructLayoutFromAst(layout);
        }
      }
    }
    const residue = this._game.vm.takeChanges();
    if (this._building) {
      this.noteBuildWrites(residue);
    }
  }

  protected mountScreenFrame(name: string): ScreenFrame | undefined {
    const mounted = this._mountedScreens.get(name);
    if (mounted) {
      return mounted;
    }
    const screen = this._game.program?.sparkle?.screens?.[name];
    if (!screen?.children?.length) {
      return undefined;
    }
    const element = this.createElement(this.getOrCreateRootLayoutElement(), {
      type: "div",
      name: this.screenRootName(screen),
      style: {
        position: "absolute",
        inset: "0",
        display: "flex",
        flex_direction: "column",
      },
    });
    const scope = this.makeScope({}, { base: this._roots.get(`screen:${screen.name}`) });
    const frame: ScreenFrame = { element, scope, hosts: new WeakSet() };
    scope.slots = new Map([
      [
        "",
        {
          children: [],
          scope,
          host: (region) => {
            frame.hosts.add(region);
          },
        },
      ],
    ]);
    this._mountedScreens.set(name, frame);
    this._presenceRoots.set(element, { screen: name });
    const group = this.mountChildren(element, screen.children, scope, null);
    const fallback: SlotRegion = {
      kind: "slot",
      parent: element,
      content: [],
      siblings: group,
    };
    group.push({ region: fallback });
    scope.regions.push(fallback);
    frame.hosts.add(fallback);
    frame.fallback = fallback;
    this.hideUnwrittenTargets(element);
    return frame;
  }

  protected screenRootName(screen: ScreenNode): string {
    return this._clearOnContinue.has(screen.name) ||
      this.treeHolds(screen.children, new Set([screen.name]))
      ? `screen${screen.name}`
      : screen.name;
  }

  protected screenHeld(screen: string, except?: string): boolean {
    if ((this._screenHolds.get(screen) ?? 0) > 0) {
      return true;
    }
    for (const [name, entry] of this._mountedLayouts) {
      if (name !== except && entry.screen === screen) {
        return true;
      }
    }
    const layouts = this._game.program?.sparkle?.layouts;
    for (const [name, opens] of this._pendingOpens) {
      if (
        name !== except &&
        opens.size > 0 &&
        layouts?.[name]?.screen === screen
      ) {
        return true;
      }
    }
    return false;
  }

  protected releaseIdleScreen(screen: string): void {
    const frame = this._mountedScreens.get(screen);
    if (frame && !this.screenHeld(screen)) {
      this._mountedScreens.delete(screen);
      this.destroyElement(frame.element);
    }
  }

  protected screenSlot(frame: ScreenFrame): SlotRegion | undefined {
    const find = (scope: ReactiveScope): SlotRegion | undefined => {
      for (const region of scope.regions) {
        let found: SlotRegion | undefined;
        if (region.kind === "slot") {
          found =
            frame.hosts.has(region) && this.regionLive(region, frame.element)
              ? region
              : undefined;
        } else if (region.kind === "for") {
          for (const iteration of region.iterations) {
            found ??= find(iteration.scope);
          }
          if (region.elseScope) {
            found ??= find(region.elseScope);
          }
        } else {
          found = find(region.scope);
        }
        if (found) {
          return found;
        }
      }
      return undefined;
    };
    return find(frame.scope);
  }

  protected regionLive(region: ReactiveRegion, root: Element): boolean {
    for (
      let current: ReactiveRegion | undefined = region;
      current;
      current = current.owner
    ) {
      if (!this.isWithin(current.parent, root)) {
        return false;
      }
      const owner = current.owner;
      if (owner) {
        const groups =
          owner.kind === "for"
            ? [
                ...owner.iterations.map((it) => it.content),
                owner.elseContent ?? [],
              ]
            : [owner.content];
        const held = groups.some((group) =>
          group.some((it) => "region" in it && it.region === current),
        );
        if (!held) {
          return false;
        }
      }
    }
    return true;
  }

  protected isWithin(element: Element, ancestor: Element): boolean {
    for (let node = element; node !== ancestor; ) {
      const parent = node.parent;
      if (!parent || !parent.children.includes(node)) {
        return false;
      }
      node = parent;
    }
    return true;
  }

  protected rehostScreenLayouts(screen: string, frame: ScreenFrame): void {
    const layouts = this._game.program?.sparkle?.layouts;
    const slot = this.screenSlot(frame);
    for (const [name, entry] of [...this._mountedLayouts]) {
      if (entry.screen !== screen) {
        continue;
      }
      const placed = this.isWithin(entry.element, frame.element);
      if (placed && entry.slot === slot) {
        continue;
      }
      if (placed) {
        this.destroyElement(entry.element);
      }
      if (entry.slot) {
        entry.slot.content = entry.slot.content.filter(
          (it) => !("el" in it && it.el === entry.element),
        );
      }
      const layout = layouts?.[name];
      if (layout) {
        const rehosted = this.constructLayoutFromAst(layout);
        this.hideUnwrittenTargets(rehosted);
        this.rewriteRemounted([rehosted]);
      } else {
        this._mountedLayouts.delete(name);
      }
    }
  }

  protected constructLayoutFromAst(layout: LayoutNode): Element {
    const frame = layout.screen
      ? this.mountScreenFrame(layout.screen)
      : undefined;
    const slot = frame ? this.screenSlot(frame) : undefined;
    const parent =
      slot?.parent ?? frame?.element ?? this.getOrCreateRootLayoutElement();
    const uiEl = this.createElement(
      parent,
      {
        type: "div",
        name: this.layoutRootName(layout.name),
        style: frame
          ? slot === frame.fallback
            ? { display: "flex", flex_direction: "column", flex_grow: "1" }
            : { display: "flex", flex_direction: "column" }
          : {
              position: "absolute",
              inset: "0",
              display: "flex",
              flex_direction: "column",
            },
      },
      slot ? this.anchorFor(slot) : null,
    );
    slot?.content.push({ el: uiEl });
    const scope = this.makeScope({}, { base: this._roots.get(`layout:${layout.name}`) });
    this._presenceRoots.set(uiEl, { layout: layout.name });
    this._mountedLayouts.set(layout.name, {
      element: uiEl,
      scope,
      ...(layout.screen ? { screen: layout.screen } : {}),
      ...(slot ? { slot } : {}),
    });
    this.mountChildren(uiEl, layout.children, scope, null);
    if (this.searchForAll(uiEl, PAGE_COLUMN).length > 0) {
      this.page.mounted();
    }
    return uiEl;
  }

  protected makeScope(env: ReactiveEnv, from: ScopeContext = {}): ReactiveScope {
    return {
      env,
      texts: [],
      regions: [],
      attrs: [],
      styles: [],
      sliderFills: [],
      streams: [],
      casts: [],
      ...(from.slots ? { slots: from.slots } : {}),
      ...(from.base !== undefined ? { base: from.base } : {}),
      ...(from.labels ? { labels: from.labels } : {}),
    };
  }

  protected mountNode(
    parent: Element,
    node: BodyNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element | ReactiveRegion | undefined {
    if (node.kind === "element") {
      if (isStream(node)) {
        return this.mountStream(parent, node, scope, before);
      }
      if (isCast(node)) {
        return this.mountCast(parent, node, scope, before);
      }
      if (this._game.program?.sparkle?.components?.[node.tag]) {
        return this.mountComponent(parent, node, scope, before);
      }
      return this.mountElement(parent, node, scope, before);
    }
    if (node.kind === "if" || node.kind === "match") {
      return this.mountCondRegion(parent, node, scope, before);
    }
    if (node.kind === "for") {
      return this.mountForRegion(parent, node, scope, before);
    }
    if (node.kind === "slot") {
      return this.mountSlot(parent, node, scope, before);
    }
    return undefined;
  }

  protected _streamElements = new WeakSet<Element>();

  protected _heldRoom = new Map<Element, { target: string; signature: string }>();



  protected mountStream(
    parent: Element,
    node: StreamNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    const follow = { "data-follow": "end" };
    const el = this.mountElement(parent, node, scope, before);
    this.updateElement(el, { attributes: follow });
    this._streamElements.add(el);
    if (parent.parent) {
      this.updateElement(parent, { attributes: follow });
    }
    const templated = this.templatedKeyOf(parent, node, layoutStreams);
    if (templated) {
      const { key, layout, index } = templated;
      const bottom = streamSettings(this._game, layout).stack === "bottom";
      if (bottom) {
        this.updateElement(el, { attributes: { [STREAM_STACK_ATTRIBUTE]: "bottom" } });
      }
      const mounted: MountedStream = {
        key,
        at: { layout, index },
        element: el,
        node,
        scope,
        entries: [],
        rendered: [],
        bottom,
      };
      scope.streams.push(mounted);
      this.streams.mounted(mounted);
    }
    return el;
  }

  protected templatedKeyOf(
    parent: Element,
    node: StreamNode,
    find: typeof layoutStreams,
  ): { key: string; layout: string; index: number } | undefined {
    for (const [name, { element }] of this._mountedLayouts) {
      for (let el: Element | null = parent; el; el = el.parent) {
        if (el === element) {
          const index = find(this._game.program?.sparkle, name).indexOf(node);
          return index >= 0 ? { key: streamKey(name, index), layout: name, index } : undefined;
        }
      }
    }
    return undefined;
  }

  protected inside(el: Element, holders: WeakSet<Element>): boolean {
    for (let node = el.parent; node; node = node.parent) {
      if (holders.has(node)) {
        return true;
      }
    }
    return false;
  }

  protected insideStream(el: Element): boolean {
    return this.inside(el, this._streamElements);
  }

  protected _castElements = new WeakSet<Element>();

  protected _clearMarked = new WeakSet<Element>();

  protected mountCast(
    parent: Element,
    node: StreamNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    const el = this.mountElement(parent, node, scope, before);
    this._castElements.add(el);
    const key = this.templatedKeyOf(parent, node, layoutCasts)?.key;
    if (key) {
      const mounted: MountedCast = { key, element: el, node, scope, views: new Map() };
      scope.casts.push(mounted);
      this.casts.mounted(mounted);
    }
    return el;
  }

  protected insideCast(el: Element): boolean {
    return this.inside(el, this._castElements);
  }

  protected entryTargets(roots: Element[], target: string): Element[] {
    return this.writeTargets(
      roots.flatMap((root) =>
        root.isMatch(target)
          ? [root, ...this.searchForAll(root, target)]
          : this.searchForAll(root, target),
      ),
      target,
      true,
    );
  }

  protected mountChildren(
    parent: Element,
    children: BodyNode[],
    scope: ReactiveScope,
    before: Element | null,
    owner?: ReactiveRegion,
  ): ReactiveGroup {
    const group: ReactiveGroup = [];
    for (const child of children) {
      const created = this.mountNode(parent, child, scope, before);
      if (created instanceof Element) {
        group.push({ el: created });
      } else if (created) {
        created.siblings = group;
        created.owner = owner;
        group.push({ region: created });
      }
    }
    return group;
  }

  protected mountElement(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    return this.notePath(this.createNodeElement(parent, node, scope, before), node, scope);
  }

  protected createNodeElement(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    const name = [node.tag, ...node.classes].join(" ");
    const widget = INPUT_WIDGETS[node.tag];
    if (widget) {
      return this.mountInputWidget(parent, node, scope, name, widget, before);
    }
    if (node.tag === "dropdown") {
      return this.mountDropdown(parent, node, scope, name, before);
    }
    if (node.tag === "textarea") {
      return this.mountTextarea(parent, node, scope, name, before);
    }
    if (node.tag === "option") {
      return this.mountOption(parent, node, scope, name, before);
    }
    const style: Record<string, string | null> = {};
    const attributes: Record<string, string | null> = {};
    const reactiveStyles: Omit<ReactiveStyle, "element">[] = [];
    const reactiveAttrs: Omit<ReactiveAttr, "element">[] = [];
    const labels: Record<string, unknown> = {};
    const propEntries = renderedProps(node);
    if (propEntries.length > 0) {
      for (const [prop, propValue] of propEntries) {
        const { value: resolved, deps } = this.tracked(() =>
          this.resolveShown(propValue, scope.env),
        );
        if (prop === "variant" || prop === "speaker") {
          labels[prop] = resolved;
        }
        if (isAttributeProp(prop)) {
          const boolean = BOOLEAN_ATTRIBUTES.has(prop);
          const attrVal = this.propToAttr(resolved, boolean);
          const attr = toDataAttributeName(prop);
          attributes[attr] = attrVal;
          if (this.isReactiveProp(propValue)) {
            reactiveAttrs.push({
              prop: attr,
              propValue,
              boolean,
              last: attrVal,
              deps,
            });
          }
          continue;
        }
        const val = resolved == null ? null : String(resolved);
        style[prop] = val;
        if (this.isReactiveProp(propValue)) {
          reactiveStyles.push({ prop, propValue, last: val, deps });
        }
      }
    }
    const entry = scope.labels?.parent === parent ? scope.labels.entry : undefined;
    if (entry) {
      for (const [prop, value] of [["variant", entry.variant], ["speaker", entry.speaker]] as const) {
        if (value) {
          attributes[toDataAttributeName(prop)] = value;
          labels[prop] = value;
        } else {
          delete attributes[toDataAttributeName(prop)];
          delete labels[prop];
        }
      }
    }
    const type = ELEMENT_TAGS[node.tag] ?? "div";
    const el = this.createElement(
      parent,
      {
        type,
        name,
        ...(Object.keys(style).length > 0 ? { style } : {}),
        ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
      },
      before,
    );
    this.limit(el, labels);
    this.clearEntryUpdates(el, style, attributes);
    if (marksClear(node)) {
      this._clearMarked.add(el);
    }
    for (const r of reactiveStyles) {
      scope.styles.push({ element: el, ...r });
    }
    for (const r of reactiveAttrs) {
      scope.attrs.push({ element: el, ...r });
    }
    const implicitLabel = IMPLICIT_LABEL_TAGS[node.tag];
    if (implicitLabel && node.content && node.content.length > 0) {
      const labelEl = this.createElement(el, {
        name: implicitLabel.name,
        type: implicitLabel.type,
      });
      this.mountTextContent(labelEl, node.content, scope);
    } else if (node.tag === "image") {
      this.mountImageContent(el, node.content, "background_image", scope.env);
    } else if (node.tag === "mask") {
      this.mountImageContent(el, node.content, "mask_image", scope.env);
    } else {
      this.mountTextContent(el, node.content, scope);
    }
    for (const ev of node.events) {
      this.mountEvent(el, ev, scope);
    }
    this.mountChildren(el, node.children, scope, null);
    return el;
  }

  protected mountInputWidget(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    name: string,
    widget: { inputType: string; attributes?: Record<string, string> },
    before: Element | null,
  ): Element {
    if (!node.content || node.content.length === 0) {
      return this.mountInputControl(parent, node, scope, name, widget, before);
    }
    const style: Record<string, string | null> = {};
    const reactiveStyles: Omit<ReactiveStyle, "element">[] = [];
    const controlProps: ElementNode["props"] = {};
    for (const [prop, propValue] of renderedProps(node)) {
      if (isAttributeProp(prop)) {
        controlProps[prop] = propValue;
        continue;
      }
      const { value: resolved, deps } = this.tracked(() =>
        this.resolveShown(propValue, scope.env),
      );
      const val = resolved == null ? null : String(resolved);
      style[prop] = val;
      if (this.isReactiveProp(propValue)) {
        reactiveStyles.push({ prop, propValue, last: val, deps });
      }
    }
    const toggle = widget.inputType === "checkbox" || widget.inputType === "radio";
    const label = this.createElement(
      parent,
      {
        type: "label",
        name,
        ...(Object.keys(style).length > 0 ? { style } : {}),
      },
      before,
    );
    for (const r of reactiveStyles) {
      scope.styles.push({ element: label, ...r });
    }
    if (!toggle) {
      this.mountTextContent(label, node.content, scope);
    }
    this.mountInputControl(
      label,
      { ...node, props: controlProps },
      scope,
      "control",
      widget,
      null,
      true,
    );
    if (toggle) {
      this.mountTextContent(label, node.content, scope);
    }
    return label;
  }

  protected mountInputControl(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    name: string,
    widget: { inputType: string; attributes?: Record<string, string> },
    before: Element | null,
    labelled = false,
  ): Element {
    const attributes: Record<string, string | null> = {
      type: widget.inputType,
      ...widget.attributes,
      ...(labelled ? { [WIDGET_CONTROL_ATTRIBUTE]: "" } : {}),
    };
    const reactive: Omit<ReactiveAttr, "element">[] = [];
    const style: Record<string, string | null> = {};
    const reactiveStyles: Omit<ReactiveStyle, "element">[] = [];
    for (const [prop, propValue] of renderedProps(node)) {
      const boolean = BOOLEAN_ATTRIBUTES.has(prop);
      const { value: resolved, deps } = this.tracked(() =>
        this.resolveShown(propValue, scope.env),
      );
      if (!isAttributeProp(prop)) {
        const val = resolved == null ? null : String(resolved);
        style[prop] = val;
        if (this.isReactiveProp(propValue)) {
          reactiveStyles.push({ prop, propValue, last: val, deps });
        }
        continue;
      }
      const attrVal = this.propToAttr(resolved, boolean);
      const attribute = toDataAttributeName(prop);
      attributes[attribute] = attrVal;
      if (this.isReactiveProp(propValue)) {
        reactive.push({ prop: attribute, propValue, boolean, last: attrVal, deps });
      }
    }
    const el = this.createElement(
      parent,
      {
        type: "input",
        name,
        attributes,
        ...(Object.keys(style).length > 0 ? { style } : {}),
      },
      before,
    );
    for (const r of reactiveStyles) {
      scope.styles.push({ element: el, ...r });
    }
    for (const r of reactive) {
      scope.attrs.push({ element: el, ...r });
    }
    if (widget.inputType === "range") {
      this.mountSliderFill(el, node, scope);
    }
    for (const ev of node.events) {
      this.mountEvent(el, ev, scope);
    }
    return el;
  }

  protected mountSliderFill(
    el: Element,
    node: ElementNode,
    scope: ReactiveScope,
  ): void {
    const value = node.props["value"];
    const min = node.props["min"];
    const max = node.props["max"];
    if (!value) return;
    const minP: PropValue = min ?? { kind: "literal", value: 0 };
    const maxP: PropValue = max ?? { kind: "literal", value: 100 };
    const { value: pct, deps } = this.tracked(() =>
      this.computeFillPercentage(value, minP, maxP, scope.env),
    );
    this.updateElement(el, { style: { "--_fill-percentage": pct } });
    if (
      value.kind === "binding" ||
      minP.kind === "binding" ||
      maxP.kind === "binding"
    ) {
      scope.sliderFills.push({
        element: el,
        value,
        min: minP,
        max: maxP,
        last: pct,
        deps,
      });
    }
  }

  protected computeFillPercentage(
    value: PropValue,
    min: PropValue,
    max: PropValue,
    env: ReactiveEnv,
  ): string {
    const num = (p: PropValue): number => {
      const n = Number(this.resolveProp(p, env));
      return Number.isNaN(n) ? 0 : n;
    };
    const v = num(value);
    const lo = num(min);
    const hi = num(max);
    const pct = hi === lo ? 0 : ((v - lo) / (hi - lo)) * 100;
    return `${Math.max(0, Math.min(100, pct))}%`;
  }

  protected mountTextarea(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    name: string,
    before: Element | null,
  ): Element {
    const attributes: Record<string, string | null> = {};
    const style: Record<string, string | null> = {};
    const reactiveStyles: Omit<ReactiveStyle, "element">[] = [];
    const reactive: Omit<ReactiveAttr, "element">[] = [];
    for (const [prop, propValue] of renderedProps(node)) {
      const { value: resolved, deps } = this.tracked(() =>
        this.resolveShown(propValue, scope.env),
      );
      if (!isAttributeProp(prop)) {
        const val = resolved == null ? null : String(resolved);
        style[prop] = val;
        if (this.isReactiveProp(propValue)) {
          reactiveStyles.push({ prop, propValue, last: val, deps });
        }
        continue;
      }
      const boolean = BOOLEAN_ATTRIBUTES.has(prop);
      const attrVal = this.propToAttr(resolved, boolean);
      const attribute = toDataAttributeName(prop);
      attributes[attribute] = attrVal;
      if (this.isReactiveProp(propValue)) {
        reactive.push({ prop: attribute, propValue, boolean, last: attrVal, deps });
      }
    }
    const el = this.createElement(
      parent,
      {
        type: "textarea",
        name,
        attributes,
        ...(Object.keys(style).length > 0 ? { style } : {}),
      },
      before,
    );
    for (const r of reactive) {
      scope.attrs.push({ element: el, ...r });
    }
    for (const r of reactiveStyles) {
      scope.styles.push({ element: el, ...r });
    }
    for (const ev of node.events) {
      this.mountEvent(el, ev, scope);
    }
    return el;
  }

  protected mountDropdown(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    name: string,
    before: Element | null,
  ): Element {
    const attributes: Record<string, string | null> = {};
    const reactive: Omit<ReactiveAttr, "element">[] = [];
    const style: Record<string, string | null> = {};
    const reactiveStyles: Omit<ReactiveStyle, "element">[] = [];
    let selected: { propValue?: PropValue; last: string | null; deps: ReactiveDeps } | null = null;
    for (const [prop, propValue] of renderedProps(node)) {
      const { value: resolved, deps } = this.tracked(() =>
        this.resolveShown(propValue, scope.env),
      );
      if (!isAttributeProp(prop)) {
        const val = resolved == null ? null : String(resolved);
        style[prop] = val;
        if (this.isReactiveProp(propValue)) {
          reactiveStyles.push({ prop, propValue, last: val, deps });
        }
        continue;
      }
      const attrVal = this.propToAttr(resolved, BOOLEAN_ATTRIBUTES.has(prop));
      if (prop === "value") {
        selected = {
          ...(this.isReactiveProp(propValue) ? { propValue } : {}),
          last: attrVal,
          deps,
        };
        continue;
      }
      const attribute = toDataAttributeName(prop);
      attributes[attribute] = attrVal;
      if (this.isReactiveProp(propValue)) {
        reactive.push({
          prop: attribute,
          propValue,
          boolean: BOOLEAN_ATTRIBUTES.has(prop),
          last: attrVal,
          deps,
        });
      }
    }
    const el = this.createElement(
      parent,
      {
        type: "select",
        name,
        attributes,
        ...(Object.keys(style).length > 0 ? { style } : {}),
      },
      before,
    );
    for (const r of reactiveStyles) {
      scope.styles.push({ element: el, ...r });
    }
    this.mountChildren(el, node.children, scope, null);
    if (selected) {
      this.updateElement(el, { attributes: { value: selected.last } });
      if (selected.propValue) {
        scope.attrs.push({
          element: el,
          prop: "value",
          propValue: selected.propValue,
          boolean: false,
          last: selected.last,
          deps: selected.deps,
        });
      }
    }
    for (const r of reactive) {
      scope.attrs.push({ element: el, ...r });
    }
    for (const ev of node.events) {
      this.mountEvent(el, ev, scope);
    }
    return el;
  }

  protected mountOption(
    parent: Element,
    node: ElementNode,
    scope: ReactiveScope,
    name: string,
    before: Element | null,
  ): Element {
    const attributes: Record<string, string | null> = {};
    const reactive: Omit<ReactiveAttr, "element">[] = [];
    let hasValue = false;
    for (const [prop, propValue] of renderedProps(node)) {
      if (isReservedAttribute(prop)) {
        continue;
      }
      const boolean = BOOLEAN_ATTRIBUTES.has(prop);
      const { value: resolved, deps } = this.tracked(() =>
        this.resolveShown(propValue, scope.env),
      );
      const attrVal = this.propToAttr(resolved, boolean);
      const attribute = hyphenateName(prop);
      attributes[attribute] = attrVal;
      if (prop === "value") hasValue = true;
      if (this.isReactiveProp(propValue)) {
        reactive.push({ prop: attribute, propValue, boolean, last: attrVal, deps });
      }
    }
    if (!hasValue && node.content) {
      const only = node.content.length === 1 ? node.content[0] : undefined;
      const propValue: PropValue | undefined =
        only && only.kind === "binding"
          ? { kind: "binding", binding: only.binding }
          : this.contentHasBinding(node.content)
            ? { kind: "content", content: node.content }
            : undefined;
      if (propValue) {
        const { value: resolved, deps } = this.tracked(() =>
          this.resolveShown(propValue, scope.env),
        );
        const attrVal = this.propToAttr(resolved, false);
        attributes["value"] = attrVal;
        reactive.push({ prop: "value", propValue, boolean: false, last: attrVal, deps });
      } else {
        attributes["value"] = this.resolveContent(node.content, scope.env);
      }
    }
    const el = this.createElement(parent, { type: "option", name, attributes }, before);
    this.mountTextContent(el, node.content, scope);
    for (const r of reactive) {
      scope.attrs.push({ element: el, ...r });
    }
    for (const ev of node.events) {
      this.mountEvent(el, ev, scope);
    }
    return el;
  }

  protected resolveShown(propValue: PropValue, env: ReactiveEnv): unknown {
    const value = this.resolveProp(propValue, env);
    return isStoryRef(value) ? this.textOf(value) : value;
  }

  protected resolveProp(propValue: PropValue, env: ReactiveEnv): unknown {
    if (propValue.kind === "literal") {
      return propValue.value;
    }
    if (propValue.kind === "content") {
      return this.resolveContent(propValue.content, env);
    }
    return this.evalBinding(propValue.binding, env);
  }

  protected isReactiveProp(propValue: PropValue): boolean {
    return propValue.kind === "binding" || propValue.kind === "content";
  }

  protected propToAttr(resolved: unknown, boolean: boolean): string | null {
    if (boolean) {
      return this.isTruthy(resolved) ? "" : null;
    }
    if (resolved == null) {
      return null;
    }
    return typeof resolved === "number" ? this.textOf(resolved) : String(resolved);
  }

  protected markHandler(el: Element): void {
    this.updateElementUncounted(el, { attributes: { [HANDLER_ATTRIBUTE]: "" } });
  }

  protected mountEvent(
    el: Element,
    ev: EventBinding,
    scope: ReactiveScope,
  ): void {
    const handler = ev.handler;
    const callback = (event: Event): void => {
      const eventTable = this.buildEventTable(event);
      if (handler.kind === "ref") {
        this.runHandlerFunction(handler.name, eventTable);
      } else {
        this.evalBinding(handler.binding, {
          ...scope.env,
          event: { kind: "value", value: eventTable } satisfies Argument,
        });
      }
      this.refreshLayouts();
    };
    this._events[ev.event] ??= {};
    this._events[ev.event]![el.id] = callback;
    this.markHandler(el);
    this.enqueueUI(
      ObserveElementMessage.type.notification({
        element: el.id,
        event: ev.event as keyof EventMap,
        stopPropagation: true,
        once: false,
      }),
    );
  }

  protected runHandlerFunction(name: string, event: ValueMap): void {
    const what = `Error running handler \`${name}\``;
    let called: ReturnType<Game["vm"]["callTracked"]>;
    try {
      called = this._game.vm.callTracked(name, [{ kind: "value", value: event }]);
    } catch (e) {
      this.reportRuntimeError(what, e);
      return;
    }
    if (called.ok) {
      this.noteCall(called);
      return;
    }
    const failure = called.failure;
    if (failure.kind === "raised") {
      this.noteCall(failure);
    } else if (failure.kind === "paused") {
      this.reportRuntimeError(what, "the story is paused inside a line");
    }
  }

  protected buildEventTable(event: Event | undefined): ValueMap {
    const payload = (event ?? {}) as {
      value?: unknown;
      checked?: unknown;
      key?: unknown;
      type?: unknown;
    };
    const table: Record<string, boolean | number | string> = {};
    if (payload.value != null) {
      table["value"] =
        typeof payload.value === "number" || typeof payload.value === "boolean"
          ? payload.value
          : String(payload.value);
    }
    if (payload.checked != null) {
      table["checked"] = Boolean(payload.checked);
    }
    if (payload.key != null) {
      table["key"] = String(payload.key);
    }
    if (payload.type != null) {
      table["type"] = String(payload.type);
    }
    return table;
  }

  protected mountTextContent(
    parent: Element,
    content: ContentPart[] | undefined,
    scope: ReactiveScope,
  ): void {
    if (!content || content.length === 0) {
      return;
    }
    const { text, segments: runs, deps } = this.resolveContentTracked(content, scope.env);
    const span = this.createElement(
      parent,
      isPlainRichText(runs)
        ? {
            type: "span",
            content: { text: runs[0]?.text ?? "" },
            style: { display: "inline" },
          }
        : { type: "span", style: { display: "inline" } },
    );
    if (!isPlainRichText(runs)) {
      this.mountRichTextSegments(span, runs);
    }
    if (this.contentHasBinding(content)) {
      scope.texts.push({ element: span, content, last: text, deps });
    }
  }

  protected renderRichText(el: Element, runs: RichTextSegment[]): void {
    for (const child of [...el.children]) {
      this.destroyElement(child);
    }
    if (isPlainRichText(runs)) {
      this.updateElement(el, { content: { text: runs[0]?.text ?? "" } });
      return;
    }
    this.updateElement(el, { content: { text: "" } });
    this.mountRichTextSegments(el, runs);
  }

  protected mountRichTextSegments(parent: Element, runs: RichTextSegment[]): void {
    for (const run of runs) {
      this.createElement(parent, {
        type: run.tag ?? "span",
        ...(run.classes?.length ? { name: run.classes.join(" ") } : {}),
        content: { text: run.text },
        style: { display: "inline", ...(run.style ?? {}) },
      });
    }
  }

  protected resolveContentTracked(
    content: ContentPart[],
    env: ReactiveEnv,
  ): { text: string; segments: RichTextSegment[]; deps: ReactiveDeps } {
    const { value, deps } = this.tracked(() => this.resolveContentSegments(content, env));
    return { ...value, deps };
  }

  protected resolveContentSegments(
    content: ContentPart[],
    env: ReactiveEnv,
  ): { text: string; segments: RichTextSegment[] } {
    const key: (string | { readonly text: StoryTextRef["text"] })[] = [];
    const writer = richTextWriter();
    for (const part of content) {
      if (part.kind === "literal") {
        key.push(part.text);
        writer.write(part.text);
        continue;
      }
      const value = this.evalBinding(part.binding, env);
      if (isStoryTextRef(value)) {
        writer.insert(storyTextSegments(value.text));
        key.push({ text: value.text });
      } else {
        const text = this.textOf(value);
        key.push(text);
        if (text) {
          writer.insert([{ text }]);
        }
      }
    }
    return { text: JSON.stringify(key), segments: writer.finish() };
  }

  protected mountImageContent(
    parent: Element,
    content: ContentPart[] | undefined,
    property: string,
    env: ReactiveEnv,
  ): void {
    const value =
      content && content.length > 0
        ? this.resolveContent(content, env)
        : undefined;
    this.createImage(parent, [value], property);
  }

  protected mountCondRegion(
    parent: Element,
    node: IfNode | MatchNode,
    scope: ReactiveScope,
    before: Element | null,
  ): CondRegion {
    const region: CondRegion = {
      kind: "cond",
      parent,
      node,
      active: -2,
      scope: this.makeScope(scope.env, scope),
      deps: noDeps(),
      siblings: [],
      content: [],
    };
    scope.regions.push(region);
    this.activateBranch(region, before);
    return region;
  }

  protected activateBranch(region: CondRegion, before: Element | null): void {
    const { value: selected, deps } = this.tracked(() =>
      this.selectBranch(region.node, region.scope.env),
    );
    region.deps = deps;
    region.active = selected;
    const children = this.branchChildren(region.node, selected);
    region.content = this.mountChildren(
      region.parent,
      children,
      region.scope,
      before,
      region,
    );
  }

  protected selectBranch(node: IfNode | MatchNode, env: ReactiveEnv): number {
    if (node.kind === "if") {
      for (let i = 0; i < node.branches.length; i += 1) {
        if (this.isTruthy(this.evalBinding(node.branches[i]!.condition, env))) {
          return i;
        }
      }
      return -1;
    }
    const value = this.evalBinding(node.expr, env);
    for (let i = 0; i < node.cases.length; i += 1) {
      if (sameResult(this.evalBinding(node.cases[i]!.value, env), value)) {
        return i;
      }
    }
    return -1;
  }

  protected branchChildren(
    node: IfNode | MatchNode,
    selected: number,
  ): BodyNode[] {
    if (selected < 0) {
      return node.else ?? [];
    }
    return node.kind === "if"
      ? node.branches[selected]!.children
      : node.cases[selected]!.children;
  }

  protected mountForRegion(
    parent: Element,
    node: ForNode,
    scope: ReactiveScope,
    before: Element | null,
  ): ForRegion {
    const region: ForRegion = {
      kind: "for",
      parent,
      node,
      iterations: [],
      siblings: [],
      slots: scope.slots,
      ...(scope.base !== undefined ? { base: scope.base } : {}),
      ...(scope.labels ? { labels: scope.labels } : {}),
    };
    scope.regions.push(region);
    this.populateFor(region, scope.env, before);
    return region;
  }

  protected populateFor(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    before: Element | null,
  ): void {
    const entries = this.forEntries(region.node, parentEnv);
    if (entries.length === 0) {
      this.mountForElse(region, parentEnv, before);
      return;
    }
    const release = this.holdEntries(entries);
    try {
      for (const [entryKey, value] of entries) {
        region.iterations.push(
          this.mountIteration(region, parentEnv, entryKey, value, before),
        );
      }
    } finally {
      release();
    }
  }

  protected holdEntries(entries: [unknown, unknown][]): () => void {
    const vm = this._game.vm;
    const held = entries.flat().filter(isStoryRef).filter((ref) => vm.holdRef(ref));
    return () => held.forEach((ref) => vm.releaseRef(ref));
  }

  protected mountForElse(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    before: Element | null,
  ): void {
    const elseChildren = region.node.else;
    if (!elseChildren || elseChildren.length === 0) {
      return;
    }
    region.elseScope = this.makeScope(parentEnv, region);
    region.elseContent = this.mountChildren(
      region.parent,
      elseChildren,
      region.elseScope,
      before,
      region,
    );
  }

  protected mountIteration(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    entryKey: unknown,
    value: unknown,
    before: Element | null,
  ): ForIteration {
    const env: ReactiveEnv = { ...parentEnv };
    this.bindLoopVars(region.node.bindings, env, entryKey, value);
    const scope = this.makeScope(env, region);
    const content = this.mountChildren(
      region.parent,
      region.node.children,
      scope,
      before,
      region,
    );
    return {
      key: this.keyForEntry(region.node, entryKey, value),
      scope,
      content,
    };
  }

  protected mountComponent(
    parent: Element,
    node: ElementNode,
    callerScope: ReactiveScope,
    before: Element | null,
  ): ComponentRegion | undefined {
    const comp = this._game.program?.sparkle?.components?.[node.tag] as
      | ComponentNode
      | undefined;
    if (!comp) {
      return undefined;
    }
    const env: ReactiveEnv = {};
    this.applyComponentParams(comp, node, callerScope.env, env);
    const call = this._nodePaths.get(node);
    const scope = this.makeScope(env, {
      slots: this.buildSlotMap(node, callerScope),
      base: callerScope.base !== undefined && call !== undefined ? callBase(callerScope.base, call, comp.name) : undefined,
      labels: callerScope.labels,
    });
    const region: ComponentRegion = {
      kind: "component",
      parent,
      node,
      comp,
      scope,
      content: [],
      siblings: [],
    };
    callerScope.regions.push(region);
    region.content = this.mountChildren(
      parent,
      comp.children,
      scope,
      before,
      region,
    );
    return region;
  }

  protected applyComponentParams(
    comp: ComponentNode,
    node: ElementNode,
    callerEnv: ReactiveEnv,
    env: ReactiveEnv,
  ): void {
    const params = comp.params ?? [];
    for (let i = 0; i < params.length; i += 1) {
      const arg = node.params?.[i];
      this.bindEnv(env, params[i]!, arg ? this.resolveProp(arg, callerEnv) : undefined);
    }
  }

  protected buildSlotMap(node: ElementNode, callerScope: ReactiveScope): SlotMap {
    const map: SlotMap = new Map();
    const defaultChildren: BodyNode[] = [];
    for (const child of node.children) {
      if (child.kind === "fill") {
        map.set(child.name ?? "", {
          children: child.children,
          scope: callerScope,
        });
      } else {
        defaultChildren.push(child);
      }
    }
    if (defaultChildren.length > 0) {
      map.set("", { children: defaultChildren, scope: callerScope });
    }
    return map;
  }

  protected mountSlot(
    parent: Element,
    node: SlotNode,
    scope: ReactiveScope,
    before: Element | null,
  ): SlotRegion {
    const region: SlotRegion = {
      kind: "slot",
      parent,
      content: [],
      siblings: [],
    };
    scope.regions.push(region);
    const slot = scope.slots?.get(node.name ?? "");
    slot?.host?.(region);
    if (slot) {
      region.content = this.mountChildren(
        parent,
        slot.children,
        scope.labels && slot.scope.labels !== scope.labels
          ? { ...slot.scope, labels: scope.labels }
          : slot.scope,
        before,
        region,
      );
    }
    return region;
  }

  protected keyForEntry(
    node: ForNode,
    entryKey: unknown,
    value: unknown,
  ): unknown {
    if (node.bindings.length >= 2) {
      return entryKey;
    }
    return isStoryRef(value) ? refKey(value) : value;
  }

  protected bindLoopVars(
    bindings: string[],
    env: ReactiveEnv,
    key: unknown,
    value: unknown,
  ): void {
    if (bindings.length === 1) {
      this.bindEnv(env, bindings[0]!, value);
    } else if (bindings.length >= 2) {
      this.bindEnv(env, bindings[0]!, key);
      this.bindEnv(env, bindings[1]!, value);
    }
  }

  protected forEntries(
    node: ForNode,
    env: ReactiveEnv,
  ): [unknown, unknown][] {
    if (node.numeric) {
      return this.numericEntries(node.numeric, env);
    }
    if (node.each) {
      return this.iterableEntries(this.evalBinding(node.each, env));
    }
    return [];
  }

  protected numericEntries(
    numeric: NonNullable<ForNode["numeric"]>,
    env: ReactiveEnv,
  ): [unknown, unknown][] {
    const from = Number(this.evalBinding(numeric.from, env));
    const to = Number(this.evalBinding(numeric.to, env));
    const step = numeric.step ? Number(this.evalBinding(numeric.step, env)) : 1;
    const entries: [unknown, unknown][] = [];
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      !Number.isFinite(step) ||
      step === 0
    ) {
      return entries;
    }
    const CAP = 100000;
    if (step > 0) {
      for (let i = from; i <= to && entries.length < CAP; i += step) {
        entries.push([i, i]);
      }
    } else {
      for (let i = from; i >= to && entries.length < CAP; i += step) {
        entries.push([i, i]);
      }
    }
    return entries;
  }

  protected iterableEntries(collection: unknown): [unknown, unknown][] {
    if (!isStoryRef(collection) || collection.kind !== "table") {
      return [];
    }
    return (this._game.vm.entries(collection.table) ?? []).map(
      ({ key, value }) => [String(key), resultOf(value)],
    );
  }

  protected anchorFor(region: ReactiveRegion): Element | null {
    const group = region.siblings;
    const idx = group.findIndex(
      (it) => "region" in it && it.region === region,
    );
    for (let i = idx + 1; i < group.length; i += 1) {
      const live = this.firstLiveElement(group[i]!);
      if (live) {
        return live;
      }
    }
    const owner = region.owner;
    if (!owner) {
      return null;
    }
    if (owner.kind === "for") {
      const idx = owner.iterations.findIndex(
        (it) => it.content === region.siblings,
      );
      if (idx >= 0) {
        for (let i = idx + 1; i < owner.iterations.length; i += 1) {
          const live = this.firstLiveOfGroup(owner.iterations[i]!.content);
          if (live) {
            return live;
          }
        }
        if (owner.elseContent) {
          const live = this.firstLiveOfGroup(owner.elseContent);
          if (live) {
            return live;
          }
        }
      }
    }
    return this.anchorFor(owner);
  }

  protected firstLiveElement(item: ReactiveItem): Element | null {
    if ("el" in item) {
      return item.el;
    }
    const region = item.region;
    if (region.kind !== "for") {
      return this.firstLiveOfGroup(region.content);
    }
    for (const it of region.iterations) {
      const live = this.firstLiveOfGroup(it.content);
      if (live) {
        return live;
      }
    }
    return region.elseContent
      ? this.firstLiveOfGroup(region.elseContent)
      : null;
  }

  protected firstLiveOfGroup(group: ReactiveGroup): Element | null {
    for (const it of group) {
      const live = this.firstLiveElement(it);
      if (live) {
        return live;
      }
    }
    return null;
  }

  protected collectNodes(group: ReactiveGroup): Element[] {
    const out: Element[] = [];
    for (const it of group) {
      if ("el" in it) {
        out.push(it.el);
        continue;
      }
      const region = it.region;
      if (region.kind === "for") {
        for (const iter of region.iterations) {
          out.push(...this.collectNodes(iter.content));
        }
        if (region.elseContent) {
          out.push(...this.collectNodes(region.elseContent));
        }
      } else {
        out.push(...this.collectNodes(region.content));
      }
    }
    return out;
  }

  protected isTruthy(value: unknown): boolean {
    return value != null && value !== false;
  }

  protected contentHasBinding(content: ContentPart[]): boolean {
    return content.some((p) => p.kind === "binding");
  }

  protected resolveContent(content: ContentPart[], env: ReactiveEnv): string {
    let text = "";
    for (const part of content) {
      if (part.kind === "literal") {
        text += part.text;
      } else {
        const value = this.evalBinding(part.binding, env);
        text += this.textOf(value);
      }
    }
    return text;
  }

  protected textOf(value: unknown): string {
    if (value === undefined) {
      return "";
    }
    if (value === null) {
      return "nil";
    }
    if (isStoryTextRef(value)) {
      return shownText(value.text);
    }
    if (typeof value !== "number" && !isStoryRef(value)) {
      return String(value);
    }
    let written: ReturnType<Game["vm"]["textTracked"]>;
    try {
      written = this._game.vm.textTracked(
        typeof value === "number" ? { kind: "value", value } : value,
      );
    } catch (e) {
      this.noteFailedBinding();
      this.reportRuntimeError("Error writing a value as text", e);
      return "";
    }
    if (written.ok) {
      this.noteReads(written.reads);
      this.noteCall(written);
      return written.text;
    }
    this.noteFailedBinding();
    const failure = written.failure;
    if (failure.kind === "raised") {
      this.noteReads(failure.reads);
      this.noteCall(failure);
    } else if (failure.kind === "paused") {
      this.reportRuntimeError("Error writing a value as text", "the story is paused inside a line");
    } else {
      this.reportRuntimeError("Error writing a value as text", "the value is no longer held by the story");
    }
    return "";
  }

  refreshLayouts(): void {
    if (!this._reactive) {
      return;
    }
    if (this._game.context?.system?.simulating) {
      return;
    }
    const changes = depsOf(this._game.vm.takeChanges());
    this._refreshing = true;
    try {
      for (const [screen, frame] of this._mountedScreens) {
        this.refreshScope(frame.scope, changes);
        this.rehostScreenLayouts(screen, frame);
      }
      for (const { scope } of this._mountedLayouts.values()) {
        this.refreshScope(scope, changes);
      }
    } finally {
      this._refreshing = false;
      this._refreshAll = false;
    }
    this.streams.hold();
    this.flushUIBatch();
  }

  protected refreshScope(scope: ReactiveScope, changes: ReactiveDeps): void {
    const envScope = this.scopeHasEnv(scope);
    for (const entry of scope.texts) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { text, segments, deps } = this.resolveContentTracked(
          entry.content,
          scope.env,
        );
        entry.deps = deps;
        if (this._refreshAll || text !== entry.last) {
          entry.last = text;
          this.renderRichText(entry.element, segments);
        }
      }
    }
    for (const entry of scope.attrs) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: resolved, deps } = this.tracked(() =>
          this.resolveShown(entry.propValue, scope.env),
        );
        entry.deps = deps;
        const next = this.propToAttr(resolved, entry.boolean);
        if (this._refreshAll || next !== entry.last) {
          entry.last = next;
          this.relimit(entry.element, entry.prop, next);
          this.updateElement(entry.element, {
            attributes: { [entry.prop]: next },
          });
        }
      }
    }
    for (const entry of scope.styles) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: resolved, deps } = this.tracked(() =>
          this.resolveShown(entry.propValue, scope.env),
        );
        entry.deps = deps;
        const next = resolved == null ? null : String(resolved);
        if (this._refreshAll || next !== entry.last) {
          entry.last = next;
          this.updateElement(entry.element, {
            style: { [entry.prop]: next },
          });
        }
      }
    }
    for (const entry of scope.sliderFills) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: pct, deps } = this.tracked(() =>
          this.computeFillPercentage(
            entry.value,
            entry.min,
            entry.max,
            scope.env,
          ),
        );
        entry.deps = deps;
        if (this._refreshAll || pct !== entry.last) {
          entry.last = pct;
          this.updateElement(entry.element, {
            style: { "--_fill-percentage": pct },
          });
        }
      }
    }
    for (const stream of scope.streams) {
      for (const entry of stream.entries) {
        this.refreshScope(entry.scope, changes);
      }
    }
    for (const cast of scope.casts) {
      for (const [id, view] of cast.views) {
        const edits = this._screenEdits;
        this.refreshScope(view.scope, changes);
        if (this._screenEdits !== edits) {
          this.casts.rewrite(cast, id, view);
        }
      }
    }
    for (const region of scope.regions) {
      if (region.kind === "for") {
        this.refreshForRegion(region, scope.env, changes);
      } else if (region.kind === "component") {
        this.refreshComponentRegion(region, scope.env, changes);
      } else if (region.kind === "slot") {
      } else {
        this.refreshCondRegion(region, changes, envScope);
      }
    }
  }

  protected refreshComponentRegion(
    region: ComponentRegion,
    callerEnv: ReactiveEnv,
    changes: ReactiveDeps,
  ): void {
    this.applyComponentParams(region.comp, region.node, callerEnv, region.scope.env);
    this.refreshScope(region.scope, changes);
  }

  protected refreshCondRegion(
    region: CondRegion,
    changes: ReactiveDeps,
    envScope: boolean,
  ): void {
    if (envScope || this.depsChanged(region.deps, changes)) {
      const { value: next, deps } = this.tracked(() =>
        this.selectBranch(region.node, region.scope.env),
      );
      region.deps = deps;
      if (next !== region.active) {
        this.removeGroup(region.content);
        region.scope = this.makeScope(region.scope.env, region.scope);
        region.active = next;
        region.content = this.mountChildren(
          region.parent,
          this.branchChildren(region.node, next),
          region.scope,
          this.anchorFor(region),
          region,
        );
        this.arriveGroup(region.content);
        return;
      }
    }
    this.refreshScope(region.scope, changes);
  }

  protected refreshForRegion(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    changes: ReactiveDeps,
  ): void {
    const entries = this.forEntries(region.node, parentEnv);

    if (entries.length === 0) {
      for (const it of region.iterations) {
        this.destroyIteration(it);
      }
      region.iterations = [];
      if (region.elseScope) {
        this.refreshScope(region.elseScope, changes);
      } else {
        this.mountForElse(region, parentEnv, this.anchorFor(region));
        this.arriveGroup(region.elseContent ?? []);
      }
      return;
    }

    if (region.elseScope && region.elseContent) {
      this.removeGroup(region.elseContent);
      region.elseScope = undefined;
      region.elseContent = undefined;
    }

    const oldByKey = new Map<unknown, ForIteration[]>();
    for (const it of region.iterations) {
      const q = oldByKey.get(it.key);
      if (q) {
        q.push(it);
      } else {
        oldByKey.set(it.key, [it]);
      }
    }

    const next: ForIteration[] = [];
    const release = this.holdEntries(entries);
    try {
      for (const [entryKey, value] of entries) {
        const key = this.keyForEntry(region.node, entryKey, value);
        const q = oldByKey.get(key);
        const reused = q && q.length > 0 ? q.shift() : undefined;
        if (reused) {
          for (const key of Object.keys(parentEnv)) {
            reused.scope.env[key] = parentEnv[key];
          }
          this.bindLoopVars(
            region.node.bindings,
            reused.scope.env,
            entryKey,
            value,
          );
          this.refreshScope(reused.scope, changes);
          next.push(reused);
        } else {
          const iteration = this.mountIteration(
            region,
            parentEnv,
            entryKey,
            value,
            this.anchorFor(region),
          );
          this.arriveGroup(iteration.content);
          next.push(iteration);
        }
      }
    } finally {
      release();
    }

    for (const q of oldByKey.values()) {
      for (const it of q) {
        this.destroyIteration(it);
      }
    }

    let anchor = this.anchorFor(region);
    for (let i = next.length - 1; i >= 0; i -= 1) {
      const run = this.collectNodes(next[i]!.content);
      for (let j = run.length - 1; j >= 0; j -= 1) {
        this.moveElement(run[j]!, anchor);
        anchor = run[j]!;
      }
    }

    region.iterations = next;
  }

  protected depsChanged(deps: ReactiveDeps, changes: ReactiveDeps): boolean {
    if (this._refreshAll) {
      return true;
    }
    for (const g of deps.globals) {
      if (changes.globals.has(g)) {
        return true;
      }
    }
    for (const t of deps.tables) {
      if (changes.tables.has(t)) {
        return true;
      }
    }
    return false;
  }

  protected scopeHasEnv(scope: ReactiveScope): boolean {
    for (const _ in scope.env) {
      return true;
    }
    return false;
  }

  protected destroyIteration(it: ForIteration): void {
    const retiring = this.removeGroup(it.content);
    if (retiring.length === 0) {
      this.releaseEnv(it.scope.env);
      return;
    }
    let left = retiring.length;
    const destroyed = () => {
      left -= 1;
      if (left === 0) {
        this.releaseEnv(it.scope.env);
      }
    };
    for (const el of retiring) {
      this._onDestroyed.set(el, destroyed);
    }
  }

  protected readonly _onDestroyed = new WeakMap<Element, () => void>();

  protected releaseEnv(env: ReactiveEnv): void {
    const refs = this._envRefs.get(env);
    if (!refs) {
      return;
    }
    this._envRefs.delete(env);
    this._envRefsReleased.unregister(env);
    for (const ref of refs.values()) {
      this._game.vm.releaseRef(ref);
    }
  }

  protected removeGroup(group: ReactiveGroup, swaps = false): Element[] {
    const roots = this.collectNodes(group);
    const retiring = this.moving() && this.styled("hide", roots);
    for (const el of roots) {
      if (retiring) {
        this.retireElement(el, undefined, undefined, [], swaps);
      } else {
        this.destroyElement(el);
      }
    }
    return retiring ? roots : [];
  }

  protected arriveGroup(group: ReactiveGroup): void {
    const roots = this.collectNodes(group);
    if (this.moving() && this.styled("show", roots)) {
      this.arrive(roots);
    }
    this.rewriteRemounted(roots);
  }

  protected rewriteRemounted(roots: Element[]): void {
    if (roots.length === 0 || this.context?.system?.simulating) {
      return;
    }
    const rebuilt = (el: Element) => roots.some((root) => this.isWithin(el, root));
    const replaced = (el: Element) => {
      if (rebuilt(el)) {
        return true;
      }
      const slots = this._slots.get(el);
      if (!slots) {
        return false;
      }
      const now = this.slotsOf(el);
      return now.length !== slots.length || now.some((slot) => !slots.includes(slot));
    };
    for (const [target, planned] of this.textRestorePlan()) {
      const elements = planned.filter(replaced);
      if (elements.length === 0) {
        continue;
      }
      for (const el of elements) {
        this.contentsOf(el).add("text");
      }
      void this.text.restoreOnto(target, elements);
    }
    for (const root of roots) {
      void Promise.all(this.restorePicturesIn(root));
    }
    void Promise.all([
      ...this.restoreProperties((el) => rebuilt(el) && !this.insideStream(el)),
      ...Object.keys(this._state.attributes ?? {}).map((target) =>
        this.attributes.restore(
          target,
          (el) => rebuilt(el) && this.insideStream(el),
          this.streams.entryKeys("attributes", target),
        ),
      ),
    ]);
    this.streams.remounted(replaced, rebuilt, (el) => roots.some((root) => this.isWithin(root, el)));
    this.streams.rewriteHeld(
      (el) => roots.some((root) => this.isWithin(el, root) || this.isWithin(root, el)) || replaced(el),
    );
  }

  protected slotsOf(el: Element): Element[] {
    return el.children.filter(
      (child) =>
        child.children.length === 0 &&
        child.name.split(" ").some((c) => c === "text" || c === "stroke"),
    );
  }


  initLayouts(): void {
    this._contentSlots = new Set();
    for (const structName of Object.keys(this.context?.layout || {})) {
      if (structName && !structName.startsWith("$")) {
        const layout = this.context.layout?.[structName];
        if (layout) {
          this.initLayout(layout);
        }
      }
    }
    const screens = (this.context as Record<string, any>)?.["screen"] ?? {};
    for (const [name, screen] of Object.entries(screens)) {
      if (name && !name.startsWith("$") && screen) {
        this.initLayout(screen as Record<string, any>);
      }
    }
    this._clearOnContinue = new Set();
    this._clearPaths = new Map();
    this._unmarkedKeys = new Set();
    this._markedPathsOf = new Map();
    this._fullyMarkedOf = new Map();
    this._clearKeysByWord = undefined;
    this._unmarkedKeysByWord = undefined;
    this._allMarkedPaths = undefined;
    this._slotPaths = new Set();
    this._ownPaths = { text: new Set(), image: new Set() };
    this._roots = new Map();
    const sparkle = this._game.program?.sparkle;
    const components = sparkle?.components ?? {};
    this._placesOf = new Map();
    this._placeTrees = undefined;
    const collect = (kind: string, name: string, nodes: readonly BodyNode[] | undefined) => {
      const root = `${kind}:${name}@${hashText(bodyShape(nodes, components))}`;
      this._roots.set(`${kind}:${name}`, root);
      this.collectMarks(nodes, root, "", []);
    };
    for (const [name, layout] of Object.entries(sparkle?.layouts ?? {})) {
      if (layout) {
        collect("layout", name, layout.children);
      }
    }
    for (const [name, screen] of Object.entries(sparkle?.screens ?? {})) {
      if (screen) {
        collect("screen", name, screen.children);
      }
    }
  }

  protected collectMarks(
    nodes: readonly BodyNode[] | undefined,
    base: string,
    path: string,
    calls: readonly string[],
  ): void {
    const components = this._game.program?.sparkle?.components ?? {};
    (nodes ?? []).forEach((node, index) => {
      const here = `${path}/${index}`;
      if (node.kind === "element") {
        if (isTemplated(node)) {
          return;
        }
        this._nodePaths.set(node, here);
        const comp = components[node.tag];
        if (comp) {
          if (!calls.includes(comp.name)) {
            this.collectMarks(
              comp.children,
              callBase(base, here, comp.name),
              "",
              [...calls, comp.name],
            );
          }
        } else {
          const name = [node.tag, ...node.classes].join(" ");
          if (node.children.some(isEmptyContent)) {
            this._slotPaths.add(`${base}${here}`);
          }
          for (const kind of ["text", "image"] as const) {
            if (ownsContent(kind, node.children, components)) {
              this._ownPaths[kind].add(`${base}${here}`);
            }
          }
          if (marksClear(node)) {
            this._clearOnContinue.add(name);
            this._clearPaths.set(name, [...(this._clearPaths.get(name) ?? []), `${base}${here}`]);
          } else if (!limitsLine(node)) {
            this._unmarkedKeys.add(name);
          }
        }
      }
      for (const [suffix, children] of bodyChildLists(node)) {
        this.collectMarks(children, base, `${here}${suffix}`, calls);
      }
    });
  }

  protected elementPlaces(
    nodes: readonly BodyNode[] | undefined,
    base: string | undefined,
    path: string,
    calls: readonly string[],
    certain: boolean,
  ): ElementPlace[] {
    const components = this._game.program?.sparkle?.components ?? {};
    return (nodes ?? []).flatMap((node, index): ElementPlace[] => {
      const here = `${path}/${index}`;
      const inside = (known: boolean) =>
        bodyChildLists(node).flatMap(([suffix, children]) =>
          this.elementPlaces(children, base, `${here}${suffix}`, calls, known),
        );
      if (node.kind === "slot") {
        return calls.length === 0 ? [{ certain, children: [] }] : [];
      }
      if (node.kind !== "element") {
        return inside(false);
      }
      if (isTemplated(node)) {
        return this.elementPlaces(node.templates, undefined, "", calls, false);
      }
      const comp = components[node.tag];
      if (comp) {
        const fills = inside(false);
        return calls.includes(comp.name)
          ? fills
          : [
              ...this.elementPlaces(
                comp.children,
                base === undefined ? undefined : callBase(base, here, comp.name),
                "",
                [...calls, comp.name],
                certain && fills.length === 0,
              ),
              ...fills,
            ];
      }
      return [
        {
          name: [node.tag, ...node.classes].join(" "),
          ...(base === undefined ? {} : { path: `${base}${here}` }),
          certain,
          children: inside(certain),
        },
      ];
    });
  }

  initLayout(layout: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(layout)) {
      if (key.startsWith("$") || !isStruct(value) || ["stream", "cast"].includes(key.split(" ")[0]!)) {
        continue;
      }
      if (
        Object.entries(value).some(
          ([child, content]) =>
            !child.startsWith("$") &&
            child.split(" ").some((word) => CONTENT_TAGS.has(word)) &&
            isStruct(content) &&
            Object.keys(content).every((k) => k.startsWith("$")),
        )
      ) {
        this._contentSlots.add(key);
      }
      this.initLayout(value);
    }
  }

  loadTheme(variables: Record<string, string>): void {
    const breakpoints = this.context?.config?.ui?.breakpoints;
    const scale_with_screen_size = this.scaleWithScreenSizeSetting();
    const reference_resolution = this.referenceResolutionSetting();
    const screen_match_mode = this.screenMatchModeSetting();
    const match = this.screenMatchSetting();
    const color_scheme = this.colorSchemeSetting();
    if (breakpoints) {
      this.enqueueUI(
        SetThemeMessage.type.request({
          breakpoints,
          scale_with_screen_size,
          reference_resolution,
          screen_match_mode,
          match,
          color_scheme,
          variables: Object.keys(variables),
        }),
      );
    }
  }

  protected scaleWithScreenSizeSetting(): boolean {
    const setting = this.context?.config?.ui?.scale_with_screen_size;
    if (typeof setting === "boolean") {
      return setting;
    }
    if (setting != null && !this._scaleWithScreenSizeReported) {
      this._scaleWithScreenSizeReported = true;
      this._game.log(INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE, "warning");
    }
    return true;
  }

  protected referenceResolutionSetting(): UIReferenceResolution {
    const setting = this.context?.config?.ui?.reference_resolution as
      | { width?: unknown; height?: unknown }
      | undefined;
    const rawWidth = setting && typeof setting === "object" ? setting.width : undefined;
    const rawHeight = setting && typeof setting === "object" ? setting.height : undefined;
    const validWidth =
      typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0;
    const validHeight =
      typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0;
    const invalid =
      setting != null &&
      (typeof setting !== "object" ||
        (rawWidth != null && !validWidth) ||
        (rawHeight != null && !validHeight));
    if (invalid && !this._referenceResolutionReported) {
      this._referenceResolutionReported = true;
      this._game.log(INVALID_REFERENCE_RESOLUTION_MESSAGE, "warning");
    }
    return {
      width: validWidth ? rawWidth : 1920,
      height: validHeight ? rawHeight : 1080,
    };
  }

  protected screenMatchModeSetting(): ScreenMatchMode {
    const setting = this.context?.config?.ui?.screen_match_mode;
    const known = SCREEN_MATCH_MODES.find((m) => m === setting);
    if (known) {
      return known;
    }
    if (setting != null && !this._screenMatchModeReported) {
      this._screenMatchModeReported = true;
      this._game.log(UNKNOWN_SCREEN_MATCH_MODE_MESSAGE, "warning");
    }
    return "match";
  }

  protected screenMatchSetting(): number {
    const setting = this.context?.config?.ui?.match;
    if (typeof setting === "number" && Number.isFinite(setting)) {
      if (setting >= 0 && setting <= 1) {
        return setting;
      }
      if (!this._screenMatchReported) {
        this._screenMatchReported = true;
        this._game.log(INVALID_SCREEN_MATCH_MESSAGE, "warning");
      }
      return Math.min(1, Math.max(0, setting));
    }
    if (setting != null && !this._screenMatchReported) {
      this._screenMatchReported = true;
      this._game.log(INVALID_SCREEN_MATCH_MESSAGE, "warning");
    }
    return 1;
  }

  protected colorSchemeSetting(): ColorSchemeSetting {
    const setting = this.context?.config?.ui?.color_scheme;
    const known = COLOR_SCHEME_SETTINGS.find((s) => s === setting);
    if (known) {
      return known;
    }
    if (setting != null && !this._colorSchemeReported) {
      this._colorSchemeReported = true;
      this._game.log(UNKNOWN_COLOR_SCHEME_MESSAGE, "warning");
    }
    return "system";
  }

  hideLayout(...structNames: string[]): void {
    for (const structName of structNames) {
      if (structName) {
        const structEl = this.getLayoutElement(structName);
        if (structEl) {
          this.updateElement(structEl, { attributes: { hidden: "" } });
        }
      }
    }
  }

  showLayout(...structNames: string[]): void {
    for (const structName of structNames) {
      if (structName) {
        const structEl = this.getLayoutElement(structName);
        if (structEl) {
          this.updateElement(structEl, { attributes: { hidden: null } });
        }
      }
    }
  }

  get initialLayoutsOpened(): boolean {
    return this._state.layout !== undefined;
  }

  get displayMode(): StartingDisplayMode {
    return this._state.displayMode ?? "textbox";
  }

  set displayMode(mode: StartingDisplayMode) {
    this._state.displayMode = mode;
  }

  openInitialLayouts(
    names: string[],
    settle: boolean,
    mode: StartingDisplayMode,
    screensClosed: string[],
  ): void {
    this._state.layout ??= [];
    this._state.displayMode = mode;
    if (screensClosed.length > 0) {
      this._state.screensClosed = screensClosed;
    }
    const closed = names.filter(
      (name) =>
        !this.isScreen(name) &&
        (!UIModule.MANAGED_LAYOUTS.has(name) || !this._mountedLayouts.has(name)),
    );
    if (closed.length === 0) {
      return;
    }
    this.composeWait(
      this.applyLayoutInstructions(
        closed.map((name) => ({ control: LayoutVerb.open, name })),
        settle,
      ),
    );
  }

  protected treeHolds(children: unknown, wanted: Set<string>): boolean {
    const components = this._game.program?.sparkle?.components ?? {};
    const expanded = new Set<string>();
    const visit = (value: unknown): boolean => {
      if (Array.isArray(value)) {
        return value.some(visit);
      }
      if (!value || typeof value !== "object") {
        return false;
      }
      const node = value as Record<string, any>;
      if (node["kind"] === "element") {
        const names = [node["tag"], node["name"], ...(node["classes"] ?? [])];
        if (names.some((n) => typeof n === "string" && wanted.has(n))) {
          return true;
        }
        const tag = node["tag"];
        const body = typeof tag === "string" ? components[tag] : undefined;
        if (body && !expanded.has(tag)) {
          expanded.add(tag);
          if (visit(body.children)) {
            return true;
          }
        }
      }
      return Object.values(node).some(
        (v) => v !== null && typeof v === "object" && visit(v),
      );
    };
    return visit(children);
  }

  layoutHoldsLine(layoutName: string, element: string, line: LineLabels): boolean {
    const sparkle = this._game.program?.sparkle;
    return sparkle?.layouts
      ? holdsLine(
          sparkle,
          layoutName,
          element,
          line,
          (node) => this.mountedBranch(layoutName, node),
          (template, key) => this.templateLabel(template, key, () => this.streams.envOf(layoutName, template)),
        )
      : this.layoutHolds(layoutName, [element], true);
  }

  layoutClaimsLine(layoutName: string, element: string, line: LineLabels): boolean {
    return claimsVariantLine(
      this._game.program?.sparkle,
      layoutName,
      element,
      line,
      (node) => this.mountedBranch(layoutName, node),
      (template, key) => this.templateLabel(template, key, () => this.streams.envOf(layoutName, template)),
    );
  }

  protected mountedBranch(layoutName: string, node: IfNode | MatchNode | ForNode): number | undefined {
    const mounted = this._mountedLayouts.get(layoutName);
    if (!mounted) {
      return undefined;
    }
    const screen = mounted.screen ? this._mountedScreens.get(mounted.screen) : undefined;
    const chosen = new Set<number>();
    const visit = (scope: ReactiveScope): void => {
      for (const region of scope.regions) {
        if (region.kind === "cond") {
          if (region.node === node) {
            chosen.add(region.active);
          }
          visit(region.scope);
        } else if (region.kind === "for") {
          if (region.node === node) {
            chosen.add(region.iterations.length > 0 ? 0 : -1);
          }
          region.iterations.forEach((iteration) => visit(iteration.scope));
          if (region.elseScope) {
            visit(region.elseScope);
          }
        } else if (region.kind === "component") {
          visit(region.scope);
        }
      }
      for (const stream of scope.streams) {
        stream.entries.forEach((view) => visit(view.scope));
      }
      for (const cast of scope.casts) {
        cast.views.forEach((view) => visit(view.scope));
      }
    };
    visit(mounted.scope);
    if (screen) {
      visit(screen.scope);
    }
    return chosen.size === 1 ? [...chosen][0] : undefined;
  }

  layoutHolds(
    layoutName: string,
    elements: readonly string[],
    outsideCasts = false,
  ): boolean {
    const wanted = new Set(elements);
    const sparkle = this._game.program?.sparkle;
    if (sparkle?.layouts) {
      return holdsElement(sparkle, layoutName, wanted, outsideCasts);
    }
    const layout = this.context.layout?.[layoutName];
    if (!layout) {
      return false;
    }
    return Object.keys(getAllProperties(layout)).some((path) =>
      path.split(/[.\s]/).some((part) => wanted.has(part)),
    );
  }

  protected resolveLayoutAnimation(
    direction: "enter" | "exit",
    clauses: LayoutClauses,
    instant: boolean,
  ): Animation | undefined {
    return layoutAnimation(this.context as AnimationContext, direction, clauses, instant);
  }

  protected resolveLayoutAnimations(
    direction: "enter" | "exit",
    clauses: LayoutClauses[] | undefined,
    instant: boolean,
    styled = false,
  ): Animation[] {
    return layoutAnimations(this.context as AnimationContext, direction, clauses, instant, styled);
  }

  withEntries(e: { with?: WithInstruction[] }): WithInstruction[] {
    return withEntries(e);
  }

  timedPicture(e: ImageInstruction): boolean {
    return Boolean(e.with?.length || e.after || e.over) || pictureLineEnd(this.context as AnimationContext, e) > 0;
  }

  beatOffset(timed: { afterIsBeatOffset?: true }): { afterIsBeatOffset?: true } {
    return beatOffset(timed);
  }

  withTiming(entry: WithInstruction): Omit<AnimationEvent, "name"> {
    return withTiming(entry);
  }

  protected _premounts = new Map<string, { element: Element; hidden: Element; framed: ScreenFrame | undefined }>();

  premountOpened(events: readonly LayoutInstruction[]): void {
    const sparkle = this._game.program?.sparkle;
    if (!this._reactive || !sparkle?.layouts || this._game.replaying) {
      return;
    }
    for (const event of events) {
      const opens = event.control === LayoutVerb.open || event.control === LayoutVerb.navigate;
      const layout = opens ? sparkle.layouts[event.name] : undefined;
      if (!layout || this._mountedLayouts.has(event.name) || !templatesReadScope(sparkle, event.name)) {
        continue;
      }
      const framed = layout.screen ? this._mountedScreens.get(layout.screen) : undefined;
      const vm = this._game.vm;
      const pending = vm.takeChanges();
      const element = this.constructLayoutFromAst(layout);
      vm.takeChanges();
      vm.restoreChanges(pending);
      this.hideUnwrittenTargets(element);
      const frame = layout.screen ? this._mountedScreens.get(layout.screen) : undefined;
      const hidden = frame && frame !== framed ? frame.element : element;
      this.updateElement(hidden, { style: { visibility: "hidden" } });
      this._premounts.set(event.name, { element, hidden, framed });
    }
  }

  protected layoutShown(name: string): boolean {
    return this._mountedLayouts.has(name) && !this._premounts.has(name);
  }

  protected releasePremount(
    premount: { element: Element; hidden: Element; framed: ScreenFrame | undefined } | undefined,
    screen: string | undefined,
  ): void {
    if (
      premount &&
      screen &&
      premount.hidden !== premount.element &&
      this._mountedScreens.get(screen)?.element === premount.hidden &&
      !this._leavingRoots.has(premount.hidden)
    ) {
      this.updateElement(premount.hidden, { style: { visibility: null } });
    }
  }

  protected takePremount(name: string): { element: Element; hidden: Element; framed: ScreenFrame | undefined } | undefined {
    const premount = this._premounts.get(name);
    this._premounts.delete(name);
    return premount && this._mountedLayouts.get(name)?.element === premount.element ? premount : undefined;
  }

  async openLayout(
    name: string,
    clauses?: LayoutClauses[],
    instant = false,
    routed = false,
    parts: { element: Element; animations: Animation[] }[] = [],
  ): Promise<void> {
    if (!this._reactive) {
      this.showLayout(name);
      return;
    }
    if (!name) {
      return;
    }
    if (
      name === "loading" &&
      (this.context.system.previewing || this.context.system.simulating)
    ) {
      return;
    }
    const premount = this.takePremount(name);
    if (!premount && this._mountedLayouts.has(name)) {
      return;
    }
    const layouts = this._game.program?.sparkle?.layouts;
    const layout = layouts?.[name];
    if (!layout) {
      return;
    }
    const fonts = this._game.module.assets?.prepareLayout(name);
    let mounted: (() => void) | undefined;
    if (fonts) {
      const epoch = this._game.connection.epoch;
      let cancel = () => {};
      const cancelledOpen = new Promise<void>((resolve) => {
        cancel = resolve;
      });
      const pendingOpen = { cancelled: false, cancel };
      const opens = this._pendingOpens.get(name) ?? new Set();
      opens.add(pendingOpen);
      this._pendingOpens.set(name, opens);
      const mount = new Promise<void>((resolve) => {
        mounted = () => {
          this._mountOwners.delete(mount);
          opens.delete(pendingOpen);
          if (opens.size === 0 && this._pendingOpens.get(name) === opens) {
            this._pendingOpens.delete(name);
          }
          this.notifyRealization();
          resolve();
        };
      });
      if (this._compose) {
        this._mountOwners.set(mount, this._compose);
      }
      this.notifyRealization();
      try {
        await Promise.race([fonts, cancelledOpen]);
      } catch (error) {
        mounted?.();
        throw error;
      }
      if (
        pendingOpen.cancelled ||
        this.superseded(epoch) ||
        (this._mountedLayouts.has(name) && this._mountedLayouts.get(name)?.element !== premount?.element) ||
        (name === "loading" && !this._loading)
      ) {
        mounted?.();
        this.releasePremount(premount, layout.screen);
        if (
          pendingOpen.cancelled &&
          !this._mountedLayouts.has(name) &&
          !this._pendingOpens.get(name)?.size
        ) {
          this._game.module.assets?.releaseLayout(name);
        }
        if (layout.screen) {
          this.releaseIdleScreen(layout.screen);
        }
        return;
      }
    }
    let element: Element;
    const framed = premount
      ? premount.framed
      : layout.screen
        ? this._mountedScreens.get(layout.screen)
        : undefined;
    const edits = this._screenEdits;
    try {
      if (premount) {
        element = premount.element;
        this.updateElementUncounted(premount.hidden, { style: { visibility: null } });
        this.hideUnwrittenTargets(element);
      } else {
        const vm = this._game.vm;
        const pending = vm.takeChanges();
        element = this.constructLayoutFromAst(layout);
        vm.takeChanges();
        vm.restoreChanges(pending);
        this.hideUnwrittenTargets(element);
      }
      this.notifyMounted(name);
      this.reveal();
    } finally {
      mounted?.();
      if (routed) {
        this._screenEdits = edits;
      }
    }
    const frame = layout.screen
      ? this._mountedScreens.get(layout.screen)
      : undefined;
    if (frame && !premount) {
      this.enterAfterVacate(element, frame.element);
    }
    const arriving = frame && frame !== framed ? frame.element : element;
    const restored = Promise.all([
      ...this.restorePicturesIn(arriving),
      ...this.restoreTextsIn(arriving),
    ]);
    const styled =
      layoutArrivesByStyle("enter", clauses, this.looksOf({ layout: layout.name })) && !instant && this.moving();
    const enter = routed
      ? []
      : this.resolveLayoutAnimations("enter", clauses, instant, styled);
    const own = enter.length ? [{ element, animations: enter }] : [];
    const accompanying = instant ? [] : parts;
    const effects = () => [...own, ...accompanying.filter((part) => this.partTargetLive(part.element))];
    if (styled) {
      this.arrive([arriving]);
      if (own.length || accompanying.length) {
        const beat = this.composingBeat();
        if (beat) {
          this.own(beat, {
            phase: "arrive",
            start: () => this.animateElements(effects()),
            finish: () => {},
            settle: () => {},
          });
        } else {
          void this.animateElements(effects());
        }
      }
      await restored;
      return;
    }
    if ((own.length || accompanying.length) && !instant) {
      const beat = this.composingBeat();
      if (beat) {
        this.updateElement(element, { style: { visibility: "hidden" } });
        let started = false;
        this.own(beat, {
          phase: "arrive",
          start: () => {
            started = true;
            this.updateElement(element, { style: { visibility: null } });
            return this.animateElements(effects());
          },
          finish: () => {},
          settle: () => {
            this.updateElement(element, {
              style: { visibility: null },
              ...(started ? { attributes: { [PRESENCE_ATTRIBUTE]: null } } : {}),
            });
          },
        });
        await restored;
        return;
      }
      const entering = this.animateElements(effects());
      if (this._compose) {
        void entering;
        await restored;
        return;
      }
      await entering;
    }
    await restored;
  }

  async closeLayout(
    name: string,
    clauses?: LayoutClauses[],
    instant = false,
    routed = false,
  ): Promise<void> {
    if (!this._reactive) {
      this.hideLayout(name);
      return;
    }
    const opens = name ? this._pendingOpens.get(name) : undefined;
    for (const open of opens ?? []) {
      open.cancelled = true;
      open.cancel();
    }
    if (name && this._premounts.has(name)) {
      return;
    }
    const entry = name ? this._mountedLayouts.get(name) : undefined;
    if (!entry) {
      return;
    }
    const frame = entry.screen
      ? this._mountedScreens.get(entry.screen)
      : undefined;
    const leaving =
      frame && !this.screenHeld(entry.screen!, name) ? frame : undefined;
    if (leaving) {
      this._mountedScreens.delete(entry.screen!);
    } else if (entry.slot) {
      entry.slot.content = entry.slot.content.filter(
        (it) => !("el" in it && it.el === entry.element),
      );
    }
    const element = leaving?.element ?? entry.element;
    this._leavingRoots.add(element);
    this._styleImagePlaces = undefined;
    const travel = this.streams.joinBeforeClose(name, instant);
    const styled =
      layoutArrivesByStyle("exit", clauses, this.looksOf({ layout: name })) && !instant && this.moving();
    const exit = routed
      ? []
      : this.resolveLayoutAnimations("exit", clauses, instant, styled);
    const effects = exit.length ? [{ element, animations: exit }] : [];
    const traveling = travel ? this.composingBeat() : undefined;
    const vacates =
      frame && !leaving
        ? (traveling ?? (styled || (effects.length && !instant) ? this.composingBeat() : undefined))
        : undefined;
    if (vacates) {
      this._vacating.set(frame!.element, vacates);
    }
    if (travel && traveling) {
      this._mountedLayouts.delete(name);
      let retiring: Retirement | undefined;
      let exited: Promise<unknown> | undefined;
      let closed = false;
      const closeNow = () => {
        if (retiring) {
          this._presence.delete(element);
          this.retire(retiring);
          return;
        }
        if (closed) {
          return;
        }
        closed = true;
        exited ??= Promise.resolve();
        this.flushUIBatch();
        this.destroyElement(element);
        this._game.module.assets?.releaseLayout(name);
        if (frame && !leaving) {
          this.releaseIdleScreen(entry.screen!);
        }
      };
      const exit = (): Promise<unknown> => {
        if (exited) {
          return exited;
        }
        if (!styled && effects.length === 0) {
          if (vacates) {
            exited = Promise.resolve();
          } else {
            closeNow();
          }
          return exited!;
        }
        const retired: Retirement = {
          name,
          held: this.heldNames(element),
          element,
          epoch: this._game.connection.epoch,
          root: this._root,
          pin: this._game.module.assets?.retireLayout(name),
          ...(styled && effects.length ? { holders: new Set<"presence" | "beside">(["presence", "beside"]) } : {}),
        };
        retiring = retired;
        element.remove();
        this._retiring.add(retired);
        exited = Promise.all([
          styled
            ? this.present([element], "hide", () => ({ retiring: retired }), null, traveling).then(() => {
                if (!vacates) {
                  this.retire(retired, "presence");
                }
              })
            : undefined,
          effects.length
            ? this.animateElements(effects).then(() => {
                if (!vacates) {
                  this.retire(retired, "beside");
                }
              })
            : undefined,
        ]);
        return exited;
      };
      this.own(traveling, {
        phase: "leave",
        removes: true,
        start: () => travel.then(exit),
        finish: closeNow,
        settle: closeNow,
      });
      return;
    }
    if (styled) {
      this._mountedLayouts.delete(name);
      this.retireElement(
        element,
        name,
        this._game.module.assets?.retireLayout(name),
        effects,
      );
      return;
    }
    if (effects.length && !instant && this._compose) {
      const retiring: Retirement = {
        name,
        held: this.heldNames(element),
        element,
        epoch: this._game.connection.epoch,
        root: this._root,
        pin: this._game.module.assets?.retireLayout(name),
      };
      this._mountedLayouts.delete(name);
      element.remove();
      this._retiring.add(retiring);
      const beat = this.composingBeat();
      if (beat) {
        this.own(beat, {
          phase: "leave",
          removes: true,
          start: () => this.animateElements(effects),
          finish: () => this.retire(retiring),
          settle: () => this.retire(retiring),
        });
        return;
      }
      void this.animateElements(effects).then(() =>
        this.retire(retiring),
      );
      return;
    }
    if (effects.length && !instant) {
      await this.animateElements(effects);
    }
    this.destroyElement(element);
    this._mountedLayouts.delete(name);
    this._game.module.assets?.releaseLayout(name);
    if (frame && !leaving) {
      this.releaseIdleScreen(entry.screen!);
    }
  }

  protected retire(r: Retirement, holder?: "presence" | "beside"): void {
    if (!this._retiring.has(r)) {
      return;
    }
    if (r.holders && holder) {
      r.holders.delete(holder);
      if (r.holders.size > 0) {
        return;
      }
    }
    if (this.superseded(r.epoch) && r.root !== this._root) {
      this._retiring.delete(r);
    } else {
      this.flushUIBatch();
      this._retiring.delete(r);
      this.destroyElement(r.element, true);
      this.sendRetired();
    }
    if (r.pin) {
      this._game.module.assets?.releaseRetiredLayout(r.pin);
    }
  }

  protected exiting(target: string): boolean {
    if (this._exits.size === 0) {
      return false;
    }
    const elements = new Set(this.findElements(target, true));
    return [...this._exits].some((exit) => exit.elements.some((el) => elements.has(el)));
  }

  protected dropExits(drops: (element: Element) => boolean): void {
    let dropped = false;
    for (const exit of this._exits) {
      const kept = exit.elements.filter((el) => !drops(el));
      if (kept.length === exit.elements.length) {
        continue;
      }
      dropped = true;
      if (kept.length === 0) {
        this._exits.delete(exit);
      } else {
        exit.elements = kept;
      }
    }
    if (dropped && !this._uiBatchScheduled) {
      this._uiBatchScheduled = true;
      queueMicrotask(() => this.flushUIBatch());
    }
  }

  protected endExit(exit: PictureExit): void {
    if (!this._exits.has(exit)) {
      return;
    }
    if (this.superseded(exit.epoch)) {
      this._exits.delete(exit);
      return;
    }
    this.flushUIBatch();
    this._exits.delete(exit);
    this.sendRetired();
  }

  protected sendRetired(): void {
    this.noteShowing(true);
    const messages = this._uiBatch;
    this._uiBatch = [];
    if (messages.length > 0) {
      const batch = this.directBatch(messages);
      if (this._beatRemovals) {
        void this.emit(batch);
      } else {
        this._uiOps += 1;
        void super.emit(batch);
      }
    }
  }

  protected _mountWaiters = new Map<string, Array<() => void>>();

  protected whenMounted(name: string): Promise<void> {
    if (this._mountedLayouts.has(name)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const waiters = this._mountWaiters.get(name) ?? [];
      waiters.push(resolve);
      this._mountWaiters.set(name, waiters);
    });
  }

  protected notifyMounted(name: string): void {
    const waiters = this._mountWaiters.get(name);
    if (!waiters) {
      return;
    }
    this._mountWaiters.delete(name);
    for (const resolve of waiters) {
      resolve();
    }
  }

  protected _loading?: {
    openedAt: number;
    transition?: string;
    opening?: Promise<void>;
  };

  protected _loadingReported?: string;

  protected setLoadingState(
    fields: Partial<{
      active: boolean;
      name: string;
      loaded: number;
      total: number;
      progress: number;
      percent: number;
    }>,
  ): void {
    this.setGameTable("loading", fields);
  }

  protected setGameTable(
    name: "loading" | "ending",
    fields: Record<string, boolean | string | number | undefined>,
  ): void {
    const vm = this._game.vm;
    if (!vm) {
      return;
    }
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && !vm.setHostField(["game", name, key], value).ok) {
        return;
      }
    }
  }

  openEnding(): void {
    this.setGameTable("ending", { active: true });
    this.refreshLayouts();
    const transition = this.context.config?.ui?.ending_transition;
    this.openLayout(
      "ending",
      transition ? [{ using: transition }] : undefined,
      Boolean(this.context.system.previewing) || !this.context.system.transitions,
    ).catch((e) => {
      this.reportRuntimeError("Could not open the ending layout", e);
    });
  }

  beginLoading(transition?: string, scene?: string): void {
    if (this.context.system.previewing || this.context.system.simulating) {
      return;
    }
    const resolved =
      transition ?? this._game.module.assets?.config.loading_transition;
    this._loading = {
      openedAt: this.context.system.now(),
      transition: resolved,
    };
    this._loadingReported = undefined;
    this.setLoadingState({
      active: true,
      name: scene ?? "",
      loaded: 0,
      total: 0,
      progress: 0,
      percent: 0,
    });
    this.refreshLayouts();
    if (!this._mountedLayouts.has("loading")) {
      this._loading.opening = this.openLayout(
        "loading",
        resolved ? [{ using: resolved }] : undefined,
        !this.context.system.transitions,
      ).catch((e) => {
        this.reportRuntimeError("Could not open the loading layout", e);
      });
    }
  }

  updateLoading(progress: { loaded: number; total: number }): void {
    if (!this._loading && !this._mountedLayouts.has("loading")) {
      return;
    }
    const reported = `${progress.loaded}/${progress.total}`;
    if (this._loadingReported === reported) {
      return;
    }
    this._loadingReported = reported;
    const ratio =
      progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0;
    this.setLoadingState({
      loaded: progress.loaded,
      total: progress.total,
      progress: Math.round(ratio * 100) / 100,
      percent: Math.round(ratio * 100),
    });
    this.refreshLayouts();
  }

  async endLoading(): Promise<void> {
    const loading = this._loading;
    this._loading = undefined;
    if (!loading) {
      return;
    }
    if (loading.opening && !this._mountedLayouts.has("loading")) {
      await Promise.race([loading.opening, this.whenMounted("loading")]);
    }
    this.setLoadingState(
      this._loadingReported === undefined
        ? { active: false, progress: 1, percent: 100 }
        : { active: false },
    );
    this._loadingReported = undefined;
    this.refreshLayouts();
    const minSeconds = this._game.module.assets?.config.loading_min ?? 0;
    const elapsedMs = this.context.system.now() - loading.openedAt;
    const waitMs = Math.max(0, minSeconds * 1000 - elapsedMs);
    if (waitMs > 0) {
      await new Promise<void>((resolve) =>
        this.context.system.setTimeout(resolve, waitMs),
      );
    }
    await this.closeLayout(
      "loading",
      loading.transition ? [{ using: loading.transition }] : undefined,
      !this.context.system.transitions,
    );
  }

  runCutscene(cutscene: CutsceneInstruction & { playId?: number }): number {
    const id = this.nextTriggerId();
    const src = this.getVideoSrcByName(cutscene.name);
    if (!src) {
      this.enableTrigger(id);
      return id;
    }
    const system = this.context.system;
    const previewing = system.previewing != null && system.previewing !== false;
    if (!previewing && this.context.config?.movie?.stop_music !== false) {
      this._game.module.audio.stopChannel(
        "music",
        undefined,
        CUTSCENE_MUSIC_FADE,
      );
    }
    if (system.simulating) {
      this.enableTrigger(id);
      return id;
    }
    const still = this.showsMovieStill();
    const params: PlayCutsceneParams = {
      src,
      loop: Boolean(cutscene.loop),
      muted: Boolean(cutscene.mute),
      ...this.getMovieMixer(),
      ...(cutscene.playId != null ? { playId: cutscene.playId } : {}),
    };
    if (cutscene.using) {
      params.with = cutscene.using;
      if (!still) {
        const clauses = { using: cutscene.using };
        const enter = this.resolveLayoutAnimation("enter", clauses, false);
        const exit = this.resolveLayoutAnimation("exit", clauses, false);
        if (enter) {
          params.enter = enter;
        }
        if (exit) {
          params.exit = exit;
        }
      }
    }
    if (still) {
      params.preview = true;
    }
    void this.emitSettled(PlayCutsceneMessage.type.request(params)).then(() =>
      this.enableTrigger(id),
    );
    return id;
  }

  skipCutscene(): void {
    if (this.context.system.simulating) {
      return;
    }
    this.emit(SkipCutsceneMessage.type.notification({}));
  }

  async navigateScreen(
    name: string,
    screen?: string,
    clauses?: LayoutClauses[],
    instant = false,
    parts: { element: Element; animations: Animation[] }[] = [],
  ): Promise<void> {
    if (!this._reactive) {
      if (name) {
        this.showLayout(name);
      }
      return;
    }
    if (!name) {
      return;
    }
    const { toClose, pending } = this.navigateTargets(name, screen);
    const held = this._game.program?.sparkle?.layouts?.[name]?.screen;
    await this.holdingScreens(held ? [held] : [], () =>
      Promise.all([
        ...[...toClose, ...pending].map((n) =>
          this.closeLayout(n, clauses, instant),
        ),
        this.openLayout(name, clauses, instant, false, parts),
      ]),
    );
  }

  protected navigateTargets(name: string, screen?: string): { toClose: string[]; pending: string[] } {
    const toClose = [...this._mountedLayouts.entries()]
      .filter(
        ([n, entry]) =>
          n !== name &&
          this.layoutShown(n) &&
          !UIModule.MANAGED_LAYOUTS.has(n) &&
          (screen ? entry.screen === screen : true),
      )
      .map(([n]) => n);
    const layouts = this._game.program?.sparkle?.layouts;
    const pending = [...this._pendingOpens.keys()].filter(
      (n) =>
        n !== name &&
        !UIModule.MANAGED_LAYOUTS.has(n) &&
        !toClose.includes(n) &&
        (screen ? layouts?.[n]?.screen === screen : true),
    );
    return { toClose, pending };
  }

  protected screenTargets(screen: string): string[] {
    const layouts = this._game.program?.sparkle?.layouts;
    return [
      ...[...this._mountedLayouts]
        .filter(([name, entry]) => entry.screen === screen && this.layoutShown(name))
        .map(([name]) => name),
      ...[...this._pendingOpens.keys()].filter((name) => layouts?.[name]?.screen === screen),
    ];
  }

  protected insideScreenFrame(element: Element): boolean {
    const frames = new Set([...this._mountedScreens.values()].map((frame) => frame.element));
    for (let node: Element | null | undefined = element; node; node = node.parent) {
      if (frames.has(node)) {
        return true;
      }
    }
    return false;
  }

  protected partTargetLive(element: Element): boolean {
    if (!this.attached(element)) {
      return false;
    }
    for (let node: Element | null | undefined = element; node; node = node.parent) {
      if (this._leavingRoots.has(node)) {
        return false;
      }
    }
    return true;
  }

  isScreen(name: string): boolean {
    const sparkle = this._game.program?.sparkle;
    return Boolean(name && sparkle?.screens?.[name] && !sparkle.layouts?.[name]);
  }

  protected nextLayoutState(
    state: OpenLayout[] | undefined,
    e: LayoutInstruction,
  ): OpenLayout[] | undefined {
    const layouts = this._game.program?.sparkle?.layouts;
    const recordOpen = (list: OpenLayout[] | undefined, name: string, auto?: true) => {
      if (!name || UIModule.MANAGED_LAYOUTS.has(name) || !layouts?.[name]) {
        return list;
      }
      const open = list?.find((s) => s.name === name);
      if (open) {
        return open.auto && !auto
          ? list!.map((s) => (s === open ? { name: s.name, ...(s.screen ? { screen: s.screen } : {}) } : s))
          : list;
      }
      const screen = layouts[name]?.screen;
      return [...(list ?? []), { name, ...(screen ? { screen } : {}), ...(auto ? { auto } : {}) }];
    };
    switch (e.control) {
      case LayoutVerb.clear:
        return state;
      case LayoutVerb.close:
        return this.isScreen(e.name)
          ? state?.filter((s) => s.screen !== e.name)
          : state?.filter((s) => s.name !== e.name);
      case LayoutVerb.navigate:
        if (!e.name) {
          return state;
        }
        return recordOpen(
          state?.filter((s) =>
            e.screen ? s.screen !== e.screen || s.name === e.name : s.name === e.name,
          ),
          e.name,
        );
      case LayoutVerb.open:
        return recordOpen(state, e.name, e.auto);
      default:
        this.reportUnknownLayoutVerb(e.control);
        return state;
    }
  }

  protected nextScreensClosed(closed: string[] | undefined, e: LayoutInstruction): string[] | undefined {
    const name = e.control === LayoutVerb.navigate ? e.screen : e.name;
    if (!name || !this.isScreen(name)) {
      return closed;
    }
    if (e.control === LayoutVerb.close) {
      return closed?.includes(name) ? closed : [...(closed ?? []), name];
    }
    if (e.control === LayoutVerb.open || e.control === LayoutVerb.navigate) {
      return closed?.filter((screen) => screen !== name);
    }
    return closed;
  }

  screensClosedAfter(instructions: LayoutInstruction[]): string[] {
    let closed = this._state.screensClosed;
    for (const e of instructions) {
      closed = this.nextScreensClosed(closed, e);
    }
    return closed ?? [];
  }

  autoLayoutsAfter(instructions: LayoutInstruction[]): string[] {
    let state = this._state.layout;
    for (const e of instructions) {
      state = this.nextLayoutState(state, e);
    }
    return (state ?? []).filter((s) => s.auto).map((s) => s.name);
  }

  protected reportUnknownLayoutVerb(verb: never): void {
    const name = String(verb);
    if (this._unknownLayoutVerbs.has(name)) {
      return;
    }
    this._unknownLayoutVerbs.add(name);
    const code = (word: string) => "`" + word + "`";
    this._game.log(
      `${code(name)} is not a layout command, so it was skipped; the layout commands are ${LAYOUT_VERBS.map(code).join(", ")}.`,
      "warning",
    );
  }

  protected saveLayoutState(e: LayoutInstruction): void {
    const next = this.nextLayoutState(this._state.layout, e);
    if (next) {
      this._state.layout = next;
    }
    const closed = this.nextScreensClosed(this._state.screensClosed, e);
    if (closed?.length) {
      this._state.screensClosed = closed;
    } else {
      delete this._state.screensClosed;
    }
  }

  protected _layoutsAfterBeat: readonly OpenLayout[] | undefined;

  forgetClosedLayouts(runs: readonly (readonly LayoutInstruction[])[], restored = false): void {
    if (!this._game.program?.sparkle?.layouts) {
      return;
    }
    const before = this._state.layout ?? [];
    const screensOf = (layouts: readonly OpenLayout[]) => new Set(layouts.flatMap(({ screen }) => screen ?? []));
    const screensBefore = screensOf(before);
    const screensKept = new Set(screensBefore);
    const opened = new Set<string>();
    let after = before;
    let reached = before;
    const keepScreens = () => {
      const held = screensOf(after);
      for (const screen of screensKept) {
        if (!held.has(screen)) {
          screensKept.delete(screen);
        }
      }
    };
    for (const run of runs) {
      for (const event of run) {
        if (!isLayoutVerb(event.control)) {
          continue;
        }
        reached = this.nextLayoutState(reached, event) ?? [];
        if (restored && event.auto) {
          continue;
        }
        const navigates = event.control === LayoutVerb.navigate;
        if (navigates) {
          keepScreens();
        }
        const next = this.nextLayoutState(after, event) ?? [];
        for (const { name } of next) {
          if (!after.some((open) => open.name === name)) {
            opened.add(name);
          }
        }
        after = next;
        if (navigates) {
          keepScreens();
        }
      }
      keepScreens();
    }
    this._layoutsAfterBeat = reached;
    const standing = new Set(["layout:main"]);
    const fresh = new Set<string>();
    for (const { name, screen } of after) {
      (opened.has(name) ? fresh : standing).add(`layout:${name}`);
      if (screen) {
        (screensKept.has(screen) ? standing : fresh).add(`screen:${screen}`);
      }
    }
    const closed = new Set(
      [
        ...before.map(({ name }) => `layout:${name}`),
        ...[...screensBefore].map((screen) => `screen:${screen}`),
      ].filter((root) => !standing.has(root)),
    );
    const changed = new Set(
      [
        ...closed,
        ...[...opened].map((name) => `layout:${name}`),
        ...fresh,
      ].filter((root) => !standing.has(root)),
    );
    if (changed.size === 0) {
      return;
    }
    const leaving = (targets: readonly string[], forgotten: ReadonlySet<string>) =>
      this.leavingContent(targets, { before, after, standing, changed: forgotten, fresh });
    const allTexts = [
      ...new Set([
        ...Object.keys(this._state.text ?? {}),
        ...Object.keys(this._state.lineText ?? {}),
      ]),
    ];
    const writtenTexts = this._state.writtenTexts;
    const writtenKeys = writtenTexts
      ? allTexts.filter((target) => ownEntry(writtenTexts, target))
      : [];
    const otherKeys = writtenTexts
      ? allTexts.filter((target) => !ownEntry(writtenTexts, target))
      : allTexts;
    const writtenLeaving = leaving(writtenKeys, closed);
    const otherLeaving = leaving(otherKeys, changed);
    const gone = [...writtenLeaving.gone, ...otherLeaving.gone];
    const emptied = [...writtenLeaving.emptied, ...otherLeaving.emptied];
    if (gone.length > 0) {
      void this.text.change("layout close", gone);
    }
    if (emptied.length > 0) {
      void this.text.change("layout open", emptied);
    }
    const held = Object.entries(this._state.styleImageNames ?? {}).flatMap(([name, { holds }]) =>
      Object.keys(holds).map((index) => (index === "*" ? name : `${name}#${index}`)),
    );
    const pictures = leaving(
      [...new Set([...Object.keys(this._state.image ?? {}), ...held])],
      changed,
    );
    this.image.forget(pictures.gone, pictures.emptied);
    this.forgetStyleImagesIn(changed);
  }

  protected leavingContent(
    targets: readonly string[],
    beat: {
      before: readonly OpenLayout[];
      after: readonly OpenLayout[];
      standing: ReadonlySet<string>;
      changed: ReadonlySet<string>;
      fresh: ReadonlySet<string>;
    },
  ): { gone: string[]; emptied: string[] } {
    const gone: string[] = [];
    const emptied: string[] = [];
    for (const target of targets) {
      const places = [...this.contentPlaces(target)];
      const covers = (roots: ReadonlySet<string>) => places.some(([root]) => roots.has(root));
      const held = target.includes("#") ? this.indexedPlace(target, beat.before) : undefined;
      if (held !== undefined) {
        const stays =
          held !== null &&
          places.some(([root, paths]) => beat.standing.has(root) && paths.includes(held)) &&
          this.indexedPlace(target, beat.after) === held;
        if (!stays && covers(beat.changed)) {
          gone.push(target);
        }
      } else if (covers(beat.standing)) {
        emptied.push(...places.flatMap(([root, paths]) => (beat.fresh.has(root) ? paths : [])));
      } else if (covers(beat.changed)) {
        gone.push(target);
      }
    }
    return { gone, emptied };
  }

  protected forgetStyleImagesIn(changed: ReadonlySet<string>): void {
    const records = this._state.styleImage;
    if (!records) {
      return;
    }
    const simulating = this.context?.system?.simulating;
    const leaving = [...changed].flatMap((root) => this._roots.get(root) ?? []);
    for (const [id, record] of Object.entries(records)) {
      const at = record.at;
      if (at === undefined || !leaving.some((root) => at.startsWith(`${root}/`))) {
        continue;
      }
      if (simulating || !this.findElementById(id)) {
        delete records[id];
      } else {
        delete record.at;
      }
    }
  }

  openedLayoutsAfter(instructions: LayoutInstruction[]): string[] {
    let state = this._state.layout;
    for (const e of instructions) {
      state = this.nextLayoutState(state, e);
    }
    return ["main", ...(state ?? []).map((s) => s.name)];
  }

  whenLayoutsSettled(): Promise<void> | null {
    if (this._layoutWork.size === 0) {
      return null;
    }
    return Promise.allSettled([...this._layoutWork]).then(() => undefined);
  }

  beginPresentation(): number {
    this._presentation += 1;
    return this._presentation;
  }

  isCurrentPresentation(presentation: number): boolean {
    return this._presentation === presentation;
  }

  applyLayoutInstructions(
    instructions: LayoutInstruction[],
    instant: boolean,
  ): Promise<void> {
    const work = this.runLayoutInstructions(instructions, instant);
    this._layoutWork.add(work);
    const settled = () => {
      this._layoutWork.delete(work);
    };
    work.then(settled, settled);
    return work;
  }

  protected async runLayoutInstructions(
    layout: LayoutInstruction[],
    instant: boolean,
  ): Promise<void> {
    const instructions = layout.filter((e) => {
      if (!isLayoutVerb(e.control)) {
        this.reportUnknownLayoutVerb(e.control as never);
        return false;
      }
      return e.control !== LayoutVerb.clear;
    });
    for (const e of instructions) {
      this.saveLayoutState(e);
    }
    const open = this._state.layout ?? [];
    if (
      this._layoutsAfterBeat?.length === open.length &&
      this._layoutsAfterBeat.every(({ name }, index) => open[index]?.name === name)
    ) {
      this._layoutsAfterBeat = undefined;
    }
    this.pruneLineText();
    if (this._game.replaying) {
      return;
    }
    if (instructions.some((e) => !e.auto)) {
      this._screenEdits += 1;
    }
    const run = (e: LayoutInstruction): Promise<void> => {
      if (!e.auto) {
        return runOwn(e);
      }
      const edits = this._screenEdits;
      const done = runOwn(e);
      this._screenEdits = edits;
      return done;
    };
    const runOwn = (e: LayoutInstruction): Promise<void> => {
      const entries = this.withEntries(e);
      const clauses: LayoutClauses[] = [
        { ...(e.using ? { using: e.using } : {}), after: e.after, ...this.beatOffset(e), over: e.over, ease: e.ease },
        ...entries.map((entry) => ({ with: entry.name, ...this.withTiming(entry) })),
      ];
      const { parts, ridesArrival } =
        e.control === LayoutVerb.clear
          ? { parts: [], ridesArrival: false }
          : this.transitionPartEffects(e, clauses, instant);
      if (!ridesArrival) {
        this.playTransitionParts(parts);
      }
      return runVerb(e, clauses, ridesArrival ? parts : []);
    };
    const runVerb = (
      e: LayoutInstruction,
      clauses: LayoutClauses[],
      parts: { element: Element; animations: Animation[] }[],
    ): Promise<void> => {
      switch (e.control) {
        case LayoutVerb.open:
          return this.openLayout(e.name, clauses, instant, Boolean(e.auto), parts);
        case LayoutVerb.close:
          return this.isScreen(e.name)
            ? this.closeScreen(e.name, clauses, instant)
            : this.closeLayout(e.name, clauses, instant, Boolean(e.auto));
        case LayoutVerb.navigate:
          return this.navigateScreen(e.name, e.screen, clauses, instant, parts);
        case LayoutVerb.clear:
          return Promise.resolve();
        default:
          this.reportUnknownLayoutVerb(e.control);
          return Promise.resolve();
      }
    };
    const layouts = this._game.program?.sparkle?.layouts;
    const opened = (events: LayoutInstruction[]): string[] => [
      ...new Set(
        events.flatMap((e) => {
          const screen = e.control === LayoutVerb.open ? layouts?.[e.name]?.screen : undefined;
          return screen ? [screen] : [];
        }),
      ),
    ];
    const epoch = this._game.connection.epoch;
    const segments: LayoutInstruction[][] = [[]];
    for (const e of instructions) {
      if (e.control === LayoutVerb.navigate) {
        segments.push([e], []);
      } else {
        segments[segments.length - 1]!.push(e);
      }
    }
    for (const segment of segments) {
      if (this.superseded(epoch)) {
        return;
      }
      if (segment.length === 0) {
        continue;
      }
      if (segment.length === 1 && segment[0]!.control === LayoutVerb.navigate) {
        await run(segment[0]!);
        continue;
      }
      const byLayout = new Map<string, LayoutInstruction[]>();
      for (const e of segment) {
        const key = e.name ?? "";
        const group = byLayout.get(key);
        if (group) {
          group.push(e);
        } else {
          byLayout.set(key, [e]);
        }
      }
      await this.holdingScreens(opened(segment), () =>
        Promise.all(
          [...byLayout.values()].map(async (group) => {
            for (const e of group) {
              if (this.superseded(epoch)) {
                return;
              }
              await run(e);
            }
          }),
        ),
      );
    }
  }

  protected departingLayouts(e: LayoutInstruction): { closing: string[]; changes: boolean } {
    if (e.control === LayoutVerb.close) {
      if (this.isScreen(e.name)) {
        const names = this.screenTargets(e.name);
        return {
          closing: names.filter((name) => this.layoutShown(name)),
          changes: names.some((name) => this.layoutShown(name) || this.openPending(name)),
        };
      }
      return {
        closing: this.layoutShown(e.name) ? [e.name] : [],
        changes: this.layoutShown(e.name) || this.openPending(e.name),
      };
    }
    if (e.control === LayoutVerb.navigate) {
      const { toClose, pending } = this.navigateTargets(e.name, e.screen);
      return {
        closing: toClose,
        changes: toClose.length > 0 || pending.some((name) => this.openPending(name)) || !this.layoutShown(e.name),
      };
    }
    return { closing: [], changes: true };
  }

  protected openPending(name: string): boolean {
    return [...(this._pendingOpens.get(name) ?? [])].some((open) => !open.cancelled);
  }

  protected transitionPartEffects(
    e: LayoutInstruction,
    clauses: LayoutClauses[],
    instant: boolean,
  ): { parts: { element: Element; animations: Animation[] }[]; ridesArrival: boolean } {
    if (instant || !this._reactive) {
      return { parts: [], ridesArrival: false };
    }
    const transitionParts = layoutTransitionParts(this.context as AnimationContext, clauses, instant);
    if (transitionParts.length === 0) {
      return { parts: [], ridesArrival: false };
    }
    const { closing, changes } = this.departingLayouts(e);
    const departing = closing.flatMap((name) => this._mountedLayouts.get(name)?.element ?? []);
    const ridesArrival =
      e.control === LayoutVerb.open ||
      (e.control === LayoutVerb.navigate && departing.length === 0 && !this.layoutShown(e.name));
    if (!changes) {
      return { parts: [], ridesArrival };
    }
    const persists = (element: Element): boolean => {
      for (let node: Element | null | undefined = element; node; node = node.parent) {
        if (departing.includes(node)) {
          return false;
        }
      }
      return !this.insideScreenFrame(element) && this.partTargetLive(element);
    };
    const parts = [...new Set(transitionParts.flatMap((part) => (part.arm ? [part.arm] : [])))].flatMap((arm) =>
      this.findElements(arm)
        .filter(persists)
        .map((element) => ({ element, animations: transitionParts.filter((part) => part.arm === arm) })),
    );
    return { parts, ridesArrival };
  }

  protected playTransitionParts(effects: { element: Element; animations: Animation[] }[]): void {
    if (effects.length === 0) {
      return;
    }
    const playing = this.animateElements(effects);
    const beat = this.composingBeat();
    if (beat) {
      this.own(beat, { phase: "arrive", start: () => playing, finish: () => {}, settle: () => {} });
    }
  }

  protected async holdingScreens<T>(screens: string[], work: () => Promise<T>): Promise<T> {
    for (const screen of screens) {
      this._screenHolds.set(screen, (this._screenHolds.get(screen) ?? 0) + 1);
    }
    try {
      return await work();
    } finally {
      for (const screen of screens) {
        const holds = (this._screenHolds.get(screen) ?? 1) - 1;
        if (holds > 0) {
          this._screenHolds.set(screen, holds);
        } else {
          this._screenHolds.delete(screen);
        }
        this.releaseIdleScreen(screen);
      }
    }
  }

  protected async closeScreen(
    screen: string,
    clauses: LayoutClauses[],
    instant: boolean,
  ): Promise<void> {
    const names = new Set(this.screenTargets(screen));
    await Promise.all([...names].map((name) => this.closeLayout(name, clauses, instant)));
  }

  protected writeCandidates(name: string, found: Element[] = []): Element[] {
    return this._root
      ? this.searchForAll(this._root, name, found).filter(
          (el) =>
            !(
              this._streamElements.has(el) ||
              this._castElements.has(el) ||
              this.insideStream(el) ||
              this.insideCast(el)
            ),
        )
      : [];
  }

  protected findElements(
    target: string,
    writes = false,
    admit?: (el: Element) => boolean,
  ): Element[] {
    const [name, instance] = target.split("#");
    const found: Element[] = [];
    if (this._root && name) {
      const elements = writes
        ? this.writeTargets(this.writeCandidates(name, found), name, true, admit)
        : this.writeTargets(this.searchForAll(this._root, name, found), name, false);
      if (instance) {
        const instanceIndex = Number(instance);
        if (Number.isInteger(instanceIndex) && instanceIndex >= 0) {
          const element = elements.at(instanceIndex);
          if (element) {
            return [element];
          }
        }
        return [];
      }
      return elements;
    }
    return found;
  }

  protected writeTargets(
    matches: Element[],
    name: string,
    writes: boolean,
    admit?: (el: Element) => boolean,
  ): Element[] {
    if (!writes) {
      const named = matches.filter((el) => el.name === name);
      return named.length > 0 ? named : matches;
    }
    const pool = admit ? matches.filter(admit) : matches;
    const named = pool.filter((el) => el.name === name);
    return named.length > 0 ? named : pool.filter((el) => !holdsContent(el));
  }

  protected _searchesRevision = -1;

  protected _searches = new Map<Element, Map<string, readonly Element[]>>();

  protected searchForAll(
    parent: Element,
    target: string,
    found: Element[] = [],
  ): Element[] {
    if (!parent) {
      return found;
    }
    if (this._searchesRevision !== Element.revision) {
      this._searchesRevision = Element.revision;
      this._searches.clear();
    }
    let byTarget = this._searches.get(parent);
    if (!byTarget) {
      byTarget = new Map();
      this._searches.set(parent, byTarget);
    }
    let matches = byTarget.get(target);
    if (!matches) {
      matches = this.walkForAll(parent, target, []);
      byTarget.set(target, matches);
    }
    found.push(...matches);
    return found;
  }

  protected walkForAll(
    parent: Element,
    target: string,
    found: Element[],
  ): Element[] {
    found.push(...parent.findChildren(target));
    for (const child of parent.children) {
      this.walkForAll(child, target, found);
    }
    return found;
  }

  protected getContentElements(
    element: Element,
    tag: "image" | "text" | "mask" | "stroke",
  ): Element[] {
    return element.findChildren(tag);
  }

  protected _warnedWriteTargets = new Set<string>();

  protected warnUndeclaredWriteTarget(target: string): void {
    const name = target.split("#")[0];
    const sparkle = this._game.program?.sparkle;
    if (!name || !sparkle?.layouts || this._warnedWriteTargets.has(name)) {
      return;
    }
    const content = ["text", "image", "stroke", "mask"];
    const declares = (value: unknown): boolean => {
      if (Array.isArray(value)) {
        return value.some(declares);
      }
      if (!value || typeof value !== "object") {
        return false;
      }
      const node = value as Record<string, unknown>;
      if (
        node["kind"] === "element" &&
        [node["tag"], node["name"]].some(
          (n) => n === name && !content.includes(n),
        )
      ) {
        return true;
      }
      return Object.values(node).some(
        (v) => v !== null && typeof v === "object" && declares(v),
      );
    };
    if (
      [sparkle.layouts, sparkle.screens, sparkle.components].some((trees) =>
        declares(Object.values(trees ?? {})),
      )
    ) {
      return;
    }
    this._warnedWriteTargets.add(name);
    this._game.warn(
      `No layout element is named \`${name}\`, so the line written to it draws nothing.`,
    );
  }

  findIds(target: string): string[] {
    return this.findElements(target, true).map((c) => c.id);
  }

  protected namesWriteElements(target: string, elements: Element[]): boolean {
    const name = target.split("#")[0];
    return (
      Boolean(this._compose) ||
      this.streams.active ||
      this.casts.active ||
      elements.some((el) => el.name !== name) ||
      elements.length !== this.textElements(target).length
    );
  }

  getTransientTargets() {
    return Array.from(this._clearOnContinue.values());
  }

  savedTargets(): string[] {
    return [
      ...new Set([
        ...Object.keys(this._state.text ?? {}),
        ...Object.keys(this._state.image ?? {}),
      ]),
    ];
  }

  keepThroughConnect(targets: string[]): void {
    this._keptThroughConnect = targets;
  }

  textElements(target: string): Element[] {
    if (target.includes("#")) {
      return this.findElements(target, true);
    }
    const candidates = this.writeCandidates(target);
    const settled = candidates.some((el) => el.name === target && !this.limited(el));
    return candidates.filter((el) => el.name === target || (!settled && !holdsContent(el)));
  }

  protected placedElements(target: string, within?: (element: Element) => boolean): Element[] {
    if (!within || !target.includes("#")) {
      return this.textElements(target);
    }
    const place = this.indexedPlace(target);
    return place === undefined
      ? []
      : this.textElements(target.split("#")[0]!).filter((el) => this.elementPath(el) === place);
  }

  protected lineTargets(target: string, line: LineLabels | undefined): Element[] {
    return target.includes("#")
      ? this.textElements(target).filter((el) => this.admits(el, line))
      : this.findElements(target, true, (el) => this.admits(el, line));
  }

  elementPath(el: Element): string | undefined {
    return this._elementPaths.get(el);
  }

  protected notePath(el: Element, node: ElementNode, scope: ReactiveScope): Element {
    const path = this._nodePaths.get(node);
    if (path !== undefined && scope.base !== undefined) {
      this._elementPaths.set(el, `${scope.base}${path}`);
    }
    return el;
  }

  isSlotElement(el: Element): boolean {
    const path = this.elementPath(el);
    return path === undefined || this._slotPaths.has(path);
  }

  protected _markedPathsOf = new Map<string, readonly string[]>();

  protected _fullyMarkedOf = new Map<string, boolean>();

  protected _allMarkedPaths: ReadonlySet<string> | undefined;

  protected _clearKeysByWord: Map<string, string[]> | undefined;

  protected _unmarkedKeysByWord: Map<string, string[]> | undefined;

  protected _placeTrees: ReadonlyMap<string, readonly ElementPlace[]> | undefined;

  protected _placesOf = new Map<string, ReadonlyMap<string, readonly string[]>>();

  protected placeTrees(): ReadonlyMap<string, readonly ElementPlace[]> {
    if (!this._placeTrees) {
      const sparkle = this._game.program?.sparkle;
      const trees = new Map<string, readonly ElementPlace[]>();
      const add = (kind: string, name: string, rootName: string, nodes: readonly BodyNode[] | undefined) => {
        const root = this._roots.get(`${kind}:${name}`);
        trees.set(`${kind}:${name}`, [
          { name: rootName, certain: true, children: this.elementPlaces(nodes, root, "", [], true) },
        ]);
      };
      for (const [name, layout] of Object.entries(sparkle?.layouts ?? {})) {
        if (layout && (name === "main" || !UIModule.MANAGED_LAYOUTS.has(name))) {
          add("layout", name, this.layoutRootName(name), layout.children);
        }
      }
      for (const [name, screen] of Object.entries(sparkle?.screens ?? {})) {
        if (screen) {
          add("screen", name, this.screenRootName(screen), screen.children);
        }
      }
      this._placeTrees = trees;
    }
    return this._placeTrees;
  }

  protected placesNamed(name: string, places: readonly ElementPlace[], found: ElementPlace[] = []): ElementPlace[] {
    const words = name.split(" ");
    found.push(...places.filter((place) => words.every((word) => place.name?.split(" ").includes(word))));
    for (const place of places) {
      this.placesNamed(name, place.children, found);
    }
    return found;
  }

  protected contentPlaces(target: string): ReadonlyMap<string, readonly string[]> {
    const name = target.split("#")[0]!;
    let places = this._placesOf.get(name);
    if (!places) {
      const found = new Map<string, readonly string[]>();
      for (const [root, tree] of this.placeTrees()) {
        const named = this.placesNamed(name, tree);
        if (named.length > 0) {
          found.set(
            root,
            named.flatMap(({ path }) => path ?? []),
          );
        }
      }
      places = found;
      this._placesOf.set(name, places);
    }
    return places;
  }

  protected openPlaces(layouts: readonly OpenLayout[]): ElementPlace[] {
    const trees = this.placeTrees();
    const roots = new Map<string, ElementPlace[]>([["layout:main", []]]);
    for (const { name, screen } of layouts) {
      const tree = trees.get(`layout:${name}`) ?? [];
      const framed = screen && this._game.program?.sparkle?.screens?.[screen]?.children?.length;
      if (framed) {
        const hosted = roots.get(`screen:${screen}`) ?? [];
        hosted.push(...tree);
        roots.set(`screen:${screen}`, hosted);
      } else {
        roots.set(`layout:${name}`, []);
      }
    }
    return [...roots].flatMap(([root, hosted]) => {
      const tree = trees.get(root) ?? [];
      if (hosted.length === 0) {
        return tree;
      }
      let placed = false;
      const fill = (places: readonly ElementPlace[]): ElementPlace[] =>
        places.flatMap((place) => {
          if (place.name !== undefined) {
            return [{ ...place, children: fill(place.children) }];
          }
          if (placed) {
            return [];
          }
          placed = true;
          return hosted.map((layout) => (place.certain ? layout : { ...layout, certain: false }));
        });
      const filled = fill(tree);
      return placed ? filled : filled.map((frame) => ({ ...frame, children: [...frame.children, ...hosted] }));
    });
  }

  protected indexedPlace(
    target: string,
    layouts: readonly OpenLayout[] = this._layoutsAfterBeat ?? this._state.layout ?? [],
  ): string | null | undefined {
    const [name, index] = target.split("#") as [string, string];
    const matches = this.placesNamed(name, this.openPlaces(layouts));
    if (!matches.every(({ certain }) => certain)) {
      return undefined;
    }
    const named = matches.filter((place) => place.name === name);
    const pool =
      named.length > 0
        ? named
        : matches.filter((place) => !place.name?.split(" ").some((word) => CONTENT_TAGS.has(word)));
    const place = pool[Number(index)];
    return place ? place.path : null;
  }

  protected markedPaths(target: string): readonly string[] {
    let paths = this._markedPathsOf.get(target);
    if (!paths) {
      this._clearKeysByWord ??= keysByWord(this._clearPaths.keys());
      paths = keysCovering(this._clearKeysByWord, target).flatMap(
        (key) => this._clearPaths.get(key)!,
      );
      this._markedPathsOf.set(target, paths);
    }
    return paths;
  }

  protected fullyMarked(target: string): boolean {
    let fully = this._fullyMarkedOf.get(target);
    if (fully === undefined) {
      this._unmarkedKeysByWord ??= keysByWord(this._unmarkedKeys);
      fully = keysCovering(this._unmarkedKeysByWord, target).length === 0;
      this._fullyMarkedOf.set(target, fully);
    }
    return fully;
  }

  protected clearReach(target: string, reach: TextReasonRule["reach"]): Element[] {
    const elements = this.textElements(target);
    if (reach === "name") {
      return elements;
    }
    if (reach === "line") {
      return elements.filter(
        (el) =>
          !this.limited(el) || this._clearMarked.has(el) || this.admits(el, this._state.line),
      );
    }
    const marked = (this._allMarkedPaths ??= new Set([...this._clearPaths.values()].flat()));
    return elements.filter(
      (el) =>
        marked.has(this.elementPath(el) ?? "") === (reach === "marked") &&
        (reach === "marked" || this.isSlotElement(el)),
    );
  }

  protected textRestorePlan(): Map<string, Element[]> {
    const texts = this._state.text ?? {};
    const saved = [...new Set([...Object.keys(texts), ...Object.keys(this._state.lineText ?? {})])];
    const written = this._state.textWritten ?? {};
    const cleared = this._state.textCleared ?? {};
    const elementsOf = new Map(saved.map((target) => [target, this.textElements(target)]));
    const newest = new Map<Element, number>();
    for (const target of saved) {
      for (const el of elementsOf.get(target)!) {
        newest.set(el, Math.max(newest.get(el) ?? -Infinity, ownEntry(written, target) ?? 0));
      }
    }
    const emptiedAt = (el: Element) => ownEntry(cleared, this.elementPath(el) ?? "") ?? -Infinity;
    return new Map(
      saved.map((target) => {
        const line = ownEntry(written, target) ?? 0;
        return [
          target,
          elementsOf
            .get(target)!
            .filter(
              (el) =>
                line === newest.get(el) &&
                line >= emptiedAt(el) &&
                (this.limited(el)
                  ? this.textFor(target, el) !== undefined
                  : Object.hasOwn(texts, target)) &&
                !this.emptyClear(target, el),
            ),
        ];
      }),
    );
  }

  protected emptyClear(target: string, el: Element): boolean {
    if (!this._clearMarked.has(el)) {
      return false;
    }
    const saved = this.limited(el) ? this.textFor(target, el) : ownEntry(this._state.text, target);
    return saved !== undefined && !holdsWords(saved);
  }

  heldTextElements(): Set<Element> {
    return new Set([...this.textRestorePlan().values()].flat());
  }

  protected savedElements(
    names: { text: readonly string[]; image: readonly string[] } = {
      text: Object.keys(this._state.text ?? {}),
      image: Object.keys(this._state.image ?? {}),
    },
  ): Set<Element> {
    const plan = this.textRestorePlan();
    return new Set([
      ...names.text.flatMap((target) => plan.get(target) ?? []),
      ...names.image.flatMap((target) => this.textElements(target)),
      ...(this._state.styleImage ? this.styleImageElements().filter((el) => this.stylePinned(el)) : []),
    ]);
  }

  protected holdsSaved(target: string, saved: ReadonlySet<Element>): boolean {
    return this.textElements(target).some((el) => saved.has(el));
  }

  protected restoreTexts(): Promise<void>[] {
    return [...this.textRestorePlan()].map(([target, elements]) =>
      elements.length > 0 ? this.text.restoreOnto(target, elements) : Promise.resolve(),
    );
  }

  protected restoreTextsIn(root: Element): Promise<void>[] {
    const written = this._state.writtenTexts;
    if (!written || (!this._state.text && !this._state.lineText)) {
      return [];
    }
    return [...this.textRestorePlan()].flatMap(([target, elements]) => {
      if (!ownEntry(written, target)) {
        return [];
      }
      const within = elements.filter((el) => this.isWithin(el, root));
      return within.length > 0 ? [this.text.restoreOnto(target, within)] : [];
    });
  }

  protected hideUnwrittenTargets(layout: Element): void {
    const inLayout = (el: Element) => {
      for (let node: Element | null = el; node; node = node.parent) {
        if (node === layout) {
          return true;
        }
      }
      return false;
    };
    const saved = this.savedElements();
    for (const target of this._contentSlots) {
      if (this.holdsSaved(target, saved)) {
        continue;
      }
      for (const el of this.textElements(target)) {
        if (inLayout(el) && this.isSlotElement(el)) {
          this.noteHidden(el, true);
          this.updateElementUncounted(el, { style: { display: "none" } });
        }
      }
    }
    this.streams.hold();
  }

  getTravelTiming(
    event: { after?: number; over?: number; ease?: string },
    instant: boolean,
  ): PictureTravel["timing"] {
    const easeDefinition = event.ease ? this.context?.ease?.[event.ease] : null;
    return {
      delay: instant ? "0s" : `${event.after ?? 0}s`,
      duration: instant ? "0s" : `${event.over ?? 0}s`,
      easing: easeDefinition != null ? this.getTimingFunction(easeDefinition) : "ease",
    };
  }

  getAnimationDefinition(event: AnimationEvent, instant: boolean): Animation | undefined {
    return animationDefinition(this.context as AnimationContext, event, instant);
  }

  enqueueAnimation(
    element: Element,
    animation: Animation,
    animationMap: Map<Element, Animation[]>,
  ) {
    const selector = animation.target?.$name ?? "self";
    const animateEls =
      selector === "self" || element.isMatch(selector)
        ? [element]
        : this.searchForAll(element, selector);
    for (const animateEl of animateEls) {
      if (!animationMap.has(animateEl)) {
        animationMap.set(animateEl, []);
      }
      animationMap.get(animateEl)!.push(animation);
    }
  }

  protected setEventListener<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: ((event: EventMap[T]) => any) | null,
    stopPropagation = true,
    once = false,
  ): boolean {
    const targetEls = this.findElements(target);
    for (const targetEl of targetEls) {
      if (callback) {
        this.markHandler(targetEl);
        this.enqueueUI(
          ObserveElementMessage.type.notification({
            element: targetEl.id,
            event,
            stopPropagation,
            once,
          }),
        );
        this._events[event] ??= {};
        this._events[event]![targetEl.id] = callback as (event: Event) => any;
      } else {
        delete this._events[event]?.[targetEl.id];
        if (
          !Object.values(this._events).some(
            (handlers) => handlers && Object.hasOwn(handlers, targetEl.id),
          )
        ) {
          this.updateElementUncounted(targetEl, {
            attributes: { [HANDLER_ATTRIBUTE]: null },
          });
        }
        this.enqueueUI(
          UnobserveElementMessage.type.notification({
            element: targetEl.id,
            event,
          }),
        );
      }
    }
    return targetEls.length > 0;
  }

  observe<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: (event: EventMap[T]) => any,
    stopPropagation = true,
    once = false,
  ): boolean {
    return this.setEventListener(
      event,
      target,
      callback,
      stopPropagation,
      once,
    );
  }

  unobserve<T extends keyof EventMap>(event: T, target: string): boolean {
    return this.setEventListener(event, target, null);
  }

  Text = (($) => {
    class Text {
      change(
        reason: TextWriteReason,
        target: string,
        sequence: TextInstruction[],
        instant?: boolean,
        time?: number,
        shown?: number,
      ): Promise<void>;
      change(reason: TextClearReason, targets: readonly string[]): Promise<void>;
      async change(
        reason: TextReason,
        targets: string | readonly string[],
        sequence?: TextInstruction[],
        instant = false,
        time?: number,
        shown = 0,
      ): Promise<void> {
        const rule = TEXT_REASONS[reason];
        if (rule.opensLine) {
          this.#openLine();
        }
        const rendering = !$.context?.system?.simulating && rule.reach !== "saved" && rule.reach !== "path";
        if (typeof targets === "string") {
          const finalPhase =
            reason === "text write" ? finalBeatWritePhase(sequence!) : undefined;
          const clearsPrior =
            rule.deletesSavedText ||
            (reason === "text write" &&
              sequence!.some((e) => e.control === "erase" || e.replace));
          if (clearsPrior) {
            delete $._state.text?.[targets];
            delete $._state.writtenTexts?.[targets];
            delete $._state.lineText?.[targets];
            delete $._state.textWritten?.[targets];
            this.#presented.delete(targets);
          }
          if (finalPhase?.kind === "erase") {
            if (rendering) {
              await this.applyChanges(targets, sequence!, instant, time, shown);
            }
            return;
          }
          const savedSequence =
            finalPhase?.kind === "write" ? finalPhase.events : sequence!;
          const presentedShown =
            reason === "text write" && clearsPrior ? 0 : shown;
          this.#present(targets, savedSequence, instant, time, presentedShown);
          this.#save(targets, savedSequence);
          if (reason === "text write") {
            $._state.writtenTexts ??= {};
            $._state.writtenTexts[targets] = true;
          }
          if (rule.recordsStamp) {
            this.#mark("textWritten", [targets]);
          }
          if (rendering) {
            await this.applyChanges(targets, sequence!, instant, time, shown);
          }
          return;
        }
        await Promise.all(
          targets.map(async (target) => {
            const elements = rendering ? $.clearReach(target, rule.reach) : [];
            if (
              rule.deletesSavedText &&
              (rule.reach === "name" || rule.reach === "line" || rule.reach === "saved" || $.fullyMarked(target))
            ) {
              delete $._state.text?.[target];
              delete $._state.writtenTexts?.[target];
              if (rule.reach === "line") {
                $.replaceLineText(target);
              } else if (rule.reach === "marked") {
                $.keepLineText(target, (line) => $.lineHeld(target, line, true));
              } else {
                delete $._state.lineText?.[target];
              }
              delete $._state.textWritten?.[target];
              this.#presented.delete(target);
            }
            if (rule.recordsStamp) {
              this.#mark("textCleared", rule.reach === "path" ? [target] : $.markedPaths(target));
            }
            if (rendering) {
              await this.writeElements(target, elements, null, true);
            }
          }),
        );
      }

      #append(state: TextState[], sequence: TextInstruction[]) {
        for (const e of sequence) {
          const prev = state.at(-1);
          if (
            prev &&
            !prev.effects?.length &&
            !e.effects?.length &&
            sameClasses(prev.classes, e.classes) &&
            JSON.stringify(prev.style || {}) === JSON.stringify(e.style || {})
          ) {
            prev.text = (prev.text ?? "") + e.text;
          } else {
            const s: TextState = { text: e.text };
            if (e.classes?.length) {
              s.classes = [...e.classes];
            }
            if (e.style) {
              s.style = e.style;
            }
            if (e.effects?.length) {
              s.effects = e.effects.map((entry) => ({ ...entry }));
            }
            state.push(s);
          }
        }
      }

      #presented = new Map<string, PresentedText>();

      settle(): void {
        this.#presented.clear();
      }

      #present(
        target: string,
        sequence: TextInstruction[],
        instant: boolean,
        time: number | undefined,
        shown: number,
      ) {
        const saved = ownEntry($._state.text, target);
        const prior = saved
          ? (this.#presented.get(target)?.sequence ?? saved.map((s) => ({ ...s })))
          : [];
        this.#presented.set(target, {
          sequence: [...prior, ...sequence],
          time,
          lag: $._game.settledStoryLag(),
          shown: prior.length + shown,
          complete: instant,
          current: sequence,
          currentShown: shown,
          line: $._state.line,
        });
      }

      retime(from: number, to: number) {
        for (const presented of this.#presented.values()) {
          if (presented.time === from) {
            presented.time = to;
            presented.lag = $._game.settledStoryLag();
          }
        }
      }

      #typedFor(target: string, el: Element, presented: PresentedText): TextInstruction[] | undefined {
        if (!$.admits(el, presented.line)) {
          return undefined;
        }
        const states = ($.textFor(target, el) ?? []).map((s) => ({ ...s }));
        let strip = presented.current.reduce((n, e) => n + (e.text?.length ?? 0), 0);
        while (strip > 0 && states.length > 0) {
          const last = states.at(-1)!;
          const length = last.text?.length ?? 0;
          if (length <= strip) {
            states.pop();
            strip -= length;
          } else {
            last.text = last.text!.slice(0, length - strip);
            strip = 0;
          }
        }
        return [...states, ...presented.current];
      }

      #save(target: string, sequence: TextInstruction[]) {
        $._state.text ??= {};
        this.#append(ownList($._state.text, target), sequence);
        const line = $._state.line;
        if (line) {
          $._state.lineText ??= {};
          const written = ownList($._state.lineText, target);
          const last = written.at(-1);
          if (last && last.variant === line.variant && last.speaker === line.speaker) {
            this.#append(last.text, sequence);
          } else {
            const entry: LineText = { ...line, text: [] };
            this.#append(entry.text, sequence);
            written.push(entry);
          }
        }
      }

      #stamps(): number[] {
        return [
          ...Object.values($._state.textWritten ?? {}),
          ...Object.values($._state.textCleared ?? {}),
        ];
      }

      #openLine() {
        $._state.textLine = Math.max(0, ...this.#stamps()) + 1;
      }

      #mark(kind: "textWritten" | "textCleared", targets: readonly string[]) {
        if (targets.length === 0) {
          return;
        }
        const line = $._state.textLine ?? 0;
        const stamped = ($._state[kind] ??= {});
        for (const target of targets) {
          Object.defineProperty(stamped, target, {
            value: line,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
        const rank = new Map(
          [...new Set(this.#stamps())]
            .filter((v) => v > 0)
            .sort((a, b) => a - b)
            .map((v, i) => [v, i + 1]),
        );
        for (const stamps of [$._state.textWritten, $._state.textCleared]) {
          for (const key of Object.keys(stamps ?? {})) {
            stamps![key] = rank.get(stamps![key]!) ?? stamps![key]!;
          }
        }
        $._state.textLine = rank.get(line) ?? line;
      }

      async restore(target: string) {
        const state = ownEntry($._state.text, target);
        if (!state) {
          return;
        }
        await this.restoreOnto(target, $.textElements(target));
      }

      async restoreOnto(target: string, written: Element[]) {
        const silent = written.filter((el) => $.emptyClear(target, el));
        if (silent.length > 0) {
          await this.writeElements(target, silent, null, true);
        }
        const elements = written.filter((el) => !silent.includes(el));
        if (silent.length > 0 && elements.length === 0) {
          return;
        }
        const state = ownEntry($._state.text, target);
        const open = state ? elements.filter((el) => !$.limited(el)) : [];
        const limited = elements.filter((el) => $.limited(el));
        if (!state && limited.length === 0) {
          return;
        }
        const presented = this.#presented.get(target);
        const writeOpen = (subset: boolean) =>
          presented && !presented.complete
            ? this.writeElements(
                target,
                open,
                presented.sequence,
                false,
                $.replayTime(presented),
                presented.shown,
                subset,
              )
            : this.writeElements(target, open, presented?.sequence ?? state ?? null, true, undefined, 0, subset);
        if (limited.length === 0) {
          await writeOpen(false);
          return;
        }
        await Promise.all([
          ...(open.length > 0 ? [writeOpen(true)] : []),
          ...limited.map((el) => {
            const typed =
              presented && !presented.complete
                ? this.#typedFor(target, el, presented)
                : undefined;
            return typed
              ? this.writeElements(
                  target,
                  [el],
                  typed,
                  false,
                  $.replayTime(presented!),
                  typed.length - presented!.current.length + presented!.currentShown,
                  true,
                )
              : this.writeElements(target, [el], $.textFor(target, el) ?? null, true, undefined, 0, true);
          }),
        ]);
      }

      protected async applyChanges(
        target: string,
        sequence: TextInstruction[] | null,
        instant: boolean,
        time?: number,
        shown = 0,
      ) {
        const staying = (el: Element) => !sequence || !$.inside(el, $._leavingRoots);
        const elements = $.textElements(target).filter(staying);
        const admitted = sequence
          ? $.lineTargets(target, $._state.line).filter(
              (el) =>
                staying(el) &&
                (holdsWords(sequence) ||
                  sequence.some((e) => e.control === "erase") ||
                  !$._clearMarked.has(el)),
            )
          : elements;
        if (admitted.length === 0 && elements.length > 0) {
          return;
        }
        await this.writeElements(
          target,
          admitted,
          sequence,
          instant,
          time,
          shown,
          elements.some((el) => !admitted.includes(el)),
        );
      }

      async writeElements(
        target: string,
        targetEls: Element[],
        sequence: TextInstruction[] | null,
        instant: boolean,
        time?: number,
        shown = 0,
        subset = false,
        held = false,
      ) {
        const finalPhase = sequence ? finalBeatWritePhase(sequence) : undefined;
        const finalEvents =
          finalPhase?.kind === "erase"
            ? null
            : finalPhase?.kind === "write"
              ? finalPhase.events
              : sequence;
        const timedClear = Boolean(sequence && !instant && !finalEvents);
        const writePhases =
          timedClear && sequence ? splitBeatWritePhases(sequence) : undefined;
        const hasWritePhase = Boolean(
          writePhases?.some(
            (phase, i) =>
              phase.kind === "write" &&
              !(writePhases[i + 1] && writePhases[i + 1]!.after <= phase.after),
          ),
        );
        const showsDuringBeat = Boolean(finalEvents || hasWritePhase);
        const emittedSequence = instant ? (finalEvents ?? []) : (sequence ?? []);
        if (!sequence) {
          targetEls = targetEls.filter((el) => !$._heldRoom.has(el));
        }
        if (!sequence && $.knownEmpty("text", targetEls)) {
          return;
        }
        if (showsDuringBeat) {
          for (const el of targetEls) {
            $._overwritten.text.add(el);
          }
        }
        const moving = !instant && $.moving();
        const arriving: Element[] = [];
        const immediateErase = !showsDuringBeat && !timedClear;
        const leaving = targetEls.filter(
          (targetEl) =>
            immediateErase &&
            $.leaves(targetEl, "text", (keepShown) =>
              this.hide(target, targetEl, keepShown),
            ),
        );
        for (const targetEl of leaving) {
          $.noteHidden(targetEl, true);
        }
        const writing = targetEls.filter((el) => !leaving.includes(el));
        const released = showsDuringBeat
          ? writing.filter((el) => $._heldRoom.delete(el))
          : [];
        for (const targetEl of writing) {
          if (showsDuringBeat) {
            $.noteHidden(targetEl, false);
            const arrives = $.arrives(targetEl, "text", moving);
            if (arrives) {
              arriving.push(targetEl);
            }
            $.updateElementUncounted(targetEl, {
              style: { display: null },
              attributes: {
                text: finalEvents ? finalEvents.map((t) => t.text).join("") : null,
                ...(released.includes(targetEl) ? { [HELD_ROOM_ATTRIBUTE]: null } : {}),
                ...$.presenceMark(targetEl, arrives),
              },
            });
          } else if (timedClear || $.contentsOf(targetEl).size > 0) {
            $.updateElementUncounted(targetEl, { attributes: { text: null } });
          } else {
            $.noteHidden(targetEl, true);
            $.updateElementUncounted(targetEl, {
              style: { display: "none" },
              attributes: {
                text: null,
                ...$.settleMark(targetEl),
              },
            });
          }
        }
        $.noteContent("text", writing, !finalEvents);
        for (const el of writing) {
          if (finalEvents) {
            $._slots.set(el, $.slotsOf(el));
          } else {
            $.contentsOf(el).delete("text");
            $._slots.delete(el);
          }
        }
        if (targetEls.length === 0) {
          if (showsDuringBeat) {
            $.warnUndeclaredWriteTarget(target);
          }
          return;
        }
        if (writing.length === 0) {
          return;
        }
        $.flushUIBatch();
        if (arriving.length > 0) {
          void $.present(arriving, "show");
        }
        const textEffects = $.textEffectsFor(emittedSequence);
        await $.emitSettled(
          $.onBeat(
            WriteTextMessage.type.request({
              target,
              instructions: emittedSequence,
              ...(textEffects ? { textEffects } : {}),
              instant,
              ...(time != null ? { time } : {}),
              ...(shown > 0 ? { shown } : {}),
              ...(held ? { held } : {}),
              ...(subset || leaving.length > 0 || $.namesWriteElements(target, writing)
                ? { elements: writing.map((el) => el.id) }
                : {}),
            }),
            !instant &&
              Boolean(
                emittedSequence.slice(shown).some(
                  (e) =>
                    (e.after ?? 0) > 0 ||
                    e.effects?.some((entry) => {
                      const fx = textEffects?.[entry.name];
                      return (
                        fx != null &&
                        fx.timing?.iterations !== "infinite" &&
                        (fx.timing?.iterations == null ||
                          Number.isFinite(fx.timing.iterations))
                      );
                    }),
                ) ||
                  (writing.some((el) => !arriving.includes(el)) &&
                    emittedSequence.slice(shown).some((e) => Boolean(e.text))),
              ),
          ),
        );
      }

      empty(target: string, within: (el: Element) => boolean): void {
        const elements = $.clearReach(target, "marked").filter(
          (el) => within(el) && $.contentsOf(el).has("text"),
        );
        for (const el of elements) {
          const contents = $.contentsOf(el);
          contents.delete("text");
          const keepShown = contents.size > 0;
          const presence = $.settleMark(el);
          if (keepShown) {
            $.updateElementUncounted(el, { attributes: presence });
          } else {
            $.noteHidden(el, true);
          }
          $._slots.delete(el);
          this.hide(target, el, keepShown);
        }
      }

      protected hide(target: string, targetEl: Element, keepShown: boolean) {
        if (!keepShown) {
          $.noteContent("text", [targetEl], true);
          $.streams.hold(targetEl);
          if ($._heldRoom.has(targetEl)) {
            return;
          }
        }
        $.updateElementUncounted(
          targetEl,
          keepShown
            ? { attributes: { text: null } }
            : {
                style: { display: "none" },
                attributes: { text: null, [PRESENCE_ATTRIBUTE]: null },
              },
        );
        $.noteContent("text", [targetEl], true);
        $.flushUIBatch();
        void $.emitSettled(
          WriteTextMessage.type.request({
            target,
            instructions: [],
            instant: true,
            elements: [targetEl.id],
          }),
        );
      }

    }
    return Text;
  })(this);

  Image = (($) => {
    class Image {
      protected saveState(target: string, sequence: ImageInstruction[] | null) {
        if (sequence) {
          const existed = Boolean($._state.image?.[target]);
          const state = this.recorded($._state.image?.[target] ?? [], sequence);
          if (existed || state.length > 0) {
            ($._state.image ??= {})[target] = state;
          }
        } else {
          delete $._state.image?.[target];
        }
      }

      recorded(previous: ImageState[], sequence: ImageInstruction[]): ImageState[] {
        let state = previous;
        let travelStart = -Infinity;
        for (const event of sequence) {
          const targetingContent = Boolean(event.assets?.length);
          if (!targetingContent && event.control === "animate" && event.to) {
            const shown = state.findLast((e) => e.control === "show" && e.assets?.length);
            const start = event.after ?? 0;
            if (shown && start >= travelStart) {
              shown.at = event.to;
              travelStart = start;
            }
            if (!event.with) {
              continue;
            }
          }
          if (targetingContent) {
            if (event.control === "show") {
              travelStart = -Infinity;
              state = state.filter(
                (e) => !(e.control === "hide" && !e.assets?.length),
              );
              state = state.filter((e) => !e.assets?.length);
            }
            state.push({
              control: event.control,
              with: event.with,
              assets: event.assets,
              over: 0,
              ...(event.control === "show" && event.at ? { at: event.at } : {}),
              ...(event.morph ? { morph: event.morph } : {}),
              ...(event.speaker !== undefined ? { speaker: event.speaker } : {}),
              ...(event.loop ? { loop: true } : {}),
              ...(event.once ? { once: true } : {}),
              ...(event.mute ? { mute: true } : {}),
            });
          } else {
            if (event.control === "hide") {
              travelStart = -Infinity;
              for (const e of state) {
                delete e.at;
              }
            }
            const changingVisibility = event.control !== "animate";
            const latestLayerVisibilityEvent = state.findLast(
              (e) => !e.assets?.length && e.control !== "animate",
            );
            if (changingVisibility && latestLayerVisibilityEvent) {
              latestLayerVisibilityEvent.control = event.control;
              latestLayerVisibilityEvent.with = event.with;
            } else {
              state.push({
                control: event.control,
                with: event.with,
                over: 0,
              });
            }
          }
        }
        return state;
      }

      forget(targets: readonly string[], emptied: readonly string[]): void {
        for (const target of targets) {
          delete $._state.image?.[target];
          delete $._clearedPictures?.[target];
          delete $._clearedStyleShows?.[target];
        }
        for (const target of targets) {
          const [name, index = "*"] = target.split("#") as [string, string?];
          const named = $._state.styleImageNames?.[name];
          if (named) {
            delete named.holds[index];
            if (Object.keys(named.holds).length === 0) {
              delete $._state.styleImageNames![name];
            }
          }
        }
        if (emptied.length > 0) {
          $._state.pictureCleared = [...new Set([...($._state.pictureCleared ?? []), ...emptied])];
        }
      }

      async restore(target: string, within?: (element: Element) => boolean) {
        const state = $._state.image?.[target];
        if (state) {
          const emptied = new Set($._state.pictureCleared ?? []);
          await this.applyChanges(
            target,
            state,
            true,
            undefined,
            undefined,
            false,
            $.placedElements(target, within).filter(
              (el) => (!within || within(el)) && !emptied.has($.elementPath(el) ?? "") && !$.stylePinned(el),
            ),
          );
        }
      }

      async restoreOn(target: string, element: Element, state: ImageState[] | null) {
        await this.applyChanges(target, state, true, undefined, undefined, false, [element], false, false, undefined, false);
      }

      predict(assets: string[]): WriteImageInstruction["content"] | undefined {
        return this.draft([{ control: "show", assets }], true)[0]?.content;
      }

      effectScale(event: ImageInstruction): number {
        const out = this.draft([event], true)[0];
        const lineAnimations = out?.targetAnimations ?? [];
        const arms = [...new Set(lineAnimations.flatMap(({ arm }) => (arm == null ? [] : [arm])))];
        return arms.reduce(
          (product, arm) => product * keyframeScale(lineAnimations.filter((a) => a.arm === arm)),
          keyframeScale(out?.content?.enterAnimations ?? []) *
            keyframeScale(lineAnimations.filter(({ arm }) => arm == null)),
        );
      }

      shown(target: string): { assets: string[]; at?: string } | undefined {
        return this.shownIn($._state.image?.[target] ?? []);
      }

      showing(): { target: string; content: NonNullable<WriteImageInstruction["content"]>; at?: string }[] {
        return Object.entries($._state.image ?? {}).flatMap(([target, events]) => {
          const shown = this.shownEvent(events);
          const content = shown ? this.draft([shown], true)[0]?.content : undefined;
          return content ? [{ target, content, ...(shown?.at ? { at: shown.at } : {}) }] : [];
        });
      }

      shownEvent(events: readonly ImageInstruction[]): ImageInstruction | undefined {
        let shown: ImageInstruction | undefined;
        for (const event of events) {
          if (event.assets?.length) {
            if (event.control === "show") {
              shown = event;
            }
          } else if (event.control === "hide") {
            shown = undefined;
          }
        }
        return shown?.assets?.length ? shown : undefined;
      }

      shownIn(events: readonly ImageInstruction[]): { assets: string[]; at?: string } | undefined {
        const shown = this.shownEvent(events);
        return shown?.assets?.length
          ? { assets: shown.assets, ...(shown.at ? { at: shown.at } : {}) }
          : undefined;
      }

      async clearMarked(targets: readonly string[], keepStylePictures = false) {
        await Promise.all(
          targets.map(async (target) => {
            const rendering = !$.context?.system?.simulating;
            const keeping = keepStylePictures && !!$._state.styleImage;
            const reached = rendering || keeping ? $.clearReach(target, "marked") : [];
            const kept = new Set(keeping ? reached.filter((element) => $.showsOwnStylePicture(element)) : []);
            const elements = rendering ? reached.filter((element) => !kept.has(element)) : [];
            if ($.fullyMarked(target)) {
              delete $._state.image?.[target];
              $.forgetStyleImageShows(target, kept);
            } else {
              const keptPaths = new Set([...kept].map((element) => $.elementPath(element)));
              const paths = $.markedPaths(target).filter((path) => !keptPaths.has(path));
              if (paths.length > 0) {
                $._state.pictureCleared = [
                  ...new Set([...($._state.pictureCleared ?? []), ...paths]),
                ];
                $.emptyStyleImageShows(target, paths);
              }
            }
            if (keeping) {
              for (const element of reached) {
                const record = $._state.styleImage?.[element.id];
                if (record?.held && !kept.has(element)) {
                  delete record.held;
                  record.due = true;
                }
              }
            }
            if (rendering && (kept.size === 0 || elements.length > 0)) {
              await this.applyChanges(target, null, true, undefined, undefined, false, elements);
            }
          }),
        );
      }

      async restoreCleared(beat: Pick<Instructions, "image" | "extended">) {
        const cleared = $._clearedPictures;
        if (!cleared || $.context?.system?.simulating) {
          return;
        }
        const targets = $.keptTargets(beat);
        const holders = $._clearedStyleShows ?? {};
        $._clearedPictures = undefined;
        $._clearedStyleShows = undefined;
        await Promise.all(
          targets.map(async (target) => {
            const state = cleared[target];
            $.restoreStyleImageShows(target, holders[target] ?? {});
            let drawn: Promise<void> | undefined;
            if (state) {
              $._state.image ??= {};
              $._state.image[target] = state;
              drawn = this.applyChanges(target, state, true);
            }
            $.redrawStyleImageHolders(target, holders[target] ?? {});
            await drawn;
          }),
        );
      }

      protected nextView(e: ImageInstruction, view: PictureView): PictureView {
        if (e.assets?.length) {
          return e.control === "show" ? { framing: $.getFraming(e.at), picture: true, show: e } : view;
        }
        if (e.control === "hide") {
          return { picture: view.picture };
        }
        if (e.control === "animate" && e.to && view.picture) {
          const start = e.after ?? 0;
          return start >= (view.travelStart ?? -Infinity)
            ? { picture: true, framing: $.getFraming(e.to), travelStart: start, ...(view.show ? { show: view.show } : {}) }
            : view;
        }
        return view;
      }

      viewAfter(events: ImageInstruction[]): PictureView {
        let view: PictureView = { picture: false };
        for (const e of events) {
          view = this.nextView(e, view);
        }
        return view;
      }

      protected resolve(...args: Parameters<typeof this.draft>): WriteImageInstruction[] {
        const instructions = this.draft(...args);
        $.bakeShownMorphs(instructions);
        return instructions;
      }

      protected draft(
        sequence: ImageInstruction[],
        instant: boolean,
        view: PictureView = { picture: false },
        elementName?: string,
        revealLayer = true,
      ): WriteImageInstruction[] {
        const instructions: WriteImageInstruction[] = [];
        for (const e of sequence) {
          const before = instant || e.control !== "show" ? undefined : view.show;
          const shown = before?.assets?.map((asset) => ({ asset, pick: $.imagePick(before, asset) }));
          view = this.nextView(e, view);
          const framing = view.framing;
          const out: WriteImageInstruction = { control: e.control };
          if (e.control === "animate" && e.to && view.picture && !e.assets?.length) {
            const destination = instant ? framing : $.getFraming(e.to);
            out.travel = {
              ...(destination ? { framing: destination } : {}),
              timing: $.getTravelTiming(e, instant),
            };
          }
          const plays = pictureLineAnimations($.context as AnimationContext, e, instant, { layerElementName: elementName, revealLayer });
          const targetAnimations: LineAnimation[] = plays.targetAnimations;
          const assets = e.assets;
          if (assets && assets.length > 0) {
            const content = $.withPictureLooks(() => {
              const imageNames = assets.join(" ");
              const videoSrcs = assets
                .map((a) => $.getVideoSrcByName(a))
                .filter((s): s is string => Boolean(s));
              const imageAssets = assets.filter(
                (a) => !$.getVideoSrcByName(a),
              );
              const picks = new Map<string, ImagePick | undefined>();
              const pickOf = (a: string) => {
                if (!picks.has(a)) {
                  picks.set(a, $.imagePick(e, a));
                }
                return picks.get(a);
              };
              const background =
                imageAssets.length > 0
                  ? imageAssets
                      .map((a) => $.getBackgroundImageFromString(a, undefined, pickOf(a)))
                      .reverse()
                      .join(", ")
                  : "none";
              const srcsOf = (a: string) =>
                pickOf(a) === undefined
                  ? $.getImageSrcsFromValue(a)
                  : $.getImageAssets("", a, undefined, pickOf(a)).map((asset) => asset.src);
              const src = imageAssets.flatMap((a) => srcsOf(a))[0];
              const srcs = [
                ...new Set([
                  ...imageAssets
                    .flatMap((a) => srcsOf(a) ?? [])
                    .filter((s) => !s.startsWith("data:")),
                  ...videoSrcs.slice(0, 1),
                ]),
              ];
              const content: WriteImageInstruction["content"] = {
                background,
                imageNames,
                srcs,
              };
              if (src != null) {
                content.src = src;
              }
              const sources = [
                ...new Set(
                  imageAssets.flatMap((a) => {
                    const named = srcsOf(a);
                    return named?.length
                      ? named
                      : $.getImageUrlsFromBackground($.getBackgroundImageFromString(a, undefined, pickOf(a)));
                  }),
                ),
              ];
              if (sources.length > 0) {
                content.sources = sources;
              }
              const videoSrc = videoSrcs[0];
              if (videoSrc) {
                content.video = {
                  src: videoSrc,
                  loop: !e.once,
                  muted: Boolean(e.mute),
                  ...$.getMovieMixer(),
                  ...($.showsMovieStill() ? { preview: true } : {}),
                };
              }
              const morph = $.getMorphContent(imageAssets, pickOf, shown);
              if (morph) {
                content.morph = morph;
              }
              const pictures = $.getLayeredPictures(imageAssets, pickOf, shown);
              if (pictures.length > 0) {
                content.pictures = pictures;
              }
              return content;
            });
            if (plays.enterAnimations.length > 0) {
              content.enterAnimations = plays.enterAnimations;
            }
            if (plays.previousHideAnimations.length > 0) {
              content.previousHideAnimations = plays.previousHideAnimations;
            }
            if (plays.exitAnimations.length > 0) {
              content.exitAnimations = plays.exitAnimations;
            }
            out.content = content;
            if (framing) {
              out.framing = framing;
            }
          } else if (e.control === "show" && framing) {
            out.framing = framing;
          }
          if (targetAnimations.length > 0) {
            out.targetAnimations = targetAnimations;
          }
          instructions.push(out);
        }
        return instructions;
      }

      protected async applyChanges(
        target: string,
        sequence: ImageInstruction[] | null,
        instant: boolean,
        time?: number,
        view?: PictureView,
        exits = false,
        elements?: Element[],
        bends = false,
        departing = false,
        beat?: number,
        revealLayer = true,
      ) {
        const targetEls = elements ?? $.textElements(target);
        if (!$._collectingBeatPictures) {
          $.supersedeBeatPictures(targetEls);
        }
        if (instant) {
          $.dropExits((el) => targetEls.includes(el));
        }
        const animateOnly = Boolean(
          sequence &&
            sequence.length > 0 &&
            sequence.every((e) => e.control === "animate" && !e.assets?.length),
        );
        if (sequence?.length && !animateOnly) {
          for (const el of targetEls) {
            $._overwritten.image.add(el);
          }
        }
        if (!sequence && $.knownEmpty("image", targetEls)) {
          return;
        }
        const moving = !instant && $.moving();
        const arriving: Element[] = [];
        const timed = (e: ImageInstruction) => $.timedPicture(e);
        const hides = sequence ? pictureHide(sequence, timed) : undefined;
        const leaving = targetEls.filter(
          (targetEl) =>
            !departing &&
            (!sequence || hides === "plain") &&
            $.leaves(targetEl, "image", (keepShown) =>
              this.hide(target, targetEl, keepShown, sequence, view),
            ),
        );
        for (const targetEl of leaving) {
          $.noteHidden(targetEl, !sequence);
        }
        if ($._collectingBeatPictures) {
          $.supersedeBeatPictures(leaving);
        }
        const writing = targetEls.filter((el) => !leaving.includes(el));
        for (const targetEl of departing ? [] : writing) {
          if (hides) {
            $.noteHidden(targetEl, false);
            const contents = $.contentsOf(targetEl);
            contents.delete("image");
            $.updateElementUncounted(targetEl, {
              style: { display: null },
              ...presenceAttributes(
                contents.size === 0 ? $.settleMark(targetEl) : {},
              ),
            });
          } else if (sequence && !animateOnly) {
            $.noteHidden(targetEl, false);
            const arrives = $.arrives(targetEl, "image", moving);
            if (arrives) {
              arriving.push(targetEl);
            }
            $.updateElementUncounted(targetEl, {
              style: { display: null },
              ...presenceAttributes($.presenceMark(targetEl, arrives)),
            });
          } else if (!sequence && $.contentsOf(targetEl).size === 0 && !$._heldRoom.has(targetEl)) {
            $.noteHidden(targetEl, true);
            $.updateElementUncounted(targetEl, {
              style: { display: "none" },
              ...presenceAttributes($.settleMark(targetEl)),
            });
          }
        }
        if (!departing && !animateOnly) {
          $.noteContent("image", writing, !sequence);
        }
        if (writing.length === 0) {
          return;
        }
        const exit: PictureExit | undefined =
          exits && !instant && sequence?.some(timed)
            ? { elements: writing, epoch: $._game.connection.epoch }
            : undefined;
        if (exit) {
          $._exits.add(exit);
        }
        $.flushUIBatch();
        if (arriving.length > 0) {
          void $.present(arriving, "show");
        }
        const request = $.onBeat(
          WriteImageMessage.type.request({
            target,
            instructions: sequence ? this.resolve(sequence, instant, view, targetEls[0]?.name, revealLayer) : [],
            instant,
            ...(time != null ? { time } : {}),
            ...(leaving.length > 0 || departing || $.namesWriteElements(target, writing)
              ? { elements: writing.map((el) => el.id) }
              : {}),
            ...(exit ? { reportsExit: true } : {}),
            ...(bends && !instant ? { bends: true } : {}),
          }),
          !instant &&
            (writing.some((el) => !arriving.includes(el)) ||
              Boolean(
                sequence?.some((e) => e.control === "animate" || timed(e)),
              )),
        );
        if ($._collectingBeatPictures && !$._beatTimed.has(request)) {
          $.supersedeBeatPictures(targetEls);
        } else if ($._collectingBeatPictures) {
          $._beatPictures?.push({
            elements: writing,
            write: WriteImageMessage.type.request({
              target,
              instructions: sequence ? this.resolve(sequence, true, view, targetEls[0]?.name, revealLayer) : [],
              instant: true,
            }),
          });
        }
        const written = request.params.bends && !$._compose ? $.emitBend(request, beat) : $.emitSettled(request);
        if (exit) {
          const report = $._exitReports.get(request);
          void (report ? $.settled(request.method, report) : written).then(() =>
            $.endExit(exit),
          );
        }
        await written;
      }

      writeTo(
        target: string,
        elements: Element[],
        sequence: ImageInstruction[] | null,
        instant: boolean,
        time?: number,
        view?: PictureView,
        exits = false,
      ) {
        return this.applyChanges(target, sequence, instant, time, view, exits, elements);
      }

      protected hide(
        target: string,
        targetEl: Element,
        keepShown: boolean,
        sequence: ImageInstruction[] | null,
        view?: PictureView,
      ) {
        if (!keepShown) {
          $.updateElementUncounted(targetEl, {
            style: { display: "none" },
            attributes: { [PRESENCE_ATTRIBUTE]: null },
          });
        }
        $.noteContent("image", [targetEl], true);
        $.flushUIBatch();
        void $.emitSettled(
          WriteImageMessage.type.request({
            target,
            instructions: sequence ? this.resolve(sequence, true, view, targetEl.name) : [],
            instant: true,
            elements: [targetEl.id],
          }),
        );
      }

      async clear(target: string) {
        this.saveState(target, null);
        $.forgetStyleImageShows(target);
        if (!$.context?.system?.simulating) {
          await this.applyChanges(target, null, true);
        }
      }

      async clearFilled(target: string, empty: readonly string[]) {
        const emptied = new Set($._state.pictureCleared?.filter((path) => !empty.includes(path)));
        const elements = $.textElements(target).filter((el) => emptied.has($.elementPath(el) ?? ""));
        if (elements.length > 0) {
          await this.applyChanges(target, null, true, undefined, undefined, false, elements);
        }
      }

      async clearAll(targets: string[]) {
        await Promise.all(targets.map((target) => this.clear(target)));
      }

      async write(
        target: string,
        events: ImageInstruction[],
        instant = false,
        time?: number,
        speaker?: string,
      ) {
        const view = this.viewAfter($._state.image?.[target] ?? []);
        const pinnedViews = new Map<Element, PictureView>();
        for (const el of $.styleImageReach(target)) {
          const shows = $._state.styleImage?.[el.id]?.shows;
          if ($.pictureShown(shows)) {
            pinnedViews.set(el, this.viewAfter(shows!));
          }
        }
        const styled = pinnedViews.size > 0;
        let reached = view;
        const sequence = events
          .filter((event) => {
            const onlyTravels = event.control === "animate" && event.to && !event.with && !event.assets?.length;
            const kept = !onlyTravels || reached.picture || styled;
            reached = this.nextView(event, reached);
            return kept;
          })
          .map((event) =>
            event.assets?.length ? { ...event, speaker: speaker ?? "" } : event,
          );
        if (sequence.length === 0 && events.length > 0) {
          return;
        }
        const onScreen =
          $.pictureShown($._state.image?.[target]) ||
          $.exiting(target) ||
          sequence.some((e) => e.control === "show" && e.assets?.length);
        this.saveState(target, sequence);
        const replaces = sequence.some((e) => e.assets?.length || e.control === "hide");
        if (replaces) {
          $.holdStyleImages(target);
        } else {
          $.followStyleImageShows(target, sequence);
        }
        if ($._state.pictureCleared) {
          const numbered = target.includes("#") ? $.indexedPlace(target) : undefined;
          const refilled = new Set(
            !replaces
              ? $.markedPaths(target)
              : !target.includes("#")
                ? [...$.contentPlaces(target).values()].flat()
                : numbered === undefined && !$.context?.system?.simulating
                  ? $.textElements(target).map((el) => $.elementPath(el))
                  : [numbered],
          );
          $._state.pictureCleared = $._state.pictureCleared.filter((path) => !refilled.has(path));
          if ($._state.pictureCleared.length === 0) {
            delete $._state.pictureCleared;
          }
        }
        if (!$.context?.system?.simulating) {
          const exits = onScreen && !$.pictureShown($._state.image?.[target]);
          if (replaces || !styled) {
            await this.applyChanges(target, sequence, instant, time, view, exits);
            return;
          }
          const rest = $.textElements(target).filter((el) => !pinnedViews.has(el));
          await Promise.all([
            ...[...pinnedViews].map(([el, own]) => this.applyChanges(target, sequence, instant, time, own, false, [el])),
            ...(rest.length > 0 ? [this.applyChanges(target, sequence, instant, time, view, exits, rest)] : []),
          ]);
        }
      }

      styleInstructions(element: Element, picture: string, before: ImageState[], instant: boolean): WriteImageInstruction[] {
        return this.resolve([{ control: "show", assets: [picture], speaker: "" }], instant, this.viewAfter(before), element.name, false);
      }

      async writeStyle(
        target: string,
        element: Element,
        picture: string | undefined,
        before: ImageState[],
        instant: boolean,
        bends: boolean,
        departing = false,
        beat?: number,
      ) {
        if (!picture) {
          if (!$.pictureShown(before)) {
            return;
          }
          if (!$.context?.system?.simulating) {
            await this.applyChanges(target, null, true, undefined, undefined, false, [element]);
          }
          return;
        }
        const view = this.viewAfter(before);
        const sequence: ImageInstruction[] = [{ control: "show", assets: [picture], speaker: "" }];
        if (!$.context?.system?.simulating) {
          await this.applyChanges(target, sequence, instant, undefined, view, false, [element], bends, departing, beat, false);
        }
      }
    }
    return Image;
  })(this);

  Style = (($) => {
    class Style {
      protected saveState(
        target: string,
        style: Record<string, string | null> | null,
      ) {
        $.saveTargetState("style", target, style);
      }

      async restore(target: string, within?: (element: Element) => boolean) {
        const state = $._state.style?.[target];
        if (state) {
          await this.applyChanges(target, state, false, within);
        }
      }

      protected async applyChanges(
        target: string,
        style: Record<string, string | null> | null,
        waiting = false,
        within?: (element: Element) => boolean,
      ) {
        for (const targetEl of $.findElements(target)) {
          if (targetEl && (!within || within(targetEl)) && (!waiting || $.streams.waits(targetEl))) {
            $.updateElementUncounted(targetEl, { style });
          }
        }
      }

      async update(
        target: string,
        style: Record<string, string | null> | null,
      ) {
        this.saveState(target, style);
        $.streams.saveEntryStyle(target, style, false);
        if (!$.context?.system?.simulating) {
          await this.applyChanges(target, style);
        }
      }

      async updateWaiting(
        target: string,
        style: Record<string, string | null> | null,
      ) {
        this.saveState(target, style);
        $.streams.saveEntryStyle(target, style, true);
        if (!$.context?.system?.simulating) {
          await this.applyChanges(target, style, true);
        }
      }
    }
    return Style;
  })(this);

  Attributes = (($) => {
    class Attributes {
      protected saveState(
        target: string,
        attributes: Record<string, string | null> | null,
      ) {
        $.saveTargetState("attributes", target, attributes);
      }

      async restore(
        target: string,
        within?: (element: Element) => boolean,
        omit?: ReadonlySet<string>,
      ) {
        const saved = $._state.attributes?.[target];
        const state =
          saved && omit?.size
            ? Object.fromEntries(Object.entries(saved).filter(([name]) => !omit.has(name)))
            : saved;
        if (state && Object.keys(state).length > 0) {
          await this.applyChanges(target, state, within);
        }
      }

      protected async applyChanges(
        target: string,
        attributes: Record<string, string | null> | null,
        within?: (element: Element) => boolean,
      ) {
        for (const targetEl of $.findElements(target)) {
          if (targetEl && (!within || within(targetEl))) {
            $.updateElement(targetEl, { attributes });
          }
        }
      }

      async update(
        target: string,
        attributes: Record<string, string | null> | null,
      ) {
        this.saveState(target, attributes);
        if (!$.context?.system?.simulating) {
          await this.applyChanges(target, attributes);
        }
      }
    }
    return Attributes;
  })(this);

  Page = (($) => {
    class Page {
      protected _column?: Element;

      protected _elements: Element[] = [];

      protected _rendered: string[] = [];

      protected _options: Element[] = [];

      protected _choose?: (index: number) => void;

      protected _loaded = false;

      protected _resumed = false;

      protected _presented?: { instant: boolean; time?: number; lag?: number };

      get state(): PageState {
        return ($._state.page ??= { entries: [], current: 0 });
      }

      get entries(): readonly PageEntry[] {
        const page = $._state.page;
        return this.withEnding(page?.entries ?? []);
      }

      protected withEnding(entries: readonly PageEntry[]): PageEntry[] {
        const ending = $._state.page?.ending;
        return ending ? [...entries, { kind: "ending", ending }] : [...entries];
      }

      loaded(): void {
        this._loaded = true;
        const page = $._state.page;
        if (!page) {
          return;
        }
        const known = (entry: PageEntry) =>
          (PAGE_ENTRY_KINDS as readonly string[]).includes(entry.kind);
        page.current = page.entries.slice(0, page.current).filter(known).length;
        page.entries = page.entries.filter(known);
        if (page.absorbed) {
          page.absorbed = page.absorbed.filter(known);
        }
      }

      shown(key: string): void {
        const page = this.state;
        const resumed =
          this._resumed &&
          page.key === key &&
          page.beat === page.shown;
        this._resumed = false;
        page.shown = (page.shown ?? 0) + 1;
        if (resumed) {
          page.beat = page.shown;
        }
      }

      holds(): boolean {
        const page = this.state;
        return page.beat !== undefined && page.beat === page.shown;
      }

      started(): void {
        this._resumed = this._loaded;
        this._loaded = false;
      }

      record(
        key: string,
        repeat: boolean,
        build: (before: readonly PageEntry[]) => PageRecord,
      ): void {
        const page = this.state;
        page.beat = page.shown;
        this._loaded = false;
        this._resumed = false;
        this._presented = undefined;
        const before = repeat
          ? [...page.entries.slice(0, page.current), ...(page.absorbed ?? [])]
          : page.entries;
        const { keep, entries } = build(before);
        const absorbed = before.slice(keep);
        page.entries = [...before.slice(0, keep), ...entries];
        page.current = keep;
        page.key = key;
        delete page.ending;
        if (absorbed.length > 0) {
          page.absorbed = absorbed;
        } else {
          delete page.absorbed;
        }
      }

      choose(index: number): void {
        const page = $._state.page;
        if (!page) {
          return;
        }
        const at = page.entries.findIndex(
          (entry, i) => i >= page.current && entry.kind === "options",
        );
        const option = at >= 0 ? page.entries[at]!.options?.[index] : undefined;
        if (!option) {
          return;
        }
        page.entries[at] = {
          ...page.entries[at],
          kind: "chosen",
          text: option.map(({ after, over, ...event }) => event),
        };
        delete page.entries[at]!.options;
        this.show(true);
      }

      end(ending: StoryEnding | null): void {
        if (ending) {
          this.state.ending = ending;
        } else if ($._state.page?.ending) {
          delete $._state.page.ending;
        } else {
          return;
        }
        this.sync(this._presented);
      }

      onChoose(choose: (index: number) => void): void {
        this._choose = choose;
      }

      focus(index: number | null): void {
        if ($.context?.system?.simulating) {
          return;
        }
        this._options.forEach((button, i) => {
          $.updateElement(button, {
            attributes: { "data-focused": i === index ? "" : null },
          });
        });
      }

      forget(): void {
        this._column = undefined;
        this._elements = [];
        this._rendered = [];
        this._options = [];
      }

      show(instant: boolean, time?: number): void {
        this._presented = { instant, time, lag: $._game.settledStoryLag() };
        this.sync(this._presented, undefined, true);
      }

      mounted(): void {
        this.sync(this._presented);
      }

      retime(from: number, to: number): void {
        if (this._presented?.time === from) {
          this._presented.time = to;
          this._presented.lag = $._game.settledStoryLag();
        }
      }

      restore(): void {
        this._presented = { instant: true };
        this.sync(this._presented, 0);
      }

      protected scroller(column: Element): Element | null {
        for (let el = column.parent; el; el = el.parent) {
          if (el.name.split(" ").includes(PAGE_SCROLLER)) {
            return el;
          }
        }
        return column.parent;
      }

      protected sync(
        presented?: { instant: boolean; time?: number; lag?: number },
        rewriteFrom?: number,
        fresh = false,
      ): void {
        if ($.context?.system?.simulating) {
          return;
        }
        const instant = presented?.instant ?? true;
        const time = fresh ? presented?.time : presented && $.replayTime(presented);
        const column = $.findElements(PAGE_COLUMN)[0];
        if (!column) {
          this.forget();
          return;
        }
        if (column !== this._column) {
          this.forget();
          this._column = column;
          const scroller = this.scroller(column);
          if (scroller) {
            $.updateElement(scroller, {
              attributes: { "data-follow": "end" },
            });
          }
        }
        const page = $._state.page;
        const current = page?.current ?? 0;
        const entries = this.withEnding(
          (page?.entries ?? []).slice(0, presented ? undefined : current),
        );
        const signatures = entries.map((entry) => JSON.stringify(entry));
        let kept = 0;
        while (
          kept < entries.length &&
          kept < this._rendered.length &&
          this._rendered[kept] === signatures[kept]
        ) {
          kept += 1;
        }
        for (let i = this._elements.length - 1; i >= kept; i -= 1) {
          $.destroyElement(this._elements[i]!);
        }
        this._elements.length = kept;
        this._rendered.length = kept;
        if (instant) {
          for (let i = rewriteFrom ?? current; i < kept; i += 1) {
            this.writeEntry(this._elements[i]!, entries[i]!, true);
          }
        }
        for (let i = kept; i < entries.length; i += 1) {
          const entry = entries[i]!;
          const typed = !instant && i >= current;
          this._elements.push(this.build(column, entry, i >= current, typed, time));
          this._rendered.push(signatures[i]!);
        }
      }

      protected build(
        column: Element,
        entry: PageEntry,
        current: boolean,
        typed: boolean,
        time?: number,
      ): Element {
        if (entry.kind === "rule") {
          return $.createElement(column, { type: "hr", name: "textstreamrule" });
        }
        if (entry.kind === "ending") {
          const ending = entry.ending ?? "out";
          return $.createElement(column, {
            name:
              ending === "error"
                ? "textstreamend alert"
                : "textstreamend muted",
            attributes: { role: "status" },
            content: { text: endingStatusText(ending) },
          });
        }
        if (entry.kind === "options") {
          const group = $.createElement(column, {
            name: "textstreamoptions",
            attributes: { role: "group", "aria-label": "Choices" },
          });
          const buttons = (entry.options ?? []).map((option, index) => {
            const button = $.createElement(group, {
              type: "button",
              name: "textstreamoption",
              attributes: { type: "button", ...(current ? {} : { disabled: "" }) },
            });
            $.createElement(button, { name: "text accent" });
            void $.text.writeElements(button.id, [button], option, !typed, time);
            if (current) {
              $.markHandler(button);
              $.enqueueUI(
                ObserveElementMessage.type.notification({
                  element: button.id,
                  event: "click",
                  stopPropagation: true,
                  once: false,
                }),
              );
              ($._events["click"] ??= {})[button.id] = () => {
                if (!$._game.ending) {
                  this._choose?.(index);
                }
              };
            }
            return button;
          });
          if (current) {
            this._options = buttons;
          }
          return group;
        }
        const names: Record<string, string> = {
          action: "textstreamaction",
          dialogue: "textstreamdialogue",
          heading: "textstreamheading muted",
          chosen: "textstreamchosen muted",
        };
        const el = $.createElement(column, { name: names[entry.kind] });
        if (entry.name) {
          $.createElement(el, {
            type: "span",
            name: "textstreamname accent",
            content: { text: entry.name },
          });
        }
        $.createElement(el, { name: "text" });
        this.writeEntry(el, entry, !typed, time);
        return el;
      }

      protected writeEntry(
        el: Element,
        entry: PageEntry,
        instant: boolean,
        time?: number,
      ): void {
        if (entry.kind === "options") {
          const buttons = el.children.filter((child) =>
            child.name.split(" ").includes("textstreamoption"),
          );
          buttons.forEach((button, index) => {
            const option = entry.options?.[index];
            if (option) {
              void $.text.writeElements(button.id, [button], option, instant, time);
            }
          });
          return;
        }
        if (!entry.text) {
          return;
        }
        void $.text.writeElements(
          el.id,
          [el],
          entry.text,
          instant,
          time,
          instant ? 0 : (entry.shown ?? 0),
        );
      }
    }
    return Page;
  })(this);

  Streams = (($) => {
    class Streams {
      protected _mounted = new Map<string, MountedStream[]>();

      protected _reveals = new Map<string, Presented>();

      protected _typing = new Map<StreamEntryView, Presented>();

      protected _typed = new WeakSet<Presented>();

      get active(): boolean {
        return this._mounted.size > 0;
      }

      setMountsAside(): () => void {
        const mounted = this._mounted;
        this._mounted = new Map();
        return () => {
          this._mounted = mounted;
        };
      }

      typed(): void {
        for (const [view, reveal] of this._typing) {
          this._typed.add(reveal);
          if ($.collectNodes(view.group).some((root) => $.attached(root))) {
            this.mark(view, "data-typing", null);
          }
        }
        this._typing.clear();
      }

      protected _presented?: { instant: boolean; time?: number; lag?: number };

      protected _beat?: StreamAheadLine;

      protected _closing = new Map<string, StreamState>();

      protected _loaded = false;

      protected _resumed = false;

      entries(layout: string, index = 0): readonly StreamEntry[] {
        return $._state.streams?.[streamKey(layout, index)]?.entries ?? [];
      }

      runLines(layout: string): number {
        const run = this.runOf(layout);
        return !run || run.ends ? 0 : run.lines;
      }

      protected runOf(layout: string): StreamRunState | undefined {
        const runs = $._state.streamRuns;
        return runs && Object.hasOwn(runs, layout) ? runs[layout] : undefined;
      }

      loaded(): void {
        this._loaded = true;
        this._reveals.clear();
        this._closing.clear();
        this._typing.clear();
        this._beat = undefined;
        for (const stream of Object.values($._state.streams ?? {})) {
          if (stream.next !== undefined) {
            continue;
          }
          stream.entries = stream.entries.map((entry, index) => ({ ...entry, id: index }));
          if (stream.absorbed) {
            stream.absorbed = stream.absorbed.map((entry, index) => ({
              ...entry,
              id: (stream.restart ? 0 : stream.current) + index,
            }));
          }
          stream.next = stream.entries.length - (stream.reserved ?? 0);
        }
      }

      started(): void {
        this._resumed = this._loaded;
        this._loaded = false;
      }

      shown(key: string): void {
        const resumed = this._resumed;
        this._resumed = false;
        if (!resumed) {
          return;
        }
        const beat = $.page.state.shown ?? 0;
        for (const stream of Object.values($._state.streams ?? {})) {
          if (stream.key === key && stream.beat === beat - 1) {
            stream.beat = beat;
          }
        }
      }

      record(instructions: Instructions, run?: StreamRun): void {
        this._presented = undefined;
        const sparkle = $._game.program?.sparkle;
        const events = Object.values(instructions.layout ?? {}).flat();
        const beat = $.page.state.shown ?? 0;
        const key = pageKey(instructions);
        const states = $._state.streams ?? {};
        const live: Record<string, StreamState> = {};
        const runs = new Map<string, StreamRunState>();
        const aheads = new Map<string, StreamAheadLine[]>();
        const ending = new Map(
          Object.entries(states).flatMap(([id, stream]): [string, StreamEntry][] =>
            stream.after && stream.beat !== beat && !instructions.hold ? [[id, stream.after]] : [],
          ),
        );
        const before = new Map([...ending.keys()].map((id) => [id, structuredClone(states[id]!)]));
        this._beat = aheadLine(instructions);
        for (const layout of $.openedLayoutsAfter(events)) {
          const own = events.filter((event) => event.name === layout);
          const closed = own.some((event) => event.control === LayoutVerb.close);
          const restarted =
            closed || own.some((event) => event.control === LayoutVerb.clear);
          const nodes = layoutStreams(sparkle, layout);
          const lane = run?.lanes.get(layout);
          const gathered = lane !== undefined;
          const taken = nodes.map((node, index) => {
            const at = { layout, index };
            const entry = this.entryFor(node, instructions, at);
            const pending = ending.get(streamKey(layout, index));
            return {
              entry,
              adds: entry !== undefined && !addsAfter(this.resolvedTemplate(node, entry, at)),
              joins: pending !== undefined && !this.continuesEntry(node, entry, pending, at),
            };
          });
          const adds = taken.some((line) => line.adds || line.joins);
          const entered = taken.some((line) => line.entry !== undefined);
          const member = adds || entered;
          const previous = this.runOf(layout);
          const repeated = nodes.some(
            (_, index) => states[streamKey(layout, index)]?.beat === beat,
          );
          const settings = streamSettings($._game, layout);
          const turns =
            settings.clear === "run" &&
            (!previous || Boolean(previous.ends) || Boolean(previous.unturned) || !entered);
          const clears = restarted || (turns && adds);
          const carry = clears ? settings.carry : undefined;
          const kept =
            repeated || instructions.hold
              ? ownEntry($._state.streamAhead, layout)
              : lane?.ahead.map(aheadLine);
          if (kept && kept.length > 0) {
            aheads.set(layout, kept);
          }
          if (repeated || instructions.hold) {
            if (previous) {
              runs.set(layout, previous);
            }
          } else if (member) {
            runs.set(layout, {
              lines: (restarted || !previous || previous.ends ? 0 : previous.lines) + 1,
              ...(!gathered || lane.ends ? { ends: true as const } : {}),
              ...(turns && !clears ? { unturned: true as const } : {}),
            });
          }
          const reserves = lane !== undefined && !(turns && !clears);
          nodes.forEach((node, index) => {
            const id = streamKey(layout, index);
            const at = { layout, index };
            const stream = states[id] ?? { entries: [], current: 0 };
            const repeat = stream.beat === beat || Boolean(instructions.hold);
            const endsAfter = (position: number, from: StreamEntry | undefined) => {
              let last = position;
              let entry = from;
              while (lane && last + 1 < lane.ahead.length) {
                const next = this.entryFor(node, lane.ahead[last + 1]!, at);
                if (!this.continuesEntry(node, next, entry, at)) {
                  break;
                }
                entry = next;
                last += 1;
              }
              return !lane || last >= lane.ahead.length - 1;
            };
            const ahead = repeat
              ? stream.entries.slice(stream.entries.length - (stream.reserved ?? 0))
              : lane && reserves
                ? lane.ahead.flatMap((next, position) => {
                    const entry = this.entryFor(node, next, at);
                    return entry &&
                      !entry.shown &&
                      (!endsAfter(position, entry) || !addsAfter(this.resolvedTemplate(node, entry, at)))
                      ? [entry]
                      : [];
                  })
                : [];
            this.recordStream(
              stream,
              node,
              instructions,
              {
                repeat,
                carry,
                closed,
                holdsOwn: reserves && !endsAfter(-1, this.entryFor(node, instructions, at)),
              },
              ahead,
              at,
            );
            stream.beat = beat;
            stream.key = key;
            live[id] = stream;
          });
        }
        this._closing.clear();
        for (const [id, stream] of before) {
          if ((!live[id] || live[id].restart?.closed) && this.joinPending(stream, streamAt(id))) {
            this._closing.set(id, stream);
          }
        }
        if (Object.keys(live).length > 0) {
          $._state.streams = live;
        } else {
          delete $._state.streams;
        }
        if (runs.size > 0) {
          $._state.streamRuns = Object.fromEntries(runs);
        } else {
          delete $._state.streamRuns;
        }
        if (aheads.size > 0) {
          $._state.streamAhead = Object.fromEntries(aheads);
        } else {
          delete $._state.streamAhead;
        }
      }

      protected recordStream(
        stream: StreamState,
        node: StreamNode,
        instructions: Instructions,
        options: { repeat: boolean; carry?: number; closed: boolean; holdsOwn: boolean },
        ahead: StreamEntry[],
        at: StreamAt,
      ): void {
        if (options.repeat && stream.ended) {
          return;
        }
        delete stream.ended;
        const started = stream.entries.slice(
          0,
          stream.entries.length - (stream.reserved ?? 0),
        );
        const line = this.entryFor(node, instructions, at);
        const continues = (last: StreamEntry | undefined): boolean =>
          this.continuesEntry(node, line, last, at);
        const ended = options.repeat ? stream.joined : stream.after;
        const carriedOn = !options.repeat && continues(ended) ? ended : undefined;
        const joining = carriedOn ? undefined : ended;
        const after = line !== undefined && addsAfter(this.resolvedTemplate(node, line, at));
        const extendsLast = (entries: readonly StreamEntry[]): boolean =>
          !after && !ended && continues(entries[entries.length - 1]);
        const restart: StreamRestart | undefined = options.repeat
          ? stream.restart
          : options.closed
            ? { carried: 0, closed: true }
            : options.carry !== undefined
              ? {
                  carried: Math.min(
                    extendsLast(started) ? Math.max(options.carry, 1) : options.carry,
                    started.length,
                  ),
                }
              : undefined;
        const before = (
          !options.repeat
            ? started
            : restart
              ? (stream.absorbed ?? [])
              : [...started.slice(0, stream.current), ...(stream.absorbed ?? [])]
        ).filter((kept) => kept.id === undefined || kept.id !== joining?.id);
        const extended = !restart?.closed && extendsLast(before) ? before[before.length - 1] : undefined;
        const head = restart
          ? before
              .slice(before.length - restart.carried)
              .map((kept): StreamEntry => ({ ...kept, carried: true }))
          : before;
        const joined = restart?.closed ? undefined : joining;
        let next = stream.next ?? 0;
        const id =
          extended?.id ??
          (options.repeat
            ? after
              ? stream.after?.id
              : stream.entries[stream.current]?.id
            : undefined) ??
          carriedOn?.id ??
          next;
        if (line && !options.repeat && !extended && !carriedOn) {
          next = id + 1;
        }
        const entry: StreamEntry | undefined = line && {
          ...line,
          id,
          ...(extended && (restart || extended.carried) ? { carried: true as const } : {}),
        };
        const reserved = options.repeat
          ? ahead
          : [
              ...(after && entry && options.holdsOwn ? [entry] : []),
              ...ahead.map((upcoming, index): StreamEntry => ({ ...upcoming, id: next + index })),
            ];
        if (restart && !options.repeat) {
          stream.cleared = (stream.cleared ?? 0) + 1;
        }
        const keep = extended ? head.length - 1 : head.length;
        const absorbed = restart ? before : before.slice(keep);
        stream.entries = [
          ...head.slice(0, keep),
          ...(joined ? [joined] : []),
          ...(entry && !after ? [entry] : []),
          ...reserved,
        ];
        stream.current = keep + (joined ? 1 : 0);
        stream.next = next;
        if (restart) {
          stream.restart = restart;
        } else {
          delete stream.restart;
        }
        if (reserved.length > 0) {
          stream.reserved = reserved.length;
        } else {
          delete stream.reserved;
        }
        if (after && entry) {
          stream.after = entry;
        } else {
          delete stream.after;
        }
        if (joined) {
          stream.joined = joined;
        } else {
          delete stream.joined;
        }
        const keptIds = new Set(head.slice(0, keep).map((kept) => kept.id));
        for (const key of Object.keys(stream.styles ?? {})) {
          if (!keptIds.has(Number(key))) {
            delete stream.styles![Number(key)];
          }
        }
        if (absorbed.length > 0) {
          stream.absorbed = absorbed;
        } else {
          delete stream.absorbed;
        }
      }

      protected continuesEntry(
        node: StreamNode,
        line: StreamEntry | undefined,
        last: StreamEntry | undefined,
        at: StreamAt,
      ): boolean {
        return Boolean(
          line?.shown &&
            last &&
            this.resolvedTemplate(node, last, at) === this.resolvedTemplate(node, line, at) &&
            Object.keys(line.shown).every((target) => last.text[target]),
        );
      }

      resolvedTemplate(node: StreamNode, entry: StreamEntry, at: StreamAt): ElementNode | undefined {
        if (entry.templateKey === undefined) {
          return node.templates[entry.template];
        }
        return (
          findTemplate(node.templates, entry.template, entry.templateKey) ??
          node.templates[
            this.templateFor(
              node,
              {
                text: entry.text,
                ...(entry.variant ? { variant: entry.variant } : {}),
                ...(entry.speaker ? { speaker: { character: entry.speaker } } : {}),
              } as Instructions,
              at,
            )
          ]
        );
      }

      envOf(layout: string, template: ElementNode): ReactiveEnv {
        const sparkle = $._game.program?.sparkle;
        const index = layoutStreams(sparkle, layout).findIndex((node) => node.templates.includes(template));
        return index < 0 ? {} : this.scopeEnv({ layout, index });
      }

      protected scopeEnv(at: StreamAt): ReactiveEnv {
        const scope = this._mounted.get(streamKey(at.layout, at.index))?.[0]?.scope;
        return scope ? scope.env : {};
      }

      templateFor(node: StreamNode, instructions: Instructions, at: StreamAt): number {
        const sparkle = $._game.program?.sparkle;
        const scope = this._mounted.get(streamKey(at.layout, at.index))?.[0]?.scope;
        let env: ReactiveEnv | undefined;
        const envOf = () => (env ??= this.scopeEnv(at));
        const caller = scope?.slots ? $.slotCaller(scope.slots) : layoutStreamCallers(sparkle, at.layout)[at.index];
        const cueParenTarget = $.context?.config?.["interpreter"]?.fallbacks?.text_cue;
        return streamTemplate(node, instructions, {
          labelOf: (child, key) => $.templateLabel(child, key, envOf),
          ...(sparkle?.components ? { components: sparkle.components } : {}),
          ...(caller ? { caller } : {}),
          ...(cueParenTarget ? { cueParenTarget } : {}),
        });
      }

      protected entryFor(
        node: StreamNode,
        instructions: Instructions,
        at: StreamAt,
      ): StreamEntry | undefined {
        const text = Object.fromEntries(
          Object.entries(instructions.text ?? {}).filter(
            ([target]) => !target.startsWith("choice "),
          ),
        );
        const cueParenTarget = $.context?.config?.["interpreter"]?.fallbacks?.text_cue;
        if (!writesWords(text, cueParenTarget)) {
          return undefined;
        }
        const template = this.templateFor(node, instructions, at);
        if (template < 0) {
          return undefined;
        }
        const entry: StreamEntry = { template, templateKey: templateSignature(node.templates[template]!), text };
        if (instructions.variant) {
          entry.variant = instructions.variant;
        }
        if (instructions.speaker?.character) {
          entry.speaker = instructions.speaker.character;
        }
        const shown = Object.fromEntries(
          Object.entries(instructions.extended ?? {}).filter(
            ([target, count]) => count > 0 && text[target],
          ),
        );
        if (Object.keys(shown).length > 0) {
          entry.shown = shown;
        }
        return entry;
      }

      mounted(stream: MountedStream): void {
        const mounts = (this._mounted.get(stream.key) ?? []).filter((m) =>
          $.attached(m.element),
        );
        mounts.push(stream);
        this._mounted.set(stream.key, mounts);
        if (!$.context?.system?.simulating) {
          this.render(stream, this._presented, 0);
        }
      }

      forget(): void {
        this._mounted.clear();
        this._closing.clear();
        this._typing.clear();
      }

      rewriteHeld(affected: (el: Element) => boolean): void {
        for (const [el, room] of $._heldRoom) {
          if (affected(el)) {
            room.signature = "";
          }
        }
        this.hold();
      }

      hold(settled?: Element): void {
        if ($.context?.system?.simulating) {
          return;
        }
        const plan = new Map<Element, { target: string; events: TextInstruction[] }>();
        for (const [layout, ahead] of Object.entries($._state.streamAhead ?? {})) {
          const mounted = $._mountedLayouts.get(layout);
          const root = mounted?.element;
          if (!root || !$.partTargetLive(root)) {
            continue;
          }
          const host = mounted.screen ? $._mountedScreens.get(mounted.screen)?.element : undefined;
          const others = host
            ? [...$._mountedLayouts]
                .filter(([name, other]) => name !== layout && $.isWithin(other.element, host))
                .map(([, other]) => other.element)
            : [];
          const owns = (el: Element) =>
            $.isWithin(el, root) ||
            (host !== undefined &&
              $.isWithin(el, host) &&
              !others.some((other) => $.isWithin(el, other)));
          const claimed = new Set<Element>();
          const lines = this._beat ? [this._beat, ...ahead] : ahead;
          const first = lines.length - ahead.length;
          for (const [index, { text, ...line }] of lines.entries()) {
            for (const [target, events] of Object.entries(text)) {
              if (target.startsWith("choice ")) {
                continue;
              }
              for (const el of $.lineTargets(target, line)) {
                if (claimed.has(el) || !owns(el)) {
                  continue;
                }
                claimed.add(el);
                if (
                  index >= first &&
                  $.contentsOf(el).size === 0 &&
                  (el === settled || (!$._leaving.has(el) && !$._presence.get(el)?.leave))
                ) {
                  plan.set(el, { target, events });
                }
              }
            }
          }
        }
        const held = $._heldRoom;
        for (const [el, room] of [...held]) {
          const next = plan.get(el);
          if (next && $.attached(el) && room.signature === JSON.stringify(next)) {
            plan.delete(el);
            continue;
          }
          held.delete(el);
          if (!next && $.attached(el)) {
            $.updateElement(el, {
              ...($.contentsOf(el).size === 0 ? { style: { display: "none" } } : {}),
              attributes: { text: null, [HELD_ROOM_ATTRIBUTE]: null },
            });
            $.flushUIBatch();
            void $.emitSettled(
              WriteTextMessage.type.request({
                target: room.target,
                instructions: [],
                instant: true,
                elements: [el.id],
              }),
            );
          }
        }
        for (const [el, next] of plan) {
          held.set(el, { target: next.target, signature: JSON.stringify(next) });
          $.noteHidden(el, true);
          $.updateElement(el, {
            style: { display: null },
            attributes: {
              text: next.events.map((event) => event.text).join(""),
              [HELD_ROOM_ATTRIBUTE]: "",
              [PRESENCE_ATTRIBUTE]: null,
            },
          });
          $.flushUIBatch();
          void $.emitSettled(
            WriteTextMessage.type.request({
              target: next.target,
              instructions: [],
              instant: true,
              elements: [el.id],
            }),
          );
          const heldTextEffects = $.textEffectsFor(next.events);
          void $.emitSettled(
            WriteTextMessage.type.request({
              target: next.target,
              instructions: next.events,
              ...(heldTextEffects ? { textEffects: heldTextEffects } : {}),
              instant: false,
              held: true,
              elements: [el.id],
            }),
          );
        }
      }

      waits(el: Element): boolean {
        if (!$.insideStream(el)) {
          return true;
        }
        for (const mounts of this._mounted.values()) {
          for (const mount of mounts) {
            const view = this.waiting(mount);
            if (
              view &&
              $.collectNodes(view.group).some((root) => {
                for (let node: Element | null = el; node; node = node.parent) {
                  if (node === root) {
                    return true;
                  }
                }
                return false;
              })
            ) {
              return true;
            }
          }
        }
        return false;
      }

      protected waiting(mount: MountedStream): StreamEntryView | undefined {
        const stream = $._state.streams?.[mount.key];
        if (!stream || stream.entries.length - (stream.reserved ?? 0) <= stream.current) {
          return undefined;
        }
        return mount.entries[stream.current];
      }

      protected saveEntryMap(
        field: "styles" | "attributes",
        target: string,
        values: Record<string, string | null> | null,
        waiting: boolean,
      ): void {
        for (const stream of Object.values($._state.streams ?? {})) {
          const waitingId = stream.entries[stream.current]?.id;
          const ids = waiting
            ? stream.entries.length - (stream.reserved ?? 0) > stream.current &&
              waitingId !== undefined
              ? [waitingId]
              : []
            : Object.keys(stream[field] ?? {})
                .map(Number)
                .filter((id) => stream[field]?.[id]?.[target]);
          for (const id of ids) {
            const map = (stream[field] ??= {});
            const entries = (map[id] ??= {});
            if (!values) {
              delete entries[target];
              continue;
            }
            const state = (entries[target] ??= {});
            for (const [k, v] of Object.entries(values)) {
              state[k] = v ?? "";
            }
          }
        }
      }

      entryKeys(field: "styles" | "attributes", target: string): Set<string> {
        const keys = new Set<string>();
        for (const stream of Object.values($._state.streams ?? {})) {
          for (const entry of Object.values(stream[field] ?? {})) {
            Object.keys(entry[target] ?? {}).forEach((key) => keys.add(key));
          }
        }
        return keys;
      }

      saveEntryStyle(
        target: string,
        style: Record<string, string | null> | null,
        waiting: boolean,
      ): void {
        this.saveEntryMap("styles", target, style, waiting);
      }

      saveEntryAttributes(
        target: string,
        attributes: Record<string, string | null> | null,
        waiting: boolean,
      ): void {
        this.saveEntryMap("attributes", target, attributes, waiting);
      }

      protected applyEntryMap(
        field: "styles" | "attributes",
        mount: MountedStream,
        view: StreamEntryView,
        index: number,
        within?: (element: Element) => boolean,
      ): void {
        const stream = $._state.streams?.[mount.key];
        const id = stream?.entries[index]?.id;
        const savedMap = id === undefined ? undefined : stream?.[field]?.[id];
        if (!savedMap) {
          return;
        }
        const roots = $.collectNodes(view.group);
        for (const [target, saved] of Object.entries(savedMap)) {
          const patch = Object.fromEntries(
            Object.entries(saved).map(([k, v]) => [k, v || null]),
          );
          for (const root of roots) {
            for (const el of root.isMatch(target)
              ? [root, ...$.searchForAll(root, target)]
              : $.searchForAll(root, target)) {
              if (within && !within(el)) {
                continue;
              }
              if (field === "styles") {
                $.updateElement(el, { style: patch });
              } else {
                $.updateElementUncounted(el, { attributes: patch });
              }
            }
          }
        }
      }

      protected applyAttributes(
        mount: MountedStream,
        view: StreamEntryView,
        index: number,
        within?: (element: Element) => boolean,
      ): void {
        this.applyEntryMap("attributes", mount, view, index, within);
      }

      protected applyStyles(
        mount: MountedStream,
        view: StreamEntryView,
        index: number,
        within?: (element: Element) => boolean,
      ): void {
        this.applyEntryMap("styles", mount, view, index, within);
      }

      show(instant: boolean, time?: number): void {
        this._presented = { instant, time, lag: $._game.settledStoryLag() };
        this.sync(this._presented, undefined, !instant, true);
        this.hold();
        if (!$.context?.system?.simulating && this.ended()) {
          this.clearEnded();
        }
      }

      restore(): void {
        this._closing.clear();
        this._presented = { instant: true };
        this.sync(this._presented, 0);
        this.hold();
      }

      protected sync(
        presented: { instant: boolean; time?: number; lag?: number },
        rewriteFrom?: number,
        arriving = false,
        fresh = false,
      ): void {
        if ($.context?.system?.simulating) {
          return;
        }
        for (const [key, mounts] of [...this._mounted]) {
          const live = mounts.filter((m) => $.attached(m.element));
          if (live.length === 0) {
            this._mounted.delete(key);
            continue;
          }
          this._mounted.set(key, live);
          for (const mount of live.filter((m) => $.partTargetLive(m.element))) {
            this.render(mount, presented, rewriteFrom, arriving, fresh);
          }
        }
      }

      protected render(
        mount: MountedStream,
        presented?: { instant: boolean; time?: number; lag?: number },
        rewriteFrom?: number,
        arriving = false,
        fresh = false,
        stream = $._state.streams?.[mount.key],
      ): void {
        if (mount.awaitingLeave) {
          return;
        }
        const current = stream?.current ?? 0;
        const entries = (stream?.entries ?? []).slice(
          0,
          presented ? undefined : current,
        );
        const instant = presented?.instant ?? true;
        const time = presented?.time;
        const epoch = `${stream?.cleared ?? 0}:`;
        const signatures = entries.map((entry) => this.signatureOf(stream, entry));
        let kept = 0;
        while (
          kept < entries.length &&
          kept < mount.rendered.length &&
          mount.rendered[kept] === signatures[kept]
        ) {
          kept += 1;
        }
        const restarted = mount.rendered.some(
          (signature) => !signature.startsWith(epoch),
        );
        let shown = restarted ? 0 : mount.entries.length;
        if (restarted) {
          const beat = $.composingBeat();
          const carried = this.carryOver(mount, entries, signatures, beat);
          if (beat && carried.waits) {
            const origins =
              arriving && !instant && $.moving()
                ? this.holdOrigins(mount, entries.slice(0, entries.length - (presented ? (stream?.reserved ?? 0) : 0)))
                : new Set<Element>();
            this.enterAfterLeave(beat, mount, (settled) => {
              const shownNow = settled ? { instant: true } : (this._presented ?? presented);
              const growing = mount.growing?.reused ? mount.growing.index : undefined;
              mount.growing = undefined;
              if (growing !== undefined) {
                this.continueInPlace(mount, growing, shownNow, fresh);
              }
              this.render(mount, shownNow, rewriteFrom, arriving && !settled, fresh);
              this.unmarkAfterCompose(origins, STREAM_ORIGIN_ATTRIBUTE);
            });
            return;
          }
          ({ kept, shown } = carried);
          if (carried.continues !== undefined) {
            this.continueInPlace(mount, carried.continues, presented, fresh);
          }
        } else {
          for (let i = mount.entries.length - 1; i >= kept; i -= 1) {
            for (const root of $.collectNodes(mount.entries[i]!.group)) {
              $.destroyElement(root);
            }
          }
        }
        mount.entries.length = kept;
        mount.rendered.length = kept;
        const started = entries.length - (presented ? (stream?.reserved ?? 0) : 0);
        const joined = stream?.joined?.id;
        const joins = (i: number) =>
          joined !== undefined &&
          entries[i]?.id === joined &&
          !instant &&
          arriving &&
          $.moving() &&
          $.styled("show", [mount.element]);
        for (let i = 0; i < Math.min(kept, started); i += 1) {
          const view = mount.entries[i]!;
          if (!view.reserved) {
            continue;
          }
          view.reserved = false;
          if (mount.bottom) {
            this.mark(view, STREAM_RESERVED_ATTRIBUTE, null);
          }
          const travels =
            !instant && arriving && $.moving() && (entries[i]!.id === joined || i >= current) && this.travel(mount, view, entries[i]!);
          if (joins(i)) {
            this.write(mount, i, entries[i]!, { complete: true });
            this.arriveView(view, travels ? "leave" : "move");
            continue;
          }
          this.showReserved(view);
          if (instant) {
            if (i < (rewriteFrom ?? current)) {
              this.write(mount, i, entries[i]!, { complete: true });
            }
            continue;
          }
          const atOnce = i < current;
          this.write(
            mount,
            i,
            entries[i]!,
            atOnce ? { complete: true } : { complete: false, time },
          );
          if (!atOnce && arriving && $.moving() && $.styled("show", [mount.element])) {
            this.arriveView(view, travels ? "leave" : "arrive");
          }
        }
        if (instant) {
          for (let i = rewriteFrom ?? current; i < Math.min(kept, started); i += 1) {
            this.write(mount, i, entries[i]!, { complete: true });
            this.applyStyles(mount, mount.entries[i]!, i);
            this.applyAttributes(mount, mount.entries[i]!, i);
          }
        }
        for (let i = kept; i < entries.length; i += 1) {
          const entry = entries[i]!;
          const view = this.build(mount, entry);
          mount.entries.push(view);
          mount.rendered.push(signatures[i]!);
          if (i < started) {
            this.restate(view, null);
          }
          this.applyStyles(mount, view, i);
          this.applyAttributes(mount, view, i);
          if (entry.carried) {
            this.mark(view, "data-carried", "");
          }
          if (i >= started) {
            view.reserved = true;
            this.restate(view, "hidden", mount.bottom);
            this.write(mount, i, entry, { complete: false, held: true });
            continue;
          }
          const reveal = this._reveals.get(this.revealKey(mount, i));
          const shownBefore = reveal ? reveal.complete : !presented || i < current;
          const atOnce = Boolean(presented?.instant) || shownBefore;
          this.write(
            mount,
            i,
            entry,
            atOnce
              ? { complete: true }
              : (reveal ?? { complete: false, time, lag: presented?.lag }),
            undefined,
            fresh && (!reveal || (reveal.time === time && reveal.lag === presented?.lag)),
          );
          const travels =
            arriving && i >= shown && $.moving() && ((!instant && entry.id === joined) || !atOnce) && this.travel(mount, view, entry);
          if (i >= shown && joins(i)) {
            this.arriveView(view, travels ? "leave" : "move");
          } else if (
            !atOnce &&
            arriving &&
            i >= shown &&
            $.moving() &&
            $.styled("show", [mount.element])
          ) {
            this.arriveView(view, travels ? "leave" : "arrive");
          }
        }
        const live = new Set(mount.rendered.map((_, i) => this.revealKey(mount, i)));
        for (const key of this._reveals.keys()) {
          if (key.startsWith(`${mount.key}\n`) && !live.has(key)) {
            this._reveals.delete(key);
          }
        }
        const latest = mount.entries[Math.min(mount.entries.length, started) - 1];
        if (latest !== mount.latest) {
          if (mount.latest && mount.entries.includes(mount.latest)) {
            this.mark(mount.latest, "data-latest", null);
          }
          if (latest) {
            this.mark(latest, "data-latest", "");
          }
          mount.latest = latest;
        }
        mount.entries.forEach((view, index) => {
          const speaker = entries[index]?.speaker;
          const repeated = Boolean(speaker) && entries[index - 1]?.speaker === speaker;
          if (repeated !== Boolean(view.repeated)) {
            view.repeated = repeated;
            this.mark(view, "data-speaker-repeated", repeated ? "" : null);
          }
        });
      }

      protected signatureOf(stream: StreamState | undefined, entry: StreamEntry): string {
        const { carried: _carried, ...shown } = entry;
        return `${stream?.cleared ?? 0}:${shown.id}:${JSON.stringify(shown)}`;
      }

      protected carryOver(
        mount: MountedStream,
        entries: readonly StreamEntry[],
        signatures: readonly string[],
        beat?: BeatWait,
      ): { kept: number; shown: number; waits: boolean; continues?: number } {
        const leading = entries.findIndex((entry) => !entry.carried);
        const count = leading < 0 ? entries.length : leading;
        const idOf = (signature: string) => signature.split(":", 2)[1];
        const content = (signature: string) =>
          signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1);
        const viewOf = new Map(mount.rendered.map((signature, index) => [idOf(signature), index]));
        const found = signatures.slice(0, count).map((signature) => viewOf.get(idOf(signature)));
        const keeps = new Set(
          found.every((index): index is number => index !== undefined) ? found : [],
        );
        const views = [...keeps].map((index) => mount.entries[index]!);
        const previous = [...keeps].map((index) => mount.rendered[index]!);
        let leaving = false;
        for (let i = mount.entries.length - 1; i >= 0; i -= 1) {
          if (!keeps.has(i) && $.removeGroup(mount.entries[i]!.group, true).length > 0) {
            leaving = true;
          }
        }
        const waits = leaving && beat !== undefined;
        mount.entries.splice(0, mount.entries.length, ...views);
        mount.rendered.splice(0, mount.rendered.length, ...signatures.slice(0, views.length));
        const extended = views.length - 1;
        const grows = extended >= 0 && content(signatures[extended]!) !== content(previous[extended]!);
        const before = grows ? (JSON.parse(content(previous[extended]!)) as StreamEntry) : undefined;
        const reused =
          before !== undefined &&
          before.speaker === entries[extended]!.speaker &&
          before.variant === entries[extended]!.variant;
        if (waits) {
          if (before) {
            mount.growing = { index: extended, shown: before, reused };
            if (!reused) {
              const signature = signatures[extended]!;
              mount.rendered[extended] = signature.slice(0, signature.indexOf(":") + 1);
            }
          }
          return { kept: views.length, shown: 0, waits };
        }
        for (const view of views) {
          this.mark(view, "data-carried", "");
        }
        if (reused) {
          return { kept: views.length, shown: 0, waits, continues: extended };
        }
        if (grows) {
          for (const root of $.collectNodes(views[extended]!.group)) {
            $.destroyElement(root);
          }
          return { kept: extended, shown: extended + 1, waits };
        }
        return { kept: views.length, shown: 0, waits };
      }

      protected continueInPlace(
        mount: MountedStream,
        index: number,
        presented: { instant: boolean; time?: number; lag?: number } | undefined,
        fresh: boolean,
      ): void {
        const entry = $._state.streams?.[mount.key]?.entries[index];
        const view = mount.entries[index];
        if (!entry || !view) {
          return;
        }
        this.write(
          mount,
          index,
          entry,
          presented?.instant ?? true
            ? { complete: true }
            : { complete: false, time: presented?.time, lag: presented?.lag },
          undefined,
          fresh,
        );
        this.applyStyles(mount, view, index);
        this.applyAttributes(mount, view, index);
      }

      protected enterAfterLeave(
        beat: BeatWait,
        mount: MountedStream,
        resume: (settled: boolean) => void,
      ): void {
        mount.awaitingLeave = true;
        let entered = false;
        const enter = (settled: boolean) => {
          if (entered) {
            return;
          }
          entered = true;
          mount.awaitingLeave = false;
          if (!$.attached(mount.element)) {
            return;
          }
          const composing = $._compose;
          if (!settled && composing && !composing.beat) {
            composing.adopted = beat;
          }
          const entries = $._state.streams?.[mount.key]?.entries ?? [];
          mount.entries.forEach((view, index) => {
            if (entries[index]?.carried) {
              this.mark(view, "data-carried", "");
            }
          });
          resume(settled);
        };
        $.own(beat, {
          phase: "leave",
          removes: true,
          resumes: true,
          ahead: true,
          start: () => ($.leavesEnded(beat, new Set(), false) ?? Promise.resolve()).then(() => new Set<Element>()),
          finish: () => enter(false),
          settle: () => enter(true),
        });
      }

      remounted(
        replaced: (el: Element) => boolean,
        rebuilt: (el: Element) => boolean,
        holdsRebuilt: (el: Element) => boolean,
      ): void {
        for (const mounts of this._mounted.values()) {
          for (const mount of mounts) {
            if (replaced(mount.element)) {
              continue;
            }
            const restore = holdsRebuilt(mount.element);
            const stream = $._state.streams?.[mount.key];
            const entries = stream?.entries ?? [];
            mount.entries.forEach((view, index) => {
              const shown =
                mount.awaitingLeave && mount.growing?.index === index ? mount.growing.shown : undefined;
              const entry = shown ?? entries[index];
              if (!entry || (!shown && mount.rendered[index] !== this.signatureOf(stream, entry))) {
                return;
              }
              if (restore) {
                this.applyStyles(mount, view, index, rebuilt);
                this.applyAttributes(mount, view, index, rebuilt);
              }
              const reveal = (!shown && this._reveals.get(this.revealKey(mount, index))) || {
                complete: true,
              };
              if (this.write(mount, index, entry, reveal, replaced)) {
                if (view === mount.latest) {
                  this.mark(view, "data-latest", "");
                }
                if (mount.awaitingLeave ? view.carried : entry.carried) {
                  this.mark(view, "data-carried", "");
                }
                if (view.repeated) {
                  this.mark(view, "data-speaker-repeated", "");
                }
                if (this._typing.has(view)) {
                  this.mark(view, "data-typing", "");
                }
              }
            });
          }
        }
      }

      protected arriveView(view: StreamEntryView, phase: MotionPhase = "arrive"): void {
        const roots = $.collectNodes(view.group);
        for (const root of roots) {
          $.updateElement(root, { attributes: $.presenceMark(root, true) });
        }
        const joins = phase === "move";
        const beat = $.composingBeat();
        if (!beat) {
          if (joins) {
            this.unhide(view);
          }
          void $.present(roots, "show", undefined, null);
          return;
        }
        $.own(beat, {
          phase,
          ahead: true,
          start: () => {
            if (joins) {
              this.unhide(view);
            }
            return $.present($.collectNodes(view.group), "show", undefined, null, beat);
          },
          finish: () => {},
          settle: () => {
            if (joins) {
              this.unhide(view);
            }
            for (const root of $.collectNodes(view.group)) {
              $.updateElement(root, { attributes: { [PRESENCE_ATTRIBUTE]: null } });
            }
          },
        });
      }

      protected travel(mount: MountedStream, view: StreamEntryView, entry: StreamEntry): boolean {
        const own = new Set($.collectNodes(view.group));
        const origin = this.originOf(mount, entry, own);
        if (!origin) {
          return false;
        }
        for (const el of own) {
          $.updateElement(el, { style: { visibility: null }, attributes: { [STREAM_FROM_ATTRIBUTE]: origin.id } });
        }
        this.unmarkAfterCompose(own, STREAM_FROM_ATTRIBUTE);
        return true;
      }

      protected holdOrigins(mount: MountedStream, entries: readonly StreamEntry[]): Set<Element> {
        const origins = new Set(
          entries.flatMap((entry) => (entry.carried ? [] : [this.originOf(mount, entry, new Set())])).filter(
            (origin): origin is Element => origin !== undefined,
          ),
        );
        for (const origin of origins) {
          $.updateElement(origin, { attributes: { [STREAM_ORIGIN_ATTRIBUTE]: "" } });
        }
        return origins;
      }

      protected unmarkAfterCompose(elements: ReadonlySet<Element>, attribute: string): void {
        $.afterCompose(() =>
          $.afterLeave(() => {
            for (const el of elements) {
              if ($.attached(el)) {
                $.updateElement(el, { attributes: { [attribute]: null } });
              }
            }
          }),
        );
      }

      protected originOf(mount: MountedStream, entry: StreamEntry, own: ReadonlySet<Element>): Element | undefined {
        const word = fromWord(this.resolvedTemplate(mount.node, entry, mount.at));
        const root = $._mountedLayouts.get(mount.at.layout)?.element;
        if (!word || !root) {
          return undefined;
        }
        const find = (el: Element): Element | undefined => {
          for (const child of el.children) {
            if (own.has(child)) {
              continue;
            }
            if (child.name.split(" ").includes(word)) {
              return child;
            }
            const found = find(child);
            if (found) {
              return found;
            }
          }
          return undefined;
        };
        return find(root);
      }

      protected joinPending(stream: StreamState, at: StreamAt): boolean {
        const node = layoutStreams($._game.program?.sparkle, at.layout)[at.index];
        if (!stream.after || !node) {
          return false;
        }
        this.recordStream(
          stream,
          node,
          {} as Instructions,
          { repeat: false, closed: false, holdsOwn: false },
          [],
          at,
        );
        stream.ended = true;
        return true;
      }

      end(): void {
        const joined = Object.entries($._state.streams ?? {}).filter(([id, stream]) =>
          this.joinPending(stream, streamAt(id)),
        );
        if ($.context?.system?.simulating || !this.ended()) {
          return;
        }
        const composed = $.beginCompose("display") ? $._compose : undefined;
        this.clearEnded();
        for (const [id, stream] of joined) {
          this.joinNow(id, stream);
        }
        if (composed) {
          $.sendCompose(composed);
        }
      }

      protected ended(): boolean {
        return Object.values($._state.streams ?? {}).some((stream) => stream.ended);
      }

      protected clearEnded(): void {
        void $.text.change("line clear", $.getTransientTargets());
        this.finishLeaves(this.outsideStreams());
      }

      joinBeforeClose(layout: string, instant: boolean): Promise<unknown> | undefined {
        const joined = [...this._closing].filter(([key]) => streamAt(key).layout === layout);
        for (const [key] of joined) {
          this._closing.delete(key);
        }
        const root = $._mountedLayouts.get(layout)?.element;
        if (instant || joined.length === 0 || !root || $.context?.system?.simulating) {
          return undefined;
        }
        const outside = this.outsideStreams();
        const within = (el: Element) => $.isWithin(el, root) && outside(el);
        this.finishLeaves(within);
        for (const target of $.getTransientTargets()) {
          $.text.empty(target, within);
        }
        let travels = false;
        for (const [key, stream] of joined) {
          this.joinNow(key, stream);
          travels = this.travelJoined(key, stream) || travels;
        }
        if (!travels) {
          return undefined;
        }
        $.flushUIBatch();
        return $.emitSettled(LayoutMotionMessage.type.request({}));
      }

      protected travelJoined(key: string, stream: StreamState): boolean {
        const entry = stream.joined;
        if (!entry || !$._compose || !$.composingBeat() || !$.moving()) {
          return false;
        }
        let travels = false;
        for (const mount of (this._mounted.get(key) ?? []).filter((m) => $.attached(m.element))) {
          const index = mount.rendered.findIndex((signature) => Number(signature.split(":", 2)[1]) === entry.id);
          const view = index < 0 ? undefined : mount.entries[index];
          travels = (view !== undefined && this.travel(mount, view, entry)) || travels;
        }
        return travels;
      }

      protected joinNow(key: string, stream: StreamState): void {
        const kept = new Set(stream.entries.map((entry) => entry.id));
        for (const mount of (this._mounted.get(key) ?? []).filter((m) => $.attached(m.element))) {
          for (let i = mount.entries.length - 1; i >= 0; i -= 1) {
            if (!kept.has(Number(mount.rendered[i]?.split(":", 2)[1]))) {
              for (const root of $.collectNodes(mount.entries[i]!.group)) {
                $.destroyElement(root);
              }
              mount.entries.splice(i, 1);
              mount.rendered.splice(i, 1);
            }
          }
          this.render(mount, { instant: true }, undefined, false, false, stream);
        }
      }

      protected outsideStreams(): (el: Element) => boolean {
        const mounts = [...this._mounted.values()].flat().map((mount) => mount.element);
        return (el) => !mounts.some((mount) => $.isWithin(el, mount));
      }

      protected finishLeaves(within: (el: Element) => boolean): void {
        for (const [el, leave] of [...$._leaving]) {
          if (leave.kind === "text" && within(el)) {
            $._leaving.delete(el);
            leave.hide(false);
          }
        }
        for (const [el, motion] of [...$._presence]) {
          if (motion.presence === "hide" && motion.leave?.kind === "text" && within(el)) {
            $._presence.delete(el);
            motion.leave.hide(false);
          }
        }
      }

      retime(from: number, to: number): void {
        for (const reveal of [...this._reveals.values(), this._presented]) {
          if (reveal?.time === from) {
            reveal.time = to;
            reveal.lag = $._game.settledStoryLag();
          }
        }
      }

      protected revealKey(mount: MountedStream, index: number): string {
        return `${mount.key}\n${index}\n${mount.rendered[index]}`;
      }

      protected restate(
        view: StreamEntryView,
        visibility: "hidden" | null,
        reserved = false,
      ): void {
        for (const root of $.collectNodes(view.group)) {
          $.updateElement(root, {
            style: { visibility },
            attributes: reserved
              ? { "data-latest": null, [STREAM_RESERVED_ATTRIBUTE]: "" }
              : { "data-latest": null },
          });
        }
      }

      protected unhide(view: StreamEntryView): void {
        for (const root of $.collectNodes(view.group)) {
          $.updateElement(root, { style: { visibility: null } });
        }
      }

      protected showReserved(view: StreamEntryView): void {
        const show = () => this.unhide(view);
        const beat = $.composingBeat();
        if (!beat) {
          show();
          return;
        }
        $.own(beat, {
          phase: "arrive",
          start: () => {
            show();
            return Promise.resolve();
          },
          finish: () => {},
          settle: show,
        });
      }

      protected mark(
        view: StreamEntryView,
        attribute:
          | "data-latest"
          | "data-carried"
          | "data-typing"
          | "data-speaker-repeated"
          | typeof STREAM_RESERVED_ATTRIBUTE,
        value: string | null,
      ): void {
        if (attribute === "data-carried") {
          view.carried = value !== null;
        }
        for (const root of $.collectNodes(view.group)) {
          $.updateElement(root, { attributes: { [attribute]: value } });
        }
      }

      protected writeAvatar(
        view: StreamEntryView,
        roots: Element[],
        entry: StreamEntry,
        replaced?: (el: Element) => boolean,
      ): void {
        const character = entry.speaker
          ? (getContextEntry($.context, "character", entry.speaker) as { avatar?: unknown } | undefined)
          : undefined;
        const named = character?.avatar;
        const avatar =
          typeof named === "string"
            ? named
            : named != null && typeof named === "object" && "$name" in named && typeof named.$name === "string"
              ? named.$name
              : "";
        const elements = roots.flatMap((root) =>
          root.isMatch(AVATAR_ELEMENT)
            ? [root, ...$.searchForAll(root, AVATAR_ELEMENT)]
            : $.searchForAll(root, AVATAR_ELEMENT),
        );
        const stale = replaced ? elements.filter(replaced) : view.avatar === avatar ? [] : elements;
        view.avatar = avatar;
        for (const el of stale) {
          void $.image.writeStyle(AVATAR_ELEMENT, el, avatar || undefined, [], true, false);
        }
      }

      protected build(mount: MountedStream, entry: StreamEntry): StreamEntryView {
        const scope = $.makeScope(mount.scope.env, {
          slots: mount.scope.slots,
          base: mount.scope.base,
          labels: { parent: mount.element, entry },
        });
        const template = this.resolvedTemplate(mount.node, entry, mount.at);
        const group = template
          ? $.mountChildren(mount.element, [lineLabelled(template, entry)], scope, null)
          : [];
        const view: StreamEntryView = { group, scope };
        return view;
      }

      protected write(
        mount: MountedStream,
        index: number,
        entry: StreamEntry,
        reveal: Presented,
        replaced?: (el: Element) => boolean,
        fresh = false,
      ): boolean {
        this._reveals.set(this.revealKey(mount, index), reveal);
        const instant = reveal.complete;
        const roots = $.collectNodes(mount.entries[index]!.group);
        let wrote = false;
        for (const [target, events] of Object.entries(entry.text)) {
          const elements = $.entryTargets(roots, target);
          const first = elements[0];
          if (!first || (replaced && !elements.some(replaced))) {
            continue;
          }
          for (const el of elements) {
            $.contentsOf(el).add("text");
          }
          wrote = true;
          void $.text.writeElements(
            first.id,
            elements,
            events,
            instant,
            fresh ? reveal.time : $.replayTime(reveal),
            instant ? 0 : (entry.shown?.[target] ?? 0),
            false,
            reveal.held === true,
          );
        }
        const view = mount.entries[index]!;
        this.writeAvatar(view, roots, entry, replaced);
        const typing = wrote && !instant && reveal.held !== true && !this._typed.has(reveal);
        if (typing !== this._typing.has(view)) {
          if (typing) {
            this._typing.set(view, reveal);
          } else {
            this._typing.delete(view);
          }
          this.mark(view, "data-typing", typing ? "" : null);
        }
        return wrote;
      }
    }
    return Streams;
  })(this);

  Casts = (($) => {
    class Casts {
      protected _mounted = new Map<string, MountedCast[]>();

      protected _pending = new Map<string, CastWrite>();

      get active(): boolean {
        return this._mounted.size > 0;
      }

      setMountsAside(): () => void {
        const mounted = this._mounted;
        this._mounted = new Map();
        return () => {
          this._mounted = mounted;
        };
      }

      entries(layout: string, index = 0): readonly CastEntry[] {
        return $._state.casts?.[streamKey(layout, index)]?.entries ?? [];
      }

      pictureNames(): string[] {
        return Object.values($._state.casts ?? {}).flatMap((cast) =>
          cast.entries.flatMap((entry) =>
            Object.values(entry.image ?? {}).flatMap((events) =>
              events.flatMap((e) => (e.control === "show" && e.assets?.length ? e.assets : [])),
            ),
          ),
        );
      }

      forget(): void {
        this._pending.clear();
      }

      unmount(): void {
        this._mounted.clear();
        this._pending.clear();
      }

      protected _before = new Map<string, { beat: number; key: string; state: string }>();

      protected _loaded = false;

      protected _resumed = false;

      loaded(): void {
        this._loaded = true;
      }

      started(): void {
        this._resumed = this._loaded;
        this._loaded = false;
      }

      shown(key: string): void {
        const resumed = this._resumed;
        this._resumed = false;
        if (!resumed) {
          return;
        }
        const beat = $.page.state.shown ?? 0;
        for (const cast of Object.values($._state.casts ?? {})) {
          if (cast.key === key && cast.beat === beat - 1) {
            cast.beat = beat;
          }
        }
      }

      record(instructions: Instructions): void {
        const sparkle = $._game.program?.sparkle;
        const events = Object.values(instructions.layout ?? {}).flat();
        const states = $._state.casts ?? {};
        const live: Record<string, CastState> = {};
        const beat = $.page.state.shown ?? 0;
        const page = pageKey(instructions);
        const opened = $.openedLayoutsAfter(events);
        const showing = this.linesShowing(opened);
        for (const layout of opened) {
          const closed = events.some(
            (event) => event.name === layout && event.control === LayoutVerb.close,
          );
          layoutCasts(sparkle, layout).forEach((node, index) => {
            const key = streamKey(layout, index);
            let cast: CastState = (!closed && states[key]) || { entries: [], next: 0 };
            if ((cast.beat === beat && cast.key === page) || instructions.hold) {
              const before = this._before.get(key);
              if (!before || before.beat !== cast.beat || before.key !== cast.key) {
                live[key] = cast;
                return;
              }
              cast = JSON.parse(before.state) as CastState;
            } else {
              this._before.set(key, { beat, key: page, state: JSON.stringify(cast) });
            }
            this.recordCast(key, cast, node, instructions, showing, opened);
            cast.beat = beat;
            cast.key = page;
            live[key] = cast;
          });
        }
        if (Object.keys(live).length > 0) {
          $._state.casts = live;
        } else {
          delete $._state.casts;
        }
      }

      protected recordCast(
        key: string,
        cast: CastState,
        node: StreamNode,
        instructions: Instructions,
        showing: CastLine[],
        opened: readonly string[],
      ): void {
        const texts = Object.entries(instructions.text ?? {}).filter(
          ([target]) => !instructions.choices?.includes(target),
        );
        const speaker = instructions.speaker?.character || undefined;
        if (texts.length > 0) {
          if (speaker) {
            cast.latest = speaker;
            if (instructions.variant) {
              Object.defineProperty((cast.variants ??= {}), speaker, {
                value: instructions.variant,
                writable: true,
                enumerable: true,
                configurable: true,
              });
            } else {
              delete cast.variants?.[speaker];
            }
          } else {
            delete cast.latest;
          }
        }
        const created = new Set<number>();
        const hidden = new Set<number>();
        const touched = new Set<string>();
        const holds = (target: string) => node.templates.some((t) => this.holds(t, target));
        const holdsFor = (owner: string, target: string) =>
          this.holds(this.templateOf(node, cast.entries.find((e) => e.speaker === owner) ?? { speaker: owner }, key), target);
        const queue = (write: Omit<CastWrite, "key">) => this.queue({ key, ...write });
        const entryOf = (owner: string): CastEntry => {
          let entry = cast.entries.find((e) => e.speaker === owner);
          if (!entry) {
            const template = this.chosen(node, owner, key);
            entry = { id: cast.next, speaker: owner, template, templateKey: templateSignature(node.templates[template]!) };
            cast.next += 1;
            cast.entries.push(entry);
            created.add(entry.id);
          }
          return entry;
        };
        const wrote = (entry: CastEntry, kind: CastWrite["kind"], target: string) => {
          touched.add(`${entry.id}|${kind}|${target}`);
          const emptied = entry.emptied?.filter((written) => written !== `${kind}|${target}`);
          if (emptied?.length) {
            entry.emptied = emptied;
          } else {
            delete entry.emptied;
          }
          if (showing.length > 0) {
            (entry.lines ??= {})[target] = showing;
          } else {
            delete entry.lines?.[target];
          }
        };
        const context = $.context as AnimationContext;
        const framings: Record<string, Record<string, string>> = structuredClone(cast.framings ?? {});
        const poses: Record<string, Record<string, WithInstruction[]>> = structuredClone(cast.poses ?? {});
        const keep = <T>(kept: Record<string, Record<string, T>>, owner: string, target: string, value: T | undefined) => {
          const targets = ownEntry(kept, owner);
          if (value !== undefined) {
            Object.defineProperty(kept, owner, {
              value: { ...targets, [target]: value },
              writable: true,
              enumerable: true,
              configurable: true,
            });
          } else if (targets) {
            delete targets[target];
          }
        };
        const writes = new Map<string, Map<CastEntry, ImageInstruction[]>>();
        const add = (target: string, entry: CastEntry, event: ImageInstruction) => {
          const sequences = writes.get(target) ?? new Map<CastEntry, ImageInstruction[]>();
          writes.set(target, sequences);
          const sequence = sequences.get(entry) ?? [];
          let written = event;
          const entries = $.withEntries(event);
          const posing = entries.some((w) => Boolean(context?.animation?.[w.name]));
          if (event.control === "show" && event.assets?.length && (!event.at || !posing)) {
            const resolved = $.image.recorded(structuredClone(entry.image?.[target] ?? []), sequence);
            const shown = $.pictureShown(resolved)
              ? resolved.findLast((e) => e.control === "show" && e.assets?.length)
              : undefined;
            const at = shown ? shown.at : ownEntry(ownEntry(framings, entry.speaker), target);
            if (!event.at && at) {
              written = { ...written, at };
            }
            const pose = shown
              ? heldPose(context, $.withEntries(shown))
              : (ownEntry(ownEntry(poses, entry.speaker), target) ?? []);
            if (!posing && pose.length > 0) {
              written = { ...written, with: [...entries, ...pose] };
            }
          }
          sequences.set(entry, [...sequence, written]);
        };
        for (const [target, event] of this.imageEvents(instructions)) {
          if (!holds(target)) {
            const named = this.namesCharacter(target);
            const entry = named ? cast.entries.find((e) => e.speaker === target) : undefined;
            if (entry) {
              this.writeCharacter(entry, event, writes, add, hidden);
            }
            if (named && event.control === "hide") {
              delete framings[target];
              delete poses[target];
            }
            continue;
          }
          if (event.assets?.length) {
            const owner = this.ownerOf(event.assets[0]!);
            if (holdsFor(owner, target)) {
              add(target, entryOf(owner), {
                ...event,
                speaker: speaker ?? "",
              });
            }
            continue;
          }
          for (const entry of cast.entries) {
            if (!holdsFor(entry.speaker, target)) {
              continue;
            }
            add(target, entry, event);
            if (event.control === "hide") {
              hidden.add(entry.id);
            }
          }
          if (event.control === "hide") {
            for (const kept of [...Object.values(framings), ...Object.values(poses)]) {
              delete kept[target];
            }
          }
        }
        for (const [target, sequences] of writes) {
          for (const [entry, sequence] of sequences) {
            const before = entry.image?.[target] ?? [];
            const view = $.image.viewAfter(before);
            const onScreen =
              $.pictureShown(before) ||
              sequence.some((e) => e.control === "show" && e.assets?.length);
            const after = $.image.recorded(before, sequence);
            if ($.pictureShown(after)) {
              const shown = after.findLast((e) => e.control === "show" && e.assets?.length);
              const pose = heldPose(context, $.withEntries(shown ?? {}));
              keep(framings, entry.speaker, target, shown?.at || undefined);
              keep(poses, entry.speaker, target, pose.length > 0 ? pose : undefined);
            }
            (entry.image ??= {})[target] = after;
            wrote(entry, "image", target);
            queue({
              id: entry.id,
              kind: "image",
              target,
              image: sequence,
              view,
              exits: onScreen && !$.pictureShown(after),
            });
          }
        }
        const kept = Object.entries(framings).filter(([, targets]) => Object.keys(targets).length > 0);
        if (kept.length > 0) {
          cast.framings = Object.fromEntries(kept);
        } else {
          delete cast.framings;
        }
        const held = Object.entries(poses).filter(([, targets]) => Object.keys(targets).length > 0);
        if (held.length > 0) {
          cast.poses = Object.fromEntries(held);
        } else {
          delete cast.poses;
        }
        if (speaker) {
          for (const [target, events] of texts) {
            if (!holdsFor(speaker, target)) {
              continue;
            }
            if (
              !holdsWords(events) &&
              this.clears(
                this.templateOf(node, cast.entries.find((e) => e.speaker === speaker) ?? { speaker }, key),
                target,
              )
            ) {
              continue;
            }
            const entry = entryOf(speaker);
            (entry.text ??= {})[target] = events;
            wrote(entry, "text", target);
            queue({
              id: entry.id,
              kind: "text",
              target,
              text: events,
              shown: instructions.extended?.[target] ?? 0,
            });
          }
        }
        if (!instructions.extended) {
          for (const entry of cast.entries) {
            for (const kind of ["image", "text"] as const) {
              const held = entry[kind] ?? {};
              for (const target of Object.keys(held)) {
                const written = `${kind}|${target}`;
                if (
                  touched.has(`${entry.id}|${written}`) ||
                  entry.emptied?.includes(written) ||
                  !this.clears(this.templateOf(node, entry, key), target) ||
                  !this.holdsContent(entry, kind, target) ||
                  this.onScreen(entry.lines?.[target], opened)
                ) {
                  continue;
                }
                if (this.find(this.templateOf(node, entry, key), target, (n) => !marksClear(n))) {
                  (entry.emptied ??= []).push(written);
                  queue({ id: entry.id, kind, target, [kind]: null, only: "marked" });
                  continue;
                }
                delete held[target];
                delete entry.lines?.[target];
                queue({ id: entry.id, kind, target, [kind]: null });
              }
            }
          }
        }
        const spoke = (entry: CastEntry) =>
          Object.keys(entry.text ?? {}).some((target) => touched.has(`${entry.id}|text|${target}`));
        cast.entries = cast.entries.filter((entry) =>
          hidden.has(entry.id)
            ? this.showsPicture(entry) || spoke(entry)
            : !this.empty(entry) || created.size === 0 || created.has(entry.id),
        );
        for (const entry of cast.entries) {
          const variant = ownEntry(cast.variants, entry.speaker);
          if (variant) {
            entry.variant = variant;
          } else {
            delete entry.variant;
          }
        }
      }

      protected imageEvents(instructions: Instructions): [string, ImageInstruction][] {
        const image = instructions.image ?? {};
        const next = new Map<string, number>();
        const ordered: [string, ImageInstruction][] = [];
        for (const target of instructions.imageOrder ?? []) {
          const index = next.get(target) ?? 0;
          const event = image[target]?.[index];
          if (event) {
            ordered.push([target, event]);
            next.set(target, index + 1);
          }
        }
        for (const [target, events] of Object.entries(image)) {
          for (const event of events.slice(next.get(target) ?? 0)) {
            ordered.push([target, event]);
          }
        }
        return ordered;
      }

      protected writeCharacter(
        entry: CastEntry,
        event: ImageInstruction,
        writes: ReadonlyMap<string, ReadonlyMap<CastEntry, ImageInstruction[]>>,
        add: (target: string, entry: CastEntry, event: ImageInstruction) => void,
        hidden: Set<number>,
      ): void {
        const targets = new Set(
          Object.keys(entry.image ?? {}).filter((target) => this.holdsContent(entry, "image", target)),
        );
        for (const [target, sequences] of writes) {
          if (sequences.get(entry)?.some((e) => e.control === "show" && e.assets?.length)) {
            targets.add(target);
          }
        }
        for (const target of targets) {
          add(target, entry, event);
        }
        if (event.control === "hide") {
          hidden.add(entry.id);
        }
      }

      protected showsPicture(entry: CastEntry): boolean {
        return Object.keys(entry.image ?? {}).some((target) => this.holdsContent(entry, "image", target));
      }

      protected _layers = new WeakMap<object, Set<string>>();

      protected namesCharacter(target: string): boolean {
        const sparkle = $._game.program?.sparkle;
        if (!sparkle || !getContextEntry($.context, "character", target)) {
          return false;
        }
        let layers = this._layers.get(sparkle);
        if (!layers) {
          layers = collectLayerNames(finishedProgramView({ context: $.context, sparkle }));
          this._layers.set(sparkle, layers);
        }
        return !layers.has(target);
      }

      protected queue(write: CastWrite): void {
        if ($.context?.system?.simulating) {
          return;
        }
        this._pending.set(`${write.key}|${write.id}|${write.kind}|${write.target}`, write);
      }

      protected chosen(node: StreamNode, owner: string, key: string): number {
        const env = this._mounted.get(key)?.[0]?.scope.env ?? {};
        return chooseCastTemplate(node, owner, (template, label) => $.templateLabel(template, label, () => env));
      }

      protected templateOf(
        node: StreamNode,
        entry: Pick<CastEntry, "speaker" | "template" | "templateKey">,
        key: string,
      ): ElementNode | undefined {
        const saved = entry.templateKey !== undefined ? findTemplate(node.templates, entry.template, entry.templateKey) : undefined;
        return saved ?? node.templates[this.chosen(node, entry.speaker, key)];
      }

      protected ownerOf(asset: string): string {
        return getImageOwner($.context, asset) ?? (asset.split("@")[0] || asset);
      }

      protected linesShowing(opened: readonly string[]): CastLine[] {
        const lines: CastLine[] = Object.entries($._state.streams ?? {}).flatMap(
          ([key, stream]) =>
            stream.entries.length > stream.current
              ? [{ key, index: stream.current, entry: stream.entries[stream.current]!.id }]
              : [],
        );
        const page = $._state.page;
        if (page && opened.includes(PAGE_SCROLLER)) {
          page.entries.forEach((entry, index) => {
            if (index >= page.current) {
              const length = this.pageText(entry).length;
              lines.push({ key: PAGE_SCROLLER, index, length, hash: this.pageLine(entry, length) });
            }
          });
        }
        return lines;
      }

      protected pageText(entry: PageEntry): string {
        return (entry.text ?? []).map((t) => t.text).join("");
      }

      protected pageLine(entry: PageEntry, length: number): string {
        return hashText(`${entry.kind}|${entry.speaker ?? ""}|${this.pageText(entry).slice(0, length)}`);
      }

      protected onScreen(lines: CastLine[] | undefined, opened: readonly string[]): boolean {
        return (lines ?? []).some((line) => {
          if (line.key === PAGE_SCROLLER) {
            const entry = $._state.page?.entries[line.index];
            return (
              opened.includes(PAGE_SCROLLER) &&
              entry !== undefined &&
              line.hash === this.pageLine(entry, line.length ?? 0)
            );
          }
          const stream = $._state.streams?.[line.key];
          if (stream === undefined) {
            return false;
          }
          return line.entry !== undefined
            ? stream.entries.some((entry) => entry.id === line.entry)
            : (stream.cleared ?? 0) === line.cleared && stream.entries.length > line.index;
        });
      }


      protected holdsContent(entry: CastEntry, kind: CastWrite["kind"], target: string): boolean {
        return kind === "image"
          ? $.pictureShown(entry.image?.[target])
          : (entry.text?.[target]?.length ?? 0) > 0;
      }

      protected empty(entry: CastEntry): boolean {
        return (
          !this.showsPicture(entry) &&
          !Object.keys(entry.text ?? {}).some((target) => this.holdsContent(entry, "text", target))
        );
      }

      protected holds(template: BodyNode | undefined, target: string): boolean {
        return this.find(template, target, () => true);
      }

      protected clears(template: BodyNode | undefined, target: string): boolean {
        return this.find(template, target, marksClear);
      }

      protected find(
        node: BodyNode | undefined,
        target: string,
        accept: (node: ElementNode) => boolean,
        calls: readonly string[] = [],
      ): boolean {
        if (!node) {
          return false;
        }
        if (node.kind === "element") {
          const names = [node.tag, ...node.classes];
          if (target.split(" ").every((word) => names.includes(word)) && accept(node)) {
            return true;
          }
          const component = $._game.program?.sparkle?.components?.[node.tag];
          if (
            component &&
            !calls.includes(component.name) &&
            component.children.some((child) =>
              this.find(child, target, accept, [...calls, component.name]),
            )
          ) {
            return true;
          }
        }
        return bodyChildLists(node).some(([, children]) =>
          (children ?? []).some((child) => this.find(child, target, accept, calls)),
        );
      }

      mounted(mount: MountedCast): void {
        const mounts = (this._mounted.get(mount.key) ?? []).filter((m) =>
          $.attached(m.element),
        );
        mounts.push(mount);
        this._mounted.set(mount.key, mounts);
        if (!$.context?.system?.simulating) {
          this.render(mount, true);
        }
      }

      show(instant: boolean, time?: number): void {
        const pending = [...this._pending.values()];
        this._pending.clear();
        if ($.context?.system?.simulating) {
          return;
        }
        for (const mount of this.live()) {
          this.render(mount, instant, time, pending);
        }
      }

      showText(): void {
        const pending = [...this._pending.values()];
        this._pending.clear();
        if ($.context?.system?.simulating) {
          return;
        }
        for (const mount of this.live()) {
          for (const entry of $._state.casts?.[mount.key]?.entries ?? []) {
            const view = mount.views.get(entry.id);
            if (view) {
              const writes = pending.filter((write) => write.key === mount.key && write.id === entry.id);
              this.sync(view, entry, writes, true, undefined, false, ["text"]);
            }
          }
        }
      }

      restore(): void {
        this._pending.clear();
        if ($.context?.system?.simulating) {
          return;
        }
        for (const mount of this.live()) {
          this.render(mount, true, undefined, [], true);
        }
      }

      rewrite(mount: MountedCast, id: number, view: CastEntryView): void {
        const cast = $._state.casts?.[mount.key];
        const entry = cast?.entries.find((e) => e.id === id);
        if (entry) {
          this.mark(view, entry, cast);
          this.sync(view, entry, [], true, undefined, true);
        }
      }

      protected live(): MountedCast[] {
        const all: MountedCast[] = [];
        for (const [key, mounts] of [...this._mounted]) {
          const live = mounts.filter((m) => $.attached(m.element));
          if (live.length === 0) {
            this._mounted.delete(key);
            continue;
          }
          this._mounted.set(key, live);
          all.push(...live);
        }
        return all;
      }

      protected render(
        mount: MountedCast,
        instant: boolean,
        time?: number,
        pending: CastWrite[] = [],
        rewrite = false,
      ): void {
        const cast = $._state.casts?.[mount.key];
        const entries = cast?.entries ?? [];
        const ids = new Set(entries.map((entry) => entry.id));
        for (const [id, view] of [...mount.views]) {
          if (!ids.has(id)) {
            $.removeGroup(view.group);
            mount.views.delete(id);
          }
        }
        for (const entry of entries) {
          let view = mount.views.get(entry.id);
          const built = !view;
          if (!view) {
            view = this.build(mount, entry);
            mount.views.set(entry.id, view);
          }
          this.mark(view, entry, cast);
          this.sync(
            view,
            entry,
            pending.filter((write) => write.key === mount.key && write.id === entry.id),
            instant,
            time,
            rewrite,
          );
          if (built && !instant && $.moving() && $.styled("show", [mount.element])) {
            $.arrive($.collectNodes(view.group));
          }
        }
      }

      protected build(mount: MountedCast, entry: CastEntry): CastEntryView {
        const scope = $.makeScope(mount.scope.env, { slots: mount.scope.slots, base: mount.scope.base });
        const template = this.templateOf(mount.node, entry, mount.key);
        const group = template ? $.mountChildren(mount.element, [template], scope, null) : [];
        return { group, scope, written: new Map(), marks: "" };
      }

      protected mark(view: CastEntryView, entry: CastEntry, cast: CastState | undefined): void {
        const attributes = {
          "data-speaker": entry.speaker,
          "data-variant": entry.variant ?? null,
          "data-latest": cast?.latest === entry.speaker ? "" : null,
        };
        const roots = $.collectNodes(view.group);
        const marks = `${JSON.stringify(attributes)}|${roots.map((root) => root.id).join(" ")}`;
        if (view.marks === marks) {
          return;
        }
        view.marks = marks;
        for (const root of roots) {
          $.updateElement(root, { attributes });
        }
      }

      protected sync(
        view: CastEntryView,
        entry: CastEntry,
        writes: CastWrite[],
        instant: boolean,
        time?: number,
        force = false,
        kinds: readonly CastWrite["kind"][] = ["image", "text"],
      ): void {
        const signature = (key: string, held: unknown) =>
          `${JSON.stringify(held)}${entry.emptied?.includes(key) ? "|emptied" : ""}`;
        const now = new Set<string>();
        for (const write of writes.filter((queued) => kinds.includes(queued.kind))) {
          const key = `${write.kind}|${write.target}`;
          now.add(key);
          const held = entry[write.kind]?.[write.target];
          this.apply(view, write, instant, time, write.kind === "image" ? ((held as ImageInstruction[] | undefined) ?? null) : undefined);
          if (held) {
            view.written.set(key, signature(key, held));
          } else {
            view.written.delete(key);
          }
        }
        for (const kind of kinds) {
          for (const [target, held] of Object.entries(entry[kind] ?? {})) {
            const key = `${kind}|${target}`;
            if (now.has(key)) {
              continue;
            }
            now.add(key);
            if (!force && view.written.get(key) === signature(key, held)) {
              continue;
            }
            if (entry.emptied?.includes(key)) {
              this.apply(view, { id: entry.id, kind, target, [kind]: held, only: "unmarked" }, true);
              this.apply(view, { id: entry.id, kind, target, [kind]: null, only: "marked" }, true);
            } else {
              this.apply(view, { id: entry.id, kind, target, [kind]: held }, true);
            }
            view.written.set(key, signature(key, held));
          }
        }
        for (const key of [...view.written.keys()]) {
          const [kind, target] = key.split("|") as [CastWrite["kind"], string];
          if (!now.has(key) && kinds.includes(kind)) {
            this.apply(view, { id: entry.id, kind, target, [kind]: null }, true);
            view.written.delete(key);
          }
        }
      }

      protected apply(
        view: CastEntryView,
        write: Omit<CastWrite, "key">,
        instant: boolean,
        time?: number,
        holds?: ImageInstruction[] | null,
      ): void {
        const elements = $.entryTargets($.collectNodes(view.group), write.target).filter(
          (el) => !write.only || $._clearMarked.has(el) === (write.only === "marked"),
        );
        const first = elements[0];
        if (!first) {
          return;
        }
        if (write.kind === "image") {
          if (holds !== undefined) {
            if (write.image && !write.image.some((e) => e.assets?.length || e.control === "hide")) {
              $.followStyleImageElements(elements, write.image);
            } else {
              $.holdStyleImageElements(elements, holds);
            }
          }
          void $.image.writeTo(
            write.target,
            elements,
            write.image ?? null,
            instant,
            time,
            write.view,
            write.exits,
          );
          return;
        }
        void $.text.writeElements(
          first.id,
          elements,
          write.text ?? null,
          instant,
          time,
          instant ? 0 : (write.shown ?? 0),
        );
      }
    }
    return Casts;
  })(this);

  text = new this.Text();

  page = new this.Page();

  streams = new this.Streams();

  casts = new this.Casts();

  image = new this.Image();

  style = new this.Style();

  attributes = new this.Attributes();

  override onReceiveNotification(msg: NotificationMessage): void {
    if (MorphNeedMessage.type.isNotification(msg)) {
      this.needMorph(msg.params.key);
      return;
    }
    if (MorphStillMessage.type.isNotification(msg)) {
      this.reportMorphStill(msg.params);
      return;
    }
    if (StyleImageMessage.type.isNotification(msg)) {
      this.receiveStyleImage(msg.params);
      return;
    }
    if (EventMessage.type.isNotification(msg)) {
      const params = msg.params;
      if (params.currentTargetId) {
        const callback = this._events[params.type]?.[params.currentTargetId];
        if (callback) {
          this._uiOps += 1;
          callback(params);
        }
      }
    }
  }
}
