const kept = new WeakMap<Element, Set<Animation>>();

const spared = new WeakSet<Animation>();

const targetOf = (animation: Animation): Element | null =>
  (animation.effect as KeyframeEffect | null)?.target ?? null;

const setsNothing = (animation: Animation): boolean =>
  animation.playState === "idle" ||
  (animation.playState === "finished" && animation.effect?.getComputedTiming?.().progress == null);

const settingOn = (element: Element): Animation[] =>
  [...(kept.get(element) ?? [])].filter((animation) => !setsNothing(animation));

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
  kept.set(target, new Set([...settingOn(target), animation]));
  animation.onremove = () => endReplaced(animation);
};

export const keepsAnimations = (element: Element): boolean => settingOn(element).length > 0;

export const endKeptAnimations = (element: Element): void => {
  const animations = kept.get(element);
  kept.delete(element);
  animations?.forEach((animation) => animation.cancel());
};

export const moveKeptAnimations = (from: Element, to: Element): void => {
  const animations = settingOn(from);
  kept.delete(from);
  if (animations.length > 0) {
    kept.set(to, new Set([...settingOn(to), ...animations]));
  }
};

export const spareReplaced = (animation: Animation): void => {
  spared.add(animation);
};

export const endSparing = (animation: Animation): void => {
  spared.delete(animation);
  endReplaced(animation);
};
