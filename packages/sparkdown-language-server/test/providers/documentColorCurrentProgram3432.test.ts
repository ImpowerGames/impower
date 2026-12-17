import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));

vi.setConfig({ testTimeout: 60_000 });

const server = vi.hoisted(() => ({
  workspace: null as unknown,
  handlers: {} as Record<string, (...args: unknown[]) => unknown>,
}));

vi.mock("vscode-languageserver/browser", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const recorder = (path: string): unknown =>
    new Proxy(() => {}, {
      get: (_target, key) => recorder(`${path}.${String(key)}`),
      apply: (_target, _self, args) => {
        if (typeof args[0] === "function") {
          server.handlers[path] = args[0] as (...a: unknown[]) => unknown;
        }
        return recorder(`${path}()`);
      },
    });
  return {
    ...actual,
    BrowserMessageReader: class {},
    BrowserMessageWriter: class {},
    createConnection: () => recorder("connection"),
  };
});

vi.mock("../../src/classes/SparkdownLanguageServerWorkspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/classes/SparkdownLanguageServerWorkspace")>();
  class ServedWorkspace extends actual.SparkdownLanguageServerWorkspace {
    constructor(...args: ConstructorParameters<typeof actual.SparkdownLanguageServerWorkspace>) {
      if (server.workspace) {
        return server.workspace as ServedWorkspace;
      }
      super(...args);
    }
  }
  return { ...actual, SparkdownLanguageServerWorkspace: ServedWorkspace };
});

import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const MAIN = "file:///proj/main.sd";
const NEWLINE = String.fromCharCode(10);
const sourceWith = (value: string) =>
  [
    "scene start",
    "  A coin.",
    "end",
    "",
    "define brick as color with",
    '  value = "#aa3322"',
    "end",
    "",
    "define bob as character with",
    `  color = ${value}`,
    "end",
    "",
  ].join(NEWLINE);

const compile = (text: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { schemas: { character: { $schema: { color: ["", { $type: "color" }] } } } },
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return compiler.compile({ textDocument: { uri: MAIN } } as never).program;
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

describe("the document colours answer from the program compiled for the current text", () => {
  test("a colour reference completed by the latest edit shows its swatch from the scheduled change compile while the last finished program predates it", async () => {
    const before = compile(sourceWith("color.bric"));
    const text = sourceWith("color.brick");
    const current = compile(text);
    const documents = new SparkdownDocumentRegistry(["colors"]);
    documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 2, text } });
    const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
    Object.assign(workspace, { _documents: documents, _programStates: new Map(), _documentVersions: new Map() });
    workspace.program = () => before;
    const asked: unknown[] = [];
    workspace.currentProgram = async (_uri, options) => {
      asked.push(options);
      return current;
    };
    workspace.listen = () => ({ dispose: () => {} });
    server.workspace = workspace;
    vi.stubGlobal("self", globalThis);
    await import("../../src/sparkdown-language-server");
    const onDocumentColor = server.handlers["connection.onDocumentColor"]!;
    const colors = (await onDocumentColor({ textDocument: { uri: MAIN } })) as {
      range: { start: { line: number; character: number }; end: { line: number; character: number } };
    }[];
    const lines = text.split(NEWLINE);
    const texts = colors.map(({ range }) => lines[range.start.line]!.slice(range.start.character, range.end.character));
    expect(texts).toContain("color.brick");
    expect(asked).toEqual([{ debounced: true }]);
  });
});
