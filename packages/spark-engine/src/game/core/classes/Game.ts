import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseError } from "@impower/jsonrpc/src/common/types/ResponseError";
import type {
  ProgramAddress,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  STORY_VM_BACKEND,
  type ProgramVmBackend,
} from "@impower/sparkdown/src/program/ProgramVmBackend";
import type { DeclarationDiagnostic, Diagnostic, Host, Vm } from "@impower/sparkdown/src/vm";
import { DEFAULT_MODULES } from "../../modules/DEFAULT_MODULES";
import { ErrorType } from "../enums/ErrorType";
import type { GameConfiguration } from "../types/GameConfiguration";
import type { GameContext } from "../types/GameContext";
import type { GameEnding } from "../types/GameEnding";
import type { GameState } from "../types/GameState";
import type { InstanceMap } from "../types/InstanceMap";
import type { Instructions } from "../types/Instructions";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { SystemConfiguration } from "../types/SystemConfiguration";
import type { Clock } from "./Clock";
import { Connection, type SendMessage, type Together } from "./Connection";
import type { Coordinator } from "./Coordinator";
import {
  createCollaborators,
  type GameInternals,
} from "./gameCollaborators";
import {
  createGameClock,
  createGameContext,
  createStoryHost,
} from "./gameContext";
import type { Module } from "./Module";
import { GameSurface } from "./GameSurface";

export type DefaultModuleConstructors = typeof DEFAULT_MODULES;

export type GameModules = InstanceMap<DefaultModuleConstructors>;

export type M = { [name: string]: Module };

type ModuleConstructors<T extends M> = {
  [name in keyof T]: abstract new (...args: any) => T[name];
};

export class Game<T extends M = {}> extends GameSurface {
  protected _clock?: Clock;
  get clock() {
    return this._clock;
  }

  protected _context: GameContext = {} as GameContext;
  get context() {
    return this._context;
  }

  get styleOrigins() {
    return this._programView.styleOrigins();
  }

  protected _stored: string[] = [];
  public get stored() {
    return this._stored;
  }

  protected _modules: Record<string, Module> = {};
  get module() {
    return this._modules as GameModules & T;
  }

  protected _moduleNames: string[] = [];

  protected _connection!: Connection;
  get connection() {
    return this._connection;
  }

  protected _vm!: Vm;
  get vm(): Vm {
    return this._vm;
  }

  protected readonly _vmBackend: ProgramVmBackend;

  protected readonly _host: Host;

  protected _coordinator: Coordinator<any> | null = null;

  protected _shownBeatOnScreen?: Instructions;

  protected _printsBeforeRun:
    | { message: string; at: ProgramAddress | null }[]
    | null = [];

  protected _holdsPrints = false;

  protected _declarationsRun = 0;
  get declarationsRun() {
    return this._declarationsRun;
  }

  protected _declarationsCarried = false;

  reportsExecutedLines = true;

  protected _restarted = false;
  get restarted() {
    return this._restarted;
  }

  protected _state: GameState = "initial";
  get state() {
    return this._state;
  }

  protected _destroyed = false;
  get destroyed() {
    return this._destroyed;
  }

  protected _settleDestroyed: () => void = () => {};

  protected _whenDestroyed = new Promise<void>((resolve) => {
    this._settleDestroyed = resolve;
  });

  protected _paused = false;
  get paused() {
    return this._paused;
  }

  protected _pausedAt?: number;

  protected _pausedFor = 0;

  constructor(
    options: { program: SparkProgram } & GameConfiguration &
      SystemConfiguration & {
        modules?: ModuleConstructors<T>;
        vmBackend?: ProgramVmBackend;
      },
  ) {
    super();
    this._vmBackend = options.vmBackend ?? STORY_VM_BACKEND;
    this._host = createStoryHost(this, options);
    this.installProgram(options.program, options);
    this._connection = new Connection({
      onReceive: (msg) => this.onReceive(msg),
    });
    this._restarted = options.restarted ?? false;
    const previewing = options.previewFrom ? true : undefined;
    this._state = previewing ? "previewing" : "initial";
    const startFrom = options.previewFrom ??
      options.startFrom ?? { file: options.program.uri, line: 0 };
    this.setStartFrom(startFrom, previewing ? "last" : "first");
    this._breakpoints.setLines(options.breakpoints ?? []);
    this._saveValueEditor.setStartingValues(options.startingValues ?? {});
    this._saveValueEditor.setPlayedValues(options.playedValues ?? {});
    this._breakpoints.setFunctions(options.functionBreakpoints ?? []);
    this._breakpoints.setData(options.dataBreakpoints ?? []);
    this._context = createGameContext(this, options, previewing);
    this.syncContextChannels();
    this.createModules(options.modules);
    this._clock = createGameClock(this._context.system);
  }

