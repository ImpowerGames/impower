import {
  AstExpr, AstExprCall, AstExprError, AstExprFunction, AstExprGlobal, AstExprGroup, AstExprIndexExpr, AstExprIndexName, AstExprLocal, AstExprSparkdownCallShorthand, AstExprSparkdownNew, AstExprSparkdownPicture,
  AstStatBlock, getFunctionNameAsString,
  AstStatAssign, AstStatCompoundAssign, AstStatFor, AstStatForIn,
  AstStatFunction, AstStatIf, AstStatLocal, AstStatLocalFunction, AstStatRepeat, AstStatSparkdownStore, AstStatWhile,
  AstType, AstTypePack, visitAst,
  type AstLocal, type AstNode,
} from "../typecheck/luau/Ast";
import { ERROR_NAME } from "../typecheck/bridge/readLuauAst";
import type { Location } from "../typecheck/luau/Location";

export interface NameRange { from: number; to: number }
export type NameHolder = AstExprCall | AstExprSparkdownCallShorthand | AstExprIndexName | AstExprIndexExpr;
export interface LuauNameReference extends NameRange {
  name: string;
  node: AstExprGlobal | AstExprLocal;
  local?: AstLocal;
  access: "read" | "write" | "readwrite";
  enclosingFunction?: AstExprFunction;
  enclosingFunctions: readonly AstExprFunction[];
  dominated?: boolean;
  inType?: boolean;
  holder?: NameHolder;
  ignored?: boolean;
  reading?: NameReading;
}
export interface LuauNameDeclaration extends NameRange {
  name: string;
  local: AstLocal;
  kind: "local" | "parameter" | "loop" | "function";
  enclosingFunction?: AstExprFunction;
  function?: AstExprFunction;
  scope?: AstStatBlock;
  outermost?: boolean;
  scopeTo?: number;
  flow?: number;
  unitWide?: boolean;
}
export interface LuauGlobalDefinition extends NameRange {
  name: string;
  kind: "assignment" | "function" | "store" | "const";
  node: AstNode;
  enclosingFunction?: AstExprFunction;
  function?: AstExprFunction;
  scope?: AstStatBlock;
  inType?: boolean;
  inFunction?: boolean;
}
export interface LuauFunctionDefinition extends NameRange {
  name: string;
  target: AstExpr | AstLocal;
  local?: AstLocal;
  receiver?: AstExpr;
  method: boolean;
  function: AstExprFunction;
  node: AstStatFunction | AstStatLocalFunction;
  scope?: AstStatBlock;
  enclosingFunction?: AstExprFunction;
  inType?: boolean;
  inFunction?: boolean;
}
export interface LuauNameFacts {
  declarations: LuauNameDeclaration[];
  references: LuauNameReference[];
  globals: LuauGlobalDefinition[];
  functions: LuauFunctionDefinition[];
  uncertainNames: LuauUncertainName[];
  functionStarts: Map<AstExprFunction, number>;
  namesCallMetamethod: boolean;
}
export interface LuauUncertainName extends NameRange {
  name: string;
  reason: "grammar-keyword";
}
export interface NameReading extends NameRange { nested?: boolean }
export interface NameRoot {
  root: AstNode;
  offsets: { range(location: Location): NameRange };
  syntheticFunction?: AstStatLocalFunction;
  functionBody?: boolean;
  ignored?: boolean;
  reading?: NameReading;
  flow?: number;
}

export function isAuthoredLuauName(name: string): boolean {
  return !name.includes(ERROR_NAME);
}

interface RootWalkState {
  readonly text: string;
  readonly facts: LuauNameFacts;
  readonly seen: Set<AstNode>;
  readonly locals: Set<AstLocal>;
  readonly published: Set<AstLocal>;
  readonly holders: Map<AstNode, NameHolder>;
  readonly root: AstNode;
  readonly offsets: { range(location: Location): NameRange };
  readonly syntheticFunction: AstStatLocalFunction | undefined;
  readonly functionBody: boolean | undefined;
  readonly ignored: boolean | undefined;
  readonly reading: NameReading | undefined;
  readonly flow: number | undefined;
  readonly unitBlocks: Set<AstNode>;
  enclosingFunction: AstExprFunction | undefined;
  enclosingFunctions: readonly AstExprFunction[];
  written: Set<string> | undefined;
  conditional: boolean;
  inType: boolean;
  scope: AstStatBlock | undefined;
  nested: number;
}

function isConditionalControl(node: AstNode): boolean {
  return (
    node instanceof AstStatIf ||
    node instanceof AstStatWhile ||
    node instanceof AstStatRepeat ||
    node instanceof AstStatFor ||
    node instanceof AstStatForIn
  );
}

