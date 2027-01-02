import { TOP_LEVEL_START, type ProgramAddress } from "../../compiler/types/programAddress";
import type { InkObject } from "../Object";
import { SimpleJson } from "../SimpleJson";
import { luauToString } from "../StdLib";
import { StepLimitExceeded } from "../../program/StepLimitExceeded";
import { StoryException } from "../StoryException";
import { VmContext } from "../VmContext";
import { BuiltinValues } from "../BuiltinValues";
import { blockFields, heldIn } from "../definitionBlocks";
import { entriesOf } from "../tableEntries";
import {
  type AbstractValue,
  NullValue,
  ObjectValue,
  SymbolValue,
  VariablePointerValue,
} from "../Value";
import { stdLibMarkerName } from "../StdLibMarker";
import type { VariableBinding } from "../VariablesState";
import type {
  Argument,
  BeatRecord,
  Break,
  CallFailure,
  Called,
  ChooseFailure,
  Choice,
  ConditionTaken,
  CreateVm,
  Beat,
  DecisionCursors,
  DigestOptions,
  Declared,
  Define,
  DefineOfFailure,
  DefineOfRead,
  Deps,
  Diagnostic,
  Done,
  Failed,
  Frame,
  GlobalFailure,
  GlobalPath,
  GlobalRead,
  Host,
  HostFieldPath,
  Literal,
  LoadOptions,
  LoadSnapshotFailure,
  MenuTaken,
  ProgramSet,
  ProgramUpdate,
  ReseedFailure,
  RestoreFailure,
  RunOptions,
  RunResult,
  SaveAtFailure,
  SavedAt,
  Saved,
  SaveFailure,
  SaveHeader,
  SaveHistory,
  SaveLoaded,
  SaveParsed,
  SaveReadFailure,
  SaveValue,
  SaveValues,
  SaveWriteFailure,
  SetEntryFailure,
  SetGlobalFailure,
  SetHostFieldFailure,
  SetVariableFailure,
  SnapshotId,
  SnapshotKind,
  SnapshotPlacement,
  Standing,
  StartFailure,
  Started,
  StartPreset,
  StartTarget,
  Stop,
  TableEntry,
  ThreadInfo,
  TrackedCall,
  TrackedCallFailure,
  TrackedCallOptions,
  TrackedText,
  TrackedTextFailure,
  Tracking,
  UpdateFailure,
  Value,
  ValueRef,
  ValuesApplied,
  Variable,
  VariableScope,
  Verdict,
  Vm,
  VmCounts,
  VmCreated,
  VmOptions,
  Watch,
  WriteSummary,
} from "../../vm";
import {
  addressOf,
  chunkId,
  chunkOfAddress,
  codeWords,
  isInstructionOffset,
  offsetOfAddress,
} from "../../program/ProgramChunk";
import { programSnapshotDigest, type ProgramSnapshot } from "../ProgramSnapshots";
import { countsReadAhead } from "./countsReadAhead";
import type { ProgramRoot } from "../../program/ProgramRoot";
import { loadProgram, loadProgramUpdate } from "../../program/loadProgram";
import { readPacked } from "./readPacked";
import {
  BEAT_DECISIONS_FIXED,
  BEAT_REWIND_FLOOR,
  BEAT_WAITED,
  SAVE_FORMAT,
  SaveRefused,
  durableAddress,
  placeDurableAddress,
  placedAddresses,
  placeStatement,
  statementSave,
} from "../ProgramSave";
import { SymbolKind, UNDEFINED_KIND } from "../../program/ProgramSymbols";
import {
  applyStartPreset,
  bindStartArguments,
  carryStoreListing,
  valueOfLiteral,
} from "../startingValues";
import { framesOf, setVariableIn, threadsOf, variablesOf } from "./debugView";
import { DecisionScript } from "./DecisionScript";
import { SnapshotTally } from "./snapshotSize";
import { defineOfValue, definesOf } from "./storyDefines";
import { StoryRefs, type TableMap } from "./StoryRefs";
import {
  applySaveValuesTo,
  placedKeyOf,
  saveValuesOf,
  savedKeyOf,
  type LoadedFrames,
} from "./storySaveValues";
import { readSavedForm } from "./savedForms";
import { StorySnapshots } from "./StorySnapshots";
import {
  argumentIn,
  copyIn,
  copyOut,
  copyReturned,
  copyParts,
  isKeyedByReference,
  isStoryTable,
  keyText,
  refOut,
  refReturned,
  type RefTargets,
} from "./storyValues";
import { StoryWatches } from "./StoryWatches";
import { SurfaceStory } from "./SurfaceStory";

const DEFAULT_REWIND_BEATS = 128;
const DEFAULT_SAVE_HISTORY = 16;

interface WriteTracking {
  readonly globals: Set<string>;
  calls: number;
  random: string;
}

const wholeAtLeast = (value: number | undefined, least: number): number =>
  value === undefined ? Infinity : Math.max(least, Math.floor(value));

const canonicalNumber = (key: string): number | null => {
  const number = Number(key);
  return key !== "" && Number.isFinite(number) && String(number) === key ? number : null;
};

const versionText = (value: unknown): string | null =>
  value === undefined || value === null
    ? ""
    : typeof value === "string" || typeof value === "number"
      ? String(value)
      : null;

const fail = <Failure>(failure: Failure): Failed<Failure> => ({ ok: false, failure });

const DONE: Done = { ok: true };

const saveHeaderOf = (save: string): SaveParsed | Failed<SaveReadFailure> => {
  let parsed: Record<string, unknown>;
  try {
    parsed = SimpleJson.TextToDictionary(save) as Record<string, unknown>;
  } catch {
    return fail({ kind: "unreadable", message: "The save is not readable text." });
  }
  if (parsed?.["engine"] !== "program") {
    return fail({ kind: "unreadable", message: "The save was not written by the program engine." });
  }
  const written = parsed["format"];
  const format = typeof written === "number" || typeof written === "string" ? Number(written) : Number.NaN;
  if (!Number.isInteger(format) || format < 1) {
    return fail({ kind: "unreadable", message: "The save names no format version." });
  }
  if (format > SAVE_FORMAT) {
    return fail({
      kind: "newerFormat",
      format,
      message: `The save is of format version ${format}, newer than this engine reads (${SAVE_FORMAT}).`,
    });
  }
  const engineVersion = versionText(parsed["engineVersion"]);
  const gameVersion = versionText(parsed["gameVersion"]);
  if (engineVersion === null || gameVersion === null) {
    return fail({ kind: "unreadable", message: "The save names its versions in a form this VM does not read." });
  }
  const header: SaveHeader = { format, engine: "program", engineVersion, gameVersion };
  return { ok: true, header };
};

type HostTable = Map<string, AbstractValue>;

type HostFields = Map<string, AbstractValue | null>;

interface HostWrite {
  readonly path: readonly string[];
  readonly fields: HostFields;
}


const writeHostField = (map: HostTable, field: string, value: AbstractValue | null): void => {
  if (value === null) {
    map.delete(field);
  } else {
    map.set(field, value);
  }
};

const unplacedFlowOf = (programSnapshot: ProgramSnapshot): string | null => {
  const root = (programSnapshot.engine as Partial<SurfaceStory>).root;
  const at = programSnapshot.positional.position;
  let row = at && root ? root.sequence(at.sequence) : undefined;
  while (row && row.owner >= 0) {
    row = root!.position(row.owner)?.sequence;
  }
  return row && row.flow >= 0 ? (root!.table.symbols[row.flow] ?? null) : null;
};

