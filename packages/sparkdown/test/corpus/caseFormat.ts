import type {
  ChooseFailure,
  DefineOfFailure,
  Ending,
  GlobalFailure,
  GlobalPath,
  InstructionStarts,
  ReseedFailure,
  LoadSnapshotFailure,
  RestoreFailure,
  SaveAtFailure,
  SaveFailure,
  SaveHistory,
  SaveReadFailure,
  SaveWriteFailure,
  SetGlobalFailure,
  SetEntryFailure,
  SetVariableFailure,
  SkippedValue,
  SnapshotKind,
  SnapshotPlacement,
  Standing,
  VmOptions,
} from "../../src/vm";

export const MAIN_FILE = "main.sd";

export const STORY_FIELDS: ReadonlySet<string> = new Set(["parts", "display", "values", "value"]);

export type Layer = "story" | "luau";

export type Tolerance = "one-ulp";

export interface RecordedFrom {
  readonly file: string;
  readonly test: string;
}

export interface CaseMarks {
  readonly area: string;
  readonly layer: Layer;
  readonly tolerance?: Tolerance;
  readonly recordedFrom?: RecordedFrom;
}

export type SpecialNumber = { readonly $number: "nan" | "inf" | "-inf" | "-0" };

export type Plain =
  | null
  | boolean
  | number
  | string
  | SpecialNumber
  | readonly Plain[]
  | { readonly [key: string]: Plain };

export type PlainLiteral =
  | null
  | boolean
  | number
  | string
  | SpecialNumber
  | { readonly entries: readonly PlainLiteralEntry[]; readonly partial?: true };

export type PlainLiteralEntry =
  | { readonly value: PlainLiteral }
  | { readonly key: Exclude<PlainLiteral, null>; readonly value: PlainLiteral };

export type Position = string;

export const TOP_LEVEL_POSITION: Position = "start";

const PATH_PART = "[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?";

export const PORTABLE_PATH_PART = new RegExp(`^${PATH_PART}$`);

export const SOURCE_POSITION = new RegExp(`^(${PATH_PART}/)*${PATH_PART}:[1-9][0-9]*:[1-9][0-9]*$`);

export type StartTargetStep =
  | { readonly kind: "beginning" }
  | { readonly kind: "flow"; readonly name: string; readonly args?: readonly PlainLiteral[] }
  | { readonly kind: "address"; readonly address: Position; readonly args?: readonly PlainLiteral[] };

export interface RunStepOptions {
  readonly steps?: number;
  readonly callbackSteps?: number;
  readonly callDepth?: number;
  readonly history?: "record" | "skip";
  readonly tunnelAtBase?: "error" | "end";
  readonly recordExecuted?: boolean;
  readonly recordBeatAddresses?: boolean;
  readonly breakpoints?: readonly Position[];
  readonly watches?: "ignore" | "check";
  readonly decisions?: "take" | "pause";
  readonly stopAtBeats?: boolean;
}

export interface WatchStep {
  readonly scope: string | null;
  readonly name: string;
}

export type VariableScopeStep =
  | { readonly kind: "globals" }
  | { readonly kind: "frame"; readonly thread: number; readonly frame: number };

export type VerdictStep =
  | { readonly kind: "condition"; readonly site: Position; readonly value: boolean }
  | { readonly kind: "choice"; readonly site: Position; readonly choice: Position };

export type ArgumentStep =
  | { readonly kind: "value"; readonly value: Plain }
  | { readonly kind: "text"; readonly text: readonly Plain[] }
  | { readonly kind: "table"; readonly table: string }
  | { readonly kind: "function"; readonly function: string };

export type Tracking = "on" | "off";

export type SaveValueChange =
  | { readonly key: string; readonly value: PlainLiteral }
  | { readonly form: string; readonly value: PlainLiteral };

export interface StartPresetStep {
  readonly seed: number;
  readonly values: readonly SaveValueChange[];
}

