import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const block = (lines: string[]) => `define gadget.mine {\n  deep {\n${lines.map((line) => `${line}\n`).join("")}  }\n  after = 1\n}\n`;

describe("formatting a nested define block with an `if`", () => {
  test.each([
    ["a value on one line", ["    if ok then 1 else best(2)"]],
    ["a value over several lines", ["    if ok then", "      1", "    else", "      2"]],
    ["a statement", ["    if ok then", "      print(1)", "    else", "      print(2)", "    end"]],
  ])("the lines below %s are indented as they are below a `1`", (_name, value) => {
    for (const under of [["last = sword"], ["inner {", "  size = 1", "}"], ["sword"], ["-- a note", "sword"], ["do", "  print(1)", "end"], ["", "last = 2"]]) {
      const formattedBelow = (above: string[], shift: string) => {
        const formatted = formatSource(block([...above, ...under.map((line) => line && shift + line)])).split("\n");
        return formatted.slice(-(under.length + 4));
      };
      const kept = under.map((line) => line && `    ${line}`);
      const ending = `${kept.join("\n")}\n  }\n  after = 1\n}\n`;
      expect(formatSource(block([...value, ...kept])).slice(-ending.length)).toBe(ending);
      for (const shift of ["", "  ", "        "]) {
        expect(formattedBelow(value, shift), under.join("\n")).toEqual(formattedBelow(["    1"], shift));
      }
    }
  });
});
