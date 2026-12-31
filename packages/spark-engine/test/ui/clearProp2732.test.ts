import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";
import { choicesOf } from "@impower/sparkdown/test/vmReads";

const SOURCE = `define image.sky {
  src = "https://example.com/sky.png"
}

define image.red {
  src = "https://example.com/red.png"
}

define image.hat {
  src = "https://example.com/hat.png"
}

define character.HERO {
  name = "HERO"
}

replace layout stage {
  backdrop {
    image
  }
  portrait #clear {
    image
  }
}

override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    speakername #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
    content #kind=action {
      text
    }
  }
}

scene start
  [[show backdrop sky]]
  [[show portrait red]]
  HERO: First words.

  A plain action line.

  [[show portrait red]]
  HERO: Second words.

  [[show portrait hat]]
  HERO: Third words.

  Another action line.
end
`;

const textOf = (ui: any, target: string): string =>
  (ui._state.text?.[target] ?? []).map((e: any) => e.text ?? "").join("");

const picturesOf = (ui: any, target: string): string[] =>
  (ui._state.image?.[target] ?? []).flatMap((e: any) => e.assets ?? []);

async function play() {
  const h = createHarness(SOURCE);
  await h.ready;
  expect(h.errors).toEqual([]);
  const ui: any = h.game.module.ui;
  h.jumpToFlow("start");
  const states: { dialogue: string; name: string; action: string; portrait: string[]; backdrop: string[] }[] = [];
  for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
    new Coordinator(h.game, beat);
    await flushMicrotasks();
    states.push({
      dialogue: textOf(ui, "dialogue"),
      name: textOf(ui, "speakername"),
      action: textOf(ui, "action"),
      portrait: picturesOf(ui, "portrait"),
      backdrop: picturesOf(ui, "backdrop"),
    });
  }
  return { ui, states };
}

function displayOf(messages: any[], id: string): string | null | undefined {
  let display: string | null | undefined;
  for (const m of flattenMessages(messages) as any[]) {
    const params = m?.params;
    if ((m?.method === "ui/create" || m?.method === "ui/update") && params?.element === id) {
      if (params.style && "display" in params.style) {
        display = params.style.display;
      }
    }
  }
  return display;
}

