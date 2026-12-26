import { withinLimit } from "@impower/sparkdown/src/typecheck/withinLimit";
import { HeldAnalysis } from "@impower/sparkdown/test/typecheck/heldAnalysis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const LIMIT = 300_000;
const WAIT = { timeout: 60_000 };
const MAIN = "file:///project/main.sd";
const SECOND = "file:///project/second.sd";
const TOOLS = "file:///project/tools.luau";
const scene = (...lines: string[]) =>
  ["---", "typecheck: strict", "---", "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");
const TEXT = scene("Hello.", 'local n: number = "text"');
const MISMATCH = "Expected this to be 'number', but got 'string'";

let held: HeldAnalysis;
let checkDeadlineMs: number;
let maxPrograms: number;
const live: TypedWorkspace[] = [];

class TypedWorkspace extends TestWorkspace {
  protected override _mirrorDocumentTexts = true;

  protected override get typeAnalysis() {
    return { backend: held.backend, checkDeadlineMs, queryWaitMs: 60_000, maxPrograms };
  }

  readonly published: { uri: string; version?: number; diagnostics: { message: string; range: { start: { line: number } } }[] }[] = [];

  readonly announced: string[] = [];

  override async sendNotification(method: string, params: any): Promise<void> {
    if (method === "$/sparkdown/didCheckTypes") this.announced.push(params.uri);
    if (method === "textDocument/publishDiagnostics") this.published?.push(structuredClone(params));
  }

  warnings(uri = MAIN): string[] | undefined {
    return this.published
      .filter((sent) => sent.uri === uri)
      .at(-1)
      ?.diagnostics.map(({ range, message }) => `${range.start.line}: ${message}`);
  }
}

beforeEach(() => {
  vi.stubGlobal("self", globalThis);
  held = new HeldAnalysis();
  checkDeadlineMs = 60_000;
  maxPrograms = 4;
});

afterEach(async () => {
  await Promise.all(live.splice(0).map((workspace) => workspace.worker.typeChecks?.dispose()));
  vi.unstubAllGlobals();
});

async function open(texts: Record<string, string>, opened: string = MAIN) {
  const workspace = new TypedWorkspace(silentConnection);
  live.push(workspace);
  const files = Object.entries(texts).map(([uri, text]) => {
    const [, name, ext] = /([^/]+)\.(\w+)$/.exec(uri)!;
    return { uri, type: "script", name, ext, text, version: 1, languageId: ext === "sd" ? "sparkdown" : "sparkdown-luau" };
  });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  (workspace as any).markProjectLoaded();
  Object.assign(workspace as any, { _scriptFilePattern: /\.(sd|luau)$/ });
  for (const file of files) (workspace as any)._watchedFiles.set(file.uri, file);
  const { languageId, text } = files.find(({ uri }) => uri === opened)!;
  await quietly(() => workspace.openTextDocument({ textDocument: { uri: opened, languageId, version: 1, text } }));
  return workspace;
}

function type(workspace: TypedWorkspace, version: number, line: number, text: string, uri = MAIN, [from, to] = [0, 0]) {
  const range = { start: { line, character: from! }, end: { line, character: to! } };
  return quietly(() => workspace.changeTextDocument({ textDocument: { uri, version }, contentChanges: [{ range, text }] }));
}

const compiled = (workspace: TypedWorkspace, version: number) =>
  vi.waitFor(() => expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(version), WAIT);

