import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { seconds, wire } from "./harness/wireMessages";

const story = (line: string) => `layout menu {
  frame { slot { pause | settings } }
}

layout pause {
  text "Paused"
}

layout settings {
  text "Settings"
}

layout hud {
  text "Score"
}

scene start
  [[open hud]] [[open menu to pause]] One.
  ${line} Two.
  Three.
end
`;

const SWAP = "[[open menu to settings]]";

type Harness = ReturnType<typeof createHarness>;

const showing = (h: Harness): string[] =>
  [...(h.game.module.ui as any)._mountedLayouts.values()].map(({ name }) => name).filter((name) => ["pause", "settings", "hud"].includes(name)).sort();

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

const playTo = async (h: Harness, beats: number) => {
  h.jumpToFlow("start");
  for (let i = 0; i < beats; i += 1) {
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks();
  }
};

const live = (loadCheckpoint?: string) =>
  createHarness(story(SWAP), 0, {
    reactive: true,
    autoOpenAll: false,
    ...(loadCheckpoint ? { loadCheckpoint } : {}),
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
    },
  });

describe("`[[open menu to settings]]` shows `settings` in place of the layout `menu` shows (I-3862)", () => {
  test("in play, it closes `pause`, opens `settings` in the same frame and leaves other layouts alone", async () => {
    const h = live();
    await h.ready;
    await playTo(h, 1);
    expect(showing(h)).toEqual(["hud", "pause"]);
    const [frame] = h.game.module.ui.findIds("frame");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks();
    expect(showing(h)).toEqual(["hud", "settings"]);
    expect(h.game.module.ui.findIds("frame")).toEqual([frame]);
  });

  test.each([
    ["Two.", ["hud", "settings"]],
    ["One.", ["hud", "pause"]],
  ])("in the stopped preview of the line `%s`, %j show", async (text, layouts) => {
    const source = story(SWAP);
    const line = lineOf(source, text);
    const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.game.preview(MAIN_URI, line);
    await flushMicrotasks(30);
    expect(showing(h)).toEqual(layouts);
  });

  test("a checkpoint made on the way to a later line restores `settings` without `pause`", async () => {
    const source = story(SWAP);
    const line = lineOf(source, "Three.");
    const h = createHarness(source, line, { connect: false, reactive: true, autoOpenAll: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    const restored = createHarness(source, 0, { reactive: true, autoOpenAll: false, loadCheckpoint: h.game.save() });
    await restored.ready;
    expect(showing(restored)).toEqual(["hud", "settings"]);
  });

  test("a save made in play loads with `settings` showing, and the loaded game goes on to the next line", async () => {
    const h = live();
    await h.ready;
    await playTo(h, 2);
    const loaded = live(h.game.save());
    await loaded.ready;
    await flushMicrotasks(20);
    expect(showing(loaded)).toEqual(["hud", "settings"]);
    const text = Object.values(loaded.nextBeat()?.text ?? {}).flat();
    expect(text.map((letter) => letter.text).join("")).toBe("Three.");
  });

  test("it opens an outer layout that shows nothing, and changes nothing when the layout is already showing", async () => {
    const h = live();
    await h.ready;
    const ui = h.game.module.ui;
    await ui.applyLayoutInstructions([{ control: "open", name: "menu", to: ["settings"] }], true);
    expect(showing(h)).toEqual(["settings"]);
    h.reset();
    await ui.applyLayoutInstructions([{ control: "open", name: "menu", to: ["settings"] }], true);
    await flushMicrotasks();
    expect(showing(h)).toEqual(["settings"]);
    expect(wire(h.messages).filter((m) => m.method === "ui/create" || m.method === "ui/destroy")).toEqual([]);
  });

  test.each([
    ["using fade over 2s", [["fadeout", 0, 2], ["fadein", 0, 2]], 0],
    ["using fade over 2s after 1s", [["fadeout", 1, 2], ["fadein", 1, 2]], 0],
    ["using fade over 2s after 1s wait", [["fadeout", 1, 2], ["fadein", 1, 2]], 3],
    ["with shake over 0.5s", [["hide", 0, 0], ["shake", 0, 0.5], ["show", 0, 0], ["shake", 0, 0.5]], 0],
    ["with shake over 0.5s after 1s wait", [["hide", 0, 0], ["shake", 1, 0.5], ["show", 0, 0], ["shake", 1, 0.5]], 1.5],
  ] as const)("`%s` times the layout that leaves and the one that arrives", async (clauses, animations, held) => {
    const h = createHarness(story(`[[open menu to settings ${clauses}]]`), 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    await playTo(h, 1);
    h.reset();
    const beat = h.nextBeat()! as any;
    await h.display(beat, false);
    await flushMicrotasks(40);
    const played = wire(h.messages)
      .filter((m) => m.method === "ui/animate")
      .flatMap((m) => m.params?.effects ?? [])
      .flatMap((e: any) => e.animations ?? [])
      .map((a: any) => [a.$name, seconds(a.timing.delay), seconds(a.timing.duration)]);
    expect(played).toEqual(animations);
    const [words] = Object.values<any[]>(beat.text).flat();
    expect((beat.wordsAfter ?? 0) + (words.after ?? 0)).toBe(held);
  });
});
