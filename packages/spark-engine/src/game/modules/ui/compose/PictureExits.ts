import type { Element } from "../classes/helpers/Element";
import { cutExits, exitsIn, onceGone } from "./departures";
import type { PictureExit } from "./Presence";

export class PictureExits {
  protected readonly _exits = new Set<PictureExit>();

  protected readonly _fading = new WeakMap<Element, PictureExit>();

  constructor(protected readonly _epoch: () => number) {}

  clear(): void {
    this._exits.clear();
  }

  begin(elements: Element[]): PictureExit {
    const exit = { elements, epoch: this._epoch() };
    this._exits.add(exit);
    elements.forEach((element) => this._fading.set(element, exit));
    return exit;
  }

  fades(element: Element): boolean {
    const exit = this._fading.get(element);
    return exit !== undefined && this._exits.has(exit) && exit.elements.includes(element) && !this.past(exit);
  }

  settle(element: Element): void {
    this._fading.delete(element);
  }

  within(roots: readonly Element[]): boolean {
    return exitsIn(this._exits, roots).length > 0;
  }

  after(roots: readonly Element[], work: (cut?: boolean) => void): boolean {
    const exits = exitsIn(this._exits, roots);
    onceGone(exits, work);
    return exits.length > 0;
  }

  holds(find: () => Element[]): boolean {
    if (this._exits.size === 0) {
      return false;
    }
    const elements = new Set(find());
    return [...this._exits].some((exit) => exit.elements.some((el) => elements.has(el)));
  }

  elements(): Element[] {
    for (const exit of this._exits) {
      if (this.past(exit)) {
        this._exits.delete(exit);
      }
    }
    return [...this._exits].flatMap((exit) => exit.elements);
  }

  cut(drops: (element: Element) => boolean): boolean {
    return cutExits(this._exits, drops);
  }

  end(exit: PictureExit, flush: () => void): boolean {
    if (!this._exits.has(exit)) {
      return false;
    }
    if (this.past(exit)) {
      this._exits.delete(exit);
      return false;
    }
    flush();
    this._exits.delete(exit);
    exit.gone?.forEach((work) => work());
    return true;
  }

  protected past({ epoch }: PictureExit): boolean {
    return this._epoch() !== epoch;
  }
}
