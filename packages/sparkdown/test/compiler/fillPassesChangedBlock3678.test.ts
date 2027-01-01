import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const DEFINITIONS = `${ROOT}scripts/definitions.sd`;
const PORTRAITS = `${ROOT}scripts/portraits.sd`;

const FILLED: readonly (keyof SparkProgram)[] = [
  "uiSpans",
  "sceneSpans",
  "flowEnds",
  "functionLocations",
  "sceneLocations",
  "branchLocations",
  "labelLocations",
  "storeTypes",
  "context",
  "layouts",
  "components",
  "styles",
  "assets",
  "morphs",
  "imageSizeRequests",
  "imageThings",
];

interface Change {
  uri: string;
  find: string;
  by: string;
  nth?: number;
}

type Step = { compile: Change[] } | { preview: Change };

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const fixtureFiles = () =>
  [...buildPreviewFixture().files].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  });

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const offsetOf = (text: string, { find, nth = 0 }: Change) => {
  let at = text.indexOf(find);
  for (let i = 0; i < nth && at >= 0; i++) at = text.indexOf(find, at + 1);
  expect(at, find).toBeGreaterThanOrEqual(0);
  return at;
};

const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.entries(value).map(([key, inner]) => [key, ordered(inner)]);
  return value;
};

const ACCEPTED: readonly (keyof SparkProgram)[] = [...FILLED, "diagnostics"];

const filled = (program: SparkProgram, fields = FILLED) => Object.fromEntries(fields.map((field) => [field, ordered(program[field])]));

const compilerOf = (files: readonly object[]) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: files as never });
  return compiler;
};

const compileMain = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);

const session = () => {
  const files = fixtureFiles();
  const texts = new Map(files.flatMap((file) => ("text" in file ? [[file.uri, file.text as string] as const] : [])));
  const compiler = compilerOf(files);
  compileMain(compiler);
  const versions = new Map<string, number>();
  const versionOf = (uri: string) => versions.get(uri) ?? 1;
  const rangeOf = (text: string, from: number, to: number) => ({ start: positionOf(text, from), end: positionOf(text, to) });
  const edited = (changes: readonly Change[]) => {
    const after = new Map(texts);
    const contentChanges = new Map<string, { range: ReturnType<typeof rangeOf>; text: string }[]>();
    for (const change of changes) {
      const text = after.get(change.uri)!;
      const from = offsetOf(text, change);
      const to = from + change.find.length;
      const list = contentChanges.get(change.uri) ?? [];
      list.push({ range: rangeOf(text, from, to), text: change.by });
      contentChanges.set(change.uri, list);
      after.set(change.uri, text.slice(0, from) + change.by + text.slice(to));
    }
    return { after, contentChanges };
  };
  const fresh = (after: ReadonlyMap<string, string>, fields = FILLED) =>
    filled(compileMain(compilerOf(fixtureFiles().map((file) => (file.type === "script" ? { ...file, text: after.get(file.uri)! } : file)))), fields);
  const update = (changes: readonly Change[]) => {
    const { after, contentChanges } = edited(changes);
    for (const [uri, list] of contentChanges) {
      versions.set(uri, versionOf(uri) + 1);
      compiler.updateDocument({ textDocument: { uri, version: versionOf(uri) }, contentChanges: list } as never);
    }
    for (const [uri, text] of after) texts.set(uri, text);
    return after;
  };
  return {
    compiler,
    update,
    run(step: Step): { incremental: unknown; fresh: unknown } {
      if ("preview" in step) {
        const { after, contentChanges } = edited([step.preview]);
        const program = quiet(
          () =>
            compiler.previewCompile({
              root: { uri: MAIN },
              textDocument: { uri: step.preview.uri, version: versionOf(step.preview.uri) },
              contentChanges: contentChanges.get(step.preview.uri)!,
            } as never).program!,
        );
        return { incremental: filled(program), fresh: fresh(after) };
      }
      const after = update(step.compile);
      return { incremental: filled(compileMain(compiler), ACCEPTED), fresh: fresh(after, ACCEPTED) };
    },
  };
};

const THREE_CHANGES: Step[] = [
  {
    compile: [
      { uri: MAIN, find: "[[rival_angry]]", by: "[[rival_angry:gloves]]" },
      { uri: MAIN, find: "The rain has not let up since noon.", by: "The rain has not let up\nsince noon." },
      { uri: MAIN, find: "[[hero_confused]]", by: "[[hero_confused:hat]]", nth: 3 },
    ],
  },
];

