import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { presenceLooks } from "../../src/game/core/utils/presenceStyleBlocks";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const STORY = `define character.RAFFLES {
  name = "Raffles"
}

define character.BUNNY {
  name = "Bunny"
}

scene start
  [[open chat]]
  RAFFLES: slight problem
  RAFFLES: the doors are locked and the lights are out
  The lights flicker.
  RAFFLES: any ideas
  BUNNY [send]: Anything you can do about it? >
  RAFFLES: maybe
end
`;

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? beat?.text?.["action"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const entryIds = (h: Harness): string[] =>
  wire(h.messages)
    .filter(
      (m: any) =>
        m?.method === "ui/create" && /^template (message|note)$/.test(m.params?.name ?? ""),
    )
    .map((m: any) => m.params.element);

const markOf = (h: Harness, id: string, attribute: string): unknown =>
  wire(h.messages)
    .filter(
      (m: any) =>
        (m?.method === "ui/create" || m?.method === "ui/update") &&
        m.params?.element === id &&
        m.params.attributes &&
        attribute in m.params.attributes,
    )
    .at(-1)?.params.attributes[attribute] ?? null;

const typingEntries = (h: Harness) => entryIds(h).filter((id) => markOf(h, id, "data-typing") === "");

async function until(h: Harness, done: () => boolean, what: string, limit = 20000, step = 10) {
  for (let elapsed = 0; elapsed < limit && !done(); elapsed += step) {
    await tick(h, step);
  }
  expect(done(), what).toBe(true);
}

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  return h;
}

describe("arrival and leave looks count in the layout whose styles hold them (I-3293)", () => {
  const SOURCE = `layout tile {
  box.panel {
    content #kind=dialogue { text }
  }
}

layout phone {
  stream.thread {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> bubble) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  [[open tile]]
  Hello.
end
`;

  test("a layout counts the looks of the styles its elements are named for, and no other layout's", async () => {
    const h = createHarness(SOURCE, 0, { autoOpenAll: false });
    await h.ready;
    const sparkle = h.game.program?.sparkle;
    const styles = h.game.context["style"] as Record<string, unknown>;
    expect(presenceLooks(sparkle, styles, { layout: "phone" })).toMatchObject({ show: true, hide: true });
    expect(presenceLooks(sparkle, styles, { layout: "tile" })).toMatchObject({ show: false, hide: false });
  });

  test("the built-in chat's looks count in the chat and in no built-in layout beside it", async () => {
    const h = createHarness(SOURCE, 0, { autoOpenAll: false });
    await h.ready;
    const sparkle = h.game.program?.sparkle;
    const styles = h.game.context["style"] as Record<string, unknown>;
    expect(presenceLooks(sparkle, styles, { layout: "chat" })).toMatchObject({ show: true, hide: true });
    for (const layout of ["dialogue", "action", "exchange", "choices", "main"]) {
      expect(presenceLooks(sparkle, styles, { layout }), layout).toMatchObject({ show: false, hide: false });
    }
  });

  test("an element takes its layout's looks: none in `tile`, `bubble`'s in `phone`", async () => {
    const h = createHarness(SOURCE, 0, { autoOpenAll: false });
    await h.ready;
    const ui = h.game.module.ui as any;
    ui.constructLayoutsFromAst("tile", "phone");
    const panel = ui.searchForAll(ui._root, "panel")[0];
    const thread = ui.searchForAll(ui._root, "thread")[0];
    expect(panel, "tile's panel is mounted").toBeDefined();
    expect(thread, "phone's thread is mounted").toBeDefined();
    expect(ui.timeline.styled("show", [panel])).toBe(false);
    expect(ui.timeline.styled("hide", [panel])).toBe(false);
    expect(ui.timeline.styled("show", [thread])).toBe(true);
    expect(ui.timeline.styled("hide", [thread])).toBe(true);
  });

  test("a line moves layouts only when an open layout's styles name `layout` in a transition, so the built-in chat's do not count while it is closed", async () => {
    const h = createHarness(
      `layout tile {
  box.panel {
    content #kind=dialogue { text }
  }
}

layout phone {
  stream.thread {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> bubble) {
    transition = "layout 0.3s"
  }
}

scene start
  [[open tile]]
  Hello.
end
`,
      0,
      { autoOpenAll: false },
    );
    await h.ready;
    const ui = h.game.module.ui as any;
    ui.constructLayoutsFromAst("tile");
    expect(ui.timeline.transitionsLayout()).toBe(false);
    ui.constructLayoutsFromAst("chat");
    expect(ui.timeline.transitionsLayout()).toBe(true);
  });
});

describe("the entry states the built-in chat uses (I-3293)", () => {
  test("an entry is @typing from its line's start until the line has typed", async () => {
    const h = await play(STORY);
    await until(h, () => typingEntries(h).length > 0, "the first message types");
    expect(typingEntries(h)).toEqual([entryIds(h)[0]]);
    await until(h, () => typingEntries(h).length === 0, "the first message finishes typing");
    expect(shown(h)).toBe("slight problem");
    expect(coordinator(h)?._finishedExecution).toBe(true);
    await until(
      h,
      () => shown(h) === "the doors are locked and the lights are out" && typingEntries(h).length > 0,
      "the second message types",
    );
    expect(typingEntries(h)).toEqual([entryIds(h)[1]]);
    await until(h, () => typingEntries(h).length === 0, "the second message finishes typing");
    expect(coordinator(h)?._finishedExecution).toBe(true);
  });

  test("a click during a line's typing ends its @typing", async () => {
    const h = await play(STORY);
    await until(
      h,
      () => shown(h) === "the doors are locked and the lights are out" && typingEntries(h).length > 0,
      "the second message types",
    );
    expect(coordinator(h)?._finishedExecution).toBeFalsy();
    await press(h);
    expect(typingEntries(h)).toEqual([]);
  });

  test("a typing entry the streams have forgotten gets no @typing update when its line ends", async () => {
    const h = await play(STORY);
    await until(h, () => typingEntries(h).length > 0, "the first message types");
    const ui = h.game.module.ui as any;
    ui.composer.flush();
    const before = h.messages.length;
    ui.streams.forget();
    ui.streams.typed();
    ui.composer.flush();
    const typingWrites = wire(h.messages.slice(before)).filter(
      (m: any) => m?.params?.attributes && "data-typing" in m.params.attributes,
    );
    expect(typingWrites).toEqual([]);
  });

  test("a typing entry whose elements are rebuilt is marked @typing again", async () => {
    const h = await play(STORY);
    await until(h, () => typingEntries(h).length > 0, "the first message types");
    const [id] = typingEntries(h);
    const ui = h.game.module.ui as any;
    const mount = [...ui.streams._mounted.values()].flat()[0];
    ui.composer.flush();
    const before = h.messages.length;
    const rebuilt = (el: unknown) => el !== mount.element;
    ui.streams.remounted(rebuilt, rebuilt, () => true);
    ui.composer.flush();
    const marks = wire(h.messages.slice(before)).filter(
      (m: any) => m?.params?.element === id && m.params.attributes && "data-typing" in m.params.attributes,
    );
    expect(marks.map((m: any) => m.params.attributes["data-typing"])).toEqual([""]);
  });

  test("an entry is @speaker_repeated only when the entry just before it has the same speaker", async () => {
    const h = await play(STORY);
    await until(h, () => entryIds(h).length === 5, "five entries");
    expect(entryIds(h).map((id) => markOf(h, id, "data-speaker-repeated") === "")).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });
});
