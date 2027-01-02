import { TOP_LEVEL_START, type ProgramAddress } from "../compiler/types/programAddress";
import type { CompiledDirective, CompiledTag } from "../vm/StoryPart";
import type {
  Argument,
  Beat,
  BeatRecord,
  Break,
  CallFailure,
  CallRecord,
  Called,
  Choice,
  ConditionTaken,
  DecisionCursors,
  DeclarationDiagnostic,
  Declared,
  DefineOfFailure,
  DefineOfRead,
  Deps,
  Diagnostic,
  Done,
  Ending,
  Failed,
  Frame,
  FrameLink,
  Literal,
  LiteralEntry,
  LoadReport,
  LoadSnapshotFailure,
  Menu,
  MenuTaken,
  ProgramFailure,
  ProgramSet,
  ReseedFailure,
  RestoreFailure,
  RunOptions,
  RunResult,
  SaveAtFailure,
  SaveFailure,
  SaveHeader,
  SaveHistory,
  SaveLoaded,
  SaveParsed,
  SaveReadFailure,
  SaveValue,
  SaveValues,
  SaveWriteFailure,
  Saved,
  SavedAt,
  SavedFrame,
  SavedLocal,
  Scalar,
  SetEntryFailure,
  SetGlobalFailure,
  SetVariableFailure,
  SkippedValue,
  SnapshotId,
  Standing,
  StartFailure,
  StartPreset,
  StartTarget,
  Started,
  Stop,
  StoryPart,
  TableId,
  ThreadInfo,
  TrackedCall,
  TrackedCallFailure,
  TrackedCallRaised,
  TrackedText,
  TrackedTextFailure,
  UpdateFailure,
  Value,
  ValueRef,
  Variable,
  VariableScope,
  Verdict,
  VmOptions,
  Watch,
  WatchedCapture,
  WriteSummary,
} from "../vm";

const STATUSES: readonly (Standing["status"] | undefined)[] = ["stopped", "ready", "paused", "choosing"];

const ENDINGS: readonly (Ending | null | undefined)[] = [null, "fin", "out", "error"];

const STOP_BEAT = 0;
const STOP_CHOICES = 1;
const STOP_CHOSE = 2;
const STOP_ENDED = 3;
const STOP_STEP_LIMIT = 4;
const STOP_DEPTH_LIMIT = 5;
const STOP_BREAKPOINT = 6;
const STOP_DECISION = 7;
const STOP_LEFT = 8;

const PART_TEXT = 0;
const PART_RAW = 1;
const PART_TAG = 2;
const PART_DIRECTIVE = 3;

const VALUE_NIL = 0;
const VALUE_FALSE = 1;
const VALUE_TRUE = 2;
const VALUE_NUMBER = 3;
const VALUE_STRING = 4;
const VALUE_LIST = 5;
const VALUE_MAP = 6;

const FAILURE_MALFORMED = 0;
const FAILURE_UNKNOWN_FUNCTION = 1;
const FAILURE_WRONG_BASE = 2;

const MOST_NESTED = 64;

const START_UNKNOWN_FLOW = 0;
const START_UNKNOWN_ADDRESS = 1;

const RESTORE_STALE = 0;
const RESTORE_UNPLACED = 1;

const LOAD_FAILURES: readonly (LoadSnapshotFailure["kind"] | undefined)[] = ["staleSnapshot", "unloadable"];

const SAVE_FAILURES: readonly (SaveWriteFailure["kind"] | undefined)[] = ["noBeatStart", "outOfMemory"];

const SAVE_AT_FAILURES: readonly (SaveAtFailure["kind"] | undefined)[] = ["staleSnapshot", "unrestorable", "outOfMemory"];

const SAVE_UNREADABLE = 0;
const SAVE_NEWER_FORMAT = 1;
const SAVE_UNPLACED = 2;

const CHOSEN_AGAIN: readonly (LoadReport["chosen"] | undefined)[] = [null, "taken", "unplaced"];

const SAVE_HISTORIES: Record<SaveHistory, number> = { beat: 0, history: 1, reached: 2 };

const SKIP_REASONS: readonly (SkippedValue["reason"] | undefined)[] = ["unknownKey", "wrongType"];

const RESEED_FAILURES: readonly (ReseedFailure["kind"] | undefined)[] = ["touched", "drawn"];

const DEFINE_FAILURES: readonly (DefineOfFailure["kind"] | undefined)[] = ["unknownGlobal", "staleTable", "notTable", "notDefined"];

const LARGEST_WHOLE = 2n ** 63n - 1n;

const TARGET_BEGINNING = 0;
const TARGET_FLOW = 1;
const TARGET_ADDRESS = 2;

const VERDICT_CONDITION = 0;
const VERDICT_CHOICE = 1;

const REF_VALUE = 0;
const REF_TEXT = 1;
const REF_TABLE = 2;
const REF_FUNCTION = 3;

const LITERAL_TABLE = 5;

const CALL_UNKNOWN_FUNCTION = 0;
const CALL_PAUSED = 1;
const CALL_RAISED = 2;
const CALL_STALE_ARGUMENT = 3;

