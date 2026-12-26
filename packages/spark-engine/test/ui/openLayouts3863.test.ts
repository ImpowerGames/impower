import { describe, expect, test } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import {
  isInside,
  leafOf,
  pathKey,
  pathStartsWith,
  samePath,
  topOf,
} from "../../src/game/modules/ui/navigation/layoutPaths";
import { layoutTreeOf } from "../../src/game/modules/ui/navigation/layoutTree";
import {
  autoNames,
  nextOpenLayouts,
  nextScreensClosed,
  openLayoutsAfter,
  openNames,
  screensClosedAfter,
} from "../../src/game/modules/ui/navigation/openLayouts";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";

const SCREENS: Record<string, string | undefined> = {
  hud: undefined,
  log: undefined,
  pause: "menu",
  settings: "menu",
  dialogue: "textbox",
};

const treeWith = (...more: string[]) => {
  const layouts = Object.entries(SCREENS).map(([name, screen]) => [name, { name, children: [], ...(screen ? { screen } : {}) }]);
  const own = more.map((name) => [name, { name, children: [] }]);
  const screens = ["menu", "textbox"].map((name) => [name, { name, children: [] }]);
  const sparkle = { layouts: Object.fromEntries([...layouts, ...own]), screens: Object.fromEntries(screens) };
  return layoutTreeOf(() => sparkle as never);
};

const tree = treeWith();

const open = (name: string, more: Partial<LayoutInstruction> = {}): LayoutInstruction => ({
  control: "open",
  name,
  ...more,
});

const close = (name: string): LayoutInstruction => ({ control: "close", name });

const HUD: OpenLayout = { path: ["hud"] };
const PAUSE: OpenLayout = { path: ["menu", "pause"] };
const SETTINGS: OpenLayout = { path: ["menu", "settings"] };

describe("the path of an open layout (I-3863)", () => {
  test("has a top, a leaf and one key", () => {
    expect(topOf(["menu", "settings"])).toBe("menu");
    expect(leafOf(["menu", "settings"])).toBe("settings");
    expect(topOf(["hud"])).toBe("hud");
    expect(leafOf(["hud"])).toBe("hud");
    expect(pathKey(["menu", "settings"])).toBe("menu/settings");
    expect(pathKey(["hud"])).toBe("hud");
  });

  test.each([
    [["menu", "settings"], ["menu", "settings"], true, true, false],
    [["menu", "settings"], ["menu"], false, true, true],
    [["menu"], ["menu", "settings"], false, false, false],
    [["menu", "settings"], ["settings"], false, false, false],
    [["menu", "settings"], ["menu", "pause"], false, false, false],
    [["menu"], [], false, true, true],
  ])("%j beside %j: the same %s, starts with it %s, sits inside it %s", (path, other, same, starts, inside) => {
    expect(samePath(path, other)).toBe(same);
    expect(pathStartsWith(path, other)).toBe(starts);
    expect(isInside(path, other)).toBe(inside);
  });
});

describe("the list of open layouts after one instruction (I-3863)", () => {
  test.each<[string, OpenLayout[] | undefined, LayoutInstruction, OpenLayout[] | undefined]>([
    ["an open records a layout by its name", undefined, open("hud"), [HUD]],
    ["an open records a layout in a screen by the screen and its name", [HUD], open("pause"), [HUD, PAUSE]],
    ["an open that the engine made is marked", [HUD], open("pause", { auto: true }), [HUD, { ...PAUSE, auto: true }]],
    ["an open with a path records the layout it shows", undefined, open("menu", { to: ["settings"] }), [SETTINGS]],
    ["an open with a path replaces what its screen shows", [PAUSE, HUD], open("menu", { to: ["settings"] }), [HUD, SETTINGS]],
    ["an open with a path keeps the layout that is showing", [PAUSE, HUD], open("menu", { to: ["pause"] }), [PAUSE, HUD]],
    ["an open with a path to a layout that does not exist empties the screen", [PAUSE, HUD], open("menu", { to: ["shop"] }), [HUD]],
    ["an open of an open layout changes nothing", [HUD, PAUSE], open("hud"), [HUD, PAUSE]],
    ["an open of a layout in a screen that is open changes nothing", [HUD, PAUSE], open("pause"), [HUD, PAUSE]],
    ["an open by the story clears the mark, in place", [{ ...PAUSE, auto: true }, HUD], open("pause"), [PAUSE, HUD]],
    ["an open with a path clears the mark", [{ ...PAUSE, auto: true }], open("menu", { to: ["pause"] }), [PAUSE]],
    ["an open by the engine leaves a story's layout unmarked", [HUD], open("hud", { auto: true }), [HUD]],
    ["an open by the engine keeps the mark", [{ ...PAUSE, auto: true }], open("pause", { auto: true }), [{ ...PAUSE, auto: true }]],
    ["an open of a screen records nothing", [HUD], open("menu"), [HUD]],
    ["an open of an unknown name records nothing", undefined, open("shop"), undefined],
    ["a close takes the layout out", [HUD, PAUSE], close("hud"), [PAUSE]],
    ["a close takes a layout out of a screen", [HUD, PAUSE], close("pause"), [HUD]],
    ["a close of a layout that is not open changes nothing", [HUD], close("pause"), [HUD]],
    ["a close before anything has opened changes nothing", undefined, close("hud"), undefined],
    ["a close of a screen takes out every layout in it", [PAUSE, HUD, SETTINGS], close("menu"), [HUD]],
    ["a close of a screen that shows nothing changes nothing", [HUD], close("menu"), [HUD]],
    ["a clear changes nothing", [HUD, PAUSE], { control: "clear", name: "hud" }, [HUD, PAUSE]],
    ["a command the engine does not know changes nothing", [HUD], { control: "vanish", name: "hud" } as never, [HUD]],
  ])("%s", (_, before, instruction, after) => {
    const given = structuredClone(before);
    expect(nextOpenLayouts(before, instruction, tree)).toStrictEqual(after);
    expect(before).toStrictEqual(given);
  });

  test("a layout with the name of its screen's opener stays when the screen opens another", () => {
    const own = treeWith("menu");
    expect(nextOpenLayouts([{ path: ["menu"] }, PAUSE], open("menu", { to: ["settings"] }), own)).toEqual([
      { path: ["menu"] },
      SETTINGS,
    ]);
  });
});

