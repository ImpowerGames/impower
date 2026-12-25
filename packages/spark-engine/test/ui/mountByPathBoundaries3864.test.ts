import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { drawnElements } from "./harness/drawnElements";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import type { SlotLists } from "./harness/slotLists";
import { storyWays } from "./harness/storyWays";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

type Harness = ReturnType<typeof createHarness>;

const ui = (h: Harness): any => h.game.module.ui;

const open = (name: string, ...to: string[]): LayoutInstruction => ({
  control: "open",
  name,
  ...(to.length > 0 ? { to } : {}),
});

const close = (name: string): LayoutInstruction => ({ control: "close", name });

const keys = (h: Harness): string[] =>
  [...ui(h)._mountedLayouts.keys()].filter((key) => key !== "main" && !key.startsWith("textbox")).sort();

const frames = (h: Harness): string[] => ui(h)._mountedLayouts.frames().map(({ name }: any) => name);

const elementOf = (h: Harness, key: string): any => ui(h)._mountedLayouts.get(key)?.element;

const lines = (h: Harness, key: string): string[] =>
  (ui(h).state.streams?.[key]?.entries ?? []).map((entry: any) => entry.text.dialogue.map(({ text }: any) => text).join(""));

const hidden = (h: Harness, element: any): boolean => {
  let visibility: unknown;
  for (const { method, params } of wire(h.messages) as any[]) {
    if ((method === "ui/create" || method === "ui/update") && params.element === element.id && "visibility" in (params.style ?? {})) {
      visibility = params.style.visibility;
    }
  }
  return visibility === "hidden";
};

const connected = async (source: string, lists?: SlotLists, beforeConnect?: (game: any) => void) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, lists, beforeConnect });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

const start = async (source: string, lists?: SlotLists) => {
  const h = await connected(source, lists);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return h;
};

const next = async (h: Harness) => {
  await clickToContinue(h);
  await typed(h);
};

const MENU = `screen menu {
  panel { slot }
}
`;

const PAUSE = `layout pause in menu {
  text "Pause"
}
`;

const OWN = `layout menu {
  text "Own"
}
`;

const scene = (...text: string[]) => `scene start
${text.map((line) => `  ${line}`).join("\n")}
end
`;

describe("a layout that has the name of a screen (I-3864)", () => {
  test("opens beside a layout in that screen", async () => {
    const h = await start(MENU + OWN + PAUSE + scene("[[open pause]] One.", "[[open menu]] Two."));
    expect(keys(h)).toEqual(["menu/pause"]);
    await next(h);
    expect(keys(h)).toEqual(["menu", "menu/pause"]);
  });

  test("is gone after a step back to a line that showed only the layout in the screen", async () => {
    const h = await start(MENU + OWN + PAUSE + scene("[[open pause]] One.", "More.", "[[close pause]] [[open menu]] Two."));
    await next(h);
    await next(h);
    expect(keys(h)).toEqual(["menu"]);
    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(30);
    expect(keys(h)).toEqual(["menu/pause"]);
  });

  test("closes without stopping a layout that is on its way into the screen", async () => {
    const h = await connected(MENU + OWN + PAUSE + scene("Hi."));
    await ui(h).applyLayoutInstructions([open("menu")], true);
    let ready = () => {};
    const fonts = new Promise<void>((resolve) => {
      ready = resolve;
    });
    vi.spyOn(h.game.module.assets!, "prepareLayout").mockImplementation((name) => (name === "pause" ? fonts : undefined));
    const opening = ui(h).applyLayoutInstructions([open("pause")], true);
    await flushMicrotasks(5);
    await ui(h).applyLayoutInstructions([close("menu")], true);
    ready();
    await opening;
    await flushMicrotasks(10);
    expect(keys(h)).toEqual(["menu/pause"]);
  });
});

describe("a checkpoint that names a layout the script no longer has (I-3864)", () => {
  test.each([
    ["", ""],
    [" and a layout has the screen's name", OWN],
  ])("restores the rest when it was in a screen%s", async (_, more) => {
    const saved = (await start(MENU + PAUSE + scene("[[open pause]] Hello."))).game.save();
    const h = await connected(MENU + more + scene("Hello."), undefined, (game) => game.load(saved));
    expect(keys(h)).toEqual([]);
    expect(frames(h)).toEqual(["textbox"]);
    expect([...ui(h)._mountedLayouts.keys()]).toEqual(["main", "textbox/action"]);
  });
});

