import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileTyped } from "./compiledTypes";
import { SCENE, shown, STRICT, withoutUnused, wrong } from "./typeReports";
import { edit, lines, MAIN, OTHER, textOf } from "./undeclaredPropertyReports";
import { coded, reportText } from "../reportText";

const LIMIT = 240_000;

const compilerOf = (files: Readonly<Record<string, string>>): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
    files: Object.entries(files).map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.replace(/^.*\/|\.\w+$/g, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  } as never);
  return compiler;
};

const reportsIn = ({ diagnostics }: SparkProgram, text: string, uri = MAIN) => withoutUnused(diagnostics?.[uri]).map((diagnostic) => shown(text, diagnostic));

const reports = async (text: string, others: Record<string, string> = {}) =>
  reportsIn((await compileTyped(compilerOf({ [MAIN]: text, ...others }), MAIN)).program, text);

const outside = (value: string, key: string, min: number, max: number, shownAs = value) => `${value}: ${coded("out-of-range", { property: key, value: Number(shownAs), value_min: min, value_max: max })}`;

const define = (header: string, ...body: string[]) => lines(`define ${header} {`, ...body.map((line) => `  ${line}`), "}");

const inDefine = (header: string, ...body: string[]) => reports(define(header, ...body) + SCENE);

describe("a number outside the range of a built-in kind's property is warned about (I-4229)", { timeout: LIMIT }, () => {
  test("in a define, an override and a replace, by default and in strict", async () => {
    const text =
      define("synth.beep", "volume = 1.5") +
      define("typewriter.slow", "letter_pause = 1.5") +
      lines("override typewriter.slow {", "  word_pause = 3", "}", "override typewriter {", "  fade_duration = 2", "}", "replace typewriter.dialogue {", "  phrase_pause_scale = 0.5", "}") +
      SCENE;
    const expected = [
      outside("1.5", "volume", 0, 1),
      outside("1.5", "letter_pause", 0, 1),
      outside("3", "word_pause", 0, 2),
      outside("2", "fade_duration", 0, 1),
      outside("0.5", "phrase_pause_scale", 1, 10),
    ];
    expect(await reports(text)).toEqual(expected);
    expect(await reports(STRICT + text)).toEqual(expected);
  });

  test("not under nocheck, in the front matter or in the project's config", async () => {
    const text = define("synth.beep", "volume = 1.5") + SCENE;
    expect(await reports(lines("---", "typecheck: nocheck", "---") + text)).toEqual([]);
    expect(await reports(lines("override config.typecheck {", '  mode = "nocheck"', "}") + text)).toEqual([]);
  });

  test("in an item of a list with or without a number of its own, in a table and in a block", async () => {
    expect(await inDefine("shadow.a", "layers = { [2] = { opacity = 2 }, { opacity = 3 } }")).toEqual([outside("2", "opacity", 0, 1), outside("3", "opacity", 0, 1)]);
    expect(await inDefine("shadow.a", "layers {", "  { opacity = 3 }", "  [2] = { opacity = 2 }", "}")).toEqual([outside("3", "opacity", 0, 1), outside("2", "opacity", 0, 1)]);
  });

  test("the two ends of a range are inside it, and its step is not enforced", async () => {
    expect(await inDefine("typewriter.a", "letter_pause = 0", "word_pause = 2", "phrase_pause_scale = 1.2345")).toEqual([]);
    expect(await inDefine("synth.a", "phase = -1", "volume = 1", "bandpass = { q = 0.1 }")).toEqual([]);
    expect(await inDefine("synth.a", "phase = -1.01", "volume = 1.01", "bandpass = { q = 0 }")).toEqual([
      outside("-1.01", "phase", -1, 1),
      outside("1.01", "volume", 0, 1),
      outside("0", "q", 0.1, 30),
    ]);
  });

  test("in a block, a table, a bracketed key and a list", async () => {
    expect(
      await inDefine(
        "synth.a",
        "vibrato { rate = 55 }",
        "tremolo = { rate = 40 }",
        '["envelope"] = { ["attack"] = 1.5 }',
        "arpeggio {",
        "  steps = { { tone = 4 }, { tone = 20 }, { level = 2 } }",
        "}",
      ),
    ).toEqual([
      outside("55", "rate", 0, 36),
      outside("40", "rate", 0, 36),
      outside("1.5", "attack", 0, 1),
      outside("20", "tone", 0, 16),
      outside("2", "level", 0, 1),
    ]);
    expect(await inDefine("synth.a", "envelope {", "  points {", "    { time = 9, level = 1 }", "  }", "}")).toEqual([outside("9", "time", 0, 5)]);
  });

  test("with a sign, in brackets, with a cast and with a type on the property", async () => {
    expect(await inDefine("synth.a", "volume = (-2)")).toEqual([outside("-2", "volume", 0, 1)]);
    expect(await inDefine("synth.a", "volume = 2 :: number")).toEqual([outside("2 :: number", "volume", 0, 1, "2")]);
    expect(await inDefine("synth.a", "volume: number = 2")).toEqual([outside("2", "volume", 0, 1)]);
    expect(await inDefine("synth.a", "volume = 2e1")).toEqual([outside("2e1", "volume", 0, 1, "20")]);
  });

  test("in a definition with a parent, in one inside a function and in another file", async () => {
    expect(await reports(define("synth.a", "volume = 0.5") + define("synth.b as a", "volume = 2") + SCENE)).toEqual([outside("2", "volume", 0, 1)]);
    expect(await reports(lines("function _make()", "  define typewriter.inner {", "    letter_pause = 7", "  }", "end") + SCENE)).toEqual([outside("7", "letter_pause", 0, 1)]);
    const other = define("synth.b", "volume = 2");
    const { program } = await compileTyped(compilerOf({ [MAIN]: SCENE, [OTHER]: other }), MAIN);
    expect(reportsIn(program, other, OTHER)).toEqual([outside("2", "volume", 0, 1)]);
  });

  test("a font's weight takes the numbers from 1 to 1000", async () => {
    const weight = (value: string) => inDefine("font.title", `font_weight = ${value}`);
    expect(await weight("0")).toEqual([outside("0", "font_weight", 1, 1000)]);
    expect(await weight("1")).toEqual([]);
    expect(await weight("1000")).toEqual([]);
    expect(await weight("5000")).toEqual([outside("5000", "font_weight", 1, 1000)]);
  });

  test("of a graphic, a shadow and a gradient only the opacities have a range", async () => {
    expect(await inDefine("graphic.a", "width = 1200", "tiling = { zoom = 9, angle = -45 }", "shapes = { { fill_opacity = 2, stroke_opacity = -1, stroke_weight = 80 } }")).toEqual([
      outside("2", "fill_opacity", 0, 1),
      outside("-1", "stroke_opacity", 0, 1),
    ]);
    expect(await inDefine("shadow.a", 'layers = { { x = -4, y = 24, blur = 60, spread = -2, color = "black", opacity = 1.5 } }')).toEqual([outside("1.5", "opacity", 0, 1)]);
    expect(await inDefine("gradient.a", "angle = -90", 'stops = { { color = "red", opacity = 3, position = 0.5 } }')).toEqual([outside("3", "opacity", 0, 1)]);
  });

  test("a style's numbers are not held to a range", async () => {
    expect(await inDefine("style.box", "width = 640", "z = 999", "opacity = 3")).toEqual([]);
  });
});

