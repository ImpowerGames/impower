import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import {
  close,
  connected,
  elementOf,
  frames,
  hidden,
  keys,
  next,
  open,
  scene,
  start,
  ui,
  waitingFor,
  type Harness,
  type HarnessOptions,
} from "./harness/showings";
import { listInSlots, type SlotLists } from "./harness/slotLists";
import { compileUI, flushMicrotasks } from "./harness/uiTestHarness";

const PLAYING: HarnessOptions = {
  beforeConnect: (game) => {
    game.context.system.previewing = undefined;
  },
};

const FADE = `define config.ui {
  layouts_initial = {}
}
define animation.fade {
  to { opacity = 0 }
}
`;

const FEED = `define character.mia {
  name = "MIA"
}
component feed(who) {
  stream {
    template.dialogue #speaker={who} { text }
  }
}
`;

const SCREEN = `screen menu {
  panel { slot }
}
`;

const SETTINGS = `layout settings in menu {
  text "Settings"
}
`;

const PAUSE = `layout pause in menu {
  feed("mia")
}
`;

const PHONE = `layout phone {
  handset { slot }
}
`;

const CHAT = `layout chat {
  feed("mia")
}
`;

const MENU = `${FEED}${SCREEN}${PAUSE}${SETTINGS}`;

const fading = (e: LayoutInstruction): LayoutInstruction => ({ ...e, using: "fade", over: 1 });

const drawn = (h: Harness, element: any): boolean => ui(h).findElementById(element.id) !== undefined;

const frameOf = (h: Harness): any => ui(h)._mountedLayouts.frame("menu").element;

const edited = (h: Harness, source: string, lists: SlotLists = {}): void => {
  const { program, errors } = compileUI(source);
  expect(errors).toEqual([]);
  listInSlots(program, lists);
  h.game.updateProgram(program as never);
};

const pinned = (h: Harness, ...slow: string[]) => {
  const ready = waitingFor(h, ...slow);
  const assets = h.game.module.assets!;
  const prepared = vi.mocked(assets.prepareLayout).mock;
  const released = vi.spyOn(assets, "releaseLayout").mock;
  const pins = (): string[] => {
    const last = new Map<string, number>();
    prepared.calls.forEach(([name, showing = name], i) => last.set(showing, prepared.invocationCallOrder[i]!));
    released.calls.forEach(([showing], i) => {
      if (released.invocationCallOrder[i]! > (last.get(showing) ?? 0)) {
        last.delete(showing);
      }
    });
    return [...last.keys()].filter((pin) => pin !== "main").sort();
  };
  return { ready, pins };
};

describe("a screen's own page goes with the last thing that needs it", () => {
  test("stepping back while one layout fades out for another", async () => {
    const h = await start(FADE + MENU + scene("One.", "Two."), { holdAnimations: true });
    await next(h);
    await ui(h).applyLayoutInstructions([open("pause")], true);
    const frame = frameOf(h);
    const pause = elementOf(h, "menu/pause");
    ui(h).setMotion(true);
    const trade = ui(h).applyLayoutInstructions([fading(open("menu", "settings"))], false);
    await flushMicrotasks(20);
    expect([drawn(h, pause), keys(h)]).toEqual([true, ["menu/settings"]]);

    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(20);
    expect([drawn(h, pause), drawn(h, frame), keys(h), frames(h)]).toEqual([false, false, [], []]);

    h.releaseAnimations();
    await trade;
    expect([keys(h), frames(h)]).toEqual([[], []]);
  });

  test("a reset while one layout fades out for another", async () => {
    const h = await connected(FADE + MENU + scene("Hi."), { ...PLAYING, holdAnimations: true });
    await ui(h).applyLayoutInstructions([open("pause")], true);
    const frame = frameOf(h);
    ui(h).setMotion(true);
    const trade = ui(h).applyLayoutInstructions([fading(open("menu", "settings"))], false);
    await flushMicrotasks(20);
    await ui(h).applyLayoutInstructions([close("settings")], true);
    expect(drawn(h, frame)).toBe(true);

    h.game.reset();
    expect([drawn(h, frame), frames(h)]).toEqual([false, []]);

    h.releaseAnimations();
    await trade;
  });

  test("stepping back while the next line's layout is ready in it", async () => {
    const h = await start(FADE + MENU + scene("One.", "[[open settings]] Two."));
    await next(h);
    const frame = frameOf(h);
    ui(h).premountOpened([open("pause")]);
    expect(ui(h)._mountedLayouts.get("menu/pause")?.ahead).toBe(true);

    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(20);
    expect([keys(h), frames(h), drawn(h, frame)]).toEqual([[], [], false]);
  });
});

