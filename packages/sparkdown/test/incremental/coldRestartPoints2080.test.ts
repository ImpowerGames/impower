import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { getParser } from "../compiler/grammarSnapshot";
import {
  CLAUSE_EDIT_SEEDS,
  CUE_DEEP_IN_A_CLAUSE,
  CUE_IN_A_CHOICE,
  EDIT_ABOVE_A_CLAUSE,
  LONG_CLAUSE as TEXT,
  LONG_CLAUSE_CUES as CUES,
  LONG_CLAUSE_FROM as CLAUSE_FROM,
  LONG_CLAUSE_TO as CLAUSE_TO,
  randomClauseEdits,
} from "./editCases";
import { applyEdit, type Edit, reparsedSpan } from "./incremental";

const BOUND = 400;

function parseEdit(base: Tree, text: string, edit: Edit) {
  const next = applyEdit(text, edit);
  const fragments = TreeFragment.applyChanges(TreeFragment.addTree(base), [
    { fromA: edit.from, toA: edit.to, fromB: edit.from, toB: edit.from + edit.insert.length },
  ]);
  return { tree: getParser().parse(next, fragments), next };
}

function span(tree: Tree): number {
  const reparsed = reparsedSpan(tree);
  expect(reparsed).not.toBeNull();
  return reparsed!.to - reparsed!.from;
}

function expectCold(tree: Tree, text: string) {
  expect(printTree(tree, text)).toBe(printTree(getParser().parse(text), text));
}

function chunksOf(tree: Tree): any[] {
  return (tree.prop(cachedCompilerProp) as any).packet.chunks;
}

describe("restart points inside a block recorded by a cold parse (I-2080)", () => {
  test("the fixture's clause is many times longer than the reparse bound", () => {
    expect(CLAUSE_TO - CLAUSE_FROM).toBeGreaterThan(40 * BOUND);
  });

  test("a first cue inserted deep in a long clause after a cold parse reparses a few lines", () => {
    const [insertCue, type] = CUE_DEEP_IN_A_CLAUSE.steps;
    const base = getParser().parse(TEXT);
    const first = parseEdit(base, TEXT, insertCue!(TEXT));
    expect(span(first.tree)).toBeLessThan(BOUND);
    expectCold(first.tree, first.next);
    const second = parseEdit(first.tree, first.next, type!(first.next));
    expect(span(second.tree)).toBeLessThan(BOUND);
    expectCold(second.tree, second.next);
  });

  test("a cue inserted in a choice above the clause rejoins the clause's restart points a few lines on", () => {
    const base = getParser().parse(TEXT);
    const first = parseEdit(base, TEXT, CUE_IN_A_CHOICE.steps[0]!(TEXT));
    expect(span(first.tree)).toBeLessThan(BOUND);
    expectCold(first.tree, first.next);
  });

  test.each(CLAUSE_EDIT_SEEDS)("a random chain of edits through the clause's cues matches a cold parse at every step, seed %i (I-2093)", (seed) => {
    let text = TEXT;
    let tree = getParser().parse(text);
    for (const step of randomClauseEdits(seed).steps) {
      ({ tree, next: text } = parseEdit(tree, text, step(text)));
      expectCold(tree, text);
    }
  });

  test("an edit above the clause hands the tree the clause as one reused buffer instead of every node in it (I-2093)", () => {
    const text = EDIT_ABOVE_A_CLAUSE.source;
    const lead = text.slice(0, text.length - TEXT.length);
    const base = getParser().parse(text);
    const clauseRun = chunksOf(base).find((chunk) => chunk.from >= lead.length && chunk.run)?.run;
    expect(clauseRun?.members.length).toBeGreaterThan(CUES);
    const built = clauseRun.reused;
    const builtTree = built.tree;
    const { tree, next } = parseEdit(base, text, EDIT_ABOVE_A_CLAUSE.steps[0]!(text));
    expectCold(tree, next);
    const compiler = tree.prop(cachedCompilerProp) as any;
    const clauseNodes = chunksOf(tree)
      .filter((chunk) => chunk.from >= lead.length)
      .reduce((sum, chunk) => sum + chunk.nodeCount, 0);
    expect(clauseNodes).toBeGreaterThan(10000);
    expect(compiler.nodeCount).toBeLessThan(100);
    expect(compiler.reused.includes(built)).toBe(true);
    expect(built.tree).toBeDefined();
    expect(built.tree).toBe(builtTree);
  });

  test("a cold parse records a restart point at every line start inside the clause", () => {
    const chunks = chunksOf(getParser().parse(TEXT));
    const lineStarts = new Set<number>();
    for (let at = TEXT.indexOf("\n", CLAUSE_FROM) + 1; at > 0 && at < CLAUSE_TO; at = TEXT.indexOf("\n", at) + 1) {
      lineStarts.add(at);
    }
    const restartable = chunks.filter((chunk) => chunk.resume && lineStarts.has(chunk.from));
    expect(restartable.length).toBeGreaterThan(lineStarts.size * 0.9);
  });

  test("the clause's restart points share their frames, share a scope stack within each cue, and keep only what their lines hold", () => {
    const chunks = chunksOf(getParser().parse(TEXT)).filter(
      (chunk) => chunk.from > CLAUSE_FROM && chunk.from < CLAUSE_TO,
    );
    const resumes = chunks.filter((chunk) => chunk.resume).map((chunk) => chunk.resume);
    expect(resumes.length).toBeGreaterThan(3 * CUES);
    expect(new Set(resumes.map((resume) => resume.frames)).size).toBeLessThan(8);
    expect(new Set(resumes.map((resume) => resume.stack)).size).toBeLessThan(CUES + 8);
    for (const chunk of chunks) {
      expect(chunk.compiled.length).toBeLessThanOrEqual(Math.max(32, chunk.nodeCount * 8));
      expect(chunk.stack.entries.length).toBeLessThanOrEqual(48);
    }
  });
});