const refusalOf = (error: unknown): SaveFailure => {
  if (error instanceof SaveRefused) {
    return { kind: "unplaced", flow: error.flow, message: error.message };
  }
  if (error instanceof Error) {
    return { kind: "unreadable", message: error.message };
  }
  throw error;
};

const recordConditions = (story: SurfaceStory): ConditionTaken[] => {
  const conditions: ConditionTaken[] = [];
  story.onEvaluateCondition = (value) => {
    conditions.push({ site: story.state.previousAddress, value });
  };
  return conditions;
};

const countedWhile = <T>(context: VmContext, work: () => T): { value: T; counted: VmCounts } => {
  const before = context.counts;
  const value = work();
  return {
    value,
    counted: {
      draws: context.draws - before.draws,
      ambientReads: context.ambientReads - before.ambientReads,
    },
  };
};

const constructStory = (
  root: ProgramRoot,
  context: VmContext,
  options: VmOptions,
  builtins: BuiltinValues | null,
  carried: Pick<SurfaceStory, "snapshots" | "history"> | null,
  declarations: ReturnType<SurfaceStory["declarationsFor"]>,
  decisions: DecisionScript | null,
): { story: SurfaceStory; usedRandom: boolean } & Declared => {
  let conditions: ConditionTaken[] = [];
  const seed = context.freshSeed();
  const drawsBefore = context.draws;
  const seedingsBefore = context.seedings;
  const story = SurfaceStory.seeded(
    root,
    {
      rewindBeats: options.rewindBeats ?? DEFAULT_REWIND_BEATS,
      saveHistory: options.saveHistory ?? DEFAULT_SAVE_HISTORY,
      context,
      builtins,
      ...(carried ? { snapshots: carried.snapshots, history: carried.history } : {}),
      ...(declarations ? { declarations } : {}),
    },
    seed,
    (begun) => {
      begun.simulator = decisions;
      conditions = recordConditions(begun);
    },
  );
  const usedRandom = context.draws !== drawsBefore || context.seedings !== seedingsBefore;
  story.onEvaluateCondition = null;
  story.collapseWhitespace = options.collapseWhitespace ?? true;
  story.processEscapes = options.processEscapes ?? true;
  story.keepBeatSnapshots = true;
  return { story, usedRandom, diagnostics: story.takeDeclarationDiagnostics(), conditions };
};

export interface StoryVmCreated extends VmCreated {
  readonly vm: StoryVm;
}

const storyVmOver = (
  root: ProgramRoot,
  host: Host,
  options: VmOptions,
  builtins: BuiltinValues | null,
): StoryVmCreated => {
  const context = new VmContext(host);
  const { story, usedRandom, ...declared } = constructStory(root, context, options, builtins, null, null, null);
  return { ok: true, vm: new StoryVm(story, context, options, usedRandom), ...declared };
};

export const createStoryVm = (
  root: ProgramRoot,
  host: Host,
  options: VmOptions = {},
  builtins?: ProgramRoot,
): StoryVmCreated => storyVmOver(root, host, options, builtins ? BuiltinValues.of(builtins) : null);

export const createPackedStoryVm: CreateVm = (program, host, options) => {
  const read = readPacked(() => loadProgram(program));
  if (read.ok) {
    return createStoryVm(read.root, host, options);
  }
  const { failure } = read;
  return fail(failure.kind === "wrongBase" ? { kind: "malformed", message: failure.message } : failure);
};

export class StoryVm implements Vm {
  protected _story: SurfaceStory;
  protected _attached: SurfaceStory["state"] | null = null;
  protected _busy = false;
  protected _untouched = true;
  protected _loaded: LoadedFrames | null = null;
  protected _writes: WriteTracking | null = null;
  protected _changes = false;
  protected readonly _refs = new StoryRefs();
  protected readonly _snapshots = new StorySnapshots(() =>
    this._story.history.records.map((record) => record.snapshot),
  );
  protected readonly _bridgeable = (programSnapshot: ProgramSnapshot): boolean => this._snapshots.bridgeable(programSnapshot);
  protected readonly _decisions = new DecisionScript();
  protected readonly _watches = new StoryWatches();
  protected readonly _hostFields = new Map<HostTable, HostWrite>();
  protected _agedHostTables: WeakRef<HostTable>[] = [];
  protected _agedHostFields = new WeakMap<HostTable, HostFields>();
  protected readonly _targets: RefTargets = {
    table: (id) => this.tableOf(id),
    storyFunction: (id) => this._refs.storyFunction(id),
  };

  constructor(
    story: SurfaceStory,
    protected readonly _context: VmContext,
    protected readonly _options: VmOptions,
    protected _declarationsUsedRandom: boolean,
  ) {
    this._story = story;
    story.simulator = this._decisions;
    this.attach();
  }

  get story(): SurfaceStory {
    return this._story;
  }

  programSnapshotOf(snapshot: SnapshotId): ProgramSnapshot | null {
    return this.operate(() => this._snapshots.programSnapshot(snapshot));
  }

  setProgramRoot(root: ProgramRoot): ProgramSet {
    return this.operate(() => this.replaceRoot(root));
  }

  setProgram(update: ProgramUpdate): ProgramSet | Failed<UpdateFailure> {
    return this.operate(() => {
      const previous = this._story.root;
      const read = readPacked(() => loadProgramUpdate(previous, update));
      return read.ok ? this.replaceRoot(read.root) : read;
    });
  }

  protected replaceRoot(root: ProgramRoot): ProgramSet {
    const previous = this._story;
    const declarations = previous.declarationsFor(root);
    const { story, usedRandom, ...declared } = constructStory(
      root,
      this._context,
      this._options,
      previous.builtins,
      previous,
      declarations,
      this._decisions,
    );
    this._story = story;
    this._loaded = null;
    this._untouched = declarations === null;
    this._declarationsUsedRandom = usedRandom;
    if (declarations === null) {
      this.tablesReplaced();
    } else {
      carryStoreListing(previous.root, root);
    }
    return {
      ok: true,
      declarations: declarations === null ? "rerun" : "carried",
      ...declared,
    };
  }

  sibling(host: Host, options?: VmOptions): StoryVmCreated {
    return this.operate(() => storyVmOver(this._story.root, host, options ?? this._options, this._story.builtins));
  }

  reset(seed?: number): Declared {
    return this.operate(() => {
      const story = this._story;
      story.resetSeed = seed === undefined ? this._context.freshSeed() : Math.floor(seed);
      return this.declare();
    });
  }

  reseed(seed: number): Done | Failed<ReseedFailure> {
    return this.operate(() => {
      const declined = this.reseedDeclared(Math.floor(seed));
      return declined ? fail(declined) : DONE;
    });
  }

  protected reseedDeclared(seed: number): ReseedFailure | null {
    if (!this._untouched) {
      return { kind: "touched" };
    }
    const story = this._story;
    if (story.resetSeed === seed) {
      return null;
    }
    if (this._declarationsUsedRandom) {
      return { kind: "drawn" };
    }
    story.resetSeed = seed;
    story.state.storySeed = seed;
    story.forgetStill();
    return null;
  }

  protected declare(): Declared {
    const story = this._story;
    const conditions = recordConditions(story);
    const seedingsBefore = this._context.seedings;
    const { counted } = this.script(() => story.ResetState());
    this._declarationsUsedRandom = counted.draws > 0 || this._context.seedings !== seedingsBefore;
    this.replaced();
    return { diagnostics: story.takeDeclarationDiagnostics(), conditions };
  }

