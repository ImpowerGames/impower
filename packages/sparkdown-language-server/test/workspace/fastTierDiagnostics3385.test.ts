import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { endRuns, quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const OTHER = "file:///project/other.sd";

type Range = { start: { line: number; character: number }; end: { line: number; character: number } };
type Published = { uri: string; version?: number; diagnostics: { range: Range; message: unknown; code?: unknown; severity?: number }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);
const at = (range: Range) => `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;
const described = (d: Published["diagnostics"][number]) => `${at(d.range)} ${d.severity ?? ""} ${d.code ?? ""} ${messageOf(d.message)}`;

class HeldWorkspace extends TestWorkspace {
  held: Promise<void> | undefined;
  release: (() => void) | undefined;
  stash: { program: SparkProgram; sources?: Record<string, number> }[] | undefined;

  hold() {
    this.held = new Promise((resolve) => (this.release = resolve));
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

  override onCompiledTextDocument(params: { textDocument?: { uri: string }; program: any; sources?: Record<string, number> }): void {
    if (this.stash) {
      this.stash.push({ program: params.program, ...(params.sources ? { sources: params.sources } : {}) });
      return;
    }
    super.onCompiledTextDocument(params);
  }
}

const files = (texts: Record<string, string>, version = 1) =>
  Object.entries(texts).map(([uri, text]) => ({
    uri,
    type: "script",
    name: uri.split("/").pop()!.replace(/\.sd$/, ""),
    ext: "sd",
    text,
    version,
    languageId: "sparkdown",
  }));

async function start(texts: Record<string, string>, opened = Object.keys(texts), version = 1, root = "file:///project") {
  vi.stubGlobal("self", globalThis);
  const workspace = new HeldWorkspace(silentConnection);
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
  const config = { files: files(texts, version), workspace: root };
  await quietly(() => workspace.loadCompiler(config as never));
  Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
  for (const file of config.files) (workspace as any)._watchedFiles.set(file.uri, file);
  if (opened.length < config.files.length) {
    workspace.loadDocuments({ files: config.files.map((file) => ({ ...file })) });
  }
  const published = (uri: string): Published[] =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === uri)
      .map(([, params]) => params as Published);
  const latest = (uri: string) => published(uri).at(-1);
  for (const uri of opened) {
    await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text: texts[uri]! } }));
  }
  await vi.waitFor(() => expect(opened.every((uri) => latest(uri)?.version === 1)).toBe(true), { timeout: 20_000 });
  return { workspace, published, latest };
}

const edit = (workspace: HeldWorkspace, uri: string, version: number, range: Range, text: string) =>
  quietly(() => workspace.changeTextDocument({ textDocument: { uri, version }, contentChanges: [{ range, text }] }));

const point = (line: number, character: number): Range => ({ start: { line, character }, end: { line, character } });

function coldDiagnostics(workspace: HeldWorkspace, texts: Record<string, string>, uri: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: files(texts), workspace: "file:///project" } as never);
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
    return workspace.getDiagnostics(program, uri).map(described).sort();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

const UNCLOSED = /opens no directive/;

const UNKNOWN_TAG = / unknown-tag /;

afterEach(() => {
  endRuns();
  vi.unstubAllGlobals();
});

describe("the edited file's shape diagnostics are published from the language server's own parse (I-3385)", () => {
  const TEXT = "scene start\n  Hello.\n  [[show missing_a]]\n  Middle line.\n  [[show missing_b]]\nend\n";

  it("publishes the edited file's shape diagnostics while the compile is held, with the last project diagnostics moved, also on the edited lines (I-4557)", async () => {
    const { workspace, latest } = await start({ [MAIN]: TEXT });
    const settled = latest(MAIN)!.diagnostics.map(described);
    expect(settled.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^2:9-2:18 /)]);
    expect(settled.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^4:9-4:18 /)]);

    workspace.hold();
    const delivered = vi.spyOn(workspace, "onCompiledTextDocument");
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here <b2:xx>.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    let shown = latest(MAIN)!.diagnostics.map(described);
    expect(shown.filter((d) => UNCLOSED.test(d))).toEqual([expect.stringMatching(/^2:9-2:11 /)]);
    expect(shown.filter((d) => UNKNOWN_TAG.test(d))).toEqual([expect.stringMatching(/^2:17-2:24 /)]);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
    expect(shown.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^5:9-5:18 /)]);

    await edit(workspace, MAIN, 3, { start: { line: 3, character: 9 }, end: { line: 3, character: 18 } }, "missing_c");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    shown = latest(MAIN)!.diagnostics.map(described);
    expect(delivered).not.toHaveBeenCalled();
    expect(shown.filter((d) => UNCLOSED.test(d))).toEqual([expect.stringMatching(/^2:9-2:11 /)]);
    expect(shown.filter((d) => UNKNOWN_TAG.test(d))).toEqual([expect.stringMatching(/^2:17-2:24 /)]);
    expect(shown.filter((d) => /missing_[ac]/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 .*missing_a/)]);
    expect(shown.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^5:9-5:18 /)]);

    workspace.open();
    const text = "scene start\n  Hello.\n  Typing [[ here <b2:xx>.\n  [[show missing_c]]\n  Middle line.\n  [[show missing_b]]\nend\n";
    await vi.waitFor(() => expect(latest(MAIN)!.diagnostics.some((d) => /missing_c/.test(messageOf(d.message)))).toBe(true), { timeout: 20_000 });
    expect(latest(MAIN)!.version).toBe(3);
    expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(coldDiagnostics(workspace, { [MAIN]: text }, MAIN));
  }, 60_000);

  it("keeps the current version's shape diagnostics when a project result for an older version arrives, and publishes no shape diagnostic twice", async () => {
    const { workspace, latest } = await start({ [MAIN]: TEXT });
    workspace.stash = [];
    await edit(workspace, MAIN, 2, point(1, 8), "\n  First [[ here.");
    await vi.waitFor(() => expect(workspace.stash!.length).toBeGreaterThan(0), { timeout: 20_000 });
    const { program: older, sources } = workspace.stash!.at(-1)!;
    expect(older.scripts[MAIN]).toBe(2);
    expect(sources?.[MAIN]).toBe(workspace.sourceGeneration(MAIN));
    workspace.stash = undefined;
    workspace.hold();

    await edit(workspace, MAIN, 3, point(2, 16), "\n  Second [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    const before = latest(MAIN)!.diagnostics.map(described);

    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: older, ...(sources ? { sources } : {}) });
    const after = latest(MAIN)!;
    expect(after.version).toBe(3);
    const shown = after.diagnostics.map(described);
    expect(shown.filter((d) => UNCLOSED.test(d))).toEqual([expect.stringMatching(/^2:8-2:10 /), expect.stringMatching(/^3:9-3:11 /)]);
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^4:9-4:18 /)]);
    expect(shown.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^6:9-6:18 /)]);
    expect(shown.sort()).toEqual(before.sort());
    workspace.open();
  }, 60_000);

  it("publishes a function body's Luau syntax error once, at the cold compile's range and code, while typing, once settled, and after an edit on another line", async () => {
    const BODY = "function f(t)\nend\n\nscene start\n  Hello.\nend\n";
    const { workspace, latest } = await start({ [MAIN]: BODY });
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 0), "  store x = 1 +\n");
    const typed = "function f(t)\n  store x = 1 +\nend\n\nscene start\n  Hello.\nend\n";
    const cold = coldDiagnostics(workspace, { [MAIN]: typed }, MAIN).filter((d) => / SyntaxError /.test(d));
    expect(cold).toHaveLength(1);
    const syntaxOf = () => latest(MAIN)!.diagnostics.map(described).filter((d) => /Expected identifier when parsing expression/.test(d));
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    expect(syntaxOf()).toEqual(cold);

    workspace.open();
    const settled = coldDiagnostics(workspace, { [MAIN]: typed }, MAIN);
    await vi.waitFor(() => expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(settled), { timeout: 20_000 });
    expect(syntaxOf()).toEqual(cold);

    workspace.hold();
    await edit(workspace, MAIN, 3, { start: { line: 5, character: 7 }, end: { line: 5, character: 8 } }, " there.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    expect(syntaxOf()).toEqual(cold);
    workspace.open();
  }, 60_000);

  it("publishes a malformed number in a define value once while typing, once settled, and after an edit on another line (I-3478)", async () => {
    const DEFINE = "define character.hero {\n  size = 16\n}\n\nscene start\n  Hello.\nend\n";
    const { workspace, latest } = await start({ [MAIN]: DEFINE });
    const malformed = () => latest(MAIN)!.diagnostics.map(described).filter((d) => /Malformed number/.test(d));
    const once = [expect.stringMatching(/^1:9-1:13 /)];
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 11), "px");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    expect(malformed()).toEqual(once);

    workspace.open();
    const typed = DEFINE.replace("16", "16px");
    const settled = coldDiagnostics(workspace, { [MAIN]: typed }, MAIN);
    await vi.waitFor(() => expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(settled), { timeout: 20_000 });
    expect(malformed()).toEqual(once);

    workspace.hold();
    await edit(workspace, MAIN, 3, { start: { line: 5, character: 7 }, end: { line: 5, character: 8 } }, " there.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    expect(malformed()).toEqual(once);
    workspace.open();
  }, 60_000);

  it("publishes a compile of the current version as it is, and sends no fast-tier publish after it", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: TEXT });
    workspace.hold();
    const fast = vi.spyOn(workspace as any, "publishFastTier");
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here.");
    const current = { uri: MAIN, scripts: { [MAIN]: 2 }, files: {}, diagnostics: { [MAIN]: [] } };
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: current });
    const count = published(MAIN).length;
    expect(latest(MAIN)).toMatchObject({ version: 2, diagnostics: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fast).not.toHaveBeenCalled();
    expect(published(MAIN)).toHaveLength(count);
    workspace.open();
  }, 60_000);

  it("publishes, once no edit is pending, what a cold compile of the same text reports for each file", async () => {
    const texts: Record<string, string> = {
      [MAIN]: "// main\n\nscene start\n  Hello.\n  [[show missing_a]]\n  -> next\nend\n",
      [OTHER]: "scene next\n  Over here.\n  [[show missing_b]]\nend\n",
    };
    const { workspace, latest } = await start(texts);
    const lines = (uri: string) => texts[uri]!.split("\n");
    const apply = async (uri: string, version: number, range: Range, text: string) => {
      const all = lines(uri);
      const before = all.slice(0, range.start.line).join("\n") + (range.start.line ? "\n" : "") + all[range.start.line]!.slice(0, range.start.character);
      const after = all[range.end.line]!.slice(range.end.character) + "\n" + all.slice(range.end.line + 1).join("\n");
      texts[uri] = before + text + after;
      await edit(workspace, uri, version, range, text);
    };
    workspace.hold();
    await apply(MAIN, 2, point(3, 8), " Then [[ open.");
    await apply(OTHER, 2, point(1, 12), "\n  [[show missing_c]]");
    workspace.open();
    await apply(MAIN, 3, point(5, 9), "\n  local = 1");
    await apply(MAIN, 4, { start: { line: 4, character: 9 }, end: { line: 4, character: 18 } }, "missing_d");
    await apply(OTHER, 3, point(0, 0), "\n");
    for (const uri of [MAIN, OTHER]) {
      const cold = coldDiagnostics(workspace, texts, uri);
      await vi.waitFor(() => expect(latest(uri)!.diagnostics.map(described).sort()).toEqual(cold), { timeout: 30_000 });
    }
    expect(latest(MAIN)!.version).toBe(4);
    expect(latest(OTHER)!.version).toBe(3);
  }, 90_000);
});

describe("the project baseline of an open script follows its own session, program and edits (I-3385)", () => {
  const MISSING = "scene start\n  Hello.\n  [[show missing_a]]\nend\n";
  const shows = (diagnostics: Published["diagnostics"], name: string) => diagnostics.some((d) => new RegExp(name).test(messageOf(d.message)));

  it("does not adopt a compile from before the script was closed and reopened", async () => {
    const CLEAN = "scene start\n  Hello.\nend\n";
    const { workspace, latest } = await start({ [MAIN]: CLEAN });
    workspace.stash = [];
    await edit(workspace, MAIN, 2, point(1, 8), "\n  [[show missing_stale]]");
    await edit(workspace, MAIN, 3, point(1, 8), "!");
    await vi.waitFor(() => expect(workspace.stash!.some(({ program }) => program.scripts[MAIN] === 3)).toBe(true), { timeout: 20_000 });
    const closed = workspace.stash!.find(({ program }) => program.scripts[MAIN] === 3)!;
    expect(closed.sources?.[MAIN]).toBe(workspace.sourceGeneration(MAIN));
    workspace.stash = undefined;
    const deliver = () => workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: closed.program, sources: closed.sources! });
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: CLEAN } }));
    deliver();
    expect(shows(latest(MAIN)!.diagnostics, "missing_stale")).toBe(false);
    workspace.open();
    await vi.waitFor(() => expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(coldDiagnostics(workspace, { [MAIN]: CLEAN }, MAIN)), { timeout: 20_000 });
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 2), "Oh ");
    await edit(workspace, MAIN, 3, point(1, 5), "!");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    deliver();
    await edit(workspace, MAIN, 4, point(1, 6), "?");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(4), { timeout: 10_000 });
    expect(shows(latest(MAIN)!.diagnostics, "missing_stale")).toBe(false);
    workspace.open();
  }, 60_000);

  it("keeps the compiled project diagnostics of a script opened with the text the project compiled, from its first edit", async () => {
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") }, [MAIN], 0);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: MISSING.replace("start", "next") } }));
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(OTHER)!.diagnostics.map(described);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    workspace.open();
  }, 60_000);

  it("does not adopt the compiled project diagnostics of a script opened with other text at the compiled version", async () => {
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") }, [MAIN], 1);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: "scene next\n  Hello.\n  World.\nend\n" } }));
    await edit(workspace, OTHER, 2, point(1, 2), "Oh ");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    workspace.open();
  }, 60_000);

  it("does not adopt, on reopening, the compile of the text the script held before it was closed", async () => {
    const CLEAN = "scene start\n  Hello.\n  World.\nend\n";
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    expect(shows(latest(MAIN)!.diagnostics, "missing_a")).toBe(true);
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    workspace.onChangedFile({ uri: MAIN, name: "main", ext: "sd", type: "script", text: CLEAN, version: 0, languageId: "sparkdown" });
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: CLEAN } }));
    await edit(workspace, MAIN, 2, point(1, 2), "Oh ");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    expect(shows(latest(MAIN)!.diagnostics, "missing_a")).toBe(false);
    workspace.open();
  }, 60_000);

  it("keeps an open script's fast tier and baseline when another entry compiles", async () => {
    const ELSEWHERE = "file:///elsewhere/main.sd";
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const before = latest(MAIN)!.diagnostics.map(described).sort();
    expect(before.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(before.some((d) => /missing_a/.test(d))).toBe(true);
    workspace.onCompiledTextDocument({
      textDocument: { uri: ELSEWHERE },
      program: { uri: ELSEWHERE, scripts: { [ELSEWHERE]: 1 }, files: {}, diagnostics: {} },
    });
    expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(before);
    workspace.open();
  }, 60_000);

  it("drops the baseline an entry gave a script once the entry's program no longer holds it", async () => {
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\nend\n", [OTHER]: MISSING.replace("start", "next") });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    workspace.hold();
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: { uri: MAIN, scripts: { [MAIN]: 1 }, files: {}, diagnostics: {} } });
    const after = latest(OTHER)!.diagnostics.map(described);
    expect(after.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(after.some((d) => /missing_a/.test(d))).toBe(false);
    workspace.open();
  }, 60_000);

  it("leaves the project diagnostics in place for a change with no content", async () => {
    const { workspace, published } = await start({ [MAIN]: MISSING });
    const count = published(MAIN).length;
    workspace.hold();
    await quietly(() => workspace.changeTextDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [] }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(published(MAIN).slice(count).every((p) => shows(p.diagnostics, "missing_a"))).toBe(true);
    workspace.open();
    await vi.waitFor(() => expect(published(MAIN).at(-1)?.version).toBe(2), { timeout: 20_000 });
    expect(shows(published(MAIN).at(-1)!.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("moves the project diagnostics once for a change sent twice with one version", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    workspace.hold();
    const change = { textDocument: { uri: MAIN, version: 2 }, contentChanges: [{ range: point(1, 8), text: "\n  Added." }] };
    await quietly(() => workspace.changeTextDocument(change));
    await quietly(() => workspace.changeTextDocument(change));
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    expect(latest(MAIN)!.diagnostics.map(described).filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
    workspace.open();
  }, 60_000);

  it("drops the baselines a deleted entry gave the scripts it held", async () => {
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    workspace.hold();
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    await edit(workspace, OTHER, 2, point(1, 2), "Now ");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    workspace.open();
  }, 60_000);

  it("keeps the compiled project diagnostics of a script closed and reopened with the same text, from its first edit", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    expect(shows(latest(MAIN)!.diagnostics, "missing_a")).toBe(true);
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: MISSING } }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("keeps the compiled project diagnostics of a script the client listed without a version, once opened with that text", async () => {
    vi.stubGlobal("self", globalThis);
    const workspace = new HeldWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
    const mainText = "scene start\n  Hello.\n  -> next\nend\n";
    const otherText = MISSING.replace("start", "next");
    await quietly(() =>
      workspace.initialize({
        rootUri: "file:///project",
        capabilities: {},
        initializationOptions: {
          settings: { scriptFiles: "**/*.sd" },
          uri: MAIN,
          workspace: "file:///project",
          files: [
            { uri: MAIN, text: mainText, src: MAIN, version: 1, languageId: "sparkdown" },
            { uri: OTHER, text: otherText, src: OTHER, version: null, languageId: null },
          ],
        },
      } as never),
    );
    const latest = (uri: string) =>
      sent.mock.calls
        .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === uri)
        .map(([, params]) => params as Published)
        .at(-1);
    await vi.waitFor(() => expect(shows(latest(OTHER)?.diagnostics ?? [], "missing_a")).toBe(true), { timeout: 20_000 });
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: otherText } }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    workspace.hold();
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(OTHER)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("leaves an open script alone once an entry that stopped holding it compiles again or is deleted", async () => {
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") });
    workspace.hold();
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: { uri: MAIN, scripts: { [MAIN]: 2 }, files: {}, diagnostics: {} } });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    expect(latest(OTHER)!.diagnostics.some((d) => UNCLOSED.test(messageOf(d.message)))).toBe(true);
    const fast = vi.spyOn(workspace as any, "publishFastTier");
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: { uri: MAIN, scripts: { [MAIN]: 3 }, files: {}, diagnostics: {} } });
    expect(fast.mock.calls.filter(([uri]) => uri === OTHER)).toEqual([]);
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    const after = latest(OTHER)!.diagnostics.map(described);
    workspace.open();
    expect(after.some((d) => UNCLOSED.test(d))).toBe(true);
  }, 60_000);

  it("keeps the shape diagnostics of an open script without a baseline when the entry that last published it is deleted", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") }, [MAIN], 0);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: "scene next\n  Changed.\nend\n" } }));
    await edit(workspace, OTHER, 2, point(1, 10), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    expect(latest(OTHER)!.diagnostics.some((d) => UNCLOSED.test(messageOf(d.message)))).toBe(true);
    const count = published(OTHER).length;
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    const sent = published(OTHER).slice(count);
    workspace.open();
    expect(sent.every((p) => p.diagnostics.some((d) => UNCLOSED.test(messageOf(d.message))))).toBe(true);
    expect(latest(OTHER)!.diagnostics.some((d) => UNCLOSED.test(messageOf(d.message)))).toBe(true);
  }, 60_000);

  it("sends one publish, without an empty one first, for an open script whose baseline a deleted entry gave", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") });
    workspace.hold();
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    const count = published(OTHER).length;
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    const sent = published(OTHER).slice(count);
    workspace.open();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.diagnostics.some((d) => UNCLOSED.test(messageOf(d.message)))).toBe(true);
    expect(shows(sent[0]!.diagnostics, "missing_a")).toBe(false);
  }, 60_000);

  it("does not adopt, for a script opened after its entry was deleted, that entry's last compile", async () => {
    const otherText = MISSING.replace("start", "next");
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: otherText }, [MAIN], 0);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    (workspace as any).markProjectLoaded();
    await quietly(() => workspace.deleteFile(MAIN));
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: otherText } }));
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(OTHER)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.some((d) => /missing_a/.test(d))).toBe(false);
  }, 60_000);

  it("keeps an open script's baseline when another entry's run reports, and clears the runtime diagnostics of the earlier run", async () => {
    const ELSEWHERE = "file:///elsewhere/main.sd";
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: MISSING.replace("start", "next") });
    workspace.onCompiledTextDocument({ textDocument: { uri: ELSEWHERE }, program: { uri: ELSEWHERE, scripts: { [ELSEWHERE]: 1 }, files: {}, diagnostics: {} } });
    workspace.reportRuntimeDiagnostics({
      program: { uri: MAIN, scripts: { [MAIN]: 1, [OTHER]: 1 } },
      diagnostics: { [OTHER]: [{ range: point(2, 2), severity: 1, message: "runtime boom" }] },
    } as never);
    expect(shows(latest(OTHER)!.diagnostics, "runtime boom")).toBe(true);
    workspace.hold();
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    expect(shows(latest(OTHER)!.diagnostics, "runtime boom")).toBe(true);
    workspace.reportRuntimeDiagnostics({ program: { uri: ELSEWHERE, scripts: { [ELSEWHERE]: 1 } }, diagnostics: {} } as never);
    const after = latest(OTHER)!.diagnostics.map(described);
    workspace.open();
    expect(after.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(after.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
    expect(after.some((d) => /runtime boom/.test(d))).toBe(false);
  }, 60_000);

  it("computes and sends nothing for a project result it does not adopt", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: MISSING });
    await edit(workspace, MAIN, 2, point(1, 8), "!");
    await vi.waitFor(() => expect((workspace as any).projectBaselines.get(MAIN)?.compiledVersion).toBe(2), { timeout: 20_000 });
    expect(latest(MAIN)?.version).toBe(2);
    const count = published(MAIN).length;
    const fast = vi.spyOn(workspace as any, "publishFastTier");
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: { uri: MAIN, scripts: { [MAIN]: 1 }, files: {}, diagnostics: {} } as never });
    expect(fast).not.toHaveBeenCalled();
    expect(published(MAIN)).toHaveLength(count);
  }, 60_000);

  it("publishes a later run's runtime diagnostics for a script closed and reopened with the same text", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    const run = (message: string) =>
      workspace.reportRuntimeDiagnostics({
        program: { uri: MAIN, scripts: { [MAIN]: 1 } },
        diagnostics: { [MAIN]: [{ range: point(1, 2), severity: 1, message }] },
      } as never);
    run("runtime boom 1");
    expect(shows(latest(MAIN)!.diagnostics, "runtime boom 1")).toBe(true);
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: MISSING } }));
    await new Promise((resolve) => setTimeout(resolve, 750));
    run("runtime boom 2");
    const shown = latest(MAIN)!;
    expect(shown.version).toBe(1);
    expect(shows(shown.diagnostics, "runtime boom 1")).toBe(false);
    expect(shows(shown.diagnostics, "runtime boom 2")).toBe(true);
    expect(shows(shown.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("publishes a run's runtime diagnostics for a script opened at another version than the one the project compiled", async () => {
    const otherText = MISSING.replace("start", "next");
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: otherText }, [MAIN], 0);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: otherText } }));
    workspace.reportRuntimeDiagnostics({
      program: { uri: MAIN, scripts: { [MAIN]: 1, [OTHER]: 0 } },
      diagnostics: { [OTHER]: [{ range: point(2, 2), severity: 1, message: "runtime on other" }] },
    } as never);
    const shown = latest(OTHER)!;
    workspace.open();
    expect(shown.version).toBe(1);
    expect(shows(shown.diagnostics, "runtime on other")).toBe(true);
    expect(shows(shown.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("does not adopt, for a script opened after its entry compiled without it, that entry's earlier compile", async () => {
    const otherText = MISSING.replace("start", "next");
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: otherText }, [MAIN], 0);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: { uri: MAIN, scripts: { [MAIN]: 2 }, files: {}, diagnostics: {} } });
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: otherText } }));
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(OTHER)!.diagnostics;
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(messageOf(d.message)))).toBe(true);
    expect(shows(shown, "missing_a")).toBe(false);
  }, 60_000);

  const reopen = async (workspace: HeldWorkspace, uri: string, text: string) => {
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri } }));
    await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text } }));
  };

  it("keeps the compiled project diagnostics of a script closed and reopened twice with the same text", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    await reopen(workspace, MAIN, MISSING);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await reopen(workspace, MAIN, MISSING);
    await new Promise((resolve) => setTimeout(resolve, 300));
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("publishes a later run's runtime diagnostics for a script closed and reopened twice with the same text", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    const run = (message: string) =>
      workspace.reportRuntimeDiagnostics({
        program: { uri: MAIN, scripts: { [MAIN]: 1 } },
        diagnostics: { [MAIN]: [{ range: point(1, 2), severity: 1, message }] },
      } as never);
    run("runtime boom 1");
    await reopen(workspace, MAIN, MISSING);
    await new Promise((resolve) => setTimeout(resolve, 750));
    await reopen(workspace, MAIN, MISSING);
    await new Promise((resolve) => setTimeout(resolve, 750));
    run("runtime boom 2");
    const shown = latest(MAIN)!;
    expect(shown.version).toBe(1);
    expect(shows(shown.diagnostics, "runtime boom 1")).toBe(false);
    expect(shows(shown.diagnostics, "runtime boom 2")).toBe(true);
    expect(shows(shown.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("shows, on reopening a script closed with edits no compile has reached, the runtime diagnostics of a run reported while it was closed, moved through those edits", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: MISSING });
    const run = (message: string) =>
      workspace.reportRuntimeDiagnostics({
        program: { uri: MAIN, scripts: { [MAIN]: 1 } },
        diagnostics: { [MAIN]: [{ range: point(2, 2), severity: 1, message }] },
      } as never);
    run("runtime boom 1");
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Added.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    run("runtime boom 2");
    await quietly(() =>
      workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: "scene start\n  Hello.\n  Added.\n  [[show missing_a]]\nend\n" } }),
    );
    const count = published(MAIN).length;
    await edit(workspace, MAIN, 2, point(0, 11), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(published(MAIN).length).toBeGreaterThan(count), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.filter((d) => /runtime boom|missing_a/.test(d))).toEqual([
      expect.stringMatching(/^4:9-4:18 .*missing_a/),
      expect.stringMatching(/^4:2-4:2 .*runtime boom 2/),
    ]);
  }, 60_000);

  it("keeps the compiled project diagnostics of a script opened at another version than the one compiled, then closed and reopened", async () => {
    const otherText = MISSING.replace("start", "next");
    const { workspace, latest } = await start({ [MAIN]: "scene start\n  Hello.\n  -> next\nend\n", [OTHER]: otherText }, [MAIN], 0);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: OTHER, languageId: "sparkdown", version: 1, text: otherText } }));
    await reopen(workspace, OTHER, otherText);
    await edit(workspace, OTHER, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(OTHER)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(OTHER)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("keeps the moved project diagnostics of a script closed with edits no compile has reached, and moves a later run's runtime diagnostics with them", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Added.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    await reopen(workspace, MAIN, "scene start\n  Hello.\n  Added.\n  [[show missing_a]]\nend\n");
    workspace.reportRuntimeDiagnostics({
      program: { uri: MAIN, scripts: { [MAIN]: 1 } },
      diagnostics: { [MAIN]: [{ range: point(2, 2), severity: 1, message: "runtime boom" }] },
    } as never);
    const shown = latest(MAIN)!;
    workspace.open();
    expect(shown.version).toBe(1);
    expect(shown.diagnostics.map(described).filter((d) => /missing_a|runtime boom/.test(d))).toEqual([
      expect.stringMatching(/^3:9-3:18 .*missing_a/),
      expect.stringMatching(/^3:2-3:2 .*runtime boom/),
    ]);
  }, 60_000);

  it("keeps the compiled project diagnostics of an unchanged script, opened, that a standalone entry compiled, and publishes that entry's runs for it", async () => {
    const A = "file:///standalone/a.sd";
    const B = "file:///standalone/b.sd";
    const bText = MISSING.replace("start", "next");
    const { workspace, latest } = await start({ [A]: "scene start\n  Hello.\n  -> next\nend\n", [B]: bText }, [A], 0, "file:///standalone");
    expect(shows(latest(B)!.diagnostics, "missing_a")).toBe(true);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: B, languageId: "sparkdown", version: 1, text: bText } }));
    workspace.reportRuntimeDiagnostics({
      program: { uri: A, scripts: { [A]: 1, [B]: 0 } },
      diagnostics: { [B]: [{ range: point(2, 2), severity: 1, message: "runtime on b" }] },
    } as never);
    const ran = latest(B)!;
    await edit(workspace, B, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(B)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(B)!.diagnostics.map(described);
    workspace.open();
    expect(ran.version).toBe(1);
    expect(shows(ran.diagnostics, "runtime on b")).toBe(true);
    expect(shows(ran.diagnostics, "missing_a")).toBe(true);
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  const gateNextCompile = (workspace: HeldWorkspace) => {
    const connection = (workspace as any)._compilerChannelConnection;
    const send = connection.sendRequest.bind(connection);
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let gated = false;
    let program: SparkProgram | undefined;
    const spy = vi.spyOn(connection, "sendRequest").mockImplementation(async (...args: any[]) => {
      const result = await send(...args);
      if (!gated && args[0]?.method === "compiler/compile") {
        gated = true;
        await answered;
        program = (result as { program: SparkProgram }).program;
      }
      return result;
    });
    return {
      sent: () => vi.waitFor(() => expect(gated).toBe(true), { timeout: 10_000 }),
      release: async () => {
        answer();
        await vi.waitFor(() => expect(program).toBeDefined(), { timeout: 20_000 });
        spy.mockRestore();
        await new Promise((resolve) => setTimeout(resolve, 100));
        return program!;
      },
    };
  };

  const ENTRY = "scene start\n  Hello.\n  -> next\nend\n";

  it("keeps the project diagnostics of a script closed while its entry compiled the text it closed with, once reopened with that text", async () => {
    const { workspace, published, latest } = await start({ [MAIN]: MISSING });
    const gate = gateNextCompile(workspace);
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Added.");
    await gate.sent();
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    await gate.release();
    workspace.hold();
    await quietly(() =>
      workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: "scene start\n  Hello.\n  Added.\n  [[show missing_a]]\nend\n" } }),
    );
    const count = published(MAIN).length;
    await edit(workspace, MAIN, 2, point(2, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(published(MAIN).length).toBeGreaterThan(count), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^4:9-4:18 /)]);
  }, 60_000);

  it("keeps the project diagnostics of an untouched script closed while another script's edit compiled its entry, once reopened", async () => {
    const mainText = "scene start\n  Hello.\n  [[show missing_a]]\n  -> next\nend\n";
    const { workspace, latest } = await start({ [MAIN]: mainText, [OTHER]: "scene next\n  Over here.\nend\n" });
    const gate = gateNextCompile(workspace);
    await edit(workspace, OTHER, 2, point(1, 12), "\n  More.");
    await gate.sent();
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    await gate.release();
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: mainText } }));
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.some((d) => UNCLOSED.test(d))).toBe(true);
    expect(shown.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("publishes a standalone entry's runs for an unchanged sibling with no problems of its own, once opened", async () => {
    const A = "file:///standalone/a.sd";
    const B = "file:///standalone/b.sd";
    const bText = "scene next\n  Clean sibling.\nend\n";
    const { workspace, latest } = await start({ [A]: ENTRY, [B]: bText }, [A], 0, "file:///standalone");
    expect((workspace as any).compiledProgram(A)?.scripts?.[B]).toBe(0);
    workspace.hold();
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: B, languageId: "sparkdown", version: 1, text: bText } }));
    workspace.reportRuntimeDiagnostics({
      program: { uri: A, scripts: { [A]: 1, [B]: 0 } },
      diagnostics: { [B]: [{ range: point(1, 2), severity: 1, message: "runtime on clean b" }] },
    } as never);
    const ran = latest(B);
    workspace.open();
    expect(ran?.version).toBe(1);
    expect(shows(ran!.diagnostics, "runtime on clean b")).toBe(true);
  }, 60_000);

  it("clears an earlier run's runtime diagnostics when a later run reports after more edits than the trail holds", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    const run = (diagnostics: Record<string, unknown[]>) =>
      workspace.reportRuntimeDiagnostics({ program: { uri: MAIN, scripts: { [MAIN]: 1 } }, diagnostics } as never);
    run({ [MAIN]: [{ range: point(2, 2), severity: 1, message: "runtime boom 1" }] });
    expect(shows(latest(MAIN)!.diagnostics, "runtime boom 1")).toBe(true);
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Added.");
    for (let version = 3; version <= 514; version++) {
      await edit(workspace, MAIN, version, point(1, 2), "a");
    }
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(514), { timeout: 10_000 });
    expect(shows(latest(MAIN)!.diagnostics, "runtime boom 1")).toBe(true);
    run({});
    await edit(workspace, MAIN, 515, point(1, 2), "b");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(515), { timeout: 10_000 });
    const after = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(after.some((d) => /runtime boom 1/.test(d))).toBe(false);
    expect(after.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
  }, 60_000);

  it("keeps moved positions and the edit log when a run reports after more edits than the log holds", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    workspace.hold();
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Added.");
    for (let version = 3; version <= 514; version++) {
      await edit(workspace, MAIN, version, point(1, 2), "a");
    }
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(514), { timeout: 10_000 });
    workspace.reportRuntimeDiagnostics({
      program: { uri: MAIN, scripts: { [MAIN]: 1 } },
      diagnostics: { [MAIN]: [{ range: point(2, 2), severity: 1, message: "runtime after overflow" }] },
    } as never);
    const after = latest(MAIN)!.diagnostics.map(described);
    const floor = (workspace as any).fastTierEdits.get(MAIN)?.floor;
    workspace.open();
    expect(after.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^3:9-3:18 /)]);
    expect(floor).toBeGreaterThanOrEqual(2);
  }, 60_000);
});

describe("the script and syntax rules are published from the language server's own parse while the compile is held (I-3392)", () => {
  const RULE = /^\S+ \d* (builtin-global-name|unnamed-clear|declaration-placement|top-level-statement|unclosed-scene) /;
  const RULES = "local x = 1\nscene game\n  Ho.\nend\nlocal function mixer()\n  return 2\nend\nscene start\n  Hello.\n  [[clear]]\nend\n";
  const TYPED = "local x = 1\nscene game\n  Ho.\nend\nlocal function mixer()\n  return 2\nend\nscene start\n  Hello.\n  [[clear]]\nend\nscene config\n  Open.\n";
  const ruled = (shown: string[]) => shown.filter((d) => RULE.test(d)).sort();

  it("publishes, while typing, what a cold compile of the typed text reports for those rules", async () => {
    const { workspace, latest } = await start({ [MAIN]: RULES });
    expect(ruled(latest(MAIN)!.diagnostics.map(described))).toEqual(ruled(coldDiagnostics(workspace, { [MAIN]: RULES }, MAIN)));
    workspace.hold();
    const delivered = vi.spyOn(workspace, "onCompiledTextDocument");

    await edit(workspace, MAIN, 2, point(10, 3), "\nscene config\n  Open.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = ruled(latest(MAIN)!.diagnostics.map(described));
    expect(delivered).not.toHaveBeenCalled();
    expect(shown).toEqual(ruled(coldDiagnostics(workspace, { [MAIN]: TYPED }, MAIN)));
    expect(shown.filter((d) => / builtin-global-name /.test(d))).toEqual([
      expect.stringMatching(/^11:6-11:12 .*'config' is a builtin global/),
      expect.stringMatching(/^1:6-1:10 .*'game' is a builtin global/),
    ]);
    expect(shown.filter((d) => / unnamed-clear /.test(d))).toEqual([expect.stringMatching(/^9:/)]);
    expect(shown.filter((d) => / unclosed-scene /.test(d))).toEqual([expect.stringMatching(/^11:/)]);
    expect(shown.filter((d) => d.startsWith("0:")).map((d) => d.split(" ")[2])).toEqual(["declaration-placement"]);
    workspace.open();
  }, 60_000);

  it("publishes an unedited script once when the first compile brings the builtin names", async () => {
    const { published } = await start({ [MAIN]: "scene start\n  Hello.\n  [[show missing_a]]\nend\n" });
    await vi.waitFor(() => expect(published(MAIN).some((p) => p.diagnostics.some((d) => /missing_a/.test(messageOf(d.message))))).toBe(true), {
      timeout: 20_000,
    });
    expect(published(MAIN).map((p) => p.diagnostics.map(described))).toEqual([[expect.stringMatching(/^2:9-2:18 .*missing_a/)]]);
  }, 60_000);

  it("publishes nothing for an open script of another project when this project's first compile brings the builtin names", async () => {
    const ELSEWHERE = "file:///elsewhere/other.sd";
    const texts = { [MAIN]: "scene start\n  Hello.\nend\n", [ELSEWHERE]: "scene start\n  [[show missing_b]]\nend\n" };
    const { workspace, published, latest } = await start(texts, []);
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: ELSEWHERE, languageId: "sparkdown", version: 1, text: texts[ELSEWHERE] } }));
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: texts[MAIN] } }));
    await quietly(() => workspace.compile(MAIN, true));
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(1), { timeout: 20_000 });
    expect(published(ELSEWHERE)).toEqual([]);
  }, 60_000);
});

describe("an edited script's lowering diagnostics and own lints are published from the language server's own lowering while the compile is held (#3402)", () => {
  const CLEAN = "define character.hero {\n  name = \"Hero\"\n}\n\nfunction tally()\n  return 1\nend\n\nscene start\n  It costs {tally()} coins.\n  [[show missing_a]]\n  Middle line.\nend\n";
  const OWN = /^\S+ \d* (lowering|validation|SyntaxError|top-level-statement|LocalUnused) /;
  const own = (shown: string[]) => shown.filter((d) => OWN.test(d)).sort();
  const once = (shown: string[]) => expect([...new Set(shown)]).toEqual(shown);
  const EDITS: [label: string, at: Range, text: string, typed: string, expected: RegExp[]][] = [
    ["an unfinished interpolation", { start: { line: 9, character: 12 }, end: { line: 9, character: 19 } }, "1 +", CLEAN.replace("{tally()}", "{1 +}"), [/^9:15-9:16 1 lowering Expected identifier when parsing expression, got '}'$/]],
    ["an unterminated string in a define property", { start: { line: 1, character: 14 }, end: { line: 1, character: 15 } }, "", CLEAN.replace('"Hero"', '"Hero'), [/^1:9-1:14 1 validation Malformed string/]],
    ["a statement outside every scene", point(3, 0), "The house is quiet.\n", CLEAN.replace("}\n\nfunction", "}\nThe house is quiet.\n\nfunction"), [/^3:0-3:19 1 top-level-statement statement must be inside a scene/]],
    ["an unused local", point(5, 0), "  local spare = 2\n", CLEAN.replace("  return 1", "  local spare = 2\n  return 1"), [/^5:8-5:13 2 LocalUnused /]],
  ];

  it.each(EDITS)("%s", async (_label, at, text, typed, expected) => {
    const { workspace, latest } = await start({ [MAIN]: CLEAN });
    expect(own(latest(MAIN)!.diagnostics.map(described))).toEqual([]);
    workspace.hold();
    const delivered = vi.spyOn(workspace, "onCompiledTextDocument");
    await edit(workspace, MAIN, 2, at, text);
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    expect(delivered).not.toHaveBeenCalled();
    expect(own(shown)).toEqual(expected.map((message) => expect.stringMatching(message)));
    once(shown);
    expect(shown.filter((d) => /missing_a/.test(d))).toHaveLength(1);

    workspace.open();
    const settled = coldDiagnostics(workspace, { [MAIN]: typed }, MAIN);
    await vi.waitFor(() => expect(latest(MAIN)!.diagnostics.map(described).sort()).toEqual(settled), { timeout: 20_000 });
    expect(own(latest(MAIN)!.diagnostics.map(described))).toEqual(own(shown));

    workspace.hold();
    const { line } = workspace.document(MAIN)!.positionAt(typed.indexOf("Middle"));
    await edit(workspace, MAIN, 3, point(line, 2), "The ");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(3), { timeout: 10_000 });
    expect(own(latest(MAIN)!.diagnostics.map(described))).toEqual(own(shown));
    once(latest(MAIN)!.diagnostics.map(described));
    workspace.open();
  }, 60_000);

  it("takes another script's lowering diagnostics and own lints from the compile", async () => {
    const BROKEN = "function spare()\n  local unused = 1\nend\n\nscene next\n  Hi {1 +} there.\nend\n";
    const { workspace, latest } = await start({ [MAIN]: CLEAN, [OTHER]: BROKEN });
    const others = own(latest(OTHER)!.diagnostics.map(described));
    expect(others).toEqual(own(coldDiagnostics(workspace, { [MAIN]: CLEAN, [OTHER]: BROKEN }, OTHER)));
    expect(others).toHaveLength(2);
    workspace.hold();
    await edit(workspace, MAIN, 2, point(11, 2), "The ");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    expect(own(latest(OTHER)!.diagnostics.map(described))).toEqual(others);
    workspace.open();
  }, 60_000);

  it("lowers an opened script before its first edit when the project already compiled its text", async () => {
    const NEXT = CLEAN.replace("scene start", "scene next").replace("function tally", "function sum").replace("{tally()}", "{sum()}");
    const { workspace } = await start({ [MAIN]: CLEAN, [OTHER]: NEXT }, [MAIN]);
    const lowered = (uri: string) => (workspace as any)._fastTier.isReady(uri) as boolean;
    const open = (uri: string, text: string) =>
      quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text } }));
    await vi.waitFor(() => expect(lowered(MAIN)).toBe(true), { timeout: 10_000 });
    workspace.hold();

    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    expect(lowered(MAIN)).toBe(false);
    await open(MAIN, CLEAN);
    await vi.waitFor(() => expect(lowered(MAIN)).toBe(true), { timeout: 10_000 });

    expect(lowered(OTHER)).toBe(false);
    await open(OTHER, NEXT);
    await vi.waitFor(() => expect(lowered(OTHER)).toBe(true), { timeout: 10_000 });
    workspace.open();
  }, 60_000);
});
