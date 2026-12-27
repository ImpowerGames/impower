import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";

const printed = (...values: string[]): string =>
  `print(${values.map((value) => `tostring(${value})`).join(` .. " " .. `)})`;

const keysLookedUp = (snippet: string, context: RecordingContext): number => {
  const has = Map.prototype.has;
  let lookups = 0;
  Map.prototype.has = function (key: unknown) {
    lookups += typeof key === "string" && /^\d+$/.test(key) ? 1 : 0;
    return has.call(this, key);
  };
  try {
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  } finally {
    Map.prototype.has = has;
  }
  return lookups;
};

describe("a loop that reads a list's length each pass looks up a number of keys proportional to its passes", () => {
  test.for([
    ["table.insert", (n: number) => `local t = {}
for i = 1, ${n} do table.insert(t, i) end
assert(#t == ${n})`],
    ["table.insert into a cleared list", (n: number) => `local t = { 1 }
table.clear(t)
for i = 1, ${n} do table.insert(t, i) end
assert(#t == ${n})`],
    ["table.insert into a list made with table.create", (n: number) => `local t = table.create(1)
for i = 1, ${n} do table.insert(t, i) end
assert(#t == ${n})`],
    ["table.remove", (n: number) => `local t = table.create(${n}, 1)
for i = 1, ${n} do table.remove(t) end
assert(#t == 0)`],
    ["table.remove from a list refilled after table.clear", (n: number) => `local t = { 1 }
table.clear(t)
for i = 1, ${n} do t[i] = i end
for i = 1, ${n} do table.remove(t) end
assert(#t == 0)`],
    ["table.getn", (n: number) => `local t = {}
for i = 1, ${n} do t[table.getn(t) + 1] = i end
assert(#t == ${n})`],
    ["table.unpack with both ends given", (n: number) => `local t = {}
for i = 1, ${n} do t[i] = i assert(table.unpack(t, i, i) == i) end`],
    ["table.concat with both ends given", (n: number) => `local t = {}
for i = 1, ${n} do t[i] = i assert(table.concat(t, "", i, i) == tostring(i)) end`],
  ] as const)("%s", ([, loopOf], context) => {
    const passes = 100;
    expect(keysLookedUp(loopOf(passes), context)).toBeLessThan(passes * 12);
  });
});

describe("a list with a gap has the length its # reads", () => {
  test.for([
    ["table.unpack returns the gap as nil", `print(select("#", table.unpack(t)))`, "5"],
    ["table.getn counts past the gap", `print(table.getn(t))`, "5"],
    ["table.insert appends after the last item", `table.insert(t, 9)
${printed("#t", "t[2]", "t[6]")}`, "6 nil 9"],
    ["table.insert at a position moves the gap up", `table.insert(t, 1, 0)
${printed("t[1]", "t[2]", "t[3]", "t[4]", "t[6]")}`, "0 1 nil 3 5"],
    ["table.remove takes the last item", `local removed = table.remove(t)
${printed("removed", "t[4]", "t[5]")}`, "5 4 nil"],
    ["table.sort gives its comparator the gap as nil", `table.sort(t, function(a, b) return (a or 0) < (b or 0) end)
${printed("t[1]", "t[2]", "t[3]", "t[4]", "t[5]")}`, "nil 1 3 4 5"],
  ] as const)("%s", ([, body, line], context) => {
    const snippet = `local t = { 1, 2, 3, 4, 5 }
assert(#t == 5)
t[2] = nil
${body}`;
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual([line]);
  });
});
