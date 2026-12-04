import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  countedPlaces,
  globalsDeclaredBy,
  globalsReadBy,
  isCountedFlow,
  parametersOf,
} from "@impower/sparkdown/src/program/rootStartingValues";
import {
  SEED_KEY,
  formatLiteral,
  isLiteralTable,
  literalTableFields,
  literalTypeOf,
  paramKey,
  storeKey,
  visitsKey,
  type Literal,
  type LiteralType,
  type StartingValueItem,
  type StartingValueListing,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import type { Define, SaveValues, Value } from "@impower/sparkdown/src/vm";

export interface StartingValueSource {
  readonly uris: readonly string[];
  lineText(uri: string, line: number): string | undefined;
  readonly flows: readonly { name: string; uri: string; line: number }[];
  readonly storeTypes?: Readonly<Record<string, string>>;
}

export interface DeclaredValues {
  readonly values: SaveValues["values"];
  readonly defines: readonly Define[];
  readonly instanceFields: ReadonlyMap<string, readonly string[]>;
}

const declaredType = (
  annotation: string | undefined,
): { type?: LiteralType; nullable: boolean } | undefined => {
  if (annotation === undefined) {
    return undefined;
  }
  const nullable = annotation.endsWith("?");
  const type = nullable ? annotation.slice(0, -1).trimEnd() : annotation;
  if (/^(number|string|boolean|nil|table)$/.test(type)) {
    return { type: type as LiteralType, nullable };
  }
  if (type.startsWith("{")) {
    let depth = 0;
    for (let i = 0; i < type.length; i += 1) {
      depth += type[i] === "{" ? 1 : type[i] === "}" ? -1 : 0;
      if (depth === 0) {
        return i === type.length - 1 ? { type: "table", nullable } : { nullable: false };
      }
    }
  }
  return { nullable: false };
};

const firstOf = (value: Literal | undefined) =>
  value === undefined ? "nil" : formatLiteral(value);

const typeOf = (value: Literal | undefined) =>
  value === undefined ? undefined : literalTypeOf(value);

const optionTextOf = (line: string): string => {
  const body = line.replace(/^\s*[*+]+\s*/, "");
  const bracketed = /\[([^\]]*)\]/.exec(body);
  return (bracketed ? bracketed[1]! : body).trim();
};

const firstAlternativeOf = (
  source: StartingValueSource,
  uri: string,
  line: number,
): string => {
  const own = source.lineText(uri, line) ?? "";
  const bar = own.indexOf("|");
  if (bar >= 0) {
    return own.slice(bar + 1).split(/\||\s\.\./)[0]!.trim();
  }
  for (let next = line + 1; next < line + 50; next++) {
    const text = source.lineText(uri, next);
    if (text === undefined) {
      break;
    }
    const arm = /^\s*\|(.*)$/.exec(text);
    if (arm) {
      return arm[1]!.trim();
    }
  }
  return own.trim();
};

const storeNamesOf = (define: Define): string[] => {
  const names = new Set<string>();
  for (const level of define.levels) {
    const listed: Value | undefined = level["__storeProps"];
    if (Array.isArray(listed)) {
      for (const name of listed) {
        if (typeof name === "string") {
          names.add(name);
        }
      }
    }
  }
  return [...names];
};

const definedStores = (
  defines: readonly Define[],
): Map<string, { listed: string; fields: string[] }> => {
  const byGlobal = new Map<string, { listed: string; fields: string[] }>();
  for (const define of defines) {
    const fields = storeNamesOf(define);
    if (define.type === null) {
      byGlobal.set(define.name, { listed: define.name, fields });
    } else {
      byGlobal.set(`$${define.type}_${define.name}`, {
        listed: `${define.type}.${define.name}`,
        fields,
      });
    }
  }
  return byGlobal;
};

const directReads = new WeakMap<
  ProgramRoot,
  { uris: readonly string[]; reads: Map<string, readonly string[]> }
>();

const declarationReads = (
  root: ProgramRoot,
  source: StartingValueSource,
): Map<string, readonly string[]> => {
  const known = directReads.get(root);
  if (
    known &&
    known.uris.length === source.uris.length &&
    known.uris.every((uri, index) => uri === source.uris[index])
  ) {
    return known.reads;
  }
  const constants = root.tables?.constantNames ?? new Set<string>();
  const reads = new Map<string, readonly string[]>();
  for (const uri of source.uris) {
    for (const chunk of root.declarations(uri)?.arrays.chunks ?? []) {
      const declared = globalsDeclaredBy(root, chunk);
      const read = [...new Set(globalsReadBy(root, chunk))];
      for (const name of declared) {
        if (!constants.has(name) && !reads.has(name)) {
          reads.set(name, declared.length === 1 ? read : []);
        }
      }
    }
  }
  directReads.set(root, { uris: [...source.uris], reads });
  return reads;
};

const readsThrough = (direct: Map<string, readonly string[]>, name: string): string[] => {
  const reached = new Set<string>();
  const pending = [...(direct.get(name) ?? [])];
  for (let at = 0; at < pending.length; at += 1) {
    const next = pending[at]!;
    if (!reached.has(next)) {
      reached.add(next);
      pending.push(...(direct.get(next) ?? []));
    }
  }
  return [...reached];
};

const declaredNames = (root: ProgramRoot, source: StartingValueSource): string[] => [
  ...declarationReads(root, source).keys(),
];

