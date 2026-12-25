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
        "        It neighs.",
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
        "        It neighs.",
        "    | * Buy a mule",
        "        It brays.",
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

const ALTERNATORS: [head: string, bars: [string, string, string]][] = [
  ...["queue", "cycle", "chain", "shuffle"].map(
    (keyword): [string, [string, string, string]] => [keyword, ["| ", "| ", "| "]],
  ),
  ["match who", ['| "a" => ', '| "b" => ', '| "c" => ']],
  ["plural count", ["| zero => ", "| one => ", "| other => "]],
];

describe("formatting the lines of an alternator's arm", () => {
  test("leaves an arm with a second option as the guide writes it", () => {
    expectFormat(
      text(
        "choose",
        "  * Stay at the inn",
        "    You stay.",
        "  cycle",
        "    | * Buy a horse",
        "        It neighs.",
        "      * Buy a saddle",
        "    | * Buy a mule",
        "  end",
        "end",
      ),
    );
  });

  test("puts a block that opens on the `|` line one level deeper than the `|`, with its `end`", () => {
    expectFormat(
      text(
        "scene s",
        "  cycle",
        "    | queue",
        "        | In A.",
        "        | In B.",
        "      end",
        "    | Out.",
        "  end",
        "end",
      ),
    );
  });

  test.each(ALTERNATORS)("puts the options of an arm of `%s` one level deeper than its `|`", (head, [a, b]) => {
    expectFormat(
      text(
        "choose",
        "  * Stay",
        "    You stay.",
        `  ${head}`,
        `    ${a}* Buy a horse`,
        "        It neighs.",
        "      * Buy a saddle",
        "        It creaks.",
        "      if gold > 5 then",
        "        * Buy a cart",
        "          It rolls.",
        "      elseif gold > 2 then",
        "        * Buy a wheel",
        "      else",
        "        * Buy nothing",
        "      end",
        `    ${b}* Buy a mule`,
        "        It brays.",
        "  end",
        "  * Leave",
        "    You leave.",
        "end",
      ),
    );
  });

  test.each(ALTERNATORS)("puts the text, statements and blocks of an arm of `%s` one level deeper than its `|`", (head, [a, b, c]) => {
    expectFormat(
      text(
        "scene s",
        `  ${head}`,
        `    ${a}One.`,
        "      Two.",
        "      & x = 1",
        "      if x > 0 then",
        "        Three.",
        "      else",
        "        Four.",
        "      end",
        "      choose",
        "        * Go",
        "          You go.",
        "      end",
        `    ${b}queue`,
        "        | In A.",
        "          Still in A.",
        "        | In B.",
        "      end",
        `    ${c}if x > 0 then`,
        "        Five.",
        "      end",
        "      Six.",
        "  end",
        "end",
      ),
    );
  });

  test.each(ALTERNATORS)("puts the statements of an arm of `%s` in a function one level deeper than its `|`", (head, [a, b]) => {
    expectFormat(
      text(
        "function f(who, count)",
        `  ${head}`,
        `    ${a}print(1)`,
        "      print(2)",
        `    ${b}if count > 0 then`,
        "        print(3)",
        "      end",
        "      print(4)",
        "  end",
        "end",
      ),
    );
  });

  test.each(ALTERNATORS)("puts the lines under a cue in an arm of `%s` two levels deeper than its `|`", (head, [a, b]) => {
    const scene = (under: string) =>
      text(
        "scene s",
        `  ${head}`,
        `    ${a}One.`,
        "      GUIDE:",
        `${under}Hello.`,
        `${under}Goodbye.`,
        `    ${b}Two.`,
        "  end",
        "end",
      );
    const formatted = scene("        ");
    expect(formatSource(formatted)).toBe(formatted);
    expect(formatSource(scene("              "))).toBe(formatted);
  });

  test("counts levels, not columns, where a level is four spaces", () => {
    const formatted = text(
      "choose",
      "    * Stay",
      "    match who",
      '        | "a" => * Buy a horse',
      "                It neighs.",
      "            * Buy a saddle",
      '        | "b" => * Buy a mule',
      "    end",
      "end",
    );
    expect(formatSource(formatted, { tabSize: 4 })).toBe(formatted);
    expect(formatSource(flat(formatted), { tabSize: 4 })).toBe(formatted);
  });

  test("leaves a note above the first `|` at the level of the `|`", () => {
    expectFormat(
      text(
        "scene s",
        "  cycle",
        "    -- Said once each.",
        "    | One.",
        "      -- And then:",
        "      Two.",
        "    | Three.",
        "  end",
        "end",
      ),
    );
  });
});
