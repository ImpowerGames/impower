import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

const MISPLACED = (keyword: string) =>
  coded("declaration-inside-body", { body: "function", declaration: keyword });

const KINDS = [
  {
    keyword: "animation",
    lines: ["define animation.wobble {", "  duration = 7", "}"],
    sibling: "define animation.still {\n  duration = 1\n}",
    path: "animation.wobble",
    value: "animation.wobble.duration",
  },
  {
    keyword: "theme",
    lines: ["define theme.dusk {", "  g = 7", "}"],
    sibling: "define theme.dawn {\n  g = 1\n}",
    path: "theme.dusk",
    value: "theme.dusk.g",
  },
] as const;

const indent = (lines: readonly string[], n: number) =>
  lines.map((line) => " ".repeat(n) + line).join("\n");

const SHAPES: Record<string, { source: (decl: readonly string[]) => string; call: string }> = {
  "a function's body": {
    source: (decl) => `function f()\n${indent(decl, 2)}\n  return 0\nend`,
    call: "f()",
  },
  "a nested local function's body": {
    source: (decl) => `function f()\n  local function h()\n${indent(decl, 4)}\n    return 0\n  end\n  return h()\nend`,
    call: "f()",
  },
  "a function value's body": {
    source: (decl) => `function f()\n  local h = function()\n${indent(decl, 4)}\n    return 0\n  end\n  return h()\nend`,
    call: "f()",
  },
  "an if block in a function": {
    source: (decl) => `function f()\n  if true then\n${indent(decl, 4)}\n  end\n  return 0\nend`,
    call: "f()",
  },
  "a define's `function` method": {
    source: (decl) => `define thing {\n  function go()\n${indent(decl, 4)}\n    return 0\n  end\n}`,
    call: "thing:go()",
  },
  "a define's method": {
    source: (decl) => `define thing {\n  go()\n${indent(decl, 4)}\n    return 0\n  end\n}`,
    call: "thing:go()",
  },
};

describe("an animation or theme written inside a function (I-1405)", () => {
  for (const kind of KINDS) {
    for (const [where, shape] of Object.entries(SHAPES)) {
      test(`\`${kind.keyword}\` in ${where} is not registered when it runs`, (context) => {
        const ctx = makeRuntimeStoryFromSource(
          `${kind.sibling}\n${shape.source(kind.lines)}\nscene start\n  Go {${shape.call}}. Registered {${kind.path} ~= nil}.\nend\n`, context,
        );
        const text = ctx.story.Continue();
        expect([...ctx.errorMessages]).toEqual([MISPLACED(kind.keyword)]);
        expect(text).toBe("Go 0. Registered false.\n");
      });
    }

    test(`\`${kind.keyword}\` at the top level is registered when the story runs`, (context) => {
      const ctx = makeRuntimeStoryFromSource(
        `${kind.lines.join("\n")}\nfunction f()\n  return 0\nend\nscene start\n  Go {f()}. Registered {${kind.value}}.\nend\n`, context,
      );
      const text = ctx.story.Continue();
      expect([...ctx.errorMessages]).toEqual([]);
      expect(text).toBe("Go 0. Registered 7.\n");
    });
  }
});

describe("an animation or theme written inside a define or a story block (I-1530)", () => {
  const positions = {
    "a define": {
      source: (decl: readonly string[]) => `define thing {\n${indent(decl, 2)}\n}`,
      refused: (declaration: string) => coded("declaration-inside-body", { declaration, body: "define" }),
    },
    "an if block": {
      source: (decl: readonly string[]) => `if true then\n${indent(decl, 2)}\nend`,
      refused: (declaration: string) => coded("declaration-inside-if-block", { declaration, block: "if" }),
    },
  };
  for (const kind of KINDS) {
    for (const [position, { source, refused }] of Object.entries(positions)) {
      test(`\`${kind.keyword}\` inside ${position} is not registered when it runs`, (context) => {
        const ctx = makeRuntimeStoryFromSource(
          `${kind.sibling}\n${source(kind.lines)}\nscene start\n  Registered {${kind.path} ~= nil}.\nend\n`, context,
        );
        const text = ctx.story.Continue();
        expect(ctx.errorMessages.filter((message) => message.startsWith("declaration-inside-"))).toEqual([refused(kind.keyword)]);
        expect(text).toBe("Registered false.\n");
      });
    }
  }
});
