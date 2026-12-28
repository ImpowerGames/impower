import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { IncrementalContextBuilder } from "../../src/compiler/context/IncrementalContextBuilder";
import { STATEMENT_VALIDATORS } from "../../src/compiler/validators/registry";
import { coded, reportText } from "../reportText";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const DEFINITIONS = `${ROOT}scripts/definitions.sd`;
const CHARACTERS = `${ROOT}scripts/characters.sd`;
const PORTRAITS = `${ROOT}scripts/portraits.sd`;
const SURFACE = `${ROOT}scripts/surface.sd`;

type Edit = { uri: string; find: string; by: string };

const STORY_WORD: Edit = { uri: MAIN, find: "A CRASH of thunder.", by: "A CRASH of lightning." };
const PORTRAIT_LOOK: Edit = { uri: MAIN, find: "[[hero_concerned:gloves]]", by: "[[hero_tired:gloves]]" };
const UNREAD_DEFINITION: Edit = { uri: DEFINITIONS, find: '  height = "100%"', by: '  height = "90%"' };
const UNREAD_DEFINITION_AGAIN: Edit = { uri: DEFINITIONS, find: '  height = "90%"', by: '  height = "80%"' };
const TALK_VALUE: Edit = { uri: DEFINITIONS, find: 'define morph.talk {\n  blend = "cut"', by: 'define morph.talk {\n  blend = "smooth"' };
const TALK_RENAMED: Edit = { uri: DEFINITIONS, find: "define morph.talk {", by: "define morph.chat {" };
const TALK_RESTORED: Edit = { uri: DEFINITIONS, find: "define morph.chat {", by: "define morph.talk {" };
const STATUS_IMAGE: Edit = { uri: DEFINITIONS, find: '  image = "hero_calm"', by: '  image = "hero_shy"' };
const HERO_NAME: Edit = { uri: CHARACTERS, find: 'name = "HERO"', by: 'name = "HEROINE"' };
const GLOVED_LOOK: Edit = { uri: PORTRAITS, find: '  attributes = { "gloves" }', by: '  attributes = { "hat" }' };
const NEW_TYPE: Edit = { uri: DEFINITIONS, find: "define morph.talk {", by: "define gadget.lamp {\n  glow = 1\n}\n\ndefine morph.talk {" };
const SIDEKICK = { [CHARACTERS]: '\ndefine character.sidekick as hero {\n  color = "red"\n}\n' };
const SIDEKICK_UNPARENTED: Edit = { uri: CHARACTERS, find: "define character.sidekick as hero {", by: "define character.sidekick {" };
const SIDEKICK_REPARENTED: Edit = { uri: CHARACTERS, find: "define character.sidekick {", by: "define character.sidekick as hero {" };
const CHAIN = '\ndefine character.sidekick as hero {\n  color = "green"\n}\n\ndefine character.intern as sidekick {\n  badge = "paper"\n}\n';
const SIDEKICK_COLOR: Edit = { uri: CHARACTERS, find: '  color = "green"', by: '  color = "teal"' };
const INTERN_BADGE: Edit = { uri: CHARACTERS, find: '  badge = "paper"', by: '  badge = "gold"' };
const TYPE_READER = { [DEFINITIONS]: "\ndefine style.odd_panel as hero_calm {\n}\n" };
const CHARACTER_DEFAULT = '\ndefine character.$default {\n  color = "red"\n}\n';
const CHARACTER_DEFAULT_CHANGED: Edit = { uri: CHARACTERS, find: '  color = "red"', by: '  color = "blue"' };
const WRAPPED = {
  [PORTRAITS]: '\ndefine filteredimage.hero_wrapped {\n  image = image.hero_calm\n  attributes = { "gloves" }\n}\n',
  [SURFACE]: "\nscene WRAPPED\n  [[hero_wrapped]]\n  Fine.\n  [[hero_wrapped]]\n  Still fine.\n  [[hero_wrapped:hat]]\nend\n",
};
const WRAPPED_LOOK: Edit = { uri: PORTRAITS, find: '  attributes = { "gloves" }', by: '  attributes = { "hat" }' };
const WRAPPED_RENAMED: Edit = { uri: PORTRAITS, find: "define filteredimage.hero_wrapped {", by: "define filteredimage.hero_wrapt {" };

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
type Program = NonNullable<ReturnType<SparkdownCompiler["compile"]>["program"]>;