  start(target: StartTarget, preset?: StartPreset): Started | Failed<StartFailure> {
    return this.operate(() => {
      const refused = this.refusedTarget(target);
      if (refused) {
        return fail(refused);
      }
      const story = this._story;
      story.CancelAsyncContinue();
      let declared: Declared = { diagnostics: [], conditions: [] };
      let skipped: Started["skipped"] = [];
      if (preset) {
        const seed = Math.floor(preset.seed);
        if (this.reseedDeclared(seed)) {
          story.resetSeed = seed;
          declared = this.declare();
        }
        skipped = applyStartPreset(story, preset);
      }
      this.place(target);
      this._loaded = null;
      this._untouched = false;
      return { ok: true, ...declared, skipped };
    });
  }

  run(options: RunOptions = {}): RunResult {
    return this.operate(() => {
      this._refs.forgetRecent();
      this._untouched = false;
      const { value: run, counted } = this.script(() => this.runStory(options));
      return { ...run, ...counted };
    });
  }

  choose(index: number): Done | Failed<ChooseFailure> {
    return this.operate(() => {
      if (this.status() !== "choosing") {
        return fail({ kind: "noMenu" });
      }
      const choices = this._story.currentChoices.length;
      if (!Number.isInteger(index) || index < 0 || index >= choices) {
        return fail({ kind: "noSuchChoice", choices });
      }
      this._story.ChooseChoiceIndex(index);
      this._untouched = false;
      return DONE;
    });
  }

  end(): void {
    this.operate(() => {
      this._story.CancelAsyncContinue();
      this._story.ResetCallstack();
      this._story.state.beatSnapshot = null;
      this._untouched = false;
    });
  }

  hasFunction(name: string): boolean {
    return this.operate(() => this._story.HasFunction(name));
  }

  call(name: string, args: readonly Value[]): Called | Failed<CallFailure> {
    return this.operate(() => {
      const refused = this.refusedCall(name);
      if (refused) {
        return fail(refused);
      }
      const evaluated = this.evaluate(name, args.map((arg) => copyIn(arg, this._context)), false);
      const record = {
        diagnostics: evaluated.diagnostics,
        conditions: evaluated.conditions,
        ...evaluated.counted,
      };
      if (evaluated.raised) {
        return fail({ kind: "raised", ...record });
      }
      return {
        ok: true,
        values: evaluated.returned.map((value) => copyReturned(value, this.namesFlow)),
        ...record,
      };
    });
  }

  standing(): Standing {
    return this.operate(() => this.standingNow());
  }

  stack(): readonly ProgramAddress[] {
    return this.operate(() => this.stackNow());
  }

  counts(): VmCounts {
    return this.operate(() => this._context.counts);
  }

  global(name: string): GlobalRead | Failed<GlobalFailure> {
    return this.operate(() => {
      const variables = this._story.state.variablesState;
      if (!variables.GlobalVariableExistsWithName(name)) {
        return fail({ kind: "unknownGlobal" });
      }
      return { ok: true, value: copyOut(this.globalValue(name)) };
    });
  }

  setGlobal(name: string, value: Value): Done | Failed<SetGlobalFailure> {
    return this.operate(() => {
      const variables = this._story.state.variablesState;
      if (!variables.GlobalVariableExistsWithName(name)) {
        return fail({ kind: "unknownGlobal" });
      }
      if (variables.constantNames.has(name)) {
        return fail({ kind: "constant" });
      }
      variables.SetGlobal(name, copyIn(value, this._context));
      this._story.forgetChoice();
      this._untouched = false;
      return DONE;
    });
  }

  setHostField(path: HostFieldPath, value: Value): Done | Failed<SetHostFieldFailure> {
    return this.operate(() => {
      const variables = this._story.state.variablesState;
      const tablePath = path.slice(0, -1);
      const table = this.hostTableAt(tablePath);
      if (table === null) {
        return fail({ kind: "unknownGlobal" });
      }
      if (!isStoryTable(table)) {
        return fail({ kind: "notTable", depth: table.depth });
      }
      const map = table.value!;
      const field = path[path.length - 1]!;
      this._story.snapshots.contentWatch?.changing(table);
      const written = value === null ? null : copyIn(value, this._context);
      this.hostWriteTo(map, tablePath).fields.set(field, written);
      writeHostField(map, field, written);
      variables.recordReactiveTableChange(map);
      return DONE;
    });
  }

  defines(): readonly Define[] {
    return this.operate(() => definesOf(this._story));
  }

  defineOf(table: GlobalPath | number): DefineOfRead | Failed<DefineOfFailure> {
    return this.operate(() => {
      if (typeof table === "number") {
        return this._refs.map(table) ? this.definedBy(this.tableOf(table)) : fail({ kind: "staleTable" });
      }
      const path = table;
      const variables = this._story.state.variablesState;
      if (!variables.GlobalVariableExistsWithName(path[0])) {
        return fail({ kind: "unknownGlobal" });
      }
      let value: InkObject | null | undefined = this.globalValue(path[0]);
      for (let depth = 1; depth < path.length; depth += 1) {
        if (!isStoryTable(value)) {
          return fail({ kind: "notTable", depth: depth - 1 });
        }
        value = heldIn(value, path[depth]!);
      }
      return this.definedBy(value);
    });
  }

  protected definedBy(value: unknown): DefineOfRead | Failed<DefineOfFailure> {
    const define = defineOfValue(value);
    return define ? { ok: true, ...define } : fail({ kind: "notDefined" });
  }

  entries(table: number): readonly TableEntry[] | null {
    return this.operate(() => {
      const map = this._refs.map(table) as Map<string, InkObject> | null;
      if (!map) {
        return null;
      }
      const entries: TableEntry[] = [];
      const known = this.tableOf(table);
      for (const [key, value] of entriesOf<InkObject>(known ? blockFields(known) : map)) {
        if (!isKeyedByReference(key)) {
          entries.push({
            key: canonicalNumber(key) ?? key,
            value: refOut(value, this._refs),
          });
        }
      }
      return entries;
    });
  }

  holdRef(ref: ValueRef): boolean {
    return this.operate(() => this._refs.hold(ref));
  }

  releaseRef(ref: ValueRef): void {
    this.operate(() => this._refs.release(ref));
  }

  capture(kind: SnapshotKind): SnapshotId {
    return this.operate(() => {
      const programSnapshot = this._story.capture(kind === "keyframe");
      return this._snapshots.own(programSnapshot, this.status() === "paused");
    });
  }

  captureBeat(kind: SnapshotKind): SnapshotId {
    return this.operate(() => {
      const story = this._story;
      const paused = story.state.beatSnapshot === null && this.status() === "paused";
      const beat = this.keepingHostFields(() => story.captureBeat(kind === "keyframe"));
      const programSnapshot =
        story.state.beatSnapshot === null && this._snapshots.knowsOtherwise(beat, paused)
          ? story.capture(kind === "keyframe")
          : beat;
      return this._snapshots.own(programSnapshot, paused);
    });
  }

  canRestore(snapshot: SnapshotId, placement?: SnapshotPlacement): boolean {
    return this.operate(() => {
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      return programSnapshot !== null && this.restorable(programSnapshot, placement);
    });
  }

