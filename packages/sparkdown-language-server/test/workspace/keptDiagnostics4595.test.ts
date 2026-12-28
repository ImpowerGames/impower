import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { endRuns, quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const STORY = "file:///project/story.sd";
const TEXT = "scene start\n  Hello.\n  [[show missing_a]]\n  Middle line.\n  [[show missing_b]]\nend\n";
const WARNING = {
  severity: 2,
  source: "runtime",
  message: "A line the preview warned about.",
  range: { start: { line: 1, character: 2 }, end: { line: 1, character: 8 } },
};

type Range = { start: { line: number; character: number }; end: { line: number; character: number } };
type Change = { text: string } | { range: Range; text: string };
type Published = { uri: string; version?: number; diagnostics: { range: Range; message: unknown; source?: string }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);
const described = (d: Published["diagnostics"][number]) =>
  `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d.message)}`;
const at = (line: number, character: number): Range => ({ start: { line, character }, end: { line, character } });
const missing = (line: number, name: string) => expect.stringMatching(new RegExp(`^${line}:9-${line}:18 .*missing_${name}`));

class HeldWorkspace extends TestWorkspace {
  held: Promise<void> | undefined;
  release: (() => void) | undefined;
  stash: Parameters<TestWorkspace["onCompiledTextDocument"]>[0][] | undefined;

  hold() {
    this.held = new Promise((resolve) => (this.release = resolve));
  }

  override endRun() {
    this.open();
    super.endRun();
  }

  open() {
    const release = this.release;
    this.held = undefined;
    this.release = undefined;
    release?.();
  }

  protected override async compileDocument(uri: string) {
    await this.held;
    return super.compileDocument(uri);
  }

  override onCompiledTextDocument(params: Parameters<TestWorkspace["onCompiledTextDocument"]>[0]) {
    if (this.stash) this.stash.push(params);
    else super.onCompiledTextDocument(params);
  }
}

async function start(text = TEXT) {
  vi.stubGlobal("self", globalThis);
  const workspace = new HeldWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const files = [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }];
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  (workspace as any)._watchedFiles.set(MAIN, files[0]);
  const published = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === MAIN)
      .map(([, params]) => params as Published);
  const shown = () => published().at(-1)!.diagnostics.map(described);
  const publishedVersion = (version: number) => vi.waitFor(() => expect(published().at(-1)?.version).toBe(version), { timeout: 20_000 });
  const edit = (version: number, ...contentChanges: Change[]) =>
    quietly(() => workspace.changeTextDocument({ textDocument: { uri: MAIN, version }, contentChanges }));
  await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } }));
  await publishedVersion(1);
  if (text === TEXT) expect(shown()).toEqual([missing(2, "a"), missing(4, "b")]);
  return { workspace, published, shown, publishedVersion, edit };
}

async function shownWhileCompiling(...changes: Change[]) {
  const { workspace, shown, publishedVersion, edit } = await start();
  workspace.hold();
  await edit(2, ...changes);
  await publishedVersion(2);
  const diagnostics = shown();
  workspace.open();
  return diagnostics;
}

afterEach(() => {
  endRuns();
  vi.unstubAllGlobals();
});

