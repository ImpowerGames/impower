import { describe, expect, test } from "vitest";
import type { Host } from "@impower/sparkdown/src/vm";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { SaveValueEditor } from "../../../src/game/core/saves/SaveValueEditor";
import { saveRefusal } from "../../../src/game/core/saves/saveRefusal";
import { compileSrc, newGame } from "../../harness/startingValuesGame";

const SOURCE = [
  "store gold = 1",
  'store name = "Ana"',
  "scene start(hour)",
  "  Gold {gold}.",
  "  After.",
  "end",
];

const HOST: Host = {
  log: () => {},
  unixTime: () => 0,
  clock: () => 0,
  localOffset: () => 0,
  toggleConsole: () => {},
  progress: () => {},
};

const editorOf = (lines: readonly string[] = SOURCE) => {
  const { program } = compileSrc(lines.join("\n"));
  const game = newGame(program);
  const siblings: { saveHistory?: number }[] = [];
  const vm = new Proxy(game.vm, {
    get: (target, key) => {
      const value = Reflect.get(target, key);
      if (key === "sibling") {
        return (...args: Parameters<typeof target.sibling>) => {
          siblings.push(args[1] ?? {});
          return target.sibling(...args);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const view = new ProgramView();
  view.update(program);
  return { editor: new SaveValueEditor(view, vm, HOST, 7), game, program, siblings, view };
};

const savedGame = () => {
  const made = editorOf();
  made.game.start();
  return { ...made, data: made.game.save() };
};

const storesIn = (listing: { items: readonly { key: string; first?: unknown }[] }) =>
  listing.items.filter((item) => item.key.startsWith("store:")).map((item) => [item.key, item.first]);

describe("the starting values an editor holds", () => {
  test("list a script's stores with their first values, once for each program, on a sibling of the game's VM", () => {
    const { editor, siblings, game } = editorOf();
    const before = game.vm.standing();
    const listing = editor.startingValueListing("start");
    expect(storesIn(listing)).toEqual([
      ["store:gold", "1"],
      ["store:name", '"Ana"'],
    ]);
    expect(editor.startingValueListing("start")).toBe(listing);
    expect(siblings).toEqual([{ saveHistory: 7 }]);
    expect(game.vm.standing()).toEqual(before);
  });

  test("plan a start with the values that still name a store, and plan it again when they change", () => {
    const { editor } = editorOf();
    const plain = editor.startPlanKey("start");
    expect(editor.setStartingValues({ start: { "store:gold": "5", "store:gone": "2" } })).toBe(true);
    expect(editor.startPlan("start").values).toEqual([{ key: "store:gold", value: 5 }]);
    expect(editor.startPlanKey("start")).not.toBe(plain);
    expect(editor.setStartingValues({ start: { "store:gold": "5", "store:gone": "2" } })).toBe(false);
    expect(editor.setStartingValues({})).toBe(true);
    expect(editor.startPlanKey("start")).toBe(plain);
  });

  test("keep the listed stores through a program that carried its declarations, and list them again through one that did not", () => {
    const { editor, siblings, view, program } = editorOf();
    const edited = compileSrc(SOURCE.join("\n").replace("After.", "Later.")).program;
    editor.startingValueListing("start");
    editor.carryListedStores(view.update(edited));
    expect(storesIn(editor.startingValueListing("start"))).toHaveLength(2);
    expect(siblings).toHaveLength(1);
    view.update(program);
    editor.startingValueListing("start");
    expect(siblings).toHaveLength(2);
  });
});

describe("the values in a save", () => {
  test("are read and edited without touching the game's story", () => {
    const { editor, data, game } = savedGame();
    expect(editor.saveValuesOf(data).values["store:gold"]).toBe("1");
    const edited = editor.editSave({ data }, "store:gold", "8");
    expect(edited.edits).toBeUndefined();
    expect(editor.saveValuesOf(edited.data).values["store:gold"]).toBe("8");
    expect(editor.saveListing(edited, "start").values.values["store:gold"]).toBe("8");
    expect(editor.saveStartingValuesOf(edited, "start")["store:gold"]).toBe("8");
    expect(game.save()).toBe(data);
  });

  test("edit the values a save was entered with beside the save's own", () => {
    const { editor, data } = savedGame();
    const entry = { values: { "store:gold": "1", "store:name": '"Ana"' }, frames: [] };
    const edited = editor.editSave({ data, entry }, "store:gold", "8");
    expect(edited.entry!.values).toEqual({ "store:gold": "8", "store:name": '"Ana"' });
    expect(entry.values["store:gold"]).toBe("1");
    expect(editor.saveListing(edited, "start").values.values["store:gold"]).toBe("8");
  });

  test("wait beside a save that cannot be placed, whose edits play once it can", () => {
    const { editor, data } = savedGame();
    const lost = JSON.stringify({ ...JSON.parse(data), beat: "nowhere" });
    const edited = editor.editSave({ data: lost }, "store:gold", "8");
    expect(edited).toEqual({ data: lost, edits: [["store:gold", "8"]] });
    expect(editor.editSave(edited, "store:gold", "9").edits).toEqual([["store:gold", "9"]]);
    expect(() => editor.playableSave(edited)).toThrow("The saved line is gone.");
    const playable = editor.playableSave({ data, edits: edited.edits! });
    expect(playable.edits).toBeUndefined();
    expect(editor.saveValuesOf(playable.data).values["store:gold"]).toBe("8");
    const unedited = { data };
    expect(editor.playableSave(unedited)).toBe(unedited);
  });
});

describe("a save's refusal", () => {
  test("is nothing for a save the VM places, and a message for one it cannot read or place", () => {
    const { game, data } = savedGame();
    expect(saveRefusal(game.vm, data)).toBeNull();
    expect(saveRefusal(game.vm, JSON.stringify({ ...JSON.parse(data), beat: "nowhere" }))).toBe(
      "The saved line is gone.",
    );
    expect(saveRefusal(game.vm, JSON.stringify({ story: "" }))).toEqual(expect.any(String));
    expect(saveRefusal(game.vm, "not json")).toEqual(expect.any(String));
  });
});
