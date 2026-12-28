import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

const lines = (...parts: string[]) => parts.join("\n") + "\n";

const play = (context: RecordingContext, source: string) => {
  const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
  return { output: runToEnd(story), errors: errorMessages, warnings: warningMessages };
};

const shows = (output: string) => ({ output, errors: [], warnings: [] });

const inScene = (value: string, ...body: string[]) =>
  lines(`store v = ${value}`, "store n = 0", "scene start", ...body.map((line) => `  ${line}`), "end", "scene Next", "  Arrived.", "end");

const inFunction = (value: string, ...body: string[]) =>
  lines(`store v = ${value}`, "store n = 0", "function f()", ...body.map((line) => `  ${line}`), "end", "scene start", "  Got {f()}.", "end");

const inArm = (line: string) => ["queue", `  | ${line}`, "end"];

type Options = [string, string][];

const arms = (options: Options, quote = "") => options.map(([name, text]) => `| ${name} => ${quote}${text}${quote}`);

const FORMS: [string, (keyword: string, value: string, options: Options) => string, (text: string) => string][] = [
  ["over several lines", (keyword, value, options) => inScene(value, `${keyword} v`, ...arms(options).map((arm) => `  ${arm}`), "end"), (text) => `${text}\n`],
  ["on a single line in an arm", (keyword, value, options) => inScene(value, ...inArm(`${keyword} v ${arms(options).join(" ")} end`)), (text) => `${text}\n`],
  ["in braces", (keyword, value, options) => inScene(value, `Got {${keyword} v ${arms(options, '"').join(" ")} end}.`), (text) => `Got ${text}.\n`],
  [
    "in braces with no spaces",
    (keyword, value, options) => inScene(value, `Got {${keyword}(v)${options.map(([name, text]) => `|${name}=>"${text}"`).join("")}}.`),
    (text) => `Got ${text}.\n`,
  ],
  [
    "glued into a line",
    (keyword, value, options) => inScene(value, `Got .. ${keyword}(v)${options.map(([name, text]) => `|${name}=>${text}`).join("")} .. now.`),
    (text) => `Got ${text} now.\n`,
  ],
  ["as a function's value", (keyword, value, options) => inFunction(value, `return ${keyword} v ${arms(options, '"').join(" ")} end`), (text) => `Got ${text}.\n`],
  [
    "over several lines in a function",
    (keyword, value, options) =>
      inFunction(value, 'local r = ""', `${keyword} v`, ...arms(options.map(([name, text]) => [name, `r = "${text}"`])).map((arm) => `  ${arm}`), "end", "return r"),
    (text) => `Got ${text}.\n`,
  ],
  [
    "nested in an option",
    (keyword, value, options) => inScene(value, "match 1", `  | 1 => ${keyword} v ${arms(options).join(" ")} end`, "  | other => Outer.", "end"),
    (text) => `${text}\n`,
  ],
];

const VALUES: { keyword: string; value: string; options: Options; chosen: string }[] = [
  { keyword: "match", value: '"mage"', options: [["warrior", "Shield"], ["mage", "Staff"], ["other", "Hat"]], chosen: "Staff" },
  { keyword: "match", value: '"cook"', options: [["warrior", "Shield"], ["other", "Hat"]], chosen: "Hat" },
  { keyword: "match", value: "2", options: [["1", "One"], ["2", "Two"]], chosen: "Two" },
  { keyword: "match", value: "-1.5", options: [["1.5", "Up"], ["-1.5", "Down"]], chosen: "Down" },
  { keyword: "match", value: "true", options: [["false", "No"], ["true", "Yes"]], chosen: "Yes" },
  { keyword: "match", value: "false", options: [["true", "Yes"], ["false", "No"]], chosen: "No" },
  { keyword: "match", value: '"back line"', options: [['"front line"', "Shield"], ['"back line"', "Bow"]], chosen: "Bow" },
  { keyword: "match", value: '"back line"', options: [["'front line'", "Shield"], ["'back line'", "Bow"]], chosen: "Bow" },
  { keyword: "plural", value: "1", options: [["one", "An apple"], ["other", "Some apples"]], chosen: "An apple" },
  { keyword: "plural", value: "2", options: [["one", "An apple"], ["other", "Some apples"]], chosen: "Some apples" },
  { keyword: "plural", value: "0", options: [["0", "No apples"], ["one", "An apple"], ["other", "Some apples"]], chosen: "No apples" },
];

describe("`| name => content` chooses its option (I-3913)", () => {
  test.for(
    FORMS.flatMap(([form, write, shown]) =>
      VALUES.map(({ keyword, value, options, chosen }) => [
        `${keyword} on ${value} among ${options.map(([name]) => name).join(", ")}, ${form}`,
        write(keyword, value, options),
        shown(chosen),
      ] as const),
    ),
  )("%s", ([, source, output], context) => {
    expect(play(context, source)).toEqual(shows(output));
  });
});

describe("what follows `=>` is read as the same text anywhere else in that place (I-3913)", () => {
  test.for([
    ["a divert, over several lines", inScene('"a"', "match v", "  | a => -> Next", "  | other => -> start", "end"), "Arrived.\n"],
    ["a divert, on one line in an arm", inScene('"a"', ...inArm("match v | a => -> Next | other => -> start end")), "Arrived.\n"],
    ["a divert, in braces", inScene('"a"', 'Go {match v | a => -> Next | other => "on" end}'), "Go Arrived.\n"],
    ["a divert with no spaces", inScene('"a"', ...inArm("match v |a=>-> Next|other=>-> start end")), "Arrived.\n"],
    ["a plural's divert", inScene("1", ...inArm("plural(v) | one => -> Next | other => -> start end")), "Arrived.\n"],
    ["several lines under one name", inScene('"a"', "match v", "  | a =>", "    One.", "    Two.", "  | other => Three.", "end"), "One.\nTwo.\n"],
    ["an empty option", inScene('"a"', "match v", "  | a =>", "  | other => Three.", "end", "After."), "After.\n"],
    ["an assignment on a line of its own", inScene('"a"', "match v", "  | a => n = n + 1", "  | other => Three.", "end", "Now {n}."), "Now 1.\n"],
    ["an equals sign in text", inScene('"a"', ...inArm("match v | a => HP = 1 | other => HP = 2 end")), "HP = 1\n"],
    ["a plural's unnamed options with an equals sign", inScene("2", ...inArm("plural(v) | HP = 1 | HP = 2 end")), "HP = 2\n"],
    ["a plural's two unnamed options, for one", inScene("1", ...inArm("plural(v) | An apple. | Some apples. end")), "An apple.\n"],
    ["a plural's two unnamed options, for other", inScene("2", ...inArm("plural(v) | An apple. | Some apples. end")), "Some apples.\n"],
  ] as const)("%s", ([, source, output], context) => {
    expect(play(context, source)).toEqual(shows(output));
  });

  test("dialogue after a name", (context) => {
    const named = play(context, inScene('"a"', "match v", "  | a => MIRA: Hello.", "  | other => Three.", "end"));
    const plain = play(context, inScene('"a"', "MIRA: Hello."));
    expect(named).toEqual(plain);
    expect(named.output).toContain("Hello.");
  });
});