describe("one mistake has one message (I-4229)", { timeout: LIMIT }, () => {
  test("a value of the wrong type has only the type's", async () => {
    expect(await inDefine("typewriter.a", 'letter_pause = "slow"')).toEqual([wrong('"slow"', "number", "string")]);
    expect(await inDefine("typewriter.a", "letter_pause: string = 1.5")).toEqual([wrong("1.5", "string", "number")]);
    expect(await inDefine("synth.a", 'volume = "loud"')).toEqual([`severity 1 "loud": ${coded("property-type", { type: "string", type_expected: "number" })}`]);
  });

  test("a word that its property does not take has one, and one that it takes has none", async () => {
    expect(await inDefine("ease.a", 'method = "bounce"')).toEqual([wrong('"bounce"', '"cubic-bezier" | "linear" | "steps"', '"bounce"')]);
    expect(await inDefine("ease.a", 'method = "steps"')).toEqual([]);
    expect(await inDefine("synth.a", 'shape = "circle"')).toEqual(["severity 1 define synth.a : shape has an unsupported oscillator shape 'circle'."]);
    expect(await inDefine("synth.a", 'vibrato = { shape = "pinknoise" }')).toEqual([]);
  });

  test("a wrong word does not hide a number out of range in the same definition", async () => {
    expect(await inDefine("synth.a", 'shape = "circle"', "volume = 1.5")).toEqual([
      "severity 1 define synth.a : shape has an unsupported oscillator shape 'circle'.",
      outside("1.5", "volume", 0, 1),
    ]);
  });

  test("a font's words are not checked, since the schema does not list all that a browser takes", async () => {
    for (const weight of ["550", "100 900", "bolder", "lighter", "heavy", "1001"]) expect(await inDefine("font.a", `font_weight = "${weight}"`), weight).toEqual([]);
    for (const style of ["oblique 10deg", "slanted"]) expect(await inDefine("font.a", `font_style = "${style}"`), style).toEqual([]);
  });

  test("a value the compile cannot read as a number has none", async () => {
    expect(await reports(lines("store loud = 5") + define("synth.a", "volume = loud") + SCENE)).toEqual([]);
  });
});

