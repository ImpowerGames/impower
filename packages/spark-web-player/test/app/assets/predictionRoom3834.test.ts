import { type AssetItem } from "../../../../spark-engine/src/game/modules/assets/types/AssetItem";
import { describe, expect, it } from "vitest";
import { AssetCache } from "../../../src/app/assets/AssetCache";

const SAMPLES = 1000;
const FILE_BYTES = SAMPLES * 2 * 4;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const sound = (name: string, version = 1): AssetItem => ({
  kind: "audio",
  params: {
    channel: "sound",
    key: `audio.${name}`,
    src: `/file:/${name}.wav?v=${version}`,
    loop: false,
    volume: 1,
    cues: [],
  } as any,
});

const key = (name: string) => `audio.${name}`;

const names = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

const makeCache = (files: number) => {
  const decoded: string[] = [];
  let peak = 0;
  const cache = new AssetCache(
    {
      createImage: () => {
        throw new Error("no pictures here");
      },
      decodeAudio: async (params) => {
        decoded.push(params.key.replace("audio.", ""));
        peak = Math.max(peak, cache.bytes);
        await Promise.resolve();
        const length = params.key.startsWith("audio.big") ? 3 * SAMPLES : SAMPLES;
        return { length, numberOfChannels: 2 } as AudioBuffer;
      },
    },
    { predictBytes: files * FILE_BYTES },
  );
  const idle = async () => {
    for (let i = 0; i < 50 && cache.inFlightCount + cache.queuedCount > 0; i++) {
      await settle();
    }
    peak = Math.max(peak, cache.bytes);
    expect(cache.inFlightCount + cache.queuedCount).toBe(0);
  };
  const predict = (lines: string[][]) => {
    const [next = [], ...rest] = lines;
    cache.predict(next.map((n) => sound(n)), 1, true, next.map(() => 0));
    const later = rest.flatMap((line, i) => line.map((name) => ({ name, line: i + 1 })));
    cache.predict(
      later.map(({ name }) => sound(name)),
      2,
      false,
      later.map(({ line }) => line),
    );
  };
  const show = async (line: string[], ahead: string[][]) => {
    const before = decoded.length;
    await cache.request(line.map((n) => sound(n)), 0, "beat:1");
    const waited = decoded.slice(before);
    cache.setDerivedPins(() => line.map(key));
    cache.release(["beat:1"], false);
    predict(ahead);
    await idle();
    return { waited, loaded: decoded.slice(before) };
  };
  const held = () => new Set(cache.stats().keys.filter((k) => cache.isResident(k)).map((k) => k.replace("audio.", "")));
  const peakFiles = () => peak / FILE_BYTES;
  return { cache, decoded, idle, predict, show, held, peakFiles };
};

