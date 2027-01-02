import { SparkdownCombinedAnnotator, SparkdownDocumentRegistry, type SparkdownAnnotators } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const URI = "file:///main.sd";

const HEADS = ["GUIDE:", "GUIDE (calm):", "GUIDE [left]:", ":", "^:", "$:", "%:", "@subtitle:"];

const inScene = (head: string, body = "    Welcome back.") => `scene s\n  ${head}\n${body}\nend\n`;

function expectSettlesTo(source: string, expected: string) {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(tokenChange(source, once)).toBeUndefined();
  expect(formatSource(once)).toBe(once);
}

describe("a block head keeps one space before what follows its colon", () => {
  test.each(HEADS)("%s", (head) => {
    for (const after of ["# tag", "## tag", "#", "# one # two", "// note", "/* note */ # tag"]) {
      const expected = inScene(`${head} ${after}`);
      expectSettlesTo(expected, expected);
      expectSettlesTo(inScene(`${head}   ${after}`), expected);
      expectSettlesTo(inScene(`${head}\t${after}`), expected);
    }
  });

  test.each(HEADS)("%s with a tag that touches the colon stays as written", (head) => {
    const source = inScene(`${head}# tag`);
    expectSettlesTo(source, source);
  });

  test("after a keyword and in an arm", () => {
    const afterThen = inScene("if x then GUIDE: # tag", "      Welcome back.\n  end");
    expectSettlesTo(afterThen, afterThen);
    const inArms = inScene("cycle", "    | GUIDE: # tag\n        Hi.\n    | : # tag\n        Yo.\n  end");
    expectSettlesTo(inArms, inArms);
  });
});

test("a run path keeps the space before its tag", () => {
  for (const source of [`run "scripts/start.sdm" # tag\n`, `run 'scripts/start' # tag\n`]) {
    expectSettlesTo(source, source);
  }
});

test.each([
  ["GUIDE:   // note", "//", "#"],
  ["GUIDE:   #note", "note", " note"],
  ["GUIDE:   note", "note", "# note"],
])("the space stays when %s is edited into a tag", (head, removed, inserted) => {
  const registry = new SparkdownDocumentRegistry(
    Object.keys(new SparkdownCombinedAnnotator().current) as (keyof SparkdownAnnotators)[],
  );
  registry.add({ textDocument: { uri: URI, text: inScene(head), version: 1, languageId: "sparkdown" } });
  const character = 2 + head.indexOf(removed);
  registry.update({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [
      {
        range: { start: { line: 1, character }, end: { line: 1, character: character + removed.length } },
        text: inserted,
      },
    ],
  });
  const document = registry.get(URI)!;
  const edits = getDocumentFormattingEdits(document, registry.tree(URI), registry.annotator(URI, "formatting"), {
    tabSize: 2,
    insertSpaces: true,
  });
  expect(document.getText()).toBe(inScene("GUIDE:   # note"));
  expect(edits?.map(({ range, newText }) => [range.start, range.end, newText])).toEqual([
    [{ line: 1, character: 8 }, { line: 1, character: 11 }, " "],
  ]);
});
