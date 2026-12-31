import { describe, expect, test } from "vitest";
import type { StartingDisplayMode } from "../../src/game/core/types/StartingDisplayMode";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";
import { besideStage } from "./harness/besideStage";
import { drawnElements } from "./harness/drawnElements";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const INTERFACE = `layout menu {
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
`;

const SOURCE = `${INTERFACE}
scene start
  [[open hud]] One.
  [[open menu to pause]] Two.
  [[open menu to settings]] Three.
  [[close hud]] Four.
  Five.
end
`;

type Harness = ReturnType<typeof createHarness>;

const BOX: OpenLayout = { path: ["textbox", "action"], auto: true };

const LISTS: [string, OpenLayout[]][] = [
  ["One.", [{ path: ["hud"] }, BOX]],
  ["Two.", [{ path: ["hud"] }, BOX, { path: ["menu", "pause"] }]],
  ["Three.", [{ path: ["hud"] }, BOX, { path: ["menu", "settings"] }]],
  ["Four.", [BOX, { path: ["menu", "settings"] }]],
  ["Five.", [BOX, { path: ["menu", "settings"] }]],
];

const stored = (h: Harness): unknown[] => [...(h.game.module.ui.state.layout ?? [])];

const mounted = (h: Harness): string[] => besideStage([...(h.game.module.ui as any)._mountedLayouts.values()].map(({ name }) => name)).sort();

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

const shown = (h: Harness): string =>
  Object.values(((h.game as any)._shownBeatOnScreen?.text ?? {}) as Record<string, { text: string }[]>)
    .flat()
    .map((event) => event.text)
    .join("");

const start = async (source: string, resume?: string, mode?: StartingDisplayMode) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  const logged: unknown[][] = [];
  h.game.context.system.log = (...entry: unknown[]) => void logged.push(entry);
  h.game.context.system.previewing = undefined;
  if (resume !== undefined) {
    expect(h.game.loadToResume(resume)).toBe(true);
    await h.reconnect();
  }
  if (mode) {
    h.game.setStartingDisplayMode(mode);
  }
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return { h, logged };
};

const playTo = async (h: Harness, text: string) => {
  for (let i = 0; i < 20 && shown(h) !== text; i += 1) {
    await clickToContinue(h);
    await typed(h);
  }
  expect(shown(h)).toBe(text);
};

const playToMenu = async (h: Harness) => {
  for (let i = 0; i < 20 && !(h.game as any)._shownBeatOnScreen?.choices?.length; i += 1) {
    await clickToContinue(h);
    await typed(h);
  }
  expect((h.game as any)._shownBeatOnScreen?.choices).toHaveLength(2);
};

const preview = async (source: string, text: string) => {
  const line = lineOf(source, text);
  const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await h.game.preview(MAIN_URI, line);
  await flushMicrotasks(30);
  return h;
};