const SEQUENCES: Record<string, Step[]> = {
  "a portrait look previewed, then accepted, then previewed again": [
    { preview: { uri: MAIN, find: "[[hero_confident:look.right]]", by: "[[hero_confident:gloves]]" } },
    { compile: [{ uri: MAIN, find: "[[hero_confident:look.right]]", by: "[[hero_confident:gloves]]" }] },
    { preview: { uri: MAIN, find: "[[hero_confident:gloves]]", by: "[[hero_confused:hat]]" } },
  ],
  "a story word changed": [{ compile: [{ uri: MAIN, find: "The rain has not let up since noon.", by: "The rain has let up since noon." }] }],
  "two lines changed in one update": [
    {
      compile: [
        { uri: MAIN, find: "[[rival_angry]]", by: "[[rival_angry:gloves]]" },
        { uri: MAIN, find: "[[hero_confused]]", by: "[[hero_confused:hat]]", nth: 3 },
      ],
    },
  ],
  "three lines changed in one update, one of them split in two": THREE_CHANGES,
  "a definition removed and another inserted above it in one update": [
    {
      compile: [
        { uri: DEFINITIONS, find: 'define morph.wince as blink {\n  unless = "mouth.teeth"\n}\n', by: "" },
        { uri: DEFINITIONS, find: "override config.ui {", by: 'define style.box {\n  height = "10%"\n}\n\noverride config.ui {' },
      ],
    },
  ],
  "a style value changed inside a UI definition": [
    { compile: [{ uri: DEFINITIONS, find: 'height = "100%"', by: 'height = "90%"' }] },
    { preview: { uri: DEFINITIONS, find: 'height = "90%"', by: 'height = "80%"' } },
  ],
  "lines inserted above every UI and morph definition": [
    { compile: [{ uri: DEFINITIONS, find: "override config.ui {", by: 'define style.box {\n  height = "10%"\n}\n\noverride config.ui {' }] },
    { compile: [{ uri: DEFINITIONS, find: "define morph.wince", by: "\n\n\ndefine morph.wince" }] },
  ],
  "a morph definition added, renamed to another kind and removed": [
    { compile: [{ uri: DEFINITIONS, find: "define morph.talk {", by: 'define morph.preformatted as blink {\n  unless = "eyes.closed"\n}\n\ndefine morph.talk {' }] },
    { compile: [{ uri: DEFINITIONS, find: "define morph.preformatted as blink {", by: "define style.preformatted {" }] },
    { compile: [{ uri: DEFINITIONS, find: 'define style.preformatted {\n  unless = "eyes.closed"\n}\n\n', by: "" }] },
    { compile: [{ uri: DEFINITIONS, find: 'define morph.wince as blink {\n  unless = "mouth.teeth"\n}\n', by: "" }] },
  ],
  "a layout opened by an edit and closed by the next": [
    { compile: [{ uri: DEFINITIONS, find: "define style.hud {", by: "layout extra {\n  note { text }\n}\n\ndefine style.hud {" }] },
    { compile: [{ uri: DEFINITIONS, find: "layout extra {\n", by: "" }] },
  ],
  "a filtered image's picture swapped under its looks": [
    { compile: [{ uri: PORTRAITS, find: "  image = image.hero_calm\n", by: "  image = image.rival_calm\n" }] },
    { preview: { uri: MAIN, find: "[[hero_calm:young:mouth.teeth]]", by: "[[hero_calm_gloved]]" } },
  ],
  "the picture swapped under a filtered image another filtered image filters": [
    { compile: [{ uri: DEFINITIONS, find: "  image = image.rival_calm\n", by: "  image = filteredimage.hero_calm_gloved\n" }] },
    { compile: [{ uri: PORTRAITS, find: "  image = image.hero_calm\n", by: "  image = image.rival_calm\n" }] },
    { preview: { uri: PORTRAITS, find: "  image = image.rival_calm\n", by: "  image = image.hero_calm\n" } },
  ],
};

