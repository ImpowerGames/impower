import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { UNIQUE_NAME_CODES } from "../../src/compiler/validators";
import { NAME_KINDS } from "../../src/compiler/validators/tables/nameKinds";
import { reportText } from "../reportText";
import { asScript, guideChapters, guideExamples } from "./guideExamples";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const OTHER = `${ROOT}scripts/other.sd`;
const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const START = "\nscene start\n  Hello.\nend\n";

const file = (uri: string, text: string) => ({ uri, type: "script", name: uri.split("/").at(-1)!.replace(".sd", ""), ext: "sd", text, version: 1, languageId: "sparkdown" });

const started = (texts: Record<string, string>) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: Object.entries(texts).map(([uri, text]) => file(uri, text)),
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: MAIN } }).program;

const placed = (text: string, diagnostic: SparkDiagnostic): string => {
  const { start, end } = diagnostic.range;
  expect(end.line).toBe(start.line);
  return `${start.line + 1} ${text.split("\n")[start.line]!.slice(start.character, end.character)}: ${reportText(diagnostic)}`;
};

const reportsIn = (texts: Record<string, string>, program: SparkProgram): string[] =>
  Object.entries(texts).flatMap(([uri, text]) => (program.diagnostics?.[uri] ?? []).map((diagnostic) => placed(text, diagnostic)));

const reports = (text: string): string[] => reportsIn({ [MAIN]: text + START }, programOf(started({ [MAIN]: text + START })));

const clashesIn = (text: string, program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ code }) => UNIQUE_NAME_CODES.has(String(code)))
    .map((diagnostic) => placed(text, diagnostic));

const clashes = (text: string): string[] => clashesIn(text, programOf(started({ [MAIN]: text })));

