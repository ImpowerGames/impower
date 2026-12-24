import { type AssetItem } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AssetCache } from "../../src/app/assets/AssetCache";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { createStubApp, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SIDE = 2000;
const UNIT = SIDE * SIDE * 4;

let beat = 0;

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const sound = (name: string): AssetItem => ({
  kind: "audio",
  params: { channel: "sound", key: `audio.${name}`, src: `/file:/${name}.wav?v=1`, loop: false, volume: 1, cues: [] } as any,
});

const names = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

const pictureOf = (name: string) => ({
  background: `url("/${name}.svg")`,
  imageNames: name,
  srcs: [`/${name}.svg`],
  pictures: [{ layer: 0, span: 1, name, vector: true as const, files: [{ src: `/${name}.svg`, name: `${name}.svg` }] }],
});

const talkingOf = (name: string) => ({
  ...pictureOf(name),
  morph: {
    epoch: 0,
    plays: [
      {
        layer: 0,
        ref: { morphs: ["talk"], key: `${name}-talk`, image: name, selection: "{}", groups: ["mouth"] },
        morph: "talk",
        owner: name,
        timing: { trigger: "speech", duration: 0.2, delay: 0, easing: "linear", iterations: 1, direction: "normal" },
        definition: "d",
      },
    ],
  },
});

interface Line {
  sounds?: string[];
  picture?: string;
  talks?: boolean;
}

const contentOf = ({ picture, talks }: Line) => (talks ? talkingOf(picture!) : pictureOf(picture!));

async function setup(limit: number) {
  const { overlay, win, restore } = installJSDOM();
  overlay.innerHTML = `<div class="backdrop"><div class="image"></div></div>`;
  (overlay.firstElementChild as HTMLElement & { __sdId?: string }).__sdId = "backdrop";
  const style = win.document.createElement("style");
  style.textContent = `.instance { width: ${SIDE}px; height: ${SIDE}px; background-size: 100% 100%; background-position: 0% 0%; background-repeat: no-repeat; }`;
  win.document.head.appendChild(style);
  const decoded: string[] = [];
  const drawn: string[] = [];
  const live = new Set<string>();
  const app = createStubApp(overlay, () => {});
  const cache = new AssetCache(
    {
      createImage: () => {
        const image: any = { naturalWidth: 1, naturalHeight: 1, onload: null, onerror: null };
        Object.defineProperty(image, "src", { set: () => queueMicrotask(() => image.onload?.({})) });
        return image;
      },
      decodeAudio: async (params) => {
        decoded.push(params.key.replace("audio.", ""));
        await Promise.resolve();
        return { length: UNIT / 8, numberOfChannels: 2 } as AudioBuffer;
      },
    },
    { predictBytes: (limit + 0.9) * UNIT },
  );
  Object.assign(app, { assetCache: cache, answer: () => {} });
  const ui = new UIManager(app);
  await ui.onInit();
  const playback = MorphPlayback.for(overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: { talk: serializeMorphRecipe(talk({ clips: [] })) }, variants: {} }) as never,
      readSource: async ({ image }) => ({ text: talkingPortrait().replace("</svg>", `<path data-name="own" d="M ${image.charCodeAt(0)} 1 L 2 2"/></svg>`) }),
    }),
    requestFrame: (callback) => win.setTimeout(() => callback(0), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    loadPicture: async (src) => ({ image: {} as never, width: SIDE, height: SIDE, vector: { text: `<svg viewBox="0 0 ${SIDE} ${SIDE}"><path id="${src}"/></svg>`, viewBox: true } }),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    rasterizeSvgLayer: async (raster) => {
      const name = /id="\/(.*?)\.svg"/.exec(raster.text)?.[1] ?? raster.text;
      drawn.push(name);
      live.add(name);
      return { image: {} as never, release: () => void live.delete(name) };
    },
  });
  cleanups.push(restore, () => {
    ui.onDispose();
    win.close();
  });
  const forecast = (ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
  const idle = async () => {
    for (let quiet = 0; quiet < 4; ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const working = cache.inFlightCount + cache.queuedCount > 0 || forecast.current || forecast.queue.length > 0 || forecast.unlisten;
      quiet = working ? 0 : quiet + 1;
    }
  };
  const load = (ahead: Line[]) => {
    const files = ahead.flatMap(({ sounds = [], picture }, i) => [...(picture ? [{ kind: "image" as const, src: `/${picture}.svg` }] : []), ...sounds.map(sound)].map((item) => ({ item, line: i + 1 })));
    const nearest = files[0]?.line;
    const next = files.filter(({ line }) => line === nearest);
    const later = files.filter(({ line }) => line !== nearest);
    cache.predict(next.map(({ item }) => item), 1, true, next.map(({ line }) => line), later.length > 0);
    if (later.length > 0) {
      cache.predict(later.map(({ item }) => item), 2, false, later.map(({ line }) => line));
    }
  };
  const draw = (ahead: Line[]) =>
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/draw",
      params: {
        pictures: ahead.flatMap((line, i) =>
          line.picture ? [{ target: "backdrop", distance: i + 1, zoom: 1, scale: 1, content: contentOf(line) }] : [],
        ),
      },
    } as never);
  const show = async (ahead: Line[]) => {
    load(ahead);
    await idle();
    draw(ahead);
    await idle();
  };
  const enter = async (line: Line) => {
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beat, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content: contentOf(line) }], instant: true } }] },
    } as never);
    for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const held = () => cache.stats().keys.filter((key) => key.startsWith("audio.") && cache.isResident(key)).map((key) => key.replace("audio.", "")).sort();
  const total = () => Math.floor((cache.bytes + playback.drawnAheadBytes()) / UNIT);
  return { cache, decoded, drawn, live, show, enter, load, draw, idle, held, total };
}

