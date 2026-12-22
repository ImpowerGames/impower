export const endAtStyleOpacity = (animation: Animation, from: string): void => {
  const effect = animation.effect as KeyframeEffect | null;
  const keyframes = effect?.getKeyframes?.() ?? [];
  if (!effect || !keyframes.some((keyframe) => "opacity" in keyframe) || effect.getTiming().direction !== "normal") {
    return;
  }
  const starts = keyframes.some((keyframe) => keyframe.computedOffset === 0 && "opacity" in keyframe);
  const led = keyframes.map(({ computedOffset, opacity, ...keyframe }) => ({
    ...keyframe,
    offset: computedOffset,
    ...(computedOffset < 1 && opacity !== undefined ? { opacity } : {}),
  }));
  effect.setKeyframes([...(starts ? [] : [{ offset: 0, opacity: from }]), ...led] as Keyframe[]);
};
