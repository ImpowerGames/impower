import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { TextDocument } from "vscode-languageserver-textdocument";
import { afterEach, describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const MAIN = "file:///proj/main.sd";
const DRAFT = "file:///proj/.drafts/draft.sd";
const NEWLINE = String.fromCharCode(10);
const scene = (line: string) => ["scene start", `  ${line}`, "  Hello.", "end", ""].join(NEWLINE);

function setup(files: { uri: string; text: string }[], markupMessageSupport: boolean, codeAction: object | null = {}) {
  const scripts = files.map((file) => ({
    ...file,
    type: "script",
    name: file.uri.split("/").at(-1)!.split(".")[0]!,
    ext: "sd",
    version: 1,
    languageId: "sparkdown",
  }));
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: scripts } as never);
  const documents = new SparkdownDocumentRegistry([]);
  for (const file of scripts) documents.add({ textDocument: file });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _documentVersions: new Map(scripts.map((file) => [file.uri, 1])),
    _watchedFiles: new Map(scripts.map((file) => [file.uri, {}])),
    _programStates: new Map(),
    _entryPrograms: new Map(),
    _lastPublishedDiagnostics: new Map(),
    _onNextCompiled: new Map(),
    _pendingChangeCompileUris: new Set(),
    _compilesInFlight: 0,
    _compilesStarted: new Set(),
    _compileSettledWaiters: [],
    _openDocuments: new Set(),
    _scriptFilePattern: /[.]sd$/,
    _clientCapabilities: { textDocument: { ...(codeAction ? { codeAction } : {}), diagnostic: { markupMessageSupport } } },
    _lastFormattedText: new Map(),
    _fileChanges: 0,
    _filesRevision: 0,
    _compiledFilesRevisions: new Map(),
    compileDocument: async (uri: string) => {
      (workspace as unknown as { _compiledFilesRevisions: Map<string, number> })._compiledFilesRevisions.set(uri, 0);
      return compiler.compile({ textDocument: { uri } });
    },
    attachLazyImageData: () => {},
    morphRefs: () => [],
    bakeProgramMorphs: () => {},
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  return workspace;
}

afterEach(() => vi.restoreAllMocks());

type Published = ReturnType<SparkdownLanguageServerWorkspace["getDiagnostics"]>;

const publish = (workspace: SparkdownLanguageServerWorkspace, uri: string, program: SparkProgram, owner: string): Published => {
  const diagnostics = workspace.getDiagnostics(program, uri);
  (workspace as unknown as { publishDiagnostics: (...args: unknown[]) => void }).publishDiagnostics(uri, diagnostics, owner, program);
  return diagnostics;
};

