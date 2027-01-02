import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { isReport, reportText } from "../reportText";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const DEFINITIONS = `${ROOT}scripts/definitions.sd`;

const STORY_WORD = { uri: MAIN, find: "A CRASH of thunder.", by: "A CRASH of lightning." };
const PORTRAIT_LOOK = { uri: MAIN, find: "[[hero_concerned:gloves]]", by: "[[hero_tired:gloves]]" };
const UNRELATED_DEFINITION = { uri: DEFINITIONS, find: '  height = "100%"', by: '  height = "90%"' };
const NEW_TYPE = { uri: DEFINITIONS, find: "define morph.talk {", by: "define gadget.lamp {\n  glow = 1\n}\n\ndefine morph.talk {" };
const SQUINT = "\ndefine morph.squint as blink {\n  unless = \"mouth.wide\"\n}\n";
const TITTER = "\ndefine morph.titter as blink {\n  blend = \"crossfade\"\n}\n";
const UNWRITTEN_PARENT = "define morph.shrug as wobble {\n  blend = \"cut\"\n}\n";

type Edit = { uri: string; find: string; by: string };

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = () => {};
  console.error = () => {};
  console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const fixtureFiles = (appended: Record<string, string>) =>
  [...buildPreviewFixture().files].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    const uri = `${ROOT}${path}`;
    return ext === "svg"
      ? { uri, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri, type: "script", name, ext, text: text + (appended[uri] ?? ""), version: 1, languageId: "sparkdown" };
  });

type Files = ReturnType<typeof fixtureFiles>;

const compileOf = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);

const compilerOf = (files: Files) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: structuredClone(files) as never });
  return compiler;
};

const session = (appended: Record<string, string> = {}) => {
  const files = fixtureFiles(appended);
  const compiler = compilerOf(files);
  let program = compileOf(compiler);
  const textOf = (uri: string) => (files.find((file) => file.uri === uri) as { text: string }).text;
  const changeOf = ({ uri, find, by }: Edit) => {
    const text = textOf(uri);
    const from = text.lastIndexOf(find);
    expect(from).toBeGreaterThanOrEqual(0);
    return {
      change: { range: { start: positionOf(text, from), end: positionOf(text, from + find.length) }, text: by },
      after: text.slice(0, from) + by + text.slice(from + find.length),
    };
  };
  const versions = new Map<string, number>();
  return {
    compiler,
    get program() {
      return program;
    },
    apply(edit: Edit) {
      const { change, after } = changeOf(edit);
      const version = (versions.get(edit.uri) ?? 1) + 1;
      versions.set(edit.uri, version);
      compiler.updateDocument({ textDocument: { uri: edit.uri, version }, contentChanges: [change] } as never);
      (files.find((file) => file.uri === edit.uri) as { text: string }).text = after;
      program = compileOf(compiler);
      return program;
    },
    preview(edit: Edit) {
      const { change } = changeOf(edit);
      return quiet(() =>
        compiler.previewCompile({
          root: { uri: MAIN },
          textDocument: { uri: edit.uri, version: versions.get(edit.uri) ?? 1 },
          contentChanges: [change],
          startFrom: { file: MAIN, line: 0 },
        } as never),
      ).program!;
    },
    cold: () => compileOf(compilerOf(files)),
  };
};

const builderMorphs = (compiler: SparkdownCompiler): Record<string, unknown> =>
  (compiler as unknown as { _context: { _memory: { base: Record<string, Record<string, unknown>> } } })._context._memory.base["morph"]!;

const authoredMorph = (compiler: SparkdownCompiler, program: { context?: object }, name: string) =>
  (compiler as unknown as { _context: { authored(c: object | undefined): Record<string, Record<string, unknown>> } })._context.authored(program.context)["morph"]![name];

const diagnosticsOf = (program: { diagnostics?: Record<string, unknown[]> }) =>
  Object.fromEntries(
    Object.entries(program.diagnostics ?? {})
      .filter(([, list]) => list.length > 0)
      .map(([uri, list]) => [uri, list.map((d) => JSON.stringify(d)).sort()]),
  );

const work = (compiler: SparkdownCompiler, pass: string) => compiler.validationWorkStats[pass] ?? { evaluated: 0, reused: 0 };

const sameLeaves = (before: ReadonlyMap<string, readonly unknown[]>, after: ReadonlyMap<string, readonly unknown[]>) => {
  const differ: string[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key);
    const b = after.get(key);
    if (!a || !b || a.length !== b.length || a.some((leaf, i) => !Object.is(leaf, b[i]))) differ.push(key);
  }
  return differ;
};

