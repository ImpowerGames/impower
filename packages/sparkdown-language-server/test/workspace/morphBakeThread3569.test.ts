import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { report } from "@impower/sparkdown/src/compiler/diagnostics";
import bakeDiagnostics from "@impower/sparkdown/src/morph/bake.diagnostics";
import { channelRefs } from "@impower/sparkdown/src/morph/channel";
import { afterEach, describe, expect, it, vi } from "vitest";
const hashed = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
vi.mock("@impower/sparkdown/src/morph/hash", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@impower/sparkdown/src/morph/hash")>();
  return {
    ...actual,
    hashText: (text: string) => {
      hashed.texts.push(text);
      return actual.hashText(text);
    },
  };
});
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

const MAIN = "file:///project/main.sd";
const OTHER = "file:///project/other.sd";
const BUNNY = "file:///project/bunny.svg";
const RABBIT = "file:///project/rabbit.svg";

const UPPER = "M0,50 C30,5 70,5 100,50 C70,25 30,25 0,50Z";
const LOWER = "M0,50 C30,75 70,75 100,50 C70,85 30,85 0,50Z";
const CLOSED = "M0,50 C30,44 70,44 100,50 C70,50 30,50 0,50Z";
const EYEBALL = "M-5,50 C-5,20 105,20 105,50 C105,80 -5,80 -5,50Z";

