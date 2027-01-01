import { describe, expect, test } from "vitest";
import { BLOCK_EDITS, IN_BLOCK_SOURCE, editMiddleBodyLine } from "./editCases";
import { editAndReparse } from "./incremental";

describe("incremental reuse — correctness", () => {
  for (const c of BLOCK_EDITS) {
    test(c.name, () => {
      const r = editAndReparse(c.source, c.edit(c.source));
      expect(
        r.identical,
        `incremental tree diverged from scratch for "${c.name}":\n${r.diff}`,
      ).toBe(true);
    });
  }
});

describe("incremental reuse — boundedness", () => {
  test("edit inside a large then-block: correct + measure reparsed span", () => {
    const text = IN_BLOCK_SOURCE;
    const edit = editMiddleBodyLine(text);

    const r = editAndReparse(text, edit);
    expect(r.identical, `tree diverged:\n${r.diff}`).toBe(true);

    const blockFrom = r.newText.indexOf("  then\n    label greeting");
    const blockTo = r.newText.indexOf("  end", blockFrom) + "  end".length;
    const blockLen = blockTo - blockFrom;
    const editLineStart = r.newText.lastIndexOf("\n", edit.from) + 1;
    const editLineEnd = r.newText.indexOf("\n", edit.from);
    const editLineLen = editLineEnd - editLineStart;
    const span = r.reparsed;
    const spanLen = span ? span.to - span.from : r.newText.length;

    // eslint-disable-next-line no-console
    console.log(
      `[incremental] reparsed=${spanLen} chars; editedLine=${editLineLen}; block=${blockLen}; ` +
        `span/line=${(spanLen / editLineLen).toFixed(1)}x span/block=${(spanLen / blockLen).toFixed(2)}`,
    );
    expect(spanLen).toBeGreaterThan(0);
  });
});
