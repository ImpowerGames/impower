type Animated = Element & { getAnimations?: (options?: { subtree?: boolean }) => globalThis.Animation[] };

export const animationsOf = (el: Element, subtree = false): globalThis.Animation[] =>
  (el as Animated).getAnimations?.({ subtree }) ?? [];

export const standsStill = ({ playState, playbackRate }: globalThis.Animation): boolean => playState === "paused" || playbackRate === 0;

const lengthLeft = (animation: globalThis.Animation): number => {
  const end = Number(animation.effect?.getComputedTiming().endTime);
  return !Number.isFinite(end) || animation.playState === "finished" || animation.playState === "idle"
    ? 0
    : (end - Number(animation.currentTime ?? 0)) / Math.abs(animation.playbackRate || 1);
};

export const remainingMs = (el: Element, subtree: boolean): number =>
  Math.max(
    0,
    ...animationsOf(el, subtree).map((animation) => {
      const left = lengthLeft(animation);
      return left !== 0 && standsStill(animation) ? Infinity : left;
    }),
  );

export const endAfter = (animation: globalThis.Animation, now: number, frame: number, waits: boolean): number => {
  const left = lengthLeft(animation);
  if (!(left > 0) || (standsStill(animation) && !waits)) {
    return 0;
  }
  return (waits || animation.pending ? frame : now) + left;
};
