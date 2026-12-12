import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddCompilerFileMessage } from "../../src/compiler/classes/messages/AddCompilerFileMessage";
import { CompileProgramMessage } from "../../src/compiler/classes/messages/CompileProgramMessage";
import { RemoveCompilerFileMessage } from "../../src/compiler/classes/messages/RemoveCompilerFileMessage";
import { UpdateCompilerDocumentMessage } from "../../src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { UpdateCompilerFileMessage } from "../../src/compiler/classes/messages/UpdateCompilerFileMessage";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { File } from "../../src/compiler/types/File";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const MAIN = "file://proj/main.sd";
const SCENE = "file://proj/scene.sd";
const EXTRA = "file://proj/extra.sd";
const STORY = "file://proj/story.sd";
const OTHER_MAIN = "file://other/main.sd";
const AVA = "file://proj/ava.png";
const SUB_MAIN = "file://proj/sub/main.sd";
const SUB_SCENE = "file://proj/sub/scene.sd";

const script = (uri: string, name: string, text: string, version: number): File =>
  ({ uri, name, type: "script", ext: "sd", text, version, languageId: "sparkdown" }) as File;

class TestWorkspace extends SparkdownWorkspace {
  declare compiles: number;
  declare compiler: SparkdownCompiler;
  declare disk: Map<string, { text: string; version: number | null; src?: string }>;
  declare holdNextCompile: boolean;
  declare releaseCompile: (() => void) | undefined;

  constructor(initial: File[], open: { uri: string; version: number }[]) {
    super("");
    this.compiles = 0;
    this.holdNextCompile = false;
    this.disk = new Map();
    this._scriptFilePattern = /\.sd$/;
    this._imageFilePattern = /\.png$/;
    this._compilerConfig = { files: [] } as any;
    this._compilerConfigured = true;
    this._projectLoaded = true;
    for (const file of initial) {
      this._watchedFiles.set(file.uri, file);
      this.disk.set(file.uri, { text: file.text ?? "", version: file.version ?? null });
    }
    for (const document of open) {
      this._openDocuments.add(document.uri);
      this._documentVersions.set(document.uri, document.version);
    }
    this.compiler = new SparkdownCompiler();
    this.compiler.configure({ files: initial } as never);
  }

  protected override startCompilerWorker() {
    const connection = {
      sendRequest: (type: { method: string }, params: any) => {
        if (type.method === CompileProgramMessage.method) {
          this.compiles += 1;
          const run = () => this.compiler.compile({ textDocument: { uri: params.textDocument.uri } });
          if (this.holdNextCompile) {
            this.holdNextCompile = false;
            const result = run();
            return new Promise((resolve) => {
              this.releaseCompile = () => resolve(result);
            });
          }
          return Promise.resolve(run());
        }
        if (type.method === AddCompilerFileMessage.method) return Promise.resolve(this.compiler.addFile(params));
        if (type.method === UpdateCompilerFileMessage.method) return Promise.resolve(this.compiler.updateFile(params));
        if (type.method === RemoveCompilerFileMessage.method) return Promise.resolve(this.compiler.removeFile(params));
        if (type.method === UpdateCompilerDocumentMessage.method) return Promise.resolve(this.compiler.updateDocument(params));
        return Promise.resolve(undefined);
      },
      abandon() {},
      addEventListener() {},
      removeEventListener() {},
      close() {},
    };
    this._compilerChannelConnection = connection as any;
    this._compilerWorker = { terminate() {} } as any;
    this._initializedCompiler = true;
  }

  sendRequest(): any {
    throw new Error("not used");
  }
  async sendNotification() {}
  async getFileText(uri: string) {
    return this.disk.get(uri)?.text ?? "";
  }
  async getFileSrc(uri: string) {
    return this.disk.get(uri)?.src ?? uri;
  }
  async getFileVersion(uri: string) {
    return this.disk.get(uri)?.version as any;
  }
  async getFileLanguageId(uri: string) {
    return uri.endsWith(".sd") ? "sparkdown" : "";
  }
}

const story = (main: string, scene = "scene next_scene\n  Old.\nend\n") =>
  new TestWorkspace([script(MAIN, "main", main, 1), script(SCENE, "scene", scene, 0)], [{ uri: MAIN, version: 1 }]);

