import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { quiet, rootOf } from "../luau-conformance/flowBodies";
import { expectExactDepth } from "./programScopes";

const LOOPS: [name: string, open: string, close: string][] = [
  ["for", "for i = 1, 3 do", "end"],
  ["for in", "for i, v in {7, 8, 9} do", "end"],
  ["repeat", "repeat", "until n >= 3"],
  ["while", "while n < 3 do", "end"],
];

const scriptOf = (open: string, close: string) =>
  [
    "store n = 0",
    "store f = nil",
    "scene start",
    "  local a = 1",
    `  ${open}`,
    "    & n = n + 1",
    "    Pass {a}.",
    "    local a = n * 10",
    "    & f = function() return a end",
    "    Mid {a} {f()}.",
    "    do",
    "      local b = a + 1",
    "      Deep {a} {b}.",
    "    end",
    `  ${close}`,
    "  After {a} {f()} {n}.",
    "end",
    "",
  ].join("\n");

const BEATS = [
  ...[1, 2, 3].flatMap((n) => [`Pass 1.`, `Mid ${n}0 ${n}0.`, `Deep ${n}0 ${n}1.`]),
  "After 1 30 3.",
];

const engine = (text: string) => {
  const story = new ProgramStory(rootOf(text));
  story.onError = (message) => {
    throw new Error(message);
  };
  return story;
};

const advance = (story: ProgramStory, count = Infinity): string[] =>
  quiet(() => {
    const beats: string[] = [];
    while (story.canContinue && beats.length < count) {
      const text = (story.Continue() ?? "").trim();
      expectExactDepth(story, `after ${JSON.stringify(text)}`);
      if (text) {
        beats.push(text);
      }
    }
    return beats;
  });

const loaded = (text: string, save: string) => {
  const story = engine(text);
  quiet(() => story.loadSave(save));
  expectExactDepth(story, "after the load");
  return story;
};

describe("a save taken in a pass of a loop (I-4159)", () => {
  it.each(LOOPS)("loads at every beat of a `%s`, with the pass's locals", (_name, open, close) => {
    const text = scriptOf(open, close);
    expect(advance(engine(text))).toEqual(BEATS);
    BEATS.forEach((_, k) => {
      const story = engine(text);
      advance(story, k + 1);
      const again = loaded(text, story.toSave());
      expect(again.loadedSaveReport?.exact).toBe(true);
      expect(advance(again), `the save after beat ${k + 1}`).toEqual(BEATS.slice(k + 1));
    });
  });

  it.each(LOOPS)("loads in the body of a choice that a `%s` offers, with the locals around it", (_name, open, close) => {
    const text = [
      "store n = 0",
      "scene start",
      "  local a = 1",
      "  choose",
      `    ${open}`,
      "      & n = n + 1",
      "      local a = n * 10",
      "      + Pick {a}",
      "        Took {a}.",
      "        Still {a}.",
      `    ${close}`,
      "  end",
      "  After {a}.",
      "end",
      "",
    ].join("\n");
    const story = engine(text);
    advance(story);
    quiet(() => story.ChooseChoiceIndex(1));
    expect(advance(story, 2)).toEqual(["Pick 20", "Took 20."]);
    const again = loaded(text, story.toSave());
    expect(again.loadedSaveReport?.exact).toBe(true);
    expect(advance(again)).toEqual(["Still 20.", "After 1."]);
  });

  const OLD_SAVES: Record<string, Record<string, string>> = JSON.parse(
    readFileSync(new URL("./fixtures/program-save-one-loop-scope.json", import.meta.url), "utf8"),
  );

  it.each(LOOPS.slice(0, 3).flatMap(([name, open, close]) => Object.keys(OLD_SAVES[name]!).map((beat) => [name, beat, open, close] as const)))(
    "loads after the `%s` when the program that wrote it ran every pass in one scope, saved at %s",
    (name, beat, open, close) => {
      const story = loaded(scriptOf(open, close), OLD_SAVES[name]![beat]!);
      expect(story.loadedSaveReport?.warnings.join(" ")).toMatch(/the loop's code differs/);
      expect(advance(story)).toEqual(["After 1 20 2."]);
    },
  );
});
