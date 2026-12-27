import { describe, expect, test } from "vitest";
import { GameScreens } from "../../src/game/modules/ui/channels/GameScreens";
import { flushMicrotasks } from "./harness/uiTestHarness";

const zero = { loaded: 0, total: 0, progress: 0, percent: 0 };

function screensOf() {
  const did: unknown[] = [];
  const now = {
    time: 0,
    system: { transitions: true } as { transitions: boolean; previewing?: boolean; simulating?: string },
    config: { loading_min: 0, loading_transition: "fade" as string | undefined } as
      | { loading_min: number; loading_transition?: string }
      | undefined,
    ending: "fade" as string | undefined,
    mounted: false,
    refuses: undefined as string | undefined,
    opening: undefined as Promise<void> | undefined,
  };
  const timers: (() => void)[] = [];
  let mount = () => {};
  const screens = new GameScreens(
    {
      bindings: {
        setHostField: (path, value) => {
          did.push([path.join("."), value]);
          return path.at(-1) !== now.refuses;
        },
        reportError: (what, e) => void did.push([what, (e as Error).message]),
      },
      layouts: { has: (name) => name === "loading" && now.mounted },
      navigator: {
        openLayout: (name, move) => {
          did.push(["open", name, move]);
          return now.opening ?? Promise.resolve();
        },
        closeLayout: async (name, move) => void did.push(["close", name, move]),
        whenMounted: (name) => {
          did.push(["awaits", name]);
          return new Promise<void>((resolve) => (mount = resolve));
        },
      },
    },
    {
      context: () =>
        ({
          system: {
            ...now.system,
            now: () => now.time,
            setTimeout: (done: () => void, ms: number) => {
              did.push(["timer", ms]);
              timers.push(done);
            },
          },
          config: { ui: { ending_transition: now.ending } },
        }) as never,
      loadingConfig: () => now.config,
      refreshLayouts: () => void did.push("refresh"),
    },
  );
  const fields = () => Object.fromEntries(did.filter((row): row is [string, unknown] => Array.isArray(row) && String(row[0]).startsWith("game.")));
  const taken = () => did.splice(0);
  const ended = () => {
    const state = { over: false };
    void screens.endLoading().then(() => (state.over = true));
    return state;
  };
  return { screens, now, taken, fields, ended, mount: () => mount(), elapse: () => timers.splice(0).forEach((done) => done()) };
}

