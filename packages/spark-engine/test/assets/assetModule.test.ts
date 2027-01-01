import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { Game } from "../../src/game/core/classes/Game";
import { type Instructions } from "../../src/game/core/types/Instructions";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import {
  createHarness,
  flushMicrotasks,
  MAIN_URI,
} from "../ui/harness/uiTestHarness";
import { globalOf } from "@impower/sparkdown/test/vmReads";

const asset = (type: string, name: string, ext: string): File => ({
  uri: `inmemory:///${name}.${ext}`,
  type,
  name,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});

const ASSETS: File[] = [
  asset("image", "room", "png"),
  asset("image", "room2", "png"),
  asset("image", "room3", "png"),
  asset("image", "bunny", "png"),
  asset("image", "hat", "png"),
  asset("audio", "theme", "mp3"),
  asset("font", "Fancy", "ttf"),
  asset("video", "intro", "webm"),
];

const STORY = `scene A
  [[show backdrop room]]
  ((play music theme))
  Line one.
  [[show portrait bunny]]
  Line two.
  [[show portrait hat]]
  -> B
end

scene B
  [[show backdrop room2]]
  Line three.
  done
end

scene C
  [[show backdrop room3]]
  Line four.
  done
end
`;

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const byMethod = (messages: any[], method: string) =>
  messages.filter((m) => m?.method === method);

const itemKeys = (msg: any): string[] =>
  (msg?.params?.items ?? []).map((item: any) =>
    item.kind === "audio" ? item.params.key : item.src,
  );

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
};

const loadingTable = (game: any): Record<string, unknown> => {
  const { loading } = globalOf(game.vm, "game") as { loading?: Record<string, unknown> };
  return { ...loading };
};