const NESTED = {
  name: "probe",
  scopeName: "source.probe",
  patterns: [{ include: "#Block" }],
  repository: { Block: { name: "block.probe", begin: "<", end: ">", patterns: [{ include: "#Block" }] } },
};

describe("a block reused as one subtree is built as Lezer builds its records (I-2093)", () => {
  test.each([
    [100, { Block: 100, Block_content: 100, Block_begin: 100 }],
    [1800, { Block: 1251, Block_content: 1252, Block_begin: 1800 }],
    [4000, { Block: 1251, Block_content: 1252, Block_begin: 4000 }],
  ])("nested %i deep over two lines", (depth, expected) => {
    const text = `${"<".repeat(depth)}\n${">".repeat(depth)}`;
    const tree = new TextmateGrammarParser(structuredClone(NESTED) as never).parse(text);
    const counts = { Block: 0, Block_content: 0, Block_begin: 0 };
    tree.iterate({
      enter: (node) => {
        if (node.name in counts) {
          counts[node.name as keyof typeof counts]++;
        }
      },
    });
    expect(counts).toEqual(expected);
  });

  test.each([
    [3000, { Block: 3000, Block_content: 2999, Block_begin: 3000 }],
    [4000, { Block: 4000, Block_content: 3999, Block_begin: 4000 }],
  ])("nested %i deep on one line", (depth, expected) => {
    const text = `${"<".repeat(depth)}${">".repeat(depth)}`;
    const tree = new TextmateGrammarParser(structuredClone(NESTED) as never).parse(text);
    const counts = { Block: 0, Block_content: 0, Block_begin: 0 };
    tree.iterate({
      enter: (node) => {
        if (node.name in counts) {
          counts[node.name as keyof typeof counts]++;
        }
      },
    });
    expect(counts).toEqual(expected);
  });
});
