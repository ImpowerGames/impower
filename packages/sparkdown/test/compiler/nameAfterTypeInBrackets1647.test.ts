import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "./grammarSnapshot";

describe("a name directly after a complete type inside a type's brackets (I-1647)", () => {
  test.for([
    ["a table type", "{{}a}", "PunctuationBraceClose [28..29]"],
    ["a parenthesized type", "({}a)", "PunctuationParenClose [28..29]"],
    ["type arguments", "T<{}a>", "PunctuationAngleClose [29..30]"],
    ["an indexer", "{[{}a]: number}", "PunctuationBracketClose [29..30]"],
  ] as const)("a name inside %s leaves its closer to it", ([, type, closer]) => {
    expect(stripAnsi(dumpTree(`function h()\n  type t = ${type}\nend\n`))).toContain(closer);
  });
});
