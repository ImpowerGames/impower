import { describe, expect, it } from "vitest";
import type { GameContext } from "../../src/game/core/types/GameContext";
import { InterpreterContextView } from "../../src/game/modules/interpreter/context/InterpreterContextView";
import { StoryLineParser } from "../../src/game/modules/interpreter/parse/StoryLineParser";
import { BeatTimelineCompiler } from "../../src/game/modules/interpreter/timeline/BeatTimelineCompiler";
import type { InterpreterBuiltins } from "../../src/game/modules/interpreter/types/InterpreterBuiltins";
import { preludeContext } from "../harness/compilePrelude";
import { partsOf, tagCode } from "../harness/markedParts";

const PRELUDE = preludeContext() as Record<string, any>;

const compileTitle = (
  text: string,
  typewriterOverride: Record<string, unknown>,
  target = "title",
) => {
  const context = {
    ...PRELUDE,
    system: {},
    typewriter: {
      ...PRELUDE["typewriter"],
      [target]: {
        ...PRELUDE["typewriter"]?.[target],
        ...typewriterOverride,
      },
    },
    config: {
      ...PRELUDE["config"],
      interpreter: {
        ...PRELUDE["config"]?.["interpreter"],
        directives: { action: "", title: "^" },
      },
    },
  } as unknown as GameContext<InterpreterBuiltins>;
  const contextView = new InterpreterContextView({ context });
  contextView.setup();
  const parser = new StoryLineParser(contextView);
  const timeline = new BeatTimelineCompiler(contextView);
  const parsed = parser.parse(partsOf(text), target);
  const instructions = timeline.compile(parsed.phrases, ["u-1"], target);
  return { instructions, events: instructions.text?.[target] ?? [] };
};

const wordStartTimes = (events: readonly { text?: string; after?: number }[]) => {
  const words: { word: string; after: number }[] = [];
  let current = "";
  let currentAfter = 0;
  for (const event of events) {
    const chunk = event.text ?? "";
    const after = event.after ?? 0;
    for (const ch of chunk) {
      if (/\s/.test(ch)) {
        if (current) {
          words.push({ word: current, after: currentAfter });
          current = "";
        }
      } else {
        if (!current) {
          currentAfter = after;
        }
        current += ch;
      }
    }
  }
  if (current) {
    words.push({ word: current, after: currentAfter });
  }
  return words;
};

const charTimes = (events: readonly { text?: string; after?: number }[]) =>
  events.flatMap((event) =>
    [...(event.text ?? "")].map((ch) => ({ ch, after: event.after ?? 0 })),
  );

