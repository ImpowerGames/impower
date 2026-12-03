import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import { compileSrc, example, routeTo } from "../harness/startingValuesGame";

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

const storyReachesIn = (text: string, methods: readonly string[]): string[] => {
  const file = ts.createSourceFile("Game.ts", text, ts.ScriptTarget.Latest, true);
  const reached: string[] = [];
  const visit = (node: ts.Node, method: string) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ["story", "programStory"].includes(node.name.text) &&
      ["this", "this._vm"].includes(node.expression.getText())
    ) {
      reached.push(`${method}: ${node.getText()}`);
    }
    if (ts.isIdentifier(node) && node.text === "ProgramStory") {
      reached.push(`${method}: ProgramStory`);
    }
    ts.forEachChild(node, (child) => visit(child, method));
  };
  const walk = (node: ts.Node) => {
    if (
      (ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)) &&
      ts.isIdentifier(node.name) &&
      methods.includes(node.name.text)
    ) {
      visit(node, node.name.text);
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
      "  other() { return this.programStory.state; }",
      "}",
    ].join("\n");
    expect(storyReachesIn(text, SAVES_AND_STARTS)).toEqual([
      "saveHere: this.story",
      "editSave: ProgramStory",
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
