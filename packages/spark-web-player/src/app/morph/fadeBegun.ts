import { finite } from "../../../../spark-dom/src/classes/PresencePlayer";

const ROUNDING_MS = 1;

export const fadeBegun = (element: Element): boolean =>
  (element.getAnimations?.() ?? []).some((animation) => {
    const effect = animation.effect as KeyframeEffect | null;
    return (
      animation.playState === "running" &&
      animation.playbackRate !== 0 &&
      finite(animation) &&
      !effect?.pseudoElement &&
      Number(animation.currentTime ?? NaN) >= Number(effect?.getTiming().delay) - ROUNDING_MS &&
      effect!.getKeyframes().some((keyframe) => keyframe["opacity"] != null)
    );
  });
