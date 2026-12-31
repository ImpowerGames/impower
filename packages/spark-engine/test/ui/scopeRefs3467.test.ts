import { describe, expect, test } from "vitest";
import { callInStory } from "../harness/gameUnderTest";
import { watchHeldRefs } from "../harness/heldRefs";
import { coordinator, finishThenPress, tick } from "./harness/reactiveDrivers";
import { compileUI, createHarness, flattenMessages, flushMicrotasks, MAIN_URI, settle, type UIHarness } from "./harness/uiTestHarness";

const STORES = `store hero = {name = "Ada"}
store items = { {name = "sword"}, {name = "shield"} }
store groups = { {name = "front", items = items}, {name = "back", items = items} }
store open = true

function show()
  open = true
end

function hide()
  open = false
end

function empty_items()
  items = {}
end

function other_items()
  items = { {name = "bow"}, {name = "axe"}, {name = "rope"} }
end

function other_hero()
  hero = {name = "Eve"}
end

function empty_groups()
  groups = {}
end

replace component card(who) {
  text "card: {who.name}"
}

component panel(who) {
  if open then
    text "panel: {who.name}"
    slot
  end
}
`;

const START = `
scene start
  hello
end
`;

const shownTexts = (h: UIHarness): string[] => {
  const root = (h.game.module.ui as any)._root;
  const live = new Set<string>();
  const visit = (el: any) => {
    live.add(el.id);
    el.children.forEach(visit);
  };
  visit(root);
  const texts = new Map<string, string>();
  for (const message of flattenMessages(h.messages)) {
    const text = message.params?.content?.text;
    if (typeof text === "string" && live.has(message.params.element)) {
      texts.set(message.params.element, text);
    }
  }
  return [...texts.values()].filter((text) => !["", "■", "▼"].includes(text));
};

const runtimeErrors = (h: UIHarness): string[] =>
  h.messages
    .filter((m: any) => m.method === "game/runtimeError")
    .map((m: any) => String(m.params?.message));

async function connected(source: string, opts: Parameters<typeof createHarness>[2] = {}, stores = STORES) {
  const h = createHarness(stores + source + START, 0, { reactive: true, connect: false, ...opts });
  expect(h.errors).toEqual([]);
  const refs = watchHeldRefs(h.game.vm);
  await h.reconnect();
  await settle(h);
  const ui = h.game.module.ui as any;
  const run = async (name: string) => {
    callInStory(h.game, name);
    ui.refreshLayouts();
    await flushMicrotasks(10);
  };
  return { h, refs, ui, run };
}

describe("a closed scope releases the values it holds at once", () => {
  test.each([
    ["a component", "card(hero)", 1],
    ["a loop", `for it in items do\n      text "{it.name}"\n    end`, 2],
    ["a component inside an element", "box { card(hero) }", 1],
    ["a loop inside an element", `box {\n      for it in items do\n        text "{it.name}"\n      end\n    }`, 2],
    ["a loop inside a component's words", `panel(hero) {\n      for it in items do\n        text "{it.name}"\n      end\n    }`, 3],
  ])("%s in a branch that closes", async (_name, body, holds) => {
    const { h, refs, run } = await connected(`replace layout main {
  text "always"
  if open then
    ${body}
  end
}
`);
    expect(refs.count()).toBe(holds);
    const texts = shownTexts(h);
    await run("hide");
    expect(refs.count()).toBe(0);
    expect(shownTexts(h)).toEqual(["always"]);
    await run("show");
    expect(refs.count()).toBe(holds);
    expect(shownTexts(h).sort()).toEqual(texts.sort());
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
  });

  test("a loop written between a component's braces, when the component's own condition hides it", async () => {
    const { h, refs, run } = await connected(`replace layout main {
  panel(hero) {
    for it in items do
      text "{it.name}"
    end
  }
}
`);
    expect(refs.count()).toBe(3);
    await run("hide");
    expect(refs.count()).toBe(1);
    expect(shownTexts(h)).toEqual([]);
    await run("other_items");
    expect(refs.count()).toBe(1);
    expect(shownTexts(h)).toEqual([]);
    await run("show");
    expect(refs.count()).toBe(4);
    expect(shownTexts(h).sort()).toEqual(["axe", "bow", "panel: Ada", "rope"]);
    expect(refs.refused()).toBe(0);
  });

  test("the loop and the component inside each row of a loop", async () => {
    const { refs, run } = await connected(`replace layout main {
  for group in groups do
    text "{group.name}"
    for it in group.items do
      box { card(it) }
    end
  end
}
`);
    expect(refs.count()).toBe(10);
    await run("empty_groups");
    expect(refs.count()).toBe(0);
    expect(refs.refused()).toBe(0);
  });

  test("the words a loop shows while it is empty", async () => {
    const { refs, run } = await connected(`replace layout main {
  for it in items do
    text "{it.name}"
  else
    card(hero)
  end
}
`);
    expect(refs.count()).toBe(2);
    await run("empty_items");
    expect(refs.count()).toBe(1);
    await run("other_items");
    expect(refs.count()).toBe(3);
    expect(refs.refused()).toBe(0);
  });
});

