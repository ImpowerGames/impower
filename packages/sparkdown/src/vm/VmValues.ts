import type { Done, Failed } from "./Failed";
import type { TableId, Value, ValueMap, ValueRef } from "./Value";

export interface GlobalRead extends Done {
  readonly value: Value;
}

export type GlobalFailure = { readonly kind: "unknownGlobal" };

export type SetGlobalFailure =
  | { readonly kind: "unknownGlobal" }
  | { readonly kind: "constant" };

export type HostFieldPath = readonly [
  global: string,
  field: string,
  ...fields: string[],
];

export type SetHostFieldFailure =
  | { readonly kind: "unknownGlobal" }
  | { readonly kind: "notTable"; readonly depth: number };

export type GlobalPath = readonly [global: string, ...fields: string[]];

export interface DefineOfRead extends Done {
  readonly type: string | null;
  readonly name: string;
}

export type DefineOfFailure =
  | { readonly kind: "unknownGlobal" }
  | { readonly kind: "staleTable" }
  | { readonly kind: "notTable"; readonly depth: number }
  | { readonly kind: "notDefined" };

export interface Define {
  readonly type: string | null;
  readonly name: string;
  readonly within: readonly string[];
  readonly levels: readonly ValueMap[];
}

export interface TableEntry {
  readonly key: string | number;
  readonly value: ValueRef;
}

export interface VmValues {
  global(name: string): GlobalRead | Failed<GlobalFailure>;
  setGlobal(name: string, value: Value): Done | Failed<SetGlobalFailure>;
  setHostField(
    path: HostFieldPath,
    value: Value,
  ): Done | Failed<SetHostFieldFailure>;
  defines(): readonly Define[];
  defineOf(table: GlobalPath | TableId): DefineOfRead | Failed<DefineOfFailure>;
  entries(table: TableId): readonly TableEntry[] | null;
  holdRef(ref: ValueRef): boolean;
  releaseRef(ref: ValueRef): void;
}
