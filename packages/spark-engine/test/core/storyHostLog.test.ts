import { expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const compileSrc = (src: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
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
  return requireChunks(compiler.compile({ textDocument: { uri: URI } }).program);
};

test("a game hands a script's log to its log option, a declaration's included", () => {
  const program = compileSrc('store logged = log("declared")\n\nscene start\n  Hello.\nend\n');
  const logged: [unknown, string][] = [];
  const game = gameUnderTest({
    program: program as any,
    log: (message: unknown, severity: string) => {
      logged.push([message, severity]);
    },
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...args: any[]) => {
      fn(...args);
      return 0;
    }) as any,
  } as any);
  expect(game).toBeInstanceOf(Game);
  expect(logged).toEqual([["declared", "info"]]);
});
