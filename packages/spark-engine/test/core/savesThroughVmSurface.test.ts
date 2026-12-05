import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import { TOP_LEVEL_START } from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import { startSettingKey, storeKey } from "@impower/sparkdown/src/program/startingValueLiterals";
import { Game } from "../../src/game/core/classes/Game";
import { compileSrc, example, newGame, routeTo } from "../harness/startingValuesGame";

const GAME = join(dirname(fileURLToPath(import.meta.url)), "../../src/game/core/classes/Game.ts");

const SPARKDOWN = "@impower/sparkdown/src/";

const SAVES_AND_STARTS = [
  "buildSave",
  "load",
  "loadProgramSave",
  "watchedInSave",
  "loadCheckpoint",
  "durableExecuted",
  "placedExecuted",
  "formKeyedStoryValues",
  "saveHere",
  "scratchVm",
  "saveRefusal",
  "saveValuesOf",
  "placedValues",
  "valuesOfSave",
  "saveListing",
  "saveStartingValuesOf",
  "sameValueKey",
  "editedData",
  "editSave",
  "playableSave",
  "startPlan",
  "keptStartPlan",
  "listedStores",
  "startingValueListing",
  "jumpTo",
  "placeStory",
  "jumpToFlow",
];

const STORY_MEMBERS = ["story", "programStory"];

const storyReachesIn = (text: string, methods: readonly string[]): string[] => {
  const file = ts.createSourceFile("Game.ts", text, ts.ScriptTarget.Latest, true);
  const reached: string[] = [];
  const holders = (body: ts.Node): Set<string> => {
    const names = new Set(["this", "this._vm", "this.vm"]);
    const collect = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        names.has(node.initializer.getText())
      ) {
        names.add(node.name.text);
        names.add(`${node.name.text}._vm`);
        names.add(`${node.name.text}.vm`);
      }
      ts.forEachChild(node, collect);
    };
    collect(body);
    return names;
  };
  const visit = (node: ts.Node, method: string, held: Set<string>) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      STORY_MEMBERS.includes(node.name.text) &&
      held.has(node.expression.getText())
    ) {
      reached.push(`${method}: ${node.getText()}`);
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      STORY_MEMBERS.includes(node.argumentExpression.text) &&
      held.has(node.expression.getText())
    ) {
      reached.push(`${method}: ${node.getText()}`);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      held.has(node.initializer.getText())
    ) {
      for (const element of node.name.elements) {
        const property = element.propertyName ?? element.name;
        if (ts.isIdentifier(property) && STORY_MEMBERS.includes(property.text)) {
          reached.push(`${method}: ${node.getText()}`);
        }
      }
    }
    if (ts.isIdentifier(node) && node.text === "ProgramStory") {
      reached.push(`${method}: ProgramStory`);
    }
    ts.forEachChild(node, (child) => visit(child, method, held));
  };
  const walk = (node: ts.Node) => {
    if (
      (ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)) &&
      ts.isIdentifier(node.name) &&
      methods.includes(node.name.text)
    ) {
      visit(node, node.name.text, holders(node));
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return reached;
};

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
    expect(storyReachesIn(readFileSync(GAME, "utf8"), SAVES_AND_STARTS)).toEqual([]);
  });

  test("the game imports nothing of the VM's save values, saved positions or start plans", () => {
    const imports = sparkdownImports(readFileSync(GAME, "utf8"));
    expect(imports.has("program/saveValues")).toBe(false);
    expect(imports.has("program/ProgramSave")).toBe(false);
    expect(imports.get("program/startingValues") ?? []).toEqual(["valueOfLiteral"]);
  });

  test("the game follows data breakpoints and carries them across a load only through the surface's watches", () => {
    const text = readFileSync(GAME, "utf8");
    expect(
      ["cellsRead", "cellsWritten", "beatImage", "writeWatch", "BindingOf", "BindingThrough"].filter(
        (member) => text.includes(member),
      ),
    ).toEqual([]);
  });

  test("the scan names a story reached inside a listed method and passes one outside them", () => {
    const text = [
      "class Game {",
      "  saveHere() { return this.story.toSave(saveData.story); }",
      "  editSave() { const s = new ProgramStory(root); }",
      "  loadProgramSave() { const { story: live } = this; live.loadSave(saveData.story); }",
      "  saveRefusal() { const vm = this._vm; return vm.story.checkSave(); }",
      "  playableSave() { return this[\"programStory\"]; }",
      "  other() { return this.programStory.state; }",
      "}",
    ].join("\n");
    expect(storyReachesIn(text, SAVES_AND_STARTS)).toEqual([
      "saveHere: this.story",
      "editSave: ProgramStory",
      "loadProgramSave: { story: live } = this",
      "saveRefusal: vm.story",
      'playableSave: this["programStory"]',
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
      "define companion as character with",
      "  store trust = 5",
      "  store greet = function() return 1 end",
      "end",
      "store pal = new companion()",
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
      shown.push(game.story.currentText ?? "");
      game.continue();
    }
    expect(shown.join("")).toContain("Pear 8.");
  });
});