describe("AssetModule", () => {
  it("configures the page's cache at connect from `config.assets`", async () => {
    const h = createHarness(STORY, 0, { assets: ASSETS });
    await h.ready;
    const configure = byMethod(h.messages, "assets/configure");
    expect(configure).toHaveLength(1);
    expect(configure[0].params).toEqual({
      predictBytes: 300 * 1024 * 1024,
      loadBytes: 0,
      trimLayers: true,
      beatTimeout: 8,
    });

    const small = createHarness(
      `override config.assets {\n  predict_cache_size = 1\n  load_cache_size = 2\n  trim_layers = false\n}\n\n${STORY}`,
      0,
      { assets: ASSETS },
    );
    await small.ready;
    expect(byMethod(small.messages, "assets/configure")[0].params).toEqual({
      predictBytes: 1024 * 1024,
      loadBytes: 2 * 1024 * 1024,
      trimLayers: false,
      beatTimeout: 8,
    });
    expect((small.game as any).program?.context?.config?.assets?.trim_layers).toBe(false);
    expect((h.game as any).program?.context?.config?.assets?.trim_layers).toBe(true);
  });

  it("prefetches a scene's visuals, and only its visuals, when previewing it", async () => {
    const h = createHarness(STORY, 1, { assets: ASSETS });
    await h.ready;
    h.reset();
    h.game.observeScene(h.game.locator.addressAt(MAIN_URI, 1));
    const prefetches = byMethod(h.messages, "assets/prefetch");
    expect(prefetches.length).toBeGreaterThan(0);
    expect(prefetches[0].params.priority).toBe(1);
    const keys = prefetches.flatMap((m) => itemKeys(m));
    expect(keys).toContain("/file:/proj/room.png?v=1");
    expect(keys).toContain("/file:/proj/bunny.png?v=1");
    expect(keys).toContain("/file:/proj/hat.png?v=1");
    expect(keys).toContain("/file:/proj/room2.png?v=1");
    expect(keys.some((k) => k.startsWith("audio."))).toBe(false);
  });

  it("predicts a bounded window of beats that show text ahead in play, spilling into the next scene", async () => {
    const h = createHarness(
      `override config.assets {\n  predict_distance = 3\n}\n\n${STORY}`,
      0,
      { assets: ASSETS, beforeConnect: playing },
    );
    await h.ready;
    h.reset();
    const beats = h.game.program.sceneAssets!["A"]!.beats;
    expect(beats.map((b) => Boolean(b.text))).toEqual([false, false, true, false, true, false]);
    h.game.observeScene(beats[0]!.address);
    let prefetches = byMethod(h.messages, "assets/prefetch");
    expect(prefetches.map((m) => m.params.priority)).toEqual([1, 2, 3]);
    expect(itemKeys(prefetches[0])).toEqual([
      "/file:/proj/room.png?v=1",
      "audio.theme",
    ]);
    expect(itemKeys(prefetches[1])).toEqual([
      "/file:/proj/bunny.png?v=1",
      "/file:/proj/hat.png?v=1",
    ]);
    expect(itemKeys(prefetches[2])).toEqual(["/file:/proj/room2.png?v=1"]);
    expect(prefetches.map((m) => m.params.lines)).toEqual([[1, 1], [2, 3], [3]]);
    expect(prefetches.map((m) => m.params.more)).toEqual([true, true, undefined]);
    h.reset();
    const bunny = beats.find((b) => b.image?.includes("bunny"))!;
    (h.game.module.assets as any).predictFrom("A", bunny.address, true);
    prefetches = byMethod(h.messages, "assets/prefetch");
    expect(prefetches.map((m) => m.params.priority)).toEqual([1, 2, 3]);
    expect(itemKeys(prefetches[0])).toEqual(["/file:/proj/bunny.png?v=1"]);
    expect(itemKeys(prefetches[1])).toEqual(["/file:/proj/hat.png?v=1"]);
    expect(itemKeys(prefetches[2])).toEqual(["/file:/proj/room2.png?v=1"]);
  });

  it("makes a line wait for its images, then releases the line's pin", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
    });
    await h.ready;
    h.reset();
    const instructions: Instructions = {
      text: { dialogue: [{ control: "show", text: "Hello" }] },
      image: { portrait: [{ control: "show", assets: ["bunny"] }] },
      end: 0,
    };
    const coordinator = new Coordinator(h.game, instructions);
    await flushMicrotasks();
    const load = byMethod(h.messages, "assets/load");
    expect(load).toHaveLength(1);
    expect(load[0].params.priority).toBe(0);
    expect(load[0].params.pin).toMatch(/^beat:\d+$/);
    expect(itemKeys(load[0])).toEqual(["/file:/proj/bunny.png?v=1"]);
    coordinator.onUpdate(tick());
    expect(byMethod(h.messages, "ui/write-image")).toHaveLength(0);
    expect(byMethod(h.messages, "ui/write-text")).toHaveLength(0);
    h.releaseAssets();
    await flushMicrotasks();
    coordinator.onUpdate(tick());
    expect(byMethod(h.messages, "ui/write-image").length).toBeGreaterThan(0);
    expect(byMethod(h.messages, "ui/write-text").length).toBeGreaterThan(0);
    const release = byMethod(h.messages, "assets/release");
    expect(release.at(-1)?.params).toEqual({
      pins: [load[0].params.pin],
      drop: false,
    });
  });

  it("makes a cutscene wait for its video in play, and starts it once resident", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
    });
    await h.ready;
    h.reset();
    const coordinator = new Coordinator(h.game, {
      cutscene: [{ name: "intro" }],
      end: 0,
    });
    await flushMicrotasks();
    const load = byMethod(h.messages, "assets/load");
    expect(load).toHaveLength(1);
    expect(load[0].params.priority).toBe(0);
    expect(load[0].params.pin).toMatch(/^beat:\d+$/);
    expect(load[0].params.items).toEqual([
      { kind: "video", src: "/file:/proj/intro.webm?v=1" },
    ]);
    coordinator.onUpdate(tick());
    expect(byMethod(h.messages, "ui/play-cutscene")).toHaveLength(0);
    h.releaseAssets();
    await flushMicrotasks();
    coordinator.onUpdate(tick());
    expect(byMethod(h.messages, "ui/play-cutscene")).toHaveLength(1);
  });

  it("leaves a cutscene's video out of a preview's beat gate", async () => {
    const h = createHarness(STORY, 0, { assets: ASSETS });
    await h.ready;
    h.reset();
    const beat: Instructions = { cutscene: [{ name: "intro" }], end: 0 };
    expect(h.game.context.system.previewing).toBeTruthy();
    expect(h.game.module.assets.prepareBeat(beat)).toBeNull();
    expect(h.game.module.assets.gatePreviewBeat(beat)).toBeNull();
    expect(byMethod(h.messages, "assets/load")).toHaveLength(0);
  });

  it("displays anyway, with a warning, when the page never answers", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
    });
    await h.ready;
    h.reset();
    const warnings: string[] = [];
    const realWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.join(" "));
    try {
      const coordinator = new Coordinator(h.game, {
        image: { portrait: [{ control: "show", assets: ["bunny"] }] },
        end: 0,
      });
      await flushMicrotasks();
      coordinator.onUpdate(tick());
      expect(byMethod(h.messages, "ui/write-image")).toHaveLength(0);
      h.flushTimers();
      await flushMicrotasks();
      coordinator.onUpdate(tick());
      expect(byMethod(h.messages, "ui/write-image").length).toBeGreaterThan(0);
      expect(warnings.some((w) => w.includes("timed out"))).toBe(true);
    } finally {
      console.warn = realWarn;
    }
  });

  it("runs a load beat behind the loading layout and advances when done", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
      autoOpenAll: false,
    });
    await h.ready;
    h.reset();
    const ui: any = h.game.module.ui;
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    const coordinator = new Coordinator(h.game, {
      load: [{ name: "B" }],
      end: 0,
    });
    await flushMicrotasks();
    const load = byMethod(h.messages, "assets/load");
    expect(load).toHaveLength(1);
    expect(load[0].params).toMatchObject({ priority: 1, pin: "load:B" });
    expect(itemKeys(load[0])).toEqual(["/file:/proj/room2.png?v=1"]);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    coordinator.onUpdate(tick());
    expect(coordinator.shouldContinue()).toBe(0);
    expect(loadingTable(h.game)).toMatchObject({ active: true, name: "B" });
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "assets/progress",
      params: { pin: "load:B", loaded: 1, failed: 0, total: 2 },
    } as any);
    await flushMicrotasks();
    expect(loadingTable(h.game)).toMatchObject({
      loaded: 1,
      total: 2,
      progress: 0.5,
      percent: 50,
    });
    const scaleWrites = h
      .snapshotFiltered("ui/update")
      .filter((m: any) => m.params?.style?.["transform"] === "scaleX(0.5)");
    expect(scaleWrites.length).toBe(1);
    h.releaseAssets();
    await flushMicrotasks(20);
    coordinator.onUpdate(tick());
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    expect(coordinator.shouldContinue()).toBe(0);
    h.flushTimers();
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    coordinator.onUpdate(tick());
    expect(coordinator.shouldContinue()).toBe(0);
    coordinator.onUpdate(tick(BEAT_LEAD_MS));
    expect(coordinator.shouldContinue()).toBe(1);
  });

  it("drops a scene's loaded set when a plain divert leaves it, but not while it is on the stack", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
    });
    await h.ready;
    h.reset();
    const assets = h.game.module.assets;
    assets.runLoad([{ name: "A" }]);
    await flushMicrotasks(20);
    h.flushTimers();
    await flushMicrotasks(20);
    expect(byMethod(h.messages, "assets/load")[0]?.params.pin).toBe("load:A");
    h.reset();
    assets.onEnterScene("B", "A", ["A"]);
    expect(byMethod(h.messages, "assets/release")).toHaveLength(0);
    assets.onEnterScene("A", "B", []);
    expect(byMethod(h.messages, "assets/release")).toHaveLength(0);
    assets.onEnterScene("C", "A", []);
    const release = byMethod(h.messages, "assets/release");
    expect(release).toHaveLength(1);
    expect(release[0].params).toEqual({ pins: ["load:A"], drop: true });
  });

  it("only prefetches a load's visuals in preview, with no layout and no wait", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      autoOpenAll: false,
    });
    await h.ready;
    h.reset();
    const id = h.game.module.assets.runLoad([{ name: "B" }]);
    expect(h.game.module.assets.isReady(id)).toBe(true);
    expect(byMethod(h.messages, "assets/load")).toHaveLength(0);
    h.game.module.assets.onBeatDisplayed();
    const prefetch = byMethod(h.messages, "assets/prefetch");
    expect(prefetch.map((m) => m.params.replace)).toEqual([true]);
    expect(itemKeys(prefetch[0])).toEqual(["/file:/proj/room2.png?v=1"]);
    expect((h.game.module.ui as any)._mountedLayouts.has("loading")).toBe(false);
  });

  it("mounts a layout only once its fonts are resident, and releases them when it closes", async () => {
    const source = `define style.hud {
  font_family = "Fancy"
}

layout hud {
  text "Score"
}

scene A
  Hello.
  [[open hud]]
  [[close hud]]
end
`;
    const h = createHarness(source, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
      autoOpenAll: false,
    });
    await h.ready;
    h.reset();
    const ui: any = h.game.module.ui;
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("main")).toEqual([]);
    const opening = ui.openLayout("hud");
    await flushMicrotasks();
    const load = byMethod(h.messages, "assets/load");
    expect(load).toHaveLength(1);
    expect(load[0].params.pin).toBe("layout:hud");
    expect(load[0].params.items[0]).toMatchObject({
      kind: "font",
      family: "Fancy",
      src: "/file:/proj/Fancy.ttf?v=1",
    });
    expect(ui._mountedLayouts.has("hud")).toBe(false);
    h.releaseAssets();
    await opening;
    expect(ui._mountedLayouts.has("hud")).toBe(true);
    h.reset();
    await ui.closeLayout("hud", undefined, true);
    expect(byMethod(h.messages, "assets/release")[0]?.params).toEqual({
      pins: ["layout:hud"],
      drop: false,
    });
  });

  it("loads the font a style names inside a font list with a fallback (#2235)", async () => {
    const source = `define style.hud {
  font_family = "Fancy, serif"
}

define style.deck {
  font_family = "'Fancy' , sans-serif"
}

define style.medal {
  font_family = "serif, Fancy"
}

define style.menu {
  animation_name = "Fancy, none"
}

layout hud {
  text "Score"
}

layout deck {
  text "Cards"
}

layout medal {
  text "Rank"
}

layout menu {
  text "Menu"
}

layout banner {
  text "Banner" #font_family="Fancy, serif"
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("deck")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("medal")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("banner")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("menu")).toEqual([]);
  });

  it("collects a font styled on a layout that holds an element of its own name", async () => {
    const source = `override style.title {
  font_family = "Fancy"
}

define style.hud {
  font_family = "Fancy"
}

replace layout title {
  content {
    text "My Game"
  }
}

layout hud {
  readout {
    text "Score"
  }
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("title")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual(["Fancy"]);
  });

  it("collects no font from a script's style for the box that holds every layout, which styles nothing", async () => {
    const source = `override style.layouts {
  font_family = "Fancy"
}

layout hud {
  text "Score"
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual([]);
  });

  it("ignores a non-font property whose value equals a font name or family (#2370)", async () => {
    const source = `define font.Plain {
  src = "Plain.ttf"
  font_family = "Plain Display"
}

define style.hud {
  animation_name = "Fancy"
}

define style.deck {
  content = "Plain Display"
}

define style.tile {
  font_family = "Plain Display"
}

layout hud {
  text "Score"
}

layout deck {
  text "Cards"
}

layout tile {
  text "Card"
}

layout banner {
  text "Banner" #animation_name="Fancy"
}

layout plaque {
  text "Plaque" #font_family="Fancy"
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: [...ASSETS, asset("font", "Plain", "ttf")],
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual([]);
    expect(h.game.module.ui.getFontNamesForLayout("deck")).toEqual([]);
    expect(h.game.module.ui.getFontNamesForLayout("banner")).toEqual([]);
    expect(h.game.module.ui.getFontNamesForLayout("tile")).toEqual(["Plain"]);
    expect(h.game.module.ui.getFontNamesForLayout("plaque")).toEqual(["Fancy"]);
  });

  it("loads a font by its declared family inside a font list, including a quoted family holding a comma (#2235)", async () => {
    const source = `define font.Fancy {
  src = "Fancy.ttf"
  font_family = "1st my.font~x"
}

define font.Plain {
  src = "Plain.ttf"
  font_family = "Plain, Display"
}

define style.hud {
  font_family = "1st my.font~x, serif"
}

define style.deck {
  font_family = "'Plain, Display', serif"
}

define style.tile {
  font_family = "'O\\\\'Connor', serif"
}

define font.OConnor {
  src = "OConnor.ttf"
  font_family = "O'Connor"
}

layout tile {
  text "Card"
}

define style.plaque {
  font_family = "O\\\\'Connor, serif"
}

layout plaque {
  text "Plaque"
}

layout hud {
  text "Score"
}

layout deck {
  text "Cards"
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: [...ASSETS, asset("font", "Plain", "ttf"), asset("font", "OConnor", "ttf")],
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("hud")).toEqual(["Fancy"]);
    expect(h.game.module.ui.getFontNamesForLayout("deck")).toEqual(["Plain"]);
    expect((h.game.context as any).style?.tile?.font_family).toBe("'O\\'Connor', serif");
    expect(h.game.module.ui.getFontNamesForLayout("tile")).toEqual(["OConnor"]);
    expect((h.game.context as any).style?.plaque?.font_family).toBe("O\\'Connor, serif");
    expect(h.game.module.ui.getFontNamesForLayout("plaque")).toEqual(["OConnor"]);
    const items = h.game.module.assets.resolveFontItems(["hud", "deck"]) as { family?: string }[];
    expect(items.map((item) => item.family).sort()).toEqual(["1st my.font~x", "Plain, Display"]);
  });

  it("loads a family's @ style files with the family a style names (#2202)", async () => {
    const source = `define style.hud {
  font_family = "Plain"
}

layout hud {
  text "Score"
}

scene A
  Hello.
end
`;
    const h = createHarness(source, 0, {
      assets: [...ASSETS, asset("font", "Plain", "ttf"), asset("font", "Plain@bold", "ttf"), asset("font", "Plain@italic", "ttf")],
      beforeConnect: playing,
      autoOpenAll: false,
    });
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("hud").sort()).toEqual(["Plain", "Plain@bold", "Plain@italic"]);
    const items = h.game.module.assets.resolveFontItems(["hud"]) as { family?: string; weight?: string; style?: string }[];
    expect(items.map((item) => [item.family, item.weight, item.style]).sort()).toEqual([
      ["Plain", "700", "normal"],
      ["Plain", "normal", "italic"],
      ["Plain", "normal", "normal"],
    ]);
  });

  it("holds a restore until the checkpoint's images are resident", async () => {
    const recorder = createHarness(STORY, 0, { assets: ASSETS });
    await recorder.ready;
    await recorder.display(
      { image: { backdrop: [{ control: "show", assets: ["room"] }] }, end: 0 },
      true,
    );
    const checkpoint = recorder.game.save();

    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      loadCheckpoint: checkpoint,
      holdAssets: true,
    });
    await flushMicrotasks(20);
    const load = byMethod(h.messages, "assets/load");
    expect(load).toHaveLength(1);
    expect(load[0].params.pin).toBe("restore");
    expect(itemKeys(load[0])).toEqual(["/file:/proj/room.png?v=1"]);
    const roomWrites = () =>
      byMethod(h.messages, "ui/write-image").filter((m) =>
        JSON.stringify(m.params).includes("room.png"),
      );
    expect(roomWrites()).toHaveLength(0);
    h.releaseAssets();
    await h.ready;
    expect(roomWrites().length).toBeGreaterThan(0);
    expect(byMethod(h.messages, "assets/release").at(-1)?.params).toEqual({
      pins: ["restore"],
      drop: false,
    });
  });

  it("unpins everything without dropping it when the game is destroyed", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      beforeConnect: playing,
    });
    await h.ready;
    h.game.module.assets.runLoad([{ name: "A" }]);
    await flushMicrotasks(20);
    h.flushTimers();
    await flushMicrotasks(20);
    h.reset();
    h.game.destroy();
    const release = byMethod(h.messages, "assets/release");
    expect(release).toHaveLength(1);
    expect(release[0].params.drop).toBe(false);
    expect(release[0].params.pins).toContain("load:A");
  });

  it("emits nothing while a route is being simulated", async () => {
    const h = createHarness(STORY, 0, { assets: ASSETS, connect: false });
    h.game.context.system.simulating = "A";
    h.game.observeScene(h.game.locator.addressAt(MAIN_URI, 1));
    expect(h.game.module.assets.prepareBeat({ image: { portrait: [{ control: "show", assets: ["bunny"] }] }, end: 0 })).toBeNull();
    const id = h.game.module.assets.runLoad([{ name: "B" }]);
    expect(h.game.module.assets.isReady(id)).toBe(true);
    expect(h.messages.filter((m) => m?.method?.startsWith("assets/"))).toHaveLength(0);
  });
});
