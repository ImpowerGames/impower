import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type LayoutMotion from "../../../../spark-dom/src/classes/LayoutMotion";
import type { LayoutPoint } from "../../../../spark-dom/src/classes/LayoutMotion";
import {
  COLOR_SCHEME_ATTRIBUTE,
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
} from "../../../../spark-dom/src/utils/getStyleContent";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { LEAVING_ATTRIBUTE, REMOVED } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";

const MARKS = [SHOWING_ATTRIBUTE, LINE_VARIANT_ATTRIBUTE, LINE_SPEAKER_ATTRIBUTE, COLOR_SCHEME_ATTRIBUTE];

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
};

const INSETS = {
  width: ["padding-left", "padding-right", "border-left-width", "border-right-width"],
  height: ["padding-top", "padding-bottom", "border-top-width", "border-bottom-width"],
} as const;

const LAYOUT_UNITS = 64;

const UNCLIPPED = "-100vmax";

const SETTLED_PX = 0.02;

interface Written {
  now: string;
  before: string;
  priority: string;
}

interface Leaver {
  parent: HTMLElement;
  inert: boolean;
  spot?: LayoutPoint;
  scale?: LayoutPoint;
  unstacked?: boolean;
  size?: { width: number; height: number };
  fix: LayoutPoint;
  written: Map<string, Written>;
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

  protected _raised = new Map<HTMLElement, Written>();

  protected _taken: HTMLElement[] = [];

  protected _frame?: () => void;

  constructor(protected readonly _host: LeavingElementsHost) {}

  has(el: Element): boolean {
    return this._leaving.has(el as HTMLElement);
  }

  take(ops: readonly IMessage[]): void {
    const overlay = this._host.overlay();
    const lifted = new Map<HTMLElement, boolean>();
    for (const op of ops) {
      if (!PresenceElementsMessage.type.isRequest(op as RequestMessage)) {
        continue;
      }
      const { effects } = (op as RequestMessage<string, { effects: { element: string; lifts?: boolean; removed?: boolean }[] }>).params;
      for (const { element, lifts, removed } of effects) {
        const el = lifts ? this._host.element(element) : undefined;
        if (el?.isConnected && el.parentElement && !el.closest(`[${LEAVING_ATTRIBUTE}]`)) {
          lifted.set(el, removed === true);
        }
      }
    }
    const outermost = [...lifted.keys()].filter((el) => ![...lifted.keys()].some((other) => other !== el && other.contains(el)));
    if (!overlay || outermost.length === 0) {
      return;
    }
    const leavers = outermost.map((el) => [el, this.measured(el)] as const);
    for (const [el, leaver] of leavers) {
      this._leaving.set(el, leaver);
      this._taken.push(el);
      el.setAttribute(LEAVING_ATTRIBUTE, lifted.get(el) ? REMOVED : "");
      for (const name of MARKS) {
        const mark = overlay.getAttribute(name);
        if (mark != null) {
          el.setAttribute(name, mark);
        }
      }
      el.setAttribute("inert", "");
    }
  }

