import type { SyntaxNode, Tree } from "@lezer/common";
import { ancestorMatching, findChildByName } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { EXPLICIT, VARIABLE_DEFINITION_NAMES, isBareDeclarationTarget, valueListAssignmentName } from "./declarations";
import { isExplicitRuleName, luauNameAtStart } from "./ruleNames";
import { VALUE_EXPECTED_TOKENS } from "./luauTreeHelpers";
import { getLocalScope, LOCAL_SCOPE_NODES, localModifiers, type LocalScope } from "./localScopes";

type Read = (from: number, to: number) => string;

export interface BodyDeclarations {
  declarationOf(name: string, at: number): number | null;
}

const {
  functionLike,
  parameterOwners,
  forLoopContents,
  forConditions,
  forElses,
  repeatLoops,
  untilConditions,
  eventHandlers,
  eventParameters,
  rootNames,
} = LOCAL_SCOPE_NODES;
const FLOW_CONTAINERS = new Set([
  ...nodeNameSet(["LuauSparkdownChooseBlock", "LuauSparkdownChooseThenClause"]),
  ...EXPLICIT,
]);
const FUNCTION_PARAMETER = nodeNameSet(["LuauFunctionParameter"]);
const VALUE_EXPECTED_AFTER = new Set([...VALUE_EXPECTED_TOKENS, ".", ":", "::"]);
const LOOP_VARIABLE_DEPTH = 8;

export const LOOP_VARIABLE_NAMES = nodeNameSet(["LuauVariableName", "LuauStdLibConstants", "LuauStdLibGlobals"]);

function isTrivia(node: SyntaxNode): boolean {
  return node.name.endsWith("Whitespace") || node.name.endsWith("Comment") || node.name === "Newline";
}

function significantChildren(node: SyntaxNode | null): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (!isTrivia(child)) children.push(child);
  }
  return children;
}

function significantBefore(node: SyntaxNode): SyntaxNode | null {
  let sibling = node.prevSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.prevSibling;
  return sibling;
}

function firstNamed(node: SyntaxNode | null, name: string | ReadonlySet<string>): SyntaxNode | null {
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (typeof name === "string" ? child.name === name : name.has(child.name)) return child;
    const found = firstNamed(child, name);
    if (found) return found;
  }
  return null;
}

function allNamed(node: SyntaxNode | null, name: string, found: SyntaxNode[] = []): SyntaxNode[] {
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.name === name) found.push(child);
    else allNamed(child, name, found);
  }
  return found;
}

function variableNames(statement: SyntaxNode): SyntaxNode[] {
  const names: SyntaxNode[] = [];
  for (const child of significantChildren(findChildByName(statement, `${statement.name}_content`))) {
    if (child.name.endsWith("VariableAssignment")) {
      if (valueListAssignmentName(child)) continue;
      const name = firstNamed(findChildByName(child, `${child.name}_begin`), "LuauVariableName");
      if (name) names.push(name);
    } else if (isExplicitRuleName(child.name, "LuauAccessPath")) {
      const name = firstNamed(child, "LuauVariableName");
      if (name && isBareDeclarationTarget(name)) names.push(name);
    }
  }
  return names;
}

function functionName(definition: SyntaxNode): SyntaxNode | null {
  const declaration = findChildByName(
    findChildByName(definition, `${definition.name}_content`) ?? definition,
    "LuauFunctionDeclarationName",
  );
  return firstNamed(declaration, "LuauFunctionName");
}

function lastToken(node: SyntaxNode): SyntaxNode | null {
  for (let child = node.lastChild; child; child = child.prevSibling) {
    if (isTrivia(child) || child.from === child.to) continue;
    const token = lastToken(child);
    if (token) return token;
  }
  return node.firstChild ? null : node;
}

function bodyStartWithoutDo(condition: SyntaxNode, read: Read): number {
  let before: SyntaxNode | null = null;
  let inValues = false;
  for (const child of significantChildren(findChildByName(condition, `${condition.name}_content`))) {
    if (inValues && before && isExplicitRuleName(child.name, "LuauAccessPath")) {
      const token = lastToken(before);
      if (token && !VALUE_EXPECTED_AFTER.has(read(token.from, token.to).trim())) return child.from;
    }
    inValues ||= child.name === "LuauInKeyword" || isExplicitRuleName(child.name, "LuauAssignmentOperation");
    before = child;
  }
  return condition.to;
}

