import type { StructDefinitionTable } from "../runtime/StructDefinition";
import type { ProgramChunk } from "./ProgramChunk";
import type { RunFile } from "./ProgramRoot";

export const PACKED_PROGRAM_VERSION = 1;

export const NO_BASE = -1;

export interface PackedHeader {
  readonly generation: number;
  readonly id: number;
  readonly since: number;
  readonly base: number;
  readonly counted: number;
  readonly tables: boolean;
  readonly luauEntry: boolean;
}

export interface ListSection<T> {
  readonly base: number;
  readonly items: readonly T[];
}

export interface KeyedRecord<T> {
  readonly key: number;
  readonly value: T;
}

export interface KeyedSection<T> {
  readonly removed: readonly number[];
  readonly records: readonly KeyedRecord<T>[];
}

export interface DefinitionRecord {
  readonly chunk: number;
  readonly offset: number;
  readonly sequence: number;
  readonly kind: number;
  readonly parent: number;
}

export interface SequenceRecord {
  readonly flow: number;
  readonly kind: number;
  readonly owner: number;
  readonly block: number;
  readonly firstLine: number;
  readonly span: number;
  readonly uri: string;
  readonly chunks: readonly number[];
  readonly lineStarts: readonly number[];
}

export interface FlowRecord {
  readonly symbol: number;
  readonly sequence: number;
}

export interface ScriptFlowsRecord {
  readonly uri: string;
  readonly sequences: readonly number[];
}

export interface DeclarationsRecord {
  readonly uri: string;
  readonly sequence: number;
}

export interface PackedSections {
  readonly strings: ListSection<string>;
  readonly numbers: ListSection<number>;
  readonly symbols: ListSection<string>;
  readonly countIds: ListSection<number>;
  readonly symbolRemaps: readonly Int32Array[];
  readonly definitions: KeyedSection<DefinitionRecord>;
  readonly labels: KeyedSection<string>;
  readonly runFiles: KeyedSection<RunFile>;
  readonly sequences: KeyedSection<SequenceRecord>;
  readonly chunks: KeyedSection<ProgramChunk>;
  readonly flows: readonly FlowRecord[];
  readonly scriptFlows: readonly ScriptFlowsRecord[];
  readonly declarations: readonly DeclarationsRecord[];
  readonly initialization: readonly number[];
  readonly constantNames: readonly string[];
  readonly structDefinitions: StructDefinitionTable;
}

export interface PackedProgram {
  readonly header: PackedHeader;
  readonly sections: PackedSections;
}

export interface PackedUpdate {
  readonly header: PackedHeader;
  readonly sections: Partial<PackedSections>;
}
