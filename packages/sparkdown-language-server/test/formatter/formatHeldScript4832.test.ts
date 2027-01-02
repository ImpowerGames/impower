import { type RangeSet } from "@codemirror/state";
import { type SparkdownAnnotation, SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { Compiler } from "@impower/textmate-grammar-tree/src/compiler/classes/Compiler";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type TextEdit } from "vscode-languageserver";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";

const URI = "file:///proj/main.sd";

const OPTIONS = {
  tabSize: 2,
  insertSpaces: true,
  trimTrailingWhitespace: true,
  insertFinalNewline: true,
  trimFinalNewlines: true,
};

const script = (...lines: string[]): string =>
  ["scene intro", "  HERO: Hello.", "  done", "end", "", ...lines, "", "scene outro", "  Goodbye.", "  done", "end", ""].join("\n");

const SCRIPTS: Readonly<Record<string, string>> = {
  "single quotes": script("store mood = 'calm'"),
  "an else that holds only an if, an empty function and a table": script(
    "function empty()",
    "end",
    "",
    "function f(a)",
    "  if a == 1 then",
    "    g()",
    "  else",
    "    if a == 2 then",
    "      h()",
    "    end",
    "  end",
    "end",
    "",
    "store t = {",
    "  a = 1",
    "}",
  ),
  "a header to join, a table inside it and a line to move": script(
    "function f(a)",
    "  while g({",
    "    'x',",
    "  }, a)",
    "  do",
    "    h() end",
    "end",
  ),
};

const MOVES_A_LINE = SCRIPTS["a header to join, a table inside it and a line to move"]!;

const held = (text: string): SparkdownDocumentRegistry => {
  const documents = new SparkdownDocumentRegistry(["declarations", "formatting", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return documents;
};

const textOf = (documents: SparkdownDocumentRegistry): string => documents.get(URI)!.getText();

const compilerOf = (documents: SparkdownDocumentRegistry): Compiler => documents.tree(URI)!.prop(cachedCompilerProp)!;

const marksOf = (documents: SparkdownDocumentRegistry) => documents.annotator(URI, "formatting").current.formatting.current;

const format = (documents: SparkdownDocumentRegistry): TextEdit[] =>
  getDocumentFormattingEdits(documents.get(URI), documents.tree(URI), documents.annotator(URI, "formatting"), OPTIONS)!;

const change = (documents: SparkdownDocumentRegistry, edits: readonly TextEdit[]) => {
  documents.update({
    textDocument: { uri: URI, version: documents.get(URI)!.version + 1 },
    contentChanges: [...edits].reverse().map(({ range, newText }) => ({ range, text: newText })),
  });
};

const typeAfter = (documents: SparkdownDocumentRegistry, before: string, newText: string) => {
  const at = documents.get(URI)!.positionAt(textOf(documents).indexOf(before) + before.length);
  change(documents, [{ range: { start: at, end: at }, newText }]);
};

const listed = (marks: RangeSet<SparkdownAnnotation<unknown>>): string[] => {
  const found: string[] = [];
  for (const mark = marks.iter(); mark.value; mark.next()) {
    found.push(`${mark.from}-${mark.to} ${JSON.stringify(mark.value.type)}`);
  }
  return found;
};

const expectAsFresh = (documents: SparkdownDocumentRegistry, compiler: Compiler) => {
  const fresh = held(textOf(documents));
  expect(compilerOf(documents) === compiler).toBe(true);
  expect(printTree(documents.tree(URI)!, documents.get(URI)!)).toBe(printTree(fresh.tree(URI)!, fresh.get(URI)!));
  for (const key of ["declarations", "formatting", "references"] as const) {
    expect(listed(documents.annotations(URI)[key]), key).toEqual(listed(fresh.annotations(URI)[key]));
  }
};

const expectFormatLeavesAlone = (documents: SparkdownDocumentRegistry): TextEdit[] => {
  const tree = documents.tree(URI);
  const epoch = compilerOf(documents).reuseEpoch;
  const marks = marksOf(documents);
  const edits = format(documents);
  expect(edits.length).toBeGreaterThan(0);
  expect(documents.tree(URI) === tree).toBe(true);
  expect(compilerOf(documents).reuseEpoch).toBe(epoch);
  expect(marksOf(documents) === marks).toBe(true);
  return edits;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a format leaves the script the server holds as it was", () => {
  const scripts = Object.entries(SCRIPTS);

  test.each(scripts)("typing after its edits are applied reads only the edit, for %s", (_name, source) => {
    const documents = held(source);
    const compiler = compilerOf(documents);
    change(documents, expectFormatLeavesAlone(documents));
    expectAsFresh(documents, compiler);
    expect(format(documents)).toEqual(format(held(textOf(documents))));
    for (const [before, typed] of [["HERO: ", "a"], ["HERO: a", "b"]] as const) {
      typeAfter(documents, before, typed);
      expectAsFresh(documents, compiler);
    }
  });

  test.each(scripts)("typing while its edits are not applied reads only the edit, for %s", (_name, source) => {
    const documents = held(source);
    const compiler = compilerOf(documents);
    for (const [before, typed] of [["HERO: ", "a"], ["HERO: a", "b"]] as const) {
      expect(expectFormatLeavesAlone(documents)).toEqual(format(held(textOf(documents))));
      typeAfter(documents, before, typed);
      expectAsFresh(documents, compiler);
    }
  });

  test("a format whose parse fails part way leaves the next edit its state", () => {
    const documents = held(MOVES_A_LINE);
    const compiler = compilerOf(documents);
    const epoch = compiler.reuseEpoch;
    const marks = marksOf(documents);
    vi.spyOn(Compiler.prototype, "step").mockImplementation(() => {
      throw new Error("stopped part way");
    });
    expect(() => format(documents)).toThrow("stopped part way");
    vi.restoreAllMocks();
    expect(compiler.reuseEpoch).toBe(epoch);
    expect(marksOf(documents) === marks).toBe(true);
    typeAfter(documents, "HERO: ", "a");
    expectAsFresh(documents, compiler);
  });

  test("a format while a snapshot is held leaves the snapshot able to restore", () => {
    const documents = held(MOVES_A_LINE);
    const compiler = compilerOf(documents);
    const snapshot = documents.snapshot(URI)!;
    typeAfter(documents, "HERO: ", "a");
    expectFormatLeavesAlone(documents);
    documents.restore(snapshot);
    expect(textOf(documents)).toBe(MOVES_A_LINE);
    typeAfter(documents, "HERO: ", "b");
    expectAsFresh(documents, compiler);
  });
});
