import { describe, expect, it } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { resolveSelector } from "../../src/compiler/utils/resolveSelector";
import { finishedProgramView } from "../../src/compiler/validators/programView";

const URI = "file:///main.sd";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default" id="happy"/><g data-name="face.sad" id="sad"/></svg>`;

const svgImage = (name: string) => ({
  uri: `file:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  data: SVG,
});

const pngImage = (name: string) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `/file:/local/${name}.png`,
});

const SCENES = 8;

function screenplay(): string {
  const L: string[] = [];
  L.push("define pace as config with");
  L.push("  speed = 5");
  L.push("end");
  L.push("");
  L.push("layout hud {");
  L.push("  column {");
  L.push('    button "Go" @click=go_on');
  L.push("  }");
  L.push("}");
  L.push("");
  for (let s = 0; s < SCENES; s++) {
    L.push(`scene scene_${s}`);
    L.push(`  Action describing room ${s}.`);
    L.push(`  [[show backdrop missing_${s}]]`);
    L.push(`  [[show portrait mia]]`);
    L.push(`  [[show backdrop rex]]`);
    L.push(`  [[show weather mia]]`);
    L.push(`  [[mia:happy]]`);
    L.push(`  [[show backdrop mia:sad]]`);
    L.push("  hero:");
    L.push(`    Line one of dialogue in scene ${s}.`);
    L.push(`    Speed is {pace.speed}.`);
    L.push(`  [[show backdrop late_${s}]]`);
    L.push(`  -> scene_${(s + 1) % SCENES}`);
    L.push("end");
    L.push("");
  }
  return L.join("\n");
}

function quiet<T>(fn: () => T): T {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

function compilerFor(text: string, files: object[] = [svgImage("mia")]) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...files],
  } as never);
  return compiler;
}

const posAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const change = (text: string, find: string, replace: string) => {
  const offset = text.indexOf(find);
  expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
  return {
    contentChanges: [{ range: { start: posAt(text, offset), end: posAt(text, offset + find.length) }, text: replace }],
    after: text.slice(0, offset) + replace + text.slice(offset + find.length),
  };
};

function edit(compiler: SparkdownCompiler, text: string, find: string, replace: string, version: number, uri = URI): string {
  const { contentChanges, after } = change(text, find, replace);
  compiler.updateDocument({ textDocument: { uri, version }, contentChanges } as never);
  return after;
}

const compile = (compiler: SparkdownCompiler, uri = URI) => quiet(() => compiler.compile({ textDocument: { uri } })).program;

const work = (compiler: SparkdownCompiler) => compiler.validationWorkStats["references"]!;

const message = (d: any): string => (typeof d?.message === "string" ? d.message : (d?.message?.value ?? ""));

const diagnostics = (program: ReturnType<typeof compile>) =>
  Object.keys(program.diagnostics ?? {})
    .sort()
    .flatMap((uri) =>
      (program.diagnostics![uri] ?? []).map(
        (d) =>
          `${uri} ${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.severity} ${d.code ?? ""} ${message(d)}`,
      ),
    );

const coldDiagnostics = (text: string, files?: object[]) => diagnostics(compile(compilerFor(text, files)));

const missing = (program: ReturnType<typeof compile>, name: string) =>
  diagnostics(program).filter((d) => d.includes(`named \`${name}\``)).length;

const mentions = (program: ReturnType<typeof compile>, name: string) =>
  diagnostics(program).filter((d) => d.includes(`\`${name}\``)).length;

