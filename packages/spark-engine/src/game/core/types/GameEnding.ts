import type { Ending } from "@impower/sparkdown/src/vm";
import type { DocumentLocation } from "./DocumentLocation";

export type GameEndingKind = Ending;

export interface GameEnding {
  kind: GameEndingKind;
  location: DocumentLocation | null;
  error?: {
    message: string;
    location: DocumentLocation;
  };
}