const FILLED = `replace layout main {
  panel(hero) {
    text "bound: {hero.name}"
    if #items > 2 then
      text "many"
      card(items[1])
    end
    card(hero)
    for it in items do
      text "{it.name}"
    end
  }
}
`;

const FEW = ["bound: Ada", "card: Ada", "panel: Ada", "shield", "sword"];

const MANY = ["axe", "bound: Eve", "bow", "card: Eve", "card: bow", "many", "panel: Eve", "rope"];

describe("everything written between a component's braces stops while its slot is closed", () => {
  test("a binding, a branch, a component and a loop return as the story is then", async () => {
    const { h, refs, run } = await connected(FILLED);
    expect(shownTexts(h).sort()).toEqual(FEW);
    expect(refs.count()).toBe(4);
    for (let i = 0; i < 2; i += 1) {
      await run("hide");
      expect(shownTexts(h)).toEqual([]);
      expect(refs.count()).toBe(1);
      await run("other_items");
      await run("other_hero");
      expect(shownTexts(h)).toEqual([]);
      expect(refs.count()).toBe(1);
      await run("show");
      expect(shownTexts(h).sort()).toEqual(MANY);
      expect(refs.count()).toBe(6);
    }
    await run("empty_items");
    expect(shownTexts(h).sort()).toEqual(["bound: Eve", "card: Eve", "panel: Eve"]);
    expect(refs.count()).toBe(2);
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
  });

  test("a slot shown again before its old words have left has one live copy of them", async () => {
    const { h, refs, ui, run } = await connected(FILLED, { holdPresence: true });
    h.releasePresence();
    await flushMicrotasks(10);
    ui.timeline.moving = () => true;
    ui.timeline.styled = () => true;
    await run("hide");
    expect(refs.count()).toBe(4);
    await run("other_items");
    await run("show");
    expect(refs.count()).toBe(6);
    await run("other_hero");
    h.releasePresence();
    await flushMicrotasks(10);
    expect(shownTexts(h).sort()).toEqual(MANY);
    expect(refs.count()).toBe(6);
    await run("empty_items");
    h.releasePresence();
    await flushMicrotasks(10);
    expect(shownTexts(h).sort()).toEqual(["bound: Eve", "card: Eve", "panel: Eve"]);
    expect(refs.refused()).toBe(0);
  });

  test.each([
    [
      "an element around the slot",
      STORES.replace('    text "panel: {who.name}"\n    slot', '    box {\n      text "panel: {who.name}"\n      slot\n    }'),
      FILLED,
    ],
    [
      "an element inside the braces",
      STORES,
      FILLED.replace("panel(hero) {", "panel(hero) {\n    box {").replace(/\n  \}\n\}\n$/, "\n    }\n  }\n}\n"),
    ],
  ])("with %s, everything in it stops while it leaves", async (_name, stores, source) => {
    expect(stores + source).toContain("box {");
    const { h, refs, ui, run } = await connected(source, { holdPresence: true }, stores);
    h.releasePresence();
    await flushMicrotasks(10);
    ui.timeline.moving = () => true;
    ui.timeline.styled = () => true;
    await run("hide");
    expect(refs.count()).toBe(4);
    h.messages.length = 0;
    await run("other_items");
    await run("other_hero");
    const written = flattenMessages(h.messages).map((message) => message.params?.content?.text);
    expect(written.filter((text) => typeof text === "string")).toEqual([]);
    expect(refs.count()).toBe(4);
    await run("show");
    h.releasePresence();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(6);
    expect(ui.bindings.refs.held).toBe(6);
    expect(refs.refused()).toBe(0);
  });

  test("a save made while the slot is closed loads closed, and opens on the list it saved", async () => {
    const { h, refs, run } = await connected(FILLED);
    await run("hide");
    await run("other_items");
    await run("other_hero");
    const saved = h.game.save();
    await run("empty_items");
    await run("show");
    expect(h.game.load(saved)).toBe(true);
    await h.reconnect();
    await settle(h);
    expect(shownTexts(h)).toEqual([]);
    expect(refs.count()).toBe(1);
    await run("show");
    expect(shownTexts(h).sort()).toEqual(MANY);
    expect(refs.count()).toBe(6);
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
  });
});

