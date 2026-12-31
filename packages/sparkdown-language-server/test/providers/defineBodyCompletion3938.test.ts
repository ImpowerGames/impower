import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { accept } from "./braceCompletionHarness";
import { compilerReadsFieldAt } from "./compiledFieldHarness";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 120_000 });

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } };

const TYPES = `define character.hero {
  name = "Hero"
}

define spell {
  power = 1
  steps = 2
  look = character.hero
  aim { spread = 1 }
}

define grid {
  plain = 0
  ["my row"] = 1
  ["then"] { cell = 1 }
  ["a$b}"] { cell = 1 }
  inner { ["then"] { cell = 1 } ["my row"] = 1 }
}

define gadget {
  charge = 1
}

`;

const FIELDS = ["power", "steps", "look", "aim"];

const program = compileProject(TYPES, [{ name: "office", ext: "png", type: "image" }]);

const at = (source: string) => complete(TYPES + source, { program, config });

const labelsAt = (source: string) => at(source).labels;

const inserted = (source: string, label: string) => {
  const item = at(source).items.find((candidate) => candidate.label === label);
  expect(item, `${label} in ${labelsAt(source).join(", ")}`).toBeDefined();
  return accept((TYPES + source).replace("@1", "|"), item!).text.slice(TYPES.length);
};

describe("a define body offers its type's fields (I-579)", () => {
  test.each([
    ["an empty line", "define spell.mine {\n  @1\n}\n"],
    ["an empty line between fields", "define spell.mine {\n  power = 3\n  @1\n  steps = 4\n}\n"],
    ["a partly typed name", "define spell.mine {\n  po@1\n}\n"],
    ["a body on one line", "define spell.mine { @1 }\n"],
    ["after a comma", "define spell.mine {\n  power = 3, @1\n}\n"],
    ["the line after a field with no value", "define spell.mine {\n  look =\n  @1\n}\n"],
  ])("on %s", (_place, source) => {
    expect(labelsAt(source)).toEqual(expect.arrayContaining(FIELDS));
  });

  test("offers a builtin type's fields", () => {
    expect(labelsAt("define character.villain {\n  @1\n}\n")).toEqual(expect.arrayContaining(["name", "avatar", "aliases"]));
  });

  test("offers no color for a character, which nothing would show (I-4322)", () => {
    expect(labelsAt("define character.villain {\n  @1\n}\n")).not.toContain("color");
    expect(labelsAt("define character.villain {\n  color = @1\n}\n")).not.toContain("red10");
    expect(labelsAt("override style.card {\n  text_color = @1\n}\n")).toContain("red10");
  });

  test.each([
    ["a block", "define spell.mine {\n  aim {\n    @1\n  }\n}\n"],
    ["a table", "define spell.mine {\n  aim = { @1 }\n}\n"],
    ["a table after a comma", "define spell.mine {\n  aim = {\n    width = 1,\n    @1\n  }\n}\n"],
    ["a table after a comma and a comment", "define spell.mine {\n  aim = {\n    width = 1, -- wide\n    @1\n  }\n}\n"],
  ])("inside %s offers that field's own fields", (_place, source) => {
    const labels = labelsAt(source);
    expect(labels).toContain("spread");
    expect(labels).not.toContain("power");
  });

  test.each([
    ["a space", "define spell.mine {\n  power = 3 @1\n}\n"],
    ["a word", "define spell.mine {\n  power = 3 st@1\n}\n"],
    ["a new line in a table", "define spell.mine {\n  aim = {\n    width = 1\n    sp@1\n  }\n}\n"],
    ["a new line in a style's table", "override style.card {\n  hovered = {\n    opacity = 1\n    @1\n  }\n}\n"],
    ["a space in a style", "override style.card {\n  displayed = true @1\n}\n"],
  ])("offers no field after a finished value and %s, where the compiler asks for a comma", (_place, source) => {
    const labels = labelsAt(source);
    for (const field of [...FIELDS, "spread", "displayed", "opacity"]) expect(labels).not.toContain(field);
  });
});

