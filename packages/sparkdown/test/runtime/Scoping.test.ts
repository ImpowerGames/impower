import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile, playPicking, runToEnd } from "./runtimeRecordingHarness";

describe("Scoping (luau block-scoped local)", () => {
  test("reassign-without-local mutates the outer binding", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "scoping",
      "reassign-without-local", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("99\n");
  });

  test("else-branch scope is isolated from outer", (context) => {
    const ctx = makeRuntimeStoryFromFile("scoping", "else-branch-isolated", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("2\n1\n");
  });

  test("local x in if-block shadows outer local x", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "scoping",
      "local-shadows-in-if-block", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("2\n1\n");
  });

  test("a local of an if that gates choices ends with the if", (context) => {
    const menus = [["A true", "B true", "Global"]];
    const shown = [
      "A true\nAfter false.\n",
      "B true\nIn B true.\nAfter false.\n",
      "In global false.\nAfter false.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("scoping", "gated-choice-local", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });

  test("a local of a do block before the choices ends with the block", (context) => {
    const menus = [["Pick global", "Other global"]];
    const shown = [
      "Body global.\nAfter global.\n",
      "After global.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("scoping", "preamble-do-local", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });

  test("a statement after a do block that offers a choice does not see the block's local", (context) => {
    const menus = [["Inner local", "Outer global"]];
    const shown = [
      "Inner local\nChose inner local.\nAfter global.\n",
      "Outer global\nAfter global.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("scoping", "preamble-do-statement-after", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["Pre global.\n", text], menus });
    });
  });
});
