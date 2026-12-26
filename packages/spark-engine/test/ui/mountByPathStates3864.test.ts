import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import {
  close,
  connected,
  elementOf,
  frames,
  hidden,
  keys,
  lines,
  next,
  open,
  scene,
  start,
  ui,
  waitingFor,
  type Harness,
  type HarnessOptions,
} from "./harness/showings";
import { typed } from "./harness/reactiveDrivers";
import type { SlotLists } from "./harness/slotLists";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PLAYING: HarnessOptions = {
  beforeConnect: (game) => {
    game.context.system.previewing = undefined;
  },
};

const FEED = `define character.mia {
  name = "MIA"
}
component feed(who) {
  stream {
    template.dialogue #speaker={who} { text }
  }
}
`;

const PHONE = `layout phone {
  handset { slot }
}
layout chat {
  heading { text "Chat" }
  body { slot }
}
layout room {
  text "Room"
}
layout map {
  text "Map"
}
`;

const MENU = `screen menu {
  panel { slot }
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
`;

describe("a layout that leaves with a written animation (I-3864)", () => {
  const FADE = `define config.ui {
  layouts_initial = {}
}
define animation.fade {
  to { opacity = 0 }
}
`;

  const fading = (e: LayoutInstruction): LayoutInstruction => ({ ...e, using: "fade", over: 1 });

  const drawn = (h: Harness, element: any): boolean => ui(h).findElementById(element.id) !== undefined;

  const showing = async (...opened: LayoutInstruction[]) => {
    const h = await connected(FADE + MENU + PHONE + scene("Hi."), {
      ...PLAYING,
      holdAnimations: true,
      lists: { phone: ["chat", "map"], chat: ["room"] },
    });
    await ui(h).applyLayoutInstructions(opened, true);
    ui(h).setMotion(true);
    return h;
  };

  const during = async (h: Harness, ...instructions: LayoutInstruction[]) => {
    const work: Promise<void> = ui(h).applyLayoutInstructions(instructions, false);
    await flushMicrotasks(20);
    return async () => {
      expect(h.releaseAnimations()).toBeGreaterThan(0);
      await work;
      await flushMicrotasks(20);
    };
  };

  test("can open again in its screen before the animation ends", async () => {
    const h = await showing(open("pause"));
    const before = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("pause")));
    await ui(h).applyLayoutInstructions([open("pause")], true);
    await end();
    expect(keys(h)).toEqual(["menu/pause"]);
    expect(frames(h)).toEqual(["menu"]);
    expect(elementOf(h, "menu/pause")).not.toBe(before);
    expect([before, elementOf(h, "menu/pause")].map((element) => drawn(h, element))).toEqual([false, true]);
  });

  test("can open again in its slot, with what is inside it, before the animation ends", async () => {
    const h = await showing(open("phone"));
    const before = elementOf(h, "phone/chat");
    const end = await during(h, fading(open("phone", "map")));
    expect(keys(h)).toEqual(["phone", "phone/map"]);
    await ui(h).applyLayoutInstructions([open("phone", "chat")], true);
    const again = elementOf(h, "phone/chat");
    await end();
    expect(keys(h)).toEqual(["phone", "phone/chat", "phone/chat/room"]);
    expect(elementOf(h, "phone/chat")).toBe(again);
    expect([before, again].map((element) => drawn(h, element))).toEqual([false, true]);
  });

  test("writes the next lines only in the showing that opened again", async () => {
    const h = await start(
      `${FADE}${FEED}${PHONE}layout talk {
  feed("mia")
}
${scene("[[open phone to talk]] MIA: One.", "MIA: Two.")}`,
      { holdAnimations: true, lists: { phone: ["talk", "map"] } },
    );
    const before = elementOf(h, "phone/talk");
    ui(h).setMotion(true);
    const end = await during(h, fading(open("phone", "map")));
    await ui(h).applyLayoutInstructions([open("phone", "talk")], true);
    const again = elementOf(h, "phone/talk");
    h.reset();
    await next(h);
    const written = (wire(h.messages) as any[])
      .filter(({ method }) => method === "ui/write-text")
      .flatMap(({ params }) => params.elements as string[]);
    expect(written.some((id) => id.startsWith(`${again.id}-`))).toBe(true);
    expect(written.filter((id) => id.startsWith(`${before.id}-`))).toEqual([]);
    await end();
    expect(elementOf(h, "phone/talk")).toBe(again);
  });

  test("keeps the fonts of the showing that opened again", async () => {
    const h = await showing(open("phone"));
    const { assets } = h.game.module;
    const retire = vi.spyOn(assets!, "retireLayout").mockImplementation((_, key) => `pin:${key}`);
    const release = vi.spyOn(assets!, "releaseLayout");
    const released = vi.spyOn(assets!, "releaseRetiredLayout");
    const end = await during(h, fading(open("phone", "map")));
    expect(retire.mock.calls).toEqual([
      ["chat", "phone/chat"],
      ["room", "phone/chat/room"],
    ]);
    expect(released).not.toHaveBeenCalled();
    await end();
    expect(released.mock.calls.flat()).toEqual(["pin:phone/chat", "pin:phone/chat/room"]);
    expect(release).not.toHaveBeenCalled();
  });

  test("keeps its screen until every layout that leaves with it has gone", async () => {
    const h = await showing(open("pause"), open("settings"));
    const [pause, settings] = [elementOf(h, "menu/pause"), elementOf(h, "menu/settings")];
    const end = await during(h, fading(close("menu")));
    expect(keys(h)).toEqual([]);
    expect(frames(h)).toEqual(["menu"]);
    expect([pause, settings].map((element) => drawn(h, element))).toEqual([true, true]);
    await end();
    expect(frames(h)).toEqual([]);
    expect([pause, settings].map((element) => drawn(h, element))).toEqual([false, false]);
  });

  test.each<[string, string, string[], string[]]>([
    ["a line without it", "One.", [], []],
    ["a line that shows it", "[[open pause]] One.", ["menu/pause"], ["menu"]],
  ])("is gone from the page as soon as a step back shows %s", async (_, first, shown, screens) => {
    const h = await start(FADE + MENU + scene(first, "Two."), { holdAnimations: true });
    await next(h);
    await ui(h).applyLayoutInstructions([open("pause"), open("settings")], true);
    const pause = elementOf(h, "menu/pause");
    ui(h).setMotion(true);
    const end = await during(h, fading(close("pause")));
    expect(drawn(h, pause)).toBe(true);
    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(20);
    const after = () => [drawn(h, pause), keys(h), frames(h)];
    expect(after()).toEqual([false, shown, screens]);
    await end();
    expect(after()).toEqual([false, shown, screens]);
  });

  test.each<[string, (h: Harness) => unknown]>([
    ["the game is reset", (h) => h.game.reset()],
    ["the game connects again", (h) => h.reconnect()],
  ])("goes, with its fonts, when %s before the animation ends", async (_, happens) => {
    const h = await showing(open("pause"));
    const { assets } = h.game.module;
    vi.spyOn(assets!, "retireLayout").mockImplementation((_name, key) => `pin:${key}`);
    const released = vi.spyOn(assets!, "releaseRetiredLayout");
    const pause = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("pause")));
    expect(drawn(h, pause)).toBe(true);
    await happens(h);
    expect(drawn(h, pause)).toBe(false);
    expect(released.mock.calls).toEqual([["pin:menu/pause"]]);
    await end();
    expect(released).toHaveBeenCalledTimes(1);
  });

  test("does not take the same layout from the page of the next connection when the animation ends", async () => {
    const h = await showing(open("pause"));
    const { id } = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("pause")));
    await h.reconnect();
    await flushMicrotasks(10);
    await ui(h).applyLayoutInstructions([open("pause")], true);
    const pause = elementOf(h, "menu/pause");
    expect(pause.id).toBe(id);
    h.reset();
    await end();
    expect(wire(h.messages).filter(({ method }: any) => method === "ui/destroy")).toEqual([]);
    expect(keys(h)).toEqual(["menu/pause"]);
    expect(drawn(h, pause)).toBe(true);
  });

  test("does not hold its screen in a game that was reset before the animation ends", async () => {
    const h = await showing(open("pause"), open("settings"));
    const end = await during(h, fading(close("pause")));
    h.game.reset();
    await ui(h).applyLayoutInstructions([open("pause")], true);
    expect(frames(h)).toEqual(["menu"]);
    await ui(h).applyLayoutInstructions([close("pause")], true);
    expect(frames(h)).toEqual([]);
    await end();
    expect(frames(h)).toEqual([]);
  });

  test.each<[string, LayoutInstruction[], LayoutInstruction, string]>([
    ["a close", [open("phone")], close("phone"), "phone"],
    ["a close of its screen", [open("pause")], close("menu"), "menu/pause"],
    ["a trade in its screen", [open("pause")], open("menu", "settings"), "menu/pause"],
    ["a turn of its slot", [open("phone")], open("phone", "map"), "phone/chat"],
  ])("goes at once when %s is written again without the animation", async (_, opened, move, key) => {
    const h = await showing(...opened);
    const element = elementOf(h, key);
    const end = await during(h, fading(move));
    expect(drawn(h, element)).toBe(true);
    await ui(h).applyLayoutInstructions([move], true);
    expect(drawn(h, element)).toBe(false);
    const after = [keys(h), frames(h)];
    await end();
    expect([keys(h), frames(h)]).toEqual(after);
  });

  test("may lose the layout around it before the animation ends", async () => {
    const h = await showing(open("phone"));
    const chat = elementOf(h, "phone/chat");
    const end = await during(h, fading(open("phone", "map")));
    await ui(h).applyLayoutInstructions([close("phone")], true);
    await end();
    expect(keys(h)).toEqual([]);
    expect(drawn(h, chat)).toBe(false);
    expect(h.errors).toEqual([]);
  });
});

