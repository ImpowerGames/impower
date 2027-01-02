import { afterEach, describe, expect, test } from "vitest";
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

const nodes = faithfulBudget.nodes;

afterEach(() => {
  faithfulBudget.nodes = nodes;
});

const planners = [
  ["the search that forces as few conditions as it can", nodes],
  ["the search that falls back on any verdict", 0],
] as const;

interface Planned {
  readonly route: readonly string[];
  readonly steps: number;
  readonly fallback: boolean;
}

const planned = (
  lines: readonly string[],
  target: string,
  pins: readonly string[],
  budget: number,
): Planned => {
  const lineOf = (text: string) => {
    const line = lines.findIndex((l) => l.includes(text));
    expect(line).toBeGreaterThanOrEqual(0);
    return line;
  };
  const { compiler, program } = compileSrc(lines.join("\n"));
  const game: any = newGame(program);
  game.setRoutePins(
    pins.map((option) => ({ uri: URI, line: lineOf(option), offer: 1 })),
  );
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
    route: route.decisions.map(({ kind, text }) => `${kind} ${text.trim()}`),
    steps: lastSearchStats.stepsUsed,
    fallback: game.plannedRoute.fallback === true,
  };
};

const scene = (...body: readonly string[]) => [
  "store no = false",
  "store away = false",
  "store flag = false",
  "scene start",
  ...body,
  "end",
  "",
];

const LATER_MENU = [
  "  if not flag then",
  "    choose",
  "      * [Stay.]",
  "        Stayed.",
  "      * [Leave.]",
  "        Left.",
  "    end",
  "  end",
  "  Target.",
];

