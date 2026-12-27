import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents";
import { TYPE_ERROR_KINDS } from "../../src/compiler/typecheck/luau/Error";
import { readDocumentUnits } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../../src/compiler/typecheck/bridge/luauDocumentCache";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { programContent } from "../programListing";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { compileTyped } from "../typecheck/compiledTypes";
import { parseSource } from "./grammarSnapshot";
import { tokenize } from "./vscodeGrammarSnapshot";

vi.setConfig({ testTimeout: 60000 });

const MAIN = "inmemory:///main.sd";
const STORY = "\nscene start\n  A coin.\nend\n";
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "__snapshots__/grammar/struct/define-annotations-411.sd");

async function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: source + STORY, version: 1, languageId: "sparkdown" }],
  });
  return (await compileTyped(compiler, MAIN)).program;
}

const reportsOf = (program: SparkProgram) =>
  (program.diagnostics?.[MAIN] ?? []).map(({ range: { start, end }, code, severity, message }) => ({
    at: `${start.line}:${start.character}-${end.line}:${end.character}`,
    code: String(code),
    severity,
    text: typeof message === "string" ? message : message.value,
  }));

const problems = async (source: string): Promise<string[]> => reportsOf(await compile(source)).map(({ at, text }) => `${at} ${text}`);

const errors = async (source: string): Promise<string[]> =>
  reportsOf(await compile(source)).filter(({ severity }) => severity === DiagnosticSeverity.Error).map(({ at, text }) => `${at} ${text}`);

const define = (...lines: string[]) => `define hero {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const mismatch = (at: string, expected: string, found: string) => `${at} Expected this to be '${expected}', but got '${found}'`;

const COLON = "Expected '=' when parsing field, got ':'";

const nodesNamed = (source: string, name: string): string[] => {
  const found: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === name) found.push(source.slice(node.from, node.to).trim());
    },
  });
  return found;
};

describe("an annotated property checks its default (I-411)", () => {
  test.each([
    ["a primitive", "name: string = 5", mismatch("1:17-1:18", "string", "number")],
    ["no space around the colon", 'hp:number="x"', mismatch("1:12-1:15", "number", "string")],
    ["an optional", "nickname: string? = 5", mismatch("1:22-1:23", "string?", "number")],
    ["a fixed set of words", 'mood: "calm" | "angry" = "sad"', mismatch("1:27-1:32", '"angry" | "calm"', '"sad"')],
    ["a list", 'steps: { number } = { 1, "x" }', mismatch("1:27-1:30", "number", "string")],
    ["a table", 'size: { w: number, h: number } = { w = 1, h = "x" }', mismatch("1:48-1:51", "number", "string")],
    ["a function", 'greet: () -> number = function() return "x" end', mismatch("1:42-1:45", "number", "string")],
    ["a value over several lines", "hp: string = {\n    1,\n  }", mismatch("1:15-3:3", "string", "{number}")],
    ["`declare`", 'declare hp: number = "x"', mismatch("1:23-1:26", "number", "string")],
    ["a stored property", 'store hp: number = "x"', mismatch("1:21-1:24", "number", "string")],
    ["a reserved word as the name", 'then: number = "x"', mismatch("1:17-1:20", "number", "string")],
    ["a name outside ASCII", 'größe: number = "x"', mismatch("1:18-1:21", "number", "string")],
    ["a bracket key", '["max hp"]: number = "x"', mismatch("1:23-1:26", "number", "string")],
    ["a parenthesised key", '(max hp): number = "x"', mismatch("1:21-1:24", "number", "string")],
    ["a comment before the type", 'hp: --[[how strong]] number = "x"', mismatch("1:32-1:35", "number", "string")],
    ["`typeof` a table", 'at: typeof({ x = 1 }) = { x = "x" }', mismatch("1:32-1:35", "number", "string")],
  ])("%s", async (_, line, expected) => {
    expect(await problems(define(line))).toEqual([expected]);
  });

  test("each field of a line, and a property inside a block, checks on its own", async () => {
    expect(await problems(define('hp: number = 1, mp: number = "x"; name: string = 2', "stats {", '  str: number = "y"', "}"))).toEqual([
      mismatch("1:31-1:34", "number", "string"),
      mismatch("1:51-1:52", "string", "number"),
      mismatch("3:18-3:21", "number", "string"),
    ]);
  });

  test("a default that fits its annotation is reported nowhere, and neither is the name read for it", async () => {
    const fits = define(
      'name: string = ""',
      "nickname: string? = nil",
      'mood: "calm" | "angry" = "calm"',
      "sizes: { [string]: number } = { small = 1 }",
      "any_value: any = missing_type_is_fine",
      "greet: (string) -> string = function(who) return who end",
    ).replace("missing_type_is_fine", "true");
    expect(await problems(fits)).toEqual([]);
    expect(await problems(`---\ntypecheck: strict\n---\n${fits}`)).toEqual([]);
  });

  describe.each([
    ["a type", "nickname: string? = "],
    ["no type", "nickname = "],
  ])("`nil` with %s", (_, property) => {
    const REFUSED = "Initial value must be a number, string, boolean, or reference";
    const AL = 'define hero {\n  nickname: string? = "Al"\n}\n';
    const ANN = "define hero.ann {\n}\n";
    const from = 2 + property.length;
    const errorsIn = (program: SparkProgram) => reportsOf(program).map(({ at, text }) => `${at} ${text}`);
    const told = (source: string, context: RecordingContext) =>
      continueBeats(makeRuntimeStoryFromSource(`${source}scene start\n  {hero.nickname} {hero.ann.nickname}\nend\n`, context).story).map(({ text }) => text.trim());

    test("is a default of a kind, and a calculated value beside it is not", async (context) => {
      const source = `${define(`${property}nil`, "luck = 1 + 2")}${ANN}`;
      const program = await compile(source);
      expect(errorsIn(program)).toEqual([`2:9-2:14 ${REFUSED}`]);
      expect(program.context!["hero"]).toEqual({ $default: { $type: "hero", $name: "$default" }, ann: { $type: "hero", $name: "ann" } });
      expect(told(source, context)).toEqual(["nil nil"]);
    });

    test("is a value in an `override` of the kind, and the story reads nil", async (context) => {
      const source = `${AL}${ANN}override hero {\n  ${property}nil\n}\n`;
      expect(errorsIn(await compile(source))).toEqual([]);
      expect(told(source, context)).toEqual(["nil nil"]);
    });

    test("changes nothing in a definition of the kind, which keeps the kind's value", async () => {
      const source = `${AL}define hero.ann {\n  ${property}nil\n}\n`;
      const program = await compile(source);
      expect(errorsIn(program)).toEqual([`4:${from}-4:${from + 3} \`nil\` changes nothing here: it only removes a value in an \`override\`. Leave this line out, and hero \`ann\` keeps the \`nickname\` it inherits from the kind \`hero\`.`]);
      expect(program.context!["hero"]!["ann"]).toEqual({ $type: "hero", $name: "ann", nickname: "Al" });
    });
  });

  test("the definitions a value names, and the types a script does not know, resolve as in script code", async () => {
    expect(await problems(`define villain {\n  hp = 1\n}\n${define("foe: any = villain", "other: Missing = 1")}`)).toEqual([
      "5:9-5:16 Unknown type 'Missing'",
    ]);
  });

  test("the warning is Luau's own, on the value", async () => {
    const [report] = reportsOf(await compile(define("name: string = 5")));
    expect(report).toMatchObject({ code: "TypeMismatch", severity: DiagnosticSeverity.Warning });
  });

  test("`animation` and `theme` definitions check theirs", async () => {
    expect(await problems('define theme.dark {\n  colors {\n    page: number = "x"\n  }\n}\n')).toEqual([
      mismatch("2:19-2:22", "number", "string"),
    ]);
    expect(await problems('define animation.fade {\n  timing {\n    duration: string = 2\n  }\n}\n')).toContain(
      mismatch("2:23-2:24", "string", "number"),
    );
  });
});

