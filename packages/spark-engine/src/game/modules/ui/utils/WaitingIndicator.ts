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

interface WrittenTurn extends Turn {
  plays?: PresenceMotion;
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
  retire(work: () => void): void;
  play(elements: Element[], presence: PresenceMotion): Promise<unknown>;
}

export class WaitingIndicator {
  protected _state = new WeakMap<Element, "initial" | "hiding" | "shown">();

  protected _turn = new WeakMap<Element, number>();

  protected _turns = 0;

  protected _goes = new WeakMap<Element, boolean>();

  constructor(protected readonly _host: WaitingIndicatorHost) {}

  set(target: string, mode: IndicatorMode, waiting: boolean, animate: boolean): void {
    const hidden = mode === "hidden";
    const unseen = hidden || mode === "initial";
    this._host.save(target, { display: hidden ? "none" : null }, { [PRESENCE_ATTRIBUTE]: unseen ? "initial" : null }, waiting);
    if (this._host.silent()) {
      return;
    }
    const moving = this._host.moving(animate);
    const turns = this._host.elements(target, waiting).map((el) => this.write(el, target, mode, moving));
    const hiding = turns.filter(({ plays }) => plays === "hide");
    const showing = turns.filter(({ plays }) => plays === "show");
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

  protected write(el: Element, target: string, mode: IndicatorMode, moving: boolean): WrittenTurn {
    const hidden = mode === "hidden";
    const unseen = hidden || mode === "initial";
    const before = this._state.get(el);
    this._goes.set(el, hidden);
    if (unseen && moving && before === "hiding") {
      return { el, turn: this._turn.get(el)! };
    }
    const turn = ++this._turns;
    this._turn.set(el, turn);
    const hides = unseen && before === "shown" && moving && this.hides(target, el);
    const shows = mode === "show" && moving;
    this._state.set(el, hides ? "hiding" : unseen ? "initial" : "shown");
    const keeps = hides || (shows && (before === "shown" || before === "initial"));
    this._host.update(el, {
      style: { display: hidden && !hides ? "none" : null },
      ...(keeps ? {} : { attributes: { [PRESENCE_ATTRIBUTE]: unseen || shows ? "initial" : null } }),
    });
    if (hides) {
      return { el, turn, plays: "hide" };
    }
    return shows && before !== "shown" ? { el, turn, plays: "show" } : { el, turn };
  }

  protected hides(target: string, el: Element): boolean {
    return hasFiniteHideMotion(this._host.styles(), [...new Set([target, ...namesOf(el)])], namesAround(el.parent));
  }

  protected latest(turns: Turn[]): Turn[] {
    return turns.filter(({ el, turn }) => this._turn.get(el) === turn);
  }

  protected current(turns: Turn[]): Turn[] {
    return this.latest(turns).filter(({ el }) => this._host.attached(el));
  }

  protected hide(turns: Turn[]): void {
    const hidden = this.current(turns);
    if (hidden.length === 0) {
      this.gone(turns);
      return;
    }
    void this._host.play(hidden.map(({ el }) => el), "hide").then(() => this._host.retire(() => this.gone(turns)));
  }

  protected gone(turns: Turn[]): void {
    for (const { el } of this.latest(turns)) {
      this._state.set(el, "initial");
      if (this._host.attached(el)) {
        this._host.update(el, {
          ...(this._goes.get(el) ? { style: { display: "none" } } : {}),
          attributes: { [PRESENCE_ATTRIBUTE]: "initial" },
        });
      }
    }
  }
}
