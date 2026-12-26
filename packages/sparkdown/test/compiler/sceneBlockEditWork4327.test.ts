import { afterEach, describe, expect, it, vi } from "vitest";
import { CompilationAnnotator } from "../../src/compiler/documents/annotators/CompilationAnnotator";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { STATEMENT_VALIDATORS } from "../../src/compiler/validators/registry";
import { editAndReparse, insertEdit } from "../incremental/incremental";

const URI = "inmemory:///main.sd";
const LINES = 2000;

const storyLine = (i: number) => `  Story line ${i} goes on for a while.`;

const SCENE = ["scene start", ...Array.from({ length: LINES }, (_, i) => storyLine(i)), "  -> DONE", "end", ""].join("\n");

const CHOOSE = [
  "scene start",
  ...Array.from({ length: 40 }, (_, i) => storyLine(i)),
  "  choose",
  "    + [Go]",
  "      Gone.",
  "  then",
  ...Array.from({ length: 400 }, (_, i) => `    Later line ${i} goes on.`),
  "  end",
  "  -> DONE",
  "end",
  "",
].join("\n");

afterEach(() => {
  vi.restoreAllMocks();
});

const typed = (text: string, line: number, character: number, insert: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  compiler.compile({ textDocument: { uri: URI } } as never);
  const lowered: string[] = [];
  const annotator = CompilationAnnotator.prototype as unknown as {
    lowerTopLevel(nodeRef: { from: number; to: number }, host: unknown): unknown;
  };
  const { lowerTopLevel } = annotator;
  vi.spyOn(annotator, "lowerTopLevel").mockImplementation(function (this: unknown, nodeRef, host) {
    lowered.push(compiler.documents.get(URI)!.read(nodeRef.from, nodeRef.to).trim());
    return lowerTopLevel.call(this, nodeRef, host);
  });
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: { line, character }, end: { line, character } }, text: insert }],
  } as never);
  compiler.compile({ textDocument: { uri: URI } } as never);
  return { compiler, lowered };
};

describe("an edit in a long scene", () => {
  it("reads back a few lines where a character is typed", () => {
    const { identical, diff, reparsed } = editAndReparse(SCENE, insertEdit(SCENE, "Story line 1000 goes on for a while.", "x"));
    expect(identical, diff).toBe(true);
    expect(reparsed!.to - reparsed!.from).toBeLessThan(400);
  });

  it("lowers the edited line and the lines beside it", () => {
    const { lowered } = typed(SCENE, 1001, storyLine(1000).length, "x");
    expect(lowered).toEqual([999, 1000, 1001].map((line) => `${storyLine(line)}${line === 1000 ? "x" : ""}`.trim()));
  });

  it.each(["  branch aside", "end"])("lowers `%s` and the lines beside it, though the block it opens or closes reaches past them", (line) => {
    const { lowered } = typed(SCENE, 1001, 0, `${line}\n`);
    expect(lowered).toEqual([storyLine(999), line, storyLine(1000), storyLine(1001)].map((text) => text.trim()));
  });

  it("checks no long block again that it leaves as it was", () => {
    const { compiler } = typed(CHOOSE, 11, storyLine(10).length, "x");
    const work = STATEMENT_VALIDATORS.map(({ name }) => [name, compiler.validationWorkStats[name]?.evaluated ?? 0] as const);
    expect(work.filter(([, evaluated]) => evaluated > 1)).toEqual([]);
    expect(work.some(([, evaluated]) => evaluated === 1)).toBe(true);
  });
});
