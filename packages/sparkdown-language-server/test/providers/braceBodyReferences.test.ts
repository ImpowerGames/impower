import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///provider.sd";

function makeWorkspace(source: string) {
  const documents = new SparkdownDocumentRegistry([
    "characters",
    "declarations",
    "references",
  ]);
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

function spotsOf(source: string, needle: string): string[] {
  const spots: string[] = [];
  for (let idx = source.indexOf(needle); idx >= 0; idx = source.indexOf(needle, idx + 1)) {
    const before = source.slice(0, idx);
    spots.push(`${before.split("\n").length - 1}:${idx - (before.lastIndexOf("\n") + 1)}`);
  }
  return spots;
}

function referencesAt(
  source: string,
  needle: string,
  occurrence: number,
  includeInterdependent: boolean,
) {
  const { documents, workspace } = makeWorkspace(source);
  const { references } = getReferences(
    documents.get(URI),
    documents.tree(URI),
    undefined,
    workspace,
    posAt(source, needle, occurrence),
    {
      searchOtherFiles: false,
      includeDeclaration: true,
      includeInterdependent,
      includeLinks: false,
    },
  );
  return (references ?? [])
    .map((r) => `${r.range.start.line}:${r.range.start.character}`)
    .sort();
}

function renameAt(source: string, needle: string, occurrence: number, newName: string) {
  const { documents, workspace } = makeWorkspace(source);
  const edits = getRenameEdits(
    undefined,
    documents.get(URI),
    documents.tree(URI),
    undefined,
    workspace,
    newName,
    posAt(source, needle, occurrence),
  );
  return (edits?.changes?.[URI] ?? []).map((e) => ({
    at: `${e.range.start.line}:${e.range.start.character}`,
    newText: e.newText,
  }));
}

function structIds(source: string, type: string): string[] {
  const { documents } = makeWorkspace(source);
  const ids: string[] = [];
  const r = documents.annotations(URI).references.iter();
  while (r.value) {
    for (const id of r.value.type.symbolIds ?? []) {
      if (id.startsWith(`${type}.`) && id.split(".").length > 2) ids.push(id);
    }
    r.next();
  }
  return ids;
}

describe("provider · references to a nested key in a brace body", () => {
  const source = `define animation.fade {
  timing {
    duration = 1
  }
  keyframes {
    (from) { opacity = 0 }
    (to) { opacity = 1 }
  }
}
`;

  test("a key's symbol id is its path through the blocks", () => {
    expect(structIds(source, "animation")).toEqual([
      "animation.fade.timing",
      "animation.fade.timing.duration",
      "animation.fade.keyframes",
      "animation.fade.keyframes.from",
      "animation.fade.keyframes.from.opacity",
      "animation.fade.keyframes.to",
      "animation.fade.keyframes.to.opacity",
    ]);
  });

  const style = `define style.card {
  (> text) {
    text_color = "white"
  }
  (@hovered) {
    (> text) { text_color = "red" }
  }
  (> text) { text_color = "black" }
}
`;

  test("find references on a nested key finds the key at the same path and not its namesake at another", () => {
    expect(referencesAt(style, "text_color", 1, false)).toEqual(["2:4", "7:13"]);
    expect(referencesAt(style, "text_color", 3, false)).toEqual(["2:4", "7:13"]);
    expect(referencesAt(style, "text_color", 2, false)).toEqual(["5:15"]);
    expect(referencesAt(source, "opacity", 1, false)).toEqual(["5:13"]);
    expect(referencesAt(source, "opacity", 2, false)).toEqual(["6:11"]);
  });

  test("rename on a nested key rewrites the key at the same path only", () => {
    expect(renameAt(style, "text_color", 1, "color")).toEqual([
      { at: "2:4", newText: "color" },
      { at: "7:13", newText: "color" },
    ]);
    expect(renameAt(style, "text_color", 2, "color")).toEqual([
      { at: "5:15", newText: "color" },
    ]);
  });

  test("a nested layout element's path comes from its blocks, keyed as the static struct keys it", () => {
    const layout = `layout hud {
  column.panel {
    row.entry.x { text "a" }
    card(1) { b }
  }
}
`;
    expect(structIds(layout, "layout")).toEqual([
      "layout.hud.column panel",
      "layout.hud.column panel.row entry x",
      "layout.hud.column panel.row entry x.text",
      "layout.hud.column panel.b",
    ]);
  });
});

describe("provider · a dotted class and its style", () => {
  const source = `layout hud {
  column.panel {
    text.panel "a"
  }
}
layout menu {
  row.panel { text "b" }
}
define style.hud {
  (>> panel) {
    background_color = "black"
  }
}

define style.menu {
  (>> panel) {
    background_color = "black"
  }
}
`;
  const classes = spotsOf(source.slice(0, source.indexOf("define style.panel")), ".panel").map((spot) => {
    const [line, character] = spot.split(":").map(Number);
    return `${line}:${character! + 1}`;
  });
  const styleName = "8:13";

  test("find references on a dotted class reaches every use of the class and the style", () => {
    expect(referencesAt(source, "panel", 1, true)).toEqual(
      [...classes, styleName].sort(),
    );
    expect(referencesAt(source, "panel", 3, true)).toEqual(
      [...classes, styleName].sort(),
    );
  });

  test("find references on the style reaches every dotted class of its name", () => {
    expect(referencesAt(source, "panel", 4, true)).toEqual(
      [...classes, styleName].sort(),
    );
  });

  test("rename on a dotted class or its style rewrites every use of the class and the style", () => {
    for (const occurrence of [2, 4]) {
      const edits = renameAt(source, "panel", occurrence, "card");
      expect(edits.map((e) => e.at).sort()).toEqual([...classes, styleName].sort());
      expect(edits.every((e) => e.newText === "card")).toBe(true);
    }
  });

  test("a class on a line that continues an element links to its style", () => {
    const wrapped = `layout hud {
  column {
    button
      .panel
      "Use"
  }
}
define style.hud {
  (>> panel) {
    background_color = "black"
  }
}
`;
    expect(referencesAt(wrapped, "panel", 1, true)).toEqual(["3:7", "7:13"]);
    expect(referencesAt(wrapped, "panel", 2, true)).toEqual(["3:7", "7:13"]);
  });

  test("go to definition on a dotted class reaches the style", () => {
    const { documents, workspace } = makeWorkspace(source);
    for (const occurrence of [1, 3]) {
      const { references } = getReferences(
        documents.get(URI),
        documents.tree(URI),
        undefined,
        workspace,
        posAt(source, "panel", occurrence),
        {
          searchOtherFiles: true,
          includeDeclaration: true,
          excludeUses: true,
          includeInterdependent: false,
          includeLinks: false,
        },
      );
      expect(
        (references ?? []).map(
          (r) => `${r.range.start.line}:${r.range.start.character}`,
        ),
      ).toEqual([styleName]);
    }
  });

  test("a dotted class on a component call links to its style too", () => {
    const called = `component card(n) {
  text "{n}"
}
layout hud {
  column {
    card(1).panel
  }
}
define style.hud {
  (>> panel) {
    background_color = "black"
  }
}
`;
    expect(referencesAt(called, "panel", 1, true)).toEqual(["5:12", "8:13"]);
    expect(referencesAt(called, "panel", 2, true)).toEqual(["5:12", "8:13"]);
  });

  test("an element's name links to the style of its name too", () => {
    const named = `layout hud {
  backdrop { text "a" }
}
define style.hud {
  (>> backdrop) {
    background_color = "black"
  }
}
`;
    expect(referencesAt(named, "backdrop", 1, true)).toEqual(["1:2", "3:13"]);
    expect(referencesAt(named, "backdrop", 2, true)).toEqual(["1:2", "3:13"]);
  });
});
