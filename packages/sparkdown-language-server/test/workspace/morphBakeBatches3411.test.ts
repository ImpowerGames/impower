import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { bakeMorphArtifactAsync } from "@impower/sparkdown/src/morph/bake";
import { channelRefs } from "@impower/sparkdown/src/morph/channel";
import { MorphBakeService, type MorphBakeServiceOptions } from "@impower/sparkdown/src/morph/service";
import { afterEach, describe, expect, it, vi } from "vitest";
const decodes = vi.hoisted(() => ({ count: 0 }));
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
vi.mock("@impower/sparkdown/src/attributes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@impower/sparkdown/src/attributes")>();
  return {
    ...actual,
    decodeSVGSource: (source: string) => {
      decodes.count += 1;
      return actual.decodeSVGSource(source);
    },
  };
});
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { wordedCode } from "@impower/sparkdown/src/compiler/diagnostics";
import type { MorphBakeDiagnostic } from "@impower/sparkdown/src/morph/types";

const MAIN = "file:///project/main.sd";
const SCRIPT_A = "file:///project/a.sd";
const SCRIPT_B = "file:///project/b.sd";
const BLOCKER = "file:///project/blocker.svg";
const BUNNY = "file:///project/bunny.svg";
const RABBIT = "file:///project/rabbit.svg";
const KIT = "file:///project/kit.png";
const OVERLAY = "file:///project/overlay.png";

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
</svg>`;

const CLEAN = art(120);
const BROKEN = art(120, ` stroke="url(#gone)"`);
const BLOCKING = art(121);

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
`;

const CUT_BLINK = `define morph.cutblink {
  blend = "cut"
  keyframes {
    (from) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (to) {
      lids {
        state = "off"
      }
    }
  }
}
`;

type Image = { uri: string; name: string; svg?: string; ext?: string };

function compileProgram(uri: string, script: string, images: Image[], served: boolean): any {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...(served ? { stripImageData: true } : {}),
    files: [
      { uri, type: "script", name: uri.split("/").pop()!.replace(".sd", ""), ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      ...images.map((image) =>
        image.ext === "png"
          ? { uri: image.uri, type: "image", name: image.name, ext: "png", src: `/src/${image.name}.png`, version: 1 }
          : {
              uri: image.uri,
              type: "image",
              name: image.name,
              ext: "svg",
              ...(served ? { src: `/file:/local/${image.name}.svg?v=1-1`, text: image.svg } : { data: image.svg }),
            },
      ),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri } }).program;
}

function setup(watched: [string, any][], bake?: MorphBakeServiceOptions["bake"]) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const state = { blockerStarted: false, bakes: 0 };
  const service = new MorphBakeService({
    limits: { maxConcurrentBakes: 1 },
    bake:
      bake ??
      (async (input, options) => {
        state.bakes += 1;
        if (input.uri === BLOCKER) {
          state.blockerStarted = true;
          await gate;
        }
        return bakeMorphArtifactAsync(input, options);
      }),
  });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _scriptFilePattern: /\.sd$/,
    _imageFilePattern: /\.(svg|png)$/,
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
  const recorded = (key: string) =>
    ((workspace as any)._morphDiagnostics?.get(key) as MorphBakeDiagnostic[] | undefined)?.map((diagnostic) => ({ code: wordedCode(diagnostic) }));
  return { workspace, publishes, recorded, state, open: () => open() };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const codes = (diagnostics: { code: string }[] | undefined) => (diagnostics ?? []).map((d) => d.code);

afterEach(() => vi.restoreAllMocks());

