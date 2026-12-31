import { ownEntry } from "../../../core/utils/ownEntry";
import { paintsBox } from "../../../core/utils/paintStyles";
import type { Element } from "../classes/helpers/Element";
import type { ContentKind } from "./Presence";

export interface StandingPort {
  styles(): Record<string, unknown> | undefined;
  contentsOf(element: Element): Set<ContentKind>;
  shown(element: Element): boolean;
  holdsContent(element: Element): boolean;
  created(element: Element): boolean;
  moves(element: Element): boolean;
}

const BOXES = new Set(["div", "span", "style"]);

export class StandingElements {
  protected _hidden = new WeakSet<Element>();

  constructor(protected readonly _port: StandingPort) {}

  forget(): void {
    this._hidden = new WeakSet();
  }

  hide(elements: readonly Element[]): void {
    elements.forEach((element) => this._hidden.add(element));
  }

  fill(elements: readonly Element[]): void {
    for (const element of elements) {
      const contents = this._port.contentsOf(element);
      if (contents.size === 0 && !this._port.moves(element) && this.stands(element)) {
        contents.add("image");
      }
    }
  }

  protected stands(element: Element): boolean {
    for (let at: Element | null = element; at; at = at.parent) {
      if (this._hidden.has(at) || !this._port.shown(at)) {
        return false;
      }
    }
    return !this._port.created(element) && this.draws(element);
  }

  protected draws(element: Element): boolean {
    return (
      !BOXES.has(element.type) ||
      this._port.holdsContent(element) ||
      this._port.contentsOf(element).size > 0 ||
      element.name.split(" ").some((name) => paintsBox(ownEntry(this._port.styles(), name))) ||
      element.children.some((child) => this._port.shown(child) && this.draws(child))
    );
  }
}
