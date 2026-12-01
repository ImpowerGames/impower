export interface RunningAnimation {
  readonly playState: string;
  readonly effect: { getComputedTiming(): { iterations?: number | null; currentIteration?: number | null } } | null;
}

export const animationEnded = (animation: RunningAnimation): boolean => {
  if (animation.playState === "finished" || animation.playState === "idle") {
    return true;
  }
  const timing = animation.effect?.getComputedTiming();
  if (!timing) {
    return true;
  }
  return timing.iterations === Infinity && (timing.currentIteration ?? 0) >= 1;
};

export const untilMotionEnds = async (
  moving: () => boolean,
  animations: () => readonly RunningAnimation[],
  nextFrame: () => Promise<unknown>,
  quietFrames = 2,
): Promise<void> => {
  let quiet = 0;
  while (quiet < quietFrames) {
    await nextFrame();
    quiet = !moving() && animations().every(animationEnded) ? quiet + 1 : 0;
  }
};
