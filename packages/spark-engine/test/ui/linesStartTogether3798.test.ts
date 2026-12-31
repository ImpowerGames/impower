import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";
import { defineHeader } from "@impower/sparkdown/test/amendedHeaders";

const PICTURES = ["mia@happy", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const fades = (...names: string[]) =>
  names
    .map(
      (name) => `${defineHeader(`style.${name}`)} {
  opacity = 1
  transition = "opacity 0.3s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`,
    )
    .join("\n");

const NO_BOX = `override config.ui {
  layouts_initial = { }
}
`;

const CAST = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

${fades("actor")}

replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
}
replace layout main {
  caption #clear { text }
}
`;

const CAST_AND_PANELS = `override config.ui {
  layouts_initial = { "main", "menu" }
}

${CAST}
${fades("menu", "notes")}

layout menu {
  text "Menu"
}

layout notes {
  text "Notes"
}
`;

const PAIR = `${NO_BOX}
${fades("thought", "aside")}

replace layout main {
  thought #clear { text }
  aside #clear { text }
  caption #clear { text }
}
`;

const BRANCH = `${NO_BOX}
store shown = false

${fades("badge", "plate")}

replace layout main {
  if shown then
    badge { text "!" }
  else
    plate { text "?" }
  end
  caption #clear { text }
}
`;

const MATCH = `${NO_BOX}
store place = "inside"

${fades("lamp", "moon")}

replace layout main {
  match place do
    case "inside"
      lamp { text "Lamp" }
    case "outside"
      moon { text "Moon" }
  end
  caption #clear { text }
}
`;

const LIST = `${NO_BOX}
store items = {1, 2, 3}

function swap()
  items = {4}
end

${fades("item")}

replace layout main {
  for n in items do
    item { text "{n}" }
  end
  caption #clear { text }
}
`;

const PANEL = `override config.ui {
  layouts_initial = { "main", "panel" }
}

${fades("panel", "note")}

replace layout main {
  caption #clear { text }
}

layout panel {
  note #clear { text }
}
`;

const NESTED = `${NO_BOX}
${fades("box")}

replace layout main {
  box #clear {
    text
    sub { text }
  }
  caption #clear { text }
}
`;

const RESIZES = `
override style.main {
  transition = "layout 0.2s"
}
`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const effectsOf = (messages: any[]) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects as { element: string; presence: string }[]);

const looks = (messages: any[]) => effectsOf(messages).map(({ element, presence }) => [element, presence]);

const lineBatches = (h: UIHarness) =>
  h.messages.filter((m: any) => m?.method === "ui/batch" && m.params?.beat !== undefined);

const destroyed = (h: UIHarness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/destroy")
    .map((m: any) => m.params.element as string);

const typed = (messages: any[], target = "caption") =>
  wire(messages).filter(
    (m: any) =>
      m?.method === "ui/write-text" &&
      m.params?.target === target &&
      m.params.instructions.length > 0 &&
      !m.params.held,
  );

const letters = (text: string) => [...text].map((letter, i) => ({ text: letter, after: i * 0.05 }));

const words = (text: string) => ({ caption: letters(text) });

const SCENE = `
scene start
  Begin.
end
`;

const open = async (source: string) => {
  const h = createHarness(source + SCENE, 0, {
    reactive: true,
    autoOpenAll: false,
    assets: PICTURES as never,
    holdPresence: true,
    holdWords: true,
    beforeConnect: playing,
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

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

const settle = async (h: UIHarness) => {
  while (h.releasePresence() > 0) {
    await flushMicrotasks(40);
  }
};

const finish = async (h: UIHarness, presence: "show" | "hide") => {
  for (const request of h.heldPresence()) {
    if (request.params.effects.every((effect: any) => effect.presence === presence)) {
      h.game.connection.receive({
        jsonrpc: "2.0",
        id: request.id,
        method: request.method,
        result: request.params.effects.map((effect: any) => effect.element),
      } as never);
    }
  }
  await flushMicrotasks(60);
};

const click = async (coordinator: Coordinator<Game>) => {
  coordinator.onMessage({
    jsonrpc: "2.0",
    method: "event",
    params: { type: "pointerdown", button: 0 },
  } as never);
  coordinator.onUpdate({ deltaMS: 100 } as never);
  await tick(coordinator, 1);
};

const ids = (h: UIHarness, name: string) => (h.game.module.ui as any).findElements(name).map((el: any) => el.id as string) as string[];

interface Swap {
  name: string;
  removes: boolean;
  start: (more?: string) => Promise<{ h: UIHarness; leaving: string[]; line: Record<string, unknown>; arriving: () => string[] }>;
}

const speech = (character: string, picture: string, text: string) => ({
  speaker: { character },
  text: words(text),
  image: { portrait: [{ control: "show", assets: [picture], startsWithLine: true }] },
});

const SWAPS: Swap[] = [
  {
    name: "a cast's entries",
    removes: true,
    start: async (more = "") => {
      const h = await open(CAST + more);
      await play(h, speech("mia", "mia@happy", "One."));
      await settle(h);
      const leaving = ids(h, "actor");
      return { h, leaving, line: speech("sam", "sam@calm", "Two."), arriving: () => ids(h, "actor") };
    },
  },
  {
    name: "a pair of `#clear` elements",
    removes: false,
    start: async (more = "") => {
      const h = await open(PAIR + more);
      await play(h, { text: { thought: letters("Hm."), ...words("One.") } });
      await settle(h);
      return {
        h,
        leaving: ids(h, "thought"),
        line: { text: { aside: [{ text: "Psst." }], ...words("Two.") } },
        arriving: () => ids(h, "aside"),
      };
    },
  },
  {
    name: "the content of an `if`",
    removes: true,
    start: async (more = "") => {
      const h = await open(BRANCH + more);
      await play(h, { text: words("One.") });
      await settle(h);
      const leaving = ids(h, "plate");
      setGlobal(h.game.vm, "shown", true);
      return { h, leaving, line: { text: words("Two.") }, arriving: () => ids(h, "badge") };
    },
  },
  {
    name: "the content of a `match`",
    removes: true,
    start: async (more = "") => {
      const h = await open(MATCH + more);
      await play(h, { text: words("One.") });
      await settle(h);
      const leaving = ids(h, "lamp");
      setGlobal(h.game.vm, "place", "outside");
      return { h, leaving, line: { text: words("Two.") }, arriving: () => ids(h, "moon") };
    },
  },
  {
    name: "the content of a `for`",
    removes: true,
    start: async (more = "") => {
      const h = await open(LIST + more);
      await play(h, { text: words("One.") });
      await settle(h);
      const leaving = ids(h, "item");
      expect(leaving).toHaveLength(3);
      callInStory(h.game, "swap");
      return { h, leaving, line: { text: words("Two.") }, arriving: () => ids(h, "item") };
    },
  },
];

