import { expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

test("a script reads a property its type does not declare like any other, with or without `declare`", (context) => {
  const ctx = makeRuntimeStoryFromSource(
    [
      "define gadget {\n  power = 1\n}\n",
      "define gadget.phone {\n  powr = 7\n  declare range = 10\n  declare parts {\n    ...\n    screen = 2\n  }\n}\n",
      "scene start\n  {gadget.phone.power} {gadget.phone.powr} {gadget.phone.range} {gadget.phone.parts.screen}.\nend\n",
    ].join("\n"),
    context,
  );
  expect(ctx.story.Continue()).toBe("1 7 10 2.\n");
  expect([...ctx.errorMessages]).toEqual([]);
});