const MENU = `replace layout main {
  text "main"
}
layout room {
  card(hero)
  slot { menu | other }
}
layout menu {
  card(hero)
  for it in items do
    text "{it.name}"
  end
}
layout other {
  box { card(hero) }
}
`;

describe("a layout releases the values it holds when it goes", () => {
  test.each([["instantly", true], ["in its own time", false]])("a layout that closes %s", async (_name, instant) => {
    const { refs, ui } = await connected(MENU, { autoOpenAll: false });
    expect(refs.count()).toBe(0);
    await ui.openLayout("menu", undefined, true);
    expect(refs.count()).toBe(4);
    await ui.applyLayoutInstructions([{ control: "open", name: "room", to: ["other"] }], instant);
    expect(refs.count()).toBe(2);
    await ui.closeLayout("room", undefined, instant);
    expect(refs.count()).toBe(0);
    await ui.openLayout("menu", undefined, true);
    expect(refs.count()).toBe(4);
    expect(refs.refused()).toBe(0);
  });

  test("a layout that leaves with a transition holds its values until its elements go", async () => {
    const { h, refs, ui } = await connected(`define style.room {
  (@hide) { opacity = 0 }
}

${MENU}`, { autoOpenAll: false, holdPresence: true });
    await ui.openLayout("menu", undefined, true);
    h.releasePresence();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(4);
    ui.timeline.moving = () => true;
    const closing = ui.closeLayout("room", undefined, false);
    await flushMicrotasks(10);
    expect(h.heldPresence().length).toBe(1);
    expect(refs.count()).toBe(4);
    h.releasePresence();
    await flushMicrotasks(10);
    await closing;
    expect(refs.count()).toBe(0);
  });

  test("a loop that leaves with a transition stops growing and holds its rows until they go", async () => {
    const { h, refs, ui, run } = await connected(`replace layout main {
  panel(hero) {
    for it in items do
      text "{it.name}"
    end
  }
}
`, { holdPresence: true });
    h.releasePresence();
    await flushMicrotasks(10);
    ui.timeline.moving = () => true;
    ui.timeline.styled = () => true;
    await run("hide");
    expect(refs.count()).toBe(3);
    await run("other_items");
    expect(refs.count()).toBe(3);
    h.releasePresence();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(1);
    expect(refs.refused()).toBe(0);
  });
});

describe("a loop that loses one of its rows", () => {
  const ROWS = `replace layout main {
  for it in items do
    text "{it.name}"
    box { card(it) }
  end
}
`;

  const LOSES = STORES.replace("replace component card", `function drop_first()
  items = { items[2] }
end

replace component card`);

  const ROW_LEFT = ["card: shield", "shield"];

  test("releases that row's values at once and keeps the other's", async () => {
    const { h, refs, run } = await connected(ROWS, {}, LOSES);
    expect(refs.count()).toBe(4);
    await run("drop_first");
    expect(shownTexts(h).sort()).toEqual(ROW_LEFT);
    expect(refs.count()).toBe(2);
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
  });

  const leaving = async () => {
    const shown = await connected(ROWS, { holdPresence: true }, LOSES);
    const { h, refs, ui, run } = shown;
    h.releasePresence();
    await flushMicrotasks(10);
    ui.timeline.moving = () => true;
    ui.timeline.styled = () => true;
    await run("drop_first");
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(shownTexts(h).sort()).toEqual(ROW_LEFT);
    expect(refs.count()).toBe(4);
    return shown;
  };

  test("releases that row's values once its elements have left", async () => {
    const { h, refs, ui } = await leaving();
    h.releasePresence();
    await flushMicrotasks(10);
    expect(shownTexts(h).sort()).toEqual(ROW_LEFT);
    expect(refs.count()).toBe(2);
    expect(ui.bindings.refs.held).toBe(2);
    expect(refs.refused()).toBe(0);
  });

  test("releases everything when the game resets while the row is leaving", async () => {
    const { h, refs, ui } = await leaving();
    h.game.reset();
    expect(refs.count()).toBe(0);
    expect(ui.bindings.refs.held).toBe(0);
    h.releasePresence();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(0);
    await h.reconnect();
    await settle(h);
    expect(refs.count()).toBe(4);
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
  });
});

