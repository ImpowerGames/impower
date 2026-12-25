import {
  AstExprGlobal,
  AstExprLocal,
  AstExprSparkdownFlowArgument,
  AstExprTypeAssertion,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatDeclareGlobal,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  AstTypeTypeof,
  visitAst,
  type AstNode,
  type AstStat,
  type AstType,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import { AstStatStoreAssign } from "./SparkdownReading";

const PRELUDE_TYPE_MARK = "\u0002";
const VALUE_MARK = "\u0003";

export interface StoreDeclarations {
  root: AstStatBlock;
  names: ReadonlySet<string>;
}

const ABOVE_ALL = -1;

type Declared = AstLocal | string;

function annotated(stat: AstStat): stat is AstStatStoreAssign {
  return stat instanceof AstStatStoreAssign && stat.annotations.some(Boolean);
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

function namedByStatement(stat: AstStat): Set<Declared> {
  if (!annotated(stat)) return namedIn(stat);
  const parts = [...stat.values, ...stat.annotations.filter((type) => type !== undefined)];
  return new Set(parts.flatMap((part) => [...namedIn(part)]));
}

function typedStore(name: string, location: Location, type?: AstType): AstStat {
  const value = new AstExprSparkdownFlowArgument(location);
  return new AstStatAssign(location, [new AstExprGlobal(location, name)], [type ? new AstExprTypeAssertion(location, value, type) : value]);
}

function checkedValues(store: AstStatStoreAssign): AstStat[] {
  const locals = store.vars.map(({ name, location }, i) => new AstLocal(`${VALUE_MARK}${name}`, location, undefined, 0, 0, store.annotations[i]));
  const statements: AstStat[] = [new AstStatLocal(store.location, locals, store.values, store.equalsSignLocation)];
  const inferred = store.vars.flatMap((target, i) => (store.annotations[i] ? [] : [{ target, local: locals[i]! }]));
  if (inferred.length) {
    const values = inferred.map(({ target, local }) => new AstExprLocal(target.location, local, false));
    statements.push(new AstStatAssign(store.location, inferred.map(({ target }) => target), values));
  }
  return statements;
}

export function declareStores(prelude: AstStatBlock): StoreDeclarations {
  const { body } = prelude;
  const stores = new Map<string, { location: Location; type: AstType }>();
  for (const stat of body) {
    if (!annotated(stat)) continue;
    stat.vars.forEach(({ name, location }, i) => {
      const type = stat.annotations[i];
      if (type && !stores.has(name)) stores.set(name, { location, type });
    });
  }
  if (!stores.size) return { root: prelude, names: new Set() };

  const firstDeclared = new Map<Declared, number>();
  body.forEach((stat, index) => {
    for (const declared of declaredBy(stat)) if (!firstDeclared.has(declared)) firstDeclared.set(declared, index);
  });
  const typeReads = new Map([...stores].map(([name, { type }]) => [name, namedIn(type)]));
  const readByTypes = new Set([...typeReads.values()].flatMap((reads) => [...reads]));
  const named = readByTypes.size ? body.map(namedByStatement) : [];
  const typed = new Map<number, AstStat[]>([[ABOVE_ALL, []]]);
  const functionsAfter = new Map<number, number>();
  const placed = new Map<string, number>();

  const functionsToMove = (name: string, place: number): { functions: Set<number>; after: number } | undefined => {
    const functions = new Set<number>();
    const pending = named.flatMap((names, index) => (index <= place && names.has(name) ? [index] : []));
    let after = place;
    for (const index of pending) {
      if (functions.has(index)) continue;
      const stat = body[index]!;
      const own = stat instanceof AstStatFunction || stat instanceof AstStatLocalFunction ? declaredBy(stat) : [];
      if (!own.length || own.some((declared) => readByTypes.has(declared))) return undefined;
      functions.add(index);
      const last = functionsAfter.get(index) ?? place;
      if (last > after) {
        after = last;
        pending.push(...functions);
        functions.clear();
      }
      for (let other = 0; other <= after; other++) if (other !== index && own.some((declared) => named[other]!.has(declared))) pending.push(other);
    }
    return { functions, after };
  };

  const placeStore = (name: string): number => {
    const known = placed.get(name);
    if (known !== undefined) return known;
    placed.set(name, ABOVE_ALL);
    const { location, type } = stores.get(name)!;
    const reads = [...typeReads.get(name)!].map((read) =>
      typeof read === "string" && stores.has(read) ? placeStore(read) : (firstDeclared.get(read) ?? ABOVE_ALL),
    );
    const place = Math.max(ABOVE_ALL, ...reads);
    const moved = functionsToMove(name, place);
    if (!moved) {
      typed.get(ABOVE_ALL)!.push(typedStore(name, location));
      return ABOVE_ALL;
    }
    for (const index of moved.functions) functionsAfter.set(index, moved.after);
    typed.set(place, [...(typed.get(place) ?? []), typedStore(name, location, type)]);
    placed.set(name, place);
    return place;
  };
  for (const name of stores.keys()) placeStore(name);

  const checked = body.flatMap((stat, index): AstStat[] => [
    ...(functionsAfter.has(index) ? [] : annotated(stat) ? checkedValues(stat) : [stat]),
    ...(typed.get(index) ?? []),
    ...body.filter((_, moved) => functionsAfter.get(moved) === index),
  ]);
  return { root: new AstStatBlock(prelude.location, [...typed.get(ABOVE_ALL)!, ...checked]), names: new Set(stores.keys()) };
}

function assignedNames(root: AstNode, names: ReadonlySet<string>): string[] {
  const assigned = new Set<string>();
  visitAst(root, {
    visit(node) {
      if (node instanceof AstStatAssign) {
        for (const target of node.vars) if (target instanceof AstExprGlobal && names.has(target.name)) assigned.add(target.name);
      }
      return true;
    },
  });
  return [...assigned].sort();
}

export function declareAssignedStores(flow: AstStatBlock, stores: ReadonlySet<string>): StoreDeclarations {
  const names = stores.size ? assignedNames(flow, stores) : [];
  if (!names.length) return { root: flow, names: new Set() };
  const at = new Location(flow.location.begin, flow.location.begin);
  const typeOf = (name: string) => new AstTypeTypeof(at, new AstExprGlobal(at, name));
  const declarations = names.flatMap((name) => {
    const inPrelude = `${PRELUDE_TYPE_MARK}${name}`;
    return [new AstStatDeclareGlobal(at, inPrelude, at, typeOf(name)), typedStore(name, at, typeOf(inPrelude))];
  });
  return { root: new AstStatBlock(flow.location, [...declarations, ...flow.body]), names: new Set(names) };
}
