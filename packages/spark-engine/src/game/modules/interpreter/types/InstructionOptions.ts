import type { StoryPart } from "@impower/sparkdown/src/display/storyParts";

export interface InstructionOptions {
  delay?: number;
  followsOpening?: boolean;
  inCue?: boolean;
  choice?: boolean;
  character?: string;
  variant?: string;
  spoken?: boolean;
  playsDirectives?: boolean;
  shown?: readonly StoryPart[];
  prefix?: string;
  suffix?: string;
  prefixShown?: boolean;
}
