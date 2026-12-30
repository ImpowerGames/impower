// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete, type CompletionAt } from "./completionHarness";
import { typedDocument } from "./typedCompletionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const COMPILE_LIMIT = 300_000;
const LIMIT = 60_000;

afterEach(() => new Promise((resolve) => setImmediate(resolve)));

const inserted = ({ items }: CompletionAt) => items.map(({ label, textEdit }) => [label, textEdit?.newText]);

const colorsFirst = ({ items }: CompletionAt) => {
  const other = items.findIndex(({ labelDetails }) => labelDetails?.description !== "color");
  return items.slice(0, other < 0 ? items.length : other).map(({ label, textEdit }) => [label, textEdit?.newText]);
};

const colorsIn = (found: CompletionAt) => inserted(found).filter(([, text]) => text?.trim() === "color.red");

const block = (header: string, ...lines: string[]) => [`${header} {`, ...lines.map((line) => `  ${line}`), "}", ""].join("\n");

const scene = (code: string) => `scene main\n  & local made = ${code}\nend\n`;

describe("values under a new key of a map (I-4899)", { timeout: LIMIT }, () => {
  const MAPS = `type Palette = { [string]: { color } }

define weapon {
  tint: color = color.red
  dict: { [string]: { color } }
  begun: { [string]: { color } } = { first = { color.red } }
  pal: Palette
  perhaps: { [string]: { color } }?
  grid: { [string]: { [string]: color } }
  boxes: { [string]: { ink: color, size: number } }
  held: { [string]: weapon }
  racks: { [string]: { weapon } }
  plain = { a = { color.red } }
  grip {
    paints: { [string]: { color } }
  }
}

define weapon.axe {
}

define hero {
  arm: weapon
}

`;

  let program: SparkProgram;

  const at = (body: string) => complete(MAPS + body, { program, config });

  beforeAll(() => {
    program = compileProject(MAPS);
  }, COMPILE_LIMIT);

  describe.each<[string, (entry: string) => CompletionAt]>([
    ["define weapon.sword { … }", (entry) => at(block("define weapon.sword", entry))],
    ["override weapon.axe { … }", (entry) => at(block("override weapon.axe", entry))],
    ["override weapon { … }", (entry) => at(block("override weapon", entry))],
    ["new weapon({ … })", (entry) => at(scene(`new weapon({ ${entry} })`))],
    ["new weapon { … }", (entry) => at(scene(`new weapon { ${entry} }`))],
    ["new weapon.axe({\n … })", (entry) => at(scene(`new weapon.axe({\n    ${entry}\n  })`))],
    ["new hero({ arm = { … } })", (entry) => at(scene(`new hero({ arm = { ${entry} } })`))],
  ])("in `%s`", (_, inPlace) => {
    it.each([
      "dict = { a = { @1 } }",
      "dict = { a = { r@1 } }",
      "dict = { a = { color.blue, @1 } }",
      "dict = { a = { [1] = @1 } }",
      'dict = { ["a b"] = { @1 } }',
      "dict = {\n    a = {\n      @1\n    }\n  }",
      "dict = { a = { color.red }, b = { @1 } }",
      "begun = { first = { @1 } }",
      "begun = { second = { @1 } }",
      "pal = { a = { @1 } }",
      "perhaps = { a = { @1 } }",
      "grid = { a = { b = @1 } }",
      "grid = { a = { b = r@1 } }",
      "boxes = { a = { ink = @1 } }",
      "boxes = { a = { size = 1, ink = @1 } }",
      "grip = { paints = { a = { @1 } } }",
    ])("offers the colors first, then the general names: `%s`", (entry) => {
      const control = colorsFirst(inPlace("tint = @1"));
      expect(control).toContainEqual(["red", "color.red"]);
      const found = inPlace(entry);
      expect(colorsFirst(found)).toEqual(control);
      expect(found.labels).toEqual(expect.arrayContaining(["weapon", "math"]));
    });

    it.each([
      "boxes = { a = { size = @1 } }",
      "boxes = { a = @1 }",
      "dict = { a = @1 }",
      "grid = { a = { @1 } }",
      "plain = { b = { @1 } }",
      "dict = { a = { color.@1 } }",
    ])("offers no colors by their names: `%s`", (entry) => {
      expect(colorsIn(inPlace(entry))).toEqual([]);
    });
  });

  it("offers the definitions of a declared kind", () => {
    for (const entry of ["held = { a = @1 }", "racks = { a = { @1 } }"]) {
      for (const found of [at(block("define weapon.sword", entry)), at(scene(`new weapon({ ${entry} })`)), at(scene(`new weapon { ${entry} }`))]) {
        expect(inserted(found)[0], entry).toEqual(["axe", "weapon.axe"]);
      }
    }
  });

  it("offers the names of the properties of a new entry", () => {
    for (const found of [at(block("define weapon.sword", "boxes = { a = { @1 } }")), at(scene("new weapon({ boxes = { a = { @1 } } })"))]) {
      expect(found.labels).toEqual(expect.arrayContaining(["ink", "size"]));
    }
  });
});