const SET_GLOBAL_FAILURES: readonly (SetGlobalFailure["kind"] | undefined)[] = ["unknownGlobal", "constant"];

const SET_ENTRY_FAILURES: readonly (SetEntryFailure["kind"] | undefined)[] = ["staleTable", "frozen", "nanKey"];

const BREAK_ADDRESS = 0;
const BREAK_WRITE = 1;

const FRAME_KINDS: readonly (Frame["kind"] | undefined)[] = ["function", "tunnel", "call"];

const SCOPE_GLOBALS = 0;
const SCOPE_FRAME = 1;

const SET_VARIABLE_FAILURES: readonly (SetVariableFailure["kind"] | undefined)[] = [
  "noSuchFrame",
  "unknownVariable",
  "constant",
  "boundElsewhere",
];

const NO_ID = 0;

const MOST_U32 = 2 ** 32 - 1;

const SEVERITIES: readonly (Diagnostic["severity"] | undefined)[] = ["error", "warning"];

export type RustVmOptions = Pick<VmOptions, "processEscapes" | "collapseWhitespace" | "rewindBeats" | "saveHistory">;

class WireReader {
  protected readonly _view: DataView;
  protected readonly _decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  protected _at = 0;

  constructor(protected readonly _bytes: Uint8Array) {
    this._view = new DataView(_bytes.buffer, _bytes.byteOffset, _bytes.byteLength);
  }

  u8(): number {
    return this._view.getUint8(this.take(1));
  }

  flag(): boolean {
    const at = this._at;
    const flag = this.u8();
    if (flag > 1) {
      throw new Error(`The Rust VM answered with a flag of ${flag} at byte ${at}, and a flag is 0 or 1.`);
    }
    return flag === 1;
  }

  u32(): number {
    return this._view.getUint32(this.take(4), true);
  }

  u64(): number {
    return Number(this._view.getBigUint64(this.take(8), true));
  }

  i64(): number {
    return Number(this._view.getBigInt64(this.take(8), true));
  }

  f64(): number {
    return this._view.getFloat64(this.take(8), true);
  }

  address(): ProgramAddress {
    return this.i64();
  }

  text(): string {
    const length = this.u32();
    const at = this.take(length);
    return this._decoder.decode(this._bytes.subarray(at, at + length));
  }

  list<T>(entry: () => T): T[] {
    const count = this.u32();
    const left = this._bytes.length - this._at;
    if (count > left) {
      throw new Error(
        `The Rust VM answered with a list of ${count} entries at byte ${this._at - 4}, and ${left} bytes are left.`,
      );
    }
    const entries = new Array<T>(count);
    for (let index = 0; index < count; index += 1) {
      entries[index] = entry();
    }
    return entries;
  }

  option<T>(value: () => T): T | null {
    return this.flag() ? value() : null;
  }

  kind<T>(kinds: readonly (T | undefined)[], what: string): T {
    const kind = this.u8();
    const named = kinds[kind];
    if (named === undefined) {
      throw new Error(`The Rust VM answered with ${what} of kind ${kind}, which this reader does not know.`);
    }
    return named;
  }

  takes(kind: number): boolean {
    const isNext = this._bytes[this._at] === kind;
    if (isNext) {
      this._at += 1;
    }
    return isNext;
  }

  finish(): void {
    if (this._at !== this._bytes.length) {
      throw new Error(
        `The Rust VM answered with ${this._bytes.length} bytes, and its answer ends at byte ${this._at}.`,
      );
    }
  }

  protected take(size: number): number {
    const at = this._at;
    const left = this._bytes.length - at;
    if (size > left) {
      throw new Error(`The Rust VM's answer needs ${size} bytes at byte ${at}, and ${left} are left.`);
    }
    this._at = at + size;
    return at;
  }
}

const readValue = (wire: WireReader): Value => {
  const kind = wire.u8();
  if (kind === VALUE_NIL) {
    return null;
  }
  if (kind === VALUE_FALSE || kind === VALUE_TRUE) {
    return kind === VALUE_TRUE;
  }
  if (kind === VALUE_NUMBER) {
    return wire.f64();
  }
  if (kind === VALUE_STRING) {
    return wire.text();
  }
  if (kind === VALUE_LIST) {
    return wire.list(() => readValue(wire));
  }
  if (kind === VALUE_MAP) {
    return Object.fromEntries(wire.list((): [string, Value] => [wire.text(), readValue(wire)]));
  }
  throw new Error(`The Rust VM answered with a value of kind ${kind}, which this reader does not know.`);
};

const readPart = (wire: WireReader): StoryPart => {
  const kind = wire.u8();
  if (kind === PART_TEXT || kind === PART_RAW) {
    return { kind: kind === PART_TEXT ? "text" : "raw", text: wire.text() };
  }
  if (kind === PART_TAG) {
    return { kind: "tag", tag: readValue(wire) as unknown as CompiledTag };
  }
  if (kind === PART_DIRECTIVE) {
    return { kind: "directive", directive: readValue(wire) as unknown as CompiledDirective };
  }
  throw new Error(`The Rust VM answered with a part of kind ${kind}, which this reader does not know.`);
};

