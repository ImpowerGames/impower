import type { CompiledDirective, CompiledTag } from "../display/storyParts";
import type { StructDefinitionTable } from "../runtime/StructDefinition";
import type { ChunkParts } from "./chunkParts";
import type { ProgramChunk } from "./ProgramChunk";
import type { RunFile } from "./ProgramRoot";

export const PACKED_PROGRAM_VERSION = 5;

export type PackedString = string | Uint8Array;

export const NO_BASE = -1;

export const holdsLabel = (label: string, name: string | undefined): boolean =>
  label !== name;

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

export interface PackedSections {
  readonly strings: ListSection<PackedString>;
  readonly numbers: ListSection<number>;
  readonly symbols: ListSection<string>;
  readonly countIds: ListSection<number>;
  readonly symbolRemaps: readonly Int32Array[];
  readonly kinds: KeyedSection<number>;
  readonly labels: KeyedSection<string>;
  readonly runFiles: KeyedSection<RunFile>;
  readonly sequences: KeyedSection<SequenceRecord>;
  readonly chunks: KeyedSection<ProgramChunk>;
  readonly flowOrder: readonly number[];
  readonly initialization: readonly number[];
  readonly constantNames: readonly string[];
  readonly structDefinitions: StructDefinitionTable;
  readonly chunkParts: KeyedSection<ChunkParts>;
  readonly tags: ListSection<CompiledTag>;
  readonly directives: ListSection<CompiledDirective>;
}

export type KeyedSectionName = {
  [K in keyof PackedSections]: PackedSections[K] extends KeyedSection<unknown> ? K : never;
}[keyof PackedSections];

export type PackedRecord<K extends KeyedSectionName> =
  PackedSections[K] extends KeyedSection<infer T> ? T : never;

export type EncodedSections = {
  readonly [K in keyof PackedSections]: Uint8Array | undefined;
};

export interface PackedProgram {
  readonly header: PackedHeader;
  readonly sections: PackedSections;
}

export interface PackedUpdate {
  readonly header: PackedHeader;
  readonly sections: Partial<PackedSections>;
}
