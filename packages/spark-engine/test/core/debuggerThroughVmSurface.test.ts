import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Game } from "../../src/game/core/classes/Game";
import { storyReachesIn } from "../harness/storyReaches";
import { gameUnderTest } from "../harness/gameUnderTest";

const HERE = dirname(fileURLToPath(import.meta.url));

const GAME = join(HERE, "../../src/game/core/classes/Game.ts");

const SURFACE = join(HERE, "../../src/game/core/classes/GameSurface.ts");

const HOSTS = join(HERE, "../../src/game/core/classes/gameCollaborators.ts");

const BREAKPOINTS = join(HERE, "../../src/game/core/debug/BreakpointRegistry.ts");

const INSPECTOR = join(HERE, "../../src/game/core/debug/DebugInspector.ts");

const RUNNER = join(HERE, "../../src/game/core/execution/StoryRunner.ts");

const COMPILER = join(HERE, "../../../sparkdown/src/compiler/SparkdownCompiler.ts");

const MAIN = "file:///local/main.sd";

const DEBUGGER = [
  "setBreakpoints",
  "setFunctionBreakpoints",
  "setDataBreakpoints",
  "step",
  "getEvaluationContext",
  "getEvaluationValues",
  "getVarVariables",
  "getBuiltinVariables",
  "getDefineVariables",
  "getTempVariables",
  "setVariable",
  "setChildVariable",
  "getChildVariables",
  "getThreads",
  "getStackTrace",
];

const STORY_RUNNER = [
  "step",
  "stepWithinBudget",
  "advance",
  "runInstruction",
  "finishStep",
  "insideSteppedFrame",
];

const DEBUG_INSPECTOR = [
  "stopHeldAt",
  "stoppedDepth",
  "getEvaluationContext",
  "getEvaluationValues",
  "plainValue",
  "currentThread",
  "frameScope",
  "debugFrames",
  "getVarVariables",
  "getBuiltinVariables",
  "globalVariables",
  "getTempVariables",
  "setVariable",
  "setChildVariable",
  "originTable",
  "getChildVariables",
  "refInfo",
  "getThreads",
  "getStackTrace",
];

const BREAKPOINT_REGISTRY = ["resolve", "setLines", "setFunctions", "setData", "entryCode", "watchedCells", "watchedInSave"];

const VM_CLASS_MODULES = [
  "ts-vm/Value",
  "ts-vm/Object",
  "ts-vm/PushPop",
  "ts-vm/CallStack",
  "ts-vm/VariablesState",
  "ts-vm/ProgramStoryState",
];

