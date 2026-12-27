import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompileProgramMessage } from "../../src/compiler/messages/compilationMessages";
import { RemoveCompilerFileMessage } from "../../src/compiler/messages/lifecycleMessages";
import { SelectCompilerDocumentMessage } from "../../src/compiler/messages/lifecycleMessages";
import { SelectedCompilerDocumentMessage } from "../../src/compiler/messages/lifecycleMessages";
import { UpdateCompilerDocumentMessage } from "../../src/compiler/messages/lifecycleMessages";
import type { File } from "../../src/compiler/types/programTypes";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const MAIN = "file://proj/main.sd";
const LOOSE = "file://loose/scene.sd";
const LIBRARY = "file://library/story.sd";
const PARENT = "file://library/a/voice.sd";
const CHILD = "file://library/z/ripple.sd";

const DELAY = 10;

interface CompileRequest {
  uri: string;
  version: number;
  sentVersion: number | undefined;
  scripts: Record<string, number>;
  startFrom: { file: string; line: number } | undefined;
  answer: () => void;
  fail: (e: Error) => void;
  answered: boolean;
  answeredAt?: number;
}

class TestWorkspace extends SparkdownWorkspace {
  declare compiles: CompileRequest[];
  declare sentVersions: Map<string, number>;
  declare answerCompiles: boolean;
  declare compileMs: number | undefined;
  declare requests: string[];
  declare holdUpdates: boolean;
  declare heldUpdates: (() => void)[];
  declare holdSelects: boolean;
  declare heldSelects: (() => void)[];
  declare holdRemovals: boolean;
  declare heldRemovals: (() => void)[];
  declare notifications: { method: string; params: any }[];

  override debouncedCompile = (async () => undefined) as any;

  override debouncesFromEdit = true;

  constructor(delay = DELAY) {
    super("");
    this._changeCompileDebounceDelay = delay;
    this._scriptFilePattern = /\.sd$/;
    this._compilerConfig = { files: [] } as any;
    this._compilerConfigured = true;
    this._watchedFiles.set(MAIN, {
      uri: MAIN,
      name: "main",
      type: "script",
      ext: "sd",
      text: "",
      version: 0,
      languageId: "sparkdown",
    } as File);
  }

  protected override startCompilerWorker() {
    this.compiles ??= [];
    this.sentVersions ??= new Map();
    this.requests ??= [];
    this.heldUpdates ??= [];
    this.heldSelects ??= [];
    this.heldRemovals ??= [];
    const mine: CompileRequest[] = [];
    const connection = {
      sendRequest: (type: { method: string }, params: any) => {
        this.requests.push(type.method);
        if (type.method === UpdateCompilerDocumentMessage.method) {
          this.sentVersions.set(
            params.textDocument.uri,
            params.textDocument.version,
          );
          if (this.holdUpdates) {
            return new Promise((resolve) => {
              this.heldUpdates.push(() => resolve(true));
            });
          }
        }
        if (type.method === RemoveCompilerFileMessage.method && this.holdRemovals) {
          return new Promise((resolve) => {
            this.heldRemovals.push(() => resolve(undefined));
          });
        }
        if (type.method === SelectCompilerDocumentMessage.method) {
          if (this.holdSelects) {
            return new Promise((resolve) => {
              this.heldSelects.push(() => resolve({ ...params }));
            });
          }
          return Promise.resolve({ ...params });
        }
        if (type.method !== CompileProgramMessage.method) {
          return Promise.resolve(undefined);
        }
        const uri = params.textDocument.uri;
        const version = this._documentVersions.get(uri) ?? 0;
        const scripts: Record<string, number> = { [uri]: version };
        for (const [other, v] of this._documentVersions) {
          if (other !== uri && (this.getMainScriptUri(other) === uri ||
              (uri === LIBRARY && (other === PARENT || other === CHILD)))) {
            scripts[other] = v;
          }
        }
        return new Promise((resolve, reject) => {
          const request: CompileRequest = {
            uri,
            version,
            sentVersion: this.sentVersions.get(uri),
            scripts,
            startFrom: params.startFrom,
            answered: false,
            answer: () => {
              request.answered = true;
              request.answeredAt = Date.now();
              resolve({
                textDocument: params.textDocument,
                program: { summary: true, uri, scripts },
              });
            },
            fail: (e) => {
              request.answered = true;
              reject(e);
            },
          };
          this.compiles.push(request);
          mine.push(request);
          if (this.answerCompiles) {
            request.answer();
          } else if (this.compileMs != null) {
            setTimeout(() => request.answer(), this.compileMs);
          }
        });
      },
      abandon: (e: Error) => {
        for (const request of mine) {
          if (!request.answered) {
            request.fail(e);
          }
        }
      },
      addEventListener() {},
      removeEventListener() {},
      close() {},
    };
    this._compilerChannelConnection = connection as any;
    this._compilerWorker = { terminate() {} } as any;
    this._initializedCompiler = true;
  }

