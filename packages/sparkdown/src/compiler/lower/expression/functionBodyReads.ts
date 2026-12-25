import { type SyntaxNode } from "@lezer/common";
import type { FunctionReads, Reference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FunctionReads";
import { isStoryNodeName } from "../../typecheck/bridge/LuauUnitNodes";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprSparkdownRegex,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstStatAssign,
  AstStatBlock,
  AstStatBreak,
  AstStatCompoundAssign,
  AstStatContinue,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownExplicit,
  AstStatTypeAlias,
  AstStatWhile,
  AstType,
  AstTypePack,
  visitAst,
  type AstLocal,
  type AstNode,
} from "../../typecheck/luau/Ast";

const NAMED_NODES = [
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprInterpString,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownInterpString,
  AstExprSparkdownRegex,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstStatBlock,
  AstStatBreak,
  AstStatContinue,
  AstStatExpr,
  AstStatIf,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownExplicit,
  AstStatTypeAlias,
  AstStatWhile,
] as const;

const STORY_DECLARATIONS: ReadonlySet<string> = nodeNameSet([
  "LuauDefine",
  "LuauLayout",
  "LuauScreen",
  "LuauComponent",
]);

const STRINGS: ReadonlySet<string> = nodeNameSet([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauInterpolatedString",
  "LuauInterpolatedStringExpression",
]);

const CHANGES_FIRST_ARGUMENT: ReadonlySet<string> = new Set([
  "setmetatable",
  "rawset",
  "table.insert",
  "table.remove",
  "table.sort",
  "table.clear",
  "table.freeze",
]);

const CHANGES_RECEIVER: ReadonlySet<string> = new Set(["insert", "remove", "sort", "clear", "freeze"]);

function holdsStorySyntax(node: SyntaxNode): boolean {
  let found = false;
  node.cursor().iterate(({ name }) => {
    if (STRINGS.has(name)) return false;
    found ||= STORY_DECLARATIONS.has(name) || isStoryNodeName(name);
    return !found;
  });
  return found;
}

const ungrouped = (expr: AstExpr): AstExpr => (expr instanceof AstExprGroup ? ungrouped(expr.expr) : expr);

function calledName(func: AstExpr): string | null {
  if (func instanceof AstExprGlobal) return func.name;
  if (!(func instanceof AstExprIndexName) || func.op !== ".") return null;
  const library = ungrouped(func.expr);
  return library instanceof AstExprGlobal ? `${library.name}.${func.index}` : null;
}

class BodyReader {
  private readonly _references: Reference[] = [];
  private readonly _writes = new Set<string>();
  private readonly _functionOf = new Map<AstLocal, AstExprFunction | null>();
  private readonly _localNames: Set<string>;
  private readonly _ownTables = new Set<AstLocal>();
  private readonly _reassigned = new Set<AstLocal>();
  private _function: AstExprFunction | null = null;
  private _callee: AstExpr | null = null;
  private _namesAll = true;

  constructor(private readonly _parameters: ReadonlySet<string>) {
    this._localNames = new Set(_parameters);
  }

  read(parameters: readonly AstLocal[], body: AstStatBlock): FunctionReads {
    for (const parameter of parameters) this.declare(parameter);
    this.noteReassigned(body);
    this.visit(body);
    return { references: this._references, writes: this._writes, namesAll: this._namesAll };
  }

  private declare(local: AstLocal): void {
    this._functionOf.set(local, this._function);
    this._localNames.add(local.name);
  }

  private noteReassigned(body: AstStatBlock): void {
    visitAst(body, {
      visit: (node) => {
        const targets =
          node instanceof AstStatAssign ? node.vars : node instanceof AstStatCompoundAssign ? [node.variable] : [];
        for (const target of targets.map(ungrouped)) {
          if (target instanceof AstExprLocal) this._reassigned.add(target.local);
        }
        return true;
      },
    });
  }

  private visit(root: AstNode): void {
    visitAst(root, { visit: (node) => this.enter(node) });
  }