describe("the reference validator's statements and items (#3387)", () => {
  it("evaluates only the statement an edit changed, and serves every other from its cache", () => {
    const text = screenplay();
    const compiler = compilerFor(text);
    compile(compiler);
    const cold = { ...work(compiler) };
    expect(cold.evaluated).toBeGreaterThan(SCENES);

    const after = edit(compiler, text, "Line one of dialogue in scene 2.", "Line one of dialogue in scene 2!\n    And another line.", 2);
    const program = compile(compiler);
    expect(work(compiler).evaluated).toBeLessThanOrEqual(1);
    expect(work(compiler).reused).toBeGreaterThanOrEqual(cold.evaluated + cold.reused - 1);
    expect(missing(program, "missing_7")).toBe(1);
    expect(diagnostics(program)).toEqual(coldDiagnostics(after));
  });

  it("evaluates only the statement that holds the reference an edit changes", () => {
    const buttons = Array.from({ length: 6 }, (_, i) => `    button "Go ${i}" @click=go_${i}`);
    const text = `function go_0()\nend\n\nlayout hud {\n  column {\n${buttons.join("\n")}\n  }\n}\n\nscene start\n  Hello.\nend\n`;
    const compiler = compilerFor(text);
    compile(compiler);
    const handlers = (program: ReturnType<typeof compile>) => diagnostics(program).filter((d) => d.includes("for this handler")).length;
    const evaluatedItems = () =>
      compiler.validationRunner.evaluations.filter((e) => e.kind === "validator" && e.validator.name === "references").length;
    const after = edit(compiler, text, "@click=go_3", "@click=go_0", 2);
    const program = compile(compiler);
    expect(handlers(program)).toBe(4);
    expect(work(compiler)).toMatchObject({ evaluated: 1, evaluatedIn: { [URI]: 1 } });
    expect(work(compiler).reused).toBeGreaterThan(0);
    expect(evaluatedItems()).toBeGreaterThanOrEqual(buttons.length);
    expect(diagnostics(program)).toEqual(coldDiagnostics(after));

    const restored = edit(compiler, after, '"Go 3" @click=go_0', '"Go 3" @click=go_3', 3);
    const again = compile(compiler);
    expect(handlers(again)).toBe(5);
    expect(work(compiler).evaluated).toBe(1);
    expect(diagnostics(again)).toEqual(coldDiagnostics(restored));
  });

  it("evaluates again the statements that name an asset added or removed, as a cold compile does", () => {
    const text = screenplay();
    const compiler = compilerFor(text);
    expect(missing(compile(compiler), "rex")).toBe(SCENES);

    compiler.addFile({ file: pngImage("rex") } as never);
    const added = compile(compiler);
    expect(missing(added, "rex")).toBe(0);
    expect(work(compiler).evaluated).toBe(SCENES);
    expect(diagnostics(added)).toEqual(coldDiagnostics(text, [svgImage("mia"), pngImage("rex")]));

    compiler.removeFile({ file: { uri: pngImage("rex").uri } } as never);
    const removed = compile(compiler);
    expect(missing(removed, "rex")).toBe(SCENES);
    expect(diagnostics(removed)).toEqual(coldDiagnostics(text));
  });

  it.each([
    {
      name: "a define another statement declares",
      find: "define pace as config with",
      replace: 'define rex as image with\n  src = "https://example.com/rex.png"\nend\n\ndefine pace as config with',
      reaches: "rex",
    },
    {
      name: "an element another statement's layout declares",
      find: "  column {",
      replace: "  column {\n    weather",
      reaches: "weather",
    },
    {
      name: "a function another statement declares for a handler",
      find: "define pace as config with",
      replace: "function go_on()\nend\n\ndefine pace as config with",
      reaches: "go_on",
    },
  ])("reaches a kept statement through $name", ({ find, replace, reaches }) => {
    const text = screenplay();
    const compiler = compilerFor(text);
    const before = compile(compiler);
    const after = edit(compiler, text, find, replace, 2);
    const program = compile(compiler);
    expect(diagnostics(program)).toEqual(coldDiagnostics(after));
    expect(mentions(program, reaches)).toBeLessThan(mentions(before, reaches));
    const restored = edit(compiler, after, replace, find, 3);
    expect(diagnostics(compile(compiler))).toEqual(coldDiagnostics(restored));
  });

  it("keeps the statements that read nothing a directive's implicit look changes", () => {
    const text = screenplay();
    const compiler = compilerFor(text);
    compile(compiler);
    const cold = { ...work(compiler) };
    const after = edit(
      compiler,
      text,
      "[[mia:happy]]\n  [[show backdrop mia:sad]]\n  hero:\n    Line one of dialogue in scene 6.",
      "[[mia:wink]]\n  [[show backdrop mia:sad]]\n  hero:\n    Line one of dialogue in scene 6.",
      2,
    );
    const program = compile(compiler);
    expect(program.context?.["filtered_image"]?.["mia:wink"]).toBeDefined();
    expect(work(compiler).evaluated).toBeLessThanOrEqual(3);
    expect(work(compiler).reused).toBeGreaterThanOrEqual(cold.evaluated + cold.reused - 3);
    expect(diagnostics(program)).toEqual(coldDiagnostics(after));
  });

  it("evaluates the same statements after a preview compile as without one", () => {
    const text = screenplay();
    const runOnce = (preview: boolean) => {
      const compiler = compilerFor(text);
      compile(compiler);
      if (preview) {
        const { contentChanges } = change(
          text,
          "define pace as config with",
          'define rex as image with\n  src = "https://example.com/rex.png"\nend\n\ndefine pace as config with',
        );
        const previewed = quiet(() =>
          compiler.previewCompile({ root: { uri: URI }, textDocument: { uri: URI, version: 1 }, contentChanges, startFrom: { file: URI, line: 0 } } as never),
        );
        expect(previewed.outdated).toBeFalsy();
      }
      const current = edit(compiler, text, "room 4.", "room 4!", 2);
      const program = compile(compiler);
      return { work: { ...work(compiler) }, diagnostics: diagnostics(program), text: current };
    };
    const without = runOnce(false);
    const withPreview = runOnce(true);
    expect(withPreview.work).toEqual(without.work);
    expect(withPreview.diagnostics).toEqual(without.diagnostics);
    expect(withPreview.diagnostics).toEqual(coldDiagnostics(withPreview.text));
  });

  it("follows a change to the configured definitions, as a cold compile does", () => {
    const text = `const mia = 1\n\n${screenplay()}`;
    const compiler = compilerFor(text);
    const before = compile(compiler);
    const conflicts = (program: ReturnType<typeof compile>) =>
      diagnostics(program).filter((d) => d.includes("Conflicts with builtin type `mia`")).length;
    expect(conflicts(before)).toBe(0);
    compiler.configure({ definitions: { builtins: { mia: {} } } } as never);
    const program = compile(compiler);
    expect(conflicts(program)).toBe(1);
    expect(work(compiler).evaluated).toBeGreaterThan(0);
    const cold = compilerFor(text);
    cold.configure({ definitions: { builtins: { mia: {} } } } as never);
    expect(diagnostics(program)).toEqual(diagnostics(compile(cold)));
  });
});

