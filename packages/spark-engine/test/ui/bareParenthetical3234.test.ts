import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick, typed } from "./harness/reactiveDrivers";

const HERE = dirname(fileURLToPath(import.meta.url));
const INTERPRETER_DIR = resolve(HERE, "../../src/game/modules/interpreter");

type Harness = ReturnType<typeof createHarness>;

const currentBeat = (h: Harness): Instructions | undefined =>
  coordinator(h)?._instructions;

const elementText = (h: Harness, name: string): string =>
  (h.game.module.ui.state.text?.[name] ?? [])
    .map((event) => event.text ?? "")
    .join("");

async function play(source: string): Promise<Harness> {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 20 && (!currentBeat(h)?.text || !coordinator(h)?._startedExecution); i += 1) {
    await tick(h, 0);
  }
  return h;
}

async function advance(h: Harness): Promise<void> {
  await typed(h);
  await press(h);
  for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; i += 1) {
    await tick(h, 0);
  }
}

describe("bare (text) directive engine, portrait morph & screenplay behavior (#3234)", () => {
  test("pins the last three rows of the #3231 table with curly quotes on dialogue", async () => {
    const source = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}

scene start
  MC: I could (hmm) tell her.
  MC: I could tell her. (Not that she would care.)
  MC:
    (sighs)
end
`;
    const h = await play(source);
    expect(elementText(h, "dialogue")).toBe("“I could (hmm) tell her.”");

    await advance(h);
    expect(elementText(h, "dialogue")).toBe("“I could tell her. (Not that she would care.)”");

    await advance(h);
    expect(elementText(h, "dialogue")).toBe("“(sighs)”");
  });

  test("types bare (text) at the parenthetical typewriter pace and instantly with letter_pause = 0 while surrounding text keeps dialogue pace", async () => {
    const pacedSource = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  letter_pause = 0.02
}

override typewriter.parenthetical {
  letter_pause = 0.1
  prefix = "("
  suffix = ")"
}

scene start
  MC: Hi (ok) bye.
end
`;
    const h1 = createHarness(pacedSource, 0, { autoOpenAll: false });
    await h1.ready;
    expect(h1.errors).toEqual([]);
    h1.jumpToFlow("start");
    const beat1 = h1.nextBeat();
    const events1 = beat1?.text?.["dialogue"] ?? [];
    expect(events1.map((e) => e.text).join("")).toBe("Hi (ok) bye.");

    const openIdx = events1.findIndex((e) => e.text === "(");
    const closeIdx = events1.findIndex((e) => e.text === ")");
    expect(openIdx).toBeGreaterThan(0);
    expect(closeIdx).toBeGreaterThan(openIdx);
    const parenSpan = (events1[closeIdx]!.after ?? 0) - (events1[openIdx]!.after ?? 0);
    expect(parenSpan).toBeCloseTo(0.3, 5);
    const afterParen = events1[closeIdx + 1]!;
    expect((afterParen.after ?? 0) - (events1[closeIdx]!.after ?? 0)).toBeCloseTo(0.1, 5);
    const nextDialogue = events1[closeIdx + 2]!;
    expect((nextDialogue.after ?? 0) - (afterParen.after ?? 0)).toBeCloseTo(0.02, 5);

    const instantSource = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  letter_pause = 0.02
}

override typewriter.parenthetical {
  letter_pause = 0
  prefix = "("
  suffix = ")"
}

scene start
  MC: Hi (ok) bye.
end
`;
    const h2 = createHarness(instantSource, 0, { autoOpenAll: false });
    await h2.ready;
    expect(h2.errors).toEqual([]);
    h2.jumpToFlow("start");
    const beat2 = h2.nextBeat();
    const events2 = beat2?.text?.["dialogue"] ?? [];
    expect(events2.map((e) => e.text).join("")).toBe("Hi (ok) bye.");
    const parenEvents = events2.filter((e) => e.text.includes("(ok)"));
    expect(parenEvents).toHaveLength(1);
    const parenAt = parenEvents[0]!.after ?? 0;
    const afterIdx = events2.indexOf(parenEvents[0]!) + 1;
    expect(events2[afterIdx]!.after ?? 0).toBeCloseTo(parenAt, 5);
    expect((events2[afterIdx + 1]!.after ?? 0) - (events2[afterIdx]!.after ?? 0)).toBeCloseTo(0.02, 5);
  });

  test("applies blue italic prefix/suffix only to the thought and leaves following text unstyled", async () => {
    const source = `define character.MC {
  name = "MC"
}

override typewriter.parenthetical {
  prefix = "<color=blue><i>("
  suffix = ")</i></color>"
}

scene start
  MC: Hello. (Not that she would care.) Anyway.
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    const beat = h.nextBeat();
    const events = beat?.text?.["dialogue"] ?? [];
    expect(events.map((e) => e.text).join("")).toBe("Hello. (Not that she would care.) Anyway.");

    const openIdx = events.findIndex((e) => e.text === "(");
    const closeIdx = events.findIndex((e) => e.text === ")");
    expect(openIdx).toBeGreaterThan(0);
    expect(closeIdx).toBeGreaterThan(openIdx);

    for (let i = 0; i < openIdx; i += 1) {
      expect(events[i]!.style?.["text-color"]).toBeUndefined();
      expect(events[i]!.classes).toBeUndefined();
    }
    for (let i = openIdx; i <= closeIdx; i += 1) {
      expect(events[i]!.style?.["text-color"]).toBe("blue");
      expect(events[i]!.classes).toContain("italic");
    }
    for (let i = closeIdx + 1; i < events.length; i += 1) {
      expect(events[i]!.style?.["text-color"]).toBeUndefined();
      expect(events[i]!.classes).toBeUndefined();
    }
  });

  test("routes bare (text) to a declared parenthetical element with pair, leaves dialogue empty and skips dialogue pair when box holds only (sighs)", async () => {
    const source = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}

replace layout dialogue {
  speakerinfo {
    speakername #clear { text }
    speakerparen #clear { text }
  }
  parenthetical #clear { text }
  content #clear { text }
}

scene start
  MC:
    (sighs)
    Fine.
  MC:
    (quietly)
  MC:
    Hello.
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");

    const beat1 = h.nextBeat();
    expect((beat1?.writes?.["parenthetical"] ?? []).map((e) => e.text).join("")).toBe("(sighs)");
    expect((beat1?.text?.["dialogue"] ?? []).map((e) => e.text).join("")).toBe("“Fine.”");

    const beat2 = h.nextBeat();
    expect((beat2?.writes?.["parenthetical"] ?? []).map((e) => e.text).join("")).toBe("(quietly)");
    expect((beat2?.text?.["dialogue"] ?? []).map((e) => e.text).join("")).toBe("“Hello.”");

    const onlyParenSource = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}