describe("types an annotation leaves to the defaults (I-411)", () => {
  test("a property without an annotation has its default's type, and one with an annotation has that", async () => {
    const source = define(
      "...: string",
      "stats {",
      "  strength = 3",
      '  title = "Sir"',
      "  brave = true",
      "  nickname: string? = nil",
      "  gear { 1, 2 }",
      "}",
    );
    expect(await problems(source)).toEqual([
      mismatch("2:8-8:3", "string", "{ brave: boolean, gear: {number}, nickname: string?, strength: number, title: string }"),
    ]);
  });

  test("the values of a definition without annotations get no warning in any mode", async () => {
    const wrong = define("greet = function(): number return 1 end", "hp = 1", "stats {", "  ...", '  str = "x"', "}");
    for (const mode of ["strict", "nonstrict", "nocheck"]) {
      expect(await problems(`---\ntypecheck: ${mode}\n---\n${wrong}`)).toEqual([]);
    }
    expect(readDocumentUnits(parseSource(wrong), wrong).definitions).toEqual([]);
  });

  test("beside an annotated property, a property without one gets no warning", async () => {
    expect(await problems(define("hp: number = 1", "greet = function(): string return 1 end"))).toEqual([]);
  });
});

describe("`...: Type` types an open block's values (I-411)", () => {
  test("each value of that level checks, and one with its own annotation checks against that", async () => {
    const source = define(
      "stats {",
      "  ...: number",
      "  strength = 3",
      '  charm = "x"',
      '  title: string = "Sir"',
      '  luck: string = 7',
      "}",
      'name = "Ann"',
    );
    expect(await problems(source)).toEqual([mismatch("4:12-4:15", "number", "string"), mismatch("6:19-6:20", "string", "number")]);
  });

  test("it may follow the values it types, and a block inside is one value", async () => {
    expect(await problems(define("stats {", '  a = "x"', "  inner { b = 1 }", "  ...: number", "}"))).toEqual([
      mismatch("2:8-2:11", "number", "string"),
      mismatch("3:10-3:19", "number", "{ b: number }"),
    ]);
  });

  test("its type resolves with no value to check, and it opens the block as `...` does", async () => {
    expect(await problems(define("stats {", "  ...: Missing", "}"))).toEqual(["2:9-2:16 Unknown type 'Missing'"]);
    const added = "define hero.ann {\n  stats {\n    wit = 2\n  }\n}\n";
    expect(await problems(define("stats {", "  ...: number", "  str = 1", "}") + added)).toEqual([]);
  });

  test.each([
    ["a line comment", ["-- note", "strength = 3"]],
    ["a block comment", ["--[[ note ]]", "strength = 3"]],
    ["a comment after a value", ["strength = 3 -- note"]],
    ["a comment after a separator", ["strength = 3, -- note"]],
  ])("a block is still one value with %s in it", async (_, inside) => {
    const source = define("...: string", "stats {", ...inside.map((line) => `  ${line}`), "}");
    expect(await problems(source)).toEqual([mismatch(`2:8-${3 + inside.length}:3`, "string", "{ strength: number }")]);
  });

  test("a second one in the same level is told that it does nothing, and the first types the values", async () => {
    const repeated = (at: string, type: string) =>
      `${at} A \`...\` above already gives a type to the properties added here, so this one does nothing. Remove \`...: ${type}\`.`;
    const reports = await problems(define("stats {", "  ...: number", "  ...: Missing", '  strength = "x"', "  ...: string", "}"));
    expect(reports.sort()).toEqual([
      repeated("3:7-3:16", "Missing"),
      "3:9-3:16 Unknown type 'Missing'",
      mismatch("4:15-4:18", "number", "string"),
      repeated("5:7-5:15", "string"),
    ]);
    expect(await problems(define("stats {", "  ...: number", "}", "names {", "  ...: string", "}"))).toEqual([]);
  });

  test.each([
    ["on one line", ["  ...: { x: number } = 0"], "2:23-2:26"],
    ["over lines", ["  ...: { x: number,", "    y: string } = 0"], "3:18-3:21"],
  ])("a value after its type %s is told that `...` takes none", async (_, lines, at) => {
    const message = "`...` takes no value: it lets any property be added here. Write the property itself, as in `key = value`.";
    expect(await problems(define("stats {", ...lines, "}"))).toEqual([`${at} ${message}`]);
  });
});

describe("a `type` alias resolves in an annotation (I-411)", () => {
  test.each(["before", "after"])("declared %s the definition", async (place) => {
    const alias = 'type Mood = "calm" | "angry"\n';
    const body = define('mood: Mood = "sad"', 'other: Mood? = "calm"', "...: Mood | number");
    const source = place === "before" ? alias + body : body + alias;
    const line = place === "before" ? 2 : 1;
    expect(await problems(source)).toEqual([mismatch(`${line}:15-${line}:20`, '"angry" | "calm"', '"sad"')]);
  });

  test("with type parameters", async () => {
    expect(await problems(`type List<T> = { T }\n${define('steps: List<number> = { "x" }')}`)).toEqual([
      mismatch("2:26-2:29", "number", "string"),
    ]);
  });
});

describe("`key: Type = value` is a property, never a block header (I-411)", () => {
  const annotated = [
    "timing: number = 1",
    "timing: Timing = { duration = 1 }",
    "timing: { duration: number } = { duration = 1 }",
    'timing: "slow" | "fast" = "slow"',
    "timing: (number) -> number = nil",
    "timing: List<{ number }>? = nil",
    "timing: <T>(T) -> T = nil",
    "timing: {} = {}",
  ];

  test.each(annotated)("%s", (line) => {
    const source = define(line);
    expect(nodesNamed(source, "LuauPropertyDefinition")).toEqual([line]);
    expect(nodesNamed(source, "LuauDefineBlock")).toEqual([]);
    expect(nodesNamed(source, "LuauTypeAnnotationOperation")[0]).toBe(line.slice(line.indexOf(":"), line.indexOf(" = ")));
  });

  test("a line with a colon and no type before an `=` keeps the reading it had", () => {
    for (const line of ["timing:", "speed: 2", "y: = 3", "call:go(1)"]) {
      expect(nodesNamed(define(line), "LuauTypeAnnotationOperation"), line).toEqual([]);
    }
  });
});

describe("an annotation that cannot be read is an error where it is written (I-411)", () => {
  test("its value stays, and the other properties still check", async () => {
    const program = await compile(define("hp: number | = 3", 'mp: number = "x"'));
    expect(reportsOf(program).map(({ at, text }) => `${at} ${text}`)).toEqual([
      "1:14-1:16 Expected type, got '='",
      mismatch("2:15-2:18", "number", "string"),
    ]);
    expect(program.context?.["hero"]).toMatchObject({ $default: { hp: 3, mp: "x" } });
  });

  test("a type that cannot be read is told of once, whatever it is written over", async () => {
    expect(await problems(define("stats {", "  ...: 5", "  strength = 3", "  charm = 4", "}"))).toEqual(["2:8-2:10 Expected type, got '5'"]);
    expect(await problems(define("...: { hp: number }", "stats {", "  hp: number | = 3", "}"))).toEqual(["3:16-3:18 Expected type, got '='"]);
    const twice = await problems(define("hp: { 5 } = 3", 'mp: number | = 4, sp: number = "x"'));
    expect(twice.filter((problem) => problem.includes("Expected type"))).toHaveLength(2);
    expect(twice.at(-1)).toBe(mismatch("2:33-2:36", "number", "string"));
    expect(twice).toHaveLength(3);
  });

  test.each([
    ["hp: number |", "1:13-1:14", "|"],
    ["hp: number | -- or what", "1:13-1:14", "|"],
    ['hp: "a" | "b" |, sp = 1', "1:16-1:17", "|"],
    ["hp: Named &", "1:12-1:13", "&"],
    ["hp: (number) ->", "1:15-1:17", "->"],
    ["hp: Map.", "1:9-1:10", "."],
    ["(max hp): number |", "1:19-1:20", "|"],
    ["...: number |", "1:14-1:15", "|"],
  ])("a type still being written asks for the rest of it, and the property below stays: `%s`", async (line, at, operator) => {
    const program = await compile(define(line, 'mp: number = "x"'));
    expect(reportsOf(program).map((report) => `${report.at} ${report.text}`)).toEqual([
      `${at} Expected a type after \`${operator}\`.`,
      mismatch("2:15-2:18", "number", "string"),
    ]);
    expect(program.context?.["hero"]).toMatchObject({ $default: { mp: "x" } });
  });

  test("a comment after a value leaves its check alone when the next line cannot be read", async () => {
    expect(await problems(define("hp: string = 3 -- how strong", "foo bar"))).toContain(mismatch("1:15-1:16", "string", "number"));
  });

  test("a value that cannot be read is reported as it is without the annotation", async () => {
    const messages = async (line: string) =>
      reportsOf(await compile(define(line)))
        .filter(({ severity }) => severity === DiagnosticSeverity.Error)
        .map(({ text }) => text);
    for (const value of ["", " 1 +", " (2", " {"]) {
      expect(await messages(`hp: number =${value}`), value).toEqual(await messages(`hp =${value}`));
    }
  });
});

