export type Scalar = null | boolean | number | string;

export type Value = Scalar | readonly Value[] | ValueMap;

export interface ValueMap {
  readonly [key: string]: Value;
}

export type TableId = number;

export type ValueRef =
  | { readonly kind: "value"; readonly value: Scalar }
  | { readonly kind: "table"; readonly table: TableId }
  | { readonly kind: "function" };

export type Argument =
  | { readonly kind: "value"; readonly value: Value }
  | { readonly kind: "table"; readonly table: TableId }
  | { readonly kind: "function" };

export type Literal = Scalar | LiteralTable;

export interface LiteralTable {
  readonly entries: readonly LiteralEntry[];
  readonly partial?: boolean;
}

export type LiteralEntry =
  | { readonly value: Literal }
  | { readonly key: Exclude<Literal, null>; readonly value: Literal };
