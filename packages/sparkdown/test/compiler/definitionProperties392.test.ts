import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";

const MAIN = "inmemory:///main.sd";
const STORY = "scene start\n  A coin.\nend\n\n";
const FIRST_LINE = STORY.split("\n").length - 1;

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: STORY + text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const compile = (text: string) => configured(text).compile({ textDocument: { uri: MAIN } } as never).program;

const reported = (program: ReturnType<typeof compile>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((diagnostic: any) => ({
      ...diagnostic,
      text: typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value,
    }));

const problems = (text: string): string[] => reported(compile(text)).map((diagnostic) => diagnostic.text);

const unknown = (key: string, owner: string, suggestion?: string) =>
  `Cannot add property \`${key}\` to ${owner}.${suggestion ? ` Did you mean \`${suggestion}\`?` : ""} To add it on purpose, write \`declare ${key}\`.`;

const unknownInTable = (key: string, owner: string, table: string, suggestion?: string) =>
  `Cannot add property \`${key}\` to ${owner}.${suggestion ? ` Did you mean \`${suggestion}\`?` : ""} To add it on purpose, write it in a block instead of a table: \`${table.replace("…", `declare ${key} = …`)}\`.`;

const redundant = (key: string, owner: string) =>
  `Property \`${key}\` is already declared by ${owner}; remove \`declare\` to override it.`;

const SPELL = [
  "define spell {",
  "  power = 1",
  "  school {",
  "    element = \"fire\"",
  "    rank = 1",
  "  }",
  "  steps {",
  "    {",
  "      word = \"\"",
  "      pause = 0",
  "    }",
  "  }",
  "}",
  "",
].join("\n");

interface Kind {
  label: string;
  root: string;
  type: string;
  property: string;
  misspelled: string;
  value: string;
  block: string;
  inner: string;
  innerMisspelled: string;
  list: string;
  item: string;
  itemMisspelled: string;
}

const KINDS: Kind[] = [
  {
    label: "a custom type",
    root: SPELL,
    type: "spell",
    property: "power",
    misspelled: "powr",
    value: "2",
    block: "school",
    inner: "element",
    innerMisspelled: "elemnt",
    list: "steps",
    item: "pause",
    itemMisspelled: "pawse",
  },
  {
    label: "a built-in type",
    root: "",
    type: "animation",
    property: "target",
    misspelled: "targt",
    value: "layer.self",
    block: "timing",
    inner: "duration",
    innerMisspelled: "durtion",
    list: "keyframes",
    item: "opacity",
    itemMisspelled: "opacty",
  },
];

