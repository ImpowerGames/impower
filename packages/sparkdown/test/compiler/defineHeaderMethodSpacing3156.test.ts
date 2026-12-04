import { describe, expect, test } from "vitest";
import { errors, methodReadings } from "./defineReadings";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { dumpTree, stripAnsi } from "./grammarSnapshot";

const STORY = "scene start\n  Hello.\nend\n";

const MISSING_AS = "0:7-0:19 This define header is missing `as` between `X` and `typewriter`: `define X as typewriter with`.";

const SPACINGS: [text: string, readings: string[], errors?: string[]][] = [
  ["define X with f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X with  f()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X with   f()\n return 1\n  end\nend\n", ["f:method"]],
  ["define X with --[[c]] f()\nreturn 1\n  end\nend\n", ["f:method"]],
  ["define X with\tf()\n  return 1\n  end\nend\n", ["f:method"]],
  ["define X typewriter with --[[c]]   f()\n return 1\n  end\nend\n", ["f:method"], [MISSING_AS]],
  ["define X with  f()\n  return 1\n  end\n  g()\n    return 2\n  end\nend\n", ["f:method", "g:method"]],
  ["function outer()\n  define X with   f()\n   return 1\n    end\n  end\nend\n", ["f:method"]],
];

const DEFINE_END_LEFT_OF_BODY: string[] = [
  "define X with f()\n  return 1\nend\n",
  "define X with   f()\n  return 1\nend\n",
  "define X with --[[c]] f()\n  return 1\nend\n",
];

const LEADING_COMMENT_PAIRS: [commented: string, plain: string][] = [
  ["define X with\n  --[[c]] f()\n  return 1\n  end\nend\n", "define X with\n  f()\n  return 1\n  end\nend\n"],
  ["define X with\n  --[[c]] f()\n    return 1\n  end\nend\n", "define X with\n  f()\n    return 1\n  end\nend\n"],
  ["define X with\n  --[[c]] f()\n    return 1\n  g()\n    return 2\n  end\nend\n", "define X with\n  f()\n    return 1\n  g()\n    return 2\n  end\nend\n"],
];

describe("the lines below a define header-line method read the same whatever the spacing before its name (I-3156)", () => {
  for (const [define, readings, expectedErrors = []] of SPACINGS) {
    const text = `${define}${STORY}`;
    test(`${JSON.stringify(define)}: the method keeps its body and its end`, () => {
      expect(methodReadings(text), stripAnsi(dumpTree(text))).toEqual(readings);
      expect(errors(text), stripAnsi(dumpTree(text))).toEqual(expectedErrors);
    });
    test(`${JSON.stringify(define)}: engines agree`, async () => {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
    });
  }
  test("an `end` at the header line's indentation is the define's, whatever the spacing", () => {
    const expected = errors(`${DEFINE_END_LEFT_OF_BODY[0]}${STORY}`);
    expect(expected).toHaveLength(1);
    expect(expected[0]).toContain("Expected 'end' (to close 'function' at line 1)");
    for (const define of DEFINE_END_LEFT_OF_BODY) {
      const text = `${define}${STORY}`;
      expect(methodReadings(text), define).toEqual(["f:method"]);
      expect(errors(text).map((e) => e.replace(/^\d+:\d+-/, "")), define).toEqual(expected.map((e) => e.replace(/^\d+:\d+-/, "")));
    }
  });
  for (const [commented, plain] of LEADING_COMMENT_PAIRS) {
    test(`${JSON.stringify(commented)}: a block comment before the name leaves the method's indentation that of its line`, () => {
      const text = `${commented}${STORY}`;
      expect(methodReadings(text), stripAnsi(dumpTree(text))).toEqual(methodReadings(`${plain}${STORY}`));
      expect(errors(text), stripAnsi(dumpTree(text))).toEqual(errors(`${plain}${STORY}`));
    });
    test(`${JSON.stringify(commented)}: engines agree`, async () => {
      const result = await compareEnginesFull(`${commented}${STORY}`);
      expect(result.divergences, formatDivergences(commented, result.divergences)).toEqual([]);
    });
  }
});
