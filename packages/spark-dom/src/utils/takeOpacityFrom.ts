const KEYFRAME_TIMING = new Set(["offset", "easing", "composite"]);

const neverEnds = (animation: Animation): boolean =>
  !Number.isFinite(Number(animation.effect?.getComputedTiming?.().endTime ?? 0));

export const takeOpacityFrom = (animation: Animation): boolean => {
  const effect = animation.effect as KeyframeEffect | null;
  const keyframes = effect?.getKeyframes?.() ?? [];
  if (!effect || !keyframes.some((keyframe) => "opacity" in keyframe)) {
    return false;
  }
  const kept = keyframes.map(({ computedOffset: _, opacity: __, ...keyframe }) => keyframe as Keyframe);
  effect.setKeyframes(kept);
  if (kept.some((keyframe) => Object.keys(keyframe).some((property) => !KEYFRAME_TIMING.has(property)))) {
    return false;
  }
  if (animation.playState === "finished" || (animation.playState !== "idle" && neverEnds(animation))) {
    animation.cancel();
    return true;
  }
  animation.finished.then(
    () => animation.cancel(),
    () => undefined,
  );
  return false;
};
