import type { PlainText, Worded } from "../compiler/types/diagnosticTypes";

export type AttributeSelection = Record<string, string>;

export const CONFLICTING_DEFAULTS_CODE = "conflicting-defaults";

export interface AttributePlace {
  path?: string;
  layer?: string;
  folder?: string;
  attribute?: string;
  group?: string;
}

export type AttributeDiagnostic = AttributePlace & Worded<{ code: string; message: PlainText; severity: "warning" | "error" }>;

export interface LayerCondition {
  group: string;
  options: string[];
}

export interface ParsedLayerName {
  label: string;
  conditions: LayerCondition[];
  default: boolean;
  diagnostics: AttributeDiagnostic[];
}

export interface AttributeLayerInput {
  key: string;
  name: string;
  parent?: string;
  id?: string;
}

export interface AttributeLayer extends AttributeLayerInput {
  parent: string;
  parsed: ParsedLayerName;
}

export interface AttributeFolder {
  name: string;
  parent?: string;
  defaults: Record<string, string[]>;
  options: Record<string, string[]>;
}

export interface AttributeVocabulary {
  version: number;
  layers: AttributeLayer[];
  folders: Record<string, AttributeFolder>;
  groups: Record<string, { options: string[]; switch: boolean }>;
  diagnostics: AttributeDiagnostic[];
}