describe("a step back while a layout waits on its fonts (I-3864)", () => {
  test.each(["chat", "map"])("shows the phone with the %s that the earlier line had", async (first) => {
    const h = await start(
      `${FEED}layout phone {
  handset { slot }
}
layout chat {
  feed("mia")
}
layout map {
  text "Map"
}
scene start
  [[open phone to ${first}]] MIA: Pick.
  choose
    + [Go]
      [[close phone]] MIA: Closed.
      [[open phone to chat]] MIA: Reopened.
  end
end
`,
      { lists: { phone: ["chat", "map"] } },
    );
    const standing = ["phone", `phone/${first}`];
    const shown = () => keys(h).filter((key) => key.startsWith("phone"));
    expect(shown()).toEqual(standing);
    await next(h);
    h.game.chosePathToContinue(0);
    await flushMicrotasks(20);
    await typed(h);
    expect(shown()).toEqual([]);
    const ready = waitingFor(h, "chat");
    void next(h);
    await flushMicrotasks(20);
    const waiting = elementOf(h, "phone");
    expect(hidden(h, waiting)).toBe(true);
    const back = h.game.rollBack("choice");
    await flushMicrotasks(20);
    await ready("chat");
    expect(await back).toMatchObject({ moved: true });
    await flushMicrotasks(20);
    expect(shown()).toEqual(standing);
    expect(standing.map((key) => hidden(h, elementOf(h, key)))).toEqual([false, false]);
    expect(ui(h).findElementById(waiting.id)).toBeUndefined();
    expect(ui(h).navigator.waiting).toBe(false);
  });
});

