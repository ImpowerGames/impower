import { describe, expect, test } from "vitest";
import { viewStreams } from "@impower/sparkdown/src/compiler/syntax";
import { SPEAKER_TARGETS } from "../../src/game/core/classes/presenters/InteractiveFictionPresenter";
import { streamSettings } from "../../src/game/core/classes/presenters/streamRuns";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, finishThenPress, press, tick, typed } from "./harness/reactiveDrivers";
import { createHarness, flattenMessages, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const ACTOR = `define character.RAFFLES {
  name = "RAFFLES"
}
`;

const phone = (...streams: string[]) => `view phone {
  thread {
${streams.map((props) => `    stream ${props} {\n      template.dialogue.bubble { text }\n      template.phone { text }\n    }\n`).join("")}  }
}
`;

const NOTE = `view note {
  note { text }
}
`;

const scene = (lines: string) => `scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const selfOpened = (layouts: string, lines: string) => `${ACTOR}\n${layouts}\n${scene(lines)}`;

const story = (layouts: string, lines: string) => selfOpened(layouts, `[[open phone]]\n${lines}`);

const wordsOf = (text: Record<string, { text?: string }[]> | undefined): string =>
  Object.entries(text ?? {})
    .filter(([target]) => !target.startsWith("choice ") && !SPEAKER_TARGETS.includes(target))
    .flatMap(([, events]) => events.map((event) => event.text))
    .join("");

const shown = (h: Harness): string => wordsOf(coordinator(h)?._instructions?.text);

const entries = (h: Harness, index = 0): string[] =>
  (h.game.module.ui.streams.entries("phone", index) as StreamEntry[]).map((entry) =>
    entry.carried ? `${wordsOf(entry.text)} (carried)` : wordsOf(entry.text),
  );

const pacing = (h: Harness): { auto: boolean; pause?: number } => {
  const { auto, pause } = coordinator(h)._instructions;
  return { auto: Boolean(auto), ...(pause === undefined ? {} : { pause }) };
};

const settingsOf = (h: Harness, layout = "phone") =>
  viewStreams(h.game.program?.sparkle, layout).map((node, index) =>
    streamSettings(h.game, node, { layout, index }),
  );

async function load(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  return h;
}

async function begin(h: Harness) {
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
  return h;
}

const play = async (source: string) => begin(await load(source));

async function followsTo(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
}

async function clickTo(h: Harness, line: string) {
  await finishThenPress(h);
  await followsTo(h, line);
}

async function waits(h: Harness) {
  const line = shown(h);
  for (let elapsed = 0; elapsed < 5000; elapsed += 100) {
    await tick(h, 100);
  }
  expect(shown(h)).toBe(line);
}

describe("a stream takes its settings from its own props (I-3753)", () => {
  test("all five are read from the element, with the built-in value for one it does not write", async () => {
    const h = await load(
      story(
        phone("#advance=auto #pause=600ms #replace=run #carry=2 #stack=bottom", ""),
        "RAFFLES: one",
      ),
    );
    expect(settingsOf(h)).toEqual([
      { advance: "auto", pause: 0.6, replace: "run", carry: 2, stack: "bottom", clear: false },
      { advance: "click", pause: 0.4, replace: undefined, carry: 0, stack: "top", clear: false },
    ]);
  });

  test("a setting with no prop comes from the layout's block, and a prop wins over the block", async () => {
    const h = await load(
      `define stream.phone {
  advance = "auto"
  pause = "2s"
  clear = "run"
  carry = 3
  stack = "bottom"
}

${story(phone("", "#advance=click #pause=0.6s #carry=1 #stack=top"), "RAFFLES: one")}`,
    );
    expect(settingsOf(h)).toEqual([
      { advance: "auto", pause: 2, replace: "run", carry: 3, stack: "bottom", clear: false },
      { advance: "click", pause: 0.6, replace: "run", carry: 1, stack: "top", clear: false },
    ]);
  });

  test("a value a prop does not take reads as the built-in value, and a live value as the prop not written", async () => {
    const block = 'define stream.phone {\n  advance = "auto"\n  pause = "2s"\n  carry = 3\n}\n\n';
    const layouts = phone("#advance=fast #pause=soon #carry=1.5 #replace=never", "#advance={mode} #pause={gap}");
    const h = await load(`store mode = "click"\nstore gap = "1s"\n\n${block}${story(layouts, "RAFFLES: one")}`);
    expect(settingsOf(h)).toEqual([
      { advance: "click", pause: 0.4, replace: undefined, carry: 0, stack: "top", clear: false },
      { advance: "auto", pause: 2, replace: undefined, carry: 3, stack: "top", clear: false },
    ]);
  });

  test("the props reach the player as no attribute", async () => {
    const h = await play(
      story(phone("#advance=auto #pause=0.6s #replace=run #carry=1 #stack=bottom"), "RAFFLES: one"),
    );
    const names = new Set(
      (flattenMessages(h.messages) as any[]).flatMap((m) => Object.keys(m?.params?.attributes ?? {})),
    );
    expect(["advance", "pause", "replace", "carry", "stack"].filter((name) => names.has(name))).toEqual([]);
  });

  test("with `#advance=auto` each line follows the one before it after `#pause`, up to the wait", async () => {
    const h = await play(
      story(phone("#advance=auto #pause=0.6s"), "RAFFLES: one\nRAFFLES: two\nRAFFLES: three >\nRAFFLES: four"),
    );
    expect(shown(h)).toBe("one");
    expect(entries(h)).toEqual(["one", "two", "three"]);
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    await typed(h);
    await tick(h, 550);
    expect(shown(h)).toBe("one");
    await tick(h, 100);
    expect(shown(h)).toBe("two");
    await followsTo(h, "three");
    expect(pacing(h)).toEqual({ auto: false });
    await waits(h);
  });

  test("with no `#advance` each line waits for a click", async () => {
    const h = await play(story(phone("#pause=0.6s"), "RAFFLES: one\nRAFFLES: two"));
    expect(pacing(h)).toEqual({ auto: false });
    expect(entries(h)).toEqual(["one"]);
    await waits(h);
  });

  test("with `#replace=run` a new run's first line replaces the runs before it, and `#carry` keeps the newest", async () => {
    const lines = "RAFFLES: one\nRAFFLES: two\nRAFFLES: three >\nRAFFLES: four\nRAFFLES: five >";
    const paged = await play(story(phone("#advance=auto #replace=run"), lines));
    await followsTo(paged, "three");
    expect(entries(paged)).toEqual(["one", "two", "three"]);
    await finishThenPress(paged);
    expect(entries(paged)).toEqual(["four", "five"]);

    const carried = await play(story(phone("#advance=auto #replace=run #carry=2"), lines));
    await followsTo(carried, "three");
    await finishThenPress(carried);
    expect(entries(carried)).toEqual(["two (carried)", "three (carried)", "four", "five"]);
  });

  test("with `#stack=bottom` the room for the lines to come sits above the lines shown", async () => {
    const lines = "RAFFLES: one\nRAFFLES: two\nRAFFLES: three >";
    const placed = async (props: string) => {
      const h = await play(story(phone(props), lines));
      const ui = h.game.module.ui as any;
      const mount = ui.streams._mounted.get("phone/0")[0];
      const attribute = (id: string, name: string) =>
        (flattenMessages(h.messages) as any[])
          .filter((m) => m?.params?.element === id && name in (m.params.attributes ?? {}))
          .at(-1)?.params.attributes[name];
      return {
        stack: attribute(mount.element.id, "data-stream-stack"),
        above: mount.entries.map((view: any) =>
          ui.collectNodes(view.group).some((root: any) => attribute(root.id, "data-stream-reserved") != null),
        ),
      };
    };
    expect(await placed("#advance=auto #stack=bottom")).toEqual({ stack: "bottom", above: [false, true, true] });
    expect(await placed("#advance=auto #stack=top")).toEqual({ stack: undefined, above: [false, false, false] });
  });
});

