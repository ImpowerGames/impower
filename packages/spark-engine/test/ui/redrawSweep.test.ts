import { describe, expect, test } from "vitest";
import { ReplayMounts } from "../../src/game/modules/ui/channels/ReplayMounts";
import { RedrawSweep } from "../../src/game/modules/ui/compose/RedrawSweep";

function sweepOf() {
  const did: unknown[] = [];
  const now = {
    composing: false,
    kind: "display" as string | undefined,
    epoch: 1,
    presentation: 1,
    endsTransitions: true,
    strays: [] as string[],
    unmounted: [] as string[],
    screens: 0,
    drawsCutscenes: false,
    cutscene: undefined as string | undefined,
  };
  const tree = { screenEdits: 5 };
  const waits: Promise<unknown>[] = [];
  let mounted: () => void = () => {};
  const sweep = new RedrawSweep(
    {
      tree,
      composer: {
        get composing() {
          return now.composing;
        },
        get kind() {
          return now.kind;
        },
        noteStanding: (screen: unknown) => did.push(["note", screen]),
        hold: (screen: unknown, closing?: { method: string; params: unknown }) => did.push(["hold", screen, ...(closing ? [closing.method, closing.params] : [])]),
        flush: () => did.push("flush"),
        end: async (options: unknown) => void did.push(["end", options]),
      } as never,
      navigator: {
        strays: () => now.strays,
        unmounted: () => now.unmounted,
        restore: (missing: unknown) => {
          did.push(["mount", missing]);
          tree.screenEdits += 1;
          return new Promise<void>((resolve) => (mounted = resolve));
        },
        closeShowings: async (keys: unknown, move: unknown) => {
          did.push(["close", keys, move]);
          tree.screenEdits += 1;
        },
      } as never,
      standing: {
        screen: () => `screen ${(now.screens += 1)}` as never,
        stand: (screen) => void did.push(["stand", screen]),
      },
      restorer: {
        restoreRouted: () => {
          did.push("restore");
          return [Promise.resolve()];
        },
      },
      cutscenes: {
        beginRedraw: () => void (now.cutscene = "unclaimed"),
        open: () => {
          did.push("open the cutscene");
          now.cutscene = "open";
          return undefined;
        },
        settleRedraw: () => {
          if (now.cutscene === "unclaimed" && now.drawsCutscenes) did.push("close the cutscene");
          now.cutscene = undefined;
        },
      },
    },
    {
      epoch: () => now.epoch,
      presentation: () => now.presentation,
      endsTransitions: () => now.endsTransitions,
      composeWait: (work) => void waits.push(work),
      emit: ({ method, params }) => void did.push([method, params]),
    },
  );
  const taken = () => did.splice(0);
  return { sweep, now, tree, taken, waits, mount: () => mounted() };
}

const closes = (...keys: string[]) => ["close", keys, { instant: true, routed: true }];

describe("sweeping what a redraw did not draw again", () => {
  test("a connection and a redisplay begin a sweep, and only the redisplay is for content alone", () => {
    const { sweep, taken } = sweepOf();
    sweep.begin(false);
    expect(sweep.routed).toBe(false);
    sweep.begin(true);
    expect(sweep.routed).toBe(true);
    expect(taken()).toEqual([["ui/reconcile-begin", {}], ["ui/reconcile-begin", { content: true }]]);
  });

  test("outside a composition the waiting messages go first, then the sweep, and the screen stands", () => {
    const { sweep, taken } = sweepOf();
    sweep.sweepReconcile();
    expect(taken()).toEqual(["flush", ["ui/reconcile-sweep", {}], ["stand", "screen 1"]]);
  });

  test("a composition takes the screen that will stand and ends with the sweep", () => {
    const { sweep, now, taken } = sweepOf();
    now.composing = true;
    sweep.sweepReconcile();
    expect(taken()).toEqual([["note", "screen 1"], ["end", { sweep: true }]]);
  });

  test("a sweep made before the play is not made again after it, unless another redraw begins", () => {
    const { sweep, now, taken } = sweepOf();
    sweep.holdForPlay();
    taken();
    sweep.sweepReconcile();
    expect(taken()).toEqual(["flush", ["stand", "screen 2"]]);
    sweep.sweepReconcile();
    expect(taken()).toEqual(["flush", ["ui/reconcile-sweep", {}], ["stand", "screen 3"]]);
    sweep.holdForPlay();
    taken();
    now.composing = true;
    sweep.sweepReconcile();
    expect(taken()).toEqual([["note", "screen 5"]]);
    sweep.holdForPlay();
    sweep.begin(false);
    taken();
    sweep.sweepReconcile();
    expect(taken()).toEqual([["note", "screen 7"], ["end", { sweep: true }]]);
  });
});

