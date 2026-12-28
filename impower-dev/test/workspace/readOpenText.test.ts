import {
  onProtocolRequest,
  sendProtocolMessage,
} from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ReadEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ReadEditorMessage";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import { afterEach, expect, it, vi } from "vitest";
import WorkspaceWindow from "../../src/modules/spark-editor/workspace/WorkspaceWindow";

const URI = "file:///project/main.sd";
const TYPED = "store gold = 1\nscene start\nend\n";
const SAVED = "scene start\nend\n";
const START = { line: 0, character: 0 };

let win: WorkspaceWindow | undefined;
let stop = () => {};

const close = () =>
  sendProtocolMessage(
    DidCloseTextDocumentMessage.type.notification({ textDocument: { uri: URI } }),
  );

afterEach(() => {
  close();
  stop();
  win?.dispose();
  win = undefined;
});

it("reads an open script from its editor and a closed one from its file", async () => {
  const getFileText = vi.fn(async () => SAVED);
  const read = vi.fn();
  win = new WorkspaceWindow({
    fs: { getLoadedProjectId: () => "project", getFileText },
  } as unknown as ConstructorParameters<typeof WorkspaceWindow>[0]);
  stop = onProtocolRequest(ReadEditorMessage.type, (message) => {
    read();
    return ReadEditorMessage.type.response(message.id, {
      textDocument: { uri: URI, version: 2, text: TYPED },
      selection: { start: START, end: START },
      caret: START,
      coordinates: null,
    });
  });

  expect(await win.readText(URI)).toBe(SAVED);
  expect(read).not.toHaveBeenCalled();

  sendProtocolMessage(
    DidOpenTextDocumentMessage.type.notification({
      textDocument: { uri: URI, languageId: "sparkdown", version: 1, text: SAVED },
    }),
  );
  getFileText.mockClear();
  expect(await win.readText(URI)).toBe(TYPED);
  expect(getFileText).not.toHaveBeenCalled();

  close();
  expect(await win.readText(URI)).toBe(SAVED);
});
