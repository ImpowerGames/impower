import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type LayoutMotion from "../../../../spark-dom/src/classes/LayoutMotion";
import type { LayoutPoint } from "../../../../spark-dom/src/classes/LayoutMotion";
import { LEAVING_ATTRIBUTE, REMOVED } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";
import { stampLeaving, unstampLeaving } from "../utils/leavingStamp";
import { liftsOf, type Lift } from "../utils/liftsOf";
import { isStream, shownEntries } from "../utils/streamEntries";
import { covers, hides, holdsPlaced, paintPlace, paintStyles, paints, type Painted, type PaintPlace, type PaintStyles } from "../utils/paintOrder";

const FREED: Readonly<Record<string, string>> = {
  position: "absolute",
  "box-sizing": "border-box",
  "margin-top": "0",
  "margin-right": "0",
  "margin-bottom": "0",
  "margin-left": "0",
  "min-width": "0",
  "min-height": "0",
  "max-width": "none",
  "max-height": "none",
  right: "auto",
  bottom: "auto",
  order: "0",
  "grid-row-start": "auto",
  "grid-row-end": "auto",
  "grid-column-start": "auto",
  "grid-column-end": "auto",
};

const UNPAINTED: Readonly<Record<string, string>> = {
  "background-color": "transparent",
  "background-image": "none",
  "box-shadow": "none",
  "border-top-color": "transparent",
  "border-right-color": "transparent",
  "border-bottom-color": "transparent",
  "border-left-color": "transparent",
};

const INSETS = {
  width: ["padding-left", "padding-right", "border-left-width", "border-right-width"],
  height: ["padding-top", "padding-bottom", "border-top-width", "border-bottom-width"],
} as const;

const HELD = [
  ...Object.keys(FREED),
  ...INSETS.width,
  ...INSETS.height,
  "width",
  "height",
  "left",
  "top",
  "z-index",
  "clip-path",
  ...Object.keys(UNPAINTED),
];

const LAYOUT_UNITS = 64;

const UNCLIPPED = "-100vmax";

const SETTLED_PX = 0.02;

const MOVED_PX = 0.1;

const ASIDE = "-1000000px";

const EXTENT = ["x", "y", "width", "height"] as const;

const pixelsOf = (style: CSSStyleDeclaration, names: readonly string[]): number =>
  names.reduce((sum, name) => sum + (Number.parseFloat(style.getPropertyValue(name)) || 0), 0);

interface Written {
  now: string;
  before: string;
  priority: string;
}

interface Extent extends LayoutPoint {
  width: number;
  height: number;
}

interface Leaver {
  parent: HTMLElement;
  free: boolean;
  still: boolean;
  stays: boolean;
  held?: { parent?: Extent; box?: Extent; scrolled: LayoutPoint };
  cover?: Readonly<Record<string, string>>;
  inert: boolean;
  spot?: LayoutPoint;
  scale?: LayoutPoint;
  place: PaintPlace;
  stood: Set<HTMLElement>;
  on: ReadonlySet<HTMLElement>;
  size?: { width: number; height: number };
  fix: LayoutPoint;
  moved: LayoutPoint;
  written: Map<string, Written>;
  look: ReadonlyMap<string, string>;
}

export interface LeavingElementsHost {
  overlay(): HTMLElement | undefined;
  element(id: string): HTMLElement | undefined;
  motion: Pick<LayoutMotion, "leave" | "scaleAround">;
}

const quietly = (el: HTMLElement, write: () => void): void => {
  const animations = () => (typeof el.getAnimations === "function" ? el.getAnimations() : []);
  const before = new Set(animations());
  write();
  for (const animation of animations()) {
    if (!before.has(animation) && "transitionProperty" in animation) {
      animation.cancel();
    }
  }
};

export class LeavingElements {
  protected _leaving = new Map<HTMLElement, Leaver>();

  protected _raised = new Map<HTMLElement, Map<string, Written>>();

  protected _taken: HTMLElement[] = [];

  protected _frame?: () => void;