class RebuildingBuilder extends IncrementalContextBuilder {
  protected override reuses(): boolean {
    return false;
  }
}

const compileOf = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program!);

const compilerOf = (files: Files, rebuilding = false) => {
  const compiler = new SparkdownCompiler();
  if (rebuilding) (compiler as unknown as { _context: IncrementalContextBuilder })._context = new RebuildingBuilder();
  compiler.configure({ files: structuredClone(files) as never });
  return compiler;
};

const session = ({ appended = {}, rebuilding = false }: { appended?: Record<string, string>; rebuilding?: boolean } = {}) => {
  const files = fixtureFiles(appended);
  const compiler = compilerOf(files, rebuilding);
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
    textOf,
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

const diagnosticsOf = (program: Program) =>
  Object.fromEntries(
    Object.entries(program.diagnostics ?? {})
      .filter(([, list]) => list.length > 0)
      .map(([uri, list]) => [uri, list.map((d) => JSON.stringify(d)).sort()]),
  );

const definitionsOf = (program: Program) => {
  const found = new Map<string, unknown>();
  for (const [type, table] of Object.entries(program.context ?? {})) {
    for (const [name, value] of Object.entries(table ?? {})) found.set(`${type}.${name}`, value);
  }
  return found;
};

const changedDefinitions = (before: Map<string, unknown>, after: Map<string, unknown>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key)).sort();

type RunnerLayer = { names: Map<string, { array: readonly string[] }>; types?: readonly string[] };

const runnerArrays = (compiler: SparkdownCompiler) => {
  const canonical = (compiler.validationRunner as unknown as { _canonical: RunnerLayer })._canonical;
  return { names: new Map([...canonical.names].map(([type, found]) => [type, found.array])), types: canonical.types };
};

const builderMemory = (compiler: SparkdownCompiler) => (compiler as unknown as { _context: { _memory: unknown } })._context._memory;

const buildWork = (compiler: SparkdownCompiler) => compiler.validationWorkStats["buildContext"]?.evaluated ?? 0;

const linesWith = (program: Program, uri: string, message: string) =>
  (program.diagnostics?.[uri] ?? [])
    .filter((d) => (reportText(d)).includes(message))
    .map((d) => d.range.start.line)
    .sort((a, b) => a - b);

const linesOf = (text: string, find: string) =>
  text
    .split("\n")
    .flatMap((line, at) => (line.includes(find) ? [at] : []));