describe("store fields of instances of two defines that declare the same fields", () => {
  test("are listed in the order of the instance's own define", () => {
    const lines = [
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 3",
      "  store warmth = 4",
      "end",
      "store a = new left()",
      "store b = new right()",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 5",
      "  store warmth = 6",
      "end",
      "store a = new right(new left())",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 5",
      "  store warmth = 6",
      "end",
      "store right = new left()",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 3",
      "  store warmth = 4",
      "end",
      "store a = new right()",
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
      "right.trust",
      "right.warmth",
    ]);
  });

  test("are listed in the order of the instance's own define when a field's first value has no literal form", () => {
    const lines = [
      "define left as character with",
      "  store warmth = function() return 4 end",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 3",
      "  store warmth = function() return 4 end",
      "end",
      "store a = new left()",
      "store b = new right()",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 3",
      "  store warmth = 4",
      "end",
      "store a = new right()",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 5",
      "  store warmth = 6",
      "end",
      "function make() return new right() end",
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
      "define left as character with",
      "  store warmth = 4",
      "  store trust = 3",
      "end",
      "define right as character with",
      "  store trust = 5",
      "  store warmth = 6",
      "end",
      "store flag = false",
      "store a = flag and new left() or new right()",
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
    const game: any = new Game({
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
    expect(game.story.Continue().trim()).toBe("HP 9, turn 0.");
  });

  test("passes a route's arguments to the first scene and begins a turn", () => {
    const game = gameOf(["scene start(amount)", "  Value {amount or -1}, turn {count.turns()}.", "end"]);
    game.setStartingValues({ start: { "param:amount": "42" } });
    game.jumpToFlow("start");
    expect(game.story.Continue().trim()).toBe("Value 42, turn 1.");
  });

  test("applies two values set on one field through different names in the order they were set", () => {
    const lines = [
      "define hero as character with",
      "  store trust = 5",
      "end",
      "store pal = character.hero",
      "scene start",
      "  Trust {character.hero.trust} {pal.trust}.",
      "end",
    ];
    for (const enter of [(game: any) => game.jumpToFlow("start"), (game: any) => game.jumpTo(TOP_LEVEL_START, true)]) {
      const game = gameOf(lines);
      game.setStartingValues({ start: { "store:character.hero.trust": "7", "store:pal.trust": "9" } });
      enter(game);
      expect(game.story.Continue().trim()).toBe("Trust 9 9.");
    }
  });

  test("begins no turn for a route into a first scene without arguments", () => {
    const game = gameOf(["scene start", "  Turn {count.turns()}.", "end"]);
    game.jumpToFlow("start");
    expect(game.story.Continue().trim()).toBe("Turn 0.");
  });
});

describe("an instance that inherits its define through another table", () => {
  const lines = [
    "define left as character with",
    "  store warmth = 4",
    "  store trust = 3",
    "end",
    "define right as character with",
    "  store trust = 5",
    "  store warmth = 6",
    "end",
    "store pal = setmetatable({}, {__index = new right()})",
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
    expect(game.story.Continue().trim()).toBe("Trust 9, warmth 6.");
  });
});

describe("an instance at the edge of what a script's field read reaches", () => {
  const linesWrapping = (times: number) => [
    "define hero as character with",
    "  store trust = 5",
    "end",
    "function wrap(value)",
    `  for i = 1, ${times} do`,
    "    value = setmetatable({}, {__index = value})",
    "  end",
    "  return value",
    "end",
    "store pal = wrap(new hero())",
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
    expect(game.story.Continue().trim()).toBe("Trust 9.");
  });

  test("lists no field the script cannot read", () => {
    const game = gameOf(33);
    expect(palRows(game)).toEqual([]);
    game.jumpTo(TOP_LEVEL_START, true);
    expect(game.story.Continue().trim()).toBe("Trust -1.");
  });
});