  restore(snapshot: SnapshotId, placement?: SnapshotPlacement): Done | Failed<RestoreFailure> {
    return this.operate(() => {
      const story = this._story;
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      if (!programSnapshot) {
        return fail({ kind: "staleSnapshot" });
      }
      if (!this.restorable(programSnapshot, placement)) {
        return fail({ kind: "unplaced", flow: unplacedFlowOf(programSnapshot) });
      }
      story.CancelAsyncContinue();
      if (!story.restore(programSnapshot, placement !== "exact")) {
        return fail({ kind: "unplaced", flow: unplacedFlowOf(programSnapshot) });
      }
      this.restored(programSnapshot);
      this._untouched = false;
      return DONE;
    });
  }

  loadSnapshot(snapshot: SnapshotId): Done | Failed<LoadSnapshotFailure> {
    return this.operate(() => {
      const story = this._story;
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      if (!programSnapshot) {
        return fail({ kind: "staleSnapshot" });
      }
      const engine = programSnapshot.engine as Partial<SurfaceStory>;
      if (programSnapshot.afterChoice || engine.root !== story.root || !story.canRestore(programSnapshot, false)) {
        return fail({ kind: "unloadable" });
      }
      story.CancelAsyncContinue();
      if (!story.loadProgramSnapshot(programSnapshot)) {
        return fail({ kind: "unloadable" });
      }
      this._snapshots.notePaused(story.history.newest!.snapshot, this._snapshots.capturedPaused(programSnapshot));
      this.restored(programSnapshot);
      this._untouched = false;
      return DONE;
    });
  }

  releaseSnapshot(snapshot: SnapshotId): void {
    this.operate(() => {
      this._snapshots.release(snapshot);
      this._story.snapshots.contentWatch = null;
    }, false);
  }

  snapshotNeeds(snapshot: SnapshotId): readonly SnapshotId[] | null {
    return this.operate(() => this._snapshots.needs(snapshot));
  }

  snapshotsSize(snapshots: readonly SnapshotId[], within?: number): number | null {
    return this.operate(() => {
      if (within === undefined) {
        return this.tallied(new SnapshotTally(this._story.snapshots), snapshots);
      }
      const watched = this._story.snapshots;
      const last = watched.contentWatch;
      if (last instanceof SnapshotTally && last.isStartOf(snapshots)) {
        const atMost = this.tallied(last, snapshots);
        if (atMost !== null && atMost <= within) {
          return atMost;
        }
      }
      const tally = new SnapshotTally(watched);
      const size = this.tallied(tally, snapshots);
      watched.contentWatch = size !== null && this._story.reportsWrites ? tally : null;
      return size;
    });
  }

  protected tallied(tally: SnapshotTally, snapshots: readonly SnapshotId[]): number | null {
    tally.settle();
    for (const id of snapshots.slice(tally.count)) {
      const programSnapshot = this._snapshots.programSnapshot(id);
      if (!programSnapshot) {
        return null;
      }
      tally.add(id, programSnapshot);
    }
    return tally.bytes;
  }

  history(): readonly BeatRecord[] {
    return this.operate(() =>
      this._story.history.records.map((record) => ({
        snapshot: this._snapshots.idOf(record.snapshot),
        waited: (record.flags & BEAT_WAITED) !== 0,
        rewindFloor: (record.flags & BEAT_REWIND_FLOOR) !== 0,
        decisionsFixed: (record.flags & BEAT_DECISIONS_FIXED) !== 0,
        decisions: [...record.decisions],
      })),
    );
  }

  toSave(gameVersion: string): Saved | Failed<SaveWriteFailure> {
    return this.operate(() => {
      const story = this._story;
      const status = this.status();
      if ((status === "paused" || status === "choosing") && story.state.beatSnapshot === null) {
        return fail({ kind: "noBeatStart" });
      }
      let cells: ReadonlyMap<VariablePointerValue, number> = new Map();
      story.state.cellsWritten = (written) => {
        cells = new Map(written);
      };
      try {
        const save = this.keepingHostFields(() => story.toSave(gameVersion));
        return { ok: true, save, watched: this._watches.captured(cells) };
      } finally {
        story.state.cellsWritten = null;
      }
    });
  }

  toSaveAt(
    snapshot: SnapshotId,
    gameVersion: string,
    history: SaveHistory,
  ): SavedAt | Failed<SaveAtFailure> {
    return this.operate(() => {
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      if (!programSnapshot) {
        return fail({ kind: "staleSnapshot" });
      }
      const save = this.savableAt(programSnapshot)
        ? this.keepingHostFields(() =>
            this._story.saveOfSnapshot(programSnapshot, gameVersion, history === "history", history === "reached"),
          )
        : null;
      return save === null ? fail({ kind: "unrestorable" }) : { ok: true, save };
    });
  }

  canSaveAt(snapshot: SnapshotId): boolean {
    return this.operate(() => {
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      return programSnapshot !== null && this.savableAt(programSnapshot);
    });
  }

  parseSave(save: string): SaveParsed | Failed<SaveReadFailure> {
    return this.operate(() => saveHeaderOf(save));
  }

  checkSave(save: string): Done | Failed<SaveFailure> {
    return this.operate(() => {
      const header = saveHeaderOf(save);
      if (!header.ok) {
        return header;
      }
      try {
        this.keepingHostFields(() => this._story.checkLoad(save));
        return DONE;
      } catch (error) {
        return fail(refusalOf(error));
      }
    });
  }

  loadSave(save: string, options: LoadOptions = {}): SaveLoaded | Failed<SaveFailure> {
    return this.operate(() => {
      const header = saveHeaderOf(save);
      if (!header.ok) {
        return header;
      }
      const story = this._story;
      try {
        this.keepingHostFields(() => story.checkLoad(save));
      } catch (error) {
        return fail(refusalOf(error));
      }
      let cells: ReadonlyMap<number, VariablePointerValue> | null = null;
      let chose: MenuTaken | null = null;
      story.state.cellsRead = (read) => {
        cells = new Map(read);
      };
      story.onMakeChoice = (choice) => {
        const choices = this.choices();
        const index = story.currentChoices.indexOf(choice);
        chose = { ...this.menu(choices), index };
      };
      try {
        this.script(() => this.keepingHostFields(() => story.loadSave(save), true));
      } finally {
        story.state.cellsRead = null;
        story.onMakeChoice = null;
      }
      this.tablesReplaced();
      this._untouched = false;
      this._watches.followLoaded(options.watched ?? [], cells, story);
      const report = story.loadedSaveReport!;
      return {
        ok: true,
        report: { header: header.header, ...report, warnings: [...report.warnings] },
        chose,
        diagnostics: story.takeDiagnostics(),
      };
    });
  }

  saveValues(): SaveValues {
    return this.operate(() => saveValuesOf(this._story, this._loaded));
  }

  applySaveValues(changes: readonly SaveValue[]): ValuesApplied {
    return this.operate(() => {
      const applied = applySaveValuesTo(this._story, changes, this._loaded);
      if (applied.skipped.length < changes.length) {
        this._story.forgetStill();
        this._story.forgetChoice();
        this._untouched = false;
      }
      return applied;
    });
  }

