import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const storyOf = (body: string) => `scene start\n  Value {f()}.\n  done\nend\nfunction f()\n${body}end\n`;

const FORMS: [string, (indent: string) => string, string][] = [
  ["a local's function", (at) => `  local g\n${at}= function() return 5 end\n  return g()\n`, "Value 5.\n"],
  ["a reassigned function", (at) => `  local g = nil\n  g\n${at}= function() return 5 end\n  return g()\n`, "Value 5.\n"],
  ["a function in a table", (at) => `  local g\n${at}= { f = function() return 5 end }\n  return g.f()\n`, "Value 5.\n"],
  [
    "a function passed to a call",
    (at) => `  local ok, g\n${at}= pcall(function() return 5 end)\n  return if ok then g else 0\n`,
    "Value 5.\n",
  ],
  ["an attributed function", (at) => `  local g\n${at}= @native function() return 5 end\n  return g()\n`, "Value 5.\n"],
];

const TWINS = FORMS.flatMap(([name, body, shown]) => [
  [`${name}, in column 0`, storyOf(body("")), shown] as const,
  [`${name}, indented`, storyOf(body("  ")), shown] as const,
]);

describe("an assignment operator that begins a line gives its value (I-3813)", () => {
  test.for(TWINS)("%s", ([_name, source, shown], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(shown);
  });
});

describe("a compound operator that begins a line is reported and leaves its target as it was (I-3813)", () => {
  test.for([
    ["in column 0", ""],
    ["indented", "  "],
  ] as const)("%s", ([_name, at], context) => {
    const source = storyOf(`  local g = 2\n  g\n${at}+= 3\n  return g\n`);
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([
      "`+= 3` continues the line before it, which does not end in a value it can continue. Join it to the value it continues.",
      "Incomplete statement: expected assignment or a function call",
    ]);
    expect(story.ContinueMaximally()).toBe("Value 2.\n");
  });
});

describe("a scene line that begins with an operator after a declaration is text (I-3813)", () => {
  test.for([
    ["`=` in column 0", "= Hello there.", "= Hello there.\nAfter true.\n"],
    ["`=` indented", "  = Hello there.", "= Hello there.\nAfter true.\n"],
    ["`= function() ... end` in column 0", "= function() return 5 end", "= function() return 5 end\nAfter true.\n"],
  ] as const)("%s", ([_name, line, shown], context) => {
    const source = `scene start\n  & local g\n${line}\n  After {g == nil}.\n  done\nend\n`;
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(shown);
  });
});
