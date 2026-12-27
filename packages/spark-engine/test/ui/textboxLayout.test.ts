import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { initialLayouts } from "../../src/game/core/classes/presenters/textLayouts";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
  MAIN_URI,
  type UIHarness,
} from "./harness/uiTestHarness";
import { typed } from "./harness/reactiveDrivers";
import { choiceTexts } from "@impower/sparkdown/test/vmReads";

const UNSHOWN = "No open layout shows this text. Open textbox or textstream.";

const NO_INITIAL_LAYOUTS = `define config.ui {
  layouts_initial = { }
}
`;

const OWN_MAIN = `define character.HERO {
  name = "HERO"
}

layout main {
  textbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    dialogue #clear {
      text
    }
  }
}
`;

function shown(h: UIHarness, target: string): string {
  const writes = flattenMessages(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params?.target === target,
  );
  const last: any = writes.at(-1);
  return (last?.params?.instructions ?? [])
    .map((e: any) => e.text ?? "")
    .join("");
}

function wire(messages: any[]): any[] {
  return messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );
}

function displayOf(h: UIHarness, id: string): string | null | undefined {
  let display: string | null | undefined;
  for (const m of wire(h.messages)) {
    const params = m?.params;
    const style =
      m?.method === "ui/create" && params?.element === id
        ? params.style
        : m?.method === "ui/update" && params?.element === id
          ? params.style
          : undefined;
    if (style && "display" in style) {
      display = style.display;
    }
  }
  return display;
}

function unshownReports(h: UIHarness): any[] {
  return h.messages
    .filter(
      (m: any) =>
        m?.method === "game/runtimeError" && m.params?.message === UNSHOWN,
    )
    .map((m: any) => m.params);
}

function lineOf(source: string, text: string): number {
  return source.split("\n").findIndex((l) => l.includes(text));
}

function mounted(h: UIHarness): string[] {
  return [...(h.game.module.ui as any)._mountedLayouts.values()].map(({ name }) => name);
}

async function previewAt(source: string, line: number, loadCheckpoint?: string) {
  const h = createHarness(source, line, {
    reactive: true,
    autoOpenAll: false,
    loadCheckpoint,
    connect: false,
  });
  if (!loadCheckpoint) {
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
  }
  await h.reconnect();
  await flushMicrotasks(10);
  if (!loadCheckpoint) {
    await h.preview(line);
    await flushMicrotasks(100);
  }
  const unshown = () => unshownReports(h).length;
  return { h, unshown };
}

async function playLive(h: UIHarness, settle?: () => Promise<void>) {
  h.jumpToFlow("start");
  let beat = h.nextBeat();
  while (beat) {
    const coordinator = new Coordinator(h.game, beat);
    for (let i = 0; i < 5; i += 1) {
      await (settle ? settle() : flushMicrotasks(5));
      coordinator.onUpdate({ deltaMS: 0 } as Clock);
    }
    beat = h.nextBeat();
  }
}

const playing = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function displayLive(h: UIHarness, beat: any) {
  const coordinator = new Coordinator(h.game, beat);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
}

const FONTS = [
  {
    uri: "inmemory:///fancy.ttf",
    type: "font",
    name: "Fancy",
    ext: "ttf",
    src: "/file:/proj/fancy.ttf?v=1",
  } as any,
];

const FANCY_TEXTBOX = `define style.textbox {
  font_family = "Fancy"
}
`;

const FANCY_CHOICES = `define style.choices {
  font_family = "Fancy"
}
`;

const BOX_FIRST = `define config.ui {
  layouts_initial = { "textbox" }
}
`;

const OWN_SCREEN = `screen page {
  frame { slot }
}

replace layout action in page {
  action #clear {
    text
  }
}
`;

