import { describe, expect, test, vi } from "vitest";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type CompletionItem, type MarkupContent } from "vscode-languageserver";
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

const docText = (item: CompletionItem | undefined): string => {
  const doc = item?.documentation;
  return typeof doc === "string" ? doc : (doc?.value ?? "");
};

const hoverAt = async (text: string, line: number, character: number) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(documents.get(URI), documents.tree(URI), documents.annotations(URI), compile(text), undefined, { line, character });
  return (hover?.contents as MarkupContent | undefined)?.value ?? "";
};

describe("editor completion and hover for image_slice (#3734)", () => {
  test("offers image_slice with documentation inside define style.*", () => {
    const items = completeAt(`define style.box {\n  image_s@0\n}\n`);
    const item = items.find((c) => String(c.label) === "image_slice");
    expect(item).toBeDefined();
    expect(docText(item)).toContain("`image_slice` 9-slices");
    expect(docText(item)).toContain('"13.5 0 6.5 0"');
  });

  test("offers image_slice with documentation for inline #image_slice in layout and screen", () => {
    const inLayout = completeAt(`layout main {\n  box #image_s@0 { image }\n}\n`, "#");
    const layoutItem = inLayout.find((c) => String(c.label) === "image_slice");
    expect(layoutItem).toBeDefined();
    expect(docText(layoutItem)).toContain("`image_slice` 9-slices");
    expect(docText(layoutItem)).toContain('#image_slice="13.5 0 6.5 0"');

    const inScreen = completeAt(`screen textbox {\n  box #image_s@0 { image }\n}\n`, "#");
    expect(inScreen.map((c) => String(c.label))).toContain("image_slice");
  });

  test("returns hover documentation for image_slice inside define style.* and inline #image_slice=...", async () => {
    const defineText = 'define style.box {\n  image_slice = "13.5 0 6.5 0"\n}\n';
    const defineHover = await hoverAt(defineText, 1, 5);
    expect(defineHover).toContain("`image_slice` 9-slices");
    expect(defineHover).toContain('"13.5 0 6.5 0"');

    const inlineText = 'layout main {\n  box #image_slice="13.5 0 6.5 0" { image }\n}\n';
    const inlineHover = await hoverAt(inlineText, 1, 10);
    expect(inlineHover).toContain("`image_slice` 9-slices");
    expect(inlineHover).toContain('#image_slice="13.5 0 6.5 0"');
  });
});
