import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

const lines = (...parts: string[]) => parts.join("\n") + "\n";

const play = (context: RecordingContext, source: string) => {
  const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
  return { output: runToEnd(story), errors: errorMessages, warnings: warningMessages };
};

const BLOCKS: [string, string][] = [
  ["queue", ""],
  ["cycle", ""],
  ["chain", ""],
  ["shuffle", ""],
  ["match(1)", "other => "],
  ["plural(5)", "other => "],
];

const inScene = (...body: string[]) => lines("store n = 0", "scene start", ...body.map((line) => `  ${line}`), "  Now {n}.", "end");
const inFunction = (...body: string[]) =>
  lines("store n = 0", "function f()", ...body.map((line) => `  ${line}`), "end", "scene start", "  & f()", "  Now {n}.", "end");

const PLACES: [string, (head: string, arm: string) => string, string, string][] = [
  ["on its own line in a scene", (head, arm) => inScene(head, `  | ${arm}`, "end"), "Now 1.\n", "Now 0.\n"],
  ["in a one-line set in an arm", (head, arm) => inScene("queue", `  | ${head} | ${arm} end`, "end"), "n = n + 1\nNow 0.\n", "Hello = world\nNow 0.\n"],
  ["in a set glued into a line", (head, arm) => inScene(`A .. ${head}|${arm} .. b.`), "A n = n + 1 b.\nNow 0.\n", "A Hello = world b.\nNow 0.\n"],
  ["in braces", (head, arm) => inScene(`A {${head} | ${arm} end}b.`), "A b.\nNow 1.\n", "A b.\nNow 0.\n"],
  ["on its own line in a function", (head, arm) => inFunction(head, `  | ${arm}`, "end"), "Now 1.\n", "Now 0.\n"],
  ["in a one-line set in a function", (head, arm) => inFunction(`${head} | ${arm} end`), "Now 1.\n", "Now 0.\n"],
];

const PLACED = PLACES.flatMap(([place, write, assigned, worded]) =>
  BLOCKS.map(([head, key]) => ({ head, key, place, write, assigned, worded })),
);

describe("an option written like an assignment is read as the same text is read in that place (I-1503)", () => {
  test.for(PLACED)("$head, $place", ({ head, key, write, assigned }, context) => {
    expect(play(context, write(head, `${key}n = n + 1`))).toEqual({ output: assigned, errors: [], warnings: [] });
  });

  test.for(PLACED)("$head, $place, words around an equals sign", ({ head, key, write, worded }, context) => {
    const { output, errors } = play(context, write(head, `${key}Hello = world`));
    expect({ output, errors }).toEqual({ output: worded, errors: [] });
  });

  test.for(BLOCKS)("%s, after an `&` on its own line", ([head, key], context) => {
    const { output, errors } = play(context, inScene(head, `  | ${key}& n = n + 1`, "end"));
    expect({ output, errors }).toEqual({ output: "Now 1.\n", errors: [] });
  });

  test.for(
    BLOCKS.flatMap(([head, key]) =>
      ["n = 1 | 2", "2 | n = 1", "n = 1"].flatMap((arms) =>
        ["local v = ", "return ", "return tostring("].map((before) => ({ head, key, arms, before })),
      ),
    ),
  )("$head | $arms, where the option has to give a value after `$before`", ({ head, key, arms, before }, context) => {
    const written = arms.split(" | ").map((arm, index) => (index === 0 ? key : key && "few => ") + arm).join(" | ");
    const { errors } = play(context, inFunction(`${before}${head} | ${written} end${before.endsWith("(") ? ")" : ""}`));
    expect(errors).toEqual(["Expected the end of the expression, got '='"]);
  });

  test.for(
    BLOCKS.flatMap(([head, key]) =>
      ["n = n + 1", "n += 1", "local k = 1 n = n + k", "n, m = n + 1, 1", "local k n = n + 1"].flatMap((arm) =>
        [
          ["in a function", (set: string) => inFunction(set), "Now 1.\n"] as const,
          ["in braces", (set: string) => inScene(`A {${set}}b.`), "A b.\nNow 1.\n"] as const,
          ["after an `&` in a scene", (set: string) => inScene(`& ${set}`), "Now 1.\n"] as const,
        ].map(([place, write, shown]) => ({ head, key, arm, place, write, shown })),
      ),
    ),
  )("$head runs one of two options written `$arm` on one line, $place", ({ head, key, arm, write, shown }, context) => {
    const set = `${head} | ${key}${arm} | ${key && "few => "}${arm} end`;
    const { output, errors } = play(context, "store m = 0\n" + write(set));
    expect({ output, errors }).toEqual({ output: shown, errors: [] });
  });

  test("a stray bar after an assignment outside a set is still Luau's error", (context) => {
    const { errors } = play(context, inFunction("n = 1 | 2"));
    expect(errors).toEqual(["Expected identifier when parsing expression, got '|'", "Expected identifier when parsing expression, got '2'"]);
  });
});

