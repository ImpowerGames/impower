type Animated = Element & { getAnimations?: (options?: { subtree?: boolean }) => Animation[] };

const unstarted = (element: Animated, subtree = false): Animation[] =>
  (element.getAnimations?.({ subtree }) ?? []).filter(
    ({ pending, playState, startTime, playbackRate }) => pending && playState === "running" && startTime === null && playbackRate !== 0,
  );

export const startPendingAround = (elements: readonly Element[], late: number): void => {
  const moving = new Set<Element>();
  for (const element of elements) {
    let outermost: Element | undefined;
    for (let at: Element | null = element; at; at = at.parentElement) {
      if (unstarted(at).length > 0) {
        outermost = at;
      }
    }
    if (outermost) {
      moving.add(outermost);
    }
  }
  for (const element of moving) {
    for (const animation of unstarted(element, true)) {
      const now = animation.timeline?.currentTime;
      if (now != null) {
        animation.startTime = Number(now) - late - Number(animation.currentTime ?? 0) / animation.playbackRate;
      }
    }
  }
};
