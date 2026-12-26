import { describe, expect, it } from "vitest";
import { CompileProgramMessage } from "../../src/compiler/messages/compilationMessages";
import type { CompileProgramResult } from "../../src/compiler/messages/compilationMessages";
import type { File, SparkProgram } from "../../src/compiler/types/programTypes";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const MAIN = "file://ordering/main.sd";
const DEPENDENCY = "file://ordering/library.sd";
const OTHER = "file://elsewhere/story.sd";
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

class HeldConnection {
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
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const file = (uri: string): File =>
  ({
    uri, name: uri === MAIN ? "main" : "library", type: "script", ext: "sd",
    languageId: "sparkdown", text: "A line.\n", version: 1,
  }) as File;

class OrderingWorkspace extends SparkdownWorkspace {
  declare connections: HeldConnection[];
  publications: SparkProgram[] = [];
  scheduled: string[] = [];
  constructor() {
    super("");
    this._compilerConfigured = true;
    this._projectLoaded = true;
    this._compilerConfig = { files: [] } as never;
    this._scriptFilePattern = /\.sd$/;
    this._watchedFiles.set(MAIN, file(MAIN));
  }
  protected override startCompilerWorker() {
    this.connections ??= [];
    const connection = new HeldConnection();
    this.connections.push(connection);
    this._compilerChannelConnection = connection as never;
    this._compilerWorker = { terminate() {} } as never;
    this._initializedCompiler = true;
  }
  override debouncedCompile = (async () => undefined) as never;
  protected override scheduleChangeCompile(uri: string) {
    this.scheduled.push(uri);
  }
  override async loadFile(input: { uri: string }) { return file(input.uri); }
  sendRequest(): never { throw Error("not used"); }
  async sendNotification() {}
  override onCompiledTextDocument(params: { textDocument: { uri: string }; program: SparkProgram }) {
    this.publications.push(params.program);
  }
  async getFileText() { return ""; }
  async getFileSrc() { return ""; }
  async getFileVersion() { return 1; }
  async getFileLanguageId() { return "sparkdown"; }
  get connection() { return this.connections[this.connections.length - 1]!; }
}

const open = (workspace: OrderingWorkspace, uri = MAIN, version = 1) =>
  workspace.openTextDocument({
    textDocument: { uri, version, languageId: "sparkdown", text: "A line.\n" },
  });
const edit = (workspace: OrderingWorkspace, uri = MAIN, version = 2) =>
  workspace.changeTextDocument({
    textDocument: { uri, version },
    contentChanges: [{ text: "An edited line.\n" }],
  });
const response = (
  version: number,
  label: string,
  scripts: Record<string, number> = { [MAIN]: version },
  uri = MAIN,
): CompileProgramResult => ({
  textDocument: { uri, version },
  program: {
    summary: true, uri, scripts,
    diagnostics: { [uri]: [{ severity: 2, code: "TypeMismatch", source: "sparkdown", message: label,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] },
  } as unknown as SparkProgram,
});

describe("compile orderings", () => {
  it("1: an old failure does not settle callers waiting for a newer result", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const old = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    await settle();
    await edit(workspace);
    const current = workspace.compile(MAIN, true);
    await settle();
    let waiterSettled = false;
    const waiter = workspace.compile(MAIN, false).then((program) => {
      waiterSettled = true;
      return program;
    });
    workspace.connection.compiles[0]!.reject(new Error("old analysis failed"));
    await old;
    await settle();
    const settledBeforeCurrent = waiterSettled;
    workspace.connection.compiles[1]!.resolve(response(2, "current"));
    const program = await current;
    expect(settledBeforeCurrent).toBe(false);
    expect(await waiter).toBe(program);
  });

  it("2: same-version force compiles publish only the newer request", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const old = workspace.compile(MAIN, true);
    const current = workspace.compile(MAIN, true);
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    workspace.connection.compiles[1]!.resolve(response(1, "new request"));
    const program = await current;
    workspace.connection.compiles[0]!.resolve(response(1, "old request"));
    expect(await old).toBeUndefined();
    expect(workspace.program(MAIN)).toBe(program);
    expect(workspace.publications).toEqual([program]);
  });

  it("3: a file deleted and created again at the same version rejects the earlier result", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const prior = workspace.compile(MAIN, true);
    await settle();
    await workspace.deleteFile(MAIN);
    await workspace.createFile(MAIN);
    await open(workspace);
    const current = workspace.compile(MAIN, true);
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    workspace.connection.compiles[1]!.resolve(response(1, "recreated file"));
    const program = await current;
    const publicationCount = workspace.publications.length;
    workspace.connection.compiles[0]!.resolve(response(1, "deleted file"));
    expect(await prior).toBeUndefined();
    expect(workspace.program(MAIN)).toBe(program);
    expect(workspace.publications).toHaveLength(publicationCount);
  });

