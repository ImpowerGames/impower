import type { SaveValues } from "@impower/sparkdown/src/program/saveValueSet";

export interface SceneArrival {
  readonly entry: SaveValues;
  readonly draw: number;
  readonly turn: number;
  readonly visitedAt: Readonly<Record<string, number>>;
}
