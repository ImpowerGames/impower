import { describe, expect, it } from "vitest";
import { CompileProgramMessage } from "../../src/compiler/classes/messages/CompileProgramMessage";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { File } from "../../src/compiler/types/File";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const MAIN = "file://proj/main.sd";
const SCENE = "file://proj/scene.sd";

const script = (uri: string, name: string, text: string, version: number): File =>
  ({ uri, name, type: "script", ext: "sd", text, version, languageId: "sparkdown" }) as File;

class TestWorkspace extends SparkdownWorkspace {
  declare compiles: number;
  declare compiler: SparkdownCompiler;

  constructor() {
    super("");
    this.compiles = 0;
    this._scriptFilePattern = /\.sd$/;
    this._compilerConfig = { files: [] } as any;
    this._compilerConfigured = true;
    const main = script(MAIN, "main", "Hello.\n", 1);
    const scene = script(SCENE, "scene", "== scene\nGoodbye.\n", 0);
    this._watchedFiles.set(MAIN, main);
    this._watchedFiles.set(SCENE, scene);
    this._documentVersions.set(MAIN, 1);
    this.compiler = new SparkdownCompiler();
    this.compiler.configure({ files: [main, scene] } as never);
  }

  protected override startCompilerWorker() {
    const connection = {
      sendRequest: (type: { method: string }, params: any) => {
        if (type.method !== CompileProgramMessage.method) {
          return Promise.resolve(undefined);
        }
        this.compiles += 1;
        return Promise.resolve(this.compiler.compile({ textDocument: { uri: params.textDocument.uri } }));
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
    return "";
  }
}

describe("a project whose other scripts were loaded but never opened", () => {
  it("answers a second request for the unchanged program from the last compile", async () => {
    const workspace = new TestWorkspace();
    const first = await workspace.compile(MAIN, false);
    expect(Object.keys(first?.scripts ?? {})).toEqual(expect.arrayContaining([MAIN, SCENE]));
    expect(workspace.compiles).toBe(1);
    const second = await workspace.compile(MAIN, false);
    expect(second).toBe(first);
    expect(workspace.compiles).toBe(1);
  });
});