  loadSaveValues(save: string): Done | Failed<SaveReadFailure> {
    return this.operate(() => {
      const header = saveHeaderOf(save);
      if (!header.ok) {
        return header;
      }
      const story = this._story;
      let frames: ReturnType<SurfaceStory["loadSaveValues"]>;
      try {
        frames = this.keepingHostFields(() => story.loadSaveValues(save), true);
      } catch (error) {
        const failure = refusalOf(error);
        return fail(
          failure.kind === "unplaced" ? { kind: "unreadable", message: failure.message } : failure,
        );
      }
      story.CancelAsyncContinue();
      story.state.ForceEnd();
      this.tablesReplaced();
      this._loaded = { frames, edits: [] };
      this._untouched = false;
      return DONE;
    });
  }

  savedKey(key: string): string | null {
    return this.operate(() => savedKeyOf(this._story, key));
  }

  placeSavedKey(key: string): string | null {
    return this.operate(() => placedKeyOf(this._story, key));
  }

  savedInstruction(address: ProgramAddress): string | null {
    return this.operate(() => durableAddress(this._story.root, address) ?? null);
  }

  placeSavedInstruction(saved: string): ProgramAddress | null {
    return this.operate(() => readSavedForm(() => placeDurableAddress(this._story.root, saved)));
  }

  placedInstructions(addresses: readonly ProgramAddress[]): ProgramAddress[] {
    return this.operate(() => placedAddresses(this._story.root, addresses));
  }

  savedStatement(address: ProgramAddress): string | null {
    return this.operate(() => statementSave(this._story.root, address) ?? null);
  }

  placeSavedStatement(saved: string): ProgramAddress | null {
    return this.operate(() => readSavedForm(() => placeStatement(this._story.root, saved)));
  }

  setWatches(watches: readonly Watch[]): void {
    this.operate(() => {
      this._watches.set(watches, this._story);
      this.syncWriteWatch();
    });
  }

  threads(): readonly ThreadInfo[] {
    return this.operate(() => threadsOf(this._story));
  }

  frames(thread: number): readonly Frame[] | null {
    return this.operate(() => framesOf(this._story, thread));
  }

  variables(scope: VariableScope): readonly Variable[] | null {
    return this.operate(() => variablesOf(this._story, scope, this._refs));
  }

  functionName(fn: number): string | null {
    return this.operate(() => {
      const target = this._refs.storyFunction(fn);
      const closure = target instanceof ObjectValue;
      const runs = closure ? target.value?.get("__closure_fn") : target;
      if (runs instanceof SymbolValue) {
        if (!this._story.NamesSymbol(runs.ref)) {
          return null;
        }
        if (this._story.HasGeneratedName(runs.ref)) {
          return null;
        }
        const label = this._story.FunctionLabel(runs.ref);
        if (this.namesFunction(runs)) {
          return label;
        }
        return closure ? null : `-> ${label}`;
      }
      return target ? stdLibMarkerName(target) : null;
    });
  }

  setVariable(
    scope: VariableScope,
    name: string,
    value: Literal,
  ): Done | Failed<SetVariableFailure> {
    return this.operate(() => {
      const set = setVariableIn(this._story, scope, name, value);
      if (set.ok) {
        this._story.forgetStill();
        this._story.forgetChoice();
        this._untouched = false;
      }
      return set;
    });
  }

  setEntry(table: number, key: string | number, value: Literal): Done | Failed<SetEntryFailure> {
    return this.operate(() => {
      const target = this.tableOf(table);
      if (!target) {
        return fail({ kind: "staleTable" });
      }
      if (target.isFrozen) {
        return fail({ kind: "frozen" });
      }
      if (typeof key === "number" && Number.isNaN(key)) {
        return fail({ kind: "nanKey" });
      }
      const variables = this._story.state.variablesState;
      const map = target.value!;
      const written = valueOfLiteral(value, this._context, this._story);
      variables.WriteBarrier(target);
      if (written instanceof NullValue) {
        map.delete(keyText(key));
      } else {
        map.set(keyText(key), written);
      }
      this._story.forgetChoice();
      this._untouched = false;
      return DONE;
    });
  }

  setDecisions(verdicts: readonly Verdict[]): void {
    this.operate(() => this._decisions.set(verdicts));
  }

  extendDecisions(verdicts: readonly Verdict[]): void {
    this.operate(() => this._decisions.extend(verdicts));
  }

  decisionCursors(): DecisionCursors {
    return this.operate(() => this._decisions.cursors());
  }

  snapshotDigest(snapshot: SnapshotId, options: DigestOptions = {}): string | null {
    return this.operate(() => {
      const programSnapshot = this._snapshots.programSnapshot(snapshot);
      if (!programSnapshot) {
        return null;
      }
      const digest = programSnapshotDigest(
        programSnapshot,
        options.counts === "ahead" ? countsReadAhead(this._story.root, programSnapshot, options.within) : undefined,
      );
      return this._snapshots.capturedPaused(programSnapshot) ? `${digest}:paused` : digest;
    });
  }

  trackWrites(tracking: Tracking): void {
    this.operate(() => {
      const state = this._story.state;
      const variables = state.variablesState;
      if (tracking === "off") {
        this.stopWriteTracking();
        return;
      }
      if (this._writes) {
        return;
      }
      variables.TakeWrites();
      variables.trackWrites = true;
      state.visitLog = [];
      this._writes = {
        globals: new Set(),
        calls: this._story.callsMade,
        random: this.randomState(),
      };
      this.syncWriteWatch();
    });
  }

  takeWriteSummary(): WriteSummary {
    return this.operate(() => {
      const tracking = this._writes;
      if (!tracking) {
        return { globals: [], tables: [], captures: 0, visits: [], calls: 0, random: false };
      }
      const story = this._story;
      const state = story.state;
      const writes = state.variablesState.TakeWrites();
      const visits = state.visitLog ?? [];
      state.visitLog = [];
      const random = this.randomState();
      const summary: WriteSummary = {
        globals: [...tracking.globals],
        tables: [...writes.tables].map((table) => this._refs.tableId(table)),
        captures: writes.cells.size,
        visits,
        calls: story.callsMade - tracking.calls,
        random: random !== tracking.random,
      };
      tracking.globals.clear();
      tracking.calls = story.callsMade;
      tracking.random = random;
      return summary;
    });
  }

  trackChanges(tracking: Tracking): void {
    this.operate(() => {
      const variables = this._story.state.variablesState;
      this._changes = tracking === "on";
      variables.reactiveDepsEnabled = this._changes;
      if (!this._changes) {
        variables.takeReactiveChanges();
      }
    });
  }

  callTracked(
    name: string,
    args: readonly Argument[],
    { trapped = false }: TrackedCallOptions = {},
  ): TrackedCall | Failed<TrackedCallFailure> {
    return this.operate(() => {
      const refused = this.refusedCall(name, trapped);
      if (refused) {
        return fail(refused);
      }
      const values: InkObject[] = [];
      for (let index = 0; index < args.length; index += 1) {
        const value = argumentIn(args[index]!, this._targets, this._context);
        if (!value) {
          return fail({ kind: "staleArgument", index });
        }
        values.push(value);
      }
      const evaluated = this.evaluate(name, values, true, trapped);
      const record = {
        diagnostics: evaluated.diagnostics,
        conditions: evaluated.conditions,
        reads: evaluated.reads,
        ...evaluated.counted,
      };
      if (evaluated.raised) {
        return fail({ kind: "raised", ...record });
      }
      return {
        ok: true,
        values: evaluated.returned.map((value) => refReturned(value, this._refs, this.namesFlow)),
        ...record,
      };
    });
  }