describe("the textbox layout and ui.layouts_initial", () => {
  test("an [[open textbox]] in a played beat shows that beat's own line", async () => {
    const h = createHarness(
      `define character.HERO {
  name = "HERO"
}

scene start
  HERO:
    [[open textbox]]
    Shown.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    new Coordinator(h.game, {
      end: 0,
      text: { action: [{ text: "Hidden." }] },
      layout: { textbox: [{ control: "close", name: "textbox" }] },
    } as any);
    await flushMicrotasks(30);
    expect(h.game.module.ui.findIds("dialogue")).toEqual([]);
    h.jumpToFlow("start");
    h.reset();
    const beat = h.nextBeat();
    expect(beat?.layout?.["textbox"]?.[0]?.control).toBe("open");
    const coordinator = new Coordinator(h.game, beat!);
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(10);
      (coordinator as any)._onTick?.(100);
    }
    await flushMicrotasks(20);
    expect(h.game.module.ui.findIds("dialogue")).toHaveLength(1);
    expect(
      flattenMessages(
        h.messages.flatMap((m: any) =>
          (m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m],
        ),
      )
        .filter(
          (m: any) =>
            m.method === "ui/write-text" && m.params.target === "dialogue",
        )
        .map((m: any) => m.params.instructions.map((e: any) => e.text).join("")),
    ).toContain("Shown.");
  });

  test("a line shown while the textbox layout's font loads appears when it mounts", async () => {
    const h = createHarness(`${FANCY_TEXTBOX}\nscene start\n  First line.\nend\n`, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAssets: true,
      assets: FONTS,
    });
    const release = async () => {
      h.releaseAssets();
      await flushMicrotasks(20);
    };
    await release();
    await h.ready;
    await playLive(h, release);
    expect(mounted(h)).toEqual(["main", "textbox", "action"]);
    expect(shown(h, "action")).toBe("First line.");
  });

  test.each([
    ["with a font to load", FONTS],
    ["with no font to load", []],
  ])("a line shown while the textbox layout mounts shows no choice slots, %s", async (_name, assets) => {
    const h = createHarness(`${FANCY_TEXTBOX}\nscene start\n  First line.\nend\n`, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAssets: true,
      assets,
    });
    const release = async () => {
      h.releaseAssets();
      await flushMicrotasks(20);
    };
    await release();
    await h.ready;
    await playLive(h, release);
    expect(mounted(h)).toEqual(["main", "textbox", "action"]);
    expect(shown(h, "action")).toBe("First line.");
    expect(h.game.module.ui.findIds("choice")).toEqual([]);
  });

  test.each([
    ["with a font to load", FONTS],
    ["with no font to load", []],
  ])("a menu shown while the choices layout mounts leaves its empty choice slots hidden, %s", async (_name, assets) => {
    const h = createHarness(
      `${FANCY_CHOICES}\nscene start\n  choose\n    + [Only.]\n      Done.\n  end\nend\n`,
      0,
      { reactive: true, autoOpenAll: false, holdAssets: true, assets },
    );
    const release = async () => {
      h.releaseAssets();
      await flushMicrotasks(20);
    };
    await release();
    await h.ready;
    h.jumpToFlow("start");
    const coordinator = new Coordinator(h.game, h.nextBeat()!);
    for (let i = 0; i < 5; i += 1) {
      await release();
      coordinator.onUpdate({ deltaMS: 0 } as Clock);
    }
    expect(mounted(h)).toEqual(["main", "choices"]);
    const slots = h.game.module.ui.findIds("choice");
    expect(slots).toHaveLength(6);
    expect(displayOf(h, slots[0]!)).not.toBe("none");
    expect(slots.slice(1).map((id) => displayOf(h, id))).toEqual(Array(5).fill("none"));
  });

  test("previewing a line while the textbox layout's font loads shows no choice slots", async () => {
    const source = `${FANCY_TEXTBOX}\nscene start\n  First line.\nend\n`;
    const line = lineOf(source, "First line.");
    const h = createHarness(source, line, {
      reactive: true,
      autoOpenAll: false,
      holdAssets: true,
      assets: FONTS,
      connect: false,
    });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    const connecting = h.reconnect();
    for (let i = 0; i < 5; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    await connecting;
    const previewing = h.preview(line);
    for (let i = 0; i < 5; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    await previewing;
    expect(mounted(h)).toEqual(["main", "textbox", "action"]);
    expect(shown(h, "action")).toBe("First line.");
    expect(h.game.module.ui.findIds("choice")).toEqual([]);
  });

  test.each([
    ["with a font to load", FONTS],
    ["with no font to load", []],
  ])("restoring a save with the choices layout open leaves its empty choice slots hidden, %s", async (_name, assets) => {
    const source = `${FANCY_CHOICES}\nscene start\n  choose\n    + [Only.]\n      Done.\n  end\nend\n`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      assets,
      beforeConnect: playing,
    });
    await h.ready;
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat()!);
    expect(mounted(h)).toEqual(["main", "choices"]);
    const shownSlots = h.game.module.ui.findIds("choice");
    expect(displayOf(h, shownSlots[0]!)).not.toBe("none");
    expect(shownSlots.slice(1).map((id) => displayOf(h, id))).toEqual(Array(5).fill("none"));
    const restored = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      assets,
      beforeConnect: playing,
      loadCheckpoint: h.game.save(),
    });
    await restored.ready;
    await flushMicrotasks(150);
    expect(mounted(restored)).toEqual(["main", "choices"]);
    const slots = restored.game.module.ui.findIds("choice");
    expect(slots).toHaveLength(6);
    expect(slots.slice(1).map((id) => displayOf(restored, id))).toEqual(Array(5).fill("none"));
  });

  const SHARED_TARGETS = `define image.red {
  src = "https://example.com/red.png"
}

layout main {
  action #clear {
    text
  }
  portrait #clear {
    image
  }
}

layout panel {
  action #clear {
    text
  }
  portrait #clear {
    image
  }
}

scene start
  Hello.
end
`;

  test.each([
    [
      "a written line",
      "action",
      { text: { action: [{ text: "Still visible." }] } },
    ],
    [
      "a shown picture",
      "portrait",
      {
        text: { action: [{ text: "Portrait is visible." }] },
        image: { portrait: [{ control: "show", assets: ["red"] }] },
      },
    ],
  ])("opening a second layout that shares a target leaves %s showing", async (_name, target, content) => {
    const h = createHarness(SHARED_TARGETS, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: playing,
    });
    await h.ready;
    const [id] = h.game.module.ui.findIds(target);
    expect(id).toBeTruthy();
    h.reset();
    await displayLive(h, {
      end: 0,
      ...content,
      layout: { panel: [{ control: "open", name: "panel" }] },
    });
    expect(h.game.module.ui.findIds(target)).toHaveLength(2);
    expect(displayOf(h, id!)).toBe(null);
  });

  test("a choice shown while the textbox layout's font loads can be picked once it mounts", async () => {
    const h = createHarness(
      `${FANCY_TEXTBOX}\nscene start\n  choose\n    + Stay\n      Stayed.\n    + Go\n      Gone.\n  end\nend\n`,
      0,
      { reactive: true, autoOpenAll: false, holdAssets: true, assets: FONTS },
    );
    const release = async () => {
      h.releaseAssets();
      await flushMicrotasks(20);
    };
    await release();
    await h.ready;
    await playLive(h, release);
    expect(mounted(h)).toEqual(["main", "choices"]);
    expect(h.observedElementIds().length).toBeGreaterThanOrEqual(2);
  });

  test.each([
    [
      "switching from the textbox to another text layout",
      { end: 0, text: { action: [{ text: "First." }] } },
      {
        textbox: [{ control: "close", name: "textbox" }],
        panel: [{ control: "open", name: "panel" }],
      },
    ],
    [
      "closing and reopening the textbox",
      { end: 0, layout: { textbox: [{ control: "close", name: "textbox" }] } },
      {
        textbox: [
          { control: "close", name: "textbox" },
          { control: "open", name: "textbox" },
        ],
      },
    ],
  ])("%s delivers the beat's line to the mounted element", async (_name, first, layout) => {
    const h = createHarness(
      `layout panel {
  action #clear {
    text
  }
}

