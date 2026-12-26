import { describe, expect, test } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { LayoutCatalog } from "../../src/game/modules/ui/inspect/LayoutCatalog";
import { layoutTreeOf } from "../../src/game/modules/ui/navigation/layoutTree";
import {
  keysClosedBy,
  openKeys,
  openLayoutsAfter,
  openNames,
  standingLayouts,
} from "../../src/game/modules/ui/navigation/openLayouts";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";

const layout = (name: string, entries?: string[], screen?: string) => [
  name,
  {
    kind: "layout",
    name,
    ...(screen ? { screen } : {}),
    children: entries ? [{ kind: "element", tag: "body", classes: [], props: [], children: [{ kind: "slot", entries }] }] : [],
  },
];

const sparkleOf = (layouts: ReturnType<typeof layout>[], screens: string[] = []) =>
  ({
    layouts: Object.fromEntries(layouts),
    screens: Object.fromEntries(screens.map((name) => [name, { kind: "screen", name, children: [] }])),
  }) as never;

const PHONE = sparkleOf(
  [
    layout("main"),
    layout("phone", ["chat", "map", "missing", "main"]),
    layout("chat", ["room", "people"]),
    layout("room"),
    layout("people"),
    layout("map"),
    layout("tablet", ["map", "chat"]),
    layout("hud"),
    layout("pause", undefined, "menu"),
    layout("settings", ["sound", "keys"], "menu"),
    layout("sound"),
    layout("keys"),
  ],
  ["menu"],
);

const tree = layoutTreeOf(() => PHONE);

const open = (name: string, ...to: string[]): LayoutInstruction => ({
  control: "open",
  name,
  ...(to.length > 0 ? { to } : {}),
});

const close = (name: string): LayoutInstruction => ({ control: "close", name });

const after = (...events: LayoutInstruction[]): string[][] =>
  (openLayoutsAfter(undefined, events, tree) ?? []).map(({ path }) => path);

describe("what a program's layouts list (I-3864)", () => {
  test("a layout answers the entries of its slot, and a screen the layouts joined to it in the order they are written", () => {
    const catalog = new LayoutCatalog({ sparkle: () => PHONE, context: () => undefined } as never);
    expect(catalog.entriesOf("phone")).toEqual(["chat", "map"]);
    expect(catalog.entriesOf("menu")).toEqual(["pause", "settings"]);
    expect(catalog.entriesOf("hud")).toEqual([]);
    expect(catalog.parentsOf("chat")).toEqual(["phone", "tablet"]);
    expect(catalog.parentsOf("pause")).toEqual(["menu"]);
    expect(catalog.parentsOf("phone")).toEqual([]);
  });

  test("a layout has one path for each place it is listed in", () => {
    expect(tree.pathsTo("room")).toEqual([
      ["phone", "chat", "room"],
      ["tablet", "chat", "room"],
    ]);
    expect(tree.pathsTo("sound")).toEqual([["menu", "settings", "sound"]]);
    expect(tree.pathsTo("hud")).toEqual([["hud"]]);
    expect(tree.pathsTo("missing")).toEqual([]);
    expect(tree.pathsTo("menu")).toEqual([]);
  });

  test("a default path follows the first entry of each slot, and a screen has none", () => {
    expect(tree.defaultPath("phone")).toEqual(["phone", "chat", "room"]);
    expect(tree.defaultPath("tablet")).toEqual(["tablet", "map"]);
    expect(tree.defaultPath("settings")).toEqual(["settings", "sound"]);
    expect(tree.defaultPath("menu")).toEqual(["menu"]);
  });

  test("layouts that list each other end their paths instead of repeating", () => {
    const ring = layoutTreeOf(() => sparkleOf([layout("top", ["a"]), layout("a", ["b"]), layout("b", ["a", "c"]), layout("c")]));
    expect(ring.defaultPath("top")).toEqual(["top", "a", "b"]);
    expect(ring.pathsTo("c")).toEqual([["top", "a", "b", "c"]]);
    const closed = layoutTreeOf(() => sparkleOf([layout("a", ["b"]), layout("b", ["a"])]));
    expect(closed.pathsTo("a")).toEqual([["a"]]);
    expect(closed.defaultPath("a")).toEqual(["a", "b"]);
  });

  test("a layout with the name of a screen has its own entries, and the screen has the layouts joined to it", () => {
    const both = layoutTreeOf(() =>
      sparkleOf(
        [
          layout("menu", ["card", "map"]),
          layout("card"),
          layout("map"),
          layout("pause", ["tip"], "menu"),
          layout("tip"),
          layout("help", undefined, "menu"),
        ],
        ["menu"],
      ),
    );
    expect(both.entriesOf("menu")).toEqual(["card", "map", "pause", "help"]);
    expect([["menu", "pause"], ["menu", "card"]].map((path) => both.inFrame(path))).toEqual([true, false]);
    expect(both.pathsTo("tip")).toEqual([["menu", "pause", "tip"]]);
    expect(both.keysOf(["menu", "pause", "tip"])).toEqual(["menu/pause", "menu/pause/tip"]);
    expect(both.keysOf(["menu", "card"])).toEqual(["menu", "menu/card"]);
    const list: OpenLayout[] = [{ path: ["menu", "pause", "tip"] }, { path: ["menu", "card"] }];
    expect(standingLayouts(list, both)).toBe(list);
    expect(openLayoutsAfter(list, [open("menu", "map")], both)).toEqual([{ path: ["menu", "pause", "tip"] }, { path: ["menu", "map"] }]);
    expect(openLayoutsAfter(list, [open("menu", "help")], both)).toEqual([{ path: ["menu", "card"] }, { path: ["menu", "help"] }]);
    expect(openLayoutsAfter(list, [close("menu")], both)).toEqual([{ path: ["menu", "pause", "tip"] }]);
    expect([...keysClosedBy(list, [close("menu")], both)]).toEqual(["menu", "menu/card"]);
  });

  test("a layout listed inside a layout with the name of a screen is found under that layout", () => {
    const nested = layoutTreeOf(() =>
      sparkleOf([layout("phone", ["menu"]), layout("menu", ["card"]), layout("card"), layout("pause", undefined, "menu")], ["menu"]),
    );
    expect(nested.pathsTo("card")).toEqual([["phone", "menu", "card"]]);
    expect(nested.pathsTo("pause")).toEqual([["menu", "pause"]]);
    const list: OpenLayout[] = [{ path: ["menu", "pause"] }];
    expect(openLayoutsAfter(list, [open("menu", "card")], nested)).toEqual([
      { path: ["menu", "pause"] },
      { path: ["phone", "menu", "card"] },
    ]);
  });

  test("everything that can show inside a layout is found once", () => {
    expect(tree.within("phone")).toEqual(["phone", "chat", "map", "room", "people"]);
    expect(tree.within("menu")).toEqual(["menu"]);
  });

  test("a layout is loaded with every layout that shows beside it when it opens", () => {
    expect(tree.shownWith("phone")).toEqual(["phone", "chat", "room"]);
    expect(tree.shownWith("chat")).toEqual(["chat", "phone", "room", "tablet"]);
    expect(tree.shownWith("pause")).toEqual(["pause"]);
    expect(tree.shownWith("main")).toEqual(["main"]);
  });
});

