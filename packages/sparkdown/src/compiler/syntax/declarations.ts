import type { SyntaxNode } from "@lezer/common";
import type { NodeOf, SyntaxNodeLike, LinkedNode } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { ancestorMatching, findChildByName, nodeAfter, statementPlace } from "./cstTraversal";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { endsItsLine, propertyAssignment, propertyKeyNode } from "./defineSyntax";
import { isExplicitRuleName, nodeNameSet, REASSIGNMENT_NAMES } from "./ruleNames";
import { endsLine, soleVariableName } from "./luauTreeHelpers";

export const TOP_LEVEL_STATEMENT_MESSAGE =
  "statement must be inside a scene or branch; the top level holds declarations only";

const DECLARATIONS = nodeNameSet([
  "Run",
  "LuauDefine",
  "LuauLayout",
  "LuauScreen",
  "LuauComponent",
  "LuauExternalDeclaration",
  "LuauDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
]);

const FUNCTIONS = nodeNameSet([
  "LuauFunctionDefinition",
  "LuauFunctionAttributes",
]);

export const EXPLICIT = nodeNameSet(["LuauSparkdownExplicitStatement"]);

const ATTRIBUTES = nodeNameSet(["LuauAttribute", "LuauAttributeList"]);

const SEPARATORS =nodeNameSet(["LuauSemicolonSeparator"]);

export const FLOWS = nodeNameSet(["Scene", "Branch"]);

const STRUCTURE = nodeNameSet(["LuauEndKeyword", "Include", "FrontMatter"]);

export function statementsOutsideFlows(nodes: readonly SyntaxNode[]): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  let depth = 0;
  for (const node of nodes) {
    if (FLOWS.has(node.name)) {
      depth += 1;
    } else if (node.name === "LuauEndKeyword") {
      depth = Math.max(0, depth - 1);
    } else if (
      depth === 0 &&
      !STRUCTURE.has(node.name) &&
      !node.name.endsWith("Comment")
    ) {
      found.push(node);
    }
  }
  return found;
}

export function topLevelStatements(
  nodes: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): Map<number, boolean> {
  return new Map(statementsOutsideFlows(nodes).map((node) => [node.from, declares(node, read)]));
}

export function insideFlow(topLevelNode: SyntaxNode): boolean {
  const { nodes, index } = statementPlace(topLevelNode);
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const node = nodes[i]!;
    if (node.name === "LuauEndKeyword") {
      depth -= 1;
    } else if (FLOWS.has(node.name)) {
      depth += 1;
      if (depth > 0) return true;
    }
  }
  return false;
}

export function sceneStatementsAfterBranches(
  nodes: readonly SyntaxNode[],
): number[] {
  const found: number[] = [];
  let depth = 0;
  let afterBranch = false;
  for (const node of nodes) {
    if (node.name === "Scene") {
      if (depth === 0) {
        afterBranch = false;
      }
      depth += 1;
    } else if (node.name === "Branch") {
      if (depth === 1) {
        afterBranch = true;
      }
      depth += 1;
    } else if (node.name === "LuauEndKeyword") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 1 && afterBranch) {
      found.push(node.from);
    }
  }
  return found;
}

export function runnableTopLevelRuns(
  nodes: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): { from: number; to: number }[] {
  const runs: { from: number; to: number }[] = [];
  let run: { from: number; to: number } | undefined;
  let depth = 0;
  for (const node of nodes) {
    if (FLOWS.has(node.name)) {
      depth += 1;
      run = undefined;
    } else if (node.name === "LuauEndKeyword") {
      depth = Math.max(0, depth - 1);
      run = undefined;
    } else if (
      depth > 0 ||
      node.name === "Newline" ||
      node.name.endsWith("Whitespace") ||
      node.name.endsWith("Comment")
    ) {
      continue;
    } else if (STRUCTURE.has(node.name) || !runsWholly(node, read)) {
      run = undefined;
    } else if (run) {
      run.to = node.to;
    } else {
      run = { from: node.from, to: node.to };
      runs.push(run);
    }
  }
  return runs;
}

const runsWholly = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): boolean => {
  if (EXPLICIT.has(node.name)) {
    const content = childEndingWith(node, "_content");
    const marked = content ? statementsOf(content) : [];
    return marked.every((statement) => runsWholly(statement, read));
  }
  return !declares(node, read);
};

