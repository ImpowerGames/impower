import { describe, expect, test } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { ScriptSource } from "../../src/game/core/types/PreviewRoute";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const routeTo = (lines: string[], target: string, pinned: string[]) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: lines.join("\n"), version: 1, languageId: "sparkdown" },
    ],
  } as never);
  const program = requireChunks(compiler.compile({ textDocument: { uri: URI } }).program);
  const game: any = gameUnderTest({ program, now: () => 0 } as any);
  const lineOf = (text: string) => lines.findIndex((line) => line.trim() === text);
  game.setRoutePins(pinned.map((option) => ({ uri: URI, line: lineOf(option), offer: 1 })));
  game.setStartFrom({ file: URI, line: lineOf(target) });
  game.simulate();
  expect(game.simulation).toBe("success");
  const source: ScriptSource = {
    lineText: (uri, at) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri) => compiler.structureOf(uri),
    alternator: (uri, line, column) => alternatorAt(compiler.documents, uri, line, column),
  };
  return game
    .previewRouteOf(game.plannedRoute, source)
    .decisions.map((d: any) => [d.kind, d.text.trim(), Boolean(d.notFollowed)]);
};

const indented = (lines: string[], by: string) => lines.map((line) => `${by}${line}`);

const script = (block: (options: string[]) => string[], label: string[]) => [
  "store yes = true",
  "store no = false",
  "store one = 1",
  "scene start",
  "  choose",
  "    * [Stay.]",
  "      Stayed.",
  ...indented(
    block(["* [Horse.]", ...indented(label, "  "), "  Rode.", "* [Mule.]", ...indented(label.map((line) => `${line}_mule`), "  "), "  Trotted."]),
    "    ",
  ),
  "    * [Leave.]",
  "  end",
  "  After.",
  "end",
  "",
];

const arm = (head: string, others: string[]) => (options: string[]) => [
  head,
  ...others.flatMap((mark) => [`  ${mark}`, "    * [Other.]"]),
  "  |",
  ...indented(options, "    "),
  "end",
];

describe("a pin on an option that a `label` names inside a block of a `choose`", () => {
  test.each<[string, (options: string[]) => string[]]>([
    ["an `if` that holds", (options) => ["if yes then", ...indented(options, "  "), "end"]],
    ["an `if` that does not hold", (options) => ["if no then", ...indented(options, "  "), "end"]],
    ["an `elseif`", (options) => ["if no then", "  * [Other.]", "elseif no then", ...indented(options, "  "), "end"]],
    ["an `else`", (options) => ["if yes then", "  * [Other.]", "else", ...indented(options, "  "), "end"]],
    ["a `do`", (options) => ["do", ...indented(options, "  "), "end"]],
    ["a `for`", (options) => ["for i = 1, 2 do", ...indented(options, "  "), "end"]],
    ["the second arm of a `cycle`", arm("cycle", ["|"])],
    ["the second arm of a `shuffle`", arm("shuffle", ["|"])],
    ["an arm of a `match`", (options) => ["match one", "  | 1 =>", "    * [Other.]", "  | 2 =>", ...indented(options, "    "), "end"]],
  ])("is followed as it is without the label, in %s", (_, block) => {
    for (const option of ["Horse.", "Mule."]) {
      for (const target of ["After.", option === "Horse." ? "Rode." : "Trotted."]) {
        const pinned = [`* [${option}]`];
        const labelled = routeTo(script(block, ["label ride"]), target, pinned);
        expect(labelled).toEqual(routeTo(script(block, []), target, pinned));
        expect(labelled.at(-1)).toEqual(["pinned", option, false]);
      }
    }
  }, 120_000);
});
