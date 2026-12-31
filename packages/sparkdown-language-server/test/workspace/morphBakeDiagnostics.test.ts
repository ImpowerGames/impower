import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { resolvePreviewLayers } from "@impower/sparkdown/src/compiler/syntax";
import { bakeMorphArtifactAsync } from "@impower/sparkdown/src/morph/bake";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getHover } from "../../src/utils/providers/getHover";
import { createImageCompositeOptions } from "../../src/utils/providers/imagePreviewOptions";
import { resolveCompletion } from "../../src/utils/providers/resolveCompletion";
import bakeDiagnostics from "@impower/sparkdown/src/morph/bake.diagnostics";
import { isMorphReport } from "@impower/sparkdown/test/compiler/morphReports";

const main = "file:///project/main.sd";
const asset = "file:///project/bunny.svg";
const twin = "file:///project/rabbit.svg";

const UPPER = "M0,50 C30,5 70,5 100,50 C70,25 30,25 0,50Z";
const LOWER = "M0,50 C30,75 70,75 100,50 C70,85 30,85 0,50Z";
const CLOSED = "M0,50 C30,44 70,44 100,50 C70,50 30,50 0,50Z";
const EYEBALL = "M-5,50 C-5,20 105,20 105,50 C105,80 -5,80 -5,50Z";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100">
<g data-name="eyes.open default">
<path data-name="eyeball_white_left" d="${EYEBALL}" fill="#fff"/>
<path data-name="eyelash_left" d="${UPPER}" fill="#111" stroke="url(#gone)"/>
<path data-name="eyelash_left" d="${LOWER}" fill="#111"/>
</g>
<g data-name="eyes.closed"><path data-name="eyelash_left" d="${CLOSED}" fill="#111"/></g>
</svg>`;

const SCRIPT = `define morph.blink {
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
  clips {
    {
      between {
        "eyelash_left"
      }
      targets {
        "eyeball_white_left"
      }
    }
  }
}