const readBeat = (wire: WireReader): Beat => ({
  parts: wire.list(() => readPart(wire)),
  tags: wire.list(() => wire.text()),
  display: wire.list(() => readValue(wire)),
});

const readChoice = (wire: WireReader): Omit<Choice, "index"> => ({
  address: wire.address(),
  parts: wire.list(() => readPart(wire)),
  tags: wire.list(() => wire.text()),
});

const readMenu = (wire: WireReader): Menu => ({
  site: wire.option(() => wire.address()) ?? TOP_LEVEL_START,
  caption: wire.option(() => readBeat(wire)),
  choices: wire.list(() => readChoice(wire)).map((choice, index) => ({ index, ...choice })),
});

const readDiagnostic = (wire: WireReader): Diagnostic => ({
  severity: wire.kind(SEVERITIES, "a severity"),
  message: wire.text(),
  address: wire.option(() => wire.address()),
});

const readDeclarationDiagnostic = (wire: WireReader): DeclarationDiagnostic => ({
  ...readDiagnostic(wire),
  declaration: wire.address(),
  global: wire.u32(),
});

const readCondition = (wire: WireReader): ConditionTaken => ({ site: wire.address(), value: wire.flag() });

const readDeclared = (wire: WireReader): Declared => ({
  diagnostics: wire.list(() => readDeclarationDiagnostic(wire)),
  conditions: wire.list(() => readCondition(wire)),
});

const readStanding = (wire: WireReader): Standing => ({
  status: wire.kind(STATUSES, "a status"),
  untouched: wire.flag(),
  at: wire.option(() => wire.address()),
  previous: wire.option(() => wire.address()),
  restsAfter: wire.option(() => wire.address()),
  callDepth: wire.u32(),
});

const readStop = (wire: WireReader): Stop => {
  const kind = wire.u8();
  if (kind === STOP_BEAT) {
    return { kind: "beat", beat: readBeat(wire) };
  }
  if (kind === STOP_CHOICES) {
    return { kind: "choices", ...readMenu(wire) };
  }
  if (kind === STOP_CHOSE) {
    return { kind: "chose", ...readMenu(wire), index: wire.u32() };
  }
  if (kind === STOP_ENDED) {
    return {
      kind: "ended",
      ending: wire.kind(ENDINGS, "an ending"),
      last: wire.option(() => readBeat(wire)),
      address: wire.option(() => wire.address()),
      tunnelReturn: wire.flag(),
    };
  }
  if (kind === STOP_STEP_LIMIT) {
    return { kind: "stepLimit" };
  }
  if (kind === STOP_DEPTH_LIMIT) {
    return { kind: "depthLimit" };
  }
  if (kind === STOP_BREAKPOINT) {
    return { kind: "breakpoint" };
  }
  if (kind === STOP_DECISION) {
    return {
      kind: "decision",
      site: wire.address(),
      value: wire.option(() => wire.flag()),
      raised: wire.list(() => wire.address()),
    };
  }
  if (kind === STOP_LEFT) {
    return { kind: "left", scene: wire.text() };
  }
  throw new Error(`The Rust VM answered with a stop of kind ${kind}, which this reader does not know.`);
};

const readFailure = (wire: WireReader, kind = wire.u8()): ProgramFailure => {
  if (kind === FAILURE_MALFORMED) {
    return { kind: "malformed", message: wire.text() };
  }
  if (kind === FAILURE_UNKNOWN_FUNCTION) {
    const message = wire.text();
    return { kind: "unknownFunction", name: wire.text(), message };
  }
  throw new Error(`The Rust VM answered with a failure of kind ${kind}, which this reader does not know.`);
};

const whole = <T>(bytes: Uint8Array, read: (wire: WireReader) => T): T => {
  const wire = new WireReader(bytes);
  const answer = read(wire);
  wire.finish();
  return answer;
};

export const decodeMade = (bytes: Uint8Array): ({ readonly ok: true } & Declared) | Failed<ProgramFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true, ...readDeclared(wire) } : { ok: false, failure: readFailure(wire) },
  );

const readUpdateFailure = (wire: WireReader): UpdateFailure => {
  const kind = wire.u8();
  return kind === FAILURE_WRONG_BASE ? { kind: "wrongBase", message: wire.text() } : readFailure(wire, kind);
};

export const decodeProgramSet = (bytes: Uint8Array): ProgramSet | Failed<UpdateFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, declarations: wire.flag() ? "rerun" : "carried", ...readDeclared(wire) }
      : { ok: false, failure: readUpdateFailure(wire) },
  );

export const decodeDeclared = (bytes: Uint8Array): Declared => whole(bytes, readDeclared);

const readStartFailure = (wire: WireReader): StartFailure => {
  const kind = wire.u8();
  if (kind === START_UNKNOWN_FLOW) {
    return { kind: "unknownFlow", name: wire.text() };
  }
  if (kind === START_UNKNOWN_ADDRESS) {
    return { kind: "unknownAddress", address: wire.address() };
  }
  throw new Error(`The Rust VM answered with a start's failure of kind ${kind}, which this reader does not know.`);
};

