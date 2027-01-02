import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { choicesOf, lines, mainFile, memoryStory, playOn, run, shownText } from "./memoryRecordingHarness";

const reset = (story: CorpusStory, seed: number) => story.perform({ op: "reset", seed });

const ROLLS = 1000;

const ROUNDS = 40;

const SHUFFLE_NAME_NUMBER = 3260347371;

const SHORT_ROUNDS = 24;

const SEEDS = [0, 1, 99, 2_000_000_000];

const pickingOf = (arms: string, head: string, passes: number, ...before: string[]): string =>
  lines(
    'store picks = ""',
    "function pick()",
    `  return ${head} ${[...arms].map((arm) => `| "${arm}"`).join(" ")} end`,
    "end",
    "scene start",
    ...before,
    `  for i = 1, ${passes} do`,
    '    & picks = picks .. (pick() or "-")',
    "  end",
    "  {picks}",
    "end",
  );

const picking = (head: string, passes: number, ...before: string[]): string =>
  pickingOf("abcde", head, passes, ...before);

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
      "Take first",
      "Line y 2.",
      "Take second",
      "Take second",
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

  test.for(["shuffle", "shuffle cycle"])("a %s deals each round in an order of its own", (head, context) => {
    const story = memoryStory(picking(head, 30), context);
    reset(story, 5);
    const rounds = picks(story).match(/.{5}/g) ?? [];
    expect(rounds).toHaveLength(6);
    expect(rounds.map((round) => [...round].sort().join(""))).toEqual(rounds.map(() => "abcde"));
    expect(rounds.slice(1).filter((round, index) => round === rounds[index])).toEqual([]);
  });

  test.for(["shuffle", "shuffle cycle"])(
    "a %s of two arms repeats the order before in some rounds and turns it round in others, under every seed",
    (head, context) => {
      const story = memoryStory(pickingOf("ab", head, SHORT_ROUNDS * 2), context);
      for (const seed of SEEDS) {
        reset(story, seed);
        const rounds = picks(story).match(/.{2}/g) ?? [];
        expect(rounds).toHaveLength(SHORT_ROUNDS);
        expect(new Set(rounds)).toEqual(new Set(["ab", "ba"]));
        const repeats = rounds.slice(1).filter((round, index) => round === rounds[index]).length;
        expect(repeats, `seed ${seed}: ${rounds.join(" ")}`).toBeGreaterThan(5);
        expect(repeats, `seed ${seed}: ${rounds.join(" ")}`).toBeLessThan(18);
      }
    },
  );

  test("the arm that opens a round of a shuffle of three arms moves by no fixed step from the round before", (context) => {
    const story = memoryStory(pickingOf("abc", "shuffle", SHORT_ROUNDS * 3), context);
    for (const seed of SEEDS) {
      reset(story, seed);
      const rounds = picks(story).match(/.{3}/g) ?? [];
      expect(rounds.map((round) => [...round].sort().join(""))).toEqual(Array.from({ length: SHORT_ROUNDS }, () => "abc"));
      const opens = rounds.map((round) => "abc".indexOf(round[0]!));
      const steps = opens.slice(1).map((arm, index) => (arm - opens[index]! + 3) % 3);
      expect(new Set(steps), `seed ${seed}: ${rounds.join(" ")}`).toEqual(new Set([0, 1, 2]));
    }
  });

  test(`a story under one seed draws ${ROLLS} numbers and deals ${ROUNDS} rounds of a shuffle, each of a seed it drew`, (context) => {
    const story = memoryStory(
      lines(
        'store rolls = ""',
        'store picks = ""',
        "function pick()",
        '  return shuffle | "a" | "b" | "c" | "d" | "e" end',
        "end",
        "scene start",
        `  for i = 1, ${ROLLS} do`,
        "    & rolls = rolls .. math.random(0, 9)",
        "  end",
        `  for i = 1, ${ROUNDS} do`,
        "    & math.randomseed(math.random(1, 1000000))",
        "    for j = 1, 5 do",
        "      & picks = picks .. pick()",
        "    end",
        "  end",
        "  {rolls} {picks}",
        "end",
      ),
      context,
    );
    reset(story, 42);
    const { stop, draws } = run(story);
    expect(draws).toBe(ROLLS + ROUNDS + ROUNDS * 5);
    const [rolls = "", dealt = ""] = (shownText(stop) ?? "").split(" ");
    expect(rolls).toMatch(/^[0-9]+$/);
    expect([rolls.length, rolls.slice(0, 20), new Set(rolls).size]).toEqual([ROLLS, "29646645059211232625", 10]);
    const rounds = dealt.match(/.{5}/g) ?? [];
    expect(rounds.map((round) => [...round].sort().join(""))).toEqual(rounds.map(() => "abcde"));
    expect([rounds.length, rounds.slice(0, 4), new Set(rounds).size]).toEqual([ROUNDS, ["ecbda", "cbead", "cdbae", "acbde"], 33]);
  });

  test.for([
    [
      "alike in one scene",
      [],
      'shuffle | "a" | "b" end',
      'shuffle | "a" | "b" end',
    ],
    [
      "in one scene with their arms turned round",
      [],
      'shuffle | "a" | "b" end',
      'shuffle | "b" | "a" end',
    ],
    [
      "alike in two functions whose names hold the same letters",
      ["function ab()", '  return shuffle | "a" | "b" end', "end", "function ba()", '  return shuffle | "a" | "b" end', "end"],
      "ab()",
      "ba()",
    ],
  ] as const)("two shuffles %s are dealt apart under every seed", ([, functions, one, two], context) => {
    const story = memoryStory(
      lines(
        'store ones = ""',
        'store twos = ""',
        ...functions,
        "scene start",
        `  for i = 1, ${SHORT_ROUNDS * 2} do`,
        `    & ones = ones .. (${one})`,
        `    & twos = twos .. (${two})`,
        "  end",
        "  {ones} {twos}",
        "end",
      ),
      context,
    );
    for (const seed of SEEDS) {
      reset(story, seed);
      const played = picks(story).trim();
      const [ones = "", twos = ""] = played.split(" ").map((dealt) => dealt.match(/.{2}/g) ?? []);
      expect([ones.length, twos.length]).toEqual([SHORT_ROUNDS, SHORT_ROUNDS]);
      const alike = [...ones].filter((round, index) => round === twos[index]).length;
      expect(alike, `seed ${seed}: ${played}`).toBeGreaterThan(4);
      expect(alike, `seed ${seed}: ${played}`).toBeLessThan(20);
    }
  });

  test("an edit that writes a shuffle above its equal hands the new one its order, and one that removes it gives the order back", (context) => {
    const script = (above: boolean): string =>
      lines(
        'store ones = ""',
        'store twos = ""',
        "scene start",
        `  for i = 1, ${SHORT_ROUNDS * 2} do`,
        ...(above ? ['    & ones = ones .. (shuffle | "a" | "b" end)'] : []),
        '    & twos = twos .. (shuffle | "a" | "b" end)',
        "  end",
        "  {ones}-{twos}",
        "end",
      );
    const story = memoryStory(script(false), context);
    const played = (): string[] => {
      reset(story, 5);
      return picks(story).split("-");
    };
    const [, alone = ""] = played();
    expect(alone).toHaveLength(SHORT_ROUNDS * 2);
    expect(story.edit(mainFile(script(true)))).toMatchObject({ ok: true });
    const [ones, twos] = played();
    expect(ones).toBe(alone);
    expect(twos).toHaveLength(SHORT_ROUNDS * 2);
    expect(twos).not.toBe(alone);
    expect(story.edit(mainFile(script(false)))).toMatchObject({ ok: true });
    expect(played()).toEqual(["", alone]);
  });

  test("a round whose generator would begin at 0 is dealt in an order of its own", (context) => {
    const story = memoryStory(picking("shuffle", 5), context);
    reset(story, -SHUFFLE_NAME_NUMBER);
    expect(picks(story)).toBe("bcdae");
  });

  test("a shuffle under the largest safe whole seed is dealt from all of its digits", (context) => {
    const story = memoryStory(picking("shuffle", 10), context);
    reset(story, Number.MAX_SAFE_INTEGER);
    expect(picks(story)).toBe("caedbbaedc");
  });

  test("each round deals each arm once after a seed with a fraction, whose whole part is the seed", (context) => {
    const story = memoryStory(picking("shuffle", 10, "  & math.randomseed(1.5)"), context);
    expect(picks(story)).toBe("adcebaebdc");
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
