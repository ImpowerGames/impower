import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types/diagnosticTypes";
import { coded, reportText } from "@impower/sparkdown/test/reportText";
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const SECOND = "file:///project/second.sd";
const HIDDEN = "file:///project/.notes/second.sd";
const TOOLS = "file:///project/tools.sdm";
const TOOLS_TEXT = "error('boom')\n";
const RUN_LINE = 'run "tools"\n';
const REST = "scene start\n  Hello.\nend\n";
const BOOM = {
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 13 } },
  message: coded("error-on-line", { raised: "boom" }),
};
const BUDGET = 300_000;

beforeEach(() => {
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function project(runner: string, runLine = RUN_LINE) {
  const workspace = new TestWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  const text = runLine + REST;
  const files = [
    { uri: runner, type: "script", name: "second", ext: "sd", text, version: 1, languageId: "sparkdown" },
    { uri: TOOLS, type: "script", name: "tools", ext: "sdm", text: TOOLS_TEXT, version: 1, languageId: "sparkdown-luau" },
  ];
  workspace.loadConfiguration({ scriptFiles: "**/*.{sd,sdm}" });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  for (const file of files) (workspace as any)._watchedFiles.set(file.uri, file);
  (workspace as any).markProjectLoaded();

  const shown = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as { uri: string }).uri === TOOLS)
      .map(([, params]) => (params as { diagnostics: SparkDiagnostic[] }).diagnostics.map((d) => ({ range: d.range, message: reportText(d) })))
      .at(-1);

  await quietly(() => workspace.openTextDocument({ textDocument: { uri: TOOLS, languageId: "sparkdown-luau", version: 1, text: TOOLS_TEXT } }));
  await quietly(() => workspace.openTextDocument({ textDocument: { uri: runner, languageId: "sparkdown", version: 1, text } }));
  await vi.waitFor(() => expect((workspace as any)._lastPublishedDiagnostics.get(TOOLS)?.owner).toBe("luau-document"), {
    timeout: BUDGET,
  });
  await quietly(() => workspace.compile(runner, true));

  return {
    shown,
    deleteMain: () => quietly(() => workspace.deleteFile(MAIN)),
    closeTools: () => quietly(async () => workspace.closeTextDocument({ textDocument: { uri: TOOLS } })),
    createMain: async (mainText: string) => {
      Object.assign(workspace, {
        getFileText: async () => mainText,
        getFileSrc: async () => MAIN,
        getFileVersion: async () => 1,
        getFileLanguageId: async () => "sparkdown",
      });
      await quietly(async () => {
        await workspace.createFile(MAIN);
        await workspace.compile(runner, true);
      });
    },
    removeRunLine: () =>
      quietly(async () => {
        await workspace.changeTextDocument({
          textDocument: { uri: runner, version: 2 },
          contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } }, text: "" }],
        });
        await workspace.compile(runner, true);
      }),
  };
}

describe("the raised-error message on an open .sdm file (I-4479)", () => {
  it("goes away when the script that ran the file joins a main.sd and stops running it", async () => {
    const { shown, createMain, removeRunLine } = await project(SECOND);
    expect(shown()).toEqual([BOOM]);
    await createMain("scene opening\n  Hi.\nend\n");
    expect(shown()).toEqual([BOOM]);
    await removeRunLine();
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("does not come back when main.sd is deleted and the file is closed", async () => {
    const { shown, createMain, removeRunLine, deleteMain, closeTools } = await project(SECOND);
    await createMain("scene opening\n  Hi.\nend\n");
    await removeRunLine();
    await deleteMain();
    await closeTools();
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("goes away when a script without a main.sd stops running the file", async () => {
    const { shown, removeRunLine } = await project(SECOND);
    expect(shown()).toEqual([BOOM]);
    await removeRunLine();
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("stays while main.sd itself runs the file", async () => {
    const { shown, createMain, removeRunLine } = await project(SECOND);
    await createMain(`${RUN_LINE}scene opening\n  Hi.\nend\n`);
    await removeRunLine();
    expect(shown()).toEqual([BOOM]);
  }, BUDGET);

  it("stays while a script in a hidden folder under main.sd runs the file, and goes away when it stops", async () => {
    const { shown, createMain, removeRunLine } = await project(HIDDEN, 'run "../tools"' + "\n");
    expect(shown()).toEqual([BOOM]);
    await createMain("scene opening\n  Hi.\nend\n");
    expect(shown()).toEqual([BOOM]);
    await removeRunLine();
    expect(shown()).toEqual([]);
  }, BUDGET);
});
