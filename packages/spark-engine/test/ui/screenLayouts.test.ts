import { describe, expect, test } from "vitest";
import { ScreenLayouts } from "../../src/game/modules/ui/navigation/ScreenLayouts";
import { layoutRecords } from "./harness/layoutRecords";
import { open } from "./harness/showings";

const NONE = { globals: [], tables: [] };

function screenLayoutsOf() {
  const records = layoutRecords();
  const now = {
    declared: true,
    watching: true,
    reactive: true,
    replaying: false,
    routed: false,
    refreshesAll: false,
    system: {} as Record<string, unknown>,
    changes: NONE as { globals: string[]; tables: number[] },
    restores: true,
  };
  const did: unknown[][] = [];
  const note =
    (what: string) =>
    (...args: unknown[]): void => {
      did.push([what, ...args]);
    };
  const screen = new ScreenLayouts(
    {
      store: records.store,
      catalog: records.catalog,
      layouts: records.layouts,
      showings: records.showings,
      replayed: { follow: note("follow replayed branches") },
      mounts: {
        mount: (path) => {
          did.push(["mount", path.join("/")]);
          return [records.mount(...path)];
        },
        refresh: note("refresh mounts"),
      },
      navigator: {
        applyLayoutInstructions: async (instructions, instant) => {
          did.push(["apply", instructions, instant]);
        },
        mountRestored: (path, mount) => {
          mount(path);
          return Promise.resolve(now.restores);
        },
        releaseClosed: note("release closed"),
      },
      build: {
        watched: (work) => {
          work();
          return now.watching;
        },
      },
      bindings: {
        takeChanges: () => {
          did.push(["take changes"]);
          return now.changes as never;
        },
        restoreChanges: note("restore changes"),
      },
      reconciler: {
        refresh: (root, rereadAll) => {
          did.push(["refresh", rereadAll]);
          root(note("refresh scope"));
        },
        get refreshesAll() {
          return now.refreshesAll;
        },
      },
      composer: { flush: note("flush") },
    },
    {
      sparkle: () => (now.declared ? records.sparkle() : undefined),
      context: () => ({ system: now.system }) as never,
      replaying: () => now.replaying,
      reactive: () => now.reactive,
      routed: () => now.routed,
      layoutsElement: () => records.root,
      updateElement: (element, state) => void did.push(["update", element.id, state]),
      hideUnwritten: (root) => void did.push(["hide unwritten", root.name]),
      holdRooms: note("hold rooms"),
      reveal: note("reveal"),
      restoreContent: () => {
        did.push(["restore content"]);
        return [];
      },
    },
  );
  const taken = () => did.splice(0);
  return { ...records, screen, now, taken };
}

