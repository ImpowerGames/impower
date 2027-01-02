import { afterEach, describe, expect, test } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { shuffleDraws } from "@impower/sparkdown/src/ts-vm/evaluation";
import type { ScriptSource } from "../../src/game/core/types/PreviewRoute";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const indented = (lines: string[], by = "  ") => lines.map((line) => `${by}${line}`);

const SECOND_ARM_OF_A_SHUFFLE = (options: string[]) => ["shuffle", "  |", "    * [Other.]", "  |", ...indented(options, "    "), "end"];

const BLOCKS: [string, (options: string[]) => string[], number?][] = [
  ["an `if` that holds", (options) => ["if yes then", ...indented(options), "end"]],
  ["an `if` that does not hold", (options) => ["if no then", ...indented(options), "end"]],
  ["an `elseif`", (options) => ["if no then", "  * [Other.]", "elseif no then", ...indented(options), "end"]],
  ["an `else`", (options) => ["if yes then", "  * [Other.]", "else", ...indented(options), "end"]],
  ["a `do`", (options) => ["do", ...indented(options), "end"]],
  ["a `for`", (options) => ["for i = 1, 2 do", ...indented(options), "end"]],
  ["the second arm of a `cycle`", (options) => ["cycle", "  |", "    * [Other.]", "  |", ...indented(options, "    "), "end"]],
  ["the second arm of a `shuffle` that deals the first", SECOND_ARM_OF_A_SHUFFLE, 0],
  ["the second arm of a `shuffle` that deals the second", SECOND_ARM_OF_A_SHUFFLE, 1],
  ["an arm of a `match`", (options) => ["match one", "  | 1 =>", "    * [Other.]", "  | 2 =>", ...indented(options, "    "), "end"]],
];

const FORMS = {
  plain: (_name: string, text: string) => [`* ${text}`],
  underTheOption: (name: string, text: string) => [`* ${text}`, `  label ${name}`],
  afterTheMark: (name: string, text: string) => [`* label ${name}`, `  ${text}`],
};

type Form = keyof typeof FORMS;

const options = (form: Form) => [...FORMS[form]("horse", "[Horse.]"), "  Rode.", ...FORMS[form]("mule", "[Mule.]"), "  Trotted."];

const compiledScenes = (form: Form) => {
  const scenes = BLOCKS.map(([, block], index) => [
    index === 0 ? "scene start" : `scene menu_${index}`,
    "  choose",
    "    * [Stay.]",
    "      Stayed.",
    ...indented(block(options(form)), "    "),
    "    * [Leave.]",
    "  end",
    "  After.",
    "end",
  ]);
  const head = ["store yes = true", "store no = false", "store one = 1"];
  const lines = [...head, ...scenes.flat(), ""];
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: lines.join("\n"), version: 1, languageId: "sparkdown" },
    ],
  } as never);
  const program = requireChunks(compiler.compile({ textDocument: { uri: URI } }).program);
  const source: ScriptSource = {
    lineText: (uri, at) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri) => compiler.structureOf(uri),
    alternator: (uri, line, column) => alternatorAt(compiler.documents, uri, line, column),
  };
  const lineIn = (scene: number, text: string) => {
    const first = head.length + scenes.slice(0, scene).flat().length;
    return first + scenes[scene]!.findIndex((line) => line.trim() === text);
  };
  return (scene: number, option: string, name: string, target: string) => {
    const game: any = gameUnderTest({ program, now: () => 0 } as any);
    game.setRoutePins([{ uri: URI, line: lineIn(scene, FORMS[form](name, `[${option}]`)[0]!), offer: 1 }]);
    game.setStartFrom({ file: URI, line: lineIn(scene, target) });
    game.simulate();
    expect(game.simulation).toBe("success");
    return game
      .previewRouteOf(game.plannedRoute, source)
      .decisions.map((decision: any) => [decision.kind, decision.text.trim(), Boolean(decision.notFollowed)]);
  };
};

describe("a pin on an option that a `label` names inside a block of a `choose`", () => {
  let routes: Record<Form, ReturnType<typeof compiledScenes>> | undefined;

  afterEach(() => {
    shuffleDraws.next = null;
  });

  test.each(BLOCKS.map(([name, , dealt], scene) => [name, scene, dealt] as const))(
    "is followed as it is without the label, in %s",
    (_, scene, dealt) => {
      shuffleDraws.next = dealt === undefined ? null : () => dealt;
      routes ??= { plain: compiledScenes("plain"), underTheOption: compiledScenes("underTheOption"), afterTheMark: compiledScenes("afterTheMark") };
      for (const [option, name, told] of [["Horse.", "horse", "Rode."], ["Mule.", "mule", "Trotted."]] as const) {
        for (const target of ["After.", told]) {
          const route = routes.plain(scene, option, name, target);
          expect(route.at(-1)).toEqual(["pinned", option, false]);
          expect(routes.underTheOption(scene, option, name, target)).toEqual(route);
          expect(routes.afterTheMark(scene, option, name, target)).toEqual(route);
        }
      }
    },
    240_000,
  );
});
