import type { LoopShape } from "../compiler/lower/memo/statementShape";
import type { Choice } from "../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import type { Gather } from "../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import type { ProgramLabel } from "./ProgramEmitter";

export interface ChooseState {
  entries: {
    choice: Choice;
    label: ProgramLabel;
    symbol: number;
    named: boolean;
    body: object | undefined;
    scopes: number;
    join: ProgramLabel | null;
  }[];
  clauses: {
    label: ProgramLabel;
    gather: Gather;
    scopes: number;
    join: ProgramLabel | null;
  }[];
  join: ProgramLabel | null;
  end: ProgramLabel;
}

export interface InlineLoop {
  loop: LoopShape;
  scopes: number;
  exit: ProgramLabel;
  next: ProgramLabel;
}

export interface BlockState {
  entered: boolean;
  flags: number;
  scopes: number;
  resume: ProgramLabel;
  break: ProgramLabel | null;
}
