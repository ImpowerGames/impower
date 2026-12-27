import { describe, expect, test } from "vitest";
import { errors, expectIncrementalEqualsCold, methodReadings } from "./defineReadings";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const STORY = "scene start\n  Hello.\nend\n";

const METHODS: [what: string, body: string, readings: string[]][] = [
  ["left of its name", "    f()\n      return 1\n  end\n", ["f:method"]],
  ["at the start of the line", "    f()\n      return 1\nend\n", ["f:method"]],
  ["after a block of its own", "    f(a)\n      if a then\n        return 1\n      end\n  end\n", ["f:method"]],
  ["before the next method", "    f()\n      return 1\n  end\n    g()\n      return 2\n  end\n", ["f:method", "g:method"]],
  ["before a field", "    f()\n      return 1\n  end\n    y = 2\n", ["f:method"]],
  ["after parameters over two lines", "    f(a,\n      b)\n      return a\n  end\n", ["f:method"]],
];

describe("a define's method takes its own `end` wherever it stands (I-4058)", () => {
  for (const [what, body, readings] of METHODS) {
    const text = `define X {\n${body}}\n${STORY}`;
    test(`${what}: no error`, () => {
      expect(errors(text)).toEqual([]);
    });
    test(`${what}: the methods read`, () => {
      expect(methodReadings(text)).toEqual(readings);
    });
    test(`${what}: engines agree`, async () => {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
    });
    test(`${what}: an incremental compile reports what a cold one does`, () => {
      expectIncrementalEqualsCold(text);
    });
  }
});