describe("a prediction larger than predict_cache_size", () => {
  const GROUP = names(8, "stem");
  const STORY = [["a"], ["b"], ["a"], ["b"], ["a"], ["b"], GROUP, ["b"]];

  it("loads a group larger than the limit once its line is next, and nothing of it again on the lines before", async () => {
    const h = makeCache(5);
    h.predict(STORY);
    await h.idle();
    expect(h.cache.bytes).toBeLessThanOrEqual(h.cache.predictBytes);
    for (let line = 0; line < 4; line++) {
      await h.show(STORY[line]!, STORY.slice(line + 1));
      const again = GROUP.filter((name) => h.decoded.indexOf(name) !== h.decoded.lastIndexOf(name));
      expect({ line, again }).toEqual({ line, again: [] });
    }
    await h.show(STORY[4]!, STORY.slice(5));
    await h.show(STORY[5]!, STORY.slice(6));
    expect(GROUP.filter((name) => !h.held().has(name))).toEqual([]);
    const { waited, loaded } = await h.show(GROUP, STORY.slice(7));
    expect({ waited, loaded: loaded.filter((name) => GROUP.includes(name)) }).toEqual({ waited: [], loaded: [] });
    for (const name of GROUP) {
      expect(h.decoded.filter((d) => d === name).length).toBeLessThanOrEqual(2);
    }
    expect(h.peakFiles()).toBeLessThanOrEqual(GROUP.length + 2);
  });

  it("drops the files of the lines furthest ahead first, whatever order they loaded in", async () => {
    const h = makeCache(3);
    h.predict([["far1", "far2"]]);
    await h.idle();
    h.predict([["near"], ["mid1", "mid2"], ["far1", "far2"]]);
    await h.idle();
    expect([...h.held()].sort()).toEqual(["mid1", "mid2", "near"]);
  });

  it("drops what no line ahead uses before anything a line ahead uses", async () => {
    const h = makeCache(3);
    h.predict([["passed"], ["x"]]);
    await h.idle();
    h.predict([["x"], ["y"], ["z"]]);
    await h.idle();
    expect([...h.held()].sort()).toEqual(["x", "y", "z"]);
  });

  it("loads a dropped file again once the lines before it leave room", async () => {
    const h = makeCache(2);
    h.predict([["a"], ["b"], ["c"]]);
    await h.idle();
    expect(h.held().has("c")).toBe(false);
    const before = h.decoded.length;
    h.predict([["b"], ["c"]]);
    await h.idle();
    expect(h.decoded.slice(before)).toEqual(["c"]);
    expect([...h.held()].sort()).toEqual(["b", "c"]);
  });

  it("counts nothing for a file that is playing, however far ahead it plays again", async () => {
    const h = makeCache(2);
    h.predict([["theme"]]);
    await h.idle();
    h.cache.setDerivedPins(() => [key("theme")]);
    h.predict([["a"], ["b"], ["theme"]]);
    await h.idle();
    expect([...h.held()].sort()).toEqual(["a", "b", "theme"]);
  });

  it("does not load a dropped file again each time a file the next lines use is on screen", async () => {
    const h = makeCache(3);
    const story = [["a"], ["b"], ["a"], ["b"], ["a"], ["b"], ["far1", "far2"]];
    h.predict(story);
    await h.idle();
    const loads: string[] = [];
    for (let line = 0; line < 4; line++) {
      loads.push(...(await h.show(story[line]!, story.slice(line + 1))).loaded);
    }
    expect(loads).toEqual([]);
  });

  it("starts what was held back when the limit is raised", async () => {
    const h = makeCache(2);
    h.predict([["a"], ["b"], ["c"], ["d"]]);
    await h.idle();
    expect(h.held().size).toBe(2);
    h.cache.configure({ predictBytes: 4 * FILE_BYTES });
    await h.idle();
    expect([...h.held()].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps a changed file out until it is predicted again", async () => {
    const h = makeCache(2);
    h.predict([["a"], ["b"], ["c"]]);
    await h.idle();
    h.cache.evictFile("/file:/c.wav");
    h.cache.evictFile("/file:/b.wav");
    const before = h.decoded.length;
    h.cache.prefetch([sound("a")], 2);
    await h.idle();
    expect(h.decoded.slice(before)).toEqual([]);
    h.cache.predict([sound("c", 2)], 1, true, [0]);
    await h.idle();
    expect(h.cache.getAudio(key("c"), "/file:/c.wav?v=2")).toBeDefined();
  });

  it.each([
    ["while a line ahead uses it", [["a"], ["big"]]],
    ["while no line ahead uses it", [["a"]]],
  ])("tries a dropped file again once it has changed %s, though its old size had no room", async (_, meanwhile) => {
    const h = makeCache(2);
    const story = [["a"], ["big"]];
    h.predict(story);
    await h.idle();
    h.predict(story);
    await h.idle();
    expect(h.decoded).toEqual(["a", "big"]);
    h.predict(meanwhile);
    h.cache.evictFile("/file:/big.wav");
    h.predict(story);
    await h.idle();
    expect(h.decoded).toEqual(["a", "big", "big"]);
  });

  it("drops nothing between the messages of one prediction for a file a later message names", async () => {
    const h = makeCache(3);
    h.predict([["a"], ["b"], ["c"], ["d"]]);
    await h.idle();
    expect([...h.held()].sort()).toEqual(["a", "b", "c"]);
    const before = h.decoded.length;
    h.cache.predict([sound("a"), sound("e")], 1, true, [0, 0], true);
    await settle();
    await settle();
    expect(h.cache.isResident(key("e"))).toBe(true);
    h.cache.predict([sound("b"), sound("c")], 2, false, [1, 2]);
    await h.idle();
    expect([...h.held()].sort()).toEqual(["a", "b", "e"]);
    expect(h.decoded.slice(before)).toEqual(["e"]);
  });

  it("reads the traits of a layer whose file an earlier message of the prediction names as a plain picture", async () => {
    const inspected: string[] = [];
    const cache = new AssetCache(
      {
        createImage: () => {
          const image: any = { naturalWidth: 10, naturalHeight: 10, onload: null, onerror: null };
          Object.defineProperty(image, "src", {
            set: () => queueMicrotask(() => image.onload?.({})),
          });
          return image;
        },
        inspectImage: async (src) => {
          inspected.push(src);
          return undefined;
        },
      },
      { predictBytes: 1_000_000 },
    );
    const src = "/file:/hero.png?v=1";
    cache.predict([{ kind: "image", src }], 1, true, [0], true);
    await settle();
    expect(inspected).toEqual([]);
    cache.predict([{ kind: "image", src, layer: true }], 2, false, [1]);
    await settle();
    expect(inspected).toEqual([src]);
  });
});
