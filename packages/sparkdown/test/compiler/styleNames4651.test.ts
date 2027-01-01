import { afterEach, describe, expect, test, vi } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { PART_STYLE_CODES } from "../../src/compiler/validators";
import { PART_STYLES } from "../../src/compiler/validators/statement/styleNames";
import { PART_HOLDERS } from "../../src/compiler/validators/tables/partHolders";
import { reportText } from "../reportText";
import { shippedScripts } from "./shippedScripts";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const OTHER = `${ROOT}scripts/other.sd`;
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

const reportsOf = (text: string, program: SparkProgram): string[] => (program.diagnostics?.[MAIN] ?? []).map((diagnostic) => placed(text, diagnostic));

const compiled = (text: string): SparkProgram => programOf(started({ [MAIN]: text + START }));

const reports = (text: string): string[] => reportsOf(text + START, compiled(text));

const partStyles = (texts: Record<string, string>, program: SparkProgram): string[] =>
  Object.entries(program.diagnostics ?? {}).flatMap(([uri, found]) =>
    found.filter(({ code }) => PART_STYLE_CODES.has(String(code))).map((diagnostic) => placed(texts[uri]!, diagnostic)),
  );

const RED = '{\n  background_color = "red"\n}\n';
const style = (name: string, header = "define") => `${header} style.${name} ${RED}`;

const PHONE = `layout phone {
  handset {
    bubble.incoming #clear { text }
  }
}
`;

