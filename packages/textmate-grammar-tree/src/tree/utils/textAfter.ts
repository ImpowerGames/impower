import type { Input, Tree } from "@lezer/common";

interface TextAfter {
  text: string;
  endsInput: boolean;
}

const textAfterTrees = new WeakMap<Tree, TextAfter>();

export function recordTextAfter(tree: Tree, input: Input, treeTo: number, readTo: number) {
  textAfterTrees.set(tree, {
    text: readTo > treeTo ? input.read(treeTo, readTo) : "",
    endsInput: Math.max(treeTo, readTo) >= input.length,
  });
}

export function unchangedTextAfter(tree: Tree, input: Input, treeTo: number): number | null {
  const { text, endsInput } = textAfterTrees.get(tree) ?? { text: "", endsInput: true };
  const readTo = treeTo + text.length;
  const unchanged =
    readTo <= input.length &&
    (!endsInput || readTo === input.length) &&
    (!text || input.read(treeTo, readTo) === text);
  return unchanged ? readTo : null;
}