describe("typewriter word_pause", () => {
  it("reveals ACT ONE word-by-word with letter_pause = 0 and word_pause = 0.26 with no trailing pause", () => {
    const { instructions, events } = compileTitle("ACT ONE", {
      letter_pause: 0,
      word_pause: 0.26,
    });

    expect(charTimes(events)).toEqual([
      { ch: "A", after: 0 },
      { ch: "C", after: 0 },
      { ch: "T", after: 0 },
      { ch: " ", after: 0 },
      { ch: "O", after: 0.26 },
      { ch: "N", after: 0.26 },
      { ch: "E", after: 0.26 },
    ]);
    expect(instructions.end).toBeCloseTo(0.26, 6);
  });

  it("steps cleanly across newlines in multi-line titles", () => {
    const { instructions, events } = compileTitle("OPENING CREDITS\nRAFFLES & BUNNY", {
      letter_pause: 0,
      word_pause: 0.26,
    });

    const words = wordStartTimes(events);
    expect(words.map((w) => w.word)).toEqual(["OPENING", "CREDITS", "RAFFLES", "&", "BUNNY"]);
    expect(words[0]!.after).toBeCloseTo(0, 6);
    expect(words[1]!.after).toBeCloseTo(0.26, 6);
    expect(words[2]!.after).toBeCloseTo(0.52, 6);
    expect(words[3]!.after).toBeCloseTo(0.78, 6);
    expect(words[4]!.after).toBeCloseTo(1.04, 6);
    expect(instructions.end).toBeCloseTo(1.04, 6);
  });

  it("composes word_pause on top of letter_pause > 0", () => {
    const { instructions, events } = compileTitle("ACT ONE", {
      letter_pause: 0.025,
      word_pause: 0.2,
    });

    const words = wordStartTimes(events);
    expect(words[0]!.word).toBe("ACT");
    expect(words[0]!.after).toBeCloseTo(0, 6);
    expect(words[1]!.word).toBe("ONE");
    expect(words[1]!.after).toBeCloseTo(0.3, 6);
    expect(instructions.end).toBeCloseTo(0.375, 6);
  });

  it("respects <speed=0> and <speed=2>", () => {
    const instant = compileTitle(`${tagCode("speed=0")}ACT ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(instant.instructions.end).toBe(0);
    expect(wordStartTimes(instant.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0 },
    ]);

    const fast = compileTitle(`${tagCode("speed=2")}ACT ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    const fastWords = wordStartTimes(fast.events);
    expect(fastWords[0]!.after).toBeCloseTo(0, 6);
    expect(fastWords[1]!.after).toBeCloseTo(0.13, 6);
    expect(fast.instructions.end).toBeCloseTo(0.13, 6);
  });

  it("adds no trailing pause for trailing spaces and a single word_pause for multiple spaces", () => {
    const trailing = compileTitle("ACT ONE   ", {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(trailing.instructions.end).toBeCloseTo(0.26, 6);

    const multiSpace = compileTitle("ACT   ONE", {
      letter_pause: 0,
      word_pause: 0.26,
    });
    const words = wordStartTimes(multiSpace.events);
    expect(words[0]!.after).toBeCloseTo(0, 6);
    expect(words[1]!.after).toBeCloseTo(0.26, 6);
    expect(multiSpace.instructions.end).toBeCloseTo(0.26, 6);
  });

  it("leaves existing typewriters with word_pause = 0 unchanged", () => {
    const title = compileTitle("ACT ONE", { letter_pause: 0, word_pause: 0 });
    expect(title.instructions.end).toBe(0);

    const dialogue = compileTitle("ACT ONE", { letter_pause: 0.025, word_pause: 0 }, "dialogue");
    expect(dialogue.instructions.end).toBeCloseTo(7 * 0.025, 6);
  });

  it("applies word_pause across inline <br> tags without double-pausing adjacent spaces", () => {
    const bare = compileTitle(`ACT${tagCode("br")}ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(wordStartTimes(bare.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0.26 },
    ]);
    expect(bare.instructions.end).toBeCloseTo(0.26, 6);

    const spaceBefore = compileTitle(`ACT ${tagCode("br")}ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(wordStartTimes(spaceBefore.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0.26 },
    ]);
    expect(spaceBefore.instructions.end).toBeCloseTo(0.26, 6);

    const spaceAfter = compileTitle(`ACT${tagCode("br")} ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(wordStartTimes(spaceAfter.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0.26 },
    ]);
    expect(spaceAfter.instructions.end).toBeCloseTo(0.26, 6);
  });

  it("does not regress word_pause = 0 across <br> with trailing space and keeps <br> symmetric with letter_pause > 0", () => {
    const baseline = compileTitle(`ACT${tagCode("br")} ONE`, {
      letter_pause: 0.025,
      word_pause: 0,
      phrase_pause_scale: 5,
    });
    expect(baseline.instructions.end).toBeCloseTo(0.175, 6);

    const brThenSpace = compileTitle(`ACT${tagCode("br")} ONE`, {
      letter_pause: 0.025,
      word_pause: 0.2,
      phrase_pause_scale: 5,
    });
    const spaceThenBr = compileTitle(`ACT ${tagCode("br")}ONE`, {
      letter_pause: 0.025,
      word_pause: 0.2,
      phrase_pause_scale: 5,
    });
    expect(brThenSpace.instructions.end).toBeCloseTo(0.375, 6);
    expect(spaceThenBr.instructions.end).toBeCloseTo(0.375, 6);
  });

  it("does not double-pause word_pause around <wait=...> tags", () => {
    const spacedWait = compileTitle(`ACT ${tagCode("wait=0.5")} ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(wordStartTimes(spacedWait.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0.76 },
    ]);
    expect(spacedWait.instructions.end).toBeCloseTo(0.76, 6);

    const waitThenBr = compileTitle(`ACT ${tagCode("wait=0.5")}${tagCode("br")}ONE`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(wordStartTimes(waitThenBr.events)).toEqual([
      { word: "ACT", after: 0 },
      { word: "ONE", after: 0.76 },
    ]);
    expect(waitThenBr.instructions.end).toBeCloseTo(0.76, 6);
  });

  it("does not add a trailing word_pause before hidden <!>...</!> text", () => {
    const inlineHidden = compileTitle(`ACT ${tagCode("!")}hidden${tagCode("/!")}`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(inlineHidden.instructions.end).toBe(0);

    const nextLineHidden = compileTitle(`ACT\n${tagCode("!")}hidden${tagCode("/!")}`, {
      letter_pause: 0,
      word_pause: 0.26,
    });
    expect(nextLineHidden.instructions.end).toBe(0);
  });
});