export const declares = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): boolean => {
  if (DECLARATIONS.has(node.name)) {
    return true;
  }
  if (EXPLICIT.has(node.name)) {
    const content = childEndingWith(node, "_content");
    const marked = content ? statementsOf(content) : [];
    return marked.length > 0 && marked.every((statement) => declares(statement, read));
  }
  if (FUNCTIONS.has(node.name)) {
    return scopeOf(node, read) !== "local";
  }
  if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
    const scope = scopeOf(node, read);
    return scope === "store" || scope === "const";
  }
  return false;
};

export const childEndingWith = <N extends SyntaxNodeLike>(node: N, suffix: string): NodeOf<N> | undefined => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name.endsWith(suffix)) {
      return child as NodeOf<N>;
    }
  }
  return undefined;
};

export const statementsOf = (content: SyntaxNode): SyntaxNode[] => {
  const statements: SyntaxNode[] = [];
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (
      !SEPARATORS.has(child.name) &&
      !isTrivia(child) &&
      !(ATTRIBUTES.has(child.name) && leadsToFunction(child))
    ) {
      statements.push(child);
    }
  }
  return statements;
};

export const unmarkedStatements = (node: SyntaxNode): SyntaxNode[] => {
  if (EXPLICIT.has(node.name)) {
    const content = childEndingWith(node, "_content");
    return content ? statementsOf(content).flatMap(unmarkedStatements) : [];
  }
  if (node.name === "LuauFunctionAttributes") {
    const definition = findWithin(node, "LuauFunctionDefinition");
    return definition ? [definition] : [];
  }
  return [node];
};

const isTrivia = (node: SyntaxNode): boolean =>
  node.name.endsWith("Whitespace") || node.name.endsWith("Comment");

const leadsToFunction = (attribute: SyntaxNode): boolean => {
  let next = nodeAfter(attribute);
  while (next && (ATTRIBUTES.has(next.name) || isTrivia(next))) {
    next = nodeAfter(next);
  }
  return next !== null && FUNCTIONS.has(next.name);
};

export const findWithin = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | undefined => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) {
      return child as NodeOf<N>;
    }
    const found = findWithin(child as N, name);
    if (found) {
      return found;
    }
  }
  return undefined;
};

export const scopeOf = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): string | undefined => {
  const definition =
    node.name === "LuauFunctionAttributes"
      ? (findWithin(node, "LuauFunctionDefinition") ?? node)
      : node;
  const header = childEndingWith(definition, "_begin");
  const modifier = header && findWithin(header, "LuauScopeModifier");
  return modifier ? read(modifier.from, modifier.to).trim() : undefined;
};

const VARIABLE_DECL_SITE = nodeNameSet(["LuauVariableAssignment_begin", "LuauDefineBlockAssignment_begin"]);
const PROPERTY_NAMES = nodeNameSet(["LuauVariableName", "LuauDefineKeywordKey"]);
const ASSIGNMENT_KEYS: Readonly<Record<string, readonly [part: string, key: string]>> = {
  LuauBracketKeyAssignment: ["LuauBracketKeyAssignment_content", "LuauTableIndexDeclaration"],
  LuauDefineBlockAssignment: ["LuauDefineBlockAssignment_begin", "LuauSparkleHyphenatedName"],
  LuauHyphenatedKeyAssignment: ["LuauHyphenatedKeyAssignment_begin", "LuauSparkleHyphenatedName"],
  LuauPropertyColonAssignment: ["LuauPropertyColonAssignment_begin", "LuauVariableName"],
  LuauVariableAssignment: ["LuauVariableAssignment_begin", "LuauVariableName"],
};
const PROPERTY_DEFINITION = nodeNameSet(["LuauPropertyDefinition"]);
const PARAMETER_OWNER = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionTypeDeclaration"]);

type NodeStep = <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

type ValueList<N> = { entries: N[][] } | { loose: N[] };

export function isWhitespaceOrComment(node: SyntaxNodeLike): boolean {
  return node.name.endsWith("Whitespace") || node.name.endsWith("Comment");
}

