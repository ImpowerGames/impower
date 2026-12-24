import { describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { cascadeStyleImages } from "./styleImageBridge";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.folded"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const source = (blocks: string) => `define config.ui {
  layouts_initial = { }
}

screen textbox {
  textbox {
    box { image }
    textboxcontent {
      slot
    }
  }
}

define style.box {
  image = "ui_box"
${blocks}
}

layout talk in textbox {
  dialogue #clear { text }
}

define morph.unfold {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.2
  }
}
`;

const LINE = {
  end: 1,
  layout: { talk: [{ control: "open", name: "talk" }] },
  text: { dialogue: [..."Hello."].map((text, i) => ({ text, after: i * 0.05 })) },
};

const FOLDING = source(`  (@initial) { image = "ui_box:shape.folded" }
  (@hide) { image = "ui_box:shape.folded" }`);

const HOLDING = source(`  (@show) { image = "ui_box:shape.folded" }`);

const FADING = source(`  (@initial) { opacity = 0 }`);

const PRESENCE = "data-presence";

const cascaded = (el: Element, folded: readonly string[]): string => {
  if (!el.classList.contains("box")) {
    return "";
  }
  const marked = el.closest(`[${PRESENCE}]`)?.getAttribute(PRESENCE);
  return marked && folded.includes(marked) ? '"ui_box:shape.folded"' : '"ui_box"';
};

const inner = (messages: any[]): any[] =>
  messages.flatMap((m) => (Array.isArray(m?.params?.messages) ? inner(m.params.messages) : [m]));

async function open(text: string, folded: readonly string[]) {
  const sent: any[] = [];
  const h = createDOMHarness(text, 0, {
    files: FILES,
    autoOpenAll: false,
    reactive: true,
    afterEachMessage: (message) => sent.push(message),
  });
  await h.ready;
  await flushMicrotasks(10);
  cascadeStyleImages(h.overlay, (el) => cascaded(el, folded));
  (h.game.context.system as any).composeBeats = true;
  (h.game.context.system as any).previewing = undefined;
  h.game.module.ui.setMotion(true);
  const answers: Record<string, string>[] = [];
  const ui = h.ui as any;
  const answer = ui.answerStyleImages.bind(ui);
  ui.answerStyleImages = async (elements: readonly string[]) => {
    const values = await answer(elements);
    answers.push(values);
    return values;
  };
  let finishBend!: () => void;
  const bend = new Promise<void>((resolve) => {
    finishBend = resolve;
  });
  const after = vi.spyOn(MorphPlayback.for(h.overlay), "after").mockReturnValue(bend);
  return { h, sent, answers, finishBend, after };
}

const pass = async (rounds = 15, coordinator?: Coordinator<any>) => {
  for (let i = 0; i < rounds; i += 1) {
    coordinator?.onUpdate({ deltaMS: 50 } as Clock);
    await flushMicrotasks(40);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const boxWrites = (sent: any[]) =>
  inner(sent).filter((m) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length > 0);

const shown = (write: any) => write.params.instructions[0].content.imageNames;

const lineTexts = (sent: any[]) =>
  inner(sent).filter((m) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.instructions.length);

const boxId = (h: DOMHarness) => {
  const box = h.overlay.querySelector(".box") as HTMLElement | null;
  if (!box) {
    throw new Error("no box in the player");
  }
  return (box as any).__sdId as string;
};

describe("a box whose style sets `image` in `@initial` and `@hide` (#3065)", () => {
  test("the player reports the `@initial` picture before the settled one, and the line's text waits for the bend", async () => {
    const { h, sent, answers, finishBend, after } = await open(FOLDING, ["initial", "hide"]);
    try {
      const line = new Coordinator(h.game, LINE as any);
      await pass(15, line);
      const id = boxId(h);
      expect(answers.filter((values) => id in values).map((values) => values[id])).toEqual(["ui_box:shape.folded", "ui_box"]);
      expect(boxWrites(sent).map((write) => [shown(write), write.params.instant, Boolean(write.params.bends)])).toEqual([
        ["ui_box:shape.folded", true, false],
        ["ui_box", false, true],
      ]);
      expect(after).toHaveBeenCalled();
      expect(lineTexts(sent).map((m) => Boolean(m.params.held))).toEqual([true]);
      finishBend();
      await pass(15, line);
      expect(lineTexts(sent).some((m) => !m.params.held)).toBe(true);
    } finally {
      finishBend();
      after.mockRestore();
    }
  });

  test("a #clear box leaves its `@initial` and settled pictures to the bend", async () => {
    const { h, sent, finishBend, after } = await open(FOLDING.replace("box { image }", "box #clear { image }"), ["initial", "hide"]);
    try {
      const line = new Coordinator(h.game, LINE as any);
      await pass(15, line);
      expect(boxWrites(sent).map((write) => [shown(write), write.params.instant, Boolean(write.params.bends)])).toEqual([
        ["ui_box:shape.folded", true, false],
        ["ui_box", false, true],
      ]);
    } finally {
      finishBend();
      after.mockRestore();
    }
  });

  test("the next line's #clear leaves a style-drawn box and its unfinished arrival alone", async () => {
    const { h, sent, finishBend, after } = await open(FOLDING.replace("box { image }", "box #clear { image }"), ["initial", "hide"]);
    try {
      const first = new Coordinator(h.game, LINE as any);
      await pass(15, first);
      const id = boxId(h);
      const picture = h.overlay.querySelector(".box .image img.object");
      expect(picture).not.toBeNull();
      sent.length = 0;
      const second = new Coordinator(h.game, { ...LINE, text: { dialogue: [{ text: "Again." }] } } as any);
      await pass(15, second);
      const hides = inner(sent).filter(
        (m) => m?.method === "ui/update" && m.params.element === id && m.params.style?.display === "none",
      );
      expect({ writes: boxWrites(sent).length, hides: hides.length }).toEqual({ writes: 0, hides: 0 });
      finishBend();
      await pass(15, second);
      const box = h.overlay.querySelector(".box") as HTMLElement;
      expect(box.style.display).not.toBe("none");
      expect(box.querySelector(".image img.object")).toBe(picture);
    } finally {
      finishBend();
      after.mockRestore();
    }
  });

  test("a #clear redraw of a box whose line picture was cleared waits for a presence bend still asking the player", async () => {
    const { h, sent, finishBend, after } = await open(FOLDING.replace("box { image }", "box #clear { image }"), ["initial", "hide"]);
    try {
      const first = new Coordinator(h.game, LINE as any);
      await pass(15, first);
      const ui = h.game.module.ui as any;
      const id = boxId(h);
      const record = ui._state.styleImage?.[id];
      expect(record?.wrote).toBe("ui_box");
      record.held = true;
      delete record.shows;
      const waiting = { elements: new Set([ui.findElementById(id)]), queued: new Map(), pending: new Map(), settled: false, presence: true };
      ui.styleImages._bends.add(waiting);
      sent.length = 0;
      ui.redrawStylePictures(["box"]);
      await flushMicrotasks(10);
      const whileWaiting = boxWrites(sent).length;
      ui.styleImages._bends.delete(waiting);
      ui.redrawStylePictures(["box"]);
      await flushMicrotasks(10);
      expect({ whileWaiting, afterwards: boxWrites(sent).map(shown) }).toEqual({ whileWaiting: 0, afterwards: ["ui_box"] });
    } finally {
      finishBend();
      after.mockRestore();
    }
  });

  test("a leaving box stays in the document until its bend ends", async () => {
    const { h, sent, finishBend, after } = await open(FOLDING, ["initial", "hide"]);
    try {
      after.mockReturnValue(Promise.resolve());
      const line = new Coordinator(h.game, LINE as any);
      await pass(15, line);
      expect(h.overlay.querySelector(".box")).not.toBeNull();
      let ended!: () => void;
      after.mockReturnValue(
        new Promise<void>((resolve) => {
          ended = resolve;
        }),
      );
      sent.length = 0;
      void h.game.module.ui.closeLayout("talk");
      await pass(10);
      expect(boxWrites(sent).map((write) => [shown(write), Boolean(write.params.bends)])).toEqual([["ui_box:shape.folded", true]]);
      expect(h.overlay.querySelector(".box")).not.toBeNull();
      ended();
      await pass(10);
      expect(h.overlay.querySelector(".box")).toBeNull();
    } finally {
      finishBend();
      after.mockRestore();
    }
  });
});

describe("a box whose style sets `image` in `@show` (#3065)", () => {
  test("holds that picture through the arrival and bends to the settled one when the arrival ends", async () => {
    const { h, sent, finishBend, after } = await open(HOLDING, ["show"]);
    const presence = (h.ui as any)._presence;
    let arrive!: () => void;
    const arriving = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const play = vi.spyOn(presence, "play").mockImplementation((async (element: HTMLElement, mark: string) => {
      if (mark === "show" && element.getAttribute(PRESENCE) !== "initial") {
        return;
      }
      element.setAttribute(PRESENCE, mark);
      presence.appeared(element);
      await arriving;
      if (element.getAttribute(PRESENCE) === "show") {
        element.removeAttribute(PRESENCE);
      }
    }) as any);
    try {
      const line = new Coordinator(h.game, LINE as any);
      await pass(15, line);
      expect(boxWrites(sent).map((write) => [shown(write), write.params.instant])).toEqual([["ui_box:shape.folded", true]]);
      expect(lineTexts(sent).map((m) => Boolean(m.params.held))).toEqual([true]);
      arrive();
      await pass(15, line);
      const writes = boxWrites(sent);
      expect(writes.map((write) => [shown(write), Boolean(write.params.bends)])).toEqual([
        ["ui_box:shape.folded", false],
        ["ui_box", true],
      ]);
      expect(writes[1].params.instructions[0].content.morph.plays.map((p: any) => p.morph)).toEqual(["unfold"]);
      expect(lineTexts(sent).map((m) => Boolean(m.params.held))).toEqual([true]);
      finishBend();
      await pass(15, line);
      expect(lineTexts(sent).some((m) => !m.params.held)).toBe(true);
    } finally {
      arrive();
      finishBend();
      play.mockRestore();
      after.mockRestore();
    }
  });
});

describe("a style picture on an arriving element opened outside a line (#3065)", () => {
  test("an `@show` picture reported at the show mark is written, then the box bends to the settled picture", async () => {
    const { h, sent, finishBend, after } = await open(HOLDING, ["show"]);
    try {
      after.mockReturnValue(Promise.resolve());
      void h.game.module.ui.openLayout("talk");
      await pass(15);
      expect(boxWrites(sent).map((write) => [shown(write), write.params.instant, Boolean(write.params.bends)])).toEqual([
        ["ui_box:shape.folded", true, false],
        ["ui_box", false, true],
      ]);
    } finally {
      finishBend();
      after.mockRestore();
    }
  });

  test("a holder whose blocks set no `image` still gets its picture when it arrives", async () => {
    const { h, sent, finishBend, after } = await open(FADING, []);
    try {
      void h.game.module.ui.openLayout("talk");
      await pass(15);
      expect(boxWrites(sent).map(shown)).toEqual(["ui_box"]);
    } finally {
      finishBend();
      after.mockRestore();
    }
  });
});