  get running() {
    return this.compiles.filter((c) => !c.answered);
  }

  answerUpdates() {
    for (const answer of this.heldUpdates.splice(0)) answer();
  }

  answerSelects() {
    for (const answer of this.heldSelects.splice(0)) answer();
  }

  sendRequest(): any {
    throw new Error("not used");
  }
  async sendNotification(method: string, params: unknown) {
    (this.notifications ??= []).push({ method, params });
  }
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

const versions = new Map<string, number>();

const open = async (workspace: TestWorkspace, uri = MAIN) => {
  versions.set(uri, 1);
  await workspace.openTextDocument({
    textDocument: { uri, languageId: "sparkdown", version: 1, text: "" },
  });
  await vi.advanceTimersByTimeAsync(0);
};

const type = (workspace: TestWorkspace, uri = MAIN, changedAt?: number) => {
  const version = versions.get(uri)! + 1;
  versions.set(uri, version);
  void workspace.changeTextDocument({
    textDocument: { uri, version },
    changedAt,
    contentChanges: [
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 0 },
        },
        text: "a",
      },
    ],
  });
  return version;
};

const deleteFile = (workspace: TestWorkspace, uri: string) => {
  (workspace as any).markProjectLoaded();
  return workspace.deleteFile(uri);
};

beforeEach(() => {
  vi.useFakeTimers();
  versions.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("keystroke compiles", () => {
  it("recompiles a known standalone entry when an included parent buffer changes", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    for (const uri of [LIBRARY, PARENT, CHILD, LOOSE]) await open(workspace, uri);
    const before = await workspace.compile(LIBRARY, true);
    expect(before?.scripts).toEqual({ [LIBRARY]: 1, [PARENT]: 1, [CHILD]: 1 });
    workspace.compiles.length = 0;

    const version = type(workspace, PARENT);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles.map(({ uri }) => uri)).toEqual([LIBRARY]);
    expect(workspace.program(LIBRARY)?.scripts).toEqual({ [LIBRARY]: 1, [PARENT]: version, [CHILD]: 1 });
    expect(await workspace.currentProgram(CHILD)).toBe(workspace.program(LIBRARY));
  });

  it("never start a second compile beside one in flight, and the next compile has the latest text", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    expect(workspace.compiles[0]!.version).toBe(2);

    let latest = 0;
    for (let i = 0; i < 6; i++) {
      latest = type(workspace);
      await vi.advanceTimersByTimeAsync(DELAY);
    }
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(1);

    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
    expect(workspace.compiles[1]!.version).toBe(latest);
    expect(workspace.compiles[1]!.sentVersion).toBe(latest);

    workspace.compiles[1]!.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(2);
  });

  it("with no debounce (a host override of 0) still run one at a time", async () => {
    const workspace = new TestWorkspace(0);
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);
    let latest = 0;
    for (let i = 0; i < 4; i++) {
      latest = type(workspace);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
    expect(workspace.compiles[1]!.version).toBe(latest);
  });

  it("wait for nothing when the edit accepts a suggestion, unless a compile is in flight", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    const accept = () => {
      const version = versions.get(MAIN)! + 1;
      versions.set(MAIN, version);
      void workspace.changeTextDocument({
        textDocument: { uri: MAIN, version },
        contentChanges: [{ text: "accepted" }],
        acceptsCompletion: true,
      });
      return version;
    };
    const accepted = accept();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);
    expect(workspace.compiles[0]!.sentVersion).toBe(accepted);
    const during = accept();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
    expect(workspace.compiles[1]!.sentVersion).toBe(during);
  });

  it("are bounded by the max-wait during sustained typing", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    await open(workspace);
    const started: number[] = [];
    let time = 0;
    for (let i = 0; i < 40; i++) {
      type(workspace);
      const before = workspace.compiles.length;
      await vi.advanceTimersByTimeAsync(DELAY / 2);
      time += DELAY / 2;
      if (workspace.compiles.length > before) {
        started.push(time);
      }
    }
    expect(started.length).toBeGreaterThanOrEqual(4);
    let previous = 0;
    for (const at of started) {
      expect(at - previous).toBeLessThanOrEqual(DELAY * 4);
      previous = at;
    }
  });

  it("start the next compile at once when the last outlived the max-wait", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    for (let i = 0; i < 20; i++) {
      type(workspace);
      await vi.advanceTimersByTimeAsync(DELAY / 2);
    }
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.answer();
    type(workspace);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
  });

  it("go on after a compile that fails", async () => {
    const workspace = new TestWorkspace();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.fail(new Error("compile failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveBeenCalled();
    expect(workspace.compiles).toHaveLength(2);
    workspace.compiles[1]!.answer();
    const latest = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(3);
    expect(workspace.compiles[2]!.version).toBe(latest);
    errors.mockRestore();
  });

  it("compile every pending document across trees, one at a time", async () => {
    const workspace = new TestWorkspace();
    await open(workspace, MAIN);
    await open(workspace, LOOSE);
    type(workspace, MAIN);
    type(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN]);
    const latest = type(workspace, MAIN);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(workspace.running).toHaveLength(1);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN, LOOSE]);
    expect(workspace.running).toHaveLength(1);
    workspace.compiles[1]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN, LOOSE, MAIN]);
    expect(workspace.compiles[2]!.version).toBe(latest);
    workspace.compiles[2]!.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(3);
  });

  it("wait for a forced compile in flight, then compile the latest text at once", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(0);
    const forced = workspace.compile(MAIN, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);
    let latest = 0;
    for (let i = 0; i < 4; i++) {
      latest = type(workspace);
      await vi.advanceTimersByTimeAsync(DELAY);
    }
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.answer();
    await forced;
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
    expect(workspace.compiles[1]!.version).toBe(latest);
  });

  it("go on after a run reaches a script a forced compile already holds and the script is typed again", async () => {
    const workspace = new TestWorkspace();
    await open(workspace, MAIN);
    await open(workspace, LOOSE);
    type(workspace, MAIN);
    type(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.running.map((c) => c.uri)).toEqual([MAIN]);
    void workspace.compile(LOOSE, true);
    await vi.advanceTimersByTimeAsync(0);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    const latest = type(workspace, LOOSE);
    workspace.compiles[1]!.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN, LOOSE, LOOSE]);
    expect(workspace.compiles[2]!.version).toBe(latest);
  });

  it("compile an included script's edit that a forced compile of its root began before", async () => {
    const workspace = new TestWorkspace();
    for (const uri of [LOOSE, LIBRARY, PARENT]) {
      await open(workspace, uri);
    }
    const first = workspace.compile(LIBRARY, true);
    await vi.advanceTimersByTimeAsync(0);
    while (workspace.running.length) {
      workspace.running[0]!.answer();
      await vi.advanceTimersByTimeAsync(0);
    }
    await first;
    const before = workspace.compiles.length;
    type(workspace, LOOSE);
    type(workspace, LIBRARY);
    await vi.advanceTimersByTimeAsync(DELAY);
    void workspace.compile(LIBRARY, true);
    await vi.advanceTimersByTimeAsync(0);
    const latest = type(workspace, PARENT);
    for (let i = 0; i < 8; i++) {
      workspace.running[0]?.answer();
      await vi.advanceTimersByTimeAsync(DELAY * 4);
    }
    const compiles = workspace.compiles.slice(before).filter((c) => c.uri === LIBRARY);
    expect(compiles.map((c) => c.scripts[PARENT])).toContain(latest);
    expect(workspace.program(LIBRARY)?.scripts[PARENT]).toBe(latest);
    expect(workspace.running).toEqual([]);
  });

  it("compile the latest text after its forced compile failed while an older one still ran", async () => {
    const workspace = new TestWorkspace();
    await open(workspace, MAIN);
    await open(workspace, LOOSE);
    type(workspace, MAIN);
    type(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY);
    const older = workspace.compile(LOOSE, true);
    const latest = type(workspace, LOOSE);
    const failing = workspace.compile(LOOSE, true).then(() => undefined, (e) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN, LOOSE, LOOSE]);
    workspace.compiles[2]!.fail(new Error("compile failed"));
    expect(await failing).toBeInstanceOf(Error);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    workspace.compiles[1]!.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    await older;
    expect(workspace.compiles).toHaveLength(4);
    expect(workspace.compiles[3]!.version).toBe(latest);
  });

  it("compile the latest text on the new worker when it restarts while one waits", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    const latest = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(1);

    const restarting = workspace.restartCompiler();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles[0]!.answered).toBe(true);
    const after = workspace.compiles.slice(1);
    expect(after.length).toBeGreaterThanOrEqual(1);
    expect(after.every((c) => c.version === latest)).toBe(true);
    for (const c of after) c.answer();
    await restarting;
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.running).toHaveLength(0);
  });

  it("compile documents of one tree once", async () => {
    const SCENE = "file://proj/scene.sd";
    const workspace = new TestWorkspace();
    await open(workspace, MAIN);
    await open(workspace, SCENE);
    type(workspace, SCENE);
    type(workspace, MAIN);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles.map((c) => c.uri)).toEqual([MAIN]);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(1);
  });

  it("settle a request that piggybacks on a pending keystroke compile", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    type(workspace);
    await vi.advanceTimersByTimeAsync(0);
    const waiting = workspace.compile(MAIN, false);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(workspace.compiles).toHaveLength(1);
    workspace.compiles[0]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(2);
    workspace.compiles[1]!.answer();
    expect((await waiting)?.uri).toBe(MAIN);
  });

  it.each(["queued", "running"])("settle a request that waits for a %s compile of a script that is deleted", async (state) => {
    const workspace = new TestWorkspace();
    await open(workspace, LOOSE);
    type(workspace, LOOSE);
    if (state === "running") await vi.advanceTimersByTimeAsync(DELAY);
    const settled = vi.fn();
    void workspace.compile(LOOSE, false).then(settled);
    await deleteFile(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    workspace.compiles[0]?.answer();
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(settled).toHaveBeenCalledWith(undefined);
    expect(workspace.compiles).toHaveLength(state === "running" ? 1 : 0);
  });

  it("compile `main.sd` for a script of it that is deleted before its edit is compiled", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    const second = "file://proj/second.sd";
    await open(workspace, second);
    type(workspace, second);
    await deleteFile(workspace, second);
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(workspace.compiles.map(({ uri }) => uri)).toEqual([MAIN]);
    expect(workspace.program(MAIN)?.uri).toBe(MAIN);
    expect(await workspace.compile(second, true)).toBeUndefined();
    expect(workspace.compiles.map(({ uri }) => uri)).toEqual([MAIN, MAIN]);
  });

  it("compile `main.sd` when it is edited together with a script of it that is deleted before that", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    const second = "file://proj/second.sd";
    await open(workspace, second);
    await open(workspace, MAIN);
    type(workspace, second);
    type(workspace, MAIN);
    await deleteFile(workspace, second);
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(workspace.compiles.map(({ uri, version }) => ({ uri, version }))).toEqual([{ uri: MAIN, version: 2 }]);
    expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(2);
    type(workspace, MAIN);
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(3);
  });

  it("give the new program to a request that waits while its script is deleted and created again", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    await open(workspace, LOOSE);
    type(workspace, LOOSE);
    const waiting = workspace.compile(LOOSE, false);
    await deleteFile(workspace, LOOSE);
    await open(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect((await waiting)?.uri).toBe(LOOSE);
  });
});

