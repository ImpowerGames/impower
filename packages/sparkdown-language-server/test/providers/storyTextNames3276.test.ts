import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { beforeAll, describe, expect, test } from "vitest";
import { canRename } from "../../src/utils/providers/canRename";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///provider.sd";

const SOURCE = "define character.hero {\n  name = @`*Alice*`\n}\n\nscene start\n  Hi.\nend\n";

const editorAt = (source: string, needle: string) => {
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
  return { document: documents.get(URI)!, tree: documents.tree(URI), workspace, position };
};

const renamed = (source: string, needle: string, newName: string): string => {
  const { document, tree, workspace, position } = editorAt(source, needle);
  const edits = getRenameEdits(undefined, document, tree, undefined, workspace, newName, position);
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

  test.each([
    ["one word", "Mia"],
    ["two words", "Captain Mia"],
  ])("a %s name written as a literal renames, finds its cues and is renamed from the define itself", (_size, name) => {
    const source = `define character.mia {\n  name = @\`<color=red>${name}</color>\`\n}\n\nscene start\n  ${name}:\n    Hi.\nend\n`;
    const needle = `${name}</color>`;
    const at = editorAt(source, needle);
    const from = source.indexOf(needle);
    expect(canRename(at.document, at.tree, at.position)).toEqual(at.document.range(from, from + name.length));
    const { references } = getReferences(at.document, at.tree, undefined, at.workspace, at.position, {
      includeDeclaration: true,
      searchOtherFiles: true,
      includeInterdependent: false,
      includeLinks: false,
    });
    const written = (references ?? []).map((reference) =>
      source.slice(at.document.offsetAt(reference.range.start), at.document.offsetAt(reference.range.end)),
    );
    expect(written).toEqual([name, name]);
    expect(renamed(source, needle, "Admiral Mia")).toBe(source.replaceAll(name, "Admiral Mia"));
  });

  test.each([
    ["a backtick", "O`Malley"],
    ["bold marks", "*Boss*"],
    ["a tag", "<b>Boss</b>"],
  ])("a rename that puts %s in a story-text name is refused, from the define and from a cue", (_what, newName) => {
    const source = "define character.mia {\n  name = @`<color=red>Mia</color>`\n}\n\nscene start\n  Mia:\n    Hi.\nend\n";
    for (const needle of ["Mia</color>", "Mia:"]) {
      const { document, tree, workspace, position } = editorAt(source, needle);
      expect(() => getRenameEdits(undefined, document, tree, undefined, workspace, newName, position)).toThrow(
        `${newName} cannot name this character: its name is written as story text, where ${newName} would not show as written.`,
      );
    }
  });

  test.each([
    ["styled in parts", "Captain Mia", "@`*Captain* Mia`"],
    ["holding an escape", "O`Malley", "@`O\\`Malley`"],
    ["single-quoted", "Mia", "'Mia'"],
  ])("renaming a cue whose character's define writes the name %s is refused, leaving the define and its cues together", (_how, name, value) => {
    const source = `define character.mia {\n  name = ${value}\n}\n\nscene start\n  ${name}:\n    Hi.\nend\n`;
    const { document, tree, workspace, position } = editorAt(source, `${name}:`);
    expect(() => getRenameEdits(undefined, document, tree, compileProject(source), workspace, "Smith", position)).toThrow(
      `${name} names character.mia, whose define writes that name in a form rename cannot change, such as story text styled in parts, an escape or single quotes. Change the name and its cues by hand.`,
    );
  });

  test("renaming a cue whose character's define writes the name as one run still renames both", () => {
    const source = 'define character.mia {\n  name = "Mia"\n}\n\nscene start\n  Mia:\n    Hi.\nend\n';
    const { document, tree, workspace, position } = editorAt(source, "Mia:");
    const edits = getRenameEdits(undefined, document, tree, compileProject(source), workspace, "Mira", position);
    expect(edits?.changes?.[URI]?.length).toBe(2);
  });

  test("a rename to a name with a hyphen or an apostrophe inside a story-text name keeps the marks around it", () => {
    const source = "define character.mia {\n  name = @`*Mia*`\n}\n\nscene start\n  Mia:\n    Hi.\nend\n";
    expect(renamed(source, "Mia:", "Mary-Jane O'Neil")).toBe(source.replaceAll("Mia", "Mary-Jane O'Neil"));
  });
});
