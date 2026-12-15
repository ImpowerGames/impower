import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { lastSearchStats, planRoute } from "@impower/sparkdown/src/compiler/utils/planRoute";
import { planRouteFallback } from "@impower/sparkdown/src/compiler/utils/planRouteFallback";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";

const URI = "inmemory:///main.sd";

function compileSrc(src: string) {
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
  return requireChunks(result.program);
}

const newGame = (program: unknown) =>
  new Game({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

interface SearchRecord {
  from: string;
  endReason: string;
  found: boolean;
}

const previewLine = (lines: string[], label: string) => {
  const program = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
  const searches: SearchRecord[] = [];
  const searchRoute = game.searchRoute.bind(game);
  game.searchRoute = (from: unknown, to: unknown, budget: unknown) => {
    const route = searchRoute(from, to, budget);
    searches.push({
      from: typeof from === "string" ? from : String((from as any)?.flow ?? from),
      endReason: lastSearchStats.endReason,
      found: route !== null,
    });
    return route;
  };
  game.setStartFrom({
    file: URI,
    line: lines.findIndex((l) => l.includes(label)),
  });
  game.simulate();
  return { game, searches };
};

const doorScript = (choose: string, hasKey = "false") => [
  `store has_key = ${hasKey}`,
  'store location = ""',
  "",
  "scene start",
  '  location = "the hallway"',
  `  local door = ${choose}`,
  "  The lock clicks.",
  "  -> door",
  "  branch hall",
  "    The hall is empty.",
  "  end",
  "  branch vault",
  "    Raffles waits in {location}.",
  "  end",
  "end",
  "",
];

describe("a Luau ternary in story scope is a decision the route search forces", () => {
  test("an if-then-else expression that picks the branch is forced from the scene's top", () => {
    const { game, searches } = previewLine(
      doorScript("if has_key then -> vault else -> hall"),
      "Raffles waits",
    );
    expect(game.simulation).toBe("success");
    expect(searches).toEqual([{ from: "start", endReason: "found", found: true }]);
    expect(game.story.variablesState["location"]).toBe("the hallway");
  }, 120_000);

  test("an and-or expression that picks the branch is forced from the scene's top", () => {
    const { game, searches } = previewLine(
      doorScript("has_key and -> vault or -> hall"),
      "Raffles waits",
    );
    expect(game.simulation).toBe("success");
    expect(searches).toEqual([{ from: "start", endReason: "found", found: true }]);
    expect(game.story.variablesState["location"]).toBe("the hallway");
  }, 120_000);

  test("an elseif arm of the expression is forced", () => {
    const lines = [
      "store has_key = false",
      "store has_map = false",
      'store location = ""',
      "",
      "scene start",
      '  location = "the hallway"',
      "  local door = if has_key then -> vault elseif has_map then -> study else -> hall",
      "  -> door",
      "  branch hall",
      "    The hall is empty.",
      "  end",
      "  branch vault",
      "    The vault is open.",
      "  end",
      "  branch study",
      "    Bunny reads in {location}.",
      "  end",
      "end",
      "",
    ];
    const { game, searches } = previewLine(lines, "Bunny reads");
    expect(game.simulation).toBe("success");
    expect(searches).toEqual([{ from: "start", endReason: "found", found: true }]);
    expect(game.story.variablesState["location"]).toBe("the hallway");
  }, 120_000);

  test("a script that routes naturally still routes from the scene's top", () => {
    const { game, searches } = previewLine(
      doorScript("if has_key then -> vault else -> hall", "true"),
      "Raffles waits",
    );
    expect(game.simulation).toBe("success");
    expect(searches).toEqual([{ from: "start", endReason: "found", found: true }]);
    expect(game.story.variablesState["location"]).toBe("the hallway");
  }, 120_000);
});

describe("both planners fork a story-scope Luau ternary", () => {
  for (const [name, expression] of [
    ["an if-then-else expression", "if has_key then -> vault else -> hall"],
    ["an and-or expression", "has_key and -> vault or -> hall"],
  ]) {
    test(`${name} departs once at its own line`, () => {
      const lines = doorScript(expression!);
      const program = compileSrc(lines.join("\n"));
      const game: any = newGame(program);
      game.setStartFrom({
        file: URI,
        line: lines.findIndex((l) => l.includes("Raffles waits")),
      });
      const to = game.startAddress!;
      const root = program.chunks!;
      const faithful = planRoute(game.vm, root, "start", to);
      const fallback = planRouteFallback(game.vm, root, "start", to);
      for (const route of [faithful, fallback]) {
        expect(route?.steps.at(-1)?.address).toBe(to);
      }
      const departed = faithful!.decisions.filter((d: any) => d.departs);
      expect(departed).toHaveLength(1);
      expect(root.locationOf(departed[0]!.site)?.startLine).toBe(
        lines.findIndex((l) => l.includes("local door")),
      );
    }, 120_000);
  }
});

describe("a Luau ternary inside a function takes the value the function computes", () => {
  const functionScript = (expression: string) => [
    "store has_key = false",
    'store location = ""',
    "",
    "scene start",
    '  location = "the hallway"',
    "  local door = pick()",
    "  -> door",
    "  branch hall",
    "    The hall is empty.",
    "  end",
    "  branch vault",
    "    Raffles waits in {location}.",
    "  end",
    "end",
    "",
    "function pick()",
    `  return ${expression}`,
    "end",
    "",
  ];

  for (const [name, expression] of [
    ["an if-then-else expression", "if has_key then -> vault else -> hall"],
    ["an and-or expression", "has_key and -> vault or -> hall"],
  ]) {
    test(`${name} inside a function is not forced`, () => {
      const { game, searches } = previewLine(functionScript(expression!), "Raffles waits");
      expect(searches[0]).toEqual({ from: "start", endReason: "exhausted", found: false });
      expect(game.story.variablesState["location"]).toBe("");
    }, 120_000);
  }
});
