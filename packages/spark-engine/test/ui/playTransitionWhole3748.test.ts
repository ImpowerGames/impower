import { describe, expect, test } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import {
  MAIN_URI,
  createHarness,
  flattenMessages,
  flushMicrotasks,
  settle,
} from "./harness/uiTestHarness";

const STORY = `override style.dialogue {
  (>> speakername) {
    font_family = "chelsea_market"
  }
}

define character.raffles {
  name = "RAFFLES"
}

replace layout stage {
  backdrop { image "black" }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

scene start
  Raffles sighs.
  raffles: Hospitals are rackets, Bunny.
end
`;

const PICTURE_STORY = `define image.HERO {
  src = "https://example.com/hero.png"
}

replace layout stage {
  portrait #clear { image }
}
replace layout main {
  content #kind=action #clear { text }
}

scene start
  [[show portrait HERO]]
  After picture.
end
`;

const BOX_ART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
</svg>`;

const BOX_ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX_ART }] as any[];

const BOXED_STORY = `replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout action {
  content #clear { text }
}

define style.box {
  image = "ui_box"
}

scene start
  The doors shut.
end
`;

const FONT_STORY = `override config.ui {
  layouts_initial = { }
}

define font.fancy {
  src = "https://example.com/fancy.woff2"
}

override style.dialogue {
  (>> speakername) {
    font_family = "fancy"
  }
}

