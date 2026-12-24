import type { SyntaxNode, Tree } from "@lezer/common";
import { ancestorMatching, childrenOf, findChildByName, firstEndingAtOrAfter, innermostNodeAt } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { EXPLICIT, VARIABLE_DEFINITION_NAMES, isBareDeclarationTarget, valueListAssignmentName } from "./declarations";
import { isExplicitRuleName, luauNameAtStart } from "./ruleNames";
import { VALUE_EXPECTED_TOKENS } from "./luauTreeHelpers";
import { getLocalScope, LOCAL_SCOPE_NODES, localModifiers, type LocalScope } from "./localScopes";
import { CHOOSE_BLOCKS, THEN_CLAUSES } from "./rootLocalParts";
import { rootLocalsOf } from "./rootLocals";

type Read = (from: number, to: number) => string;

interface DeclaredName {
  node: SyntaxNode;
  type: "var" | "function";
  statementTo: number;
}

interface ScopedDeclaration {
  from: number;
  to: number;
  scope: LocalScope;
}

interface LoopVariables {
  bodyFrom: number;
  lastFirst: readonly { from: number; name: string }[];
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
const FLOW_CONTAINERS = new Set([...CHOOSE_BLOCKS, ...THEN_CLAUSES, ...EXPLICIT]);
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

const covers = (scope: LocalScope, at: number): boolean => at > scope.from && at <= scope.to;

export class LocalBindings {
  private readonly declaredNames = new WeakMap<SyntaxNode, ReadonlyMap<string, readonly DeclaredName[]>>();
  private readonly scopedDeclarations = new WeakMap<SyntaxNode, Map<string, readonly ScopedDeclaration[]>>();
  private readonly loopVariables = new WeakMap<SyntaxNode, LoopVariables | null>();
  private readonly repeatBodies = new WeakMap<SyntaxNode, SyntaxNode | null>();

  constructor(
    private readonly tree: Tree,
    private readonly read: Read,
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

  private namesDeclaredIn(parent: SyntaxNode): ReadonlyMap<string, readonly DeclaredName[]> {
    let names = this.declaredNames.get(parent);
    if (!names) {
      const found = new Map<string, DeclaredName[]>();
      const add = (node: SyntaxNode, type: "var" | "function", statementTo: number) => {
        const name = this.text(node);
        const list = found.get(name);
        if (list) list.push({ node, type, statementTo });
        else found.set(name, [{ node, type, statementTo }]);
      };
      for (const statement of childrenOf(parent)) {
        if (VARIABLE_DEFINITION_NAMES.has(statement.name)) {
          for (const variable of variableNames(statement)) add(variable, "var", statement.to);
        } else if (statement.name === "LuauFunctionDefinition") {
          const declared = functionName(statement);
          if (declared) add(declared, "function", statement.to);
        }
      }
      names = found;
      this.declaredNames.set(parent, names);
    }
    return names;
  }

  private declarationsOf(parent: SyntaxNode, name: string): readonly ScopedDeclaration[] {
    let byName = this.scopedDeclarations.get(parent);
    if (!byName) {
      byName = new Map();
      this.scopedDeclarations.set(parent, byName);
    }
    let declarations = byName.get(name);
    if (!declarations) {
      declarations = (this.namesDeclaredIn(parent).get(name) ?? []).flatMap(({ node, type, statementTo }) => {
        const scope = this.localScope(node, type);
        return scope ? [{ from: node.from, to: statementTo, scope }] : [];
      });
      byName.set(name, declarations);
    }
    return declarations;
  }

  private lastDeclaration(parent: SyntaxNode, name: string, at: number, before: number): number | null {
    const declarations = this.declarationsOf(parent, name);
    for (let i = firstEndingAtOrAfter(declarations, before + 1) - 1; i >= 0; i--) {
      const { from, scope } = declarations[i]!;
      if (covers(scope, at)) return from;
    }
    return null;
  }

  private loopVariablesOf(loopContent: SyntaxNode): LoopVariables | null {
    let loop = this.loopVariables.get(loopContent);
    if (loop === undefined) {
      const header = loopHeader(loopContent);
      loop = header && {
        bodyFrom: bodyStartWithoutDo(header.condition, this.read),
        lastFirst: header.variables.map((variable) => ({ from: variable.from, name: this.text(variable) })).reverse(),
      };
      this.loopVariables.set(loopContent, loop);
    }
    return loop;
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

  private repeatBodyBefore(until: SyntaxNode): SyntaxNode | null {
    let body = this.repeatBodies.get(until);
    if (body === undefined) {
      const repeat = significantBefore(until);
      body = repeat && repeatLoops.has(repeat.name) ? findChildByName(repeat, `${repeat.name}_content`) : null;
      this.repeatBodies.set(until, body);
    }
    return body;
  }

  private repeatLoopBinding(child: SyntaxNode, name: string, at: number): number | null {
    if (!untilConditions.has(child.name)) return null;
    const body = this.repeatBodyBefore(child);
    return body && this.lastDeclaration(body, name, at, body.to);
  }

  private forLoopBinding(scope: SyntaxNode, child: SyntaxNode, name: string, at: number): number | null {
    if (!forLoopContents.has(scope.name)) return null;
    const loop = this.loopVariablesOf(scope);
    if (!loop) return null;
    const inBody = !forElses.has(child.name) && at >= loop.bodyFrom;
    for (const variable of loop.lastFirst) {
      if (variable.from === at || (inBody && variable.name === name)) {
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
    if (scope.name === "LuauFunctionDefinition") {
      const own = functionName(scope);
      const ownScope = own && this.text(own) === name ? this.localScope(own, "function") : null;
      if (ownScope && covers(ownScope, at)) return own!.from;
    }
    return null;
  }

  private bindingInScope(scope: SyntaxNode, child: SyntaxNode, name: string, at: number): number | null {
    const repeatHit = this.repeatLoopBinding(child, name, at);
    if (repeatHit !== null) return repeatHit;
    if (!scope.parent) {
      return rootLocalsOf(this.tree, this.read).declarationOf(name, at);
    }
    const forHit = this.forLoopBinding(scope, child, name, at);
    if (forHit !== null) return forHit;
    const fnHit = this.functionScopeBinding(scope, name, at);
    if (fnHit !== null) return fnHit;
    if (FLOW_CONTAINERS.has(scope.name) || (scope.parent && FLOW_CONTAINERS.has(scope.parent.name))) {
      return null;
    }
    return this.lastDeclaration(scope, name, at, child.from);
  }

  bindingOf(at: number): number | null {
    let node: SyntaxNode | null = innermostNodeAt(this.tree, at);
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
