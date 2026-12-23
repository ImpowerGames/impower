import type { ProgramAddress } from "../compiler/types/programAddress";

export type LogLevel = "info";

export interface Host {
  log(level: LogLevel, text: string, at: ProgramAddress | null): void;
  unixTime(): number;
  clock(): number;
  localOffset(unixTime: number): number;
  toggleConsole(open: boolean): void;
  progress(at: ProgramAddress | null): void;
}
