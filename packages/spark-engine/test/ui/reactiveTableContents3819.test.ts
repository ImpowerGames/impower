import { describe, expect, test } from "vitest";
import { callInStory } from "../harness/gameUnderTest";
import { createHarness, type UIHarness } from "./harness/uiTestHarness";

const LAYOUT = `store items = {"rope", "lamp"}
store other = {1}
function append()
  items[#items + 1] = "map"
end
function insert()
  table.insert(items, "map")
end
function drop()
  table.remove(items)
end
function order()
  table.sort(items, function(a, b) return a < b end)
end
function empty()
  table.clear(items)
end
function shift()
  table.move({"map"}, 1, 1, 3, items)
end
function put()
  rawset(items, 3, "map")
end
function touchOther()
  table.insert(other, 2)
end
function listed()
  local out = ""
  for _, item in ipairs(items) do
    out = out .. item .. ";"
  end
  return out
end
layout hud {
  text "count {#items}"
  text "all {table.concat(items, \",\")}"
  text "listed {listed()}"
  text "first {items[1]}"
}
`;

const run = (h: UIHarness, fn: string): void => {
  callInStory(h.game, fn);
};

const shownAfter = async (fn: string): Promise<string[]> => {
  const h = createHarness(LAYOUT, 0, { reactive: true });
  await h.ready;
  h.reset();
  run(h, fn);
  (h.game.module.ui as any).refreshLayouts();
  return h
    .snapshotFiltered("ui/update")
    .map((m: any) => m.params?.content?.text)
    .filter((t: any) => typeof t === "string");
};

describe("a layout shows a table's contents as the script changes them (I-3819)", () => {
  test.each(["append", "insert", "shift", "put"])("%s adds an item to every binding that reads the list", async (fn) => {
    expect(await shownAfter(fn)).toEqual(["count 3", "all rope,lamp,map", "listed rope;lamp;map;"]);
  });

  test("table.remove takes the item off", async () => {
    expect(await shownAfter("drop")).toEqual(["count 1", "all rope", "listed rope;"]);
  });

  test("table.sort reorders the items", async () => {
    expect(await shownAfter("order")).toEqual(["all lamp,rope", "listed lamp;rope;", "first lamp"]);
  });

  test("table.clear empties the list", async () => {
    expect(await shownAfter("empty")).toEqual(["count 0", "all ", "listed ", "first nil"]);
  });

  test("a write to another table updates nothing", async () => {
    expect(await shownAfter("touchOther")).toEqual([]);
  });
});
