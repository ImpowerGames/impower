import type { Instructions } from "../../types/Instructions";

export const isScreenLine = (queued: readonly Instructions[]): boolean => {
  const beat = queued[0];
  return (
    queued.length === 1 &&
    beat?.layout != null &&
    !beat.text &&
    !beat.load?.length &&
    !beat.cutscene?.length &&
    !beat.choices?.length
  );
};

export const isOnLineAfter = (screenLine: Instructions, beat: Instructions | undefined): beat is Instructions => {
  const above = screenLine.source;
  const below = beat?.source;
  return (
    Boolean(beat?.text) &&
    !beat?.load?.length &&
    !beat?.cutscene?.length &&
    above != null &&
    below != null &&
    above[0] === below[0] &&
    above[3] + 1 === below[1]
  );
};
