import { PICTURE_ELEMENT_NAME, STYLE_IMAGE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import { CreateElementMessage } from "../classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../classes/messages/MoveElementMessage";
import { UnobserveElementMessage } from "../classes/messages/UnobserveElementMessage";
import { UpdateElementMessage } from "../classes/messages/UpdateElementMessage";
import { pictureStyleValue } from "../classes/messages/WriteImageMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatWait } from "../compose/Composition";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { ShowingClaims } from "../compose/ShowingClaims";
import type { PictureResolver } from "../media/PictureResolver";
import type { StyleImageController } from "../media/StyleImageController";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementState } from "../types/ElementState";
import type { ElementTree } from "./ElementTree";

export interface ScreenElementParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly tree: Pick<
    ElementTree,
    "create" | "dropListeners" | "noteEntryUpdate" | "root" | "screenEdits" | "takeEntryUpdates"
  >;
  readonly pictures: Pick<
    PictureResolver,
    "getBackgroundImageFromValue" | "getImageSrcsFromValue" | "withPictureLooks"
  >;
  readonly styleImages: Pick<
    StyleImageController<BeatWait>,
    "markStyleImage" | "remarkStyleImages" | "styleMatchesSiblings"
  >;
  readonly composer: Pick<BeatComposer, "enqueue" | "newElements" | "noteUpdated">;
  readonly timeline: Pick<PresenceTimeline, "dropExits" | "noteLayoutStyle">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "elementsGone" | "refreshing">;
  readonly showing: Pick<ShowingClaims, "noteContent" | "noteDisplay" | "noteElementShowing">;
}

export interface ScreenElementPort {
  breakpoints(): Record<string, number>;
  restored(): boolean;
}

const PICTURE_FILE_NAME = "object";

const sanitizeIdPart = (s: string): string => s.trim().replace(/[^A-Za-z0-9]+/g, "_") || "el";

const generateId = (parent: Element | null, name: string, type: string): string => {
  if (!parent) {
    return "e";
  }
  const base = sanitizeIdPart(name || type);
  const index = parent.nextChildIndex(base);
  return `${parent.id}-${base}-${index}`;
};

export class ScreenElements {
  constructor(
    protected readonly _parts: ScreenElementParts,
    protected readonly _port: ScreenElementPort,
  ) {}

  createElement(parent: Element | null, state?: ElementState, before?: Element | null): Element {
    const { tree, styleImages, composer, timeline, showing } = this._parts;
    const name = state?.name || "";
    const type = state?.type || "div";
    const id = generateId(parent, name, type);
    const content = state?.content;
    const style = state?.style;
    timeline.noteLayoutStyle(style);
    const breakpoints = this._port.breakpoints();
    const el = tree.create(parent, id, type, name, before);
    const marked = Boolean(name) && styleImages.markStyleImage(el);
    const attributes = marked ? { ...state?.attributes, [STYLE_IMAGE_ATTRIBUTE]: "" } : state?.attributes;
    composer.newElements?.add(el);
    showing.noteElementShowing(el, state);
    showing.noteDisplay(el, style);
    tree.screenEdits += 1;
    const isRootElement = !parent;
    if (isRootElement) {
      tree.root = el;
    }
    composer.enqueue(
      CreateElementMessage.type.request({
        parent: parent?.id ?? null,
        element: id,
        type,
        name,
        content,
        style,
        attributes,
        breakpoints,
        ...(before ? { before: before.id } : {}),
      }),
    );
    if (parent && before && styleImages.styleMatchesSiblings()) {
      styleImages.remarkStyleImages(parent.children.slice(parent.children.indexOf(el) + 1));
    }
    return el;
  }

  protected drawing(imageAssets: unknown[]): { background: string; src: string | null | undefined } {
    const { pictures } = this._parts;
    return pictures.withPictureLooks(() => ({
      background: imageAssets
        .map((a) => pictures.getBackgroundImageFromValue(a))
        .reverse()
        .join(", "),
      src: imageAssets.flatMap((a) => pictures.getImageSrcsFromValue(a))[0],
    }));
  }

  createImage(parent: Element | null, imageAssets: unknown[], property: string, state?: ElementState): Element {
    const { background, src } = this.drawing(imageAssets);
    const painted = { [property]: pictureStyleValue(property, background) };
    const el = this.createElement(parent, {
      name: PICTURE_ELEMENT_NAME,
      type: "span",
      ...state,
      style: { ...(state?.style || {}), ...painted },
    });
    this.clearEntryUpdates(el, painted, {});
    if (background) {
      this._parts.showing.noteContent(el, true);
    }
    if (src) {
      this.createImageFile(el, src);
    }
    return el;
  }

