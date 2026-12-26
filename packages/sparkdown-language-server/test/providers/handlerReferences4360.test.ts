import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///handlers.sd";

const SOURCE = `store amount = 1
function own(x)
end
layout shop {
  button "a" @click=print(amount)
  button "b" @click=own(amount)
  button "c" @click=own
}
`;

const workspaceOf = () => {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: SOURCE, version: 1, languageId: "sparkdown" } });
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

const placeOf = ({ range: { start, end } }: { range: { start: { line: number; character: number }; end: { character: number } } }) =>
  `${start.line}:${start.character}-${end.character}`;

const referencesAt = (line: number, character: number): string[] => {
  const { documents, workspace } = workspaceOf();
  const { references } = getReferences(documents.get(URI), documents.tree(URI), undefined, workspace, { line, character }, {
    searchOtherFiles: false,
    includeDeclaration: true,
    includeInterdependent: false,
    includeLinks: false,
  });
  return [...new Set((references ?? []).map(placeOf))].sort();
};

const renamedAt = (line: number, character: number): string[] => {
  const { documents, workspace } = workspaceOf();
  const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, "renamed", { line, character });
  return (edits?.changes?.[URI] ?? []).map(placeOf).sort();
};

describe("the names in a layout's handlers", () => {
  const OWN = ["1:9-12", "5:20-23", "6:20-23"];
  const AMOUNT = ["0:6-12", "4:26-32", "5:24-30"];

  test("a declared function is found and renamed from its handlers", () => {
    expect(referencesAt(5, 21)).toEqual(OWN);
    expect(referencesAt(6, 21)).toEqual(OWN);
    expect(renamedAt(5, 21)).toEqual(OWN);
    expect(renamedAt(1, 10)).toEqual(OWN);
  });

  test("a library function's first argument is the variable it names, and not the function", () => {
    expect(referencesAt(4, 28)).toEqual(AMOUNT);
    expect(renamedAt(4, 28)).toEqual(AMOUNT);
    expect(referencesAt(4, 21)).toEqual(["4:20-25"]);
  });
});
