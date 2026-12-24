import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { createHarness } from "../ui/harness/uiTestHarness";

const MIA: File = { uri: "inmemory:///mia.png", type: "image", name: "mia", ext: "png", src: "/file:/proj/mia.png?v=1" };

const goblinOf = async (source: string) => {
  const harness = createHarness(`${source}\nscene start\n  Hello.\nend\n`, 0, { assets: [MIA] });
  await harness.ready;
  return buildDefinesContext(harness.game.vm.defines())["creature"]?.["goblin"] as Record<string, unknown>;
};

const typesIn = (value: unknown): unknown[] => {
  if (!value || typeof value !== "object") return [];
  const own = "$name" in value ? [(value as { $type?: unknown }).$type] : [];
  return [...own, ...Object.values(value).flatMap(typesIn)];
};

describe("a bare word in a define value of the running story (I-4074)", () => {
  test("never holds a reference, and a name with its kind does", async () => {
    const goblin = await goblinOf(`define creature.goblin {
  direct = mia
  list = { mia }
  keyed = { a = mia, b = 2 }
  nested {
    c = mia
    deep { mia }
  }
  typed = image.mia
  typed_list = { image.mia }
}
`);
    expect(typesIn(goblin)).toEqual(["creature", "image", "image"]);
    expect(goblin["direct"]).toBeUndefined();
    expect(goblin["keyed"]).toEqual({ b: 2 });
    expect(goblin["typed"]).toEqual({ $type: "image", $name: "mia" });
    expect(goblin["typed_list"]).toEqual([{ $type: "image", $name: "mia" }]);
  });

  test("holds the variable's value, whatever its starting value", async () => {
    const goblin = await goblinOf(`store hp = 1
store total = 2 + 3
define creature.goblin {
  value = hp
  list = { hp }
  keyed = { a = hp }
  nested {
    b = hp
    deep { hp }
  }
  sum = total
}
`);
    expect(goblin).toMatchObject({ value: 1, list: [1], keyed: { a: 1 }, nested: { b: 1, deep: [1] }, sum: 5 });
  });
});
