import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { canRename } from "../../src/utils/providers/canRename";
import { getHover } from "../../src/utils/providers/getHover";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";

const DEFINES = `define character.companion {
  store trust = 0
}
define character.O as companion {
  name = "Orion"
}
`;

const SOURCE = `${DEFINES}scene start
  {character.O.name}
  {character.companion.trust}
end
`;

function workspaceOf(text: string) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const workspace = {
    annotations: (uri: string) => documents.annotations(uri),
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    uris: () => [...documents.keys()],
    compilerConfig: undefined,
    findFiles: () => [],
  } as any;
  return { documents, workspace };
}

function positionOf(text: string, needle: string, occurrence: number) {
  let index = -1;
  for (let i = 0; i < occurrence; i++) index = text.indexOf(needle, index + 1);
  const before = text.slice(0, index + 1);
  const line = before.split("\n").length - 1;
  return { line, character: index + 1 - (before.lastIndexOf("\n") + 1) };
}

const spans = (text: string, ranges: { start: { line: number; character: number }; end: { line: number; character: number } }[]) =>
  ranges
    .map(({ start, end }) => {
      const line = text.split("\n")[start.line]!;
      return `${start.line}:${line.slice(start.character, end.line === start.line ? end.character : undefined)}`;
    })
    .sort();

function referencesAt(needle: string, occurrence: number) {
  const { documents, workspace } = workspaceOf(SOURCE);
  const { references } = getReferences(
    documents.get(URI),
    documents.tree(URI),
    undefined,
    workspace,
    positionOf(SOURCE, needle, occurrence),
    { searchOtherFiles: false, includeDeclaration: true, includeInterdependent: false, includeLinks: false },
  );
  return spans(SOURCE, (references ?? []).map((reference) => reference.range));
}

function renameAt(needle: string, occurrence: number, newName: string) {
  const { documents, workspace } = workspaceOf(SOURCE);
  const edits = getRenameEdits(
    undefined,
    documents.get(URI),
    documents.tree(URI),
    undefined,
    workspace,
    newName,
    positionOf(SOURCE, needle, occurrence),
  );
  const fileEdits = edits?.changes?.[URI] ?? [];
  expect(fileEdits.every((edit) => edit.newText === newName)).toBe(true);
  return spans(SOURCE, fileEdits.map((edit) => edit.range));
}

describe("a define is named only by KIND.NAME in the editor (#3622)", { timeout: 60000 }, () => {
  test("references to a define with an as parent are its header and its KIND.NAME reads", () => {
    expect(referencesAt("O as", 1)).toEqual(["3:O", "7:O"]);
  });

  test("references to an as parent include the as clause that names it", () => {
    expect(referencesAt("companion", 1)).toEqual(["0:companion", "3:companion", "8:companion"]);
  });

  test("renaming a define rewrites only its header and its KIND.NAME reads", () => {
    expect(renameAt("O as", 1, "Nova")).toEqual(["3:O", "7:O"]);
  });

  test("renaming an as parent rewrites the as clause too", () => {
    expect(renameAt("companion", 1, "friend")).toEqual(["0:companion", "3:companion", "8:companion"]);
  });

  test("references and rename of a define reach its new KIND.NAME() sites", () => {
    const text = `${DEFINES}function f()\n  return new character.companion()\nend\n`;
    const { documents, workspace } = workspaceOf(text);
    const at = positionOf(text, "companion", 1);
    const { references } = getReferences(documents.get(URI), documents.tree(URI), undefined, workspace, at, {
      searchOtherFiles: false,
      includeDeclaration: true,
      includeInterdependent: false,
      includeLinks: false,
    });
    expect(spans(text, (references ?? []).map((reference) => reference.range))).toEqual([
      "0:companion",
      "3:companion",
      "7:companion",
    ]);
    const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, "friend", at);
    expect(spans(text, (edits?.changes?.[URI] ?? []).map((edit) => edit.range))).toEqual([
      "0:companion",
      "3:companion",
      "7:companion",
    ]);
  });

  test("rename and references start from either edge of a name in new KIND.NAME()", () => {
    const text = `${DEFINES}function f()\n  return new character.companion()\nend\n`;
    const { documents, workspace } = workspaceOf(text);
    const document = documents.get(URI);
    const tree = documents.tree(URI);
    const start = positionOf(text, "companion", 3);
    const end = { line: start.line, character: start.character - 1 + "companion".length };
    const kind = positionOf(text, "character.companion()", 1);
    const renameSpan = (at: { line: number; character: number }) => {
      const range = canRename(document, tree, at);
      expect(range, "a rename range").toBeTruthy();
      return spans(text, [range as any]);
    };
    for (const at of [start, end]) {
      expect(renameSpan(at)).toEqual(["7:companion"]);
      const { references } = getReferences(document, tree, undefined, workspace, at, {
        searchOtherFiles: false,
        includeDeclaration: true,
        includeInterdependent: false,
        includeLinks: false,
      });
      expect(spans(text, (references ?? []).map((reference) => reference.range))).toEqual([
        "0:companion",
        "3:companion",
        "7:companion",
      ]);
    }
    expect(renameSpan(kind)).toEqual(["7:character"]);
  });

  test("completion after as leaves out the defines of other kinds", () => {
    const program = compileProject("scene start\nend\n");
    const labels = complete("define synth.bell as @0\n", { program }).labels;
    expect(labels).toContain("typewriter");
    expect(labels).not.toContain("dialogue");
  });

  test("completion of an interim header's as type offers the kinds", () => {
    const program = compileProject("scene start\nend\n");
    expect(complete("define O as ch@0\n", { program }).labels).toContain("character");
  });

  test("completion after as offers only the instances of the header's kind", () => {
    const defines = `${DEFINES}define animal { }\ndefine animal.mammal { }\n`;
    const program = compileProject(`${defines}scene start\nend\n`);
    const labels = complete(`${defines}define animal.dog as @0\n`, { program }).labels;
    expect(labels).toContain("mammal");
    expect(labels).not.toContain("companion");
    expect(labels).not.toContain("O");
  });

  test("a synth with an as parent gets synth field hover and completion from its kind", async () => {
    const text = 'define synth.chime {\n  volume = 0.5\n}\ndefine synth.bell as chime {\n  vibrato = { shape = "sine" }\n}\n';
    const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;
    const program = compileProject(text);
    const { documents } = workspaceOf(text);
    const document = documents.get(URI)!;
    const hover = await getHover(
      document,
      documents.tree(URI),
      documents.annotations(URI),
      program,
      config,
      document.positionAt(text.indexOf("shape") + 1),
    );
    expect((hover?.contents as { value: string } | undefined)?.value ?? "").toContain("**vibrato.shape**");
    const completed = complete('define synth.chime {\n  volume = 0.5\n}\ndefine synth.bell as chime {\n  arpeggio = { st@1 }\n}\n', {
      program,
      config,
    }).labels;
    expect(completed).toEqual(expect.arrayContaining(["steps", "rate"]));
  });
});
