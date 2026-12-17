import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { inheritDefaults } from "../../src/compiler/context/inheritDefaults";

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
    const paper = style('define style.paper {\n  ["background-color"] = "slate_10"\n}\n', "paper");
    expect(paper["background-color"]).toBe("slate_10");
    expect(paper).not.toHaveProperty("background_color");
  });

  test("a hyphenated bracket key in a nested rule replaces the builtin's underscored key there", { timeout: 60_000 }, () => {
    const ink = style('define style.ink {\n  ["text-color"] = "red_50"\n  (@theme(dark)) {\n    ["text-color"] = "red_90"\n  }\n}\n', "ink");
    expect(ink["text-color"]).toBe("red_50");
    expect(ink).not.toHaveProperty("text_color");
    expect(ink["@theme(dark)"]).toEqual({ "text-color": "red_90" });
  });

  test("the replaced property keeps the builtin's place among its properties", { timeout: 60_000 }, () => {
    const properties = (struct: Record<string, any>) => Object.keys(struct).filter((key) => !key.startsWith("$"));
    const builtin = properties(style("", "divider"));
    const hyphenated = properties(style('define style.divider {\n  ["border-width"] = 0\n}\n', "divider"));
    expect(hyphenated).toEqual(builtin.map((key) => (key === "border_width" ? "border-width" : key)));
  });

  test("the later of two spellings in one author's style is the one kept", { timeout: 60_000 }, () => {
    const paper = style('define style.paper {\n  ["background-color"] = "slate_10"\n}\ndefine style.paper {\n  background_color = "white"\n}\n', "paper");
    expect(paper["background_color"]).toBe("white");
    expect(paper).not.toHaveProperty("background-color");
    const divider = style('define style.divider {\n  ["--accent"] = "red"\n}\ndefine style.divider {\n  __accent = "blue"\n}\n', "divider");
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
