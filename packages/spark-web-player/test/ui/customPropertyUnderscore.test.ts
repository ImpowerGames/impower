import { describe, expect, test } from "vitest";
import { getAnimationContent } from "@impower/spark-dom/src/utils/getAnimationContent";
import { getStyleContent } from "@impower/spark-dom/src/utils/getStyleContent";
import { getVarName } from "@impower/spark-engine/src/game/modules/ui/utils/getVarName";
import { getCssEquivalent } from "../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { createDOMHarness } from "./domTestHarness";

const styles = (overlay: HTMLElement) =>
  [...overlay.querySelectorAll("style")]
    .map((e) => e.textContent ?? "")
    .join("\n");

describe("a custom property written with a leading __", () => {
  test("an inline prop sets the custom property and a child's var() reads it", async () => {
    const h = createDOMHarness(
      `replace layout main {
  box.outer #__theme_size_gutter=20px {
    box.inner #padding="var(__theme_size_gutter)"
  }
}
`,
      0,
    );
    await h.ready;
    const outer = h.overlay.querySelector(".outer") as HTMLElement;
    const inner = h.overlay.querySelector(".inner") as HTMLElement;
    expect(outer.style.getPropertyValue("--theme-size-gutter")).toBe("20px");
    expect(inner.getAttribute("style") ?? "").toContain(
      "padding: var(--theme-size-gutter)",
    );
  });

  test("a style key sets the custom property and a value in the same style reads it", async () => {
    const h = createDOMHarness(
      `override style.main {
  (>> tile) {
    __accent = "red"
    border_color = "var(__accent)"
  }
}
replace layout main {
  box.tile
}
`,
      0,
    );
    await h.ready;
    const css = styles(h.overlay);
    expect(css).toContain("--accent: red;");
    expect(css).toContain("border-color: var(--accent);");
    expect(css).not.toContain("__accent");
  });

  test("a var() written as CSS text passes through as written", async () => {
    const h = createDOMHarness(
      `replace layout main {
  box.sample #__raw_name=4px #padding="var(__raw_name)"
}
`,
      0,
    );
    await h.ready;
    const box = h.overlay.querySelector(".sample") as HTMLElement;
    expect(box.getAttribute("style") ?? "").toContain(
      "padding: var(--raw-name)",
    );
  });
});

describe("a var() naming a __ custom property in a value", () => {
  const theme = new Set<string>();

  test("is rewritten in a style value", () => {
    const css = getStyleContent(
      { tile: { border_color: "var(__accent)" } },
      { breakpoints: {}, theme },
    );
    expect(css).toContain("border-color: var(--accent);");
  });

  test("is rewritten in an inline prop value", () => {
    expect(getCssEquivalent("padding", "var(__theme_size_gutter)", theme)).toEqual([
      ["padding", "var(--theme-size-gutter)"],
    ]);
  });

  test("is rewritten in a keyframe value", () => {
    const css = getAnimationContent(
      { pulse: { keyframes: [{ opacity: "var(__dim)" }] } } as never,
      theme,
    );
    expect(css).toContain("opacity: var(--dim);");
  });

  test("keeps a fallback argument and rewrites the var() inside it", () => {
    expect(
      getCssEquivalent(
        "border_top_color",
        "var(__spinner_color, var(__theme_color_brand_65))",
        theme,
      ),
    ).toEqual([
      ["border-top-color", "var(--spinner-color, var(--theme-color-brand-65))"],
    ]);
  });

  test("keeps an escaped character of the name escaped", () => {
    expect(
      getCssEquivalent("padding", String.raw`var(__theme_size_mia\:night)`, theme),
    ).toEqual([["padding", String.raw`var(--theme-size-mia\:night)`]]);
  });

  test("reads the name past a comment after var(", () => {
    expect(
      getCssEquivalent("padding", "var(/* gutter */ __theme_size_gutter)", theme),
    ).toEqual([["padding", "var(/* gutter */ --theme-size-gutter)"]]);
  });

  test("passes a var() written as CSS text through unchanged", () => {
    expect(getCssEquivalent("padding", "var(--raw-name)", theme)).toEqual([
      ["padding", "var(--raw-name)"],
    ]);
  });
});

describe("a theme variable is named through the underscore mapping", () => {
  test("the colour brand_40 is the variable --theme-color-brand-40", () => {
    expect(getVarName("color", "brand_40")).toBe("--theme-color-brand-40");
  });

  test("a style naming an underscored colour resolves to its hyphenated variable, which an inline __ prop sets", async () => {
    const h = createDOMHarness(
      `define color.brand_40 {
  value = "#0000ff"
}
override style.main { (>> sample) { color = "brand_40" } }
replace layout main {
  box.sample #__theme_color_brand_40="#ff0000"
}
`,
      0,
    );
    await h.ready;
    expect(styles(h.overlay)).toContain("color: var(--theme-color-brand-40);");
    const box = h.overlay.querySelector(".sample") as HTMLElement;
    expect(box.style.getPropertyValue("--theme-color-brand-40")).toBe("#ff0000");
  });
});

describe("a __ name with an uppercase letter keeps its case", () => {
  const theme = new Set<string>();

  test.each(["skyBlue", "Brand", "brand_Dark", "brand_40"])(
    "var(__theme_color_%s) reads the variable the colour publishes",
    (name) => {
      expect(
        getCssEquivalent("color", `var(__theme_color_${name})`, theme),
      ).toEqual([["color", `var(${getVarName("color", name)})`]]);
    },
  );

  test("a colour skyBlue is read through var(__theme_color_skyBlue)", async () => {
    const h = createDOMHarness(
      `define color.skyBlue {
  value = "#0000ff"
}
override style.main { (>> sample) { border_color = "var(__theme_color_skyBlue)" } }
replace layout main {
  box.sample #__theme_color_skyBlue="#ff0000"
}
`,
      0,
    );
    await h.ready;
    expect(getVarName("color", "skyBlue")).toBe("--theme-color-skyBlue");
    expect(styles(h.overlay)).toContain(
      "border-color: var(--theme-color-skyBlue);",
    );
    const box = h.overlay.querySelector(".sample") as HTMLElement;
    expect(box.style.getPropertyValue("--theme-color-skyBlue")).toBe("#ff0000");
  });

  test("a style key __myValue sets --myValue and var(__myValue) reads it", async () => {
    const h = createDOMHarness(
      `override style.main {
  (>> tile) {
    __myValue = "red"
    border_color = "var(__myValue)"
  }
}
replace layout main {
  box.tile
}
`,
      0,
    );
    await h.ready;
    const css = styles(h.overlay);
    expect(css).toContain("--myValue: red;");
    expect(css).toContain("border-color: var(--myValue);");
  });
});
