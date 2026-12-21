import type { StoryText } from "./StoryPart";

export type Scalar = null | boolean | number | string;

export type Value = Scalar | readonly Value[] | ValueMap;

export interface ValueMap {
  readonly [key: string]: Value;
}

export type TableId = number;

export type FunctionId = number;

export type ValueRef =
  | { readonly kind: "value"; readonly value: Scalar }
  | { readonly kind: "text"; readonly text: StoryText }
  | { readonly kind: "table"; readonly table: TableId }
  | { readonly kind: "function"; readonly function: FunctionId };

export type Argument =
  | { readonly kind: "value"; readonly value: Value }
  | { readonly kind: "text"; readonly text: StoryText }
  | { readonly kind: "table"; readonly table: TableId }
  | { readonly kind: "function"; readonly function: FunctionId };

export type Literal = Scalar | LiteralTable;

export interface LiteralTable {
  entries: LiteralEntry[];
  partial?: boolean;
}

export type LiteralEntry =
  | { value: Literal }
  | { key: Exclude<Literal, null>; value: Literal };
