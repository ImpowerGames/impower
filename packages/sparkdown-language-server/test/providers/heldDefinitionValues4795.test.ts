// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const DEFINITIONS = `define gem {
  hue = color.green
}

define gem.ruby {
}

define weapon {
  power = 3
  tint: color = color.red
  shade = color.blue
  spare = weapon.axe
  poster = image.cat
  grip {
    wrap = color.red
  }
  socket = gem.ruby
  owner = hero.alice
}

define weapon.axe {
}

define style.plain {
}

define animation.fade {
}

override animation {
  declare next = animation.fade
}

define hero {
  equipped = weapon.axe
  typed: weapon = weapon.axe
  either: gem | weapon = weapon.axe
  gear {
    main = weapon.axe
  }
  look = style.plain
  squad: { weapon } = { weapon.axe }
}

define hero.alice {
}

define hero.bob {
}

`;

let program: SparkProgram;

const at = (body: string) => complete(DEFINITIONS + body, { program, config });

const inWeapon = (body: string) => at(`define weapon.sword {\n  ${body}\n}\n`);

const inHero = (body: string) => at(`define hero.carol {\n  ${body}\n}\n`);

const offeredFirst = ({ items }: ReturnType<typeof complete>) =>
  items.slice(0, items.findIndex(({ labelDetails }) => labelDetails?.description === "define"));

describe("value completion in a block written over a property that holds a definition (I-4795)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(DEFINITIONS, ["cat", "cat-2"].map((name) => ({ name, ext: "png", type: "image" })));
  }, 300000);

  describe.each([
    ["equipped {", "}"],
    ["equipped = {", "}"],
    ["typed {", "}"],
    ["typed = {", "}"],
    ["gear {\n    main {", "}\n  }"],
    ["gear = {\n    main = {", "}\n  }"],
    ["squad = {\n    {", "}\n  }"],
  ])("`%s`", (open, close) => {
    const inTable = open.startsWith("squad") || open.endsWith("= {");
    const held = (entry: string) => inHero(`${open}\n      ${inTable ? entry.replace(" {\n", " = {\n") : entry}\n    ${close}`);

    it.each([
      ["tint = @1", "red", "color.red"],
      ["tint = r@1", "red", "color.red"],
      ["shade = @1", "red", "color.red"],
      ["spare = @1", "axe", "weapon.axe"],
      ["poster = @1", "cat", "image.cat"],
      ["grip {\n    wrap = @1\n  }", "red", "color.red"],
      ["socket {\n    hue = @1\n  }", "red", "color.red"],
    ])("offers for `%s` what a definition of the held kind offers", (entry, label, text) => {
      const control = inWeapon(entry);
      expect(control.items.find((item) => item.label === label)?.textEdit?.newText).toBe(text);
      expect(offeredFirst(control).map((item) => item.label)).toContain(label);
      const shifted = ({ textEdit, ...item }: (typeof control.items)[number]) => ({ ...item, newText: textEdit?.newText });
      expect(held(entry).items.map(shifted)).toEqual(control.items.map(shifted));
    });

    it("offers no colors for a number", () => {
      expect(offeredFirst(held("power = @1"))).toEqual([]);
    });
  });

  it.each(["override hero.alice", "override hero"])("offers the values in `%s`", (header) => {
    for (const open of ["equipped {", "equipped = {"]) {
      const { labels } = at(`${header} {\n  ${open}\n    tint = @1\n  }\n}\n`);
      expect(labels[0], open).toBe("red");
    }
  });

  it("offers the values of each kind the written type names", () => {
    expect(inHero("either {\n    tint = @1\n  }").labels[0]).toBe("red");
    expect(inHero("either {\n    hue = @1\n  }").labels[0]).toBe("red");
  });

  it("offers every definition except the one being written", () => {
    const { items } = at("define hero.bob {\n  equipped {\n    owner = @1\n  }\n}\n");
    const heroes = items.filter(({ labelDetails }) => labelDetails?.description === "hero").map(({ label }) => label);
    expect(heroes).toEqual(["alice"]);
  });

  it("offers the values of a held style, in quotes too", () => {
    const control = at("override style.card {\n  text_align = @1\n}\n").labels;
    expect(control).toContain("center");
    expect(offeredFirst(inHero("look {\n    text_align = @1\n  }")).map(({ label }) => label)).toEqual(control);
    for (const entry of ['text_color = "@1"', 'transition_property = "opacity, @1"']) {
      const quoted = at(`override style.card {\n  ${entry}\n}\n`).labels;
      expect(quoted.length, entry).toBeGreaterThan(0);
      expect(inHero(`look {\n    ${entry}\n  }`).labels, entry).toEqual(quoted);
    }
  });

  it.each(["image", "background_image"])("offers the pictures for `%s` of a held style as a style writes them", (property) => {
    const texts = ({ items }: ReturnType<typeof complete>) =>
      Object.fromEntries(items.flatMap(({ label, textEdit }) => (label.startsWith("cat") ? [[label, textEdit?.newText]] : [])));
    const control = texts(at(`override style.card {\n  ${property} = @1\n}\n`));
    expect(control).toEqual({ cat: '"cat"', "cat-2": '"cat-2"' });
    expect(texts(inHero(`look {\n    ${property} = @1\n  }`))).toEqual(control);
  });

  it("offers the values and the numbers of a definition held by an animation", () => {
    const next = (entry: string) => at(`define animation.rise {\n  next {\n    ${entry}\n  }\n}\n`).labels;
    expect(next("target = @1")).toEqual(at("define animation.rise {\n  target = @1\n}\n").labels);
    expect(next("timing {\n      duration = @1\n    }")).toContain("math.pi");
  });

  it("offers the values when the program was compiled from the half-typed text", () => {
    const places = ["equipped {", "equipped = {", "typed {"].flatMap((open) => ["", "r"].map((typed) => ({ open, typed })));
    const written = (asked?: number) =>
      DEFINITIONS +
      places.map(({ open, typed }, i) => `define hero.h${i} {\n  ${open}\n    tint = ${typed}${i === asked ? "@1" : ""}\n  }\n}\n`).join("\n");
    const compiled = compileProject(written());
    for (const [i, place] of places.entries()) {
      expect(complete(written(i), { program: compiled, config }).labels[0], JSON.stringify(place)).toBe("red");
    }
  });
});
