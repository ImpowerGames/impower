import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { ChunkStore } from "../../src/program/ChunkStore";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { programListing } from "../programListing";
import { compileScript, errorsOf, programSession, warningsOf } from "./programHarness";
import { coded } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

const script = (...lines: string[]) => [...lines, "scene start", "  Got it.", "end", ""].join("\n");

const startingContext = (root: ProgramRoot) =>
  buildDefinesContext(new ChunkStore().runtimeDefines(root)) as Record<string, Record<string, any>>;

const ITEM = "define item { stats { strength = 3, luck = 5, deep { one = 1, two = 2 }, marks = { 7, 8 } } }";
const WEAPONS = ["define weapon { power = 1, speed = 5 }", "define weapon.axe { power = 4 }", "define weapon.bow { power = 2 }"];

describe.each([false, true])("what the program publishes of a block written in part, with the built-ins in the story: %s", (seedBuiltinsIntoStory) => {
  const compiled = (...lines: string[]) => {
    const { program } = compileScript(script(...lines), { seedBuiltinsIntoStory });
    expect(errorsOf(program)).toEqual([]);
    return program;
  };

  test.each<[string, string[], object]>([
    ["a definition", [ITEM, "define item.axe { stats { strength = 4 } }"], { strength: 4, luck: 5, deep: { one: 1, two: 2 }, marks: [7, 8] }],
    ["a block of a block", [ITEM, "define item.axe { stats { deep { one = 9 } } }"], { strength: 3, luck: 5, deep: { one: 9, two: 2 }, marks: [7, 8] }],
    ["a definition with a parent", [ITEM, "define item.big { stats { luck = 50 } }", "define item.axe as big { stats { marks = { 9 } } }"], { strength: 3, luck: 50, deep: { one: 1, two: 2 }, marks: [9] }],
    ["a replaced definition", [ITEM, "define item.axe { stats { luck = 6 } }", "replace item.axe { stats { deep = { one = 9 } } }"], { strength: 3, luck: 5, deep: { one: 9, two: 2 }, marks: [7, 8] }],
  ])("of %s is every field", (_name, lines, stats) => {
    const program = compiled(...lines);
    expect(program.context!["item"]!["axe"].stats).toEqual(stats);
    expect(startingContext(program.chunks!)["item"]!["axe"].stats).toEqual(stats);
  });

  test("of a held definition is its name and the fields that the block writes", () => {
    const program = compiled(...WEAPONS, "define soldier { held = weapon.axe, gear { main = weapon.bow, n = 1 } }", "define soldier.kim { held { power = 9 }, gear { main { speed = 6 } } }");
    for (const context of [program.context!, startingContext(program.chunks!)]) {
      expect(context["soldier"]!["kim"]).toMatchObject({
        held: { $type: "weapon", $name: "axe", power: 9 },
        gear: { main: { $type: "weapon", $name: "bow", speed: 6 }, n: 1 },
      });
      expect(context["soldier"]!["kim"].held).not.toHaveProperty("speed");
    }
  });

  test("is one definition alone when the block's definition replaces a changed one", () => {
    const program = compiled(...WEAPONS, "define soldier { held { power = 328 } }", "define soldier.kim { held = weapon.axe }");
    for (const context of [program.context!, startingContext(program.chunks!)]) {
      expect(context["soldier"]!["kim"].held).toEqual({ $type: "weapon", $name: "axe" });
    }
  });

  test("is the table of a variable, alone, in the definitions that the story starts with", () => {
    const { chunks } = compiled("store mine = { strength = 4 }", ITEM, "define item.axe { stats = mine }", "define item.bow { stats { deep = mine } }", "define item.big as axe { sharp = 2 }");
    const { axe, bow, big } = startingContext(chunks!)["item"]!;
    expect(axe.stats).toEqual({ strength: 4 });
    expect(big.stats).toEqual({ strength: 4 });
    expect(bow.stats).toEqual({ strength: 3, luck: 5, deep: { strength: 4 }, marks: [7, 8] });
  });

  test("of a built-in kind is every field", () => {
    const { context } = compiled("define synth.zap { delay { on = true } }");
    const whole = compiled("define synth.zap { volume = 1 }").context!["synth"]!["zap"].delay;
    expect(Object.keys(whole).length).toBeGreaterThan(1);
    expect(context!["synth"]!["zap"].delay).toEqual({ ...whole, on: true });
  });
});

