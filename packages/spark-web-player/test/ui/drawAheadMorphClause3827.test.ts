import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { DrawAheadPicture } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { DrawAhead } from "../../src/app/managers/DrawAhead";
import type { MorphLayer, MorphPlayback } from "../../src/app/morph/MorphPlayback";

const DRAW_MS = 20;

const BACKGROUND = `url("/mia.svg")`;

const picture = (key: string, distance: number, zoom = 1, scale = 1, files?: { plays: { ref: { key: string } }[] }[]): DrawAheadPicture =>
  ({
    target: "portrait",
    distance,
    zoom,
    scale,
    content: { background: BACKGROUND, imageNames: "mia", morph: { plays: [{ layer: 0, ref: { key }, ...(files ? { picture: { span: 1, files } } : {}) }], epoch: 0 } },
  }) as unknown as DrawAheadPicture;

let created: DrawAhead | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  created?.dispose();
  created = undefined;
  vi.useRealTimers();
});

function setup() {
  const mounted: { key: string; zoom: number; scale: number }[] = [];
  const morphs = {
    retain: () => true,
    beginForecast: () => {},
    endForecast: () => {},
    dropForecasts: () => {},
  } as unknown as MorphPlayback;
  const ahead = new DrawAhead({
    overlay: () => undefined,
    morphs: () => morphs,
    busy: () => false,
    seconds: () => 0,
    box: () => "100x100",
    kinds: () => "image",
    mount: ({ content, zoom, scale }) => {
      mounted.push({ key: content.morph!.plays[0]!.ref.key, zoom, scale });
      let drawn = false;
      const done = new Promise<void>((resolve) => setTimeout(resolve, DRAW_MS)).then(() => {
        drawn = true;
      });
      return [{ get drawn() { return drawn; }, whenDrawn: () => done } as unknown as MorphLayer];
    },
    unmount: () => {},
  });
  created = ahead;
  return { ahead, mounted };
}

describe("drawing one picture ahead with and without a morph clause (I-3827)", () => {
  test("draws each set of morphs of a picture whose resting artwork is the same", async () => {
    const { ahead, mounted } = setup();
    ahead.receive([picture("speech", 1), picture("none", 2)]);
    await vi.advanceTimersByTimeAsync(DRAW_MS * 6);
    expect(mounted.map(({ key }) => key)).toEqual(["speech", "none"]);
  });

  test("draws each set of morphs of a picture's layers when the picture's own morph is the same", async () => {
    const { ahead, mounted } = setup();
    const layer = (key: string) => [{ plays: [{ ref: { key } }] }];
    ahead.receive([picture("lids", 1, 1, 1, layer("speech")), picture("lids", 2, 1, 1, layer("none"))]);
    await vi.advanceTimersByTimeAsync(DRAW_MS * 6);
    expect(mounted.map(({ key }) => key)).toEqual(["lids", "lids"]);
  });

  test("draws both at the largest reach either is listed with, which is the reach the picture is shown at", async () => {
    const { ahead, mounted } = setup();
    ahead.receive([picture("speech", 1, 1.5, 1), picture("none", 2, 1, 2)]);
    await vi.advanceTimersByTimeAsync(DRAW_MS * 6);
    expect(ahead.reachOf("portrait", BACKGROUND)).toEqual({ zoom: 1.5, scale: 2 });
    expect(mounted).toEqual([
      { key: "speech", zoom: 1.5, scale: 2 },
      { key: "none", zoom: 1.5, scale: 2 },
    ]);
  });
});
