import { afterEach, describe, expect, test, vi } from "vitest";
import { TOP_LEVEL_START } from "@impower/sparkdown/src/compiler/types";
import { forgetPlayedValues, recordPlayedValues, type PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import type { Game } from "../../src/game/core/classes/Game";
import {
  INTERROGATION,
  MARKET,
  gameOf,
  lineWith,
  optionKey,
  playing,
  shownText,
  trackOf,
} from "../harness/playedRuns";
import { URI, decisionsOf, recompile, shown } from "../harness/startingValuesGame";

afterEach(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const CROSSROADS = [
  "scene start",
  "  choose",
  "    * [Cellar.] -> cellar",
  "    * [Attic.] -> attic",
  "  end",
  "end",
  "scene cellar",
  "  A dark cellar.",
  "end",
  "scene attic",
  "  A dusty attic.",
  "end",
];

describe("the values a run brings to each scene's top", () => {
  test("hold the arguments, stores and visits of a scene entered by a divert", () => {
    const { game, playTo } = playing(INTERROGATION);
    playTo("Where were you at nine?", ["Sit."]);
    const sit = optionKey(INTERROGATION, "* [Sit.]");
    expect(game.playedArrivals()).toEqual({
      interrogation: {
        values: { "param:hour": '"nine"', "store:trust": "2", "visits:start": "1", [sit]: "1" },
        draw: 0,
        turn: 0,
        visitedAt: { "visits:start": -1, [sit]: 0 },
      },
    });
  });

  test.each(["A word aside.", "Back in the market with 110."])(
    "stay those of a scene's top when a tunnel out of it returns, for a run stopped on %j",
    (text) => {
      const { game, playTo } = playing(MARKET);
      playTo(text);
      const { market, aside, ...others } = game.playedArrivals();
      expect(market?.values).toEqual({ "param:hour": '"noon"', "visits:start": "1" });
      expect(aside?.values).toEqual({ "store:gold": "10", "visits:start": "1", "visits:market": "1" });
      expect(others).toEqual({});
    },
  );

  test("are those of the last lap for a scene that diverts to its own top", () => {
    const { game, playTo } = playing(trackOf(3));
    playTo("Done.");
    const { track, ...others } = game.playedArrivals();
    expect(track?.values).toEqual({ "param:lap": "3", "store:laps": "2", "visits:start": "1" });
    expect(others).toEqual({});
  });

  test("are captured once for each lap of a loop, and only when the game is told to record them", () => {
    const laps = 1000;
    const captures = [false, true].map((recordsSceneArrivals) => {
      const { game, playTo } = playing(trackOf(laps), { recordsSceneArrivals });
      const reads = vi.spyOn(game.vm, "saveValues");
      playTo("Done.");
      return reads.mock.calls.length;
    });
    expect(captures).toEqual([0, laps]);
  });

  test("are none for the scene a run starts in, or with the option off", () => {
    const inside = playing(MARKET, { from: "A word aside." });
    inside.playTo("A word aside.");
    expect(inside.game.playedArrivals()).toEqual({});
    const off = playing(INTERROGATION, { recordsSceneArrivals: false });
    off.playTo("Where were you at nine?", ["Sit."]);
    expect(off.game.playedArrivals()).toEqual({});
  });

  test("are none in a preview, or for a route that is only planned", async () => {
    const { game } = gameOf(MARKET);
    game.setStartFrom({ file: URI, line: lineWith(MARKET, "Back in the market") });
    game.simulate();
    expect(game.simulation).toBe("success");
    expect(game.playedArrivals()).toEqual({});
    await game.preview(URI, lineWith(MARKET, "Back in the market"));
    expect(shown(game)).toContain("Back in the market with 110.");
    expect(game.playedArrivals()).toEqual({});
  });

  test("lose the arrivals a rollback undid once the run goes on from the beat it went back to", async () => {
    const { game, playTo } = playing(CROSSROADS);
    playTo("A dark cellar.", ["Cellar."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    playTo("A dusty attic.", ["Attic."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["attic"]);
  });

  test.each(["rolled back and forward", "rolled back to the menu itself"])(
    "lose an arrival no line followed, once the run is %s",
    async (way) => {
      const lines = CROSSROADS.toSpliced(1, 0, "  First.", "  Second.");
      const { game, playTo } = playing(lines);
      playTo("Second.");
      game.clickedToContinue();
      const menu = game.history.heldChoices.at(-1);
      game.setBreakpoints([{ file: URI, line: lineWith(lines, "A dark cellar.") }]);
      game.chosePathToContinue(0);
      expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
      if (way === "rolled back to the menu itself") {
        expect((await game.rollBack("beat", menu)).moved).toBe(true);
      } else {
        expect((await game.rollBack("beat")).moved).toBe(true);
        expect((await game.rollForward("beat")).moved).toBe(true);
      }
      expect(game.history.behindLatest).toBe(false);
      expect(game.playedArrivals()).toEqual({});
      game.setBreakpoints([]);
      playTo("A dusty attic.", ["Attic."]);
      expect(Object.keys(game.playedArrivals())).toEqual(["attic"]);
    },
  );

  test("leave out a scene an edit removed or made a function while the run stood in it", () => {
    const { game, playTo, compiler } = playing(MARKET);
    playTo("A word aside.");
    recompile(compiler, game, MARKET.join("\n").replaceAll("aside", "nook"));
    expect(Object.keys(game.playedArrivals())).toEqual(["market"]);
    const made = playing(MARKET);
    made.playTo("A word aside.");
    const kept = MARKET.slice(0, lineWith(MARKET, "scene aside")).filter((line) => !line.includes("-> aside ->"));
    recompile(made.compiler, made.game, [...kept, "function aside()", "  return 1", "end"].join("\n"));
    expect(Object.keys(made.game.playedArrivals())).toEqual(["market"]);
  });

  test("hold a scene the run was stepping into when an edit moved it", () => {
    const lines = ["scene start", "  Start.", "  -> cellar(1, 2)", "end", "scene cellar(a, b)", "  Here {a} {b}.", "end"];
    const { game, playTo, compiler } = playing(lines);
    const observer = (game as any)._scenes;
    for (let steps = 0; steps < 200 && observer._entering === null; steps += 1) {
      game.step("in");
    }
    expect(observer._entering).toBe("cellar");
    expect(game.playedArrivals()).toEqual({});
    recompile(compiler, game, ["scene attic", "  Attic.", "end", ...lines].join("\n"));
    playTo("Here 1 2.");
    expect(game.playedArrivals()["cellar"]?.values).toMatchObject({ "param:a": "1", "param:b": "2" });
  });

  test.each([
    {
      named: "a start line that only diverts",
      lines: ["scene start", '  -> interrogation("nine")', "end", "scene interrogation(hour)", "  Where were you at {hour}?", "  Go on.", "end"],
      from: "scene start",
      shows: "Where were you at nine?",
      brought: { interrogation: { "param:hour": '"nine"', "visits:start": "1" } },
    },
    {
      named: "each scene of a chain",
      lines: ["store x = 0", "scene start", "  -> hall", "end", "scene hall", "  x += 1", "  -> cellar(x, 2)", "end", "scene cellar(a, b)", "  x += 1", "  Here {a} {b}.", "end"],
      from: "scene start",
      shows: "Here 1 2.",
      brought: {
        hall: { "visits:start": "1" },
        cellar: { "param:a": "1", "param:b": "2", "store:x": "1", "visits:start": "1", "visits:hall": "1" },
      },
    },
    {
      named: "the last lap of a scene that diverts to its own top",
      lines: ["store x = 0", "scene track", "  x += 1", "  if x < 3 then", "    -> track", "  end", "  Lap {x}.", "end"],
      from: "x += 1",
      shows: "Lap 3.",
      brought: { track: { "store:x": "2" } },
    },
    {
      named: "a tunnel that returns after the start line, but not the one before it",
      lines: ["store x = 0", "scene start", "  -> before ->", "  x += 1", "  -> aside ->", "  Back with {x}.", "end", "scene before", "  x += 10", "  Passed.", "  ->->", "end", "scene aside", "  x += 100", "  ->->", "end"],
      from: "  x += 1",
      shows: "Back with 111.",
      brought: { aside: { "store:x": "11", "visits:start": "1", "visits:before": "1" } },
    },
    {
      named: "no scene for a tunnel before the start line or a divert after the first shown line",
      lines: ["scene start", "  -> before ->", "  Shown.", "  -> cellar", "end", "scene before", "  Passed.", "  ->->", "end", "scene cellar", "  Dark.", "end"],
      from: "Shown.",
      shows: "Shown.",
      brought: {},
    },
  ])("hold $named, where the run goes there before its first shown line", async ({ lines, from, shows, brought }) => {
    const { game } = playing(lines, { from });
    const broughtBy = () =>
      Object.fromEntries(Object.entries(game.playedArrivals()).map(([scene, { values }]) => [scene, values]));
    expect(shownText(game)).toContain(shows);
    expect(broughtBy()).toEqual(brought);
    game.clickedToContinue();
    if ((await game.rollBack("beat")).moved) {
      expect(broughtBy()).toMatchObject(brought);
    }
    const off = playing(lines, { from, recordsSceneArrivals: false });
    expect(shownText(off.game)).toBe(shownText(playing(lines, { from }).game));
    expect(off.game.playedArrivals()).toEqual({});
  });

  test("are not read on the way to the line a run starts on", () => {
    const lines = ["scene start", "  -> aside ->", "  -> aside ->", "  Shown.", "end", "scene aside", "  Passed.", "  ->->", "end"];
    const { game } = gameOf(lines);
    game.setStartFrom({ file: URI, line: lineWith(lines, "Shown.") });
    const reads = vi.spyOn(game.vm, "saveValues");
    game.simulate();
    expect(game.simulation).toBe("success");
    expect(reads).not.toHaveBeenCalled();
    game.start();
    expect(game.playedArrivals()).toEqual({});
  });

  test("are only the new run's when the same game starts again", () => {
    const { game, playTo } = playing(CROSSROADS);
    playTo("A dark cellar.", ["Cellar."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    game.reset();
    game.setStartFrom({ file: URI, line: 0 });
    game.simulate();
    game.start();
    expect(game.playedArrivals()).toEqual({});
    playTo("A dusty attic.", ["Attic."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["attic"]);
  });

  test("are those of the lap a rollback plays again, for a run stepped onto the divert that begins it", async () => {
    const lines = [
      "store laps = 0",
      "scene start",
      "  Start.",
      "  -> track",
      "end",
      "scene track",
      "  laps += 1",
      "  Lap {laps}.",
      "  -> track",
      "end",
    ];
    const lapsOf = (game: Game) => game.playedArrivals()["track"]?.values["store:laps"];
    const { game, playTo } = playing(lines);
    playTo("Lap 3.");
    expect(lapsOf(game)).toBe("2");
    for (let steps = 0; steps < 50 && lapsOf(game) !== "3"; steps += 1) {
      game.step("in");
    }
    expect(lapsOf(game)).toBe("3");
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(lapsOf(game)).toBe("2");
    playTo("Lap 4.");
    expect(lapsOf(game)).toBe("3");
  });

  test("are held from the beat whose checkpoint already stands in the scene, where a stream reads ahead", () => {
    const lines = [
      "store gold = 0",
      "replace layout main {",
      "  textbox {",
      "    content #kind=dialogue #clear { text }",
      "  }",
      "}",
      "layout phone {",
      "  thread {",
      "    stream #advance=auto #pause=0.6s {",
      "      template.bubble #kind=dialogue { text }",
      "    }",
      "  }",
      "}",
      "define character.GUIDE {",
      '  name = "Guide"',
      "}",
      "scene start",
      "  GUIDE: Before.",
      "  [[open phone]]",
      "  GUIDE: First bubble.",
      "  gold = 5",
      "  -> cellar",
      "end",
      "scene cellar",
      "  GUIDE: Second bubble.",
      "end",
    ];
    const { game, playTo } = playing(lines, { from: "GUIDE: Before." });
    playTo("First bubble.");
    expect(shownText(game)).not.toContain("Second bubble.");
    expect(game.playedArrivals()["cellar"]?.values).toMatchObject({ "store:gold": "5" });
    expect(game.restoreCheckpoint(game.checkpoints.length - 1)).toBe(true);
    expect(game.program.chunks!.sceneAt(game.vm.standing().previous!)).toBe("cellar");
  });

  test.each(["fail", "none"] as const)(
    "are none for a scene that opens with a divert, for a run placed at its top after a simulation of %s",
    (simulation) => {
      const lines = ["scene start", "  -> cellar", "end", "scene cellar", "  A dark cellar.", "end"];
      const { game } = gameOf(lines);
      game.setStartFrom({ file: URI, line: 0 });
      if (simulation === "fail") {
        game.simulation = "fail";
      }
      game.start();
      expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    },
  );
});

const previewing = (
  lines: readonly string[],
  text: string,
  played: PlayedValues,
  values: StartingValues = {},
) => {
  const { game, compiler } = gameOf(lines, { played, values });
  game.setStartFrom({ file: URI, line: lineWith(lines, text) });
  game.simulate();
  expect(game.simulation).toBe("success");
  return { shows: shown(game).trim(), decisions: decisionsOf(game, compiler) };
};

const playedBy = (
  lines: readonly string[],
  text: string,
  choices: readonly string[] = [],
  values: StartingValues = {},
) => {
  const { game, playTo } = playing(lines, { values });
  playTo(text, choices);
  return { text: shownText(game).trim(), played: recordPlayedValues({}, game.playedArrivals()) };
};

const READS = "{count.turns()}, {count.turns(-> start)}, {count.visits(-> start)}, {math.random(1000)}";

const ARRIVALS: readonly [ways: string, lines: readonly string[], line: string, text: string, choices: readonly string[]][] = [
  [
    "a divert",
    [
      "scene start",
      "  First {math.random(1000)}.",
      "  choose",
      "    * [Go] -> cellar",
      "  end",
      "end",
      "scene cellar",
      `  Here ${READS}.`,
      "end",
    ],
    "Here",
    "Here",
    ["Go"],
  ],
  [
    "a divert through a variable to a scene with two parameters",
    [
      "store where = -> cellar",
      "scene start",
      "  First {math.random(1000)}.",
      "  -> where(1, {2, 3})",
      "end",
      "scene cellar(a, b)",
      `  Here {a}, {b[2]}, ${READS}.`,
      "end",
    ],
    "Here",
    "Here",
    [],
  ],
  [
    "a tunnel to a scene that draws before its first line",
    [
      "store roll = 0",
      "scene start",
      "  First.",
      "  -> cellar ->",
      "end",
      "scene cellar",
      "  roll = math.random(1000)",
      `  Here {roll}, ${READS}.`,
      "  ->->",
      "end",
    ],
    "Here",
    "Here",
    [],
  ],
  [
    "a thread",
    [
      "store bag = {coins = 1}",
      "scene start",
      "  First.",
      "  bag.coins = 4",
      "  <- cellar",
      "  Last.",
      "end",
      "scene cellar",
      `  Here {bag.coins}, ${READS}.`,
      "end",
    ],
    "Here",
    "Here",
    [],
  ],
  [
    "a return to the scene the story starts in",
    [
      "store rounds = 0",
      "scene start",
      `  Round {rounds}: ${READS}.`,
      "  choose",
      "    + [Again.]",
      "  end",
      "  rounds += 1",
      "  -> hall",
      "end",
      "scene hall",
      "  Hall.",
      "  -> start",
      "end",
    ],
    "Round {rounds}:",
    "Round 1:",
    ["Again."],
  ],
];

const bagRun = (first: string, change: string, reads: string): string[] => [
  `store bag = ${first}`,
  "define weapon.axe {",
  "  store power = 4",
  "}",
  "define weapon.bow {",
  "  store power = 9",
  "}",
  "scene start",
  "  First.",
  `  ${change}`,
  "  -> cellar",
  "end",
  "scene cellar",
  `  Bag ${reads}.`,
  "end",
];

describe("a scene started with its played values", () => {
  test("shows where the run was in the random sequence as the seed's row, and starts it over once that is forgotten", () => {
    const lines = [
      "scene start",
      "  Rolled {math.random(1, 100000)}.",
      "  -> cellar",
      "end",
      "scene cellar",
      "  Here {math.random(1, 100000)}.",
      "end",
    ];
    const run = playedBy(lines, "Here");
    expect(run.played["cellar"]?.values).toEqual({ "visits:start": "1", seed: "0" });
    expect(previewing(lines, "Here", run.played).shows).toBe(run.text);
    const fresh = previewing(lines, "Here", {}).shows;
    expect(fresh).not.toBe(run.text);
    expect(previewing(lines, "Here", forgetPlayedValues(run.played, "cellar", ["visits:start"])).shows).toBe(run.text);
    expect(previewing(lines, "Here", forgetPlayedValues(run.played, "cellar", ["seed"])).shows).toBe(fresh);
    expect(previewing(lines, "Here", run.played, { cellar: { seed: "0" } }).shows).toBe(fresh);
  });

  test("still reads the run's turn when no name the run brought is in the script now", () => {
    const lines = ["scene start", "  Turn {count.turns()}.", "end"];
    const played = { start: { values: { "store:gone": "1" }, draw: 0, turn: 3 } };
    expect(previewing(lines, "Turn", played).shows).toBe("Turn 4.");
    expect(previewing(lines, "Turn", {}).shows).toBe("Turn 0.");
  });

  test.each([
    ["a changed field", "{coins = 1, keys = 0}", "bag.coins = 4", "{bag.coins} {bag.keys}", { "store:bag.coins": "4" }],
    ["two changed fields", "{coins = 1, keys = 0}", "bag = {coins = 4, keys = 2}", "{bag.coins} {bag.keys}", { "store:bag.coins": "4", "store:bag.keys": "2" }],
    ["a field it did not have", "{coins = 1}", "bag = {coins = 4, gems = 2}", "{bag.coins} {bag.gems}", { "store:bag": "{ coins = 4, gems = 2 }" }],
    ["a field gone", "{coins = 1, keys = 3}", "bag = {coins = 4}", "{bag.coins} {bag.keys}", { "store:bag.coins": "4", "store:bag.keys": "nil" }],
    ["a field gone and one it did not have", "{coins = 1, keys = 3}", "bag = {coins = 1, gems = 2}", "{bag.keys} {bag.gems}", { "store:bag": "{ coins = 1, gems = 2 }" }],
    ["a longer list", "{1, 2}", "bag = {1, 2, 3}", "{#bag}", { "store:bag": "{ 1, 2, 3 }" }],
    ["another define", "weapon.axe", "bag = weapon.bow", "{bag.power}", { "store:bag": '{ ["$type"] = "weapon", ["$name"] = "bow" }', "store:bag.power": "9" }],
  ])("holds a table store with %s once, and starts from its first value once that is forgotten", (_, first, change, reads, stores) => {
    const lines = bagRun(first, change, reads);
    const run = playedBy(lines, "Bag");
    const values = run.played["cellar"]!.values;
    expect(Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith("store:")))).toEqual(stores);
    expect(previewing(lines, "Bag", run.played).shows).toBe(run.text);
    const fresh = previewing(lines, "Bag", {}).shows;
    expect(fresh).not.toBe(run.text);
    expect(previewing(lines, "Bag", forgetPlayedValues(run.played, "cellar", Object.keys(stores))).shows).toBe(fresh);
  });

  test("shows what the run showed and forces nothing, and starts from a value set over a played one", () => {
    const { played } = playedBy(INTERROGATION, "Take your time.", ["Sit."]);
    expect(previewing(INTERROGATION, "Where were you", {}).shows).toContain("Where were you at nil?");
    expect(previewing(INTERROGATION, "Where were you", played).shows).toContain("Where were you at nine?");
    expect(previewing(INTERROGATION, "Take your time.", {}).decisions).toEqual(["forced"]);
    const reached = previewing(INTERROGATION, "Take your time.", played);
    expect(reached.shows).toContain("Take your time.");
    expect(reached.decisions).not.toContain("forced");
    const byHand = { interrogation: { "store:trust": "-1" } };
    const turned = previewing(INTERROGATION, "Quickly.", played, byHand);
    expect(turned.shows).toContain("Quickly.");
    expect(turned.decisions).not.toContain("forced");
    expect(previewing(INTERROGATION, "Where were you", played, byHand).shows).toContain("Where were you at nine?");
  });

  test("shows the lap the run ended on, and the total before a tunnel out of it", () => {
    expect(previewing(trackOf(3), "Lap {lap}.", playedBy(trackOf(3), "Done.").played).shows).toContain("Lap 3.");
    const { played } = playedBy(MARKET, "Back in the market");
    expect(previewing(MARKET, "Back in the market", played).shows).toContain("Back in the market with 110.");
  });

  test.each([
    ["with a store it holds", { "store:gold": "5" }, 5],
    ["with no store it holds", { "store:gone": "5" }, 0],
  ])("starts a story that has lost its start scene, %s", (_, values, gold) => {
    const played = { start: { values, draw: 11, turn: 1 } };
    const { game } = gameOf(["store gold = 0"], { played });
    game.setStartFrom({ file: URI, line: 0 });
    game.simulate();
    expect(game.simulation).toBe("fail");
    expect(() => game.start()).not.toThrow();
    expect(game.vm.saveValues().values).toContainEqual({ key: "store:gold", value: gold });
    const renamed = gameOf(["store gold = 0", "scene opening", "  Hello.", "end"], { played }).game;
    expect(() => renamed.jumpTo(TOP_LEVEL_START, true)).not.toThrow();
    expect(renamed.vm.saveValues().values).toContainEqual({ key: "store:gold", value: gold });
    expect(renamed.vm.standing().status).toBe("stopped");
  });

  test.each(ARRIVALS)("reads on its first line what the run read after %s", (_, lines, line, text, choices) => {
    const run = playedBy(lines, text, choices, { start: { seed: "5" } });
    expect(run.text).toMatch(/ (-?\d+, )+\d+\.$/);
    expect(previewing(lines, line, run.played).shows).toBe(run.text);
    expect(previewing(lines, line, {}).shows).not.toBe(run.text);
  });
});