  pin(): void {
    const taken = this._taken.splice(0).filter((el) => this._leaving.get(el)?.spot);
    for (const el of taken) {
      this._host.motion.leave(el);
    }
    for (const el of taken) {
      const leaver = this._leaving.get(el)!;
      quietly(el, () => {
        this.write(el, leaver.written, {
          ...FREED,
          ...(leaver.unstacked ? { "z-index": "auto" } : {}),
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
  }

  follow(): void {
    this.raise();
    this._frame?.();
    this._frame = undefined;
    if (!this.followHolders()) {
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

  restore(el: HTMLElement): void {
    const leaver = this._leaving.get(el);
    if (!leaver) {
      return;
    }
    this._leaving.delete(el);
    this._taken = this._taken.filter((taken) => taken !== el);
    quietly(el, () => {
      this.unwrite(el, leaver.written);
      for (const name of [LEAVING_ATTRIBUTE, ...MARKS]) {
        el.removeAttribute(name);
      }
      if (!leaver.inert) {
        el.removeAttribute("inert");
      }
    });
    this.lower();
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
      this.lower(root);
    }
  }

  clear(): void {
    for (const el of [...this._leaving.keys()]) {
      this.restore(el);
    }
    this._frame?.();
    this._frame = undefined;
  }

  protected measured(el: HTMLElement): Leaver {
    const parent = el.parentElement!;
    const leaver: Leaver = { parent, inert: el.hasAttribute("inert"), fix: { x: 0, y: 0 }, written: new Map() };
    const view = el.ownerDocument.defaultView;
    const style = view?.getComputedStyle(el);
    if (!style || /^(?:absolute|fixed)$/.test(style.position) || el.getClientRects().length === 0) {
      return leaver;
    }
    const scale = this._host.motion.scaleAround(el);
    const rect = el.getBoundingClientRect();
    const across = (axis: "width" | "height") => {
      const inner = Number.parseFloat(style[axis]);
      if (!Number.isFinite(inner)) {
        return Math.ceil((rect[axis] / (scale?.[axis === "width" ? "x" : "y"] ?? 1)) * LAYOUT_UNITS) / LAYOUT_UNITS;
      }
      const insets =
        style.boxSizing === "border-box"
          ? 0
          : INSETS[axis].reduce((sum, name) => sum + (Number.parseFloat(style.getPropertyValue(name)) || 0), 0);
      return Math.round((inner + insets) * LAYOUT_UNITS) / LAYOUT_UNITS;
    };
    leaver.scale = scale;
    leaver.unstacked = style.position === "static" && !/flex|grid/.test(view!.getComputedStyle(parent).display);
    leaver.size = { width: across("width"), height: across("height") };
    leaver.spot = this.spotOf(el, parent, scale);
    return leaver;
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
    const { parent, spot, scale, fix, written } = leaver;
    const box = el.offsetParent as HTMLElement | null;
    const away = box != null && box !== parent;
    const base = away ? this.spotOf(parent, box, scale) : { x: 0, y: 0 };
    const within = box ?? parent;
    const seen = away ? { x: spot!.x - parent.scrollLeft, y: spot!.y - parent.scrollTop } : spot!;
    const at = { x: seen.x + base.x + fix.x - within.clientLeft, y: seen.y + base.y + fix.y - within.clientTop };
    this.write(el, written, { left: `${at.x}px`, top: `${at.y}px` });
    if (away) {
      this.clip(el, leaver, box, seen);
    }
    return away || el.ownerDocument.defaultView?.getComputedStyle(parent).position === "static";
  }

  protected clip(el: HTMLElement, { parent, scale, size, written }: Leaver, box: HTMLElement, seen: LayoutPoint): void {
    const view = el.ownerDocument.defaultView;
    if (!view || (!written.has("clip-path") && view.getComputedStyle(el).clipPath !== "none")) {
      return;
    }
    const cut = { top: -Infinity, right: -Infinity, bottom: -Infinity, left: -Infinity };
    let { x, y } = seen;
    for (let node = parent; node !== box; ) {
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

  protected raise(): void {
    for (const [el, leaver] of this._leaving) {
      if (!leaver.written.has("position")) {
        continue;
      }
      for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
        const sibling = next as HTMLElement;
        if (this._leaving.has(sibling) || this._raised.has(sibling) || !sibling.style) {
          continue;
        }
        const style = sibling.ownerDocument.defaultView?.getComputedStyle(sibling);
        if (style?.position === "static" && style.isolation !== "isolate") {
          const written = new Map<string, Written>();
          this.write(sibling, written, { isolation: "isolate" });
          this._raised.set(sibling, written.get("isolation")!);
        }
      }
    }
  }

  protected lower(gone?: Element): void {
    for (const [sibling, written] of [...this._raised]) {
      let under = false;
      for (let before = sibling.previousElementSibling; before && !under; before = before.previousElementSibling) {
        under = before !== gone && this._leaving.has(before as HTMLElement);
      }
      if (!under || !sibling.isConnected) {
        this._raised.delete(sibling);
        this.unwrite(sibling, new Map([["isolation", written]]));
      }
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