describe("the fill passes redo only the changed block and match a fresh compile (#3678)", () => {
  test.each(Object.keys(SEQUENCES))("after %s, every filled result matches a fresh compile of the same text", (name) => {
    const run = session();
    for (const step of SEQUENCES[name]!) {
      const { incremental, fresh } = run.run(step);
      expect(incremental).toEqual(fresh);
    }
  });

  test("an edit to one line rescans only its block for UI and morph definitions and reads only its changed portrait mark", () => {
    const run = session();
    run.run({ compile: [{ uri: DEFINITIONS, find: 'height = "100%"', by: 'height = "90%"' }] });
    run.run({ compile: [{ uri: MAIN, find: "[[hero_confident:look.right]]", by: "[[hero_confident:gloves]]" }] });
    const reading = run.compiler.validationWorkStats;
    for (const pass of ["uiSpans", "morphSources"]) {
      expect(reading[pass]!.evaluated, pass).toBeLessThanOrEqual(2);
      expect(Object.keys(reading[pass]!.evaluatedIn), pass).toEqual([MAIN]);
      expect(reading[pass]!.reused, pass).toBeGreaterThan(800);
    }
    expect(reading["populateImplicitDefs"]).toMatchObject({ evaluated: 1, evaluatedIn: { [MAIN]: 1 } });
    run.run({ compile: [{ uri: DEFINITIONS, find: "override config.ui {", by: 'define style.box {\n  height = "10%"\n}\n\noverride config.ui {' }] });
    const inserted = run.compiler.validationWorkStats;
    for (const pass of ["uiSpans", "morphSources"]) {
      expect(inserted[pass]!.evaluated, pass).toBeLessThanOrEqual(4);
      expect(Object.keys(inserted[pass]!.evaluatedIn), pass).toEqual([DEFINITIONS]);
    }
  });

  test("a story edit after a preview keeps every implicit table and filtered image row the last compile built", () => {
    const run = session();
    run.run({ compile: [{ uri: MAIN, find: "The rain has not let up since noon.", by: "The rain has let up since noon." }] });
    const edited = run.compiler.validationWorkStats;
    expect(edited["implicitTables"]!.evaluated).toBe(0);
    expect(edited["implicitTables"]!.reused).toBeGreaterThan(0);
    expect(edited["morphImpliedRows"]!.evaluated).toBe(0);
    expect(edited["morphImpliedRows"]!.reused).toBeGreaterThan(0);
    run.run({ preview: { uri: PORTRAITS, find: "  image = image.hero_calm\n", by: "  image = image.rival_calm\n" } });
    run.run({ compile: [{ uri: MAIN, find: "The rain has let up since noon.", by: "The rain has not let up since noon." }] });
    const after = run.compiler.validationWorkStats;
    expect(after["implicitTables"]!.evaluated).toBe(0);
    expect(after["morphImpliedRows"]!.evaluated).toBe(0);
    expect(after["morphImpliedRows"]!.reused).toBe(edited["morphImpliedRows"]!.reused);
  });

  test("a portrait edit resolves only the filtered image rows it changes and charges no script for the tables it copies", () => {
    const run = session();
    run.run({ compile: [{ uri: PORTRAITS, find: "  image = image.hero_calm\n", by: "  image = image.rival_calm\n" }] });
    const reading = run.compiler.validationWorkStats;
    expect(reading["morphImpliedRows"]!.evaluated).toBeGreaterThan(0);
    expect(reading["morphImpliedRows"]!.evaluated).toBeLessThan(reading["morphImpliedRows"]!.reused);
    expect(reading["implicitTables"]!.evaluated).toBeGreaterThan(0);
    expect(reading["implicitTables"]!.evaluatedIn).toEqual({});
  });

  test("UI spans read between two edits leave the morph scan carried across both", () => {
    const run = session();
    run.update([{ uri: MAIN, find: "[[hero_confident:look.right]]", by: "[[hero_confident:gloves]]" }]);
    run.compiler.uiSpansOf(MAIN);
    run.update([{ uri: MAIN, find: "[[rival_angry]]", by: "[[rival_angry:gloves]]" }]);
    compileMain(run.compiler);
    const reading = run.compiler.validationWorkStats;
    expect(Object.keys(reading["morphSources"]!.evaluatedIn)).toEqual([MAIN]);
    expect(reading["morphSources"]!.reused).toBeGreaterThan(800);
  });

  test("an update of three changes rescans only the blocks from its first change to its last", () => {
    const run = session();
    run.run({ compile: [{ uri: MAIN, find: "[[hero_confident:look.right]]", by: "[[hero_confident:gloves]]" }] });
    const single = run.compiler.validationWorkStats;
    const nodes = single["uiSpans"]!.evaluated + single["uiSpans"]!.reused;
    run.run(THREE_CHANGES[0]!);
    const reading = run.compiler.validationWorkStats;
    for (const pass of ["uiSpans", "morphSources"]) {
      expect(reading[pass]!.evaluated, pass).toBeLessThan(500);
      expect(reading[pass]!.evaluated + reading[pass]!.reused, pass).toBeGreaterThanOrEqual(nodes);
      expect(Object.keys(reading[pass]!.evaluatedIn), pass).toEqual([MAIN]);
    }
  });
});