function resolveBinding(state: RootWalkState, node: AstExprLocal | AstExprGlobal): AstLocal | undefined {
  let local = node instanceof AstExprLocal ? node.local : undefined;
  while (local && state.published.has(local)) local = local.shadow;
  return local === state.syntheticFunction?.name ? undefined : local;
}

function isInFunction({ enclosingFunction, functionBody }: RootWalkState): boolean {
  return !!enclosingFunction || !!functionBody;
}

function recordDeclaration(
  state: RootWalkState,
  local: AstLocal,
  kind: LuauNameDeclaration["kind"],
  fn?: AstExprFunction,
  stat?: AstNode,
  declarationScope = state.scope,
): void {
  if (!isAuthoredLuauName(local.name) || state.locals.has(local)) return;
  state.locals.add(local);
  const outermost = !isInFunction(state);
  if (local.isConst && outermost) {
    state.published.add(local);
    state.facts.globals.push({
      name: local.name,
      kind: "const",
      ...state.offsets.range(local.location),
      node: stat ?? fn ?? state.root,
      enclosingFunction: state.enclosingFunction,
      function: fn,
      scope: declarationScope,
    });
    return;
  }
  state.facts.declarations.push({
    name: local.name,
    local,
    kind,
    ...state.offsets.range(local.location),
    enclosingFunction: state.enclosingFunction,
    function: fn,
    scope: declarationScope,
    outermost: outermost && state.nested === 0 && (kind === "local" || kind === "function"),
    scopeTo: declarationScope && state.offsets.range(declarationScope.location).to,
    flow: state.flow,
    unitWide: !state.reading && !!declarationScope && state.unitBlocks.has(declarationScope),
  });
}

function recordReference(state: RootWalkState, node: AstExprGlobal | AstExprLocal, access: LuauNameReference["access"]): void {
  const local = resolveBinding(state, node);
  const name = node instanceof AstExprLocal ? node.local.name : node.name;
  if (!isAuthoredLuauName(name)) return;
  const found: LuauNameReference = {
    name,
    node,
    local,
    access,
    ...state.offsets.range(node.location),
    enclosingFunction: state.enclosingFunction,
    enclosingFunctions: state.enclosingFunctions,
  };
  if (!local && access !== "write" && state.written?.has(name)) found.dominated = true;
  if (state.inType) found.inType = true;
  if (state.ignored) found.ignored = true;
  if (state.reading) found.reading = state.reading;
  const holder = state.holders.get(node);
  if (holder) found.holder = holder;
  state.facts.references.push(found);
}

function globalTargetName(state: RootWalkState, expr: AstExpr): string | undefined {
  if (expr instanceof AstExprError && expr.expressions.length === 1) return globalTargetName(state, expr.expressions[0]!);
  if (expr instanceof AstExprGlobal) return expr.name;
  if (expr instanceof AstExprLocal && !resolveBinding(state, expr)) return expr.local.name;
  return undefined;
}

function visitWriteTarget(
  state: RootWalkState,
  visitor: { visit(node: AstNode): boolean },
  expr: AstExpr,
  access: "write" | "readwrite",
  stat: AstNode,
  fn?: AstExprFunction,
  explicitStore = false,
): void {
  if (expr instanceof AstExprError && expr.expressions.length === 1) {
    visitWriteTarget(state, visitor, expr.expressions[0]!, access, stat, fn, explicitStore);
    return;
  }
  if (expr instanceof AstExprLocal || expr instanceof AstExprGlobal) {
    const name = expr instanceof AstExprLocal ? expr.local.name : expr.name;
    if (!isAuthoredLuauName(name)) return;
    recordReference(state, expr, access);
    if (!resolveBinding(state, expr)) {
      const range = state.offsets.range(expr.location);
      const start = state.offsets.range(stat.location).from;
      const store = explicitStore || /^store\b/.test(state.text.slice(start, start + 6));
      state.facts.globals.push({
        name,
        kind: store ? "store" : fn ? "function" : "assignment",
        node: stat,
        ...range,
        enclosingFunction: state.enclosingFunction,
        function: fn,
        scope: state.scope,
        inType: state.inType || undefined,
        inFunction: isInFunction(state) || undefined,
      });
    }
    return;
  }
  visitAst(expr, visitor);
}

