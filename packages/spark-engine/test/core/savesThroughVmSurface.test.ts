import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import { TOP_LEVEL_START } from "@impower/sparkdown/src/compiler/types";
import { startSettingKey, storeKey } from "@impower/sparkdown/src/program/startingValueLiterals";
import { compileSrc, example, newGame, routeTo } from "../harness/startingValuesGame";
import { storyReachesIn } from "../harness/storyReaches";
import { beatText, runLine } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "../../src/game/core");

const GAME = join(CORE, "classes/Game.ts");

const SURFACE = join(CORE, "classes/GameSurface.ts");

const HOSTS = join(CORE, "classes/gameCollaborators.ts");

const SAVES = join(CORE, "saves/GameSaveStore.ts");

const RUNNER = join(CORE, "execution/StoryRunner.ts");

const SAVE_VALUES = [join(CORE, "saves/SaveValueEditor.ts"), join(CORE, "saves/saveRefusal.ts")];

const BREAKPOINTS = join(CORE, "debug/BreakpointRegistry.ts");

const SPARKDOWN = "@impower/sparkdown/src/";

const NAMES_STORY = /ProgramStory|programStory|[.]story[.]|ts-vm/;

const sparkdownImports = (text: string): Map<string, string[]> => {
  const file = ts.createSourceFile("Game.ts", text, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string[]>();
  for (const statement of file.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.startsWith(SPARKDOWN)
    ) {
      const module = statement.moduleSpecifier.text.slice(SPARKDOWN.length);
      const bindings = statement.importClause?.namedBindings;
      const names =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => element.name.text)
          : [];
      imports.set(module, [...(imports.get(module) ?? []), ...names]);
    }
  }
  return imports;
};

describe("saves, save editing and starting values reach the story VM through its surface", () => {
  test("the game's saving, loading, save listing and editing, saved positions and starts reach no story", () => {
    for (const file of [GAME, SURFACE, HOSTS, SAVES, RUNNER]) {
      expect(storyReachesIn(readFileSync(file, "utf8")), file).toEqual([]);
    }
    expect(readFileSync(HOSTS, "utf8")).not.toMatch(NAMES_STORY);
  });

  test("the save value editor names no story", () => {
    for (const file of SAVE_VALUES) {
      expect(readFileSync(file, "utf8")).not.toMatch(NAMES_STORY);
    }
  });

  test("the game imports nothing of the VM's save values, saved positions or start plans", () => {
    for (const file of [GAME, SURFACE, HOSTS, SAVES, RUNNER]) {
      const imports = sparkdownImports(readFileSync(file, "utf8"));
      expect(imports.has("ts-vm/saveValues")).toBe(false);
      expect(imports.has("ts-vm/ProgramSave")).toBe(false);
      expect(imports.has("ts-vm/startingValues")).toBe(false);
    }
  });

  test("the game follows data breakpoints and carries them across a load only through the surface's watches", () => {
    for (const file of [GAME, SURFACE, HOSTS, SAVES, RUNNER, BREAKPOINTS]) {
      const text = readFileSync(file, "utf8");
      expect(
        ["cellsRead", "cellsWritten", "beatSnapshot", "writeWatch", "BindingOf", "BindingThrough"].filter(
          (member) => text.includes(member),
        ),
      ).toEqual([]);
    }
  });

  test("the scan names a story reached in any part of a file, and passes a save's own story", () => {
    const text = [
      "const checked = (vm: Vm) => new ProgramStory(vm);",
      "class Game {",
      "  live = this.story;",
      "  constructor() { this._vm.story.reset(); }",
      "  get state() { return this.programStory.state; }",
      "  savedStory(save) { return save.story; }",
      "  saveHere() { return this.story.toSave(saveData.story); }",
      "  editSave() { const s = new ProgramStory(root); }",
      "  loadCheckpoint() { const { story: live } = this; live.loadSave(saveData.story); }",
      "  saveRefusal() { const vm = this._vm; return vm.story.checkSave(); }",
      "  playableSave() { return this[\"programStory\"]; }",
      "  other() { return this.programStory.state; }",
      "}",
    ].join("\n");
    expect(storyReachesIn(text)).toEqual([
      "module: ProgramStory",
      "live: this.story",
      "constructor: this._vm.story",
      "state: this.programStory",
      "saveHere: this.story",
      "editSave: ProgramStory",
      "loadCheckpoint: { story: live } = this",
      "saveRefusal: vm.story",
      'playableSave: this["programStory"]',
      "other: this.programStory",
    ]);
  });
});

