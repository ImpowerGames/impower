import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { report } from "@impower/sparkdown/src/compiler/diagnostics";
import entries from "@impower/sparkdown/src/typecheck/ProgramTypeChecks.diagnostics";
import { withinLimit } from "@impower/sparkdown/src/typecheck/withinLimit";
import { HeldAnalysis } from "@impower/sparkdown/test/typecheck/heldAnalysis";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const LIMIT = 300_000;
const WAIT = { timeout: 60_000 };
const MAIN = "file:///project/main.sd";
const SECOND = "file:///project/second.sd";
const TOOLS = "file:///project/tools.sdm";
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
  await Promise.all(live.splice(0).map((workspace) => workspace.disposeWorkers()));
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
  Object.assign(workspace as any, { _scriptFilePattern: /\.(sd|sdm)$/ });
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

  it("keeps them for a compile whose edit arrived as the whole document (I-4556)", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    held.hold("check-units");
    const text = scene("Hello.", "local m: number = 1", 'local n: number = "text"');
    await quietly(() => workspace.changeTextDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [{ text }] }));
    await compiled(workspace, 2);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    expect(workspace.warnings()).toEqual([`6: ${MISMATCH}`]);
    held.release();
  }, LIMIT);

  it("keeps them on the line being typed until the check of that text answers (I-4557)", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    const before = workspace.published.length;
    held.hold("check-units");
    await type(workspace, 2, 5, "a", MAIN, [25, 25]);
    await compiled(workspace, 2);
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), WAIT);
    expect(workspace.published.slice(before).map(({ diagnostics }) => diagnostics.length)).not.toContain(0);
    expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]);
    held.release();
    await type(workspace, 3, 5, "1", MAIN, [20, 27]);
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([]), WAIT);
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
      () => expect(workspace.warnings()).toEqual([`0: ${report(entries["unloaded-type-checker"], { failure: "gone" }).message.value}`]),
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
    const tools = [1, 2, 3].map((n) => `file:///project/tool${n}.sdm`);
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
    const now = performance.now.bind(performance);
    const time = vi.spyOn(performance, "now").mockImplementation(() => now() + 501);
    held.release();
    await vi.waitFor(() => expect(workspace.announced).toEqual([MAIN]), WAIT);
    time.mockRestore();
    expect(await offered(workspace)).toEqual(["size"]);
    await type(workspace, 2, 4, "name", MAIN, [18, 22]);
    expect(await atOnce()).toBe("waited");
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

  describe("in every script of a project (I-596)", () => {
    const ALONE = "file:///project/alone.sd";
    const RENAMED = "file:///project/renamed.sd";
    const typed = (field: string, name = "start") => scene(`local place = { ${field} = 1 }`, "& place.").replace("start", name);
    const LUAU_PLACE = { line: 2, character: 6 };
    const listed = async (workspace: TypedWorkspace, uri: string, place = PLACE) => {
      const answer = await quietly(() => workspace.completionsAt(uri, place));
      return answer.status === "ok" ? answer.entries.map(({ name }) => name) : answer.status;
    };
    const lists = (workspace: TypedWorkspace, uri: string, names: string[], place = PLACE) =>
      vi.waitFor(async () => expect(await listed(workspace, uri, place)).toEqual(names), WAIT);
    const openToo = (workspace: TypedWorkspace, uri: string, text: string) =>
      quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text } }));

    it("answers in a script beside `main.sd` when it is opened, edited, and when only `main.sd` is edited", async () => {
      const main = typed("size");
      const workspace = await open({ [MAIN]: main, [SECOND]: typed("count", "second") }, SECOND);
      await lists(workspace, SECOND, ["count"]);
      await type(workspace, 2, 4, "score", SECOND, [18, 23]);
      await lists(workspace, SECOND, ["score"]);
      await openToo(workspace, MAIN, main);
      await type(workspace, 2, 4, "length", MAIN, [18, 22]);
      await lists(workspace, MAIN, ["length"]);
      await lists(workspace, SECOND, ["score"]);
    }, LIMIT);

    it("answers in a script whose `main.sd` is deleted, from its next letter on", async () => {
      const workspace = await open({ [MAIN]: typed("size"), [SECOND]: typed("count", "second") }, SECOND);
      await lists(workspace, SECOND, ["count"]);
      await quietly(() => workspace.deleteFile(MAIN));
      await type(workspace, 2, 4, "score", SECOND, [18, 23]);
      await lists(workspace, SECOND, ["score"]);
    }, LIMIT);

    it("answers in a script that is opened after the first check", async () => {
      const second = typed("count", "second");
      const workspace = await open({ [MAIN]: typed("size"), [SECOND]: second });
      await lists(workspace, MAIN, ["size"]);
      await openToo(workspace, SECOND, second);
      await lists(workspace, SECOND, ["count"]);
    }, LIMIT);

    it("answers in a script that has no `main.sd`", async () => {
      const workspace = await open({ [ALONE]: typed("size") }, ALONE);
      await lists(workspace, ALONE, ["size"]);
      await type(workspace, 2, 4, "name", ALONE, [18, 22]);
      await lists(workspace, ALONE, ["name"]);
    }, LIMIT);

    it.each<[string, Record<string, string>]>([
      ["without a `main.sd`", {}],
      ["that no script reads", { [MAIN]: typed("count") }],
      ["that a script reads", { [MAIN]: 'run "tools"\n' }],
    ])("answers in a Luau file %s, also for the letter just typed", async (_name, others) => {
      const text = "--!strict\nlocal place = { size = 1 }\nplace.\n";
      const workspace = await open({ ...others, [TOOLS]: text }, TOOLS);
      const typeOfPlace = () => quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 8 }));
      await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
      await type(workspace, 2, 1, "name", TOOLS, [16, 20]);
      expect(await typeOfPlace()).toMatchObject({ status: "ok" });
      await lists(workspace, TOOLS, ["name"], LUAU_PLACE);
    }, LIMIT);

    it.each([[true], [false]])("compiles a Luau file once for its last letter and shows its warnings, with the types asked for: %s", async (asks) => {
      const line = "local n: number = 1";
      const workspace = await open({ [MAIN]: typed("count"), [TOOLS]: `--!strict\n${line}\n` }, TOOLS);
      await vi.waitFor(() => expect(workspace.warnings(TOOLS)).toEqual([]), WAIT);
      const compiles = vi.spyOn(workspace, "publishLuauDocument");
      const letters = [..."5 .. true"];
      const edits = letters.map((letter, index) =>
        type(workspace, index + 2, 1, letter, TOOLS, [line.length + index, line.length + index]),
      );
      await Promise.all(edits);
      const last = letters.length + 1;
      if (asks) {
        expect(await quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }))).toMatchObject({ status: "ok", type: "number" });
      }
      await vi.waitFor(() => expect(workspace.published.findLast(({ uri, diagnostics }) => uri === TOOLS && diagnostics.length > 0)?.version).toBe(last), WAIT);
      expect(workspace.warnings(TOOLS)).toEqual([expect.stringContaining("1: ")]);
      expect((workspace as any)._luauDocumentCompiles.size).toBe(0);
      expect(compiles).toHaveBeenCalledTimes(1);
    }, LIMIT);

    it("does not queue a Luau file's compiles while an author types and asks for every letter", async () => {
      const line = "local n = 1";
      const workspace = await open({ [TOOLS]: `--!strict\n${line}\n` }, TOOLS);
      await vi.waitFor(() => expect(workspace.warnings(TOOLS)).toEqual([]), WAIT);
      const compiles = vi.spyOn(workspace, "publishLuauDocument");
      workspace.page.hold();
      const waiting: Promise<unknown>[] = [];
      for (let index = 0; index < 6; index++) {
        waiting.push(type(workspace, index + 2, 1, "0", TOOLS, [line.length + index, line.length + index]));
        waiting.push(quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 })));
      }
      const last = waiting.at(-1);
      workspace.page.release();
      await Promise.all(waiting);
      expect(await last).toMatchObject({ status: "ok", type: "number" });
      expect(compiles.mock.calls.length).toBeLessThanOrEqual(2);
    }, LIMIT);

    it.each([
      ["a script", MAIN, typed("size"), PLACE, 4, [18, 22]],
      ["a Luau file", TOOLS, "--!strict\nlocal place = { size = 1 }\nplace.\n", LUAU_PLACE, 1, [16, 20]],
    ] as const)("does not wait in %s whose last check took longer than the limit, until a check is fast again", async (_name, uri, text, place, line, columns) => {
      const workspace = await open({ [uri]: text }, uri);
      let clock = 0;
      const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
      const atOnce = () => Promise.race([listed(workspace, uri, place), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
      let version = 1;
      const check = async (field: string, milliseconds: number, whileChecking?: () => Promise<void>) => {
        const checks = held.count("check-units");
        held.hold("check-units");
        await type(workspace, ++version, line, field, uri, [...columns]);
        await whileChecking?.();
        await vi.waitFor(() => expect(held.count("check-units")).toBe(checks + 1), WAIT);
        await whileChecking?.();
        clock += milliseconds;
        held.release();
        await lists(workspace, uri, [field], place);
      };
      try {
        await lists(workspace, uri, ["size"], place);
        await check("name", 501, async () => expect(await atOnce()).toBe("waited"));
        await check("wide", 500, async () => expect(await atOnce()).toBe("outdated"));
        await check("long", 0, async () => expect(await atOnce()).toBe("waited"));
      } finally {
        time.mockRestore();
      }
    }, LIMIT);

    describe("whichever program answers for a file", () => {
      const LUAU_MOVED = "file:///project/moved.sdm";
      const NESTED_MAIN = "file:///project/part/main.sd";
      const NESTED_LUAU = "file:///project/part/tools.sdm";
      const NESTED_SECOND = "file:///project/part/second.sd";
      const HIDDEN = "file:///project/.notes/second.sd";
      const NESTED_HIDDEN = "file:///project/part/.notes/second.sd";
      const FIRST = "file:///project/first.sd";
      const LUAU = "--!strict\nlocal place = { size = 1 }\nplace.\n";
      const LUAU_AGAIN = "--!strict\nlocal place = { seen = 1 }\nplace.\n";
      const RUN = 'run "tools"';
      const reads = (name: string, run = RUN, line = "local n = 1") =>
        ["---", "typecheck: strict", "---", run, `scene ${name}`, `  ${line}`, "end", ""].join("\n");
      const FIELDS = ["name", "wide", "long", "deep"];

      const readBy = (workspace: TypedWorkspace, program: string, uri: string, isRead = true) =>
        vi.waitFor(() => {
          const { program: held } = (workspace as any).getProgramState(program);
          expect(held?.uri).toBe(program);
          expect(held.scripts[uri] !== undefined).toBe(isRead);
        }, WAIT);
      const version = (workspace: TypedWorkspace, uri: string) => (workspace as any)._documentVersions.get(uri) as number;
      const writeRun = (workspace: TypedWorkspace, uri: string, run: string, before: string) =>
        type(workspace, version(workspace, uri) + 1, 3, run, uri, [0, before.length]);
      const onDisk = (workspace: TypedWorkspace, uri: string, text: string) => {
        const [, name, ext] = /([^/]+)\.(\w+)$/.exec(uri)!;
        const languageId = ext === "sd" ? "sparkdown" : "sparkdown-luau";
        (workspace as any).loadFile = async () => ({ uri, type: "script", name, ext, text, version: 1, languageId });
      };
      const restore = async (workspace: TypedWorkspace, uri: string, text: string) => {
        onDisk(workspace, uri, text);
        await quietly(() => workspace.createFile(uri));
      };
      const compiling = async (workspace: TypedWorkspace, compile: () => Promise<unknown>) => {
        const send = workspace.page.sendRequest.bind(workspace.page) as (...request: unknown[]) => Promise<unknown>;
        let answer!: () => void;
        const answered = new Promise<void>((resolve) => (answer = resolve));
        const requests = vi.spyOn(workspace.page, "sendRequest").mockImplementationOnce((async (...request: unknown[]) => {
          const reply = await send(...request);
          await answered;
          return reply;
        }) as never);
        const running = quietly(compile);
        await vi.waitFor(() => expect(requests).toHaveBeenCalled(), WAIT);
        return async () => {
          answer();
          await running;
        };
      };
      const reopen = async (workspace: TypedWorkspace, uri: string, text: string) => {
        await workspace.closeTextDocument({ textDocument: { uri } });
        onDisk(workspace, uri, text);
        await quietly(() => workspace.changeFile(uri));
        await openToo(workspace, uri, text);
      };

      const editMain = async (workspace: TypedWorkspace, line: number, text: string, columns: [number, number]) => {
        const next = version(workspace, MAIN) + 1;
        await type(workspace, next, line, text, MAIN, columns);
        await vi.waitFor(() => {
          expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(next);
          expect((workspace as any).typeWarnings.expects(MAIN)).toBe(false);
        }, WAIT);
      };
      const deleteThenClose = async (workspace: TypedWorkspace, uri: string, text: string) => {
        await quietly(() => workspace.deleteFile(uri));
        await workspace.closeTextDocument({ textDocument: { uri } });
        await restore(workspace, uri, text);
        await openToo(workspace, uri, text);
      };

      type Case = {
        name: string;
        listed?: string | false;
        files: Record<string, string>;
        opened: string;
        change?: (workspace: TypedWorkspace) => Promise<unknown>;
        asked?: string;
        answers: string;
      };
      const luauCases: Case[] = [
        { name: "nothing reads it", files: { [TOOLS]: LUAU }, opened: TOOLS, answers: TOOLS },
        { name: "`main.sd` does not read it", files: { [MAIN]: reads("start", ""), [TOOLS]: LUAU }, opened: TOOLS, answers: TOOLS },
        { name: "`main.sd` reads it", files: { [MAIN]: reads("start"), [TOOLS]: LUAU }, opened: TOOLS, answers: MAIN },
        { name: "`main.sd` reads it and has an error", files: { [MAIN]: reads("start", RUN, "local = 3"), [TOOLS]: LUAU }, opened: TOOLS, answers: MAIN },
        {
          name: "`main.sd` begins to read it",
          files: { [MAIN]: reads("start", ""), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await openToo(workspace, MAIN, reads("start", ""));
            await writeRun(workspace, MAIN, RUN, "");
            await readBy(workspace, MAIN, TOOLS);
          },
          answers: MAIN,
        },
        {
          name: "`main.sd` stops reading it",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await openToo(workspace, MAIN, reads("start"));
            await writeRun(workspace, MAIN, "", RUN);
            await readBy(workspace, MAIN, TOOLS, false);
          },
          answers: TOOLS,
        },
        {
          name: "`main.sd` is deleted",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => quietly(() => workspace.deleteFile(MAIN)),
          answers: TOOLS,
        },
        {
          name: "`main.sd` is renamed",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await quietly(() => workspace.deleteFile(MAIN));
            await restore(workspace, FIRST, reads("start"));
            await openToo(workspace, FIRST, reads("start"));
            await readBy(workspace, FIRST, TOOLS);
          },
          answers: FIRST,
        },
        {
          name: "`main.sd` is renamed while it is compiled",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            const finish = await compiling(workspace, () => workspace.compile(MAIN, true));
            await quietly(() => workspace.deleteFile(MAIN));
            await finish();
            await restore(workspace, FIRST, reads("start"));
            await openToo(workspace, FIRST, reads("start"));
            await readBy(workspace, FIRST, TOOLS);
          },
          answers: FIRST,
        },
        {
          name: "`main.sd` is deleted and restored",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await quietly(() => workspace.deleteFile(MAIN));
            await restore(workspace, MAIN, reads("start"));
            await openToo(workspace, MAIN, reads("start"));
            await readBy(workspace, MAIN, TOOLS);
          },
          answers: MAIN,
        },
        {
          name: "it is closed, changed on disk and opened again, and nothing reads it",
          files: { [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => reopen(workspace, TOOLS, LUAU_AGAIN),
          listed: "seen",
          answers: TOOLS,
        },
        {
          name: "its text is replaced while it is compiled",
          files: { [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            const finish = await compiling(workspace, () => workspace.publishLuauDocument(TOOLS));
            await reopen(workspace, TOOLS, LUAU_AGAIN);
            await finish();
          },
          listed: "seen",
          answers: TOOLS,
        },
        {
          name: "it is deleted, then closed, and restored with another text",
          files: { [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => deleteThenClose(workspace, TOOLS, LUAU_AGAIN),
          listed: "seen",
          answers: TOOLS,
        },
        {
          name: "it is closed, changed on disk and opened again, and `main.sd` reads it",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => reopen(workspace, TOOLS, LUAU_AGAIN),
          listed: false,
          answers: MAIN,
        },
        {
          name: "it is renamed",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await workspace.closeTextDocument({ textDocument: { uri: TOOLS } });
            await quietly(() => workspace.deleteFile(TOOLS));
            await restore(workspace, LUAU_MOVED, LUAU);
            await openToo(workspace, LUAU_MOVED, LUAU);
          },
          asked: LUAU_MOVED,
          answers: LUAU_MOVED,
        },
        {
          name: "it is deleted and restored",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await workspace.closeTextDocument({ textDocument: { uri: TOOLS } });
            await quietly(() => workspace.deleteFile(TOOLS));
            await restore(workspace, TOOLS, LUAU_AGAIN);
            await openToo(workspace, TOOLS, LUAU_AGAIN);
            await readBy(workspace, MAIN, TOOLS);
          },
          listed: "seen",
          answers: MAIN,
        },
        {
          name: "it is deleted and opened again without being closed",
          files: { [TOOLS]: LUAU },
          opened: TOOLS,
          change: async (workspace) => {
            await quietly(() => workspace.deleteFile(TOOLS));
            await openToo(workspace, TOOLS, LUAU_AGAIN);
          },
          listed: "seen",
          answers: TOOLS,
        },
        {
          name: "a nearer `main.sd` that reads it is created and never opened",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_LUAU]: LUAU },
          opened: NESTED_LUAU,
          change: (workspace) => restore(workspace, NESTED_MAIN, reads("part")),
          listed: false,
          answers: NESTED_MAIN,
        },
        {
          name: "the nearer of two `main.sd` files is deleted and the outer one was never opened",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
          opened: NESTED_LUAU,
          change: async (workspace) => {
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
            expect((workspace as any).getProgramState(MAIN).program).toBeUndefined();
            await quietly(() => workspace.deleteFile(NESTED_MAIN));
          },
          listed: false,
          answers: MAIN,
        },
        ...[
          { name: "two scripts read it and the first stops", stops: [FIRST], answers: FIRST },
          { name: "two scripts read it and the second stops", stops: [ALONE], answers: FIRST },
          { name: "two scripts read it and both stop", stops: [FIRST, ALONE], answers: TOOLS },
          { name: "two scripts read it and the first is deleted", gone: FIRST, answers: ALONE },
          { name: "two scripts read it and the second is deleted", gone: ALONE, answers: FIRST },
        ].map(({ name, stops = [], gone, answers }: { name: string; stops?: string[]; gone?: string; answers: string }) => ({
          name,
          files: { [FIRST]: reads("first"), [ALONE]: reads("alone"), [TOOLS]: LUAU },
          opened: FIRST,
          change: async (workspace: TypedWorkspace) => {
            await readBy(workspace, FIRST, TOOLS);
            await openToo(workspace, ALONE, reads("alone"));
            await readBy(workspace, ALONE, TOOLS);
            await openToo(workspace, TOOLS, LUAU);
            if (gone) await quietly(() => workspace.deleteFile(gone));
            for (const uri of stops) await writeRun(workspace, uri, "", RUN);
            for (const uri of [FIRST, ALONE].filter((uri) => uri !== gone)) {
              await vi.waitFor(() => expect(workspace.program(uri)?.scripts).toMatchObject(Object.fromEntries(stops.map((stopped) => [stopped, 2]))), WAIT);
              await readBy(workspace, uri, TOOLS, stops.length < 2);
            }
          },
          asked: TOOLS,
          answers,
        })),
        {
          name: "a script reads it and `main.sd` is created",
          files: { [SECOND]: reads("second"), [TOOLS]: LUAU },
          opened: SECOND,
          change: async (workspace) => {
            await readBy(workspace, SECOND, TOOLS);
            await openToo(workspace, TOOLS, LUAU);
            await restore(workspace, MAIN, reads("start", ""));
          },
          asked: TOOLS,
          answers: MAIN,
        },
        {
          name: "a script in a hidden folder reads it",
          files: { [MAIN]: reads("start", ""), [HIDDEN]: reads("hidden", 'run "../tools"'), [TOOLS]: LUAU },
          opened: HIDDEN,
          change: async (workspace) => {
            await readBy(workspace, HIDDEN, TOOLS);
            await openToo(workspace, TOOLS, LUAU);
          },
          asked: TOOLS,
          answers: HIDDEN,
        },
        {
          name: "two `main.sd` files read it",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
          opened: MAIN,
          change: async (workspace) => {
            await readBy(workspace, MAIN, NESTED_LUAU);
            await openToo(workspace, NESTED_LUAU, LUAU);
            await openToo(workspace, NESTED_MAIN, reads("part"));
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
          },
          asked: NESTED_LUAU,
          answers: NESTED_MAIN,
        },
        {
          name: "two `main.sd` files read it and the outer one is edited last",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
          opened: MAIN,
          change: async (workspace) => {
            await readBy(workspace, MAIN, NESTED_LUAU);
            await openToo(workspace, NESTED_LUAU, LUAU);
            await openToo(workspace, NESTED_MAIN, reads("part"));
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
            await editMain(workspace, 5, "2", [12, 13]);
          },
          asked: NESTED_LUAU,
          answers: NESTED_MAIN,
        },
        {
          name: "a nearer `main.sd` that reads it is created",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_LUAU]: LUAU },
          opened: NESTED_LUAU,
          change: async (workspace) => {
            await readBy(workspace, MAIN, NESTED_LUAU);
            await restore(workspace, NESTED_MAIN, reads("part"));
            await openToo(workspace, NESTED_MAIN, reads("part"));
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
          },
          answers: NESTED_MAIN,
        },
        {
          name: "two `main.sd` files read it and the nearer one is deleted",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
          opened: MAIN,
          change: async (workspace) => {
            await readBy(workspace, MAIN, NESTED_LUAU);
            await openToo(workspace, NESTED_LUAU, LUAU);
            await openToo(workspace, NESTED_MAIN, reads("part"));
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
            await quietly(() => workspace.deleteFile(NESTED_MAIN));
          },
          asked: NESTED_LUAU,
          answers: MAIN,
        },
        {
          name: "two `main.sd` files read it and the nearer one stops",
          files: { [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
          opened: MAIN,
          change: async (workspace) => {
            await readBy(workspace, MAIN, NESTED_LUAU);
            await openToo(workspace, NESTED_LUAU, LUAU);
            await openToo(workspace, NESTED_MAIN, reads("part"));
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
            await writeRun(workspace, NESTED_MAIN, "", RUN);
            await readBy(workspace, NESTED_MAIN, NESTED_LUAU, false);
          },
          asked: NESTED_LUAU,
          answers: MAIN,
        },
        {
          name: "the compiler restarts and nothing reads it",
          files: { [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => quietly(() => workspace.restartCompiler()),
          answers: TOOLS,
        },
        {
          name: "the compiler restarts and `main.sd` reads it",
          files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
          opened: TOOLS,
          change: (workspace) => quietly(() => workspace.restartCompiler()),
          answers: MAIN,
        },
      ];
      const scriptCases: Case[] = [
        { name: "it is beside `main.sd`", files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") }, opened: SECOND, answers: MAIN },
        { name: "there is no `main.sd`", files: { [SECOND]: typed("size", "second") }, opened: SECOND, answers: SECOND },
        { name: "it is in a hidden folder", files: { [MAIN]: typed("size"), [HIDDEN]: typed("size", "hidden") }, opened: HIDDEN, answers: HIDDEN },
        {
          name: "`main.sd` is deleted",
          files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: (workspace) => quietly(() => workspace.deleteFile(MAIN)),
          listed: false,
          answers: SECOND,
        },
        {
          name: "`main.sd` is created",
          files: { [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: (workspace) => restore(workspace, MAIN, typed("size")),
          listed: false,
          answers: MAIN,
        },
        {
          name: "a nearer `main.sd` is created",
          files: { [MAIN]: typed("size"), [NESTED_SECOND]: typed("size", "second") },
          opened: NESTED_SECOND,
          change: (workspace) => restore(workspace, NESTED_MAIN, typed("size", "part")),
          listed: false,
          answers: NESTED_MAIN,
        },
        {
          name: "a nearer `main.sd` is created and the outer one is edited last",
          files: { [MAIN]: typed("size"), [NESTED_SECOND]: typed("size", "second") },
          opened: NESTED_SECOND,
          change: async (workspace) => {
            await openToo(workspace, MAIN, typed("size"));
            await restore(workspace, NESTED_MAIN, typed("size", "part"));
            await editMain(workspace, 4, "wide", [18, 22]);
          },
          listed: false,
          answers: NESTED_MAIN,
        },
        {
          name: "the nearer one of two `main.sd` files is deleted",
          files: { [MAIN]: typed("size"), [NESTED_MAIN]: typed("size", "part"), [NESTED_SECOND]: typed("size", "second") },
          opened: NESTED_SECOND,
          change: (workspace) => quietly(() => workspace.deleteFile(NESTED_MAIN)),
          listed: false,
          answers: MAIN,
        },
        {
          name: "it is moved into a folder with a nearer `main.sd`",
          files: { [MAIN]: typed("size"), [NESTED_MAIN]: typed("size", "part"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: async (workspace) => {
            await quietly(() => workspace.deleteFile(SECOND));
            await workspace.closeTextDocument({ textDocument: { uri: SECOND } });
            await restore(workspace, NESTED_SECOND, typed("size", "second"));
            await openToo(workspace, NESTED_SECOND, typed("size", "second"));
          },
          asked: NESTED_SECOND,
          answers: NESTED_MAIN,
        },
        {
          name: "`main.sd` is deleted and restored",
          files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: async (workspace) => {
            await quietly(() => workspace.deleteFile(MAIN));
            await restore(workspace, MAIN, typed("size"));
          },
          listed: false,
          answers: MAIN,
        },
        {
          name: "it is closed, changed on disk and opened again",
          files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: (workspace) => reopen(workspace, SECOND, typed("seen", "second")),
          listed: false,
          answers: MAIN,
        },
        {
          name: "it is renamed",
          files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: async (workspace) => {
            await workspace.closeTextDocument({ textDocument: { uri: SECOND } });
            await quietly(() => workspace.deleteFile(SECOND));
            await restore(workspace, RENAMED, typed("size", "second"));
            await openToo(workspace, RENAMED, typed("size", "second"));
          },
          asked: RENAMED,
          answers: MAIN,
        },
        {
          name: "it is in a hidden folder and `main.sd` is edited",
          files: { [MAIN]: typed("size"), [HIDDEN]: typed("size", "hidden") },
          opened: HIDDEN,
          change: async (workspace) => {
            await openToo(workspace, MAIN, typed("size"));
            await editMain(workspace, 4, "wide", [18, 22]);
          },
          answers: HIDDEN,
        },
        {
          name: "the compiler restarts",
          files: { [MAIN]: typed("size"), [SECOND]: typed("size", "second") },
          opened: SECOND,
          change: (workspace) => quietly(() => workspace.restartCompiler()),
          answers: MAIN,
        },
      ];

      it("does not wait for a nearer `main.sd` that was never checked, and announces only its check", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [NESTED_SECOND]: typed("count", "second") }, NESTED_SECOND);
        const target = workspace as any;
        await lists(workspace, NESTED_SECOND, ["count"]);
        await openToo(workspace, MAIN, typed("size"));
        await restore(workspace, NESTED_MAIN, typed("size", "part"));
        await readBy(workspace, MAIN, NESTED_SECOND, false);
        const atOnce = () => Promise.race([listed(workspace, NESTED_SECOND), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
        held.hold("check-units");
        expect(await atOnce()).toBe("outdated");
        held.release();
        workspace.announced.length = 0;
        await editMain(workspace, 4, "wide", [18, 22]);
        expect(workspace.announced).toEqual([]);
        expect(await atOnce()).toBe("outdated");
        await type(workspace, 2, 4, "score", NESTED_SECOND, [18, 23]);
        await vi.waitFor(() => expect(target.checkedPrograms.has(NESTED_MAIN)).toBe(true), WAIT);
        expect(workspace.announced).toEqual([NESTED_SECOND]);
        await lists(workspace, NESTED_SECOND, ["score"]);
      }, LIMIT);

      it("does not compile a `main.sd` that is created above the script that reads a Luau file, to answer in that file", async () => {
        const workspace = await open({ [SECOND]: reads("second"), [TOOLS]: LUAU }, SECOND);
        await readBy(workspace, SECOND, TOOLS);
        await openToo(workspace, TOOLS, LUAU);
        await vi.waitFor(() => expect([...(workspace as any).checkedPrograms.keys()].sort()).toEqual([SECOND, TOOLS]), WAIT);
        await restore(workspace, MAIN, reads("start", ""));
        const compiles = vi.spyOn(workspace as any, "compileDocument");
        expect(await listed(workspace, TOOLS, LUAU_PLACE)).toEqual(["size"]);
        expect(compiles).not.toHaveBeenCalled();
      }, LIMIT);

      it("gives a Luau file's types after a restart, and after it is deleted and closed, to a question before any letter", async () => {
        const workspace = await open({ [TOOLS]: LUAU }, TOOLS);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        const typeOfPlace = () => quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }));
        await quietly(() => workspace.restartCompiler());
        expect(await typeOfPlace()).toMatchObject({ status: "ok" });
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        await deleteThenClose(workspace, TOOLS, LUAU_AGAIN);
        expect(await typeOfPlace()).toMatchObject({ status: "ok" });
        await lists(workspace, TOOLS, ["seen"], LUAU_PLACE);
      }, LIMIT);

      it("gives types after a restart under a second `main.sd`, to a question before any letter", async () => {
        const workspace = await open(
          { [MAIN]: reads("start", ""), [NESTED_MAIN]: reads("part"), [NESTED_SECOND]: typed("size", "second"), [NESTED_LUAU]: LUAU },
          NESTED_SECOND,
        );
        await openToo(workspace, NESTED_LUAU, LUAU);
        await lists(workspace, NESTED_SECOND, ["size"]);
        await openToo(workspace, MAIN, reads("start", ""));
        await vi.waitFor(() => expect((workspace as any)._lastCompiledUri).toBe(MAIN), WAIT);
        await quietly(() => workspace.restartCompiler());
        expect(await quietly(() => workspace.typeAt(NESTED_SECOND, { line: 4, character: 8 }))).toMatchObject({ status: "ok" });
        await quietly(() => workspace.restartCompiler());
        expect(await quietly(() => workspace.typeAt(NESTED_LUAU, { line: 1, character: 6 }))).toMatchObject({ status: "ok" });
      }, LIMIT);

      it("does not wait for a slow program after another file changed on disk, and announces it once it is compiled again", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [SECOND]: typed("size", "second") }, SECOND);
        const target = workspace as any;
        await lists(workspace, SECOND, ["size"]);
        await vi.waitFor(() => expect(target.typeWarnings.expects(MAIN)).toBe(false), WAIT);
        target.checkedPrograms.set(MAIN, { lastCheckMs: 501 });
        await restore(workspace, FIRST, typed("size", "first"));
        workspace.announced.length = 0;
        const atOnce = await Promise.race([listed(workspace, SECOND), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
        expect(atOnce).toBe("outdated");
        await vi.waitFor(() => expect(workspace.announced).toEqual([SECOND]), WAIT);
        expect(await listed(workspace, SECOND)).toEqual(["size"]);
      }, LIMIT);

      it("keeps its types when the open script is saved, also when its last check was slow", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [SECOND]: typed("size", "second") }, SECOND);
        const target = workspace as any;
        await lists(workspace, SECOND, ["size"]);
        await vi.waitFor(() => expect(target.typeWarnings.expects(MAIN)).toBe(false), WAIT);
        target.checkedPrograms.set(MAIN, { lastCheckMs: 501 });
        const revision = target._filesRevision;
        const compiles = vi.spyOn(target, "compileDocument");
        await quietly(() => workspace.changeFile(SECOND));
        expect(target._filesRevision).toBe(revision);
        expect(await listed(workspace, SECOND)).toEqual(["size"]);
        expect(compiles).not.toHaveBeenCalled();
      }, LIMIT);

      it.each([
        ["closed", (workspace: TypedWorkspace) => workspace.closeTextDocument({ textDocument: { uri: TOOLS } })],
        ["deleted", (workspace: TypedWorkspace) => quietly(() => workspace.deleteFile(TOOLS))],
      ])("answers a question about a Luau file that is %s while it is compiled", async (_way, leave) => {
        const workspace = await open({ [TOOLS]: LUAU }, TOOLS);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        await type(workspace, 2, 1, "name", TOOLS, [16, 20]);
        const finish = await compiling(workspace, () => (workspace as any).compileLuauDocument(TOOLS));
        const asked = quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }));
        await leave(workspace);
        await finish();
        expect(await asked).toEqual({ status: "outdated" });
      }, LIMIT);

      it("compiles a Luau file once more for a question that comes while its older text is compiled", async () => {
        const workspace = await open({ [TOOLS]: LUAU }, TOOLS);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        const finish = await compiling(workspace, () => (workspace as any).compileLuauDocument(TOOLS));
        await type(workspace, 2, 1, "name", TOOLS, [16, 20]);
        const asked = quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }));
        await finish();
        expect(await asked).toMatchObject({ status: "ok" });
      }, LIMIT);

      it("answers a question about a Luau file while letters keep coming", async () => {
        const workspace = await open({ [TOOLS]: LUAU }, TOOLS);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        const target = workspace as any;
        let runs = 0;
        const publish = target.publishLuauDocument.bind(workspace);
        target.publishLuauDocument = async (uri: string) => {
          runs++;
          await type(workspace, version(workspace, TOOLS) + 1, 1, runs % 2 ? "name" : "wide", TOOLS, [16, 20]);
          await publish(uri);
          if (runs < 20) void target.compileLuauDocument(uri);
        };
        await type(workspace, 2, 1, "long", TOOLS, [16, 20]);
        expect(await quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }))).toEqual({ status: "outdated" });
        expect(runs).toBeLessThan(3);
        await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(20), WAIT);
      }, LIMIT);

      it("asks a script in a hidden folder itself while its `main.sd` is edited", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [HIDDEN]: typed("size", "hidden") }, HIDDEN);
        await lists(workspace, HIDDEN, ["size"]);
        await openToo(workspace, MAIN, typed("size"));
        await vi.waitFor(() => expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(1), WAIT);
        const asked = await quietly(async () => {
          const edited = type(workspace, 2, 4, "name", MAIN, [18, 22]);
          const answer = await workspace.typeAt(HIDDEN, { line: 4, character: 8 });
          await edited;
          return answer;
        });
        expect(asked.status).toBe("ok");
      }, LIMIT);

      const checkedBoth = (workspace: TypedWorkspace, ...uris: string[]) =>
        vi.waitFor(() => {
          for (const uri of uris) {
            expect((workspace as any).checkedPrograms.has(uri)).toBe(true);
            expect((workspace as any).typeWarnings.expects(uri)).toBe(false);
          }
        }, WAIT);

      it("keeps the types of a script in a hidden folder while a slow `main.sd` is edited", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [HIDDEN]: typed("size", "hidden") }, HIDDEN);
        const target = workspace as any;
        await lists(workspace, HIDDEN, ["size"]);
        await openToo(workspace, MAIN, typed("size"));
        await checkedBoth(workspace, MAIN, HIDDEN);
        target.checkedPrograms.set(MAIN, { lastCheckMs: 501 });
        held.hold("check-units");
        await type(workspace, 2, 4, "name", MAIN, [18, 22]);
        const compiles = vi.spyOn(target, "compileDocument");
        expect(await listed(workspace, HIDDEN)).toEqual(["size"]);
        expect(compiles).not.toHaveBeenCalledWith(HIDDEN);
      }, LIMIT);

      it("does not wait for a slow script in a hidden folder, or compile its `main.sd`, after a file is created", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [HIDDEN]: typed("size", "hidden") }, HIDDEN);
        const target = workspace as any;
        await lists(workspace, HIDDEN, ["size"]);
        await checkedBoth(workspace, MAIN, HIDDEN);
        target.checkedPrograms.set(MAIN, { lastCheckMs: 0 });
        target.checkedPrograms.set(HIDDEN, { lastCheckMs: 501 });
        await restore(workspace, FIRST, typed("size", "first"));
        const compiles = vi.spyOn(target, "compileDocument");
        expect(await listed(workspace, HIDDEN)).toBe("outdated");
        expect(compiles).not.toHaveBeenCalled();
      }, LIMIT);

      it("gives the type of a Luau file that is deleted and opened again without a close, and does not announce its old check", async () => {
        const workspace = await open({ [TOOLS]: LUAU, [SECOND]: typed("size", "second") }, TOOLS);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        await quietly(() => workspace.deleteFile(TOOLS));
        await openToo(workspace, TOOLS, "--!strict\nlocal place = 1\n");
        workspace.announced.length = 0;
        expect(await listed(workspace, TOOLS, LUAU_PLACE)).toBe("outdated");
        (workspace as any).announceCheckedTypes();
        expect(workspace.announced).toEqual([]);
        const answer = await quietly(() => workspace.typeAt(TOOLS, { line: 1, character: 6 }));
        expect(answer).toMatchObject({ status: "ok", type: "number" });
      }, LIMIT);

      it.each([
        { name: "a nearer `main.sd` that does not read it is created", run: "", first: [NESTED_MAIN, MAIN], later: [MAIN] },
        { name: "a nearer `main.sd` that reads it is created", run: RUN, first: [NESTED_MAIN, MAIN], later: [MAIN, NESTED_MAIN] },
      ])("compiles once for each edit in a Luau file after $name", async ({ run, first, later }) => {
        const workspace = await open({ [MAIN]: reads("start", 'run "part/tools"'), [NESTED_LUAU]: LUAU }, NESTED_LUAU);
        await readBy(workspace, MAIN, NESTED_LUAU);
        await restore(workspace, NESTED_MAIN, reads("part", run));
        const target = workspace as any;
        await vi.waitFor(() => {
          expect(target.programCurrent(workspace.program(MAIN))).toBe(true);
          expect(target._compiles.running).toBe(0);
        }, WAIT);
        const compiled: string[] = [];
        const compile = target.compileDocument.bind(workspace);
        target.compileDocument = (uri: string) => (compiled.push(uri), compile(uri));
        for (const [at, field] of FIELDS.entries()) {
          await type(workspace, at + 2, 1, field, NESTED_LUAU, [16, 20]);
          await vi.waitFor(() => {
            expect(target._pendingChangeCompileUris.size + target._compiles.running + target._luauDocumentCompiles.size).toBe(0);
            for (const reader of later) {
              expect(target.getProgramState(reader).program.scripts[NESTED_LUAU]).toBe(at + 2);
            }
          }, WAIT);
          expect(compiled.splice(0)).toEqual(at === 0 ? first : later);
        }
      }, LIMIT);

      it("does not compile a nearer `main.sd` that does not read the Luau file when the outer one is edited with it", async () => {
        const workspace = await open({ [MAIN]: reads("start", 'run "part/tools"'), [NESTED_LUAU]: LUAU }, NESTED_LUAU);
        const target = workspace as any;
        await readBy(workspace, MAIN, NESTED_LUAU);
        await restore(workspace, NESTED_MAIN, reads("part", ""));
        await openToo(workspace, MAIN, reads("start", 'run "part/tools"'));
        await quietly(() => workspace.compile(NESTED_MAIN, true));
        await vi.waitFor(() => expect(target._pendingChangeCompileUris.size + target._compiles.running).toBe(0), WAIT);
        expect(target.typesProgram(NESTED_MAIN)?.uri).toBe(NESTED_MAIN);
        const compiles = vi.spyOn(target, "compileDocument");
        await Promise.all([type(workspace, 2, 1, "name", NESTED_LUAU, [16, 20]), type(workspace, 2, 5, "2", MAIN, [12, 13])]);
        await vi.waitFor(() => expect(target.getProgramState(MAIN).program.scripts).toMatchObject({ [MAIN]: 2, [NESTED_LUAU]: 2 }), WAIT);
        await vi.waitFor(() => expect(target._pendingChangeCompileUris.size + target._compiles.running).toBe(0), WAIT);
        expect(compiles).not.toHaveBeenCalledWith(NESTED_MAIN);
      }, LIMIT);

      it("compiles the outer `main.sd` once for an edit in a Luau file whose nearer one was deleted", async () => {
        const workspace = await open({ [MAIN]: reads("start", 'run "part/tools"'), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU }, NESTED_LUAU);
        const target = workspace as any;
        await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
        await lists(workspace, NESTED_LUAU, ["size"], LUAU_PLACE);
        target._lastCompiledUri = NESTED_MAIN;
        await quietly(() => workspace.deleteFile(NESTED_MAIN));
        const compiles = vi.spyOn(target, "compileDocument");
        await type(workspace, 2, 1, "name", NESTED_LUAU, [16, 20]);
        await readBy(workspace, MAIN, NESTED_LUAU);
        await vi.waitFor(() => expect(target._pendingChangeCompileUris.size + target._compiles.running).toBe(0), WAIT);
        expect(compiles.mock.calls).toEqual([[MAIN]]);
      }, LIMIT);

      it("does not compile a `main.sd` that does not read the Luau file again for each edit in it", async () => {
        const workspace = await open({ [MAIN]: reads("start", ""), [TOOLS]: LUAU }, MAIN);
        await readBy(workspace, MAIN, TOOLS, false);
        await openToo(workspace, TOOLS, LUAU);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        const compiles = vi.spyOn(workspace as any, "compileDocument");
        for (const [at, field] of FIELDS.entries()) {
          await type(workspace, at + 2, 1, field, TOOLS, [16, 20]);
          await lists(workspace, TOOLS, [field], LUAU_PLACE);
        }
        expect(compiles).not.toHaveBeenCalled();
      }, LIMIT);

      describe("how often an edit in a Luau file compiles each script", () => {
        const atRest = (workspace: TypedWorkspace) =>
          vi.waitFor(() => {
            const target = workspace as any;
            expect([target._pendingChangeCompileUris.size, target._compiles.running, target._changeCompileRunning]).toEqual([0, 0, false]);
          }, WAIT);
        const compiledBy = async (workspace: TypedWorkspace, act: () => Promise<unknown>) => {
          const compiles = vi.spyOn(workspace as any, "compileDocument");
          await act();
          await atRest(workspace);
          const uris = compiles.mock.calls.map(([uri]) => uri);
          compiles.mockRestore();
          return uris;
        };
        const waitsForNoFile = (workspace: TypedWorkspace, isCompiled = true) => {
          (workspace as any).debouncedCompile = isCompiled ? (uri: string, force: boolean) => workspace.compile(uri, force) : () => {};
        };
        const NESTED_RUN = 'run "part/tools"';

        it.each<{ name: string; files: Record<string, string>; opened: string; luau: string; change?: (workspace: TypedWorkspace) => Promise<unknown>; compiles: string[]; next?: string[] }>([
          { name: "`main.sd` reads it", files: { [MAIN]: reads("start"), [TOOLS]: LUAU }, opened: MAIN, luau: TOOLS, compiles: [MAIN] },
          { name: "no script reads it", files: { [MAIN]: reads("start", ""), [TOOLS]: LUAU }, opened: MAIN, luau: TOOLS, compiles: [] },
          {
            name: "`main.sd` stopped reading it",
            files: { [MAIN]: reads("start"), [TOOLS]: LUAU },
            opened: MAIN,
            luau: TOOLS,
            change: async (workspace) => {
              await writeRun(workspace, MAIN, "", RUN);
              await readBy(workspace, MAIN, TOOLS, false);
            },
            compiles: [],
          },
          {
            name: "two `main.sd` read it",
            files: { [MAIN]: reads("start", NESTED_RUN), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
            opened: MAIN,
            luau: NESTED_LUAU,
            change: async (workspace) => {
              await openToo(workspace, NESTED_MAIN, reads("part"));
              await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
            },
            compiles: [MAIN, NESTED_MAIN],
          },
          {
            name: "the nearer `main.sd` stopped reading it and the outer one reads it",
            files: { [MAIN]: reads("start", NESTED_RUN), [NESTED_MAIN]: reads("part"), [NESTED_LUAU]: LUAU },
            opened: MAIN,
            luau: NESTED_LUAU,
            change: async (workspace) => {
              await openToo(workspace, NESTED_MAIN, reads("part"));
              await readBy(workspace, NESTED_MAIN, NESTED_LUAU);
              await writeRun(workspace, NESTED_MAIN, "", RUN);
              await readBy(workspace, NESTED_MAIN, NESTED_LUAU, false);
            },
            compiles: [MAIN],
          },
          ...[RUN, ""].map((run) => ({
            name: `a \`main.sd\` that ${run ? "reads it" : "does not read it"} is created beside the script that does, and is not compiled yet`,
            files: { [SECOND]: reads("second"), [TOOLS]: LUAU },
            opened: SECOND,
            luau: TOOLS,
            change: async (workspace: TypedWorkspace) => {
              waitsForNoFile(workspace, false);
              await restore(workspace, MAIN, reads("start", run));
            },
            compiles: [MAIN],
          })),
          {
            name: "a `main.sd` is created above a script in a hidden folder that reads it, and is not compiled yet",
            files: { [HIDDEN]: reads("second", 'run "../tools"'), [TOOLS]: LUAU },
            opened: HIDDEN,
            luau: TOOLS,
            change: async (workspace) => {
              waitsForNoFile(workspace, false);
              await restore(workspace, MAIN, reads("start", ""));
            },
            compiles: [HIDDEN, MAIN],
          },
          {
            name: "a `main.sd` is created above a nearer one with a script in a hidden folder that reads it, and is not compiled yet",
            files: { [NESTED_MAIN]: reads("part", ""), [NESTED_HIDDEN]: reads("second", 'run "../../tools"'), [TOOLS]: LUAU },
            opened: NESTED_HIDDEN,
            luau: TOOLS,
            change: async (workspace) => {
              waitsForNoFile(workspace, false);
              await restore(workspace, MAIN, reads("start", ""));
            },
            compiles: [MAIN, NESTED_HIDDEN, NESTED_MAIN],
            next: [NESTED_HIDDEN, NESTED_MAIN],
          },
        ])("when $name", async ({ files, opened, luau, change, compiles, next = compiles }) => {
          const workspace = await open(files, opened);
          await vi.waitFor(() => expect(workspace.program(opened)).toBeDefined(), WAIT);
          waitsForNoFile(workspace);
          await openToo(workspace, luau, LUAU);
          await atRest(workspace);
          await change?.(workspace);
          await atRest(workspace);
          const perEdit = [];
          for (const [at, field] of ["name", "wide"].entries()) {
            perEdit.push((await compiledBy(workspace, () => type(workspace, at + 2, 1, field, luau, [16, 20]))).sort());
            if (files[MAIN] || compiles.includes(MAIN)) expect((workspace as any).typesProgram(MAIN)?.uri).toBe(MAIN);
          }
          expect(perEdit).toEqual([compiles, next].map((uris) => uris.toSorted()));
        }, LIMIT);

        it("compiles nothing when a Luau file that no script reads is opened, coloured or asked for, and still compiles a `main.sd` that has no program", async () => {
          const workspace = await open({ [MAIN]: reads("start", ""), [TOOLS]: LUAU }, MAIN);
          expect(await compiledBy(workspace, () => quietly(() => workspace.compile(TOOLS, false)))).toEqual([MAIN]);
          await vi.waitFor(() => expect(workspace.program(MAIN)).toBeDefined(), WAIT);
          waitsForNoFile(workspace);
          expect(await compiledBy(workspace, () => openToo(workspace, TOOLS, LUAU))).toEqual([]);
          const answers: unknown[] = [];
          const ask = async () => answers.push(await quietly(() => workspace.compile(TOOLS, false)), await quietly(() => workspace.currentProgram(TOOLS)));
          expect(await compiledBy(workspace, ask)).toEqual([]);
          expect(answers).toEqual([undefined, undefined]);
        }, LIMIT);

        it.each([[NESTED_MAIN], [SECOND]])("compiles nothing for a question about %s after it is deleted", async (deleted) => {
          const workspace = await open({ [MAIN]: reads("start", ""), [deleted]: reads("part", "") }, deleted);
          await vi.waitFor(() => expect(workspace.program(deleted)).toBeDefined(), WAIT);
          waitsForNoFile(workspace);
          await quietly(() => workspace.deleteFile(deleted));
          await atRest(workspace);
          let answer: unknown = "none yet";
          expect(await compiledBy(workspace, async () => (answer = await quietly(() => workspace.currentProgram(deleted))))).toEqual([]);
          expect(answer).toBeUndefined();
        }, LIMIT);

        it("compiles nothing more for a question about a script that is deleted while it is compiled", async () => {
          const workspace = await open({ [MAIN]: reads("start", ""), [NESTED_MAIN]: reads("part", "") }, NESTED_MAIN);
          await vi.waitFor(() => expect(workspace.program(NESTED_MAIN)).toBeDefined(), WAIT);
          waitsForNoFile(workspace);
          (workspace as any).scheduleChangeCompile = () => {};
          await type(workspace, 2, 5, "2", NESTED_MAIN, [12, 13]);
          let answer: unknown = "none yet";
          const ask = async () => {
            const finish = await compiling(workspace, async () => (answer = await workspace.currentProgram(NESTED_MAIN)));
            await quietly(() => workspace.deleteFile(NESTED_MAIN));
            await finish();
          };
          expect(await compiledBy(workspace, ask)).toEqual([NESTED_MAIN]);
          expect(answer).toBeUndefined();
        }, LIMIT);
      });

      it("asks the script that is left when `main.sd` is being deleted", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [SECOND]: typed("size", "second") }, SECOND);
        await lists(workspace, SECOND, ["size"]);
        const requests = vi.spyOn(workspace.page, "sendRequest");
        const answer = await quietly(async () => {
          const deleted = workspace.deleteFile(MAIN);
          const asked = await workspace.completionsAt(SECOND, PLACE);
          await deleted;
          return asked;
        });
        expect(answer.status).toBe("outdated");
        expect(requests.mock.calls.filter(([type]) => (type as unknown) === CompileProgramMessage.type)).toEqual([]);
      }, LIMIT);

      it("does not compile the outer `main.sd` for a script whose nearer one is being created", async () => {
        const workspace = await open({ [MAIN]: typed("size"), [NESTED_SECOND]: typed("count", "second") }, NESTED_SECOND);
        await lists(workspace, NESTED_SECOND, ["count"]);
        const compiles = vi.spyOn(workspace as any, "compileDocument");
        const created = restore(workspace, NESTED_MAIN, typed("size", "part"));
        expect(await listed(workspace, NESTED_SECOND)).toBe("outdated");
        expect(compiles).not.toHaveBeenCalled();
        await created;
      }, LIMIT);

      it("keeps the list without types when the compile behind it fails", async () => {
        const workspace = await open({ [MAIN]: typed("size") });
        await lists(workspace, MAIN, ["size"]);
        await type(workspace, 2, 4, "name", MAIN, [18, 22]);
        vi.spyOn(workspace.page, "sendRequest").mockRejectedValue(new Error("gone"));
        expect(await listed(workspace, MAIN)).toBe("outdated");
      }, LIMIT);

      it.each(["compile", "compileChange"])("does not compile a script that is deleted while another reader of the Luau file is compiled (%s)", async (method) => {
        const third = "file:///project/third.sd";
        const workspace = await open({ [SECOND]: reads("second"), [third]: reads("third"), [TOOLS]: LUAU }, SECOND);
        await readBy(workspace, SECOND, TOOLS);
        await openToo(workspace, third, reads("third"));
        await readBy(workspace, third, TOOLS);
        await type(workspace, 2, 1, "name", TOOLS, [16, 20]);
        const compiles = vi.spyOn(workspace as any, "compileDocument");
        const finish = await compiling(workspace, () => (workspace as any)[method](TOOLS, true));
        await quietly(() => workspace.deleteFile(third));
        await finish();
        expect(compiles).not.toHaveBeenCalledWith(third);
      }, LIMIT);

      it("compiles a Luau file and a `main.sd` that are edited together", async () => {
        const workspace = await open({ [MAIN]: reads("start", ""), [TOOLS]: LUAU }, MAIN);
        await openToo(workspace, TOOLS, LUAU);
        await readBy(workspace, MAIN, TOOLS, false);
        await Promise.all([type(workspace, 2, 1, "name", TOOLS, [16, 20]), type(workspace, 2, 5, "2", MAIN, [12, 13])]);
        await vi.waitFor(() => expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(2), { timeout: 5_000 });
      }, LIMIT);

      it.each([
        ...luauCases.map((of) => ({ ...of, kind: "a Luau file", line: 1, columns: [16, 20] as [number, number], place: LUAU_PLACE })),
        ...scriptCases.map((of) => ({ ...of, kind: "a script", line: 4, columns: [18, 22] as [number, number], place: PLACE })),
      ])("lists, waits, announces and compiles by the right one: $kind when $name", async ({ files, opened, change, listed: before = "size", asked, answers, line, columns, place }) => {
        const workspace = await open(files, opened);
        const target = workspace as any;
        const uri = asked ?? opened;
        const early: string[] = [];
        const send = target.sendNotification.bind(workspace);
        target.sendNotification = (method: string, params: { uri: string }) => {
          if (method === "$/sparkdown/didCheckTypes" && !target.typesComeInTime(params.uri)) early.push(params.uri);
          return send(method, params);
        };
        if (uri === opened) await lists(workspace, uri, ["size"], place);
        await change?.(workspace);
        if (before) {
          const withTypes = await vi.waitFor(async () => {
            const names = await listed(workspace, uri, place);
            expect(names).not.toBe("outdated");
            return names;
          }, WAIT);
          expect(withTypes).toEqual([before]);
        }

        const letter = (field: string) => type(workspace, version(workspace, uri) + 1, line, field, uri, columns);
        const [first, late, soon] = FIELDS as [string, string, string];
        const times = (answering: number, others: number) => {
          for (const program of target.checkedPrograms.keys()) {
            target.checkedPrograms.set(program, { lastCheckMs: program === answers ? answering : others });
          }
        };
        const atOnce = () => Promise.race([listed(workspace, uri, place), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
        if (before) {
          await vi.waitFor(() => {
            expect(target.checkedPrograms.has(answers)).toBe(true);
            expect(target.typeWarnings.expects(answers)).toBe(false);
          }, WAIT);
          times(0, 501);
        }
        await letter(first);
        if (before) expect(await atOnce()).toBe("waited");
        await lists(workspace, uri, [first], place);
        await vi.waitFor(() => expect(target.typesSource(uri).entry).toBe(answers), WAIT);
        await lists(workspace, uri, [first], place);

        const question = new AsyncLocalStorage<true>();
        const compiledByQuestion: string[] = [];
        for (const name of ["compileDocument", "publishLuauDocument"]) {
          const compile = target[name].bind(workspace);
          target[name] = (compiled: string) => {
            if (question.getStore()) compiledByQuestion.push(compiled);
            return compile(compiled);
          };
        }
        const typeOf = { line, character: columns[0] - 10 };
        expect(await question.run(true, () => listed(workspace, uri, place))).toEqual([first]);
        expect(await question.run(true, () => quietly(() => workspace.typeAt(uri, typeOf)))).toMatchObject({ status: "ok" });
        expect(compiledByQuestion).toEqual([]);

        const publish = target.publishCheckedTypes.bind(workspace);
        let checked: { program: string; typeCheck: number }[] = [];
        target.publishCheckedTypes = (params: (typeof checked)[number]) => checked.push(params);
        const answered = () =>
          vi.waitFor(() => {
            expect(target.typesSource(uri)).toEqual({ entry: answers, isCurrent: true });
            const awaited = target.typeWarnings.pending.get(answers)?.typeCheck;
            expect(checked.some(({ program, typeCheck }) => program === answers && typeCheck === awaited)).toBe(true);
          }, WAIT);

        workspace.announced.length = 0;
        times(501, 0);
        await letter(late);
        expect(await atOnce()).toBe("outdated");
        await answered();
        for (const params of checked.filter(({ program }) => program !== answers)) publish(params);
        expect(workspace.announced).toEqual([]);
        for (const params of checked.filter(({ program }) => program === answers)) publish(params);
        expect(workspace.announced).toEqual([uri]);
        expect(await listed(workspace, uri, place)).toEqual([late]);

        checked = [];
        times(0, 501);
        await letter(soon);
        expect(await question.run(true, atOnce)).toBe("waited");
        await answered();
        const readers = target.standaloneRootsFor(uri);
        expect([uri, ...readers, ...(answers === HIDDEN ? [MAIN] : [])]).toEqual(expect.arrayContaining(compiledByQuestion));
        target.publishCheckedTypes = publish;
        checked.forEach(publish);
        await lists(workspace, uri, [soon], place);
        expect(early).toEqual([]);
      }, LIMIT);
    });

    describe("a Luau file that `main.sd` reads", () => {
      const LUAU = "--!strict\nlocal place = { size = 1 }\nplace.\n";
      const READS = ["---", "typecheck: strict", "---", 'run "tools"', "scene start", "  local n = 1", "end", ""].join("\n");
      const FIELD: [number, number] = [16, 20];
      const openRead = async () => {
        const workspace = await open({ [MAIN]: READS, [TOOLS]: LUAU }, TOOLS);
        await vi.waitFor(() => {
          expect(workspace.program(TOOLS)?.uri).toBe(MAIN);
          expect((workspace as any).checkedPrograms.has(MAIN)).toBe(true);
        }, WAIT);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        return workspace;
      };

      it("answers from its own check after `main.sd` is deleted", async () => {
        const workspace = await openRead();
        await quietly(() => workspace.deleteFile(MAIN));
        const compiles = vi.spyOn(workspace as any, "compileDocument");
        await type(workspace, 2, 1, "name", TOOLS, FIELD);
        await lists(workspace, TOOLS, ["name"], LUAU_PLACE);
        expect(compiles).not.toHaveBeenCalledWith(MAIN);
      }, LIMIT);

      it("answers from its own check, and by that check's time, once `main.sd` no longer reads it", async () => {
        const workspace = await openRead();
        await openToo(workspace, MAIN, READS);
        await type(workspace, 2, 3, "", MAIN, [0, 11]);
        const settled = (uri: string) => vi.waitFor(() => expect((workspace as any).typeWarnings.expects(uri)).toBe(false), WAIT);
        await vi.waitFor(() => expect(workspace.program(MAIN)?.scripts).toEqual({ [MAIN]: 2 }), WAIT);
        await settled(MAIN);
        await lists(workspace, TOOLS, ["size"], LUAU_PLACE);
        let clock = 0;
        const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
        const slowCheck = async (edit: () => Promise<unknown>) => {
          const checks = held.count("check-units");
          held.hold("check-units");
          await edit();
          await vi.waitFor(() => expect(held.count("check-units")).toBeGreaterThan(checks), WAIT);
          clock += 501;
          held.release();
        };
        try {
          await slowCheck(() => type(workspace, 3, 5, "2", MAIN, [12, 13]));
          await vi.waitFor(() => expect(workspace.program(MAIN)?.scripts[MAIN]).toBe(3), WAIT);
          await settled(MAIN);
          expect(await listed(workspace, TOOLS, LUAU_PLACE)).toEqual(["size"]);

          await slowCheck(() => type(workspace, 2, 1, "name", TOOLS, FIELD));
          await lists(workspace, TOOLS, ["name"], LUAU_PLACE);
          const compiles = vi.spyOn(workspace as any, "compileDocument");
          expect(await listed(workspace, TOOLS, LUAU_PLACE)).toEqual(["name"]);
          expect(compiles).not.toHaveBeenCalled();

          held.hold("check-units");
          await type(workspace, 3, 1, "wide", TOOLS, FIELD);
          const atOnce = await Promise.race([listed(workspace, TOOLS, LUAU_PLACE), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
          held.release();
          expect(atOnce).toBe("outdated");
          await lists(workspace, TOOLS, ["wide"], LUAU_PLACE);
        } finally {
          held.release();
          time.mockRestore();
        }
      }, LIMIT);

      it("is announced only when the program that answers for it is checked", async () => {
        held.hold("check-units");
        const workspace = await open({ [MAIN]: READS, [TOOLS]: LUAU }, TOOLS);
        const target = workspace as any;
        const publish = target.publishCheckedTypes.bind(workspace);
        const ofMain: unknown[] = [];
        target.publishCheckedTypes = (checked: { program: string }) =>
          checked.program === MAIN ? ofMain.push(checked) : publish(checked);
        await vi.waitFor(() => expect(workspace.program(TOOLS)?.uri).toBe(MAIN), WAIT);
        expect(await listed(workspace, TOOLS, LUAU_PLACE)).toBe("outdated");
        held.release();
        await vi.waitFor(() => expect(target.checkedPrograms.has(TOOLS)).toBe(true), WAIT);
        await vi.waitFor(() => expect(ofMain).toHaveLength(1), WAIT);
        expect(workspace.announced).toEqual([]);
        publish(ofMain[0]);
        expect(workspace.announced).toEqual([TOOLS]);
        expect(await listed(workspace, TOOLS, LUAU_PLACE)).toEqual(["size"]);
      }, LIMIT);
    });

    it("answers without a wait again after the script is renamed or deleted, until its next check", async () => {
      const text = typed("size");
      const workspace = await open({ [ALONE]: text }, ALONE);
      const atOnce = (uri: string) => Promise.race([listed(workspace, uri), new Promise((resolve) => setTimeout(resolve, 0, "waited"))]);
      await lists(workspace, ALONE, ["size"]);
      held.hold("check-units");
      await quietly(() => workspace.deleteFile(ALONE));
      (workspace as any).publishCheckedTypes({ program: ALONE, typeCheck: 1, status: "checked", diagnostics: {} });
      for (const uri of [RENAMED, ALONE]) {
        await openToo(workspace, uri, text);
        await vi.waitFor(() => expect(workspace.program(uri)?.scripts[uri]).toBe(1), WAIT);
        expect(await atOnce(uri)).toBe("outdated");
      }
      held.release();
      await lists(workspace, RENAMED, ["size"]);
      await lists(workspace, ALONE, ["size"]);
    }, LIMIT);
  });

  it("names the kinds of the program that a document's types come from (I-4521)", async () => {
    const workspace = await open({ [MAIN]: `define item {\n  sharpness = 1\n}\nscene start\n  Hello.\nend\n` });
    await vi.waitFor(() => expect(workspace.typeNames(MAIN)).toEqual(expect.arrayContaining(["item", "character"])), WAIT);
    const alone = await open({ [TOOLS]: "local place = 1\n" }, TOOLS);
    await vi.waitFor(() => expect(alone.typeNames(TOOLS)).toContain("character"), WAIT);
    expect(alone.typeNames(TOOLS)).not.toContain("item");
  }, LIMIT);

  it("has no answer for a document that the workspace does not hold", async () => {
    const workspace = await open({ [MAIN]: TEXT });
    await vi.waitFor(() => expect(workspace.warnings()).toEqual([`5: ${MISMATCH}`]), WAIT);
    expect(await quietly(() => workspace.completionsAt("file:///project/gone.sd", PLACE))).toEqual({ status: "outdated" });
    expect(await quietly(() => workspace.typeAt("file:///project/gone.sd", PLACE))).toEqual({ status: "outdated" });
  }, LIMIT);
});
