import { LEAVING_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";

export interface PaintPlace {
  z: number;
  order: number;
  positioned: boolean;
  stacks: boolean;
  context: boolean;
  blends: boolean;
}

export interface Painted {
  el: HTMLElement;
  place: PaintPlace;
  pinned?: boolean;
  under?: (el: HTMLElement) => boolean;
}

export type PaintStyles = Map<HTMLElement, Record<string, string>>;

interface Slot extends Painted {
  index: number;
}

type At = Pick<PaintPlace, "z" | "order" | "positioned"> & { index: number };

const NOWHERE: PaintPlace = { z: 0, order: 0, positioned: false, stacks: false, context: false, blends: false };

const RELATIVE: Readonly<Record<string, string>> = {
  position: "relative",
  top: "auto",
  right: "auto",
  bottom: "auto",
  left: "auto",
};

const LAYERS: Readonly<Record<string, RegExp>> = {
  opacity: /^(?:1|)$/,
  transform: /^(?:none|)$/,
  translate: /^(?:none|)$/,
  rotate: /^(?:none|)$/,
  scale: /^(?:none|)$/,
  filter: /^(?:none|)$/,
  backdropFilter: /^(?:none|)$/,
  perspective: /^(?:none|)$/,
  clipPath: /^(?:none|)$/,
  maskImage: /^(?:none|)$/,
  mixBlendMode: /^(?:normal|)$/,
  isolation: /^(?:auto|)$/,
  contain: /^(?!.*(?:layout|paint|strict|content))/,
  willChange: /^(?!.*(?:opacity|transform|translate|rotate|scale|filter|perspective|clip-path|mask|mix-blend-mode|isolation|position|z-index))/,
};

const ANCHORS = ["transform", "translate", "rotate", "scale", "filter", "backdropFilter", "perspective", "contain"] as const;

const layersAtRest = (el: HTMLElement, style: CSSStyleDeclaration): boolean => {
  const names = Object.keys(LAYERS).filter((name) => !LAYERS[name]!.test(String(style[name as "opacity"] ?? "")));
  if (names.length === 0) {
    return false;
  }
  const animations = typeof el.getAnimations === "function" ? el.getAnimations() : [];
  const passing = new Set(animations.flatMap(({ effect }) => (effect as KeyframeEffect | null)?.getKeyframes().flatMap(Object.keys) ?? []));
  return names.some((name) => !passing.has(name));
};

export const paintPlace = (el: HTMLElement): PaintPlace => {
  const view = el.ownerDocument.defaultView;
  if (!view) {
    return NOWHERE;
  }
  const style = view.getComputedStyle(el);
  const placed = style.position !== "static";
  const free = /^(?:absolute|fixed)$/.test(style.position);
  const item = el.parentElement != null && /flex|grid/.test(view.getComputedStyle(el.parentElement).display);
  const stacks = placed || item;
  const z = stacks ? Number.parseInt(style.zIndex, 10) : Number.NaN;
  const context = !Number.isNaN(z) || /^(?:fixed|sticky)$/.test(style.position) || layersAtRest(el, style);
  return {
    z: z || 0,
    order: (item && !free && Number.parseInt(style.order, 10)) || 0,
    positioned: placed || context,
    stacks,
    context,
    blends: !LAYERS["mixBlendMode"]!.test(style.mixBlendMode ?? ""),
  };
};

const compare = (a: At, b: At): number =>
  a.z - b.z || Number(a.positioned) - Number(b.positioned) || a.order - b.order || a.index - b.index;

const styleOf = (el: HTMLElement, pseudo?: string): CSSStyleDeclaration => el.ownerDocument.defaultView!.getComputedStyle(el, pseudo);

const decorations = (el: HTMLElement): CSSStyleDeclaration[] =>
  ["::before", "::after"].map((name) => styleOf(el, name)).filter(({ content }) => !/^(?:none|normal|)$/.test(content));

const anchors = (style: CSSStyleDeclaration): boolean =>
  style.position !== "static" || ANCHORS.some((name) => !LAYERS[name]!.test(String(style[name] ?? "")));

const holdsPlaced = (el: HTMLElement): boolean =>
  [el, ...Array.from(el.querySelectorAll<HTMLElement>("*"))].some((inner) => {
    const own = inner === el;
    if (!own && (inner.offsetParent == null || el.contains(inner.offsetParent) || inner.hasAttribute(LEAVING_ATTRIBUTE))) {
      return false;
    }
    const style = styleOf(inner);
    const placed = !own && style.position === "absolute";
    return placed || (!anchors(style) && decorations(inner).some(({ position }) => position === "absolute"));
  });

const paints = (style: CSSStyleDeclaration): boolean =>
  !/^(?:transparent|rgba\(.*,\s*0\)|.*\/\s*0\s*\)|)$/.test(style.backgroundColor) ||
  !/^(?:none|)$/.test(style.backgroundImage) ||
  !/^(?:none|)$/.test(style.boxShadow) ||
  /[1-9]/.test(style.borderWidth);

