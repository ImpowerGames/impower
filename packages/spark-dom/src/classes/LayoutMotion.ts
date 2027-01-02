import type AnimationHold from "./AnimationHold";

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface LayoutBox extends LayoutPoint {
  width: number;
  height: number;
  insets?: Partial<Record<LayoutInset, number>>;
  sizing?: string;
  undrawn?: LayoutInset[];
}

export type LayoutInset = (typeof INSETS)[number];

export interface LayoutStart {
  box: LayoutBox;
  origin: HTMLElement;
}

interface PlacePass {
  places: Map<HTMLElement, LayoutPoint>;
  aligned: Map<Element, boolean>;
  scales: Map<Element, LayoutPoint>;
}

export interface LayoutTiming {
  duration: number;
  delay: number;
  easing: string;
}

interface Waiter {
  root: Element;
  pending: Map<HTMLElement, Motion>;
  resolve: () => void;
}

interface Motion {
  from: LayoutPoint;
  to: LayoutBox;
  depth: number;
  clock: Animation;
  resize?: Animation;
  shift: LayoutPoint;
  changed: boolean;
  anchor?: HTMLElement;
  run?: ReadonlySet<Element>;
  held?: boolean;
  beside?: boolean;
}

type TransitionStyle = Pick<
  CSSStyleDeclaration,
  | "transitionProperty"
  | "transitionDuration"
  | "transitionDelay"
  | "transitionTimingFunction"
>;

const LAYOUT_TRANSITION = /transition(?:[-_]property)?"?\s*:\s*"?[^;{}"]*\blayout\b/;

const SETTLED_PX = 0.5;

const UNSCALED = 0.002;

const PIXELS = /^-?\d*\.?\d+(?:e-?\d+)?px$/;

const ANGLE_ZERO = /^-?0*\.?0*(?:deg|rad|grad|turn)?$/;

const INSETS = [
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

const NO_SHIFT: LayoutPoint = { x: 0, y: 0 };

const UNIT: LayoutPoint = { x: 1, y: 1 };

const BORDERS = [
  ["borderTopWidth", "borderTopStyle"],
  ["borderRightWidth", "borderRightStyle"],
  ["borderBottomWidth", "borderBottomStyle"],
  ["borderLeftWidth", "borderLeftStyle"],
] as const;

const UNDRAWN = /^(?:none|hidden)$/;

const SIDES = {
  width: ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"],
  height: ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"],
} as const;

const newPass = (): PlacePass => ({
  places: new Map(),
  aligned: new Map(),
  scales: new Map(),
});

const diagonalOf = (style: CSSStyleDeclaration): LayoutPoint | undefined => {
  if (style.rotate && style.rotate !== "none" && !ANGLE_ZERO.test(style.rotate)) {
    return undefined;
  }
  const scale =
    style.scale && style.scale !== "none"
      ? style.scale.trim().split(/\s+/).map(Number)
      : [1];
  if (scale.length > 2 && scale[2] !== 1) {
    return undefined;
  }
  const depth = style.translate?.trim().split(/\s+/)[2];
  if (depth && Number.parseFloat(depth) !== 0) {
    return undefined;
  }
  let x = scale[0]!;
  let y = scale[1] ?? x;
  const transform = style.transform;
  if (transform && transform !== "none") {
    const values = /^matrix\(([^)]*)\)$/.exec(transform)?.[1]?.split(",").map(Number);
    if (values?.length !== 6 || values[1] !== 0 || values[2] !== 0) {
      return undefined;
    }
    x *= values[0]!;
    y *= values[3]!;
  }
  return x > 0 && y > 0 ? { x, y } : undefined;
};

const borderBoxed = (box: LayoutBox) => box.sizing === "border-box";

const insetsAcross = (
  box: LayoutBox,
  axis: "width" | "height",
  drawn: (side: LayoutInset) => boolean = () => true,
) =>
  SIDES[axis].reduce((sum, side) => {
    const inset = box.insets?.[side] ?? 0;
    return sum + (drawn(side) && Number.isFinite(inset) ? inset : 0);
  }, 0);

const outerSize = (box: LayoutBox, axis: "width" | "height") =>
  box[axis] + (borderBoxed(box) ? 0 : insetsAcross(box, axis));

const startSize = (from: LayoutBox, to: LayoutBox, axis: "width" | "height") =>
  outerSize(from, axis) -
  (borderBoxed(to)
    ? 0
    : insetsAcross(from, axis, (side) => !to.undrawn?.includes(side)));

export const namesLayoutTransition = (text: string): boolean =>
  LAYOUT_TRANSITION.test(text);

export const layoutRuleSelectors = (text: string): string[] => {
  const selectors = new Set<string>();
  const open: string[] = [];
  let buffer = "";
  const declare = () => {
    const owner = open.find((head) => !head.startsWith("@"));
    if (owner && LAYOUT_TRANSITION.test(buffer)) {
      selectors.add(owner);
    }
    buffer = "";
  };
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch === "{") {
      open.push(buffer.trim());
      buffer = "";
    } else if (ch === "}") {
      declare();
      open.pop();
    } else if (ch === ";") {
      declare();
    } else {
      buffer += ch;
    }
  }
  return [...selectors];
};

const SELECTOR_CLASS = /\.(-?[_a-zA-Z][\w-]*)/g;

interface LayoutRules {
  text: string;
  selectors: string[];
  classes: string[];
}

const layoutRulesBySheet = new WeakMap<Element, LayoutRules>();

