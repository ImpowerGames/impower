import type { Tree } from "@lezer/common";
import {
  AstExpr,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprError,
  AstExprFunction,
  AstExprGlobal,
  AstExprIndexName,
  AstExprLocal,
  AstExprSparkdownFlowArgument,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprTable,
  AstExprVarargs,
  AstStat,
  AstStatAssign,
  AstStatBlock,
  AstStatBreak,
  AstStatContinue,
  AstStatError,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatWhile,
  AstTypeReference,
  getFunctionNameAsString,
  visitAst,
  type AstLocal,
  type AstNode,
  type SparkdownArmFlow,
} from "../typecheck/luau/Ast";
import { armFlowOf, doesCallError, getFallthrough } from "../typecheck/luau/DataFlowGraph";
import type { Location } from "../typecheck/luau/Location";
import { isAuthoredLuauName, type LuauNameFacts, type NameRange } from "./luauNames";
import { AlternatorArmBlock, ArmBlock, isAlternatorExpr } from "../typecheck/bridge/readLuauAst";
import {
  duplicateFunctionMessage,
  functionUnusedMessage,
  isLocalWrite,
  isTypeNode,
  keywordWords,
  Offsets,
  readToEnd,
  type AlternatorArms,
  type GlobalShadowCandidate,
  type LuauLint,
} from "./luauLintSupport";

const enum Exit {
  None = 0,
  Continue = 1,
  Break = 2,
  Return = 3,
  Error = 4,
}

const EXIT_REASON: Record<Exit, string> = {
  [Exit.None]: "",
  [Exit.Continue]: "continues",
  [Exit.Break]: "breaks",
  [Exit.Return]: "returns",
  [Exit.Error]: "errors",
};

export function lintUnreachable(fn: AstExprFunction, offsets: Offsets, out: LuauLint[], arms: AlternatorArms): void {
  const travelled = new Set<SparkdownArmFlow>();
  const travelArms = (flow: SparkdownArmFlow): Exit => {
    travelled.add(flow);
    const exits = flow.blocks.map(travel);
    return flow.alwaysRunsOne ? Math.min(...exits) : Exit.None;
  };
  const travel = (stat: AstStat): Exit => {
    if (stat instanceof AstStatIf) {
      const thenExit = travel(stat.thenbody);
      const elseExit = stat.elsebody ? travel(stat.elsebody) : Exit.None;
      return Math.min(thenExit, elseExit);
    }
    if (stat instanceof AstStatBlock) {
      for (let i = 0; i < stat.body.length; i++) {
        const si = stat.body[i]!;
        const step = travel(si);
        if (step === Exit.None) continue;
        if (step === Exit.Error && si instanceof AstStatExpr && si.expr instanceof AstExprCall && i + 1 === stat.body.length - 1 && stat.body[i + 1] instanceof AstStatReturn) {
          return step;
        }
        const next = stat.body[i + 1];
        if (next && !(next instanceof AstStatError)) {
          out.push({ code: "UnreachableCode", ...offsets.range(next.location), message: `Unreachable code (previous statement always ${EXIT_REASON[step]})` });
        }
        return step;
      }
      return Exit.None;
    }
    if (stat instanceof AstStatBreak) return Exit.Break;
    if (stat instanceof AstStatContinue) return Exit.Continue;
    if (stat instanceof AstStatReturn) return Exit.Return;
    if (stat instanceof AstStatExpr) {
      if (stat.expr instanceof AstExprCall) return doesCallError(stat.expr) ? Exit.Error : Exit.None;
      return isAlternatorExpr(stat.expr) && stat.expr.armFlow ? travelArms(stat.expr.armFlow) : Exit.None;
    }
    if (stat instanceof AstStatWhile || stat instanceof AstStatRepeat || stat instanceof AstStatFor || stat instanceof AstStatForIn) {
      travel(stat.body);
      return Exit.None;
    }
    return Exit.None;
  };
  arms.walk(fn, offsets, (node) => {
    if (isTypeNode(node)) return false;
    if (node instanceof AstExprFunction) travel(node.body);
    else if (isAlternatorExpr(node) && node.armFlow && !travelled.has(node.armFlow)) travelArms(node.armFlow);
    return true;
  });
}

