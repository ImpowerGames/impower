import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const MAIN = "file:///proj/main.sd";

const compile = (text: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const targetDiagnostics = (program: SparkProgram) =>
  (program.diagnostics?.[MAIN] ?? [])
    .filter((d) => /-(?:line|write)-target/.test(String(d.code)))
    .map((d) => ({
      line: d.range.start.line,
      character: d.range.start.character,
      end: d.range.end.character,
      message: reportText(d),
    }));

const script = (element: string, write = "@clock: 12:00") => `define config.ui {
  layouts_initial = { "hud" }
}

layout hud {
  ${element}
}

scene start
  Rain falls.
  ${write}
  The door opens.
end
`;

describe("write lines to a target no layout element is named after (#2552)", () => {
  it("warns on the target of a write to a class-bearing text element", () => {
    const program = compile(script("text.clock"));
    const found = targetDiagnostics(program);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 10, character: 3, end: 8 });
    expect(found[0]!.message).toBe(coded("class-as-line-target", { target: "clock", element: "text.clock" }));
  });

  it("does not warn when an element is named after the target", () => {
    expect(targetDiagnostics(compile(script("clock { text }")))).toEqual([]);
  });

  it("does not warn on built-in targets", () => {
    expect(targetDiagnostics(compile(script("clock { text }", "@portrait: hi")))).toEqual([]);
  });

  it("names the close match of a misspelled target", () => {
    const found = targetDiagnostics(compile(script("clock { text }", "@clok: 12:00")));
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toBe(coded("unknown-line-target-with-match", { target: "clok", match: "clock" }));
  });

  it("does not warn on an instance of a named element", () => {
    expect(targetDiagnostics(compile(script("clock { text }", "@clock#0: 12:00")))).toEqual([]);
  });

  it("warns on a dotted target, which no element is named after", () => {
    const found = targetDiagnostics(compile(script("clock { text }", "@hud.clock: 12:00")));
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("`hud.clock`");
    expect(found[0]!.message).toBe(coded("path-as-line-target", { target: "hud.clock", element: "clock" }));
  });
});
