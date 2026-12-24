import { expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const TYPED = 'define color.x {\n  value = "#aa3322"\n}\n';

test.for([
  ["store", 5],
  ["const", 7],
] as const)(
  "a typed define and a %s of its bare name each keep their own value, in either order",
  ([keyword, value], context) => {
    const variable = `${keyword} x = ${value}\n`;
    const scene = "scene start\n  x is {x}\n  color is {color.x.value}\n  fin\nend\n";
    for (const text of [`${TYPED}${variable}${scene}`, `${variable}${TYPED}${scene}`]) {
      const ctx = makeRuntimeStoryFromSource(text, context);
      expect(ctx.errorMessages).toEqual([]);
      expect(ctx.story.ContinueMaximally()).toBe(`x is ${value}\ncolor is #aa3322\n`);
    }
  },
);

test.for([
  [
    "branch",
    "scene start\n  -> x\n  branch x\n    Color {color.x.value}.\n    fin\n  end\nend\n",
    "Color #aa3322.\n",
  ],
  [
    "label",
    "store n = 0\nscene start\n  label x\n  At {n}.\n  & n = n + 1\n  if n < 2 then\n    -> x\n  end\n  fin\nend\n",
    "At 0.\nAt 1.\n",
  ],
] as const)("a divert reaches a %s of a typed define's bare name", ([, text, shown], context) => {
  const ctx = makeRuntimeStoryFromSource(`${TYPED}${text}`, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe(shown);
});