describe("two streams in one layout that differ (I-3753)", () => {
  const RUNS = "RAFFLES: one\nRAFFLES: two >\nRAFFLES: three\nRAFFLES: four >";

  test("one turns its page at a new run while the other keeps its entries", async () => {
    const h = await play(story(phone("#advance=auto #replace=run", "#advance=auto"), RUNS));
    await followsTo(h, "two");
    expect([entries(h, 0), entries(h, 1)]).toEqual([
      ["one", "two"],
      ["one", "two"],
    ]);
    await clickTo(h, "three");
    expect([entries(h, 0), entries(h, 1)]).toEqual([
      ["three", "four"],
      ["one", "two", "three", "four"],
    ]);
  });

  test("`[[clear NAME]]` leaves each with its own carry, and `[[close NAME]]` empties both", async () => {
    const h = await play(
      story(
        `${phone("#carry=1", "#carry=2", "")}\n${NOTE}`,
        "RAFFLES: one\nRAFFLES: two\nRAFFLES: three\n[[clear phone]]\nRAFFLES: four\n[[close phone]]\n[[open note]]\n@note: five",
      ),
    );
    await finishThenPress(h);
    await clickTo(h, "three");
    await clickTo(h, "four");
    expect([entries(h, 0), entries(h, 1), entries(h, 2)]).toEqual([
      ["three (carried)", "four"],
      ["two (carried)", "three (carried)", "four"],
      ["four"],
    ]);
    await clickTo(h, "five");
    expect([entries(h, 0), entries(h, 1), entries(h, 2)]).toEqual([[], [], []]);
  });

  test("a line both take waits for a click when one of them does", async () => {
    const h = await play(story(phone("#advance=auto #pause=0.6s", "#advance=click"), RUNS));
    expect(pacing(h)).toEqual({ auto: false });
    expect([entries(h, 0), entries(h, 1)]).toEqual([["one"], ["one"]]);
    await waits(h);
  });

  test.each([
    ["#advance=auto #pause=0.2s", "#advance=auto #pause=1.2s"],
    ["#advance=auto #pause=1.2s", "#advance=auto #pause=0.2s"],
  ])("a line both take follows on after the longer pause when both advance: %s, %s", async (first, second) => {
    const h = await play(story(phone(first, second), RUNS));
    expect(pacing(h)).toEqual({ auto: true, pause: 1.2 });
    await typed(h);
    await tick(h, 1100);
    expect(shown(h)).toBe("one");
    await tick(h, 200);
    expect(shown(h)).toBe("two");
  });

  const alternating = (dialogue: string, action: string) => `view phone {
  stream ${dialogue} {
    template.dialogue { text }
  }
  stream ${action} {
    template.action { text }
  }
}
`;

  test("lines that alternate between them are one run: with `#replace=run` on both, no page turns until after a wait", async () => {
    const h = await play(
      story(
        alternating("#advance=auto #replace=run", "#advance=auto #replace=run"),
        "RAFFLES: one\nRain.\nRAFFLES: two\nWind. >\nHail.\nRAFFLES: three >",
      ),
    );
    for (const line of ["one", "Rain.", "two", "Wind."]) {
      await followsTo(h, line);
      expect(pacing(h).auto).toBe(line !== "Wind.");
      expect([entries(h, 0), entries(h, 1)]).toEqual([
        ["one", "two"],
        ["Rain.", "Wind."],
      ]);
    }
    await waits(h);
    await clickTo(h, "Hail.");
    expect([entries(h, 0), entries(h, 1)]).toEqual([["three"], ["Hail."]]);
  });

  test("a line only one of them takes is paced by that one alone", async () => {
    const h = await play(
      story(
        alternating("#advance=auto #pause=0.6s", "#advance=click #pause=2s"),
        "RAFFLES: one\nRain.\nRAFFLES: two >",
      ),
    );
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    await followsTo(h, "Rain.");
    expect(pacing(h)).toEqual({ auto: false });
    await waits(h);
  });

  test("an element beside them holds room for the lines the furthest-gathered one read", async () => {
    const h = await play(
      selfOpened(
        `view phone {
  handset {
    stream #advance=auto #replace=run {
      template.phone { text }
      template.dialogue { text }
    }
    stream #advance=auto {
      template.phone { text }
      template.dialogue { text }
    }
    compose {
      dialogue.draft #variant=send { text }
    }
  }
}
`,
        "@phone: one >\nRAFFLES [receive]: two\nRAFFLES [send]: three >",
      ),
    );
    expect(shown(h)).toBe("one");
    const held = [...(h.game.module.ui as any)._heldRoom.values()] as { signature: string }[];
    expect(held.map(({ signature }) => JSON.parse(signature).events.map((event: any) => event.text).join(""))).toEqual([
      "three",
    ]);
  });
});

