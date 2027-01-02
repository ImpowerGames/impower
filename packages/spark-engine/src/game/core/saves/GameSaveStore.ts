import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { SaveValues } from "@impower/sparkdown/src/program/saveValueSet";
import type {
  Choice,
  Diagnostic,
  Ending as StoryEnding,
  SnapshotId,
  Vm,
} from "@impower/sparkdown/src/vm";
import {
  pickImageRecords,
  pickStyleImageRecords,
  writeImageRecords,
  writeStyleImageRecords,
  type ImageRecords,
  type StyleImageRecords,
  type UIModule,
  type UIState,
} from "../../modules/ui/classes/UIModule";
import { heldQueue, type QueueState } from "../../modules/interpreter/queue/QueueCopies";
import type { CheckpointStore, StoredCheckpoint } from "../classes/CheckpointStore";
import type { Connection } from "../classes/Connection";
import { RecencySet, type RecencyEntry } from "../classes/RecencySet";
import { RuntimeState } from "../classes/RuntimeState";
import { GameSavedSceneEntryMessage } from "../classes/messages/GameSavedSceneEntryMessage";
import type { BreakpointRegistry } from "../debug/BreakpointRegistry";
import type { ProgramView } from "../program/ProgramView";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameSave } from "../types/GameSave";
import type { Instructions } from "../types/Instructions";
import type { SaveData } from "../types/SaveData";
import type { SceneArrival } from "../types/SceneArrival";
import { listedSaveValues } from "../utils/listedSaveValues";
import {
  checkpointBody,
  readCheckpointBody,
  type CheckpointBody,
  type HeldState,
} from "./checkpointBody";
import { saveRefusal } from "./saveRefusal";

export interface SavedModule {
  readonly state: unknown;
  heldState(): HeldState;
  load(state: unknown): unknown;
}

export interface ShownBeat {
  readonly instructions: Instructions;
  readonly imageRecordsBefore?: ImageRecords;
  readonly styleImageRecordsAfter?: StyleImageRecords;
}

export interface SavedError {
  message: string;
  location: DocumentLocation;
}

export interface SaveHost {
  readonly connection: Pick<Connection, "emit">;
  readonly ui: Pick<
    UIModule,
    | "carryReportedStyleImages"
    | "keepThroughConnect"
    | "trackStyleReports"
    | "untrackStyleReports"
    | "withStyleReports"
  >;
  readonly previewing: boolean;
  readonly scene: string | null;
  readonly shown: ShownBeat | null;
  readonly simulatedFrom: string | null | undefined;
  readonly consoleOpen: boolean | undefined;
  readonly ending: StoryEnding | null;
  readonly endingError: SavedError | null;
  readonly beatStartInterpreter: QueueState | null;
  readonly runtimeState: RuntimeState;
  modules(): [name: string, module: SavedModule][];
  lastExecutedAddress(): ProgramAddress | undefined;
  lastExecutedLocation(): DocumentLocation | null;
  targetsKeptThroughMenu(shown: Instructions): string[];
  restoreExecuted(runtime: RuntimeState): void;
  cancelPreview(): void;
  discardOpenStoryLine(): void;
  awaitLastExecuted(): void;
  noteChoiceTaken(menu: readonly Choice[], index: number): void;
  reportDiagnostics(diagnostics: readonly Diagnostic[]): void;
  reportUnsavable(message: string): void;
  restoreStory(
    ended: StoryEnding | null,
    simulatedFrom: string | null | undefined,
    consoleOpen: boolean | undefined,
  ): void;
  log(message: unknown, severity: "error"): void;
}

export type SaveVm = Pick<
  Vm,
  | "canRestore"
  | "canSaveAt"
  | "checkSave"
  | "loadSave"
  | "loadSnapshot"
  | "placeSavedInstruction"
  | "placeSavedStatement"
  | "placedInstructions"
  | "restore"
  | "saveValues"
  | "savedInstruction"
  | "savedKey"
  | "savedStatement"
  | "standing"
  | "toSave"
  | "toSaveAt"
>;

const savedEnding = (saveData: SaveData): StoryEnding | null =>
  saveData.ending === "fin" ||
  saveData.ending === "out" ||
  saveData.ending === "error"
    ? saveData.ending
    : null;

const savedErrorEnding = (saveData: SaveData): SavedError | null => {
  const error = saveData.ending === "error" ? saveData.endingError : null;
  return error && typeof error.message === "string" && error.location
    ? { message: error.message, location: error.location }
    : null;
};

