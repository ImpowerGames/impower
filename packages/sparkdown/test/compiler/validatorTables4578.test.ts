import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import assetCollisions from "../../src/compiler/diagnostics/assetCollisions.diagnostics";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import attributeDiagnostics from "../../src/attributes/resolveAttributes.diagnostics";
import visibilityDiagnostics from "../../src/attributes/visibility.diagnostics";
import { coded, reportText } from "../reportText";

const MAIN = "file:///proj/main.sd";
const OTHER = "file:///proj/other.sd";
const MIA = "file:///proj/mia.svg";

const FACE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200">
<g data-name="eyes.open default" id="open"><path d="M10,10 L20,10 Z"/><g data-name="look.left" id="left"/></g>
<g data-name="eyes.closed" id="closed"><path d="M10,12 L20,12 Z"/></g>
</svg>`;

const BLINK = `define morph.blink {
  blend = "cut"
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
`;

const SCENE = "scene start\n  Hi.\nend\n";

const script = (uri: string, text: string) => ({ uri, type: "script", name: uri.split("/").at(-1)!.replace(".sd", ""), ext: "sd", text, version: 1, languageId: "sparkdown" });

const compiled = (texts: Record<string, string>, assets: object[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [...Object.entries(texts).map(([uri, text]) => script(uri, text)), ...assets] } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const reportsOf = (text: string, assets?: object[]): SparkDiagnostic[] => compiled({ [MAIN]: text }, assets).diagnostics?.[MAIN] ?? [];

const leveled = (reports: readonly SparkDiagnostic[]) => reports.map((d) => [d.severity, reportText(d)]);

const mia = { uri: MIA, type: "image", name: "mia", ext: "svg", data: FACE };

describe("the picture checks report each text at the severity its entry declares (I-4578)", () => {
  test("a look option that a morph hides is a warning", () => {
    expect(leveled(reportsOf(`${BLINK}scene start\n  [[mia:eyes.closed]]\nend\n`, [mia]))).toEqual([
      [DiagnosticSeverity.Warning, coded("hidden-look-option", { morph: "blink", group: "eyes", rest: "open", choice: "closed" })],
    ]);
  });

  test("a chain of filtered images that never ends is an error", () => {
    expect(leveled(reportsOf(`define filteredimage.a {\n  image = filteredimage.a\n}\n${SCENE}`))).toEqual([
      [DiagnosticSeverity.Error, coded("circular-filteredimage-chain", { chain: "`a` → `a`" })],
    ]);
  });

  test("an attribute a picture lacks is a warning whose note stands at the picture's file", () => {
    const [unknown] = reportsOf("scene start\n  [[mia:hat]]\nend\n", [mia]);
    expect(leveled([unknown!])).toEqual([[DiagnosticSeverity.Warning, coded("unknown-attribute", { attribute: "hat" })]]);
    expect(unknown!.relatedInformation).toEqual([
      { location: { uri: MIA, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }, message: attributeDiagnostics["unknown-attribute"].note },
    ]);
  });

  test("a look under closed eyes names the layers of the artwork in its note", () => {
    const found = reportsOf("scene start\n  [[mia:eyes.closed:look.left]]\nend\n", [mia]).filter(({ code }) => code === "look-with-closed-eyes");
    for (const { severity, relatedInformation, data } of found) {
      expect(severity).toBe(DiagnosticSeverity.Warning);
      expect(relatedInformation!.map(({ message }) => message)).toEqual([visibilityDiagnostics["look-with-closed-eyes"].note.replace("{{path}}", data.values.path)]);
    }
  });
});

describe("a second definition is reported by the code of its severity (I-4578)", () => {
  const twice = (body: string) => leveled(reportsOf(`${body}${body}store seen = 1\n${SCENE}`));

  test("two styles that merge are a warning", () => {
    expect(twice("define style.gadget {\n  opacity = 1\n}\n")).toEqual([
      [DiagnosticSeverity.Warning, coded("merged-redefinition", { definition: "style `gadget`", form: "override style.gadget { … }", line: 1 })],
    ]);
  });

  test("two styles that read the script are an error", () => {
    expect(twice("define style.gadget {\n  opacity = seen\n}\n")).toEqual([
      [DiagnosticSeverity.Error, coded("redefinition", { definition: "style `gadget`", form: "override style.gadget { … }", line: 1 })],
    ]);
  });
});

test("a path that names nothing has one code where the program can be made and another where it can not (I-4578)", () => {
  const SHOP = 'layout shop { text "x" }\n';
  const pathsIn = (text: string) => reportsOf(text).filter(({ code }) => /^(?:unresolved|refused)-path/.test(String(code)));
  expect(leveled(pathsIn(`${SHOP}function _f()\n  return layout.shop\nend\n${SCENE}`))).toEqual([[DiagnosticSeverity.Warning, coded("unresolved-path", { path: "layout.shop" })]]);
  const WARES = "define ware { box = { deep = 3 } }\ndefine ware.lamp { box = { 1 } }\n";
  expect(leveled(pathsIn(`${WARES}define tool { declare c = ware.lamp.box.deep }\n${SCENE}`))).toEqual([[DiagnosticSeverity.Error, coded("refused-path", { path: "ware.lamp.box.deep" })]]);
});

test("a name that two files share notes the other file, worded for the place it is reported at (I-4578)", () => {
  const uris = ["file:///proj/a/beach.png", "file:///proj/b/beach.png"];
  const assets = uris.map((uri) => ({ uri, type: "image", name: "beach", ext: "png", src: uri }));
  const notes = (text: string, uri: string) =>
    (compiled({ [MAIN]: text }, assets).diagnostics?.[uri] ?? [])
      .filter(({ code }) => typeof code === "string" && Object.hasOwn(assetCollisions, code))
      .map(({ code, relatedInformation }) => [code, relatedInformation!.map(({ location, message }) => [location.uri, message])]);
  const noteOf = (code: keyof typeof assetCollisions) => assetCollisions[code].note.replace("{{name}}", "beach");
  expect(notes("scene start\n  [[show backdrop beach]]\nend\n", MAIN)).toEqual([["asset-collision", uris.map((uri) => [uri, noteOf("asset-collision")])]]);
  expect(notes(SCENE, uris[0]!)).toEqual([["asset-collision-in-file", [[uris[1], noteOf("asset-collision-in-file")]]]]);
});

test("a definition that another file wrote first names the file and the line as values (I-4578)", () => {
  const program = compiled({ [MAIN]: `define animation.sway {\n}\n${SCENE}`, [OTHER]: "\ndefine animation.sway {\n}\n" });
  expect(leveled(program.diagnostics?.[OTHER] ?? [])).toEqual([
    [DiagnosticSeverity.Error, coded("redefinition-of-other-file", { definition: "animation `sway`", form: "override animation.sway { … }", line: 1, path: "main.sd" })],
  ]);
});

describe("a write to a built-in kind of line that no layout holds names the `content` to write (I-4578)", () => {
  const LAYOUTS = ["main", "textbox", "dialogue", "action", "title", "heading", "transitional", "exchange", "chat", "textstream"];
  const WITHOUT_LINES = LAYOUTS.map((name) => `replace layout ${name} {\n  box { text }\n}\n`).join("");
  const wrote = (element: string, line: string) => leveled(reportsOf(`${WITHOUT_LINES}layout hud {\n  ${element}\n}\nscene start\n  ${line}\nend\n`));

  test.each(["dialogue", "action", "title", "heading", "transitional"])("`%s`", (target) => {
    const element = `text.${target}`;
    const clash = [DiagnosticSeverity.Error, coded("class-name-of-builtin", { kind_taken: "layout", name: target })];
    expect(wrote("clock { text }", `(write ${target} Hi.)`)).toEqual([[DiagnosticSeverity.Warning, coded("kind-as-write-target", { target })]]);
    expect(wrote(element, `(write ${target} Hi.)`)).toEqual([[DiagnosticSeverity.Warning, coded("kind-class-as-write-target", { target, element })], clash]);
    expect(wrote(element, `@${target}: Hi.`)).toEqual([[DiagnosticSeverity.Warning, coded("kind-class-as-line-target", { target, element })], clash]);
  });

  test("another name keeps the element to name after it", () => {
    expect(wrote("clock { text }", "(write gauge Hi.)")).toEqual([[DiagnosticSeverity.Warning, coded("unknown-write-target", { target: "gauge" })]]);
    expect(wrote("text.gauge", "@gauge: Hi.")).toEqual([[DiagnosticSeverity.Warning, coded("class-as-line-target", { target: "gauge", element: "text.gauge" })]]);
  });
});
