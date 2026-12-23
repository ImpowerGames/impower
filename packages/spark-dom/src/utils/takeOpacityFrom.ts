import { setsProperties } from "../classes/AnimationPlayer";
import { finite } from "../classes/PresencePlayer";

export const takeOpacityFrom = (animation: Animation): boolean => {
  const effect = animation.effect as KeyframeEffect | null;
  const keyframes = effect?.getKeyframes?.() ?? [];
  if (!effect || !keyframes.some((keyframe) => "opacity" in keyframe)) {
    return false;
  }
  const kept = keyframes.map(({ computedOffset: _, opacity: __, ...keyframe }) => keyframe as Keyframe);
  effect.setKeyframes(kept);
  if (setsProperties(kept)) {
    return false;
  }
  if (animation.playState === "finished" || (animation.playState !== "idle" && !finite(animation))) {
    animation.cancel();
    return true;
  }
  animation.finished.then(
    () => animation.cancel(),
    () => undefined,
  );
  return false;
};
