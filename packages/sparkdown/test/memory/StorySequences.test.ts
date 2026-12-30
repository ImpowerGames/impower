import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { choicesOf, lines, memoryStory, playOn, run } from "./memoryRecordingHarness";

const reset = (story: CorpusStory, seed: number) => story.perform({ op: "reset", seed });

const DRAWS = 1200;

const SHUFFLE_NAME_SUM = 3174;

const picking = (head: string, passes: number, ...before: string[]): string =>
  lines(
    'store picks = ""',
    "function pick()",
    `  return ${head} | "a" | "b" | "c" | "d" | "e" end`,
    "end",
    "scene start",
    ...before,
    `  for i = 1, ${passes} do`,
    '    & picks = picks .. (pick() or "-")',
    "  end",
    "  {picks}",
    "end",
  );

const picks = (story: CorpusStory): string => playOn(story).beats.join("");

describe("an alternator's arms", () => {
  test.for([
    ["queue", "abcde--"],
    ["chain", "abcdeee"],
    ["cycle", "abcdeab"],
  ] as const)("a %s goes through its arms in the order they are written", ([head, order], context) => {
    const story = memoryStory(picking(head, 7), context);
    expect(picks(story)).toBe(order);
  });

  test("each alternator counts for itself, and one in a choice's text goes on each time the choice is raised", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  label again",
        '  Line {cycle | "x" | "y"} {queue | "1" | "2" | "3"}.',
        "  choose",
        '    + Take {chain | "first" | "second" | "third"}',
        "  end",
        "  -> again",
        "end",
      ),
      context,
    );
    const texts: string[] = [];
    for (let round = 0; round < 3; round += 1) {
      const { beats, stop } = playOn(story);
      texts.push(...beats, ...choicesOf(stop));
      story.perform({ op: "choose", index: 0 });
    }
    expect(texts).toEqual([
      "Line x 1.",
      "Take first",
      "Take second",
      "Line y 2.",
      "Take third",
      "Take third",
      "Line x 3.",
      "Take third",
    ]);
  });
});

describe("a shuffle under a seed", () => {
  test.for(["shuffle", "shuffle queue", "shuffle chain", "shuffle cycle"])(
    "a %s picks the same arms each time the story is made anew with the seed, and others with another",
    (head, context) => {
      const story = memoryStory(picking(head, 12), context);
      const under = (seed: number): string => {
        reset(story, seed);
        return picks(story);
      };
      const first = under(5);
      expect([...first.slice(0, 5)].sort().join("")).toBe("abcde");
      expect(under(6)).not.toBe(first);
      expect(under(5)).toBe(first);
      expect(under(-3)).toHaveLength(12);
      expect(under(2_147_483_647)).toHaveLength(12);
      expect(under(2 ** 40)).toHaveLength(12);
    },
  );

  test(`a shuffle draws ${DRAWS} times under one seed`, (context) => {
    const story = memoryStory(picking("shuffle", DRAWS), context);
    reset(story, 42);
    const { stop, draws } = run(story);
    expect(stop.kind).toBe("beat");
    expect(draws).toBe(DRAWS);
  });

  test("a round whose generator would begin at 0 is dealt in an order of its own", (context) => {
    const story = memoryStory(picking("shuffle", 5), context);
    reset(story, -2_147_483_646 - SHUFFLE_NAME_SUM);
    expect(picks(story)).toBe(OVER_TYPESCRIPT_VM ? "abcde" : "bcdae");
  });

  test("each round deals each arm once after a seed with a fraction, whose whole part is the seed", (context) => {
    const story = memoryStory(picking("shuffle", 10, "  & math.randomseed(1.5)"), context);
    expect(picks(story)).toBe(OVER_TYPESCRIPT_VM ? "aedcaaedca" : "aedcbaedcb");
  });

  test("a story made with no seed takes one from the host's time", (context) => {
    const story = memoryStory(picking("shuffle", 20), context);
    const first = picks(story);
    story.perform({ op: "reset" });
    expect(picks(story)).toBe(first);
    reset(story, 76);
    expect(picks(story)).toBe(first);
  });
});
