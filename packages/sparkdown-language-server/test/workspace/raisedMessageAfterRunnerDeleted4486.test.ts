import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types/diagnosticTypes";
import { coded, reportText } from "@impower/sparkdown/test/reportText";
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const SECOND = "file:///project/second.sd";
const THIRD = "file:///project/third.sd";
const TOOLS = "file:///project/tools.sdm";
const RUNNER_TEXT = 'run "tools"\nscene start\n  Hello.\nend\n';
const BOOM = {
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 13 } },
  message: coded("error-on-line", { raised: "boom" }),
};
const BUDGET = 300_000;

type Shown = (typeof BOOM)[];

beforeEach(() => {
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function project(runners: string[], toolsText = "error('boom')\n") {
  const workspace = new TestWorkspace(silentConnection);
  Object.assign(workspace, { debouncedCompile: async () => undefined });
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  const files = [
    ...runners.map((uri) => ({
      uri,
      type: "script",
      name: uri.split("/").at(-1)!.replace(".sd", ""),
      ext: "sd",
      text: RUNNER_TEXT,
      version: 1,
      languageId: "sparkdown",
    })),
    { uri: TOOLS, type: "script", name: "tools", ext: "sdm", text: toolsText, version: 1, languageId: "sparkdown-luau" },
  ];
  workspace.loadConfiguration({ scriptFiles: "**/*.{sd,sdm}" });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  for (const file of files) (workspace as any)._watchedFiles.set(file.uri, file);
  (workspace as any).markProjectLoaded();

  const published = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as { uri: string }).uri === TOOLS)
      .map(([, params]) =>
        (params as { diagnostics: SparkDiagnostic[] }).diagnostics.map((d) => ({ range: d.range, message: reportText(d) })),
      );

  await quietly(() =>
    workspace.openTextDocument({ textDocument: { uri: TOOLS, languageId: "sparkdown-luau", version: 1, text: toolsText } }),
  );
  await vi.waitFor(() => expect((workspace as any)._lastPublishedDiagnostics.get(TOOLS)?.owner).toBe("luau-document"), {
    timeout: BUDGET,
  });
  const own = published().at(-1)!;
  for (const runner of runners) await quietly(() => workspace.compile(runner, true));

  return {
    own,
    published,
    shown: () => published().at(-1),
    remove: (...uris: string[]) => quietly(() => Promise.all(uris.map((uri) => workspace.deleteFile(uri)))),
  };
}

describe("the raised-error message on an open .sdm file after a script that ran it is deleted (I-4486)", () => {
  it("goes away with the only script that ran the file", async () => {
    const { shown, remove } = await project([SECOND]);
    expect(shown()).toEqual([BOOM]);
    await remove(SECOND);
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("goes away with the main.sd that ran the file", async () => {
    const { shown, remove } = await project([MAIN]);
    expect(shown()).toEqual([BOOM]);
    await remove(MAIN);
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("stays while another script runs the file, and goes away with the last one", async () => {
    const { shown, remove } = await project([THIRD, SECOND]);
    expect(shown()).toEqual([BOOM]);
    await remove(SECOND);
    expect(shown()).toEqual([BOOM]);
    await remove(THIRD);
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("goes away when every script that ran the file is deleted at once", async () => {
    const { shown, remove } = await project([THIRD, SECOND]);
    expect(shown()).toEqual([BOOM]);
    await remove(SECOND, THIRD);
    expect(shown()).toEqual([]);
  }, BUDGET);

  it("leaves the file's own problems as they were", async () => {
    const { own, shown, remove } = await project([SECOND], "error('boom')\nlocal _a = 1, 2\n");
    expect(own).toEqual([{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 15 } }, message: "Assigning 2 values to 1 variables leaves some values unused" }]);
    expect(shown()).toEqual([...own, BOOM]);
    await remove(SECOND);
    expect(shown()).toEqual(own);
  }, BUDGET);

  it("only clears a .sdm file that is deleted together with its runner", async () => {
    const { published, remove } = await project([SECOND]);
    const count = published().length;
    await remove(TOOLS, SECOND);
    expect(published().slice(count)).toEqual([[]]);
  }, BUDGET);
});
