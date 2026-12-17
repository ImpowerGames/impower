import { describe, expect, test, vi } from "vitest";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type CompletionItem } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { getHover } from "../../src/utils/providers/getHover";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z"/></g>
</svg>`;

const URI = "file:///proj/main.sd";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const LOOK = `define filtered_image.ui_box_glum {
  image = image.ui_box
  attributes = { "shape.action" }
}
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///proj/ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const completeAt = (source: string, trigger?: string): CompletionItem[] => {
  const offset = source.indexOf("@0");
  const text = source.replace("@0", "");
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const scripts = new Map([
    [URI, { annotations: documents.annotations(URI), tree: documents.tree(URI), read: (from: number, to: number) => document.read(from, to) }],
  ]);
  return (
    getCompletions(
      document,
      documents.tree(URI),
      scripts as any,
      compile(text),
      config,
      document.positionAt(offset),
      trigger ? ({ triggerKind: 2, triggerCharacter: trigger } as any) : undefined,
    ) ?? []
  );
};

const labels = (source: string, trigger?: string) => completeAt(source, trigger).map((item) => String(item.label));

const hoverAt = async (text: string, line: number, character: number) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(documents.get(URI), documents.tree(URI), documents.annotations(URI), compile(text), undefined, { line, character });
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

const HEAD = `${LOOK}\nlayout main {\n  box { image }\n}\n\n`;

describe("editor help for a style's `image` (#3062)", () => {
  test("offers `image` among a style's properties", () => {
    expect(labels(`${HEAD}define style.box {\n  ima@0\n}\n`)).toContain("image");
  });

  test("offers `image` among an element's inline props in a layout and a screen", () => {
    expect(labels(`layout main {\n  box #ima@0 { image }\n}\n`, "#")).toEqual(["image"]);
    expect(labels(`screen textbox {\n  box #ima@0 { image }\n}\n`, "#")).toEqual(["image"]);
  });

  test("after `image =`, offers the project's pictures, named looks and `none`", () => {
    const style = completeAt(`${HEAD}define style.box {\n  image = @0\n}\n`);
    expect(style.map((item) => [item.label, item.labelDetails?.description])).toEqual(
      expect.arrayContaining([
        ["ui_box", "picture"],
        ["ui_box_glum", "named look"],
        ["none", "no picture"],
      ]),
    );
    expect(labels(`layout main {\n  box #image=@0 { image }\n}\n`, "=")).toEqual(expect.arrayContaining(["ui_box", "none"]));
  });

  test("after a colon, offers only that picture's options", () => {
    expect(labels(`${HEAD}define style.box {\n  image = "ui_box:@0"\n}\n`, ":").sort()).toEqual(["action", "dialogue", "header", "shape"]);
    expect(labels(`${HEAD}define style.box {\n  image = "ui_box:shape.@0"\n}\n`, ".").sort()).toEqual(["action", "dialogue"]);
    expect(labels(`${HEAD}define style.box {\n  (@showing(action)) { image = "ui_box:shape.action:@0" }\n}\n`, ":").sort()).toEqual(["header"]);
    expect(labels(`layout main {\n  box #image=ui_box:@0 { image }\n}\n`, ":").sort()).toEqual(["action", "dialogue", "header", "shape"]);
    expect(labels(`${HEAD}define style.box {\n  image = "ui_box : shape.@0"\n}\n`, ".").sort()).toEqual(["action", "dialogue"]);
    expect(labels(`${HEAD}define style.box {\n  image = "ui_box : shape.action : @0"\n}\n`, ":").sort()).toEqual(["header"]);
  });

  test("describes the property on hover, and its value shows the picture as its options choose it", async () => {
    const text = `${HEAD}define style.box {\n  image = "ui_box:shape.action"\n}\n`;
    const line = text.split("\n").findIndex((source) => source.includes('image = "ui_box:shape.action"'));
    expect(await hoverAt(text, line, 3)).toContain("`image` sets the picture this element's `image` shows");
    const value = await hoverAt(text, line, 20);
    expect(value).toContain('alt="ui_box:shape.action"');
    expect(decodeURIComponent(value)).toContain("data-name='shape.action'");
    expect(decodeURIComponent(value)).not.toContain("data-name='shape.dialogue");
    const inline = `layout main {\n  box #image=ui_box { image }\n}\n`;
    expect(await hoverAt(inline, 1, 8)).toContain("`image` sets the picture");
  });
});
