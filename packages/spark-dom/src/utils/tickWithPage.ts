import { finite } from "../classes/PresencePlayer";

export const PAGE_TICK_PROPERTY = "--page-tick";

const TICK_FROM = "1";

const TICK_TO = "0";

const ticking = new WeakSet<Animation>();

const looked = new WeakSet<Animation>();

const SURELY_COMPOSITED = ["opacity", "transform", "translate", "rotate", "scale", "filter", "backdropFilter"];

const COMPOSITED = new Set([...SURELY_COMPOSITED, "backgroundColor"]);

const NOT_DRAWN = new Set([...SURELY_COMPOSITED, "offset", "computedOffset", "easing", "composite", PAGE_TICK_PROPERTY]);

type View = Window & typeof globalThis;

const registered = new WeakMap<View, boolean>();

export const registerPageTick = (view: Window | null | undefined): void => {
  if (!view || registered.has(view as View)) {
    return;
  }
  const css = (view as View).CSS as Partial<typeof CSS> | undefined;
  let done = false;
  if (typeof css?.registerProperty === "function") {
    try {
      css.registerProperty({ name: PAGE_TICK_PROPERTY, syntax: "<number>", inherits: false, initialValue: TICK_TO });
      done = true;
    } catch (error) {
      done = (error as DOMException).name === "InvalidModificationError";
    }
  }
  registered.set(view as View, done);
};

export const drawnByPage = (animation: Animation): boolean =>
  ((animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((keyframe) => Object.keys(keyframe).some((property) => !NOT_DRAWN.has(property)));

export const tickWithPage = (animation: Animation): void => {
  ticking.add(animation);
  const effect = animation.effect as KeyframeEffect | null;
  const view = effect?.target?.ownerDocument.defaultView;
  const keyframes = effect?.getKeyframes?.() ?? [];
  const properties = new Set(keyframes.flatMap((keyframe) => Object.keys(keyframe)));
  if (!effect || !view || properties.has(PAGE_TICK_PROPERTY) || ![...properties].some((property) => COMPOSITED.has(property)) || !registered.get(view)) {
    return;
  }
  const ticked = keyframes.map(({ computedOffset, ...keyframe }): Keyframe => ({ ...keyframe, [PAGE_TICK_PROPERTY]: String(1 - computedOffset) }));
  effect.setKeyframes(keyframes[0]!.computedOffset === 0 ? ticked : [{ offset: 0, [PAGE_TICK_PROPERTY]: TICK_FROM }, ...ticked]);
};

export const tickAround = (changing: readonly Element[], onlyNew = false): void => {
  const around = new Set<Element>();
  for (const element of changing) {
    for (let at: Element | null = element; at && !around.has(at); at = at.parentElement) {
      around.add(at);
    }
  }
  for (const animation of changing[0]?.ownerDocument.getAnimations?.() ?? []) {
    const effect = animation.effect as KeyframeEffect | null;
    if ((onlyNew && looked.has(animation)) || !effect?.target || effect.pseudoElement || !around.has(effect.target)) {
      continue;
    }
    looked.add(animation);
    if (finite(animation)) {
      tickWithPage(animation);
    }
  }
};

export const keepTicking = (animation: Animation): void => {
  if (ticking.has(animation)) {
    tickWithPage(animation);
  }
};
