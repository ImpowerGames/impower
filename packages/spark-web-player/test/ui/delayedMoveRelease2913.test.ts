import { afterEach, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf, travelAnimations } from "../../../spark-dom/src/utils/placePicture";
import { MorphPlayback, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { MeasureFrame } from "../../src/app/utils/replicate";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

let beatNumber = 0;

const source = `layout main {
  stage {
    badge #clear {
      image
    }
  }
}

scene start
  Nothing yet.
end
`;

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function picture(name: string, srcs: string[], vector: boolean): WriteImageParams {
  return {
    target: "badge",
    instant: false,
    instructions: [{
      control: "show",
      content: {
        background: srcs.map((src) => `url("${src}")`).join(", "),
        imageNames: name,
        srcs,
        pictures: [{
          layer: 0,
          span: srcs.length,
          name,
          ...(vector ? { vector: true as const } : {}),
          files: srcs.map((src) => ({ src, name: src.slice(1) })),
        }],
      },
    }],
  };
}

function delayedMove(delay: string): WriteImageParams["instructions"][number] {
  return {
    control: "animate",
    travel: {
      framing: { x: 0, y: 0.5, zoom: 1 },
      timing: { delay, duration: "1s", easing: "linear" },
    },
  };
}

async function setup() {
  const h = createDOMHarness(source, 0, { compose: true });
  await h.ready;
  await h.rerender(source, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = win.KeyframeEffect.prototype as KeyframeEffect & { options?: EffectTiming };
  const restore: (() => void)[] = [];
  const set = (target: object, key: PropertyKey, descriptor: PropertyDescriptor) => {
    const old = Object.getOwnPropertyDescriptor(target, key);
    restore.push(() => {
      if (old) Object.defineProperty(target, key, old);
      else Reflect.deleteProperty(target, key);
    });
    Object.defineProperty(target, key, { configurable: true, ...descriptor });
  };
  set(effect, "getTiming", {
    value(this: typeof effect) {
      return { delay: Number(this.options?.delay ?? 0), duration: Number(this.options?.duration ?? 0) };
    },
  });
  set(effect, "getComputedTiming", { value: () => ({ progress: 0, endTime: 0 }) });
  set(effect, "setKeyframes", { value: () => {} });
  const StubAnimation = globalThis.Animation;
  set(globalThis, "Animation", {
    value: class extends StubAnimation {
      constructor(effect?: AnimationEffect | null, timeline?: AnimationTimeline | null) {
        super(effect, timeline);
        if (effect?.getTiming().duration === 4000) {
          Object.defineProperty(this, "finished", { value: new Promise(() => {}) });
        }
      }
    },
  });
  for (const doc of [win.document, MeasureFrame.for(h.overlay).document]) {
    set(doc, "timeline", { value: { get currentTime() { return win.performance.now(); } } });
  }
  set(win, "devicePixelRatio", { value: 2 });
  const sheet = win.document.createElement("style");
  sheet.textContent = `
    .badge .instance {
      width: 400px !important;
      height: 225px !important;
      background-size: 100% 100% !important;
      background-position: left top !important;
      background-repeat: no-repeat !important;
    }
    .badge .instance.framed {
      width: 800px !important;
      height: 450px !important;
      background-size: 75% 75% !important;
    }
  `;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype;
  set(proto, "offsetWidth", {
    get(this: HTMLElement) { return this.classList.contains("instance") ? 400 : 0; },
  });
  set(proto, "offsetHeight", {
    get(this: HTMLElement) { return this.classList.contains("instance") ? 225 : 0; },
  });
  set(proto, "getBoundingClientRect", {
    value(this: HTMLElement) {
      const zoom = this.classList.contains("instance") ? pictureViewOf(this).zoom : 0;
      return { x: 0, y: 0, left: 0, top: 0, right: 400 * zoom, bottom: 225 * zoom, width: 400 * zoom, height: 225 * zoom };
    },
  });
  const rasters: { src: string; width: number; height: number; raster: SvgLayerRaster }[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16),
    cancelFrame: (handle) => win.clearTimeout(handle),
    pictureCanvas: () => ({
      globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {},
    }) as PictureCanvasContext,
    loadPicture: async (src) => ({
      image: { src } as never,
      width: 160,
      height: 90,
      ...(src.endsWith(".svg") ? { vector: { src, text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"/>', viewBox: true } as never } : {}),
    }),
    rasterizeSvgLayer: async (vector, _natural, width, height) => {
      const src = (vector as unknown as { src?: string }).src ?? "pose";
      const raster = { image: { src } as never, release: vi.fn() };
      rasters.push({ src, width, height, raster });
      return raster;
    },
  });
  let applied = 0;
  const ui = h.ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const apply = ui.applyBatch.bind(h.ui);
  ui.applyBatch = (...args) => {
    apply(...args);
    applied++;
  };
  let nextBeat = 0;
  const send = (params: WriteImageParams) => {
    const line = ++nextBeat + 100;
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber,
        messages: [{ jsonrpc: "2.0", id: `picture-${line}`, method: "ui/write-image", params }],
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const span = () => [...h.overlay.querySelectorAll<HTMLElement>(".badge > .image > .instance")].at(-1);
  const canvas = () => span()?.querySelector(":scope > span.morph")?.shadowRoot?.querySelector("canvas");
  cleanup = () => {
    h.ui.onDispose();
    sheet.remove();
    for (const reset of restore.reverse()) reset();
  };
  return { send, applied: () => applied, span, canvas, rasters, playback, sheet };
}

test("a stopped delayed move releases its raster while the outgoing picture is still fading", async () => {
  const t = await setup();
  const outgoing = picture("outgoing", ["/old.svg"], true);
  outgoing.instructions.push(delayedMove("10s"));
  t.send(outgoing);
  await until(() => t.applied() === 1, "the outgoing picture's beat");
  const span = t.span()!;
  expect(travelAnimations(span)).toHaveLength(1);
  const prepared = t.rasters.find(({ src, width, height }) => src === "/old.svg" && width === 1200 && height === 675);
  expect(prepared).toBeDefined();
  expect(prepared!.raster.release).toHaveBeenCalledTimes(0);
  const incoming = picture("incoming", ["/incoming.svg"], true);
  incoming.instructions[0]!.content!.previousHideAnimations = [{
    keyframes: [{ opacity: 1 }, { opacity: 0 }],
    timing: { duration: "4s", fill: "both" },
  }] as never;
  t.send(incoming);
  await until(() => t.applied() === 2 && travelAnimations(span).length === 0, "the replacement and cancellation of the old move");
  await flushMicrotasks(20);
  expect(t.span()).not.toBe(span);
  expect(span.isConnected).toBe(true);
  expect(prepared!.raster.release).toHaveBeenCalledTimes(1);
});

test.each([
  { label: "bitmap", vector: false, srcs: ["/base.png", "/top.png"] },
  { label: "vector", vector: true, srcs: ["/base.svg", "/top.svg"] },
])("a layered $label picture shown and moved in one beat paints the framed box when its move starts", async ({ vector, srcs }) => {
  const t = await setup();
  const write = picture("badges", srcs, vector);
  write.instructions.push(delayedMove("0.6s"));
  t.send(write);
  await until(() => t.applied() === 1 && !!t.canvas(), "the picture's beat");
  const span = t.span()!;
  const canvas = t.canvas()!;
  if (vector) expect(t.rasters.some(({ width, height }) => width === 1200 && height === 675)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([800, 450]);
  await until(() => span.classList.contains("framed") && canvas.parentElement?.style.width === "800px", "the canvas at the framed box");
  expect([canvas.width, canvas.height]).toEqual([1600, 900]);
});

test("a layered move that returns to the current box releases its unused pose frames", async () => {
  const t = await setup();
  t.sheet.textContent += ".badge .instance.framed { background-size: 100% 100% !important; }";
  const sway = buildMorphRecipe("sway", {
    blend: "cut",
    keyframes: [{ offset: 0, face: { opacity: "1" } }, { offset: 1, face: { opacity: "50%" } }],
  } as never);
  const layered = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/><g data-name="face"><image data-name="nova" data-layer="1" x="0" y="0" width="100" height="100"/></g></svg>';
  t.playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({
        recipes: { talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })), sway: serializeMorphRecipe(sway) },
        variants: {},
      }),
      readSource: async (ref) => ({ text: ref.image === "kit" ? layered : talkingPortrait() }),
    }),
  });
  const write = picture("kit", ["/base.png", "/nova.svg"], true);
  const timing = { duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" };
  const talkPlay = {
    ref: { morphs: ["talk"], key: "poses-inner", image: "nova", selection: "{}", groups: ["mouth"] },
    morph: "talk",
    timing,
    definition: "talk",
  };
  write.instructions[0]!.content!.morph = {
    plays: [{
      layer: 0,
      picture: {
        span: 2,
        files: [
          { src: "/base.png", name: "base.png", layer: 0 },
          { src: "/nova.svg", name: "nova.svg", layer: 1, plays: [talkPlay] },
        ],
      },
      ref: { morphs: ["sway"], key: "poses-kit", image: "kit", selection: "{}", groups: [] },
      morph: "sway",
      timing,
      definition: "sway",
    }],
    epoch: 0,
  } as never;
  write.instructions.push(delayedMove("1s"));
  t.send(write);
  await until(() => t.applied() === 1, "the posed picture and its delayed move");
  const movePoses = t.rasters.filter(({ src, width, height }) => src === "pose" && width === 1600 && height === 900);
  expect(movePoses.length).toBeGreaterThan(0);
  expect(movePoses.map(({ raster }) => vi.mocked(raster.release).mock.calls.length)).toEqual(movePoses.map(() => 0));
  t.sheet.textContent += ".badge .instance.framed { width: 400px !important; height: 225px !important; }";
  const span = t.span()!;
  await until(() => span.classList.contains("framed"), "the move to start in the original box");
  await flushMicrotasks(20);
  expect(t.canvas()?.width).toBe(800);
  expect(movePoses.map(({ raster }) => vi.mocked(raster.release).mock.calls.length)).toEqual(movePoses.map(() => 1));
});