export type Step =
  | { readonly op: "createVm"; readonly options?: VmOptions; readonly localOffset?: number }
  | { readonly op: "setProgram"; readonly edit: string }
  | { readonly op: "sibling" }
  | { readonly op: "reset"; readonly seed?: number }
  | { readonly op: "reseed"; readonly seed: number }
  | { readonly op: "start"; readonly target: StartTargetStep; readonly preset?: StartPresetStep }
  | { readonly op: "run"; readonly options?: RunStepOptions }
  | { readonly op: "choose"; readonly index: number }
  | { readonly op: "call"; readonly name: string; readonly args: readonly Plain[] }
  | { readonly op: "standing" }
  | { readonly op: "stack" }
  | { readonly op: "end" }
  | { readonly op: "global"; readonly name: string }
  | { readonly op: "setGlobal"; readonly name: string; readonly value: Plain }
  | { readonly op: "defineOf"; readonly path: GlobalPath }
  | { readonly op: "defineOf"; readonly table: string }
  | { readonly op: "toSave"; readonly gameVersion: string; readonly as: string }
  | {
      readonly op: "toSaveAt";
      readonly snapshot: string;
      readonly gameVersion: string;
      readonly history: SaveHistory;
      readonly as: string;
    }
  | { readonly op: "canSaveAt"; readonly snapshot: string }
  | { readonly op: "loadSave"; readonly save: string; readonly watched?: boolean }
  | { readonly op: "capture"; readonly kind: SnapshotKind; readonly as: string }
  | { readonly op: "captureBeat"; readonly kind: SnapshotKind; readonly as: string }
  | { readonly op: "canRestore"; readonly snapshot: string; readonly placement?: SnapshotPlacement }
  | { readonly op: "restore"; readonly snapshot: string; readonly placement?: SnapshotPlacement }
  | { readonly op: "loadSnapshot"; readonly snapshot: string }
  | { readonly op: "releaseSnapshot"; readonly snapshot: string }
  | { readonly op: "snapshotNeeds"; readonly snapshot: string }
  | { readonly op: "snapshotsSize"; readonly snapshots: readonly string[] }
  | { readonly op: "history"; readonly as: string }
  | { readonly op: "saveValues" }
  | { readonly op: "applySaveValues"; readonly changes: readonly SaveValueChange[] }
  | { readonly op: "loadSaveValues"; readonly save: string }
  | { readonly op: "savedKey"; readonly key: string; readonly as: string }
  | { readonly op: "placeSavedKey"; readonly form: string }
  | { readonly op: "setWatches"; readonly watches: readonly WatchStep[] }
  | { readonly op: "threads" }
  | { readonly op: "frames"; readonly thread: number }
  | { readonly op: "variables"; readonly scope: VariableScopeStep; readonly as: string }
  | { readonly op: "setVariable"; readonly scope: VariableScopeStep; readonly name: string; readonly value: PlainLiteral }
  | { readonly op: "setEntry"; readonly table: string; readonly key: Plain; readonly value: PlainLiteral }
  | { readonly op: "setDecisions"; readonly verdicts: readonly VerdictStep[] }
  | { readonly op: "extendDecisions"; readonly verdicts: readonly VerdictStep[] }
  | { readonly op: "decisionCursors" }
  | { readonly op: "snapshotDigest"; readonly snapshot: string; readonly as: string }
  | { readonly op: "trackWrites"; readonly tracking: Tracking }
  | { readonly op: "takeWriteSummary" }
  | { readonly op: "trackChanges"; readonly tracking: Tracking }
  | {
      readonly op: "callTracked";
      readonly name: string;
      readonly args: readonly ArgumentStep[];
      readonly trapped?: boolean;
      readonly as: string;
    }
  | { readonly op: "textTracked"; readonly value: ArgumentStep }
  | { readonly op: "takeChanges"; readonly as: string; readonly table?: string }
  | { readonly op: "restoreChanges"; readonly changes: string };

export type StepOp = Step["op"];

export type StepOf<Op extends StepOp> = Extract<Step, { op: Op }>;

