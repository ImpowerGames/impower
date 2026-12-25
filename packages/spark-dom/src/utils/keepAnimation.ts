const kept = new WeakMap<Element, Set<Animation>>();

const spared = new WeakSet<Animation>();

const targetOf = (animation: Animation): Element | null =>
  (animation.effect as KeyframeEffect | null)?.target ?? null;

const setsNothing = (animation: Animation): boolean =>
  animation.playState === "idle" ||
  (animation.playState === "finished" && animation.effect?.getComputedTiming?.().progress == null);

const endReplaced = (animation: Animation): void => {
  if (animation.replaceState !== "removed" || spared.has(animation)) {
    return;
  }
  const target = targetOf(animation);
  if (target) {
    kept.get(target)?.delete(animation);
  }
  animation.cancel();
};

export const keepAnimation = (animation: Animation): void => {
  const target = targetOf(animation);
  if (!target) {
    return;
  }
  const animations = kept.get(target) ?? new Set<Animation>();
  for (const each of animations) {
    if (setsNothing(each)) {
      animations.delete(each);
    }
  }
  kept.set(target, animations.add(animation));
  animation.onremove = () => endReplaced(animation);
};

export const moveKeptAnimations = (from: Element, to: Element): void => {
  const animations = kept.get(from);
  if (animations) {
    kept.delete(from);
    kept.set(to, new Set([...(kept.get(to) ?? []), ...animations]));
  }
};

export const spareReplaced = (animation: Animation): void => {
  spared.add(animation);
};

export const endSparing = (animation: Animation): void => {
  spared.delete(animation);
  endReplaced(animation);
};
