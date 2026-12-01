import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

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
      const raw = (d as any).message;
      out.push(typeof raw === "string" ? raw : raw?.value ?? JSON.stringify(d));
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
    expect(diags.some((m) => m.includes("Cannot find layout"))).toBe(true);
    expect(diags.some((m) => m.includes("Unrecognized"))).toBe(false);
  });

  test("a control verb used in the wrong bracket still warns", () => {
    const diags = diagnosticsFor(LAYOUT + inStart("[[stop hud]]"));
    expect(diags.some((m) => m.includes("Unrecognized"))).toBe(true);
  });
});

const MENU = `screen menu {
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
`;

describe("screen navigation directive validation ([[navigate SCREEN to LAYOUT]])", () => {
  test("a defined screen + in-screen layouts produce no diagnostics", () => {
    expect(diagnosticsFor(MENU + inStart("[[navigate menu to settings]]"))).toEqual([]);
  });

  test("clauses after the destination validate cleanly", () => {
    expect(
      diagnosticsFor(MENU + inStart("[[navigate menu to settings using fade over 1s]]")),
    ).toEqual([]);
  });

  test("`to` followed by a layout name does NOT trigger the numeric-`to` error", () => {
    const diags = diagnosticsFor(MENU + inStart("[[navigate menu to settings]]"));
    expect(diags.some((m) => m.includes("should be followed by a number"))).toBe(
      false,
    );
  });

  test("navigating to an undefined layout warns about the layout", () => {
    const diags = diagnosticsFor(MENU + inStart("[[navigate menu to ghost]]"));
    expect(diags.some((m) => m.includes("Cannot find layout"))).toBe(true);
  });

  test("an undefined screen warns about the screen", () => {
    const diags = diagnosticsFor(MENU + inStart("[[navigate nogroup to settings]]"));
    expect(diags.some((m) => m.includes("Cannot find screen"))).toBe(true);
  });

  test("a LAYOUT name used as the screen warns it's not a screen", () => {
    const diags = diagnosticsFor(MENU + inStart("[[navigate pause to settings]]"));
    expect(diags.some((m) => m.includes("Cannot find screen"))).toBe(true);
  });

  test("a bare [[navigate SCREEN]] (no `to`) warns it's incomplete", () => {
    const diags = diagnosticsFor(MENU + inStart("[[navigate menu]]"));
    expect(diags.some((m) => m.includes("Incomplete"))).toBe(true);
  });
});

describe("layout `in SCREEN` clause validation", () => {
  test("`in` referencing a defined screen is clean", () => {
    expect(
      diagnosticsFor(`screen menu {\n}\nlayout pause in menu {\n  text "x"\n}\n\nscene start\nend\n`),
    ).toEqual([]);
  });

  test("`in` referencing an undefined screen warns (typo guard)", () => {
    const diags = diagnosticsFor(
      `layout pause in menyu {\n  text "x"\n}\n`,
    );
    expect(diags.some((m) => m.includes("Cannot find screen"))).toBe(true);
  });
});

describe("[[clear LAYOUT]] (#1991)", () => {
  test("[[clear textstream]] produces no diagnostics", () => {
    expect(diagnosticsFor(inStart("[[clear textstream]]"))).toEqual([]);
  });

  test("[[clear textbox]] warns that textbox has no stream to clear", () => {
    expect(diagnosticsFor(inStart("[[clear textbox]]"))).toEqual([
      "`textbox` has no stream to clear.",
    ]);
  });
});

describe("[[open]] and [[close]] on a screen (I-2740)", () => {
  test("[[close textbox]] and [[open textbox]] name the built-in screen and produce no diagnostics", () => {
    expect(diagnosticsFor(inStart("[[close textbox]]\n  Hidden.\n  [[open textbox]]\n  Shown."))).toEqual([]);
  });

  test("a name that is neither a layout nor a screen still warns", () => {
    expect(diagnosticsFor(inStart("[[close textbax]]"))).toEqual([
      expect.stringContaining("Cannot find layout named `textbax`"),
    ]);
  });
});

describe("[[clear]] with no layout (#1991)", () => {
  test("warns that clear names no layout", () => {
    expect(diagnosticsFor(inStart("[[clear]]"))).toEqual([
      "Incomplete `clear`: name the layout to clear\n> e.g. `[[clear textstream]]`",
    ]);
  });
});