describe("ScreenLayouts", () => {
  test("constructs the layouts always open, or the layouts it is asked for that the program declares", () => {
    const { screen, now, taken, layouts, mount } = screenLayoutsOf();
    mount("note");
    screen.construct([]);
    expect([...layouts.keys()]).toEqual(["stage", "main", "curtain"]);
    expect(taken()).toEqual([["mount", "stage"], ["mount", "main"], ["mount", "curtain"]]);
    screen.construct(["chat", "$type", "", "constructor", "nothing"]);
    expect(taken()).toEqual([["mount", "phone/chat"]]);
    now.watching = false;
    screen.construct(["main"]);
    expect(taken()).toEqual([["mount", "main"], ["take changes"]]);
    now.declared = false;
    screen.construct([]);
    expect(taken()).toEqual([]);
    expect([...layouts.keys()]).toEqual([]);
  });

  test("opens the starting layouts through the navigator, and keeps the display mode", async () => {
    const { screen, store, taken, mount } = screenLayoutsOf();
    const opened = screen.openInitial(["note", "textbox"], true, "page" as never);
    expect(opened).toBeInstanceOf(Promise);
    expect(taken()).toEqual([
      [
        "apply",
        [
          { control: "open", name: "note" },
          { control: "open", name: "textbox" },
        ],
        true,
      ],
    ]);
    expect(store.state).toEqual({ layout: [], displayMode: "page" });
    mount("loading");
    expect(screen.openInitial(["loading"], true, "textbox")).toBeUndefined();
    expect(taken()).toEqual([]);
  });

  test("refreshes the mounted layouts, then the held rooms, then sends", () => {
    const { screen, now, taken } = screenLayoutsOf();
    screen.refresh();
    expect(taken().map(([what]) => what)).toEqual(["refresh", "refresh mounts", "hold rooms", "flush"]);
    now.system = { simulating: true };
    screen.refresh();
    expect(taken()).toEqual([]);
    now.replaying = true;
    screen.refresh();
    expect(taken()).toEqual([["follow replayed branches"]]);
    now.replaying = false;
    now.system = {};
    now.reactive = false;
    screen.refresh();
    expect(taken()).toEqual([]);
  });

  test("restores each open layout in turn, reveals the page once and then restores the content", async () => {
    const { screen, showings, taken } = screenLayoutsOf();
    showings.record([open("chat"), { ...open("note"), auto: true }]);
    await screen.restore();
    expect(taken()).toEqual([
      ["mount", "phone/chat"],
      ["hide unwritten", "chat"],
      ["mount", "note"],
      ["hide unwritten", "note"],
      ["take changes"],
      ["reveal"],
      ["release closed"],
      ["restore content"],
    ]);
  });

  test("a restore after the story was replaced reads the mounted layouts again before it restores the content", async () => {
    const { screen, showings, taken } = screenLayoutsOf();
    showings.record([open("note")]);
    await screen.restore(true);
    expect(taken().map(([what, asked]) => (what === "refresh" ? [what, asked] : what))).toEqual([
      "mount",
      "hide unwritten",
      "take changes",
      "reveal",
      ["refresh", true],
      "refresh mounts",
      "hold rooms",
      "flush",
      "release closed",
      "restore content",
    ]);
  });

  test("a restore leaves the layouts a route opened by itself, and stops when a newer one takes over", async () => {
    const { screen, showings, now, taken } = screenLayoutsOf();
    showings.record([open("chat"), { ...open("note"), auto: true }]);
    now.routed = true;
    await screen.restore();
    expect(taken().filter(([what]) => what === "mount")).toEqual([["mount", "phone/chat"]]);
    now.routed = false;
    now.restores = false;
    await screen.restore();
    expect(taken()).toEqual([
      ["mount", "phone/chat"],
      ["hide unwritten", "chat"],
    ]);
    now.reactive = false;
    await screen.restore();
    expect(taken()).toEqual([["release closed"], ["restore content"]]);
  });

  test("a layout has moved when it is not mounted, when a redraw or a preview is due, or when a value changed", () => {
    const { screen, now, taken, mount } = screenLayoutsOf();
    expect(screen.moved("note")).toBe(true);
    mount("note");
    expect(taken()).toEqual([]);
    expect(screen.moved("note")).toBe(false);
    expect(taken()).toEqual([["take changes"], ["restore changes", NONE]]);
    now.changes = { globals: ["hp"], tables: [] };
    expect(screen.moved("note")).toBe(true);
    now.changes = { globals: [], tables: [4] };
    expect(screen.moved("note")).toBe(true);
    now.changes = NONE;
    now.system = { previewing: "start" };
    expect(screen.moved("note")).toBe(true);
    now.system = { previewing: false };
    expect(screen.moved("note")).toBe(false);
    now.refreshesAll = true;
    expect(screen.moved("note")).toBe(true);
    now.refreshesAll = false;
    now.replaying = true;
    expect(screen.moved("note")).toBe(true);
  });

  test("shows and hides the root element of a layout", () => {
    const { screen, mount, taken } = screenLayoutsOf();
    const { element } = mount("note");
    screen.toggle(["note", "", "nothing"], false);
    screen.toggle(["note"], true);
    expect(taken()).toEqual([
      ["update", element.id, { attributes: { hidden: "" } }],
      ["update", element.id, { attributes: { hidden: null } }],
    ]);
  });
});
