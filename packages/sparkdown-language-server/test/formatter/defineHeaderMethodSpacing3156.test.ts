import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const STORY = "\nscene start\n  Hello.\nend\n";

describe("a multi-line method on a define's header line (I-3156)", () => {
  test("Format Document collapses the spacing before the name to one space and keeps the body the method's", () => {
    const expected = formatSource(`define X with f()\n  return 1\n  end\nend${STORY}`);
    expect(expected).toMatch(/^define X with f\(\)\n/);
    for (const spacing of ["  ", "   ", "\t"]) {
      for (const body of ["return 1", " return 1", "  return 1"]) {
        expect(formatSource(`define X with${spacing}f()\n${body}\n  end\nend${STORY}`), JSON.stringify([spacing, body])).toBe(expected);
      }
    }
  });
  test("Format Document leaves the define's `end` below a header-line call at the define's indentation", () => {
    for (const spacing of [" ", "   "]) {
      expect(formatSource(`define X with${spacing}print(1)\nend${STORY}`), JSON.stringify(spacing)).toMatch(/^define X with print\(1\)\nend\n/);
    }
  });
});
