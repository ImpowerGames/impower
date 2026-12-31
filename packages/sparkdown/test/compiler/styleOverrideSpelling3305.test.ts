import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { inheritDefaults } from "../../src/compiler/syntax/inheritDefaults";

function context(text: string): Record<string, Record<string, any>> {
  const uri = "file://proj/main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" }],
  } as any);
  return (compiler.compile({ textDocument: { uri } } as any).program as any).context;
}

function style(text: string, name: string): Record<string, any> {
  return context(text)["style"]![name];
}

describe("a restyled builtin takes the author's property whichever way it is spelled", () => {
  test("a hyphenated bracket key replaces the builtin's underscored key", { timeout: 60_000 }, () => {
    const page = style('override style.textstream {\n  ["background-color"] = "slate10"\n}\n', "textstream");
    expect(page["background-color"]).toBe("slate10");
    expect(page).not.toHaveProperty("background_color");
  });

  test("a hyphenated bracket key in a nested rule replaces the builtin's underscored key there", { timeout: 60_000 }, () => {
    const page = style('override style.textstream {\n  ["text-color"] = "red50"\n  (@theme(dark)) {\n    ["text-color"] = "red90"\n  }\n}\n', "textstream");
    expect(page["text-color"]).toBe("red50");
    expect(page).not.toHaveProperty("text_color");
    expect(page["@theme(dark)"]).toEqual({ background_color: "neutral10", "text-color": "red90", color_scheme: "dark" });
  });

  test("the replaced property keeps the builtin's place among its properties", { timeout: 60_000 }, () => {
    const properties = (struct: Record<string, any>) => Object.keys(struct).filter((key) => !key.startsWith("$"));
    const builtin = properties(style("", "divider"));
    const hyphenated = properties(style('override style.divider {\n  ["border-width"] = 0\n}\n', "divider"));
    expect(hyphenated).toEqual(builtin.map((key) => (key === "border_width" ? "border-width" : key)));
  });

  test("the later of two spellings in one author's style is the one kept", { timeout: 60_000 }, () => {
    const page = style('override style.textstream {\n  ["background-color"] = "slate10"\n}\noverride style.textstream {\n  background_color = "white"\n}\n', "textstream");
    expect(page["background_color"]).toBe("white");
    expect(page).not.toHaveProperty("background-color");
    const divider = style('override style.divider {\n  ["--accent"] = "red"\n}\noverride style.divider {\n  __accent = "blue"\n}\n', "divider");
    expect(divider["__accent"]).toBe("blue");
    expect(divider).not.toHaveProperty("--accent");
  });

  test("an empty key inherits like any other", () => {
    expect(inheritDefaults({ "": { a: 1, b: 2 } }, { "": { a: 10 } })).toEqual({ "": { a: 10, b: 2 } });
  });

  test("keys of other kinds are compared as written", { timeout: 60_000 }, () => {
    const sword = context("define item {\n  (hit-points) = 10\n}\ndefine item.sword {\n  hit_points = 20\n}\n")["item"]!["sword"];
    expect(sword).toMatchObject({ "hit-points": 10, hit_points: 20 });
  });
});
