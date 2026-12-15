import type { StoryPart } from "../../../sparkdown/src/display/storyParts";
import type { PrintedRowSide } from "./LineOptions";
import { ScreenplayTokenType } from "./ScreenplayTokenType";

export interface ScreenplayToken {
  tag: ScreenplayTokenType;
  id?: string;
  text?: string;
  styled?: StoryPart[];
  scene?: string | number;
  position?: "l" | "r";
  prefix?: string;
  suffix?: string;
  from?: number;
  continued?: boolean;
  source?: number[];
  at?: number[];
  row?: PrintedRowSide;
  alternative?: boolean[];
}
