import { PRNG } from "./PRNG";
import type { VmContext } from "./VmContext";

export interface RandomState {
  storySeed: number;
  previousRandom: number;
}

export const drawStoryRandom = (context: VmContext, state: RandomState): number => {
  context.draws += 1;
  const next = new PRNG(state.storySeed + state.previousRandom).next();
  state.previousRandom = next;
  return next;
};