function headerVariables(condition: SyntaxNode): { variables: SyntaxNode[]; closed: boolean } {
  const variables: SyntaxNode[] = [];
  let expectsVariable = true;
  let separated = true;
  for (const child of significantChildren(findChildByName(condition, `${condition.name}_content`))) {
    if (child.name === "LuauCommaSeparator") {
      expectsVariable = true;
      continue;
    }
    if (child.name.endsWith("TypeAnnotationOperation")) continue;
    if (isExplicitRuleName(child.name, "LuauAccessPath")) {
      separated &&= expectsVariable;
      expectsVariable = false;
      const name = firstNamed(child, LOOP_VARIABLE_NAMES);
      if (name) variables.push(name);
      continue;
    }
    const closed = child.name === "LuauInKeyword" || isExplicitRuleName(child.name, "LuauAssignmentOperation");
    return { variables, closed: closed && separated };
  }
  return { variables, closed: false };
}

function isForCondition(node: SyntaxNode): boolean {
  if (!forConditions.has(node.name) || !node.parent || !forLoopContents.has(node.parent.name)) return false;
  const loop = node.parent.parent;
  return !!loop && !firstNamed(findChildByName(loop, `${loop.name}_begin`), "LuauWhileKeyword");
}

function loopHeader(loopContent: SyntaxNode): { condition: SyntaxNode; variables: SyntaxNode[] } | null {
  const condition = significantChildren(loopContent).find(isForCondition);
  if (!condition) return null;
  const { variables, closed } = headerVariables(condition);
  return closed ? { condition, variables } : null;
}

function loopConditionOf(name: SyntaxNode): SyntaxNode | null {
  const condition: SyntaxNode | null = ancestorMatching(name, forConditions, LOOP_VARIABLE_DEPTH);
  return condition && isForCondition(condition) ? condition : null;
}

export function isLoopVariable(name: SyntaxNode): boolean {
  const condition = loopConditionOf(name);
  return !!condition && headerVariables(condition).variables.some((variable) => variable.from === name.from);
}

export function getLoopVariableScope(name: SyntaxNode): LocalScope | null {
  const loop = loopConditionOf(name)?.parent;
  const header = loop && loopHeader(loop);
  if (!header?.variables.some((variable) => variable.from === name.from)) return null;
  let from: number | undefined;
  for (let child = header.condition.nextSibling; child; child = child.nextSibling) {
    if (forElses.has(child.name)) return from === undefined ? null : { from, to: child.from };
    from ??= firstNamed(child, "LuauDoKeyword")?.to;
  }
  return from === undefined ? null : { from, to: loop!.to };
}

export class LocalBindings {
  constructor(
    private readonly tree: Tree,
    private readonly read: Read,
    private readonly bodies: BodyDeclarations,
  ) {}

  private text(node: SyntaxNode): string {
    return this.read(node.from, node.to);
  }

  private modifiers(node: SyntaxNode): ReadonlySet<string> {
    return localModifiers(node);
  }

  private localScope(declaration: SyntaxNode, type: "var" | "function") {
    return getLocalScope(this.tree, declaration.from, this.read, true, type, this.modifiers(declaration));
  }

  private declarationIn(statement: SyntaxNode, name: string, at: number): SyntaxNode | null {
    const scoped = (declaration: SyntaxNode, type: "var" | "function") => {
      const scope = this.localScope(declaration, type);
      return !!scope && at > scope.from && at <= scope.to;
    };
    if (VARIABLE_DEFINITION_NAMES.has(statement.name)) {
      for (const variable of variableNames(statement).reverse()) {
        if (this.text(variable) === name && scoped(variable, "var")) return variable;
      }
    } else if (statement.name === "LuauFunctionDefinition") {
      const declared = functionName(statement);
      if (declared && this.text(declared) === name && scoped(declared, "function")) return declared;
    }
    return null;
  }

  private parameterNamed(owner: SyntaxNode, name: string): SyntaxNode | null {
    const content = findChildByName(owner, `${owner.name}_content`) ?? owner;
    const header = functionLike.has(owner.name)
      ? findChildByName(content, "LuauFunctionParameters")
      : owner.name === "LuauComponent"
        ? findChildByName(content, "LuauComponentNameAndInheritance")
        : owner;
    for (const parameter of allNamed(header, "LuauFunctionParameter")) {
      if (luauNameAtStart(this.text(parameter).trim()) === name) return parameter;
    }
    return null;
  }

