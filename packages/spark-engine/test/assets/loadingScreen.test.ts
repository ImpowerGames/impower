import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";
import { UIModule } from "../../src/game/modules/ui/classes/UIModule";
import { globalOf } from "@impower/sparkdown/test/vmReads";

const ASSETS: File[] = [
  {
    uri: "inmemory:///room.png",
    type: "image",
    name: "room",
    ext: "png",
    src: "/file:/proj/room.png?v=1",
  },
];

const STORY = `layout pages {
  slot { menu }
}
layout menu {
  text "Menu"
}

scene A
  Hi there.
  -> load B
end

scene B
  [[show backdrop room]]
  Line three.
  done
end
`;

const loadingTable = (game: any): Record<string, unknown> => {
  const { loading } = globalOf(game.vm, "game") as { loading?: Record<string, unknown> };
  return { ...loading };
};

describe("the loading layout", () => {
  it("is what `-> load` lowers to: a load beat before the divert", async () => {
    const h = createHarness(STORY, 0, { assets: ASSETS, autoOpenAll: false });
    await h.ready;
    h.jumpToFlow("A");
    const first = h.nextBeat();
    expect(first?.text).toBeDefined();
    const second = h.nextBeat();
    expect(second?.load).toEqual([{ name: "B" }]);
    expect(second?.text).toBeUndefined();
  });

  it("never mounts in preview, even when the author opens it", async () => {
    const h = createHarness(STORY, 0, { assets: ASSETS, autoOpenAll: false });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("loading");
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    ui.beginLoading();
    expect(ui._mountedLayouts.has("loading")).toBe(false);
  });

  it("is spared by an open inside another layout and never recorded into a checkpoint", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    ui.beginLoading();
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    await ui.applyLayoutInstructions(
      [{ control: "open", name: "loading" }, { control: "open", name: "pages", to: ["menu"] }],
      true,
    );
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("pages/menu")).toBe(true);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    expect(ui._mountedLayouts.has("main")).toBe(true);
    const saved = JSON.parse(h.game.save());
    const openSet: Array<{ path: string[] }> = saved?.modules?.ui?.layout ?? [];
    expect(openSet.map((s) => s.path.at(-1))).not.toContain("loading");
    expect(UIModule.MANAGED_LAYOUTS.has("loading")).toBe(true);
  });

  it("closes the way it opened, after the minimum display", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    ui.beginLoading("fade");
    await flushMicrotasks(20);
    h.reset();
    const closing = ui.endLoading();
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    h.flushTimers();
    await closing;
    expect(ui._mountedLayouts.has("loading")).toBe(false);
    const exits = h.messages.filter((m) => m.method === "ui/animate");
    expect(exits.length).toBeGreaterThan(0);
    expect(JSON.stringify(exits.map((m) => m.params))).toContain("fade");
  });

  it("publishes its progress through game.loading, which a replaced layout can bind", async () => {
    const h = createHarness(
      `replace layout loading {
  text "Loading {game.loading.percent}%"
}

${STORY}`,
      0,
      {
        assets: ASSETS,
        autoOpenAll: false,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
        },
      },
    );
    await h.ready;
    expect(loadingTable(h.game)).toEqual({
      active: false,
      name: "",
      loaded: 0,
      total: 0,
      progress: 0,
      percent: 0,
    });
    const ui: any = h.game.module.ui;
    ui.beginLoading("fade", "B");
    await flushMicrotasks(20);
    expect(ui._mountedLayouts.has("loading")).toBe(true);
    expect(loadingTable(h.game)).toMatchObject({
      active: true,
      name: "B",
      loaded: 0,
      total: 0,
      progress: 0,
      percent: 0,
    });
    expect(JSON.stringify(h.messages)).toContain("Loading 0%");
    h.reset();
    ui.updateLoading({ loaded: 1, total: 4 });
    await flushMicrotasks(20);
    expect(loadingTable(h.game)).toMatchObject({
      loaded: 1,
      total: 4,
      progress: 0.25,
      percent: 25,
    });
    const updates = h.snapshotFiltered("ui/update");
    expect(JSON.stringify(updates)).toContain("Loading 25%");
    expect(h.snapshotFiltered("ui/create")).toHaveLength(0);
    h.reset();
    ui.updateLoading({ loaded: 1, total: 4 });
    await flushMicrotasks(20);
    expect(h.snapshotFiltered("ui/update")).toHaveLength(0);
    expect(h.game.save()).not.toContain("percent");
    const closing = ui.endLoading();
    await flushMicrotasks(20);
    h.flushTimers();
    await closing;
    expect(loadingTable(h.game)).toMatchObject({ active: false, percent: 25 });
  });

  it("shows a load that had nothing left to fetch as complete", async () => {
    const h = createHarness(STORY, 0, {
      assets: ASSETS,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    ui.beginLoading("fade", "B");
    await flushMicrotasks(20);
    const closing = ui.endLoading();
    await flushMicrotasks(20);
    h.flushTimers();
    await closing;
    expect(loadingTable(h.game)).toMatchObject({
      active: false,
      progress: 1,
      percent: 100,
    });
  });
});