describe("the last project diagnostics stay published while the compile of an edit runs (I-4556)", () => {
  it("when the edit arrives as the whole document, as the web editor sends it under 1,024 characters", async () => {
    expect(await shownWhileCompiling({ text: TEXT.replace("Hello.", "Hello. Again") })).toEqual([missing(2, "a"), missing(4, "b")]);
  }, 60_000);

  it("when the same edit arrives as a ranged change", async () => {
    expect(await shownWhileCompiling({ range: at(1, 8), text: " Again" })).toEqual([missing(2, "a"), missing(4, "b")]);
  }, 60_000);

  it("on their moved lines when the whole document adds a line above them", async () => {
    expect(await shownWhileCompiling({ text: TEXT.replace("  Hello.\n", "  Hello.\n  Added.\n") })).toEqual([missing(3, "a"), missing(5, "b")]);
  }, 60_000);

  it("on their moved lines when the whole document loses the line above them", async () => {
    expect(await shownWhileCompiling({ text: TEXT.replace("  Hello.\n", "") })).toEqual([missing(1, "a"), missing(3, "b")]);
  }, 60_000);

  it("on a line that the whole document rewrote in part", async () => {
    expect(await shownWhileCompiling({ text: TEXT.replace("missing_a", "missing_c") })).toEqual([missing(2, "a"), missing(4, "b")]);
  }, 60_000);

  it("except on every line when the whole document is unrelated text", async () => {
    expect(await shownWhileCompiling({ text: "scene start\n  Other.\n  Words.\n  Without.\n  Images.\nend\n" })).toEqual([]);
  }, 60_000);

  it("when a whole document and a ranged change arrive together", async () => {
    const changes = [{ text: "" }, { text: TEXT.replace("Hello.", "Hello. Again") }, { range: at(3, 14), text: "\n  Added." }];
    expect(await shownWhileCompiling(...changes)).toEqual([missing(2, "a"), missing(5, "b")]);
  }, 60_000);

  it("when an older version's compile lands after a newer whole document", async () => {
    const { workspace, published, shown, publishedVersion, edit } = await start();
    workspace.stash = [];
    await edit(2, { text: TEXT.replace("Hello.", "Hello. A") });
    await vi.waitFor(() => expect(workspace.stash!.some(({ program }) => program.scripts?.[MAIN] === 2)).toBe(true), { timeout: 20_000 });
    const older = workspace.stash.find(({ program }) => program.scripts?.[MAIN] === 2)!;
    workspace.stash = undefined;
    workspace.hold();
    await edit(3, { text: TEXT.replace("Hello.", "Hello. A\n  B") });
    await publishedVersion(3);
    workspace.onCompiledTextDocument(older);
    expect((workspace.program(MAIN) as SparkProgram).scripts[MAIN]).toBe(2);
    expect(published().at(-1)!.version).toBe(3);
    expect(shown()).toEqual([missing(3, "a"), missing(5, "b")]);
    workspace.open();
  }, 60_000);
});