describe("a property with a type and no value says how to give it one (I-411)", () => {
  const unset = (at: string, key: string, type: string, word?: string) =>
    `${at} Nothing is set here. Write \`${key}: ${type} = …\`` +
    (word ? ` to give it a value, or \`${key} = ${word}\` if \`${word}\` is the value.` : ".");

  test("in a kind of the engine's own, a built-in type is one, and another word is a value after the wrong sign", async () => {
    const timing = async (line: string) => await errors(`define animation.fade {\n  timing { ${line} }\n}\n`);
    expect(await timing("duration: number")).toEqual([unset("1:11-1:27", "duration", "number", "number")]);
    expect(await timing('ease: "in" | "out"')).toEqual([unset("1:11-1:29", "ease", '"in" | "out"')]);
    expect(await timing("duration: fast")).toEqual([`1:19-1:20 ${COLON}`]);
    expect(await problems("define theme.dark {\n  colors { page: white }\n}\n")).toEqual([`1:15-1:16 ${COLON}`]);
  });

  test.each([
    ["bend", `1:8-1:9 ${COLON}`],
    ["string", unset("1:2-1:16", "method", "string", "string")],
  ])("a morph is not also told that the property is absent: `method: %s`", async (word, expected) => {
    const keyframes = '  keyframes {\n    (from) { eyes { state = "open" } }\n    (to) { eyes { state = "closed" } }\n  }\n';
    expect(await problems(`define morph.blink {\n  method: ${word}\n${keyframes}}\n`)).toEqual([expected]);
  });

  test("after a value a comment that spans lines leaves the separator due, with a type and without", async () => {
    const due = (at: string) => `${at} Put \`,\` or \`;\` between fields written on the same line.`;
    expect(await problems("define style.big {\n  size = 1 --[[ c\n  ]] color = 1\n}\n")).toEqual([due("2:4-2:14")]);
    expect(await problems(define("hp = 1 --[[ c", "]] mp = 1"))).toEqual([due("2:4-2:11")]);
    expect(await problems(define("hp: number = 1 --[[ c", "]] mp: number = 1"))).toEqual([due("2:4-2:19")]);
    expect(await problems(define("hp: number = 1 --[[ c ]] mp: number = 1"))).toEqual([due("1:27-1:41")]);
  });

  test.each(["gear { 1, 2 }", "gear {}", "gear { ... }", "gear { deep { 1 } }", "gear: 5", "gear { a = 1 }"])(
    "after `%s`, whose own level has no `=`, such a comment leaves the separator due as well",
    async (field) => {
      const due = "Put `,` or `;` between fields written on the same line.";
      for (const [open, row] of [["define hero {", 2], ["define style.big {", 2], ["define hero {\n  stats {", 3], ["override hero {", 2]] as const) {
        const close = open.includes("stats") ? "}\n}\n" : "}\n";
        const reports = await problems(`${open}\n  ${field} --[[ c\n  ]] mp = 1\n${close}`);
        expect(reports.filter((report) => report.endsWith(due)).map((report) => report.split(":")[0]), open).toEqual([String(row)]);
      }
    },
  );

  test.each(["color: red", "color:"])("before `%s`, a line with an error of its own, a missing separator is told of only in a nested block", async (field) => {
    const due = "Put `,` or `;` between fields written on the same line.";
    for (const gap of [" ", " --[[ c\n  ]] "]) {
      for (const open of ["define style.big {", "define hero {", "override hero {"]) {
        const reports = await problems(`${open}\n  size = 1${gap}${field}\n}\n`);
        expect(reports.length, open).toBeGreaterThan(0);
        expect(reports.filter((report) => report.endsWith(due)), open).toEqual([]);
      }
      for (const open of ["define style.big {", "define hero {"]) {
        const reports = await problems(`${open}\n  aim {\n  size = 1${gap}${field}\n  }\n}\n`);
        expect(reports.filter((report) => report.endsWith(due)), open).toHaveLength(1);
      }
    }
  });

  test("after a type with no value a comment that spans lines ends the line", async () => {
    expect(await problems(define("hp: number --[[ c", "]] mp: number = 1"))).toEqual([unset("1:2-1:12", "hp", "number", "number")]);
  });

  test.each([
    ["a type", "hp: number", unset("1:2-1:12", "hp", "number", "number")],
    ["an optional", "hp: number?", unset("1:2-1:13", "hp", "number?")],
    ["a comment after it", "hp: number -- how strong", unset("1:2-1:12", "hp", "number", "number")],
    ["`declare`", "declare hp: number", unset("1:2-1:20", "declare hp", "number", "number")],
    ["`read`", "read hp: number", unset("1:2-1:17", "read hp", "number", "number")],
    ["a stored property", "store hp: number", unset("1:2-1:18", "store hp", "number", "number")],
    ["a stored optional", "store hp: number?", unset("1:2-1:19", "store hp", "number?")],
    ["a fixed set of words", 'mood: "calm" | "angry"', unset("1:2-1:24", "mood", '"calm" | "angry"')],
    ["a set that begins with a bar", 'mood: | "calm" | "sad"', unset("1:2-1:24", "mood", '| "calm" | "sad"')],
    ["a type or nothing", "alt: Mood | nil -- how", unset("1:2-1:17", "alt", "Mood | nil")],
    ["a list", "items: { string }", unset("1:2-1:19", "items", "{ string }")],
    ["a table", "size: { w: number, h: number }?", unset("1:2-1:33", "size", "{ w: number, h: number }?")],
    ["a map", "map: { [string]: number }", unset("1:2-1:27", "map", "{ [string]: number }")],
    ["a type with parameters", "reach: Pair<number>", unset("1:2-1:21", "reach", "Pair<number>")],
    ["a function", "on: (number) -> (string, number)", unset("1:2-1:34", "on", "(number) -> (string, number)")],
    ["a module's type", "at: Map.Place", unset("1:2-1:15", "at", "Map.Place")],
    ["`typeof`", "at: typeof(1)", unset("1:2-1:15", "at", "typeof(1)")],
    ["`typeof` a table", "at: typeof({ x = 1 })", unset("1:2-1:23", "at", "typeof({ x = 1 })")],
    ["a function with a type of its own", "id: <T>(T) -> T", unset("1:2-1:17", "id", "<T>(T) -> T")],
    ["a table with a field to read", "x: { read a: number }", unset("1:2-1:23", "x", "{ read a: number }")],
    ["an empty table or nothing", "x: {} | nil", unset("1:2-1:13", "x", "{} | nil")],
    ["a list of words from a set", 'x: { "calm" | "angry" }', unset("1:2-1:25", "x", '{ "calm" | "angry" }')],
    ["a list of lists", "x: { { number } }", unset("1:2-1:19", "x", "{ { number } }")],
    ["a list of functions", "x: { (number) -> string }", unset("1:2-1:27", "x", "{ (number) -> string }")],
    ["a map to read", "x: { read [string]: number }", unset("1:2-1:30", "x", "{ read [string]: number }")],
    ["a choice in parentheses", 'x: ("a" | "b")', unset("1:2-1:16", "x", '("a" | "b")')],
    ["`nil`", "x: nil", unset("1:2-1:8", "x", "nil", "nil")],
    ["a key in brackets", '["max hp"]: number', unset("1:2-1:20", '["max hp"]', "number", "number")],
    ["a declared key in brackets", 'declare ["max hp"]: Mood?', unset("1:2-1:27", 'declare ["max hp"]', "Mood?")],
    ["a key in parentheses", "(max hp): number", unset("1:2-1:18", "(max hp)", "number", "number")],
    ["a key in another script", "名: number", unset("1:2-1:11", "名", "number", "number")],
  ])("%s", async (_, line, expected) => {
    expect(await problems(define(line, "mp = 2"))).toEqual([expected]);
    expect(await errors(`define animation.a {\n  ${line}\n}\n`)).toEqual([expected]);
  });

  test.each(["x:", "x: ", "x: -- c", "x: --[[c]]", "x:,", "x: Map.", "x: number |", "declare x:", '["max hp"]: number', '["max hp"]:', '["max hp"]: Pair<number>', "reach: Pair<number>", "...:", "(max hp): number"])(
    "the fields and blocks after `%s` stay in the definition",
    async (line) => {
      const source = define("stats {", `  ${line}`, "  after = 1", "}", "inner {", "  ...: number", '  bad = "x"', "}");
      const reports = await problems(source);
      expect(reports).toHaveLength(2);
      expect(reports).toContain(mismatch("7:10-7:13", "number", "string"));
      expect(nodesNamed(source + STORY, "LuauDefine")).toEqual([source.trim()]);
    },
  );

  test.each([
    ["a word in quotes", 'x: "calm"'],
    ["a number", "x: 5"],
    ["true or false", "x: true"],
    ["a table of values", "x: { 1, 2 }"],
    ["a table of words", 'x: { "a", "b" }'],
    ["an empty table", "x: {}"],
    ["a table with a key in brackets", 'x: { ["a"] = 1 }'],
    ["a table of tables of values", "x: { { 1, 2 } }"],
    ["a word in quotes, before a comment", 'x: "calm" -- now'],
    ["a number after a comment", "x: --[[c]] 5"],
    ["a number with no space before it", "x:5"],
    ["nothing", "x:"],
    ["nothing before a comment", "x: -- how strong"],
    ["nothing before a block comment", "x: --[[how strong]]"],
    ["nothing before another field", "x:, c = 2"],
    ["nothing, after a key in brackets", '["max hp"]:', "1:12-1:13"],
  ])("a value after `:` is told to use `=`: %s", async (_, line, at = "1:3-1:4") => {
    expect(await problems(define(line, "b = 1"))).toEqual([`${at} Expected '=' when parsing field, got ':'`]);
  });

  test("a `:` in place of the `=`, after a type or before the value", async () => {
    expect(await problems(define('name: string: "Alice"', "b = 1"))).toEqual([
      unset("1:2-1:14", "name", "string"),
      "1:14-1:15 Expected type, got ':'",
    ]);
    expect(await problems(define('name: = "Alice"', "b = 1"))).toEqual([
      "1:8-1:9 Expected identifier when parsing expression, got '='",
      "1:6-1:7 Expected '=' when parsing field, got ':'",
    ]);
  });

  test.each([
    ["at the top", (line: string) => define(line, "b = 1"), 1],
    ["in a block", (line: string) => define("stats {", `  ${line}`, "  b = 1", "}"), 2],
    ["in an animation", (line: string) => `define animation.a {\n  ${line}\n  declare b = 1\n}\n`, 1],
  ] as const)("`...` with no type after its `:`, or with a value: %s", async (_, within, row) => {
    const column = row * 2;
    const missing = `${row}:${column}-${row}:${column + 4} Expected a type after \`...:\`, as in \`...: number\`.`;
    expect(await problems(within("...:"))).toEqual([missing]);
    expect(await problems(within("...:, declare c = 2"))).toEqual([missing]);
    expect(await problems(within("...: --[[any]]"))).toEqual([missing]);
    expect(await problems(within("...: --[[any]] number"))).toEqual([]);
    const value = `${row}:${column + 12}-${row}:${column + 15} \`...\` takes no value: it lets any property be added here. Write the property itself, as in \`key = value\`.`;
    expect(await problems(within("...: number = 0"))).toEqual([value]);
    expect(await problems(within("...:number=0, c = 2"))).toEqual([value.replace(/^\S+/, `${row}:${column + 10}-${row}:${column + 19}`)]);
  });

  test("in a block, and beside another field", async () => {
    expect(await problems(define("stats {", "  hp: number", "  mp: number?, sp = 2", "}"))).toEqual([
      unset("2:4-2:14", "hp", "number", "number"),
      unset("3:4-3:15", "mp", "number?"),
    ]);
  });

  test.each(["mp: number", "mp", "mp =", "mp:", "declare mp: number", "store mp: number", '["mp"]: number', "mp: Pair<number>", "...:", "7", "?"])(
    "a value keeps its warning while the line below it is still being written: `%s`",
    async (line) => {
      expect(await problems(define('hp: number = "x"', line))).toContain(mismatch("1:15-1:18", "number", "string"));
      expect(await problems(define("stats {", '  hp: number = "x"', `  ${line}`, "}"))).toContain(mismatch("2:17-2:20", "number", "string"));
    },
  );

  test.each(["hp: number = 3 +", 'hp: number = "x" 7', "hp: number = )"])("a value that cannot be read is not checked: `%s`", async (line) => {
    expect((await problems(define(line, "mp: number"))).filter((problem) => problem.includes("Expected this to be"))).toEqual([]);
  });

  test("a `style`, where a type does nothing, is told of the value alone", async () => {
    expect(await problems("define style.big {\n  color: red\n}\n")).toEqual([`1:7-1:8 ${COLON}`]);
  });

  test.each([
    ["animation", "timing: quick"],
    ["animation", "timing: number"],
    ["texteffect", "keyframes: { number }"],
    ["morph", "timing: number"],
  ])("a key of an `%s` that holds a block says so: `%s`", async (kind, line) => {
    const [key] = line.split(":");
    const reports = reportsOf(await compile(`define ${kind}.mine {\n  ${line}\n}\n`)).filter(({ at }) => at.startsWith("1:"));
    expect(reports.map(({ at, text }) => `${at} ${text}`)).toEqual([
      `1:2-1:${2 + line.length} Nothing is set here, because \`${key}\` holds a block. Write \`${key} { … }\`.`,
    ]);
  });
});

