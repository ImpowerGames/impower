import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it, vi } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";
import { partsOf } from "../harness/markedParts";

const ASSETS: File[] = [
  { uri: "inmemory:///room.png", type: "image", name: "room", ext: "png", src: "/file:/proj/room.png?v=1" },
  { uri: "inmemory:///room2.png", type: "image", name: "room2", ext: "png", src: "/file:/proj/room2.png?v=1" },
  { uri: "inmemory:///fancy.ttf", type: "font", name: "Fancy", ext: "ttf", src: "/file:/proj/fancy.ttf?v=1" },
];

const byMethod = (messages: any[], method: string) =>
  messages.filter((m) => m?.method === method);
const itemKeys = (m: any): string[] =>
  (m?.params?.items ?? []).map((i: any) => i.src ?? i.params?.key);
const playing = (game: any) => {
  game.context.system.previewing = undefined;
};
const tick = (deltaMS = 16) => ({ deltaMS }) as any;

describe("AssetModule, after review", () => {
  it("shows the loading layout for a load with nothing left to fetch", async () => {
    const h = createHarness(
      `override config.assets {\n  loading_min = 1\n}\n\nscene A\n  Hi.\n  -> load B\nend\n\nscene B\n  Nothing to load here.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing },
    );
    await h.ready;
    const ui: any = h.game.module.ui;
    const coordinator = new Coordinator(h.game, { load: [{ name: "B" }], end: 0 });
    await flushMicrotasks(20);
    expect(byMethod(h.messages, "assets/load")).toHaveLength(0);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    coordinator.onUpdate(tick());
    expect(coordinator.shouldContinue()).toBe(0);
    expect(h.timerDelays()).toContain(1000);
    h.flushTimers();
    await flushMicrotasks(20);
    coordinator.onUpdate(tick());
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    expect(coordinator.shouldContinue()).toBe(0);
    coordinator.onUpdate(tick(BEAT_LEAD_MS));
    expect(coordinator.shouldContinue()).toBe(1);
  });

  it("keeps a beat's pin until the beat is written, then releases it", async () => {
    const h = createHarness(`scene A\n  [[show backdrop room]]\n  Hi.\nend\n`, 0, {
      assets: ASSETS,
      beforeConnect: playing,
    });
    await h.ready;
    h.reset();
    const assets: any = h.game.module.assets;
    const id = assets.prepareBeat({ image: { backdrop: [{ control: "show", assets: ["room"] }] }, end: 0 });
    await flushMicrotasks();
    expect(assets.isReady(id)).toBe(true);
    assets.trigger(id);
    expect(byMethod(h.messages, "assets/release")).toHaveLength(0);
    assets.onBeatDisplayed();
    expect(byMethod(h.messages, "assets/release").map((m) => m.params)).toEqual([
      { pins: [`beat:${id}`], drop: false },
    ]);
  });

  it("arms the configured timeout, and none when it is 0", async () => {
    const three = createHarness(
      `override config.assets {\n  beat_timeout = 3\n}\n\nscene A\n  Hi.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing, holdAssets: true },
    );
    await three.ready;
    (three.game.module.assets as any).prepareBeat({
      image: { backdrop: [{ control: "show", assets: ["room"] }] },
      end: 0,
    });
    expect(three.timerDelays()).toContain(3000);

    const none = createHarness(
      `override config.assets {\n  beat_timeout = 0\n}\n\nscene A\n  Hi.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing, holdAssets: true },
    );
    await none.ready;
    none.reset();
    (none.game.module.assets as any).prepareBeat({
      image: { backdrop: [{ control: "show", assets: ["room"] }] },
      end: 0,
    });
    expect(none.timerDelays()).toEqual([]);
  });

  it("tells the page to give up on what each gate waited out, at the limit the gate is set to", async () => {
    const h = createHarness(
      `override config.assets {\n  beat_timeout = 3\n}\n\ndefine style.hud {\n  font_family = "Fancy"\n}\n\nlayout hud {\n  text "Score"\n}\n\nscene A\n  Hi.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing, holdAssets: true, autoOpenAll: false },
    );
    await h.ready;
    const assets: any = h.game.module.assets;
    const instructions = { image: { backdrop: [{ control: "show", assets: ["room"] }] }, end: 0 };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const waitedOut = async (gate: () => unknown) => {
      h.reset();
      gate();
      const limits = h.timerDelays();
      h.flushTimers();
      await flushMicrotasks();
      return [limits, byMethod(h.messages, "assets/giveUp").map((m) => m.params.pin)];
    };
    try {
      expect(await waitedOut(() => assets.prepareBeat(instructions))).toEqual([[3000], [expect.stringMatching(/^beat:/)]]);
      expect(await waitedOut(() => assets.prepareLayout("hud"))).toEqual([[3000], ["layout:hud"]]);
      expect(await waitedOut(() => assets._pins.gateRestore(["room"]))).toEqual([[3000], ["restore"]]);
      expect(await waitedOut(() => assets.gatePreviewBeat(instructions))).toEqual([[3000], ["preview:1"]]);
      const answered = assets.gatePreviewBeat(instructions).settled;
      h.reset();
      h.releaseAssets();
      await answered;
      h.flushTimers();
      expect(byMethod(h.messages, "assets/giveUp")).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it("neither warns nor touches the page after the game is destroyed", async () => {
    const h = createHarness(`scene A\n  Hi.\nend\n`, 0, {
      assets: ASSETS,
      beforeConnect: playing,
      holdAssets: true,
    });
    await h.ready;
    const assets: any = h.game.module.assets;
    const id = assets.prepareBeat({ image: { backdrop: [{ control: "show", assets: ["room"] }] }, end: 0 });
    expect(id).not.toBeNull();
    h.reset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      h.game.destroy();
      const releases = byMethod(h.messages, "assets/release").map((m) => m.params.pins).flat();
      expect(releases).toContain(`beat:${id}`);
      h.flushTimers();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("notices a name the interpreter parses at runtime before the line's gate", async () => {
    const h = createHarness(`scene A\n  Hi.\nend\n`, 0, { assets: ASSETS, beforeConnect: playing });
    await h.ready;
    h.reset();
    h.game.module.interpreter.parse(partsOf("[[show backdrop room2]] Hello"), "main", {} as any);
    const prefetch = byMethod(h.messages, "assets/prefetch");
    expect(prefetch).toHaveLength(1);
    expect(itemKeys(prefetch[0])).toEqual(["/file:/proj/room2.png?v=1"]);
  });

  it("keeps a caller's loaded set pinned through a real tunnel, and drops it on a real divert", async () => {
    const h = createHarness(
      `scene Start\n  -> load A\nend\n\nscene A\n  [[show backdrop room]]\n  In A.\n  -> load B ->\n  Back in A.\n  -> load C\nend\n\nscene B\n  [[show backdrop room2]]\n  In B.\n  ->->\nend\n\nscene C\n  [[show backdrop room]]\n  In C.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing },
    );
    await h.ready;
    h.jumpToFlow("Start");
    h.reset();
    const assets: any = h.game.module.assets;
    const releasesSoFar = () =>
      byMethod(h.messages, "assets/release")
        .filter((m) => m.params.drop)
        .map((m) => m.params.pins)
        .flat();
    const stepUntil = (text: string) => {
      for (let i = 0; i < 12; i++) {
        const beat = h.nextBeat();
        const previous = h.game.vm.standing().previous as number;
        h.game.observeScene(previous >= 0 ? previous : undefined);
        if (beat?.load) {
          assets.runLoad(beat.load);
        }
        const line = Object.values(beat?.text ?? {})
          .flat()
          .map((t: any) => t.text)
          .join("");
        if (line.includes(text)) {
          return;
        }
      }
      throw new Error(`never reached "${text}"`);
    };
    stepUntil("In B.");
    expect(h.game.sceneTracker.current).toBe("B");
    expect(releasesSoFar()).toEqual([]);
    stepUntil("Back in A.");
    expect(releasesSoFar()).toEqual(["load:B"]);
    stepUntil("In C.");
    expect(releasesSoFar()).toEqual(["load:B", "load:A"]);
  });

  it("emits nothing while the game simulates, on every path", async () => {
    const h = createHarness(`scene A\n  [[show backdrop room]]\n  Hi.\nend\n`, 0, {
      assets: ASSETS,
      beforeConnect: playing,
    });
    await h.ready;
    h.reset();
    const emitted: string[] = [];
    const emit = vi
      .spyOn(h.game.connection, "emit")
      .mockImplementation(((msg: any) => {
        emitted.push(msg?.method);
        return Promise.resolve(undefined);
      }) as any);
    try {
      h.game.context.system.simulating = "A";
      const assets: any = h.game.module.assets;
      expect(assets.prepareBeat({ image: { backdrop: [{ control: "show", assets: ["room"] }] }, end: 0 })).toBeNull();
      assets.notice("image", ["room"]);
      assets.onEnterScene("A", null, []);
      assets.onBeatDisplayed();
      expect(assets.prepareLayout("main")).toBeUndefined();
      expect(emitted.filter((m) => m?.startsWith("assets/"))).toEqual([]);
    } finally {
      emit.mockRestore();
    }
  });

  it("finds a layout's fonts through child classes, component bodies, and inline props", async () => {
    const h = createHarness(
      [
        `define style.hud {
  (>> score_text) {\n  font_family = "Fancy"\n}
}`,
        `override style.card {\n  font_family = "Fancy"\n}`,
        `replace component card {\n  card_title "Hi"\n}`,
        `layout hud {\n  score_text {\n    text "Score"\n  }\n}`,
        `layout deck {\n  card()\n}`,
        `layout medal {\n  text "Badge" #font_family="Fancy"\n}`,
        `scene A\n  Hi.\nend`,
      ].join("\n\n") + "\n",
      0,
      { assets: ASSETS, autoOpenAll: false },
    );
    await h.ready;
    const ui = h.game.module.ui;
    expect(ui.getFontNamesForLayout("hud")).toEqual(["Fancy"]);
    expect(ui.getFontNamesForLayout("deck")).toEqual(["Fancy"]);
    expect(ui.getFontNamesForLayout("medal")).toEqual(["Fancy"]);
  });

  it("never mounts the loading layout after its load ended during the font wait", async () => {
    const h = createHarness(
      `override config.assets {\n  loading_min = 0\n}\n\noverride style.loading {\n  font_family = "Fancy"\n}\n\nscene A\n  Hi.\nend\n`,
      0,
      { assets: ASSETS, beforeConnect: playing, holdAssets: true, autoOpenAll: false },
    );
    await h.ready;
    const ui: any = h.game.module.ui;
    ui.beginLoading("fade", "B");
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    const closing = ui.endLoading();
    await flushMicrotasks(20);
    h.releaseAssets();
    await flushMicrotasks(20);
    h.flushTimers();
    await closing;
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(false);
  });
});
