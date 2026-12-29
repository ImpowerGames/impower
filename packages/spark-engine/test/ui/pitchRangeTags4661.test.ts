import { afterEach, describe, expect, test, vi } from "vitest";
import { BeatTimelineCompiler } from "../../src/game/modules/interpreter/timeline/BeatTimelineCompiler";
import type { Phrase } from "../../src/game/modules/interpreter/types/Phrase";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const BUNNY = `define character.BUNNY {
  name = "Bunny"
}
define inflection.BUNNY {
  statement = { 1, 0, -1, -2 }
}
`;

interface Letter {
  char: string;
  pitch: number | undefined;
  speed: number;
}

afterEach(() => vi.restoreAllMocks());

async function lettersOf(line: string, cue = "BUNNY: "): Promise<Letter[]> {
  const scanned: Phrase[][] = [];
  const apply = BeatTimelineCompiler.prototype.applyPunctuationAndProsody;
  vi.spyOn(BeatTimelineCompiler.prototype, "applyPunctuationAndProsody").mockImplementation(function (
    this: BeatTimelineCompiler,
    phrases,
    options,
  ) {
    apply.call(this, phrases, options);
    scanned.push(phrases);
  });
  const h = createHarness(`${BUNNY}\nscene start\n  ${cue}${line}\nend\n`, 0);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  expect(h.nextBeat()).toBeTruthy();
  h.game.destroy();
  vi.restoreAllMocks();
  const target = cue ? "dialogue" : "action";
  const body = scanned.find((entry) => entry.some((phrase) => phrase.target === target && phrase.text?.trim()));
  expect(body === undefined, `the scan of the ${target} text is missing`).toBe(false);
  return body!.flatMap((phrase) =>
    (phrase.chunks ?? []).flatMap(({ text, pitch, speed }) =>
      [...(text ?? "")].map((char) => ({ char, pitch, speed })),
    ),
  );
}

const textOf = (letters: readonly Letter[]) => letters.map(({ char }) => char).join("");

const part = (letters: readonly Letter[], text: string): Letter[] => {
  const at = textOf(letters).indexOf(text);
  expect(at, `${text} in ${textOf(letters)}`).toBeGreaterThanOrEqual(0);
  return letters.slice(at, at + text.length);
};

const pitchesOf = (letters: readonly Letter[], text: string) =>
  part(letters, text).map(({ pitch }) => (pitch === 0 ? 0 : pitch));

const speedsOf = (letters: readonly Letter[], text: string) => [
  ...new Set(part(letters, text).map(({ speed }) => speed)),
];

const held = (text: string, pitch: number) => [...text].map(() => pitch);

const times = (pitches: readonly (number | undefined)[], factor: number) =>
  pitches.map((pitch) => pitch! * factor || 0);

describe("<pitch=N> sets the pitch up to </pitch> (I-4661)", () => {
  test.each([
    ["pitch", "</pitch>"],
    ["p", "</p>"],
  ])("<%s=-3> holds its text at -3, and the text after %s has an untagged line's pitch", async (name, close) => {
    const plain = await lettersOf("Lower now, and back in my own voice.");
    const tagged = await lettersOf(`<${name}=-3>Lower now,${close} and back in my own voice.`);
    expect(textOf(tagged)).toBe(textOf(plain));
    expect(pitchesOf(tagged, "Lower now,")).toEqual(held("Lower now,", -3));
    const after = pitchesOf(plain, " and back in my own voice.");
    expect(new Set(after).size).toBeGreaterThan(1);
    expect(pitchesOf(tagged, " and back in my own voice.")).toEqual(after);
  });

  test("a run of tags with no closing tags is a melody, and the last lasts to the end of the line", async () => {
    const letters = await lettersOf("<pitch=4>La, <pitch=7>la, <pitch=11>laaa!");
    expect(letters.map(({ pitch }) => pitch)).toEqual([...held("La, ", 4), ...held("la, ", 7), ...held("laaa!", 11)]);
  });

  test("a tag left open ends with its line", async () => {
    const plain = await lettersOf("One more\\\n  and another.");
    const tagged = await lettersOf("One <pitch=6>more\\\n  and another.");
    expect(pitchesOf(tagged, "more")).toEqual(held("more", 6));
    expect(pitchesOf(tagged, "and another.")).toEqual(pitchesOf(plain, "and another."));
  });

  test("</pitch> with nothing open changes nothing", async () => {
    expect(await lettersOf("Well, </pitch>I am *very* sure.")).toEqual(await lettersOf("Well, I am *very* sure."));
  });
});