describe.each(planners)("%s", (_, budget) => {
  const routeOf = (
    lines: readonly string[],
    target: string,
    pins: readonly string[],
  ) => {
    const { route, fallback } = planned(lines, target, pins, budget);
    expect(fallback).toBe(budget === 0);
    return route;
  };

  test.each([
    [
      "the option that closes the pinned menu is listed second",
      ["    * [First.]", "    * [Second.]", "      & flag = true"],
      "auto First.",
    ],
    [
      "the option that closes the pinned menu is listed first",
      ["    * [First.]", "      & flag = true", "    * [Second.]"],
      "auto Second.",
    ],
  ])(
    "takes an earlier option that leads to the pinned menu, where %s",
    (_, options, earlier) => {
      const lines = scene("  choose", ...options, "  end", ...LATER_MENU);
      expect(routeOf(lines, "Target.", ["[Leave.]"])).toEqual([
        earlier,
        "pinned Leave.",
      ]);
    },
    120_000,
  );

  test.each([
    [
      "in a block",
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse."],
    ],
    ["in an `if` on its own line", ["    * if no [Horse.]"], ["pinned if no Horse."]],
  ])(
    "takes the first-listed of two pins the menu can offer, the other ending the scene: %s",
    (_, horse, expected) => {
      const lines = scene(
        "  choose",
        "    * [Goat.]",
        "      done",
        ...horse,
        "    + [Leave.]",
        "  end",
        "  label goal",
        "  After.",
      );
      expect(routeOf(lines, "After.", ["[Goat.]", "[Horse.]"])).toEqual(expected);
    },
    120_000,
  );

  test.each([
    [
      "in a block, after a way round both menus",
      ["  if away then", "    -> goal", "  end"],
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse.", "auto Go."],
    ],
    [
      "in an `if` on its own line, after a way round both menus",
      ["  if away then", "    -> goal", "  end"],
      ["    * if no [Horse.]"],
      ["pinned if no Horse.", "auto Go."],
    ],
    [
      "in a block",
      [],
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse.", "auto Go."],
    ],
  ])(
    "follows a pin although a later menu's pin cannot be followed: %s",
    (_, before, horse, expected) => {
      const lines = scene(
        ...before,
        "  choose",
        "    + [Stay.]",
        ...horse,
        "  end",
        "  choose",
        "    * [Goat.]",
        "      done",
        "    + [Go.]",
        "  end",
        "  label goal",
        "  After.",
      );
      expect(routeOf(lines, "After.", ["[Horse.]", "[Goat.]"])).toEqual(expected);
    },
    120_000,
  );

  test.each([
    ["with a menu of its own", ["      choose", "        + [Step.]", "      end"], ["auto Step."]],
    ["with nothing under it", [], []],
  ])(
    "follows both pins of a menu met twice, the option offered already %s",
    (_, inner, step) => {
      const lines = [
        ...scene("  -> stable ->", "  -> stable ->", "  After."),
        "branch stable",
        "  choose",
        "    if no then",
        "      * [Horse.]",
        "    end",
        "    * [Goat.]",
        ...inner,
        "    + [Leave.]",
        "  end",
        "  ->->",
        "end",
        "",
      ];
      expect(routeOf(lines, "After.", ["[Horse.]", "[Goat.]"])).toEqual([
        "pinned Goat.",
        ...step,
        "forced no",
        "pinned Horse.",
      ]);
    },
    120_000,
  );

  test("takes the first-listed of two pins where the other is a shorter way", () => {
    const lines = scene(
      "  choose",
      "    + [Long.]",
      "      choose",
      "        + [Step.]",
      "      end",
      "    + [Short.]",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Long.]", "[Short.]"])).toEqual([
      "pinned Long.",
      "auto Step.",
    ]);
  }, 120_000);

  test("follows both pins where a way that forces nothing follows only one", () => {
    const lines = scene(
      "  choose",
      "    + [Past.]",
      "    + [Through.]",
      "      choose",
      "        + [Step.]",
      "        if no then",
      "          + [Horse.]",
      "        end",
      "      end",
      "  end",
      "  choose",
      "    + [Stay.]",
      "    + [Goat.]",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "auto Through.",
      "forced no",
      "pinned Horse.",
      "pinned Goat.",
    ]);
  }, 120_000);

  test("does not force the `if` around a pinned menu", () => {
    const lines = scene(
      "  if away then",
      "    choose",
      "      + [Near.]",
      "      + [Far.]",
      "    end",
      "  end",
      "  choose",
      "    + [Stay.]",
      "    if no then",
      "      + [Horse.]",
      "    end",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Far.]", "[Horse.]"])).toEqual([
      "forced no",
      "pinned Horse.",
    ]);
  }, 120_000);

  const AWAY = [
    "  if away then",
    "    choose",
    "      + [Near.]",
    "      + [Far.]",
    "    end",
    "  end",
  ];
  const INNER_MENU = ["  choose", "    + [Stay.]", "    + [Go.]", "  end"];

  test.each([
    ["before the line's own `if`", [...AWAY, "  if no then", "    Target.", "  end"], []],
    ["inside the line's own `if`", ["  if no then", ...AWAY, "    Target.", "  end"], []],
    [
      "before another menu and the line's own `if`",
      [...AWAY, ...INNER_MENU, "  if no then", "    Target.", "  end"],
      ["auto Stay."],
    ],
  ] as const)(
    "does not force the `if` around a pinned menu %s",
    (_, lines, taken) => {
      expect(routeOf(scene(...lines), "Target.", ["[Far.]"])).toEqual([
        ...taken,
        "forced no",
      ]);
    },
    120_000,
  );

  const NEEDS_HORSE = [
    "  choose",
    "    + [Out.]",
    "      done",
    "    if no then",
    "      + [Horse.]",
    "    end",
    "  end",
  ];

  test.each([
    ["before", [...AWAY, ...NEEDS_HORSE]],
    ["after", [...NEEDS_HORSE, ...AWAY]],
  ] as const)(
    "does not force the `if` around a pinned menu %s the pinned option the line needs forced",
    (_, lines) => {
      expect(
        routeOf(scene(...lines, "  Target."), "Target.", ["[Far.]", "[Horse.]"]),
      ).toEqual(["forced no", "pinned Horse."]);
    },
    120_000,
  );

  const twoWays = (...options: readonly string[]) => [
    "store shut = false",
    ...scene(
      "  if no then",
      "    -> hall",
      "  end",
      "  if away then",
      "    choose",
      "      + [Near.]",
      ...options,
      "    end",
      "    if not shut then",
      "      -> hall",
      "    end",
      "  end",
    ),
    "",
    "branch hall",
    "  Target.",
    "end",
  ];

  test("forces the `if` around a pinned menu in place of another one the line needs", () => {
    const lines = twoWays("      + [Far.]");
    expect(routeOf(lines, "Target.", ["[Far.]"])).toEqual([
      "forced away",
      "pinned Far.",
    ]);
  }, 120_000);

  test("does not force the `if` around a pinned menu whose option then needs one more", () => {
    const lines = twoWays("      + [Far.]", "        & shut = true");
    expect(routeOf(lines, "Target.", ["[Far.]"])).toEqual(["forced no"]);
  }, 120_000);

  const PLAIN = (index: number) => [
    "  choose",
    `    + [A${index}.]`,
    `    + [B${index}.]`,
    `    + [C${index}.]`,
    "  end",
  ];
  const GATED = (index: number) => [
    "  choose",
    `    + [A${index}.]`,
    "    if no then",
    `      + [B${index}.]`,
    "    end",
    `    + [C${index}.]`,
    "  end",
  ];
  const everyMenu = (menus: number) =>
    Array.from({ length: menus }, (_, index) => index);

  test.each([
    ["on every menu", PLAIN, everyMenu, (i: number) => [`pinned B${i}.`]],
    ["on the last menu", PLAIN, (menus: number) => [menus - 1], (i: number) => [`pinned B${i}.`]],
    [
      "on every menu, the first listed in an `if`",
      GATED,
      everyMenu,
      (i: number) => ["forced no", `pinned B${i}.`],
    ],
  ] as const)(
    "searches in proportion to the options, not to their combinations, with two pins %s",
    (_, menu, pinnedMenus, taken) => {
      const [three, six] = [3, 6].map((menus) => {
        const at = pinnedMenus(menus);
        const { route, steps } = planned(
          scene(...everyMenu(menus).flatMap(menu), "  Target."),
          "Target.",
          at.flatMap((index) => [`[B${index}.]`, `[C${index}.]`]),
          budget,
        );
        expect(route).toEqual(
          everyMenu(menus).flatMap((index) =>
            at.includes(index) ? taken(index) : [`auto A${index}.`],
          ),
        );
        return steps;
      });
      expect(six!).toBeLessThan(three! * 5);
    },
    240_000,
  );
});
