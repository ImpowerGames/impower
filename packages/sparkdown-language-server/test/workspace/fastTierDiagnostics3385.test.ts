import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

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

const UNKNOWN_TAG = /Unknown tag/;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the edited file's shape diagnostics are published from the language server's own parse (I-3385)", () => {
  const TEXT = "scene start\n  Hello.\n  [[show missing_a]]\n  Middle line.\n  [[show missing_b]]\nend\n";

  it("publishes the edited file's shape diagnostics while the compile is held, with the last project diagnostics moved and those on the edited lines dropped", async () => {
    const { workspace, latest } = await start({ [MAIN]: TEXT });
    const settled = latest(MAIN)!.diagnostics.map(described);
    expect(settled.filter((d) => /missing_a/.test(d))).toEqual([expect.stringMatching(/^2:9-2:18 /)]);
    expect(settled.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^4:9-4:18 /)]);

    workspace.hold();
    const delivered = vi.spyOn(workspace, "onCompiledTextDocument");
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Typing [[ here <bogus>.");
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
    expect(shown.filter((d) => /missing_[ac]/.test(d))).toEqual([]);
    expect(shown.filter((d) => /missing_b/.test(d))).toEqual([expect.stringMatching(/^5:9-5:18 /)]);

    workspace.open();
    const text = "scene start\n  Hello.\n  Typing [[ here <bogus>.\n  [[show missing_c]]\n  Middle line.\n  [[show missing_b]]\nend\n";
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

  it("shows, on reopening a script with the same text, the runtime diagnostics of a run reported while it was closed", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    const run = (message: string) =>
      workspace.reportRuntimeDiagnostics({
        program: { uri: MAIN, scripts: { [MAIN]: 1 } },
        diagnostics: { [MAIN]: [{ range: point(1, 2), severity: 1, message }] },
      } as never);
    run("runtime boom 1");
    await quietly(() => workspace.closeTextDocument({ textDocument: { uri: MAIN } }));
    run("runtime boom 2");
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: MISSING } }));
    workspace.hold();
    await edit(workspace, MAIN, 2, point(0, 11), "\n  Typing [[ here.");
    await vi.waitFor(() => expect(latest(MAIN)?.version).toBe(2), { timeout: 10_000 });
    const shown = latest(MAIN)!.diagnostics.map(described);
    workspace.open();
    expect(shown.filter((d) => /runtime boom|missing_a/.test(d))).toEqual([
      expect.stringMatching(/^3:9-3:18 .*missing_a/),
      expect.stringMatching(/^2:2-2:2 .*runtime boom 2/),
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

  it("discards the compile of an entry deleted while it ran, leaving no program or problems of it behind", async () => {
    const { workspace, latest } = await start({ [MAIN]: ENTRY, [OTHER]: MISSING.replace("start", "next") }, [MAIN], 0);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(true);
    (workspace as any).markProjectLoaded();
    const gate = gateNextCompile(workspace);
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Then.");
    await gate.sent();
    await quietly(() => workspace.deleteFile(MAIN));
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    const discarded = await gate.release();
    expect(shows((discarded.diagnostics?.[OTHER] ?? []) as never, "missing_a")).toBe(true);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    expect((workspace as any).compiledProgram(MAIN)).toBeUndefined();
    expect(workspace.program(MAIN)).toBeUndefined();
    expect(shows((workspace as any).getFileDiagnostics(OTHER), "missing_a")).toBe(false);
  }, 60_000);

  it("discards the compile of an entry deleted while it ran when a file is created at its uri before it returns, and takes that file's own compiles", async () => {
    const { workspace, latest } = await start({ [MAIN]: ENTRY, [OTHER]: MISSING.replace("start", "next") }, [MAIN], 0);
    (workspace as any).markProjectLoaded();
    Object.assign(workspace, {
      getFileText: async () => "scene start\n  Fresh.\nend\n",
      getFileSrc: async () => MAIN,
      getFileVersion: async () => 0,
      getFileLanguageId: async () => "sparkdown",
    });
    const gate = gateNextCompile(workspace);
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Then.");
    await gate.sent();
    await quietly(() => workspace.deleteFile(MAIN));
    const created = vi.spyOn(workspace, "onCreatedFile");
    const creating = quietly(() => workspace.createFile(MAIN));
    await vi.waitFor(() => expect(created).toHaveBeenCalled(), { timeout: 10_000 });
    const discarded = await gate.release();
    const kept = (workspace as any).compiledProgram(MAIN);
    const otherShown = latest(OTHER)!.diagnostics;
    await creating;
    expect(kept).not.toBe(discarded);
    expect(shows(otherShown, "missing_a")).toBe(false);
    await vi.waitFor(() => expect((workspace as any).compiledProgram(MAIN)?.scripts?.[MAIN]).toBeDefined(), { timeout: 20_000 });
    expect((workspace as any).compiledProgram(MAIN)).not.toBe(discarded);
  }, 60_000);

  it("takes the compiles of an entry opened again after its deletion", async () => {
    const { workspace, latest } = await start({ [MAIN]: MISSING });
    (workspace as any).markProjectLoaded();
    await quietly(() => workspace.deleteFile(MAIN));
    expect(shows(latest(MAIN)!.diagnostics, "missing_a")).toBe(false);
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: MISSING } }));
    await quietly(() => workspace.compile(MAIN, true));
    expect((workspace as any).compiledProgram(MAIN)).toBeDefined();
    expect(shows(latest(MAIN)!.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("does not publish a running compile's problems for a script deleted while it ran", async () => {
    const { workspace, latest } = await start({ [MAIN]: ENTRY, [OTHER]: MISSING.replace("start", "next") }, [MAIN], 0);
    (workspace as any).markProjectLoaded();
    const gate = gateNextCompile(workspace);
    await edit(workspace, MAIN, 2, point(1, 8), "\n  Then.");
    await gate.sent();
    await quietly(() => workspace.deleteFile(OTHER));
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    const ran = await gate.release();
    expect(shows((ran.diagnostics?.[OTHER] ?? []) as never, "missing_a")).toBe(true);
    expect(shows(latest(OTHER)!.diagnostics, "missing_a")).toBe(false);
    expect(workspace.program(OTHER)).not.toBe(ran);
  }, 60_000);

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

describe("a file deleted and created or opened again keeps its compiles (I-3425)", () => {
  const MISSING = "scene start\n  Hello.\n  [[show missing_a]]\nend\n";
  const ENTRY = "scene start\n  Hello.\n  -> next\nend\n";
  const IMAGE_A = "file:///project/a/hero.png";
  const IMAGE_B = "file:///project/b/hero.png";
  const shows = (diagnostics: Published["diagnostics"] | undefined, name: string) =>
    (diagnostics ?? []).some((d) => new RegExp(name).test(messageOf(d.message)));

  async function begin(texts: Record<string, string>, images: string[] = [], opened: string[] = Object.keys(texts)) {
    vi.stubGlobal("self", globalThis);
    const workspace = new TestWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
    workspace.loadConfiguration({ scriptFiles: "**/*.sd", imageFiles: "**/*.png" });
    const scripts = files(texts, 0);
    const pictures = images.map((uri) => ({ uri, type: "image", name: "hero", ext: "png", src: uri }));
    const all = [...scripts, ...pictures];
    await quietly(() => workspace.loadCompiler({ files: all, workspace: "file:///project" } as never));
    for (const file of all) (workspace as any)._watchedFiles.set(file.uri, file);
    workspace.loadDocuments({ files: scripts.map((file) => ({ ...file })) });
    (workspace as any).markProjectLoaded();
    const latest = (uri: string) =>
      sent.mock.calls
        .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === uri)
        .map(([, params]) => params as Published)
        .at(-1);
    for (const uri of opened) {
      await quietly(() => workspace.openTextDocument({ textDocument: { uri, languageId: "sparkdown", version: 1, text: texts[uri]! } }));
    }
    await quietly(() => workspace.compile(MAIN, true));
    return { workspace, latest };
  }

  const readsFromDisk = (workspace: TestWorkspace, text: () => Promise<string>) =>
    Object.assign(workspace, {
      getFileText: text,
      getFileSrc: async (uri: string) => uri,
      getFileVersion: async () => 0,
      getFileLanguageId: async () => "sparkdown",
    });

  it("compiles a closed entry deleted and created again without waiting for the deletion", async () => {
    const { workspace, latest } = await begin({ [MAIN]: MISSING }, [], []);
    expect(shows(latest(MAIN)?.diagnostics, "missing_a")).toBe(true);
    readsFromDisk(workspace, async () => MISSING);
    await quietly(() => Promise.all([workspace.deleteFile(MAIN), workspace.createFile(MAIN)]));
    expect(await quietly(() => workspace.compile(MAIN, true))).toBeDefined();
    expect((workspace as any).compiledProgram(MAIN)).toBeDefined();
    expect(shows(latest(MAIN)?.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("compiles an open entry deleted and created again without waiting for the deletion", async () => {
    const { workspace, latest } = await begin({ [MAIN]: MISSING }, [], [MAIN]);
    readsFromDisk(workspace, async () => MISSING);
    await quietly(() => Promise.all([workspace.deleteFile(MAIN), workspace.createFile(MAIN)]));
    expect(await quietly(() => workspace.compile(MAIN, true))).toBeDefined();
    expect((workspace as any).compiledProgram(MAIN)).toBeDefined();
    expect(shows(latest(MAIN)?.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("gives a closed script deleted and created again without waiting a program and its problems", async () => {
    const otherText = MISSING.replace("start", "next");
    const { workspace, latest } = await begin({ [MAIN]: ENTRY, [OTHER]: otherText }, [], [MAIN]);
    expect(shows(latest(OTHER)?.diagnostics, "missing_a")).toBe(true);
    readsFromDisk(workspace, async () => otherText);
    await quietly(() => Promise.all([workspace.deleteFile(OTHER), workspace.createFile(OTHER)]));
    await quietly(() => workspace.compile(MAIN, true));
    expect(workspace.program(OTHER)).toBeDefined();
    expect(shows(latest(OTHER)?.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("publishes the problems of an image deleted and created again", async () => {
    const { workspace, latest } = await begin({ [MAIN]: "scene start\n  Hello.\nend\n" }, [IMAGE_A, IMAGE_B], [MAIN]);
    expect(shows(latest(IMAGE_B)?.diagnostics, "Asset name collision")).toBe(true);
    await quietly(() => workspace.deleteFile(IMAGE_B));
    expect(shows(latest(IMAGE_B)?.diagnostics, "Asset name collision")).toBe(false);
    Object.assign(workspace, {
      getFileSrc: async (uri: string) => uri,
      getFileVersion: async () => 0,
      getFileLanguageId: async () => "",
    });
    await quietly(() => workspace.createFile(IMAGE_B));
    await quietly(() => workspace.compile(MAIN, true));
    expect(shows(latest(IMAGE_B)?.diagnostics, "Asset name collision")).toBe(true);
  }, 60_000);

  it("compiles a deleted entry opened again while the file created at its uri is still being read", async () => {
    const { workspace, latest } = await begin({ [MAIN]: MISSING }, [], [MAIN]);
    await quietly(() => workspace.deleteFile(MAIN));
    let read = () => {};
    const reading = new Promise<void>((resolve) => (read = resolve));
    readsFromDisk(workspace, async () => {
      await reading;
      return MISSING;
    });
    const creating = quietly(() => workspace.createFile(MAIN));
    await quietly(() => workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: MISSING } }));
    const program = await quietly(() => workspace.compile(MAIN, true));
    read();
    await creating;
    expect(program).toBeDefined();
    expect(shows(latest(MAIN)?.diagnostics, "missing_a")).toBe(true);
  }, 60_000);

  it("compiles an entry created again after a deletion while a later change to it is being read", async () => {
    const { workspace } = await begin({ [MAIN]: MISSING }, [], []);
    readsFromDisk(workspace, async () => MISSING);
    await quietly(() => workspace.deleteFile(MAIN));
    await quietly(() => workspace.createFile(MAIN));
    expect(await quietly(() => workspace.compile(MAIN, true))).toBeDefined();
    let read = () => {};
    const reading = new Promise<void>((resolve) => (read = resolve));
    readsFromDisk(workspace, async () => {
      await reading;
      return MISSING;
    });
    const changing = quietly(() => workspace.changeFile(MAIN));
    const program = await quietly(() => workspace.compile(MAIN, true));
    read();
    await changing;
    expect(program).toBeDefined();
  }, 60_000);
});