describe("the loading screen", () => {
  test("publishes its state, refreshes the layouts and only then opens, with the transition it was given", () => {
    const { screens, taken } = screensOf();
    expect(screens.loading).toBe(false);
    screens.beginLoading("wipe", "attic");
    expect(screens.loading).toBe(true);
    expect(taken()).toEqual([
      ["game.loading.active", true],
      ["game.loading.name", "attic"],
      ["game.loading.loaded", 0],
      ["game.loading.total", 0],
      ["game.loading.progress", 0],
      ["game.loading.percent", 0],
      "refresh",
      ["open", "loading", { clauses: [{ using: "wipe" }], instant: false }],
    ]);
  });

  test("takes the configured transition when it was given none, and none when none is configured", () => {
    const { screens, now, taken } = screensOf();
    screens.beginLoading();
    expect(taken().at(-1)).toEqual(["open", "loading", { clauses: [{ using: "fade" }], instant: false }]);
    screens.beginLoading("");
    expect(taken().at(-1)).toEqual(["open", "loading", { clauses: undefined, instant: false }]);
    now.config = undefined;
    now.system.transitions = false;
    screens.beginLoading();
    expect(taken().at(-1)).toEqual(["open", "loading", { clauses: undefined, instant: true }]);
  });

  test.each([["a preview", { previewing: true }], ["a simulated route", { simulating: "start" }]])("stays closed in %s", async (_, system) => {
    const { screens, now, taken } = screensOf();
    Object.assign(now.system, system);
    screens.beginLoading("wipe");
    screens.updateLoading({ loaded: 1, total: 2 });
    await screens.endLoading();
    expect([screens.loading, taken()]).toEqual([false, []]);
  });

  test("does not open a second time while its layout stands, nor waits for it to mount", async () => {
    const { screens, now, taken } = screensOf();
    now.mounted = true;
    screens.beginLoading();
    expect(taken().at(-1)).toBe("refresh");
    await screens.endLoading();
    expect(taken()).not.toContainEqual(["awaits", "loading"]);
  });

  test("reports a layout that cannot open, and still closes", async () => {
    const { screens, now, taken, ended } = screensOf();
    now.opening = Promise.reject(new Error("broken"));
    screens.beginLoading();
    const end = ended();
    await flushMicrotasks(20);
    expect(taken()).toContainEqual(["Could not open the loading layout", "broken"]);
    expect(end.over).toBe(true);
  });

  test("reports each step of its progress once, rounded and never past the whole", () => {
    const { screens, taken, fields } = screensOf();
    screens.beginLoading();
    taken();
    screens.updateLoading({ loaded: 1, total: 3 });
    expect(fields()).toEqual({
      "game.loading.loaded": 1,
      "game.loading.total": 3,
      "game.loading.progress": 0.33,
      "game.loading.percent": 33,
    });
    expect(taken().at(-1)).toBe("refresh");
    screens.updateLoading({ loaded: 1, total: 3 });
    expect(taken()).toEqual([]);
    screens.updateLoading({ loaded: 5, total: 3 });
    expect(fields()).toMatchObject({ "game.loading.progress": 1, "game.loading.percent": 100 });
    taken();
    screens.updateLoading({ loaded: 0, total: 0 });
    expect(fields()).toMatchObject({ "game.loading.progress": 0, "game.loading.percent": 0 });
  });

  test("starts a new load from nothing, and reports the same step again", () => {
    const { screens, taken, fields } = screensOf();
    screens.beginLoading();
    screens.updateLoading({ loaded: 1, total: 2 });
    taken();
    screens.beginLoading();
    expect(fields()).toMatchObject({ "game.loading.percent": zero.percent, "game.loading.loaded": zero.loaded });
    taken();
    screens.updateLoading({ loaded: 1, total: 2 });
    expect(fields()).toMatchObject({ "game.loading.percent": 50 });
  });

  test("reports no progress when it is neither loading nor on the screen", () => {
    const { screens, now, taken } = screensOf();
    screens.updateLoading({ loaded: 1, total: 2 });
    expect(taken()).toEqual([]);
    now.mounted = true;
    screens.updateLoading({ loaded: 1, total: 2 });
    expect(taken()).toContainEqual(["game.loading.percent", 50]);
  });

  test("closes the way it opened, and shows a load that fetched nothing as complete", async () => {
    const { screens, now, taken } = screensOf();
    screens.beginLoading("wipe");
    now.mounted = true;
    taken();
    await screens.endLoading();
    expect(taken()).toEqual([
      ["game.loading.active", false],
      ["game.loading.progress", 1],
      ["game.loading.percent", 100],
      "refresh",
      ["close", "loading", { clauses: [{ using: "wipe" }], instant: false }],
    ]);
  });

  test("keeps the progress it reported when it closes", async () => {
    const { screens, now, taken } = screensOf();
    screens.beginLoading();
    now.mounted = true;
    screens.updateLoading({ loaded: 1, total: 4 });
    taken();
    await screens.endLoading();
    expect(taken().slice(0, 2)).toEqual([["game.loading.active", false], "refresh"]);
  });

  test("closed before it has opened, it waits for its first mount before it says anything", async () => {
    const { screens, now, taken, ended, mount } = screensOf();
    now.opening = new Promise(() => {});
    screens.beginLoading();
    taken();
    const end = ended();
    expect(screens.loading).toBe(false);
    await flushMicrotasks(20);
    expect([taken(), end.over]).toEqual([[["awaits", "loading"]], false]);
    mount();
    await flushMicrotasks(20);
    expect([taken().at(-1), end.over]).toEqual([["close", "loading", { clauses: [{ using: "fade" }], instant: false }], true]);
  });

  test("stays up for the rest of its shortest time, after it has said that the load is over", async () => {
    const { screens, now, taken, ended, elapse } = screensOf();
    now.config = { loading_min: 2 };
    now.time = 1000;
    screens.beginLoading();
    now.mounted = true;
    now.time = 1500;
    taken();
    const end = ended();
    await flushMicrotasks(20);
    expect([taken().slice(-2), end.over]).toEqual([["refresh", ["timer", 1500]], false]);
    now.system.transitions = false;
    elapse();
    await flushMicrotasks(20);
    expect([taken(), end.over]).toEqual([[["close", "loading", { clauses: undefined, instant: true }]], true]);
  });

  test("ends once: a second end, or one without a load, does nothing", async () => {
    const { screens, now, taken } = screensOf();
    await screens.endLoading();
    expect(taken()).toEqual([]);
    screens.beginLoading();
    now.mounted = true;
    taken();
    await Promise.all([screens.endLoading(), screens.endLoading()]);
    expect(taken().filter((row) => Array.isArray(row) && row[0] === "close")).toHaveLength(1);
  });

  test("stops at the first field that the story refuses", () => {
    const { screens, now, fields } = screensOf();
    now.refuses = "name";
    screens.beginLoading();
    expect(Object.keys(fields())).toEqual(["game.loading.active", "game.loading.name"]);
  });
});

describe("the ending", () => {
  test("is published, then its layout opens with the configured transition", () => {
    const { screens, taken } = screensOf();
    screens.openEnding();
    expect(taken()).toEqual([
      ["game.ending.active", true],
      "refresh",
      ["open", "ending", { clauses: [{ using: "fade" }], instant: false }],
    ]);
  });

  test.each([["a preview", { previewing: true }], ["a game without transitions", { transitions: false }]])("opens at once in %s", (_, system) => {
    const { screens, now, taken } = screensOf();
    Object.assign(now.system, system);
    now.ending = "";
    screens.openEnding();
    expect(taken().at(-1)).toEqual(["open", "ending", { clauses: undefined, instant: true }]);
  });

  test("reports a layout that cannot open", async () => {
    const { screens, now, taken } = screensOf();
    now.opening = Promise.reject(new Error("broken"));
    screens.openEnding();
    await flushMicrotasks(5);
    expect(taken().at(-1)).toEqual(["Could not open the ending layout", "broken"]);
  });
});
