import type { StoryEnding } from "@impower/sparkdown/src/program/ProgramStory";
import type { DocumentLocation } from "./DocumentLocation";
import type { Instructions } from "./Instructions";

export interface SaveData {
  modules: Record<string, any>;
  context: any;
  story: string;
  runtime: string;
  simulatedFrom?: string | null;
  shown?: Instructions;
  beat?: string;
  watchedCells?: { dataId: string; savedAs: number; lineage: number }[];
  ending?: StoryEnding;
  endingError?: { message: string; location: DocumentLocation };
}
