import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { TYPE_ERROR_KINDS } from "../../src/compiler/typecheck/Error";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { shownText, storyTextOf } from "../../src/display/storyParts";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import { programSession } from "../program/programHarness";

const URI = "inmemory:///main.sd";

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const messageOf = (d: { message: unknown }): string =>
  typeof d.message === "string" ? d.message : String((d.message as { value?: unknown }).value);

const diagnosticsAt = (source: string, written: string) => {
  const line = source.split("\n").findIndex((text) => text.includes(written));
  const from = source.split("\n")[line]!.indexOf(written);
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d) => d.range.start.line === line && d.range.start.character >= from)
    .map((d) => ({ message: messageOf(d), severity: d.severity, length: d.range.end.character - d.range.start.character }));
};

const typeErrors = (lines: string[]): string[] => {
  const source = ["---", "title: Types", "typecheck: strict", "---", "", ...lines, "scene start", "  Hi.", "end", ""].join("\n");
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d) => TYPE_ERROR_KINDS.has(String(d.code)))
    .map((d) => `${d.range.start.line - 5}: ${String(d.code)}`);
};

describe("a story-text literal's markup is checked as a story line's is (I-3276)", () => {
  test("an unknown tag inside the literal warns, as it does in a line", () => {
    const literal = diagnosticsAt("store t = @`A <b2>word</b2>.`\nscene start\n  Hi.\nend\n", "<b2>");
    const line = diagnosticsAt("scene start\n  A <b2>word</b2>.\nend\n", "<b2>");
    expect(literal).toEqual(line);
    expect(literal.map((d) => d.message)).toContain(
      "Unknown tag `<b2>`; the player removes it from the text and does nothing else",
    );
  });

  test("a directive's problems inside the literal are those it has in a line", () => {
    const literal = diagnosticsAt("store t = @`[[show portrait nosuch]] ((play nosuch)) Hi`\nscene start\n  Hi.\nend\n", "[[show");
    const line = diagnosticsAt("scene start\n  [[show portrait nosuch]] ((play nosuch)) Hi\nend\n", "[[show");
    expect(line.length).toBeGreaterThan(0);
    expect(literal).toEqual(line);
  });

  test.each([
    ["in a store", "store t = @`*a*\nscene start\n  Hi.\nend\n"],
    ["in a scene", "scene start\n  & local t = @`*a*\n  Hi.\nend\n"],
  ])("an unclosed literal %s is a syntax error", (_where, source) => {
    const messages = (compile(source).diagnostics?.[URI] ?? []).map(messageOf);
    expect(messages).toContain("Malformed story text; did you forget to add a '`'?");
  });

  const reported = (source: string) =>
    (compile(source).diagnostics?.[URI] ?? []).map(
      (d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`,
    );

  test.each([
    ["before the closing backtick", "@`*Hi*, {who`", ["1:24-1:28 Malformed interpolated string; did you forget to add a '}'?"]],
    ["after an operator, before the closing backtick", "@`*Hi {who*`", ["1:22-1:27 Malformed interpolated string; did you forget to add a '}'?"]],
    ["at a closer that is no brace", "@`Hi {f(who]} there`", ["1:21-1:27 Malformed interpolated string; did you forget to add a '}'?"]],
    [
      "with no closing backtick",
      "@`*Hi*, {who",
      ["1:16-1:28 Malformed story text; did you forget to add a '`'?", "1:24-1:28 Malformed interpolated string; did you forget to add a '}'?"],
    ],
  ])("an unclosed interpolation %s is reported on its line, and the lines after it read as written", (_where, literal, errors) => {
    const source = `scene start\n  & local msg = ${literal}\n  {msg}\n  After.\nend\n`;
    expect(reported(source).sort()).toEqual(errors.sort());
  });

  test.each([
    ["a tag", '& local s = @`a <b` .. "c>"'],
    ["a tag inside a span", '& local s = @`*a <b` .. "c> d*"'],
    ["a tag in a condition", "if @`<x` == @`y` and 2 > 1 then"],
  ])("%s whose closer comes after the closing backtick is text, and the literal ends at its backtick", (_what, line) => {
    const source = `scene start\n  ${line}\n  After.\n${line.startsWith("if") ? "  end\n" : ""}end\n`;
    expect(reported(source)).toEqual([]);
  });

  const unclosedInStoryText = (opener: string, closer: string) =>
    `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the story text's closing backtick, so the game shows it as text. Close it inside the same story text.`;

  test.each([
    ["an image directive", '& local s = @`a [[b` .. "c]]"', "[[", "]]"],
    ["an audio directive", '& local s = @`a ((b` .. "c))"', "((", "))"],
  ])("%s whose closer comes after the closing backtick is text that warns it opens nothing, and the literal ends at its backtick", (_what, line, opener, closer) => {
    expect(reported(`scene start\n  ${line}\n  After.\nend\n`)).toEqual([`1:18-1:20 ${unclosedInStoryText(opener, closer)}`]);
  });

  test.each([
    ["[[", "]]", "@`a [[show portrait hero`"],
    ["((", "))", "@`a ((play sound thud`"],
  ])("an unclosed %s in a stored literal warns as on a story line, naming the story text's backtick", (opener, closer, literal) => {
    expect(reported(`store s = ${literal}\nscene start\n  {s}\nend\n`)).toEqual([`0:14-0:16 ${unclosedInStoryText(opener, closer)}`]);
    expect(reported(`scene start\n  a ${literal.slice(4, -1)}\nend\n`)).toEqual([
      `1:4-1:6 This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the line ends or a choice's square bracket starts or ends, so the game shows it as text. Close it inside the same part of the line.`,
    ]);
  });

  test("an unclosed [[ in a character's story-text name is shown as text", () => {
    const program = compile("define character.x {\n  name = @`a [[b`\n}\nscene start\n  Hi.\nend\n");
    const parts = storyTextOf((program.context as Record<string, Record<string, { name?: unknown }>>)["character"]!["x"]!.name);
    expect(parts && shownText(parts)).toBe("a [[b");
  });

  test("braces holding only spaces are reported, as on a story line", () => {
    expect(reported("scene start\n  & local s = @`a { } b`\n  {s}\nend\n")).toContain(
      "1:18-1:21 Malformed interpolated string, expected expression inside `{}`",
    );
  });

  test("an interpolation's operator at the end of its line leaves the next line to the story", () => {
    const source = "scene start\n  & local x = 1\n  & local msg = @`Hi {x +\n  The hero waits.\nend\n";
    const errors = reported(source);
    expect(errors.filter((error) => error.startsWith("3:"))).toEqual([]);
    expect(errors).toContain("2:21-2:25 Malformed interpolated string; did you forget to add a '}'?");
  });

  test.each([
    ["a scene's code", 'scene start\n  & local c = true\n  & local msg = @`x {if c then "a"} y`\n  {msg}\nend\n'],
    ["a function", 'function f(c)\n  return @`x {if c then "a"} y`\nend\nscene start\n  Hi.\nend\n'],
    ["a store", 'store c = true\nstore msg = @`x {if c then "a"} y`\nscene start\n  {msg}\nend\n'],
  ])("an interpolation's `if` with no `else` in %s is refused as in a backtick string, since the literal holds expressions and not a line's inline conditional", (_where, source) => {
    const messages = (written: string) => reported(written).map((error) => error.slice(error.indexOf(" ") + 1));
    const literal = messages(source);
    expect(literal.length).toBeGreaterThan(0);
    expect(literal.every((message) => message.startsWith("Expected 'else' when parsing if then else expression"))).toBe(true);
    expect(literal).toEqual(messages(source.replace("@`", "`")));
  });

  test.each([
    ["double quotes", '@"*Hi*"'],
    ["single quotes", "@'*Hi*'"],
    ["a space before the backtick", "@ `*Hi*`"],
  ])("an @ before %s says how story text is written", (_mistake, written) => {
    const errors = reported(`scene start\n  & local msg = ${written}\n  After.\nend\n`);
    expect(errors).toContain("1:16-1:17 Story text is written @`...`, with its backtick right after the @");
    expect(errors.filter((error) => error.includes("Attribute"))).toEqual([]);
  });
});

describe("a story-text literal's type is StoryText (I-3276)", () => {
  test("joining, measuring, comparing for equality and tostring check, and byte-level string functions and ordering do not", () => {
    expect(
      typeErrors([
        "local t = @`*a*`",
        'local joined = t .. "b" .. 1 .. @`c`',
        'local before = "b" .. t',
        "local length: number = #t",
        "local same: boolean = t == @`a`",
        "local shown: string = tostring(t)",
        "local upper = string.upper(t)",
        "local method = t:upper()",
        "local less = t < @`b`",
        "local plain: string = t",
      ]),
    ).toEqual(["6: TypeMismatch", "7: UnknownProperty", "8: CannotCompareUnrelatedTypes", "9: TypeMismatch"]);
  });

  test("table.concat over story text or with a story-text separator is StoryText, and over strings a string", () => {
    expect(
      typeErrors([
        'local bySeparator: StoryText = table.concat({"a", "b"}, @`*,*`)',
        "local list = {@`*a*`, @`*b*`}",
        'local ofList: StoryText = table.concat(list, ", ")',
        'local plain: string = table.concat({"a", "b"}, ",")',
        "local upper = string.upper(table.concat(list))",
        "local bad = table.concat(list, true)",
      ]),
    ).toEqual(["4: TypeMismatch", "5: TypeMismatch"]);
  });
});

describe("a define field written as a literal is story text in the program's context (I-3276)", () => {
  const MIA_NAME = [
    { kind: "tag", tag: { name: "color", argument: "red", look: { "text-color": "red" } } },
    { kind: "text", text: "MIA" },
    { kind: "tag", tag: { name: "color", closes: true } },
  ];
  const nameOf = (program: SparkProgram, key: string) =>
    (program.context as Record<string, Record<string, { name?: unknown }>>)["character"]![key]!.name;
  const errorsOf = (program: SparkProgram) =>
    (program.diagnostics?.[URI] ?? []).filter((d) => d.severity === 1).map(messageOf);

  test.each([
    ["with", ["define mia as character with", "  name = @`<color=red>MIA</color>`", "end"]],
    ["braces", ["define character.mia {", "  name = @`<color=red>MIA</color>`", "}"]],
  ])("a static literal in a %s define is its parts under $parts, with no error", (_form, lines) => {
    const program = compile([...lines, "scene start", "  MIA:", "    Hi.", "end", ""].join("\n"));
    expect(errorsOf(program)).toEqual([]);
    expect(storyTextOf(nameOf(program, "mia"))).toEqual(MIA_NAME);
  });

  test("a literal with an interpolation in a define is refused, as a string with one is", () => {
    const program = compile(
      ["define lee as character with", '  name = @`LEE {"x"}`', "end", "scene start", "  Hi.", "end", ""].join("\n"),
    );
    expect(errorsOf(program)).toContain("Property story text cannot contain any logic.");
    expect(storyTextOf(nameOf(program, "lee"))).toBeUndefined();
  });

  test("a literal inside a define's table field is its parts under $parts in the program's context", () => {
    const program = compile(["define character.mia {", '  __titles = { @`<color=red>MIA</color>`, "plain" }', "}", "scene start", "  Hi.", "end", ""].join("\n"));
    expect(errorsOf(program)).toEqual([]);
    const titles = (program.context as Record<string, Record<string, { __titles?: unknown[] }>>)["character"]!["mia"]!.__titles;
    expect(titles?.map((title) => storyTextOf(title) ?? title)).toEqual([MIA_NAME, "plain"]);
  });

  test("a define table holding a reference to a define and a literal keeps both in the program's context", () => {
    const program = compile(
      ["define character.mia {", "  __meta = { owner = character.mia, label = @`<color=red>MIA</color>` }", "}", "scene start", "  Hi.", "end", ""].join("\n"),
    );
    expect(errorsOf(program)).toEqual([]);
    const meta = (program.context as Record<string, Record<string, { __meta?: { owner?: unknown; label?: unknown } }>>)["character"]!["mia"]!.__meta;
    expect(meta?.owner).toEqual({ $type: "character", $name: "mia" });
    expect(storyTextOf(meta?.label)).toEqual(MIA_NAME);
  });

  test.each([
    ["with", ["define mia as character with", "  name = @`[[show portrait hero]]Mia`", "end"]],
    ["braces", ["define character.mia {", "  name = @`[[show portrait hero]]Mia`", "}"]],
  ])("a literal holding a directive in a %s define is refused", (_form, lines) => {
    const program = compile([...lines, "scene start", "  Hi.", "end", ""].join("\n"));
    expect(errorsOf(program)).toContain("Property story text cannot hold a directive; write it on the line that shows the text.");
  });

  const MIA = ["define character.mia {", "  name = @`<color=red>Mia</color>`", "}"];

  test("an alias that is the shown text of the character's own name is refused, as one equal to a string name is", () => {
    const program = compile([...MIA.slice(0, 2), '  aliases = { "Mia" }', "}", "scene start", "  Hi.", "end", ""].join("\n"));
    expect(errorsOf(program)).toEqual(["`Mia` already names this character, so it cannot be one of its aliases"]);
  });

  test("a cue written as the shown text of a story-text name finds its character", () => {
    const program = compile([...MIA, "scene start", "  Mia:", "    Hi.", "end", ""].join("\n"));
    expect((program.diagnostics?.[URI] ?? []).map(messageOf)).toEqual([]);
  });
});

describe("a literal's directives are captured for the scene that shows it (I-3276)", () => {
  test("a directive in a stored literal is captured on the line that interpolates it", () => {
    const session = programSession(
      "store look = @`[[show portrait hero]]`\nscene start\n  Look {look} here.\n  done\nend\n",
    );
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });

  test("a directive in a literal written in the scene is captured there", () => {
    const session = programSession("scene start\n  & local look = @`[[show portrait hero]]`\n  Look {look} here.\n  done\nend\n");
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });

  test.each([
    ["joined onto another store", "store pic = @`[[show portrait hero]]`\nstore full = @`Look: ` .. pic\n", "full"],
    ["interpolated into another store", "store pic = @`[[show portrait hero]]`\nstore full = @`Look: {pic}`\n", "full"],
    ["assigned with another store in one statement", "store a, b = @`[[show portrait hero]]`, @`[[show portrait villain]]`\n", "a"],
  ])("a directive in a literal %s is captured on the line that interpolates it", (_how, stores, shown) => {
    const session = programSession(`${stores}scene start\n  Look {${shown}} here.\n  done\nend\n`);
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });

  test("a string spelling a directive is captured nowhere", () => {
    const session = programSession(
      'store look = "[[show portrait hero]]"\nscene start\n  Look {look} here.\n  done\nend\n',
    );
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toEqual([]);
  });
});

describe("story text in round-2 edges (I-3276)", () => {
  const strictErrors = (lines: string[]): string[] => {
    const source = ["---", "title: Types", "typecheck: strict", "---", "", ...lines, "scene start", "  Hi.", "end", ""].join("\n");
    return (compile(source).diagnostics?.[URI] ?? [])
      .filter((d) => TYPE_ERROR_KINDS.has(String(d.code)))
      .map((d) => `${d.range.start.line - 5}: ${String(d.code)}`);
  };

  test("table.concat over arguments a call returns is typed as table.concat is, without stopping the check", () => {
    expect(() =>
      strictErrors([
        "local function pair(): ({ StoryText }, StoryText)",
        "  return { @`a` }, @`,`",
        "end",
        "local joined = table.concat(pair())",
      ]),
    ).not.toThrow();
  });

  test("table.concat with a story-text separator still refuses what is no list", () => {
    const errors = strictErrors(["local a = table.concat(42, @`,`)", 'local b = table.concat("hello", @`,`)']);
    expect([...new Set(errors)]).toEqual(["0: TypeMismatch", "1: TypeMismatch"]);
  });

  test("table.concat whose separator may be story text may give a string", () => {
    expect(strictErrors(["local sep: StoryText? = nil", 'local joined: StoryText = table.concat({ "a" }, sep)'])).toEqual([
      "1: TypeMismatch",
    ]);
  });

  test.each([
    ["a nested table of a define", ["define character.hero {", "  nested = { label = @`[[show portrait hero]] Ada` }", "}"]],
    ["a define of no kind", ["define hero {", "  name = @`[[show portrait hero]] Ada`", "}"]],
    ["a with define", ["define hero as character with", "  name = @`((play sound chime)) Ada`", "end"]],
  ])("a directive in a literal in %s is refused", (_where, lines) => {
    const errors = (compile([...lines, "scene start", "  Hi.", "end", ""].join("\n")).diagnostics?.[URI] ?? [])
      .filter((d) => d.severity === 1)
      .map(messageOf);
    expect(errors).toEqual(["Property story text cannot hold a directive; write it on the line that shows the text."]);
  });

  test("a directive in a literal a define's method returns is code, and is not refused", () => {
    const source = ["define character.hero {", "  function greet()", "    return @`[[show portrait hero]] Hi`", "  end", "}", "scene start", "  Hi.", "end", ""];
    const errors = (compile(source.join("\n")).diagnostics?.[URI] ?? []).filter((d) => d.severity === 1).map(messageOf);
    expect(errors).toEqual([]);
  });

  test("an edit to a store's literal in another script changes what the scenes reading it capture", () => {
    const compiler = new SparkdownCompiler();
    const defs = "inmemory:///defs.sd";
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: "scene start\n  Look {pic} here.\n  done\nend\n", version: 1, languageId: "sparkdown" },
        { uri: defs, type: "script", name: "defs", ext: "sd", text: "store pic = @`[[show portrait hero]]`\n", version: 1, languageId: "sparkdown" },
      ],
    });
    const images = (program: SparkProgram) => (program.sceneAssets?.["start"]?.beats ?? []).flatMap((beat) => beat.image ?? []);
    expect(images(compiler.compile({ textDocument: { uri: URI } }).program)).toContain("hero");
    compiler.updateFile({
      file: { uri: defs, type: "script", name: "defs", ext: "sd", text: "store pic = @`[[show portrait villain]]`\n", version: 2, languageId: "sparkdown" },
    });
    const edited = images(compiler.compile({ textDocument: { uri: URI } }).program);
    expect(edited).toContain("villain");
    expect(edited).not.toContain("hero");
  });

  test("a directive in a literal one branch of a store's if-expression holds is captured", () => {
    const session = programSession(
      "store flag = true\nstore pic = if flag then @`[[show portrait hero]]` else @`none`\nscene start\n  Look {pic} here.\n  done\nend\n",
    );
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });
});

