import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ContentRecords, ScreenState } from "../state/UIStateStore";

export type ShownValues = ReadonlyMap<string, string | number | boolean | null>;

export interface StandingScreen {
  build: number;
  program: SparkProgram;
  contentOnly: boolean;
  pictures: string[];
  movable?: { values: ShownValues; state: ScreenState; content: ContentRecords };
}