describe.each(KINDS)("a definition built on $label", (kind) => {
  const { root, type } = kind;
  const owner = `${type} \`mine\``;
  const define = (...body: string[]) => `${root}define ${type}.mine {\n${body.map((line) => `  ${line}\n`).join("")}}\n`;

  test("may set every property the type declares", () => {
    expect(
      problems(
        define(
          `${kind.property} = ${kind.value}`,
          `${kind.block} {`,
          `  ${kind.inner} = 1`,
          "}",
          `${kind.list} {`,
          "  {",
          `    ${kind.item} = 1`,
          "  }",
          "}",
        ),
      ).filter((text) => text.includes("property") || text.includes("Property")),
    ).toEqual([]);
  });

  test("warns about a property near a declared one and suggests it", () => {
    expect(problems(define(`${kind.misspelled} = 1`))).toEqual([unknown(kind.misspelled, owner, kind.property)]);
  });

  test("warns about a property near nothing without a suggestion", () => {
    expect(problems(define("zzqx = 1"))).toEqual([unknown("zzqx", owner)]);
  });

  test("warns inside a nested block", () => {
    expect(problems(define(`${kind.block} {`, `  ${kind.innerMisspelled} = 1`, "  zzqx = 2", "}"))).toEqual([
      unknown(kind.innerMisspelled, owner, kind.inner),
      unknown("zzqx", owner),
    ]);
  });

  test("warns inside a list item", () => {
    expect(problems(define(`${kind.list} {`, "  {", `    ${kind.itemMisspelled} = 1`, "  }", "}"))).toEqual([
      unknown(kind.itemMisspelled, owner, kind.item),
    ]);
  });

  test("warns about a property written in a list without its item's braces", () => {
    if (type === "animation") return;
    expect(problems(define(`${kind.list} {`, `  ${kind.item} = 1`, "  zzqx = 1", "}"))).toEqual([
      unknown(kind.item, owner, `{ ${kind.item} }`),
      unknown("zzqx", owner),
    ]);
    expect(problems(define(`${kind.list} {`, "  {", `    ${kind.item} = 1`, "  }", "  zzqx = 1", "}"))).toEqual([unknown("zzqx", owner)]);
    expect(problems(define(`${kind.list} {`, "  declare zzqx = 1", "}"))).toEqual([]);
    expect(problems(define(`${kind.list} = { [1] = { ${kind.item} = 1 } }`))).toEqual([]);
    expect(problems(define(`${kind.list} {`, '  ["1"] = 1', "}"))).toEqual([
      `Cannot add property \`1\` to ${owner}. To add it on purpose, write \`declare ["1"]\`.`,
    ]);
  });

  test("treats an inline table as the same content in a block", () => {
    expect(problems(define(`${kind.block} = { ${kind.innerMisspelled} = 1 }`))).toEqual([
      unknownInTable(kind.innerMisspelled, owner, `${kind.block} { … }`, kind.inner),
    ]);
    expect(problems(define(`${kind.list} = { { ${kind.itemMisspelled} = 1 } }`))).toEqual([
      unknownInTable(kind.itemMisspelled, owner, `${kind.list} { { … } }`, kind.item),
    ]);
  });

  test("`declare` adds a property on purpose at the top, in a block and in a list item", () => {
    expect(
      problems(
        define(
          "declare zzqx = 1",
          `${kind.block} {`,
          "  declare zzqy = 1",
          "}",
          `${kind.list} {`,
          "  {",
          "    declare zzqz = 1",
          "  }",
          "}",
        ),
      ),
    ).toEqual([]);
  });

  test("`declare` on a block covers everything inside it", () => {
    expect(problems(define("declare zzqx {", "  one = 1", "  two {", "    three = 3", "  }", "}"))).toEqual([]);
  });

  test("a block comment between a declared name and its `=` or `{` changes nothing", () => {
    const declared = (gap: string) =>
      define(`declare zzqx ${gap}= 1`, `declare zzqy ${gap}{`, "  one = 1", "}", `${kind.block} {`, `  declare zzqz ${gap}= 2`, "}");
    const child = `define ${type}.child as mine {\n  zzqx = 2\n  zzqy {\n    one = 2\n  }\n}\n`;
    const mine = (gap: string) => compile(declared(gap)).context?.[type]?.["mine"];
    expect(mine("")).toMatchObject({ zzqx: 1, zzqy: { one: 1 }, [kind.block]: { zzqz: 2 } });
    for (const gap of ["--[[ note ]] ", "--[[ note ]]", "--[==[ ]] { = ]==] ", "--[[ a ]] --[[ b ]] "]) {
      expect(problems(declared(gap) + child), gap).toEqual([]);
      expect(mine(gap), gap).toEqual(mine(""));
    }
  });

  test("`declare` on a property the type already has is redundant", () => {
    expect(problems(define(`declare ${kind.property} = ${kind.value}`))).toEqual([redundant(kind.property, type)]);
    expect(problems(define(`${kind.block} {`, `  declare ${kind.inner} = 1`, "}"))).toEqual([redundant(kind.inner, type)]);
    expect(problems(define(`declare ${kind.block} {`, `  ${kind.inner} = 1`, "}"))).toEqual([redundant(kind.block, type)]);
  });

  test("a property a parent declares is known in a definition built on the parent", () => {
    const parent = define("declare zzqx = 1", "declare zzqy {", "  one = 1", "}");
    expect(problems(`${parent}define ${type}.child as mine {\n  zzqx = 2\n  zzqy {\n    one = 2\n  }\n}\n`)).toEqual([]);
    expect(problems(`${parent}define ${type}.child as mine {\n  zzqz = 2\n}\n`)).toHaveLength(1);
    expect(problems(`${parent}define ${type}.child as mine {\n  zzqy {\n    ona = 2\n  }\n}\n`)).toEqual([
      unknown("ona", `${type} \`child\``, "one"),
    ]);
    expect(problems(`${parent}define ${type}.child as mine {\n  declare zzqx = 2\n}\n`)).toEqual([redundant("zzqx", owner)]);
  });

  test("a property a parent sets without `declare` stays unknown in both", () => {
    expect(problems(`${define("zzqx = 1")}define ${type}.child as mine {\n  zzqx = 2\n}\n`)).toEqual([
      unknown("zzqx", owner),
      unknown("zzqx", `${type} \`child\``),
    ]);
  });

  test("`...` in a block opens that block alone", () => {
    const parent = define("declare zzqx {", "  ...", "  one = 1", "}");
    expect(problems(`${parent}define ${type}.child as mine {\n  zzqx {\n    two = 2\n  }\n}\n`)).toEqual([]);
    expect(problems(`${parent}define ${type}.child as mine {\n  zzqz = 2\n}\n`)).toHaveLength(1);
  });

  test("`...` at the top opens the definition and what is built on it", () => {
    expect(problems(`${define("...", "zzqx = 1")}define ${type}.child as mine {\n  zzqz = 2\n}\n`)).toEqual([]);
  });

  test("a flagged property keeps its value at run time", () => {
    const table = (text: string) => compile(text).context?.[type]?.["mine"];
    const body = (mark: string) => define(`${mark}zzqx = 7`, `${kind.block} {`, `  ${mark}zzqy = 8`, "}");
    expect(table(body(""))).toMatchObject({ zzqx: 7, [kind.block]: { zzqy: 8 } });
    expect(table(body(""))).toEqual(table(body("declare ")));
  });
});

