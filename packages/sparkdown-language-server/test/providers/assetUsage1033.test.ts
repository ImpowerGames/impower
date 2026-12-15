import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import * as provider from "../../src/utils/providers/getFileReferences";
import { getFileRenameEdits } from "../../src/utils/providers/getFileRenameEdits";
import { getFileSymbol } from "../../src/utils/providers/getFileSymbol";
import { collectReferencesForTarget } from "../../src/utils/providers/getReferences";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const MARKET = `${ROOT}Scripts/market.sd`;
const NEWLINE = String.fromCharCode(10);
const lines = (...rows: string[]) => [...rows, ""].join(NEWLINE);

const HARBOR = `${ROOT}Assets/Images/harbor.png`;
const IMANI = `${ROOT}Assets/Images/imani.png`;
const UNUSED = `${ROOT}Assets/Images/unused.png`;
const THEME = `${ROOT}Assets/Audio/theme.mp3`;
const DOOR = `${ROOT}Assets/Audio/door.mp3`;

const SOURCES: Record<string, string> = {
  [MAIN]: lines(
    "scene start",
    "  [[show backdrop harbor]]",
    "  ((play music theme))",
    "  IMANI: Hello.",
    "  [[imani]]",
    "  -> market",
    "end",
  ),
  [MARKET]: lines("scene market", "  [[show backdrop harbor]]", "  [[imani]]", "  ((door))", "end"),
};

const ASSETS = [HARBOR, IMANI, UNUSED, THEME, DOOR];

const leaf = (uri: string) => uri.split("/").at(-1)!;

const TYPES: Record<string, { type: string; ext: string }> = {
  png: { type: "image", ext: "png" },
  url: { type: "image", ext: "png" },
  mp3: { type: "audio", ext: "mp3" },
  ttf: { type: "font", ext: "ttf" },
};

const setup = (sources: Record<string, string> = SOURCES, assets: readonly string[] = ASSETS) => {
  const documents = new SparkdownDocumentRegistry(["links", "references", "declarations"]);
  for (const [uri, text] of Object.entries(sources)) {
    documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
  }
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _watchedFiles: new Map([...Object.keys(sources), ...assets].map((uri) => [uri, { uri }])),
    _programStates: new Map(),
    _documentVersions: new Map(),
    _scriptFilePattern: /[.]sd$/,
    _imageFilePattern: /[.]png$/,
    _audioFilePattern: /[.]mp3$/,
    _fontFilePattern: /[.]ttf$/,
  });
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      ...Object.entries(sources).map(([uri, text]) => ({
        uri,
        type: "script",
        name: leaf(uri).split(".")[0]!,
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      })),
      ...assets.map((uri) => ({
        uri,
        ...TYPES[uri.split(".").at(-1)!]!,
        name: leaf(uri).split(".")[0]!,
        src: uri.endsWith(".url") ? "https://example.com/harbor-at-night.png" : uri,
        version: 1,
      })),
    ] as never,
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program;
    return { workspace, program };
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const summary = (uses: { uri: string; range: { start: { line: number } }; role: string; text: string }[] | undefined) =>
  (uses ?? []).map((use) => [leaf(use.uri), use.range.start.line, use.role, use.text.trim()]).sort();

