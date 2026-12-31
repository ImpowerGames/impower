import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///proj/main.sd";

function open(text: string) {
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
  return { document: documents.get(URI)!, tree: documents.tree(URI)!, workspace };
}

const places = (text: string, ranges: { start: { line: number; character: number } }[]) =>
  ranges
    .map(({ start }) => `${start.line}: ${text.split("\n")[start.line]!.slice(start.character)}`)
    .sort();

function namesOf(text: string, at: number) {
  const { document, tree, workspace } = open(text);
  const position = document.positionAt(at);
  const { references } = getReferences(document, tree, undefined, workspace, position, {
    searchOtherFiles: false,
    includeDeclaration: true,
    includeInterdependent: false,
    includeLinks: false,
  });
  const edits = getRenameEdits(undefined, document, tree, undefined, workspace, "pic", position);
  return {
    references: places(text, (references ?? []).map(({ range }) => range)),
    renamed: places(text, (edits?.changes?.[URI] ?? []).map(({ range }) => range)),
  };
}

const PICK = "function pick()\n  local image = 1\n  return image, image.mia:sad\nend\n";

describe("the `image` of a picture with options is no use of a value named `image` (I-4766)", () => {
  test.each([
    ["a local", PICK, ["1: image = 1", "2: image, image.mia:sad"]],
    ["a parameter", "function pick(image)\n  return image, image.mia:sad\nend\n", ["0: image)", "1: image, image.mia:sad"]],
    ["a store", "store image = 1\nfunction pick()\n  return image, image.mia:sad\nend\n", ["0: image = 1", "2: image, image.mia:sad"]],
    ["a function", "function image()\n  return 1\nend\nfunction pick()\n  return image(), image.mia:sad\nend\n", ["0: image()", "4: image(), image.mia:sad"]],
  ])("references to %s, and its rename, leave the picture out", (_name, text, expected) => {
    const found = namesOf(text, text.indexOf("image"));
    expect(found.references).toEqual(expected);
    expect(found.renamed).toEqual(expected);
  });

  test("a rename started on the picture's `image` changes no name", () => {
    const { references, renamed } = namesOf(PICK, PICK.indexOf("image.mia"));
    expect(references).not.toContain("1: image = 1");
    expect(references).not.toContain("2: image, image.mia:sad");
    expect(renamed).toEqual([]);
  });
});
