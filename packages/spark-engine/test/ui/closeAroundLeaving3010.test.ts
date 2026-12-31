import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { clickToContinue } from "./harness/reactiveDrivers";
import { close, connected, elementOf, keys, open, scene, start, ui, waitingFor, type Harness, type HarnessOptions } from "./harness/showings";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const INTERFACE = `override config.ui {
  layouts_initial = {}
}
define style.pause {
  (>> panel) {
    transition_duration = "1s"
    (@hide) { opacity = 0 }
  }
}
define style.drawer {
  (>> tray) {
    transition_duration = "1s"
    (@hide) { opacity = 0 }
  }
}
define animation.fade {
  to { opacity = 0 }
}
layout menu {
  slot { pause | settings }
}
layout pause {
  panel { text "Paused" }
}
layout settings {
  text "Settings"
}
layout drawer {
  tray { slot { pause | settings } }
}
layout inventory {
  text "Bag"
}
layout phone {
  slot { chat | map }
}
replace layout chat {
  slot { pause | settings }
}
layout map {
  text "Map"
}
`;

const PLAYING: HarnessOptions = {
  holdPresence: true,
  beforeConnect: (game) => {
    game.context.system.previewing = undefined;
  },
};

const fading = (e: LayoutInstruction): LayoutInstruction => ({ ...e, using: "fade", over: 1 });

const showing = async (opened: LayoutInstruction, options: HarnessOptions = {}): Promise<Harness> => {
  const h = await connected(INTERFACE + scene("Hi."), { ...PLAYING, ...options });
  await ui(h).applyLayoutInstructions([opened], true);
  ui(h).setMotion(true);
  h.reset();
  return h;
};

const apply = async (h: Harness, ...instructions: LayoutInstruction[]) => {
  void ui(h).applyLayoutInstructions(instructions, false);
  await flushMicrotasks(30);
};

const sent = (h: Harness, method: string): any[] => wire(h.messages).filter((message: any) => message?.method === method);

const destroyed = (h: Harness): string[] => sent(h, "ui/destroy").map(({ params }) => params.element);

const hiding = (h: Harness): string[] =>
  sent(h, "ui/presence").flatMap(({ params }) =>
    params.effects.filter(({ presence }: any) => presence === "hide").map(({ element }: any) => element),
  );

const hiddenByAnimation = (h: Harness): string[] =>
  sent(h, "ui/animate").flatMap(({ params }) =>
    params.effects
      .filter(({ animations }: any) => animations.some(({ $name }: any) => $name === "hide"))
      .map(({ element }: any) => element),
  );

const finish = async (h: Harness) => {
  h.releasePresence();
  await flushMicrotasks(30);
};

describe("closing a layout around one whose slot is still loading (I-3010)", () => {
  test.each<[string, LayoutInstruction[], string[]]>([
    ["alone", [close("menu")], []],
    ["beside another that opens", [close("menu"), open("inventory")], ["inventory"]],
  ])("keeps it until its content has left, closed %s", async (_, instructions, after) => {
    const h = await showing(open("menu", "pause"));
    const menu = elementOf(h, "menu").id;
    const ready = waitingFor(h, "settings");
    void ui(h).navigator.open(["menu", "settings"], { instant: true });
    await flushMicrotasks(5);
    expect(ui(h).navigator.waiting).toBe(true);
    await apply(h, ...instructions);
    expect(hiding(h)).toEqual([menu]);
    expect(ui(h).navigator.waiting).toBe(false);
    await ready("settings");
    expect(destroyed(h)).toEqual([]);
    await finish(h);
    expect(destroyed(h)).toEqual([menu]);
    expect(keys(h)).toEqual(after);
  });
});

