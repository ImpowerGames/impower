import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";
import { coded } from "@impower/sparkdown/test/reportText";

const MAIN = "file:///project/main.sd";

type Position = { line: number; character: number };
type Published = {
  uri: string;
  version?: number;
  diagnostics: { range: { start: Position; end: Position }; message: string | { value: string } }[];
};

const LAYOUT = 'layout form {\n  text "Hi"\n}\n';
const AFTER = "scene start\n  Go.\nend\n";
const OUTSIDE = `if true then\nend\n${LAYOUT}${AFTER}`;
const INSIDE = `if true then\n${LAYOUT}end\n${AFTER}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

async function open(text: string) {
  vi.stubGlobal("self", globalThis);
  const workspace = new TestWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const file = { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" };
  await quietly(() => workspace.loadCompiler({ files: [file], workspace: "file:///project" } as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  (workspace as any)._watchedFiles.set(MAIN, file);
  const compiled = vi.spyOn(workspace, "onCompiledTextDocument");
  const about = async (version: number, change: () => unknown) => {
    const before = compiled.mock.calls.length;
    await quietly(change as () => Promise<unknown>);
    await vi.waitFor(() => expect(compiled.mock.calls.length).toBeGreaterThan(before), { timeout: 20_000 });
    const latest = () =>
      sent.mock.calls
        .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === MAIN)
        .map(([, params]) => params as Published)
        .at(-1);
    await vi.waitFor(() => expect(latest()?.version).toBe(version), { timeout: 20_000 });
    return latest()!
      .diagnostics.map(({ range, message }) => ({
        at: `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`,
        message: typeof message === "string" ? message : message.value,
      }))
      .filter(({ message }) => message.includes("layout"));
  };
  const opened = await about(1, () =>
    workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } }),
  );
  return { workspace, about, opened };
}

describe("the language server publishes one error for a declaration in a story block (I-1530)", () => {
  it("shows it on the keyword, and follows the declaration out of the block and back", async () => {
    const error = {
      at: "1:0-1:6",
      message: coded("declaration-inside-if-block", { block: "if", declaration: "layout" }),
    };
    const { workspace, about, opened } = await open(INSIDE);
    expect(opened).toEqual([error]);
    const replaceAll = (version: number, text: string, from: Position, to: Position) =>
      about(version, () =>
        workspace.changeTextDocument({
          textDocument: { uri: MAIN, version },
          contentChanges: [{ range: { start: from, end: to }, text }],
        }),
      );
    const [start, end] = [{ line: 1, character: 0 }, { line: 5, character: 0 }];
    expect(await replaceAll(2, OUTSIDE.split("\n").slice(1, 5).join("\n") + "\n", start, end)).toEqual([]);
    expect(await replaceAll(3, INSIDE.split("\n").slice(1, 5).join("\n") + "\n", start, end)).toEqual([error]);
  }, 600_000);
});