describe("a runtime diagnostic the next run still reports stays published while an edit two lines below it compiles and runs (I-4558)", () => {
  async function startRun(text = TEXT, warning = WARNING) {
    const started = await start(text);
    const { workspace, published, edit } = started;
    const runtimeIn = (sent: Published) => sent.diagnostics.filter((d) => d.source === "runtime").length;
    const run = (version: number, diagnostics: object[] = [warning]) =>
      workspace.reportRuntimeDiagnostics({
        program: { uri: MAIN, scripts: { ...(workspace.program(MAIN) as SparkProgram).scripts, [MAIN]: version } },
        diagnostics: { [MAIN]: diagnostics },
      } as never);
    run(1);
    expect(runtimeIn(published().at(-1)!)).toBe(1);
    const compiles = vi.spyOn(workspace, "onCompiledTextDocument");
    return {
      ...started,
      run,
      shownSinceEdit: () => published().filter((sent) => sent.version === 2).map(runtimeIn),
      type: () => edit(2, { range: at(3, 14), text: " Again" }),
      compiled: (version: number) =>
        vi.waitFor(() => expect(compiles.mock.calls.some(([params]) => params.program.scripts?.[MAIN] === version)).toBe(true), { timeout: 20_000 }),
    };
  }

  it("when the run of the edited text reports before its compile", async () => {
    const { workspace, run, shownSinceEdit, type, compiled } = await startRun();
    workspace.hold();
    await type();
    await vi.waitFor(() => expect(shownSinceEdit()).toEqual([1]), { timeout: 10_000 });
    run(2);
    workspace.open();
    await compiled(2);
    expect(shownSinceEdit().at(-1)).toBe(1);
    expect(shownSinceEdit()).not.toContain(0);
  }, 60_000);

  it("when the compile of the edited text lands before its run reports", async () => {
    const { run, shownSinceEdit, type, compiled } = await startRun();
    await type();
    await compiled(2);
    run(2);
    expect(shownSinceEdit().at(-1)).toBe(1);
    expect(shownSinceEdit()).not.toContain(0);
  }, 60_000);

  it("until the run of the edited text reports nothing", async () => {
    const { run, shownSinceEdit, type, compiled } = await startRun();
    await type();
    await compiled(2);
    expect(shownSinceEdit().at(-1)).toBe(1);
    run(2, []);
    expect(shownSinceEdit().at(-1)).toBe(0);
  }, 60_000);

  it("on its moved line, when the edit adds a line above it", async () => {
    const { shown, edit, compiled } = await startRun();
    await edit(2, { range: at(0, 11), text: "\n  Added." });
    await compiled(2);
    expect(shown().filter((d) => d.endsWith(WARNING.message))).toEqual([`2:2-2:8 ${WARNING.message}`]);
  }, 60_000);

  it("on its moved line, when its run and compile land after a newer edit", async () => {
    const { workspace, shown, publishedVersion, run, edit, compiled } = await startRun();
    await edit(2, { range: at(3, 14), text: " Again" });
    await compiled(2);
    workspace.hold();
    await edit(3, { range: at(0, 11), text: "\n  Added." });
    await publishedVersion(3);
    run(2);
    expect(shown().filter((d) => d.endsWith(WARNING.message))).toEqual([`2:2-2:8 ${WARNING.message}`]);
    workspace.open();
  }, 60_000);

  it("until a run without its script is accepted", async () => {
    const { workspace } = await start();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: STORY, languageId: "sparkdown", version: 1, text: "scene next\n  Hello.\nend\n" } }));
    const program = workspace.program(MAIN) as SparkProgram;
    const alone = { ...program, scripts: { [MAIN]: 1 } };
    const both = { ...program, scripts: { [MAIN]: 1, [STORY]: 1 } };
    const compiled = (accepted: SparkProgram) => workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: accepted } as never);
    const runtimeInStory = () => workspace.getDiagnostics(both, STORY).filter((d) => d.source === "runtime").length;
    compiled(both);
    workspace.reportRuntimeDiagnostics({ program: { uri: MAIN, scripts: both.scripts }, diagnostics: { [STORY]: [WARNING] } } as never);
    expect(runtimeInStory()).toBe(1);
    compiled(alone);
    workspace.reportRuntimeDiagnostics({ program: { uri: MAIN, scripts: alone.scripts }, diagnostics: {} } as never);
    compiled({ ...both });
    expect(runtimeInStory()).toBe(0);
  }, 60_000);

  it("when its own line is edited (I-4557)", async () => {
    const { shown, edit, run, compiled } = await startRun();
    await edit(2, { range: at(1, 8), text: " Again" });
    await compiled(2);
    expect(shown()).toEqual([missing(2, "a"), missing(4, "b"), `1:2-1:8 ${WARNING.message}`]);
    run(2, []);
    expect(shown()).toEqual([missing(2, "a"), missing(4, "b")]);
  }, 60_000);

  it("except when its text is deleted (I-4557)", async () => {
    const { shown, edit, publishedVersion } = await startRun();
    await edit(2, { range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, text: "" });
    await publishedVersion(2);
    expect(shown()).toEqual([missing(1, "a"), missing(3, "b")]);
  }, 60_000);

  const lastLine = (last: string): Range => ({ start: { line: 0, character: 6 }, end: { line: 1, character: last.length } });
  it.each<[string, string, number, Change]>([
    ["partway through it, as a ranged change", "Goodbye.", 3, { range: lastLine("Goodbye."), text: "" }],
    ["partway through it, as the whole document", "Goodbye.", 3, { text: "Hello." }],
    ["at its start, as a ranged change", "", 0, { range: lastLine(""), text: "" }],
    ["at its start, as the whole document", "", 0, { text: "Hello." }],
  ])("up to the end of the text left when the last line is deleted and it ended %s (I-4557)", async (_, last, character, change) => {
    const range = { start: { line: 0, character: 2 }, end: { line: 1, character } };
    const { shown, edit, publishedVersion } = await startRun("Hello.\n" + last, { ...WARNING, range });
    await edit(2, change);
    await publishedVersion(2);
    expect(shown().filter((d) => d.endsWith(WARNING.message))).toEqual([`0:2-0:6 ${WARNING.message}`]);
  }, 60_000);
});

