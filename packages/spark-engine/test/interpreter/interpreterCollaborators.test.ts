import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import { describe, expect, it } from "vitest";
import type { GameContext } from "../../src/game/core/types/GameContext";
import type { Game } from "../../src/game/core/classes/Game";
import { InterpreterModule } from "../../src/game/modules/interpreter/classes/InterpreterModule";
import { InterpreterContextView } from "../../src/game/modules/interpreter/context/InterpreterContextView";
import { StoryLineParser } from "../../src/game/modules/interpreter/parse/StoryLineParser";
import {
  BeatQueueStore,
  type InterpreterState,
} from "../../src/game/modules/interpreter/queue/BeatQueueStore";
import { BeatTimelineCompiler } from "../../src/game/modules/interpreter/timeline/BeatTimelineCompiler";
import type { InterpreterBuiltins } from "../../src/game/modules/interpreter/types/InterpreterBuiltins";
import { preludeContext } from "../harness/compilePrelude";
import { partsOf, scanned, tagCode } from "../harness/markedParts";

const PRELUDE = preludeContext() as Record<string, any>;

const createPurePipeline = (overlay: Record<string, unknown> = {}) => {
  const context = {
    ...PRELUDE,
    system: {},
    character: {
      hero: { $type: "character", $name: "hero", name: "HERO" },
      ally: { $type: "character", $name: "ally", name: "ALLY" },
    },
    ...overlay,
    config: {
      ...PRELUDE["config"],
      interpreter: {
        ...PRELUDE["config"]?.["interpreter"],
        directives: { action: "", title: "^" },
        fallbacks: { layer: "portrait", channel: "sound" },
        ...((overlay["interpreterConfig"] as Record<string, unknown> | undefined) ?? {}),
      },
    },
  } as unknown as GameContext<InterpreterBuiltins>;
  const state: InterpreterState = {};
  const contextView = new InterpreterContextView({ context });
  contextView.setup();
  const parser = new StoryLineParser(contextView);
  const timeline = new BeatTimelineCompiler(contextView);
  const queueStore = new BeatQueueStore({
    contextView,
    parser,
    timeline,
    state,
  });
  return { context, state, contextView, parser, timeline, queueStore };
};

const table = (fields: Record<string, unknown>): ValueMap => ({
  ...(fields as Record<string, Value>),
});

const cueOf = (name: string) => ({ name: partsOf(name) });

const textOf = (events: readonly { text?: string }[] | undefined): string =>
  (events ?? []).map((event) => event.text ?? "").join("");

