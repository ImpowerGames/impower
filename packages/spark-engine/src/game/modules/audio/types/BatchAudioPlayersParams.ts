import type { AudioPlayerUpdate } from "./AudioPlayerUpdate";

export interface BatchAudioPlayersParams {
  channel: string;
  updates: AudioPlayerUpdate[];
  time?: number;
}
