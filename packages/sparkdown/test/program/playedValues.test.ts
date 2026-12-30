import { describe, expect, test } from "vitest";
import {
  forgetPlayedScene,
  forgetPlayedValues,
  movePlayedPlaceLines,
  playedPlaceLinesOf,
  playedRowsOf,
  playedValuesFrom,
  recordPlayedValues,
  type PlayedValues,
} from "../../src/program/playedValues";
import { placeKey, type StartingValueListing } from "../../src/program/startingValueLiterals";

const URI = "file:///main.sd";

const SIT = placeKey(URI, 10);

const PLAYED: PlayedValues = {
  cellar: {
    values: { "param:hour": '"nine"', "visits:start": "1", [SIT]: "1", seed: "7" },
    draw: 11,
    turn: 4,
    visitedAt: { "visits:start": 0, [SIT]: 3 },
  },
  attic: { values: { "store:gold": "2" }, draw: 5, turn: 6 },
};

const cardListing = (first: string, fields: Record<string, string>): StartingValueListing => ({
  start: "cellar",
  items: [
    {
      key: "store:card",
      group: "stores",
      name: "card",
      first,
      fields: Object.entries(fields).map(([name, value]) => ({
        key: `store:card.${name}`,
        group: "stores",
        name: `.${name}`,
        first: value,
      })),
    },
    { key: "seed", group: "randomization", name: "seed", first: "0" },
  ],
});

describe("the rows a run's values are kept in", () => {
  const ACE = '{ ["$name"] = "Ace", rank = 1 }';
  const AXE = '{ ["$type"] = "weapon", ["$name"] = "axe" }';
  const BOW = '{ ["$type"] = "weapon", ["$name"] = "bow" }';

  test.each([
    ["a changed field", "{ rank = 1 }", { rank: "1" }, { "store:card": "{ rank = 2 }", "store:card.rank": "2" }, { "store:card.rank": "2" }],
    ["a field gone and one new", "{ rank = 1 }", { rank: "1" }, { "store:card": "{ suit = 3 }", "store:card.rank": "nil" }, { "store:card": "{ suit = 3 }" }],
    ["those in a plain table with a $name", ACE, { rank: "1" }, { "store:card": '{ ["$name"] = "King", suit = 3 }', "store:card.rank": "nil" }, { "store:card": '{ ["$name"] = "King", suit = 3 }' }],
    ["a field that is nil in another define", AXE, { rank: "1" }, { "store:card": BOW, "store:card.rank": "nil" }, { "store:card": BOW, "store:card.rank": "nil" }],
    ["a table that is one no longer", "{ rank = 1 }", { rank: "1" }, { "store:card": "5" }, { "store:card": "5" }],
  ])("are one for %s", (_, first, fields, brought, rows) => {
    expect(playedRowsOf(brought, cardListing(first, fields), 0)).toEqual(rows);
  });

  test("hold the seed once a random number was drawn", () => {
    const listing = cardListing("{ rank = 1 }", { rank: "1" });
    expect(playedRowsOf({}, listing, 0)).toEqual({});
    expect(playedRowsOf({}, listing, 7)).toEqual({ seed: "0" });
    expect(playedRowsOf({ seed: "5" }, listing, 7)).toEqual({ seed: "5" });
    expect(playedRowsOf({ seed: "5" }, listing, 0)).toEqual({ seed: "5" });
  });
});

