import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { getParser } from "../compiler/grammarSnapshot";
import {
  ROOMS as TEXT,
  ROOM_CUE_THEN_TYPED,
  ROOM_DISCARDED,
  ROOM_SCENES,
  ROOM_TYPED,
  ROOM_TYPED_FROM_A_STALE_BASE,
  roomScene,
} from "./editCases";
import { applyEdit, type Edit, reparsedSpan } from "./incremental";

const BOUND = 2 * roomScene(ROOM_SCENES / 2).length;

const [typed] = ROOM_TYPED.steps;
const [discarded] = ROOM_DISCARDED.steps;
const [cue, typedAfterCue] = ROOM_CUE_THEN_TYPED.steps;
const [typedFromAStaleBase] = ROOM_TYPED_FROM_A_STALE_BASE.steps;

function parseEdit(base: Tree, text: string, edit: Edit) {
  const next = applyEdit(text, edit);
  const fragments = TreeFragment.applyChanges(TreeFragment.addTree(base), [
    { fromA: edit.from, toA: edit.to, fromB: edit.from, toB: edit.from + edit.insert.length },
  ]);
  const tree = getParser().parse(next, fragments);
  return { tree, next };
}

function span(tree: Tree): number {
  const reparsed = reparsedSpan(tree);
  expect(reparsed).not.toBeNull();
  return reparsed!.to - reparsed!.from;
}

function reuses(tree: Tree, base: Tree): boolean {
  return tree.prop(cachedCompilerProp) === base.prop(cachedCompilerProp);
}

function expectCold(tree: Tree, text: string) {
  expect(printTree(tree, text)).toBe(printTree(getParser().parse(text), text));
}

describe("incremental fragment reuse (#2028)", () => {
  test("the fixture's edited block is a small part of the document", () => {
    expect(BOUND * 8).toBeLessThan(TEXT.length);
  });

  test("a second state parsed from the same base reuses fragments", () => {
    const base = getParser().parse(TEXT);
    parseEdit(base, TEXT, cue!(TEXT));
    const second = parseEdit(base, TEXT, typed!(TEXT));
    expect(reuses(second.tree, base), "the second state reuses the base's compiler").toBe(true);
    expect(span(second.tree)).toBeLessThan(BOUND);
    expectCold(second.tree, second.next);
  });

  test("the base's next parse after a discarded state reuses fragments and stays editable", () => {
    const base = getParser().parse(TEXT);
    parseEdit(base, TEXT, discarded!(TEXT));
    const adopted = parseEdit(base, TEXT, cue!(TEXT));
    expect(reuses(adopted.tree, base), "the next parse reuses the base's compiler").toBe(true);
    expect(span(adopted.tree)).toBeLessThan(BOUND);
    expectCold(adopted.tree, adopted.next);
    const after = parseEdit(adopted.tree, adopted.next, typedAfterCue!(adopted.next));
    expect(span(after.tree)).toBeLessThan(BOUND);
    expectCold(after.tree, after.next);
  });

  test("a sibling parsed while an earlier parse from the same base is unfinished leaves both trees intact", () => {
    const base = getParser().parse(TEXT);
    const edit = cue!(TEXT);
    const firstText = applyEdit(TEXT, edit);
    const first = getParser().startParse(
      firstText,
      TreeFragment.applyChanges(TreeFragment.addTree(base), [
        { fromA: edit.from, toA: edit.to, fromB: edit.from, toB: edit.from + edit.insert.length },
      ]),
    );
    expect(first.advance()).toBeNull();
    const second = parseEdit(base, TEXT, typed!(TEXT));
    expectCold(second.tree, second.next);
    let firstTree: Tree | null = null;
    while (!firstTree) {
      firstTree = first.advance();
    }
    expectCold(firstTree, firstText);
  });

  test("a state two generations back is no longer reusable and parses cold", () => {
    const base = getParser().parse(TEXT);
    const child = parseEdit(base, TEXT, cue!(TEXT));
    parseEdit(child.tree, child.next, typedAfterCue!(child.next));
    const stale = parseEdit(base, TEXT, typedFromAStaleBase!(TEXT));
    expect(reuses(stale.tree, base), "the stale base parses with a new compiler").toBe(false);
    expectCold(stale.tree, stale.next);
  });
});