const readSkipped = (wire: WireReader): SkippedValue => ({ key: wire.text(), reason: wire.kind(SKIP_REASONS, "a reason to skip a value") });

export const decodeStarted = (bytes: Uint8Array): Started | Failed<StartFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, ...readDeclared(wire), skipped: wire.list(() => readSkipped(wire)) }
      : { ok: false, failure: readStartFailure(wire) },
  );

export const decodeSkipped = (bytes: Uint8Array): SkippedValue[] => whole(bytes, (wire) => wire.list(() => readSkipped(wire)));

export const decodeReseeded = (bytes: Uint8Array): Done | Failed<ReseedFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true } : { ok: false, failure: { kind: wire.kind(RESEED_FAILURES, "a failure to reseed") } },
  );

const readLiteral = (wire: WireReader): Literal => {
  if (!wire.takes(LITERAL_TABLE)) {
    return readValue(wire) as Scalar;
  }
  const partial = wire.flag();
  const entries = wire.list((): LiteralEntry => {
    const key = wire.option(() => readLiteral(wire));
    const value = readLiteral(wire);
    return key === null ? { value } : { key, value };
  });
  return partial ? { entries, partial } : { entries };
};

const readLocal = (wire: WireReader): SavedLocal => {
  const name = wire.text();
  return wire.flag() ? { name, value: readLiteral(wire) } : { name };
};

const readLink = (wire: WireReader): FrameLink => ({ name: wire.text(), frame: wire.u32(), scope: wire.u32() });

const readFrame = (wire: WireReader): SavedFrame => ({
  flow: wire.option(() => wire.text()),
  address: wire.option(() => wire.address()),
  scopes: wire.list(() => wire.list(() => readLocal(wire))),
  scopeFlows: wire.list(() => wire.text()),
  links: wire.list(() => readLink(wire)),
});

export const decodeSaveValues = (bytes: Uint8Array): SaveValues =>
  whole(bytes, (wire) => ({
    values: wire.list(() => ({ key: wire.text(), value: readLiteral(wire) })),
    frames: wire.list(() => readFrame(wire)),
    draw: wire.u32(),
    turn: wire.i64(),
    visitedAt: Object.fromEntries(wire.list((): [string, number] => [wire.text(), wire.i64()])),
  }));

export const decodeSavedKey = (bytes: Uint8Array): string | null => whole(bytes, (wire) => wire.option(() => wire.text()));

const readDefineFailure = (wire: WireReader): DefineOfFailure => {
  const kind = wire.kind(DEFINE_FAILURES, "a failure to name a define");
  return kind === "notTable" ? { kind, depth: wire.u32() } : { kind };
};

export const decodeDefineOf = (bytes: Uint8Array): DefineOfRead | Failed<DefineOfFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, type: wire.option(() => wire.text()), name: wire.text() }
      : { ok: false, failure: readDefineFailure(wire) },
  );

export const decodeStack = (bytes: Uint8Array): ProgramAddress[] =>
  whole(bytes, (wire) => wire.list(() => wire.address()));

const readRestoreFailure = (wire: WireReader): RestoreFailure => {
  const kind = wire.u8();
  if (kind === RESTORE_STALE) {
    return { kind: "staleSnapshot" };
  }
  if (kind === RESTORE_UNPLACED) {
    return { kind: "unplaced", flow: wire.option(() => wire.text()) };
  }
  throw new Error(`The Rust VM answered with a restore failure of kind ${kind}, which this reader does not know.`);
};

export const decodeRestored = (bytes: Uint8Array): Done | Failed<RestoreFailure> =>
  whole(bytes, (wire) => (wire.flag() ? { ok: true } : { ok: false, failure: readRestoreFailure(wire) }));

export const decodeLoadedSnapshot = (bytes: Uint8Array): Done | Failed<LoadSnapshotFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true } : { ok: false, failure: { kind: wire.kind(LOAD_FAILURES, "a failure to load a snapshot") } },
  );

export const decodeNeeds = (bytes: Uint8Array): SnapshotId[] | null =>
  whole(bytes, (wire) => wire.option(() => wire.list(() => wire.u64())));

export const decodeHistory = (bytes: Uint8Array): BeatRecord[] =>
  whole(bytes, (wire) =>
    wire.list(() => ({
      snapshot: wire.u64(),
      waited: wire.flag(),
      rewindFloor: wire.flag(),
      decisionsFixed: wire.flag(),
      decisions: wire.list(() => wire.address()),
    })),
  );

const readWatchedCapture = (wire: WireReader): WatchedCapture => ({
  watch: wire.u32(),
  savedAs: wire.u64(),
  lineage: wire.u64(),
});

export const decodeSaved = (bytes: Uint8Array): Saved | Failed<SaveWriteFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, save: wire.text(), watched: wire.list(() => readWatchedCapture(wire)) }
      : { ok: false, failure: { kind: wire.kind(SAVE_FAILURES, "a failure to save") } },
  );

