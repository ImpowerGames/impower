import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const main = "file:///project/main.sd";
const asset = "file:///project/mia.svg";
const REFERENCES = 600;

function compile(): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: main,
        type: "script",
        name: "main",
        ext: "sd",
        text: "\nscene start\n  Mia speaks.\nend\n",
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: main } }).program;
}

const consumer = (key: string) => ({
  variant: "talk",
  ref: { morphs: ["talk"], key, image: "mia", selection: "", groups: [] },
  uri: asset,
});

function setup() {
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.svg$/,
    _documentVersions: new Map([[main, 1]]),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map<string, any>([[main, {}]]),
    _programStates: new Map(),
    _fileChanges: 0,
    _entryPrograms: new Map(),
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  const keysOf = new WeakMap<object, string[]>();
  vi.spyOn(workspace as any, "morphRefs").mockImplementation((program: any) => (keysOf.get(program) ?? []).map(consumer));
  const requested: string[] = [];
  vi.spyOn(workspace as any, "entryMorphHost").mockImplementation(() => ({
    resolve: (ref: { key: string }) => {
      requested.push(ref.key);
      return Promise.resolve({ artifact: { diagnostics: [] }, release: () => {} });
    },
  }));
  const compiled = async (keys: string[], owner = main) => {
    const program = compile();
    program.uri = owner;
    keysOf.set(program, keys);
    (workspace as any)._programStates.set(owner, { program });
    workspace.onCompiledTextDocument({ textDocument: { uri: owner }, program });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const stored = () => (workspace as any).morphDiagnostics as Map<string, unknown>;
  return { compiled, requested, stored };
}

const keys = (prefix: string) => Array.from({ length: REFERENCES }, (_, i) => `${prefix}${i}`);

afterEach(() => vi.restoreAllMocks());

describe(`a program with more than 512 morph references`, () => {
  it("requests no bakes when an unchanged program compiles again", async () => {
    const { compiled, requested } = setup();
    await compiled(keys("k"));
    expect(new Set(requested).size).toBe(REFERENCES);
    requested.length = 0;
    await compiled(keys("k"));
    expect(requested).toEqual([]);
  }, 60_000);

  it("re-bakes only the reference whose source changed", async () => {
    const { compiled, requested } = setup();
    await compiled(keys("k"));
    requested.length = 0;
    const edited = keys("k");
    edited[7] = "changed";
    await compiled(edited);
    expect(requested).toEqual(["changed"]);
  }, 60_000);

  it("keeps the stored bake results bounded by the live references plus 512", async () => {
    const { compiled, stored } = setup();
    for (const prefix of ["a", "b", "c", "d"]) await compiled(keys(prefix));
    expect(stored().size).toBeLessThanOrEqual(REFERENCES + 512);
    for (const key of keys("d")) expect(stored().has(key)).toBe(true);
  }, 60_000);

  it("keeps the bake results of every entry program while another one compiles", async () => {
    const { compiled, requested, stored } = setup();
    const other = "file:///project/other.sd";
    await compiled(keys("main"));
    await compiled(keys("other"), other);
    await compiled(keys("next"));
    for (const key of keys("other")) expect(stored().has(key)).toBe(true);
    requested.length = 0;
    await compiled(keys("other"), other);
    await compiled(keys("next"));
    expect(requested).toEqual([]);
  }, 60_000);
});
