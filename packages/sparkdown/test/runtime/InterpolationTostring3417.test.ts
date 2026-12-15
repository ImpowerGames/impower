import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const definitions = (value: string) => [
  'store plain = { name = "Ana" }',
  "",
  "function fn()",
  "  return 1",
  "end",
  "",
  "function mk()",
  '  return setmetatable({}, { __tostring = function() return "META" end })',
  "end",
  "",
  "function bad()",
  "  return setmetatable({}, { __tostring = function() return {} end })",
  "end",
  "",
  "function v()",
  `  return ${value}`,
  "end",
  "",
];

const story = (context: RecordingContext, value: string, body: readonly string[]) => {
  const ctx = makeRuntimeStoryFromSource(
    [...definitions(value), "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n"),
    context,
  );
  expect(ctx.errorMessages).toEqual([]);
  return ctx.story;
};

const played = (context: RecordingContext, value: string, ...body: string[]) => {
  const s = story(context, value, body);
  const lines: string[] = [];
  const tags: string[] = [];
  while (s.canContinue) {
    const line = s.Continue().replace(/\n$/, "");
    if (line) lines.push(line);
    tags.push(...(s.currentTags ?? []));
  }
  return { lines, tags, choices: s.currentChoices.map((choice) => choice.text) };
};

const VALUES = [
  ["nil", "nil"],
  ["a boolean", "true"],
  ["an integer", "10 // 2"],
  ["a fraction", "1 / 4"],
  ["a whole float", "10 / 2"],
  ["a large float", "1e300"],
  ["a string", '"s"'],
  ["a function", "fn"],
  ["a table with __tostring", "mk()"],
] as const;

const EXPECTED ="Want {tostring(v())}";

describe("an interpolated value is written as tostring writes it (I-3417)", () => {
  test.for(VALUES)("%s in a story line", ([_kind, value], context) => {
    const { lines } = played(context, value, EXPECTED, "Want {v()}");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(lines[0]);
  });

  test.for(VALUES)("%s in a choice", ([_kind, value], context) => {
    const { lines, choices } = played(context, value, EXPECTED, "choose", "  * Want {v()}", "end");
    expect(choices).toEqual([lines[0]]);
  });

  test.for(VALUES)("%s as an alternator arm's value", ([_kind, value], context) => {
    const { lines } = played(context, value, EXPECTED, 'Want {cycle | v() | "b" end}');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(lines[0]);
  });

  test.for(VALUES)("%s in a tag's call shorthand", ([_kind, value], context) => {
    const { lines, tags } = played(context, value, EXPECTED, "Hello # Want {{v}}");
    expect(tags).toEqual([lines[0]]);
  });

  test("a table with __tostring writes what the metamethod returns", (context) => {
    expect(played(context, "mk()", "Got {v()}.").lines).toEqual(["Got META."]);
  });

  test("a __tostring that returns a number writes the number in Luau's form", (context) => {
    const value = "setmetatable({}, { __tostring = function() return 10 / 2 end })";
    expect(played(context, value, "Got {v()} and {tostring(v())}.").lines).toEqual(["Got 5 and 5."]);
  });

  test("a plain table is its identity, as tostring writes it, in a line and a tag's variable", (context) => {
    const { lines, tags } = played(context, "plain", "Want {tostring(plain)}", "Want {plain}", "Hello # Want {plain}");
    expect(lines[0]).toMatch(/^Want table: 0x[0-9a-f]{8}$/);
    expect(lines.slice(0, 2)).toEqual([lines[0], lines[0]]);
    expect(tags).toEqual([lines[0]]);
  });

  test.for([
    ["a story line", ["Got {bad()}."]],
    ["a choice", ["choose", "  * Pick {bad()}", "end"]],
  ] as const)("a __tostring that returns no string raises in %s", ([_site, body], context) => {
    const s = story(context, "nil", body);
    const errors: string[] = [];
    s.onError = (message: string) => errors.push(message);
    while (s.canContinue) {
      s.Continue();
    }
    expect(errors.join("\n")).toContain("'__tostring' must return a string");
  });
});
