import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import { AMEND_KEYWORDS, amendKeywordNode, isAmendKeyword } from "./amendSyntax";
import { flowBlockHolding, isTopLevelNode } from "./cstTraversal";
import { isOwnKeywordDeclaration, OWN_KEYWORD_KINDS, ownKeywordNode } from "./defineSyntax";
import { findOwnDeclarationName } from "./luauTreeHelpers";
import { EXPLICIT, childEndingWith, findWithin, insideFlow, scopeOf, VARIABLE_DEFINITION_NAMES, ownAssignmentOperation } from "./declarations";
import { COMMENT, isExplicitRuleName, luauNameAtStart, NEUTRAL, RESERVED } from "./ruleNames";
import { nodeNameSet } from "./ruleNames";
import { endsOptionBody } from "./alternators";
import { asBlock, REPEAT_LOOPS } from "./storyBlocks";
import diagnostics from "./declarationPlacement.diagnostics.ts";
import statementDiagnostics from "./declarations.diagnostics.ts";

export const DECLARATION_PLACEMENT_CODES: readonly string[] = Object.keys(diagnostics);

export const PLACEMENT_CODES: ReadonlySet<string> = new Set([...Object.keys(statementDiagnostics), ...DECLARATION_PLACEMENT_CODES]);

export const STORE_INSIDE_FLOW_MESSAGE = diagnostics["store-inside-flow"].text;

export const STORE_INSIDE_FUNCTION_MESSAGE = diagnostics["store-inside-function"].text;

const hoistedInsideFlow = (keyword: string): Reported =>
  keyword === "define" || isAmendKeyword(keyword) || OWN_KEYWORD_KINDS.has(keyword)
    ? report(diagnostics["definition-inside-flow"], { keyword })
    : report(diagnostics["declaration-inside-flow"], { keyword });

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
  report: Reported;
  statement?: number;
  assignment?: string;
}

export const isDefine = (name: string): boolean => name === "LuauDefine" || isOwnKeywordDeclaration(name);

export const markedDefinition = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null => {
  const content = EXPLICIT.has(node.name) ? childEndingWith(node, "_content") : undefined;
  let definition: NodeOf<N> | null = null;
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (NEUTRAL.test(child.name) || COMMENT.test(child.name)) continue;
    if (definition || !isDefine(child.name)) return null;
    definition = child as NodeOf<N>;
  }
  return definition;
};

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

const FUNCTION_BODIES = nodeNameSet(["LuauFunctionDefinition", "LuauMethodDefinition"]);

const CODE_BODIES = nodeNameSet(["LuauFunctionDefinition", "LuauMethodDefinition", "LuauSparkleHandlerClosure"]);

const DEFINES = nodeNameSet(["LuauDefine"]);

const CHOOSE_BLOCKS = nodeNameSet(["LuauSparkdownChooseBlock"]);

const ALTERNATOR_BLOCKS = nodeNameSet([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
]);

export const isFunctionBody = (name: string): boolean => FUNCTION_BODIES.has(name);

export interface DeclarationPlace {
  form: "define" | "function" | "block" | "loop";
  keyword: string;
}

const storyBlockPlace = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): DeclarationPlace | undefined => {
  if (REPEAT_LOOPS.has(node.name)) return { form: "loop", keyword: "repeat" };
  if (CHOOSE_BLOCKS.has(node.name)) return { form: "block", keyword: "choose" };
  if (ALTERNATOR_BLOCKS.has(node.name)) {
    const keyword = findWithin(node, "LuauControlKeyword");
    return keyword ? { form: "block", keyword: read(keyword.from, keyword.to) } : undefined;
  }
  return asBlock(node)?.kind;
};

export const positionOf = ({ form, keyword }: DeclarationPlace): string =>
  form === "block" || form === "loop" ? `${keyword} ${form}` : keyword;