  protected createImageFile(picture: Element, src: string): void {
    const attributes = { src };
    const file = this.createElement(picture, { name: PICTURE_FILE_NAME, type: "img", attributes });
    this.clearEntryUpdates(file, {}, attributes);
  }

  updateImage(picture: Element, imageAssets: unknown[], property: string): void {
    const { background, src } = this.drawing(imageAssets);
    this.updateElement(picture, { style: { [property]: pictureStyleValue(property, background) } });
    this._parts.showing.noteContent(picture, Boolean(background));
    const file = picture.findChild(PICTURE_FILE_NAME);
    if (file && src) {
      this.updateElement(file, { attributes: { src } });
    } else if (file) {
      this.destroyElement(file);
    } else if (src) {
      this.createImageFile(picture, src);
    }
  }

  destroyElement(element: Element, retired = false): void {
    const { store, tree, styleImages, composer, timeline, reconciler } = this._parts;
    const siblingParent = element.parent;
    const siblingIndex = siblingParent ? siblingParent.children.indexOf(element) : -1;
    tree.screenEdits += 1;
    const isRootElement = !element.parent;
    if (isRootElement) {
      tree.root = undefined;
    }
    const subtree: string[] = [];
    const destroyed = new Set<Element>();
    const collect = (el: Element) => {
      subtree.push(el.id);
      destroyed.add(el);
      for (const child of el.children) {
        collect(child);
      }
    };
    collect(element);
    reconciler.elementsGone(destroyed);
    timeline.dropExits((el) => destroyed.has(el));
    for (const { event, id } of tree.dropListeners(subtree)) {
      composer.enqueue(
        UnobserveElementMessage.type.notification({
          element: id,
          event,
          ...(retired ? { retired } : {}),
        }),
      );
    }
    const records = store.state.styleImage;
    if (records) {
      for (const id of subtree) {
        delete records[id];
      }
    }
    element.remove();
    composer.enqueue(
      DestroyElementMessage.type.request({
        element: element.id,
        ...(retired ? { retired } : {}),
      }),
    );
    if (siblingParent && siblingIndex >= 0 && styleImages.styleMatchesSiblings()) {
      styleImages.remarkStyleImages(siblingParent.children.slice(siblingIndex));
    }
  }

  moveElement(element: Element, before: Element | null, force = false): void {
    const { tree, styleImages, composer } = this._parts;
    const parent = element.parent;
    if (!parent) {
      return;
    }
    const siblings = parent.children;
    const idx = siblings.indexOf(element);
    const beforeIdx = before ? siblings.indexOf(before) : siblings.length;
    if (!force && idx >= 0 && idx + 1 === beforeIdx) {
      return;
    }
    parent.moveChildBefore(element, before);
    tree.screenEdits += 1;
    composer.enqueue(
      MoveElementMessage.type.request({
        element: element.id,
        before: before?.id ?? null,
      }),
    );
    if (styleImages.styleMatchesSiblings()) {
      styleImages.remarkStyleImages(parent.children);
    }
  }

  clearEntryUpdates(
    element: Element,
    style: Record<string, string | null>,
    attributes: Record<string, string | null>,
  ): void {
    const restated = this._parts.tree.takeEntryUpdates(element, style, attributes);
    if (restated) {
      this.restyleElement(element, restated);
    }
  }

  restyleElement(element: Element, state: ElementState): void {
    this._parts.showing.noteDisplay(element, state.style);
    this.updateElement(element, state);
  }

  updateElement(element: Element, state?: ElementState): void {
    if (this._port.restored()) {
      this._parts.tree.screenEdits += 1;
    }
    this.updateElementUncounted(element, state);
  }

  updateElementUncounted(element: Element, state?: ElementState): void {
    const { tree, composer, timeline, reconciler, showing } = this._parts;
    const content = state?.content;
    const style = state?.style;
    timeline.noteLayoutStyle(style);
    tree.noteEntryUpdate(element, state);
    const attributes =
      state?.attributes && Object.hasOwn(state.attributes, "class") && state.attributes["class"] == null
        ? { ...state.attributes, class: element.name }
        : state?.attributes;
    const breakpoints = this._port.breakpoints();
    if (reconciler.refreshing) {
      tree.screenEdits += 1;
    }
    composer.noteUpdated(element);
    showing.noteElementShowing(element, state);
    composer.enqueue(
      UpdateElementMessage.type.request({
        element: element.id,
        content,
        style,
        attributes,
        breakpoints,
      }),
    );
  }
}