describe("a slot inside a layout that joins a screen (I-3864)", () => {
  test("starts a layout afresh when one line turns the slot away from it and back", async () => {
    const h = await start(
      `${MENU}layout settings in menu {
  tabs { slot }
}
layout sound {
  stream {
    template.dialogue { text }
  }
}
layout keys {
  text "Keys"
}
define character.MIA {
  name = "MIA"
}
${scene(
  "[[open menu to settings to sound]] MIA: One.",
  "MIA: Two.",
  "[[open menu to settings to keys]] [[open menu to settings to sound]] MIA: Three.",
)}`,
      { settings: ["sound", "keys"] },
    );
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["One.", "Two."]);
    await next(h);
    expect(lines(h, "menu/settings/sound/0")).toEqual(["Three."]);
  });
});

describe("a screen that `main` joins (I-3864)", () => {
  const { started, playTo } = storyWays();

  test("clears its own live-marked text when the mark's value turns true", async () => {
    const h = await started(`store flag = false
screen hub {
  title #clear={flag} { text }
  panel { slot }
}
replace layout main in hub {
  dialogue #clear { text }
}
scene start
  ^: Chapter One
  First.
  flag = true
  Second.
end
`);
    const title = () => drawnElements(h)("title")[0];
    await playTo(h, "First.");
    expect(title()).toBe("Chapter One");
    await playTo(h, "Second.");
    expect(title()).toBe("");
  });
});

const FEED = `define character.mia {
  name = "MIA"
}
component feed(who) {
  stream {
    template.dialogue #speaker={who} { text }
  }
}
`;

const PHONE = `${FEED}layout phone {
  handset { slot }
}
layout chat {
  feed("mia")
}
layout map {
  text "Map"
}
${scene("One.")}`;

const LISTS = { phone: ["chat", "map"] };

const waitingFor = (h: Harness, ...names: string[]) => {
  const ready = new Map<string, () => void>();
  const fonts = new Map(names.map((name) => [name, new Promise<void>((resolve) => ready.set(name, resolve))]));
  vi.spyOn(h.game.module.assets!, "prepareLayout").mockImplementation((name) => fonts.get(name));
  return async (name: string) => {
    ready.get(name)!();
    await flushMicrotasks(20);
  };
};

describe("a layout made ready before its line opens it (I-3864)", () => {
  const opening = async (h: Harness, ...instructions: LayoutInstruction[]) => {
    ui(h).premountOpened(instructions);
    const work = ui(h).applyLayoutInstructions(instructions, true);
    await flushMicrotasks(5);
    return work as Promise<void>;
  };

  test("arrives whole when the slot in it turns while the first layout still waits on its fonts", async () => {
    const h = await start(PHONE, LISTS);
    await waitingFor(h, "chat");
    let arrived = false;
    void ui(h).navigator.whenMounted("phone").then(() => {
      arrived = true;
    });
    void opening(h, open("phone", "chat"));
    await flushMicrotasks(5);
    expect(keys(h)).toEqual(["phone", "phone/chat"]);
    expect(arrived).toBe(false);
    const phone = elementOf(h, "phone");
    expect(hidden(h, phone)).toBe(true);
    await ui(h).applyLayoutInstructions([open("phone", "map")], true);
    await flushMicrotasks(10);
    expect(keys(h)).toEqual(["phone", "phone/map"]);
    expect(elementOf(h, "phone")).toBe(phone);
    expect(hidden(h, phone)).toBe(false);
    expect(phone.children[0].children).toEqual([elementOf(h, "phone/map")]);
    expect(arrived).toBe(true);
  });

  test("leaves nothing behind when the open is taken back while it waits", async () => {
    const h = await start(PHONE, LISTS);
    await waitingFor(h, "chat");
    const work = opening(h, open("phone", "chat"));
    await flushMicrotasks(5);
    const phone = elementOf(h, "phone");
    expect(phone).toBeDefined();
    await ui(h).closeShowings(["phone/chat"]);
    await work;
    await flushMicrotasks(10);
    expect(keys(h)).toEqual([]);
    expect(ui(h).findElementById(phone.id)).toBeUndefined();
  });

  test("shows in its screen as soon as it is ready, though another layout there still waits", async () => {
    const h = await connected(
      `${FEED}${MENU}layout pause in menu {
  feed("mia")
}
layout settings in menu {
  feed("mia")
}
${scene("One.")}`,
    );
    const ready = waitingFor(h, "pause", "settings");
    void opening(h, open("pause"), open("settings"));
    await flushMicrotasks(5);
    const frame = ui(h)._mountedLayouts.frame("menu").element;
    const [pause, settings] = [elementOf(h, "menu/pause"), elementOf(h, "menu/settings")];
    expect(hidden(h, frame)).toBe(true);
    await ready("settings");
    expect([frame, pause, settings].map((element) => hidden(h, element))).toEqual([false, true, false]);
    await ready("pause");
    expect([frame, pause, settings].map((element) => hidden(h, element))).toEqual([false, false, false]);
    expect(elementOf(h, "menu/pause")).toBe(pause);
  });
});