scene start
  Hello.
end
`,
      0,
      { reactive: true, autoOpenAll: false, beforeConnect: playing },
    );
    await h.ready;
    await displayLive(h, first);
    h.reset();
    await displayLive(h, {
      end: 0,
      text: { action: [{ text: "Shown." }] },
      layout,
    });
    const ids = h.game.module.ui.findIds("action");
    expect(ids).toHaveLength(1);
    const written = flattenMessages(
      h.messages.flatMap((m: any) =>
        (m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m],
      ),
    ).filter(
      (m: any) =>
        m.method === "ui/write-text" &&
        m.params.instructions?.some((e: any) => e.text === "Shown."),
    );
    expect(written.some((m: any) => m.params.elements?.includes(ids[0]))).toBe(
      true,
    );
  });

  test("replacing one of two elements with a target's name delivers the line to the replacement", async () => {
    const h = createHarness(
      `layout main {
  action #clear {
    text
  }
}

scene start
  Hello.
end
`,
      0,
      { reactive: true, autoOpenAll: false, beforeConnect: playing },
    );
    await h.ready;
    const ui = h.game.module.ui;
    await displayLive(h, {
      end: 0,
      layout: { action: [{ control: "open", name: "action" }] },
    });
    expect(ui.findIds("action")).toHaveLength(2);
    h.reset();
    await displayLive(h, {
      end: 0,
      text: { action: [{ text: "After replacement." }] },
      layout: {
        action: [
          { control: "close", name: "action" },
          { control: "open", name: "action" },
        ],
      },
    });
    const ids = ui.findIds("action");
    expect(ids).toHaveLength(2);
    const written = flattenMessages(
      h.messages.flatMap((m: any) =>
        (m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m],
      ),
    )
      .filter(
        (m: any) =>
          m.method === "ui/write-text" &&
          m.params.instructions?.some(
            (e: any) => e.text === "After replacement.",
          ),
      )
      .flatMap((m: any) => m.params.elements ?? []);
    for (const id of ids) {
      expect(written).toContain(id);
    }
  });

  test("a font cancelled by a close does not hold back the opened layout's line", async () => {
    const h = createHarness(
      `${FANCY_TEXTBOX}