describe("InterpreterContextView, StoryLineParser, BeatTimelineCompiler and BeatQueueStore in isolation", () => {
  it("resolves character cues, speaker overrides, variants and leading directives without Module or Game", () => {
    const { contextView } = createPurePipeline();
    const cue = contextView.resolveCue({
      name: partsOf("[[show portrait hero_smile]] ???"),
      speaker: "hero",
      parenthetical: partsOf("(whispering)"),
      variant: "left",
    });
    expect(cue).toEqual({
      name: partsOf("[[show portrait hero_smile]] ???"),
      parenthetical: partsOf("(whispering)"),
      variant: "left",
      character: "hero",
    });

    const implicitName = contextView.resolveCue(cueOf("hero"));
    expect(implicitName.character).toBe("hero");
    expect(implicitName.name).toEqual(partsOf(scanned("HERO")));
  });

  it("reads tags and [[...]] / ((...)) directives purely, shows a value's marks as written, and returns noticedImages and noticedAudio as plain data", () => {
    const { parser } = createPurePipeline();
    const parsed = parser.parse(
      partsOf(`[[show backdrop courtyard]] [[hide portrait]] [[play intro_clip]] ((play music theme loop)) ((stop sound)) Hello ${scanned("*world*")} ${tagCode("speed=0.5")}slow!`),
      "dialogue",
      { character: "hero", spoken: true },
    );

    expect(parsed.noticedImages).toEqual(["courtyard", "intro_clip"]);
    expect(parsed.noticedAudio).toEqual(["theme"]);
    const visibleText = parsed.phrases
      .filter((phrase) => phrase.target === "dialogue")
      .map((phrase) => phrase.text ?? "")
      .join("");
    expect(visibleText).toBe("Hello *world* slow!");
  });

  it("compiles prosody, punctuated interjections, speech spans and typewriter synth tones into Instructions", () => {
    const { parser, timeline } = createPurePipeline({
      typewriter: {
        ...PRELUDE["typewriter"],
        $default: {
          ...PRELUDE["typewriter"]?.["$default"],
          letter_pause: 0.05,
          min_syllable_length: 2,
          punctuated: "/^[!?]+$/u",
          punctuated_pause_scale: 4,
          voiced: "/\\p{L}/u",
        },
      },
    });

    const parsedSpoken = parser.parse(partsOf("Hello there!"), "dialogue", {
      character: "hero",
      spoken: true,
    });
    const spokenInstructions = timeline.compile(
      parsedSpoken.phrases,
      ["u-1"],
      "dialogue",
      { character: "hero", spoken: true },
    );
    expect(spokenInstructions.uuids).toEqual(["u-1"]);
    expect(textOf(spokenInstructions.text?.["dialogue"])).toBe("Hello there!");
    expect(spokenInstructions.end).toBeGreaterThan(0);
    expect(spokenInstructions.speech?.character).toBe("hero");
    expect(spokenInstructions.speech?.spans.length).toBeGreaterThan(0);
    expect(spokenInstructions.speech?.beeps?.length).toBeGreaterThan(0);
    const synthAssets =
      spokenInstructions.audio?.["typewriter"]?.[0]?.assets ?? [];
    expect(synthAssets).toHaveLength(1);
    expect(synthAssets[0]).toMatch(/^character~t0s1b/);

    const parsedPunct = parser.parse(partsOf("?!"), "textbox");
    const punctInstructions = timeline.compile(parsedPunct.phrases, [], "textbox");
    expect(punctInstructions.end).toBeGreaterThanOrEqual(0.4);
    expect(punctInstructions.audio?.["typewriter"]?.[0]?.assets?.[0]).toMatch(
      /^typewriter~t0s1b0~t/,
    );
  });

  it("reduces cue/box continuation, lifted parentheticals, routing inheritance and typed appendBeat options in BeatQueueStore", () => {
    const { queueStore, state } = createPurePipeline();

    queueStore.queueBeat(
      [
        table({
          target: "dialogue",
          cue: cueOf("HERO"),
          text: partsOf("First part.. "),
          extend: true,
          pause: true,
          group: "g1",
        }),
      ],
      [],
      partsOf("First part.. "),
    );
    const first = queueStore.flush()!;
    expect(textOf(first.text?.["dialogue"])).toBe("First part..");
    expect(first.speaker).toEqual({
      name: "HERO",
      parenthetical: "",
      character: "hero",
    });
    expect(state.box?.target).toBe("dialogue");
    expect(state.routing).toEqual({
      target: "dialogue",
      cue: cueOf("HERO"),
      group: "g1",
    });

    queueStore.queueBeat(
      [
        table({
          target: "action",
          cue: cueOf("ALLY"),
          text: partsOf("(quietly)\nsecond part."),
          continues: true,
          inherit: true,
          group: "g1",
        }),
      ],
      [],
      partsOf("(quietly)\nsecond part."),
    );
    const continued = queueStore.flush()!;
    expect(textOf(continued.text?.["dialogue"])).toBe(
      "First part.. second part.",
    );
    expect(textOf(continued.text?.["character_parenthetical"])).toBe(
      "(quietly)",
    );
    expect(continued.speaker).toEqual({
      name: "HERO",
      parenthetical: "(quietly)",
      character: "hero",
    });
    expect(continued.extended?.["dialogue"]).toBeGreaterThan(0);
    expect(state.box).toBeUndefined();

    queueStore.appendBeat({
      target: "dialogue",
      cue: cueOf("ALLY"),
      content: partsOf("Pick a path."),
      choices: [partsOf("North"), partsOf("South")],
    });
    const withChoices = queueStore.flush()!;
    expect(withChoices.options).toEqual(["North", "South"]);
    expect(withChoices.choices).toEqual(["choice 0", "choice 1"]);
  });

  it("forwards StoryLineParser noticedImages and noticedAudio through InterpreterModule AssetNoticePort", () => {
    const { context } = createPurePipeline();
    const calls: { kind: "image" | "audio"; names: string[] }[] = [];
    const game = {
      context,
      module: {
        assets: {
          notice: (kind: "image" | "audio", names: string[]) => {
            calls.push({ kind, names: [...names] });
          },
        },
      },
    } as unknown as Game;

    const interpreter = new InterpreterModule(game);
    interpreter.setup();
    const beat = interpreter.parse(
      partsOf("[[show backdrop forest]] [[play intro_movie]] ((play music prelude_theme)) ((queue sound bell)) Welcome!"),
      "dialogue",
    );

    expect(calls).toEqual([
      { kind: "image", names: ["forest", "intro_movie"] },
      { kind: "audio", names: ["prelude_theme", "bell"] },
    ]);
    expect(textOf(beat.text?.["dialogue"])).toBe("Welcome!");
  });
});