  private enter(node: AstNode): boolean {
    if (node instanceof AstType || node instanceof AstTypePack) return false;
    if (node instanceof AstExpr) this._namesAll &&= node === this._callee || !CHANGES_FIRST_ARGUMENT.has(calledName(node) ?? "");
    if (node instanceof AstExprGlobal) this.refer(node.name);
    else if (node instanceof AstExprLocal) this._namesAll &&= this._functionOf.has(node.local);
    else if (node instanceof AstExprIndexName) return this.enterMember(node);
    else if (node instanceof AstExprSparkdownNew) this.refer(node.kindName || node.className, node.kindName ? node.className : null);
    else if (node instanceof AstExprCall) this.enterCall(node);
    else if (node instanceof AstExprFunction) return this.enterFunction(node);
    else if (node instanceof AstStatLocal) return this.enterLocal(node);
    else if (node instanceof AstStatLocalFunction) this.declare(node.name);
    else if (node instanceof AstStatFor) this.declare(node.variable);
    else if (node instanceof AstStatForIn) node.vars.forEach((variable) => this.declare(variable));
    else if (node instanceof AstStatAssign) node.vars.forEach((target) => this.assign(target));
    else if (node instanceof AstStatCompoundAssign) this.assign(node.variable);
    else this._namesAll &&= NAMED_NODES.some((named) => node instanceof named);
    return true;
  }

  private refer(name: string, member?: string | null): void {
    if (this._parameters.has(name)) return;
    this._references.push({ name, member, ...(this._localNames.has(name) ? { mayBeLocal: true } : {}) });
  }

  private enterMember(node: AstExprIndexName): boolean {
    const base = ungrouped(node.expr);
    if (!(base instanceof AstExprGlobal)) return true;
    this.refer(base.name, node.index);
    return false;
  }

  private enterCall({ func, args, malformed }: AstExprCall): void {
    const callee = ungrouped(func);
    this._callee = callee;
    const changed = CHANGES_FIRST_ARGUMENT.has(calledName(callee) ?? "")
      ? args[0]
      : callee instanceof AstExprIndexName && CHANGES_RECEIVER.has(callee.index)
        ? callee.expr
        : undefined;
    if (malformed || (changed && !this.isOwnTable(changed))) this._namesAll = false;
  }

  private enterFunction(node: AstExprFunction): boolean {
    const around = this._function;
    this._function = node;
    for (const parameter of node.self ? [node.self, ...node.args] : node.args) this.declare(parameter);
    this.visit(node.body);
    this._function = around;
    return false;
  }

  private enterLocal({ vars, values }: AstStatLocal): boolean {
    for (const value of values) this.visit(value);
    vars.forEach((variable, index) => {
      this.declare(variable);
      if (values[index] instanceof AstExprTable && !this._reassigned.has(variable)) this._ownTables.add(variable);
    });
    return false;
  }

  private assign(written: AstExpr): void {
    const target = ungrouped(written);
    if (target instanceof AstExprIndexName || target instanceof AstExprIndexExpr) {
      this._namesAll &&= this.isOwnTable(target.expr);
    } else if (target instanceof AstExprLocal) {
      this._namesAll &&= this.isOwn(target.local);
    } else if (target instanceof AstExprGlobal && this._parameters.has(target.name)) {
      this._namesAll &&= this._function === null;
    } else if (target instanceof AstExprGlobal) {
      this._writes.add(target.name);
    }
  }

  private isOwn(local: AstLocal): boolean {
    return this._functionOf.get(local) === this._function;
  }

  private isOwnTable(written: AstExpr): boolean {
    const expr = ungrouped(written);
    if (expr instanceof AstExprTable) return true;
    return expr instanceof AstExprLocal && this._ownTables.has(expr.local) && this.isOwn(expr.local);
  }
}

const NAMES_NOTHING: FunctionReads = { references: [], writes: new Set(), namesAll: false };

export function functionBodyReads(
  node: SyntaxNode,
  body: AstStatBlock | null | undefined,
  { parameters = [], parameterNames = [] }: {
    readonly parameters?: readonly AstLocal[];
    readonly parameterNames?: readonly string[];
  },
): FunctionReads {
  if (!body) return NAMES_NOTHING;
  const reads = new BodyReader(new Set(parameterNames)).read(parameters, body);
  return holdsStorySyntax(node) ? { ...reads, namesAll: false } : reads;
}
