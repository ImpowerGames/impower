import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { showingNames } from "../../src/compiler/syntax/layoutElementNames";
import type { SparkProgram } from "../../src/compiler/types/programTypes";

const URI = "file:///main.sd";

const file = (text: string, version = 1) => ({ uri: URI, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" });

const started = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ useBuiltinsPrelude: true, seedBuiltinsIntoStory: true, files: [file(text)] } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: URI } }).program;

const START = "scene start\n  Hello.\nend\n";

const compile = (text: string) => programOf(started(text + START));

const fieldsOf = (style: object | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !key.startsWith("$")));

const lookOf = (program: SparkProgram, name: string) => ({
  shown: fieldsOf(program.context?.["style"]?.[name]),
  builtin: fieldsOf(program.styleOrigins?.builtin[name]),
  authored: fieldsOf(program.styleOrigins?.authored[name]),
});

const messages = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));

const redefinitions = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code }) => String(code))
    .filter((code) => code.startsWith("redefin"));

const OWN = 'component card {\n  box {\n    text "Mine"\n  }\n}\n';

const NOTHING = { shown: {}, builtin: {}, authored: {} };

describe("the look of a built-in component goes with its body (I-3608)", () => {
  test("a project that replaces nothing has the built-in look of every component", () => {
    const program = compile("");
    for (const name of Object.keys(program.sparkle?.components ?? {})) {
      const { shown, builtin } = lookOf(program, name);
      expect(Object.keys(builtin), name).not.toEqual([]);
      expect(shown, name).toEqual(builtin);
    }
    expect(messages(program)).toEqual([]);
  });

  test("`replace component card` leaves nothing of it, and nothing of another component's is lost", () => {
    const program = compile(`replace ${OWN}`);
    expect(redefinitions(program)).toEqual([]);
    expect(lookOf(program, "card")).toEqual(NOTHING);
    expect(lookOf(program, "badge")).toEqual(lookOf(compile(""), "badge"));
  });

  test("a plain `component card` is refused and leaves its look whole", () => {
    const program = compile(OWN);
    expect(redefinitions(program)).toEqual(["redefined-builtin-element"]);
    expect(lookOf(program, "card")).toEqual(lookOf(compile(""), "card"));
  });

  test.each(["override", "replace"])("`%s style.card` beside the replacement is all there is", (keyword) => {
    const program = compile(`replace ${OWN}${keyword} style.card {\n  padding = 5\n}\n`);
    expect(redefinitions(program)).toEqual([]);
    const { shown, authored } = lookOf(program, "card");
    expect(shown).toEqual({ padding: "5" });
    expect(authored).toEqual({ padding: "5" });
  });

  test("`override style.card` alone still adds to the built-in look", () => {
    const { shown, builtin } = lookOf(compile("override style.card {\n  padding = 5\n}\n"), "card");
    expect(shown).toEqual({ ...builtin, padding: "5" });
    expect(Object.keys(builtin).length).toBeGreaterThan(1);
  });

  test("an edit that adds or removes the replacement takes the look away and brings it back", () => {
    const compiler = started(START);
    const before = lookOf(programOf(compiler), "card");
    let version = 1;
    const edited = (text: string) => {
      compiler.updateFile({ file: file(text, (version += 1)) } as never);
      return lookOf(programOf(compiler), "card");
    };
    expect(edited(`replace ${OWN}${START}`)).toEqual(NOTHING);
    expect(edited(START)).toEqual(before);
  });

  test("an edit elsewhere keeps the styles beside a replacement as they are", () => {
    const text = (name: string) => `replace ${OWN}define character.a {\n  name = "${name}"\n}\n${START}`;
    const compiler = started(text("A"));
    const before = programOf(compiler).context?.["style"];
    compiler.updateFile({ file: file(text("B"), 2) } as never);
    const after = programOf(compiler);
    expect(after.context?.["character"]?.["a"]?.name).toBe("B");
    expect(after.context?.["style"] === before).toBe(true);
  });
});

describe("the parts inside a built-in component count only where the component is used (I-3608)", () => {
  const shows = (layout: string, target: string) =>
    Object.values(
      programOf(started(`define image.pic { src = "x.png" }
${layout}scene start
  [[show ${target} pic]]
  Hello.
end
`)).diagnostics ?? {},
    )
      .flat()
      .map(({ code, data }) => ({ code, ...data?.values }));

  test.each(["box", "span", "input", "foldout"])("`[[show %s pic]]` names no layer in a project without one", (target) => {
    expect(shows("", target)).toEqual([{ code: "unresolved-name", type: "layer", name: target }]);
  });

  const WRITES = "scene start\n  (write box hello)\n  Hello.\nend\n";
  const CARD = "layout hud {\n  card { text }\n}\n";
  const says = (program: SparkProgram, text: string): boolean => JSON.stringify(program.chunks).includes(`"${text}"`);
  const edited = (from: string, to: string): SparkProgram => {
    const compiler = started(from);
    programOf(compiler);
    compiler.updateFile({ file: file(to, 2) } as never);
    return programOf(compiler);
  };

  test("`(write box hello)` is a target only while something with a box is used", () => {
    expect(says(programOf(started(WRITES)), "hello")).toBe(false);
    expect(says(programOf(started(CARD + WRITES)), "write box hello")).toBe(false);
    expect(says(edited(WRITES, CARD + WRITES), "hello")).toBe(true);
    expect(says(edited(CARD + WRITES, WRITES), "write box hello")).toBe(true);
  });

  test("`(write box hello)` is no target where the project's own card has no box", () => {
    expect(says(programOf(started(`replace component card {\n  column { slot }\n}\n${CARD}${WRITES}`)), "hello")).toBe(false);
  });

  test("the names offered for `@showing` leave out the parts of components that nothing uses", () => {
    const parts = ["box", "block", "span", "foldout", "input"];
    const named = (text: string) => parts.filter((part) => showingNames(compile(text)).has(part));
    expect(named("")).toEqual([]);
    expect(named(CARD)).toEqual(["box", "span"]);
    expect(named('layout hud {\n  dropdown "Theme"\n}\n')).toEqual(["foldout"]);
  });

  test("a card in a layout, or in a component of the project, brings its box", () => {
    expect(shows("layout hud {\n  card { image }\n}\n", "box")).toEqual([]);
    expect(shows("component mine {\n  card { image }\n}\n", "box")).toEqual([]);
  });

  test("a style that shows a picture is not told that a built-in component's box holds none", () => {
    const styled = 'define image.pic { src = "x.png" }\ndefine style.box {\n  image = "pic"\n}\n';
    expect(messages(compile(styled))).toEqual([]);
    expect(messages(compile(`${styled}layout hud {\n  box { text "a" }\n}\n`))).toHaveLength(1);
  });
});