export const decodeSavedAt = (bytes: Uint8Array): SavedAt | Failed<SaveAtFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, save: wire.text() }
      : { ok: false, failure: { kind: wire.kind(SAVE_AT_FAILURES, "a failure to save a snapshot") } },
  );

const readSaveHeader = (wire: WireReader): SaveHeader => ({
  format: wire.i64(),
  engine: wire.text(),
  engineVersion: wire.text(),
  gameVersion: wire.text(),
});

const readSaveFailure = (wire: WireReader): SaveFailure => {
  const kind = wire.u8();
  if (kind === SAVE_UNREADABLE) {
    return { kind: "unreadable", message: wire.text() };
  }
  if (kind === SAVE_NEWER_FORMAT) {
    return { kind: "newerFormat", format: wire.i64(), message: wire.text() };
  }
  if (kind === SAVE_UNPLACED) {
    return { kind: "unplaced", flow: wire.text(), message: wire.text() };
  }
  throw new Error(`The Rust VM answered with a save's failure of kind ${kind}, which this reader does not know.`);
};

const readSaveReadFailure = (wire: WireReader): SaveReadFailure => {
  const failure = readSaveFailure(wire);
  if (failure.kind === "unplaced") {
    throw new Error("The Rust VM answered that a save it only read is unplaced, and reading a save places nothing.");
  }
  return failure;
};

export const decodeParsedSave = (bytes: Uint8Array): SaveParsed | Failed<SaveReadFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true, header: readSaveHeader(wire) } : { ok: false, failure: readSaveReadFailure(wire) },
  );

export const decodeLoadedValues = (bytes: Uint8Array): Done | Failed<SaveReadFailure> =>
  whole(bytes, (wire) => (wire.flag() ? { ok: true } : { ok: false, failure: readSaveReadFailure(wire) }));

export const decodeCheckedSave = (bytes: Uint8Array): Done | Failed<SaveFailure> =>
  whole(bytes, (wire) => (wire.flag() ? { ok: true } : { ok: false, failure: readSaveFailure(wire) }));

const readLoadReport = (wire: WireReader): LoadReport => ({
  header: readSaveHeader(wire),
  beat: wire.u32(),
  beats: wire.u32(),
  exact: wire.flag(),
  warnings: wire.list(() => wire.text()),
  chosen: wire.kind(CHOSEN_AGAIN, "what became of a save's choice"),
});

const readMenuTaken = (wire: WireReader): MenuTaken => ({ ...readMenu(wire), index: wire.u32() });

export const decodeLoadedSave = (bytes: Uint8Array): SaveLoaded | Failed<SaveFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? {
          ok: true,
          report: readLoadReport(wire),
          chose: wire.option(() => readMenuTaken(wire)),
          diagnostics: wire.list(() => readDiagnostic(wire)),
        }
      : { ok: false, failure: readSaveFailure(wire) },
  );

export const decodeStanding = (bytes: Uint8Array): Standing => whole(bytes, readStanding);

const readBreak = (wire: WireReader): Break => {
  const kind = wire.u8();
  if (kind === BREAK_ADDRESS) {
    return { kind: "address", address: wire.address() };
  }
  if (kind === BREAK_WRITE) {
    return { kind: "write", watch: wire.u32() };
  }
  throw new Error(`The Rust VM answered with a break of kind ${kind}, which this reader does not know.`);
};

export const decodeRun = (bytes: Uint8Array): RunResult =>
  whole(bytes, (wire) => ({
    stop: readStop(wire),
    standing: readStanding(wire),
    steps: wire.u64(),
    diagnostics: wire.list(() => readDiagnostic(wire)),
    conditions: wire.list(() => readCondition(wire)),
    beatAddresses: wire.list(() => wire.address()),
    draws: wire.u32(),
    ambientReads: wire.u32(),
    breaks: wire.list(() => readBreak(wire)),
    executed: wire.list(() => wire.address()),
    instructionStarts: {
      executed: wire.list(() => wire.u32()),
      diagnostics: wire.list(() => wire.u32()),
    },
  }));

const readCallRecord = (wire: WireReader): CallRecord => ({
  diagnostics: wire.list(() => readDiagnostic(wire)),
  conditions: wire.list(() => readCondition(wire)),
  draws: wire.u32(),
  ambientReads: wire.u32(),
});

const readCallFailure = (wire: WireReader): CallFailure => {
  const kind = wire.u8();
  if (kind === CALL_UNKNOWN_FUNCTION) {
    return { kind: "unknownFunction" };
  }
  if (kind === CALL_PAUSED) {
    return { kind: "paused" };
  }
  if (kind === CALL_RAISED) {
    return { kind: "raised", ...readCallRecord(wire) };
  }
  throw new Error(`The Rust VM answered with a call's failure of kind ${kind}, which this reader does not know.`);
};

export const decodeCalled = (bytes: Uint8Array): Called | Failed<CallFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, values: wire.list(() => readValue(wire)), ...readCallRecord(wire) }
      : { ok: false, failure: readCallFailure(wire) },
  );

