import type { ProgramAddress } from "../compiler/types/programAddress";

export type LogLevel = "info";

export interface Host {
  log(level: LogLevel, text: string, at: ProgramAddress | null): void;
  unixTime(): number;
  clock(): number;
  localOffset(unixTime: number): number;
  progress(at: ProgramAddress | null): void;
}
