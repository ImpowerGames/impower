type Animated = Element & {
  getAnimations?: (options?: { subtree?: boolean }) => Animation[];
};

interface Continued {
  element: HTMLElement;
  look: [string, string][];
}

export type MovedStyles = WeakMap<Element, Set<string>>;

export interface LeavingLook {
  old: HTMLElement;
  held(el: Element, name: string): string | undefined;
  own: readonly string[];
}

const LEAVING = "[data-leaving]";

const animationsWithin = (root: Element): Animation[] => (root as Animated).getAnimations?.({ subtree: true }) ?? [];

const transitionOf = (animation: Animation): string | undefined => (animation as Partial<CSSTransition>).transitionProperty;

const effectOf = (animation: Animation): KeyframeEffect | null => animation.effect as KeyframeEffect | null;

const animatedBy = (animation: Animation): string[] =>
  (effectOf(animation)?.getKeyframes?.() ?? []).flatMap((frame) =>
    Object.keys(frame).map((name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)),
  );

export const noteMoved = (moved: MovedStyles, animations: readonly Animation[]): void => {
  for (const animation of animations) {
    const target = effectOf(animation)?.target;
    const property = transitionOf(animation);
    if (target && property) {
      moved.set(target, (moved.get(target) ?? new Set()).add(property));
    }
  }
};

const isElement = (el: Element): el is HTMLElement => "__sdId" in el;

const counterparts = (old: Element, element: HTMLElement): [Element, HTMLElement][] => {
  const children = Array.from(old.children).filter(isElement);
  const left = [...children.filter((child) => !child.matches(LEAVING)), ...children.filter((child) => child.matches(LEAVING))];
  const pairs = Array.from(element.children)
    .filter(isElement)
    .flatMap((child) => {
      const at = left.findIndex(({ tagName, className }) => tagName === child.tagName && className === child.className);
      return at < 0 ? [] : counterparts(left.splice(at, 1)[0]!, child);
    });
  return [[old, element], ...pairs];
};

const alone = (element: HTMLElement): [Element, HTMLElement][] => [
  [element, element],
  ...Array.from(element.children).filter(isElement).flatMap(alone),
];

const within = (animations: readonly Animation[], element: Element): Animation[] =>
  animations.filter((animation) => effectOf(animation)?.target === element && !effectOf(animation)?.pseudoElement);

const lookOf = (old: Element, element: HTMLElement, held: LeavingLook["held"], names: Iterable<string>, begun: readonly Animation[], view: Window): [string, string][] => {
  const own = within(begun, element);
  const properties = new Set([...names, ...own.flatMap((animation) => transitionOf(animation) ?? [])]);
  own.filter((animation) => !transitionOf(animation)).flatMap(animatedBy).forEach((name) => properties.delete(name));
  const style = view.getComputedStyle(old);
  return [...properties].map((name) => [name, held(old, name) ?? style.getPropertyValue(name)]);
};

const cancelTransitions = (animations: readonly Animation[]): void =>
  animations.filter(transitionOf).forEach((animation) => animation.cancel());

const inEffect = (animation: Animation): boolean => effectOf(animation)?.getComputedTiming().progress != null;

export const cancelOutranked = (element: Element, standing: { has(animation: Animation): boolean }): void => {
  const own = within((element as Animated).getAnimations?.() ?? [], element);
  const outranking = new Set(own.filter((animation) => !transitionOf(animation) && inEffect(animation)).flatMap(animatedBy));
  cancelTransitions(own.filter((animation) => standing.has(animation) && outranking.has(transitionOf(animation) ?? "")));
};

const startPseudo = (animation: Animation, old: Element, view: Window): void => {
  const effect = effectOf(animation)!;
  const property = transitionOf(animation);
  const [first, ...rest] = effect.getKeyframes();
  const name = Object.keys(first ?? {}).find((key) => !["offset", "easing", "composite", "computedOffset"].includes(key));
  if (first && property && name) {
    const value = view.getComputedStyle(old, effect.pseudoElement).getPropertyValue(property);
    effect.setKeyframes([{ ...first, [name]: value }, ...rest] as Keyframe[]);
  }
};

const startAt = (root: HTMLElement, continued: readonly Continued[]): void => {
  const before = new Set(animationsWithin(root));
  const written = continued.map(({ element, look }) =>
    look.map(([name, value]) => {
      const { style } = element;
      const own = [style.getPropertyValue(name), style.getPropertyPriority(name)] as const;
      style.setProperty(name, value, "important");
      return () => (own[0] ? style.setProperty(name, ...own) : style.removeProperty(name));
    }),
  );
  cancelTransitions(animationsWithin(root).filter((animation) => !before.has(animation)));
  written.flat().forEach((restore) => restore());
  animationsWithin(root);
};

export const continueLook = (
  { old, held, own }: LeavingLook,
  element: HTMLElement,
  moved: MovedStyles,
  standing: { has(animation: Animation): boolean },
): void => {
  const view = element.ownerDocument.defaultView;
  if (!view || !(element as Animated).getAnimations) {
    return;
  }
  const itself = old === element;
  const pairs = itself ? alone(element) : counterparts(old, element);
  noteMoved(moved, animationsWithin(old));
  const begun = animationsWithin(element).filter((animation) => !itself || !transitionOf(animation) || !standing.has(animation));
  for (const [from, to] of pairs) {
    begun.filter((animation) => effectOf(animation)?.target === to && effectOf(animation)?.pseudoElement).forEach((animation) => startPseudo(animation, from, view));
  }
  const namesOf = (from: Element): Iterable<string> => (itself ? (from === old ? own : []) : (moved.get(from) ?? []));
  const continued = pairs.map(([from, to]) => ({ element: to, look: lookOf(from, to, held, namesOf(from), begun, view) }));
  for (const { element: to, look } of continued) {
    const taken = new Set(look.map(([name]) => name));
    cancelTransitions(within(begun, to).filter((animation) => taken.has(transitionOf(animation) ?? "")));
  }
  startAt(element, continued);
};
