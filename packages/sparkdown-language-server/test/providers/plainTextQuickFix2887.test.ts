import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { TextDocument } from "vscode-languageserver-textdocument";
import { afterEach, describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions } from "../../src/utils/providers/getCodeActions";

const MAIN = "file:///proj/main.sd";
const NEWLINE = String.fromCharCode(10);
const scene = (line: string) => ["scene start", `  ${line}`, "  Hello.", "end", ""].join(NEWLINE);

function setup(text: string, markupMessageSupport: boolean) {
  const files = [{ uri: MAIN, text, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown" }];
  const compiler = new SparkdownCompiler();
  compiler.configure({ files } as never);
  const documents = new SparkdownDocumentRegistry([]);
  for (const file of files) documents.add({ textDocument: file });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _documentVersions: new Map(files.map((file) => [file.uri, 1])),
    _watchedFiles: new Map(files.map((file) => [file.uri, {}])),
    _programStates: new Map(),
    _entryPrograms: new Map(),
    _lastPublishedDiagnostics: new Map(),
    _onNextCompiled: new Map(),
    _pendingChangeCompileUris: new Set(),
    _compilesInFlight: 0,
    _openDocuments: new Set(),
    _scriptFilePattern: /[.]sd$/,
    _clientCapabilities: { textDocument: { codeAction: {}, diagnostic: { markupMessageSupport } } },
    compileDocument: async (uri: string) => compiler.compile({ textDocument: { uri } }),
    attachLazyImageData: () => {},
    morphRefs: () => [],
    bakeProgramMorphs: () => {},
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  return workspace;
}

afterEach(() => vi.restoreAllMocks());

const quickFixed = async (line: string, markupMessageSupport: boolean) => {
  const quiet = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
  quiet.forEach((spy) => spy.mockImplementation(() => {}));
  const text = scene(line);
  const workspace = setup(text, markupMessageSupport);
  const program = await workspace.compile(MAIN, false);
  const published = workspace.getDiagnostics(program!, MAIN).filter((d) => d.range.start.line === 1 && d.severity === 1);
  const sent = JSON.parse(JSON.stringify(published));
  const document = TextDocument.create(MAIN, "sparkdown", 1, text);
  const actions = getCodeActions(document, workspace.writtenDiagnostics(MAIN, sent));
  return {
    unmapped: getCodeActions(document, sent).map((action) => action.title),
    messages: sent.map((d: { message: unknown }) => (typeof d.message === "string" ? d.message : (d.message as { value: string }).value)),
    titles: actions.map((action) => action.title),
    fixed: actions[0] ? TextDocument.applyEdits(document, actions[0].edit!.changes![MAIN]!) : text,
  };
};

describe("a client that shows diagnostics as plain text still gets the quick fixes matched by message (I-2887)", () => {
  test.each([true, false])("a transition after `with` is fixed to `using` (markdown messages: %s)", async (markdown) => {
    const result = await quickFixed("[[show portrait hero with fade over 2s with shake]]", markdown);
    expect(result.titles).toEqual(["Write `using fade`"]);
    expect(result.fixed).toBe(scene("[[show portrait hero using fade over 2s with shake]]"));
  });

  test("the plain-text client is sent the message without markdown, which alone matches no fix", async () => {
    const result = await quickFixed("[[show portrait hero with fade]]", false);
    expect(result.messages).toEqual(["'fade' is a transition: write 'using fade'"]);
    expect(result.unmapped).toEqual([]);
    expect(result.titles).toEqual(["Write `using fade`"]);
  });

  test("an animation after `using` is fixed to `with` on a plain-text client", async () => {
    const result = await quickFixed("[[show portrait hero using shake]]", false);
    expect(result.titles).toEqual(["Write `with shake`"]);
    expect(result.fixed).toBe(scene("[[show portrait hero with shake]]"));
  });
});
