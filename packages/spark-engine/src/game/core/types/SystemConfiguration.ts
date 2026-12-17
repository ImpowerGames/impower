import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import type { FrameRequestCallback } from "../classes/Clock";
import type { Game } from "../classes/Game";

export interface SystemConfiguration {
  /** The current time in milliseconds. */
  now?: () => number;
  resolve?: (path: string) => string;
  fetch?: (url: string) => Promise<string | ArrayBuffer>;
  log?: (message: unknown, severity: "info" | "warning" | "error") => void;
  setTimeout?: (handler: Function, timeout?: number, ...args: any[]) => number;
  clearTimeout?: (handle: number) => void;
  requestFrame?: (callback: FrameRequestCallback) => number;
  composeBeats?: boolean;
  progress?: (game: Game, at: ProgramAddress | null) => void;
}
