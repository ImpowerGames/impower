import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { ShowingClaims } from "../compose/ShowingClaims";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { UIContext } from "../media/PictureResolver";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ScreenElements } from "../tree/ScreenElements";
import type { TextClearReason } from "../types/TextReason";
import { WaitingIndicator, type IndicatorMode } from "../utils/WaitingIndicator";
import type { ImageChannel } from "./ImageChannel";
import type { StreamChannel } from "./StreamChannel";
import type { TextChannel } from "./TextChannel";

export interface TargetVisibilityParts {
  readonly store: Pick<UIStateStore, "saveTargetState">;
  readonly catalog: Pick<LayoutCatalog, "ownPaths">;
  readonly tree: Pick<ElementTree, "attached" | "elementPath" | "findElements" | "isSlotElement">;
  readonly elements: Pick<ScreenElements, "updateElement" | "updateElementUncounted">;
  readonly showing: Pick<ShowingClaims, "noteDisplay" | "noteHidden">;
  readonly timeline: Pick<PresenceTimeline, "canMove" | "isRoot" | "moving" | "playPresence">;
  readonly composer: Pick<BeatComposer, "afterSent" | "sendAlone" | "withLine">;
  readonly text: Pick<TextChannel, "change">;
  readonly image: Pick<ImageChannel, "clearAll">;
  readonly streams: Pick<StreamChannel, "saveEntryAttributes" | "saveEntryStyle" | "waits">;
}

export interface TargetVisibilityPort {
  context(): UIContext | undefined;
}

export class TargetVisibility {
  protected readonly _indicator = new WaitingIndicator({
    save: (target, style, attributes, waiting) => {
      const { store, streams } = this._parts;
      store.saveTargetState("style", target, style);
      store.saveTargetState("attributes", target, attributes);
      streams.saveEntryStyle(target, style, waiting);
      streams.saveEntryAttributes(target, attributes, waiting);
    },
    silent: () => this.simulating(),
    elements: (target, waiting) =>
      this.findElements(target).filter((el) => !waiting || this._parts.streams.waits(el)),
    moving: (animate) => (animate ? this._parts.timeline.canMove() : this._parts.timeline.moving()),
    styles: () => this._port.context()?.style as Record<string, unknown> | undefined,
    update: (el, state) => {
      this._parts.showing.noteDisplay(el, state.style);
      this._parts.elements.updateElementUncounted(el, state);
    },
    attached: (el) => this._parts.tree.attached(el),
    withLine: (work) => this._parts.composer.withLine(work),
    afterLine: (work) => this._parts.composer.afterSent(work),
    retire: (work) => this._parts.composer.sendAlone(work),
    play: (elements, presence) => this._parts.timeline.playPresence(elements, presence),
  });

  constructor(
    protected readonly _parts: TargetVisibilityParts,
    protected readonly _port: TargetVisibilityPort,
  ) {}

  setWaitingIndicator(target: string, mode: IndicatorMode, all = false, animate = false): void {
    this._indicator.set(target, mode, !all, animate);
  }

  show(target: string): void {
    const { elements, showing, timeline } = this._parts;
    for (const targetEl of this.findElements(target)) {
      showing.noteHidden(targetEl, false);
      elements.updateElement(targetEl, { style: { display: timeline.isRoot(targetEl) ? null : "flex" } });
    }
  }

  showAll(targets: string[]): void {
    for (const target of targets) {
      this.show(target);
    }
  }

  hide(target: string): void {
    const { elements, showing } = this._parts;
    for (const targetEl of this.findElements(target)) {
      const style = { display: "none" };
      showing.noteHidden(targetEl, true);
      showing.noteDisplay(targetEl, style);
      elements.updateElement(targetEl, { style });
    }
  }

  hideAll(targets: string[]): void {
    for (const target of targets) {
      this.hide(target);
    }
  }

  clearChoices(reason: TextClearReason, targets: string[]): void {
    const { catalog, tree, elements, showing, text, image } = this._parts;
    void text.change(reason, targets);
    void image.clearAll(targets);
    for (const target of targets) {
      for (const targetEl of this.findElements(target)) {
        const path = tree.elementPath(targetEl) ?? "";
        const hidden = { style: { display: "none" } };
        showing.noteHidden(targetEl, true);
        showing.noteDisplay(targetEl, hidden.style);
        if (!tree.isSlotElement(targetEl) || catalog.ownPaths.text.has(path) || catalog.ownPaths.image.has(path)) {
          elements.updateElement(targetEl, hidden);
        } else {
          elements.updateElementUncounted(targetEl, hidden);
        }
      }
    }
  }

  markFocused(targets: string[], index: number | null): void {
    if (this.simulating()) {
      return;
    }
    targets.forEach((target, i) => {
      for (const el of this.findElements(target)) {
        this._parts.elements.updateElement(el, {
          attributes: { "data-focused": i === index ? "" : null },
        });
      }
    });
  }

  protected simulating(): boolean {
    return Boolean(this._port.context()?.system?.simulating);
  }

  protected findElements(target: string): Element[] {
    return this._parts.tree.findElements(target);
  }
}
