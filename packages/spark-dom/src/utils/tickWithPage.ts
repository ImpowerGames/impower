export const PAGE_TICK_PROPERTY = "--page-tick";

const TICK_FROM = "1";

const TICK_TO = "0";

const COMPOSITED = new Set(["opacity", "transform", "translate", "rotate", "scale", "filter", "backdropFilter"]);

type View = Window & typeof globalThis;

const registered = new WeakMap<View, boolean>();

const register = (view: View): boolean => {
  const known = registered.get(view);
  if (known !== undefined) {
    return known;
  }
  const css = view.CSS as Partial<typeof CSS> | undefined;
  let done = false;
  if (typeof css?.registerProperty === "function") {
    try {
      css.registerProperty({ name: PAGE_TICK_PROPERTY, syntax: "<number>", inherits: false, initialValue: TICK_TO });
      done = true;
    } catch (error) {
      done = (error as DOMException).name === "InvalidModificationError";
    }
  }
  registered.set(view, done);
  return done;
};

export const tickWithPage = (animation: Animation): void => {
  const effect = animation.effect as KeyframeEffect | null;
  const view = effect?.target?.ownerDocument.defaultView;
  const keyframes = effect?.getKeyframes?.() ?? [];
  const properties = new Set(keyframes.flatMap((keyframe) => Object.keys(keyframe)));
  if (!effect || !view || properties.has(PAGE_TICK_PROPERTY) || ![...properties].some((property) => COMPOSITED.has(property)) || !register(view)) {
    return;
  }
  effect.setKeyframes(keyframes.map(({ computedOffset: _, ...keyframe }, i) => ({ ...keyframe, [PAGE_TICK_PROPERTY]: i === 0 ? TICK_FROM : TICK_TO }) as Keyframe));
};
