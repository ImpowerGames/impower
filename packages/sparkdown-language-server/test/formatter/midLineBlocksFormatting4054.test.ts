import {
  AFTER_CUE_WITHOUT_BLOCK,
  AFTER_EMPTY_BLOCK,
  AFTER_LABEL,
  AFTER_OPENING_BLOCK,
  AFTER_OTHER_TEXT,
  INSIDE_OPENING_BLOCK,
  LEVELS,
  type BlockScript,
} from "@impower/sparkdown/test/runtime/midLineBlockScripts";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const expectFormat = ({ written, formatted }: BlockScript) => {
  for (const to of LEVELS) {
    const options = { tabSize: to.unit === "\t" ? 4 : to.unit.length, insertSpaces: to.unit !== "\t" };
    const result = formatted(to);
    expect(formatSource(result, options)).toBe(result);
    for (const from of LEVELS) {
      for (const source of [formatted, ...Object.values(written)].map((write) => write(from))) {
        expect(formatSource(source, options), source).toBe(result);
      }
    }
  }
};

describe("formatting the lines after a block that opens after other text on its line", () => {
  test.each([...AFTER_OPENING_BLOCK, ...AFTER_CUE_WITHOUT_BLOCK])("puts $name one level deeper than the `|`", expectFormat);

  test.each(AFTER_OTHER_TEXT)("puts the lines of $name where they belong", expectFormat);

  test.each(AFTER_EMPTY_BLOCK)("keeps the line after $name outside its block", expectFormat);

  test.each(AFTER_LABEL)("keeps the lines after $name at its level", expectFormat);

  test.each(INSIDE_OPENING_BLOCK)("keeps $name where it stands", expectFormat);
});