const quiet = () => {
  for (const spy of [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")]) {
    spy.mockImplementation(() => {});
  }
};

const errorRequest = (uri: string, published: Published) => {
  const sent = JSON.parse(JSON.stringify(published.filter((d) => d.range.start.line === 1 && d.severity === 1)));
  return { textDocument: { uri }, range: sent[0].range, context: { diagnostics: sent } };
};

const requested = async (uri: string, line: string, markupMessageSupport: boolean) => {
  quiet();
  const text = scene(line);
  const files = uri === MAIN ? [{ uri: MAIN, text }] : [{ uri: MAIN, text: scene("Hi.") }, { uri, text }];
  const workspace = setup(files, markupMessageSupport);
  const program = await workspace.compile(uri, false);
  const request = errorRequest(uri, publish(workspace, uri, program!, program!.uri ?? uri));
  const sent = request.context.diagnostics;
  const actions = workspace.codeActions(request);
  const document = TextDocument.create(uri, "sparkdown", 1, text);
  return {
    workspace,
    request,
    sent,
    actions,
    titles: actions.map((action) => action.title),
    fixed: actions[0] ? TextDocument.applyEdits(document, actions[0].edit!.changes![uri]!) : text,
  };
};

describe("a client that shows diagnostics as plain text gets the quick fixes matched by message (I-2887)", () => {
  test.each([true, false])("a transition after `with` is fixed to `using` (markdown messages: %s)", async (markdown) => {
    const result = await requested(MAIN, "[[show portrait hero with fade over 2s with shake]]", markdown);
    expect(result.titles).toEqual(["Write `using fade`"]);
    expect(result.fixed).toBe(scene("[[show portrait hero using fade over 2s with shake]]"));
  });

  test("the plain-text client is sent plain messages, and the action names the diagnostic it was sent", async () => {
    const result = await requested(MAIN, "[[show portrait hero with fade]]", false);
    expect(result.sent.map((d: { message: unknown }) => d.message)).toEqual(["'fade' is a transition: write 'using fade'"]);
    expect(result.actions[0]!.diagnostics).toEqual(result.sent);
  });

  test("an animation after `using` is fixed to `with` on a plain-text client", async () => {
    const result = await requested(MAIN, "[[show portrait hero using shake]]", false);
    expect(result.titles).toEqual(["Write `with shake`"]);
    expect(result.fixed).toBe(scene("[[show portrait hero with shake]]"));
  });

  test("a hidden draft compiled apart from `main.sd` gets the fix on a plain-text client", async () => {
    const result = await requested(DRAFT, "[[show portrait hero with fade]]", false);
    expect(result.titles).toEqual(["Write `using fade`"]);
    expect(result.fixed).toBe(scene("[[show portrait hero using fade]]"));
  });

  test("reading a draft's diagnostics leaves the fix for the diagnostic the client was sent", async () => {
    const result = await requested(DRAFT, "[[show portrait hero with fade]]", false);
    (result.workspace as unknown as { getFileDiagnostics: (uri: string) => unknown }).getFileDiagnostics(DRAFT);
    expect(result.workspace.codeActions(result.request).map((action) => action.title)).toEqual(["Write `using fade`"]);
  });

  test("a client that pulls diagnostics gets the fix for what the pull returned", async () => {
    quiet();
    const text = scene("[[show portrait hero with fade]]");
    const workspace = setup([{ uri: MAIN, text }], false);
    const report = (await workspace.pullDocumentDiagnostics({ textDocument: { uri: MAIN } })) as { items: Published };
    const request = errorRequest(MAIN, report.items);
    expect(workspace.codeActions(request).map((action) => action.title)).toEqual(["Write `using fade`"]);
  });

  test("a pulled diagnostic keeps its fix after another program's view of the file is published", async () => {
    quiet();
    const workspace = setup([{ uri: MAIN, text: scene("Hi.") }, { uri: DRAFT, text: scene("[[show portrait hero with fade]]") }], false);
    const report = (await workspace.pullDocumentDiagnostics({ textDocument: { uri: DRAFT } })) as { items: Published };
    const request = errorRequest(DRAFT, report.items);
    const main = await workspace.compile(MAIN, false);
    publish(workspace, DRAFT, main!, MAIN);
    expect(workspace.codeActions(request).map((action) => action.title)).toEqual(["Write `using fade`"]);
  });

  test("deleting the script that published another view of a pulled draft keeps the draft's fix", async () => {
    quiet();
    const workspace = setup([{ uri: MAIN, text: scene("Hi.") }, { uri: DRAFT, text: scene("[[show portrait hero with fade]]") }], false);
    const report = (await workspace.pullDocumentDiagnostics({ textDocument: { uri: DRAFT } })) as { items: Published };
    const request = errorRequest(DRAFT, report.items);
    const main = await workspace.compile(MAIN, false);
    publish(workspace, DRAFT, main!, MAIN);
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    expect(workspace.codeActions(request).map((action) => action.title)).toEqual(["Write `using fade`"]);
  });

  test("a plain-text client that asks for no code actions gets the fix carried in the diagnostic", async () => {
    quiet();
    const workspace = setup([{ uri: MAIN, text: scene("[[show portrait hero with fade]]") }], false, null);
    const program = await workspace.compile(MAIN, false);
    const error = workspace.getDiagnostics(program!, MAIN).find((d) => d.range.start.line === 1 && d.severity === 1);
    expect(error?.message).toBe("'fade' is a transition: write 'using fade'");
    expect(((error as { data?: { name: string }[] })?.data ?? []).map((action) => action.name)).toEqual(["Write `using fade`"]);
  });

  test("deleting a main script drops the record of the scripts it included, so no stale fix is offered", async () => {
    quiet();
    const CHAPTER = "file:///proj/chapter.sd";
    const workspace = setup(
      [
        { uri: MAIN, text: ["include chapter.sd", ""].join(NEWLINE) },
        { uri: CHAPTER, text: scene("[[show portrait hero with fade]]") },
      ],
      false,
    );
    const program = await workspace.compile(MAIN, false);
    const request = errorRequest(CHAPTER, publish(workspace, CHAPTER, program!, MAIN));
    expect(workspace.codeActions(request).map((action) => action.title)).toEqual(["Write `using fade`"]);
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    expect(workspace.codeActions(request).map((action) => action.title)).toEqual([]);
  });
});
