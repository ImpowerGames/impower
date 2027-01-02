import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const FORMATTED = lines(
  "scene start",
  "  choose",
  "    * label sore // note",
  '      "Damn right[."] I\'m sore.',
  "      Body.",
  "    * label lock",
  "",
  "      // a note",
  "      BUNNY [send]: Pick the lock",
  "      label under",
  "      More.",
  "    * label home",
  "      -> start",
  "    if yes then",
  "      * label held",
  "        Held",
  "        In held.",
  "    end",
  "    match 1",
  "      | 1 =>",
  "          * label a",
  "            Text a",
  "            Body a",
  "      | other =>",
  "          * label b",
  "            Text b",
  "    end",
  "    * Last",
  "  then",
  "    label after",
  "    Gathered.",
  "  end",
  "end",
);

describe("Format Document on an option's `label` line (impower-internal#4536)", () => {
  test("keeps the text and the option's lines one level under the label", () => {
    expect(formatSource(FORMATTED)).toBe(FORMATTED);
  });

  test.each([
    ["at the start of their lines", (line: string) => line.trimStart()],
    ["at the option's own level", (line: string) => line.replace(/^ {6}(?! )/, "    ")],
  ])("gives lines written %s the same place, and a second format changes nothing", (_, written) => {
    const once = formatSource(FORMATTED.split("\n").map(written).join("\n"));
    expect(formatSource(once)).toBe(once);
    const placed = (text: string) => text.slice(0, text.indexOf("    match 1"));
    expect(placed(once)).toBe(placed(FORMATTED));
  });

  test("leaves the next option at its level under a label with no text", () => {
    const source = lines("scene start", "  choose", "    * label sore", "    * Other", "    * label last", "  end", "end");
    expect(formatSource(source)).toBe(source);
  });

  test("keeps a declaration in a named option at the level of the option's lines", () => {
    const source = lines(
      "scene start",
      "  choose",
      "    * label sore",
      "      Go",
      "      define d {",
      "        a = 1",
      "      }",
      "      After.",
      "    * label lock",
      "      local function f()",
      "        return 7",
      "      end",
      "      After.",
      "  end",
      "end",
    );
    expect(formatSource(source)).toBe(source);
    expect(formatSource(source.replace(/^ +/gm, ""))).toBe(source);
  });
});
