import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { builtins } from "../src/runtime/builtins";
import type { VElement, VNode } from "../src/runtime/vnode";
import { getThemeVariables } from "../../sparkle-style-transformer/src/utils/getThemeVariables";
import { loadScreenPreview } from "../../sparkle-screen-preview/src/utils/loadScreenPreview";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PREVIEW_MAIN = resolve(__dirname, "../../sparkle-screen-preview/src/main");

function collectClasses(node: VNode): string[] {
  if (typeof node === "string") return [];
  const el = node as VElement;
  const classes = (el.props?.["class"] ?? "").split(/\s+/).filter(Boolean);
  for (const child of el.children ?? []) {
    classes.push(...collectClasses(child));
  }
  return classes;
}

describe("screen-preview builtin widget classes and theme variables", () => {
  test("uses lowercasealltogether widget sub-element class names matching sparkle-screen-default.css", () => {
    expect(collectClasses(builtins.get("button")!.vnode)).toContain("style");

    const inputClasses = collectClasses(builtins.get("input")!.vnode);
    expect(inputClasses).toContain("inputlabel");
    expect(inputClasses).toContain("inputfield");
    expect(inputClasses).not.toContain("input_label");
    expect(inputClasses).not.toContain("input_field");

    const sliderClasses = collectClasses(builtins.get("slider")!.vnode);
    expect(sliderClasses).toContain("sliderlabel");
    expect(sliderClasses).toContain("sliderfield");
    expect(sliderClasses).not.toContain("slider_label");
    expect(sliderClasses).not.toContain("slider_field");

    const checkboxClasses = collectClasses(builtins.get("checkbox")!.vnode);
    expect(checkboxClasses).toContain("checkboxlabel");
    expect(checkboxClasses).toContain("checkboxfield");
    expect(checkboxClasses).not.toContain("checkbox_label");
    expect(checkboxClasses).not.toContain("checkbox_field");

    const dropdownClasses = collectClasses(builtins.get("dropdown")!.vnode);
    expect(dropdownClasses).toContain("dropdownlabel");
    expect(dropdownClasses).toContain("dropdownarrow");
    expect(dropdownClasses).toContain("dropdownfield");
    expect(dropdownClasses).not.toContain("dropdown_label");
    expect(dropdownClasses).not.toContain("dropdown_arrow");
    expect(dropdownClasses).not.toContain("dropdown_field");

    const previewDefaultCss = readFileSync(resolve(PREVIEW_MAIN, "sparkle-screen-default.css"), "utf8");
    for (const selector of [".inputfield", ".sliderfield", ".checkboxfield", ".dropdownfield", ".dropdownarrow"]) {
      expect(previewDefaultCss).toContain(selector);
    }
    for (const legacy of [".InputField", ".SliderField", ".CheckboxField", ".DropdownField", ".DropdownArrow"]) {
      expect(previewDefaultCss).not.toContain(legacy);
    }
  });

  test("resolves renamed numbered color shades and slate45/65/75 from screen-preview theme stylesheets", () => {
    const darkCss = readFileSync(resolve(PREVIEW_MAIN, "styles/dark.css"), "utf8");
    const lightCss = readFileSync(resolve(PREVIEW_MAIN, "styles/light.css"), "utf8");
    const themeCss = readFileSync(resolve(PREVIEW_MAIN, "styles/theme.css"), "utf8");
    const defaultCss = readFileSync(resolve(PREVIEW_MAIN, "sparkle-screen-default.css"), "utf8");

    const darkOnly = getThemeVariables(darkCss);
    const lightOnly = getThemeVariables(lightCss);
    for (const schemeVars of [darkOnly, lightOnly]) {
      expect(schemeVars.has("--theme-color-sky40")).toBe(true);
      expect(schemeVars.has("--theme-color-slate40")).toBe(true);
      expect(schemeVars.has("--theme-color-slate45")).toBe(true);
      expect(schemeVars.has("--theme-color-slate65")).toBe(true);
      expect(schemeVars.has("--theme-color-slate75")).toBe(true);
      expect(schemeVars.has("--theme-color-neutral100")).toBe(true);
      expect(schemeVars.has("--theme-color-sky-40")).toBe(false);
    }

    const darkResolved = getThemeVariables(darkCss, themeCss, defaultCss);
    const lightResolved = getThemeVariables(lightCss, themeCss, defaultCss);
    const optionalUnset = new Set(["--theme-color-text"]);
    for (const [label, sheet, declared] of [
      ["dark.css", darkCss, darkResolved],
      ["light.css", lightCss, lightResolved],
      ["theme.css (dark)", themeCss, darkResolved],
      ["theme.css (light)", themeCss, lightResolved],
      ["sparkle-screen-default.css (dark)", defaultCss, darkResolved],
      ["sparkle-screen-default.css (light)", defaultCss, lightResolved],
    ] as const) {
      const unresolved: string[] = [];
      for (const match of sheet.matchAll(/var\(\s*(--theme-color-[a-z0-9-]+)\b/g)) {
        const ref = match[1]!;
        if (!optionalUnset.has(ref) && !declared.has(ref)) {
          unresolved.push(ref);
        }
      }
      expect(unresolved, `unresolved color refs in ${label}`).toEqual([]);
    }

    const { css, html } = loadScreenPreview({
      text: [
        "style card",
        "  background_color = sky40",
        "  border_color = var(__theme_color_slate40)",
        "screen main",
        '  box.card text_color=slate90 "Hello"',
        "",
      ].join("\n"),
      sharedCSS: { darkCss, lightCss, themeCss, defaultCss },
    }).render({});
    const cssText = typeof css === "string" ? css : JSON.stringify(css);
    const htmlText = typeof html === "string" ? html : JSON.stringify(html);
    expect(cssText).toContain("var(--theme-color-sky40)");
    expect(cssText).toContain("var(--theme-color-slate40)");
    expect(htmlText).toContain("var(--theme-color-slate90)");
  });
});
