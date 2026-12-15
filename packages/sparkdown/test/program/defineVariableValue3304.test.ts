import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { compileScript } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""].join("\n");

const diagnosticsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      severity: d.severity,
      line: d.range.start.line,
      message: typeof d.message === "string" ? d.message : d.message.value,
    }));

const compiled = (...lines: string[]) => compileScript(`${lines.join("\n")}\n${SCENE}`).program;

const KINDS = [
  { kind: "style", body: (value: string) => `define style.card { corner = ${value} }` },
  { kind: "animation", body: (value: string) => `define animation.pulse { timing { duration = ${value} } }` },
  { kind: "theme", body: (value: string) => `define theme.dusk { scale = ${value} }` },
  { kind: "framing", body: (value: string) => `define framing.near { x = "60%", y = "100%", zoom = ${value} }` },
  { kind: "stream", body: (value: string) => `define stream.main { carry = ${value} }` },
  { kind: "morph", body: (value: string) => `define morph.blink { timing { duration = ${value} } }` },
];

describe("a value naming a variable in one of the six config kinds is checked as in any define (I-3304)", () => {
  for (const { kind, body } of KINDS) {
    it(`in \`define ${kind}\`, a value naming nothing warns that the variable cannot be found`, () => {
      const found = diagnosticsOf(compiled(body("missing_value")));
      expect(found).toContainEqual(
        expect.objectContaining({ line: 0, message: expect.stringContaining("Cannot find variable named") }),
      );
      const errors = (program: SparkProgram) => diagnosticsOf(program).filter((d) => d.severity === 1);
      expect(errors(compiled(body("missing_value")))).toEqual(errors(compiled(body("2"))));
    });

    it(`in \`define ${kind}\`, a value naming a \`const\` reports what the written value reports`, () => {
      const found = diagnosticsOf(compiled("const held = 2", body("held")));
      expect(found).toEqual(diagnosticsOf(compiled("", body("2"))));
    });
  }

  it("`corner = 2 * 4` still reports the initial-value error", () => {
    const found = diagnosticsOf(compiled("define style.card { corner = 2 * 4 }"));
    expect(found).toContainEqual(
      expect.objectContaining({ severity: 1, line: 0, message: "Initial value must be a number, string, boolean, or reference" }),
    );
  });

  it("a variable's field is left out of the compiled context, as a define leaves it out", () => {
    const program = compiled('const radius = "8px"', 'define style.ledger { corner = radius, opacity = "0.5" }');
    expect(program.context?.["style"]?.["ledger"]).toEqual({ $type: "style", $name: "ledger", opacity: "0.5" });
  });
});
