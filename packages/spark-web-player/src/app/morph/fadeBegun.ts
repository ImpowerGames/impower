import { finite } from "../../../../spark-dom/src/classes/PresencePlayer";

const ROUNDING_MS = 1;

const plays = (animation: Animation, properties: readonly string[]): boolean => {
  const effect = animation.effect as KeyframeEffect | null;
  return (
    animation.playState === "running" &&
    animation.playbackRate !== 0 &&
    finite(animation) &&
    !effect?.pseudoElement &&
    effect!.getKeyframes().some((keyframe) => properties.some((property) => keyframe[property] != null))
  );
};

const animationsOf = (element: Element): readonly Animation[] => element.getAnimations?.() ?? [];

export const playsOn = (element: Element, properties: readonly string[]): boolean =>
  animationsOf(element).some((animation) => plays(animation, properties));

export const fadeBegun = (element: Element): boolean =>
  animationsOf(element).some(
    (animation) =>
      plays(animation, ["opacity"]) && Number(animation.currentTime ?? NaN) >= Number(animation.effect?.getTiming().delay) - ROUNDING_MS,
  );
