import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { coordinator, press, tick, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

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

describe("speaker cue parenthetical through text_cue fallback and typewriter (#3235)", () => {
  test("writes cue parenthetical to speakerparen with brackets from speakerparen typewriter pair", async () => {
    const builtInSource = `define character.bunny {
  name = "BUNNY"
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const hBuiltIn = await play(builtInSource);
    expect(elementText(hBuiltIn, "speakerparen")).toBe("(whispering)");
    expect(elementText(hBuiltIn, "dialogue")).toBe("Hello?");

    const squareBracketSource = `define character.bunny {
  name = "BUNNY"
}

override typewriter.speakerparen {
  prefix = "["
  suffix = "]"
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const hSquare = await play(squareBracketSource);
    expect(elementText(hSquare, "speakerparen")).toBe("[whispering]");
    expect(elementText(hSquare, "dialogue")).toBe("Hello?");
  });

  test.each([
    ["(at 10:30)", "(at 10:30)"],
    ["(note\\: noon)", "(note: noon)"],
  ])("writes the cue parenthetical `%s`, which holds a colon, beside the speaker's name (I-4057)", async (written, shown) => {
    const h = await play(`define character.bunny {
  name = "BUNNY"
}

scene start
  BUNNY ${written}: Hi.
end
`);
    expect(elementText(h, "speakername")).toBe("BUNNY");
    expect(elementText(h, "speakerparen")).toBe(shown);
    expect(elementText(h, "dialogue")).toBe("Hi.");
  });

  test("routes cue parenthetical to declared text_cue element and leaves speakerparen empty", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "aside" }
}

define typewriter.aside {
  prefix = "("
  suffix = ")"
}

layout hud {
  aside #clear { text }
}

scene start
  [[open hud]]
  BUNNY (whispering): Hello?
end
`;
    const h = await play(source);
    expect(elementText(h, "aside")).toBe("(whispering)");
    expect(elementText(h, "speakerparen")).toBe("");
    expect(elementText(h, "dialogue")).toBe("Hello?");
  });

  test("types cue parenthetical at start of dialogue box inside dialogue pair when text_cue names no declared element", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "unlisted" }
}

override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}

define typewriter.unlisted {
  prefix = "("
  suffix = ")"
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const h = await play(source);
    expect(elementText(h, "speakerparen")).toBe("");
    expect(elementText(h, "dialogue")).toBe("“(whispering) Hello?”");
  });

  test("with text = speakerparen and built-in text_cue, body (beat) replaces cue (whispering) when typing reaches it with one pair of brackets each", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen", text_cue = "speakerparen" }
}

scene start
  BUNNY (whispering): Hello (beat) there.
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 20 && !coordinator(h)?._startedExecution; i += 1) {
      await tick(h, 0);
    }

    const writeCalls = h.messages
      .flatMap((m: any) => (m.method === "ui/batch" ? m.params?.messages ?? [] : [m]))
      .filter(
        (m: any) =>
          m.method === "ui/write-text" &&
          Array.isArray(m.params?.instructions) &&
          m.params.instructions.some((ev: any) => ev.text === "(whispering)" || ev.text === "(beat)"),
      )
      .map((m: any) => m.params.instructions);

    expect(writeCalls.length).toBeGreaterThan(0);
    const seq = writeCalls.at(-1) as { text?: string; after?: number; replace?: boolean }[];
    const cueIdx = seq.findIndex((e) => e.text === "(whispering)");
    const bodyIdx = seq.findIndex((e) => e.text === "(beat)");
    expect(cueIdx).toBeGreaterThanOrEqual(0);
    expect(bodyIdx).toBeGreaterThan(cueIdx);
    expect(seq[bodyIdx]?.replace).toBe(true);
    expect(seq[bodyIdx]?.after ?? 0).toBeGreaterThan(0);

    expect(elementText(h, "speakerparen")).toBe("(beat)");
    expect(elementText(h, "dialogue")).toBe("Hello there.");
  });

  test("carried box under same cue does not retype parenthetical, and different parenthetical replaces it", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

scene start
  BUNNY (whispering): Hold on .. >
  BUNNY (whispering): .. tight .. >
  BUNNY (shouting): .. now!
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");

    const beat1 = h.nextBeat();
    expect((beat1?.text?.["speakerparen"] ?? []).map((e) => e.text).join("")).toBe("(whispering)");
    expect(beat1?.extended?.["speakerparen"]).toBeUndefined();

    const beat2 = h.nextBeat();
    expect((beat2?.text?.["speakerparen"] ?? []).map((e) => e.text).join("")).toBe("(whispering)");
    expect(beat2?.extended?.["speakerparen"]).toBe(beat2?.text?.["speakerparen"]?.length);

    const beat3 = h.nextBeat();
    expect((beat3?.text?.["speakerparen"] ?? []).map((e) => e.text).join("")).toBe("(shouting)");
    expect(beat3?.extended?.["speakerparen"]).toBeUndefined();
  });

  test("carried box with undeclared text_cue does not retype parenthetical under same cue and prepends a different one", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "unlisted" }
}

override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}

define typewriter.unlisted {
  prefix = "("
  suffix = ")"
}

scene start
  BUNNY (whispering): Hold on .. >
  BUNNY (whispering): .. tight .. >
  BUNNY (shouting): .. now!
end
`;
    const h = await play(source);
    expect(elementText(h, "dialogue")).toBe("“(whispering) Hold on");

    await advance(h);
    expect(elementText(h, "dialogue")).toBe("“(whispering) Hold on tight");

    await advance(h);
    expect(elementText(h, "dialogue")).toBe("“(whispering) Hold on tight (shouting) now!”");
  });

  test("carried box with text = speakerparen and mid-line body parenthetical replays replacement with shown = 0", async () => {
    const source = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen", text_cue = "speakerparen" }
}

scene start
  BUNNY (whispering): Hold on .. >
  BUNNY (whispering): .. and (beat) now!
end
`;
    const h = await play(source);
    expect(elementText(h, "speakerparen")).toBe("(whispering)");

    await advance(h);
    expect(elementText(h, "speakerparen")).toBe("(beat)");

    const ui = h.game.module.ui;
    const before = h.messages.length;
    await ui.text.restoreOnto("speakerparen", ui.textElements("speakerparen"));
    const replayed = h.messages
      .slice(before)
      .flatMap((m: any) => (m.method === "ui/batch" ? m.params?.messages ?? [] : [m]))
      .filter((m: any) => m.method === "ui/write-text");
    expect(replayed.length).toBeGreaterThan(0);
    const replay = replayed.at(-1).params as {
      instructions: { text?: string; replace?: boolean; after?: number }[];
      shown?: number;
    };
    expect(replay.instructions.map((e) => e.text).join("")).toBe("(beat)");
    expect(replay.shown ?? 0).toBe(0);
  });

  test("screenplay prints cue parenthetical as before with no pair from typewriter", () => {
    const source = `override typewriter.speakerparen {
  prefix = "["
  suffix = "]"
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const tokens = new ScreenplayParser().parse(source);
    const lines = new ScreenplayTypesetter()
      .compose(tokens)
      .flatMap((span) => ("lines" in span ? span.lines : []));
    const printed = lines
      .map((line) => line.content.map((c) => c.text).join(""))
      .join("\n");
    expect(printed).toContain("BUNNY (whispering)");
    expect(printed).not.toContain("[whispering]");
  });
});
