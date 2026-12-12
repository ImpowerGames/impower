import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { compileScript, MAIN_URI } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""].join("\n");

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return (root.declarations(MAIN_URI)?.arrays.chunks ?? []).map((chunk) =>
    [...reader.instructions(chunk)].map(({ offset }) => describeInstruction(chunk, offset, root.table)),
  );
};

const diagnosticsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      severity: d.severity,
      line: d.range.start.line,
      message: typeof d.message === "string" ? d.message : d.message.value,
    }));

const compiled = (...lines: string[]) => {
  const { program } = compileScript(`${lines.join("\n")}\n${SCENE}`);
  return {
    program,
    errors: diagnosticsOf(program).filter((d) => d.severity === 1),
    code: program.chunks ? declarationCode(program.chunks) : [],
  };
};

interface Pair {
  kind: string;
  name: string;
  keyword: string[];
  define: string[];
}

const PAIRS: Pair[] = [
  {
    kind: "style",
    name: "card",
    keyword: [
      "style panel {",
      "  opacity = 1",
      "}",
      "style card as panel {",
      "  text_color = white",
      "  corner = 8px",
      "  text_weight = 400",
      "  > text { text_size = 24px }",
      "  @hovered { opacity = 0.5 }",
      "  @hovered @before, @focused @before { opacity = 1 }",
      "  @screen_size(sm) { corner = 4px }",
      "}",
    ],
    define: [
      "define style.panel {",
      "  opacity = 1",
      "}",
      "define style.card as panel {",
      '  text_color = "white"',
      '  corner = "8px"',
      "  text_weight = 400",
      '  (> text) { text_size = "24px" }',
      '  (@hovered) { opacity = "0.5" }',
      "  (@hovered @before, @focused @before) { opacity = 1 }",
      '  (@screen_size(sm)) { corner = "4px" }',
      "}",
    ],
  },
  {
    kind: "animation",
    name: "pulse",
    keyword: [
      "animation pulse {",
      "  target = layer.self",
      "  keyframes {",
      "    from { opacity = 0.4 }",
      "    50% { opacity = 1 }",
      "    to { opacity = 0.4 }",
      "  }",
      "  timing { duration = 0.8; iterations = infinite }",
      "}",
    ],
    define: [
      "define animation.pulse {",
      "  target = layer.self",
      "  keyframes {",
      "    (from) { opacity = 0.4 }",
      "    (50%) { opacity = 1 }",
      "    (to) { opacity = 0.4 }",
      "  }",
      '  timing { duration = 0.8, iterations = "infinite" }',
      "}",
    ],
  },
  {
    kind: "theme",
    name: "dusk",
    keyword: ["theme dusk {", "  color = #112233", "  radius = 8px", "  scale = 2", "}"],
    define: ["define theme.dusk {", '  color = "#112233"', '  radius = "8px"', "  scale = 2", "}"],
  },
  {
    kind: "framing",
    name: "sofa",
    keyword: ["framing sofa {", "  x = 60%", "  y = 100%", "  zoom = 1.2", "}"],
    define: ["define framing.sofa {", '  x = "60%"', '  y = "100%"', "  zoom = 1.2", "}"],
  },
  {
    kind: "stream",
    name: "phone",
    keyword: ["stream phone {", "  advance = auto", "  pause = 0.6s", "  carry = 1", "  stack = bottom", "}"],
    define: [
      "define stream.phone {",
      '  advance = "auto"',
      '  pause = "0.6s"',
      "  carry = 1",
      '  stack = "bottom"',
      "}",
    ],
  },
  {
    kind: "morph",
    name: "blink",
    keyword: [
      "morph blink {",
      "  method = match",
      "  keyframes {",
      "    from { eyes { state = open; translate = 0 8px } }",
      "    to { eyes { state = eyes.closed } }",
      "  }",
      "  timing { duration = 1; delay = 0.5 }",
      "  clips { { between { eyelash-right, eyelash-top-right }; targets { a, b } } }",
      "}",
    ],
    define: [
      "define morph.blink {",
      '  method = "match"',
      "  keyframes {",
      '    (from) { eyes { state = "open", translate = "0 8px" } }',
      '    (to) { eyes { state = "eyes.closed" } }',
      "  }",
      "  timing { duration = 1, delay = 0.5 }",
      '  clips { { between { "eyelash-right", "eyelash-top-right" }, targets { "a", "b" } } }',
      "}",
    ],
  },
];

