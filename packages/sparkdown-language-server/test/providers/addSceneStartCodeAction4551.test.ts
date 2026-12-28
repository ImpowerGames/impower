import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { TOP_LEVEL_STATEMENT_MESSAGE, sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test, vi } from "vitest";
import type { CodeAction, Diagnostic } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions } from "../../src/utils/providers/getCodeActions";

const MAIN = "file://proj/main.sd";
const DEFS = "file://proj/scripts/defs.sd";
const NEWLINE = String.fromCharCode(10);
const NO_START = "no scene named start; add one for the story to begin in";

const lines = (...text: string[]) => text.join(NEWLINE);

const messageOf = (d: { message: string | { value: string } }) =>
  typeof d.message === "string" ? d.message : d.message.value;

const project = (main: string, defs = lines("store silver = 1", "")) => {
  const texts: Record<string, string> = { [MAIN]: main, [DEFS]: defs };
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: Object.entries(texts).map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.split("/").at(-1)!.split(".")[0]!,
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })) as never,
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  let program: SparkProgram;
  try {
    program = compiler.compile({ textDocument: { uri: MAIN } }).program;
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
  const documents = new SparkdownDocumentRegistry([]);
  for (const [uri, text] of Object.entries(texts)) {
    documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
  }
  const workspace = Object.create(
    SparkdownLanguageServerWorkspace.prototype,
  ) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _entryPrograms: new Map([[MAIN, program]]),
    _programStates: new Map([[MAIN, { program }]]),
    _watchedFiles: new Map([MAIN, DEFS].map((uri) => [uri, {}])),
  });
  return { program, workspace };
};

const errorsOf = (program: SparkProgram, uri = MAIN) =>
  (program.diagnostics?.[uri] ?? [])
    .filter((d) => d.severity === 1)
    .map((d) => `${d.range.start.line + 1}: ${messageOf(d)}`);

const missingStart = (program: SparkProgram) => {
  const found = (program.diagnostics?.[MAIN] ?? []).filter((d) => d.code === "no-start-scene");
  expect(found).toHaveLength(1);
  return found[0]! as Diagnostic;
};

const requested = (
  workspace: SparkdownLanguageServerWorkspace,
  diagnostics: Diagnostic[],
  uri = MAIN,
): CodeAction[] =>
  workspace.codeActions({
    textDocument: { uri },
    range: diagnostics[0]!.range,
    context: { diagnostics },
  });

const offered = (main: string, defs?: string) => {
  const { program, workspace } = project(main, defs);
  return requested(workspace, [missingStart(program)]);
};

const applied = (main: string, defs?: string): string => {
  const actions = offered(main, defs);
  expect(actions.map(({ title, kind }) => ({ title, kind }))).toEqual([
    { title: "Add scene start", kind: "quickfix" },
  ]);
  const edits = actions[0]!.edit!.changes![MAIN]!;
  expect(edits).toHaveLength(1);
  return TextDocument.applyEdits(TextDocument.create(MAIN, "sparkdown", 1, main), edits);
};

const INTRO = ["scene intro", "  Hi.", "end", ""];