describe("a project diagnostic on the line being typed stays published until the compile of that text answers (I-4557)", () => {
  type Typed = { range: Range; text: string };
  const typed = (line: number, from: number, to: number, text: string): Typed => ({ range: { start: { line, character: from }, end: { line, character: to } }, text });
  const named = (line: number, from: number, to: number, name: string) => expect.stringMatching(new RegExp(`^${line}:${from}-${line}:${to} .*missing_${name}`));
  const whole = ({ range: { start, end }, text }: Typed) => {
    const lines = TEXT.split("\n");
    const before = [...lines.slice(0, start.line), lines[start.line]!.slice(0, start.character)].join("\n");
    const after = [lines[end.line]!.slice(end.character), ...lines.slice(end.line + 1)].join("\n");
    return { text: before + text + after };
  };

  it.each<[string, Typed, string[]]>([
    ["grown by a letter at the end of its name", typed(2, 18, 18, "b"), [named(2, 9, 19, "a"), missing(4, "b")]],
    ["grown by a letter inside its name", typed(2, 12, 12, "x"), [named(2, 9, 19, "a"), missing(4, "b")]],
    ["grown by a letter before its name", typed(2, 9, 9, "x"), [named(2, 9, 19, "a"), missing(4, "b")]],
    ["shorter by a letter deleted from its name", typed(2, 17, 18, ""), [named(2, 9, 17, "a"), missing(4, "b")]],
    ["in place beside a space typed after its name", typed(2, 18, 18, " "), [missing(2, "a"), missing(4, "b")]],
    ["moved by a space typed before its name", typed(2, 9, 9, " "), [named(2, 10, 19, "a"), missing(4, "b")]],
    ["moved by a line break typed before its line", typed(2, 2, 2, "\n  "), [missing(3, "a"), missing(5, "b")]],
    ["in place above a line typed below it", typed(2, 20, 20, "\n  Added."), [missing(2, "a"), missing(5, "b")]],
    ["not at all once its whole name is deleted", typed(2, 9, 18, ""), [missing(4, "b")]],
    ["not at all once its line is deleted", { range: { start: { line: 2, character: 0 }, end: { line: 3, character: 0 } }, text: "" }, [missing(3, "b")]],
  ])("%s, as a ranged change and as the whole document", async (_, change, expected) => {
    expect(await shownWhileCompiling(change)).toEqual(expected);
    expect(await shownWhileCompiling(whole(change))).toEqual(expected);
  }, 60_000);

  it("and is not sent again when that compile reports the same", async () => {
    const { workspace, published, edit } = await start();
    const compiles = vi.spyOn(workspace, "onCompiledTextDocument");
    await edit(2, typed(1, 8, 8, " Again"));
    await vi.waitFor(() => expect(compiles.mock.calls.some(([params]) => params.program.scripts?.[MAIN] === 2)).toBe(true), { timeout: 20_000 });
    expect(published().filter((sent) => sent.version === 2)).toHaveLength(1);
  }, 60_000);

  it("on each line of an edit at several cursors", async () => {
    const expected = [named(2, 9, 19, "a"), named(4, 9, 19, "b")];
    expect(await shownWhileCompiling(typed(4, 18, 18, "x"), typed(2, 18, 18, "x"))).toEqual(expected);
    expect(await shownWhileCompiling({ text: TEXT.replace("missing_a", "missing_ax").replace("missing_b", "missing_bx") })).toEqual(expected);
  }, 60_000);

  it("and is replaced by what that compile reports", async () => {
    const { workspace, shown, publishedVersion, edit } = await start();
    workspace.hold();
    await edit(2, typed(2, 18, 18, "b"));
    await publishedVersion(2);
    expect(shown()).toEqual([named(2, 9, 19, "a"), missing(4, "b")]);
    workspace.open();
    await vi.waitFor(() => expect(shown()).toEqual([named(2, 9, 19, "ab"), missing(4, "b")]), { timeout: 20_000 });
  }, 60_000);
});
