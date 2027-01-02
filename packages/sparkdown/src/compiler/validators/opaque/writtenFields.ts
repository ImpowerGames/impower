import { constantNumber } from "../../lower/define/configDefineEval";
import { branchesOf } from "../../typecheck/bridge/logicalValues";
import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantNil,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatAssign,
  AstStatForIn,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatReturn,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  visitAst,
  type AstExpr,
  type AstExprTableItem,
  type AstLocal,
  type AstStatBlock,
} from "../../typecheck/luau/Ast";

export type FieldPath = readonly string[];

export interface WrittenField {
  path: FieldPath;
  value: AstExpr | undefined;
}

type Holder = AstLocal | string;

interface Place {
  name: string | undefined;
  path: FieldPath;
  isSure: boolean;
}

interface Step {
  path: FieldPath;
  through: ReadonlySet<Holder>;
}

export const COMPUTED = "\u0001computed";
const ITEM = "\u0001item";
const MOST_STEPS = 500;

export const isItemKey = (key: string): boolean => key.startsWith(ITEM);

export const isSameKey = (one: string | undefined, other: string | undefined): boolean => one === other || one === COMPUTED || other === COMPUTED;

function keyOf(key: AstExpr | undefined): string {
  if (key instanceof AstExprConstantString) return key.value;
  const number = key ? constantNumber(key) : null;
  return number === null ? COMPUTED : `${ITEM}${number}`;
}

export function keysIn({ items }: AstExprTable): ReadonlyMap<AstExprTableItem, string> {
  let listed = 0;
  return new Map(items.map((item) => [item, item.kind === TableItemKind.List ? `${ITEM}${++listed}` : keyOf(item.key)]));
}

function calledName(func: AstExpr): string | undefined {
  if (func instanceof AstExprIndexName) return func.expr instanceof AstExprGlobal ? `${func.expr.name}.${func.index}` : undefined;
  return func instanceof AstExprGlobal ? func.name : undefined;
}

const holderOf = (expr: AstExpr): Holder | undefined => (expr instanceof AstExprLocal ? expr.local : expr instanceof AstExprGlobal ? expr.name : undefined);

const GIVES_FIRST: ReadonlySet<string> = new Set(["setmetatable", "assert"]);
const GIVES_ITEMS: ReadonlySet<string> = new Set(["table.unpack", "unpack", "next"]);
const LOOPS: ReadonlySet<string> = new Set(["ipairs", "pairs"]);

function valueAt(values: readonly AstExpr[], at: number): AstExpr | undefined {
  const last = values.at(-1);
  return values[at] ?? (last instanceof AstExprCall ? last : undefined);
}

const anyItemOf = (list: AstExpr): AstExpr => new AstExprIndexExpr(list.location, list, new AstExprConstantNil(list.location));

function joined(choices: readonly (readonly Place[])[]): readonly Place[] {
  const found = choices.filter((places) => places.length > 0);
  return found.length > 1 ? found.flat().map((place) => ({ ...place, isSure: false })) : found.flat();
}

function returnedBy({ body }: AstExprFunction): readonly AstExpr[] {
  const found: AstExpr[] = [];
  visitAst(body, {
    visit(node) {
      if (node instanceof AstStatReturn) found.push(...node.list);
      return !(node instanceof AstExprFunction);
    },
  });
  return found;
}

class FieldWrites {
  readonly found = new Map<string, WrittenField[]>();
  private readonly held = new Map<Holder, AstExpr[]>();
  private readonly writes: { target: AstExpr; value: AstExpr | undefined }[] = [];
  private readonly calls: AstExprCall[] = [];
  private steps = 0;

  constructor(roots: readonly AstStatBlock[]) {
    for (const root of roots) this.read(root);
    for (const { func, args } of this.calls) {
      for (const called of this.functionsIn(holderOf(func))) called.args.forEach((local, at) => this.give(local, valueAt(args, at)));
    }
    for (const { target, value } of this.writes) this.add(target, value);
  }

  private read(root: AstStatBlock): void {
    visitAst(root, {
      visit: (node) => {
        if (node instanceof AstStatLocal) node.vars.forEach((local, at) => this.give(local, valueAt(node.values, at)));
        else if (node instanceof AstStatAssign) node.vars.forEach((target, at) => this.assign(target, valueAt(node.values, at)));
        else if (node instanceof AstStatFunction) this.assign(node.name, node.func);
        else if (node instanceof AstStatLocalFunction) this.give(node.name, node.func);
        else if (node instanceof AstStatForIn) this.loop(node);
        else if (node instanceof AstExprCall) this.call(node);
        return true;
      },
    });
  }

  private give(holder: Holder, value: AstExpr | undefined): void {
    if (!value) return;
    const values = this.held.get(holder);
    if (values) values.push(value);
    else this.held.set(holder, [value]);
  }

