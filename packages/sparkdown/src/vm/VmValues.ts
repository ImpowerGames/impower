import type { Done, Failed } from "./Failed";
import type { TableId, Value, ValueMap, ValueRef } from "./Value";

export interface GlobalRead extends Done {
  readonly value: Value;
}

export type GlobalFailure = { readonly kind: "unknownGlobal" };

export type SetGlobalFailure =
  | { readonly kind: "unknownGlobal" }
  | { readonly kind: "constant" };

export type SetFieldFailure =
  | { readonly kind: "unknownGlobal" }
  | { readonly kind: "notTable"; readonly depth: number }
  | { readonly kind: "frozen" };

export interface Define {
  readonly type: string | null;
  readonly name: string;
  readonly levels: readonly ValueMap[];
}

export interface TableEntry {
  readonly key: string | number;
  readonly value: ValueRef;
}

export interface VmValues {
  global(name: string): GlobalRead | Failed<GlobalFailure>;
  setGlobal(name: string, value: Value): Done | Failed<SetGlobalFailure>;
  setField(
    path: readonly string[],
    value: Value,
  ): Done | Failed<SetFieldFailure>;
  defines(): readonly Define[];
  entries(table: TableId): readonly TableEntry[] | null;
}