  constructor(protected readonly _host: LeavingElementsHost) {}

  has(el: Element): boolean {
    return this._leaving.has(el as HTMLElement);
  }

  still(el: Element): boolean {
    return Boolean(this._leaving.get(el as HTMLElement)?.still);
  }

  lookOf(el: Element, name: string): string | undefined {
    const leaver = this._leaving.get(el as HTMLElement);
    return leaver?.written.has(name) ? leaver.look.get(name) : undefined;
  }

  heldLook(el: Element): ReadonlyMap<string, string> {
    const { written, look } = this._leaving.get(el as HTMLElement) ?? {};
    return new Map([...(look ?? [])].filter(([name]) => written?.has(name)));
  }

  get removed(): HTMLElement[] {
    return [...this._leaving.keys()].filter((el) => el.getAttribute(LEAVING_ATTRIBUTE) === REMOVED);
  }

  freedIn(scroller: Element): HTMLElement[] {
    return [...this._leaving].filter(([el, { written }]) => written.has("position") && scroller.contains(el)).map(([el]) => el);
  }

  turnsPageIn(scroller: Element): boolean {
    return this.freedIn(scroller).some((el) => isStream(this._leaving.get(el)!.parent));
  }

  without(scroller: HTMLElement, read: () => number): number {
    const aside = this.freedIn(scroller).map((el) => [el, el.style.getPropertyValue("top"), el.style.getPropertyPriority("top")] as const);
    aside.forEach(([el]) => quietly(el, () => el.style.setProperty("top", ASIDE)));
    const found = read();
    aside.forEach(([el, top, priority]) => quietly(el, () => el.style.setProperty("top", top, priority)));
    return found;
  }

  exclude(boxes: Map<HTMLElement, unknown> | undefined): void {
    for (const el of [...(boxes?.keys() ?? [])]) {
      const root = el.closest(`[${LEAVING_ATTRIBUTE}]`);
      const leaver = root ? this._leaving.get(root as HTMLElement) : undefined;
      if (root && !leaver?.stays && (root === el || !leaver?.still)) {
        boxes!.delete(el);
      }
    }
  }

  take(ops: readonly IMessage[]): void {
    const overlay = this._host.overlay();
    const lifted = new Map<HTMLElement, Lift>();
    for (const lift of ops.flatMap(liftsOf)) {
      const el = this._host.element(lift.element);
      if (el && this._leaving.has(el) && !lift.still) {
        this._leaving.get(el)!.still = false;
      }
      if (el?.isConnected && el.parentElement && !el.closest(`[${LEAVING_ATTRIBUTE}]`)) {
        lifted.set(el, lift);
      }
    }
    const outermost = [...lifted.keys()].filter((el) => ![...lifted.keys()].some((other) => other !== el && other.contains(el)));
    if (overlay && outermost.length > 0) {
      [...this._raised.keys()].forEach((el) => this.lower(el));
      const leavers = outermost.map((el) => [el, this.measured(el, lifted.get(el)!)] as const);
      for (const [el, leaver] of leavers) {
        this._leaving.set(el, leaver);
        this._taken.push(el);
        stampLeaving(el, overlay, lifted.get(el)!.removed);
        el.setAttribute("inert", "");
      }
    }
    for (const [el, leaver] of this._leaving) {
      if (leaver.spot) {
        leaver.held = this.extents(el, leaver);
      }
    }
  }

  pin(): void {
    this.freeAll(this._taken.splice(0).filter((el) => {
      const leaver = this._leaving.get(el);
      return leaver?.spot && !leaver.free;
    }));
  }

  pinResized(): void {
    this.freeAll([...this._leaving].filter(([el, leaver]) => !leaver.written.has("position") && this.resized(el, leaver)).map(([el]) => el));
  }

  protected freeAll(elements: readonly HTMLElement[]): void {
    for (const el of elements) {
      this._host.motion.leave(el);
    }
    for (const el of elements) {
      this.free(el, this._leaving.get(el)!);
    }
  }

