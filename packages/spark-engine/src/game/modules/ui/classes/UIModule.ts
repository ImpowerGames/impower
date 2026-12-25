import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { StartingDisplayMode } from "../../../core/types/StartingDisplayMode";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import {
  UIStateStore,
  type ContentRecords,
  type OpenLayout,
  type ImageRecords,
  type LineLabels,
  type LineText,
  type StyleImageRecords,
  type UIState,
} from "../state/UIStateStore";
import {
  LAYOUT_VERBS,
  LayoutVerb,
  isLayoutVerb,
} from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { PICTURE_ELEMENT_NAME } from "@impower/sparkdown/src/compiler/syntax";
import type { ImageLayer } from "@impower/sparkdown/src/compiler/syntax";
import { MorphNeedMessage } from "./messages/MorphNeedMessage";
import { MorphStillMessage } from "./messages/MorphStillMessage";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import { pageKey } from "../../../core/utils/pageKey";
import type { StreamRun } from "../../../core/classes/presenters/streamRuns";
import { endsLinesIn, layoutsOpenByThemselves } from "../../../core/classes/presenters/textLayouts";
import { aheadLine, firstNamed, holdsWords, knownAfter, lineEntry, lineLabelled, numberEntries, streamAt, streamEntry, streamKey, streamTemplate, writesWords, type StreamAt } from "../utils/streamTemplate";
import { TemplatedScopes } from "../utils/templatedScopes";
import { mountedBranch } from "../utils/mountedBranch";
import { WaitingIndicator, type IndicatorMode } from "../utils/WaitingIndicator";
import type { MotionPhase } from "../types/OwnedMotion";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import {
  DISPLAY_TARGET_ATTRIBUTE,
  DISPLAY_TARGETS,
  HANDLER_ATTRIBUTE,
  HELD_ROOM_ATTRIBUTE,
  PRESENCE_ATTRIBUTE,
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
  STREAM_STACK_ATTRIBUTE,
  STYLE_IMAGE_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import type {
  BodyNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  LayoutNode,
  StreamNode,
  TextEffect,
} from "@impower/sparkdown/src/compiler/types";
import {
  addsAfter,
  chooseCastTemplate,
  clearMarkOf,
  findTemplate,
  fromWord,
  type StreamSettings,
  layoutCasts,
  layoutStreamCallers,
  layoutStreams,
  templateSignature,
  templatesReadScope,
  type EntryPropOf,
  type TemplateCaller,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  holdsLine,
  claimsVariantLine,
  limitsLine,
  showsLine,
} from "@impower/sparkdown/src/compiler/syntax";
import { componentBody, foldLayoutTree } from "@impower/sparkdown/src/compiler/syntax";
import type { Game } from "../../../core/classes/Game";
import type { BeatSpeech, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { EventMessage } from "../../../core/classes/messages/EventMessage";
import { Module } from "../../../core/classes/Module";
import type { Event } from "../../../core/types/Event";
import type { TextClearReason, TextReasonRule } from "../types/TextReason";
import type { EventMap } from "../../../core/types/EventMap";
import type {
CutsceneInstruction,
ImageInstruction,
LayoutInstruction,
TextInstruction,
WithInstruction,
} from "../../../core/types/Instruction";
import { picturesInOrder } from "../../../core/utils/picturesInOrder";
import type { Animation } from "../types/Animation";
import {
  animationDefinition,
  beatOffset,
  layoutAnimation,
  layoutAnimations,
  heldPose,
  layoutArrivesByStyle,
  layoutTransitionParts,
  pictureLineEnd,
  withEntries,
  withTiming,
  type AnimationContext,
  type AnimationEvent,
  type LayoutClauses,
} from "../utils/lineAnimations";
import type { ElementContent } from "../types/ElementContent";
import type { ElementState } from "../types/ElementState";
import type { PageEntry } from "../types/PageState";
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
import { getImageOwner } from "@impower/sparkdown/src/compiler/syntax";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { collectLayerNames } from "@impower/sparkdown/src/compiler/validators";
import { finishedProgramView } from "@impower/sparkdown/src/compiler/validators";
import { bodyChildLists } from "../utils/bodyChildren";
import { losesOwnContent, replacedPictures } from "../utils/losesOwnContent";
import { changedEntries, changedKeys, sameValue } from "../utils/changedRecords";
import { diagnosticsAtBinding } from "../utils/diagnosticsAtBinding";
import { layoutRoot, withLayoutRoots } from "../utils/layoutRoots";
import { layoutTurn, leavingContent } from "../utils/layoutTurn";
import { openedName, opensInside } from "../utils/openPath";
import { leafOf, samePath } from "../navigation/layoutPaths";
import { layoutTreeOf } from "../navigation/layoutTree";
import { autoNames, openLayoutsAfter, openNames, screensClosedAfter } from "../navigation/openLayouts";
import { LiveClears, refillCast, type CastMarks } from "../utils/liveClears";
import { LiveStreamSettings } from "../utils/liveStreamSettings";
import type { Presented } from "../types/Presented";
import type { ShownValues, StandingScreen } from "../types/StandingScreen";
import { pictureShown, type PictureView } from "../utils/pictureSequence";
import { LayoutCatalog, MANAGED_LAYOUTS, type NamesRead } from "../inspect/LayoutCatalog";
import { ElementTree, isWithin } from "../tree/ElementTree";
import { ControlFlow } from "../reactive/ControlFlow";
import { PropResolver } from "../reactive/PropResolver";
import {
  anchorFor,
  collectNodes,
  liveSlotOf,
  makeScope,
  type CastEntryView,
  type MountedCast,
  type MountedStream,
  type ReactiveScope,
  type SlotMap,
  type SlotRegion,
  type StreamEntryView,
} from "../reactive/reactiveRegions";
import { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import { SparkleDomRenderer } from "../reactive/SparkleDomRenderer";
import type { ReactiveEnv } from "../reactive/storyValues";
import { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import { MorphCoordinator } from "../media/MorphCoordinator";
import { PictureResolver } from "../media/PictureResolver";
import { StyleImageController } from "../media/StyleImageController";
import { BeatComposer, type EndComposeOptions } from "../compose/BeatComposer";
import { BeatMotions } from "../compose/BeatMotions";
import type { MessageWire } from "../compose/ComposePort";
import type { BeatWait, CompositionKind } from "../compose/Composition";
import type { ContentKind, Retirement } from "../compose/Presence";
import { PresenceTimeline } from "../compose/PresenceTimeline";
import { SettledPictures } from "../compose/SettledPictures";
import type { PicturePlace, StylePictureChange } from "../media/pictureChanges";
import { ThemeSettings } from "../media/ThemeSettings";
import { ImageChannel } from "../channels/ImageChannel";
import { PAGE_COLUMN, PAGE_SCROLLER, PageChannel } from "../channels/PageChannel";
import { AttributesChannel, StyleChannel } from "../channels/TargetPatchChannels";
import { TextChannel } from "../channels/TextChannel";
import { Element } from "./helpers/Element";
import type { AnimateElementsMessageMap } from "./messages/AnimateElementsMessage";
import {
  type BatchElementsMessageMap,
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
import type { LayoutMotionMessageMap } from "./messages/LayoutMotionMessage";
import { StyleImageMessage, type StyleImageMessageMap } from "./messages/StyleImageMessage";
import { StyleImagesMessage, type StyleImagesMessageMap } from "./messages/StyleImagesMessage";
import {
  MotionBeginMessage,
  type MotionBeginMessageMap,
} from "./messages/MotionBeginMessage";
import {
  MotionEndedMessage,
  type MotionEndedMessageMap,
} from "./messages/MotionEndedMessage";
import type { PresenceElementsMessageMap } from "./messages/PresenceElementsMessage";
import {
  PlayCutsceneMessage,
  type PlayCutsceneMessageMap,
  type PlayCutsceneParams,
} from "./messages/PlayCutsceneMessage";
import {
  SetThemeMessage,
  type SetThemeMessageMap,
} from "./messages/SetThemeMessage";
import {
  type ShowingMessageMap,
} from "./messages/ShowingMessage";
import {
  SkipCutsceneMessage,
  type SkipCutsceneMessageMap,
} from "./messages/SkipCutsceneMessage";
import type { EndLeaveMessageMap } from "./messages/EndLeaveMessage";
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
  type PictureFraming,
  pictureStyleValue,
  type WriteImageMessageMap,
} from "./messages/WriteImageMessage";
import {
  WriteTextMessage,
  type WriteTextMessageMap,
} from "./messages/WriteTextMessage";
import { SpeechMessage, type SpeechMessageMap } from "./messages/SpeechMessage";

const sameEntries = (a: ShownValues, b: ShownValues): boolean =>
  a.size === b.size && [...a].every(([name, value]) => b.has(name) && Object.is(value, b.get(name)));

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

export {
  pickImageRecords,
  pickStyleImageRecords,
  writeImageRecords,
  writeStyleImageRecords,
  type ImageRecords,
  type LineLabels,
  type LineText,
  type OpenLayout,
  type StyleImageNameState,
  type StyleImageRecord,
  type StyleImageRecords,
  type UIState,
} from "../state/UIStateStore";

export type { StandingScreen } from "../types/StandingScreen";

const sameLabels = (a: LineLabels | undefined, b: LineLabels | undefined): boolean =>
  a?.variant === b?.variant && a?.speaker === b?.speaker;

interface ScreenFrame {
  element: Element;
  scope: ReactiveScope;
  hosts: WeakSet<SlotRegion>;
  fallback?: SlotRegion;
}

const AVATAR_ELEMENT = "avatar";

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

const CUTSCENE_MUSIC_FADE = 0.5;

export {
  INVALID_REFERENCE_RESOLUTION_MESSAGE,
  INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE,
  INVALID_SCREEN_MATCH_MESSAGE,
  UNKNOWN_COLOR_SCHEME_MESSAGE,
  UNKNOWN_SCREEN_MATCH_MODE_MESSAGE,
} from "../media/ThemeSettings";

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
  protected _pendingOpens = new Map<
    string,
    Set<{ cancelled: boolean; cancel: () => void }>
  >();

  protected _vacating = new WeakMap<Element, BeatWait>();

  protected _awaitingEntry = new WeakSet<Element>();

  protected _keptThroughConnect: string[] = [];

  protected _showingHidden = new WeakSet<Element>();

  protected _showingContent = new WeakSet<Element>();

  protected _reactive = false;

  protected _displayTargetsChanged = false;

  protected _tree?: UITree;

  protected _treeBuilds = 0;

  protected _building?: UITree & { writes: boolean };

  protected _restoredEdits?: number;

  protected _reconcileLayouts = false;

  protected _standing?: StandingScreen;

  protected _imageRecordsBeforeWrite?: ImageRecords;

  protected _standingOps?: number;

  protected _sweptBeforePlay = false;

  readonly pictures = new PictureResolver({
    context: () => this.context,
    morphs: () => this._game.program?.morphs,
    noteSources: (name, srcs) => this._building?.pictures.set(name, JSON.stringify(srcs)),
  });

  readonly morphs = new MorphCoordinator(this.pictures, {
    context: () => this.context,
    morphs: () => this._game.program?.morphs,
    emit: (message) => void this._game.connection.emit(message),
    warn: (message) => this._game.log(message, "warning"),
  });

  protected readonly themeSettings = new ThemeSettings({
    settings: () => this.context?.config?.ui as Record<string, unknown> | undefined,
    warn: (message) => this._game.log(message, "warning"),
  });

  protected readonly bindings = new VmBindingRuntime({
    vm: () => this._game.vm,
    tree: () => this._building ?? this._tree,
    building: () => this._building,
    noteCall: (record) => this._game.noteCall(record),
    diagnosticsAt: (record, binding) => diagnosticsAtBinding(record, this._game.program.chunks, binding),
    report: (message) => this._game.reportDiagnostics([{ severity: "error", message, address: null }]),
    reported: () => this._game.runtimeErrorsReported,
  });

  protected readonly props = new PropResolver(this.bindings);

  protected readonly flow = new ControlFlow(this.bindings, this.props);

  protected readonly dom = new SparkleDomRenderer<ReactiveScope>(this.bindings, this.props, {
    createElement: (parent, state, before) => this.createElement(parent, state, before),
    updateElement: (element, state) => this.updateElement(element, state),
    createImage: (parent, images, property) => this.createImage(parent, images, property),
    mountChildren: (parent, children, scope) => this.reconciler.mountChildren(parent, children, scope, null),
    listen: (element, event, respond) => this.listen(element, event as keyof EventMap, respond),
    created: (element, node, scope, { labels, style, attributes }) => {
      this.elementTree.limit(element, labels);
      this.clearEntryUpdates(element, style, attributes);
      this.clears.mount(element, node, scope.place);
    },
    mounted: (element, node, scope) => this.elementTree.notePath(element, node, scope.base),
  });

  readonly catalog = new LayoutCatalog({
    sparkle: () => this._game.program?.sparkle,
    context: () => this.context,
  });

  constructor(game: Game) {
    super(game);
    this.catalog.rebuild();
  }

  override onProgramUpdate(): void {
    this.scopes.release();
    this.streamSettings.forgetRefused();
    this.clears.reset();
    this.catalog.rebuild();
  }

  override onStart(): void {
    this.reconciler.refreshAllNext();
    this.page.started();
    this.casts.forget();
    this.casts.started();
    this.streams.started();
  }

  protected get breakpoints(): Record<string, number> {
    return this.context.config?.ui?.breakpoints ?? builtinBreakpoints;
  }

  override getStored(): string[] {
    return [];
  }

  override onReset() {
    this.bindings.refs.releaseAll();
    this.streamSettings.forgetRefused();
    this.clears.reset();
    this.styleImages.forgetCarriedStyleImages();
    this.stateStore.forgetPassing();
    this.timeline.reset();
    this.elementTree.forgetListeners();
    this._mountedLayouts = new Map();
    this._mountedScreens = new Map();
    this._premounts = new Map();
    this.scopes.reset();
    this.morphs.advance();
    this.image.forgetCleared();
  }

  override async onLoad() {
    this.styleImages.forgetCarriedStyleImages();
    const dropped = this.stateStore.loaded();
    this.morphs.advance();
    this.image.forgetCleared();
    this.page.loaded();
    this.streams.loaded();
    this.casts.loaded();
    this.scopes.loaded();
    this.clears.loaded();
    if (dropped) {
      this.recordOpen(layoutsOpenByThemselves(this._game, dropped));
    }
  }

  override onDestroy() {
    this.bindings.refs.releaseAll();
  }

  protected _returnMounts?: () => void;

  override onReplay(): void {
    this.scopes.release();
    this.streamSettings.forgetRefused();
    this.clears.reset();
    this._returnMounts = this.setMountsAside();
  }

  override onReplayEnd(): void {
    this.scopes.release();
    this.clears.settle();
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
      for (const { element } of [...this._mountedLayouts.values(), ...this._mountedScreens.values()]) {
        this.reconciler.endRegionsWithin(element);
      }
      this._mountedLayouts = layouts;
      this._mountedScreens = screens;
      returnStreams();
      returnCasts();
    };
  }

  override onPreview() {
    this.image.forgetCleared();
  }

  clearedPictureNames(
    beat: Pick<Instructions, "image" | "extended">,
  ): string[] {
    return this.image.clearedNames(beat);
  }

  override onRestart() {
    this.morphs.advance();
  }

  imageRecords(): ImageRecords {
    return this.stateStore.imageRecords();
  }

  restoreImageRecords(records: ImageRecords): void {
    this.stateStore.restoreImageRecords(records);
  }

  styleImageRecords(): StyleImageRecords {
    return this.stateStore.styleImageRecords();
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
    const open = new Set(openNames(this._state.layout));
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

  async finishConnect(epoch?: number, holdForFirstBeat = false): Promise<void> {
    if ((epoch !== undefined && this.superseded(epoch)) || this.composer.kind !== "display") {
      return;
    }
    this.reconcileRoutedLayouts();
    const standing = this.standingScreen();
    this._sweptBeforePlay = true;
    if (!holdForFirstBeat) {
      this.composer.noteStanding(standing);
      await this.endCompose({ sweep: true });
      return;
    }
    this.composer.hold(standing);
  }

  get holdingConnect(): boolean {
    return this.composer.heldForBeat;
  }

  showHeldConnect(): void {
    this.composer.showHeld();
  }

  protected stand(standing: StandingScreen | undefined): void {
    this._standing = standing;
    this._standingOps = this.composer.ops;
  }

  sweepReconcile() {
    const swept = this._sweptBeforePlay;
    this._sweptBeforePlay = false;
    this.reconcileRoutedLayouts();
    const standing = this.standingScreen();
    if (this.composer.composing) {
      this.composer.noteStanding(standing);
      if (!swept) {
        void this.endCompose({ sweep: true });
      }
      return;
    }
    this.composer.flush();
    if (!swept) {
      this.emit(SweepReconcileMessage.type.notification({}));
    }
    this.stand(standing);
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
      build: tree.build,
      program: this._game.program,
      contentOnly:
        this._screenEdits === this._restoredEdits &&
        this.timeline.retiring.size === 0 &&
        !waiting &&
        !this.composer.mounting,
      pictures: this.restoredPictureNames(),
    };
  }

  protected shownValues(tree: UITree): ShownValues | undefined {
    if (tree.computed) {
      return undefined;
    }
    const values = new Map<string, string | number | boolean | null>();
    for (const name of tree.globals) {
      const read = this.bindings.global(name);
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
      this.styleImages.styleImageElements().length > 0 ||
      this.elementTree.listens
    ) {
      return undefined;
    }
    return {
      values,
      state: structuredClone(this.stateStore.screenState()),
      content: structuredClone(this.stateStore.contentRecords()),
    };
  }

  protected imagedElements(shown: boolean): Set<Element> {
    return new Set(
      Object.entries(this._state.image ?? {}).flatMap(([target, events]) =>
        (shown ? this.image.shownIn(events) : events?.length) ? this.pictureElements(target) : [],
      ),
    );
  }

  protected reachedElements(targets: Record<ContentKind, readonly string[]>): Record<ContentKind, Set<Element>> {
    return {
      text: new Set([...new Set(targets.text)].flatMap((target) => this.textElements(target))),
      image: new Set([...new Set(targets.image)].flatMap((target) => this.pictureElements(target))),
    };
  }

  protected changedContent(shown: ContentRecords): Record<ContentKind, Set<Element>> {
    const loaded = this.stateStore.contentRecords();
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
        for (const kind of ["text", "image"] as const) {
          if (this.clears.emptiedIn(el, paths[kind])) {
            changed[kind].add(el);
          }
        }
        el.children.forEach(visit);
      };
      visit(this.getOrCreateRootLayoutElement());
    }
    return changed;
  }

  losesOwnContent(held?: Record<ContentKind, Set<Element>>): boolean {
    return losesOwnContent(
      this.getOrCreateRootLayoutElement(),
      { text: this.text.overwritten, image: this.image.overwritten },
      held ?? { text: this.heldTextElements(), image: replacedPictures(this._state.image, (name) => this.pictureElements(name)) },
      (kind: ContentKind, el) =>
        this.catalog.ownPaths[kind].has(this.elementPath(el) ?? "") ||
        (!this.isSlotElement(el) && !this.clears.marks(el)),
    );
  }

  protected restoresContent(shown: ContentRecords): boolean {
    const ownOf = (elements: Set<Element>, kind: ContentKind) =>
      new Set([...elements].filter((el) => this.catalog.ownPaths[kind].has(this.elementPath(el) ?? "")));
    const held = this.reachedElements({
      text: [...Object.keys(shown.text ?? {}), ...Object.keys(shown.lineText ?? {})],
      image: Object.keys(shown.image ?? {}),
    });
    const ownHeld = { text: ownOf(held.text, "text"), image: ownOf(held.image, "image") };
    if (this.losesOwnContent(held)) {
      return false;
    }
    const changed = this.changedContent(shown);
    const ownEmptied = this.image.emptied.notRedrawn(
      this.getOrCreateRootLayoutElement(),
      this.catalog.ownPaths.image,
      this._state,
      (el) => this.elementPath(el),
      (target) => this.pictureElements(target),
      (el) => this.pictureEmptied(el),
    );
    const checked = {
      text: new Set([...changed.text, ...ownHeld.text]),
      image: new Set([...changed.image, ...ownHeld.image, ...ownEmptied]),
    };
    if (checked.text.size === 0 && checked.image.size === 0) {
      return true;
    }
    const saved = this.savedElements();
    const unsaved = [...this.catalog.contentSlots].filter((target) => !this.holdsSaved(target, saved));
    const texts = this.heldTextElements();
    const pictured = this.imagedElements(true);
    const imaged = this.imagedElements(false);
    const emptied: Record<ContentKind, Set<Element>> = {
      text: new Set(unsaved.flatMap((target) => this.clearReach(target, "unmarked"))),
      image: new Set(
        unsaved.filter((target) => !this.catalog.transientTargets.has(target)).flatMap((target) => this.textElements(target)),
      ),
    };
    return (["text", "image"] as const).every((kind) =>
      [...checked[kind]].every((el) => {
        const path = this.elementPath(el) ?? "";
        const own = this.catalog.ownPaths[kind].has(path);
        const restores =
          kind === "text" ? texts.has(el) : (own ? pictured : imaged).has(el) && !this.pictureEmptied(el);
        const settled = this.clears.marks(el) || restores || emptied[kind].has(el);
        if (own) {
          const pictureGone = kind === "image" && ownEmptied.has(el) && !settled;
          return !pictureGone && (!ownHeld[kind].has(el) || (!this.clears.marks(el) && restores));
        }
        return settled;
      }),
    );
  }

  protected layoutsInOpenOrder(): boolean {
    const open = openNames(this._state.layout).filter((name) => name && !UIModule.MANAGED_LAYOUTS.has(name));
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
      sameValue(movable.state, this.stateStore.screenState()) &&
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
    if (!standing.contentOnly || this.composer.ops !== this._standingOps) {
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
      if (JSON.stringify(this.pictures.getImageSrcsByName(name)) !== resolved) {
        return "layouts";
      }
    }
    return null;
  }

  async onRedisplay() {
    this.composer.discard();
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
    const saved = this.savedElements();
    const emptySlots = [...this.catalog.contentSlots].filter((target) => !this.holdsSaved(target, saved));
    if (this.composer.composing) {
      const cleared = [...transient, ...emptySlots].flatMap((target) => this.textElements(target));
      const without = (kind: ContentKind) =>
        new Set(
          cleared.filter((el) => {
            const contents = this.timeline.contentsOf(el);
            return !contents.has(kind) && (contents.size > 0 || this._showingHidden.has(el));
          }),
        );
      this.composer.noteEmpty(without("text"), without("image"));
    }
    this.composer.flush();
    this._sweptBeforePlay = false;
    this.emit(BeginReconcileMessage.type.notification({ content: true }));
    for (const room of this._heldRoom.values()) {
      room.signature = "";
    }
    this.bindings.takeChanges();
    this.timeline.forgetContents();
    await this.clearUnsaved(transient, emptySlots);
  }

  protected async clearUnsaved(transient: string[], emptySlots: string[]): Promise<void> {
    await Promise.all([
      this.text.change("connect reset", transient),
      this.text.change("unwritten slot", emptySlots),
      this.image.clearTransient(transient),
      this.image.clearAll(
        emptySlots.filter((target) => !this.catalog.transientTargets.has(target) && this.textElements(target).length > 0),
      ),
      ...this.emptiedLive(this.savedElements()).flatMap((el) => [
        this.text.writeElements(el.name, [el], null, true),
        this.image.restoreOn(el.name, el, null),
      ]),
    ]);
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

  protected noteBuildWrites() {
    const { calls, writes } = this.bindings.endWatch();
    if (this._building && calls) {
      this._building.calls = true;
    }
    if (this._building && writes) {
      this._building.writes = true;
    }
  }

  override async onConnected() {
    this.morphs.forgetDeliveries();
    this.composer.discard();
    this.composer.forgetSent();
    this.timeline.forget();
    this._standing = undefined;
    this._restoredEdits = undefined;
    this._reconcileLayouts = false;
    this.styleImages.connected();
    this.stateStore.revertPassing();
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
    this.composer.flush();
    this._sweptBeforePlay = false;
    this.emit(BeginReconcileMessage.type.notification({}));
    this.timeline.dropRetired();
    const epoch = this._game.connection.epoch;
    const themeVariables = this.pictures.themeVariables();
    this.loadTheme(themeVariables);
    if (this._root) {
      this.reconciler.endRegionsWithin(this._root);
    }
    this._root = undefined;
    this.page.forget();
    this.streams.forget();
    this._heldRoom.clear();
    this.casts.unmount();
    this._root = this.getOrCreateRootElement();
    this.elementTree.forgetListeners();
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
    }
    this.styleImages.adoptStyleImageRecords();
    const kept = this._keptThroughConnect;
    this._keptThroughConnect = [];
    const transientTargets = this.getTransientTargets().filter(
      (target) => !kept.includes(target),
    );
    const saved = this.savedElements();
    const emptySlots = [...this.catalog.contentSlots].filter(
      (target) => !this.holdsSaved(target, saved),
    );
    await this.clearUnsaved(transientTargets, emptySlots);
  }

  override async onRestore() {
    this._layoutsAfterBeat = undefined;
    const epoch = this._game.connection.epoch;
    if (this._state.layout && this._reactive) {
      let remounted = false;
      for (const { path, auto } of this._state.layout) {
        const name = leafOf(path);
        if (
          name &&
          !UIModule.MANAGED_LAYOUTS.has(name) &&
          !this._mountedLayouts.has(name) &&
          !(auto && this._reconcileLayouts)
        ) {
          const layout = ownEntry(this._game.program?.sparkle?.layouts, name);
          if (layout) {
            const fonts = this._game.module.assets?.prepareLayout(name);
            if (fonts) {
              await fonts;
              if (this.superseded(epoch)) {
                return;
              }
            }
            if (this._building) {
              this.bindings.watch();
            }
            this.hideUnwrittenTargets(this.constructLayoutFromAst(layout));
            if (this._building) {
              this.noteBuildWrites();
            }
            remounted = true;
          }
        }
      }
      if (remounted) {
        this.bindings.takeChanges();
        this.reveal();
      }
    }
    this.text.settle();
    this.styleImages.recordNamedStyleImages();
    const tasks: Promise<void>[] = [
      ...this.restoreTexts(),
      ...Object.keys(this._state.image ?? {}).map((target) => this.image.restore(target)),
      ...this.restoreProperties(),
    ];
    this.page.restore();
    this.streams.restore();
    this.casts.restore();
    tasks.push(
      ...this.styleImages.restoreStyleImages(),
      ...this.styleImages.replayCarriedStylePictures(this.image.clearedStyleShows, (element) => this.composer.noteSettledStyle(element)),
    );
    this.styleImages.noteRestoredStyleImages();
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

  line(instructions: Instructions): void {
    if (
      !this.context?.system?.composeBeats ||
      this._game.replaying ||
      this.context?.system?.simulating ||
      !this._state.styleConditions
    ) {
      this.styleImages.noteStyleConditions();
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

  protected admits(element: Element, line: LineLabels | undefined): boolean {
    return this.elementTree.admits(element, line);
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

  readonly scopes = new TemplatedScopes({
    sparkle: () => this._game.program?.sparkle,
    moved: (layout) => this.scopeMoved(layout),
    waiting: () => this._game.module.interpreter.queuedBeats,
    tracking: () => Boolean(this._building) || this.bindings.tracking,
    resolve: (prop, env) => this.bindings.passingNil(() => this.props.resolveProp(prop, env)),
    text: (value) => this.props.textOf(value),
    quietly: (read) => this.bindings.quietly(read),
    trapped: (read) => this.bindings.trapped(read),
    sparing: (spares, read) => this.bindings.sparing(spares, read),
    tracked: (read) => this.bindings.tracked(read),
    vm: () => this.bindings,
    bindParams: (component, call, caller, env) => this.flow.applyComponentParams(component, call, caller, env),
    selectBranch: (node, env) => this.flow.selectBranch(node, env),
    forEntries: (node, env) => this.flow.forEntries(node, env),
    bindLoop: (node, env, key, value) => this.flow.bindLoopVars(node.bindings, env, key, value),
    holdEntries: (entries) => this.bindings.refs.hold(entries.flat()),
    releaseEnv: (env) => this.bindings.refs.releaseScope(env),
    updateClears: (line, changed) => this.clears.update(line, changed),
    loopPasses: (node, env, entries) => this.clears.loopPasses(node, env, entries),
    nodePath: (node) => this.catalog.nodePath(node),
  });

  readonly clears: LiveClears = new LiveClears({
    game: () => this._game,
    state: () => this._state,
    forEntries: (node, env) => this.flow.forEntries(node, env),
    catalog: () => this.catalog,
    scopes: () => this.scopes,
    resolve: (prop, env) => this.bindings.passingNil(() => this.props.resolveProp(prop, env)),
    text: (value) => this.props.textOf(value),
    trapped: (read) => this.bindings.trapped(read),
    tracked: (read) => this.bindings.tracked(read),
    elementPath: (el) => this.elementPath(el),
    elements: (target) => this.pictureElements(target),
    mounted: () => !this.context?.system?.simulating,
    layouts: () => this.layoutsReached,
  });

  readonly elementTree: ElementTree = new ElementTree(this.catalog, this.clears, (el) => this.timeline.insideLeaving(el));

  protected get _root(): Element | undefined {
    return this.elementTree.root;
  }

  protected set _root(root: Element | undefined) {
    this.elementTree.root = root;
  }

  protected get _screenEdits(): number {
    return this.elementTree.screenEdits;
  }

  protected set _screenEdits(edits: number) {
    this.elementTree.screenEdits = edits;
  }

  noteQueued(beats: readonly Instructions[]): void {
    this.streamSettings.noteClears(beats);
    this.clears.noteQueued(beats);
  }

  protected pictureEmptied(el: Element, emptied: readonly string[] | undefined = this._state.pictureCleared): boolean {
    return emptied !== undefined && this.clears.emptiedIn(el, new Set(emptied));
  }

  protected withoutEmptiedLive(target: string): Element[] | undefined {
    const elements = this.pictureElements(target);
    const filled = elements.filter((el) => !this.clears.live(el) || !this.pictureEmptied(el));
    return filled.length < elements.length ? filled : undefined;
  }

  protected emptiedLive(saved: ReadonlySet<Element>): Element[] {
    const texts = this._state.textCleared ?? {};
    return this.clears
      .names()
      .flatMap((name) => this.textElements(name))
      .filter(
        (el) =>
          this.clears.live(el) &&
          !saved.has(el) &&
          ((this.limited(el) && this.isSlotElement(el)) ||
            this.pictureEmptied(el) ||
            this.clears.keysOf(el).some((key) => Object.hasOwn(texts, key))),
      );
  }

  readonly streamSettings = new LiveStreamSettings({
    game: () => this._game,
    scopes: () => this.scopes,
    trapped: (read) => this.bindings.trapped(read),
    envAt: (node, at) => this.streams.scopeEnv(node, at),
    stackOf: ({ layout, index }) => this._state.streams?.[streamKey(layout, index)]?.stack,
  });

  protected attachedMount<M extends { element: Element }>(mounts: readonly M[] | undefined): M | undefined {
    return mounts?.find((mount) => this.attached(mount.element));
  }

  protected scopeMoved(layout: string): boolean {
    if (this._game.replaying || !this._mountedLayouts.has(layout)) {
      return true;
    }
    const previewing = this.context?.system?.previewing;
    if (this.reconciler.refreshesAll || (previewing != null && previewing !== false)) {
      return true;
    }
    const changes = this.bindings.takeChanges();
    this.bindings.restoreChanges(changes);
    return changes.globals.length > 0 || changes.tables.length > 0;
  }

  protected limited(element: Element): boolean {
    return this.elementTree.limited(element);
  }

  protected textFor(target: string, element: Element): TextState[] | undefined {
    if (!this.limited(element)) {
      return ownEntry(this._state.text, target);
    }
    const current = this._state.line;
    return (ownEntry(this._state.lineText, target) ?? []).findLast(
      (written) =>
        this.admits(element, written) &&
        (!this.clears.written(element) || sameLabels(written, current)) &&
        !this.clears.emptied(element, written) &&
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
          !(unmarked && this.clears.marksLine(element)) &&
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
      setOwnEntry(saved, target, kept);
    } else {
      delete saved[target];
    }
    if (Object.keys(saved).length === 0) {
      delete this._state.lineText;
    }
  }

  protected readonly stateStore = new UIStateStore();

  protected override get _state(): UIState {
    return this.stateStore.state;
  }

  protected override set _state(state: UIState) {
    this.stateStore.state = state;
  }

  override get state() {
    return this.stateStore.saved() as RecursiveReadonly<UIState>;
  }

  readonly styleImages = new StyleImageController<BeatWait>(this.stateStore, this.elementTree, this.clears, {
    program: () => this._game.program,
    context: () => this.context,
    replaying: () => this._game.replaying,
    image: () => this.image,
    beat: () => this.motions.beat,
    moving: () => this.timeline.moving(),
    attached: (element) => this.attached(element),
    leaving: (element) => this.timeline.insideLeavingRoot(element),
    keepsLook: (element) => this.timeline.keepsLook(element),
    ownsPresence: (bend, element) => this.timeline.ownsPresence(bend, element),
    pictureEmptied: (element, emptied) => this.pictureEmptied(element, emptied),
    showingClaims: (settled) => this.showingClaims(settled),
    own: (beat, motion) => this.motions.own(beat, motion),
    noteBending: (elements) => this.composer.noteBending(elements),
    markHolder: (element, marks) =>
      this.updateElement(element, { attributes: { [STYLE_IMAGE_ATTRIBUTE]: marks ? "" : null } }),
    sample: (elements) => {
      this.composer.flush();
      return this.emitSettled(StyleImagesMessage.type.request({ elements }));
    },
  });

  protected readonly settledPictures = new SettledPictures(this.stateStore, this.styleImages, this.morphs, {
    program: () => this._game.program,
    image: () => this.image,
    moving: () => this.timeline.moving(),
    attached: (element) => this.attached(element),
    hiddenOnceSettled: (beat) => this.timeline.hiddenOnceSettled(beat),
  });

  protected readonly wire: MessageWire = {
    send: (message) => void super.emit(message as NotificationMessage),
    expect: (request) => this._game.connection.expect(request),
    cancel: (id, error) => this._game.connection.cancel(id, error),
  };

  protected readonly composer = new BeatComposer(this.stateStore, this.catalog, this.styleImages, this.settledPictures, {
    wire: this.wire,
    context: () => this.context,
    replaying: () => this._game.replaying,
    beatPlaying: () => this._beatPlaying,
    endsTransitions: () => this.timeline.endsTransitions(),
    breakpoints: () => this.breakpoints,
    beat: () => this.motions.beat,
    inside: (element, holders) => this.inside(element, holders),
    showingClaims: (settled) => this.showingClaims(settled),
    settlingElements: (beat) => this.timeline.settlingElements(beat),
    markDisplayTargets: () => this.markDisplayTargets(),
    startMotions: (beat) => this.motions.startMotions(beat),
    settleBeat: (beat) => this.motions.settleBeat(beat),
    beatSent: (beat, waits) => this.motions.beatSent(beat, waits),
    stand: (standing) => this.stand(standing),
    locate: (source) => this._game.getDocumentLocation(source),
  });

  protected readonly motions: BeatMotions = new BeatMotions(this.composer, this.elementTree, {
    wire: this.wire,
    context: () => this.context,
    storyLag: () => this._game.storyLag(),
    settledStoryLag: () => this._game.settledStoryLag(),
    moving: () => this.timeline.moving(),
    transitionsLayout: () => this.timeline.transitionsLayout(),
    retiring: () => this.timeline.retiring,
    dropExits: (drops) => this.timeline.dropExits(drops),
    emitSettled: (request) => this.emitSettled(request),
    retimeWords: ({ time, hold }, played) => {
      this.text.retime(time + hold, played.words);
      this.text.retime(time, played.line, played);
      this.streams.retime(time, played.words, played.line);
      this.page.retime(time, played.words);
    },
  });

  protected readonly timeline: PresenceTimeline = new PresenceTimeline(this.composer, this.motions, this.styleImages, this.elementTree, {
    program: () => this._game.program,
    context: () => this.context,
    replaying: () => this._game.replaying,
    reactive: () => this._reactive,
    beatPlaying: () => this._beatPlaying,
    epoch: () => this._game.connection.epoch,
    mountedScopes: () => [
      ...[...this._mountedLayouts.keys()].map((layout) => ({ layout })),
      ...[...this._mountedScreens.keys()].map((screen) => ({ screen })),
    ],
    namesIn: (element) => this.heldNames(element),
    keepsRoom: (element) => this.streams.keepsRoom(element),
    keptHidden: (element) => this._showingHidden.has(element) && !this._awaitingEntry.has(element),
    awaitsEntry: (element) => this._awaitingEntry.has(element),
    updateElement: (element, state) => this.updateElement(element, state),
    destroyElement: (element, retired) => this.destroyElement(element, retired),
    endRegionsWithin: (element) => this.reconciler.endRegionsWithin(element),
    releaseRetiredLayout: (pin) => this._game.module.assets?.releaseRetiredLayout(pin),
    rewrite: (kind, element) =>
      void (kind === "text"
        ? this.text.writeElements(element.name, [element], null, true)
        : this.image.writeTo(element.name, [element], null, true)),
    rewriteRemounted: (roots) => this.rewriteRemounted(roots),
    emitSettled: (request) => this.emitSettled(request),
    settled: (method, answer) => this.settled(method, answer),
  });

  protected readonly reconciler: ReactiveTreeReconciler = new ReactiveTreeReconciler(
    this.bindings,
    this.props,
    this.flow,
    this.dom,
    this.timeline,
    this.elementTree,
    {
      program: () => this._game.program,
      nodePath: (node) => this.catalog.nodePath(node),
      loopPasses: (node, env, entries) => this.clears.loopPasses(node, env, entries),
      slotPlace: (outer, within) => this.clears.slotPlace(outer, within),
      mountStream: (parent, node, scope, before) => this.mountStream(parent, node, scope, before),
      mountCast: (parent, node, scope, before) => this.mountCast(parent, node, scope, before),
      updateElement: (element, state) => this.updateElement(element, state),
      moveElement: (element, before) => this.moveElement(element, before),
      destroyElement: (element) => this.destroyElement(element),
      rewriteCast: (cast, id, view) => this.casts.rewrite(cast, id, view),
      rewriteRemounted: (roots) => this.rewriteRemounted(roots),
    },
  );

  stylePictures(): StylePictureChange[] {
    return this.styleImages.stylePictures();
  }

  keepStyleImageRecords(kept: StyleImageRecords): void {
    this.styleImages.keepStyleImageRecords(kept);
  }

  redrawStylePictures(targets: readonly string[]): void {
    this.styleImages.redrawStylePictures(targets);
  }

  trackStyleReports(): void {
    this.styleImages.trackStyleReports();
  }

  untrackStyleReports(): void {
    this.styleImages.untrackStyleReports();
  }

  withStyleReports(records: StyleImageRecords): StyleImageRecords {
    return this.styleImages.withStyleReports(records);
  }

  carryReportedStyleImages(): void {
    this.styleImages.carryReportedStyleImages();
  }

  protected findElementById(id: string): Element | undefined {
    return this.elementTree.findElementById(id);
  }

  protected restorePicturesIn(root: Element): Promise<void>[] {
    if (!this._state.image && !this._state.styleImage && !this._state.styleImageNames) {
      return [];
    }
    const within = (element: Element) => isWithin(element, root);
    this.styleImages.recordNamedStyleImages();
    return [
      ...Object.keys(this._state.image ?? {}).map((target) => this.image.restore(target, within)),
      ...this.styleImages.restoreStyleImages(within),
    ];
  }

  showingNames(): string[] {
    return [...this.showingClaims().keys()].sort();
  }

  protected showingClaims(settled = false): Map<string, number> {
    const watched = this.catalog.showingWatched();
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
      this.timeline.retiringNames().forEach(claim);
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
    const exiting = this.timeline.exitingElements();
    write(settled ? [] : exiting, ["image", "mask"]);
    for (const [target, elements] of this.textRestorePlan()) {
      if (ownEntry(this._state.text, target)?.length) {
        write(elements, ["text", "stroke"]);
      }
    }
    for (const [target, events] of Object.entries(this._state.image ?? {})) {
      if (pictureShown(events)) {
        write(
          this.pictureElements(target).filter((el) => !this.pictureEmptied(el) && !this.styleImages.stylePinned(el)),
          ["image", "mask"],
        );
      }
    }
    if (this._state.styleImage) {
      write(
        this.styleImages.styleImageElements().filter(
          (el) =>
            pictureShown(this._state.styleImage?.[el.id]?.shows) && !this.pictureEmptied(el),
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
      if (settled && this.timeline.isLeavingRoot(el)) {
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
      for (const element of this.elementTree.displayTargetElements(root, target)) {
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
        if (this.elementTree.noteDisplayTarget(element, mark)) {
          this.composer.addToBatch(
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

  beginCompose(kind?: CompositionKind, number?: number): boolean {
    return this.composer.begin(kind, number);
  }

  composeWait(work: Promise<unknown>): void {
    this.composer.wait(
      work.then(
        () => undefined,
        (e) => this.bindings.reportError("Could not change the screen for this beat", e),
      ),
    );
  }

  afterCompose(work: () => void): void {
    this.composer.afterSent(work);
  }

  composeSource(source: ScriptLocation | undefined): void {
    this.composer.noteSource(source);
  }

  endCompose(options?: EndComposeOptions): Promise<void> {
    return this.composer.end(options);
  }

  startBeat(): number {
    return this.composer.startBeat();
  }

  override async emit<M extends string, P, R>(
    msg: RequestMessage<M, P, R> | NotificationMessage<M, P>,
    transfer?: ArrayBuffer[],
  ): Promise<R> {
    const taken = this.composer.take(msg);
    if (!taken) {
      return super.emit(msg, transfer);
    }
    return (taken.by === "composition" ? await taken.result : undefined) as R;
  }

  override async emitSettled<M extends string, P, R>(
    msg: RequestMessage<M, P, R>,
    transfer?: ArrayBuffer[],
  ): Promise<R | undefined> {
    const taken = this.composer.take(msg);
    if (!taken) {
      return super.emitSettled(msg, transfer);
    }
    return taken.by === "composition" ? this.settled(msg.method, Promise.resolve(taken.result as R)) : undefined;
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
    this.timeline.noteLayoutStyle(style);
    const breakpoints = this.breakpoints;
    const el = this.elementTree.create(parent, id, type, name, before);
    const marked = Boolean(name) && this.styleImages.markStyleImage(el);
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
    this.composer.enqueue(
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
    if (parent && before && this.styleImages.styleMatchesSiblings()) {
      this.styleImages.remarkStyleImages(parent.children.slice(parent.children.indexOf(el) + 1));
    }
    return el;
  }

  protected createImage(
    parent: Element | null,
    imageAssets: unknown[],
    property: string,
    state?: ElementState,
  ): Element {
    const { background, src } = this.pictures.withPictureLooks(() => ({
      background: imageAssets
        .map((a) => this.pictures.getBackgroundImageFromValue(a))
        .reverse()
        .join(", "),
      src: imageAssets.flatMap((a) => this.pictures.getImageSrcsFromValue(a))[0],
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
    this.reconciler.elementsGone(destroyed);
    this.timeline.dropExits((el) => destroyed.has(el));
    for (const { event, id } of this.elementTree.dropListeners(subtree)) {
      this.composer.enqueue(
        UnobserveElementMessage.type.notification({
          element: id,
          event,
          ...(retired ? { retired } : {}),
        }),
      );
    }
    const records = this._state.styleImage;
    if (records) {
      for (const id of subtree) {
        delete records[id];
      }
    }
    element.remove();
    this.composer.enqueue(
      DestroyElementMessage.type.request({
        element: element.id,
        ...(retired ? { retired } : {}),
      }),
    );
    if (siblingParent && siblingIndex >= 0 && this.styleImages.styleMatchesSiblings()) {
      this.styleImages.remarkStyleImages(siblingParent.children.slice(siblingIndex));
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
    this.composer.enqueue(
      MoveElementMessage.type.request({
        element: element.id,
        before: before?.id ?? null,
      }),
    );
    if (this.styleImages.styleMatchesSiblings()) {
      this.styleImages.remarkStyleImages(parent.children);
    }
  }

  protected clearEntryUpdates(
    element: Element,
    style: Record<string, string | null>,
    attributes: Record<string, string | null>,
  ): void {
    const restated = this.elementTree.takeEntryUpdates(element, style, attributes);
    if (restated) {
      this.updateElement(element, restated);
    }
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
    this.timeline.noteLayoutStyle(style);
    this.elementTree.noteEntryUpdate(element, state);
    const attributes =
      state?.attributes && Object.hasOwn(state.attributes, "class") && state.attributes["class"] == null
        ? { ...state.attributes, class: element.name }
        : state?.attributes;
    const breakpoints = this.breakpoints;
    if (this.reconciler.refreshing) {
      this._screenEdits += 1;
    }
    this.composer.noteUpdated(element);
    this.noteElementShowing(element, state);
    this.composer.enqueue(
      UpdateElementMessage.type.request({
        element: element.id,
        content,
        style,
        attributes,
        breakpoints,
      }),
    );
  }

  setMotion(motion: boolean, still = false, endsTransitions = true): void {
    this.timeline.setMotion(motion, still, endsTransitions);
  }

  get still(): boolean {
    return this.timeline.still;
  }

  beginBeat(time: number, number?: number, wordsAfter?: number): Promise<number | null> | undefined {
    return this.motions.beginBeat(time, number, wordsAfter);
  }

  closeBeat(): void {
    this.motions.closeBeat();
  }

  wordsTime<T extends number | undefined>(time: T, target = ""): T | number {
    return this.motions.wordsTime(time, target);
  }

  joinBeat(): void {
    this.composer.joinBeat();
  }

  protected enterAfterVacate(element: Element, frame: Element): void {
    const beat = this._vacating.get(frame);
    if (!beat || beat !== this.motions.beat || beat.leavePlayed) {
      return;
    }
    this.updateElement(element, { style: { display: "none" } });
    this._awaitingEntry.add(element);
    (beat.staged ??= new WeakSet()).add(element);
    (beat.entering ??= []).push(element);
    this.noteHidden(element, true);
    let entered = false;
    const enter = () => {
      if (!entered) {
        entered = true;
        this._awaitingEntry.delete(element);
        this.noteHidden(element, false);
        if (this.attached(element)) {
          this.updateElement(element, { style: { display: null } });
        }
      }
    };
    this.motions.own(beat, {
      phase: "move",
      start: () => {
        enter();
        return Promise.resolve();
      },
      finish: enter,
      settle: enter,
    });
  }

  settleBeatPictures(): void {
    this.motions.settleBeatPictures();
  }

  endLeave(): boolean {
    return this.motions.endLeave();
  }

  protected saveTargetState(
    bucket: "style" | "attributes",
    target: string,
    patch: Record<string, string | null> | null,
  ): void {
    const map = (this._state[bucket] ??= {});
    const state = ownEntry(map, target) ?? setOwnEntry(map, target, {});
    if (patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (v) {
          setOwnEntry(state, k, v);
        } else {
          delete state[k];
        }
      }
    } else {
      setOwnEntry(map, target, {});
    }
  }

  protected attached(element: Element): boolean {
    return this.elementTree.attached(element);
  }

  protected readonly _indicator = new WaitingIndicator({
    save: (target, style, attributes, waiting) => {
      this.saveTargetState("style", target, style);
      this.saveTargetState("attributes", target, attributes);
      this.streams.saveEntryStyle(target, style, waiting);
      this.streams.saveEntryAttributes(target, attributes, waiting);
    },
    silent: () => Boolean(this.context?.system?.simulating),
    elements: (target, waiting) => this.findElements(target).filter((el) => !waiting || this.streams.waits(el)),
    moving: (animate) => (animate ? this.timeline.canMove() : this.timeline.moving()),
    styles: () => this.context?.style as Record<string, unknown> | undefined,
    update: (el, state) => this.updateElementUncounted(el, state),
    attached: (el) => this.attached(el),
    withLine: (work) => this.composer.withLine(work),
    afterLine: (work) => this.afterCompose(work),
    play: (elements, presence) => this.timeline.playPresence(elements, presence),
  });

  setWaitingIndicator(target: string, mode: IndicatorMode, all = false, animate = false): void {
    this._indicator.set(target, mode, !all, animate);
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
      this.updateElement(targetEl, { style: { display: this.timeline.isRoot(targetEl) ? null : "flex" } });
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
        if (!this.isSlotElement(targetEl) || this.catalog.ownPaths.text.has(path) || this.catalog.ownPaths.image.has(path)) {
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

  protected _unknownLayoutVerbs = new Set<string>();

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
      this.composer.onBeat(
        SpeechMessage.type.notification({
          ...(speech?.character ? { character: speech.character } : {}),
          spans,
          ...(beeps ? { beeps } : {}),
          ...(voiced ? { voiced: true as const } : {}),
          ...(voiced && instant ? { revealed: true as const } : {}),
          ...(time != null ? { time: this.wordsTime(time) } : {}),
        }),
        !instant && time != null,
      ),
    );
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
    return rootLayoutElement.findChild(this.catalog.layoutRootName(uiName));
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
          setOwnEntry((effects ??= {}), entry.name, def);
        }
      }
    }
    return effects;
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
    const { builtin, authored } = this._game.styleOrigins;
    this.constructStyle("builtins", { styles: withLayoutRoots(builtin) });
    this.constructStyle("styles", { styles: authored, authored: true });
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

  static readonly MANAGED_LAYOUTS = MANAGED_LAYOUTS;

  constructLayoutsFromAst(...structNames: string[]): void {
    this._mountedLayouts = new Map();
    this._mountedScreens = new Map();
    this._premounts = new Map();
    const layouts = this._game.program?.sparkle?.layouts;
    if (!layouts) {
      return;
    }
    if (this._building) {
      this.bindings.watch();
    }
    const targetAllLayouts = !structNames || structNames.length === 0;
    const validLayoutNames = !targetAllLayouts
      ? structNames
      : Object.keys(layouts).filter((name) => name === "main");
    for (const layoutName of validLayoutNames) {
      if (layoutName && !layoutName.startsWith("$")) {
        const layout = ownEntry(layouts, layoutName);
        if (layout) {
          this.constructLayoutFromAst(layout);
        }
      }
    }
    if (this._building) {
      this.noteBuildWrites();
    } else {
      this.bindings.takeChanges();
    }
  }

  protected mountScreenFrame(name: string): ScreenFrame | undefined {
    const mounted = this._mountedScreens.get(name);
    if (mounted) {
      return mounted;
    }
    const screen = ownEntry(this._game.program?.sparkle?.screens, name);
    if (!screen?.children?.length) {
      return undefined;
    }
    const element = this.createElement(
      this.getOrCreateRootLayoutElement(),
      layoutRoot(this.catalog.screenRootName(screen), "cover"),
    );
    const scope = makeScope({}, { base: this.catalog.rootOf(`screen:${screen.name}`) });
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
    this.timeline.noteRoot(element, { screen: name });
    const group = this.reconciler.mountChildren(element, screen.children, scope, null);
    const fallback = this.reconciler.appendSlot(element, scope, group);
    frame.hosts.add(fallback);
    frame.fallback = fallback;
    this.hideUnwrittenTargets(element);
    return frame;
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
        ownEntry(layouts, name)?.screen === screen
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

  protected rehostScreenLayouts(screen: string, frame: ScreenFrame): void {
    const layouts = this._game.program?.sparkle?.layouts;
    const slot = liveSlotOf(frame);
    for (const [name, entry] of [...this._mountedLayouts]) {
      if (entry.screen !== screen) {
        continue;
      }
      const placed = isWithin(entry.element, frame.element);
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
      const layout = ownEntry(layouts, name);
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
    const slot = frame ? liveSlotOf(frame) : undefined;
    const parent =
      slot?.parent ?? frame?.element ?? this.getOrCreateRootLayoutElement();
    const uiEl = this.createElement(
      parent,
      layoutRoot(
        this.catalog.layoutRootName(layout.name),
        frame ? (slot === frame.fallback ? "fill" : "slot") : "cover",
      ),
      slot ? anchorFor(slot) : null,
    );
    slot?.content.push({ el: uiEl });
    const scope = makeScope({}, { base: this.catalog.rootOf(`layout:${layout.name}`) });
    this.timeline.noteRoot(uiEl, { layout: layout.name });
    this._mountedLayouts.set(layout.name, {
      element: uiEl,
      scope,
      ...(layout.screen ? { screen: layout.screen } : {}),
      ...(slot ? { slot } : {}),
    });
    this.reconciler.mountChildren(uiEl, layout.children, scope, null);
    if (this.searchForAll(uiEl, PAGE_COLUMN).length > 0) {
      this.page.mounted();
    }
    return uiEl;
  }

  protected _heldRoom = new Map<Element, { target: string; signature: string }>();

  protected mountStream(
    parent: Element,
    node: StreamNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    const follow = { "data-follow": "end" };
    const el = this.dom.mountElement(parent, node, scope, before);
    this.updateElement(el, { attributes: follow });
    this.elementTree.noteStream(el);
    if (parent.parent) {
      this.updateElement(parent, { attributes: follow });
    }
    const templated = this.templatedKeyOf(parent, node, layoutStreams);
    if (templated) {
      const { key, layout, index } = templated;
      const at = { layout, index };
      const bottom = this.streamSettings.stackAtMount(node, at, scope.env) === "bottom";
      if (bottom || this.streamSettings.restacks(node)) {
        this.updateElement(el, { attributes: { [STREAM_STACK_ATTRIBUTE]: bottom ? "bottom" : null } });
      }
      const mounted: MountedStream = {
        key,
        at,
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
    return this.elementTree.inside(el, holders);
  }

  protected insideStream(el: Element): boolean {
    return this.elementTree.insideStream(el);
  }

  protected mountCast(
    parent: Element,
    node: StreamNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element {
    const el = this.dom.mountElement(parent, node, scope, before);
    this.elementTree.noteCast(el);
    const key = this.templatedKeyOf(parent, node, layoutCasts)?.key;
    if (key) {
      const mounted: MountedCast = { key, element: el, node, scope, views: new Map() };
      scope.casts.push(mounted);
      this.casts.mounted(mounted);
    }
    return el;
  }

  protected entryTargets(roots: Element[], target: string, names?: NamesRead): Element[] {
    return this.elementTree.entryTargets(roots, target, names);
  }

  protected listen(el: Element, event: keyof EventMap, respond: (event: Event) => void): void {
    this.elementTree.listen(event, el.id, (received) => {
      this.scopes.across(() => this._game.inOrder(() => respond(received)));
      this.refreshLayouts();
    });
    this.markHandler(el);
    this.composer.enqueue(
      ObserveElementMessage.type.notification({ element: el.id, event, stopPropagation: true, once: false }),
    );
  }

  protected markHandler(el: Element): void {
    this.updateElementUncounted(el, { attributes: { [HANDLER_ATTRIBUTE]: "" } });
  }

  refreshLayouts(): void {
    if (!this._reactive) {
      return;
    }
    if (this._game.context?.system?.simulating) {
      return;
    }
    this.reconciler.refresh((refreshScope) => {
      for (const [screen, frame] of this._mountedScreens) {
        refreshScope(frame.scope);
        this.rehostScreenLayouts(screen, frame);
      }
      for (const { scope } of this._mountedLayouts.values()) {
        refreshScope(scope);
      }
    });
    this.streams.hold();
    this.composer.flush();
  }

  protected rewriteRemounted(roots: Element[]): void {
    if (roots.length === 0 || this.context?.system?.simulating) {
      return;
    }
    const rebuilt = (el: Element) => roots.some((root) => isWithin(el, root));
    const replaced = (el: Element) => rebuilt(el) || this.elementTree.slotsReplaced(el);
    for (const [target, planned] of this.textRestorePlan()) {
      const elements = planned.filter(replaced);
      if (elements.length === 0) {
        continue;
      }
      for (const el of elements) {
        this.timeline.contentsOf(el).add("text");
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
    this.streams.remounted(replaced, rebuilt, (el) => roots.some((root) => isWithin(root, el)));
    this.streams.rewriteHeld(
      (el) => roots.some((root) => isWithin(el, root) || isWithin(root, el)) || replaced(el),
    );
  }

  loadTheme(variables: Record<string, string>): void {
    const breakpoints = this.context?.config?.ui?.breakpoints;
    const settings = this.themeSettings.read();
    if (breakpoints) {
      this.composer.enqueue(
        SetThemeMessage.type.request({ breakpoints, ...settings, variables: Object.keys(variables) }),
      );
    }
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

  layoutHoldsLine(layoutName: string, element: string, line: LineLabels): boolean {
    const sparkle = this._game.program?.sparkle;
    return sparkle?.layouts
      ? holdsLine(
          sparkle,
          layoutName,
          element,
          line,
          (node) => this.scopes.branchOf(layoutName, node, () => this.mountedBranch(layoutName, node)),
          (template, key) => this.scopes.labelOf(layoutName, template, key, () => this.streams.envOf(layoutName, template)),
        )
      : this.layoutHolds(layoutName, [element], true);
  }

  layoutClaimsLine(layoutName: string, element: string, line: LineLabels): boolean {
    const closed = !this._mountedLayouts.has(layoutName) && !this.openedLayoutsAfter([]).includes(layoutName);
    return claimsVariantLine(
      this._game.program?.sparkle,
      layoutName,
      element,
      line,
      (node) => (closed ? undefined : this.scopes.branchOf(layoutName, node, () => this.mountedBranch(layoutName, node))),
      (template, key) => this.scopes.labelOf(layoutName, template, key, () => (closed ? {} : this.streams.envOf(layoutName, template))),
    );
  }

  protected mountedBranch(layoutName: string, node: IfNode | MatchNode | ForNode): number | undefined {
    const mounted = this._mountedLayouts.get(layoutName);
    if (!mounted) {
      return undefined;
    }
    const screen = mounted.screen ? this._mountedScreens.get(mounted.screen) : undefined;
    return mountedBranch(screen ? [mounted.scope, screen.scope] : [mounted.scope], node);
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
      const name = openedName(event);
      const layout = event.control === LayoutVerb.open ? ownEntry(sparkle.layouts, name) : undefined;
      if (!layout || this._mountedLayouts.has(name) || !templatesReadScope(sparkle, name)) {
        continue;
      }
      const framed = layout.screen ? this._mountedScreens.get(layout.screen) : undefined;
      const element = this.bindings.withoutChanges(() => this.constructLayoutFromAst(layout));
      this.hideUnwrittenTargets(element);
      const frame = layout.screen ? this._mountedScreens.get(layout.screen) : undefined;
      const hidden = frame && frame !== framed ? frame.element : element;
      this.updateElement(hidden, { style: { visibility: "hidden" } });
      this._premounts.set(name, { element, hidden, framed });
      this.scopes.mounted(name);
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
      !this.timeline.isLeavingRoot(premount.hidden)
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
    const layout = ownEntry(layouts, name);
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
          opens.delete(pendingOpen);
          if (opens.size === 0 && this._pendingOpens.get(name) === opens) {
            this._pendingOpens.delete(name);
          }
          this.composer.releaseMount(mount);
          resolve();
        };
      });
      this.composer.ownMount(mount);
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
        element = this.bindings.withoutChanges(() => this.constructLayoutFromAst(layout));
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
      layoutArrivesByStyle("enter", clauses, this.timeline.looksOf({ layout: layout.name })) && !instant && this.timeline.moving();
    const enter = routed
      ? []
      : this.resolveLayoutAnimations("enter", clauses, instant, styled);
    const own = enter.length ? [{ element, animations: enter }] : [];
    const accompanying = instant ? [] : parts;
    const effects = () => [...own, ...accompanying.filter((part) => this.partTargetLive(part.element))];
    if (styled || (own.length > 0 && !instant)) {
      this.motions.stage([arriving]);
    }
    if (styled) {
      this.timeline.arrive([arriving]);
      if (own.length || accompanying.length) {
        const beat = this.composer.composingBeat();
        if (beat) {
          this.motions.own(beat, {
            phase: "arrive",
            start: () => this.timeline.animateElements(effects()),
            finish: () => {},
            settle: () => {},
          });
        } else {
          void this.timeline.animateElements(effects());
        }
      }
      await restored;
      return;
    }
    if ((own.length || accompanying.length) && !instant) {
      const beat = this.composer.composingBeat();
      if (beat) {
        this.updateElement(element, { style: { visibility: "hidden" } });
        let started = false;
        this.motions.own(beat, {
          phase: "arrive",
          start: () => {
            started = true;
            this.updateElement(element, { style: { visibility: null } });
            return this.timeline.animateElements(effects());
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
      const entering = this.timeline.animateElements(effects());
      if (this.composer.composing) {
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
    this.timeline.noteLeavingRoot(element);
    this.styleImages.forgetStyleImagePlaces();
    const travel = this.streams.joinBeforeClose(name, instant);
    const styled =
      layoutArrivesByStyle("exit", clauses, this.timeline.looksOf({ layout: name })) && !instant && this.timeline.moving();
    const exit = routed
      ? []
      : this.resolveLayoutAnimations("exit", clauses, instant, styled);
    const effects = exit.length ? [{ element, animations: exit }] : [];
    const traveling = travel ? this.composer.composingBeat() : undefined;
    const vacates =
      frame && !leaving
        ? (traveling ?? (styled || (effects.length && !instant) ? this.composer.composingBeat() : undefined))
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
          this.timeline.retireNow(retiring);
          return;
        }
        if (closed) {
          return;
        }
        closed = true;
        exited ??= Promise.resolve();
        this.composer.flush();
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
        const retired = this.timeline.beginRetirement(element, {
          name,
          pin: this._game.module.assets?.retireLayout(name),
          beside: styled && effects.length > 0,
        });
        retiring = retired;
        exited = Promise.all([
          styled
            ? this.timeline.present([element], "hide", () => ({ retiring: retired }), null, traveling).then(() => {
                if (!vacates) {
                  this.timeline.retire(retired, "presence");
                }
              })
            : undefined,
          effects.length
            ? this.timeline.animateElements(effects).then(() => {
                if (!vacates) {
                  this.timeline.retire(retired, "beside");
                }
              })
            : undefined,
        ]);
        return exited;
      };
      this.motions.own(traveling, {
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
      this.timeline.retireElement(
        element,
        name,
        this._game.module.assets?.retireLayout(name),
        effects,
      );
      return;
    }
    if (effects.length && !instant && this.composer.composing) {
      const retiring = this.timeline.beginRetirement(element, {
        name,
        pin: this._game.module.assets?.retireLayout(name),
      });
      this._mountedLayouts.delete(name);
      const beat = this.composer.composingBeat();
      if (beat) {
        this.motions.own(beat, {
          phase: "leave",
          removes: true,
          start: () => this.timeline.animateElements(effects),
          finish: () => this.timeline.retire(retiring),
          settle: () => this.timeline.retire(retiring),
        });
        return;
      }
      void this.timeline.animateElements(effects).then(() =>
        this.timeline.retire(retiring),
      );
      return;
    }
    if (effects.length && !instant) {
      await this.timeline.animateElements(effects);
    }
    this.destroyElement(element);
    this._mountedLayouts.delete(name);
    this._game.module.assets?.releaseLayout(name);
    if (frame && !leaving) {
      this.releaseIdleScreen(entry.screen!);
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
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && !this.bindings.setHostField(["game", name, key], value)) {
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
      this.bindings.reportError("Could not open the ending layout", e);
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
        this.bindings.reportError("Could not open the loading layout", e);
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
    const src = this.pictures.getVideoSrcByName(cutscene.name);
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
      ...this.pictures.getMovieMixer(),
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

  async openInside(
    screen: string,
    name: string,
    clauses?: LayoutClauses[],
    instant = false,
    parts: { element: Element; animations: Animation[] }[] = [],
  ): Promise<void> {
    if (!this._reactive) {
      this.showLayout(name);
      return;
    }
    const { toClose, pending } = this.replacedInside(screen, name);
    const held = ownEntry(this._game.program?.sparkle?.layouts, name)?.screen;
    await this.holdingScreens(held ? [held] : [], () =>
      Promise.all([
        ...[...toClose, ...pending].map((n) =>
          this.closeLayout(n, clauses, instant),
        ),
        this.openLayout(name, clauses, instant, false, parts),
      ]),
    );
  }

  protected replacedInside(screen: string, name: string): { toClose: string[]; pending: string[] } {
    const toClose = [...this._mountedLayouts.entries()]
      .filter(
        ([n, entry]) =>
          n !== name &&
          this.layoutShown(n) &&
          !UIModule.MANAGED_LAYOUTS.has(n) &&
          entry.screen === screen,
      )
      .map(([n]) => n);
    const layouts = this._game.program?.sparkle?.layouts;
    const pending = [...this._pendingOpens.keys()].filter(
      (n) =>
        n !== name &&
        !UIModule.MANAGED_LAYOUTS.has(n) &&
        !toClose.includes(n) &&
        ownEntry(layouts, n)?.screen === screen,
    );
    return { toClose, pending };
  }

  protected screenTargets(screen: string): string[] {
    const layouts = this._game.program?.sparkle?.layouts;
    return [
      ...[...this._mountedLayouts]
        .filter(([name, entry]) => entry.screen === screen && this.layoutShown(name))
        .map(([name]) => name),
      ...[...this._pendingOpens.keys()].filter((name) => ownEntry(layouts, name)?.screen === screen),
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
      if (this.timeline.isLeavingRoot(node)) {
        return false;
      }
    }
    return true;
  }

  protected readonly layoutTree = layoutTreeOf(() => this._game.program?.sparkle);

  isScreen(name: string): boolean {
    return this.layoutTree.isScreen(name);
  }

  protected layoutsAfter(instructions: readonly LayoutInstruction[]): OpenLayout[] | undefined {
    return openLayoutsAfter(this._state.layout, instructions, this.layoutTree);
  }

  protected recordOpen(instructions: LayoutInstruction[]): void {
    this.stateStore.recordOpen(this.layoutsAfter(instructions), this.screensClosedAfter(instructions));
  }

  screensClosedAfter(instructions: LayoutInstruction[]): string[] {
    return screensClosedAfter(this._state.screensClosed, instructions, this.layoutTree) ?? [];
  }

  autoLayoutsAfter(instructions: LayoutInstruction[]): string[] {
    return autoNames(this.layoutsAfter(instructions));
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

  protected _layoutsAfterBeat: readonly OpenLayout[] | undefined;

  forgetClosedLayouts(runs: readonly (readonly LayoutInstruction[])[], restored = false): void {
    if (!this._game.program?.sparkle?.layouts) {
      return;
    }
    const turn = layoutTurn(this._state.layout ?? [], runs, restored, this.layoutTree);
    const { closed, changed } = turn;
    this._layoutsAfterBeat = turn.reached;
    if (changed.size === 0) {
      return;
    }
    const leaving = (targets: readonly string[], forgotten: ReadonlySet<string>, names: NamesRead = "line") =>
      leavingContent(targets, turn, forgotten, {
        contentPlaces: (target) => this.catalog.contentPlaces(target, names),
        indexedPlace: (target, layouts) => this.catalog.indexedPlace(target, layouts, names),
      });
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
      "all",
    );
    this.image.forget(pictures.gone, pictures.emptied);
    this.forgetStyleImagesIn(changed);
  }

  protected forgetStyleImagesIn(changed: ReadonlySet<string>): void {
    const records = this._state.styleImage;
    if (!records) {
      return;
    }
    const simulating = this.context?.system?.simulating;
    const leaving = [...changed].flatMap((root) => this.catalog.rootOf(root) ?? []);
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
    return ["main", ...openNames(this.layoutsAfter(instructions))];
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
    this.recordOpen(instructions);
    const open = this._state.layout ?? [];
    if (
      this._layoutsAfterBeat?.length === open.length &&
      this._layoutsAfterBeat.every(({ path }, index) => samePath(path, open[index]!.path))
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
          return opensInside(e)
            ? this.openInside(e.name, openedName(e), clauses, instant, parts)
            : this.openLayout(e.name, clauses, instant, Boolean(e.auto), parts);
        case LayoutVerb.close:
          return this.isScreen(e.name)
            ? this.closeScreen(e.name, clauses, instant)
            : this.closeLayout(e.name, clauses, instant, Boolean(e.auto));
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
          const screen = e.control === LayoutVerb.open ? ownEntry(layouts, e.name)?.screen : undefined;
          return screen ? [screen] : [];
        }),
      ),
    ];
    const epoch = this._game.connection.epoch;
    const segments: LayoutInstruction[][] = [[]];
    for (const e of instructions) {
      if (opensInside(e)) {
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
      if (segment.length === 1 && opensInside(segment[0]!)) {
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
    if (opensInside(e)) {
      const { toClose, pending } = this.replacedInside(e.name, openedName(e));
      return {
        closing: toClose,
        changes: toClose.length > 0 || pending.some((name) => this.openPending(name)) || !this.layoutShown(openedName(e)),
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
      e.control === LayoutVerb.open &&
      (!opensInside(e) || (departing.length === 0 && !this.layoutShown(openedName(e))));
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
    const playing = this.timeline.animateElements(effects);
    const beat = this.composer.composingBeat();
    if (beat) {
      this.motions.own(beat, { phase: "arrive", start: () => playing, finish: () => {}, settle: () => {} });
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

  protected findElements(target: string, writes = false): Element[] {
    return this.elementTree.findElements(target, writes);
  }

  protected searchForAll(parent: Element, target: string, found?: Element[]): Element[] {
    return this.elementTree.searchForAll(parent, target, found);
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
      this.composer.composing ||
      this.timeline.retiring.size > 0 ||
      this.streams.active ||
      this.casts.active ||
      elements.some((el) => el.name !== name) ||
      elements.length !== this.textElements(target).length
    );
  }

  getTransientTargets() {
    return this.clears.targets();
  }

  getImageSrcsByName(name: string): string[] | null {
    return this.pictures.getImageSrcsByName(name);
  }

  layeredImageFiles(name: string): ImageLayer[] | undefined {
    return this.pictures.layeredImageFiles(name);
  }

  getFraming(name: string | undefined): PictureFraming | undefined {
    return this.pictures.getFraming(name);
  }

  getFontNamesForLayout(layoutName: string): string[] {
    return this.catalog.fontNames(layoutName);
  }

  layoutHolds(layoutName: string, elements: readonly string[], outsideCasts = false): boolean {
    return this.catalog.layoutHolds(layoutName, elements, outsideCasts);
  }

  protected get layoutsReached(): readonly OpenLayout[] {
    return this._layoutsAfterBeat ?? this._state.layout ?? [];
  }

  protected picturePlace(target: string): string | null | undefined {
    return this.catalog.indexedPlace(target, this.layoutsReached, "all");
  }

  savedTargets(): string[] {
    return [
      ...new Set([
        ...Object.keys(this._state.text ?? {}),
        ...Object.keys(this._state.image ?? {}),
      ]),
    ];
  }

  keepThroughConnect(targets: string[], clears?: Instructions["clears"]): void {
    this._keptThroughConnect = targets;
    this.clears.resume(clears);
  }

  textElements(target: string): Element[] {
    return this.elementTree.textElements(target);
  }

  protected pictureElements(target: string): Element[] {
    return this.elementTree.textElements(target, "all");
  }

  protected placedElements(target: string, within?: (element: Element) => boolean): Element[] {
    if (!within || !target.includes("#")) {
      return this.pictureElements(target);
    }
    const place = this.picturePlace(target);
    return place === undefined
      ? []
      : this.pictureElements(target.split("#")[0]!).filter((el) => this.elementPath(el) === place);
  }

  protected lineTargets(target: string, line: LineLabels | undefined): Element[] {
    return this.elementTree.lineTargets(target, line);
  }

  elementPath(el: Element): string | undefined {
    return this.elementTree.elementPath(el);
  }

  isSlotElement(el: Element): boolean {
    return this.elementTree.isSlotElement(el);
  }

  protected clearReach(target: string, reach: TextReasonRule["reach"]): Element[] {
    return this.elementTree.clearReach(target, reach, this._state.line);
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
    const emptiedAt = (el: Element) =>
      Math.max(...this.clears.keysOf(el).map((key) => ownEntry(cleared, key) ?? -Infinity));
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
    if (!this.clears.written(el)) {
      return false;
    }
    const saved = this.limited(el) ? this.textFor(target, el) : ownEntry(this._state.text, target);
    return saved !== undefined && !holdsWords(saved);
  }

  heldTextElements(): Set<Element> {
    return new Set([...this.textRestorePlan().values()].flat());
  }

  protected savedElements(): Set<Element> {
    const plan = this.textRestorePlan();
    return new Set([
      ...Object.keys(this._state.text ?? {}).flatMap((target) => plan.get(target) ?? []),
      ...Object.keys(this._state.image ?? {}).flatMap((target) => this.withoutEmptiedLive(target) ?? this.pictureElements(target)),
      ...(this._state.styleImage ? this.styleImages.styleImageElements().filter((el) => this.styleImages.stylePinned(el)) : []),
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
      const within = elements.filter((el) => isWithin(el, root));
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
    const unwritten = [...this.catalog.contentSlots]
      .filter((target) => !this.holdsSaved(target, saved))
      .flatMap((target) => this.textElements(target).filter((el) => this.isSlotElement(el)));
    for (const el of [...unwritten, ...this.emptiedLive(saved)]) {
      if (inLayout(el)) {
        this.noteHidden(el, true);
        this.updateElementUncounted(el, { style: { display: "none" } });
      }
    }
    this.streams.hold();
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
        this.composer.enqueue(
          ObserveElementMessage.type.notification({
            element: targetEl.id,
            event,
            stopPropagation,
            once,
          }),
        );
        this.elementTree.listen(event, targetEl.id, callback as (event: Event) => any);
      } else {
        this.elementTree.unlisten(event, targetEl.id);
        if (!this.elementTree.listensOn(targetEl.id)) {
          this.updateElementUncounted(targetEl, {
            attributes: { [HANDLER_ATTRIBUTE]: null },
          });
        }
        this.composer.enqueue(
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
          if (collectNodes(view.group).some((root) => $.attached(root))) {
            this.mark(view, "data-typing", null);
          }
        }
        this._typing.clear();
      }

      protected _presented?: Omit<Presented, "complete"> & { instant: boolean };

      protected _beat?: StreamAheadLine;

      protected _closing = new Map<string, StreamState>();

      protected _loaded = false;

      protected _resumed = false;

      entries(layout: string, index = 0): readonly StreamEntry[] {
        return $._state.streams?.[streamKey(layout, index)]?.entries ?? [];
      }

      runLines(layout: string, index = 0, turns = false): number {
        const run = this.runOf(streamKey(layout, index));
        return !run || run.ends || (turns && run.waited) ? 0 : run.lines;
      }

      protected runOf(key: string): StreamRunState | undefined {
        return ownEntry($._state.streamRuns, key);
      }

      loaded(): void {
        this._loaded = true;
        this._reveals.clear();
        this._closing.clear();
        this._typing.clear();
        this._beat = undefined;
        for (const stream of Object.values($._state.streams ?? {})) {
          numberEntries(stream);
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
          const lines = layoutStreams(sparkle, layout).map((node, index) => {
            const id = streamKey(layout, index);
            const at = { layout, index };
            const line = this.entryFor(node, instructions, at);
            const pending = ending.get(id);
            const joins = pending !== undefined && !this.continuesEntry(node, line, pending, at);
            const { entryProps } = $.streamSettings;
            const after = entryProps.startsAfter({
              template: line && this.resolvedTemplate(node, line, at),
              propOf: entryProps.propsAt(node, at, run?.lanes.get(id)?.gathering.reads ?? instructions),
              known: knownAfter(states[id], states[id]?.beat === beat || Boolean(instructions.hold), key, (last) =>
                this.continuesEntry(node, line, last, at),
              ),
            });
            return { node, id, at, line, joins, adds: joins || (line !== undefined && !after), after };
          });
          const adds = lines.some((stream) => stream.adds);
          const entered = lines.some((stream) => stream.line !== undefined);
          const repeated =
            Boolean(instructions.hold) || lines.some(({ id }) => states[id]?.beat === beat);
          for (const { node, id, at, line, joins, after } of lines) {
            const lane = run?.lanes.get(id);
            const stream = states[id] ?? { entries: [], current: 0 };
            const repeat = stream.beat === beat || Boolean(instructions.hold);
            const previous = this.runOf(id);
            const takes = line !== undefined || joins;
            const empties =
              !repeated && !takes && $.clears.stream(node, id) &&
              stream.entries.length > (stream.reserved ?? 0) && endsLinesIn($._game, instructions, layout);
            const { stack, kept: keptStack, turns, clears, carry, run: counted } = $.streamSettings.turnOf(instructions, {
              node, at, lane, previous, events: own, takes, repeat, entered, adds, empties,
            });
            this.restack(id, stack);
            const kept = repeated ? ownEntry($._state.streamAhead, id) : lane?.ahead.map(aheadLine);
            if (kept && kept.length > 0) {
              aheads.set(id, kept);
            }
            if (repeated) {
              if (previous) {
                runs.set(id, previous);
              }
            } else if (adds || entered) {
              runs.set(id, counted);
            }
            const reserves = lane !== undefined && !(turns && !clears);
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
                      (!endsAfter(position, entry) || !this.addsAfterAt(node, entry, at, lane.aheadReads[position]))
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
                holdsOwn: reserves && !endsAfter(-1, line),
                after,
                propOf: $.streamSettings.entryProps.propsAt(node, at, instructions),
              },
              ahead,
              at,
            );
            stream.beat = beat;
            stream.key = key;
            if (keptStack) {
              stream.stack = keptStack;
            } else {
              delete stream.stack;
            }
            live[id] = stream;
          }
        }
        this._closing.clear();
        for (const [id, stream] of before) {
          if ((!live[id] || live[id].restart?.closed) && this.joinPending(stream, streamAt(id), instructions)) {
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

      protected restack(id: string, stack: StreamSettings["stack"]): void {
        const bottom = stack === "bottom";
        for (const mount of this._mounted.get(id) ?? []) {
          if (mount.bottom === bottom) {
            continue;
          }
          mount.bottom = bottom;
          $.updateElement(mount.element, { attributes: { [STREAM_STACK_ATTRIBUTE]: bottom ? "bottom" : null } });
          for (const view of mount.entries) {
            if (view.reserved) {
              this.mark(view, STREAM_RESERVED_ATTRIBUTE, bottom ? "" : null);
            }
          }
        }
      }

      protected recordStream(
        stream: StreamState,
        node: StreamNode,
        instructions: Instructions,
        options: { repeat: boolean; carry?: number; closed: boolean; holdsOwn: boolean; after: boolean; propOf: EntryPropOf },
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
        const { after, repeat } = options;
        const arriving = (entry: StreamEntry) =>
          $.streamSettings.entryProps.arriving(entry, this.resolvedTemplate(node, entry, at), at, options.propOf);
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
        const joined = restart?.closed || !joining ? undefined : repeat ? joining : arriving(joining);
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
        const added = extended ?? (repeat && !after ? stream.entries[stream.current] : undefined);
        const own: StreamEntry | undefined = line && {
          ...line,
          id,
          ...(extended && (restart || extended.carried) ? { carried: true as const } : {}),
          ...(added?.from ? { from: added.from } : {}),
        };
        const entry = own && !after && !added ? arriving(own) : own;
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

      protected addsAfterAt(node: StreamNode, entry: StreamEntry, at: StreamAt, reads: Instructions | undefined): boolean {
        return addsAfter(this.resolvedTemplate(node, entry, at), $.streamSettings.entryProps.propsAt(node, at, reads));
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
            Object.keys(line.shown).every((target) => ownEntry(last.text, target)),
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
        const nodes = layoutStreams(sparkle, layout);
        const index = nodes.findIndex((node) => node.templates.includes(template));
        return index < 0 ? {} : this.scopeEnv(nodes[index]!, { layout, index });
      }

      scopeEnv(node: StreamNode, at: StreamAt): ReactiveEnv {
        return $.scopes.envOf(at.layout, node, $.attachedMount(this._mounted.get(streamKey(at.layout, at.index)))?.scope.env);
      }

      templateFor(node: StreamNode, instructions: Instructions, at: StreamAt): number {
        const sparkle = $._game.program?.sparkle;
        const scope = $.attachedMount(this._mounted.get(streamKey(at.layout, at.index)))?.scope;
        let env: ReactiveEnv | undefined;
        const envOf = () => (env ??= this.scopeEnv(node, at));
        const caller = scope?.slots ? $.slotCaller(scope.slots) : layoutStreamCallers(sparkle, at.layout)[at.index];
        const cueParenTarget = $.context?.config?.["interpreter"]?.fallbacks?.text_cue;
        return streamTemplate(node, instructions, {
          labelOf: (child, key) => $.scopes.labelOf(at.layout, child, key, envOf),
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
        const template = $.scopes.forLine(instructions, () => this.templateFor(node, instructions, at));
        if (template < 0) {
          return undefined;
        }
        return streamEntry(node, template, instructions, text);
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

      keepsRoom(el: Element): boolean {
        return this.plannedRoom(el).has(el);
      }

      protected plannedRoom(settled?: Element) {
        const plan = new Map<Element, { target: string; events: TextInstruction[] }>();
        const sparkle = $._game.program?.sparkle;
        for (const [layout, mounted] of $._mountedLayouts) {
          const root = mounted.element;
          const ahead = layoutStreams(sparkle, layout)
            .map((_, index) => ownEntry($._state.streamAhead, streamKey(layout, index)) ?? [])
            .reduce((longest, lines) => (lines.length > longest.length ? lines : longest), []);
          if (ahead.length === 0 || !root || !$.partTargetLive(root)) {
            continue;
          }
          const host = mounted.screen ? $._mountedScreens.get(mounted.screen)?.element : undefined;
          const others = host
            ? [...$._mountedLayouts]
                .filter(([name, other]) => name !== layout && isWithin(other.element, host))
                .map(([, other]) => other.element)
            : [];
          const owns = (el: Element) =>
            isWithin(el, root) ||
            (host !== undefined &&
              isWithin(el, host) &&
              !others.some((other) => isWithin(el, other)));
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
                  $.timeline.contentsOf(el).size === 0 &&
                  (el === settled || !$.timeline.losesContent(el))
                ) {
                  plan.set(el, { target, events });
                }
              }
            }
          }
        }
        return plan;
      }

      hold(settled?: Element): void {
        if ($.context?.system?.simulating) {
          return;
        }
        const plan = this.plannedRoom(settled);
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
              ...($.timeline.contentsOf(el).size === 0 ? { style: { display: "none" } } : {}),
              attributes: { text: null, [HELD_ROOM_ATTRIBUTE]: null },
            });
            $.composer.flush();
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
          $.composer.flush();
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
              collectNodes(view.group).some((root) => {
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
                .filter((id) => ownEntry(stream[field]?.[id], target));
          for (const id of ids) {
            const map = (stream[field] ??= {});
            const entries = (map[id] ??= {});
            if (!values) {
              delete entries[target];
              continue;
            }
            const state = ownEntry(entries, target) ?? setOwnEntry(entries, target, {});
            for (const [k, v] of Object.entries(values)) {
              setOwnEntry(state, k, v ?? "");
            }
          }
        }
      }

      entryKeys(field: "styles" | "attributes", target: string): Set<string> {
        const keys = new Set<string>();
        for (const stream of Object.values($._state.streams ?? {})) {
          for (const entry of Object.values(stream[field] ?? {})) {
            Object.keys(ownEntry(entry, target) ?? {}).forEach((key) => keys.add(key));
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
        const roots = collectNodes(view.group);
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
        for (const [id, mounts] of this._mounted) {
          const mount = $.attachedMount(mounts);
          if (mount) {
            this.restack(id, $.streamSettings.stackAtMount(mount.node, mount.at, mount.scope.env));
          }
        }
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
          const beat = $.composer.composingBeat();
          const carried = this.carryOver(mount, entries, signatures, beat);
          if (beat && carried.waits) {
            const origins =
              arriving && !instant && $.timeline.moving()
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
            $.reconciler.destroyGroup(mount.entries[i]!.group);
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
          $.timeline.moving() &&
          $.timeline.styled("show", [mount.element]);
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
            !instant && arriving && $.timeline.moving() && (entries[i]!.id === joined || i >= current) && this.travel(mount, view, entries[i]!);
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
          if (!atOnce && arriving && $.timeline.moving() && $.timeline.styled("show", [mount.element])) {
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
            arriving && i >= shown && $.timeline.moving() && ((!instant && entry.id === joined) || !atOnce) && this.travel(mount, view, entry);
          if (i >= shown && joins(i)) {
            this.arriveView(view, travels ? "leave" : "move");
          } else if (
            !atOnce &&
            arriving &&
            i >= shown &&
            $.timeline.moving() &&
            $.timeline.styled("show", [mount.element])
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
        const { carried: _carried, from: _from, ...shown } = entry;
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
          if (!keeps.has(i) && $.reconciler.removeGroup(mount.entries[i]!.group, true).length > 0) {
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
          $.reconciler.destroyGroup(views[extended]!.group);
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
          if (!settled) {
            $.composer.adopt(beat);
          }
          const entries = $._state.streams?.[mount.key]?.entries ?? [];
          mount.entries.forEach((view, index) => {
            if (entries[index]?.carried) {
              this.mark(view, "data-carried", "");
            }
          });
          resume(settled);
        };
        $.motions.own(beat, {
          phase: "leave",
          removes: true,
          resumes: true,
          ahead: true,
          start: () => ($.motions.leavesEnded(beat, new Set(), false) ?? Promise.resolve()).then(() => new Set<Element>()),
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
        const roots = collectNodes(view.group);
        for (const root of roots) {
          $.updateElement(root, { attributes: $.timeline.presenceMark(root, true) });
        }
        const joins = phase === "move";
        $.motions.stage(roots);
        const beat = $.composer.composingBeat();
        if (!beat) {
          if (joins) {
            this.unhide(view);
          }
          void $.timeline.present(roots, "show", undefined, null);
          return;
        }
        $.motions.own(beat, {
          phase,
          ahead: true,
          start: () => {
            if (joins) {
              this.unhide(view);
            }
            return $.timeline.present(collectNodes(view.group), "show", undefined, null, beat);
          },
          finish: () => {},
          settle: () => {
            if (joins) {
              this.unhide(view);
            }
            for (const root of collectNodes(view.group)) {
              $.updateElement(root, { attributes: { [PRESENCE_ATTRIBUTE]: null } });
            }
          },
        });
      }

      protected travel(mount: MountedStream, view: StreamEntryView, entry: StreamEntry): boolean {
        const own = new Set(collectNodes(view.group));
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
          $.motions.afterLeave(() => {
            for (const el of elements) {
              if ($.attached(el)) {
                $.updateElement(el, { attributes: { [attribute]: null } });
              }
            }
          }),
        );
      }

      protected originOf(mount: MountedStream, entry: StreamEntry, own: ReadonlySet<Element>): Element | undefined {
        const word = entry.from ?? fromWord(this.resolvedTemplate(mount.node, entry, mount.at));
        const root = $._mountedLayouts.get(mount.at.layout)?.element;
        return word && root ? firstNamed(root, word, own) : undefined;
      }

      protected joinPending(stream: StreamState, at: StreamAt, reads?: Instructions): boolean {
        const node = layoutStreams($._game.program?.sparkle, at.layout)[at.index];
        if (!stream.after || !node) {
          return false;
        }
        this.recordStream(
          stream,
          node,
          {} as Instructions,
          {
            repeat: false,
            closed: false,
            holdsOwn: false,
            after: false,
            propOf: $.streamSettings.entryProps.propsAt(node, at, reads),
          },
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
        $.composer.composeDisplay(() => {
          this.clearEnded();
          for (const [id, stream] of joined) {
            this.joinNow(id, stream);
          }
        });
      }

      protected ended(): boolean {
        return Object.values($._state.streams ?? {}).some((stream) => stream.ended);
      }

      protected clearEnded(): void {
        $.clears.end();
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
        const within = (el: Element) => isWithin(el, root) && outside(el);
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
        return $.motions.moveLayout();
      }

      protected travelJoined(key: string, stream: StreamState): boolean {
        const entry = stream.joined;
        if (!entry || !$.composer.composingBeat() || !$.timeline.moving()) {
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
              $.reconciler.destroyGroup(mount.entries[i]!.group);
              mount.entries.splice(i, 1);
              mount.rendered.splice(i, 1);
            }
          }
          this.render(mount, { instant: true }, undefined, false, false, stream);
        }
      }

      protected outsideStreams(): (el: Element) => boolean {
        const mounts = [...this._mounted.values()].flat().map((mount) => mount.element);
        return (el) => !mounts.some((mount) => isWithin(el, mount));
      }

      protected finishLeaves(within: (el: Element) => boolean): void {
        $.timeline.finishLeaves("text", within);
      }

      retime(from: number, to: number, cueTime = to): void {
        for (const reveal of [...this._reveals.values(), this._presented]) {
          if (reveal?.time === from) {
            reveal.time = to;
            reveal.cueTime = cueTime;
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
        for (const root of collectNodes(view.group)) {
          $.updateElement(root, {
            style: { visibility },
            attributes: reserved
              ? { "data-latest": null, [STREAM_RESERVED_ATTRIBUTE]: "" }
              : { "data-latest": null },
          });
        }
      }

      protected unhide(view: StreamEntryView): void {
        for (const root of collectNodes(view.group)) {
          $.updateElement(root, { style: { visibility: null } });
        }
      }

      protected showReserved(view: StreamEntryView): void {
        const show = () => this.unhide(view);
        const beat = $.composer.composingBeat();
        if (!beat) {
          show();
          return;
        }
        $.motions.own(beat, {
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
        for (const root of collectNodes(view.group)) {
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
        const scope = makeScope(mount.scope.env, {
          slots: mount.scope.slots,
          base: mount.scope.base,
          place: { outer: mount.scope.place, entry: true },
          labels: { parent: mount.element, entry },
        });
        const template = this.resolvedTemplate(mount.node, entry, mount.at);
        const group = template
          ? $.reconciler.mountChildren(mount.element, [lineLabelled(template, entry)], scope, null)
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
        const roots = collectNodes(mount.entries[index]!.group);
        let wrote = false;
        for (const [target, events] of Object.entries(entry.text)) {
          const elements = $.entryTargets(roots, target);
          const first = elements[0];
          if (!first || (replaced && !elements.some(replaced))) {
            continue;
          }
          for (const el of elements) {
            $.timeline.contentsOf(el).add("text");
          }
          wrote = true;
          void $.text.writeElements(
            first.id,
            elements,
            events,
            instant,
            $.motions.resumeTime(reveal, fresh, target),
            instant ? 0 : (ownEntry(entry.shown, target) ?? 0),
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

      standing(target: string, asset: string): PicturePlace[] {
        const owner = this.ownerOf(asset);
        const places = this.live().flatMap(({ node, key }): PicturePlace[] => {
          const entry = $._state.casts?.[key]?.entries.find(({ speaker }) => speaker === owner);
          const holds = this.holds(this.templateOf(node, entry ?? { speaker: owner }, key), target);
          return holds ? [{ key, owner, shown: $.image.shownIn(ownEntry(entry?.image, target) ?? []) }] : [];
        });
        const plain = places.length === 0 || $.elementTree.writeCandidates(target, "all").length > 0;
        return plain ? [...places, { key: "", owner: "", shown: $.image.shown(target) }] : places;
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
          refillCast(entry, `${kind}|${target}`);
          if (showing.length > 0) {
            setOwnEntry((entry.lines ??= {}), target, showing);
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
          const posing = entries.some((w) => Boolean(ownEntry(context?.animation, w.name)));
          if (event.control === "show" && event.assets?.length && (!event.at || !posing)) {
            const resolved = $.image.recorded(structuredClone(ownEntry(entry.image, target) ?? []), sequence);
            const shown = pictureShown(resolved)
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
        for (const [target, event] of picturesInOrder(instructions)) {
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
            const before = ownEntry(entry.image, target) ?? [];
            const view = $.image.viewAfter(before);
            const onScreen =
              pictureShown(before) ||
              sequence.some((e) => e.control === "show" && e.assets?.length);
            const after = $.image.recorded(before, sequence);
            if (pictureShown(after)) {
              const shown = after.findLast((e) => e.control === "show" && e.assets?.length);
              const pose = heldPose(context, $.withEntries(shown ?? {}));
              keep(framings, entry.speaker, target, shown?.at || undefined);
              keep(poses, entry.speaker, target, pose.length > 0 ? pose : undefined);
            }
            setOwnEntry((entry.image ??= {}), target, after);
            wrote(entry, "image", target);
            queue({
              id: entry.id,
              kind: "image",
              target,
              image: sequence,
              view,
              exits: onScreen && !pictureShown(after),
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
              $.clears.clearsCast(
                this.marks(this.templateOf(node, cast.entries.find((e) => e.speaker === speaker) ?? { speaker }, key), key, target),
              )
            ) {
              continue;
            }
            const entry = entryOf(speaker);
            setOwnEntry((entry.text ??= {}), target, events);
            wrote(entry, "text", target);
            queue({
              id: entry.id,
              kind: "text",
              target,
              text: events,
              shown: ownEntry(instructions.extended, target) ?? 0,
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
                  !this.holdsContent(entry, kind, target) ||
                  this.onScreen(ownEntry(entry.lines, target), opened)
                ) {
                  continue;
                }
                const emptied = $.clears.emptyCast(entry, written, this.marks(this.templateOf(node, entry, key), key, target));
                if (emptied === "all") {
                  delete held[target];
                  delete entry.lines?.[target];
                }
                if (emptied !== "none") {
                  queue({ id: entry.id, kind, target, [kind]: null, ...(emptied === "some" ? { only: "marked" } : {}) });
                }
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
        const envOf = () => $.scopes.envOf(streamAt(key).layout, node, $.attachedMount(this._mounted.get(key))?.scope.env);
        return chooseCastTemplate(node, owner, (template, label) => $.scopes.labelOf(streamAt(key).layout, template, label, envOf));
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
        const lines: CastLine[] = Object.entries($._state.streams ?? {})
          .map(([key, stream]) => ({ key, index: stream.current, entry: lineEntry(stream)?.id }))
          .filter((line) => line.entry !== undefined);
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
            ? stream.after?.id === line.entry || stream.entries.some((entry) => entry.id === line.entry)
            : (stream.cleared ?? 0) === line.cleared && stream.entries.length > line.index;
        });
      }

      protected holdsContent(entry: CastEntry, kind: CastWrite["kind"], target: string): boolean {
        return kind === "image"
          ? pictureShown(ownEntry(entry.image, target))
          : (ownEntry(entry.text, target)?.length ?? 0) > 0;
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

      protected marks(template: ElementNode | undefined, key: string, target: string): CastMarks {
        return {
          written: this.find(template, target, (node) => clearMarkOf(node) === true),
          unmarked: this.find(template, target, (node) => clearMarkOf(node) === false),
          live: $.clears.castPlaces(key, template, target),
        };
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
          const component = ownEntry($._game.program?.sparkle?.components, node.tag);
          const names = [node.tag, ...node.classes];
          const inside = component && !calls.includes(component.name) ? componentBody(component, node) : [];
          if (
            (!component && target.split(" ").every((word) => names.includes(word)) && accept(node)) ||
            inside.some((child) => this.find(child, target, accept, [...calls, node.tag]))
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
            $.reconciler.removeGroup(view.group);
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
          if (built && !instant && $.timeline.moving() && $.timeline.styled("show", [mount.element])) {
            $.timeline.arrive(collectNodes(view.group));
          }
        }
      }

      protected build(mount: MountedCast, entry: CastEntry): CastEntryView {
        const { slots, base, place: outer } = mount.scope;
        const scope = makeScope(mount.scope.env, { slots, base, place: { outer, entry: true } });
        const template = this.templateOf(mount.node, entry, mount.key);
        const group = template ? $.reconciler.mountChildren(mount.element, [template], scope, null) : [];
        return { group, scope, written: new Map(), marks: "" };
      }

      protected mark(view: CastEntryView, entry: CastEntry, cast: CastState | undefined): void {
        const attributes = {
          "data-speaker": entry.speaker,
          "data-variant": entry.variant ?? null,
          "data-latest": cast?.latest === entry.speaker ? "" : null,
        };
        const roots = collectNodes(view.group);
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
          `${JSON.stringify(held)}${entry.emptied?.includes(key) ? "|emptied" : ""}${entry.places?.[key]?.join() ?? ""}`;
        const now = new Set<string>();
        for (const write of writes.filter((queued) => kinds.includes(queued.kind))) {
          const key = `${write.kind}|${write.target}`;
          now.add(key);
          const held = ownEntry<unknown>(entry[write.kind], write.target);
          this.apply(view, entry, write, instant, time, write.kind === "image" ? ((held as ImageInstruction[] | undefined) ?? null) : undefined);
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
            if (entry.emptied?.includes(key) || entry.places?.[key]) {
              this.apply(view, entry, { id: entry.id, kind, target, [kind]: held, only: "unmarked" }, true);
              this.apply(view, entry, { id: entry.id, kind, target, [kind]: null, only: "marked" }, true);
            } else {
              this.apply(view, entry, { id: entry.id, kind, target, [kind]: held }, true);
            }
            view.written.set(key, signature(key, held));
          }
        }
        for (const key of [...view.written.keys()]) {
          const [kind, target] = key.split("|") as [CastWrite["kind"], string];
          if (!now.has(key) && kinds.includes(kind)) {
            this.apply(view, entry, { id: entry.id, kind, target, [kind]: null }, true);
            view.written.delete(key);
          }
        }
      }

      protected apply(
        view: CastEntryView,
        entry: CastEntry,
        write: Omit<CastWrite, "key">,
        instant: boolean,
        time?: number,
        holds?: ImageInstruction[] | null,
      ): void {
        const elements = $.entryTargets(collectNodes(view.group), write.target, "all").filter(
          (el) => !write.only || $.clears.emptiedCast(entry, `${write.kind}|${write.target}`, el) === (write.only === "marked"),
        );
        const first = elements[0];
        if (!first) {
          return;
        }
        if (write.kind === "image") {
          if (holds !== undefined) {
            if (write.image && !write.image.some((e) => e.assets?.length || e.control === "hide")) {
              $.styleImages.followStyleImageElements(elements, write.image);
            } else {
              $.styleImages.holdStyleImageElements(elements, holds);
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
          $.wordsTime(time, write.target),
          instant ? 0 : (write.shown ?? 0),
        );
      }
    }
    return Casts;
  })(this);

  readonly text: TextChannel = new TextChannel(
    this.stateStore,
    this.elementTree,
    this.clears,
    this.timeline,
    this.motions,
    this.composer,
    {
      simulating: () => Boolean(this.context?.system?.simulating),
      storyLag: () => this._game.settledStoryLag(),
      textFor: (target, element) => this.textFor(target, element),
      emptyClear: (target, element) => this.emptyClear(target, element),
      lineHeld: (target, line, unmarked) => this.lineHeld(target, line, unmarked),
      keepLineText: (target, keep) => this.keepLineText(target, keep),
      replaceLineText: (target) => this.replaceLineText(target),
      holdsRoom: (element) => this._heldRoom.has(element),
      releaseRoom: (element) => this._heldRoom.delete(element),
      holdRooms: (settled) => this.streams.hold(settled),
      noteHidden: (element, hidden) => this.noteHidden(element, hidden),
      updateElementUncounted: (element, state) => this.updateElementUncounted(element, state),
      textEffectsFor: (instructions) => this.textEffectsFor(instructions),
      namesWriteElements: (target, elements) => this.namesWriteElements(target, elements),
      warnUndeclaredWriteTarget: (target) => this.warnUndeclaredWriteTarget(target),
      emitSettled: (request) => this.emitSettled(request),
    },
  );

  readonly page: PageChannel = new PageChannel(this.stateStore, this.elementTree, this.motions, this.composer, this.text, {
    simulating: () => Boolean(this.context?.system?.simulating),
    storyEnded: () => Boolean(this._game.ending),
    storyLag: () => this._game.settledStoryLag(),
    createElement: (parent, state) => this.createElement(parent, state),
    updateElement: (element, state) => this.updateElement(element, state),
    destroyElement: (element) => this.destroyElement(element),
    markHandler: (element) => this.markHandler(element),
  });

  streams = new this.Streams();

  casts = new this.Casts();

  readonly image: ImageChannel = new ImageChannel(
    {
      store: this.stateStore,
      tree: this.elementTree,
      catalog: this.catalog,
      clears: this.clears,
      pictures: this.pictures,
      morphs: this.morphs,
      styleImages: this.styleImages,
      timeline: this.timeline,
      motions: this.motions,
      composer: this.composer,
    },
    {
      context: () => this.context,
      timedPicture: (event) => this.timedPicture(event),
      showsMovieStill: () => this.showsMovieStill(),
      placedElements: (target, within) => this.placedElements(target, within),
      picturePlace: (target) => this.picturePlace(target),
      pictureEmptied: (element, emptied) => this.pictureEmptied(element, emptied),
      withoutEmptiedLive: (target) => this.withoutEmptiedLive(target),
      holdsRoom: (element) => this._heldRoom.has(element),
      noteHidden: (element, hidden) => this.noteHidden(element, hidden),
      updateElementUncounted: (element, state) => this.updateElementUncounted(element, state),
      namesWriteElements: (target, elements) => this.namesWriteElements(target, elements),
      emitSettled: (request) => this.emitSettled(request),
      settled: (method, answer) => this.settled(method, answer),
    },
  );

  readonly style = new StyleChannel(this.stateStore, this.elementTree, {
    simulating: () => Boolean(this.context?.system?.simulating),
    saveState: (target, style) => this.saveTargetState("style", target, style),
    saveEntryStyle: (target, style, waiting) => this.streams.saveEntryStyle(target, style, waiting),
    waits: (element) => this.streams.waits(element),
    updateElement: (element, state) => this.updateElementUncounted(element, state),
  });

  readonly attributes = new AttributesChannel(this.stateStore, this.elementTree, {
    simulating: () => Boolean(this.context?.system?.simulating),
    saveState: (target, attributes) => this.saveTargetState("attributes", target, attributes),
    updateElement: (element, state) => this.updateElement(element, state),
  });

  override onReceiveNotification(msg: NotificationMessage): void {
    if (MorphNeedMessage.type.isNotification(msg)) {
      this.morphs.redeliver(msg.params.key);
      return;
    }
    if (MorphStillMessage.type.isNotification(msg)) {
      this.morphs.reportStill(msg.params);
      return;
    }
    if (StyleImageMessage.type.isNotification(msg)) {
      this.styleImages.receiveStyleImage(msg.params);
      return;
    }
    if (EventMessage.type.isNotification(msg)) {
      const params = msg.params;
      if (params.currentTargetId) {
        const callback = this.elementTree.listener(params.type, params.currentTargetId);
        if (callback) {
          this.composer.noteOp();
          callback(params);
        }
      }
    }
  }
}