describe("the Add scene start quick fix", { timeout: 60000 }, () => {
  test.each<[what: string, main: string, fixed: string, errors: string[]]>([
    ["an empty script", "", lines("scene start", "  ", "end", ""), []],
    [
      "declarations alone",
      lines("store gold = 1", ""),
      lines("store gold = 1", "", "scene start", "  ", "end", ""),
      [],
    ],
    [
      "a last line with no line break of its own",
      "store gold = 1",
      lines("store gold = 1", "", "scene start", "  ", "end"),
      [],
    ],
    [
      "a script that ends in blank lines",
      lines("store gold = 1", "", "", ""),
      lines("store gold = 1", "", "", "scene start", "  ", "end", ""),
      [],
    ],
    [
      "a script that ends in a line of spaces",
      lines("store gold = 1", "  "),
      lines("store gold = 1", "  ", "scene start", "  ", "end"),
      [],
    ],
    [
      "nothing but blank lines",
      lines("", "", ""),
      lines("", "", "scene start", "  ", "end", ""),
      [],
    ],
    [
      "nothing but comments",
      lines("// My story", ""),
      lines("// My story", "", "scene start", "  ", "end", ""),
      [],
    ],
    [
      "a title page alone",
      lines("---", "title: My Story", "---", ""),
      lines("---", "title: My Story", "---", "", "scene start", "  ", "end", ""),
      [],
    ],
    [
      "story lines outside a scene",
      lines("Hello.", "BUNNY: Hi.", ""),
      lines("Hello.", "BUNNY: Hi.", "", "scene start", "  ", "end", ""),
      [`1: ${TOP_LEVEL_STATEMENT_MESSAGE}`, `2: ${TOP_LEVEL_STATEMENT_MESSAGE}`],
    ],
    [
      "declarations and a block of dialogue outside a scene",
      lines("store gold = 1", "BUNNY:", "  Hi.", ""),
      lines("store gold = 1", "BUNNY:", "  Hi.", "", "scene start", "  ", "end", ""),
      [`2: ${TOP_LEVEL_STATEMENT_MESSAGE}`],
    ],
    [
      "a first scene that takes no parameters",
      lines("store gold = 1", "", ...INTRO),
      lines("store gold = 1", "", "scene start", "  -> intro", "end", "", ...INTRO),
      [],
    ],
    [
      "a first scene with an empty parameter list",
      lines("scene intro()", "  Hi.", "end", ""),
      lines("scene start", "  -> intro", "end", "", "scene intro()", "  Hi.", "end", ""),
      [],
    ],
    [
      "a first scene that takes parameters",
      lines("scene intro(name)", "  Hi {name}.", "end", "", "scene outro", "  Bye.", "end", ""),
      lines(
        "scene start", "  ", "end", "",
        "scene intro(name)", "  Hi {name}.", "end", "", "scene outro", "  Bye.", "end", "",
      ),
      [],
    ],
    [
      "a first scene named Start",
      lines("scene Start", "  Hi.", "end", ""),
      lines("scene start", "  -> Start", "end", "", "scene Start", "  Hi.", "end", ""),
      [],
    ],
    [
      "comments directly on top of the first scene",
      lines("// About gold", "store gold = 1", "", "// About intro", "  /* and", "  more */", ...INTRO),
      lines(
        "// About gold", "store gold = 1", "",
        "scene start", "  -> intro", "end", "",
        "// About intro", "  /* and", "  more */", ...INTRO,
      ),
      [],
    ],
    [
      "a comment with a blank line between it and the first scene",
      lines("// About the story", "", ...INTRO),
      lines("// About the story", "", "scene start", "  -> intro", "end", "", ...INTRO),
      [],
    ],
    [
      "a declaration with a comment on its line, directly on top of the first scene",
      lines("store gold = 1 -- Coins", ...INTRO),
      lines("store gold = 1 -- Coins", "scene start", "  -> intro", "end", "", ...INTRO),
      [],
    ],
    [
      "story lines above the first scene",
      lines("Hello.", "", ...INTRO),
      lines("Hello.", "", "scene start", "  -> intro", "end", "", ...INTRO),
      [`1: ${TOP_LEVEL_STATEMENT_MESSAGE}`],
    ],
    [
      "four spaces of indent",
      lines("scene intro", "    Hi.", "end", ""),
      lines("scene start", "    -> intro", "end", "", "scene intro", "    Hi.", "end", ""),
      [],
    ],
    [
      "tab indents",
      lines("scene intro", "\tHi.", "end", ""),
      lines("scene start", "\t-> intro", "end", "", "scene intro", "\tHi.", "end", ""),
      [],
    ],
  ])("adds the scene to a script that holds %s", (_what, main, fixed, errors) => {
    expect(applied(main)).toBe(fixed);
    expect(errorsOf(project(fixed).program)).toEqual(errors);
  });

  test.each([
    [
      "a first scene",
      "store gold = 1\r\n// About intro\r\nscene intro\r\n  Hi.\r\nend\r\n",
      "store gold = 1\r\nscene start\r\n  -> intro\r\nend\r\n\r\n// About intro\r\nscene intro\r\n  Hi.\r\nend\r\n",
    ],
    ["no scene", "store gold = 1\r\n", "store gold = 1\r\n\r\nscene start\r\n  \r\nend\r\n"],
  ])("writes CRLF line endings in a document that holds them and %s", (_what, main, fixed) => {
    const { program } = project(main);
    const document = TextDocument.create(MAIN, "sparkdown", 1, main);
    const [action] = getCodeActions(
      document,
      [missingStart(program)],
      undefined,
      sharedSparkdownParser(MAIN).parse(main),
    );
    expect(TextDocument.applyEdits(document, action!.edit!.changes![MAIN]!)).toBe(fixed);
    expect(errorsOf(project(fixed).program)).toEqual([]);
  });

  test("writes a blank body where the first scene stands in another script", () => {
    const defs = lines(...INTRO);
    const fixed = applied(lines("store gold = 1", ""), defs);
    expect(fixed).toBe(lines("store gold = 1", "", "scene start", "  ", "end", ""));
    expect(errorsOf(project(fixed, defs).program)).toEqual([]);
  });

  test("adds the scene below a header that lacks the word `scene`", () => {
    const main = lines("start", "  Hi.", "end", "");
    const fixed = applied(main);
    expect(fixed).toBe(lines("start", "  Hi.", "end", "", "scene start", "  ", "end", ""));
    const { program } = project(fixed);
    expect((program.diagnostics?.[MAIN] ?? []).some((d) => d.code === "no-start-scene")).toBe(false);
  });

  test.each<[what: string, header: string]>([
    ["no name", "scene"],
    ["a colon before its name", "scene: start"],
    ["a name that is none", "scene 12ab"],
    ["a parameter list that never closes", "scene intro("],
  ])("writes a blank body above a first scene whose header has %s", (_what, header) => {
    const main = lines("store gold = 1", "", header, "  Hi.", "end", "");
    const fixed = applied(main);
    expect(fixed).toBe(
      lines("store gold = 1", "", "scene start", "  ", "end", "", header, "  Hi.", "end", ""),
    );
    const { program } = project(fixed);
    expect((program.diagnostics?.[MAIN] ?? []).some((d) => d.code === "no-start-scene")).toBe(false);
  });

  test.each<[what: string, main: string]>([
    ["a function", lines("function f()", "  return 1", "")],
    ["a function above the first scene", lines("function f()", "  return 1", ...INTRO)],
    ["a define", lines("define character.bunny {", '  name = "Bunny"', "")],
    ["a layout", lines("layout hud {", '  text "a"', "")],
    ["an if block", lines("if true then", "  Hello.", "")],
    ["a branch", lines("branch side", "  Hello.", "")],
    ["a table", lines("store t = {", "  1,", "")],
    ["a string", lines("store t = [[one", "two")],
    ["a block comment", lines("store gold = 1", "/* one", "two", "")],
    ["a comment in code", lines("store gold = 1 --[[ one", "two", "")],
    ["a title page", lines("---", "title: My Story", ...INTRO)],
  ])("is not offered where the scene would stand inside %s that never closes", (_what, main) => {
    expect(offered(main)).toEqual([]);
  });

  test("is not offered once the script holds a scene named start", () => {
    const { program } = project("");
    const { workspace } = project(lines("scene start", "  Hi.", "end", ""));
    expect(requested(workspace, [missingStart(program)])).toEqual([]);
  });

  test("is chosen by the diagnostic's code and not by its message", () => {
    const { program, workspace } = project("");
    const diagnostic = missingStart(program);
    expect(messageOf(diagnostic)).toBe(NO_START);
    const titles = (changed: Partial<Diagnostic>) =>
      requested(workspace, [{ ...diagnostic, ...changed }]).map(({ title }) => title);
    expect(titles({ message: "Something else." })).toEqual(["Add scene start"]);
    expect(titles({ code: "something-else" })).toEqual([]);
  });

  test("is carried in the diagnostic's data for a client that asks for no code actions", () => {
    const main = lines("store gold = 1", ...INTRO);
    const { program, workspace } = project(main);
    const published = () => workspace.getDiagnostics(program, MAIN).filter((d) => d.code === "no-start-scene");
    const at = main.indexOf("scene");
    expect(published().map(({ data }) => data)).toEqual([
      [
        {
          name: "Add scene start",
          done: "Added scene start.",
          changes: [{ from: at, to: at, insert: lines("scene start", "  -> intro", "end", "", "") }],
        },
      ],
    ]);
    expect(requested(workspace, [missingStart(program)])[0]!.data).toEqual({ done: "Added scene start." });
    Object.assign(workspace, { _clientCapabilities: { textDocument: { codeAction: {} } } });
    expect(published().map(({ data }) => data)).toEqual([undefined]);
  });

  test("leaves the tree of the script as it was", () => {
    const main = lines("store gold = 1", "", ...INTRO, "scene outro", "  Bye.", "end", "");
    const { program, workspace } = project(main);
    const first = requested(workspace, [missingStart(program)]);
    expect(requested(workspace, [missingStart(program)])).toEqual(first);
    const document = { uri: MAIN, version: 2 };
    const documents = (workspace as unknown as { _documents: SparkdownDocumentRegistry })._documents;
    documents.update({
      textDocument: document,
      contentChanges: [
        { range: { start: { line: 6, character: 0 }, end: { line: 6, character: 11 } }, text: "scene finale" },
      ],
    });
    const edited = main.replace("scene outro", "scene finale");
    expect(documents.get(MAIN)!.getText()).toBe(edited);
    const names: string[] = [];
    documents.tree(MAIN)!.iterate({
      enter: ({ name, from, to }) => {
        if (name === "SceneDeclarationName") names.push(edited.slice(from, to));
      },
    });
    expect(names).toEqual(["intro", "finale"]);
  });
});

describe("a story line outside a scene", { timeout: 60000 }, () => {
  const topLevel = (program: SparkProgram, uri: string) => {
    const found = (program.diagnostics?.[uri] ?? []).filter((d) => messageOf(d) === TOP_LEVEL_STATEMENT_MESSAGE);
    expect(found).toHaveLength(1);
    return found as Diagnostic[];
  };

  test("offers no quick fix in a main script with no start scene", () => {
    const { program, workspace } = project(lines("store gold = 1", "Hello.", ""));
    expect(requested(workspace, topLevel(program, MAIN))).toEqual([]);
  });

  test("offers no quick fix in another script", () => {
    const { program, workspace } = project("", lines("store silver = 1", "Stray.", ""));
    expect(requested(workspace, topLevel(program, DEFS), DEFS)).toEqual([]);
  });
});