describe("#clear decides which elements empty after their line (I-2732)", () => {
  test("only elements with #clear are emptied on the next line", async () => {
    const { ui } = await play();
    const transient = ui.getTransientTargets();
    expect(transient).toEqual(
      expect.arrayContaining(["portrait", "speakername", "dialogue"]),
    );
    expect(transient).not.toContain("backdrop");
    expect(
      ui.catalog.markedPaths("action").filter((path: string) => path.startsWith("layout:textbox@")),
    ).toEqual([]);
  });

  test("a #clear text and picture element empty on a line that does not write to them", async () => {
    const { states } = await play();
    expect(states[0]).toMatchObject({
      dialogue: "First words.",
      name: "HERO",
      portrait: ["red"],
      backdrop: ["sky"],
    });
    expect(states[1]).toMatchObject({
      dialogue: "",
      name: "",
      action: "A plain action line.",
      portrait: [],
    });
  });

  test("a #clear element is replaced, not emptied, by a line that writes to it", async () => {
    const { states } = await play();
    expect(states[2]).toMatchObject({ dialogue: "Second words.", portrait: ["red"] });
    expect(states[3]).toMatchObject({ dialogue: "Third words.", portrait: ["hat"] });
  });

  test("an element without #clear keeps its content, even with a bare text or image child", async () => {
    const { states } = await play();
    expect(states.map((s) => s.backdrop)).toEqual([["sky"], ["sky"], ["sky"], ["sky"], ["sky"]]);
    expect(states.slice(1, 4).map((s) => s.action)).toEqual([
      "A plain action line.",
      "A plain action line.",
      "A plain action line.",
    ]);
  });

  test("an element without #clear is replaced, not added to, by the next line that writes to it", async () => {
    const { states } = await play();
    expect(states[4]).toMatchObject({ action: "Another action line.", dialogue: "", name: "" });
  });

  test("an element with no content is not on screen, with or without #clear", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const ui: any = h.game.module.ui;
    for (const target of ["action", "backdrop", "dialogue", "portrait"]) {
      const ids: string[] = ui.findIds(target);
      expect(ids.length, target).toBeGreaterThan(0);
      expect(ids.map((id) => displayOf(h.messages, id)), target).toEqual(ids.map(() => "none"));
    }
  });

  const SHARED_PREFIX = `define character.HERO {
  name = "HERO"
}

define image.SKY {
  src = "https://example.com/sky.png"
}
`;

  const SHARED_STORY = `
scene start
  @told: Before.

  @said: Current.
end
`;

  async function playThenRestore(layout: string, scene = SHARED_STORY) {
    const h = createHarness(SHARED_PREFIX + layout + scene);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(20);
    }
    const offset = h.messages.length;
    const stamps = JSON.parse(
      JSON.stringify({
        textLine: ui.state.textLine,
        textWritten: ui.state.textWritten,
        textCleared: ui.state.textCleared,
      }),
    );
    await ui.onRestore();
    await flushMicrotasks(20);
    const restored = flattenMessages(h.messages.slice(offset))
      .filter((m: any) => m?.method === "ui/write-text")
      .map((m: any) => ({
        target: m.params?.target,
        elements: m.params?.elements,
        text: (m.params?.instructions ?? []).map((e: any) => e.text ?? "").join(""),
      }))
      .filter((w: { text: string }) => w.text);
    return {
      ui,
      stamps,
      restored: restored.map(({ target, text }) => ({ target, text })),
      destinations: new Map(restored.map((w) => [w.target, w.elements as string[]])),
    };
  }

  test("a restore leaves an element both targets share to the newer one and keeps the older one on its own element", async () => {
    const { ui, restored, destinations } = await playThenRestore(`
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    solo_said.said { text "Dialogue" }
    solo_told.told { text "Action" }
    decorative.said.told { text "Decoration" }
  }
}
`);
    const [shared] = ui.findIds("decorative");
    expect(ui.findIds("told")).toContain(shared);
    expect(ui.findIds("said")).toContain(shared);
    expect(restored).toEqual(
      expect.arrayContaining([
        { target: "told", text: "Before." },
        { target: "said", text: "Current." },
      ]),
    );
    expect(destinations.get("told")).toEqual(ui.findIds("solo_told"));
    expect(destinations.get("said")).toEqual(
      expect.arrayContaining([...ui.findIds("solo_said"), shared]),
    );
  });

  test.each([
    ["with its line stamps", "two targets share", "decorative.said.told", "told", "@told: ", false],
    ["without line stamps", "two targets share", "decorative.said.told", "told", "@told: ", true],
    ["with its line stamps", "takes its kind", "content #kind=action", "action", "", false],
    ["without line stamps", "takes its kind", "content #kind=action", "action", "", true],
  ])(
    "a save %s puts back nothing on a #clear element that %s when it connects, and shows its line again when the game starts",
    async (_, __, element, target, to, unstamped) => {
      const source = `
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox { ${element} #clear { text } }
}

scene start
  ${to}First.

  ${to}Before.

  ${to}After.
end
`;
      const original = createHarness(source);
      await original.ready;
      expect(original.errors).toEqual([]);
      original.game.context.system.previewing = undefined;
      original.game.start();
      const settle = async (h: typeof original) => {
        for (let i = 0; i < 5; i += 1) {
          h.game.update({ deltaMS: 10000 } as any);
          await flushMicrotasks(30);
        }
      };
      await settle(original);
      original.game.clickedToContinue();
      await settle(original);
      const save = JSON.parse(original.game.saveHere()!.data);
      expect(save.shown).toBeDefined();
      expect(save.modules.ui.text[target].map((s: any) => s.text).join("")).toBe("Before.");
      if (unstamped) {
        delete save.modules.ui.textLine;
        delete save.modules.ui.textWritten;
        delete save.modules.ui.textCleared;
      }
      const h = createHarness(source, 0, {
        beforeConnect: (game) => {
          expect(game.loadToResume(JSON.stringify(save))).toBe(true);
        },
      });
      await h.ready;
      const actionWrites = (from: number) =>
        flattenMessages(h.messages.slice(from))
          .filter((m: any) => m?.method === "ui/write-text" && m.params?.target === target)
          .map((m: any) => m.params.instructions.map((e: any) => e.text ?? "").join(""))
          .filter(Boolean);
      expect(actionWrites(0)).toEqual([]);
      const connected = h.messages.length;
      h.game.context.system.previewing = undefined;
      h.game.start();
      await settle(h);
      expect(actionWrites(connected)).toContain("Before.");
      expect(actionWrites(connected)).not.toContain("First.");
    },
  );

  test("a restore records no line stamp", async () => {
    const { ui, stamps } = await playThenRestore(`
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox { decorative.said.told { text "Says:" } }
}
`);
    expect(stamps).toEqual({
      textLine: ui.state.textLine,
      textWritten: ui.state.textWritten,
      textCleared: ui.state.textCleared,
    });
  });

  test("line stamps stay numbered one up in the order their lines ran", async () => {
    const h = createHarness(`
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    content #kind=action { text }
    content #kind=title { text }
  }
}

scene start
  One.

  ^: Two

  Three.

  Four.
end
`);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    const seen: number[] = [];
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(20);
      seen.push(ui.state.textLine);
    }
    expect(ui.state.textWritten).toEqual({ title: 1, action: 2 });
    expect(Object.values(ui.state.textCleared).every((v) => v === 1 || v === 2)).toBe(true);
    expect(seen.every((line, i) => i === 0 || line >= seen[i - 1]!)).toBe(true);
  });

  const CHOICE_SOURCE = `
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  options {
    choice.0 { text }
    choice.1 { text }
  }
  talkbox { content #kind=action #clear { text } }
}

scene start
  Before.

  The gate.
  choose
    * [Pay.]
      Paid.
    * [Climb.]
      Climbed.
  end
end
`;

  test("choosing a choice drops every choice's saved text and its write stamp", async () => {
    const h = createHarness(CHOICE_SOURCE);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    let menu: any;
    for (let beat = h.nextBeat(); beat && !menu; beat = h.nextBeat()) {
      const coordinator = new Coordinator(h.game, beat);
      await flushMicrotasks(20);
      if (beat.choices?.length) {
        menu = coordinator;
      }
    }
    expect(menu).toBeDefined();
    const line = ui.state.textLine;
    for (const target of ["choice 0", "choice 1"]) {
      expect(ui.state.text?.[target], target).toBeDefined();
      expect(ui.state.textWritten?.[target], target).toBe(line);
    }
    menu.choose(0);
    for (const target of ["choice 0", "choice 1"]) {
      expect(ui.state.text?.[target], target).toBeUndefined();
      expect(ui.state.textWritten?.[target], target).toBeUndefined();
    }
  });

  test("rolling back from a choice menu leaves the destination's line stamps as they were saved", async () => {
    const h = createHarness(CHOICE_SOURCE);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.game.context.system.previewing = undefined;
    h.game.start();
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) {
        h.game.update({ deltaMS: 10000 } as any);
        await flushMicrotasks(30);
      }
    };
    const stampsNow = () =>
      JSON.parse(JSON.stringify([ui.state.textLine, ui.state.textWritten, ui.state.textCleared]));
    await settle();
    expect(ui.state.text?.action?.map((s: any) => s.text).join("")).toBe("Before.");
    const saved = stampsNow();
    for (let i = 0; i < 8 && choicesOf(h.game.vm).length === 0; i += 1) {
      h.game.clickedToContinue();
      await settle();
    }
    expect(choicesOf(h.game.vm).length).toBeGreaterThan(0);
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    expect(stampsNow()).toEqual(saved);
  });

  test("previewing a line past a choice menu leaves no choice to put back on a restore", async () => {
    const source = `${CHOICE_SOURCE}
scene elsewhere
  Elsewhere.
end
`;
    const lineOf = (text: string) => source.split("\n").findIndex((l) => l.includes(text));
    const writes = (from: number) =>
      flattenMessages(h.messages.slice(from))
        .filter((m: any) => m?.method === "ui/write-text")
        .map((m: any) => (m.params?.instructions ?? []).map((e: any) => e.text ?? "").join(""))
        .filter(Boolean);
    const h = createHarness(source);
    await h.ready;
    expect(h.errors).toEqual([]);
    await h.preview(lineOf("  choose"));
    await flushMicrotasks(30);
    expect(writes(0)).toContain("Pay.");
    await h.preview(lineOf("Elsewhere."));
    await flushMicrotasks(30);
    const offset = h.messages.length;
    await h.game.module.ui.onRestore();
    await flushMicrotasks(30);
    expect(writes(offset).filter((t) => t === "Pay." || t === "Climb.")).toEqual([]);
  });

  test.each([
    ["with its line stamps", false],
    ["without line stamps", true],
  ])(
    "a save %s keeps an earlier line on an element without #clear that another name wrote when the game resumes",
    async (_, unstamped) => {
      const source = `${SHARED_PREFIX}
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    note.told { text }
    content #kind=dialogue #clear { text }
  }
}

scene start
  @told: Keep this action.

  HERO: Current dialogue.

  HERO: Later dialogue.
end
`;
      const settle = async (h: ReturnType<typeof createHarness>) => {
        for (let i = 0; i < 5; i += 1) {
          h.game.update({ deltaMS: 10000 } as any);
          await flushMicrotasks(30);
        }
      };
      const original = createHarness(source);
      await original.ready;
      expect(original.errors).toEqual([]);
      original.game.context.system.previewing = undefined;
      original.game.start();
      await settle(original);
      original.game.clickedToContinue();
      await settle(original);
      const save = JSON.parse(original.game.saveHere()!.data);
      expect(save.modules.ui.text.told.map((s: any) => s.text).join("")).toBe("Keep this action.");
      expect(save.modules.ui.text.dialogue.map((s: any) => s.text).join("")).toBe("Current dialogue.");
      if (unstamped) {
        delete save.modules.ui.textLine;
        delete save.modules.ui.textWritten;
        delete save.modules.ui.textCleared;
      }
      const h = createHarness(source, 0, {
        beforeConnect: (game) => {
          expect(game.loadToResume(JSON.stringify(save))).toBe(true);
        },
      });
      await h.ready;
      h.game.context.system.previewing = undefined;
      h.game.start();
      await settle(h);
      const actionWrites = flattenMessages(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && m.params?.target === "told")
        .map((m: any) => m.params.instructions.map((e: any) => e.text ?? "").join(""));
      expect(actionWrites).toContain("Keep this action.");
    },
  );

  test("a stream's templates leave an element of the same name outside the stream on screen", async () => {
    const h = createHarness(`${SHARED_PREFIX}
replace layout main {
  content #kind=action { text "Ready" }
  stream {
    template #kind=action { text }
  }
}

override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox { content #kind=dialogue #clear { text } }
}

scene start
  HERO: Hello.
end
`);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    const ids: string[] = ui.findIds("action");
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.map((id) => displayOf(h.messages, id))).not.toContain("none");
  });

  test("rolling back puts back the text a shared element held through a line that wrote elsewhere, and rolling forward puts back the later line", async () => {
    const h = createHarness(`define character.HERO {
  name = "HERO"
}

replace layout main {
  talkbox {
    decorative.said.told { text "Default" }
    content #kind=title { text "Title" }
  }
}

scene start
  @told: Before.

  ^: Interlude

  @said: Current.

  @told: After.
end
`);
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.game.context.system.previewing = undefined;
    h.game.start();
    const settleBeat = async () => {
      for (let i = 0; i < 5; i += 1) {
        h.game.update({ deltaMS: 10000 } as any);
        await flushMicrotasks(30);
      }
    };
    await settleBeat();
    h.game.clickedToContinue();
    await settleBeat();
    expect(ui.state.text?.told?.map((s: any) => s.text).join("")).toBe("Before.");
    h.game.clickedToContinue();
    await settleBeat();
    h.reset();
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    const written = flattenMessages(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params?.target === "told")
      .map((m: any) => m.params.instructions.map((e: any) => e.text ?? "").join(""));
    expect(written).toContain("Before.");
    h.reset();
    const forward = await h.game.rollForward("beat");
    expect(forward.moved).toBe(true);
    const ahead = flattenMessages(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params?.target === "said")
      .map((m: any) => m.params.instructions.map((e: any) => e.text ?? "").join(""));
    expect(ahead).toContain("Current.");
  });

  test("a restore puts back only the newest line's text on an element two targets share", async () => {
    const { ui, restored } = await playThenRestore(`
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    decorative.said.told {
      text "Says:"
    }
  }
}
`);
    expect(ui.findIds("said")).toEqual(ui.findIds("told"));
    expect(restored).toEqual([{ target: "said", text: "Current." }]);
  });

  test("a restore keeps a target's text on its own element when another element carries both names", async () => {
    const { ui, restored } = await playThenRestore(`
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox {
    solo_said.said { text "Dialogue" }
    solo_told.told { text "Action" }
    decorative.said.told { text "Decoration" }
  }
}
`);
    expect(ui.findIds("said")).not.toEqual(ui.findIds("told"));
    expect(restored).toEqual(
      expect.arrayContaining([
        { target: "told", text: "Before." },
        { target: "said", text: "Current." },
      ]),
    );
    expect(restored).toHaveLength(2);
  });

  test("a restore puts back only the newest line's text on a shared element inside a component", async () => {
    const { ui, restored } = await playThenRestore(`
component shared_box {
  decorative.said.told { text "Says:" }
}

override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox { shared_box }
}
`);
    expect(ui.findIds("said").length).toBeGreaterThan(0);
    expect(ui.findIds("said")).toEqual(ui.findIds("told"));
    expect(restored).toEqual([{ target: "said", text: "Current." }]);
  });

  test("a restore puts nothing back on a #clear element a later line emptied, whichever name wrote it", async () => {
    const { ui, restored } = await playThenRestore(
      `
override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  talkbox { decorative.said.told #clear { text } }
}
`,
      `
scene start
  @told: Before.

  [[show backdrop SKY]]
end
`,
    );
    expect(ui.getTransientTargets()).toContain("decorative said told");
    expect(restored).toEqual([]);
  });
});
