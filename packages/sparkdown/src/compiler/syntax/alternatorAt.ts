import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownNodeName } from "../types/documentTypes";
import type { ScriptAlternator } from "../types/programAddress";
import { ALTERNATOR_CANDIDATES, armSeparators } from "./alternators";
import { nodeNameSet } from "./ruleNames";

const STORY_ALTERNATORS = nodeNameSet([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
]);

const CONDITIONS: SparkdownNodeName[] = [
  "LuauConditionalAlternatorCondition",
  "LuauSparkdownExplicitConditionalAlternatorCondition",
];

const headOf = (
  node: SyntaxNode,
  firstArm: number,
  document: SparkdownDocument,
): string => {
  const begin = node.getChild(`${node.name}_begin`);
  const keywords = begin ? getDescendents("LuauControlKeyword", begin) : [];
  const first = keywords[0];
  const last = keywords[keywords.length - 1];
  if (!first || !last) {
    return "";
  }
  const condition = getDescendent(CONDITIONS, node);
  const to =
    condition && condition.to <= firstArm
      ? Math.max(last.to, condition.to)
      : last.to;
  return document.read(first.from, to).trim().replace(/\s+/g, " ");
};

export const alternatorAt = (
  document: SparkdownDocument,
  tree: Tree,
  line: number,
  column: number,
): ScriptAlternator | undefined => {
  const offset = document.offsetAt({ line, character: column });
  let node: SyntaxNode | null = tree.resolveInner(offset, 1);
  while (
    node &&
    !(
      node.from === offset &&
      (STORY_ALTERNATORS.has(node.name) || ALTERNATOR_CANDIDATES.has(node.name))
    )
  ) {
    node = node.parent;
  }
  const separators = node ? armSeparators(node) : [];
  const [first] = separators;
  if (!node || !first) {
    return undefined;
  }
  const lineOf = (from: number, to: number) => {
    const text = document.read(from, to);
    return document.lineAt(from + text.length - text.trimStart().length);
  };
  return {
    head: headOf(node, first.from, document),
    line: lineOf(node.from, node.to),
    arms: separators.map((separator) => lineOf(separator.from, separator.to)),
  };
};
