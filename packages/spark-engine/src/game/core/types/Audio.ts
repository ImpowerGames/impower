import { type Reference } from "./Reference";

export interface Audio extends Reference<"audio"> {
  src: string;
  volume: number;
  loop?: boolean;
  cues: number[];
  loop_start: number;
  loop_end: number;
}