describe("a layout inside a layout that joins a screen (I-3864)", () => {
  test("starts afresh when one line leaves the layout around it and comes back", async () => {
    const h = await start(
      `${FEED}screen menu {
  panel { slot }
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  tabs { slot }
}
layout sound {
  feed("mia")
}
${scene(
  "[[open menu to settings to sound]] MIA: One.",
  "MIA: Two.",
  "[[open menu to pause]] [[open menu to settings to sound]] MIA: Three.",
)}`,
      { lists: { settings: ["sound"] } },
    );
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["One.", "Two."]);
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["Three."]);
  });
});

describe("an open that waits on its fonts (I-3864)", () => {
  const SOURCE = `define config.ui {
  layouts_initial = {}
}
${MENU}${PHONE}${scene("Hi.")}`;

  const waiting = async (name: string, ...inside: string[]) => {
    const h = await connected(SOURCE, { ...PLAYING, lists: { phone: ["chat", "map"] } });
    const ready = waitingFor(h, name);
    const [first, ...to] = [...inside, name];
    const opening: Promise<void> = ui(h).applyLayoutInstructions([open(first!, ...to)], true);
    await flushMicrotasks(5);
    expect(ui(h).navigator.waiting).toBe(true);
    return { h, ready, opening };
  };

  test.each<[string, (h: Harness) => unknown, string[]]>([
    ["the game is reset", (h) => h.game.reset(), []],
    ["the game connects again", (h) => h.reconnect(), ["phone", "phone/chat"]],
  ])("lets go of what was made ready for it when %s", async (_, happens, shown) => {
    const h = await connected(
      `define config.ui {
  layouts_initial = {}
}
${FEED}layout phone {
  handset { slot }
}
layout chat {
  feed("mia")
}
${scene("Hi.")}`,
      { ...PLAYING, lists: { phone: ["chat"] } },
    );
    const released = vi.spyOn(h.game.module.assets!, "releaseLayout");
    const ready = waitingFor(h, "chat");
    ui(h).premountOpened([open("phone")]);
    const phone = elementOf(h, "phone");
    const opening: Promise<void> = ui(h).applyLayoutInstructions([open("phone")], true);
    await flushMicrotasks(5);
    expect(released).not.toHaveBeenCalled();
    const happened = happens(h);
    await flushMicrotasks(5);
    expect(ui(h).findElementById(phone.id)).toBeUndefined();
    expect(released.mock.calls.flat()).toEqual(["phone", "phone/chat"]);
    await ready("chat");
    await Promise.all([opening, happened]);
    expect(keys(h)).toEqual(shown);
    expect(shown.map((key) => hidden(h, elementOf(h, key)))).toEqual(shown.map(() => false));
    expect(released).toHaveBeenCalledTimes(2);
  });

  test("mounts nothing in a game that was reset meanwhile", async () => {
    const { h, ready, opening } = await waiting("chat", "phone");
    h.game.reset();
    expect(ui(h).navigator.waiting).toBe(false);
    await ready("chat");
    await opening;
    expect(keys(h)).toEqual([]);
  });

  test("holds neither the game nor its screen once the game has connected again", async () => {
    const { h, ready, opening } = await waiting("settings");
    vi.mocked(h.game.module.assets!.prepareLayout).mockRestore();
    await h.reconnect();
    await flushMicrotasks(10);
    expect(ui(h).navigator.waiting).toBe(false);
    await ui(h).applyLayoutInstructions([open("pause")], true);
    expect(frames(h)).toEqual(["menu"]);
    await ui(h).applyLayoutInstructions([close("pause")], true);
    await ui(h).applyLayoutInstructions([close("settings")], true);
    expect(frames(h)).toEqual([]);
    await ready("settings");
    await opening;
    expect(frames(h)).toEqual([]);
  });
});

