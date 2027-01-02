import type { HeldState } from "../../../core/saves/checkpointBody";
import type { Instructions } from "../../../core/types/Instructions";
import { sameFields } from "../../../core/utils/sameItems";
import type { InterpreterState } from "./BeatQueueStore";

export interface QueueState {
  readonly buffer?: readonly object[];
  readonly [field: string]: unknown;
}

export const heldQueue = (state: QueueState, beats = state.buffer): HeldState =>
  beats ? { state: { ...state, buffer: [] }, parts: [{ path: ["buffer"], items: beats }] } : { state, parts: [] };

export class QueueCopies {
  protected readonly _copies = new WeakMap<Instructions, Instructions>();

  copyState({ buffer, ...rest }: InterpreterState): InterpreterState {
    return { ...structuredClone(rest), ...(buffer && { buffer: this.copyBeats(buffer) }) };
  }

  heldState(state: InterpreterState): HeldState {
    return heldQueue({ ...state }, state.buffer && this.copyBeats(state.buffer));
  }

  protected copyBeats(beats: readonly Instructions[]): Instructions[] {
    const last = beats.at(-1);
    return beats.map((beat) => {
      if (beat === last || beat.layout) {
        return structuredClone(beat);
      }
      const known = this._copies.get(beat);
      if (known && sameFields(known, beat)) {
        return known;
      }
      const copy = { ...beat };
      this._copies.set(beat, copy);
      return copy;
    });
  }
}
