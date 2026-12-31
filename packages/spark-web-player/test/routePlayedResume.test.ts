import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { RoutePin } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { faithfulBudget } from "@impower/sparkdown/src/route";
import { afterEach, describe, expect, test } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";

const URI = "inmemory:///main.sd";

const SOURCE = `store gone = false
store barred = false

scene start
  choose
    * [Walk.]
      Walked.
    * [Run.]
      Ran.
  end
  Between the menus.
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      & gone = true
      Left.
  end
  After the menus.
  if barred then
    -> away
  end
  One more beat.
  Target.
end

scene away
  Away.
end
`;

const LEAVING = `store flag = false
store barred = false

scene start
  choose
    * [First.]
      & flag = true
      Chose first.
    * [Second.]
      Chose second.
  end
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      Left.
      if barred then
        -> away
      end
  end
  Target.
end

scene away
  Away.
end
`;

const FORCED = `store flag = true
store opened = false

scene start
  choose
    * [First.]
      & flag = false
      Chose first.
    * [Second.]
      Chose second.
  end
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      Left.
  end
  if opened then
    Target.
  end
end
`;

const MENUS = `scene start
  choose
    + [Step 1.]
      Beat 1.
  end
  choose
    + [Step 2.]
      Beat 2.
  end
  choose
    + [Step 3.]
      Beat 3.
  end
  Checkpoint beat.
  choose
    + [Auto.]
      Auto beat.
    + [Played.]
      Played beat.
  end
  Target.
end
`;

const GUARDED = `store flag = false
store barred = false

scene start
  choose
    * [First.]
      Chose first.
    * [Second.]
      & flag = true
      Chose second.
  end
  if not barred then
    choose
      * [Stay.]
        Stayed.
      * [Leave.]
        Left.
    end
  end
  Target.
end
`;

const UNDECIDED = `store flag = false
store barred = false
store shut = false

scene start
  if flag then
    & barred = true
  end
  Between.
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      Left.
      if shut then
        -> away
      end
  end
  Target.
end

scene away
  Away.
end
`;

const pinOf = (text: string, source = SOURCE) => ({
  uri: URI,
  line: source.split("\n").findIndex((line) => line.includes(text)),
  offer: 1,
});

const RUN = pinOf("[Run.]");
const LEAVE = pinOf("[Leave.]");

const budget = { ...faithfulBudget };
afterEach(() => {
  Object.assign(faithfulBudget, budget);
});

const GAME_OPTIONS = {
  now: () => 0,
  setTimeout: ((fn: Function) => {
    fn();
    return 0;
  }) as never,
};

class Session {
  readonly compiler = new SparkdownCompiler();
  readonly resumedAfter: (number | undefined)[] = [];
  game?: Game;
  undecided = false;
  version = 1;