  protected resized(el: HTMLElement, { size, scale, spot }: Leaver): boolean {
    const style = spot && el.getClientRects().length > 0 ? el.ownerDocument.defaultView?.getComputedStyle(el) : undefined;
    if (!style || !size) {
      return false;
    }
    const now = this.sizeOf(el, style, scale);
    return Math.abs(now.width - size.width) > MOVED_PX || Math.abs(now.height - size.height) > MOVED_PX;
  }

  protected free(el: HTMLElement, leaver: Leaver): void {
    quietly(el, () => {
      this.write(el, leaver.written, {
        ...FREED,
        ...(!leaver.place.stacks ? { "z-index": "auto" } : {}),
        ...leaver.cover,
        width: `${leaver.size!.width}px`,
        height: `${leaver.size!.height}px`,
      });
      this.place(el, leaver);
    });
    const landed = this.spotOf(el, leaver.parent, leaver.scale, true);
    const fix = { x: leaver.spot!.x - landed.x, y: leaver.spot!.y - landed.y };
    if (Math.abs(fix.x) > SETTLED_PX || Math.abs(fix.y) > SETTLED_PX) {
      leaver.fix = fix;
      quietly(el, () => this.place(el, leaver));
    }
  }

  protected extents(el: HTMLElement, { parent, scale }: Leaver): Leaver["held"] {
    const overlay = this._host.overlay()?.getBoundingClientRect();
    const { x: across, y: down } = scale ?? { x: 1, y: 1 };
    const extent = (of: Element | null): Extent | undefined => {
      if (!overlay || !of || of.getClientRects().length === 0) {
        return undefined;
      }
      const rect = of.getBoundingClientRect();
      return {
        x: (rect.left - overlay.left) / across,
        y: (rect.top - overlay.top) / down,
        width: rect.width / across,
        height: rect.height / down,
      };
    };
    return { parent: extent(parent), box: extent(el.offsetParent), scrolled: { x: parent.scrollLeft, y: parent.scrollTop } };
  }

  protected keep(el: HTMLElement, leaver: Leaver): void {
    const { held } = leaver;
    leaver.held = undefined;
    const now = held && el.isConnected ? this.extents(el, leaver) : undefined;
    if (!held?.parent || !now?.parent) {
      return;
    }
    if (!leaver.written.has("position")) {
      if (!held.box || !now.box || EXTENT.every((side) => Math.abs(held.box![side] - now.box![side]) <= MOVED_PX)) {
        return;
      }
      this.freeAll([el]);
    }
    leaver.spot = {
      x: leaver.spot!.x + now.scrolled.x - held.scrolled.x,
      y: leaver.spot!.y + now.scrolled.y - held.scrolled.y,
    };
    const moved = { x: held.parent.x - now.parent.x, y: held.parent.y - now.parent.y };
    if (Math.abs(moved.x) > MOVED_PX || Math.abs(moved.y) > MOVED_PX) {
      leaver.fix = { x: leaver.fix.x + moved.x, y: leaver.fix.y + moved.y };
      leaver.moved = { x: leaver.moved.x + moved.x, y: leaver.moved.y + moved.y };
    }
  }

  follow(): void {
    for (const [el, leaver] of this._leaving) {
      const drawn = this.standing(leaver.parent);
      leaver.stood.forEach((other) => !drawn.has(other) && leaver.stood.delete(other));
      this.keep(el, leaver);
    }
    this._frame?.();
    this._frame = undefined;
    if (!this.arrange()) {
      return;
    }
    const view = this._host.overlay()?.ownerDocument.defaultView;
    if (!view?.requestAnimationFrame) {
      return;
    }
    const tick = () => {
      this._frame = undefined;
      if (this.followHolders()) {
        schedule();
      }
    };
    const schedule = () => {
      const id = view.requestAnimationFrame(tick);
      this._frame = () => view.cancelAnimationFrame(id);
    };
    schedule();
  }

  posed(): void {
    if (this._frame) {
      this.followHolders();
    }
  }

