import { describe, expect, test } from "vitest";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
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

describe("the played values an editor holds (I-4636)", () => {
  const PLAYED: PlayedValues = {
    start: {
      values: { "param:hour": '"nine"', "store:gold": "5", "store:name": '"Bea"', "visits:start": "2", seed: "7" },
      draw: 11,
      turn: 4,
      visitedAt: { "visits:start": 3 },
    },
  };

  const planOf = (played: PlayedValues, set: Record<string, string> = {}) => {
    const { editor } = editorOf();
    editor.setPlayedValues(played);
    editor.setStartingValues({ start: set });
    return editor.startPlan("start");
  };

  test("apply where no value is set", () => {
    expect(planOf(PLAYED)).toEqual({
      from: "start",
      seed: 7,
      values: [
        { key: "store:gold", value: 5 },
        { key: "store:name", value: "Bea" },
        { key: "visits:start", value: 2 },
      ],
      args: ["nine"],
      draw: 11,
      turn: 4,
      visitedAt: { "visits:start": 3 },
    });
  });

  test("give way row by row to the values set, and leave the other rows in effect", () => {
    const plan = planOf(PLAYED, { "param:hour": '"ten"', "store:gold": "9" });
    expect(plan.args).toEqual(["ten"]);
    expect(plan.values).toEqual([
      { key: "store:gold", value: 9 },
      { key: "store:name", value: "Bea" },
      { key: "visits:start", value: 2 },
    ]);
    expect(plan).toMatchObject({ seed: 7, draw: 11, turn: 4, visitedAt: { "visits:start": 3 } });
  });

  test("lose their draw to a seed set, and the turn of a visit to a count set", () => {
    const seeded = planOf(PLAYED, { seed: "1" });
    expect(seeded).toMatchObject({ seed: 1, turn: 4, visitedAt: { "visits:start": 3 } });
    expect(seeded).not.toHaveProperty("draw");
    const counted = planOf(PLAYED, { "visits:start": "1" });
    expect(counted.values).toContainEqual({ key: "visits:start", value: 1 });
    expect(counted).toMatchObject({ draw: 11, turn: 4 });
    expect(counted).not.toHaveProperty("visitedAt");
  });

  test("are ignored where the script no longer has the name, with the turn of its visit", () => {
    const plan = planOf({
      start: {
        values: { "param:gone": "1", "store:gone": "2", "visits:gone": "3", "store:gold": "5" },
        draw: 11,
        turn: 4,
        visitedAt: { "visits:gone": 2 },
      },
    });
    expect(plan).toEqual({ from: "start", seed: 0, values: [{ key: "store:gold", value: 5 }], draw: 11, turn: 4 });
  });

  test("bring no turn of a visit where no store or visit of theirs applies", () => {
    const plan = planOf({
      start: { values: { "param:hour": '"nine"', "visits:gone": "3" }, turn: 4, visitedAt: { "visits:gone": 2 } },
    });
    expect(plan).toEqual({ from: "start", seed: 0, values: [], args: ["nine"], turn: 4 });
    const unread = planOf({
      start: { values: { "param:hour": '"nine"' }, turn: 4, visitedAt: { "visits:start": 2 } },
    });
    expect(unread).toEqual({ from: "start", seed: 0, values: [], args: ["nine"], turn: 4 });
    const uncounted = planOf({
      start: { values: { "store:gold": "5" }, turn: 4, visitedAt: { "store:gold": 2 } },
    });
    expect(uncounted).toEqual({ from: "start", seed: 0, values: [{ key: "store:gold", value: 5 }], turn: 4 });
  });

  test("change the start of the scenes they name and of no other, and leave a scene without them as it was", () => {
    const { editor } = editorOf([...SOURCE, "scene cellar(hour)", "  Cellar.", "end"]);
    editor.setStartingValues({ cellar: { "store:gold": "3", "param:hour": '"two"', seed: "9" } });
    const start = editor.startPlanKey("start");
    const cellar = editor.startPlanKey("cellar");
    expect(start).toBe('{"from":"start","seed":0,"values":[]}');
    expect(cellar).toBe('{"from":"cellar","seed":9,"values":[{"key":"store:gold","value":3}],"args":["two"]}');
    expect(editor.setPlayedValues(PLAYED)).toBe(true);
    expect(editor.setPlayedValues(structuredClone(PLAYED))).toBe(false);
    const played = editor.startPlanKey("start");
    expect(played).not.toBe(start);
    expect(editor.startPlanKey("cellar")).toBe(cellar);
    for (const changed of [{ draw: 12 }, { turn: 5 }, { visitedAt: { "visits:start": 2 } }]) {
      expect(editor.setPlayedValues({ start: { ...PLAYED["start"]!, ...changed } })).toBe(true);
      expect(editor.startPlanKey("start")).not.toBe(played);
      expect(editor.startPlanKey("cellar")).toBe(cellar);
    }
    expect(editor.setPlayedValues({})).toBe(true);
    expect(editor.startPlanKey("start")).toBe(start);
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
