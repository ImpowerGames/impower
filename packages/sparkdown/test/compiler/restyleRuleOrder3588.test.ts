import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { inheritDefaults } from "../../src/compiler/syntax/inheritDefaults";
import { compiledStylesOf, mergedStyles } from "../../src/compiler/context";

const compileContext = (text: string): Record<string, any> => {
  const uri = "file://proj/main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  return (compiler.compile({ textDocument: { uri } } as any).program as any).context ?? {};
};

describe("restyling a builtin style keeps the author's rule order", () => {
  it("places the author's nested rule after the author's base declarations", () => {
    const style = compileContext(`override style.dialogue {
  (>> speakerinfo) {
    top = "22%"
    margin_left = "11%"
    (@screen_size(sm)) {
      top = "19%"
      margin_left = "5%"
    }
  }
}
`)["style"]["dialogue"][">> speakerinfo"];
    const keys = Object.keys(style);
    expect(keys.indexOf("@screen_size(sm)")).toBeGreaterThan(keys.indexOf("top"));
    expect(keys.indexOf("@screen_size(sm)")).toBeGreaterThan(keys.indexOf("margin_left"));
    expect(style["@screen_size(sm)"]).toMatchObject({
      font_size: "36px",
      top: "19%",
      margin_left: "5%",
    });
    expect(style["top"]).toBe("22%");
  });

  it("orders a merged rule inside a merged rule as the author wrote it", () => {
    const style = inheritDefaults(
      {
        font_size: "1.875rem",
        "@screen_size(sm)": { ":hover": { top: "1%" }, font_size: "1.5rem" },
      },
      {
        top: "22%",
        "@screen_size(sm)": { top: "19%", ":hover": { top: "18%" } },
      },
      true,
    );
    expect(Object.keys(style)).toEqual(["font_size", "top", "@screen_size(sm)"]);
    expect(Object.keys(style["@screen_size(sm)"])).toEqual(["font_size", "top", ":hover"]);
    expect(style["@screen_size(sm)"]).toEqual({
      font_size: "1.5rem",
      top: "19%",
      ":hover": { top: "18%" },
    });
  });

  it("keeps a scalar override in the builtin's slot", () => {
    const style = inheritDefaults(
      { font_size: "1.875rem", "@screen_size(sm)": { font_size: "1.5rem" }, gap: "8px" },
      { font_size: "2rem" },
      true,
    );
    expect(Object.keys(style)).toEqual(["font_size", "@screen_size(sm)", "gap"]);
  });

  it("overlays a declared style over the compiled one in the declared order at every depth", () => {
    const styles = mergedStyles(
      compiledStylesOf({
        styles: {
          speakerinfo: {
            font_size: "1.875rem",
            "@screen_size(sm)": { ":hover": { top: "1%" }, font_size: "1.5rem" },
          },
        },
      }),
      {
        speakerinfo: {
          parents: {},
          kind: {},
          own: {
            top: "22%",
            "@screen_size(sm)": { top: "19%", ":hover": { top: "18%" } },
          },
        },
      },
    );
    const style = styles["speakerinfo"] as Record<string, any>;
    expect(Object.keys(style)).toEqual(["font_size", "top", "@screen_size(sm)"]);
    expect(Object.keys(style["@screen_size(sm)"])).toEqual(["font_size", "top", ":hover"]);
    expect(style["@screen_size(sm)"]).toEqual({
      font_size: "1.5rem",
      top: "19%",
      ":hover": { top: "18%" },
    });
  });
});
