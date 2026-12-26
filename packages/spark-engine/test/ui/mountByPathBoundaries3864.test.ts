import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { drawnElements } from "./harness/drawnElements";
import { close, connected, elementOf, frames, hidden, keys, lines, next, open, scene, start, ui, waitingFor, type Harness } from "./harness/showings";
import { storyWays } from "./harness/storyWays";
import { flushMicrotasks } from "./harness/uiTestHarness";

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
  own { slot }
}
layout card {
  text "Card"
}
${scene("Hi.")}`,
      { lists: { menu: ["card"] } },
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
  own { slot }
}
layout card {
  text "Card"
}
${scene("Hi.")}`;

  const LISTS = { lists: { menu: ["card"] } };

  test("opens without stopping a layout that is on its way into the screen", async () => {
    const h = await connected(SOURCE, LISTS);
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
      ...LISTS,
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

describe("a checkpoint that names a layout the script no longer has (I-3864)", () => {
  test.each([
    ["", ""],
    [" and a layout has the screen's name", OWN],
  ])("restores the rest when it was in a screen%s", async (_, more) => {
    const saved = (await start(MENU + PAUSE + scene("[[open pause]] Hello."))).game.save();
    const h = await connected(MENU + more + scene("Hello."), { beforeConnect: (game) => game.load(saved) });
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
      { lists: { settings: ["sound", "keys"] } },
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

const LISTS = { lists: { phone: ["chat", "map"] } };

describe("a line that waits for the layouts it moves, with no transitions (I-3864)", () => {
  const waits = async (line: string, style: string) => {
    const h = await connected(
      `define style.people {
  (@initial) { opacity = 0 }
}
${style}layout phone {
  handset { slot }
}
layout chat {
  body { slot }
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
      { lists: { phone: ["chat", "map"], chat: ["people", "room"] } },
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
