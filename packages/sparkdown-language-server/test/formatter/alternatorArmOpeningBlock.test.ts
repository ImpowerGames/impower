import {
  AFTER_CUE_WITHOUT_BLOCK,
  AFTER_OPENING_BLOCK,
  LEVEL_COLUMNS,
  type ArmScript,
} from "@impower/sparkdown/test/runtime/armOpeningBlockScripts";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const expectFormat = ({ written, formatted }: ArmScript) => {
  for (const tabSize of LEVEL_COLUMNS) {
    const result = formatted(tabSize);
    for (const columns of LEVEL_COLUMNS) {
      expect(formatSource(written(columns), { tabSize })).toBe(result);
    }
    expect(formatSource(result, { tabSize })).toBe(result);
  }
};

describe("formatting an alternator arm's later lines", () => {
  test.each(AFTER_OPENING_BLOCK)("leaves $name at the level of the `|`, whose line opened the block", expectFormat);

  test.each(AFTER_CUE_WITHOUT_BLOCK)("puts $name one level deeper than the `|`, whose line opened no block", expectFormat);
});
