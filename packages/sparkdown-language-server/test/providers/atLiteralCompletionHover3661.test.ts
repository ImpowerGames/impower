// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { InsertTextFormat, type CompletionItem } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { getHover } from "../../src/utils/providers/getHover";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const config = {
  definitions: {
    optionals: DEFAULT_OPTIONAL_DEFINITIONS,
    schemas: DEFAULT_SCHEMA_DEFINITIONS,
  },
} as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [
      {
        uri: MAIN,
        name: "main",
        type: "script",
        ext: "sd",
        text,
        languageId: "sparkdown",
        version: 1,
      },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const completeAt = (source: string, trigger?: string): CompletionItem[] => {
  const offset = source.indexOf("|");
  if (offset < 0) {
    throw new Error("missing cursor marker |");
  }
  const text = source.slice(0, offset) + source.slice(offset + 1);
  const documents = new SparkdownDocumentRegistry([
    "characters",
    "declarations",
    "references",
  ]);
  documents.set({
    textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" },
  });
  const document = documents.get(MAIN)!;
  const tree = documents.tree(MAIN);
  const annotations = documents.annotations(MAIN);
  const scripts = new Map([
    [MAIN, { annotations, tree, read: (from: number, to: number) => document.read(from, to) }],
  ]);
  const program = compile(text);
  return (
    getCompletions(
      document,
      tree,
      scripts,
      program,
      config,
      document.positionAt(offset),
      trigger ? { triggerKind: 2, triggerCharacter: trigger } : undefined,
    ) ?? []
  );
};

const hoverAt = async (source: string) => {
  const offset = source.indexOf("|");
  if (offset < 0) {
    throw new Error("missing cursor marker |");
  }
  const text = source.slice(0, offset) + source.slice(offset + 1);
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({
    textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" },
  });
  const document = documents.get(MAIN)!;
  return getHover(
    document,
    documents.tree(MAIN),
    documents.annotations(MAIN),
    compile(text),
    config,
    document.positionAt(offset),
  );
};

const hoverValue = async (source: string): Promise<string> => {
  const hover = await hoverAt(source);
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

const itemNewText = (item: CompletionItem): string =>
  (item.textEdit && "newText" in item.textEdit ? item.textEdit.newText : item.insertText) ?? "";

const isRegexItem = (item: CompletionItem) => itemNewText(item).startsWith("@/");
const isStoryTextItem = (item: CompletionItem) => itemNewText(item).startsWith("@`");

describe("@ literal completion in expression positions (I-3661)", () => {
  test.each([
    ["local declaration in a scene", "scene start\n  local a = @|\nend\n"],
    ["store declaration at top level", "store a = @|\n"],
    ["const declaration at top level", "const a = @|\n"],
    ["return statement in a function", "function f()\n  return @|\nend\n"],
    ["function call argument in a scene", "scene start\n  local a = foo(@|)\nend\n"],
    ["interpolation inside a story line", "scene start\n  Status: {@|}\nend\n"],
    ["interpolation inside a story-text literal", "scene start\n  local a = @`{@|}`\nend\n"],
    ["concat right-hand side in a scene", 'scene start\n  local a = "hi" .. @|\nend\n'],
    ["define character name value", "define character.hero {\n  name = @|\n}\n"],
  ])("offers regex and story-text literal forms after @ in %s", (_where, source) => {
    const items = completeAt(source, "@");
    const regex = items.find(isRegexItem);
    const storyText = items.find(isStoryTextItem);
    expect(regex, "regex literal item").toBeDefined();
    expect(storyText, "story-text literal item").toBeDefined();
    expect(regex!.insertTextFormat).toBe(InsertTextFormat.Snippet);
    expect(storyText!.insertTextFormat).toBe(InsertTextFormat.Snippet);
    expect(itemNewText(regex!)).toBe("@/$0/");
    expect(itemNewText(storyText!)).toBe("@`$0`");
    expect(regex!.detail || regex!.labelDetails?.description).toBeTruthy();
    expect(storyText!.detail || storyText!.labelDetails?.description).toBeTruthy();
  });

  test.each([
    ["image file name in a directive", "define image.bunny@upset {\n}\n\nscene start\n  [[show portrait bunny@|]]\nend\n"],
    ["style selector", "define style.card {\n  @|\n}\n"],
    ["parenthesised style selector key", "define style.card {\n  (@|\n}\n"],
    ["write target line in a scene", "scene start\n  @|\nend\n"],
    ["double-quoted string", 'scene start\n  local a = "@|"\nend\n'],
    ["story-text literal body", "scene start\n  local a = @`hello @|`\nend\n"],
    ["comment", "scene start\n  -- @|\nend\n"],
    ["statement start in a function", "function f()\n  @|\nend\n"],
    ["after an identifier without operator", "scene start\n  local a = foo@|\nend\n"],
  ])("offers neither @ literal form in %s", (_where, source) => {
    const items = completeAt(source, "@");
    expect(items.some(isRegexItem)).toBe(false);
    expect(items.some(isStoryTextItem)).toBe(false);
  });
});

describe("@ literal hover (I-3661)", () => {
  test("hovering a regex literal describes it as a regex literal", async () => {
    const source = "scene start\n  local re = @/he|llo/i\nend\n";
    const value = await hoverValue(source);
    expect(value.toLowerCase()).toContain("regex literal");
  });

  test("hovering a story-text literal describes it as a story-text literal compiled at build time", async () => {
    const source = "scene start\n  local badge = @`*WA|NTED*`\nend\n";
    const value = await hoverValue(source);
    expect(value.toLowerCase()).toContain("story-text literal");
    expect(value.toLowerCase()).toContain("build time");
  });

  test("hovering an interpolation variable inside a story-text literal does not claim it is a story-text literal", async () => {
    const source = "scene start\n  local name = \"Ada\"\n  local msg = @`Hello {na|me}`\nend\n";
    const value = await hoverValue(source);
    expect(value.toLowerCase()).not.toContain("story-text literal");
  });

  test("hovering a directive inside a story-text literal still returns the inner directive hover", async () => {
    const source = [
      "define framing.closeup {",
      "  x = 50%",
      "  y = 20%",
      "  zoom = 1.5",
      "}",
      "scene start",
      "  local look = @`[[show portrait bunny at clo|seup]]`",
      "end",
      "",
    ].join("\n");
    const value = await hoverValue(source);
    expect(value).toContain("**framing** `closeup`");
  });
});
