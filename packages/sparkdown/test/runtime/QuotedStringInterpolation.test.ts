import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function run(context: RecordingContext, literal: string): { out: string; errors: string[] } {
  const src =
    `store who = "world"\nstore n = 2\n` +
    `scene start\n  {${literal}}\nend\n`;
  const ctx = makeRuntimeStoryFromSource(src, context);
  let out = "";
  while (ctx.story.canContinue) out += ctx.story.Continue() ?? "";
  return { out: out.trim(), errors: ctx.errorMessages };
}

describe("double-quoted strings interpolate", () => {
  test.for([
    ["`hi {who}`", "hi world"],
    ['"hi {who}"', "hi world"],
    ['"n+1 = {n + 1}"', "n+1 = 3"],
    ['"{who} x{n}"', "world x2"],
    ['"hi world"', "hi world"],
  ] as const)("%s -> %s", ([literal, want], context) => {
    const r = run(context, literal);
    expect(r.errors).toEqual([]);
    expect(r.out).toBe(want);
  });

  test("`\\{` opts out", (context) => {
    const r = run(context, '"a \\{literal} brace"');
    expect(r.errors).toEqual([]);
    expect(r.out).toBe("a {literal} brace");
  });
});

describe("single-quoted and `[[...]]` stay literal", () => {
  test.for([
    ["'hi {who}'", "hi {who}"],
    ["'return {'", "return {"],
    ["'{x {y} z}'", "{x {y} z}"],
    ["'local aaa={bbb={ddd=next}}'", "local aaa={bbb={ddd=next}}"],
    ["[[a {raw} brace]]", "a {raw} brace"],
  ] as const)("%s -> %s", ([literal, want], context) => {
    const r = run(context, literal);
    expect(r.errors).toEqual([]);
    expect(r.out).toBe(want);
  });
});