describe("type warnings that follow a compile (I-914)", () => {
  it("shows a value that does not fit what a type function returns", async () => {
    const text = [
      "---",
      "typecheck: strict",
      "---",
      "type function pick(kind)",
      "  return types.unionof(kind, types.singleton(nil))",
      "end",
      "scene start",
      '  local fits: pick<string> = "four"',
      "  local chosen: pick<string> = 4",
      "end",
      "",
    ].join("\n");
    const workspace = await open({ [MAIN]: text });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual(["8: Expected this to be 'string?', but got 'number'"]), WAIT);
  }, LIMIT);

  it("shows them after the program, moves them with an edit, and replaces them with the next check", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);

    held.hold("check-units");
    await type(workspace, 2, 4, '  local m: number = "text"\n');
    await compiled(workspace, 2);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    expect(workspace.warnings()).toEqual([`6: ${MISMATCH}`]);
    held.release();
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`4: ${MISMATCH}`, `6: ${MISMATCH}`]), WAIT);
  }, LIMIT);

  it("shows a definition's wrong value in every mode but `nocheck`, and follows its edits (I-411)", async () => {
    const source = (mode: string) => ["---", `typecheck: ${mode}`, "---", "define hero {", '  hp: number = "x"', "}", "scene start", "  Hello.", "end", ""].join("\n");
    const workspace = await open({ [MAIN]: source("nonstrict") });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`4: ${MISMATCH}`]), WAIT);
    await type(workspace, 2, 3, "\n");
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    await type(workspace, 3, 5, "1", MAIN, [15, 18]);
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([]), WAIT);
    await type(workspace, 4, 5, '"y"', MAIN, [15, 16]);
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    await type(workspace, 5, 1, "nocheck", MAIN, [11, 20]);
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([]), WAIT);
    await type(workspace, 6, 1, "strict", MAIN, [11, 18]);
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
  }, LIMIT);

  it("ignores the answer to a program that a newer one replaced", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    held.hold("check-units");
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), WAIT);
    await type(workspace, 2, 5, "1", MAIN, [20, 26]);
    await compiled(workspace, 2);
    const before = workspace.published.length;
    held.release();
    expect(await quietly(() => workspace.typeAt(MAIN, { line: 3, character: 8 }))).toEqual({ status: "none" });
    expect(workspace.published.slice(before).flatMap(({ diagnostics }) => diagnostics)).toEqual([]);
    expect(workspace.warnings()).toEqual([]);
  }, LIMIT);

  it("drops the moved warnings when the check is stopped, and says so instead", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    await (workspace.worker.typeChecks as any).dispose();
    held.refusal = "gone";
    await type(workspace, 2, 4, "  Another line.\n");
    await vi.waitFor(
      () => expect(workspace.warnings()).toEqual(["0: Types could not be checked, because the type checker did not load: gone"]),
      WAIT,
    );
    held.refusal = undefined;
    await type(workspace, 3, 4, "  One more line.\n");
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`7: ${MISMATCH}`]), WAIT);
  }, LIMIT);

  it("checks the program again after its compiler restarts, and ignores the stopped worker's answer", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    held.hold("check-units");
    await type(workspace, 2, 5, "1", MAIN, [20, 26]);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    const stopped = workspace.worker.typeChecks;
    await type(workspace, 3, 4, '  local m: number = "text"\n');
    await quietly(() => workspace.restartCompiler());
    await compiled(workspace, 3);
    held.release();
    expect(await quietly(() => workspace.typeAt(MAIN, { line: 4, character: 8 }))).toMatchObject({ status: "ok", type: "number" });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`4: ${MISMATCH}`]), WAIT);
    await stopped?.dispose();
  }, LIMIT);

  it("clears the warnings of a script that is deleted, though its check had not answered", async () => {
    const workspace = await open({ [MAIN]: scene("Hello."), [SECOND]: scene('local n: number = "text"').replace("start", "second") });
    await vi.waitFor(() => expect(workspace.warnings(SECOND)).toEqual([`4: ${MISMATCH}`]), WAIT);
    held.hold("check-units");
    await type(workspace, 2, 4, "  local seen = 1\n");
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    await quietly(() => workspace.deleteFile(SECOND));
    held.release();
    await vi.waitFor(() => expect(workspace.program(MAIN)?.scripts[SECOND]).toBeUndefined(), WAIT);
    await quietly(() => workspace.typeAt(MAIN, { line: 3, character: 8 }));
    expect(workspace.warnings(SECOND)).toEqual([]);
  }, LIMIT);

  it("keeps an open Luau file's warnings on their lines while it is edited", async () => {
    const workspace = await open({ [MAIN]: scene("Hello."), [TOOLS]: '--!strict\nlocal n: number = "text"\n' }, TOOLS);
    await vi.waitFor(() => expect(workspace.warnings(TOOLS)).toEqual([`1: ${MISMATCH}`]), WAIT);
    const before = workspace.published.length;
    await type(workspace, 2, 0, "\nlocal first = 1", TOOLS, [9, 9]);
    await vi.waitFor(() => expect(workspace.warnings(TOOLS)).toEqual([`2: ${MISMATCH}`]), WAIT);
    const lines = workspace.published.slice(before).filter(({ uri }) => uri === TOOLS).map(({ diagnostics }) => diagnostics.length);
    expect(lines.every((count) => count === 1)).toBe(true);
  }, LIMIT);

  it("shows the warnings of every open Luau file when there are more of them than workers", async () => {
    maxPrograms = 1;
    const tools = [1, 2, 3].map((n) => `file:///project/tool${n}.luau`);
    const text = '--!strict\nlocal n: number = "text"\n';
    const workspace = await open({ [MAIN]: scene("Hello."), ...Object.fromEntries(tools.map((uri) => [uri, text])) }, tools[0]);
    for (const uri of tools.slice(1)) {
      await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown-luau", version: 1, text } }));
    }
    await vi.waitFor(() => expect(tools.map((uri) => workspace.warnings(uri))).toEqual(tools.map(() => [`1: ${MISMATCH}`])), WAIT);
  }, LIMIT);

  it("waits for the check of the edited text before it answers a type", async () => {
    const workspace = await open({ [MAIN]: scene("local n = 1") });
    expect(await quietly(() => workspace.typeAt(MAIN, { line: 4, character: 8 }))).toMatchObject({ status: "ok", type: "number" });
    await type(workspace, 2, 4, '"a"', MAIN, [12, 13]);
    expect(await quietly(() => workspace.typeAt(MAIN, { line: 4, character: 8 }))).toMatchObject({ status: "ok", type: "string" });
  }, LIMIT);
});

