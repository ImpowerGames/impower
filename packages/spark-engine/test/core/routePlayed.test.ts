import { afterEach, describe, expect, test } from "vitest";
import { alternatorAt } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import {
  faithfulBudget,
  lastSearchStats,
  planRoute,
  type SearchOptions,
} from "@impower/sparkdown/src/route";
import type {
  PreviewRoute,
  ScriptSource,
} from "../../src/game/core/types/PreviewRoute";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

interface Offer {
  uri: string;
  line: number;
  offer: number;
}

interface Choices {
  pins?: Offer[];
  played?: Offer[];
}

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
  return { compiler, program: requireChunks(result.program) };
}

const newGame = (program: unknown) =>
  gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const at = (line: number, offer = 1): Offer => ({
  uri: URI,
  line: line - 1,
  offer,
});

function preview(lines: string[], line: number, choices: Choices = {}) {
  const { compiler, program } = compileSrc(lines.join("\n"));
  const game = newGame(program);
  game.setRoutePins(choices.pins ?? []);
  game.setPlayedChoices(choices.played ?? []);
  game.setStartFrom({ file: URI, line: line - 1 });
  game.simulate();
  expect(game.simulation).toBe("success");
  const source: ScriptSource = {
    lineText: (uri, at) => compiler.documents.get(uri)?.getLineText(at),
    structure: (uri) => compiler.structureOf(uri),
    alternator: (uri, line, column) =>
      alternatorAt(compiler.documents, uri, line, column),
  };
  const planned = game.plannedRoute!;
  return {
    route: game.previewRouteOf(planned, source),
    fallback: planned.fallback === true,
    stats: { ...lastSearchStats },
  };
}

const entries = (route: PreviewRoute) =>
  route.decisions.map((d) => [
    d.kind,
    d.location.range.start.line + 1,
    d.playedNotFollowed,
  ]);

const playedOptions = (route: PreviewRoute) =>
  route.decisions.map((d) =>
    (d.options ?? []).filter((o) => o.played).map((o) => o.text),
  );

const budget = { ...faithfulBudget };
afterEach(() => {
  Object.assign(faithfulBudget, budget);
});

const twoOptions = [
  "scene start",
  "choose",
  "+ [A]",
  "A beat.",
  "+ [B]",
  "B beat.",
  "end",
  "fin",
  "end",
  "",
];

const interrogation = [
  "store trust = 0",
  "",
  "scene start",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "    * [Show the photograph.]",
  "      trust += 5",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "  if trust > 3 then",
  "    Believed.",
  "  end",
  "  Done.",
  "end",
  "",
];

const detour = [
  "scene start",
  "  choose",
  "    + [Go straight there.]",
  "      Straight.",
  "    + [Take the long way.]",
  "      choose",
  "        + [Past the mill.]",
  "          Mill.",
  "        + [Past the church.]",
  "          Church.",
  "      end",
  "      choose",
  "        + [Over the bridge.]",
  "          Bridge.",
  "      end",
  "  end",
  "  Arrived.",
  "end",
  "",
];

const hub = [
  "store asked = 0",
  "",
  "scene start",
  "  while asked < 2 do",
  "    choose",
  "    + [Ask about the key.]",
  "      & asked += 1",
  "    + [Ask about the letter.]",
  "      & asked += 1",
  "    end",
  "  end",
  "  Done asking.",
  "end",
  "",
];

const example = [
  "store trust = 0",
  "store clues = 0",
  "",
  "scene interrogation",
  "  INSPECTOR:",
  "    Where were you at nine?",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "    * [Show the photograph.]",
  "      trust += 5",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "  if trust > 3 then",
  "    INSPECTOR:",
  "      I believe you.",
  "    for i = 1, 40000 do",
  "      clues += 1",
  "    end",
  "    You found {clues} clues.",
  "  end",
  "end",
  "",
];

const talk = [
  "store stage = 0",
  "",
  "scene start",
  "  while stage < 1 do",
  "    choose",
  "    + [Ask about the key.]",
  "      Key.",
  "    + [Ask about the letter.]",
  "      Letter.",
  "    + [Leave.]",
  "      & stage = 1",
  "    end",
  "  end",
  "  Gone.",
  "end",
  "",
];

const endless = [
  "store total = 0",
  "",
  "scene start",
  "  repeat",
  "    total += 1",
  "  until false",
  "  Target {total}.",
  "end",
  "",
];