describe("a definition edit rebuilds only the definitions it changed (#3388)", () => {
  test("editing one definition keeps every other definition's object, the runner's name arrays and its type array, and a preview between edits leaves the canonical caches in place", () => {
    const run = session({ appended: TYPE_READER });
    const first = run.program;
    const definitions = definitionsOf(first);
    const arrays = runnerArrays(run.compiler);
    expect(arrays.names.size).toBeGreaterThan(0);
    expect(arrays.types).toContain("style");
    const memory = builderMemory(run.compiler);

    const previewed = run.preview(UNREAD_DEFINITION);
    expect(changedDefinitions(definitions, definitionsOf(previewed))).toEqual(["style.unread_panel"]);
    expect(builderMemory(run.compiler)).toBe(memory);
    const story = run.apply(STORY_WORD);
    expect(story.contextRevision).toBe(first.contextRevision);
    expect(changedDefinitions(definitions, definitionsOf(story))).toEqual([]);

    const edited = run.apply(UNREAD_DEFINITION);
    expect(changedDefinitions(definitions, definitionsOf(edited))).toEqual(["style.unread_panel"]);
    for (const [type, table] of Object.entries(edited.context ?? {})) {
      if (type !== "style") expect(table, type).toBe(first.context![type]);
    }
    const after = runnerArrays(run.compiler);
    expect(after.types).toBe(arrays.types);
    for (const [type, array] of arrays.names) expect(after.names.get(type), type).toBe(array);

    const editedDefinitions = definitionsOf(edited);
    run.preview(TALK_RENAMED);
    run.preview(NEW_TYPE);
    const again = run.apply(UNREAD_DEFINITION_AGAIN);
    expect(changedDefinitions(editedDefinitions, definitionsOf(again))).toEqual(["style.unread_panel"]);
    const afterPreviews = runnerArrays(run.compiler);
    expect(afterPreviews.types).toBe(arrays.types);
    for (const [type, array] of arrays.names) expect(afterPreviews.names.get(type), type).toBe(array);
    expect(diagnosticsOf(again)).toEqual(diagnosticsOf(run.cold()));
  });

  test("a change to a type's $default makes new objects of that type's definitions only", () => {
    const run = session({ appended: { [CHARACTERS]: CHARACTER_DEFAULT } });
    const before = definitionsOf(run.program);
    const changed = changedDefinitions(before, definitionsOf(run.apply(CHARACTER_DEFAULT_CHANGED)));
    expect(changed.length).toBeGreaterThan(1);
    expect(changed.filter((key) => !key.startsWith("character."))).toEqual([]);
    expect(changed).toContain("character.$default");
    expect(changed).toContain("character.hero");
    const cold = run.cold();
    expect(run.program.context!["character"]!["hero"]["color"]).toBe("blue");
    expect(run.program.context).toEqual(cold.context);
    expect(diagnosticsOf(run.program)).toEqual(diagnosticsOf(cold));
  });

  test("a builder that rebuilds every definition on every edit gives the same diagnostics for each edit, with only more work", () => {
    const sequence = [STORY_WORD, UNREAD_DEFINITION, PORTRAIT_LOOK, TALK_VALUE, TALK_RENAMED, TALK_RESTORED, NEW_TYPE, STATUS_IMAGE, HERO_NAME, GLOVED_LOOK];
    const incremental = session();
    const rebuilding = session({ rebuilding: true });
    expect(diagnosticsOf(rebuilding.program)).toEqual(diagnosticsOf(incremental.program));
    const keptTables = (before: Program, after: Program) =>
      Object.keys(after.context ?? {}).filter((type) => after.context![type] === before.context?.[type]);
    let less = 0;
    for (const edit of sequence) {
      const label = `${edit.find} -> ${edit.by}`;
      const before = { incremental: incremental.program, rebuilding: rebuilding.program };
      expect(diagnosticsOf(rebuilding.apply(edit)), label).toEqual(diagnosticsOf(incremental.apply(edit)));
      expect(keptTables(before.rebuilding, rebuilding.program), label).toEqual([]);
      if (edit === STORY_WORD) expect(keptTables(before.incremental, incremental.program).length).toBeGreaterThan(0);
      const work = { incremental: buildWork(incremental.compiler), rebuilding: buildWork(rebuilding.compiler) };
      expect(work.rebuilding, label).toBeGreaterThanOrEqual(work.incremental);
      if (edit.uri !== MAIN && work.rebuilding > work.incremental) less += 1;
    }
    expect(less).toBe(sequence.filter((edit) => edit.uri !== MAIN).length);
  });

  test("an edit to a definition some statements read evaluates again only those statements, and renaming it reports the unresolved name on each line that used it", () => {
    const run = session({ appended: WRAPPED });
    const users = linesOf(run.textOf(SURFACE), "[[hero_wrapped");
    expect(users.length).toBe(3);
    run.apply(WRAPPED_LOOK);
    const outside: string[] = [];
    let readers = 0;
    for (const validator of STATEMENT_VALIDATORS) {
      const work = run.compiler.validationWorkStats[validator.name];
      if (!work) continue;
      for (const [uri, rows] of Object.entries(work.evaluatedIn)) {
        if (uri === SURFACE) readers = Math.max(readers, rows);
        if (rows > 0 && !(uri === PORTRAITS && rows <= 1) && !(uri === SURFACE && rows <= users.length)) outside.push(`${validator.name} ${rows} in ${uri}`);
      }
    }
    expect(outside).toEqual([]);
    expect(readers).toBeGreaterThan(0);
    expect(diagnosticsOf(run.program)).toEqual(diagnosticsOf(run.cold()));

    const renamed = run.apply(WRAPPED_RENAMED);
    expect(linesWith(renamed, SURFACE, coded("unresolved-name", { type: "image", name: "hero_wrapped" }))).toEqual(users);
    expect(diagnosticsOf(renamed)).toEqual(diagnosticsOf(run.cold()));
  });

  test("an edit that changes which fields a definition gives its asset file, while the definition's written values stay the same, matches a fresh compile", () => {
    const cases = [
      {
        file: { uri: `${ROOT}assets/hero.png`, type: "image", name: "hero", ext: "png", src: "/assets/hero.png", version: 1 },
        text: 'define hero as image {\n  src = 1 + 1\n  src = "/custom.png"\n}\n\nscene start\n  Hello.\nend\n',
        removed: "  src = 1 + 1\n",
        read: (program: Program) => program.context?.["image"]?.["hero"]?.["src"],
        expected: "/custom.png",
      },
      {
        file: { uri: `${ROOT}assets/regular.otf`, type: "font", name: "regular", ext: "otf", src: "/assets/regular.otf", version: 1 },
        text: "define regular as font {\n  font_weight = 1 + 1\n  font_weight = 700\n}\n\nscene start\n  Hello.\nend\n",
        removed: "  font_weight = 1 + 1\n",
        read: (program: Program) => program.context?.["font"]?.["regular"]?.["font_weight"],
        expected: 700,
      },
    ];
    for (const { file, text, removed, read, expected } of cases) {
      const script = { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" };
      const files = [script, file];
      const compiler = compilerOf(files as unknown as Files);
      compileOf(compiler);
      const from = text.indexOf(removed);
      compiler.updateDocument({
        textDocument: { uri: MAIN, version: 2 },
        contentChanges: [{ range: { start: positionOf(text, from), end: positionOf(text, from + removed.length) }, text: "" }],
      } as never);
      script.text = text.replace(removed, "");
      const program = compileOf(compiler);
      const cold = compileOf(compilerOf(files as unknown as Files));
      expect(read(cold), file.uri).toBe(expected);
      expect(read(program), file.uri).toBe(expected);
      expect(program.context, file.uri).toEqual(cold.context);
    }
  });

  test("a file object changed in place and handed to updateFile again is read afresh", () => {
    const hero = { uri: `${ROOT}assets/hero.png`, type: "image", name: "hero", ext: "png", src: "/assets/v1.png", version: 1 };
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: "scene start\n  Hello.\nend\n", version: 1, languageId: "sparkdown" }, hero] as never });
    expect(compileOf(compiler).context?.["image"]?.["hero"]?.["src"]).toBe("/assets/v1.png");
    hero.src = "/assets/v2.png";
    hero.version = 2;
    compiler.updateFile({ file: hero } as never);
    expect(compileOf(compiler).context?.["image"]?.["hero"]?.["src"]).toBe("/assets/v2.png");
  });

  test("updating one portrait's file keeps the objects of the same character's other portraits", () => {
    const run = session();
    const before = definitionsOf(run.program);
    const portrait = fixtureFiles({}).find((file) => file.uri === `${ROOT}assets/hero_calm.svg`)!;
    const siblings = [...before.keys()].filter((key) => key.startsWith("image.hero_") && key !== "image.hero_calm");
    expect(siblings.length).toBeGreaterThan(1);
    run.compiler.updateFile({ file: { ...portrait, version: 2 } } as never);
    const after = definitionsOf(compileOf(run.compiler));
    expect(changedDefinitions(before, after)).toContain("image.hero_calm");
    expect(siblings.filter((key) => after.get(key) !== before.get(key))).toEqual([]);
  });

  test("a define with an `as` parent follows edits to its parent and to its parent name, as a cold compile does", () => {
    const run = session({ appended: SIDEKICK });
    const name = () => run.program.context!["character"]!["sidekick"]["name"];
    expect(name()).toBe("HERO");
    for (const [edit, expected] of [
      [HERO_NAME, "HEROINE"],
      [SIDEKICK_UNPARENTED, ""],
      [SIDEKICK_REPARENTED, "HEROINE"],
    ] as const) {
      const label = `${edit.find} -> ${edit.by}`;
      run.apply(edit);
      expect(name(), label).toBe(expected);
      const cold = run.cold();
      expect(run.program.context, label).toEqual(cold.context);
      expect(diagnosticsOf(run.program), label).toEqual(diagnosticsOf(cold));
    }
  });

  test("a chain of `as` parents under a $default rebuilds only the edited define and its descendants, as a cold compile does", () => {
    const run = session({ appended: { [CHARACTERS]: CHARACTER_DEFAULT + CHAIN } });
    expect(run.program.context!["character"]!["intern"]).toMatchObject({ name: "HERO", color: "green", badge: "paper" });
    for (const [edit, rebuilt] of [
      [HERO_NAME, ["character.hero", "character.intern", "character.sidekick"]],
      [SIDEKICK_COLOR, ["character.intern", "character.sidekick"]],
      [INTERN_BADGE, ["character.intern"]],
      [CHARACTER_DEFAULT_CHANGED, null],
      [SIDEKICK_UNPARENTED, null],
      [SIDEKICK_REPARENTED, null],
    ] as const) {
      const label = `${edit.find} -> ${edit.by}`;
      const before = definitionsOf(run.program);
      run.apply(edit);
      if (rebuilt) expect(changedDefinitions(before, definitionsOf(run.program)), label).toEqual(rebuilt);
      const cold = run.cold();
      expect(run.program.context, label).toEqual(cold.context);
      expect(diagnosticsOf(run.program), label).toEqual(diagnosticsOf(cold));
    }
    expect(run.program.context!["character"]!["intern"]).toMatchObject({ name: "HEROINE", color: "teal", badge: "gold" });
  });

  test("an `as` parent's fields follow a construct elsewhere that stops and restores define bindings, though no define changed", () => {
    const text = ["define character.companion {", "  trust = 1", "}", "", "define character.hero as companion {", '  name = "HERO"', "}", "", "scene start", "  HERO:", "    Hi.", "end", ""].join("\n");
    const files = [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }];
    const compiler = compilerOf(files as unknown as Files);
    const trust = (program: Program) => program.context?.["character"]?.["hero"]?.["trust"];
    expect(trust(compileOf(compiler))).toBe(1);
    let version = 1;
    let current = text;
    for (const [find, by, expected] of [
      ["    Hi.\n", "    Hi.\n  * Go left\n", undefined],
      ["  * Go left\n", "", 1],
    ] as const) {
      const from = current.indexOf(find);
      const range = { start: positionOf(current, from), end: positionOf(current, from + find.length) };
      const previewed = quiet(() =>
        compiler.previewCompile({ root: { uri: MAIN }, textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: by }], startFrom: { file: MAIN, line: 0 } } as never),
      ).program!;
      expect(trust(previewed), `preview ${find}`).toBe(expected);
      version += 1;
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: by }] } as never);
      current = current.slice(0, from) + by + current.slice(from + find.length);
      const program = compileOf(compiler);
      const cold = compileOf(compilerOf([{ ...files[0]!, text: current }] as unknown as Files));
      expect(trust(program), find).toBe(expected);
      expect(program.context, find).toEqual(cold.context);
      expect(diagnosticsOf(program), find).toEqual(diagnosticsOf(cold));
    }
  });

  test("each compile of a sequence of definition edits gives the diagnostics and context of a cold compile of the same text (#1233)", () => {
    const sequences: Edit[][] = [
      [UNREAD_DEFINITION, TALK_VALUE, TALK_RENAMED, STORY_WORD, TALK_RESTORED, UNREAD_DEFINITION_AGAIN],
      [NEW_TYPE, STATUS_IMAGE, PORTRAIT_LOOK, HERO_NAME, GLOVED_LOOK],
    ];
    for (const sequence of sequences) {
      const run = session();
      for (const edit of sequence) {
        const label = `${edit.find} -> ${edit.by}`;
        const program = run.apply(edit);
        const cold = run.cold();
        expect(diagnosticsOf(program), label).toEqual(diagnosticsOf(cold));
        expect(program.context, label).toEqual(cold.context);
      }
    }
  });
});
