import type { SwapGroups } from "../../../src/game/modules/ui/compose/SwapGroups";

export const NO_SWAPS = {
  known: false,
  entered: 0,
  waiting: [],
  arrive: () => {},
  forget: () => {},
  hold: () => {},
  holdsBack: () => false,
  holdsWords: () => false,
  idle: () => undefined,
  keep: (messages) => [...messages],
  keeps: () => false,
  keptPictures: () => [],
  leave: () => undefined,
  leavers: () => [],
  release: () => false,
  sent: () => {},
  settle: () => {},
  still: () => false,
  waits: () => false,
  waitsWith: () => undefined,
} satisfies Partial<SwapGroups>;