  protected createModules(modules: ModuleConstructors<T> | undefined): void {
    const constructors = {
      ...modules,
      ...DEFAULT_MODULES,
      ...modules,
    } as Record<string, (new (game: this) => Module) | undefined>;
    const names = Object.keys(constructors);
    for (const name of names) {
      const constructor = constructors[name];
      if (constructor) {
        this._modules[name] = new constructor(this);
      }
    }
    for (const name of names) {
      this._stored.push(...(this._modules[name]?.getStored() ?? []));
    }
    this._moduleNames = names;
    this.eachModule((module) => module.onInit());
  }

  protected eachModule(run: (module: Module) => void): void {
    for (const name of this._moduleNames) {
      const module = this._modules[name];
      if (module) {
        run(module);
      }
    }
  }

  updateProgram(program: SparkProgram) {
    return this.installProgram(program);
  }

  protected installProgram(
    program: SparkProgram,
    created?: GameConfiguration,
  ): SparkProgram {
    this._preview?.cancelPreview();
    this._runner?.discardOpenStoryLine();
    const before = this._programView.update(program);
    const root = this._programView.root;
    let declared: readonly DeclarationDiagnostic[] = [];
    if (created) {
      this.createStory(root, created);
    } else {
      const held = this._printsBeforeRun;
      const set = this.holdingPrints(() =>
        this._vmBackend.update(this._vm, root),
      );
      declared = set.diagnostics;
      this._runner.forgetSeed();
      this._planner.loseTargetWatch();
      this._declarationsCarried = set.declarations === "carried";
      if (set.declarations === "rerun") {
        this._declarationsRun += 1;
      } else {
        this._printsBeforeRun = held;
        this._saveValueEditor.carryListedStores(before);
      }
    }
    this._vm.trackChanges(program.sparkle?.layouts ? "on" : "off");
    this._preview.noteChangedFlows(before, program);
    this._runner.useProgram(root);
    if (!created && !this._declarationsCarried) {
      this._runner.declarations.report(declared);
    }
    this._breakpoints.resolve();
    if (this._moduleNames.length > 0) {
      this.syncContextChannels();
      this.eachModule((module) => module.onProgramUpdate());
      this._preview.forgetPreviewed();
    }
    return this.program;
  }

  protected createStory(root: ProgramRoot, options: GameConfiguration): void {
    const saveHistory = options.saveHistory ?? 16;
    const { vm, diagnostics } = this.holdingPrints(() =>
      this._vmBackend.create(root, this._host, {
        saveHistory,
        rewindBeats: options.rewindBeats ?? 128,
        processEscapes: false,
        collapseWhitespace: false,
      }),
    );
    this._vm = vm;
    this.adoptCollaborators(
      createCollaborators(
        this.internals(),
        this._programView,
        vm,
        saveHistory,
        options,
      ),
    );
    this._runner.declarations.hold(diagnostics);
    this._declarationsRun += 1;
  }

  protected internals(): GameInternals {
    const game = this;
    return {
      game,
      storyHost: this._host,
      whenDestroyed: this._whenDestroyed,
      get coordinator() {
        return game._coordinator;
      },
      set coordinator(coordinator) {
        game._coordinator = coordinator;
      },
      get shownBeat() {
        return game._shownBeatOnScreen;
      },
      set shownBeat(instructions) {
        game._shownBeatOnScreen = instructions;
      },
      eachModule: (run) => this.eachModule(run),
      modules: () =>
        this._moduleNames.flatMap((name) => {
          const module = this._modules[name];
          return module ? [[name, module]] : [];
        }),
      dropCoordinator: () => this.dropCoordinator(),
      enterPreviewing: () => {
        if (this._state === "initial") {
          this._state = "previewing";
        }
      },
      report: (message, type, location, endsStory) =>
        this.Error(message, type, location, endsStory),
    };
  }

  presents(line: Coordinator<any>): boolean {
    return this._coordinator === line;
  }

  protected dropCoordinator(): void {
    const dropped = this._coordinator;
    this._coordinator = null;
    if (dropped && !this._preview.plays(dropped)) {
      dropped.release();
    }
  }

  protected syncContextChannels(): void {
    this._programView.syncContextChannels(
      this._context,
      this._vm,
      this._declarationsCarried,
    );
  }