const LAYOUT = "layout panel {\n  box { text \"One\" }\n}\n";
const COMPONENT = "component panel {\n  box { text \"Two\" }\n}\n";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a name is used for one thing of the layouts, the components, the elements and the classes (I-3609)", () => {
  test.each([
    ["component", LAYOUT + COMPONENT, '4 panel: declared-name-in-use {"kind":"component","kind_taken":"layout","line":1,"name":"panel"}'],
    ["layout", COMPONENT + LAYOUT, '4 panel: declared-name-in-use {"kind":"layout","kind_taken":"component","line":1,"name":"panel"}'],
  ])("a %s named after the other kind", (_kind, source, expected) => {
    expect(reports(source)).toEqual([expected]);
  });

  test.each([
    ["layout card {\n  text \"One\"\n}\n", '1 card: declared-name-of-builtin {"kind":"layout","kind_taken":"component","name":"card"}'],
    ["component loading {\n  box\n}\n", '1 loading: declared-name-of-builtin {"kind":"component","kind_taken":"layout","name":"loading"}'],
    ["layout box {\n  text \"One\"\n}\n", '1 box: layout-named-after-element {"name":"box"}'],
  ])("a built-in name: %s", (source, expected) => {
    expect(reports(source)).toEqual([expected]);
  });

  test.each(["speakername", "speakerparen", "choice", "portrait", "backdrop"])("`%s`, which the story fills in", (name) => {
    for (const kind of ["layout", "component"]) {
      expect(reports(`${kind} ${name} {\n  box\n}\n`)).toEqual([`1 ${name}: declared-name-of-target {"kind":"${kind}","name":"${name}"}`]);
    }
    expect(reports(`layout menu {\n  box.${name}\n}\n`)).toEqual([`2 ${name}: class-name-of-target {"name":"${name}"}`]);
  });

  test.each(["content", "slot", "fill", "template", "stream", "cast"])("`%s`, a keyword of layouts and components", (name) => {
    for (const kind of ["layout", "component"]) {
      expect(reports(`${kind} ${name} {\n  box\n}\n`)).toEqual([`1 ${name}: declared-name-of-keyword {"kind":"${kind}","name":"${name}"}`]);
    }
  });

  test("a component named after a built-in element, and one that replaces it", () => {
    for (const [keyword, code] of [["", "declared-builtin-element"], ["replace ", "replaced-builtin-element"]] as const) {
      const source = `${keyword}component button {\n  box { text "Mine" }\n}\n\nlayout menu {\n  button "Go"\n}\n`;
      expect(reports(source)).toEqual([`1 button: ${code} {"name":"button"}`]);
      const program = programOf(started({ [MAIN]: source + START }));
      expect(program.sparkle?.components?.["button"]).toBeUndefined();
      const [{ message, data }] = program.diagnostics![MAIN]! as [SparkDiagnostic];
      const text = typeof message === "string" ? message : message.value;
      expect(text).toContain("`override style.button { … }`");
      expect(JSON.stringify([text, data])).toContain("component fancy { button { slot } }");
    }
  });

  test("an element with the name of a layout, and not one with the name of a component", () => {
    expect(reports(`${LAYOUT}\nlayout menu {\n  panel { text "In" }\n}\n`)).toEqual(['6 panel: element-name-in-use {"line":1,"name":"panel"}']);
    expect(reports("layout menu {\n  loading\n}\n")).toEqual(['2 loading: element-name-of-builtin-layout {"name":"loading"}']);
    expect(reports(`${COMPONENT}\nlayout menu {\n  panel\n  card { text "In" }\n}\n`)).toEqual([]);
  });

  test("a class with the name of a layout, a component or a built-in element", () => {
    expect(reports(`${LAYOUT}\nlayout menu {\n  box.wide.panel\n}\n`)).toEqual(['6 panel: class-name-in-use {"kind_taken":"layout","line":1,"name":"panel"}']);
    expect(reports(`${COMPONENT}\nlayout menu {\n  box.panel\n  panel\n}\n`)).toEqual(['6 panel: class-name-in-use {"kind_taken":"component","line":1,"name":"panel"}']);
    expect(reports("layout menu {\n  box.card\n}\n")).toEqual(['2 card: class-name-of-builtin {"kind_taken":"component","name":"card"}']);
    expect(reports('layout menu {\n  label.row "Name"\n}\n')).toEqual(['2 row: class-name-of-element {"name":"row"}']);
  });

  test("a word on a `slot` or a `fill`, which take no class, gets the report on that alone", () => {
    expect(clashes("component shelf {\n  slot.footer\n  slot\n    .row\n}\n\nlayout menu {\n  shelf { fill.card { text } }\n}\n")).toEqual([]);
  });

  test("the other declaration is in another file", () => {
    const texts = { [MAIN]: `run scripts/other.sd\n\nlayout menu {\n  box.panel\n}\n${START}`, [OTHER]: `\n${COMPONENT}` };
    const found = reportsIn(texts, programOf(started(texts))).filter((report) => report.includes("class-name"));
    expect(found).toEqual(['4 panel: class-name-in-use-in-other-file {"kind_taken":"component","line":2,"name":"panel","path":"scripts/other.sd"}']);
  });

  test("a replacement of a built-in of the same kind, a style of any name and a new name are no clash", () => {
    expect(reports('replace component card {\n  box { text "Mine" }\n}\n')).toEqual([]);
    expect(reports("replace layout loading {\n  box\n}\n")).toEqual([]);
    expect(reports("override style.button {\n  padding = 4\n}\n\nlayout menu {\n  box.tall\n  sign\n}\n")).toEqual([]);
  });

  test("one kind twice is the redefinition alone, and a use beside it is still reported", () => {
    expect(reports(LAYOUT + LAYOUT).filter((report) => !report.includes("redefin"))).toEqual([]);
    expect(clashes(`${LAYOUT}${LAYOUT}\nlayout menu {\n  box.panel\n}\n`)).toHaveLength(1);
  });

  test("every component that is ignored is reported, and a replacement of one has no other report", () => {
    const component = (name: string) => `component ${name} {\n  box\n}\n`;
    expect(reports(`${component("button")}replace ${component("button")}`)).toEqual(['1 button: declared-builtin-element {"name":"button"}', '4 button: replaced-builtin-element {"name":"button"}']);
    expect(reports(`${component("template")}replace ${component("template")}`)).toEqual([1, 4].map((line) => `${line} template: declared-name-of-keyword {"kind":"component","name":"template"}`));
    expect(reports(`${component("choice")}replace ${component("choice")}`)).toEqual(['1 choice: declared-name-of-target {"kind":"component","name":"choice"}']);
  });

  test("a `replace` with no declaration of its kind is reported each time, and takes the name from nothing", () => {
    const box = (header: string) => `${header} {\n  box\n}\n`;
    const twice = (header: string) => box(header) + box(header);
    expect(reports(twice("replace layout button"))).toEqual(['1 button: layout-named-after-element {"name":"button"}', '4 button: layout-named-after-element {"name":"button"}']);
    for (const [header, code] of [["replace layout card", "declared-name-of-builtin"], ["replace layout template", "declared-name-of-keyword"], ["replace component choice", "declared-name-of-target"]] as const) {
      const found = reports(twice(header));
      expect(found, header).toHaveLength(2);
      expect(found.every((report) => report.includes(code)), header).toBe(true);
    }
    expect(reports(box("replace layout button") + box("layout button"))).toEqual(['4 button: layout-named-after-element {"name":"button"}']);
    expect(reports(box("replace layout panel") + box("component panel"))).toEqual(['1 panel: declared-name-in-use {"kind":"layout","kind_taken":"component","line":4,"name":"panel"}']);
    expect(reports(box("replace layout panel"))).toEqual(['1 panel: amend-target {"kind":"layout","name":"panel"}']);
    expect(clashes(`${box("replace layout panel")}${box("layout panel")}layout menu {\n  box.panel\n}\n`)).toEqual(['8 panel: class-name-in-use {"kind_taken":"layout","line":4,"name":"panel"}']);
  });

  test("a component that is ignored takes the name from nothing", () => {
    const template = "component template {\n  box\n}\n\nlayout template {\n  box\n}\n\nlayout menu {\n  box.template\n}\n";
    expect(clashes(template).at(-1)).toBe('10 template: class-name-in-use {"kind_taken":"layout","line":5,"name":"template"}');
  });

  test("a layout inside a function declares nothing and is not read, and one inside a scene declares a layout and is", () => {
    const inside = (open: string) => `${open}\n  layout inner {\n    box.card\n  }\nend\n`;
    const declared = (text: string) => programOf(started({ [MAIN]: text })).sparkle?.layouts?.["inner"];
    expect(clashes(inside("function _inside()"))).toEqual([]);
    expect(declared(inside("function _inside()"))).toBeUndefined();
    expect(clashes(inside("scene inside"))).toEqual(['3 card: class-name-of-builtin {"kind_taken":"component","name":"card"}']);
    expect(declared(inside("scene inside"))).toBeDefined();
  });

  test("every use is reported where it is, and one use of a name does not report another", () => {
    const source = "layout menu {\n  box.card\n  row.card { panel }\n}\n";
    expect(clashes(source)).toEqual([2, 3].map((line) => `${line} card: class-name-of-builtin {"kind_taken":"component","name":"card"}`));
  });
});

