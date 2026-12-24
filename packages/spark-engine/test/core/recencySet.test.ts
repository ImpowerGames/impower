import { describe, expect, test } from "vitest";
import { RecencySet } from "../../src/game/core/classes/RecencySet";

describe("RecencySet", () => {
  test("keeps each value once, at its first position, when built from values that repeat", () => {
    const set = RecencySet.from([3, "a", 1, 3, "a", 2]);
    expect(set.toArray()).toEqual([3, "a", 1, 2]);
    expect(set.size).toBe(4);
    expect(set.has("a")).toBe(true);
    expect(set.has(4)).toBe(false);
  });

  test("moves a value it already holds to the end when it is added again", () => {
    const set = RecencySet.from([1, 2, 3]);
    set.add(1).add(4).add(2);
    expect(set.toArray()).toEqual([3, 1, 4, 2]);
    expect([...set]).toEqual([3, 1, 4, 2]);
    const seen: (string | number)[] = [];
    set.forEach((value) => seen.push(value));
    expect(seen).toEqual([3, 1, 4, 2]);
  });

  test("does not share its values with the collection it was built from or with a copy", () => {
    const source = new Set<string | number>([1, 2]);
    const set = RecencySet.from(source);
    const copy = RecencySet.from(set);
    set.add(3);
    source.add(9);
    expect(set.toArray()).toEqual([1, 2, 3]);
    expect(copy.toArray()).toEqual([1, 2]);
    expect(source.has(3)).toBe(false);
  });
});
