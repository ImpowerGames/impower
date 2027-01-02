import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getDefinition } from "../../src/utils/providers/getDefinition";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { getScriptReferences } from "../../src/utils/providers/getScriptReferences";

const MAIN = "file:///p/main.sd";
const OTHER = "file:///p/other.sd";

type Sources = Record<string, string>;

function workspaceOf(sources: Sources) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  for (const [uri, text] of Object.entries(sources)) {
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  }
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

type Place = [line: number, name: string, occurrence?: number, uri?: string];

const placeText = (uri: string, line: number, character: number) =>
  `${uri === MAIN ? "" : "other:"}${line + 1}:${character + 1}`;

function columnOf(source: string, line: number, name: string, occurrence: number) {
  const text = source.split("\n")[line - 1]!;
  let at = -1;
  for (const match of text.matchAll(new RegExp(`\\b${name}\\b`, "g"))) {
    if (occurrence-- === 1) at = match.index;
  }
  if (at < 0) throw new Error(`${name} is not on line ${line}: ${text}`);
  return at;
}

function answers(sources: Sources, [line, name, occurrence = 1, uri = MAIN]: Place) {
  const { documents, workspace } = workspaceOf(sources);
  const document = documents.get(uri);
  const tree = documents.tree(uri);
  const position = { line: line - 1, character: columnOf(sources[uri]!, line, name, occurrence) };
  const places = (locations: { uri: string; range: { start: { line: number; character: number } } }[] | undefined) =>
    (locations ?? []).map((l) => placeText(l.uri, l.range.start.line, l.range.start.character)).sort();
  const edits = getRenameEdits(undefined, document, tree, undefined, workspace, "renamed", position);
  return {
    definition: places(getDefinition(document, tree, undefined, workspace, position)),
    references: places(
      getReferences(document, tree, undefined, workspace, position, {
        includeDeclaration: true,
        searchOtherFiles: true,
        includeInterdependent: true,
        includeLinks: true,
      }).references,
    ),
    rename: places(
      Object.entries(edits?.changes ?? {}).flatMap(([changed, each]) =>
        each.map(({ range }) => ({ uri: changed, range })),
      ),
    ),
  };
}

function expectOneSymbol(source: string | Sources, header: Place, uses: Place[]) {
  const sources = typeof source === "string" ? { [MAIN]: source } : source;
  const at = ([line, name, occurrence = 1, uri = MAIN]: Place) =>
    placeText(uri, line - 1, columnOf(sources[uri]!, line, name, occurrence));
  const all = [header, ...uses].map(at).sort();
  for (const place of [header, ...uses]) {
    expect({ from: at(place), ...answers(sources, place) }).toEqual({
      from: at(place),
      definition: [at(header)],
      references: all,
      rename: all,
    });
  }
}

const SCRIPT_A = `scene start
  choose
    * Tea
      -> tea
    * Coffee
      -> coffee
  end
  branch tea
    The kettle sings.
  end
  branch coffee
    The grinder growls.
  end
end
`;

const SCRIPT_B = `scene start
  -> tea
  branch tea
    The kettle sings.
    -> coffee
  end
  branch coffee
    The grinder growls.
    -> tea
  end
end
`;

const SCRIPT_C = `scene start
  -> tea
  branch coffee
    -> tea
  end
  branch tea
    One.
    -> hall
  end
end
scene hall
  -> tea
  branch coffee
    -> tea
  end
  branch tea
    Two.
  end
end
`;

const SCRIPT_D = `scene start
  local function greet()
    return 1
  end
  You wait {greet()}.
  -> tea
  branch tea
    One.
  end
end
`;

const SCRIPT_E = `scene start
  -> beacon
  choose
    * Tea
      Kettle.
  then
    label beacon
    Done.
  end
  branch tea
    One.
    -> beacon
  end
end
`;