describe("the checker's completions through the workspace (I-4050)", () => {
  const PLACE = { line: 5, character: 10 };
  const offered = async (workspace: TypedWorkspace) => {
    const answer = await quietly(() => workspace.completionsAt(MAIN, PLACE));
    return answer.status === "ok" ? answer.entries.map(({ name }) => name) : answer.status;
  };

  it("answers for the edited text, and says that it is outdated while that text is checked", async () => {
    const workspace = await open({ [MAIN]: scene("local place = { size = 1 }", "& place.") });
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["size"]), WAIT);
    held.hold("check-units");
    await type(workspace, 2, 4, "name", MAIN, [18, 22]);
    await compiled(workspace, 2);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    expect(await offered(workspace)).toBe("outdated");
    held.release();
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["name"]), WAIT);
  }, LIMIT);

  it("answers without a wait until a check has ended, and then announces the checked text once (I-596)", async () => {
    held.hold("check-units");
    const workspace = await open({ [MAIN]: scene("local place = { size = 1 }", "& place.") });
    const atOnce = () => Promise.race([offered(workspace), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
    expect(await atOnce()).toBe("outdated");
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), WAIT);
    expect(await atOnce()).toBe("outdated");
    expect(workspace.announced).toEqual([]);
    held.release();
    await vi.waitFor(() => expect(workspace.announced).toEqual([MAIN]), WAIT);
    expect(await offered(workspace)).toEqual(["size"]);
    await type(workspace, 2, 4, "name", MAIN, [18, 22]);
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["name"]), WAIT);
  }, LIMIT);

  it("announces the edited text, not the text before it, when a list went out without types (I-596)", async () => {
    const workspace = await open({ [MAIN]: scene("local place = { size = 1 }", "& place.") });
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["size"]), WAIT);
    await vi.waitFor(() => expect(workspace.warnings()).toBeDefined(), WAIT);
    workspace.announced.length = 0;
    held.hold("check-units");
    await type(workspace, 2, 4, "name", MAIN, [18, 22]);
    await compiled(workspace, 2);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    expect(await offered(workspace)).toBe("outdated");
    await type(workspace, 3, 4, "length", MAIN, [18, 22]);
    expect(workspace.announced).toEqual([]);
    held.release();
    await vi.waitFor(() => expect(workspace.announced).toEqual([MAIN]), WAIT);
    expect(await offered(workspace)).toEqual(["length"]);
    expect(workspace.announced).toEqual([MAIN]);
  }, LIMIT);

  it("says that it is outdated while the edited text waits for its compile", async () => {
    const workspace = await open({ [MAIN]: scene("local place = { size = 1 }", "& place.") });
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["size"]), WAIT);
    workspace.page.hold();
    const edited = type(workspace, 2, 4, "name", MAIN, [18, 22]);
    const answer = offered(workspace);
    try {
      expect((await withinLimit(answer, 20_000)) ?? "no answer while the compile was held").toBe("outdated");
      expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(1);
    } finally {
      workspace.page.release();
    }
    await edited;
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["name"]), WAIT);
  }, LIMIT);

  it("says that it is outdated when the text is edited while the question waits (I-596)", async () => {
    const workspace = await open({ [MAIN]: scene("local place = { size = 1 }", "& place.") });
    await vi.waitFor(async () => expect(await offered(workspace)).toEqual(["size"]), WAIT);
    workspace.page.hold();
    const first = type(workspace, 2, 4, "name", MAIN, [18, 22]);
    const answer = quietly(() => workspace.typeAt(MAIN, { line: 4, character: 9 }));
    const second = type(workspace, 3, 4, "  Hello again.\n");
    workspace.page.release();
    await Promise.all([first, second]);
    await compiled(workspace, 3);
    expect(await answer).toEqual({ status: "outdated" });
  }, LIMIT);

  it("has no answer for a document that the workspace does not hold", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    expect(await quietly(() => workspace.completionsAt("file:///project/gone.sd", PLACE))).toEqual({ status: "outdated" });
    expect(await quietly(() => workspace.typeAt("file:///project/gone.sd", PLACE))).toEqual({ status: "outdated" });
  }, LIMIT);
});
