import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AudioClock } from "../../src/app/AudioClock";
import { AssetCache } from "../../src/app/assets/AssetCache";
import AudioManager from "../../src/app/managers/AudioManager";

const SRC = "theme.mp3";
const THEME = { channel: "music", key: "audio.theme", src: SRC };
const LATER = { kind: "audio" as const, params: { channel: "music", key: "audio.later", src: "later.mp3" } };

const setup = (beatTimeout: number) => {
  const pending = new Map<string, (buffer: AudioBuffer) => void>();
  const decoded: string[] = [];
  const cache = new AssetCache(
    {
      createImage: () => {
        throw new Error("unexpected image");
      },
      decodeAudio: (params) => {
        decoded.push(params.src!);
        return new Promise((resolve) => pending.set(params.src!, resolve));
      },
    },
    { maxConcurrent: 3, expressSlots: 0 },
  );
  const page = new AudioManager({
    overlay: document.createElement("div"),
    assets: { cache },
    audioClock: new AudioClock(0, () => 0),
    emit: () => {},
  } as never) as any;
  page.onReceiveNotification({
    jsonrpc: "2.0",
    method: "assets/configure",
    params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout },
  });
  const finish = () => pending.get(SRC)!({ length: 100, duration: 4, numberOfChannels: 1 } as AudioBuffer);
  return { cache, page, decoded, finish };
};

const fetched = vi.fn(() => new Promise(() => {}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetched);
  fetched.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a sound that outlasts `beat_timeout` stops holding back files loaded ahead, and still arrives", async () => {
  const { cache, page, decoded, finish } = setup(3);
  const loading = page.getAudioBuffer(THEME) as Promise<AudioBuffer>;
  await vi.advanceTimersByTimeAsync(0);
  cache.prefetch([LATER], 2);
  await vi.advanceTimersByTimeAsync(2900);
  expect(decoded).toEqual([SRC]);
  await vi.advanceTimersByTimeAsync(200);
  expect(decoded).toEqual([SRC, "later.mp3"]);
  finish();
  expect((await loading).duration).toBe(4);
  cache.dispose();
});

test("asking again for a sound that outlasted `beat_timeout` waits for the same request", async () => {
  const { cache, page, decoded, finish } = setup(3);
  const first = page.getAudioBuffer(THEME) as Promise<AudioBuffer>;
  await vi.advanceTimersByTimeAsync(3100);
  const again = page.getAudioBuffer(THEME) as Promise<AudioBuffer>;
  await vi.advanceTimersByTimeAsync(100);
  expect(fetched).not.toHaveBeenCalled();
  finish();
  expect(await again).toBe(await first);
  expect(decoded).toEqual([SRC]);
  cache.dispose();
});
