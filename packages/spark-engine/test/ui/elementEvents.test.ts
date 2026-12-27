import { describe, expect, test } from "vitest";
import type { Event } from "../../src/game/core/types/Event";
import { ElementEvents } from "../../src/game/modules/ui/tree/ElementEvents";
import { elementParts } from "./harness/elementParts";

const CLICK = { type: "click" } as Event;

function eventsOf() {
  const { tree, root, add, enqueue, sent } = elementParts();
  const log: unknown[] = [];
  const events = new ElementEvents(
    tree,
    { updateElementUncounted: (el, state) => enqueue({ method: "mark", params: { element: el.id, ...state } }) },
    { enqueue: enqueue as never },
    {
      handle: (respond) => {
        log.push("before");
        respond();
        log.push("after");
      },
    },
  );
  const taken = () =>
    sent.splice(0).map(({ method, params }) => {
      const { element, attributes, ...rest } = params as { element: string; attributes?: Record<string, unknown> };
      return [method, element, attributes ? attributes["data-ui-handler"] : rest];
    });
  return { tree, root, add, events, log, taken };
}

describe("a layout's own handler", () => {
  test("marks the element, asks the page for the event, and runs through the port", () => {
    const { tree, root, add, events, log, taken } = eventsOf();
    const button = add(root, "button");
    events.listen(button, "click", (event) => void log.push(event));
    expect(taken()).toEqual([
      ["mark", button.id, ""],
      ["ui/observe", button.id, { event: "click", stopPropagation: true, once: false }],
    ]);
    tree.listener("click", button.id)!(CLICK);
    expect(log).toEqual(["before", CLICK, "after"]);
  });
});

describe("a handler set from outside", () => {
  test("is put on every element of the target and called without the port", () => {
    const { tree, root, add, events, log, taken } = eventsOf();
    const [one, two] = [add(root, "choice 0"), add(root, "choice 0")];
    const callback = (event: Event) => void log.push(event);
    expect(events.observe("click", "choice 0", callback as never)).toBe(true);
    expect(taken()).toEqual(
      [one, two].flatMap(({ id }) => [
        ["mark", id, ""],
        ["ui/observe", id, { event: "click", stopPropagation: true, once: false }],
      ]),
    );
    tree.listener("click", two.id)!(CLICK);
    expect(log).toEqual([CLICK]);
    events.observe("click", "choice 0#1", callback as never, false, true);
    expect(taken()).toEqual([
      ["mark", two.id, ""],
      ["ui/observe", two.id, { event: "click", stopPropagation: false, once: true }],
    ]);
  });

  test("is taken off again, and the mark goes with the last one", () => {
    const { tree, root, add, events, taken } = eventsOf();
    const box = add(root, "box");
    events.observe("click", "box", () => {});
    events.observe("pointerdown", "box", () => {});
    taken();
    expect(events.unobserve("click", "box")).toBe(true);
    expect(tree.listener("click", box.id)).toBeUndefined();
    expect(taken()).toEqual([["ui/unobserve", box.id, { event: "click" }]]);
    events.unobserve("pointerdown", "box");
    expect(taken()).toEqual([
      ["mark", box.id, null],
      ["ui/unobserve", box.id, { event: "pointerdown" }],
    ]);
  });

  test("a target with no element answers no", () => {
    const { events, taken } = eventsOf();
    expect(events.observe("click", "nothing", () => {})).toBe(false);
    expect(events.unobserve("click", "nothing")).toBe(false);
    expect(taken()).toEqual([]);
  });
});
