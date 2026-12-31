import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { callInStory } from "../harness/gameUnderTest";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const LEAD = 20;

const PANEL_ARRIVES = `define style.panel {
  (>> note) {
    opacity = 1
    (@initial) { opacity = 0 }
  }
}
`;

const ARRIVES = `override style.main {
  (>> told) {
    opacity = 1
    (@initial) { opacity = 0 }
  }
}
`;

const SOURCE = (body: string, arrives: boolean, defines: string, notes: boolean) => `${defines}override config.ui {
  layouts_initial = { }
}
define image.dusk {
  src = "https://example.com/dusk.png"
}
define image.dawn {
  src = "https://example.com/dawn.png"
}
define image.mia {
  src = "https://example.com/mia.png"
}
define image.mia_sad {
  src = "https://example.com/mia_sad.png"
}
define character.MIA {
  name = "MIA"
}
override style.main {
  (>> said) {
    opacity = 1
    transition_property = "layout"
    transition_duration = "0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}
${arrives ? ARRIVES : ""}replace layout stage {
  backdrop {
    image
  }
  portrait {
    image
  }
}
replace layout main {
  speakername #clear {
    text
  }
${notes ? "  parenthetical #clear {\n    text\n  }\n  location {\n    text\n  }\n  caption {\n    text\n  }\n" : ""}  content.said #kind=dialogue #clear {
    text
  }
  content.told #kind=action #clear {
    text
  }
}
layout panel {
  note {
    text "Panel"
  }
}
define audio.ding {
  src = "https://example.com/ding.mp3"
}
scene start
${body}
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) => (m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m]));

const batches = (h: UIHarness) => h.messages.filter((m: any) => m?.method === "ui/batch" && m.params?.beat !== undefined) as any[];

const pictures = (messages: any[], target: string) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target === target && m.params.instructions.length > 0)
    .map((m: any) => ({
      time: m.params.time,
      shows: m.params.instructions.map((i: any) => i.content?.imageNames ?? i.control),
    }));

const words = (h: UIHarness, target: string) => h.startedTexts(target).map(({ at }) => at);

const BEFORE = "  [[show backdrop mia]] [[show portrait dusk]]\n  MIA: Before.\n\n";

const BEFORE_IN_THE_SAME_BOX = "  [[show backdrop mia]] [[show portrait dusk]]\n  Before.\n\n";

const TYPED_NAME = "override typewriter.speakername {\n  letter_pause = 0.05\n}\n";

const THREAD = `store expanded = true

function toggle()
  expanded = not expanded
end

