import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { DrawAheadPicture } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { BitmapPaint, bitmapFiles, framePaint, type BitmapFiles } from "../../src/app/managers/BitmapPaint";
import { DrawAhead, type AheadDrawing } from "../../src/app/managers/DrawAhead";

const BOX = { width: 320, height: 180, fit: "cover" };

const RESIDENT: BitmapFiles = { isResident: () => true, whenLoaded: () => Promise.resolve() };

interface Report {
  (identifier: string): void;
}

let observers: { told: (list: { getEntries(): object[] }) => void; connected: boolean }[] = [];
let images: { src: string; onerror: (() => void) | null }[] = [];
let frames: (() => void)[] = [];

const report: Report = (identifier) => {
  for (const observer of observers) {
    if (observer.connected) {
      observer.told({ getEntries: () => [{ identifier }] });
    }
  }
};

const nextFrame = () => {
  for (const run of frames.splice(0)) {
    run();
  }
};

const painted = () => Array.from(document.querySelectorAll<HTMLElement>("[elementtiming]"));

function stubObserver(supported: string[]) {
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      static supportedEntryTypes = supported;
      protected _entry: (typeof observers)[number];
      constructor(told: (typeof observers)[number]["told"]) {
        this._entry = { told, connected: false };
        observers.push(this._entry);
      }
      observe() {
        this._entry.connected = true;
      }
      disconnect() {
        this._entry.connected = false;
      }
    },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  observers = [];
  images = [];
  frames = [];
  stubObserver(["element"]);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    if (frames[handle - 1]) {
      frames[handle - 1] = () => {};
    }
  });
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      onerror: (() => void) | null = null;
      constructor() {
        images.push(this);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.documentElement.querySelectorAll("[aria-hidden]").forEach((el) => el.remove());
});

describe("painting a bitmap before its beat (I-5176)", () => {
  test("is drawn once the browser reports that it painted the file at its shown size", async () => {
    const paint = new BitmapPaint(document, "/a.png", BOX, RESIDENT);
    const done = vi.fn();
    void paint.whenDrawn().then(done);
    const [el] = painted();
    expect([el!.style.width, el!.style.height, el!.style.backgroundSize]).toEqual(["320px", "180px", "cover"]);
    expect(Number(el!.parentElement!.style.opacity)).toBeGreaterThan(1 / 255);
    nextFrame();
    report("another");
    await vi.advanceTimersByTimeAsync(2000);
    expect([paint.drawn, done.mock.calls.length]).toEqual([false, 0]);
    report(el!.getAttribute("elementtiming")!);
    await vi.advanceTimersByTimeAsync(0);
    expect([paint.drawn, done.mock.calls.length]).toEqual([true, 1]);
    expect(el!.isConnected).toBe(true);
    paint.dispose();
    expect(painted()).toEqual([]);
  });

  test("waits for a file that is still loading, and holds nothing for one that failed", async () => {
    let held = false;
    let loaded = () => {};
    const files: BitmapFiles = { isResident: () => held, whenLoaded: () => new Promise<void>((resolve) => (loaded = resolve)) };
    const arrives = new BitmapPaint(document, "/a.png", BOX, files);
    expect([arrives.drawn, painted().length]).toEqual([false, 0]);
    held = true;
    loaded();
    await vi.advanceTimersByTimeAsync(0);
    expect([arrives.drawn, painted().length]).toEqual([false, 1]);
    arrives.dispose();

    held = false;
    const fails = new BitmapPaint(document, "/b.png", BOX, files);
    loaded();
    await vi.advanceTimersByTimeAsync(0);
    expect([fails.drawn, painted().length]).toEqual([true, 0]);
  });

  test("does not hold a beat for a picture the browser cannot show, or a page that draws no frames", async () => {
    const broken = new BitmapPaint(document, "/a.png", BOX, RESIDENT);
    nextFrame();
    expect(broken.drawn).toBe(false);
    images[0]!.onerror!();
    expect(broken.drawn).toBe(true);

    const unseen = new BitmapPaint(document, "/b.png", BOX, RESIDENT);
    await vi.advanceTimersByTimeAsync(499);
    expect(unseen.drawn).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(unseen.drawn).toBe(true);
  });

  test("holds nothing for a file the cache has given up on, which may still be loading", async () => {
    let givenUp = true;
    const files = bitmapFiles({ isResident: () => false, hasGivenUp: () => givenUp, whenLoaded: () => new Promise<void>(() => {}) });
    const abandoned = new BitmapPaint(document, "/slow.png", BOX, files);
    await vi.advanceTimersByTimeAsync(0);
    expect(abandoned.drawn).toBe(true);
    givenUp = false;
    const awaited = new BitmapPaint(document, "/slow.png", BOX, files);
    await vi.advanceTimersByTimeAsync(5000);
    expect(awaited.drawn).toBe(false);
    awaited.dispose();
  });

  test.each([
    ["no width", 0, 180],
    ["no height", 320, 0],
  ])("holds nothing for a picture with %s, whose paint the browser never reports", (_, width, height) => {
    const paint = new BitmapPaint(document, "/a.png", { width, height, fit: "cover" }, RESIDENT);
    expect([paint.drawn, painted().length]).toEqual([true, 0]);
  });

  test("counts frames where the browser reports no paints", () => {
    stubObserver(["mark"]);
    const paint = new BitmapPaint(document, "/a.png", BOX, RESIDENT);
    const after = Array.from({ length: 4 }, () => {
      nextFrame();
      return paint.drawn;
    });
    expect(after).toEqual([false, false, false, true]);
  });

  test("paints a frame for canvases only once they are all drawn", async () => {
    let finish = () => {};
    const canvas = { drawn: false, whenDrawn: () => new Promise<void>((resolve) => (finish = resolve)), overdue: () => {} };
    const paint = framePaint(document, [canvas]);
    expect(painted()).toEqual([]);
    canvas.drawn = true;
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(painted()).toHaveLength(1);
    expect(paint.drawn).toBe(false);
    report(painted()[0]!.getAttribute("elementtiming")!);
    expect(paint.drawn).toBe(true);
  });
});

describe("drawing bitmaps ahead (I-5176)", () => {
  const picture = (name: string, distance: number): DrawAheadPicture => ({
    target: "backdrop",
    distance,
    zoom: 1,
    scale: 1,
    content: { background: `url("/${name}.png")`, imageNames: name, srcs: [`/${name}.png`] },
  });

  test("paints the next line's bitmap again each time a list arrives, and a farther line's once", async () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const mounted: string[] = [];
    const drawn: AheadDrawing = { drawn: true, whenDrawn: () => Promise.resolve(), dispose: () => {} };
    const ahead = new DrawAhead({
      overlay: () => undefined,
      morphs: () => ({ retain: () => true, beginForecast: () => {}, endForecast: () => {}, dropForecasts: () => {} }) as never,
      busy: () => false,
      seconds: () => 0,
      box: () => "1",
      kinds: () => "background_image",
      mount: ({ content }) => {
        mounted.push(content.imageNames);
        return [drawn];
      },
      unmount: () => {},
    });
    ahead.receive([picture("near", 1), picture("far", 2)]);
    await vi.advanceTimersByTimeAsync(50);
    expect(mounted).toEqual(["near", "far"]);
    ahead.receive([picture("near", 1), picture("far", 2)]);
    await vi.advanceTimersByTimeAsync(50);
    expect(mounted).toEqual(["near", "far", "near"]);
    ahead.receive([picture("far", 1)]);
    await vi.advanceTimersByTimeAsync(50);
    expect(mounted).toEqual(["near", "far", "near", "far"]);
    ahead.dispose();
  });
});