describe("a line whose type has no value is a line with an error for the lints (I-411)", () => {
  const CALL = "`color` is a builtin type, so it cannot be called";
  const calls = async (source: string) => reportsOf(await compile(source)).filter(({ text }) => text === CALL).length;

  test.each([
    ["a type", 'define hero { a = color("red"), b: number }\n'],
    ["an unfinished type", 'define hero { a = color("red"), b: number | }\n'],
    ["a nested block", 'define hero {\n  box { a = color("red"), b: number }\n}\n'],
    ["a word in a `style`", 'define style.mine { a = color("red"); blend: fade }\n'],
    ["an `override`", 'define hero { a = 1 }\noverride hero { a = color("red"), b: number }\n'],
    ["a function", 'function make()\n  define hero { a = color("red"), b: number }\nend\n'],
    ["an unfinished type after a parenthesised key", 'define hero { a = color("red"), (max hp): number | }\n'],
    ["an unfinished type after a bracket key", 'define hero { a = color("red"), ["max hp"]: number | }\n'],
    ["an unfinished type after a reserved word", 'define hero { a = color("red"), then: number | }\n'],
    ["an unfinished type after `...:`", 'define hero { a = color("red"), ...: number | }\n'],
    ["no type after `...:`", 'define hero { a = color("red"), ...: }\n'],
  ])("%s", async (_, source) => {
    expect(await calls(source)).toBe(0);
  });

  test("a type that cannot be read before a value leaves an error on its line too", async () => {
    const texts = reportsOf(await compile('define hero { a = color("red"), b: number | = 3 }\n')).map(({ text }) => text);
    expect(texts).toContain("Expected type, got '='");
    expect(texts).not.toContain(CALL);
  });

  test("with a value, or on another line, the call is reported", async () => {
    expect(await calls('define hero { a = color("red"), b: number = 1 }\n')).toBe(1);
    expect(await calls('define hero {\n  a = color("red")\n  b: number\n}\n')).toBe(1);
  });
});

