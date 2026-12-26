import { describe, expect, test } from "vitest";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import type { SlotLists } from "./harness/slotLists";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

type Harness = ReturnType<typeof createHarness>;

const LISTS: SlotLists = {
  phone: ["chat", "map"],
  chat: ["room", "people"],
  room: ["thread", "photos"],
  tablet: ["notes", "card"],
  desk: ["card"],
};

const INTERFACE = `layout phone {
  handset { slot }
}

layout chat {
  heading { text "Chat" }
  body { slot }
}

layout map {
  text "Map"
}

layout room {
  heading { text "Room" }
  body { slot }
}

layout people {
  text "People"
}

layout thread {
  stream.lines {
    template.dialogue.bubble { text }
  }
}

layout photos {
  text "Photos"
}

layout tablet {
  sheet { slot }
}

layout desk {
  drawer { slot }
}

layout notes {
  text "Notes"
}

layout card {
  badge { text "Card" }
  stream.lines {
    template.dialogue.bubble { text }
  }
}
`;

const story = (lines: string) => `${INTERFACE}
scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const ui = (h: Harness): any => h.game.module.ui;

const rootOf = (h: Harness, key: string): string | undefined => ui(h)._mountedLayouts.get(key)?.element.id;

const mounted = (h: Harness): string[] => [...ui(h)._mountedLayouts.keys()].sort();

const wordsOf = (beat: any): string => (beat?.text?.dialogue ?? []).map((event: any) => event.text).join("");

const streams = (h: Harness): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries<any>(h.game.module.ui.state.streams ?? {}).map(([key, stream]) => [key, stream.entries.map(wordsOf)]),
  );

const created = (h: Harness, from = 0): string[] =>
  wire(h.messages.slice(from))
    .filter((m: any) => m?.method === "ui/create" && m.params?.attributes?.["data-layout-root"])
    .map((m: any) => m.params.name as string);

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

const shown = (h: Harness): string => wordsOf((h.game as any)._shownBeatOnScreen);

const options = { reactive: true, autoOpenAll: false, lists: LISTS };

const start = async (source: string, resume?: string) => {
  const h = createHarness(source, 0, options);
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  if (resume !== undefined) {
    expect(h.game.loadToResume(resume)).toBe(true);
    await h.reconnect();
  }
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return h;
};

const playTo = async (h: Harness, text: string) => {
  for (let i = 0; i < 20 && shown(h) !== text; i += 1) {
    await clickToContinue(h);
    await typed(h);
  }
  expect(shown(h)).toBe(text);
};

const preview = async (source: string, text: string) => {
  const line = lineOf(source, text);
  const h = createHarness(source, line, { ...options, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await h.game.preview(MAIN_URI, line);
  await flushMicrotasks(30);
  return h;
};

const loadedCheckpoint = async (h: Harness, source: string) => {
  const checkpoint = h.game.checkpointJson(h.game.newestCheckpoint())!;
  const restored = createHarness(source, 0, { ...options, loadCheckpoint: checkpoint });
  await restored.ready;
  await flushMicrotasks(30);
  return restored;
};

const NESTED = story(`
  [[open phone to chat to room to thread]] MIA: One.
  MIA: Two.
  [[open phone to chat to people]] MIA: Three.
  MIA: Four.
  [[open phone to chat to room to thread]] MIA: Five.
  MIA: Six.
