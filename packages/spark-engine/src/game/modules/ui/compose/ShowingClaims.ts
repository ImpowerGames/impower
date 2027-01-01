import { PICTURE_ELEMENT_NAME } from "@impower/sparkdown/src/compiler/syntax";
import { ownEntry } from "../../../core/utils/ownEntry";
import { paintNames, paintsWith } from "../../../core/utils/paintStyles";
import type { Element } from "../classes/helpers/Element";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { StyleImageController } from "../media/StyleImageController";
import type { LayoutNavigator } from "../navigation/LayoutNavigator";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import { pictureShown, reachedPictures, type ReachedPictures } from "../utils/pictureSequence";
import type { BeatWait } from "./Composition";
import type { PresenceTimeline } from "./PresenceTimeline";

export interface ShowingParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly catalog: Pick<LayoutCatalog, "showingWatched">;
  readonly layouts: Pick<MountedLayouts, "values">;
  readonly navigator: Pick<LayoutNavigator, "hiddenRoots" | "shown">;
  readonly tree: Pick<ElementTree, "contentKind" | "inside" | "root" | "textElements">;
  readonly timeline: Pick<PresenceTimeline, "exitingElements" | "heldBack" | "isLeavingRoot" | "leavingGroup" | "retiringNames">;
  readonly styleImages: Pick<StyleImageController<BeatWait>, "styleImageElements" | "stylePinned">;
}

export interface ShowingPort {
  textRestorePlan(): ReadonlyMap<string, Element[]>;
  pictureEmptied(element: Element): boolean;
}

type ContentLeaf = "text" | "stroke" | "image" | "mask";

const hidesElement = (style: NonNullable<ElementState["style"]>): boolean =>
  style["display"] === "none" || String(style["displayed"]) === "false" || style["displayed"] === "none";

export class ShowingClaims {
  protected readonly _hidden = new WeakSet<Element>();

  protected readonly _keptHidden = new WeakSet<Element>();

  protected readonly _content = new WeakSet<Element>();

  protected readonly _painted = new WeakMap<Element, Set<string>>();

  protected _taken = new WeakSet<Element>();

  constructor(
    protected readonly _parts: ShowingParts,
    protected readonly _port: ShowingPort,
  ) {}

  isHidden(element: Element): boolean {
    return this._hidden.has(element);
  }

  noteHidden(element: Element, hidden: boolean): void {
    if (hidden) {
      this._hidden.add(element);
    } else {
      this._hidden.delete(element);
      this._keptHidden.delete(element);
      this._taken.delete(element);
    }
  }

  noteTaken(elements: readonly Element[]): void {
    elements.forEach((element) => this._taken.add(element));
  }

  forgetTaken(): void {
    this._taken = new WeakSet();
  }

  keptHidden(element: Element): boolean {
    return this._keptHidden.has(element);
  }

  drawn(element: Element): boolean {
    return [this._hidden, this._keptHidden, this._taken, this._parts.navigator.hiddenRoots].every((hidden) => !hidden.has(element));
  }

  holdsContent(element: Element): boolean {
    return this._content.has(element) || Boolean(this._painted.get(element)?.size);
  }

  noteDisplay(element: Element, style: ElementState["style"]): void {
    if (style === undefined || (style && !("display" in style) && !("displayed" in style))) {
      return;
    }
    if (style && hidesElement(style)) {
      this._keptHidden.add(element);
    } else {
      this._keptHidden.delete(element);
    }
  }

  noteContent(element: Element, holds: boolean): void {
    if (holds) {
      this._content.add(element);
    } else {
      this._content.delete(element);
    }
  }

  noteElementShowing(element: Element, state: ElementState | undefined): void {
    this.notePaint(element, state?.style);
    const content = state?.content;
    if (content && "text" in content) {
      this.noteContent(element, Boolean(content.text));
    }
  }

  protected notePaint(element: Element, style: ElementState["style"]): void {
    const painted = (style !== null && this._painted.get(element)) || new Set<string>();
    for (const [key, value] of Object.entries(style ?? {})) {
      paintNames(key).forEach((name) => (paintsWith(value) ? painted.add(name) : painted.delete(name)));
    }
    this._painted.set(element, painted);
  }

  showingNames(): string[] {
    return [...this.showingClaims().keys()].sort();
  }

