import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test } from "vitest";
import { callInStory } from "../harness/gameUnderTest";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { storyWays } from "./harness/storyWays";
import {
  atRest,
  castSource,
  click,
  destroyed,
  fades,
  fadesIn,
  finish,
  ids,
  letters,
  lineBatches,
  NO_BOX,
  openStage,
  play,
  settle,
  slotSource,
  wire,
} from "./harness/swapStage";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

interface Effect {
  element: string;
  presence: "show" | "hide";
  continues?: string;
}

const effects = (messages: any[], presence: Effect["presence"]): Effect[] =>
  wire(messages)
    .filter((message: any) => message?.method === "ui/presence")
    .flatMap((message: any) => message.params.effects as Effect[])
    .filter((effect) => effect.presence === presence);

const shows = (h: UIHarness): Effect[] => effects(h.messages, "show");

const speech = (character: string, picture: string, text: string) => ({
  end: text === LONG ? 4 : 0,
  speaker: { character },
  text: { caption: letters(text) },
  image: { portrait: [{ control: "show", assets: [picture], startsWithLine: true }] },
});

const LONG = "Three is a line that takes much longer to type than the first two did.";

const caption = (text: string) => ({ end: text === LONG ? 4 : 0, text: { caption: letters(text) } });

const layouts = (text: string, ...layout: Record<string, unknown>[]) => ({ ...caption(text), layout });

const branch = (swap = ""): string => `${NO_BOX}
store shown = true

${fadesIn("override style.main", "badge")}

replace layout main {
  spot ${swap} {
    if shown then
      badge { text "!" }
    end
  }
  caption #clear { text }
}
`;

const list = (swap = ""): string => `${NO_BOX}
store items = {1, 2}

function first()
  items = {1}
end

function second()
  items = {2}
end

function third()
  items = {3}
end

${fadesIn("override style.main", "item")}

replace layout main {
  spot ${swap} {
    for n in items do
      item { text "{n}" }
    end
  }
  caption #clear { text }
}
`;

const NESTED = `override config.ui {
  layouts_initial = { "main", "menu", "home", "second" }
}

store shown = true

${fades("home", "settings", "first", "second")}
${fadesIn("define style.menu", "badge")}

replace layout main {
  caption #clear { text }
}

layout menu {
  frame #swap=wait {
    slot { home | settings }
    if shown then
      badge { text "!" }
    end
  }
}

layout home {
  slot { first | second }
}

layout settings {
  text "Settings"
}

layout first {
  text "First"
}

layout second {
  text "Second"
}
`;

const WITHIN = `override config.ui {
  layouts_initial = { "main", "shell", "menu", "home" }
}

store shown = true

${fades("menu", "home", "settings", "other")}
${fadesIn("define style.shell", "badge")}

replace layout main {
  caption #clear { text }
}

layout shell {
  frame #swap=wait {
    slot { menu | other }
    if shown then
      badge { text "!" }
    end
  }
}

layout menu {
  inner #swap=wait {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

layout other {
  text "Other"
}
`;

const MATCH = `${NO_BOX}
store place = "inside"

${fadesIn("override style.main", "lamp", "moon")}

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

const STORY = `${NO_BOX}
define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

define image.RAFFLES {
  src = "https://example.com/raffles.png"
}

define image.BUNNY {
  src = "https://example.com/bunny.png"
}

${fadesIn("override style.stage", "actor")}

replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
      speakername #clear { text }
    }
  }
}

replace layout main {
  content #kind=dialogue #clear { text }
}

scene start
  RAFFLES: Follow me.
  BUNNY: Where to?
  RAFFLES: Through the window.
  BUNNY: Mind the ivy.
end
`;

const loadingStory = (styled: boolean): string => `${NO_BOX}
${styled ? fades("loading") : ""}

replace layout main {
  caption #clear { text }
}

replace layout loading {
  text "Loading"
}

scene start
  Begin.
end
`;

const menuStory = (wait: string): string => `override config.ui {
  layouts_initial = { "main", "menu" }
}

${fades("menu")}