const STORY = "file:///story.sd";
const DEFINITIONS = "file:///definitions.sd";

const project = (story: string, definitions: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: STORY, type: "script", name: "story", ext: "sd", text: story, version: 1, languageId: "sparkdown" },
      { uri: DEFINITIONS, type: "script", name: "definitions", ext: "sd", text: definitions, version: 1, languageId: "sparkdown" },
      svgImage("mia"),
    ],
    mainScriptFilename: "story.sd",
  } as never);
  return compiler;
};

const STORY_TEXT = [
  "layout hud {",
  "  column {",
  '    button "Go" @click=go_on',
  '    button "Back" @click=lobby',
  "  }",
  "}",
  "",
  "scene start",
  "  [[show portrait mia]]",
  "  STRANGER:",
  "    Hello.",
  "  hero:",
  "    Hi.",
  "end",
  "",
].join("\n");

const DEFINITIONS_TEXT = [
  "define hero as character with",
  '  name = "Hero"',
  '  color = "#3366cc"',
  '  aliases = { "STRANGER" }',
  "end",
  "",
].join("\n");

describe("what a statement read decides what an edit evaluates again (#3387)", () => {
  it.each([
    { name: "a scene heading", added: "\nscene lobby\n  The lobby is quiet.\nend\n", gone: "lobby" },
    { name: "a function", added: "\nfunction go_on()\n  return 1\nend\n", gone: "go_on" },
  ])("adding $name evaluates again only the statements that read its name", ({ added, gone }) => {
    const compiler = project(STORY_TEXT, DEFINITIONS_TEXT);
    const before = compile(compiler, STORY);
    expect(mentions(before, gone)).toBe(1);
    const after = edit(compiler, DEFINITIONS_TEXT, "end\n", `end\n${added}`, 2, DEFINITIONS);
    const program = compile(compiler, STORY);
    expect(mentions(program, gone)).toBe(0);
    expect(work(compiler).evaluatedIn[STORY]).toBe(1);
    expect(work(compiler).evaluatedIn[DEFINITIONS] ?? 0).toBeLessThanOrEqual(added.trim().split("\n").length);
    const cold = project(STORY_TEXT, after);
    expect(diagnostics(program)).toEqual(diagnostics(compile(cold, STORY)));
  });

  it("editing a property inside a definition, the character's colour, keeps the statements that only called has or asked the alias table", () => {
    const compiler = project(STORY_TEXT, DEFINITIONS_TEXT);
    compile(compiler, STORY);
    const after = edit(compiler, DEFINITIONS_TEXT, '  color = "#3366cc"', '  color = "#cc3366"', 2, DEFINITIONS);
    const program = compile(compiler, STORY);
    expect(work(compiler).evaluatedIn[STORY] ?? 0).toBe(0);
    expect(compiler.validationWorkStats["characterAliasOwners"]).toMatchObject({ evaluated: 1 });
    expect(diagnostics(program)).toEqual(diagnostics(compile(project(STORY_TEXT, after), STORY)));
  });
});

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const FIXTURE_DEFINITIONS = `${ROOT}scripts/definitions.sd`;