  textTracked(value: Argument): TrackedText | Failed<TrackedTextFailure> {
    return this.operate(() => {
      if (value.kind === "value" && (value.value === null || typeof value.value !== "object")) {
        return {
          ok: true,
          text: luauToString(this._story, value.value),
          diagnostics: [],
          conditions: [],
          reads: { globals: [], tables: [] },
          draws: 0,
          ambientReads: 0,
        };
      }
      if (!this._story.asyncContinueComplete) {
        return fail({ kind: "paused" });
      }
      const converted = argumentIn(value, this._targets, this._context);
      if (!converted) {
        return fail({ kind: "staleArgument", index: 0 });
      }
      const story = this._story;
      let text = "";
      const evaluated = this.evaluateWith(() => {
        try {
          text = luauToString(story, converted, false);
        } catch (error) {
          if (!(error instanceof StoryException)) {
            throw error;
          }
          story.AddError(error.message, false, error.useEndLineNumber, error.raisedAddress);
        }
      }, true);
      const record = {
        diagnostics: evaluated.diagnostics,
        conditions: evaluated.conditions,
        reads: evaluated.reads,
        ...evaluated.counted,
      };
      if (evaluated.raised) {
        return fail({ kind: "raised", ...record });
      }
      return { ok: true, text, ...record };
    });
  }

  takeChanges(): Deps {
    return this.operate(() => this.depsOf(this._story.state.variablesState.takeReactiveChanges()));
  }

  restoreChanges(changes: Deps): void {
    this.operate(() => {
      const tables = new Set<object>();
      for (const id of changes.tables) {
        const map = this._refs.map(id);
        if (map) {
          tables.add(map);
        }
      }
      this._story.state.variablesState.restoreReactiveChanges({
        globals: new Set(changes.globals),
        tables,
      });
    });
  }

  protected readonly namesFlow = (value: SymbolValue): boolean =>
    this._story.NamesSymbol(value.ref) && !this.namesFunction(value);

  protected readonly namesFunction = (value: SymbolValue): boolean =>
    this._story.FunctionTargetOf(value) !== null;

  protected operate<T>(work: () => T, settleReleases = true): T {
    if (this._busy) {
      throw new Error("A host function called the story VM that is calling it, and a VM is not re-entrant.");
    }
    this._busy = true;
    const story = this._story;
    const onError = story.onError;
    const onEvaluateCondition = story.onEvaluateCondition;
    story.onError = null;
    story.onEvaluateCondition = null;
    try {
      this.attach();
      if (settleReleases) {
        this._snapshots.settle();
      }
      return work();
    } finally {
      story.onError = onError;
      story.onEvaluateCondition = onEvaluateCondition;
      this.attach();
      this._snapshots.noteHistory();
      this.ageHostFields();
      this._busy = false;
    }
  }

  protected script<T>(work: () => T): { value: T; counted: VmCounts } {
    return countedWhile(this._context, work);
  }

  protected attach(): void {
    this._story.snapshots.bridgeable = this._bridgeable;
    const state = this._story.state;
    if (state === this._attached) {
      return;
    }
    this._attached = state;
    const variables = state.variablesState;
    variables.reactiveDepsEnabled = this._changes;
    variables.trackWrites = false;
    state.visitLog = null;
    this._writes = null;
    this.syncWriteWatch();
  }

  protected syncWriteWatch(): void {
    this._story.state.variablesState.writeWatch =
      this._watches.size > 0 || this._writes !== null ? this.noteWrite : null;
  }

  protected readonly noteWrite = (binding: VariableBinding, name: string): void => {
    this._watches.noteWrite(binding, name);
    if (binding === null) {
      this._writes?.globals.add(name);
    }
  };

  protected replaced(): void {
    this.attach();
    this.tablesReplaced();
    this._snapshots.ageUnneeded();
    this._untouched = true;
  }

  protected keepingHostFields<T>(work: () => T, onlyOnFailure = false): T {
    const live: [HostTable, string, AbstractValue | null][] = [];
    for (const [map, fields] of this.hostFields()) {
      for (const field of fields.keys()) {
        live.push([map, field, map.get(field) ?? null]);
      }
    }
    let succeeded = false;
    try {
      const result = work();
      succeeded = true;
      return result;
    } finally {
      if (!succeeded || !onlyOnFailure) {
        for (const [map, field, value] of live) {
          writeHostField(map, field, value);
        }
      }
    }
  }

  protected hostWriteTo(map: HostTable, path: readonly string[]): HostWrite {
    const known = this._hostFields.get(map);
    if (known) {
      return known;
    }
    const fields = this._agedHostFields.get(map) ?? new Map();
    if (this._agedHostFields.delete(map)) {
      this._agedHostTables = this._agedHostTables.filter((ref) => ref.deref() !== map);
    }
    const write = { path, fields };
    this._hostFields.set(map, write);
    return write;
  }

  protected hostTableAt(path: readonly string[]): ObjectValue | { readonly depth: number } | null {
    if (!this._story.state.variablesState.GlobalVariableExistsWithName(path[0]!)) {
      return null;
    }
    let table: InkObject | null | undefined = this.globalValue(path[0]!);
    for (let depth = 0; depth < path.length; depth += 1) {
      if (!isStoryTable(table)) {
        return { depth };
      }
      if (depth < path.length - 1) {
        table = heldIn(table, path[depth + 1]!);
      }
    }
    return table as ObjectValue;
  }

  protected ageHostFields(): void {
    let aged = false;
    for (const [map, write] of this._hostFields) {
      const table = this.hostTableAt(write.path);
      if (!isStoryTable(table) || table.value !== map) {
        this._hostFields.delete(map);
        this._agedHostFields.set(map, write.fields);
        this._agedHostTables.push(new WeakRef(map));
        aged = true;
      }
    }
    if (aged) {
      this._agedHostTables = this._agedHostTables.filter((ref) => ref.deref() !== undefined);
    }
  }

  protected hostFields(): [HostTable, HostFields][] {
    const live: [HostTable, HostFields][] = [];
    for (const [map, write] of this._hostFields) {
      live.push([map, write.fields]);
    }
    const aged: WeakRef<HostTable>[] = [];
    for (const ref of this._agedHostTables) {
      const map = ref.deref();
      const fields = map && this._agedHostFields.get(map);
      if (map && fields) {
        live.push([map, fields]);
        aged.push(ref);
      }
    }
    this._agedHostTables = aged;
    return live;
  }

  protected tablesReplaced(): void {
    this._refs.invalidate();
    this._hostFields.clear();
    this._agedHostTables = [];
    this._agedHostFields = new WeakMap();
    this._loaded = null;
  }

  protected restored(programSnapshot: ProgramSnapshot): void {
    if (this._snapshots.capturedPaused(programSnapshot)) {
      this._story.resumeLine();
    }
    for (const [map, fields] of this.hostFields()) {
      for (const [field, value] of fields) {
        writeHostField(map, field, value);
      }
    }
    this._loaded = null;
  }

  protected stopWriteTracking(): void {
    const state = this._story.state;
    state.variablesState.TakeWrites();
    state.variablesState.trackWrites = false;
    state.visitLog = null;
    this._writes = null;
    this.syncWriteWatch();
  }

  protected randomState(): string {
    const state = this._story.state;
    return `${state.storySeed}:${state.previousRandom}`;
  }

  protected status(): Standing["status"] {
    const story = this._story;
    const state = story.state;
    if (!state.canContinue) {
      return state.generatedChoices.length > 0 ? "choosing" : "stopped";
    }
    return story.asyncContinueComplete ? "ready" : "paused";
  }