describe("a root define", () => {
  test("is never checked", () => {
    expect(problems("define gadget {\n  one = 1\n  two {\n    three = 3\n  }\n}\n")).toEqual([]);
  });

  test("may write `declare` and `...`", () => {
    expect(problems("define gadget {\n  ...\n  declare one = 1\n}\n\ndefine gadget.mine {\n  two = 2\n}\n")).toEqual([]);
  });

  test("reports a `...` in an inline table, where it opens nothing", () => {
    const text = "define gadget {\n  contacts = { ... }\n}\n";
    expect(problems(text)).toEqual([
      "`...` opens a block, not a table. To let any property be added to `contacts`, write `contacts { … }` without the `=`.",
    ]);
    expect(reported(compile(text))[0]).toMatchObject({
      severity: DiagnosticSeverity.Warning,
      code: "open-mark-in-table",
      range: { start: { line: FIRST_LINE + 1, character: 15 }, end: { line: FIRST_LINE + 1, character: 18 } },
      data: { openMarkInTable: { name: "contacts" }, expect: "..." },
    });
    const opens = (table: string, block: string) =>
      `\`...\` opens a block, not a table. To let any property be added to \`${table}\`, write \`${block}\` without the \`=\`.`;
    expect(problems("define gadget {\n  book {\n    contacts = { list = { 1, ... } }\n  }\n}\n")).toEqual([
      opens("list", "contacts { list { … } }"),
    ]);
    expect(problems('define gadget {\n  contacts = { ["my list"] = { ... } }\n}\n')).toEqual([
      opens('["my list"]', 'contacts { ["my list"] { … } }'),
    ]);
    expect(problems("define gadget {\n  function spin(...)\n    local all = { ... }\n    return all\n  end\n}\n")).toEqual([]);
    const inFunction = (header: string) => `${header}\n  define gadget {\n    contacts = { ... }\n  }\n  return gadget\nend\n`;
    expect(problems(inFunction("function collect(...)")).filter((text) => text.includes("`...`"))).toEqual([]);
    expect(problems(inFunction("function collect()"))).toContain(opens("contacts", "contacts { … }"));
  });

  test("a property after a word the define cannot read is still checked", () => {
    expect(problems("define gadget {\n  one = 1\n}\n\ndefine gadget.mine {\n  store declare two = 2\n}\n")).toContainEqual(
      unknown("two", "gadget `mine`"),
    );
  });

  test("lends its methods to what is built on it", () => {
    expect(
      problems(
        "define gadget {\n  one = 1\n  function spin()\n    return 1\n  end\n}\n\ndefine gadget.mine {\n  function spin()\n    return 2\n  end\n}\n",
      ).filter((text) => text.includes("roperty")),
    ).toEqual([]);
  });
});

