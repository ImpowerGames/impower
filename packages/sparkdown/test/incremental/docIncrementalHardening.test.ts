import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { getParser } from "../compiler/grammarSnapshot";
import {
  ABANDONED_BEFORE_A_TAIL_REWRITE,
  ABANDONED_PARSE,
  AFTER_AN_ABANDONED_PARSE,
  BLANK_LINE_RESTART,
  BRANCH_A,
  BRANCH_B,
  BRANCH_SOURCE,
  TAIL_EDITS,
  TAIL_REWRITE_THEN_GROW,
  TAIL_SOURCE,
  TRAILING_WHITESPACE_RESTART,
  WARMED_BACKSPACE,
  editFifthBodyLine,
} from "./editCases";
import { type Edit, applyEdit } from "./incremental";

const ESC = String.fromCharCode(27);
const ANSI = new RegExp(ESC + "\\[\\d+(?:;\\d+)*m", "g");
const strip = (s: string) => s.replace(ANSI, "");

let v = 0;
const doc = (text: string) =>
  new SparkdownDocument("file:///h.sd", "sparkdown", ++v, text);

const dump = (tree: Tree, text: string) => strip(printTree(tree, text));

function fragmentsFor(tree: Tree, edit: Edit) {
  let fragments = TreeFragment.addTree(tree);
  return TreeFragment.applyChanges(fragments, [
    {
      fromA: edit.from,
      toA: edit.to,
      fromB: edit.from,
      toB: edit.from + edit.insert.length,
    },
  ]);
}

function cachedCompiler(tree: Tree): any {
  return Object.values((tree as any).props ?? {}).find((c: any) => c?.packet);
}

function checkedReparse(
  name: string,
  tree: Tree,
  text: string,
  edit: Edit,
): { tree: Tree; text: string } {
  const parser = getParser();
  const newText = applyEdit(text, edit);
  const incTree = parser.parse(doc(newText) as any, fragmentsFor(tree, edit));
  const scratch = parser.parse(doc(newText) as any);
  expect(dump(incTree, newText), `${name}: incremental != scratch`).toBe(
    dump(scratch, newText),
  );
  const compiler = cachedCompiler(incTree);
  expect(compiler, `${name}: cached compiler`).toBeTruthy();
  expect(
    compiler.packet.last?.to,
    `${name}: packet must end exactly at the document end`,
  ).toBe(newText.length);
  expect(incTree.length, `${name}: tree length`).toBe(newText.length);
  return { tree: incTree, text: newText };
}

describe("hardening — edits at the document tail", () => {
  const base = TAIL_SOURCE;

  for (const c of TAIL_EDITS) {
    test(c.name + " stays byte-identical and keeps a healthy packet", () => {
      const parser = getParser();
      const tree = parser.parse(doc(base) as any);
      const r = checkedReparse(c.name, tree, base, c.edit(base));
      checkedReparse(
        c.name + " (chained mid-doc edit)",
        r.tree,
        r.text,
        editFifthBodyLine(r.text),
      );
    });
  }

  test("backspace at EOF after a warm-up edit (in-scope splits minted)", () => {
    const parser = getParser();
    const [warmUp, backspace, chained] = WARMED_BACKSPACE.steps;
    const tree0 = parser.parse(doc(base) as any);
    const warm = checkedReparse("warm-up", tree0, base, warmUp!(base));
    const r = checkedReparse(
      "post-warm backspace",
      warm.tree,
      warm.text,
      backspace!(warm.text),
    );
    checkedReparse("post-warm backspace (chained)", r.tree, r.text, chained!(r.text));
  });

  test("fragments-only continuation still reuses the whole packet (no truncation)", () => {
    const parser = getParser();
    const tree = parser.parse(doc(base) as any);
    const fragments = TreeFragment.addTree(tree);
    const tree2 = parser.parse(doc(base) as any, fragments);
    expect(dump(tree2, base)).toBe(dump(parser.parse(doc(base) as any), base));
    expect(cachedCompiler(tree2).packet.last?.to).toBe(base.length);
  });
});

