import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { besideStage } from "./harness/besideStage";
import { connected, elementOf, hidden, keys, lines, next, open, scene, start, ui, waitingFor, type Harness } from "./harness/showings";
import { compileUI, flushMicrotasks } from "./harness/uiTestHarness";

const OWN = `layout menu {
  text "Own"
}
`;

const MENU = `layout menu {
  panel { slot { pause | settings } }
}
`;

const PAUSE = `layout pause {
  text "Pause"
}
`;

const SETTINGS = `layout settings {
  text "Settings"
}
`;

describe("a built-in display that waits on its fonts (I-3864)", () => {
  test("stays away when it is closed meanwhile", async () => {
    const h = await connected(scene("Hi."), {
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    const ready = waitingFor(h, "loading");
    ui(h).beginLoading();
    await flushMicrotasks(10);
    expect(ui(h).navigator.waiting).toBe(true);
    await ui(h).closeLayout("loading", undefined, true);
    await ready("loading");
    expect(ui(h)._mountedLayouts.has("loading")).toBe(false);
  });
});

describe("a layout that an edit removes while it waits on its fonts (I-3864)", () => {
  test("is not opened, and the open ends without an error", async () => {
    const h = await connected(MENU + PAUSE + SETTINGS + scene("Hi."));
    const released = vi.spyOn(h.game.module.assets!, "releaseLayout");
    const ready = waitingFor(h, "pause");
    const opening = ui(h).applyLayoutInstructions([open("menu", "pause")], true);
    await flushMicrotasks(5);
    const { program, errors } = compileUI(SETTINGS + scene("Hi."));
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
    ["", SETTINGS, []],
    [" and that layout lists nothing now", OWN, ["menu"]],
  ])("restores the rest when it was inside another layout%s", async (_, left, shown) => {
    const saved = (
      await start(MENU + PAUSE + SETTINGS + scene("[[open menu to pause]] Hello."))
    ).game.save();
    const h = await connected(left + scene("Hello."), { beforeConnect: (game) => game.load(saved) });
    expect(keys(h)).toEqual(shown);
    expect(besideStage(ui(h)._mountedLayouts.keys()).sort()).toEqual(["main", ...shown, "textbox", "textbox/action"]);
  });
});

describe("a slot inside a layout that another lists (I-3864)", () => {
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
    template #kind=dialogue { text }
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

const FEED = `define character.mia {
  name = "MIA"
}
component feed(who) {
  stream {
    template #kind=dialogue #speaker={who} { text }
  }
}
`;

const PHONE = `${FEED}layout phone {
  handset { slot { chat | map } }
}
replace layout chat {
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
replace layout chat {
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
});
