import type { PrintedPart } from "../../../sparkdown/src/display/storyParts";
import type { PrintedRowSide } from "./LineOptions";
import { ScreenplayTokenType } from "./ScreenplayTokenType";

export interface ScreenplayToken {
  tag: ScreenplayTokenType;
  id?: string;
  text?: string;
  styled?: PrintedPart[];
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