export const decodeDiagnostics = (bytes: Uint8Array): Diagnostic[] =>
  whole(bytes, (wire) => wire.list(() => readDiagnostic(wire)));

export const decodeGlobal = (bytes: Uint8Array): { readonly value: Value } | null =>
  whole(bytes, (wire) => wire.option(() => ({ value: readValue(wire) })));

const readReference = (wire: WireReader): ValueRef => {
  const kind = wire.u8();
  if (kind === REF_VALUE) {
    return { kind: "value", value: readValue(wire) as Scalar };
  }
  if (kind === REF_TEXT) {
    return { kind: "text", text: wire.list(() => readPart(wire)) };
  }
  if (kind === REF_TABLE) {
    return { kind: "table", table: wire.u64() };
  }
  if (kind === REF_FUNCTION) {
    return { kind: "function", function: wire.u64() };
  }
  throw new Error(`The Rust VM answered with a reference of kind ${kind}, which this reader does not know.`);
};

const readDeps = (wire: WireReader): Deps => ({
  globals: wire.list(() => wire.text()),
  tables: wire.list(() => wire.u64()),
});

const readRaised = (wire: WireReader): TrackedCallRaised => ({
  kind: "raised",
  reads: readDeps(wire),
  ...readCallRecord(wire),
});

const readTrackedFailure = (wire: WireReader): TrackedCallFailure => {
  const kind = wire.u8();
  if (kind === CALL_UNKNOWN_FUNCTION) {
    return { kind: "unknownFunction" };
  }
  if (kind === CALL_PAUSED) {
    return { kind: "paused" };
  }
  if (kind === CALL_RAISED) {
    return readRaised(wire);
  }
  if (kind === CALL_STALE_ARGUMENT) {
    return { kind: "staleArgument", index: wire.u32() };
  }
  throw new Error(`The Rust VM answered with a tracked call's failure of kind ${kind}, which this reader does not know.`);
};

export const decodeTrackedCall = (bytes: Uint8Array): TrackedCall | Failed<TrackedCallFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, values: wire.list(() => readReference(wire)), reads: readDeps(wire), ...readCallRecord(wire) }
      : { ok: false, failure: readTrackedFailure(wire) },
  );

const textFailure = (failure: TrackedCallFailure): TrackedTextFailure => {
  if (failure.kind === "unknownFunction") {
    throw new Error("The Rust VM answered that a text names an unknown function, and a text names none.");
  }
  return failure;
};

export const decodeTrackedText = (bytes: Uint8Array): TrackedText | Failed<TrackedTextFailure> =>
  whole(bytes, (wire) =>
    wire.flag()
      ? { ok: true, text: wire.text(), reads: readDeps(wire), ...readCallRecord(wire) }
      : { ok: false, failure: textFailure(readTrackedFailure(wire)) },
  );

export const decodeChanges = (bytes: Uint8Array): Deps => whole(bytes, readDeps);

export const decodeAssignedGlobal = (bytes: Uint8Array): Done | Failed<SetGlobalFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true } : { ok: false, failure: { kind: wire.kind(SET_GLOBAL_FAILURES, "a failure to assign a global") } },
  );

export const decodeWrittenEntry = (bytes: Uint8Array): Done | Failed<SetEntryFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true } : { ok: false, failure: { kind: wire.kind(SET_ENTRY_FAILURES, "a failure to write an entry") } },
  );

export const decodeThreads = (bytes: Uint8Array): ThreadInfo[] =>
  whole(bytes, (wire) => wire.list(() => ({ id: wire.u32(), current: wire.flag() })));

export const decodeFrames = (bytes: Uint8Array): Frame[] | null =>
  whole(bytes, (wire) =>
    wire.option(() =>
      wire.list(() => ({
        kind: wire.kind(FRAME_KINDS, "a frame"),
        name: wire.text(),
        scope: wire.text(),
        address: wire.option(() => wire.address()),
      })),
    ),
  );

export const decodeVariables = (bytes: Uint8Array): Variable[] | null =>
  whole(bytes, (wire) => wire.option(() => wire.list(() => ({ name: wire.text(), value: readReference(wire) }))));

export const decodeFunctionName = (bytes: Uint8Array): string | null =>
  whole(bytes, (wire) => wire.option(() => wire.text()));

export const decodeAssignedVariable = (bytes: Uint8Array): Done | Failed<SetVariableFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true } : { ok: false, failure: { kind: wire.kind(SET_VARIABLE_FAILURES, "a failure to assign a variable") } },
  );

export const decodeCursors = (bytes: Uint8Array): DecisionCursors =>
  whole(bytes, (wire) => ({
    taken: wire.u32(),
    conditions: wire.list(() => ({ site: wire.address(), taken: wire.u32() })),
    choices: wire.list(() => ({ site: wire.option(() => wire.address()) ?? TOP_LEVEL_START, taken: wire.u32() })),
  }));

export const decodeWriteSummary = (bytes: Uint8Array): WriteSummary =>
  whole(bytes, (wire) => ({
    globals: wire.list(() => wire.text()),
    tables: wire.list(() => wire.u64()),
    captures: wire.u32(),
    visits: wire.list(() => wire.u32()),
    calls: wire.u64(),
    random: wire.flag(),
  }));

