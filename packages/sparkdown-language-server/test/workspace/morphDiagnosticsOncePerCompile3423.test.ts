import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import bakeDiagnostics from "@impower/sparkdown/src/morph/bake.diagnostics";
import * as morphDiagnostics from "@impower/sparkdown/src/morph/diagnostics";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
vi.mock("@impower/sparkdown/src/morph/diagnostics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@impower/sparkdown/src/morph/diagnostics")>();
  return { ...actual, morphEditorDiagnostics: vi.fn(actual.morphEditorDiagnostics) };
});
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const main = "file:///project/main.sd";
const scripts = [main, "file:///project/one.sd", "file:///project/two.sd", "file:///project/three.sd"];
const asset = "file:///project/mia.svg";

const lips = (...ys: number[]) => ys.map((y) => `<path data-name="lip" d="M0,${y} C30,${y + 25} 70,${y + 25} 100,${y}Z"/>`).join("");
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<g data-name="mouth.smile default">${lips(40, 60)}</g>
<g data-name="mouth.frown">${lips(30, 50, 70)}</g>
</svg>`;

const TALK = `define morph.talk {\n  blend = "cut"\n  timing { trigger = "speech" }\n  keyframes {\n    (from) { mouth { state = "smile" } }\n    (to) { mouth { state = "frown" } }\n  }\n}\n`;
const SCRIPT = `${TALK}\nscene start\n  [[show portrait mia:mouth.smile]]\n  Mia speaks.\nend\n`;

function compile(): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      ...scripts.map((uri, i) => ({
        uri,
        type: "script",
        name: uri.slice(uri.lastIndexOf("/") + 1, -3),
        ext: "sd",
        text: i === 0 ? SCRIPT : `\nscene part${i}\n  Line ${i}.\nend\n`,
        version: 1,
        languageId: "sparkdown",
      })),
      { uri: asset, type: "image", name: "mia", ext: "svg", data: SVG },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: main } }).program;
}

function setup() {
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.svg$/,
    _documentVersions: new Map(scripts.map((uri) => [uri, 1])),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map<string, any>([...scripts.map((uri) => [uri, {}] as [string, any]), [asset, { uri: asset, text: SVG }]]),
    _programStates: new Map(),
    _fileChanges: 0,
    _entryPrograms: new Map(),
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  const compiled = (program: any) => {
    (workspace as any)._programStates.set(main, { program });
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
  };
  const published = (uri: string) =>
    vi
      .mocked(workspace.sendNotification)
      .mock.calls.filter(([method]) => method === "textDocument/publishDiagnostics")
      .map(([, params]) => params as any)
      .filter((p) => p.uri === uri)
      .map((p) => p.diagnostics);
  const morphOn = (uri: string) => (published(uri).at(-1) ?? []).filter((d: any) => Object.hasOwn(bakeDiagnostics, String(d.code)));
  return { workspace, compiled, published, morphOn };
}

const settleBakes = () => new Promise((resolve) => setTimeout(resolve, 200));

afterEach(() => vi.clearAllMocks());

describe("publishing one compile's diagnostics", () => {
  it("collects the program's morph references and their editor diagnostics once, however many scripts it publishes", () => {
    const { workspace, compiled, published } = setup();
    const program = compile();
    const morphRefs = vi.spyOn(workspace as any, "morphRefs");
    const editorDiagnostics = vi.mocked(morphDiagnostics.morphEditorDiagnostics);
    editorDiagnostics.mockClear();
    compiled(program);
    for (const uri of scripts) expect(published(uri)).toHaveLength(1);
    expect(morphRefs).toHaveBeenCalledTimes(1);
    expect(editorDiagnostics).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("still publishes a morph's new bake result on the artwork that uses it", async () => {
    const { compiled, morphOn } = setup();
    compiled(compile());
    expect(morphOn(asset)).toEqual([]);
    await settleBakes();
    expect(morphOn(asset)).toEqual([expect.objectContaining({ code: "pairing-count" })]);
  }, 60_000);
});