const valuesOf = (property: LinkedNode): LinkedNode[] => {
  const operation = propertyAssignment(property);
  const content = operation && findChildByName(operation, "LuauAssignmentOperation_content");
  const values: LinkedNode[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name !== "LuauAssignmentOperator" && !isWhitespaceOrComment(child)) values.push(child);
  }
  return values;
};

export const assignmentValues = valuesOf as <N extends SyntaxNodeLike>(property: N) => NodeOf<N>[];

const keyOfAssignment = (assignment: LinkedNode): LinkedNode | null => {
  const [part, key] = ASSIGNMENT_KEYS[assignment.name] ?? [];
  const holder = part ? findChildByName(assignment, part) : null;
  return (holder && key && findWithin(holder, key)) || null;
};

export const assignmentKeyNode = keyOfAssignment as NodeStep;

const keyOfProperty = (property: LinkedNode): LinkedNode | null => {
  const begin = findChildByName(property, "LuauPropertyDefinition_begin");
  const key = (begin && findWithin(begin, "LuauDefineKeywordKey")) ?? propertyKeyNode(property);
  if (key) return key;
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (Object.hasOwn(ASSIGNMENT_KEYS, child.name)) return keyOfAssignment(child);
  }
  return null;
};

export const writtenKeyNode = keyOfProperty as NodeStep;

export const propertyNameNode = ((property: LinkedNode): LinkedNode | null => {
  const key = keyOfProperty(property);
  return key && PROPERTY_NAMES.has(key.name) ? key : null;
}) as NodeStep;

const listOf = (property: LinkedNode): ValueList<LinkedNode> => {
  const own = findChildByName(property, "LuauPropertyDefinition_content");
  const blockAssignment = own ? findChildByName(own, "LuauDefineBlockAssignment") : null;
  const block = blockAssignment ? getDescendent("LuauDefineBlock", blockAssignment) : undefined;
  let container = block ? findChildByName(block, "LuauDefineBlock_content") : null;
  if (!block) {
    const values = valuesOf(property);
    const table = values.length === 1 && values[0]!.name === "LuauTable" ? values[0]! : null;
    if (!table) return { loose: values };
    container = findChildByName(table, "LuauTable_content");
  }
  const entries: LinkedNode[][] = [];
  let entry: LinkedNode[] = [];
  for (let child = container?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name.endsWith("Separator") || (block && endsLine(child))) {
      entries.push(entry);
      entry = [];
    } else if (!isWhitespaceOrComment(child) && child.name !== "Newline") {
      entry.push(child);
      if (block && endsItsLine(child)) {
        entries.push(entry);
        entry = [];
      }
    }
  }
  entries.push(entry);
  return { entries };
};

export const listValue = listOf as <N extends SyntaxNodeLike>(property: N) => ValueList<NodeOf<N>>;

export const parameterOwnerName = ((parameter: LinkedNode): LinkedNode | null => {
  const definition: LinkedNode | null = ancestorMatching(parameter, PARAMETER_OWNER as Set<string>);
  if (definition?.name === "LuauFunctionTypeDeclaration") {
    return getDescendent("LuauTypeFunctionName", definition) ?? null;
  }
  if (definition?.name === "LuauFunctionDefinition") {
    const declared = getDescendent("LuauFunctionDeclarationName", definition);
    return (declared && getDescendent("LuauFunctionName", declared)) ?? null;
  }
  return null;
}) as NodeStep;

export const isPropertyAssignmentName = (name: SyntaxNodeLike): boolean =>
  !!ancestorMatching(name, VARIABLE_DECL_SITE as Set<string>, 6) && !!ancestorMatching(name, PROPERTY_DEFINITION as Set<string>);

export const declaredVariableDefinition = ((name: LinkedNode): LinkedNode | null => {
  if (!ancestorMatching(name, VARIABLE_DECL_SITE as Set<string>, 6) || ancestorMatching(name, PROPERTY_DEFINITION as Set<string>)) {
    return null;
  }
  const definition: LinkedNode | null = ancestorMatching(name, VARIABLE_DEFINITION_NAMES as Set<string>);
  return definition && !isValueListName(name) ? definition : null;
}) as NodeStep;