describe("files and drawings are given room under predict_cache_size in one order, nearer lines first (#4073)", () => {
  test("the next line's drawing has room beside a group of sounds for a line further on that fills the limit", async () => {
    const t = await setup(4);
    const group = names(6, "stem");
    await t.show([{ picture: "a" }, {}, { sounds: group }]);
    expect([...t.live]).toEqual(["a"]);
    expect(t.held()).toEqual(["stem1", "stem2", "stem3"]);
    expect(t.total()).toBeLessThanOrEqual(4);
  });

  test("drawings of several nearer lines come before the files of a line further on, and that line's own drawing after them", async () => {
    const t = await setup(4);
    await t.show([{ picture: "a" }, { picture: "b" }, { sounds: ["s1", "s2"], picture: "c" }]);
    expect([...t.live].sort()).toEqual(["a", "b"]);
    expect(t.held()).toEqual(["s1", "s2"]);
    expect(t.total()).toBe(4);
  });

  test("a file dropped for a drawing is loaded again before its line is the next one, once", async () => {
    const t = await setup(4);
    const group = names(3, "stem");
    const story: Line[] = [{ picture: "a" }, { picture: "b" }, {}, {}, { sounds: group }];
    await t.show(story);
    expect([...t.live].sort()).toEqual(["a", "b"]);
    expect(t.held()).toEqual(["stem1", "stem2"]);
    await t.show(story.slice(1));
    expect(t.held()).toEqual(group);
    await t.show(story.slice(2));
    await t.show(story.slice(3));
    await t.show(story.slice(4));
    expect(t.held()).toEqual(group);
    expect(t.decoded.filter((name) => name === "stem3").length).toBeLessThanOrEqual(2);
    expect(t.decoded.length).toBeLessThanOrEqual(4);
    expect(t.drawn).toEqual(["a", "b"]);
  });

  test("a group the next line itself plays is held whole beside that line's drawing, and read once", async () => {
    const t = await setup(4);
    const group = names(6, "stem");
    await t.show([{ sounds: group, picture: "a" }, { picture: "b" }]);
    expect(t.held()).toEqual(group);
    expect(t.decoded).toEqual(group);
    expect([...t.live]).toEqual(["a"]);
    t.load([{ sounds: group, picture: "a" }]);
    await t.idle();
    expect(t.decoded).toEqual(group);
  });

  test("the same lines shown again read and draw nothing again", async () => {
    const t = await setup(4);
    const story: Line[] = [{ picture: "a" }, { picture: "b" }, { sounds: names(6, "stem"), picture: "c" }];
    await t.show(story);
    const { length: files } = t.decoded;
    const { length: drawings } = t.drawn;
    for (let i = 0; i < 4; i++) await t.show(story);
    expect(t.decoded).toHaveLength(files);
    expect(t.drawn).toHaveLength(drawings);
    expect([...t.live].sort()).toEqual(["a", "b"]);
  });

  test("the frames of a movement further on come after the sounds, are drawn once its line is next, and the line then shows with nothing to draw", async () => {
    const alone = await setup(100);
    await alone.show([{ picture: "a", talks: true }]);
    const { size: whole } = alone.live;
    expect(whole).toBeGreaterThan(4);
    const group = names(14, "stem").sort();
    const t = await setup(whole + 1 + group.length);
    const story: Line[] = [{ picture: "a", talks: true }, { picture: "b", talks: true }, {}, { sounds: group }];
    await t.show(story);
    await t.show(story);
    expect(t.held()).toEqual(group);
    expect(t.live.size).toBe(whole + 1);
    expect(t.live).toContain("b");
    await t.enter(story[0]!);
    expect(t.drawn).toHaveLength(whole + 1);
    await t.show(story.slice(1));
    const { length: ahead } = t.drawn;
    expect(ahead).toBe(whole * 2);
    expect(t.decoded).toEqual(group);
    await t.enter(story[1]!);
    expect(t.drawn).toHaveLength(ahead);
  });

  test("the frames of every movement ahead are drawn where there is room to spare", async () => {
    const t = await setup(100);
    await t.show([{ picture: "a", talks: true }]);
    const { size: whole } = t.live;
    await t.show([{ picture: "a", talks: true }, { picture: "b", talks: true }, { sounds: names(4, "stem") }]);
    expect(t.live.size).toBe(whole * 2);
    expect(t.held()).toHaveLength(4);
  });

  test("the pictures of the last list give their room back when the list ends", async () => {
    const t = await setup(4);
    const group = names(4, "stem");
    await t.show([{ picture: "a" }, { picture: "b" }, { sounds: group }]);
    expect(t.held()).toEqual(["stem1", "stem2"]);
    await t.show([{}, { sounds: group }]);
    expect([...t.live]).toEqual([]);
    expect(t.held()).toEqual(group);
  });
});
