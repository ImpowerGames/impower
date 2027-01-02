import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { mayResizeBox } from "../../src/game/core/utils/boxSizeStyles";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { click, clickToContinue, coordinator } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const SOURCE = ({ box = "layout 300ms", typewriter = "", lines = "" } = {}) => `override config.ui {
  layouts_initial = { }
}

define image.HERO {
  src = "https://example.com/hero.png"
}

define style.box {
  transition = "${box}"
}

override typewriter.dialogue {
  ${typewriter}
}

layout page {
  margin {
    slot { main }
  }
}

replace layout stage {
  portrait { image }
}
replace layout main {
  box {
    speakername #clear { text }
    content.said #kind=dialogue #clear { text }
  }
}

scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

interface Story {
  h: UIHarness;
  clock: { now: number };
  sounds: number[];
}

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const ready = async (source: string, loadCheckpoint?: string, holdLayout = false, holdPresence = false): Promise<Story> => {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdWords: true,
    beforeConnect: playing,
    holdLayout,
    holdPresence,
    ...(loadCheckpoint ? { loadCheckpoint } : {}),
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const audio = h.game.module.audio as any;
  const sounds: number[] = [];
  let next = 0;
  audio.schedule = () => (next += 1);
  audio.isReady = () => true;
  audio.triggerAll = (ids: number[], time: number) => {
    if (ids.length > 0) {
      sounds.push(time);
    }
  };
  return { h, clock, sounds };
};

const step = async ({ h, clock }: Story, ms = 100) => {
  clock.now += ms;
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(20);
};

const finish = async (story: Story) => {
  for (let i = 0; i < 100 && !coordinator(story.h)?._finishedExecution; i += 1) {
    story.h.releaseWords();
    await step(story);
  }
  expect(coordinator(story.h)?._finishedExecution).toBe(true);
};

const started = async (source: string) => {
  const story = await ready(source);
  story.h.game.start();
  await flushMicrotasks(20);
  return story;
};

const nextLine = async (story: Story, afresh = true) => {
  await finish(story);
  if (afresh) {
    story.h.reset();
    story.sounds.length = 0;
  }
  story.h.game.clickedToContinue();
  await flushMicrotasks(20);
  await step(story, 0);
};

const asked = (h: UIHarness) => h.heldWords().flatMap((request) => request.params.texts as { waits: string; until: string[]; elements: string[] }[]);

const instantWrites = (h: UIHarness, target: string | RegExp) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-text" && (typeof target === "string" ? m.params.target === target : target.test(m.params.target)) && m.params.instant && !m.params.held && m.params.instructions.length > 0)
    .map((m: any) => m.params.instructions.map((event: any) => event.text).join(""));

const letters = (text: string) => [...text].map((letter, i) => ({ text: letter, after: i * 0.05 }));

const imageTimes = (h: UIHarness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.instructions.length > 0)
    .map((m: any) => m.params.time + Number.parseFloat(m.params.instructions[0].content?.enterAnimations[0].timing.delay ?? "0") * 1000);

describe("what a line's text waits for (I-3801)", () => {
  test("typed text whose value is a constant waits for what the constant says", async () => {
    const { h } = await started(`const MODE = "motion"\n\n${SOURCE({ typewriter: "start_after = MODE", lines: "SAM: Hello there." })}`);
    expect(asked(h).map((text) => text.waits)).toEqual(["motion"]);
  });

  test.each([
    ["typed text", "", ["resize"]],
    ["typed text", 'start_after = "resize"', ["resize"]],
    ["typed text", 'start_after = "motion"', ["motion"]],
    ["typed text", 'start_after = "nothing"', []],
    ["text that shows all at once", "letter_pause = 0", []],
    ["text that shows all at once", 'letter_pause = 0, start_after = "resize"', ["resize"]],
    ["text that shows all at once", 'letter_pause = 0, start_after = "motion"', ["motion"]],
    ["text that shows all at once", 'letter_pause = 0, start_after = "nothing"', []],
  ])("%s with { %s } waits for %j", async (_, typewriter, waits) => {
    const { h } = await started(SOURCE({ typewriter, lines: "SAM: Hello there." }));
    expect(asked(h).map((text) => text.waits)).toEqual(waits);
    if (waits.length === 0) {
      expect(h.startedTexts("dialogue").map(({ text, at }) => ({ text, at }))).toEqual([{ text: "Hello there.", at: BEAT_LEAD_MS }]);
    } else {
      expect(h.startedTexts("dialogue")).toEqual([]);
    }
    expect(h.startedTexts("speakername").map(({ text, at }) => ({ text, at }))).toEqual([{ text: "SAM", at: BEAT_LEAD_MS }]);
  });

  test("a name that shows all at once waits for nothing after a text the line types first", async () => {
    const source = SOURCE({ typewriter: "letter_pause = 0.02", lines: "[[open page to main]] SAM: One.\n(write note Open.) SAM: Two." })
      .replace("  box {", "  note { text }\n  box {")
      .replace("define style.box", "define typewriter.note {\n  letter_pause = 0.02\n}\n\ndefine style.box");
    const story = await started(source);
    await nextLine(story);
    const { h, clock } = story;
    const named = h.game.module.ui.findIds("speakername");
    expect(asked(h).length).toBeGreaterThan(0);
    expect(asked(h).flatMap(({ elements }) => elements).filter((id) => named.includes(id))).toEqual([]);
    const [name] = h.startedTexts("speakername");
    expect(name!.text).toBe("SAM");
    expect(name!.at).toBeGreaterThan(clock.now + BEAT_LEAD_MS);
    expect(name!.at).toBeLessThan(clock.now + BEAT_LEAD_MS + 200);
  });

  test.each(["opacity 300ms", "translate 300ms, scale 300ms", "none"])("a box whose transition is `%s` holds nothing", async (box) => {
    const { h } = await started(SOURCE({ box, lines: "SAM: Hello there." }));
    expect(asked(h)).toEqual([]);
    expect(h.startedTexts("dialogue").map(({ at }) => at)).toEqual([BEAT_LEAD_MS]);
  });
});

describe("a text of one letter (I-3801)", () => {
  test("that continues the line before it waits for its box", async () => {
    const source = SOURCE({ typewriter: "letter_pause = 0.03", lines: "SAM: Hello.. >\n..!" });
    const story = await started(source);
    await nextLine(story);
    expect((coordinator(story.h)._instructions?.text?.dialogue ?? []).map(({ text }: { text: string }) => text).join("")).toBe("Hello!");
    expect(asked(story.h).map((text) => text.waits)).toEqual(["resize"]);
  });

  test.each([
    ["that types", "letter_pause = 0.03", ["resize"]],
    ["that types", 'letter_pause = 0.03, start_after = "later"', ["resize"]],
    ["that types", 'letter_pause = 0.03, start_after = "nothing"', []],
    ["that types", 'letter_pause = 0.03, start_after = "motion"', ["motion"]],
    ["that shows at once", "letter_pause = 0", []],
  ])("%s with { %s } waits for %j", async (_, typewriter, waits) => {
    const { h } = await started(SOURCE({ typewriter, lines: "SAM: !" }));
    expect(asked(h).map((text) => text.waits)).toEqual(waits);
    expect(h.startedTexts("dialogue").map(({ text, at }) => ({ text, at }))).toEqual(waits.length > 0 ? [] : [{ text: "!", at: BEAT_LEAD_MS }]);
  });
});

describe("a rule that may change a box's size (I-3801)", () => {
  test.each([
    ["transition_duration", "0.3s", true],
    ["transition_duration", "0s", false],
    ["transition", "0.3s steps(4, end) width", true],
    ["transition", "opacity 0.3s cubic-bezier(0.1, 0.7, 1, 0.1), height 1s", true],
    ["transition", "opacity 0.3s steps(4, end), translate 1s linear(0, calc(1 / 2), 1)", false],
    ["transition", "var(--settles)", true],
    ["transition", "opacity var(--slow)", false],
    ["transition_property", "opacity, padding_left", true],
    ["animation", "none", false],
  ])("%s = %j: %s", (key, value, resizes) => {
    expect(mayResizeBox(key, value)).toBe(resizes);
  });

  test.each([
    ["a size", '(@initial) { width = "80px" }', ["resize"]],
    ["no size", "(@initial) { opacity = 0 }", []],
  ])("a box that takes its time to arrive from %s: %s waits for %j", async (_, initial, waits) => {
    const source = SOURCE({ lines: "SAM: Hello there." }).replace('transition = "layout 300ms"', `width = "200px"
  ${initial}
  (@show) { transition_duration = "0.3s" }`);
    const { h } = await started(source);
    expect(asked(h).map((text) => text.waits)).toEqual(waits);
  });

  test("a box whose only transition setting is how long it takes holds the words until the page answers", async () => {
    const source = SOURCE({ lines: "SAM: Hello there." }).replace('transition = "layout 300ms"', 'width = "200px"\n  transition_duration = "0.3s"');
    const { h } = await started(source);
    expect(asked(h).map((text) => text.waits)).toEqual(["resize"]);
  });
});

describe("what a line writes at once beside what it writes later (I-3801)", () => {
  const NOTE = `define typewriter.note {
  letter_pause = 0
}

