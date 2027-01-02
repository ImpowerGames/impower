import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { getThemeVariableName } from "../../../sparkle-style-transformer/src/utils/themeVariableName";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { coded, reportText } from "../../../sparkdown/test/reportText";

const OVERRIDE = "rgb(1,2,3)";
const URI = "file:///override.sd";

function diagnose(src: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const messages: string[] = [];
  for (const docDiags of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiags as any[]) {
      messages.push(
        reportText(d),
      );
    }
  }
  return messages;
}

function source(defines: string): string {
  return [
    defines,
    "replace layout main {",
    "  column {",
    '    text "hello"',
    "  }",
    "}",
  ].join("\n");
}

async function render(src: string) {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await flushMicrotasks();
  return h;
}

function themeColor(h: { overlay: HTMLElement }, name: string): string | null {
  const doc = h.overlay.ownerDocument;
  for (const style of doc.querySelectorAll("style")) {
    const css = style.textContent ?? "";
    const m = new RegExp(`${getThemeVariableName("color", name)}:\\s*([^;}]+)`).exec(css);
    if (m) return m[1]!.trim();
  }
  return null;
}

describe("overriding a builtin config value", () => {
  test("a project override replaces the builtin's value without mutating root fontSize", async () => {
    const h = await render(
      source(`override config.ui {\n  reference_resolution = { width = 1707, height = 960 }\n}\n`),
    );
    await flushMicrotasks();
    const ui = (h.game as any)?.context?.config?.ui;
    expect(ui?.reference_resolution).toMatchObject({ width: 1707, height: 960 });
    expect(h.overlay.ownerDocument.documentElement.style.fontSize).toBe("");
  });

  test("a partial override keeps the builtin's other fields", async () => {
    const h = await render(
      source(`override config.ui {\n  screen_match_mode = "expand"\n}\n`),
    );
    const ui = (h.game as any)?.context?.config?.ui;
    expect(ui?.screen_match_mode).toBe("expand");
    expect(ui?.layouts_element_name).toBe("layouts");
    expect(ui?.styles_element_name).toBe("styles");
    expect(ui?.breakpoints?.md).toBe(1152);
  });

  test("compile-time context and the runtime table agree", async () => {
    const h = await render(
      source(`override config.ui {\n  screen_match_mode = "expand"\n}\n`),
    );
    const game = h.game as any;
    expect(game?.program?.context?.config?.ui?.screen_match_mode).toBe("expand");
    expect(game?.context?.config?.ui?.screen_match_mode).toBe("expand");
  });
});

describe("overriding a builtin colour token", () => {
  test("a project override replaces the builtin's value", async () => {
    const h = await render(
      source(`override color.slate80 {\n  value = "${OVERRIDE}"\n}\n`),
    );
    expect(themeColor(h, "slate80")).toBe(OVERRIDE);
  });

  test("two colliding AUTHORED defines still error", () => {
    const messages = diagnose(
      source(
        `define color.brandy {\n  value = "rgb(4,5,6)"\n}\n` +
          `define color.brandy {\n  value = "rgb(7,8,9)"\n}\n`,
      ),
    );
    expect(messages).toContain(
      coded("redefinition", { definition: "color `brandy`", line: 1, form: "override color.brandy { … }" }),
    );
  });

  test("a builtin written again with `define` is one error and the builtin's value stays", async () => {
    const redefined = source(`define color.slate80 {\n  value = "${OVERRIDE}"\n}\n`);
    expect(diagnose(redefined).filter((message) => /^redefin|duplicate/i.test(message))).toEqual([
      coded("redefined-builtin", { definition: "color `slate80`", form: "override color.slate80 { … }" }),
    ]);
    const untouched = themeColor(await render(source("")), "slate80");
    expect(untouched).not.toBeNull();
    expect(untouched).not.toBe(OVERRIDE);
    expect(themeColor(await render(redefined), "slate80")).toBe(untouched);
  });

  test("a brand-new colour name is emitted as a theme variable", async () => {
    const h = await render(
      source(`define color.brandy {\n  value = "rgb(4,5,6)"\n}\n`),
    );
    expect(themeColor(h, "brandy")).toBe("rgb(4,5,6)");
  });
});
