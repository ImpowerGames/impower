import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { SHOWING_ATTRIBUTE } from "../../../spark-dom/src/utils/getStyleContent";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";
import { cascadeStyleImages } from "./styleImageBridge";

vi.setConfig({ testTimeout: 60_000 });

const DIALOGUE = "M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z";
const ACTION = "M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="rim.dialogue default"><path data-name="edge" d="${DIALOGUE}" fill="#e5bd2f"/></g>
<g data-name="rim.action"><path data-name="edge" d="${ACTION}" fill="#111111"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define morph.box_rim_in {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) { rim { state = "action" } }
  }
  timing {
    trigger = "change"
    duration = 0.04
    easing = "linear"
    frame_rate = 120
  }
}

scene start
  [[show portrait ui_box:rim.dialogue]]
  Talk.
  [[show portrait ui_box:rim.action]]
  Act.
end
`;

const top = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)[1]!;

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.restoreAllMocks();
});

async function setup(options: { budget?: number; stageElapsed?: number } = {}) {
  const h = createDOMHarness(SOURCE, 0, { files: FILES });
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  if (options.budget !== undefined) {
    Object.defineProperty(playback, "frameBudget", { configurable: true, value: () => options.budget! });
  }
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const visibleEdge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];

  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(20);
  await vi.waitFor(() => expect(visibleEdge()).toBe(40), { timeout: 4000 });
  playback.attachClock(h);

  const first = span()!;
  let heldLayer: MorphLayer | undefined;
  if (options.stageElapsed !== undefined) {
    const mount = playback.mount.bind(playback);
    vi.spyOn(playback, "mount").mockImplementation((el, content, background, kind, base, group, pictures, held, ahead) => {
      const layer = mount(el, content, background, kind, base, group, pictures, true, ahead);
      if (kind === "background" && content.plays.some((play) => play.timing.trigger === "change")) {
        heldLayer = layer;
      }
      return layer;
    });
  }

  return {
    h,
    playback,
    first,
    span,
    visibleEdge,
    heldLayer: () => heldLayer,
  };
}

describe("a change morph shows the right box style on its first frame (#3713)", () => {
  test("a budgeted-out change morph snaps directly to the target box style without flashing the previous style for a frame", async () => {
    const { h, first, span, visibleEdge } = await setup({ budget: 0 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(span()?.__sdMorph?.drawn).toBe(true), { timeout: 4000 });
    expect(visibleEdge()).toBe(100);
  });

  test("a staged budgeted-out change morph renders the target box style immediately upon release before any frame tick", async () => {
    const { h, playback, first, span, visibleEdge, heldLayer } = await setup({ budget: 0, stageElapsed: 0 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(heldLayer()?.drawn).toBe(true), { timeout: 4000 });
    heldLayer()!.release();
    heldLayer()!.refit();
    expect(visibleEdge()).toBe(100);
    playback.advance(1 / 60);
    expect(visibleEdge()).toBe(100);
  });

  test("a staged change morph whose clock advanced past duration while held renders its start pose immediately upon release", async () => {
    const { h, playback, first, span, visibleEdge, heldLayer } = await setup({ stageElapsed: 0.1 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(heldLayer()?.drawn).toBe(true), { timeout: 4000 });
    playback.advance(0.1);
    heldLayer()!.release();
    expect(visibleEdge()).toBe(40);
    playback.advance(1 / 60);
    expect(visibleEdge()).toBe(40);
    playback.advance(0.02);
    expect(visibleEdge()).toBeGreaterThan(40);
    expect(visibleEdge()).toBeLessThan(100);
  });

  const PREVIEW_SOURCE = `define character.hero {
  name = "HERO"
}

replace layout textbox {
  talkbox {
    box #clear {
      image
    }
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

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "120px"
  image = "ui_box"
  (@showing(action)) {
    image = "ui_box:rim.action"
  }
}

define morph.box_rim_in {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) { rim { state = "action" } }
  }
  timing {
    trigger = "change"
    duration = 0.04
    easing = "linear"
  }
}

scene start
  The room is quiet.

  HERO:
    Why are the police here??

  Raffles springs up wearing a BAGGY WOOL CAP.
