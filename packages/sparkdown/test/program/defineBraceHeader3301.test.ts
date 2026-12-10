import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { compileScript, MAIN_URI } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""].join("\n");

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return root.declarations(MAIN_URI)!.arrays.chunks.map((chunk) =>
    [...reader.instructions(chunk)].map(({ offset }) =>
      describeInstruction(chunk, offset, root.table),
    ),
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

describe("define KIND.NAME { … } declares what the `with` form declares", () => {
  it("`define character.hero { … }` and `define hero as character with … end`", () => {
    const brace = compiled("define character.hero {", '  name = "Hero"', "  store trust = 0", "}");
    const withForm = compiled("define hero as character with", '  name = "Hero"', "  store trust = 0", "end");
    expect(brace.errors).toEqual([]);
    expect(withForm.errors).toEqual([]);
    expect(brace.program.context?.["character"]?.["hero"]).toEqual(
      withForm.program.context?.["character"]?.["hero"],
    );
    expect(brace.program.context?.["character"]?.["hero"]).toMatchObject({ name: "Hero", trust: 0 });
    expect(brace.code).toEqual(withForm.code);
  });

  it("`define character.O as companion { … }` and `define O as companion with … end`", () => {
    const companion = ["define companion as character with", "  store trust = 0", "end"];
    const brace = compiled(...companion, "define character.O as companion {", '  name = "O"', "}");
    const withForm = compiled(...companion, "define O as companion with", '  name = "O"', "end");
    expect(brace.errors).toEqual([]);
    expect(withForm.errors).toEqual([]);
    expect(brace.program.context?.["companion"]?.["O"]).toEqual(withForm.program.context?.["companion"]?.["O"]);
    expect(brace.program.context?.["companion"]?.["O"]).toMatchObject({ $type: "companion", $name: "O", name: "O" });
    expect(brace.code).toEqual(withForm.code);
  });

  it("a one-line body declares what the same body over several lines declares", () => {
    const oneLine = compiled('define character.hero { name = "Hero", store trust = 0 }');
    const lines = compiled("define character.hero {", '  name = "Hero"', "  store trust = 0", "}");
    expect(oneLine.errors).toEqual([]);
    expect(oneLine.program.context?.["character"]?.["hero"]).toEqual(lines.program.context?.["character"]?.["hero"]);
    expect(oneLine.code).toEqual(lines.code);
  });

  it("`define NAME { … }` declares the kind's defaults as `define NAME with … end` does", () => {
    const brace = compiled("define Lamp {", "  lit = false", "}");
    const withForm = compiled("define Lamp with", "  lit = false", "end");
    expect(brace.errors).toEqual([]);
    expect(brace.program.context?.["Lamp"]).toEqual(withForm.program.context?.["Lamp"]);
    expect(brace.code).toEqual(withForm.code);
  });
});

describe("block and table fields build the same table", () => {
  const timing = (...body: string[]) => {
    const result = compiled("define Clock {", "  size = 0", "}", "define Clock.c {", ...body, "}");
    expect(result.errors).toEqual([]);
    return { context: result.program.context?.["Clock"]?.["c"], code: result.code.at(-1) };
  };

  it("`key { … }` with `,`, with `;`, one field per line and with a trailing `,` match `key = { … }`", () => {
    const table = timing("  timing = { delay = 0, duration = 1 }");
    expect(table.context).toMatchObject({ timing: { delay: 0, duration: 1 } });
    for (const body of [
      ["  timing { delay = 0, duration = 1 }"],
      ["  timing { delay = 0; duration = 1 }"],
      ["  timing {", "    delay = 0", "    duration = 1", "  }"],
      ["  timing { delay = 0, duration = 1, }"],
    ]) {
      const block = timing(...body);
      expect(block.context, body.join(" ")).toEqual(table.context);
      expect(block.code, body.join(" ")).toEqual(table.code);
    }
  });

  it("`(> text) { a = 1 }` matches `[\"> text\"] = { a = 1 }`", () => {
    const paren = timing("  (> text) { a = 1 }");
    const bracket = timing('  ["> text"] = { a = 1 }');
    expect(bracket.context).toMatchObject({ "> text": { a: 1 } });
    expect(paren.context).toEqual(bracket.context);
    expect(paren.code).toEqual(bracket.code);
  });

  it("a list entry `{ … }` in a block matches a table in a table", () => {
    const block = timing("  layers {", "    { x = 0, y = 1 }", "    { x = 0, y = 4 }", "  }");
    const table = timing("  layers = { { x = 0, y = 1 }, { x = 0, y = 4 } }");
    expect(table.context).toMatchObject({ layers: [{ x: 0, y: 1 }, { x: 0, y: 4 }] });
    expect(block.context).toEqual(table.context);
    expect(block.code).toEqual(table.code);
  });

  it("`(text) = value` matches `[\"text\"] = value`", () => {
    const paren = timing("  (@screen_size(sm)) = 4");
    const bracket = timing('  ["@screen_size(sm)"] = 4');
    expect(paren.context).toEqual(bracket.context);
    expect(paren.code).toEqual(bracket.code);
  });
});

describe("a define's structure errors state the form", () => {
  const FORM = "`define KIND.NAME [as PARENT]";

  it.each([
    ["a header that cannot be read", ["define character.hero.more {", '  name = "Hero"', "}"], 0],
    ["a `{` on the line after the header", ["define character.hero", "{", '  name = "Hero"', "}"], 1],
    ["a missing `}`", ["define character.hero {", '  name = "Hero"'], 0],
    ["an `as` parent without a kind", ["define eve as character {", '  name = "Eve"', "}"], 0],
    ["a kind with a `with` body", ["define character.frank with", '  name = "Frank"', "end"], 0],
  ])("%s reports one error", (_label, lines, line) => {
    const { errors } = compiled(...lines);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.line).toBe(line);
    expect(errors[0]!.message).toContain(FORM);
  });

  it.each([
    ["style", "A style is declared with its own keyword: `style NAME { … }`."],
    ["animation", "An animation is declared with its own keyword: `animation NAME { … }`."],
  ])("`define %s.NAME { … }` names the kind's own keyword", (kind, message) => {
    const { errors } = compiled(`define ${kind}.box {`, "  color = 1", "}");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(message);
  });

  it("a value inside a block reports its Luau error once", () => {
    const { errors } = compiled("define Clock {", "  size = 0", "}", "define Clock.c {", "  timing { delay = print(1 2) }", "}");
    expect(errors.map((e) => [e.line, e.message])).toEqual([[4, "Expected ')' (to close '(' at column 25), got '2'"]]);
  });

  it("fields on one line need a separator", () => {
    const { errors } = compiled("define character.hero {", '  name = "Hero" color = "teal"', "}");
    expect(errors.map((e) => e.message)).toEqual(["Put `,` or `;` between fields written on the same line."]);
  });

  it("an `as` parent of another kind is refused", () => {
    const { errors } = compiled(
      "define companion as character with",
      "  store trust = 0",
      "end",
      "define Clock {",
      "  size = 0",
      "}",
      "define Clock.c as companion {",
      "  size = 1",
      "}",
    );
    expect(errors.map((e) => e.message)).toEqual([
      "`companion` is not a kind of `Clock`. A define's `as` parent is of the kind before its name: `define Clock.NAME as PARENT { … }`.",
    ]);
  });
});