define character.raffles {
  name = "RAFFLES"
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

scene start
  raffles: Hospitals are rackets, Bunny.
end
`;

const lineOf = (source: string, text: string) =>
  source.split("\n").findIndex((line) => line.includes(text));

const uiBatches = (messages: any[]) =>
  messages
    .filter((m) => m.method === "ui/batch" && m.params?.beat !== undefined)
    .map((m) => m.params);

const looseUiOps = (messages: any[]) =>
  flattenMessages(messages).filter(
    (m) =>
      m.method?.startsWith("ui/") &&
      !(m.method === "ui/batch" && m.params?.beat !== undefined),
  );

const opsOf = (batch: any) => flattenMessages(batch.messages);

const reconciles = (batch: any) =>
  opsOf(batch).some((m: any) => m.method === "ui/reconcile-begin");

const writesText = (batch: any, text: string) =>
  opsOf(batch)
    .filter((m: any) => m.method === "ui/write-text")
    .some((m: any) =>
      (m.params?.instructions ?? [])
        .map((i: any) => i.text ?? "")
        .join("")
        .includes(text),
    );

const connect = async (
  options: {
    simulation?: "success" | "fail";
    holdForFirstBeat?: boolean;
    source?: string;
    assets?: any[];
    autoOpenAll?: boolean;
    beforeConnect?: (game: Game) => void;
  } = {},
) => {
  const source = options.source ?? STORY;
  const h = createHarness(source, 0, {
    holdForFirstBeat: options.holdForFirstBeat ?? true,
    ...(options.assets ? { assets: options.assets } : {}),
    autoOpenAll: options.autoOpenAll,
    beforeConnect: (game: Game) => {
      game.context.system.composeBeats = true;
      game.context.system.previewing = undefined;
      if (options.simulation) {
        game.simulation = options.simulation;
      }
      options.beforeConnect?.(game);
    },
  });
  await h.ready;
  h.jumpToFlow("start");
  return h;
};

const expectWholeFirstBeat = (batch: any, text: string) => {
  expect(batch).toBeTruthy();
  expect(batch.sweep).toBe(true);
  expect(batch.settled).toBe(true);
  expect(reconciles(batch)).toBe(true);
  expect(writesText(batch, text)).toBe(true);
};

describe("Play builds the screen in one frame (#3748)", () => {
  test("the connect reconcile waits for the first beat and goes out with it, still, in one swept batch", async () => {
    const h = await connect({ simulation: "success" });
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    expect(looseUiOps(h.messages)).toEqual([]);
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    expect(looseUiOps(h.messages).filter((m: any) => !["ui/motion-ended", "ui/words-painted"].includes(m.method))).toEqual([]);
    expectWholeFirstBeat(uiBatches(h.messages)[0], "Raffles sighs");
  });

  test("a Play that cannot reach its line rewinds and still shows the connect and its first beat together", async () => {
    const h = await connect({ simulation: "fail" });
    h.game.setStartFrom({ file: MAIN_URI, line: lineOf(STORY, "Raffles sighs") });
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    expectWholeFirstBeat(uiBatches(h.messages)[0], "Raffles sighs");
  });

  test("a start that never simulated also shows the held connect with its first beat", async () => {
    const h = await connect();
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    expectWholeFirstBeat(uiBatches(h.messages)[0], "Raffles sighs");
  });

  test("a connect that does not hold for the first beat shows its reconcile at once", async () => {
    const h = await connect({ simulation: "success", holdForFirstBeat: false });

    const [shown] = uiBatches(h.messages);
    expect(shown?.sweep).toBe(true);
    expect(reconciles(shown)).toBe(true);
    expect(writesText(shown, "Raffles sighs")).toBe(false);
  });

  test("a connect to a game already running shows its reconcile at once", async () => {
    const h = await connect({ simulation: "success" });
    h.game.start();
    await settle(h);
    h.reset();

    await h.reconnect();
    await flushMicrotasks(10);

    const [shown] = uiBatches(h.messages);
    expect(shown?.sweep).toBe(true);
    expect(reconciles(shown)).toBe(true);
  });

  test("a start that pauses on a breakpoint before its first beat shows the held connect", async () => {
    const h = await connect({ simulation: "success", source: PICTURE_STORY });
    h.game.startDebugging();
    h.game.setBreakpoints([{ file: MAIN_URI, line: lineOf(PICTURE_STORY, "After picture") }]);

    h.game.start();
    await flushMicrotasks(20);

    expect(h.game.paused).toBe(true);
    const [shown] = uiBatches(h.messages);
    expect(shown?.sweep).toBe(true);
    expect(reconciles(shown)).toBe(true);
  });

  test("a held Play's first batch leaves out the style picture of a holder the script hid, and the readback keeps it hidden", async () => {
    for (const hiding of ["hide", "style", "restored"] as const) {
      const h = await connect({
        simulation: "success",
        source: BOXED_STORY,
        assets: BOX_ASSETS,
        beforeConnect: (game) => {
          if (hiding === "restored") {
            void game.module.ui.style.update("box", { display: "none" });
          }
        },
      });
      const ui = h.game.module.ui;
      const box = (ui as any).findElements("box", true)[0];
      if (hiding === "hide") {
        ui.hide("box");
      } else if (hiding === "style") {
        await ui.style.update("box", { display: "none" });
      }
      h.game.start();
      await settle(h);
      const [first] = uiBatches(h.messages);
      expect(first?.settled, hiding).toBe(true);
      const holders = flattenMessages(first.settledPictures ?? []).flatMap((m: any) => m.params?.elements ?? []);
      expect(holders, hiding).not.toContain(box.id);

      const from = h.messages.length;
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: box.id, image: "ui_box" } } as any);
      await flushMicrotasks(40);
      const readback = flattenMessages(h.messages.slice(from));
      expect(
        readback.some((m: any) => m?.method === "ui/update" && m.params?.element === box.id && m.params?.style?.display === null),
        hiding,
      ).toBe(false);
    }
  });

  for (const waiting of [false, true]) {
    test(`a first line whose layout mounts late goes out with its name and words in the held connect's batch${waiting ? ", while the screen still waits on other work" : ""}`, async () => {
      const h = await connect({ simulation: "success", source: FONT_STORY, autoOpenAll: false });
      let realize = () => {};
      if (waiting) {
        h.game.module.ui.composeWait(new Promise<void>((resolve) => (realize = resolve)));
      }
      h.game.start();
      await settle(h);
      if (waiting) {
        expect(uiBatches(h.messages)).toEqual([]);
        realize();
        await settle(h);
      }

      const drawn = uiBatches(h.messages);
      expectWholeFirstBeat(drawn[0], "Hospitals are rackets");
      expect(writesText(drawn[0], "RAFFLES")).toBe(true);
      expect(drawn.slice(1).some((batch) => writesText(batch, "Hospitals"))).toBe(false);
    });
  }

  test("a stream ending before the first beat shows the held connect once its screen is realized", async () => {
    const h = await connect({ simulation: "success" });
    const ui = h.game.module.ui as any;
    let realize!: () => void;
    ui.composeWait(new Promise<void>((resolve) => (realize = resolve)));
    ui._state.streams = { "main:s": { ended: true, entries: [] } };

    ui.streams.end();
    await flushMicrotasks(10);
    expect(uiBatches(h.messages)).toEqual([]);

    realize();
    await flushMicrotasks(10);
    const [shown, ...more] = uiBatches(h.messages);
    expect(more).toEqual([]);
    expect(shown?.sweep).toBe(true);
    expect(reconciles(shown)).toBe(true);
  });
});
