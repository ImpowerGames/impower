import { LoadAssetsMessage } from "@impower/spark-engine/src/game/modules/assets/classes/messages/LoadAssetsMessage";
import { assetItemKey } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { WriteImageMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { AssetCache } from "../../../src/app/assets/AssetCache";
import AssetManager from "../../../src/app/managers/AssetManager";
import UIManager from "../../../src/app/managers/UIManager";
import {
  captureProperty,
  restoreProperty,
  type SavedProperty,
} from "../../ui/domGlobalsRegistry";

let savedCSS: SavedProperty | undefined;

beforeAll(() => {
  const g = globalThis as any;
  savedCSS = captureProperty(g, "CSS");
  g.CSS ??= {};
  g.CSS.escape ??= (value: string) => value;
});

afterAll(() => {
  restoreProperty(globalThis as Record<string, unknown>, "CSS", savedCSS);
});

class FakeImage {
  src = "";
  naturalWidth = 10;
  naturalHeight = 10;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

const makeApp = () => {
  const overlay = document.createElement("div");
  const cache = new AssetCache({ createImage: () => new FakeImage() });
  const app: any = {
    overlay,
    audio: { playingKeys: () => ["audio.theme"], decodeAudioBuffer: async () => null },
    assetCache: cache,
    emit: () => {},
  };
  const manager = new AssetManager(app);
  return { app, cache, manager, overlay };
};

describe("AssetManager derived pins", () => {
  it("pins every layer of a written image, the videos, and the playing audio", async () => {
    const { app, manager, overlay } = makeApp();
    await manager.onInit();
    const ui = new UIManager(app);
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    const content = document.createElement("div");
    content.className = "image";
    backdrop.appendChild(content);
    overlay.appendChild(backdrop);
    await ui.onReceiveRequest(
      WriteImageMessage.type.request({
        target: "backdrop",
        instructions: [
          {
            control: "show",
            content: {
              background:
                'url("/file:/shadow.png?v=1"), url("/file:/hero.png?v=1")',
              imageNames: "hero shadow",
              src: "/file:/hero.png?v=1",
              srcs: ["/file:/hero.png?v=1", "/file:/shadow.png?v=1"],
            },
          },
        ],
        instant: true,
      }),
    );
    expect(content.querySelector("span.instance[image='hero shadow']")).not.toBeNull();
    const video = document.createElement("video");
    video.className = "object";
    video.setAttribute("data-src", "/file:/intro.webm?v=1");
    video.setAttribute("src", "blob:page/1");
    overlay.appendChild(video);
    expect([...manager.derivedPins()].sort()).toEqual([
      "/file:/hero.png?v=1",
      "/file:/intro.webm?v=1",
      "/file:/shadow.png?v=1",
      "audio.theme",
    ]);
  });

  it("pins a displayed movie's file, so eviction leaves its object URL alone", async () => {
    const overlay = document.createElement("div");
    const revoked: string[] = [];
    let n = 0;
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(100), type: "video/webm" }),
      createObjectURL: () => `blob:page/${++n}`,
      revokeObjectURL: (url) => revoked.push(url),
    });
    cache.configure({ predictBytes: 150, loadBytes: 0 });
    const app: any = {
      overlay,
      audio: { playingKeys: () => [], decodeAudioBuffer: async () => null },
      assetCache: cache,
      emit: () => {},
    };
    const manager = new AssetManager(app);
    await manager.onInit();
    const wave = "/file:/wave.webm?v=1";
    await cache.request([{ kind: "video", src: wave }], 1, "beat:1");
    cache.release(["beat:1"], false);
    const ui = new UIManager(app);
    const portrait = document.createElement("div");
    portrait.className = "portrait";
    const content = document.createElement("div");
    content.className = "image";
    portrait.appendChild(content);
    overlay.appendChild(portrait);
    await ui.onReceiveRequest(
      WriteImageMessage.type.request({
        target: "portrait",
        instructions: [
          {
            control: "show",
            content: {
              background: "none",
              imageNames: "wave",
              srcs: [wave],
              video: {
                src: wave,
                loop: true,
                muted: false,
                mixer: "movie",
                mixerGain: 1,
                preview: true,
              },
            },
          },
        ],
        instant: true,
      }),
    );
    const video = content.querySelector("video.object");
    expect(video?.getAttribute("src")).toBe("blob:page/1");
    expect([...manager.derivedPins()]).toContain(wave);
    cache.prefetch([{ kind: "video", src: "/file:/a.webm?v=1" }], 2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    cache.prefetch([{ kind: "video", src: "/file:/b.webm?v=1" }], 2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.bytes).toBeGreaterThan(150);
    expect(cache.has("/file:/a.webm?v=1")).toBe(false);
    expect(revoked).toEqual(["blob:page/2"]);
    expect(cache.getVideoUrl(wave)).toBe("blob:page/1");
  });

  it("leaves what it last displayed pinned on dispose, stops reading its overlay, and leaves a successor's providers alone", async () => {
    const { manager, cache, overlay } = makeApp();
    await manager.onInit();
    const img = document.createElement("img");
    img.className = "object";
    img.setAttribute("src", "/file:/hero.png?v=1");
    overlay.appendChild(img);
    expect([...(cache as any)._derivedPins()]).toContain("/file:/hero.png?v=1");
    manager.onDispose();
    const late = document.createElement("img");
    late.className = "object";
    late.setAttribute("src", "/file:/late.png?v=1");
    overlay.appendChild(late);
    expect([...(cache as any)._derivedPins()].sort()).toEqual([
      "/file:/hero.png?v=1",
      "audio.theme",
    ]);
    expect((cache as any)._deps.decodeAudio).toBeUndefined();
    const next = makeApp();
    (next.app as any).assetCache = cache;
    const successor = new AssetManager(next.app);
    await successor.onInit();
    manager.onDispose();
    expect((cache as any)._derivedPins).not.toBeUndefined();
    expect([...(cache as any)._derivedPins()]).toEqual(["audio.theme"]);
  });

  it("pins resident fonts actively rendered in the overlay so eviction keeps them loaded (#3714)", async () => {
    const overlay = document.createElement("div");
    document.body.appendChild(overlay);
    const loadedFaces = new Set<any>();
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(100), type: "font/ttf" }),
      createFontFace: (family) => ({ family, load: async () => undefined }),
      fonts: loadedFaces,
    });
    cache.configure({ predictBytes: 150, loadBytes: 0 });
    const app: any = {
      overlay,
      audio: { playingKeys: () => [], decodeAudioBuffer: async () => null },
      assetCache: cache,
      emit: () => {},
    };
    const manager = new AssetManager(app);
    await manager.onInit();
    try {
      const usedFont = {
        kind: "font" as const,
        src: "/file:/chelsea.ttf?v=1",
        family: "chelsea_market",
      };
      const unusedFont = {
        kind: "font" as const,
        src: "/file:/unused.ttf?v=1",
        family: "unused_display",
      };
      await cache.request([usedFont], 1, "layout:dialogue");
      await cache.request([unusedFont], 1, "layout:other");
      cache.release(["layout:dialogue", "layout:other"], false);

      const speaker = document.createElement("div");
      speaker.className = "speakername";
      speaker.style.fontFamily = '"chelsea_market", sans-serif';
      speaker.textContent = "RAFFLES";
      overlay.appendChild(speaker);

      const usedKey = assetItemKey(usedFont);
      const unusedKey = assetItemKey(unusedFont);
      expect([...manager.derivedPins()]).toContain(usedKey);
      expect([...manager.derivedPins()]).not.toContain(unusedKey);

      cache.prefetch(
        [{ kind: "font", src: "/file:/extra1.ttf?v=1", family: "extra_one" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cache.prefetch(
        [{ kind: "font", src: "/file:/extra2.ttf?v=1", family: "extra_two" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(cache.isResident(usedKey)).toBe(true);
      expect([...loadedFaces].some((f) => f.family === "chelsea_market")).toBe(true);
      expect(cache.isResident(unusedKey)).toBe(false);
    } finally {
      manager.onDispose();
      overlay.remove();
    }
  });

  it("keeps a disposed app's rendered fonts loaded until its successor takes over the overlay (#3748)", async () => {
    const overlay = document.createElement("div");
    document.body.appendChild(overlay);
    const loadedFaces = new Set<any>();
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(100), type: "font/ttf" }),
      createFontFace: (family) => ({ family, load: async () => undefined }),
      fonts: loadedFaces,
    });
    cache.configure({ predictBytes: 150, loadBytes: 0 });
    const makeAppOn = () =>
      ({
        overlay,
        audio: { playingKeys: () => [], decodeAudioBuffer: async () => null },
        assetCache: cache,
        emit: () => {},
      }) as any;
    const playing = new AssetManager(makeAppOn());
    await playing.onInit();
    const font = {
      kind: "font" as const,
      src: "/file:/chelsea.ttf?v=1",
      family: "chelsea_market",
    };
    const key = assetItemKey(font);
    let successor: AssetManager | undefined;
    try {
      await playing.onReceiveRequest(
        LoadAssetsMessage.type.request({
          items: [font],
          priority: 1,
          pin: "layout:dialogue",
        }),
      );
      const speaker = document.createElement("div");
      speaker.className = "speakername";
      speaker.style.fontFamily = '"chelsea_market", sans-serif';
      speaker.textContent = "RAFFLES";
      overlay.appendChild(speaker);

      playing.onDispose();
      expect(cache.pinsOf(key)).toEqual([]);

      cache.prefetch(
        [{ kind: "font", src: "/file:/extra1.ttf?v=1", family: "extra_one" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cache.prefetch(
        [{ kind: "font", src: "/file:/extra2.ttf?v=1", family: "extra_two" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(cache.isResident(key)).toBe(true);
      expect([...loadedFaces].map((f) => f.family)).toContain("chelsea_market");

      successor = new AssetManager(makeAppOn());
      await successor.onInit();
      speaker.remove();
      cache.prefetch(
        [{ kind: "font", src: "/file:/extra3.ttf?v=1", family: "extra_three" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(cache.isResident(key)).toBe(false);
      expect([...loadedFaces].map((f) => f.family)).not.toContain("chelsea_market");
    } finally {
      successor?.onDispose();
      overlay.remove();
    }
  });

  it("lets a disposed app's rendered fonts go once its handed-off pins are released with no successor (#3748)", async () => {
    const overlay = document.createElement("div");
    document.body.appendChild(overlay);
    const loadedFaces = new Set<any>();
    const cache = new AssetCache({
      createImage: () => new FakeImage(),
      fetchBytes: async () => ({ bytes: new ArrayBuffer(100), type: "font/ttf" }),
      createFontFace: (family) => ({ family, load: async () => undefined }),
      fonts: loadedFaces,
    });
    cache.configure({ predictBytes: 150, loadBytes: 0 });
    const playing = new AssetManager({
      overlay,
      audio: { playingKeys: () => ["audio.theme"], decodeAudioBuffer: async () => null },
      assetCache: cache,
      emit: () => {},
    } as any);
    await playing.onInit();
    const font = {
      kind: "font" as const,
      src: "/file:/chelsea.ttf?v=1",
      family: "chelsea_market",
    };
    const key = assetItemKey(font);
    try {
      await playing.onReceiveRequest(
        LoadAssetsMessage.type.request({
          items: [font],
          priority: 1,
          pin: "layout:dialogue",
        }),
      );
      const speaker = document.createElement("div");
      speaker.className = "speakername";
      speaker.style.fontFamily = '"chelsea_market", sans-serif';
      speaker.textContent = "RAFFLES";
      overlay.appendChild(speaker);

      playing.onDispose();
      cache.releaseHandedOffPins();
      cache.prefetch(
        [{ kind: "font", src: "/file:/extra1.ttf?v=1", family: "extra_one" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cache.prefetch(
        [{ kind: "font", src: "/file:/extra2.ttf?v=1", family: "extra_two" }],
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(cache.isResident(key)).toBe(false);
      expect([...loadedFaces].map((f) => f.family)).not.toContain("chelsea_market");
    } finally {
      overlay.remove();
    }
  });

  describe("reading the fonts on screen (#5161)", () => {
    const MIB = 1024 * 1024;
    const FONT_BYTES = MIB;
    const PICTURE_BYTES = 1000 * 1000 * 4;
    const shownFont = { kind: "font" as const, src: "/file:/chelsea.ttf?v=1", family: "chelsea_market" };
    const unseenFont = { kind: "font" as const, src: "/file:/other.ttf?v=1", family: "other" };
    const picture = (name: string) => ({ kind: "image" as const, src: `/file:/${name}.png?v=1` });

    const onScreen = async (predictBytes: number) => {
      const overlay = document.createElement("div");
      document.body.appendChild(overlay);
      for (const family of ["serif", "chelsea_market", "serif", "serif"]) {
        const line = document.createElement("div");
        line.style.fontFamily = family;
        overlay.appendChild(line);
      }
      const cache = new AssetCache(
        {
          createImage: () => {
            const image = new FakeImage();
            image.naturalWidth = 1000;
            image.naturalHeight = 1000;
            Object.defineProperty(image, "src", { set: () => queueMicrotask(() => image.onload?.()) });
            return image;
          },
          fetchBytes: async () => ({ bytes: new ArrayBuffer(FONT_BYTES), type: "font/ttf" }),
          createFontFace: (family) => ({ family, load: async () => undefined }),
          fonts: new Set<any>(),
        },
        { predictBytes },
      );
      const manager = new AssetManager({
        overlay,
        audio: { playingKeys: () => [], decodeAudioBuffer: async () => null },
        assetCache: cache,
        emit: () => {},
      } as any);
      await manager.onInit();
      const read = vi.spyOn(window, "getComputedStyle");
      onTestFinished(() => {
        read.mockRestore();
        manager.onDispose();
        overlay.remove();
      });
      return { cache, manager, read };
    };

    it("stops once the font in question is found, and reads nothing when none is", async () => {
      const { cache, manager, read } = await onScreen(0);
      await cache.request([shownFont, unseenFont], 1, "layout:dialogue");
      expect([...manager.derivedPins(new Set([picture("hero").src]))]).toEqual([]);
      expect(read).not.toHaveBeenCalled();
      expect([...manager.derivedPins(new Set([assetItemKey(shownFont)]))]).toEqual([assetItemKey(shownFont)]);
      expect(read).toHaveBeenCalledTimes(3);
    });

    it("measures the room for drawings without it while only pictures could be dropped", async () => {
      const { cache, read } = await onScreen(100 * MIB);
      await cache.request([shownFont], 1, "layout:dialogue");
      cache.predict([picture("near"), picture("far")], 2, true, [1, 3]);
      await vi.waitFor(() => expect(cache.stats().resident).toBe(3));
      read.mockClear();
      expect(cache.drawingRoom(2)).toBe(100 * MIB - PICTURE_BYTES);
      expect(cache.drawingRoom(3)).toBe(100 * MIB - 2 * PICTURE_BYTES);
      expect(read).not.toHaveBeenCalled();
    });

    it("keeps a font on screen out of what the drawings could take the room of", async () => {
      const { cache, read } = await onScreen(100 * MIB);
      cache.predict([picture("near"), shownFont, unseenFont], 2, true, [1, 2, 2]);
      await vi.waitFor(() => expect(cache.stats().resident).toBe(3));
      read.mockClear();
      expect(cache.drawingRoom(2)).toBe(100 * MIB - PICTURE_BYTES - FONT_BYTES);
      expect(read).toHaveBeenCalled();
    });

    it("drops pictures for room without it while only pictures could be dropped", async () => {
      const { cache, read } = await onScreen(1.5 * PICTURE_BYTES);
      await cache.request([shownFont], 1, "layout:dialogue");
      read.mockClear();
      cache.prefetch([picture("first")], 2);
      await vi.waitFor(() => expect(cache.isResident(picture("first").src)).toBe(true));
      cache.prefetch([picture("second")], 2);
      await vi.waitFor(() => expect(cache.has(picture("first").src)).toBe(false));
      expect(read).not.toHaveBeenCalled();
      expect(cache.isResident(assetItemKey(shownFont))).toBe(true);
    });

    it("plans which predicted files have room without it while only pictures could be dropped", async () => {
      const { cache, read } = await onScreen(1.5 * PICTURE_BYTES);
      await cache.request([shownFont], 1, "layout:dialogue");
      cache.predict([picture("near"), picture("far")], 2, true, [1, 3]);
      await vi.waitFor(() => expect(cache.isResident(picture("near").src)).toBe(true));
      read.mockClear();
      cache.predict([picture("near"), picture("far"), picture("farther")], 2, true, [1, 3, 4]);
      await vi.waitFor(() => expect(cache.has(picture("farther").src)).toBe(false));
      expect(read).not.toHaveBeenCalled();
    });
  });
});