const quoted = (arm: string) => arm.replace(/ => (\w+)$/, ' => "$1"');
const SET_FORMS: [string, (keyword: string, arms: string[]) => string[], (text: string) => string][] = [
  ["over several lines", (keyword, arms) => ["scene start", `  ${keyword} n`, ...arms.map((arm) => `  | ${arm}`), "  end", "end"], (text) => `${text}\n`],
  ["on a single line in an arm", (keyword, arms) => ["scene start", "  queue", `    | ${keyword} n ${arms.map((arm) => `| ${arm}`).join(" ")} end`, "  end", "end"], (text) => `${text}\n`],
  ["glued into a line", (keyword, arms) => ["scene start", `  A .. ${keyword}(n)${arms.map((arm) => `|${arm}`).join("")} .. b.`, "end"], (text) => `A ${text} b.\n`],
  [
    "in braces",
    (keyword, arms) => ["scene start", `  A {${keyword} n ${arms.map((arm) => `| ${quoted(arm)}`).join(" ")} end} b.`, "end"],
    (text) => `A ${text} b.\n`,
  ],
  [
    "in a function",
    (keyword, arms) => ["function f()", `  return ${keyword} n ${arms.map((arm) => `| ${quoted(arm)}`).join(" ")} end`, "end", "scene start", "  A {f()} b.", "end"],
    (text) => `A ${text} b.\n`,
  ],
];

const KEYS: [string, string, string, string[], string][] = [
  ["a number", "match", "2", ["1 => one", "2 => two"], "two"],
  ["a number no option names", "match", "9", ["1 => one", "other => rest"], "rest"],
  ["a negative number", "match", "-1", ["1 => one", "-1 => minus"], "minus"],
  ["a number with a fraction", "match", "1.5", ["1 => one", "1.5 => half"], "half"],
  ["a hexadecimal number", "match", "16", ["1 => one", "0x10 => hex"], "hex"],
  ["double-quoted text", "match", '"front line"', ['"back line" => bow', '"front line" => shield'], "shield"],
  ["single-quoted text", "match", '"b"', ["'a' => one", "'b' => two"], "two"],
  ["quoted text holding a quote", "match", String.raw`"a\"b"`, [String.raw`"a" => part`, String.raw`"a\"b" => whole`], "whole"],
  ["quoted digits, which are no number", "match", '"1"', ["1 => number", '"1" => text'], "text"],
  ["the quoted word `other`", "match", '"x"', ['"other" => quoted', "x => word"], "word"],
  ["`true`", "match", "true", ["false => no", "true => yes"], "yes"],
  ["`false`", "match", "false", ["true => yes", "false => no"], "no"],
  ["a word", "match", '"b"', ["a => one", "b => two"], "two"],
  ["the counted number", "plural", "1", ["1 => exact", "one => category", "other => many"], "exact"],
  ["the counted number, written after its category", "plural", "1", ["one => category", "1 => exact", "other => many"], "exact"],
  ["a number other than the counted one", "plural", "5", ["1 => exact", "other => many"], "many"],
  ["a quoted category", "plural", "1", ['"other" => many', '"one" => single'], "single"],
];

const KEYED = KEYS.flatMap(([label, keyword, value, arms, chosen]) =>
  SET_FORMS.map(([form, write, shown]) => ({ label, keyword, value, arms, form, write, expected: shown(chosen) })),
);

describe("an option's name matches the value equal to it (I-3906)", () => {
  test.for(KEYED)("$keyword, $label, $form", ({ keyword, value, arms, write, expected }, context) => {
    const { output, errors } = play(context, lines(`store n = ${value}`, ...write(keyword, arms)));
    expect({ output, errors }).toEqual({ output: expected, errors: [] });
  });

  test.for(["1 == 1", "n == 1", "n==1", "n + 1 == 2", '"a" == "a"', "true == true"])(
    "%s at the start of an option is a comparison and no name",
    (comparison, context) => {
      const { output, errors } = play(context, lines("store n = 1", "scene start", `  A {plural(1) | ${comparison} end} b.`, "end"));
      expect({ output, errors }).toEqual({ output: "A true b.\n", errors: [] });
    },
  );

  test.for(["1 == 2", "n == 2"])("%s is an option's text in a set that holds text", (words, context) => {
    const { output, errors } = play(
      context,
      lines("store n = 1", "scene start", "  queue", `    | plural(1) | ${words} end`, "  end", `  A .. plural(1)|${words} .. b.`, "end"),
    );
    expect({ output, errors }).toEqual({ output: `${words}\nA ${words} b.\n`, errors: [] });
  });

  test("the value after `plural` is evaluated once", (context) => {
    const { output } = play(
      context,
      lines("store calls = 0", "function count()", "  calls = calls + 1", "  return 2", "end", "scene start", '  A {plural(count()) | 1 => "a" | 2 => "b" | other => "c" end} {calls}.', "end"),
    );
    expect(output).toBe("A b 1.\n");
  });
});