describe("the warning follows the edits of a script (I-4229)", { timeout: LIMIT }, () => {
  test("of the value, of the lines above it and of the mode", () => {
    const start = STRICT + define("synth.a", "volume = 1.5") + SCENE;
    const compiler = compilerOf({ [MAIN]: start });
    const found = (compiled: SparkdownCompiler) =>
      (compiled.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? []).filter(({ code }) => code === "out-of-range").map((diagnostic) => ({ range: diagnostic.range, message: reportText(diagnostic) }));
    const after = (from: string, to: string) => {
      edit(compiler, MAIN, from, to);
      const living = found(compiler);
      expect(living).toEqual(found(compilerOf({ [MAIN]: textOf(compiler, MAIN) })));
      return living.map(({ range, message }) => `${range.start.line}:${range.start.character} ${String(message)}`);
    };
    const message = (value: string) => coded("out-of-range", { property: "volume", value: Number(value), value_min: 0, value_max: 1 });
    expect(found(compiler)).toHaveLength(1);
    expect(after("volume = 1.5", "volume = 0.5")).toEqual([]);
    expect(after("volume = 0.5", "volume = 7")).toEqual([`4:11 ${message("7")}`]);
    expect(after("define synth.a", 'define hero {\n  name = "Ann"\n}\ndefine synth.a')).toEqual([`7:11 ${message("7")}`]);
    expect(after("typecheck: strict", "typecheck: nocheck")).toEqual([]);
    expect(after("typecheck: nocheck", "typecheck: nonstrict")).toEqual([`7:11 ${message("7")}`]);
    expect(after("  A coin.", "  Two coins.")).toEqual([`7:11 ${message("7")}`]);
  });
});