replace layout dialogue {
  speakername #clear { text }
  parenthetical #clear { text }
  content #clear { text }
}

scene start
  MC:
    (sighs)
end
`;
    const hOnly = createHarness(onlyParenSource, 0, { autoOpenAll: false });
    await hOnly.ready;
    expect(hOnly.errors).toEqual([]);
    hOnly.jumpToFlow("start");
    const onlyBeat = hOnly.nextBeat();
    expect((onlyBeat?.writes?.["parenthetical"] ?? []).map((e) => e.text).join("")).toBe("(sighs)");
    expect(onlyBeat?.text?.["dialogue"]).toBeUndefined();
  });

  test("routes body parenthetical to speakerparen when fallbacks.text = speakerparen, and does not lift body parenthetical in carried box under defaults", async () => {
    const routedSource = `define character.MC {
  name = "MC"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }
}

override typewriter.speakerparen {
  prefix = "("
  suffix = ")"
}

scene start
  MC:
    (sighs)
    Fine.
end
`;
    const h = await play(routedSource);
    expect(elementText(h, "speakerparen")).toBe("(sighs)");
    expect(elementText(h, "dialogue")).toBe("Fine.");

    const carriedSource = `define character.MC {
  name = "MC"
}

scene start
  MC:
    Hold on .. >
    .. (sighs)
    tight.