replace layout main {
  content #kind=action #clear { text }
}

layout menu {
  text "Menu"
}

scene start
  One.
  [[close menu ${wait}]]
  [[open menu]]
  Two.
end
`;

const openGame = async (source: string): Promise<UIHarness> => {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdAnimations: true,
    holdWords: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

const finishLine = async (h: UIHarness): Promise<void> => {
  for (let i = 0; i < 60 && !coordinator(h)?._finishedExecution; i += 1) {
    h.releaseWords();
    await tick(h, 100, 20);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
};

const playNext = async (h: UIHarness): Promise<void> => {
  h.reset();
  await press(h, 40);
  for (let i = 0; i < 20 && lineBatches(h).length === 0; i += 1) {
    await tick(h, 0, 40);
  }
};

interface Case {
  name: string;
  source: string;
  begin(h: UIHarness): Promise<unknown>;
  goes(h: UIHarness): Promise<unknown>;
  returns(h: UIHarness): Promise<unknown>;
  standing(h: UIHarness): string[];
}

const setting = (name: string, value: boolean | string, text: string) => (h: UIHarness) => {
  setGlobal(h.game.vm, name, value);
  return play(h, caption(text));
};

const calling = (name: string, text: string) => (h: UIHarness) => {
  callInStory(h.game, name);
  return play(h, caption(text));
};

const one = (h: UIHarness) => play(h, caption("One."));

const CASES: Case[] = [
  {
    name: "a character in a cast",
    source: castSource(""),
    begin: (h) => play(h, speech("mia", "mia@happy", "One.")),
    goes: (h) => play(h, speech("sam", "sam@calm", "Two.")),
    returns: (h) => play(h, speech("mia", "mia@happy", LONG)),
    standing: (h) => ids(h, "actor"),
  },
  {
    name: "the content of an `if`",
    source: branch(),
    begin: one,
    goes: setting("shown", false, "Two."),
    returns: setting("shown", true, LONG),
    standing: (h) => ids(h, "badge"),
  },
  {
    name: "a branch of a `match`",
    source: MATCH,
    begin: one,
    goes: setting("place", "outside", "Two."),
    returns: setting("place", "inside", LONG),
    standing: (h) => ids(h, "lamp"),
  },
  {
    name: "an item of a `for`",
    source: list(),
    begin: calling("first", "One."),
    goes: calling("second", "Two."),
    returns: calling("first", LONG),
    standing: (h) => ids(h, "item"),
  },
  {
    name: "a layout",
    source: slotSource(""),
    begin: one,
    goes: (h) => play(h, layouts("On.", { control: "open", name: "menu", to: ["settings"] })),
    returns: (h) => play(h, layouts(LONG, { control: "open", name: "menu", to: ["home"] })),
    standing: (h) => ids(h, "home"),
  },
];

describe("what comes back while it is leaving turns round (#3805)", () => {
  test("three lines clicked quickly bring the first speaker back in the place of the copy that leaves", async () => {
    const h = await openGame(STORY);
    h.game.start();
    await flushMicrotasks(40);
    await finishLine(h);
    await settle(h);
    const [first] = ids(h, "actor");
    await press(h, 40);
    await finishLine(h);
    expect(effects(h.messages, "hide").map(({ element }) => element)).toContain(first);
    expect(destroyed(h.messages)).toEqual([]);
    await playNext(h);
    const batch = lineBatches(h).find((message) => effects([message], "show").length > 0);
    const back = effects([batch], "show").find(({ continues }) => continues === first);
    expect(back).toBeDefined();
    expect(destroyed([batch])).toContain(first);
    await finishLine(h);
    await settle(h);
    expect(ids(h, "actor")).toEqual([back!.element]);
    expect(atRest(h)).toEqual([]);
  });

  test.each(CASES)("$name that goes, comes back, goes and comes back again is there once each time", async ({ source, begin, goes, returns, standing }) => {
    const h = await openStage(source);
    await begin(h);
    await settle(h);
    let last = standing(h)[0]!;
    expect(last).toBeDefined();
    for (let round = 0; round < 3; round += 1) {
      await goes(h);
      expect(destroyed(h.messages)).not.toContain(last);
      h.reset();
      await returns(h);
      const arrives = shows(h).find(({ continues }) => continues === last);
      expect(arrives).toBeDefined();
      expect(standing(h)).toEqual([arrives!.element]);
      expect(destroyed(h.messages)).toContain(last);
      last = arrives!.element;
    }
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(standing(h)).toEqual([last]);
  });

  test.each(CASES)("$name that comes back with no motion of its own ends the old one", async ({ source, begin, goes, returns, standing }) => {
    const still = source.replaceAll(/^ +\(@initial\) \{ opacity = 0 \}\n/gm, "").replaceAll(/transition = "opacity 0\.3s"\n +\(@hide\) \{ opacity = 0 \}/g, `(@hide) { opacity = 0, transition = "opacity 0.3s" }`);
    expect(still).not.toBe(source);
    const h = await openStage(still);
    await begin(h);
    await settle(h);
    const old = standing(h)[0]!;
    await goes(h);
    h.reset();
    await returns(h);
    expect(destroyed(h.messages)).toContain(old);
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(standing(h)).toHaveLength(1);
    expect(standing(h)).not.toContain(old);
  });

  test.each(CASES)("a click while $name comes back finishes it", async ({ source, begin, goes, returns, standing }) => {
    const h = await openStage(source);
    await begin(h);
    await settle(h);
    const old = standing(h)[0]!;
    await goes(h);
    const line: any = await returns(h);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    await click(line);
    await flushMicrotasks(60);
    expect(atRest(h)).toEqual([]);
    expect(standing(h)).toHaveLength(1);
    expect(standing(h)).not.toContain(old);
  });

  test.each(CASES)("a late and a repeated report about the old one of $name change nothing", async ({ source, begin, goes, returns, standing }) => {
    const h = await openStage(source);
    await begin(h);
    await settle(h);
    const old = standing(h)[0]!;
    await goes(h);
    const hide = h.heldPresence().find((request) => request.params.effects.some(({ element }: Effect) => element === old));
    expect(hide).toBeDefined();
    await returns(h);
    const there = standing(h);
    const told = { jsonrpc: "2.0", id: hide.id, method: hide.method, result: hide.params.effects.map(({ element }: Effect) => element) };
    h.reset();
    for (let again = 0; again < 2; again += 1) {
      h.game.connection.receive(told as never);
      await flushMicrotasks(40);
    }
    expect(destroyed(h.messages)).not.toContain(old);
    expect(standing(h)).toEqual(there);
    await settle(h);
    expect(standing(h)).toEqual(there);
    expect(atRest(h)).toEqual([]);
  });

  test("a report about the old one that never comes holds nothing", async () => {
    const h = await openStage(castSource());
    await play(h, speech("mia", "mia@happy", "One."));
    await settle(h);
    const old = ids(h, "actor")[0]!;
    await play(h, speech("sam", "sam@calm", "Two."));
    const line: any = await play(h, speech("mia", "mia@happy", LONG));
    await finish(h, "show");
    h.releaseWords();
    for (let i = 0; i < 60; i += 1) {
      await flushMicrotasks(20);
      line._onTick?.(100);
    }
    expect(line._finishedExecution).toBe(true);
    expect(ids(h, "actor")).toHaveLength(1);
    expect(ids(h, "actor")).not.toContain(old);
    expect(atRest(h)).toEqual([]);
  });

  test.each(CASES)("$name goes and comes back at once in a game that plays no transitions", async ({ source, begin, goes, returns, standing }) => {
    const h = await openStage(source);
    h.game.context.system.transitions = false;
    await begin(h);
    await settle(h);
    await goes(h);
    await returns(h);
    expect(shows(h).filter(({ continues }) => continues)).toEqual([]);
    expect(standing(h)).toHaveLength(1);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a group that waits does not hold back what continues the only thing it waits for", async () => {
    const h = await openStage(castSource());
    await play(h, speech("mia", "mia@happy", "One."));
    await settle(h);
    const old = ids(h, "actor")[0]!;
    h.reset();
    await play(h, speech("sam", "sam@calm", "Two."));
    const [sam] = ids(h, "actor");
    expect(shows(h).map(({ element }) => element)).not.toContain(sam);
    h.reset();
    await play(h, speech("mia", "mia@happy", LONG));
    const back = shows(h).find(({ continues }) => continues === old);
    expect(back).toBeDefined();
    expect(ids(h, "actor")).toEqual([back!.element]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test.each([
    ["the other one", [1, 0]],
    ["the one that is continued", [0, 1]],
  ])("a group that waits holds back what comes back while something else still leaves it, when %s ends first", async (_, order) => {
    const h = await openStage(list("#swap=wait"));
    await one(h);
    await settle(h);
    const old = ids(h, "item");
    expect(old).toHaveLength(2);
    await calling("third", "Two.")(h);
    h.reset();
    await calling("first", LONG)(h);
    const [back] = ids(h, "item");
    expect(shows(h).map(({ element }) => element)).not.toContain(back);
    expect(destroyed(h.messages).filter((id) => old.includes(id))).toEqual([]);
    for (const at of order) {
      await finish(h, "hide", old[at]);
    }
    await settle(h);
    const starts = shows(h).filter(({ element }) => element === back);
    expect(starts).toHaveLength(1);
    const sent = wire(h.messages);
    const at = (found: (message: any) => boolean) => sent.findIndex(found);
    const started = at((message) => message.method === "ui/presence" && message.params.effects.includes(starts[0]));
    expect(at((message) => message.method === "ui/destroy" && message.params.element === old[0]) < started).toBe(order[0] === 0);
    expect(ids(h, "item")).toEqual([back]);
    expect(destroyed(h.messages).filter((id) => old.includes(id)).sort()).toEqual([...old].sort());
    expect(atRest(h)).toEqual([]);
  });

  test("what was to come back and is taken away before it starts leaves the old one to its motion", async () => {
    const h = await openStage(list("#swap=wait"));
    await one(h);
    await settle(h);
    const old = ids(h, "item");
    await calling("third", "Two.")(h);
    await calling("first", LONG)(h);
    h.reset();
    await calling("third", "Four.")(h);
    expect(destroyed(h.messages).filter((id) => old.includes(id))).toEqual([]);
    const [last] = ids(h, "item");
    await settle(h);
    expect(shows(h).filter(({ element }) => element === last)).toEqual([{ element: last, presence: "show" }]);
    expect(ids(h, "item")).toEqual([last]);
    expect(destroyed(h.messages)).toEqual(expect.arrayContaining(old));
    expect(atRest(h)).toEqual([]);
  });

  test("what came back in a group that waits and was finished by a click leaves with its motion again", async () => {
    const h = await openStage(list("#swap=wait"));
    await one(h);
    await settle(h);
    await calling("third", "Two.")(h);
    const line: any = await calling("first", LONG)(h);
    await click(line);
    await flushMicrotasks(60);
    expect(atRest(h)).toEqual([]);
    const [back] = ids(h, "item");
    h.reset();
    await calling("second", "Four.")(h);
    expect(effects(h.messages, "hide").map(({ element }) => element)).toEqual([back]);
    expect(destroyed(h.messages)).toEqual([]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a layout that comes back inside one that waits to come back leaves with its motion again", async () => {
    const h = await openStage(NESTED);
    const goTo = (text: string, ...to: string[]) => play(h, layouts(text, { control: "open", name: "menu", to }));
    await goTo("One.", "home", "second");
    await settle(h);
    const old = ids(h, "second");
    expect(old).toHaveLength(1);
    await goTo("Two.", "home", "first");
    await goTo("Three.", "settings");
    setGlobal(h.game.vm, "shown", false);
    await goTo("Four.", "home", "first");
    await goTo("Five.", "home", "second");
    const [back] = ids(h, "second");
    expect(back).not.toBe(old[0]);
    expect(shows(h).map(({ element }) => element)).not.toContain(back);
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(ids(h, "second")).toEqual([back]);
    h.reset();
    await goTo("Six.", "home", "first");
    expect(effects(h.messages, "hide").map(({ element }) => element)).toEqual([back]);
    expect(destroyed(h.messages)).toEqual([]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a layout that comes back while the layout in its slot leaves takes over from the old one with all that is in it", async () => {
    const h = await openStage(slotSource("") + fades("menu"));
    await one(h);
    await settle(h);
    const menu = ids(h, "menu")[0]!;
    await play(h, layouts("On.", { control: "open", name: "menu", to: ["settings"] }));
    await play(h, layouts("On.", { control: "close", name: "menu" }));
    h.reset();
    await play(h, layouts(LONG, { control: "open", name: "menu", to: ["home"] }));
    expect(shows(h).map(({ continues }) => continues)).toContain(menu);
    expect(destroyed(h.messages)).toContain(menu);
    const counts = () => ["menu", "home", "settings"].map((name) => ids(h, name).length);
    expect(counts()).toEqual([1, 1, 0]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(counts()).toEqual([1, 1, 0]);
  });

  test("what still leaves inside a layout that is taken over ends with it, at every depth", async () => {
    const leaving = (h: UIHarness) => [...(h.game.module.ui as any).parts.timeline.retiring].map(({ element }: any) => element.id);
    for (const swap of ["", "#swap=wait"]) {
      const h = await openStage(NESTED.replace("#swap=wait", swap) + fades("menu").replace("define", "override"));
      const goTo = (text: string, ...to: string[]) => play(h, layouts(text, { control: "open", name: "menu", to }));
      await goTo("One.", "home", "second");
      await settle(h);
      const olds = ["menu", "home", "second", "badge"].map((name) => ids(h, name)[0]!);
      const [menu] = olds;
      setGlobal(h.game.vm, "shown", false);
      await goTo("Two.", "home", "first");
      await goTo("Three.", "settings");
      await play(h, layouts("Four.", { control: "close", name: "menu" }));
      expect(leaving(h)).toEqual(expect.arrayContaining(olds));
      h.reset();
      await goTo(LONG, "settings");
      expect(shows(h).map(({ continues }) => continues)).toContain(menu);
      expect(leaving(h)).toEqual([]);
      expect(destroyed(h.messages).filter((id) => olds.includes(id)).sort()).toEqual([...olds].sort());
      h.reset();
      await goTo("Six.", "home", "second");
      expect(shows(h).filter(({ continues }) => olds.includes(continues!))).toEqual([]);
      expect(destroyed(h.messages).filter((id) => olds.includes(id))).toEqual([]);
      await settle(h);
      expect(atRest(h)).toEqual([]);
      expect(["menu", "home", "second", "settings"].map((name) => ids(h, name).length)).toEqual([1, 1, 1, 0]);
    }
  });

  test.each([
    ["had no transition", ["menu"], "define style.home"],
    ["was gone first", ["menu", "home"], "override style.home"],
  ])("what still leaves inside a layout that is taken over ends with it when the layout between them %s", async (_, moving, home_) => {
    const source = slotSource("")
      .replace(fades("home", "settings"), `store shown = true\n\n${fades(...moving)}\n${fadesIn(home_, "badge")}`)
      .replace('text "Home"', 'text "Home"\n  if shown then\n    badge { text "!" }\n  end');
    const h = await openStage(source);
    await one(h);
    await settle(h);
    const [menu, home, badge] = ["menu", "home", "badge"].map((name) => ids(h, name)[0]!);
    const leaving = () => [...(h.game.module.ui as any).parts.timeline.retiring].map(({ element }: any) => element.id);
    const toSettings = (text: string) => play(h, layouts(text, { control: "open", name: "menu", to: ["settings"] }));
    setGlobal(h.game.vm, "shown", false);
    await play(h, caption("Two."));
    await toSettings("Three.");
    await play(h, layouts("Four.", { control: "close", name: "menu" }));
    await finish(h, "hide", home);
    expect(leaving()).toEqual(expect.arrayContaining([menu, badge]));
    expect(leaving()).not.toContain(home);
    h.reset();
    await toSettings(LONG);
    expect(shows(h).map(({ continues }) => continues)).toContain(menu);
    expect(leaving()).toEqual([]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(["menu", "home", "badge", "settings"].map((name) => ids(h, name).length)).toEqual([1, 0, 0, 1]);
  });

  test("what comes back in a group that enters while another group is entering takes over in that batch", async () => {
    const h = await openStage(WITHIN);
    const goTo = (text: string, ...to: string[]) => play(h, layouts(text, { control: "open", name: "shell", to }));
    await one(h);
    await settle(h);
    const [menu, home, badge] = ["menu", "home", "badge"].map((name) => ids(h, name)[0]!);
    setGlobal(h.game.vm, "shown", false);
    await goTo("Two.", "menu", "settings");
    await goTo("Three.", "other");
    setGlobal(h.game.vm, "shown", true);
    await play(h, caption("Four."));
    const [back] = ids(h, "badge");
    expect(back).not.toBe(badge);
    await finish(h, "hide", menu);
    expect(destroyed(h.messages)).toEqual([]);
    h.reset();
    await finish(h, "hide", home);
    const batches = h.messages.filter((message: any) => effects([message], "show").some(({ element }) => element === back));
    expect(batches).toHaveLength(1);
    expect(effects(batches, "show").find(({ element }) => element === back)?.continues).toBe(badge);
    expect(destroyed(batches)).toEqual(expect.arrayContaining([home, menu, badge]));
    const sent = wire(batches);
    const shown = sent.findIndex((message: any) => effects([message], "show").some(({ element }) => element === back));
    expect(sent.findIndex((message: any) => destroyed([message]).includes(badge!))).toBeGreaterThan(shown);
    await settle(h);
    expect(atRest(h)).toEqual([]);
    expect(["other", "menu", "badge"].map((name) => ids(h, name).length)).toEqual([1, 0, 1]);
  });

  test("a close and an open on lines of their own overlap, and a close that waits does not", async () => {
    for (const [wait, overlaps] of [["", true], ["wait", false]] as const) {
      const h = await openGame(menuStory(wait));
      h.game.start();
      await flushMicrotasks(40);
      await settle(h);
      const [old] = ids(h, "menu");
      expect(old).toBeDefined();
      await finishLine(h);
      h.reset();
      await press(h, 60);
      let now = 0;
      h.game.context.system.now = () => now;
      const arrives = () => shows(h).find(({ element }) => ids(h, "menu").includes(element));
      for (let i = 0; i < 40 && !arrives(); i += 1) {
        now += 100;
        await tick(h, 100, 40);
        if (!overlaps) {
          await finish(h, "hide");
          h.releaseWords();
        }
      }
      expect(arrives()?.continues).toBe(overlaps ? old : undefined);
      expect(arrives()).toBeDefined();
      await settle(h);
      expect(ids(h, "menu")).toHaveLength(1);
      expect(destroyed(h.messages)).toContain(old);
    }
  });

  test("a layout closed and opened again by the game ends what waited for the close", async () => {
    const h = await openStage(slotSource("") + fades("menu"));
    await settle(h);
    const [old] = ids(h, "menu");
    const { navigator } = (h.game.module.ui as any).parts;
    let closed = false;
    void navigator.closeLayout("menu", { instant: false }).then(() => (closed = true));
    await flushMicrotasks(40);
    void navigator.openLayout("menu", { instant: false });
    await flushMicrotasks(80);
    expect(closed).toBe(true);
    expect(ids(h, "menu")).toHaveLength(1);
    expect(ids(h, "menu")).not.toContain(old);
    await settle(h);
    expect(ids(h, "menu")).toHaveLength(1);
    expect(atRest(h)).toEqual([]);
  });

  test("a layout that the game's own `using` takes out ends with the layout around it when that comes back", async () => {
    const h = await openStage(slotSource("").replace(fades("home", "settings"), fades("menu")), { holdAnimations: true });
    await one(h);
    await settle(h);
    const { navigator } = (h.game.module.ui as any).parts;
    const leaving = () => [...navigator._leaving].map(({ element }: any) => element.id);
    const [home] = ids(h, "home");
    const to = (using?: string) => navigator.applyLayoutInstructions([{ control: "open", name: "menu", to: ["settings"], using }], false);
    void to("fade");
    await flushMicrotasks(40);
    void navigator.closeLayout("menu", { instant: false });
    await flushMicrotasks(40);
    expect(leaving()).toEqual([home]);
    void to();
    await flushMicrotasks(80);
    expect(leaving()).toEqual([]);
    await settle(h);
    expect(["menu", "home", "settings"].map((name) => ids(h, name).length)).toEqual([1, 0, 1]);
    expect(atRest(h)).toEqual([]);
  });

  test.each([undefined, "fade"])("a second load while the loading layout goes ends the first one's wait, with the transition %s", async (transition) => {
    const h = await openGame(loadingStory(!transition));
    const { gameScreens } = h.game.module.ui as any;
    gameScreens.beginLoading(transition);
    await flushMicrotasks(60);
    await settle(h);
    expect(ids(h, "loading")).toHaveLength(1);
    let ended = 0;
    const end = () => void gameScreens.endLoading().then(() => (ended += 1));
    end();
    await flushMicrotasks(60);
    h.flushTimers();
    await flushMicrotasks(60);
    expect(ended).toBe(0);
    gameScreens.beginLoading(transition);
    await flushMicrotasks(60);
    expect(ended).toBe(1);
    expect(ids(h, "loading")).toHaveLength(1);
    end();
    await flushMicrotasks(60);
    h.flushTimers();
    await flushMicrotasks(60);
    await settle(h);
    expect(ended).toBe(2);
    expect(ids(h, "loading")).toEqual([]);
    expect(atRest(h)).toEqual([]);
  });

  test("a step back during the return shows the settled line, and the story plays on", async () => {
    const h = await openGame(STORY);
    h.game.start();
    await flushMicrotasks(40);
    await finishLine(h);
    await settle(h);
    await press(h, 40);
    await finishLine(h);
    await playNext(h);
    expect(shows(h).some(({ continues }) => continues)).toBe(true);
    await h.game.rollBack("beat");
    await flushMicrotasks(80);
    expect(atRest(h)).toEqual([]);
    expect(ids(h, "actor")).toHaveLength(1);
    await finishLine(h);
    await press(h, 40);
    await finishLine(h);
    await settle(h);
    expect(ids(h, "actor")).toHaveLength(1);
    expect(atRest(h)).toEqual([]);
  });

  test("a skip through the return leaves one speaker", async () => {
    const h = await openGame(STORY);
    h.game.start();
    await flushMicrotasks(40);
    await finishLine(h);
    await settle(h);
    for (let i = 0; i < 3; i += 1) {
      h.game.clickedToContinue();
      await tick(h, 0, 60);
    }
    await finishLine(h);
    await settle(h);
    expect(ids(h, "actor")).toHaveLength(1);
    expect(atRest(h)).toEqual([]);
  });

  test("a game that is stopped during the return takes the page's late reports", async () => {
    const h = await openStage(castSource());
    await play(h, speech("mia", "mia@happy", "One."));
    await settle(h);
    await play(h, speech("sam", "sam@calm", "Two."));
    await play(h, speech("mia", "mia@happy", LONG));
    h.game.destroy();
    await expect(settle(h)).resolves.toBeUndefined();
  });

  test("a step back, a loaded save, a resumed game and a preview show the settled cast", async () => {
    const { everyWay } = storyWays();
    const drawn = (h: UIHarness) =>
      (h.game.module.ui as any).casts.entries("stage").map(({ speaker }: any) => speaker);
    const { play: played, after } = await everyWay(STORY, "Through the window.", "Mind the ivy.", (h) => [drawn(h), ids(h, "actor").length]);
    expect([played, after]).toEqual([
      [["RAFFLES"], 1],
      [["BUNNY"], 1],
    ]);
  });
});
