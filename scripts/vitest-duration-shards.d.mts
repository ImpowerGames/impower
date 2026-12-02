import type { TestSequencer, Vitest, WorkspaceSpec } from "vitest/node";

export declare const DURATIONS_FILE: string;
export type Durations = Record<string, Record<string, number>>;
export declare function readDurations(file?: string): Durations;
export declare function fallbackWeight(known: Record<string, number>): number;
export declare function weigh(files: readonly string[], known: Record<string, number>): { file: string; weight: number }[];
export declare function partition(
  files: readonly string[],
  known: Record<string, number>,
  count: number,
): { files: string[]; load: number }[];
export declare class DurationSequencer implements TestSequencer {
  constructor(ctx: Vitest);
  shard(files: WorkspaceSpec[]): Promise<WorkspaceSpec[]>;
  sort(files: WorkspaceSpec[]): Promise<WorkspaceSpec[]>;
}
