import { describe, expect, it } from "vitest";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { MAIN_URI, programCompiler } from "./programHarness";

const compiled = (source: string) =>
  programCompiler({ [MAIN_URI]: source }, { seedBuiltinsIntoStory: true });

const rootOf = (source: string): ProgramRoot => compiled(source).compile().program.chunks!;

const linesShown = (root: ProgramRoot, source: string) =>
  source
    .trimEnd()
    .split("\n")
    .map((_, line) =>
      (["first", "last"] as const).map((beat) => {
        const address = root.addressAt(MAIN_URI, line, { beat });
        return address === undefined ? undefined : root.locationOf(address)?.startLine;
      }),
    );

const both = (...lines: (number | undefined)[]) => lines.map((line) => [line, line]);

const named = (source: string) =>
  `function one() return 1 end\n${source.replaceAll("(function() return 1 end)()", "one()")}`;

const SHAPES: [string, string][] = [
  ["a story line", `scene start
  First.
  Closure {(function() return 1 end)()}.
  Last.
end
`],
  ["the only line of a scene", `scene start
  Closure {(function() return 1 end)()}.
end
`],
  ["two closures on one line", `scene start
  Closure {(function() return 1 end)()} and {(function() return 1 end)()}.
  Last.
end
`],
  ["a dialogue block", `scene start
  BOB:
    One {(function() return 1 end)()}.
    Two {(function() return 1 end)()} and {(function() return 1 end)()}.
    Three.
  Last.
end
`],
  ["dialogue boxes", `scene start
  BOB:
    One. >
    Two {(function() return 1 end)()}. >
    Three.
  Last.
end
`],
  ["a condition and the line it holds", `scene start
  if (function() return 1 end)() == 1 then
    Inside {(function() return 1 end)()}.
  end
  Last.
end
`],
  ["an argument on its own line", `scene start
  & x = math.max(
    (function() return 1 end)(),
    2
  )
  Last.
end
`],
  ["a menu", `scene start
  choose
    Which {(function() return 1 end)()}?
    * Opt {(function() return 1 end)()}
      Chosen {(function() return 1 end)()}.
    * Other
      No.
  end
  Last.
end
`],
];

describe("the address of a line that holds a whole closure (I-4284)", () => {
  it.each(SHAPES)("is the one a named function gives: %s", (_, source) => {
    const shown = linesShown(rootOf(source), source);
    const control = named(source);
    const expected = linesShown(rootOf(control), control)
      .slice(1)
      .map((beats) => beats.map((line) => (line === undefined ? undefined : line - 1)));
    expect(shown).toEqual(expected);
  });

  it("is the line's own", () => {
    const source = SHAPES[0]![1];
    expect(linesShown(rootOf(source), source)).toEqual(both(1, 1, 2, 3, undefined));
  });

  it("is the assignment's own, and a line of a longer function still has none", () => {
    const source = `scene start
  & f = function() return 7 end
  & g = function()
    return 7
  end
  & h = function() local a = 1
    return a end
  & k = function()
    local z = function() return 1 end
    return z() end
  Last {f()}.
end
`;
    expect(linesShown(rootOf(source), source)).toEqual(
      both(1, 1, 2, 5, 5, 5, 7, 7, 10, 10, 10, undefined),
    );
  });

  it.each([
    ["a dialogue block", SHAPES[3]![1]],
    ["an argument on its own line", SHAPES[6]![1]],
    ["an assignment", `scene start
  & f = function() return 1 end
  Last {f()}.
end
`],
  ])("follows an edit that opens a function over two lines and closes it again: %s", (_, whole) => {
    const open = whole.replace("return 1 end", "return 1\n    end");
    const c = compiled(whole);
    c.compile();
    [open, whole].forEach((text, i) => {
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version: i + 2 },
        contentChanges: [{ text }],
      });
      expect(linesShown(c.compile().program.chunks!, text)).toEqual(
        linesShown(rootOf(text), text),
      );
    });
  });
});
