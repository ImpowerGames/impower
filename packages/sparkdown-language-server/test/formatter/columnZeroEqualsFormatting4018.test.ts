import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const AFTER = "\nfunction g()\n  return 1\nend\n\nscene start\n  Hi.\nend\n";

describe("Format Document after an `=` in column 0 with an `if` value on the next line (I-4018)", () => {
  test.each([
    [
      "a loop's header",
      "  for i\n=\n    if a\n    then b\n    else c, 3 do\n    b += i\n  end",
      "  for i = if a then b else c, 3 do\n    b += i\n  end",
    ],
    ["a declaration", "  local x\n=\n    if a\n    then b\n    else c", "  local x\n  =\n  if a\n  then b\n  else c"],
    ["an assignment", "  a\n=\nif a\nthen b\nelse c", "  a\n  =\n  if a\n  then b\n  else c"],
  ])("keeps the indentation of the lines after %s", (_, body, formatted) => {
    const wrap = (code: string) => `function f(a, b, c)\n${code}\n  return b\nend\n${AFTER}`;
    expect(formatSource(wrap(body))).toBe(wrap(formatted));
    expect(formatSource(wrap(formatted))).toBe(wrap(formatted));
  });
});
