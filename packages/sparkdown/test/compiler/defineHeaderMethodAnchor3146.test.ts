import { describe, expect, test } from "vitest";
import { errors, methodReadings } from "./defineReadings";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";

const STORY = "scene start\n  Hello.\nend\n";

const HEADERS: [text: string, readings: string[]][] = [
  ["define Y.X { f() return 1 end }\n", ["f:method"]],
  ["define X { f() return 1 end }\n", ["f:method"]],
  ["define Y.X { --[[c]] f() return 1 end }\n", ["f:method"]],
  ["define Y.X { --[[a]] --[==[b]==] f() return 1 end }\n", ["f:method"]],
  ["define X { --[====[a]b]====] f() return 1 end }\n", ["f:method"]],
  ["define Y.X { --[=====[a]====]b]=====] f() return 1 end }\n", ["f:method"]],
  ["define typewriter.X { --[[c]] f() return 1 end }\n", ["f:method"]],
  ["if c then\n  define X { f() return 1 end }\nend\n", ["f:method"]],
  ["define Y.X { --[[c]]  f()\n  return 1\n  end\n}\n", ["f:method"]],
  ["define X { --[[a]] --[==[b]==]   f()\n  return 1\n  end\n}\n", ["f:method"]],
  ["define X { f()\nreturn 1\n  end\n}\n", ["f:method"]],
  ["define Y.X {   f()\n  return 1\n  end\n}\n", ["f:method"]],
  ["define X {   f()\n return 1\n  end\n}\n", ["f:method"]],
  ["function outer()\n  define Y.X { --[[c]]  f()\n    return 1\n    end\n  }\nend\n", ["f:method"]],
  ["if c then\n  define X { --[[c]] f()\n  return 1\n  end\n}\nend\n", ["f:method"]],
  ["define Y.X { --[=====[ note ]====] fake() ]=====] f() return 2 end }\n", ["f:method"]],
  ["define typewriter.X { --[=====[ note ]====] fake() return 1 end ]=====] f() return 2 end }\n", ["f:method"]],
];

const MULTILINE_AFTER_COMMENT = "define Y.X { --[[c]]  f()\n  return 1\n  end\n}\n";

function methodSpans(text: string): string[] {
  const spans: string[] = [];
  const cursor = parseSource(text).topNode.cursor();
  do {
    if (cursor.name === "LuauMethodDefinition") spans.push(text.slice(cursor.from, cursor.to));
  } while (cursor.next());
  return spans;
}

describe("a method on a define's header line opens only where the define's begin stopped (I-3146)", () => {
  for (const [define, readings] of HEADERS) {
    const text = `${define}${STORY}`;
    test(`${JSON.stringify(define)}: the method reading`, () => {
      expect(methodReadings(text), stripAnsi(dumpTree(text))).toEqual(readings);
    });
    test(`${JSON.stringify(define)}: engines agree`, async () => {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
    });
  }
  test("a method body on the lines after a comment that follows `{` stays the method's", () => {
    const text = `define Y {\n}\n${MULTILINE_AFTER_COMMENT}${STORY}`;
    expect(methodSpans(text), stripAnsi(dumpTree(text))).toEqual(["f()\n  return 1\n  end"]);
    expect(errors(text), stripAnsi(dumpTree(text))).toEqual([]);
  });
  test("a method body written at the line's start after a header-line method stays the method's", () => {
    for (const define of ["define X { f()\nreturn 1\n  end\n}\n"]) {
      const text = `${define}${STORY}`;
      expect(methodSpans(text), stripAnsi(dumpTree(text))).toHaveLength(1);
      expect(methodSpans(text)[0], define).toContain("return 1");
      expect(errors(text), stripAnsi(dumpTree(text))).toEqual([]);
    }
  });
});
