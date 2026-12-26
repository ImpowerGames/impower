import { describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { CompileProgramMessage, type CompileProgramResult } from "@impower/sparkdown/src/compiler/messages";
import type { File, SparkDiagnostic, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { CheckedTypesMessage } from "@impower/sparkdown/src/typecheck/typecheckMessages";
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const MAIN = "file://overtaken/main.sd";
const UTIL = "file://overtaken/util.luau";

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const makeFile = (uri: string): File =>
  ({
    uri,
    name: "main",
    type: "script",
    ext: "sd",
    languageId: "sparkdown",
    text: "A line.\n",
    version: 1,
  }) as File;

class HeldCompilerConnection {
  listeners = new Set<(event: { data: unknown }) => void>();
  compiles: {
    uri: string;
    resolve: (result: CompileProgramResult) => void;
    reject: (error: Error) => void;
  }[] = [];
  sendRequest(type: { method: string }, params: { textDocument: { uri: string } }) {
    if (type.method !== CompileProgramMessage.method) return Promise.resolve({});
    return new Promise<CompileProgramResult>((resolve, reject) => {
      this.compiles.push({ uri: params.textDocument.uri, resolve, reject });
    });
  }
  addEventListener(_event: string, listener: (event: { data: unknown }) => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_event: string, listener: (event: { data: unknown }) => void) {
    this.listeners.delete(listener);
  }
  emitCheckedTypes(program: string, typeCheck: number, diagnostics: Record<string, SparkDiagnostic[]>) {
    const message = {
      jsonrpc: "2.0",
      method: CheckedTypesMessage.method,
      params: { program, typeCheck, diagnostics },
    };
    for (const listener of this.listeners) {
      listener({ data: message });
    }
  }
  close() {}
}

class HeldLanguageServerWorkspace extends SparkdownLanguageServerWorkspace {
  declare held: HeldCompilerConnection;
  published: { uri: string; diagnostics: SparkDiagnostic[] }[] = [];

  constructor() {
    super(
      {
        sendNotification: async (method: string, params: any) => {
          if (method === "textDocument/publishDiagnostics") {
            this.published.push({ uri: params.uri, diagnostics: params.diagnostics });
          }
        },
        sendRequest: async () => undefined,
      } as never,
    );
    this._compilerConfigured = true;
    this._projectLoaded = true;
    this._compilerConfig = { files: [] } as never;
    this._scriptFilePattern = /\.sd$/;
    this._watchedFiles.set(MAIN, makeFile(MAIN));
  }

  protected override startCompilerWorker() {
    this.held = new HeldCompilerConnection();
    this._compilerChannelConnection = this.held as never;
    this._compilerWorker = { terminate() {} } as never;
    this._initializedCompiler = true;
  }

  override debouncedCompile = (async () => undefined) as never;
}

const makeResult = (version: number, typeCheck: number): CompileProgramResult => ({
  textDocument: { uri: MAIN, version },
  typeCheck,
  program: {
    summary: true,
    uri: MAIN,
    scripts: { [MAIN]: version },
    diagnostics: { [MAIN]: [] },
  } as unknown as SparkProgram,
});

describe("type warnings when a compile is overtaken", () => {
  it("still reach the newer program after the older compile answers late", async () => {
    const workspace = new HeldLanguageServerWorkspace();
    await workspace.openTextDocument({
      textDocument: { uri: MAIN, version: 1, languageId: "sparkdown", text: "A line.\n" },
    });

    const older = workspace.compile(MAIN, true);
    await settle();
    await workspace.changeTextDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ text: "Edited.\n" }],
    });
    const newer = workspace.compile(MAIN, true);
    await settle();

    expect(workspace.held.compiles).toHaveLength(2);

    workspace.held.compiles[1]!.resolve(makeResult(2, 200));
    const newerProgram = await newer;
    expect(newerProgram).toBeDefined();

    workspace.held.compiles[0]!.resolve(makeResult(1, 100));
    expect(await older).toBeUndefined();

    const typeWarning: SparkDiagnostic = {
      severity: 2,
      code: "TypeMismatch",
      source: "sparkdown-luau",
      message: "type mismatch on v2",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
    };
    workspace.held.emitCheckedTypes(MAIN, 200, { [MAIN]: [typeWarning] });
    await settle();

    const latestForMain = workspace.published.filter((p) => p.uri === MAIN).at(-1);
    expect(latestForMain?.diagnostics.map((d) => d.message)).toContain("type mismatch on v2");
  });
});

describe("keystroke compiles of a Luau file", () => {
  it("go on when its story already read the file and was typed in since", async () => {
    vi.useFakeTimers();
    try {
      const workspace = new HeldLanguageServerWorkspace();
      const answer = async (index: number, main: number, util: number) => {
        const result = makeResult(main, index);
        result.program.scripts = { [MAIN]: main, [UTIL]: util };
        workspace.held.compiles[index]!.resolve(result);
        await vi.advanceTimersByTimeAsync(0);
      };
      const edit = (uri: string) =>
        workspace.changeTextDocument({
          textDocument: { uri, version: 2 },
          contentChanges: [{ text: "-- edited" }],
        });
      await workspace.openTextDocument({
        textDocument: { uri: MAIN, version: 1, languageId: "sparkdown", text: "A line." },
      });
      await workspace.openTextDocument({
        textDocument: { uri: UTIL, version: 1, languageId: "luau", text: "return {}" },
      });
      void workspace.compile(MAIN, true);
      await vi.advanceTimersByTimeAsync(0);
      await answer(0, 1, 1);
      await edit(UTIL);
      void workspace.compile(MAIN, true);
      await vi.advanceTimersByTimeAsync(0);
      await edit(MAIN);
      await answer(1, 1, 2);
      await vi.advanceTimersByTimeAsync(400);
      const stories = workspace.held.compiles.filter(({ uri }) => uri === MAIN);
      expect(stories).toHaveLength(3);
      stories[2]!.resolve({
        ...makeResult(2, 2),
        program: { ...makeResult(2, 2).program, scripts: { [MAIN]: 2, [UTIL]: 2 } },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(workspace.program(MAIN)?.scripts).toEqual({ [MAIN]: 2, [UTIL]: 2 });
    } finally {
      vi.useRealTimers();
    }
  });
});
