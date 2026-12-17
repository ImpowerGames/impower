import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { beforeAll, describe, expect, test } from "vitest";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///provider.sd";

const SOURCE = "define character.hero {\n  name = @`*Alice*`\n}\n\nscene start\n  Hi.\nend\n";

const renamed = (source: string, needle: string, newName: string): string => {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const workspace = {
    annotations: (uri: string) => documents.annotations(uri),
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    uris: () => [...documents.keys()],
    compilerConfig: undefined,
    findFiles: () => [],
  } as any;
  const offset = source.indexOf(needle) + 1;
  const before = source.slice(0, offset);
  const position = { line: before.split("\n").length - 1, character: offset - (before.lastIndexOf("\n") + 1) };
  const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, newName, position);
  const document = documents.get(URI)!;
  let text = source;
  for (const change of [...(edits?.changes?.[URI] ?? [])].sort(
    (a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start),
  )) {
    text = text.slice(0, document.offsetAt(change.range.start)) + change.newText + text.slice(document.offsetAt(change.range.end));
  }
  return text;
};

describe("a character whose name is story text in the editor (I-3276)", () => {
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject(SOURCE);
  });

  test("completion after `as` on a cue typed as the name's shown text offers the character define names", () => {
    const at = complete(SOURCE.replace("  Hi.\n", "  Alice as h@1\n"), { program });
    expect(at.labels).toContain("hero");
  });

  test("renaming a cue written as the name's shown text renames the text inside the literal and keeps its marks", () => {
    const source = "define character.mia {\n  name = @`<color=red>Mia</color>`\n}\n\nscene start\n  Mia:\n    Hi.\nend\n";
    expect(renamed(source, "Mia:", "Mira")).toBe(source.replace("red>Mia<", "red>Mira<").replace("  Mia:", "  Mira:"));
  });
});
