// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";
import { typedDocument } from "./typedCompletionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const DEFINITIONS = `type Colors = { color }

type Dyes = { [string]: color }

define weapon {
  power = 3
  tint: color = color.red
  many: { color }
  filled: { color } = { color.red }
  maybe: { color }?
  alias: Colors
  deep: { { color } }
  mixed: { color | weapon }
  either: { color } | weapon
  spares: { weapon }
  sketches: { image }
  shape: { inner: { color } }
  parts: { { ink: color } }
  words: { string }
  plain = { color.red }
  grip {
    wraps: { color }
    paints: { [string]: color }
  }
  named: { [string]: color }
  begun: { [string]: color } = { first = color.red }
  dyes: Dyes
  perhaps: { [string]: color }?
  allies: { [string]: weapon }
  sized: { size: number, [string]: color }
  open: { [string]: color } | weapon
  notes: { [string]: string }
  trim: { ink: color, size: number }
}

define weapon.axe {
}

define hero {
  held: weapon
}

`;

const FACE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
<g data-name="lips mouth.closed default" id="m-closed"/>
<g data-name="lips mouth.open" id="m-open"/>
</svg>`;

let program: SparkProgram;

const at = (body: string) => complete(DEFINITIONS + body, { program, config });

const made = (code: string) => at(`scene main\n  & local made = ${code}\nend\n`);

const inWeapon = (entry: string, header = "define weapon.sword") => at(`${header} {\n  ${entry}\n}\n`);

const inserted = ({ items }: ReturnType<typeof complete>) => items.map(({ label, textEdit }) => [label, textEdit?.newText]);

const COLOR_KIND = "color";

const colorsFirst = ({ items }: ReturnType<typeof complete>) => {
  const other = items.findIndex(({ labelDetails }) => labelDetails?.description !== COLOR_KIND);
  return items.slice(0, other < 0 ? items.length : other).map(({ label, textEdit }) => [label, textEdit?.newText]);
};

beforeAll(() => {
  program = compileProject(DEFINITIONS, [{ name: "cat", ext: "png", type: "image" }]);
  const images = program.context!["image"] as Record<string, unknown>;
  images["bunny"] = { $type: "image", $name: "bunny", uri: "file:///bunny.svg", attribute_vocabulary: buildSVGAttributeVocabulary(FACE) };
}, 300000);

