import { type Reference } from "../../../core/types/Reference";

export interface LayeredAudio extends Reference<"layeredaudio"> {
  assets: (string | Reference<"audio"> | Reference<"synth">)[];
  cues: number[];
  loop_start: number;
  loop_end: number;
}
