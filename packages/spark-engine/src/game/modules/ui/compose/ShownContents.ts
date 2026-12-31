import type { Element } from "../classes/helpers/Element";
import { holdsContent, type ElementTree } from "../tree/ElementTree";
import type { ContentKind } from "./Presence";
import type { PresencePort } from "./PresencePort";

const holdsContentWithin = (el: Element): boolean => el.children.some((child) => holdsContent(child) || holdsContentWithin(child));

export class ShownContents {
  protected _contents = new WeakMap<Element, Set<ContentKind>>();

  constructor(
    protected readonly _tree: Pick<ElementTree, "attached">,
    protected readonly _port: Pick<PresencePort, "rewrite" | "rewriteRemounted">,
  ) {}

  of(element: Element): Set<ContentKind> {
    let contents = this._contents.get(element);
    if (!contents) {
      contents = new Set();
      this._contents.set(element, contents);
    }
    return contents;
  }

  forget(): void {
    this._contents = new WeakMap();
  }

  catchUpWithin(element: Element): void {
    const inner = element.children.filter((child) => !holdsContent(child) && this._tree.attached(child) && holdsContentWithin(child));
    if (inner.length === 0) {
      return;
    }
    const visit = (el: Element) => {
      for (const kind of ["text", "image"] as const) {
        if (this.of(el).has(kind)) {
          this._port.rewrite(kind, el);
        }
      }
      el.children.forEach(visit);
    };
    inner.forEach(visit);
    this._port.rewriteRemounted(inner);
  }
}