describe("the language server's morph bakes while a project loads and changes (I-3411)", () => {
  it("decodes an artwork once for every bake of it waiting in the queue", async () => {
    const data = `data:image/svg+xml;utf8,${encodeURIComponent(CLEAN)}`;
    const { workspace } = setup([[MAIN, {}], [BUNNY, { uri: BUNNY, data }]], () => new Promise(() => {}));
    const program = compileProgram(
      MAIN,
      `${BLINK}\n[[bunny]]\n[[bunny:eyes.open]]\n[[bunny:eyes.closed]]\n`,
      [{ uri: BUNNY, name: "bunny", svg: CLEAN }],
      true,
    );
    const refs = new Set(channelRefs(program.morphs).map(({ ref }) => ref.key));
    expect(refs.size).toBeGreaterThan(1);
    decodes.count = 0;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program });
    await settle();
    expect(decodes.count).toBe(1);
  }, 60_000);

  it("decodes an artwork again once its file changes, and from an image's own data when the file holds none", async () => {
    const svgData = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    const { workspace } = setup([[MAIN, {}], [BUNNY, { uri: BUNNY, data: svgData(CLEAN) }]], () => new Promise(() => {}));
    const program = compileProgram(MAIN, `${BLINK}\n[[bunny]]\n`, [{ uri: BUNNY, name: "bunny", svg: CLEAN }], true);
    const ref = program.morphs.variants.bunny[0];
    const read = () => (workspace as any).readMorphSource(program, ref)?.text as string | undefined;
    decodes.count = 0;
    expect(read()).toBe(CLEAN);
    expect(read()).toBe(CLEAN);
    expect(decodes.count).toBe(1);
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, data: svgData(BROKEN) });
    expect(read()).toBe(BROKEN);
    expect(decodes.count).toBe(2);
    (workspace as any)._watchedFiles.get(BUNNY).data = svgData(CLEAN);
    expect(read()).toBe(CLEAN);
    expect(decodes.count).toBe(3);
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY });
    program.context.image.bunny.data = svgData(BLOCKING);
    expect(read()).toBe(BLOCKING);
    expect(read()).toBe(BLOCKING);
    expect(decodes.count).toBe(4);
  }, 60_000);

  it("bakes the art a key was requested under when that art is edited while the bake waits", async () => {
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
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("resource-missing");
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: CLEAN });
    workspace.onChangedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image", text: CLEAN });
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: compileProgram(MAIN, `${BLINK}\n[[blocker]]\n[[bunny]]\n`, images(CLEAN), false) });
    await settle();
    expect(codes(publishes(BUNNY).at(-1))).not.toContain("resource-missing");
  }, 60_000);

  it("bakes art deleted while its bake waits from the copy read when it was requested", async () => {
    const { workspace, recorded, state, open } = setup([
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
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("source-unreadable");
  }, 60_000);

  it("bakes art replaced by a created file while its bake waits from the copy read when it was requested", async () => {
    const { workspace, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
      [BUNNY, { uri: BUNNY, text: CLEAN }],
    ]);
    const before = compileProgram(
      MAIN,
      `${BLINK}\n[[blocker]]\n[[bunny]]\n`,
      [
        { uri: BLOCKER, name: "blocker", svg: BLOCKING },
        { uri: BUNNY, name: "bunny", svg: CLEAN },
      ],
      false,
    );
    const key = before.morphs.variants.bunny[0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: before });
    await until(() => state.blockerStarted);
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: BROKEN });
    workspace.onCreatedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image", text: BROKEN });
    open();
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("resource-missing");
  }, 60_000);

  it("does not let a hover's bake of art edited while it waits stand for the art's twin", async () => {
    const { workspace, publishes, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
      [BUNNY, { uri: BUNNY, text: CLEAN }],
      [RABBIT, { uri: RABBIT, text: CLEAN }],
    ]);
    const program = compileProgram(
      MAIN,
      `${BLINK}\n[[blocker]]\n[[bunny]]\n`,
      [
        { uri: BLOCKER, name: "blocker", svg: BLOCKING },
        { uri: BUNNY, name: "bunny", svg: CLEAN },
        { uri: RABBIT, name: "rabbit", svg: CLEAN },
      ],
      false,
    );
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program });
    await until(() => state.blockerStarted);
    const hover = workspace.morphRestRender(program.context, {
      $type: "filteredimage",
      $name: "bunny:eyes.open",
      image: { $name: "bunny" },
      attributes: ["eyes.open"],
    });
    await settle();
    (workspace as any)._watchedFiles.set(BUNNY, { uri: BUNNY, text: BROKEN });
    workspace.onChangedFile({ uri: BUNNY, name: "bunny", ext: "svg", type: "image", text: BROKEN });
    open();
    await hover;
    const twin = compileProgram(
      MAIN,
      `${BLINK}\n[[rabbit:eyes.open]]\n`,
      [
        { uri: BUNNY, name: "bunny", svg: BROKEN },
        { uri: RABBIT, name: "rabbit", svg: CLEAN },
      ],
      false,
    );
    const key = twin.morphs.variants["rabbit:eyes.open"][0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: twin });
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("resource-missing");
    expect(codes(publishes(RABBIT).at(-1))).not.toContain("resource-missing");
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
      await settle();
      expect(codes(recorded(key))).not.toContain("source-unreadable");
      expect(codes(publishes(BUNNY).at(-1)).filter((code) => code.includes("source-unreadable"))).toEqual([]);
    }, 60_000);
  }

  it("bakes art two stories share under different names for the second when the first story is deleted before the bake's turn", async () => {
    const { workspace, publishes, recorded, state, open } = setup([
      [SCRIPT_A, {}],
      [SCRIPT_B, {}],
      [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
      [BUNNY, { uri: BUNNY, text: CLEAN }],
      [RABBIT, { uri: RABBIT, text: CLEAN }],
    ]);
    const first = compileProgram(
      SCRIPT_A,
      `${BLINK}\n[[blocker]]\n[[bunny]]\n`,
      [
        { uri: BLOCKER, name: "blocker", svg: BLOCKING },
        { uri: BUNNY, name: "bunny", svg: CLEAN },
      ],
      false,
    );
    const second = compileProgram(SCRIPT_B, `${BLINK}\n[[rabbit]]\n`, [{ uri: RABBIT, name: "rabbit", svg: CLEAN }], false);
    const key = second.morphs.variants.rabbit[0].key;
    expect(first.morphs.variants.bunny[0].key).toBe(key);
    workspace.onCompiledTextDocument({ textDocument: { uri: SCRIPT_A }, program: first });
    await until(() => state.blockerStarted);
    workspace.onCompiledTextDocument({ textDocument: { uri: SCRIPT_B }, program: second });
    workspace.onDeletedFile({ uri: SCRIPT_A, name: "a", ext: "sd", type: "script" });
    open();
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("source-unreadable");
    expect(codes(publishes(RABBIT).at(-1)).filter((code) => code.includes("source-unreadable"))).toEqual([]);
  }, 60_000);

  it("bakes a layered picture whose twin is removed before the bake's turn", async () => {
    const { workspace, publishes, recorded, state, open } = setup([
      [MAIN, {}],
      [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
      [KIT, { uri: KIT }],
      [OVERLAY, { uri: OVERLAY }],
    ]);
    const images: Image[] = [
      { uri: BLOCKER, name: "blocker", svg: BLOCKING },
      { uri: KIT, name: "kit", ext: "png" },
      { uri: OVERLAY, name: "overlay", ext: "png" },
    ];
    const layered = (name: string) => `define layeredimage.${name} {
  assets = {
    ["base"] = image.kit,
    ["lids.on"] = image.overlay,
  }
}`;
    const before = compileProgram(
      MAIN,
      `${BLINK}\n${CUT_BLINK}\n${layered("kit_a")}\n${layered("kit_b")}\nscene start\n  [[blocker]]\n  [[kit_a]]\n  [[kit_b]]\nend\n`,
      images,
      false,
    );
    const after = compileProgram(MAIN, `${BLINK}\n${CUT_BLINK}\n${layered("kit_b")}\nscene start\n  [[blocker]]\n  [[kit_b]]\nend\n`, images, false);
    const key = after.morphs.variants.kit_b[0].key;
    expect(before.morphs.variants.kit_a[0].key).toBe(key);
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: before });
    await until(() => state.blockerStarted);
    workspace.onCompiledTextDocument({ textDocument: { uri: MAIN }, program: after });
    open();
    await until(() => recorded(key) !== undefined);
    await settle();
    expect(codes(recorded(key))).not.toContain("source-unreadable");
    expect(codes(publishes(KIT).at(-1)).filter((code) => code.includes("source-unreadable"))).toEqual([]);
  }, 60_000);

  it("cancels the bakes of a deleted story, recording nothing for them", async () => {
    const { workspace, recorded, state, open } = setup([
      [SCRIPT_A, {}],
      [BLOCKER, { uri: BLOCKER, text: CLEAN }],
    ]);
    const program = compileProgram(SCRIPT_A, `${BLINK}\n[[blocker]]\n`, [{ uri: BLOCKER, name: "blocker", svg: CLEAN }], true);
    const key = program.morphs.variants.blocker[0].key;
    workspace.onCompiledTextDocument({ textDocument: { uri: SCRIPT_A }, program });
    await until(() => state.blockerStarted);
    workspace.onDeletedFile({ uri: SCRIPT_A, name: "a", ext: "sd", type: "script" });
    open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(state.bakes).toBe(1);
    expect(recorded(key)).toBeUndefined();
  }, 60_000);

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

