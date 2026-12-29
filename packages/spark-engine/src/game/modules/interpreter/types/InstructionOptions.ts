import type { StoryPart } from "@impower/sparkdown/src/display/storyParts";

export interface LineOpening {
  over: boolean;
}

export interface InstructionOptions {
  delay?: number;
  opening?: LineOpening;
  inCue?: boolean;
  cueShown?: boolean;
  choice?: boolean;
  character?: string;
  variant?: string;
  spoken?: boolean;
  playsDirectives?: boolean;
  shown?: readonly StoryPart[];
  prefix?: string;
  suffix?: string;
  prefixShown?: boolean;
  queued?: boolean;
}
