import type { BodyNode } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { makeScope, type SlotMap } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { SlotCallers } from "../../src/game/modules/ui/reactive/SlotCallers";

const fill = (name: string): BodyNode[] => [{ kind: "element", tag: name } as unknown as BodyNode];

const slotsOf = (fills: Record<string, BodyNode[]>, outer?: SlotMap): SlotMap =>
  new Map(Object.entries(fills).map(([name, children]) => [name, { children, scope: makeScope({}, { slots: outer }) }]));

describe("SlotCallers", () => {
  test("names what fills each slot, and the slots around it", () => {
    const [title, body] = [fill("title"), fill("body")];
    const outer = slotsOf({ "": body });
    const caller = new SlotCallers().callerOf(slotsOf({ title }, outer))!;
    expect(caller.fills).toEqual(new Map([["title", title]]));
    expect(caller.stack).toEqual([]);
    expect(caller.slots!.fills).toEqual(new Map([["", body]]));
    expect(caller.slots!.slots).toBeUndefined();
  });

  test("two lines in one slot get one caller, and another slot gets another", () => {
    const callers = new SlotCallers();
    const slots = slotsOf({ "": fill("body") });
    expect(callers.callerOf(slots)).toBe(callers.callerOf(slots));
    expect(callers.callerOf(slotsOf({ "": fill("body") }))).not.toBe(callers.callerOf(slots));
  });

  test("has none for the slots of a screen, nor where nothing is filled", () => {
    const slots = slotsOf({ "": fill("body") });
    slots.get("")!.host = () => {};
    expect(new SlotCallers().callerOf(slots)).toBeUndefined();
    expect(new SlotCallers().callerOf(undefined)).toBeUndefined();
  });
});