describe("fonts are held only for layouts that are open or on their way", () => {
  test.each<[string, (h: Harness) => unknown]>([
    ["a reconnect", (h) => h.reconnect()],
    ["a reset", (h) => h.game.reset()],
  ])("an edit takes a waiting layout away before %s", async (_, happens) => {
    const h = await connected(MENU + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "pause");
    const opening = ui(h).applyLayoutInstructions([open("pause")], true);
    await flushMicrotasks(5);
    expect(pins()).toEqual(["menu/pause"]);

    edited(h, FEED + SCREEN + SETTINGS + scene("Hi."));
    await happens(h);
    await ready("pause");
    await opening;
    expect([pins(), keys(h), frames(h)]).toEqual([[], [], []]);
  });

  test.each([
    ["before", true],
    ["after", false],
  ])("an edit takes the inner layout of a waiting pair away, mounted %s its fonts", async (_, early) => {
    const h = await connected(FEED + PHONE + CHAT + scene("Hi."), { ...PLAYING, lists: { phone: ["chat"] } });
    const { ready, pins } = pinned(h, "chat");
    if (early) {
      ui(h).premountOpened([open("phone", "chat")]);
      expect(ui(h)._mountedLayouts.get("phone/chat")?.ahead).toBe(true);
    }
    const chat = elementOf(h, "phone/chat");
    const opening = ui(h).applyLayoutInstructions([open("phone", "chat")], true);
    await flushMicrotasks(5);
    expect(pins()).toEqual(["phone", "phone/chat"]);

    edited(h, FEED + PHONE + scene("Hi."));
    await ready("chat");
    await opening;
    expect([keys(h), pins()]).toEqual([["phone"], ["phone"]]);
    expect(hidden(h, elementOf(h, "phone"))).toBe(false);
    expect(chat ? drawn(h, chat) : false).toBe(false);
  });

  test("an edit moves a waiting layout out of its screen", async () => {
    const h = await connected(MENU + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "pause");
    const opening = ui(h).applyLayoutInstructions([open("pause")], true);
    await flushMicrotasks(5);

    edited(h, `${FEED}${SCREEN}${SETTINGS}layout pause {
  feed("mia")
}
${scene("Hi.")}`);
    await ready("pause");
    await opening;
    expect([keys(h), frames(h), pins()]).toEqual([["pause"], [], ["pause"]]);
  });

  test("loading ends before the loading display is ready", async () => {
    const h = await connected(MENU + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "loading");
    ui(h).beginLoading();
    await flushMicrotasks(10);
    expect(pins()).toEqual(["loading"]);
    const ended = ui(h).endLoading();
    await flushMicrotasks(10);
    await ready("loading");
    h.flushTimers();
    await ended;
    expect([ui(h)._mountedLayouts.has("loading"), pins()]).toEqual([false, []]);
  });

  test("two steps back bring back the same layout", async () => {
    const h = await start(MENU + scene("One.", "[[open pause]] Two.", "Three.", "Four.", "[[close pause]] Five."));
    for (let line = 0; line < 4; line += 1) {
      await next(h);
    }
    const { ready, pins } = pinned(h, "pause");

    const steps = [h.game.rollBack("beat")];
    await flushMicrotasks(20);
    steps.push(h.game.rollBack("beat"));
    await flushMicrotasks(20);
    expect([keys(h), pins()]).toEqual([[], ["menu/pause"]]);
    await ready("pause");
    await Promise.all(steps);
    expect([keys(h), pins().includes("menu/pause")]).toEqual([["menu/pause"], true]);
  });

  const steppingBack = async (...slow: string[]) => {
    const h = await start(MENU + scene("One.", "[[open pause]] Two.", "Three.", "[[close pause]] Four."));
    for (let line = 0; line < 3; line += 1) {
      await next(h);
    }
    const fonts = pinned(h, ...slow);
    const back = h.game.rollBack("beat");
    await flushMicrotasks(20);
    expect([keys(h), fonts.pins()]).toEqual([[], ["menu/pause"]]);
    return { h, back, ...fonts };
  };

  test("a reset while a step back brings a layout back", async () => {
    const { h, back, ready, pins } = await steppingBack("pause");
    h.game.reset();
    expect(pins()).toEqual([]);

    await ready("pause");
    await back;
    await flushMicrotasks(20);
    expect([keys(h), frames(h).includes("menu"), pins().includes("menu/pause")]).toEqual([[], false, false]);
  });

  test("a step back that later ones pass lets go before its fonts are ready", async () => {
    const { h, back, ready, pins } = await steppingBack("pause");
    const later = [h.game.rollBack("beat"), h.game.rollBack("beat")];
    await flushMicrotasks(20);
    expect(pins()).not.toContain("menu/pause");

    ui(h).premountOpened([open("pause")]);
    const opening = ui(h).applyLayoutInstructions([open("pause")], true);
    await flushMicrotasks(5);
    expect(pins()).toContain("menu/pause");
    await ui(h).applyLayoutInstructions([close("pause")], true);
    await flushMicrotasks(10);
    expect([keys(h), frames(h).includes("menu"), pins().includes("menu/pause")]).toEqual([[], false, false]);

    await ready("pause");
    await Promise.all([back, ...later, opening]);
    await flushMicrotasks(20);
    expect([keys(h), frames(h).includes("menu"), pins().includes("menu/pause")]).toEqual([[], false, false]);
  });

  test("an edit moves a layout a step back brings back into another that has yet to load", async () => {
    const { h, back, ready, pins } = await steppingBack("pause", "shell");
    edited(
      h,
      `${FEED}${SCREEN}${SETTINGS}layout shell {
  box { slot }
}
layout pause {
  feed("mia")
}
${scene("One.", "[[open pause]] Two.", "Three.", "[[close pause]] Four.")}`,
      { shell: ["pause"] },
    );
    await ready("pause");
    expect(pins()).toEqual(["shell", "shell/pause"]);

    await ready("shell");
    await back;
    expect(keys(h)).toEqual(["shell", "shell/pause"]);
    expect(pins()).toEqual(expect.arrayContaining(["shell", "shell/pause"]));
  });

  test("a reset while a line's first layout waits", async () => {
    const h = await connected(MENU + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "settings");
    const opening = ui(h).applyLayoutInstructions([open("menu", "settings"), open("menu", "pause")], true);
    await flushMicrotasks(5);
    h.game.reset();
    await ready("settings");
    await opening;
    expect([keys(h), frames(h), pins()]).toEqual([[], [], []]);
  });

  test("further steps back pass a layout the first was bringing back", async () => {
    const h = await start(MENU + scene("One.", "[[open pause]] Two.", "Three.", "[[close pause]] Four."));
    await next(h);
    await next(h);
    await next(h);
    expect(keys(h)).toEqual([]);
    const { ready, pins } = pinned(h, "pause");

    const steps = [h.game.rollBack("beat")];
    await flushMicrotasks(20);
    expect([keys(h), pins()]).toEqual([[], ["menu/pause"]]);
    steps.push(h.game.rollBack("beat"), h.game.rollBack("beat"));
    await flushMicrotasks(20);
    await ready("pause");
    await Promise.all(steps);
    await flushMicrotasks(20);
    expect([keys(h), frames(h).includes("menu"), pins().includes("menu/pause")]).toEqual([[], false, false]);
  });
});

