import type { StoredCheckpoint } from "@impower/spark-engine/src/game/core/classes/CheckpointStore";

export interface StandingDisplay {
  game: unknown;
}

export function workerBeatOnly(
  standing: StandingDisplay | undefined,
  display: {
    game: unknown;
    fresh: boolean;
    checkpoint: string | StoredCheckpoint | undefined;
  },
): true | string {
  if (display.fresh) {
    return "fresh";
  }
  if (!standing || standing.game !== display.game) {
    return "unshown";
  }
  if (!display.checkpoint) {
    return "checkpoint";
  }
  return true;
}
