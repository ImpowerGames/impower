import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const uri = "file:///project/main.sd";
const lines = (...rows: string[]) => [...rows, ""].join("\n");

const LAYERS = ["face.happy default", "face.sad", "arms.down default", "arms.phone_left", "zoom.1 default", "zoom.2", "tongue.out default", "tongue.in"];

const svg = (name: string): File => ({
  uri: `file:///project/assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/local/assets/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg">${LAYERS.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
});

const FILES = [svg("mia"), svg("mia@night")];

const compilerOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, ...FILES],
  });
  return compiler;
};

const compile = (text: string) => compilerOf(text).compile({ textDocument: { uri } }).program;

const reportsOf = (text: string, program = compile(text)) =>
  (program.diagnostics?.[uri] ?? []).map((diagnostic) => {
    const { range: { start, end }, severity } = diagnostic;
    const written = text.split("\n")[start.line]!.slice(start.character, end.character);
    return { written, message: reportText(diagnostic), severity };
  });

const avatar = (value: string, name = "MIA") => lines(`define character.${name} {`, `  avatar = ${value}`, "}");

const looksOf = (program: ReturnType<typeof compile>) => Object.keys(program.context?.["filteredimage"] ?? {}).filter((name) => name.includes(":"));

const SCENE = lines("scene start", "  MIA: Hello.", "end");

describe("a picture is written with its options in a definition (I-4766)", () => {
  test("the property holds the look, and the look is declared once however many definitions write it", () => {
    const text = avatar("image.mia@night:face.sad") + avatar("image.mia@night:face.sad", "SAM") + SCENE;
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    const look = { $type: "filteredimage", $name: "mia@night:face.sad" };
    expect(program.context?.["character"]?.["MIA"]?.avatar).toEqual(look);
    expect(program.context?.["character"]?.["SAM"]?.avatar).toEqual(look);
    expect(looksOf(program)).toEqual(["mia@night:face.sad"]);
    expect(program.context?.["filteredimage"]?.["mia@night:face.sad"]).toMatchObject({
      ...look,
      image: { $name: "mia@night" },
      attributes: ["face.sad"],
    });
  });

  test("several options follow each other, and a word may start with a digit or be a keyword", () => {
    for (const written of ["mia:sad", "mia@night:face.sad:arms.phone_left", "mia:zoom.2:tongue.in"]) {
      const text = avatar(`image.${written}`) + SCENE;
      const program = compile(text);
      expect(reportsOf(text, program), written).toEqual([]);
      expect(program.context?.["character"]?.["MIA"]?.avatar, written).toEqual({ $type: "filteredimage", $name: written });
      expect(program.context?.["filteredimage"]?.[written]?.attributes, written).toEqual(written.split(":").slice(1));
    }
  });

  test("the look is the one a script line shows", () => {
    const written = "mia@night:face.sad:arms.phone_left";
    const inDefinition = compile(avatar(`image.${written}`) + SCENE);
    const inScript = compile(lines("scene start", `  [[${written}]]`, "end"));
    expect(inDefinition.context?.["filteredimage"]?.[written]).toEqual(inScript.context?.["filteredimage"]?.[written]);
  });

  test("it is a value inside a table and after an operator", () => {
    const text = lines("scene start", "  & local shown = { image.mia:sad, cover = image.mia:happy }", "  & local picked = shown and image.mia:face.sad", "  Hello {picked}.", "end");
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(looksOf(program).sort()).toEqual(["mia:face.sad", "mia:happy", "mia:sad"]);
  });
});

describe("a picture reference is checked as its parts are (I-4766)", () => {
  test("a picture the project does not have is reported at its name", () => {
    expect(reportsOf(avatar("image.nosuch:sad") + SCENE)).toEqual([
      { written: "nosuch", message: coded("unresolved-name", { type: "image", name: "nosuch" }), severity: 2 },
    ]);
  });

  test("an option the picture does not have gets the warning a script line gets", () => {
    const inScript = reportsOf(lines("scene start", "  [[mia:nosuch]]", "end"));
    expect(inScript).toHaveLength(1);
    expect(inScript[0]!.message).toContain("nosuch");
    expect(reportsOf(avatar("image.mia:nosuch") + SCENE)).toEqual(inScript);
  });

  test("a reference written slightly wrong is an error on its value, and holds no look", () => {
    const plain = { $type: "image", $name: "mia" };
    for (const [written, errors, held] of [
      ["image.mia: sad", ["Expected function call arguments after '('"], ""],
      ["image.mia.sad", [coded("refused-path", { path: "image.mia.sad" })], ""],
      ['image.mia:face.sad.happy "x"', ["Expected '(', '{' or <string> when parsing function call, got '.'"], ""],
      ["images.mia:sad", ["Expected function call arguments after '('"], ""],
      ["mia:face.sad", ["Expected '(', '{' or <string> when parsing function call, got '.'"], ""],
      ["image.:face.sad", ["Expected '(', '{' or <string> when parsing function call, got '.'", "Expected identifier, got ':'"], ""],
      ["image.mia :face.sad", ["Expected '(', '{' or <string> when parsing function call, got '.'"], ""],
      ["image.mia:.sad", ["Expected identifier when parsing method name, got '.'", "Expected '(', '{' or <string> when parsing function call, got '.'"], ""],
      ["image.mia face.sad", ["Incomplete statement: expected assignment or a function call"], plain],
    ] as const) {
      const text = avatar(written) + SCENE;
      const program = compile(text);
      const reports = reportsOf(text, program).filter(({ severity }) => severity === 1);
      expect(reports.map(({ message }) => message), written).toEqual(errors);
      expect(reports.every((report) => report.written && written.includes(report.written)), written).toBe(true);
      expect(program.context?.["character"]?.["MIA"]?.avatar, written).toEqual(held);
      expect(looksOf(program), written).toEqual([]);
    }
  });

  test("a hyphen after an option subtracts from the look before it, as it does after any value", () => {
    const text = avatar("image.mia:face.sad:arms.phone-left") + SCENE;
    const program = compile(text);
    expect(reportsOf(text, program).map(({ written, severity }) => [written, severity])).toEqual([
      ["image.mia:face.sad:arms.phone-left", 1],
      ["left", 2],
      ["mia:face.sad:arms.phone", 2],
    ]);
    expect(program.context?.["character"]?.["MIA"]?.avatar).toBe("");
    expect(looksOf(program)).toEqual(["mia:face.sad:arms.phone"]);
  });

  test("a reference with no option after its colon is an error, and holds no picture", () => {
    const text = avatar("image.mia:") + SCENE;
    const program = compile(text);
    expect(reportsOf(text, program).filter(({ severity }) => severity === 1).map(({ message }) => message)).toEqual([
      "Expected identifier when parsing method name, got '}'",
      "Expected '(', '{' or <string> when parsing function call, got '}'",
    ]);
    expect(program.context?.["character"]?.["MIA"]?.avatar).toBe("");
    expect(looksOf(program)).toEqual([]);
  });

  test("a mark left after the last option is one error, and keeps the options before it and the field below", () => {
    for (const [written, mark, look] of [
      ["image.mia:sad:", ":", "mia:sad"],
      ["image.mia:sad.", ".", "mia:sad"],
      ["image.mia:face.sad:zoom.", ".", "mia:face.sad:zoom"],
      ["image.mia@night:face.sad: -- next", ":", "mia@night:face.sad"],
    ] as const) {
      const text = lines("define character.MIA {", `  avatar = ${written}`, '  name = "Mia"', "}") + SCENE;
      const program = compile(text);
      const errors = (program.diagnostics?.[uri] ?? []).filter(({ severity }) => severity === 1);
      expect(errors.map(reportText), written).toEqual([coded("unfinished-picture-option", { mark })]);
      const at = "  avatar = ".length + written.indexOf(look) + look.length;
      expect(errors[0]!.range, written).toEqual({ start: { line: 1, character: at }, end: { line: 1, character: at + 1 } });
      expect(program.context?.["character"]?.["MIA"], written).toMatchObject({ name: "Mia", avatar: { $type: "filteredimage", $name: look } });
      expect(looksOf(program), written).toEqual([look]);
    }
  });

  test("a second dot in an option is one error on the dot, and keeps the options before it and the field below", () => {
    for (const [reference, extra] of [
      ["image.mia:face.sad", "."],
      ["image.mia:sad:face.sad", "."],
      ["image.mia:face.sad", ".happy"],
      ["image.mia:sad:face.sad", ".happy"],
      ["image.mia:face.sad", ".zoom.2"],
      ["image.mia:face.sad", ".happy:zoom.2"],
      ["image.mia:face.sad", ".happy:"],
    ] as const) {
      const written = `${reference}${extra}`;
      const text = lines("define character.MIA {", `  avatar = ${written}`, '  name = "Mia"', "}") + SCENE;
      const program = compile(text);
      const errors = (program.diagnostics?.[uri] ?? []).filter(({ severity }) => severity === 1);
      expect(errors.map(reportText), written).toEqual([coded("second-dot-in-picture-option", { option: "face.sad" })]);
      const at = `  avatar = ${reference}`.length;
      expect(errors[0]!.range, written).toEqual({ start: { line: 1, character: at }, end: { line: 1, character: at + 1 } });
      const look = reference.slice("image.".length);
      expect(program.context?.["character"]?.["MIA"], written).toMatchObject({ name: "Mia", avatar: { $type: "filteredimage", $name: look } });
      expect(looksOf(program), written).toEqual([look]);
    }
  });

  test("a mark left after the last option takes nothing of the statement below, or of the table around it", () => {
    for (const text of [
      lines("scene start", "  & local pic = image.mia:sad:", "  & local other = 1", "  Hello {pic} {other}.", "end"),
      lines("scene start", "  & local pics = { a = image.mia:sad:, b = image.mia:sad. }", "  Hello {pics}.", "end"),
      lines("function _pick()", "  local pic = image.mia:sad:", "  local other = 1", "  return pic, other", "end", "scene start", "  Hello.", "end"),
    ]) {
      const program = compile(text);
      const codes = (program.diagnostics?.[uri] ?? []).map(({ code }) => code);
      expect(new Set(codes), text).toEqual(new Set(["unfinished-picture-option"]));
      expect(looksOf(program), text).toEqual(["mia:sad"]);
    }
  });

  test("an edit of an option leaves what a new compile of the same text gives", () => {
    const steps = ["image.mia:sad", "image.mia:sadd", "image.mia:sad:", "image.mia:sad:zoom.", "image.mia:face.sad", "image.mia", "image.mia:happy"];
    const text = avatar(steps[0]!) + SCENE;
    const compiler = compilerOf(text);
    compiler.compile({ textDocument: { uri } });
    let current = text;
    steps.slice(1).forEach((step, index) => {
      const at = "  avatar = ".length;
      const next = avatar(step) + SCENE;
      compiler.updateDocument({
        textDocument: { uri, version: index + 2 },
        contentChanges: [{ range: { start: { line: 1, character: at }, end: { line: 1, character: current.split("\n")[1]!.length } }, text: step }],
      });
      current = next;
      const edited = compiler.compile({ textDocument: { uri } }).program;
      const fresh = compile(next);
      expect(reportsOf(next, edited), step).toEqual(reportsOf(next, fresh));
      expect(edited.context?.["character"]?.["MIA"], step).toEqual(fresh.context?.["character"]?.["MIA"]);
      expect(looksOf(edited), step).toEqual(looksOf(fresh));
    });
  });
});

describe("Luau keeps the forms it already reads (I-4766)", () => {
  test("a colon with call arguments on its line stays a method call", () => {
    const textOf = (call: string) => lines("function pick()", `  return ${call}`, "end") + SCENE;
    for (const call of ['image.mia:sad("x")', 'image.mia:sad "x"', "image.mia:sad { }", 'image.mia:sad --[[ c ]] ("x")']) {
      const program = compile(textOf(call));
      expect(looksOf(program), call).toEqual([]);
      expect(reportsOf(textOf(call), program).filter(({ severity }) => severity === 1), call).toEqual([]);
    }
  });

  test("a local named `image` is not what a picture with options reads", () => {
    const reported = (value: string) =>
      reportsOf(lines("function pick()", "  local image = 1", `  return ${value}`, "end") + lines("scene start", "  Hello {pick()}.", "end")).map(({ written }) => written);
    expect(reported("image.mia:sad")).toEqual(["image"]);
    expect(reported("image")).toEqual([]);
  });

  test("a local named `image` stays unused where a definition in its function, or a method there, writes a picture", () => {
    const reported = (...rows: string[]) =>
      reportsOf(lines("function pick()", "  local image = 1", "  define character.MIA {", ...rows, "  }", "end") + SCENE).filter(({ written }) => written === "image").map(({ message }) => message);
    const unused = [expect.stringContaining("'image'")];
    expect(reported("    avatar = image.mia:sad")).toEqual(unused);
    expect(reported("    function look()", "      return image.mia:sad", "    end")).toEqual(unused);
    expect(reported("    portraits = { image.mia:sad }")).toEqual(unused);
    expect(reported("    level = image")).toEqual([]);
  });

  test("a variable named as the picture is no more read by a picture with options than by the plain picture", () => {
    const reported = (value: string) =>
      reportsOf(lines("function pick()", "  mia = 1", "  local size = mia + 1", `  return size, ${value}`, "end") + lines("scene start", "  Hello {pick()}.", "end"));
    expect(reported("image.mia")).toEqual([{ written: "mia", message: expect.stringContaining("'mia'"), severity: 2 }]);
    expect(reported("image.mia:sad")).toEqual(reported("image.mia"));
  });

  test("two colons stay a type cast of the plain picture", () => {
    const program = compile(avatar("image.mia::face.sad") + SCENE);
    expect(looksOf(program)).toEqual([]);
    expect(program.context?.["character"]?.["MIA"]?.avatar).toEqual({ $type: "image", $name: "mia" });
  });

  test("a cast and a joined string after an option are read as after any value", () => {
    const text = lines("scene start", "  & local cast = image.mia:sad::any", '  & local joined = image.mia:sad.."x"', "  Hello {cast} {joined}.", "end");
    expect(reportsOf(text)).toEqual([]);
  });

  test("a reference that is not finished takes no text of the next line", () => {
    for (const unfinished of ["image.mia:", "image.mia:face.", "image.mia:sad:"]) {
      for (const next of ["scene later", "branch later"]) {
        const text = lines("scene start", `  & pic = ${unfinished}`, "end", next, "  Hello.", "end");
        const program = compile(text);
        expect(looksOf(program).every((name) => !/scene|branch|later/.test(name)), text).toBe(true);
      }
    }
  });
});

describe("a picture with options is read where a statement or an alternator's arm begins (I-4766)", () => {
  const inFunction = (...rows: string[]) => lines("function pick(x)", ...rows.map((row) => `  ${row}`), "end") + lines("scene start", "  Hello {tostring(pick(1))}.", "end");
  const errorsOf = (text: string) => reportsOf(text).filter(({ severity }) => severity === 1);
  const asPlain = (text: string) => JSON.parse(JSON.stringify(errorsOf(text)).replaceAll("image.mia:face.sad", "image.mia"));

  test.each<[string, (picture: string) => string]>([
    ["alone in a function", (picture) => inFunction(picture, "return x")],
    ["after an unfinished local", (picture) => inFunction(`local r = x ${picture}`, "return r")],
    ["alone in a scene", (picture) => lines("scene start", `  & ${picture}`, "  Hello.", "end")],
  ])("%s, it is the incomplete statement the plain picture is", (_place, text) => {
    const found = errorsOf(text("image.mia:face.sad"));
    expect(found.map(({ written }) => written)).toEqual(["image.mia:face.sad"]);
    expect(asPlain(text("image.mia:face.sad"))).toEqual(errorsOf(text("image.mia")));
  });

  test("it is no place to assign to", () => {
    for (const target of ["image.mia:face.sad = x", "image.mia:face.sad += x", "x, image.mia:face.sad = 1, 2"]) {
      expect(errorsOf(inFunction(target, "return x")).map(({ written }) => written), target).toEqual(["image.mia:face.sad"]);
    }
  });

  test.each([
    "return queue | image.mia:face.sad | image.mia end",
    "return queue |image.mia:face.sad|image.mia:face.sad end",
    "return match x | 1 => image.mia:face.sad | 2 => image.mia end",
    "return match image.mia:face.sad | 1 => 5 | 2 => 6 end",
    "return queue | shuffle | image.mia:face.sad | 1 end | 2 end",
  ])("`%s` holds the look", (row) => {
    const text = inFunction(row);
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(looksOf(program)).toEqual(["mia:face.sad"]);
  });
});
