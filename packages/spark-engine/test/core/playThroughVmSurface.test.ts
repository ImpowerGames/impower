import { plainText } from "@impower/sparkdown/src/display/storyParts";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { TOP_LEVEL_START } from "@impower/sparkdown/src/compiler/types";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { paramKey } from "@impower/sparkdown/src/program/startingValueLiterals";
import { Game } from "../../src/game/core/classes/Game";
import { beatText, seedOf } from "@impower/sparkdown/test/vmReads";
import { callInStory, gameUnderTest } from "../harness/gameUnderTest";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "../../src/game/core");

const MAIN = "file:///local/main.sd";

const MENU_STORY = [
  "scene start",
  "  First.",
  "  choose",
  "    * Left",
  "      Went left.",
  "    * Right",
  "      Went right.",
  "  end",
  "  Last.",
  "  fin",
  "end",
  "",
].join("\n");

const compiled = (text: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
};

const created = (
  program: SparkProgram,
  progress?: (game: Game, at: number | null) => void,
): Game =>
  gameUnderTest({
    program,
    progress,
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
  } as never);

const playing = (text: string): Game => {
  const game = created(compiled(text));
  game.start();
  return game;
};

const atSecond = <T>(second: number, work: () => T): T => {
  const now = vi.spyOn(Date, "now").mockReturnValue(second * 1000);
  try {
    return work();
  } finally {
    now.mockRestore();
  }
};

const errorsOf = (game: Game): string[] => {
  const errors: string[] = [];
  const reported = (game as any).Error.bind(game);
  (game as any).Error = (message: string, ...rest: unknown[]) => {
    errors.push(String(message));
    return reported(message, ...rest);
  };
  return errors;
};

const SPIN = [
  "function spin()",
  "  local n = 0",
  "  for i = 1, 4000 do",
  "    n = n + 1",
  "  end",
  "  return n",
  "end",
  "",
  "scene start",
  "  Ready.",
  "end",
  "",
].join("\n");

const EXPIRING = [
  'store check = assert(os.time() < 2, "expired initializer")',
  "scene start",
  "  Hello.",
  "end",
  "",
].join("\n");

const STAMPED = [
  "store stamp = os.time()",
  "scene start",
  "  A",
  "  Stamp {stamp}.",
  "end",
  "",
].join("\n");

const clickUntil = (game: Game, reached: () => boolean): void => {
  for (let guard = 0; guard < 20 && !reached(); guard += 1) {
    game.clickedToContinue();
  }
  expect(reached()).toBe(true);
};

const choosing = (game: Game) => () => game.vm.standing().status === "choosing";

const ended = (game: Game) => () => game.ending !== null;

const shownText = (game: Game): string => beatText(game.vm).trim();

