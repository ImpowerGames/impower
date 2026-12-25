import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import type { ScriptAlternator } from "../types/programAddress";
import { ALTERNATOR_CANDIDATES, armSeparators } from "./alternators";
import { nodeNameSet } from "./ruleNames";

interface ScriptText {
  read(from: number, to: number): string;
  offsetAt(position: { line: number; character: number }): number;
  lineAt(offset: number): number;
}

interface ParsedScripts {
  get(uri: string): ScriptText | undefined;
  tree(uri: string): Tree | undefined;
}

const STORY_ALTERNATORS = nodeNameSet([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
]);

const SPACING = /Comment|Newline$|Whitespace$/;

const headOf = (
  node: SyntaxNode,
  firstArm: number,
  document: ScriptText,
): string => {
  const begin = node.getChild(`${node.name}_begin`);
  const keywords = begin ? getDescendents("LuauControlKeyword", begin) : [];
  const first = keywords[0];
  const last = keywords[keywords.length - 1];
  if (!first || !last) {
    return "";
  }
  let to = last.to;
  node.cursor().iterate((part) => {
    if (
      part.from >= firstArm ||
      part.from === part.to ||
      SPACING.test(part.name)
    ) {
      return false;
    }
    if (!part.node.firstChild) {
      to = Math.max(to, part.to);
    }
    return true;
  });
  return document.read(first.from, to).trim().replace(/\s+/g, " ");
};

export const alternatorAt = (
  scripts: ParsedScripts,
  uri: string,
  line: number,
  column: number,
): ScriptAlternator | undefined => {
  const document = scripts.get(uri);
  const tree = document && scripts.tree(uri);
  if (!tree) {
    return undefined;
  }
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
