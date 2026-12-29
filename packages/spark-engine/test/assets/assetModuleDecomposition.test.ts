import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  ProgramAddress,
  ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import type {
  SceneAssets,
  SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import {
  AssetModule,
} from "../../src/game/modules/assets/classes/AssetModule";
import { AssetsProgressMessage } from "../../src/game/modules/assets/classes/messages/AssetsProgressMessage";
import {
  AssetPinCoordinator,
  type AssetTransportHost,
} from "../../src/game/modules/assets/pins/AssetPinCoordinator";
import {
  SceneAssetPredictor,
  type PicturePreviewPort,
} from "../../src/game/modules/assets/predict/SceneAssetPredictor";
import {
  AssetItemResolver,
  parseAssetsConfig,
  type AssetCatalogPort,
} from "../../src/game/modules/assets/resolve/AssetItemResolver";
import { assetItemKey } from "../../src/game/modules/assets/types/AssetItem";
import type { LoadAssetsResult } from "../../src/game/modules/assets/types/LoadAssetsResult";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = path.resolve(TEST_DIR, "../..");
const REPO_ROOT = path.resolve(ENGINE_ROOT, "../..");

interface LintMessage {
  line: number;
  ruleId: string | null;
  message: string;
}

interface LintResult {
  filePath: string;
  messages: LintMessage[];
}

interface ESLintInstance {
  lintFiles(patterns: string[]): Promise<LintResult[]>;
  lintText(code: string, options: { filePath: string }): Promise<LintResult[]>;
}

interface ESLintConstructor {
  new (options: { cwd: string; allowInlineConfig: boolean }): ESLintInstance;
}

const rootRequire = createRequire(path.join(REPO_ROOT, "package.json"));
const { ESLint } = rootRequire("eslint") as { ESLint: ESLintConstructor };

function makeCatalogPort(
  overrides: Partial<AssetCatalogPort> = {},
): AssetCatalogPort {
  return {
    getImageSrcsByName: () => null,
    layeredImageFiles: () => undefined,
    getFontNamesForLayout: () => [],
    layoutsShownWith: (name) => [name],
    clearedPictureNames: () => [],
    resolveAudioLoadParams: () => [],
    videos: undefined,
    fonts: undefined,
    rawAssetsConfig: undefined,
    ...overrides,
  };
}

function makeSceneAssets(
  beats: SceneBeat[],
  extras: Partial<Omit<SceneAssets, "beats">> = {},
): SceneAssets {
  return {
    kind: "scene",
    beats,
    image: [],
    audio: [],
    layouts: [],
    loads: [],
    successors: [],
    calls: [],
    ...extras,
  };
}

function makeLocator(
  lines: ReadonlyMap<ProgramAddress, { uri: string; startLine: number; startColumn?: number }> = new Map(),
): ProgramLocator {
  return {
    locationOf(address: ProgramAddress) {
      const hit = lines.get(address);
      if (!hit) {
        return null;
      }
      const col = hit.startColumn ?? 0;
      return {
        uri: hit.uri,
        startLine: hit.startLine,
        startColumn: col,
        endLine: hit.startLine,
        endColumn: col + 1,
      };
    },
  } as unknown as ProgramLocator;
}

describe("docs/engine/assets-architecture.md and ESLint boundaries", () => {
  it("enforces ESLint size, complexity, and upward/pure/reverse import boundaries across modules/assets", async () => {
    const linter = new ESLint({ cwd: REPO_ROOT, allowInlineConfig: false });
    const fileResults = await linter.lintFiles([
      "packages/spark-engine/src/game/modules/assets/**/*.ts",
    ]);
    const violations = fileResults.flatMap((result) =>
      result.messages.map(
        (m) =>
          `${path.relative(REPO_ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`,
      ),
    );
    expect(violations).toEqual([]);

    const [upwardCheck] = await linter.lintText(
      'import { Game } from "../../../core/classes/Game";\nexport const g = Game;\n',
      {
        filePath: path.join(
          REPO_ROOT,
          "packages/spark-engine/src/game/modules/assets/resolve/probe.ts",
        ),
      },
    );
    expect(upwardCheck?.messages.map((m) => m.ruleId)).toEqual([
      "no-restricted-syntax",
    ]);

    const [pureCheck] = await linter.lintText(
      'import { LoadAssetsMessage } from "../classes/messages/LoadAssetsMessage";\nexport const m = LoadAssetsMessage;\n',
      {
        filePath: path.join(
          REPO_ROOT,
          "packages/spark-engine/src/game/modules/assets/predict/probe.ts",
        ),
      },
    );
    expect(pureCheck?.messages.map((m) => m.ruleId)).toEqual([
      "no-restricted-syntax",
    ]);

    const [reverseCheck] = await linter.lintText(
      'import { loadingBeats } from "../utils/loadingBeats";\nexport const b = loadingBeats;\n',
      {
        filePath: path.join(
          REPO_ROOT,
          "packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts",
        ),
      },
    );
    expect(reverseCheck?.messages.map((m) => m.ruleId)).toEqual([
      "no-restricted-syntax",
    ]);
  });

  it("documents every collaborator path, owned field, port member, and ESLint boundary matching the source tree and eslint.config.js", async () => {
    const docPath = path.join(REPO_ROOT, "docs/engine/assets-architecture.md");
    const preloadingDocPath = path.join(
      REPO_ROOT,
      "docs/engine/asset-preloading-spec.md",
    );
    expect(fs.existsSync(docPath)).toBe(true);
    const doc = fs.readFileSync(docPath, "utf8");
    const preloadingDoc = fs.readFileSync(preloadingDocPath, "utf8");

    expect(doc).toContain("./asset-preloading-spec.md");
    expect(preloadingDoc).toContain("./assets-architecture.md");
    expect(doc).toContain("I-3473");
    expect(doc).toContain("I-3476");
    expect(doc).not.toMatch(/(?<![A-Za-z0-9-])#(3473|3476|3461)\b/);

    const listedRepoPaths = [
      ...doc.matchAll(
        /`(packages\/spark-engine\/src\/game\/modules\/assets\/[^`*]+\.ts)`/g,
      ),
    ].map((match) => match[1]!);
    expect(new Set(listedRepoPaths)).toEqual(
      new Set([
        "packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts",
        "packages/spark-engine/src/game/modules/assets/resolve/AssetItemResolver.ts",
        "packages/spark-engine/src/game/modules/assets/predict/SceneAssetPredictor.ts",
        "packages/spark-engine/src/game/modules/assets/pins/AssetPinCoordinator.ts",
        "packages/spark-engine/src/game/modules/assets/index.ts",
      ]),
    );
    for (const rel of listedRepoPaths) {
      expect(fs.existsSync(path.join(REPO_ROOT, rel))).toBe(true);
    }

    const wiringFieldNames = new Set([
      "_port",
      "_host",
      "_resolver",
      "_pins",
      "_predictor",
    ]);

    const collaboratorRows = [
      ...doc.matchAll(
        /^\| `([A-Za-z]+)` \| `(packages\/spark-engine\/src\/game\/modules\/assets\/[^`]+\.ts)` \| [^|]+ \| ([^|]+) \|/gm,
      ),
    ];
    expect(collaboratorRows.length).toBe(4);
    for (const [, className, relPath, stateCol] of collaboratorRows) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath!), "utf8");
      const sf = ts.createSourceFile(
        relPath!,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      const classDecl = sf.statements.find(
        (stmt): stmt is ts.ClassDeclaration =>
          ts.isClassDeclaration(stmt) &&
          stmt.name?.text === className &&
          Boolean(
            stmt.modifiers?.some(
              (mod) => mod.kind === ts.SyntaxKind.ExportKeyword,
            ),
          ),
      );
      expect(classDecl).toBeDefined();
      const documentedFields = [
        ...stateCol!.matchAll(/`(_[A-Za-z0-9_]+)`/g),
      ].map((m) => m[1]!);
      expect(documentedFields.length).toBeGreaterThan(0);
      const actualOwnedFields: string[] = [];
      for (const member of classDecl!.members) {
        if (!ts.isPropertyDeclaration(member) || !member.name) {
          continue;
        }
        const memberName = member.name.getText(sf);
        if (wiringFieldNames.has(memberName)) {
          const isReadonly = Boolean(
            member.modifiers?.some(
              (mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword,
            ),
          );
          expect(isReadonly).toBe(true);
          continue;
        }
        actualOwnedFields.push(memberName);
      }
      expect(actualOwnedFields).toEqual(documentedFields);
    }

    const portLines = [
      ...doc.matchAll(
        /^- `([A-Za-z]+(?:Port|Host))` \(`(packages\/spark-engine\/src\/game\/modules\/assets\/[^`]+\.ts)`\): (.+)\.$/gm,
      ),
    ];
    expect(portLines.length).toBe(3);
    for (const [, portName, relPath, membersCol] of portLines) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath!), "utf8");
      const sf = ts.createSourceFile(
        relPath!,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      const ifaceDecl = sf.statements.find(
        (stmt): stmt is ts.InterfaceDeclaration =>
          ts.isInterfaceDeclaration(stmt) &&
          stmt.name.text === portName &&
          Boolean(
            stmt.modifiers?.some(
              (mod) => mod.kind === ts.SyntaxKind.ExportKeyword,
            ),
          ),
      );
      expect(ifaceDecl).toBeDefined();
      const documentedMembers = [
        ...membersCol!.matchAll(/`([A-Za-z0-9_]+)`/g),
      ].map((m) => m[1]!);
      expect(documentedMembers.length).toBeGreaterThan(4);
      const actualPortMembers = ifaceDecl!.members.map((member) =>
        member.name ? member.name.getText(sf) : "",
      );
      expect(actualPortMembers).toEqual(documentedMembers);
    }

    const eslintConfigModule = (await import(
      pathToFileURL(path.join(REPO_ROOT, "eslint.config.js")).href
    )) as {
      default: Array<{
        files?: string[];
        rules?: Record<string, unknown>;
      }>;
    };
    const flatConfigs = eslintConfigModule.default;

    const boundarySection = doc.split("## Enforced ESLint boundaries")[1] ?? "";
    const boundaryRows = [
      ...boundarySection.matchAll(/^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \|$/gm),
    ];
    expect(boundaryRows.length).toBe(4);

    const [sizeRow, upwardRow, pureRow, reverseRow] = boundaryRows;
    const sizeGlob = sizeRow![1]!;
    const sizeLimits = Object.fromEntries(
      [...sizeRow![2]!.matchAll(/`([a-z-]+):\s*(\d+)`/g)].map((m) => [
        m[1]!,
        Number(m[2]),
      ]),
    );
    expect(sizeLimits).toEqual({
      "max-lines": 900,
      "max-lines-per-function": 100,
      complexity: 25,
      "max-params": 7,
    });
    const sizeBlock = flatConfigs.find((cfg) =>
      cfg.files?.includes(sizeGlob),
    );
    expect(sizeBlock).toBeDefined();
    expect(Object.keys(sizeBlock?.rules ?? {})).toEqual(
      Object.keys(sizeLimits),
    );
    for (const [ruleName, expectedMax] of Object.entries(sizeLimits)) {
      const entry = sizeBlock?.rules?.[ruleName] as [string, unknown];
      expect(entry?.[0]).toBe("error");
      const actualMax =
        typeof entry?.[1] === "number"
          ? entry[1]
          : (entry?.[1] as { max?: number })?.max;
      expect(actualMax).toBe(expectedMax);
    }

    const linter = new ESLint({ cwd: REPO_ROOT, allowInlineConfig: false });
    const probeDirs = ["resolve", "predict", "pins"];

    expect(upwardRow![1]).toBe(
      "packages/spark-engine/src/game/modules/assets/{resolve,predict,pins}/**",
    );
    const upwardForbidden = [
      ...upwardRow![3]!.matchAll(/`([A-Z][A-Za-z0-9_]+)`/g),
    ].map((m) => m[1]!);
    expect(upwardForbidden.length).toBeGreaterThanOrEqual(5);
    for (const dir of probeDirs) {
      for (const target of upwardForbidden) {
        const [res] = await linter.lintText(
          `import type { X } from "../${target}";\nexport type Y = X;\n`,
          {
            filePath: path.join(
              REPO_ROOT,
              `packages/spark-engine/src/game/modules/assets/${dir}/probe.ts`,
            ),
          },
        );
        expect(res?.messages.map((m) => m.ruleId)).toEqual([
          "no-restricted-syntax",
        ]);
      }
    }

    const pureGlob = pureRow![1]!;
    expect(
      flatConfigs.some((cfg) => cfg.files?.includes(pureGlob)),
    ).toBe(true);
    const pureTargets = [
      ...pureRow![3]!.matchAll(/`(@impower\/jsonrpc|[A-Z][A-Za-z0-9_]+)`/g),
    ].map((m) => m[1]!);
    expect(pureTargets).toEqual(
      expect.arrayContaining([
        "Connection",
        "Module",
        "@impower/jsonrpc",
        "DrawAheadPicture",
        "DrawAheadMessage",
      ]),
    );
    for (const dir of ["resolve", "predict"]) {
      const probePath = path.join(
        REPO_ROOT,
        `packages/spark-engine/src/game/modules/assets/${dir}/probe.ts`,
      );
      for (const target of pureTargets.filter((t) => t !== "DrawAheadPicture")) {
        const spec =
          target === "@impower/jsonrpc"
            ? "@impower/jsonrpc/src/common/types/NotificationMessage"
            : `../${target}`;
        const [res] = await linter.lintText(
          `import { X } from "${spec}";\nexport const y = X;\n`,
          { filePath: probePath },
        );
        expect(res?.messages.length).toBeGreaterThanOrEqual(1);
        expect(
          res?.messages.every((m) => m.ruleId === "no-restricted-syntax"),
        ).toBe(true);
      }
      const [allowedRes] = await linter.lintText(
        'import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";\nexport type P = DrawAheadPicture;\n',
        { filePath: probePath },
      );
      expect(allowedRes?.messages).toEqual([]);
    }

    const reverseFile = reverseRow![1]!;
    expect(
      flatConfigs.some((cfg) => cfg.files?.includes(reverseFile)),
    ).toBe(true);
    const reverseForbidden = [
      ...reverseRow![3]!.matchAll(/`([a-z][A-Za-z0-9_]+)`/g),
    ].map((m) => m[1]!);
    expect(reverseForbidden).toEqual([
      "loadingBeats",
      "pictureRuns",
      "predictedBeats",
    ]);
    for (const utilName of reverseForbidden) {
      const [res] = await linter.lintText(
        `import { x } from "../utils/${utilName}";\nexport const y = x;\n`,
        { filePath: path.join(REPO_ROOT, reverseFile) },
      );
      expect(res?.messages.map((m) => m.ruleId)).toEqual([
        "no-restricted-syntax",
      ]);
    }
  });

  it("wires AssetModule lifecycle and cross-module ports end-to-end without touching story state", async () => {
    const emitted: Array<{ method: string; params: unknown }> = [];
    const progressUpdates: Array<{ loaded: number; total: number }> = [];
    const sceneA = makeSceneAssets([
      {
        address: 1 as ProgramAddress,
        image: ["room"],
        writes: [{ target: "backdrop", image: ["room"] }],
        text: true,
      },
      {
        address: 2 as ProgramAddress,
        image: ["hero"],
        writes: [{ target: "portrait", image: ["hero"] }],
        text: true,
      },
    ]);
    const fakeGame = {
      context: {
        system: {
          simulating: false,
          previewing: undefined,
          setTimeout: () => 1,
        },
        config: {
          assets: {
            predict_distance: 4,
            predict_cache_size: 10,
            load_cache_size: 0,
            trim_layers: true,
            beat_timeout: 0,
            load_timeout: 0,
          },
          interpreter: { fallbacks: { layer: "portrait" } },
        },
      },
      program: { sceneAssets: { A: sceneA } },
      locator: makeLocator(),
      sceneTracker: { current: "A" },
      executingAddress: 1 as ProgramAddress,
      holdingFlush: false,
      sceneOf: () => {
        throw new Error("sceneOf must not run during non-preview play");
      },
      connection: {
        epoch: 1,
        emit: (msg: { method: string; params: unknown }) => {
          emitted.push({ method: msg.method, params: msg.params });
          if (msg.method === "assets/load") {
            return Promise.resolve({
              loaded: ["/img/ok.png"],
              failed: [],
              pinned: ["/img/ok.png"],
            });
          }
          return Promise.resolve(undefined);
        },
      },
      module: {
        interpreter: { queuedBeats: [] },
        ui: {
          getImageSrcsByName: (name: string) => [`/img/${name}.png`],
          layeredImageFiles: () => undefined,
          casts: { standing: () => [] },
          getFontNamesForLayout: () => [],
          layoutsShownWith: (name: string) => [name],
          clearedPictureNames: () => [],
          restoredPictureNames: () => ["room"],
          beginLoading: () => {},
          updateLoading: (p: { loaded: number; total: number }) => {
            progressUpdates.push(p);
          },
          endLoading: () => Promise.resolve(),
          stylePictures: () => [],
          getFraming: () => undefined,
          image: {
            shown: () => undefined,
            showing: () => [],
            effectScale: () => 1,
            predict: (assets: string[]) => ({
              background: "",
              imageNames: assets.join("+"),
              srcs: assets.map((a) => `/img/${a}.png`),
              pictures: [
                {
                  layer: 0,
                  span: 1,
                  files: assets.map((name) => ({
                    src: `/img/${name}.png`,
                    name,
                  })),
                },
              ],
            }),
          },
        },
        audio: {
          resolveLoadParams: () => [],
        },
        world: {
          loadWorld: () => Promise.resolve(),
        },
      },
    };

    const mod = new AssetModule(fakeGame as never);
    await mod.onConnected();
    await mod.onRestore();
    mod.onEnterScene("A", null, []);
    mod.onBeatSettled();
    const loadId = mod.runLoad([{ name: "A" }]);
    mod.onReceiveNotification(
      AssetsProgressMessage.type.notification({
        pin: "load:A",
        loaded: 2,
        failed: 0,
        total: 2,
      }),
    );
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    expect(mod.isReady(loadId)).toBe(true);
    expect(progressUpdates).toEqual([{ loaded: 2, total: 2 }]);
    expect(emitted.map((m) => m.method)).toContain("assets/configure");
    expect(emitted.map((m) => m.method)).toContain("assets/draw");
    mod.onDestroy();
  });
});

describe("AssetItemResolver", () => {
  it("normalizes AssetsConfig counts, durations, booleans, and transitions", () => {
    expect(parseAssetsConfig()).toEqual({
      predict_distance: 0,
      predict_cache_size: 0,
      load_cache_size: 0,
      trim_layers: true,
      load_distance: 0,
      beat_timeout: 0,
      load_timeout: 0,
      loading_min: 0,
      loading_transition: undefined,
    });

    const parsed = parseAssetsConfig({
      predict_distance: 16,
      predict_cache_size: -5,
      load_cache_size: 64,
      trim_layers: false,
      load_distance: 8,
      beat_timeout: "2.5s",
      load_timeout: "500ms",
      loading_min: -1,
      loading_transition: "fade",
    });
    expect(parsed).toEqual({
      predict_distance: 16,
      predict_cache_size: 0,
      load_cache_size: 64,
      trim_layers: false,
      load_distance: 8,
      beat_timeout: 2.5,
      load_timeout: 0.5,
      loading_min: 0,
      loading_transition: "fade",
    });
  });

  it("resolves images, promotes shared srcs to layered items, skips data URLs, and falls back to videos", () => {
    const srcsByName: Record<string, string[] | null> = {
      single_base: ["/img/base.png", "data:image/png;base64,AAAA"],
      layered_pose: ["/img/base.png", "/img/eyes.png"],
    };
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        getImageSrcsByName: (name) => srcsByName[name] ?? null,
        layeredImageFiles: (name) =>
          name === "layered_pose" ? [{ src: "/img/base.png" }] : undefined,
        videos: {
          opening: { src: "/vid/opening.webm" },
        },
      }),
    );

    const items = resolver.resolveImageItems([
      "",
      "none",
      "single_base",
      "layered_pose",
      "opening",
      "opening",
      "missing",
    ]);
    expect(items).toEqual([
      { kind: "image", src: "/img/base.png", layer: true },
      { kind: "image", src: "/img/eyes.png", layer: true },
      { kind: "video", src: "/vid/opening.webm" },
    ]);
  });

  it("hands on a font weight written as a number as the string the font face takes", () => {
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        getFontNamesForLayout: () => ["Numbered", "Quoted", "Unset"],
        fonts: {
          Numbered: { src: "/fonts/numbered.woff2", font_weight: 700 },
          Quoted: { src: "/fonts/quoted.woff2", font_weight: "100 900" },
          Unset: { src: "/fonts/unset.woff2" },
        },
      }),
    );

    const weights = resolver
      .resolveFontItems(["hud"])
      .flatMap((item) => (item.kind === "font" ? [item.weight] : []));
    expect(weights).toEqual(["700", "100 900", undefined]);
  });

  it("caches layout font lookups until clearFontCache and filters synth or timed items appropriately", () => {
    let layoutCalls = 0;
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        getImageSrcsByName: (name) =>
          name === "room" ? ["/img/room.png"] : null,
        getFontNamesForLayout: (layout) => {
          layoutCalls += 1;
          return layout === "hud" ? ["TitleFont", "MissingSrc"] : [];
        },
        clearedPictureNames: () => ["room"],
        resolveAudioLoadParams: (channel, names) =>
          names.map((name) => ({
            channel,
            key: `key:${name}`,
            src: name === "voice" ? "/sfx/voice.ogg" : "/sfx/beep.ogg",
            loop: false,
            volume: 1,
            cues: [],
            ...(name === "synth_beep" ? { synth: {} as never } : {}),
          })),
        videos: { clip: { src: "/vid/clip.webm" } },
        fonts: {
          TitleFont: {
            src: "/fonts/title.woff2",
            font_weight: "700",
          },
          MissingSrc: {},
        },
      }),
    );

    expect(resolver.resolveFontItems(["hud", "hud"])).toEqual([
      {
        kind: "font",
        src: "/fonts/title.woff2",
        family: "TitleFont",
        weight: "700",
        style: undefined,
        stretch: undefined,
        display: undefined,
        unicodeRange: undefined,
      },
    ]);
    expect(layoutCalls).toBe(1);
    resolver.clearFontCache();
    resolver.resolveFontItems(["hud"]);
    expect(layoutCalls).toBe(2);

    const beats: SceneBeat[] = [
      {
        address: 10 as ProgramAddress,
        image: ["room", "clip"],
        layouts: ["hud"],
        audio: ["voice", "synth_beep", "voice"],
      },
    ];
    expect(
      resolver.itemsForBeats(beats, { audio: true, video: true }).map((item) => item.kind),
    ).toEqual(["image", "video", "font", "audio"]);
    expect(
      resolver.itemsForBeats(beats, { audio: false, video: false }).map((item) => item.kind),
    ).toEqual(["image", "font"]);

    const instructions = {
      image: {
        portrait: [
          { control: "hide" as const, assets: ["ignored"] },
          { control: "show" as const, assets: ["clip"] },
        ],
      },
      cutscene: [{ name: "outro" }],
      end: 0,
    };
    expect(resolver.imageNamesOf(instructions, true)).toEqual([
      "room",
      "clip",
      "outro",
    ]);
    expect(resolver.imageNamesOf(instructions, false)).toEqual([
      "room",
      "clip",
    ]);
  });
});

describe("SceneAssetPredictor", () => {
  it("computes the beats ahead with their spill, with or without sounds", () => {
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        rawAssetsConfig: { predict_distance: 2, load_distance: 1 },
        getImageSrcsByName: (name) => [`/img/${name}.png`],
        resolveAudioLoadParams: (channel, names) =>
          names.map((n) => ({
            channel,
            key: `aud:${n}`,
            src: `/aud/${n}.ogg`,
            loop: false,
            volume: 1,
            cues: [],
          })),
      }),
    );

    const sceneA = makeSceneAssets(
      [
        { address: 1 as ProgramAddress, image: ["bg0"], text: true },
        { address: 2 as ProgramAddress, image: ["p1"] },
        { address: 3 as ProgramAddress, audio: ["bgm"], text: true },
        { address: 4 as ProgramAddress, image: ["p2"], text: true },
      ],
      { successors: ["B"] },
    );
    const sceneB = makeSceneAssets([
      { address: 20 as ProgramAddress, image: ["b_bg"], text: true },
    ]);

    let program = {
      sceneAssets: { A: sceneA, B: sceneB } as Record<string, SceneAssets>,
    };
    const predictor = new SceneAssetPredictor(resolver, {
      get program() {
        return program;
      },
      locator: makeLocator(),
      context: {},
      layerFallback: "portrait",
      isSceneLoadPinned: () => false,
      shown: () => undefined,
      showing: () => [],
      queuedBeats: () => [],
      standing: () => [],
      stylePictures: () => [],
      getFraming: () => undefined,
      effectScale: () => 1,
      predictPicture: () => undefined,
    });

    const playBatches = predictor.predictFrom(
      "A",
      1 as ProgramAddress,
      false,
      { audio: true, video: true },
    );
    expect(playBatches.map((b) => b.priority)).toEqual([1, 2]);
    expect(playBatches[0]?.items.map(assetItemKey)).toEqual([
      "/img/p1.png",
      "aud:bgm",
    ]);
    expect(playBatches[1]?.items.map(assetItemKey)).toEqual(["/img/p2.png"]);

    const spillBatches = predictor.predictFrom(
      "A",
      3 as ProgramAddress,
      false,
      { audio: true, video: true },
    );
    expect(spillBatches.map((b) => b.priority)).toEqual([1, 3]);
    expect(spillBatches[0]?.items.map(assetItemKey)).toEqual(["/img/p2.png"]);
    expect(spillBatches[1]?.items.map(assetItemKey)).toEqual(["/img/b_bg.png"]);

    const previewBatches = predictor.predictFrom(
      "A",
      1 as ProgramAddress,
      true,
      { audio: false, video: false },
    );
    expect(previewBatches.flatMap((b) => b.items.map(assetItemKey))).toEqual([
      "/img/bg0.png",
      "/img/p1.png",
    ]);

    program = {
      sceneAssets: {
        A: makeSceneAssets([
          { address: 99 as ProgramAddress, image: ["recompiled"], text: true },
        ]),
      },
    };
    expect(predictor.beatIndexFor("A", 1 as ProgramAddress)).toBe(-1);
    expect(predictor.beatIndexFor("A", 99 as ProgramAddress)).toBe(0);
  });

  it("merges play and preview DrawAheadPicture runs across branches, loaded successors, style pictures, and cached scales", () => {
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        rawAssetsConfig: { predict_distance: 3, load_distance: 1 },
      }),
    );

    const lines = new Map<
      ProgramAddress,
      { uri: string; startLine: number }
    >([
      [10 as ProgramAddress, { uri: "file:///main.sd", startLine: 10 }],
      [11 as ProgramAddress, { uri: "file:///main.sd", startLine: 12 }],
      [12 as ProgramAddress, { uri: "file:///main.sd", startLine: 14 }],
      [13 as ProgramAddress, { uri: "file:///main.sd", startLine: 16 }],
    ]);

    const sceneA = makeSceneAssets(
      [
        {
          address: 10 as ProgramAddress,
          scope: [[1, 0]],
          text: true,
        },
        {
          address: 11 as ProgramAddress,
          scope: [[1, 1]],
          writes: [{ target: "portrait", image: ["unreachable_branch"] }],
          text: true,
        },
        {
          address: 12 as ProgramAddress,
          scope: [[1, 0]],
          writes: [
            {
              target: "portrait",
              image: ["hero"],
              at: "close",
              using: "pop",
            },
          ],
          text: true,
        },
        {
          address: 13 as ProgramAddress,
          writes: [
            {
              target: "portrait",
              image: ["hero"],
              to: "closer",
              with: ["bounce"],
            },
          ],
        },
      ],
      { loads: ["Next", "Unpinned"] },
    );

    const sceneNext = makeSceneAssets([
      {
        address: 50 as ProgramAddress,
        image: ["castle"],
        writes: [{ target: "backdrop", image: ["castle"], at: "wide" }],
        text: true,
      },
      {
        address: 51 as ProgramAddress,
        image: ["beyond_load_cap"],
        writes: [{ target: "backdrop", image: ["beyond_load_cap"] }],
        text: true,
      },
    ]);

    const sceneUnpinned = makeSceneAssets([
      {
        address: 60 as ProgramAddress,
        image: ["unpinned_pic"],
        writes: [{ target: "backdrop", image: ["unpinned_pic"] }],
        text: true,
      },
    ]);

    let effectCalls = 0;
    let predictCalls = 0;
    let contextObj: object = {};

    const port: PicturePreviewPort = {
      program: {
        sceneAssets: {
          A: sceneA,
          Next: sceneNext,
          Unpinned: sceneUnpinned,
        },
      },
      locator: makeLocator(lines),
      get context() {
        return contextObj;
      },
      layerFallback: "portrait",
      isSceneLoadPinned: (flow) => flow === "Next",
      shown: (target) =>
        target === "backdrop" ? { assets: ["already_on_screen"] } : undefined,
      showing: () => [],
      queuedBeats: () => [],
      standing: () => [],
      stylePictures: () => [{ target: "textbox", picture: "frame_svg" }],
      getFraming: (name) =>
        name === "close"
          ? { zoom: 1.25 }
          : name === "closer"
            ? { zoom: 1.75 }
            : name === "wide"
              ? { zoom: 1.1 }
              : undefined,
      effectScale: (event) => {
        effectCalls += 1;
        return event.using === "pop" ? 1.4 : 1.9;
      },
      predictPicture: (assets) => {
        predictCalls += 1;
        const first = assets[0];
        if (!first || first === "video_only") {
          return undefined;
        }
        return {
          background: "",
          imageNames: assets.join("+"),
          srcs: assets.map((a) => `/img/${a}.png`),
          pictures: [
            {
              layer: 0,
              span: 1,
              files: assets.map((name) => ({ src: `/img/${name}.png`, name })),
            },
          ],
        };
      },
    };

    const predictor = new SceneAssetPredictor(resolver, port);
    const playPictures = predictor.drawAheadPictures(
      "A",
      sceneA,
      10 as ProgramAddress,
    );

    expect(playPictures.map((p) => ({
      target: p.target,
      imageNames: p.content.imageNames,
      distance: p.distance,
      zoom: p.zoom,
      scale: p.scale,
    }))).toEqual([
      {
        target: "portrait",
        imageNames: "hero",
        distance: 1,
        zoom: 1.75,
        scale: 1.9,
      },
      {
        target: "textbox",
        imageNames: "frame_svg",
        distance: 1,
        zoom: 1,
        scale: 1,
      },
      {
        target: "backdrop",
        imageNames: "castle",
        distance: 2,
        zoom: 1.1,
        scale: 1,
      },
    ]);

    const callsAfterFirst = { effectCalls, predictCalls };
    predictor.drawAheadPictures(
      "A",
      sceneA,
      10 as ProgramAddress,
    );
    expect(effectCalls).toBe(callsAfterFirst.effectCalls);
    expect(predictCalls).toBe(callsAfterFirst.predictCalls);

    contextObj = {};
    predictor.drawAheadPictures("A", sceneA, 10 as ProgramAddress);
    expect(predictCalls).toBeGreaterThan(callsAfterFirst.predictCalls);
  });
});

describe("AssetPinCoordinator", () => {
  function createPinHarness(options: {
    previewing?: boolean;
    silent?: boolean;
    beatTimeout?: number;
    loadTimeout?: number;
    loadDistance?: number;
    sceneAssets?: Record<string, SceneAssets>;
    worlds?: Set<string>;
  } = {}) {
    const resolver = new AssetItemResolver(
      makeCatalogPort({
        getImageSrcsByName: (name) =>
          name === "movie" ? null : [`/img/${name}.png`],
        getFontNamesForLayout: (name) => (name === "hud" ? ["HudFont"] : []),
        videos: { movie: { src: "/vid/movie.webm" } },
        fonts: { HudFont: { src: "/fonts/hud.woff2" } },
        rawAssetsConfig: {
          beat_timeout: options.beatTimeout ?? 2,
          load_timeout: options.loadTimeout ?? 5,
          load_distance: options.loadDistance ?? 0,
        },
      }),
    );

    const emitted: Array<{ method: string; params: unknown }> = [];
    const pendingLoads = new Map<
      string,
      (result: LoadAssetsResult) => void
    >();
    const timers: Array<{ delay: number; handler: () => void }> = [];
    const enabledTriggers: number[] = [];
    const loadingProgress: Array<{ loaded: number; total: number }> = [];
    const beganLoading: Array<{
      transition: string | undefined;
      scene: string | undefined;
    }> = [];
    let endedLoading = 0;
    let nextId = 0;
    const state = {
      destroyed: false,
      silent: options.silent ?? false,
      previewing: options.previewing ?? false,
      skipping: false,
      epoch: 1,
      now: 0,
    };

    const host: AssetTransportHost = {
      get destroyed() {
        return state.destroyed;
      },
      get silent() {
        return state.destroyed || state.silent;
      },
      get previewing() {
        return state.previewing;
      },
      get skipping() {
        return state.skipping;
      },
      get timed() {
        return !state.previewing;
      },
      get media() {
        return { audio: !state.previewing, video: !state.previewing };
      },
      get sceneAssets() {
        return options.sceneAssets;
      },
      hasWorld: (name) => Boolean(options.worlds?.has(name)),
      loadWorld: () => Promise.resolve(),
      beginLoading: (transition, scene) => {
        beganLoading.push({ transition, scene });
      },
      updateLoading: (progress) => {
        loadingProgress.push(progress);
      },
      endLoading: () => {
        endedLoading += 1;
        return Promise.resolve();
      },
      nextTriggerId: () => {
        nextId += 1;
        return nextId;
      },
      enableTrigger: (id) => {
        enabledTriggers.push(id);
      },
      get epoch() {
        return state.epoch;
      },
      now: () => state.now,
      setTimeout: (handler, delay) => {
        timers.push({ delay, handler });
        return timers.length;
      },
      emit: (msg) => {
        emitted.push({ method: msg.method, params: msg.params });
        if (msg.method === "assets/load") {
          const pin = (msg.params as { pin: string }).pin;
          return new Promise<LoadAssetsResult>((resolve) => {
            pendingLoads.set(pin, resolve);
          }) as never;
        }
        return Promise.resolve(undefined as never);
      },
    };

    return {
      pins: new AssetPinCoordinator(resolver, host),
      state,
      emitted,
      pendingLoads,
      timers,
      enabledTriggers,
      loadingProgress,
      beganLoading,
      getEndedLoading: () => endedLoading,
    };
  }

  it("coordinates beat, layout, retiring, restore, and abandoned preview gates with timeout races", async () => {
    const h = createPinHarness({ beatTimeout: 4 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const gate1 = h.pins.gatePreviewBeat({
        image: { portrait: [{ control: "show", assets: ["hero"] }] },
        end: 0,
      });
      expect(gate1).not.toBeNull();
      gate1!.abandon();

      h.timers[0]?.handler();
      await gate1!.settled;
      expect(warn).not.toHaveBeenCalled();
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["preview:1"], drop: false },
      });

      const gate2 = h.pins.gatePreviewBeat({
        image: { portrait: [{ control: "show", assets: ["sidekick"] }] },
        end: 0,
      });
      gate2!.abandon();
      const beatId = h.pins.prepareBeat({
        image: { backdrop: [{ control: "show", assets: ["room"] }] },
        end: 0,
      });
      expect(beatId).toBe(1);
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["preview:2"], drop: false },
      });

      h.pendingLoads.get("beat:1")?.({
        loaded: [],
        failed: ["/img/room.png"],
        pinned: [],
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(h.enabledTriggers).toEqual([1]);
      expect(warn).toHaveBeenCalledTimes(1);

      h.pins.releasePendingBeatPins();
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["beat:1"], drop: false },
      });

      const layoutPromise = h.pins.prepareLayout("hud");
      expect(h.pins.layoutPins.has("hud")).toBe(true);
      h.pendingLoads.get("layout:hud")?.({
        loaded: ["/fonts/hud.woff2"],
        failed: [],
        pinned: ["/fonts/hud.woff2"],
      });
      await layoutPromise;

      const retiringPin = h.pins.retireLayout("hud");
      expect(retiringPin).toBe("layout:hud:retiring:1");
      expect(h.pins.layoutPins.has("hud")).toBe(false);
      h.pins.releaseRetiredLayout(retiringPin!);
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["layout:hud:retiring:1"], drop: false },
      });

      const restorePromise = h.pins.gateRestore(["room"]);
      h.pendingLoads.get("restore")?.({
        loaded: ["/img/room.png"],
        failed: [],
        pinned: ["/img/room.png"],
      });
      await restorePromise;
      h.pins.completeRestore();
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["restore"], drop: false },
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("gives one preview update a single limit across its fonts, restored pictures and beat, and the next one the whole limit", () => {
    const h = createPinHarness({ previewing: true, beatTimeout: 8 });
    const beat = {
      image: { portrait: [{ control: "show" as const, assets: ["hero"] }] },
      end: 0,
    };
    const delays = () => h.timers.splice(0).map((t) => t.delay);
    void h.pins.prepareLayout("hud");
    h.state.now = 3000;
    void h.pins.gateRestore(["room"]);
    h.state.now = 6000;
    h.pins.gatePreviewBeat(beat);
    expect(delays()).toEqual([8000, 5000, 2000]);

    h.state.now = 9000;
    h.pins.gatePreviewBeat(beat);
    expect(delays()).toEqual([8000]);

    h.state.now = 10000;
    h.state.epoch = 2;
    void h.pins.prepareLayout("hud");
    h.state.now = 14000;
    h.state.epoch = 3;
    void h.pins.gateRestore(["room"]);
    h.pins.gatePreviewBeat(beat);
    expect(delays()).toEqual([8000, 8000, 8000]);

    h.state.previewing = false;
    h.state.now = 20000;
    void h.pins.prepareLayout("hud");
    h.state.now = 23000;
    void h.pins.gateRestore(["room"]);
    expect(delays()).toEqual([8000, 8000]);
  });

  it("gives a line the whole limit when an earlier update waited and then showed nothing", async () => {
    const h = createPinHarness({ previewing: true, beatTimeout: 8 });
    const beat = {
      image: { portrait: [{ control: "show" as const, assets: ["hero"] }] },
      end: 0,
    };
    const restored = h.pins.gateRestore(["room"]);
    h.state.now = 2000;
    h.pendingLoads.get("restore")?.({ loaded: [], failed: [], pinned: [] });
    await restored;
    h.pins.completeRestore();
    h.timers.splice(0);
    h.state.now = 60000;
    h.pins.gatePreviewBeat(beat);
    expect(h.timers.splice(0).map((t) => t.delay)).toEqual([8000]);
  });

  it("never waits longer than a `beat_timeout` below a tenth of a second", () => {
    const h = createPinHarness({ previewing: true, beatTimeout: 0.05 });
    void h.pins.gateRestore(["room"]);
    h.state.now = 500;
    void h.pins.prepareLayout("hud");
    expect(h.timers.map((t) => t.delay)).toEqual([50, 50]);
  });

  it("manages runLoad progress, load_cache_size warnings, stack-drop eviction, timeouts, and releaseAll", async () => {
    const sceneAssets: Record<string, SceneAssets> = {
      A: makeSceneAssets([
        { address: 1 as ProgramAddress, image: ["a1"] },
        { address: 2 as ProgramAddress, image: ["a2"] },
      ]),
      B: makeSceneAssets([{ address: 10 as ProgramAddress, image: ["b1"] }]),
    };
    const h = createPinHarness({
      loadDistance: 1,
      loadTimeout: 3,
      sceneAssets,
      worlds: new Set(["WorldOnly"]),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const id = h.pins.runLoad([
        { name: "MissingScene" },
        { name: "A", using: "wipe" },
        { name: "B" },
        { name: "WorldOnly" },
      ]);
      expect(id).toBe(1);
      expect(h.beganLoading).toEqual([{ transition: "wipe", scene: "A" }]);
      expect(h.pins.isSceneLoaded("A")).toBe(true);
      expect(h.pins.isSceneLoaded("B")).toBe(true);

      const loadAMessage = h.emitted.find(
        (m) =>
          m.method === "assets/load" &&
          (m.params as { pin: string }).pin === "load:A",
      );
      expect(
        (loadAMessage?.params as { items: Array<{ src: string }> }).items.map(
          (i) => i.src,
        ),
      ).toEqual(["/img/a1.png"]);

      h.pins.recordProgress({ pin: "unrelated", loaded: 9, failed: 0, total: 9 });
      expect(h.loadingProgress).toEqual([]);

      h.pins.recordProgress({ pin: "load:A", loaded: 1, failed: 0, total: 1 });
      h.pins.recordProgress({ pin: "load:B", loaded: 0, failed: 1, total: 2 });
      expect(h.loadingProgress).toEqual([
        { loaded: 1, total: 1 },
        { loaded: 2, total: 3 },
      ]);

      h.pendingLoads.get("load:A")?.({
        loaded: ["/img/a1.png", "/img/extra.png"],
        failed: [],
        pinned: ["/img/a1.png"],
      });
      await Promise.resolve();
      expect(
        warn.mock.calls.some((call) =>
          String(call[0]).includes("exceeds load_cache_size"),
        ),
      ).toBe(true);

      const loadTimer = h.timers.find((t) => t.delay === 3000);
      loadTimer?.handler();
      await Promise.resolve();
      await Promise.resolve();
      expect(h.getEndedLoading()).toBe(1);
      expect(h.enabledTriggers).toEqual([1]);

      h.pins.dropUnstackedScenePins("B", []);
      expect(h.pins.isSceneLoaded("A")).toBe(false);
      expect(h.pins.isSceneLoaded("B")).toBe(true);
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["load:A"], drop: true },
      });

      h.pins.releaseAll();
      expect(h.pins.isSceneLoaded("B")).toBe(false);
      expect(h.emitted).toContainEqual({
        method: "assets/release",
        params: { pins: ["load:B"], drop: false },
      });
    } finally {
      warn.mockRestore();
    }
  });
});