layout pad {
  note { text }
}

`;

  test("shows with the line, and what comes after the words is counted from them", async () => {
    const story = await started(NOTE + SOURCE({ lines: "[[open pad]] SAM: One.\n(write note First.) SAM: Hello there. (write note Second.)" }));
    await nextLine(story);
    const { h, clock } = story;
    expect(asked(h)).toHaveLength(1);
    const notes = () =>
      wire(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && m.params.target === "note" && m.params.instructions.length > 0)
        .map(({ params }: any) => ({
          held: Boolean(params.held),
          at: params.instructions.map((event: any) => [event.text, params.time + (event.after ?? 0) * 1000]),
        }));
    const line = clock.now + BEAT_LEAD_MS;
    const [first] = notes();
    expect(notes()).toHaveLength(1);
    expect(first!.held).toBe(false);
    expect(first!.at[0]).toEqual(["First.", line]);
    expect(first!.at[1][1]).toBeGreaterThan(line + 60_000);
    await step(story, 100);
    h.releaseWords({ resize: 300 });
    await flushMicrotasks(20);
    const words = h.startedTexts("dialogue")[0]!.at;
    const last = notes().at(-1)!;
    expect(last.held).toBe(false);
    expect(last.at[0]).toEqual(["First.", line]);
    expect(last.at[1][1]).toBeGreaterThan(words);
    expect(last.at[1][1]).toBeLessThan(words + 3_000);
  });
});

describe("a line whose words start after its box has settled (I-3801)", () => {
  const LINE = {
    text: { dialogue: letters("Hello there.") },
    audio: { sound: [{ control: "play", assets: ["beep"] }] },
    image: {
      portrait: [{ control: "animate", with: [{ name: "shake" }], after: 0 }],
    },
    auto: true,
    pause: 0.5,
    end: 0.6,
  };

  const play = async (beat: Record<string, unknown>, wait: number) => {
    const story = await ready(SOURCE({ lines: "SAM: Hello there." }));
    story.h.game.module.ui.applyLayoutInstructions([{ control: "open", name: "page", to: ["main"] }] as any, true);
    await flushMicrotasks(20);
    story.h.reset();
    const line = new Coordinator(story.h.game, structuredClone(beat) as any);
    await flushMicrotasks(20);
    (line as any)._onTick?.(0);
    await flushMicrotasks(20);
    expect(asked(story.h)).toHaveLength(1);
    expect(story.sounds).toEqual([]);
    story.h.releaseWords({ resize: wait });
    await flushMicrotasks(20);
    let advanced = 0;
    for (let ms = 0; ms < 4_000 && advanced === 0; ms += 10) {
      if (line.shouldContinue() === 1) {
        advanced = ms;
      }
      story.clock.now += 10;
      (line as any)._onTick?.(10);
      (line as any)._elapsedMS += 10;
      await flushMicrotasks(4);
    }
    return { ...story, advanced };
  };

  test("a first answer 200 ms later moves its words, its sound, its [[animate]] and its automatic advance by 200 ms", async () => {
    const at = await play(LINE, 0);
    const later = await play(LINE, 200);
    expect(at.h.startedTexts("dialogue").map((text) => text.at)).toEqual([BEAT_LEAD_MS]);
    expect(later.h.startedTexts("dialogue").map((text) => text.at)).toEqual([BEAT_LEAD_MS + 200]);
    expect(at.sounds).toEqual([BEAT_LEAD_MS]);
    expect(later.sounds).toEqual([BEAT_LEAD_MS + 200]);
    expect(imageTimes(at.h)).toEqual([BEAT_LEAD_MS]);
    expect(imageTimes(later.h)).toEqual([BEAT_LEAD_MS + 200]);
    expect(at.advanced).toBeGreaterThan(1_000);
    expect(Math.abs(later.advanced - at.advanced - 200)).toBeLessThanOrEqual(10);
  });

  test("a line that moves on at once waits until its words have started", async () => {
    const SIGN = { text: { dialogue: [{ control: "show", text: "Sign.", start_after: "resize" }] }, onward: true, auto: true, pause: 0, end: 0 };
    const at = await play(SIGN, 0);
    const later = await play(SIGN, 500);
    expect(at.advanced).toBeLessThanOrEqual(BEAT_LEAD_MS + 10);
    expect(later.advanced).toBeGreaterThanOrEqual(BEAT_LEAD_MS + 500);
    expect(later.advanced).toBeLessThanOrEqual(BEAT_LEAD_MS + 520);
  });

  test("a picture part-way through the words keeps its distance from them", async () => {
    const apart: number[] = [];
    for (const wait of [0, 200]) {
      const story = await started(SOURCE({ lines: "SAM: One.\nSAM: Look over [[show portrait HERO]] there." }));
      await nextLine(story);
      expect(imageTimes(story.h)).toEqual([]);
      story.h.releaseWords({ resize: wait });
      await flushMicrotasks(20);
      const [words] = story.h.startedTexts("dialogue");
      const [picture] = imageTimes(story.h);
      expect(words?.at).toBe(story.clock.now + BEAT_LEAD_MS + wait);
      apart.push(picture! - words!.at);
    }
    expect(apart[0]).toBeGreaterThan(200);
    expect(apart[1]).toBeCloseTo(apart[0]!, 3);
  });
});

describe("a click while a line's words wait (I-3801)", () => {
  const LINES = "SAM: One.\nSAM: Two words.\nSAM: Three.";

  test("shows the whole line, the next click moves on, and the page's answer changes nothing after that", async () => {
    const story = await started(SOURCE({ lines: LINES }));
    const { h } = story;
    await nextLine(story);
    expect(asked(h)).toHaveLength(1);
    expect(h.startedTexts("dialogue")).toEqual([]);

    await click(h);
    expect(instantWrites(h, "dialogue")).toEqual(["Two words."]);
    expect(coordinator(h)._finishedExecution).toBe(true);

    const sent = h.messages.length;
    h.releaseWords({ resize: 300 });
    await flushMicrotasks(20);
    expect(wire(h.messages.slice(sent)).filter((m: any) => m?.method === "ui/write-text")).toEqual([]);
    expect(instantWrites(h, "dialogue")).toEqual(["Two words."]);

    h.reset();
    await click(h);
    await flushMicrotasks(20);
    expect(h.heldWords()).toHaveLength(1);
    await finish(story);
    expect(h.startedTexts("dialogue").map(({ text }) => text)).toEqual(["Three."]);
  });

  test("a line whose question the page answers with an error starts with its words", async () => {
    const story = await started(SOURCE({ lines: LINES }));
    const { h } = story;
    await nextLine(story);
    const [request] = h.heldWords();
    h.game.connection.receive({ jsonrpc: "2.0", id: request.id, method: request.method, error: { code: -1, message: "gone" } } as any);
    await flushMicrotasks(20);
    expect(h.startedTexts("dialogue").map(({ text }) => text)).toEqual(["Two words."]);
  });

  test("a game saved while its words wait loads with the line whole", async () => {
    const source = SOURCE({ lines: LINES });
    const story = await started(source);
    await nextLine(story);
    expect(asked(story.h)).toHaveLength(1);
    const save = story.h.game.checkpointJson(story.h.game.newestCheckpoint())!;
    const loaded = await ready(source, save);
    await flushMicrotasks(20);
    expect(asked(loaded.h)).toEqual([]);
    await clickToContinue(loaded.h);
    expect(loaded.h.game.module.ui.findIds("dialogue")).toHaveLength(1);
  });
});

describe("a text in a stream entry that arrives once the entry before it has joined (I-3801)", () => {
  const THREAD = (typewriter: string, resizes = false) => `override config.ui {
  layouts_initial = { }
}

