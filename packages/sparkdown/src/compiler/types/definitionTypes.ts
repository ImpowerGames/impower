export type OpenMark = true | "typed";

export interface WrittenNames {
  unknown?: true;
  kinds?: readonly string[];
  keys?: { [key: string]: WrittenNames };
  items?: WrittenNames;
  open?: WrittenNames;
}

export interface DefinitionShape {
  declares?: "own" | "within";
  open?: OpenMark;
  precedesOpenMark?: true;
  keys?: { [key: string]: DefinitionShape };
  items?: DefinitionShape;
  keyed?: true;
  written?: WrittenNames;
  openWritten?: WrittenNames;
}

export interface DefinitionLayer {
  parents?: readonly string[];
  shape?: DefinitionShape;
}

export interface DefinitionLayers {
  builtin?: DefinitionLayer;
  project?: DefinitionLayer;
  amended?: DefinitionLayer;
}

export type DefinitionLayersByName = { [type: string]: { [name: string]: DefinitionLayers } };

export type DefinitionLayerByName = { [type: string]: { [name: string]: DefinitionLayer } };

export type AmendMode = "override" | "replace";

export type DefineKeyword = AmendMode | "define";

export interface WrittenValue {
  property: string;
  key: string;
  written: string;
  line: string;
  value: unknown;
  table?: boolean;
  runtime?: boolean;
  nil?: boolean;
}

export type OwnValues = boolean | { [key: string]: OwnValues };

export interface DefinitionValues {
  given: OwnValues;
  kept: OwnValues;
}

export type ClearedKeys = { [key: string]: true | ClearedKeys };

export interface WrittenValues {
  type: string;
  name: string;
  mode?: AmendMode;
  values: readonly WrittenValue[];
  inner?: readonly WrittenValue[];
  own?: OwnValues;
  keys?: OwnValues;
}

export interface DefinitionTarget {
  readonly type: string;
  readonly name: string;
}

export interface DefinitionAmendment {
  mode: AmendMode;
  type: string;
  name: string;
  struct: Record<string, unknown>;
  cleared?: ClearedKeys;
  variables?: Record<string, unknown>;
  tree?: true;
}

export interface RedefinedBlockLookup {
  has(uri: string, from: number): boolean;
}
