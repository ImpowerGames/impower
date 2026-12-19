import type { SyntaxNode } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import type { LowerContext } from "../../src/compiler/lower/context";
import { containerValueNodes } from "../../src/compiler/lower/expression/lowerExpression";
import { propertyValueNodes } from "../../src/compiler/lower/lowerers/lowerLuauDefine";
import { readExpressionAst, readPlainValueAst } from "../../src/compiler/lower/utils/luauAst";
import { Location, Position } from "../../src/compiler/typecheck/Location";

const URI = "file:///plain-values.sd";

const PLAIN = [
  "0",
  "8",
  "12.5",
  ".5",
  "1.",
  "1e3",
  "1E-3",
  "2.5e+10",
  "0x1F",
  "0XfF",
  "1_000",
  "0b101",
  "-1",
  "-0.5",
  "-.25",
  "-1e-3",
  "-0x10",
  "- 1",
  `""`,
  `"a"`,
  `"x\\"y"`,
  `"tab\\tz"`,
  `"\\u{48}i"`,
  `"\\65\\x41"`,
  `"back\\\\slash"`,
  `"a\\z   b"`,
  `'single'`,
  `'it\\'s'`,
  `'say "hi"'`,
  `"#ffffff"`,
  `"url(\\"data:x\\")"`,
  `"ui-monospace, \\"SF Mono\\", monospace"`,
  "true",
  "false",
  "color.red",
  "image.mia",
  "font_family.serif_2",
  "_hidden._x",
];

const NOT_PLAIN = [
  "1 + 2",
  "1.5em",
  "10px",
  "--1",
  "-x",
  "-1 + 2",
  "x",
  "a.b.c",
  "kind.end",
  "end.name",
  "color . red",
  "[[raw]]",
  "`tick`",
  `"a{b}"`,
  "{ 1, 2 }",
  "nil",
  "f(1)",
  "1 2",
  `"unclosed`,
];

const PARSER_DECIDES = [`"bad\\qescape"`, `"\\u{110000}"`, `"\\x4"`, `"\\300"`, "1e", "0x", "08", "1.2.3", "-1e", "-0xg"];

const TRAILERS = ["", " -- note", " --[[ block ]]", "  "];

const UNFINISHED_TRAILERS = [" --[[ unclosed", " --[=[ closed ]] still open"];

const parse = (text: string) => {
  const documents = new SparkdownDocumentRegistry(["declarations"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return documents.tree(URI)!;
};

const contextFor = (text: string): LowerContext =>
  ({
    documentText: () => text,
    read: (from: number, to: number) => text.slice(from, to),
    diagnostics: [],
  }) as unknown as LowerContext;

const shape = (value: unknown): unknown => {
  if (value instanceof Position) return `${value.line}:${value.column}`;
  if (value instanceof Location) return `${shape(value.begin)}-${shape(value.end)}`;
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, field]) => [key, shape(field)]);
    return { class: value.constructor.name, ...Object.fromEntries(entries) };
  }
  return value;
};

const readings = (value: string, trailer: string) => {
  const text = `define style.card {\n  k = ${value}${trailer}\n  next = 1\n}\n`;
  const tree = parse(text);
  let prop: SyntaxNode | null = null;
  tree.iterate({
    enter: (ref) => {
      if (!prop && ref.name === "LuauPropertyDefinition") prop = ref.node;
    },
  });
  expect(prop, text).not.toBeNull();
  const propNode = prop as unknown as SyntaxNode;
  const ctx = contextFor(text);
  let opNode: SyntaxNode | null = null;
  const cursor = propNode.cursor();
  do {
    if (cursor.name === "LuauAssignmentOperation" && cursor.from >= propNode.from && cursor.to <= propNode.to) {
      opNode = cursor.node;
      break;
    }
  } while (cursor.next() && cursor.from < propNode.to);
  const valueNodes = opNode ? containerValueNodes(opNode as SyntaxNode) : [];
  const candidates = [...valueNodes];
  for (let next = propNode.nextSibling; next && next.name !== "LuauPropertyDefinition"; next = next.nextSibling) {
    candidates.push(next);
  }
  return {
    text,
    ctx,
    propNode,
    plain: readPlainValueAst(candidates, ctx),
    parsed: readExpressionAst(candidates, ctx),
  };
};

describe("a config define's plain values read from the tree (I-3570)", () => {
  for (const trailer of TRAILERS) {
    it.each(PLAIN)(`reads %s${JSON.stringify(trailer)} as the expression parser does`, (value) => {
      const { text, plain, parsed } = readings(value, trailer);
      expect(parsed, text).not.toBeNull();
      expect(parsed!.source.errors, text).toEqual([]);
      expect(plain, text).not.toBeNull();
      expect(shape(plain!.expr), text).toEqual(shape(parsed!.expr));
      expect(plain!.source.top).toBe(parsed!.source.top);
    });

    it.each(NOT_PLAIN)(`leaves %s${JSON.stringify(trailer)} to the expression parser`, (value) => {
      const { text, plain } = readings(value, trailer);
      expect(plain, text).toBeNull();
    });

    it.each(PARSER_DECIDES)(`reads %s${JSON.stringify(trailer)} directly only as the expression parser reads it`, (value) => {
      const { text, plain, parsed } = readings(value, trailer);
      if (!parsed || parsed.source.errors.length > 0) {
        expect(plain, text).toBeNull();
        return;
      }
      expect(plain, text).not.toBeNull();
      expect(shape(plain!.expr), text).toEqual(shape(parsed.expr));
    });
  }

  it.each(PLAIN)("gives propertyValueNodes the same reading for %s", (value) => {
    const { text, ctx, propNode, parsed } = readings(value, "");
    const { reading, consumed } = propertyValueNodes(propNode, ctx);
    expect(reading, text).not.toBeNull();
    expect(shape(reading!.expr), text).toEqual(shape(parsed!.expr));
    expect(consumed.length).toBeGreaterThan(0);
  });

  for (const trailer of UNFINISHED_TRAILERS) {
    it.each(PLAIN)(`leaves %s${JSON.stringify(trailer)} to the expression parser, which reports the unfinished comment`, (value) => {
      const { text, ctx, propNode, plain, parsed } = readings(value, trailer);
      expect(plain, text).toBeNull();
      expect(parsed!.source.errors.map((error) => error.message), text).toContainEqual(expect.stringContaining("unfinished comment"));
      const { reading } = propertyValueNodes(propNode, ctx);
      expect(reading === null || reading.source.errors.length > 0, text).toBe(true);
    });
  }
});
