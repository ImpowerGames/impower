import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode, Tree } from "@lezer/common";
import { findOwnDeclarationName } from "./luauTreeHelpers";
import type { SparkdownNodeName } from "../types/documentTypes";
import { ALTERNATOR_CANDIDATES, opensAlternator } from "./alternators";
import { ancestorMatching, childrenOf, firstEndingAtOrAfter, innermostNodeAt, isTopLevelNode, nodeAfter, topLevelNodes } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { isExplicitRuleName } from "./ruleNames";
import { TRAILING_STATEMENT_NAMES } from "./declarations";
import { VARIABLE_DEFINITION_NAMES } from "./declarations";
import { isDefineMemberContent } from "./defineSyntax";

type Node = GrammarSyntaxNode<SparkdownNodeName>;

export type LocalScope = { from: number; to: number };

const LOCAL_ONLY: ReadonlySet<string> = new Set(["local"]);
const LOCAL_OR_CONST: ReadonlySet<string> = new Set(["local", "const"]);

export const LOCAL_SCOPE_NODES = {
  functionLike: nodeNameSet(["LuauFunctionDefinition", "LuauMethodDefinition", "LuauFunctionTypeDeclaration"]),
  parameterOwners: nodeNameSet([
    "LuauFunctionDefinition",
    "LuauMethodDefinition",
    "LuauFunctionTypeDeclaration",
    "LuauComponent",
    "Scene",
    "Branch",
  ]),
  sections: nodeNameSet(["Scene", "Branch"]),
  constScopes: nodeNameSet([
    "LuauFunctionDefinition",
    "LuauMethodDefinition",
    "LuauFunctionTypeDeclaration",
    "LuauSparkleHandlerClosure",
  ]),
  rootNames: nodeNameSet(["LuauVariableName", "LuauFunctionName", "LuauStdLibConstants", "LuauStdLibGlobals"]),
  forLoopContents: nodeNameSet([
    "LuauForLoop_content",
    "LuauSparkdownForLoop_content",
    "LuauSparkdownExplicitLoop_content",
    "LuauSparkleBlockFor_content",
  ]),
  forConditions: nodeNameSet(["LuauForCondition", "LuauSparkdownExplicitLoopCondition"]),
  forElses: nodeNameSet(["LuauSparkleBlockElse"]),
  repeatLoops: nodeNameSet(["LuauRepeatLoop", "LuauSparkdownRepeatLoop", "LuauSparkdownExplicitRepeatLoop"]),
  untilConditions: nodeNameSet(["LuauUntilCondition"]),
  eventHandlers: nodeNameSet([
    "LuauSparkleHandlerClosure",
    "LuauEventAttribute_content",
    "LuauSparkleEventHandler",
    "LuauSparkleEventParenAttribute_content",
  ]),
  eventParameters: new Set(["event"]),
};

export const insideConstScope = (node: { parent?: unknown } | undefined): boolean =>
  ancestorMatching(node, LOCAL_SCOPE_NODES.constScopes, Infinity) !== null;

export const localModifiers = (node: { parent?: unknown } | undefined): ReadonlySet<string> =>
  insideConstScope(node) ? LOCAL_OR_CONST : LOCAL_ONLY;

export const LUAU_BLOCKS = nodeNameSet([
  "LuauFunctionBody",
  "LuauFunctionDefinition",
  "LuauMethodDefinition",
  "LuauSparkleHandlerClosure",
  "LuauDefine",
  "LuauDoBlock",
  "LuauIfBlock",
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauForLoop",
  "LuauWhileLoop",
  "LuauRepeatLoop",
  "LuauConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorLineStart",
  "LuauSequentialAlternatorLineStart",
  "LuauSparkdownDoBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitElseifBlock",
  "LuauSparkdownExplicitElseBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
]);

const LUAU_BRANCHES = nodeNameSet([
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauAlternatorSeparator",
  "LuauSparkdownExplicitElseifBlock",
  "LuauSparkdownExplicitElseBlock",
]);

const REPEAT_LOOPS = LOCAL_SCOPE_NODES.repeatLoops;

const UNION_LINE_BRIDGE: ReadonlySet<string> = new Set([
  "Newline",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
  "LuauTypeTrailingBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
  "LuauTypeTrailingBlockCommentClose",
]);

const FUNCTION_PARAMETERS = nodeNameSet(["LuauFunctionParameters"]);
const FUNCTION_DEFINITIONS = nodeNameSet(["LuauFunctionDefinition"]);
const PARAMETER_LIST_OWNERS = new Set([
  ...LOCAL_SCOPE_NODES.parameterOwners,
  ...nodeNameSet(["LuauExternalDeclaration"]),
]);

const sectionEnds = new WeakMap<Tree, readonly number[]>();

const sectionEndsOf = (tree: Tree): readonly number[] => {
  let ends = sectionEnds.get(tree);
  if (!ends) {
    const nodes = topLevelNodes(tree);
    let open = 0;
    const inSection = nodes.map(({ name }) => {
      const inside = open > 0;
      if (LOCAL_SCOPE_NODES.sections.has(name)) open += 1;
      else if (name === "LuauEndKeyword") open = Math.max(0, open - 1);
      return inside;
    });
    const found = new Array<number>(nodes.length);
    let outerEnd = tree.length;
    let closers: number[] = [];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const { name, from } = nodes[i]!;
      found[i] = inSection[i] ? closers.at(-1) ?? outerEnd : tree.length;
      if (name === "Scene") {
        outerEnd = from;
        closers = [];
      } else if (name === "Branch") {
        closers.pop();
      } else if (name === "LuauEndKeyword") {
        closers.push(from);
      }
    }
    ends = found;
    sectionEnds.set(tree, ends);
  }
  return ends;
};

