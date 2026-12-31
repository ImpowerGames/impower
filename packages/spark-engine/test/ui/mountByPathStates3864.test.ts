import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import {
  close,
  connected,
  elementOf,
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
    template #kind=dialogue #speaker={who} { text }
  }
}
`;

const PHONE = `layout phone {
  handset { slot { chat | map } }
}
replace layout chat {
  content #kind=heading { text "Chat" }
  body { slot { room | keys } }
}
layout room {
  text "Room"
}
layout keys {
  text "Keys"
}
layout map {
  text "Map"
}
`;

const MENU = `layout menu {
  panel { slot { pause | settings } }
}
layout pause {
  text "Paused"
}
layout settings {
  text "Settings"
}
`;

describe("a layout that leaves with a written animation (I-3864)", () => {
  const FADE = `override config.ui {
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

  test("can open again before the animation of the layout around it ends", async () => {
    const h = await showing(open("menu", "pause"));
    const before = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("menu")));
    await ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    await end();
    expect(keys(h)).toEqual(["menu", "menu/pause"]);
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
      `${FADE}${FEED}${PHONE.replace("slot { chat | map }", "slot { talk | map }")}layout talk {
  feed("mia")
}
${scene("[[open phone to talk]] MIA: One.", "MIA: Two.")}`,
      { holdAnimations: true },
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

  const roomLeaves = fading(open("phone", "chat", "keys"));
  const phoneCloses = (h: Harness) => ui(h).applyLayoutInstructions([close("phone")], true);

  test.each<[string, LayoutInstruction, (h: Harness) => Promise<void>, string[]]>([
    ["the layout around it", fading(open("phone", "map")), phoneCloses, ["phone/chat", "phone/chat/room"]],
    ["the layout two places out", roomLeaves, phoneCloses, ["phone/chat/room"]],
    ["the layout around it, taken away by its place,", roomLeaves, (h) => ui(h).closeShowings(["phone/chat"]), ["phone/chat/room"]],
    ["the layout around it, turned from in its own slot,", roomLeaves, (h) => ui(h).applyLayoutInstructions([open("phone", "map")], true), ["phone/chat/room"]],
  ])("goes, with its fonts, when %s closes at once", async (_, leaves, closes, gone) => {
    const h = await showing(open("phone"));
    const { assets } = h.game.module;
    vi.spyOn(assets!, "retireLayout").mockImplementation((_name, key) => `pin:${key}`);
    const released = vi.spyOn(assets!, "releaseRetiredLayout");
    const element = elementOf(h, gone[0]!);
    const end = await during(h, leaves);
    expect([drawn(h, element), released.mock.calls]).toEqual([true, []]);
    await closes(h);
    expect(drawn(h, element)).toBe(false);
    expect(released.mock.calls.flat()).toEqual(gone.map((key) => `pin:${key}`));
    await end();
    expect(released).toHaveBeenCalledTimes(gone.length);
  });

  test("stays, with its fonts, when another layout closes at once", async () => {
    const h = await showing(open("phone"), open("menu", "pause"));
    const { assets } = h.game.module;
    vi.spyOn(assets!, "retireLayout").mockImplementation((_name, key) => `pin:${key}`);
    const released = vi.spyOn(assets!, "releaseRetiredLayout");
    const chat = elementOf(h, "phone/chat");
    const end = await during(h, fading(open("phone", "map")));
    await ui(h).applyLayoutInstructions([open("menu", "settings"), close("menu")], true);
    expect([drawn(h, chat), released.mock.calls]).toEqual([true, []]);
    await end();
    expect(drawn(h, chat)).toBe(false);
  });

  test.each<[string, string, string[]]>([
    ["a line without it", "One.", []],
    ["a line that shows it", "[[open menu to pause]] One.", ["menu", "menu/pause"]],
  ])("is gone from the page as soon as a step back shows %s", async (_, first, shown) => {
    const h = await start(FADE + MENU + scene(first, "Two."), { holdAnimations: true });
    await next(h);
    await ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    const pause = elementOf(h, "menu/pause");
    ui(h).setMotion(true);
    const end = await during(h, fading(open("menu", "settings")));
    expect(drawn(h, pause)).toBe(true);
    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(20);
    const after = () => [drawn(h, pause), keys(h)];
    expect(after()).toEqual([false, shown]);
    await end();
    expect(after()).toEqual([false, shown]);
  });

  test.each<[string, (h: Harness) => unknown]>([
    ["the game is reset", (h) => h.game.reset()],
    ["the game connects again", (h) => h.reconnect()],
  ])("goes, with its fonts, when %s before the animation ends", async (_, happens) => {
    const h = await showing(open("menu", "pause"));
    const { assets } = h.game.module;
    vi.spyOn(assets!, "retireLayout").mockImplementation((_name, key) => `pin:${key}`);
    const released = vi.spyOn(assets!, "releaseRetiredLayout");
    const pause = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("menu")));
    expect(drawn(h, pause)).toBe(true);
    await happens(h);
    expect(drawn(h, pause)).toBe(false);
    expect(released.mock.calls).toEqual([["pin:menu"], ["pin:menu/pause"]]);
    await end();
    expect(released).toHaveBeenCalledTimes(2);
  });

  test("does not take the same layout from the page of the next connection when the animation ends", async () => {
    const h = await showing(open("menu", "pause"));
    const { id } = elementOf(h, "menu/pause");
    const end = await during(h, fading(close("menu")));
    await h.reconnect();
    await flushMicrotasks(10);
    await ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    const pause = elementOf(h, "menu/pause");
    expect(pause.id).toBe(id);
    h.reset();
    await end();
    expect(wire(h.messages).filter(({ method }: any) => method === "ui/destroy")).toEqual([]);
    expect(keys(h)).toEqual(["menu", "menu/pause"]);
    expect(drawn(h, pause)).toBe(true);
  });

  test.each<[string, LayoutInstruction[], LayoutInstruction, string]>([
    ["a close", [open("phone")], close("phone"), "phone"],
    ["a close of the layout around it", [open("menu", "pause")], close("menu"), "menu/pause"],
    ["a turn of its slot", [open("menu", "pause")], open("menu", "settings"), "menu/pause"],
    ["a turn of its slot", [open("phone")], open("phone", "map"), "phone/chat"],
  ])("goes at once when %s is written again without the animation", async (_, opened, move, key) => {
    const h = await showing(...opened);
    const element = elementOf(h, key);
    const end = await during(h, fading(move));
    expect(drawn(h, element)).toBe(true);
    await ui(h).applyLayoutInstructions([move], true);
    expect(drawn(h, element)).toBe(false);
    const after = keys(h);
    await end();
    expect(keys(h)).toEqual(after);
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
  handset { slot { chat | map } }
}
replace layout chat {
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

describe("a layout inside a layout that another lists (I-3864)", () => {
  test("starts afresh when one line leaves the layout around it and comes back", async () => {
    const h = await start(
      `${FEED}layout menu {
  panel { slot { pause | settings } }
}
layout pause {
  text "Paused"
}
layout settings {
  tabs { slot { sound } }
}
layout sound {
  feed("mia")
}
${scene(
  "[[open menu to settings to sound]] MIA: One.",
  "MIA: Two.",
  "[[open menu to pause]] [[open menu to settings to sound]] MIA: Three.",
)}`,
    );
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["One.", "Two."]);
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["Three."]);
  });
});

