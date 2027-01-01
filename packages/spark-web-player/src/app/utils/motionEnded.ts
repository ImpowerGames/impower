export interface RunningAnimation {
  readonly playState: string;
  readonly effect: { getComputedTiming(): { iterations?: number | null; currentIteration?: number | null } } | null;
}

export const scriptDriven = (animation: object): boolean =>
  !("transitionProperty" in animation) && !("animationName" in animation);

export const playedAnimations = (overlay: HTMLElement | null | undefined): globalThis.Animation[] => {
  const doc = overlay?.ownerDocument as (Document & { getAnimations?: () => globalThis.Animation[] }) | undefined;
  if (!overlay || typeof doc?.getAnimations !== "function") {
    return [];
  }
  return doc.getAnimations().filter((animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    return scriptDriven(animation) && target != null && overlay.contains(target);
  });
};

export const animationEnded = (animation: RunningAnimation): boolean => {
  if (animation.playState !== "running") {
    return true;
  }
  const timing = animation.effect?.getComputedTiming();
  if (!timing) {
    return true;
  }
  return timing.iterations === Infinity && (timing.currentIteration ?? 0) >= 1;
};

export const untilMotionEnds = async (
  stopped: () => boolean,
  waiting: () => boolean,
  animations: () => readonly RunningAnimation[],
  nextFrame: () => Promise<unknown>,
  quietFrames = 2,
): Promise<void> => {
  let quiet = 0;
  while (quiet < quietFrames && !stopped()) {
    await nextFrame();
    quiet = !waiting() && animations().every(animationEnded) ? quiet + 1 : 0;
  }
};