describe("provider · a scene's branches and labels are one symbol from every place they are named (#4474)", () => {
  test("script A: a second branch reached from a choice", () => {
    expectOneSymbol(SCRIPT_A, [8, "tea"], [[4, "tea"]]);
    expectOneSymbol(SCRIPT_A, [11, "coffee"], [[6, "coffee"]]);
  });

  test("script B: branches that jump to each other", () => {
    expectOneSymbol(SCRIPT_B, [3, "tea"], [[2, "tea"], [9, "tea"]]);
    expectOneSymbol(SCRIPT_B, [7, "coffee"], [[5, "coffee"]]);
  });

  test("script C: a branch of one scene is apart from the other scene's branch of the same name", () => {
    expectOneSymbol(SCRIPT_C, [6, "tea"], [[2, "tea"], [4, "tea"]]);
    expectOneSymbol(SCRIPT_C, [16, "tea"], [[12, "tea"], [14, "tea"]]);
    expectOneSymbol(SCRIPT_C, [11, "hall"], [[8, "hall"]]);
    expectOneSymbol(SCRIPT_C, [3, "coffee"], []);
    expectOneSymbol(SCRIPT_C, [13, "coffee"], []);
  });

  test("script D: a function declared inside the scene", () => {
    expectOneSymbol(SCRIPT_D, [7, "tea"], [[6, "tea"]]);
    expectOneSymbol(SCRIPT_D, [2, "greet"], [[5, "greet"]]);
  });

  test("script E: a label below a closed `choose`, jumped to from inside a branch", () => {
    expectOneSymbol(SCRIPT_E, [7, "beacon"], [[2, "beacon"], [12, "beacon"]]);
  });

  test("a branch or label with no `end` before the next header", () => {
    const source = `scene start
  -> coffee
  branch tea
    -> coffee
  branch coffee
    -> tea
  end
end
`;
    expectOneSymbol(source, [3, "tea"], [[6, "tea"]]);
    expectOneSymbol(source, [5, "coffee"], [[2, "coffee"], [4, "coffee"]]);
  });

  const LABELS = `scene start
  -> steep
  -> tea.steep
  -> start.steep
  -> start.tea.steep
  branch tea
    choose
      * label mint
        Mint
        Fresh.
    then
      label steep
      Done.
    end
    -> mint
    -> steep
    -> tea.mint
  end
  branch coffee
    label grind
    -> steep
    -> tea.steep
    You steeped {steep} times, {tea.steep} here.
  end
  choose
    * More
      -> done
  then
    label done
    -> grind
  end
end
scene hall
  -> start.steep
  -> start.tea.steep
  choose
    * Wait
      -> steep
  then
    label steep
    Here.
  end
end
`;

  test("a label inside a branch, named from the scene, its branches and another scene", () => {
    expectOneSymbol(LABELS, [12, "steep"], [
      [2, "steep"],
      [3, "steep"],
      [4, "steep"],
      [5, "steep"],
      [16, "steep"],
      [21, "steep"],
      [22, "steep"],
      [23, "steep"],
      [23, "steep", 2],
      [34, "steep"],
      [35, "steep"],
    ]);
    expectOneSymbol(LABELS, [8, "mint"], [[15, "mint"], [17, "mint"]]);
    expectOneSymbol(LABELS, [20, "grind"], [[30, "grind"]]);
  });

  test("a label after an option's mark and one under the option", () => {
    const source = `scene start
  -> sore
  choose
    * label sore // a note
      Ask
      label under
      Asked {sore} {under}.
      -> start.sore
    if sore > 0 then
      * label held
        Held
    end
  end
  -> under
  -> held
end
`;
    expectOneSymbol(source, [4, "sore"], [[2, "sore"], [7, "sore"], [8, "sore"], [9, "sore"]]);
    expectOneSymbol(source, [6, "under"], [[7, "under"], [14, "under"]]);
    expectOneSymbol(source, [10, "held"], [[15, "held"]]);
  });

  test("a `then` label of the scene and one of another scene with a name used before", () => {
    expectOneSymbol(LABELS, [29, "done"], [[27, "done"]]);
    expectOneSymbol(LABELS, [40, "steep"], [[38, "steep"]]);
  });

  test("a jump with a dotted path counts for every name on the path", () => {
    expectOneSymbol(LABELS, [6, "tea"], [
      [3, "tea"],
      [5, "tea"],
      [17, "tea"],
      [22, "tea"],
      [23, "tea"],
      [35, "tea"],
    ]);
    expectOneSymbol(LABELS, [1, "start"], [[4, "start"], [5, "start"], [34, "start"], [35, "start"]]);
  });

  test("a dotted jump from another script", () => {
    const sources = {
      [MAIN]: SCRIPT_B,
      [OTHER]: "scene hall\n  -> start.tea\n  -> tea\n  branch tea\n    Hi.\n  end\nend\n",
    };
    expectOneSymbol(sources, [3, "tea"], [[2, "tea"], [9, "tea"], [2, "tea", 1, OTHER]]);
    expectOneSymbol(sources, [4, "tea", 1, OTHER], [[3, "tea", 1, OTHER]]);
  });

  test("a jump that passes arguments, a tunnel, and a count written as a target", () => {
    const source = `scene start
  -> tea("mint")
  -> start.tea("rose")
  branch coffee
    -> tea("black") ->
    {TURNS_SINCE(-> tea)}
  end
  branch tea(kind)
    One {kind}.
  end
end
scene hall
  -> tea("green")
  branch tea(kind)
    Two {kind}.
  end
end
`;
    expectOneSymbol(source, [8, "tea"], [[2, "tea"], [3, "tea"], [5, "tea"], [6, "tea"]]);
    expectOneSymbol(source, [14, "tea"], [[13, "tea"]]);
    expectOneSymbol(source, [8, "kind"], [[9, "kind"]]);
  });

  test("a branch named like a scene is what its own scene jumps to", () => {
    const source = `scene start
  -> hall
  branch hall
    -> hall
  end
  branch coffee
    -> hall
  end
end
scene hall
  -> start.hall
end
scene porch
  -> hall
end
`;
    expectOneSymbol(source, [3, "hall"], [[2, "hall"], [4, "hall"], [7, "hall"], [11, "hall"]]);
    expectOneSymbol(source, [10, "hall"], [[14, "hall"]]);
  });

  test("a local that a jump reads is not the branch of the same name", () => {
    const source = `scene start
  -> tea
  branch tea
    One.
  end
end
scene hall(tea)
  -> tea
end
`;
    expectOneSymbol(source, [3, "tea"], [[2, "tea"]]);
    expectOneSymbol(source, [7, "tea"], [[8, "tea"]]);
    const shadowed = `scene start
  -> tea
  local tea = -> hall
  -> tea
  -> start.tea
  branch tea
    One.
  end
end
scene hall
  -> start.tea
end
`;
    expectOneSymbol(shadowed, [6, "tea"], [[2, "tea"], [5, "tea"], [11, "tea"]]);
    expectOneSymbol(shadowed, [3, "tea"], [[4, "tea"]]);
  });

  test.each([
    ["a parameter", "scene hall(start)\n  Two.\n  -> start.tea\n", 7],
    ["a local", "scene hall\n  local start = -> hall\n  -> start.tea\n", 8],
  ])("a dotted jump that starts with %s is not a jump to the branch it spells", (_what, hall, declared) => {
    const source = `scene start\n  -> tea\n  branch tea\n    One.\n  end\nend\n${hall}end\n`;
    expectOneSymbol(source, [1, "start"], []);
    expectOneSymbol(source, [3, "tea"], [[2, "tea"]]);
    expectOneSymbol(source, [declared, "start"], [[9, "start"]]);
    expect(answers({ [MAIN]: source }, [9, "tea"])).toEqual({ definition: [], references: [], rename: [] });
  });

  test("renaming a branch in one scene leaves the other scene as it was", () => {
    const { documents, workspace } = workspaceOf({ [MAIN]: SCRIPT_C });
    const edits = getRenameEdits(undefined, documents.get(MAIN), documents.tree(MAIN), undefined, workspace, "kettle", {
      line: 1,
      character: 5,
    });
    const lines = SCRIPT_C.split("\n");
    for (const { range, newText } of edits!.changes![MAIN]!) {
      const text = lines[range.start.line]!;
      lines[range.start.line] = text.slice(0, range.start.character) + newText + text.slice(range.end.character);
    }
    const hall = SCRIPT_C.indexOf("scene hall");
    expect(lines.join("\n")).toBe(SCRIPT_C.slice(0, hall).replaceAll("tea", "kettle") + SCRIPT_C.slice(hall));
  });
});

