import type { ProgramAddress } from "../compiler/types/programAddress";
import type { Diagnostic } from "./Diagnostic";

export type LogLevel = "info";

export interface Host {
  log(
    level: LogLevel,
    text: string,
    at: ProgramAddress | null,
    warnedBefore: readonly Diagnostic[],
  ): void;
  unixTime(): number;
  clock(): number;
  localOffset(unixTime: number): number;
  toggleConsole(open: boolean): void;
  progress(at: ProgramAddress | null): void;
}