function alwaysTrue(expr: AstExpr): boolean {
  return (expr instanceof AstExprConstantBool && expr.value) || expr instanceof AstExprConstantNumber || expr instanceof AstExprConstantString;
}

function firstValueReturn(body: AstStatBlock): AstStatReturn | undefined {
  let found: AstStatReturn | undefined;
  const visitor = {
    visit(node: AstNode): boolean {
      if (found || node instanceof AstExpr || isTypeNode(node)) return false;
      if (node instanceof AstStatReturn && node.list.length) found = node;
      else if (node instanceof AstStatExpr) for (const block of armFlowOf(node)?.blocks ?? []) visitAst(block, visitor);
      return true;
    },
  };
  visitAst(body, visitor);
  return found;
}

export function lintImplicitReturns(fn: AstExprFunction, offsets: Offsets, out: LuauLint[], arms: AlternatorArms): void {
  arms.walk(fn, offsets, (node) => {
    if (isTypeNode(node)) return false;
    if (!(node instanceof AstExprFunction)) return true;
    const valueReturn = firstValueReturn(node.body);
    const end = valueReturn && getFallthrough(node.body, alwaysTrue);
    if (!valueReturn || !end) return true;
    const range = offsets.range(end.location);
    const { begin, end: last } = end.location;
    if (!((end instanceof AstStatExpr && !armFlowOf(end)) || end instanceof AstStatAssign || end instanceof AstStatLocal) && begin.line !== last.line) {
      range.from = range.to - Math.min(3, last.column);
    }
    const name = node.debugname ? ` '${node.debugname}'` : "";
    out.push({
      code: "ImplicitReturn",
      ...range,
      message: `Function${name} can implicitly return no values even though there's an explicit return at line ${offsets.line(valueReturn.location.begin) + 1}; add explicit return to silence`,
    });
    return true;
  });
}

interface UnusedLocalScan {
  arms: AlternatorArms;
  declared: AstLocal[];
  localFunctions: AstLocal[];
  used: Set<AstLocal>;
  typeNames: { name: string; at: number }[];
  methodReads: { name: string; at: number }[];
  bindings: { local: AstLocal; from: number; to: number }[];
  blocks: { block: AstStatBlock; from: number; to: number }[];
  repeatEnds: Map<AstStatBlock, number>;
  declaredStatements: { stat: AstStat; locals: AstLocal[]; from: number; offsets: Offsets }[];
}

function bindDeclarations(scan: UnusedLocalScan, node: AstNode, offsets: Offsets, own: boolean): void {
  const bindBody = (locals: AstLocal[], body: AstStatBlock) => {
    for (const local of locals) scan.bindings.push({ local, from: offsets.of(body.location.begin), to: offsets.of(body.location.end) });
  };
  if (node instanceof AstStatBlock) {
    scan.blocks.push({ block: node, from: offsets.of(node.location.begin), to: offsets.of(node.location.end) });
  } else if (node instanceof AstStatRepeat) scan.repeatEnds.set(node.body, offsets.of(node.location.end));
  else if (node instanceof AstExprFunction) bindBody([...(node.self ? [node.self] : []), ...node.args], node.body);
  else if (node instanceof AstStatFor) bindBody([node.variable], node.body);
  else if (node instanceof AstStatForIn) bindBody(node.vars, node.body);
  else if (node instanceof AstStatLocalFunction) {
    if (own) scan.localFunctions.push(node.name);
    scan.declaredStatements.push({ stat: node, locals: [node.name], from: offsets.of(node.func.body.location.begin), offsets });
  } else if (node instanceof AstStatLocal) {
    if (own) scan.declared.push(...node.vars);
    scan.declaredStatements.push({ stat: node, locals: node.vars, from: offsets.of(node.location.end), offsets });
  }
}

