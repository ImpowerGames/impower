import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { treeScopes, vscodeScopes } from "./engineScopes";

const scoped = (begin: string, body: string, extra: Record<string, unknown> = {}) => ({
  name: `meta.${begin}`,
  contentName: `content.${begin}`,
  brackets: true,
  begin: `(${begin})(x)`,
  beginCaptures: { 1: { name: `keyword.${begin}` }, 2: { patterns: [{ include: "#Letter" }] } },
  end: "(z)",
  endCaptures: { 1: { name: `keyword.end.${begin}` } },
  patterns: [{ include: body }],
  ...extra,
});

const GRAMMAR = {
  scopeName: "source.node-name",
  patterns: [{ include: "#Twin" }, { include: "#Original" }],
  repository: {
    Original: scoped("a", "#Word"),
    Twin: scoped("b", "#OtherWord", { node: "Original" }),
    Word: { name: "word.original", match: "w" },
    OtherWord: { name: "word.twin", match: "w" },
    Letter: { name: "letter", match: "x" },
  },
};

const nodeNames = (parser: TextmateGrammarParser, text: string) => {
  const names: string[] = [];
  const cursor = parser.parse(text).cursor();
  do names.push(cursor.name);
  while (cursor.next());
  return names.slice(1);
};

describe("a rule's `node` property names the nodes it builds (I-3630)", () => {
  test("a rule built under another rule's node name gives its begin, captures, content and end that rule's names", () => {
    const parser = new TextmateGrammarParser(structuredClone(GRAMMAR) as never);
    const original = nodeNames(parser, "axwz");
    const twin = nodeNames(parser, "bxwz");
    expect(original).toContain("Original_begin_c2");
    expect(original).toContain("Original_content");
    expect(twin.filter((name) => !name.endsWith("Word"))).toEqual(original.filter((name) => !name.endsWith("Word")));
    expect(twin).toContain("OtherWord");
    expect(twin.some((name) => name.startsWith("Twin"))).toBe(false);
  });

  test("the twin keeps its own scopes, and both engines give them alike", async () => {
    const text = "axwz\nbxwz\n";
    const vscode = await vscodeScopes(GRAMMAR, text);
    expect(treeScopes(GRAMMAR, text)).toEqual(vscode);
    expect(vscode[5]).toContain("meta.b keyword.b");
    expect(vscode[7]).toContain("content.b word.twin");
    expect(vscode[2]).toContain("content.a word.original");
  });

  test("no node of a parsed config define carries a config variant's own name", () => {
    const parser = new TextmateGrammarParser(structuredClone(grammar) as never);
    const names = nodeNames(
      parser,
      'define style.card {\n  corner = "12px"\n  (@hovered) { ease = "cubic-bezier(0.4, 0, 0.2, 1)" }\n  ["> text"] = "8px"\n}\n',
    );
    expect(names).toContain("LuauDefineBody_content");
    expect(names).toContain("UnitValue");
    expect(names.filter((name) => /^LuauConfig/.test(name))).toEqual([]);
  });
});
