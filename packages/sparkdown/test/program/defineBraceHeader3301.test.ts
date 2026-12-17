import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { defineNodeAt, definitionFieldSources, planDefinitionEdits } from "../../src/compiler/utils/definitionFieldSources";
import { compileScript, MAIN_URI } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""].join("\n");

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return (root.declarations(MAIN_URI)?.arrays.chunks ?? []).map((chunk) =>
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

  it("a parenthesised key holding a Luau keyword is that text", () => {
    const paren = timing("  (end) { a = 1 }", "  (else) = 1");
    const bracket = timing('  ["end"] = { a = 1 }', '  ["else"] = 1');
    expect(bracket.context).toMatchObject({ end: { a: 1 }, else: 1 });
    expect(paren.context).toEqual(bracket.context);
    expect(paren.code).toEqual(bracket.code);
  });

  it("a positional value that begins with `(` is a value, not a key", () => {
    const block = timing("  values {", "    (1 + 2) * 3", "  }");
    const table = timing("  values = { (1 + 2) * 3 }");
    expect(block.code).toEqual(table.code);
  });

  it.each([
    [["    1", "    2"], "{ 1, 2 }"],
    [["    1", "    -2"], "{ 1, -2 }"],
    [['    "a"', "    (1 + 2)"], '{ "a", (1 + 2) }'],
  ])("positional values one per line in a block are one entry each: %j", (lines, table) => {
    const block = timing("  values {", ...lines, "  }");
    expect(block.code).toEqual(timing(`  values = ${table}`).code);
  });

  it("a call at the end of a block spreads its values as it does at the end of a table", () => {
    const block = timing('  values { 1, string.byte("ab", 1, 2) }');
    const table = timing('  values = { 1, string.byte("ab", 1, 2) }');
    expect(block.code).toEqual(table.code);
  });
});

