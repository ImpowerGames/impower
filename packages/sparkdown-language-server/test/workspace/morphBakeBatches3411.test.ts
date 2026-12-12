import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { bakeMorphArtifactAsync } from "@impower/sparkdown/src/morph/bake";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const MAIN = "file:///project/main.sd";
const SCRIPT_A = "file:///project/a.sd";
const SCRIPT_B = "file:///project/b.sd";
const BLOCKER = "file:///project/blocker.svg";
const BUNNY = "file:///project/bunny.svg";

const UPPER = "M0,50 C30,5 70,5 100,50 C70,25 30,25 0,50Z";
const LOWER = "M0,50 C30,75 70,75 100,50 C70,85 30,85 0,50Z";
const CLOSED = "M0,50 C30,44 70,44 100,50 C70,50 30,50 0,50Z";
const EYEBALL = "M-5,50 C-5,20 105,20 105,50 C105,80 -5,80 -5,50Z";

const art = (width: number, stroke = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 100">
<g data-name="eyes.open default">
<path data-name="eyeball-white-left" d="${EYEBALL}" fill="#fff"/>
<path data-name="eyelash-left" d="${UPPER}" fill="#111"${stroke}/>
<path data-name="eyelash-left" d="${LOWER}" fill="#111"/>
</g>
<g data-name="eyes.closed"><path data-name="eyelash-left" d="${CLOSED}" fill="#111"/></g>
</svg>`;

const CLEAN = art(120);
const BROKEN = art(120, ` stroke="url(#gone)"`);
const BLOCKING = art(121);

const BLINK = `morph blink {
  method = bend
  keyframes {
    0% {
      eyes {
        state = open
      }
    }
    50% {
      eyes {
        state = closed
      }
    }
    100% {
      eyes {
        state = open
      }
    }
  }
  clips {
    {
      between {
        eyelash-left
      }
      targets {
        eyeball-white-left
      }
    }
  }
}
`;

type Image = { uri: string; name: string; svg: string };

function compileProgram(uri: string, script: string, images: Image[], served: boolean): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...(served ? { stripImageData: true } : {}),
    files: [
      { uri, type: "script", name: uri.split("/").pop()!.replace(".sd", ""), ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      ...images.map((image) => ({
        uri: image.uri,
        type: "image",
        name: image.name,
        ext: "svg",
        ...(served ? { src: `/file:/local/${image.name}.svg?v=1-1`, text: image.svg } : { data: image.svg }),
      })),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri } }).program;
}

function setup(watched: [string, any][]) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const state = { blockerStarted: false, bakes: 0 };
  const service = new MorphBakeService({
    limits: { maxConcurrentBakes: 1 },
    bake: async (input, options) => {
      state.bakes += 1;
      if (input.uri === BLOCKER) {
        state.blockerStarted = true;
        await gate;
      }
      return bakeMorphArtifactAsync(input, options);
    },
  });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.svg$/,
    _documentVersions: new Map(watched.map(([uri]) => [uri, 1])),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map<string, any>(watched),
    _programStates: new Map(),
    _entryPrograms: new Map(),
    _fileChanges: 0,
    _morphService: service,
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  const publishes = (uri: string) =>
    vi
      .mocked(workspace.sendNotification)
      .mock.calls.filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as any).uri === uri)
      .map(([, params]) => (params as any).diagnostics as { code: string }[]);
  const recorded = (key: string) => (workspace as any)._morphDiagnostics?.get(key) as { code: string }[] | undefined;
  return { workspace, publishes, recorded, state, open: () => open() };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
};

const codes = (diagnostics: { code: string }[] | undefined) => (diagnostics ?? []).map((d) => d.code);

afterEach(() => vi.restoreAllMocks());

describe("the language server's morph bakes while files change (I-3411)", () => {
  it("does not bake art edited while its bake waited under the key of the art before the edit", async () => {
    const { workspace, publishes, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
      [BUNNY, { uri: BUNNY, text: CLEAN }],
    ]);
    const images = (bunny: string): Image[] => [
      { uri: BLOCKER, name: "blocker", svg: BLOCKING },
      { uri: BUNNY, name: "bunny", svg: bunny },
    ];
    const before = compileProgram(MAIN, `${BLINK}\n[[blocker]]\n[[bunny]]\n`, images(CLEAN), false);
    const key = before.morphs.variants.bunny[0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: before });
    await until(() => state.blockerStarted);
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: BROKEN });
    workspace.onChangedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image", text: BROKEN });
    open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(recorded(key)).toBeUndefined();
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: CLEAN });
    workspace.onChangedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image", text: CLEAN });
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: compileProgram(MAIN, `${BLINK}\n[[blocker]]\n[[bunny]]\n`, images(CLEAN), false) });
    await until(() => recorded(key) !== undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(codes(recorded(key))).not.toContain("resource-missing");
    expect(codes(publishes(BUNNY).at(-1))).not.toContain("morph-resource-missing");
  }, 60_000);

  it("records nothing for art deleted while its bake waited, and bakes it again once restored", async () => {
    const { workspace, publishes, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: CLEAN }],
      [BUNNY, { uri: BUNNY, text: CLEAN }],
    ]);
    const images: Image[] = [
      { uri: BLOCKER, name: "blocker", svg: CLEAN },
      { uri: BUNNY, name: "bunny", svg: CLEAN },
    ];
    const before = compileProgram(MAIN, `${BLINK}\n[[blocker]]\n[[bunny]]\n`, images, true);
    const key = before.morphs.variants.bunny[0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: before });
    await until(() => state.blockerStarted);
    (workspace as any)._watchedFiles.delete(BUNNY);
    workspace.onDeletedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image" });
    open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(recorded(key)).toBeUndefined();
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: CLEAN });
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: compileProgram(MAIN, `${BLINK}\n[[blocker]]\n[[bunny]]\n`, images, true) });
    await until(() => recorded(key) !== undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(codes(recorded(key))).not.toContain("source-unreadable");
    expect(codes(publishes(BUNNY).at(-1))).not.toContain("morph-source-unreadable");
  }, 60_000);

  for (const [name, leave] of [
    ["is deleted", (workspace: SparkdownLanguageServerWorkspace) => workspace.onDeletedFile({ uri: SCRIPT_A, name: "a", ext: "sd", type: "script" })],
    [
      "drops the art",
      (workspace: SparkdownLanguageServerWorkspace) =>
        workspace.onCompiledTextDocument({
          textDocument: { uri: SCRIPT_A },
          program: compileProgram(SCRIPT_A, `${BLINK}\n[[blocker]]\n`, [{ uri: BLOCKER, name: "blocker", svg: CLEAN }], true),
        }),
    ],
  ] as const) {
    it(`bakes art two stories share for the second when the first story ${name} before the bake's turn`, async () => {
      const { workspace, publishes, recorded, state, open } = setup([
        [SCRIPT_A, {}],
        [SCRIPT_B, {}],
        [BLOCKER, { uri: BLOCKER, text: CLEAN }],
        [BUNNY, { uri: BUNNY, text: CLEAN }],
      ]);
      const first = compileProgram(
        SCRIPT_A,
        `${BLINK}\n[[blocker]]\n[[bunny]]\n`,
        [
          { uri: BLOCKER, name: "blocker", svg: CLEAN },
          { uri: BUNNY, name: "bunny", svg: CLEAN },
        ],
        true,
      );
      const second = compileProgram(SCRIPT_B, `${BLINK}\n[[bunny]]\n`, [{ uri: BUNNY, name: "bunny", svg: CLEAN }], true);
      const key = second.morphs.variants.bunny[0].key;
      expect(first.morphs.variants.bunny[0].key).toBe(key);
      workspace.onCompiledTextDocument({ textDocument: { uri: SCRIPT_A }, program: first });
      await until(() => state.blockerStarted);
      workspace.onCompiledTextDocument({ textDocument: { uri: SCRIPT_B }, program: second });
      leave(workspace);
      open();
      await until(() => recorded(key) !== undefined);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(codes(recorded(key))).not.toContain("source-unreadable");
      expect(codes(publishes(BUNNY).at(-1))).not.toContain("morph-source-unreadable");
    }, 60_000);
  }

  it("cancels a bake a newer compile no longer shows, recording nothing for it", async () => {
    const { workspace, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: CLEAN }],
    ]);
    const before = compileProgram(MAIN, `${BLINK}\n[[blocker]]\n`, [{ uri: BLOCKER, name: "blocker", svg: CLEAN }], true);
    const key = before.morphs.variants.blocker[0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: before });
    await until(() => state.blockerStarted);
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: compileProgram(MAIN, `${BLINK}\nHello.\n`, [], true) });
    open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(state.bakes).toBe(1);
    expect(recorded(key)).toBeUndefined();
  }, 60_000);
});