function scanLocals(scan: UnusedLocalScan, offsets: Offsets, own: boolean): (node: AstNode, walk: (node: AstNode) => void) => boolean {
  const readByName = (node: AstExprGlobal) => {
    if (!own && node.name !== "self") scan.methodReads.push({ name: node.name, at: offsets.of(node.location.begin) }); // not a node name
  };
  return (node, walk) => {
    if (node instanceof AstExprSparkdownPicture) return false;
    bindDeclarations(scan, node, offsets, own);
    if (node instanceof AstStatAssign) {
      for (const target of node.vars) if (!isLocalWrite(target) && !(target instanceof AstExprGlobal)) walk(target);
      for (const value of node.values) walk(value);
      return false;
    }
    if (node instanceof AstExprLocal) {
      scan.used.add(node.local);
    } else if (node instanceof AstExprGlobal) {
      readByName(node);
    } else if (node instanceof AstExprSparkdownNew) {
      if (node.definitionName instanceof AstExprGlobal) readByName(node.definitionName);
    } else if (node instanceof AstTypeReference) {
      if (own) scan.typeNames.push({ name: node.prefix ?? node.name, at: offsets.of(node.location.begin) });
    }
    return true;
  };
}

function resolveBindingAt(bindings: readonly { local: AstLocal; from: number; to: number }[], name: string, at: number): AstLocal | undefined {
  let found: { local: AstLocal; from: number } | undefined;
  for (const binding of bindings) {
    if (binding.local.name !== name || binding.from > at || at > binding.to) continue;
    if (!found || binding.from >= found.from) found = binding;
  }
  return found?.local;
}

function collectDeclaredBindings(scan: UnusedLocalScan, fnTo: number): void {
  for (const { stat, locals, from, offsets: declOffsets } of scan.declaredStatements) {
    const at = declOffsets.of(stat.location.begin);
    let to = fnTo;
    let innermost = -1;
    for (const block of scan.blocks) {
      if (block.from <= at && declOffsets.of(stat.location.end) <= block.to && block.from >= innermost) {
        innermost = block.from;
        to = scan.repeatEnds.get(block.block) ?? block.to;
      }
    }
    for (const local of locals) scan.bindings.push({ local, from, to });
  }
}

function reportUnusedBindings(
  locals: readonly AstLocal[],
  offsets: Offsets,
  used: ReadonlySet<AstLocal>,
  code: "LocalUnused" | "FunctionUnused",
  formatMessage: (name: string) => string,
  out: LuauLint[],
): void {
  for (const local of locals) {
    if (!isAuthoredLuauName(local.name) || local.name.startsWith("_") || used.has(local)) continue;
    out.push({ code, ...offsets.range(local.location), message: formatMessage(local.name) });
  }
}

export interface DefineMemberReading {
  expr: AstExpr;
  offsets: Offsets;
  method: boolean;
}

export interface LintedFunction {
  fn: AstExprFunction;
  tree: Tree;
  text: string;
  offsets: Offsets;
  arms: AlternatorArms;
}

