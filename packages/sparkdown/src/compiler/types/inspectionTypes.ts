import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { AnnotatedRangeValue, Range, ValidationMark } from "./diagnosticTypes";
import type { AmendMode } from "./definitionTypes";
import type { DiagnosticDocument } from "./documentTypes";
import type { DefineSite, SparkProgram } from "./programTypes";

export const SYNTH_TYPE = "synth";

export interface DefinitionDeclaration {
  uri: string;
  version: number;
  name: string;
  kind?: string;
  parent?: string;
  amends?: AmendMode;
  property?: string;
  declarationId?: number;
  range: Range;
}

export interface SynthDeclaration extends DefinitionDeclaration {
  defaultSynth?: true;
}

export type FieldValue = number | string | boolean;

export type FieldSetValue =
  | FieldValue
  | readonly FieldSetValue[]
  | { readonly [key: string]: FieldSetValue };

export interface FieldSource {
  kind: "literal" | "expression" | "table" | "list";
  range: Range;
  value?: FieldValue;
}

export type FieldSources = Record<string, FieldSource>;

export type FieldOperation =
  | { kind: "set"; path: readonly string[]; value: FieldSetValue; step?: number }
  | { kind: "insert"; path: readonly string[]; index: number; value: FieldSetValue }
  | { kind: "reset"; path: readonly string[] }
  | { kind: "move"; path: readonly string[]; from: number; to: number };

export interface DefinitionTextEdit {
  range: Range;
  newText: string;
}

export type DefinitionEditResult = { edits: DefinitionTextEdit[] } | { refused: string };

export interface DefinitionPoint {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export type DefinitionTarget = DefinitionDeclaration & {
  inherited?: Record<string, unknown>;
  fields?: FieldSources;
  diagnostic?: string;
  hint?: string;
  unresolved?: true;
  projectRevision?: number;
  scripts?: Record<string, number>;
};

type DefinitionCompilation<T extends DefinitionTarget> = { target: T | null; compileUri: string };

export type DefinitionLookupResult<T extends DefinitionTarget = DefinitionTarget> =
  | T
  | null
  | DefinitionCompilation<T>
  | undefined;

export interface InspectDefinitionResponse<T extends DefinitionTarget = DefinitionTarget> {
  target: T | null;
  compileUri?: string;
  rejected?: true;
}

export type DefinitionResolver = (program: SparkProgram, binding: string) => Record<string, unknown> | undefined;

export type TypedDefinitionResolver = (
  type: string,
  program: SparkProgram,
  binding: string,
) => Record<string, unknown> | undefined;

export function definitionLookupResult<T extends DefinitionTarget>(
  { target, compileUri, rejected }: InspectDefinitionResponse<T>,
): DefinitionLookupResult<T> {
  if (rejected) return undefined;
  return compileUri ? { target, compileUri } : target;
}

export interface SynthCadence {
  letter_pause: number;
  min_syllable_length: number;
}

export type SynthTarget = SynthDeclaration & DefinitionTarget & {
  synth?: Record<string, unknown>;
  defaults?: Record<string, unknown>;
  cadence?: SynthCadence;
};

export type InspectSynthParams = DefinitionPoint;

export type InspectSynthResult = SynthTarget | null;

export type InspectSynthResponse = InspectDefinitionResponse<SynthTarget>;

export type SynthLookupResult = DefinitionLookupResult<SynthTarget>;

export interface SynthHostDocuments {
  get(uri: string): DiagnosticDocument | undefined;
  tree(uri: string): Tree | undefined;
  validationsWithin(uri: string, from: number, to: number): RangeSet<AnnotatedRangeValue<ValidationMark>>;
}

export interface SynthHost {
  documents: SynthHostDocuments;
  schema(): any;
  defaults(): Record<string, unknown> | undefined;
  scriptPath(uri: string, mainUri: string): string;
}

export interface SynthValues {
  resolve(binding: string): Record<string, unknown> | undefined;
  written(site: DefineSite): Record<string, unknown> | undefined;
}