describe("entries of a list with a written type (I-4878)", { timeout: 60000 }, () => {
  describe.each<[string, (entry: string) => ReturnType<typeof complete>]>([
    ["define weapon.sword { … }", (entry) => inWeapon(entry)],
    ["override weapon.axe { … }", (entry) => inWeapon(entry, "override weapon.axe")],
    ["override weapon { … }", (entry) => inWeapon(entry, "override weapon")],
    ["new weapon({ … })", (entry) => made(`new weapon({ ${entry} })`)],
    ["new weapon { … }", (entry) => made(`new weapon { ${entry} }`)],
    ["new weapon.axe({\n … })", (entry) => made(`new weapon.axe({\n    ${entry}\n  })`)],
    ["new hero({ held = { … } })", (entry) => made(`new hero({ held = { ${entry} } })`)],
  ])("in `%s`", (_, inPlace) => {
    it.each([
      "many = { @1 }",
      "many = {@1}",
      "many = { r@1 }",
      "many = { r@1ed }",
      "many = {\n    @1\n  }",
      "many = {\n    r@1\n  }",
      "many = { color.blue, @1 }",
      "many = { color.blue, r@1 }",
      "many = {\n    color.blue,\n    @1\n  }",
      "many = { @1, color.blue }",
      "many = { color.blue; @1; color.green }",
      "many = { [1] = @1 }",
      "many = { [1] = r@1 }",
      "many = { [1] = r@1ed }",
      "many = {\n    [1] = @1\n  }",
      "many = { [1] = color.blue, [2] = @1 }",
      "many = { [1] = @1, [2] = color.blue }",
      "named = { a = @1 }",
      "named = { a = r@1 }",
      "named = { a = r@1ed }",
      'named = { ["a"] = @1 }',
      'named = { ["a"] = r@1 }',
      'named = { ["a b"] = @1 }',
      'named = { ["0"] = @1 }',
      'named = { ["0"] = r@1 }',
      'named = { ["1"] = @1 }',
      'sized = { ["0"] = @1 }',
      "named = {\n    a = @1\n  }",
      "named = {\n    a = color.blue,\n    b = r@1\n  }",
      "named = { a = @1, b = color.blue }",
      'named = {\n    ["a"] = @1,\n    b = color.blue\n  }',
      "begun = { first = @1 }",
      "begun = { second = @1 }",
      "dyes = { a = @1 }",
      "perhaps = { a = @1 }",
      "sized = { a = @1 }",
      "open = { a = @1 }",
      "grip = { paints = { a = @1 } }",
      "filled = { @1 }",
      "maybe = { @1 }",
      "alias = { @1 }",
      "deep = { { @1 } }",
      "either = { @1 }",
      "grip = { wraps = { @1 } }",
      "shape = { inner = { @1 } }",
    ])("offers for `%s` first what the type of an entry holds, then the general names", (entry) => {
      const control = colorsFirst(inPlace("tint = @1"));
      expect(control).toContainEqual(["red", "color.red"]);
      const found = inPlace(entry);
      expect(colorsFirst(found)).toEqual(control);
      if (!entry.includes("@1ed")) expect(found.labels).toEqual(expect.arrayContaining(["weapon", "math"]));
    });

    it("offers the definitions of the kind an entry holds", () => {
      expect(inserted(inPlace("mixed = { @1 }"))).toContainEqual(["red", "color.red"]);
      expect(inserted(inPlace("sketches = { @1 }"))[0]).toEqual(["cat", "image.cat"]);
    });

    it("offers the names of the other type beside the values", () => {
      for (const entry of ["either = { @1 }", "either = { p@1 }", "either = { color.blue, @1 }"]) {
        const { labels } = inPlace(entry);
        expect(labels[0], entry).toBe("red");
        expect(labels, entry).toEqual(expect.arrayContaining(["power", "tint", "weapon", "math"]));
      }
      const { labels } = inPlace("either = { p@1 = 3 }");
      expect(labels).toEqual(expect.arrayContaining(["power", "tint"]));
      expect(labels).not.toContain("red");
    });

    it.each([
      "plain = { @1 }",
      "plain = { r@1 }",
      "words = { r@1 }",
      "parts = { @1 }",
      "deep = { @1 }",
      "many = { color.blue @1 }",
      "many = { a or @1 }",
      "many = { pick(@1) }",
      "many = { color.@1 }",
      "many = { 3@1 }",
      "many = { r@1 = 3 }",
      "many = { { @1 } }",
      "many = { [1]@1 = color.blue }",
      "many = { [1] = a or @1 }",
      "plain = { [1] = @1 }",
      "named = { @1 }",
      "named = { r@1 }",
      "named = { r@1 = 3 }",
      "named = { a@1 = color.blue }",
      "named = { a = b or @1 }",
      "named = { a = pick(@1) }",
      "named = { a = color.@1 }",
      "named = { [1] = @1 }",
      "named = { [0] = @1 }",
      "sized = { size = @1 }",
      "notes = { a = @1 }",
    ])("offers no colors by their names for `%s`", (entry) => {
      expect(inserted(inPlace(entry)).filter(([, text]) => text === "color.red")).toEqual([]);
    });

    it.each(["many = { r@1ed }", "many = { [1] = r@1ed }", "named = { a = r@1ed }"])("replaces the whole word: `%s`", (entry) => {
      const red = inPlace(entry).items.find(({ label }) => label === "red");
      const { start, end } = (red!.textEdit as { range: { start: { character: number }; end: { character: number } } }).range;
      expect(end.character - start.character).toBe(3);
    });

    it.each(["many = { [1] =@1 }", "named = { a =@1 }"])("puts a space after `=`: `%s`", (entry) => {
      expect(inserted(inPlace(entry))[0]).toEqual(["red", " color.red"]);
    });
  });

  it("offers the definitions of a declared kind for a name or a number", () => {
    for (const entry of ["allies = { a = @1 }", 'allies = { ["a"] = @1 }', "spares = { [1] = @1 }"]) {
      for (const found of [inWeapon(entry), made(`new weapon({ ${entry} })`), made(`new weapon { ${entry} }`)]) {
        expect(inserted(found)[0], entry).toEqual(["axe", "weapon.axe"]);
      }
    }
  });

  it.each(["trim = { ink = @1, size = 1 }", "trim = { ink = @1; size = 1 }", "trim = {\n    ink = @1,\n    size = 1\n  }"])("completes a value that is still missing before a separator: `%s`", (entry) => {
    expect(inserted(inWeapon(entry))).toEqual(inserted(inWeapon("tint = @1")));
    expect(inserted(inWeapon(entry.replace("@1,", ", @1").replace("@1;", "; @1")))).not.toContainEqual(["red", "color.red"]);
  });

  it("offers the definitions of a declared kind", () => {
    for (const found of [inWeapon("spares = { @1 }"), made("new weapon({ spares = { @1 } })"), made("new weapon { spares = { @1 } }")]) {
      expect(inserted(found)[0]).toEqual(["axe", "weapon.axe"]);
    }
    expect(inserted(inWeapon("spares = { @1 }", "define weapon.axe"))).not.toContainEqual(["axe", "weapon.axe"]);
  });

  it.each(["many {\n    @1\n  }", "many {\n    r@1\n  }", "many {\n    color.blue\n    @1\n  }", "many {\n    [1] = @1\n  }", "many {\n    [1] = r@1\n  }", "named {\n    a = @1\n  }", "named {\n    a = r@1\n  }", 'named {\n    ["a"] = @1\n    b = color.blue\n  }', "grip {\n    wraps {\n      @1\n    }\n  }", "grip {\n    wraps = { @1 }\n  }"])(
    "offers the values in a block of a define: `%s`",
    (entry) => {
      expect(colorsFirst(inWeapon(entry))).toEqual(colorsFirst(inWeapon("tint = @1")));
    },
  );

  it("changes nothing for a name before `=` in a block", () => {
    expect(inWeapon("many {\n    r@1 = 3\n  }").labels).not.toContain("red");
  });

  it("offers the values where the type is written", () => {
    const text = (cursor: string) => `define crown {\n  jewels: { color } = { ${cursor} }\n}\n`;
    expect(complete(text("@1"), { program: compileProject(text("")), config }).labels[0]).toBe("red");
  });

  it("offers a local name in a list that may also be a definition", async () => {
    const body = (cursor: string) => `define weapon {\n  power = 3\n  either: { color } | weapon\n}\nscene main\n  & local favorite = color.red\n  & local made = new weapon({ either = { ${cursor} } })\nend\n`;
    for (const cursor of ["@1", "f@1"]) {
      const { labels } = await (await typedDocument(body(cursor))).at("1");
      expect(labels[0], cursor).toBe("red");
      expect(labels, cursor).toEqual(expect.arrayContaining(["power", "favorite", "math"]));
    }
  });

  it("keeps the values first beside the type checker's answer", async () => {
    const typed = "define weapon {\n  many: { color }\n  named: { [string]: color }\n}\n";
    for (const table of ["weapon({ many = { @1 } })", "weapon({ many = { [1] = @1 } })", "weapon({ named = { a = @1 } })", 'weapon({ named = { ["a"] = r@1 } })', "weapon { many = { @1 } }", "weapon {\n    many = {\n      color.blue,\n      @1\n    }\n  }"]) {
      const { labels, items, accept } = await (await typedDocument(`${typed}scene main\n  & local made = new ${table}\nend\n`)).at("1");
      const others = items.findIndex(({ labelDetails }) => labelDetails?.description !== COLOR_KIND);
      expect(labels[0], table).toBe("red");
      expect(others, table).toBeGreaterThan(100);
      expect(labels.slice(others), table).toEqual(expect.arrayContaining(["true", "nil", "weapon", "math"]));
      expect(accept("red"), table).toContain("color.red¦");
    }
  });
});

