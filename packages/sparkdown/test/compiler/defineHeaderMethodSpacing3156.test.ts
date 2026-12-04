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
  ["function outer()\n\tdefine X with f()\n      return 1\n      end\n\tend\nend\n", ["f:method"]],
  ["function outer()\n\tdefine X with   f()\n      return 1\n      end\n\tend\nend\n", ["f:method"]],
  ["define X with print(1)\nend\n", ["print:call"]],
  ["define X with   print(1)\nend\n", ["print:call"]],
  ["function outer()\n  define X with --[[c]] print(1)\n  end\nend\n", ["print:call"]],
  ["function outer()\n  define X with   print(1)\n end\nend\n", ["print:call"]],
  ["function outer()\n  define X with print(1)\n end\nend\n", ["print:call"]],
  ["define X with\n  f()\n    return 1\n  --[=====[ a note ]====] g() ]=====]\n  end\nend\n", ["f:method"]],
];

const DEFINE_END_AT_HEADER: string[] = [
  "define X with f()\n  return 1\nend\n",
  "define X with   f()\n  return 1\nend\n",
  "define X with --[[c]] f()\n  return 1\nend\n",
  "function outer()\n  define X with f()\n    return 1\n  end\nend\n",
  "function outer()\n  define X with   f()\n    return 1\n  end\nend\n",
];

const DEFINE_END_LEFT_OF_HEADER: string[] = [
  "function outer()\n  define X with f()\n    return 1\nend\n",
  "function outer()\n  define X with   f()\n    return 1\nend\n",
  "function outer()\n  define X with --[[c]] f()\n    return 1\nend\n",
];

const LEADING_COMMENT_PAIRS: [commented: string, plain: string, readings: string[], errorCount: number][] = [
  ["define X with\n  --[[c]] f()\n  return 1\n  end\nend\n", "define X with\n  f()\n  return 1\n  end\nend\n", ["f:call"], 1],
  ["define X with\n  --[[c]] f()\n    return 1\n  end\nend\n", "define X with\n  f()\n    return 1\n  end\nend\n", ["f:method"], 0],
  ["define X with\n  --[[c]] f()\n    return 1\n  g()\n    return 2\n  end\nend\n", "define X with\n  f()\n    return 1\n  g()\n    return 2\n  end\nend\n", ["f:method", "g:method"], 1],
  ["define X with\n  print()\n  --[[c]] g()\n    return 2\n  end\nend\n", "define X with\n  print()\n  g()\n    return 2\n  end\nend\n", ["print:call", "g:method"], 0],
  ["define X with\n  f()\n    return 1\n  --[[c]] end\nend\n", "define X with\n  f()\n    return 1\n  end\nend\n", ["f:method"], 0],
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
  const withoutStartColumn = (list: string[]) => list.map((e) => e.replace(/^(\d+):\d+-/, "$1:"));
  for (const [name, sources] of [
    ["at the header line's indentation", DEFINE_END_AT_HEADER.slice(0, 3)],
    ["at an indented header line's indentation", DEFINE_END_AT_HEADER.slice(3)],
    ["left of the header line's indentation", DEFINE_END_LEFT_OF_HEADER],
  ] as const) {
    test(`an \`end\` ${name} is the define's, whatever the spacing`, () => {
      const expected = errors(`${sources[0]}${STORY}`);
      expect(expected.some((e) => e.includes("Expected 'end' (to close 'function' at line"))).toBe(true);
      for (const define of sources) {
        const text = `${define}${STORY}`;
        expect(methodReadings(text), define).toEqual(["f:method"]);
        expect(withoutStartColumn(errors(text)), define).toEqual(withoutStartColumn(expected));
      }
    });
  }
  for (const define of [...DEFINE_END_AT_HEADER, ...DEFINE_END_LEFT_OF_HEADER]) {
    test(`${JSON.stringify(define)}: engines agree`, async () => {
      const result = await compareEnginesFull(`${define}${STORY}`);
      expect(result.divergences, formatDivergences(define, result.divergences)).toEqual([]);
    });
  }
  for (const [commented, plain, readings, errorCount] of LEADING_COMMENT_PAIRS) {
    test(`${JSON.stringify(commented)}: a block comment before the name leaves the method's indentation that of its line`, () => {
      const text = `${commented}${STORY}`;
      expect(methodReadings(text), stripAnsi(dumpTree(text))).toEqual(readings);
      expect(methodReadings(`${plain}${STORY}`), plain).toEqual(readings);
      expect(errors(text), stripAnsi(dumpTree(text))).toHaveLength(errorCount);
      expect(withoutStartColumn(errors(text)), stripAnsi(dumpTree(text))).toEqual(withoutStartColumn(errors(`${plain}${STORY}`)));
    });
    test(`${JSON.stringify(commented)}: engines agree on it and on its uncommented twin`, async () => {
      for (const source of [commented, plain]) {
        const result = await compareEnginesFull(`${source}${STORY}`);
        expect(result.divergences, formatDivergences(source, result.divergences)).toEqual([]);
      }
    });
  }
});