const SHOWN = `replace layout main {
  card(hero)
  for it in items do
    box { card(it) }
  end
}
`;

describe("a rebuilt screen holds what the first one held", () => {
  test("after it connects again", async () => {
    const { h, refs } = await connected(SHOWN);
    expect(refs.count()).toBe(5);
    for (let i = 0; i < 3; i += 1) {
      await h.reconnect();
      await settle(h);
      expect(refs.count()).toBe(5);
    }
    expect(refs.refused()).toBe(0);
  });

  test("after a reset", async () => {
    const { h, refs, ui } = await connected(SHOWN);
    h.game.reset();
    expect(refs.count()).toBe(0);
    expect(ui.bindings.refs.held).toBe(0);
    ui.refreshLayouts();
    expect(refs.count()).toBe(0);
    await h.reconnect();
    await settle(h);
    expect(refs.count()).toBe(5);
    expect(refs.refused()).toBe(0);
    expect(shownTexts(h).sort()).toEqual(["card: Ada", "card: shield", "card: sword"]);
  });

  test("after a save is loaded", async () => {
    const { h, refs, ui, run } = await connected(SHOWN);
    const saved = h.game.save();
    await run("empty_items");
    expect(refs.count()).toBe(1);
    expect(h.game.load(saved)).toBe(true);
    ui.reconciler.refreshAllNext();
    ui.refreshLayouts();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(5);
    await h.reconnect();
    await settle(h);
    expect(refs.count()).toBe(5);
    expect(refs.refused()).toBe(0);
  });

  test.each([
    ["to a scene, which keeps the stores", "  hello", "  world\n", true],
    ["to a layout, which declares the stores again", "  card(hero)", '  text "edited"\n', false],
    ["that adds a store", "store hero", "store extra = 1\n", false],
  ])("after an edit %s", async (_name, at, added, carried) => {
    const { h, refs, ui } = await connected(SHOWN);
    expect(refs.count()).toBe(5);
    const source = STORES + SHOWN + START;
    const { program, compiler } = compileUI(source);
    h.game.updateProgram(program as never);
    await h.reconnect();
    await settle(h);
    expect(refs.count()).toBe(5);
    const line = source.split("\n").findIndex((words) => words.startsWith(at));
    const start = { line, character: 0 };
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [{ range: { start, end: start }, text: added }],
    });
    h.game.updateProgram(compiler.compile({ textDocument: { uri: MAIN_URI } }).program as never);
    expect((h.game as any)._declarationsCarried).toBe(carried);
    await h.reconnect();
    await settle(h);
    expect(refs.count()).toBe(5);
    for (let i = 0; i < 2; i += 1) {
      await h.reconnect();
      await settle(h);
      expect(refs.count()).toBe(5);
    }
    expect(ui.bindings.refs.held).toBe(5);
    expect(shownTexts(h).includes("edited")).toBe(added.includes("edited"));
    expect(refs.refused()).toBe(0);
    expect(ui._mountedLayouts.has("main")).toBe(true);
  });

  test("after the values of layouts opened during a replay are dropped", async () => {
    const { refs, ui } = await connected(SHOWN);
    ui.onReplay();
    ui.mounts.mount(["main"]);
    expect(refs.count()).toBe(10);
    ui.onReplayEnd();
    expect(refs.count()).toBe(5);
    ui.reconciler.refreshAllNext();
    ui.refreshLayouts();
    expect(refs.count()).toBe(5);
    expect(refs.refused()).toBe(0);
  });

  test("a destroyed game holds nothing", async () => {
    const { h, refs } = await connected(SHOWN);
    h.game.destroy();
    expect(refs.count()).toBe(0);
  });
});

const LINES = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

