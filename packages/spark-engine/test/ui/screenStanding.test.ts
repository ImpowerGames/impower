import { describe, expect, test } from "vitest";
import { ScreenStanding } from "../../src/game/modules/ui/compose/ScreenStanding";
import { UIStateStore, type UIState } from "../../src/game/modules/ui/state/UIStateStore";

const show = (...assets: string[]) => ({ control: "show", assets });

function standingOf(state: UIState = {}) {
  const store = new UIStateStore();
  store.state = state;
  const now = {
    number: 1 as number | undefined,
    values: undefined as Map<string, number> | undefined,
    refused: null as string | null,
    inOrder: true,
    restores: true,
    edits: 0,
    listens: false,
    styled: [] as unknown[],
    ops: 0,
    mounting: false,
    retiring: new Set<unknown>(),
    waiting: false,
    targets: [] as string[],
    cast: [] as string[],
    program: { name: "one" },
  };
  const asked: unknown[] = [];
  const standing = new ScreenStanding(
    {
      store,
      build: {
        get number() {
          return now.number;
        },
        keptValues: () => now.values,
        shows: (values) => now.values !== undefined && JSON.stringify([...values]) === JSON.stringify([...now.values]),
        refusal: () => now.refused as never,
      },
      content: {
        layoutsInOpenOrder: () => now.inOrder,
        restoresFrom: (shown) => {
          asked.push(shown);
          return now.restores;
        },
      },
      tree: {
        get listens() {
          return now.listens;
        },
        get screenEdits() {
          return now.edits;
        },
      } as never,
      clears: { targets: () => now.targets },
      styleImages: { styleImageElements: () => now.styled as never },
      composer: {
        get mounting() {
          return now.mounting;
        },
        get ops() {
          return now.ops;
        },
      } as never,
      timeline: {
        get retiring() {
          return now.retiring;
        },
      } as never,
      navigator: {
        get waiting() {
          return now.waiting;
        },
      } as never,
      casts: { pictureNames: () => now.cast },
    },
    { program: () => now.program as never },
  );
  const shown = () => {
    standing.noteRestored();
    standing.stand(standing.screen());
  };
  return { standing, store, now, asked, shown };
}

describe("the screen that stands", () => {
  test("is known once the build and what the story saved are both back, until it is forgotten", () => {
    const { standing, now } = standingOf();
    expect([standing.restored, standing.screen()]).toEqual([false, undefined]);
    standing.noteRestored();
    expect(standing.restored).toBe(true);
    expect(standing.screen()).toEqual({ build: 1, program: now.program, contentOnly: true, pictures: [] });
    now.number = undefined;
    expect(standing.screen()).toBeUndefined();
    now.number = 1;
    standing.stand(standing.screen());
    expect(standing.standing?.build).toBe(1);
    standing.forget();
    expect([standing.restored, standing.standing, standing.screen()]).toEqual([false, undefined, undefined]);
  });

  test.each<[string, (now: ReturnType<typeof standingOf>["now"]) => void]>([
    ["an element was changed since the story was restored", (now) => (now.edits += 1)],
    ["a layout is on its way out", (now) => now.retiring.add("hud")],
    ["a layout waits to open", (now) => (now.waiting = true)],
    ["a composition mounts a layout", (now) => (now.mounting = true)],
  ])("holds more than content when %s", (_, change) => {
    const { standing, now } = standingOf();
    standing.noteRestored();
    expect(standing.screen()!.contentOnly).toBe(true);
    change(now);
    expect(standing.screen()!.contentOnly).toBe(false);
  });

  test("names the pictures the story put back: not the cleared ones, and those of styles and casts too", () => {
    const { standing, now } = standingOf({
      image: {
        backdrop: [show("room", "lamp"), { control: "hide" }, { control: "show" }],
        portrait: [show("ana")],
      },
      styleImage: { a: { shows: [show("frame")] }, b: {} },
    } as never);
    now.targets = ["portrait"];
    now.cast = ["ben"];
    expect(standing.restoredPictureNames()).toEqual(["room", "lamp", "frame", "ben"]);
  });

  test("can serve another state when its values are kept, no style picture is shown and nothing listens", () => {
    const { standing, store, now } = standingOf({ text: { dialogue: [] }, layout: [{ path: ["hud"] }] });
    standing.noteRestored();
    expect(standing.screen()).not.toHaveProperty("movable");
    now.values = new Map([["score", 1]]);
    const { movable } = standing.screen()!;
    expect(movable).toEqual({
      values: now.values,
      state: { layout: [{ path: ["hud"] }], page: { entries: [], current: 0 } },
      content: { text: { dialogue: [] } },
    });
    store.state.text!["dialogue"]!.push({ control: "show" } as never);
    expect(movable!.content.text).toEqual({ dialogue: [] });
    now.styled = [{}];
    expect(standing.screen()).not.toHaveProperty("movable");
    now.styled = [];
    now.listens = true;
    expect(standing.screen()).not.toHaveProperty("movable");
  });
});

describe("whether the standing screen can keep standing", () => {
  test("for the next beat it needs the same build, nothing but content on it, and no message since", () => {
    const { standing, now, shown } = standingOf();
    expect(standing.beatOnlyRefusal()).toBe("unshown");
    now.refused = "calls";
    shown();
    expect(standing.beatOnlyRefusal()).toBe("calls");
    now.refused = null;
    expect(standing.beatOnlyRefusal()).toBeNull();
    now.ops += 1;
    now.refused = "calls";
    expect(standing.beatOnlyRefusal()).toBe("screen");
    now.ops -= 1;
    now.refused = null;
    now.number = 2;
    expect(standing.beatOnlyRefusal()).toBe("unshown");
    now.number = undefined;
    expect(standing.beatOnlyRefusal()).toBe("unshown");
    now.number = 1;
    now.waiting = true;
    shown();
    expect(standing.beatOnlyRefusal()).toBe("screen");
  });

  test("for a loaded state it needs the same values, screen, layouts in order, and content it can restore", () => {
    const { standing, store, now, asked, shown } = standingOf({ text: { dialogue: [] }, style: { box: { color: "red" } } });
    expect(standing.standsForLoadedState()).toBe(false);
    shown();
    expect(standing.standsForLoadedState()).toBe(false);
    now.values = new Map([["score", 1]]);
    expect(standing.standsForLoadedState()).toBe(false);
    shown();
    expect(standing.standsForLoadedState()).toBe(true);
    store.state = { ...store.state, text: { action: [] } };
    expect(standing.standsForLoadedState()).toBe(true);
    expect(asked.at(-1)).toMatchObject({ text: { dialogue: [] } });
    now.restores = false;
    expect(standing.standsForLoadedState()).toBe(false);
    now.restores = true;
    now.inOrder = false;
    expect(standing.standsForLoadedState()).toBe(false);
    now.inOrder = true;
    store.state.style = { box: { color: "blue" } };
    expect(standing.standsForLoadedState()).toBe(false);
    store.state.style = { box: { color: "red" } };
    expect(standing.standsForLoadedState()).toBe(true);
    now.values = new Map([["score", 2]]);
    expect(standing.standsForLoadedState()).toBe(false);
  });
});
