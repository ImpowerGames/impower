import { describe, expect, test } from "vitest";
import {
  REASSIGNMENT_EDITS,
  REASSIGNMENT_SOURCE,
  TRAILING_COMMA_EDITS,
  TRAILING_COMMA_SOURCE,
} from "./editCases";
import { editAndReparse } from "./incremental";

describe("incremental reparse of a declaration continued after a trailing comma", () => {
  test.each(TRAILING_COMMA_EDITS)("%s", (_name, edit) => {
    const r = editAndReparse(TRAILING_COMMA_SOURCE, edit(TRAILING_COMMA_SOURCE));
    expect(r.identical, r.diff).toBe(true);
  });
});

describe("incremental reparse of a reassignment continued after a trailing comma", () => {
  test.each(REASSIGNMENT_EDITS)("%s", (_name, edit) => {
    const r = editAndReparse(REASSIGNMENT_SOURCE, edit(REASSIGNMENT_SOURCE));
    expect(r.identical, r.diff).toBe(true);
  });
});