const art = (width: number, stroke = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 100">
<g data-name="eyes.open default">
<path data-name="eyeball_white_left" d="${EYEBALL}" fill="#fff"/>
<path data-name="eyelash_left" d="${UPPER}" fill="#111"${stroke}/>
<path data-name="eyelash_left" d="${LOWER}" fill="#111"/>
</g>
<g data-name="eyes.closed"><path data-name="eyelash_left" d="${CLOSED}" fill="#111"/></g>
<g data-name="mouth.shut default"><path data-name="lip" d="M0,80L50,90L100,80Z"/></g>
<g data-name="mouth.wide"><path data-name="lip" d="M0,80L50,99L100,80Z"/></g>
</svg>`;

const CLEAN = art(120);
const BROKEN = art(121, ` stroke="url(#gone)"`);

const BLINK = `define morph.blink {
  method = "bend"
  keyframes {
    (0%) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (100%) {
      eyes {
        state = "open"
      }
    }
  }
}
`;

const CUT = `define morph.cut {
  blend = "cut"
  keyframes {
    (from) {
      mouth {
        state = "shut"
      }
    }
    (50%) {
      mouth {
        state = "wide"
      }
    }
    (to) {
      mouth {
        state = "shut"
      }
    }
  }
}
`;

function compileProgram(uri: string, script: string, images: { uri: string; name: string; svg: string }[]): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    stripImageData: true,
    files: [
      { uri, type: "script", name: uri.split("/").pop()!.replace(".sd", ""), ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      ...images.map(({ uri, name, svg }) => ({ uri, type: "image", name, ext: "svg", src: `/file:/local/${name}.svg?v=1-1`, text: svg })),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri } }).program;
}

const bunny = { uri: BUNNY, name: "bunny", svg: CLEAN };
const rabbit = { uri: RABBIT, name: "rabbit", svg: BROKEN };
const LOOKS = ["[[bunny]]", "[[bunny:eyes.open]]", "[[bunny:mouth.shut]]", "[[bunny:mouth.wide]]", "[[bunny:eyes.open&mouth.wide]]"].join("\n");

function setup() {
  const workspace: any = Object.create(SparkdownLanguageServerWorkspace.prototype);
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.(svg|png)$/,
    _documentVersions: new Map([[MAIN, 1], [OTHER, 1], [BUNNY, 1], [RABBIT, 1]]),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map<string, any>([
      [BUNNY, { uri: BUNNY, text: CLEAN }],
      [RABBIT, { uri: RABBIT, text: BROKEN }],
    ]),
    _programStates: new Map(),
    _entryPrograms: new Map(),
    _fileChanges: 0,
    _morphInlineWorkerContent: "the worker's script",
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  const published = (uri: string) =>
    workspace.sendNotification.mock.calls
      .filter(([method, params]: any) => method === "textDocument/publishDiagnostics" && params.uri === uri)
      .map(([, params]: any) => params.diagnostics.map((d: any) => d.code));
  return { workspace, published };
}

class TestWorker {
  static started: TestWorker[] = [];
  onmessage: ((event: any) => void) | null = null;
  terminated = false;
  received: any[] = [];

  constructor() {
    TestWorker.started.push(this);
  }

  postMessage(message: any) {
    this.received.push(structuredClone(message));
  }

  terminate() {
    this.terminated = true;
  }

  cancelled() {
    return this.received.filter(({ type }) => type === "cancel").map(({ id }) => id);
  }

  async answer(id: number, diagnostics: any[] = []) {
    const { input } = this.received.find((message) => message.type === "bake" && message.id === id);
    this.onmessage?.({ data: { id, artifact: { key: input.key, status: "live", rest: "", parts: [], diagnostics } } });
    await settle();
  }
}

const withWorkers = () => {
  TestWorker.started = [];
  vi.stubGlobal("Worker", TestWorker);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:worker");
  return TestWorker.started;
};

const settle = (milliseconds = 10) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const compiled = (workspace: any, program: any) => workspace.onCompiledTextDocument({ textDocument: { uri: program.uri }, program });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the language server's bake batch leaves the editing thread free (I-3569)", () => {
  it("hashes an artwork once for every look of it, and does not list the program's looks for each", async () => {
    const program = compileProgram(MAIN, `${BLINK}\n${LOOKS}\n`, [bunny]);
    const keys = new Set(channelRefs(program.morphs).map(({ ref }) => ref.key));
    expect(keys.size).toBeGreaterThanOrEqual(3);
    let listed = 0;
    const variants = program.morphs.variants;
    Object.defineProperty(program.morphs, "variants", { get: () => ((listed += 1), variants) });
    const { workspace } = setup();
    workspace.programMorphRefs(program);
    listed = 0;
    hashed.texts = [];
    withWorkers();
    compiled(workspace, program);
    await settle();
    expect(hashed.texts.filter((text) => text === CLEAN)).toHaveLength(1);
    expect(listed).toBe(0);
  }, 60_000);

  it("sends every story's pictures to one worker and bakes none of them itself", async () => {
    const workers = withWorkers();
    const { workspace } = setup();
    compiled(workspace, compileProgram(MAIN, `${BLINK}\n${LOOKS}\n`, [bunny]));
    compiled(workspace, compileProgram(OTHER, `${BLINK}\n[[rabbit]]\n`, [rabbit]));
    await settle();
    expect(workers).toHaveLength(1);
    for (let i = 0; i < 20; i++) {
      for (const { type, id } of [...workers[0]!.received]) if (type === "bake") await workers[0]!.answer(id).catch(() => {});
    }
    expect(workers).toHaveLength(1);
    const baked = workers[0]!.received.filter(({ type }) => type === "bake").map(({ input }) => input.uri);
    expect(new Set(baked)).toEqual(new Set([BUNNY, RABBIT]));
  }, 60_000);

  it("cancels the bakes of a picture an edit replaced and shows no problem from its late answer", async () => {
    const workers = withWorkers();
    const { workspace, published } = setup();
    const before = compileProgram(MAIN, `${BLINK}\n[[rabbit]]\n`, [rabbit]);
    compiled(workspace, before);
    await settle();
    expect(workers).toHaveLength(1);
    expect(workers[0]!.received.map(({ type, input }) => [type, input?.uri])).toEqual([["bake", RABBIT]]);
    compiled(workspace, compileProgram(MAIN, `${BLINK}\n[[bunny]]\n`, [bunny]));
    await settle();
    expect(workers[0]!.cancelled()).toEqual([1]);
    await workers[0]!.answer(1, [{ report: report(bakeDiagnostics["pairing-count"], { label: "lip", drawings_fewer: 2, drawings_more: 3 }), morphs: ["blink"], uri: RABBIT }]);
    expect(workspace.morphDiagnostics.has(before.morphs.variants.rabbit[0].key)).toBe(false);
    expect(published(RABBIT).flat()).toEqual([]);
    expect(workers[0]!.received.filter(({ type }) => type === "bake").at(-1).input.uri).toBe(BUNNY);
  }, 60_000);

  it("cancels the bakes of a deleted story", async () => {
    const workers = withWorkers();
    const { workspace } = setup();
    workspace._scriptRules = { close() {} };
    workspace.closeFastTier = () => {};
    compiled(workspace, compileProgram(OTHER, `${BLINK}\n[[rabbit]]\n`, [rabbit]));
    await settle();
    expect(workers).toHaveLength(1);
    workspace.onDeletedFile({ uri: OTHER, name: "other", ext: "sd", type: "script" });
    expect(workers[0]!.cancelled()).toEqual([1]);
  }, 60_000);

  it("lets other work in between short bakes when it has no worker to bake on", async () => {
    const images = Array.from({ length: 30 }, (_, i) => ({ uri: `file:///project/still${i}.svg`, name: `still${i}`, svg: art(200 + i) }));
    const { workspace } = setup();
    workspace._morphInlineWorkerContent = undefined;
    for (const { uri, svg } of images) workspace._watchedFiles.set(uri, { uri, text: svg });
    const program = compileProgram(MAIN, `${CUT}\n${images.map(({ name }) => `[[${name}]]`).join("\n")}\n`, images);
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (time += 1));
    compiled(workspace, program);
    const recorded: number[] = [];
    while (workspace.morphBakeBatches.size > 0) {
      await settle(0);
      recorded.push(workspace.morphDiagnostics.size);
    }
    expect(workspace.morphDiagnostics.size).toBe(30);
    expect(Math.max(...recorded.map((size, i) => size - (recorded[i - 1] ?? 0)))).toBeLessThanOrEqual(10);
  }, 60_000);

  it("ends the worker when the server shuts down and publishes nothing for the pictures left", async () => {
    const workers = withWorkers();
    const { workspace, published } = setup();
    compiled(workspace, compileProgram(MAIN, `${BLINK}\n${LOOKS}\n[[rabbit]]\n`, [bunny, rabbit]));
    await settle();
    const before = published(RABBIT).length;
    expect(workers).toHaveLength(1);
    workspace.stopMorphBakes();
    await settle();
    expect(workers.map(({ terminated }) => terminated)).toEqual([true]);
    expect(workspace.morphDiagnostics.size).toBe(0);
    expect(published(RABBIT)).toHaveLength(before);
  }, 60_000);

  it("after the server shuts down, records and publishes no problem for a batch still baking or a compile that arrives later", async () => {
    const workers = withWorkers();
    const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const { workspace } = setup();
    const program = compileProgram(MAIN, `${BLINK}\n[[rabbit]]\n`, [rabbit]);
    workspace.onCompiledTextDocument({ program: { ...program, uri: undefined } });
    await settle();
    expect(workers).toHaveLength(1);
    workspace.stopMorphBakes();
    compiled(workspace, compileProgram(OTHER, `${BLINK}\n[[bunny]]\n`, [bunny]));
    await settle(50);
    expect(workspace.morphDiagnostics.size).toBe(0);
    const codes = workspace.sendNotification.mock.calls.flatMap(([, params]: any) => (params?.diagnostics ?? []).map((d: any) => String(d.code)));
    expect(codes.filter((code: string) => code.includes("unreadable"))).toEqual([]);
    expect(revoked).toHaveBeenCalledWith("blob:worker");
  }, 60_000);

  it("stops a picture it bakes on its own thread when the server shuts down", async () => {
    const { workspace } = setup();
    workspace._morphInlineWorkerContent = undefined;
    const program = compileProgram(MAIN, `${BLINK}\n[[bunny]]\n`, [bunny]);
    workspace._entryPrograms.set(MAIN, program);
    vi.spyOn(performance, "now").mockImplementation(((time) => () => (time += 50))(0));
    const render = workspace.morphRestRender(program.context, { $type: "image", $name: "bunny" });
    await settle(0);
    workspace.stopMorphBakes();
    expect(await render).toBeUndefined();
  }, 60_000);
});