describe("the preview's route follows the choices last played", () => {
  test("the option last played is taken over the one listed first", () => {
    const { route } = preview(twoOptions, 8, { played: [at(5)] });
    expect(entries(route)).toEqual([["played", 5, undefined]]);
    expect(route.decisions[0]!.text).toBe("B");
    expect(playedOptions(route)).toEqual([["B"]]);
  }, 120_000);

  test("a pin at the menu wins, and the entry says the played option was left for it", () => {
    const { route } = preview(twoOptions, 8, {
      pins: [at(3)],
      played: [at(5)],
    });
    expect(entries(route)).toEqual([["pinned", 3, "pin"]]);
    expect(playedOptions(route)).toEqual([["B"]]);
  }, 120_000);

  test("an option both pinned and played is pinned", () => {
    const { route } = preview(twoOptions, 8, {
      pins: [at(5)],
      played: [at(5)],
    });
    expect(entries(route)).toEqual([["pinned", 5, undefined]]);
    expect(playedOptions(route)).toEqual([["B"]]);
  }, 120_000);

  test("a played option that reaches the line only by forcing a condition is not taken, and nothing is forced", () => {
    const { route } = preview(interrogation, 13, { played: [at(9)] });
    expect(entries(route)).toEqual([["auto", 7, "route"]]);
    expect(playedOptions(route)).toEqual([["Lie."]]);
  }, 120_000);

  test("a played option that no route to the line takes is not taken", () => {
    const { route } = preview(interrogation, 8, { played: [at(9)] });
    expect(entries(route)).toEqual([["auto", 7, "route"]]);
  }, 120_000);

  test("a played option is taken where every route to the line forces as much", () => {
    const lines = [
      ...interrogation.slice(0, 11),
      "  if trust > 30 then",
      ...interrogation.slice(12),
    ];
    expect(entries(preview(lines, 13).route)).toEqual([
      ["auto", 5, undefined],
      ["forced", 12, undefined],
    ]);
    expect(entries(preview(lines, 13, { played: [at(9)] }).route)).toEqual([
      ["played", 9, undefined],
      ["forced", 12, undefined],
    ]);
  }, 120_000);

  test("a played route with more menus is taken over a shorter one that was not played", () => {
    const { route } = preview(detour, 17, { played: [at(5), at(9)] });
    expect(entries(route)).toEqual([
      ["played", 5, undefined],
      ["played", 9, undefined],
      ["auto", 13, undefined],
    ]);
  }, 120_000);

  test("among routes that leave as few played choices, the one with the fewest menus and the option listed first is taken", () => {
    const { route } = preview(detour, 17, { played: [at(5)] });
    expect(entries(route)).toEqual([
      ["played", 5, undefined],
      ["auto", 7, undefined],
      ["auto", 13, undefined],
    ]);
  }, 120_000);

  test("a played choice at a menu the route does not meet changes nothing", () => {
    const { route, stats } = preview(detour, 17, { played: [at(9)] });
    expect(entries(route)).toEqual([["auto", 3, undefined]]);
    expect(playedOptions(route)).toEqual([[]]);
    expect(stats.playedSearch).toBeNull();
  }, 120_000);

  test("a played choice left on the way to the line leaves the other played choices followed", () => {
    const lines = [
      "scene start",
      "  choose",
      "    + [Left.]",
      "    + [Right.]",
      "  end",
      "  choose",
      "    + [Stay.]",
      "      Stayed.",
      "    + [Go.]",
      "      Went.",
      "  end",
      "end",
      "",
    ];
    const { route } = preview(lines, 8, { played: [at(4), at(9)] });
    expect(entries(route)).toEqual([
      ["played", 4, undefined],
      ["auto", 7, "route"],
    ]);
  }, 120_000);

  test("of two played choices due at one menu the one listed first is taken", () => {
    const { route, stats } = preview(interrogation, 15, {
      played: [at(9), at(7)],
    });
    expect(entries(route)).toEqual([["played", 7, "route"]]);
    expect(playedOptions(route)).toEqual([["Show the photograph.", "Lie."]]);
    expect(stats.playedSearch).not.toBeNull();
  }, 120_000);

  test("of two played choices due at one menu the second is taken where the first does not reach the line", () => {
    const lines = [
      "scene start",
      "  choose",
      "    + [Unplayed.]",
      "    + [Leave.]",
      "      done",
      "    + [Stay.]",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 8, { played: [at(4), at(6)] });
    expect(entries(route)).toEqual([["played", 6, "route"]]);
  }, 120_000);

  test("a played option that no route through reaches the line without forcing is left, however long the loops on its way", () => {
    const { route } = preview(example, 21, { played: [at(12)] });
    expect(entries(route)).toEqual([
      ["auto", 10, "route"],
      ["clipped", 18, undefined],
    ]);
  }, 120_000);

  test("at a menu a loop returns to, a choice played on the second offer is taken the second time and not the first", () => {
    const { route } = preview(hub, 12, { played: [at(8, 2)] });
    expect(
      route.decisions.map((d) => [d.kind, d.text, d.meeting]),
    ).toEqual([
      ["auto", "Ask about the key.", 1],
      ["played", "Ask about the letter.", 2],
    ]);
  }, 120_000);

  test("a menu the route comes back to with nothing changed takes each meeting's played choice", () => {
    const lines = [
      "scene start",
      "  while true do",
      "    choose",
      "    + [Ask.]",
      "    + [Look.]",
      "    + [Leave.]",
      "      break",
      "    end",
      "  end",
      "  Gone.",
      "end",
      "",
    ];
    const { route } = preview(lines, 10, {
      played: [at(5, 1), at(4, 2), at(4, 3), at(6, 4)],
    });
    expect(
      route.decisions.map((d) => [d.kind, d.text, d.meeting]),
    ).toEqual([
      ["played", "Look.", 1],
      ["played", "Ask.", 2],
      ["played", "Ask.", 3],
      ["played", "Leave.", 4],
    ]);
  }, 120_000);

  test("a played choice that would leave a pin further on is not taken", () => {
    const lines = [
      "scene start",
      "  choose",
      "    + [To the menu.]",
      "      choose",
      "        + [One.]",
      "        + [Two.]",
      "      end",
      "    + [Past it.]",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { route } = preview(lines, 10, { pins: [at(6)], played: [at(8)] });
    expect(entries(route)).toEqual([
      ["auto", 3, "route"],
      ["pinned", 6, undefined],
    ]);
  }, 120_000);
});

describe("the search for the played route", () => {
  const usual = [
    ["a pin that forces a condition", interrogation, 13, [at(5)], 8, 138],
    ["a pin the line is not under", interrogation, 8, [at(9)], 8, 128],
    ["a pin on the last option", interrogation, 15, [at(9)], 4, 60],
    ["two pins on one menu", interrogation, 15, [at(9), at(7)], 6, 103],
    ["the guide's example", example, 21, [], 24, 300_063],
    ["the guide's example, pinned", example, 21, [at(8)], 60, 750_134],
    ["the guide's example, the pin left", example, 11, [at(12)], 18, 150_129],
    ["a hub pinned at each meeting", talk, 14, [at(6, 1), at(8, 2), at(10, 3)], 8, 192],
    ["a hub met twice", hub, 12, [], 4, 75],
    ["an endless loop", endless, 7, [], 11, 150_014],
  ] as const;

  test.each(usual)(
    "costs what it did before played choices where none is set: %s",
    (_name, lines, line, pins, nodesExpanded, stepsUsed) => {
      const { stats } = preview([...lines], line, { pins: [...pins] });
      expect({
        nodesExpanded: stats.nodesExpanded,
        stepsUsed: stats.stepsUsed,
        playedSearch: stats.playedSearch,
      }).toEqual({ nodesExpanded, stepsUsed, playedSearch: null });
    },
    120_000,
  );

  test("does not run where the usual route keeps every played choice it meets", () => {
    const without = preview(interrogation, 13).stats;
    const kept = preview(interrogation, 13, { played: [at(7)] });
    expect(entries(kept.route)).toEqual([["played", 7, undefined]]);
    expect(kept.stats).toEqual(without);
    expect(kept.stats.playedSearch).toBeNull();
  }, 120_000);

  test("stops at what the usual search left of the limit, and leaves the usual route", () => {
    const usualRoute = preview(detour, 17);
    const played = [at(5), at(9)];
    const whole = preview(detour, 17, { played }).stats;
    expect(whole.playedSearch!.cut).toBe(false);
    expect(whole.nodesExpanded).toBe(
      usualRoute.stats.nodesExpanded + whole.playedSearch!.nodesExpanded,
    );
    expect(whole.stepsUsed).toBe(
      usualRoute.stats.stepsUsed + whole.playedSearch!.stepsUsed,
    );
    faithfulBudget.nodes = whole.nodesExpanded - 1;
    const { route, stats } = preview(detour, 17, { played });
    expect(entries(route)).toEqual([["auto", 3, "limit"]]);
    expect(stats.playedSearch!.cut).toBe(true);
    expect(stats.nodesExpanded).toBe(faithfulBudget.nodes);
    faithfulBudget.nodes = whole.nodesExpanded;
    expect(entries(preview(detour, 17, { played }).route)[0]).toEqual([
      "played",
      5,
      undefined,
    ]);
  }, 120_000);
});

describe("the fallback planner and the choices last played", () => {
  test("takes the played option where it reaches the line without forcing", () => {
    faithfulBudget.nodes = 0;
    const { route, fallback } = preview(detour, 17, { played: [at(5), at(9)] });
    expect(fallback).toBe(true);
    expect(entries(route)).toEqual([
      ["played", 5, undefined],
      ["played", 9, undefined],
      ["auto", 13, undefined],
    ]);
  }, 120_000);

  test("leaves the played option where it reaches the line only by forcing a condition", () => {
    const lines = [
      "store trust = 0",
      "",
      "scene start",
      "  choose",
      "    * [Show the photograph.]",
      "      trust += 5",
      "    * [Lie.]",
      "  end",
      "  if trust > 3 then",
      "    Believed.",
      "  end",
      "end",
      "",
    ];
    faithfulBudget.nodes = 0;
    const { route, fallback, stats } = preview(lines, 10, { played: [at(7)] });
    expect(fallback).toBe(true);
    expect(entries(route)).toEqual([["auto", 5, "route"]]);
    expect(stats.playedSearch!.cut).toBe(false);
  }, 120_000);

  test("keeps the pin at a menu where another option was played", () => {
    faithfulBudget.nodes = 0;
    const { route, fallback } = preview(twoOptions, 8, {
      pins: [at(3)],
      played: [at(5)],
    });
    expect(fallback).toBe(true);
    expect(entries(route)).toEqual([["pinned", 3, "pin"]]);
  }, 120_000);
});

describe("the order among the routes that leave fewer played choices than the usual one", () => {
  for (const planner of ["first", "fallback"] as const) {
    test(`a route that forces nothing is taken over one that follows another played choice by forcing a condition (${planner} planner)`, () => {
      const lines = [
        "store ok = false",
        "store done = false",
        "",
        "scene start",
        "  choose",
        "    + [Skip.]",
        "      choose",
        "        + [Ask.]",
        "          if ok then",
        "            & done = true",
        "          end",
        "        + [Listen.]",
        "      end",
        "    + [Take.]",
        "      choose",
        "        + [Push.]",
        "          if ok then",
        "            & done = true",
        "          end",
        "        + [Wait.]",
        "          choose",
        "            + [Step.]",
        "          end",
        "          & done = true",
        "      end",
        "  end",
        "  if done then",
        "    Target.",
        "  end",
        "end",
        "",
      ];
      if (planner === "fallback") {
        faithfulBudget.nodes = 0;
      }
      const { route, fallback } = preview(lines, 28, {
        played: [at(12), at(14), at(16)],
      });
      expect(fallback).toBe(planner === "fallback");
      expect(entries(route)).toEqual([
        ["played", 14, undefined],
        ["auto", 20, "route"],
        ["auto", 22, undefined],
      ]);
    }, 120_000);
  }
});

describe("the fallback planner's order among the routes that leave as few played choices", () => {
  test("a played route that forces nothing is taken over a shorter one that forces a condition", () => {
    const lines = [
      "store ok = false",
      "store done = false",
      "",
      "scene start",
      "  choose",
      "    + [Skip.]",
      "    + [Look.]",
      "      if ok then",
      "        & done = true",
      "      else",
      "        choose",
      "          + [Look closer.]",
      "            choose",
      "              + [Look again.]",
      "                & done = true",
      "            end",
      "        end",
      "      end",
      "  end",
      "  if done then",
      "    Target.",
      "  end",
      "end",
      "",
    ];
    faithfulBudget.nodes = 0;
    const { route, fallback } = preview(lines, 21, { played: [at(7)] });
    expect(fallback).toBe(true);
    expect(entries(route)).toEqual([
      ["played", 7, undefined],
      ["auto", 12, undefined],
      ["auto", 14, undefined],
    ]);
  }, 120_000);

  test("the fewest played choices are left when it searches depth first", () => {
    const lines = [
      "scene start",
      "  choose",
      "    + [A1]",
      "    + [B1]",
      "  end",
      "  choose",
      "    + [A2]",
      "    + [B2]",
      "  end",
      "  Target.",
      "end",
      "",
    ];
    faithfulBudget.nodes = 0;
    const { program } = compileSrc(lines.join("\n"));
    const game = newGame(program);
    game.setPlayedChoices([at(3), at(7)]);
    game.setStartFrom({ file: URI, line: 9 });
    const to = game.startAddress!;
    const taken = (played: typeof game.playedOptions | undefined) =>
      planRoute(game.vm, program.chunks!, game.routeStartOf(to), to, {
        searchStrategy: "dfs",
        played,
      })!.choices.map((choice) => choice.options[choice.selected]);
    expect(taken(undefined)).toEqual(["B1", "B2"]);
    expect(taken(game.playedOptions)).toEqual(["A1", "A2"]);
  }, 120_000);
});

describe("a search resumed from picks already made", () => {
  const lines = [
    "store ok = false",
    "",
    "scene start",
    "  choose",
    "    + [A]",
    "      Beat A.",
    "    + [B]",
    "      Beat B.",
    "  end",
    "  choose",
    "    + [C]",
    "    + [D]",
    "  end",
    "  After.",
    "  if ok then",
    "    Target.",
    "  end",
    "end",
    "",
  ];
  const resumedAfterA = (played: Offer, line: number) => {
    const { program } = compileSrc(lines.join("\n"));
    const game = newGame(program);
    game.setPlayedChoices([played]);
    game.setStartFrom({ file: URI, line: 5 });
    game.simulate();
    const { steps, decisions, conditions, choices } = game.plannedRoute!;
    const state = game.vm.capture("keyframe");
    game.setStartFrom({ file: URI, line: line - 1 });
    const to = game.startAddress!;
    const from = game.routeStartOf(to);
    return {
      game,
      search: (costless: boolean, options: SearchOptions) =>
        planRoute(game.vm, program.chunks!, from, to, {
          ...options,
          played: game.playedOptions,
          resumeFrom: {
            state,
            steps,
            decisions,
            conditions,
            choices,
            ...(costless ? { costless } : {}),
          },
        }),
    };
  };

  test("does not search again for a played choice those picks left, and reports no limit for it", () => {
    const { search } = resumedAfterA(at(7), 14);
    const route = search(false, { maxNodes: 2 })!;
    expect(route.fallback).toBe(true);
    expect(route.choices.map((choice) => choice.selected)).toEqual([0, 0]);
    expect(route.playedCut).toBeUndefined();
    expect(lastSearchStats.playedSearch).toEqual({
      nodesExpanded: 0,
      stepsUsed: 0,
      cut: false,
    });
  }, 120_000);

  test("leaves the story reset where the picks were to cost nothing and the route forces a condition", () => {
    const { game, search } = resumedAfterA(at(5), 16);
    expect(search(false, { callerResetsStory: true })).not.toBeNull();
    expect(game.vm.standing().untouched).toBe(false);
    expect(search(true, { callerResetsStory: true })).toBeNull();
    expect(game.vm.standing().untouched).toBe(true);
  }, 120_000);
});

describe("a run's meetings beside the choices last played", () => {
  test("name the played choice on an option the menu did not offer among those the run replaces", () => {
    const lines = [
      "store key = false",
      "",
      "scene start",
      "  choose",
      "    if key then",
      "      * [Show the key.]",
      "    end",
      "    * [Wait.]",
      "  end",
      "  After.",
      "end",
      "",
    ];
    const { program } = compileSrc(lines.join("\n"));
    const game = newGame(program);
    game.setPlayedChoices([at(6)]);
    const option = String(program.chunks!.optionAt(URI, 7));
    expect(game.playedMeetings([{ sources: [option], taken: option }])).toEqual([
      { pin: at(8), others: [at(6)] },
    ]);
    expect(game.runMeetings([{ sources: [option], taken: option }])).toEqual([
      { pin: at(8), others: [] },
    ]);
  }, 120_000);
});
