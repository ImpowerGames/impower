import type { Element } from "../classes/helpers/Element";
import { isWithin } from "../tree/ElementTree";
import type { Retirement, StandingPlace } from "./Presence";
import type { PresenceComposer } from "./PresencePort";
import type { SwapGroups } from "./SwapGroups";

export interface ReturnsPort {
  leaving(): Retirement[];
  end(retirement: Retirement): void;
}

const samePlace = (one: StandingPlace | undefined, other: StandingPlace): boolean =>
  one !== undefined && one.owner === other.owner && one.key === other.key;

export class Returns {
  protected readonly _continued = new Map<Element, Retirement>();

  constructor(
    protected readonly _composer: Pick<PresenceComposer, "withLine">,
    protected readonly _swaps: Pick<SwapGroups, "afterEntry" | "hold">,
    protected readonly _port: ReturnsPort,
  ) {}

  comesBack(place: StandingPlace, arriving: readonly Element[], byStyle: boolean): void {
    const back = this.claim(place, arriving);
    if (back.length > 0 && !byStyle) {
      this._composer.withLine(() => this.takeOver(back));
    }
  }

  has(element: Element): boolean {
    return this._continued.has(element);
  }

  continues(element: Element): { continues?: string } {
    const retirement = this._continued.get(element);
    return retirement && this._port.leaving().includes(retirement) ? { continues: retirement.element.id } : {};
  }

  takeOver(elements: readonly Element[]): void {
    const back = elements.filter((element) => this.has(element));
    if (back.length === 0) {
      return;
    }
    this._swaps.hold();
    for (const element of back) {
      const end = () => this.end(element);
      if (!this._swaps.afterEntry(element, end)) {
        end();
      }
    }
  }

  release(element: Element): void {
    this._continued.get(element)?.turn?.claimed(false);
    this._continued.delete(element);
    element.children.forEach((child) => this.release(child));
  }

  forget(): void {
    this._continued.clear();
  }

  protected claim(place: StandingPlace, arriving: readonly Element[]): Element[] {
    const taken = new Set(this._continued.values());
    const left = this._port.leaving().filter((retirement) => samePlace(retirement.place, place) && !taken.has(retirement));
    const alone = arriving.length === 1 && left.length === 1;
    return arriving.filter((element) => {
      const at = alone ? 0 : left.findIndex((retirement) => retirement.element.name === element.name);
      const [retirement] = at < 0 ? [] : left.splice(at, 1);
      if (!retirement) {
        return false;
      }
      this._continued.set(element, retirement);
      retirement.turn?.claimed(true);
      return true;
    });
  }

  protected end(element: Element): void {
    const retirement = this._continued.get(element);
    this._continued.delete(element);
    if (retirement && this._port.leaving().includes(retirement)) {
      this.endWithin(retirement);
    }
  }

  protected endWithin(retirement: Retirement): void {
    const inside = this._port.leaving().filter(({ element: { parent } }) => parent !== null && isWithin(parent, retirement.element));
    retirement.turn?.taken();
    delete retirement.turn;
    this._port.end(retirement);
    inside.forEach((inner) => this.endWithin(inner));
  }
}