test.each([
  ["a filtered image", "define filteredimage.scene { image = image.room, attributes = { \"day\" } }"],
  ["a layered image", "define layeredimage.scene { assets = { image.room, image.sky } }"],
])("the look of %s names its picture and no kind", (_name, definition) => {
  const { program } = compileScript(`${definition}\nscene start\n  [[show backdrop scene:night]]\n  A.\nend\n`);
  expect(program.context!["filteredimage"]!["scene:night"]).toMatchObject({ $type: "filteredimage", $name: "scene:night", attributes: ["night"] });
  expect(program.context!["filteredimage"]!["scene:night"].image).toEqual({ $name: "scene" });
});

test("a definition whose parent is of another kind has the fields of its own kind's block that its parents leave out", () => {
  const { program } = compileScript(
    script("define animation.character { }", "define character.hero { timing { duration = 7 } }", "define animation.card as hero { timing { delay = 3 } }"),
    { seedBuiltinsIntoStory: true },
  );
  const { $default, card } = startingContext(program.chunks!)["animation"]!;
  expect(card.timing).toEqual({ ...$default.timing, duration: 7, delay: 3 });
  expect(card.target).toEqual($default.target);
});

test("a built-in kind's other fields are read in the story", () => {
  const text = "define synth.zap { delay { on = true } }\ndefine other { length = synth.zap.delay.length, on = synth.zap.delay.on }\nscene start\n  A.\nend\n";
  const { program } = compileScript(text, { seedBuiltinsIntoStory: true });
  const { synth, other } = startingContext(program.chunks!);
  expect(other!["$default"].on).toBe(true);
  expect(other!["$default"].length).toBe(synth!["zap"].delay.length);
  expect(other!["$default"].length).toBeTypeOf("number");
  expect([errorsOf(program), warningsOf(program)]).toEqual([[], []]);
});

describe("a definition that reads a field of a block written in part", () => {
  const missing = (path: string, ...lines: string[]) => {
    const { program } = compileScript(script(ITEM, ...lines, `define other { c = ${path} }`));
    return errorsOf(program).map(([, message]) => message);
  };

  test.each<[string, string]>([
    ["that the block writes", "item.axe.stats.strength"],
    ["that the kind's block writes", "item.axe.stats.luck"],
    ["that a block of the kind's block writes", "item.axe.stats.deep.two"],
  ])("%s has no report", (_name, path) => {
    expect(missing(path, "define item.axe { stats { strength = 4, deep { one = 9 } } }")).toEqual([]);
  });

  test("that the kind's block writes has no report when the block writes numbered items with a gap", () => {
    expect(missing("item.axe.stats.luck", "define item.axe { stats = { [1] = 10, [3] = 30 } }")).toEqual([]);
  });

  test.each<[string, string, string]>([
    ["that neither writes", "item.axe.stats.nope", "define item.axe { stats { strength = 4 } }"],
    ["below a number that the block writes", "item.axe.stats.deep.two", "define item.axe { stats { deep = 4 } }"],
    ["below a list that the block writes", "item.axe.stats.deep.two", "define item.axe { stats { deep = { 1, 2 } } }"],
  ])("%s has one", (_name, path, definition) => {
    expect(missing(path, definition)).toEqual([expect.stringContaining(coded("unresolved-path", { path }))]);
  });
});

describe("an edit", () => {
  const base = script("store mine = { luck = 1 }", "define item.axe as big { stats { strength = 4 } }", "define item.big { stats { luck = 50 } }", ITEM, "define other { c = item.axe.stats.luck }");

  test.each<[string, [string, string][]]>([
    ["of the kind's block", [["luck = 5,", "luck = 6,"], ["luck = 6, ", ""], ["strength = 3, ", "strength = 3, luck = 7, "]]],
    ["of the parent's block", [["{ luck = 50 }", "{ }"], ["{ }", "{ deep { two = 9 } }"]]],
    ["of the definition's block", [["strength = 4", "luck = 4"], ["stats { luck = 4 }", "stats = mine"], ["stats = mine", "stats { }"]]],
    ["that takes the kind's block away and puts it back", [[" stats { strength = 3, luck = 5, deep { one = 1, two = 2 }, marks = { 7, 8 } } ", " "], ["define item { ", "define item { stats { deep { one = 1 } } "]]],
  ])("%s gives what a fresh compile gives", (_name, edits) => {
    const session = programSession(base);
    let text = base;
    for (const [before, after] of edits) {
      text = text.replace(before, after);
      const root = session.edit(before, after);
      const fresh = compileScript(text).program;
      expect(programListing(root), after).toEqual(programListing(fresh.chunks!));
      expect(startingContext(root), after).toEqual(startingContext(fresh.chunks!));
      expect(errorsOf(session.program), after).toEqual(errorsOf(fresh));
    }
  });
});