describe("a block comment between any two parts of an annotation changes nothing (I-411)", () => {
  test.each([
    ['"calm" | "angry"', '"mad"'],
    ['("a" | "b")', '"c"'],
    ["{ number }", '{ "x" }'],
    ["{ hp: number }", '{ hp = "x" }'],
    ["{ [string]: number }", '{ a = "x" }'],
    ["{ read hp: number }", '{ hp = "x" }'],
    ["{ read [string]: number }", '{ a = "x" }'],
    ["{ { a: number? } }", '{ { a = "x" } }'],
    ["(number) -> string", "3"],
    ["Box<number>", '"x"'],
  ])("%s", async (type, value) => {
    for (const property of [`stat: ${type} = ${value}`, `stat: ${type}`]) {
      const gaps = [...property.matchAll(/"[^"]*"|->|\w+|[^\s\w]/g)].slice(1).map(({ index }) => index);
      const commented = gaps.map((at) => `${property.slice(0, at)}--[[ "{ ]]${property.slice(at)}`);
      const source = [property, ...commented].map((line, at) => `define hero${at} {\n  ${line}\n}\n`).join("");
      const texts = reportsOf(await compile(`type Box<T> = { of: T }\n${source}`)).map(({ text }) => text.replaceAll('--[[ "{ ]]', "").replace(/\s/g, ""));
      expect(texts).toHaveLength(gaps.length + 1);
      expect(new Set(texts).size, property).toBe(1);
    }
  });
});

describe("words in a type are never read as the property's value (I-411)", () => {
  test("an `avatar` looks for the picture its value names", async () => {
    const source = 'define character.ann {\n  avatar: "hero" | "villain" = "villain"\n}\n';
    expect(await problems(source)).toEqual(["1:32-1:39 Cannot find image named `villain`"]);
  });

  test("`aliases` are the names in the value, not in a type", async () => {
    expect(await problems('define character.ann {\n  aliases: typeof({ x = 1 }) | { string } = { "ANN" }\n}\n')).toEqual([]);
  });
});

describe("an annotation where a type does nothing (I-411)", () => {
  const ignored = (at: string, written: string, kind = "style") =>
    `${at} A type does nothing in a ${kind}, because any property can be added to it. Remove \`${written}\`.`;

  test("each annotation in a `style` warns, at every depth, and none is checked", async () => {
    const source = 'define style.big {\n  color: number = "red"\n  hover {\n    ...: Missing\n    size : string = 1\n  }\n}\n';
    const reports = reportsOf(await compile(source));
    expect(reports.map(({ at, text }) => `${at} ${text}`)).toEqual([
      ignored("1:7-1:15", ": number"),
      ignored("3:7-3:16", ": Missing"),
      ignored("4:9-4:17", ": string"),
    ]);
    expect(reports.every(({ code, severity }) => code === "ignored-annotation" && severity === DiagnosticSeverity.Warning)).toBe(true);
    const written = (await compile(source)).diagnostics?.[MAIN]?.map(({ message }) => typeof message === "string" ? message : message.kind);
    expect(written).toEqual(["markdown", "markdown", "markdown"]);
    expect(await problems('override style {\n  color: string = "red"\n}\n')).toEqual([ignored("1:7-1:15", ": string")]);
  });

  test.each(['"a" | "b"', "number", "number?"])("`color: %s` with no value in a `style` is told of the value alone, once", async (type) => {
    expect(await problems(`define style.big {\n  color: ${type}\n}\n`)).toEqual([`1:7-1:8 ${COLON}`]);
  });

  test("a type error warning needs an annotation: a `style` without one is quiet", async () => {
    expect(await problems('define style.big {\n  color = "red"\n}\n')).toEqual([]);
  });

  test("the bodies of `layout`, `screen` and `component` keep their own error", async () => {
    for (const keyword of ["layout", "screen", "component"]) {
      const [report, ...rest] = reportsOf(await compile(`${keyword} hall {\n  title: string = "a"\n}\n`));
      expect(rest).toEqual([]);
      expect(report).toMatchObject({ code: "validation", severity: DiagnosticSeverity.Error });
      expect(report!.text).toMatch(/^A line in a layout, component or screen is an element or a control block/);
    }
  });
});

describe("annotations leave the compiled program alone (I-411)", () => {
  const ANNOTATED = `type Mood = "calm" | "angry"

define hero {
  name: string = "Ann"
  nickname: string? = nil
  mood: Mood = "calm"
  store hp: number = 1 + 2
  steps: { number } = { 1, 2 }
  ["max hp"]: number = 9
  stats {
    ...: number
    strength = 3
    luck: number = 7
  }
}

define hero.bob {
  name: number = "Bob"
}
`;
  const PLAIN = ANNOTATED.replace(/^( +(?:store )?(?:\w+|\["max hp"\])): .*?(?= = )/gm, "$1").replace("...: number", "...");

  const instructions = (program: SparkProgram) =>
    programContent(program.chunks).filter((line) => /^ +\d+: /.test(line));

  test("the definitions hold the same values", async () => {
    expect(PLAIN).not.toMatch(/^ +\S.*:/m);
    const annotated = await compile(ANNOTATED);
    const plain = await compile(PLAIN);
    expect(annotated.context).toEqual(plain.context);
    expect(instructions(annotated).length).toBeGreaterThan(20);
    expect(instructions(annotated)).toEqual(instructions(plain));
    expect(annotated.context?.["hero"]).toMatchObject({
      $default: { name: "Ann", mood: "calm", steps: [1, 2], "max hp": 9, stats: { strength: 3, luck: 7 } },
      bob: { name: "Bob" },
    });
  });

  test("a table inside a type is never the value", async () => {
    const lines = ["at: typeof({ x = 1 }) = 7", '["k"]: typeof({ x = 1 }) = 8', "(p q): typeof({ x = 1 }) = 9", "stats { hp: typeof({ x = 1 }) = 10 }"];
    const annotated = (await compile(define(...lines))).context?.["hero"];
    expect(annotated).toMatchObject({ $default: { at: 7, k: 8, "p q": 9, stats: { hp: 10 } } });
    expect(annotated).toEqual((await compile(define(...lines.map((line) => line.replace(": typeof({ x = 1 })", ""))))).context?.["hero"]);
  });
});

describe("a definition inside a function is checked too (I-411)", () => {
  const inside = (parameters: string, ...lines: string[]) =>
    `function make(${parameters})\n${lines.map((line) => `  ${line}\n`).join("")}  return 1\nend\n`;
  const typeErrors = async (source: string) =>
    reportsOf(await compile(source))
      .filter(({ code }) => TYPE_ERROR_KINDS.has(code))
      .map(({ at, text }) => `${at} ${text}`);

  test("its values check, with the function's parameters, locals and types in scope", async () => {
    const source = inside(
      "power: number",
      'local title = "Sir"',
      "type Rank = number",
      "define foe {",
      "  hp: string = power",
      "  name: number = title",
      '  rank: Rank = "low"',
      "  mp: number = power",
      "  stats {",
      "    ...: Missing",
      "  }",
      "}",
    );
    expect(await typeErrors(source)).toEqual([
      mismatch("4:17-4:22", "string", "number"),
      mismatch("5:19-5:24", "number", "string"),
      mismatch("6:17-6:22", "number", "string"),
      "9:11-9:18 Unknown type 'Missing'",
    ]);
  });

  test("a local stands in front of a `store` of the same name", async () => {
    const body = ["define foe {", "  name: string = score", "}"];
    expect(await typeErrors(`store score = 3\n${inside("score: string", ...body)}`)).toEqual([]);
    expect(await typeErrors(`store score = 3\n${inside("", ...body)}`)).toEqual([mismatch("3:19-3:24", "string", "number")]);
  });

  test("the rest of the function warns as it does without the types", async () => {
    const body = (type: string) => inside("power: number", "local label: string = power", `define foe { hp${type} = power }`, "missing()");
    const plain = reportsOf(await compile(body("")));
    expect(plain.length).toBeGreaterThan(0);
    expect(reportsOf(await compile(body(": number")))).toEqual(plain);
  });

  test("a type that cannot be read is told of once, and the definition below checks", async () => {
    const source = inside("", "define foe {", "  hp: number | = 3", "}", 'define coin { worth: number = "x" }');
    expect((await problems(source)).filter((problem) => !problem.includes("is never used"))).toEqual([
      "2:16-2:18 Expected type, got '='",
      mismatch("4:32-4:35", "number", "string"),
    ]);
  });

  test.each([
    ["`return`", ["return"]],
    ["`return` with a value", ["return 1"]],
    ["`break`", ["for i = 1, 3 do", "  break"], ["end"]],
  ])("after %s its values check, and nothing else is reported", async (_, before, after: string[] = []) => {
    const body = [...before, 'define foe { hp: number = "x" }', ...after];
    const source = `function make()\n${body.map((line) => `  ${line}\n`).join("")}end\nstore made = make()\n`;
    const at = before.length + 1;
    expect(await problems(source)).toEqual([mismatch(`${at}:28-${at}:31`, "number", "string")]);
  });

  test.each([
    ["for", "for i = 1, 3"],
    ["while", "while power > 1"],
  ])("a `%s` loop that lacks its `do` leaves the checks of the definitions in it and after it", async (loop, header) => {
    const source = inside("power: number", header, '  define foe { hp: number = "x" }', "end", 'define coin { worth: number = "y" }');
    expect((await problems(source)).filter((problem) => !problem.includes("is never used"))).toEqual([
      `2:4-2:10 Expected 'do' when parsing ${loop} loop, got 'define'`,
      mismatch("2:30-2:33", "number", "string"),
      mismatch("4:32-4:35", "number", "string"),
    ]);
  });

  test("the function runs as it does without the types", async () => {
    const source = (a: string, b: string) =>
      `define foe {\n  hp = 1\n  name = ""\n}\n${inside("power: number", "local bonus = 2", "define foe.big {", `  hp${a} = power + bonus`, `  name${b} = "Ogre"`, "}")}`;
    const instructions = async (text: string) => programContent((await compile(text)).chunks).filter((line) => /^ +\d+: /.test(line));
    const plain = await instructions(source("", ""));
    expect(plain.length).toBeGreaterThan(20);
    expect(await instructions(source(": number", ": typeof({ hp = power })"))).toEqual(plain);
  });
});

describe("a block comment of any level in a type (I-411)", () => {
  test.each(["=", "===", "====", "=========="])("--[%s[", async (level) => {
    const note = `--[${level}[ ]] = ]${level}]`;
    for (const line of [`mood: ${note} "calm" | "sad" = 1`, `mood: "calm" ${note} | "sad" = 1`, `mood: "calm" | "sad" ${note} = 1`]) {
      const at = line.length + 1;
      expect(await problems(define(line))).toEqual([mismatch(`1:${at}-1:${at + 1}`, '"calm" | "sad"', "number")]);
    }
  });
});

describe("a bracket that a type leaves open (I-411)", () => {
  const AFTER = "define after {\n  name: string = 999\n}\n";
  const unclosed = (at: string, close: string, open: string, where: string, got = "=") =>
    `${at} Expected '${close}' (to close '${open}' at ${where}), got '${got}'`;

  test.each([
    ["a table's", "items: { x: number = { x = 1 }", unclosed("1:21-1:22", "}", "{", "column 10")],
    ["the outer table's", "items: { a: { x: number } = { a = 1 }", unclosed("1:28-1:29", "}", "{", "column 10")],
    ["a group's", "items: (number | string = 1", unclosed("1:26-1:27", ")", "(", "column 10")],
    ["a type argument's", "items: Box<number = 1", unclosed("1:20-1:21", ">", "<", "column 13")],
    ["a generic function's", "items: <T = 1", unclosed("1:12-1:13", ">", "<", "column 10")],
  ])("%s ends the type at the `=` of its value", async (_, line, error) => {
    const source = `${define(line, 'ok: number = "bad"')}${AFTER}type Box<T> = { of: T }\n`;
    expect(await problems(source)).toEqual([error, mismatch("2:15-2:20", "number", "string"), mismatch("5:17-5:20", "string", "number")]);
  });

  test.each(["const", "local", "store", "declare", "declare const", "read"])("after `%s` it ends there too", async (word) => {
    const start = word.length + 1;
    for (const [type, close, open, column] of [
      ["{ x: number", "}", "{", 10],
      ["(number | string", ")", "(", 10],
      ["Box<number", ">", "<", 13],
      ["number | { [string", "]", "[", 21],
    ] as const) {
      const equals = "  ".length + start + `items: ${type} `.length;
      const source = `${define(`${word} items: ${type} = 1`, 'ok: number = "bad"')}${AFTER}type Box<T> = { of: T }\n`;
      expect(await problems(source), type).toEqual([
        unclosed(`1:${equals}-1:${equals + 1}`, close, open, `column ${start + column}`),
        mismatch("2:15-2:20", "number", "string"),
        mismatch("5:17-5:20", "string", "number"),
      ]);
    }
  });

  test("a `store` property at the start of its line", async () => {
    const source = `define hero {\nstore items: { x: number = { x = 1 }\nok: number = "bad"\n}\n${AFTER}`;
    expect(await problems(source)).toEqual([
      unclosed("1:25-1:26", "}", "{", "column 14"),
      mismatch("2:13-2:18", "number", "string"),
      mismatch("5:17-5:20", "string", "number"),
    ]);
  });

  test.each([
    ["the second argument", ["pair: Pair<string, { x: number = 5 }> = {}"], "1:33-1:34", "column 22"],
    ["the second argument in a block", ["stats { pair: Pair<string, { x: number = 5 }> = {} }"], "1:41-1:42", "column 30"],
    ["an argument of an argument", ["pair: Pair<string, Pair<number, { x: number = 5 }>> = {}"], "1:46-1:47", "column 35"],
    ["an argument on a line of its own", ["pair: Pair<", "  { x: number = 5 }, string", "> = {}"], "2:16-2:17", "column 5"],
    ["the last argument on such a line", ["pair: Pair<", "  string, { x: number = 5 }", "> = {}"], "2:24-2:25", "column 13"],
  ])("an `=` in a closed table type that is %s stays in the type", async (_, lines, at, where) => {
    const last = lines.length + 1;
    const source = `${define(...lines, 'ok: number = "bad"')}${AFTER}type Pair<A, B> = { a: A, b: B }\n`;
    expect(await problems(source)).toEqual([
      unclosed(at, "}", "{", where),
      mismatch(`${last}:15-${last}:20`, "number", "string"),
      mismatch(`${last + 3}:17-${last + 3}:20`, "string", "number"),
    ]);
  });

  test.each([
    ["Box<number", ">", "<", "column 13", "-- must be > 0"],
    ["(number | string", ")", "(", "column 10", "-- fine :)"],
    ["{ x: number", "}", "{", "column 10", "-- see }"],
    ["Box<number", ">", "<", "column 13", "--[[ must be > 0 ]]"],
    ["(number | string", ")", "(", "column 10", "--[=[ fine :) ]=]"],
    ["{ x: number", "}", "{", "column 10", "--[[ see } ]]"],
  ])("a closer in a comment after the value closes nothing: `%s`, `%s`, `%s`, %s, `%s`", async (type, close, open, where, note) => {
    const source = `${define(`limit: ${type} = 1 ${note}`, 'ok: number = "bad"')}${AFTER}type Box<T> = { of: T }\n`;
    const equals = `  limit: ${type} `.length;
    expect(await problems(source)).toEqual([
      unclosed(`1:${equals}-1:${equals + 1}`, close, open, where),
      mismatch("2:15-2:20", "number", "string"),
      mismatch("5:17-5:20", "string", "number"),
    ]);
  });

  test("a closed table type keeps its `=` and its `}` with a block comment between them", async () => {
    expect(await errors(define("items: { x: number = 5 --[[ see } ]] } = { x = 5 }"))).toEqual([unclosed("1:21-1:22", "}", "{", "column 10")]);
  });

  test("a `>` in the value's quoted text closes nothing", async () => {
    const source = `${define('label: Box<string = "<b>bold</b>"', 'ok: number = "bad"')}${AFTER}type Box<T> = { of: T }\n`;
    expect(await problems(source)).toEqual([
      unclosed("1:20-1:21", ">", "<", "column 13"),
      mismatch("2:15-2:20", "number", "string"),
      mismatch("5:17-5:20", "string", "number"),
    ]);
  });

  test.each([
    ["no value", ["items: { x: number", "ok = 3"]],
    ["no value above an annotation", ["items: { x: number", "ok: number = 3"]],
  ])("with %s it ends at the next line's `=`, and the definition keeps its own `}`", async (_, lines) => {
    expect(await problems(define(...lines) + AFTER)).toEqual([
      unclosed("2:2-2:4", "}", "{", "line 2", "ok"),
      mismatch("5:17-5:20", "string", "number"),
    ]);
  });

  test("in a nested block and in a function", async () => {
    const lines = ["stats {", "  items: { x: number = 1", '  ok: number = "bad"', "}", 'hp: number = "bad"'];
    const expected = [
      unclosed("2:23-2:24", "}", "{", "column 12"),
      mismatch("3:17-3:22", "number", "string"),
      mismatch("5:15-5:20", "number", "string"),
    ];
    expect(await problems(define(...lines))).toEqual(expected);
    const inFunction = `function make()\n${define(...lines)}  return 1\nend\n`;
    expect(await errors(inFunction)).toEqual([unclosed("3:23-3:24", "}", "{", "column 12")]);
  });

  test.each([
    ["in a quoted type", 'mood: "a=b" | "c" = 3', mismatch("1:22-1:23", '"a=b" | "c"', "number")],
    ["in a quoted type in brackets", `mood: { x: 'a = b', y: number } = { x = "a = b", y = "x" }`, mismatch("1:55-1:58", "number", "string")],
    ["in a comment before the type", 'mood: --[[ a = b ]] number = "x"', mismatch("1:31-1:34", "number", "string")],
    ["in a comment in a table type", 'mood: { x: --[[ x = 1 ]] number } = { x = "x" }', mismatch("1:44-1:47", "number", "string")],
    ["in a comment in a group", "mood: (number --[=[ = ]=] | string) = true", mismatch("1:40-1:44", "number | string", "boolean")],
    ["in the table of a `typeof`", 'mood: { of: typeof({ x = 1 }) } = { of = { x = "x" } }', mismatch("1:49-1:52", "number", "string")],
  ])("an `=` %s does not end the type", async (_, line, expected) => {
    expect(await problems(define(line, 'ok: number = "x"'))).toEqual([expected, mismatch("2:15-2:18", "number", "string")]);
  });

  test("in a block on one line the error stands at the `=`, the definition is one `}` short, and adding it clears everything", async () => {
    const source = (type: string) => `define hero {\n  stats { items: ${type} = { x = 1 } }\n  ok: number = 3\n}\n${AFTER.replace("999", '"x"')}`;
    expect(await problems(source("{ x: number"))).toEqual([
      expect.stringContaining("This define is missing its closing `}`"),
      unclosed("1:29-1:30", "}", "{", "column 18"),
    ]);
    expect(await problems(source("{ x: number }"))).toEqual([]);
  });

  test.each([
    ["a table type", "items: { x: number = 5 }", "1:21-1:22", "}", "{", "column 10"],
    ["a type argument in a table type", "items: { a: Box<number = 1 }", "1:25-1:26", ">", "<", "column 18"],
  ])("an `=` in %s with no value after it is the error, and the lines below keep their checks", async (_, line, at, close, open, where) => {
    expect(await problems(define(line, 'ok: number = "bad"') + AFTER)).toEqual([
      unclosed(at, close, open, where),
      mismatch("2:15-2:20", "number", "string"),
      mismatch("5:17-5:20", "string", "number"),
    ]);
  });

  test("a closed table type over several lines keeps its value", async () => {
    const source = define("items: { x: number, -- wide = big", "  y: string,", '} = { x = "x", y = "y" }', 'ok: number = "x"');
    expect(await problems(source)).toEqual([mismatch("3:12-3:15", "number", "string"), mismatch("4:15-4:18", "number", "string")]);
    expect((await compile(source)).context?.["hero"]).toMatchObject({ $default: { items: { x: "x", y: "y" } } });
  });

  test("a `{` alone after the `:` begins a value, and the lines after its `}` keep their checks", async () => {
    const [colon, last] = [`1:7-1:8 ${COLON}`, mismatch("4:15-4:18", "number", "string")];
    expect(await problems(define("items: {", "  x = 1,", "}", 'ok: number = "x"'))).toEqual([colon, last]);
    const typed = await problems(define("items: {", "  x: number,", "} = { x = 1 }", 'ok: number = "x"'));
    expect(typed).toContain(colon);
    expect(typed.at(-1)).toBe(last);
  });

  test.each([
    ["a table type", 'items: { x: number } = { x = "x" }'],
    ["a list type", 'items: { number } = { "x" }'],
    ["a type argument", 'items: Box<{ x: number }> = { of = "x" }'],
  ])("typing a field with %s gives at each letter what a fresh compile gives, and so does removing a bracket", async (_, line) => {
    const around = (typed: string) => `type Box<T> = { of: T }\n${define(typed, 'ok: number = "x"')}${AFTER}`;
    const compiler = new SparkdownCompiler();
    const text = around("") + STORY;
    compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    await compileTyped(compiler, MAIN);
    let version = 1;
    const edit = async (from: number, to: number, inserted: string) => {
      version += 1;
      const range = { start: { line: 2, character: 2 + from }, end: { line: 2, character: 2 + to } };
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: inserted }] });
      return reportsOf((await compileTyped(compiler, MAIN)).program);
    };
    for (let at = 0; at < line.length; at += 1) {
      const typed = line.slice(0, at + 1);
      expect(await edit(at, at, line[at]!), typed).toEqual(reportsOf(await compile(around(typed))));
    }
    const close = line.search(/[}>]+ =/);
    const open = line.slice(0, close) + line.slice(close + 1);
    expect(await edit(close, close + 1, "")).toEqual(reportsOf(await compile(around(open))));
    expect(await edit(close, close, line[close]!)).toEqual(reportsOf(await compile(around(line))));
  });

  test.each([
    ["one default", "type Foo<T = number> = { x: T }"],
    ["two defaults", "export type Foo<T = number, U = string> = { x: T, y: U? }"],
    ["a table as the default", "type Foo<T = { x: number }> = T"],
    ["a default for a list of types", "type Foo<T = number, U... = (number, string)> = { x: T, y: ((U...) -> ())? }"],
    ["defaults over lines", "type Foo<\n  T = number,\n  U = string\n> = { x: T, y: U? }"],
  ])("the `=` of a type parameter's default is no value: %s", async (_, alias) => {
    expect(await problems(`${define('f: Foo = { x = "bad" }')}${alias}\n`)).toEqual([mismatch("1:17-1:22", "number", "string")]);
  });

  test.each([
    ["an alias", "type Foo = { x: number = 5 }\n", "0:23-0:24", "column 12"],
    ["a parameter", "function make(a: { x: number = 5 })\n  return a\nend\n", "0:29-0:30", "column 18"],
    ["a local", "function make()\n  local a: { x: number = 5 } = { x = 5 }\n  return a\nend\n", "1:23-1:24", "column 12"],
    ["a property whose type is closed", define("items: { x: number = 5 } = { x = 5 }"), "1:21-1:22", "column 10"],
  ])("a table type that closes after an `=` keeps its `}`: %s", async (_, source, at, where) => {
    expect(await errors(source)).toEqual([unclosed(at, "}", "{", where)]);
    expect(nodesNamed(source, "LuauTypeTableStruct")).toEqual(["{ x: number = 5 }"]);
  });

  test("a type over several lines with no value is told of on one line", async () => {
    const source = define("size: { w: number, -- wide", "  h: number }", "ok = 1");
    expect(await problems(source)).toEqual(["1:2-2:15 Nothing is set here. Write `size: { w: number, h: number } = …`."]);
  });
});