describe("the open list of layouts whose slots list others (I-3864)", () => {
  test.each<[string, LayoutInstruction[], string[][]]>([
    ["a bare open shows the first entry of each slot", [open("phone")], [["phone", "chat", "room"]]],
    ["a path stops at its last name and shows the defaults under it", [open("tablet", "chat")], [["tablet", "chat", "room"]]],
    ["a path turns the slot it names and leaves the rest", [open("phone"), open("phone", "chat", "people")], [["phone", "chat", "people"]]],
    ["an open of an open layout changes nothing", [open("phone", "map"), open("phone")], [["phone", "map"]]],
    [
      "a path that already shows changes nothing under it",
      [open("phone", "chat", "people"), open("phone", "chat")],
      [["phone", "chat", "people"]],
    ],
    ["one layout shows in two open layouts", [open("phone", "map"), open("tablet")], [["phone", "map"], ["tablet", "map"]]],
    ["a close takes out everything under the layout", [open("phone"), open("hud"), close("phone")], [["hud"]]],
    ["a layout that is listed is not closed by its own name", [open("phone"), close("chat")], [["phone", "chat", "room"]]],
    ["a screen keeps a slot of one of its layouts", [open("pause"), open("menu", "settings", "keys")], [["menu", "settings", "keys"]]],
  ])("%s", (_, events, paths) => {
    expect(after(...events)).toEqual(paths);
  });

  test("names each showing by its path, and each layout once", () => {
    const list: OpenLayout[] = [{ path: ["phone", "map"] }, { path: ["tablet", "map"] }, { path: ["menu", "settings", "keys"] }];
    expect(openKeys(list, tree)).toEqual([
      "phone",
      "phone/map",
      "tablet",
      "tablet/map",
      "menu/settings",
      "menu/settings/keys",
    ]);
    expect(openNames(list, tree)).toEqual(["phone", "map", "tablet", "settings", "keys"]);
  });

  test("a turned slot closes the showings that leave it, and nothing else", () => {
    const list: OpenLayout[] = [{ path: ["phone", "chat", "room"] }, { path: ["tablet", "chat", "room"] }];
    expect([...keysClosedBy(list, [open("phone", "map")], tree)]).toEqual(["phone/chat", "phone/chat/room"]);
    expect([...keysClosedBy(list, [open("phone", "map"), open("phone", "chat")], tree)]).toContain("phone/chat");
    expect([...keysClosedBy(list, [close("tablet")], tree)]).toEqual(["tablet", "tablet/chat", "tablet/chat/room"]);
    expect([...keysClosedBy(list, [open("phone")], tree)]).toEqual([]);
  });

  test("a list from before an edit follows the layouts as they are now", () => {
    const list: OpenLayout[] = [{ path: ["phone", "chat", "gone"] }, { path: ["hud", "old"] }, { path: ["pause"] }];
    expect(standingLayouts(list, tree)).toEqual([
      { path: ["phone", "chat", "room"] },
      { path: ["hud"] },
      { path: ["menu", "pause"] },
    ]);
    const kept: OpenLayout[] = [{ path: ["phone", "map"] }];
    expect(standingLayouts(kept, tree)).toBe(kept);
  });
});
