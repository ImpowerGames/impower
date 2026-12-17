import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test } from "vitest";
import { canRename } from "../../src/utils/providers/canRename";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///nested-define-keys.sd";

function makeWorkspace(source: string) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({
    textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" },
  });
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

function posAt(source: string, needle: string, occurrence = 1) {
  let idx = -1;
  for (let i = 0; i < occurrence; i++) {
    idx = source.indexOf(needle, idx + 1);
  }
  expect(idx, `${needle} #${occurrence}`).toBeGreaterThanOrEqual(0);
  const offset = idx + 1;
  const before = source.slice(0, offset);
  return {
    line: before.split("\n").length - 1,
    character: offset - (before.lastIndexOf("\n") + 1),
  };
}

function spans(source: string, needle: string, occurrence: number, includeInterdependent: boolean) {
  const { documents, workspace } = makeWorkspace(source);
  const { references } = getReferences(
    documents.get(URI),
    documents.tree(URI),
    undefined,
    workspace,
    posAt(source, needle, occurrence),
    { searchOtherFiles: false, includeDeclaration: true, includeInterdependent, includeLinks: false },
  );
  const lines = source.split("\n");
  return (references ?? [])
    .map((r) => `${r.range.start.line}:${lines[r.range.start.line]!.slice(r.range.start.character, r.range.end.character)}`)
    .sort();
}

function renameable(source: string, needle: string, occurrence = 1) {
  const { documents } = makeWorkspace(source);
  return canRename(documents.get(URI), documents.tree(URI), posAt(source, needle, occurrence));
}

describe("provider · parenthesised keys in a define body", () => {
  const animation = `define animation.fade {
  keyframes {
    (from) { opacity = 0 }
    ( to ) { opacity = 1 }
  }
}
define animation.pulse {
  keyframes {
    (from) { opacity = 1 }
  }
}
`;

  test("a keyframe selector key can be renamed and is found by its name alone", () => {
    expect(renameable(animation, "from")).not.toBeNull();
    expect(spans(animation, "from", 1, false)).toEqual(["2:from"]);
    expect(spans(animation, "to", 1, false)).toEqual(["3:to"]);
  });

  const style = `define style.card {
  (@hovered) { color = "red" }
  (.panel) { color = "blue" }
}
layout hud {
  column.panel { text "hi" }
}
`;

  test("a state rule key can be renamed", () => {
    expect(renameable(style, "hovered")).not.toBeNull();
    expect(spans(style, "hovered", 1, false)).toEqual(["1:hovered"]);
  });

  test("a class rule key is keyed by the class name and links to the class in a layout", () => {
    expect(renameable(style, "panel")).not.toBeNull();
    expect(spans(style, "panel", 1, true)).toEqual(["2:panel", "5:panel"]);
  });
});

describe("provider · a character declared with a parent", () => {
  const source = `define character.mara as companion {
  name = "MARA"
}
scene start
  MARA: Hi.
end
`;

  test("the character's name can be renamed, with its cues", () => {
    const { documents, workspace } = makeWorkspace(source);
    const pos = posAt(source, "MARA", 1);
    expect(canRename(documents.get(URI), documents.tree(URI), pos)).not.toBeNull();
    const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, "SARA", pos);
    expect((edits?.changes?.[URI] ?? []).map((e) => `${e.range.start.line}:${e.newText}`).sort()).toEqual([
      "1:SARA",
      "4:SARA",
    ]);
  });
});