export function lintUnusedLocals(
  { fn, tree, text, offsets, arms }: LintedFunction,
  out: LuauLint[],
  isBroken: () => boolean,
  members: readonly DefineMemberReading[] = [],
): void {
  const scan: UnusedLocalScan = {
    arms,
    declared: [],
    localFunctions: [],
    used: new Set(),
    typeNames: [],
    methodReads: [],
    bindings: [],
    blocks: [],
    repeatEnds: new Map(),
    declaredStatements: [],
  };
  arms.walkFunction(fn, offsets, scanLocals(scan, offsets, true));
  const fnFrom = offsets.of(fn.location.begin);
  const fnTo = offsets.of(fn.location.end);
  const methodRanges: { from: number; to: number }[] = [];
  for (const { expr, offsets: memberOffsets, method } of members) {
    const range = memberOffsets.range(expr.location);
    if (range.from < fnFrom || fnTo < range.to) continue;
    if (method) methodRanges.push(range);
    else if (range.from === fnFrom && range.to === fnTo) continue;
    arms.walkMember(expr, memberOffsets, scanLocals(scan, memberOffsets, false));
  }
  collectDeclaredBindings(scan, fnTo);
  for (const { name, at } of scan.methodReads) {
    const local = resolveBindingAt(scan.bindings, name, at);
    if (local) scan.used.add(local);
  }
  const names = new Set([...scan.declared, ...scan.localFunctions].map(({ name }) => name));
  for (const { name, at } of scan.typeNames) {
    const local = names.has(name) ? resolveBindingAt(scan.bindings, name, at) : undefined;
    if (local) scan.used.add(local);
  }
  for (const { name, at } of keywordWords(tree, text, fnFrom, fnTo, names)) {
    if (name === "self" && methodRanges.some((range) => range.from <= at && at <= range.to)) continue;
    const local = resolveBindingAt(scan.bindings, name, at);
    if (local) scan.used.add(local);
  }
  reportUnusedBindings(scan.declared, offsets, scan.used, "LocalUnused", (name) => `Variable '${name}' is never used; prefix with '_' to silence`, out);
  if (!isBroken()) reportUnusedBindings(scan.localFunctions, offsets, scan.used, "FunctionUnused", functionUnusedMessage, out);
}

export function lintLocalShadows(
  { fn, tree, text, offsets, arms }: LintedFunction,
  out: LuauLint[],
  globals: GlobalShadowCandidate[],
  published: (local: AstLocal) => boolean,
): void {
  const placed = new Set<AstLocal>();
  const statementOf = new Map<AstLocal, AstNode>();
  const localFunctions = new Set<AstLocal>();
  const parameters = new Set<AstLocal>();
  const used = new Set<AstLocal>();
  const declare = (...locals: AstLocal[]) => {
    for (const local of locals) placed.add(local);
  };
  arms.walk(fn, offsets, (node, walk) => {
    if (node instanceof AstExprFunction) {
      const own = [...(node.self ? [node.self] : []), ...node.args];
      declare(...own);
      for (const local of own) parameters.add(local);
    } else if (node instanceof AstStatFor) declare(node.variable);
    else if (node instanceof AstStatForIn) declare(...node.vars);
    else if (node instanceof AstStatLocalFunction) {
      declare(node.name);
      localFunctions.add(node.name);
      statementOf.set(node.name, node);
    } else if (node instanceof AstStatLocal) {
      declare(...node.vars);
      for (const local of node.vars) statementOf.set(local, node);
    }
    if (node instanceof AstStatAssign) {
      for (const target of node.vars) if (!isLocalWrite(target)) walk(target);
      for (const value of node.values) walk(value);
      return false;
    }
    if (node instanceof AstExprLocal) used.add(node.local);
    return true;
  });
  const names = new Set([...placed].map((local) => local.name));
  const uncertain = new Set(keywordWords(tree, text, offsets.of(fn.location.begin), offsets.of(fn.location.end), names).map(({ name }) => name));
  for (const local of placed) {
    if (!used.has(local) || !isAuthoredLuauName(local.name) || local.name.startsWith("_") || uncertain.has(local.name)) continue;
    let shadow = local.shadow;
    while (shadow && !placed.has(shadow) && published(shadow)) shadow = shadow.shadow;
    if (!shadow) {
      globals.push({ name: local.name, ...offsets.range(local.location) });
      continue;
    }
    if (shadow.functionDepth !== local.functionDepth) continue;
    if (localFunctions.has(local) && localFunctions.has(shadow)) continue;
    const recorded = statementOf.has(shadow) || parameters.has(shadow) || used.has(shadow);
    if (recorded && statementOf.get(local) === statementOf.get(shadow)) continue;
    out.push({ code: "LocalShadow", ...offsets.range(local.location), message: `Variable '${local.name}' shadows previous declaration at line ${offsets.line(shadow.location.begin) + 1}` });
  }
}

