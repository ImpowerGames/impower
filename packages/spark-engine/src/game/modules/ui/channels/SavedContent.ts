import type { ImageHolderEntry } from "@impower/sparkdown/src/compiler/syntax";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { BeatWait } from "../compose/Composition";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { StyleImageController } from "../media/StyleImageController";
import { sameLabels, type UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { TextState } from "../types/TextState";
import type { LiveClears } from "../utils/liveClears";
import { holdsWords } from "../utils/streamTemplate";

export interface SavedContentParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly catalog: Pick<LayoutCatalog, "contentSlots" | "placesOf">;
  readonly tree: Pick<ElementTree, "admits" | "isSlotElement" | "limited" | "lineTargets" | "passedBy" | "textElements">;
  readonly clears: Pick<LiveClears, "emptied" | "emptiedIn" | "keysOf" | "live" | "names" | "written">;
  readonly styleImages: Pick<StyleImageController<BeatWait>, "styleImageElements" | "stylePinned">;
}

export class SavedContent {
  constructor(protected readonly _parts: SavedContentParts) {}

  textFor(target: string, element: Element): TextState[] | undefined {
    const { store, tree, clears } = this._parts;
    const { state } = store;
    if (!tree.limited(element)) {
      return this.passed(target, element) ? undefined : ownEntry(state.text, target);
    }
    const current = state.line;
    return (ownEntry(state.lineText, target) ?? []).findLast(
      (written) =>
        tree.admits(element, written, target) &&
        (!clears.written(element) || sameLabels(written, current)) &&
        !clears.emptied(element, written) &&
        tree.lineTargets(target, written).includes(element),
    )?.text;
  }

  protected passed(target: string, element: Element): boolean {
    const { store, tree } = this._parts;
    return !tree.limited(element) && tree.passedBy(element, target, ownEntry(store.state.textPassed, target));
  }

  emptyClear(target: string, el: Element): boolean {
    const { clears } = this._parts;
    if (!clears.written(el)) {
      return false;
    }
    const saved = this.textFor(target, el);
    return saved !== undefined && !holdsWords(saved);
  }

  textRestorePlan(): Map<string, Element[]> {
    const { store, tree, clears } = this._parts;
    const { state } = store;
    const texts = state.text ?? {};
    const saved = [...new Set([...Object.keys(texts), ...Object.keys(state.lineText ?? {})])];
    const written = state.textWritten ?? {};
    const cleared = state.textCleared ?? {};
    const elementsOf = new Map(
      saved.map((target) => [target, tree.textElements(target).filter((el) => !this.passed(target, el))]),
    );
    const newest = new Map<Element, number>();
    for (const target of saved) {
      for (const el of elementsOf.get(target)!) {
        newest.set(el, Math.max(newest.get(el) ?? -Infinity, ownEntry(written, target) ?? 0));
      }
    }
    const emptiedAt = (el: Element) =>
      Math.max(...clears.keysOf(el).map((key) => ownEntry(cleared, key) ?? -Infinity));
    return new Map(
      saved.map((target) => {
        const line = ownEntry(written, target) ?? 0;
        return [
          target,
          elementsOf
            .get(target)!
            .filter(
              (el) =>
                line === newest.get(el) &&
                line >= emptiedAt(el) &&
                (tree.limited(el) ? this.textFor(target, el) !== undefined : Object.hasOwn(texts, target)) &&
                !this.emptyClear(target, el),
            ),
        ];
      }),
    );
  }

  heldTextElements(): Set<Element> {
    return new Set([...this.textRestorePlan().values()].flat());
  }

  pictureEmptied(el: Element, emptied: readonly string[] | undefined = this._parts.store.state.pictureCleared): boolean {
    return emptied !== undefined && this._parts.clears.emptiedIn(el, new Set(emptied));
  }

  holderEmptied({ root, node, calls }: ImageHolderEntry): boolean {
    const { store, catalog } = this._parts;
    const emptied = store.state.pictureCleared;
    const [, layout] = root.split(":");
    return Boolean(emptied && node && layout && catalog.placesOf(layout, node, calls).some((place) => emptied.includes(place)));
  }

  withoutEmptiedLive(target: string): Element[] | undefined {
    const elements = this.pictureElements(target);
    const filled = elements.filter((el) => !this._parts.clears.live(el) || !this.pictureEmptied(el));
    return filled.length < elements.length ? filled : undefined;
  }

  emptiedLive(saved: ReadonlySet<Element>): Element[] {
    const { store, tree, clears } = this._parts;
    const texts = store.state.textCleared ?? {};
    return clears
      .names()
      .flatMap((name) => tree.textElements(name))
      .filter(
        (el) =>
          clears.live(el) &&
          !saved.has(el) &&
          ((tree.limited(el) && tree.isSlotElement(el)) ||
            this.pictureEmptied(el) ||
            clears.keysOf(el).some((key) => Object.hasOwn(texts, key))),
      );
  }

  savedElements(): Set<Element> {
    const { store, styleImages } = this._parts;
    const { state } = store;
    const plan = this.textRestorePlan();
    return new Set([
      ...Object.keys(state.text ?? {}).flatMap((target) => plan.get(target) ?? []),
      ...Object.keys(state.image ?? {}).flatMap((target) => this.withoutEmptiedLive(target) ?? this.pictureElements(target)),
      ...(state.styleImage ? styleImages.styleImageElements().filter((el) => styleImages.stylePinned(el)) : []),
    ]);
  }

  unsavedSlots(saved: ReadonlySet<Element>): string[] {
    const { catalog, tree } = this._parts;
    return [...catalog.contentSlots].filter((target) => !tree.textElements(target).some((el) => saved.has(el)));
  }

  protected pictureElements(target: string): Element[] {
    return this._parts.tree.textElements(target, "all");
  }
}
