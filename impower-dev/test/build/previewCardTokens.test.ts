import { compile, optimize } from "@tailwindcss/node";
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IMPOWER_UI_SRC = path.resolve(HERE, "../../../packages/impower-ui/src");

const THEMES = ["charcoal", "chalk", "ink", "paper", "graphite", "warm", "midnight", "dusk"];

const styleRules = (rules: CSSRuleList, out: CSSStyleRule[] = []): CSSStyleRule[] => {
  for (const rule of Array.from(rules)) {
    if ("selectorText" in rule && "style" in rule) {
      out.push(rule as CSSStyleRule);
    } else if ("cssRules" in rule) {
      styleRules((rule as CSSGroupingRule).cssRules, out);
    }
  }
  return out;
};

const sheet = (css: string) => {
  const dom = new JSDOM(`<!doctype html><html><head><style></style></head><body><div></div></body></html>`);
  const style = dom.window.document.querySelector("style")!;
  style.textContent = css;
  return { dom, rules: styleRules(style.sheet!.cssRules) };
};

const compiled = async (classes: string[]) => {
  const source = fs.readFileSync(path.join(IMPOWER_UI_SRC, "style.css"), "utf8");
  const compiler = await compile(source, { base: IMPOWER_UI_SRC, onDependency: () => {} });
  return optimize(compiler.build(classes), { minify: false }).code;
};

const utilityValue = (css: string, className: string, property: string) => {
  const block = new RegExp(`(?:^|[\\s}])\\.${className}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  return new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+);`).exec(block)?.[1].trim() ?? "";
};

const pixels = (value: string, theme: string, layout: string): number => {
  const resolved = resolve(value, theme, layout);
  const px = /^(-?[\d.]+)px$/.exec(resolved);
  if (px) return Number(px[1]);
  const difference = /^calc\((var\(--[\w-]+\))\s*-\s*(var\(--[\w-]+\))\)$/.exec(resolved);
  if (difference) return pixels(difference[1], theme, layout) - pixels(difference[2], theme, layout);
  const halfDifference = /^calc\(\((var\(--[\w-]+\))\s*-\s*(var\(--[\w-]+\))\)\s*\/\s*2\)$/.exec(resolved);
  if (halfDifference) {
    return (pixels(halfDifference[1], theme, layout) - pixels(halfDifference[2], theme, layout)) / 2;
  }
  throw new Error(`cannot read ${value} as pixels: ${resolved}`);
};

const resolve = (value: string, theme: string, layout?: string, depth = 0): string => {
  const match = /^var\((--[\w-]+)\)$/.exec(value);
  if (!match || depth > 8) return value;
  const { dom, rules } = sheet(fs.readFileSync(path.join(IMPOWER_UI_SRC, "theme.css"), "utf8"));
  const root = dom.window.document.documentElement;
  root.setAttribute("data-theme", theme);
  if (layout) root.setAttribute("data-layout", layout);
  let found = "";
  for (const rule of rules) {
    let applies = false;
    try {
      applies = root.matches(rule.selectorText);
    } catch {
      applies = false;
    }
    const declared = rule.style.getPropertyValue(match[1]).trim();
    if (applies && declared) found = declared;
  }
  return found ? resolve(found, theme, layout, depth + 1) : value;
};