describe.each(["gadget", "animation", "character"])("a line of a %s that sets nothing", (type) => {
  const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
  const GADGET = "define gadget {\n  timing {\n    duration = 1\n  }\n}\n\n";
  const lines = (...body: string[]) => {
    const before = type === "gadget" ? GADGET : "";
    const first = (STORY + before).split("\n").length;
    return reported(compile(`${before}define ${type}.mine {\n${body.map((line) => `  ${line}\n`).join("")}}\n`)).map(
      ({ text, range, severity }) => ({ text, severity, line: range.start.line - first, from: range.start.character - 2, to: range.end.character - 2 }),
    );
  };
  const error = (text: string, line: number, from: number, to: number) => ({ text, severity: DiagnosticSeverity.Error, line, from, to });
  const warning = (text: string, line: number, from: number, to: number) => ({ text, severity: DiagnosticSeverity.Warning, line, from, to });

  test.each(["..", "*", "+ 1", "= 1"])("reports `%s` in place of a property", (line) => {
    expect(lines(line)).toEqual([error(NOT_A_FIELD, 0, 0, line.length)]);
  });

  test("reports a mistyped `...` that takes the next line with it", () => {
    expect(lines("..", "zzqx = 1")).toEqual([error(NOT_A_FIELD, 0, 0, 2)]);
  });

  test("reports what follows a `...` on its line", () => {
    expect(lines("... = 1")).toEqual([error(NOT_A_FIELD, 0, 4, 7)]);
    expect(lines("... zzqx = 1")).toEqual([error("Put `,` or `;` between fields written on the same line.", 0, 3, 12)]);
    expect(lines("....")).toContainEqual(error("Expected identifier when parsing expression, got '.'", 0, 3, 4));
    expect(lines("... -- anything", "zzqx = 1")).toEqual([]);
    expect(lines("..., zzqx = 1")).toEqual([]);
  });

  test("reports a property named with a dot, and how to write it", () => {
    expect(lines("timing.duration = 2")).toEqual([
      warning("Nothing is set here, because a property's name cannot hold a `.`. Write `timing { duration = … }`.", 0, 0, 19),
    ]);
    expect(lines('declare.mood = "happy"')).toEqual([
      warning("Nothing is set here. To add `mood`, write `declare mood = …`.", 0, 0, 22),
    ]);
    expect(lines("declare.one.two = 1")).toEqual([
      warning("Nothing is set here. To add `one`, write `declare one { two = … }`.", 0, 0, 19),
    ]);
  });

  test("reports a method named after its owner", () => {
    const owned = "Nothing is set here, because a method is named on its own. Write `function spin(…)`.";
    if (type === "animation") return;
    expect(lines("function gadget.spin()", "  return 1", "end")).toEqual([warning(owned, 0, 0, 22)]);
    expect(lines("function gadget:spin()", "  return 1", "end")).toEqual([warning(owned, 0, 0, 22)]);
    expect(lines("function spin()", "  return 1", "end")).toEqual([]);
  });

  test.each([
    ["do", "  print(1)", "end"],
    ["if one then", "  print(1)", "else", "  print(2)", "end"],
    ["repeat", "  print(1)", "until one"],
    ["while one do", "  print(1)", "end"],
    ["return 1"],
  ])("reports the first line of a statement Luau reads whole: `%s`", (...body) => {
    if (type === "animation") return;
    expect(lines(...body)).toEqual([warning(NOT_A_FIELD, 0, 0, body[0]!.length)]);
  });

  test("reports a statement", () => {
    for (const line of ['timing["duration"] = 2', "one, two = 1, 2", "timing.start { one = 1 }"]) {
      expect(lines(line), line).toEqual([warning(NOT_A_FIELD, 0, 0, line.length)]);
    }
  });
});

test("typing the marks reports at each letter what a cold compile does", { timeout: 300000 }, () => {
  const before = "define gadget {\n  power = 1\n}\n\ndefine gadget.mine {\n  ";
  const after = "\n  zzqx = 1\n}\n\ndefine gadget.child as mine {\n  zzqy = 1\n}\n";
  const shown = (compiler: SparkdownCompiler) =>
    reported(compiler.compile({ textDocument: { uri: MAIN } } as never).program)
      .map(({ text, range, severity }) => JSON.stringify([range, severity, text]))
      .sort();
  const compiler = configured(before + after);
  const line = (STORY + before).split("\n").length - 1;
  let typed = "";
  let version = 1;
  const type = (text: string) => {
    const start = { line, character: 2 + typed.length };
    const at = text === "" ? { start: { line, character: 1 + typed.length }, end: start } : { start, end: start };
    typed = text === "" ? typed.slice(0, -1) : typed + text;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: ++version },
      contentChanges: [{ range: at, text }],
    } as never);
    expect(shown(compiler), typed).toEqual(shown(configured(before + typed + after)));
  };
  shown(compiler);
  for (const letter of "...") type(letter);
  expect(shown(compiler)).toEqual([]);
  while (typed) type("");
  expect(shown(compiler)).toHaveLength(2);
  for (const letter of "declare zzqy = 2") type(letter);
  expect(shown(compiler)).toHaveLength(1);
});

