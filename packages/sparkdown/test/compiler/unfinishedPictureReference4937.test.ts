import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const uri = "file:///project/main.sd";
const lines = (...rows: string[]) => [...rows, ""].join("\n");

const FILES: File[] = ["mia", "mia@night"].map((name) => ({
  uri: `file:///project/assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default"/><g data-name="face.sad"/></svg>`,
}));

const compilerOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, ...FILES] });
  return compiler;
};

const compile = (text: string) => compilerOf(text).compile({ textDocument: { uri } }).program;

const errorsOf = (text: string, program = compile(text)) =>
  (program.diagnostics?.[uri] ?? [])
    .filter(({ severity }) => severity === 1)
    .map((diagnostic) => {
      const { start, end } = diagnostic.range;
      const rows = text.split("\n");
      const written = start.line === end.line ? rows[start.line]!.slice(start.character, end.character) : "(more than a line)";
      return `${start.line}:${start.character} ${written} ${reportText(diagnostic)}`;
    });

const SCENE = lines("scene start", "  MIA: Hello.", "end");

const define = (...body: string[]) => lines("define character.MIA {", ...body.map((row) => `  ${row}`), "}") + SCENE;

const UNFINISHED = coded("unfinished-picture-option", { mark: ":" });
const PLAIN = { $type: "image", $name: "mia" };

const mia = (text: string) => compile(text).context?.["character"]?.["MIA"];