[[bunny]]
`;

function compileServed(script = SCRIPT): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    stripImageData: true,
    files: [
      { uri: main, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      { uri: asset, type: "image", name: "bunny", ext: "svg", src: "/file:/local/bunny.svg?v=1-1", text: SVG },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: main } }).program;
}

function compileInlineTwins(script: string): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: main, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      { uri: asset, type: "image", name: "bunny", ext: "svg", data: SVG },
      { uri: twin, type: "image", name: "rabbit", ext: "svg", data: SVG },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: main } }).program;
}

const previewImage = (markup: string | undefined) => {
  const src = /<img src="([^"]*)"/.exec(markup ?? "")?.[1] ?? "";
  return decodeURIComponent(src);
};

function setup() {
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.svg$/,
    _documentVersions: new Map([[main, 1]]),
    _lastPublishedDiagnostics: new Map(),
    _lastFormattedText: new Map(),
    _watchedFiles: new Map<string, any>([[main, {}], [asset, { uri: asset, text: SVG }]]),
    _programStates: new Map(),
    _entryPrograms: new Map(),
    sendNotification: vi.fn(),
    sendRequest: vi.fn(),
  });
  const publishes = () =>
    vi.mocked(workspace.sendNotification).mock.calls
      .filter(([method]) => method === "textDocument/publishDiagnostics")
      .map(([, params]) => params as any);
  return { workspace, publishes };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
};

afterEach(() => vi.restoreAllMocks());

describe("morph bake diagnostics", () => {
  it("bakes each compiled reference from the server's own copy of the art and publishes what it reports on the art", async () => {
    const { workspace, publishes } = setup();
    const program = compileServed();
    expect(program.context.image.bunny.data).toBeFalsy();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    await until(() => publishes().some((p) => p.uri === asset));
    const published = publishes().filter((p) => p.uri === asset);
    expect(published).toHaveLength(1);
    expect(published[0].diagnostics).toEqual([
      expect.objectContaining({
        severity: 2,
        code: "resource-missing",
        message: expect.stringContaining("Morph `blink` on `bunny`"),
      }),
    ]);
    expect(publishes().filter((p) => p.uri === main).flatMap((p) => p.diagnostics).filter((d: any) => Object.hasOwn(bakeDiagnostics, String(d.code)))).toEqual([]);
  }, 60_000);

  it("one problem in the art shows once, naming every variant it affects", async () => {
    const { workspace, publishes } = setup();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program: compileServed(`${SCRIPT}\n[[bunny:eyes.open]]\n`) });
    await until(() => publishes().some((p) => p.uri === asset));
    const diagnostics = publishes().filter((p) => p.uri === asset).at(-1).diagnostics;
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("Morph `blink` on `bunny`, `bunny:eyes.open`");
  });

  it("a `paints` target the pose does not draw is warned about on the art, once, naming the variants", async () => {
    const { workspace, publishes } = setup();
    const painted = SCRIPT.replace(
      "  clips {",
      '  paints {\n    { targets { "eyelash_left", "eyelash_right" }, state = "eyes.closed", fill = "#c9c9c9", span = "40%" }\n  }\n  clips {',
    );
    const program = compileServed(`${painted}\n[[bunny:eyes.open]]\n`);
    expect(program.diagnostics?.[main]?.filter((d: any) => isMorphReport(d) && d.severity === 1) ?? []).toEqual([]);
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    await until(() => publishes().some((p) => p.uri === asset));
    const diagnostics = publishes().filter((p) => p.uri === asset).at(-1).diagnostics;
    const missing = diagnostics.filter((d: any) => d.code === "paint-target-missing");
    expect(missing).toEqual([expect.objectContaining({ severity: 2 })]);
    expect(missing[0].message).toContain("Morph `blink` on `bunny`, `bunny:eyes.open`");
    expect(missing[0].data.values.label).toBe("eyelash_right");
  });

  it("a recompile with the same keys republishes the bake's diagnostics at once", async () => {
    const { workspace, publishes } = setup();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program: compileServed() });
    await until(() => publishes().some((p) => p.uri === asset));
    const count = publishes().length;
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program: compileServed() });
    expect(publishes().filter((p) => p.uri === asset)).toHaveLength(1);
    expect(publishes().length).toBe(count);
  });

  it("the same art in two files reports on both files, each naming its own variant", async () => {
    const { workspace, publishes } = setup();
    const program = compileInlineTwins(`${SCRIPT}\n[[rabbit]]\n`);
    const [bunnyRef] = program.morphs.variants.bunny;
    const [rabbitRef] = program.morphs.variants.rabbit;
    expect(rabbitRef.key).toBe(bunnyRef.key);
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    await until(() => publishes().some((p) => p.uri === asset) && publishes().some((p) => p.uri === twin));
    const on = (uri: string) => publishes().filter((p) => p.uri === uri).at(-1)?.diagnostics ?? [];
    expect(on(asset).map((d: any) => d.message)).toEqual([expect.stringContaining("Morph `blink` on `bunny`:")]);
    expect(on(twin).map((d: any) => d.message)).toEqual([expect.stringContaining("Morph `blink` on `rabbit`:")]);
  });

  it("a newer compile of the story lets go of the older compile's bakes while the bake they share runs on", async () => {
    const { workspace, publishes } = setup();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let bakes = 0;
    const service = new MorphBakeService({
      bake: async (input, options) => {
        bakes += 1;
        await gate;
        return bakeMorphArtifactAsync(input, options);
      },
    });
    const settled: boolean[][] = [[], []];
    let compile = 0;
    const request = service.request.bind(service);
    service.request = (key, load, options) => {
      const requests = settled[compile]!;
      const at = requests.push(false) - 1;
      const answer = request(key, load, options);
      const mark = () => {
        requests[at] = true;
      };
      answer.then(mark, mark);
      return answer;
    };
    Object.assign(workspace, { _morphService: service });
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program: compileServed() });
    await until(() => bakes > 0);
    expect(bakes).toBe(1);
    compile = 1;
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program: compileServed() });
    await until(() => settled[0]!.every(Boolean));
    expect(settled).toEqual([[true], [false]]);
    expect(bakes).toBe(1);
    open();
    await until(() => publishes().some((p) => p.uri === asset));
    expect(bakes).toBe(1);
    expect(publishes().filter((p) => p.uri === asset)).toHaveLength(1);
  }, 60_000);
});

describe("morph previews through the providers", () => {
  const lineOf = (text: string, needle: string) => text.split("\n").findIndex((line) => line.includes(needle));

  it("hovering a variant the morph plays on shows its rest render", async () => {
    const { workspace } = setup();
    const program = compileServed();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: main, text: SCRIPT, version: 1, languageId: "sparkdown" } });
    const position = { line: lineOf(SCRIPT, "[[bunny]]"), character: 4 };
    const hover = await getHover(documents.get(main), documents.tree(main), documents.annotations(main), program, undefined, position, createImageCompositeOptions(workspace));
    const shown = previewImage((hover?.contents as any)?.value);
    expect(shown).toContain("<mask");
    const plain = await getHover(documents.get(main), documents.tree(main), documents.annotations(main), program, undefined, position, {});
    expect(previewImage((plain?.contents as any)?.value)).not.toContain("<mask");
  });

  it("a + composition previews each layer the blink plays on as that layer's rest render", async () => {
    const { workspace } = setup();
    const program = compileServed();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    const composed = { $type: "layeredimage", $name: "bunny+bunny:eyes.closed", assets: [{ $type: "image", $name: "bunny" }, { $type: "filteredimage", $name: "bunny:eyes.closed" }] };
    program.context.filteredimage["bunny:eyes.closed"] ??= { $type: "filteredimage", $name: "bunny:eyes.closed", image: { $name: "bunny" }, attributes: ["eyes.closed"] };
    const layers = await resolvePreviewLayers(program.context, composed, createImageCompositeOptions(workspace));
    expect(layers).toHaveLength(2);
    expect(decodeURIComponent(layers[0]!.src)).toContain("<mask");
    expect(decodeURIComponent(layers[1]!.src)).toContain("<mask");
  });

  it("a completion candidate no script names yet previews as its rest render, whatever it chooses in the driven group", async () => {
    const { workspace } = setup();
    const program = compileServed();
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    expect(program.morphs.variants["bunny:eyes.open"]).toBeUndefined();
    const item = { label: "open", data: { uri: main, type: "image", name: "bunny", filtered: { image: "bunny", attributes: ["eyes.open"] } } };
    const resolved = await resolveCompletion({ ...item }, program, createImageCompositeOptions(workspace));
    expect(previewImage((resolved.documentation as any)?.value)).toContain("<mask");
    const closed = { label: "closed", data: { uri: main, type: "image", name: "bunny", filtered: { image: "bunny", attributes: ["eyes.closed"] } } };
    const rested = await resolveCompletion(closed, program, createImageCompositeOptions(workspace));
    expect(previewImage((rested.documentation as any)?.value)).toContain("<mask");
  });

  it("a completion candidate `unless` keeps the morph off previews as its own still", async () => {
    const { workspace } = setup();
    const program = compileServed(SCRIPT.replace('  method = "bend"', '  method = "bend"\n  unless = "eyes.closed"'));
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    const closed = { label: "closed", data: { uri: main, type: "image", name: "bunny", filtered: { image: "bunny", attributes: ["eyes.closed"] } } };
    const still = await resolveCompletion(closed, program, createImageCompositeOptions(workspace));
    expect(previewImage((still.documentation as any)?.value)).not.toContain("<mask");
  });

  it("hovering a look shows the morph's rest in its driven groups before the rest render is ready", async () => {
    const { workspace } = setup();
    const script = `${SCRIPT}[[bunny:eyes.closed]]\n`;
    const program = compileServed(script);
    workspace.onCompiledTextDocument({ textDocument: { uri: main }, program });
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: main, text: script, version: 1, languageId: "sparkdown" } });
    const position = { line: lineOf(script, "[[bunny:eyes.closed]]"), character: 4 };
    const shown = { shownLayers: (context: any, struct: any) => workspace.morphShownLayers(context, struct) };
    const hover = await getHover(documents.get(main), documents.tree(main), documents.annotations(main), program, undefined, position, shown);
    const src = previewImage((hover?.contents as any)?.value);
    expect(src).toContain("attributes=");
    expect(src).toContain("open");
    expect(src).not.toContain("closed");
    const own = await getHover(documents.get(main), documents.tree(main), documents.annotations(main), program, undefined, position, {});
    expect(previewImage((own?.contents as any)?.value)).toContain("closed");
  });
});
