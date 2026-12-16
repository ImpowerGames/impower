import { describe, expect, test, vi } from "vitest";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type MarkupContent } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { getHover } from "../../src/utils/providers/getHover";

vi.setConfig({ testTimeout: 60_000 });

const URI = "file:///proj/main.sd";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const hoverAt = async (text: string, line: number, character: number) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(documents.get(URI), documents.tree(URI), documents.annotations(URI), compile(text), undefined, { line, character });
  return (hover?.contents as MarkupContent | undefined)?.value ?? "";
};

const completionDocumentation = (source: string, label: string) => {
  const offset = source.indexOf("@0");
  const text = source.replace("@0", "");
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const scripts = new Map([
    [URI, { annotations: documents.annotations(URI), tree: documents.tree(URI), read: (from: number, to: number) => document.read(from, to) }],
  ]);
  const items =
    getCompletions(document, documents.tree(URI), scripts as any, compile(text), config, document.positionAt(offset), {
      triggerKind: 2,
      triggerCharacter: "#",
    } as any) ?? [];
  const item = items.find((candidate) => String(candidate.label) === label);
  const documentation = item?.documentation;
  return typeof documentation === "string" ? documentation : (documentation?.value ?? "");
};

const QUOTED = '(`"ui_box:shape.action"`), a named look, or `"none"`.';
const BARE = "(`ui_box:shape.action`), a named look, or `none`.";

describe("the `image` help shows the value form of its context (I-3571)", () => {
  test("hovering `image` in `define style.NAME { }` shows quoted values", async () => {
    const text = 'define style.box {\n  image = "ui_box:shape.action"\n}\n';
    const value = await hoverAt(text, 1, 3);
    expect(value).toContain(QUOTED);
    expect(value).not.toContain(BARE);
  });

  test("hovering an inline `#image=` prop in a layout shows bare values", async () => {
    const value = await hoverAt("layout main {\n  box #image=ui_box { image }\n}\n", 1, 8);
    expect(value).toContain(BARE);
    expect(value).not.toContain(QUOTED);
  });

  test("the `image` layout prop's completion documentation shows bare values", () => {
    const documentation = completionDocumentation("layout main {\n  box #ima@0 { image }\n}\n", "image");
    expect(documentation).toContain(BARE);
    expect(documentation).not.toContain(QUOTED);
  });
});
