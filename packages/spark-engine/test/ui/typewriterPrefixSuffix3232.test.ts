import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import type { Instructions } from "../../src/game/core/types/Instructions";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick, typed } from "./harness/reactiveDrivers";

const DEFS = `define character.MC {
  name = "MC"
}

define image.bg {
  src = "https://example.com/bg.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
      text
    }
  }
}

layout phone {
  thread {
    stream {
      template.bubble #kind=dialogue { text }
    }
  }
}
`;

const QUOTED_DIALOGUE = `override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}
`;

function story(body: string, extra = QUOTED_DIALOGUE) {
  return `${DEFS}\n${extra}\nscene start\n${body}\nend\n`;
}

const on = (beat: Instructions | undefined, target: string): string =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("");

async function beatsOf(body: string, count: number, extra = QUOTED_DIALOGUE) {
  const harness = createHarness(story(body, extra));
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  const beats: (Instructions | undefined)[] = [];
  for (let i = 0; i < count; i += 1) {
    beats.push(harness.nextBeat());
  }
  return { harness, beats };
}

type Harness = ReturnType<typeof createHarness>;

const currentBeat = (h: Harness): Instructions | undefined =>
  coordinator(h)?._instructions;

const shownText = (h: Harness, target = "dialogue"): string =>
  on(currentBeat(h), target);

const streamEntries = (h: Harness, layout = "phone"): string[] =>
  (h.game.module.ui.streams.entries(layout) as StreamEntry[]).map((entry) =>
    (entry.text["dialogue"] ?? []).map((event) => event.text ?? "").join(""),
  );

async function play(source: string): Promise<Harness> {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shownText(h); i += 1) {
    await tick(h, 0);
  }
  return h;
}

