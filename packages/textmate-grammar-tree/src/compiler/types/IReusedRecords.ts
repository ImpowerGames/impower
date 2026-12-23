import type { Tree } from "@lezer/common";
import type { Chunk } from "../classes/Chunk";

export interface IReusedRecords {
  readonly members: readonly Chunk[];
  readonly offsets: Int32Array;
  readonly contents: Int32Array;
  readonly starts: Int32Array;
  readonly length: number;
  previous?: IReusedRecords;
  tree?: Tree;
  maxBufferLength?: number;
}
