import { HANDLER_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { Event } from "../../../core/types/Event";
import type { EventMap } from "../../../core/types/EventMap";
import type { Element } from "../classes/helpers/Element";
import { ObserveElementMessage } from "../classes/messages/ObserveElementMessage";
import { UnobserveElementMessage } from "../classes/messages/UnobserveElementMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { ElementTree } from "./ElementTree";
import type { ScreenElements } from "./ScreenElements";

export interface ElementEventPort {
  handle(respond: () => void): void;
}

export class ElementEvents {
  constructor(
    protected readonly _tree: Pick<ElementTree, "findElements" | "listen" | "listensOn" | "unlisten">,
    protected readonly _elements: Pick<ScreenElements, "updateElementUncounted">,
    protected readonly _composer: Pick<BeatComposer, "enqueue">,
    protected readonly _port: ElementEventPort,
  ) {}

  listen(el: Element, event: keyof EventMap, respond: (event: Event) => void): void {
    this._tree.listen(event, el.id, (received) => this._port.handle(() => respond(received)));
    this.markHandler(el);
    this._composer.enqueue(
      ObserveElementMessage.type.notification({ element: el.id, event, stopPropagation: true, once: false }),
    );
  }

  markHandler(el: Element): void {
    this._elements.updateElementUncounted(el, { attributes: { [HANDLER_ATTRIBUTE]: "" } });
  }

  observe<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: (event: EventMap[T]) => any,
    stopPropagation = true,
    once = false,
  ): boolean {
    return this.setEventListener(event, target, callback, stopPropagation, once);
  }

  unobserve<T extends keyof EventMap>(event: T, target: string): boolean {
    return this.setEventListener(event, target, null);
  }

  protected setEventListener<T extends keyof EventMap>(
    event: T,
    target: string,
    callback: ((event: EventMap[T]) => any) | null,
    stopPropagation = true,
    once = false,
  ): boolean {
    const targetEls = this._tree.findElements(target);
    for (const targetEl of targetEls) {
      if (callback) {
        this.markHandler(targetEl);
        this._composer.enqueue(
          ObserveElementMessage.type.notification({
            element: targetEl.id,
            event,
            stopPropagation,
            once,
          }),
        );
        this._tree.listen(event, targetEl.id, callback as (event: Event) => any);
      } else {
        this._tree.unlisten(event, targetEl.id);
        if (!this._tree.listensOn(targetEl.id)) {
          this._elements.updateElementUncounted(targetEl, {
            attributes: { [HANDLER_ATTRIBUTE]: null },
          });
        }
        this._composer.enqueue(
          UnobserveElementMessage.type.notification({
            element: targetEl.id,
            event,
          }),
        );
      }
    }
    return targetEls.length > 0;
  }
}