describe("a line starts what it removes and what it adds together (#3798)", () => {
  for (const swap of SWAPS) {
    test(`${swap.name} leave and arrive in the line's first batch`, async () => {
      const { h, leaving, line, arriving } = await swap.start();
      h.reset();
      await play(h, line);
      const [first, ...later] = lineBatches(h);
      expect(looks([first])).toEqual(
        expect.arrayContaining([
          ...leaving.map((id) => [id, "hide"]),
          ...arriving().map((id) => [id, "show"]),
        ]),
      );
      expect(arriving()).not.toEqual(expect.arrayContaining(leaving));
      expect(effectsOf(later)).toEqual([]);
    });

    test(`${swap.name} are gone when their own departure ends, while the arrival still runs`, async () => {
      const { h, leaving, line } = await swap.start();
      h.reset();
      await play(h, line);
      expect(destroyed(h)).toEqual([]);
      await finish(h, "hide");
      if (swap.removes) {
        expect(destroyed(h).sort()).toEqual([...leaving].sort());
      } else {
        const emptied = wire(h.messages).filter(
          (m: any) => m?.method === "ui/update" && leaving.includes(m.params.element) && m.params.style?.display === "none",
        );
        expect(emptied).toHaveLength(1);
      }
    });

    test(`the words start with the line, while ${swap.name} leave and arrive`, async () => {
      const { h, leaving, line } = await swap.start();
      h.reset();
      const coordinator = await play(h, line);
      expect(typed([lineBatches(h)[0]])).toHaveLength(1);
      expect(h.heldPresence().length).toBeGreaterThan(0);
      await finish(h, "show");
      await tick(coordinator, 1);
      expect(typed(h.messages)).toHaveLength(1);
      expect(destroyed(h)).toEqual([]);
      await finish(h, "hide");
      if (swap.removes) {
        expect(destroyed(h).sort()).toEqual([...leaving].sort());
      }
    });

    test(`one click during the typing finishes ${swap.name} that still leave`, async () => {
      const { h, leaving, line } = await swap.start();
      h.reset();
      const coordinator = await play(h, { ...line, end: 5 });
      await finish(h, "show");
      await tick(coordinator, 1);
      expect(typed(h.messages)).toHaveLength(1);
      expect((h.game.module.ui as any).motions._beat).toBeUndefined();
      expect(destroyed(h)).toEqual([]);
      await click(coordinator);
      if (swap.removes) {
        expect(destroyed(h).sort()).toEqual([...leaving].sort());
      }
      expect(typed(h.messages).at(-1)?.params.instant).toBe(true);
      expect((h.game.module.ui as any).timeline._presence[Symbol.iterator]().next().done).toBe(true);
    });

    test(`one click while the words wait for their box finishes ${swap.name} that leave and arrive, and the words are whole`, async () => {
      const { h, leaving, line } = await swap.start(RESIZES);
      h.releaseWords();
      await flushMicrotasks(40);
      h.reset();
      const coordinator = await play(h, line);
      expect(h.heldWords()).toHaveLength(1);
      expect(typed(h.messages)).toEqual([]);
      await click(coordinator);
      if (swap.removes) {
        expect(destroyed(h).sort()).toEqual([...leaving].sort());
      }
      const whole = typed(h.messages).at(-1);
      expect(whole?.params.instructions.map((i: any) => i.text).join("")).toBe("Two.");
      expect(whole?.params.instant).toBe(true);
      expect((h.game.module.ui as any).timeline._presence[Symbol.iterator]().next().done).toBe(true);
    });
  }

  test("each `#clear` element that leaves ends its own departure", async () => {
    const h = await open(PAIR);
    await play(h, { text: { thought: letters("Hm."), aside: letters("Psst."), ...words("One.") } });
    await settle(h);
    const [thought, aside] = [ids(h, "thought"), ids(h, "aside")];
    h.reset();
    await play(h, { text: words("Two.") });
    const held = h.heldPresence().map((request) => request.params.effects.map((effect: any) => effect.element));
    expect(held).toEqual([thought, aside]);
  });

  test("words written to a `#clear` element that is still leaving take the place of its old ones and fade up", async () => {
    const h = await open(PAIR);
    await play(h, { text: { thought: letters("Hm."), ...words("One.") } });
    await settle(h);
    const [thought] = ids(h, "thought");
    await play(h, { text: words("Two.") });
    h.reset();
    await play(h, { text: { thought: [{ text: "So." }], ...words("Three.") } });
    const writes = wire(h.messages).filter((m: any) => m?.method === "ui/write-text" && m.params.elements?.includes(thought));
    expect(writes.map((m: any) => m.params.instructions.map((i: any) => i.text).join(""))).toEqual(["", "So."]);
    expect(effectsOf(h.messages).filter(({ element }) => element === thought)).toEqual([
      { element: thought, presence: "show", returns: true },
    ]);
    await settle(h);
    const displays = wire(h.messages)
      .filter((m: any) => m?.method === "ui/update" && m.params.element === thought && m.params.style)
      .map((m: any) => m.params.style.display);
    expect(displays.at(-1)).toBe(null);
  });

  test("content that a closing layout holds leaves with the layout", async () => {
    const h = await open(PANEL);
    await play(h, { text: { note: letters("Hi."), ...words("One.") } });
    await settle(h);
    const [note] = ids(h, "note");
    const panel = (h.game.module.ui as any)._mountedLayouts.get("panel").element.id as string;
    h.reset();
    await play(h, { text: words("Two."), layout: [{ control: "close", name: "panel" }] });
    expect(looks(h.messages)).toContainEqual([panel, "hide"]);
    expect(looks(h.messages).map(([element]) => element)).not.toContain(note);
  });

  test("a line that changes a speaker and a layout starts both changes together", async () => {
    const h = await open(CAST_AND_PANELS);
    await play(h, speech("mia", "mia@happy", "One."));
    await settle(h);
    const layout = (name: string) => (h.game.module.ui as any)._mountedLayouts.get(name).element.id as string;
    const [mia] = ids(h, "actor");
    const menu = layout("menu");
    h.reset();
    const coordinator = await play(h, {
      ...speech("sam", "sam@calm", "Two."),
      layout: [{ control: "close", name: "menu" }, { control: "open", name: "notes" }],
    });
    const sam = ids(h, "actor").find((id) => id !== mia);
    const notes = layout("notes");
    const started = [[mia, "hide"], [sam, "show"], [ids(h, "portrait").at(-1), "show"], [menu, "hide"], [notes, "show"]];
    expect(looks([lineBatches(h)[0]]).sort()).toEqual([...started].sort());
    expect(looks(h.messages)).toHaveLength(started.length);
    expect(typed([lineBatches(h)[0]])).toHaveLength(1);
    await finish(h, "hide");
    expect(destroyed(h)).toEqual(expect.arrayContaining([mia, menu]));
    expect(looks(h.messages)).toHaveLength(started.length);
    await finish(h, "show");
    await tick(coordinator, 1);
    expect(typed(h.messages)).toHaveLength(1);
  });

  test("words written inside an element that the same line empties wait until it has left", async () => {
    const h = await open(NESTED);
    await play(h, { text: { box: letters("Outer."), sub: letters("Inner."), ...words("One.") } });
    await settle(h);
    const [box] = ids(h, "box");
    h.reset();
    await play(h, { text: { sub: letters("New."), ...words("Two.") } });
    expect(looks(h.messages)).toContainEqual([box, "hide"]);
    const said = () =>
      wire(h.messages)
        .filter((m: any) => m?.method === "ui/write-text" && m.params.target === "sub")
        .map((m: any) => m.params.instructions.map((i: any) => i.text).join(""));
    expect(said()).toEqual([]);
    await finish(h, "hide");
    expect(said().at(-1)).toBe("New.");
  });

  test("a change that no line causes starts both sides in one batch and lifts what leaves", async () => {
    const h = await open(BRANCH);
    await play(h, { text: words("One.") });
    await settle(h);
    const [plate] = ids(h, "plate");
    h.reset();
    setGlobal(h.game.vm, "shown", true);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(60);
    const batches = h.messages.filter((m: any) => effectsOf([m]).length > 0);
    expect(batches).toHaveLength(1);
    expect(effectsOf(batches)).toEqual(
      expect.arrayContaining([
        { element: plate, presence: "hide", lifts: true, removed: true },
        { element: ids(h, "badge")[0], presence: "show" },
      ]),
    );
  });
});