  restore(el: HTMLElement): void {
    const leaver = this._leaving.get(el);
    if (!leaver) {
      return;
    }
    this._leaving.delete(el);
    this._leaving.forEach(({ stood }) => stood.delete(el));
    this._taken = this._taken.filter((taken) => taken !== el);
    this.lower(el);
    quietly(el, () => {
      this.unwrite(el, leaver.written);
      unstampLeaving(el);
      if (!leaver.inert) {
        el.removeAttribute("inert");
      }
    });
    this.arrange();
  }

  drop(root: Element): void {
    for (const sibling of [...this._raised.keys()]) {
      if (root.contains(sibling)) {
        this._raised.delete(sibling);
      }
    }
    let dropped = false;
    for (const el of [...this._leaving.keys()]) {
      if (root === el || root.contains(el)) {
        this._leaving.delete(el);
        dropped = true;
      }
    }
    if (dropped) {
      this.arrange(root);
    }
  }

  clear(): void {
    for (const el of [...this._leaving.keys()]) {
      this.restore(el);
    }
    this._frame?.();
    this._frame = undefined;
  }

  protected measured(el: HTMLElement, { still, stays }: Pick<Lift, "still" | "stays">): Leaver {
    const parent = el.parentElement!;
    const view = el.ownerDocument.defaultView;
    const style = view?.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const beside = [...this.drawn(parent)].filter((other) => other !== el);
    const buried = !paintPlace(el).positioned && beside.some((other) => hides(other, rect));
    const leaver: Leaver = {
      parent,
      free: style?.position === "absolute",
      still,
      stays,
      inert: el.hasAttribute("inert"),
      place: paintPlace(el, buried),
      stood: this.standing(parent),
      on: new Set(beside.filter((other) => covers(other, rect))),
      fix: { x: 0, y: 0 },
      moved: { x: 0, y: 0 },
      written: new Map(),
      look: new Map(),
    };
    if (stays || !style || style.position === "fixed" || el.getClientRects().length === 0) {
      return leaver;
    }
    leaver.look = new Map(HELD.map((name) => [name, style.getPropertyValue(name)]));
    leaver.scale = this._host.motion.scaleAround(el);
    leaver.size = this.sizeOf(el, style, leaver.scale);
    leaver.spot = this.spotOf(el, parent, leaver.scale);
    const unpainted = buried && leaver.place.positioned;
    if (!leaver.free && holdsPlaced(el)) {
      this.cover(el, style, leaver, unpainted);
    }
    if (unpainted) {
      leaver.cover = { ...leaver.cover, ...UNPAINTED };
    }
    return leaver;
  }

  protected sizeOf(el: HTMLElement, style: CSSStyleDeclaration, scale: LayoutPoint | undefined): { width: number; height: number } {
    const rect = el.getBoundingClientRect();
    const across = (axis: "width" | "height") => {
      const inner = Number.parseFloat(style[axis]);
      if (!Number.isFinite(inner)) {
        return Math.ceil((rect[axis] / (scale?.[axis === "width" ? "x" : "y"] ?? 1)) * LAYOUT_UNITS) / LAYOUT_UNITS;
      }
      const insets = style.boxSizing === "border-box" ? 0 : pixelsOf(style, INSETS[axis]);
      return Math.round((inner + insets) * LAYOUT_UNITS) / LAYOUT_UNITS;
    };
    return { width: across("width"), height: across("height") };
  }