describe("the cutscene that stood before a redraw", () => {
  test("goes with the sweep, before the page is told to sweep", () => {
    const { sweep, now, taken } = sweepOf();
    now.drawsCutscenes = true;
    sweep.begin(true);
    taken();
    sweep.sweepReconcile();
    const did = taken();
    expect(did.indexOf("close the cutscene")).toBeGreaterThanOrEqual(0);
    expect(did.indexOf("close the cutscene")).toBeLessThan(did.indexOf("flush"));
  });

  test.each([
    ["swept at once", false, "flush"],
    ["held for the beat", true, "hold"],
  ])("is open before the screen is %s, and stays, when the beat about to play has one", (_what, composing, next) => {
    const { sweep, now, taken } = sweepOf();
    now.drawsCutscenes = true;
    now.composing = composing;
    sweep.begin(true);
    taken();
    sweep.holdForPlay(true);
    sweep.sweepReconcile();
    const did = taken().map((each) => [each].flat()[0]);
    expect(did[0]).toBe("open the cutscene");
    expect(did).toContain(next);
    expect(did).not.toContain("close the cutscene");
  });

  test("is closed on a screen held for a beat that has none", () => {
    const { sweep, now, taken } = sweepOf();
    now.drawsCutscenes = true;
    now.composing = true;
    sweep.begin(true);
    taken();
    sweep.holdForPlay();
    expect(taken().map((each) => [each].flat()[0])).toEqual(["close the cutscene", "close", "hold"]);
  });
});

describe("the screen redrawn for a beat to play", () => {
  test("is held for the beat, and the sweep after the play leaves it held", () => {
    const { sweep, now, taken } = sweepOf();
    now.composing = true;
    sweep.holdForPlay();
    expect(taken()).toEqual([["hold", "screen 1", "ui/reconcile-sweep", { beforeBeat: true, settled: true }]]);
    sweep.sweepReconcile();
    expect(taken()).toEqual([["note", "screen 2"]]);
    now.endsTransitions = false;
    sweep.holdForPlay();
    expect(taken()).toEqual([["hold", "screen 3", "ui/reconcile-sweep", { beforeBeat: true, settled: false }]]);
  });
});

describe("the layouts the routed state opens", () => {
  test("are matched once after a redisplay, without counting as changes to the screen", () => {
    const { sweep, now, tree, taken } = sweepOf();
    now.strays = ["hud"];
    sweep.sweepReconcile();
    expect(taken().flat()).not.toContain("close");
    sweep.begin(true);
    taken();
    sweep.sweepReconcile();
    expect(taken()[0]).toEqual(closes("hud"));
    expect(tree.screenEdits).toBe(5);
    expect(sweep.routed).toBe(false);
    sweep.sweepReconcile();
    expect(taken().flat()).not.toContain("close");
  });

  test("that are missing are mounted, and their content is restored while the same redraw is shown", async () => {
    for (const [changed, restored] of [
      ["", ["restore"]],
      ["epoch", []],
      ["presentation", []],
    ] as const) {
      const { sweep, now, tree, taken, waits, mount } = sweepOf();
      now.unmounted = ["menu"];
      sweep.begin(true);
      taken();
      sweep.sweepReconcile();
      expect(taken().slice(0, 2)).toEqual([["mount", ["menu"]], closes()]);
      expect(tree.screenEdits).toBe(5);
      if (changed) {
        now[changed] += 1;
      }
      mount();
      await Promise.all(waits);
      expect(waits).toHaveLength(1);
      expect(taken()).toEqual(restored);
    }
  });
});

describe("finishing a connection", () => {
  test("ends the display with the sweep and leaves none for the play", async () => {
    const { sweep, now, taken } = sweepOf();
    now.strays = ["hud"];
    sweep.begin(true);
    taken();
    await sweep.finishConnect(1);
    expect(taken()).toEqual([closes("hud"), ["note", "screen 1"], ["end", { sweep: true }]]);
    sweep.sweepReconcile();
    expect(taken()).toEqual(["flush", ["stand", "screen 2"]]);
  });

  test("holds the display for the first beat when it is asked to", async () => {
    const { sweep, taken } = sweepOf();
    await sweep.finishConnect(undefined, true);
    expect(taken()).toEqual([["hold", "screen 1"]]);
  });

  test("does nothing for an older connection, or when no display is being composed", async () => {
    const { sweep, now, taken } = sweepOf();
    sweep.begin(true);
    taken();
    await sweep.finishConnect(0);
    now.kind = "beat";
    await sweep.finishConnect(1);
    now.kind = undefined;
    await sweep.finishConnect();
    expect(taken()).toEqual([]);
    expect(sweep.routed).toBe(true);
  });
});

test("a replay sets the mounts aside, and putting them back ends what it mounted, once", () => {
  const did: string[] = [];
  const aside = (what: string) => () => {
    did.push(`${what} aside`);
    return () => void did.push(`${what} back`);
  };
  const mounts = new ReplayMounts(
    {
      setAside: () => {
        did.push("layouts aside");
        return () => {
          did.push("layouts back");
          return [{ element: "replayed" }] as never;
        };
      },
    },
    { endRegionsWithin: (element) => void did.push(`end ${element}`) },
    { setMountsAside: aside("streams") },
    { setMountsAside: aside("casts") },
  );
  mounts.putBack();
  expect(did).toEqual([]);
  mounts.setAside();
  expect(did.splice(0)).toEqual(["layouts aside", "streams aside", "casts aside"]);
  mounts.putBack();
  expect(did.splice(0)).toEqual(["layouts back", "end replayed", "streams back", "casts back"]);
  mounts.putBack();
  expect(did).toEqual([]);
});