replace layout main {
  stream {
    template.bubble {
      text
      card(hero)
    }
  }
  cast {
    template.actor {
      card(hero)
    }
  }
}
`;

describe("the entries of a stream and the characters of a cast release what they hold", () => {
  test("a stream's entries as they go", async () => {
    const { refs, ui } = await connected(LINES);
    const streams = ui.streams;
    const [key] = [...streams._mounted.keys()] as string[];
    const entry = (id: number) => ({ id, template: 0, text: {} });
    ui._state.streams = { [key!]: { entries: [entry(1), entry(2)], current: 2 } };
    streams.restore();
    expect(refs.count()).toBe(2);
    ui._state.streams[key!].entries = [entry(1)];
    ui._state.streams[key!].current = 1;
    streams.restore();
    expect(refs.count()).toBe(1);
    ui._state.streams[key!] = { entries: [], current: 0, cleared: 1 };
    streams.restore();
    expect(refs.count()).toBe(0);
    expect(refs.refused()).toBe(0);
  });

  test("a cast's characters as they go", async () => {
    const { refs, ui } = await connected(LINES);
    const casts = ui.casts;
    const [key] = [...casts._mounted.keys()] as string[];
    ui._state.casts = { [key!]: { entries: [{ id: 1, speaker: "MIA" }, { id: 2, speaker: "SAM" }] } };
    casts.restore();
    expect(refs.count()).toBe(2);
    ui._state.casts[key!].entries = [{ id: 2, speaker: "SAM" }];
    casts.restore();
    expect(refs.count()).toBe(1);
    ui._state.casts[key!].entries = [];
    casts.restore();
    expect(refs.count()).toBe(0);
    expect(refs.refused()).toBe(0);
  });
});

const WAITING = `define character.MIA {
  name = "MIA"
}

store person = {side = "receive"}
store shows = true

function hide_card()
  shows = false
end

replace component card(who) {
  text "card: {who.side}"
}

component thread(who) {
  stream.lines {
    template.bubble #kind=dialogue #variant={who.side} { text }
  }
}

replace layout dialogue {
  thread(person)
  if shows then
    card(person)
  end
}

scene start
  MIA [receive]: one
  person = {side = "send"}
  MIA [send]: two
  person = {side = "other"}
  MIA [other]: three
end
`;

describe("a line read before it is shown", () => {
  const wordsShown = (h: UIHarness): string =>
    (coordinator(h)?._instructions?.text?.dialogue ?? []).map((event: { text?: string }) => event.text).join("");

  const playing = async () => {
    const h = createHarness(WAITING, 0, { autoOpenAll: false });
    expect(h.errors).toEqual([]);
    const refs = watchHeldRefs(h.game.vm);
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    const ui = h.game.module.ui as any;
    const settleBeat = async () => {
      for (let i = 0; i < 6; i += 1) {
        await tick(h, 0);
      }
    };
    await settleBeat();
    expect(wordsShown(h)).toBe("one");
    expect(h.game.module.interpreter.queuedBeats.length).toBeGreaterThan(0);
    const waiting = [...ui.scopes._ahead].flatMap((reads: any) => reads.bound);
    expect(waiting.length).toBeGreaterThan(0);
    return { h, refs, ui, settleBeat, waiting };
  };

  test("keeps the values it read while other parts of the screen go", async () => {
    const { h, refs, ui, settleBeat, waiting } = await playing();
    const sides = () => waiting.map((env: any) => ui.bindings.entries(env.who));
    const before = sides();
    expect(before.every((entries: unknown[]) => entries.length === 1)).toBe(true);
    const count = refs.count();
    callInStory(h.game, "hide_card");
    ui.refreshLayouts();
    await flushMicrotasks(10);
    expect(refs.count()).toBe(count - 1);
    expect(sides()).toEqual(before);
    for (const words of ["two", "three"]) {
      await finishThenPress(h);
      await settleBeat();
      expect(wordsShown(h)).toBe(words);
    }
    expect(ui.streams.entries("dialogue").map((entry: any) => entry.template ?? -1)).toEqual([0, 0, 0]);
    expect(refs.refused()).toBe(0);
    expect(runtimeErrors(h)).toEqual([]);
    ui.scopes.release();
    expect(refs.count()).toBe(1);
  });

  test("gives them back when the game resets before it is shown", async () => {
    const { h, refs, ui } = await playing();
    h.game.reset();
    expect(refs.count()).toBe(0);
    expect(ui.bindings.refs.held).toBe(0);
  });
});