const errorsIn = (program: { diagnostics?: Record<string, unknown[]> } | undefined, uri: string) =>
  program?.diagnostics?.[uri]?.length ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a project whose other scripts were loaded but never opened", () => {
  it("answers a second request for the unchanged program from the last compile", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(Object.keys(first?.scripts ?? {})).toEqual(expect.arrayContaining([MAIN, SCENE]));
    expect(workspace.compiles).toBe(1);
    const second = await workspace.compile(MAIN, false);
    expect(second).toBe(first);
    expect(workspace.compiles).toBe(1);
  });

  it("compiles again once an unopened script changes on disk at the same version", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(errorsIn(first, MAIN)).toBe(0);
    workspace.disk.set(SCENE, { text: "scene moved_scene\n  New.\nend\n", version: 0 });
    await workspace.changeFile(SCENE);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(2);
    expect(after).not.toBe(first);
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });

  it("compiles the changed script when it is opened before the file change's own compile runs", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    workspace.disk.set(SCENE, { text: "scene broken\n  New.\nend\n", version: 0 });
    await workspace.changeFile(SCENE);
    await workspace.openTextDocument({
      textDocument: { uri: SCENE, languageId: "sparkdown", version: 0, text: "scene broken\n  New.\nend\n" },
    });
    await vi.advanceTimersByTimeAsync(5000);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(2);
    expect(after).not.toBe(first);
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });

  it("stops answering with the story's program once its main script is deleted and another created", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(first?.uri).toBe(MAIN);
    workspace.disk.delete(MAIN);
    await workspace.deleteFile(MAIN);
    workspace.disk.set(STORY, { text: "scene start\n  -> next_scene\nend\n", version: 0 });
    await workspace.createFile(STORY);
    await vi.advanceTimersByTimeAsync(5000);
    const after = await workspace.compile(SCENE, false);
    expect(workspace.compiles).toBe(2);
    expect(after?.uri).toBe(SCENE);
  });

  it("leaves a deleted script out of the next program", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(Object.keys(first?.scripts ?? {})).toContain(SCENE);
    workspace.disk.delete(SCENE);
    await workspace.deleteFile(SCENE);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(2);
    expect(Object.keys(after?.scripts ?? {})).not.toContain(SCENE);
  });

  it("takes a created script into the next program", async () => {
    const workspace = story("scene start\n  -> extra_scene\nend\n", "scene next_scene\n  Hi.\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(errorsIn(first, MAIN)).toBeGreaterThan(0);
    workspace.disk.set(EXTRA, { text: "scene extra_scene\n  Hello.\nend\n", version: 0 });
    await workspace.createFile(EXTRA);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(2);
    expect(Object.keys(after?.scripts ?? {})).toContain(EXTRA);
    expect(errorsIn(after, MAIN)).toBe(0);
  });

  it("takes a created image into the next program", async () => {
    const workspace = story("scene start\n  [[ava]]\nend\n", "scene next_scene\n  Hi.\nend\n");
    const first = await workspace.compile(MAIN, false);
    expect(first?.context?.["image"]?.["ava"]).toBeUndefined();
    workspace.disk.set(AVA, { text: "", version: null, src: AVA });
    await workspace.createFile(AVA);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(2);
    expect(after?.context?.["image"]?.["ava"]).toBeDefined();
  });

  it("compiles a story again after a file of it changes while another story was compiled last", async () => {
    const workspace = new TestWorkspace(
      [
        script(MAIN, "main", "scene start\n  -> next_scene\nend\n", 1),
        script(SCENE, "scene", "scene next_scene\n  Old.\nend\n", 0),
        script(OTHER_MAIN, "main", "scene start\n  Other.\nend\n", 1),
      ],
      [
        { uri: MAIN, version: 1 },
        { uri: OTHER_MAIN, version: 1 },
      ],
    );
    const first = await workspace.compile(MAIN, false);
    await workspace.compile(OTHER_MAIN, false);
    expect(workspace.compiles).toBe(2);
    workspace.disk.delete(SCENE);
    await workspace.deleteFile(SCENE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(workspace.compiles).toBe(3);
    const after = await workspace.compile(MAIN, false);
    expect(workspace.compiles).toBe(4);
    expect(after).not.toBe(first);
    expect(Object.keys(after?.scripts ?? {})).not.toContain(SCENE);
  });

  it("waits for a file change's compile in flight instead of answering with the program before it", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const first = await workspace.compile(MAIN, false);
    workspace.disk.set(SCENE, { text: "scene broken\n  New.\nend\n", version: 0 });
    await workspace.changeFile(SCENE);
    workspace.holdNextCompile = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(workspace.compiles).toBe(2);
    let settled = false;
    const waiting = workspace.compile(MAIN, false).then((program) => {
      settled = true;
      return program;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    workspace.releaseCompile!();
    const after = await waiting;
    expect(after).not.toBe(first);
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });

  for (const [name, root, scene, errors] of [
    ["gains a scene from its new story", "scene root_start\n  Hi.\nend\n", "scene sub_scene\n  -> sub_start\nend\n", 0],
    ["loses a scene of its old story", "scene root_only\n  Hi.\nend\n", "scene sub_scene\n  -> root_only\nend\n", 1],
  ] as const) {
    it(`compiles a script that leaves its story for a new one in its folder, where it ${name}`, async () => {
      const workspace = new TestWorkspace([script(MAIN, "main", root, 1), script(SUB_SCENE, "scene", scene, 0)], [{ uri: MAIN, version: 1 }]);
      const first = await workspace.compile(MAIN, false);
      expect(Object.keys(first?.scripts ?? {})).toEqual(expect.arrayContaining([MAIN, SUB_SCENE]));
      workspace.disk.set(SUB_MAIN, { text: "scene sub_start\n  -> sub_scene\nend\n", version: 0 });
      await workspace.createFile(SUB_MAIN);
      await vi.advanceTimersByTimeAsync(1000);
      const story = await workspace.compile(MAIN, false);
      expect(Object.keys(story?.scripts ?? {})).not.toContain(SUB_SCENE);
      const moved = await workspace.compile(SUB_SCENE, false);
      expect(moved).not.toBe(first);
      expect(moved?.uri).toBe(SUB_MAIN);
      expect(Math.min(errorsIn(moved, SUB_SCENE), 1)).toBe(errors);
    });
  }

  const inFlight = async (workspace: TestWorkspace, change: () => Promise<unknown>) => {
    await workspace.compile(MAIN, false);
    workspace.holdNextCompile = true;
    const running = workspace.compile(MAIN, true);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(workspace.compiles).toBe(2);
    await change();
    const waiting = workspace.compile(MAIN, false);
    workspace.releaseCompile!();
    await running;
    return waiting;
  };

  it("does not answer with a compile in flight that started before an unopened script changed", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const after = await inFlight(workspace, async () => {
      workspace.disk.set(SCENE, { text: "scene broken\n  New.\nend\n", version: 0 });
      await workspace.changeFile(SCENE);
    });
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });

  it("does not answer with a compile in flight that started before a script was created", async () => {
    const workspace = story("scene start\n  -> extra_scene\nend\n");
    const after = await inFlight(workspace, async () => {
      workspace.disk.set(EXTRA, { text: "scene extra_scene\n  New.\nend\n", version: 0 });
      await workspace.createFile(EXTRA);
    });
    expect(Object.keys(after?.scripts ?? {})).toContain(EXTRA);
    expect(errorsIn(after, MAIN)).toBe(0);
  });

  it("does not answer with a compile in flight that started before a script was deleted", async () => {
    const workspace = story("scene start\n  -> next_scene\nend\n");
    const after = await inFlight(workspace, async () => {
      workspace.disk.delete(SCENE);
      await workspace.deleteFile(SCENE);
    });
    expect(Object.keys(after?.scripts ?? {})).not.toContain(SCENE);
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });

  it("compiles again after a keystroke in the open script", async () => {
    const workspace = story("scene start\n  Hello.\nend\n", "scene next_scene\n  Hi.\nend\n");
    const first = await workspace.compile(MAIN, false);
    await workspace.changeTextDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ text: "scene start\n  -> missing_knot\nend\n" }],
    });
    const compiling = workspace.compile(MAIN, false);
    await vi.advanceTimersByTimeAsync(100);
    const after = await compiling;
    expect(workspace.compiles).toBe(2);
    expect(after).not.toBe(first);
    expect(errorsIn(after, MAIN)).toBeGreaterThan(0);
  });
});