`);

const CHAIN = ["main", "phone", "phone/chat", "phone/chat/room", "phone/chat/room/thread"];

const TURNED = ["phone", "phone/chat", "phone/chat/people"];

const layoutsOf = (keys: readonly string[]) => expect.arrayContaining([...keys]);

const inPhone = (h: Harness): string[] => mounted(h).filter((key) => key.startsWith("phone"));

describe("slots with lists three levels deep (I-3864)", () => {
  test("opening the deepest path mounts that chain and nothing else, and turning the middle slot closes only what was in it", async () => {
    const h = await start(NESTED);
    await playTo(h, "One.");
    expect(mounted(h)).toEqual(CHAIN);
    expect(streams(h)).toEqual({ "phone/chat/room/thread/0": ["One."] });
    await playTo(h, "Two.");
    expect(streams(h)).toEqual({ "phone/chat/room/thread/0": ["One.", "Two."] });
    const outer = [rootOf(h, "phone"), rootOf(h, "phone/chat")];
    const gone = [rootOf(h, "phone/chat/room"), rootOf(h, "phone/chat/room/thread")];
    expect([...outer, ...gone].every(Boolean)).toBe(true);
    await playTo(h, "Three.");
    expect(inPhone(h)).toEqual(TURNED);
    expect([rootOf(h, "phone"), rootOf(h, "phone/chat")]).toEqual(outer);
    expect(ui(h).findElementById(gone[0])).toBeUndefined();
    expect(ui(h).findElementById(gone[1])).toBeUndefined();
    expect(streams(h)).toEqual({});
    await playTo(h, "Five.");
    expect(inPhone(h)).toEqual(CHAIN.slice(1));
    expect(streams(h)).toEqual({ "phone/chat/room/thread/0": ["Five."] });
    expect([rootOf(h, "phone"), rootOf(h, "phone/chat")]).toEqual(outer);
  });

  test.each([
    ["Two.", CHAIN.slice(1), { "phone/chat/room/thread/0": ["One.", "Two."] }],
    ["Four.", TURNED, {}],
    ["Five.", CHAIN.slice(1), { "phone/chat/room/thread/0": ["Five."] }],
  ])("shows the same after a save on `%s` and in the stopped preview", async (text, keys, lines) => {
    const played = await start(NESTED);
    await playTo(played, text);
    expect(inPhone(played)).toEqual(keys);
    expect(streams(played)).toEqual(lines);
    const list = played.game.module.ui.state.layout;
    const loaded = await start(NESTED, played.game.saveHere()!.data);
    expect(shown(loaded)).toBe(text);
    expect(inPhone(loaded)).toEqual(keys);
    expect(streams(loaded)).toEqual(lines);
    expect(loaded.game.module.ui.state.layout).toEqual(list);
    const previewed = await preview(NESTED, text);
    expect(inPhone(previewed)).toEqual(keys);
    expect(streams(previewed)).toEqual(lines);
  });

  test.each([
    ["Two.", CHAIN.slice(1), { "phone/chat/room/thread/0": ["One.", "Two."] }],
    ["Four.", TURNED, {}],
    ["Six.", CHAIN.slice(1), { "phone/chat/room/thread/0": ["Five.", "Six."] }],
  ])("shows the same after the checkpoint on `%s` is loaded", async (text, keys, lines) => {
    const played = await start(NESTED);
    await playTo(played, text);
    const restored = await loadedCheckpoint(played, NESTED);
    expect(inPhone(restored)).toEqual(keys);
    expect(streams(restored)).toEqual(lines);
    expect(keys.map((key) => typeof rootOf(restored, key))).toEqual(keys.map(() => "string"));
  });

  test("a bare open shows the first layout of each list, and mounts nothing else", async () => {
    const h = await start(story(`
      MIA: One.
      [[open phone]] MIA: Two.
      [[open phone]] [[open phone to chat]] MIA: Three.
      [[close phone]] MIA: Four.
    `));
    await playTo(h, "One.");
    const from = h.messages.length;
    await playTo(h, "Two.");
    expect(inPhone(h)).toEqual(CHAIN.slice(1));
    expect(created(h, from).filter((name) => Object.keys(LISTS).concat(["thread", "people", "photos", "map"]).includes(name))).toEqual([
      "phone",
      "chat",
      "room",
      "thread",
    ]);
    const roots = CHAIN.slice(1).map((key) => rootOf(h, key));
    await playTo(h, "Three.");
    expect(CHAIN.slice(1).map((key) => rootOf(h, key))).toEqual(roots);
    expect(streams(h)).toEqual({ "phone/chat/room/thread/0": ["Two.", "Three."] });
    await playTo(h, "Four.");
    expect(inPhone(h)).toEqual([]);
    expect(streams(h)).toEqual({});
    expect(roots.map((id) => ui(h).findElementById(id))).toEqual(roots.map(() => undefined));
  });
});

const TWICE = story(`
  [[open desk]] MIA: One.
  MIA: Two.
  [[open tablet to card]] MIA: Three.
  MIA: Four.
  [[open tablet to notes]] MIA: Five.
  [[open tablet to card]] MIA: Six.
  [[clear card]] MIA: Seven.
  [[close desk]] MIA: Eight.
