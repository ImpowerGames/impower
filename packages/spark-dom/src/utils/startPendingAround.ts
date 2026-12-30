import { PRESENCE_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { finite } from "../classes/PresencePlayer";

type Animated = Element & { getAnimations?: (options?: { subtree?: boolean }) => Animation[] };

const unstarted = (element: Animated, subtree = false): Animation[] =>
  (element.getAnimations?.({ subtree }) ?? []).filter(
    (animation) => animation.pending && animation.playState === "running" && animation.startTime === null && animation.playbackRate !== 0 && finite(animation),
  );

const unstartedAround = (element: Element): Animation[] => {
  const around: Animation[] = [];
  let arriving: Element | undefined;
  for (let at: Element | null = element; at; at = at.parentElement) {
    const own = unstarted(at);
    around.push(...own);
    if (own.length > 0 && at.hasAttribute(PRESENCE_ATTRIBUTE)) {
      arriving = at;
    }
  }
  return arriving ? [...around, ...unstarted(arriving, true)] : around;
};

export const startPendingAround = (elements: readonly Element[], late: number): void => {
  for (const animation of new Set(elements.flatMap(unstartedAround))) {
    const now = animation.timeline?.currentTime;
    if (now != null) {
      animation.startTime = Number(now) - late - Number(animation.currentTime ?? 0) / animation.playbackRate;
    }
  }
};
