import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const text = (...lines: string[]) => lines.join("\n") + "\n";

const flat = (source: string) => source.replace(/^[ ]+/gm, "");

const expectFormat = (source: string) => {
  expect(formatSource(source)).toBe(source);
  expect(formatSource(flat(source))).toBe(source);
};

describe("formatting a menu whose blocks hold options", () => {
  test("puts an `if` that holds options at the level of the options around it", () => {
    expectFormat(
      text(
        "choose",
        "  * Stay at the inn",
        "  if gold > 5 then",
        "    * Buy a horse",
        "  end",
        "  * Leave",
        "end",
      ),
    );
  });

  test("puts a `cycle` that holds options at the level of the options around it", () => {
    expectFormat(
      text(
        "choose",
        "  * Stay at the inn",
        "  cycle",
        "    | * Buy a horse",
        "      It neighs.",
        "    | * Buy a mule",
        "  end",
        "  * Leave",
        "end",
      ),
    );
  });

  test.each(["", "  * Stay\n    You stay.\n"])(
    "puts an `elseif` and an `else` at the level of their `if` after %j",
    (before) => {
      expectFormat(
        `choose\n${before}${text(
          "  if gold > 5 then",
          "    * Buy a horse",
          "      It neighs.",
          "    * Buy a cart",
          "      It creaks.",
          "  elseif gold > 2 then",
          "    * Buy a mule",
          "      It brays.",
          "  else",
          "    You can't pay.",
          "    * Beg",
          "      They laugh.",
          "  end",
          "  The bell rings.",
          "  * Leave",
          "    You leave.",
          "end",
        )}`,
      );
    },
  );

  test.each(["queue", "cycle", "chain", "shuffle"])("puts every `|` of a `%s` at one level", (keyword) => {
    expectFormat(
      text(
        "choose",
        "  * Stay",
        "    You stay.",
        `  ${keyword}`,
        "    | * Buy a horse",
        "      It neighs.",
        "    | * Buy a mule",
        "      It brays.",
        "  end",
        "  * Leave",
        "end",
      ),
    );
  });

  test("keeps a block without options and a menu of its own in the body of the option above", () => {
    expectFormat(
      text(
        "choose",
        "  * Stay",
        "    if gold > 5 then",
        "      You pay.",
        "    else",
        "      You sleep outside.",
        "    end",
        "    choose",
        "      * Sleep",
        "      if gold > 5 then",
        "        * Eat",
        "      end",
        "    end",
        "  * Leave",
        "end",
      ),
    );
  });
});