  protected cover(el: HTMLElement, style: CSSStyleDeclaration, leaver: Leaver, unpainted: boolean): void {
    const box = el.offsetParent as HTMLElement | null;
    const around = box ? el.ownerDocument.defaultView?.getComputedStyle(box) : undefined;
    const { size, spot, scale } = leaver;
    if (!box || !around || !size || !spot || (!unpainted && paints(style) && size.width > 0 && size.height > 0)) {
      return;
    }
    const at = this.within(leaver, box);
    const inner = (axis: "width" | "height", client: number) => {
      const exact = this.sizeOf(box, around, scale)[axis] - pixelsOf(around, INSETS[axis].slice(2));
      return Math.abs(exact - client) < 1 ? exact : client;
    };
    const full = { width: inner("width", box.clientWidth), height: inner("height", box.clientHeight) };
    const pad = (side: "top" | "right" | "bottom" | "left", room: number) =>
      `${Math.max(0, room) + pixelsOf(style, [`padding-${side}`, `border-${side}-width`])}px`;
    leaver.cover = {
      "padding-top": pad("top", at.y),
      "padding-right": pad("right", full.width - at.x - size.width),
      "padding-bottom": pad("bottom", full.height - at.y - size.height),
      "padding-left": pad("left", at.x),
      "border-top-width": "0",
      "border-right-width": "0",
      "border-bottom-width": "0",
      "border-left-width": "0",
      ...UNPAINTED,
    };
    leaver.size = full;
    leaver.spot = { x: spot.x - at.x, y: spot.y - at.y };
  }

  protected within({ parent, spot, scale, fix }: Leaver, box: HTMLElement | null): LayoutPoint {
    const away = box != null && box !== parent;
    const base = away ? this.spotOf(parent, box, scale) : { x: parent.scrollLeft, y: parent.scrollTop };
    const edge = box ?? parent;
    return {
      x: spot!.x - parent.scrollLeft + base.x + fix.x - edge.clientLeft,
      y: spot!.y - parent.scrollTop + base.y + fix.y - edge.clientTop,
    };
  }

  protected spotOf(el: HTMLElement, holder: HTMLElement, scale: LayoutPoint | undefined, pinned = false): LayoutPoint {
    if (!scale) {
      const inside = el.offsetParent === holder;
      const base = inside ? { x: -holder.clientLeft, y: -holder.clientTop } : { x: holder.offsetLeft, y: holder.offsetTop };
      const scrolled = pinned && !inside ? { x: holder.scrollLeft, y: holder.scrollTop } : { x: 0, y: 0 };
      return { x: el.offsetLeft - base.x + scrolled.x, y: el.offsetTop - base.y + scrolled.y };
    }
    const rect = el.getBoundingClientRect();
    const around = holder.getBoundingClientRect();
    return {
      x: (rect.left - around.left) / scale.x + holder.scrollLeft,
      y: (rect.top - around.top) / scale.y + holder.scrollTop,
    };
  }

  protected place(el: HTMLElement, leaver: Leaver): boolean {
    const { parent, spot, written } = leaver;
    const box = el.offsetParent as HTMLElement | null;
    const away = box != null && box !== parent;
    const seen = away ? { x: spot!.x - parent.scrollLeft, y: spot!.y - parent.scrollTop } : spot!;
    const at = this.within(leaver, box);
    this.write(el, written, { left: `${at.x}px`, top: `${at.y}px` });
    this.clip(el, leaver, box, seen);
    return away || el.ownerDocument.defaultView?.getComputedStyle(parent).position === "static";
  }

  protected clip(el: HTMLElement, { parent, scale, size, moved, written }: Leaver, box: HTMLElement | null, seen: LayoutPoint): void {
    const view = el.ownerDocument.defaultView;
    if (!view || (!written.has("clip-path") && view.getComputedStyle(el).clipPath !== "none")) {
      return;
    }
    const cut = { top: -Infinity, right: -Infinity, bottom: -Infinity, left: -Infinity };
    let [x, y] = [seen.x + moved.x, seen.y + moved.y];
    for (let node = parent; box && node !== box; ) {
      const { overflowX, overflowY } = view.getComputedStyle(node);
      if (overflowX !== "visible") {
        cut.left = Math.max(cut.left, node.clientLeft - x);
        cut.right = Math.max(cut.right, x + size!.width - node.clientLeft - node.clientWidth);
      }
      if (overflowY !== "visible") {
        cut.top = Math.max(cut.top, node.clientTop - y);
        cut.bottom = Math.max(cut.bottom, y + size!.height - node.clientTop - node.clientHeight);
      }
      const up = node.parentElement;
      if (!up) {
        break;
      }
      const spot = this.spotOf(node, up, scale);
      x += spot.x - up.scrollLeft;
      y += spot.y - up.scrollTop;
      node = up;
    }
    const sides = [cut.top, cut.right, cut.bottom, cut.left];
    if (sides.some(Number.isFinite)) {
      const inset = sides.map((side) => (Number.isFinite(side) ? `${side}px` : UNCLIPPED)).join(" ");
      this.write(el, written, { "clip-path": `inset(${inset})` });
    } else if (written.has("clip-path")) {
      this.unwrite(el, new Map([["clip-path", written.get("clip-path")!]]));
      written.delete("clip-path");
    }
  }

