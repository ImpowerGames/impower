import { afterEach, describe, expect, test, vi } from "vitest";
import { MorphPlayback, type EncodedOutline } from "../../src/app/morph/MorphPlayback";
import { installJSDOM } from "./domTestHarness";

const MB = 1024 * 1024;
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function outlines() {
  const { overlay, win, restore } = installJSDOM();
  cleanups.push(restore, () => win.close());
  const playback = MorphPlayback.for(overlay);
  const encodings: { land: (megabytes: number) => void; release: ReturnType<typeof vi.fn> }[] = [];
  playback.configure({
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    encodeOutline: () =>
      new Promise<EncodedOutline>((resolve) => {
        const release = vi.fn();
        encodings.push({ release, land: (megabytes) => resolve({ url: `blob:${encodings.length}`, bytes: megabytes * MB, release }) });
      }),
  });
  const natural = { width: 2048, height: 2048 };
  const hold = (key: string) => playback.outline({ state: "ready", key, ...natural, natural, draw: () => {} });
  return { encodings, hold };
}

describe("outlines no layer shows are kept by the size of their encoded images (#3489)", () => {
  test("an outline let go while it is encoded is counted at its encoded size once that is known, and the oldest past the room is dropped", async () => {
    const t = outlines();
    for (const key of ["a", "b", "c", "d"]) {
      const held = t.hold(key);
      t.encodings.at(-1)!.land(4);
      await held.outline.ready;
      held.release();
    }
    const late = t.hold("late");
    late.release();
    expect(t.encodings.map((entry) => entry.release.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
    t.encodings.at(-1)!.land(4);
    await late.outline.ready;
    expect(t.encodings.map((entry) => entry.release.mock.calls.length)).toEqual([1, 0, 0, 0, 0]);
  });
});
