import { playsForward } from "../../../spark-engine/src/game/modules/ui/utils/playsForward";

export const startAtOpacity = (animation: Animation, from: string): void => {
  const effect = animation.effect as KeyframeEffect | null;
  const keyframes = effect?.getKeyframes?.() ?? [];
  if (!effect || !keyframes.some((keyframe) => "opacity" in keyframe)) {
    return;
  }
  const first = playsForward(effect.getTiming().direction, 0) ? 0 : 1;
  if (keyframes.some((keyframe) => keyframe.computedOffset === first && "opacity" in keyframe)) {
    return;
  }
  const led = keyframes.map(({ computedOffset, ...keyframe }): Keyframe => ({ ...keyframe, offset: computedOffset }));
  led.splice(first === 0 ? 0 : led.length, 0, { offset: first, opacity: from });
  effect.setKeyframes(led);
};