describe("a number given to `new` is held to its range as in a define (I-4448)", { timeout: LIMIT }, () => {
  const scene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "  A coin.", "end");
  const made = (...body: string[]) => reports(scene(...body));

  test("one level down and nested, for a kind, a definition and a local that holds one, by default and in strict", async () => {
    const text =
      define("synth.beep", "volume = 0.5") +
      scene(
        "& local _a = new synth { volume = 1.5 }",
        "& local _b = new synth.beep({ vibrato = { rate = 55 }, volume = (-2) })",
        "& local kind = typewriter",
        "& local _c = new kind { letter_pause = 3 }",
      );
    const expected = [outside("1.5", "volume", 0, 1), outside("55", "rate", 0, 36), outside("-2", "volume", 0, 1), outside("3", "letter_pause", 0, 1)];
    expect(await reports(text)).toEqual(expected);
    expect(await reports(STRICT + text)).toEqual(expected);
    expect(await reports(lines("---", "typecheck: nocheck", "---") + text)).toEqual([]);
  });

  test("in a list, and only for the properties that have a range", async () => {
    expect(await made("& local _a = new synth { arpeggio = { steps = { { tone = 4 }, { tone = 20 } } } }")).toEqual([outside("20", "tone", 0, 16)]);
    expect(await made("& local _a = new graphic { width = 1200, shapes = { { fill_opacity = 2, stroke_weight = 80 } } }")).toEqual([outside("2", "fill_opacity", 0, 1)]);
    expect(await made("& local _a = new synth { volume = 1, phase = -1 }", '& local _b = new font { font_weight = "5000" }')).toEqual([]);
  });

  test("in a list item written with its number, as in a define", async () => {
    const expected = [outside("20", "tone", 0, 16)];
    expect(await inDefine("synth.a", "arpeggio = { steps = { [1] = { tone = 4 }, [2] = { tone = 20 } } }")).toEqual(expected);
    expect(await made("& local _a = new synth { arpeggio = { steps = { [1] = { tone = 4 }, [2] = { tone = 20 } } } }")).toEqual(expected);
  });

  test("in a function, a definition's function, an arm, a story line and a branch", async () => {
    const given = "new synth { volume = 1.5, vibrato = { rate = 55 } }";
    const expected = [outside("1.5", "volume", 0, 1), outside("55", "rate", 0, 36)];
    expect(await reports(lines("function _make()", `  return ${given}`, "end") + SCENE)).toEqual(expected);
    expect(await reports(define("hero", "forge = function()", `  return ${given}`, "end") + SCENE)).toEqual(expected);
    expect(await made("cycle", `  | & local _a = ${given}`, "    One.", "  | Two.", "end")).toEqual(expected);
    expect(await made(`Loud {(${given}).volume}.`)).toEqual(expected);
    expect(await made("-> later", "branch later", `  & local _a = ${given}`, "  Later.", "end")).toEqual(expected);
  });

  test("a local counts as the number it is declared with, and a store does not", async () => {
    expect(await made("& local loud = 5", "& local _a = new synth { volume = loud }")).toEqual([outside("loud", "volume", 0, 1, "5")]);
    expect(await made("& local loud = 5", "& loud = 0.5", "& local _a = new synth { volume = loud }")).toEqual([]);
    expect(await reports(lines("store loud = 5") + scene("& local _a = new synth { volume = loud }"))).toEqual([]);
  });

  test("not where the kind has an `init` or the table is not given to `new` itself", async () => {
    const init = lines("override typewriter {", "  declare init = function(self, _given) self.letter_pause = 0 end", "}");
    expect(await reports(init + scene("& local _a = new typewriter { letter_pause = 3 }"))).toEqual([]);
    expect(await made("& local _a = new synth(nil, { volume = 1.5 })")).toEqual([`{ volume = 1.5 }: ${coded("unused-new-argument", { kind: "synth" })}`]);
  });

  test("a value that has the type's warning has only that one", async () => {
    expect(await made('& local _a = new typewriter { letter_pause = "slow" }')).toEqual([wrong('"slow"', "number", "string")]);
  });

  test("it follows the edits of a script", () => {
    const compiler = compilerOf({ [MAIN]: scene("& local _a = new synth {", "  vibrato = { rate = 55 }", "}") });
    const found = (compiled: SparkdownCompiler) =>
      (compiled.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? []).filter(({ code }) => code === "out-of-range").map((diagnostic) => ({ range: diagnostic.range, message: reportText(diagnostic) }));
    const after = (from: string, to: string) => {
      edit(compiler, MAIN, from, to);
      const living = found(compiler);
      expect(living).toEqual(found(compilerOf({ [MAIN]: textOf(compiler, MAIN) })));
      return living.map(({ range, message }) => `${range.start.line}:${range.start.character} ${String(message)}`);
    };
    const message = coded("out-of-range", { property: "rate", value: 55, value_min: 0, value_max: 36 });
    expect(found(compiler)).toHaveLength(1);
    expect(after("scene start", 'define hero {\n  name = "Ann"\n}\nscene start')).toEqual([`5:23 ${message}`]);
    expect(after("  & local _a", "  Two coins.\n  & local _a")).toEqual([`6:23 ${message}`]);
    expect(after("rate = 55", "rate = 5")).toEqual([]);
    expect(after("rate = 5 ", "rate = 55 ")).toEqual([`6:23 ${message}`]);
  });
});
