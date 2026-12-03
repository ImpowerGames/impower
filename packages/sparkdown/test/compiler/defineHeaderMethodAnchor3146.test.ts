import { describe, expect, test } from "vitest";
import { errors, methodReadings } from "./defineReadings";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";

const STORY = "scene start\n  Hello.\nend\n";

const UNFINISHED_HEADERS = [
  "define X as true with f() return 1 end end\n",
  "define X as nil with f() return 1 end end\n",
  "define X as Y --[[c]] with f() return 1 end end\n",
  "define X --[[c]] as Y with f() return 1 end end\n",
  "define X as --[[c]] Y with f() return 1 end end\n",
];

const FINISHED_HEADERS: [text: string, readings: string[]][] = [
  ["define X as Y with f() return 1 end end\n", ["f:method"]],
  ["define X with f() return 1 end end\n", ["f:method"]],
  ["define X as Y with --[[c]] f() return 1 end end\n", ["f:method"]],
  ["define X as Y with --[[a]] --[==[b]==] f() return 1 end end\n", ["f:method"]],
  ["define X with --[====[a]b]====] f() return 1 end end\n", ["f:method"]],
  ["define X as Y with --[=====[a]====]b]=====] f() return 1 end end\n", ["f:method"]],
  ["define X typewriter with --[[c]] f() return 1 end end\n", ["f:method"]],
  ["if c then define X with f() return 1 end end end\n", ["f:method"]],
  ["define X as Y with --[[c]]  f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X with --[[a]] --[==[b]==]   f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X typewriter with --[[c]]  f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X with  f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X with f()\nreturn 1\n  end\nend\n", ["f:method"]],
  ["define X with --[[c]]  f()\nreturn 1\n  end\nend\n", ["f:method"]],
  ["define X as Y with   f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X as Y with --[=====[ note ]====] fake() ]=====] f() return 2 end end\n", ["f:method"]],
  ["define X typewriter with --[=====[ note ]====] fake() return 1 end ]=====] f() return 2 end end\n", ["f:method"]],
];

const MULTILINE_AFTER_COMMENT = "define X as Y with --[[c]]  f()\n  return 1\n  end\nend\n";

function methodSpans(text: string): string[] {
  const spans: string[] = [];
  const cursor = parseSource(text).topNode.cursor();
  do {
    if (cursor.name === "LuauMethodDefinition") spans.push(text.slice(cursor.from, cursor.to));
  } while (cursor.next());
  return spans;
}

describe("a method on a define's header line opens only where the define's begin stopped (I-3146)", () => {
  for (const define of UNFINISHED_HEADERS) {
    const text = `${define}${STORY}`;
    test(`${JSON.stringify(define)}: a header the begin did not finish opens no method`, () => {
      expect(methodSpans(text), stripAnsi(dumpTree(text))).toEqual([]);
    });
    test(`${JSON.stringify(define)}: engines agree`, async () => {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
    });
  }
  for (const [define, readings] of FINISHED_HEADERS) {
    const text = `${define}${STORY}`;
    test(`${JSON.stringify(define)}: the method reading`, () => {
      expect(methodReadings(text), stripAnsi(dumpTree(text))).toEqual(readings);
    });
    test(`${JSON.stringify(define)}: engines agree`, async () => {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
    });
  }
  test("a method body on the lines after a comment that follows `with` stays the method's", () => {
    const text = `define Y with\nend\n${MULTILINE_AFTER_COMMENT}${STORY}`;
    expect(methodSpans(text), stripAnsi(dumpTree(text))).toEqual(["  f()\n  return 1\n  end"]);
    expect(errors(text), stripAnsi(dumpTree(text))).toEqual([]);
  });
  test("a method body written at the line's start after a header-line method stays the method's", () => {
    for (const define of ["define X with f()\nreturn 1\n  end\nend\n", "define X with --[[c]]  f()\nreturn 1\n  end\nend\n"]) {
      const text = `${define}${STORY}`;
      expect(methodSpans(text), stripAnsi(dumpTree(text))).toHaveLength(1);
      expect(methodSpans(text)[0], define).toContain("return 1");
      expect(errors(text), stripAnsi(dumpTree(text))).toEqual([]);
    }
  });
});