const edited = (compiler: SparkdownCompiler, text: string, before: string, after: string, version: number): string => {
  const from = text.indexOf(before);
  expect(from, before).toBeGreaterThanOrEqual(0);
  const position = (offset: number) => {
    const above = text.slice(0, offset).split("\n");
    return { line: above.length - 1, character: above.at(-1)!.length };
  };
  const range = { start: position(from), end: position(from + before.length) };
  compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: after }] });
  return text.slice(0, from) + after + text.slice(from + before.length);
};

describe("the clashes follow the edits (I-3609)", () => {
  test("removing either side takes the error away", () => {
    const use = "\nlayout menu {\n  box.panel\n}\n";
    for (const [before, after] of [[COMPONENT, ""], [".panel", ".wide"]] as const) {
      const compiler = started({ [MAIN]: COMPONENT + use + START });
      const text = COMPONENT + use + START;
      expect(reportsIn({ [MAIN]: text }, programOf(compiler))).toHaveLength(1);
      const next = edited(compiler, text, before, after, 2);
      expect(reportsIn({ [MAIN]: next }, programOf(compiler))).toEqual([]);
      const back = after === "" ? edited(compiler, next, "\nlayout menu", `${COMPONENT}\nlayout menu`, 3) : edited(compiler, next, after, before, 3);
      expect(reportsIn({ [MAIN]: back }, programOf(compiler))).toHaveLength(1);
    }
  });

  test("the line of the other use follows an edit above it", () => {
    const text = LAYOUT + COMPONENT + START;
    const compiler = started({ [MAIN]: text });
    programOf(compiler);
    const next = edited(compiler, text, "layout panel", "\nlayout panel", 2);
    expect(reportsIn({ [MAIN]: next }, programOf(compiler))).toEqual(['5 panel: declared-name-in-use {"kind":"component","kind_taken":"layout","line":2,"name":"panel"}']);
  });

  test("an edit to a line of the story computes no name's kinds, and an edit to a layout's name computes that name's", () => {
    const text = `${COMPONENT}\nlayout menu {\n  box.wide { panel }\n}\n${START}`;
    const compiler = started({ [MAIN]: text });
    const compute = vi.spyOn(NAME_KINDS, "compute");
    programOf(compiler);
    expect(compute.mock.calls.length).toBeGreaterThan(0);
    compute.mockClear();
    const next = edited(compiler, text, "Hello.", "Good morning.", 2);
    programOf(compiler);
    expect(compute.mock.calls.map(([name]) => name)).toEqual([]);
    edited(compiler, next, "component panel", "component board", 3);
    programOf(compiler);
    expect([...new Set(compute.mock.calls.map(([name]) => name))].sort()).toEqual(["board", "panel"]);
  });
});