export function lintDuplicateFunctions(
  root: AstNode,
  offsets: Offsets,
  out: LuauLint[],
  errors: readonly { location: Location }[],
  uncertain: readonly LuauNameFacts["uncertainNames"][number][],
  arms: AlternatorArms,
  plainNamesCovered?: AstStatBlock,
): void {
  const complete = (stat: AstStat) => !errors.some((error) => stat.location.overlaps(error.location));
  arms.walk(root, offsets, (node) => {
    if (isTypeNode(node) || node instanceof AstStatError || node instanceof AstExprError) return false;
    if (node instanceof AstExprFunction && !readToEnd(node)) return false;
    if (node instanceof AstStat && !(node instanceof AstStatBlock) && !complete(node)) return false;
    if (!(node instanceof AstStatBlock)) return true;
    if (!node.hasEnd) return false;
    const block = offsets.range(node.location);
    const unsure = (name: string) => uncertain.some((occurrence) => occurrence.name === name && block.from <= occurrence.from && occurrence.to <= block.to);
    const first = new Map<string, Location>();
    for (const stat of node.body) {
      let name = "";
      let location: Location | undefined;
      if (stat instanceof AstStatFunction) {
        name = getFunctionNameAsString(stat.name) ?? "";
        location = stat.name.location;
        if (node === plainNamesCovered && !(stat.name instanceof AstExprIndexName)) continue;
      } else if (stat instanceof AstStatLocalFunction) {
        name = stat.name.name;
        location = stat.name.location;
        if (node === plainNamesCovered) continue;
      }
      if (!name || !location || !isAuthoredLuauName(name) || !complete(stat) || unsure(name.split(".")[0]!)) continue;
      const defined = first.get(name);
      if (!defined) first.set(name, location);
      else out.push({ code: "DuplicateFunction", ...offsets.range(location), message: duplicateFunctionMessage(name, offsets.line(defined.begin) + 1) });
    }
    return true;
  });
}

export function lintPlaceholderReads({ fn, offsets, arms }: LintedFunction, out: LuauLint[]): void {
  const isPlaceholder = (expr: AstExpr) => (expr instanceof AstExprLocal && expr.local.name === "_") || (expr instanceof AstExprGlobal && expr.name === "_"); // not a node name
  arms.walk(fn, offsets, (node, walk) => {
    if (isTypeNode(node)) return false;
    if (node instanceof AstStatAssign) {
      for (const target of node.vars) if (!isPlaceholder(target)) walk(target);
      for (const value of node.values) walk(value);
      return false;
    }
    if (node instanceof AstStatFunction) {
      if (!isPlaceholder(node.name)) walk(node.name);
      walk(node.func);
      return false;
    }
    if (node instanceof AstExpr && isPlaceholder(node)) {
      out.push({ code: "PlaceholderRead", ...offsets.range(node.location), message: "Placeholder value '_' is read here; consider using a named variable" });
    }
    return true;
  });
}

function returnsMany(expr: AstExpr | undefined): boolean {
  return expr instanceof AstExprCall || expr instanceof AstExprVarargs;
}

