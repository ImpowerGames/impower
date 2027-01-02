import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { ContentKind } from "../compose/Presence";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { ShowingClaims } from "../compose/ShowingClaims";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { ClearedRecords, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ScreenElements } from "../tree/ScreenElements";
import type { LiveClears } from "../utils/liveClears";
import type { ImageChannel } from "./ImageChannel";
import type { SavedContent } from "./SavedContent";
import type { StreamChannel } from "./StreamChannel";
import type { TextChannel } from "./TextChannel";

export interface UnwrittenTargetParts {
  readonly store: Pick<UIStateStore, "clearedRecords" | "restoreClearedRecords">;
  readonly catalog: Pick<LayoutCatalog, "transientTargets">;
  readonly tree: Pick<ElementTree, "isSlotElement" | "textElements">;
  readonly clears: Pick<LiveClears, "targets">;
  readonly saved: Pick<SavedContent, "emptiedLive" | "savedElements" | "textRestorePlan" | "unsavedSlots">;
  readonly composer: Pick<BeatComposer, "composing" | "noteEmpty">;
  readonly timeline: Pick<PresenceTimeline, "contentsOf">;
  readonly showing: Pick<ShowingClaims, "isHidden" | "noteHidden">;
  readonly elements: Pick<ScreenElements, "updateElementUncounted">;
  readonly text: Pick<TextChannel, "change" | "restoreOnto" | "writeElements">;
  readonly image: Pick<ImageChannel, "clearAll" | "clearTransient" | "forgetCleared" | "restoreOn">;
  readonly streams: Pick<StreamChannel, "hold">;
}

interface Unwritten {
  transient: string[];
  slots: string[];
}

const isUnder = (el: Element, ancestor: Element): boolean => {
  for (let node: Element | null = el; node; node = node.parent) {
    if (node === ancestor) {
      return true;
    }
  }
  return false;
};

export class UnwrittenTargets {
  protected _kept: string[] = [];

  protected _cleared?: ClearedRecords;

  constructor(protected readonly _parts: UnwrittenTargetParts) {}

  keepThroughConnect(targets: string[]): void {
    this._kept = targets;
  }

  forConnect(): Unwritten {
    const kept = this._kept;
    this._kept = [];
    return this.unwritten(this._parts.clears.targets().filter((target) => !kept.includes(target)));
  }

  forRedisplay(): Unwritten {
    return this.unwritten(this._parts.clears.targets());
  }

  noteEmpty({ transient, slots }: Unwritten): void {
    const { tree, composer, timeline, showing } = this._parts;
    if (!composer.composing) {
      return;
    }
    const cleared = [...transient, ...slots].flatMap((target) => tree.textElements(target));
    const without = (kind: ContentKind) =>
      new Set(
        cleared.filter((el) => {
          const contents = timeline.contentsOf(el);
          return !contents.has(kind) && (contents.size > 0 || showing.isHidden(el));
        }),
      );
    composer.noteEmpty(without("text"), without("image"));
  }

  async clear({ transient, slots }: Unwritten): Promise<void> {
    const { store, catalog, tree, saved, text, image } = this._parts;
    this._cleared = store.clearedRecords();
    await Promise.all([
      text.change("connect reset", transient),
      text.change("unwritten slot", slots),
      image.clearTransient(transient),
      image.clearAll(
        slots.filter((target) => !catalog.transientTargets.has(target) && tree.textElements(target).length > 0),
      ),
      ...saved.emptiedLive(saved.savedElements()).flatMap((el) => [
        text.writeElements(el.name, [el], null, true),
        image.restoreOn(el.name, el, null),
      ]),
    ]);
  }

  forgetCleared(): void {
    this._cleared = undefined;
    this._parts.image.forgetCleared();
  }

  async restoreCleared(targets: readonly string[]): Promise<void> {
    const { store, tree, saved, text } = this._parts;
    const cleared = this._cleared;
    this._cleared = undefined;
    if (!cleared || targets.length === 0) {
      return;
    }
    store.restoreClearedRecords(cleared);
    const emptied = new Set(targets.flatMap((target) => tree.textElements(target)));
    await Promise.all(
      [...saved.textRestorePlan()].map(async ([target, elements]) => {
        const within = elements.filter((el) => emptied.has(el));
        if (within.length > 0) {
          await text.restoreOnto(target, within);
        }
      }),
    );
  }

  hideIn(layout: Element): void {
    const { tree, saved, showing, elements, streams } = this._parts;
    const held = saved.savedElements();
    const slots = saved
      .unsavedSlots(held)
      .flatMap((target) => tree.textElements(target).filter((el) => tree.isSlotElement(el)));
    for (const el of [...slots, ...saved.emptiedLive(held)]) {
      if (isUnder(el, layout)) {
        showing.noteHidden(el, true);
        elements.updateElementUncounted(el, { style: { display: "none" } });
      }
    }
    streams.hold();
  }

  protected unwritten(transient: string[]): Unwritten {
    const { saved } = this._parts;
    return { transient, slots: saved.unsavedSlots(saved.savedElements()) };
  }
}
