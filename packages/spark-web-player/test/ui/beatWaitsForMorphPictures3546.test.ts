import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphTiming } from "@impower/sparkdown/src/morph/types";
import { blink, talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { PicturePaints } from "../../src/app/managers/PicturePaints";
import { MorphPlayback, type PictureBitmap } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 120_000 });

const SOURCE = `replace layout stage {
  portrait {
    image
    mask
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 300 };
const NATURAL = { width: 160, height: 120 };

const artOf = (look: number) => talkingPortrait().replace("<svg", `<svg data-look="${look}"`).replace("</svg>", `<path data-name="badge" d="M${look} 0h4v4z" fill="#123"/></svg>`);

const loop = { duration: 0.2, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", iteration_delay_min: 0.3, iteration_delay_max: 0.3 } as MorphTiming;

const speech = { trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as MorphTiming;

const SHOW = { $type: "animation", $name: "show", keyframes: [], timing: { delay: 0, duration: 0 } };

const show = (look: number): WriteImageParams => ({
  target: "portrait",
  instant: false,
  instructions: [
    {
      control: "show",
      content: {
        background: `url("/src/nova-${look}.svg")`,
        imageNames: `nova-${look}`,
        srcs: [`/src/nova-${look}.svg`],
        pictures: [{ layer: 0, span: 1, name: `nova-${look}`, vector: true, files: [{ src: `/src/nova-${look}.svg`, name: `nova-${look}.svg` }] }],
        morph: {
          plays: (["blink", "talk"] as const).map((morph) => ({
            layer: 0,
            ref: { morphs: ["blink", "talk"], key: `nova-${look}`, image: `nova-${look}`, selection: "{}", groups: ["mouth", "eyes"] },
            morph,
            owner: "nova",
            timing: morph === "blink" ? loop : speech,
            definition: "d",
          })),
          epoch: 0,
        },
        enterAnimations: [SHOW as never],
        previousHideAnimations: [{ ...SHOW, $name: "hide" } as never],
      },
    },
  ],
});

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function setup() {
  const h = createDOMHarness(SOURCE, 0, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.image > .instance, .mask > .instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => el.classList.contains("instance");
  const define = (name: string, descriptor: PropertyDescriptor) => {
    const own = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, { configurable: true, ...descriptor });
    cleanups.push(() => {
      if (own) Object.defineProperty(proto, name, own);
      else delete (proto as unknown as Record<string, unknown>)[name];
    });
  };
  define("offsetWidth", { get(this: HTMLElement) { return laidOut(this) ? BOX.width : 0; } });
  define("offsetHeight", { get(this: HTMLElement) { return laidOut(this) ? BOX.height : 0; } });
  define("getBoundingClientRect", {
    value(this: HTMLElement) {
      const zoom = laidOut(this) ? pictureViewOf(this).zoom : 0;
      const across = BOX.width * zoom;
      const down = BOX.height * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
    },
  });
  const work = { rest: 0, pose: 0, outline: 0 };
  const held = new Set<object>();
  const gate: { closed: boolean; waiting: (() => void)[] } = { closed: false, waiting: [] };
  const service = new MorphBakeService();
  const vectors = new Map<string, PictureBitmap>();
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    host: createMorphHost({
      service,
      channel: () => ({ recipes: { blink: serializeMorphRecipe(blink({ blend: "cut", clips: [] })), talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })) }, variants: {} }),
      readSource: async (ref) => ({ text: artOf(Number(ref.image.split("-")[1])) }),
    }),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    loadPicture: async (src) => {
      let bitmap = vectors.get(src);
      if (!bitmap) {
        bitmap = { image: { src } as never, ...NATURAL, vector: { text: artOf(Number(/-(\d+)\.svg/.exec(src)![1])), viewBox: true, src } as never };
        vectors.set(src, bitmap);
      }
      return bitmap;
    },
    rasterizeSvgLayer: async (source) => {
      if (gate.closed) await new Promise<void>((resolve) => gate.waiting.push(resolve));
      work[(source as { src?: string }).src ? "rest" : "pose"] += 1;
      const drawing = {};
      held.add(drawing);
      return { image: {} as never, release: () => void held.delete(drawing) };
    },
    encodeOutline: async () => {
      if (gate.closed) await new Promise<void>((resolve) => gate.waiting.push(resolve));
      work.outline += 1;
      return { url: `blob:outline-${work.outline}`, release: () => {} };
    },
  });
  playback.setEnabled(true);
  const ui = h.ui;
  cleanups.push(() => ui.onDispose());
  const events: number[] = [];
  const tasks: number[] = [];
  let task = 0;
  const target = ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const apply = target.applyBatch.bind(ui);
  target.applyBatch = (...args: unknown[]) => {
    events.push((args[0] as { source: { range: { start: { line: number } } } }).source.range.start.line);
    tasks.push(task);
    setTimeout(() => void (task += 1), 0);
    apply(...args);
  };
  let id = 0;
  const dialogue = (h.overlay.querySelector(".content[data-kind=dialogue]") as HTMLElement & { __sdId?: string }).__sdId;
  const send = (line: number, messages: { id?: string; method: string; params: unknown }[], waitsForPictures?: { id: string; method: string; params: unknown }[], beatNumber = 1, more: Record<string, unknown> = {}) => {
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: {
        messages: messages.map((message) => ({ jsonrpc: "2.0", id: `op-${++id}`, ...message })),
        ...(waitsForPictures ? { waitsForPictures: waitsForPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        beat: beatNumber,
        ...more,
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const boxChange = (look: number) => ({ method: "ui/update", params: { element: dialogue, attributes: { class: `dialogue look-${look}` }, breakpoints: {} } });
  const peaks: number[] = [];
  const line = async (look: number) => {
    const write = { id: `portrait-${look}`, method: "ui/write-image", params: show(look) };
    const before = events.length;
    send(look * 10, [boxChange(look)], [write], look);
    await until(() => events.length > before, `line ${look}'s box change`);
    await flushMicrotasks(10);
    peaks.push(held.size);
    send(look * 10 + 1, [write], undefined, look);
    await until(() => events.length > before + 1, `line ${look}'s picture`);
    await flushMicrotasks(10);
  };
  const heldOutlines = () => [...(playback as unknown as { outlines: Map<string, { holders: { idle: boolean } }> }).outlines.values()].filter((outline) => !outline.holders.idle).length;
  return { h, ui, work, held, heldOutlines, gate, events, tasks, send, boxChange, line, peaks };
}