export function lintUninitializedLocals({ fn, tree, text, offsets, arms }: LintedFunction, out: LuauLint[], broken: boolean): void {
  if (broken) return;
  const locals = new Map<AstLocal, { defined: boolean; initialized: boolean; assigned: boolean; firstUse?: NameRange }>();
  const local = (key: AstLocal) => {
    let found = locals.get(key);
    if (!found) locals.set(key, (found = { defined: false, initialized: false, assigned: false }));
    return found;
  };
  arms.walk(fn, offsets, (node, walk) => {
    const assign = (target: AstExpr) => {
      if (!isLocalWrite(target)) return walk(target);
      const written = target instanceof AstExprError ? target.expressions[0] : target;
      if (written instanceof AstExprLocal) local(written.local).assigned = true;
    };
    if (isTypeNode(node)) return false;
    if (node instanceof AstStatLocal) {
      const many = returnsMany(node.values[node.values.length - 1]);
      node.vars.forEach((key, i) => {
        const found = local(key);
        found.defined = true;
        found.initialized = many || i < node.values.length;
      });
      return true;
    }
    if (node instanceof AstStatAssign) {
      for (const target of node.vars) assign(target);
      for (const value of node.values) walk(value);
      return false;
    }
    if (node instanceof AstStatFunction) {
      assign(node.name);
      walk(node.func);
      return false;
    }
    if (node instanceof AstExprLocal) {
      local(node.local).firstUse ??= offsets.range(node.location);
      return false;
    }
    return true;
  });
  const found = [...locals].filter(([key, l]) => l.defined && !l.initialized && !l.assigned && l.firstUse && isAuthoredLuauName(key.name));
  if (!found.length) return;
  const uncertain = new Set(keywordWords(tree, text, offsets.of(fn.location.begin), offsets.of(fn.location.end), new Set(found.map(([key]) => key.name))).map(({ name }) => name));
  for (const [key, { firstUse }] of found) {
    if (uncertain.has(key.name)) continue;
    out.push({
      code: "UninitializedLocal",
      ...firstUse!,
      message: `Variable '${key.name}' defined at line ${offsets.line(key.location.begin) + 1} is never initialized or assigned; initialize with 'nil' to silence`,
    });
  }
}

export function lintUnbalancedAssignments(root: AstNode, text: string, offsets: Offsets, out: LuauLint[], unsure: (range: NameRange) => boolean, arms: AlternatorArms): void {
  arms.walk(root, offsets, (node) => {
    if (isTypeNode(node)) return false;
    if (!(node instanceof AstStatLocal || node instanceof AstStatAssign)) return true;
    const vars = node.vars.length;
    const values = node.values.length;
    if (vars === values || values === 0) return true;
    const { begin, end } = node.location;
    if (arms.errorsAt(offsets).some(({ location }) => location.begin.line <= end.line && begin.line <= location.end.line)) return true;
    const range = offsets.range(node.location);
    if (unsure(range) || /^store\b/.test(text.slice(range.from, range.from + 6))) return true;
    const last = node.values[values - 1];
    let message: string | undefined;
    if (vars < values) message = `Assigning ${values} values to ${vars} variables leaves some values unused`;
    else if (!returnsMany(last) && !(last instanceof AstExprConstantNil)) {
      message = `Assigning ${values} values to ${vars} variables initializes extra variables with nil; add 'nil' to value list to silence`;
    }
    if (message) out.push({ code: "UnbalancedAssignment", ...range, message });
    return true;
  });
}

export function lintDuplicateLocals(
  root: AstNode,
  offsets: Offsets,
  out: LuauLint[],
  errors: readonly { location: Location }[],
  published: (local: AstLocal) => boolean,
  flowParameter: (offsets: Offsets, local: AstLocal) => boolean,
  arms: AlternatorArms,
): void {
  const check = (owner: AstNode, inList: (location: Location) => boolean, declared: readonly AstLocal[], checked: readonly AstLocal[], kind: string, self?: AstLocal) => {
    const own = new Set(declared);
    for (const local of checked) {
      const shadow = local.shadow;
      if (!shadow || !own.has(shadow) || local.name === "_" || !isAuthoredLuauName(local.name) || published(local) || flowParameter(offsets, local)) continue; // not a node name
      if (errors.some(({ location }) => location.end.ge(owner.location.begin) && inList(location))) return;
      const line = offsets.line(shadow.location.begin);
      const message =
        shadow === self
          ? "Function parameter 'self' already defined implicitly"
          : line === offsets.line(local.location.begin)
            ? `${kind} '${local.name}' already defined on column ${shadow.location.begin.column + 1}`
            : `${kind} '${local.name}' already defined on line ${line + 1}`;
      out.push({ code: "DuplicateLocal", ...offsets.range(local.location), message });
    }
  };
  arms.walk(root, offsets, (node) => {
    if (isTypeNode(node)) return false;
    if (node instanceof AstStatLocal) {
      const first = node.values[0]?.location.begin;
      check(node, (location) => (first ? location.begin.lt(first) : location.begin.line <= node.location.end.line), node.vars, node.vars, "Variable");
    } else if (node instanceof AstExprFunction && node.argLocation) {
      check(node, (location) => location.begin.lt(node.body.location.begin), [...(node.self ? [node.self] : []), ...node.args], node.args, "Function parameter", node.self);
    }
    return true;
  });
}

