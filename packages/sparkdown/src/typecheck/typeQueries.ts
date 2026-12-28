import type { AnalysisCompletion, AnalysisCompletionContext } from "../analysis-backend/contract";
import type { Position, Range } from "../compiler/types/diagnosticTypes";

export type TypeQueryRefusal =
  | { status: "none" }
  | { status: "outdated" }
  | { status: "unavailable"; message: string };

export type TypeQueryResult<T extends object> = ({ status: "ok" } & T) | TypeQueryRefusal;

export interface TypeQueryTarget {
  program: string;
  textDocument: { uri: string; version: number };
}

export interface TypeAt {
  type: string;
  truncated: boolean;
  written: boolean;
  range: Range;
}

export type TypeAtResult = TypeQueryResult<TypeAt>;

export type TypedCompletion = AnalysisCompletion;

export interface CompletionsAt {
  context: AnalysisCompletionContext;
  entries: TypedCompletion[];
}

export type CompletionsAtResult = TypeQueryResult<CompletionsAt>;

export interface TypeAtParams extends TypeQueryTarget {
  position: Position;
  maxLength?: number;
}

export type CompletionsAtParams = TypeAtParams;

export const DEFAULT_TYPE_LENGTH = 4096;

export const COMPLETION_WAIT_MS = 500;

export const DEFAULT_COMPLETION_TYPE_LENGTH = 256;

export const MAX_TYPE_LENGTH = 65536;

export const typeLength = (requested: number | undefined, otherwise = DEFAULT_TYPE_LENGTH): number =>
  requested !== undefined && Number.isFinite(requested) ? Math.min(MAX_TYPE_LENGTH, Math.max(1, Math.floor(requested))) : otherwise;
