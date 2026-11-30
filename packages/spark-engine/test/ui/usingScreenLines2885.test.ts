import { describe, expect, test, vi } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const MAIN = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
}
`;

const STYLED = `style bag {
  opacity = 1
  @initial { opacity = 0 }
  @show { transition-duration = 280ms }
  @hide { opacity = 0 }
}
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const sent = (h: ReturnType<typeof createHarness>, method: string): any[] =>
  wire(h.messages).filter((m: any) => m?.method === method);

const played = (h: ReturnType<typeof createHarness>): { name: string; duration: string }[][] =>
  sent(h, "ui/animate")
    .filter((m: any) => m.params?.effects?.length)
    .map((m: any) =>
      m.params.effects[0].animations.map((a: any) => ({ name: a.$name, duration: a.timing?.duration })),
    );

const effects = (
  h: ReturnType<typeof createHarness>,
): { id: number; element: string; name: string; duration: string; arm?: string }[] =>
  sent(h, "ui/animate").flatMap((m: any) =>
    (m.params?.effects ?? []).flatMap((e: any) =>
      e.animations.map((a: any) => ({
        id: m.id,
        element: e.element,
        name: a.$name,
        duration: a.timing?.duration,
        ...(a.arm ? { arm: a.arm } : {}),
      })),
    ),
  );

const presences = (h: ReturnType<typeof createHarness>): string[] =>
  sent(h, "ui/presence").flatMap((m: any) => (m.params?.effects ?? []).map((e: any) => e.presence));

const drive = async (h: ReturnType<typeof createHarness>, instant = false) => {
  const beat = h.nextBeat();
  if (beat) {
    await h.display(beat, instant);
    await flushMicrotasks();
  }
  return beat;
};

const start = async (source: string, motion = false) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpToFlow("start");
  const ui: any = h.game.module.ui;
  if (motion) {
    ui.setMotion(true);
    expect(ui.moving()).toBe(true);
  }
  return { h, ui };
};

