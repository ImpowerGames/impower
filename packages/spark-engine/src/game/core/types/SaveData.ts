import type { Ending } from "@impower/sparkdown/src/vm";
import type { DocumentLocation } from "./DocumentLocation";
import type { Instructions } from "./Instructions";

export interface SaveData {
  modules: Record<string, any>;
  context: any;
  story: string;
  runtime: string;
  simulatedFrom?: string | null;
  consoleOpen?: boolean;
  shown?: Instructions;
  beat?: string;
  watchedCells?: { dataId: string; savedAs: number; lineage: number }[];
  ending?: Ending;
  endingError?: { message: string; location: DocumentLocation };
}
