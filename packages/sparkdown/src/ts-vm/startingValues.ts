import { tableFromPairs } from "./evaluation";
import { VariableAssignment } from "./VariableAssignment";
import type { InkObject } from "./Object";
import { VmContext } from "./VmContext";
import { stdLibMarkerMapName } from "./StdLibMarker";
import { blockFields, definitionNamedBy, fieldOf, isBlock, nameFieldOf } from "./definitionBlocks";
import { isMemberNamed, setOwnField } from "./typeFields";
import { PartsValue } from "./PartsValue";
import { silentHost } from "../program/silentHost";
import { storyTextLiteral, storyTextOfLiteral } from "../program/storyTextLiterals";
import {
  AbstractValue,
  BoolValue,
  FloatValue,
  IntValue,
  NullValue,
  ObjectValue,
  StringValue,
  Value,
} from "./Value";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { ProgramStory } from "./ProgramStory";
import { flowScopeOwners } from "./ProgramStoryState";
import { SymbolKind } from "../program/ProgramSymbols";
import { countedPlaces, globalsDeclaredBy, parametersOf } from "../program/rootStartingValues";
import { definitionWithChanges } from "./StdLib";
import { SurfaceStory } from "./storyVm/SurfaceStory";
import { readableStoredFieldsOf } from "./storyVm/storyDefines";
import {
  definedNameOf,
  fieldPath,
  isLiteralTable,
  isWholeCount,
  ownEntry,
  storeFieldsOf,
  storeKey,
  type FieldKey,
  visitsKey,
  type Literal,
  type LiteralTable,
  type NamedDefine,
} from "../program/startingValueLiterals";
import type { StartPreset } from "../vm";

const keyTextOf = (key: FieldKey): string =>
  typeof key === "string" ? key : Value.Create(key)!.toString();

const literalKeyOfText = (text: string): FieldKey => {
  const number = Number(text);
  return text.trim() === text && !Number.isNaN(number) && keyTextOf(number) === text
    ? number
    : text;
};

export const literalOfValue = (
  value: InkObject | null | undefined,
  depth = 0,
  source: AbstractValue | undefined = undefined,
): Literal | undefined => {
  if (value == null || value instanceof NullValue) {
    return null;
  }
  if (value instanceof BoolValue) {
    return value.value;
  }
  if (value instanceof IntValue || value instanceof FloatValue) {
    return value.value;
  }
  if (value instanceof StringValue) {
    return value.value;
  }
  if (value instanceof PartsValue) {
    return storyTextLiteral(value.parts);
  }
  const above = source instanceof ObjectValue ? source : null;
  const definition = value instanceof ObjectValue ? definitionNamedBy(value) : null;
  if (value instanceof ObjectValue && definition && depth < 8) {
    const table: LiteralTable = {
      entries: ["$type", "$name"].map((key) => ({ key, value: literalOfValue(nameFieldOf(value, key)) ?? null })),
    };
    for (const [key, field] of definition === value ? [] : blockFields(value)) {
      const item = literalOfValue(field, depth + 1, fieldOf(definition, key));
      if (item === undefined) table.partial = true;
      else table.entries.push({ key: literalKeyOfText(key), value: item });
    }
    return table;
  }
  if (value instanceof ObjectValue && (!value.metatable || isBlock(value)) && depth < 8) {
    const map = blockFields(value, undefined, above) as Map<string, AbstractValue>;
    const itemOf = (key: string) => literalOfValue(map.get(key), depth + 1, above ? fieldOf(above, key) : undefined);
    if (map.has("__closure_fn") || stdLibMarkerMapName(map) !== null) {
      return undefined;
    }
    const table: LiteralTable = { entries: [] };
    let position = 1;
    let gap = false;
    for (; map.has(String(position)); position++) {
      const item = itemOf(String(position));
      if (item === undefined) {
        gap = true;
        table.partial = true;
      } else if (gap) {
        table.entries.push({ key: position, value: item });
      } else {
        table.entries.push({ value: item });
      }
    }
    for (const key of map.keys()) {
      if (/^[1-9]\d*$/.test(key) && Number(key) < position) {
        continue;
      }
      const keyed = /^__(tableid|stdlibfn):/.test(key);
      const item = keyed ? undefined : itemOf(key);
      if (item === undefined) {
        table.partial = true;
        continue;
      }
      table.entries.push({ key: literalKeyOfText(key), value: item });
    }
    return table;
  }
  return undefined;
};

const definitionNamed = (story: ProgramStory, { type: kind, name }: NamedDefine): ObjectValue | null => {
  const type = story.state.variablesState.GetGlobalVariableValue(kind);
  const member = type instanceof ObjectValue ? type.value!.get(name) : null;
  return type instanceof ObjectValue && isMemberNamed(type, member, name) ? member : null;
};

