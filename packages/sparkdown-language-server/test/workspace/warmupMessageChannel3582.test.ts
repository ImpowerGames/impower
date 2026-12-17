import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { topLevelNodes } from "@impower/sparkdown/src/compiler/utils/topLevelNodes";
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

const scene = (n: number) =>
  `scene s${n}\n  Line one of scene ${n}.\n  store x${n} = ${n} + 1\n  [[show missing_${n}]]\n  Line two.\nend\n`;

const TEXT = Array.from({ length: SCENES }, (_, n) => scene(n)).join("") + "scene start\n  Hello.\nend\n";

const files = (text: string) => [
  { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
];

function coldDiagnostics(workspace: TestWorkspace, text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: files(text), workspace: "file:///project" } as never);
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

describe("nextTask MessageChannel path with setImmediate removed (I-3582)", () => {
  it("runs every slice via MessageChannel, yields to an edit between slices, and finishes with cold diagnostics", async () => {
    const OriginalMessageChannel = globalThis.MessageChannel;
    let channelCount = 0;
    let closedPort1Count = 0;
    class CountingMessageChannel extends OriginalMessageChannel {
      constructor() {
        super();
        channelCount += 1;
        const close = this.port1.close.bind(this.port1);
        this.port1.close = () => {
          closedPort1Count += 1;
          return close();
        };
      }
    }
    vi.stubGlobal("self", globalThis);
    vi.stubGlobal("setImmediate", undefined);
    vi.stubGlobal("MessageChannel", CountingMessageChannel);
    expect((globalThis as { setImmediate?: unknown }).setImmediate).toBeUndefined();

    const workspace = new TestWorkspace(silentConnection);
    const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
    vi.spyOn(workspace as any, "requestRefresh").mockImplementation(() => undefined);
    const config = { files: files(TEXT), workspace: "file:///project" };
    await quietly(() => workspace.loadCompiler(config as never));
    Object.assign(workspace as any, { _scriptFilePattern: /\.sd$/ });
    for (const file of config.files) (workspace as any)._watchedFiles.set(file.uri, file);

    const latest = () =>
      sent.mock.calls
        .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as Published).uri === MAIN)
        .map(([, params]) => params as Published)
        .at(-1);

    const fastTier = (workspace as any)._fastTier;
    const registry = fastTier.documents;
    let slices = 0;
    let lowered = 0;
    let typing: Promise<unknown> | undefined;
    let loweredWhenApplied: number | undefined;
    let readyWhenApplied: boolean | undefined;

    const warm = fastTier.warm.bind(fastTier);
    fastTier.warm = (uri: string, more: () => boolean) => {
      if (uri === MAIN) {
        slices += 1;
      }
      return warm(uri, more);
    };

    const update = registry.update.bind(registry);
    registry.update = (params: { textDocument: { uri: string; version: number } }) => {
      if (params.textDocument.uri === MAIN && params.textDocument.version === 2) {
        loweredWhenApplied = lowered;
        readyWhenApplied = fastTier.isReady(MAIN);
      }
      return update(params);
    };

    await quietly(() =>
      workspace.openTextDocument({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: TEXT } }),
    );
    const statements = topLevelNodes(registry.tree(MAIN)).length;
    const compilations = registry._documentStates.get(MAIN).annotators.current.compilations;
    const enter = compilations.enter.bind(compilations);
    compilations.enter = (annotations: unknown[], nodeRef: { node: { parent: { type: { isTop: boolean } } | null } }) => {
      if (nodeRef.node.parent?.type.isTop) {
        lowered += 1;
        typing ??= new Promise((resolve) =>
          setTimeout(() => {
            resolve(
              quietly(() =>
                workspace.changeTextDocument({
                  textDocument: { uri: MAIN, version: 2 },
                  contentChanges: [{ range: { start: { line: 1, character: 19 }, end: { line: 1, character: 19 } }, text: " Typed" }],
                }),
              ),
            );
          }, 0),
        );
      }
      return enter(annotations, nodeRef);
    };

    await vi.waitFor(() => expect(typing).toBeDefined(), { timeout: 20_000 });
    await typing;
    await vi.waitFor(() => expect(fastTier.isReady(MAIN)).toBe(true), { timeout: 20_000 });

    expect(slices).toBeGreaterThan(1);
    expect(channelCount).toBeGreaterThanOrEqual(slices);
    expect(readyWhenApplied).toBe(false);
    expect(loweredWhenApplied).toBeLessThan(statements);
    expect(fastTier.isWarming(MAIN)).toBe(false);

    const typed = registry.get(MAIN).getText();
    await vi.waitFor(() => expect(latest()?.version).toBe(2), { timeout: 20_000 });
    await vi.waitFor(() => expect(closedPort1Count).toBe(channelCount), { timeout: 20_000 });
    await vi.waitFor(() => expect(latest()!.diagnostics.map(described).sort()).toEqual(coldDiagnostics(workspace, typed)), {
      timeout: 30_000,
    });
  }, 60_000);
});