describe("a morph that extends another is published from the effective-morph table (#3393)", () => {
  test("the published morph holds what it inherits, while the builder's map keeps the authored morph, and both keep their identity across story edits with the diagnostics of a cold compile", () => {
    const run = session();
    const builder = builderMorphs(run.compiler);
    const authored = builder["wince"] as Record<string, unknown>;
    const written = JSON.stringify(builder);
    const published = run.program.context!["morph"]!["wince"];
    expect(published).not.toBe(authored);
    expect(published["$extends"]).toBe("blink");
    expect(published["keyframes"]).toEqual((run.program.context!["morph"]!["blink"] as Record<string, unknown>)["keyframes"]);
    expect(JSON.stringify(published)).not.toBe(JSON.stringify(authored));
    expect(authoredMorph(run.compiler, run.program, "wince")).toBe(authored);
    for (const edit of [STORY_WORD, PORTRAIT_LOOK]) {
      const program = run.apply(edit);
      expect(builderMorphs(run.compiler)).toBe(builder);
      expect(builder["wince"]).toBe(authored);
      expect(JSON.stringify(builder)).toBe(written);
      expect(authoredMorph(run.compiler, program, "wince")).toBe(authored);
      expect(program.context!["morph"]!["wince"]).toBe(published);
      expect(diagnosticsOf(program)).toEqual(diagnosticsOf(run.cold()));
    }
  });

  test("an edited morph is published anew while the builder's map stays unwritten, and the other morphs keep their objects", () => {
    const run = session({ [DEFINITIONS]: SQUINT });
    const squint = run.program.context!["morph"]!["squint"];
    expect(squint["$extends"]).toBe("blink");
    const program = run.apply({ uri: DEFINITIONS, find: '  unless = "mouth.teeth"', by: '  unless = "mouth.closed"' });
    expect(program.context!["morph"]!["wince"]!["unless"]).toBe("mouth.closed");
    expect((builderMorphs(run.compiler)["wince"] as Record<string, unknown>)["keyframes"]).not.toEqual(program.context!["morph"]!["wince"]!["keyframes"]);
    expect(program.context!["morph"]!["squint"]).toBe(squint);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(run.cold()));
  });
});

describe("the search for a morph's unwritten ancestor (#3393)", () => {
  test("is evaluated again when a type is added and reused when a definition of an unrelated type changes", () => {
    const run = session({ [DEFINITIONS]: `\n${UNWRITTEN_PARENT}` });
    run.apply(UNRELATED_DEFINITION);
    expect(work(run.compiler, "effectiveMorph").evaluated).toBe(0);
    expect(work(run.compiler, "effectiveMorph").reused).toBeGreaterThanOrEqual(4);
    run.apply(NEW_TYPE);
    expect(work(run.compiler, "effectiveMorph").evaluated).toBe(1);
    expect(diagnosticsOf(run.program)).toEqual(diagnosticsOf(run.cold()));
  });
});

describe("a morph clause typed on one story line (#3393)", () => {
  test("evaluates only the keys of that scene and that picture, apart from the opaque global-name and synth passes", () => {
    const run = session();
    run.apply({ uri: MAIN, find: "[[hero_concerned:gloves]]", by: "[[hero_concerned:gloves morph talk]]" });
    const opaque = new Set(["validateLints:names", "typecheckGlobalNames", "validateSynthFields"]);
    const evaluated = Object.fromEntries(
      Object.entries(run.compiler.validationWorkStats)
        .filter(([pass, reading]) => reading.unit === "keys" && reading.evaluated > 0 && !opaque.has(pass))
        .map(([pass, reading]) => [pass, reading.evaluated]),
    );
    expect(evaluated).toEqual({ pictureSpeech: 1, populateSceneAssets: 1, sceneAssetCaptures: 1, sceneAssetTexts: 1 });
    expect(diagnosticsOf(run.program)).toEqual(diagnosticsOf(run.cold()));
  });
});

describe("a preview compile and the morph tables (#3393)", () => {
  test("fills program.morphs and the published morph entries from the overlay, and leaves the canonical tables and the unchanged morph objects as they were", () => {
    const run = session({ [DEFINITIONS]: SQUINT });
    const published = run.program.context!["morph"]!["wince"];
    const squint = run.program.context!["morph"]!["squint"];
    const before = run.compiler.validationRunner.snapshot();

    const story = run.preview(STORY_WORD);
    expect(story.context!["morph"]!["wince"]).toBe(published);
    expect(Object.keys(story.morphs?.speech ?? {})).toContain("talk");

    const edited = run.preview({ uri: DEFINITIONS, find: '  unless = "mouth.teeth"', by: '  unless = "mouth.closed"' });
    expect(edited.context!["morph"]!["wince"]!["unless"]).toBe("mouth.closed");
    expect(edited.context!["morph"]!["squint"]).toBe(squint);
    expect(Object.keys(edited.morphs?.speech ?? {})).toContain("talk");

    expect(sameLeaves(before, run.compiler.validationRunner.snapshot())).toEqual([]);
    expect(run.apply(STORY_WORD).context!["morph"]!["wince"]).toBe(published);
  });
});

