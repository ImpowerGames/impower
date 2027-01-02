import { describe, expect, test } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import {
  leafOf,
  pathKey,
  pathStartsWith,
  samePath,
  sameTop,
  topOf,
} from "../../src/game/modules/ui/navigation/layoutPaths";
import { layoutTreeOf } from "../../src/game/modules/ui/navigation/layoutTree";
import {
  nextOpenLayouts,
  openLayoutsAfter,
  openNames,
} from "../../src/game/modules/ui/navigation/openLayouts";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";

const layout = (name: string, entries: string[] = []) => ({
  kind: "layout",
  name,
  children: entries.length > 0 ? [{ kind: "slot", entries }] : [],
});

const sparkle = {
  layouts: {
    main: layout("main"),
    loading: layout("loading"),
    hud: layout("hud"),
    log: layout("log"),
    menu: layout("menu", ["pause", "settings"]),
    pause: layout("pause"),
    settings: layout("settings"),
    chart: layout("chart", ["map"]),
    map: layout("map"),
  },
} as never;

const tree = layoutTreeOf(() => sparkle);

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
    [["menu", "settings"], ["menu", "settings"], true, true, true],
    [["menu", "settings"], ["menu"], false, true, true],
    [["menu"], ["menu", "settings"], false, false, true],
    [["menu", "settings"], ["settings"], false, false, false],
    [["menu", "settings"], ["menu", "pause"], false, false, true],
    [["menu"], [], false, true, false],
  ])("%j beside %j: the same %s, starts with it %s, has its top %s", (path, other, same, starts, top) => {
    expect(samePath(path, other)).toBe(same);
    expect(pathStartsWith(path, other)).toBe(starts);
    expect(sameTop(path, other)).toBe(top);
  });
});

describe("the list of open layouts after one instruction (I-3863)", () => {
  test.each<[string, OpenLayout[] | undefined, LayoutInstruction, OpenLayout[] | undefined]>([
    ["an open records a layout by its name", undefined, open("hud"), [HUD]],
    ["an open records a listed layout by the layout that lists it and its name", [HUD], open("pause"), [HUD, PAUSE]],
    ["an open that the engine made is marked", [HUD], open("pause", { auto: true }), [HUD, { ...PAUSE, auto: true }]],
    ["an open with a path records the layout it shows", undefined, open("menu", { to: ["settings"] }), [SETTINGS]],
    ["an open with a path replaces what its slot shows, in place", [PAUSE, HUD], open("menu", { to: ["settings"] }), [SETTINGS, HUD]],
    ["an open with a path keeps the layout that is showing", [PAUSE, HUD], open("menu", { to: ["pause"] }), [PAUSE, HUD]],
    ["an open with a path to a layout that does not exist changes nothing", [PAUSE, HUD], open("menu", { to: ["shop"] }), [PAUSE, HUD]],
    ["an open of an open layout changes nothing", [HUD, PAUSE], open("hud"), [HUD, PAUSE]],
    ["an open of a listed layout that shows changes nothing", [HUD, PAUSE], open("pause"), [HUD, PAUSE]],
    ["an open by the story clears the mark, in place", [{ ...PAUSE, auto: true }, HUD], open("pause"), [PAUSE, HUD]],
    ["an open with a path clears the mark", [{ ...PAUSE, auto: true }], open("menu", { to: ["pause"] }), [PAUSE]],
    ["an open by the engine leaves a story's layout unmarked", [HUD], open("hud", { auto: true }), [HUD]],
    ["an open by the engine keeps the mark", [{ ...PAUSE, auto: true }], open("pause", { auto: true }), [{ ...PAUSE, auto: true }]],
    ["an open of a layout with a list records its first entry", [HUD], open("menu"), [HUD, PAUSE]],
    ["an open of an unknown name records nothing", undefined, open("shop"), undefined],
    ["a close takes the layout out", [HUD, PAUSE], close("hud"), [PAUSE]],
    ["a close of a listed layout by its own name changes nothing", [HUD, PAUSE], close("pause"), [HUD, PAUSE]],
    ["a close of a layout that is not open changes nothing", [HUD], close("log"), [HUD]],
    ["a close before anything has opened changes nothing", undefined, close("hud"), undefined],
    ["a close takes out what the layout shows in its slot", [PAUSE, HUD], close("menu"), [HUD]],
    ["a clear changes nothing", [HUD, PAUSE], { control: "clear", name: "hud" }, [HUD, PAUSE]],
    ["a command the engine does not know changes nothing", [HUD], { control: "vanish", name: "hud" } as never, [HUD]],
  ])("%s", (_, before, instruction, after) => {
    const given = structuredClone(before);
    expect(nextOpenLayouts(before, instruction, tree)).toStrictEqual(after);
    expect(before).toStrictEqual(given);
  });
});

describe("the list of open layouts after several instructions (I-3863)", () => {
  const events = [
    open("hud"),
    open("pause"),
    open("map", { auto: true }),
    open("menu", { to: ["settings"] }),
    close("hud"),
    open("log"),
  ];

  test("is what each instruction leaves for the next, in the order the layouts opened", () => {
    const after = openLayoutsAfter(undefined, events, tree);
    expect(after).toEqual([SETTINGS, { path: ["chart", "map"], auto: true }, { path: ["log"] }]);
    expect(openNames(after)).toEqual(["menu", "settings", "chart", "map", "log"]);
  });

  test("is the list as it stood when there are none", () => {
    const before = [HUD];
    expect(openLayoutsAfter(before, [], tree)).toBe(before);
    expect(openLayoutsAfter(undefined, [], tree)).toBeUndefined();
    expect(openNames(undefined)).toEqual([]);
  });
});

describe("what the open list reads from the program (I-3863)", () => {
  test("a layout's path holds the layout that lists it, and the layouts the engine opens by itself have none", () => {
    expect(tree.pathTo("hud")).toEqual(["hud"]);
    expect(tree.pathTo("menu")).toEqual(["menu"]);
    expect(tree.pathTo("pause")).toEqual(["menu", "pause"]);
    for (const name of ["main", "loading", "ending", "cutscene", "shop", "constructor", ""]) {
      expect(tree.pathTo(name)).toBeUndefined();
    }
    expect(layoutTreeOf(() => undefined).pathTo("hud")).toBeUndefined();
  });
});