const held = (line: number, name: string, owner: string, { kind = "layout", mode = "define", selector = `>> ${name}` } = {}) =>
  `${line} ${name}: part-style ${JSON.stringify({ kind, mode, name, owner, selector })}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a top-level style names a layout or a component (I-4651)", () => {
  test.each([
    ["an element with a name of its own", "handset"],
    ["the element that has a class", "bubble"],
    ["a class", "incoming"],
  ])("%s gets the warning at its name, with the layout that holds it", (_what, name) => {
    expect(reports(`${PHONE}\n${style(name)}`)).toEqual([held(7, name, "phone")]);
  });

  test.each([
    ["content", "dialogue"],
    ["speakerparen", "dialogue"],
    ["portrait", "stage"],
    ["backdrop", "stage"],
    ["continuemark", "textbox"],
  ])("`%s`, which only built-in layouts hold, names them", (name, owner) => {
    const [report, ...others] = reports(style(name));
    expect(others).toEqual([]);
    expect(report).toMatch(new RegExp(`^1 ${name}: part-style(-of-several)? `));
    expect(report).toContain(`"owner":"${owner}"`);
    expect(report).toContain('"mode":"override"');
  });

  test.each(["speakername", "choice"])("`%s`, which several built-in layouts hold, names each", (name) => {
    const [report, ...others] = reports(style(name));
    expect(others).toEqual([]);
    expect(report).toMatch(new RegExp(`^1 ${name}: part-style-of-several `));
    expect(report).toContain('"chat"');
  });

  test.each(["bold", "textword", "foldoutlabel", "control", "nothing_uses_this"])("`%s`, which no layout or component holds", (name) => {
    expect(reports(style(name))).toEqual([`1 ${name}: part-style-without-owner ${JSON.stringify({ name })}`]);
  });

  test("a part of a component, and the element a component is drawn as", () => {
    const tile = "component tile {\n  plate {\n    rivet { text \"o\" }\n  }\n}\n";
    expect(reports(`${tile}\n${style("rivet")}`)).toEqual([held(7, "rivet", "tile", { kind: "component" })]);
    expect(reports(`${tile}\n${style("plate")}`)).toEqual(['7 plate: part-style-of-outer-element {"name":"plate","owner":"tile"}']);
  });

  test("a part that several layouts hold names each of the project's, and says how to write the first", () => {
    const wall = "layout wall {\n  bubble #clear { text }\n}\n";
    expect(reports(`${PHONE}${wall}\n${style("bubble")}`)).toEqual([
      '10 bubble: part-style-of-several {"mode":"define","name":"bubble","owner":"phone","owners":["phone","wall"],"selector":">> bubble"}',
    ]);
  });

  test.each([
    ["written one after the other", "  label rope_name { text \"Rope\" }\n  plate.accent { text \"o\" }\n"],
    ["written in the branches of an `if`", "  if true then\n    label rope_name { text \"Rope\" }\n  else\n    plate.accent { text \"o\" }\n  end\n"],
  ])("one of a component's several outer elements, %s, is written as a rule for that one", (_what, body) => {
    const tile = `component tile {\n${body}}\n`;
    const line = tile.split("\n").length + 1;
    for (const name of ["rope_name", "plate", "accent"]) {
      expect(reports(`${tile}\n${style(name)}`)).toEqual([held(line, name, "tile", { kind: "component", selector: `&.${name}` })]);
    }
  });

  test("a part that is the outer element of one component names every other holder too", () => {
    const tile = "component tile {\n  bubble { text \"o\" }\n}\n";
    const several = (values: object) => `part-style-of-several ${JSON.stringify(values)}`;
    expect(reports(`${tile}${PHONE}\n${style("bubble")}`)).toEqual([
      `10 bubble: ${several({ mode: "define", name: "bubble", owner: "phone", owners: ["phone", "tile"], selector: ">> bubble" })}`,
    ]);
    const stamp = tile.replace("tile", "stamp");
    expect(reports(`${tile}${stamp}\n${style("bubble")}`)).toEqual([
      `8 bubble: ${several({ mode: "define", name: "bubble", owner: "tile", owners: ["tile", "stamp"], selector: "&.bubble" })}`,
    ]);
  });

  test("a layout that replaces a built-in one is written with `override`", () => {
    const main = "replace layout main {\n  talkbox { text \"Hi\" }\n}\n";
    expect(reports(`${main}\n${style("talkbox")}`)).toEqual([held(5, "talkbox", "main", { mode: "override" })]);
  });

  test("a layout the project already styles is written with `override`, wherever that style is", () => {
    const styled = 'define style.phone {\n  gap = "4px"\n}\n';
    expect(reports(`${PHONE}${styled}\n${style("bubble")}`)).toEqual([held(10, "bubble", "phone", { mode: "override" })]);
    expect(reports(`${PHONE}\n${style("bubble")}${styled}`)).toEqual([held(7, "bubble", "phone", { mode: "override" })]);
  });

  test.each([
    ["a layout", `${PHONE}\n${style("phone")}`],
    ["a component", `component tile {\n  box { text "Rope" }\n}\n\n${style("tile")}`],
    ["a built-in layout", style("chat", "override")],
    ["a built-in component", style("card", "override")],
    ["a built-in element that has a style", style("button", "override")],
    ["a built-in element that has none", style("box")],
    ["`cast`", style("cast", "override")],
    ["the root of every layout", style("layouts", "override")],
    ["a part inside the style of its layout", `${PHONE}\ndefine style.phone {\n  (>> bubble) {\n    background_color = "red"\n  }\n}\n`],
    ["the defaults of every style", `override style ${RED}`],
  ])("%s gets no warning", (_what, source) => {
    expect(reports(source)).toEqual([]);
  });

  test("a style that another is written `as` gets none until the other goes", () => {
    const base = style("plain_look");
    expect(reports(`${PHONE}${base}define style.phone as plain_look {\n}\n`)).toEqual([]);
    expect(reports(`${PHONE}${base}define style.phone {\n}\n`)).toEqual([`6 plain_look: part-style-without-owner {"name":"plain_look"}`]);
  });

  test("a part that takes from a style still gets it, and is given to nothing", () => {
    const source = `${PHONE}\ndefine style.bubble as card ${RED}`;
    const program = compiled(source);
    expect(reportsOf(source + START, program)).toEqual([held(7, "bubble", "phone")]);
    const { builtin, authored } = program.styleOrigins!;
    for (const styles of [program.styles!, builtin, authored]) {
      expect(Object.keys(styles)).not.toContain("bubble");
    }
  });

  test.each([
    ["the `as` of an `override`, which takes nothing", 'define style.phone {\n  gap = "4px"\n}\noverride style.phone as bubble {\n  gap = "8px"\n}\n', "define style.bubble", 13, "override"],
    ["the part's own `as`", "", "define style.bubble as bubble", 7, "define"],
  ])("%s keeps no warning from the part", (_what, others, header, line, mode) => {
    const source = `${PHONE}${others}\n${header} ${RED}`;
    expect(partStyles({ [MAIN]: source + START }, compiled(source))).toEqual([held(line, "bubble", "phone", { mode })]);
  });

  test("a part written `as` another part has the warning, and the other one has it once the first is nested", () => {
    const first = `define style.incoming as bubble ${RED}`;
    const nested = 'define style.phone {\n  (>> incoming) {\n    background_color = "red"\n  }\n}\n';
    expect(reports(`${PHONE}${style("bubble")}${first}`)).toEqual([held(9, "incoming", "phone")]);
    expect(reports(`${PHONE}${style("bubble")}${nested}`)).toEqual([held(6, "bubble", "phone", { mode: "override" })]);
  });

  test.each(["override", "replace"])("%s of a part has this warning alone, and one of an unknown name keeps its own", (header) => {
    const source = `${PHONE}\n${style("bubble", header)}`;
    const program = compiled(source);
    expect(reportsOf(source + START, program)).toEqual([held(7, "bubble", "phone")]);
    expect(Object.keys(program.styles!)).not.toContain("bubble");
    expect(reports(style("buton", header))).toEqual([expect.stringMatching(/^1 buton: amend-target-with-match /)]);
  });

  test("the layout that holds the part is in another file", () => {
    const texts = { [MAIN]: `run scripts/other.sd\n\n${style("bubble")}${START}`, [OTHER]: `\n${PHONE}` };
    expect(partStyles(texts, programOf(started(texts)))).toEqual([held(3, "bubble", "phone")]);
  });
});

describe("what the engine is given (I-4651)", () => {
  const SOURCE = `${PHONE}
