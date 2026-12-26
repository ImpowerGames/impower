import { describe, expect, test, vi } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const fades = (...names: string[]) =>
  names
    .map(
      (name) => `define style.${name} {
  opacity = 1
  transition = "opacity 0.3s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`,
    )
    .join("\n");

const BOX = `define config.ui {
  layouts_initial = { "speech" }
}

define style.frame {
  transition = "layout 0.2s"
}

${fades("speech", "narration")}

screen talkbox {
  frame {
    slot
  }
}

layout speech in talkbox {
  said #clear { text }
}

layout narration in talkbox {
  told #clear { text }
}
`;

const MENU = `define config.ui {
  layouts_initial = { "main" }
}

${fades("save")}

screen menu {
  panel {
    slot
  }
}

layout main {
  said #clear { text }
}

layout pause in menu {
  text "Paused"
}

layout settings in menu {
  text "Settings"
}

layout save {
  text "Save"
}

layout bag {
  text "Bag"
}

layout map {
  text "Map"
}
`;

const SCENE = `
scene start
  Begin.
end
`;

interface Effect {
  request: number;
  element: string;
  names: string[];
  lifts?: boolean;
  removed?: boolean;
}

const open = async (source: string, initial: string[] = []) => {
  const h = createHarness(source + SCENE, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdAnimations: true,
    holdLayout: true,
    holdWords: true,
    beforeConnect: (game: Game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  for (const name of initial) {
    await (h.game.module.ui as any).openLayout(name, undefined, true);
  }
  await flushMicrotasks(20);
  return h;
};

const letters = (text: string) => [...text].map((letter, i) => ({ text: letter, after: i * 0.05 }));

const tick = async (coordinator: Coordinator<Game>, times = 10) => {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
};

const play = async (h: UIHarness, line: Record<string, unknown>) => {
  const coordinator = new Coordinator(h.game, { end: 0, ...line } as never);
  await tick(coordinator);
  return coordinator;
};

const click = async (coordinator: Coordinator<Game>) => {
  coordinator.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as never);
  coordinator.onUpdate({ deltaMS: 100 } as never);
  await tick(coordinator, 1);
};

const lineBatches = (h: UIHarness) => h.messages.filter((m: any) => m?.method === "ui/batch" && m.params?.beat !== undefined);

const animated = (messages: any[]): Effect[] =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/animate")
    .flatMap((m: any) =>
      m.params.effects.map(({ element, animations, ...flags }: any) => ({
        request: m.id,
        element,
        names: animations.map((a: any) => a.$name),
        ...flags,
      })),
    );

const presences = (messages: any[]): any[] =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects);

const moves = (messages: any[]) => wire(messages).filter((m: any) => m?.method === "ui/layout" && !m.params.settle);

const destroyed = (h: UIHarness): string[] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/destroy")
    .map((m: any) => m.params.element);

const typed = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params.instructions.length > 0 && !m.params.held,
  );

const answer = async (h: UIHarness, ids: Iterable<number>, result: unknown) => {
  for (const id of new Set(ids)) {
    h.game.connection.receive({ jsonrpc: "2.0", id, result } as never);
  }
  await flushMicrotasks(60);
};

const end = (h: UIHarness, name: string) =>
  answer(
    h,
    animated(h.messages)
      .filter(({ names }) => names.includes(name))
      .map(({ request }) => request),
    [0],
  );

const finish = async (h: UIHarness, presence: "show" | "hide") => {
  for (const request of h.heldPresence()) {
    if (request.params.effects.every((effect: any) => effect.presence === presence)) {
      await answer(h, [request.id], request.params.effects.map((effect: any) => effect.element));
    }
  }
};

const arriving = (h: UIHarness) =>
  h.heldPresence().some((request) => request.params.effects.some((effect: any) => effect.presence === "show"));

const layoutRoot = (h: UIHarness, name: string) => (h.game.module.ui as any)._mountedLayouts.named(name)[0]?.element.id as string;

const screenRoot = (h: UIHarness, name: string) => (h.game.module.ui as any)._mountedLayouts.frame(name)?.element.id as string;

