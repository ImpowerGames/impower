import type { ParsedObject } from "../Object";

export interface Reference {
  readonly name: string;
  readonly member?: string | null | undefined;
}

export interface FunctionReads {
  readonly references: readonly Reference[];
  readonly namesAll: boolean;
}

const readsByFunction = new WeakMap<ParsedObject, FunctionReads>();

export const recordFunctionReads = (flow: ParsedObject, reads: FunctionReads): void => {
  readsByFunction.set(flow, reads);
};

export const functionReadsOf = (flow: ParsedObject): FunctionReads | undefined => readsByFunction.get(flow);