define style.phone as plain_look {
  gap = "4px"
}
${style("plain_look")}
define style.bubble {
  image = "ink"
}
define image.ink {
  src = "https://example.com/ink.png"
}
`;

  test("holds no style of a part, and keeps what a style takes from one it is written `as`", () => {
    const program = compiled(SOURCE);
    for (const styles of [program.styles!, program.styleOrigins!.authored]) {
      expect(Object.keys(styles)).toContain("phone");
      expect(Object.keys(styles)).not.toContain("bubble");
      expect(Object.keys(styles)).not.toContain("plain_look");
      expect(styles["phone"]).toMatchObject({ background_color: "red", gap: "4px" });
    }
    expect(Object.keys(program.styleImages ?? {})).not.toContain("bubble");
    expect(program.context!["style"]!["bubble"]).toMatchObject({ image: "ink" });
  });

  test("holds nothing of a built-in style under the name of a style that only gives its values", () => {
    const program = compiled(`${PHONE}\ndefine style.plain_look as card ${RED}\ndefine style.phone as plain_look {\n  gap = "4px"\n}\n`);
    const { builtin, authored } = program.styleOrigins!;
    expect(Object.keys(program.styles!)).toContain("phone");
    for (const styles of [program.styles!, builtin, authored]) {
      expect(Object.keys(styles)).not.toContain("plain_look");
    }
    expect(builtin["phone"]).toHaveProperty("display", builtin["card"]!["display"]);
    expect(authored["phone"]).toMatchObject({ background_color: "red", gap: "4px" });
  });

  test("keeps the same tables while the styles stay as they are, and gains the style once its name is declared", () => {
    const compiler = started({ [MAIN]: SOURCE + START });
    const before = programOf(compiler);
    let text = SOURCE + START;
    let version = 1;
    const edit = (from: string, to: string) => {
      const at = text.indexOf(from);
      const lines = text.slice(0, at).split("\n");
      const start = { line: lines.length - 1, character: lines.at(-1)!.length };
      const last = from.split("\n");
      const end = { line: start.line + last.length - 1, character: last.length > 1 ? last.at(-1)!.length : start.character + from.length };
      text = text.replace(from, () => to);
      compiler.updateDocument({ textDocument: { uri: MAIN, version: ++version }, contentChanges: [{ range: { start, end }, text: to }] });
      return programOf(compiler);
    };
    const typed = edit("Hello.", "Hello there.");
    expect(typed.styles).toBe(before.styles);
    expect(typed.styleOrigins).toBe(before.styleOrigins);
    const declared = edit("scene start", "layout bubble2 {\n  text \"Hi\"\n}\n\nscene start");
    expect(Object.keys(declared.styles!)).not.toContain("bubble");
    const renamed = edit("bubble.incoming", "balloon.incoming");
    expect(Object.keys(renamed.styles!)).not.toContain("bubble");
    const named = edit("layout bubble2", "layout bubble");
    expect(named.styles!["bubble"]).toMatchObject({ image: "ink" });
    expect(partStyles({ [MAIN]: text }, named)).toEqual([]);
  });
});

describe("the warning follows edits (I-4651)", () => {
  const session = (source: string) => {
    let text = source + START;
    let version = 1;
    const compiler = started({ [MAIN]: text });
    programOf(compiler);
    return {
      edit(from: string, to: string): string[] {
        const at = text.indexOf(from);
        const before = text.slice(0, at).split("\n");
        const start = { line: before.length - 1, character: before.at(-1)!.length };
        const inner = from.split("\n");
        const end = { line: start.line + inner.length - 1, character: inner.length > 1 ? inner.at(-1)!.length : start.character + from.length };
        text = text.replace(from, () => to);
        compiler.updateDocument({ textDocument: { uri: MAIN, version: ++version }, contentChanges: [{ range: { start, end }, text: to }] });
        const fresh = partStyles({ [MAIN]: text }, programOf(started({ [MAIN]: text })));
        const found = partStyles({ [MAIN]: text }, programOf(compiler));
        expect(found).toEqual(fresh);
        return found;
      },
    };
  };

  test.each([
    ["the style is removed", style("bubble"), ""],
    ["it is nested", style("bubble"), 'define style.phone {\n  (>> bubble) {\n    background_color = "red"\n  }\n}\n'],
    ["a style is written `as` it", "scene start", "define style.phone as bubble {\n}\n\nscene start"],
    ["the element is made a component", "    bubble.incoming #clear { text }\n  }\n}\n", "    bubble\n  }\n}\ncomponent bubble {\n  box { text \"Hi\" }\n}\n"],
  ])("it clears when %s", (_what, from, to) => {
    expect(session(`${PHONE}\n${style("bubble")}`).edit(from, to)).toEqual([]);
  });

  test("it comes when the style loses its layout, and names the layout that comes to hold it", () => {
    const { edit } = session(`${PHONE}\n${style("phone")}`);
    expect(edit("layout phone", "layout tablet")).toEqual(['7 phone: part-style-without-owner {"name":"phone"}']);
    expect(edit("  handset {", "  phone { text }\n  handset {")).toEqual([held(8, "phone", "tablet")]);
  });

  test("it says `override` once the layout has a style, and `define` again when that goes", () => {
    const { edit } = session(`${PHONE}\n${style("bubble")}`);
    const styled = 'define style.phone {\n  gap = "4px"\n}\n\nscene start';
    expect(edit("scene start", styled)).toEqual([held(7, "bubble", "phone", { mode: "override" })]);
    expect(edit(styled, "scene start")).toEqual([held(7, "bubble", "phone")]);
  });

  test("an edit to a line of story text computes nothing of the check", () => {
    const compiler = started({ [MAIN]: `${PHONE}\n${style("bubble")}${START}` });
    programOf(compiler);
    const holders = vi.spyOn(PART_HOLDERS, "compute");
    const check = vi.spyOn(PART_STYLES, "check");
    const line = `${PHONE}\n${style("bubble")}\nscene start`.split("\n").length;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line, character: 2 }, end: { line, character: 7 } }, text: "Goodbye" }],
    });
    expect(partStyles({ [MAIN]: `${PHONE}\n${style("bubble")}\nscene start\n  Goodbye.\nend\n` }, programOf(compiler))).toHaveLength(1);
    expect(holders).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
});

describe("the shipped scripts nest the style of every part (I-4651)", () => {
  test("the project the benchmarks compile, with every condition of its nested styles", () => {
    const texts = Object.fromEntries([...buildPreviewFixture().files].filter(([path]) => path.endsWith(".sd")).map(([path, text]) => [`${ROOT}${path}`, text]));
    const program = programOf(started(texts));
    const refused = Object.values(program.diagnostics ?? {}).flat().filter(({ code }) => PART_STYLE_CODES.has(String(code)) || String(code).endsWith("-state-after-combinator"));
    expect(refused).toEqual([]);
    expect(program.styleImages!["hud status"]).toMatchObject({ showing: ["feed", "hud"] });
  });

  test.each(shippedScripts(START, /\bstyle\s*\./))("%s", (_name, scripts) => {
    const texts = scripts();
    expect(texts.length).toBeGreaterThan(0);
    const compiler = started({ [MAIN]: "" });
    let lines = [""];
    const found = texts.flatMap((text, index) => {
      const range = { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1)!.length } };
      compiler.updateDocument({ textDocument: { uri: MAIN, version: index + 2 }, contentChanges: [{ range, text }] });
      lines = text.split("\n");
      return partStyles({ [MAIN]: text }, programOf(compiler));
    });
    expect(found).toEqual([]);
  }, 240_000);
});