describe("the preview card's inset and radius tokens", () => {
  it("compiles px-preview-inline to 10px of inline padding in every theme", async () => {
    const css = await compiled(["px-preview-inline"]);
    const value = utilityValue(css, "px-preview-inline", "padding-inline");
    expect(value).not.toBe("");
    for (const theme of THEMES) {
      expect(resolve(value, theme), theme).toBe("10px");
    }
  });

  it("compiles rounded-preview-frame to a 10px radius in every theme", async () => {
    const css = await compiled(["rounded-preview-frame"]);
    const value = utilityValue(css, "rounded-preview-frame", "border-radius");
    expect(value).not.toBe("");
    for (const theme of THEMES) {
      expect(resolve(value, theme), theme).toBe("10px");
    }
  });

  it("compiles mt-preview-stage-gap and pt-preview-stage-gap to a 4px symmetric gap in every theme", async () => {
    const css = await compiled(["mt-preview-stage-gap", "pt-preview-stage-gap"]);
    const top = utilityValue(css, "mt-preview-stage-gap", "margin-top");
    const bottom = utilityValue(css, "pt-preview-stage-gap", "padding-top");
    expect(top).not.toBe("");
    expect(bottom).not.toBe("");
    for (const theme of THEMES) {
      expect(resolve(top, theme), theme).toBe("4px");
      expect(resolve(bottom, theme), theme).toBe("4px");
    }
  });

  it("centers the preview top bar and starts the game card at the script header's bottom edge on desktop", async () => {
    const css = await compiled(["mt-preview-stage-gap", "pt-preview-stage-gap"]);
    const top = utilityValue(css, "mt-preview-stage-gap", "margin-top");
    const bottom = utilityValue(css, "pt-preview-stage-gap", "padding-top");
    for (const theme of THEMES) {
      const header = pixels("var(--script-header-height)", theme, "desktop");
      const bar = pixels("var(--preview-top-bar-height)", theme, "desktop");
      const topPx = pixels(top, theme, "desktop");
      const bottomPx = pixels(bottom, theme, "desktop");
      expect(bar, theme).toBe(52);
      expect(topPx, theme).toBe(bottomPx);
      expect(topPx + bar + bottomPx, theme).toBe(header);
    }
  });

  it("splits the 8px band gap evenly above and below the preview top bar in stacked layouts", async () => {
    const css = await compiled(["mt-preview-stage-gap", "pt-preview-stage-gap"]);
    const top = utilityValue(css, "mt-preview-stage-gap", "margin-top");
    const bottom = utilityValue(css, "pt-preview-stage-gap", "padding-top");
    for (const layout of ["tablet", "compact", "phone"]) {
      const topPx = pixels(top, "charcoal", layout);
      const bottomPx = pixels(bottom, "charcoal", layout);
      expect(topPx, layout).toBe(4);
      expect(bottomPx, layout).toBe(4);
    }
  });

  it("compiles no shadow-preview-frame, since the prototype's stage clips the frame's shadow", async () => {
    const css = await compiled(["shadow-preview-frame"]);
    expect(utilityValue(css, "shadow-preview-frame", "--tw-shadow")).toBe("");
  });

  it("compiles bg-preview-frame-fill to the prototype's frame fill, black in Midnight and Dusk", async () => {
    const css = await compiled(["bg-preview-frame-fill"]);
    const value = utilityValue(css, "bg-preview-frame-fill", "background-color");
    expect(value).not.toBe("");
    for (const theme of THEMES) {
      const black = theme === "midnight" || theme === "dusk";
      expect(resolve(value, theme), theme).toBe(black ? "#000" : "#111213");
    }
  });

  it("compiles the toolbar menu's radius and shadow to the prototype's runtime menu", async () => {
    const css = await compiled(["rounded-toolbar-menu", "shadow-toolbar-menu"]);
    const radius = utilityValue(css, "rounded-toolbar-menu", "border-radius");
    const shadowValue = utilityValue(css, "shadow-toolbar-menu", "--tw-shadow");
    const shadow = /var\((--[\w-]+)\)/.exec(shadowValue)?.[0] ?? shadowValue;
    expect(radius).not.toBe("");
    expect(shadow).not.toBe("");
    for (const theme of THEMES) {
      expect(resolve(radius, theme), theme).toBe("10px");
      expect(resolve(shadow, theme), theme).toBe("0 10px 30px rgb(0 0 0 / 0.4)");
    }
  });

  it("compiles shadow-raised to the prototype's primary button lift in Chalk and Paper and to none elsewhere", async () => {
    const css = await compiled(["shadow-raised"]);
    const value = utilityValue(css, "shadow-raised", "--tw-shadow");
    const shadow = /var\((--[\w-]+)\)/.exec(value)?.[0] ?? value;
    expect(shadow).not.toBe("");
    for (const theme of THEMES) {
      const expected =
        theme === "chalk"
          ? "0 1px 2px rgb(0 0 0 / 0.16)"
          : theme === "paper"
            ? "0 1px 2px rgb(60 30 10 / 0.18)"
            : "none";
      expect(resolve(shadow, theme), theme).toBe(expected);
    }
  });

  it("compiles border-message-rule to the prototype console's faint white rule in every theme", async () => {
    const css = await compiled(["border-message-rule"]);
    const value = utilityValue(css, "border-message-rule", "border-color");
    expect(value).not.toBe("");
    for (const theme of THEMES) {
      expect(resolve(value, theme), theme).toBe("rgb(255 255 255 / 0.043)");
    }
  });

  it("compiles h-preview-bar to the prototype's 62px bar under the game, 52px at compact and phone widths", async () => {
    const css = await compiled(["h-preview-bar"]);
    const value = utilityValue(css, "h-preview-bar", "height");
    expect(value).not.toBe("");
    const { dom, rules } = sheet(fs.readFileSync(path.join(IMPOWER_UI_SRC, "theme.css"), "utf8"));
    const root = dom.window.document.documentElement;
    const height = (layout: string | null) => {
      if (layout) root.setAttribute("data-layout", layout);
      else root.removeAttribute("data-layout");
      let found = "";
      for (const rule of rules) {
        const declared = rule.style.getPropertyValue("--preview-bar-height").trim();
        if (declared && root.matches(rule.selectorText)) found = declared;
      }
      return found;
    };
    expect(value).toContain("--preview-bar-height");
    expect(height(null)).toBe("62px");
    expect(height("desktop")).toBe("62px");
    expect(height("compact")).toBe("52px");
    expect(height("phone")).toBe("52px");
  });
});