export const valueOfLiteral = (literal: Literal, context: VmContext, story?: ProgramStory): AbstractValue => {
  if (literal === null) {
    return new NullValue();
  }
  if (isLiteralTable(literal)) {
    const storyText = storyTextOfLiteral(literal);
    if (storyText) return new PartsValue(storyText);
    const named = story ? definedNameOf(literal) : null;
    const definition = named && definitionNamed(story!, named);
    if (definition && named.changes.length === 0) return definition;
    const entries = definition ? named.changes : literal.entries;
    const pairs: AbstractValue[] = [];
    let position = 1;
    for (const entry of entries) {
      const key = "key" in entry ? entry.key : position++;
      pairs.push(
        typeof key === "string" ? new StringValue(key) : valueOfLiteral(key, context),
        valueOfLiteral(entry.value, context, story),
      );
    }
    const table = tableFromPairs(context, pairs, 0);
    return definition ? definitionWithChanges(definition, table) : table;
  }
  return Value.Create(literal)!;
};

const scriptNameOf = (
  value: InkObject | null | undefined,
): string | undefined => {
  if (
    !(value instanceof ObjectValue) ||
    !(value.metatable instanceof ObjectValue)
  ) {
    return undefined;
  }
  const meta = value.metatable.value as Map<string, AbstractValue>;
  const own = meta.get("__define");
  const type = meta.get("__defineParent");
  return own instanceof StringValue && type instanceof StringValue
    ? `${type.value}.${own.value}`
    : undefined;
};

interface Targets {
  stores?: Map<string, string[]>;
  counts?: Map<string, number>;
}

const targetsKept = new WeakMap<ProgramRoot, Targets>();

const targetsOf = (root: ProgramRoot): Targets => {
  let kept = targetsKept.get(root);
  if (!kept) {
    kept = {};
    targetsKept.set(root, kept);
  }
  return kept;
};

export const carryStoreListing = (from: ProgramRoot, to: ProgramRoot): void => {
  const stores = targetsKept.get(from)?.stores;
  if (stores) {
    targetsOf(to).stores = stores;
  }
};

const scriptUris = (root: ProgramRoot): string[] => {
  const uris = new Set<string>();
  for (const sequence of root.sequences()) {
    uris.add(sequence.uri);
  }
  return [...uris];
};

const listingContext = (host: VmContext["host"]): VmContext =>
  new VmContext({ ...silentHost(host), progress: () => {} });

const storeTargetsOf = (story: ProgramStory): Map<string, string[]> => {
  const root = story.root;
  const kept = targetsOf(root);
  if (kept.stores) {
    return kept.stores;
  }
  const targets = new Map<string, string[]>();
  const constants = root.tables?.constantNames ?? new Set<string>();
  const context = listingContext(story.context.host);
  const variables = SurfaceStory.seeded(root, { context }, 0, () => {}).state.variablesState;
  for (const uri of scriptUris(root)) {
    for (const chunk of root.declarations(uri)?.arrays.chunks ?? []) {
      for (const name of globalsDeclaredBy(root, chunk)) {
        if (constants.has(name) || targets.has(storeKey(name))) {
          continue;
        }
        const value =
          variables.DefaultGlobal(name) ??
          (variables.GetVariableWithName(name) as InkObject | null);
        const listedName = name.startsWith("$") ? scriptNameOf(value) : name;
        if (listedName === undefined) {
          continue;
        }
        if (value instanceof ObjectValue && value.metatable && (!isBlock(value) || definitionNamedBy(value))) {
          if (!name.startsWith("$") && definitionNamedBy(value)) {
            targets.set(storeKey(name), [name]);
          }
          for (const field of readableStoredFieldsOf(value)) {
            targets.set(storeKey(fieldPath(listedName, field)), [name, field]);
          }
          continue;
        }
        const first = literalOfValue(value);
        if (first === undefined) {
          continue;
        }
        targets.set(storeKey(name), [name]);
        if (isLiteralTable(first) && !(value instanceof PartsValue)) {
          for (const { key: field } of storeFieldsOf(first)) {
            targets.set(storeKey(fieldPath(name, field)), [name, keyTextOf(field)]);
          }
        }
      }
    }
  }
  if (context.ambientReads === 0) {
    kept.stores = targets;
  }
  return targets;
};

const LISTED_FLOWS = new Set<number>([SymbolKind.Scene, SymbolKind.Branch, SymbolKind.Label]);