describe("the starting value listing", () => {
  test("names options and flows from the script after the VM listed its save values first", () => {
    const { game } = routeTo(example, 11);
    game.updateProgram(compileSrc(example.join("\n")).program);
    game.vm.saveValues();
    const visits = game
      .startingValueListing("interrogation")
      .items.filter((item: any) => item.group === "visits")
      .map((item: any) => [item.name, item.line]);
    expect(visits).toEqual([
      ["interrogation", 4],
      ["Tell the truth.", 12],
      ["Lie.", 14],
      ["start", expect.any(Number)],
    ]);
  });
});

describe("a define's store fields on an instance made with new", () => {
  test("are listed with nil for a field whose first value has no literal form, in the define's order", () => {
    const lines = [
      "define character.companion {",
      "  store trust = 5",
      "  store greet = function() return 1 end",
      "}",
      "store pal = new character.companion()",
      "scene s",
      "  Trust {pal.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 7).game.startingValueListing("s");
    expect(
      listed.items
        .filter((item: any) => item.group === "stores" && item.name.startsWith("pal."))
        .map((item: any) => [item.key, item.first]),
    ).toEqual([
      [storeKey("pal.trust"), "5"],
      [storeKey("pal.greet"), "nil"],
    ]);
  });
});

describe("an edited save", () => {
  test("made right after a choice plays with the edited value", () => {
    const lines = [
      "store gold = 1",
      "scene start",
      "  Before.",
      "  choose",
      "    * [Apple]",
      "      Apple {gold}.",
      "    * [Pear]",
      "      Pear {gold}.",
      "  end",
      "end",
    ];
    const game: any = newGame(compileSrc(lines.join("\n")).program);
    game.start();
    for (let guard = 0; guard < 6 && game.vm.standing().status !== "choosing"; guard += 1) {
      game.continue();
    }
    expect(game.vm.standing().status).toBe("choosing");
    expect(game.vm.choose(1)).toEqual({ ok: true });
    const data = game.save();
    expect(JSON.parse(JSON.parse(data).story).chosen).toBeDefined();
    const edited = game.editSave({ data }, "store:gold", "8");
    expect(game.load(game.playableSave(edited).data)).toBe(true);
    const shown: string[] = [];
    for (let guard = 0; guard < 4; guard += 1) {
      shown.push(beatText(game.vm));
      game.continue();
    }
    expect(shown.join("")).toContain("Pear 8.");
  });
});

describe("store fields of instances of two defines that declare the same fields", () => {
  test("are listed in the order of the instance's own define", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 3",
      "  store warmth = 4",
      "}",
      "store a = new character.left()",
      "store b = new character.right()",
      "scene s",
      "  Values {a.trust} {b.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 12).game.startingValueListing("s");
    const names = listed.items
      .filter((item: any) => item.group === "stores")
      .map((item: any) => item.name)
      .filter((name: string) => /^[ab]\./.test(name));
    expect(names).toEqual(["a.warmth", "a.trust", "b.trust", "b.warmth"]);
  });

  test("are listed in the order of the outer constructor when an argument constructs another define", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 5",
      "  store warmth = 6",
      "}",
      "store a = new character.right(new character.left())",
      "scene s",
      "  Values {a.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 11).game.startingValueListing("s");
    const rows = listed.items
      .filter((item: any) => item.group === "stores" && item.name.startsWith("a."))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["a.trust", "5"],
      ["a.warmth", "6"],
    ]);
  });

  test("are listed in the order of the constructed define when the store shares another define's name", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 5",
      "  store warmth = 6",
      "}",
      "store right = new character.left()",
      "scene s",
      "  Values {right.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 11).game.startingValueListing("s");
    const rows = listed.items
      .filter((item: any) => item.group === "stores" && item.name.startsWith("right."))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["right.warmth", "4"],
      ["right.trust", "3"],
    ]);
  });

  test("lists a define made into instances with new in its own order", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 3",
      "  store warmth = 4",
      "}",
      "store a = new character.right()",
      "scene s",
      "  Values {a.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 11).game.startingValueListing("s");
    const names = listed.items
      .filter((item: any) => item.group === "stores")
      .map((item: any) => item.name)
      .filter((name: string) => !name.startsWith("a."));
    expect(names).toEqual([
      "character.left.warmth",
      "character.left.trust",
      "character.right.trust",
      "character.right.warmth",
    ]);
  });

  test("are listed in the order of the instance's own define when a field's first value has no literal form", () => {
    const lines = [
      "define character.left {",
      "  store warmth = function() return 4 end",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 3",
      "  store warmth = function() return 4 end",
      "}",
      "store a = new character.left()",
      "store b = new character.right()",
      "scene s",
      "  Values {a.trust} {b.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 12).game.startingValueListing("s");
    const rows = listed.items
      .filter((item: any) => item.group === "stores" && /^[ab]\./.test(item.name))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["a.warmth", "nil"],
      ["a.trust", "3"],
      ["b.trust", "3"],
      ["b.warmth", "nil"],
    ]);
  });

  test("are listed in the order of the define an aliased store's instance was made from", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 3",
      "  store warmth = 4",
      "}",
      "store a = new character.right()",
      "store b = a",
      "scene s",
      "  Values {a.trust} {b.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 12).game.startingValueListing("s");
    const names = listed.items
      .filter((item: any) => item.group === "stores")
      .map((item: any) => item.name)
      .filter((name: string) => /^[ab]\./.test(name));
    expect(names).toEqual(["a.trust", "a.warmth", "b.trust", "b.warmth"]);
  });

  test("are listed in the order of the define a function made the instance from", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 5",
      "  store warmth = 6",
      "}",
      "function make() return new character.right() end",
      "store a = make()",
      "scene s",
      "  Values {a.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 12).game.startingValueListing("s");
    const rows = listed.items
      .filter((item: any) => item.group === "stores" && item.name.startsWith("a."))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["a.trust", "5"],
      ["a.warmth", "6"],
    ]);
  });

  test("are listed in the order of the define a conditional chose", () => {
    const lines = [
      "define character.left {",
      "  store warmth = 4",
      "  store trust = 3",
      "}",
      "define character.right {",
      "  store trust = 5",
      "  store warmth = 6",
      "}",
      "store flag = false",
      "store a = flag and new character.left() or new character.right()",
      "scene s",
      "  Values {a.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 12).game.startingValueListing("s");
    const rows = listed.items
      .filter((item: any) => item.group === "stores" && item.name.startsWith("a."))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["a.trust", "5"],
      ["a.warmth", "6"],
    ]);
  });
});