describe("a burst of keys", () => {
  const COMPILE = DELAY * 3;

  const compiled = async (workspace: TestWorkspace) => {
    workspace.answerCompiles = true;
    await workspace.compile(MAIN, true);
    workspace.answerCompiles = false;
    workspace.compiles.length = 0;
    workspace.compileMs = COMPILE;
  };

  const SCENE = "file://proj/scene.sd";

  const typeEvery = async (workspace: TestWorkspace, keys: number, gap: number, each?: () => void, uri = MAIN) => {
    const typed: { version: number; at: number }[] = [];
    for (let i = 0; i < keys; i++) {
      typed.push({ version: type(workspace, uri), at: Date.now() });
      each?.();
      await vi.advanceTimersByTimeAsync(gap);
    }
    return typed;
  };

  const versionsCompiled = (workspace: TestWorkspace, uri = MAIN) => workspace.compiles.map((c) => c.scripts[uri]);

  it("compiles only the newest version when a colour request asks for the program with every key", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const colours: Promise<any>[] = [];
    const typed = await typeEvery(workspace, 8, DELAY / 2, () => {
      colours.push(workspace.currentProgram(MAIN, { debounced: true }));
    });
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    const latest = typed.at(-1)!.version;
    expect(versionsCompiled(workspace)).toEqual([latest]);
    for (const program of await Promise.all(colours)) {
      expect(program?.scripts[MAIN]).toBe(latest);
    }
  });

  it("with gaps longer than the debounce compiles one intermediate version, then the newest once the keys stop", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const first = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(versionsCompiled(workspace)).toEqual([first]);
    await typeEvery(workspace, 1, DELAY * 1.2);
    const typed = await typeEvery(workspace, 5, DELAY / 2);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(versionsCompiled(workspace)).toEqual([first, typed.at(-1)!.version]);
  });

  it("longer than the deadline compiles at most one intermediate version", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const typed = await typeEvery(workspace, 12, DELAY / 2);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    const compiledVersions = versionsCompiled(workspace);
    expect(compiledVersions).toHaveLength(2);
    expect(compiledVersions.at(-1)).toBe(typed.at(-1)!.version);
  });

  it("of steady typing has every key's version compiled within the deadline or one compile, whichever is longer, plus one compile", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const typed = await typeEvery(workspace, 40, DELAY / 2);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    const bound = Math.max(DELAY * 4, COMPILE) + COMPILE;
    for (const { version, at } of typed) {
      const holding = workspace.compiles.find((c) => c.version >= version);
      expect(holding?.answeredAt! - at).toBeLessThanOrEqual(bound);
    }
  });

  it("still compiles at once for a request that needs the current program", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const latest = type(workspace);
    const program = workspace.currentProgram(MAIN);
    await vi.advanceTimersByTimeAsync(0);
    expect(versionsCompiled(workspace)).toEqual([latest]);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect((await program)?.scripts[MAIN]).toBe(latest);
    expect(versionsCompiled(workspace)).toEqual([latest]);
  });

  it("answers a request for the program from a compile in flight that already holds the current text", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    const latest = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(versionsCompiled(workspace)).toEqual([latest]);
    const program = workspace.currentProgram(MAIN);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect((await program)?.scripts[MAIN]).toBe(latest);
    expect(versionsCompiled(workspace)).toEqual([latest]);
  });

  it("in an included script compiles only the newest version when a colour request asks for the program with every key", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await open(workspace, SCENE);
    await compiled(workspace);
    const colours: Promise<any>[] = [];
    const typed = await typeEvery(workspace, 8, DELAY / 2, () => {
      colours.push(workspace.currentProgram(SCENE, { debounced: true }));
    }, SCENE);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    const latest = typed.at(-1)!.version;
    expect(versionsCompiled(workspace, SCENE)).toEqual([latest]);
    for (const program of await Promise.all(colours)) {
      expect(program?.scripts[SCENE]).toBe(latest);
    }
  });

  it("answers a request for an included script's program from a compile in flight that already holds the current text", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await open(workspace, SCENE);
    await compiled(workspace);
    const latest = type(workspace, SCENE);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(versionsCompiled(workspace, SCENE)).toEqual([latest]);
    const program = workspace.currentProgram(SCENE);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect((await program)?.scripts[SCENE]).toBe(latest);
    expect(versionsCompiled(workspace, SCENE)).toEqual([latest]);
  });

  it("after a run whose second script was typed while the first compiled, still holds the next burst for its debounce", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await open(workspace, LOOSE);
    await compiled(workspace);
    type(workspace);
    type(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.running.map((c) => c.uri)).toEqual([MAIN]);
    type(workspace, LOOSE);
    await vi.advanceTimersByTimeAsync(DELAY * 12);
    expect(workspace.running).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(DELAY * 20);
    workspace.compiles.length = 0;
    const typed = await typeEvery(workspace, 8, DELAY / 2);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(versionsCompiled(workspace)).toEqual([typed.at(-1)!.version]);
  });

  it("compiles a request for the program only after a file removal that began while it waited", async () => {
    const IMAGE = "file://proj/Portraits/ava.png";
    const workspace = new TestWorkspace();
    (workspace as any)._projectLoaded = true;
    (workspace as any)._watchedFiles.set(IMAGE, { uri: IMAGE, name: "ava", type: "image", ext: "png", src: IMAGE } as File);
    await open(workspace);
    await compiled(workspace);
    const latest = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.running).toHaveLength(1);
    const program = workspace.currentProgram(MAIN);
    await vi.advanceTimersByTimeAsync(0);
    workspace.holdRemovals = true;
    const deleting = workspace.deleteFile(IMAGE);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.heldRemovals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(COMPILE * 2);
    expect(workspace.compiles).toHaveLength(1);
    for (const release of workspace.heldRemovals.splice(0)) release();
    await deleting;
    await vi.advanceTimersByTimeAsync(COMPILE * 2);
    expect(workspace.compiles.length).toBeGreaterThan(1);
    expect((await program)?.scripts[MAIN]).toBe(latest);
  });

  it("answers a request for the program made after a key typed during a forced compile with the newer text", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await compiled(workspace);
    type(workspace);
    const older = workspace.currentProgram(MAIN);
    await vi.advanceTimersByTimeAsync(0);
    const latest = type(workspace);
    const newer = workspace.currentProgram(MAIN);
    await vi.advanceTimersByTimeAsync(DELAY * 12);
    await older;
    expect((await newer)?.scripts[MAIN]).toBe(latest);
  });

  it("does not hold a colour request for a script of another tree while steady typing keeps this tree's compiles scheduled", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await open(workspace, LOOSE);
    await compiled(workspace);
    let answered = false;
    await typeEvery(workspace, 20, DELAY / 2, () => {
      if (workspace.compiles.length === 0) {
        void workspace.currentProgram(LOOSE, { debounced: true }).then(() => {
          answered = true;
        });
      }
    });
    expect(answered).toBe(true);
  });

  it("in a standalone tree compiles only the newest version when colour requests for its scripts ask with every key", async () => {
    const workspace = new TestWorkspace();
    for (const uri of [LIBRARY, PARENT, CHILD]) await open(workspace, uri);
    workspace.answerCompiles = true;
    await workspace.compile(LIBRARY, true);
    workspace.answerCompiles = false;
    workspace.compiles.length = 0;
    workspace.compileMs = COMPILE;
    const colours: Promise<any>[] = [];
    const typed = await typeEvery(workspace, 8, DELAY / 2, () => {
      colours.push(workspace.currentProgram(PARENT, { debounced: true }));
      colours.push(workspace.currentProgram(CHILD, { debounced: true }));
    }, PARENT);
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    const latest = typed.at(-1)!.version;
    expect(versionsCompiled(workspace, PARENT)).toEqual([latest]);
    for (const program of await Promise.all(colours)) {
      expect(program?.scripts[PARENT]).toBe(latest);
    }
  });
});

