import { afterEach, describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { faithfulBudget } from "@impower/sparkdown/src/compiler/utils/planRoute";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";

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
  return requireChunks(compiler.compile({ textDocument: { uri: URI } }).program);
};

const newGame = (program: unknown) =>
  new Game({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const TWICE = [
  "store hits = 0",
  "",
  "scene start",
  "  & pick(1)",
  "  & pick(2)",
  "  After {hits}.",
  "end",
  "",
  "function pick(n)",
  "  if n == 2 then",
  "    hits = hits + 10",
  "  else",
  "    hits = hits + 1",
  "  end",
  "end",
  "",
].join("\n");

const nodes = faithfulBudget.nodes;

afterEach(() => {
  faithfulBudget.nodes = nodes;
});

describe("the fallback planner runs each node by the verdicts it records", () => {
  test("a site visited again after a mid-route fork takes the verdict decided there, not the one an earlier visit took", () => {
    const program = compileSrc(TWICE);
    const root = program.chunks!;
    const at = (line: number) => root.addressAt(URI, line - 1)!;
    faithfulBudget.nodes = 0;
    const route = newGame(program).searchRoute("start", at(6));
    expect(route?.fallback).toBe(true);
    expect(route!.decisions.map((d) => d.kind === "condition" && d.value)).toEqual([false, true]);
    const lines = route!.steps.map((step) => root.locationOf(step.address)?.startLine);
    const visits = lines.filter((line, i) => line !== lines[i - 1]);
    expect(visits.filter((line) => line === 12)).toHaveLength(1);
    expect(visits.filter((line) => line === 10)).toHaveLength(1);
    expect(visits.indexOf(12)).toBeLessThan(visits.indexOf(10));
  }, 120_000);
});
