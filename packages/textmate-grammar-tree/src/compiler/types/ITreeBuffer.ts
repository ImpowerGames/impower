import type { TreeBuffer } from "@lezer/common";

export interface ITreeBuffer {
  readonly buffer: Uint16Array;
  readonly length: number;
  tree?: TreeBuffer;
}
