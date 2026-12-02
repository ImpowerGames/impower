import type { TestSequencer, TestSequencerConstructor, Vitest, WorkspaceSpec } from "vitest/node";

export declare const DURATIONS_FILE: string;
export declare const DURATION_SHARDS_ENV: string;
export type Durations = Record<string, Record<string, number>>;
export declare function readDurations(file?: string): Durations;
export declare function fallbackWeight(known: Record<string, number>): number;
export declare function weigh<T = string>(
  items: readonly T[],
  known: Record<string, number>,
  fileOf?: (item: T) => string,
): { item: T; file: string; weight: number }[];
export declare function partition<T = string>(
  items: readonly T[],
  known: Record<string, number>,
  count: number,
  fileOf?: (item: T) => string,
): { files: T[]; load: number }[];
export declare class DurationSequencer implements TestSequencer {
  constructor(ctx: Vitest);
  shard(files: WorkspaceSpec[]): Promise<WorkspaceSpec[]>;
  sort(files: WorkspaceSpec[]): Promise<WorkspaceSpec[]>;
}
export declare function durationShards(env?: Record<string, string | undefined>): { sequencer?: TestSequencerConstructor };
