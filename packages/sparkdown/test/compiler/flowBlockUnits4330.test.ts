import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { getDocumentLintFacts } from "../../src/compiler/lint/luauLintFacts";
import { bodyLocalsOf, LOCAL_BY_NAME } from "../../src/compiler/typecheck/bridge/bodyLocals";
import { readDocumentUnits } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import type { LuauAstUnit } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { compileTyped } from "../typecheck/compiledTypes";
import { parseSource } from "./grammarSnapshot";

const URI = "inmemory:///main.sd";

interface Reading {
  units: Record<string, string[]>;
  reach: Record<string, string>;
  scope: Record<string, string>;
  lintScope: string[];
}

function read(text: string): Reading {
  const tree = parseSource(text);
  const units = readDocumentUnits(tree, text);
  const said = ({ from, to }: { from: number; to: number }) => text.slice(from, to).trim();
  const statements = (unit: LuauAstUnit) => [
    ...new Set(unit.statements.flatMap(({ nodes }) => nodes.map(said)).filter((statement) => !/^(scene|branch)\b/.test(statement))),
  ];
  const lineStarts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)];
  const locals = bodyLocalsOf(tree, () => text);
  const parameters = [...text.matchAll(/^\s*(?:scene|branch) \w+\((.*)\)$/gm)].flatMap(([, list]) => list!.split(", "));
  const uses = [...text.matchAll(/\{(\w+)\}/g)];
  const { uncertainGlobalUses } = getDocumentLintFacts(tree, text, lineStarts, units);
  return {
    units: Object.fromEntries([["", units.prelude], ...units.flows.map((unit) => [said(unit.header!), unit] as const)].map(([header, unit]) => [header, statements(unit as LuauAstUnit)])),
    reach: Object.fromEntries(units.flowRanges.map(({ from, to }) => [text.slice(from).trimStart().split("\n")[0], text.slice(from, to).trimEnd().split("\n").at(-1)!.trim()])),
    scope: Object.fromEntries(uses.map(({ 0: use, index }) => [text.slice(text.lastIndexOf("\n", index) + 1, index).trim() || use, parameters.filter((name) => locals.answer(name, index) === LOCAL_BY_NAME).join(" ")])),
    lintScope: uses.filter(({ index }) => uncertainGlobalUses.has(index + 1)).map(({ index }) => text.slice(text.lastIndexOf("\n", index) + 1, index).trim()),
  };
}

const NESTED = `& local before = 1
Early {guest}
scene kitchen(guest)
  & local seen = 1
  Morning {guest}
  branch tea(cup)
    & local poured = 2
    Kettle {cup}
  end
  & local after = 3
  Evening {cup}
end
Late {guest}
& local last = 4
`;

describe("the unit and the parameters of a scene or branch", () => {
  test("reach to its `end`, a scene's parameters into its branch and a branch's no further", () => {
    expect(read(NESTED)).toEqual({
      units: {
        "": ["& local before = 1", "& local last = 4"],
        "scene kitchen(guest)": ["& local seen = 1", "& local after = 3"],
        "branch tea(cup)": ["& local poured = 2"],
      },
      reach: { "scene kitchen(guest)": "end", "branch tea(cup)": "end" },
      scope: { Early: "", Morning: "guest", Kettle: "guest cup", Evening: "guest", Late: "" },
      lintScope: ["Morning", "Kettle"],
    });
  });

  test("reach to the next `scene` header where the scene has no `end`", () => {
    const text = `scene kitchen(guest)
  & local seen = 1
  Morning {guest}
scene garden(host)
  & local walked = 2
  Outside {guest}
end
Late {guest}
& local last = 3
`;
    expect(read(text)).toEqual({
      units: {
        "": ["& local last = 3"],
        "scene kitchen(guest)": ["& local seen = 1"],
        "scene garden(host)": ["& local walked = 2"],
      },
      reach: { "scene kitchen(guest)": "Morning {guest}", "scene garden(host)": "end" },
      scope: { Morning: "guest", Outside: "host", Late: "" },
      lintScope: ["Morning"],
    });
  });

  test("reach to the next `branch` header where the branch has no `end`", () => {
    const text = `scene kitchen(guest)
  branch tea(cup)
    & local poured = 1
    Kettle {cup}
  branch toast(plate)
    & local buttered = 2
    Crumbs {cup}
  end
  & local after = 3
  Evening {cup}
end
Late {guest}
`;
    expect(read(text)).toEqual({
      units: {
        "": [],
        "scene kitchen(guest)": ["& local after = 3"],
        "branch tea(cup)": ["& local poured = 1"],
        "branch toast(plate)": ["& local buttered = 2"],
      },
      reach: { "scene kitchen(guest)": "end", "branch tea(cup)": "Kettle {cup}", "branch toast(plate)": "end" },
      scope: { Kettle: "guest cup", Crumbs: "guest plate", Evening: "guest", Late: "" },
      lintScope: ["Kettle"],
    });
  });

  test("reach to the header of a branch written inside a branch, outside every scene too", () => {
    const text = `branch tea(cup)
  & local poured = 1
  Kettle {cup}
  branch toast(plate)
    & local buttered = 2
    Crumbs {cup}
  end
  & local after = 3
  Evening {cup}
end
`;
    expect(read(text)).toEqual({
      units: { "": ["& local after = 3"], "branch tea(cup)": ["& local poured = 1"], "branch toast(plate)": ["& local buttered = 2"] },
      reach: { "branch tea(cup)": "Kettle {cup}", "branch toast(plate)": "end" },
      scope: { Kettle: "cup", Crumbs: "plate", Evening: "" },
      lintScope: ["Kettle"],
    });
  });

  test("reach to the end of the file where nothing closes the scene", () => {
    const text = `scene kitchen(guest)
  Morning {guest}
  branch tea(cup)
    Kettle {cup}
  end
  & local after = 1
  Evening {guest}
`;
    const { units, reach, scope } = read(text);
    expect(units["scene kitchen(guest)"]).toEqual(["& local after = 1"]);
    expect(reach).toEqual({ "scene kitchen(guest)": "Evening {guest}", "branch tea(cup)": "end" });
    expect(scope).toEqual({ Morning: "guest", Kettle: "guest cup", Evening: "guest" });
  });

  test("are not changed by an `end` that closes nothing", () => {
    const text = `scene kitchen(guest)
  Morning {guest}
end
end
& local between = 1
Late {guest}
scene garden(host)
  & local walked = 2
  Outside {host}
end
`;
    expect(read(text)).toEqual({
      units: { "": ["& local between = 1"], "scene garden(host)": ["& local walked = 2"] },
      reach: { "scene kitchen(guest)": "end", "scene garden(host)": "end" },
      scope: { Morning: "guest", Late: "", Outside: "host" },
      lintScope: ["Morning", "Outside"],
    });
  });
});

test("the type of a parameter holds to the end of a scene without an `end`, and on no line below it", async () => {
  const text = `---
typecheck: strict
---
store guest = "Bunny"
scene kitchen(guest: number)
  & local seen: string = guest
scene garden
  & local host: string = guest
end
local last: string = guest
`;
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = await compileTyped(compiler, URI);
  const mismatches = (program.diagnostics?.[URI] ?? []).filter(({ code }) => code === "TypeMismatch");
  expect(mismatches.map(({ range }) => range.start.line)).toEqual([5]);
});