layout phone {
  stream.thread {
    template.bubble.said #kind=dialogue {
      if expanded then
        speakername.first { text }
        text.first
      else
        speakername.second { text }
        text.second
      end
    }
  }
}
`;

interface StoryOptions {
  notes?: boolean;
  before?: string;
  still?: boolean;
  arrives?: boolean;
  defines?: string;
}

async function story(body: string, { before = BEFORE, still = false, arrives = true, defines = "", notes = false }: StoryOptions = {}) {
  const h = createHarness(SOURCE(before + body, arrives, defines, notes), 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdWords: true,
    beforeConnect: (game: Game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
      if (still) {
        game.context.system.transitions = false;
      }
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const advances: number[] = [];
  h.game.autoAdvancedToContinue = () => {
    advances.push(clock.now);
  };
  h.jumpToFlow("start");
  const settle = async (after = 0) => {
    clock.now += after;
    for (let i = 0; i < 4; i += 1) {
      h.releasePresence();
      h.releaseWords({ resize: after });
      await flushMicrotasks(40);
    }
  };
  const run = async (coordinator: Coordinator<Game>, ms: number) => {
    for (let passed = 0; passed < ms; passed += 100) {
      clock.now += 100;
      coordinator.onUpdate({ deltaMS: 100 } as any);
      await flushMicrotasks(10);
    }
  };
  const play = async () => {
    h.reset();
    const beat = h.nextBeat()!;
    const at = clock.now + LEAD;
    const coordinator = new Coordinator(h.game, beat as any);
    for (let i = 0; i < 4; i += 1) {
      await flushMicrotasks(20);
      coordinator.onUpdate({ deltaMS: 0 } as any);
    }
    await flushMicrotasks(30);
    return { beat, at, coordinator, run: (ms: number) => run(coordinator, ms) };
  };
  if (before) {
    const first = await play();
    await settle();
    await first.run(1000);
  }
  advances.length = 0;
  return { h, clock, advances, play, settle };
}

const inShownBox = (body: string) => story(body, { before: BEFORE_IN_THE_SAME_BOX, arrives: false });

describe("a picture written before a line's first word and first pause starts with the line (I-3797)", () => {
  test("a new background changes in the line's first batch while the text box still resizes, and the words wait for the box", async () => {
    const { h, clock, play, settle } = await story("  [[show backdrop dusk]]\n  The sky darkens.");
    const { at } = await play();
    const [first] = batches(h);
    expect(first.params.time).toBe(at);
    expect(pictures([first], "backdrop")).toEqual([{ time: at, shows: ["dusk"] }]);
    expect(first.params.waitsForPictures).toBeUndefined();
    expect(words(h, "action")).toEqual([]);
    await settle(400);
    expect(words(h, "action")).toEqual([clock.now + LEAD]);
    expect(pictures(h.messages, "backdrop")).toHaveLength(1);
  });

  test("a fade that says to wait holds the words 2 s from the line's start when nothing else moves", async () => {
    const { h, play, settle } = await inShownBox("  [[show backdrop dawn over 2s wait]] It is morning.");
    const { at } = await play();
    expect(h.heldPresence()).toEqual([]);
    expect(pictures(h.messages, "backdrop")).toEqual([{ time: at, shows: ["dawn"] }]);
    await settle();
    expect(words(h, "action")).toEqual([at + 2000]);
  });

  test.each([
    [400, 2000],
    [3000, 3000],
  ])("with a box that takes %i ms to settle, the same line's words start %i ms after the line", async (arrival, start) => {
    const { h, play, settle } = await story("  [[show backdrop dawn over 2s wait]] It is morning.");
    const { at } = await play();
    expect(pictures([batches(h)[0]], "backdrop")).toEqual([{ time: at, shows: ["dawn"] }]);
    await settle(arrival);
    expect(words(h, "action")).toEqual([at + start]);
  });

  test("a waiting fade on a row of its own starts at the click and holds the story, and the next line then waits for its own box", async () => {
    const { h, clock, advances, play, settle } = await story("  [[show backdrop dawn over 2s wait]]\n  It is morning.");
    const row = await play();
    expect(row.beat.text).toBeUndefined();
    expect(pictures([batches(h)[0]], "backdrop")).toEqual([{ time: row.at, shows: ["dawn"] }]);
    await settle();
    await row.run(2100);
    expect(advances[0]).toBe(row.at - LEAD + 2000);
    const line = await play();
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(words(h, "action")).toEqual([]);
    await settle(400);
    expect(words(h, "action")).toEqual([clock.now + LEAD]);
    expect(line.at).toBe(row.at + 2100);
  });

  test("a second picture after a waiting one starts with the line too, once the first one's wait is over", async () => {
    const { h, play } = await story("  [[show backdrop dawn over 2s wait]] [[show portrait mia over 1s]] Hello.");
    const { at, beat } = await play();
    const [first] = batches(h);
    expect(pictures([first], "portrait")).toEqual([{ time: at, shows: ["mia"] }]);
    expect(beat.image!["portrait"]).toEqual([expect.objectContaining({ startsWithLine: true, after: 2 })]);
    expect(beat.wordsAfter).toBe(2);
  });

  test("a `[[hide]]` and a picture's name alone start with the line", async () => {
    const { h, play } = await story("  [[hide backdrop with fadeout over 1s]] [[mia]] Hello.");
    const { at } = await play();
    const [first] = batches(h);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(pictures([first], "backdrop")).toEqual([{ time: at, shows: ["hide"] }]);
    expect(pictures([first], "portrait")).toEqual([{ time: at, shows: ["mia"] }]);
  });

  test.each([
    ["on a cue", "  MIA [[show portrait mia over 1s wait]]: Hello."],
    ["after the text a typewriter puts before every line", "  MIA: [[show portrait mia over 1s wait]] Hello.", 'override typewriter.dialogue {\n  prefix = "“"\n}\n'],
  ])("a picture %s is before the line's first word", async (_, line, defines = "") => {
    const { play } = await story(line, { defines });
    const { beat } = await play();
    expect(beat.image!["portrait"]).toEqual([expect.objectContaining({ startsWithLine: true })]);
    expect(beat.wordsAfter).toBe(1);
  });

  test("the speaker's name does not wait for a picture that says to wait", async () => {
    const { h, play, settle } = await story("  MIA: [[show backdrop dawn over 2s wait]] Hello.", { before: BEFORE_IN_THE_SAME_BOX });
    const { at } = await play();
    await settle(400);
    expect(words(h, "speakername")).toEqual([at]);
    expect(words(h, "dialogue")).toEqual([at + 2000]);
  });

  test.each([
    [400, 2000],
    [3000, 3000],
  ])("with a box that takes %i ms to settle, a name that changes in place starts with the line, and the words %i ms after it", async (arrival, start) => {
    const { h, play, settle } = await story("  MIA: [[open panel]] [[show backdrop dawn over 2s wait]] Hello.", {
      before: "  [[show backdrop mia]]\n  SAM: Before.\n\n",
      defines: `${PANEL_ARRIVES}override typewriter.speakername {\n  letter_pause = 0\n  fade_duration = 0.5\n}\n`,
    });
    const { at } = await play();
    expect(h.heldPresence().length).toBeGreaterThan(0);
    await settle(arrival);
    expect(words(h, "speakername")).toEqual([at]);
    expect(words(h, "dialogue").at(-1)).toBe(at + start);
  });

  test.each([400, 3000])("with a box that takes %i ms to settle, text written elsewhere starts with the line before a waiting picture and 2000 ms later after it", async (settles) => {
    const { h, play, settle } = await story("  (write location Beach)\n  [[show backdrop dawn over 2s wait]] (write caption Noon) It is morning.", {
      before: BEFORE.replace("MIA: Before.", "MIA: Before. (write location Home) (write caption Dawn)"),
      notes: true,
    });
    const { at } = await play();
    await settle(settles);
    expect(words(h, "location")).toEqual([at]);
    expect(words(h, "caption")).toEqual([at + 2000]);
  });

  test.each([400, 3000])("with a box that takes %i ms to settle, text written elsewhere and drawn again keeps its start before and after a waiting picture's 2000 ms", async (settles) => {
    const { h, clock, play, settle } = await story("  (write location Beach)\n  [[show backdrop dawn over 2s wait]] (write caption Noon) It is morning.", {
      before: BEFORE.replace("MIA: Before.", "MIA: Before. (write location Home) (write caption Dawn)"),
      notes: true,
    });
    const { at } = await play();
    await settle(settles);
    clock.now += 100;
    const ui = h.game.module.ui;
    const from = h.messages.length;
    await Promise.all(["location", "caption"].map((target) => ui.text.restore(target)));
    await flushMicrotasks();
    const starts = wire(h.messages.slice(from))
      .filter((m: any) => m?.method === "ui/write-text")
      .flatMap((m: any) => m.params.instructions.map((i: any) => ({ text: i.text, at: Math.round(m.params.time + (i.after ?? 0) * 1000) })));
    expect(starts).toContainEqual({ text: expect.stringMatching(/^B/), at });
    expect(starts).toContainEqual({ text: expect.stringMatching(/^N/), at: at + 2000 });
  });

  test.each([
    ["a pause inside text written before the wait", "  (write location <wait=0.5>Beach)\n  [[show backdrop dawn over 0.5s wait]] It is morning.", "location", "Beach", 500],
    ["a later write to the speaker's name", "  [[show backdrop dawn over 2s wait]] (write speakername Alice) It is morning.", "speakername", "Alice", 2000],
    ["text written between two waiting pictures", "  [[show backdrop dawn over 1s wait]] (write location Beach) [[show portrait mia over 1s wait]] It is morning.", "location", "Beach", 1000],
  ])("%s starts on its own clock, whatever the box takes to settle, and again when it is drawn again", async (_, line, target, text, after) => {
    for (const settles of [400, 3000]) {
      const { h, clock, play, settle } = await story(line, {
        before: BEFORE.replace("MIA: Before.", "MIA: Before. (write location Home) (write caption Dawn)"),
        notes: true,
      });
      const starts = (messages: unknown[]) => wire(messages)
        .filter((m: any) => m?.method === "ui/write-text")
        .flatMap((m: any) => m.params.instructions.map((i: any) => ({ text: i.text, at: Math.round(m.params.time + (i.after ?? 0) * 1000) })));
      const { at } = await play();
      await settle(settles);
      const start = { text, at: at + after };
      expect(h.startedTexts(target)).toEqual([expect.objectContaining(start)]);
      clock.now += 100;
      const from = h.messages.length;
      await h.game.module.ui.text.restore(target);
      await flushMicrotasks();
      expect(starts(h.messages.slice(from))).toContainEqual(start);
    }
  });

  test("a speaker's name shows with the line though the line writes over it after a waiting picture", async () => {
    const { h, play, settle } = await story("  MIA: [[open panel]] [[show backdrop dawn over 2s wait]] (write speakername Alice) Hello.", {
      before: "  [[show backdrop mia]]\n  SAM: Before.\n\n",
      defines: PANEL_ARRIVES,
    });
    const { at } = await play();
    expect(h.heldPresence().length).toBeGreaterThan(0);
    await settle(400);
    const events = wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-text")
      .flatMap((m: any) => m.params.instructions.map((i: any) => ({ text: i.text, at: Math.round(m.params.time + (i.after ?? 0) * 1000) })));
    expect(events).toContainEqual({ text: "MIA", at });
    expect(events).toContainEqual({ text: "Alice", at: at + 2000 });
  });

  test("a thread's message drawn again while a waiting picture holds the words keeps its name's start and its words' start", async () => {
    const { h, clock, play, settle } = await story("  MIA: [[open panel]] [[show backdrop dawn over 2s wait]] Hello.", {
      before: "  [[show backdrop mia]]\n  SAM: [[open phone]] Before.\n\n",
      defines: `${PANEL_ARRIVES}${THREAD}`,
    });
    const { at } = await play();
    await settle(400);
    const drawn = (messages: unknown[]) => wire(messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params.instructions.length > 0)
      .map(({ params: { instructions, time } }: any) => ({ text: instructions.map((i: any) => i.text).join(""), time: time + (instructions[0].after ?? 0) * 1000 }));
    expect(words(h, "speakername")).toEqual([at]);
    expect(words(h, "dialogue")).toEqual([at + 2000]);
    clock.now += 100;
    const from = h.messages.length;
    callInStory(h.game, "toggle");
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    const again = drawn(h.messages.slice(from));
    expect(again).toContainEqual({ text: "MIA", time: at });
    expect(again).toContainEqual({ text: "Hello.", time: at + 2000 });
  });

  test.each([
    ["a picture after a word", "It grows. [[show backdrop dusk]]", ["dusk"]],
    ["a picture after a pause", "<wait=1>[[show backdrop dusk]] It grows.", ["dusk"]],
    ["an `[[animate]]` before the words", "[[animate backdrop with shake]] It grows.", ["animate"]],
  ])("%s waits for the line's box and is counted from the start of the words", async (_, text, shows) => {
    const { h, clock, play, settle } = await story(`  ${text}`);
    const { beat } = await play();
    expect(beat.image!["backdrop"]![0]!.startsWithLine).toBeUndefined();
    expect(pictures(h.messages, "backdrop")).toEqual([]);
    await settle(400);
    expect(pictures(h.messages, "backdrop")).toEqual([{ time: clock.now + LEAD, shows }]);
  });

  test.each([
    ["an `open`", "[[open panel using fade over 2s wait]] [[show backdrop dusk]] You look inside."],
    ["a sound", "[[play ding wait]] [[show backdrop dusk]] It rings."],
    ["an `[[animate]]`", "[[animate portrait with shake wait]] [[show backdrop dusk]] It shakes."],
  ])("a picture after %s that says to wait is held until the words start", async (_, text) => {
    const { h, clock, play, settle } = await story(`  ${text}`);
    const { beat } = await play();
    const [picture] = beat.image!["backdrop"]!;
    expect(picture!.startsWithLine).toBeUndefined();
    expect(pictures(h.messages, "backdrop")).toEqual([]);
    await settle(2000);
    expect(pictures(h.messages, "backdrop")).toEqual([{ time: clock.now + LEAD, shows: ["dusk"] }]);
  });

  test("a picture after an `open` that says to wait, on a row with no words, waits for that `open` and not for the text that leaves", async () => {
    const { h, play } = await story("  [[open panel using fade over 2s wait]] [[show backdrop dusk]]");
    const { at, beat } = await play();
    expect(beat.image!["backdrop"]![0]!.startsWithLine).toBeUndefined();
    expect(h.heldPresence().flatMap((request: any) => request.params.effects.map((effect: any) => effect.presence))).toEqual(["hide", "hide"]);
    expect(pictures(h.messages, "backdrop")).toEqual([]);
    const [ask] = h.heldWords();
    expect(ask.params.texts).toMatchObject([{ elements: [], waits: "motion", until: h.game.module.ui.findIds("panel") }]);
    h.releaseWords({ motion: 2000 });
    await flushMicrotasks(40);
    expect(pictures(h.messages, "backdrop")).toEqual([{ time: at + 2000, shows: ["dusk"] }]);
  });

  test.each([
    ["after the picture", "[[show backdrop dusk]] [[open panel using fade over 2s wait]] You look inside.", true],
    ["with no `wait`", "[[open panel using fade over 2s]] [[show backdrop dusk]] You look inside.", true],
  ])("an `open` %s leaves the picture's start as the row reads", async (_, text, startsWithLine) => {
    const { play } = await story(`  ${text}`);
    const { beat } = await play();
    expect(beat.image!["backdrop"]![0]!.startsWithLine).toBe(startsWithLine);
  });

  test.each([
    ["a pause", "MIA <wait=1>: [[show backdrop dusk]] Look."],
    ["an `open` that waits", "MIA [[open panel using fade over 2s wait]]: [[show backdrop dusk]] Look."],
    ["a sound that waits", "MIA [[play ding wait]]: [[show backdrop dusk]] Look."],
    ["an `[[animate]]` that waits", "MIA [[animate portrait with shake wait]]: [[show backdrop dusk]] Look."],
    ["a name that types", "MIA: [[show backdrop dusk]] Look.", TYPED_NAME],
    ["an `open` that waits, before a picture in the parenthetical", "MIA [[open panel using fade over 2s wait]] ([[show backdrop dusk]]softly): Look."],
  ])("%s on the cue comes before the pictures written after it", async (_, text, defines = "") => {
    const { play } = await story(`  ${text}`, { defines, notes: true });
    const { beat } = await play();
    expect(beat.image!["backdrop"]).toHaveLength(1);
    expect(beat.image!["backdrop"]![0]!.startsWithLine).toBeUndefined();
  });

  test("a name that types and is already on screen is no word of the line that carries on in its box", async () => {
    const { play, settle } = await story("  MIA:\n    First. .. >\n    .. [[show backdrop dusk]] Second.", { before: "", defines: TYPED_NAME });
    const first = await play();
    await settle();
    await first.run(3000);
    const { beat } = await play();
    expect(beat.extended!["speakername"]).toBe(beat.text!["speakername"]!.length);
    expect(beat.image!["backdrop"]![0]!.startsWithLine).toBe(true);
  });

  test("a picture before the words and one after them on the same element are sent apart, each at its own time", async () => {
    const { h, clock, play, settle } = await story("  [[show backdrop dusk]] Night. [[show backdrop dawn]]");
    const { at } = await play();
    const [first] = batches(h);
    expect(pictures([first], "backdrop")).toEqual([{ time: at, shows: ["dusk"] }]);
    expect(first.params.waitsForPictures.map((m: any) => m.params.instructions[0].content.imageNames)).toEqual(["dawn"]);
    await settle(400);
    expect(pictures(h.messages, "backdrop")).toEqual([
      { time: at, shows: ["dusk"] },
      { time: clock.now + LEAD, shows: ["dawn"] },
    ]);
  });

  test("a click during a waiting fade shows the whole line", async () => {
    const { h, play } = await inShownBox("  [[show backdrop dawn over 2s wait]] It is morning.");
    const { coordinator, run } = await play();
    await run(500);
    coordinator.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as any);
    await run(100);
    await flushMicrotasks(40);
    const text = wire(h.messages).filter((m: any) => m?.method === "ui/write-text" && m.params.target === "action").at(-1);
    expect(text.params.instant).toBe(true);
    expect(text.params.instructions.map((i: any) => i.text).join("")).toBe("It is morning.");
  });

  test("a game with no transitions keeps the fade at the line's start and the words after its wait", async () => {
    const { h, play } = await story("  [[show backdrop dawn over 2s wait]] It is morning.", { still: true });
    const { at } = await play();
    expect(pictures(h.messages, "backdrop")).toEqual([{ time: at, shows: ["dawn"] }]);
    expect(words(h, "action")).toEqual([at + 2000]);
  });

  test("the batch that empties the box for a speaker's next line shows the new pose (I-3817)", async () => {
    const { h, play, settle } = await story(
      "  MIA:\n    [[show portrait mia]] Hospitals are rackets. >\n    [[show portrait mia_sad]] Kidnappers charge less.",
    );
    const opening = await play();
    await settle();
    await opening.run(2000);
    const { at } = await play();
    const [first] = batches(h);
    const emptied = wire([first]).filter((m: any) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.held);
    expect(emptied).toHaveLength(1);
    expect(pictures([first], "portrait")).toEqual([{ time: at, shows: ["mia_sad"] }]);
  });
});