describe("a field's value offers its options (I-579)", () => {
  test.each([
    ["nothing typed", "look = @1", "look = character.hero"],
    ["no space after =", "look =@1", "look = character.hero"],
    ["a partly typed name", "look = he@1", "look = character.hero"],
    ["its type and a dot typed", "look = character.@1", "look = character.hero"],
  ])("a reference field offers the definitions of its type with %s", (_place, line, written) => {
    const source = `define spell.mine {\n  ${line}\n}\n`;
    expect(inserted(source, "hero")).toBe(`define spell.mine {\n  ${written}\n}\n`);
  });

  test("a value still offers the names the script declares", () => {
    for (const typed of ["", "gr"]) {
      expect(labelsAt(`define spell.mine {\n  look = ${typed}@1\n}\n`)).toContain("grid");
    }
  });

  test("a value offers the standard library's names", () => {
    expect(labelsAt("define spell.mine {\n  power = ma@1\n}\n")).toContain("math");
    expect(labelsAt("override style.card {\n  width = ma@1\n}\n")).not.toContain("math");
  });

  test("an item of a list the type gives no fields offers the names the script declares", () => {
    for (const list of ["{ gr@1 }", "{ grid, gr@1 }", "{\n    gr@1\n  }"]) {
      expect(labelsAt(`define spell.mine {\n  tags = ${list}\n}\n`)).toContain("grid");
    }
  });

  test.each(["power = 1@1", "look = pick(@1)", 'look = "@1"'])(
    "offers no reference at %s",
    (line) => {
      expect(labelsAt(`define spell.mine {\n  ${line}\n}\n`)).not.toContain("hero");
    },
  );
});

describe("a method body offers none of the define's fields (I-3917)", () => {
  const method = (body: string) => `define spell.mine {\n  function cast(self)\n${body}\n  end\n}\n`;

  test.each([
    ["a typed word", method("    po@1")],
    ["an empty line", method("    @1")],
    ["a type on its own line", method("    local t:\n      po@1")],
    ["a member on the line after its dot", method("    self.\n      po@1")],
    ["a name after an arrow", method("    ->\n    po@1")],
    ["a method that is not closed yet", "define spell.mine {\n  function cast(self)\n    po@1\n}\n"],
    ["a function value", "define spell.mine {\n  power = function()\n    po@1\n  end\n}\n"],
  ])("at %s", (_place, source) => {
    const labels = labelsAt(source);
    for (const field of [...FIELDS, "declare"]) expect(labels).not.toContain(field);
  });

  test("a word typed there is offered the names and keywords of a statement", () => {
    expect(labelsAt(method("    po@1"))).toEqual(expect.arrayContaining(["self", "local", "return"]));
  });
});

describe("a completed key is written so that it reads back as the same key (I-3922)", () => {
  test.each([
    ["plain", "define grid.mine {\n  @1\n}\n", "define grid.mine {\n  plain = \n}\n"],
    ["my row", "define grid.mine {\n  m@1\n}\n", 'define grid.mine {\n  ["my row"] = \n}\n'],
    ["then", "define grid.mine {\n  @1\n}\n", 'define grid.mine {\n  ["then"] {  }\n}\n'],
    ["my row", "define grid.mine {\n  inner = { @1 }\n}\n", 'define grid.mine {\n  inner = { ["my row"] =  }\n}\n'],
    ["then", "define grid.mine {\n  inner = { @1 }\n}\n", 'define grid.mine {\n  inner = { ["then"] = {  } }\n}\n'],
  ])("%s", (label, source, written) => {
    expect(inserted(source, label)).toBe(written);
  });

  test("a mark that a snippet reads is escaped in a key that opens a block", () => {
    const item = at("define grid.mine {\n  @1\n}\n").items.find(({ label }) => label === "a$b}");
    expect(item?.insertText).toBe(String.raw`["a\$b\}"] { $0 }`);
  });

  test.each([
    ["a quote", 'a"b', String.raw`["a\"b"] { cell = 1 }`, String.raw`["a\\"b"]`],
    ["a quote and an equals sign", 'a"b=c', String.raw`["a\"b=c"] { cell = 1 }`, String.raw`["a\\"b=c"]`],
    ["a backslash at its end", "a\\", String.raw`["a\\"] { cell = 1 }`, String.raw`["a\\\\"]`],
  ])("a key holding %s opens a block in a body and a table entry in a table", (_mark, label, field, key) => {
    const type = `define crate {\n  ${field}\n  inner { ${field} }\n}\n\n`;
    const crate = compileProject(type);
    const insertTextIn = (body: string) =>
      complete(`${type}define crate.mine {\n  ${body}\n}\n`, { program: crate, config }).items.find(
        (item) => item.label === label,
      )?.insertText;
    expect(insertTextIn("@1")).toBe(`${key} { $0 }`);
    expect(insertTextIn("inner = { @1 }")).toBe(`${key} = { $0 }`);
  });

  test("the compiler reads the written keys back", () => {
    const compiled = compileProject(`${TYPES}define grid.mine {\n  ["my row"] = 5\n  ["then"] { cell = 6 }\n}\n`);
    expect(compiled.context?.["grid"]?.["mine"]).toMatchObject({ "my row": 5, then: { cell: 6 } });
  });
});