describe("closing a layout around one that is still leaving (I-3010)", () => {
  test.each<[string, boolean]>([
    ["is open", false],
    ["still loads", true],
  ])("keeps both until the inner one has left, when the one that replaced it %s", async (_, loading) => {
    const h = await showing(open("menu", "pause"));
    const [menu, pause] = ["menu", "menu/pause"].map((key) => elementOf(h, key).id);
    const ready = loading ? waitingFor(h, "settings") : undefined;
    await apply(h, open("menu", "settings"));
    expect(hiding(h)).toEqual([pause]);
    await apply(h, close("menu"));
    await ready?.("settings");
    expect([destroyed(h), hiddenByAnimation(h), keys(h)]).toEqual([[], [], []]);
    await finish(h);
    expect(destroyed(h)).toEqual([pause, menu]);
  });

  test("keeps both when the inner one leaves with a written animation", async () => {
    const h = await showing(open("menu", "pause"), { holdAnimations: true });
    const [menu, pause] = ["menu", "menu/pause"].map((key) => elementOf(h, key).id);
    await apply(h, fading(open("menu", "settings")));
    await apply(h, close("menu"));
    expect([destroyed(h), hiddenByAnimation(h)]).toEqual([[], []]);
    h.releaseAnimations();
    await flushMicrotasks(30);
    expect(destroyed(h)).toContain(menu);
    expect(ui(h).findElementById(pause)).toBeUndefined();
  });

  test.each<[string, LayoutInstruction]>([
    ["a written animation", fading(close("menu"))],
    ["an animation beside it", { ...close("menu"), with: [{ name: "fade", over: 1 }] }],
  ])("plays %s on the outer one, which stays until the inner one has left", async (_, closes) => {
    const h = await showing(open("menu", "pause"));
    const [menu, pause] = ["menu", "menu/pause"].map((key) => elementOf(h, key).id);
    await apply(h, open("menu", "settings"));
    await apply(h, closes);
    expect(sent(h, "ui/animate").flatMap(({ params }) => params.effects.map(({ element }: any) => element))).toContain(menu);
    expect(destroyed(h)).toEqual([]);
    await finish(h);
    expect(destroyed(h)).toEqual([pause, menu]);
  });

  test("waits for the inner one and for the style of the outer one", async () => {
    const h = await showing(open("drawer", "pause"));
    const [drawer, pause] = ["drawer", "drawer/pause"].map((key) => elementOf(h, key).id);
    await apply(h, open("drawer", "settings"));
    await apply(h, close("drawer"));
    expect(hiding(h)).toEqual([pause, drawer]);
    expect(destroyed(h)).toEqual([]);
    await finish(h);
    expect(destroyed(h)).toEqual([pause, drawer]);
  });

  test.each<[string, LayoutInstruction, string[]]>([
    ["the layout two places out closes", close("phone"), ["phone"]],
    ["the slot two places out turns", open("phone", "map"), ["phone/chat"]],
  ])("keeps every layout around it when %s", async (_, move, around) => {
    const h = await showing(open("phone", "chat", "pause"));
    const pause = elementOf(h, "phone/chat/pause").id;
    const outer = around.map((key) => elementOf(h, key).id);
    await apply(h, open("phone", "chat", "settings"));
    await apply(h, move);
    expect(destroyed(h)).toEqual([]);
    await finish(h);
    expect(destroyed(h)).toEqual([pause, ...outer]);
  });

  test("opens the same layout again in the place of the one that leaves, which ends with all that is in it", async () => {
    const h = await showing(open("menu", "pause"));
    const before = ["menu", "menu/pause"].map((key) => elementOf(h, key).id);
    await apply(h, open("menu", "settings"));
    await apply(h, close("menu"));
    await apply(h, open("menu", "pause"));
    const again = elementOf(h, "menu").id;
    expect(before).not.toContain(again);
    expect(destroyed(h)).toEqual(before);
    await finish(h);
    expect(destroyed(h)).toEqual(before);
    expect(keys(h)).toEqual(["menu", "menu/pause"]);
    expect(elementOf(h, "menu").id).toBe(again);
  });

  test("lets go of the fonts of the outer one once the inner one has left", async () => {
    const h = await showing(open("menu", "pause"));
    const assets = h.game.module.assets!;
    vi.spyOn(assets, "retireLayout").mockImplementation((_name, key) => `pin:${key}`);
    const released = vi.spyOn(assets, "releaseRetiredLayout");
    await apply(h, open("menu", "settings"));
    await apply(h, close("menu"));
    expect(released).not.toHaveBeenCalled();
    await finish(h);
    expect(released.mock.calls.flat()).toEqual(["pin:menu/pause", "pin:menu", "pin:menu/settings"]);
  });

  test.each<[string, (h: Harness) => unknown]>([
    ["the outer one closes at once", (h) => ui(h).applyLayoutInstructions([close("menu")], true)],
    ["the game is reset", async (h) => {
      await apply(h, close("menu"));
      h.game.reset();
    }],
  ])("takes both away when %s", async (_, happens) => {
    const h = await showing(open("menu", "pause"));
    const menu = elementOf(h, "menu").id;
    await apply(h, open("menu", "settings"));
    await happens(h);
    await flushMicrotasks(10);
    expect(destroyed(h)).toContain(menu);
    expect(keys(h)).toEqual([]);
    const count = destroyed(h).filter((id) => id === menu).length;
    await finish(h);
    expect(destroyed(h).filter((id) => id === menu)).toHaveLength(count);
  });
});

describe("a story line that turns a slot and closes the layout around it (I-3010)", () => {
  const turned = async () => {
    const h = await start(
      INTERFACE + scene("[[open menu to pause]] One.", "[[open menu to settings]] [[close menu]] Two.", "Three."),
      { holdPresence: true },
    );
    const ids = ["menu/pause", "menu"].map((key) => elementOf(h, key).id);
    h.releasePresence();
    h.reset();
    await clickToContinue(h);
    await flushMicrotasks(60);
    return { h, ids };
  };

  test("plays the leaving of the one it turned from to its end", async () => {
    const { h, ids } = await turned();
    expect(hiding(h)).toContain(ids[0]);
    expect([destroyed(h), hiddenByAnimation(h), keys(h)]).toEqual([[], [], []]);
    await finish(h);
    expect(destroyed(h)).toEqual(ids);
  });

  test("leaves nothing behind when the motion is settled", async () => {
    const { h, ids } = await turned();
    ui(h).setMotion(false);
    await flushMicrotasks(10);
    expect(destroyed(h).sort()).toEqual([...ids].sort());
    await finish(h);
    expect(destroyed(h)).toHaveLength(ids.length);
  });
});