${BOX_FIRST}
layout panel {
  action #clear {
    text
  }
}

scene start
  Hello.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        holdAssets: true,
        assets: FONTS,
        beforeConnect: playing,
      },
    );
    await h.ready;
    await displayLive(h, {
      end: 0,
      text: { action: [{ text: "Panel is ready." }] },
      layout: {
        textbox: [{ control: "close", name: "textbox" }],
        panel: [{ control: "open", name: "panel" }],
      },
    });
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(mounted(h)).toEqual(["main", "panel"]);
    const ids = h.game.module.ui.findIds("action");
    expect(ids).toHaveLength(1);
    const written = flattenMessages(
      h.messages.flatMap((m: any) =>
        (m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m],
      ),
    )
      .filter(
        (m: any) =>
          m.method === "ui/write-text" &&
          m.params.instructions?.some((e: any) => e.text === "Panel is ready."),
      )
      .flatMap((m: any) => m.params.elements ?? []);
    expect(written).toContain(ids[0]);
  });

  test("redelivery does not record an untouched target's line a second time", async () => {
    const h = createHarness(
      `layout main {
  banner {
    text "Score: "
  }
}

scene start
  Hello.
end
`,
      0,
      { reactive: true, autoOpenAll: false, beforeConnect: playing },
    );
    await h.ready;
    await displayLive(h, { end: 0, text: { action: [{ text: "First." }] } });
    await displayLive(h, {
      end: 0,
      text: { action: [{ text: "Second." }], banner: [{ text: "1" }] },
      layout: {
        textbox: [
          { control: "close", name: "textbox" },
          { control: "open", name: "textbox" },
        ],
      },
    });
    const state = (h.game.module.ui as any)._state.text;
    expect(state.banner).toEqual([{ text: "1" }]);
    expect(state.action).toEqual([{ text: "Second." }]);
  });

  test("a close cancels an initial textbox still waiting for its font", async () => {
    const h = createHarness(
      `${FANCY_TEXTBOX}
${BOX_FIRST}
layout panel {
  label {
    text "Menu"
  }
}

scene start
  [[close textbox]] [[open panel]]
  Unseen.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        holdAssets: true,
        assets: FONTS,
        beforeConnect: playing,
      },
    );
    await h.ready;
    h.jumpToFlow("start");
    const coordinator = new Coordinator(h.game, h.nextBeat()!);
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    h.releaseAssets();
    await flushMicrotasks(100);
    expect(mounted(h)).toEqual(["main", "panel"]);
  });

  test("an observation cancelled while the layout waits for its font never fires", async () => {
    const h = createHarness(
      `${FANCY_CHOICES}
scene start
  Hello.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        holdAssets: true,
        assets: FONTS,
        beforeConnect: playing,
      },
    );
    await h.ready;
    const ui = h.game.module.ui;
    const opening = ui.applyLayoutInstructions(
      [{ control: "open", name: "choices" }],
      true,
    );
    await flushMicrotasks(20);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    let calls = 0;
    ui.observe("click", "choice 0", () => {
      calls += 1;
    });
    ui.unobserve("click", "choice 0");
    h.releaseAssets();
    await opening;
    await flushMicrotasks(40);
    const ids = ui.findIds("choice 0");
    expect(ids).toHaveLength(1);
    h.emitEvent("click", ids[0]!, { button: 0 });
    await flushMicrotasks(20);
    expect(calls).toBe(0);
  });

  test("an open inside a screen that closes the only text layout sends the next line to the textbox", async () => {
    const h = createHarness(
      `define config.ui {
  layouts_initial = { "menu" }
}

layout menu {
  slot { letter | panel }
}

layout letter {
  action #clear {
    text
  }
}

layout panel {
  label {
    text "Menu"
  }
}

scene start
  Hello.
end
`,
      0,
      { reactive: true, autoOpenAll: false },
    );
    await h.ready;
    new Coordinator(h.game, {
      end: 0,
      text: { action: [{ text: "First." }] },
    } as any);
    await flushMicrotasks(20);
    expect(h.game.module.ui.findIds("action")).toHaveLength(1);
    new Coordinator(h.game, {
      end: 0,
      text: { action: [{ text: "Second." }] },
      layout: { panel: [{ control: "open", name: "menu", to: ["panel"] }] },
    } as any);
    await flushMicrotasks(30);
    expect(mounted(h).sort()).toEqual(["action", "main", "menu", "panel", "textbox"]);
    expect(shown(h, "action")).toBe("Second.");
    expect(unshownReports(h)).toEqual([]);
  });

  test("playing past a [[close]] of the project's own screen reports the unshown text to the play log once, as a warning at its line", async () => {
    const source = `${OWN_SCREEN}
scene start
  First on the page.
  [[close page]] A beat after the page closed.
  Another beat with no page.
  The end.
end
`;
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    h.game.start();
    for (let beat = 0; beat < 4; beat += 1) {
      for (let i = 0; i < 10; i += 1) {
        await flushMicrotasks(5);
        h.game.update({ deltaMS: 100, elapsedMS: i * 100 } as never);
      }
      h.game.clickedToContinue();
    }
    expect(h.game.state).toBe("running");
    const reports = unshownReports(h);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      type: 2,
      state: "running",
      location: {
        uri: MAIN_URI,
        range: { start: { line: lineOf(source, "A beat after") } },
      },
    });
  });

  test("with the default layouts_initial a dialogue line shows in the textbox layout", async () => {
    const { h, unshown } = await previewAt(
      `scene start\n  Hello there.\nend\n`,
      1,
    );
    expect(mounted(h)).toEqual(["main", "textbox", "action"]);
    expect(shown(h, "action")).toBe("Hello there.");
    expect(unshown()).toBe(0);
  });

  test("with layouts_initial = { } each line opens the textbox by itself", async () => {
    const { h, unshown } = await previewAt(
      `${NO_INITIAL_LAYOUTS}\nscene start\n  First line.\n  Second line.\nend\n`,
      6,
    );
    expect(mounted(h)).toEqual(["main", "textbox", "action"]);
    expect(shown(h, "action")).toBe("Second line.");
    expect(h.game.module.ui.state.layout).toEqual([{ path: ["textbox", "action"], auto: true }]);
    expect(unshown()).toBe(0);
  });

  test("the line after [[close textbox]] opens it again by itself, and [[open textbox]] makes it the story's", async () => {
    const source = `scene start
  First.
  [[close textbox]]
  Again.
  [[open textbox]]
  Shown.
end
`;
    const again = await previewAt(source, 3);
    expect(mounted(again.h)).toEqual(["main", "textbox", "action"]);
    expect(shown(again.h, "action")).toBe("Again.");
    expect(again.h.game.module.ui.state.layout).toEqual([{ path: ["textbox", "action"], auto: true }]);
    expect(again.unshown()).toBe(0);

    const reopened = await previewAt(source, 5);
    expect(mounted(reopened.h)).toEqual(["main", "textbox", "action"]);
    expect(shown(reopened.h, "action")).toBe("Shown.");
    expect(reopened.h.game.module.ui.state.layout).toEqual([{ path: ["textbox", "action"] }]);
  });

  test("a project's own layout main holding the dialogue elements shows dialogue and opens main only", async () => {
    const source = `${OWN_MAIN}\nscene start\n  HERO: Hi there.\nend\n`;
    const { h, unshown } = await previewAt(
      source,
      lineOf(source, "Hi there."),
    );
    expect(initialLayouts(h.game)).toEqual(["main"]);
    expect(mounted(h)).toEqual(["main"]);
    expect(shown(h, "speakername")).toBe("HERO");
    expect(shown(h, "dialogue")).toBe("Hi there.");
    expect(unshown()).toBe(0);
  });

  test("the default project opens main alone at the start", async () => {
    const { h } = await previewAt(`scene start\n  Hello.\nend\n`, 1);
    expect(initialLayouts(h.game)).toEqual(["main"]);
  });

  test("an overlay in layouts_initial opens beside textbox even when it holds a text element", async () => {
    const source = `define config.ui {
  layouts_initial = { "inventory" }
}

layout inventory {
  title {
    text "Inventory"
  }
}

scene start
  Hello.
end
`;
    const { h } = await previewAt(source, lineOf(source, "Hello."));
    expect(initialLayouts(h.game)).toEqual(["main", "inventory"]);
    expect(mounted(h)).toEqual(["main", "inventory", "textbox", "action"]);
  });

  test("an overlay in layouts_initial opens beside a project's own main, and no built-in box opens", async () => {
    const source = `define config.ui {
  layouts_initial = { "inventory" }
}

${OWN_MAIN}
layout inventory {
  title {
    text "Inventory"
  }
}

scene start
  HERO: Hello.
end
`;
    const { h } = await previewAt(source, lineOf(source, "HERO: Hello."));
    expect(initialLayouts(h.game)).toEqual(["main", "inventory"]);
    expect(mounted(h)).toEqual(["main", "inventory"]);
    expect(shown(h, "dialogue")).toBe("Hello.");
  });

  test("an explicit [[open textbox to dialogue]] still opens the built-in box beside a project's own main", async () => {
    const source = `${OWN_MAIN}\nscene start\n  HERO: Hi.\n  [[open textbox to dialogue]]\n  HERO: Again.\nend\n`;
    const { h } = await previewAt(source, lineOf(source, "Again."));
    expect(mounted(h)).toEqual(["main", "textbox", "dialogue"]);
  });

  test("restoring a checkpoint taken where the line after [[close textbox]] opened it again keeps it open by itself", async () => {
    const source = `scene start
  First.
  [[close textbox]]
  Again.
  Still there.
end
`;
    const before = await previewAt(source, 3);
    expect(mounted(before.h)).toEqual(["main", "textbox", "action"]);
    const json = before.h.game.checkpointJson(
      before.h.game.newestCheckpoint(),
    );
    expect(json).toBeTruthy();

    const restored = await previewAt(source, 3, json!);
    expect(restored.h.game.module.ui.initialLayoutsOpened).toBe(true);
    expect(restored.h.game.module.ui.state.layout).toEqual([{ path: ["textbox", "action"], auto: true }]);
    expect(mounted(restored.h)).toEqual(["main", "textbox", "action"]);
    restored.h.game.context.system.previewing = undefined;
    restored.h.game.start();
    await flushMicrotasks(20);
    await typed(restored.h);
    expect(mounted(restored.h)).toEqual(["main", "textbox", "action"]);
    expect(shown(restored.h, "action")).toBe("Still there.");
  });

  test("with the project's own screen closed over its text a beat's image cue and layout directives still apply", async () => {
    const source = `define image.BG {
  src = "https://example.com/bg.png"
}

${OWN_SCREEN}
layout hud {
  stats {
    text "HP"
  }
}

scene start
  First.
  [[close page]]
  [[show backdrop BG]]
  [[open hud]]
  Unseen.
end
`;
    const { h, unshown } = await previewAt(source, lineOf(source, "Unseen."));
    expect(mounted(h)).toEqual(["main", "hud"]);
    expect((h.game.module.ui as any)._state.image?.backdrop).toBeTruthy();
    expect(shown(h, "action")).toBe("");
    expect(unshown()).toBe(1);
  });

  test("a menu with no line before it opens choices and no textbox", async () => {
    const source = `${NO_INITIAL_LAYOUTS}\nscene start\n  choose\n    * [Stay.]\n      Stayed.\n    * [Leave.]\n      Left.\n  end\nend\n`;
    const { h, unshown } = await previewAt(source, 5);
    expect(choiceTexts(h.game.vm)).toEqual([
      "Stay.",
      "Leave.",
    ]);
    expect(mounted(h)).toEqual(["main", "choices"]);
    expect(h.game.module.ui.findIds("choice 1")).toHaveLength(1);
    expect(unshown()).toBe(0);
  });

  test("a choice with no layout that can show it waits for a pick and the play log says so", async () => {
    const source = `screen page {
  frame { slot }
}

replace layout choices in page {
  choices {
    choice.0 #clear { text }
    choice.1 #clear { text }
  }
}

scene start
  [[close page]]
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      Left.
  end
end
`;
    const { h, unshown } = await previewAt(source, lineOf(source, "  choose"));
    expect(choiceTexts(h.game.vm)).toEqual([
      "Stay.",
      "Leave.",
    ]);
    expect(h.game.module.ui.findIds("choice")).toEqual([]);
    expect(unshown()).toBe(1);
  });
});
