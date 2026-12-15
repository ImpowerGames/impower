import type { ProgramAddress } from "../compiler/types/ProgramAddress";

export type LogLevel = "info";

export interface Host {
  log(level: LogLevel, text: string): void;
  unixTime(): number;
  clock(): number;
  localOffset(unixTime: number): number;
  progress(at: ProgramAddress | null): void;
}