  constructor(
    readonly played: RoutePin[],
    public text = SOURCE,
    readonly pins: RoutePin[] = [],
  ) {
    this.compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [
        {
          uri: URI,
          type: "script",
          name: "main",
          ext: "sd",
          text,
          version: 1,
          languageId: "sparkdown",
        },
      ],
    } as never);
    this.compiler.addEventListener("compiler/didCompile", (params) =>
      this.route(params.program),
    );
  }

  protected route(program: SparkProgram) {
    if (!this.game) {
      const game = gameUnderTest({ program, ...GAME_OPTIONS } as never);
      const search = game.searchRoute.bind(game);
      game.searchRoute = (from, to, options) => {
        this.resumedAfter.push(options?.resumeFrom?.choices.length);
        return search(from, to, options);
      };
      game.setPlayedChoices(this.played);
      game.setRoutePins(this.pins);
      if (this.undecided) {
        this.leaveFirstConditionUndecided(game);
      }
      this.game = game;
    } else {
      this.game.updateProgram(program);
    }
    this.game.setStartFrom(program.startFrom!);
    searchRouteTo(
      this.game,
      this.game.startAddress!,
      new RouteSearchLog(),
      {},
    );
  }

  protected leaveFirstConditionUndecided(game: Game) {
    const run = game.vm.run.bind(game.vm);
    let first: number | undefined;
    game.vm.run = (options) => {
      const result = run(options);
      const { stop } = result;
      if (stop.kind !== "decision") {
        return result;
      }
      first ??= stop.site;
      return stop.site === first
        ? { ...result, stop: { ...stop, value: null } }
        : result;
    };
  }

  edit(find: string, replace: string) {
    const offset = this.text.indexOf(find);
    expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
    const at = (end: number) => {
      const before = this.text.slice(0, end).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    this.version += 1;
    this.compiler.updateDocument({
      textDocument: { uri: URI, version: this.version },
      contentChanges: [
        {
          range: { start: at(offset), end: at(offset + find.length) },
          text: replace,
        },
      ],
    });
    this.text =
      this.text.slice(0, offset) +
      replace +
      this.text.slice(offset + find.length);
  }

  compile(text = "Target.") {
    const line = this.text.split("\n").findIndex((l) => l.includes(text));
    this.resumedAfter.length = 0;
    this.compiler.compile({
      textDocument: { uri: URI },
      startFrom: { file: URI, line },
    });
    const game = this.game!;
    return {
      simulation: game.simulation,
      steps: game.plannedRoute!.steps.length,
      fallback: game.plannedRoute!.fallback === true,
      cut: game.plannedRoute!.playedCut === true,
      choices: game
        .previewRouteOf(game.plannedRoute!)
        .decisions.map((d) => [d.kind, d.text, d.playedNotFollowed]),
    };
  }
}

const afterEdit = (
  played: RoutePin[],
  find: string,
  replace: string,
  before = SOURCE,
  pins: RoutePin[] = [],
) => {
  const session = new Session(played, before, pins);
  const first = session.compile().choices;
  session.edit(find, replace);
  const resumed = session.compile();
  const searches = [...session.resumedAfter];
  const fresh = new Session(played, session.text, pins).compile();
  return { first, resumed, fresh, searches };
};

