import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatWait } from "../compose/Composition";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { StyleImageController } from "../media/StyleImageController";
import type { UIStateStore } from "../state/UIStateStore";
import { isWithin, type ElementTree } from "../tree/ElementTree";
import type { CastChannel } from "./CastChannel";
import type { ImageChannel } from "./ImageChannel";
import type { PageChannel } from "./PageChannel";
import type { SavedContent } from "./SavedContent";
import type { StreamChannel } from "./StreamChannel";
import type { AttributesChannel, StyleChannel } from "./TargetPatchChannels";
import type { TextChannel } from "./TextChannel";

export interface ContentRestorerParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly tree: Pick<ElementTree, "insideStream" | "slotsReplaced">;
  readonly saved: Pick<SavedContent, "textRestorePlan">;
  readonly timeline: Pick<PresenceTimeline, "contentsOf">;
  readonly composer: Pick<BeatComposer, "noteSettledStyle">;
  readonly styleImages: Pick<
    StyleImageController<BeatWait>,
    "noteRestoredStyleImages" | "recordNamedStyleImages" | "replayCarriedStylePictures" | "restoreStyleImages"
  >;
  readonly text: Pick<TextChannel, "restoreOnto" | "settle">;
  readonly image: Pick<ImageChannel, "clearedStyleShows" | "restore">;
  readonly style: Pick<StyleChannel, "restore">;
  readonly attributes: Pick<AttributesChannel, "restore">;
  readonly page: Pick<PageChannel, "restore">;
  readonly streams: Pick<StreamChannel, "entryKeys" | "remounted" | "restore" | "rewriteHeld">;
  readonly casts: Pick<CastChannel, "restore">;
}

export interface ContentRestorerPort {
  simulating(): boolean;
}

export class ContentRestorer {
  constructor(
    protected readonly _parts: ContentRestorerParts,
    protected readonly _port: ContentRestorerPort,
  ) {}

  restoreAll(): Promise<void>[] {
    const { store, composer, styleImages, text, image, page, streams, casts } = this._parts;
    text.settle();
    styleImages.recordNamedStyleImages();
    const tasks = [
      ...this.restoreTexts(),
      ...Object.keys(store.state.image ?? {}).map((target) => image.restore(target)),
      ...this.restoreProperties(),
    ];
    page.restore();
    streams.restore();
    casts.restore();
    tasks.push(
      ...styleImages.restoreStyleImages(),
      ...styleImages.replayCarriedStylePictures(image.clearedStyleShows, (element) => composer.noteSettledStyle(element)),
    );
    styleImages.noteRestoredStyleImages();
    return tasks;
  }

  restoreRouted(): Promise<void>[] {
    return [...this.restoreTexts(), ...this.restoreProperties()];
  }

  restoreIn(root: Element): Promise<void>[] {
    return [...this.restorePicturesIn(root), ...this.restoreTextsIn(root)];
  }

  rewriteRemounted(roots: Element[]): void {
    const { store, tree, saved, timeline, text, attributes, streams } = this._parts;
    if (roots.length === 0 || this._port.simulating()) {
      return;
    }
    const rebuilt = (el: Element) => roots.some((root) => isWithin(el, root));
    const replaced = (el: Element) => rebuilt(el) || tree.slotsReplaced(el);
    for (const [target, planned] of saved.textRestorePlan()) {
      const elements = planned.filter(replaced);
      if (elements.length === 0) {
        continue;
      }
      for (const el of elements) {
        timeline.contentsOf(el).add("text");
      }
      void text.restoreOnto(target, elements);
    }
    for (const root of roots) {
      void Promise.all(this.restorePicturesIn(root));
    }
    void Promise.all([
      ...this.restoreProperties((el) => rebuilt(el) && !tree.insideStream(el)),
      ...Object.keys(store.state.attributes ?? {}).map((target) =>
        attributes.restore(
          target,
          (el) => rebuilt(el) && tree.insideStream(el),
          streams.entryKeys("attributes", target),
        ),
      ),
    ]);
    streams.remounted(replaced, rebuilt, (el) => roots.some((root) => isWithin(root, el)));
    streams.rewriteHeld((el) => roots.some((root) => isWithin(el, root) || isWithin(root, el)) || replaced(el));
  }

  protected restoreTexts(): Promise<void>[] {
    const { saved, text } = this._parts;
    return [...saved.textRestorePlan()].map(([target, elements]) =>
      elements.length > 0 ? text.restoreOnto(target, elements) : Promise.resolve(),
    );
  }

  protected restoreTextsIn(root: Element): Promise<void>[] {
    const { store, saved, text } = this._parts;
    const { state } = store;
    const written = state.writtenTexts;
    if (!written || (!state.text && !state.lineText)) {
      return [];
    }
    return [...saved.textRestorePlan()].flatMap(([target, elements]) => {
      if (!ownEntry(written, target)) {
        return [];
      }
      const within = elements.filter((el) => isWithin(el, root));
      return within.length > 0 ? [text.restoreOnto(target, within)] : [];
    });
  }

  protected restorePicturesIn(root: Element): Promise<void>[] {
    const { store, styleImages, image } = this._parts;
    const { state } = store;
    if (!state.image && !state.styleImage && !state.styleImageNames) {
      return [];
    }
    const within = (element: Element) => isWithin(element, root);
    styleImages.recordNamedStyleImages();
    return [
      ...Object.keys(state.image ?? {}).map((target) => image.restore(target, within)),
      ...styleImages.restoreStyleImages(within),
    ];
  }

  protected restoreProperties(within?: (element: Element) => boolean): Promise<void>[] {
    const { store, style, attributes } = this._parts;
    return [
      ...Object.keys(store.state.style ?? {}).map((target) => style.restore(target, within)),
      ...Object.keys(store.state.attributes ?? {}).map((target) => attributes.restore(target, within)),
    ];
  }
}