describe("a picture's problems while the project's morphs are baking (I-3517)", () => {
  const TORN = BROKEN.replace("M-5,50", "M-6,50");
  const PICTURES: [string, any][] = [
    [BLOCKER, { uri: BLOCKER, text: BLOCKING }],
    [BUNNY, { uri: BUNNY, text: BROKEN }],
    [RABBIT, { uri: RABBIT, text: TORN }],
  ];

  const project = () => {
    const server = setup([[MAIN, {}], ...PICTURES]);
    const images: Image[] = [
      { uri: BUNNY, name: "bunny", svg: BROKEN },
      { uri: RABBIT, name: "rabbit", svg: TORN },
      { uri: BLOCKER, name: "blocker", svg: BLOCKING },
    ];
    const compile = (...story: string[]) =>
      server.workspace.onCompiledTextDocument({
        textDocument: { uri: MAIN },
        program: compileProgram(MAIN, `${BLINK}\n${story.join("\n")}\n`, images.filter(({ name }) => story.some((line) => line.includes(name))), false),
      });
    const baked = (count: number) => until(() => (server.workspace as any).morphDiagnostics.size === count);
    const idle = async () => {
      await until(() => (server.workspace as any).morphBakeBatches.size === 0);
      await settle();
    };
    const shown = () =>
      Object.fromEntries(
        [BLOCKER, BUNNY, RABBIT].map((uri) => [uri, (server.publishes(uri).at(-1) ?? []).map((d: any) => `${d.code} ${d.message}`)]),
      );
    return { ...server, compile, baked, idle, shown };
  };

  const coldLoad = async (...story: string[]) => {
    const cold = project();
    cold.open();
    cold.compile(...story);
    await cold.idle();
    return cold.shown();
  };

  it("an edit shows none of the unfinished batch, and the list settles as a cold load's", async () => {
    const { publishes, state, open, compile, baked, idle, shown } = project();
    compile("[[bunny]]", "[[blocker]]", "[[rabbit]]");
    await until(() => state.blockerStarted);
    await baked(2);
    expect(publishes(BUNNY).flat()).toEqual([]);
    compile("[[bunny]]", "[[blocker]]", "[[rabbit]]", "Hello.");
    await settle();
    expect(publishes(BUNNY).flat()).toEqual([]);
    compile("[[bunny]]", "[[blocker]]", "[[rabbit]]");
    open();
    await idle();
    expect(codes(publishes(BUNNY).at(-1))).toEqual(["resource-missing"]);
    expect(shown()).toEqual(await coldLoad("[[bunny]]", "[[blocker]]", "[[rabbit]]"));
  }, 60_000);

  it("a compile that finds nothing left to bake shows everything an unfinished batch held back", async () => {
    const { publishes, state, compile, baked, shown } = project();
    compile("[[bunny]]", "[[blocker]]");
    await until(() => state.blockerStarted);
    await baked(1);
    compile("[[bunny]]");
    expect(codes(publishes(BUNNY).at(-1))).toEqual(["resource-missing"]);
    expect(shown()).toEqual(await coldLoad("[[bunny]]"));
  }, 60_000);

  it("keeps the problems already shown while a new look bakes, drops those of a picture the edit removed, and settles as a cold load's", async () => {
    const { publishes, state, open, compile, idle, shown } = project();
    compile("[[bunny]]", "[[rabbit]]");
    await idle();
    const before = shown();
    expect(before[BUNNY]).toHaveLength(1);
    expect(before[RABBIT]).toHaveLength(1);
    compile("[[bunny]]", "[[rabbit]]", "[[blocker]]", "[[bunny:eyes.open]]");
    await until(() => state.blockerStarted);
    expect(shown()).toEqual(before);
    compile("[[bunny]]", "[[blocker]]", "[[bunny:eyes.open]]");
    expect(publishes(RABBIT).at(-1)).toEqual([]);
    expect(shown()[BUNNY]).toEqual(before[BUNNY]);
    open();
    await idle();
    expect(shown()).toEqual(await coldLoad("[[bunny]]", "[[blocker]]", "[[bunny:eyes.open]]"));
  }, 60_000);

  it("shows everything once the batch ends with a picture that cannot be read", async () => {
    const { workspace, publishes, state, open, compile, baked, idle } = project();
    const read = (workspace as any).readMorphSource;
    Object.assign(workspace, {
      readMorphSource: (program: any, ref: any) => (ref.image === "rabbit" ? undefined : read.call(workspace, program, ref)),
    });
    compile("[[bunny]]", "[[blocker]]", "[[rabbit]]");
    await until(() => state.blockerStarted);
    await baked(2);
    compile("[[bunny]]", "[[blocker]]", "[[rabbit]]", "Hello.");
    expect(publishes(RABBIT).flat()).toEqual([]);
    open();
    await idle();
    expect(publishes(RABBIT).at(-1)).toEqual([
      expect.objectContaining({ code: "morph-source-unreadable", severity: 2, data: { values: { failure: expect.stringContaining("rabbit") } } }),
    ]);
    expect(codes(publishes(BUNNY).at(-1))).toEqual(["resource-missing"]);
  }, 60_000);

  it("shows everything when the script is closed while the batch runs", async () => {
    const { workspace, state, open, compile, baked, idle, shown } = project();
    compile("[[bunny]]", "[[blocker]]");
    await until(() => state.blockerStarted);
    await baked(1);
    workspace.onCloseTextDocument({ textDocument: { uri: MAIN } });
    open();
    await idle();
    expect(shown()[BUNNY]).toHaveLength(1);
    expect(shown()).toEqual(await coldLoad("[[bunny]]", "[[blocker]]"));
  }, 60_000);

  it("shows everything when the story deleted during the batch is created again", async () => {
    const { workspace, publishes, state, open, compile, baked, idle, shown } = project();
    compile("[[bunny]]", "[[blocker]]");
    await until(() => state.blockerStarted);
    await baked(1);
    workspace.onDeletedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    open();
    await settle();
    expect(publishes(BUNNY).flat()).toEqual([]);
    workspace.onCreatedFile({ uri: MAIN, name: "main", ext: "sd", type: "script" });
    compile("[[bunny]]", "[[blocker]]");
    await idle();
    expect(shown()[BUNNY]).toHaveLength(1);
    expect(shown()).toEqual(await coldLoad("[[bunny]]", "[[blocker]]"));
  }, 60_000);
});
