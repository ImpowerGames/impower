import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFiles, makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

const lines = (...rows: string[]) => `${rows.join("\n")}\n`;

const shows = (value: string) => lines("scene start", `  Value {${value}}.`, "end");

const WEAPONS = lines("define weapon {", "  power = 1", "}", "define weapon.axe {", "  power = 4", "}");

const NOTE = lines("define note {", "  pages = 4", "}");

describe("a store that starts with a name", () => {
  test.for([
    ["a store above", `store a = 4\nstore b = a\n\n${shows("b")}`],
    ["a store above, in parentheses", `store a = 4\nstore b = (a)\n\n${shows("b")}`],
    ["a store above, through a store between", `store a = 4\nstore b = a\nstore c = b\n\n${shows("c")}`],
    ["a store above, in a store of several names", `store a = 4\nstore n, b = 1, a\n\n${shows("b")}`],
    ["the last name of a store above that a call fills", `function pair()\n  return 1, 4\nend\nstore n, a = pair()\nstore b = a\n\n${shows("b")}`],
    ["a store above, by the globals table", `store a = 4\nstore b = _G.a\n\n${shows("b")}`],
    ["a store of a type", `store a: number = 4\nstore b: number = a\n\n${shows("b")}`],
    ["a field of a store above", `store a = { x = { y = 4 } }\nstore b = a.x.y\n\n${shows("b")}`],
    ["a field that a scene also writes", `store a = { x = 4 }\nstore b = a.x\n\n${lines("scene start", "  & a.x = 9", "  Value {b}.", "end")}`],
    ["a define above", `${NOTE}store b = note\n\n${shows("b.pages")}`],
    ["a define below, which is built first", `store b = note\n${NOTE}\n${shows("b.pages")}`],
    ["a field of a define", `${NOTE}store b = note.pages\n\n${shows("b")}`],
    ["a field that an override gives a define", `${NOTE}override note {\n  declare line = 4\n}\nstore b = note.line\n\n${shows("b")}`],
    ["a field that an override below gives a define", `store b = note.line\n${NOTE}override note {\n  declare line = 4\n}\n\n${shows("b")}`],
    ["a field that an override gives the kind of a definition", `${WEAPONS}override weapon {\n  declare reach = 4\n}\nstore b = weapon.axe.reach\n\n${shows("b")}`],
    ["a definition of a kind", `${WEAPONS}store b = weapon.axe\n\n${shows("b.power")}`],
    ["a definition of a kind, below", `store b = weapon.axe\n${WEAPONS}\n${shows("b.power")}`],
    ["a field of a definition of a kind", `${WEAPONS}store b = weapon.axe.power\n\n${shows("b")}`],
  ] as const)("holds the value of %s", ([_name, source], context) => {
    const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(warningMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 4.\n");
  });

  test("holds a store of main.sd from another script", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromFiles(
      new Map([
        ["main.sd", `store a = 4\n\n${shows("b")}`],
        ["other.sd", "store b = a\n"],
      ]),
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 4.\n");
  });

  test("shares the table of a store above", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `store a = { x = 1 }\nstore b = a\n\n${lines("scene start", "  & b.x = 99", "  Value {a.x}.", "end")}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 99.\n");
  });
});
