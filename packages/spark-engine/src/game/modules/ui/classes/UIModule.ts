import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ImageLayer } from "@impower/sparkdown/src/compiler/syntax";
import type { Game } from "../../../core/classes/Game";
import { EventMessage } from "../../../core/classes/messages/EventMessage";
import { Module } from "../../../core/classes/Module";
import { keptThroughMenu, layoutsOpenByThemselves, routeLine } from "../../../core/classes/presenters/textLayouts";
import type { HeldState } from "../../../core/saves/checkpointBody";
import type { EventMap } from "../../../core/types/EventMap";
import type {
  CutsceneInstruction,
  ImageInstruction,
  LayoutInstruction,
  WithInstruction,
} from "../../../core/types/Instruction";
import type { BeatSpeech, Instructions } from "../../../core/types/Instructions";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { StartingDisplayMode } from "../../../core/types/StartingDisplayMode";
import builtinBreakpoints from "../builtinBreakpoints.json";
import type { EndComposeOptions } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { CompositionKind } from "../compose/Composition";
import type { ContentKind } from "../compose/Presence";
import type { StylePictureChange } from "../media/pictureChanges";
import { ALWAYS_OPEN_LAYOUTS, MANAGED_LAYOUTS } from "../navigation/layoutTree";
import type {
  ImageRecords,
  LineLabels,
  OpenLayout,
  StyleImageRecords,
  UIState,
} from "../state/UIStateStore";
import type { Animation } from "../types/Animation";
import type { StandingScreen } from "../types/StandingScreen";
import type { TextClearReason, TextReasonRule } from "../types/TextReason";
import type { UIBuiltins } from "../types/UIBuiltins";
import {
  animationDefinition,
  beatOffset,
  enqueueAnimation,
  timedPicture,
  withEntries,
  withTiming,
  type AnimationContext,
  type AnimationEvent,
  type LayoutClauses,
} from "../utils/lineAnimations";
import type { IndicatorMode } from "../utils/WaitingIndicator";
import { createUICollaborators } from "../wiring/createUICollaborators";
import type { Element } from "./helpers/Element";
import type { AnimateElementsMessageMap } from "./messages/AnimateElementsMessage";
import type { BatchElementsMessageMap } from "./messages/BatchElementsMessage";
import type { BeginReconcileMessageMap } from "./messages/BeginReconcileMessage";
import type { CreateElementMessageMap } from "./messages/CreateElementMessage";
import type { DestroyElementMessageMap } from "./messages/DestroyElementMessage";
import type { EndLeaveMessageMap } from "./messages/EndLeaveMessage";
import type { LayoutMotionMessageMap } from "./messages/LayoutMotionMessage";
import { MorphNeedMessage } from "./messages/MorphNeedMessage";
import { MorphStillMessage } from "./messages/MorphStillMessage";
import type { MotionBeginMessageMap } from "./messages/MotionBeginMessage";
import type { MotionEndedMessageMap } from "./messages/MotionEndedMessage";
import type { WordsPaintedMessageMap } from "./messages/WordsPaintedMessage";
import type { MoveElementMessageMap } from "./messages/MoveElementMessage";
import type { ObserveElementMessageMap } from "./messages/ObserveElementMessage";
import type { PlayCutsceneMessageMap } from "./messages/PlayCutsceneMessage";
import type { PresenceElementsMessageMap } from "./messages/PresenceElementsMessage";
import type { SetThemeMessageMap } from "./messages/SetThemeMessage";
import type { ShowingMessageMap } from "./messages/ShowingMessage";
import type { SkipCutsceneMessageMap } from "./messages/SkipCutsceneMessage";
import type { SpeechMessageMap } from "./messages/SpeechMessage";
import type { StartWordsMessageMap } from "./messages/StartWordsMessage";
import type { StyleBendsMessageMap } from "./messages/StyleBendsMessage";
import { StyleImageMessage, type StyleImageMessageMap } from "./messages/StyleImageMessage";
import type { StyleImagesMessageMap } from "./messages/StyleImagesMessage";
import type { SweepReconcileMessageMap } from "./messages/SweepReconcileMessage";
import type { UnobserveElementMessageMap } from "./messages/UnobserveElementMessage";
import type { UpdateElementMessageMap } from "./messages/UpdateElementMessage";
import type { PictureFraming, WriteImageMessageMap } from "./messages/WriteImageMessage";
import type { WriteTextMessageMap } from "./messages/WriteTextMessage";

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
  StartWordsMessageMap &
  StyleImageMessageMap &
  StyleBendsMessageMap &
  StyleImagesMessageMap &
  MotionBeginMessageMap &
  MotionEndedMessageMap &
  WordsPaintedMessageMap &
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
  static readonly MANAGED_LAYOUTS = MANAGED_LAYOUTS;

  protected _reactive = false;

  protected _presentation = 0;

  protected readonly parts = createUICollaborators({
    game: () => this._game,
    context: () => this.context,
    simulating: () => Boolean(this.context?.system?.simulating),
    breakpoints: () => this.breakpoints,
    reactive: () => this._reactive,
    presentation: () => this._presentation,
    superseded: (epoch) => this.superseded(epoch),
    composeWait: (work) => this.composeWait(work),
    send: (message) => void super.emit(message as NotificationMessage),
    emit: (message) => this.emit(message),
    emitSettled: (request) => this.emitSettled(request),
    settled: (method, answer) => this.settled(method, answer),
    nextTriggerId: () => this.nextTriggerId(),
    enableTrigger: (id) => this.enableTrigger(id),
  });

  protected readonly _mountedLayouts = this.parts.layouts;

  protected readonly bindings = this.parts.bindings;

  protected readonly screenBuild = this.parts.screenBuild;

  protected readonly stateStore = this.parts.stateStore;

  protected readonly composer = this.parts.composer;

  protected readonly motions = this.parts.motions;

  protected readonly timeline = this.parts.timeline;

  protected readonly reconciler = this.parts.reconciler;

  protected readonly mounts = this.parts.mounts;

  protected readonly navigator = this.parts.navigator;

  protected readonly gameScreens = this.parts.gameScreens;

  protected readonly showing = this.parts.showing;

  protected readonly elements = this.parts.elements;

  protected readonly heldRooms = this.parts.heldRooms;

  readonly pictures = this.parts.pictures;

  readonly morphs = this.parts.morphs;

  readonly catalog = this.parts.catalog;

  readonly scopes = this.parts.scopes;

  readonly clears = this.parts.clears;

  readonly elementTree = this.parts.elementTree;

  readonly streamSettings = this.parts.streamSettings;

  readonly styleImages = this.parts.styleImages;

  readonly text = this.parts.text;

  readonly page = this.parts.page;

  readonly image = this.parts.image;

  readonly streams = this.parts.streams;

  readonly casts = this.parts.casts;

  readonly style = this.parts.style;

  readonly attributes = this.parts.attributes;

  constructor(game: Game) {
    super(game);
    this.catalog.rebuild();
  }

  override onProgramUpdate(): void {
    this.scopes.release();
    this.streamSettings.forgetRefused();
    this.parts.swaps.forgetRefused();
    this.clears.reset();
    this.catalog.rebuild();
    this.parts.replayedBranches.forget();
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
    this.composer.lines.drop();
    this.parts.replayedBranches.forget();
    this.bindings.refs.releaseAll();
    this.streamSettings.forgetRefused();
    this.parts.swaps.forgetRefused();
    this.clears.reset();
    this.styleImages.forgetCarriedStyleImages();
    this.stateStore.forgetPassing();
    this.navigator.dropUnsettled("all");
    this.timeline.reset();
    this.elementTree.forgetListeners();
    this._mountedLayouts.clear();
    this.navigator.releaseClosed();
    this.scopes.reset();
    this.morphs.advance();
    this.forgetCleared();
  }

  override async onLoad() {
    this.styleImages.forgetCarriedStyleImages();
    this.styleImages.bends.forget();
    const autos = this.stateStore.loaded();
    this.morphs.advance();
    this.forgetCleared();
    this.page.loaded();
    this.streams.loaded();
    this.casts.loaded();
    this.scopes.loaded();
    this.clears.loaded();
    this.parts.replayedBranches.loaded();
    if (autos) {
      this.parts.openShowings.record(layoutsOpenByThemselves(this._game, autos));
    }
  }

  override onDestroy() {
    this.bindings.refs.releaseAll();
  }

  override onReplay(): void {
    this.scopes.release();
    this.streamSettings.forgetRefused();
    this.parts.swaps.forgetRefused();
    this.clears.reset();
    this.parts.replayMounts.setAside();
  }

  override onReplayEnd(): void {
    this.parts.replayedBranches.end();
    this.scopes.release();
    this.clears.settle();
    this.parts.replayMounts.putBack();
  }

  followReplay(instructions: readonly LayoutInstruction[] = []): void {
    this.parts.replayedBranches.follow(instructions);
  }

  keepReplay(): void {
    this.parts.replayedBranches.save();
  }

  forgetReplay(): void {
    this.parts.replayedBranches.forget();
  }

  get replayOutdated(): boolean {
    return this.parts.replayedBranches.outdated;
  }

  override onPreview() {
    this.forgetCleared();
  }

  forgetCleared(): void {
    this.parts.unwrittenTargets.forgetCleared();
  }

  protected keptThrough(beat: Instructions): string[] {
    return beat.choices
      ? this.scopes.apart(() => keptThroughMenu(this._game, routeLine(this._game, beat), this.getTransientTargets()))
      : [];
  }

  clearedPictureNames(beat: Instructions, playing = false): string[] {
    return this.image.clearedNames(beat, playing, this.keptThrough(beat));
  }

  restoreClearedText(targets: readonly string[]): void {
    void this.parts.unwrittenTargets.restoreCleared(targets);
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
    this.stateStore.noteImageRecordsBeforeWrite();
  }

  takeImageRecordsBeforeWrite(): ImageRecords | undefined {
    return this.stateStore.takeImageRecordsBeforeWrite();
  }

  forgetDisplayedImages() {
    delete this._state.image;
  }

  holdForPlay(beat: Instructions) {
    const kept = this.keptThrough(beat);
    this.restoreClearedText(kept);
    void this.image.restoreClearedBeforeBeat(beat, kept);
    this.parts.sweep.holdForPlay();
  }

  finishConnect(epoch?: number, holdForFirstBeat = false): Promise<void> {
    return this.parts.sweep.finishConnect(epoch, holdForFirstBeat);
  }

  get holdingConnect(): boolean {
    return this.composer.heldForBeat;
  }

  showHeldConnect(): void {
    this.composer.showHeld();
  }

  sweepReconcile() {
    this.parts.sweep.sweepReconcile();
  }

  losesOwnContent(held?: Record<ContentKind, Set<Element>>): boolean {
    return this.parts.loadedContent.losesOwnContent(held);
  }

  standsForLoadedState(): boolean {
    return this.parts.screenStanding.standsForLoadedState();
  }

  get standing(): StandingScreen | undefined {
    return this.parts.screenStanding.standing;
  }

  restoredPictureNames(): string[] {
    return this.parts.screenStanding.restoredPictureNames();
  }

  beatOnlyRefusal(): string | null {
    return this.parts.screenStanding.beatOnlyRefusal();
  }

  async onRedisplay() {
    this.composer.discard();
    this.setMotion(false);
    this._presentation += 1;
    this.parts.screenStanding.forget();
    this.screenBuild.drop();
    const previewing = this.context?.system?.previewing;
    if (previewing != null && previewing !== false) {
      this.beginCompose("display");
    }
    const unwritten = this.parts.unwrittenTargets.forRedisplay();
    this.parts.unwrittenTargets.noteEmpty(unwritten);
    this.composer.flush();
    this.parts.sweep.begin(true);
    this.heldRooms.rewriteNext();
    this.bindings.takeChanges();
    this.timeline.forgetContents();
    this.parts.showing.forgetTaken();
    await this.parts.unwrittenTargets.clear(unwritten);
  }

  markRestored() {
    this.screenBuild.finish();
    this.parts.screenStanding.noteRestored();
  }

  override async onConnected() {
    this.morphs.forgetDeliveries();
    this.composer.discard();
    this.composer.forgetSent();
    this.timeline.forget();
    this.parts.screenStanding.forget();
    this.styleImages.connected();
    this.stateStore.revertPassing();
    this.screenBuild.begin();
    this.beginCompose("display");
    this.composer.flush();
    this.parts.sweep.begin(false);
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
    this.parts.roots.getOrCreateRootElement();
    this.elementTree.forgetListeners();
    this._reactive = true;
    this.parts.roots.constructStyles(themeVariables);
    if (this._game.program?.sparkle?.layouts) {
      const { assets } = this._game.module;
      const fonts = ALWAYS_OPEN_LAYOUTS.flatMap((name) => assets?.prepareLayout(name) ?? []);
      if (fonts.length > 0) {
        await Promise.all(fonts);
        if (this.superseded(epoch)) {
          return;
        }
      }
      this.constructLayoutsFromAst();
    }
    this.styleImages.adoptStyleImageRecords();
    await this.parts.unwrittenTargets.clear(this.parts.unwrittenTargets.forConnect());
  }

  override onRestore(storyReplaced = false): Promise<void> {
    this.parts.openShowings.reach(undefined);
    this.navigator.dropUnsettled("superseded");
    return this.parts.screenLayouts.restore(storyReplaced);
  }

  noteSearchedConditions(): void {
    if (this.context?.system?.simulating) {
      this.styleImages.noteStyleConditions();
    }
  }

  line(instructions: Instructions): void {
    if (!this._game.replaying) {
      this.parts.replayedBranches.forget();
    }
    this.parts.lineTexts.noteLine(instructions);
  }

  protected get _root(): Element | undefined {
    return this.elementTree.root;
  }

  noteQueued(beats: readonly Instructions[]): void {
    this.streamSettings.noteClears(beats);
    this.clears.noteQueued(beats);
  }

  protected override get _state(): UIState {
    return this.stateStore.state;
  }

  protected override set _state(state: UIState) {
    this.stateStore.state = state;
  }

  override get state() {
    return this.stateStore.saved() as RecursiveReadonly<UIState>;
  }

  override heldState(): HeldState {
    return this.stateStore.held();
  }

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
    return this.composer.end({ ...options, passes: this._sendingPassedLine });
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

  beginBeat(...beat: Parameters<BeatMotions["beginBeat"]>): Promise<number | null> | undefined {
    return this.motions.beginBeat(...beat);
  }

  closeBeat(): void {
    this.motions.closeBeat();
  }

  wordsTime<T extends number | undefined>(time: T): T | number {
    return this.motions.wordsTime(time);
  }

  protected _sendingPassedLine?: true;

  passLine(work: () => void): void {
    this._sendingPassedLine = true;
    try {
      work();
    } finally {
      this._sendingPassedLine = undefined;
    }
  }

  joinBeat(): void {
    this.composer.joinBeat();
  }

  settleBeatPictures(): void {
    this.motions.settleBeatPictures();
    this.image.settleSent();
  }

  get passing(): boolean {
    return this.composer.lines.passing;
  }

  joinPassing(joins: boolean): boolean {
    if (joins) {
      this.composer.lines.claim();
      return false;
    }
    return this.composer.lines.releaseAlone();
  }

  endPassing(): boolean {
    return this.composer.lines.releaseUnclaimed();
  }

  get turning(): boolean {
    return this.motions.turning;
  }

  get holding(): boolean {
    return this.composer.holds.holding;
  }

  protected attached(element: Element): boolean {
    return this.elementTree.attached(element);
  }

  setWaitingIndicator(target: string, mode: IndicatorMode, all = false, animate = false): void {
    this.parts.visibility.setWaitingIndicator(target, mode, all, animate);
  }

  reveal() {
    this.parts.roots.reveal();
  }

  show(target: string): void {
    this.parts.visibility.show(target);
  }

  showAll(targets: string[]): void {
    this.parts.visibility.showAll(targets);
  }

  hide(target: string): void {
    this.parts.visibility.hide(target);
  }

  clearChoices(reason: TextClearReason, targets: string[]): void {
    this.parts.visibility.clearChoices(reason, targets);
  }

  markFocused(targets: string[], index: number | null): void {
    this.parts.visibility.markFocused(targets, index);
  }

  hideAll(targets: string[]): void {
    this.parts.visibility.hideAll(targets);
  }

  setBeatPlaying(playing: boolean) {
    this.parts.playback.setBeatPlaying(playing);
  }

  motionEnded(): Promise<void> {
    return this.parts.playback.motionEnded();
  }

  wordsPainted(): Promise<void> {
    return new Promise((resolve) => this.afterCompose(() => void this.parts.playback.wordsPainted().then(resolve)));
  }

  speak(speech: BeatSpeech | undefined, instant = false, time?: number) {
    this.parts.playback.speak(speech, instant, time);
  }

  createRootStyle() {
    return this.parts.roots.createRootStyle();
  }

  getOrCreateRootElement(): Element {
    return this.parts.roots.getOrCreateRootElement();
  }

  constructStyles(variablesStyle: Record<string, string>): void {
    this.parts.roots.constructStyles(variablesStyle);
  }

  constructLayoutsFromAst(...structNames: string[]): void {
    this.parts.screenLayouts.construct(structNames);
  }

  refreshLayouts(): void {
    this.parts.screenLayouts.refresh();
  }

  loadTheme(variables: Record<string, string>): void {
    const message = this.parts.themeSettings.message(variables);
    if (message) {
      this.composer.enqueue(message);
    }
  }

  hideLayout(...structNames: string[]): void {
    this.parts.screenLayouts.toggle(structNames, false);
  }

  showLayout(...structNames: string[]): void {
    this.parts.screenLayouts.toggle(structNames, true);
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
  ): void {
    const opened = this.parts.screenLayouts.openInitial(names, settle, mode);
    if (opened) {
      this.composeWait(opened);
    }
  }

  showingHoldsLine(showing: string, element: string, line: LineLabels): boolean {
    return this.parts.lineClaims.holds(showing, element, line);
  }

  layoutClaimsLine(layoutName: string, element: string, line: LineLabels): boolean {
    return this.parts.lineClaims.claims(layoutName, element, line);
  }

  withEntries(e: { with?: WithInstruction[] }): WithInstruction[] {
    return withEntries(e);
  }

  timedPicture(e: ImageInstruction): boolean {
    return timedPicture(this.context as AnimationContext, e);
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

  openEnding(): void {
    this.gameScreens.openEnding();
  }

  beginLoading(transition?: string, scene?: string): void {
    this.gameScreens.beginLoading(transition, scene);
  }

  updateLoading(progress: { loaded: number; total: number }): void {
    this.gameScreens.updateLoading(progress);
  }

  endLoading(): Promise<void> {
    return this.gameScreens.endLoading();
  }

  runCutscene(cutscene: CutsceneInstruction & { playId?: number }): number {
    return this.parts.cutscenes.run(cutscene);
  }

  skipCutscene(): void {
    this.parts.cutscenes.skip();
  }

  openLayoutsAfter(instructions: readonly LayoutInstruction[]): readonly OpenLayout[] {
    return this.parts.openShowings.openLayoutsAfter(instructions);
  }

  openedLayoutsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return this.parts.openShowings.openedLayoutsAfter(instructions);
  }

  showingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return this.parts.openShowings.showingsAfter(instructions);
  }

  lineShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return this.parts.openShowings.lineShowingsAfter(instructions);
  }

  autoShowingsAfter(instructions: readonly LayoutInstruction[]): string[] {
    return this.parts.openShowings.autoShowingsAfter(instructions);
  }

  showingsClosedBy(own: readonly LayoutInstruction[], prior?: readonly LayoutInstruction[]): ReadonlySet<string> {
    return this.parts.openShowings.showingsClosedBy(own, prior);
  }

  showingOf(name: string): string {
    return this.parts.openShowings.showingOf(name);
  }

  layoutsShownWith(name: string): string[] {
    return this.catalog.tree.shownWith(name);
  }

  forgetClosedLayouts(instructions: readonly LayoutInstruction[], restored = false): void {
    this.parts.closedLayouts.forget(instructions, restored);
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

  findIds(target: string): string[] {
    return this.findElements(target, true).map((c) => c.id);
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

  savedTargets(): string[] {
    return this.stateStore.savedTargets();
  }

  keepThroughConnect(targets: string[], clears?: Instructions["clears"]): void {
    this.parts.unwrittenTargets.keepThroughConnect(targets);
    this.clears.resume(clears);
  }

  textElements(target: string): Element[] {
    return this.elementTree.textElements(target);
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

  heldTextElements(): Set<Element> {
    return this.parts.savedContent.heldTextElements();
  }

  getAnimationDefinition(event: AnimationEvent, instant: boolean): Animation | undefined {
    return animationDefinition(this.context as AnimationContext, event, instant);
  }

  enqueueAnimation(
    element: Element,
    animation: Animation,
    animationMap: Map<Element, Animation[]>,
  ) {
    enqueueAnimation(
      element,
      animation,
      animationMap,
      (within, selector) => this.searchForAll(within, selector),
      (el, selector) => this.elementTree.answersTo(el, selector),
    );
  }

  observe<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: (event: EventMap[T]) => any,
    stopPropagation = true,
    once = false,
  ): boolean {
    return this.parts.events.observe(event, target, callback, stopPropagation, once);
  }

  unobserve<T extends keyof EventMap>(event: T, target: string): boolean {
    return this.parts.events.unobserve(event, target);
  }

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
