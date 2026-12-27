import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents";
import { editsOnlyStoryText } from "../../src/compiler/syntax";

const URI = "file:///project/other.sd";
const TEXT = [
  "A top line.",
  "function other(a)",
  "  return a + 1",
  "end",
  "",
  "scene start",
  "  Hello there {score} friend.",
  "  BOB: How are you {other(2)}?",
  "  BOB:",
  "    Some block text.",
  "  if score > 1 then",
  "    She looks away.",
  "  end",
  "  * Go on",
  "    -> start",
  "  & x = [[one",
  "two]]",
  "end",
  "",
].join("\n");

function edited(...changes: [at: string, cut: number, text: string][]): boolean {
  const documents = new SparkdownDocumentRegistry([]);
  documents.add({ textDocument: { uri: URI, languageId: "sparkdown", version: 1, text: TEXT } });
  const parsed = () => ({ tree: documents.tree(URI)!, text: documents.get(URI)!.getText() });
  const before = parsed();
  const contentChanges = changes.map(([at, cut, text]) => {
    const document = documents.get(URI)!;
    const from = document.getText().indexOf(at) + at.length;
    expect(from, at).toBeGreaterThanOrEqual(at.length);
    return { range: { start: document.positionAt(from), end: document.positionAt(from + cut) }, text };
  });
  documents.update({ textDocument: { uri: URI, version: 2 }, contentChanges });
  return editsOnlyStoryText(before, parsed());
}

describe("an edit that changes only story text (I-4507)", () => {
  it.each<[string, ...[string, number, string][]]>([
    ["a letter in a line", ["A top", 0, "s"]],
    ["a word beside an interpolation", ["Hello there", 0, ", old"]],
    ["the text of a dialogue line", ["How are", 0, " all of"]],
    ["the text of a choice", ["* Go", 0, " right"]],
    ["a line in a dialogue block", ["Some block text.", 0, "\n    More of it."]],
    ["a new line above code", ["A top line.", 0, "\nAnother line."]],
    ["a new line in a condition", ["She looks away.", 0, "\n    She sighs."]],
    ["a new dialogue line", ["She looks away.", 0, "\n    BOB: Wait."]],
    ["a blank line", ["A top line.", 0, "\n"]],
    ["a blank line that keeps its indentation", ["She looks away.", 0, "\n    "]],
    ["a blank line between code lines", ["return a + 1", 0, "\n"]],
    ["a whole line that is removed", ["then\n", 20, ""]],
    ["two lines at once", ["A top", 0, "s"], ["She looks", 0, " far"]],
  ])("is %s", (_name, ...changes) => {
    expect(edited(...changes)).toBe(true);
  });

  it.each<[string, ...[string, number, string][]]>([
    ["a letter in a name", ["function other", 0, "s"]],
    ["a letter in an interpolation", ["{score", 0, "s"]],
    ["an interpolation that is added", ["A top", 0, " {score}"]],
    ["a line that becomes code", ["scene start\n  ", 0, "& "]],
    ["a new code line", ["She looks away.", 0, "\n    & other(1)"]],
    ["a new choice", ["She looks away.", 0, "\n    * Leave"]],
    ["a new divert", ["She looks away.", 0, "\n    -> start"]],
    ["the end of a block", ["She looks away.", 0, "\n  end"]],
    ["a line break inside code", ["return a", 0, "\n"]],
    ["a line break in a string", ["[[one", 0, "\n"]],
    ["story text and code at once", ["A top", 0, "s"], ["function other", 0, "s"]],
  ])("is not %s", (_name, ...changes) => {
    expect(edited(...changes)).toBe(false);
  });
});