describe("a layout opens where the script has it when its fonts are ready", () => {
  const HUB = `screen hub {
  panel { slot }
}
`;

  const loading = (place = "") => `replace layout loading${place} {
  text "Loading"
}
`;

  test.each([
    ["out of a screen", loading(" in hub"), loading(), []],
    ["into a screen", loading(), loading(" in hub"), ["hub"]],
  ])("an edit moves the loading display %s", async (_, before, after, screens) => {
    const h = await connected(HUB + before + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "loading");
    ui(h).beginLoading();
    await flushMicrotasks(10);
    edited(h, HUB + after + scene("Hi."));
    await ready("loading");
    expect([ui(h)._mountedLayouts.get("loading")?.parent?.name, frames(h), pins()]).toEqual([screens[0], screens, ["loading"]]);
  });

  test("an edit moves a layout that a step back is bringing back", async () => {
    const story = scene("One.", "[[open pause]] Two.", "Three.", "[[close pause]] Four.");
    const h = await start(MENU + story);
    for (let line = 0; line < 3; line += 1) {
      await next(h);
    }
    const { ready, pins } = pinned(h, "pause");
    const back = h.game.rollBack("beat");
    await flushMicrotasks(20);
    edited(h, `${FEED}${SCREEN}${SETTINGS}layout pause {
  feed("mia")
}
${story}`);
    await ready("pause");
    await back;
    expect([keys(h), frames(h).includes("menu")]).toEqual([["pause"], false]);
    expect(pins().filter((pin) => pin.endsWith("pause"))).toEqual(["pause"]);
  });

  test("an edit moves a layout that a step back brings back after another", async () => {
    const card = `layout card {
  text "Card"
}
`;
    const story = scene("One.", "[[open card]] [[open pause]] Two.", "Three.", "[[close pause]] [[close card]] Four.");
    const h = await start(MENU + card + story);
    for (let line = 0; line < 3; line += 1) {
      await next(h);
    }
    const { ready, pins } = pinned(h, "card");
    const back = h.game.rollBack("beat");
    await flushMicrotasks(20);
    expect(pins()).toContain("card");
    edited(h, `${FEED}${SCREEN}${SETTINGS}${card}layout pause {
  feed("mia")
}
${story}`);
    await ready("card");
    await back;
    expect([keys(h), frames(h).includes("menu")]).toEqual([["card", "pause"], false]);
  });

  test("an edit takes a layout out of the slot a step back is filling", async () => {
    const story = scene("One.", "[[open phone to chat]] Two.", "Three.", "[[close phone]] Four.");
    const h = await start(FEED + PHONE + CHAT + story, { lists: { phone: ["chat"] } });
    for (let line = 0; line < 3; line += 1) {
      await next(h);
    }
    const { ready, pins } = pinned(h, "chat");
    const back = h.game.rollBack("beat");
    await flushMicrotasks(20);
    edited(h, FEED + PHONE + CHAT + story);
    await ready("chat");
    await back;
    expect(keys(h)).toEqual(["phone"]);
    expect(pins().includes("phone/chat")).toBe(false);
  });

  test("an edit moves a layout that the line opens after another", async () => {
    const h = await connected(MENU + scene("Hi."), PLAYING);
    const { ready, pins } = pinned(h, "settings");
    const opening = ui(h).applyLayoutInstructions([open("menu", "settings"), open("menu", "pause")], true);
    await flushMicrotasks(5);
    edited(h, `${FEED}${SCREEN}${SETTINGS}layout pause {
  feed("mia")
}
${scene("Hi.")}`);
    await ready("settings");
    await opening;
    expect(keys(h)).toContain("pause");
    expect(keys(h)).not.toContain("menu/pause");
    expect(pins()).not.toContain("menu/pause");
  });
});
