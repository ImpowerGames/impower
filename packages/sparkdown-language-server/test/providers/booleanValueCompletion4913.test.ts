// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { CompletionItemKind } from "vscode-languageserver";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const program = compileProject("override style.card {\n  opacity = 1\n}\n");

const itemsIn = (source: string, trigger?: string) => complete(source, { program, config, ...(trigger && { trigger }) }).items;

const inStyle = (body: string, trigger?: string) => itemsIn(`override style.card {\n${body}\n}\n`, trigger);

const booleansOf = (items: ReturnType<typeof itemsIn>) => items.filter(({ label }) => /\b(?:true|false)\b/.test(label));

const insertedBooleans = (items: ReturnType<typeof itemsIn>) => booleansOf(items).map(({ textEdit }) => textEdit?.newText);

const PROPERTIES = ["displayed", "visible", "interactable", "overflow", "overflow_x", "overflow_y"];

describe("completion of a style property that takes true or false (I-4913)", () => {
  it.each(PROPERTIES)("offers each of true and false once, unquoted, after `%s = `", (key) => {
    expect(insertedBooleans(inStyle(`  ${key} = @1`))).toEqual(["true", "false"]);
  });

  it("offers them right after the equals sign, with a space", () => {
    expect(insertedBooleans(inStyle("  visible =@1", "="))).toEqual([" true", " false"]);
  });

  it.each(["t@1", "f@1", "tr@1ue"])("replaces the whole typed word in `visible = %s`", (typed) => {
    const items = booleansOf(inStyle(`  visible = ${typed}`));
    const start = "  visible = ".length;
    const range = { start: { line: 1, character: start }, end: { line: 1, character: start + typed.replace("@1", "").length } };
    expect(items.map(({ textEdit }) => textEdit)).toEqual([
      { range, newText: "true" },
      { range, newText: "false" },
    ]);
  });

  it.each([
    ["a nested selector", "  text {\n    visible = @1\n  }"],
    ["a selector in parentheses", "  (> text) {\n    visible = @1\n  }"],
    ["a state block", "  (@hovered) {\n    visible = @1\n  }"],
  ])("offers them in %s", (_, body) => {
    expect(insertedBooleans(inStyle(body))).toEqual(["true", "false"]);
  });

  it("offers them once in a style made with `new`, beside Luau's own words", () => {
    const items = itemsIn("scene main\n  & local made = new style { visible = @1 }\nend\n");
    expect(insertedBooleans(items)).toEqual(["true", "false"]);
    expect(items.slice(0, 2).map(({ label }) => label)).toEqual(["true", "false"]);
  });

  it("describes them as completion describes them where any Luau value can stand", () => {
    const shown = (items: ReturnType<typeof itemsIn>) => booleansOf(items).map(({ label, kind, labelDetails }) => ({ label, kind, labelDetails }));
    const inLuau = shown(itemsIn("scene main\n  & local seen = @1\nend\n"));
    expect(inLuau).toHaveLength(2);
    expect(inLuau[0]).toMatchObject({ kind: CompletionItemKind.Constant, labelDetails: { description: "value" } });
    expect(shown(inStyle("  visible = @1"))).toEqual(inLuau);
  });

  it.each(['visible = "@1"', "visible = '@1'", 'visible = "t@1"', 'visible = "@1'])("offers neither inside quotes: `%s`", (line) => {
    expect(booleansOf(inStyle(`  ${line}`))).toEqual([]);
  });

  it("offers neither for a property whose values are words", () => {
    const items = inStyle("  text_align = @1");
    expect(items.length).toBeGreaterThan(0);
    expect(booleansOf(items)).toEqual([]);
  });
});