describe("define KIND.NAME { … } declares what the keyword form of the six config kinds declares", () => {
  for (const pair of PAIRS) {
    it(`\`define ${pair.kind}.${pair.name} { … }\` and \`${pair.kind} ${pair.name} { … }\``, () => {
      const keyword = compiled(...pair.keyword);
      const define = compiled(...pair.define);
      expect(keyword.errors).toEqual([]);
      expect(define.errors).toEqual([]);
      const declared = define.program.context?.[pair.kind]?.[pair.name];
      expect(declared).toBeDefined();
      expect(declared).toEqual(keyword.program.context?.[pair.kind]?.[pair.name]);
      expect(define.code).toEqual(keyword.code);
      if (pair.kind === "style") {
        expect(define.program.styles?.[pair.name]).toEqual(keyword.program.styles?.[pair.name]);
        expect(define.program.styles?.["panel"]).toEqual(keyword.program.styles?.["panel"]);
      }
    });
  }

  it("a keyframe list in `define animation.NAME` lowers as the keyword form's list does", () => {
    const keyword = compiled(
      "animation fade {",
      "  keyframes {",
      "    { offset = 0; opacity = 0 }",
      "    { offset = 1; opacity = 1 }",
      "  }",
      "}",
    );
    const define = compiled(
      "define animation.fade {",
      "  keyframes {",
      "    { offset = 0, opacity = 0 }",
      "    { offset = 1, opacity = 1 }",
      "  }",
      "}",
    );
    expect(define.errors).toEqual([]);
    expect(define.program.context?.["animation"]?.["fade"]).toEqual(keyword.program.context?.["animation"]?.["fade"]);
    expect(define.code).toEqual(keyword.code);
  });

  it("a map-shaped `keyframes` table in `define animation.NAME` is wrapped in a list as the keyword form's is", () => {
    const keyword = compiled("animation spin {", "  keyframes { rotate = 0 360deg }", "}");
    const define = compiled("define animation.spin {", '  keyframes = { rotate = "0 360deg" }', "}");
    expect(define.errors).toEqual([]);
    expect(define.program.context?.["animation"]?.["spin"]).toEqual(keyword.program.context?.["animation"]?.["spin"]);
    expect(define.program.context?.["animation"]?.["spin"]).toMatchObject({ keyframes: [{ rotate: "0 360deg" }] });
  });
});

const STORED = ["store", "read", "write"] as const;

type Compiled = ReturnType<typeof compiled>;

const errorsBeyond = (result: Compiled, empty: Compiled) =>
  result.errors.filter((error) => !empty.errors.some((e) => e.line === error.line && e.message === error.message));

describe("stored properties and methods in the six config kinds", () => {
  for (const pair of PAIRS) {
    const empty = () => compiled(`define ${pair.kind}.probe {`, "}");
    for (const modifier of STORED) {
      it(`a \`${modifier}\` line in \`define ${pair.kind}.NAME\` reports one error naming the kind and adds no entry`, () => {
        const result = compiled(`define ${pair.kind}.probe {`, `  ${modifier} speed = 1`, "}");
        const bare = empty();
        const errors = errorsBeyond(result, bare);
        expect(errors).toHaveLength(1);
        expect(result.errors).toHaveLength(bare.errors.length + 1);
        expect(errors[0]!.line).toBe(1);
        expect(errors[0]!.message).toContain(pair.kind);
        expect(errors[0]!.message).toContain(modifier);
        expect(result.program.context?.[pair.kind]?.["probe"]).toBeDefined();
        expect(result.program.context?.[pair.kind]?.["probe"]).toEqual(bare.program.context?.[pair.kind]?.["probe"]);
        expect(result.code).toEqual(bare.code);
      });
    }

    it(`a method in \`define ${pair.kind}.NAME\` reports one error naming the kind`, () => {
      const result = compiled(`define ${pair.kind}.probe {`, "  go()", "    return 1", "  end", "}");
      const bare = empty();
      const errors = errorsBeyond(result, bare);
      expect(errors).toHaveLength(1);
      expect(result.errors).toHaveLength(bare.errors.length + 1);
      expect(errors[0]!.line).toBe(1);
      expect(errors[0]!.message).toContain(pair.kind);
      expect(errors[0]!.message).toContain("method");
    });
  }
});