  protected beginConnection(send: SendMessage, together?: Together): number {
    this._preview.beginChangesSince();
    this._connection.connectOutput(send, together);
    const epoch = this._connection.beginEpoch();
    const previewing = this._context.system.previewing;
    if (typeof previewing === "number") {
      this._scenes.observe(previewing);
    } else {
      this._scenes.observeStanding();
    }
    return epoch;
  }

  async connect(
    send: SendMessage,
    options: { holdForFirstBeat?: boolean; together?: Together } = {},
  ) {
    this._preview.cancelPreview();
    this._runHistory.forgetShownChoices();
    const epoch = this.beginConnection(send, options.together);
    const previewing = this._context.system.previewing;
    await Promise.all(
      this._moduleNames.map((name) => this._modules[name]?.onConnected()),
    );
    if (this._connection.epoch !== epoch) {
      return;
    }
    await this.restore();
    if (this._connection.epoch !== epoch) {
      return;
    }
    this.module.ui.markRestored();
    if (previewing == null || previewing === false) {
      await this.module.ui.finishConnect(
        epoch,
        options.holdForFirstBeat === true && this._state !== "running",
      );
    }
  }

  async redisplay(send: SendMessage, moved = false) {
    this._preview.cancelPreview();
    if (moved) {
      this._runHistory.forgetShownChoices();
    }
    const epoch = this.beginConnection(send);
    const { ui, assets } = this.module;
    const shown = ui.standing?.pictures ?? [];
    await Promise.all([ui.onRedisplay(), assets.onRedisplay(shown)]);
    if (this._connection.epoch !== epoch) {
      return;
    }
    await Promise.all([ui.onRestore(), assets.onRestore()]);
    if (this._connection.epoch !== epoch) {
      return;
    }
    ui.markRestored();
  }

  async onReceive(
    msg: RequestMessage | NotificationMessage,
  ): Promise<
    | { error: ResponseError; transfer?: ArrayBuffer[] }
    | { result: unknown; transfer?: ArrayBuffer[] }
    | { transfer?: ArrayBuffer[] }
    | undefined
  > {
    for (const name of this._moduleNames) {
      const module = this._modules[name];
      if (module) {
        if ("id" in msg) {
          return module.onReceiveRequest(msg);
        }
        module.onReceiveNotification(msg);
      }
    }
    this._coordinator?.onMessage(msg);
    return undefined;
  }

  start(save: string = ""): void {
    this._preview.cancelPreview();
    this.checkpoints.dropKept();
    if (this._planner.simulation !== "success") {
      this._runHistory.forgetStartArrivals();
    }
    this._runHistory.beginRun();
    this._scenes.forgetEntering();
    this._state = "running";
    this._printsBeforeRun ??= [];
    this._beats.forgetEnding();
    this._reporter.started();
    this._context.system.previewing = undefined;
    this._preview.forgetPreviewed();
    this.eachModule((module) => module.onStart());
    this._beats.showStartingDisplayMode();
    const resumed = this._saves.takeResumeShown();
    const held = this.module.ui.holdingConnect;
    let started = false;
    try {
      if (resumed !== undefined) {
        this.startResumed(resumed);
      } else {
        this.startStory(save, held);
      }
      started = true;
    } finally {
      this._beats.firstBeatStill = false;
      if (!started || !this._coordinator || this.paused) {
        this.module.ui.showHeldConnect();
      }
    }
    if (this._clock) {
      this._clock.add((time) => this.update(time));
      this._clock.start();
    }
  }

  protected startResumed(resumed: Instructions | null): void {
    this._printsBeforeRun = null;
    this._beats.firstBeatStill = true;
    this._scenes.observeStanding();
    this._saves.noteSceneEntry(null);
    if (resumed && !resumed.choices?.length) {
      this.module.interpreter.requeue(resumed);
      this._saves.noteResumeRequeued();
    }
    this.continue(true);
    this._beats.endResumedEnding();
  }

  protected startStory(save: string, held: boolean): void {
    const { simulation, startAddress } = this._planner;
    if (simulation !== "success") {
      this.module.ui.forgetCleared();
    }
    if (simulation === "success") {
      this._scenes.observeStanding();
    } else if (simulation === "fail") {
      this.module.interpreter.clearQueuedBeats();
      this.holdingPrints(() => this._runner.rewindStory());
      this.clearChoices("leave choices");
      if (startAddress != null) {
        this.holdingPrints(() => this.jumpTo(startAddress, true));
      }
      this._scenes.observe(startAddress);
    } else if (save) {
      this._printsBeforeRun = null;
      this.load(save);
      this._scenes.observeStanding();
    } else if (startAddress != null) {
      this.holdingPrints(() => this.jumpTo(startAddress));
      this._scenes.observe(startAddress);
    }
    this._runner.declarations.reportHeld();
    this.reportPrintsBeforeRun();
    this._saves.noteFirstScene();
    this._beats.firstBeatStill = held;
    this.continue(simulation === "success");
  }

