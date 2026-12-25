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
  AstStatBreak,
  AstStatContinue,
  AstStatExpr,
  AstStatIf,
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

const FIRST_ARGUMENT = 0;
const LAST_ARGUMENT_OF_MOVE = 4;

const CHANGED_ARGUMENT: ReadonlyMap<string, number> = new Map([
  ["setmetatable", FIRST_ARGUMENT],
  ["rawset", FIRST_ARGUMENT],
  ["table.insert", FIRST_ARGUMENT],
  ["table.remove", FIRST_ARGUMENT],
  ["table.sort", FIRST_ARGUMENT],
  ["table.clear", FIRST_ARGUMENT],
  ["table.freeze", FIRST_ARGUMENT],
  ["table.move", LAST_ARGUMENT_OF_MOVE],
]);

const CHANGES_RECEIVER: ReadonlySet<string> = new Set(["insert", "remove", "sort", "clear", "freeze", "move"]);

const DRAWS_RANDOM_NUMBER = "random";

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
  private readonly _functionOf = new Map<AstLocal, AstExprFunction | null>();
  private _localsInScope: ReadonlySet<string>;
  private readonly _ownTables = new Set<AstLocal>();
  private readonly _reassigned = new Set<AstLocal>();
  private _function: AstExprFunction | null = null;
  private _callee: AstExpr | null = null;
  private _namesAll = true;

  constructor(private readonly _parameters: ReadonlySet<string>) {
    this._localsInScope = _parameters;
  }

  read(parameters: readonly AstLocal[], body: AstStatBlock): FunctionReads {
    for (const parameter of parameters) this.declare(parameter);
    this.noteReassigned(body);
    this.visit(body);
    return { references: this._references, namesAll: this._namesAll };
  }

  private declare(local: AstLocal): void {
    this._functionOf.set(local, this._function);
    this._localsInScope = new Set([...this._localsInScope, local.name]);
  }

  private inScope(read: () => void): false {
    const around = this._localsInScope;
    read();
    this._localsInScope = around;
    return false;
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
    if (node instanceof AstExpr) this._namesAll &&= node === this._callee || !CHANGED_ARGUMENT.has(calledName(node) ?? "");
    if (node instanceof AstExprGlobal) this.refer(node.name);
    else if (node instanceof AstExprLocal) this._namesAll &&= this._functionOf.has(node.local);
    else if (node instanceof AstExprIndexName) return this.enterMember(node);
    else if (node instanceof AstExprSparkdownNew) this.referToMade(node);
    else if (node instanceof AstExprCall) this.enterCall(node);
    else if (node instanceof AstExprFunction) return this.enterFunction(node);
    else if (node instanceof AstStatLocal) return this.enterLocal(node);
    else if (node instanceof AstStatLocalFunction) this.declare(node.name);
    else if (node instanceof AstStatBlock) return this.inScope(() => node.body.forEach((statement) => this.visit(statement)));
    else if (node instanceof AstStatFor) return this.enterLoop([node.from, node.to, node.step], [node.variable], node.body);
    else if (node instanceof AstStatForIn) return this.enterLoop(node.values, node.vars, node.body);
    else if (node instanceof AstStatRepeat) return this.enterRepeat(node);
    else if (node instanceof AstStatAssign) node.vars.forEach((target) => this.assign(target));
    else if (node instanceof AstStatCompoundAssign) this.assign(node.variable);
    else this._namesAll &&= NAMED_NODES.some((named) => node instanceof named);
    return true;
  }

  private refer(name: string, member?: string | null): void {
    if (!this._parameters.has(name)) this._references.push({ name, member });
  }

  private referToMade({ kindName, className }: AstExprSparkdownNew): void {
    const name = kindName || className;
    if (!this._localsInScope.has(name)) this.refer(name, kindName ? className : null);
  }

  private enterLoop(values: readonly (AstExpr | undefined)[], variables: readonly AstLocal[], body: AstStatBlock): false {
    for (const value of values) if (value) this.visit(value);
    return this.inScope(() => {
      variables.forEach((variable) => this.declare(variable));
      this.visit(body);
    });
  }

  private enterRepeat({ body, condition }: AstStatRepeat): false {
    return this.inScope(() => {
      body.body.forEach((statement) => this.visit(statement));
      this.visit(condition);
    });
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
    const method = callee instanceof AstExprIndexName ? callee : undefined;
    const position = CHANGED_ARGUMENT.get(calledName(callee) ?? "");
    const changed =
      position !== undefined
        ? (args[position] ?? args[FIRST_ARGUMENT])
        : method && CHANGES_RECEIVER.has(method.index)
          ? method.expr
          : undefined;
    const isRandom = method?.op === ":" && method.index === DRAWS_RANDOM_NUMBER;
    if (malformed || isRandom || (changed && !this.isOwnTable(changed))) this._namesAll = false;
  }

  private enterFunction(node: AstExprFunction): boolean {
    const around = this._function;
    this._function = node;
    this.inScope(() => {
      for (const parameter of node.self ? [node.self, ...node.args] : node.args) this.declare(parameter);
      this.visit(node.body);
    });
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
    } else {
      this._namesAll &&= target instanceof AstExprGlobal && this._parameters.has(target.name) && this._function === null;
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

const UNREAD: FunctionReads = { references: [], namesAll: false };

export function functionBodyReads(
  node: SyntaxNode,
  body: AstStatBlock | null | undefined,
  { parameters = [], parameterNames = [] }: {
    readonly parameters?: readonly AstLocal[];
    readonly parameterNames?: readonly string[];
  },
): FunctionReads {
  if (!body) return UNREAD;
  const reads = new BodyReader(new Set(parameterNames)).read(parameters, body);
  return holdsStorySyntax(node) ? { ...reads, namesAll: false } : reads;
}