describe("a brace define's members end where its body does", () => {
  it("a call statement in a brace body reads as it does in a `with` body", () => {
    const brace = compiled("define Lamp {", '  print("hi")', "}");
    const withForm = compiled("define Lamp with", '  print("hi")', "end");
    expect(brace.errors).toEqual(withForm.errors);
    expect(brace.code).toEqual(withForm.code);
  });

  it("a block left open in a `with` body reports its missing `}` and leaves the define its `end`", () => {
    const { errors } = compiled("define soft as shadow with", "  timing {", "    delay = 0", "end");
    expect(errors.map((e) => [e.line, e.message.split(".")[0]])).toEqual([[1, "This block is missing its closing `}`"]]);
  });

  it("a call statement before the body's `}` on its line leaves the `}` to the body", () => {
    const { program, errors } = compiled("define Lamp {", '  print("hi") }', "define character.bob {", '  name = "Bob"', "}");
    expect(errors).toEqual([]);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it.each([
    ["define {", "This define has no name"],
    ["define as {", "`as` cannot be a define name. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`)."],
  ])("`%s … }` declares nothing and ends at its body's `}`, before the next define", (header, message) => {
    const { program } = compileScript([header, '  name = "Hero"', "}", "define character.bob {", '  name = "Bob"', "}", SCENE].join("\n"));
    const errors = diagnosticsOf(program).filter((d) => d.severity === 1);
    expect(errors.map((e) => [e.line, e.message.split(":")[0]])).toEqual([[0, message.split(":")[0]]]);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
    expect(Object.keys(program.context ?? {})).not.toContain("as");
  });

  it.each(["define { end", "define {{ end", "define a{ a end", "define character.a { character.a end"])(
    "`%s` inside a block leaves the block its `end`",
    (line) => {
      const { program } = compileScript(["scene start", `  if true then ${line}`, "  Hi.", "end", ""].join("\n"));
      const messages = diagnosticsOf(program).filter((d) => d.severity === 1).map((d) => d.message);
      expect(messages.filter((m) => m.includes("missing its closing `end`"))).toEqual([]);
    },
  );

  it.each(["--[[ starts with a hat ]]", "--[==[ with ]==]", "--[[a]] --[[ with ]]"])(
    "a `with` in the block comment %s of a brace header leaves it a brace header",
    (comment) => {
      const { program, errors } = compiled(
        `define character.alice ${comment} {`,
        '  name = "Alice"',
        "}",
        "define character.bob {",
        '  name = "Bob"',
        "}",
      );
      expect(errors).toEqual([]);
      expect(program.context?.["character"]?.["alice"]).toMatchObject({ name: "Alice" });
      expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
    },
  );

  it("a `with` in a brace header's line comment leaves it a brace header whose `{` is on the next line", () => {
    const { program, errors } = compiled(
      "define character.alice -- compatible with v2",
      "{",
      '  name = "Alice"',
      "}",
      "define character.bob {",
      '  name = "Bob"',
      "}",
    );
    expect(errors.map((e) => [e.line, e.message.split(":")[0]])).toEqual([[1, "A define's `{` goes at the end of its header line"]]);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it("a `with` body whose header line ends in a table after a comment keeps its members", () => {
    const { program, errors } = compiled("define Lamp with --[[c]] data = { 1, 2 }", "  lit = false", "end");
    expect(errors).toEqual([]);
    expect(program.context?.["Lamp"]?.["$default"]).toMatchObject({ data: [1, 2], lit: false });
  });

  it.each([
    ['define hero as true with a = { 1 }\n  name = "Hero"\nend', "`true` cannot be an `as` parent"],
    ["define as tone with a = { 1 }\n  pitch = 1\nend", "This define has no name"],
    ['define hero as "--" with\n  name = "Hero"\nend', '`"--"` cannot be an `as` parent'],
  ])("`%s` reads its body to `end` and reports its header", (text, message) => {
    const { program, errors } = compiled(...text.split("\n"), "define character.bob {", '  name = "Bob"', "}");
    expect(errors.map((e) => [e.line, e.message.slice(0, message.length)])).toEqual([[0, message]]);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it.each([
    'define as companion\n  name = "Hero"',
    'define as\n{\n  name = "Hero"\n}',
    'define as.hero\n{\n  name = "Hero"\n}',
    "define 123\n{\n  x = 1\n}",
    'define character.hero as "play with fire" {\n  name = "Hero"\n}',
  ])("`%s` ends as a brace define and leaves the next define its own", (text) => {
    const { program, errors } = compiled(...text.split("\n"), "define character.bob {", '  name = "Bob"', "}");
    expect(errors.length).toBeGreaterThan(0);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it.each([
    "define Lamp with\n  --[[ { ]]print(1)\n  lit = false\nend",
    "define Lamp with\n  --[[{]]print(1)\n  lit = false\nend",
    "define Lamp {\n  --[[ { ]]print(1)\n  lit = false\n}",
  ])("a call after a block comment holding `{` leaves the next member its own: %j", (text) => {
    const { program, errors } = compiled(...text.split("\n"), "define character.bob {", '  name = "Bob"', "}");
    expect(errors).toEqual([]);
    expect(program.context?.["Lamp"]?.["$default"]).toMatchObject({ lit: false });
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it("a method left open after a block comment holding `{` leaves the define its `end`", () => {
    const { program, errors } = compiled(
      "define Lamp with",
      "  --[[ { ]]f()",
      "    if true then",
      "      return 1",
      "    end",
      "end",
      "define character.bob {",
      '  name = "Bob"',
      "}",
    );
    expect(errors.filter((e) => e.message.includes("missing its closing `end`"))).toEqual([]);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it.each(["-- note", "--[[c]]"])("a trailing `%s` is not part of an unreadable `as` parent", (comment) => {
    const { errors } = compiled(`define character.hero as true ${comment}`, '  name = "Hero"');
    expect(errors[0]?.message).toMatch(/^`true` cannot be an `as` parent/);
  });

  it.each([
    'define as --[[c]] {\n  name = "Hero"\n}',
    "define 123 --[[c]] {\n  x = 1\n}",
    'define as companion --[[c]] {\n  name = "Hero"\n}',
    'define as companion --[[c]] extra\n  name = "Hero"',
    "define 123 --[[c]] 456\n  x = 1",
    'define character.hero as [[play with fire]] {\n  name = "Hero"\n}',
    "define with! {\n  envelope {\n    attack = 0.1\n  }\n}",
    "define with --[[c]] ! {\n  envelope {\n    attack = 0.1\n  }\n}",
  ])("`%s` ends as a brace define and leaves the next define its own", (text) => {
    const { program, errors } = compiled(...text.split("\n"), "define character.bob {", '  name = "Bob"', "}");
    expect(errors.length).toBeGreaterThan(0);
    expect(program.context?.["character"]?.["bob"]).toMatchObject({ name: "Bob" });
  });

  it("`define as --[[c]] { … }` inside a block leaves the block its `end`", () => {
    const { program } = compileScript(
      ["scene start", "  if true then", "    define as --[[c]] {", "      x = 1", "    }", "  end", "  Hi.", "end", ""].join("\n"),
    );
    const messages = diagnosticsOf(program).filter((d) => d.severity === 1).map((d) => d.message);
    expect(messages.filter((m) => m.includes("missing its closing `end`"))).toEqual([]);
  });

  it("`define as companion` inside a block leaves the block its `end`", () => {
    const { program } = compileScript(["scene start", "  if true then", "    define as companion", "  end", "  Hi.", "end", ""].join("\n"));
    const messages = diagnosticsOf(program).filter((d) => d.severity === 1).map((d) => d.message);
    expect(messages.filter((m) => m.includes("missing its closing `end`"))).toEqual([]);
  });

  it.each([
    ["at column 0", "define Lamp { toggle()\nself.lit = not self.lit\nend }"],
    ["indented", "define Lamp { toggle()\n  self.lit = not self.lit\n  end }"],
  ])("a method right after a brace body's `{` keeps a body line written %s", (_label, text) => {
    const brace = compiled(...text.split("\n"));
    const formatted = compiled("define Lamp {", "  toggle()", "    self.lit = not self.lit", "  end", "}");
    expect(brace.errors).toEqual(formatted.errors);
    expect(brace.code).toEqual(formatted.code);
  });

  it("a `with` body that begins with a table keeps its fields", () => {
    const { program } = compileScript(["define Lamp with", "  { 1, 2 }", "  lit = false", "end", SCENE].join("\n"));
    expect(program.context?.["Lamp"]?.["$default"]).toMatchObject({ lit: false });
  });

  it("a method on a one-line brace body reads as it does on a one-line `with` body", () => {
    const brace = compiled("define Lamp { toggle() self.lit = not self.lit end }");
    const withForm = compiled("define Lamp with toggle() self.lit = not self.lit end end");
    expect(brace.errors).toEqual(withForm.errors);
    expect(brace.code).toEqual(withForm.code);
  });

  it("`define as PARENT with … end` has no name and reads its body to `end`", () => {
    const { program } = compileScript(["define as tone with", "  pitch = 1", "end", SCENE].join("\n"));
    const errors = diagnosticsOf(program).filter((d) => d.severity === 1);
    expect(errors.map((e) => [e.line, e.message.split(":")[0]])).toEqual([[0, "This define has no name"]]);
  });

  it("`define as { … }` left open inside a block leaves the block its `end`", () => {
    const { program } = compileScript(["scene start", "  if true then", "    define as {", "      x = 1", "  end", "  Hi.", "end", ""].join("\n"));
    const messages = diagnosticsOf(program).filter((d) => d.severity === 1).map((d) => d.message);
    expect(messages.filter((m) => m.includes("missing its closing `end`"))).toEqual([]);
  });

  it("a brace define left open inside a block leaves the block its `end`", () => {
    const { program } = compileScript(
      ["scene start", "  if true then", "    define character.hero {", '      name = "Hero"', "  end", "  Hi.", "end", ""].join("\n"),
    );
    const messages = diagnosticsOf(program).filter((d) => d.severity === 1).map((d) => d.message);
    expect(messages.some((m) => m.includes("missing its closing `}`"))).toBe(true);
    expect(messages.filter((m) => m.includes("missing its closing `end`"))).toEqual([]);
  });
});

describe("a block's field sources", () => {
  const sourcesOf = (source: string) => {
    const registry = new SparkdownDocumentRegistry(["semantics"]);
    registry.set({ textDocument: { uri: MAIN_URI, text: source, version: 1, languageId: "sparkdown" } });
    const document = registry.get(MAIN_URI)!;
    const sources = definitionFieldSources(document, defineNodeAt(registry.tree(MAIN_URI)!, document, 0)!);
    return Object.fromEntries(Object.entries(sources).map(([path, { kind, value }]) => [path, { kind, value }]));
  };

  it.each([
    ["the first field", "volume", "define synth.lead { pitch = 1 }\n"],
    ["the last field", "pitch", "define synth.lead { volume = 0.5 }\n"],
  ])("resetting %s of a one-line body keeps its separators valid", (_label, field, expected) => {
    const text = "define synth.lead { volume = 0.5, pitch = 1 }\n";
    const registry = new SparkdownDocumentRegistry(["semantics"]);
    registry.set({ textDocument: { uri: MAIN_URI, text, version: 1, languageId: "sparkdown" } });
    const document = registry.get(MAIN_URI)!;
    const result = planDefinitionEdits(document, defineNodeAt(registry.tree(MAIN_URI)!, document, 0)!, [{ kind: "reset", path: [field] }], "synth");
    if ("refused" in result) throw new Error(result.refused);
    let out = text;
    for (const { range, newText } of [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start))) {
      out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
    }
    expect(out).toBe(expected);
  });

  it.each([
    ["a comment", "define synth.lead {\n  -- keep\n  volume = 0.5, pitch = 1\n}\n", "-- keep"],
    ["a method", "define synth.lead {\n  volume = 0.5, pitch = 1\n  play()\n    print(self.volume)\n  end\n}\n", "play()"],
    ["fields with trailing separators", "define synth.lead {\n  -- keep\n  volume = 0.5,\n  pitch = 1,\n}\n", "-- keep"],
    ["a comment before a separator", "define synth.lead {\n  volume = 0.5 --[[keep]],\n  pitch = 1\n}\n", "--[[keep]]"],
    ["a comment inside a block field", "define synth.lead {\n  envelope {\n    -- keep\n    attack = 0.1\n  }\n}\n", "-- keep"],
    ["no separator on a line of its own", "define synth.lead {\n  volume = 0.5\n  ,\n  pitch = 1\n}\n", "define synth.lead {"],
  ])("resetting every field of a body keeps %s", (_label, text, kept) => {
    const registry = new SparkdownDocumentRegistry(["semantics"]);
    registry.set({ textDocument: { uri: MAIN_URI, text, version: 1, languageId: "sparkdown" } });
    const document = registry.get(MAIN_URI)!;
    const result = planDefinitionEdits(document, defineNodeAt(registry.tree(MAIN_URI)!, document, 0)!, [{ kind: "reset", path: [] }], "synth");
    if ("refused" in result) throw new Error(result.refused);
    let out = text;
    for (const { range, newText } of [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start))) {
      out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
    }
    expect(out).toContain(kept);
    expect(out).not.toContain("volume =");
    expect(out).not.toContain("pitch =");
    expect(out).not.toContain("attack =");
    expect(out).not.toMatch(/[{,]\s*,/);
  });

  it("a block of list entries and positional values reads as the table of them does", () => {
    const block = sourcesOf(["define Clock.c {", "  layers {", "    { x = 0, y = 1 }", "    { x = 2 }", "  }", "  values { 1, 2 }", "}", ""].join("\n"));
    const table = sourcesOf(["define Clock.c {", "  layers = { { x = 0, y = 1 }, { x = 2 } }", "  values = { 1, 2 }", "}", ""].join("\n"));
    expect(block).toMatchObject({ layers: { kind: "list" }, "layers.1.x": { kind: "literal", value: 2 }, "values.1": { kind: "literal", value: 2 } });
    expect(block).toEqual(table);
  });
});

describe("a brace define's fields annotate as a `with` define's", () => {
  const referencesOf = (source: string) => {
    const registry = new SparkdownDocumentRegistry(["references"]);
    registry.set({ textDocument: { uri: MAIN_URI, text: source, version: 1, languageId: "sparkdown" } });
    const out: { text: string; declaration?: string; kind?: string; symbolIds?: string[] }[] = [];
    const cursor = registry.annotations(MAIN_URI).references.iter();
    while (cursor.value) {
      const { declaration, kind, symbolIds } = cursor.value.type;
      out.push({ text: source.slice(cursor.from, cursor.to), declaration, kind, symbolIds });
      cursor.next();
    }
    return out;
  };

  it("an `aliases` block declares each alias, as an `aliases` table does", () => {
    const aliasesOf = (line: string) =>
      referencesOf(["define character.hero {", '  name = "Hero"', line, "}", ""].join("\n"))
        .filter((r) => r.declaration === "character_alias")
        .map((r) => r.symbolIds);
    const table = aliasesOf('  aliases = { "H", "The Hero" }');
    expect(table).toHaveLength(2);
    expect(aliasesOf('  aliases { "H", "The Hero" }')).toEqual(table);
  });

  it("a block's key is the define's field and its own fields are keyed under it, and only the define's own name is the character's name", () => {
    const source = ["define character.hero {", '  name = "Hero"', "  sub {", '    name = "Inner"', "  }", "  (> text) = other", "}", ""].join("\n");
    const references = referencesOf(source);
    expect(references.filter((r) => r.declaration === "property").map((r) => [r.text, r.symbolIds])).toEqual([
      ["name", ["character.hero.name"]],
      ["sub", ["character.hero.sub"]],
      ["name", ["character.hero.sub.name"]],
      ["text", ["character.hero.text"]],
    ]);
    expect(references.filter((r) => r.declaration === "character_name").map((r) => r.symbolIds)).toEqual([
      ["character.?.name=Hero"],
    ]);
    expect(references.filter((r) => r.text === "sub" && r.kind === "read")).toEqual([]);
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
    ["layout", "A layout is declared with its own keyword: `layout NAME { … }`."],
    ["component", "A component is declared with its own keyword: `component NAME { … }`."],
    ["screen", "A screen is declared with its own keyword: `screen NAME { … }`."],
  ])("`define %s.NAME { … }` names the kind's own keyword", (kind, message) => {
    const { errors } = compiled(`define ${kind}.box {`, "  color = 1", "}");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(message);
  });

  it("a block field whose value fails on the next line reports it once, with no separator error", () => {
    const { errors } = compiled("define Clock {", "  size = 0", "}", "define Clock.c {", "  timing {", "    delay =", "      +", "  }", "}");
    const messages = errors.map((e) => e.message);
    expect(messages.filter((m) => m.startsWith("Put `,`"))).toEqual([]);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it("a value inside a block reports its Luau error once", () => {
    const { errors } = compiled("define Clock {", "  size = 0", "}", "define Clock.c {", "  timing { delay = print(1 2) }", "}");
    expect(errors.map((e) => [e.line, e.message])).toEqual([[4, "Expected ')' (to close '(' at column 25), got '2'"]]);
  });

  it("fields on one line need a separator", () => {
    const { errors } = compiled("define character.hero {", '  name = "Hero" color = "teal"', "}");
    expect(errors.map((e) => e.message)).toEqual(["Put `,` or `;` between fields written on the same line."]);
  });

  it("a field on the line where the field before it ends its value needs a separator", () => {
    const { errors } = compiled("define character.hero {", "  color =", '    "teal" age = 1', "}");
    expect(errors.map((e) => [e.line, e.message])).toEqual([[2, "Put `,` or `;` between fields written on the same line."]]);
  });

  it.each([
    ["an `as` parent", 'define character.X as layout { name = "X" }', "A layout is declared with its own keyword"],
    ["a kind", 'define layout.box as character { name = "X" }', "A layout is declared with its own keyword"],
    ["an `as` parent of another kind", 'define character.X as style { name = "X" }', "`style` is not a kind of `character`"],
    ["the kind of a parent of another kind", 'define style.box as character { opacity = "1" }', "No style is named `character`"],
  ])("a tree kind, or a parent of another kind, as %s reports one error", (_label, line, message) => {
    const { errors } = compiled(line);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(message);
  });

  it.each([
    ["a kind declared in the script", ["define Clock {", "  size = 0", "}", "define character.O as Clock {", '  name = "O"', "}"], "Clock"],
    ["a built-in kind", ["define character.O as color {", '  name = "O"', "}"], "color"],
  ])("%s is refused as an `as` parent of another kind", (_label, lines, parent) => {
    const { errors } = compiled(...lines);
    expect(errors.map((e) => e.message)).toEqual([
      `\`${parent}\` is not a kind of \`character\`. A define's \`as\` parent is of the kind before its name: \`define character.NAME as PARENT { … }\`.`,
    ]);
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