describe("provider · a script's own branch is not another script's scene of the same name (#4474)", () => {
  const OTHER_SOURCE = "scene tea\n  Hi.\nend\n";
  const scriptReferences = (main: string) =>
    getScriptReferences(workspaceOf({ [MAIN]: main, [OTHER]: OTHER_SOURCE }).workspace, undefined);

  test.each([
    ["the scene itself", "scene start\n  -> tea\n  branch tea\n    One.\n  end\nend\n"],
    [
      "another of its branches",
      "scene start\n  branch tea\n    One.\n  end\n  branch coffee\n    -> tea\n  end\nend\n",
    ],
    ["a branch above it", "scene start\n  branch coffee\n    -> tea\n  end\n  branch tea\n    One.\n  end\nend\n"],
  ])("a jump from %s stays in the script", (_from, main) => {
    expect(scriptReferences(main)).toEqual([]);
  });

  test("a dotted jump that starts with a parameter is no jump to the scene of that name", () => {
    const sources = {
      [MAIN]: "scene hall(tea)\n  -> tea.mint\nend\n",
      [OTHER]: "scene tea\n  branch mint\n    Hi.\n  end\nend\n",
    };
    expect(getScriptReferences(workspaceOf(sources).workspace, undefined)).toEqual([]);
  });

  test.each([
    ["a scene without that branch", "scene start\n  -> tea\nend\nscene hall\n  branch tea\n    One.\n  end\nend\n"],
    ["a branch of such a scene", "scene start\n  branch coffee\n    -> tea\n  end\nend\n"],
    ["a branch, with arguments", 'scene start\n  branch coffee\n    -> tea("mint")\n  end\nend\n'],
  ])("a jump from %s goes to the other script", (_from, main) => {
    expect(scriptReferences(main)).toEqual([{ from: MAIN, to: OTHER, divert: true }]);
  });
});