class WireWriter {
  protected readonly _encoder = new TextEncoder();
  protected readonly _bytes: number[] = [];

  finish(): Uint8Array {
    return Uint8Array.from(this._bytes);
  }

  u8(value: number): void {
    this._bytes.push(value);
  }

  flag(value: boolean): void {
    this.u8(value ? 1 : 0);
  }

  u32(value: number): void {
    this.view(4, (view) => view.setUint32(0, value, true));
  }

  u64(value: number): void {
    this.view(8, (view) => view.setBigUint64(0, BigInt(value), true));
  }

  i64(value: number): void {
    const most = Number(LARGEST_WHOLE);
    const whole = Number.isNaN(value) ? 0 : Math.floor(value);
    const held = whole >= most ? LARGEST_WHOLE : BigInt(Math.max(whole, -most));
    this.view(8, (view) => view.setBigInt64(0, held, true));
  }

  f64(value: number): void {
    this.view(8, (view) => view.setFloat64(0, value, true));
  }

  address(value: ProgramAddress): void {
    this.view(8, (view) => view.setBigInt64(0, BigInt(value), true));
  }

  text(value: string): void {
    const bytes = this._encoder.encode(value);
    this.u32(bytes.length);
    for (const byte of bytes) this.u8(byte);
  }

  list<T>(entries: readonly T[], entry: (value: T) => void): void {
    this.u32(entries.length);
    entries.forEach(entry);
  }

  option<T>(value: T | undefined, some: (value: T) => void): void {
    this.flag(value !== undefined);
    if (value !== undefined) some(value);
  }

  protected view(size: number, write: (view: DataView) => void): void {
    const bytes = new Uint8Array(size);
    write(new DataView(bytes.buffer));
    for (const byte of bytes) this.u8(byte);
  }
}

const writeValue = (wire: WireWriter, value: Value, depth = MOST_NESTED): void => {
  if (value === null || (depth === 0 && typeof value === "object")) {
    wire.u8(VALUE_NIL);
  } else if (typeof value === "boolean") {
    wire.u8(value ? VALUE_TRUE : VALUE_FALSE);
  } else if (typeof value === "number") {
    wire.u8(VALUE_NUMBER);
    wire.f64(value);
  } else if (typeof value === "string") {
    wire.u8(VALUE_STRING);
    wire.text(value);
  } else if (Array.isArray(value)) {
    wire.u8(VALUE_LIST);
    wire.list(value as readonly Value[], (item) => writeValue(wire, item, depth - 1));
  } else {
    wire.u8(VALUE_MAP);
    wire.list(Object.entries(value), ([key, entry]) => {
      wire.text(key);
      writeValue(wire, entry, depth - 1);
    });
  }
};

const writeLiteral = (wire: WireWriter, value: Literal, depth = MOST_NESTED): void => {
  if (value === null || typeof value !== "object") {
    writeValue(wire, value);
  } else if (depth === 0) {
    wire.u8(VALUE_NIL);
  } else {
    wire.u8(LITERAL_TABLE);
    wire.flag(value.partial ?? false);
    wire.list(value.entries, (entry) => {
      wire.option("key" in entry ? entry.key : undefined, (key) => writeLiteral(wire, key, depth - 1));
      writeLiteral(wire, entry.value, depth - 1);
    });
  }
};

const writeId = (wire: WireWriter, id: number): void => wire.u64(Number.isSafeInteger(id) && id > 0 ? id : NO_ID);

const writeArgument = (wire: WireWriter, argument: Argument): void => {
  if (argument.kind === "value") {
    wire.u8(REF_VALUE);
    writeValue(wire, argument.value);
  } else if (argument.kind === "text") {
    wire.u8(REF_TEXT);
    wire.list(argument.text, (part) => writeValue(wire, part as unknown as Value));
  } else if (argument.kind === "table") {
    wire.u8(REF_TABLE);
    writeId(wire, argument.table);
  } else {
    wire.u8(REF_FUNCTION);
    writeId(wire, argument.function);
  }
};

const limit = (value: number | undefined, most: number): number | undefined =>
  value === undefined || Number.isNaN(value) ? undefined : Math.min(Math.max(Math.floor(value), 0), most);

const writing = (write: (wire: WireWriter) => void): Uint8Array => {
  const wire = new WireWriter();
  write(wire);
  return wire.finish();
};

export const encodeVmOptions = ({
  processEscapes = true,
  collapseWhitespace = true,
  rewindBeats,
  saveHistory,
}: RustVmOptions): Uint8Array =>
  writing((wire) => {
    wire.flag(processEscapes);
    wire.flag(collapseWhitespace);
    for (const beats of [rewindBeats, saveHistory]) {
      wire.option(limit(beats, MOST_U32), (count) => wire.u32(count));
    }
  });

export const encodeSaveHistory = (history: SaveHistory): number => SAVE_HISTORIES[history];

const isAddress = (address: ProgramAddress): boolean => Number.isSafeInteger(address) && address >= 0;