const shippedClashes = (texts: string[]): string[] => {
  const compiler = started({ [MAIN]: "" });
  let lines = [""];
  return texts.flatMap((text, index) => {
    const range = { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1)!.length } };
    compiler.updateDocument({ textDocument: { uri: MAIN, version: index + 2 }, contentChanges: [{ range, text }] });
    lines = text.split("\n");
    return clashesIn(text, programOf(compiler));
  });
};

const scriptsBelow = (folder: string): string[] =>
  readdirSync(join(REPOSITORY, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".sd"))
    .map((name) => readFileSync(join(REPOSITORY, folder, name), "utf8").replaceAll("\r\n", "\n"));

const corpusScripts = (): string[] => {
  const folder = join(REPOSITORY, "corpus/cases");
  const texts = readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").trimEnd().split("\n"))
    .map((line) => (JSON.parse(line) as { text?: string }).text ?? "");
  return texts.filter((text) => /^\s*(replace\s+)?(layout|component)\b/m.test(text));
};

describe("the shipped scripts use each name for one thing (I-3609)", () => {
  test.each<[string, () => string[]]>([
    ["the guide", () => guideChapters().flatMap(guideExamples).map(({ code }) => asScript(code))],
    ["the samples", () => scriptsBelow("packages/sparkdown/docs/samples")],
    ["the showcase", () => scriptsBelow("docs/sparkle")],
    ["the corpus", corpusScripts],
    ["an empty project, which holds the prelude alone", () => [START]],
  ])("%s", (_name, scripts) => {
    const texts = scripts();
    expect(texts.length).toBeGreaterThan(0);
    expect(shippedClashes(texts)).toEqual([]);
  }, 120_000);
});
