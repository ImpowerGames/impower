import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const pathAt = (y: number) => `M10,${y} C30,${y} 70,${y} 90,${y} C70,${y + 5} 30,${y + 5} 10,${y}Z`;
const vector = (children: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="120" viewBox="0 0 100 120">${children}</svg>`;
const rim = vector(
  `<g data-name="rim.flat default"><path data-name="edge" fill="red" d="${pathAt(40)}"/></g><g data-name="rim.bent"><path data-name="edge" fill="red" d="${pathAt(100)}"/></g>`,
);
const slow = vector('<rect id="slow" x="0" y="0" width="8" height="8" fill="blue"/>');
const quick = vector('<rect id="quick" x="92" y="0" width="8" height="8" fill="green"/>');
const file = (name: string, data: string) => ({ uri: `inmemory:///${name}.svg`, name, type: "image", ext: "svg", data });
const FILES = [file("rim", rim), file("slow", slow), file("quick", quick)];
const dataUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
const SOURCE = `morph bend {
  method = match
  timing {
    trigger = change
    duration = 0.04
    easing = linear
  }
}
scene start
  [[show portrait rim:rim.flat]]
  First.
  [[show portrait rim:rim.bent]]
  Second.
end`;

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function begin(mode: "segments" | "zero" | "reverse" | "control") {
  const script = mode === "reverse" ? SOURCE.replace("    easing = linear", "    easing = linear\n    direction = reverse") : SOURCE;
  const h = createDOMHarness(script, 0, { files: FILES });
  const doc = h.overlay.ownerDocument;
  const undoLayout = layOutPictures(doc, { width: 400, height: 300 }, ".image > .instance:not(.zero-area)");
  const style = doc.createElement("style");
  style.textContent =
    ".image > .instance.zero-area { box-sizing: border-box !important; width: 0px !important; height: 0px !important; padding: 0 !important; border: 0 !important; background-size: 100% 100% !important; background-repeat: no-repeat !important; } .image > .instance.blended { background-blend-mode: multiply, normal, normal !important; }";
  doc.head.appendChild(style);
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
  playback.attachClock(h);
  const poses = drawPosesOnCanvases(playback, { files: FILES, text: (src) => (src.includes("slow") ? slow : src.includes("quick") ? quick : undefined) });
  let unblock = () => {};
  const gate = new Promise<void>((resolve) => (unblock = resolve));
  let blocked = false;
  const raster = playback.raster.bind(playback);
  const picture = playback.picture.bind(playback);
  vi.spyOn(playback, "picture").mockImplementation(async (src) => {
    if (mode === "reverse" && src === FILES[1]!.uri) {
      blocked = true;
      await gate;
    }
    return picture(src);
  });
  vi.spyOn(playback, "raster").mockImplementation(async (...args) => {
    if (mode === "segments" && args[0].text.includes("slow")) {
      blocked = true;
      await gate;
    }
    return raster(...args);
  });
  cleanup = () => {
    unblock();
    h.ui.onDispose();
    undoLayout();
    style.remove();
  };
  const mount = playback.mount.bind(playback);
  vi.spyOn(playback, "mount").mockImplementation((span, content, background, kind, base, group, pictures, held, ahead) => {
    const change = content.plays.find((play) => play.timing.trigger === "change");
    if (kind !== "background" || !change || mode === "control") return mount(span, content, background, kind, base, group, pictures, held, ahead);
    if (mode === "zero") {
      span.classList.add("zero-area");
      return mount(span, content, background, kind, base, group, pictures, held, ahead);
    }
    if (mode === "reverse") {
      return mount(span, content, `url("${FILES[1]!.uri}"), ${background}`, kind, base, group, [
        ...(pictures ?? []),
        { vector: true, layer: 1, span: 1, files: [{ name: FILES[1]!.name, src: FILES[1]!.uri }] },
      ], held, ahead);
    }
    const original = pictures?.find((entry) => entry.layer === change.layer);
    if (change.layer !== 0 || change.picture || original?.files.length !== 1) throw new Error("Expected a single SVG file with a still-layer morph");
    const layered = { ...original, span: 3, files: [...original.files, ...FILES.slice(1).map(({ name, data }) => ({ name, src: dataUrl(data) }))] };
    span.classList.add("blended");
    return mount(span, content, `url("${dataUrl(quick)}"), url("${dataUrl(slow)}"), ${background}`, kind, base, group, [layered], held, ahead);
  });
  await h.ready;
  h.overlay.querySelector<HTMLElement>(".layouts")?.style.setProperty("opacity", "1");
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  const instance = () => h.overlay.querySelector<HTMLElement>(".portrait .image > .instance");
  const first = instance();
  await h.display(h.nextBeat()!, false);
  const layer = () => playback.layersIn(h.overlay).find((entry) => entry.span === instance());
  const shadow = () => instance()?.querySelector(":scope > .morph")?.shadowRoot;
  await until(() => instance() !== first && !!shadow(), "the arriving portrait");
  const edge = () => {
    for (const text of poses.shownTexts(shadow())) {
      const svg = new DOMParser().parseFromString(text, "image/svg+xml");
      for (const path of svg.querySelectorAll("path")) {
        if (path.closest('[style*="display:none"], [style*="display: none"]')) continue;
        const [, y] = (path.getAttribute("d") ?? "").match(/[-+]?\d+(?:\.\d+)?/g) ?? [];
        if (y !== undefined) return Number(y);
      }
    }
    return undefined;
  };
  return { playback, poses, instance, shadow, layer, edge, unblock, blocked: () => blocked };
}

const ticks = (playback: MorphPlayback, edge: () => number | undefined, count = 4) =>
  Array.from({ length: count }, () => {
    playback.advance(1 / 60);
    return edge();
  });

describe("the edges of when a change play counts as shown (#3105)", () => {
  test("a painted segment of a blended still does not start the change in a segment that has not painted", async () => {
    const p = await begin("segments");
    await until(
      () =>
        p.blocked() &&
        p.poses.shownTexts(p.shadow()).some((text) => text.includes('id="quick"')) &&
        p.poses.rasterized.filter((entry) => entry.text?.includes("data-morph")).length >= 2,
      "the other segment and the change's poses",
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(p.shadow()!.querySelectorAll("canvas")).toHaveLength(2);
    expect(p.layer()?.drawn).toBe(false);
    expect(ticks(p.playback, p.edge, 6)).toEqual(Array(6).fill(undefined));
    p.unblock();
    await until(() => p.edge() !== undefined, "the rim segment's first paint");
    expect([p.edge(), ...ticks(p.playback, p.edge)]).toEqual([40, 40, 70, 100, 100]);
  });

  test("only the canvas whose segment holds the change counts as its paint", () => {
    const overlay = document.createElement("div");
    const span = document.createElement("span");
    overlay.append(span);
    document.body.append(overlay);
    const playback = MorphPlayback.for(overlay);
    playback.configure({ requestFrame: () => 1, cancelFrame: () => {} });
    playback.attachClock(overlay);
    const layer = playback.mount(span, { epoch: 0, plays: [] }, "none", "background", "");
    const occurrence = playback.occurrenceFor("segment", {
      trigger: "change",
      duration: 0.04,
      delay: 0,
      iterations: 1,
      easing: "linear",
      direction: "normal",
    });
    const target = { segment: { layers: [0] }, painted: undefined as string | undefined };
    const sibling = { segment: { layers: [1] }, painted: "only the second segment" };
    const still = { files: {}, canvases: [target, sibling] };
    Object.assign(layer, {
      stills: [still],
      images: [{ plays: [{ occurrence }], poses: { still, index: 0, showing: { running: false, queue: [] } } }],
    });
    vi.spyOn(layer, "render").mockImplementation(() => {});
    vi.spyOn(layer, "drawn", "get").mockReturnValue(false);
    try {
      playback.startChange(occurrence);
      playback.advance(1 / 60);
      playback.advance(1 / 60);
      expect(playback.playhead(occurrence)).toMatchObject({ offset: 0 });
    } finally {
      overlay.remove();
    }
  });

  test("a reverse change starts from its painted rest pose while another picture on its layer loads", async () => {
    const p = await begin("reverse");
    await until(
      () => p.blocked() && p.edge() === 100 && p.poses.rasterized.filter((entry) => entry.text?.includes("data-morph")).length >= 2,
      "the rest pose and the reverse poses",
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(p.layer()?.drawn).toBe(false);
    expect(ticks(p.playback, p.edge)).toEqual([100, 70, 40, 40]);
  });

  test("an ordinary change paints its start and middle poses on separate ticks", async () => {
    const p = await begin("control");
    await until(() => p.edge() === 40 && !!p.layer()?.drawn, "the rim and its poses");
    expect(ticks(p.playback, p.edge)).toEqual([40, 70, 100, 100]);
  });

  test("a change committed with no drawing area starts when its picture first gains one", async () => {
    const p = await begin("zero");
    expect(p.instance()!.classList.contains("zero-area")).toBe(true);
    expect(p.layer()?.drawn).toBe(true);
    expect(ticks(p.playback, p.edge, 6)).toEqual(Array(6).fill(undefined));
    p.instance()!.classList.remove("zero-area");
    p.layer()!.layout();
    await until(() => p.edge() !== undefined && !!p.layer()?.drawn, "the resized rim and its poses");
    expect(ticks(p.playback, p.edge)).toEqual([40, 70, 100, 100]);
  });
});