describe("a picture reference with nothing after its colon (I-4937)", () => {
  test.each([
    ["image.mia:", 'name = "Mia"'],
    ["image.mia: -- next", 'name = "Mia"'],
    ["image.mia :", 'name = "Mia"'],
    ["image.mia:", 'name="Mia"'],
    ["image.mia:", 'name: string = "Mia"'],
    ["image.mia:", 'name --[[ hers ]] = "Mia"'],
    ["image.mia:", 'store name = "Mia"'],
    ["image.mia:", '["name"] = "Mia"'],
    ["image.mia:", '--[[ hers ]] ["name"] = "Mia"'],
    ["image.mia:", '--[[ hers ]] --[=[ too ]=] ["name"] = "Mia"'],
    ["image.mia:", '--[[ hers ]] name = "Mia"'],
    ["image.mia:", '--[[ hers ]] name: string = "Mia"'],
    ["image.mia:", '--[[ hers ]] ["name"]: string = "Mia"'],
    ["image.mia:", '--[[ hers ]] store name = "Mia"'],
    ["image.mia:", '--[[ hers ]] name --[[ too ]] = "Mia"'],
    ["image.mia:", 'store ["name"] = "Mia"'],
    ["image.mia:", '--[[ hers ]] store ["name"] = "Mia"'],
    ["image.mia:", '--[[ hers ]] read name = "Mia"'],
    ["image.mia:", '--[[ hers ]] write name = "Mia"'],
    ["image.mia: --[[ next ]]", '["name"] = "Mia"'],
    ["image.mia:,", 'name = "Mia"'],
  ])("%s above %s is one error on the colon, and both fields are kept", (avatar, field) => {
    const text = define(`avatar = ${avatar}`, field);
    expect(errorsOf(text)).toEqual([`1:${`  avatar = ${avatar}`.indexOf(":")} : ${UNFINISHED}`]);
    expect(mia(text)).toMatchObject({ name: "Mia", avatar: PLAIN });
  });

  test("the fields above it and past a comment or an empty line are kept", () => {
    const text = define('name = "Mia"', "avatar = image.mia:", "", "-- the colour of her name", 'color = "red"');
    expect(errorsOf(text)).toEqual([`2:20 : ${UNFINISHED}`]);
    expect(mia(text)).toMatchObject({ name: "Mia", avatar: PLAIN, color: "red" });
  });

  test("inside a table, the fields beside it and below it are kept", () => {
    for (const text of [
      define("looks = { a = image.mia:, b = 2 }", 'name = "Mia"'),
      define("looks = {", "  a = image.mia:,", "  b = 2,", "}", 'name = "Mia"'),
    ]) {
      expect(errorsOf(text).map((error) => error.replace(/^\S+ /, "")), text).toEqual([`: ${UNFINISHED}`]);
      expect(mia(text), text).toMatchObject({ name: "Mia", looks: { a: PLAIN, b: 2 } });
    }
  });

  test("in code, the statement below is kept", () => {
    const text = lines("function _pick()", "  local pic = image.mia:", "  local other = 1", "  return pic, other", "end") + SCENE;
    expect(errorsOf(text)).toEqual([`1:23 : ${UNFINISHED}`]);
  });

  test("in code, the statement below is kept when the picture is the last or the first of several values", () => {
    for (const values of ["1, image.mia:", "image.mia:, 1", "image.mia, image.mia:"]) {
      const text = lines("function _pick()", "  local a, b, other", `  a, b = ${values}`, "  other = 1", "  return a, b, other", "end") + SCENE;
      expect(errorsOf(text), values).toEqual([`2:${`  a, b = ${values}`.indexOf(":")} : ${UNFINISHED}`]);
    }
  });

  test.each([
    ["const other = 1"],
    ["type Other = number"],
    ["other = 1"],
    ["--[[ next ]] other = 1"],
    ["--[[ next ]] if other then", "  other()", "end"],
    ["if other then", "  other()", "end"],
    ["while other do", "  other()", "end"],
    ["for _ = 1, 2 do", "  other()", "end"],
  ])("in code, the statement below that begins with %s is read as one", (...statement) => {
    const body = ["local _pic = image.mia:", ...statement];
    const text = lines("function _pick(other)", ...body.map((row) => `  ${row}`), "end") + SCENE;
    expect(errorsOf(text)).toEqual([`1:24 : ${UNFINISHED}`]);
  });

  test.each([
    ["flag:", "const name = 1", "name"],
    ["flag:", "store name = 1", "name"],
    ["flag:", "type T = number", "T"],
    ["flag:", "--[[ next ]] const name = 1", "name"],
    ["local _x = flag:", "const name = 1", "name"],
    ["_x = flag.a:", "type T = number", "T"],
    ["_x = image.mia.a:", "const name = 1", "name"],
  ])("in code, a colon left after any other value, as in %s above %s, keeps Luau's error", (written, below, got) => {
    const text = lines("function _pick(flag)", `  ${written}`, `  ${below}`, "end") + SCENE;
    expect(errorsOf(text).join("\n")).toContain(`Expected '(', '{' or <string> when parsing function call, got '${got}'`);
  });

  test.each([
    [["name()"]],
    [['name "x"']],
    [["--[[ hers ]] name()"]],
    [["-- hers", "--[[ hers ]] name { 1 }"]],
    [["--[[ hers", "]] name()"]],
  ])("a call whose method is named below it, as in %j, is still that call", (call) => {
    const body = ["local pic = image.mia:", ...call, "return pic"];
    expect(errorsOf(lines("function _pick()", ...body.map((row) => `  ${row}`), "end") + SCENE)).toEqual([]);
    expect(errorsOf(define('name = "Mia"', "function look()", ...body.map((row) => `  ${row}`), "end"))).toEqual([]);
  });

  test("an edit through it leaves what a new compile of the same text gives", () => {
    const steps = ["image.mia", "image.mia:", "image.mia:f", "image.mia:face.", "image.mia:", "mia:", "mia", "mia:2", "mia:2.sad", "mia:do", "mia:face.sad", 'mia:sad "x"', "mia:sad", "image.mia::face.sad", "image.mia:"];
    const textOf = (step: string) => define(`avatar = ${step}`, 'name = "Mia"');
    const compiler = compilerOf(textOf(steps[0]!));
    compiler.compile({ textDocument: { uri } });
    steps.slice(1).forEach((step, index) => {
      const at = "  avatar = ".length;
      compiler.updateDocument({
        textDocument: { uri, version: index + 2 },
        contentChanges: [{ range: { start: { line: 1, character: at }, end: { line: 1, character: at + steps[index]!.length } }, text: step }],
      });
      const { program } = compiler.compile({ textDocument: { uri } });
      const text = textOf(step);
      const fresh = compile(text);
      expect(errorsOf(text, program), step).toEqual(errorsOf(text, fresh));
      expect(program.context?.["character"], step).toEqual(fresh.context?.["character"]);
    });
  });

  test("a line typed below that calls the word makes it a method call, and taking it away brings the report back", () => {
    const report = [`1:11 mia:sad ${coded("picture-without-kind", { reference: "mia:sad" })}`];
    const text = define("avatar = mia:sad", "", 'name = "Mia"');
    const called = define("avatar = mia:sad", '"x"', 'name = "Mia"');
    const compiler = compilerOf(text);
    const at = { line: 2, character: 2 };
    expect(errorsOf(text, compiler.compile({ textDocument: { uri } }).program)).toEqual(report);
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range: { start: at, end: at }, text: '"x"' }] });
    const edited = errorsOf(called, compiler.compile({ textDocument: { uri } }).program);
    expect(edited).toEqual(errorsOf(called));
    expect(edited).not.toContain(report[0]);
    compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [{ range: { start: at, end: { line: 2, character: 5 } }, text: "" }] });
    expect(errorsOf(text, compiler.compile({ textDocument: { uri } }).program)).toEqual(report);
  });
});