test("a layered morph canvas drawn only from bitmaps, shown and moved in one beat, paints the framed box when its move starts", async () => {
  const t = await setup();
  t.sheet.textContent += ".badge .instance.framed { background-size: 100% 100% !important; }";
  const sway = buildMorphRecipe("sway", {
    blend: "cut",
    keyframes: [{ offset: 0, face: { opacity: "1" } }, { offset: 1, face: { opacity: "50%" } }],
  } as never);
  const layered = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/><g data-name="face"><image data-name="top" data-layer="1" x="0" y="0" width="100" height="100"/></g></svg>';
  t.playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: { sway: serializeMorphRecipe(sway) }, variants: {} }),
      readSource: async () => ({ text: layered }),
    }),
  });
  const write = picture("kit", ["/base.png", "/top.png"], false);
  write.instructions[0]!.content!.morph = {
    plays: [{
      layer: 0,
      picture: {
        span: 2,
        files: [
          { src: "/base.png", name: "base.png", layer: 0 },
          { src: "/top.png", name: "top.png", layer: 1 },
        ],
      },
      ref: { morphs: ["sway"], key: "kit-sway", image: "kit", selection: "{}", groups: [] },
      morph: "sway",
      timing: { duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" },
      definition: "sway",
    }],
    epoch: 0,
  } as never;
  write.instructions.push(delayedMove("0.6s"));
  t.send(write);
  await until(() => t.applied() === 1 && t.canvas()?.width === 800, "the layered canvas at its first box");
  const span = t.span()!;
  const canvas = t.canvas()!;
  expect(t.rasters).toHaveLength(0);
  await until(() => span.classList.contains("framed") && canvas.parentElement?.style.width === "800px", "the canvas at the framed box");
  expect([canvas.width, canvas.height]).toEqual([1600, 900]);
});
