import type { AstExpr, AstExprIndexName, AstLocal, AstStatBlock } from "../compiler/typecheck/luau/Ast";

export type AnalysisMode = "strict" | "nonstrict" | "nocheck";
export type AnalysisStatus = "ok" | "cancelled" | "deadline" | "memory-limit" | "error" | "requires-reset";
export interface AnalysisConfiguration {
  mode: AnalysisMode;
  typeFunctionHeapBytes?: number;
}
export interface AnalysisPosition { line: number; column: number }
export interface AnalysisRange { start: AnalysisPosition; end: AnalysisPosition }
export interface AnalysisDiagnostic {
  module: string;
  documentVersion: number;
  code: number;
  kind: string;
  unknownGlobal?: string;
  unknownType?: string;
  missed?: AnalysisMissedField;
  message: string;
  range: AnalysisRange;
}
export interface AnalysisMissedField { key: string; owners: { name: string; path: string[] }[] }
export interface AnalysisUndeclaredProperty {
  module: string;
  kind: string;
  type: string;
  path: string[];
  added?: string[];
  kinds?: string[];
  key: string;
  range: AnalysisRange;
}
export interface AnalysisDocument { module: string; version: number; source: string }
export interface AnalysisDefinition { name: string; version: number; source: string }
export interface AnalysisUnitContext { name: string; mode: AnalysisMode; prelude?: string; onlyDefinitions?: boolean }
export interface StoryRead { at: number; expr: AstExpr; displayed: boolean; locals: ReadonlyMap<string, AstLocal>; firstLine: number }
export interface UnfinishedStoryRead { at: number; unfinished: AstExpr; members: readonly AstExprIndexName[]; locals: ReadonlyMap<string, AstLocal>; firstLine: number }
export interface ForgottenLocals { at: number; forgotten: readonly AstLocal[] }
export type StoryStatement = StoryRead | UnfinishedStoryRead | ForgottenLocals;
export type StoryStatements = ReadonlyMap<AstStatBlock, readonly StoryStatement[]>;
export interface AnalysisUnit extends AnalysisUnitContext { version: number; source: string; root: AstStatBlock; firstLine?: number; story?: StoryStatements }
export interface AnalysisProgramNames { values: readonly string[]; types: readonly string[] }
export interface AnalysisUpdate {
  projectVersion: number;
  documents?: AnalysisDocument[];
  removeDocuments?: string[];
  definitions?: AnalysisDefinition[];
  removeDefinitions?: string[];
  configuration?: AnalysisConfiguration;
  units?: AnalysisUnit[];
  unitContexts?: AnalysisUnitContext[];
  removeUnits?: string[];
  programNames?: AnalysisProgramNames;
  definitionShapes?: Readonly<Record<string, string>>;
}
export interface AnalysisTiming {
  initializationMs: number;
  conversionMs: number;
  checkingMs: number;
  encodingMs: number;
  transferMs: number;
  totalMs: number;
  inputBytes: number;
  outputBytes: number;
  linearMemoryBytes: number;
}
export interface AnalysisOutcome {
  sessionId: string;
  status: AnalysisStatus;
  projectVersion: number;
  message?: string;
  timings: AnalysisTiming;
  diagnostics?: AnalysisDiagnostic[];
  decodedUnits?: number;
}
export interface AnalysisRequest { deadlineMs?: number; signal?: AbortSignal }
export interface AnalysisHandle { sessionId: string; module: string; documentVersion: number; projectVersion: number }
export interface AnalysisCheckResult extends AnalysisOutcome {
  diagnostics: AnalysisDiagnostic[];
  replacementDocuments: AnalysisHandle[];
  documents: AnalysisHandle[];
  checkedModules: number;
}
export interface AnalysisUnitDiagnostics {
  name: string;
  version: number;
  diagnostics: AnalysisDiagnostic[];
  undeclared: AnalysisUndeclaredProperty[];
  unchecked?: { failure?: string };
}
export interface AnalysisUnitsResult extends AnalysisOutcome {
  units: AnalysisUnitDiagnostics[];
  checkedUnits: number;
  reusedUnits: number;
  parsedModules: number;
}
export interface AnalysisQueryResult extends AnalysisOutcome { type: string | null; truncated: boolean; written: boolean }
export interface AnalysisCursor extends AnalysisPosition { tokenBefore: AnalysisPosition; tokenAfter?: AnalysisPosition }
export type AnalysisCompletionContext = "unknown" | "expression" | "statement" | "property" | "type" | "keyword" | "string" | "hotComment";
export interface AnalysisCompletion {
  name: string;
  kind: "property" | "binding" | "keyword" | "string" | "type" | "module" | "generatedFunction" | "requirePath" | "hotComment";
  type: string | null;
  truncated: boolean;
  typeCorrect: "none" | "correct" | "correctFunctionResult";
  parens: "none" | "cursorAfter" | "cursorInside";
  wrongIndexType: boolean;
  indexedWithSelf: boolean;
  deprecated: boolean;
  replaceDotWithColon: boolean;
  insertText?: string;
}
export interface AnalysisCompletionsResult extends AnalysisOutcome { context: AnalysisCompletionContext; entries: AnalysisCompletion[] }
export interface AnalysisProject {
  readonly projectVersion: number;
  readonly initialization: AnalysisTiming;
  readonly unitsChecked: boolean;
  update(update: AnalysisUpdate, request?: AnalysisRequest): Promise<AnalysisOutcome>;
  check(module: string, request?: AnalysisRequest): Promise<AnalysisCheckResult>;
  queryType(handle: AnalysisHandle, position: AnalysisPosition, maxLength?: number, request?: AnalysisRequest): Promise<AnalysisQueryResult>;
  queryCompletions(handle: AnalysisHandle, position: AnalysisPosition, maxLength?: number, request?: AnalysisRequest): Promise<AnalysisCompletionsResult>;
  checkUnits(request?: AnalysisRequest): Promise<AnalysisUnitsResult>;
  queryUnitType(name: string, version: number, position: AnalysisPosition, maxLength?: number, request?: AnalysisRequest): Promise<AnalysisQueryResult>;
  queryUnitCompletions(name: string, version: number, cursor: AnalysisCursor, maxLength?: number, request?: AnalysisRequest): Promise<AnalysisCompletionsResult>;
  reset(request?: AnalysisRequest): Promise<AnalysisOutcome>;
  dispose(): Promise<void>;
}
export interface AnalysisBackend {
  createProject(configuration: AnalysisConfiguration, request?: AnalysisRequest): Promise<AnalysisProject>;
}