describe("<pitch*=N> multiplies the pitch the line works out (I-4661)", () => {
  test.each([
    ["a marked word", "I said ", "*no*", "no", ", and I meant it."],
    ["a word in capitals", "I said ", "NEVER", "NEVER", ", and I meant it."],
    ["the falling end of a sentence", "I said it and ", "I meant it.", "I meant it.", ""],
  ])("twice the pitch of %s, and no other letter's", async (_label, before, written, shown, after) => {
    const plain = await lettersOf(`${before}${written}${after}`);
    const tagged = await lettersOf(`${before}<pitch*=2>${written}</pitch>${after}`);
    expect(textOf(tagged)).toBe(textOf(plain));
    const untagged = pitchesOf(plain, shown);
    expect(untagged.some((pitch) => pitch !== 0)).toBe(true);
    expect(pitchesOf(tagged, shown)).toEqual(times(untagged, 2));
    expect(pitchesOf(tagged, before)).toEqual(pitchesOf(plain, before));
    expect(pitchesOf(tagged, after)).toEqual(pitchesOf(plain, after));
  });

  test.each([1, 0, -1, 0.5])("N can be %s", async (factor) => {
    const plain = await lettersOf("I said *no*.");
    const tagged = await lettersOf(`I said <pitch*=${factor}>*no*.`);
    expect(pitchesOf(tagged, "no.")).toEqual(times(pitchesOf(plain, "no."), factor));
  });

  test.each(["<pitch*>", "<pitch*=>", "<pitch*=loud>"])("%s changes nothing", async (tag) => {
    const plain = await lettersOf("I said *no*.");
    const tagged = await lettersOf(`I said ${tag}*no*.`);
    expect(tagged.map(({ pitch }) => pitch)).toEqual(plain.map(({ pitch }) => pitch));
  });

  test("a tag left open ends with its line", async () => {
    const plain = await lettersOf("One *more*\\\n  and another.");
    const tagged = await lettersOf("One <pitch*=2>*more*\\\n  and another.");
    expect(pitchesOf(tagged, "more")).toEqual(times(pitchesOf(plain, "more"), 2));
    expect(pitchesOf(tagged, "and another.")).toEqual(pitchesOf(plain, "and another."));
  });

  test("a line no character speaks has no pitch to multiply", async () => {
    const plain = await lettersOf("It says *no* here.", "");
    const tagged = await lettersOf("It says <pitch*=2>*no*</pitch> here.", "");
    expect(textOf(tagged)).toBe("It says no here.");
    expect(tagged.map(({ pitch }) => pitch)).toEqual(plain.map(() => undefined));
  });
});

describe("one pitch tag is in force at a time (I-4661)", () => {
  test("a tag inside another replaces it until its own </pitch>", async () => {
    const plain = await lettersOf("One *two* three four.");
    const between = await lettersOf("<pitch=4>One </pitch>*two*<pitch=4> three</pitch> four.");
    const multiplied = await lettersOf("<pitch=4>One <pitch*=2>*two*</pitch> three</pitch> four.");
    expect(pitchesOf(multiplied, "One ")).toEqual(held("One ", 4));
    expect(pitchesOf(multiplied, "two")).toEqual(times(pitchesOf(between, "two"), 2));
    expect(pitchesOf(multiplied, " three")).toEqual(held(" three", 4));
    expect(pitchesOf(multiplied, " four.")).toEqual(pitchesOf(plain, " four."));

    const set = await lettersOf("<pitch*=3>One <pitch=5>*two*</pitch> three</pitch> four.");
    expect(pitchesOf(set, "two")).toEqual(held("two", 5));
    expect(pitchesOf(set, " three")).toEqual(times(pitchesOf(plain, " three"), 3));
    expect(pitchesOf(set, " four.")).toEqual(pitchesOf(plain, " four."));
  });
});

describe("<speed=N> sets the speed up to </speed> (I-4661)", () => {
  test("</speed> returns to the speed before the tag, the nearest open one first", async () => {
    const letters = await lettersOf("One <speed=0.5>two <speed=2>three</speed> four</speed> five.");
    expect(speedsOf(letters, "One ")).toEqual([1]);
    expect(speedsOf(letters, "two ")).toEqual([0.5]);
    expect(speedsOf(letters, "three")).toEqual([2]);
    expect(speedsOf(letters, " four")).toEqual([0.5]);
    expect(speedsOf(letters, " five.")).toEqual([1]);
  });

  test("a tag left open lasts to the end of its line", async () => {
    const letters = await lettersOf("One <speed=0.5>two\\\n  three.");
    expect(speedsOf(letters, "two")).toEqual([0.5]);
    expect(speedsOf(letters, "three.")).toEqual([1]);
  });

  test("</speed> with nothing open changes nothing", async () => {
    expect(speedsOf(await lettersOf("One </speed>two."), "One two.")).toEqual([1]);
  });
});