describe("`using` on `open`, `close` and `navigate` (I-2885)", () => {
  test("`using` plays the transition timed by the line, and each `with` beside it", async () => {
    const { h, ui } = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[open inventory using fade over 0.3s with shake over 0.5s]]
  Hello.
  [[close inventory using fade]]
  Bye.
end
`);
    h.reset();
    await drive(h);
    expect(played(h)).toEqual([
      [
        { name: "fadein", duration: "0.3s" },
        { name: "shake", duration: "0.5s" },
      ],
    ]);
    await drive(h, true);
    h.reset();
    await drive(h);
    expect(played(h)).toEqual([[{ name: "fadeout", duration: "0.5s" }]]);
    expect(ui._mountedLayouts.has("inventory")).toBe(false);
  });

  test("a layout with no presence styles shows and hides by the built-in `show` and `hide` beside a `with`", async () => {
    const { h } = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[open inventory with shake]]
  Hello.
  [[close inventory with shake]]
  Bye.
end
`);
    h.reset();
    await drive(h);
    expect(played(h).map((list) => list.map((a) => a.name))).toEqual([["show", "shake"]]);
    await drive(h, true);
    h.reset();
    await drive(h);
    expect(played(h).map((list) => list.map((a) => a.name))).toEqual([["hide", "shake"]]);
  });

  test("on a styled layout a `with` plays beside the styled arrival and departure", async () => {
    const { h, ui } = await start(
      `${MAIN}${STYLED}layout panel {
  bag {
    text "Bag"
  }
}

scene start
  [[open panel with shake]]
  Hello.
  [[close panel with shake]]
  Bye.
end
`,
      true,
    );
    h.reset();
    await drive(h);
    expect(presences(h)).toEqual(["show"]);
    expect(played(h)).toEqual([[{ name: "shake", duration: "300ms" }]]);
    await drive(h, true);
    h.reset();
    await drive(h);
    expect(presences(h)).toEqual(["hide"]);
    expect(played(h)).toEqual([[{ name: "shake", duration: "300ms" }]]);
    expect(ui._mountedLayouts.has("panel")).toBe(false);
    expect(ui._retiring.size).toBe(0);
  });

  test("on a styled layout `using` takes the place of the styled arrival and departure", async () => {
    const { h } = await start(
      `${MAIN}${STYLED}layout panel {
  bag {
    text "Bag"
  }
}

scene start
  [[open panel using fade]]
  Hello.
  [[close panel using fade]]
  Bye.
end
`,
      true,
    );
    h.reset();
    await drive(h);
    expect(presences(h)).toEqual([]);
    expect(played(h).map((list) => list.map((a) => a.name))).toEqual([["fadein"]]);
    await drive(h, true);
    h.reset();
    await drive(h);
    expect(presences(h)).toEqual([]);
    expect(played(h).map((list) => list.map((a) => a.name))).toEqual([["fadeout"]]);
  });

  test("`navigate … using fade` gives the leaving layout `fadeout` and the arriving layout `fadein`", async () => {
    const { h } = await start(`${MAIN}screen menu {
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}

scene start
  [[open pause]]
  Hello.
  [[navigate menu to settings using fade]]
  Bye.
end
`);
    await drive(h, true);
    await drive(h, true);
    h.reset();
    await drive(h);
    const names = played(h).map((list) => list.map((a) => a.name));
    expect(names).toHaveLength(2);
    expect(names).toContainEqual(["fadeout"]);
    expect(names).toContainEqual(["fadein"]);
  });

  test("`wait` holds for the `using` transition and every `with`", async () => {
    const { h } = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[open inventory using fade over 0.3s with shake over 0.5s after 0.4s wait]]
end
`);
    expect(h.nextBeat()!.end).toBeCloseTo(0.9);
    const later = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[open inventory using fade over 2s with shake wait]]
end
`);
    expect(later.h.nextBeat()!.end).toBeCloseTo(2);
  });

  test.each(["presence first", "animations first"])(
    "a styled layout that leaves with a `with` is removed only once its departure and its `with` have both ended (%s)",
    async (order) => {
      const h = createHarness(
        `${MAIN}${STYLED}layout panel {
  bag {
    text "Bag"
  }
}
`,
        0,
        { reactive: true, autoOpenAll: false, holdPresence: true, holdAnimations: true },
      );
      await h.ready;
      const ui: any = h.game.module.ui;
      ui.setMotion(true);
      await ui.openLayout("panel");
      await flushMicrotasks(10);
      h.releasePresence();
      h.releaseAnimations();
      await flushMicrotasks(30);
      const root = ui._mountedLayouts.get("panel").element.id;
      h.reset();
      await ui.closeLayout("panel", [{}, { with: "shake" }]);
      await flushMicrotasks(10);
      const destroyed = () => sent(h, "ui/destroy").filter((m: any) => m.params?.element === root);
      expect(presences(h)).toEqual(["hide"]);
      expect(played(h).map((list) => list.map((a) => a.name))).toEqual([["shake"]]);
      expect(destroyed()).toEqual([]);
      if (order === "presence first") {
        expect(h.releasePresence()).toBe(1);
      } else {
        expect(h.releaseAnimations()).toBe(1);
      }
      await flushMicrotasks(30);
      expect(destroyed()).toEqual([]);
      expect(ui._retiring.size).toBe(1);
      if (order === "presence first") {
        expect(h.releaseAnimations()).toBe(1);
      } else {
        expect(h.releasePresence()).toBe(1);
      }
      await flushMicrotasks(30);
      expect(destroyed()).toHaveLength(1);
      expect(ui._retiring.size).toBe(0);
    },
  );

  test.each([
    ["open", "[[open inventory using screenfade over 2s]]", "waitin"],
    ["close", "[[close inventory using screenfade over 2s]]", "waitout"],
  ])(
    "`%s … using screenfade over 2s` plays its half and its `screen` pulse, each stretched as on a picture line",
    async (verb, line, half) => {
      const { h } = await start(`layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
  screen {
    animation
  }
}
layout inventory {
  text "Bag"
}

scene start
${verb === "close" ? "  [[open inventory]] Opened.\n" : ""}  ${line}
  Done.
end
`);
      if (verb === "close") {
        await drive(h, true);
      }
      const inventory = verb === "close" ? h.game.module.ui.findIds("inventory") : [];
      h.reset();
      await drive(h);
      const all = effects(h);
      const [screen] = h.game.module.ui.findIds("screen");
      expect(screen).toBeDefined();
      expect(all.filter((a) => a.name === "blackpulse")).toEqual([
        expect.objectContaining({ element: screen, name: "blackpulse", duration: "2s", arm: "screen" }),
      ]);
      const halves = all.filter((a) => a.name === half);
      expect(halves).toHaveLength(1);
      expect(halves[0]).toMatchObject({ duration: "1s" });
      expect(halves[0]!.element).not.toBe(screen);
      if (verb === "close") {
        expect(inventory).toContain(halves[0]!.element);
      }
    },
  );

  test("a part whose layer is inside the layout the line opens does not play", async () => {
    const { h, ui } = await start(`${MAIN}layout inventory {
  screen {
    animation
  }
  text "Bag"
}

scene start
  [[open inventory using screenfade over 2s]]
  Done.
end
`);
    h.reset();
    await drive(h);
    expect(ui.findIds("screen")).toHaveLength(1);
    expect(effects(h).map((a) => a.name)).toEqual(["waitin"]);
  });

  test("a part whose layer is in the screen frame the line opens does not play", async () => {
    const { h, ui } = await start(`${MAIN}screen menu {
  screen {
    animation
  }
  slot
}
layout pause in menu {
  text "Paused"
}

scene start
  [[open pause using screenfade over 2s]]
  Done.
end
`);
    h.reset();
    await drive(h);
    expect(ui.findIds("screen")).toHaveLength(1);
    expect(effects(h).map((a) => a.name)).toEqual(["waitin"]);
  });

  test("without a composing line, a part whose layer is inside the closing layout does not play, and the layout leaves after its own half", async () => {
    const h = createHarness(
      `${MAIN}layout inventory {
  screen {
    animation
  }
  text "Bag"
}
`,
      0,
      { reactive: true, autoOpenAll: false, holdAnimations: true },
    );
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("inventory", undefined, true);
    const root = ui._mountedLayouts.get("inventory").element.id;
    h.reset();
    const closing = ui.applyLayoutInstructions(
      [{ control: "close", name: "inventory", using: "screenfade", over: 2 }],
      false,
    );
    await flushMicrotasks(40);
    expect(effects(h)).toEqual([expect.objectContaining({ element: root, name: "waitout", duration: "1s" })]);
    h.releaseAnimations();
    await closing;
    await flushMicrotasks(40);
    expect(sent(h, "ui/destroy").filter((m: any) => m.params?.element === root)).toHaveLength(1);
  });

  test("closing a screen with several open layouts plays no part on a layer in its frame, and removes the frame after their halves", async () => {
    const h = createHarness(
      `${MAIN}screen menu {
  screen {
    animation
  }
  slot
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
`,
      0,
      { reactive: true, autoOpenAll: false, holdAnimations: true },
    );
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    await ui.openLayout("settings", undefined, true);
    const frame = ui._mountedScreens.get("menu").element.id;
    h.reset();
    const closing = ui.applyLayoutInstructions([{ control: "close", name: "menu", using: "screenfade", over: 2 }], false);
    await flushMicrotasks(40);
    expect(effects(h).map((a) => a.name)).toEqual(["waitout", "waitout"]);
    h.releaseAnimations();
    await closing;
    await flushMicrotasks(40);
    expect(sent(h, "ui/destroy").filter((m: any) => m.params?.element === frame)).toHaveLength(1);
  });

  const SCREEN_MAIN = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
  screen {
    animation
  }
}
layout inventory {
  text "Bag"
}
`;

  test("a line that changes nothing plays no part: opening an open layout, closing a closed one", async () => {
    const h = createHarness(SCREEN_MAIN, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.applyLayoutInstructions([{ control: "close", name: "inventory", using: "screenfade", over: 2 }], false);
    await flushMicrotasks(40);
    expect(effects(h)).toEqual([]);
    await ui.openLayout("inventory", undefined, true);
    h.reset();
    await ui.applyLayoutInstructions([{ control: "open", name: "inventory", using: "screenfade", over: 2 }], false);
    await flushMicrotasks(40);
    expect(effects(h)).toEqual([]);
  });

  test("an open whose fonts are still loading starts its parts with its arrival, not before", async () => {
    const h = createHarness(SCREEN_MAIN, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    let release!: () => void;
    const fonts = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prepare = vi
      .spyOn(h.game.module.assets!, "prepareLayout")
      .mockImplementation((name: string) => (name === "inventory" ? fonts : undefined) as any);
    try {
      h.reset();
      const opening = ui.applyLayoutInstructions(
        [{ control: "open", name: "inventory", using: "screenfade", over: 2 }],
        false,
      );
      await flushMicrotasks(40);
      expect(effects(h)).toEqual([]);
      release();
      await opening;
      await flushMicrotasks(40);
      const [screen] = ui.findIds("screen");
      const sentTogether = effects(h);
      expect(sentTogether.map((a) => a.name).sort()).toEqual(["blackpulse", "waitin"]);
      expect(new Set(sentTogether.map((a) => a.id)).size).toBe(1);
      expect(sentTogether.find((a) => a.name === "blackpulse")).toMatchObject({ element: screen, duration: "2s" });
    } finally {
      release();
      prepare.mockRestore();
    }
  });

  const MENU_FRAME_LAYER = `${MAIN}screen menu {
  screen {
    animation
  }
  slot
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
layout inventory {
  text "Bag"
}
`;

  const holdFonts = (h: ReturnType<typeof createHarness>, layout: string) => {
    let release!: () => void;
    const fonts = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prepare = vi
      .spyOn(h.game.module.assets!, "prepareLayout")
      .mockImplementation((name: string) => (name === layout ? fonts : undefined) as any);
    return { release, restore: () => prepare.mockRestore() };
  };

  test("closing the last open layout of a screen whose sibling is still opening plays the part on the frame that stays", async () => {
    const h = createHarness(MENU_FRAME_LAYER, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    const [layer] = ui.findIds("screen");
    const fonts = holdFonts(h, "settings");
    const opening = ui.openLayout("settings", undefined, true);
    try {
      await flushMicrotasks(40);
      h.reset();
      await ui.applyLayoutInstructions([{ control: "close", name: "pause", using: "screenfade", over: 2 }], false);
      await flushMicrotasks(40);
      expect(ui.findIds("screen")).toEqual([layer]);
      expect(effects(h)).toContainEqual(expect.objectContaining({ name: "blackpulse", element: layer }));
    } finally {
      fonts.release();
      await opening;
      fonts.restore();
    }
  });

  test("a font-delayed open sends no part to a layer removed before it mounts", async () => {
    const h = createHarness(MENU_FRAME_LAYER, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    const fonts = holdFonts(h, "inventory");
    h.reset();
    const opening = ui.applyLayoutInstructions(
      [{ control: "open", name: "inventory", using: "screenfade", over: 2 }],
      false,
    );
    try {
      await flushMicrotasks(40);
      expect(effects(h)).toEqual([]);
      await ui.closeLayout("pause", undefined, true);
      expect(ui.findIds("screen")).toEqual([]);
      fonts.release();
      await opening;
      expect(effects(h).map((a) => a.name)).toEqual(["waitin"]);
    } finally {
      fonts.release();
      fonts.restore();
    }
  });

  const TWO_LAYERS = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
  screen {
    animation
  }
}
screen menu {
  screen {
    animation
  }
  slot
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
layout inventory {
  text "Bag"
}
`;

  const layers = (ui: any) => {
    const ids: string[] = ui.findIds("screen");
    return { main: ids.find((id) => id.includes("-main-")), menu: ids.find((id) => !id.includes("-main-")) };
  };

  test("a font-delayed open sends no part to a frame whose unowned departure is still playing", async () => {
    const h = createHarness(MENU_FRAME_LAYER, 0, { reactive: true, autoOpenAll: false, holdAnimations: true });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    const [layer] = ui.findIds("screen");
    const fonts = holdFonts(h, "inventory");
    h.reset();
    void ui.applyLayoutInstructions([{ control: "open", name: "inventory", using: "screenfade", over: 2 }], false);
    try {
      await flushMicrotasks(40);
      void ui.closeLayout("pause", [{ using: "fade", over: 3 }]);
      await flushMicrotasks(40);
      expect(ui.findIds("screen")).toEqual([layer]);
      expect(effects(h).map((a) => a.name)).toEqual(["fadeout"]);
      fonts.release();
      await flushMicrotasks(60);
      expect(effects(h).map((a) => a.name)).toEqual(["fadeout", "waitin"]);
    } finally {
      fonts.release();
      h.releaseAnimations();
      await flushMicrotasks(60);
      fonts.restore();
    }
  });

  test("a `close` sends no part to a frame whose unowned departure is still playing", async () => {
    const h = createHarness(TWO_LAYERS, 0, { reactive: true, autoOpenAll: false, holdAnimations: true });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    await ui.openLayout("inventory", undefined, true);
    const { main, menu } = layers(ui);
    h.reset();
    void ui.closeLayout("pause", [{ using: "fade", over: 3 }]);
    await flushMicrotasks(40);
    expect(ui.findIds("screen")).toContain(menu);
    void ui.applyLayoutInstructions([{ control: "close", name: "inventory", using: "screenfade", over: 2 }], false);
    await flushMicrotasks(40);
    const pulses = effects(h).filter((a) => a.name === "blackpulse");
    expect(pulses.map((a) => a.element)).toEqual([main]);
    h.releaseAnimations();
    await flushMicrotasks(60);
  });

  test("closing a screen kept only by a pending open pulses the layer that stays", async () => {
    const h = createHarness(TWO_LAYERS, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    const { main } = layers(ui);
    const fonts = holdFonts(h, "settings");
    const opening = ui.openLayout("settings", undefined, true);
    try {
      await flushMicrotasks(40);
      await ui.closeLayout("pause", undefined, true);
      expect(ui._mountedScreens.has("menu")).toBe(true);
      h.reset();
      await ui.applyLayoutInstructions([{ control: "close", name: "menu", using: "screenfade", over: 2 }], false);
      await flushMicrotasks(40);
      expect(effects(h).filter((a) => a.name === "blackpulse").map((a) => a.element)).toEqual([main]);
    } finally {
      fonts.release();
      await opening;
      fonts.restore();
    }
  });

  test("an unscoped `navigate` that cancels the only pending open of a screen sends no part to that screen's frame", async () => {
    const h = createHarness(TWO_LAYERS, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    const { main } = layers(ui);
    const fonts = holdFonts(h, "settings");
    const opening = ui.openLayout("settings", undefined, true);
    try {
      await flushMicrotasks(40);
      await ui.closeLayout("pause", undefined, true);
      expect(ui._mountedScreens.has("menu")).toBe(true);
      h.reset();
      await ui.applyLayoutInstructions([{ control: "navigate", name: "inventory", using: "screenfade", over: 2 }], false);
      await flushMicrotasks(40);
      expect(effects(h).filter((a) => a.name === "blackpulse").map((a) => a.element)).toEqual([main]);
    } finally {
      fonts.release();
      await opening;
      fonts.restore();
    }
  });

  test("a `navigate` with nothing to replace starts its parts with its font-delayed arrival, not before", async () => {
    const h = createHarness(
      `${SCREEN_MAIN}screen menu {
}
layout settings in menu {
  text "Settings"
}
`,
      0,
      { reactive: true, autoOpenAll: false },
    );
    await h.ready;
    const ui: any = h.game.module.ui;
    const [layer] = ui.findIds("screen");
    const fonts = holdFonts(h, "settings");
    h.reset();
    const navigating = ui.applyLayoutInstructions(
      [{ control: "navigate", name: "settings", screen: "menu", using: "screenfade", over: 2 }],
      false,
    );
    try {
      await flushMicrotasks(40);
      expect(effects(h)).toEqual([]);
      fonts.release();
      await navigating;
      await flushMicrotasks(40);
      const sentTogether = effects(h);
      expect(sentTogether.map((a) => a.name).sort()).toEqual(["blackpulse", "waitin"]);
      expect(sentTogether.find((a) => a.name === "blackpulse")).toMatchObject({ element: layer });
      expect(new Set(sentTogether.map((a) => a.id)).size).toBe(1);
    } finally {
      fonts.release();
      fonts.restore();
    }
  });

  describe("departingRoots names exactly what each verb's teardown removes", () => {
    const scenarios: {
      name: string;
      open: string[];
      pending?: string;
      before?: (ui: any) => Promise<void>;
      instruction: Record<string, unknown>;
    }[] = [
      { name: "close of one layout beside an open sibling", open: ["pause", "settings"], instruction: { control: "close", name: "pause" } },
      { name: "close of the last open layout of a screen", open: ["pause"], instruction: { control: "close", name: "pause" } },
      { name: "close of a layout whose sibling is still opening", open: ["pause"], pending: "settings", instruction: { control: "close", name: "pause" } },
      { name: "close of a layout that is not open", open: ["pause"], instruction: { control: "close", name: "inventory" } },
      { name: "close of a screen with two open layouts", open: ["pause", "settings"], instruction: { control: "close", name: "menu" } },
      {
        name: "close of a screen kept only by a pending open",
        open: ["pause"],
        pending: "settings",
        before: async (ui) => {
          await ui.closeLayout("pause", undefined, true);
        },
        instruction: { control: "close", name: "menu" },
      },
      { name: "scoped navigate within a screen", open: ["pause"], instruction: { control: "navigate", name: "settings", screen: "menu" } },
      { name: "unscoped navigate out of a screen", open: ["pause"], pending: "settings", instruction: { control: "navigate", name: "inventory" } },
      { name: "unscoped navigate into a screen", open: ["inventory", "pause"], instruction: { control: "navigate", name: "settings" } },
    ];

    test.each(scenarios)("$name", async ({ open, pending, before, instruction }) => {
      const h = createHarness(TWO_LAYERS, 0, { reactive: true, autoOpenAll: false });
      await h.ready;
      const ui: any = h.game.module.ui;
      for (const layout of open) {
        await ui.openLayout(layout, undefined, true);
      }
      const fonts = pending ? holdFonts(h, pending) : undefined;
      const opening = pending ? ui.openLayout(pending, undefined, true) : undefined;
      try {
        await flushMicrotasks(40);
        await before?.(ui);
        const candidates: any[] = [
          ...[...ui._mountedLayouts.values()].map((entry: any) => entry.element),
          ...[...ui._mountedScreens.values()].map((frame: any) => frame.element),
        ];
        const predicted = new Set(ui.departingRoots(instruction).map((element: any) => element.id));
        await ui.applyLayoutInstructions([instruction], true);
        await flushMicrotasks(40);
        const removed = new Set(candidates.filter((element) => !ui.attached(element)).map((element) => element.id));
        expect([...predicted].sort()).toEqual([...removed].sort());
      } finally {
        fonts?.release();
        await opening;
        fonts?.restore();
      }
    });
  });

  describe("a screen frame being taken away gets no part, and stays until every departure in it ends", () => {
    const STYLED_MENU = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
  screen {
    animation
  }
}
style panel {
  transition-duration = 1s
  @hide { opacity = 0 }
}
screen menu {
  screen {
    animation
  }
  slot
}
layout pause in menu {
  panel {
    text "Paused"
  }
}
layout settings in menu {
  text "Settings"
}
layout inventory {
  text "Bag"
}
`;
    const pulses = (h: ReturnType<typeof createHarness>) =>
      effects(h)
        .filter((a) => a.name === "blackpulse")
        .map((a) => a.element);
    const mainLayer = (ui: any) => (ui.findIds("screen") as string[]).find((id) => id.includes("-main-"));
    const menuLayer = (ui: any) => (ui.findIds("screen") as string[]).find((id) => id.includes("-menu-"));

    test.each([false, true])(
      "closing a screen whose open is waiting for fonts through a line pulses only main (open sibling: %s)",
      async (keepPause) => {
        const h = createHarness(STYLED_MENU, 0, { reactive: true, autoOpenAll: false });
        await h.ready;
        const ui: any = h.game.module.ui;
        await ui.openLayout("pause", undefined, true);
        const main = mainLayer(ui);
        const fonts = holdFonts(h, "settings");
        const opening = ui.applyLayoutInstructions([{ control: "open", name: "settings" }], false);
        try {
          await flushMicrotasks(40);
          if (!keepPause) {
            await ui.closeLayout("pause", undefined, true);
          }
          expect(menuLayer(ui)).toBeDefined();
          h.reset();
          await ui.applyLayoutInstructions([{ control: "close", name: "menu", using: "screenfade", over: 2 }], false);
          await opening;
          await flushMicrotasks(40);
          expect(ui.findIds("screen")).toEqual([main]);
          expect(pulses(h)).toEqual([main]);
        } finally {
          fonts.release();
          await opening;
          fonts.restore();
        }
      },
    );

    test("a close later in the same batch skips a frame whose only pending open was cancelled", async () => {
      const h = createHarness(STYLED_MENU, 0, { reactive: true, autoOpenAll: false });
      await h.ready;
      const ui: any = h.game.module.ui;
      await ui.openLayout("pause", undefined, true);
      await ui.openLayout("inventory", undefined, true);
      const main = mainLayer(ui);
      const fonts = holdFonts(h, "settings");
      const opening = ui.openLayout("settings", undefined, true);
      try {
        await ui.closeLayout("pause", undefined, true);
        expect(menuLayer(ui)).toBeDefined();
        h.reset();
        await ui.applyLayoutInstructions(
          [
            { control: "close", name: "menu" },
            { control: "close", name: "inventory", using: "screenfade", over: 2 },
          ],
          false,
        );
        await opening;
        await flushMicrotasks(40);
        expect(ui.findIds("screen")).toEqual([main]);
        expect(pulses(h)).toEqual([main]);
      } finally {
        fonts.release();
        await opening;
        fonts.restore();
      }
    });

    test("a close skips the frame of a screen whose two unowned departures are in flight", async () => {
      const h = createHarness(STYLED_MENU, 0, { reactive: true, autoOpenAll: false, holdAnimations: true });
      await h.ready;
      const ui: any = h.game.module.ui;
      await ui.openLayout("pause", undefined, true);
      await ui.openLayout("settings", undefined, true);
      await ui.openLayout("inventory", undefined, true);
      const main = mainLayer(ui);
      const menu = menuLayer(ui);
      h.reset();
      const first = ui.applyLayoutInstructions([{ control: "close", name: "menu", using: "fade", over: 3 }], false);
      let second: Promise<void> | undefined;
      try {
        await flushMicrotasks(40);
        expect(effects(h).filter((a) => a.name === "fadeout")).toHaveLength(2);
        expect(ui.findIds("screen")).toContain(menu);
        second = ui.applyLayoutInstructions(
          [{ control: "close", name: "inventory", using: "screenfade", over: 2 }],
          false,
        );
        await flushMicrotasks(40);
        expect(pulses(h)).toEqual([main]);
      } finally {
        h.releaseAnimations();
        await Promise.all([first, second]);
        await flushMicrotasks(40);
      }
      expect(ui.findIds("screen")).toEqual([main]);
    });

    test.each(["close", "navigate"])(
      "`%s` keeps a styled screen's frame until the departure inside it has ended, while a sibling's font wait is cancelled",
      async (verb) => {
        const h = createHarness(STYLED_MENU, 0, {
          reactive: true,
          autoOpenAll: false,
          holdPresence: true,
          holdAnimations: true,
        });
        await h.ready;
        const ui: any = h.game.module.ui;
        await ui.openLayout("pause", undefined, true);
        const frame = ui._mountedScreens.get("menu").element.id;
        const fonts = holdFonts(h, "settings");
        const opening = ui.openLayout("settings", undefined, true);
        ui.setMotion(true);
        expect(ui.moving()).toBe(true);
        h.reset();
        const change = ui.applyLayoutInstructions(
          [{ control: verb, name: verb === "close" ? "menu" : "inventory", with: [{ name: "shake", over: 2 }] }],
          false,
        );
        const destroyedFrame = () => sent(h, "ui/destroy").filter((m: any) => m.params?.element === frame);
        try {
          await opening;
          await flushMicrotasks(40);
          expect(ui._mountedLayouts.has("settings")).toBe(false);
          expect(presences(h)).toContain("hide");
          expect(effects(h).some((a) => a.name === "shake")).toBe(true);
          expect(destroyedFrame()).toHaveLength(0);
        } finally {
          fonts.release();
          h.releasePresence();
          h.releaseAnimations();
          await flushMicrotasks(60);
          await Promise.all([change, opening]);
          fonts.restore();
        }
        expect(destroyedFrame()).toHaveLength(1);
      },
    );
  });

  const NAVIGATE = (pauseScreen: boolean) => `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
${pauseScreen ? "" : "  screen {\n    animation\n  }\n"}}
screen menu {
}
layout pause in menu {
${pauseScreen ? "  screen {\n    animation\n  }\n" : ""}  text "Paused"
}
layout settings in menu {
  text "Settings"
}
`;

  const composedNavigate = async (pauseScreen: boolean) => {
    const h = createHarness(NAVIGATE(pauseScreen), 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    ui.setMotion(true);
    const [screen] = ui.findIds("screen");
    h.reset();
    let lineEnded = false;
    void ui.beginLine(0)!.then(() => {
      lineEnded = true;
    });
    ui.beginCompose();
    await ui.applyLayoutInstructions(
      [{ control: "navigate", name: "settings", screen: "menu", using: "screenfade", over: 2 }],
      false,
    );
    await ui.endCompose();
    ui.closeLine();
    await flushMicrotasks(40);
    const answer = (name: string) => {
      for (const id of new Set(effects(h).filter((a) => a.name === name).map((a) => a.id))) {
        h.game.connection.receive({ jsonrpc: "2.0", id, result: [0] } as any);
      }
    };
    return { h, ui, screen, answer, lineEnded: () => lineEnded };
  };

  test("`navigate … using screenfade` pulses main's screen from its departing half, and its arriving half does not wait for the pulse", async () => {
    const { h, ui, screen, answer, lineEnded } = await composedNavigate(false);
    expect(effects(h).filter((a) => a.name === "blackpulse")).toEqual([
      expect.objectContaining({ element: screen, duration: "2s", arm: "screen" }),
    ]);
    expect(effects(h).map((a) => a.name)).toContain("waitout");
    expect(effects(h).map((a) => a.name)).not.toContain("waitin");
    answer("waitout");
    await flushMicrotasks(40);
    expect(effects(h).map((a) => a.name)).toContain("waitin");
    answer("waitin");
    await flushMicrotasks(40);
    expect(lineEnded()).toBe(false);
    answer("blackpulse");
    await flushMicrotasks(40);
    expect(lineEnded()).toBe(true);
    ui.setMotion(false);
  });

  test("`navigate … using screenfade` plays no part on a layer inside the departing layout, and its arriving half follows its departing half", async () => {
    const { h, ui, answer } = await composedNavigate(true);
    expect(effects(h).map((a) => a.name)).toEqual(["waitout"]);
    answer("waitout");
    await flushMicrotasks(40);
    expect(effects(h).map((a) => a.name)).toEqual(["waitout", "waitin"]);
    answer("waitin");
    await flushMicrotasks(40);
    ui.setMotion(false);
  });

  test.each([
    "[[open inventory using screenfade over 2s wait]]",
    "[[close inventory using screenfade over 2s wait]]",
    "[[navigate menu to inventory using screenfade over 2s wait]]",
  ])("`wait` on `%s` holds for the stretched pulse, 2s", async (line) => {
    const { h } = await start(`${MAIN}screen menu {
}
layout inventory in menu {
  text "Bag"
}

scene start
  ${line}
end
`);
    expect(h.nextBeat()!.end).toBeCloseTo(2);
  });

  test("`wait` holds for the longest part of a `using` transition", async () => {
    const { h } = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[open inventory using screenfade over 2s wait]]
end
`);
    expect(h.nextBeat()!.end).toBeCloseTo(2);
    const declared = await start(`${MAIN}layout inventory {
  text "Bag"
}

scene start
  [[close inventory using screenfade wait]]
end
`);
    expect(declared.h.nextBeat()!.end).toBeCloseTo(1);
  });

  test("`wait` on a styled layout counts each `with`", async () => {
    const { h } = await start(`${MAIN}${STYLED}layout panel {
  bag {
    text "Bag"
  }
}

scene start
  [[open panel with shake over 1.5s wait]]
end
`);
    expect(h.nextBeat()!.end).toBeCloseTo(1.5);
  });
});
