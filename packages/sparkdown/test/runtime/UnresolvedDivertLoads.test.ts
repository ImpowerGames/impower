import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const tunnelScene = `scene t
  X
  ->->
end
`;

describe("a program with an unresolved divert target", () => {
  test.for([
    ["a mid-line tunnel chain in dialogue", "HERO: Hi -> t -> there."],
    ["a mid-line tunnel chain in plain text", "Hi -> t -> there."],
    ["a standalone divert", "-> there"],
  ])("loads when the target is %s", ([_, line], context) => {
    const source = `scene start\n  ${line}\n  done\nend\n${tunnelScene}`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual(["target not found: `-> there`"]);
    expect(ctx.story).toBeDefined();
  });

  test("loads when the tunnel itself is unresolved", (context) => {
    const source = `scene start\n  HERO: Hi -> nope -> there.\n  done\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([
      "target not found: `-> nope`",
      "target not found: `-> there`",
    ]);
    expect(ctx.story).toBeDefined();
  });

  test("runs the content that does not reach the unresolved divert", (context) => {
    const source = `scene start
  Before
  if false then
    -> there
  end
  After
  done
end
`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual(["target not found: `-> there`"]);
    expect(ctx.story.ContinueMaximally()).toBe("Before\nAfter\n");
  });

  test("reports a story error when it reaches the unresolved divert", (context) => {
    const source = `scene start\n  Before\n  -> there\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual(["target not found: `-> there`"]);
    expect(() => ctx.story.ContinueMaximally()).toThrow("Divert target not found.");
  });
});