function visitFunctionExpr(state: RootWalkState, visitor: { visit(node: AstNode): boolean }, node: AstExprFunction): void {
  const outer = {
    enclosingFunction: state.enclosingFunction,
    enclosingFunctions: state.enclosingFunctions,
    written: state.written,
    conditional: state.conditional,
  };
  if (node !== state.syntheticFunction?.func) {
    state.enclosingFunction = node;
    state.enclosingFunctions = [...state.enclosingFunctions, node];
    state.written = new Set();
    state.conditional = false;
    state.facts.functionStarts.set(node, state.offsets.range(node.location).from);
  }
  if (node.self) recordDeclaration(state, node.self, "parameter", undefined, node, node.body);
  for (const local of node.args) recordDeclaration(state, local, "parameter", undefined, node, node.body);
  for (const local of node.args) if (local.annotation) visitAst(local.annotation, visitor);
  if (node.varargAnnotation) visitAst(node.varargAnnotation, visitor);
  if (node.returnAnnotation) visitAst(node.returnAnnotation, visitor);
  visitAst(node.body, visitor);
  state.enclosingFunction = outer.enclosingFunction;
  state.enclosingFunctions = outer.enclosingFunctions;
  state.written = outer.written;
  state.conditional = outer.conditional;
}

function visitAssignOrStore(state: RootWalkState, visitor: { visit(node: AstNode): boolean }, node: AstStatAssign | AstStatSparkdownStore): void {
  const isStore = node instanceof AstStatSparkdownStore;
  for (let i = 0; i < node.vars.length; i++) {
    const fn = node.values[i] instanceof AstExprFunction ? (node.values[i] as AstExprFunction) : undefined;
    visitWriteTarget(state, visitor, node.vars[i]!, "write", node, fn, isStore);
  }
  if (isStore) {
    for (const annotation of node.annotations) if (annotation) visitAst(annotation, visitor);
  }
  for (const value of node.values) visitAst(value, visitor);
  if (!isStore && state.written && !state.conditional) {
    for (const variable of node.vars) {
      const name = globalTargetName(state, variable);
      if (name) state.written.add(name);
    }
  }
}

function isNameHolder(node: AstNode): node is NameHolder {
  return (
    node instanceof AstExprCall ||
    node instanceof AstExprSparkdownCallShorthand ||
    node instanceof AstExprIndexName ||
    node instanceof AstExprIndexExpr
  );
}

function recordHolder(state: RootWalkState, holder: NameHolder): void {
  let held = holder instanceof AstExprCall ? holder.func : holder.expr;
  while (held instanceof AstExprGroup) held = held.expr;
  state.holders.set(held, holder);
}

function visitStatementOrExpr(state: RootWalkState, visitor: { visit(node: AstNode): boolean }, node: AstNode): boolean {
  if (node instanceof AstStatLocal) {
    for (let i = 0; i < node.vars.length; i++) {
      const fn = node.values[i] instanceof AstExprFunction ? (node.values[i] as AstExprFunction) : undefined;
      recordDeclaration(state, node.vars[i]!, "local", fn, node);
    }
  } else if (node instanceof AstStatLocalFunction && node !== state.syntheticFunction) {
    recordDeclaration(state, node.name, "function", node.func, node);
    if (isAuthoredLuauName(node.name.name)) {
      const publishedConst = node.name.isConst && !isInFunction(state);
      state.facts.functions.push({
        name: node.name.name,
        target: node.name,
        local: publishedConst ? undefined : node.name,
        method: false,
        function: node.func,
        node,
        scope: state.scope,
        enclosingFunction: state.enclosingFunction,
        ...state.offsets.range(node.name.location),
      });
    }
  } else if (node instanceof AstStatFor) {
    recordDeclaration(state, node.variable, "loop", undefined, node, node.body);
  } else if (node instanceof AstStatForIn) {
    for (const local of node.vars) recordDeclaration(state, local, "loop", undefined, node, node.body);
  } else if (node instanceof AstStatAssign || node instanceof AstStatSparkdownStore) {
    visitAssignOrStore(state, visitor, node);
    return false;
  } else if (node instanceof AstStatCompoundAssign) {
    visitWriteTarget(state, visitor, node.variable, "readwrite", node);
    visitAst(node.value, visitor);
    return false;
  } else if (node instanceof AstStatFunction) {
    const name = getFunctionNameAsString(node.name);
    if (name && isAuthoredLuauName(name)) {
      state.facts.functions.push({
        name,
        target: node.name,
        local: node.name instanceof AstExprLocal ? resolveBinding(state, node.name) : undefined,
        receiver: node.name instanceof AstExprIndexName ? node.name.expr : undefined,
        inType: state.inType || undefined,
        inFunction: isInFunction(state) || undefined,
        method: !!node.func.self,
        function: node.func,
        node,
        scope: state.scope,
        enclosingFunction: state.enclosingFunction,
        ...state.offsets.range(node.name.location),
      });
    }
    visitWriteTarget(state, visitor, node.name, "write", node, node.func);
    visitAst(node.func, visitor);
    return false;
  } else if (node instanceof AstExprLocal || node instanceof AstExprGlobal) {
    recordReference(state, node, "read");
  }
  return true;
}

