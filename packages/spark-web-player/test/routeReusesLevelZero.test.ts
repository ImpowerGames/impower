import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { RoutePlanner } from "@impower/spark-engine/src/game/core/route/RoutePlanner";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import {
  faithfulBudget,
  type LevelZeroStore,
  type LevelZeroWork,
} from "@impower/sparkdown/src/route";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";
import { globalOf, stepsRunSoFar } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const SOURCE = [
  "store flag = false",
  "store total = 0",
  "store tally = 0",
  "",
  "scene start",
  "  Opening beat.",
  "  for i = 1, 1500 do",
  "    if i % 3 == 0 then",
  "      total += 1",
  "    end",
  "  end",
  "  if flag then",
  "    Inside first {total}.",
  "    Inside second {total}.",
  "  end",
  "  for j = 1, 1500 do",
  "    tally += 1",
  "  end",
  "  Closing beat {tally}.",
  "end",
  "",
];

const budget = { ...faithfulBudget };
afterEach(() => {
  Object.assign(faithfulBudget, budget);
  vi.restoreAllMocks();
});

function configure(lines: string[]) {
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
        text: lines.join("\n"),
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  return compiler;
}

function compile(compiler: SparkdownCompiler) {
  const program = compiler.compile({ textDocument: { uri: URI } } as never)
    .program;
  expect(program.chunks, JSON.stringify(program.diagnostics)).toBeTruthy();
  return program;
}

function gameOf(program: unknown) {
  return gameUnderTest({
    program,
    now: () => 0,
    setTimeout: ((fn: Function) => {
      fn();
      return 0;
    }) as never,
  } as never);
}

function edited(lines: string[], label: string, text: string) {
  return lines.map((l) => (l.includes(label) ? text : l));
}

function editLine(compiler: SparkdownCompiler, label: string, text: string) {
  const line = SOURCE.findIndex((l) => l.includes(label));
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [
      {
        range: {
          start: { line, character: 0 },
          end: { line, character: SOURCE[line]!.length },
        },
        text,
      },
    ],
  } as never);
}

function watchSearches() {
  const searches: { steps: number; resumed: boolean }[] = [];
  const planRoute = RoutePlanner.planRoute.bind(RoutePlanner);
  vi.spyOn(RoutePlanner, "planRoute").mockImplementation(((...args: unknown[]) => {
    const options = args[4] as { resumeFrom?: unknown } | undefined;
    const before = stepsRunSoFar();
    const route = planRoute(...(args as Parameters<typeof RoutePlanner.planRoute>));
    searches.push({
      steps: stepsRunSoFar() - before,
      resumed: options?.resumeFrom != null,
    });
    return route;
  }) as never);
  return searches;
}

function scrub(game: Game, lines: string[], label: string) {
  const line = lines.findIndex((l) => l.includes(label));
  game.setStartFrom({ file: URI, line });
  searchRouteTo(game, game.startAddress!, new RouteSearchLog(), {});
  expect(game.simulation).toBe("success");
  const route = game.plannedRoute!;
  return {
    total: globalOf(game.vm, "total") as number,
    fallback: route.fallback ?? false,
    decisions: route.decisions,
    addresses: route.steps.map((s) => s.address),
  };
}

function fresh(program: unknown, lines: string[], label: string) {
  return scrub(gameOf(program), lines, label);
}

