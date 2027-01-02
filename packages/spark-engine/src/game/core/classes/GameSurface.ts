import type {
  ProgramAddress,
  ProgramLocator,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { SaveValues } from "@impower/sparkdown/src/program/saveValueSet";
import type {
  StartingValueListing,
  StartingValues,
  StartingValueSet,
  StartSetting,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import type {
  LevelZeroStore,
  PinnedOptions,
  RoutePin,
  RoutePlan,
  SimulationError,
} from "@impower/sparkdown/src/route";
import type { CallRecord, Diagnostic, Vm } from "@impower/sparkdown/src/vm";
import type { BreakpointRegistry } from "../debug/BreakpointRegistry";
import type { DebugInspector } from "../debug/DebugInspector";
import type { BeatPresenter } from "../execution/BeatPresenter";
import type { PlayerAdvance } from "../execution/PlayerAdvance";
import type { RunHistoryController } from "../execution/RunHistoryController";
import type { RunReporter } from "../execution/RunReporter";
import type { SceneObserver } from "../execution/SceneObserver";
import type { StoryRunner, Traversal } from "../execution/StoryRunner";
import type { GamePreviewController } from "../preview/GamePreviewController";
import { ProgramView, documentLocationIn } from "../program/ProgramView";
import type { KeptRoute } from "../route/keptRoute";
import type { RouteBudget } from "../route/planGameRoute";
import {
  routeMenus,
  runMeetings,
  runMenus,
} from "../route/PreviewRoutePresenter";
import type { RouteCheckpointMark } from "../route/routeCheckpointMark";
import { RoutePlanner, type ExpectedStep } from "../route/RoutePlanner";
import type { GameSaveStore } from "../saves/GameSaveStore";
import type { SaveValueEditor } from "../saves/SaveValueEditor";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameEnding } from "../types/GameEnding";
import type { GameSave, SaveListed, SaveSource } from "../types/GameSave";
import type { HeldStop } from "../types/HeldStop";
import type {
  PreviewRoute,
  RunMeeting,
  RunMenu,
  ScriptSource,
} from "../types/PreviewRoute";
import type { RouteResumption } from "../types/RouteResumption";
import type {
  GameHistory,
  RollResult,
  RollTarget,
  SkipResult,
} from "../types/RunHistory";
import type { SceneArrival } from "../types/SceneArrival";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { ShownBeatDescription } from "../types/ShownBeatDescription";
import type { StackFrame } from "../types/StackFrame";
import type { Thread } from "../types/Thread";
import type { Variable, VariablePresentationHint } from "../types/Variable";
import type { StoredCheckpoint } from "./CheckpointStore";
import type { SendMessage } from "./Connection";
import type { GameCollaborators } from "./gameCollaborators";
import type { SimulationFailure } from "./messages/GameExecutedMessage";
import type { StartingDisplayMode } from "./messages/SetStartingDisplayModeMessage";

export abstract class GameSurface {
  protected readonly _programView = new ProgramView();

  protected _breakpoints!: BreakpointRegistry;

  protected _saveValueEditor!: SaveValueEditor;

  protected _inspector!: DebugInspector;

  protected _scenes!: SceneObserver;

  protected _beats!: BeatPresenter;

  protected _runner!: StoryRunner;

  protected _planner!: RoutePlanner;

  protected _runHistory!: RunHistoryController<RouteCheckpointMark, KeptRoute>;

  protected _saves!: GameSaveStore;

  protected _reporter!: RunReporter;

  protected _advance!: PlayerAdvance;

  protected _preview!: GamePreviewController;

  protected adoptCollaborators(parts: GameCollaborators): void {
    this._breakpoints = parts.breakpoints;
    this._saveValueEditor = parts.saveValues;
    this._inspector = parts.inspector;
    this._scenes = parts.scenes;
    this._beats = parts.beats;
    this._runner = parts.runner;
    this._planner = parts.planner;
    this._runHistory = parts.history;
    this._saves = parts.saves;
    this._reporter = parts.reporter;
    this._advance = parts.advance;
    this._preview = parts.preview;
  }

  get runtimeErrorsReported() {
    return this._reporter.runtimeErrorsReported;
  }

  shownBeat(finished: boolean) {
    this._reporter.shownBeat(finished);
  }

  get program(): SparkProgram {
    return this._programView.program;
  }

  get scripts() {
    return this._programView.scripts;
  }

  get locator(): ProgramLocator {
    return this._programView.locator;
  }

  get definesContextBuilds() {
    return this._programView.definesContextBuilds;
  }

  isFunctionFlow(flow: string): boolean {
    return this._programView.isFunctionFlow(flow);
  }

  sceneOf(address: ProgramAddress | null | undefined): string | null {
    return this._programView.sceneOf(address);
  }

  routeStartOf(address: ProgramAddress): string {
    return this._programView.routeStartOf(address);
  }

  routeStartsOf(address: ProgramAddress): string[] {
    return this._programView.routeStartsOf(address);
  }

  jumpStartOf(address: ProgramAddress): string {
    return this._programView.jumpStartOf(address);
  }

  scriptLocationOf(
    address: ProgramAddress | null | undefined,
  ): ScriptLocation | undefined {
    return this._programView.scriptLocationOf(address);
  }

  documentLocationOf(
    address: ProgramAddress | null | undefined,
  ): DocumentLocation | null {
    return this._programView.documentLocationOf(address);
  }

  getDocumentLocation(location: ScriptLocation | null | undefined) {
    return this._programView.documentLocation(location);
  }

  flowDocumentLocationOf(flow: string): DocumentLocation | null {
    return this._programView.flowDocumentLocationOf(flow);
  }

  static documentLocation(
    program: SparkProgram,
    scripts: string[],
    location: ScriptLocation | null | undefined,
  ): DocumentLocation {
    return documentLocationIn(program, scripts, location);
  }

  get sceneTracker() {
    return this._scenes.tracker;
  }

  observeScene(address: ProgramAddress | null | undefined): void {
    this._scenes.observe(address);
  }

  get executingAddress() {
    return this._runner.executingAddress;
  }

  get runtimeState() {
    return this._runner.runtimeState;
  }

  getLastExecutedDocumentLocation() {
    return this._runner.lastExecutedDocumentLocation();
  }

  continue(preserveExecutionInfo?: boolean) {
    return this._runner.continue(preserveExecutionInfo);
  }

  step(traversal: Traversal = "continue"): boolean {
    return this._runner.step(traversal);
  }

  jumpTo(address: ProgramAddress, withStartingValues = false) {
    this._runner.jumpTo(address, withStartingValues);
  }

  jumpToFlow(flow: string) {
    this._runner.jumpToFlow(flow);
  }

  inOrder<R>(run: () => R): R {
    return this._runner.inOrder(run);
  }

  noteCall(record: CallRecord): void {
    this._runner.noteCall(record);
  }

  reportDiagnostics(diagnostics: readonly Diagnostic[]): void {
    this._runner.reportDiagnostics(diagnostics);
  }

  autoAdvancedToContinue() {
    this._advance.autoAdvanced();
  }

  clickedToFinishRun() {
    this._advance.clickedToFinishRun();
  }

  clickedToContinue() {
    this._advance.clicked();
  }

  chosePathToContinue(index: number) {
    this._advance.chose(index);
  }

  get ending(): GameEnding | null {
    return this._beats.ending;
  }

  get startingDisplayMode(): StartingDisplayMode {
    return this._beats.startingDisplayMode;
  }

  setStartingDisplayMode(mode: StartingDisplayMode): boolean {
    return this._beats.setStartingDisplayMode(mode);
  }

  get checkpoints() {
    return this._runHistory.checkpoints;
  }

  newestCheckpoint(): StoredCheckpoint | null {
    return this._planner.newestCheckpoint();
  }

  checkpointJson(checkpoint: StoredCheckpoint | null): string | null {
    return checkpoint ? this.checkpoints.jsonOf(checkpoint) : null;
  }

  loadCheckpoint(checkpoint: StoredCheckpoint): boolean {
    return this._saves.loadCheckpoint(checkpoint);
  }

  restoreCheckpoint(index: number): boolean {
    return this._saves.restoreCheckpoint(index);
  }

  get history(): GameHistory {
    return this._runHistory.history;
  }

  rollBack(to: RollTarget, choice?: number): Promise<RollResult> {
    return this._runHistory.rollBack(to, choice);
  }

  rollForward(to: RollTarget): Promise<RollResult> {
    return this._runHistory.rollForward(to);
  }

  async skipForward(to: RollTarget): Promise<SkipResult> {
    return to !== "beat" || this._runHistory.run.canRollForward
      ? this.rollForward(to)
      : this._advance.skip();
  }

  clearChoices(reason: "leave choices" | "rollback cleanup") {
    this._runHistory.clearChoices(reason);
  }

  save(): string {
    return this._saves.buildSave();
  }

  load(saveJSON: string) {
    this._runHistory.forgetStartArrivals();
    return this._saves.loadProgramSave(saveJSON);
  }

  saveHere(entry?: SaveValues): GameSave | null {
    return this._saves.saveHere(entry);
  }

  loadToResume(saveJSON: string): boolean {
    return this._saves.loadToResume(saveJSON);
  }

  saveRefusal(saveJSON: string): string | null {
    return this._saves.saveRefusal(saveJSON);
  }

  saveValuesOf(saveJSON: string): SaveValues {
    return this._saveValueEditor.saveValuesOf(saveJSON);
  }

  saveListing(
    save: SaveSource,
    start: string,
    keep: readonly string[] = [],
  ): SaveListed {
    return this._saveValueEditor.saveListing(save, start, keep);
  }

  saveStartingValuesOf(save: SaveSource, start: string): StartingValueSet {
    return this._saveValueEditor.saveStartingValuesOf(save, start);
  }

  editSave(save: SaveSource, key: string, value: string): SaveSource {
    return this._saveValueEditor.editSave(save, key, value);
  }

  playableSave(save: SaveSource): SaveSource {
    return this._saveValueEditor.playableSave(save);
  }

  get startingValues(): StartingValues {
    return this._saveValueEditor.startingValues;
  }

  setStartingValues(values: StartingValues): boolean {
    return this._saveValueEditor.setStartingValues(values);
  }

  setPlayedValues(played: PlayedValues): boolean {
    return this._saveValueEditor.setPlayedValues(played);
  }

  set scriptLineText(
    lineText: (uri: string, line: number) => string | undefined,
  ) {
    this._saveValueEditor.scriptLineText = lineText;
  }

  startPlan(from: string): StartSetting {
    return this._saveValueEditor.startPlan(from);
  }

  readonly startPlans = (from: string): StartSetting => this.startPlan(from);

  startingValueListing(from: string): StartingValueListing {
    return this._saveValueEditor.startingValueListing(from);
  }

  possibleBreakpointLines(search: {
    uri: string;
    range: { start: { line: number }; end: { line: number } };
  }): number[] {
    return this._breakpoints.possibleLines(search);
  }

  setBreakpoints(breakpoints: { file: string; line: number }[]) {
    return this._breakpoints.setLines(breakpoints);
  }

  setFunctionBreakpoints(functionBreakpoints: { name: string }[]) {
    return this._breakpoints.setFunctions(functionBreakpoints);
  }

  setDataBreakpoints(dataBreakpoints: { dataId: string }[]) {
    return this._breakpoints.setData(dataBreakpoints);
  }

  get stop(): HeldStop | null {
    return this._inspector.stopHeldAt(
      this._runHistory.run.moves,
      this._runner.positions.previous(),
    );
  }

  get awaitingResume(): boolean {
    return this.stop !== null;
  }

  getEvaluationContext(
    threadId?: number,
    frameId?: number,
    named?: string,
  ): any {
    return this._inspector.getEvaluationContext(threadId, frameId, named);
  }

  getEvaluationValues(
    threadId?: number,
    frameId?: number,
    named?: string,
  ): Map<string, unknown> {
    return this._inspector.getEvaluationValues(threadId, frameId, named);
  }

  getVarVariables(): Variable[] {
    return this._inspector.getVarVariables();
  }

  getBuiltinVariables(): Variable[] {
    return this._inspector.getBuiltinVariables();
  }

  getDefineVariables(): Variable[] {
    return this._inspector.getDefineVariables();
  }

  setVariable(
    scope: "vars" | "temps",
    name: string,
    text: string,
    threadId?: number,
    frameId?: number,
  ): Variable {
    return this._inspector.setVariable(scope, name, text, threadId, frameId);
  }

  setChildVariable(varRef: number, key: string, text: string): Variable {
    return this._inspector.setChildVariable(varRef, key, text);
  }

  getTempVariables(threadId?: number, frameId?: number): Variable[] {
    return this._inspector.getTempVariables(threadId, frameId);
  }

  getChildVariables(varRef: number): Variable[] {
    return this._inspector.getChildVariables(varRef);
  }

  getValueVariables(value: any): Variable[] {
    return this._inspector.getValueVariables(value);
  }

  getVariableInfo(
    name: string,
    value: unknown,
    hint?: VariablePresentationHint,
    scopePath?: string,
  ): Variable {
    return this._inspector.getVariableInfo(name, value, hint, scopePath);
  }

  clearVariableReferences() {
    this._inspector.clearVariableReferences();
  }

  getThreads(): Thread[] {
    return this._inspector.getThreads();
  }

  getStackTrace(
    threadId: number,
    startFrame: number = 0,
    levels?: number,
  ): { stackFrames: StackFrame[]; totalFrames: number } {
    return this._inspector.getStackTrace(threadId, startFrame, levels);
  }

  get startFrom() {
    return this._planner.startFrom;
  }

  setStartFrom(
    startFrom: { file: string; line: number; address?: ProgramAddress },
    beat: "first" | "last" = "first",
  ) {
    return this._planner.setStartFrom(startFrom, beat);
  }

  get startAddress() {
    return this._planner.startAddress;
  }

  get simulateFlow() {
    return this._planner.simulateFlow;
  }
  set simulateFlow(value) {
    this._planner.simulateFlow = value;
  }

  get simulation() {
    return this._planner.simulation;
  }
  set simulation(value) {
    this._planner.simulation = value;
  }

  get simulationFailure() {
    return this._planner.simulationFailure;
  }
  set simulationFailure(value) {
    this._planner.simulationFailure = value;
  }

  get replaying() {
    return this._planner.replaying;
  }

  get routeHeadway(): number {
    return this._planner?.routeHeadway ?? 0;
  }

  noteProgress(): void {
    this._planner?.noteProgress();
  }

  get routeErrors(): SimulationError[] {
    return this._planner.routeErrors;
  }

  searchErrors(): SimulationError[] {
    return this._planner.searchErrors();
  }

  get plannedRoute(): RoutePlan | null {
    return this._planner.plannedRoute;
  }

  get previewRoute(): PreviewRoute | undefined {
    return this._planner.previewRoute;
  }
  set previewRoute(value: PreviewRoute | undefined) {
    this._planner.previewRoute = value;
  }

  get routePins(): readonly RoutePin[] {
    return this._planner.routePins;
  }

  setRoutePins(pins: readonly RoutePin[]) {
    this._planner.routePins = pins;
  }

  get pinnedOptions(): PinnedOptions {
    return this._planner.pinnedOptions;
  }

  get playedChoices(): readonly RoutePin[] {
    return this._planner.playedChoices;
  }

  setPlayedChoices(played: readonly RoutePin[]) {
    this._planner.playedChoices = played;
  }

  get playedOptions(): PinnedOptions {
    return this._planner.playedOptions;
  }

  get routeTargetShows() {
    return this._planner.routeTargetShows;
  }

  get routeTargetEnding(): GameEnding | null {
    return this._planner.routeTargetEnding;
  }

  simulate() {
    this._planner.simulate();
  }

  describeFailedRouteSearch(
    to: ProgramAddress | null | undefined,
  ): SimulationFailure {
    return this._planner.describeFailedRouteSearch(to);
  }

  static planRoute(
    vm: Vm,
    root: ProgramRoot,
    from: string,
    to: ProgramAddress,
    budget?: RouteBudget,
  ) {
    return RoutePlanner.planRoute(vm, root, from, to, budget);
  }

  searchRoute(
    from: string,
    to: ProgramAddress,
    budget?: RouteBudget,
  ): RoutePlan | null {
    return this._planner.searchRoute(from, to, budget);
  }

  getCheckpoint(seq: string, expected?: ExpectedStep) {
    const index = this._planner.stepCheckpoint(seq, expected);
    return index === null ? null : this.checkpoints.getJson(index);
  }

  jumpShowsBeat(address: ProgramAddress): boolean {
    return this._planner.jumpShowsBeat(address);
  }

  routeResumption(from: string, to: ProgramAddress): RouteResumption {
    return this._planner.routeResumption(from, to);
  }

  get levelZeroStore(): LevelZeroStore {
    return this._planner.levelZeroStore;
  }

  searchesFromLevelZeroWork(from: string, to: ProgramAddress): boolean {
    return this._planner.searchesFromLevelZeroWork(from, to);
  }

  resumePlannedRoute(stepIndex: number, checkpointIndex: number) {
    return this.checkpointJson(
      this.replayPlannedRoute(stepIndex, checkpointIndex),
    );
  }

  replayPlannedRoute(
    stepIndex: number,
    checkpointIndex: number,
  ): StoredCheckpoint | null {
    return this._planner.replayPlannedRoute(stepIndex, checkpointIndex);
  }

  patchAndSimulateRoute(
    newRoute: RoutePlan,
    limits?: { steps: number; checkpoint: number },
  ): string | null {
    return this.checkpointJson(this.replayPatchedRoute(newRoute, limits));
  }

  replayPatchedRoute(
    newRoute: RoutePlan,
    limits?: { steps: number; checkpoint: number },
  ): StoredCheckpoint | null {
    return this._planner.replayPatchedRoute(newRoute, limits);
  }

  previewRouteOf(route: RoutePlan, source?: ScriptSource): PreviewRoute {
    return this._planner.previewRouteOf(route, source);
  }

  static routeMenus(route: RoutePlan): RunMenu[] {
    return routeMenus(route);
  }

  runMenus(route: RunMenu[]): RunMenu[] {
    return runMenus(route, this._runHistory.playedMenus);
  }

  get passedSceneJump(): boolean {
    return this._scenes.jumpedAmong(this._runner.runtimeState.pathsExecutedThisFrame);
  }

  get sceneArrivals(): ReadonlyMap<string, SceneArrival> {
    return this._runHistory.sceneArrivals;
  }

  playedValuesOf(arrivals: ReadonlyMap<string, SceneArrival>): PlayedValues {
    return this._saveValueEditor.playedValuesOf(arrivals);
  }

  playedArrivals(): PlayedValues {
    return this.playedValuesOf(this.sceneArrivals);
  }

  runMeetings(menus: RunMenu[]): RunMeeting[] | null {
    return runMeetings(this._programView, menus, this.pinnedOptions);
  }

  playedMeetings(menus: RunMenu[]): RunMeeting[] | null {
    return runMeetings(this._programView, menus, this.playedOptions);
  }

  get previewFrom() {
    return this._preview.previewFrom;
  }

  get previewAddress() {
    return this._preview.previewAddress;
  }

  get previewedAddress() {
    return this._preview.previewedAddress;
  }

  get previewEnding(): GameEnding | null {
    return this._preview.previewEnding;
  }
  set previewEnding(ending: GameEnding | null | undefined) {
    this._preview.previewEnding = ending;
  }

  get previewAudio(): boolean {
    return this._preview.previewAudio;
  }

  setPreviewAudio(enabled: boolean): void {
    this._preview.setPreviewAudio(enabled);
  }

  get previewShowsBeat(): boolean {
    return this._preview.previewShowsBeat;
  }

  get previewShownDescription(): ShownBeatDescription | null {
    return this._preview.previewShownDescription;
  }

  get playingBeat(): boolean {
    return this._preview.playingBeat;
  }

  get playingBeatCutscene(): boolean {
    return this._preview.playingBeatCutscene;
  }

  stopBeatPlay(): void {
    this._preview.stopBeatPlay();
  }

  get holdingFlush(): boolean {
    return this._preview.holdingFlush;
  }

  markPreviewing(previewAddress?: ProgramAddress): void {
    this._preview.markPreviewing(previewAddress);
  }

  preview(
    file: string,
    line: number,
    runFrom?: ProgramAddress,
    address?: ProgramAddress,
    options?: { playId?: number },
  ): Promise<ProgramAddress | null> {
    return this._preview.preview(file, line, runFrom, address, options);
  }

  previewNothing(
    send: SendMessage,
    superseded: () => boolean,
  ): Promise<boolean> {
    return this._preview.previewNothing(send, superseded);
  }

  beatOnlyRefusal(cursor: ProgramAddress | null | undefined): string | null {
    return this._preview.beatOnlyRefusal(cursor);
  }

  standsForMoveTo(cursor: ProgramAddress | null | undefined): boolean {
    return this._preview.standsForMoveTo(cursor);
  }
}
