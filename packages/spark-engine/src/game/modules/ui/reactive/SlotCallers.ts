import type { TemplateCaller } from "@impower/sparkdown/src/compiler/syntax";
import type { SlotMap } from "./reactiveRegions";

export class SlotCallers {
  protected readonly _callers = new WeakMap<SlotMap, TemplateCaller>();

  callerOf(slots: SlotMap | undefined): TemplateCaller | undefined {
    if (!slots || [...slots.values()].some(({ host }) => host)) {
      return undefined;
    }
    let caller = this._callers.get(slots);
    if (!caller) {
      const outer = slots.values().next().value?.scope.slots;
      caller = {
        fills: new Map([...slots].map(([name, slot]) => [name, slot.children])),
        slots: this.callerOf(outer),
        stack: [],
      };
      this._callers.set(slots, caller);
    }
    return caller;
  }
}