describe("a beat whose morph portrait with a mask shadow comes in a later batch (#3546)", () => {
  test("the box change waits for the portrait's rest pose, its morph poses and its mask outline, and the later batch draws none of them again", async () => {
    const t = await setup();
    await t.line(0);
    t.gate.closed = true;
    const before = { ...t.work };
    const write = { id: "portrait-1", method: "ui/write-image", params: show(1) };
    t.send(10, [t.boxChange(1)], [write]);
    await until(() => t.gate.waiting.length > 0 || t.events.length > 2, "the later portrait's drawing to be asked for");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.events).toEqual([0, 1]);
    t.gate.closed = false;
    for (let opened = 0; opened < 50 && t.events.length < 3; opened++) {
      for (const resolve of t.gate.waiting.splice(0)) resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await until(() => t.events.length === 3, "the box change");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const waited = { rest: t.work.rest - before.rest, pose: t.work.pose - before.pose, outline: t.work.outline - before.outline };
    expect(waited.rest).toBe(1);
    expect(waited.outline).toBe(1);
    expect(waited.pose).toBeGreaterThan(0);
    t.send(11, [write]);
    await until(() => t.events.length === 4, "the portrait's beat");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect({ rest: t.work.rest - before.rest, pose: t.work.pose - before.pose, outline: t.work.outline - before.outline }).toEqual(waited);
  });

  test("the drawings held across eight lines clicked through quickly stay at two lines' worth, and one line's once each has shown", async () => {
    const t = await setup();
    const after: number[] = [];
    const outlinesAfter: number[] = [];
    for (let look = 0; look < 8; look++) {
      await t.line(look);
      after.push(t.held.size);
      outlinesAfter.push(t.heldOutlines());
    }
    const perLine = after[0]!;
    expect(perLine).toBeGreaterThan(0);
    expect(after).toEqual(after.map(() => perLine));
    expect(Math.max(...t.peaks)).toBeLessThanOrEqual(2 * perLine);
    expect(outlinesAfter[0]).toBeGreaterThan(0);
    expect(outlinesAfter).toEqual(outlinesAfter.map(() => outlinesAfter[0]));
  });
});

