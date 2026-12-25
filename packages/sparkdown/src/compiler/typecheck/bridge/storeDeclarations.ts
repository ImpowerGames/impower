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
  const checked = body.map((stat) => (annotated(stat) ? checkedValues(stat) : [stat]));
  const above: AstStat[] = [];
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

  return { root: new AstStatBlock(prelude.location, [...above, ...checked.flat()]), names: new Set(stores.keys()) };
}

const globalsAssigned = new WeakMap<AstNode, readonly string[]>();

function assignedGlobals(root: AstNode): readonly string[] {
  const known = globalsAssigned.get(root);
  if (known) return known;
  const assigned = new Set<string>();
  visitAst(root, {
    visit(node) {
      if (node instanceof AstStatAssign) {
        for (const target of node.vars) if (target instanceof AstExprGlobal) assigned.add(target.name);
      }
      return true;
    },
  });
  const names = [...assigned].sort();
  globalsAssigned.set(root, names);
  return names;
}

const withAssignedStores = new WeakMap<AstStatBlock, { key: string; declarations: StoreDeclarations }>();

export function declareAssignedStores(flow: AstStatBlock, stores: ReadonlySet<string>): StoreDeclarations {
  const names = stores.size ? assignedGlobals(flow).filter((name) => stores.has(name)) : [];
  if (!names.length) return { root: flow, names: new Set() };
  const key = names.join(",");
  const known = withAssignedStores.get(flow);
  if (known?.key === key) return known.declarations;
  const at = new Location(flow.location.begin, flow.location.begin);
  const typeOf = (name: string) => new AstTypeTypeof(at, new AstExprGlobal(at, name));
  const declared = names.flatMap((name) => {
    const inPrelude = `${PRELUDE_TYPE_MARK}${name}`;
    return [new AstStatDeclareGlobal(at, inPrelude, at, typeOf(name)), typedStore(name, at, typeOf(inPrelude))];
  });
  const declarations = { root: new AstStatBlock(flow.location, [...declared, ...flow.body]), names: new Set(names) };
  withAssignedStores.set(flow, { key, declarations });
  return declarations;
}
