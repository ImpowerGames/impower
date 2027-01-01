import { describe, expect, test } from "vitest";
import {
  lastSearchStats,
  pinnedOptionsOf,
  planRoute,
  planRouteFallback,
  type SearchOptions,
} from "@impower/sparkdown/src/route";
import { optionGatesOf } from "@impower/sparkdown/src/program/optionGatesOf";
import { compileProgram, requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const ASKS = [0, 1].flatMap((k) => [
  `      * Ask ${k}`,
  "        & n = n",
  `        Told ${k}.`,
]);

const MENU_OF_BLOCKS = [
  "  choose",
  ...["if n == 0 then", "for i = 1, 2 do", "if n == 2 then", "for i = 1, 2 do"].flatMap(
    (opening) => [`    ${opening}`, ...ASKS, "    end"],
  ),
  "    * Last",
  "  end",
];

const repeated = (menus: number, menu: (index: number) => readonly string[]) =>
  Array.from({ length: menus }, (_, index) => menu(index)).flat();

const scene = (...body: readonly string[]) => [
  "store n = 0",
  "scene start",
  ...body,
  "end",
  "",
];

const lettered = (index: number, body: (letter: string) => readonly string[] = () => []) => [
  "  choose",
  ...["a", "b", "c"].flatMap((letter) => [
    `    * label ${letter}${index}`,
    `      Pick ${letter}${index}`,
    `      Told ${letter}${index}.`,
    ...body(letter),
  ]),
  "  end",
];

function search(
  lines: readonly string[],
  label: string,
  options: SearchOptions & { pin?: string; planner?: typeof planRoute } = {},
) {
  const { pin, planner = planRoute, ...rest } = options;
  const program = requireChunks(compileProgram(lines.join("\n")));
  const root = program.chunks!;
  const game = gameUnderTest({ program } as never);
  game.setStartFrom({ file: URI, line: lines.findIndex((l) => l.includes(label)) });
  const to = game.startAddress!;
  const pins =
    pin === undefined
      ? undefined
      : pinnedOptionsOf(
          [{ uri: URI, line: lines.findIndex((l) => l.includes(pin)), offer: 1 }],
          (uri, line) => root.optionAt(uri, line),
          (option) => optionGatesOf(root, option),
        );
  const route = planner(game.vm, root, game.routeStartOf(to), to, {
    ...rest,
    ...(pins ? { pins } : {}),
  });
  return {
    found: route !== null,
    steps: lastSearchStats.stepsUsed,
    fallback: route?.fallback ?? false,
    picks: route?.choices.map((c) => c.options[c.selected]) ?? [],
    forced: route?.decisions.filter((d) => d.kind === "condition" && d.departs).length,
  };
}

describe("menus in a row that nothing later asks about", () => {
  test("each further menu of options in blocks costs the search the same", () => {
    const [four, eight, twelve] = [4, 8, 12].map((menus) =>
      search(scene(...repeated(menus, () => MENU_OF_BLOCKS), "  Goal."), "Goal.", {
        maxSteps: 10_000,
      }),
    );
    for (const [menus, result] of [[4, four!], [8, eight!], [12, twelve!]] as const) {
      expect(result).toMatchObject({ found: true, fallback: false, forced: 0 });
      expect(result.picks).toEqual(new Array(menus).fill("Ask 0"));
    }
    expect(eight!.steps - four!.steps).toBeLessThan(3_000);
    expect(twelve!.steps - eight!.steps).toBeLessThan(
      (eight!.steps - four!.steps) * 1.1,
    );
  }, 240_000);

  test.each([
    ["the search that forces as few conditions as it can", planRoute],
    ["the search that falls back on any verdict", planRouteFallback],
  ])("plain menus cost %s the same each", (_, planner) => {
    const steps = [10, 20, 30].map((menus) => {
      const result = search(scene(...repeated(menus, lettered), "  Goal."), "Goal.", {
        planner,
        maxSteps: 10_000,
      });
      expect(result.picks).toEqual(repeated(menus, (i) => [`Pick a${i}`]));
      return result.steps;
    });
    expect(steps[2]! - steps[1]!).toBeLessThan((steps[1]! - steps[0]!) * 1.1);
  }, 240_000);

  test("a pin on a later menu's option is followed", () => {
    const lines = scene(...repeated(10, lettered), "  Goal.");
    const result = search(lines, "Goal.", { pin: "label c7", maxSteps: 10_000 });
    expect(result.picks).toEqual(
      repeated(10, (i) => [i === 7 ? "Pick c7" : `Pick a${i}`]),
    );
    expect(result.forced).toBe(0);
  }, 240_000);
});

describe("an earlier pick that something later asks about", () => {
  const TARGET = ["    Target.", "  end"];

  test.each([
    ["its label", [], ["  if b1 > 0 then", ...TARGET]],
    ["its count", [], ["  if count.visited(-> start.b1) then", ...TARGET]],
    [
      "a count of a target held in a variable",
      ["  local held = -> start.b1"],
      ["  if count.visited(held) then", ...TARGET],
    ],
    [
      "a count of either of two targets",
      [],
      ["  if count.visited(if n == 0 then -> start.b1 else -> start.a1) then", ...TARGET],
    ],
    [
      "a branch jumped to",
      [],
      ["  -> asks", "  branch asks", "    if b1 > 0 then", "      Target.", "    end", "  end"],
    ],
    [
      "a branch visited on the way",
      [],
      [
        "  -> asks ->",
        "  if n == 1 then",
        ...TARGET,
        "  branch asks",
        "    if b1 > 0 then",
        "      & n = 1",
        "    end",
        "    ->->",
        "  end",
      ],
    ],
  ] as const)("is kept: %s", (_, before, after) => {
    const lines = scene(...before, ...repeated(4, lettered), ...after);
    for (const planner of [planRoute, planRouteFallback]) {
      const result = search(lines, "Target.", { planner });
      expect(result.found).toBe(true);
      if (planner === planRoute) {
        expect(result).toMatchObject({
          forced: 0,
          picks: ["Pick a0", "Pick b1", "Pick a2", "Pick a3"],
        });
      }
    }
  }, 240_000);

  test("is kept where a function asks", () => {
    const lines = [
      "function asks()",
      "  return count.visited(-> start.b1)",
      "end",
      ...scene(...repeated(4, lettered), "  if asks() then", ...TARGET),
    ];
    expect(search(lines, "Target.")).toMatchObject({
      forced: 0,
      picks: ["Pick a0", "Pick b1", "Pick a2", "Pick a3"],
    });
  }, 240_000);

  test("is kept where a tunnel goes on to a branch in a variable", () => {
    const lines = scene(
      "  local held = -> asks",
      "  -> sub(held) ->",
      "  Done.",
      "  branch sub(target)",
      ...repeated(2, lettered).map((line) => "  " + line),
      "    ->-> target",
      "  end",
      "  branch asks",
      "    if b0 > 0 then",
      "      Target.",
      "    end",
      "  end",
    );
    expect(search(lines, "Target.")).toMatchObject({
      forced: 0,
      picks: ["Pick b0", "Pick a1"],
    });
  }, 240_000);

  test("is kept where the story comes back to its menu", () => {
    const lines = scene(
      "  & n = n + 1",
      ...lettered(0),
      ...lettered(1),
      "  if n < 3 then",
      "    -> start",
      "  end",
      "  if a0 > 0 and b0 > 0 and c0 > 0 then",
      ...TARGET,
    );
    const result = search(lines, "Target.");
    expect(result.forced).toBe(0);
    expect(result.picks).toEqual([
      "Pick a0",
      "Pick a1",
      "Pick b0",
      "Pick b1",
      "Pick c0",
      "Pick c1",
    ]);
  }, 240_000);
});
