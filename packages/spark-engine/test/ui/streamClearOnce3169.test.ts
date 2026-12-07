import { describe, expect, test } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const DEFS = `define RAFFLES as character with
  name = "RAFFLES"
end

define BUNNY as character with
  name = "BUNNY"
end

layout phone {
  thread {
    stream {
      dialogue.bubble { text }
    }
  }
}

style bubble {
  transition = layout 0.38s
  @initial { opacity = 0 }
  @hide { opacity = 0; transition-duration = 0.22s }
}
`;

const story = (settings: string, lines: string) => `${DEFS}
stream phone {
  advance = auto
  pause = 0.2s
  stack = bottom
${settings}
}

scene start
  [[open phone]]
${lines}
end
`;

const RUNS = (carry: number) =>
  story(
    `  clear = run\n  carry = ${carry}`,
    "  RAFFLES: one\n  RAFFLES: two >\n  BUNNY: three\n  BUNNY: four >",
  );

const CLEARED = story(
  "  carry = 1",
  "  RAFFLES: one\n  RAFFLES: two >\n  [[clear phone]] BUNNY: three\n  BUNNY: four >",
);

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const mountOf = (h: Harness): any => (h.game.module.ui.streams as any)._mounted.get("phone/0")?.[0];

const rootsOf = (h: Harness, view: any): any[] => (h.game.module.ui as any).collectNodes(view.group);

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const lastSent = (h: Harness, id: string, field: "style" | "attributes", key: string) => {
  let value: unknown;
  for (const m of wire(h.messages)) {
    if (
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.element === id &&
      m.params[field] &&
      key in m.params[field]
    ) {
      value = m.params[field][key];
    }
  }
  return value;
};

const said = (h: Harness, root: any): string => {
  const entries = h.game.module.ui.streams.entries("phone");
  const view = mountOf(h).entries.findIndex((v: any) => rootsOf(h, v).includes(root));
  return (entries[view]?.text["dialogue"] ?? []).map((event) => event.text).join("");
};

const entryRoots = (h: Harness): any[] =>
  mountOf(h).entries.flatMap((view: any) => rootsOf(h, view));

const placed = (h: Harness): string[] =>
  (mountOf(h).element.children as any[])
    .filter((child) => entryRoots(h).includes(child))
    .map((root, index) => ({
      text: said(h, root),
      index,
      hidden: lastSent(h, root.id, "style", "visibility") === "hidden",
      reserved: lastSent(h, root.id, "attributes", "data-stream-reserved") != null,
    }))
    .sort((a, b) => Number(b.reserved) - Number(a.reserved) || a.index - b.index)
    .map((entry) => (entry.hidden ? `(${entry.text})` : entry.text));

const idOf = (h: Harness, text: string): string =>
  entryRoots(h).find((root) => said(h, root) === text)!.id;

const motions = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects);

const beatOf = (h: Harness, find: (m: any) => boolean): number =>
  h.messages.findIndex((m: any) => wire([m]).some(find));

const typedWrites = (h: Harness, text: string) =>
  wire(h.messages).filter(
    (m: any) =>
      m?.method === "ui/write-text" &&
      !m.params.held &&
      m.params.instructions.map((i: any) => i.text).join("") === text,
  );

const createdIn = (h: Harness, id: string): number =>
  beatOf(h, (m) => m?.method === "ui/create" && m.params?.element === id);

async function tick(h: Harness, ms: number) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(5);
}

async function settle(h: Harness) {
  for (let i = 0; i < 6; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(30);
  }
}

async function start(source: string) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game: Game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  return h;
}

async function reach(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await settle(h);
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
}

