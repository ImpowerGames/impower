import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { File } from "../../src/compiler/types/programTypes";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const MAIN = "file://proj/main.sd";
const CHILD = "file://proj/voices/child.sd";
const IMAGE = "file://proj/bell.png";

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

class TestWorkspace extends SparkdownWorkspace {
  requests: { method: string; params: any; resolve: (result: any) => void }[] = [];
  loads: { uri: string; resolve: (file: File) => void }[] = [];

  constructor() {
    super("");
    this._compilerConfigured = true;
    this._projectLoaded = true;
    this._scriptFilePattern = /\.sd$/;
    this._imageFilePattern = /\.png$/;
    this._compilerChannelConnection = {
      sendRequest: (type: { method: string }, params: unknown) =>
        new Promise((resolve) => this.requests.push({ method: type.method, params, resolve })),
    } as any;
  }

  protected override async connectToWorker() {}

  override loadFile(file: { uri: string }) {
    return new Promise<File>((resolve) => this.loads.push({ uri: file.uri, resolve }));
  }

  async compileFor(uri: string) {
    const compiling = this.compileDocument(uri);
    await settle();
    const request = this.requests.findLast((r) => r.method === "compiler/compile")!;
    request.resolve({ textDocument: { uri, version: 1 }, program: { uri, scripts: { [MAIN]: 1, [CHILD]: 1 }, summary: true } });
    return compiling;
  }

  async finishFileUpdates() {
    for (;;) {
      await settle();
      const load = this.loads.shift();
      if (load) {
        load.resolve({ uri: load.uri, type: "script", version: 2 } as File);
        continue;
      }
      const request = this.requests.find((r) => r.method !== "compiler/compile");
      if (!request) return;
      this.requests.splice(this.requests.indexOf(request), 1);
      request.resolve({});
    }
  }

  sendRequest(): any {
    throw new Error("not used");
  }
  async sendNotification() {}
  async getFileText() {
    return "";
  }
  async getFileSrc() {
    return "";
  }
  async getFileVersion() {
    return 0;
  }
  async getFileLanguageId() {
    return "sparkdown";
  }
}

const originalWorker = globalThis.Worker;

beforeEach(() => {
  globalThis.Worker = class {
    onerror: unknown;
    postMessage() {}
    addEventListener() {}
    removeEventListener() {}
    terminate() {}
  } as any;
});

afterEach(() => {
  globalThis.Worker = originalWorker;
});

describe("a script's source generation", () => {
  it("changes when the script is deleted, created or replaced while closed, and not when an open script's file changes", async () => {
    const workspace = new TestWorkspace();
    expect(workspace.sourceGeneration(CHILD)).toBe(0);
    void workspace.changeFile(CHILD);
    expect(workspace.sourceGeneration(CHILD)).toBe(1);
    void workspace.deleteFile(CHILD);
    void workspace.createFile(CHILD);
    expect(workspace.sourceGeneration(CHILD)).toBe(3);
    (Reflect.get(workspace, "_openDocuments") as Set<string>).add(MAIN);
    void workspace.changeFile(MAIN);
    void workspace.createFile(MAIN);
    expect(workspace.sourceGeneration(MAIN)).toBe(0);
    await workspace.closeTextDocument({ textDocument: { uri: MAIN } });
    expect(workspace.sourceGeneration(MAIN)).toBe(1);
    void workspace.createFile(IMAGE);
    void workspace.deleteFile(IMAGE);
    expect(Reflect.get(workspace, "_sourceGenerations").has(IMAGE)).toBe(false);
    await workspace.finishFileUpdates();
  });

  it("leaves an open script's version alone when the script's creation on disk is handled after it was opened", async () => {
    vi.stubGlobal("self", globalThis);
    vi.useFakeTimers();
    try {
      const workspace = new TestWorkspace();
      const creating = workspace.createFile(CHILD);
      await workspace.openTextDocument({ textDocument: { uri: CHILD, languageId: "sparkdown", version: 1, text: "" } });
      await workspace.finishFileUpdates();
      await creating;
      expect(workspace.textDocumentVersion(CHILD)).toBe(1);
      void workspace.createFile(MAIN);
      await workspace.finishFileUpdates();
      expect(workspace.textDocumentVersion(MAIN)).toBe(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("is stamped on a compile for each of its scripts, except a script whose update has not reached the compiler", async () => {
    const workspace = new TestWorkspace();
    void workspace.changeFile(CHILD);
    expect((await workspace.compileFor(MAIN)).sources).toEqual({ [MAIN]: 0 });
    await workspace.finishFileUpdates();
    expect((await workspace.compileFor(MAIN)).sources).toEqual({ [MAIN]: 0, [CHILD]: 1 });
  });
});
