import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { collectStylePictures } from "../../src/compiler/syntax";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";
import { treeScopes, vscodeScopes } from "../textmate-conformance/engineScopes";

const uri = "file:///project/main.sd";

const lines = (...rows: string[]) => [...rows, ""].join("\n");

const svg = (name: string, ...layers: string[]): File => ({
  uri: `file:///project/assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/local/assets/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg">${layers.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
});

const FACES = ["face.happy default", "face.sad"];

const FILES = [
  svg("ui_box", "shape.dialogue default", "shape.action", "header.on"),
  svg("mia", ...FACES),
  svg("mia@night", ...FACES),
  svg("paper", "sheet"),
];

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, ...FILES],
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

const reportsOf = (text: string, program = compile(text)) =>
  (program.diagnostics?.[uri] ?? []).map((diagnostic) => {
    const { start, end } = diagnostic.range;
    return { written: text.split("\n")[start.line]!.slice(start.character, end.character), message: reportText(diagnostic) };
  });

const BOXED = lines("replace layout textbox {", "  frame {", "    box { image }", "    slot { dialogue | action }", "  }", "}");

const SCENE = lines("scene start", "  Hello.", "end");

const boxStyle = (rest: string, action: string) =>
  lines("define style.box {", `  image = ${rest}`, `  (@showing(action)) { image = ${action} }`, "}");

const inLayout = (element: string) => lines("layout hud {", `  ${element}`, "}") + SCENE;

const inStyle = (property: string, value: string) => lines("define style.menu_card {", `  ${property} = ${value}`, "}") + SCENE;

const PICTURE_PROPS = ["image", "background_image", "bg_image", "backgroundImage", "bgImage"];

const BACKGROUND_WARNING = coded("options-on-background-image");

const lookNames = (program: ReturnType<typeof compile>) =>
  Object.keys(program.context?.["filteredimage"] ?? {}).filter((name) => name.includes(":"));

describe("a style's `image` takes a picture reference (I-4767)", () => {
  const text = BOXED + boxStyle("image.ui_box", "image.ui_box:shape.action") + SCENE;

  test("it compiles with no diagnostic and holds the picture", () => {
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(program.context?.["style"]?.["box"]).toMatchObject({
      image: { $type: "image", $name: "ui_box" },
      "@showing(action)": { image: { $type: "filteredimage", $name: "ui_box:shape.action" } },
    });
    expect(lookNames(program)).toEqual(["ui_box:shape.action"]);
  });

  test("its pictures and its conditions are listed as the quoted spelling's are", () => {
    const written = compile(text);
    const quoted = compile(BOXED + boxStyle('"ui_box"', '"ui_box:shape.action"') + SCENE);
    expect(collectStylePictures(written.context?.["style"])).toEqual({ box: ["ui_box", "ui_box:shape.action"] });
    expect(collectStylePictures(written.context?.["style"])).toEqual(collectStylePictures(quoted.context?.["style"]));
    expect(written.styleImages).toEqual({ box: { showing: ["action"], always: true } });
    expect(written.styleImages).toEqual(quoted.styleImages);
  });
});

describe("a background takes a picture without options (I-4767)", () => {
  test.each([
    ["a style's reference", inStyle("background_image", "image.mia@night:face.sad"), "mia@night:face.sad"],
    ["an inline reference", inLayout("panel #background_image=image.mia:sad"), "mia:sad"],
    ["a quoted name with a variant", inStyle("background_image", '"mia@night:face.sad"'), "mia@night:face.sad"],
  ])("%s with options gets the warning", (_, text, written) => {
    expect(reportsOf(text)).toEqual([{ written, message: BACKGROUND_WARNING }]);
  });

  test("a reference without options gets none", () => {
    for (const text of [inStyle("background_image", "image.mia@night"), inLayout("panel #background_image=image.mia@night")]) {
      expect(reportsOf(text), text).toEqual([]);
    }
  });
});

describe("an inline picture reference is coloured as a style's is (I-4767)", () => {
  test.each(["image.ui_box", "image.ui_box:shape.action", "image.mia@night:face.sad"])("`%s`", async (reference) => {
    const scopesOf = async (text: string) => {
      const [vscode, tree] = [await vscodeScopes(grammar, text), treeScopes(grammar, text)];
      expect(tree).toEqual(vscode);
      const at = text.indexOf(reference);
      return vscode.slice(at, at + reference.length).map((scopes) => scopes.split(" ").at(-1));
    };
    const styled = await scopesOf(lines("define style.box {", `  image = ${reference}`, "}"));
    expect(new Set(styled).size).toBeGreaterThan(1);
    for (const property of PICTURE_PROPS) {
      expect(await scopesOf(lines("layout hud {", `  badge #${property}=${reference} { image }`, "}")), property).toEqual(styled);
    }
  });
});

describe("an inline prop takes a picture reference (I-4767)", () => {
  test("`#image` holds the picture and declares its look", () => {
    const text = inLayout("badge #image=image.ui_box:shape.action { image }");
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(JSON.stringify(program.sparkle?.layouts?.["hud"])).toContain('{"$type":"filteredimage","$name":"ui_box:shape.action"}');
    expect(lookNames(program)).toEqual(["ui_box:shape.action"]);
    expect(program.styleImages).toEqual({ badge: {} });
  });

  test("an unknown picture and an unknown option are reported as a style's are", () => {
    for (const value of ["image.nobody:face.sad", "image.mia:face.angry"]) {
      const styled = reportsOf(BOXED + lines("define style.box {", `  image = ${value}`, "}") + SCENE);
      expect(styled, value).toHaveLength(1);
      expect(reportsOf(inLayout(`badge #image=${value} { image }`)), value).toEqual(styled);
    }
  });

  test.each([
    ["image.ui_box.shape.action", ".shape.action", coded("dot-before-picture-options")],
    ["image.ui_box:shape.action.extra", ".", coded("second-dot-in-picture-option", { option: "shape.action" })],
    ["image.ui_box:action.", ".", coded("unfinished-picture-option", { mark: "." })],
    ["image.ui_box::shape.action", ":", coded("unfinished-picture-option", { mark: ":" })],
    ["image.ui_box:shape.action-extra", "-extra", coded("unread-picture-text", { text: "-extra" })],
  ])("a mistyped `%s` is reported where it goes wrong, on a picture and on a background", (value, written, message) => {
    for (const property of PICTURE_PROPS) {
      const found = reportsOf(inLayout(`badge #${property}=${value} { image }`));
      expect(found.filter(({ message }) => message !== BACKGROUND_WARNING), property).toEqual([{ written, message }]);
    }
  });

  test("a `:` with no option after it is an error on the `:`", () => {
    for (const element of ["badge #image=image.ui_box:", "panel #background_image=image.paper:", "badge #image=image.ui_box:shape.action:"]) {
      expect(reportsOf(inLayout(element)).map(({ written }) => written), element).toEqual([":"]);
    }
  });

  test("a prop that takes no picture keeps its word as text", () => {
    const text = inLayout("badge #text_shadow=image.ui_box:shape.action");
    expect(JSON.stringify(compile(text).sparkle?.layouts?.["hud"])).toContain('"value":"image.ui_box:shape.action"');
  });

  test("a bound `#image` stays refused", () => {
    const text = inLayout("badge #image={image.mia:face.sad} { image }");
    expect(reportsOf(text).map(({ message }) => message)).toEqual([coded("bound-image-prop")]);
  });
});
