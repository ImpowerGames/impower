import type LayoutMotion from "../../../../spark-dom/src/classes/LayoutMotion";
import type PresencePlayer from "../../../../spark-dom/src/classes/PresencePlayer";
import type { PresenceElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import type { LeavingElements } from "./LeavingElements";

export interface PresenceRequestsHost {
  element(id: string): HTMLElement | undefined;
  presence: PresencePlayer;
  motion: LayoutMotion;
  leaving: LeavingElements;
  remove(id: string): void;
}

export class PresenceRequests {
  readonly hiding = new Set<Element>();

  readonly hidden = new WeakSet<Element>();

  protected _turns = new WeakMap<Element, Promise<void>>();

  protected _playing = 0;

  constructor(protected readonly _host: PresenceRequestsHost) {}

  get playing(): boolean {
    return this._playing > 0 || this._host.presence.arriving;
  }

  forget(element: HTMLElement): void {
    this._turns.delete(element);
    this.hiding.delete(element);
    this.hidden.delete(element);
    this._host.leaving.restore(element);
  }

  async play(effects: PresenceElementsParams["effects"]): Promise<string[]> {
    const played: string[] = [];
    const motions: Promise<unknown>[] = [];
    for (const effect of effects) {
      const element = effect.element ? this._host.element(effect.element) : undefined;
      if (!element?.isConnected) {
        continue;
      }
      if (effect.arrival != null) {
        motions.push(this._host.presence.arrive(element, effect.arrival).then((plays) => plays && played.push(effect.element)));
        continue;
      }
      played.push(effect.element);
      motions.push(effect.presence === "hide" ? this.hide(element, effect.lifts) : this.show(element, effect.returns, effect.continues));
    }
    this._playing += 1;
    try {
      await Promise.all(motions);
    } finally {
      this._playing -= 1;
    }
    return played;
  }

  protected show(element: HTMLElement, returns = false, continues?: string): Promise<void> {
    this.hidden.delete(element);
    this.hiding.delete(element);
    const own = this._host.leaving.heldLook(element);
    this._host.leaving.restore(element);
    const old = continues ? this._host.element(continues) : undefined;
    const from = old ?? (returns ? element : undefined);
    const presence = this._host.presence.play(element, "show", returns, undefined, from && {
      old: from,
      held: (el, name) => (el === element ? own.get(name) : this._host.leaving.lookOf(el, name)),
      own: [...own.keys()],
    });
    if (old) {
      this._host.remove(continues!);
    }
    this._turns.set(element, presence);
    return presence;
  }

  protected hide(element: HTMLElement, lifts = false): Promise<void> {
    this.hidden.delete(element);
    const presence = this._host.presence.play(element, "hide");
    this._turns.set(element, presence);
    this.hiding.add(element);
    void presence.then(() => {
      if (this._turns.get(element) === presence) {
        this.hiding.delete(element);
        this.hidden.add(element);
      }
    });
    return lifts ? presence : presence.then(() => this._host.motion.finished(element));
  }
}
