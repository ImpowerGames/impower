import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { amendKeywordNode, isAmendKeyword } from "./amendSyntax";
import { isOwnKeywordDeclaration, OWN_KEYWORD_KINDS, ownKeywordNode } from "./defineSyntax";
import { findOwnDeclarationName } from "./luauTreeHelpers";
import { EXPLICIT, FLOWS, TOP_LEVEL_STATEMENT_MESSAGE, childEndingWith, findWithin, scopeOf, VARIABLE_DEFINITION_NAMES, ownAssignmentOperation } from "./declarations";
import { isExplicitRuleName } from "./ruleNames";
import { nodeNameSet } from "./ruleNames";

export const LOCAL_OUTSIDE_FLOW_MESSAGE =
  "local declaration must be inside a scene, branch or function; use store or const at the top level";

export const STORE_INSIDE_FLOW_MESSAGE =
  "store declaration must be at the top level; assign it here with & name = value instead";

export const hoistedInsideFlowMessage = (keyword: string): string =>
  keyword === "define" || isAmendKeyword(keyword) || OWN_KEYWORD_KINDS.has(keyword)
    ? `${keyword} must be at the top level`
    : `${keyword} declaration must be at the top level`;

export const isPlacementMessage = (message: string): boolean =>
  message === TOP_LEVEL_STATEMENT_MESSAGE ||
  message === LOCAL_OUTSIDE_FLOW_MESSAGE ||
  message === STORE_INSIDE_FLOW_MESSAGE ||
  / must be at the top level$/.test(message);

export interface AssignmentFixData {
  assignment: string;
}

export const assignmentFixOf = (data: unknown): string | undefined => {
  const assignment = (data as Partial<AssignmentFixData> | undefined)
    ?.assignment;
  return typeof assignment === "string" ? assignment : undefined;
};

export interface MisplacedDeclaration {
  from: number;
  to: number;
  message: string;
  statement?: number;
  assignment?: string;
}

const isDefine = (name: string): boolean => name === "LuauDefine" || isOwnKeywordDeclaration(name);

const defineKeyword = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): string | undefined => {
  const amend = amendKeywordNode(node);
  if (amend) return read(amend.from, amend.to);
  if (node.name === "LuauDefine") return "define";
  const keyword = ownKeywordNode(node);
  return keyword && read(keyword.from, keyword.to);
};

const TYPES = nodeNameSet([
  "LuauDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
]);
const EXTERNALS = nodeNameSet(["LuauExternalDeclaration"]);
const FUNCTIONS = nodeNameSet([
  "LuauFunctionDefinition",
  "LuauFunctionAttributes",
]);

const CHOICES = nodeNameSet(["Choice"]);
const THEN_CLAUSES = nodeNameSet(["LuauSparkdownChooseThenClause"]);

const holdsStatements = (name: string): boolean =>
  name.startsWith("Luau") &&
  !name.endsWith("Expression") &&
  !name.endsWith("AccessPath") &&
  !name.endsWith("FunctionCall") &&
  !name.endsWith("Condition") &&
  !name.endsWith("Reassignment") &&
  !name.endsWith("Keyword") &&
  !name.endsWith("Comment") &&
  !name.endsWith("Whitespace");

type ReportMisplaced = (
  node: SyntaxNodeLike,
  message: string,
  statement: number | undefined,
  assignment?: (to: number) => string | undefined,
) => void;

function scanTopLevelMisplaced(
  node: SyntaxNodeLike,
  statement: number | undefined,
  read: (from: number, to: number) => string,
  report: ReportMisplaced,
): void {
  if (EXPLICIT.has(node.name)) {
    const content = childEndingWith(node, "_content");
    if (content && localIn(content, read)) {
      report(node, LOCAL_OUTSIDE_FLOW_MESSAGE, statement);
      return;
    }
  }
  if (isLocal(node, read)) {
    report(node, LOCAL_OUTSIDE_FLOW_MESSAGE, statement);
    return;
  }
  if (
    FUNCTIONS.has(node.name) ||
    isDefine(node.name) ||
    TYPES.has(node.name) ||
    EXTERNALS.has(node.name)
  ) {
    return;
  }
  let inChoice = false;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (CHOICES.has(child.name)) {
      inChoice = true;
    } else if (THEN_CLAUSES.has(child.name)) {
      inChoice = false;
      scanTopLevelMisplaced(child, undefined, read, report);
    } else if (!inChoice && holdsStatements(child.name)) {
      scanTopLevelMisplaced(child, undefined, read, report);
    }
  }
}

