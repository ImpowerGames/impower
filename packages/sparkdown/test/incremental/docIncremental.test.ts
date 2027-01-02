import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { getParser } from "../compiler/grammarSnapshot";
import {
  ALTERNATING_ENDS,
  DEPTH_CHANGE_EDITS,
  IN_BLOCK_EDITS,
  IN_BLOCK_SOURCE,
  TYPING_BURST,
  WARMED_BLOCK_EDIT,
  editMiddleBodyLine,
} from "./editCases";
import { type Edit, applyEdit, reparsedSpan } from "./incremental";

const ESC = String.fromCharCode(27);
const ANSI = new RegExp(ESC + "\\[\\d+(?:;\\d+)*m", "g");
const stripAnsi = (s: string) => s.replace(ANSI, "");

let docVersion = 0;
function doc(text: string): SparkdownDocument {
  return new SparkdownDocument(
    "file:///inc.sd",
    "sparkdown",
    ++docVersion,
    text,
  );
}

function dump(tree: Tree, text: string): string {
  return stripAnsi(printTree(tree, text));
}

function fragmentsFor(tree: Tree, edit: Edit) {
  return TreeFragment.applyChanges(TreeFragment.addTree(tree), [
    {
      fromA: edit.from,
      toA: edit.to,
      fromB: edit.from,
      toB: edit.from + edit.insert.length,
    },
  ]);
}

function docEditAndReparse(text: string, edit: Edit) {
  const parser = getParser();
  const fullTree = parser.parse(doc(text) as any);
  const newText = applyEdit(text, edit);
  const incTree = parser.parse(doc(newText) as any, fragmentsFor(fullTree, edit));
  return { newText, incTree, span: reparsedSpan(incTree) };
}

function expectIdentical(
  name: string,
  newText: string,
  incTree: Tree,
) {
  const parser = getParser();
  const incStr = dump(incTree, newText);
  const scratchDocStr = dump(parser.parse(doc(newText) as any), newText);
  const scratchStr = dump(parser.parse(newText), newText);
  expect(incStr, `${name}: incremental != scratch (doc input)`).toBe(
    scratchDocStr,
  );
  expect(incStr, `${name}: incremental != scratch (string input)`).toBe(
    scratchStr,
  );
}

describe("doc-input incremental — in-block edits", () => {
  const text = IN_BLOCK_SOURCE;

  for (const c of IN_BLOCK_EDITS) {
    test(c.name, () => {
      const r = docEditAndReparse(text, c.edit(text));
      expectIdentical(c.name, r.newText, r.incTree);
    });
  }

  test("mid-block edit restarts from a mid-block line boundary (boundedness)", () => {
    const parser = getParser();
    const [warmUp, editAfter] = WARMED_BLOCK_EDIT.steps;
    const fullTree = parser.parse(doc(text) as any);
    const warmupEdit = warmUp!(text);
    const warmText = applyEdit(text, warmupEdit);
    const warmTree = parser.parse(doc(warmText) as any, fragmentsFor(fullTree, warmupEdit));
    expectIdentical("warm-up", warmText, warmTree);

    const edit = editAfter!(warmText);
    const newText = applyEdit(warmText, edit);
    const incTree = parser.parse(doc(newText) as any, fragmentsFor(warmTree, edit));
    expectIdentical("boundedness", newText, incTree);

    const blockFrom = newText.indexOf("  then\n    label greeting");
    const blockTo = newText.indexOf("  end", blockFrom) + "  end".length;
    const blockLen = blockTo - blockFrom;
    const span = reparsedSpan(incTree);
    const spanLen = span ? span.to - span.from : newText.length;
    // eslint-disable-next-line no-console
    console.log(
      `[doc-incremental] reparsed=${spanLen} chars; block=${blockLen}; span/block=${(spanLen / blockLen).toFixed(2)}`,
    );
    expect(spanLen).toBeLessThan(blockLen);
    expect(span).not.toBeNull();
    expect(span!.from).toBeGreaterThan(blockFrom);
  });
});

describe("doc-input incremental — depth-change edits", () => {
  for (const c of DEPTH_CHANGE_EDITS) {
    test(c.name, () => {
      const r = docEditAndReparse(c.source, c.edit(c.source));
      expectIdentical(c.name, r.newText, r.incTree);
    });
  }
});

describe("doc-input incremental — no-op continuation parses", () => {
  test("a fragments-only reparse (no edit) reuses the whole packet without truncating it", () => {
    const parser = getParser();
    const text = IN_BLOCK_SOURCE;
    const tree = parser.parse(doc(text) as any);
    const fragments = TreeFragment.addTree(tree);
    const tree2 = parser.parse(doc(text) as any, fragments);
    expect(dump(tree2, text)).toBe(dump(parser.parse(doc(text) as any), text));
    const cached: any = Object.values((tree2 as any).props ?? {}).find(
      (v: any) => v && v.packet,
    );
    expect(cached, "tree2 should carry a cached compiler").toBeTruthy();
    expect(cached.packet.last?.to).toBe(text.length);
    const edit = editMiddleBodyLine(text);
    const newText = applyEdit(text, edit);
    const incTree = parser.parse(doc(newText) as any, fragmentsFor(tree2, edit));
    expectIdentical("post-continuation edit", newText, incTree);
  });
});

describe("doc-input incremental — sequential edits", () => {
  test("a typing burst inside a large block stays byte-identical", () => {
    const parser = getParser();
    let text = TYPING_BURST.source;
    let tree = parser.parse(doc(text) as any);
    for (const step of TYPING_BURST.steps) {
      const edit = step(text);
      const newText = applyEdit(text, edit);
      tree = parser.parse(doc(newText) as any, fragmentsFor(tree, edit));
      text = newText;
    }
    expectIdentical("typing burst", text, tree);
  });

  test("edits at alternating ends of the document", () => {
    const parser = getParser();
    let text = ALTERNATING_ENDS.source;
    let tree = parser.parse(doc(text) as any);
    for (const step of ALTERNATING_ENDS.steps) {
      const edit = step(text);
      const newText = applyEdit(text, edit);
      tree = parser.parse(doc(newText) as any, fragmentsFor(tree, edit));
      text = newText;
      expectIdentical("alternating edit", text, tree);
    }
  });
});
