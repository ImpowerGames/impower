import type { SyntaxNode, Tree } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { TreeNodeView } from "../../src/compiler/documents/TreeNodeView";
import { statementHolding, topLevelNodes } from "../../src/compiler/syntax/cstTraversal";
import { misplacedDeclarations, nestedDeclarationPosition } from "../../src/compiler/syntax/declarationPlacement";
import {
  insideFlow,
  runnableTopLevelRuns,
  sceneStatementsAfterBranches,
  statementsOutsideFlows,
} from "../../src/compiler/syntax/declarations";
import { getLocalScope } from "../../src/compiler/syntax/localScopes";
import { programListing } from "../programListing";
import { describeRoot } from "../program/describeRoot";
import { parseSource } from "./grammarSnapshot";

const URI = "inmemory:///main.sd";

const probe = (name: string) => `  Line ${name}.
  local l_${name} = 1
  store s_${name} = 2
  if true then
    define character.d_${name} {
      name = "x"
    }
  end
`;

const write = (parts: readonly string[]): string =>
  parts.map((part) => (/^\w$/.test(part) ? probe(part) : `${part}\n`)).join("");

interface Answers {
  outside: boolean;
  inside: boolean;
  afterBranch: boolean;
  runnable: boolean;
  nested: string | undefined;
  misplaced: string;
  localEndsAt: string;
}

const read = (text: string) => {
  const tree: Tree = parseSource(text);
  const slice = (from: number, to: number) => text.slice(from, to);
  const statementOf = (word: string): SyntaxNode => statementHolding(tree.resolveInner(text.indexOf(word), 1))!;
  const nodes = topLevelNodes(tree);
  const outside = new Set(statementsOutsideFlows(nodes).map(({ from }) => from));
  const afterBranches = new Set(sceneStatementsAfterBranches(nodes));
  const runs = runnableTopLevelRuns(nodes, slice);
  const misplaced = misplacedDeclarations(TreeNodeView.script(nodes, slice), slice);
  const lineAt = (at: number) => (at >= text.length ? "the end of the script" : `line ${text.slice(0, at).split("\n").length}: ${text.slice(at).trimStart().split("\n")[0]}`);
  const answers = (name: string): Answers => {
    const line = statementOf(`Line ${name}`);
    const local = text.indexOf(`l_${name}`);
    const store = text.indexOf(`store s_${name}`);
    const define = tree.resolveInner(text.indexOf(`define character.d_${name}`) + 1, -1);
    let definition: SyntaxNode = define;
    while (definition.name !== "LuauDefine") definition = definition.parent!;
    const reported = misplaced.filter(({ from }) => from === store || from === local - "local ".length);
    return {
      outside: outside.has(line.from),
      inside: insideFlow(line),
      afterBranch: afterBranches.has(line.from),
      runnable: runs.some(({ from, to }) => from <= line.from && line.to <= to),
      nested: nestedDeclarationPosition(definition, slice),
      misplaced: reported.map(({ from }) => (from === store ? "store" : "local")).join(),
      localEndsAt: lineAt(getLocalScope(tree, local, slice, true, "var")!.to),
    };
  };
  return { tree, text, nodes, answers };
};

const AT_THE_TOP: Answers = {
  outside: true,
  inside: false,
  afterBranch: false,
  runnable: true,
  nested: "if block",
  misplaced: "local",
  localEndsAt: "the end of the script",
};

const inScene = (localEndsAt: string): Answers => ({
  outside: false,
  inside: true,
  afterBranch: false,
  runnable: false,
  nested: undefined,
  misplaced: "store",
  localEndsAt,
});

const afterBranch = (localEndsAt: string): Answers => ({ ...inScene(localEndsAt), afterBranch: true });

