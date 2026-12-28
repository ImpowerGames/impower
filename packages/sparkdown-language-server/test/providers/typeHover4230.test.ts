import type { TypeAtResult } from "@impower/sparkdown/src/typecheck/typeQueries";
import { describe, expect, test } from "vitest";
import { type Hover, type MarkupContent } from "vscode-languageserver";
import { hoverWithType } from "../../src/utils/providers/typeHover";
import { typedDocument } from "./typedCompletionHarness";

const DEFINITIONS = "define item {\n  sharpness = 1\n}\n\ndefine item.sword {\n  sharpness = 2\n}\n";
const TICKET = `---
typecheck: strict
---
${DEFINITIONS}
scene start
  local @1sword = new item()
  local edge = sword.@2sharpness @3+ item.@4sword.sharpness
  The @5blade has {@6edge} edges, {sword.@7sharpness @8* 2}.
end
`;

const hoverAt = async (marked: string, marker = "1") => {
  const { hover } = await typedDocument(marked);
  return hover(marker);
};

const code = (text: string) => `\`\`\`text\n${text}\n\`\`\``;
const typeCode = (text: string) => `\`\`\`sparkdown\n${text}\n\`\`\``;

describe("hover shows the inferred type (I-4230)", () => {
  test("of a local, a field, a definition path and an expression, in Luau and in a story line", async () => {
    const { hover } = await typedDocument(TICKET);
    const shown: Record<string, string | undefined> = {};
    for (const marker of "12345678") shown[marker] = (await hover(marker))?.value;
    expect(shown).toEqual({
      1: code("sword: item"),
      2: code("sharpness: number"),
      3: code("number"),
      4: code("sword: item"),
      5: undefined,
      6: code("edge: number"),
      7: code("sharpness: number"),
      8: code("number"),
    });
  });

  test("marks the name it is about", async () => {
    const { hover } = await typedDocument(TICKET);
    expect([(await hover("2"))?.marked, (await hover("6"))?.marked]).toEqual(["sharpness", "edge"]);
  });

  test("of a type's name, as what it stands for", async () => {
    const reader = "function run(p: @1Point, i: @2item)\nend\n";
    const { hover } = await typedDocument(`${DEFINITIONS}\ntype Point = { x: number }\n${reader}`);
    expect((await hover("1"))?.value).toBe(typeCode("type Point = { x: number }"));
    expect((await hover("2"))?.value).toBe(typeCode("type item"));
  });

  test("of what `new` makes, on the kind and on the definition", async () => {
    const { hover } = await typedDocument(`${DEFINITIONS}\nscene start\n  local a = new @1item()\n  local b = new @2item.@3sword { sharpness = 3 }\n  A {new @4item.@5sword()}, {new item.@6swrd()}.\nend\n`);
    const shown: Record<string, string | undefined> = {};
    for (const marker of "123456") shown[marker] = (await hover(marker))?.value;
    expect(shown).toEqual({
      1: typeCode("type item"),
      2: typeCode("type item"),
      3: code("sword: item"),
      4: typeCode("type item"),
      5: code("sword: item"),
      6: code("swrd: any"),
    });
  });

  test("and nothing for an undeclared name, a literal, a keyword or a comment", async () => {
    const { hover } = await typedDocument('function run()\n  local a = @1missing\n  local b = @25\n  @3return @4"word" -- @5a\nend\n');
    for (const marker of "12345") expect(await hover(marker), marker).toBeNull();
  });

  test("writes no checker's word inside a longer type", async () => {
    const hover = await hoverAt("function run()\n  local @1list = { a = missing, b = 1 }\nend\n");
    expect(hover?.value).toBe(code("list: { a: any, b: number }"));
  });

  test("cuts a long table and a function with many parameters", async () => {
    const fields = Array.from({ length: 80 }, (_, i) => `field_${i} = ${i}`).join(", ");
    const parameters = Array.from({ length: 90 }, (_, i) => `argument_${i}: number`).join(", ");
    const { hover } = await typedDocument(`function run()\n  local @1big = { ${fields} }\nend\nfunction @2many(${parameters})\nend\n`);
    for (const marker of "12") {
      const value = (await hover(marker))!.value;
      expect(value).toMatch(/…\n```$/);
      expect(value.length).toBeLessThan(700);
    }
  });
});

describe("hover beside the type checker's answer (I-4230)", () => {
  const PICTURE: Hover = { contents: { kind: "markdown", value: "a picture" } };
  const joined = async (others: Hover | null, answer: TypeAtResult) => {
    const { document, tree, offsetOf } = await typedDocument("function run()\n  return @1gold\nend\nstore gold = 5\n");
    const hover = await hoverWithType(Promise.resolve(others), document, tree, document.positionAt(offsetOf("1")), async () => answer);
    return hover && (hover.contents as MarkupContent).value;
  };
  const found = (type: string): TypeAtResult => ({ status: "ok", type, truncated: false, range: { start: { line: 1, character: 9 }, end: { line: 1, character: 13 } } });

  test("keeps the hover without types when there is no answer", async () => {
    for (const status of ["none", "outdated"] as const) {
      expect(await joined(PICTURE, { status })).toBe("a picture");
      expect(await joined(null, { status })).toBeNull();
    }
    expect(await joined(PICTURE, { status: "unavailable", message: "gone" })).toBe("a picture");
    expect(await joined(PICTURE, found("*error-type*"))).toBe("a picture");
  });

  test("puts the type above what the hover shows already", async () => {
    expect(await joined(PICTURE, found("number"))).toBe(`${code("gold: number")}\n\n---\n\na picture`);
  });

  test("fences a type that holds backticks", async () => {
    expect(await joined(null, found('"```"'))).toBe('````text\ngold: "```"\n````');
  });
});
