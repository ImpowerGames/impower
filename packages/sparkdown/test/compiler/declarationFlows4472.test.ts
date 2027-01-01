import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const open = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  return compiler;
};

const flowsOf = (compiler: SparkdownCompiler) => {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return {
    spans: program.sceneSpans?.[URI] ?? [],
    ends: program.flowEnds?.[URI] ?? [],
    paths: [program.sceneLocations, program.branchLocations, program.labelLocations].flatMap((locations) => Object.keys(locations ?? {})),
    stores: Object.keys(program.storeTypes ?? {}),
  };
};

const NAMELESS_BRANCH = lines(
  "scene kitchen(guest)",
  "  Evening.",
  "  branch ",
  "    The kettle sings.",
  "  end",
  "  You sit down.",
  "  label seated",
  "  Night.",
  "end",
);

const CASES: [what: string, text: string, flows: ReturnType<typeof flowsOf>][] = [
  [
    "a branch header without a name",
    NAMELESS_BRANCH,
    { spans: [[0, 8]], ends: [[2, 4], [0, 8]], paths: ["kitchen", "kitchen.seated"], stores: [] },
  ],
  [
    "a scene header without a name between two named scenes",
    lines("scene a", "  A.", "scene ", "  label mid", "  branch tea", "    Tea.", "  end", "end", "scene c", "  C.", "end"),
    { spans: [[0, 1], [2, 7], [8, 10]], ends: [[4, 6], [2, 7], [8, 10]], paths: ["a", "c", "tea", "mid"], stores: [] },
  ],
  [
    "a scene closed by the next `scene` header, or by the end of the file",
    lines("scene a", "  A.", "", "scene b", "  label low"),
    { spans: [[0, 2], [3, 5]], ends: [], paths: ["a", "b", "b.low"], stores: [] },
  ],
  [
    "a branch closed by the next `branch` header",
    lines("scene a", "  branch x", "    X.", "  branch y", "    label deep", "  end", "  label shallow", "end"),
    { spans: [[0, 7]], ends: [[3, 5], [0, 7]], paths: ["a", "a.x", "a.y", "a.y.deep", "a.shallow"], stores: [] },
  ],
  [
    "a stray `end` after a closed scene",
    lines("scene a", "  A.", "end", "end", "store cups: number = 1", "scene b", "  label low", "end"),
    { spans: [[0, 2], [5, 7]], ends: [[0, 2], [5, 7]], paths: ["a", "b", "b.low"], stores: ["cups"] },
  ],
  [
    "a branch outside every scene",
    lines("branch x", "  label in_x", "end", "store cups: number = 1", "scene a", "  A.", "end"),
    { spans: [[4, 6]], ends: [[0, 2], [4, 6]], paths: ["a", "x", "x.in_x"], stores: ["cups"] },
  ],
  [
    "typed stores below the label of a `choose` outside every scene and below the next scene",
    lines("choose", "  * Go", "    Went.", "then", "  label top", "  Night.", "end", "store x: number = 1", "scene a", "  A.", "end", "store y: number = 1"),
    { spans: [[8, 10]], ends: [[8, 10]], paths: ["a", "top"], stores: ["x", "y"] },
  ],
  [
    "a typed store below a `label` line above the first scene",
    lines("label top", "store x: number = 1", "scene a", "  A.", "end"),
    { spans: [[2, 4]], ends: [[2, 4]], paths: ["a", "top"], stores: ["x"] },
  ],
];

describe("the scenes and branches of the declaration index", () => {
  test.each(CASES)("%s", (_what, text, flows) => {
    expect(flowsOf(open(text))).toEqual(flows);
  });
});

describe("after an edit, the index answers as a fresh compile does", () => {
  test.each([
    ["the branch's `end` goes and comes back", "  end\n", ""],
    ["the scene's `end` goes and comes back", "Night.\nend\n", "Night.\n"],
    ["the branch gets a name and loses it", "  branch \n", "  branch tea\n"],
    ["the scene loses its name and gets it back", "scene kitchen(guest)", "scene "],
    ["a stray `end` comes and goes", "  You sit down.\n", "  end\n  You sit down.\n"],
  ])("when %s", (_what, before, after) => {
    const written = NAMELESS_BRANCH + lines("scene hall", "  label door", "end", "store cups: number = 1");
    const at = written.indexOf(before);
    const edited = written.slice(0, at) + after + written.slice(at + before.length);
    const compiler = open(written);
    flowsOf(compiler);
    const edit = (version: number, text: string, from: string, to: string) => {
      const position = (offset: number) => {
        const above = text.slice(0, offset).split("\n");
        return { line: above.length - 1, character: above.at(-1)!.length };
      };
      compiler.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges: [{ range: { start: position(at), end: position(at + from.length) }, text: to }],
      });
      return flowsOf(compiler);
    };
    expect(edit(2, written, before, after)).toEqual(flowsOf(open(edited)));
    expect(edit(3, edited, after, before)).toEqual(flowsOf(open(written)));
  });
});
