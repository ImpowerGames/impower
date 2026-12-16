import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { SparkdownWorkspace } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

const { installWorkspaceWorker } = await import(
  "../../src/main/workers/installWorkspaceWorker"
);

const MAIN = "file:///local/main.sd";
const PLAYER_HOLD = 25;

class StandInWorker {
  postMessage() {}
  addEventListener() {}
  removeEventListener() {}
  terminate() {}
}

const createWorkspace = async () => {
  const host = {
    addEventListener() {},
    removeEventListener() {},
    sendResponse() {},
    request: () => new Promise(() => {}),
    sendRequest: () => new Promise(() => {}),
  };
  const { workspace } = installWorkspaceWorker(host as any, Promise.resolve());
  const compiled: number[] = [];
  let version = 1;
  Object.assign(workspace, {
    compilerReady: async () => {},
    sendNotification: async () => {},
    _compilerChannelConnection: {
      sendRequest: async (type: { method: string }, params: any) => {
        if (type.method !== CompileProgramMessage.method) return undefined;
        compiled.push(version);
        const { uri } = params.textDocument;
        return {
          textDocument: params.textDocument,
          program: { summary: true, uri, scripts: { [uri]: version } },
        };
      },
    },
  });
  const edit = (text: string, marks: { acceptsCompletion?: boolean } = {}) => {
    version += 1;
    const at = { line: 0, character: 0 };
    void workspace.changeTextDocument({
      textDocument: { uri: MAIN, version },
      contentChanges: [{ range: { start: at, end: at }, text }],
      changedAt: Date.now(),
      ...marks,
    });
    return version;
  };
  return { workspace, compiled, edit };
};

const { createObjectURL } = URL;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", StandInWorker);
  URL.createObjectURL = () => "blob:worker";
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  URL.createObjectURL = createObjectURL;
});

describe("the wait before an edit compiles in the player (I-3550)", () => {
  it("is 25 ms, while the workspace's own default is 50 ms", async () => {
    class Plain extends SparkdownWorkspace {
      sendRequest(): any {}
      async sendNotification() {}
      async getFileText() { return ""; }
      async getFileSrc() { return ""; }
      async getFileVersion() { return 0; }
      async getFileLanguageId() { return ""; }
    }
    const { workspace } = await createWorkspace();
    expect(Reflect.get(workspace, "_changeCompileDebounceDelay")).toBe(PLAYER_HOLD);
    expect(Reflect.get(new Plain(""), "_changeCompileDebounceDelay")).toBe(50);
  });

  it.each([
    ["a typed key", "a"],
    ["a paste", "[[mia_sad]]"],
  ])("holds %s for 25 ms", async (_name, text) => {
    const { compiled, edit } = await createWorkspace();
    const version = edit(text);
    await vi.advanceTimersByTimeAsync(PLAYER_HOLD - 1);
    expect(compiled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(compiled).toEqual([version]);
  });

  it("is skipped by an accepted suggestion, which the held keys before it join", async () => {
    const { compiled, edit } = await createWorkspace();
    edit("m");
    const version = edit("mia_sad", { acceptsCompletion: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(compiled).toEqual([version]);
    await vi.advanceTimersByTimeAsync(PLAYER_HOLD * 8);
    expect(compiled).toEqual([version]);
  });

  it("returns for the key typed after an accepted suggestion", async () => {
    const { compiled, edit } = await createWorkspace();
    const accepted = edit("mia_sad", { acceptsCompletion: true });
    await vi.advanceTimersByTimeAsync(0);
    const typed = edit(" ");
    await vi.advanceTimersByTimeAsync(PLAYER_HOLD - 1);
    expect(compiled).toEqual([accepted]);
    await vi.advanceTimersByTimeAsync(1);
    expect(compiled).toEqual([accepted, typed]);
  });
});