async function waitAtEnd(h: Harness) {
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    await settle(h);
    await tick(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
  await settle(h);
}

async function press(h: Harness) {
  coordinator(h)?.onMessage(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await tick(h, 0);
}

async function clearFrom(source: string) {
  const h = await start(source);
  await reach(h, "two");
  await waitAtEnd(h);
  h.reset();
  await press(h);
  expect(shown(h)).toBe("three");
  for (let i = 0; i < 10; i += 1) {
    await tick(h, 0);
  }
  return h;
}

describe("a clear in a stream with `stack = bottom` (I-3169)", () => {
  test.each([
    ["`clear = run` and `carry = 1`", RUNS(1)],
    ["`[[clear phone]]` and `carry = 1`", CLEARED],
  ])("with %s the leaving entries' motion ends, then the carried entry moves once to the place above the first line's room, then the first line starts", async (_, source) => {
    const h = await clearFrom(source);
    const two = idOf(h, "two");

    expect(motions(h).map((m: any) => m.presence)).toEqual(["hide"]);
    expect(placed(h)).toEqual(["two"]);
    expect(mountOf(h).entries).toHaveLength(1);
    expect(lastSent(h, two, "attributes", "data-carried")).toBeUndefined();
    expect(lastSent(h, two, "attributes", "data-latest")).toBeUndefined();
    const ui = h.game.module.ui as any;
    const carriedRoot = entryRoots(h)[0];
    ui.streams.remounted((el: any) => ui.isWithin(el, carriedRoot));
    await flushMicrotasks(10);
    expect(lastSent(h, two, "attributes", "data-carried")).toBeUndefined();

    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(40);
    const [leaving] = motions(h);
    const removed = beatOf(h, (m) => m?.method === "ui/destroy" && m.params?.element === leaving.element);
    expect(removed).toBeGreaterThan(-1);
    const three = idOf(h, "three");
    const four = idOf(h, "four");
    expect(createdIn(h, three)).toBe(removed);
    expect(createdIn(h, four)).toBe(removed);
    expect(beatOf(h, (m) => m?.params?.element === two && m.params?.attributes?.["data-carried"] === "")).toBe(removed);
    expect(beatOf(h, (m) => m?.params?.element === two && m.params?.attributes?.["data-latest"] === null)).toBe(removed);
    expect(beatOf(h, (m) => m?.params?.element === three && m.params?.attributes?.["data-latest"] === "")).toBe(removed);
    expect(placed(h)).toEqual(["(four)", "two", "three"]);
    expect(motions(h).map((m: any) => m.presence)).toEqual(["hide"]);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(typedWrites(h, "three")).toEqual([]);

    h.releaseLayout([two]);
    await flushMicrotasks(40);
    expect(motions(h).slice(1)).toEqual([{ element: three, presence: "show" }]);
    expect(placed(h)).toEqual(["(four)", "two", "three"]);
    expect(typedWrites(h, "three")).toEqual([]);

    h.releasePresence();
    await flushMicrotasks(40);
    for (let i = 0; i < 3; i += 1) {
      await tick(h, 100);
    }
    expect(typedWrites(h, "three").length).toBeGreaterThan(0);

    await reach(h, "four");
    await waitAtEnd(h);
    expect(placed(h)).toEqual(["two", "three", "four"]);
  });

  test("with `carry = 2` both carried entries sit above the first line's room, in line order", async () => {
    const h = await clearFrom(
      story("  clear = run\n  carry = 2", "  RAFFLES: zero\n  RAFFLES: one\n  RAFFLES: two >\n  BUNNY: three\n  BUNNY: four >"),
    );
    expect(placed(h)).toEqual(["one", "two"]);
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(40);
    expect(placed(h)).toEqual(["(four)", "one", "two", "three"]);
    await reach(h, "four");
    await waitAtEnd(h);
    expect(placed(h)).toEqual(["one", "two", "three", "four"]);
  });

  test("with `stack = top` the next run's entries also enter only once the leaving ones are removed", async () => {
    const h = await clearFrom(
      story("  clear = run\n  carry = 1\n  stack = top", "  RAFFLES: one\n  RAFFLES: two >\n  BUNNY: three\n  BUNNY: four >").replace(
        "  stack = bottom\n",
        "",
      ),
    );
    expect(placed(h)).toEqual(["two"]);
    expect(mountOf(h).entries).toHaveLength(1);
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(40);
    const [leaving] = motions(h);
    const removed = beatOf(h, (m) => m?.method === "ui/destroy" && m.params?.element === leaving.element);
    expect(createdIn(h, idOf(h, "three"))).toBe(removed);
    expect(placed(h)).toEqual(["two", "three", "(four)"]);
  });
});

describe("a clear whose first line continues the carried entry, in a stream with `stack = bottom` (I-3169)", () => {
  test("keeps the carried entry's root through the leave and writes the continuation into it once the leaving entries are removed", async () => {
    const h = await start(
      story("  carry = 1", "  RAFFLES: one\n  RAFFLES: two\n  BUNNY: kept .. >\n  [[clear phone]] BUNNY: .. and more"),
    );
    await reach(h, "kept");
    await waitAtEnd(h);
    const kept = idOf(h, "kept");
    h.reset();
    await press(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 0);
    }
    expect(mountOf(h).entries).toHaveLength(1);
    expect(entryRoots(h).map((root) => root.id)).toEqual([kept]);
    expect(lastSent(h, kept, "attributes", "data-carried")).toBeUndefined();
    expect(typedWrites(h, "kept and more")).toEqual([]);

    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(40);
    const removed = beatOf(h, (m) => m?.method === "ui/destroy" && m.params?.element !== kept);
    expect(removed).toBeGreaterThan(-1);
    expect(entryRoots(h).map((root) => root.id)).toEqual([kept]);
    expect(beatOf(h, (m) => m?.method === "ui/destroy" && m.params?.element === kept)).toBe(-1);
    expect(beatOf(h, (m) => m?.params?.element === kept && m.params?.attributes?.["data-carried"] === "")).toBe(removed);

    await waitAtEnd(h);
    expect(beatOf(h, (m) => m?.method === "ui/destroy" && m.params?.element === kept)).toBe(-1);
    expect(typedWrites(h, "kept and more").length).toBeGreaterThan(0);
  });
});

describe("a bottom-stacking stream that clears, in saves, a step back and the preview (I-3169)", () => {
  const SOURCE = story(
    "  clear = run\n  carry = 1",
    "  RAFFLES: one\n  RAFFLES: two >\n  BUNNY: three\n  BUNNY: four\n  BUNNY: five >",
  );

  async function begin(source: string) {
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 10 && !shown(h); i += 1) {
      await tick(h, 0);
    }
    return h;
  }

  async function walkTo(h: Harness, line: string) {
    for (let i = 0; i < 400 && shown(h) !== line; i += 1) {
      if (coordinator(h)?._finishedExecution && !coordinator(h)?._instructions?.auto) {
        await press(h);
      } else {
        await tick(h, 50);
      }
    }
    expect(shown(h)).toBe(line);
  }

  test("a save taken in the second run loads with the carried entry and that run's lines at the bottom and the later lines' room above them", async () => {
    const h = await begin(SOURCE);
    await walkTo(h, "four");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    let resumes = false;
    const loaded = createHarness(SOURCE, 0, {
      autoOpenAll: false,
      beforeConnect: (game: Game) => {
        game.context.system.previewing = undefined;
        resumes = game.loadToResume(saved!.data);
      },
    });
    await loaded.ready;
    expect(resumes).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 20 && !mountOf(loaded); i += 1) {
      await tick(loaded, 0);
    }
    expect(shown(loaded)).toBe("four");
    expect(placed(loaded)).toEqual(["(five)", "two", "three", "four"]);
  });

  test("the preview on a line inside the second run shows the carried entry and the run's lines so far at the bottom, with the later lines' room above them", async () => {
    const at = SOURCE.split("\n").findIndex((text) => text.trim() === "BUNNY: four");
    expect(at).toBeGreaterThan(0);
    const h = createHarness(SOURCE, at, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line: at });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(at);
    await flushMicrotasks(30);
    expect(placed(h)).toEqual(["(five)", "two", "three", "four"]);
  });

  test("a step back from the second run returns to the wait before it with the first page settled", async () => {
    const h = await begin(SOURCE);
    await walkTo(h, "five");
    for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
      await tick(h, 100);
    }
    expect(placed(h)).toEqual(["two", "three", "four", "five"]);
    const moved = await h.game.rollBack("beat");
    await flushMicrotasks(20);
    expect(moved.moved).toBe(true);
    expect(shown(h)).toBe("two");
    expect(placed(h)).toEqual(["one", "two"]);
  });
});

