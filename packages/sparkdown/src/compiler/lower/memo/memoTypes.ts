import type { MemoDivert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/MemoizedDivert";
import type { MemoGather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/MemoizedGather";
import type { MemoPosition } from "../../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type {
  MemoAssignment,
  MemoMultiAssignment,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MemoizedAssignment";
import type { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import type { ProgramChunk } from "../../../program/ProgramChunk";
import type { DiagnosticDetail } from "../../types/Error";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LoweringRead } from "../context";
import type { CompiledBlock } from "../types";
import type { ContextRead, ContextRecording } from "./recordingContext";
import type { StatementShape } from "./statementShape";

export type MemoStandIn =
  | MemoDivert
  | MemoAssignment
  | MemoMultiAssignment
  | MemoGather
  | MemoAssignmentGroup
  | null;

export interface MemoOwnReads {
  readonly other: readonly string[];
  readonly context: string;
  readonly recorded: string | undefined;
}

export interface StatementMemoEntryInit {
  readonly syntax: string;
  readonly reads: readonly ContextRead[];
  readonly loweringReads: readonly MemoLoweringRead[];
  readonly diagnostics: readonly MemoDiagnostic[];
  readonly blockDiagnostics: readonly MemoDiagnostic[];
  readonly own: MemoOwnReads;
  readonly holdsBlock: boolean;
  readonly stand?: MemoStandIn;
  readonly owner?: MemoOwner | null;
}

export class StatementMemoEntry {
  readonly syntax: string;
  readonly reads: readonly ContextRead[];
  readonly loweringReads: readonly MemoLoweringRead[];
  readonly diagnostics: readonly MemoDiagnostic[];
  readonly blockDiagnostics: readonly MemoDiagnostic[];
  readonly own: MemoOwnReads;
  readonly holdsBlock: boolean;
  readonly stand: MemoStandIn;
  readonly owner: MemoOwner | null;
  resolution?: MemoResolution;
  chunk?: ProgramChunk;
  generation = -1;
  stale = false;
  bounds?: { readonly length: number; readonly at: MemoPosition };

  constructor(init: StatementMemoEntryInit) {
    this.syntax = init.syntax;
    this.reads = init.reads;
    this.loweringReads = init.loweringReads;
    this.diagnostics = init.diagnostics;
    this.blockDiagnostics = init.blockDiagnostics;
    this.own = init.own;
    this.holdsBlock = init.holdsBlock;
    this.stand = init.stand ?? null;
    this.owner = init.owner ?? null;
  }

  get complete(): boolean {
    return this.chunk !== undefined && this.resolution !== undefined;
  }
}

export interface MemoNested {
  readonly entry: StatementMemoEntry;
  readonly node: string;
  readonly from: number;
  readonly to: number;
}

export interface MemoBody {
  readonly headStart: number;
  readonly headEnd: number;
  readonly nextStart: number;
  readonly statements: readonly MemoNested[];
}

export interface MemoOwner {
  readonly bodies: readonly MemoBody[];
  readonly reads: readonly { readonly at: number; readonly reads: readonly ContextRead[] }[];
  readonly descendants: readonly StatementMemoEntry[];
  readonly holders: readonly MemoHolder[];
  readonly scoped: boolean;
  readonly choose: boolean;
}

export interface MemoHolder {
  readonly kind: "label" | "choice" | "local" | "assign";
  readonly name: { readonly before: string; readonly shift: number | null; readonly after: string };
  readonly depth: number;
  readonly endsChooseBlock: boolean;
  readonly endLinesAfterBody: number;
  readonly onceOnly: boolean;
  readonly anchor:
    | { readonly kind: "before" | "in"; readonly at: number }
    | { readonly kind: "end" };
  readonly place: MemoPlace | null;
}

export interface MemoPlace {
  readonly own: MemoPosition | null;
  readonly name: MemoPosition | null;
}

export interface MemoAssignmentGroup {
  readonly kind: "group";
  readonly parts: readonly (MemoAssignment | MemoMultiAssignment)[];
}

export interface MemoLoweringRead {
  readonly kind: LoweringRead["kind"];
  readonly value: string;
  readonly node: string;
  readonly at: number;
}

export interface MemoDiagnostic {
  readonly diagnostic: InkDiagnostic;
}

export interface MemoReported {
  readonly message: string;
  readonly type: ErrorType;
  readonly startLine: number;
  readonly endLine: number;
  readonly startCharacter: number;
  readonly endCharacter: number;
  readonly detail?: DiagnosticDetail;
}

export interface MemoResolution {
  readonly generate: readonly MemoReported[];
  readonly resolve: readonly MemoReported[];
  readonly reads: readonly string[];
  readonly context: string;
  readonly owner: string;
  readonly resolver: number;
  readonly at: number;
  readonly autoGlobals: readonly string[];
  readonly declares: readonly string[];
  readonly localScopes: ReadonlyMap<string, boolean>;
  readonly fieldWrites: readonly string[];
}

export class StatementMemoRetry extends Error {
  constructor(
    readonly entries: readonly StatementMemoEntry[],
    readonly reason: string,
  ) {
    super(`A statement served from its memo has to be lowered again: ${reason}`);
  }
}

export interface StatementMemoHost {
  enabled: boolean;
  serving: boolean;
  usable(entry: StatementMemoEntry): boolean;
  provisional?: boolean;
}

export const REUSE_WITHOUT_STORY: StatementMemoHost = {
  enabled: true,
  serving: true,
  usable: () => true,
};

export interface MemoStats {
  lowered: number;
  served: number;
  carried: number;
  loweredAt: number[];
  topLevelAt: number[];
  rebuilt?: { from: number; to: number };
}

export const noMemoStats = (): MemoStats => ({
  lowered: 0,
  served: 0,
  carried: 0,
  loweredAt: [],
  topLevelAt: [],
});

export interface PendingMemo {
  shape: StatementShape;
  syntax: string;
  recording: ContextRecording;
  block: CompiledBlock | undefined;
  from: number;
  line: number;
  endLine: number;
  holdsBlock: boolean;
  pushed?: InkDiagnostic[];
  nested?: { at: number; reads: ContextRead[] }[];
  nestedLoweringReads?: MemoLoweringRead[];
}