const importedModules = (text: string): string[] =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map((file) => file.fileName.replace(/^@impower\/sparkdown\/src\//, ""));

const SOURCE = [
  "store gold = 1",
  "store party = {\"Ada\", \"Lin\"}",
  "store where = -> start",
  "scene main",
  "  local bag = {\"rope\"}",
  "  local count = 2",
  "  gold = gold + count",
  "  Gold {gold}.",
  "  done",
  "end",
  "scene start",
  "  -> main",
  "end",
  "",
].join("\n");

const gameOf = (text: string): Game => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  const program = compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
  return gameUnderTest({
    program,
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
  } as never);
};

const pausedGame = (text: string, line: number) => {
  const game = gameOf(text);
  const hits: unknown[] = [];
  game.connection.outgoing.addListener("game/hitBreakpoint", (m) => {
    hits.push(m);
  });
  game.setBreakpoints([{ file: MAIN, line }]);
  game.start();
  for (let i = 0; i < 12 && hits.length === 0; i += 1) {
    game.continue();
  }
  expect(hits.length).toBeGreaterThan(0);
  return { game, hits };
};

const unreachableStory = (game: Game): void => {
  Object.defineProperty(game.vm, "story", {
    get: () => {
      throw new Error("the debugger reached the story inside the game's VM");
    },
  });
};

const shown = (variables: { name: string; value: string }[]) =>
  Object.fromEntries(variables.map((v) => [v.name, v.value]));

describe("the debugger reaches the story VM through its surface", () => {
  test("lists threads, frames and variables, names a scene reference, changes values, steps and stops on a data breakpoint with the story out of reach", () => {
    const { game, hits } = pausedGame(SOURCE, 5);
    unreachableStory(game);
    const thread = game.getThreads()[0]!;
    expect(thread.name).toBe("main");
    const trace = game.getStackTrace(thread.id);
    expect(trace.stackFrames.map((frame) => frame.name)).toEqual(["main"]);
    const frame = trace.stackFrames[0]!.id;
    expect(shown(game.getTempVariables(thread.id, frame))).toEqual({ bag: "{...}" });
    const bag = game.getTempVariables(thread.id, frame).find((v) => v.name === "bag")!;
    expect(shown(game.getChildVariables(bag.variablesReference))).toEqual({ "1": "\"rope\"" });
    game.setChildVariable(bag.variablesReference, "1", "\"lamp\"");
    const party = game.getVarVariables().find((v) => v.name === "party")!;
    expect(shown(game.getChildVariables(party.variablesReference))).toEqual({
      "1": "\"Ada\"",
      "2": "\"Lin\"",
    });
    expect(game.setVariable("vars", "gold", "10")).toMatchObject({ name: "gold", value: "10" });
    expect(game.getEvaluationContext().gold).toBe(10);
    expect(game.getVarVariables().find((v) => v.name === "where")).toMatchObject({
      value: "-> start",
      type: "function",
      variablesReference: 0,
    });
    expect(game.getEvaluationContext().where).toBe("-> start");
    expect(JSON.parse(JSON.stringify(game.getEvaluationContext(thread.id, frame, "bag")))).toEqual({
      bag: { "1": "lamp" },
    });
    game.setBreakpoints([]);
    game.step("over");
    expect(shown(game.getTempVariables())).toEqual({ bag: "{...}", count: "2" });
    game.setVariable("temps", "count", "5");
    expect(game.setDataBreakpoints([{ dataId: "gold" }])[0]!.verified).toBe(true);
    const before = hits.length;
    game.continue();
    expect(hits.length).toBe(before + 1);
    expect(shown(game.getVarVariables())["gold"]).toBe("15");
  });

  test("names the thread and frame by the flow the story was moved to before it runs there", () => {
    const game = gameOf(
      ["scene start", "  From start.", "  done", "end", "scene other", "  From other.", "  done", "end", ""].join("\n"),
    );
    game.start();
    expect(game.getThreads().map((thread) => thread.name)).toEqual(["start"]);
    game.jumpToFlow("other");
    unreachableStory(game);
    const thread = game.getThreads()[0]!;
    expect(thread.name).toBe("other");
    expect(game.getStackTrace(thread.id).stackFrames.map((frame) => frame.name)).toEqual(["other"]);
  });

  test("keeps the frames' own names when a loaded story stands at the end of a function's body", () => {
    const source = [
      "function say()",
      '  display({ text = "Hi." })',
      "end",
      "scene start",
      "  if true",
      "    & say()",
      "  end",
      "  After.",
      "end",
      "",
    ].join("\n");
    const game = gameOf(source);
    game.start();
    const loaded = gameOf(source);
    expect(loaded.load(game.save())).toBe(true);
    const vm = (loaded as unknown as { _vm: { standing(): { status: string; at: unknown } } })._vm;
    expect(vm.standing()).toMatchObject({ status: "ready", at: null });
    unreachableStory(loaded);
    const thread = loaded.getThreads()[0]!;
    expect(thread.name).toBe("say");
    expect(loaded.getStackTrace(thread.id).stackFrames.map((frame) => frame.name)).toEqual(["say", "start"]);
  });

  test("changes an entry of a table that Set Value wrote", () => {
    const { game } = pausedGame(SOURCE, 5);
    unreachableStory(game);
    const thread = game.getThreads()[0]!;
    const frame = game.getStackTrace(thread.id).stackFrames[0]!.id;
    const bag = game.setVariable("temps", "bag", "{ a = 1 }", thread.id, frame);
    game.setChildVariable(bag.variablesReference, "a", "2");
    const party = game.setVariable("vars", "party", "{ b = 1 }");
    game.setChildVariable(party.variablesReference, "b", "3");
    expect(JSON.parse(JSON.stringify(game.getEvaluationContext(thread.id, frame, "bag")))).toEqual({ bag: { a: 2 } });
    expect(JSON.parse(JSON.stringify(game.getEvaluationContext(thread.id, frame, "party")))).toEqual({
      party: { b: 3 },
    });
  });

  test("the game's breakpoints, stepping, threads, frames and variables reach no story", () => {
    expect(storyReachesIn(readFileSync(GAME, "utf8"), DEBUGGER)).toEqual([]);
    expect(storyReachesIn(readFileSync(SURFACE, "utf8"), DEBUGGER)).toEqual([]);
    expect(readFileSync(HOSTS, "utf8")).not.toMatch(/ProgramStory|programStory|[.]story[.]|ts-vm/);
    expect(storyReachesIn(readFileSync(RUNNER, "utf8"), STORY_RUNNER)).toEqual([]);
    expect(storyReachesIn(readFileSync(INSPECTOR, "utf8"), DEBUG_INSPECTOR)).toEqual([]);
    expect(storyReachesIn(readFileSync(BREAKPOINTS, "utf8"), BREAKPOINT_REGISTRY)).toEqual([]);
  });

  test("the game imports no class of the VM's values, call stack or state", () => {
    for (const file of [GAME, SURFACE, HOSTS, RUNNER, INSPECTOR, BREAKPOINTS]) {
      expect(importedModules(readFileSync(file, "utf8")).filter((module) => VM_CLASS_MODULES.includes(module))).toEqual(
        [],
      );
    }
  });

  test("the compiler leaves the progress of the stories it runs to the surface", () => {
    expect(importedModules(readFileSync(COMPILER, "utf8"))).not.toContain("../../ts-vm/ExecutionWatch");
  });
});
