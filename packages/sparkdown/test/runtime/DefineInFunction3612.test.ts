import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

const MISPLACED = (kind: string) => coded("declaration-inside-body", { body: "function", declaration: kind });

const KINDS = [
  {
    kind: "animation",
    lines: ["define animation.wobble {", "  duration = 7", "}"],
    sibling: "define animation.still {\n  duration = 1\n}",
    path: "animation.wobble",
  },
  {
    kind: "theme",
    lines: ["define theme.dusk {", "  g = 7", "}"],
    sibling: "define theme.dawn {\n  g = 1\n}",
    path: "theme.dusk",
  },
] as const;

describe("a config define written inside a function", () => {
  for (const { kind, lines, sibling, path } of KINDS) {
    test(`\`define ${kind}.NAME\` in a function body is reported and not registered`, (context) => {
      const body = lines.map((line) => `  ${line}`).join("\n");
      const ctx = makeRuntimeStoryFromSource(
        `${sibling}\nfunction f()\n${body}\n  return 0\nend\nscene start\n  Go {f()}. Registered {${path} ~= nil}.\nend\n`,
        context,
      );
      const text = ctx.story.Continue();
      expect([...ctx.errorMessages]).toEqual([MISPLACED(kind)]);
      expect(text).toBe("Go 0. Registered false.\n");
    });
  }

  test("a data define in a function body is not reported as a top-level declaration", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "define thing {\n  hp = 1\n}\nfunction f()\n  define thing.hero {\n    hp = 3\n  }\n  return 0\nend\nscene start\n  Go {f()}.\nend\n",
      context,
    );
    const text = ctx.story.Continue();
    expect([...ctx.errorMessages]).toEqual([]);
    expect(text).toBe("Go 0.\n");
  });
});
