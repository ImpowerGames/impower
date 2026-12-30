import { PRESENCE_ATTRIBUTE } from "../../../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { hasFiniteHideMotion } from "../../../core/utils/presenceStyleBlocks";
import type { Element } from "../classes/helpers/Element";
import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import { namesAround, namesOf } from "./elementNames";

export type IndicatorMode = "initial" | "show" | "settled" | "hidden";

type Patch = Record<string, string | null>;

interface Turn {
  el: Element;
  turn: number;
}

export interface WaitingIndicatorHost {
  save(target: string, style: Patch, attributes: Patch, waiting: boolean): void;
  silent(): boolean;
  elements(target: string, waiting: boolean): Element[];
  moving(animate: boolean): boolean;
  styles(): Record<string, unknown> | undefined;
  update(el: Element, state: { style?: Patch; attributes?: Patch }): void;
  attached(el: Element): boolean;
  withLine(work: () => void): void;
  afterLine(work: () => void): void;
  play(elements: Element[], presence: PresenceMotion): Promise<unknown>;
}

export class WaitingIndicator {
  protected _state = new WeakMap<Element, "initial" | "hiding" | "shown">();

  protected _turn = new WeakMap<Element, number>();

  protected _turns = 0;

  constructor(protected readonly _host: WaitingIndicatorHost) {}

  set(target: string, mode: IndicatorMode, waiting: boolean, animate: boolean): void {
    const hidden = mode === "hidden";
    const unseen = hidden || mode === "initial";
    this._host.save(target, { display: hidden ? "none" : null }, { [PRESENCE_ATTRIBUTE]: unseen ? "initial" : null }, waiting);
    if (this._host.silent()) {
      return;
    }
    const moving = this._host.moving(animate);
    const hiding: Turn[] = [];
    const showing: Turn[] = [];
    for (const el of this._host.elements(target, waiting)) {
      const turn = ++this._turns;
      this._turn.set(el, turn);
      const before = this._state.get(el);
      const hides = mode === "initial" && before === "shown" && moving && this.hides(target, el);
      const shows = mode === "show" && moving;
      this._state.set(el, hides ? "hiding" : unseen ? "initial" : "shown");
      const keeps = hides || (shows && (before === "shown" || before === "initial"));
      this._host.update(el, {
        style: { display: hidden ? "none" : null },
        ...(keeps ? {} : { attributes: { [PRESENCE_ATTRIBUTE]: unseen || shows ? "initial" : null } }),
      });
      if (hides) {
        hiding.push({ el, turn });
      } else if (shows && before !== "shown") {
        showing.push({ el, turn });
      }
    }
    if (hiding.length > 0) {
      this._host.withLine(() => this.hide(hiding));
    }
    if (showing.length > 0) {
      this._host.afterLine(() => {
        const shown = this.current(showing);
        if (shown.length > 0) {
          void this._host.play(shown.map(({ el }) => el), "show");
        }
      });
    }
  }

  protected hides(target: string, el: Element): boolean {
    return hasFiniteHideMotion(this._host.styles(), [...new Set([target, ...namesOf(el)])], namesAround(el.parent));
  }

  protected current(turns: Turn[]): Turn[] {
    return turns.filter(({ el, turn }) => this._turn.get(el) === turn && this._host.attached(el));
  }

  protected hide(turns: Turn[]): void {
    const hidden = this.current(turns);
    if (hidden.length === 0) {
      return;
    }
    void this._host.play(hidden.map(({ el }) => el), "hide").then(() => {
      for (const { el } of this.current(hidden)) {
        this._state.set(el, "initial");
        this._host.update(el, { attributes: { [PRESENCE_ATTRIBUTE]: "initial" } });
      }
    });
  }
}
