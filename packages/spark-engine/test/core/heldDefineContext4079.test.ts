import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { compileProgram, programDefinesOf } from "../harness/compileProgram";

const definesOf = (source: string) =>
  programDefinesOf(
    compileProgram(`${source}
scene start
  Hello.
end
`, { seedBuiltinsIntoStory: true }),
  );

const withinOf = (defines: ReturnType<typeof definesOf>, type: string, name: string) =>
  defines
    .filter((define) => define.type === type && define.name === name)
    .map((define) => [...define.within].sort());

const namesOf = (struct: Record<string, unknown> | undefined) =>
  Object.keys(struct ?? {}).filter((key) => !key.startsWith("$"));

const PALETTE = `define palette {
  hex = "fff"
}

define palette.red {
  hex = "f00"
}

function picked()
  return palette.red
end
`;

describe("the types a define is listed within", () => {
  test("leave out a type whose field holds the define", () => {
    const defines = definesOf(`${PALETTE}
define foe {
  store red = picked()
}

define foe.goblin {
}
`);
    expect(withinOf(defines, "palette", "red")).toEqual([["palette"]]);
    const context = buildDefinesContext(defines);
    expect(namesOf(context["foe"])).toEqual(["goblin"]);
    expect(context["palette"]!["red"]).toMatchObject({ $type: "palette", $name: "red", hex: "f00" });
  }, 120_000);

  test("leave out an instance whose field holds a define, one that inherits from it included", () => {
    const defines = definesOf(`${PALETTE}
define foe {
  store red = 0
  store elite = 0
}

define foe.goblin {
  store red = picked()
  store elite = strongest()
}

define foe.elite as goblin {
}

function strongest()
  return foe.elite
end
`);
    expect(withinOf(defines, "palette", "red")).toEqual([["palette"]]);
    expect(withinOf(defines, "foe", "elite")).toEqual([["foe"]]);
    const context = buildDefinesContext(defines);
    expect(namesOf(context["foe"]).sort()).toEqual(["elite", "goblin"]);
    expect(context["goblin"]).toBeUndefined();
  }, 120_000);

  test("keep the type of a define whose parent is declared under another type", () => {
    const defines = definesOf(`define family {
}

define animation.family {
}

define family.base {
}

define animation.card as base {
}
`);
    expect(withinOf(defines, "animation", "card")).toEqual([["animation"]]);
  }, 120_000);
});