describe("asset usage for the whole project in one request (#1033)", { timeout: 60000 }, () => {
  test("answers every asset file the program knows, with each use's line, role and line text", () => {
    const { workspace, program } = setup();
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(Object.keys(usage.uses).sort()).toEqual([...ASSETS].sort());
    expect(summary(usage.uses[HARBOR])).toEqual([
      ["main.sd", 1, "backdrop", "[[show backdrop harbor]]"],
      ["market.sd", 1, "backdrop", "[[show backdrop harbor]]"],
    ]);
    expect(summary(usage.uses[IMANI])).toEqual([
      ["main.sd", 4, "portrait", "[[imani]]"],
      ["market.sd", 2, "portrait", "[[imani]]"],
    ]);
    expect(summary(usage.uses[THEME])).toEqual([["main.sd", 2, "music", "((play music theme))"]]);
    expect(summary(usage.uses[DOOR])).toEqual([["market.sd", 3, "sound", "((door))"]]);
    expect(usage.uses[UNUSED]).toEqual([]);
  });

  test("carries the program's version and the scripts' include graph, so the page can order uses by story", () => {
    const { workspace, program } = setup();
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(usage.version).toBe(program.version);
    expect(usage.scripts).toContainEqual({ from: MAIN, to: MARKET, divert: true });
  });

  test("answers nothing until there is a program, so the page keeps counting", () => {
    const { workspace } = setup();
    expect(provider.getAssetUsage(workspace, undefined, MAIN)).toBeNull();
  });

  test("gives a single file the same uses as the batch, so the two answers cannot disagree", () => {
    const { workspace, program } = setup();
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    for (const uri of ASSETS) {
      expect(provider.getFileReferences(workspace, program, uri)!.references).toEqual(usage.uses[uri]);
    }
  });

  test("finds, in one pass, the same lines the per-file reference search finds for each file", () => {
    const { workspace, program } = setup();
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    for (const uri of ASSETS) {
      const symbol = getFileSymbol(workspace, uri)!;
      const { references } = collectReferencesForTarget(
        program,
        workspace,
        { symbolName: symbol.name, symbolIds: symbol.symbolIds },
        { searchOtherFiles: true, includeDeclaration: true, includeInterdependent: false, includeLinks: true, addAssetFiles: false },
      );
      const located = (list: { uri: string; range: unknown; kind?: unknown }[]) =>
        list.map(({ uri: at, range, kind }) => ({ uri: at, range, kind }));
      expect(located(usage.uses[uri]!)).toEqual(located(references));
    }
  });

  test("counts a linked file by the asset its address names, as the compiler does", () => {
    const LINK = `${ROOT}Assets/Images/dusk.url`;
    const { workspace, program } = setup(
      { [MAIN]: lines("scene start", "  [[show backdrop dusk]]", "end") },
      [LINK, UNUSED],
    );
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(summary(usage.uses[LINK])).toEqual([["main.sd", 1, "backdrop", "[[show backdrop dusk]]"]]);
    expect(usage.uses[UNUSED]).toEqual([]);
  });

  test("counts a use of a numbered-layer portrait folder for every layer file in it", () => {
    const BODY = `${ROOT}Assets/Images/mira/001 body.png`;
    const FACE = `${ROOT}Assets/Images/mira/002 face.png`;
    const { workspace, program } = setup(
      { [MAIN]: lines("scene start", "  MIRA: Hello.", "  [[show portrait mira]]", "end") },
      [BODY, FACE],
    );
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(summary(usage.uses[BODY])).toEqual([["main.sd", 2, "portrait", "[[show portrait mira]]"]]);
    expect(summary(usage.uses[FACE])).toEqual([["main.sd", 2, "portrait", "[[show portrait mira]]"]]);
  });

  test("counts a use of a picture for each of its name group.option layer files, and not for its alternate (#2186)", () => {
    const HAPPY = `${ROOT}Assets/Images/imani face.happy.png`;
    const NIGHT = `${ROOT}Assets/Images/imani@night.png`;
    const { workspace, program } = setup(
      { [MAIN]: lines("scene start", "  [[imani:face.happy]]", "end") },
      [IMANI, HAPPY, NIGHT],
    );
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(summary(usage.uses[IMANI])).toEqual([["main.sd", 1, "portrait", "[[imani:face.happy]]"]]);
    expect(summary(usage.uses[HAPPY])).toEqual([["main.sd", 1, "portrait", "[[imani:face.happy]]"]]);
    expect(usage.uses[NIGHT]).toEqual([]);
  });

  test("counts a definition made of a file where it is shown and where it names the file, not where it is named", () => {
    const { workspace, program } = setup(
      {
        [MAIN]: lines(
          "define collage as layered_image with",
          "  assets = { image.harbor, image.harbor }",
          "end",
          "scene start",
          "  [[show backdrop collage]]",
          "end",
        ),
      },
      [HARBOR],
    );
    const uses = provider.getAssetUsage(workspace, program, MAIN)!.uses[HARBOR]!;
    expect(uses.map((use) => [use.range.start.line, use.role])).toEqual([
      [1, "define"],
      [1, "define"],
      [4, "backdrop"],
    ]);
  });

  test("labels a use on a define's own lines as Define, and never counts the define line of the character a picture links to (#2191)", () => {
    const { workspace, program } = setup(
      {
        [MAIN]: lines(
          "define imani as character with",
          '  name = "Imani"',
          "end",
          "define collage as layered_image with",
          "  assets = { image.harbor }",
          "end",
          "scene start",
          "  [[show backdrop harbor]]",
          "  [[imani]]",
          "end",
        ),
      },
      [HARBOR, IMANI],
    );
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(summary(usage.uses[IMANI])).toEqual([["main.sd", 8, "portrait", "[[imani]]"]]);
    expect(summary(usage.uses[HARBOR])).toEqual([
      ["main.sd", 4, "define", "assets = { image.harbor }"],
      ["main.sd", 7, "backdrop", "[[show backdrop harbor]]"],
    ]);
  });

  test("counts a style's font family as a use of the font file, in the Style font role", () => {
    const FONT = `${ROOT}Assets/Fonts/review_font.ttf`;
    const { workspace, program } = setup(
      { [MAIN]: lines("define dialogue_text as style with", "  font_family = font.review_font", "end", "scene start", "  Hello.", "end") },
      [FONT, UNUSED],
    );
    const usage = provider.getAssetUsage(workspace, program, MAIN)!;
    expect(summary(usage.uses[FONT])).toEqual([["main.sd", 1, "font", "font_family = font.review_font"]]);
  });

  describe("an asset used only inside a brace-form block", () => {
    const UI_BOX = `${ROOT}Assets/Images/ui_box.png`;
    const FONT = `${ROOT}Assets/Fonts/review_font.ttf`;
    const BRACE = {
      [MAIN]: lines(
        "style panel {",
        "  background_image = image.ui_box",
        "}",
        "style dialogue_text {",
        "  font_family = font.review_font",
        "}",
        "scene start",
        "  Hello.",
        "end",
      ),
    };
    const braceSetup = () => setup(BRACE, [UI_BOX, FONT, UNUSED]);

    test("counts the use with its line and role, so the page reads it as used and Delete asks", () => {
      const { workspace, program } = braceSetup();
      const usage = provider.getAssetUsage(workspace, program, MAIN)!;
      expect(summary(usage.uses[UI_BOX])).toEqual([["main.sd", 1, "other", "background_image = image.ui_box"]]);
      expect(summary(usage.uses[FONT])).toEqual([["main.sd", 4, "font", "font_family = font.review_font"]]);
      expect(usage.uses[UNUSED]).toEqual([]);
    });

    test("find references on the file lists the brace-body line", () => {
      const { workspace, program } = braceSetup();
      for (const [uri, line, character] of [
        [UI_BOX, 1, 27],
        [FONT, 4, 21],
      ] as const) {
        const symbol = getFileSymbol(workspace, uri)!;
        const { references } = collectReferencesForTarget(
          program,
          workspace,
          { symbolName: symbol.name, symbolIds: symbol.symbolIds },
          { searchOtherFiles: true, includeDeclaration: true, includeInterdependent: false, includeLinks: true, addAssetFiles: false },
        );
        expect(references.map(({ uri: at, range }) => [leaf(at), range.start.line, range.start.character])).toEqual([
          ["main.sd", line, character],
        ]);
      }
    });

    test("renaming the file rewrites the name in the brace body", () => {
      const { workspace, program } = braceSetup();
      expect(getFileRenameEdits(workspace, program, UI_BOX, "panel_box").changes?.[MAIN]).toEqual([
        { range: { start: { line: 1, character: 27 }, end: { line: 1, character: 33 } }, newText: "panel_box" },
      ]);
      expect(getFileRenameEdits(workspace, program, FONT, "body_font").changes?.[MAIN]).toEqual([
        { range: { start: { line: 4, character: 21 }, end: { line: 4, character: 32 } }, newText: "body_font" },
      ]);
    });
  });

  describe("an image named by an image element's content or a head prop (#3360)", () => {
    const UI_BOX = `${ROOT}Assets/Images/ui_box.png`;
    const TREES = {
      [MAIN]: lines(
        "screen menu {",
        '  image "ui_box"',
        "  slot",
        "}",
        "component card {",
        '  image "ui_box"',
        "}",
        "layout title in menu {",
        '  image "ui_box"',
        "  panel #background_image=image.ui_box",
        "}",
        "scene start",
        "  Hello.",
        "end",
      ),
    };
    const treeSetup = () => setup(TREES, [UI_BOX, UNUSED]);
    const USES = [
      ["main.sd", 1, '  image "ui_box"'],
      ["main.sd", 5, '  image "ui_box"'],
      ["main.sd", 8, '  image "ui_box"'],
      ["main.sd", 9, "  panel #background_image=image.ui_box"],
    ];

    test("counts each use with its line, so the page reads the image as used", () => {
      const { workspace, program } = treeSetup();
      const usage = provider.getAssetUsage(workspace, program, MAIN)!;
      expect((usage.uses[UI_BOX] ?? []).map((use) => [leaf(use.uri), use.range.start.line, use.text]).sort()).toEqual(USES);
      expect(usage.uses[UNUSED]).toEqual([]);
    });

    test("find references on the file lists every use", () => {
      const { workspace, program } = treeSetup();
      const symbol = getFileSymbol(workspace, UI_BOX)!;
      const { references } = collectReferencesForTarget(
        program,
        workspace,
        { symbolName: symbol.name, symbolIds: symbol.symbolIds },
        { searchOtherFiles: true, includeDeclaration: true, includeInterdependent: false, includeLinks: true, addAssetFiles: false },
      );
      expect(references.map(({ uri: at, range }) => [leaf(at), range.start.line, range.start.character]).sort()).toEqual([
        ["main.sd", 1, 9],
        ["main.sd", 5, 9],
        ["main.sd", 8, 9],
        ["main.sd", 9, 32],
      ]);
    });

    test("renaming the file rewrites every use", () => {
      const { workspace, program } = treeSetup();
      const edits = getFileRenameEdits(workspace, program, UI_BOX, "panel_box").changes?.[MAIN] ?? [];
      expect(edits.map(({ range, newText }) => [range.start.line, range.start.character, range.end.character, newText]).sort()).toEqual([
        [1, 9, 15, "panel_box"],
        [5, 9, 15, "panel_box"],
        [8, 9, 15, "panel_box"],
        [9, 32, 38, "panel_box"],
      ]);
    });
  });

  test("follows a script edit: a use added or removed changes the next answer", () => {
    const before = setup();
    expect(provider.getAssetUsage(before.workspace, before.program, MAIN)!.uses[UNUSED]).toEqual([]);
    const after = setup({ ...SOURCES, [MARKET]: lines("scene market", "  [[show backdrop unused]]", "end") });
    const usage = provider.getAssetUsage(after.workspace, after.program, MAIN)!;
    expect(summary(usage.uses[UNUSED])).toEqual([["market.sd", 1, "backdrop", "[[show backdrop unused]]"]]);
    expect(summary(usage.uses[HARBOR])).toEqual([["main.sd", 1, "backdrop", "[[show backdrop harbor]]"]]);
  });
});