describe("the played values of a project (I-4636)", () => {
  test("are read from stored data without the parts of the wrong shape", () => {
    expect(playedValuesFrom(JSON.parse(JSON.stringify(PLAYED)))).toEqual(PLAYED);
    for (const stored of [undefined, null, 3, "played", [], [PLAYED]]) {
      expect(playedValuesFrom(stored)).toEqual({});
    }
    expect(
      playedValuesFrom({
        cellar: {
          values: { "store:gold": "2", "store:name": 3, "visits:start": "1", "visits:attic": "1", seed: "7" },
          draw: "11",
          turn: 1.5,
          visitedAt: { "visits:start": -1, "visits:hall": 2, "visits:attic": null, "store:gold": 4, seed: 0 },
          other: true,
        },
        attic: { values: { "store:gold": "2" }, draw: 0, turn: -1, visitedAt: ["visits:start"] },
        hall: { values: {}, turn: 3 },
        yard: { values: [], turn: 3 },
        shed: { turn: 3 },
        loft: null,
      }),
    ).toEqual({
      cellar: {
        values: { "store:gold": "2", "visits:start": "1", "visits:attic": "1", seed: "7" },
        visitedAt: { "visits:start": -1 },
      },
      attic: { values: { "store:gold": "2" }, draw: 0, turn: -1 },
    });
  });

  test("keep a scene named as a property every object has", () => {
    const stored = JSON.parse('{"__proto__": {"values": {"store:gold": "2"}}}');
    const played = playedValuesFrom(stored);
    expect(Object.keys(played)).toEqual(["__proto__"]);
    expect(Object.keys(recordPlayedValues({}, played))).toEqual(["__proto__"]);
    expect(Object.keys(forgetPlayedValues(played, "constructor", ["store:gold"]))).toEqual(["__proto__"]);
  });

  test("take a run's set of a scene whole, and keep the scenes the run did not arrive at", () => {
    const run: PlayedValues = { cellar: { values: { "store:gold": "3" }, draw: 1, turn: 2 } };
    const recorded = recordPlayedValues(PLAYED, run);
    expect(recorded).toEqual({ cellar: run["cellar"], attic: PLAYED["attic"] });
    expect(PLAYED["cellar"]!.turn).toBe(4);
    expect(recordPlayedValues(PLAYED, {})).toEqual(PLAYED);
  });

  test("forget a scene the run arrived at with every value at its first", () => {
    expect(recordPlayedValues(PLAYED, { cellar: { values: {}, draw: 1, turn: 2 } })).toEqual({ attic: PLAYED["attic"] });
  });

  test("forget one value with what goes with it", () => {
    const uncounted = forgetPlayedValues(PLAYED, "cellar", ["visits:start"]);
    expect(uncounted["cellar"]).toEqual({
      values: { "param:hour": '"nine"', [SIT]: "1", seed: "7" },
      draw: 11,
      turn: 4,
      visitedAt: { [SIT]: 3 },
    });
    const unseeded = forgetPlayedValues(uncounted, "cellar", ["seed", SIT]);
    expect(unseeded).toEqual({ cellar: { values: { "param:hour": '"nine"' }, turn: 4 }, attic: PLAYED["attic"] });
    expect(forgetPlayedValues(unseeded, "cellar", ["param:hour"])).toEqual({ attic: PLAYED["attic"] });
    expect(forgetPlayedValues(PLAYED, "hall", ["seed"])).toBe(PLAYED);
  });

  test("forget a whole scene", () => {
    expect(forgetPlayedScene(PLAYED, "cellar")).toEqual({ attic: PLAYED["attic"] });
  });

  test("follow a line through an edit above it, and go with a deleted one", () => {
    expect(playedPlaceLinesOf(PLAYED, URI)).toEqual([10]);
    expect(playedPlaceLinesOf(PLAYED, "file:///other.sd")).toEqual([]);
    const moved = movePlayedPlaceLines(PLAYED, URI, new Map([[10, 12]]));
    const at = placeKey(URI, 12);
    expect(moved["cellar"]).toEqual({
      values: { "param:hour": '"nine"', "visits:start": "1", [at]: "1", seed: "7" },
      draw: 11,
      turn: 4,
      visitedAt: { "visits:start": 0, [at]: 3 },
    });
    const deleted = movePlayedPlaceLines(PLAYED, URI, new Map([[10, null]]));
    expect(deleted["cellar"]).toEqual({
      values: { "param:hour": '"nine"', "visits:start": "1", seed: "7" },
      draw: 11,
      turn: 4,
      visitedAt: { "visits:start": 0 },
    });
    expect(movePlayedPlaceLines(PLAYED, URI, new Map([[10, 10]]))).toBe(PLAYED);
    expect(movePlayedPlaceLines(PLAYED, "file:///other.sd", new Map([[10, 12]]))).toBe(PLAYED);
    const alone: PlayedValues = { cellar: { values: { [SIT]: "1" }, turn: 4, visitedAt: { [SIT]: 3 } } };
    expect(movePlayedPlaceLines(alone, URI, new Map([[10, null]]))).toEqual({});
  });
});