  protected followHolders(): boolean {
    let follows = false;
    for (const [el, leaver] of this._leaving) {
      if (leaver.written.has("position") && el.isConnected) {
        quietly(el, () => {
          follows = this.place(el, leaver) || follows;
        });
      }
    }
    return follows;
  }

  protected drawn(parent: Element): Set<HTMLElement> {
    return new Set(
      Array.from(parent.children as HTMLCollectionOf<HTMLElement>).filter((el) => el.style && el.getClientRects().length > 0),
    );
  }

  protected standing(parent: Element): Set<HTMLElement> {
    return new Set([...this.drawn(parent), ...shownEntries(parent)]);
  }

  protected arranged(gone?: Element): PaintStyles {
    const styles: PaintStyles = new Map();
    const leavers = [...this._leaving.keys()].filter((el) => el !== gone && el.parentElement);
    for (const parent of new Set(leavers.map((el) => el.parentElement!))) {
      const children = [...this.drawn(parent)].filter((el) => el !== gone);
      const entries = shownEntries(parent).filter((entry) => !this._leaving.has(entry));
      const arrives = (el: HTMLElement, { stood }: Leaver) =>
        !stood.has(el) || entries.some((entry) => !stood.has(entry) && el.contains(entry));
      const painted = children.map((el): Painted => {
        const leaver = this._leaving.get(el);
        return {
          el,
          place: leaver?.place ?? paintPlace(el),
          ...(leaver ? { pinned: leaver.written.has("position"), under: (other) => arrives(other, leaver), on: leaver.on } : {}),
        };
      });
      for (const [el, style] of paintStyles(parent, painted)) {
        styles.set(el, { ...styles.get(el), ...style });
      }
    }
    return styles;
  }

  protected arrange(gone?: Element): boolean {
    [...this._raised.keys()].forEach((el) => this.lower(el));
    for (const [el, style] of this.arranged(gone)) {
      const written = new Map<string, Written>();
      this._raised.set(el, written);
      quietly(el, () => this.write(el, written, style));
    }
    return this.followHolders();
  }

  protected lower(el: HTMLElement): void {
    const written = this._raised.get(el);
    if (written) {
      this._raised.delete(el);
      quietly(el, () => this.unwrite(el, written));
    }
  }

  protected write(el: HTMLElement, written: Map<string, Written>, style: Readonly<Record<string, string>>): void {
    for (const [name, value] of Object.entries(style)) {
      const prior = written.get(name);
      const before = prior ?? { before: el.style.getPropertyValue(name), priority: el.style.getPropertyPriority(name) };
      if (prior && el.style.getPropertyValue(name) !== prior.now) {
        before.before = el.style.getPropertyValue(name);
        before.priority = el.style.getPropertyPriority(name);
      }
      el.style.setProperty(name, value);
      written.set(name, { ...before, now: el.style.getPropertyValue(name) });
    }
  }

  protected unwrite(el: HTMLElement, written: ReadonlyMap<string, Written>): void {
    for (const [name, { now, before, priority }] of written) {
      if (el.style.getPropertyValue(name) !== now) {
        continue;
      }
      if (before) {
        el.style.setProperty(name, before, priority);
      } else {
        el.style.removeProperty(name);
      }
    }
  }
}