function walkNameRoot(state: RootWalkState): void {
  const visitor = {
    visit(node: AstNode): boolean {
      if ((node instanceof AstType || node instanceof AstTypePack) && !state.inType && !state.seen.has(node)) {
        state.inType = true;
        visitAst(node, visitor);
        state.inType = false;
        return false;
      }
      if (state.written && !state.conditional && !state.seen.has(node) && isConditionalControl(node)) {
        state.conditional = true;
        visitAst(node, visitor);
        state.conditional = false;
        return false;
      }
      if (state.seen.has(node) || node instanceof AstExprSparkdownPicture) return false;
      state.seen.add(node);
      if (node instanceof AstStatBlock) {
        const outer = state.scope;
        const inner = !state.unitBlocks.has(node);
        state.scope = node;
        if (inner) state.nested++;
        for (const stat of node.body) visitAst(stat, visitor);
        if (inner) state.nested--;
        state.scope = outer;
        return false;
      }
      if (node instanceof AstExprFunction) {
        visitFunctionExpr(state, visitor, node);
        return false;
      }
      if (node instanceof AstExprSparkdownNew && node.definition) visitAst(node.definition, visitor);
      if (isNameHolder(node)) recordHolder(state, node);
      return visitStatementOrExpr(state, visitor, node);
    },
  };
  visitAst(state.root, visitor);
}

export function collectNameFacts(roots: NameRoot[], text: string): LuauNameFacts {
  const facts: LuauNameFacts = { declarations: [], references: [], globals: [], functions: [], uncertainNames: [], functionStarts: new Map(), namesCallMetamethod: /\b__call\b/.test(text) };
  const seen = new Set<AstNode>();
  const locals = new Set<AstLocal>();
  const published = new Set<AstLocal>();
  const holders = new Map<AstNode, NameHolder>();
  for (const { root, offsets, syntheticFunction, functionBody, ignored, reading, flow } of roots) {
    const unitBlocks = new Set<AstNode>(reading?.nested ? [] : [root]);
    if (syntheticFunction) unitBlocks.add(syntheticFunction.func.body);
    walkNameRoot({
      text,
      facts,
      seen,
      locals,
      published,
      holders,
      root,
      offsets,
      syntheticFunction,
      functionBody,
      ignored,
      reading,
      flow,
      unitBlocks,
      enclosingFunction: undefined,
      enclosingFunctions: [],
      written: undefined,
      conditional: false,
      inType: false,
      scope: undefined,
      nested: 0,
    });
  }
  facts.references.sort((a, b) => a.from - b.from || a.to - b.to);
  facts.globals.sort((a, b) => a.from - b.from || a.to - b.to);
  return facts;
}

export type ProgramNameReference = LuauNameReference & { uri: string };
export type ProgramGlobalDefinition = LuauGlobalDefinition & { uri: string };
export type ProgramUncertainName = LuauUncertainName & { uri: string };
export interface ProgramGlobalName {
  definitions: ProgramGlobalDefinition[];
  reads: ProgramNameReference[];
  writes: ProgramNameReference[];
}
export interface LuauProgramNames {
  scripts: Map<string, LuauNameFacts>;
  globals: Map<string, ProgramGlobalName>;
  functions: (LuauFunctionDefinition & { uri: string })[];
  uncertainNames: Map<string, ProgramUncertainName[]>;
}

export function indexProgramNames(scripts: Iterable<{ uri: string; names: LuauNameFacts }>): LuauProgramNames {
  const index: LuauProgramNames = { scripts: new Map(), globals: new Map(), functions: [], uncertainNames: new Map() };
  const global = (name: string) => {
    let found = index.globals.get(name);
    if (!found) index.globals.set(name, found = { definitions: [], reads: [], writes: [] });
    return found;
  };
  for (const { uri, names } of scripts) {
    index.scripts.set(uri, names);
    for (const occurrence of names.uncertainNames) {
      let list = index.uncertainNames.get(occurrence.name);
      if (!list) index.uncertainNames.set(occurrence.name, list = []);
      list.push({ ...occurrence, uri });
    }
    for (const definition of names.functions) index.functions.push({ ...definition, uri });
    for (const definition of names.globals) global(definition.name).definitions.push({ ...definition, uri });
    for (const reference of names.references) {
      if (reference.local) continue;
      const entry = global(reference.name);
      const located = { ...reference, uri };
      if (reference.access !== "write") entry.reads.push(located);
      if (reference.access !== "read") entry.writes.push(located);
    }
  }
  return index;
}