describe("a define named only after its kind completes as a named one does (I-4015)", () => {
  const forms = (kind: string, body: string) =>
    [`define ${kind} {\n${body}\n}\n`, `define ${kind}.chip {\n${body}\n}\n`].map((source) => labelsAt(source));

  test.each([
    ["style", "  color = rgb(image.@1)"],
    ["style", "  background_image = image.@1"],
    ["style", "  text_align = @1"],
    ["style", "  @1"],
    ["animation", "  @1"],
    ["animation", "  target = @1"],
    ["morph", "  @1"],
  ])("%s: %s", (kind, body) => {
    const [bare, named] = forms(kind, body);
    expect(bare).toEqual(named!.filter((label) => label !== "declare"));
  });

  test.each(["style", "animation", "morph"])("a define of the built-in kind %s is reported", (kind) => {
    const { diagnostics } = compileProject(`define ${kind} {\n}\n`);
    expect(Object.values(diagnostics ?? {}).flat().map(({ code }) => code)).toContain("redefined-builtin");
  });

  test("offers fields, options and pictures in the form with no name", () => {
    expect(labelsAt("override style {\n  @1\n}\n")).toContain("text_align");
    expect(labelsAt("override style {\n  text_align = @1\n}\n")).toContain("center");
    expect(labelsAt("override style {\n  background_image = image.@1\n}\n")).toContain("office");
  });

  test("offers only the number names the compiler reads in each form", () => {
    const [bare, named] = forms("animation", "  timing { iterations = @1 }");
    expect(named).toEqual(expect.arrayContaining(["Infinity", "math.huge"]));
    expect(bare).toContain("math.huge");
    expect(bare).not.toContain("Infinity");
    expect(bare).not.toContain("NaN");
  });
});

describe("a body after `override` or `replace` completes as a define's does", () => {
  test.each(["override", "replace"])("%s offers the fields it has not written yet", (keyword) => {
    const labels = labelsAt(`define spell.mine {\n}\n\n${keyword} spell.mine {\n  power = 3\n  @1\n}\n`);
    expect(labels).toEqual(expect.arrayContaining(["steps", "look", "aim"]));
    expect(labels).not.toContain("power");
  });

  test("a field's value offers its options", () => {
    expect(labelsAt("override spell {\n  look = @1\n}\n")).toContain("hero");
  });

  test("a whole kind takes the number names a named definition takes", () => {
    expect(labelsAt("override animation {\n  timing { iterations = @1 }\n}\n")).toEqual(
      expect.arrayContaining(["Infinity", "math.huge"]),
    );
  });
});