describe("a picture reference written without image. (I-4937)", () => {
  test.each(["mia:sad", "mia:face.sad", "mia@night:face.sad", "mia:face.sad:arms.phone_left", "mia:zoom.2", "mia:tongue.in", "mia:in", "mia:zoom.2:tongue.in", "mia:2", "mia:2.sad", "mia:do", "mia:then", "mia:end", "mia:sad:2", "mia:2:sad", "mia:face.do", "mia@night:2"])(
    "%s is one error that gives the reference to write, and keeps the field below",
    (reference) => {
      const text = define(`avatar = ${reference}`, 'name = "Mia"');
      expect(errorsOf(text)).toEqual([`1:11 ${reference} ${coded("picture-without-kind", { reference })}`]);
      expect(mia(text)).toMatchObject({ name: "Mia", avatar: "" });
    },
  );

  test("above a field whose name is in brackets, it is the same one error", () => {
    const text = define("avatar = mia:sad", '["name"] = "Mia"');
    expect(errorsOf(text)).toEqual([`1:11 mia:sad ${coded("picture-without-kind", { reference: "mia:sad" })}`]);
    expect(mia(text)).toMatchObject({ name: "Mia", avatar: "" });
  });

  test.each(['"x"', "(1)", "{ 1 }", "[[x]]", "[=[x]=]"])("above %s, which calls it, it is a method call", (argument) => {
    expect(errorsOf(define("avatar = mia:sad", argument)).join()).not.toContain("picture-without-kind");
  });

  test("inside a table, each is reported", () => {
    const text = define("looks = { a = mia:face.sad, mia:sad, mia:2 }", 'name = "Mia"');
    expect(errorsOf(text)).toEqual([
      `1:16 mia:face.sad ${coded("picture-without-kind", { reference: "mia:face.sad" })}`,
      `1:30 mia:sad ${coded("picture-without-kind", { reference: "mia:sad" })}`,
      `1:39 mia:2 ${coded("picture-without-kind", { reference: "mia:2" })}`,
    ]);
    expect(mia(text)).toMatchObject({ name: "Mia" });
  });

  test("in a function of the definition, a method call that is not finished keeps Luau's report", () => {
    const text = define('name = "Mia"', "function look()", "  return mia:face.sad", "end");
    expect(errorsOf(text).join("\n")).not.toContain("picture-without-kind");
    expect(errorsOf(text)).not.toEqual([]);
  });
});