function isStatement(stat: AstStat): boolean {
  return !(stat instanceof AstStatExpr) || stat.expr instanceof AstExprCall || isAlternatorExpr(stat.expr);
}

export function lintStatementLayout(
  root: AstNode,
  offsets: Offsets,
  out: LuauLint[],
  errors: readonly { location: Location }[],
  sameLines: Set<number>,
  arms: AlternatorArms,
): void {
  const stack: { column: number; lastLine: number; flagged: boolean }[] = [];
  const complete = (stat: AstStat) => !errors.some((error) => stat.location.overlaps(error.location));
  arms.walk(root, offsets, (node) => {
    if (isTypeNode(node) || node instanceof AstStatError || node instanceof AstExprError) return false;
    if (node instanceof AstExprFunction && !readToEnd(node)) return false;
    if (node instanceof AstStat && !(node instanceof AstStatBlock) && !complete(node)) return false;
    if (!(node instanceof AstStatBlock)) return true;
    if (!node.hasEnd) return false;
    for (let i = 1; i < node.body.length; i++) {
      const stat = node.body[i]!;
      const previous = node.body[i - 1]!;
      const line = offsets.line(stat.location.begin);
      if (!complete(stat) || !complete(previous) || previous instanceof AstStatError || stat instanceof AstStatError) continue;
      if (offsets.line(previous.location.end) !== line || sameLines.has(line)) continue;
      if (previous.hasSemicolon || stat.explicitMark || !isStatement(stat) || (previous instanceof AstStatLocal && stat instanceof AstStatBlock)) continue;
      const remedy = node instanceof AlternatorArmBlock ? "put it on its own line" : "add semi-colon on previous statement";
      out.push({ code: "SameLineStatement", ...offsets.range(stat.location), message: `A new statement is on the same line; ${remedy} to silence` });
      sameLines.add(line);
    }
    return true;
  });
  arms.walk(root, offsets, (node, walk) => {
    if (isTypeNode(node) || node instanceof AstStatError || node instanceof AstExprError) return false;
    if (node instanceof AstExprFunction && !readToEnd(node)) return false;
    if (node instanceof AstStatBlock) {
      if (!node.hasEnd) return false;
      const bar = node instanceof ArmBlock ? node.bar : undefined;
      for (const stat of node.body) {
        if (!complete(stat)) continue;
        const { begin } = stat.explicitMark ?? stat.location;
        const column = bar?.line === begin.line ? Math.min(bar.column, begin.column) : begin.column;
        stack.push({ column, lastLine: offsets.line(stat.location.begin), flagged: !isStatement(stat) });
        walk(stat);
        stack.pop();
      }
      return false;
    }
    if (node instanceof AstExprTable || node instanceof AstExprSparkdownFlowArgument) return false;
    if (node instanceof AstStatRepeat) {
      walk(node.body);
      return false;
    }
    const statement = stack[stack.length - 1];
    if (node instanceof AstExpr && statement && !statement.flagged) {
      const line = offsets.line(node.location.begin);
      if (line > statement.lastLine) {
        statement.lastLine = line;
        if (node.location.begin.column <= statement.column) {
          out.push({ code: "MultiLineStatement", ...offsets.range(node.location), message: "Statement spans multiple lines; use indentation to silence" });
          statement.flagged = true;
        }
      }
    }
    return true;
  });
}