describe("inspecting saves and starting values", () => {
  test("reports no progress of the inspecting VMs as the game's", () => {
    const lines = ["store gold = 1", "scene start", "  Before {gold}.", "  After.", "end"];
    const heard: (number | null)[] = [];
    const game: any = gameUnderTest({
      program: compileSrc(lines.join("\n")).program,
      progress: (_game: unknown, at: number | null) => heard.push(at),
      now: () => 0,
      setTimeout: ((fn: Function) => {
        fn();
        return 0;
      }) as any,
    } as any);
    game.start();
    const data = game.save();
    heard.length = 0;
    game.startingValueListing("start");
    const edited = game.editSave({ data }, "store:gold", "8");
    game.saveListing(game.playableSave(edited), "start");
    game.saveValuesOf(data);
    expect(heard).toEqual([]);
  });
});

describe("a start setting", () => {
  test("keeps its key when a setting for a store the script no longer declares is removed", () => {
    const lines = ["store gold = 1", "scene s", "  Gold {gold}.", "end"];
    const { game } = routeTo(lines, 3);
    game.setStartingValues({ s: { "store:gone": "5", "store:gold": "2" } });
    const withGone = startSettingKey(game.startPlan("s"));
    game.setStartingValues({ s: { "store:gold": "2" } });
    expect(startSettingKey(game.startPlan("s"))).toBe(withGone);
  });
});