describe("types in an `override` or `replace` that does not apply (I-411)", () => {
  test.each([
    ["a layout, which cannot be merged", "override layout.main", 'title: string = "a"'],
    ["a path into a definition", "override item.coin.sub", "hp: string = 1"],
    ["a repeated `...`", "replace item", "...: number\n  ...: string"],
  ])("in %s are not told of beside it", async (_, header, line) => {
    const source = `define item.coin {\n  worth = 1\n}\n${header} {\n  ${line}\n}\n`;
    const rows = reportsOf(await compile(source)).map(({ at }) => Number(at.split(":")[0]));
    expect(rows).toContain(3);
    expect(rows.filter((row) => row > 3)).toEqual([]);
  });
});

describe("types in `override` and `replace` (I-411)", () => {
  const TARGETS = 'define item {\n  worth = 1\n  name = ""\n}\ndefine item.coin {\n  worth = 2\n}\n';
  const amended = (header: string, worth: string, name: string) =>
    `${TARGETS}${header} {\n  worth${worth} = 3\n  name${name} = "Gold"\n}\n`;
  const HEADERS = ["override item.coin", "replace item.coin", "override item"];

  test.each(HEADERS)("`%s` checks the values it gives", async (header) => {
    expect(await problems(amended(header, ": string", ": string"))).toEqual([mismatch("8:18-8:19", "string", "number")]);
    expect(await problems(amended(header, ": number", ": string"))).toEqual([]);
  });

  test.each(HEADERS)("`%s` gives the same definitions as without the types", async (header) => {
    const listed = (program: SparkProgram) =>
      programContent(program.chunks).filter((line) => /^ +\d+: /.test(line));
    const plain = await compile(amended(header, "", ""));
    const typed = await compile(amended(header, ": number", ": string"));
    const before = await compile(TARGETS);
    expect(plain.context).not.toEqual(before.context);
    expect(typed.context).toEqual(plain.context);
    expect(listed(typed)).toEqual(listed(plain));
  });
});

