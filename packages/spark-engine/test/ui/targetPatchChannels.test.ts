import { describe, expect, test } from "vitest";
import { AttributesChannel, StyleChannel } from "../../src/game/modules/ui/channels/TargetPatchChannels";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";

function channelsOf(places: Record<string, string[]>) {
  const store = new UIStateStore();
  const root = new Element(null, "root", "div", "ui");
  const elements = new Map(Object.values(places).flat().map((id) => [id, new Element(root, id, "div", id)]));
  const tree = { findElements: (target: string) => (places[target] ?? []).map((id) => elements.get(id)!) };
  const now = { simulating: false, waiting: new Set<string>() };
  const log: string[] = [];
  const port = (kind: string) => ({
    simulating: () => now.simulating,
    saveState: (target: string, patch: unknown) => log.push(`save ${kind} ${target} ${JSON.stringify(patch)}`),
    updateElement: (el: Element, state: unknown) => log.push(`update ${el.id} ${JSON.stringify(state)}`),
  });
  const style = new StyleChannel(store, tree, {
    ...port("style"),
    waits: (el) => now.waiting.has(el.id),
    saveEntryStyle: (target, _style, waiting) => log.push(`save entries ${target}${waiting ? " waiting" : ""}`),
  });
  return { style, attributes: new AttributesChannel(store, tree, port("attributes")), store, log, now };
}

describe("a style written to a target", () => {
  test("is saved for the target and for its entries before the elements change", async () => {
    const t = channelsOf({ card: ["a", "b"] });
    await t.style.update("card", { color: "red" });
    expect(t.log).toEqual([
      'save style card {"color":"red"}',
      "save entries card",
      'update a {"style":{"color":"red"}}',
      'update b {"style":{"color":"red"}}',
    ]);
  });

  test("reaches only waiting entries when it is for those", async () => {
    const t = channelsOf({ card: ["a", "b"] });
    t.now.waiting.add("b");
    await t.style.updateWaiting("card", { color: "red" });
    expect(t.log).toEqual(['save style card {"color":"red"}', "save entries card waiting", 'update b {"style":{"color":"red"}}']);
  });

  test("is saved and not drawn while the story is simulated", async () => {
    const t = channelsOf({ card: ["a"] });
    t.now.simulating = true;
    t.now.waiting.add("a");
    await t.style.update("card", null);
    await t.style.updateWaiting("card", null);
    expect(t.log).toEqual(["save style card null", "save entries card", "save style card null", "save entries card waiting"]);
  });

  test("is restored on the elements asked for, from the target's own record", async () => {
    const t = channelsOf({ card: ["a", "b"], constructor: ["c"] });
    t.store.state.style = { card: { color: "red" } };
    await t.style.restore("constructor");
    await t.style.restore("card", (el) => el.id === "b");
    expect(t.log).toEqual(['update b {"style":{"color":"red"}}']);
  });
});

describe("attributes written to a target", () => {
  test("are saved before the elements change, and only saved while the story is simulated", async () => {
    const t = channelsOf({ card: ["a"] });
    await t.attributes.update("card", { title: "x" });
    t.now.simulating = true;
    await t.attributes.update("card", null);
    expect(t.log).toEqual(['save attributes card {"title":"x"}', 'update a {"attributes":{"title":"x"}}', "save attributes card null"]);
  });

  test("are restored without the names left out, and not at all when none is left", async () => {
    const t = channelsOf({ card: ["a", "b"], constructor: ["c"] });
    t.store.state.attributes = { card: { title: "x", role: "note" } };
    await t.attributes.restore("constructor");
    await t.attributes.restore("card", undefined, new Set(["title", "role"]));
    expect(t.log).toEqual([]);
    await t.attributes.restore("card", (el) => el.id === "a", new Set(["title"]));
    expect(t.log).toEqual(['update a {"attributes":{"role":"note"}}']);
    expect(t.store.state.attributes).toEqual({ card: { title: "x", role: "note" } });
  });
});
