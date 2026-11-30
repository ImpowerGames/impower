import type { TableId } from "./Value";

export type Tracking = "on" | "off";

export interface WriteSummary {
  readonly globals: readonly string[];
  readonly tables: readonly TableId[];
  readonly captures: number;
  readonly visits: readonly number[];
  readonly calls: number;
  readonly random: boolean;
}

export interface VmWriteTracking {
  trackWrites(tracking: Tracking): void;
  takeWriteSummary(): WriteSummary;
}