describe("an open that waits on its fonts (I-3864)", () => {
  const SOURCE = `override config.ui {
  layouts_initial = {}
}
${MENU}${PHONE}${scene("Hi.")}`;

  const waiting = async (name: string, ...inside: string[]) => {
    const h = await connected(SOURCE, PLAYING);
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
      `override config.ui {
  layouts_initial = {}
}
${FEED}layout phone {
  handset { slot { chat } }
}
replace layout chat {
  feed("mia")
}
${scene("Hi.")}`,
      PLAYING,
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

  test("holds neither the game nor the layout around it once the game has connected again", async () => {
    const { h, ready, opening } = await waiting("settings", "menu");
    vi.mocked(h.game.module.assets!.prepareLayout).mockRestore();
    await h.reconnect();
    await flushMicrotasks(10);
    expect(ui(h).navigator.waiting).toBe(false);
    await ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    expect(keys(h)).toEqual(["menu", "menu/pause"]);
    await ui(h).applyLayoutInstructions([close("menu")], true);
    expect(keys(h)).toEqual([]);
    await ready("settings");
    await opening;
    expect(keys(h)).toEqual([]);
  });
});

describe("a layout made ready while a layout around it is drawn again (I-3864)", () => {
  test.each<[string, string, string, string[]]>([
    ["the one", "map | chat", "map", []],
    ["one further out than the one", "home", "map | chat", ["home"]],
  ])("stays hidden until its fonts are ready when it is %s around it", async (_, inPhone, inHome, between) => {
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
  wrapper { slot { ${inPhone} } }
}
layout home {
  body { slot { ${inHome} } }
}
layout map {
  text "Map"
}
replace layout chat {
  feed("mia")
}
${scene("Hi.")}`,
      PLAYING,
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