describe("a click that shows the rest of an exchange at once (I-5179)", () => {
  const PASSES = { settled: true, passes: true };
  const write = (look: number) => ({ id: `portrait-${look}`, method: "ui/write-image", params: show(look) });

  async function pass(t: Awaited<ReturnType<typeof setup>>, clicked = () => {}) {
    await t.line(0);
    clicked();
    t.gate.closed = true;
    t.send(10, [t.boxChange(1), write(1)], undefined, 1, PASSES);
    t.send(20, [t.boxChange(2), write(2)], undefined, 2, PASSES);
    await flushMicrotasks(10);
  }

  const prepared = (t: Awaited<ReturnType<typeof setup>>) => (t.ui as unknown as { _prepared: Map<unknown, unknown[]> })._prepared;

  async function open(t: Awaited<ReturnType<typeof setup>>, count: number) {
    t.gate.closed = false;
    for (let opened = 0; opened < 100 && t.events.length < count; opened++) {
      for (const resolve of t.gate.waiting.splice(0)) resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  test("the passed lines wait for the last line and every line's pictures, then all show in one task with nothing drawn again", async () => {
    const t = await setup();
    await pass(t);
    expect(t.events).toEqual([0, 1]);
    const before = { ...t.work };
    t.send(30, [t.boxChange(3), write(3)], undefined, 3);
    await until(() => t.gate.waiting.length > 0, "the portraits' drawings to be asked for");
    await flushMicrotasks(10);
    expect(t.events).toEqual([0, 1]);
    await open(t, 5);
    expect(t.events).toEqual([0, 1, 10, 20, 30]);
    expect(new Set(t.tasks.slice(2)).size).toBe(1);
    const drawn = { ...t.work };
    expect(drawn.rest - before.rest).toBe(3);
    await until(() => !t.ui.batchWaiting, "the last line to settle");
    await flushMicrotasks(10);
    expect(t.work).toEqual(drawn);
    expect(prepared(t).size).toBe(0);
  });

  test("the image files every line brings in are painted before any line shows, and not again for the last line", async () => {
    const t = await setup();
    await t.line(0);
    const win = t.h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win.document, "visibilityState", { configurable: true, value: "visible" });
    win.requestAnimationFrame = (callback) => win.setTimeout(() => callback(win.performance.now()), 5) as unknown as number;
    win.cancelAnimationFrame = (handle) => win.clearTimeout(handle);
    const reports = new Map<string, () => void>();
    const observer = Object.getOwnPropertyDescriptor(win, "PerformanceObserver");
    class PaintObserver {
      static supportedEntryTypes = ["element"];
      constructor(told: (list: { getEntries(): object[] }) => void) {
        const identifier = `unnamed-${reports.size}`;
        reports.set(identifier, () => told({ getEntries: () => painted().map((el) => ({ identifier: el.getAttribute("elementtiming") })) }));
      }
      observe() {}
      disconnect() {}
    }
    Object.defineProperty(win, "PerformanceObserver", { configurable: true, writable: true, value: PaintObserver });
    cleanups.push(() => (observer ? Object.defineProperty(win, "PerformanceObserver", observer) : void delete (win as { PerformanceObserver?: unknown }).PerformanceObserver));
    const painted = () => Array.from(win.document.querySelectorAll<HTMLElement>("[elementtiming]"));
    (t.ui as unknown as { _paints: PicturePaints })._paints = new PicturePaints({
      overlay: () => t.h.overlay,
      files: () => ({ isResident: () => true, whenLoaded: () => Promise.resolve() }),
      holders: () => Array.from(t.h.overlay.querySelectorAll<HTMLElement>(".instance")),
    });
    const file = (name: string) => {
      const params = show(0);
      params.instructions[0]!.content = { background: `url("/src/${name}.png")`, imageNames: name, srcs: [`/src/${name}.png`], enterAnimations: [SHOW as never], previousHideAnimations: [] };
      return { id: `portrait-${name}`, method: "ui/write-image", params };
    };
    t.send(10, [t.boxChange(1), file("dusk")], undefined, 1, PASSES);
    t.send(20, [t.boxChange(2), file("night")], undefined, 2, { time: 0 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.events).toEqual([0, 1]);
    expect(painted().map((el) => el.style.backgroundImage.replace(/["']/g, ""))).toEqual(["url(/src/dusk.png)", "url(/src/night.png)"]);
    for (const report of reports.values()) report();
    await until(() => t.events.length === 4, "the exchange");
    expect(t.events).toEqual([0, 1, 10, 20]);
    expect(new Set(t.tasks.slice(2)).size).toBe(1);
    expect([reports.size, painted().length]).toEqual([2, 0]);
  });

  test("a picture the last line repeats and one it waits for leave nothing prepared once the exchange shows", async () => {
    const t = await setup();
    await pass(t);
    t.send(30, [t.boxChange(3), { ...write(2), id: "portrait-again" }], [write(3)], 3);
    await until(() => t.gate.waiting.length > 0, "the portraits' drawings to be asked for");
    await open(t, 5);
    expect(t.events).toEqual([0, 1, 10, 20, 30]);
    expect(new Set(t.tasks.slice(2)).size).toBe(1);
    expect(prepared(t).size).toBe(0);
  });

  test("the whole exchange shows at once when something forces it while its pictures are being drawn, and leaves nothing behind on the stage", async () => {
    const t = await setup();
    await pass(t);
    t.send(30, [t.boxChange(3), write(3)], undefined, 3);
    await until(() => t.gate.waiting.length > 0, "the portraits' drawings to be asked for");
    (t.ui as unknown as { flushPendingBatch: (force: boolean) => void }).flushPendingBatch(true);
    expect(t.events).toEqual([0, 1, 10, 20, 30]);
    expect(prepared(t).size).toBe(0);
    await open(t, 5);
  });

  test("lines passed while the game pauses before the last one arrives still show", async () => {
    const t = await setup();
    await pass(t);
    t.ui.onPause();
    await open(t, 4);
    expect(t.events).toEqual([0, 1, 10, 20]);
  });

  test.each([1, 2])("an exchange with %i passed line(s) that is paused while its pictures are being drawn shows whole when the game goes on", async (passed) => {
    const t = await setup();
    await t.line(0);
    t.gate.closed = true;
    const lines = Array.from({ length: passed }, (_, index) => index + 1);
    for (const line of lines) t.send(line * 10, [t.boxChange(line), write(line)], undefined, line, PASSES);
    t.send(30, [t.boxChange(3), write(3)], undefined, 3, { time: 0 });
    await until(() => t.gate.waiting.length > 0, "the portraits' drawings to be asked for");
    t.ui.onPause();
    t.gate.closed = false;
    for (let opened = 0; opened < 30; opened++) {
      for (const resolve of t.gate.waiting.splice(0)) resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(t.ui.batchWaiting).toBe(true);
    expect(t.events).toEqual([0, 1]);
    t.ui.onUnpause();
    await until(() => t.events.length === 3 + passed, "the exchange");
    expect(t.events).toEqual([0, 1, ...lines.map((line) => line * 10), 30]);
    expect(new Set(t.tasks.slice(2)).size).toBe(1);
    expect(prepared(t).size).toBe(0);
  });

  test("lines passed with no last line all show together once the time for drawing is over, after one wait", async () => {
    const t = await setup();
    const limits: (() => void)[] = [];
    const timeout = globalThis.setTimeout;
    await pass(t, () => {
      (t.ui as unknown as { drawSeconds: () => number }).drawSeconds = () => 777;
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms?: number, ...rest: unknown[]) =>
        ms === 777_000 ? (limits.push(callback), 0) : timeout(callback, ms, ...(rest as []))) as typeof setTimeout);
    });
    expect(t.events).toEqual([0, 1]);
    expect(limits).toHaveLength(1);
    limits[0]!();
    await open(t, 4);
    expect(t.events).toEqual([0, 1, 10, 20]);
    expect(new Set(t.tasks.slice(2)).size).toBe(1);
    expect(prepared(t).size).toBe(0);
  });
});
