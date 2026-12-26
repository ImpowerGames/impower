import {
  AstExprCall,
  AstExprConstantNil,
  AstExprGlobal,
  AstExprGroup,
  AstExprLocal,
  AstExprSparkdownFlowArgument,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprVarargs,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  visitAst,
  type AstExpr,
  type AstNode,
  type AstStat,
  type AstType,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import { AstStatStoreAssign } from "./SparkdownReading";

const VALUE_MARK = "\u0003";
const ABOVE_ALL = -1;

type Declared = AstLocal | string;

interface OrderedStores {
  body: readonly AstStat[];
  untyped: ReadonlySet<string>;
}

function startsEmpty(store: AstStatStoreAssign, index: number): boolean {
  let value: AstExpr | undefined = store.values[index];
  if (!value) {
    const last = store.values.at(-1);
    return !(last instanceof AstExprCall || last instanceof AstExprVarargs);
  }
  while (value instanceof AstExprGroup) value = value.expr;
  return value instanceof AstExprConstantNil || (value instanceof AstExprTable && !value.items.length);
}

function declaredBy(stat: AstStat): Declared[] {
  if (stat instanceof AstStatLocal) return stat.vars;
  if (stat instanceof AstStatLocalFunction) return [stat.name];
  if (stat instanceof AstStatFunction) return stat.name instanceof AstExprGlobal ? [stat.name.name] : [];
  if (stat instanceof AstStatAssign) return stat.vars.flatMap((target) => (target instanceof AstExprGlobal ? [target.name] : []));
  return [];
}

function namedIn(root: AstNode): Set<Declared> {
  const named = new Set<Declared>();
  visitAst(root, {
    visit(node) {
      if (node instanceof AstExprGlobal) named.add(node.name);
      if (node instanceof AstExprLocal) named.add(node.local);
      return true;
    },
  });
  return named;
}

export function assignedGlobals(root: AstNode): Set<string> {
  const assigned = new Set<string>();
  visitAst(root, {
    visit(node) {
      if (node instanceof AstStatAssign) {
        for (const target of node.vars) if (target instanceof AstExprGlobal) assigned.add(target.name);
      }
      return true;
    },
  });
  return assigned;
}

function typedStore(name: string, location: Location, type?: AstType): AstStat {
  const value = new AstExprSparkdownFlowArgument(location);
  return new AstStatAssign(location, [new AstExprGlobal(location, name)], [type ? new AstExprTypeAssertion(location, value, type) : value]);
}

function checkedValues(store: AstStatStoreAssign, typed: readonly boolean[]): AstStat[] {
  if (!typed.some(Boolean)) return [store];
  const locals = store.vars.map(({ name, location }, i) => new AstLocal(`${VALUE_MARK}${name}`, location, undefined, 0, 0, store.annotations[i]));
  const statements: AstStat[] = [new AstStatLocal(store.location, locals, store.values, store.equalsSignLocation)];
  const inferred = store.vars.flatMap((target, i) => (typed[i] ? [] : [{ target, local: locals[i]! }]));
  if (inferred.length) {
    const values = inferred.map(({ target, local }) => new AstExprLocal(target.location, local, false));
    statements.push(new AstStatAssign(store.location, inferred.map(({ target }) => target), values));
  }
  return statements;
}

function firstDeclarations(body: readonly AstStat[]): Map<Declared, number> {
  const first = new Map<Declared, number>();
  body.forEach((stat, index) => {
    for (const declared of declaredBy(stat)) if (!first.has(declared)) first.set(declared, index);
  });
  return first;
}

function annotatedStores(body: readonly AstStat[]): Map<string, { location: Location; type: AstType }> {
  const stores = new Map<string, { location: Location; type: AstType }>();
  for (const stat of body) {
    if (!(stat instanceof AstStatStoreAssign)) continue;
    stat.vars.forEach(({ name, location }, i) => {
      const type = stat.annotations[i];
      if (type && !stores.has(name)) stores.set(name, { location, type });
    });
  }
  return stores;
}

function storesBeforeAssignments(body: readonly AstStat[], isTyped: (name: string) => boolean): OrderedStores {
  const firstDeclared = firstDeclarations(body);
  const stores = new Map<string, number>();
  body.forEach((stat, index) => {
    if (!(stat instanceof AstStatStoreAssign)) return;
    stat.vars.forEach(({ name }, i) => {
      if (!isTyped(name) && !startsEmpty(stat, i) && firstDeclared.get(name) === index) stores.set(name, index);
    });
  });
  const untyped = new Set<string>();
  const assigned = new Map<number, Set<string>>();
  const assignedBy = (index: number): Set<string> => {
    let names = assigned.get(index);
    if (!names) assigned.set(index, (names = assignedGlobals(body[index]!)));
    return names;
  };
  const last = Math.max(-1, ...stores.values());
  const late = new Set<number>();
  for (let index = 0; index < last; index++) for (const name of assignedBy(index)) if (stores.get(name)! > index) late.add(stores.get(name)!);
  if (!late.size) return { body, untyped };

  const order = new Set<number>();
  const entered = new Set<number>();
  const enter = (index: number) => {
    if (entered.has(index)) return;
    entered.add(index);
    for (const read of namedIn(body[index]!)) {
      const declared = firstDeclared.get(read);
      if (declared !== undefined && (typeof read !== "string" || !isTyped(read))) enter(declared);
    }
    for (const name of assignedBy(index)) {
      const store = stores.get(name);
      if (store !== undefined && store !== index && !order.has(store)) untyped.add(name);
    }
    order.add(index);
  };
  for (const index of late) enter(index);
  return { body: [...order, ...body.keys()].filter((index, at) => at < order.size || !order.has(index)).map((index) => body[index]!), untyped };
}

export function declareStores(prelude: AstStatBlock): AstStatBlock {
  const stores = annotatedStores(prelude.body);
  const { body, untyped } = storesBeforeAssignments(prelude.body, (name) => stores.has(name));
  const firstDeclared = firstDeclarations(body);
  const functions = new Set(body.flatMap((stat) => (stat instanceof AstStatFunction ? declaredBy(stat) : [])));
  const above: AstStat[] = [];
  const declaredAny = new Set<string>();
  const checked = body.map((stat, index): AstStat[] => {
    if (!(stat instanceof AstStatStoreAssign)) return [stat];
    const typed = stat.vars.map(({ name, location }, i) => {
      if (stat.annotations[i]) return true;
      const empty = startsEmpty(stat, i);
      if (stores.has(name) || functions.has(name) || firstDeclared.get(name) !== index || declaredAny.has(name) || !(empty || untyped.has(name))) return false;
      declaredAny.add(name);
      above.push(typedStore(name, location));
      return empty;
    });
    return checkedValues(stat, typed);
  });
  if (body === prelude.body && !stores.size && !above.length) return prelude;

  const placed = new Map<string, number>();
  const placeStore = (name: string): number => {
    const known = placed.get(name);
    if (known !== undefined) return known;
    placed.set(name, ABOVE_ALL);
    const { location, type } = stores.get(name)!;
    const reads = [...namedIn(type)].map((read) =>
      typeof read === "string" && stores.has(read) ? placeStore(read) : (firstDeclared.get(read) ?? ABOVE_ALL),
    );
    const place = Math.max(ABOVE_ALL, ...reads);
    if (checked.slice(0, place + 1).some((statements) => statements.some((stat) => namedIn(stat).has(name)))) {
      above.push(typedStore(name, location));
      return ABOVE_ALL;
    }
    (checked[place] ?? above).push(typedStore(name, location, type));
    placed.set(name, place);
    return place;
  };
  for (const name of stores.keys()) placeStore(name);

  return new AstStatBlock(prelude.location, [...above, ...checked.flat()]);
}