describe("story text in round-3 edges (I-3276)", () => {
  const errorsIn = (files: Record<string, string>) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: Object.entries(files).map(([uri, text]) => ({
        uri,
        type: "script",
        name: uri.slice(uri.lastIndexOf("/") + 1, -3),
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      })),
    });
    return compiler.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? [];
  };
  const syntaxErrors = (source: string) =>
    errorsIn({ [URI]: source })
      .filter((d) => d.severity === 1)
      .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`);

  test.each([
    ["a store", "store msg = @`Hi {a b}`\nscene start\n  {msg}\nend\n", "0:20-0:21 Malformed interpolated string, got 'b'"],
    ["a store", "store msg = @`Hi {(1 + 2}`\nscene start\n  {msg}\nend\n", "0:24-1:0 Expected ')' (to close '(' at line 1), got <eof>"],
    [
      "a scene's code",
      "scene start\n  & local a = 1\n  & local b = 2\n  & local msg = @`Hi {a b}`\n  {msg}\nend\n",
      "3:24-3:25 Malformed interpolated string, got 'b'",
    ],
    ["a scene's code", "scene start\n  & local msg = @`Hi {(1 + 2}`\n  {msg}\nend\n", "1:28-2:0 Expected ')' (to close '(' at column 23), got <eof>"],
    ["a function", "function f(a, b)\n  return @`Hi {a b}`\nend\nscene start\n  Hi.\nend\n", "1:17-1:18 Malformed interpolated string, got 'b'"],
    ["a function", "function f()\n  return @`Hi {(1 + 2}`\nend\nscene start\n  Hi.\nend\n", "1:21-2:0 Expected ')' (to close '(' at column 16), got <eof>"],
    ["a scene's code", "scene start\n  & local msg = @`Hi {1 +}`\n  {msg}\nend\n", "1:25-2:0 Expected identifier when parsing expression, got <eof>"],
    ["a function", "function f()\n  return @`Hi {1 +}`\nend\nscene start\n  Hi.\nend\n", "1:18-2:0 Expected identifier when parsing expression, got <eof>"],
  ])("a syntax error inside a literal's braces in %s is reported once", (_where, source, error) => {
    expect(syntaxErrors(source)).toEqual([error]);
  });

  test("table.concat with a story-text separator joins an empty list or one typed any", () => {
    expect(
      typeErrors([
        "local empty: StoryText = table.concat({}, @`*,*`)",
        'local items: any = { "a", "b" }',
        "local joined: StoryText = table.concat(items, @`*,*`)",
      ]),
    ).toEqual([]);
  });

  test("table.concat with a story-text separator joins a local list, empty or built with table.insert, and still refuses a list of booleans", () => {
    expect(
      typeErrors([
        "local function join(): StoryText",
        "  local empty = {}",
        "  local none: StoryText = table.concat(empty, @`,`)",
        "  local strings = {}",
        '  table.insert(strings, "a")',
        "  local joined: StoryText = table.concat(strings, @`,`)",
        "  local texts = {}",
        "  table.insert(texts, @`*b*`)",
        "  return table.concat(texts, @`,`)",
        "end",
        "local function flags()",
        "  return table.concat({ true, false }, @`,`)",
        "end",
      ]),
    ).toEqual(["11: TypeMismatch"]);
  });

  test.each([
    ["a scene's local without &", "scene start\n  local msg = @ `*Hi*`\n  {msg}\nend\n"],
    ["a store", "store msg = @ `*Hi*`\nscene start\n  {msg}\nend\n"],
    ["a const", "const msg = @ `*Hi*`\nscene start\n  {msg}\nend\n"],
    ["a function", "function f()\n  return @ `*Hi*`\nend\nscene start\n  Hi.\nend\n"],
  ])("an @ with a space before the backtick in %s says how story text is written", (_where, source) => {
    expect(errorsIn({ [URI]: source }).map(messageOf)).toContain("Story text is written @`...`, with its backtick right after the @");
  });

  test("table.concat with a story-text separator joins a store list another script declares", () => {
    const main = ["---", "title: Types", "typecheck: strict", "---", "", "scene start", "  & local joined = table.concat(items, @`*,*`)", "  {joined}", "end", ""];
    const errors = errorsIn({ [URI]: main.join("\n"), "inmemory:///defs.sd": 'store items = { "a", "b" }\n' });
    expect(errors.filter((d) => TYPE_ERROR_KINDS.has(String(d.code))).map(messageOf)).toEqual([]);
  });

  test.each([
    ["a store", "store x = 1\nstore s = @`.. match x | a | b ..`\nscene start\n  {s}\nend\n"],
    ["a scene's code", "scene start\n  & local n = 1\n  & local s = @`.. plural n | one | other ..`\n  {s}\nend\n"],
  ])("`..` around a bare match or plural inside a literal in %s is text, with no warning", (_where, source) => {
    expect(errorsIn({ [URI]: source }).map((d) => String(d.code))).not.toContain("bare-glued-value");
  });
});