const fixtureFiles = (texts: ReadonlyMap<string, string>) =>
  [...texts].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  });

const fixtureCompiler = (texts: ReadonlyMap<string, string>) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: fixtureFiles(texts) as never });
  return compiler;
};

describe("incremental compiles of the fixture equal cold compiles (#1233, #3387)", () => {
  it("after each edit of a sequence, with previews between them", () => {
    const texts = new Map(buildPreviewFixture().files);
    const path = (uri: string) => uri.slice(ROOT.length);
    const compiler = fixtureCompiler(texts);
    compile(compiler, MAIN);
    const steps: { uri: string; find: string; by: string }[] = [
      { uri: MAIN, find: "A CRASH of thunder.", by: "A CRASH of lightning." },
      { uri: FIXTURE_DEFINITIONS, find: '  height = "100%"', by: '  height = "90%"' },
      { uri: MAIN, find: "  end\nend\n", by: "  end\nend\n\nscene EXTRA\n  The house is quiet.\nend\n" },
      { uri: MAIN, find: "  end\nend\n", by: "  end\nend\n\nfunction tally_up()\n  return 1\nend\n" },
      { uri: MAIN, find: "The house is quiet.", by: "[[show backdrop hero_clam]]" },
      { uri: FIXTURE_DEFINITIONS, find: '  height = "90%"', by: '  height = "100%"' },
    ];
    const versions = new Map<string, number>();
    for (const [index, step] of steps.entries()) {
      const text = texts.get(path(step.uri))!;
      const preview = change(text, step.find, `${step.by}\n`);
      const previewed = quiet(() =>
        compiler.previewCompile({
          root: { uri: MAIN },
          textDocument: { uri: step.uri, version: versions.get(step.uri) ?? 1 },
          contentChanges: preview.contentChanges,
        } as never),
      );
      expect(previewed.outdated, `preview ${index}`).toBeFalsy();
      const version = (versions.get(step.uri) ?? 1) + 1;
      versions.set(step.uri, version);
      const from = text.lastIndexOf(step.find);
      expect(from, `step ${index} finds its text`).toBeGreaterThanOrEqual(0);
      compiler.updateDocument({
        textDocument: { uri: step.uri, version },
        contentChanges: [{ range: { start: posAt(text, from), end: posAt(text, from + step.find.length) }, text: step.by }],
      } as never);
      texts.set(path(step.uri), text.slice(0, from) + step.by + text.slice(from + step.find.length));
      const incremental = diagnostics(compile(compiler, MAIN));
      expect(incremental, `step ${index}`).toEqual(diagnostics(compile(fixtureCompiler(texts), MAIN)));
    }
  });
});

describe("a selector that names only a type (#3387)", () => {
  it("is found when the context holds that type, even with no definitions in it, and not found when it does not", () => {
    expect(resolveSelector(finishedProgramView({ context: { image: {} } }), { types: ["image"] }, [])).toEqual([[], "image"]);
    expect(resolveSelector(finishedProgramView({ context: {} }), { types: ["image"] }, [])).toEqual([undefined, undefined]);
  });
});