export const instanceFieldProbes = (
  root: ProgramRoot,
  source: StartingValueSource,
  values: SaveValues["values"],
  defines: readonly Define[],
): { name: string; fields: string[]; reads: () => readonly string[] }[] => {
  const listed = new Set(values.map(({ key }) => key));
  const defined = definedStores(defines);
  const fields = [...new Set(defines.flatMap(storeNamesOf))];
  if (fields.length === 0) {
    return [];
  }
  const direct = declarationReads(root, source);
  return [...direct.keys()]
    .filter((name) => !name.startsWith("$") && !listed.has(storeKey(name)) && !defined.has(name))
    .map((name) => ({ name, fields, reads: () => readsThrough(direct, name) }));
};

export const instanceFieldsInOrder = (
  name: string,
  fields: readonly string[],
  defines: readonly Define[],
  reads: () => readonly string[],
): string[] => {
  const accepted = new Set(fields);
  const matching = defines.filter((define) => {
    const names = storeNamesOf(define);
    return names.length === accepted.size && names.every((name) => accepted.has(name));
  });
  const orders = matching.map((define) => storeNamesOf(define).join("\n"));
  if (orders.every((order) => order === orders[0])) {
    return matching[0] ? storeNamesOf(matching[0]) : [...fields];
  }
  const read = reads()
    .map((global) => matching.find((define) => define.name === global))
    .find((define) => define !== undefined);
  const chosen = read ?? matching.find((define) => define.name === name) ?? matching[0]!;
  return storeNamesOf(chosen);
};

const fieldItem = (path: string, first: Literal | undefined): StartingValueItem => ({
  key: storeKey(path),
  group: "stores",
  name: path,
  first: firstOf(first),
  type: typeOf(first),
});

export const storeItemsOf = (
  root: ProgramRoot,
  source: StartingValueSource,
  declared: DeclaredValues,
): StartingValueItem[] => {
  const values = new Map(declared.values.map(({ key, value }) => [key, value] as const));
  const defined = definedStores(declared.defines);
  const items: StartingValueItem[] = [];
  for (const name of declaredNames(root, source)) {
    const first = name.startsWith("$") ? undefined : values.get(storeKey(name));
    const define = first === undefined ? defined.get(name) : undefined;
    if (define) {
      for (const field of define.fields) {
        const path = `${define.listed}.${field}`;
        items.push(fieldItem(path, values.get(storeKey(path))));
      }
      continue;
    }
    if (name.startsWith("$")) {
      continue;
    }
    if (first === undefined) {
      for (const field of declared.instanceFields.get(name) ?? []) {
        const path = `${name}.${field}`;
        items.push(fieldItem(path, values.get(storeKey(path))));
      }
      continue;
    }
    const typed = declaredType(
      source.storeTypes && Object.hasOwn(source.storeTypes, name)
        ? source.storeTypes[name]
        : undefined,
    );
    const type = typed ? typed.type : literalTypeOf(first);
    const item: StartingValueItem = {
      key: storeKey(name),
      group: "stores",
      name,
      first: formatLiteral(first),
      ...(type ? { type } : {}),
      ...(typed ? { declared: true, ...(typed.nullable ? { nullable: true } : {}) } : {}),
    };
    const fields = isLiteralTable(first) ? [...literalTableFields(first).values()] : [];
    if (fields.length > 0) {
      item.fields = [];
      for (const { key: field, value } of fields) {
        if (typeof field !== "string") {
          continue;
        }
        item.fields.push({
          key: storeKey(`${name}.${field}`),
          group: "stores",
          name: `.${field}`,
          first: formatLiteral(value),
          type: literalTypeOf(value),
        });
      }
    }
    items.push(item);
  }
  return items;
};

const scriptOrder = (source: StartingValueSource, uri: string) => {
  const index = source.uris.indexOf(uri);
  return index < 0 ? source.uris.length : index;
};

export const startingValueListing = (
  root: ProgramRoot,
  from: string,
  source: StartingValueSource,
  stores: readonly StartingValueItem[],
): StartingValueListing => {
  const items: StartingValueItem[] = parametersOf(root, from).map((name) => ({
    key: paramKey(name),
    group: "parameters",
    name,
    first: "nil",
  }));
  items.push(...stores);
  const flows: StartingValueItem[] = source.flows
    .filter((flow) => isCountedFlow(root, flow.name))
    .map((flow) => ({
      key: visitsKey(flow.name),
      group: "visits",
      name: flow.name,
      uri: flow.uri,
      line: flow.line,
      first: "0",
      type: "number",
    }));
  const columns = new Map<string, number>();
  const places = [...countedPlaces(root)]
    .sort(
      (a, b) =>
        scriptOrder(source, a.uri) - scriptOrder(source, b.uri) ||
        a.line - b.line ||
        a.column - b.column,
    )
    .map((place): StartingValueItem => {
      columns.set(place.key, place.column);
      return {
        key: place.key,
        group: "visits",
        name:
          place.kind === "option"
            ? optionTextOf(source.lineText(place.uri, place.line) ?? "")
            : firstAlternativeOf(source, place.uri, place.line),
        uri: place.uri,
        line: place.line,
        first: "0",
        type: "number",
      };
    });
  const column = (item: StartingValueItem) => columns.get(item.key) ?? -1;
  const visits = [...flows, ...places].sort(
    (a, b) =>
      scriptOrder(source, a.uri!) - scriptOrder(source, b.uri!) ||
      a.line! - b.line! ||
      column(a) - column(b),
  );
  items.push(...visits);
  items.push({
    key: SEED_KEY,
    group: "randomization",
    name: "seed",
    first: "0",
    type: "number",
  });
  return { start: from, items };
};
