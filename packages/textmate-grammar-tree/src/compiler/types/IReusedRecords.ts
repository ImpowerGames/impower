import type { Tree } from "@lezer/common";
import type { Chunk } from "../classes/Chunk";

export interface IReusedRecords {
  readonly members: readonly Chunk[];
  readonly length: number;
  tree?: Tree;
  maxBufferLength?: number;
}