describe("a morph's keyword values in the table given to `new` (I-4879)", { timeout: 60000 }, () => {
  const inMorph = (entry: string) => at(`define morph.wave {\n  ${entry}\n}\n`);

  const QUOTED = [
    "blend = @1",
    "method = @1",
    "fallback = @1",
    "depth = @1",
    "timing = { trigger = @1 }",
    "timing = { trigger = s@1 }",
    "timing = { trigger = s@1peech }",
    "timing = { trigger =@1 }",
    "timing = {\n    trigger = @1\n  }",
    "timing = { duration = 1, trigger = @1 }",
    "timing = { trigger = @1, duration = 1 }",
    'timing = { trigger = "@1" }',
    'timing = { trigger = "s@1" }',
    "timing = { trigger = '@1' }",
    "timing = { sync = @1 }",
    "timing = { easing = @1 }",
    'timing = { easing = "ease-@1" }',
    "timing = { iterations = @1 }",
    "timing = { direction = @1 }",
    "layers = { lids = { blend = @1 } }",
    "layers = { lids = { method = @1 } }",
    "layers = { lids = { fallback = @1 } }",
    "layers = { lids = { partner = @1 } }",
    "layers = { lids = { partner = { @1 } } }",
    "when = @1",
    'when = "eyes.@1"',
    "unless = { @1 }",
    'unless = { "eyes.open", "@1" }',
    "keyframes = { { eyes = { state = @1 } } }",
    'keyframes = { { eyes = { state = "@1" } } }',
    "keyframes = { { eyes = { state = 'open' } } }, clips = { { targets = { @1 } } }",
    "keyframes = { { eyes = { state = 'open' } } }, clips = { { between = { l@1 } } }",
    "keyframes = { { eyes = { state = 'open' } } }, paints = { { targets = { @1 } } }",
  ];

  describe.each([
    ["new morph({ ", " })"],
    ["new morph { ", " }"],
    ["new morph({\n    ", "\n  })"],
  ])("`%s…%s`", (open, close) => {
    it.each(QUOTED)("offers for `%s` first what a define offers", (entry) => {
      const control = inserted(inMorph(entry));
      expect(control.length).toBeGreaterThan(0);
      const found = inserted(made(open + entry + close));
      expect(found.slice(0, control.length)).toEqual(control);
      const isQuoted = /["'][^"' ]*@1/.test(entry);
      if (isQuoted) expect(found).toEqual(control);
      else if (!entry.includes("@1peech")) expect(found).toContainEqual(["weapon", undefined]);
    });
  });

  it("offers the keyword at the top level too, in quotes", () => {
    expect(inserted(made("new morph({ trigger = @1 })")).slice(0, 3)).toEqual([["appear", '"appear"'], ["speech", '"speech"'], ["change", '"change"']]);
  });

  it("writes `default` as a boolean, which a morph requires", () => {
    const booleans = [["true", "true"], ["false", "false"]];
    expect(inserted(inMorph("default = @1"))).toEqual(booleans);
    expect(inserted(made("new morph({ default = @1 })")).slice(0, 2)).toEqual(booleans);
    expect(inserted(inMorph("default =@1"))).toEqual([["true", " true"], ["false", " false"]]);
    expect(inMorph('default = "@1"').labels).toEqual([]);
    expect(made('new morph({ default = "@1" })').labels).toEqual([]);
  });

  it("still offers the property names", () => {
    expect(made("new morph({ @1 })").labels).toEqual(expect.arrayContaining(["blend", "timing"]));
    expect(made("new morph({ timing = { @1 } })").labels).toEqual(expect.arrayContaining(["trigger", "duration"]));
    for (const list of ["clips = { { @1 } }", "paints = { { @1 } }", "replay = { { @1 } }"]) {
      const names = inMorph(list).labels;
      expect(names.length, list).toBeGreaterThan(0);
      expect(made(`new morph({ ${list} })`).labels, list).toEqual(names);
    }
  });

  it("keeps the keywords first beside the type checker's answer", async () => {
    for (const [table, line] of [
      ["morph({ timing = { trigger = @1 } })", 'trigger = "speech"¦'],
      ["morph {\n    timing = {\n      trigger = @1\n    }\n  }", 'trigger = "speech"¦'],
      ['morph({ timing = { trigger = "@1" } })', 'trigger = "speech¦"'],
    ] as const) {
      const { labels, accept } = await (await typedDocument(`scene main\n  & local made = new ${table}\nend\n`)).at("1");
      expect(labels.slice(0, 3), table).toEqual(["appear", "speech", "change"]);
      expect(accept("speech"), table).toContain(line);
    }
  });
});