describe("a route search after an earlier one's level zero", () => {
  test("starts from its work after an edit to a line it never ran, and finds the route a search from the top finds", () => {
    const compiler = configure(SOURCE);
    const game = gameOf(compile(compiler));
    expect(scrub(game, SOURCE, "Inside first").total).toBe(500);

    const text = "    Inside second, edited {total}.";
    editLine(compiler, "Inside second", text);
    const program = compile(compiler);
    game.updateProgram(program);
    const searches = watchSearches();
    const after = edited(SOURCE, "Inside second", text);
    const reused = scrub(game, after, "Inside second, edited");
    vi.restoreAllMocks();

    expect(reused).toEqual(fresh(program, after, "Inside second, edited"));
    expect(reused.total).toBe(500);
    expect(searches).toHaveLength(1);
    expect(searches[0]!.resumed).toBe(false);
    expect(searches[0]!.steps).toBeLessThan(3000);
  }, 120_000);

  test("runs level zero again after a statement is added after the last one a run ran", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  for i = 1, 10 do",
      "    total += 1",
      "  end",
      "  if flag then",
      "    First target {total}.",
      "    Second target {total}.",
      "  end",
      "end",
      "",
    ];
    const compiler = configure(lines);
    const game = gameOf(compile(compiler));
    expect(scrub(game, lines, "First target").total).toBe(10);

    const end = lines.lastIndexOf("end");
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: end, character: 0 },
            end: { line: end, character: 0 },
          },
          text: "  -> start\n",
        },
      ],
    } as never);
    const program = compile(compiler);
    game.updateProgram(program);
    const after = [...lines.slice(0, end), "  -> start", ...lines.slice(end)];
    const searched = scrub(game, after, "Second target");
    expect(searched).toEqual(fresh(program, after, "Second target"));
    expect(searched.fallback).toBe(false);
  }, 120_000);

  test("runs level zero again after a statement is added to an empty body it entered", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  for i = 1, 10 do",
      "    total += 1",
      "  end",
      "  if flag then",
      "    First target {total}.",
      "    Second target {total}.",
      "  end",
      "  if true then",
      "  end",
      "end",
      "",
    ];
    const compiler = configure(lines);
    const game = gameOf(compile(compiler));
    expect(scrub(game, lines, "First target").total).toBe(10);

    const body = lines.indexOf("  if true then") + 1;
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: body, character: 0 },
            end: { line: body, character: 0 },
          },
          text: "    -> start\n",
        },
      ],
    } as never);
    const program = compile(compiler);
    game.updateProgram(program);
    const after = [...lines.slice(0, body), "    -> start", ...lines.slice(body)];
    const searched = scrub(game, after, "Second target");
    expect(searched).toEqual(fresh(program, after, "Second target"));
    expect(searched.fallback).toBe(false);
  }, 120_000);

  test("runs level zero again after an edit makes a line it never ran ask about an earlier pick", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  choose",
      "    * label a",
      "      First pick",
      "    * label b",
      "      Second pick",
      "  end",
      "  choose",
      "    * Go on",
      "  end",
      "  if flag then",
      "    First target.",
      "    Second target.",
      "  end",
      "end",
      "",
    ];
    const compiler = configure(lines);
    const game = gameOf(compile(compiler));
    scrub(game, lines, "First target");

    const line = lines.indexOf("    Second target.");
    const asking = ["    if b > 0 then", "      Second target.", "    end"];
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line, character: 0 },
            end: { line, character: lines[line]!.length },
          },
          text: asking.join("\n"),
        },
      ],
    } as never);
    const program = compile(compiler);
    game.updateProgram(program);
    const after = [...lines.slice(0, line), ...asking, ...lines.slice(line + 1)];
    const searched = scrub(game, after, "Second target");
    expect(searched).toEqual(fresh(program, after, "Second target"));
    expect(
      searched.decisions.filter((d) => d.kind === "condition" && d.departs),
    ).toHaveLength(1);
  }, 120_000);

  test("runs level zero again after an edit asks about a label an earlier pick passed over", () => {
    const lines = [
      "store flag = false",
      "store total = 0",
      "",
      "scene start",
      "  choose",
      "    * First pick",
      "      -> second_label",
      "    * Second pick",
      "      -> after_labels",
      "  end",
      "  label first_label",
      "  label second_label",
      "  & total = 0",
      "  label after_labels",
      "  choose",
      "    * Go on",
      "  end",
      "  if flag then",
      "    First target.",
      "    Second target.",
      "  end",
      "end",
      "",
    ];
    const compiler = configure(lines);
    const game = gameOf(compile(compiler));
    scrub(game, lines, "First target");

    const line = lines.indexOf("    Second target.");
    const asking = ["    if first_label == 0 then", "      Second target.", "    end"];
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line, character: 0 },
            end: { line, character: lines[line]!.length },
          },
          text: asking.join("\n"),
        },
      ],
    } as never);
    const program = compile(compiler);
    game.updateProgram(program);
    const after = [...lines.slice(0, line), ...asking, ...lines.slice(line + 1)];
    const searched = scrub(game, after, "Second target");
    expect(searched).toEqual(fresh(program, after, "Second target"));
    expect(
      searched.decisions.filter((d) => d.kind === "condition" && d.departs),
    ).toHaveLength(1);
  }, 120_000);

  test("runs level zero again after an edit moves a line that asks about an earlier pick below its menu", () => {
    const asking = ["    if b > 0 then", "      Second target.", "    end"];
    const above = ["  if flag then", "    Never."];
    const between = [
      "  end",
      "  choose",
      "    * label a",
      "      First pick",
      "    * label b",
      "      Second pick",
      "  end",
      "  choose",
      "    * Go on",
      "  end",
      "  if flag then",
      "    First target.",
    ];
    const start = ["store flag = false", "store total = 0", "", "scene start", "  Opening."];
    const lines = [...start, ...above, ...asking, ...between, "  end", "end", ""];
    const after = [...start, ...above, ...between, ...asking, "  end", "end", ""];
    const compiler = configure(lines);
    const game = gameOf(compile(compiler));
    scrub(game, lines, "First target");

    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: lines.length - 1, character: 0 },
          },
          text: after.join("\n"),
        },
      ],
    } as never);
    const program = compile(compiler);
    game.updateProgram(program);
    const searched = scrub(game, after, "Second target");
    expect(searched).toEqual(fresh(program, after, "Second target"));
    expect(
      searched.decisions.filter((d) => d.kind === "condition" && d.departs),
    ).toHaveLength(1);
  }, 120_000);

  test("runs level zero again after an edit to a line it ran", () => {
    const compiler = configure(SOURCE);
    const game = gameOf(compile(compiler));
    scrub(game, SOURCE, "Inside first");

    const text = "  Closing beat, edited {tally}.";
    editLine(compiler, "Closing beat", text);
    const program = compile(compiler);
    game.updateProgram(program);
    const searches = watchSearches();
    const after = edited(SOURCE, "Closing beat", text);
    const searched = scrub(game, after, "Inside second");
    vi.restoreAllMocks();

    expect(searched).toEqual(fresh(program, after, "Inside second"));
    expect(searches.length).toBeGreaterThan(0);
    for (const search of searches) {
      expect(search.steps).toBeGreaterThan(3000);
    }
  }, 120_000);

  test("falls back as a search from the top does when the budget ended level zero", () => {
    const program = compile(configure(SOURCE));
    const store = keepingStore();
    const kept = gameOf(program);
    const to = (label: string) => {
      kept.setStartFrom({
        file: URI,
        line: SOURCE.findIndex((l) => l.includes(label)),
      });
      return kept.startAddress!;
    };
    const plan = (game: Game, target: number, levelZeroStore?: LevelZeroStore) => {
      const before = stepsRunSoFar();
      const route = Game.planRoute(
        game.vm,
        game.program.chunks!,
        game.routeStartOf(target),
        target,
        { levelZeroStore, maxSteps: 5_000 },
      );
      return { route, steps: stepsRunSoFar() - before };
    };
    const first = plan(kept, to("Inside first"), store);
    expect(first.route?.fallback).toBe(true);
    expect(store.works.size).toBe(1);
    expect([...store.works.values()][0]!.cut).toBe("max-steps");

    const second = plan(kept, to("Inside second"), store);
    const other = gameOf(program);
    const alone = plan(other, to("Inside second"));
    expect(second.route).toEqual(alone.route);
    expect(second.route?.fallback).toBe(true);
    expect(second.steps).toBeLessThan(alone.steps - 4_000);
  }, 120_000);
});

function keepingStore() {
  const works = new Map<string, LevelZeroWork>();
  return {
    works,
    find: (key: string) => works.get(key),
    keep: (work: LevelZeroWork) => {
      works.set(work.key, work);
    },
  };
}
