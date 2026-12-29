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

  test.each(["leader: hero = hero.ann", "leader = hero.ann"])("of a property that holds a definition, as its kind, whose properties are in the list after it (`%s`)", async (leader) => {
    const definitions = `define hero {\n  health = 3\n}\ndefine hero.ann {}\ndefine item {\n  ${leader}\n}\ndefine item.sword {}\n`;
    const { hover, at } = await typedDocument(`${definitions}\nscene start\n  Got {item.sword.@1leader.@2health}.\nend\n`);
    expect([(await hover("1"))?.value, (await hover("2"))?.value]).toEqual([code("leader: hero"), code("health: number")]);
    expect((await at("2")).labels).toEqual(["health"]);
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

  test("of every kind of operator, in code and in a story line", async () => {
    const operators = ["@1#list", "1 @2+ 1", "@3-n", '"a" @4.. "b"', "n @5< 2", "@6not n", "n @7and 2", "n @8:: number"];
    for (const place of [(expression: string) => `local x = ${expression}`, (expression: string) => `A {${expression}}.`]) {
      const { hover } = await typedDocument(`scene start\n  local list = { 1 }\n  local n = 1\n${operators.map((expression) => `  ${place(expression)}\n`).join("")}end\n`);
      const shown = [];
      for (const marker of "12345678") shown.push((await hover(marker))?.value);
      expect(shown).toEqual(["number", "number", "number", "string", "boolean", "boolean", "number", "number"].map(code));
    }
  });

  test("of a name after a wrong separator, as a name and not as a type", async () => {
    const forms = ["local a = new item:@1sword", "local a = item:@1sword", "& held:@1sharpness = 2", "local a = (held:@1sharpness)"];
    for (const form of forms)
      for (const [open, close] of [["scene start\n", "end\n"], ["function run()\n", "end\n"]]) {
        const { hover } = await typedDocument(`${DEFINITIONS}${open}  local held = new item()\n  ${form}\n${close}`);
        expect((await hover("1"))?.value, form).toMatch(/^```text\n(?:sword|sharpness): \w+\n```$/);
      }
  });

  test("of a method whose name is a keyword", async () => {
    const { hover } = await typedDocument("define gadget {\n  function store(): number\n    return 1\n  end\n}\nfunction run(g: gadget)\n  return g:@1store()\nend\nscene start\n  local g = new gadget()\n  A {g:@2store()}.\nend\n");
    for (const marker of "12") expect((await hover(marker))?.value, marker).toMatch(/^```text\nstore: .*-> number\n```$/);
  });

  test("and nothing for a type name that nothing declares", async () => {
    const { hover } = await typedDocument(
      "function run(p: @1Missing, q: tools.@2Point, r: { @3Missing })\n  return p.x + q.y\nend\ntype Known<T> = { value: T }\nfunction read<T>(k: @4Known<T>, v: @5T)\nend\n",
    );
    for (const marker of "123") expect(await hover(marker), marker).toBeNull();
    for (const marker of "45") expect((await hover(marker))?.value, marker).toMatch(/^```sparkdown\ntype (?:Known = \{ value: T \}|T)\n```$/);
  });

  test("of what `new` makes, on the kind and on the definition", async () => {
    const { hover } = await typedDocument(`${DEFINITIONS}\nscene start\n  local a = new @1item()\n  local b = new @2item.@3sword { sharpness = 3 }\n  A {new @4item.@5sword()}, {new @7item.@6swrd()}, {new @8nothing()}.\nend\n`);
    const shown: Record<string, string | undefined> = {};
    for (const marker of "12345678") shown[marker] = (await hover(marker))?.value;
    expect(shown).toEqual({
      1: typeCode("type item"),
      2: typeCode("type item"),
      3: code("sword: item"),
      4: typeCode("type item"),
      5: code("sword: item"),
      6: code("swrd: any"),
      7: typeCode("type item"),
      8: undefined,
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
  const found = (type: string): TypeAtResult => ({ status: "ok", type, truncated: false, written: false, range: { start: { line: 1, character: 9 }, end: { line: 1, character: 13 } } });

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