describe("a game played through the story VM's surface", () => {
  test("takes the choice the menu shows, records it, and ends the story with fin", () => {
    const game = playing(MENU_STORY);
    clickUntil(game, choosing(game));
    const chosen = game.checkpoints.length;
    game.chosePathToContinue(1);
    expect(shownText(game)).toBe("Right");
    game.clickedToContinue();
    expect(shownText(game)).toBe("Went right.");
    expect(game.checkpoints.checkpointAt(chosen)?.runtime.ce.at(-1)).toEqual({
      options: ["Left", "Right"],
      selected: 1,
    });
    clickUntil(game, ended(game));
    expect(game.ending?.kind).toBe("fin");
    expect(JSON.parse(game.save()).ending).toBe("fin");
  });

  test("rewinds to the menu, shows its choices again and takes the other one", async () => {
    const game = playing(MENU_STORY);
    const chosen: { checkpoint: number; text: string }[] = [];
    game.connection.outgoing.addListener("*", (message: any) => {
      if (message.method === "game/chosePathToContinue") {
        chosen.push(message.params);
      }
    });
    clickUntil(game, choosing(game));
    game.chosePathToContinue(1);
    clickUntil(game, ended(game));
    const rolled = await game.rollBack("choice", chosen[0]!.checkpoint);
    expect(rolled).toMatchObject({
      moved: true,
      restored: { choices: ["Left", "Right"], chosen: 1 },
    });
    expect(choosing(game)()).toBe(true);
    game.chosePathToContinue(0);
    expect(chosen.map((made) => made.text)).toEqual(["Right", "Left"]);
    expect(shownText(game)).toBe("Left");
    game.clickedToContinue();
    expect(shownText(game)).toBe("Went left.");
    clickUntil(game, ended(game));
    expect(game.ending?.kind).toBe("fin");
  });

  test("jumps into a start scene with parameters, binding its starting values", () => {
    const program = compiled(["scene start(a)", "  At the start {a}.", "end", ""].join("\n"));
    const game = gameUnderTest({
      program,
      startingValues: { start: { [paramKey("a")]: "42" } },
      now: () => 0,
      setTimeout: (() => 0) as never,
      resolve: (path: string) => path,
      fetch: async () => "",
      log: () => {},
    } as never);
    game.jumpTo(TOP_LEVEL_START, true);
    const run = game.vm.run();
    expect(run.stop.kind === "beat" ? plainText(run.stop.beat.parts).trim() : run.stop.kind).toBe(
      "At the start 42.",
    );
  });

  test.each([
    ["with starting values", true],
    ["without starting values", false],
  ])("jumps to the story's beginning %s without beginning a turn", (_, withStartingValues) => {
    const program = compiled(
      ["scene start", "  -> main", "end", "scene main", "  Turn {count.turns()}.", "  done", "end", ""].join("\n"),
    );
    const game = gameUnderTest({
      program,
      now: () => 0,
      setTimeout: (() => 0) as never,
      resolve: (path: string) => path,
      fetch: async () => "",
      log: () => {},
    } as never);
    game.jumpTo(TOP_LEVEL_START, withStartingValues);
    const run = game.vm.run();
    expect(run.stop.kind === "beat" ? plainText(run.stop.beat.parts).trim() : run.stop.kind).toBe("Turn 0.");
  });

  test("plays through a library call that runs 40,000 callbacks while a breakpoint is set, and stops at the breakpoint", () => {
    const lines = [
      "store count = 0",
      "scene start",
      "  Ready.",
      "  & table.foreach(table.create(40000, 1), function(k, value) count = count + value end)",
      "  Count {count}.",
      "  After.",
      "end",
      "",
    ];
    const game = playing(lines.join("\n"));
    const hits: number[] = [];
    game.connection.outgoing.addListener("game/hitBreakpoint", (event: any) => {
      hits.push(event.params.location?.range.start.line);
    });
    game.startDebugging();
    expect(shownText(game)).toBe("Ready.");
    const after = lines.indexOf("  After.");
    const [breakpoint] = game.setBreakpoints([{ file: MAIN, line: after }]);
    expect(breakpoint?.verified).toBe(true);
    game.continue();
    expect(shownText(game)).toBe("Count 40000.");
    for (let turn = 0; turn < 4 && hits.length === 0 && !game.ending; turn += 1) {
      game.continue();
    }
    expect(hits).toEqual([after]);
  });

  test("refuses a choice the menu does not hold, leaving the menu showing", () => {
    const game = playing(MENU_STORY);
    clickUntil(game, choosing(game));
    expect(() => game.chosePathToContinue(2)).toThrow("choice out of range");
    expect(choosing(game)()).toBe(true);
  });
});

const SPARKDOWN = "@impower/sparkdown/src/";

const VM_INTERNALS = [
  /^ts-vm\//,
  /^program\/StepLimitExceeded$/,
];

const internalsImportedBy = (text: string): string[] =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map((file) => file.fileName)
    .filter((spec) => spec.startsWith(SPARKDOWN))
    .map((spec) => spec.slice(SPARKDOWN.length).replace(/\.(m?ts|m?js)$/, ""))
    .filter((module) => VM_INTERNALS.some((internal) => internal.test(module)));

const sourceOf = (file: string): string => readFileSync(join(CORE, file), "utf8");

