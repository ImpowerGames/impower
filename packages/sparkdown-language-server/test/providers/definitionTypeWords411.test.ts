import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it, vi } from "vitest";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { getSymbol } from "../../src/utils/providers/getSymbol";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const URI = "file:///proj/main.sd";

const SOURCE = `define character.ann {
  name: "Ann" | "Anna" = "Anna"
  aliases: { "A" | "B" } = { "B" }
}

define typewriter.fast {
  tilde_effect: "shake" | "wave" = "wave"
}

scene start
  Anna:
    Hello.
  B:
    Hello again.
end
`;

function open(source: string) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const at = (text: string) => document.positionAt(source.indexOf(text) + 1);
  return { documents, document, at };
}

function renamed(text: string, newName: string): string {
  const { documents, document, at } = open(SOURCE);
  const workspace = {
    annotations: (uri: string) => documents.annotations(uri),
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    uris: () => [...documents.keys()],
    compilerConfig: undefined,
    findFiles: () => [],
  } as any;
  const edits = getRenameEdits(undefined, document, documents.tree(URI), undefined, workspace, newName, at(text));
  return [...(edits?.changes?.[URI] ?? [])]
    .map(({ range, newText }) => ({ from: document.offsetAt(range.start), to: document.offsetAt(range.end), newText }))
    .sort((a, b) => b.from - a.from)
    .reduce((written, { from, to, newText }) => written.slice(0, from) + newText + written.slice(to), SOURCE);
}

describe("words in a type are not names of the story (I-411)", () => {
  it.each([
    ["a speaker's name", 'Anna"\n', "Joan", (text: string) => text.replace('= "Anna"', '= "Joan"').replace("  Anna:", "  Joan:")],
    ["an alias", 'B" }\n', "JO", (text: string) => text.replace('= { "B" }', '= { "JO" }').replace("  B:", "  JO:")],
  ])("renaming %s changes its value and its cues, and leaves the type", (_, word, newName, expected) => {
    expect(renamed(word, newName)).toBe(expected(SOURCE));
  });

  it.each([
    ["a speaker's name", 'Ann" |', 'Anna"\n'],
    ["an alias", 'A" |', 'B" }\n'],
    ["a text effect", 'shake" |', 'wave"\n'],
  ])("%s can be renamed at its value, and not in the type", (_, inType, inValue) => {
    const { documents, document, at } = open(SOURCE);
    const tree = documents.tree(URI);
    expect(getSymbol(document, tree, at(inValue)).canRename).toBe(true);
    expect(getSymbol(document, tree, at(inType)).canRename).toBeUndefined();
  });

  it("offers the project's pictures in an `avatar`'s value, and not in its type", () => {
    const program = compileProject('define character.ann {\n  avatar = ""\n}\n', [{ name: "ann_face", ext: "png", type: "image" }]);
    const labels = (line: string) => complete(`define character.ann {\n  ${line}\n}\n`, { program }).labels;
    expect(labels('avatar: "hero" | "villain" = "@0"')).toContain("ann_face");
    expect(labels('avatar: "@0" | "villain" = "villain"')).not.toContain("ann_face");
  });

  it("offers a look's attributes in the value after a list type", () => {
    const vocabulary = { layers: [], folders: {}, diagnostics: [], groups: { face: { options: ["happy", "sad"], switch: false } } };
    const program = {
      context: {
        image: { ann: { $type: "image", $name: "ann", attribute_vocabulary: vocabulary } },
        filteredimage: { party: { $type: "filteredimage", $name: "party", image: { $name: "ann" }, attributes: [] } },
      },
    } as any;
    const labels = (type: string) =>
      complete(`define filteredimage.party {\n  image = image.ann\n  attributes${type} = { "@0" }\n}\n`, { program }).labels.sort();
    expect(labels("")).toEqual(["face", "happy", "sad"]);
    expect(labels(": typeof({ 1 })")).toEqual(["face", "happy", "sad"]);
  });
});
