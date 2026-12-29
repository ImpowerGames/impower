import { afterEach, describe, expect, test, vi } from "vitest";
import { recordPlayedValues, type PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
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
      expect(market!.values).toEqual({ "param:hour": '"noon"', "visits:start": "1" });
      expect(aside!.values).toEqual({ "store:gold": "10", "visits:start": "1", "visits:market": "1" });
      expect(others).toEqual({});
    },
  );

  test("are those of the last lap for a scene that diverts to its own top", () => {
    const { game, playTo } = playing(trackOf(3));
    playTo("Done.");
    const { track, ...others } = game.playedArrivals();
    expect(track!.values).toEqual({ "param:lap": "3", "store:laps": "2", "visits:start": "1" });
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
    const lines = [
      "scene start",
      "  choose",
      "    * [Cellar.]",
      "      -> cellar",
      "    * [Attic.]",
      "      -> attic",
      "  end",
      "end",
      "scene cellar",
      "  A dark cellar.",
      "end",
      "scene attic",
      "  A dusty attic.",
      "end",
    ];
    const { game, playTo } = playing(lines);
    playTo("A dark cellar.", ["Cellar."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(Object.keys(game.playedArrivals())).toEqual(["cellar"]);
    playTo("A dusty attic.", ["Attic."]);
    expect(Object.keys(game.playedArrivals())).toEqual(["attic"]);
  });

  test("leave out a scene an edit removed while the run stood in it", () => {
    const { game, playTo, compiler } = playing(MARKET);
    playTo("A word aside.");
    recompile(compiler, game, MARKET.join("\n").replaceAll("aside", "nook"));
    expect(Object.keys(game.playedArrivals())).toEqual(["market"]);
  });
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

describe("a scene started with its played values", () => {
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

  test.each(ARRIVALS)("reads on its first line what the run read after %s", (_, lines, line, text, choices) => {
    const run = playedBy(lines, text, choices, { start: { seed: "5" } });
    expect(run.text).toMatch(/ (-?\d+, )+\d+\.$/);
    expect(previewing(lines, line, run.played).shows).toBe(run.text);
    expect(previewing(lines, line, {}).shows).not.toBe(run.text);
  });
});