const CASES: [what: string, parts: string[], answers: Record<string, Answers>][] = [
  [
    "statements before, in and after a closed scene",
    ["p", "scene a", "q", "  branch b", "r", "  end", "s", "end", "t"],
    {
      p: AT_THE_TOP,
      q: inScene("line 36: end"),
      r: inScene("line 27: end"),
      s: afterBranch("line 36: end"),
      t: AT_THE_TOP,
    },
  ],
  [
    "a scene that the next `scene` header closes",
    ["scene a", "p", "scene b", "q", "end", "r"],
    { p: inScene("line 10: scene b"), q: inScene("line 19: end"), r: AT_THE_TOP },
  ],
  [
    "a branch that the next `branch` header closes",
    ["scene a", "  branch b", "p", "  branch c", "q", "  end", "r", "end", "s"],
    {
      p: inScene("line 11: branch c"),
      q: inScene("line 20: end"),
      r: afterBranch("line 29: end"),
      s: AT_THE_TOP,
    },
  ],
  [
    "a branch that the next `scene` header closes",
    ["scene a", "  branch b", "p", "scene c", "q", "end", "r"],
    { p: inScene("line 11: scene c"), q: inScene("line 20: end"), r: AT_THE_TOP },
  ],
  [
    "a stray `end` after a closed scene",
    ["scene a", "p", "end", "q", "end", "r", "scene b", "s", "end"],
    { p: inScene("line 10: end"), q: AT_THE_TOP, r: AT_THE_TOP, s: inScene("line 37: end") },
  ],
  [
    "a branch outside any scene",
    ["branch b", "p", "end", "q", "branch c", "r", "branch d", "s", "end", "t"],
    {
      p: inScene("line 10: end"),
      q: AT_THE_TOP,
      r: inScene("line 28: branch d"),
      s: inScene("line 37: end"),
      t: AT_THE_TOP,
    },
  ],
  [
    "a branch outside any scene, below a scene that holds a branch",
    ["scene a", "  branch b", "  end", "end", "branch c", "p", "end", "q"],
    { p: inScene("line 14: end"), q: AT_THE_TOP },
  ],
];

describe("the scene or branch around a declaration", () => {
  test.each(CASES)("%s", (_what, parts, expected) => {
    const { answers } = read(write(parts));
    expect(Object.fromEntries(Object.keys(expected).map((name) => [name, answers(name)]))).toEqual(expected);
  });

  test("a header stands inside a scene or branch only where another one holds it", () => {
    const { nodes, text } = read(write(["branch z", "end", "scene a", "  branch b", "  end", "end", "end"]));
    const inside = nodes
      .filter(({ name }) => ["Scene", "Branch", "LuauEndKeyword"].includes(name))
      .map((node) => [text.slice(node.from, node.to).trim(), insideFlow(node)]);
    expect(inside).toEqual([
      ["branch z", false],
      ["end", true],
      ["scene a", false],
      ["branch b", true],
      ["end", true],
      ["end", true],
      ["end", false],
    ]);
  });
});

test("the annotator marks every `end` of a scene or branch, a stray one too, and no other `end`", () => {
  const text = write(["scene a", "p", "  branch b", "q", "scene c", "r", "end", "end", "s"]);
  const registry = new SparkdownDocumentRegistry(["declarations"]);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const marked: number[] = [];
  registry.annotations(URI).declarations.between(0, text.length, (from, _to, { type }) => {
    if (type === "end") marked.push(text.slice(0, from).split("\n").length);
  });
  expect(marked).toEqual([28, 29]);
});

const SCENES = `
scene b
  branch x
    X one.
  end
  B after.
end
`;

describe("an edited script plays as a fresh compile of it does", () => {
  const open = (text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    return compiler;
  };
  const played = (compiler: SparkdownCompiler) => {
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    return { listing: programListing(program.chunks!), diagnostics: program.diagnostics, root: describeRoot(program.chunks!) };
  };
  const line = (character: number) => ({ start: { line: 0, character: 0 }, end: { line: 0, character } });

  test.each([
    ["a scene header with no `end` is deleted", "scene a", ""],
    ["a scene header with no `end` is typed", "", "scene a"],
  ])("when %s", (_what, before, after) => {
    const compiler = open(`${before}\n${SCENES}`);
    played(compiler);
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ range: line(before.length), text: after }] });
    expect(played(compiler)).toEqual(played(open(`${after}\n${SCENES}`)));
  });
});