describe("a resumed search and the choices last played", () => {
  test("keeps a route that took every played choice, up to the edit", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "One more beat.",
      "One more beat.\n  Another beat.",
    );
    const followed = [
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ];
    expect(first).toEqual(followed);
    expect(searches).toEqual([2]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual(followed);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches from before the first menu that offered a choice where a played choice was left, and takes it once an edit lets it through", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "if gone then",
      "if barred then",
      SOURCE.replace("if barred then", "if gone then"),
    );
    expect(first).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", "route"],
    ]);
    expect(searches).toEqual([undefined]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual([
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches from the top where an edit leaves a kept played choice reaching the line only by forcing a condition", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "if barred then",
      "if gone then",
    );
    expect(first).toEqual([
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(searches).toEqual([2, undefined]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", "route"],
    ]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  for (const planner of ["first", "fallback"] as const) {
    const usePlanner = () => {
      if (planner === "fallback") {
        faithfulBudget.nodes = 0;
      }
    };

    test(`takes another option at an earlier menu where an edit bars the played choice after the one kept (${planner} planner)`, () => {
      usePlanner();
      const { first, resumed, fresh, searches } = afterEdit(
        [pinOf("[Leave.]", LEAVING)],
        "if barred then",
        "if flag then",
        LEAVING,
      );
      expect(first).toEqual([
        ["auto", "First.", undefined],
        ["played", "Leave.", undefined],
      ]);
      expect(searches).toEqual([1, undefined]);
      expect(resumed.fallback).toBe(planner === "fallback");
      expect(resumed.choices).toEqual([
        ["auto", "Second.", undefined],
        ["played", "Leave.", undefined],
      ]);
      expect(resumed).toEqual(fresh);
    }, 120_000);

    test(`takes a played choice the route left once an edit inside that choice's own lines lets it through (${planner} planner)`, () => {
      usePlanner();
      const before = LEAVING.replace("if barred then", "if not barred then");
      const { first, resumed, fresh } = afterEdit(
        [pinOf("[Leave.]", before)],
        "if not barred then",
        "if flag then",
        before,
      );
      expect(first).toEqual([
        ["auto", "First.", undefined],
        ["auto", "Stay.", "route"],
      ]);
      expect(resumed.choices).toEqual([
        ["auto", "Second.", undefined],
        ["played", "Leave.", undefined],
      ]);
      expect(resumed).toEqual(fresh);
    }, 120_000);
  }

  const PIN_TAKEN = [
    ["auto", "First.", "route"],
    ["pinned", "Leave.", undefined],
  ];

  test("leaves a kept played choice where an edit makes it pass a pinned one by", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [pinOf("[Second.]", GUARDED)],
      "if not barred then",
      "if not flag then",
      GUARDED,
      [pinOf("[Leave.]", GUARDED)],
    );
    expect(first).toEqual([
      ["played", "Second.", undefined],
      ["pinned", "Leave.", undefined],
    ]);
    expect(searches).toEqual([1, undefined]);
    expect(resumed.choices).toEqual(PIN_TAKEN);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("leaves a kept played choice where an edit lets another option reach a pinned one the route had not met", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [pinOf("[Second.]", GUARDED)],
      "if barred then",
      "if not flag then",
      GUARDED.replace("if not barred then", "if barred then"),
      [pinOf("[Leave.]", GUARDED)],
    );
    expect(first).toEqual([["played", "Second.", undefined]]);
    expect(searches).toEqual([undefined]);
    expect(resumed.choices).toEqual(PIN_TAKEN);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("takes another option at an earlier menu where an edit lets it reach the line without the condition the route forced", () => {
    const { first, resumed, fresh } = afterEdit(
      [pinOf("[Leave.]", FORCED)],
      "if opened then",
      "if flag then",
      FORCED,
    );
    expect(first.map(([kind]) => kind)).toEqual(["auto", "played", "forced"]);
    expect(resumed.choices).toEqual([
      ["auto", "Second.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("takes the other side of an earlier condition the search cannot decide where an edit bars the played choice after the one kept", () => {
    const played = [pinOf("[Leave.]", UNDECIDED)];
    const session = new Session(played, UNDECIDED);
    session.undecided = true;
    const taken = () => {
      const { choices } = session.compile();
      const [first] = session.game!.plannedRoute!.decisions;
      return { choices, first: first!.value };
    };
    const followed = [["played", "Leave.", undefined]];
    expect(taken()).toMatchObject({ choices: followed, first: true });
    session.edit("if shut then", "if barred then");
    expect(taken()).toMatchObject({ choices: followed, first: false });
    expect(session.resumedAfter).toHaveLength(2);
    expect(session.resumedAfter.at(-1)).toBeUndefined();
  }, 120_000);

  test("forces no further condition after a played choice the fallback planner kept while only the previewed line is edited", () => {
    faithfulBudget.nodes = 0;
    const { first, resumed, fresh, searches } = afterEdit(
      [pinOf("[Run.]", BARRED_AFTER_PLAYED)],
      "Target.",
      "Target. More.",
      BARRED_AFTER_PLAYED,
    );
    expect(first).toEqual([
      ["played", "Run.", undefined],
      AUTO_SECOND,
      ["forced", "", undefined],
    ]);
    expect(resumed.choices).toEqual(first);
    expect(resumed).toEqual(fresh);
    expect(searches).toEqual([undefined]);
  }, 120_000);

  test("is cut short by the limit exactly where a search from the top is", () => {
    const played = [pinOf("[Played.]", MENUS)];
    const cuts = [6, 7, 8, 9, 10, 11, 12].map((nodes) => {
      faithfulBudget.nodes = nodes;
      const session = new Session(played, MENUS);
      session.compile("Played beat.");
      const resumed = session.compile();
      expect(session.resumedAfter[0], `nodes ${nodes}`).toBe(3);
      expect(resumed.fallback, `nodes ${nodes}`).toBe(false);
      expect(resumed, `nodes ${nodes}`).toEqual(
        new Session(played, MENUS).compile(),
      );
      return resumed.cut;
    });
    expect(new Set(cuts)).toEqual(new Set([true, false]));
  }, 120_000);

  test("searches again when the played choices change and the script does not", () => {
    const session = new Session([RUN]);
    expect(session.compile().choices).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", undefined],
    ]);
    session.game!.setPlayedChoices([LEAVE]);
    expect(session.compile().choices).toEqual([
      ["auto", "Walk.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(session.resumedAfter).toEqual([undefined]);
    session.compile();
    expect(session.resumedAfter).toEqual([]);
  }, 120_000);
});

const BARRED = `store flag = false
store barred = false

scene start
  Opening.
  choose
    * [First.]
      & flag = true
      Chose first.
    * [Second.]
      Chose second.
  end
  if barred then
    -> away
  end
  Target.
end

scene away
  Away.
end
`;

const PASSED_BY = `store flag = false
store barred = false

scene start
  Opening.
  if flag then
    choose
      * [Stay.]
        Stayed.
    end
  end
  choose
    * [First.]
      Chose first.
    * [Second.]
      Chose second.
  end
  if barred then
    -> away
  end
  Target.
end

scene away
  Away.
end
`;

const GUARDED_BY_FIRST = `store flag = false
store barred = false

scene start
  choose
    * [First.]
      & flag = true
      Chose first.
    * [Second.]
      Chose second.
  end
  if not barred then
    choose
      * [Stay.]
        Stayed.
      * [Leave.]
        Left.
    end
  end
  choose
    * [Go.]
      Gone.
  end
  Target.
end
`;

const OPENED = `store flag = false

scene start
  Opening.
  Second beat.
  & flag = false
  choose
    * [First.]
      Chose first.
    * [Second.]
      & flag = false
      Chose second.
  end
  if flag then
    -> away
  end
  Target.
end

scene away
  Away.
end
`;

const BARRED_AFTER_PLAYED = `store flag = false

scene start
  choose
    * [Walk.]
      Walked.
    * [Run.]
      Ran.
  end
  Between the menus.
  choose
    * [First.]
      & flag = true
      Chose first.
    * [Second.]
      if not flag then
        -> away
      end
  end
  if flag then
    -> away
  end
  if not flag then
    Target.
  end
end

scene away
  Away.
end
`;

const FORCED_AWAY = BARRED.replace("if barred then", "if not barred then");

const AUTO_FIRST = ["auto", "First.", undefined];
const AUTO_SECOND = ["auto", "Second.", undefined];
const FORCED_ROUTE = [AUTO_FIRST, ["forced", "", undefined]];

describe("a resumed search with no choice played", () => {
  test("takes another option at an earlier menu where an edit makes the kept one force a condition", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [],
      "if barred then",
      "if flag then",
      BARRED,
    );
    expect(first).toEqual([AUTO_FIRST]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual([AUTO_SECOND]);
    expect(resumed).toEqual(fresh);
    expect(searches).toEqual([1, undefined]);
  }, 120_000);

  test("takes another option at an earlier menu where an edit makes the kept one pass a pinned one by", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [],
      "if not barred then",
      "if not flag then",
      GUARDED_BY_FIRST,
      [pinOf("[Leave.]", GUARDED_BY_FIRST)],
    );
    const after = [
      ["pinned", "Leave.", undefined],
      ["auto", "Go.", undefined],
    ];
    expect(first).toEqual([AUTO_FIRST, ...after]);
    expect(resumed.choices).toEqual([AUTO_SECOND, ...after]);
    expect(resumed).toEqual(fresh);
    expect(searches).toEqual([1, undefined]);
  }, 120_000);

  test("takes another option where an edit off the route lets it reach the line without the condition the route forced", () => {
    const { first, resumed, fresh } = afterEdit(
      [],
      "Chose second.",
      "& barred = true\n      Chose second.",
      FORCED_AWAY,
    );
    expect(first).toEqual(FORCED_ROUTE);
    expect(resumed.choices).toEqual([AUTO_SECOND]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("forces an earlier condition to meet a pinned option once an edit leaves no route that forces nothing", () => {
    const { first, resumed, fresh } = afterEdit(
      [],
      "if barred then",
      "if not barred then",
      PASSED_BY,
      [pinOf("[Stay.]", PASSED_BY)],
    );
    expect(first).toEqual([AUTO_FIRST]);
    expect(resumed.choices).toContainEqual(["pinned", "Stay.", undefined]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches with the first planner again where an edit brings a cheaper route within its limit", () => {
    faithfulBudget.nodes = 3;
    const session = new Session([], FORCED_AWAY);
    const first = session.compile();
    expect(first).toMatchObject({ fallback: true, choices: FORCED_ROUTE });
    session.edit("if not barred then", "if flag then");
    const resumed = session.compile();
    expect(resumed).toMatchObject({ fallback: false, choices: [AUTO_SECOND] });
    expect(resumed).toEqual(new Session([], session.text).compile());
  }, 120_000);

  test("searches with the first planner where an edit before the first menu makes the fallback planner's route cost more", () => {
    faithfulBudget.nodes = 0;
    const session = new Session([], OPENED);
    expect(session.compile()).toMatchObject({
      fallback: true,
      choices: [AUTO_FIRST],
    });
    faithfulBudget.nodes = budget.nodes;
    session.edit("& flag = false", "& flag = true");
    const resumed = session.compile();
    expect(session.resumedAfter).toEqual([0, undefined]);
    expect(resumed).toMatchObject({ fallback: false, choices: [AUTO_SECOND] });
    expect(resumed).toEqual(new Session([], session.text).compile());
  }, 120_000);

  test("keeps every pick of a route that forces a condition while only the previewed line is edited", () => {
    faithfulBudget.nodes = 0;
    const { first, resumed, fresh, searches } = afterEdit(
      [],
      "Target.",
      "Target. More.",
      FORCED_AWAY,
    );
    expect(first).toEqual(FORCED_ROUTE);
    expect(searches).toEqual([1]);
    expect(resumed.choices).toEqual(FORCED_ROUTE);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("keeps every pick of a route that never meets a pinned option while only the previewed line is edited", () => {
    const { resumed, fresh, searches } = afterEdit(
      [],
      "Target.",
      "Target. More.",
      PASSED_BY,
      [pinOf("[Stay.]", PASSED_BY)],
    );
    expect(searches).toEqual([1]);
    expect(resumed.choices).toEqual([AUTO_FIRST]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("replays a route that forces a condition while an edit changes nothing the story runs", () => {
    const { first, resumed, searches } = afterEdit(
      [],
      "  Target.",
      "  // A note.\n  Target.",
      FORCED_AWAY,
    );
    expect(first).toEqual(FORCED_ROUTE);
    expect(searches).toEqual([]);
    expect(resumed.choices).toEqual(FORCED_ROUTE);
  }, 120_000);

  for (const [named, edits] of [
    ["swaps", []],
    ["swaps, beside an edit of the previewed line,", [["Target.", "Target. More."]]],
  ] as const) {
    test(`takes another option where an edit ${named} two statements off the route that let it reach the line`, () => {
      const [on, off] = ["      & barred = true\n", "      & barred = false\n"];
      const chosen = "      Chose second.";
      const session = new Session(
        [],
        FORCED_AWAY.replace(chosen, on + off + chosen),
      );
      expect(session.compile().choices).toEqual(FORCED_ROUTE);
      session.edit(on + off, off + on);
      for (const [find, replace] of edits) {
        session.edit(find, replace);
      }
      const resumed = session.compile();
      expect(resumed.choices).toEqual([AUTO_SECOND]);
      expect(resumed).toEqual(new Session([], session.text).compile());
    }, 120_000);
  }
});