describe("hardening — abandoned and branched parses", () => {
  const base = BRANCH_SOURCE;

  function startPartial(text: string, tree: Tree, edit: Edit) {
    const parser = getParser() as any;
    const newText = applyEdit(text, edit);
    const partial = parser.startParse(
      doc(newText) as any,
      fragmentsFor(tree, edit),
    );
    return { partial, newText };
  }

  for (const advances of [0, 1, 2, 5]) {
    test(`abandon after ${advances} advance(s), then reparse from the original tree`, () => {
      const parser = getParser();
      const tree = parser.parse(doc(base) as any);
      const [abandoned] = ABANDONED_PARSE.steps;
      const [other] = AFTER_AN_ABANDONED_PARSE.steps;
      const edit = abandoned!(base);
      const { partial } = startPartial(base, tree, edit);
      for (let i = 0; i < advances; i++) {
        if (partial.advance()) break;
      }
      const otherEdit = other!(base);
      const newText = applyEdit(base, otherEdit);
      const incTree = parser.parse(
        doc(newText) as any,
        fragmentsFor(tree, otherEdit),
      );
      expect(dump(incTree, newText)).toBe(
        dump(parser.parse(doc(newText) as any), newText),
      );
      expect(incTree.length).toBe(newText.length);
    });
  }

  test("branched parses: two sequential parses off the same tree both stay identical", () => {
    const parser = getParser();
    const tree = parser.parse(doc(base) as any);
    const [branchA, branchAAgain] = BRANCH_A.steps;
    const [branchB] = BRANCH_B.steps;
    const editA = branchA!(base);
    const editB = branchB!(base);
    const textA = applyEdit(base, editA);
    const treeA = parser.parse(doc(textA) as any, fragmentsFor(tree, editA));
    expect(dump(treeA, textA)).toBe(dump(parser.parse(doc(textA) as any), textA));
    const textB = applyEdit(base, editB);
    const treeB = parser.parse(doc(textB) as any, fragmentsFor(tree, editB));
    expect(dump(treeB, textB)).toBe(dump(parser.parse(doc(textB) as any), textB));
    const editA2 = branchAAgain!(textA);
    const textA2 = applyEdit(textA, editA2);
    const treeA2 = parser.parse(doc(textA2) as any, fragmentsFor(treeA, editA2));
    expect(dump(treeA2, textA2)).toBe(
      dump(parser.parse(doc(textA2) as any), textA2),
    );
  });

  test("stale-ahead resurrection sequence: abandon, tail-rewrite, then grow the doc", () => {
    const parser = getParser();
    const tree = parser.parse(doc(base) as any);
    const [abandoned] = ABANDONED_BEFORE_A_TAIL_REWRITE.steps;
    const { partial } = startPartial(base, tree, abandoned!(base));
    partial.advance();
    const [rewriteTail, grow] = TAIL_REWRITE_THEN_GROW.steps;
    const edit2 = rewriteTail!(base);
    const text2 = applyEdit(base, edit2);
    const tree2 = parser.parse(doc(text2) as any, fragmentsFor(tree, edit2));
    expect(dump(tree2, text2)).toBe(dump(parser.parse(doc(text2) as any), text2));
    const edit3 = grow!(text2);
    const text3 = applyEdit(text2, edit3);
    const tree3 = parser.parse(doc(text3) as any, fragmentsFor(tree2, edit3));
    expect(dump(tree3, text3)).toBe(dump(parser.parse(doc(text3) as any), text3));
    expect(cachedCompiler(tree3).packet.last?.to).toBe(text3.length);
  });
});

describe("hardening — mid-line restart window semantics", () => {
  test("trailing whitespace after a top-level `end` stays identical across an incremental restart", () => {
    const text = TRAILING_WHITESPACE_RESTART.source;
    const [first, second] = TRAILING_WHITESPACE_RESTART.steps;
    const parser = getParser();
    const tree = parser.parse(doc(text) as any);
    const r = checkedReparse("trailing-ws restart", tree, text, first!(text));
    checkedReparse("trailing-ws restart 2", r.tree, r.text, second!(r.text));
  });
});

describe("hardening — restart at a blank line inside open scopes", () => {
  test("a restart at a blank line keeps the line's newline record in the tree", () => {
    let text = BLANK_LINE_RESTART.source;
    let tree = getParser().parse(doc(text) as any);
    for (const [i, step] of BLANK_LINE_RESTART.steps.entries()) {
      const r = checkedReparse(`newline ${i + 1}`, tree, text, step(text));
      tree = r.tree;
      text = r.text;
    }
  });
});
