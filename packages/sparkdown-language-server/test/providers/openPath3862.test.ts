import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///proj/main.sd";

const LINE = "[[open menu to settings]]";

const LINES = [
  "layout menu {",
  "  slot { pause | settings }",
  "}",
  "",
  "layout pause {",
  '  text "Paused"',
  "}",
  "",
  "layout settings {",
  '  text "Settings"',
  "}",
  "",
  "scene start",
  `  ${LINE}`,
  "  [[open menu to settings wait]]",
  "  [[close menu]]",
  "end",
  "",
];

const at = (name: string) => {
  const line = LINES.indexOf(`  ${LINE}`);
  return { line, character: LINES[line]!.indexOf(name) + 1 };
};

const setup = () => {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: LINES.join("\n"), version: 1, languageId: "sparkdown" } });
  const workspace = {
    annotations: (uri: string) => documents.annotations(uri),
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    uris: () => [...documents.keys()],
    compilerConfig: undefined,
    findFiles: () => [],
  } as any;
  return { documents, workspace };
};

const written = (ranges: { start: { line: number } }[]) => ranges.map(({ start }) => LINES[start.line]!.trim()).sort();

const NAMED = [
  ["menu", ["[[close menu]]", LINE, "[[open menu to settings wait]]", "layout menu {"]],
  ["settings", [LINE, "[[open menu to settings wait]]", "layout settings {", "slot { pause | settings }"]],
] as const;

describe("each name of `[[open menu to settings]]` is a reference to its declaration (I-3862)", { timeout: 60_000 }, () => {
  test.each(NAMED)("find references from `%s`", (name, expected) => {
    const { documents, workspace } = setup();
    const { references } = getReferences(documents.get(URI), documents.tree(URI), undefined, workspace, at(name), {
      searchOtherFiles: false,
      includeDeclaration: true,
      includeInterdependent: false,
      includeLinks: false,
    });
    expect(written((references ?? []).map(({ range }) => range))).toEqual([...expected].sort());
  });

  test.each(NAMED)("rename from `%s`", (name, expected) => {
    const { documents, workspace } = setup();
    const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, "renamed", at(name));
    const changes = edits?.changes?.[URI] ?? [];
    expect(changes.every(({ newText }) => newText === "renamed")).toBe(true);
    expect(written(changes.map(({ range }) => range))).toEqual([...expected].sort());
  });
});
