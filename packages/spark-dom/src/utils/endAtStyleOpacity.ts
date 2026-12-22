import { playsForward } from "../../../spark-engine/src/game/modules/ui/utils/playsForward";

export const endAtStyleOpacity = (animation: Animation, from: string): void => {
  const effect = animation.effect as KeyframeEffect | null;
  const keyframes = effect?.getKeyframes?.() ?? [];
  if (!effect || !keyframes.some((keyframe) => "opacity" in keyframe)) {
    return;
  }
  const { direction, iterations = 1 } = effect.getTiming();
  if (!Number.isFinite(iterations)) {
    return;
  }
  const first = playsForward(direction, 0) ? 0 : 1;
  const last = playsForward(direction, Math.ceil(iterations) - 1) ? 1 : 0;
  const led = keyframes.map(({ computedOffset, opacity, ...keyframe }) => ({
    ...keyframe,
    offset: computedOffset,
    ...(computedOffset !== last && opacity !== undefined ? { opacity } : {}),
  }));
  if (first !== last && !led.some((keyframe) => keyframe.offset === first && "opacity" in keyframe)) {
    led.splice(first === 0 ? 0 : led.length, 0, { offset: first, opacity: from } as (typeof led)[number]);
  }
  effect.setKeyframes(led as Keyframe[]);
};
