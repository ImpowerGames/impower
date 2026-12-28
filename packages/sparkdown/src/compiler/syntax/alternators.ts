import type { SyntaxNode } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { findChildByName } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { explicitRuleNames } from "./ruleNames";
import type { SparkdownNodeName } from "../types/documentTypes";

export const ALTERNATOR_CANDIDATES: ReadonlySet<string> = new Set(
  [
    "LuauConditionalAlternatorBlock",
    "LuauSequentialAlternatorBlock",
    "LuauConditionalAlternatorLineStart",
    "LuauSequentialAlternatorLineStart",
  ].flatMap(explicitRuleNames),
);

const ARMS: ReadonlySet<string> = new Set(
  explicitRuleNames("LuauAlternatorArms"),
);

const ARM_KEYS: SparkdownNodeName[] = ["LuauAlternatorAssignmentName", "LuauAlternatorKeyValue"];

const HEADS: ReadonlySet<string> = new Set(
  ["LuauAlternatorHead", "LuauAlternatorLineStartHead"].flatMap(explicitRuleNames),
);

export function alternatorArms<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  const content = findChildByName(node as unknown as LinkedNode, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (ARMS.has(child.name)) return child as NodeOf<N>;
  }
  return null;
}

export const armLevelsUnder = (separator: SyntaxNode): number =>
  getDescendent("LuauAlternatorAssignmentOperator", separator) ? 2 : 1;

