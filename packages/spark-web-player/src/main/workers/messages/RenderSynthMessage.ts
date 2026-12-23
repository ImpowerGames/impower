import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";

export const TRACK_POINTS = 2048;

export interface RenderSynthParams {
  synth: Synth;
  sampleRate: number;
}

export interface RenderSynthResult {
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
  envelope: number[];
  pitch: number[];
}

export const RenderSynthMessage = new MessageProtocolRequestType<
  "player/renderSynth",
  RenderSynthParams,
  RenderSynthResult
>("player/renderSynth");