override typewriter.dialogue {
  ${typewriter}
}

define style.phone {
  (>> bubble) {
    transition = "opacity 300ms, translate 300ms${resizes ? ", width 300ms" : ""}"
    (@initial) { ${resizes ? 'width = "10px"' : "opacity = 0"} }
  }
  (>> thread) {
    transition = "layout 300ms"
  }
}

layout phone {
  stream.thread #advance=auto #pause=0.5s {
    template.bubble.said #kind=dialogue { text }
    template.bubble.sent.said #kind=dialogue #variant=sent #add=after { text }
  }
}

scene start
  [[open phone]]
  SAM [sent]: One.
  SAM: Two.
  SAM: Three.
end
`;

  const shown = ({ h }: Story) => (coordinator(h)._instructions?.text?.["dialogue"] ?? []).map((event: { text: string }) => event.text).join("");

  const until = async (story: Story, reached: () => boolean) => {
    for (let i = 0; i < 400 && !reached(); i += 1) {
      await step(story, 10);
    }
    expect(reached()).toBe(true);
  };

  const noteWrites = (h: UIHarness, held = false) =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params.target === "note" && Boolean(m.params.held) === held && m.params.instructions.length > 0)
      .map((m: any) => m.params);

  const closingOf = ({ time, instructions }: any) => time + instructions.find((event: any) => event.reached).after * 1000;

  const answer = (h: UIHarness, starts: { line: number; resize?: number; motion?: number; own?: Record<string, number> }, i = 0) =>
    (h.game as any)._connection.receive({ jsonrpc: "2.0", id: h.heldWords()[i].id, result: starts });

  const sliding = async (typewriter: string, resizes = false, holdPresence = false) => {
    const story = await ready(THREAD(typewriter, resizes), undefined, true, holdPresence);
    story.h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 400 && shown(story) !== "Two."; i += 1) {
      story.h.releaseLayout();
      story.h.releasePresence();
      story.h.releaseWords();
      await step(story, 10);
    }
    expect(shown(story)).toBe("Two.");
    await until(story, () => story.h.heldLayout().length > 0);
    return story;
  };

  test("starts as the entry starts to arrive, and the line's automatic advance counts from there", async () => {
    const story = await sliding("letter_pause = 0.02");
    const { h, clock } = story;
    const texts = () => h.startedTexts().filter(({ text }) => text === "Two.");
    await step(story, 700);
    expect(texts()).toEqual([]);
    expect(shown(story)).toBe("Two.");
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    h.releaseWords();
    await flushMicrotasks(20);
    expect(texts().map(({ at }) => at)).toEqual([clock.now + BEAT_LEAD_MS]);
    const from = clock.now;
    await until(story, () => shown(story) === "Three.");
    expect(clock.now - from).toBeGreaterThanOrEqual(500);
  });

  test.each([
    ["the entry has stopped moving", 'letter_pause = 0.02, start_after = "motion"', false, "motion"],
    ["the entry has its size", "letter_pause = 0.02", true, "resize"],
  ])("starts when %s with { %s }, and the line's automatic advance counts from there", async (_, typewriter, resizes, waits) => {
    const story = await sliding(typewriter, resizes, true);
    const { h, clock } = story;
    const texts = () => h.startedTexts().filter(({ text }) => text === "Two.");
    await step(story, 700);
    expect(asked(h)).toEqual([]);
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(asked(h).map((text) => text.waits)).toEqual([waits]);
    const asks = h.messages.filter((m: any) => m?.method === "ui/batch" && m.params.messages.some(({ method }: any) => method === "ui/start-words"));
    expect((asks.at(-1) as any).params.time).toBeUndefined();
    expect(texts()).toEqual([]);
    const from = clock.now;
    h.releaseWords({ [waits]: 300 });
    await flushMicrotasks(20);
    expect(texts().map(({ at }) => at)).toEqual([from + BEAT_LEAD_MS + 300]);
    h.releasePresence();
    await until(story, () => shown(story) === "Three.");
    expect(clock.now - from).toBeGreaterThanOrEqual(800);
  });

  test("keeps what the line writes and shows part-way through at its distance from the words", async () => {
    const lines = "SAM: Two. (write note Later.) [[show portrait HERO]] And more.";
    const source = THREAD("letter_pause = 0.02")
      .replace("SAM: Two.", lines)
      .replace("layout phone {", `define image.HERO {
  src = "https://example.com/hero.png"
}

