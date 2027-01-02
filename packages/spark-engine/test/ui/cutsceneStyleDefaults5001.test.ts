import { describe, expect, test } from "vitest";
import { compiledStylesOf, declaredStylesOf, shownStyleOrigins } from "@impower/sparkdown/src/compiler/context";
import { createHarness } from "./harness/uiTestHarness";

type Struct = Record<string, any>;

const fieldsOf = (style: Struct | undefined): Struct => Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !key.startsWith("$")));

const sourceOf = (...lines: string[]) =>
  ["store wide = '7px'", "store deep = '5'", "store tint = 'red'", ...lines, "scene start", "  One.", "  & style.border = '3px'", "  Two.", "end", ""].join("\n");

async function shownBy(...lines: string[]) {
  const harness = createHarness(sourceOf(...lines));
  await harness.ready;
  expect(harness.errors).toEqual([]);
  const sheet = (name: string): Struct =>
    (harness.snapshotFiltered("ui/create") as Struct[]).findLast(({ params }) => params?.name === name)?.["params"].content.styles ?? {};
  const [builtin, authored] = [sheet("style-builtins"), sheet("style-styles")];
  return {
    looked: (name: string) => fieldsOf((harness.game.context as Struct)["style"][name]),
    drawn: (name: string) => fieldsOf(builtin[name]),
    authored: (name: string): Struct | undefined => authored[name],
  };
}

function bordersInPlay(...lines: string[]) {
  const { game } = createHarness(sourceOf(...lines), 0, { connect: false });
  const borders = () => {
    const { builtin, authored } = shownStyleOrigins(compiledStylesOf(game.program), declaredStylesOf(game.vm.defines()));
    return ["layouts", "cutscene", "loading"].map((name) => [builtin[name]?.["border"], authored[name]?.["border"]]);
  };
  game.vm.run();
  const before = borders();
  game.vm.run();
  return [before, borders()];
}

describe("a default of every style, in play, on the root and on the cutscene (I-5001)", () => {
  const kinds: [string, string][] = [
    ["written out", "override style { border = '7px', z_index = '5' }"],
    ["read from variables", "override style { border = wide, z_index = deep }"],
  ];
  const roots: [string, string][] = [
    ["no `style.layouts`", ""],
    ["an `override style.layouts`", "override style.layouts { border = '1px', color = 'red' }"],
    ["an `override style.layouts` that reads a variable", "override style.layouts { border = tint, color = tint }"],
    ["a `replace style.layouts`", "replace style.layouts { border = tint }"],
  ];

  test.each(kinds.flatMap(([how, kind]) => roots.map(([beside, root]) => [how, beside, kind, root] as const)))(
    "%s, beside %s, lies beneath what the built-in style sets, and nothing else changes",
    async (_how, _beside, kind, root) => {
      const plain = await shownBy();
      const styled = await shownBy(kind, root);
      for (const [name, own] of [["layouts", "5"], ["cutscene", "2000"], ["loading", "1000"]] as const) {
        const expected = { ...plain.looked(name), border: "7px", z_index: own };
        expect(styled.looked(name), name).toEqual(expected);
        expect(styled.drawn(name), name).toEqual(expected);
        expect(styled.authored(name), name).toBeUndefined();
      }
      const each = (border: string) => [1, 2, 3].map(() => [border, undefined]);
      expect(bordersInPlay(kind, root)).toEqual([each("7px"), each("3px")]);
    },
  );

  test.each(["tint", "'red'"])("an author's own { border = %s } for the cutscene wins over it, as for `style.loading`", async (own) => {
    const styled = await shownBy(kinds[1]![1], `override style.cutscene { border = ${own} }`, `override style.loading { border = ${own} }`);
    for (const name of ["cutscene", "loading"]) {
      expect(styled.looked(name)["border"], name).toBe("red");
      expect(fieldsOf(styled.authored(name)), name).toEqual({ border: "red" });
    }
  });
});