describe("the value of a new name below a typed mark (I-4898)", { timeout: LIMIT }, () => {
  const MARKS = `define hero {
  tint: color = color.red
  stats {
    ...: color
    base = color.red
  }
  counts {
    ...: number
  }
  loose {
    ...
  }
  shut {
    size = 1
  }
}

define hero.kim {
}

define bag {
  ...: color
}

`;

  let program: SparkProgram;

  const at = (body: string) => complete(MARKS + body, { program, config });

  const control = () => colorsFirst(at(block("define hero.bob", "tint = @1")));

  beforeAll(() => {
    program = compileProject(MARKS);
    expect(control()).toContainEqual(["red", "color.red"]);
  }, COMPILE_LIMIT);

  it.each<[string, string]>([
    ["a block of a define", block("define hero.bob", "stats {", "  b = @1", "}")],
    ["a word that is begun", block("define hero.bob", "stats {", "  b = r@1", "}")],
    ["a name in brackets", block("define hero.bob", "stats {", '  ["b c"] = @1', "}")],
    ["a name beside others", block("define hero.bob", "stats {", "  a = color.blue", "  b = @1", "  c = color.blue", "}")],
    ["a table of a define", block("define hero.bob", "stats = { b = @1 }")],
    ["an `override` of a definition", block("override hero.kim", "stats {", "  b = @1", "}")],
    ["an `override` of the kind", block("override hero", "stats {", "  b = @1", "}")],
    ["`new hero({ … })`", scene("new hero({ stats = { b = @1 } })")],
    ["`new hero { … }`", scene("new hero { stats = { b = @1 } }")],
    ["`new hero.kim({ … })` over several lines", scene("new hero.kim({\n    stats = {\n      b = r@1\n    }\n  })")],
    ["the top of a define", block("define bag.big", "third = @1")],
    ["the top of an `override`", block("override bag", "third = @1")],
    ["the top of the table given to `new`", scene("new bag({ third = @1 })")],
  ])("offers the colors first, then the general names, in %s", (_, body) => {
    const found = at(body);
    expect(colorsFirst(found)).toEqual(control());
    expect(found.labels).toEqual(expect.arrayContaining(["hero", "math"]));
  });

  it.each([
    ["counts", block("define hero.bob", "counts {", "  b = @1", "}")],
    ["loose", block("define hero.bob", "loose {", "  b = @1", "}")],
    ["shut", block("define hero.bob", "shut {", "  b = @1", "}")],
    ["counts in `new`", scene("new hero({ counts = { b = @1 } })")],
    ["loose in `new`", scene("new hero({ loose = { b = @1 } })")],
    ["shut in `new`", scene("new hero({ shut = { b = @1 } })")],
  ])("offers no colors by their names where no mark of the level names them: %s", (_, body) => {
    expect(colorsIn(at(body))).toEqual([]);
  });
});