describe("starting the story's first scene with its starting values", () => {
  const gameOf = (lines: string[]): any => newGame(compileSrc(lines.join("\n")).program);

  test("applies a store's value before the value of its field, in whatever order they were set", () => {
    const game = gameOf(["store kit = {hp = 1}", "scene start", "  HP {kit.hp}, turn {count.turns()}.", "end"]);
    game.setStartingValues({ start: { "store:kit.hp": "9", "store:kit": "{hp = 3}" } });
    game.jumpTo(TOP_LEVEL_START, true);
    expect(runLine(game.vm).trim()).toBe("HP 9, turn 0.");
  });

  test("passes a route's arguments to the first scene and begins a turn", () => {
    const game = gameOf(["scene start(amount)", "  Value {amount or -1}, turn {count.turns()}.", "end"]);
    game.setStartingValues({ start: { "param:amount": "42" } });
    game.jumpToFlow("start");
    expect(runLine(game.vm).trim()).toBe("Value 42, turn 1.");
  });

  test("applies two values set on one field through different names in the order they were set", () => {
    const lines = [
      "define character.hero {",
      "  store trust = 5",
      "}",
      "store pal = character.hero",
      "scene start",
      "  Trust {character.hero.trust} {pal.trust}.",
      "end",
    ];
    for (const enter of [(game: any) => game.jumpToFlow("start"), (game: any) => game.jumpTo(TOP_LEVEL_START, true)]) {
      const game = gameOf(lines);
      game.setStartingValues({ start: { "store:character.hero.trust": "7", "store:pal.trust": "9" } });
      enter(game);
      expect(runLine(game.vm).trim()).toBe("Trust 9 9.");
    }
  });

  test("lists a store that starts with a define another define holds, and its fields, and takes both", () => {
    const lines = [
      "define weapon {",
      "  store power = 1",
      "}",
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 2 }",
      "define soldier.kim { equipped = weapon.axe }",
      "define soldier { }",
      "function pick() return soldier.kim.equipped end",
      "store chosen = pick()",
      "scene start",
      "  Power {chosen.power} {chosen == weapon.bow} {weapon.axe.power} {weapon.bow.power}.",
      "end",
    ];
    const chosen = (gameOf(lines) as any).startingValueListing("start").items.find((item: any) => item.name === "chosen");
    expect(chosen).toMatchObject({
      key: "store:chosen",
      first: '{ ["$type"] = "weapon", ["$name"] = "axe" }',
      fields: [{ key: "store:chosen.power", name: ".power", first: "4" }],
    });
    const played = (values: Record<string, string>) => {
      const game = gameOf(lines);
      game.setStartingValues({ start: values });
      game.jumpToFlow("start");
      return runLine(game.vm).trim();
    };
    const bow = '{ ["$type"] = "weapon", ["$name"] = "bow" }';
    expect(played({ "store:chosen": bow })).toBe("Power 2 true 4 2.");
    expect(played({ "store:chosen.power": "9" })).toBe("Power 9 false 9 2.");
    expect(played({ "store:chosen": bow, "store:chosen.power": "9" })).toBe("Power 9 true 4 9.");
  });

  test("begins no turn for a route into a first scene without arguments", () => {
    const game = gameOf(["scene start", "  Turn {count.turns()}.", "end"]);
    game.jumpToFlow("start");
    expect(runLine(game.vm).trim()).toBe("Turn 0.");
  });
});

describe("an instance that inherits its define through another table", () => {
  const lines = [
    "define character.left {",
    "  store warmth = 4",
    "  store trust = 3",
    "}",
    "define character.right {",
    "  store trust = 5",
    "  store warmth = 6",
    "}",
    "store pal = setmetatable({}, {__index = new character.right()})",
    "scene start",
    "  Trust {pal.trust}, warmth {pal.warmth}.",
    "end",
  ];
  const gameOf = (): any => newGame(compileSrc(lines.join("\n")).program);

  test("lists its define's fields with the values it reads", () => {
    const rows = gameOf()
      .startingValueListing("start")
      .items.filter((item: any) => item.name.startsWith("pal."))
      .map((item: any) => [item.name, item.first]);
    expect(rows).toEqual([
      ["pal.trust", "5"],
      ["pal.warmth", "6"],
    ]);
  });

  test("plays a starting value set on one of those fields", () => {
    const game = gameOf();
    game.setStartingValues({ start: { "store:pal.trust": "9" } });
    game.jumpTo(TOP_LEVEL_START, true);
    expect(runLine(game.vm).trim()).toBe("Trust 9, warmth 6.");
  });
});

describe("an instance at the edge of what a script's field read reaches", () => {
  const linesWrapping = (times: number) => [
    "define character.hero {",
    "  store trust = 5",
    "}",
    "function wrap(value)",
    `  for i = 1, ${times} do`,
    "    value = setmetatable({}, {__index = value})",
    "  end",
    "  return value",
    "end",
    "store pal = wrap(new character.hero())",
    "scene start",
    "  Trust {pal.trust or -1}.",
    "end",
  ];
  const gameOf = (times: number): any => newGame(compileSrc(linesWrapping(times).join("\n")).program);
  const palRows = (game: any) =>
    game
      .startingValueListing("start")
      .items.filter((item: any) => item.name.startsWith("pal."))
      .map((item: any) => [item.name, item.first]);

  test("lists the define's fields when the script can read them", () => {
    const game = gameOf(31);
    expect(palRows(game)).toEqual([["pal.trust", "5"]]);
    game.setStartingValues({ start: { "store:pal.trust": "9" } });
    game.jumpTo(TOP_LEVEL_START, true);
    expect(runLine(game.vm).trim()).toBe("Trust 9.");
  });

  test("lists no field the script cannot read", () => {
    const game = gameOf(33);
    expect(palRows(game)).toEqual([]);
    game.jumpTo(TOP_LEVEL_START, true);
    expect(runLine(game.vm).trim()).toBe("Trust -1.");
  });
});
