import { afterEach, expect, it, vi } from "vitest";
import { CompilationAnnotator } from "../../src/compiler/documents/annotators/CompilationAnnotator";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { editAndReparse, insertEdit } from "../incremental/incremental";

const URI = "inmemory:///main.sd";
const LINES = 2000;
const EDITED = "Story line 1000 goes on for a while.";

const SCENE = [
  "scene start",
  ...Array.from({ length: LINES }, (_, i) => `  Story line ${i} goes on for a while.`),
  "  -> DONE",
  "end",
  "",
].join("\n");

const WINDOW = [999, 1000, 1001].map((line) => `  Story line ${line} goes on for a while.${line === 1000 ? "x" : ""}`);

afterEach(() => {
  vi.restoreAllMocks();
});

it("a character typed in a long scene reads back a few lines of it", () => {
  const { identical, diff, reparsed } = editAndReparse(SCENE, insertEdit(SCENE, EDITED, "x"));
  expect(identical, diff).toBe(true);
  expect(reparsed!.to - reparsed!.from).toBeLessThan(400);
});

it("a character typed in a long scene lowers the edited line and the lines beside it", () => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: SCENE, version: 1, languageId: "sparkdown" }],
  } as never);
  compiler.compile({ textDocument: { uri: URI } } as never);
  const lowered: string[] = [];
  const annotator = CompilationAnnotator.prototype as unknown as {
    lowerTopLevel(nodeRef: { from: number; to: number }, host: unknown): unknown;
  };
  const { lowerTopLevel } = annotator;
  vi.spyOn(annotator, "lowerTopLevel").mockImplementation(function (this: unknown, nodeRef, host) {
    lowered.push(compiler.documents.get(URI)!.read(nodeRef.from, nodeRef.to));
    return lowerTopLevel.call(this, nodeRef, host);
  });
  const character = `  ${EDITED}`.length;
  const at = { line: 1001, character };
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: at, end: at }, text: "x" }],
  } as never);
  compiler.compile({ textDocument: { uri: URI } } as never);
  expect(lowered).toEqual(WINDOW);
});