describe("typewriter prefix and suffix (#3232)", () => {
  test("wraps one line, two boxes split by >, carried boxes and joined lines", async () => {
    const single = await beatsOf(`  MC: Hello.`, 1);
    expect(on(single.beats[0], "dialogue")).toBe("“Hello.”");

    const split = await beatsOf(`  MC: One. > Two.`, 2);
    expect(split.beats.map((b) => on(b, "dialogue"))).toEqual([
      "“One.”",
      "“Two.”",
    ]);

    const inlineCarry = await beatsOf(`  MC: Hold on .. > .. tight.`, 2);
    expect(inlineCarry.beats.map((b) => on(b, "dialogue"))).toEqual([
      "“Hold on",
      "“Hold on tight.”",
    ]);
    expect(inlineCarry.beats[1]?.extended?.["dialogue"]).toBe("“Hold on ".length);

    const twoLineCarry = await beatsOf(`  MC: Hold on .. >\n  .. tight.`, 2);
    expect(twoLineCarry.beats.map((b) => on(b, "dialogue"))).toEqual([
      "“Hold on",
      "“Hold on tight.”",
    ]);

    const autoCarry = await beatsOf(`  MC: Hold on .. >>\n  .. tight.`, 2);
    expect(autoCarry.beats.map((b) => on(b, "dialogue"))).toEqual([
      "“Hold on",
      "“Hold on tight.”",
    ]);
    expect(autoCarry.beats[0]?.onward).toBe(true);

    const joined = await beatsOf(`  MC: Hold on ..\n  .. tight.`, 1);
    expect(on(joined.beats[0], "dialogue")).toBe("“Hold on tight.”");
  });

  test("types the suffix when the next line starts after an untaken `.. >` offer", async () => {
    const h = await play(story(`  MC: Hold on .. >\n  MC: Never mind.`));
    expect(shownText(h)).toBe("“Hold on");
    await typed(h);
    await press(h);
    expect(shownText(h)).toBe("“Hold on”");
    expect(currentBeat(h)?.extended?.["dialogue"]).toBe("“Hold on".length);
    expect(currentBeat(h)?.onward).toBe(true);
    await typed(h);
    await tick(h, 0);
    expect(shownText(h)).toBe("“Never mind.”");
  });

  test("wraps each stream entry and closes an extended entry after its extension", async () => {
    const h = await play(
      story(
        `  [[open phone]]\n  MC: First.\n  MC: Hold on .. >\n  .. tight.`,
      ),
    );
    expect(streamEntries(h)).toEqual(["“First.”"]);
    await typed(h);
    await press(h);
    expect(streamEntries(h)).toEqual(["“First.”", "“Hold on"]);
    await typed(h);
    await press(h);
    expect(streamEntries(h)).toEqual(["“First.”", "“Hold on tight.”"]);
  });

  test("places a carried-on variant typewriter's pair inside the box's pair without leaking unclosed looks", async () => {
    const extra = `${QUOTED_DIALOGUE}
define typewriter.whisper {
  prefix = "<color=blue>("
  suffix = ")"
}
`;
    const { beats } = await beatsOf(
      `  MC: Hold on .. >\n  MC [whisper]: .. quietly.`,
      2,
      extra,
    );
    expect(beats.map((b) => on(b, "dialogue"))).toEqual([
      "“Hold on",
      "“Hold on (quietly.)”",
    ]);
    const events = beats[1]?.text?.["dialogue"] ?? [];
    const inner = events.filter((e) => e.text === "(" || e.text === "q" || e.text === ")");
    expect(inner.every((e) => e.style?.["text-color"] === "blue")).toBe(true);
    expect(events.at(-1)?.text).toBe("”");
    expect(events.at(-1)?.style?.["text-color"]).toBeUndefined();
  });

  test("carries a look opened in a prefix across a click and ends it with the suffix", async () => {
    const closedExtra = `override typewriter.dialogue {
  prefix = "<color=blue>“"
  suffix = "”</color>"
}
`;
    const closed = await beatsOf(
      `  MC: Hold on .. >\n  .. tight.\n  After.`,
      3,
      closedExtra,
    );
    const secondEvents = closed.beats[1]?.text?.["dialogue"] ?? [];
    expect(secondEvents.map((e) => e.text).join("")).toBe("“Hold on tight.”");
    expect(secondEvents.every((e) => e.style?.["text-color"] === "blue")).toBe(true);
    const nextEvents = closed.beats[2]?.text?.["action"] ?? [];
    expect(nextEvents.map((e) => e.text).join("")).toBe("After.");
    expect(nextEvents.every((e) => e.style?.["text-color"] === undefined)).toBe(true);

    const unclosedExtra = `override typewriter.dialogue {
  prefix = "<color=blue>“"
  suffix = "”"
}
`;
    const unclosed = await beatsOf(
      `  MC: Hold on .. >\n  .. tight.\n  After.`,
      3,
      unclosedExtra,
    );
    const unclosedSecond = unclosed.beats[1]?.text?.["dialogue"] ?? [];
    expect(unclosedSecond.map((e) => e.text).join("")).toBe("“Hold on tight.”");
    expect(unclosedSecond.every((e) => e.style?.["text-color"] === "blue")).toBe(true);
    const unclosedNext = unclosed.beats[2]?.text?.["action"] ?? [];
    expect(unclosedNext.map((e) => e.text).join("")).toBe("After.");
    expect(unclosedNext.every((e) => e.style?.["text-color"] === undefined)).toBe(true);
  });

  test("types no pair for hidden-only text or directive-only boxes", async () => {
    const hidden = await beatsOf(`  MC: <!>secret\n  MC: Visible.`, 1);
    expect(on(hidden.beats[0], "dialogue")).toBe("“Visible.”");

    const directiveOnly = await beatsOf(
      `  MC: [[show portrait bg]]\n  MC: Visible.`,
      1,
    );
    expect(on(directiveOnly.beats[0], "dialogue")).toBe("“Visible.”");
    expect(directiveOnly.beats[0]?.image?.["portrait"]).toBeDefined();
  });

  test("types a speakername pair once and does not retype it when carrying on under the same cue", async () => {
    const extra = `${QUOTED_DIALOGUE}
override typewriter.speakername {
  prefix = "["
  suffix = "]"
}
`;
    const { beats } = await beatsOf(`  MC: Hold on .. >\n  .. tight.`, 2, extra);
    expect(on(beats[0], "speakername")).toBe("[MC]");
    expect(on(beats[1], "speakername")).toBe("[MC]");
    expect(beats[1]?.extended?.["speakername"]).toBe(
      beats[1]?.text?.["speakername"]?.length,
    );
  });

  test("checkpoint restore between carried parts types the second part and suffix as in continuous play", async () => {
    const h = await play(story(`  MC: Hold on .. >\n  .. tight.`));
    expect(shownText(h)).toBe("“Hold on");
    await typed(h);
    const checkpointAt = h.game.checkpoints.length - 1;
    await press(h);
    expect(shownText(h)).toBe("“Hold on tight.”");
    const continuous = structuredClone(currentBeat(h));

    expect(h.game.restoreCheckpoint(checkpointAt)).toBe(true);
    h.game.continue();
    await flushMicrotasks(10);
    await tick(h, 0);
    expect(shownText(h)).toBe("“Hold on tight.”");
    expect(currentBeat(h)?.extended?.["dialogue"]).toBe(
      continuous?.extended?.["dialogue"],
    );
    expect(currentBeat(h)?.text?.["dialogue"]).toEqual(
      continuous?.text?.["dialogue"],
    );
  });

  test("types a speakerparen pair round a cue parenthetical", async () => {
    const extra = `${QUOTED_DIALOGUE}
override typewriter.speakerparen {
  prefix = "«"
  suffix = "»"
}
`;
    const { beats } = await beatsOf(`  MC (softly): Hello.`, 1, extra);
    expect(on(beats[0], "speakerparen")).toBe("«softly»");
    expect(on(beats[0], "dialogue")).toBe("“Hello.”");
  });

  test("parentheses in a prefix/suffix do not trigger body parenthetical centering or instant speed", async () => {
    const extra = `define typewriter.whisper {
  letter_pause = 0.025
  prefix = "<color=deepskyblue><i>("
  suffix = ")</i></color>"
}
`;
    const { beats } = await beatsOf(
      `  MC [whisper]: Don't make a sound.`,
      1,
      extra,
    );
    const events = beats[0]?.text?.["dialogue"] ?? [];
    expect(events.map((e) => e.text).join("")).toBe("(Don't make a sound.)");
    expect(events.every((e) => e.style?.["text-align"] !== "center")).toBe(true);
    expect(events.every((e) => e.style?.["text-color"] === "deepskyblue")).toBe(true);
    expect(beats[0]?.end).toBeGreaterThan(0);
  });

  test("screenplay export prints without typewriter prefix and suffix", () => {
    const source = story(
      `  MC: Hello.\n  MC [whisper]: Secret.`,
      `${QUOTED_DIALOGUE}
override typewriter.speakername {
  prefix = "["
  suffix = "]"
}
define typewriter.whisper {
  prefix = "<color=blue>("
  suffix = ")</color>"
}
`,
    );
    const lines = new ScreenplayTypesetter()
      .compose(new ScreenplayParser().parse(source))
      .flatMap((span) => ("lines" in span ? span.lines : []));
    const printed = lines
      .map((line) => line.content.map((run) => run.text).join(""))
      .join("\n");
    expect(printed).toContain("Hello.");
    expect(printed).toContain("Secret.");
    expect(printed).not.toContain("“");
    expect(printed).not.toContain("”");
    expect(printed).not.toContain("[MC]");
    expect(printed).not.toContain("(Secret.)");
  });
});