  private ownDeclaration(node: SyntaxNode): SyntaxNode | null | undefined {
    const parameter = node.name === "LuauFunctionParameter" ? node : ancestorMatching(node, FUNCTION_PARAMETER, 3);
    if (parameter) return ancestorMatching(parameter, parameterOwners, Infinity) ? parameter : null;
    if (node.name === "LuauVariableName") {
      const statement = ancestorMatching(node, VARIABLE_DEFINITION_NAMES, 8);
      if (statement && variableNames(statement).some((variable) => variable.from === node.from)) {
        return this.localScope(node, "var") != null ? node : null;
      }
    }
    if (node.name === "LuauFunctionName") {
      const statement = ancestorMatching(node, functionLike, 4);
      if (statement && functionName(statement)?.from === node.from) {
        return this.localScope(node, "function") != null ? node : null;
      }
    }
    return undefined;
  }

  private repeatLoopBinding(child: SyntaxNode, name: string, at: number): number | null {
    if (!untilConditions.has(child.name)) return null;
    const repeat = significantBefore(child);
    if (!repeat || !repeatLoops.has(repeat.name)) return null;
    const body = findChildByName(repeat, `${repeat.name}_content`);
    for (let inner = body?.lastChild; inner; inner = inner.prevSibling) {
      const local = this.declarationIn(inner, name, at);
      if (local) return local.from;
    }
    return null;
  }

  private forLoopBinding(scope: SyntaxNode, child: SyntaxNode, name: string, at: number): number | null {
    if (!forLoopContents.has(scope.name)) return null;
    const header = loopHeader(scope);
    if (!header) return null;
    const inBody = !forElses.has(child.name) && at >= bodyStartWithoutDo(header.condition, this.read);
    for (const variable of header.variables.reverse()) {
      if (variable.from === at || (inBody && this.text(variable) === name)) {
        return variable.from;
      }
    }
    return null;
  }

  private functionScopeBinding(scope: SyntaxNode, name: string, at: number): number | null {
    if (eventHandlers.has(scope.name) && eventParameters.has(name)) {
      return scope.from;
    }
    if (functionLike.has(scope.name) || scope.name === "LuauComponent") {
      const parameter = this.parameterNamed(scope, name);
      if (parameter) return parameter.from;
    }
    if (functionLike.has(scope.name)) {
      const own = this.declarationIn(scope, name, at);
      if (own) return own.from;
    }
    return null;
  }

  private bindingInScope(scope: SyntaxNode, child: SyntaxNode, name: string, at: number): number | null {
    const repeatHit = this.repeatLoopBinding(child, name, at);
    if (repeatHit !== null) return repeatHit;
    if (!scope.parent) {
      return this.bodies.declarationOf(name, at);
    }
    const forHit = this.forLoopBinding(scope, child, name, at);
    if (forHit !== null) return forHit;
    const fnHit = this.functionScopeBinding(scope, name, at);
    if (fnHit !== null) return fnHit;
    if (FLOW_CONTAINERS.has(scope.name) || (scope.parent && FLOW_CONTAINERS.has(scope.parent.name))) {
      return null;
    }
    for (let statement = child.prevSibling; statement; statement = statement.prevSibling) {
      const local = this.declarationIn(statement, name, at);
      if (local) return local.from;
    }
    return null;
  }

  bindingOf(at: number, innermost: SyntaxNode = this.tree.resolveInner(at, 1)): number | null {
    let node: SyntaxNode | null = innermost;
    while (
      node &&
      node.from === at &&
      !rootNames.has(node.name) &&
      node.name !== "LuauSelfKeyword" &&
      node.name !== "LuauFunctionParameter"
    ) {
      node = node.parent;
    }
    if (!node || node.from !== at) return null;
    const own = this.ownDeclaration(node);
    if (own !== undefined) return own?.from ?? null;
    const name = this.text(node);
    for (let child: SyntaxNode = node, scope = node.parent; scope; child = scope, scope = scope.parent) {
      const bound = this.bindingInScope(scope, child, name, at);
      if (bound !== null) return bound;
      if (!scope.parent) return null;
    }
    return null;
  }
}
