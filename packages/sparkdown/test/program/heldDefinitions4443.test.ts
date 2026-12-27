import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { programListing } from "../programListing";
import { compileScript, errorsOf, MAIN_URI, programSession, scriptFiles, warningsOf } from "./programHarness";

vi.setConfig({ testTimeout: 240_000 });

const script = (...lines: string[]) => [...lines, "scene start", "  Got it.", "end", ""].join("\n");

type Context = Record<string, Record<string, any>>;

const startingContext = (root: ProgramRoot) => buildDefinesContext(new ChunkStore().runtimeDefines(root)) as Context;

const contextsOf = (program: SparkProgram, kind: string, name: string) => [
  program.context![kind]![name],
  startingContext(program.chunks!)[kind]![name],
];

const named = ($type: string, $name: string) => ({ $type, $name });

const WEAPONS = ["define weapon { power = 1 }", "define weapon.axe { power = 4 }", "define weapon.bow { power = 2 }"];

describe.each([false, true])("what the program publishes of a held definition, with the built-ins in the story: %s", (seedBuiltinsIntoStory) => {
  const compiled = (...lines: string[]) => {
    const { program } = compileScript(script(...lines), { seedBuiltinsIntoStory });
    expect(errorsOf(program)).toEqual([]);
    return program;
  };

  test("is its name, in a field, a table and a list", () => {
    const program = compiled(
      ...WEAPONS,
      "define soldier { equipped = weapon.axe, gear = { weapon.bow, best = weapon.axe }, list = { weapon.axe, weapon.bow } }",
      "define soldier.kim { equipped = weapon.bow }",
    );
    for (const { $type, $name, ...fields } of contextsOf(program, "soldier", "kim")) {
      expect({ $type, $name }).toEqual(named("soldier", "kim"));
      expect(fields).toEqual({
        equipped: named("weapon", "bow"),
        gear: { 1: named("weapon", "bow"), best: named("weapon", "axe") },
        list: [named("weapon", "axe"), named("weapon", "bow")],
      });
    }
  });

  test("is its name with the fields that blocks changed for the property", () => {
    const program = compiled(
      "define weapon { power = 1, edge { width = 1, length = 8 } }",
      "define weapon.axe { power = 4, edge { width = 2, length = 9 } }",
      "define soldier { equipped = weapon.axe }",
      "define soldier.kim { }",
      "override soldier.kim { equipped { edge { width = 7 } } }",
      "override soldier.kim { equipped { power = 4 } }",
      "override weapon.axe { edge { length = 12 } }",
    );
    expect(startingContext(program.chunks!)["soldier"]!["kim"].equipped).toEqual({
      ...named("weapon", "axe"),
      power: 4,
      edge: { width: 7 },
    });
  });

  test("is the name of a built-in style with the fields that a block changed", () => {
    const program = compiled(
      "define card { store look = style.row }",
      "define card.a { look = style.row }",
      "override card.a { look { opacity = 0.5 } }",
    );
    expect(startingContext(program.chunks!)["card"]!["a"].look).toEqual({ ...named("style", "row"), opacity: 0.5 });
  });

  test.each<[string, (kind: string, axe: string) => string[]]>([
    ["below its kind", (kind, axe) => [kind, axe]],
    ["above its kind", (kind, axe) => [axe, kind]],
  ])("is its name when the property is called like the definition, %s", (_name, order) => {
    const program = compiled(
      ...order("define weapon { axe = weapon.axe, power = 1 }", "define weapon.axe { power = 4 }"),
      "define weapon.bow { power = 2 }",
    );
    for (const name of ["$default", "bow"]) {
      expect(startingContext(program.chunks!)["weapon"]![name].axe).toEqual(named("weapon", "axe"));
    }
  });

  test("is its name when it is a built-in definition, an image of the script or an image file", () => {
    const text = script(
      "define image.sky {",
      '  src = "https://example.com/a.svg"',
      "}",
      "define look { shade = color.red, enter = animation.show, drawn = image.sky, file = image.sea }",
      "define look.day { }",
      "define filteredimage.dusk { image = image.sky }",
      "define animation.mine { target = layer.portrait }",
    );
    const sea = { uri: "inmemory:///sea.png", type: "image", name: "sea", ext: "png", src: "/sea.png" };
    const { program } = compileScript(text, {
      seedBuiltinsIntoStory,
      files: [...scriptFiles({ [MAIN_URI]: text }), sea] as never,
    });
    expect([errorsOf(program), warningsOf(program)]).toEqual([[], []]);
    for (const { shade, enter, drawn, file } of contextsOf(program, "look", "day")) {
      expect([shade, enter, drawn, file]).toEqual([
        named("color", "red"),
        named("animation", "show"),
        named("image", "sky"),
        named("image", "sea"),
      ]);
    }
    for (const { image } of contextsOf(program, "filteredimage", "dusk")) expect(image).toEqual(named("image", "sky"));
    for (const { target } of contextsOf(program, "animation", "mine")) expect(target).toEqual(named("layer", "portrait"));
  });

  test("is no part of a style that the story starts with", () => {
    const program = compiled(
      "define image.sky {",
      '  src = "https://example.com/a.svg"',
      "}",
      "define style.panel {",
      "  opacity = 1",
      "  background_image = image.sky",
      "  (@screen_size(sm)) {",
      "    background_image = image.sky",
      "  }",
      "}",
    );
    expect(program.context!["style"]!["panel"]).toMatchObject({
      background_image: named("image", "sky"),
      "@screen_size(sm)": { background_image: named("image", "sky") },
    });
    expect(startingContext(program.chunks!)["style"]?.["panel"]).toBeUndefined();
  });

  test("is no member of the kind that holds it", () => {
    const program = compiled(...WEAPONS, "define skin { weapon = weapon.axe }", "define skin.red { }");
    const { weapon, skin } = startingContext(program.chunks!);
    expect(Object.keys(weapon!).sort()).toEqual(["$default", "axe", "bow"]);
    expect(Object.keys(skin!).sort()).toEqual(["$default", "red"]);
  });
});