function scanFlowMisplaced(
  node: SyntaxNodeLike,
  marked: boolean,
  read: (from: number, to: number) => string,
  report: ReportMisplaced,
): void {
  if (FUNCTIONS.has(node.name)) {
    const definition =
      node.name === "LuauFunctionAttributes"
        ? (findWithin(node, "LuauFunctionDefinition") ?? node)
        : node;
    if (findOwnDeclarationName(definition) && scopeOf(node, read) !== "local") {
      report(node, hoistedInsideFlowMessage("function"), undefined);
    }
    return;
  }
  const keyword =
    defineKeyword(node, read) ??
    (TYPES.has(node.name)
      ? "type"
      : EXTERNALS.has(node.name)
        ? "external"
        : undefined);
  if (keyword) {
    report(node, hoistedInsideFlowMessage(keyword), undefined);
    return;
  }
  if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
    const scope = scopeOf(node, read);
    if (scope === "store") {
      report(node, STORE_INSIDE_FLOW_MESSAGE, undefined, (to) =>
        asAssignment(
          node,
          to,
          marked || node.name !== "LuauSparkdownVariableDefinition",
          read,
        ),
      );
    } else if (scope === "const") {
      report(node, hoistedInsideFlowMessage("const"), undefined);
    }
  }
  const marks = marked || EXPLICIT.has(node.name);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (holdsStatements(child.name)) {
      scanFlowMisplaced(child, marks, read, report);
    }
  }
}

export function misplacedDeclarations(
  statements: Iterable<SyntaxNodeLike>,
  read: (from: number, to: number) => string,
): MisplacedDeclaration[] {
  const found: MisplacedDeclaration[] = [];
  const report: ReportMisplaced = (node, message, statement, assignment) => {
    const text = read(node.from, node.to);
    const from = node.from + (text.length - text.trimStart().length);
    const lineEnd = text.indexOf("\n", from - node.from);
    const to = node.from + (lineEnd < 0 ? text.trimEnd().length : lineEnd);
    const fix = assignment?.(to);
    found.push({
      from,
      to,
      message,
      ...(statement !== undefined ? { statement } : {}),
      ...(fix !== undefined ? { assignment: fix } : {}),
    });
  };
  let depth = 0;
  for (const node of statements) {
    if (FLOWS.has(node.name)) {
      depth += 1;
    } else if (node.name === "LuauEndKeyword") {
      depth = Math.max(0, depth - 1);
    } else if (!holdsStatements(node.name)) {
      continue;
    } else if (depth === 0) {
      scanTopLevelMisplaced(node, node.from, read, report);
    } else {
      scanFlowMisplaced(node, false, read, report);
    }
  }
  return found;
}

const isLocal = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean =>
  (VARIABLE_DEFINITION_NAMES.has(node.name) || FUNCTIONS.has(node.name)) &&
  scopeOf(node, read) === "local";

const localIn = (
  content: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean => {
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (isLocal(child, read)) {
      return true;
    }
  }
  return false;
};

const asAssignment = (
  definition: SyntaxNodeLike,
  to: number,
  marked: boolean,
  read: (from: number, to: number) => string,
): string | undefined => {
  const header = childEndingWith(definition, "_begin");
  const modifier = header && findWithin(header, "LuauScopeModifier");
  const content = childEndingWith(definition, "_content");
  if (!modifier || !content) {
    return undefined;
  }
  let names = 0;
  let values = 0;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (
      child.name.endsWith("Separator") ||
      child.name.endsWith("Whitespace") ||
      child.name.endsWith("Comment") ||
      child.name === "Newline"
    ) {
      continue;
    }
    if (values > 0) {
      values += 1;
      continue;
    }
    if (!isExplicitRuleName(child.name, "LuauVariableAssignment")) {
      return undefined;
    }
    const assignmentContent = childEndingWith(child, "_content");
    for (
      let part = assignmentContent?.firstChild;
      part;
      part = part.nextSibling
    ) {
      if (part.name.includes("TypeAnnotation")) {
        return undefined;
      }
    }
    names += 1;
    if (ownAssignmentOperation(child)) {
      values = 1;
    }
  }
  if (values === 0 || names !== values) {
    return undefined;
  }
  const rest = read(modifier.to, to).trimStart();
  return marked ? rest : `& ${rest}`;
};