const paintsBehind = (el: HTMLElement | null): boolean =>
  el != null && !paintPlace(el).context && (paints(styleOf(el)) || paintsBehind(el.parentElement));

const placesIn = (el: HTMLElement): Painted[] =>
  Array.from(el.children as HTMLCollectionOf<HTMLElement>).map((child) => ({ el: child, place: paintPlace(child) }));

const sinks = (el: HTMLElement, children: readonly Painted[]): boolean =>
  decorations(el).some(({ zIndex }) => Number.parseInt(zIndex, 10) < 0) ||
  children.some((child) => child.place.z < 0 || (!child.place.context && sinks(child.el, placesIn(child.el))));

const wanted = (children: readonly Painted[]): Slot[] => {
  const natural = children.map((child, index): Slot => ({ ...child, index }));
  const order = [...natural].sort((a, b) => compare({ ...a.place, index: a.index }, { ...b.place, index: b.index }));
  for (const slot of natural) {
    const at = order.indexOf(slot);
    const over = order.findIndex((other, i) => i < at && other.place.z === slot.place.z && slot.under?.(other.el));
    if (over >= 0) {
      order.splice(at, 1);
      order.splice(over, 0, slot);
    }
  }
  return order;
};

const sinksBehindItself = ({ el, place, pinned }: Painted): boolean =>
  !pinned && !place.context && paints(styleOf(el)) && sinks(el, placesIn(el));

export const paintStyles = (parent: HTMLElement, children: readonly Painted[]): PaintStyles => {
  const styles: PaintStyles = new Map();
  let layered = false;
  let last: At = { z: Number.NEGATIVE_INFINITY, order: 0, positioned: false, index: -1 };
  for (const slot of wanted(children)) {
    const { el, place, pinned, index } = slot;
    const now: At = {
      z: place.z,
      order: pinned ? 0 : place.order,
      positioned: place.positioned || pinned === true,
      index,
    };
    if (compare(now, last) > 0) {
      last = now;
      continue;
    }
    const raised = { ...now, z: last.z, positioned: true };
    if (compare(raised, last) < 0) {
      raised.z += 1;
    }
    if (sinksBehindItself(slot)) {
      continue;
    }
    if (raised.z === now.z) {
      styles.set(el, { isolation: "isolate" });
    } else if (place.stacks || pinned) {
      styles.set(el, { "z-index": String(raised.z) });
      layered = true;
    } else if (!holdsPlaced(el)) {
      styles.set(el, { ...RELATIVE, "z-index": String(raised.z) });
      layered = true;
    } else {
      continue;
    }
    last = raised;
  }
  if (layered && !children.some(({ place }) => place.blends) && !(paintsBehind(parent) && sinks(parent, children))) {
    styles.set(parent, { isolation: "isolate" });
  }
  return styles;
};
