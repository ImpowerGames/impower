import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { compileTyped } from "@impower/sparkdown/test/typecheck/compiledTypes";
import { describe, expect, test, vi } from "vitest";
import type { CodeAction, Diagnostic } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions, type DiagnosticEditAction } from "../../src/utils/providers/getCodeActions";
import { SLASH_COMMENT_FIX_TITLE } from "../../src/utils/providers/slashCommentFix";

const MAIN = "file:///proj/main.sd";
const UTIL = "file:///proj/util.luau";

const lines = (...text: string[]) => [...text, ""].join("\n");

const scene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");

const inFunction = (...body: string[]) =>
  lines("function f()", ...body.map((line) => `  ${line}`), "end") + scene("& f()", "Hello.");

const compile = async (text: string, uri: string): Promise<SparkProgram> => {
  const luau = uri === UTIL;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: luau ? "util" : "main",
        ext: luau ? "luau" : "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return (await compileTyped(compiler, uri)).program;
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const diagnosticsOf = async (text: string, uri: string) =>
  ((await compile(text, uri)).diagnostics?.[uri] ?? []) as Diagnostic[];

const messageOf = (d: { message: string | { value: string } }) =>
  typeof d.message === "string" ? d.message : d.message.value;

const treeOf = (text: string, uri: string) => {
  const documents = new SparkdownDocumentRegistry([]);
  documents.add({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  return documents.tree(uri);
};

const markerFixes = (text: string, uri: string, diagnostics: Diagnostic[]): CodeAction[] =>
  getCodeActions(
    TextDocument.create(uri, "sparkdown", 1, text),
    diagnostics,
    undefined,
    undefined,
    treeOf(text, uri),
  ).filter((action) => action.title === SLASH_COMMENT_FIX_TITLE);

const applied = (text: string, uri: string, action: CodeAction) =>
  TextDocument.applyEdits(
    TextDocument.create(uri, "sparkdown", 1, text),
    action.edit!.changes![uri]!,
  );

const fixesOn = async (text: string, uri = MAIN) =>
  (await diagnosticsOf(text, uri)).map((diagnostic) => ({
    on: TextDocument.create(uri, "sparkdown", 1, text).getText(diagnostic.range),
    result: markerFixes(text, uri, [diagnostic]).map((action) => applied(text, uri, action)),
  }));

const inBody = (keyword: string, ...body: string[]) =>
  lines("store n = 4", "", `${keyword} hud {`, ...body.map((line) => `  ${line}`), "}") + scene("{n}");

interface Row {
  name: string;
  text: string;
  uri?: string;
  elsewhere?: string[];
}

const IN_A_SCRIPT: Row[] = [
  { name: "a comment on the body's first line", text: inFunction("// note", "print(1)") },
  { name: "a comment after a call", text: inFunction('print("hi") // note') },
  { name: "two words after a value", text: inFunction("local x = 1 // tweak later", "print(x)") },
  { name: "a TODO after a value", text: inFunction("local x = 1 // TODO: fix", "print(x)") },
  { name: "a commented-out assignment on the next line", text: inFunction("local x = 1", "// x = 2", "print(x)") },
  {
    name: "a commented-out table entry",
    text: inFunction("local t = {", "  a = 1,", "  // b = 2,", "  c = 3,", "}", "print(t)"),
    elsewhere: ["=", "}", "c"],
  },
  { name: "one word after a value", text: inFunction("local x = 1 // tweak", "print(x)") },
  { name: "one word on the next line", text: inFunction("local x = 1", "// note", "print(x)") },
  { name: "a comment after an `&` statement", text: "store x = 1\n" + scene("& x = 2 // note", "{x}") },
  { name: "a comment after a `store`", text: "store x = 1 // note\n" + scene("{x}") },
  {
    name: "a comment after a `define` field",
    text: 'define character.hero {\n  name = "Hero" // note\n}\n' + scene("Hello."),
  },
];

const IN_AN_INTERFACE_BODY: Row[] = [
  ...["layout", "component", "screen"].map((keyword) => ({
    name: `a comment on its own line in a ${keyword} body`,
    text: inBody(keyword, "// note", 'text "Hi"'),
  })),
  { name: "a comment after an element", text: inBody("layout", 'text "Hi" // note') },
  { name: "a comment after an element's `{`", text: inBody("layout", "row { // note", '  text "Hi"', "}") },
  { name: "a comment after `then`", text: inBody("layout", "if n > 1 then // note", '  text "Hi"', "end") },
  { name: "a comment with no space after its marker", text: inBody("layout", "//note here", 'text "Hi"') },
  { name: "a comment that holds a link", text: inBody("layout", 'text "Hi" // see http://a.b') },
  { name: "a comment that holds a division", text: inBody("layout", 'text "Hi" // was a // b') },
  { name: "a comment that holds braces and a division", text: inBody("layout", "// {a // b}", 'text "Hi"') },
  { name: "a comment before a `--[[ ]]` comment", text: inBody("layout", 'text "Hi" // note --[[ more ]]') },
  { name: "a comment before a `--` comment", text: inBody("layout", 'text "Hi" // note -- more') },
];

const IN_A_LUAU_FILE: Row[] = [
  { name: "a comment on the file's first line", text: lines("// note", "print(1)") },
  { name: "a comment after a call", text: lines('print("hi") // note') },
  { name: "two words after a value", text: lines("local x = 1 // tweak later", "print(x)") },
  { name: "a TODO after a value", text: lines("local x = 1 // TODO: fix", "print(x)") },
  { name: "a commented-out assignment on the next line", text: lines("local x = 1", "// x = 2", "print(x)") },
  {
    name: "a commented-out table entry",
    text: lines("local t = {", "  a = 1,", "  // b = 2,", "  c = 3,", "}", "print(t)"),
    elsewhere: ["=", "}", "c"],
  },
  { name: "one word after a value", text: lines("local x = 1 // tweak", "print(x)") },
].map((row) => ({ ...row, uri: UTIL }));

describe("the quick fix from `//` to `--` (#3153)", { timeout: 600000 }, () => {
  test.each([
    ...IN_A_SCRIPT.map((row) => [`main.sd: ${row.name}`, row] as const),
    ...IN_AN_INTERFACE_BODY.map((row) => [`main.sd: ${row.name}`, row] as const),
    ...IN_A_LUAU_FILE.map((row) => [`util.luau: ${row.name}`, row] as const),
  ])("%s", async (_, { text, uri = MAIN, elsewhere = [] }) => {
    const commented = text.replace("//", "--");
    const fixes = await fixesOn(text, uri);
    const onTheComment = fixes.filter(({ on }) => !elsewhere.includes(on));
    expect(onTheComment.length).toBeGreaterThan(0);
    for (const { on, result } of onTheComment) {
      expect(result, on).toEqual([commented]);
    }
    expect(fixes.filter(({ on }) => elsewhere.includes(on)).flatMap(({ result }) => result)).toEqual([]);
    expect((await diagnosticsOf(commented, uri)).map(messageOf)).toEqual([]);
  });

  test("`local x = 1 // tweak later` becomes `local x = 1 -- tweak later`", async () => {
    const text = inFunction("local x = 1 // tweak later", "print(x)");
    for (const { result } of await fixesOn(text)) {
      expect(result).toEqual([inFunction("local x = 1 -- tweak later", "print(x)")]);
    }
  });

  test("the message of a diagnostic plays no part in the choice", async () => {
    const text = inFunction("local x = 1 // tweak later", "print(x)");
    const [diagnostic] = await diagnosticsOf(text, MAIN);
    const reworded = [{ ...diagnostic!, message: "Reworded." }];
    expect(markerFixes(text, MAIN, reworded).map((action) => applied(text, MAIN, action))).toEqual([
      inFunction("local x = 1 -- tweak later", "print(x)"),
    ]);
  });

  test.each([
    ["an interpolation", "store x = 1\n" + scene("Half is {x // note}.")],
    ["an interpolation with two words", "store x = 1\n" + scene("Half is {x // note here}.")],
    ["an interpolation in a quoted string", inFunction('print("half is {nope // note}")')],
    ["an interpolation in a backtick string", inFunction("print(`half is {nope // note}`)")],
    ["a string", inFunction('print("a // b" .. nope)')],
    ["a `--` comment", inFunction("print(nope) -- a // b")],
    ["a value before the operator", inFunction("print(nope // 2)")],
    ["a one-line table's entry", inFunction("local t = { 1 // note }", "print(t)")],
    ["a one-line call's argument", inFunction("print(1 // note)")],
    ["a one-line block's statement", inFunction("if nope then print(1) // note end")],
    ["the header of a `for`", inFunction("for i = 1, nope // note do", "  print(i)", "end")],
    ["the header of a `while`", inFunction("while nope // note do", "  print(1)", "end")],
    ["the header of an `if`", inFunction("if nope // note then", "  print(1)", "end")],
    ["the condition of an `if` value", inFunction("local x = if nope // note then 1 else 2", "print(x)")],
    ["a line whose `--[[` runs on to the next", inFunction("local x = 1 // note --[[ more", "]]", "print(x)")],
    ["a one-line `define`'s field", 'define character.hero { name = "Hero" // note }\n' + scene("Hello.")],
    ["a compound assignment", inFunction("local x = 4", "x //= nope", "print(x)")],
    ["a marker that would open a long comment", inFunction("local x = 1 //[[ note", "print(x)")],
  ])("offers nothing on %s", async (_, text) => {
    const fixes = await fixesOn(text);
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test.each([
    ["a block's `{` follows", inBody("layout", "row #child_gap=16 // 2 {", '  text "Hi"', "}")],
    ["a one-line block follows", inBody("layout", 'row // 2 { text "Hi" }')],
    ["the body's `}` follows", lines('layout hud { text "Hi" // note }') + scene("Hello.")],
    ["a block's `{` follows a `--[[ ]]`", inBody("layout", "row #child_gap=16 // 2 --[[ note ]] {", '  text "Hi"', "}")],
    ["the body's `}` follows a `--[[ ]]`", lines('layout hud { text "Hi" // note --[[ more ]] }') + scene("Hello.")],
    ["a `--[[` runs on to the next line", inBody("layout", "// note --[[ more", "]]", 'text "Hi"')],
    ["the marker would open a long comment", inBody("layout", "//[[ note", 'text "Hi"')],
  ])("offers nothing in an interface body where %s", async (_, text) => {
    const fixes = await fixesOn(text);
    expect(fixes.map(({ on }) => on.slice(0, 2))).toEqual(["//"]);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test.each([
    ["the `do` of a `for`", inBody("layout", "for i = 1, nope // note do", '  text "Hi"', "end")],
    ["the `do` of a `match`", inBody("layout", "match nope // note do", "  case 1", '    text "Hi"', "end")],
    ["the `then` of an `if`", inBody("layout", "if nope // note then", '  text "Hi"', "end")],
  ])("offers nothing in an interface body where %s follows", async (_, text) => {
    const fixes = await fixesOn(text);
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test("the comment after a division in an interface body is the one that changes", async () => {
    const text = inBody("layout", "row #child_gap={n // 2} // half of it");
    expect(await fixesOn(text)).toEqual([
      { on: "// half of it", result: [inBody("layout", "row #child_gap={n // 2} -- half of it")] },
    ]);
  });

  test.each([
    ["ends in a keyword", "local x = 1 // what to do"],
    ["holds a keyword", "local x = 1 // for now"],
    ["holds a link", "local x = 1 // see http://a.b"],
    ["holds a division", "local x = 1 // was a // b"],
    ["holds brackets", "local x = 1 // one (or two) of {them}"],
    ["holds an apostrophe", "local x = 1 // don't"],
    ["holds a comma", "local x = 1 // later, maybe"],
    ["is followed by a `--[[ ]]`", "local x = 1 // note --[[ more ]]"],
    ["opens with three slashes", "local x = 1 /// note here"],
  ])("offers nothing on a comment that %s", async (_, line) => {
    const fixes = await fixesOn(inFunction(line, "print(x)"));
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test.each([
    ["an `else`", ["if nope then print(1) // note else", "  print(2)", "end"]],
    ["an `elseif`", ["if nope then print(1) // note elseif nope then", "  print(2)", "end"]],
    ["a statement", ["local x = 1 // note; local y = 2", "print(x, y)"]],
    ["a statement with no `;`", ["local x = 1 // note local y = 2", "print(x, y)"]],
    ["a `continue`", ["for i = 1, 2 do", "  local x = 1 // note continue", "end"]],
    ["an argument", ["print(", "  1 // note, 2", ")"]],
    ["the start of a block", ["local x = 1 // note if x then", "  print(x)", "end"]],
    ["a `(` closed on a later line", ["local x = 1 // note(", "  2)", "print(x)"]],
    ["a `{` closed on a later line", ["local x = 1 // note {", "  2 }", "print(x)"]],
    ["a `[` closed on a later line", ["local x = 1 // note[", "  2]", "print(x)"]],
    ["a `[[` closed on a later line", ["local x = 1 // note [[ more", "]]", "print(x)"]],
    ["an operator", ["local x = 1 // note +", "  2", "print(x)"]],
  ])("offers nothing where %s follows on the line", async (_, body) => {
    const fixes = await fixesOn(inFunction(...body));
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test.each([
    ["a field", ".y = 4"],
    ["an index", "[1] = 4"],
    ["an `=`", "= 4"],
    ["arguments", "(3)"],
    ["a string argument", '"s"'],
    ["a long string argument", "[[s]]"],
    ["a table argument", "{ 1 }"],
    ["a method", ":m()"],
  ])("offers nothing where the next line of code goes on with %s", async (_, next) => {
    for (const between of [[], ["", "-- why"]]) {
      const text = inFunction("local c: any = nil", "local x = 8 // nope c", ...between, next, "print(x, c)");
      const fixes = await fixesOn(text);
      expect(fixes.length).toBeGreaterThan(0);
      expect(fixes.flatMap(({ result }) => result)).toEqual([]);
    }
  });

  test.each([
    ["const", "y = 1"],
    ["export", "type Foo = number"],
    ["export", "local z = 1"],
    ["type", "Foo = number"],
    ["type", "function g() end"],
    ["type Foo", "<T> = T"],
  ])("offers nothing where `%s` opens a declaration the next line, `%s`, goes on with", async (words, next) => {
    for (const [text, uri] of [
      [inFunction("local y = 10", `local x = 8 // nope ${words}`, next, "print(x, y)"), MAIN],
      [lines("local y = 10", `local x = 8 // nope ${words}`, next, "print(x, y)"), UTIL],
    ] as const) {
      const fixes = await fixesOn(text, uri);
      expect(fixes.length).toBeGreaterThan(0);
      expect(fixes.flatMap(({ result }) => result)).toEqual([]);
    }
  });

  test("offers nothing where the words end in a mark the next line of code goes on from", async () => {
    for (const words of ["nope.", "nope:", "nope .."]) {
      const fixes = await fixesOn(inFunction(`local x = 8 // ${words}`, "print(x)"));
      expect(fixes.length).toBeGreaterThan(0);
      expect(fixes.flatMap(({ result }) => result)).toEqual([]);
    }
  });

  test("a story line that starts with a bracket does not hold the fix back", async () => {
    const text = "store x = 1\n" + scene("& x = 2 // note", "(quietly) {x}");
    expect((await fixesOn(text)).flatMap(({ result }) => result)).toContain(text.replace("//", "--"));
  });

  test.each(["x = 2", "x = 2,", "x = 2;", 'x = "a // b"', "x = 'two words'", "x = true", "x = nil", "x = nope", "x = 0x1F", "x = 1.5e2"])(
    "a whole entry that opens its line, `%s`, takes the marker",
    async (entry) => {
      const text = inFunction("local x = 1", `// ${entry}`, "print(x)");
      expect((await fixesOn(text)).flatMap(({ result }) => result)).toContain(text.replace("//", "--"));
    },
  );

  test.each(["b,", "x == 2", "x = 2 + 1", "x = f(1)", "x = { 1 }", "x = 2, y = 3", "x = 2 y", "x.y = 2", "x = -1", "x = end", "end = 1", 'x = "a'])(
    "a line that opens with `// %s` is no whole entry, and is offered nothing",
    async (entry) => {
      const fixes = await fixesOn(inFunction("local x = 1", `// ${entry}`, "print(x)"));
      expect(fixes.length).toBeGreaterThan(0);
      expect(fixes.flatMap(({ result }) => result)).toEqual([]);
    },
  );

  test("an entry after code on its line is offered nothing", async () => {
    const fixes = await fixesOn(inFunction("local x = 1 // y = 2", "print(x)"));
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes.flatMap(({ result }) => result)).toEqual([]);
  });

  test("offers nothing on a `//` comment in story text", () => {
    const text = scene("Hello. // note", "// a whole line", "[[show nope]] // note");
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    const everyMarker = [...text.matchAll(/\/\//g)].map(({ index }) => ({
      range: { start: document.positionAt(index), end: document.positionAt(index + 7) },
      message: "anything",
    }));
    expect(everyMarker).toHaveLength(3);
    expect(markerFixes(text, MAIN, everyMarker)).toEqual([]);
  });

  test("a floor division that reports nothing is offered nothing", async () => {
    for (const text of [
      inFunction("local half = 7 // 2", "print(half)"),
      inFunction("local a = 1", "local b = 2", "local x = a // b", "print(x)"),
      inFunction("local a = 1", "local b = 2", "local x = a", "// b", "print(x)"),
    ]) {
      expect(await diagnosticsOf(text, MAIN)).toEqual([]);
    }
  });

  test.each([
    ["the comment after a division", "local x = 4 // 2 // half of it", "local x = 4 // 2 -- half of it"],
    ["the comment after a division in brackets", "local x = (4 // 2) // half of it", "local x = (4 // 2) -- half of it"],
  ])("changes the marker that opens %s", async (_, written, commented) => {
    const text = inFunction(written, "print(x)");
    const last = (await fixesOn(text)).at(-1)!;
    expect(last.result).toEqual([inFunction(commented, "print(x)")]);
    expect((await diagnosticsOf(inFunction(commented, "print(x)"), MAIN)).map(messageOf)).toEqual([]);
  });

  test("is offered beside a fix the diagnostic already has, which stays the preferred one", async () => {
    const text = inFunction("local total = 4", "local x = 1 // totel", "print(x + total)");
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    const diagnostics = (await diagnosticsOf(text, MAIN)).map((diagnostic) => ({
      ...diagnostic,
      data: { closeMatch: { name: "totel", match: "total" }, expect: "totel" },
    }));
    const actions = getCodeActions(document, diagnostics, undefined, undefined, treeOf(text, MAIN));
    expect(actions.map(({ title, isPreferred }) => [title, isPreferred])).toEqual([
      ["Use total instead", true],
      [SLASH_COMMENT_FIX_TITLE, false],
    ]);
  });

  test.each([
    ["main.sd", MAIN, inFunction("local x = 1 // tweak later", "print(x)")],
    ["util.luau", UTIL, lines("local x = 1 // tweak later", "print(x)")],
    ["an interface body", MAIN, inBody("layout", "// note", 'text "Hi"')],
  ])("both editors are given the same fix in %s", async (_, uri, text) => {
    const program = await compile(text, uri);
    const documents = new SparkdownDocumentRegistry([]);
    documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
    const workspace = Object.create(
      SparkdownLanguageServerWorkspace.prototype,
    ) as SparkdownLanguageServerWorkspace;
    Object.assign(workspace, {
      _documents: documents,
      _entryPrograms: new Map([[uri, program]]),
      _programStates: new Map(),
      _watchedFiles: new Map([[uri, {}]]),
    });
    const at = text.indexOf("//");
    const changes = [{ from: at, to: at + 2, insert: "--" }];
    const document = TextDocument.create(uri, "sparkdown", 1, text);
    const inTheWebEditor = workspace.getDiagnostics(program, uri);
    expect(inTheWebEditor.length).toBeGreaterThan(0);
    for (const diagnostic of inTheWebEditor) {
      const actions = diagnostic.data as DiagnosticEditAction[];
      expect(actions).toEqual([
        {
          name: SLASH_COMMENT_FIX_TITLE,
          done: "Changed to a `--` comment.",
          expect: document.getText(diagnostic.range),
          changes,
        },
      ]);
    }
    Object.assign(workspace, { _clientCapabilities: { textDocument: { codeAction: {} } } });
    const inVsCode = workspace.getDiagnostics(program, uri) as Diagnostic[];
    const actions = workspace.codeActions({
      textDocument: { uri },
      range: inVsCode[0]!.range,
      context: { diagnostics: inVsCode },
    });
    expect(actions).toHaveLength(inTheWebEditor.length);
    for (const action of actions) {
      expect(action.title).toBe(SLASH_COMMENT_FIX_TITLE);
      expect(applied(text, uri, action)).toBe(text.replace("//", "--"));
    }
  });
});