describe("an edit's compile", () => {
  const selectAfterEdit = (workspace: TestWorkspace, line: number) =>
    workspace.selectTextDocument({
      textDocument: { uri: MAIN },
      selectedRange: {
        start: { line, character: 0 },
        end: { line, character: 0 },
      },
      docChanged: true,
      userEvent: true,
    });

  it("starts a debounce after the edit arrives, without waiting for the compiler to answer its update", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    workspace.holdUpdates = true;
    const latest = type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    expect(workspace.compiles[0]!.version).toBe(latest);
    expect(workspace.compiles[0]!.sentVersion).toBe(latest);
    expect(workspace.requests.slice(-2)).toEqual([
      UpdateCompilerDocumentMessage.method,
      CompileProgramMessage.method,
    ]);
  });

  it("counts the debounce from when the editor made the edit", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    type(workspace, MAIN, Date.now() - DELAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);

    workspace.compiles[0]!.answer();
    type(workspace, MAIN, Date.now() + DELAY * 100);
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(workspace.compiles).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(workspace.compiles).toHaveLength(2);
  });

  it("counts the debounce from the edit's arrival in a workspace that keeps its own pace", async () => {
    const workspace = new TestWorkspace();
    workspace.debouncesFromEdit = false;
    await open(workspace);
    type(workspace, MAIN, Date.now() - DELAY);
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(workspace.compiles).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(workspace.compiles).toHaveLength(1);
  });

  it("routes to the selection the editor sent after the edit, which does not go to the compiler ahead of it", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    const latest = type(workspace);
    await selectAfterEdit(workspace, 3);
    expect(workspace.requests).not.toContain(
      SelectCompilerDocumentMessage.method,
    );
    expect(workspace.notifications).toEqual([
      {
        method: SelectedCompilerDocumentMessage.method,
        params: expect.objectContaining({
          selectedRange: expect.objectContaining({
            start: { line: 3, character: 0 },
          }),
          programOutdated: true,
        }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    expect(workspace.compiles[0]!.version).toBe(latest);
    expect(workspace.compiles[0]!.sentVersion).toBe(latest);
    expect(workspace.compiles[0]!.startFrom).toEqual({ file: MAIN, line: 3 });
  });

  it("is answered by the compile already sent for the edit when that compile routes to the selection", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await selectAfterEdit(workspace, 3);
    type(workspace, MAIN, Date.now() - DELAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);
    expect(workspace.compiles[0]!.startFrom).toEqual({ file: MAIN, line: 3 });
    workspace.requests.length = 0;
    await selectAfterEdit(workspace, 3);
    expect(workspace.requests).not.toContain(
      SelectCompilerDocumentMessage.method,
    );
    expect(workspace.notifications.at(-1)?.params.programOutdated).toBe(true);
  });

  it("leaves a selection to the compiler once a compile routing elsewhere has been sent", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    await selectAfterEdit(workspace, 3);
    type(workspace, MAIN, Date.now() - DELAY);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.compiles).toHaveLength(1);
    void selectAfterEdit(workspace, 4);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.requests).toContain(SelectCompilerDocumentMessage.method);
  });

  it("keeps the page on the later selection when the compiler answers an earlier one after it", async () => {
    const workspace = new TestWorkspace();
    await open(workspace);
    workspace.holdSelects = true;
    const first = workspace.selectTextDocument({
      textDocument: { uri: MAIN },
      selectedRange: {
        start: { line: 1, character: 0 },
        end: { line: 1, character: 0 },
      },
      docChanged: false,
      userEvent: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.heldSelects).toHaveLength(1);
    type(workspace);
    await selectAfterEdit(workspace, 3);
    workspace.answerSelects();
    await first;
    const lines = (workspace.notifications ?? []).map(
      (n) => n.params.selectedRange.start.line,
    );
    expect(lines).toEqual([3]);
  });

  it("leaves a selection to the compiler when a compile already answered the edit", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    await open(workspace);
    type(workspace);
    await workspace.compile(MAIN, true);
    expect(workspace.compiles).toHaveLength(1);
    await selectAfterEdit(workspace, 3);
    expect(workspace.requests).toContain(SelectCompilerDocumentMessage.method);
    expect(workspace.notifications.at(-1)?.params.programOutdated).not.toBe(
      true,
    );
    await vi.advanceTimersByTimeAsync(DELAY * 8);
    expect(workspace.compiles).toHaveLength(1);
  });

  it("leaves a selection to the compiler once the compile has returned", async () => {
    const workspace = new TestWorkspace();
    workspace.answerCompiles = true;
    await open(workspace);
    await selectAfterEdit(workspace, 3);
    type(workspace);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(workspace.compiles).toHaveLength(1);
    workspace.requests.length = 0;
    void selectAfterEdit(workspace, 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.requests).toContain(SelectCompilerDocumentMessage.method);
  });
});
