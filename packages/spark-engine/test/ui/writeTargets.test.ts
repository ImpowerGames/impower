import { describe, expect, test } from "vitest";
import { WriteTargets } from "../../src/game/modules/ui/channels/WriteTargets";
import type { Retirement } from "../../src/game/modules/ui/compose/Presence";
import { elementParts } from "./harness/elementParts";
import { NO_SWAPS } from "./harness/noSwaps";

function writeTargetsOf() {
  const { tree, root, add } = elementParts();
  const now = { composing: false, streams: false, casts: false };
  const retiring = new Set<Retirement>();
  const targets = new WriteTargets({
    tree,
    composer: {
      get composing() {
        return now.composing;
      },
    },
    timeline: { retiring },
    streams: {
      get active() {
        return now.streams;
      },
    },
    casts: {
      get active() {
        return now.casts;
      },
    },
    swaps: NO_SWAPS,
  });
  const texts = (name: string) => {
    const element = add(root, name);
    add(element, "text");
    return element;
  };
  return { targets, now, retiring, texts, tree };
}

describe("WriteTargets", () => {
  test("a write to every element of a target names the target alone", () => {
    const { targets, texts, tree } = writeTargetsOf();
    texts("title");
    texts("title");
    expect(targets.namesElements("title", tree.textElements("title"))).toBe(false);
    expect(tree.textElements("title")).toHaveLength(2);
  });

  test("a write to some of a target's elements, or to one of another name, names them", () => {
    const { targets, texts, tree } = writeTargetsOf();
    texts("title");
    texts("title");
    const other = texts("caption");
    const [first] = tree.textElements("title");
    expect(targets.namesElements("title", [first!])).toBe(true);
    expect(targets.namesElements("title", [first!, other])).toBe(true);
  });

  test.each(["composing", "streams", "casts"] as const)("a write names its elements while there are %s", (key) => {
    const { targets, texts, now, tree } = writeTargetsOf();
    texts("title");
    now[key] = true;
    expect(targets.namesElements("title", tree.textElements("title"))).toBe(true);
  });

  test("a write names its elements while an element leaves", () => {
    const { targets, texts, retiring, tree } = writeTargetsOf();
    texts("title");
    retiring.add({} as Retirement);
    expect(targets.namesElements("title", tree.textElements("title"))).toBe(true);
  });
});