end
`;

  test("scrubbing in preview mode between dialogue and action boxes renders the new box style immediately without flashing the previous style", async () => {
    const previewSource = PREVIEW_SOURCE;
    const dialogueLine = previewSource.split("\n").findIndex((l) => l.includes("Why are the police here??"));
    const actionLine = previewSource.split("\n").findIndex((l) => l.includes("BAGGY WOOL CAP"));

    const h = createDOMHarness(previewSource, 0, { files: FILES, autoOpenAll: false, reactive: true, compose: true });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    await h.ready;
    cascadeStyleImages(h.overlay, (el) => {
      if (!el.classList.contains("box")) return "";
      const showing = el.closest(`[${SHOWING_ATTRIBUTE}]`)?.getAttribute(SHOWING_ATTRIBUTE)?.split(/\s+/) ?? [];
      return showing.includes("action") ? '"ui_box:rim.action"' : '"ui_box"';
    });
    let allowStyleReports = true;
    const origReadStyleImages = (h.ui as unknown as { readStyleImages: (...args: unknown[]) => unknown }).readStyleImages.bind(h.ui);
    vi.spyOn(h.ui as unknown as { readStyleImages: (...args: unknown[]) => unknown }, "readStyleImages").mockImplementation((...args) => {
      if (!allowStyleReports) return {};
      return origReadStyleImages(...args);
    });

    const pictureOf = () => {
      const boxEl = h.overlay.querySelector(".box") as HTMLElement | null;
      if (!boxEl || boxEl.style.display === "none") return "";
      const spanEl = boxEl.querySelector(".image > .instance") as HTMLElement | null;
      return spanEl?.getAttribute("image") ?? "";
    };

    await h.edit(previewSource, dialogueLine);
    await untilShown(h.overlay);
    origReadStyleImages();
    await flushMicrotasks(40);
    await untilShown(h.overlay);
    expect(pictureOf()).toBe("ui_box");

    allowStyleReports = false;
    const seenOnAction: string[] = [];
    const observer = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => {
      const text = h.overlay.querySelector(".textbox")?.textContent ?? "";
      if (text.includes("BAGGY WOOL CAP")) {
        seenOnAction.push(pictureOf());
      }
    });
    observer.observe(h.overlay, { childList: true, subtree: true, attributes: true });

    await h.edit(previewSource, actionLine);
    await untilShown(h.overlay);
    seenOnAction.push(pictureOf());
    observer.disconnect();

    const shownOnAction = seenOnAction.filter(Boolean);
    expect(shownOnAction.length).toBeGreaterThan(0);
    expect(shownOnAction).toEqual(shownOnAction.map(() => "ui_box:rim.action"));
    expect(pictureOf()).toBe("ui_box:rim.action");

    allowStyleReports = true;
    origReadStyleImages();
    await flushMicrotasks(40);
    await untilShown(h.overlay);
    expect(pictureOf()).toBe("ui_box:rim.action");

    allowStyleReports = false;
    const seenOnDialogue: string[] = [];
    const observerBack = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => {
      const text = h.overlay.querySelector(".textbox")?.textContent ?? "";
      if (text.includes("Why are the police here??")) {
        seenOnDialogue.push(pictureOf());
      }
    });
    observerBack.observe(h.overlay, { childList: true, subtree: true, attributes: true });

    await h.edit(previewSource, dialogueLine);
    await untilShown(h.overlay);
    seenOnDialogue.push(pictureOf());
    observerBack.disconnect();

    const shownOnDialogue = seenOnDialogue.filter(Boolean);
    expect(shownOnDialogue.length).toBeGreaterThan(0);
    expect(shownOnDialogue).toEqual(shownOnDialogue.map(() => "ui_box"));
    expect(pictureOf()).toBe("ui_box");
  });

  test("applies settled style pictures when a queued settled batch is force-flushed", async () => {
    const previewSource = PREVIEW_SOURCE;
    const dialogueLine = previewSource.split("\n").findIndex((l) => l.includes("Why are the police here??"));
    const actionLine = previewSource.split("\n").findIndex((l) => l.includes("BAGGY WOOL CAP"));

    const h = createDOMHarness(previewSource, 0, { files: FILES, autoOpenAll: false, reactive: true, compose: true });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    await h.ready;
    cascadeStyleImages(h.overlay, (el) => {
      if (!el.classList.contains("box")) return "";
      const showing = el.closest(`[${SHOWING_ATTRIBUTE}]`)?.getAttribute(SHOWING_ATTRIBUTE)?.split(/\s+/) ?? [];
      return showing.includes("action") ? '"ui_box:rim.action"' : '"ui_box"';
    });
    let allowStyleReports = true;
    const origReadStyleImages = (h.ui as unknown as { readStyleImages: (...args: unknown[]) => unknown }).readStyleImages.bind(h.ui);
    vi.spyOn(h.ui as unknown as { readStyleImages: (...args: unknown[]) => unknown }, "readStyleImages").mockImplementation((...args) => {
      if (!allowStyleReports) return {};
      return origReadStyleImages(...args);
    });

    const pictureOf = () => {
      const boxEl = h.overlay.querySelector(".box") as HTMLElement | null;
      if (!boxEl || boxEl.style.display === "none") return "";
      const spanEl = boxEl.querySelector(".image > .instance") as HTMLElement | null;
      return spanEl?.getAttribute("image") ?? "";
    };

    await h.edit(previewSource, dialogueLine);
    await untilShown(h.overlay);
    origReadStyleImages();
    await flushMicrotasks(40);
    await untilShown(h.overlay);
    expect(pictureOf()).toBe("ui_box");

    allowStyleReports = false;
    const uiInternal = h.ui as unknown as {
      drawingPending: () => boolean;
      flushPendingBatch: (force?: boolean) => void;
    };
    const drawingSpy = vi.spyOn(uiInternal, "drawingPending").mockReturnValue(true);

    await h.edit(previewSource, actionLine);
    await flushMicrotasks(40);
    expect(pictureOf()).toBe("ui_box");

    drawingSpy.mockRestore();
    uiInternal.flushPendingBatch(true);
    await flushMicrotasks(40);

    expect(h.overlay.querySelector(".textbox")?.textContent ?? "").toContain("BAGGY WOOL CAP");
    expect(pictureOf()).toBe("ui_box:rim.action");
  });
});
