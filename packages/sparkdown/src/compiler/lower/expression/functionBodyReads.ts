import { type SyntaxNode } from "@lezer/common";
import type { FunctionReads, GivenCall, Held, Reference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FunctionReads";
import { isStoryNodeName } from "../../typecheck/bridge/LuauUnitNodes";
import { nodeNameSet } from "../../syntax/ruleNames";
import { CHANGED_ARGUMENT, FIRST_ARGUMENT } from "../../../program/stdlib/changedArguments";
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

const CHANGES_RECEIVER: ReadonlySet<string> = new Set(["insert", "remove", "sort", "clear", "freeze", "move"]);

const DRAWS_RANDOM_NUMBER = "random";

const GLOBALS_TABLE = "_G";

const SELF = "self";

const ITERATORS: ReadonlySet<string> = new Set(["ipairs", "pairs"]);

const MADE_NODES = [
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprInterpString,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprTable,
  AstExprUnary,
] as const;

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

function holdsNamedValue(expr: AstExpr): boolean {
  if (!(expr instanceof AstExprTable)) return false;
  return expr.items.some(({ value }) => {
    const held = ungrouped(value);
    return held instanceof AstExprGlobal || held instanceof AstExprLocal || holdsNamedValue(held);
  });
}

class BodyReader {
  private readonly _references: Reference[] = [];
  private readonly _functionOf = new Map<AstLocal, AstExprFunction | null>();
  private _localsInScope: ReadonlySet<string>;
  private readonly _ownTables = new Set<AstLocal>();
  private readonly _reassigned = new Set<AstLocal>();
  private _function: AstExprFunction | null = null;
  private _callee: AstExpr | null = null;
  private readonly _calls: GivenCall[] = [];
  private readonly _changedNames: string[] = [];
  private readonly _changedTables: Reference[] = [];
  private readonly _changedParameters: number[] = [];
  private readonly _positionOf = new Map<AstLocal, number>();
  private readonly _madeFrom = new Map<AstLocal, AstExpr>();
  private _changesSelf = false;
  private _changesUntraced = false;
  private _callsValues = false;
  private _changesAnyTable = false;
  private _isUnread = false;
  private _namesAll = true;

  constructor(private readonly _parameters: ReadonlyMap<string, number>) {
    this._localsInScope = new Set(_parameters.keys());
  }

  read(parameters: readonly AstLocal[], body: AstStatBlock): FunctionReads {
    parameters.forEach((parameter, position) => {
      this._positionOf.set(parameter, position);
      this.declare(parameter);
    });
    this.noteReassigned(body);
    this.visit(body);
    return {
      references: this._references,
      changes: {
        names: this._changedNames,
        tables: this._changedTables,
        parameters: this._changedParameters,
        self: this._changesSelf,
        isUntraced: this._changesUntraced,
        anyTableReached: this._changesAnyTable,
      },
      calls: this._calls,
      callsValues: this._callsValues,
      isUnread: this._isUnread,
      namesAll: this._namesAll,
    };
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
    if (node instanceof AstExpr && node !== this._callee && CHANGED_ARGUMENT.has(calledName(node) ?? "")) {
      this.changeHeld(null);
    }
    if (node instanceof AstExprGlobal) this.refer(node.name);
    else if (node instanceof AstExprLocal) this.requireRead(this._functionOf.has(node.local));
    else if (node instanceof AstExprIndexName) return this.enterMember(node);
    else if (node instanceof AstExprSparkdownNew) this.referToMade(node);
    else if (node instanceof AstExprCall) this.enterCall(node);
    else if (node instanceof AstExprFunction) return this.enterFunction(node);
    else if (node instanceof AstStatLocal) return this.enterLocal(node);
    else if (node instanceof AstStatLocalFunction) this.declare(node.name);
    else if (node instanceof AstStatBlock) return this.inScope(() => node.body.forEach((statement) => this.visit(statement)));
    else if (node instanceof AstStatFor) return this.enterLoop([node.from, node.to, node.step], [node.variable], node.body);
    else if (node instanceof AstStatForIn) return this.enterIteration(node);
    else if (node instanceof AstStatRepeat) return this.enterRepeat(node);
    else if (node instanceof AstStatAssign) node.vars.forEach((target) => this.assign(target));
    else if (node instanceof AstStatCompoundAssign) this.assign(node.variable);
    else this.requireRead(NAMED_NODES.some((named) => node instanceof named));
    return true;
  }

  private requireRead(isRead: boolean): void {
    if (isRead) return;
    this._isUnread = true;
    this._namesAll = false;
  }

  private changeTable(written: AstExpr): void {
    if (!this.isOwnTable(written)) this.changeHeld(this.heldBy(written));
  }

  private changeHeld(held: Held): void {
    this._namesAll = false;
    if (held === null) this._changesUntraced = true;
    else if (held === "self") this._changesSelf = true;
    else if (held !== "own" && "parameter" in held) this._changedParameters.push(held.parameter);
    else if (held !== "own") {
      this._changedTables.push(held);
      return;
    }
    this._changesAnyTable = true;
  }

  private heldBy(written: AstExpr): Held {
    const expr = ungrouped(written);
    if (expr instanceof AstExprTypeAssertion) return this.heldBy(expr.expr);
    if (expr instanceof AstExprGlobal) return this.heldByName(expr.name);
    if (expr instanceof AstExprLocal) {
      if (this._reassigned.has(expr.local)) return null;
      const parameter = this._positionOf.get(expr.local);
      const madeFrom = this._madeFrom.get(expr.local);
      return parameter !== undefined ? { parameter } : madeFrom ? this.heldBy(madeFrom) : null;
    }
    if (!(expr instanceof AstExprIndexName) && !(expr instanceof AstExprIndexExpr)) {
      return MADE_NODES.some((made) => expr instanceof made) && !holdsNamedValue(expr) ? "own" : null;
    }
    const base = ungrouped(expr.expr);
    if (!(base instanceof AstExprGlobal) || this._parameters.has(base.name)) return this.heldBy(base);
    const key = expr instanceof AstExprIndexName ? expr.index : this.constantKey(expr);
    if (base.name === GLOBALS_TABLE) return { name: key ?? GLOBALS_TABLE };
    return expr instanceof AstExprIndexName ? { name: base.name, member: expr.index } : { name: base.name };
  }

  private heldByName(name: string): Held {
    if (name === SELF && this._parameters.has(name)) return "self";
    const parameter = this._parameters.get(name);
    return parameter === undefined ? { name } : { parameter };
  }

  private constantKey({ index }: AstExprIndexExpr): string | null {
    const key = ungrouped(index);
    return key instanceof AstExprConstantString ? key.value : null;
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

  private enterIteration({ values, vars, body }: AstStatForIn): false {
    const [iterated] = values;
    const isIterator = iterated instanceof AstExprCall && ITERATORS.has(calledName(ungrouped(iterated.func)) ?? "");
    const from = isIterator ? iterated.args[0] : iterated;
    if (from) for (const variable of vars) this._madeFrom.set(variable, from);
    return this.enterLoop(values, vars, body);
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
    this.requireRead(!malformed);
    if (isRandom) this._namesAll = false;
    if (changed) this.changeTable(changed);
    if (position === undefined) this.noteCall(callee, args);
  }

  private noteCall(callee: AstExpr, args: readonly AstExpr[]): void {
    const given = args.map((argument) => this.heldBy(argument));
    const holder = callee instanceof AstExprIndexName ? ungrouped(callee.expr) : callee;
    if (callee instanceof AstExprIndexName && callee.op === ":") {
      this._calls.push({ name: callee.index, receiver: this.heldBy(callee.expr), given });
    } else if (holder instanceof AstExprGlobal && !this._parameters.has(holder.name)) {
      this._calls.push({ name: holder.name, given });
    } else {
      this._callsValues = true;
    }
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
      const value = values[index];
      if (value) this._madeFrom.set(variable, value);
      if (value instanceof AstExprTable && !this._reassigned.has(variable)) this._ownTables.add(variable);
    });
    return false;
  }

  private assign(written: AstExpr): void {
    const target = ungrouped(written);
    if (target instanceof AstExprIndexName || target instanceof AstExprIndexExpr) {
      const isGlobal = target.expr instanceof AstExprGlobal && target.expr.name === GLOBALS_TABLE;
      const held = isGlobal ? this.heldBy(target) : null;
      if (held && typeof held === "object" && "name" in held && held.name !== GLOBALS_TABLE) this.changeName(held.name);
      else this.changeTable(target.expr);
    } else if (target instanceof AstExprLocal) {
      this._namesAll &&= this.isOwn(target.local);
    } else if (!(target instanceof AstExprGlobal)) {
      this.requireRead(false);
    } else if (!this._parameters.has(target.name)) {
      this.changeName(target.name);
    } else {
      this._namesAll &&= this._function === null;
    }
  }

  private changeName(name: string): void {
    this._changedNames.push(name);
    this._namesAll = false;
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

const UNREAD: FunctionReads = {
  references: [],
  changes: { names: [], tables: [], parameters: [], self: false, isUntraced: false, anyTableReached: false },
  calls: [],
  callsValues: false,
  isUnread: true,
  namesAll: false,
};

export function functionBodyReads(
  node: SyntaxNode,
  body: AstStatBlock | null | undefined,
  { parameters = [], parameterNames = [] }: {
    readonly parameters?: readonly AstLocal[];
    readonly parameterNames?: readonly string[];
  },
): FunctionReads {
  if (!body) return UNREAD;
  const positions = new Map(parameterNames.map((name, index) => [name, index - (parameterNames[0] === SELF ? 1 : 0)]));
  const reads = new BodyReader(positions).read(parameters, body);
  return holdsStorySyntax(node) ? { ...reads, isUnread: true, namesAll: false } : reads;
}