const countTargetsOf = (story: ProgramStory): Map<string, number> => {
  const root = story.root;
  const kept = targetsOf(root);
  if (kept.counts) {
    return kept.counts;
  }
  const targets = new Map<string, number>();
  for (const [name, symbol] of root.table.symbolIds) {
    if (!LISTED_FLOWS.has(root.kindOf(symbol))) {
      continue;
    }
    const countId = story.state.CountIdOfKey(name, root.generation);
    if (countId >= 0) {
      targets.set(visitsKey(name), countId);
    }
  }
  for (const place of countedPlaces(root)) {
    targets.set(place.key, place.countId);
  }
  kept.counts = targets;
  return targets;
};

export const startingValueTargets = (
  story: ProgramStory,
): { stores: Map<string, string[]>; counts: Map<string, number> } => ({
  stores: storeTargetsOf(story),
  counts: countTargetsOf(story),
});

const storeTable = (story: ProgramStory, path: readonly string[]): ObjectValue | null => {
  let value: InkObject | null | undefined = story.state.variablesState.GetGlobalVariableValue(
    path[0]!,
  );
  for (const field of path.slice(1)) {
    value = value instanceof ObjectValue ? fieldOf(value, field) : undefined;
  }
  return value instanceof ObjectValue ? value : null;
};

export const storeWritable = (story: ProgramStory, path: readonly string[]): boolean =>
  path.length === 1 || storeTable(story, path.slice(0, -1)) !== null;

export const writeStore = (story: ProgramStory, path: readonly string[], literal: Literal): void => {
  const variables = story.state.variablesState;
  const value = valueOfLiteral(literal, story.context, story);
  if (path.length === 1) {
    variables.SetGlobal(path[0]!, value);
    return;
  }
  const table = storeTable(story, path.slice(0, -1))!;
  setOwnField(table, path.at(-1)!, value, (written) => variables.WriteBarrier(written));
};

export const applyStartPreset = (
  story: ProgramStory,
  preset: StartPreset,
): { key: string; reason: "unknownKey" | "wrongType" }[] => {
  const { state } = story;
  const { draw, turn, visitedAt } = preset;
  if (draw !== undefined) {
    state.previousRandom = draw;
  }
  if (turn !== undefined) {
    state.currentTurnIndex = turn - 1;
  }
  if (preset.values.length === 0) {
    return [];
  }
  const targets = startingValueTargets(story);
  const skipped: { at: number; key: string; reason: "unknownKey" | "wrongType" }[] = [];
  const stores: { readonly at: number; readonly path: string[]; readonly value: Literal }[] = [];
  const counts: [count: number, visits: number, turn: number][] = [];
  preset.values.forEach(({ key, value }, at) => {
    const path = key.startsWith("store:") ? targets.stores.get(key) : undefined;
    const count =
      key.startsWith("visits:") || key.startsWith("place:") ? targets.counts.get(key) : undefined;
    if (path) {
      stores.push({ at, path, value });
    } else if (count === undefined) {
      skipped.push({ at, key, reason: "unknownKey" });
    } else if (isWholeCount(value)) {
      counts.push([count, value as number, ownEntry(visitedAt, key) ?? state.currentTurnIndex]);
    } else {
      skipped.push({ at, key, reason: "wrongType" });
    }
  });
  stores.sort((a, b) => a.path.length - b.path.length);
  for (const { at, path, value } of stores) {
    if (storeWritable(story, path)) {
      writeStore(story, path, value);
    } else {
      skipped.push({ at, key: preset.values[at]!.key, reason: "unknownKey" });
    }
  }
  for (const [count, visits, visited] of counts) {
    state.SetCount(count, visits, visits > 0 ? visited : null);
  }
  return skipped.sort((a, b) => a.at - b.at).map(({ key, reason }) => ({ key, reason }));
};

export const bindStartArguments = (
  story: ProgramStory,
  from: string,
  args: readonly Literal[],
): void => {
  const params = parametersOf(story.root!, from);
  if (params.length === 0) {
    return;
  }
  const scopes = story.state.frame?.temporaryScopes;
  const position = story.state.position;
  const root = story.root!;
  const owner = position
    ? flowScopeOwners(root, position.sequence).findIndex(
        (symbol) => root.table.symbols[symbol] === from,
      )
    : -1;
  const flowScope = owner >= 0 ? scopes?.[1 + owner] : undefined;
  params.forEach((name, i) => {
    const value = valueOfLiteral(args[i] ?? null, story.context, story);
    if (flowScope) {
      flowScope.set(name, value);
    } else {
      story.state.variablesState.Assign(
        new VariableAssignment(name, true, false, false),
        value,
      );
    }
  });
};