describe("the engine records each open layout by its path (I-3863)", () => {
  test("in play, after an open, an open inside another layout and a close", async () => {
    const { h, logged } = await start(SOURCE);
    for (const [text, list] of LISTS) {
      await playTo(h, text);
      expect(stored(h), text).toEqual(list);
    }
    expect(logged).toEqual([]);
  });

  test.each(LISTS)("in the stopped preview of the line `%s`", async (text, list) => {
    const h = await preview(SOURCE, text);
    expect(stored(h)).toEqual(list);
  });

  test("after stepping back to a line and forward again", async () => {
    const { h } = await start(SOURCE);
    await playTo(h, "Four.");
    for (const [text, list] of [LISTS[2]!, LISTS[1]!, LISTS[0]!]) {
      expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
      await flushMicrotasks(20);
      expect(shown(h)).toBe(text);
      expect(stored(h), text).toEqual(list);
    }
    for (const [text, list] of [LISTS[1]!, LISTS[2]!, LISTS[3]!]) {
      expect(await h.game.rollForward("beat")).toMatchObject({ moved: true });
      await flushMicrotasks(20);
      expect(shown(h)).toBe(text);
      expect(stored(h), text).toEqual(list);
    }
  });

  test.each(LISTS)("after a save on the line `%s` is loaded", async (text, list) => {
    const { h } = await start(SOURCE);
    await playTo(h, text);
    const save = h.game.saveHere()!;
    expect(JSON.parse(save.data).modules.ui.layout).toEqual(list);
    const { h: loaded, logged } = await start(SOURCE, save.data);
    expect(shown(loaded)).toBe(text);
    expect(stored(loaded)).toEqual(list);
    expect(mounted(loaded)).toEqual(mounted(h));
    expect(logged).toEqual([]);
  });

  test("after a checkpoint is loaded", async () => {
    const { h } = await start(SOURCE);
    await playTo(h, "Three.");
    const checkpoint = h.game.checkpointJson(h.game.newestCheckpoint())!;
    const list = JSON.parse(checkpoint).modules.ui.layout;
    expect(list).toEqual(LISTS[1]![1]);
    const restored = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, loadCheckpoint: checkpoint });
    await restored.ready;
    expect(stored(restored)).toEqual(list);
    expect(mounted(restored)).toEqual(["main", ...list.flatMap(({ path }: OpenLayout) => path)].sort());
  });
});