export interface BeatRecord {
  readonly parts: readonly Plain[];
  readonly tags: readonly string[];
  readonly display: readonly Plain[];
}

export interface ChoiceRecord {
  readonly index: number;
  readonly address: Position;
  readonly parts: readonly Plain[];
  readonly tags: readonly string[];
}

export interface MenuRecord {
  readonly site: Position;
  readonly caption: BeatRecord | null;
  readonly choices: readonly ChoiceRecord[];
}

export interface MenuTakenRecord extends MenuRecord {
  readonly index: number;
}

export type StopRecord =
  | { readonly kind: "beat"; readonly beat: BeatRecord }
  | ({ readonly kind: "choices" } & MenuRecord)
  | {
      readonly kind: "ended";
      readonly ending: Ending | null;
      readonly last: BeatRecord | null;
      readonly address: Position | null;
      readonly tunnelReturn: boolean;
    }
  | ({ readonly kind: "chose" } & MenuTakenRecord)
  | { readonly kind: "stepLimit" }
  | { readonly kind: "depthLimit" }
  | { readonly kind: "breakpoint" }
  | {
      readonly kind: "decision";
      readonly site: Position;
      readonly value: boolean | null;
      readonly raised: readonly Position[];
    };

export type BreakRecord =
  | { readonly kind: "address"; readonly address: Position }
  | { readonly kind: "write"; readonly watch: number };

export interface RunReportFields {
  readonly breaks?: readonly BreakRecord[];
  readonly executed?: readonly Position[];
  readonly instructionStarts?: InstructionStarts;
  readonly beatAddresses?: readonly Position[];
}

export type ValueRefRecord =
  | { readonly kind: "value"; readonly value: Plain }
  | { readonly kind: "text"; readonly text: readonly Plain[] }
  | { readonly kind: "table"; readonly table: string }
  | { readonly kind: "function"; readonly function: string };

export interface FrameRecord {
  readonly kind: "tunnel" | "function" | "call";
  readonly name: string;
  readonly scope: string;
  readonly address: Position | null;
}

export interface VariableRecord {
  readonly name: string;
  readonly value: ValueRefRecord;
}

export interface SiteCursorRecord {
  readonly site: Position;
  readonly taken: number;
}

export interface DepsRecord {
  readonly globals: readonly string[];
  readonly tables: readonly string[];
  readonly otherTables: number;
}

export interface StandingRecord {
  readonly status: Standing["status"];
  readonly untouched: boolean;
  readonly at: Position | null;
  readonly previous: Position | null;
  readonly restsAfter: Position | null;
  readonly callDepth: number;
}

export interface DiagnosticRecord {
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly address: Position | null;
}

export interface LoggedLine {
  readonly text: string;
  readonly address: Position | null;
}

export interface DeclarationDiagnosticRecord extends DiagnosticRecord {
  readonly declaration: Position;
  readonly global: number;
}

export interface ConditionRecord {
  readonly site: Position;
  readonly value: boolean;
}

export interface CallRecordFields {
  readonly diagnostics: readonly DiagnosticRecord[];
  readonly conditions: readonly ConditionRecord[];
  readonly draws: number;
  readonly ambientReads: number;
}

export type CallFailureRecord =
  | { readonly kind: "unknownFunction" }
  | { readonly kind: "paused" }
  | ({ readonly kind: "raised" } & CallRecordFields);

export interface LoadReportRecord {
  readonly beat: number;
  readonly beats: number;
  readonly exact: boolean;
  readonly warnings: readonly string[];
  readonly chosen: "taken" | "unplaced" | null;
}

export interface BeatHistoryRecord {
  readonly snapshot: string;
  readonly waited: boolean;
  readonly rewindFloor: boolean;
  readonly decisionsFixed: boolean;
  readonly decisions: readonly Position[];
}

export interface SaveValueRecord {
  readonly key: string;
  readonly value: PlainLiteral;
}

export interface SavedLocalRecord {
  readonly name: string;
  readonly value?: PlainLiteral;
}

