import { describe, expect, test } from "vitest";
import { loadGrammarCorpus } from "./languageEquality";
import {
  formatLineCommentFailures,
  lineCommentResults,
  type SkipReason,
} from "./lineComments";

const SKIPPED_LINE_CLASSES: Record<SkipReason, string> = {
  blank: "the editor comments no blank line, so there is nothing to read",
  "title page":
    "front matter is read by its own field rules, and a marker inside it changes the title page rather than commenting a line",
  comment: "the line starts inside an existing comment, where toggling removes a comment instead of adding one",
  string: "the line starts inside a string that an earlier line opened, so a marker there is string text",
  "closes an open Luau body":
    "the line is a beat that ends a Luau body left open without its end or closing brace, so commenting it out puts the line back inside that body",
};

const FIXTURES = loadGrammarCorpus();

describe("a line inside a story block comment", () => {
  test("is skipped as a line inside an existing comment", async () => {
    const results = await lineCommentResults(
      ["scene start", "  /* one", "  two", "three */", "  four", "end", ""].join("\n"),
    );
    expect(results.map((r) => [r.line, r.skipped])).toEqual([
      [1, undefined],
      [2, undefined],
      [3, "comment"],
      [4, "comment"],
      [5, undefined],
      [6, undefined],
      [7, "blank"],
    ]);
    expect(results.filter((r) => r.readAsComment === false)).toEqual([]);
  });
});

describe("a line that starts with the close of a Luau block comment", () => {
  const skips = async (lines: string[], luauFile = false) =>
    (await lineCommentResults([...lines, ""].join("\n"), { luauFile })).slice(0, -1).map((r) => r.skipped);

  test("is skipped as a line inside a comment, whether the comment holds its close or leaves it to the statement", async () => {
    const statements = ["n = 1 --[[ c", "]]print(n)", "n = m --[=[ c", "]=]print(n)", "n = 1 --[[ c", "]]", "local a: number --[[ c", "]]print(a)", "do n = 1 --[[ c", "]]end"];
    const inComment = statements.map((_, i) => (i % 2 ? "comment" : undefined));
    for (const luauFile of [false, true]) {
      expect(await skips(["function f()", ...statements, "end"], luauFile)).toEqual([undefined, ...inComment, undefined]);
    }
    const story = statements.map((line, i) => (i % 2 ? line : `& ${line}`));
    expect(await skips(["scene start", ...story, "end"])).toEqual([undefined, ...inComment, undefined]);
    expect(await skips(["scene start", "local x = 1 --[[ c", "]]print(x)", "local y = 1 --[[ c", "]]local z = 2", "end"])).toEqual([undefined, undefined, "comment", undefined, "comment", undefined]);
  });

  test("is not skipped where no comment was open, nor is a line that starts its own comment", async () => {
    const lines = ["function f()", "n = 1", "]]print(n)", "n = 1 -- c", "]]print(n)", "n = 1 --[[ c ]]", "-- d", "--[[ e ]] print(n)", "n = 1 --[[ c", "]]print(n)", "--[[ f", "]] print(n)", "-- g", "end"];
    const closing = [9, 11];
    expect(await skips(lines, true)).toEqual(lines.map((_, i) => (closing.includes(i) ? "comment" : undefined)));
  });
});

describe("a line comment written at the start of a line comments it out", () => {
  for (const luauFile of [false, true]) {
    describe(luauFile ? ".luau root" : ".sd root", () => {
      for (const fixture of FIXTURES) {
        test(fixture.name, async () => {
          const results = await lineCommentResults(fixture.source, { luauFile });
          expect(
            results.filter((r) => r.skipped && !SKIPPED_LINE_CLASSES[r.skipped]),
          ).toEqual([]);
          expect(
            results.filter((r) => r.readAsComment === false),
            formatLineCommentFailures(results),
          ).toEqual([]);
        });
      }
    });
  }
});
