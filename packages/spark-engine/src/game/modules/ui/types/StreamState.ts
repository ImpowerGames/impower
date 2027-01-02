import type { TextInstruction } from "../../../core/types/Instruction";

export interface StreamEntry {
  id?: number;
  template: number;
  templateKey?: string;
  text: Record<string, TextInstruction[]>;
  variant?: string;
  speaker?: string;
  shown?: Record<string, number>;
  carried?: true;
  from?: string;
  left?: readonly string[];
}

export interface StreamRestart {
  carried: number;
  closed?: true;
}

export type SavedEntryValues = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface StreamState {
  entries: readonly StreamEntry[];
  current: number;
  next?: number;
  reserved?: number;
  cleared?: number;
  emptied?: Readonly<Record<string, number>>;
  restart?: StreamRestart;
  key?: string;
  beat?: number;
  absorbed?: StreamEntry[];
  after?: StreamEntry;
  joined?: StreamEntry;
  ended?: true;
  stack?: "top" | "bottom";
  styles?: Record<number, SavedEntryValues>;
  attributes?: Record<number, SavedEntryValues>;
}

export interface DrawnStream extends StreamState {
  emptiedHere?: number;
}

export interface StreamAheadLine {
  text: Record<string, TextInstruction[]>;
  variant?: string;
  speaker?: string;
  passed?: string[];
}

export interface StreamRunState {
  lines: number;
  ends?: true;
  waited?: true;
  unturned?: true;
}
