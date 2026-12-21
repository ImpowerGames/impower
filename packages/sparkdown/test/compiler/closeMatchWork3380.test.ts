import { beforeEach, describe, expect, test, vi } from "vitest";

const calls = vi.hoisted(() => ({ editDistance: 0 }));

vi.mock("../../src/compiler/diagnostics/stringDistance", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/compiler/diagnostics/stringDistance")>();
  return {
    ...original,
    editDistance: (a: string, b: string) => {
      calls.editDistance += 1;
      return original.editDistance(a, b);
    },
  };
});

import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { closeMatch } from "../../src/compiler/diagnostics/messageFormatting";

const MAIN = "file:///proj/main.sd";

beforeEach(() => {
  calls.editDistance = 0;
});

describe("the close-match search measures only candidates near the name's length (#3380)", () => {
  test("no distance is computed for a candidate whose length is beyond the bound", () => {
    expect(closeMatch("backdrp", ["portrait_of_the_artist", "bg", "x", "backdrop"])).toBe("backdrop");
    expect(calls.editDistance).toBe(1);
  });

  test("a name written on many lines is matched against the candidates once per compile", () => {
    const lines = Array.from({ length: 40 }, () => "  [[show backdrop backdrp]]");
    const text = `define image.backdrop {\n}\n\ndefine image.portrait {\n}\n\nscene start\n${lines.join("\n")}\nend\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never,
    });
    calls.editDistance = 0;
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program;
    const suggestions = (program.diagnostics?.[MAIN] ?? []).filter(
      (d) => (d.data as { closeMatch?: { match?: string } } | undefined)?.closeMatch?.match === "backdrop",
    );
    expect(suggestions).toHaveLength(40);
    expect(calls.editDistance).toBeGreaterThan(0);
    expect(calls.editDistance).toBeLessThan(40);
  });
});
