import { describe, expect, test } from "vitest";
import { editAndReparse } from "./incremental";

const ABOVE = "Before the block, the street lies empty.\n".repeat(5);

const BODY = Array.from({ length: 40 }, (_, i) => `  Story line ${i} goes on.\n`);

const BLOCKS = ["scene start", "branch aside", "if ready then"].map((header) => [header, `${ABOVE}${header}\n${BODY.join("")}end\n`] as const);

describe("a character typed in a block starts the parse again one line above it", () => {
  test.each(BLOCKS)("on every line of `%s`", (_header, text) => {
    const linesAbove = BODY.slice(1).map((line) => {
      const start = text.indexOf(line);
      const at = start + line.length - 1;
      const { reparsed, identical, diff } = editAndReparse(text, { from: at, to: at, insert: "x" });
      expect(identical, diff).toBe(true);
      return text.slice(reparsed!.from, start).split("\n").length - 1;
    });
    expect(linesAbove).toEqual(linesAbove.map(() => 1));
  });
});
