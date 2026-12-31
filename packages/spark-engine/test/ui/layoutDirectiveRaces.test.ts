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
  const SOURCE = `replace layout main {
  talkbox {
    content #kind=dialogue #clear {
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

describe("two opens inside the same outer layout in one beat", () => {
  const SOURCE = `replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
layout panel {
  slot { hud | menu }
}
layout hud {
  text "HUD"
}
layout menu {
  text "Menu"
}

scene start
  [[open panel to hud using fade over 0.5s]] [[open panel to menu]]
  Hello.
end
`;

  test("the later open takes the place of the earlier one", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    h.jumpToFlow("start");
    const ui: any = h.game.module.ui;

    h.reset();
    await drive(h, false);

    expect(ui._mountedLayouts.has("panel/menu")).toBe(true);
    expect(ui._mountedLayouts.has("panel/hud")).toBe(false);
    expect(ui._mountedLayouts.has("main")).toBe(true);
  });
});
