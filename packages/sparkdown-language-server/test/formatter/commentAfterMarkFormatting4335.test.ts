import {
  COMMENTS,
  KEYWORD_SCRIPTS,
  LINE_COMMENT,
  MARK_SCRIPTS,
} from "@impower/sparkdown/test/runtime/commentAfterMarkScripts";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const OPTIONS = { tabSize: 2, insertSpaces: true };

const indents = (source: string) =>
  source
    .split("\n")
    .filter((line) => /Hello|Last|Other/.test(line))
    .map((line) => /^ */.exec(line)![0].length);

const format = (source: string) => {
  const once = formatSource(source, OPTIONS);
  expect(formatSource(once, OPTIONS), source).toBe(once);
  return once;
};

describe("Format Document puts the lines under a commented mark or keyword where it puts them without the comment", () => {
  test.each(MARK_SCRIPTS)("$name", ({ written }) => {
    const plain = indents(format(written("")));
    for (const comment of COMMENTS) {
      expect(indents(format(written(comment))), written(comment)).toEqual(plain);
    }
  });

  test.each(KEYWORD_SCRIPTS)("$name", ({ written }) => {
    const result = format(written(LINE_COMMENT));
    expect(indents(result), result).toEqual(indents(format(written(""))));
    expect(result).toContain("// note");
  });
});
