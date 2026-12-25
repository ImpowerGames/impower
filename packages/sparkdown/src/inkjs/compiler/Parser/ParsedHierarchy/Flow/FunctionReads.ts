import type { ParsedObject } from "../Object";

export interface Reference {
  readonly name: string;
  readonly member?: string | null | undefined;
}

export interface Changes {
  readonly names: readonly string[];
  readonly tables: readonly Reference[];
  readonly parameters: readonly number[];
  readonly self: boolean;
  readonly isUntraced: boolean;
  readonly anyTableReached: boolean;
}

export type Held = Reference | { readonly parameter: number } | "self" | "own" | null;

export interface GivenCall {
  readonly name: string;
  readonly receiver?: Held;
  readonly given: readonly Held[];
}

export interface FunctionReads {
  readonly references: readonly Reference[];
  readonly changes: Changes;
  readonly calls: readonly GivenCall[];
  readonly callsValues: boolean;
  readonly isUnread: boolean;
  readonly namesAll: boolean;
}

const readsByFunction = new WeakMap<ParsedObject, FunctionReads>();

export const recordFunctionReads = (flow: ParsedObject, reads: FunctionReads): void => {
  readsByFunction.set(flow, reads);
};

export const functionReadsOf = (flow: ParsedObject): FunctionReads | undefined => readsByFunction.get(flow);