  protected at(): ProgramAddress | null {
    const status = this.status();
    const position = this._story.state.position;
    if (!position || status === "stopped" || status === "choosing") {
      return null;
    }
    const chunks = position.sequence.arrays.chunks;
    let entry = position.entry;
    let offset = position.offset;
    while (entry < chunks.length && offset >= codeWords(chunks[entry]!)) {
      entry += 1;
      offset = 0;
    }
    return entry < chunks.length ? addressOf(chunkId(chunks[entry]!), offset) : null;
  }

  protected stackNow(): ProgramAddress[] {
    const addresses: ProgramAddress[] = this._story.state.resumeAddresses();
    const at = this.at();
    if (at !== null) {
      addresses.push(at);
    }
    return addresses;
  }

  protected standingNow(): Standing {
    const state = this._story.state;
    const position = state.position;
    const before =
      position && position.offset === 0 && position.entry > 0
        ? position.sequence.arrays.chunks[position.entry - 1]
        : undefined;
    return {
      status: this.status(),
      untouched: this._untouched,
      at: this.at(),
      previous: state.previousAddress >= 0 ? state.previousAddress : null,
      restsAfter: before ? addressOf(chunkId(before), 0) : null,
      callDepth: state.callstackDepth,
    };
  }

  protected refusedTarget(target: StartTarget): StartFailure | null {
    const root = this._story.root;
    if (target.kind === "flow") {
      const symbol = root.table.symbolIds.get(target.name);
      const kind = symbol === undefined ? UNDEFINED_KIND : root.kindOf(symbol);
      const placed =
        symbol !== undefined &&
        kind !== UNDEFINED_KIND &&
        kind !== SymbolKind.Alternator &&
        root.place(symbol) !== undefined;
      return placed ? null : { kind: "unknownFlow", name: target.name };
    }
    if (target.kind === "address") {
      const address = target.address;
      const at = Number.isInteger(address) ? root.position(chunkOfAddress(address)) : undefined;
      const chunk = at?.sequence.arrays.chunks[at.entry];
      const offset = offsetOfAddress(address);
      return chunk && (isInstructionOffset(chunk, offset) || (offset === 0 && codeWords(chunk) === 0))
        ? null
        : { kind: "unknownAddress", address };
    }
    return null;
  }

  protected place(target: StartTarget): void {
    const story = this._story;
    if (target.kind === "beginning") {
      story.ChooseStart();
      return;
    }
    if (target.kind === "flow") {
      story.ChoosePathString(target.name, true, (target.args ?? []).map((arg) => valueOfLiteral(arg, this._context, story)));
      return;
    }
    const args = (target.args ?? []).map((arg) => valueOfLiteral(arg, this._context, story));
    story.ChooseAddress(target.address, true, args);
    const root = story.root;
    const flow = root.flowAt(target.address);
    if (target.args && flow && flow.flow >= 0) {
      bindStartArguments(story, root.table.symbols[flow.flow]!, target.args);
    }
  }

  protected refusedCall(name: string, trapped = false): { kind: "unknownFunction" } | { kind: "paused" } | null {
    if (!(trapped ? this._story.isFunction(name) : this._story.HasFunction(name))) {
      return { kind: "unknownFunction" };
    }
    return this._story.asyncContinueComplete ? null : { kind: "paused" };
  }

  protected evaluate(
    name: string,
    args: InkObject[],
    tracked: boolean,
    trapped = false,
  ): {
    returned: InkObject[];
    raised: boolean;
    diagnostics: Diagnostic[];
    conditions: ConditionTaken[];
    reads: Deps;
    counted: VmCounts;
  } {
    const story = this._story;
    let returned: InkObject[] | null = [];
    const evaluated = this.evaluateWith(() => {
      if (trapped) {
        returned = story.evaluateTrapped(name, args);
        return;
      }
      story.EvaluateFunction(name, args);
      returned = story.takeReturned();
    }, tracked);
    return { ...evaluated, returned: returned ?? [], raised: evaluated.raised || returned === null };
  }

  protected evaluateWith(
    work: () => void,
    tracked: boolean,
  ): {
    raised: boolean;
    diagnostics: Diagnostic[];
    conditions: ConditionTaken[];
    reads: Deps;
    counted: VmCounts;
  } {
    const story = this._story;
    const variables = story.state.variablesState;
    const conditions = recordConditions(this._story);
    const reading = tracked && this._changes;
    this._refs.forgetRecent();
    this._untouched = false;
    if (reading) {
      variables.beginReactiveRead();
    }
    let thrown: unknown = null;
    let counted: VmCounts = { draws: 0, ambientReads: 0 };
    try {
      counted = this.script(() => {
        try {
          story.betweenInstructions(work);
        } catch (error) {
          thrown = error;
        }
      }).counted;
    } finally {
      story.onEvaluateCondition = null;
    }
    const reads = reading ? this.depsOf(variables.endReactiveRead()) : { globals: [], tables: [] };
    const diagnostics = story.takeDiagnostics();
    const raised = diagnostics.some((diagnostic) => diagnostic.severity === "error");
    if (thrown !== null && !raised) {
      throw thrown;
    }
    if (raised) {
      story.state.generatedChoices.length = 0;
    }
    return { raised, diagnostics, conditions, reads, counted };
  }


  protected depsOf(read: { globals: Set<string>; tables: Set<object> }): Deps {
    return {
      globals: [...read.globals],
      tables: [...read.tables].map((map) => this._refs.mapId(map as TableMap)),
    };
  }

  protected globalValue(name: string): InkObject | null {
    const variables = this._story.state.variablesState;
    const value = variables.GetGlobalVariableValue(name);
    return value instanceof VariablePointerValue ? variables.ValueAtVariablePointer(value) : value;
  }

  protected tableOf(id: number): ObjectValue | null {
    const known = this._refs.table(id);
    if (known) {
      return known;
    }
    const map = this._refs.map(id);
    const found = map ? this.findTable(map) : null;
    if (found) {
      this._refs.knowTable(found);
    }
    return found;
  }

  protected findTable(map: TableMap): ObjectValue | null {
    const state = this._story.state;
    const pending: unknown[] = [...state.variablesState.globalEntries.values()];
    for (const thread of state.callStack._threads) {
      for (const element of thread.callstack) {
        for (const scope of element.temporaryScopes) {
          for (const bound of scope.values()) {
            pending.push(bound);
          }
        }
      }
    }
    const seen = new Set<unknown>();
    while (pending.length > 0) {
      const value = pending.pop();
      if (seen.has(value)) {
        continue;
      }
      seen.add(value);
      if (value instanceof VariablePointerValue && value.isClosed) {
        pending.push(value.closedValue);
      } else if (value instanceof ObjectValue && value.value) {
        if (value.value === map) {
          return value;
        }
        for (const entry of value.value.values()) {
          pending.push(entry);
        }
        if (value.metatable) {
          pending.push(value.metatable);
        }
      }
    }
    return null;
  }

  protected restorable(programSnapshot: ProgramSnapshot, placement: SnapshotPlacement | undefined): boolean {
    return programSnapshot.snapshots === this._story.snapshots && this._story.canRestore(programSnapshot, placement !== "exact");
  }

  protected savableAt(programSnapshot: ProgramSnapshot): boolean {
    return this.restorable(programSnapshot.afterChoice?.menu ?? programSnapshot, "translated");
  }

