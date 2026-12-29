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
}

export interface StreamRestart {
  carried: number;
  closed?: true;
}

export interface StreamState {
  entries: StreamEntry[];
  current: number;
  next?: number;
  reserved?: number;
  cleared?: number;
  restart?: StreamRestart;
  key?: string;
  beat?: number;
  absorbed?: StreamEntry[];
  after?: StreamEntry;
  joined?: StreamEntry;
  ended?: true;
  stack?: "top" | "bottom";
  styles?: Record<number, Record<string, Record<string, string>>>;
  attributes?: Record<number, Record<string, Record<string, string>>>;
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
