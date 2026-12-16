import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "./grammarSnapshot";

describe("empty assignment RHS", () => {
  test("`name =` then `}` closes the define (`}` is a terminator, not a value)", () => {
    const tree = stripAnsi(
      dumpTree("define character.KING {\n  name =\n}\n"),
    );
    expect(tree).toMatch(/LuauStructBlockClose \[\d+\.\.\d+\]: "}"/);
    expect(tree).not.toMatch(/LuauVariableName \[\d+\.\.\d+\]: "end"/);
  });

  test("a normal single-line value still parses + the block still closes", () => {
    const tree = stripAnsi(
      dumpTree('define companion.O {\n  name = "Orion"\n}\n'),
    );
    expect(tree).toContain('"Orion"');
    expect(tree).toMatch(/LuauStructBlockClose \[\d+\.\.\d+\]: "}"/);
  });
});