const retiring = (h: UIHarness) => (h.game.module.ui as any).timeline._retiring.size as number;

const narrationAfterSpeech = async () => {
  const h = await open(BOX);
  await play(h, { text: { said: letters("One.") } });
  while (h.releasePresence() + h.releaseLayout() + h.releaseWords() > 0) {
    await flushMicrotasks(40);
  }
  const speech = layoutRoot(h, "speech");
  expect(speech).toBeDefined();
  h.reset();
  const line = {
    end: 1,
    text: { told: letters("Two.") },
    layout: {
      narration: [
        { control: "close", name: "speech" },
        { control: "open", name: "narration" },
      ],
    },
  };
  return { h, speech, line };
};

const twoSeconds = { using: "fade", over: 2 };

describe("a layout opens beside the one it replaces (#3799)", () => {
  test("narration after speech starts the old layout's departure, the new one's arrival and the box's motion in the line's first batch", async () => {
    const { h, speech, line } = await narrationAfterSpeech();
    await play(h, line);
    const [first, ...later] = lineBatches(h);
    const narration = layoutRoot(h, "narration");
    expect(presences([first])).toEqual(
      expect.arrayContaining([
        { element: speech, presence: "hide", lifts: true, removed: true },
        { element: narration, presence: "show" },
      ]),
    );
    expect(moves([first])).toHaveLength(1);
    expect(presences(later)).toEqual([]);
    const hidden = wire([first]).filter(
      (m: any) => m?.method === "ui/update" && m.params.element === narration && m.params.style?.display === "none",
    );
    expect(hidden).toEqual([]);
  });

  test("the layout that leaves is removed when its own motion ends, and the words wait only for their box", async () => {
    const { h, speech, line } = await narrationAfterSpeech();
    const coordinator = await play(h, line);
    await finish(h, "hide");
    expect(destroyed(h)).toEqual([speech]);
    expect(h.startedTexts()).toEqual([]);
    h.releaseWords();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    expect(h.startedTexts("told")).toHaveLength(1);
    expect(arriving(h)).toBe(true);
  });

  test("a layout that mounts after its fonts load comes with its words and the box's motion in one batch, and the words wait for the box", async () => {
    const { h, line } = await narrationAfterSpeech();
    let release!: () => void;
    const fonts = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prepare = vi
      .spyOn(h.game.module.assets!, "prepareLayout")
      .mockImplementation((name: string) => (name === "narration" ? fonts : undefined) as never);
    try {
      const coordinator = await play(h, line);
      expect(lineBatches(h)).toEqual([]);
      release();
      await flushMicrotasks(60);
      const [first, ...later] = lineBatches(h);
      expect(later).toEqual([]);
      expect(moves([first])).toHaveLength(1);
      expect(wire([first]).filter((m: any) => m?.method === "ui/write-text" && m.params.held)).toHaveLength(1);
      await finish(h, "show");
      await tick(coordinator, 1);
      expect(h.startedTexts()).toEqual([]);
      h.releaseWords();
      await flushMicrotasks(40);
      await tick(coordinator, 1);
      expect(h.startedTexts("told")).toHaveLength(1);
    } finally {
      release();
      prepare.mockRestore();
    }
  });

  test("the words start while the old layout still leaves, and one click during the typing removes it", async () => {
    const { h, speech, line } = await narrationAfterSpeech();
    const coordinator = await play(h, line);
    h.releaseWords();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    expect(h.startedTexts("told")).toHaveLength(1);
    expect(destroyed(h)).toEqual([]);
    await click(coordinator);
    expect(destroyed(h)).toEqual([speech]);
    expect(retiring(h)).toBe(0);
  });

  test("the sounds of a line whose words all show at once start with the line, while its layouts change", async () => {
    const { h, line } = await narrationAfterSpeech();
    const audio = h.game.module.audio as any;
    const sounds: number[] = [];
    audio.schedule = () => 1;
    audio.isReady = () => true;
    audio.triggerAll = (_ids: number[], time: number) => {
      sounds.push(time);
    };
    await play(h, {
      ...line,
      end: 0,
      text: { told: [{ text: "Two." }] },
      audio: { sound: [{ control: "play", assets: ["beep"] }] },
    });
    expect(h.heldWords()).toEqual([]);
    expect(arriving(h)).toBe(true);
    expect(sounds).toEqual(h.startedTexts("told").map(({ at }) => at));
    expect(sounds).toHaveLength(1);
    expect(retiring(h)).toBe(1);
  });

  test("a leaving layout's names stop counting as its line starts", async () => {
    const { h, line } = await narrationAfterSpeech();
    await play(h, line);
    const names = (h.game.module.ui as any).timeline.retiringNames() as string[][];
    expect(names).toEqual([]);
  });

  test("both halves of `open … to … using fade` start in the first batch, and the new layout is never held hidden", async () => {
    const h = await open(MENU, ["main", "pause"]);
    const pause = layoutRoot(h, "pause");
    h.reset();
    await play(h, { layout: { menu: [{ control: "open", name: "menu", to: ["settings"], ...twoSeconds }] } });
    const settings = layoutRoot(h, "settings");
    const [first, ...later] = lineBatches(h);
    expect(animated([first])).toEqual(
      expect.arrayContaining([
        { request: expect.anything(), element: pause, names: ["fadeout"], lifts: true, removed: true },
        { request: expect.anything(), element: settings, names: ["fadein"] },
      ]),
    );
    expect(animated(later)).toEqual([]);
    const held = wire(h.messages).filter((m: any) => m?.method === "ui/update" && m.params.style?.visibility === "hidden");
    expect(held).toEqual([]);
    await end(h, "fadeout");
    expect(destroyed(h)).toEqual([pause]);
  });

  test("a layout closed `using fade` beside one opened `using fade` over the game cross-fades with it", async () => {
    const h = await open(MENU, ["main", "bag"]);
    const bag = layoutRoot(h, "bag");
    h.reset();
    await play(h, {
      layout: {
        bag: [{ control: "close", name: "bag", ...twoSeconds }],
        map: [{ control: "open", name: "map", ...twoSeconds }],
      },
    });
    const [first] = lineBatches(h);
    expect(animated([first]).map(({ element, names }) => [element, ...names])).toEqual(
      expect.arrayContaining([
        [bag, "fadeout"],
        [layoutRoot(h, "map"), "fadein"],
      ]),
    );
    await end(h, "fadein");
    expect(destroyed(h)).toEqual([]);
    await end(h, "fadeout");
    expect(destroyed(h)).toEqual([bag]);
  });

  test("a screen that leaves with its last layout is what leaves", async () => {
    const h = await open(MENU, ["main", "pause"]);
    const menu = screenRoot(h, "menu");
    h.reset();
    await play(h, { layout: { pause: [{ control: "close", name: "pause", ...twoSeconds }] } });
    expect(animated(h.messages)).toEqual([
      { request: expect.anything(), element: menu, names: ["fadeout"], lifts: true, removed: true },
    ]);
    await end(h, "fadeout");
    expect(destroyed(h)).toEqual([menu]);
  });

  test("a line with no words holds until what leaves and what arrives have both ended", async () => {
    for (const [first, second] of [
      ["fadein", "fadeout"],
      ["fadeout", "fadein"],
    ] as const) {
      const h = await open(MENU, ["main", "pause"]);
      const coordinator = await play(h, {
        layout: { menu: [{ control: "open", name: "menu", to: ["settings"], ...twoSeconds }] },
      });
      expect(coordinator.shouldContinue()).toBe(0);
      await end(h, first);
      await tick(coordinator, 1);
      expect(coordinator.shouldContinue()).toBe(0);
      await end(h, second);
      await tick(coordinator, 1);
      expect(coordinator.shouldContinue()).toBe(1);
    }
  });

  test("a line with no words that only closes a layout by its own styles holds until it has left", async () => {
    const h = await open(MENU, ["main", "save"]);
    const save = layoutRoot(h, "save");
    h.reset();
    const coordinator = await play(h, { layout: { save: [{ control: "close", name: "save" }] } });
    expect(presences(h.messages)).toEqual([{ element: save, presence: "hide", lifts: true, removed: true }]);
    expect(coordinator.shouldContinue()).toBe(0);
    await finish(h, "hide");
    await tick(coordinator, 1);
    expect(destroyed(h)).toEqual([save]);
    expect(coordinator.shouldContinue()).toBe(1);
  });

  test("one click finishes both halves, before the words and during them", async () => {
    for (const during of [false, true]) {
      const h = await open(MENU, ["main", "pause"]);
      const pause = layoutRoot(h, "pause");
      h.reset();
      const coordinator = await play(h, {
        end: 2,
        text: { said: letters("Now for the settings.") },
        layout: { menu: [{ control: "open", name: "menu", to: ["settings"], ...twoSeconds }] },
      });
      if (during) {
        await end(h, "fadein");
        await tick(coordinator, 1);
        expect(typed(h)).toHaveLength(1);
        expect(destroyed(h)).toEqual([]);
      }
      await click(coordinator);
      expect(destroyed(h)).toEqual([pause]);
      expect(retiring(h)).toBe(0);
      expect(typed(h).at(-1)?.params.instant).toBe(true);
      await end(h, "fadeout");
      expect(destroyed(h)).toEqual([pause]);
    }
  });

  test("a layout opened again while it still leaves is a new one, and only the old one is removed", async () => {
    const h = await open(MENU, ["main", "save"]);
    const old = layoutRoot(h, "save");
    await play(h, { end: 1, text: { said: letters("One.") }, layout: { save: [{ control: "close", name: "save" }] } });
    h.reset();
    await play(h, { end: 1, text: { said: letters("Two.") }, layout: { save: [{ control: "open", name: "save" }] } });
    const again = layoutRoot(h, "save");
    expect(again).toBeDefined();
    expect(again).not.toBe(old);
    expect(presences(h.messages)).toContainEqual({ element: again, presence: "show" });
    await finish(h, "hide");
    await finish(h, "show");
    expect(destroyed(h)).toEqual([old]);
    expect(layoutRoot(h, "save")).toBe(again);
  });

  test("a line that closes a screen's last layout and opens another in it starts the old frame's departure and the new frame's arrival together", async () => {
    const h = await open(MENU, ["main", "pause"]);
    const menu = screenRoot(h, "menu");
    h.reset();
    await play(h, {
      layout: {
        pause: [{ control: "close", name: "pause", ...twoSeconds }],
        settings: [{ control: "open", name: "settings", ...twoSeconds }],
      },
    });
    const again = screenRoot(h, "menu");
    expect(again).not.toBe(menu);
    expect(animated([lineBatches(h)[0]]).map(({ element, names }) => [element, ...names])).toEqual([
      [menu, "fadeout"],
      [layoutRoot(h, "settings"), "fadein"],
    ]);
    await end(h, "fadeout");
    expect(destroyed(h)).toEqual([menu]);
    expect(screenRoot(h, "menu")).toBe(again);
  });

  test("a screen whose last layout still leaves opens a frame of its own for the layout that opens in it", async () => {
    const h = await open(MENU, ["main", "pause"]);
    const old = screenRoot(h, "menu");
    await play(h, {
      end: 1,
      text: { said: letters("One.") },
      layout: { pause: [{ control: "close", name: "pause", ...twoSeconds }] },
    });
    h.reset();
    await play(h, {
      end: 1,
      text: { said: letters("Two.") },
      layout: { settings: [{ control: "open", name: "settings", ...twoSeconds }] },
    });
    const again = screenRoot(h, "menu");
    expect(again).toBeDefined();
    expect(again).not.toBe(old);
    expect(animated(h.messages).map(({ element, names }) => [element, ...names])).toEqual([
      [layoutRoot(h, "settings"), "fadein"],
    ]);
    await end(h, "fadein");
    expect(destroyed(h)).toEqual([]);
    expect(screenRoot(h, "menu")).toBe(again);
  });
});
