import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkDiagnostic, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions, type DiagnosticEditAction } from "../../src/utils/providers/getCodeActions";

vi.setConfig({ testTimeout: 600_000 });

const MAIN = "file:///proj/main.sd";

const script = (...lines: string[]) => [...lines, ""].join("\n");

const scene = (line: string) => script("store gold = 0", "", "scene start", `  ${line}`, "  Hello.", "end", "", "scene Chapter2", "  Bye.", "end");

const inFunction = (line: string) => script("store gold = 0", "", "function f()", `  ${line}`, "end", "", "scene start", "  Hello.", "end");

const topLine = (line: string) => script(line, "scene start", "  Hello.", "end");

const FIXES = [
  ["stray-include", script("include chapter.sd", "scene start", "  Hello.", "end"), /^Delete\b/, script("scene start", "  Hello.", "end")],
  ["store-inside-flow", scene("store gold = 1"), "Change to an assignment", scene("& gold = 1")],
  ["store-inside-function", inFunction("store gold = 1"), "Change to an assignment", inFunction("gold = 1")],
  ["transition-in-with-clause", scene("[[show portrait hero with fade]]"), "Write `using fade`", scene("[[show portrait hero using fade]]")],
  ["animation-in-using-clause", scene("[[show portrait hero using shake]]"), "Write `with shake`", scene("[[show portrait hero with shake]]")],
  ["using-line", scene("[[load Chapter2 with fade]]"), "Write `using fade`", scene("[[load Chapter2 using fade]]")],
  ["unquoted-run-path", topLine("run lib/helpers"), /^Quote\b/, topLine('run "lib/helpers"')],
  ["unclosed-run-quote", topLine("run 'lib/helpers"), /^Close\b/, topLine("run 'lib/helpers'")],
] as const;

const WORDINGS: readonly [string, (message: SparkDiagnostic["message"]) => SparkDiagnostic["message"]][] = [
  ["as written", (message) => message],
  ["reworded as Markdown", () => ({ kind: "markdown", value: "Other words about `this`." })],
  ["reworded as plain text", () => "Other words."],
];

const compile = (text: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  const file = (uri: string, ext: string, languageId: string, source: string) => ({
    uri,
    type: "script",
    name: uri.split("/").at(-1)!.split(".")[0]!,
    ext,
    text: source,
    version: 1,
    languageId,
  });
  compiler.configure({
    files: [file(MAIN, "sd", "sparkdown", text), file("file:///proj/lib/helpers.sdm", "sdm", "luau", "local a = 1")] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const workspaceFor = (text: string, textDocument: object) => {
  const documents = new SparkdownDocumentRegistry([]);
  documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _watchedFiles: new Map(),
    _programStates: new Map(),
    _clientCapabilities: { textDocument },
  });
  return workspace;
};

const publishedFix = (text: string, code: string, reword: (typeof WORDINGS)[number][1], textDocument: object) => {
  const program = compile(text);
  const errors = program.diagnostics?.[MAIN] ?? [];
  expect(errors.map((d) => d.code)).toContain(code);
  program.diagnostics = { [MAIN]: errors.map((d) => ({ ...d, message: reword(d.message) })) };
  const workspace = workspaceFor(text, textDocument);
  const diagnostic = JSON.parse(JSON.stringify(workspace.getDiagnostics(program, MAIN).find((d) => d.code === code)));
  return { workspace, diagnostic };
};

beforeEach(() => {
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe.each(WORDINGS)("a quick fix is chosen by its diagnostic's code, with the message %s (I-3071)", (_, reword) => {
  describe.each(FIXES)("%s", (code, text, title, fixed) => {
    test.each([true, false])("is offered to a client that asks for code actions (Markdown messages: %s)", (markupMessageSupport) => {
      const { workspace, diagnostic } = publishedFix(text, code, reword, { codeAction: {}, diagnostic: { markupMessageSupport } });
      const actions = workspace.codeActions({ textDocument: { uri: MAIN }, range: diagnostic.range, context: { diagnostics: [diagnostic] } });
      expect(actions.map((action) => action.title)).toEqual([expect.stringMatching(title)]);
      expect(actions[0]!.diagnostics).toEqual([diagnostic]);
      expect(TextDocument.applyEdits(TextDocument.create(MAIN, "sparkdown", 1, text), actions[0]!.edit!.changes![MAIN]!)).toBe(fixed);
    });

    test.each([true, false])("travels in the diagnostic to a client that asks for none (Markdown messages: %s)", (markupMessageSupport) => {
      const { diagnostic } = publishedFix(text, code, reword, { diagnostic: { markupMessageSupport } });
      const actions = (diagnostic.data ?? []) as DiagnosticEditAction[];
      expect(actions.map((action) => action.name)).toEqual([expect.stringMatching(title)]);
      const [change, ...others] = actions[0]!.changes;
      expect(others).toEqual([]);
      expect(text.slice(0, change!.from) + change!.insert + text.slice(change!.to)).toBe(fixed);
    });
  });
});

describe("a fix that reads its diagnostic's values checks them against the script (I-3071)", () => {
  test.each([
    ["transition-in-with-clause", scene("[[show portrait hero with fade]]"), scene("[[show portrait hero with melt]]")],
    ["using-line", scene("[[load Chapter2 with fade]]"), scene("[[load Chapter2 with melt]]")],
    ["unquoted-run-path", topLine("run lib/helpers"), topLine("run lib/renamed")],
    ["unclosed-run-quote", topLine("run 'lib/helpers"), topLine("run 'lib/renamed")],
  ])("%s offers nothing once the text it names has changed", (code, text, edited) => {
    const { diagnostic } = publishedFix(text, code, (message) => message, { codeAction: {} });
    const actions = workspaceFor(edited, { codeAction: {} }).codeActions({
      textDocument: { uri: MAIN },
      range: diagnostic.range,
      context: { diagnostics: [diagnostic] },
    });
    expect(actions).toEqual([]);
  });
});

describe("a fix that reads its diagnostic's values offers nothing without them (I-3071)", () => {
  const text = "[[show portrait hero with values]]";
  const from = text.indexOf("values");
  const titlesFor = (data: unknown) =>
    getCodeActions(TextDocument.create(MAIN, "sparkdown", 1, text), [
      {
        code: "transition-in-with-clause",
        message: "Any words.",
        range: { start: { line: 0, character: from }, end: { line: 0, character: from + "values".length } },
        data,
      },
    ]).map((action) => action.title);

  test("a transition named `values` gets its fix from the values", () => {
    expect(titlesFor({ values: { name: "values", word: "using" } })).toEqual(["Write `using values`"]);
  });

  test.each([
    ["the list of actions that replaces the values for a client that asks for none", [{ name: "Write `using values`", done: "", changes: [] }]],
    ["values with no word to write", { values: { name: "values" } }],
    ["no data", undefined],
    ["null", null],
  ])("%s", (_, data) => {
    expect(titlesFor(data)).toEqual([]);
  });
});
