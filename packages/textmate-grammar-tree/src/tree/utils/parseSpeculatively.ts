import { type ChangedRange, type Input, type Parser, type Tree, TreeFragment } from "@lezer/common";
import { cachedCompilerProp } from "../props/cachedCompilerProp";

export function parseSpeculatively<T>(
  parser: Parser,
  tree: Tree,
  change: ChangedRange,
  input: Input | string,
  read: (speculative: Tree) => T,
): T {
  const compiler = tree.prop(cachedCompilerProp);
  const epoch = (tree as { __compilerEpoch?: number }).__compilerEpoch;
  const reusable = !!compiler && compiler.reuseEpoch === epoch && !compiler.holdsSnapshot;
  const fragments = reusable ? TreeFragment.applyChanges(TreeFragment.addTree(tree), [change]) : [];
  try {
    return read(parser.parse(input, fragments));
  } finally {
    if (reusable && compiler.canRollBackTo(epoch)) compiler.rollback();
  }
}