describe("the built-in types", () => {
  test("a misspelled setting of a built-in configuration warns", () => {
    expect(problems("override config.assets {\n  predict_distanse = 10\n}\n")).toEqual([
      unknown("predict_distanse", "config `assets`", "predict_distance"),
    ]);
  });

  test("every setting of the built-in configurations is known", () => {
    expect(
      problems(
        [
          "override config.assets {\n  predict_distance = 10\n  loading_min = 1\n}\n",
          "override config.ui {\n  match = 0.5\n  breakpoints {\n    phone = 300\n  }\n}\n",
          "override config.interpreter {\n  directives {\n    whisper = \"&\"\n  }\n  fallbacks {\n    layer = \"portrait\"\n  }\n}\n",
          "override config.movie {\n  stop_music = false\n}\n",
          "override config.typecheck {\n  mode = \"strict\"\n}\n",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  test("a field ignored beside a list's items is reported once", () => {
    const ignored = (field: string, list: string) =>
      `\`${field}\` is ignored here. A \`${list}\` list holds only \`{ … }\` items.`;
    expect(problems("define animation.mine {\n  timing {\n    { delay = 1 }\n    durtion = 1\n    declare delay = 1\n  }\n}\n")).toEqual([
      ignored("durtion", "timing"),
      ignored("delay", "timing"),
    ]);
    expect(problems("define animation.mine {\n  keyframes {\n    (from) { opacty = 0 }\n    easng = 1\n  }\n}\n")).toEqual([
      "`easng` is ignored here. A `keyframes` block with positions holds only positions such as `(from)`.",
      unknown("opacty", "animation `mine`", "opacity"),
    ]);
  });

  test("an unknown property in a table within a table names every block to write", () => {
    const table = "define tool {\n  parts {\n    grip {\n      size = 1\n    }\n  }\n}\n\n";
    expect(problems(`${table}define tool.mine {\n  parts = { grip = { zzqx = 1 } }\n}\n`)).toEqual([
      "Cannot add property `zzqx` to tool `mine`. To add it on purpose, write it in a block instead of a table: `parts { grip { declare zzqx = … } }`.",
    ]);
  });

  test("what is written instead of a table shows the braces of each item", () => {
    expect(problems("define synth.mine {\n  envelope = { points = { { time = 0, level = 1, lelevel = 0.9 } } }\n}\n")).toEqual([
      unknownInTable("lelevel", "synth `mine`", "envelope { points { { … } } }", "level"),
    ]);
    const opened = (level: string, written: string) =>
      `\`...\` opens a block, not a table. To let any property be added to ${level}, write \`${written}\` without the \`=\`.`;
    expect(problems("define synth.mine {\n  envelope = { points = { { ... } } }\n}\n")).toContain(
      opened("an item of `points`", "envelope { points { { … } } }"),
    );
    expect(problems("define gadget {\n  parts = {}\n}\n\ndefine gadget.mine {\n  my-parts = { ... }\n}\n")).toContain(
      opened("`my-parts`", '["my-parts"] { … }'),
    );
    expect(problems("define gadget {\n  parts = {}\n}\n\ndefine gadget.mine {\n  [\"my parts\"] = { ... }\n}\n")).toContain(
      opened("`[\"my parts\"]`", "[\"my parts\"] { … }"),
    );
    expect(problems("define gadget {\n  parts = {}\n}\n\ndefine gadget.mine {\n  (parts) = { ... }\n}\n")).toContain(
      opened("`(parts)`", "parts { … }"),
    );
    const forms = [["my-parts", '["my-parts"]'], ["(parts)", "parts"], ['["my parts"]', '["my parts"]'], ["parts", "parts"]] as const;
    for (const [key, block] of forms) {
      const mine = (table: string) => problems(`define gadget {\n  parts = {}\n}\n\ndefine gadget.mine {\n  ${key} = ${table}\n}\n`);
      expect(mine("{ inner = { ... } }"), key).toContain(opened("`inner`", `${block} { inner { … } }`));
      expect(mine("{ power, ... }"), key).toContain(opened(`\`${key}\``, `${block} { … }`));
    }
  });

  const HYPHENATED = "A name holds letters, digits and underscores, not hyphens: write `_` where this name has `-`.";
  const gadget = "define gadget {\n  parts = {}\n}\n\n";

  test.each([
    ["a table with a named entry", `${gadget}define gadget.mine {\n  my-parts = { inner = { 1 } }\n}\n`],
    ["a table with a value", `${gadget}define gadget.mine {\n  my-parts = { power }\n}\n`],
    ["a function with a local", `${gadget}define gadget.mine {\n  my-parts = function()\n    local _inner = 1\n  end\n}\n`],
    ["a table with aliases", 'define character.hero {\n  my-parts = { aliases = { "BOB" } }\n}\n'],
    ["a block with aliases", 'define character.hero {\n  my-block {\n    aliases = { "BOB" }\n  }\n}\n'],
    ["a block with a property", `${gadget}define gadget.mine {\n  my-block {\n    power = 1\n  }\n}\n`],
  ])("a hyphenated name does not take a name from its value: %s", (_label, text) => {
    const found = problems(text).filter((problem) => !problem.startsWith("Cannot find variable"));
    expect(found).toEqual([HYPHENATED]);
  });

  test("a hyphenated name in a configuration kind does not take a name from its value", () => {
    const refused = "Initial value must be a number, string, boolean, or reference";
    const written = "function()\n    local _inner = 1\n  end";
    expect(problems(`define animation.mine {\n  my_parts = ${written}\n}\n`)).toEqual([refused, unknown("my_parts", "animation `mine`")]);
    expect(problems(`define animation.mine {\n  my-parts = ${written}\n}\n`)).toEqual([HYPHENATED]);
  });

  const KEYS = [
    "store kept = 1",
    "plain = 2",
    "made = function()\n    local inner = 1\n    return inner\n  end",
    "table = { inner = 4 }",
    "é = 5",
    "if = 6",
    '["a b"] = 7',
    "level {\n    deep = 8\n    then = 9\n  }",
    "(c d) = 10",
    "(e f) {\n    deep = 11\n  }",
  ];
  const stored = (lines: readonly string[]) => {
    const program = compile(`define gadget {}\n\ndefine gadget.mine {\n  ${lines.join("\n  ")}\n}\n`);
    return { errors: reported(program).filter(({ severity }) => severity === DiagnosticSeverity.Error), mine: program.context?.["gadget"]?.["mine"] };
  };

  test("a define compiles every form of key to the property it names", () => {
    const { errors, mine } = stored(KEYS);
    expect(errors).toEqual([]);
    expect(mine).toEqual({
      $type: "gadget",
      $name: "mine",
      kept: 1,
      plain: 2,
      table: { inner: 4 },
      é: 5,
      if: 6,
      "a b": 7,
      level: { deep: 8, then: 9 },
      "c d": 10,
      "e f": { deep: 11 },
    });
  });

  test("a define compiles no property for a hyphenated name", () => {
    const { mine } = stored(["plain = 2", "level {\n    my-parts = function()\n      local inner = 1\n    end\n  }"]);
    expect(mine).toEqual({ $type: "gadget", $name: "mine", plain: 2, level: {} });
  });

  test("a name before a colon does not take a name from its value", () => {
    expect(problems("define character.hero {\n  foo: function()\n    local aliases = 1\n    return aliases\n  end\n}\n")).toEqual([
      "Expected '=' when parsing field, got ':'",
      unknown("foo", "character `hero`"),
    ]);
  });

  test("a name inside a hyphenated block or a colon's value is no property of the define", () => {
    const symbols = (text: string) => {
      const documents = new SparkdownDocumentRegistry(["references"]);
      documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
      const found: string[] = [];
      for (const at = documents.annotations(MAIN).references.iter(); at.value; at.next()) {
        found.push(...(at.value.type.symbolIds ?? []));
      }
      return found.filter((id) => /^character[._]/.test(id) && id !== "character.hero");
    };
    expect(symbols('define character.hero {\n  name = "Bob"\n}\n')).not.toEqual([]);
    expect(symbols('define character.hero {\n  my-block {\n    name = "Bob"\n  }\n}\n')).toEqual([]);
    expect(symbols('define character.hero {\n  my-block {\n    aliases = { "BOB" }\n  }\n}\n')).toEqual([]);
    expect(symbols("define character.hero {\n  foo: function()\n    local aliases = 1\n    return aliases\n  end\n}\n")).toEqual(["character.hero.foo"]);
  });

  test("a hyphenated name inside a table is the level a `...` there opens", () => {
    const opens = problems("define animation.mine {\n  timing = { my-parts = { power, ... } }\n}\n").filter((problem) => problem.startsWith("`...`"));
    expect(opens).toEqual([
      "`...` opens a block, not a table. To let any property be added to `my-parts`, write `timing { [\"my-parts\"] { … } }` without the `=`.",
    ]);
  });

  test.each([
    ["0", '["0"]'],
    ["1", '["1"]'],
    ["my row", '["my row"]'],
    [":hover", '[":hover"]'],
    ["row", "row"],
  ])("the place of a property names its block as it can be written: %s", (key, written) => {
    for (const block of [`["${key}"]`, `(${key})`]) {
      const grid = `define grid {\n  ${block} {\n    cell = 1\n    ["the cell"] = 1\n  }\n}\n\n`;
      const placed = problems(`${grid}define grid.mine {\n  cell = 2\n}\n`);
      expect(placed, block).toEqual([unknown("cell", "grid `mine`", `${written} { cell }`)]);
      expect(problems(`${grid}define grid.mine {\n  ${written} {\n    cell = 2\n  }\n}\n`), block).toEqual([]);
      expect(problems(`${grid}define grid.mine {\n  ["the cell"] = 2\n}\n`), block).toEqual([
        `Cannot add property \`the cell\` to grid \`mine\`. Did you mean \`${written} { ["the cell"] }\`? To add it on purpose, write \`declare ["the cell"]\`.`,
      ]);
    }
  });

  const errorsIn = (text: string) => reported(compile(text)).filter(({ severity }) => severity === DiagnosticSeverity.Error);

  test.each([
    ['["0"]', '["0"]'],
    ['["my row"]', '["my row"]'],
    ["if", '["if"]'],
    ["local", '["local"]'],
    ["(:hover)", '[":hover"]'],
    ["é", '["é"]'],
    ['["my-row"]', '["my-row"]'],
    [`['a"b']`, '["a\\"b"]'],
    ["store", "store"],
    ["row", "row"],
  ])("what is written instead of a table is a block that can be written: %s", (key, block) => {
    const grid = `define grid {\n  ${key} = { cell = 1 }\n}\n\n`;
    const mine = (body: string) => `${grid}define grid.mine {\n  ${body}\n}\n`;
    expect(problems(mine(`${key} = { zzqx = 2 }`))).toEqual([unknownInTable("zzqx", "grid `mine`", `${block} { … }`)]);
    expect(problems(mine(`${block} { declare zzqx = 2 }`))).toEqual([]);
    const [opened] = problems(mine(`${key} = { ... }`)).filter((problem) => problem.startsWith("`...`"));
    const written = /write `(.*)` without/.exec(opened!)![1]!;
    expect(errorsIn(mine(written.replace("…", "...")))).toEqual([]);
  });

  test.each([
    ['["0"] = { zzqx = 2 }', 'row { ["0"] { declare zzqx = … } }', "zzqx"],
    ['["my row"] = 2', 'row { declare ["my row"] = … }', "my row"],
  ])("a bracketed key inside a table keeps its brackets in the block to write: %s", (entry, block, key) => {
    const grid = 'define grid {\n  row {\n    ["0"] {\n      cell = 1\n    }\n  }\n}\n\n';
    expect(problems(`${grid}define grid.mine {\n  row = { ${entry} }\n}\n`)).toEqual([
      `Cannot add property \`${key}\` to grid \`mine\`. To add it on purpose, write it in a block instead of a table: \`${block}\`.`,
    ]);
    expect(problems(`${grid}define grid.mine {\n  ${block.replace("…", "2")}\n}\n`)).toEqual([]);
  });

  test("a computed key around a `...` stays as it was written", () => {
    const [opened] = problems('define gadget.mine {\n  ["a" .. "b"] = { ... }\n}\n').filter((problem) => problem.startsWith("`...`"));
    expect(opened).toContain('write `["a" .. "b"] { … }` without');
  });

  test("a bracketed key with a letter outside ASCII is the same key in a table and in a block", () => {
    const grid = 'define grid {\n  row {\n    ["é"] = 1\n  }\n}\n\n';
    expect(problems(`${grid}define grid.mine {\n  row = { ["é"] = 2 }\n}\n`)).toEqual([]);
    const timing = (key: string) => compile(`define animation.mine {\n  timing = { ["${key}"] = 1 }\n}\n`).context?.["animation"]?.["mine"]?.["timing"];
    expect(timing("é")).toMatchObject({ é: 1 });
    expect(Object.keys(timing("é"))).not.toContain("Ã©");
    expect(timing("duration")).toMatchObject({ duration: 1 });
    expect(timing("a b")).toMatchObject({ "a b": 1 });
    expect(Object.keys(timing("\\255"))).toContain("ÿ");
  });

  test("a property known only in a block is suggested with its place", () => {
    expect(problems("define animation.mine {\n  duration = 1\n}\n")).toEqual([
      unknown("duration", "animation `mine`", "timing { duration }"),
    ]);
  });

  test("a property known further inside is suggested from where it was written", () => {
    const tool = "define tool {\n  parts {\n    grip {\n      size = 1\n    }\n  }\n  blade {\n    edge = 1\n  }\n}\n\n";
    expect(problems(`${tool}define tool.mine {\n  parts {\n    size = 2\n  }\n}\n`)).toEqual([unknown("size", "tool `mine`", "grip { size }")]);
    expect(problems(`${tool}define tool.mine {\n  blade {\n    size = 2\n  }\n}\n`)).toEqual([
      unknown("size", "tool `mine`", "parts { grip { size } }"),
    ]);
    for (const key of ["grip", "gripp", "parts"]) {
      expect(problems(`${tool}define tool.mine {\n  parts {\n    grip {\n      ${key} = 2\n    }\n  }\n}\n`)).toEqual([
        unknown(key, "tool `mine`"),
      ]);
    }
  });

  test("a property known only at the top is not suggested in a block", () => {
    expect(problems("define synth.mine {\n  envelope {\n    volume = 0.2\n  }\n}\n")).toEqual([
      unknown("volume", "synth `mine`"),
    ]);
  });

  test("a project's define of a built-in name is checked against it and its type", () => {
    expect(problems("define transition.screenfade {\n  screen = animation.whitepulse\n}\n")).toEqual([
      "Redefinition of transition `screenfade`, previously defined in the built-in definitions. Use `override transition.screenfade { … }` to change it.",
    ]);
    expect(problems("define transition.mine as screenfade {\n  screen = animation.whitepulse\n}\n")).toEqual([]);
    expect(problems("define transition.mine {\n  screen = animation.whitepulse\n}\n")).toEqual([
      unknown("screen", "transition `mine`"),
    ]);
  });

  test("optional properties are known", () => {
    expect(problems("define color.mine {\n  value = \"#fff\"\n}\n")).toEqual([]);
    expect(problems("define synth.mine {\n  arpeggio {\n    steps {\n      {\n        level = 1\n      }\n    }\n  }\n}\n")).toEqual([]);
    expect(problems("define animation.mine {\n  keyframes {\n    {\n      offset = 0.5\n    }\n  }\n  timing {\n    end_delay = 1\n  }\n}\n")).toEqual([]);
  });

  test("a character's color is a property only where the script declares it (I-4322)", () => {
    expect(problems("define character.mine {\n  color = \"red\"\n}\n")).toEqual([unknown("color", "character `mine`")]);
    expect(problems("define character.mine {\n  declare color = \"red\"\n}\n")).toEqual([]);
  });

  test("a type marked `$recursive` is skipped", () => {
    expect(problems("define style.mine {\n  zzqx = 1\n  inner {\n    zzqy = 2\n  }\n}\n").filter((text) => text.includes("Cannot add"))).toEqual([]);
    expect(
      problems("define tree {\n  [\"$recursive\"] = true\n  one = 1\n}\n\ndefine tree.mine {\n  zzqx = 1\n}\n"),
    ).toEqual([]);
  });

  test("a definition of an unknown type is left alone", () => {
    expect(problems("define nowhere.mine {\n  zzqx = 1\n}\n").filter((text) => text.includes("Cannot add"))).toEqual([]);
  });
});

describe("the reported diagnostics", () => {
  test("are warnings that name the suggestion and its range for a fix", () => {
    const [misspelled] = reported(compile(`${SPELL}define spell.mine {\n  powr = 2\n}\n`));
    const line = FIRST_LINE + SPELL.split("\n").length;
    expect(misspelled).toMatchObject({
      severity: DiagnosticSeverity.Warning,
      code: "unknown-property",
      range: { start: { line, character: 2 }, end: { line, character: 6 } },
      data: { unknownProperty: { name: "powr", suggestion: "power" }, expect: "powr" },
    });
  });

  test("a redundant `declare` covers the word itself", () => {
    const [extra] = reported(compile(`${SPELL}define spell.mine {\n  declare power = 2\n}\n`));
    const line = FIRST_LINE + SPELL.split("\n").length;
    expect(extra).toMatchObject({
      severity: DiagnosticSeverity.Warning,
      code: "redundant-declare",
      range: { start: { line, character: 2 }, end: { line, character: 9 } },
      data: { redundantDeclare: { name: "power" }, expect: "declare" },
    });
  });

  test.each([
    ["the definition they are built on", "  declare range = 2"],
    ["the type itself", "  power = 1"],
  ])("a value changed in %s checks no other definition again", (_, edited) => {
    const children = Array.from({ length: 5 }, (_, at) => `define spell.child${at} as parent {\n  powr = ${at}\n}\n`).join("\n");
    const text = `${SPELL}define spell.parent {\n  declare range = 2\n}\n\n${children}`;
    const compiler = configured(text);
    const params = { textDocument: { uri: MAIN } } as never;
    expect(reported(compiler.compile(params).program)).toHaveLength(5);
    const line = (STORY + text).split("\n").indexOf(edited);
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line, character: edited.length - 1 }, end: { line, character: edited.length } }, text: "3" }],
    } as never);
    expect(reported(compiler.compile(params).program)).toHaveLength(5);
    expect(compiler.validationWorkStats["definition-properties"]!.evaluated).toBeLessThanOrEqual(1);
  });

  test("follow an edit to the type in another part of the script", () => {
    const text = `${SPELL}define spell.mine {\n  powr = 2\n}\n`;
    const compiler = configured(text);
    const params = { textDocument: { uri: MAIN } } as never;
    expect(reported(compiler.compile(params).program)).toHaveLength(1);
    const line = FIRST_LINE + 1;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line, character: 2 }, end: { line, character: 7 } }, text: "powr" }],
    } as never);
    expect(reported(compiler.compile(params).program)).toEqual([]);
  });
});