describe("an edit", () => {
  const base = script(
    "define soldier { equipped = weapon.axe }",
    "define soldier.kim { }",
    "define soldier.max { equipped = weapon.bow }",
    ...WEAPONS,
    "define filteredimage.dusk { image = image.sky }",
  );

  test.each<[string, [string, string][]]>([
    ["of the held definition", [["power = 4", "power = 5"], ["power = 5", "power = 4"]]],
    ["of the property", [["equipped = weapon.axe", "equipped = weapon.bow"], ["equipped = weapon.bow }\ndefine soldier.kim", "equipped = 3 }\ndefine soldier.kim"]]],
    ["that removes the held definition and puts it back", [["define weapon.axe { power = 4 }\n", ""], ["define weapon.bow", "define weapon.axe { power = 6 }\ndefine weapon.bow"]]],
    ["that renames it", [["define weapon.axe", "define weapon.ax"], ["define weapon.ax ", "define weapon.axe "]]],
    ["that adds an image the script named before", [["define weapon {", 'define image.sky {\n  src = "https://example.com/a.svg"\n}\ndefine weapon {'], ["define image.sky", "define image.sea"]]],
  ])("%s gives what a fresh compile gives", (_name, edits) => {
    const session = programSession(base);
    let text = base;
    for (const [before, after] of edits) {
      text = text.replace(before, after);
      const root = session.edit(before, after);
      const fresh = compileScript(text).program;
      expect(programListing(root), after).toEqual(programListing(fresh.chunks!));
      expect(startingContext(root), after).toEqual(startingContext(fresh.chunks!));
      expect(warningsOf(session.program), after).toEqual(warningsOf(fresh));
    }
  });
});
