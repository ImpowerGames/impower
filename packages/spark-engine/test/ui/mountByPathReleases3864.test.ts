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

const edited = (h: Harness, source: string): void => {
  const { program, errors } = compileUI(source);
  expect(errors).toEqual([]);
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
