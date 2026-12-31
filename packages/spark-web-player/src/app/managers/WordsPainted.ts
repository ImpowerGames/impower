import { PRESENCE_ATTRIBUTE, PRESENCE_WAITING } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { animationEnded } from "../utils/motionEnded";
import { onPageFrame, pageHidden } from "../utils/pageFrame";

const LEAST_INK = 1 / 255;

const SHOWING_STYLES = ["opacity", "visibility", "display"];

const UNDRAWN_TIMERS = 10;

const UNDRAWN_TIMER_MS = 25;

export interface WordsPaintedHost {
  overlay(): HTMLElement | undefined;
  waiting(): boolean;
  holds(animation: globalThis.Animation): boolean;
}

type Seen = Map<Element, number>;

const shows = (animation: globalThis.Animation): boolean =>
  ((animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((frame) => SHOWING_STYLES.some((style) => style in frame));

const entersLater = (element: Element): boolean => ["initial", PRESENCE_WAITING].includes(element.getAttribute(PRESENCE_ATTRIBUTE) ?? "");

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
        resolve(false);
      } else {
        timer = setTimeout(tick, UNDRAWN_TIMER_MS);
      }
    };
    timer = setTimeout(tick, UNDRAWN_TIMER_MS);
    onPageFrame(page, (framed) => {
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
    const seen: Seen = new Map();
    for (const element of this._written) {
      const letters = element.isConnected ? Array.from(element.querySelectorAll(".textletter")) : [];
      if (letters.reverse().some((letter) => this.comes(letter, seen))) {
        return true;
      }
      this._written.delete(element);
    }
    return false;
  }

  protected comes(letter: Element, seen: Seen): boolean {
    if (!letter.textContent?.trim()) {
      return false;
    }
    const inner = innermost(letter);
    const ink = getComputedStyle(inner).visibility === "hidden" ? 0 : this.inkOf(inner, seen);
    return ink < LEAST_INK && this.changes(inner);
  }

  protected inkOf(element: Element | null, seen: Seen): number {
    if (!element || element === this._host.overlay()) {
      return 1;
    }
    let ink = seen.get(element);
    if (ink === undefined) {
      const { display, opacity } = getComputedStyle(element);
      ink = display === "none" ? 0 : Number(opacity) * this.inkOf(element.parentElement, seen);
      seen.set(element, ink);
    }
    return ink;
  }

  protected changes(element: Element | null): boolean {
    if (!element || element === this._host.overlay()) {
      return false;
    }
    return entersLater(element) || element.getAnimations().some((animation) => this.runs(animation)) || this.changes(element.parentElement);
  }

  protected runs(animation: globalThis.Animation): boolean {
    const goesOn = animation.playState === "paused" ? this._host.holds(animation) : !animationEnded(animation);
    return goesOn && shows(animation);
  }
}
