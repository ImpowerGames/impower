import { describe, expect, test } from "vitest";
import { getStyleContent } from "@impower/spark-dom/src/utils/getStyleContent";
import { compiledStylesOf, declaredStylesOf, shownStyleOrigins } from "@impower/sparkdown/src/compiler/context";
import { createHarness } from "./harness/uiTestHarness";

type Struct = Record<string, any>;

const SCENE = ["scene start", "  One.", "end", ""];
const STORES = ["store wide = '77.5px'", "store tint = 'red'", "store mine = { color = 'red' }"];

const fieldsOf = (style: Struct | undefined): Struct => Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !key.startsWith("$")));

async function gameWith(...lines: string[]) {
  const harness = createHarness([...STORES, ...lines, ...SCENE].join("\n"));
  await harness.ready;
  expect(harness.errors).toEqual([]);
  const { game } = harness;
  const sheet = (name: string): Struct =>
    (harness.snapshotFiltered("ui/create") as Struct[]).findLast(({ params }) => params?.name === name)?.["params"].content.styles ?? {};
  const [builtin, authored] = [sheet("style-builtins"), sheet("style-styles")];
  return {
    builtin,
    authored,
    game,
    looked: (name = "box"): Struct => fieldsOf((game.context as Struct)["style"][name]),
    drawn: (name = "box"): Struct => fieldsOf(authored[name]),
    drawnBuiltin: (name: string): Struct => fieldsOf(builtin[name]),
  };
}

const cssOf = (styles: Struct): string => getStyleContent(styles, { breakpoints: {}, theme: new Map() as never });

const WIDE = "77.5px";

