import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { silentConnection, TestWorkspace } from "./languageServerWorker";

vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));

const uri = "file:///project/main.sd";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("holds an edit 50 ms from its arrival in the language server, whenever the editor made it (I-3550)", async () => {
  const workspace = new TestWorkspace(silentConnection);
  const requests: string[] = [];
  Object.assign(workspace, {
    compilerReady: async () => {},
    _compilerChannelConnection: {
      sendRequest: (type: { method: string }) => {
        requests.push(type.method);
        return new Promise(() => {});
      },
    },
  });
  const compiles = () => requests.filter((method) => method === CompileProgramMessage.method).length;
  const at = { line: 0, character: 0 };
  void workspace.changeTextDocument({
    textDocument: { uri, version: 2 },
    contentChanges: [{ range: { start: at, end: at }, text: "a" }],
    changedAt: Date.now() - 40,
  });
  await vi.advanceTimersByTimeAsync(49);
  expect(compiles()).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(compiles()).toBe(1);
});
