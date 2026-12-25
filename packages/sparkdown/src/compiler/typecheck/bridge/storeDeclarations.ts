import {
  AstExprGlobal,
  AstExprLocal,
  AstExprSparkdownFlowArgument,
  AstExprTypeAssertion,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatDeclareGlobal,
  AstStatLocal,
  AstTypeTypeof,
  visitAst,
  type AstNode,
  type AstStat,
  type AstType,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import { AstStatStoreAssign } from "./SparkdownReading";

const PRELUDE_TYPE_MARK = "\u0002";

export interface StoreDeclarations {
  root: AstStatBlock;
  names: ReadonlySet<string>;
}

function readsValue(type: AstType): boolean {
  let found = false;
  visitAst(type, {
    visit(node) {
      found ||= node instanceof AstTypeTypeof;
      return !found;
    },
  });
  return found;
}

function typedStore(name: string, location: Location, type: AstType): AstStat {
  const value = new AstExprTypeAssertion(location, new AstExprSparkdownFlowArgument(location), type);
  return new AstStatAssign(location, [new AstExprGlobal(location, name)], [value]);
}

function checkedValues(store: AstStatStoreAssign): AstStat[] {
  const locals = store.targets.map(({ name, location }, i) => new AstLocal(name, location, undefined, 0, 0, store.annotations[i]));
  const statements: AstStat[] = [new AstStatLocal(store.location, locals, store.values, store.equalsSignLocation)];
  const inferred = store.targets.flatMap((target, i) => (store.annotations[i] ? [] : [{ target, local: locals[i]! }]));
  if (inferred.length) {
    const values = inferred.map(({ target, local }) => new AstExprLocal(target.location, local, false));
    statements.push(new AstStatAssign(store.location, inferred.map(({ target }) => target), values));
  }
  return statements;
}

export function declareStores(prelude: AstStatBlock): StoreDeclarations {
  const names = new Set<string>();
  const above: AstStat[] = [];
  const body = prelude.body.flatMap((stat): AstStat[] => {
    if (!(stat instanceof AstStatStoreAssign) || !stat.annotations.some(Boolean)) return [stat];
    const inPlace: AstStat[] = [];
    stat.targets.forEach((target, i) => {
      const type = stat.annotations[i];
      if (!type || names.has(target.name)) return;
      names.add(target.name);
      (readsValue(type) ? inPlace : above).push(typedStore(target.name, target.location, type));
    });
    return [...checkedValues(stat), ...inPlace];
  });
  return names.size ? { root: new AstStatBlock(prelude.location, [...above, ...body]), names } : { root: prelude, names };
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
