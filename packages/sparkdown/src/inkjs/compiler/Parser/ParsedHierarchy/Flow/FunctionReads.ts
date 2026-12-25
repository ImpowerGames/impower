import type { ParsedObject } from "../Object";

export interface Reference {
  readonly name: string;
  readonly member?: string | null | undefined;
}

export interface Changes {
  readonly names: readonly string[];
  readonly tables: readonly Reference[];
  readonly parameters: readonly number[];
  readonly anyTableReached: boolean;
}

export interface GivenCall {
  readonly name: string;
  readonly given: readonly (Reference | { readonly parameter: number } | null)[];
}

export interface FunctionReads {
  readonly references: readonly Reference[];
  readonly changes: Changes;
  readonly calls: readonly GivenCall[];
  readonly isUnread: boolean;
  readonly namesAll: boolean;
}

const readsByFunction = new WeakMap<ParsedObject, FunctionReads>();

export const recordFunctionReads = (flow: ParsedObject, reads: FunctionReads): void => {
  readsByFunction.set(flow, reads);
};

export const functionReadsOf = (flow: ParsedObject): FunctionReads | undefined => readsByFunction.get(flow);