const layoutRulesOf = (sheet: Element): LayoutRules | undefined => {
  const text = sheet.textContent ?? "";
  if (!namesLayoutTransition(text)) {
    return undefined;
  }
  let known = layoutRulesBySheet.get(sheet);
  if (!known || known.text !== text) {
    const selectors = layoutRuleSelectors(text);
    const classes = new Set<string>();
    for (const selector of selectors) {
      for (const match of selector.matchAll(SELECTOR_CLASS)) {
        classes.add(match[1]!);
      }
    }
    known = { text, selectors, classes: [...classes] };
    layoutRulesBySheet.set(sheet, known);
  }
  return known;
};

const matchesAny = (root: Element, selector: string): boolean => {
  try {
    return root.querySelector(selector) != null;
  } catch {
    return true;
  }
};

export const layoutRuleClasses = (root: Element): string[] => {
  const classes = new Set<string>();
  for (const sheet of Array.from(root.querySelectorAll("style"))) {
    for (const name of layoutRulesOf(sheet)?.classes ?? []) {
      classes.add(name);
    }
  }
  return [...classes];
};

export const splitCssList = (value: string | undefined): string[] => {
  const items: string[] = [];
  let depth = 0;
  let item = "";
  for (const ch of value ?? "") {
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      items.push(item.trim());
      item = "";
      continue;
    }
    item += ch;
  }
  if (item.trim()) {
    items.push(item.trim());
  }
  return items;
};

const toMilliseconds = (time: string): number => {
  const value = Number.parseFloat(time);
  if (!Number.isFinite(value)) {
    return 0;
  }
  return time.trim().endsWith("ms") ? value : value * 1000;
};

export const getLayoutTiming = (
  style: TransitionStyle,
): LayoutTiming | undefined => {
  const index = splitCssList(style.transitionProperty).lastIndexOf("layout");
  if (index < 0) {
    return undefined;
  }
  const at = (list: string, fallback: string) => {
    const items = splitCssList(list);
    return items.length > 0 ? items[index % items.length]! : fallback;
  };
  const duration = toMilliseconds(at(style.transitionDuration, "0s"));
  if (!(duration > 0)) {
    return undefined;
  }
  return {
    duration,
    delay: toMilliseconds(at(style.transitionDelay, "0s")),
    easing: at(style.transitionTimingFunction, "ease"),
  };
};

const differs = (a: number, b: number) => Math.abs(a - b) > SETTLED_PX;

const changedInsets = (a: LayoutBox, b: LayoutBox): LayoutInset[] =>
  INSETS.filter((inset) =>
    differs(a.insets?.[inset] ?? NaN, b.insets?.[inset] ?? NaN),
  );

const sameBox = (a: LayoutBox, b: LayoutBox) =>
  !differs(a.x, b.x) &&
  !differs(a.y, b.y) &&
  !differs(startSize(a, b, "width"), b.width) &&
  !differs(startSize(a, b, "height"), b.height) &&
  changedInsets(a, b).length === 0;

export const getSizeKeyframes = (
  from: LayoutBox,
  to: LayoutBox,
): Keyframe[] | undefined => {
  const start: Keyframe = {};
  const end: Keyframe = {};
  const pin = (frame: Keyframe, axis: "width" | "height", size: number) => {
    const name = axis === "width" ? "Width" : "Height";
    frame[axis] = `${size}px`;
    frame[`min${name}`] = `${size}px`;
    frame[`max${name}`] = `${size}px`;
  };
  for (const inset of changedInsets(from, to)) {
    if (to.undrawn?.includes(inset)) {
      continue;
    }
    start[inset] = `${from.insets![inset]}px`;
    end[inset] = `${to.insets![inset]}px`;
  }
  const axes = (["width", "height"] as const).map(
    (axis) => [axis, startSize(from, to, axis), to[axis]] as const,
  );
  if (
    Object.keys(start).length === 0 &&
    !axes.some(([, size, final]) => differs(size, final))
  ) {
    return undefined;
  }
  for (const [axis, size, final] of axes) {
    if (Number.isFinite(size) && Number.isFinite(final)) {
      pin(start, axis, size);
      pin(end, axis, final);
    }
  }
  return Object.keys(start).length > 0 ? [start, end] : undefined;
};

export const getLayoutShift = (
  from: LayoutPoint,
  to: LayoutPoint,
  place: LayoutPoint,
  progress: number,
  carried: LayoutPoint = NO_SHIFT,
): LayoutPoint => ({
  x: from.x + (to.x - from.x) * progress - place.x - carried.x,
  y: from.y + (to.y - from.y) * progress - place.y - carried.y,
});

const settledShift = (shift: LayoutPoint): LayoutPoint =>
  differs(shift.x, 0) || differs(shift.y, 0) ? shift : NO_SHIFT;

const pixels = (value: string): number[] | undefined => {
  if (value === "none") {
    return [0, 0];
  }
  const parts = value.trim().split(/\s+/);
  if (parts.some((part) => !PIXELS.test(part))) {
    return undefined;
  }
  return [Number.parseFloat(parts[0]!), Number.parseFloat(parts[1] ?? "0")];
};

const moved = (transform: string): number[] | undefined => {
  if (transform === "none") {
    return [0, 0];
  }
  const values = /^matrix\(([^)]*)\)$/.exec(transform)?.[1]?.split(",").map(Number);
  return values?.length === 6 && [1, 0, 0, 1].every((value, i) => values[i] === value) ? values.slice(4) : undefined;
};

const translateFrames = ({ shift, beside }: Motion): Keyframe[] => {
  if (shift === NO_SHIFT) {
    return [];
  }
  const [x, y] = [`${shift.x}px`, `${shift.y}px`];
  const frame = beside ? { transform: `translate(${x}, ${y})` } : { translate: `${x} ${y}` };
  return [frame, frame];
};

