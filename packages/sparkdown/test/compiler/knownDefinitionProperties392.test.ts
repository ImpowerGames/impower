import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { beforeAll, describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { LIST_ITEM } from "../../src/compiler/syntax";
import {
  definedValue,
  finishedProgramView,
  isRecursiveType,
  knownDefinitionProperties,
  suggestedProperty,
} from "../../src/compiler/validators";

const MAIN = "inmemory:///main.sd";
const SCRIPT = `define spell {
  power = 1
  school {
    element = "fire"
  }
  steps {
    {
      word = ""
    }
  }
}

define spell.bolt {
  declare range = 10
  typo = 2
  school {
    declare rank = 1
  }
  declare notes {
    ...
    first = ""
  }
}

define spell.chain as bolt {
  power = 3
}

scene start
  A coin.
end
`;

const definitions = { optionals: DEFAULT_OPTIONAL_DEFINITIONS };

let view: ReturnType<typeof finishedProgramView>;

beforeAll(() => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: SCRIPT, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
  view = finishedProgramView(program, { definitions } as never);
}, 300000);

const known = (type: string, name: string, ...path: string[]) => knownDefinitionProperties(view, type, name, path);
const keys = (type: string, name: string, ...path: string[]) => known(type, name, ...path).properties.map(({ key }) => key);

describe("the properties a definition can have", () => {
  test("are its type's and those every definition above it declares, with who declares each", () => {
    expect(known("spell", "chain").properties.map(({ key, owner, ownedHere }) => ({ key, owner, ownedHere }))).toEqual([
      { key: "power", owner: { type: "spell" }, ownedHere: false },
      { key: "school", owner: { type: "spell" }, ownedHere: false },
      { key: "steps", owner: { type: "spell" }, ownedHere: false },
      { key: "range", owner: { type: "spell", name: "bolt" }, ownedHere: false },
      { key: "notes", owner: { type: "spell", name: "bolt" }, ownedHere: false },
    ]);
  });

  test("mark what the definition itself declares", () => {
    expect(known("spell", "bolt").properties.filter(({ ownedHere }) => ownedHere).map(({ key }) => key)).toEqual(["range", "notes"]);
  });

  test("leave out a property set without `declare`", () => {
    expect(keys("spell", "bolt")).not.toContain("typo");
    expect(keys("spell", "chain")).not.toContain("typo");
  });

  test("are read level by level through blocks and list items", () => {
    expect(keys("spell", "chain", "school")).toEqual(["element", "rank"]);
    expect(keys("spell", "chain", "steps", "0")).toEqual(["word"]);
    expect(known("spell", "chain", "steps").listed).toBe(true);
    expect(known("spell", "chain", "notes")).toMatchObject({ open: true, properties: [{ key: "first" }] });
    expect(known("spell", "chain").open).toBe(false);
  });

  test("are those of the type for a name the script does not define", () => {
    expect(keys("spell", "unwritten")).toEqual(["power", "school", "steps"]);
  });

  test("include the optional ones, and the style properties inside a keyframe at any position", () => {
    expect(keys("color", "anything")).toContain("value");
    expect(keys("animation", "anything", "timing")).toEqual(expect.arrayContaining(["duration", "playback_rate"]));
    for (const at of ["0", "from", "50%"]) {
      expect(keys("animation", "anything", "keyframes", at)).toEqual(expect.arrayContaining(["opacity", "offset"]));
      expect(known("animation", "anything", "keyframes", at).styled).toBe(true);
    }
  });

  test("inside a property of a `morph` or a `texteffect` with a written type are those of that type alone (I-4804)", () => {
    const written = { described: true, listed: false, properties: [], written: { keys: [] } };
    for (const property of ["layers", "keyframes", "clips", "paints"]) expect(known("morph", "anything", property)).toMatchObject(written);
    expect(known("morph", "anything", "layers", "hand").described).toBe(false);
    expect(known("texteffect", "anything", "keyframes")).toMatchObject(written);
    expect(keys("morph", "anything", "rest", "hand")).toEqual(["state"]);
  });

  test("are not described for a type or a level nothing describes", () => {
    expect(known("nowhere", "mine").described).toBe(false);
    expect(known("spell", "chain", "power").described).toBe(false);
    expect(known("spell", "chain", "missing").described).toBe(false);
  });

  test("are not checked for a recursive type", () => {
    expect(isRecursiveType(view, "style")).toBe(true);
    expect(isRecursiveType(view, "spell")).toBe(false);
  });
});

describe("the value a property has before the definition sets it", () => {
  test("is the first one written along the chain, at any depth", () => {
    expect(definedValue(view, "spell", "chain", ["power"])).toBe(1);
    expect(definedValue(view, "spell", "chain", ["range"])).toBe(10);
    expect(definedValue(view, "spell", "chain", ["school", "rank"])).toBe(1);
    expect(definedValue(view, "spell", "chain", ["steps", "0", "word"])).toBe("");
    expect(definedValue(view, "spell", "chain", ["missing", "word"])).toBeUndefined();
  });

  test("is left as it was given, unlike what the checks keep", () => {
    knownDefinitionProperties(view, "color", "anything", []);
    const given = Object.values(DEFAULT_OPTIONAL_DEFINITIONS).flatMap((type) => Object.values(type as object));
    expect(given.length).toBeGreaterThan(0);
    expect(given.filter((value) => typeof value === "object" && Object.isFrozen(value))).toEqual([]);
  });
});

describe("the suggestion for a property that is not known", () => {
  const suggest = (type: string, name: string, key: string, ...path: string[]) =>
    suggestedProperty(view, type, name, path, key);

  test("is the closest one at the same level", () => {
    expect(suggest("spell", "chain", "powr")).toEqual({ key: "power" });
    expect(suggest("spell", "chain", "rnge")).toEqual({ key: "range" });
    expect(suggest("spell", "chain", "elemnt", "school")).toEqual({ key: "element" });
  });

  test("is the place of the one block that has it", () => {
    expect(suggest("spell", "chain", "element")).toEqual({ key: "element", path: ["school", "element"], blocks: ["school"] });
    expect(suggest("animation", "anything", "duration")).toEqual({ key: "duration", path: ["timing", "duration"], blocks: ["timing"] });
  });

  test("is the place inside an item, where a list is written", () => {
    const word = { key: "word", path: ["steps", "0", "word"], blocks: [LIST_ITEM] };
    expect(suggest("spell", "chain", "word", "steps")).toEqual(word);
    expect(suggest("spell", "chain", "wrd", "steps")).toEqual(word);
    expect(suggest("spell", "chain", "power", "steps")).toBeUndefined();
  });

  test("is nothing when no name is near or several blocks have it", () => {
    expect(suggest("spell", "chain", "zzqx")).toBeUndefined();
    expect(suggest("synth", "anything", "strength")).toBeUndefined();
  });
});
