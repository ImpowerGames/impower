import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";

vi.mock("vscode", () => ({
  Uri: {
    joinPath: (...parts: unknown[]) => parts.join("/"),
  },
}));

import { getCheatSheetAsHtml } from "../src/providers/SparkdownCheatSheetViewProvider";

describe("VS Code cheat sheet text effects (#3247)", () => {
  test("includes ::Shaky::, ~~Wavy~~ and the <effect> tag form", () => {
    const html = getCheatSheetAsHtml();
    expect(html).toContain("::Shaky::");
    expect(html).toContain("~~Wavy~~");
    expect(html).toContain("&lt;effect&gt;Text&lt;/effect&gt;");
    expect(html).toContain("&lt;rainbow&gt;");
    expect(html).toContain("class='shaky'");
    expect(html).toContain("class='wavy'");
    expect(html).toContain("class='rainbow'");
  });

  test("cheatsheet.css defines transform-based wavy/shaky and rainbow keyframes", () => {
    const css = readFileSync(join(__dirname, "../data/cheatsheet.css"), "utf8");
    expect(css).toContain("@keyframes wavy");
    expect(css).toContain("@keyframes shaky");
    expect(css).toContain("@keyframes rainbow");
    expect(css).not.toContain("calc(1em / 60)");
    expect(css).toContain("translate(0.016667em, 0.016667em)");
    expect(css).toContain("animation: rainbow 2000ms linear infinite");
  });
});
