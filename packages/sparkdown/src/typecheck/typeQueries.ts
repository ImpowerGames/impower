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
  range: Range;
}

export type TypeAtResult = TypeQueryResult<TypeAt>;

export interface TypeAtParams extends TypeQueryTarget {
  position: Position;
  maxLength?: number;
}

export const DEFAULT_TYPE_LENGTH = 4096;

export const MAX_TYPE_LENGTH = 65536;

export const typeLength = (requested = DEFAULT_TYPE_LENGTH): number =>
  Number.isFinite(requested) ? Math.min(MAX_TYPE_LENGTH, Math.max(1, Math.floor(requested))) : DEFAULT_TYPE_LENGTH;