describe("the list of open layouts after several instructions (I-3863)", () => {
  const events = [
    open("hud"),
    open("pause"),
    open("dialogue", { auto: true }),
    open("menu", { to: ["settings"] }),
    close("hud"),
    open("log"),
  ];

  test("is what each instruction leaves for the next, in the order the layouts opened", () => {
    const after = openLayoutsAfter(undefined, events, tree);
    expect(after).toEqual([{ path: ["textbox", "dialogue"], auto: true }, SETTINGS, { path: ["log"] }]);
    expect(openNames(after, tree)).toEqual(["dialogue", "settings", "log"]);
    expect(autoNames(after, tree)).toEqual(["dialogue"]);
  });

  test("is the list as it stood when there are none", () => {
    const before = [HUD];
    expect(openLayoutsAfter(before, [], tree)).toBe(before);
    expect(openLayoutsAfter(undefined, [], tree)).toBeUndefined();
    expect(openNames(undefined, tree)).toEqual([]);
    expect(autoNames(undefined, tree)).toEqual([]);
  });
});

describe("the screens the story closed (I-3863)", () => {
  test.each<[string, string[] | undefined, LayoutInstruction, string[] | undefined]>([
    ["a close of a screen adds it", undefined, close("textbox"), ["textbox"]],
    ["a second close adds it once", ["textbox"], close("textbox"), ["textbox"]],
    ["an open of the screen takes it out", ["menu", "textbox"], open("textbox"), ["menu"]],
    ["an open with a path into the screen takes it out", ["menu"], open("menu", { to: ["settings"] }), []],
    ["an open of a layout in the screen leaves it", ["menu"], open("settings"), ["menu"]],
    ["a close of a layout in the screen adds nothing", undefined, close("settings"), undefined],
    ["a clear changes nothing", ["menu"], { control: "clear", name: "menu" }, ["menu"]],
  ])("%s", (_, before, instruction, after) => {
    expect(nextScreensClosed(before, instruction, tree)).toEqual(after);
  });

  test("are folded over several instructions", () => {
    const events = [close("menu"), close("textbox"), open("menu", { to: ["pause"] }), close("hud")];
    expect(screensClosedAfter(undefined, events, tree)).toEqual(["textbox"]);
  });
});

describe("what the open list reads from the program (I-3863)", () => {
  const layout = (name: string, screen?: string) => ({ kind: "layout", name, children: [], ...(screen ? { screen } : {}) });
  const sparkle = {
    layouts: {
      main: layout("main"),
      loading: layout("loading"),
      hud: layout("hud"),
      pause: layout("pause", "menu"),
      both: layout("both"),
    },
    screens: { menu: { name: "menu" }, both: { name: "both" } },
  } as never;
  const read = layoutTreeOf(() => sparkle);

  test("a layout's path holds its screen, and the layouts the engine opens by itself have none", () => {
    expect(read.pathTo("hud")).toEqual(["hud"]);
    expect(read.pathTo("pause")).toEqual(["menu", "pause"]);
    for (const name of ["main", "loading", "ending", "menu", "shop", "constructor", ""]) {
      expect(read.pathTo(name)).toBeUndefined();
    }
  });

  test("a name is a screen unless a layout has it", () => {
    expect(["menu", "both", "hud", "constructor", ""].map((name) => read.isScreen(name))).toEqual([true, false, false, false, false]);
    expect(layoutTreeOf(() => undefined).isScreen("menu")).toBe(false);
    expect(layoutTreeOf(() => undefined).pathTo("hud")).toBeUndefined();
  });
});