describe("a clear's leave, with entries that remount, a line that is abandoned and a second clear (I-3169)", () => {
  const BOUNDARIES = `define RAFFLES as character with
  name = "RAFFLES"
end

define BUNNY as character with
  name = "BUNNY"
end

store alternate = false

component incoming {
  if alternate then
    dialogue.bubble.alternate {
      text
      continue_indicator { text "continue" }
    }
  else
    dialogue.bubble.original {
      text
      continue_indicator { text "continue" }
    }
  end
}

layout phone {
  stream {
    incoming.dialogue
  }
}

style bubble {
  transition = layout 0.38s
  @hide { opacity = 0; transition-duration = 0.22s }
}

stream phone {
  advance = auto
  pause = 0.2s
  stack = bottom
  carry = 1
}

scene start
  [[open phone]]
  RAFFLES: one
  RAFFLES: two
  BUNNY: kept .. >
  [[clear phone]] BUNNY: .. and more
end
`;

  async function clearAfter(source: string, at: string, before?: (h: Harness) => void) {
    const h = await start(source);
    for (let i = 0; i < 100 && !(shown(h) === at && coordinator(h)?._finishedExecution); i += 1) {
      h.releasePresence();
      h.releaseLayout();
      await tick(h, 100);
    }
    expect(shown(h)).toBe(at);
    expect(coordinator(h)?._finishedExecution).toBe(true);
    before?.(h);
    h.reset();
    await press(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 0);
    }
    expect(h.heldPresence().length).toBeGreaterThan(0);
    return h;
  }

  const remountBranches = async (h: Harness) => {
    (h.game.story as any).variablesState.$("alternate", true);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
  };

  const writtenTo = (h: Harness, id: string): string[] =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && m.params.elements?.includes(id))
      .map((m: any) => m.params.instructions.map((i: any) => i.text).join(""));

  test("a carried entry the next line continues gets its old text on a root that replaces it during the leave", async () => {
    const h = await clearAfter(BOUNDARIES, "kept");
    expect(shown(h)).toBe("kept and more");
    await remountBranches(h);
    const replacement = wire(h.messages).find(
      (m: any) => m?.method === "ui/create" && m.params.name === "dialogue bubble alternate",
    );
    expect(replacement).toBeDefined();
    expect(wire(h.messages).some((m: any) => m?.method === "ui/destroy")).toBe(false);
    expect(writtenTo(h, replacement.params.element)).toContain("kept");
    expect(writtenTo(h, replacement.params.element)).not.toContain("kept and more");
  });

  test("a carried entry that a continuation with another variant will rebuild still gets its old text on a root that replaces it during the leave", async () => {
    const h = await clearAfter(BOUNDARIES.replace("[[clear phone]] BUNNY: .. and more", "[[clear phone]] BUNNY [quiet]: .. and more"), "kept");
    expect(shown(h)).toBe("kept and more");
    await remountBranches(h);
    const replacement = wire(h.messages).find(
      (m: any) => m?.method === "ui/create" && m.params.name === "dialogue bubble alternate",
    );
    expect(replacement).toBeDefined();
    expect(wire(h.messages).some((m: any) => m?.method === "ui/destroy")).toBe(false);
    expect(writtenTo(h, replacement.params.element)).toEqual(["kept"]);
  });

  test("a line that starts while a clear's entries are still leaving does not bring in the next page before they are removed", async () => {
    const h = await clearAfter(BOUNDARIES, "kept");
    const leaving = h
      .heldPresence()
      .flatMap((m: any) => m.params.effects)
      .filter((effect: any) => effect.presence === "hide")
      .map((effect: any) => effect.element);
    expect(leaving.length).toBeGreaterThan(0);
    void (h.game.module.ui as any).beginLine(h.game.context.system.now());
    await flushMicrotasks(30);
    expect(
      wire(h.messages).filter((m: any) => m?.method === "ui/destroy" && leaving.includes(m.params.element)),
    ).toEqual([]);
    expect(
      wire(h.messages).filter((m: any) => m?.method === "ui/update" && m.params.attributes?.["data-carried"] === ""),
    ).toEqual([]);
  });

  test("a continued carried entry takes the next line's saved styles, such as its hidden continue indicator, as the page turns", async () => {
    let indicator = "";
    const h = await clearAfter(BOUNDARIES, "kept", (h) => {
      const ui = h.game.module.ui as any;
      const [kept] = ui.collectNodes(mountOf(h).entries.at(-1).group);
      const [element] = ui.searchForAll(kept, "continue_indicator");
      indicator = element.id;
      expect(lastSent(h, indicator, "style", "opacity")).toBe("1");
    });
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(40);
    expect(lastSent(h, indicator, "style", "opacity")).toBe("0");
  });

  test("an entry carried through two clears keeps its carried mark on a root that replaces it during the second leave", async () => {
    const source = BOUNDARIES.replace("carry = 1", "carry = 2")
      .replace("BUNNY: kept .. >", "BUNNY: kept >")
      .replace("BUNNY: .. and more", "BUNNY: last >\n  [[clear phone]] RAFFLES: next");
    const h = await clearAfter(source, "kept");
    for (let i = 0; i < 100 && !(shown(h) === "last" && coordinator(h)?._finishedExecution); i += 1) {
      h.releasePresence();
      h.releaseLayout();
      await tick(h, 100);
    }
    expect(shown(h)).toBe("last");
    const ui = h.game.module.ui as any;
    const kept = ui.collectNodes(mountOf(h).entries[1].group)[0].id;
    expect(lastSent(h, kept, "attributes", "data-carried")).toBe("");
    h.reset();
    await press(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 0);
    }
    expect(shown(h)).toBe("next");
    expect(h.heldPresence().length).toBeGreaterThan(0);
    await remountBranches(h);
    const replacement = wire(h.messages).find(
      (m: any) =>
        m?.method === "ui/create" &&
        m.params.name === "dialogue bubble alternate" &&
        writtenTo(h, m.params.element).includes("kept"),
    )?.params.element;
    expect(replacement).toBeDefined();
    expect(replacement).not.toBe(kept);
    expect(lastSent(h, replacement, "attributes", "data-carried")).toBe("");
  });
});