export function nestedDeclarationPosition(
  declaration: SyntaxNode,
  read: (from: number, to: number) => string,
): string | undefined {
  const place = nestedDeclarationPlace(declaration, read);
  return place && positionOf(place);
}

export function nestedDeclarationPlace(
  declaration: SyntaxNode,
  read: (from: number, to: number) => string,
): DeclarationPlace | undefined {
  let block: DeclarationPlace | undefined;
  let inDefine = false;
  let statement = declaration;
  while (!isTopLevelNode(statement)) {
    statement = statement.parent!;
    if (isFunctionBody(statement.name)) return { form: "function", keyword: "function" };
    if (!block) {
      inDefine = DEFINES.has(statement.name);
      block = inDefine ? { form: "define", keyword: "define" } : storyBlockPlace(statement, read);
    }
  }
  return block && (inDefine || !insideFlow(statement)) ? block : undefined;
}

const CHOICES = nodeNameSet(["Choice"]);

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

const STORE_WORD = /\bstore\b/;

const DECLARING_WORD = new RegExp(
  `\\b(?:${["store", "const", "function", "type", "external", "define", ...OWN_KEYWORD_KINDS, ...AMEND_KEYWORDS].join("|")})\\b`,
);

type NoteMisplaced = (
  node: SyntaxNodeLike,
  report: Reported,
  statement: number | undefined,
  assignment?: (to: number) => string | undefined,
  end?: number,
) => void;

const firstRead = (from: SyntaxNodeLike | null): SyntaxNodeLike | null => {
  let node = from;
  while (node && (NEUTRAL.test(node.name) || COMMENT.test(node.name))) node = node.nextSibling;
  return node;
};

interface StoreDeclaration {
  end: number;
  assignment: (to: number) => string | undefined;
}

const storeDeclaration = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StoreDeclaration | undefined => {
  if (!VARIABLE_DEFINITION_NAMES.has(node.name) || scopeOf(node, read) !== "store") return undefined;
  const first = firstRead(childEndingWith(node, "_content")?.firstChild ?? null);
  if (first) {
    return isExplicitRuleName(first.name, "LuauVariableAssignment")
      ? { end: node.to, assignment: (to) => asAssignment(node, to, true, read) }
      : undefined;
  }
  const next = firstRead(node.nextSibling);
  const name = next && luauNameAtStart(read(next.from, next.to).trimStart());
  if (!name || RESERVED.has(name)) return undefined;
  const sameLine = !read(node.from, next.from).trimStart().includes("\n");
  return sameLine
    ? { end: next.to, assignment: (to) => (assignsEachName(next, read) ? read(node.to, to) : undefined) }
    : { end: node.to, assignment: () => undefined };
};

const assignsEachName = (
  assignment: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean => {
  const begin = childEndingWith(assignment, "_begin");
  const content = childEndingWith(assignment, "_content");
  if (assignment.name !== "LuauReassignment" || !begin || !content) return false;
  const names = read(begin.from, begin.to).split(",").map((name) => name.trim());
  let values = 0;
  for (let child = firstRead(content.firstChild); child; child = firstRead(child.nextSibling)) {
    if (!child.name.endsWith("Separator")) values += 1;
  }
  return names.length === values && names.every((name) => luauNameAtStart(name) === name);
};

function scanFunctionBodies(
  node: SyntaxNodeLike,
  inFunction: boolean,
  read: (from: number, to: number) => string,
  note: NoteMisplaced,
): void {
  if (!STORE_WORD.test(read(node.from, node.to))) return;
  const inBody = inFunction || CODE_BODIES.has(node.name);
  const store = inBody ? storeDeclaration(node, read) : undefined;
  if (store) {
    note(node, report(diagnostics["store-inside-function"]), undefined, store.assignment, store.end);
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    scanFunctionBodies(child, inBody, read, note);
  }
}

function scanTopLevelMisplaced(
  node: SyntaxNodeLike,
  statement: number | undefined,
  read: (from: number, to: number) => string,
  note: NoteMisplaced,
): void {
  if (EXPLICIT.has(node.name)) {
    const content = childEndingWith(node, "_content");
    if (content && localIn(content, read)) {
      note(node, report(diagnostics["local-outside-flow"]), statement);
      return;
    }
  }
  if (isLocal(node, read)) {
    note(node, report(diagnostics["local-outside-flow"]), statement);
    return;
  }
  if (
    FUNCTIONS.has(node.name) ||
    isDefine(node.name) ||
    TYPES.has(node.name) ||
    EXTERNALS.has(node.name)
  ) {
    scanFunctionBodies(node, false, read, note);
    return;
  }
  let inChoice = false;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (CHOICES.has(child.name)) {
      inChoice = true;
      scanFunctionBodies(child, false, read, note);
      continue;
    }
    if (inChoice && endsOptionBody(child)) {
      inChoice = false;
    }
    if (!inChoice && holdsStatements(child.name)) {
      scanTopLevelMisplaced(child, undefined, read, note);
    } else {
      scanFunctionBodies(child, false, read, note);
    }
  }
}

