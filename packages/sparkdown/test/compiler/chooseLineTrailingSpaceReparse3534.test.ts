import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { stripAnsi } from "./grammarSnapshot";
import { scopesOf, vscodeScopes } from "../textmate-conformance/engineScopes";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const CHOOSE_LINE = 2;

function story(blockBeats: number) {
  const lines = [
    "scene act_two",
    "  Raffles tosses the bag toward the closet.",
    "  choose",
    "    + [Success!]",
    "      Bunny catches the bag.",
    "    + [Fail...]",
    "      The knick-knacks clatter to the floor.",
    "  then",
  ];
  for (let i = 0; i < blockBeats; i++) {
    lines.push(
      "    RAFFLES:",
      "      [[raffles@confident:coat:mouth.closed:bandage]]",
      `      (rummaging through drawer ${i})`,
      `      Line ${i} of the long block.`,
      "",
    );
  }
  lines.push("    -> act_three", "  end", "end", "", "scene act_three");
  lines.push("  BUNNY:", "    Tail line.", "", "end", "");
  return lines.join("\n");
}

function editLine(
  blockBeats: number,
  line: number,
  edits: number,
): { reparsed: number[]; incremental: string; cold: string } {
  const text = story(blockBeats);
  const lines = text.split("\n");
  const reg = new SparkdownDocumentRegistry();
  const uri = "file:///choose-line.sd";
  reg.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  reg.tree(uri);
  const end = lines[line]!.length;
  const reparsed: number[] = [];
  for (let i = 0; i < edits; i++) {
    const adding = i % 2 === 0;
    reg.update({
      textDocument: { uri, version: i + 2 },
      contentChanges: [
        {
          range: {
            start: { line, character: end },
            end: { line, character: adding ? end : end + 1 },
          },
          text: adding ? " " : "",
        },
      ],
    });
    const compiler = reg.tree(uri)!.prop(cachedCompilerProp) as unknown as {
      reparsedFrom?: number;
      reparsedTo?: number;
    };
    const finalLength = reg.get(uri)!.getText().length;
    reparsed.push((compiler.reparsedTo ?? finalLength) - (compiler.reparsedFrom ?? 0));
  }
  const finalText = reg.get(uri)!.getText();
  const fresh = new SparkdownDocumentRegistry();
  fresh.set({
    textDocument: { uri: "file:///fresh.sd", text: finalText, version: 1, languageId: "sparkdown" },
  });
  return {
    reparsed,
    incremental: stripAnsi(printTree(reg.tree(uri)!, finalText)),
    cold: stripAnsi(printTree(fresh.tree("file:///fresh.sd")!, finalText)),
  };
}

describe("a trailing space on the choose line of a long block (impower-internal#3534)", () => {
  test("the reparsed range does not grow with the block", () => {
    const short = editLine(20, CHOOSE_LINE, 4);
    const long = editLine(160, CHOOSE_LINE, 4);
    expect(Math.max(...long.reparsed)).toBeLessThanOrEqual(Math.max(...short.reparsed));
    expect(Math.max(...long.reparsed)).toBeLessThan(500);
  });

  test("the tree after the edits equals a cold parse", () => {
    const added = editLine(40, CHOOSE_LINE, 1);
    expect(added.incremental).toBe(added.cold);
    const removed = editLine(40, CHOOSE_LINE, 2);
    expect(removed.incremental).toBe(removed.cold);
  });
});

const INDENTED_BLOCK = {
  name: "mini",
  scopeName: "source.mini",
  patterns: [{ include: "#Block" }, { include: "#Word" }, { include: "#Gap" }],
  repository: {
    Word: { name: "word.mini", match: "[A-Za-z0-9]+" },
    Gap: { match: "\\s" },
    Block: {
      name: "block.mini",
      begin: "^( *)(<)([a-z]+)( *)$",
      end: "^\\1(>)",
      patterns: [{ include: "#Block" }, { include: "#Word" }, { include: "#Gap" }],
    },
  },
};

describe("a begin line edit in a block whose end reads one of its begin captures (impower-internal#3534)", () => {
  const blockText = (lines: number) =>
    `x\n  <outer\n${"    ab cd ef\n".repeat(lines)}  >\ntail\n`;

  const edit = (parser: TextmateGrammarParser, before: Tree, text: string, at: number, insert: string, remove: number) => {
    const next = `${text.slice(0, at)}${insert}${text.slice(at + remove)}`;
    const fragments = TreeFragment.applyChanges(TreeFragment.addTree(before), [
      { fromA: at, toA: at + remove, fromB: at, toB: at + insert.length },
    ]);
    const tree = parser.parse(next, fragments);
    const compiler = tree.prop(cachedCompilerProp) as unknown as { reparsedFrom?: number; reparsedTo?: number };
    return {
      next,
      tree,
      reparsed: (compiler.reparsedTo ?? next.length) - (compiler.reparsedFrom ?? 0),
    };
  };

  const cold = (text: string) => printTree(new TextmateGrammarParser(structuredClone(INDENTED_BLOCK) as never).parse(text), text);

  test("a trailing space after the begin line's unread capture reuses the rest of the block", () => {
    const parser = new TextmateGrammarParser(structuredClone(INDENTED_BLOCK) as never);
    let text = blockText(400);
    let tree = parser.parse(text);
    const lineEnd = text.indexOf("<outer") + "<outer".length;
    const reparsed: number[] = [];
    for (const [insert, remove] of [[" ", 0], ["", 1]] as const) {
      const result = edit(parser, tree, text, lineEnd, insert, remove);
      ({ next: text, tree } = result);
      reparsed.push(result.reparsed);
      expect(printTree(tree, text)).toBe(cold(text));
    }
    expect(Math.max(...reparsed)).toBeLessThan(200);
  });

  test("an indentation change on the begin line, which the end reads, matches vscode-textmate", async () => {
    const parser = new TextmateGrammarParser(structuredClone(INDENTED_BLOCK) as never);
    let text = blockText(40);
    let tree = parser.parse(text);
    const lineStart = text.indexOf("  <outer");
    for (const [insert, remove] of [["  ", 0], ["", 2]] as const) {
      ({ next: text, tree } = edit(parser, tree, text, lineStart, insert, remove));
      expect(printTree(tree, text)).toBe(cold(text));
      expect(scopesOf(parser, tree, text)).toEqual(await vscodeScopes(structuredClone(INDENTED_BLOCK), text));
    }
  });
});