describe("a save that lists its open layouts by name (I-3863)", () => {
  const STORY = `override config.ui {
  layouts_initial = { "hud" }
}

${INTERFACE}
layout log {
  text "Log"
}

scene start
  [[open menu to pause]] [[open log]] One.
  [[close hud]] Two.
  Three.
  [[close textbox]] Four.
  Five.
  [[open menu to settings]] Six.
end
`;

  const STORY_OPENED = [{ name: "pause", screen: "menu" }, { name: "log" }];

  const WITH_BOX = [...STORY_OPENED, { name: "action", screen: "textbox", auto: true }];

  const byName = (data: string, layout: object[], screensClosed?: string[]): string => {
    const save = JSON.parse(data);
    Object.assign(save.modules.ui, { layout, ...(screensClosed ? { screensClosed } : {}) });
    return JSON.stringify(save);
  };

  const savedAt = async (text: string) => {
    const { h } = await start(STORY);
    await playTo(h, text);
    return h.game.saveHere()!.data;
  };

  test("loads with no error, with only the layouts that open by themselves, and plays on", async () => {
    const data = await savedAt("Three.");
    expect(JSON.parse(data).modules.ui.layout).toEqual([{ path: ["menu", "pause"] }, { path: ["log"] }, BOX]);
    const { h, logged } = await start(STORY, byName(data, WITH_BOX));
    expect(shown(h)).toBe("Three.");
    expect(stored(h)).toEqual([{ path: ["hud"] }, BOX]);
    expect(mounted(h)).toEqual(["action", "hud", "main", "textbox"]);
    await playTo(h, "Six.");
    expect(stored(h)).toEqual([{ path: ["hud"] }, BOX, { path: ["menu", "settings"] }]);
    expect(logged).toEqual([]);
  });

  test("loads with the text box open again when the story had closed it", async () => {
    const data = await savedAt("Five.");
    expect(JSON.parse(data).modules.ui.layout).toEqual([{ path: ["menu", "pause"] }, { path: ["log"] }, BOX]);
    const { h, logged } = await start(STORY, byName(data, STORY_OPENED, ["textbox"]));
    expect(shown(h)).toBe("Five.");
    expect(stored(h)).toEqual([{ path: ["hud"] }, BOX]);
    expect(mounted(h)).toEqual(["action", "hud", "main", "textbox"]);
    expect(logged).toEqual([]);
  });

  test("records no closed screen after `[[close textbox]]`, and loads a save that holds one", async () => {
    const source = `${INTERFACE}
layout note {
  content { text }
}

scene start
  [[open menu to pause]] [[open note]] One.
  [[close textbox]]
  @note: Two.
  [[open menu to settings]] Three.
end
`;
    const open = [{ path: ["menu", "pause"] }, { path: ["note"] }];
    const played = await start(source);
    await playTo(played.h, "One.");
    expect(stored(played.h)).toEqual([...open, BOX]);
    await playTo(played.h, "Two.");
    expect(stored(played.h)).toEqual(open);
    const save = JSON.parse(played.h.game.saveHere()!.data);
    expect(save.modules.ui.layout).toEqual(open);
    expect(save.modules.ui).not.toHaveProperty("screensClosed");
    save.modules.ui.screensClosed = ["textbox", "menu"];
    const { h, logged } = await start(source, JSON.stringify(save));
    expect(shown(h)).toBe("Two.");
    expect(stored(h)).toEqual(open);
    expect(mounted(h)).toEqual(mounted(played.h));
    await playTo(h, "Three.");
    expect(stored(h)).toEqual([{ path: ["menu", "settings"] }, { path: ["note"] }, BOX]);
    expect(logged).toEqual([]);
  });

  const QUESTION = `layout log {
  text "Log"
}

scene start
  [[open log]] MARA: Stay or go?
  choose
    + [Stay.]
      MARA: Stayed.
    + [Go.]
      MARA: Gone.
  end
end
`;

  const QUESTION_OPENED = [
    { name: "log" },
    { name: "dialogue", screen: "textbox", auto: true },
    { name: "choices", auto: true },
  ];

  const savedAtMenu = async () => {
    const { h } = await start(QUESTION);
    await playToMenu(h);
    const data = h.game.saveHere()!.data;
    expect(JSON.parse(data).modules.ui.layout).toEqual([
      { path: ["log"] },
      { path: ["textbox", "dialogue"], auto: true },
      { path: ["choices"], auto: true },
    ]);
    return { h, data };
  };

  test("loads at a choice with the question in its box, which the engine had opened by itself", async () => {
    const { h: played, data } = await savedAtMenu();
    const { h, logged } = await start(QUESTION, byName(data, QUESTION_OPENED));
    expect(stored(h)).toEqual([
      { path: ["textbox", "dialogue"], auto: true },
      { path: ["choices"], auto: true },
    ]);
    expect(mounted(h)).toEqual(["choices", "dialogue", "main", "textbox"]);
    expect(drawnElements(h)("dialogue")).toEqual(["Stay or go?"]);
    expect(drawnElements(h)("dialogue")).toEqual(drawnElements(played)("dialogue"));
    expect(drawnElements(h)("choice")).toEqual(drawnElements(played)("choice"));
    await pickFirst(h);
    expect(drawnElements(h)("dialogue")).toEqual(["Stayed."]);
    expect(stored(h)).toEqual([{ path: ["textbox", "dialogue"], auto: true }]);
    expect(logged).toEqual([]);
  });

  const inOldShape = (data: string): string => {
    const list: OpenLayout[] = JSON.parse(data).modules.ui.layout;
    expect(list.filter(({ path }) => !path)).toEqual([]);
    return byName(
      data,
      list.map(({ path, auto }) => ({
        name: path.at(-1),
        ...(path.length > 1 ? { screen: path[0] } : {}),
        ...(auto || path[0] === "textbox" ? { auto: true } : {}),
      })),
    );
  };

  const pickFirst = async (h: Harness) => {
    const ui = h.game.module.ui;
    const [first] = [...ui.findIds("choice 0"), ...(ui as any).findElements("pick").map(({ id }: { id: string }) => id)];
    expect(first).toBeDefined();
    h.emitEvent("click", first!, { button: 0 });
    await flushMicrotasks(20);
    await typed(h);
  };

  const onScreen = (h: Harness) => ({
    dialogue: drawnElements(h)("dialogue"),
    choice: drawnElements(h)("choice"),
    page: structuredClone(h.game.module.ui.page.entries),
  });

  const spoken = (h: Harness): string[] => [
    ...drawnElements(h)("dialogue"),
    ...h.game.module.ui.page.entries.map(({ text }) => (text ?? []).map((event) => event.text ?? "").join("")),
  ];

  const menuAfter = (initial: string, before: string) => `override config.ui {
  layouts_initial = { ${initial} }
}

layout hud {
  text "Score"
}

scene start
${before}  choose
    + [Stay.]
      MARA: Stayed.
      MARA: Still here.
    + [Go.]
      MARA: Gone.
  end
end
`;

  const HUD = { path: ["hud"] };
  const QUESTION_BOX = { path: ["textbox", "dialogue"], auto: true };
  const CHOICES = { path: ["choices"], auto: true };

  test.each<[string, string, StartingDisplayMode | undefined, unknown[], string[]]>([
    [
      "in a story that opens the text box itself",
      menuAfter(`"hud"`, "  [[open textbox]] MARA: Stay or go?\n"),
      undefined,
      [HUD, QUESTION_BOX, CHOICES],
      ["Stayed."],
    ],
    [
      "in a story that opens the text box itself and has shown no line in it",
      menuAfter("", "  [[open hud]]\n  [[open textbox]]\n"),
      undefined,
      [QUESTION_BOX, CHOICES],
      ["Stayed."],
    ],
    [
      "in a story that has shown no line yet",
      menuAfter(`"hud"`, ""),
      undefined,
      [HUD, CHOICES],
      ["Stayed."],
    ],
    [
      "in the text stream",
      menuAfter(`"textbox", "hud"`, "  MARA: Stay or go?\n"),
      "textstream",
      [{ path: ["textstream"] }, HUD],
      ["Stay or go?", "Stay.", "Stayed."],
    ],
  ])("loads at a choice %s", async (_, source, mode, list, afterPick) => {
    const { h: played } = await start(source, undefined, mode);
    await playToMenu(played);
    const data = played.game.saveHere()!.data;
    const { h: fresh } = await start(source, data, mode);
    const { h, logged } = await start(source, inOldShape(data), mode);
    expect(stored(h)).toEqual(list);
    expect(onScreen(h)).toEqual(onScreen(fresh));
    await pickFirst(fresh);
    await pickFirst(h);
    expect(spoken(h)).toEqual(afterPick);
    expect(onScreen(h)).toEqual(onScreen(fresh));
    expect(logged).toEqual([]);
  });

  test("loads and shows the next line when the list names no layout the engine had opened", async () => {
    const source = menuAfter("", "  [[open hud]]\n  [[open textbox]]\n");
    const { h: played } = await start(source);
    await playToMenu(played);
    const { h, logged } = await start(source, byName(played.game.saveHere()!.data, [{ name: "hud" }]));
    expect(stored(h)).toEqual([CHOICES]);
    await pickFirst(h);
    expect(drawnElements(h)("dialogue")).toEqual(["Stayed."]);
    expect(logged).toEqual([]);
  });

  test("loads as a checkpoint too, and the preview after it opens what opens by itself", async () => {
    const line = lineOf(STORY, "Three.");
    const route = createHarness(STORY, line, { connect: false, reactive: true, autoOpenAll: false });
    route.game.setStartFrom({ file: MAIN_URI, line });
    route.game.simulate();
    const h = createHarness(STORY, line, {
      reactive: true,
      autoOpenAll: false,
      loadCheckpoint: byName(route.game.save(), WITH_BOX),
    });
    await h.ready;
    expect(stored(h)).toEqual([{ path: ["hud"] }, BOX]);
    expect(mounted(h)).toEqual(["action", "hud", "main", "textbox"]);
    await h.game.preview(MAIN_URI, line);
    await flushMicrotasks(30);
    expect(stored(h)).toEqual([{ path: ["hud"] }, BOX]);
    expect(mounted(h)).toEqual(["action", "hud", "main", "textbox"]);
  });
});