  private assign(target: AstExpr, value: AstExpr | undefined): void {
    if (target instanceof AstExprIndexName || target instanceof AstExprIndexExpr) this.writes.push({ target, value });
    if (value) this.hold(target, value);
  }

  private hold(target: AstExpr, value: AstExpr): void {
    if (target instanceof AstExprLocal) return this.give(target.local, value);
    if (target instanceof AstExprGlobal) return this.give(target.name, value);
    const { location } = value;
    const inside = (key: AstExpr) => new AstExprTable(location, [{ kind: TableItemKind.General, key, value }]);
    if (target instanceof AstExprIndexName) this.hold(target.expr, inside(new AstExprConstantString(location, target.index, QuoteStyle.QuotedSimple)));
    else if (target instanceof AstExprIndexExpr) this.hold(target.expr, inside(target.index));
  }

  private loop({ vars, values: [list, next] }: AstStatForIn): void {
    const isCall = list instanceof AstExprCall && LOOPS.has(calledName(list.func) ?? "");
    const looped = isCall ? list.args[0] : list instanceof AstExprGlobal && list.name === "next" ? next : list;
    if (looped && vars[1]) this.give(vars[1], anyItemOf(looped));
  }

  private functionsIn(holder: Holder | undefined): readonly AstExprFunction[] {
    const values = holder === undefined ? [] : (this.held.get(holder) ?? []);
    return values.filter((value) => value instanceof AstExprFunction);
  }

  private call(node: AstExprCall): void {
    const { func, args } = node;
    this.calls.push(node);
    const name = calledName(func);
    const [list, key, value] = args;
    if (!list || !key) return;
    if (name === "table.insert") this.hold(anyItemOf(list), args.at(-1)!);
    if (name === "rawset") this.assign(new AstExprIndexExpr(func.location, list, key), value);
  }

  private add(target: AstExpr, value: AstExpr | undefined): void {
    this.steps = 0;
    for (const { name, path, isSure } of this.places(target, { path: [], through: new Set() })) {
      if (name === undefined || path.length === 0) continue;
      const field = { path, value: isSure ? value : undefined };
      const fields = this.found.get(name);
      if (fields) fields.push(field);
      else this.found.set(name, [field]);
    }
  }

  private places(from: AstExpr, step: Step): readonly Place[] {
    const { path, through } = step;
    if (from instanceof AstExprConstantNil || ++this.steps > MOST_STEPS) return [];
    if (from instanceof AstExprGroup || from instanceof AstExprTypeAssertion) return this.places(from.expr, step);
    if (from instanceof AstExprIndexName) return this.places(from.expr, { path: [from.index, ...path], through });
    if (from instanceof AstExprIndexExpr) return this.places(from.expr, { path: [keyOf(from.index), ...path], through });
    if (from instanceof AstExprLocal) return this.placesHeld(from.local, from.local.isConst ? from.local.name : undefined, step);
    if (from instanceof AstExprGlobal) return this.placesHeld(from.name, from.name, step);
    if (from instanceof AstExprTable) return this.placesInside(from, step);
    if (from instanceof AstExprCall) return this.placesGiven(from, step);
    const choices = from instanceof AstExprBinary && from.op === BinaryOp.And ? [from.right] : branchesOf(from);
    return choices.length > 0 ? joined(choices.map((choice) => this.places(choice, step))) : [{ name: undefined, path, isSure: true }];
  }

  private placesHeld(holder: Holder, name: string | undefined, { path, through }: Step): readonly Place[] {
    if (through.has(holder)) return [];
    const inner = { path, through: new Set([...through, holder]) };
    const values = this.held.get(holder);
    const held = joined((values ?? []).map((value) => this.places(value, inner)));
    return name !== undefined || !values ? [{ name, path, isSure: true }, ...held] : held;
  }

  private placesInside(table: AstExprTable, { path: [key, ...path], through }: Step): readonly Place[] {
    if (key === undefined || path.length === 0) return [];
    const items = [...keysIn(table)].filter(([, at]) => isSameKey(at, key));
    return joined(items.map(([{ value }]) => this.places(value, { path, through })));
  }

  private placesGiven({ func, args: [first] }: AstExprCall, { path, through }: Step): readonly Place[] {
    const name = calledName(func) ?? "";
    if (first && GIVES_FIRST.has(name)) return this.places(first, { path, through });
    if (first && GIVES_ITEMS.has(name)) return this.places(anyItemOf(first), { path, through });
    const holder = holderOf(func);
    const returned = holder === undefined || through.has(holder) ? [] : this.functionsIn(holder).flatMap(returnedBy);
    if (holder === undefined || returned.length === 0) return [{ name: undefined, path, isSure: true }];
    return joined(returned.map((value) => this.places(value, { path, through: new Set([...through, holder]) })));
  }
}

export const writtenFieldsIn = (roots: readonly AstStatBlock[]): ReadonlyMap<string, readonly WrittenField[]> => new FieldWrites(roots).found;