  pause(): void {
    this._paused = true;
    this._pausedAt ??= this.now();
    if (this._clock) {
      this._clock.speed = 0;
    }
  }

  unpause(): void {
    this._paused = false;
    if (this._pausedAt != null) {
      this._pausedFor += this.now() - this._pausedAt;
      this._pausedAt = undefined;
    }
    if (this._clock) {
      this._clock.speed = 1;
    }
  }

  storyLag(): number {
    const paused = this._pausedAt != null ? this.now() - this._pausedAt : 0;
    return this._pausedFor + paused;
  }

  settledStoryLag(): number {
    return this._pausedFor;
  }

  protected now(): number {
    return this._context.system?.now?.() ?? 0;
  }

  resume(): boolean {
    const paused = this._paused;
    const advances = !paused || this.awaitingResume;
    this.unpause();
    if (!advances) {
      return false;
    }
    try {
      return this.continue();
    } catch (e) {
      if (paused) {
        this.pause();
      }
      throw e;
    }
  }

  recheckReadiness() {
    if (!this._destroyed && !this.paused) {
      this._coordinator?.recheckReadiness();
    }
  }

  update(time: Clock) {
    if (!this._destroyed && !this.paused) {
      this.eachModule((module) => module.onUpdate(time));
      this._coordinator?.onUpdate(time);
    }
  }

  async restore(): Promise<void> {
    await Promise.all(
      this._moduleNames.map((name) => this._modules[name]?.onRestore()),
    );
  }

  reset() {
    this._preview.cancelPreview();
    this._beats.forgetEnding();
    this._saves.forgetErrorEnding();
    this._runner.rewindStory();
    this._scenes.reset();
    this.eachModule((module) => void module.reset());
  }

  destroy(): void {
    this._preview.cancelPreview();
    this._destroyed = true;
    this._settleDestroyed();
    this._clock?.stop();
    this._clock?.dispose();
    this.eachModule((module) => module.onDestroy());
    this._scenes.reset();
    this._moduleNames = [];
    this._connection.incoming.removeAllListeners();
    this._connection.outgoing.removeAllListeners();
    this.dropCoordinator();
  }

  supports(name: string): boolean {
    return Boolean(this._modules[name]);
  }

  startDebugging() {
    this._context.system.debugging = true;
  }

  stopDebugging() {
    this._context.system.debugging = false;
  }

  print(
    message: string,
    at: ProgramAddress | null,
    warnedBefore: readonly Diagnostic[],
  ): void {
    if (this._holdsPrints) {
      this._printsBeforeRun?.push({ message, at });
    } else {
      this._runner.reportWarnedBefore(warnedBefore, at);
      this._reporter.printed(message, at);
    }
  }

  protected holdingPrints<R>(runDeclarations: () => R): R {
    if (!this._printsBeforeRun) {
      return runDeclarations();
    }
    this._printsBeforeRun = [];
    this._holdsPrints = true;
    try {
      return runDeclarations();
    } finally {
      this._holdsPrints = false;
    }
  }

  protected reportPrintsBeforeRun(): void {
    const prints = this._printsBeforeRun ?? [];
    this._printsBeforeRun = null;
    for (const { message, at } of prints) {
      this._reporter.printed(message, at);
    }
  }

  toggleConsole(open: boolean): void {
    this._reporter?.toggledConsole(open);
  }

  log(message: unknown, severity: "info" | "warning" | "error" = "info") {
    this._context.system.log?.(message, severity);
  }

  protected Error(
    message: string,
    type: ErrorType,
    location?: ScriptLocation | null,
    endsStory?: boolean,
  ) {
    this._reporter.error(message, type, location, endsStory);
  }

  warn(message: string, location?: ScriptLocation) {
    this.Error(message, ErrorType.Warning, location);
  }

  get shownEnding(): GameEnding | null {
    const previewed = this._state === "running" ? null : this.previewEnding;
    return this.ending ?? previewed;
  }

  checkpoint(): void {
    this.checkpoints.capture();
    this._planner.noteCheckpoint();
  }

  updateCheckpointState(module: object): void {
    const name = this._moduleNames.find((k) => this._modules[k] === module);
    if (name && this.checkpoints.length > 0) {
      this.checkpoints.replaceModuleState(
        this.checkpoints.length - 1,
        name,
        this._modules[name]!.heldState(),
      );
    }
  }
}