describe("a layout made ready while a layout around it is drawn again (I-3864)", () => {
  test.each<[string, SlotLists, string[]]>([
    ["the one", { phone: ["map", "chat"] }, []],
    ["one further out than the one", { phone: ["home"], home: ["map", "chat"] }, ["home"]],
  ])("stays hidden until its fonts are ready when it is %s around it", async (_, lists, between) => {
    const at = ["phone", ...between, "chat"].join("/");
    const h = await connected(
      `store framed = true
${FEED}component wrapper {
  if framed then
    frame { slot }
  else
    banner
  end
}
layout phone {
  wrapper { slot }
}
layout home {
  body { slot }
}
layout map {
  text "Map"
}
layout chat {
  feed("mia")
}
${scene("Hi.")}`,
      { ...PLAYING, lists },
    );
    await ui(h).applyLayoutInstructions([open("phone", ...between, "map")], true);
    const ready = waitingFor(h, "chat");
    const move = [open("phone", ...between, "chat")];
    ui(h).premountOpened(move);
    const opening: Promise<void> = ui(h).applyLayoutInstructions(move, true);
    await flushMicrotasks(5);
    const before = elementOf(h, at);
    expect(hidden(h, before)).toBe(true);
    setGlobal(h.game.vm, "framed", false);
    ui(h).refreshLayouts();
    await flushMicrotasks(5);
    const chat = elementOf(h, at);
    expect(chat).not.toBe(before);
    expect([chat, elementOf(h, "phone")].map((element) => hidden(h, element))).toEqual([true, false]);
    await ready("chat");
    await opening;
    expect(elementOf(h, at)).toBe(chat);
    expect(hidden(h, chat)).toBe(false);
  });
});
