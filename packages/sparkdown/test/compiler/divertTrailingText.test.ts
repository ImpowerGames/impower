import { describe, expect, test } from "vitest";
import { parseSource } from "./grammarSnapshot";
import {
  compareEnginesFull,
  formatDivergences,
  treeScopeStackAt,
  vscodeScopeStacksPerChar,
} from "./scopeEquality";

const LINES = [
  "-> later > After",
  "A -> later > After",
  "A -> later>After",
  "HERO: Go -> later > After",
  "+ [Go] -> later > After",
  "+ Go -> later > After",
  "A -> later ! After",
  "A -> later // note",
  "-> later // note",
  "HERO: Go -> later // note",
  "+ [Go] -> later // note",
  "A -> later(1, 2) > After",
  "-> load later > After",
  "->-> > After",
  "A -> later more words",
  "A -> later",
  "A -> later -- note",
  "-> later ! After -- note",
  "-> later ! After # tag",
  "-> later -> later -- note",
  "+ [Go -> later]",
  "+ [Go -> later] After",
  "+ [Go -> later] -> later",
  "+ [Go -> later] -- note",
  "+ [Go -> later] ! After -- note",
  "+ [Go -> later] # tag",
];

const ARM_LINES = [
  "queue | -> later -- note | b end",
  "queue | -> later // note | b end",
  "queue | -> later /* note */ | b end",
  "queue | -> later /* note | b end",
  "queue | -> later /* note */ more | b end",
  "queue | -> later !oops -- note | b end",
  "queue | -> later !oops // note end",
  "queue | -> later -> later -- note | b end",
  "queue | -> later ! # tag | b end",
  "x .. queue|-> later -- note|b .. z",
  "x .. queue|-> later /* note */ .. z",
  "x .. queue|-> later !oops -- note .. z",
];

const THREAD_LINES = [
  "<- later",
  "<- later -- note",
  "<- later // note",
  "<- later /* note */",
  "<- later # tag",
  "<- later more words",
  "<- later > After",
  "<- later -> later",
  "<- > After",
];

describe("text after a divert on the same line", () => {
  test.each([...LINES, ...ARM_LINES, ...THREAD_LINES])("%j scopes the same in both engines", async (line) => {
    const result = await compareEnginesFull(`${line}\n`);
    expect(
      result.divergences,
      formatDivergences(result.source, result.divergences),
    ).toEqual([]);
  });

  test.each(LINES)("%j keeps its divert open to the end of the line", (line) => {
    const tree = parseSource(`${line}\n`);
    const diverts: { from: number; to: number }[] = [];
    const errors: string[] = [];
    tree.iterate({
      enter: (node) => {
        if (node.name === "Divert") {
          diverts.push({ from: node.from, to: node.to });
        }
        if (node.type.isError || node.name.startsWith("ERROR")) {
          errors.push(`${node.name} @ ${node.from}`);
        }
      },
    });
    expect(errors).toEqual([]);
    expect(diverts).toEqual([
      { from: expect.any(Number), to: line.length },
    ]);
  });

  test.each([
    "A -> later -- note",
    "-> later ! After -- note",
    "+ [Go -> later] -- note",
    "+ [Go -> later] ! After -- note",
  ])("%j scopes its `-- note` as a comment", async (line) => {
    const source = `${line}\n`;
    const vscode = await vscodeScopeStacksPerChar(source);
    const tree = parseSource(source);
    for (let offset = line.indexOf("--"); offset < line.length; offset++) {
      const at = `${JSON.stringify(source[offset])} @ ${offset}`;
      expect(vscode[offset], `vscode ${at}`).toContain(
        "comment.line.double-dash.luau",
      );
      expect(treeScopeStackAt(tree, offset), `tree ${at}`).toContain(
        "comment.line.double-dash.luau",
      );
    }
  });

  test.each([
    "A -> later // note",
    "-> later // note",
    "HERO: Go -> later // note",
    "+ [Go] -> later // note",
  ])("%j scopes its `// note` as a comment", async (line) => {
    const source = `${line}\n`;
    const vscode = await vscodeScopeStacksPerChar(source);
    const tree = parseSource(source);
    for (let offset = line.indexOf("//"); offset < line.length; offset++) {
      const at = `${JSON.stringify(source[offset])} @ ${offset}`;
      expect(vscode[offset], `vscode ${at}`).toContain(
        "comment.line.double-slash.sd",
      );
      expect(treeScopeStackAt(tree, offset), `tree ${at}`).toContain(
        "comment.line.double-slash.sd",
      );
    }
  });
});
