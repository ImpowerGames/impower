export interface PaintPlace {
  z: number;
  positioned: boolean;
  stacks: boolean;
}

export interface Painted {
  el: HTMLElement;
  place: PaintPlace;
  leaves?: { pinned: boolean; under: (el: HTMLElement) => boolean };
}

export type PaintStyles = Map<HTMLElement, Record<string, string>>;

interface Slot extends Painted {
  index: number;
}

type At = Omit<PaintPlace, "stacks"> & { index: number };

const RELATIVE: Readonly<Record<string, string>> = {
  position: "relative",
  top: "auto",
  right: "auto",
  bottom: "auto",
  left: "auto",
};

export const stacksItems = (parent: Element): boolean =>
  /flex|grid/.test(parent.ownerDocument.defaultView?.getComputedStyle(parent).display ?? "");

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

const layersAtRest = (el: HTMLElement, style: CSSStyleDeclaration): boolean => {
  const names = Object.keys(LAYERS).filter((name) => !LAYERS[name]!.test(String(style[name as "opacity"] ?? "")));
  if (names.length === 0) {
    return false;
  }
  const animations = typeof el.getAnimations === "function" ? el.getAnimations() : [];
  const passing = new Set(animations.flatMap(({ effect }) => (effect as KeyframeEffect | null)?.getKeyframes().flatMap(Object.keys) ?? []));
  return names.some((name) => !passing.has(name));
};

export const paintPlace = (el: HTMLElement, item: boolean): PaintPlace => {
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (!style) {
    return { z: 0, positioned: false, stacks: false };
  }
  const placed = style.position !== "static";
  const stacks = placed || item;
  const z = stacks ? Number.parseInt(style.zIndex, 10) : Number.NaN;
  return { z: z || 0, positioned: placed || !Number.isNaN(z) || layersAtRest(el, style), stacks };
};

const compare = (a: At, b: At): number =>
  a.z - b.z || Number(a.positioned) - Number(b.positioned) || a.index - b.index;

const holdsPlaced = (el: HTMLElement): boolean => {
  const view = el.ownerDocument.defaultView;
  return Array.from(el.querySelectorAll<HTMLElement>("*")).some(
    (inner) => inner.offsetParent != null && !el.contains(inner.offsetParent) && view?.getComputedStyle(inner).position === "absolute",
  );
};

const wanted = (children: readonly Painted[]): Slot[] => {
  const natural = children.map((child, index): Slot => ({ ...child, index }));
  const order = [...natural].sort((a, b) => compare({ ...a.place, index: a.index }, { ...b.place, index: b.index }));
  for (const slot of natural) {
    if (!slot.leaves) {
      continue;
    }
    const at = order.indexOf(slot);
    const over = order.findIndex(
      (other, i) => i < at && !other.leaves && other.place.z === slot.place.z && slot.leaves!.under(other.el),
    );
    if (over >= 0) {
      order.splice(at, 1);
      order.splice(over, 0, slot);
    }
  }
  return order;
};

export const paintStyles = (parent: HTMLElement, children: readonly Painted[]): PaintStyles => {
  const styles: PaintStyles = new Map();
  let last: At = { z: Number.NEGATIVE_INFINITY, positioned: false, index: -1 };
  let layered = false;
  for (const { el, place, leaves, index } of wanted(children)) {
    const now: At = { z: place.z, positioned: place.positioned || leaves?.pinned === true, index };
    if (compare(now, last) > 0) {
      last = now;
      continue;
    }
    const z = index > last.index ? last.z : last.z + 1;
    if (z === now.z) {
      styles.set(el, { isolation: "isolate" });
    } else if (place.stacks || leaves?.pinned) {
      styles.set(el, { "z-index": String(z) });
      layered = true;
    } else if (!holdsPlaced(el)) {
      styles.set(el, { ...RELATIVE, "z-index": String(z) });
      layered = true;
    } else {
      continue;
    }
    last = { z, positioned: true, index };
  }
  if (layered && children.every(({ place }) => place.z === 0)) {
    styles.set(parent, { isolation: "isolate" });
  }
  return styles;
};