describe("a field starts only where the compiler reads one (I-4097)", () => {
  const body = (header: string) => (text: string) => `${header} {\n${text}\n}\n`;
  const block = (header: string, key: string) => (text: string) => `${header} {\n  ${key} {\n${text}\n  }\n}\n`;
  const FORMS: [string, (text: string) => string, string, string][] = [
    ["a style", body("define style.mine"), "width", "wi"],
    ["a kind's own style", body("define style"), "width", "wi"],
    ["a block in a style", block("define style.mine", "(@hovered)"), "width", "wi"],
    ["a table in a style", block("define style.mine", "hovered ="), "width", "wi"],
    ["a define of a type", body("define spell.mine"), "power", "po"],
    ["a block in a define", block("define spell.mine", "aim"), "spread", "sp"],
    ["a table in a define", block("define spell.mine", "aim ="), "spread", "sp"],
    ["a type declaration", body("define gadget"), "charge", "ch"],
  ];
  type Form = (typeof FORMS)[number];
  const isTable = ([name]: Form) => name.startsWith("a table");
  const offers = ([, write, field, word]: Form, before: string, after = "") =>
    ["", word].map((typed) =>
      labelsAt(write(`${before.replace("KEY", field)}${typed}@1${after.replace("KEY", field)}`)).includes(field),
    );

  const UNFINISHED = [
    "1 +",
    "1\n+",
    '"a" ..',
    "true and",
    "1 >",
    "not",
    "-",
    "7 %",
    "50%",
    "90.5%",
    "{ 1 } +",
    "a.",
    "a:",
    "a[1",
    "(",
    "1 + (2 *",
    "math.max(",
    "math.max(1,",
    "pick({ a = 1 },",
    "`a {",
    "a < b and c >",
    "a :: Array<number> + b < c >",
    "(1 :: number) < 2 >",
    "a ::",
    "a :: Map<",
    "a :: Map<string,",
    "a :: Map<string, Array<number>,",
    "a :: Map<typeof(1 + 2),",
    "if a",
    "if a then 1",
    "if a then 1 else",
    "if true then { spread = 1 }",
    "if true then (function() return 1 end)",
    "function() for i = 1, 3",
    "= 1 +",
    "= not",
    "1 = 2 ..",
    "a b +",
    "a b(",
    "1 | 2 +",
  ];

  const OPEN = ["pick({", "pick {", "pick { 1,", "1 + {", "function() return 1", "function() while a do"];

  const FINISHED = [
    "1",
    "-1",
    "10px",
    "#fff",
    '"and"',
    '"50%"',
    "(1)",
    "{ 1 }",
    "pick(1, 2)",
    "`a {b} c {d}`",
    "a :: Array<number>",
    "a :: Map<typeof(1 + 2), number>",
    "(1 :: number) < 2",
    "pick(1 :: number, 2 < 3)",
    "if a then 1 elseif b then 2 else 3",
    "if true then { spread = 1 } else 2",
    "function() if a then return 1 end end",
    "function() for i = 1, 3 do end end",
  ];

  const TYPE_OVER_TWO_LINES = "a :: Map<string,\nArray<number>>";

  const MISTAKEN = ["1 + * 2", "pick(1 2)", "(1 2)", "pick(1,, 2)", "if a the 1 else 2", "a b", "a :: 5", "= 1", "1 = 2", "1 + + 2", "1 | 2", "1 => 2", "a b c", "function() while a f() end end"];

  const STRAY_THEN_UNFINISHED = ["1 2\n3 +", "a b\nc(", "1 = 2\nnot", "1 2 3\n4\n5 +", "pick(1 2)\n3 +", "{ 1 2 } +", "({ 1 2 }", "{ 1 2 }\n3 +", "| 1 +"];

  const BROKEN = ["1 2\n3", "{ 1 2 }", "{ spread = 1 + }", "{ spread = }", "{ 1 { 2 } }", "{ a = { 1 2 } }", "{ 1 2\n}", "({ 1 2 })", "(1 + )", "|", "| -- note"];

  const agrees = async (form: Form, before: string, after = "") => {
    await new Promise((resolve) => setImmediate(resolve));
    const [, write, field] = form;
    const marked = write(`${before.replace("KEY", field)}@1${after.replace("KEY", field)}`);
    const reads = compilerReadsFieldAt(TYPES + marked.replace(/^define (?=(?:style|gadget) )/, "override "));
    expect(offers(form, before, after), before).toEqual([reads, reads]);
    return reads;
  };

  test.each(FORMS)("%s offers its fields after a value exactly where the compiler reads one", async (...form) => {
    const end = isTable(form) ? ",\n" : "\n";
    const values = [...UNFINISHED, ...FINISHED, TYPE_OVER_TWO_LINES, ...MISTAKEN, ...STRAY_THEN_UNFINISHED, ...BROKEN];
    const read: string[] = [];
    for (const value of values) {
      if (await agrees(form, `KEY = ${value}${end}`)) read.push(value);
    }
    expect(read).toEqual(expect.arrayContaining(FINISHED));
    expect(read.length).toBeLessThan(values.length);
  });

  test.each(FORMS)("%s offers its fields after a gap exactly where the compiler reads one", async (...form) => {
    for (const gap of [" ", "\n\n", " -- note\n", "\n-- note\n", " --[[ a\nb ]]\n"]) {
      await agrees(form, `KEY = 1 +${gap}`);
      await agrees(form, `KEY = a :: Map<string,${gap}`);
      await agrees(form, `KEY = 1${gap}`);
    }
    for (const before of ["", "-- note\n", "KEY = 1;\n", "KEY = 1, -- note\n\n", "KEY = 1, "]) {
      expect(await agrees(form, before), before).toBe(true);
    }
    for (const before of ["KEY =\n", "KEY =\n\n", "KEY: { spread = 1 + }\n", "|\n", "first = 1,\nKEY = 1 +\n"]) {
      await agrees(form, before);
    }
    await agrees(form, "KEY = 1 +\n", "\nnext = 2");
    await agrees(form, "KEY = 1,\n", "\nnext = 2");
  });

  test.each(FORMS)("%s offers no field inside a table or a function that the value leaves open", (...form) => {
    for (const value of OPEN) {
      expect(offers(form, `KEY = ${value}\n`), value).toEqual([false, false]);
    }
  });

  test.each(FORMS)("%s offers no field where the compiler asks for a separator", (...form) => {
    for (const before of ["KEY = 1 ", "KEY = { 1 2 } ", ...(isTable(form) ? ["KEY = 1\n", "KEY = 1 -- note\n\n"] : [])]) {
      expect(offers(form, before), before).toEqual([false, false]);
    }
  });

  const SPAN = "--[[ a\nb ]] ";

  test.each(FORMS)("%s offers its fields after a comment that follows no value, and none where a separator is still missing", (...form) => {
    for (const before of ["--[[ a ]] ", SPAN, `KEY = 1, ${SPAN}`, `KEY = 1; ${SPAN}`]) {
      expect(offers(form, before), before).toEqual([true, true]);
    }
    for (const before of ["KEY = 1 --[[ a ]] ", `KEY = 1 ${SPAN}`, `KEY = 1 + ${SPAN}`, `KEY = ${SPAN}`]) {
      expect(offers(form, before), before).toEqual([false, false]);
    }
  });

  test("a comment that spans lines ends a list entry, and a field still needs a separator after it, as the compiler reads both (I-4099)", () => {
    const missingSeparators = (entries: string) => {
      const { diagnostics } = compileProject(`define spell {\n  aim { spread = 1, reach = 1 }\n}\ndefine spell.mine {\n  aim {\n${entries}\n  }\n}\n`);
      return Object.values(diagnostics ?? {}).flat().filter(({ code }) => code === "unseparated-fields").length;
    };
    const aim = FORMS.find(([name]) => name === "a block in a define")!;
    expect(missingSeparators(`1 ${SPAN}spread = 2`)).toBe(0);
    expect(offers(aim, `1 ${SPAN}`)).toEqual([true, true]);
    expect(missingSeparators(`reach = 1 ${SPAN}spread = 2`)).toBe(1);
    expect(offers(aim, `reach = 1 ${SPAN}`)).toEqual([false, false]);
  });

  test("a broken table offers its own fields before its closing brace only while the compiler still reads them", () => {
    expect(labelsAt("define spell.mine {\n  aim = { reach = 1 +,\n  @1\n  }\n}\n")).toContain("spread");
    expect(labelsAt("define spell.mine {\n  aim = { reach = 1 2,\n  @1\n  }\n}\n")).not.toContain("spread");
    expect(labelsAt("define spell.mine {\n  aim = { reach = 1 2,\n  @1\n  }\n}\n")).not.toContain("power");
    expect(labelsAt("define spell.mine {\n  aim = { reach = 1 2,\n  @1\n}\n")).not.toContain("power");
  });

  test("a line after a method is judged as one before it is", () => {
    const method = "  function cast(self)\n    return 1 +\n  end\n";
    const after = (line: string, typed: string) => labelsAt(`define spell.mine {\n  steps = 1\n${method}${line}  ${typed}@1\n}\n`);
    const read = compileProject(`${TYPES}define spell.closed {\n  steps = 1\n${method}  power = 77\n}\n\ndefine spell.unfinished {\n  steps = 1\n${method}  3 +\n  power = 77\n}\n`).context?.["spell"];
    expect([read?.["closed"]?.power, read?.["unfinished"]?.power]).toEqual([77, 1]);
    for (const typed of ["", "po"]) {
      expect(after("", typed)).toContain("power");
      expect(after("  3 +\n", typed)).not.toContain("power");
    }
  });

  test("a table in parentheses offers the fields a table does, as the compiler reads both alike", () => {
    expect(labelsAt("define spell.mine {\n  aim = ({\n    @1\n  })\n}\n")).toContain("spread");
    expect(labelsAt("define style.mine {\n  hovered = ({\n    wi@1\n  })\n}\n")).toContain("width");
  });

  test("a method before the cursor is no part of a value", () => {
    const method = "  function cast(self)\n    if self then\n      return 1\n    end\n  end\n";
    for (const field of ["", "  steps = 1\n"]) {
      for (const typed of ["", "po"]) {
        expect(labelsAt(`define spell.mine {\n${field}${method}  ${typed}@1\n}\n`), field).toContain("power");
        expect(labelsAt(`define spell.mine {\n${method}${field}  steps = 1 +\n  ${typed}@1\n}\n`), field).not.toContain("power");
      }
    }
  });

  test("a type declaration compiled as written offers no field after an operator, and the names in scope for a word", () => {
    const written = (typed: string) => {
      const source = `define gadget {\n  power = 1 +\n    ${typed}@1\n}\n`;
      return complete(source, { program: compileProject(source.replace("@1", "")), config }).labels;
    };
    expect(written("")).not.toContain("power");
    expect(written("ma")).not.toContain("power");
    expect(written("ma")).toContain("math");
  });
});
