import type { Element } from "../classes/helpers/Element";
import type { ContentKind } from "../compose/Presence";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import { MANAGED_LAYOUTS } from "../navigation/layoutTree";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import { openKeys, standingLayouts } from "../navigation/openLayouts";
import type { ContentRecords, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { RootElements } from "../tree/RootElements";
import { changedEntries, changedKeys, sameValue } from "../utils/changedRecords";
import type { LiveClears } from "../utils/liveClears";
import { losesOwnContent, replacedPictures } from "../utils/losesOwnContent";
import type { ImageChannel } from "./ImageChannel";
import type { SavedContent } from "./SavedContent";
import type { TextChannel } from "./TextChannel";

type ContentElements = Record<ContentKind, Set<Element>>;

const KINDS = ["text", "image"] as const;

export interface LoadedContentParts {
  readonly store: Pick<UIStateStore, "contentRecords" | "state">;
  readonly catalog: Pick<LayoutCatalog, "ownPaths" | "transientTargets" | "tree">;
  readonly layouts: Pick<MountedLayouts, "values">;
  readonly tree: Pick<ElementTree, "clearReach" | "elementPath" | "isSlotElement" | "textElements">;
  readonly roots: Pick<RootElements, "getOrCreateRootLayoutElement">;
  readonly clears: Pick<LiveClears, "emptiedIn" | "marks">;
  readonly saved: Pick<SavedContent, "heldTextElements" | "pictureEmptied" | "savedElements" | "unsavedSlots">;
  readonly text: Pick<TextChannel, "overwritten">;
  readonly image: Pick<ImageChannel, "emptied" | "overwritten" | "shownIn">;
}

export class LoadedContent {
  constructor(protected readonly _parts: LoadedContentParts) {}

  losesOwnContent(held?: ContentElements): boolean {
    const { store, tree, roots, clears, saved, text, image } = this._parts;
    return losesOwnContent(
      roots.getOrCreateRootLayoutElement(),
      { text: text.overwritten, image: image.overwritten },
      held ?? {
        text: saved.heldTextElements(),
        image: replacedPictures(store.state.image, (name) => this.pictureElements(name)),
      },
      (kind: ContentKind, el) => this.isOwn(kind, el) || (!tree.isSlotElement(el) && !clears.marks(el)),
    );
  }

  layoutsInOpenOrder(): boolean {
    const { store, catalog, layouts, roots } = this._parts;
    const open = openKeys(standingLayouts(store.state.layout, catalog.tree), catalog.tree);
    const keys = new Map([...layouts.values()].map(({ element, key }) => [element, key]));
    const placed: string[] = [];
    const visit = (element: Element) => {
      const key = keys.get(element);
      if (key !== undefined && !MANAGED_LAYOUTS.has(key)) {
        placed.push(key);
      }
      element.children.forEach(visit);
    };
    visit(roots.getOrCreateRootLayoutElement());
    return placed.length === open.length && placed.every((key, i) => key === open[i]);
  }

  restoresFrom(shown: ContentRecords): boolean {
    const held = this.reachedElements({
      text: [...Object.keys(shown.text ?? {}), ...Object.keys(shown.lineText ?? {})],
      image: Object.keys(shown.image ?? {}),
    });
    const ownHeld = { text: this.ownOf(held.text, "text"), image: this.ownOf(held.image, "image") };
    if (this.losesOwnContent(held)) {
      return false;
    }
    const changed = this.changedContent(shown);
    const ownEmptied = this.ownPicturesEmptied();
    const checked = {
      text: new Set([...changed.text, ...ownHeld.text]),
      image: new Set([...changed.image, ...ownHeld.image, ...ownEmptied]),
    };
    return (checked.text.size === 0 && checked.image.size === 0) || this.settles(checked, ownHeld, ownEmptied);
  }

  protected settles(checked: ContentElements, ownHeld: ContentElements, ownEmptied: ReadonlySet<Element>): boolean {
    const { clears, saved } = this._parts;
    const emptied = this.emptiedByRedraw();
    const texts = saved.heldTextElements();
    const pictured = this.imagedElements(true);
    const imaged = this.imagedElements(false);
    return KINDS.every((kind) =>
      [...checked[kind]].every((el) => {
        const own = this.isOwn(kind, el);
        const restores =
          kind === "text" ? texts.has(el) : (own ? pictured : imaged).has(el) && !saved.pictureEmptied(el);
        const settled = clears.marks(el) || restores || emptied[kind].has(el);
        if (own) {
          const pictureGone = kind === "image" && ownEmptied.has(el) && !settled;
          return !pictureGone && (!ownHeld[kind].has(el) || (!clears.marks(el) && restores));
        }
        return settled;
      }),
    );
  }

  protected emptiedByRedraw(): ContentElements {
    const { store, catalog, tree, saved } = this._parts;
    const unsaved = saved.unsavedSlots(saved.savedElements());
    return {
      text: new Set(unsaved.flatMap((target) => tree.clearReach(target, "unmarked", store.state.line))),
      image: new Set(
        unsaved.filter((target) => !catalog.transientTargets.has(target)).flatMap((target) => tree.textElements(target)),
      ),
    };
  }

  protected ownPicturesEmptied(): ReadonlySet<Element> {
    const { store, catalog, tree, roots, saved, image } = this._parts;
    return image.emptied.notRedrawn(
      roots.getOrCreateRootLayoutElement(),
      catalog.ownPaths.image,
      store.state,
      (el) => tree.elementPath(el),
      (target) => this.pictureElements(target),
      (el) => saved.pictureEmptied(el),
    );
  }

  protected changedContent(shown: ContentRecords): ContentElements {
    const { store, roots, clears } = this._parts;
    const loaded = store.contentRecords();
    const relabeled = sameValue(shown.line, loaded.line)
      ? []
      : [...Object.keys(shown.lineText ?? {}), ...Object.keys(loaded.lineText ?? {})];
    const changed = this.reachedElements({
      text: [
        ...changedKeys(shown.text, loaded.text),
        ...changedKeys(shown.lineText, loaded.lineText),
        ...changedKeys(shown.textPassed, loaded.textPassed),
        ...changedKeys(shown.textWritten, loaded.textWritten),
        ...relabeled,
      ],
      image: changedKeys(shown.image, loaded.image),
    });
    const paths: Record<ContentKind, Set<string>> = {
      text: new Set(changedKeys(shown.textCleared, loaded.textCleared)),
      image: new Set(changedEntries(shown.pictureCleared, loaded.pictureCleared)),
    };
    if (paths.text.size > 0 || paths.image.size > 0) {
      const visit = (el: Element) => {
        for (const kind of KINDS) {
          if (clears.emptiedIn(el, paths[kind])) {
            changed[kind].add(el);
          }
        }
        el.children.forEach(visit);
      };
      visit(roots.getOrCreateRootLayoutElement());
    }
    return changed;
  }

  protected imagedElements(shown: boolean): Set<Element> {
    const { store, image } = this._parts;
    return new Set(
      Object.entries(store.state.image ?? {}).flatMap(([target, events]) =>
        (shown ? image.shownIn(events) : events?.length) ? this.pictureElements(target) : [],
      ),
    );
  }

  protected reachedElements(targets: Record<ContentKind, readonly string[]>): ContentElements {
    const { tree } = this._parts;
    return {
      text: new Set([...new Set(targets.text)].flatMap((target) => tree.textElements(target))),
      image: new Set([...new Set(targets.image)].flatMap((target) => this.pictureElements(target))),
    };
  }

  protected ownOf(elements: ReadonlySet<Element>, kind: ContentKind): Set<Element> {
    return new Set([...elements].filter((el) => this.isOwn(kind, el)));
  }

  protected isOwn(kind: ContentKind, el: Element): boolean {
    const { catalog, tree } = this._parts;
    return catalog.ownPaths[kind].has(tree.elementPath(el) ?? "");
  }

  protected pictureElements(target: string): Element[] {
    return this._parts.tree.textElements(target, "all");
  }
}