layout phone {
  note { text }
  portrait { image }`);
    const story = await ready(source, undefined, true);
    const { h, clock } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 400 && !shown(story).startsWith("Two."); i += 1) {
      h.releaseLayout();
      h.releaseWords();
      await step(story, 10);
    }
    await until(story, () => h.heldLayout().length > 0);
    await step(story, 700);
    const notes = () =>
      wire(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && m.params.target === "note" && !m.params.held && m.params.instructions.length > 0)
        .map(({ params }: any) => params.time + (params.instructions[0].after ?? 0) * 1000);
    expect(notes()).toEqual([]);
    expect(imageTimes(h)).toEqual([]);
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    h.releaseWords({ resize: 300 });
    await flushMicrotasks(20);
    const words = clock.now + BEAT_LEAD_MS + 300;
    expect(h.startedTexts().filter(({ text }) => text.startsWith("Two.")).map(({ at }) => at)).toEqual([words]);
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toBeGreaterThan(words + 50);
    expect(notes()[0]).toBeLessThan(words + 1_000);
    expect(imageTimes(h)).toHaveLength(1);
    expect(imageTimes(h)[0]).toBeGreaterThanOrEqual(notes()[0]!);
  });

  const pauseFor = ({ h, clock }: Story, ms: number) => {
    h.game.pause();
    clock.now += ms;
    h.game.unpause();
  };

  test.each([
    ["motion", 0, 'letter_pause = 0.02, start_after = "motion"', false],
    ["resize", 0, "letter_pause = 0.02", true],
    ["resize", 400, "letter_pause = 0.02", true],
  ])("leaves a text outside the stream at its own start, where the entry waits for %s and the game pauses for %i ms", async (waits, paused, typewriter, resizes) => {
    const source = THREAD(typewriter, resizes)
      .replace("SAM: Two.", "(write note Opening.) SAM: Two. (write note Closing.)")
      .replace("layout phone {", `define typewriter.note {
  letter_pause = 0.02
}

layout phone {
  panel { note { text } }`)
      .replace("  (>> thread) {", `  (>> panel) {
    transition = "layout 300ms"
  }
  (>> thread) {`);
    const story = await ready(source, undefined, true, true);
    const { h, clock } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 400 && !shown(story).startsWith("Two."); i += 1) {
      h.releaseLayout();
      h.releasePresence();
      h.releaseWords();
      await step(story, 10);
    }
    await until(story, () => h.heldWords().length > 0);
    const waiting = noteWrites(h, true).at(-1);
    expect(waiting.instructions[0].after ?? 0).toBe(0);
    expect(closingOf(waiting)).toBeGreaterThan(clock.now + 60_000);
    const opening = clock.now + BEAT_LEAD_MS + 100;
    h.releaseWords({ resize: 100 });
    await flushMicrotasks(20);
    await step(story, 500);
    pauseFor(story, paused);
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    expect(asked(h).map((text) => text.waits)).toEqual([waits]);
    const words = clock.now + BEAT_LEAD_MS + 300;
    h.releaseWords({ [waits]: 300 });
    await flushMicrotasks(20);
    const note = noteWrites(h).at(-1);
    expect(note.time).toBe(opening + paused);
    expect(note.instructions[0].after ?? 0).toBe(0);
    expect(closingOf(note)).toBeGreaterThan(words);
    expect(closingOf(note)).toBeLessThan(words + 1_000);
    expect(h.startedTexts().filter(({ text }) => text.startsWith("Two.")).map(({ at }) => at)).toEqual([words]);
  });

  test("keeps the end of a text outside the stream for the words, where nothing resizes that text", async () => {
    const source = THREAD("letter_pause = 0.02", true)
      .replace("[[open phone]]", "[[open phone]]\n  [[open notes]]")
      .replace("SAM: Two.", "(write note Opening.) SAM: Two. (write note Closing.)")
      .replace("layout phone {", `define typewriter.note {
  letter_pause = 0.02
}

layout notes {
  note { text }
}

layout phone {`);
    const story = await ready(source, undefined, true, true);
    const { h, clock } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 400 && !shown(story).startsWith("Two."); i += 1) {
      h.releaseLayout();
      h.releasePresence();
      h.releaseWords();
      await step(story, 10);
    }
    await until(story, () => h.heldLayout().length > 0);
    expect(h.heldWords()).toEqual([]);
    const line = noteWrites(h).at(-1).time;
    expect(closingOf(noteWrites(h).at(-1))).toBeGreaterThan(clock.now + 60_000);
    await step(story, 500);
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    const words = clock.now + BEAT_LEAD_MS + 300;
    h.releaseWords({ resize: 300 });
    await flushMicrotasks(20);
    const note = noteWrites(h).at(-1);
    expect(note.time).toBe(line);
    expect(closingOf(note)).toBeGreaterThan(words);
    expect(closingOf(note)).toBeLessThan(words + 1_000);
  });

  test("leaves a text outside the stream at its own start, where the entry comes with no look of its own once the last ones, which the line clears, are gone", async () => {
    const source = `override config.ui {
  layouts_initial = { }
}

override typewriter.dialogue {
  letter_pause = 0.02
}

define typewriter.note {
  letter_pause = 0.02
}

define style.phone {
  (>> panel) {
    transition = "layout 300ms"
  }
  (>> bubble) {
    opacity = 1
    transition = "opacity 300ms, width 300ms"
    (@hide) { opacity = 0 }
  }
}

layout phone {
  panel { note { text } }
  stream #swap=wait {
    template.bubble.said #kind=dialogue { text }
  }
}

scene start
  [[open phone]]
  SAM: One.
  [[clear phone]] (write note Opening.) SAM: Two. (write note Closing.)
end
`;
    const story = await ready(source, undefined, false, true);
    const { h, clock } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
      h.releasePresence();
      h.releaseWords();
      await step(story, 20);
    }
    h.reset();
    h.game.clickedToContinue();
    await flushMicrotasks(20);
    await step(story, 0);
    const line = clock.now + BEAT_LEAD_MS;
    const opening = line + 100;
    const words = line + 800;
    expect(h.heldWords()).toHaveLength(2);
    answer(h, { line, resize: opening });
    answer(h, { line, resize: words }, 1);
    await flushMicrotasks(20);
    const notes = noteWrites(h);
    expect(notes).toHaveLength(1);
    expect(notes[0].time).toBe(opening);
    expect(closingOf(notes[0])).toBeGreaterThan(words);
    expect(closingOf(notes[0])).toBeLessThan(words + 1_000);
  });

  test("leaves an entry that is there from the line's start at its own start, beside one that comes in turn", async () => {
    const source = THREAD('letter_pause = 0.02, start_after = "motion"')
      .replace("[[open phone]]", "[[open phone]]\n  [[open log]]")
      .replace("layout phone {", `layout log {
  stream.history {
    template.tile.said #kind=dialogue { text }
  }
}

layout phone {`);
    const story = await ready(source, undefined, true, true);
    const { h, clock } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 400 && !coordinator(h)?._finishedExecution; i += 1) {
      h.releaseLayout();
      h.releasePresence();
      h.releaseWords();
      await step(story, 10);
    }
    h.game.clickedToContinue();
    await until(story, () => h.heldWords().length > 0);
    const card = asked(h).flatMap(({ elements }) => elements);
    const line = clock.now + BEAT_LEAD_MS;
    const opening = line + 100;
    answer(h, { line, motion: opening, own: Object.fromEntries(card.map((id) => [id, opening])) });
    await step(story, 500);
    h.releaseLayout();
    h.releasePresence();
    await flushMicrotasks(20);
    expect(h.heldWords()).toHaveLength(2);
    const words = clock.now + BEAT_LEAD_MS + 300;
    const bubble = (h.heldWords()[1].params.texts as { elements: string[] }[]).flatMap(({ elements }) => elements);
    answer(h, { line, motion: words, own: Object.fromEntries(bubble.map((id) => [id, words])) }, 1);
    await flushMicrotasks(20);
    h.reset();
    h.game.module.ui.streams.remounted((el) => [...card, ...bubble].includes(el.id), () => false, () => false);
    await flushMicrotasks(20);
    const at = (ids: readonly string[]) =>
      wire(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && !m.params.instant && m.params.elements?.some((id: string) => ids.includes(id)))
        .map((m: any) => m.params.time);
    expect(at(card)).toEqual([opening]);
    expect(at(bubble)).toEqual([words]);
  });

  test("that shows all at once does not let the line move on before the entry has shown", async () => {
    const story = await sliding("letter_pause = 0");
    await step(story, 700);
    expect(shown(story)).toBe("Two.");
    story.h.releaseLayout();
    await flushMicrotasks(20);
    const from = story.clock.now;
    await until(story, () => shown(story) === "Three.");
    expect(story.clock.now - from).toBeGreaterThanOrEqual(490);
    expect(story.clock.now - from).toBeLessThan(700);
  });
});

describe("a chat line that comes on screen after the words' start has moved (I-3801)", () => {
  const LOG = `layout log {
  stream.history {
    template.said #kind=dialogue { text }
  }
}

`;

  test.each([0, 200])("types on the line's own letters and beeps, where the words waited %d ms", async (wait) => {
    const lines = "[[open log]] SAM: One.\nSAM: Hello there.";
    const story = await started(LOG + SOURCE({ typewriter: "letter_pause = 0.05", lines }));
    const { h, sounds, clock } = story;
    await nextLine(story);
    const from = clock.now + BEAT_LEAD_MS + wait;
    h.releaseWords({ resize: wait });
    await flushMicrotasks(20);
    expect(h.startedTexts("dialogue").map(({ at }) => at)).toEqual([from]);
    for (let i = 0; i < 25; i += 1) {
      await step(story, 10);
    }
    const { ui } = h.game.module;
    void ui.closeLayout("log");
    await flushMicrotasks(40);
    h.reset();
    void ui.openLayout("log");
    await flushMicrotasks(40);
    expect(h.startedTexts().filter(({ text }) => text === "Hello there.").map(({ at }) => at)).toEqual([from]);
    expect(sounds.at(0)).toBe(from);
  });
});

describe("a line that is left before its words have started (I-3801)", () => {
  const KEPT = `layout kept {
  note { text }
  stream.history {
    template.said #kind=dialogue { text }
  }
}

`;

  const left = async (box: string, typewriter: string) => {
    const lines = `[[open kept]] SAM: One.
SAM: Hello there. [[show portrait HERO]] (write note A note.)
SAM: Three.`;
    const story = await started(KEPT + SOURCE({ box, typewriter, lines }));
    await nextLine(story);
    const { h, clock } = story;
    expect(h.startedTexts("dialogue")).toEqual([]);
    expect(h.heldWords()).toHaveLength(1);
    h.game.clickedToContinue();
    const start = clock.now + BEAT_LEAD_MS;
    await flushMicrotasks(20);
    return { ...story, start };
  };

  test.each([
    ["a box that resizes", "layout 300ms", ""],
    ["a line that waits for motion", "opacity 300ms", 'start_after = "motion"'],
  ])("shows what it still held whole with the next line, and only where that line does not write: %s", async (_, box, typewriter) => {
    const { h, start } = await left(box, typewriter);
    expect(instantWrites(h, "note")).toEqual(["A note."]);
    expect(instantWrites(h, /said-1$/).map((text) => text.trim())).toEqual(["Hello there."]);
    expect(instantWrites(h, "dialogue")).toEqual([]);
    expect(imageTimes(h).at(-1)).toBeGreaterThan(start);
  });

  test("does not sound", async () => {
    const story = await left("layout 300ms", "");
    expect(story.sounds).toEqual([]);
    expect(story.h.heldWords().length).toBeGreaterThan(0);
  });
});

describe("a choice made while the words of its line wait (I-4424)", () => {
  const CHOICES = `override config.ui {
  layouts_initial = { }
}

define image.HERO {
  src = "https://example.com/hero.png"
}

layout page {
  margin {
    slot { main }
  }
}

replace layout stage {
  portrait { image }
}
replace layout main {
  box {
    content.said #kind=dialogue #clear { text }
  }
  note { text }
  choice.0 #clear { text }
}

layout log {
  stream.history {
    template.said #kind=dialogue { text }
  }
}

define style.box {
  transition = "layout 2s"
}

scene start
  [[open log]] SAM: One.
  choose
    SAM: Two words. (write note Remember this)
    + Yes
      SAM: Picked.
  end
  SAM: After.
  SAM: Later.
end
`;

  const send = async (story: Story, params: object) => {
    await story.h.game.onReceive(EventMessage.type.notification(params as never));
    await step(story, 16);
  };

  test.each([
    ["the key", async (story: Story) => send(story, { type: "keydown", key: "1" })],
    ["a click", async (story: Story) => {
      story.h.emitEvent("click", story.h.game.module.ui.findIds("choice 0")[0]!, { button: 0 } as never);
      await step(story, 16);
    }],
  ])("keeps them in the log, and the note beside them, with %s", async (_, choose) => {
    const story = await ready(CHOICES);
    const { h } = story;
    h.game.start();
    await flushMicrotasks(20);
    await nextLine(story);
    expect(h.heldWords()).toHaveLength(1);
    expect(instantWrites(h, "note")).toEqual([]);
    await choose(story);
    const line = () => (coordinator(h)?._instructions.text?.dialogue ?? []).map(({ text }: { text: string }) => text).join("");
    for (let i = 0; i < 4 && line() !== "Later."; i += 1) {
      await nextLine(story, false);
    }
    expect(line()).toBe("Later.");
    const written = (target: RegExp) =>
      wire(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && !m.params.held && target.test(m.params.target))
        .map((m: any) => m.params.instructions.map((event: any) => event.text).join("").trim());
    expect(written(/^note$/)).toEqual(["Remember this"]);
    expect(written(/said-1$/)).toEqual(["Two words."]);
    for (let i = 0; i < 2; i += 1) {
      const back = h.game.rollBack("beat");
      await finish(story);
      await back;
    }
    expect(line()).toBe("Picked.");
    expect(written(/^note$/).at(-1)).toBe("Remember this");
    expect(written(/said-1$/).at(-1)).toBe("Two words.");
  });
});

describe("a choice made while the words of its line wait, whose next line clears their place (I-3801)", () => {
  test("never shows them while that place fades out", async () => {
    const source = SOURCE({
      box: "layout 2s",
      lines: "SAM: One.\nchoose\n  SAM: Never shown.\n  + Yes\n    They walk away.\nend\nSAM: After.",
    })
      .replace("content.said #kind=dialogue #clear { text }\n  }", "content.said #kind=dialogue #clear { text }\n    content #kind=action #clear { text }\n  }\n  choice.0 #clear { text }")
      .replace("override typewriter", `override style.main {
  (>> said) {
    opacity = 1
    transition = "opacity 0.5s"
    (@hide) { opacity = 0 }
  }
}

override typewriter`);
    const story = await ready(source, undefined, false, true);
    const { h } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 40 && !coordinator(h)?._finishedExecution; i += 1) {
      h.releaseWords();
      h.releasePresence();
      await step(story);
    }
    h.game.clickedToContinue();
    await flushMicrotasks(20);
    await step(story, 0);
    expect(h.heldWords()).toHaveLength(1);
    h.reset();
    await h.game.onReceive(EventMessage.type.notification({ type: "keydown", key: "1" } as never));
    await step(story, 16);
    const hidden = wire(h.messages).filter((m: any) => m?.method === "ui/presence").flatMap((m: any) => m.params.effects).filter(({ presence }: any) => presence === "hide");
    expect(hidden.some(({ element }: any) => h.game.module.ui.findIds("dialogue").includes(element))).toBe(true);
    expect(instantWrites(h, "dialogue")).toEqual([]);
  });
});

describe("a line that writes one text in two places (I-3801)", () => {
  const TWO = `override config.ui {
  layouts_initial = { }
}

define style.box {
  transition = "layout 2s"
}

override typewriter.dialogue {
  letter_pause = 0.03
}

replace layout main {
  box {
    content.said #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
  recap {
    content.said #kind=dialogue { text }
  }
  choice.0 #clear { text }
}

scene start
  [[open main]] SAM: One.
  choose
    SAM: Never shown.
    + Yes
      They walk away.
  end
  SAM: After.
end
`;

  test("shows it, once the player has left it, only where the next line leaves it", async () => {
    const story = await ready(TWO, undefined, false, true);
    const { h } = story;
    h.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 40 && !coordinator(h)?._finishedExecution; i += 1) {
      h.releaseWords();
      h.releasePresence();
      await step(story);
    }
    h.game.clickedToContinue();
    await flushMicrotasks(20);
    await step(story, 0);
    expect(h.heldWords()).toHaveLength(1);
    const [cleared, kept] = h.game.module.ui.findIds("dialogue");
    expect(kept).toBeDefined();
    h.reset();
    await h.game.onReceive(EventMessage.type.notification({ type: "keydown", key: "1" } as never));
    await step(story, 16);
    const left = wire(h.messages).filter(
      (m: any) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.instant && m.params.instructions.length > 0,
    );
    expect(left.map((m: any) => m.params.elements)).toEqual([[kept]]);
    expect(cleared).not.toBe(kept);
  });
});

describe("two texts of one line in boxes of their own (I-3801)", () => {
  test("each keeps the start the page gave it, where one is written again part-way through", async () => {
    const source = SOURCE({ typewriter: "letter_pause = 0.02", lines: "[[open page to main]] SAM: One.\n(write note Opening.) SAM: Two. (write note Closing.)" })
      .replace("  box {", "  panel { note { text } }\n  box {")
      .replace("define style.box", `define typewriter.note {
  letter_pause = 0.02
}

override style.main {
  (>> panel) {
    transition = "layout 300ms"
  }
}

define style.box`);
    const story = await started(source);
    const { h, clock } = story;
    await nextLine(story);
    const line = clock.now + BEAT_LEAD_MS;
    const [note] = h.game.module.ui.findIds("note");
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    (h.game as any)._connection.receive({
      jsonrpc: "2.0",
      id: h.heldWords()[0].id,
      result: { line, resize: line + 700, own: { [note!]: line + 100, [dialogue!]: line + 700 } },
    });
    await flushMicrotasks(20);
    const written = wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params.target === "note" && !m.params.held && m.params.instructions.length > 0)
      .map((m: any) => m.params);
    expect(written.map(({ time }: any) => time)).toEqual([line + 100]);
    const closing = written[0].time + written[0].instructions.find((event: any) => event.reached).after * 1000;
    expect(closing).toBeGreaterThan(line + 700);
    expect(closing).toBeLessThan(line + 1_700);
  });
});

describe("the element a text's box ends at (I-3801)", () => {
  const HOSTS = `override config.ui {
  layouts_initial = { }
}

define style.box {
  transition = "layout 300ms"
}

define style.phone {
  (>> handset) {
    transition = "layout 300ms"
  }
}

define style.tablet {
  (>> sheet) {
    transition = "layout 300ms"
  }
}

layout page {
  margin {
    slot { phone }
  }
}

layout phone {
  handset { slot { talk } }
}

layout tablet {
  sheet { slot { talk } }
}

layout talk {
  content.said #kind=dialogue #clear { text }
}

layout plain {
  box { content #kind=action #clear { text } }
}
`;

  const story = (lines: string) => `${HOSTS}
scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

  const roots = (h: UIHarness) => {
    const mounted = (h.game.module.ui as any)._mountedLayouts;
    return {
      page: mounted.get("page")?.element.id as string | undefined,
      showing: (key: string) => mounted.get(key)?.element.id as string | undefined,
    };
  };

  test("is its layout's when no other holds it", async () => {
    const { h } = await started(story("[[open plain]] Hello there."));
    const [text] = asked(h);
    expect(text?.until).toEqual([roots(h).showing("plain")]);
  });

  test("is the outermost layout's for a layout inside others", async () => {
    const { h } = await started(story("[[open page to phone to talk]] SAM: Hello there."));
    const [text] = asked(h);
    expect(roots(h).page).toBeDefined();
    expect(text?.until).toEqual([roots(h).page]);
  });

  test("is that of each copy where one layout is shown in two places", async () => {
    const { h } = await started(story("[[open page to phone to talk]] [[open tablet to talk]] SAM: Hello there."));
    const texts = asked(h);
    const { page, showing } = roots(h);
    expect(showing("tablet")).toBeDefined();
    expect(texts.flatMap(({ elements }) => elements).sort()).toEqual([...h.game.module.ui.findIds("dialogue")].sort());
    expect(texts.flatMap(({ elements }) => elements)).toHaveLength(2);
    expect([...new Set(texts.flatMap(({ until }) => until))].sort()).toEqual([page, showing("tablet")].sort());
  });
});
