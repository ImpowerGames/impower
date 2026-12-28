import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const main = "file:///project/main.sd";
const story = "file:///project/story.sd";
const range = (line: number) => ({
  start: { line, character: 0 },
  end: { line, character: 4 },
});
const compileWarning = {
  severity: 2,
  message: "Unused variable x",
  range: range(0),
};
const runtimeWarning = {
  severity: 2,
  message: "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.",
  range: range(3),
  source: "runtime",
};
const runtimeError = {
  severity: 1,
  message: "boom",
  range: range(5),
  source: "runtime",
};

function setup() {
  const requests = new Map<string, (params: any) => any>();
  const notifications = new Map<string, (params: any) => any>();
  const workspace = Object.create(
    SparkdownLanguageServerWorkspace.prototype,
  ) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.svg$/,
    _documentVersions: new Map([
      [main, 1],
      [story, 1],
    ]),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map([
      [main, {}],
      [story, {}],
    ]),
    _programStates: new Map(),
    _fileChanges: 0,
    _entryPrograms: new Map(),
    _connection: new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "onRequest"
            ? (method: string, handler: (params: any) => any) => {
                requests.set(method, handler);
                return { dispose() {} };
              }
            : key === "onNotification"
              ? (method: string, handler: (params: any) => any) => {
                  notifications.set(method, handler);
                  return { dispose() {} };
                }
              : () => ({ dispose() {} }),
      },
    ),
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  workspace.listen();
  const compiled = (program: any) => {
    (workspace as any)._programStates.set(main, { program });
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
  };
  const report = (params: any) =>
    notifications.get("sparkdown/runtimeDiagnostics")!(params);
  const published = (uri: string) =>
    vi
      .mocked(workspace.sendNotification)
      .mock.calls.filter(([method]) => method === "textDocument/publishDiagnostics")
      .map(([, params]) => params as any)
      .filter((p) => p.uri === uri)
      .map((p) => p.diagnostics);
  return { workspace, requests, compiled, report, published };
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runtime diagnostics", () => {
  it("are published beside the compile's, and cleared two seconds after the compile of an edit that no run follows", () => {
    const { workspace, compiled, report, published } = setup();
    compiled({
      uri: main,
      scripts: { [main]: 1, [story]: 1 },
      diagnostics: { [main]: [compileWarning] },
    });
    report({
      program: { uri: main, scripts: { [main]: 1, [story]: 1 } },
      diagnostics: { [main]: [runtimeWarning], [story]: [runtimeError] },
    });
    expect(published(main).at(-1)).toEqual([compileWarning, runtimeWarning]);
    expect(published(story).at(-1)).toEqual([runtimeError]);

    (workspace as any)._documentVersions.set(story, 2);
    compiled({
      uri: main,
      scripts: { [main]: 1, [story]: 2 },
      diagnostics: { [main]: [compileWarning] },
    });
    vi.advanceTimersByTime(1999);
    expect(published(main).at(-1)).toEqual([compileWarning, runtimeWarning]);
    expect(published(story).at(-1)).toEqual([runtimeError]);
    vi.advanceTimersByTime(1);
    expect(published(main).at(-1)).toEqual([compileWarning]);
    expect(published(story).at(-1)).toEqual([]);
  });

  it("are cleared two seconds after the first compile that no run follows, however many edits come after it", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    report({ program: { uri: main, scripts: { [main]: 1 } }, diagnostics: { [main]: [runtimeWarning] } });
    for (const version of [2, 3, 4]) {
      compiled({ uri: main, scripts: { [main]: version }, diagnostics: {} });
      vi.advanceTimersByTime(600);
      expect(published(main).at(-1)).toEqual([runtimeWarning]);
    }
    vi.advanceTimersByTime(200);
    expect(published(main).at(-1)).toEqual([]);
    compiled({ uri: main, scripts: { [main]: 5 }, diagnostics: {} });
    expect(published(main).at(-1)).toEqual([]);
  });

  it("stay when the run of an edit reports them again after its compile", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    for (const version of [1, 2, 3]) {
      report({ program: { uri: main, scripts: { [main]: version } }, diagnostics: { [main]: [runtimeWarning] } });
      vi.advanceTimersByTime(1500);
      compiled({ uri: main, scripts: { [main]: version + 1 }, diagnostics: {} });
      vi.advanceTimersByTime(1500);
      expect(published(main).at(-1)).toEqual([runtimeWarning]);
    }
    report({ program: { uri: main, scripts: { [main]: 4 } }, diagnostics: { [main]: [runtimeWarning] } });
    vi.advanceTimersByTime(10_000);
    expect(published(main).at(-1)).toEqual([runtimeWarning]);
  });

  it("from the last run stay in place of a newer run's until the compile of its edit", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    report({ program: { uri: main, scripts: { [main]: 1 } }, diagnostics: { [main]: [runtimeWarning] } });
    report({ program: { uri: main, scripts: { [main]: 2 } }, diagnostics: { [main]: [runtimeError] } });
    expect(published(main).at(-1)).toEqual([runtimeWarning]);
    compiled({ uri: main, scripts: { [main]: 2 }, diagnostics: {} });
    expect(published(main).at(-1)).toEqual([runtimeError]);
  });

  it("from a run of a newer edit wait for the compile of that edit", () => {
    const { workspace, compiled, report, published } = setup();
    compiled({
      uri: main,
      scripts: { [main]: 1 },
      diagnostics: { [main]: [compileWarning] },
    });
    report({
      program: { uri: main, scripts: { [main]: 2 } },
      diagnostics: { [main]: [runtimeWarning] },
    });
    expect(published(main).at(-1)).toEqual([compileWarning]);
    (workspace as any)._documentVersions.set(main, 2);
    compiled({
      uri: main,
      scripts: { [main]: 2 },
      diagnostics: { [main]: [compileWarning] },
    });
    expect(published(main).at(-1)).toEqual([compileWarning, runtimeWarning]);
  });

  it("replace the last run's", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    const program = { uri: main, scripts: { [main]: 1 } };
    report({ program, diagnostics: { [main]: [runtimeError] } });
    report({ program, diagnostics: { [main]: [runtimeWarning] } });
    expect(published(main).at(-1)).toEqual([runtimeWarning]);
    report({ program, diagnostics: {} });
    expect(published(main).at(-1)).toEqual([]);
  });

  it("keep one diagnostic for a warning repeated at the same place", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    report({
      program: { uri: main, scripts: { [main]: 1 } },
      diagnostics: { [main]: [runtimeWarning, { ...runtimeWarning }, runtimeError] },
    });
    expect(published(main).at(-1)).toEqual([runtimeWarning, runtimeError]);
  });

  it("of a script main does not import are published against that script's own program", () => {
    const { workspace, compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1 }, diagnostics: {} });
    const standalone = { uri: story, scripts: { [story]: 1 }, diagnostics: {} };
    (workspace as any)._programStates.set(story, { program: standalone });
    workspace.onCompiledTextDocument({ textDocument: { uri: story }, program: standalone });
    report({
      program: { uri: story, scripts: { [story]: 1 } },
      diagnostics: { [story]: [runtimeWarning] },
    });
    expect(published(story).at(-1)).toEqual([runtimeWarning]);
  });

  it("of a document two entry scripts import are published against the new run's entry", () => {
    const { workspace, compiled, report, published } = setup();
    const other = "file:///project/other.sd";
    compiled({ uri: main, scripts: { [main]: 1, [story]: 1 }, diagnostics: {} });
    const second = { uri: other, scripts: { [other]: 1, [story]: 1 }, diagnostics: {} };
    (workspace as any)._programStates.set(other, { program: second });
    workspace.onCompiledTextDocument({ textDocument: { uri: other }, program: second });
    report({
      program: { uri: main, scripts: { [main]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeWarning] },
    });
    expect(published(story).at(-1)).toEqual([runtimeWarning]);
    report({
      program: { uri: other, scripts: { [other]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeError] },
    });
    expect(published(story).at(-1)).toEqual([runtimeError]);
  });

  it("of a run whose entry has not compiled here yet replace the last run's at once", () => {
    const { compiled, report, published } = setup();
    const other = "file:///project/other.sd";
    compiled({ uri: main, scripts: { [main]: 1, [story]: 1 }, diagnostics: {} });
    report({
      program: { uri: main, scripts: { [main]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeWarning] },
    });
    expect(published(story).at(-1)).toEqual([runtimeWarning]);
    report({
      program: { uri: other, scripts: { [other]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeError] },
    });
    expect(published(story).at(-1)).toEqual([]);
  });

  it("stay when another entry script compiles", () => {
    const { workspace, compiled, report, published } = setup();
    const other = "file:///project/other.sd";
    compiled({ uri: main, scripts: { [main]: 1, [story]: 1 }, diagnostics: {} });
    report({
      program: { uri: main, scripts: { [main]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeWarning] },
    });
    const standalone = { uri: other, scripts: { [other]: 1 }, diagnostics: {} };
    (workspace as any)._programStates.set(other, { program: standalone });
    workspace.onCompiledTextDocument({ textDocument: { uri: other }, program: standalone });
    expect(published(story).at(-1)).toEqual([runtimeWarning]);
  });

  it("stay when an entry that includes the run's entry compiles", () => {
    const { workspace, compiled, report, published } = setup();
    const nested = "file:///project/sub/main.sd";
    compiled({ uri: main, scripts: { [main]: 1, [story]: 1 }, diagnostics: {} });
    report({
      program: { uri: main, scripts: { [main]: 1, [story]: 1 } },
      diagnostics: { [story]: [runtimeWarning] },
    });
    const program = {
      uri: nested,
      scripts: { [nested]: 1, [main]: 1, [story]: 1 },
      diagnostics: {},
    };
    for (const uri of [nested, main, story]) {
      (workspace as any)._programStates.set(uri, { program });
    }
    workspace.onCompiledTextDocument({ textDocument: { uri: nested }, program });
    expect(published(story).at(-1)).toEqual([runtimeWarning]);
  });

  it("are not shown against a program with other scripts", () => {
    const { compiled, report, published } = setup();
    compiled({ uri: main, scripts: { [main]: 1, [story]: 1 }, diagnostics: {} });
    report({
      program: { uri: main, scripts: { [main]: 1 } },
      diagnostics: { [main]: [runtimeWarning] },
    });
    expect(published(main).at(-1)).toEqual([]);
  });

  it("are cleared by the compile that follows a change to a project file", () => {
    const { workspace, compiled, report, published } = setup();
    const program = { uri: main, scripts: { [main]: 1 }, diagnostics: {} };
    compiled(program);
    report({
      program: { uri: main, scripts: { [main]: 1 } },
      diagnostics: { [main]: [runtimeWarning] },
    });
    expect(published(main).at(-1)).toEqual([runtimeWarning]);
    workspace.onChangedFile({ uri: "file:///project/hero.svg", name: "hero", ext: "svg", type: "image" });
    compiled({ ...program });
    expect(published(main).at(-1)).toEqual([]);
    report({
      program: { uri: main, scripts: { [main]: 1 } },
      diagnostics: { [main]: [runtimeWarning] },
    });
    expect(published(main).at(-1)).toEqual([runtimeWarning]);
  });

  it("are included when the client pulls a document's diagnostics", async () => {
    const { workspace, requests, compiled, report } = setup();
    const program = {
      uri: main,
      scripts: { [main]: 1 },
      diagnostics: { [main]: [compileWarning] },
    };
    compiled(program);
    report({
      program: { uri: main, scripts: { [main]: 1 } },
      diagnostics: { [main]: [runtimeWarning] },
    });
    (workspace as any)._documents.add({
      textDocument: { uri: main, languageId: "sparkdown", version: 1, text: "" },
    });
    vi.spyOn(workspace, "compile").mockResolvedValue(program as any);
    const pulled = await requests.get("textDocument/diagnostic")!({
      textDocument: { uri: main },
    });
    expect(pulled.items).toEqual([compileWarning, runtimeWarning]);
  });
});