const getSectionEnd = (tree: Tree, definition: Node): number =>
  sectionEndsOf(tree)[firstEndingAtOrAfter(topLevelNodes(tree), definition.from + 1)] ?? tree.length;

const branchLists = new WeakMap<SyntaxNode, readonly SyntaxNode[]>();

const nextBranchStart = (parent: SyntaxNode, offset: number): number | undefined => {
  let branches = branchLists.get(parent);
  if (!branches) {
    branches = childrenOf(parent).filter((child) => LUAU_BRANCHES.has(child.name));
    branchLists.set(parent, branches);
  }
  return branches[firstEndingAtOrAfter(branches, offset + 1)]?.from;
};

const localScopeStart = (
  definition: Node,
  name: Node,
  type: "var" | "function",
  read: (from: number, to: number) => string,
): number => {
  if (type === "function") return name.to;
  const text = read(definition.from, definition.to);
  const trimmed = text.trimEnd();
  const lastPart = definition.getChild(`${definition.name}_content`)?.lastChild;
  const operation = lastPart?.getChild(`${lastPart.name}_content`)?.lastChild;
  const valueLineBreak = operation?.getChild(`${operation.name}_content`)?.lastChild?.name === "LuauAssignmentLineBreak";
  let start = !valueLineBreak && text.slice(trimmed.length).includes("\n")
    ? definition.from + trimmed.length
    : definition.to;
  for (let next = nodeAfter(definition); next; next = nodeAfter(next)) {
    if (next.name === "LuauTypeOperatorLineContinuation") {
      const lineText = read(next.from, next.to);
      const lineTrimmed = lineText.trimEnd();
      start = lineText.slice(lineTrimmed.length).includes("\n")
        ? next.from + lineTrimmed.length
        : next.to;
    } else if (!UNION_LINE_BRIDGE.has(next.name)) {
      break;
    }
  }
  const content = definition.getChild(`${definition.name}_content`);
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (
      TRAILING_STATEMENT_NAMES.has(child.name) &&
      !(child.name === "LuauFunctionDefinition" && !findOwnDeclarationName(child))
    ) {
      return child.from;
    }
  }
  return start;
};

const localScopeEnd = (
  tree: Tree,
  definition: Node,
  type: "var" | "function",
): number => {
  let to: number | undefined;
  let block: Node | null = definition;
  for (; block; block = block.parent as Node | null) {
    if (
      LUAU_BLOCKS.has(block.name) &&
      !(type === "function" && block === definition) &&
      !(ALTERNATOR_CANDIDATES.has(block.name) && !opensAlternator(block))
    ) {
      break;
    }
    if (!isTopLevelNode(block)) to ??= nextBranchStart(block.parent!, block.to);
  }
  if (!block) return getSectionEnd(tree, definition);
  if (REPEAT_LOOPS.has(block.name)) {
    let after = nodeAfter(block);
    while (after && (after.name === "Newline" || after.name.endsWith("Whitespace"))) {
      after = nodeAfter(after);
    }
    if (after && isExplicitRuleName(after.name, "LuauUntilCondition")) {
      to = after.to;
    }
  }
  return to ?? block.to;
};

export const getLocalScope = (
  tree: Tree,
  from: number,
  read: (from: number, to: number) => string,
  inCursorScript: boolean,
  type: "var" | "function",
  modifiers: ReadonlySet<string> = LOCAL_ONLY,
): LocalScope | null | undefined => {
  const name = innermostNodeAt(tree, from) as Node;
  const definition: Node | null = ancestorMatching(
    name,
    type === "function" ? FUNCTION_DEFINITIONS : VARIABLE_DEFINITION_NAMES,
  );
  if (!definition) return undefined;
  if (type === "function" && isDefineMemberContent(definition.parent)) return null;
  const modifierRoot = type === "function"
    ? definition.getChild("LuauFunctionDefinition_begin") as Node | null
    : definition;
  const modifier = modifierRoot && getDescendent("LuauScopeModifier", modifierRoot);
  if (!modifier || !modifiers.has(read(modifier.from, modifier.to).trim())) {
    return undefined;
  }
  if (!inCursorScript) return null;
  return {
    from: localScopeStart(definition, name, type, read),
    to: localScopeEnd(tree, definition, type),
  };
};

export const getParameterScope = (
  tree: Tree,
  from: number,
  read: (from: number, to: number) => string,
  inCursorScript: boolean,
): LocalScope | null | undefined => {
  const name = innermostNodeAt(tree, from) as Node;
  const parameters: Node | null = ancestorMatching(name, FUNCTION_PARAMETERS);
  const owner: Node | null = ancestorMatching(parameters ?? undefined, PARAMETER_LIST_OWNERS);
  if (!parameters || !owner || LOCAL_SCOPE_NODES.sections.has(owner.name)) {
    return undefined;
  }
  const content = owner.getChild(`${owner.name}_content`);
  if (!inCursorScript || !content || owner.name === "LuauExternalDeclaration") {
    return null;
  }
  if (owner.name === "LuauComponent") {
    const braces = content.getChild("LuauSparkleBraceBody")?.getChild("LuauSparkleBraceBody_content");
    return braces ? { from: braces.from, to: braces.to } : null;
  }
  const returnType = content.getChild("LuauFunctionReturnType");
  const headerEnd = returnType
    ? returnType.from + read(returnType.from, returnType.to).trimEnd().length
    : parameters.to;
  const body = content.getChild("LuauFunctionBody");
  return body
    ? { from: Math.min(body.from, headerEnd), to: body.to }
    : { from: headerEnd, to: content.to };
};