export function headSeparator<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  const content = findChildByName(node as unknown as LinkedNode, `${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!HEADS.has(child.name)) continue;
    const end = findChildByName(child, `${child.name}_end`);
    for (let part = end?.firstChild ?? null; part; part = part.nextSibling) {
      const separator = findChildByName(part, "LuauAlternatorSeparator");
      if (separator) return separator as NodeOf<N>;
    }
  }
  return null;
}

export function alternatorHeadNodes(node: SyntaxNode): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!HEADS.has(child.name)) continue;
    const head = child.getChild(`${child.name}_content`);
    for (let part = head?.firstChild ?? null; part; part = part.nextSibling) nodes.push(part);
  }
  return nodes;
}

export function opensAlternator(node: SyntaxNodeLike): boolean {
  return !ALTERNATOR_CANDIDATES.has(node.name) || alternatorArms(node) !== null || headSeparator(node) !== null;
}

export const STORY_SETS: ReadonlySet<string> = new Set([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
]);

export const STORY_ALTERNATORS: ReadonlySet<string> = new Set([
  ...STORY_SETS,
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
]);

const STORY_ARMS: ReadonlySet<string> = new Set([
  "LuauSparkdownSingleLineAlternatorArms",
  "LuauSparkdownAlternatorArmLines",
]);

export const STORY_CONDITIONAL_HEAD = "LuauSparkdownConditionalAlternatorHead";

export function storyAlternatorArms(node: SyntaxNode): SyntaxNode | null {
  if (!STORY_SETS.has(node.name)) return null;
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (STORY_ARMS.has(child.name)) return child;
  }
  return null;
}

export function storyArmsContent(node: SyntaxNode): SyntaxNode | null {
  const arms = storyAlternatorArms(node);
  return arms ? arms.getChild(`${arms.name}_content`) : null;
}

export function armsContentOf(node: SyntaxNode): SyntaxNode | null {
  if (STORY_SETS.has(node.name)) return storyArmsContent(node);
  if (!ALTERNATOR_CANDIDATES.has(node.name)) return node.getChild(`${node.name}_content`);
  const arms = alternatorArms(node);
  return arms?.getChild(`${arms.name}_content`) ?? null;
}

export function armSeparators(node: SyntaxNode): SyntaxNode[] {
  const lead = ALTERNATOR_CANDIDATES.has(node.name) ? headSeparator(node) : null;
  return [
    ...(lead ? [lead] : []),
    ...(armsContentOf(node)?.getChildren("LuauAlternatorSeparator") ?? []),
  ];
}

export function alwaysRunsArm(candidate: SyntaxNode, text: string): boolean {
  const begin = candidate.getChild(`${candidate.name}_begin`);
  const words = begin ? getDescendents("LuauControlKeyword", begin).map(({ from, to }) => text.slice(from, to).trim()) : [];
  const separators = armSeparators(candidate);
  const last = words[words.length - 1];
  if (last === "match") {
    return separators.some((separator) => {
      const name = getDescendent("LuauAlternatorAssignmentName", separator);
      return !!name && text.slice(name.from, name.to).trim() === "other";
    });
  }
  if (last === "plural") return separators.some((separator) => !getDescendent(ARM_KEYS, separator));
  return last === "cycle" || last === "chain" || last === "shuffle";
}

export function isOneLineStorySet(node: SyntaxNode): boolean {
  if (node.name === "LuauSparkdownSingleLineSequentialAlternatorBlock") return true;
  return storyAlternatorArms(node)?.name === "LuauSparkdownSingleLineAlternatorArms";
}

export function candidateOfWord(keyword: SyntaxNode): SyntaxNode | null {
  let begin: SyntaxNode | null = keyword.parent;
  while (begin && /_begin_c\d+$/.test(begin.name)) begin = begin.parent;
  const rule = begin?.name.endsWith("_begin") ? begin.parent : null;
  return rule && ALTERNATOR_CANDIDATES.has(rule.name) ? rule : null;
}

export function namesValue(keyword: SyntaxNode): boolean {
  const candidate = candidateOfWord(keyword);
  return !!candidate && !opensAlternator(candidate);
}

const PRESERVE_WHITESPACE_ALTERNATOR_NAME_LIST: SparkdownNodeName[] = [
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
];
export const PRESERVE_WHITESPACE_ALTERNATOR_NAMES = nodeNameSet(
  PRESERVE_WHITESPACE_ALTERNATOR_NAME_LIST,
);

export const ALL_INLINE_ALTERNATOR_NAMES = nodeNameSet([
  ...PRESERVE_WHITESPACE_ALTERNATOR_NAME_LIST,
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorBlock",
]);

export function isInsideOneLineAlternator(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  names: Set<string>,
): boolean {
  for (let ancestor: SyntaxNode | null = node; ancestor; ancestor = ancestor.parent) {
    if (!(names.has(ancestor.name) || isOneLineStorySet(ancestor)) || !opensAlternator(ancestor)) continue;
    const span = read(ancestor.from, ancestor.to);
    if (span.includes("\n")) continue;
    return true;
  }
  return false;
}

const VALUE_SETS = nodeNameSet(["LuauSequentialAlternatorBlock", "LuauConditionalAlternatorBlock"]);

export function isInOneLineValueSet(node: SyntaxNode, read: (from: number, to: number) => string): boolean {
  for (let set: SyntaxNode | null = node; set; set = set.parent) {
    if (ALTERNATOR_CANDIDATES.has(set.name) || STORY_ALTERNATORS.has(set.name)) {
      return VALUE_SETS.has(set.name) && !read(set.from, set.to).includes("\n");
    }
  }
  return false;
}

const CHOOSE_BLOCK = "LuauSparkdownChooseBlock";
const CHOOSE_CONTENT = "LuauSparkdownChooseBlock_content";
const THEN_CLAUSE = "LuauSparkdownChooseThenClause";
const CHOICE = "Choice";
const LABEL = "LabelAnchor";
const FUNCTION = "LuauFunctionDefinition";
const ARM_SEPARATOR = "LuauAlternatorSeparator";
const BRANCHES: ReadonlySet<string> = new Set([
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
]);

export const keepsItsOptions = (node: SyntaxNodeLike): boolean =>
  node.name === CHOOSE_BLOCK || node.name === FUNCTION;

export const holdsMenuOption = (node: SyntaxNodeLike): boolean => {
  if (keepsItsOptions(node)) {
    return false;
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === CHOICE || holdsMenuOption(child)) {
      return true;
    }
  }
  return false;
};

export const endsOptionBody = (next: SyntaxNodeLike): boolean =>
  next.name === CHOICE ||
  next.name === THEN_CLAUSE ||
  next.name === ARM_SEPARATOR ||
  BRANCHES.has(next.name) ||
  holdsMenuOption(next);

const gather = (parent: SyntaxNode, options: SyntaxNode[]): void => {
  let afterOption = false;
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.name === THEN_CLAUSE) {
      return;
    }
    if (child.name === CHOICE) {
      options.push(child);
      afterOption = true;
    } else if (child.name === ARM_SEPARATOR) {
      afterOption = false;
    } else if (BRANCHES.has(child.name)) {
      gather(child, options);
    } else if (child.name === FUNCTION) {
      continue;
    } else if (child.name === CHOOSE_BLOCK) {
      if (!afterOption) {
        options.push(...chooseOptions(child));
      }
    } else if (!afterOption || holdsMenuOption(child)) {
      afterOption = false;
      gather(child, options);
    }
  }
};

export const chooseOptions = (block: SyntaxNode): SyntaxNode[] => {
  const options: SyntaxNode[] = [];
  const content = block.getChild(CHOOSE_CONTENT);
  if (content) {
    gather(content, options);
  }
  return options;
};

export const holdsOption = (
  options: readonly SyntaxNode[],
  node: { from: number; to: number },
): boolean => {
  let lo = 0;
  let hi = options.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (options[mid]!.from < node.from) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const first = options[lo];
  return first !== undefined && first.to <= node.to;
};

export const labelsBeforeNextBlockOption = (
  option: SyntaxNode,
): { labels: SyntaxNode[]; next: SyntaxNode } | null => {
  if (option.parent?.name === CHOOSE_CONTENT) {
    return null;
  }
  const labels: SyntaxNode[] = [];
  for (let next = option.nextSibling; next; next = next.nextSibling) {
    if (endsOptionBody(next)) {
      const offersOption = !BRANCHES.has(next.name) && (next.name === CHOICE || holdsMenuOption(next));
      return offersOption ? { labels, next } : null;
    }
    if (next.name === LABEL) {
      labels.push(next);
    }
  }
  return null;
};

export const optionBodyEnd = (choice: SyntaxNode): number => {
  for (let next = choice.nextSibling; next; next = next.nextSibling) {
    if (endsOptionBody(next)) {
      return next.from;
    }
  }
  return choice.parent?.to ?? choice.to;
};