describe("an annotated store in a definition (I-411)", () => {
  const strict = (source: string) => problems(`---\ntypecheck: strict\n---\nstore hp: number = 1\n${source}`);
  const hurt = (type: string, value: string) => define(`hurt: ${type} = function()`, `  hp = ${value}`, "end");

  test.each([
    ["a default that reads it", define("name: string = hp"), mismatch("5:17-5:19", "string", "number")],
    ["a function that returns it", define("name: () -> string = function() return hp end"), mismatch("5:41-5:43", "string", "number")],
    ["a function that assigns it", hurt("() -> ()", '"none"'), mismatch("6:9-6:15", "number", "string")],
    ["a function typed `any` that assigns it", hurt("any", '"none"'), mismatch("6:9-6:15", "number", "string")],
    [
      "a function that assigns it, then returns it",
      define("hurt: () -> string = function()", "  hp = 2", "  return hp", "end"),
      mismatch("7:11-7:13", "string", "number"),
    ],
    [
      "a function in an `override`",
      `${define("hurt: any = 1")}override hero {\n  hurt: any = function()\n    hp = "none"\n  end\n}\n`,
      mismatch("9:9-9:15", "number", "string"),
    ],
  ])("a value of the wrong type: %s", async (_, source, message) => {
    expect(await strict(source)).toEqual([message]);
  });

  test("a definition in a function has its own mismatch beside the function's", async () => {
    const source = `function _make()\n  hp = "low"\n  define foe { hurt: any = function() hp = "none" end }\nend\n`;
    expect(await strict(source)).toEqual([mismatch("5:7-5:12", "number", "string"), mismatch("6:43-6:49", "number", "string")]);
  });

  test.each([
    ["a default that reads it", define("size: number = hp")],
    ["a function that returns it", define("size: () -> number = function() return hp end")],
    ["a function that assigns it", hurt("() -> ()", "2")],
    ["a function typed `any` that assigns it", hurt("any", "hp + 1")],
  ])("a value of the right type is quiet: %s", async (_, source) => {
    expect(await strict(source)).toEqual([]);
  });
});

