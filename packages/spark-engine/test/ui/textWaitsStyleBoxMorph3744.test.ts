import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { StylePicturePage, styleBendRequests, styleQuestions } from "./harness/stylePicturePage";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim.action default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#fff"/></g>
<g data-name="screen.on"><path data-name="screen" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const ARROW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><path d="M0,0 L10,5 L0,10Z" fill="#000"/></svg>`;

const ASSETS = [
  { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
  { uri: "inmemory:///ui_arrow.svg", type: "image", name: "ui_arrow", ext: "svg", data: ARROW },
] as any[];

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const idsOf = (h: UIHarness, name: string): string[] => {
  const ui: any = h.game.module.ui;
  const found: string[] = [];
  const visit = (el: any) => {
    if (el.name.split(" ").includes(name)) {
      found.push(el.id);
    }
    el.children.forEach(visit);
  };
  visit(ui._root);
  return found;
};

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const textWrites = (h: UIHarness, target: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params?.target === target && (m.params?.instructions?.length ?? 0) > 0,
  );

async function advanceBeat(
  h: UIHarness,
  options: {
    styleAnswer?: string;
    holdBend?: boolean;
  } = {},
) {
  const beat = h.nextBeat();
  if (!beat) {
    throw new Error("the scene has no more beats");
  }
  const coordinator = new Coordinator(h.game, beat);
  const page = new StylePicturePage(h, () => options.styleAnswer);
  const tick = async (steps = 10) => {
    for (let i = 0; i < steps; i += 1) {
      await flushMicrotasks(20);
      page.play(!options.holdBend);
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
    await flushMicrotasks(30);
  };
  await tick();
  const resolveBends = async () => {
    page.play();
    await tick(5);
  };
  return { coordinator, resolveBends, page };
}

describe("text waits for style-image box morphs (#3744)", () => {
  test("instant-reveal text (letter_pause = 0) is held until the style-image box morph finishes", async () => {
    const source = `define config.ui {
  layouts_initial = { }
}

define typewriter.display {
  letter_pause = 0
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

replace layout textbox {
  textbox {
    box { image }
    textboxcontent {
      slot { dialogue | action | title | heading | transitional | exchange }
      action #clear { text }
      display #clear { text }
    }
  }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(display)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  The ATM hums quietly.
  @display: Maria Manders
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveBends, page } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdBend: true,
    });

    expect(styleQuestions(h)).toEqual([]);
    expect(styleBendRequests(h.messages)).toHaveLength(1);
    expect(page.bent).toHaveLength(1);
    const writesDuringMorph = textWrites(h, "display");
    expect(writesDuringMorph.length).toBeGreaterThan(0);
    expect(writesDuringMorph.every((m: any) => m.params.held === true)).toBe(true);

    await resolveBends();
    const writesAfterMorph = textWrites(h, "display");
    expect(writesAfterMorph.some((m: any) => !m.params.held)).toBe(true);
  });

  test("switching to a premounted layout registers ownStyleBend instead of losing the condition diff in line()", async () => {
    const source = `store mode = "led"

define character.HERO {
  name = "HERO"
}

define config.ui {
  layouts_initial = { }
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

replace layout textbox {
  textbox {
    box { image }
    textboxcontent {
      slot { dialogue | action | title | heading | transitional | exchange | led }
    }
  }
}

layout led {
  led #clear { text }
  stream {
    template.item #variant={mode} {
      note { text }
    }
  }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(led)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  The ATM hums quietly.
  [[open led]]
  @led: Insufficient Funds
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveBends, page } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdBend: true,
    });

    expect(styleQuestions(h)).toEqual([]);
    expect(styleBendRequests(h.messages)).toHaveLength(1);
    expect(page.bent).toHaveLength(1);
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(false);

    await resolveBends();
    const writesAfterMorph = textWrites(h, "led");
    expect(writesAfterMorph.some((m: any) => !m.params.held)).toBe(true);
  });

  test("an incoming style-image report during compose does not consume the beat's box condition diff before endCompose()", async () => {
    const source = `define config.ui {
  layouts_initial = { }
}

define typewriter.led {
  letter_pause = 0.04
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

replace layout textbox {
  textbox {
    box { image }
    badge { image }
    textboxcontent {
      slot { dialogue | action | title | heading | transitional | exchange }
      action #clear { text }
      led #clear { text }
    }
  }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(led)) { image = "ui_box:rim.action:screen.on" }
}

define style.badge {
  image = "ui_arrow"
}

scene start
  The ATM hums quietly.
  @led: Insufficient Funds
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    const [badgeId] = idsOf(h, "badge");
    expect(boxId).toBeTruthy();
    expect(badgeId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const ui: any = h.game.module.ui;
    const origEndCompose = ui.endCompose.bind(ui);
    let injected = false;
    ui.endCompose = async (...args: any[]) => {
      if (!injected) {
        injected = true;
        h.game.connection.receive({
          jsonrpc: "2.0",
          method: "ui/style-image",
          params: { element: badgeId, image: "ui_arrow" },
        } as any);
      }
      return origEndCompose(...args);
    };

    const { resolveBends, page } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdBend: true,
    });

    expect(styleQuestions(h)).toEqual([]);
    expect(styleBendRequests(h.messages)).toHaveLength(1);
    expect(page.bent).toHaveLength(1);
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(false);

    await resolveBends();
    const writesAfterMorph = textWrites(h, "led");
    expect(writesAfterMorph.some((m: any) => !m.params.held)).toBe(true);
  });
});
