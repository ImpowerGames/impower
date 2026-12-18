import {
  type AssetItem,
  type ImageAssetItem,
} from "../../../../spark-engine/src/game/modules/assets/types/AssetItem";
import { type AssetsProgressParams } from "../../../../spark-engine/src/game/modules/assets/types/AssetsProgressParams";
import { describe, expect, it, vi } from "vitest";
import {
  AssetCache,
  DEFAULT_EXPRESS_SLOTS,
  DEFAULT_MAX_CONCURRENT,
  FAILED_RETRY_COOLDOWN_MS,
  MAX_LOAD_ATTEMPTS,
  type ImageTarget,
} from "../../../src/app/assets/AssetCache";

class FakeImage implements ImageTarget {
  onload: ((this: any, ev: any) => any) | null = null;

  onerror: ((this: any, ev: any) => any) | null = null;

  naturalWidth = 1000;

  naturalHeight = 1000;

  decode?: () => Promise<void>;

  done = false;

  protected _src = "";

  get src() {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
  }

  finishLoad() {
    this.done = true;
    this.onload?.call(this, {});
  }

  fail() {
    this.done = true;
    this.onerror?.call(this, {});
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const makeCache = (options?: ConstructorParameters<typeof AssetCache>[1]) => {
  const created: FakeImage[] = [];
  const cache = new AssetCache(
    { createImage: () => {
        const img = new FakeImage();
        created.push(img);
        return img;
      },
    },
    options,
  );
  const inFlight = () => created.filter((i) => i.src && !i.done);
  const find = (src: string) => created.find((i) => i.src === src && !i.done);
  const finish = async (src: string) => {
    const img = find(src);
    if (!img) {
      throw new Error(`${src} is not loading`);
    }
    img.finishLoad();
    await settle();
  };
  const fail = async (src: string) => {
    const img = find(src);
    if (!img) {
      throw new Error(`${src} is not loading`);
    }
    img.fail();
    await settle();
  };
  return { cache, created, inFlight, find, finish, fail };
};

const image = (src: string): ImageAssetItem => ({ kind: "image", src });
const images = (n: number, prefix = "i"): ImageAssetItem[] =>
  Array.from({ length: n }, (_, i) => image(`/file:/${prefix}${i}.png?v=1`));

const filtered = (n: number): ImageAssetItem[] =>
  Array.from({ length: n }, (_, i) =>
    image(`/file:/look${i}.svg?v=1&attributes=%7B%22gloves%22%3A%22on%22%7D`),
  );

const IMAGE_BYTES = 1000 * 1000 * 4;

describe("AssetCache", () => {
  it("holds background loads to the slots left after the express lane", async () => {
    const { cache, inFlight, finish } = makeCache();
    cache.prefetch(images(8), 2);
    const background = DEFAULT_MAX_CONCURRENT - DEFAULT_EXPRESS_SLOTS;
    expect(inFlight().length).toBe(background);
    await finish("/file:/i0.png?v=1");
    expect(inFlight().length).toBe(background);
    expect(cache.isResident("/file:/i0.png?v=1")).toBe(true);
  });

  it("starts every gate load at once while background loads fill their slots", async () => {
    const { cache, inFlight } = makeCache();
    cache.prefetch(images(8), 2);
    expect(inFlight().length).toBe(DEFAULT_MAX_CONCURRENT - DEFAULT_EXPRESS_SLOTS);
    void cache.request(images(3, "gate"), 0, "beat:1");
    expect(inFlight().length).toBe(DEFAULT_MAX_CONCURRENT - DEFAULT_EXPRESS_SLOTS + 3);
    const gates = inFlight().filter((i) => i.src.includes("gate"));
    expect(gates.length).toBe(3);
  });

  it("starts a queued gate load before queued background work when a gate slot frees", async () => {
    const { cache, inFlight, finish } = makeCache();
    cache.prefetch(images(10), 3);
    void cache.request(images(7, "gate"), 0, "beat:1");
    expect(inFlight().filter((i) => i.src.includes("gate")).length).toBe(
      DEFAULT_MAX_CONCURRENT,
    );
    expect(inFlight().some((i) => i.src === "/file:/gate6.png?v=1")).toBe(false);
    await finish("/file:/gate0.png?v=1");
    expect(inFlight().some((i) => i.src === "/file:/gate6.png?v=1")).toBe(true);
    await finish("/file:/i0.png?v=1");
    expect(inFlight().some((i) => i.src === "/file:/i4.png?v=1")).toBe(false);
  });

  it("loads the nearest predicted line's filtered SVG beside the shown line's, while the rest wait for the gate and go one at a time", async () => {
    const { cache, inFlight } = makeCache();
    const [shown, next, later, last] = filtered(4);
    cache.hint([shown!]);
    void cache.request([shown!], 0, "preview:0");
    cache.predict([next!], 1, true);
    cache.predict([later!, last!], 2, false);
    expect(inFlight().map((i) => i.src)).toEqual([shown!.src, next!.src]);
  });

  it("keeps the nearest predicted line's picture in the express lane when the hint that named it moves on, within the filter cap", async () => {
    const { cache, inFlight, finish } = makeCache();
    const looks = filtered(8);
    void cache.request(looks.slice(0, 6), 0, "preview:0");
    cache.hint([looks[6]!]);
    cache.predict([looks[6]!], 1, true);
    cache.predict([looks[7]!], 2, false);
    cache.hint([]);
    const loading = () => inFlight().map((i) => i.src);
    expect(loading()).toEqual(looks.slice(0, 6).map((i) => i.src));
    await finish(looks[0]!.src);
    expect(loading()).toEqual(looks.slice(1, 7).map((i) => i.src));
  });

  it("leaves the filter slots to the shown line's hinted filtered SVGs before the nearest predicted line's", async () => {
    const { cache, inFlight } = makeCache();
    const looks = filtered(8);
    cache.hint(looks.slice(0, 6));
    cache.predict(looks.slice(6), 1, true);
    void cache.request(looks.slice(0, 6), 0, "preview:0");
    expect(inFlight().map((i) => i.src)).toEqual(looks.slice(0, 6).map((i) => i.src));
  });

  it("keeps a predicted filtered SVG within the filter cap while the nearest predicted line's fill it", () => {
    const { cache, inFlight } = makeCache();
    const looks = filtered(7);
    cache.hint(looks.slice(0, 4));
    cache.predict(looks.slice(0, 4), 1, true);
    cache.hint([]);
    cache.predict(looks.slice(4, 6), 1, false);
    cache.predict([looks[6]!], 2, false);
    expect(inFlight().map((i) => i.src)).toEqual(looks.slice(0, 6).map((i) => i.src));
  });

  it("puts a picture the nearest predicted line no longer shows back behind the shown line's gate", async () => {
    const { cache, inFlight, finish } = makeCache();
    const [noticed, other] = filtered(2);
    cache.prefetch(images(4), 2);
    cache.prefetch([noticed!], 2);
    cache.predict([noticed!], 1, true);
    cache.predict([other!], 1, true);
    void cache.request(images(1, "gate"), 0, "preview:0");
    await finish(images(1)[0]!.src);
    expect(inFlight().map((i) => i.src)).toContain(other!.src);
    expect(inFlight().map((i) => i.src)).not.toContain(noticed!.src);
  });

  it("starts a scene load's files ahead of the nearest predicted line's", async () => {
    const { cache, inFlight, finish } = makeCache({ maxConcurrent: 3, expressSlots: 1 });
    const busy = images(2, "busy");
    cache.prefetch(busy, 2);
    cache.predict(images(2, "next"), 1, true);
    void cache.request(images(1, "load"), 1, "load:scene");
    await finish(busy[0]!.src);
    expect(inFlight().map((i) => i.src)).toEqual([busy[1]!.src, images(1, "load")[0]!.src]);
  });

  it("loads one predicted filtered SVG at a time, beside the plain files predicted with it", async () => {
    const { cache, inFlight, finish } = makeCache();
    cache.prefetch([...filtered(4), ...images(2)], 3);
    const loading = () => inFlight().map((i) => i.src);
    expect(loading()).toEqual([filtered(1)[0]!.src, ...images(2).map((i) => i.src)]);
    await finish(filtered(1)[0]!.src);
    expect(loading()).toContain(filtered(2)[1]!.src);
    expect(loading().filter((src) => src.includes("attributes="))).toHaveLength(1);
  });

  it("starts hinted filtered SVGs at once while a predicted one holds the only predicted turn", () => {
    const { cache, inFlight } = makeCache();
    const look = filtered(6);
    cache.prefetch(look.slice(0, 3), 2);
    cache.hint(look.slice(3, 5));
    expect(inFlight().map((i) => i.src)).toEqual([look[0]!.src, look[3]!.src, look[4]!.src]);
  });

  it("holds predicted filtered SVGs until the hinted pictures land, and lets them finish after", async () => {
    const { cache, inFlight, finish } = makeCache();
    const [hinted, first, second] = filtered(3);
    cache.hint([hinted!]);
    cache.prefetch([first!, second!, ...images(1)], 2);
    const loading = () => inFlight().map((i) => i.src);
    expect(loading()).toEqual([hinted!.src, images(1)[0]!.src]);
    await finish(hinted!.src);
    expect(loading()).toContain(first!.src);
    await finish(first!.src);
    await finish(second!.src);
    expect(cache.isResident(second!.src)).toBe(true);
  });

  it("starts an update's filtered SVG ahead of every queued prediction, and holds them until it lands", async () => {
    const { cache, inFlight, finish } = makeCache();
    const predicted = filtered(4);
    cache.prefetch(predicted, 3);
    const gate = cache.request([predicted[3]!], 0, "preview:1");
    const loading = () => inFlight().map((i) => i.src);
    expect(loading()).toEqual([predicted[0]!.src, predicted[3]!.src]);
    await finish(predicted[0]!.src);
    expect(loading()).toEqual([predicted[3]!.src]);
    await finish(predicted[3]!.src);
    expect((await gate).loaded).toEqual([predicted[3]!.src]);
    expect(loading()).toEqual([predicted[1]!.src]);
  });

  it("starts every filtered SVG one update asks for at once", () => {
    const { cache, inFlight } = makeCache();
    void cache.request(filtered(3), 0, "preview:1");
    expect(inFlight()).toHaveLength(3);
  });

  it("loads a picture hinted before the suggestion's compile once, and its update waits for nothing else", async () => {
    const { cache, created, inFlight, finish } = makeCache();
    const [first, second, look] = filtered(3);
    const waiting = image("/file:/waiting.png?v=1");
    cache.prefetch([first!, second!, look!], 3);
    void cache.request([waiting], 0, "preview:1");
    cache.hint([look!]);
    expect(inFlight().map((i) => i.src)).toEqual([first!.src, waiting.src, look!.src]);
    const update = cache.request([look!], 0, "preview:2");
    await finish(look!.src);
    expect(await update).toEqual({ loaded: [look!.src], failed: [], pinned: [look!.src] });
    expect(created.filter((i) => i.src === look!.src)).toHaveLength(1);
    expect(inFlight().map((i) => i.src)).toEqual([first!.src, waiting.src]);
  });

  it("finishes every predicted filtered SVG once no update is waiting", async () => {
    const { cache, inFlight, finish } = makeCache();
    const predicted = filtered(6);
    cache.hint(predicted.slice(0, 2));
    cache.prefetch(predicted.slice(2, 4), 2);
    cache.prefetch(predicted.slice(4), 3);
    const gate = cache.request([image("/file:/gate.png?v=1")], 0, "preview:1");
    await finish("/file:/gate.png?v=1");
    await gate;
    for (let i = 0; i < predicted.length; i++) {
      await finish(inFlight()[0]!.src);
    }
    expect(predicted.every((item) => cache.isResident(item.src))).toBe(true);
    expect(cache.queuedCount).toBe(0);
  });

  it("starts the last line's picture next and then what follows it in order, and nothing queued for the lines passed faster than their loads", async () => {
    const { cache, inFlight, finish } = makeCache();
    const looks = filtered(40);
    const updates: Promise<unknown>[] = [];
    for (let line = 0; line < 20; line++) {
      const pin = `preview:${line + 1}`;
      updates.push(cache.request([looks[line]!], 0, pin));
      cache.predict([looks[line + 1]!, looks[line + 2]!], 2, true);
      cache.predict([looks[line + 3]!], 3, false);
      if (line > 0) {
        cache.release([`preview:${line}`], false);
      }
    }
    const started = inFlight().map((i) => i.src);
    expect(started).toEqual(looks.slice(0, DEFAULT_MAX_CONCURRENT).map((i) => i.src));
    expect(cache.queuedCount).toBe(4);
    await finish(started[0]!);
    expect(inFlight().at(-1)!.src).toBe(looks[19]!.src);
    for (const src of [...started.slice(1), looks[19]!.src]) {
      await finish(src);
    }
    await Promise.all(updates);
    for (const next of [looks[20]!, looks[21]!, looks[22]!]) {
      expect(inFlight().map((i) => i.src)).toEqual([next.src]);
      await finish(next.src);
    }
    expect(inFlight()).toEqual([]);
    expect(cache.queuedCount).toBe(0);
  });

  it("drops the queued pictures of a line passed over while it waits for a slot", async () => {
    const { cache, inFlight, finish } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    void cache.request([image("/file:/first.png?v=1")], 0, "preview:1");
    const passed = cache.request([image("/file:/passed.png?v=1")], 0, "preview:2");
    void cache.request([image("/file:/last.png?v=1")], 0, "preview:3");
    cache.release(["preview:2"], false);
    expect(await passed).toEqual({ loaded: [], failed: ["/file:/passed.png?v=1"], pinned: [] });
    await finish("/file:/first.png?v=1");
    expect(inFlight().map((i) => i.src)).toEqual(["/file:/last.png?v=1"]);
    await finish("/file:/last.png?v=1");
    expect(inFlight()).toEqual([]);
  });

  it("gives an update every slot while the loads of lines passed over still run", async () => {
    const { cache, inFlight } = makeCache({ maxConcurrent: 2, expressSlots: 0 });
    void cache.request(images(2), 0, "preview:1");
    cache.release(["preview:1"], false);
    void cache.request([image("/file:/last.png?v=1")], 0, "preview:2");
    expect(inFlight().map((i) => i.src)).toContain("/file:/last.png?v=1");
  });

  it("replaces only what an earlier prediction queued, never a picture that is awaited, hinted, pinned or prefetched", async () => {
    const { cache } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    const [loading, awaited, hinted, pinned, prefetched, queued, next] = images(7).map((i) => i.src);
    const items = images(7);
    cache.predict(items.slice(0, 6), 2, true);
    void cache.request([items[1]!], 0, "preview:1");
    cache.hint([items[2]!]);
    void cache.request([items[3]!], 1, "load:A");
    cache.prefetch([items[4]!], 3);
    cache.predict([items[6]!], 2, true);
    for (const src of [loading, awaited, hinted, pinned, prefetched, next]) {
      expect(cache.has(src!)).toBe(true);
    }
    expect(cache.has(queued!)).toBe(false);
  });

  it("loads the newest prediction ahead of what was prefetched beside it", async () => {
    const { cache, inFlight, finish } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    const [first, window, predicted, after] = images(4);
    cache.prefetch([first!, window!], 2);
    cache.predict([predicted!, after!], 2, true);
    const order: string[] = [];
    while (inFlight().length > 0) {
      order.push(inFlight()[0]!.src);
      await finish(order.at(-1)!);
    }
    expect(order).toEqual([first!, predicted!, after!, window!].map((i) => i.src));
  });

  it("clears the last prediction when the next one is empty", () => {
    const { cache } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    cache.predict(images(3), 2, true);
    cache.predict([], 2, true);
    expect(cache.queuedCount).toBe(0);
  });

  it("keeps the order of the newest prediction for a picture an earlier one also queued", async () => {
    const { cache, inFlight, finish } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    const [first, a, b, c] = images(4);
    cache.predict([first!, a!, b!, c!], 2, true);
    cache.predict([c!, a!], 2, true);
    const order: string[] = [];
    while (inFlight().length > 0) {
      order.push(inFlight()[0]!.src);
      await finish(order.at(-1)!);
    }
    expect(order).toEqual([first!, c!, a!].map((i) => i.src));
  });

  it("starts no seventh filtered SVG while those of lines passed over still load, and starts a plain picture at once", async () => {
    const { cache, inFlight, finish } = makeCache();
    const looks = filtered(8);
    const loading = () => inFlight().map((i) => i.src);
    for (let line = 0; line < looks.length; line++) {
      void cache.request([looks[line]!], 0, `preview:${line}`);
      if (line > 0) {
        cache.release([`preview:${line - 1}`], false);
      }
    }
    expect(loading()).toEqual(looks.slice(0, DEFAULT_MAX_CONCURRENT).map((i) => i.src));
    expect(cache.has(looks[6]!.src)).toBe(false);
    void cache.request(images(1), 0, "preview:7");
    expect(loading()).toContain(images(1)[0]!.src);
    await finish(looks[0]!.src);
    expect(loading()).toContain(looks[7]!.src);
  });

  it.each([
    ["had settled", true],
    ["was still under way", false],
  ])("decodes a predicted sound once the page can decode, when its first load %s", async (_, settled) => {
    const sound: AssetItem = {
      kind: "audio",
      params: { channel: "sound", key: "audio.chime", src: "/file:/chime.wav?v=1" } as any,
    };
    const { cache } = makeCache();
    cache.setAudioDecoder(undefined);
    cache.predict([sound], 2, true);
    if (settled) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const buffer = { length: 10, numberOfChannels: 1 } as AudioBuffer;
    cache.setAudioDecoder(async () => buffer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.getAudio("audio.chime")).toBe(buffer);
  });

  it.each([
    ["hinted", true],
    ["hinted", false],
    ["predicted", true],
    ["predicted", false],
  ])("leaves a passed line's %s sound undecoded when the page starts to decode (its load settled: %s)", async (kind, settled) => {
    const sound: AssetItem = {
      kind: "audio",
      params: { channel: "sound", key: "audio.chime", src: "/file:/chime.wav?v=1" } as any,
    };
    const { cache } = makeCache();
    cache.setAudioDecoder(undefined);
    const want = (items: AssetItem[]) =>
      kind === "hinted" ? cache.hint(items) : cache.predict(items, 2, true);
    want([sound]);
    if (settled) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    want([]);
    const decode = vi.fn(async () => ({ length: 10, numberOfChannels: 1 }) as AudioBuffer);
    cache.setAudioDecoder(decode);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(decode).not.toHaveBeenCalled();
    await cache.request([sound], 0, "play:audio.chime");
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it("decodes a sound again that was asked for before the page could decode any", async () => {
    const sound: AssetItem = {
      kind: "audio",
      params: { channel: "sound", key: "audio.chime", src: "/file:/chime.wav?v=1" } as any,
    };
    const { cache } = makeCache();
    cache.setAudioDecoder(undefined);
    cache.hint([sound]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const buffer = { length: 10, numberOfChannels: 1 } as AudioBuffer;
    cache.setAudioDecoder(async () => buffer);
    await cache.request([sound], 0, "play:audio.chime");
    expect(cache.getAudio("audio.chime")).toBe(buffer);
  });

  it("moves a queued item up when it is asked for sooner", async () => {
    const { cache, inFlight } = makeCache();
    cache.prefetch(images(6), 3);
    expect(inFlight().some((i) => i.src === "/file:/i5.png?v=1")).toBe(false);
    void cache.request([image("/file:/i5.png?v=1")], 0, "beat:1");
    expect(inFlight().some((i) => i.src === "/file:/i5.png?v=1")).toBe(true);
  });

  it("settles a request with what loaded, what failed, and what stayed pinned", async () => {
    const { cache, finish, fail } = makeCache();
    const pending = cache.request(
      [image("/file:/a.png?v=1"), image("/file:/b.png?v=1")],
      1,
      "load:A",
    );
    await finish("/file:/a.png?v=1");
    for (let i = 0; i < MAX_LOAD_ATTEMPTS; i++) {
      await fail("/file:/b.png?v=1");
    }
    const result = await pending;
    expect(result).toEqual({
      loaded: ["/file:/a.png?v=1"],
      failed: ["/file:/b.png?v=1"],
      pinned: ["/file:/a.png?v=1"],
    });
    expect(cache.pinsOf("/file:/a.png?v=1")).toEqual(["load:A"]);
    expect(cache.stateOf("/file:/b.png?v=1")).toBe("failed");
  });

  it("gives up on an item after its attempts, and tries again once the file changes", async () => {
    const { cache, created, fail } = makeCache();
    const first = cache.request([image("/file:/b.png?v=1")], 0, "beat:1");
    for (let i = 0; i < MAX_LOAD_ATTEMPTS; i++) {
      await fail("/file:/b.png?v=1");
    }
    expect((await first).failed).toEqual(["/file:/b.png?v=1"]);
    expect(created.length).toBe(MAX_LOAD_ATTEMPTS);
    const again = await cache.request([image("/file:/b.png?v=1")], 0, "beat:2");
    expect(again.failed).toEqual(["/file:/b.png?v=1"]);
    expect(created.length).toBe(MAX_LOAD_ATTEMPTS);
    cache.evictFile("/file:/b.png?v=2");
    void cache.request([image("/file:/b.png?v=1")], 0, "beat:3");
    expect(created.length).toBe(MAX_LOAD_ATTEMPTS + 1);
  });

  const failedOnce = async () => {
    let clock = 1000;
    const created: FakeImage[] = [];
    const cache = new AssetCache({
      createImage: () => {
        const img = new FakeImage();
        created.push(img);
        return img;
      },
      now: () => clock,
    });
    const src = "/file:/b.png?v=1";
    const failAll = async () => {
      for (let i = 0; i < MAX_LOAD_ATTEMPTS; i++) {
        created.find((c) => c.src === src && !c.done)!.fail();
        await settle();
      }
    };
    const first = cache.request([image(src)], 0, "beat:1");
    await failAll();
    expect((await first).failed).toEqual([src]);
    const attempts = () => created.filter((c) => c.src === src).length;
    return { cache, created, src, failAll, attempts, advance: (ms: number) => (clock += ms) };
  };

  it("retries a failed item in the background once the cool-down has passed, and no update waits for it", async () => {
    const { cache, created, src, attempts, advance } = await failedOnce();
    advance(FAILED_RETRY_COOLDOWN_MS - 1);
    expect((await cache.request([image(src)], 0, "beat:2")).failed).toEqual([src]);
    expect(attempts()).toBe(MAX_LOAD_ATTEMPTS);
    advance(1);
    expect((await cache.request([image(src)], 0, "beat:3")).failed).toEqual([src]);
    expect(attempts()).toBe(MAX_LOAD_ATTEMPTS + 1);
    expect((await cache.request([image(src)], 0, "beat:4")).failed).toEqual([src]);
    expect(attempts()).toBe(MAX_LOAD_ATTEMPTS + 1);
    created.at(-1)!.finishLoad();
    await settle();
    expect((await cache.request([image(src)], 0, "beat:5")).loaded).toEqual([src]);
  });

  it("keeps an update waiting for its other pictures while a failed one retries", async () => {
    const { cache, created, src, advance } = await failedOnce();
    advance(FAILED_RETRY_COOLDOWN_MS);
    const other = "/file:/c.png?v=1";
    let answered = false;
    const update = cache.request([image(src), image(other)], 0, "beat:2");
    void update.then(() => (answered = true));
    await settle();
    expect(answered).toBe(false);
    created.find((c) => c.src === other)!.finishLoad();
    const result = await update;
    expect(result.loaded).toEqual([other]);
    expect(result.failed).toEqual([src]);
  });

  it("keeps retrying a failed item after each cool-down, without an update waiting", async () => {
    const { cache, src, failAll, attempts, advance } = await failedOnce();
    for (let round = 2; round < 4; round++) {
      advance(FAILED_RETRY_COOLDOWN_MS);
      expect((await cache.request([image(src)], 0, `beat:${round}`)).failed).toEqual([src]);
      await failAll();
      expect(cache.stateOf(src)).toBe("failed");
      expect(attempts()).toBe(MAX_LOAD_ATTEMPTS * round);
    }
  });

  it("keeps predictions loading while a hinted file that failed retries", async () => {
    const { cache, created, src, advance } = await failedOnce();
    advance(FAILED_RETRY_COOLDOWN_MS);
    cache.hint([image(src)]);
    const [predicted] = filtered(1);
    cache.prefetch([predicted!], 3);
    expect(created.filter((c) => !c.done).map((c) => c.src)).toEqual([src, predicted!.src]);
  });

  it("makes a scene load wait for a failed item it retries", async () => {
    const { cache, created, src, advance } = await failedOnce();
    advance(FAILED_RETRY_COOLDOWN_MS);
    const load = cache.request([image(src)], 1, "load:A");
    created.at(-1)!.finishLoad();
    expect((await load).loaded).toEqual([src]);
  });

  it("makes no later update wait for a file one update waited out, while its other files still load", async () => {
    const { cache, inFlight, finish } = makeCache();
    const stuck = image("/file:/stuck.png?v=1");
    void cache.request([stuck], 0, "preview:1");
    cache.giveUp("preview:1");
    cache.release(["preview:1"], false);
    for (let update = 2; update < 7; update++) {
      const own = image(`/file:/own${update}.png?v=1`);
      const request = cache.request([stuck, own], 0, `preview:${update}`);
      expect(inFlight().map((i) => i.src)).toEqual([stuck.src, own.src]);
      await finish(own.src);
      expect(await request).toEqual({ loaded: [own.src], failed: [stuck.src], pinned: [own.src] });
      cache.release([`preview:${update}`], false);
      expect((await cache.request([stuck], 0, `preview:${update}b`)).failed).toEqual([stuck.src]);
    }
  });

  it("waits for a file again once the load an update waited out has finished", async () => {
    const { cache, finish } = makeCache();
    const slow = image("/file:/slow.png?v=1");
    const first = cache.request([slow], 0, "preview:1");
    cache.giveUp("preview:1");
    expect(cache.hasGivenUp(slow.src)).toBe(true);
    await finish(slow.src);
    expect((await first).loaded).toEqual([slow.src]);
    expect(cache.hasGivenUp(slow.src)).toBe(false);
    expect((await cache.request([slow], 0, "preview:2")).loaded).toEqual([slow.src]);
  });

  it("waits for a file again once it changes", () => {
    const { cache, created } = makeCache();
    const stuck = image("/file:/stuck.png?v=1");
    void cache.request([stuck], 0, "preview:1");
    cache.giveUp("preview:1");
    cache.evictFile("/file:/stuck.png?v=2");
    expect(cache.hasGivenUp(stuck.src)).toBe(false);
    void cache.request([stuck], 0, "preview:2");
    expect(created).toHaveLength(2);
  });

  it("gives back the slots of files an update waited out, to updates and predictions", async () => {
    const { cache, inFlight, finish } = makeCache();
    const stuck = Array.from({ length: 6 }, (_, i) => image(`/file:/stuck${i}.png?v=1`));
    void cache.request(stuck, 0, "preview:1");
    cache.giveUp("preview:1");
    cache.release(["preview:1"], false);
    void cache.request(images(6), 0, "preview:2");
    const started = () => inFlight().filter((i) => !i.src.includes("stuck"));
    expect(started()).toHaveLength(6);
    for (const item of images(6)) {
      await finish(item.src);
    }
    cache.prefetch(filtered(1), 3);
    expect(started().map((i) => i.src)).toEqual([filtered(1)[0]!.src]);
    for (const item of stuck) {
      await finish(item.src);
    }
    expect(stuck.every((item) => cache.isResident(item.src))).toBe(true);
    await finish(filtered(1)[0]!.src);
    expect(cache.inFlightCount).toBe(0);
    cache.prefetch(Array.from({ length: 8 }, (_, i) => image(`/file:/later${i}.png?v=1`)), 3);
    expect(inFlight()).toHaveLength(4);
  });

  it("gives up only on what is still missing, and only for the update that waited", async () => {
    const { cache, finish } = makeCache();
    const [here, slow, other] = images(3);
    void cache.request([here!, slow!], 0, "preview:1");
    void cache.request([other!], 0, "preview:2");
    await finish(here!.src);
    cache.giveUp("preview:1");
    expect([here!, slow!, other!].map((i) => cache.hasGivenUp(i.src))).toEqual([false, true, false]);
  });

  it("lets a load that waits for a queued picture one update gave up on finish in the background", async () => {
    const { cache, inFlight, finish } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    const [first, queued] = images(2);
    void cache.request([first!], 0, "preview:1");
    void cache.request([queued!], 0, "preview:2");
    cache.giveUp("preview:2");
    cache.release(["preview:2"], false);
    expect((await cache.request([queued!], 0, "preview:3")).failed).toEqual([queued!.src]);
    await finish(first!.src);
    expect(inFlight().map((i) => i.src)).toEqual([queued!.src]);
    await finish(queued!.src);
    expect((await cache.request([queued!], 0, "preview:4")).loaded).toEqual([queued!.src]);
  });

  it("forgets every entry of a file when it changes, and ignores a stale load that finishes late", async () => {
    const { cache, created, finish } = makeCache();
    void cache.request(
      [image("/file:/a.svg?v=1"), image("/file:/a.svg?v=1&attributes=x")],
      0,
      "beat:1",
    );
    await finish("/file:/a.svg?v=1");
    cache.prefetch([image("/file:/a.svg?v=1&attributes=y")], 3);
    expect(cache.has("/file:/a.svg?v=1")).toBe(true);
    expect(cache.has("/file:/a.svg?v=1&attributes=y")).toBe(true);
    expect(created.some((i) => i.src === "/file:/a.svg?v=1&attributes=y")).toBe(false);
    cache.evictFile("/file:/a.svg?v=2");
    expect(cache.has("/file:/a.svg?v=1")).toBe(false);
    expect(cache.has("/file:/a.svg?v=1&attributes=x")).toBe(false);
    expect(cache.has("/file:/a.svg?v=1&attributes=y")).toBe(false);
    created.find((i) => i.src === "/file:/a.svg?v=1&attributes=x" && !i.done)!.finishLoad();
    await settle();
    expect(cache.has("/file:/a.svg?v=1&attributes=x")).toBe(false);
    expect(cache.has("/file:/a.svg?v=1&attributes=y")).toBe(false);
    expect(created.some((i) => i.src === "/file:/a.svg?v=1&attributes=y")).toBe(false);
    expect(cache.inFlightCount).toBe(0);
  });

  it("does not hold a data: src", async () => {
    const { cache, created } = makeCache();
    const result = await cache.request([image("data:image/png;base64,AAAA")], 0, "beat:1");
    expect(result).toEqual({ loaded: [], failed: [], pinned: [] });
    expect(created.length).toBe(0);
  });

  it("counts a duplicated item once", async () => {
    const { cache, created, finish } = makeCache();
    const pending = cache.request(
      [image("/file:/a.png?v=1"), image("/file:/a.png?v=1")],
      0,
      "beat:1",
    );
    expect(created.length).toBe(1);
    await finish("/file:/a.png?v=1");
    expect((await pending).loaded).toEqual(["/file:/a.png?v=1"]);
  });

  it("release without drop only unpins; with drop it evicts what is left unpinned, sparing other pins and what the page displays", async () => {
    const { cache, finish } = makeCache();
    const a = image("/file:/a.png?v=1");
    const b = image("/file:/b.png?v=1");
    const c = image("/file:/c.png?v=1");
    void cache.request([a, b, c], 1, "load:A");
    void cache.request([b], 0, "beat:1");
    for (const src of [a.src, b.src, c.src]) {
      await finish(src);
    }
    cache.setDerivedPins(() => [c.src]);
    cache.release(["load:A"], true);
    expect(cache.has(a.src)).toBe(false);
    expect(cache.has(b.src)).toBe(true);
    expect(cache.has(c.src)).toBe(true);
    cache.release(["beat:1"], false);
    expect(cache.isResident(b.src)).toBe(true);
    expect(cache.pinsOf(b.src)).toEqual([]);
  });

  it("cancels a queued item that a drop leaves unpinned", async () => {
    const { cache, inFlight } = makeCache({ maxConcurrent: 1, expressSlots: 0 });
    const pending = cache.request(
      [image("/file:/a.png?v=1"), image("/file:/b.png?v=1")],
      0,
      "beat:1",
    );
    expect(inFlight().map((i) => i.src)).toEqual(["/file:/a.png?v=1"]);
    cache.release(["beat:1"], true);
    expect(cache.has("/file:/b.png?v=1")).toBe(false);
    expect(cache.has("/file:/a.png?v=1")).toBe(false);
    inFlight()[0]!.finishLoad();
    await settle();
    expect(cache.has("/file:/a.png?v=1")).toBe(false);
    const result = await pending;
    expect(result.failed).toEqual(["/file:/a.png?v=1", "/file:/b.png?v=1"]);
    expect(cache.queuedCount).toBe(0);
  });

  it("evicts the least recently used of the prediction pool over predict_cache_size, sparing pinned, displayed, and this round's", async () => {
    const { cache, finish } = makeCache({ predictBytes: IMAGE_BYTES * 2 + 1 });
    cache.prefetch([image("/file:/a.png?v=1")], 2);
    await finish("/file:/a.png?v=1");
    cache.prefetch([image("/file:/b.png?v=1")], 2);
    await finish("/file:/b.png?v=1");
    cache.prefetch([image("/file:/c.png?v=1")], 2);
    await finish("/file:/c.png?v=1");
    expect(cache.has("/file:/a.png?v=1")).toBe(false);
    expect(cache.has("/file:/b.png?v=1")).toBe(true);
    expect(cache.has("/file:/c.png?v=1")).toBe(true);
    void cache.request([image("/file:/d.png?v=1")], 0, "beat:1");
    await finish("/file:/d.png?v=1");
    expect(cache.has("/file:/b.png?v=1")).toBe(true);
    expect(cache.has("/file:/c.png?v=1")).toBe(true);
    expect(cache.has("/file:/d.png?v=1")).toBe(true);
    cache.setDerivedPins(() => ["/file:/b.png?v=1"]);
    cache.prefetch([image("/file:/e.png?v=1")], 2);
    await finish("/file:/e.png?v=1");
    expect(cache.has("/file:/c.png?v=1")).toBe(true);
    cache.prefetch([image("/file:/f.png?v=1")], 2);
    await finish("/file:/f.png?v=1");
    expect(cache.has("/file:/b.png?v=1")).toBe(true);
    expect(cache.has("/file:/c.png?v=1")).toBe(false);
    expect(cache.has("/file:/e.png?v=1")).toBe(true);
    expect(cache.has("/file:/f.png?v=1")).toBe(true);
    expect(cache.bytes).toBeGreaterThan(cache.predictBytes);
  });

  it("keeps pinned bytes out of the prediction pool", async () => {
    const { cache, finish } = makeCache({ predictBytes: IMAGE_BYTES * 2 + 1 });
    const loaded = images(3, "a");
    const pending = cache.request(loaded, 1, "load:A");
    for (const item of loaded) {
      await finish(item.src);
    }
    await pending;
    const predicted = images(2, "p");
    for (const item of predicted) {
      cache.prefetch([item], 2);
      await finish(item.src);
    }
    expect(cache.residentCount).toBe(5);
    cache.prefetch([image("/file:/q.png?v=1")], 2);
    await finish("/file:/q.png?v=1");
    expect(cache.has(predicted[0]!.src)).toBe(false);
    expect(cache.residentCount).toBe(5);
  });

  it("caps what the load pins hold between them at load_cache_size, and never a gate", async () => {
    const { cache, finish } = makeCache({ loadBytes: IMAGE_BYTES * 2 });
    const a = images(2, "a");
    const pendingA = cache.request(a, 1, "load:A");
    for (const item of a) {
      await finish(item.src);
    }
    expect((await pendingA).pinned).toEqual(a.map((i) => i.src));
    const b = images(2, "b");
    const pendingB = cache.request(b, 1, "load:B");
    for (const item of b) {
      await finish(item.src);
    }
    expect((await pendingB).pinned).toEqual([]);
    expect(cache.isResident(b[1]!.src)).toBe(true);
    const gate = images(1, "g");
    const pendingGate = cache.request(gate, 0, "beat:1");
    await finish(gate[0]!.src);
    expect((await pendingGate).pinned).toEqual([gate[0]!.src]);
    cache.release(["load:A"], false);
    const c = images(1, "c");
    const pendingC = cache.request(c, 1, "load:C");
    await finish(c[0]!.src);
    expect((await pendingC).pinned).toEqual([c[0]!.src]);
  });

  it("asks what the page displays only when the pool is over budget", async () => {
    let asked = 0;
    const { cache, finish } = makeCache({ predictBytes: IMAGE_BYTES * 2 + 1 });
    cache.setDerivedPins(() => {
      asked += 1;
      return ["/file:/a.png?v=1"];
    });
    cache.prefetch([image("/file:/a.png?v=1")], 2);
    await finish("/file:/a.png?v=1");
    cache.prefetch([image("/file:/b.png?v=1")], 2);
    await finish("/file:/b.png?v=1");
    expect(asked).toBe(0);
    cache.prefetch([image("/file:/c.png?v=1")], 2);
    await finish("/file:/c.png?v=1");
    expect(asked).toBeGreaterThan(0);
    expect(cache.has("/file:/a.png?v=1")).toBe(true);
    expect(cache.has("/file:/b.png?v=1")).toBe(true);
    expect(cache.has("/file:/c.png?v=1")).toBe(true);
    cache.prefetch([image("/file:/d.png?v=1")], 2);
    await finish("/file:/d.png?v=1");
    expect(cache.has("/file:/a.png?v=1")).toBe(true);
    expect(cache.has("/file:/b.png?v=1")).toBe(false);
    expect(cache.has("/file:/c.png?v=1")).toBe(true);
    expect(cache.has("/file:/d.png?v=1")).toBe(true);
  });

  it("never evicts with a prediction pool of 0", async () => {
    const { cache, finish } = makeCache({ predictBytes: 0 });
    for (const item of images(4)) {
      cache.prefetch([item], 2);
      await finish(item.src);
    }
    expect(cache.residentCount).toBe(4);
  });

  it("pins in order until the pin budget, leaving the rest resident but unpinned", async () => {
    const { cache, finish } = makeCache();
    const items = images(3);
    const pending = cache.request(items, 1, "load:A", IMAGE_BYTES * 2);
    for (const item of items) {
      await finish(item.src);
    }
    const result = await pending;
    expect(result.loaded).toEqual(items.map((i) => i.src));
    expect(result.pinned).toEqual([items[0]!.src, items[1]!.src]);
    expect(cache.isResident(items[2]!.src)).toBe(true);
    expect(cache.pinsOf(items[2]!.src)).toEqual([]);
  });

  it("reports progress per pin as items settle", async () => {
    const { cache, finish, fail } = makeCache();
    const seen: AssetsProgressParams[] = [];
    cache.onProgress((p) => seen.push(p));
    const items = images(2);
    const pending = cache.request(items, 0, "restore");
    await finish(items[0]!.src);
    expect(seen.at(-1)).toEqual({ pin: "restore", loaded: 1, failed: 0, total: 2 });
    for (let i = 0; i < MAX_LOAD_ATTEMPTS; i++) {
      await fail(items[1]!.src);
    }
    await pending;
    expect(seen.at(-1)).toEqual({ pin: "restore", loaded: 1, failed: 1, total: 2 });
  });

  it("decodes audio through the injected decoder and sizes it exactly", async () => {
    const { cache } = makeCache();
    cache.setAudioDecoder(async () =>
      ({ length: 1000, numberOfChannels: 2 }) as unknown as AudioBuffer,
    );
    const params = { channel: "music", key: "audio.theme", src: "/file:/theme.mp3?v=1" };
    const result = await cache.request([{ kind: "audio", params }], 0, "beat:1");
    expect(result.loaded).toEqual(["audio.theme"]);
    expect(cache.getAudio("audio.theme")).toBeDefined();
    expect(cache.bytes).toBe(1000 * 2 * 4);
    cache.evictFile("/file:/theme.mp3?v=2");
    expect(cache.has("audio.theme")).toBe(false);
  });

  it("fails audio the decoder cannot decode", async () => {
    const { cache } = makeCache();
    let decodes = 0;
    cache.setAudioDecoder(async () => {
      decodes++;
      return null;
    });
    const params = { channel: "music", key: "audio.bad", src: "/file:/bad.mp3?v=1" };
    const result = await cache.request([{ kind: "audio", params }], 0, "beat:1");
    expect(result.failed).toEqual(["audio.bad"]);
    expect(decodes).toBe(MAX_LOAD_ATTEMPTS);
  });

  it("makes fonts and video resident holding nothing when the platform has no fonts or fetch", async () => {
    const { cache } = makeCache();
    const result = await cache.request(
      [
        { kind: "font", src: "/file:/Fancy.ttf?v=1", family: "Fancy" },
        { kind: "video", src: "/file:/clip.mp4?v=1" },
      ],
      1,
      "load:A",
    );
    expect(result.loaded).toEqual([
      "font:Fancy|||||/file:/Fancy.ttf?v=1",
      "/file:/clip.mp4?v=1",
    ]);
    expect(cache.bytes).toBe(0);
  });

  it("adds a font face to the platform and removes it when the entry goes", async () => {
    const added: string[] = [];
    const deleted: string[] = [];
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(3000), type: "font/ttf" }),
      createFontFace: (family) => ({ family, load: async () => undefined }),
      fonts: {
        add: (face) => added.push(face.family),
        delete: (face) => deleted.push(face.family),
      },
    });
    const result = await cache.request(
      [{ kind: "font", src: "/file:/Fancy.ttf?v=1", family: "Fancy", weight: "bold" }],
      0,
      "layout:hud",
    );
    expect(result.loaded).toEqual(["font:Fancy|bold||||/file:/Fancy.ttf?v=1"]);
    expect(added).toEqual(["Fancy"]);
    expect(cache.bytes).toBe(3000);
    cache.release(["layout:hud"], true);
    expect(deleted).toEqual(["Fancy"]);
  });

  it("holds video as an object url and revokes it on eviction", async () => {
    const revoked: string[] = [];
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(5000), type: "video/mp4" }),
      createObjectURL: () => "blob:clip",
      revokeObjectURL: (url) => revoked.push(url),
    });
    await cache.request([{ kind: "video", src: "/file:/clip.mp4?v=1" }], 1, "load:A");
    expect(cache.getVideoUrl("/file:/clip.mp4?v=1")).toBe("blob:clip");
    expect(cache.bytes).toBe(5000);
    cache.release(["load:A"], true);
    expect(revoked).toEqual(["blob:clip"]);
  });

  it("counts an image resident when its decode never settles", async () => {
    const created: FakeImage[] = [];
    const cache = new AssetCache(
      {
        createImage: () => {
          const img = new FakeImage();
          img.decode = () => new Promise<void>(() => {});
          created.push(img);
          return img;
        },
      },
      { decodeTimeoutMs: 5 },
    );
    const pending = cache.request([image("/file:/a.png?v=1")], 0, "beat:1");
    created[0]!.finishLoad();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const result = await pending;
    expect(result.loaded).toEqual(["/file:/a.png?v=1"]);
    expect(cache.isResident("/file:/a.png?v=1")).toBe(true);
  });

  it("survives a target that loads synchronously", async () => {
    let created = 0;
    const cache = new AssetCache({
      createImage: () => {
        created++;
        const img = new FakeImage();
        Object.defineProperty(img, "src", {
          get: () => "",
          set: () => queueMicrotask(() => img.finishLoad()),
        });
        return img;
      },
    });
    const result = await cache.request(images(3), 0, "beat:1");
    expect(result.loaded.length).toBe(3);
    expect(created).toBe(3);
    expect(cache.inFlightCount).toBe(0);
  });

  it("releases the slot when creating a target throws", async () => {
    const cache = new AssetCache({
      createImage: () => {
        throw new Error("no images here");
      },
    });
    const result = await cache.request([image("/file:/a.png?v=1")], 0, "beat:1");
    expect(result.failed).toEqual(["/file:/a.png?v=1"]);
    expect(cache.inFlightCount).toBe(0);
  });

  it("clamps a nonsense concurrency cap instead of stalling for ever", async () => {
    const { cache, inFlight } = makeCache({ maxConcurrent: 0 });
    cache.prefetch(images(2), 0);
    expect(inFlight().length).toBe(1);
  });

  it("reports what it holds", async () => {
    const { cache, finish } = makeCache({
      predictBytes: 10 * IMAGE_BYTES,
      loadBytes: 5 * IMAGE_BYTES,
    });
    void cache.request([image("/file:/a.png?v=1")], 1, "load:A");
    cache.prefetch([image("/file:/b.png?v=1")], 2);
    await finish("/file:/a.png?v=1");
    const stats = cache.stats();
    expect(stats.resident).toBe(1);
    expect(stats.loading).toBe(1);
    expect(stats.bytes.image).toBe(IMAGE_BYTES);
    expect(stats.bytes.total).toBe(IMAGE_BYTES);
    expect(stats.pins).toEqual(["load:A"]);
    expect(stats.pinnedBytes).toBe(IMAGE_BYTES);
    expect(stats.predictBytes).toBe(10 * IMAGE_BYTES);
    expect(stats.loadBytes).toBe(5 * IMAGE_BYTES);
  });
});
