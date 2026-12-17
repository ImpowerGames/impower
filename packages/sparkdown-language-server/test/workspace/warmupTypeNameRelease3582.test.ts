import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";

type Range = { start: { line: number; character: number }; end: { line: number; character: number } };
type Published = { uri: string; version?: number; diagnostics: { range: Range; message: unknown; code?: unknown; severity?: number }[] };

const messageOf = (message: unknown) => (typeof message === "string" ? message : (message as { value: string }).value);
const at = (range: Range) => `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;
const described = (d: Published["diagnostics"][number]) => `${at(d.range)} ${d.severity ?? ""} ${d.code ?? ""} ${messageOf(d.message)}`;

const SCENES = 300;

const preludeTypeNames = (() => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [], workspace: "file:///project", useBuiltinsPrelude: true } as never);
  return compiler.builtinTypeNames();
})();

const BUILTIN_TYPE = preludeTypeNames[0]!;

const scene = (n: number) =>
  `scene s${n}\n  Line one of scene ${n}.\n  store x${n} = ${n} + 1\n  [[show missing_${n}]]\n  Line two.\nend\n`;

const TEXT = `store ${BUILTIN_TYPE} = 1\n` + Array.from({ length: SCENES }, (_, n) => scene(n)).join("") + "scene start\n  Hello.\nend\n";

const files = (text: string) => [
  { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
];

function coldDiagnostics(workspace: TestWorkspace, text: string, useBuiltinsPrelude = false): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: files(text),
    workspace: "file:///project",
    useBuiltinsPrelude,
  } as never);
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
    return workspace.getDiagnostics(program, MAIN).map(described).sort();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("a builtin type-name change while a fast-tier publish waits for the warm-up (I-3582)", () => {
  it("sends the waiting publish exactly once with a cold compile's diagnostics when useLoweringTypeNames releases the warm-up", async () => {
    vi.stubGlobal("self", globalThis);
    const workspace = new TestWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
    const config = { files: files(TEXT), workspace: "file:///project", useBuiltinsPrelude: true };
    await quietly(() => workspace.loadCompiler(config as never));
    Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
    for (const file of config.files) (workspace as any)._watchedFiles.set(file.uri, file);

    const publishedFor = (version: number) =>
      sent.mock.calls
        .filter(
          ([method, params]) =>
            method === "textDocument/publishDiagnostics" &&
            (params as Published).uri === MAIN &&
            (params as Published).version === version,
        )
        .map(([, params]) => params as Published);

    const fastTier = (workspace as any)._fastTier;
    const registry = fastTier.documents;

    await quietly(() =>
      workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: TEXT } }),
    );
    await vi.waitFor(() => expect((workspace as any).projectBaselines.has(MAIN)).toBe(true), { timeout: 20_000 });
    vi.spyOn(workspace as any, "compileDocument").mockReturnValue(new Promise(() => {}));
    (workspace as any).useBuiltinTypeNames([]);

    const warm = fastTier.warm.bind(fastTier);
    let triggered: Promise<void> | undefined;
    let warmingBeforeRelease = false;
    let waitingBeforeRelease = false;
    let warmingAfterRelease = true;
    let readyAfterRelease = true;
    let waitingAfterRelease = false;

    fastTier.warm = (uri: string, more: () => boolean) => {
      const done = warm(uri, more);
      if (uri === MAIN && !done && !triggered) {
        triggered = (async () => {
          await quietly(() =>
            workspace.changeTextDocument({
              textDocument: { uri: MAIN, version: 2 },
              contentChanges: [{ range: { start: { line: 2, character: 19 }, end: { line: 2, character: 19 } }, text: " Typed" }],
            }),
          );
          (workspace as any).publishFastTier(MAIN);
          warmingBeforeRelease = fastTier.isWarming(MAIN);
          waitingBeforeRelease = (workspace as any).fastTierWarmPublishes.has(MAIN);
          (workspace as any).useBuiltinTypeNames(preludeTypeNames);
          warmingAfterRelease = fastTier.isWarming(MAIN);
          readyAfterRelease = fastTier.isReady(MAIN);
          waitingAfterRelease = (workspace as any).fastTierWarmPublishes.has(MAIN);
        })();
      }
      return done;
    };

    await vi.waitFor(() => expect(triggered).toBeDefined(), { timeout: 20_000 });
    await triggered;
    expect(warmingBeforeRelease).toBe(true);
    expect(waitingBeforeRelease).toBe(true);
    expect(warmingAfterRelease).toBe(false);
    expect(readyAfterRelease).toBe(false);
    expect(waitingAfterRelease).toBe(true);

    await vi.waitFor(() => expect(fastTier.isReady(MAIN)).toBe(true), { timeout: 20_000 });
    await vi.waitFor(() => expect(publishedFor(2).length).toBeGreaterThanOrEqual(1), { timeout: 20_000 });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const publishes = publishedFor(2);
    expect(publishes).toHaveLength(1);
    const typed = registry.get(MAIN).getText();
    const actual = publishes[0]!.diagnostics.map(described).sort();
    expect(actual.some((line) => line.includes(`'${BUILTIN_TYPE}' is a reserved builtin type/namespace`))).toBe(true);
    expect(actual).toEqual(coldDiagnostics(workspace, typed, true));
  }, 60_000);

  it("also sends the waiting publish exactly once when a prior fast-tier publish lets republishFastTier schedule a timer", async () => {
    vi.stubGlobal("self", globalThis);
    const workspace = new TestWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
    const config = { files: files(TEXT), workspace: "file:///project", useBuiltinsPrelude: true };
    await quietly(() => workspace.loadCompiler(config as never));
    Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
    for (const file of config.files) (workspace as any)._watchedFiles.set(file.uri, file);

    const publishedFor = (version: number) =>
      sent.mock.calls
        .filter(
          ([method, params]) =>
            method === "textDocument/publishDiagnostics" &&
            (params as Published).uri === MAIN &&
            (params as Published).version === version,
        )
        .map(([, params]) => params as Published);

    const fastTier = (workspace as any)._fastTier;
    const registry = fastTier.documents;

    await quietly(() =>
      workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: TEXT } }),
    );
    await vi.waitFor(() => expect((workspace as any).projectBaselines.has(MAIN)).toBe(true), { timeout: 20_000 });
    vi.spyOn(workspace as any, "compileDocument").mockReturnValue(new Promise(() => {}));
    (workspace as any).useBuiltinTypeNames([]);

    await quietly(() =>
      workspace.changeTextDocument({
        textDocument: { uri: MAIN, version: 2 },
        contentChanges: [{ range: { start: { line: 2, character: 19 }, end: { line: 2, character: 19 } }, text: " First" }],
      }),
    );
    await vi.waitFor(() => expect(publishedFor(2).length).toBe(1), { timeout: 20_000 });
    expect((workspace as any)._lastPublishedDiagnostics.get(MAIN)?.fastTier).toBe(true);

    fastTier.release(MAIN);
    (workspace as any).warmFastTier(MAIN);

    const warm = fastTier.warm.bind(fastTier);
    let triggered: Promise<void> | undefined;

    fastTier.warm = (uri: string, more: () => boolean) => {
      const done = warm(uri, more);
      if (uri === MAIN && !done && !triggered) {
        triggered = (async () => {
          await quietly(() =>
            workspace.changeTextDocument({
              textDocument: { uri: MAIN, version: 3 },
              contentChanges: [{ range: { start: { line: 2, character: 25 }, end: { line: 2, character: 25 } }, text: " Second" }],
            }),
          );
          (workspace as any).publishFastTier(MAIN);
          expect(fastTier.isWarming(MAIN)).toBe(true);
          expect((workspace as any).fastTierWarmPublishes.has(MAIN)).toBe(true);
          (workspace as any).useBuiltinTypeNames(preludeTypeNames);
          expect(fastTier.isWarming(MAIN)).toBe(false);
          expect(fastTier.isReady(MAIN)).toBe(false);
        })();
      }
      return done;
    };

    await vi.waitFor(() => expect(triggered).toBeDefined(), { timeout: 20_000 });
    await triggered;
    await vi.waitFor(() => expect(fastTier.isReady(MAIN)).toBe(true), { timeout: 20_000 });
    await vi.waitFor(() => expect(publishedFor(3).length).toBeGreaterThanOrEqual(1), { timeout: 20_000 });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const publishes = publishedFor(3);
    expect(publishes).toHaveLength(1);
    const typed = registry.get(MAIN).getText();
    const actual = publishes[0]!.diagnostics.map(described).sort();
    expect(actual.some((line) => line.includes(`'${BUILTIN_TYPE}' is a reserved builtin type/namespace`))).toBe(true);
    expect(actual).toEqual(coldDiagnostics(workspace, typed, true));
  }, 60_000);
});