  it("4: deleting an included script during a compile makes its result out of date", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    await open(workspace, DEPENDENCY);
    const compiling = workspace.compile(MAIN, true);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    workspace.connection.compiles[0]!.resolve(
      response(1, "deleted dependency", { [MAIN]: 1, [DEPENDENCY]: 1 }),
    );
    expect(await compiling).toBeUndefined();
    expect(workspace.program(MAIN)).toBeUndefined();
    expect(workspace.program(DEPENDENCY)).toBeUndefined();
    expect(workspace.publications).toEqual([]);
  });

  it("drops an older answer once a newer compile has started, and gives every caller the newer program", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const forced = workspace.compile(MAIN, true);
    const waiter = workspace.compile(MAIN, false);
    await settle();
    await edit(workspace);
    const current = workspace.compile(MAIN, true);
    await settle();
    workspace.connection.compiles[0]!.resolve(response(1, "old"));
    expect(await forced).toBeUndefined();
    expect(workspace.publications).toEqual([]);
    workspace.connection.compiles[1]!.resolve(response(2, "current"));
    const program = await current;
    expect(await waiter).toBe(program);
    expect(workspace.connection.compiles).toHaveLength(2);
    expect(workspace.publications).toEqual([program]);
  });

  it("gives a request whose own compile was overtaken the newer program", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const requested = workspace.compile(MAIN, false);
    const read = workspace.currentProgram(MAIN);
    await settle();
    const current = workspace.compile(MAIN, true);
    await settle();
    workspace.connection.compiles[0]!.resolve(response(1, "old"));
    await settle();
    workspace.connection.compiles[1]!.resolve(response(1, "current"));
    const program = await current;
    expect(await requested).toBe(program);
    expect(await read).toBe(program);
    expect(workspace.connection.compiles).toHaveLength(2);
  });

  it("recompiles for a program read whose compile lost an included script", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const read = workspace.currentProgram(MAIN);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    workspace.connection.compiles[0]!.resolve(response(1, "old", { [MAIN]: 1, [DEPENDENCY]: 1 }));
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    workspace.connection.compiles[1]!.resolve(response(1, "current"));
    const program = await read;
    expect(program?.scripts).toEqual({ [MAIN]: 1 });
    expect(workspace.publications).toEqual([program]);
  });

  it("still publishes a result when an edit arrived and no newer compile has started", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const compiling = workspace.compile(MAIN, true);
    await settle();
    await edit(workspace);
    workspace.connection.compiles[0]!.resolve(response(1, "before the edit"));
    const program = await compiling;
    expect(program?.scripts).toEqual({ [MAIN]: 1 });
    expect(workspace.publications).toEqual([program]);
  });

  it("accepts an older answer when the newer compile failed first", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const old = workspace.compile(MAIN, true);
    const current = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    await settle();
    workspace.connection.compiles[1]!.reject(new Error("newer analysis failed"));
    expect(await current).toBeInstanceOf(Error);
    workspace.connection.compiles[0]!.resolve(response(1, "old"));
    const program = await old;
    expect(program).toBeDefined();
    expect(workspace.publications).toEqual([program]);
  });

  it("settles waiting callers with nothing when the newest compile fails", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const failing = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    const waiter = workspace.compile(MAIN, false);
    await settle();
    workspace.connection.compiles[0]!.reject(new Error("analysis failed"));
    expect(await failing).toBeInstanceOf(Error);
    expect(await waiter).toBeUndefined();
  });

  it("settles waiting callers when the newest compile fails and only an outdated one still runs", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const outdated = workspace.compile(MAIN, true);
    const accepted = workspace.compile(MAIN, true);
    await settle();
    workspace.connection.compiles[1]!.resolve(response(1, "accepted"));
    await accepted;
    await edit(workspace);
    const failing = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    let settled = false;
    const waiter = workspace.compile(MAIN, false).finally(() => (settled = true));
    await settle();
    workspace.connection.compiles[2]!.reject(new Error("newest analysis failed"));
    expect(await failing).toBeInstanceOf(Error);
    await settle();
    expect(settled).toBe(true);
    expect(await waiter).toBeUndefined();
    workspace.connection.compiles[0]!.resolve(response(1, "outdated"));
    expect(await outdated).toBeUndefined();
    await settle();
    expect(workspace.connection.compiles).toHaveLength(3);
  });

  it("does not wait on a compile of a deleted file for the file created again", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const prior = workspace.compile(MAIN, true);
    await settle();
    await workspace.deleteFile(MAIN);
    await workspace.createFile(MAIN);
    await open(workspace);
    const requested = workspace.compile(MAIN, false);
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    workspace.connection.compiles[1]!.resolve(response(1, "created again"));
    const program = await requested;
    expect(program).toBe(workspace.program(MAIN));
    workspace.connection.compiles[0]!.resolve(response(1, "deleted"));
    expect(await prior).toBeUndefined();
    expect(workspace.program(MAIN)).toBe(program);
  });

  it("does not wait on a compile of a deleted included script for the script created again", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    await open(workspace, DEPENDENCY);
    const prior = workspace.compile(DEPENDENCY, true);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    await workspace.createFile(DEPENDENCY);
    await open(workspace, DEPENDENCY);
    const requested = workspace.compile(DEPENDENCY, false);
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    const scripts = { [MAIN]: 1, [DEPENDENCY]: 1 };
    workspace.connection.compiles[1]!.resolve(response(1, "created again", scripts));
    const program = await requested;
    expect(program).toBe(workspace.program(DEPENDENCY));
    workspace.connection.compiles[0]!.resolve(response(1, "deleted", scripts));
    expect(await prior).toBeUndefined();
    expect(workspace.program(DEPENDENCY)).toBe(program);
  });

  it("settles callers waiting on the story when it fails and only a deleted script's compile still runs", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const deleted = workspace.compile(DEPENDENCY, true);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    const failing = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    let settled = false;
    const waiter = workspace.compile(MAIN, false).finally(() => (settled = true));
    await settle();
    workspace.connection.compiles[1]!.reject(new Error("story analysis failed"));
    expect(await failing).toBeInstanceOf(Error);
    await settle();
    expect(settled).toBe(true);
    expect(await waiter).toBeUndefined();
    workspace.connection.compiles[0]!.resolve(response(1, "deleted"));
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    expect(await deleted).toBeUndefined();
  });

  it("uses the story's answer when the compile asked for after it was of a script since deleted", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const story = workspace.compile(MAIN, true);
    const deleted = workspace.compile(DEPENDENCY, true);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    workspace.connection.compiles[0]!.resolve(response(1, "story"));
    const program = await story;
    expect(program).toBeDefined();
    expect(workspace.program(MAIN)).toBe(program);
    workspace.connection.compiles[1]!.resolve(response(1, "deleted"));
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    expect(await deleted).toBeUndefined();
    expect(workspace.publications).toEqual([program]);
  });

  describe("when the story stops including a script", () => {
    const included = async () => {
      const workspace = new OrderingWorkspace();
      await open(workspace);
      await workspace.createFile(DEPENDENCY);
      await open(workspace, DEPENDENCY);
      const compiling = workspace.compile(MAIN, true);
      await settle();
      const scripts = { [MAIN]: 1, [DEPENDENCY]: 1 };
      workspace.connection.compiles[0]!.resolve(response(1, "including", scripts));
      const before = await compiling;
      expect(workspace.program(DEPENDENCY)).toBe(before);
      await edit(workspace);
      return { workspace, before, scripts, compiles: workspace.connection.compiles };
    };

    it("compiles the script on its own for a caller the newer story overtook", async () => {
      const { workspace, before, scripts, compiles } = await included();
      const requested = workspace.compile(DEPENDENCY, false);
      await settle();
      const story = workspace.compile(MAIN, true);
      await settle();
      compiles[1]!.resolve(response(1, "old", scripts));
      await settle();
      compiles[2]!.resolve(response(2, "without"));
      await story;
      await settle();
      expect(compiles).toHaveLength(4);
      compiles[3]!.resolve(response(2, "without"));
      await settle();
      expect(compiles[4]?.uri).toBe(DEPENDENCY);
      compiles[4]!.resolve(response(1, "standalone", { [DEPENDENCY]: 1 }, DEPENDENCY));
      const program = await requested;
      expect(program === before).toBe(false);
      expect(program?.uri).toBe(DEPENDENCY);
    });

    it("keeps the script's standalone answer after a newer story without it", async () => {
      const { workspace, compiles } = await included();
      const standalone = workspace.compile(DEPENDENCY, true);
      await settle();
      const story = workspace.compile(MAIN, true);
      await settle();
      compiles[1]!.resolve(response(2, "without"));
      await settle();
      compiles[2]!.resolve(response(2, "without"));
      await story;
      expect(compiles[3]?.uri).toBe(DEPENDENCY);
      compiles[3]!.resolve(response(1, "standalone", { [DEPENDENCY]: 1 }, DEPENDENCY));
      const program = await standalone;
      expect(program?.uri).toBe(DEPENDENCY);
      expect(workspace.program(DEPENDENCY)).toBe(program);
    });
  });

  it("answers a caller waiting on an included script whose compile the root's compile overtook", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const included = workspace.compile(DEPENDENCY, true);
    const waiter = workspace.compile(DEPENDENCY, false);
    await settle();
    const root = workspace.compile(MAIN, true);
    await settle();
    const scripts = { [MAIN]: 1, [DEPENDENCY]: 1 };
    workspace.connection.compiles[0]!.resolve(response(1, "old", scripts));
    expect(await included).toBeUndefined();
    await settle();
    for (const compile of workspace.connection.compiles.slice(1)) {
      compile.resolve(response(1, "current", scripts));
    }
    await root;
    const program = await waiter;
    expect(program?.scripts).toEqual(scripts);
    expect(program).toBe(workspace.program(DEPENDENCY));
  });

  it("settles callers waiting on the root and on an included script without their retries overtaking each other", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const scripts = { [MAIN]: 1, [DEPENDENCY]: 1 };
    void workspace.compile(DEPENDENCY, true);
    const included = workspace.compile(DEPENDENCY, false);
    await settle();
    void workspace.compile(MAIN, true);
    const root = workspace.compile(MAIN, false);
    await settle();
    workspace.connection.compiles[0]!.resolve(response(1, "old", scripts));
    await settle();
    expect(workspace.connection.compiles).toHaveLength(2);
    workspace.connection.compiles[1]!.resolve(response(1, "current", scripts));
    const program = await root;
    expect(program?.scripts).toEqual(scripts);
    expect(await included).toBe(program);
    expect(workspace.connection.compiles).toHaveLength(2);
  });

  it("still compiles a script outside the story when the story's compile was overtaken", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const outside = workspace.compile(DEPENDENCY, true);
    await settle();
    const story = workspace.compile(MAIN, true);
    await settle();
    workspace.connection.compiles[0]!.resolve(response(1, "old"));
    await settle();
    expect(workspace.program(MAIN)).toBeUndefined();
    expect(workspace.connection.compiles.map(({ uri }) => uri)).toEqual([MAIN, MAIN, DEPENDENCY]);
    workspace.connection.compiles[2]!.resolve(response(1, "outside", { [DEPENDENCY]: 1 }, DEPENDENCY));
    expect((await outside)?.uri).toBe(DEPENDENCY);
    workspace.connection.compiles[1]!.resolve(response(1, "current"));
    expect(await story).toBe(workspace.program(MAIN));
    expect(workspace.publications.map(({ uri }) => uri)).toEqual([DEPENDENCY, MAIN]);
  });

  it("compiles a story again after dropping its result when the last compile was of another", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    await open(workspace, OTHER);
    const compiling = workspace.compile(MAIN, true);
    await settle();
    void workspace.compile(OTHER, true);
    await settle();
    await workspace.deleteFile(DEPENDENCY);
    workspace.connection.compiles[0]!.resolve(response(1, "old", { [MAIN]: 1, [DEPENDENCY]: 1 }));
    expect(await compiling).toBeUndefined();
    expect(workspace.scheduled).toEqual([MAIN]);
  });

  it("keeps a caller waiting on the root when a standalone compile of another script fails", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const story = workspace.compile(MAIN, true);
    const waiter = workspace.compile(MAIN, false);
    await settle();
    const outside = workspace.compile(DEPENDENCY, true).then(() => undefined, (error) => error);
    await settle();
    workspace.connection.compiles[1]!.resolve(response(1, "story"));
    await settle();
    const program = workspace.program(MAIN);
    expect(await waiter).toBe(program);
    await edit(workspace);
    const second = workspace.compile(MAIN, true);
    let settled = false;
    const late = workspace.compile(MAIN, false).finally(() => (settled = true));
    await settle();
    workspace.connection.compiles[2]!.reject(new Error("standalone analysis failed"));
    expect(await outside).toBeInstanceOf(Error);
    await settle();
    expect(settled).toBe(false);
    workspace.connection.compiles[3]!.resolve(response(2, "edited story"));
    expect(await late).toBe(await second);
    workspace.connection.compiles[0]!.resolve(response(1, "old story"));
    expect(await story).toBeUndefined();
  });

  it.each(["compile", "currentProgram"] as const)(
    "starts no compile of a deleted script for a waiting %s",
    async (read) => {
      const workspace = new OrderingWorkspace();
      await open(workspace);
      const forced = workspace.compile(MAIN, true);
      const waiter = read === "compile" ? workspace.compile(MAIN, false) : workspace.currentProgram(MAIN);
      await settle();
      await workspace.deleteFile(MAIN);
      workspace.connection.compiles[0]!.resolve(response(1, "before the delete"));
      expect(await forced).toBeUndefined();
      await settle();
      expect(workspace.connection.compiles).toHaveLength(1);
      expect(await waiter).toBeUndefined();
    },
  );

  it.each(["compile", "currentProgram"] as const)(
    "starts no second compile when the script a %s asked for is deleted",
    async (read) => {
      const workspace = new OrderingWorkspace();
      await open(workspace);
      const reading = read === "compile" ? workspace.compile(MAIN, false) : workspace.currentProgram(MAIN);
      await settle();
      await workspace.deleteFile(MAIN);
      workspace.connection.compiles[0]!.resolve(response(1, "before the delete"));
      await settle();
      expect(workspace.connection.compiles).toHaveLength(1);
      expect(await reading).toBeUndefined();
    },
  );

  it.each(["compile", "currentProgram"] as const)(
    "gives an overtaken %s the newer program when the script was edited again",
    async (read) => {
      const workspace = new OrderingWorkspace();
      await open(workspace);
      const requested = read === "compile" ? workspace.compile(MAIN, false) : workspace.currentProgram(MAIN);
      await settle();
      await edit(workspace);
      const newer = workspace.compile(MAIN, true);
      await settle();
      await edit(workspace, MAIN, 3);
      workspace.connection.compiles[0]!.resolve(response(1, "old"));
      await settle();
      workspace.connection.compiles[1]!.resolve(response(2, "newer"));
      const program = await newer;
      expect(program).toBeDefined();
      expect(await requested).toBe(program);
      expect(workspace.connection.compiles).toHaveLength(2);
    },
  );

  it("compiles again for a request whose overtaking compile failed", async () => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    const requested = workspace.compile(MAIN, false);
    await settle();
    const failing = workspace.compile(MAIN, true).then(() => undefined, (error) => error);
    await settle();
    workspace.connection.compiles[0]!.resolve(response(1, "old"));
    await settle();
    workspace.connection.compiles[1]!.reject(new Error("newer analysis failed"));
    expect(await failing).toBeInstanceOf(Error);
    await settle();
    expect(workspace.connection.compiles).toHaveLength(3);
    workspace.connection.compiles[2]!.resolve(response(1, "again"));
    const program = await requested;
    expect(program).toBeDefined();
    expect(program).toBe(workspace.program(MAIN));
  });

  it.each([
    ["dropped", false],
    ["accepted", true],
  ])("keeps the story that has since included a script over its standalone result, once the older story result was %s", async (_, accepted) => {
    const workspace = new OrderingWorkspace();
    await open(workspace);
    await workspace.createFile(DEPENDENCY);
    const outside = workspace.compile(DEPENDENCY, true);
    const waiter = workspace.compile(DEPENDENCY, false);
    await settle();
    const { compiles } = workspace.connection;
    const older = response(1, "without the script");
    if (accepted) compiles[0]!.resolve(older);
    await settle();
    await edit(workspace);
    const story = workspace.compile(MAIN, true);
    await settle();
    if (!accepted) compiles[0]!.resolve(older);
    await settle();
    const standalone = compiles.find(({ uri }) => uri === DEPENDENCY)!;
    const including = compiles.filter(({ uri }) => uri === MAIN)[1]!;
    including.resolve(response(2, "with the script", { [MAIN]: 2, [DEPENDENCY]: 1 }));
    const program = await story;
    standalone.resolve(response(1, "standalone", { [DEPENDENCY]: 1 }, DEPENDENCY));
    expect(await outside).toBeUndefined();
    expect(await waiter).toBe(program);
    expect(workspace.program(DEPENDENCY)).toBe(program);
    expect(workspace.publications.at(-1)).toBe(program);
    expect(workspace.publications.some(({ uri }) => uri === DEPENDENCY)).toBe(false);
  });
});