describe("modes (I-411)", () => {
  const WRONG = define("name: string = 5", "stats {", "  ...: number", '  str = "x"', "}");
  const CODE = "local count: number = \"x\"\n";
  const kinds = async (source: string) =>
    reportsOf(await compile(source))
      .filter(({ code }) => TYPE_ERROR_KINDS.has(code))
      .map(({ at }) => Number(at.split(":")[0]));

  const frontMatter = (mode: string) => `---\ntypecheck: ${mode}\n---\n`;
  const config = (mode: string) => `define config.typecheck {\n  mode = "${mode}"\n}\n`;

  test.each([
    ["the front matter", frontMatter],
    ["`config.typecheck.mode`", config],
  ])("%s: a definition is checked strictly unless the mode is `nocheck`, and script code by the mode", async (_, header) => {
    const lines = async (mode: string) => await kinds(header(mode) + CODE + WRONG);
    const code = 3;
    const definition = [code + 2, code + 5];
    expect(await lines("strict")).toEqual([code, ...definition]);
    expect(await lines("nonstrict")).toEqual(definition);
    expect(await lines("nocheck")).toEqual([]);
  });

  test("with no mode set, a definition is checked and script code stays nonstrict", async () => {
    expect(await kinds(CODE + WRONG)).toEqual([2, 5]);
  });
});

describe("an edit reads only the definitions it changes again (I-411)", () => {
  const hero = define('hp: number = "x"', "stats {", "  ...: string", "  luck = 7", "}");
  const foe = 'define foe {\n  hp: number = "y"\n}\n';
  const openScript = (text: string) => {
    const documents = new SparkdownDocumentRegistry([]);
    const cache = new LuauDocumentCache();
    let version = 1;
    documents.set({ textDocument: { uri: MAIN, text, version, languageId: "sparkdown" } });
    const roots = () => {
      const { definitions } = readDocumentUnits(documents.tree(MAIN)!, documents.get(MAIN)!.getText(), false, cache);
      expect(definitions).toHaveLength(2);
      return definitions.map(({ root }) => root);
    };
    const edit = (find: string, replacement: string) => {
      const document = documents.get(MAIN)!;
      const from = document.getText().indexOf(find);
      const range = { start: document.positionAt(from), end: document.positionAt(from + find.length) };
      version += 1;
      documents.update({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: replacement }] });
      return roots();
    };
    return { roots, edit };
  };

  test("a definition keeps its reading through edits elsewhere, and loses it when its own text changes", () => {
    const script = openScript(`${hero}${foe}${STORY}`);
    const [heroRead, foeRead] = script.roots();
    const kept = (roots: unknown[]) => [roots[0] === heroRead, roots[1] === foeRead];
    expect(kept(script.edit("A coin.", "Two coins."))).toEqual([true, true]);
    expect(kept(script.edit("define hero", "\n\ndefine hero"))).toEqual([true, true]);
    expect(kept(script.edit('"y"', '"yy"'))).toEqual([true, false]);
  });

  test("two definitions with the same text are read each on its own", () => {
    const script = openScript(`${foe}${foe}${STORY}`);
    script.roots();
    const [first, second] = script.edit("A coin.", "Two coins.");
    expect(first === second).toBe(false);
  });

  test("the warnings of a kept reading move with its lines, as a fresh check places them", async () => {
    const compiler = new SparkdownCompiler();
    const text = `${hero}${foe}${STORY}`;
    compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    await compileTyped(compiler, MAIN);
    const start = { line: 0, character: 0 };
    compiler.updateDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [{ range: { start, end: start }, text: "\n\n" }] });
    const moved = reportsOf((await compileTyped(compiler, MAIN)).program);
    expect(moved.map(({ at, text: message }) => `${at} ${message}`)).toEqual([
      mismatch("3:15-3:18", "number", "string"),
      mismatch("6:11-6:12", "string", "number"),
      mismatch("10:15-10:18", "number", "string"),
    ]);
    expect(moved).toEqual(reportsOf(await compile(`\n\n${hero}${foe}`)));
  });
});

describe("annotations are highlighted as types (I-411)", () => {
  const TYPE_NODES = new Set(["LuauPrimitiveType", "LuauTypeName"]);
  const TYPE_SCOPES = new Set(["support.type.primitive.luau", "entity.name.type.luau"]);

  const source = readFileSync(FIXTURE, "utf8");
  test.each([
    ["with a value", source.slice(source.indexOf("define")), "string string Mood number string number Pair number string string number number number"],
    [
      "with no value yet",
      define("hp: number", "alt: Mood | string, on: (number) -> string", '["max hp"]: Pair<number>', "a: red.blue()", 'b: "red"', "c: { red, blue }", "stats { hp: string }", "e: --[[a]] Mood", "f: Mood | string |"),
      "number Mood string number string Pair number string Mood Mood string",
    ],
    [
      "with a bracket left open",
      define("items: { x: number = { x = red }", "ok: string = blue", "group: (Mood | nil = red", "box: Pair<Mood = red", "last: boolean = red"),
      "number string Mood nil Pair Mood boolean",
    ],
    [
      "beside an alias with a default",
      `type Foo<T = Mood> = { x: T }\n${define("items: Foo<number = red", "id: <T = red", "ok: string = blue")}`,
      "Foo T Mood T Foo number T string",
    ],
  ])("both parsers read every name in a definition's types, and no other word, as a type: %s", async (_, define, names) => {
    const written = names.split(" ");
    const parsed: string[] = [];
    parseSource(define).iterate({
      enter: (node) => {
        if (TYPE_NODES.has(node.name)) parsed.push(define.slice(node.from, node.to).trim());
      },
    });
    expect(parsed).toEqual(written);
    const scoped = (await tokenize(define)).flatMap(({ tokens }) =>
      tokens.filter(({ scopes }) => TYPE_SCOPES.has(scopes.at(-1) ?? "")).map(({ text }) => text.trim()),
    );
    expect(scoped).toEqual(written);
  });
});