export const VARIABLE_DEFINITION_NAMES = nodeNameSet([
  "LuauVariableDefinition",
  "LuauSparkdownVariableDefinition",
]);

export const VARIABLE_DEFINITION_CONTENT_NAMES = nodeNameSet([
  "LuauVariableDefinition_content",
  "LuauSparkdownVariableDefinition_content",
]);

export const VARIABLE_DEFINITION_BEGIN_NAMES = nodeNameSet([
  "LuauVariableDefinition_begin",
  "LuauSparkdownVariableDefinition_begin",
]);

export const VARIABLE_DEFINITION_END_NAMES = nodeNameSet([
  "LuauVariableDefinition_end",
  "LuauSparkdownVariableDefinition_end",
]);


export const ownAssignmentOperation = ((assignment: LinkedNode): LinkedNode | null => {
  const content = findChildByName(assignment, `${assignment.name}_content`);
  if (!content) return null;
  return (
    findChildByName(content, "LuauAssignmentOperation") ??
    findChildByName(content, "LuauSparkdownExplicitAssignmentOperation") ??
    findChildByName(content, "LuauSparkdownAssignmentOperation")
  );
}) as NodeStep;

export function nameOnlyAssignmentName(node: SyntaxNode): SyntaxNode | null {
  if (!isExplicitRuleName(node.name, "LuauVariableAssignment")) return null;
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (!child.name.includes("Comment") && !child.name.endsWith("Whitespace")) {
      return null;
    }
  }
  return assignmentListName(node);
}

export const assignmentListName = ((node: LinkedNode): LinkedNode | null => {
  if (!isExplicitRuleName(node.name, "LuauVariableAssignment")) return null;
  const begin = findChildByName(node, `${node.name}_begin`);
  return begin ? (getDescendent("LuauVariableName", begin) ?? null) : null;
}) as NodeStep;

export const valueListAssignmentName = ((node: LinkedNode): LinkedNode | null => {
  if (!node.parent || !VARIABLE_DEFINITION_CONTENT_NAMES.has(node.parent.name)) {
    return null;
  }
  const name = assignmentListName(node);
  if (!name) return null;
  for (let prev = node.prevSibling; prev; prev = prev.prevSibling) {
    if (isExplicitRuleName(prev.name, "LuauVariableAssignment") && ownAssignmentOperation(prev)) {
      return name;
    }
  }
  return null;
}) as NodeStep;

export function isValueListName(nameNode: SyntaxNodeLike): boolean {
  for (let cur = nameNode.parent, depth = 0; cur && depth < 6; cur = cur.parent, depth++) {
    if (isExplicitRuleName(cur.name, "LuauVariableAssignment")) {
      return valueListAssignmentName(cur)?.from === nameNode.from;
    }
  }
  return false;
}

const ACCESS_PATH = nodeNameSet(["LuauAccessPath"]);
const BEFORE_BARE_TARGET = nodeNameSet([
  "LuauVariableAssignment",
  "LuauAccessPath",
  "LuauCommaSeparator",
  "LuauCommaLineBreak",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
]);

export function isBareDeclarationTarget(node: SyntaxNode | undefined): boolean {
  const path = ancestorMatching(node, ACCESS_PATH, 6);
  if (!path?.parent || !VARIABLE_DEFINITION_CONTENT_NAMES.has(path.parent.name)) {
    return false;
  }
  if (soleVariableName(path)?.from !== node?.from) return false;
  for (let prev = path.prevSibling; prev; prev = prev.prevSibling) {
    if (!BEFORE_BARE_TARGET.has(prev.name)) return false;
    if (isExplicitRuleName(prev.name, "LuauVariableAssignment") && ownAssignmentOperation(prev)) {
      return false;
    }
  }
  return true;
}

export const TRAILING_STATEMENT_NAMES: ReadonlySet<string> = new Set([
  ...nodeNameSet([
    "LuauReturnStatement",
    "LuauBreakStatement",
    "LuauContinueStatement",
    "LuauGotoStatement",
    "LuauLabel",
    "LuauFunctionDefinition",
    "LuauSparkdownExplicitStatement",
    "LuauSparkdownExplicitBlockStatement",
  ]),
  ...REASSIGNMENT_NAMES,
  ...VARIABLE_DEFINITION_NAMES,
]);
