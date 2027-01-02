import { afterEach, expect } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { faithfulBudget, lastSearchStats } from "@impower/sparkdown/src/route";
import type {
  PreviewRoute,
  ScriptSource,
} from "../../src/game/core/types/PreviewRoute";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const compileSrc = (src: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const result = compiler.compile({ textDocument: { uri: URI } });
  return { compiler, program: requireChunks(result.program) };
};

const newGame = (program: unknown) =>
  gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const AGAIN = " again";

const nodes = faithfulBudget.nodes;

afterEach(() => {
  faithfulBudget.nodes = nodes;
});

export const planners = [
  ["the search that forces as few conditions as it can", nodes],
  ["the search that falls back on any verdict", 0],
] as const;

interface Planned {
  readonly decisions: PreviewRoute["decisions"];
  readonly route: readonly string[];
  readonly steps: number;
  readonly fallback: boolean;
}

export const planned = (
  lines: readonly string[],
  target: string,
  pins: readonly string[],
  budget: number,
  played: readonly string[] = [],
): Planned => {
  const lineOf = (text: string) => {
    const line = lines.findIndex((l) => l.includes(text));
    expect(line).toBeGreaterThanOrEqual(0);
    return line;
  };
  const { compiler, program } = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
  const offersOf = (options: readonly string[]) =>
    options.map((option) => ({
      uri: URI,
      line: lineOf(option.replace(AGAIN, "")),
      offer: option.endsWith(AGAIN) ? 2 : 1,
    }));
  game.setRoutePins(offersOf(pins));
  game.setPlayedChoices(offersOf(played));
  game.setStartFrom({ file: URI, line: lineOf(target) });
  faithfulBudget.nodes = budget;
  game.simulate();
  expect(game.simulation).toBe("success");
  const source: ScriptSource = {
    lineText: (uri, at) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri) => compiler.structureOf(uri),
    alternator: (uri, line, column) =>
      alternatorAt(compiler.documents, uri, line, column),
  };
  const route: PreviewRoute = game.previewRouteOf(game.plannedRoute, source);
  return {
    decisions: route.decisions,
    route: route.decisions.map(({ kind, text }) => `${kind} ${text.trim()}`),
    steps: lastSearchStats.stepsUsed,
    fallback: game.plannedRoute.fallback === true,
  };
};

export const scene = (...body: readonly string[]) => [
  "store no = false",
  "store away = false",
  "store flag = false",
  "scene start",
  ...body,
  "end",
  "",
];
