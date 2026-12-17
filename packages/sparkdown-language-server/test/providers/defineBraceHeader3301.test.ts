import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test } from "vitest";
import { getFoldingRanges } from "../../src/utils/providers/getFoldingRanges";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { getSymbol } from "../../src/utils/providers/getSymbol";
import { formatSource } from "../formatter/formatSource";
import { complete } from "./completionHarness";

const URI = "file:///provider.sd";

function workspaceOf(source: string) {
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
  let index = -1;
  for (let i = 0; i < occurrence; i++) {
    index = source.indexOf(needle, index + 1);
  }
  const offset = index + 1;
  const before = source.slice(0, offset);
  return {
    line: before.split("\n").length - 1,
    character: offset - (before.lastIndexOf("\n") + 1),
  };
}

describe("Format Document on a brace define", () => {
  test("indents the body by block depth and keeps the closing `}` at the header's depth", () => {
    const source = [
      "define shadow.soft{",
      "layers {",
      "{ x = 0, y = 1, blur = 3 }",
      "        {x = 0, y = 4, blur = 8}",
      "}",
      "  timing {",
      "  delay = 0",
      "  }",
      "  (> text) {",
      "  a = 1",
      "  }",
      "      }",
      "",
    ].join("\n");
    expect(formatSource(source)).toBe(
      [
        "define shadow.soft {",
        "  layers {",
        "    { x = 0, y = 1, blur = 3 }",
        "    { x = 0, y = 4, blur = 8 }",
        "  }",
        "  timing {",
        "    delay = 0",
        "  }",
        "  (> text) {",
        "    a = 1",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("keeps a one-line define on one line", () => {
    expect(formatSource('define character.O as companion {   name = "O"   }\n')).toBe(
      'define character.O as companion { name = "O" }\n',
    );
  });

  test("indents a method's body inside the define's body", () => {
    const source = ["define Lamp {", "lit = false", "  toggle()", "      self.lit = not self.lit", "  end", "}", ""].join("\n");
    expect(formatSource(source)).toBe(
      ["define Lamp {", "  lit = false", "  toggle()", "    self.lit = not self.lit", "  end", "}", ""].join("\n"),
    );
  });

  test("compacts an empty body", () => {
    expect(formatSource("define character.empty {\n\n}\n")).toBe("define character.empty {}\n");
  });
});

describe("folding a brace define", () => {
  test("folds from the header to its `}`, and a block from its key to its `}`", () => {
    const source = [
      "define shadow.soft {",
      "  layers {",
      "    { x = 0, y = 1 }",
      "  }",
      "}",
      "",
    ].join("\n");
    const { documents } = workspaceOf(source);
    const folds = getFoldingRanges(
      documents.get(URI),
      documents.annotations(URI),
      undefined,
      documents.tree(URI),
    ).map((range) => [range.startLine, range.endLine]);
    expect(folds).toEqual(expect.arrayContaining([[0, 4], [1, 3]]));
  });
});

describe("a brace define inside a block", () => {
  test("folds from its header to its `}`", () => {
    const source = [
      "scene start",
      "  if true then",
      "    define character.other {",
      '      name = "Other"',
      "    }",
      "  end",
      "end",
      "",
    ].join("\n");
    const { documents } = workspaceOf(source);
    const folds = getFoldingRanges(documents.get(URI), documents.annotations(URI), undefined, documents.tree(URI)).map(
      (range) => [range.startLine, range.endLine],
    );
    expect(folds).toEqual(expect.arrayContaining([[2, 4]]));
  });
});

describe("a character's name in a brace define", () => {
  const source = ["define character.hero {", '  name = "Hero"', "  sub {", '    name = "Inner"', "  }", "}", ""].join("\n");

  test.each([
    ["a block named `name`", ["define character.hero {", '  name { "Inner" }', "}", ""]],
    ["a parenthesised key whose value reads `name`", ["define character.hero {", '  (> text) = name .. "Inner"', "}", ""]],
  ])("is not offered from %s", (_label, lines) => {
    const text = lines.join("\n");
    const { documents } = workspaceOf(text);
    expect(getSymbol(documents.get(URI), documents.tree(URI), posAt(text, "Inner")).canRename).not.toBe(true);
  });

  test("is renamed from the define's own `name`, not from a block's", () => {
    const { documents } = workspaceOf(source);
    const own = getSymbol(documents.get(URI), documents.tree(URI), posAt(source, "Hero"));
    const nested = getSymbol(documents.get(URI), documents.tree(URI), posAt(source, "Inner"));
    expect(own.canRename).toBe(true);
    expect(nested.canRename).not.toBe(true);
  });
});

describe("completion in a brace define header", () => {
  const program = {
    context: {
      character: {
        $default: {},
        companion: { $type: "character", $name: "companion" },
        hero: { $type: "character", $name: "hero" },
        O: { $type: "character", $name: "O", $extends: "companion" },
      },
      animation: { $default: {}, pulse: { $type: "animation", $name: "pulse" } },
      style: { $default: {}, card: { $type: "style", $name: "card" } },
      layout: { $default: {}, main: { $type: "layout", $name: "main" } },
    },
  } as any;

  test("offers kinds after `define `, each leaving a name position after its dot", () => {
    const { items } = complete("define @0\n", { program });
    const character = items.find((item) => item.label === "character");
    expect(character?.insertText).toBe("character.${1:name}");
    expect(items.map((item) => item.label)).toContain("character");
    expect(items.map((item) => item.label)).not.toContain("companion");
  });

  test("leaves out the kinds declared with their own keyword and offers the config kinds", () => {
    const { labels } = complete("define @0\n", { program });
    expect(labels).toContain("animation");
    expect(labels).toContain("style");
    expect(labels).not.toContain("layout");
  });

  test("offers nothing at the name after the dot", () => {
    expect(complete("define character.@0\n", { program }).labels).toEqual([]);
  });

  test("offers the defines of the header's kind after `as`", () => {
    const { labels } = complete("define character.X as @0\n", { program });
    expect(labels).toEqual(expect.arrayContaining(["O", "companion", "hero"]));
    expect(labels).not.toContain("pulse");
  });

  test("leaves the define's own name out of its parents after `as`", () => {
    const { labels } = complete("define character.hero as @0\n", { program });
    expect(labels).toEqual(expect.arrayContaining(["O", "companion"]));
    expect(labels).not.toContain("hero");
  });

  test.each([
    ["a field's block", "define synth.lead {\n  envelope {\n    a@0\n  }\n}\n", "attack", "volume"],
    ["a list entry's block", "define shadow.soft {\n  layers {\n    { b@0 }\n  }\n}\n", "blur", "layers"],
    [
      "a later list entry's block",
      "define shadow.soft {\n  layers {\n    { x = 0, y = 1, blur = 3 }\n    { b@0 }\n  }\n}\n",
      "blur",
      "layers",
    ],
  ])("offers the fields of %s inside it", (_label, text, offered, outer) => {
    const nested = {
      context: {
        synth: { $default: { volume: 1, envelope: { attack: 0, release: 0 } } },
        shadow: { $default: { layers: [{ x: 0, y: 0, blur: 0 }] } },
      },
    } as any;
    const { labels } = complete(text, { program: nested });
    expect(labels).toContain(offered);
    expect(labels).not.toContain(outer);
  });

  test("offers the body after the header", () => {
    const { items } = complete("define character.hero @0\n", { program });
    expect(items.map((item) => [item.label, item.insertText])).toEqual([["{", "{\n\t$0\n}"]]);
  });
});

describe("rename in a brace define", () => {
  const source = `define character.raffles {
  name = "RAFFLES"
}
raffles: Hello.
`;

  test("find-references on the dialogue cue reaches the name in the header", () => {
    const { documents, workspace } = workspaceOf(source);
    const { references } = getReferences(
      documents.get(URI),
      documents.tree(URI),
      undefined,
      workspace,
      posAt(source, "raffles", 2),
      {
        searchOtherFiles: false,
        includeDeclaration: true,
        includeInterdependent: false,
        includeLinks: false,
      },
    );
    const lines = (references ?? []).map((reference) => reference.range.start.line).sort();
    expect(lines).toContain(0);
    expect(lines).toContain(3);
  });

  test("renaming the name in the header rewrites its references", () => {
    const { documents, workspace } = workspaceOf(source);
    const edits = getRenameEdits(
      undefined,
      documents.get(URI),
      documents.tree(URI),
      undefined,
      workspace,
      "ravi",
      posAt(source, "raffles", 1),
    );
    const changed = (edits?.changes?.[URI] ?? []).map((edit) => [edit.range.start.line, edit.range.start.character, edit.newText]);
    expect(changed).toEqual(expect.arrayContaining([[0, 17, "ravi"], [3, 0, "ravi"]]));
  });

  test("renaming the dialogue cue rewrites the name in the header", () => {
    const { documents, workspace } = workspaceOf(source);
    const edits = getRenameEdits(
      undefined,
      documents.get(URI),
      documents.tree(URI),
      undefined,
      workspace,
      "ravi",
      posAt(source, "raffles", 2),
    );
    const changed = (edits?.changes?.[URI] ?? []).map((edit) => [edit.range.start.line, edit.range.start.character, edit.newText]);
    expect(changed).toEqual(expect.arrayContaining([[0, 17, "ravi"], [3, 0, "ravi"]]));
  });
});