  protected beat(): Beat {
    const state = this._story.state;
    return {
      parts: copyParts(state.currentParts),
      tags: [...state.currentTags],
      display: state.currentDisplayInstructions.map((table) => copyOut(table)),
    };
  }

  protected shownBeat(): Beat | null {
    const beat = this.beat();
    return beat.parts.length > 0 || beat.display.length > 0 || beat.tags.length > 0 ? beat : null;
  }

  protected choices(): Choice[] {
    return this._story.currentChoices.map((choice, index) => ({
      index,
      address: Number(choice.sourcePath),
      parts: copyParts(choice.parts),
      tags: [...(choice.tags ?? [])],
    }));
  }

  protected menuSite(): ProgramAddress {
    const story = this._story;
    return story.state.previousAddress >= 0 ? story.state.previousAddress : TOP_LEVEL_START;
  }

  protected menu(choices: readonly Choice[]): Omit<MenuTaken, "index"> {
    return { site: this.menuSite(), caption: this.shownBeat(), choices };
  }

  protected menuStop(): Stop {
    const menu = this.menu(this.choices());
    const chosen = this._decisions.takeChoice(menu.site);
    const index = chosen === null ? -1 : menu.choices.findIndex((choice) => choice.address === chosen);
    if (index >= 0) {
      this._story.ChooseChoiceIndex(index);
      return { kind: "chose", ...menu, index };
    }
    return { kind: "choices", ...menu };
  }

  protected endedStop(): Stop {
    const story = this._story;
    const ending = story.ending;
    const previous = story.state.previousAddress;
    return {
      kind: "ended",
      ending,
      last: this.shownBeat(),
      address:
        ending === "fin"
          ? story.endedAt
          : ending === "out"
            ? (story.tunnelEndedAt ?? (previous >= 0 ? previous : null))
            : null,
      tunnelReturn: story.tunnelEndedAt !== null,
    };
  }

  protected decisionStop(site: ProgramAddress): Stop {
    const story = this._story;
    return {
      kind: "decision",
      site,
      value: story.pausedConditionValue,
      raised: story.state.generatedChoices.map((choice) => Number(choice.sourcePath)),
    };
  }

  protected leftScene(within: string): string | null {
    const story = this._story;
    const root = story.root;
    const position = story.state.position;
    if (!position) {
      return null;
    }
    const scene = root.sceneOf(position.sequence);
    if (scene === undefined || scene === within) {
      return null;
    }
    let flow = position.sequence;
    while (flow.owner >= 0) {
      const owner = root.position(flow.owner)?.sequence;
      if (!owner) {
        break;
      }
      flow = owner;
    }
    if (flow.kind === SymbolKind.Function) {
      return null;
    }
    const stack = this.stackNow();
    return stack.some((address) => root.sceneAt(address) === within) ? null : scene;
  }

  protected runStory(options: RunOptions): Omit<RunResult, "draws" | "ambientReads"> {
    const story = this._story;
    const state = story.state;
    const stepLimit = wholeAtLeast(options.steps, 1);
    const depthLimit = wholeAtLeast(options.callDepth, 1);
    const callbackSteps =
      options.callbackSteps === undefined ? null : Math.max(0, Math.floor(options.callbackSteps));
    const breakpoints = new Set(options.breakpoints ?? []);
    const checkWatches = options.watches === "check" && this._watches.size > 0;
    const stopAtBeats = options.stopAtBeats ?? true;
    const executed: ProgramAddress[] = [];
    const instructionStarts = { executed: [] as number[], diagnostics: [] as number[] };
    const beatAddresses: ProgramAddress[] = [];
    const stepLog: ProgramAddress[] = [];
    const extra: Diagnostic[] = [];
    const conditions = recordConditions(this._story);
    let breaks: Break[] = [];
    story.keepBeatSnapshots = (options.history ?? "record") === "record";
    story.endsTunnelAtBase = options.tunnelAtBase === "end";
    story.tunnelEndedAt = null;
    story.pauseBeforeEvaluatingConditions = options.decisions === "pause";
    story.executedLog = breakpoints.size > 0 || options.recordExecuted ? stepLog : null;
    story.beatLog = options.recordBeatAddresses ? beatAddresses : null;
    const firstStep = story.stepCount;
    let stop: Stop | null = null;
    try {
      const status = this.status();
      if (status === "stopped") {
        stop = { kind: "ended", ending: null, last: null, address: null, tunnelReturn: false };
      } else if (status === "choosing") {
        stop = this.menuStop();
      } else if (checkWatches) {
        this._watches.locate(story);
      }
      while (!stop) {
        if (options.within !== undefined) {
          const scene = this.leftScene(options.within);
          if (scene !== null) {
            if (story.asyncContinueComplete) {
              story.beginLine();
            }
            stop = { kind: "left", scene };
            break;
          }
        }
        const stepBefore = story.stepCount;
        const diagnosticsBefore = options.recordExecuted ? story.diagnosticsWaiting : 0;
        stepLog.length = 0;
        breaks = [];
        story.stepLimit = callbackSteps === null ? null : stepBefore + 1 + callbackSteps;
        try {
          story.ContinueAsync();
        } catch (error) {
          if (!(error instanceof StepLimitExceeded)) {
            throw error;
          }
          extra.push(this.overrun(callbackSteps!));
        } finally {
          story.stepLimit = null;
        }
        if (story.pausedBeforeCondition !== null && story.stepCount === stepBefore) {
          stop = this.decisionStop(story.pausedBeforeCondition);
          break;
        }
        if (options.recordExecuted) {
          instructionStarts.executed.push(executed.length);
          instructionStarts.diagnostics.push(diagnosticsBefore);
          for (const address of stepLog) {
            executed.push(address);
          }
        }
        for (const address of stepLog) {
          if (breakpoints.has(address)) {
            breaks.push({ kind: "address", address });
          }
        }
        if (checkWatches) {
          for (const watch of this._watches.hits(story)) {
            breaks.push({ kind: "write", watch });
          }
        }
        if (!state.canContinue) {
          stop = state.generatedChoices.length > 0 ? this.menuStop() : this.endedStop();
        } else if (story.asyncContinueComplete && stopAtBeats) {
          stop = { kind: "beat", beat: this.beat() };
        } else if (breaks.length > 0) {
          stop = { kind: "breakpoint" };
        } else if (state.callstackDepth > depthLimit) {
          stop = { kind: "depthLimit" };
        } else if (story.stepCount - firstStep >= stepLimit) {
          stop = { kind: "stepLimit" };
        }
      }
    } finally {
      story.keepBeatSnapshots = true;
      story.endsTunnelAtBase = false;
      story.pauseBeforeEvaluatingConditions = false;
      story.executedLog = null;
      story.beatLog = null;
      story.onEvaluateCondition = null;
    }
    return {
      stop,
      standing: this.standingNow(),
      steps: story.stepCount - firstStep,
      diagnostics: [...story.takeDiagnostics(), ...extra],
      breaks,
      conditions,
      executed,
      instructionStarts,
      beatAddresses,
    };
  }

  protected overrun(callbackSteps: number): Diagnostic {
    const story = this._story;
    const previous = story.state.previousAddress;
    story.CancelAsyncContinue();
    story.state.ForceEnd();
    story.ending = "error";
    return {
      severity: "error",
      message: `A library function ran more than ${callbackSteps} instructions of the script it called back.`,
      address: previous >= 0 ? previous : null,
    };
  }
}
