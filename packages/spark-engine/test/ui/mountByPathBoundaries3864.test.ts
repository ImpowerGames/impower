import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { drawnElements } from "./harness/drawnElements";
import { close, connected, elementOf, frames, hidden, keys, lines, next, open, scene, start, ui, waitingFor, type Harness } from "./harness/showings";
import { storyWays } from "./harness/storyWays";
import { compileUI, flushMicrotasks } from "./harness/uiTestHarness";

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

const LISTED_MENU = `layout menu {
  panel { slot { pause | settings } }
}
`;

const LISTED_PAUSE = `layout pause {
  text "Pause"
}
`;

const LISTED_SETTINGS = `layout settings {
  text "Settings"
}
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

  test("hosts the layouts its slot lists while the screen hosts the layouts joined to it", async () => {
    const h = await connected(
      `${MENU}${PAUSE}layout menu {
  own { slot { card } }
}
layout card {
  text "Card"
}
${scene("Hi.")}`,
    );
    await ui(h).applyLayoutInstructions([open("pause")], true);
    expect(frames(h)).toEqual(["menu"]);
    expect(keys(h)).toEqual(["menu/pause"]);
    await ui(h).applyLayoutInstructions([open("menu", "card")], true);
    expect(keys(h)).toEqual(["menu", "menu/card", "menu/pause"]);
    await ui(h).applyLayoutInstructions([close("menu")], true);
    expect(keys(h)).toEqual(["menu/pause"]);
    expect(frames(h)).toEqual(["menu"]);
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

describe("a layout that has the name of a screen and lists others in its slot (I-3864)", () => {
  const SOURCE = `define config.ui {
  layouts_initial = {}
}
define animation.fade {
  to { opacity = 0 }
}
${MENU}${PAUSE}layout menu {
  own { slot { card } }
}
layout card {
  text "Card"
}
${scene("Hi.")}`;

  test("opens without stopping a layout that is on its way into the screen", async () => {
    const h = await connected(SOURCE);
    const ready = waitingFor(h, "pause");
    const opening = ui(h).applyLayoutInstructions([open("pause")], true);
    await flushMicrotasks(5);
    await ui(h).applyLayoutInstructions([open("menu", "card")], true);
    await ready("pause");
    await opening;
    expect(keys(h)).toEqual(["menu", "menu/card", "menu/pause"]);
  });

  test("opens without cutting short a layout that leaves the screen", async () => {
    const h = await connected(SOURCE, {
      holdAnimations: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await ui(h).applyLayoutInstructions([open("pause")], true);
    const { id } = elementOf(h, "menu/pause");
    ui(h).setMotion(true);
    const closing = ui(h).applyLayoutInstructions([{ ...close("pause"), using: "fade", over: 1 }], false);
    await flushMicrotasks(20);
    await ui(h).applyLayoutInstructions([open("menu", "card")], true);
    expect(ui(h).findElementById(id)).toBeDefined();
    expect(h.releaseAnimations()).toBeGreaterThan(0);
    await closing;
    expect(ui(h).findElementById(id)).toBeUndefined();
  });
});

describe("a built-in display in a screen with no block of its own (I-3864)", () => {
  const shown = async (display: string, more = "") =>
    connected(`${more}${display}${scene("Hi.")}`, {
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });

  const HUB = `layout hub {
  text "Hub"
}
`;

  const LOADING = `replace layout loading in hub {
  text "Loading"
}
`;

  const mounted = (h: Harness): string[] =>
    ["main", "loading", "ending", "hub"].filter((name) => ui(h)._mountedLayouts.has(name));

  test.each([
    ["", ""],
    [", beside a layout of the screen's name", HUB],
  ])("shows and leaves again as the loading display%s", async (_, more) => {
    const h = await shown(LOADING, more);
    ui(h).beginLoading();
    await flushMicrotasks(20);
    expect(mounted(h)).toEqual(["main", "loading"]);
    const ended = ui(h).endLoading();
    await flushMicrotasks(20);
    h.flushTimers();
    await ended;
    expect(mounted(h)).toEqual(["main"]);
  });

  test("shows and leaves again as the ending display", async () => {
    const h = await shown(`replace layout ending in hub {
  text "The End"
}
`);
    await ui(h).openLayout("ending", undefined, true);
    expect(mounted(h)).toEqual(["main", "ending"]);
    await ui(h).closeLayout("ending", undefined, true);
    expect(mounted(h)).toEqual(["main"]);
  });

  test("shows as the main display without a layout of the screen's name", async () => {
    const h = await shown(`replace layout main in hub {
  text "Main"
}
`, HUB);
    expect(mounted(h)).toEqual(["main"]);
  });

  test("stays away when it is closed while it waits on its fonts", async () => {
    const h = await shown(LOADING);
    const ready = waitingFor(h, "loading");
    ui(h).beginLoading();
    await flushMicrotasks(10);
    expect(ui(h).navigator.waiting).toBe(true);
    await ui(h).closeLayout("loading", undefined, true);
    await ready("loading");
    expect(mounted(h)).toEqual(["main"]);
  });
});

describe("a layout that an edit removes while it waits on its fonts (I-3864)", () => {
  test("is not opened, and the open ends without an error", async () => {
    const h = await connected(LISTED_MENU + LISTED_PAUSE + LISTED_SETTINGS + scene("Hi."));
    const released = vi.spyOn(h.game.module.assets!, "releaseLayout");
    const ready = waitingFor(h, "pause");
    const opening = ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    await flushMicrotasks(5);
    const { program, errors } = compileUI(LISTED_SETTINGS + scene("Hi."));
    expect(errors).toEqual([]);
    h.game.updateProgram(program as never);
    await ready("pause");
    await expect(opening).resolves.toBeUndefined();
    expect(keys(h)).toEqual([]);
    expect(released.mock.calls).toEqual([["menu"], ["menu/pause"]]);
  });
});

describe("a checkpoint that names a layout the script no longer has (I-3864)", () => {
  test.each([
    ["", LISTED_SETTINGS, []],
    [" and a layout has the screen's name", OWN, ["menu"]],
  ])("restores the rest when it was in a screen%s", async (_, left, shown) => {
    const saved = (
      await start(LISTED_MENU + LISTED_PAUSE + LISTED_SETTINGS + scene("[[open menu to pause]] Hello."))
    ).game.save();
    const h = await connected(left + scene("Hello."), { beforeConnect: (game) => game.load(saved) });
    expect(keys(h)).toEqual(shown);
    expect([...ui(h)._mountedLayouts.keys()].sort()).toEqual(["main", ...shown, "textbox", "textbox/action"]);
  });
});

describe("a slot inside a layout that joins a screen (I-3864)", () => {
  test("starts a layout afresh when one line turns the slot away from it and back", async () => {
    const h = await start(
      `layout menu {
  panel { slot { settings } }
}
layout settings {
  tabs { slot { sound | keys } }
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
  handset { slot { chat | map } }
}
layout chat {
  feed("mia")
}
layout map {
  text "Map"
}
${scene("One.")}`;

describe("a line that waits for the layouts it moves, with no transitions (I-3864)", () => {
  const waits = async (line: string, style: string) => {
    const h = await connected(
      `define style.people {
  (@initial) { opacity = 0 }
}
${style}layout phone {
  handset { slot { chat | map } }
}
layout chat {
  body { slot { people | room } }
}
layout people {
  text "People"
}
layout room {
  text "Room"
}
layout map {
  text "Map"
}
${scene(line)}`,
    );
    h.jumpToFlow("start");
    return h.nextBeat()!.end;
  };

  test.each(["[[close phone over 2s wait]]", "[[open phone to chat to people over 2s wait]]"])(
    "`%s` leaves the time to the style of a layout two slots down that hides by itself",
    async (line) => {
      expect(await waits(line, "")).toBe(2);
      expect(await waits(line, `define style.room {
  (@hide) { opacity = 0 }
}
`)).toBe(0);
    },
  );

  test("`[[open chat to people over 2s wait]]` leaves the time to the style of a layout that a slot further out turns away", async () => {
    const line = "[[open chat to people over 2s wait]]";
    expect(await waits(line, "")).toBe(2);
    expect(await waits(line, `define style.map {
  (@hide) { opacity = 0 }
}
`)).toBe(0);
  });

  test("`[[open people over 2s wait]]` waits for the layout its slot turns away", async () => {
    expect(await waits("[[open people over 2s wait]]", "")).toBe(2);
  });
});

describe("a layout made ready before its line opens it (I-3864)", () => {
  const opening = async (h: Harness, ...instructions: LayoutInstruction[]) => {
    ui(h).premountOpened(instructions);
    const work = ui(h).applyLayoutInstructions(instructions, true);
    await flushMicrotasks(5);
    return work as Promise<void>;
  };

  test("arrives whole when the slot in it turns while the first layout still waits on its fonts", async () => {
    const h = await start(PHONE);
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
    const h = await start(PHONE);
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