describe("a morph that an override changes (#3393)", () => {
  test("inherits through the parent that its definition names", () => {
    const run = session({ [DEFINITIONS]: `${TITTER}\noverride morph.titter {\n  blend = "cut"\n}\n` });
    expect(run.program.context!["morph"]!["titter"]!["blend"]).toBe("cut");
    expect(run.program.morphs?.conditions?.["blink"]).toEqual({ unless: ["mouth.open"] });
    expect(run.program.morphs?.conditions?.["titter"]).toEqual({ unless: ["mouth.open"] });
    expect(diagnosticsOf(run.program)).toEqual(diagnosticsOf(run.cold()));
  });
});

const messagesOf = (program: Pick<SparkProgram, "diagnostics">) => (program.diagnostics?.[DEFINITIONS] ?? []).map(reportText);

describe("a morph's parent named by two types (#3393)", () => {
  const SHARED = [
    "",
    "define morph.z_base {",
    "  keyframes {",
    '    from { eyes { state = "open" } }',
    '    to { eyes { state = "closed" } }',
    "  }",
    "}",
    "define z_base.shared {",
    '  blend = "cut"',
    '  unless = "mouth.nonexistent_z"',
    "}",
    "define morph.a_base {",
    "  keyframes {",
    '    from { eyes { state = "open" } }',
    '    to { eyes { state = "closed" } }',
    "  }",
    "}",
    "define a_base.shared {",
    '  blend = "crossfade"',
    '  unless = "mouth.open"',
    "}",
    "define morph.child_probe as shared {",
    "}",
    "",
  ].join("\n");

  test("resolves to the type defined first, for the published morph and for its checks alike", () => {
    const run = session({ [DEFINITIONS]: SHARED });
    expect(run.program.context!["morph"]!["child_probe"]!["blend"]).toBe("cut");
    expect(run.program.morphs?.conditions?.["child_probe"]).toEqual({ unless: ["mouth.nonexistent_z"] });
    expect(messagesOf(run.program).filter((message) => isReport(message, "state-in-no-image-inherited-from-morph"))).not.toEqual([]);
    expect(diagnosticsOf(run.apply(STORY_WORD))).toEqual(diagnosticsOf(run.cold()));
  });

  test("follows an edit that defines the other type first", () => {
    const run = session({ [DEFINITIONS]: SHARED });
    const edited = run.apply({ uri: DEFINITIONS, find: "define z_base.shared {", by: "define a_base.early {\n}\ndefine z_base.shared {" });
    expect(edited.context!["morph"]!["child_probe"]!["blend"]).toBe("crossfade");
    expect(edited.morphs?.conditions?.["child_probe"]).toEqual({ unless: ["mouth.open"] });
    expect(messagesOf(edited).filter((message) => isReport(message, "state-in-no-image-inherited-from-morph"))).toEqual([]);
    expect(diagnosticsOf(edited)).toEqual(diagnosticsOf(run.cold()));
  });
});

describe("a morph naming a parent no definition has (#3393)", () => {
  test("is warned about alike for a name an object prototype carries", () => {
    const run = session({
      [DEFINITIONS]: '\ndefine morph.proto_probe as __proto__ {\n  blend = "cut"\n}\ndefine morph.missing_probe as missing_parent_xyz {\n  blend = "cut"\n}\n',
    });
    const messages = messagesOf(run.program);
    const about = (parent: string, child: string) =>
      messages
        .filter((message) => message.includes(parent))
        .map((message) => message.replaceAll(parent, "PARENT").replaceAll(child, "CHILD"));
    expect(about("missing_parent_xyz", "missing_probe").length).toBeGreaterThan(0);
    expect(about("__proto__", "proto_probe")).toEqual(about("missing_parent_xyz", "missing_probe"));
  });
});

describe("a morph that an override changes, edited (#3393)", () => {
  test("keeps its parent through an edit of the override, as a cold compile does", () => {
    const run = session({ [DEFINITIONS]: `${TITTER}\noverride morph.titter {\n  blend = "cut"\n}\n` });
    const edited = run.apply({ uri: DEFINITIONS, find: '  blend = "cut"\n}\n', by: '  blend = "crossfade"\n}\n' });
    expect(edited.context!["morph"]!["titter"]!["blend"]).toBe("crossfade");
    expect(edited.morphs?.conditions?.["titter"]).toEqual({ unless: ["mouth.open"] });
    expect(diagnosticsOf(edited)).toEqual(diagnosticsOf(run.cold()));
  });
});
