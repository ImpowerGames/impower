import { describe, expect, it } from "vitest";
import {
  errorsOf,
  MAIN_URI as MAIN,
  programCompiler,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "./programHarness";

const DEFS = "inmemory:///scripts/defs.sd";

const lines = (...text: string[]) => [...text, ""].join("\n");

const played = (files: Record<string, string>, context: RecordingContext) => {
  const { program } = programCompiler(files).compile(MAIN);
  expect(errorsOf(program)).toEqual([]);
  const run = storyBeats(recordedScript(files, context));
  return { beats: run.beats.map((beat) => beat.text.trim()), errors: run.errors };
};

const ACTOR = lines("define character.actor {", '  title = "Sir"', "  store hp = 7", "}");
const KNIGHT = lines("define character.knight as actor {", '  weapon = "Lance"', "}");
const HERO = lines("define character.hero as actor {", '  name = "Knight"', "}");
const SQUIRE = lines("define character.hero as knight {", '  name = "Squire"', "}");

const scene = (...reads: string[]) =>
  lines("scene start", ...reads.map((read) => `  Value {${read}}.`), "end");

const HERO_SCENE = scene("character.hero.name", "character.hero.title", "character.hero.hp");
const HERO_PLAYS = { beats: ["Value Knight.", "Value Sir.", "Value 7."], errors: [] };

describe("a define whose parent is declared later", () => {
  it.for([
    ["the parent first", ACTOR + HERO],
    ["the child first", HERO + ACTOR],
  ] as const)("plays its own and its parent's values with %s", ([, defines], context) => {
    expect(played({ [MAIN]: defines + HERO_SCENE }, context)).toEqual(HERO_PLAYS);
  });

  it.for([
    ["the child in main and the parent in a script", HERO, ACTOR],
    ["the parent in main and the child in a script", ACTOR, HERO],
  ] as const)("plays its own and its parent's values with %s", ([, inMain, inScript], context) => {
    expect(played({ [MAIN]: inMain + HERO_SCENE, [DEFS]: inScript }, context)).toEqual(HERO_PLAYS);
  });

  it.for([
    ["root first", [ACTOR, KNIGHT, SQUIRE]],
    ["leaf first", [SQUIRE, KNIGHT, ACTOR]],
    ["middle first", [KNIGHT, SQUIRE, ACTOR]],
    ["root between", [SQUIRE, ACTOR, KNIGHT]],
  ] as const)("plays every value of a chain three deep declared %s", ([, defines], context) => {
    const reads = ["name", "weapon", "title", "hp"].map((field) => `character.hero.${field}`);
    expect(played({ [MAIN]: defines.join("") + scene(...reads) }, context)).toEqual({
      beats: ["Value Squire.", "Value Lance.", "Value Sir.", "Value 7."],
      errors: [],
    });
  });

  it("changes a stored value it inherits without changing its parent's", (context) => {
    const text = lines(
      "scene start",
      "  & character.hero.hp = character.hero.hp - 4",
      "  Value {character.hero.hp}.",
      "  Value {character.actor.hp}.",
      "end",
    );
    expect(played({ [MAIN]: HERO + ACTOR + text }, context)).toEqual({ beats: ["Value 3.", "Value 7."], errors: [] });
  });
});