describe("a default that `override style { … }` sets for every style (#5067)", () => {
  const kinds: [string, string][] = [
    ["fixed", "override style { border = '77.5px' }"],
    ["read from a variable", "override style { border = wide }"],
  ];
  const styles: [string, string][] = [
    ["fixed", "define style.box { color = 'red' }"],
    ["read from a variable", "define style.box { color = tint }"],
  ];

  test.each(kinds.flatMap(([kind, ofKind]) => styles.map(([own, ofStyle]) => [kind, own, ofKind, ofStyle] as const)))(
    "%s, reaches a style whose own value is %s",
    async (_kind, _own, ofKind, ofStyle) => {
      const style = await gameWith(ofKind, ofStyle);
      for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ border: WIDE, color: "red" });
    },
  );

  test.each(kinds)("%s, reaches every built-in style that does not set it, beneath the style's own rules", async (_kind, ofKind) => {
    const plain = await gameWith();
    const style = await gameWith(ofKind);
    expect(style.authored).toEqual({});
    for (const name of Object.keys(plain.builtin).filter((name) => !/^[#$]/.test(name))) {
      expect(style.drawnBuiltin(name), name).toEqual({ border: WIDE, ...plain.drawnBuiltin(name) });
      expect(style.looked(name), name).toEqual({ border: WIDE, ...plain.looked(name) });
    }
  });

  test.each(kinds)("%s, is never written as a rule of its own", async (_kind, ofKind) => {
    const style = await gameWith(ofKind, "define style.box { color = 'red' }");
    for (const sheet of [style.builtin, style.authored]) {
      expect(fieldsOf(sheet["$default"])).toEqual({});
      expect(cssOf(sheet)).not.toContain("$");
    }
    expect(cssOf(style.authored)).toBe(".box {\n  border: 77.5px;\n  color: red;\n}");
  });

  const given = ["border = '77.5px'", "border = wide"];

  test.each(given.flatMap((ofKind) => ["'1px'", "thin"].map((own) => [ofKind, own] as const)))(
    "%s gives way to the value %s of the style, of its `as` parent and of a later `override`",
    async (ofKind, own) => {
      const style = await gameWith(
        "store thin = '1px'",
        `override style { ${ofKind} }`,
        `define style.box { border = ${own} }`,
        "define style.span as box { color = 'red' }",
        "define style.card_list { color = 'red' }",
        `override style.card_list { border = ${own} }`,
        `override style.button { border = ${own} }`,
        "component card_list { text 'o' }",
      );
      for (const name of ["box", "span", "card_list"]) {
        expect(style.looked(name)["border"], name).toBe("1px");
        expect(style.drawn(name)["border"], name).toBe("1px");
      }
      expect(style.looked("button")["border"]).toBe("1px");
      expect(style.drawn("button")).toEqual({ border: "1px" });
    },
  );

  test("the last of several blocks decides, fixed or read from a variable", async () => {
    for (const [first, last] of [["'1px'", "wide"], ["wide", "'1px'"]]) {
      const style = await gameWith(`override style { border = ${first}, gap = '2px' }`, `override style { border = ${last} }`, "define style.box { color = 'red' }");
      for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ border: last === "wide" ? WIDE : "1px", gap: "2px", color: "red" });
    }
  });

  test.each(given)("%s in a block is merged into the style's own block", async (ofKind) => {
    const style = await gameWith(`override style { (@hovered) { ${ofKind}, color = 'blue' } }`, "define style.box { (@hovered) { color = 'red' } }");
    for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ "@hovered": { border: WIDE, color: "red" } });
  });

  test.each(["1", "full"])("a style whose block is a table from a variable takes nothing of the kind's block { opacity = %s }, and neither does a style written `as` it", async (opacity) => {
    const style = await gameWith("store full = 1", `override style { (@hovered) { opacity = ${opacity} }, gap = '2px' }`, "define style.box { (@hovered) = mine }", "define style.span as box { }");
    for (const name of ["box", "span"]) {
      for (const read of [style.looked, style.drawn]) expect(read(name)).toEqual({ gap: "2px", "@hovered": { color: "red" } });
    }
  });

  test("a property that the kind spells in another way is drawn once", async () => {
    const style = await gameWith("override style { ['background-color'] = 'navy', ['text-weight'] = 700 }", "define style.box { background_color = 'red' }");
    for (const read of [style.looked, style.drawn]) {
      expect(read()["background_color"]).toBe("red");
      expect(read()).not.toHaveProperty("background-color");
    }
    expect(style.drawnBuiltin("button")["text_weight"]).toBe("400");
    expect(style.drawnBuiltin("button")).not.toHaveProperty("text-weight");
  });

  test.each(["background_color = 'red'", "background_color = tint"])("the kind's colour for a dark theme gives way to the style's own %s", async (own) => {
    const style = await gameWith("override style { (@theme(dark)) { background_color = 'navy', opacity = 1 } }", `define style.box { ${own} }`);
    for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ background_color: "red", "@theme(dark)": { opacity: "1" } });
  });

  test("a property that the style empties stays empty", async () => {
    const style = await gameWith("override style { border = '77.5px', opacity = 0.5 }", "define style.box { border = '', color = 'red' }", "override style.button { opacity = '' }");
    expect(cssOf({ box: style.authored["box"] })).toBe(".box {\n  opacity: 0.5;\n  color: red;\n}");
    expect(style.drawnBuiltin("button")).not.toHaveProperty("opacity");
    expect(style.drawnBuiltin("button")["border"]).toBe(WIDE);
  });

  test("a built-in style that is replaced, and one written `as` a built-in style, get it", async () => {
    const style = await gameWith("override style { border = '77.5px' }", "replace style.button { color = 'red' }", "define style.box as card { color = 'red' }");
    expect(style.drawn("button")).toEqual({ border: WIDE, color: "red" });
    expect(style.builtin).not.toHaveProperty("button");
    expect(style.drawn()).toEqual({ color: "red" });
    expect(style.drawnBuiltin("box")).toEqual(style.drawnBuiltin("card"));
    expect(style.drawnBuiltin("box")["border"]).toBe(WIDE);
  });

  test.each(given)("%s follows a write to the kind while the story runs", async (ofKind) => {
    const source = [...STORES, `override style { ${ofKind} }`, "define style.box { color = 'red' }", "scene start", "  One.", "  & style.border = '3px'", "  Two.", "end", ""];
    const { game } = createHarness(source.join("\n"), 0, { connect: false });
    const borders = () => {
      const { builtin, authored } = shownStyleOrigins(compiledStylesOf(game.program), declaredStylesOf(game.vm.defines()));
      return [builtin["button"]["border"], authored["box"]["border"]];
    };
    game.vm.run();
    expect(borders()).toEqual([WIDE, WIDE]);
    game.vm.run();
    expect(borders()).toEqual(["3px", "3px"]);
  });

  test("a picture is known for every style, as one of the style's own is", async () => {
    const ink = ["define image.ink { src = 'https://example.com/ink.png' }", "store pic = image.ink"];
    const pictures = async (...lines: string[]) => (await gameWith(...ink, ...lines)).game.program.styleImages?.["box"];
    const own = await pictures("define style.box { image = pic, color = 'red' }");
    expect(own).toBeDefined();
    expect(await pictures("override style { image = pic }", "define style.box { color = 'red' }")).toEqual(own);
    expect(await pictures("override style { image = 'ink' }", "define style.box { color = 'red' }")).toBeDefined();
    expect(await pictures("override style { image = pic }", "define style.box { image = 'none' }")).toEqual(await pictures("define style.box { image = 'none' }"));
  });

  const PICTURE = ["define image.framed { src = '/framed.png' }", "store pic: any = image.framed"];
  const blocks = ["color = 'red'", "color = tint"];

  test.each(["image.framed", "pic"].flatMap((picture) => blocks.map((block) => [picture, block] as const)))(
    "the picture %s gives way whole to a style's own block { %s }",
    async (picture, block) => {
      const style = await gameWith(...PICTURE, `override style { image = ${picture}, gap = '2px' }`, `define style.box { image { ${block} } }`);
      for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ gap: "2px", image: { color: "red" } });
    },
  );

  test.each(["opacity = 0.5", "opacity = half"].flatMap((ofKind) => ["image.framed", "pic", "'framed'"].flatMap((picture) => blocks.flatMap((block) => ["span", "sheet"].map((parent) => [ofKind, picture, block, parent] as const)))))(
    "the kind's block { %s } gives way to the picture %s of a parent, and the picture to the style's own block { %s }, with style.%s as the parent",
    async (ofKind, picture, block, parent) => {
      const style = await gameWith(
        ...PICTURE,
        "store half = 0.5",
        `override style { image { ${ofKind} } }`,
        `define style.${parent} { image = ${picture} }`,
        `define style.box as ${parent} { image { ${block} } }`,
      );
      expect(Object.hasOwn((style.game.context as Struct)["style"], parent)).toBe(parent === "span");
      for (const read of [style.looked, style.drawn]) expect(read()).toEqual({ image: { color: "red" } });
    },
  );

  const framed = { $type: "image", $name: "framed" };
  const images: [string, unknown][] = [
    ["image = image.framed", framed],
    ["image = pic", framed],
    ["image = 'framed'", "framed"],
  ];
  const ofEveryStyle: [string, unknown][] = [["image { opacity = 0.5 }", { opacity: "0.5" }], ["image { opacity = half }", { opacity: "0.5" }], ...images];
  const ofButton: [string, unknown][] = [["image { color = 'red' }", { color: "red" }], ["image { color = tint }", { color: "red" }], ...images];
  const isBlock = (value: unknown): value is Struct => typeof value === "object" && value !== null && !("$name" in value);

  test.each(ofEveryStyle.flatMap(([ofKind, kindValue]) => ofButton.flatMap(([own, ownValue]) => ["%", "(> text) { % }"].map((place) => [ofKind, own, place, kindValue, ownValue] as const))))(
    "{ %s } of the kind beneath { %s } of a built-in style, written in %s, for the style and one written `as` it",
    async (ofKind, own, place, kindValue, ownValue) => {
      const placed = (field: string) => place.replace("%", field);
      const imageOf = (fields: Struct): unknown => (place === "%" ? fields : fields["> text"])?.["image"];
      const style = await gameWith(
        ...PICTURE,
        "store half = '0.5'",
        `override style { ${placed(ofKind)} }`,
        `override style.button { ${placed(own)} }`,
        "define style.box as button { color = 'red' }",
      );
      const merged = isBlock(kindValue) && isBlock(ownValue) ? { ...kindValue, ...ownValue } : ownValue;
      for (const name of ["button", "box"]) {
        const [beneath, above] = [imageOf(style.drawnBuiltin(name)), imageOf(style.drawn(name))];
        expect(imageOf(style.looked(name)), name).toEqual(merged);
        expect(isBlock(beneath) && isBlock(above) ? { ...beneath, ...above } : above, name).toEqual(merged);
        if (isBlock(kindValue) || isBlock(ownValue)) expect(beneath, name).toEqual(isBlock(kindValue) && isBlock(ownValue) ? kindValue : undefined);
        if (beneath === undefined) expect(style.drawnBuiltin(name), name).not.toHaveProperty("> text");
      }
      expect(imageOf(style.drawnBuiltin("card"))).toEqual(kindValue);
    },
  );
});
