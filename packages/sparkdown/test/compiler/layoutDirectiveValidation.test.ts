import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, isCoded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

function diagnosticsFor(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  const out: string[] = [];
  for (const docDiagnostics of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiagnostics) {
      out.push(reportText(d));
    }
  }
  return out;
}

const inStart = (line: string) => `scene start\n  ${line}\nend\n`;

const LAYOUT = `layout hud {
  text "HP"
}
`;

describe("layout lifecycle directive validation ([[open/close LAYOUT]])", () => {
  test("[[open hud]] for a defined layout produces no diagnostics", () => {
    expect(diagnosticsFor(LAYOUT + inStart("[[open hud]]"))).toEqual([]);
  });

  test("[[close hud]] for a defined layout produces no diagnostics", () => {
    expect(diagnosticsFor(LAYOUT + inStart("[[close hud]]"))).toEqual([]);
  });

  test("open/close inherit the with/over/after/wait clauses cleanly", () => {
    expect(
      diagnosticsFor(LAYOUT + inStart("[[open hud using fade over 1s after 0.2s]]")),
    ).toEqual([]);
    expect(
      diagnosticsFor(LAYOUT + inStart("[[close hud using fade over 0.5s wait]]")),
    ).toEqual([]);
  });

  test("the `ease` clause is validated (parity with images)", () => {
    expect(
      diagnosticsFor(LAYOUT + inStart("[[open hud ease not_an_ease]]")).some((m) =>
        m.includes("ease"),
      ),
    ).toBe(true);
  });

  test("opening an undefined layout warns about the layout", () => {
    const diags = diagnosticsFor(LAYOUT + inStart("[[open ghost]]"));
    expect(diags.some((m) => isUnresolved(m, "layout"))).toBe(true);
    expect(diags.some((m) => isCoded(m, "unknown-command"))).toBe(false);
  });

  test("a control verb used in the wrong bracket still warns", () => {
    const diags = diagnosticsFor(LAYOUT + inStart("[[stop hud]]"));
    expect(diags.some((m) => isCoded(m, "unknown-command"))).toBe(true);
  });
});

const MENU = `layout menu {
  slot { pause | settings }
}
layout pause {
  text "Paused"
}
layout settings {
  text "Settings"
}
`;

describe("directive validation of a layout opened inside its outer layout ([[open OUTER to LAYOUT]])", () => {
  test("a defined layout and the layouts its slot lists produce no diagnostics", () => {
    expect(diagnosticsFor(MENU + inStart("[[open menu to settings]]"))).toEqual([]);
  });

  test("clauses after the path validate cleanly", () => {
    expect(
      diagnosticsFor(MENU + inStart("[[open menu to settings using fade over 1s]]")),
    ).toEqual([]);
  });

  test("`to` followed by a layout name does NOT trigger the numeric-`to` error", () => {
    const diags = diagnosticsFor(MENU + inStart("[[open menu to settings]]"));
    expect(diags.some((m) => isCoded(m, "missing-fade-level"))).toBe(
      false,
    );
  });

  test("opening an undefined layout inside another warns about the layout", () => {
    const diags = diagnosticsFor(MENU + inStart("[[open menu to ghost]]"));
    expect(diags.some((m) => isUnresolved(m, "layout"))).toBe(true);
  });

  test("an undefined name before `to` warns about that name", () => {
    expect(diagnosticsFor(MENU + inStart("[[open nogroup to settings]]"))).toEqual([
      expect.stringContaining(coded("unresolved-name", { type: "layout", name: "nogroup" })),
    ]);
  });

  test("a layout that shows no other layout, named before `to`, is reported", () => {
    expect(diagnosticsFor(MENU + inStart("[[open pause to settings]]"))).toEqual([
      coded("listed-layout", { layout: "pause", layout_outer: "menu", directive: "[[open menu to pause]]" }),
      coded("open-path", { layout_outer: "pause", layout: "settings" }),
    ]);
  });
});

describe("[[clear LAYOUT]] (#1991)", () => {
  test("[[clear textstream]] produces no diagnostics", () => {
    expect(diagnosticsFor(inStart("[[clear textstream]]"))).toEqual([]);
  });

  test("[[clear textbox]] warns that textbox has no stream to clear", () => {
    expect(diagnosticsFor(inStart("[[clear textbox]]"))).toEqual([
      coded("clear-target", { layout: "textbox" }),
    ]);
  });
});

describe("[[open]] and [[close]] on the text box (I-2740)", () => {
  test("[[close textbox]] and [[open textbox]] name the built-in text box and produce no diagnostics", () => {
    expect(diagnosticsFor(inStart("[[close textbox]]\n  Shown by itself.\n  [[open textbox]]\n  Held up."))).toEqual([]);
  });

  test("a name that no layout has still warns", () => {
    expect(diagnosticsFor(inStart("[[close textbax]]"))).toEqual([
      expect.stringContaining(coded("unresolved-name", { type: "layout", name: "textbax" })),
    ]);
  });
});

describe("[[clear]] with no layout (#1991)", () => {
  test("warns that clear names no layout", () => {
    expect(diagnosticsFor(inStart("[[clear]]"))).toEqual([
      coded("unnamed-clear"),
    ]);
  });
});
