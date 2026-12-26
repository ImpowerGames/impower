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
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { ImageLayer } from "@impower/sparkdown/src/compiler/syntax";
import { MorphNeedMessage } from "./messages/MorphNeedMessage";
import { MorphStillMessage } from "./messages/MorphStillMessage";
import { endsLinesIn, layoutsOpenByThemselves } from "../../../core/classes/presenters/textLayouts";
import { holdsWords, streamKey } from "../utils/streamTemplate";
import { TemplatedScopes } from "../utils/templatedScopes";
import { mountedBranch } from "../utils/mountedBranch";
import type { IndicatorMode } from "../utils/WaitingIndicator";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import { STYLE_IMAGE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type {
  ForNode,
  IfNode,
  MatchNode,
  TextEffect,
} from "@impower/sparkdown/src/compiler/types";
import type { TemplateCaller } from "@impower/sparkdown/src/compiler/syntax";
import {
  holdsLine,
  claimsVariantLine,
  limitsLine,
  showsLine,
} from "@impower/sparkdown/src/compiler/syntax";
import { foldLayoutTree } from "@impower/sparkdown/src/compiler/syntax";
import type { Game } from "../../../core/classes/Game";
import type { BeatSpeech, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { EventMessage } from "../../../core/classes/messages/EventMessage";
import { Module } from "../../../core/classes/Module";
import type { TextClearReason, TextReasonRule } from "../types/TextReason";
import type { EventMap } from "../../../core/types/EventMap";
import type {
CutsceneInstruction,
ImageInstruction,
LayoutInstruction,
TextInstruction,
WithInstruction,
} from "../../../core/types/Instruction";
import type { Animation } from "../types/Animation";
import {
  animationDefinition,
  beatOffset,
  enqueueAnimation,
  layoutAnimation,
  pictureLineEnd,
  withEntries,
  withTiming,
  type AnimationContext,
  type AnimationEvent,
  type LayoutClauses,
} from "../utils/lineAnimations";
import type { TextState } from "../types/TextState";
import type { UIBuiltins } from "../types/UIBuiltins";
import builtinBreakpoints from "../builtinBreakpoints.json";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { losesOwnContent, replacedPictures } from "../utils/losesOwnContent";
import { changedEntries, changedKeys, sameValue } from "../utils/changedRecords";
import { diagnosticsAtBinding } from "../utils/diagnosticsAtBinding";
import { layoutTurn, leavingContent } from "../utils/layoutTurn";
import { LayoutMounts } from "../navigation/LayoutMounts";
import { LayoutNavigator } from "../navigation/LayoutNavigator";
import { pathKey, samePath, showingName, type LayoutPath } from "../navigation/layoutPaths";
import { MANAGED_LAYOUTS } from "../navigation/layoutTree";
import { hostsOf, MountedLayouts } from "../navigation/MountedLayouts";
import {
  autoNames,
  keysClosedBy,
  openKeys,
  openLayoutsAfter,
  openNames,
  screensClosedAfter,
  standingLayouts,
} from "../navigation/openLayouts";
import { LiveClears } from "../utils/liveClears";
import { LiveStreamSettings } from "../utils/liveStreamSettings";
import type { ShownValues, StandingScreen } from "../types/StandingScreen";
import { LayoutCatalog, type NamesRead } from "../inspect/LayoutCatalog";
import { DisplayTargetMarks } from "../tree/DisplayTargetMarks";
import { ElementEvents } from "../tree/ElementEvents";
import { ElementTree, isWithin } from "../tree/ElementTree";
import { RootElements } from "../tree/RootElements";
import { ScreenElements } from "../tree/ScreenElements";
import { ControlFlow } from "../reactive/ControlFlow";
import { PropResolver } from "../reactive/PropResolver";
import type { ReactiveScope, SlotMap } from "../reactive/reactiveRegions";
import { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import { SparkleDomRenderer } from "../reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import { MorphCoordinator } from "../media/MorphCoordinator";
import { PictureResolver } from "../media/PictureResolver";
import { StyleImageController } from "../media/StyleImageController";
import { BeatComposer, type EndComposeOptions } from "../compose/BeatComposer";
import { BeatMotions } from "../compose/BeatMotions";
import type { MessageWire } from "../compose/ComposePort";
import type { BeatWait, CompositionKind } from "../compose/Composition";
import type { ContentKind } from "../compose/Presence";
import { PresenceTimeline } from "../compose/PresenceTimeline";
import { SettledPictures } from "../compose/SettledPictures";
import { ShowingClaims } from "../compose/ShowingClaims";
import type { StylePictureChange } from "../media/pictureChanges";
import { ThemeSettings } from "../media/ThemeSettings";
import { BeatPlayback } from "../channels/BeatPlayback";
import { CastChannel } from "../channels/CastChannel";
import { CastRecorder } from "../channels/CastRecorder";
import { ImageChannel } from "../channels/ImageChannel";
import { PAGE_COLUMN, PageChannel } from "../channels/PageChannel";
import { HeldRooms } from "../channels/HeldRooms";
import { StreamChannel } from "../channels/StreamChannel";
import { StreamEntryViews } from "../channels/StreamEntryViews";
import { StreamRecorder } from "../channels/StreamRecorder";
import { AttributesChannel, StyleChannel } from "../channels/TargetPatchChannels";
import { TargetVisibility } from "../channels/TargetVisibility";
import { TemplatedMounts } from "../channels/TemplatedMounts";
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
import type { CreateElementMessageMap } from "./messages/CreateElementMessage";
import type { DestroyElementMessageMap } from "./messages/DestroyElementMessage";
import type { MoveElementMessageMap } from "./messages/MoveElementMessage";
import type { ObserveElementMessageMap } from "./messages/ObserveElementMessage";
import type { LayoutMotionMessageMap } from "./messages/LayoutMotionMessage";
import { StyleImageMessage, type StyleImageMessageMap } from "./messages/StyleImageMessage";
import { WriteImageMessage } from "./messages/WriteImageMessage";
import { StyleBendsMessage, type StyleBendsMessageMap } from "./messages/StyleBendsMessage";
import { StyleImagesMessage, type StyleImagesMessageMap } from "./messages/StyleImagesMessage";
import type { MotionBeginMessageMap } from "./messages/MotionBeginMessage";
import type { MotionEndedMessageMap } from "./messages/MotionEndedMessage";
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
import type { UnobserveElementMessageMap } from "./messages/UnobserveElementMessage";
import type { UpdateElementMessageMap } from "./messages/UpdateElementMessage";
import type { PictureFraming, WriteImageMessageMap } from "./messages/WriteImageMessage";
import {
  type WriteTextMessageMap,
} from "./messages/WriteTextMessage";
import type { SpeechMessageMap } from "./messages/SpeechMessage";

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
  StyleBendsMessageMap &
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
  protected readonly _mountedLayouts = new MountedLayouts();

  protected _keptThroughConnect: string[] = [];

  protected _reactive = false;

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
    createElement: (parent, state, before) => this.elements.createElement(parent, state, before),
    updateElement: (element, state) => this.elements.updateElement(element, state),
    createImage: (parent, images, property) => this.elements.createImage(parent, images, property),
    mountChildren: (parent, children, scope) => this.reconciler.mountChildren(parent, children, scope, null),
    listen: (element, event, respond) => this.events.listen(element, event as keyof EventMap, respond),
    created: (element, node, scope, { labels, style, attributes }) => {
      this.elementTree.limit(element, labels);
      this.elements.clearEntryUpdates(element, style, attributes);
      this.clears.mount(element, node, scope.place, scope.base ?? "");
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
    this.navigator.dropUnsettled("all");
    this.timeline.reset();
    this.elementTree.forgetListeners();
    this._mountedLayouts.clear();
    this.scopes.reset();
    this.morphs.advance();
    this.image.forgetCleared();
  }

  override async onLoad() {
    this.styleImages.forgetCarriedStyleImages();
    this.styleImages.bends.forget();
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
    const returnLayouts = this._mountedLayouts.setAside();
    const returnStreams = this.streams.setMountsAside();
    const returnCasts = this.casts.setMountsAside();
    return () => {
      for (const { element } of returnLayouts()) {
        this.reconciler.endRegionsWithin(element);
      }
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
    const edits = this.elementTree.screenEdits;
    const stale = this.navigator.strays();
    const missing = this.navigator.unmounted();
    if (missing.length > 0) {
      const epoch = this._game.connection.epoch;
      const presentation = this._presentation;
      const mounted = this.navigator.restore(missing);
      this.composeWait(
        mounted.then(async () => {
          if (!this.superseded(epoch) && this.isCurrentPresentation(presentation)) {
            await Promise.all([...this.restoreTexts(), ...this.restoreProperties()]);
          }
        }),
      );
    }
    void this.navigator.closeShowings(stale, { instant: true, routed: true });
    this.elementTree.screenEdits = edits;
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
    const movable = this.movableScreen(tree);
    return {
      ...(movable ? { movable } : {}),
      build: tree.build,
      program: this._game.program,
      contentOnly:
        this.elementTree.screenEdits === this._restoredEdits &&
        this.timeline.retiring.size === 0 &&
        !this.navigator.waiting &&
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
      visit(this.roots.getOrCreateRootLayoutElement());
    }
    return changed;
  }

  losesOwnContent(held?: Record<ContentKind, Set<Element>>): boolean {
    return losesOwnContent(
      this.roots.getOrCreateRootLayoutElement(),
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
      this.roots.getOrCreateRootLayoutElement(),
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
    const open = openKeys(this.openLayouts(), this.catalog.tree);
    const keys = new Map([...this._mountedLayouts.values()].map(({ element, key }) => [element, key]));
    const placed: string[] = [];
    const visit = (element: Element) => {
      const key = keys.get(element);
      if (key !== undefined && !UIModule.MANAGED_LAYOUTS.has(key)) {
        placed.push(key);
      }
      element.children.forEach(visit);
    };
    visit(this.roots.getOrCreateRootLayoutElement());
    return placed.length === open.length && placed.every((key, i) => key === open[i]);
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
            return !contents.has(kind) && (contents.size > 0 || this.showing.isHidden(el));
          }),
        );
      this.composer.noteEmpty(without("text"), without("image"));
    }
    this.composer.flush();
    this._sweptBeforePlay = false;
    this.emit(BeginReconcileMessage.type.notification({ content: true }));
    this.heldRooms.rewriteNext();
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
    this._restoredEdits = this.elementTree.screenEdits;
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
    this.navigator.dropUnsettled("superseded");
    const epoch = this._game.connection.epoch;
    const themeVariables = this.pictures.themeVariables();
    this.loadTheme(themeVariables);
    if (this.elementTree.root) {
      this.reconciler.endRegionsWithin(this.elementTree.root);
    }
    this.elementTree.root = undefined;
    this.page.forget();
    this.streams.forget();
    this.heldRooms.clear();
    this.casts.unmount();
    this.roots.getOrCreateRootElement();
    this.elementTree.forgetListeners();
    this._reactive = true;
    this.roots.constructStyles(themeVariables);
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
    this.navigator.dropUnsettled("superseded");
    if (this._state.layout && this._reactive) {
      let remounted = false;
      const mount = (path: LayoutPath) => {
        if (this._building) {
          this.bindings.watch();
        }
        const [root] = this.mounts.mount(path).filter(({ frame }) => !frame);
        if (root) {
          this.hideUnwrittenTargets(root.element);
        }
        if (this._building) {
          this.noteBuildWrites();
        }
        remounted = true;
      };
      for (const { path, auto } of this.openLayouts() ?? []) {
        const restored = auto && this._reconcileLayouts ? undefined : this.navigator.mountRestored(path, mount);
        if (restored && !(await restored)) {
          return;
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
    if (!slots || [...slots.values()].some(({ host }) => host)) {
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
    showingOf: (name) => this.showingOf(name),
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
    showings: readonly string[] = this.showingsAfter([]),
  ): boolean {
    if (target.includes(" ") || !this._game.program?.sparkle?.layouts) {
      return true;
    }
    const sparkle = this._game.program.sparkle;
    return showings.some((showing) =>
      foldLayoutTree(
        sparkle,
        showingName(showing),
        (element) =>
          limitsLine(element.node) &&
          !(unmarked && this.clears.marksLine(element, showing)) &&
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

  readonly styleImages: StyleImageController<BeatWait> = new StyleImageController<BeatWait>(this.stateStore, this.elementTree, this.clears, {
    program: () => this._game.program,
    context: () => this.context,
    replaying: () => this._game.replaying,
    image: () => this.image,
    beat: () => this.motions.beat,
    moving: () => this.timeline.moving(),
    attached: (element) => this.attached(element),
    leaving: (element) => this.timeline.insideLeavingRoot(element),
    keepsLook: (element) => this.timeline.keepsLook(element),
    moves: (element, presence) => this.timeline.moves(element, presence),
    ownsPresence: (bend, element) => this.timeline.ownsPresence(bend, element),
    pictureEmptied: (element, emptied) => this.pictureEmptied(element, emptied),
    showingClaims: (settled) => this.showing.showingClaims(settled),
    own: (beat, motion) => this.motions.own(beat, motion),
    noteBending: (elements) => this.composer.noteBending(elements),
    markHolder: (element, marks) =>
      this.elements.updateElement(element, { attributes: { [STYLE_IMAGE_ATTRIBUTE]: marks ? "" : null } }),
    notePictured: (element) => {
      this.motions.supersedeBeatPictures([element]);
      this.image.overwritten.add(element);
      this.showing.noteHidden(element, false);
      this.timeline.contentsOf(element).add("image");
      this.composer.noteContent("image", [element], false);
      this.elementTree.noteEntryUpdate(element, { style: { display: null } });
    },
    empty: (element) => this.timeline.contentsOf(element).size === 0,
    composing: () => this.composer.composing,
    afterSent: (work) => this.composer.afterSent(work),
    bend: (params, beat) => {
      this.composer.flush();
      const request = StyleBendsMessage.type.request(params);
      return this.composer.composing ? this.emitSettled(request) : this.settled(request.method, this.composer.sendBend(request, beat));
    },
    sample: (elements) => {
      this.composer.flush();
      return this.emitSettled(StyleImagesMessage.type.request({ elements }));
    },
    scriptWaits: (element) =>
      Boolean(
        this.motions.beat?.held.some((message) => {
          const request = message as RequestMessage<string, any>;
          return (
            WriteImageMessage.type.isRequest(request) &&
            (request.params.elements?.includes(element.id) ?? this.findElements(request.params.target).includes(element))
          );
        }),
      ),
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
    beatPlaying: () => this.playback.playing,
    endsTransitions: () => this.timeline.endsTransitions(),
    breakpoints: () => this.breakpoints,
    beat: () => this.motions.beat,
    inside: (element, holders) => this.elementTree.inside(element, holders),
    showingClaims: (settled) => this.showing.showingClaims(settled),
    settlingElements: (beat) => this.timeline.settlingElements(beat),
    markDisplayTargets: () => this.displayTargets.markDisplayTargets(),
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

  protected readonly timeline: PresenceTimeline = new PresenceTimeline(this.composer, this.motions, this.styleImages.bends, this.elementTree, {
    program: () => this._game.program,
    context: () => this.context,
    replaying: () => this._game.replaying,
    reactive: () => this._reactive,
    beatPlaying: () => this.playback.playing,
    epoch: () => this._game.connection.epoch,
    mountedScopes: () => [
      ...[...this._mountedLayouts.values()].map(({ name }) => ({ layout: name })),
      ...this._mountedLayouts.frames().map(({ name }) => ({ screen: name })),
    ],
    namesIn: (element) => this.showing.heldNames(element),
    keepsRoom: (element) => this.streams.keepsRoom(element),
    keptHidden: (element) => this.showing.isHidden(element),
    updateElement: (element, state) => this.elements.updateElement(element, state),
    destroyElement: (element, retired) => this.elements.destroyElement(element, retired),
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
      mountStream: (parent, node, scope, before) => this.templatedMounts.mountStream(parent, node, scope, before),
      mountCast: (parent, node, scope, before) => this.templatedMounts.mountCast(parent, node, scope, before),
      updateElement: (element, state) => this.elements.updateElement(element, state),
      moveElement: (element, before) => this.elements.moveElement(element, before),
      destroyElement: (element) => this.elements.destroyElement(element),
      rewriteCast: (cast, id, view) => this.casts.rewrite(cast, id, view),
      rewriteRemounted: (roots) => this.rewriteRemounted(roots),
    },
  );

  protected readonly mounts = new LayoutMounts(this._mountedLayouts, this.catalog, this.reconciler, this.timeline, {
    sparkle: () => this._game.program?.sparkle,
    layoutsElement: () => this.roots.getOrCreateRootLayoutElement(),
    createElement: (parent, state, before) => this.elements.createElement(parent, state, before),
    updateElement: (element, state) => this.elements.updateElement(element, state),
    destroyElement: (element) => this.elements.destroyElement(element),
    hideUnwritten: (root) => this.hideUnwrittenTargets(root),
    rewriteRemounted: (roots) => this.rewriteRemounted(roots),
    layoutMounted: (root) => {
      if (this.searchForAll(root, PAGE_COLUMN).length > 0) {
        this.page.mounted();
      }
    },
  });

  protected readonly navigator: LayoutNavigator = new LayoutNavigator(
    this._mountedLayouts,
    this.mounts,
    this.catalog.tree,
    {
      bindings: this.bindings,
      composer: this.composer,
      motions: this.motions,
      timeline: this.timeline,
      styleImages: this.styleImages,
      elements: this.elementTree,
    },
    {
      context: () => this.context,
      sparkle: () => this._game.program?.sparkle,
      assets: () => this._game.module.assets,
      replaying: () => this._game.replaying,
      reactive: () => this._reactive,
      loading: () => Boolean(this._loading),
      epoch: () => this._game.connection.epoch,
      superseded: (epoch) => this.superseded(epoch),
      open: () => this.openLayouts(),
      recordOpen: (instructions) => this.noteOpened(instructions),
      toggle: (name, shown) => (shown ? this.showLayout(name) : this.hideLayout(name)),
      updateElement: (element, state) => this.elements.updateElement(element, state),
      updateElementUncounted: (element, state) => this.elements.updateElementUncounted(element, state),
      destroyElement: (element) => this.elements.destroyElement(element),
      hideUnwritten: (root) => this.hideUnwrittenTargets(root),
      reveal: () => this.reveal(),
      live: (element) => this.partTargetLive(element),
      restoreIn: (root) => [...this.restorePicturesIn(root), ...this.restoreTextsIn(root)],
      joinBeforeClose: (showing, instant) => this.streams.joinBeforeClose(showing, instant),
      scopesMounted: (showing) => this.scopes.mounted(showing),
      warn: (message) => this._game.log(message, "warning"),
    },
  );

  protected readonly showing: ShowingClaims = new ShowingClaims(
    {
      store: this.stateStore,
      catalog: this.catalog,
      layouts: this._mountedLayouts,
      navigator: this.navigator,
      tree: this.elementTree,
      timeline: this.timeline,
      styleImages: this.styleImages,
    },
    {
      textRestorePlan: () => this.textRestorePlan(),
      pictureEmptied: (element) => this.pictureEmptied(element),
    },
  );

  protected readonly displayTargets: DisplayTargetMarks = new DisplayTargetMarks(this.elementTree, this.composer, {
    replaying: () => this._game.replaying,
    breakpoints: () => this.breakpoints,
  });

  protected readonly elements: ScreenElements = new ScreenElements(
    {
      store: this.stateStore,
      tree: this.elementTree,
      pictures: this.pictures,
      styleImages: this.styleImages,
      composer: this.composer,
      timeline: this.timeline,
      reconciler: this.reconciler,
      showing: this.showing,
      displayTargets: this.displayTargets,
    },
    {
      breakpoints: () => this.breakpoints,
      restored: () => this._restoredEdits !== undefined,
    },
  );

  protected readonly roots: RootElements = new RootElements(this.elementTree, this.elements, {
    context: () => this.context,
    styleOrigins: () => this._game.styleOrigins,
  });

  protected readonly events: ElementEvents = new ElementEvents(this.elementTree, this.elements, this.composer, {
    handle: (respond) => {
      this.scopes.across(() => this._game.inOrder(respond));
      this.refreshLayouts();
    },
  });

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
    return this.showing.showingNames();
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

  setMotion(motion: boolean, still = false, endsTransitions = true): void {
    this.timeline.setMotion(motion, still, endsTransitions);
  }

  get still(): boolean {
    return this.timeline.still;
  }

  beginBeat(time: number, number?: number, wordsAfter?: number, holdsForClosing?: boolean): Promise<number | null> | undefined {
    return this.motions.beginBeat(time, number, wordsAfter, holdsForClosing);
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

  settleBeatPictures(): void {
    this.motions.settleBeatPictures();
  }

  endLeave(): boolean {
    return this.motions.endLeave();
  }

  protected attached(element: Element): boolean {
    return this.elementTree.attached(element);
  }

  setWaitingIndicator(target: string, mode: IndicatorMode, all = false, animate = false): void {
    this.visibility.setWaitingIndicator(target, mode, all, animate);
  }

  reveal() {
    this.roots.reveal();
  }

  show(target: string): void {
    this.visibility.show(target);
  }

  showAll(targets: string[]): void {
    this.visibility.showAll(targets);
  }

  hide(target: string): void {
    this.visibility.hide(target);
  }

  clearChoices(reason: TextClearReason, targets: string[]): void {
    this.visibility.clearChoices(reason, targets);
  }

  markFocused(targets: string[], index: number | null): void {
    this.visibility.markFocused(targets, index);
  }

  hideAll(targets: string[]): void {
    this.visibility.hideAll(targets);
  }

  setBeatPlaying(playing: boolean) {
    this.playback.setBeatPlaying(playing);
  }

  motionEnded(): Promise<void> {
    return this.playback.motionEnded();
  }

  speak(speech: BeatSpeech | undefined, instant = false, time?: number) {
    this.playback.speak(speech, instant, time);
  }

  createRootStyle() {
    return this.roots.createRootStyle();
  }

  getOrCreateRootElement(): Element {
    return this.roots.getOrCreateRootElement();
  }

  protected getLayoutElement(uiName: string): Element | undefined {
    const rootLayoutElement = this.roots.getOrCreateRootLayoutElement();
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
    this.roots.constructStyles(variablesStyle);
  }

  protected _presentation = 0;

  static readonly MANAGED_LAYOUTS = MANAGED_LAYOUTS;

  constructLayoutsFromAst(...structNames: string[]): void {
    this._mountedLayouts.clear();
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
        if (ownEntry(layouts, layoutName)) {
          this.mounts.mount(this.catalog.tree.placeOf(layoutName));
        }
      }
    }
    if (this._building) {
      this.noteBuildWrites();
    } else {
      this.bindings.takeChanges();
    }
  }

  refreshLayouts(): void {
    if (!this._reactive) {
      return;
    }
    if (this._game.context?.system?.simulating) {
      return;
    }
    this.reconciler.refresh((refreshScope) => {
      this.mounts.refresh(refreshScope);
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
      ...this.restoreProperties((el) => rebuilt(el) && !this.elementTree.insideStream(el)),
      ...Object.keys(this._state.attributes ?? {}).map((target) =>
        this.attributes.restore(
          target,
          (el) => rebuilt(el) && this.elementTree.insideStream(el),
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
          this.elements.updateElement(structEl, { attributes: { hidden: "" } });
        }
      }
    }
  }

  showLayout(...structNames: string[]): void {
    for (const structName of structNames) {
      if (structName) {
        const structEl = this.getLayoutElement(structName);
        if (structEl) {
          this.elements.updateElement(structEl, { attributes: { hidden: null } });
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
      ? this.showingsOf(layoutName).some((showing) =>
          holdsLine(
            sparkle,
            layoutName,
            element,
            line,
            (node) => this.scopes.branchOf(showing, node, () => this.mountedBranch(showing, node)),
            (template, key) => this.scopes.labelOf(showing, template, key, () => this.streams.envOf(showing, template)),
          ),
        )
      : this.layoutHolds(layoutName, [element], true);
  }

  layoutClaimsLine(layoutName: string, element: string, line: LineLabels): boolean {
    const open = this.showingsAfter([]);
    return this.showingsOf(layoutName).some((showing) => {
      const closed = !this._mountedLayouts.has(showing) && !open.includes(showing);
      return claimsVariantLine(
        this._game.program?.sparkle,
        layoutName,
        element,
        line,
        (node) => (closed ? undefined : this.scopes.branchOf(showing, node, () => this.mountedBranch(showing, node))),
        (template, key) => this.scopes.labelOf(showing, template, key, () => (closed ? {} : this.streams.envOf(showing, template))),
      );
    });
  }

  protected mountedBranch(showing: string, node: IfNode | MatchNode | ForNode): number | undefined {
    const mounted = this._mountedLayouts.get(showing);
    return mounted && mountedBranch(hostsOf(mounted).map(({ scope }) => scope), node);
  }

  protected resolveLayoutAnimation(
    direction: "enter" | "exit",
    clauses: LayoutClauses,
    instant: boolean,
  ): Animation | undefined {
    return layoutAnimation(this.context as AnimationContext, direction, clauses, instant);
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

  premountOpened(events: readonly LayoutInstruction[]): void {
    this.navigator.premountOpened(events);
  }

  openLayout(name: string, clauses?: LayoutClauses[], instant = false): Promise<void> {
    return this.navigator.openLayout(name, { clauses, instant });
  }

  closeLayout(name: string, clauses?: LayoutClauses[], instant = false): Promise<void> {
    return this.navigator.closeLayout(name, { clauses, instant });
  }

  closeShowings(keys: readonly string[]): Promise<void> {
    return this.navigator.closeShowings(keys, { instant: true });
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
      await Promise.race([loading.opening, this.navigator.whenMounted("loading")]);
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
    const still = this.playback.showsMovieStill();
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

  isScreen(name: string): boolean {
    return this.catalog.tree.isScreen(name);
  }

  protected openLayouts(): OpenLayout[] | undefined {
    return standingLayouts(this._state.layout, this.catalog.tree);
  }

  protected layoutsAfter(instructions: readonly LayoutInstruction[]): OpenLayout[] | undefined {
    return openLayoutsAfter(this.openLayouts(), instructions, this.catalog.tree);
  }

  protected recordOpen(instructions: LayoutInstruction[]): void {
    this.stateStore.recordOpen(this.layoutsAfter(instructions), this.screensClosedAfter(instructions));
  }

  protected noteOpened(instructions: LayoutInstruction[]): void {
    this.recordOpen(instructions);
    const open = this._state.layout ?? [];
    if (
      this._layoutsAfterBeat?.length === open.length &&
      this._layoutsAfterBeat.every(({ path }, index) => samePath(path, open[index]!.path))
    ) {
      this._layoutsAfterBeat = undefined;
    }
    this.pruneLineText();
  }

  screensClosedAfter(instructions: LayoutInstruction[]): string[] {
    return screensClosedAfter(this._state.screensClosed, instructions, this.catalog.tree) ?? [];
  }

  autoLayoutsAfter(instructions: LayoutInstruction[]): string[] {
    return autoNames(this.layoutsAfter(instructions), this.catalog.tree);
  }

  openedLayoutsAfter(instructions: LayoutInstruction[]): string[] {
    return ["main", ...openNames(this.layoutsAfter(instructions), this.catalog.tree)];
  }

  showingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return ["main", ...openKeys(this.layoutsAfter(instructions), this.catalog.tree)];
  }

  autoShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return openKeys(this.layoutsAfter(instructions)?.filter(({ auto }) => auto), this.catalog.tree);
  }

  showingsClosedBy(own: readonly LayoutInstruction[], prior: readonly LayoutInstruction[] = []): ReadonlySet<string> {
    const { tree } = this.catalog;
    const moves = own.filter(({ control }) => control !== LayoutVerb.clear);
    if (moves.length === 0) {
      return new Set();
    }
    const named = moves.filter(
      ({ control, name }) => control === LayoutVerb.close && tree.pathsTo(name).some((path) => path.length === 1),
    );
    return new Set([...named.map(({ name }) => name), ...keysClosedBy(this.layoutsAfter(prior), moves, tree)]);
  }

  showingOf(name: string): string {
    const paths = this.catalog.pathsTo(name);
    const open = paths.length > 1 ? this.showingsAfter([]).find((key) => showingName(key) === name) : undefined;
    return open ?? this._mountedLayouts.named(name)[0]?.key ?? (paths[0] ? pathKey(paths[0]) : name);
  }

  protected showingAt(layout: string): string {
    return layout.includes("/") ? layout : this.showingOf(layout);
  }

  protected showingsOf(name: string): string[] {
    const open = this.showingsAfter([]).filter((key) => showingName(key) === name);
    const showings = new Set([...open, ...this._mountedLayouts.named(name).map(({ key }) => key)]);
    return showings.size > 0 ? [...showings] : [this.showingOf(name)];
  }

  layoutsShownWith(name: string): string[] {
    return this.catalog.tree.shownWith(name);
  }

  protected _layoutsAfterBeat: readonly OpenLayout[] | undefined;

  forgetClosedLayouts(runs: readonly (readonly LayoutInstruction[])[], restored = false): void {
    if (!this._game.program?.sparkle?.layouts) {
      return;
    }
    const turn = layoutTurn(this.openLayouts() ?? [], runs, restored, this.catalog.tree);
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

  whenLayoutsSettled(): Promise<void> | null {
    return this.navigator.settled();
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
    return this.navigator.applyLayoutInstructions(instructions, instant);
  }

  protected findElements(target: string, writes = false): Element[] {
    return this.elementTree.findElements(target, writes);
  }

  protected searchForAll(parent: Element, target: string, found?: Element[]): Element[] {
    return this.elementTree.searchForAll(parent, target, found);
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
    return this._layoutsAfterBeat ?? this.openLayouts() ?? [];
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
        this.showing.noteHidden(el, true);
        this.elements.updateElementUncounted(el, { style: { display: "none" } });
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
    enqueueAnimation(element, animation, animationMap, (within, selector) => this.searchForAll(within, selector));
  }

  observe<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: (event: EventMap[T]) => any,
    stopPropagation = true,
    once = false,
  ): boolean {
    return this.events.observe(event, target, callback, stopPropagation, once);
  }

  unobserve<T extends keyof EventMap>(event: T, target: string): boolean {
    return this.events.unobserve(event, target);
  }

  protected readonly playback: BeatPlayback = new BeatPlayback(this.composer, this.motions, {
    context: () => this.context,
    emit: (message) => this.emit(message),
    emitSettled: (request) => this.emitSettled(request),
  });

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
      holdsRoom: (element) => this.heldRooms.holds(element),
      releaseRoom: (element) => this.heldRooms.release(element),
      holdRooms: (settled) => this.streams.hold(settled),
      noteHidden: (element, hidden) => this.showing.noteHidden(element, hidden),
      updateElementUncounted: (element, state) => this.elements.updateElementUncounted(element, state),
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
    createElement: (parent, state) => this.elements.createElement(parent, state),
    updateElement: (element, state) => this.elements.updateElement(element, state),
    destroyElement: (element) => this.elements.destroyElement(element),
    markHandler: (element) => this.events.markHandler(element),
  });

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
      showsMovieStill: () => this.playback.showsMovieStill(),
      placedElements: (target, within) =>
        this.elementTree.placedElements(target, within && ((indexed) => this.picturePlace(indexed))),
      picturePlace: (target) => this.picturePlace(target),
      pictureEmptied: (element, emptied) => this.pictureEmptied(element, emptied),
      withoutEmptiedLive: (target) => this.withoutEmptiedLive(target),
      holdsRoom: (element) => this.heldRooms.holds(element),
      noteHidden: (element, hidden) => this.showing.noteHidden(element, hidden),
      updateElementUncounted: (element, state) => this.elements.updateElementUncounted(element, state),
      namesWriteElements: (target, elements) => this.namesWriteElements(target, elements),
      emitSettled: (request) => this.emitSettled(request),
      settled: (method, answer) => this.settled(method, answer),
    },
  );

  protected readonly streamRecorder: StreamRecorder = new StreamRecorder(
    this.stateStore,
    this.page,
    this.clears,
    this.scopes,
    this.streamSettings,
    {
      sparkle: () => this._game.program?.sparkle,
      context: () => this.context,
      mountedEnv: (key) => this.streams.mountedScope(key)?.env,
      mountedCaller: (key) => this.slotCaller(this.streams.mountedScope(key)?.slots),
      showingAt: (layout) => this.showingAt(layout),
      showingsAfter: (events) => this.showingsAfter(events),
      showingsClosedBy: (events) => this.showingsClosedBy(events),
      endsLinesIn: (instructions, layout) => endsLinesIn(this._game, instructions, layout),
    },
  );

  protected readonly heldRooms: HeldRooms = new HeldRooms(
    {
      recorder: this.streamRecorder,
      layouts: this._mountedLayouts,
      tree: this.elementTree,
      timeline: this.timeline,
      composer: this.composer,
    },
    {
      simulating: () => Boolean(this.context?.system?.simulating),
      partTargetLive: (element) => this.partTargetLive(element),
      noteHidden: (element, hidden) => this.showing.noteHidden(element, hidden),
      updateElement: (element, state) => this.elements.updateElement(element, state),
      textEffectsFor: (instructions) => this.textEffectsFor(instructions),
      emitSettled: (request) => this.emitSettled(request),
    },
  );

  protected readonly streamViews: StreamEntryViews = new StreamEntryViews(
    {
      recorder: this.streamRecorder,
      layouts: this._mountedLayouts,
      tree: this.elementTree,
      reconciler: this.reconciler,
      timeline: this.timeline,
      motions: this.motions,
      composer: this.composer,
      image: this.image,
    },
    {
      updateElement: (element, state) => this.elements.updateElement(element, state),
      updateElementUncounted: (element, state) => this.elements.updateElementUncounted(element, state),
    },
  );

  readonly streams: StreamChannel = new StreamChannel(
    {
      recorder: this.streamRecorder,
      views: this.streamViews,
      rooms: this.heldRooms,
      layouts: this._mountedLayouts,
      tree: this.elementTree,
      reconciler: this.reconciler,
      timeline: this.timeline,
      motions: this.motions,
      composer: this.composer,
      clears: this.clears,
      settings: this.streamSettings,
      text: this.text,
    },
    {
      simulating: () => Boolean(this.context?.system?.simulating),
      storyLag: () => this._game.settledStoryLag(),
      partTargetLive: (element) => this.partTargetLive(element),
      updateElement: (element, state) => this.elements.updateElement(element, state),
    },
  );

  protected readonly castRecorder: CastRecorder = new CastRecorder(
    this.stateStore,
    this.page,
    this.image,
    this.clears,
    this.scopes,
    {
      sparkle: () => this._game.program?.sparkle,
      context: () => this.context,
      mountedEnv: (key) => this.casts.mountedEnv(key),
      showingAt: (layout) => this.showingAt(layout),
      showingsAfter: (events) => this.showingsAfter(events),
      showingsClosedBy: (events) => this.showingsClosedBy(events),
    },
  );

  readonly casts: CastChannel = new CastChannel(
    {
      recorder: this.castRecorder,
      tree: this.elementTree,
      reconciler: this.reconciler,
      timeline: this.timeline,
      motions: this.motions,
      clears: this.clears,
      styleImages: this.styleImages,
      image: this.image,
      text: this.text,
    },
    {
      simulating: () => Boolean(this.context?.system?.simulating),
      updateElement: (element, state) => this.elements.updateElement(element, state),
    },
  );

  protected readonly templatedMounts: TemplatedMounts = new TemplatedMounts(
    {
      dom: this.dom,
      elements: this.elements,
      tree: this.elementTree,
      layouts: this._mountedLayouts,
      settings: this.streamSettings,
      streams: this.streams,
      casts: this.casts,
    },
    { sparkle: () => this._game.program?.sparkle },
  );

  protected readonly visibility: TargetVisibility = new TargetVisibility(
    {
      store: this.stateStore,
      catalog: this.catalog,
      tree: this.elementTree,
      elements: this.elements,
      showing: this.showing,
      timeline: this.timeline,
      composer: this.composer,
      text: this.text,
      image: this.image,
      streams: this.streams,
    },
    { context: () => this.context },
  );

  readonly style = new StyleChannel(this.stateStore, this.elementTree, {
    simulating: () => Boolean(this.context?.system?.simulating),
    saveState: (target, style) => this.stateStore.saveTargetState("style", target, style),
    saveEntryStyle: (target, style, waiting) => this.streams.saveEntryStyle(target, style, waiting),
    waits: (element) => this.streams.waits(element),
    updateElement: (element, state) => this.elements.updateElementUncounted(element, state),
  });

  readonly attributes = new AttributesChannel(this.stateStore, this.elementTree, {
    simulating: () => Boolean(this.context?.system?.simulating),
    saveState: (target, attributes) => this.stateStore.saveTargetState("attributes", target, attributes),
    updateElement: (element, state) => this.elements.updateElement(element, state),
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