const PACES = selfOpened(
  phone("#advance=auto #replace=run", "#advance=auto"),
  "@phone: one\nRAFFLES: two\nRAFFLES: three >\nRAFFLES: four\nRAFFLES: five >\nRAFFLES: six\nRain.",
);

const ALL = ["one", "two", "three", "four", "five", "six"];

const positions = (h: Harness): number[] =>
  [0, 1].map((index) => h.game.module.ui.streams.runLines("phone", index));

describe("each stream's run is its own through save, step back and preview (I-3753)", () => {
  async function toSecondWait() {
    const h = await play(PACES);
    await followsTo(h, "three");
    await clickTo(h, "five");
    return h;
  }

  test("the saved state holds a run for each stream", async () => {
    const h = await toSecondWait();
    expect((h.game.module.ui as any)._state.streamRuns).toEqual({
      "phone/0": { lines: 2, ends: true },
      "phone/1": { lines: 5 },
    });
    expect(positions(h)).toEqual([0, 5]);
  });

  test("a save loads with each stream at its place in its run", async () => {
    const h = await toSecondWait();
    await typed(h);
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = await load(PACES);
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    await begin(loaded);
    expect(shown(loaded)).toBe("five");
    expect(positions(loaded)).toEqual([0, 5]);
    expect([entries(loaded, 0), entries(loaded, 1)]).toEqual([["four", "five"], ALL]);
    await clickTo(loaded, "six");
    expect([entries(loaded, 0), entries(loaded, 1)]).toEqual([["six"], ALL]);
  });

  test("a step back returns each stream to the page it was on", async () => {
    const h = await toSecondWait();
    await clickTo(h, "six");
    expect([entries(h, 0), entries(h, 1)]).toEqual([["six"], ALL]);
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("five");
    expect([entries(h, 0), entries(h, 1)]).toEqual([["four", "five"], ALL]);
    expect(positions(h)).toEqual([0, 5]);
  });

  test("the preview on a line of the second run shows each stream as play does", async () => {
    const at = PACES.split("\n").findIndex((line) => line.includes("RAFFLES: four"));
    const h = createHarness(PACES, at, { autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line: at });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(at);
    await flushMicrotasks(30);
    expect([entries(h, 0), entries(h, 1)]).toEqual([["four", "five"], ALL]);
    expect(positions(h)).toEqual([1, 4]);
  });
});