const isRecord = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class GameSaveStore {
  protected readonly _vm: SaveVm;

  protected readonly _view: ProgramView;

  protected readonly _breakpoints: Pick<
    BreakpointRegistry,
    "watchedCells" | "watchedInSave"
  >;

  protected readonly _checkpoints: Pick<
    CheckpointStore,
    "restorePointAt" | "jsonOf"
  >;

  protected readonly _host: SaveHost;

  protected readonly _version: string;

  protected readonly _savesSceneEntries: boolean;
  get savesSceneEntries(): boolean {
    return this._savesSceneEntries;
  }

  protected _sceneSaveDue: string | null = null;

  protected _sceneEntryValues?: SaveValues;

  protected _savedErrorEnding: SavedError | null = null;
  get errorEnding(): SavedError | null {
    return this._savedErrorEnding;
  }

  protected _resumeShown?: Instructions | null;

  protected _resumeRequeued = false;
  get resumeRequeued(): boolean {
    return this._resumeRequeued;
  }

  protected _resumeImageRecords?: ImageRecords;
  get resumeImageRecords(): ImageRecords | undefined {
    return this._resumeImageRecords;
  }

  protected _resumeStyleImageRecords?: StyleImageRecords;
  get resumeStyleImageRecords(): StyleImageRecords | undefined {
    return this._resumeStyleImageRecords;
  }

  constructor(
    vm: SaveVm,
    view: ProgramView,
    breakpoints: Pick<BreakpointRegistry, "watchedCells" | "watchedInSave">,
    checkpoints: Pick<CheckpointStore, "restorePointAt" | "jsonOf">,
    host: SaveHost,
    options?: { version?: string; savesSceneEntries?: boolean },
  ) {
    this._vm = vm;
    this._view = view;
    this._breakpoints = breakpoints;
    this._checkpoints = checkpoints;
    this._host = host;
    this._version = options?.version ?? "";
    this._savesSceneEntries = options?.savesSceneEntries ?? false;
  }

  forgetErrorEnding(): void {
    this._savedErrorEnding = null;
  }

  takeResumeShown(): Instructions | null | undefined {
    const shown = this._resumeShown;
    this._resumeShown = undefined;
    return shown;
  }

  noteResumeRequeued(): void {
    this._resumeRequeued = true;
  }

  takeResumeRequeued(): boolean {
    const requeued = this._resumeRequeued;
    this._resumeRequeued = false;
    return requeued;
  }

  forgetResumedBeat(): void {
    this._resumeRequeued = false;
    this._resumeImageRecords = undefined;
    this._resumeStyleImageRecords = undefined;
  }

  noteSceneEntry(scene: string | null): void {
    this._sceneSaveDue = scene;
    this._sceneEntryValues =
      scene !== null ? this.formKeyedStoryValues() : undefined;
  }

  noteFirstScene(): void {
    if (this._savesSceneEntries) {
      this.noteSceneEntry(this._host.scene);
    }
  }

  writeSceneSave(): void {
    const due = this._sceneSaveDue;
    const entered = this._sceneEntryValues;
    this._sceneSaveDue = null;
    this._sceneEntryValues = undefined;
    if (due === null || this._host.scene !== due) {
      return;
    }
    const save = this.saveHere(entered);
    if (save) {
      this._host.connection.emit(
        GameSavedSceneEntryMessage.type.notification({ save }),
      );
    }
  }

  durableExecuted(executed: RecencyEntry[]): RecencyEntry[] {
    const out: RecencyEntry[] = [];
    for (const entry of executed) {
      const form = typeof entry === "number" ? this._vm.savedInstruction(entry) : entry;
      if (form !== null) {
        out.push(form);
      }
    }
    return out;
  }

  placedExecuted(saved: RecencyEntry[]): RecencyEntry[] {
    const out: RecencyEntry[] = [];
    for (const entry of saved) {
      const address =
        typeof entry === "string" ? this._vm.placeSavedInstruction(entry) : null;
      if (address !== null) {
        out.push(address);
      }
    }
    return out;
  }

  protected liveExecuted(executed: RecencyEntry[]): RecencyEntry[] {
    const live = new Set(
      this._vm.placedInstructions(
        executed.filter((entry): entry is number => typeof entry === "number"),
      ),
    );
    const out: RecencyEntry[] = [];
    for (const entry of executed) {
      const address =
        typeof entry === "number"
          ? live.has(entry)
            ? entry
            : null
          : this._vm.placeSavedInstruction(entry);
      if (address !== null) {
        out.push(address);
      }
    }
    return out;
  }

  protected formKeyOf(key: string): string {
    return this._vm.savedKey(key) ?? key;
  }

  protected formKeyedStoryValues(read = this._vm.saveValues()): SaveValues {
    return listedSaveValues(this._view.root, read, (key) => this.formKeyOf(key));
  }

  sceneArrival(): SceneArrival {
    const read = this._vm.saveValues();
    return {
      entry: this.formKeyedStoryValues(read),
      draw: read.draw,
      turn: read.turn,
      visitedAt: Object.fromEntries(
        Object.entries(read.visitedAt).map(([key, turn]) => [this.formKeyOf(key), turn]),
      ),
    };
  }

  storyAt(snapshot: SnapshotId, standing: "reached" | "beat"): string | null {
    const saved = this._vm.toSaveAt(snapshot, this._version, standing);
    return saved.ok ? saved.save : null;
  }

  buildSave(): string {
    const host = this._host;
    let story = "";
    let watchedCells: SaveData["watchedCells"] = [];
    const saved = this._vm.toSave(this._version);
    if (saved.ok) {
      story = saved.save;
      watchedCells = this._breakpoints.watchedCells(saved.watched);
    } else {
      host.reportUnsavable(
        saved.failure.kind === "outOfMemory"
          ? "There is not enough memory to save the story."
          : "The story stands inside a line whose start it did not keep, so it cannot be saved there.",
      );
    }
    const runtime = host.runtimeState.toJSON((executed) =>
      this.durableExecuted(executed),
    );
    const beatStart = this.beatStartInterpreter();
    const modules: SaveData["modules"] = {};
    for (const [name, module] of host.modules()) {
      modules[name] =
        beatStart !== null && name === "interpreter" ? beatStart : module.state;
    }
    return JSON.stringify({
      modules,
      ...this.saveRecord(story, runtime, watchedCells),
    });
  }

  buildCheckpoint(): CheckpointBody {
    const host = this._host;
    const beatStart = this.beatStartInterpreter();
    return checkpointBody(
      this.saveRecord("", host.runtimeState.toJSONWithoutCollections()),
      host
        .modules()
        .map(([name, module]) => [
          name,
          beatStart !== null && name === "interpreter"
            ? heldQueue(beatStart)
            : module.heldState(),
        ]),
    );
  }

  protected beatStartInterpreter(): QueueState | null {
    const status = this._vm.standing().status;
    return status === "paused" || status === "choosing"
      ? this._host.beatStartInterpreter
      : null;
  }

  protected saveRecord(
    story: string,
    runtime: string,
    watchedCells: SaveData["watchedCells"] = [],
  ): Omit<SaveData, "modules"> {
    const host = this._host;
    const saveData: Omit<SaveData, "modules"> = {
      context: {},
      story,
      runtime,
      simulatedFrom: host.simulatedFrom,
      consoleOpen: host.consoleOpen,
    };
    if (watchedCells.length > 0) {
      saveData.watchedCells = watchedCells;
    }
    const ending = host.ending;
    if (ending) {
      saveData.ending = ending;
    }
    const endingError =
      ending === "error" ? (host.endingError ?? this._savedErrorEnding) : null;
    if (endingError) {
      saveData.endingError = endingError;
    }
    return saveData;
  }

  saveHere(entry?: SaveValues): GameSave | null {
    const host = this._host;
    const scene = host.scene;
    const location = host.lastExecutedLocation();
    if (!scene || !location) {
      return null;
    }
    const saveData = JSON.parse(this.buildSave()) as SaveData;
    if (!saveData.story) {
      return null;
    }
    delete saveData.simulatedFrom;
    delete saveData.consoleOpen;
    const shown = host.shown;
    if (shown) {
      saveData.shown = shown.instructions;
      const before = shown.imageRecordsBefore;
      const pending = shown.styleImageRecordsAfter;
      if (before && saveData.modules["ui"]) {
        writeImageRecords(saveData.modules["ui"], before);
      }
      if (pending && saveData.modules["ui"]) {
        writeStyleImageRecords(saveData.modules["ui"], host.ui.withStyleReports(pending));
      }
    }
    const beat = host.lastExecutedAddress();
    const statement =
      beat !== undefined ? this._vm.savedStatement(beat) : null;
    if (statement) {
      saveData.beat = statement;
    }
    return {
      data: JSON.stringify(saveData),
      scene,
      uri: location.uri,
      line: location.range.start.line,
      ...(entry ? { entry } : {}),
    };
  }

  saveRefusal(saveJSON: string): string | null {
    return saveRefusal(this._vm, saveJSON);
  }

  loadToResume(saveJSON: string): boolean {
    if (!this.loadProgramSave(saveJSON)) {
      return false;
    }
    const ui = this._host.ui;
    const saveData = JSON.parse(saveJSON) as SaveData;
    const shown = saveData.shown ?? null;
    this._resumeShown = shown;
    const saved: UIState | undefined = saveData.modules["ui"];
    this._resumeImageRecords = shown && saved ? pickImageRecords(saved) : undefined;
    this._resumeStyleImageRecords = shown && saved ? pickStyleImageRecords(saved) : undefined;
    if (this._resumeStyleImageRecords) {
      ui.trackStyleReports();
    } else {
      ui.untrackStyleReports();
    }
    ui.keepThroughConnect(shown ? this._host.targetsKeptThroughMenu(shown) : [], shown?.clears);
    return true;
  }

  loadCheckpoint(checkpoint: StoredCheckpoint): boolean {
    try {
      if (!this._vm.canSaveAt(checkpoint.snapshot)) {
        throw new Error("The save holds no story to load");
      }
      const saveData = readCheckpointBody(checkpoint.body);
      this.checkSaveModules(saveData);
      const rt = checkpoint.runtime;
      const runtime = RuntimeState.of({
        pe: this.liveExecuted(rt.pe),
        ce: rt.ce,
        cde: rt.cde,
      });
      if (!this._vm.loadSnapshot(checkpoint.snapshot).ok) {
        const json = this._checkpoints.jsonOf(checkpoint);
        return json !== null && this.loadProgramSave(json);
      }
      this.finishLoad(saveData, runtime);
      return true;
    } catch (e) {
      this._host.log(e, "error");
    }
    return false;
  }

  loadProgramSave(saveJSON: string): boolean {
    try {
      const saveData: SaveData =
        typeof saveJSON === "string" ? JSON.parse(saveJSON) : saveJSON;
      if (typeof saveData?.story !== "string" || !saveData.story) {
        throw new Error("The save holds no story to load");
      }
      this.checkSaveModules(saveData);
      if (typeof saveData.runtime !== "string") {
        throw new Error("The save holds no runtime record to load");
      }
      const runtime = RuntimeState.read(saveData.runtime);
      runtime.pathsExecutedThisFrame = RecencySet.from(
        this.placedExecuted(runtime.pathsExecutedThisFrame.toArray()),
      );
      const loaded = this._vm.loadSave(saveData.story, {
        watched: this._breakpoints.watchedInSave(saveData.watchedCells),
      });
      if (!loaded.ok) {
        throw new Error(loaded.failure.message);
      }
      if (loaded.chose) {
        this._host.noteChoiceTaken(loaded.chose.choices, loaded.chose.index);
      }
      this._host.reportDiagnostics(loaded.diagnostics);
      this.finishLoad(saveData, runtime);
      return true;
    } catch (e) {
      this._host.log(e, "error");
    }
    return false;
  }

  restoreCheckpoint(index: number): boolean {
    const entry = this._checkpoints.restorePointAt(index);
    if (!entry || index < 0 || !this._vm.canRestore(entry.snapshot)) {
      return false;
    }
    this._host.cancelPreview();
    this._host.discardOpenStoryLine();
    if (!this._vm.restore(entry.snapshot).ok) {
      return false;
    }
    const saveData = readCheckpointBody(entry.body);
    for (const [name, module] of this._host.modules()) {
      module.load(saveData.modules[name]);
    }
    this._host.restoreExecuted(
      RuntimeState.of({
        pe: entry.executed,
        ce: entry.ce,
        cde: entry.cde,
      }),
    );
    this.restoreSavedStory(saveData);
    return true;
  }

  restoreScreen(index: number, opened = index): void {
    const states = this.modulesAt(index);
    if (!states) {
      return;
    }
    const replayedBranches = this.modulesAt(opened)?.["ui"]?.replayedBranches;
    for (const [name, module] of this._host.modules()) {
      if (name !== "interpreter") {
        const state = states[name] ?? {};
        module.load(name === "ui" ? { ...state, replayedBranches } : state);
      }
    }
  }

  protected modulesAt(index: number): SaveData["modules"] | null {
    if (index < 0) {
      return {};
    }
    const point = this._checkpoints.restorePointAt(index);
    return point && readCheckpointBody(point.body).modules;
  }

  protected checkSaveModules(saveData: SaveData): void {
    if (!isRecord(saveData.modules)) {
      throw new Error("The save holds no module states to load");
    }
    for (const [name] of this._host.modules()) {
      if (!isRecord(saveData.modules[name])) {
        throw new Error(`The save holds no state for the module ${name}`);
      }
    }
  }

  protected finishLoad(saveData: SaveData, runtime: RuntimeState): void {
    this._host.cancelPreview();
    for (const [name, module] of this._host.modules()) {
      module.load(saveData.modules[name]);
    }
    if (this._host.previewing) {
      this._host.ui.carryReportedStyleImages();
    }
    this._host.restoreExecuted(runtime);
    this._host.awaitLastExecuted();
    this.restoreSavedStory(saveData);
  }

  protected restoreSavedStory(saveData: SaveData): void {
    this._savedErrorEnding = savedErrorEnding(saveData);
    this._host.restoreStory(
      savedEnding(saveData),
      saveData.simulatedFrom,
      saveData.consoleOpen,
    );
  }
}
