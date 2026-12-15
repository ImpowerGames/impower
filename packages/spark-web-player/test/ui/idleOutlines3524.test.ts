import { afterEach, describe, expect, test, vi } from "vitest";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { installJSDOM } from "./domTestHarness";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function outlines() {
  const { overlay, win, restore } = installJSDOM();
  cleanups.push(restore, () => win.close());
  const decodes: { src: string; land: () => void }[] = [];
  (win as unknown as { Image: unknown }).Image = class {
    crossOrigin = "";
    src = "";
    decode() {
      return new Promise<void>((resolve) => decodes.push({ src: this.src, land: resolve }));
    }
  };
  const playback = MorphPlayback.for(overlay);
  const encoded: { url: string; release: ReturnType<typeof vi.fn> }[] = [];
  playback.configure({
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    encodeOutline: async () => {
      const outline = { url: `blob:${encoded.length}`, release: vi.fn() };
      encoded.push(outline);
      return outline;
    },
  });
  const natural = { width: 2048, height: 2048 };
  const hold = (key: string) => playback.outline({ state: "ready", key, ...natural, natural, draw: () => {} });
  const show = async (key: string) => {
    const held = hold(key);
    await held.outline.ready;
    held.release();
  };
  return { encoded, decodes, hold, show };
}

describe("eight shadow outlines no layer shows are kept, whatever they weigh (#3524)", () => {
  test("letting a ninth go drops the one asked for longest ago, even when it was let go last", async () => {
    const t = outlines();
    const first = t.hold("look 0");
    await first.outline.ready;
    for (let i = 1; i < 9; i++) await t.show(`look ${i}`);
    expect(t.encoded.map((outline) => outline.release.mock.calls.length)).toEqual(Array(9).fill(0));
    first.release();
    expect(t.encoded.map((outline) => outline.release.mock.calls.length)).toEqual([1, ...Array(8).fill(0)]);
  });

  test("an idle outline a layer takes again is ready only once its picture has decoded again, and one still shown is ready at once", async () => {
    const t = outlines();
    await t.show("look");
    const again = t.hold("look");
    const ready = vi.fn();
    void again.outline.ready.then(ready);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ready).not.toHaveBeenCalled();
    expect(t.decodes.map((decode) => decode.src)).toEqual(["blob:0"]);
    t.decodes[0]!.land();
    expect(await again.outline.ready).toBe("blob:0");
    expect(await t.hold("look").outline.ready).toBe("blob:0");
    expect(t.decodes).toHaveLength(1);
    expect(t.encoded).toHaveLength(1);
  });
});