export interface SavedFrameRecord {
  readonly flow: string | null;
  readonly address: Position | null;
  readonly scopes: readonly (readonly SavedLocalRecord[])[];
  readonly scopeFlows: readonly string[];
  readonly links: readonly { readonly name: string; readonly frame: number; readonly scope: number }[];
}

export type SkippedValueRecord =
  | { readonly key: string; readonly reason: SkippedValue["reason"] }
  | { readonly form: string; readonly reason: SkippedValue["reason"] };

interface Declined<Op extends StepOp, Failure> {
  readonly op: Op;
  readonly ok: false;
  readonly failure: Failure;
}

export type StepRecord = StepResult & {
  readonly logged?: readonly LoggedLine[];
};

type StepResult =
  | {
      readonly op: "createVm";
      readonly ok: true;
      readonly diagnostics: readonly DeclarationDiagnosticRecord[];
    }
  | {
      readonly op: "setProgram";
      readonly ok: true;
      readonly declarations: "carried" | "rerun";
      readonly diagnostics: readonly DeclarationDiagnosticRecord[];
    }
  | { readonly op: "sibling"; readonly ok: true; readonly diagnostics: readonly DeclarationDiagnosticRecord[] }
  | { readonly op: "reset"; readonly diagnostics: readonly DeclarationDiagnosticRecord[] }
  | { readonly op: "reseed"; readonly ok: true }
  | Declined<"reseed", ReseedFailure>
  | { readonly op: "start"; readonly ok: true }
  | {
      readonly op: "start";
      readonly ok: true;
      readonly diagnostics: readonly DeclarationDiagnosticRecord[];
      readonly skipped: readonly SkippedValueRecord[];
    }
  | Declined<"start", { readonly kind: "unknownFlow"; readonly name: string }>
  | ({
      readonly op: "run";
      readonly stop: StopRecord;
      readonly standing: StandingRecord;
    } & CallRecordFields &
      RunReportFields)
  | { readonly op: "choose"; readonly ok: true }
  | Declined<"choose", ChooseFailure>
  | ({ readonly op: "call"; readonly ok: true; readonly values: readonly Plain[] } & CallRecordFields)
  | Declined<"call", CallFailureRecord>
  | ({ readonly op: "standing" } & StandingRecord)
  | { readonly op: "stack"; readonly stack: readonly Position[] }
  | { readonly op: "end" }
  | { readonly op: "global"; readonly ok: true; readonly value: Plain }
  | Declined<"global", GlobalFailure>
  | { readonly op: "setGlobal"; readonly ok: true }
  | Declined<"setGlobal", SetGlobalFailure>
  | { readonly op: "defineOf"; readonly ok: true; readonly type: string | null; readonly name: string }
  | Declined<"defineOf", DefineOfFailure>
  | { readonly op: "toSave"; readonly ok: true }
  | Declined<"toSave", SaveWriteFailure>
  | { readonly op: "toSaveAt"; readonly ok: true }
  | Declined<"toSaveAt", SaveAtFailure>
  | { readonly op: "canSaveAt"; readonly savable: boolean }
  | {
      readonly op: "loadSave";
      readonly ok: true;
      readonly report: LoadReportRecord;
      readonly chose: MenuTakenRecord | null;
      readonly diagnostics: readonly DiagnosticRecord[];
    }
  | Declined<"loadSave", SaveFailure>
  | { readonly op: "capture"; readonly snapshot: string }
  | { readonly op: "captureBeat"; readonly snapshot: string }
  | { readonly op: "canRestore"; readonly restorable: boolean }
  | { readonly op: "restore"; readonly ok: true }
  | Declined<"restore", RestoreFailure>
  | { readonly op: "loadSnapshot"; readonly ok: true }
  | Declined<"loadSnapshot", LoadSnapshotFailure>
  | { readonly op: "releaseSnapshot" }
  | { readonly op: "snapshotNeeds"; readonly needs: readonly string[] | null }
  | { readonly op: "snapshotsSize"; readonly measured: boolean }
  | { readonly op: "history"; readonly beats: readonly BeatHistoryRecord[] }
  | {
      readonly op: "saveValues";
      readonly values: readonly SaveValueRecord[];
      readonly frames: readonly SavedFrameRecord[];
    }
  | { readonly op: "applySaveValues"; readonly skipped: readonly SkippedValueRecord[] }
  | { readonly op: "loadSaveValues"; readonly ok: true }
  | Declined<"loadSaveValues", SaveReadFailure>
  | { readonly op: "savedKey"; readonly found: boolean }
  | { readonly op: "placeSavedKey"; readonly key: string | null }
  | { readonly op: "setWatches" }
  | { readonly op: "threads"; readonly threads: readonly { readonly current: boolean }[] }
  | { readonly op: "frames"; readonly frames: readonly FrameRecord[] | null }
  | { readonly op: "variables"; readonly variables: readonly VariableRecord[] | null }
  | { readonly op: "setVariable"; readonly ok: true }
  | Declined<"setVariable", SetVariableFailure>
  | { readonly op: "setEntry"; readonly ok: true }
  | Declined<"setEntry", SetEntryFailure>
  | { readonly op: "setDecisions" }
  | { readonly op: "extendDecisions" }
  | {
      readonly op: "decisionCursors";
      readonly taken: number;
      readonly conditions: readonly SiteCursorRecord[];
      readonly choices: readonly SiteCursorRecord[];
    }
  | { readonly op: "snapshotDigest"; readonly digest: string | null }
  | { readonly op: "trackWrites" }
  | ({
      readonly op: "takeWriteSummary";
      readonly captures: number;
      readonly visits: readonly string[];
      readonly calls: number;
      readonly random: boolean;
    } & DepsRecord)
  | { readonly op: "trackChanges" }
  | ({
      readonly op: "callTracked";
      readonly ok: true;
      readonly values: readonly ValueRefRecord[];
      readonly reads: DepsRecord;
    } & CallRecordFields)
  | Declined<"callTracked", TrackedCallFailureRecord>
  | ({
      readonly op: "textTracked";
      readonly ok: true;
      readonly text: string;
      readonly reads: DepsRecord;
    } & CallRecordFields)
  | Declined<"textTracked", TrackedTextFailureRecord>
  | ({ readonly op: "takeChanges" } & DepsRecord)
  | { readonly op: "restoreChanges" };