const translates = (el: HTMLElement): boolean => {
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return (
    [style?.transform, style?.rotate, style?.scale].every((value) => (value ?? "none") === "none") &&
    typeof el.getAnimations === "function" &&
    el.getAnimations().some((animation) => (animation as Partial<CSSTransition>).transitionProperty === "translate")
  );
};

export interface LayoutChanges {
  changed: ReadonlySet<Element>;
}

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Timed {
  timing?: LayoutTiming;
  inside: boolean;
  spill: Edges;
  inline: boolean;
  placed: boolean;
}

interface Shelf {
  list: HTMLElement;
  still: HTMLElement[];
  reference: HTMLElement;
  before: LayoutBox;
  timing?: LayoutTiming;
  grouped: boolean;
  cross: "width" | "height";
  seen: Map<HTMLElement, LayoutBox>;
  placeless?: (el: HTMLElement) => boolean;
}

interface Group {
  anchor: HTMLElement;
  from: LayoutBox;
  to: LayoutBox;
  timing: LayoutTiming;
  held: HTMLElement[];
  run: ReadonlySet<Element>;
}

interface Slide {
  from: LayoutBox;
  to: LayoutBox;
  timing: LayoutTiming;
}

const SHELF_MIN = 8;

const CLEAR = /^(?:transparent|rgba\(0, 0, 0, 0\))$/;

const VISIBLE_OVERFLOW = /^(?:visible)?$/;

const clipsX = (style: CSSStyleDeclaration) => !VISIBLE_OVERFLOW.test(style.overflowX ?? "");

const clipsY = (style: CSSStyleDeclaration) => !VISIBLE_OVERFLOW.test(style.overflowY ?? "");

const BLOCK_FLOW = /^(?:block|flow-root|list-item)$/;

const FLEX = /^(?:inline-)?flex$/;

const SPREAD = /space-/;

const flowsInOneLine = (style: CSSStyleDeclaration) =>
  (style.columnCount ?? "auto") === "auto" &&
  (style.columnWidth ?? "auto") === "auto" &&
  (BLOCK_FLOW.test(style.display ?? "") ||
    (FLEX.test(style.display ?? "") &&
      (style.flexWrap ?? "nowrap") === "nowrap" &&
      !SPREAD.test(style.justifyContent ?? "")));

const drawsNothing = (style: CSSStyleDeclaration) =>
  CLEAR.test(style.backgroundColor ?? "") &&
  (style.backgroundImage ?? "none") === "none" &&
  BORDERS.every(([width, line]) => UNDRAWN.test(style[line] ?? "none") || Number.parseFloat(style[width]) === 0) &&
  (style.boxShadow ?? "none") === "none" &&
  (style.outlineStyle ?? "none") === "none" &&
  (style.clipPath ?? "none") === "none";

const sameTiming = (a: LayoutTiming | undefined, b: LayoutTiming | undefined) =>
  a === b ||
  (a != null &&
    b != null &&
    a.duration === b.duration &&
    a.delay === b.delay &&
    a.easing === b.easing);

const sameSize = (a: LayoutBox, b: LayoutBox) =>
  !differs(a.width, b.width) &&
  !differs(a.height, b.height) &&
  changedInsets(a, b).length === 0;

const childWithin = (list: Element, el: Element): Element | undefined => {
  for (let node: Element | null = el; node && node !== list; node = node.parentElement) {
    if (node.parentElement === list) {
      return node;
    }
  }
  return undefined;
};

const spillOf = (entry: Element, nodes: Element[]): Edges => {
  const box = entry.getBoundingClientRect();
  const spill = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      continue;
    }
    spill.left = Math.max(spill.left, box.left - rect.left);
    spill.top = Math.max(spill.top, box.top - rect.top);
    spill.right = Math.max(spill.right, rect.right - box.right);
    spill.bottom = Math.max(spill.bottom, rect.bottom - box.bottom);
  }
  return spill;
};

const viewOf = (list: HTMLElement, view: Window & typeof globalThis): Edges => {
  const edges = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
  for (let el: Element | null = list; el; el = el.parentElement) {
    const style = view.getComputedStyle(el);
    const x = clipsX(style);
    const y = clipsY(style);
    if (!x && !y) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    const box = el as HTMLElement;
    const scaleX = box.offsetWidth > 0 ? rect.width / box.offsetWidth : 1;
    const scaleY = box.offsetHeight > 0 ? rect.height / box.offsetHeight : 1;
    const left = rect.left + el.clientLeft * scaleX;
    const top = rect.top + el.clientTop * scaleY;
    if (x) {
      edges.left = Math.max(edges.left, left);
      edges.right = Math.min(edges.right, left + el.clientWidth * scaleX);
    }
    if (y) {
      edges.top = Math.max(edges.top, top);
      edges.bottom = Math.min(edges.bottom, top + el.clientHeight * scaleY);
    }
  }
  return edges;
};

const ENDPOINT_TRIES = 8;

const shown = (still: HTMLElement[], from: number, step: number): DOMRect | undefined => {
  for (let i = from, tries = 0; i >= 0 && i < still.length && tries < ENDPOINT_TRIES; i += step, tries += 1) {
    const rect = still[i]!.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return rect;
    }
  }
  return undefined;
};