describe("where a run ends (I-3753)", () => {
  test("a stream line that ends with `>>` before a line that goes to another layout ends the run there", async () => {
    const h = await play(
      story(
        `${phone("#advance=auto #replace=run")}\n${NOTE}`,
        "RAFFLES: one\nRAFFLES: two >>\n@note: elsewhere\nRAFFLES: three\nRAFFLES: four >",
      ),
    );
    expect(entries(h)).toEqual(["one", "two"]);
    await followsTo(h, "elsewhere");
    expect(entries(h)).toEqual(["one", "two"]);
    expect(pacing(h)).toEqual({ auto: false });
    await clickTo(h, "three");
    expect(entries(h)).toEqual(["three", "four"]);
  });

  const numbered = (from: number, to: number, mark = "") =>
    Array.from({ length: to - from + 1 }, (_, i) => `RAFFLES: <speed=0>l${from + i}${mark}`).join("\n");

  const apart = `view phone {
  stream #advance=auto #pause=0.6s #replace=run {
    template.phone { text }
    template.dialogue { text }
  }
  stream #advance=auto #pause=0.6s {
    template.action { text }
  }
}
`;

  test("a click stops at the end of the part gathered for a stream that does not take the line there", async () => {
    const h = await play(
      selfOpened(
        `${apart}\n${NOTE}`,
        `@phone: <speed=0>l1\n${numbered(2, 48)}\nRAFFLES: <speed=0>l49 >\n${numbered(50, 100)}\nact101\nRAFFLES: l102 >\n@note: end`,
      ),
    );
    await press(h);
    expect(shown(h)).toBe("l49");
    await clickTo(h, "l50");
    expect(positions(h)).toEqual([1, 50]);
    await finishThenPress(h);
    expect(shown(h)).toBe("l100");
    expect(positions(h)).toEqual([51, 100]);
    expect(entries(h, 1)).toEqual([]);
  });

  test("a click in an endless loop of alternating lines stops at the end of a gathered part", async () => {
    const h = await play(
      `${selfOpened(apart, `@phone: <speed=0>l1\n${numbered(2, 48)}\nRAFFLES: <speed=0>l49 >\n-> loop`)}
scene loop
  RAFFLES: tick
  tock
  -> loop
end
`,
    );
    await press(h);
    await clickTo(h, "tick");
    (h.game as any)._runner._executionStepLimit = 3000;
    await finishThenPress(h);
    expect(h.game.ending).toBeNull();
    expect(h.errors).toEqual([]);
    expect(positions(h)).toEqual([51, 100]);
  });

  test("the wait at the hundredth line of a stream that waits for a click ends the run of the stream beside it", async () => {
    const h = await play(
      selfOpened(
        `${phone("#advance=auto #replace=run", "#advance=click")}\n${NOTE}`,
        `@phone: <speed=0>l1 >>\n${numbered(2, 49, " >>")}\nRAFFLES: <speed=0>l50 >\n${numbered(51, 100, " >>")}\nRAFFLES: l101 >\n@note: end`,
      ),
    );
    await followsTo(h, "l50");
    await clickTo(h, "l100");
    expect(entries(h, 0)).toHaveLength(50);
    expect(pacing(h)).toEqual({ auto: false });
    expect((h.game.module.ui as any)._state.streamRuns).toEqual({
      "phone/0": { lines: 50, ends: true },
      "phone/1": { lines: 100, ends: true },
    });
    await clickTo(h, "l101");
    expect(entries(h, 0)).toEqual(["l101"]);
  });

  const clickBesideAuto = `view phone {
  stream #advance=click #replace=run {
    template.phone { text }
    template.dialogue { text }
  }
  stream #advance=auto {
    template.action { text }
  }
}
`;

  test.each([
    ["both streams take", phone("#advance=click #replace=run", "#advance=auto")],
    ["only the stream that waits for a click takes", clickBesideAuto],
  ])("a line %s goes on through `>>` at the hundredth line of the stream that advances by itself", async (_, layout) => {
    const h = await play(
      selfOpened(
        `${layout}\n${NOTE}`,
        `@phone: <speed=0>l1 >>\n${numbered(2, 49, " >>")}\nRAFFLES: <speed=0>l50 >\n${numbered(51, 100, " >>")}\nRAFFLES: l101 >\n@note: end`,
      ),
    );
    await followsTo(h, "l50");
    await clickTo(h, "l101");
    expect(entries(h, 0)).toHaveLength(51);
    expect(pacing(h)).toEqual({ auto: false });
    expect((h.game.module.ui as any)._state.streamRuns).toEqual({
      "phone/0": { lines: 51, ends: true },
      "phone/1": { lines: 101 },
    });
  });

  test("a click stops at the end of a gathered part on a line that goes on through `>>`", async () => {
    const h = await play(
      selfOpened(
        `${clickBesideAuto}\n${NOTE}`,
        `@phone: <speed=0>l1 >>\n${numbered(2, 49, " >>")}\nRAFFLES: <speed=0>l50 >\nact51\n${numbered(52, 99, " >>")}\nRAFFLES: l100 >>\nRAFFLES: l101 >>\nRAFFLES: l102 >\n@note: end`,
      ),
    );
    await followsTo(h, "l50");
    await clickTo(h, "act51");
    await finishThenPress(h);
    expect(shown(h)).toBe("l100");
    expect(positions(h)).toEqual([50, 100]);
    await followsTo(h, "l102");
    expect(entries(h, 0)).toHaveLength(51);
  });

  test("the lines read ahead in a save from before streams kept their own runs hold no room in any layout", async () => {
    const source = story(
      `${phone("#advance=auto")}
view phon {
  compose {
    dialogue.draft #variant=send { text }
  }
}
`,
      "[[open phon]]\nRAFFLES: one >\nRAFFLES: two >",
    );
    const h = await play(source);
    await typed(h);
    const data = JSON.parse(h.game.saveHere()!.data);
    data.modules.ui.streamAhead = { phone: [{ text: { dialogue: [{ text: "two" }] }, variant: "send" }] };
    data.modules.ui.streamRuns = { phone: { lines: 1 } };
    const loaded = await load(source);
    expect(loaded.game.load(JSON.stringify(data))).toBe(true);
    await loaded.game.module.ui.onRestore();
    expect([...(loaded.game.module.ui as any)._heldRoom.values()]).toEqual([]);
    expect(positions(loaded)[0]).toBe(0);
  });

  test("a click that shows a run at once leaves each stream on its own page", async () => {
    const h = await play(
      story(phone("#advance=auto #replace=run", "#advance=auto"), "RAFFLES: one\nRAFFLES: two >\nRAFFLES: three\nRAFFLES: four >"),
    );
    await tick(h, 10);
    await press(h);
    expect(shown(h)).toBe("two");
    await clickTo(h, "three");
    await tick(h, 10);
    await press(h);
    expect(shown(h)).toBe("four");
    expect([entries(h, 0), entries(h, 1)]).toEqual([
      ["three", "four"],
      ["one", "two", "three", "four"],
    ]);
  });
});