function scanFlowMisplaced(
  node: SyntaxNodeLike,
  marked: boolean,
  read: (from: number, to: number) => string,
  note: NoteMisplaced,
): void {
  if (FUNCTIONS.has(node.name)) {
    const definition =
      node.name === "LuauFunctionAttributes"
        ? (findWithin(node, "LuauFunctionDefinition") ?? node)
        : node;
    if (findOwnDeclarationName(definition) && scopeOf(node, read) !== "local") {
      note(node, hoistedInsideFlow("function"), undefined);
    } else {
      scanFunctionBodies(node, false, read, note);
    }
    return;
  }
  if (CODE_BODIES.has(node.name)) {
    scanFunctionBodies(node, true, read, note);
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
    note(node, hoistedInsideFlow(keyword), undefined);
    return;
  }
  if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
    const scope = scopeOf(node, read);
    if (scope === "store") {
      note(node, report(diagnostics["store-inside-flow"]), undefined, (to) =>
        asAssignment(
          node,
          to,
          marked || node.name !== "LuauSparkdownVariableDefinition",
          read,
        ),
      );
    } else if (scope === "const") {
      note(node, hoistedInsideFlow("const"), undefined);
    }
  }
  const marks = marked || EXPLICIT.has(node.name);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (holdsStatements(child.name) || DECLARING_WORD.test(read(child.from, child.to))) {
      scanFlowMisplaced(child, marks, read, note);
    }
  }
}

interface ScriptStatement extends SyntaxNodeLike {
  inTree<Reading>(read: (node: SyntaxNodeLike) => Reading): Reading;
}

export function misplacedDeclarations(
  statements: Iterable<ScriptStatement>,
  read: (from: number, to: number) => string,
): MisplacedDeclaration[] {
  const found: MisplacedDeclaration[] = [];
  const note: NoteMisplaced = (node, reported, statement, assignment, end = node.to) => {
    const text = read(node.from, end);
    const from = node.from + (text.length - text.trimStart().length);
    const lineEnd = text.indexOf("\n", from - node.from);
    const to = node.from + (lineEnd < 0 ? text.trimEnd().length : lineEnd);
    const fix = assignment?.(to);
    found.push({
      from,
      to,
      report: reported,
      ...(statement !== undefined ? { statement } : {}),
      ...(fix !== undefined ? { assignment: fix } : {}),
    });
  };
  for (const node of statements) {
    const statement = holdsStatements(node.name);
    if (!statement && !DECLARING_WORD.test(read(node.from, node.to))) continue;
    if (node.inTree(flowBlockHolding)) scanFlowMisplaced(node, false, read, note);
    else if (statement) scanTopLevelMisplaced(node, node.from, read, note);
    else scanFunctionBodies(node, false, read, note);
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