export type TrackedCallFailureRecord =
  | { readonly kind: "unknownFunction" }
  | { readonly kind: "paused" }
  | ({ readonly kind: "raised"; readonly reads: DepsRecord } & CallRecordFields)
  | { readonly kind: "staleArgument"; readonly index: number };

export type TrackedTextFailureRecord =
  | { readonly kind: "paused" }
  | ({ readonly kind: "raised"; readonly reads: DepsRecord } & CallRecordFields)
  | { readonly kind: "staleArgument"; readonly index: number };

export type RecordOf<Op extends StepOp> = Extract<StepRecord, { op: Op }>;

export type Files = ReadonlyMap<string, string>;

export interface CorpusCase {
  readonly area: string;
  readonly name: string;
  readonly marks: CaseMarks;
  readonly project: Files;
  readonly edits: ReadonlyMap<string, Files>;
  readonly saves?: Files;
  readonly steps: readonly Step[];
  readonly expected: readonly StepRecord[];
}

export const caseIdOf = (corpusCase: Pick<CorpusCase, "area" | "name">): string =>
  `${corpusCase.area}/${corpusCase.name}`;

export interface UnrecordedTest {
  readonly file: string;
  readonly test?: string;
  readonly reason: string;
  readonly fate: string;
}

export interface VmTie {
  readonly file: string;
  readonly fate: "deleted" | "rewritten" | "compile-side";
  readonly reason: string;
}

export interface Exemption {
  readonly case: string;
  readonly step: number;
  readonly field: string;
  readonly reason: string;
  readonly ticket: string;
}
