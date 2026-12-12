import type { DisplayRun } from "@impower/sparkdown/src/display/displayRuns";

export interface InstructionOptions {
  delay?: number;
  choice?: boolean;
  character?: string;
  variant?: string;
  spoken?: boolean;
  playsDirectives?: boolean;
  shown?: readonly DisplayRun[];
}