end
`;
    const hCarried = await play(carriedSource);
    expect(elementText(hCarried, "speakerparen")).toBe("");
    expect(elementText(hCarried, "dialogue")).toBe("Hold on");

    await advance(hCarried);
    expect(elementText(hCarried, "speakerparen")).toBe("");
    expect(elementText(hCarried, "dialogue")).toBe("Hold on (sighs)\ntight.");
  });

  test("centred instant parenthetical recipe sets text-align center at zero duration and leaves following dialogue left-aligned", async () => {
    const source = `define character.MC {
  name = "MC"
}

override typewriter.parenthetical {
  letter_pause = 0
  prefix = "<align=center>("
  suffix = ")</align>"
}

scene start
  MC:
    (sighs)
    Fine.
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    const beat = h.nextBeat();
    const events = beat?.text?.["dialogue"] ?? [];
    expect(events.map((e) => e.text).join("")).toBe("(sighs)\nFine.");
    expect(events[0]?.text).toBe("(sighs)");
    expect(events[0]?.after).toBeUndefined();
    expect(events[0]?.style?.["text-align"]).toBe("center");
    const fineEvents = events.filter((e) => e.text !== "(sighs)" && e.text !== "\n");
    expect(fineEvents.map((e) => e.text).join("")).toBe("Fine.");
    expect(fineEvents.every((e) => e.style?.["text-align"] === undefined)).toBe(true);
  });

  test("<!>(beat) types and writes nothing, and a thought typed where written does not move the speaker mouth or sound voice", async () => {
    const hiddenSource = `define character.MC {
  name = "MC"
}

scene start
  MC:
    <!>(beat)
    Fine.
end
`;
    const hHidden = await play(hiddenSource);
    expect(elementText(hHidden, "dialogue")).toBe("Fine.");

    const hiddenElementSource = `define character.MC {
  name = "MC"
}

replace layout dialogue {
  speakername #clear { text }
  parenthetical #clear { text }
  content #clear { text }
}

scene start
  MC:
    <!>(beat)
    Fine.
end
`;
    const hHiddenEl = await play(hiddenElementSource);
    expect(elementText(hHiddenEl, "dialogue")).toBe("Fine.");
    expect(elementText(hHiddenEl, "parenthetical")).toBe("");

    const hiddenTrailingInlineSource = `define character.MC {
  name = "MC"
}

override typewriter.dialogue {
  letter_pause = 0.02
  word_pause = 0.25
}

scene start
  MC:
    Hello.
    (<!>beat)
end
`;
    const hHiddenTrailing = createHarness(hiddenTrailingInlineSource, 0, { autoOpenAll: false });
    await hHiddenTrailing.ready;
    expect(hHiddenTrailing.errors).toEqual([]);
    hHiddenTrailing.jumpToFlow("start");
    const trailingBeat = hHiddenTrailing.nextBeat();
    const trailingEvents = trailingBeat?.text?.["dialogue"] ?? [];
    expect(trailingEvents.map((e) => e.text ?? "").join("")).not.toContain("beat");
    const newlineIdx = trailingEvents.findIndex((e) => e.text === "\n");
    expect(newlineIdx).toBeGreaterThan(0);
    const newlineDelta =
      (trailingEvents[newlineIdx]!.after ?? 0) -
      (trailingEvents[newlineIdx - 1]!.after ?? 0);
    expect(newlineDelta).toBeCloseTo(0.02, 5);

    const speechSource = `define character.MC {
  name = "MC"
  voice = "default"
}

override typewriter.dialogue {
  letter_pause = 0.02
}

override typewriter.parenthetical {
  letter_pause = 0.05
  prefix = "("
  suffix = ")"
}

scene start
  MC: Hello (Not that she would care.) world.
  MC:
    (sighs)
end
`;
    const hSpeech = createHarness(speechSource, 0, { autoOpenAll: false });
    await hSpeech.ready;
    expect(hSpeech.errors).toEqual([]);
    hSpeech.jumpToFlow("start");

    const beat1 = hSpeech.nextBeat();
    const events = beat1?.text?.["dialogue"] ?? [];
    const openIdx = events.findIndex((e) => e.text === "(");
    const closeIdx = events.findIndex((e) => e.text === ")");
    const thoughtStart = events[openIdx]!.after ?? 0;
    const afterThought = events[closeIdx + 1]!.after ?? 0;

    const spansDuringThought = (beat1?.speech?.spans ?? []).filter(
      ([start, end]) => end > thoughtStart + 1e-6 && start < afterThought - 1e-6,
    );
    expect(spansDuringThought).toEqual([]);
    const beepsDuringThought = (beat1?.speech?.beeps ?? []).filter(
      (at) => at >= thoughtStart - 1e-6 && at < afterThought - 1e-6,
    );
    expect(beepsDuringThought).toEqual([]);
    expect((beat1?.speech?.spans ?? []).length).toBeGreaterThan(0);

    const beat2 = hSpeech.nextBeat();
    expect(beat2?.speech).toBeUndefined();
    expect(beat2?.audio).toBeUndefined();
  });

  test("{value} holding (age 18) and choice labelled Go (quietly) upstairs. stay literal text", async () => {
    const source = `store desc = "(age 18)"

override typewriter.parenthetical {
  prefix = "<color=blue>["
  suffix = "]</color>"
}

scene start
  A young man {desc} looks up.
  choose
    + [Go (quietly) upstairs.]
      Done.
  end
end
`;
    const h = await play(source);
    expect(elementText(h, "action")).toBe("A young man (age 18) looks up.");
    const actionBeat = currentBeat(h);
    expect(actionBeat?.text?.["action"]?.every((e) => e.style?.["text-color"] === undefined)).toBe(true);

    await advance(h);
    expect(elementText(h, "choice 0")).toBe("Go (quietly) upstairs.");
  });

  test("PARENTHETICAL_REGEX and liftParenthetical are removed from the interpreter", () => {
    const files = [
      "classes/InterpreterModule.ts",
      "parse/StoryLineParser.ts",
      "parse/storyLineTokens.ts",
      "queue/BeatQueueStore.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(INTERPRETER_DIR, rel), "utf8");
      expect(src, rel).not.toContain("PARENTHETICAL_REGEX");
      expect(src, rel).not.toContain("liftParenthetical");
    }
  });

  test("screenplay prints body parenthetical, <!>(beat), thought in sentence and parenthesised scene heading as written with no typewriter pair", () => {
    const source = `override typewriter.parenthetical {
  prefix = "[["
  suffix = "]]"
}

scene Hallway
  $: - (MINIGAME 1A)
  MC:
    (sighs)
    (softly) >
    (quietly) // beat
    (tagged) # note
    <!>(beat)
    I mean I could just tell her. (Not that she would care.)
  MC: (aside) \\ Hello.
  MC: (whisper) > ..Hello.
end
`;
    const tokens = new ScreenplayParser().parse(source);
    const parentheticals = tokens
      .filter((t) => t.tag === "dialogue_parenthetical")
      .map((t) => (t.styled ?? []).map((p) => ("text" in p ? p.text : "")).join(""));
    expect(parentheticals).toEqual([
      "(sighs)",
      "(softly)",
      "(quietly)",
      "(tagged)",
      "(beat)",
      "(aside)",
      "(whisper)",
    ]);

    const lines = new ScreenplayTypesetter()
      .compose(tokens)
      .flatMap((span) => ("lines" in span ? span.lines : []));
    const printed = lines
      .map((line) => line.content.map((c) => c.text).join(""))
      .join("\n");
    expect(printed).toContain("- (MINIGAME 1A)");
    expect(printed).toContain("(sighs)");
    expect(printed).toContain("(beat)");
    expect(printed).toContain("I mean I could just tell her. (Not that she would care.)");
    expect(printed).not.toContain("[[");
    expect(printed).not.toContain("]]");
  });
});
