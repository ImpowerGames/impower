import { stylesPaint } from "../../../core/utils/paintStyles";
import type { Element } from "../classes/helpers/Element";
import { namesAround, namesOf } from "../utils/elementNames";
import type { ContentKind } from "./Presence";

export interface StandingPort {
  styles(): Record<string, unknown> | undefined;
  contentsOf(element: Element): Set<ContentKind>;
  shown(element: Element): boolean;
  fades(element: Element): boolean;
  waits(element: Element): boolean;
  holdsContent(element: Element): boolean;
  created(element: Element): boolean;
}

const BOXES = new Set(["div", "span", "style"]);

export class StandingElements {
  constructor(protected readonly _port: StandingPort) {}

  fill(elements: readonly Element[]): void {
    for (const element of elements) {
      const contents = this._port.contentsOf(element);
      if (contents.size === 0 && this.stands(element)) {
        contents.add("image");
      }
    }
  }

  protected stands(element: Element): boolean {
    if (this._port.created(element) || this._port.waits(element) || this._port.fades(element)) {
      return false;
    }
    for (let at: Element | null = element; at; at = at.parent) {
      if (!this._port.shown(at) && !this._port.fades(at)) {
        return false;
      }
    }
    return this.draws(element);
  }

  protected draws(element: Element): boolean {
    return (
      !BOXES.has(element.type) ||
      this._port.holdsContent(element) ||
      this._port.contentsOf(element).size > 0 ||
      stylesPaint(this._port.styles(), namesOf(element), namesAround(element.parent)) ||
      element.children.some((child) => this._port.fades(child) || (this._port.shown(child) && this.draws(child)))
    );
  }
}
