// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";
import { typedDocument } from "./typedCompletionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const DEFINITIONS = `type Shape = { inner: color, held: weapon }

define weapon {
  power = 3
  tint: color = color.red
  shade = color.blue
  poster = image.cat
  bare: color
  maybe: color?
  either: color | weapon
  spare: weapon
  sketch: image
  label: string
  shape: Shape
  layers = {
    { ink = color.red }
  }
  grip {
    wrap: color
  }
}

define weapon.axe {
}

define hero {
  equipped = weapon.axe
  typed: weapon = weapon.axe
  unset: weapon
  loose: weapon?
}

define hero.alice {
}

define ring {
  gem = color.red
  function init(self, given)
    self.gem = given.gem
  end
}

`;

let program: SparkProgram;

const at = (body: string) => complete(DEFINITIONS + body, { program, config });

const inWeapon = (entry: string) => at(`define weapon.sword {\n  ${entry}\n}\n`);

const inHero = (body: string, header = "define hero.bob") => at(`${header} {\n  ${body}\n}\n`);

const made = (code: string) => at(`scene main\n  & local made = ${code}\nend\n`);

const isGeneral = (description: string | undefined) => !["color", "weapon", "image"].includes(description ?? "");

const fitting = ({ items }: ReturnType<typeof complete>) => {
  const general = items.findIndex(({ labelDetails }) => isGeneral(labelDetails?.description));
  return items.slice(0, general < 0 ? items.length : general).map(({ label, textEdit }) => [label, textEdit?.newText]);
};

const names = ({ labels }: ReturnType<typeof complete>) => labels.filter((label) => label !== "declare").sort();

const WEAPON_NAMES = ["power", "tint", "shade", "poster", "bare", "maybe", "either", "spare", "sketch", "label", "shape", "layers", "grip"].sort();

beforeAll(() => {
  program = compileProject(DEFINITIONS, [{ name: "cat", ext: "png", type: "image" }]);
}, 300000);

describe("values inside the table given to `new` (I-4824)", { timeout: 60000 }, () => {
  describe.each([
    ["new weapon({ ", " })"],
    ["new weapon { ", " }"],
    ["new weapon({\n    ", "\n  })"],
    ["new weapon {\n    ", "\n  }"],
    ["new weapon.axe({ ", " })"],
    ["new weapon { power = 2, ", ", label = 'a' }"],
    ["new weapon {\n    ", "\n    power = 2\n  }"],
    ["new weapon { ", " power = 2 }"],
    ["new weapon {\n    ", " -- the color\n    power = 2\n  }"],
    ["new hero({ equipped = { ", " } })"],
    ["new hero({\n    equipped = {\n      ", "\n    }\n  })"],
    ["new hero { typed = { ", " } }"],
    ["new hero { unset = { ", " } }"],
    ["new weapon { ", ""],
  ])("`%s…%s`", (open, close) => {
    it.each([
      ["tint = @1", "red", "color.red"],
      ["tint = r@1", "red", "color.red"],
      ["tint = r@1ed", "red", "color.red"],
      ["tint =@1", "red", " color.red"],
      ["shade = @1", "red", "color.red"],
      ["poster = @1", "cat", "image.cat"],
      ["bare = @1", "red", "color.red"],
      ["spare = @1", "axe", "weapon.axe"],
      ["grip = { wrap = @1 }", "red", "color.red"],
      ["shape = { inner = @1 }", "red", "color.red"],
      ["layers = { { ink = @1 } }", "red", "color.red"],
    ])("offers for `%s` first what a definition of the kind offers", (entry, label, text) => {
      const control = fitting(inWeapon(entry));
      expect(control).toContainEqual([label, text]);
      const found = made(open + entry + close);
      expect(fitting(found)).toEqual(control);
      if (!entry.endsWith("ed")) expect(found.labels).toEqual(expect.arrayContaining(["hero", "math"]));
    });
  });

  it.each(["power = @1", "label = @1"])("offers only the general names for `%s`", (entry) => {
    const { labels } = made(`new weapon { ${entry} }`);
    expect(labels).not.toContain("red");
    expect(labels).toEqual(expect.arrayContaining(["weapon", "true", "math"]));
  });

  it.each([
    "tint = a or @1",
    "tint = @1 or a",
    "tint = pick(@1)",
    "tint = color.@1",
    "tint = 3@1",
    "tint = { @1 }",
  ])("offers no colors by their names in `%s`", (entry) => {
    expect(made(`new weapon { ${entry} }`).items.filter(({ textEdit }) => textEdit?.newText === "color.red")).toEqual([]);
  });

  it("changes nothing for a kind with an init", () => {
    expect(made("new ring { gem = @1 }").labels).not.toContain("red");
  });

  it.each([
    ["a story line", "scene main\n  It is {(new weapon { tint = @1 }).power}.\nend\n"],
    ["a store", "store a = new weapon { tint = @1 }\n"],
    ["a function", "function main()\n  return new weapon { tint = @1 }\nend\n"],
    ["a function of a definition", "define tool {\n  function made()\n    return new weapon { tint = @1 }\n  end\n}\n"],
    ["a value of a definition", "define tool {\n  held = new weapon { tint = @1 }\n}\n"],
    ["a value of a definition, with a word", "define tool {\n  held = new weapon({ tint = r@1 })\n}\n"],
  ])("offers the values in %s", (_, body) => {
    const { labels } = at(body);
    expect(labels[0]).toBe("red");
    expect(labels).toEqual(expect.arrayContaining(["hero", "math"]));
  });

  it.each(["text_align = @1", 'text_color = "@1"', 'text_color = "r@1ed"', 'transition_property = "opacity, @1"'])(
    "offers a style's own values, in quotes too: `%s`",
    (entry) => {
      const control = at(`override style.card {\n  ${entry}\n}\n`).items.map(({ label, textEdit }) => [label, textEdit?.newText]);
      expect(control.length).toBeGreaterThan(0);
      const found = made(`new style { ${entry} }`).items.map(({ label, textEdit }) => [label, textEdit?.newText]);
      expect(found.slice(0, control.length)).toEqual(control);
    },
  );

  it("keeps the values first beside the type checker's answer", async () => {
    const typed = "define weapon {\n  tint: color = color.red\n}\ndefine hero {\n  held = weapon.axe\n}\ndefine weapon.axe {\n}\n";
    for (const table of ["weapon({ tint = @1 })", "weapon {\n    tint = @1\n  }", "hero({ held = { tint = @1 } })"]) {
      const { labels, items, accept } = await (await typedDocument(`${typed}scene main\n  & local made = new ${table}\nend\n`)).at("1");
      const colors = items.findIndex(({ labelDetails }) => labelDetails?.description !== "color");
      expect(labels[0], table).toBe("red");
      expect(colors, table).toBeGreaterThan(100);
      expect(labels.slice(colors), table).toEqual(expect.arrayContaining(["true", "weapon", "math"]));
      expect(items.slice(colors).filter(({ labelDetails }) => labelDetails?.description === "color"), table).toEqual([]);
      expect(accept("red"), table).toContain("tint = color.red¦");
    }
  });
});

describe("a property written with a type and no value (I-4825)", { timeout: 60000 }, () => {
  it.each(["bare = @1", "bare = r@1", "maybe = @1", "grip {\n    wrap = @1\n  }", "shape = {\n    inner = @1\n  }"])("offers the colors for `%s`", (entry) => {
    expect(fitting(inWeapon(entry))).toEqual(fitting(inWeapon(entry.replace(/\w+ = (r?@1)/, "tint = $1").replace(/^(?:grip|shape =) \{\s+(.*)\s+\}$/, "$1"))));
    expect(inWeapon(entry).labels[0]).toBe("red");
  });

  it("offers the definitions of each kind the type names, and none for a plain word", () => {
    expect(fitting(inWeapon("either = @1"))).toEqual(expect.arrayContaining([["red", "color.red"], ["axe", "weapon.axe"]]));
    expect(fitting(inWeapon("spare = @1"))).toEqual([["axe", "weapon.axe"]]);
    expect(fitting(inWeapon("sketch = @1"))).toEqual([["cat", "image.cat"]]);
    expect(inWeapon("label = @1").labels).not.toContain("red");
  });

  it("does not offer the definition being written", () => {
    expect(fitting(at("define weapon.axe {\n  spare = @1\n}\n"))).toEqual([]);
  });

  it.each(["override weapon.axe", "override weapon"])("offers the colors in `%s`", (header) => {
    expect(at(`${header} {\n  bare = @1\n}\n`).labels[0]).toBe("red");
  });

  it("offers the colors where the type is written, before the value is", () => {
    const text = (cursor: string) => `define crown {\n  jewel: color = ${cursor}\n}\n`;
    expect(complete(text("@1"), { program: compileProject(text("")), config }).labels[0]).toBe("red");
  });

  describe.each(["define hero.bob", "override hero.alice", "override hero"])("in `%s`", (header) => {
    it.each([
      ["unset {", "}"],
      ["unset = {", "}"],
      ["loose {", "}"],
    ])("a block `%s` has the names and the values of the kind", (open, close) => {
      const inBlock = (entry: string) => inHero(`${open}\n    ${entry}\n  ${close}`, header);
      for (const typed of ["@1", "p@1"]) {
        expect(names(inBlock(typed)), typed).toEqual(WEAPON_NAMES);
        expect(inBlock(typed).labels.includes("declare"), typed).toBe(!open.includes("="));
      }
      expect(fitting(inBlock("tint = @1"))).toEqual(fitting(inWeapon("tint = @1")));
      expect(inBlock("bare = @1").labels[0]).toBe("red");
    });
  });

  it("a table for it given to `new` has the names of the kind", () => {
    expect(names(made("new hero({ unset = { @1 } })"))).toEqual(WEAPON_NAMES);
  });

  it("a table type gives its names", () => {
    expect(names(inWeapon("shape = {\n    @1\n  }"))).toEqual(["held", "inner"]);
    expect(names(inWeapon("shape = {\n    held = {\n      @1\n    }\n  }"))).toEqual(WEAPON_NAMES);
  });
});
