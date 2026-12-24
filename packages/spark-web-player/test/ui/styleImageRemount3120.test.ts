import { describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { cascadeStyleImages, captureStyleImageReports } from "./styleImageBridge";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#e0a000"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define character.hero {
  name = "HERO"
}

layout card {
  box {
    image
  }
}

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}

scene start
  HERO:
    Before the card.

  [[open card]]

  HERO:
    The card is open now.

  HERO:
    A second line.
end
`;

const OPEN_LINE = SOURCE.split("\n").findIndex((line) => line.includes("[[open card]]"));

async function previewed() {
  const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false, reactive: true });
  await h.ready;
  await flushMicrotasks(10);
  const checkpoint = h.game.save();
  cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
  const frames: FrameRequestCallback[] = [];
  h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (frame: FrameRequestCallback) => frames.push(frame);
  const tick = async () => {
    for (const frame of frames.splice(0)) {
      frame(0);
    }
    await flushMicrotasks(25);
  };
  const reports = captureStyleImageReports(h.ui);
  await h.preview(OPEN_LINE);
  await flushMicrotasks(40);
  await tick();
  return { h, reports, tick, checkpoint };
}

const box = (h: DOMHarness): HTMLElement => {
  const found = h.overlay.querySelector(".box") as HTMLElement | null;
  if (!found) {
    throw new Error("no box in the player");
  }
  return found;
};

const drawn = (holder: HTMLElement) => ({
  display: holder.style.display,
  pictures: [...holder.querySelectorAll(".image > .instance")].map((instance) => ({
    image: instance.getAttribute("image"),
    shown: instance.querySelector("img.object") != null,
  })),
});

const DRAWN = { display: "", pictures: [{ image: "ui_box", shown: true }] };

describe("a style-drawn picture after the player's elements are reused by a rebuilt game (#3120)", () => {
  test("is drawn again when a new player manager takes over the same elements", async () => {
    const { h, reports, tick } = await previewed();
    const before = box(h);
    expect(reports.map((report) => report.image)).toEqual(["ui_box"]);
    expect(drawn(before)).toEqual(DRAWN);
    reports.length = 0;
    await h.rerender(SOURCE, OPEN_LINE);
    expect(box(h)).toBe(before);
    await tick();
    expect(reports.map((report) => report.image)).toEqual(["ui_box"]);
    expect(drawn(before)).toEqual(DRAWN);
  });

  test("is drawn again when the player samples it before the reconnected game rebuilds it", async () => {
    const { h, reports, tick, checkpoint } = await previewed();
    const before = box(h);
    expect(drawn(before)).toEqual(DRAWN);
    reports.length = 0;
    expect(h.game.load(checkpoint)).toBe(true);
    await h.game.connect((message) => h.router.receive(message));
    expect(h.overlay.querySelector(".box")).toBe(before);
    expect((h.game.module.ui as any).findElementById((before as any).__sdId)).toBeUndefined();
    await tick();
    expect(reports.map((report) => report.image)).toEqual(["ui_box"]);
    await h.preview(OPEN_LINE);
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(25);
    expect(box(h)).toBe(before);
    await tick();
    expect(drawn(before)).toEqual(DRAWN);
  });

  test("is drawn again when a request from the game it replaced is answered after the reconnect", async () => {
    const { h, tick, checkpoint } = await previewed();
    const before = box(h);
    expect(drawn(before)).toEqual(DRAWN);
    const engine = h.game.module.ui as any;
    const id = (before as any).__sdId;
    const replaced = engine.findElementById(id);
    const pending = engine.styleImages.sampleStyleBend({ elements: new Set([replaced]), queued: new Map(), pending: new Map(), settled: false });
    h.game.context.system.composeBeats = true;
    expect(h.game.load(checkpoint)).toBe(true);
    await h.game.connect((message) => h.router.receive(message));
    await h.preview(OPEN_LINE);
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(40);
    expect(engine.findElementById(id)).not.toBe(replaced);
    expect(box(h)).toBe(before);
    await tick();
    expect(await pending).toEqual([]);
    await tick();
    expect(drawn(before)).toEqual(DRAWN);
  });
});
