import type { Element } from "../classes/helpers/Element";
import type { ImageState } from "../types/ImageState";

export interface LoadedPictures {
  image?: Record<string, ImageState[]>;
}

export class EmptiedPictures {
  protected _emptied = new WeakSet<Element>();

  add(els: readonly Element[]) {
    els.forEach((el) => this._emptied.add(el));
  }

  notRedrawn(
    root: Element,
    ownPaths: ReadonlySet<string>,
    loaded: LoadedPictures,
    pathOf: (el: Element) => string | undefined,
    targetsOf: (target: string) => readonly Element[],
    cleared: (el: Element) => boolean,
  ): Set<Element> {
    const found = new Set<Element>();
    if (ownPaths.size === 0) {
      return found;
    }
    const redrawn = new Set(
      Object.entries(loaded.image ?? {}).flatMap(([target, events]) =>
        events?.some((event) => event.assets?.length) ? targetsOf(target) : [],
      ),
    );
    const visit = (el: Element) => {
      const path = pathOf(el) ?? "";
      if (this._emptied.has(el) && ownPaths.has(path) && (!redrawn.has(el) || cleared(el))) {
        found.add(el);
      }
      el.children.forEach(visit);
    };
    visit(root);
    return found;
  }
}