`);

const CARDS: [string, Record<string, string[]>][] = [
  ["Two.", { "desk/card/0": ["One.", "Two."] }],
  ["Four.", { "desk/card/0": ["One.", "Two.", "Three.", "Four."], "tablet/card/0": ["Three.", "Four."] }],
  ["Five.", { "desk/card/0": ["One.", "Two.", "Three.", "Four.", "Five."] }],
  [
    "Six.",
    { "desk/card/0": ["One.", "Two.", "Three.", "Four.", "Five.", "Six."], "tablet/card/0": ["Six."] },
  ],
  ["Seven.", { "desk/card/0": ["Seven."], "tablet/card/0": ["Seven."] }],
  ["Eight.", { "tablet/card/0": ["Seven.", "Eight."] }],
];

describe("one layout that shows in two places (I-3864)", () => {
  test("has an element, a scope and a stream in each place", async () => {
    const h = await start(TWICE);
    for (const [text, lines] of CARDS) {
      await playTo(h, text);
      expect(streams(h), text).toEqual(lines);
      expect(mounted(h).filter((key) => key.endsWith("/card")), text).toEqual(
        Object.keys(lines).map((key) => key.replace("/0", "")).sort(),
      );
    }
  });

  test("keeps one place's element and scope while the other place turns", async () => {
    const h = await start(TWICE);
    await playTo(h, "Four.");
    const mountedAt = (key: string) => ui(h)._mountedLayouts.get(key);
    const desk = mountedAt("desk/card");
    const tablet = mountedAt("tablet/card");
    expect(desk.element).not.toBe(tablet.element);
    expect(desk.scope).not.toBe(tablet.scope);
    expect(desk.scope.base).toMatch(/^layout:desk[/]card@/);
    expect(tablet.scope.base).toMatch(/^layout:tablet[/]card@/);
    await playTo(h, "Six.");
    expect(mountedAt("desk/card")).toBe(desk);
    expect(mountedAt("tablet/card").element).not.toBe(tablet.element);
  });

  test.each(CARDS)("is the same after a save on `%s`, and in the stopped preview", async (text, lines) => {
    const played = await start(TWICE);
    await playTo(played, text);
    const loaded = await start(TWICE, played.game.saveHere()!.data);
    expect(shown(loaded)).toBe(text);
    expect(streams(loaded)).toEqual(lines);
    expect(mounted(loaded)).toEqual(layoutsOf(mounted(played)));
    const previewed = await preview(TWICE, text);
    expect(streams(previewed)).toEqual(lines);
    expect(mounted(previewed)).toEqual(layoutsOf(mounted(played)));
  });

  test("is the same after a checkpoint is loaded", async () => {
    const played = await start(TWICE);
    await playTo(played, "Four.");
    const restored = await loadedCheckpoint(played, TWICE);
    expect(mounted(restored)).toEqual(["desk", "desk/card", "main", "tablet", "tablet/card"]);
    const [desk, tablet] = [rootOf(restored, "desk/card"), rootOf(restored, "tablet/card")];
    expect(desk && tablet && desk !== tablet).toBe(true);
    expect(streams(restored)).toEqual(streams(played));
  });
});
