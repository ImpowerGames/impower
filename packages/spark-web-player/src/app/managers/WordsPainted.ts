import { PRESENCE_ATTRIBUTE, PRESENCE_WAITING } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { animationEnded } from "../utils/motionEnded";
import { onPageFrame, pageHidden } from "../utils/pageFrame";

const LEAST_INK = 1 / 255;

const UNDRAWN_TIMERS = 10;

const UNDRAWN_TIMER_MS = 25;

export interface WordsPaintedHost {
  overlay(): HTMLElement | undefined;
  waiting(): boolean;
  holds(animation: globalThis.Animation): boolean;
}

interface Ink {
  now: number;
  most: number;
}

const changes = (animation: globalThis.Animation, style: string): boolean =>
  ((animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((frame) => style in frame);

const ENTERS_LATER = ["initial", PRESENCE_WAITING].map((state) => `[${PRESENCE_ATTRIBUTE}="${state}"]`).join(", ");

const styleOf = (element: Element): CSSStyleDeclaration => element.ownerDocument.defaultView!.getComputedStyle(element);

const innermost = (element: Element): Element => {
  let inner = element;
  while (inner.firstElementChild) {
    inner = inner.firstElementChild;
  }
  return inner;
};

const drawnFrame = (page: Document): Promise<boolean> =>
  new Promise((resolve) => {
    let timers = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      timers += 1;
      if (timers === UNDRAWN_TIMERS) {
        cancel();
        resolve(false);
      } else {
        timer = setTimeout(tick, UNDRAWN_TIMER_MS);
      }
    };
    timer = setTimeout(tick, UNDRAWN_TIMER_MS);
    const cancel = onPageFrame(page, (framed) => {
      clearTimeout(timer);
      resolve(framed);
    });
  });

const afterPaint = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

export class WordsPainted {
  protected _written = new Set<HTMLElement>();

  protected _writes = 0;

  constructor(protected readonly _host: WordsPaintedHost) {}

  written(elements: readonly HTMLElement[]): void {
    for (const element of this._written) {
      if (!element.isConnected) {
        this._written.delete(element);
      }
    }
    elements.forEach((element) => this._written.add(element));
    this._writes += 1;
  }

  async painted(): Promise<void> {
    for (let page = this.page(); page && !pageHidden(page); page = this.page()) {
      if (!(await drawnFrame(page))) {
        return;
      }
      const writes = this._writes;
      await afterPaint();
      if (writes === this._writes && !this.awaited()) {
        return;
      }
    }
  }

  protected page(): Document | undefined {
    const page = this._host.overlay()?.ownerDocument;
    return typeof page?.defaultView?.requestAnimationFrame === "function" ? page : undefined;
  }

  protected awaited(): boolean {
    if (this._host.waiting()) {
      return true;
    }
    const seen = new Map<Element, Ink>();
    for (const element of this._written) {
      const letters = element.isConnected ? Array.from(element.querySelectorAll(".textletter")) : [];
      if (letters.reverse().some((letter) => this.comes(letter, seen))) {
        return true;
      }
      this._written.delete(element);
    }
    return false;
  }

  protected comes(letter: Element, seen: Map<Element, Ink>): boolean {
    if (!letter.textContent?.trim()) {
      return false;
    }
    const inner = innermost(letter);
    const { now, most } = this.inkOf(inner, seen);
    if (styleOf(inner).visibility === "hidden") {
      return most >= LEAST_INK && this.appears(inner);
    }
    return now < LEAST_INK && most >= LEAST_INK;
  }

  protected inkOf(element: Element | null, seen: Map<Element, Ink>): Ink {
    if (!element || element === this._host.overlay()) {
      return { now: 1, most: 1 };
    }
    let ink = seen.get(element);
    if (!ink) {
      const above = this.inkOf(element.parentElement, seen);
      const { display, opacity } = styleOf(element);
      const drawn = display !== "none";
      const own = drawn ? Number(opacity) : 0;
      const most = own < 1 && this.turns(element, drawn ? "opacity" : "display") ? 1 : own;
      ink = { now: own * above.now, most: most * above.most };
      seen.set(element, ink);
    }
    return ink;
  }

  protected appears(element: Element | null): boolean {
    return element !== null && element !== this._host.overlay() && (this.turns(element, "visibility") || this.appears(element.parentElement));
  }

  protected turns(element: Element, style: string): boolean {
    return element.closest(ENTERS_LATER) !== null || (element.getAnimations?.() ?? []).some((animation) => this.runs(animation) && changes(animation, style));
  }

  protected runs(animation: globalThis.Animation): boolean {
    return animation.playState === "paused" ? this._host.holds(animation) : !animationEnded(animation);
  }
}
