// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";

const MAIN = "file:///proj/main.sd";

const PROJECT = `override style.main {
  (>> tile) {
    __accent = "red"
    border_color = "var(__accent)"
  }
}

define theme.dusk {
  size {
    gutter = "8px"
    corner = "4px"
  }
  __tint = "blue"
}

layout main {
  column.tile #__gutter=20px {
    text "Score" #padding="var(__gutter, 8px)"
  }
}
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const program = compile(PROJECT);

const labels = (source: string) => completeAt(source, program).map((item) => String(item.label));

const EXPECTED = ["__accent", "__gutter", "__theme_color_sky40", "__theme_size_gutter", "__theme_ease_inoutsine", "__theme_animation_fadein"];

const hoverAt = async (text: string, needle: string, offsetInNeedle: number) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(MAIN)!;
  const index = text.indexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  const hover = await getHover(document, documents.tree(MAIN), documents.annotations(MAIN), compile(text), undefined, document.positionAt(index + offsetInNeedle));
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

describe("custom property and theme names complete (I-3339)", () => {
  it("after # on a layout element", () => {
    const found = labels(`layout hud {\n  column #__| {\n  }\n}\n`);
    expect(found).toEqual(expect.arrayContaining(EXPECTED));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it("inside var( in a style value", () => {
    const found = labels(`define style.panel {\n  background_color = "var(__|)"\n}\n`);
    expect(found).toEqual(expect.arrayContaining(EXPECTED));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it("inside var( in an inline prop value", () => {
    expect(labels(`layout hud {\n  column #padding="var(__|)" {\n  }\n}\n`)).toEqual(expect.arrayContaining(EXPECTED));
  });

  it("at the start of a style key", () => {
    const found = labels(`define style.panel {\n  __|\n}\n`);
    expect(found).toEqual(expect.arrayContaining(EXPECTED));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it.each([
    ["after the brace of a one-line rule", `define style.panel {\n  (@hovered) { __| }\n}\n`],
    ["after a semicolon", `define style.panel {\n  opacity = 1, __|\n}\n`],
  ])("at the start of a style key %s", (_, source) => {
    expect(labels(source)).toEqual(expect.arrayContaining(EXPECTED));
  });

  it.each([
    ["a hyphenated prefix", `define style.panel {\n  background_color = "var(__theme-color-sky4|)"\n}\n`],
    ["a key position inside a quoted value", `define style.panel {\n  content = "; __|"\n}\n`],
    ["var( inside a comment", `define style.panel {\n  -- var(__|\n}\n`],
  ])("offers no custom property for %s", (_, source) => {
    const found = labels(source);
    expect(found).not.toContain("__accent");
    expect(found).not.toContain("__theme_color_sky40");
  });

  it("keeps a theme entry's underscores as the author wrote them", () => {
    const customProgram = compile(`${PROJECT}\ndefine ease.my_ease {\n  value = "ease-in-out"\n}\n`);
    expect(completeAt(`define style.panel {\n  __|\n}\n`, customProgram).map((item) => String(item.label))).toContain("__theme_ease_my_ease");
  });

  it("names a theme block entry by the CSS property it sets, as the runtime does", () => {
    const found = labels(`define style.panel {\n  __|\n}\n`);
    expect(found).toContain("__theme_size_border_radius");
    expect(found).not.toContain("__theme_size_corner");
  });

  it("leaves a theme block's own custom property out of the theme names", () => {
    const found = labels(`define style.panel {\n  __|\n}\n`);
    expect(found.filter((label) => label.includes("tint"))).toEqual([]);
  });

  it("narrows to the typed prefix and replaces the whole name", () => {
    const source = `define style.panel {\n  background_color = "var(__theme_color_sky4|0)"\n}\n`;
    const items = completeAt(source, program);
    expect(items.every((item) => String(item.label).startsWith("__theme_color_sky4"))).toBe(true);
    const item = items.find((candidate) => candidate.label === "__theme_color_sky40")!;
    expect(accept(source, item).text).toBe(`define style.panel {\n  background_color = "var(__theme_color_sky40)"\n}\n`);
  });

  it.each([
    ["the element's string", `layout hud {\n  button "Go"\n    #__|\n}\n`],
    ["the element's class", `layout hud {\n  column\n    .wide\n    #__| {\n  }\n}\n`],
    ["a prop with a braced value", `layout hud {\n  button "Go" @click={ x = 1 } #__|\n}\n`],
  ])("after # on an element, following %s (I-580)", (_, source) => {
    const found = labels(source);
    expect(found).toEqual(expect.arrayContaining(EXPECTED));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it("replaces the whole name on a line that continues an element (I-580)", () => {
    const source = `layout hud {\n  column\n    #__gut|ter=20px {\n  }\n}\n`;
    const item = completeAt(source, program).find((candidate) => candidate.label === "__gutter")!;
    expect(accept(source, item).text).toBe(`layout hud {\n  column\n    #__gutter=20px {\n  }\n}\n`);
  });

  it("completes a name with an accented letter after # (I-580)", () => {
    const accented = compile(`define style.tile {\n  __größe = "4px"\n}\n`);
    const source = `layout hud {\n  column #__grö| {\n  }\n}\n`;
    expect(completeAt(source, accented).map((item) => String(item.label))).toEqual(["__größe"]);
  });

  it.each([
    ["a condition", `layout hud {\n  if ready then #__|\n  end\n}\n`],
    ["no element", `layout hud {\n  #__|\n}\n`],
  ])("offers no custom property after # following %s (I-580)", (_, source) => {
    expect(labels(source)).not.toContain("__accent");
  });

  it("offers no custom property after a plain #", () => {
    expect(labels(`layout hud {\n  column #| {\n  }\n}\n`)).not.toContain("__accent");
  });
});

describe("custom property and theme names hover (I-3339)", () => {
  it("names a project custom property set as a style key", async () => {
    const value = await hoverAt(PROJECT, "__accent =", 3);
    expect(value).toContain("custom property");
    expect(value).toContain("`__accent`");
    expect(value).toContain("`--accent`");
  });

  it("names a theme colour read inside var( with its kind and value", async () => {
    const text = `define style.panel {\n  border_color = "var(__theme_color_sky40)"\n}\n`;
    const value = await hoverAt(text, "__theme_color_sky40", 5);
    expect(value).toContain("theme");
    expect(value).toContain("color");
    expect(value).toContain("`sky40`");
    expect(value).toContain("rgb(3,105,161)");
  });

  it("names a theme size set after # with its kind and value", async () => {
    const text = `${PROJECT}layout hud {\n  column #__theme_size_gutter=20px {\n  }\n}\n`;
    const value = await hoverAt(text, "#__theme_size_gutter", 4);
    expect(value).toContain("theme");
    expect(value).toContain("size");
    expect(value).toContain("`gutter`");
    expect(value).toContain("8px");
  });

  it("reads a name written with hyphens inside var( as the runtime does", async () => {
    const text = `define style.panel {\n  border_color = "var(__theme-color-sky40)"\n}\n`;
    const value = await hoverAt(text, "__theme-color-sky40", 12);
    expect(value).toContain("`sky40`");
    expect(value).toContain("rgb(3,105,161)");

    const underscoredText = `define color.my_brand {\n  value = "#123456"\n}\ndefine style.panel {\n  border_color = "var(__theme-color-my-brand)"\n}\n`;
    const underscoredValue = await hoverAt(underscoredText, "__theme-color-my-brand", 12);
    expect(underscoredValue).toContain("`my_brand`");
    expect(underscoredValue).toContain("#123456");
  });

  it("gives no custom-property hover for a key outside a style", async () => {
    const text = `define theme.dusk {\n  __accent = "red"\n}\n`;
    expect(await hoverAt(text, "__accent", 3)).not.toContain("custom property");
  });

  it("gives no custom-property hover inside a comment", async () => {
    const text = `define style.panel {\n  -- var(__accent)\n  opacity = 1\n}\n`;
    expect(await hoverAt(text, "__accent", 3)).not.toContain("custom property");
  });

  it("gives no hover for a name var( cannot read", async () => {
    const text = `define style.panel {\n  border_color = "var(__theme.color.sky40)"\n}\n`;
    expect(await hoverAt(text, "__theme.color", 3)).not.toContain("`__theme`");
  });

  it("names a project custom property read inside an inline prop value", async () => {
    const value = await hoverAt(PROJECT, "__gutter, 8px", 2);
    expect(value).toContain("custom property");
    expect(value).toContain("`__gutter`");
  });
});
