import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const drive = async (h: any, instant = true) => {
  const beat = h.nextBeat();
  if (beat) {
    await h.display(beat, instant);
    await flushMicrotasks();
  }
  return beat;
};

describe("close and open of the SAME layout in one beat", () => {
  const SOURCE = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
}
layout hud {
  text "HUD"
}

scene start
  [[open hud]]
  Hello.
  [[close hud using fade over 0.5s]] [[open hud]]
  Bye.
end
`;

  test("the layout ends the beat mounted", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    h.jumpToFlow("start");
    const ui: any = h.game.module.ui;

    h.reset();
    await drive(h);
    expect(ui._mountedLayouts.has("hud")).toBe(true);
    await drive(h);
    await drive(h, false);

    expect(ui._mountedLayouts.has("hud")).toBe(true);
  });
});

describe("an open inside another layout is a barrier across DIFFERENT layout names", () => {
  const SOURCE = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
}
layout box {
  slot { hud | menu }
}
layout hud {
  text "HUD"
}
layout menu {
  text "Menu"
}

scene start
  [[open box to hud using fade over 0.5s]] [[open box to menu]]
  Hello.
end
`;

  test("an open before an open inside the same outer layout settles first and is then replaced by it", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    h.jumpToFlow("start");
    const ui: any = h.game.module.ui;

    h.reset();
    await drive(h, false);

    expect(ui._mountedLayouts.has("box/menu")).toBe(true);
    expect(ui._mountedLayouts.has("box/hud")).toBe(false);
    expect(ui._mountedLayouts.has("main")).toBe(true);
  });
});