export const encodeRunOptions = (options: RunOptions): Uint8Array =>
  writing((wire) => {
    wire.option(limit(options.steps, Number.MAX_SAFE_INTEGER), (steps) => wire.u64(steps));
    wire.option(limit(options.callbackSteps, Number.MAX_SAFE_INTEGER), (steps) => wire.u64(steps));
    wire.option(limit(options.callDepth, MOST_U32), (depth) => wire.u32(depth));
    wire.flag(options.recordBeatAddresses ?? false);
    wire.flag(options.tunnelAtBase === "end");
    wire.flag(options.history === "skip");
    wire.flag(options.stopAtBeats === false);
    wire.flag(options.decisions === "pause");
    wire.option(options.within, (scene) => wire.text(scene));
    wire.flag(options.recordExecuted ?? false);
    wire.list((options.breakpoints ?? []).filter(isAddress), (address) => wire.address(address));
    wire.flag(options.watches === "check");
  });

const placeOf = (place: number): number =>
  Number.isInteger(place) && place >= 0 && place < MOST_U32 ? place : MOST_U32;

export const encodeThread = placeOf;

const writeScope = (wire: WireWriter, scope: VariableScope): void => {
  if (scope.kind === "globals") {
    wire.u8(SCOPE_GLOBALS);
  } else {
    wire.u8(SCOPE_FRAME);
    wire.u32(placeOf(scope.thread));
    wire.u32(placeOf(scope.frame));
  }
};

export const encodeScope = (scope: VariableScope): Uint8Array => writing((wire) => writeScope(wire, scope));

export const encodeVariable = (scope: VariableScope, name: string, value: Literal): Uint8Array =>
  writing((wire) => {
    writeScope(wire, scope);
    wire.text(name);
    writeLiteral(wire, value);
  });

export const encodeWatches = (watches: readonly Watch[]): Uint8Array =>
  writing((wire) =>
    wire.list(watches, (watch) => {
      wire.option(watch.scope ?? undefined, (scope) => wire.text(scope));
      wire.text(watch.name);
    }),
  );

export const encodeWatched = (watched: readonly WatchedCapture[]): Uint8Array =>
  writing((wire) =>
    wire.list(watched, (capture) => {
      wire.u32(placeOf(capture.watch));
      writeId(wire, capture.savedAs);
      writeId(wire, capture.lineage);
    }),
  );

export const encodeVerdicts = (verdicts: readonly Verdict[]): Uint8Array =>
  writing((wire) =>
    wire.list(verdicts, (verdict) => {
      if (verdict.kind === "condition") {
        wire.u8(VERDICT_CONDITION);
        wire.address(verdict.site);
        wire.flag(verdict.value);
      } else {
        wire.u8(VERDICT_CHOICE);
        wire.option(verdict.site === TOP_LEVEL_START ? undefined : verdict.site, (site) => wire.address(site));
        wire.address(verdict.choice);
      }
    }),
  );

export const encodeStartTarget = (target: StartTarget): Uint8Array =>
  writing((wire) => {
    const literals = (args: readonly Literal[]) => wire.list(args, (arg) => writeLiteral(wire, arg));
    if (target.kind === "beginning") {
      wire.u8(TARGET_BEGINNING);
    } else if (target.kind === "flow") {
      wire.u8(TARGET_FLOW);
      wire.text(target.name);
      literals(target.args ?? []);
    } else {
      wire.u8(TARGET_ADDRESS);
      wire.address(target.address);
      wire.option(target.args, literals);
    }
  });

const writeSaveValue = (wire: WireWriter, { key, value }: SaveValue): void => {
  wire.text(key);
  writeLiteral(wire, value);
};

export const encodeSaveValues = (values: readonly SaveValue[]): Uint8Array =>
  writing((wire) => wire.list(values, (value) => writeSaveValue(wire, value)));

export const encodeStartPreset = ({ seed, values, draw, turn, visitedAt = {} }: StartPreset): Uint8Array =>
  writing((wire) => {
    wire.i64(seed);
    wire.list(values, (value) => writeSaveValue(wire, value));
    wire.option(limit(draw, 2 ** 32 - 1), (last) => wire.u32(last));
    wire.option(turn, (index) => wire.i64(index));
    wire.list(Object.entries(visitedAt), ([key, index]) => {
      wire.text(key);
      wire.i64(index);
    });
  });

export const encodeValues = (values: readonly Value[]): Uint8Array =>
  writing((wire) => wire.list(values, (value) => writeValue(wire, value)));

export const encodeArguments = (args: readonly Argument[]): Uint8Array =>
  writing((wire) => wire.list(args, (arg) => writeArgument(wire, arg)));

export const encodeChanges = ({ globals, tables }: Deps): Uint8Array =>
  writing((wire) => {
    wire.list(globals, (name) => wire.text(name));
    wire.list(tables, (table: TableId) => writeId(wire, table));
  });

export const encodeEntry = (key: string | number, value: Literal): Uint8Array =>
  writing((wire) => {
    writeValue(wire, key);
    writeLiteral(wire, value);
  });
