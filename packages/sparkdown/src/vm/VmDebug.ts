import type { ProgramAddress } from "../compiler/types/ProgramAddress";
import type { Done, Failed } from "./Failed";
import type { FunctionId, Literal, TableId, ValueRef } from "./Value";

export interface Watch {
  readonly scope: string | null;
  readonly name: string;
}

export type Break =
  | { readonly kind: "address"; readonly address: ProgramAddress }
  | { readonly kind: "write"; readonly watch: number };

export interface WatchedCapture {
  readonly watch: number;
  readonly savedAs: number;
  readonly lineage: number;
}

export interface ThreadInfo {
  readonly id: number;
  readonly current: boolean;
}

export interface Frame {
  readonly kind: "tunnel" | "function" | "call";
  readonly name: string;
  readonly scope: string;
  readonly address: ProgramAddress | null;
}

export type VariableScope =
  | { readonly kind: "globals" }
  | { readonly kind: "frame"; readonly thread: number; readonly frame: number };

export interface Variable {
  readonly name: string;
  readonly value: ValueRef;
}

export type SetVariableFailure =
  | { readonly kind: "noSuchFrame" }
  | { readonly kind: "unknownVariable" }
  | { readonly kind: "constant" }
  | { readonly kind: "boundElsewhere" };

export type SetEntryFailure =
  | { readonly kind: "staleTable" }
  | { readonly kind: "frozen" }
  | { readonly kind: "nanKey" };

export interface VmDebug {
  setWatches(watches: readonly Watch[]): void;
  threads(): readonly ThreadInfo[];
  frames(thread: number): readonly Frame[] | null;
  variables(scope: VariableScope): readonly Variable[] | null;
  functionName(fn: FunctionId): string | null;
  setVariable(
    scope: VariableScope,
    name: string,
    value: Literal,
  ): Done | Failed<SetVariableFailure>;
  setEntry(
    table: TableId,
    key: string | number,
    value: Literal,
  ): Done | Failed<SetEntryFailure>;
}