const nearest = (still: HTMLElement[], window: Edges, from: number, vertical: boolean): number => {
  const first = shown(still, 0, 1);
  const last = shown(still, still.length - 1, -1);
  if (!first || !last) {
    return from;
  }
  const d = vertical ? last.top - first.top : last.left - first.left;
  if (d === 0) {
    return from;
  }
  const reaches = (rect: DOMRect) =>
    vertical
      ? d > 0
        ? rect.bottom >= window.top
        : rect.top <= window.bottom
      : d > 0
        ? rect.right >= window.left
        : rect.left <= window.right;
  let low = 0;
  let high = still.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const rect = shown(still, middle, 1) ?? shown(still, middle, -1);
    if (!rect) {
      return from;
    }
    if (reaches(rect)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
};

const sweptBy = (rect: Edges, shift: LayoutPoint, spill: Edges): Edges => ({
  left: Math.min(rect.left, rect.left - shift.x) - spill.left,
  top: Math.min(rect.top, rect.top - shift.y) - spill.top,
  right: Math.max(rect.right, rect.right - shift.x) + spill.right,
  bottom: Math.max(rect.bottom, rect.bottom - shift.y) + spill.bottom,
});

const meets = (a: Edges, b: Edges) =>
  a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom;

const carries = (el: Element, motion: Motion, root: Element) =>
  el === root ||
  root.contains(el) ||
  (motion.run != null && el.contains(root) && motion.run.has(childWithin(el, root) ?? root));

const depthOf = (el: Element) => {
  let depth = 0;
  for (let node = el.parentElement; node; node = node.parentElement) {
    depth += 1;
  }
  return depth;
};

export default class LayoutMotion {
  protected _hold?: AnimationHold;

  protected _rested?: () => void;

  protected _moved = false;

  protected _motions = new Map<HTMLElement, Motion>();

  protected _frame?: () => void;

  protected _waiters = new Set<Waiter>();

  protected _shelves = new WeakMap<Map<HTMLElement, LayoutBox>, Shelf[]>();

  protected _timed = new WeakMap<Element, Timed>();

  constructor(hold?: AnimationHold, rested?: () => void) {
    this._hold = hold;
    this._rested = rested;
  }

  measure(
    root: HTMLElement,
    incoming?: () => boolean,
    placeless?: (el: HTMLElement) => boolean,
    changes?: LayoutChanges,
  ): Map<HTMLElement, LayoutBox> | undefined {
    const view = root.ownerDocument.defaultView;
    if (!view || (!this.styled(root) && !incoming?.())) {
      this.settle();
      return undefined;
    }
    if (!changes) {
      this._timed = new WeakMap();
    }
    const boxes = new Map<HTMLElement, LayoutBox>();
    const shelves: Shelf[] = [];
    const pass = newPass();
    const visit = (parent: Element) => {
      const shelf = changes && parent !== root ? this.shelfOf(parent, changes, pass, root, view, placeless) : undefined;
      if (shelf) {
        shelves.push(shelf);
      }
      const still = new Set<Element>(shelf?.still);
      for (const node of Array.from(parent.children)) {
        if (still.has(node)) {
          continue;
        }
        if (node instanceof view.HTMLElement) {
          if (placeless?.(node)) {
            continue;
          }
          const box = this.boxOf(node, pass, root);
          if (box) {
            boxes.set(node, box);
          }
        }
        if (node.firstElementChild) {
          visit(node);
        }
      }
    };
    visit(root);
    this._shelves.set(boxes, shelves);
    return boxes;
  }

  play(boxes: Map<HTMLElement, LayoutBox> | undefined, starts?: ReadonlyMap<HTMLElement, LayoutStart>): boolean {
    if (!boxes) {
      this.rest();
      return false;
    }
    const targets = this.targetsOf(boxes);
    const { groups, slides } = this.groupsOf(boxes);
    const travels = this.travelsOf(starts);
    for (const [el, slide] of travels) {
      targets.delete(el);
      slides.set(el, slide);
    }
    const kept = new Set<HTMLElement>([...targets.keys(), ...slides.keys()]);
    for (const [list, group] of groups) {
      kept.add(list);
      for (const el of group.held) {
        kept.add(el);
      }
    }
    for (const el of Array.from(this._motions.keys())) {
      if (!kept.has(el)) {
        this.stop(el);
      }
    }
    const started: [HTMLElement, Motion][] = [];
    for (const [list, group] of groups) {
      const running = this._motions.get(list);
      if (running?.anchor === group.anchor && sameBox(running.to, group.to)) {
        continue;
      }
      this.stop(list);
      const motion: Motion = {
        from: group.from,
        to: group.to,
        depth: depthOf(list),
        clock: this.animation(list, [], group.timing, "both", "add"),
        shift: NO_SHIFT,
        changed: true,
        anchor: group.anchor,
        run: group.run,
      };
      motion.clock.currentTime = 0;
      this._motions.set(list, motion);
      started.push([list, motion]);
    }
    const begin = (
      el: HTMLElement,
      to: LayoutBox,
      timing: LayoutTiming,
      changed: boolean,
      from?: LayoutBox,
    ) => {
      const start = from ?? boxes.get(el)!;
      const motion: Motion = {
        from: start,
        to,
        depth: depthOf(el),
        clock: this.animation(el, [], timing, "both", "add"),
        shift: NO_SHIFT,
        changed,
        beside: !travels.has(el) && translates(el),
      };
      const size = getSizeKeyframes(start, to);
      if (size) {
        motion.resize = this.animation(el, size, timing, "backwards");
      }
      for (const animation of this.animationsOf(motion)) {
        animation.currentTime = 0;
      }
      this._motions.set(el, motion);
      started.push([el, motion]);
    };
    for (const [el, { to, timing }] of targets) {
      const motion = this._motions.get(el);
      const running = motion?.held ? undefined : motion;
      if (running ? sameBox(running.to, to) : sameBox(boxes.get(el)!, to)) {
        continue;
      }
      this.stop(el);
      begin(el, to, timing, true);
    }
    for (const [el, { from, to, timing }] of slides) {
      this.stop(el);
      begin(el, to, timing, true, from);
    }
    for (const group of groups.values()) {
      for (const el of group.held) {
        if (!this._motions.has(el)) {
          const motion: Motion = {
            from: group.from,
            to: group.from,
            depth: depthOf(el),
            clock: this.animation(el, [], group.timing, "both", "add"),
            shift: NO_SHIFT,
            changed: false,
            held: true,
            beside: translates(el),
          };
          motion.clock.currentTime = 0;
          this._motions.set(el, motion);
          started.push([el, motion]);
        }
      }
    }
    if (started.length === 0) {
      this.release();
      this.rest();
      return false;
    }
    for (const [el, { to, timing }] of targets) {
      if (!this._motions.has(el)) {
        begin(el, to, timing, false);
      }
    }
    this._moved = true;
    this.update();
    for (const [, motion] of started) {
      for (const animation of this.animationsOf(motion)) {
        animation.play();
        void this._hold?.add(animation).catch(() => undefined);
      }
    }
    this.schedule(started[0]![0].ownerDocument.defaultView);
    this.release();
    return true;
  }

  moving(root: Element): HTMLElement[] {
    return Array.from(this._motions)
      .filter(
        ([el, motion]) =>
          motion.changed && carries(el, motion, root) && !this.ended(motion),
      )
      .map(([el]) => el);
  }

  finished(root: Element): Promise<void> {
    const pending = new Map(
      Array.from(this._motions).filter(
        ([el, motion]) =>
          motion.changed && carries(el, motion, root) && !this.ended(motion),
      ),
    );
    if (pending.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this._waiters.add({ root, pending, resolve });
      for (const motion of pending.values()) {
        void Promise.allSettled(
          this.animationsOf(motion).map((animation) => animation.finished),
        ).then(() => this.release());
      }
    });
  }

  posed(): void {
    if (this._motions.size > 0) {
      this.update();
    }
  }

  leave(el: HTMLElement): void {
    if (this._motions.has(el)) {
      this.stop(el);
      this.release();
    }
  }

  scaleAround(el: HTMLElement): LayoutPoint | undefined {
    const view = el.ownerDocument.defaultView;
    const pass = newPass();
    return view && this.alignedWithin(el.parentElement, pass, view) ? this.scaleOf(el.parentElement, pass, view) : undefined;
  }

  settle(): void {
    this._frame?.();
    this._frame = undefined;
    for (const el of Array.from(this._motions.keys())) {
      this.stop(el);
    }
    this.release();
    this.rest();
  }

  rest(): void {
    if (this._moved && this._motions.size === 0) {
      this._moved = false;
      this._rested?.();
    }
  }

  protected styled(root: HTMLElement): boolean {
    for (const sheet of Array.from(root.querySelectorAll("style"))) {
      const rules = layoutRulesOf(sheet);
      if (rules && (rules.selectors.length === 0 || rules.selectors.some((selector) => matchesAny(root, selector)))) {
        return true;
      }
    }
    return root.querySelector('[style*="layout"]') != null;
  }

  protected targetsOf(
    boxes: Map<HTMLElement, LayoutBox>,
  ): Map<HTMLElement, { to: LayoutBox; timing: LayoutTiming }> {
    const targets = new Map<HTMLElement, { to: LayoutBox; timing: LayoutTiming }>();
    const pass = newPass();
    const resume = this.suspend();
    try {
      for (const el of boxes.keys()) {
        const view = el.ownerDocument.defaultView;
        const timing =
          view && el.isConnected
            ? getLayoutTiming(view.getComputedStyle(el))
            : undefined;
        const to = timing ? this.boxOf(el, pass) : undefined;
        if (timing && to) {
          targets.set(el, { to, timing });
        }
      }
    } finally {
      resume();
    }
    return targets;
  }

  protected travelsOf(starts: ReadonlyMap<HTMLElement, LayoutStart> | undefined): Map<HTMLElement, Slide> {
    const travels = new Map<HTMLElement, Slide>();
    if (!starts || starts.size === 0) {
      return travels;
    }
    const pass = newPass();
    const resume = this.suspend();
    try {
      for (const [el, { box: start, origin }] of starts) {
        const view = el.ownerDocument.defaultView;
        if (!view || !el.isConnected) {
          continue;
        }
        const timing = getLayoutTiming(view.getComputedStyle(el));
        const to = timing ? this.boxOf(el, pass) : undefined;
        if (!timing || !to) {
          continue;
        }
        const scale = this.scaleOf(el.parentElement, pass, view);
        const startScale = origin.isConnected ? this.scaleOf(origin.parentElement, pass, view) : scale;
        const stack = el.parentElement ? view.getComputedStyle(el.parentElement) : undefined;
        const across =
          FLEX.test(stack?.display ?? "") && (stack?.flexDirection ?? "").startsWith("row")
            ? ({ point: "x", size: "width" } as const)
            : ({ point: "y", size: "height" } as const);
        const centre = (box: LayoutBox, factor: number) =>
          box[across.point] + (outerSize(box, across.size) * factor) / 2;
        const from = {
          ...to,
          [across.point]: centre(start, startScale[across.point]) - centre({ ...to, [across.point]: 0 }, scale[across.point]),
        };
        if (!sameBox(from, to)) {
          travels.set(el, { from, to, timing });
        }
      }
    } finally {
      resume();
    }
    return travels;
  }

  protected shelfOf(
    list: Element,
    changes: LayoutChanges,
    pass: PlacePass,
    root: HTMLElement,
    view: Window & typeof globalThis,
    placeless?: (el: HTMLElement) => boolean,
  ): Shelf | undefined {
    if (!(list instanceof view.HTMLElement) || list.childElementCount < SHELF_MIN) {
      return undefined;
    }
    for (let node: Element | null = list; node; node = node === root ? null : node.parentElement) {
      if (changes.changed.has(node)) {
        for (const child of Array.from(list.children)) {
          this._timed.delete(child);
        }
        return undefined;
      }
    }
    const style = view.getComputedStyle(list);
    if (getLayoutTiming(style) || !flowsInOneLine(style) || !this.alignedWithin(list, pass, view)) {
      return undefined;
    }
    const block = BLOCK_FLOW.test(style.display ?? "");
    const grouped = drawsNothing(style) && !clipsX(style) && !clipsY(style);
    const cross = !block && !(style.flexDirection ?? "").startsWith("column") ? "height" : "width";
    const touched = new Set<Element>();
    for (const el of [...changes.changed, ...this._motions.keys()]) {
      const child = el !== list && list.contains(el) ? childWithin(list, el) : undefined;
      if (child) {
        touched.add(child);
        this._timed.delete(child);
      }
    }
    const still: HTMLElement[] = [];
    let ended = false;
    for (const child of Array.from(list.children)) {
      if (child instanceof view.HTMLElement && !touched.has(child) && !placeless?.(child)) {
        if (ended) {
          return undefined;
        }
        still.push(child);
      } else if (still.length > 0) {
        ended = true;
      }
    }
    if (still.length < SHELF_MIN) {
      return undefined;
    }
    const { timing } = this.timedOf(still[0]!, view);
    for (const entry of still) {
      const timed = this.timedOf(entry, view);
      if (
        !sameTiming(timed.timing, timing) ||
        (!timing && timed.inside) ||
        timed.placed ||
        (block && timed.inline)
      ) {
        return undefined;
      }
    }
    for (let i = still.length - 1; i >= 0; i -= 1) {
      const before = this.boxOf(still[i]!, pass, root);
      if (before) {
        const seen = new Map<HTMLElement, LayoutBox>();
        if (timing) {
          for (const entry of this.seenIn(list, still, i, NO_SHIFT, view, cross === "width")) {
            const box = entry === still[i] ? before : this.boxOf(entry, pass, root);
            if (box) {
              seen.set(entry, box);
            }
          }
        }
        return { list, still, reference: still[i]!, before, timing, grouped, cross, seen, placeless };
      }
    }
    return undefined;
  }

  protected timedOf(entry: HTMLElement, view: Window & typeof globalThis): Timed {
    let timed = this._timed.get(entry);
    if (!timed) {
      const nodes = Array.from(entry.querySelectorAll("*"));
      const style = view.getComputedStyle(entry);
      const display = style.display ?? "";
      const position = style.position ?? "static";
      timed = {
        timing: getLayoutTiming(style),
        inside: nodes.some((node) => getLayoutTiming(view.getComputedStyle(node)) != null),
        spill: spillOf(entry, nodes),
        inline: display.startsWith("inline") || display === "contents",
        placed: (position !== "static" && position !== "relative") || (style.cssFloat ?? "none") !== "none",
      };
      this._timed.set(entry, timed);
    }
    return timed;
  }

  protected groupsOf(boxes: Map<HTMLElement, LayoutBox>): {
    groups: Map<HTMLElement, Group>;
    slides: Map<HTMLElement, Slide>;
  } {
    const groups = new Map<HTMLElement, Group>();
    const slides = new Map<HTMLElement, Slide>();
    const pass = newPass();
    const resume = this.suspend();
    try {
      for (const shelf of this._shelves.get(boxes) ?? []) {
        const { list, still, reference, before, timing, grouped, cross, seen, placeless } = shelf;
        const view = list.ownerDocument.defaultView;
        if (!timing || !view || !list.isConnected) {
          continue;
        }
        const slide = (entry: HTMLElement, from: LayoutBox | undefined, shift: LayoutPoint) => {
          const end = this.boxOf(entry, pass);
          const start = from ?? (end && { ...end, x: end.x - shift.x, y: end.y - shift.y });
          if (end && start && !sameBox(start, end)) {
            slides.set(entry, { from: start, to: end, timing });
          }
        };
        const kept = still.every(
          (entry, i) =>
            entry.parentElement === list &&
            (i === still.length - 1 || entry.nextElementSibling === still[i + 1]),
        );
        const was = boxes.get(list);
        const now = kept ? this.boxOf(list, pass) : undefined;
        const to = now ? this.boxOf(reference, pass) : undefined;
        if (
          !was ||
          !now ||
          !to ||
          differs(was[cross], now[cross]) ||
          changedInsets(was, now).length > 0 ||
          !sameSize(before, to)
        ) {
          for (const [entry, from] of seen) {
            if (entry.parentElement === list) {
              slide(entry, from, NO_SHIFT);
            }
          }
          continue;
        }
        const shift = { x: to.x - before.x, y: to.y - before.y };
        if (!grouped) {
          if (differs(shift.x, 0) || differs(shift.y, 0)) {
            for (const entry of this.seenIn(list, still, still.indexOf(reference), shift, view, cross === "width")) {
              slide(entry, seen.get(entry), shift);
            }
          }
          continue;
        }
        const running = this._motions.get(list);
        if (!running?.anchor && !differs(shift.x, 0) && !differs(shift.y, 0)) {
          continue;
        }
        const resting = new Set<Element>(still);
        const held = Array.from(list.children).filter(
          (child): child is HTMLElement =>
            child instanceof view.HTMLElement && !resting.has(child) && !placeless?.(child),
        );
        groups.set(list, { anchor: reference, from: before, to, timing, held, run: resting });
      }
    } finally {
      resume();
    }
    return { groups, slides };
  }

  protected seenIn(
    list: HTMLElement,
    still: HTMLElement[],
    from: number,
    shift: LayoutPoint,
    view: Window & typeof globalThis,
    vertical: boolean,
  ): HTMLElement[] {
    const window = viewOf(list, view);
    const start = nearest(still, window, from, vertical);
    const seen: HTMLElement[] = [];
    for (const step of [-1, 1]) {
      let last: DOMRect | undefined;
      for (let i = step < 0 ? start : start + 1; i >= 0 && i < still.length; i += step) {
        const entry = still[i]!;
        const rect = entry.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          continue;
        }
        const swept = sweptBy(rect, shift, this.timedOf(entry, view).spill);
        if (meets(swept, window)) {
          seen.push(entry);
        } else if (
          last &&
          (vertical
            ? (rect.top < last.top && swept.bottom < window.top) || (rect.top > last.top && swept.top > window.bottom)
            : (rect.left < last.left && swept.right < window.left) || (rect.left > last.left && swept.left > window.right))
        ) {
          break;
        }
        last = rect;
      }
    }
    return seen;
  }

  protected update(): boolean {
    const pass = newPass();
    const ordered = Array.from(this._motions).sort(
      ([, a], [, b]) => a.depth - b.depth,
    );
    const moving = ordered.some(([, motion]) =>
      this.animationsOf(motion).some((a) => a.playState !== "finished"),
    );
    if (!moving) {
      this.settle();
      return false;
    }
    const shifted = new Map<Element, Motion>();
    const write = () => {
      for (const motion of shifted.values()) {
        (motion.clock.effect as KeyframeEffect | null)?.setKeyframes(
          translateFrames(motion),
        );
      }
      shifted.clear();
    };
    const pendingAbove = (el: Element) => {
      for (let node = el.parentElement; node; node = node.parentElement) {
        if (shifted.has(node)) {
          return true;
        }
      }
      return false;
    };
    for (const [el, motion] of ordered) {
      if (shifted.size > 0 && pendingAbove(el)) {
        write();
      }
      const view = el.ownerDocument.defaultView;
      if (
        !el.isConnected ||
        !view ||
        !this.alignedWithin(el.parentElement, pass, view) ||
        (motion.anchor && motion.anchor.parentElement !== el)
      ) {
        this.stop(el);
        continue;
      }
      const progress = motion.clock.effect?.getComputedTiming().progress ?? 1;
      const shift = settledShift(this.shiftOf(el, motion, progress, pass));
      if (shift.x !== motion.shift.x || shift.y !== motion.shift.y) {
        motion.shift = shift;
        shifted.set(el, motion);
      }
    }
    write();
    this.release();
    this.rest();
    return this._motions.size > 0;
  }

  protected ended(motion: Motion): boolean {
    return this.animationsOf(motion).every(
      (animation) => animation.playState === "finished" || animation.playState === "idle",
    );
  }

  protected release(): void {
    for (const waiter of Array.from(this._waiters)) {
      for (const [el, motion] of Array.from(waiter.pending)) {
        if (
          this._motions.get(el) !== motion ||
          this.ended(motion) ||
          !carries(el, motion, waiter.root)
        ) {
          waiter.pending.delete(el);
        }
      }
      if (waiter.pending.size === 0) {
        this._waiters.delete(waiter);
        waiter.resolve();
      }
    }
  }

  protected schedule(view: (Window & typeof globalThis) | null): void {
    if (!view || this._frame) {
      return;
    }
    const tick = () => {
      this._frame = undefined;
      if (this.update()) {
        this.schedule(view);
      }
    };
    if (view.requestAnimationFrame) {
      const id = view.requestAnimationFrame(tick);
      this._frame = () => view.cancelAnimationFrame?.(id);
    } else {
      const id = view.setTimeout(tick, 16);
      this._frame = () => view.clearTimeout(id);
    }
  }

  protected shiftOf(
    el: HTMLElement,
    motion: Motion,
    progress: number,
    pass: PlacePass,
  ): LayoutPoint {
    const view = el.ownerDocument.defaultView;
    const scale = view ? this.scaleOf(el.parentElement, pass, view) : UNIT;
    const carried = this.carried(el, pass);
    const shift = motion.held
      ? { x: -carried.x, y: -carried.y }
      : getLayoutShift(
          motion.from,
          motion.to,
          this.placeOf(motion.anchor ?? el, pass),
          progress,
          carried,
        );
    return { x: shift.x / scale.x, y: shift.y / scale.y };
  }

  protected placeOf(el: HTMLElement, pass: PlacePass): LayoutPoint {
    const known = pass.places.get(el);
    if (known) {
      return known;
    }
    const view = el.ownerDocument.defaultView;
    const parent = el.offsetParent as HTMLElement | null;
    const base = parent ? this.placeOf(parent, pass) : NO_SHIFT;
    const scale = parent && view ? this.scaleOf(parent, pass, view) : UNIT;
    const offset = (parent && view && this.offsetWithin(el, parent, pass, view)) ?? {
      x: ((parent?.clientLeft ?? 0) + el.offsetLeft) * scale.x,
      y: ((parent?.clientTop ?? 0) + el.offsetTop) * scale.y,
    };
    const place = { x: base.x + offset.x, y: base.y + offset.y };
    pass.places.set(el, place);
    return place;
  }

  protected offsetWithin(
    el: HTMLElement,
    parent: HTMLElement,
    pass: PlacePass,
    view: Window & typeof globalThis,
  ): LayoutPoint | undefined {
    const style = view.getComputedStyle(el);
    const translate = pixels(style.translate ?? "");
    const transform = moved(style.transform);
    if (
      !translate ||
      !transform ||
      style.rotate !== "none" ||
      style.scale !== "none"
    ) {
      return undefined;
    }
    const rect = el.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    const scale = this.scaleOf(el.parentElement, pass, view);
    return {
      x: rect.left - parentRect.left - (translate[0]! + transform[0]!) * scale.x,
      y: rect.top - parentRect.top - (translate[1]! + transform[1]!) * scale.y,
    };
  }

  protected alignedWithin(
    el: Element | null,
    pass: PlacePass,
    view: Window & typeof globalThis,
  ): boolean {
    if (!el) {
      return true;
    }
    const known = pass.aligned.get(el);
    if (known != null) {
      return known;
    }
    const aligned =
      diagonalOf(view.getComputedStyle(el)) !== undefined &&
      this.alignedWithin(el.parentElement, pass, view);
    pass.aligned.set(el, aligned);
    return aligned;
  }

  protected scaleOf(
    el: Element | null,
    pass: PlacePass,
    view: Window & typeof globalThis,
  ): LayoutPoint {
    if (!el) {
      return UNIT;
    }
    const known = pass.scales.get(el);
    if (known) {
      return known;
    }
    const scale = this.measuredScaleOf(el, view) ?? this.composedScaleOf(el, pass, view);
    pass.scales.set(el, scale);
    return scale;
  }

  protected measuredScaleOf(
    el: Element,
    view: Window & typeof globalThis,
  ): LayoutPoint | undefined {
    if (!(el instanceof view.HTMLElement)) {
      return undefined;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const rect = el.getBoundingClientRect();
    if (!(width > 0) || !(height > 0) || !(rect.width > 0) || !(rect.height > 0)) {
      return undefined;
    }
    const near = (a: number, b: number) => Math.abs(a / b - 1) <= UNSCALED;
    if (near(rect.width, width) && near(rect.height, height)) {
      return UNIT;
    }
    const style = view.getComputedStyle(el);
    const box = (axis: "width" | "height") =>
      Number.parseFloat(style[axis]) +
      (style.boxSizing === "border-box"
        ? 0
        : SIDES[axis].reduce((sum, side) => sum + (Number.parseFloat(style[side]) || 0), 0));
    const boxWidth = box("width");
    const boxHeight = box("height");
    return boxWidth > 0 && boxHeight > 0
      ? { x: rect.width / boxWidth, y: rect.height / boxHeight }
      : undefined;
  }

  protected composedScaleOf(
    el: Element,
    pass: PlacePass,
    view: Window & typeof globalThis,
  ): LayoutPoint {
    const above = this.scaleOf(el.parentElement, pass, view);
    const own = diagonalOf(view.getComputedStyle(el)) ?? UNIT;
    return { x: above.x * own.x, y: above.y * own.y };
  }

  protected boxOf(
    el: HTMLElement,
    pass: PlacePass,
    inFlightWithin?: HTMLElement,
  ): LayoutBox | undefined {
    const view = el.ownerDocument.defaultView;
    if (
      !view ||
      el.getClientRects().length === 0 ||
      !this.alignedWithin(el.parentElement, pass, view)
    ) {
      return undefined;
    }
    let { x, y } = this.placeOf(el, pass);
    if (inFlightWithin) {
      for (
        let node: HTMLElement | null = el;
        node && node !== inFlightWithin;
        node = node.parentElement
      ) {
        const shift = this._motions.get(node)?.shift;
        if (shift) {
          const scale = this.scaleOf(node.parentElement, pass, view);
          x += shift.x * scale.x;
          y += shift.y * scale.y;
        }
      }
    }
    const style = view.getComputedStyle(el);
    const insets: Partial<Record<LayoutInset, number>> = {};
    for (const inset of INSETS) {
      insets[inset] = Number.parseFloat(style[inset]);
    }
    const undrawn = BORDERS.filter(([, line]) => UNDRAWN.test(style[line])).map(
      ([inset]) => inset,
    );
    return {
      x,
      y,
      width: Number.parseFloat(style.width),
      height: Number.parseFloat(style.height),
      insets,
      sizing: style.boxSizing,
      ...(undrawn.length > 0 ? { undrawn } : {}),
    };
  }

  protected carried(el: HTMLElement, pass: PlacePass): LayoutPoint {
    const view = el.ownerDocument.defaultView;
    const carried = { x: 0, y: 0 };
    for (let node = el.parentElement; node && view; node = node.parentElement) {
      const shift = this._motions.get(node)?.shift;
      if (shift) {
        const scale = this.scaleOf(node.parentElement, pass, view);
        carried.x += shift.x * scale.x;
        carried.y += shift.y * scale.y;
      }
    }
    return carried;
  }

  protected animationsOf(motion: Motion): Animation[] {
    return motion.resize ? [motion.clock, motion.resize] : [motion.clock];
  }

  protected suspend(): () => void {
    const held: [Animation, CSSNumberish | null][] = [];
    for (const motion of this._motions.values()) {
      for (const animation of this.animationsOf(motion)) {
        held.push([animation, animation.currentTime]);
        const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
        animation.currentTime = end;
      }
    }
    return () => {
      for (const [animation, time] of held) {
        animation.currentTime = time;
      }
    };
  }

  protected animation(
    el: HTMLElement,
    keyframes: Keyframe[],
    timing: LayoutTiming,
    fill: FillMode,
    composite?: CompositeOperation,
  ): Animation {
    return new Animation(
      new KeyframeEffect(el, keyframes, {
        duration: timing.duration,
        delay: timing.delay,
        easing: timing.easing,
        fill,
        ...(composite ? { composite } : {}),
      }),
    );
  }

  protected stop(el: HTMLElement): void {
    const motion = this._motions.get(el);
    if (motion) {
      this._motions.delete(el);
      for (const animation of this.animationsOf(motion)) {
        animation.cancel();
      }
    }
  }
}
