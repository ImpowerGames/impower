import { describe, expect, test } from "vitest";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { stripAnsi } from "./grammarSnapshot";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";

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