const CORE_FILES = readdirSync(CORE, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts"))
  .map((name) => name.replaceAll(sep, "/"));

describe("play, choices, endings and checkpoints reach the story VM through its surface", () => {
  test.each(CORE_FILES)("%s imports no module of the VM's internals", (file) => {
    expect(internalsImportedBy(sourceOf(file))).toEqual([]);
  });

  test("checkpoint sizes come from the surface rather than from reading snapshots", () => {
    expect(existsSync(join(CORE, "utils/imageParts.ts"))).toBe(false);
  });

  test("a game exposes its VM and no story", () => {
    const game = created(compiled(SPIN));
    try {
      expect(["vm", "story", "programStory", "hookDirectStoryRuns"].filter((member) => member in game)).toEqual(["vm"]);
    } finally {
      game.destroy();
    }
  });
});

describe("the scan the check is held to", () => {
  test("names an import of the story, its state, its snapshots or the runtime, and passes the surface", () => {
    const text = [
      'import { ProgramStory } from "@impower/sparkdown/src/ts-vm/ProgramStory";',
      'import type { ProgramSnapshot } from "@impower/sparkdown/src/ts-vm/ProgramSnapshots";',
      'import { NullValue } from "@impower/sparkdown/src/ts-vm/Value";',
      'import type { Vm } from "@impower/sparkdown/src/vm";',
      'import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";',
    ].join("\n");
    expect(internalsImportedBy(text)).toEqual([
      "ts-vm/ProgramStory",
      "ts-vm/ProgramSnapshots",
      "ts-vm/Value",
    ]);
  });
});

describe("what the game hears of its story outside the VM's runs", () => {
  test("hears the progress of a function its story runs directly, as a layout's handler does", () => {
    const heard: (number | null)[] = [];
    const game = created(compiled(SPIN), (_game, at) => heard.push(at));
    try {
      heard.length = 0;
      callInStory(game, "spin");
      expect(heard.length).toBeGreaterThan(0);
    } finally {
      game.destroy();
    }
  });

  test("hears the progress of its story's direct runs after a program update replaces the story", () => {
    const heard: (number | null)[] = [];
    const game = created(compiled(SPIN), (_game, at) => heard.push(at));
    try {
      game.updateProgram(compiled(SPIN.replace("Ready.", "Ready again.")));
      heard.length = 0;
      callInStory(game, "spin");
      expect(heard.length).toBeGreaterThan(0);
    } finally {
      game.destroy();
    }
  });

  test("holds no weak reference to itself, which would keep it alive until the current job ends", () => {
    const targets: unknown[] = [];
    const Native = globalThis.WeakRef;
    globalThis.WeakRef = class<T extends object> extends Native<T> {
      constructor(target: T) {
        super(target);
        targets.push(target);
      }
    } as typeof WeakRef;
    let game: Game | undefined;
    try {
      game = created(compiled(SPIN));
    } finally {
      globalThis.WeakRef = Native;
    }
    try {
      expect(targets.includes(game)).toBe(false);
    } finally {
      game!.destroy();
    }
  });

  test("plays a story whose declarations raise an error only when the game starts, and reports the error once", () => {
    const program = atSecond(1, () => compiled(EXPIRING));
    const game = atSecond(3, () => created(program));
    expect(game.vm.global("check")).toEqual({ ok: true, value: null });
    const errors = errorsOf(game);
    game.start();
    clickUntil(game, () => shownText(game) === "Hello.");
    expect(errors).toEqual(["expired initializer"]);
  });

  test("leaves an error the compile already reported at the value to the compile", () => {
    const game = created(compiled(EXPIRING.replace(/assert.*/, "1 - nil")));
    const errors = errorsOf(game);
    game.jumpToFlow("start");
    game.start();
    clickUntil(game, () => shownText(game) === "Hello.");
    expect(errors).toEqual([]);
  });

  test("still holds an error raised when the game was made after an update that runs no declaration", () => {
    const program = atSecond(1, () => compiled(EXPIRING));
    const game = atSecond(3, () => created(program));
    const errors = errorsOf(game);
    const runs = game.declarationsRun;
    game.updateProgram(program);
    expect(game.declarationsRun).toBe(runs);
    expect(errors).toEqual([]);
    const connection = vi.spyOn((game as any)._reporter, "error").mockImplementation(() => {});
    (game as any)._runner.declarations.reportHeld();
    (game as any)._runner.declarations.reportHeld();
    connection.mockRestore();
    expect(errors).toEqual(["expired initializer"]);
  });

  test("goes on with a running story when an edit's declarations raise an error", () => {
    const program = atSecond(1, () => compiled(EXPIRING));
    const game = atSecond(1, () => created(program));
    game.start();
    const errors = errorsOf(game);
    atSecond(4, () => game.updateProgram(atSecond(1, () => compiled(EXPIRING.replace("< 2", "< 3")))));
    expect(errors).toEqual(["expired initializer"]);
    expect(game.ending).toBeNull();
  });

  test("reports an error the declarations raise when a jump resets the story", () => {
    const program = atSecond(1, () => compiled(EXPIRING));
    const game = atSecond(1, () => created(program));
    const errors = errorsOf(game);
    atSecond(3, () => game.jumpToFlow("start"));
    expect(errors.join(" ")).toContain("expired initializer");
  });

  test("installs an edit whose declarations raise an error and reports the error", () => {
    const first = atSecond(1, () => compiled(EXPIRING));
    const game = atSecond(1, () => created(first));
    game.start();
    const errors = errorsOf(game);
    const edited = atSecond(1, () => compiled(EXPIRING.replace("< 2", "< 3")));
    atSecond(4, () => game.updateProgram(edited));
    expect(errors.join(" ")).toContain("expired initializer");
    expect(game.program).toBe(edited);
    errors.length = 0;
    atSecond(2, () => game.jumpToFlow("start"));
    expect(errors).toEqual([]);
    atSecond(3, () => game.jumpToFlow("start"));
    expect(errors.join(" ")).toContain("expired initializer");
  });

  test("records a condition a function its story runs directly evaluates, as a layout's handler does", () => {
    const game = created(
      compiled(
        [
          "store flag = true",
          "function handler()",
          "  if flag then",
          "    flag = false",
          "  end",
          "end",
          "scene start",
          "  Ready.",
          "end",
          "",
        ].join("\n"),
      ),
    );
    const before = game.runtimeState.conditionsEncountered.length;
    callInStory(game, "handler");
    expect(game.runtimeState.conditionsEncountered.slice(before)).toEqual([{ selected: true }]);
  });

  test("counts a clock read in the declarations a route replays as making the route unrepeatable", () => {
    const program = compiled(STAMPED);
    const game: any = created(program);
    game.setStartFrom({ file: MAIN, line: STAMPED.split("\n").indexOf("  Stamp {stamp}.") });
    const to = game.startAddress;
    const route = Game.planRoute(game.vm, program.chunks!, game.routeStartOf(to), to);
    expect(route).not.toBeNull();
    game.patchAndSimulateRoute(route!);
    expect(game.simulation).toBe("success");
    expect(game._planner._routeUnrepeatable).toBe(true);
  });

  test("keeps the condition a store's initializer evaluates in the record of a route it replays", () => {
    const text = [
      "function chooseFlag(value)",
      "  if value then",
      "    return 1",
      "  end",
      "  return 0",
      "end",
      "store flag = chooseFlag(true)",
      "scene start",
      "  Ready.",
      "  Flag {flag}.",
      "end",
      "",
    ].join("\n");
    const game = created(compiled(text));
    game.setStartFrom({ file: MAIN, line: text.split("\n").indexOf("  Flag {flag}.") });
    const to = game.startAddress!;
    const route = game.searchRoute(game.routeStartOf(to), to);
    expect(route).not.toBeNull();
    const checkpoint = game.replayPatchedRoute(route!);
    expect(game.simulation).toBe("success");
    expect(checkpoint?.runtime.cde).toEqual([{ selected: true }]);
  });

  test("replays a route whose decision shares its site with a store's initializer as play shows it", () => {
    const text = [
      "function pick(value)",
      "  if value then",
      "    return 1",
      "  end",
      "  return 0",
      "end",
      "store flag = pick(true)",
      "scene start",
      "  Ready.",
      "  & pick(false)",
      "  Flag {flag}.",
      "end",
      "",
    ].join("\n");
    const program = compiled(text);
    const played = created(program);
    played.start();
    clickUntil(played, () => shownText(played) === "Flag 1.");

    const game = created(program);
    game.setStartFrom({ file: MAIN, line: text.split("\n").indexOf("  Flag {flag}.") });
    const to = game.startAddress!;
    const route = game.searchRoute(game.routeStartOf(to), to);
    expect(route?.decisions).toEqual([{ kind: "condition", site: expect.any(Number), value: false }]);
    const checkpoint = game.replayPatchedRoute(route!);
    expect(game.simulation).toBe("success");
    expect(game.vm.global("flag")).toEqual({ ok: true, value: 1 });
    expect(checkpoint?.runtime.cde).toEqual([{ selected: true }, { selected: false }]);
  });

  test("records the conditions the declarations evaluated before it reports the error they raised", () => {
    const text = [
      "function pick(value)",
      "  if value then",
      "    return 1",
      "  end",
      "  return 0",
      "end",
      "store flag = pick(true)",
      EXPIRING,
    ].join("\n");
    const program = atSecond(1, () => compiled(text));
    const game = atSecond(1, () => created(program));
    const seen: unknown[] = [];
    game.connection.outgoing.addListener("game/runtimeError", () => {
      seen.push(game.runtimeState.conditionsEncountered.slice());
    });
    atSecond(3, () => game.jumpToFlow("start"));
    expect(seen).toEqual([[{ selected: true }]]);
  });

  test("has ended the story with the error by the time its error report goes out, so a save made then holds the ending", () => {
    const game = created(compiled(["scene start", "  Before.", '  Bad {error("broken")}.', "  After.", "end", ""].join("\n")));
    const endings: unknown[] = [];
    game.connection.outgoing.addListener("game/runtimeError", () => {
      endings.push(JSON.parse(game.save()).ending);
    });
    game.start();
    clickUntil(game, () => endings.length > 0);
    expect(game.ending?.kind).toBe("error");
    expect(endings).toEqual(["error"]);
  });

  test("reports a run's error before its warning, as the story reported them", () => {
    const game = created(
      compiled(
        [
          "function compare(a, b)",
          "  display({ continues = true })",
          '  error("broken comparator")',
          "end",
          "store items = {3, 1, 2}",
          "scene start",
          "  Before.",
          "  & table.sort(items, compare)",
          "end",
          "",
        ].join("\n"),
      ),
    );
    const types: string[] = [];
    game.connection.outgoing.addListener("game/runtimeError", (message: any) => {
      types.push(message.params.type === 1 ? "error" : "warning");
    });
    game.start();
    clickUntil(game, () => types.length > 0);
    expect(types).toEqual(["error", "warning"]);
  });

  test("draws a reset after an edit from a fresh seed, not from the seed of the jump before the edit", () => {
    const text = ["store draw = math.random(1, 100000)", "scene start", "  Draw {draw}.", "end", ""].join("\n");
    const seeded = (program: SparkProgram): Game =>
      gameUnderTest({
        program,
        startingValues: { start: { seed: "7" } },
        now: () => 0,
        setTimeout: (() => 0) as never,
        resolve: (path: string) => path,
        fetch: async () => "",
        log: () => {},
      } as never);
    const edited = atSecond(1, () => compiled(text.replace("Draw", "Edited draw")));
    const game = atSecond(1, () => seeded(compiled(text)));
    atSecond(1, () => game.jumpToFlow("start"));
    expect(seedOf(game.vm)).toBe(7);
    atSecond(2, () => game.updateProgram(edited));
    atSecond(2, () => game.reset());

    const fresh = atSecond(1, () => seeded(edited));
    atSecond(2, () => fresh.reset());
    expect(seedOf(game.vm)).not.toBe(7);
    expect(seedOf(game.vm)).toBe(seedOf(fresh.vm));
  });
});