describe("the mark that types a name (I-4898)", { timeout: LIMIT }, () => {
  const stats = (header: string, ...lines: string[]) => block(header, "stats {", ...lines.map((line) => `  ${line}`), "}");
  const COLOR = "...: color";
  const NUMBER = "...: number";
  const KIND = stats("define hero", "...");
  const BOB = block("define hero.bob");

  const isOfferedColors = (text: (line: string) => string, line: string, written: string) => {
    const program = compileProject(text(written));
    const { labels } = complete(text(line), { program, config });
    expect(labels).toEqual(expect.arrayContaining(["hero", "math"]));
    return labels[0] === "red";
  };

  it.each<[string, boolean, (line: string) => string]>([
    ["a parent's mark, below the kind's `...`", true, (line) => KIND + stats("define hero.bob", COLOR) + stats("define hero.cat as bob", line)],
    ["the mark of a definition that is no parent", false, (line) => KIND + stats("define hero.bob", COLOR) + stats("define hero.cat", line)],
    ["the kind's mark before a parent's", true, (line) => stats("define hero", COLOR) + stats("define hero.bob", NUMBER) + stats("define hero.cat as bob", line)],
    ["the kind's mark before a parent's, of the other type", false, (line) => stats("define hero", NUMBER) + stats("define hero.bob", COLOR) + stats("define hero.cat as bob", line)],
    ["the kind's mark before the definition's own", true, (line) => stats("define hero", COLOR) + stats("define hero.bob", NUMBER, line)],
    ["the kind's mark before the definition's own, of the other type", false, (line) => stats("define hero", NUMBER) + stats("define hero.bob", COLOR, line)],
    ["the definition's own mark, on a line above", true, (line) => KIND + stats("define hero.bob", COLOR, line)],
    ["the definition's own mark, on a line below", true, (line) => KIND + stats("define hero.bob", line, COLOR)],
    ["the mark of an `override` of the kind", true, (line) => KIND + stats("override hero", COLOR) + stats("define hero.cat", line)],
    ["the mark of an `override` that changes the definition later", false, (line) => KIND + stats("define hero.bob", line) + stats("override hero.bob", COLOR)],
    ["the mark of an earlier `override`", true, (line) => KIND + BOB + stats("override hero.bob", COLOR) + stats("override hero.bob", line)],
    ["the first of two `override` blocks with a mark", true, (line) => KIND + BOB + stats("override hero.bob", COLOR) + stats("override hero.bob", NUMBER) + stats("override hero.bob", line)],
    ["the first of two `override` blocks with a mark, of the other type", false, (line) => KIND + BOB + stats("override hero.bob", NUMBER) + stats("override hero.bob", COLOR) + stats("override hero.bob", line)],
    ["the first of two `override` blocks with a mark at the top", false, (line) => block("define hero", "...") + block("override hero", NUMBER) + block("override hero", COLOR) + block("define hero.cat", line)],
  ])("is the same for a new name and for a property of the definition: %s", (_, expected, text) => {
    expect(isOfferedColors(text, "b = @1", ""), "a new name").toBe(expected);
    expect(isOfferedColors(text, "declare b = @1", "declare b = 1"), "a property").toBe(expected);
  }, COMPILE_LIMIT);

  it("holds from its own block on for a property, which keeps the type it had", () => {
    const text = (line: string) => KIND + BOB + stats("override hero.bob", line) + stats("override hero.bob", COLOR);
    expect(isOfferedColors(text, "declare b = @1", "declare b = 1")).toBe(false);
    expect(isOfferedColors(text, "b = @1", "")).toBe(true);
  }, COMPILE_LIMIT);
});

describe("the values stay first beside the type checker's answer (I-4900)", { timeout: LIMIT }, () => {
  it.each([
    "weapon({ dict = { a = { @1 } } })",
    "weapon { dict = { a = { r@1 } } }",
    "weapon({ boxes = { a = { ink = @1 } } })",
    "weapon({ stats = { b = @1 } })",
    "weapon {\n    stats = {\n      b = r@1\n    }\n  }",
  ])("`new %s`", async (table) => {
    const kind = block("define weapon", "dict: { [string]: { color } }", "boxes: { [string]: { ink: color } }", "stats {", "  ...: color", "}");
    const { labels, accept } = await (await typedDocument(kind + scene(`new ${table}`))).at("1");
    expect(labels[0]).toBe("red");
    if (!table.includes("r@1")) expect(labels).toEqual(expect.arrayContaining(["weapon", "math"]));
    expect(accept("red")).toContain("color.red¦");
  });
});
