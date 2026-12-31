import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const text = (...lines: string[]) => lines.join("\n") + "\n";

const flat = (source: string) => source.replace(/^[ ]+/gm, "");

const expectFormat = (source: string) => {
  expect(formatSource(source)).toBe(source);
  expect(formatSource(flat(source))).toBe(source);
};

const DECLARATIONS: [name: string, lines: string[]][] = [
  ["a `local function`", ["local function f()", "  return 7", "end"]],
  ["a `function`", ["function f()", "  return 7", "end"]],
  ["a function with an attribute", ["& @native local function f()", "  return 7", "end"]],
  ["a function given to a variable", ["local f = function ()", "  return 7", "end"]],
  ["a function that holds a block", ["local function f(a)", "  if a > 1 then", "    return 7", "  end", "  return 8", "end"]],
  ["a `type function`", ["type function t()", "  return 7", "end"]],
  ["a `define`", ["define d {", "  a = 1", "}"]],
];

const indented = (lines: string[]) => lines.map((line) => `      ${line}`);

describe("formatting a declaration in the body of an option", () => {
  test.each(DECLARATIONS)("keeps %s, and the lines after it, at the level of the option's body", (_, lines) => {
    expectFormat(
      text(
        "scene start",
        "  choose",
        "    + [Go]",
        "      Hi.",
        ...indented(lines),
        "      After.",
        "    * [No]",
        "      Not.",
        "  end",
        "end",
      ),
    );
  });

  test.each(DECLARATIONS)("keeps %s first in the option's body", (_, lines) => {
    expectFormat(
      text("scene start", "  choose", "    + [Go]", ...indented(lines), "      After.", "  end", "end"),
    );
  });

  test("keeps a function in an option of a menu in an option", () => {
    expectFormat(
      text(
        "choose",
        "  * Out",
        "    choose",
        "      * In",
        "        local function f()",
        "          return 7",
        "        end",
        "        Value {f()}.",
        "    end",
        "    After.",
        "end",
      ),
    );
  });

  test.each(DECLARATIONS.filter(([name]) => !/attribute|variable/.test(name)))(
    "leaves %s at the top level of the script out of the option above it",
    (_, lines) => {
      const source = text("* Go", "  Hi.", "", ...lines, "After.");
      expect(formatSource(source)).toBe(source);
    },
  );

  test.each(DECLARATIONS)("keeps %s in an option that stands in a scene without a menu", (_, lines) => {
    expectFormat(text("scene s", "  * Go", "    Hi.", ...lines.map((line) => `    ${line}`), "    After.", "end"));
  });

  test("leaves a branch out of the option above it", () => {
    expectFormat(text("scene s", "  * Go", "    Hi.", "  branch b", "    There.", "  end", "end"));
  });
});