  showingClaims(settled = false): Map<string, number> {
    const { catalog, layouts: mounted, navigator, tree, timeline } = this._parts;
    const watched = catalog.showingWatched();
    const claims = new Map<string, number>();
    const claim = (names: Iterable<string>) => {
      for (const name of new Set(names)) {
        if (watched.has(name)) {
          claims.set(name, (claims.get(name) ?? 0) + 1);
        }
      }
    };
    const shown = [...mounted.values()].filter((showing) => navigator.shown(showing) && (settled || !timeline.heldBack(showing.element)));
    const layouts = new Set(shown.map(({ name }) => name));
    shown.forEach(({ name }) => claim([name]));
    if (tree.root) {
      claim([...this.heldNames(tree.root, settled)].filter((name) => !layouts.has(name)));
    }
    if (!settled) {
      timeline.retiringNames().forEach(claim);
    }
    return claims;
  }

  showsPicture(target: string): boolean {
    const { navigator, tree } = this._parts;
    const around = [this._hidden, navigator.hiddenRoots];
    const visible = (el: Element) => !around.some((holders) => tree.inside(el, holders));
    const elements = tree.textElements(target, "all").filter(visible);
    const pictured = new Set(this.picturedElements());
    const hidden = this.hiddenPictures();
    return elements.some(
      (el) => pictured.has(el) || this.picturesIn(el).some((picture) => this._content.has(picture) && !hidden.has(picture) && visible(picture)),
    );
  }

  protected picturesIn(el: Element): Element[] {
    return [el, ...el.findChildren("image"), ...el.findChildren("mask")].flatMap((holder) => holder.findChildren(PICTURE_ELEMENT_NAME));
  }

  protected linePictures(holdersOf: (el: Element) => readonly Element[]): ReachedPictures<Element> {
    const { store, tree } = this._parts;
    return reachedPictures(store.state.image, (target) =>
      tree
        .textElements(target, "all")
        .filter((el) => !this._port.pictureEmptied(el))
        .flatMap(holdersOf),
    );
  }

  protected picturedElements(): Element[] {
    const { store, styleImages } = this._parts;
    const { styleImage } = store.state;
    return [
      ...[...this.linePictures((el) => [el]).shown].filter((el) => !styleImages.stylePinned(el)),
      ...(styleImage
        ? styleImages.styleImageElements().filter((el) => pictureShown(styleImage[el.id]?.shows) && !this._port.pictureEmptied(el))
        : []),
    ];
  }

  protected hiddenPictures(): ReadonlySet<Element> {
    return this.linePictures((el) => this.picturesIn(el)).hidden;
  }

  heldNames(root: Element, settled = false): Set<string> {
    const { store, navigator, tree, timeline } = this._parts;
    const { state } = store;
    const held = new Set<string>();
    const written = new Set<Element>();
    const writeElement = (el: Element, leaves: ContentLeaf[]) => {
      written.add(el);
      for (const leaf of leaves) {
        for (const child of el.findChildren(leaf)) {
          written.add(child);
        }
      }
    };
    const write = (elements: Element[], leaves: ContentLeaf[]) => {
      for (const el of elements) {
        writeElement(el, leaves);
      }
    };
    const exiting = timeline.exitingElements();
    write(settled ? [] : exiting, ["image", "mask"]);
    const leaving = new Set(settled ? [] : timeline.leavingGroup());
    leaving.forEach((el) => written.add(el));
    for (const [target, elements] of this._port.textRestorePlan()) {
      if (ownEntry(state.text, target)?.length) {
        write(elements, ["text", "stroke"]);
      }
    }
    write(this.picturedElements(), ["image", "mask"]);
    const hiddenPictures = this.hiddenPictures();
    const premounted = navigator.hiddenRoots;
    const visit = (el: Element): boolean => {
      if (premounted.has(el)) {
        return false;
      }
      if ((this._hidden.has(el) && !leaving.has(el)) || (!settled && timeline.heldBack(el))) {
        return false;
      }
      if (settled && timeline.isLeavingRoot(el)) {
        return false;
      }
      let holds = (this._content.has(el) && !hiddenPictures.has(el)) || written.has(el);
      for (const child of el.children) {
        if (visit(child)) {
          holds = true;
        }
      }
      const tag = el.name.split(" ")[0];
      if (holds && tag) {
        held.add(tag);
        const kind = tree.contentKind(el);
        if (kind) {
          held.add(kind);
        }
      }
      return holds;
    };
    visit(root);
    return held;
  }
}
