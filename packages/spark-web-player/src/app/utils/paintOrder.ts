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
  on?: ReadonlySet<HTMLElement>;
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

const ANCHORS = ["transform", "translate", "rotate", "scale", "filter", "backdropFilter", "perspective", "contain"];

const lasts = (el: HTMLElement, style: CSSStyleDeclaration, among: readonly string[]): boolean => {
  const names = among.filter((name) => !LAYERS[name]!.test(String(style[name as "opacity"] ?? "")));
  if (names.length === 0) {
    return false;
  }
  const animations = typeof el.getAnimations === "function" ? el.getAnimations() : [];
  const passing = new Set(animations.flatMap(({ effect }) => (effect as KeyframeEffect | null)?.getKeyframes().flatMap(Object.keys) ?? []));
  return names.some((name) => !passing.has(name));
};

const ownPlace = (el: HTMLElement): PaintPlace => {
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
  const context = !Number.isNaN(z) || /^(?:fixed|sticky)$/.test(style.position) || lasts(el, style, Object.keys(LAYERS));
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

const childrenOf = (el: HTMLElement): HTMLElement[] => Array.from(el.children as HTMLCollectionOf<HTMLElement>);

const anchors = (el: HTMLElement, style: CSSStyleDeclaration): boolean => style.position !== "static" || lasts(el, style, ANCHORS);

export const holdsPlaced = (el: HTMLElement): boolean =>
  !anchors(el, styleOf(el)) &&
  (decorations(el).some(({ position }) => position === "absolute") ||
    childrenOf(el).some((child) => {
      const { display, position } = styleOf(child);
      return display !== "none" && !child.hasAttribute(LEAVING_ATTRIBUTE) && (position === "absolute" || holdsPlaced(child));
    }));

const CLEAR = /^(?:transparent|rgba\(.*,\s*0\)|.*\/\s*0\s*\)|)$/;

const TRANSLUCENT = /^rgba\(|\//;

const fills = ({ backgroundColor, backgroundImage }: CSSStyleDeclaration): boolean =>
  !CLEAR.test(backgroundColor) || !/^(?:none|)$/.test(backgroundImage);

export const paints = (style: CSSStyleDeclaration): boolean =>
  fills(style) ||
  !/^(?:none|)$/.test(style.boxShadow) ||
  /[1-9]/.test(style.borderWidth);

const REPLACED = "img, canvas, video, svg, iframe, object, embed, input, textarea, select, progress, meter";

const holdsUnplaced = (el: HTMLElement): boolean =>
  el.matches(REPLACED) ||
  Array.from(el.childNodes).some(({ nodeType, textContent }) => nodeType === 3 && textContent?.trim()) ||
  decorations(el).some(({ position }) => position === "static");

const NOTHING = Number.POSITIVE_INFINITY;

const placedContent = (el: HTMLElement, buried = false): number | undefined => {
  if (holdsUnplaced(el) || (!buried && paints(styleOf(el)))) {
    return undefined;
  }
  const layers = decorations(el).map(({ zIndex }) => Number.parseInt(zIndex, 10) || 0);
  for (const child of childrenOf(el)) {
    if (styleOf(child).display !== "none" && !child.hasAttribute(LEAVING_ATTRIBUTE)) {
      const { positioned, z } = ownPlace(child);
      const layer = positioned ? z : placedContent(child);
      if (layer === undefined) {
        return undefined;
      }
      if (layer !== NOTHING) {
        layers.push(layer);
      }
    }
  }
  if (layers.length === 0 && !buried) {
    return NOTHING;
  }
  const raised = layers.filter((z) => z >= 0);
  return raised.length > 0 && (buried || raised.length === layers.length) ? Math.min(...raised) : undefined;
};

export const paintPlace = (el: HTMLElement, buried = false): PaintPlace => {
  const place = ownPlace(el);
  const z = place.positioned || !el.ownerDocument.defaultView ? undefined : placedContent(el, buried);
  return z === undefined ? place : { ...place, z: z === NOTHING ? 0 : z, positioned: true };
};

interface Backing {
  fits: (style: CSSStyleDeclaration, placed: boolean) => boolean;
  shows: (style: CSSStyleDeclaration) => boolean;
}

const COVERS: Backing = { fits: fills, shows: ({ opacity }) => opacity !== "0" };

const HIDES: Backing = {
  fits: ({ backgroundColor }, placed) => placed && !CLEAR.test(backgroundColor) && !TRANSLUCENT.test(backgroundColor),
  shows: ({ opacity }) => /^(?:1|)$/.test(opacity),
};

const backs = (el: HTMLElement, over: DOMRect, backing: Backing, within = false): boolean => {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  const around = right > left && bottom > top && left <= over.left && top <= over.top && right >= over.right && bottom >= over.bottom;
  if ((!around && el.childElementCount === 0) || el.hasAttribute(LEAVING_ATTRIBUTE)) {
    return false;
  }
  const style = styleOf(el);
  const { positioned, z } = ownPlace(el);
  if (style.display === "none" || !backing.shows(style) || z < 0) {
    return false;
  }
  const placed = within || positioned;
  return (
    (around && style.visibility !== "hidden" && backing.fits(style, placed)) ||
    childrenOf(el).some((child) => backs(child, over, backing, placed))
  );
};

export const covers = (el: HTMLElement, over: DOMRect): boolean => backs(el, over, COVERS);

export const hides = (el: HTMLElement, over: DOMRect): boolean => backs(el, over, HIDES);

const paintsBehind = (el: HTMLElement | null): boolean =>
  el != null && !ownPlace(el).context && (paints(styleOf(el)) || paintsBehind(el.parentElement));

const placesIn = (el: HTMLElement): Painted[] => childrenOf(el).map((child) => ({ el: child, place: ownPlace(child) }));

const sinks = (el: HTMLElement, children: readonly Painted[]): boolean =>
  decorations(el).some(({ zIndex }) => Number.parseInt(zIndex, 10) < 0) ||
  children.some((child) => child.place.z < 0 || (!child.place.context && sinks(child.el, placesIn(child.el))));

const wanted = (children: readonly Painted[]): Slot[] => {
  const natural = children.map((child, index): Slot => ({ ...child, index }));
  const order = [...natural].sort((a, b) => compare({ ...a.place, index: a.index }, { ...b.place, index: b.index }));
  for (const slot of natural) {
    const at = order.indexOf(slot);
    const floor = order.findLastIndex((other, i) => i < at && !other.under && !slot.under?.(other.el) && slot.on?.has(other.el));
    const over = order.findIndex((other, i) => i > floor && i < at && other.place.z === slot.place.z && slot.under?.(other.el));
    if (over >= 0) {
      order.splice(at, 1);
      order.splice(over, 0, slot);
    }
  }
  return order;
};

export const paintStyles = (parent: HTMLElement, children: readonly Painted[]): PaintStyles => {
  const styles: PaintStyles = new Map();
  let layered = false;
  let last: At = { z: Number.NEGATIVE_INFINITY, order: 0, positioned: false, index: -1 };
  for (const { el, place, pinned, index } of wanted(children)) {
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
    if (!pinned && paintsBehind(el) && sinks(el, placesIn(el))) {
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
