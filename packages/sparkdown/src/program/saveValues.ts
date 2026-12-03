import type { InkObject } from "../runtime/Object";
import {
  NullValue,
  ObjectValue,
  VariablePointerValue,
  type AbstractValue,
} from "../runtime/Value";
import type { FrameLink, Literal, SavedFrame, SavedLocal, SaveValue } from "../vm";
import { addressOf, chunkId } from "./ProgramChunk";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";
import { countsSave, placeCounts, type SavedFrameScopes } from "./ProgramSave";
import type { ProgramStory } from "./ProgramStory";
import { flowScopeOwners } from "./ProgramStoryState";
import { readLocalKey } from "./saveValueSet";
import { SEED_KEY } from "./startingValueLiterals";
import {
  fieldOf,
  literalOfValue,
  startingValueTargets,
  valueOfLiteral,
} from "./startingValues";

const storeValue = (
  story: ProgramStory,
  path: string[],
): InkObject | null | undefined => {
  let value: InkObject | null | undefined =
    story.state.variablesState.GetGlobalVariableValue(path[0]!);
  for (const field of path.slice(1)) {
    value = value instanceof ObjectValue ? (fieldOf(value, field) ?? null) : undefined;
  }
  return value;
};

type FrameMaps = readonly (readonly Map<string, InkObject>[])[];

const pointedScope = (
  frames: FrameMaps,
  pointer: VariablePointerValue,
): Map<string, InkObject> | undefined => {
  const scope = pointer.isClosed
    ? undefined
    : frames[pointer.contextIndex - 1]?.[pointer.scopeIndex];
  return scope?.has(pointer.variableName) ? scope : undefined;
};

const slotOf = (
  frames: FrameMaps,
  scope: Map<string, InkObject>,
  name: string,
): { scope: Map<string, InkObject>; name: string } | undefined => {
  for (let hops = 0; hops <= frames.length; hops += 1) {
    const value = scope.get(name);
    if (!(value instanceof VariablePointerValue)) {
      return { scope, name };
    }
    const next = pointedScope(frames, value);
    if (!next) {
      return undefined;
    }
    scope = next;
    name = value.variableName;
  }
  return undefined;
};

const pointedValue = (
  frames: FrameMaps,
  value: InkObject | null | undefined,
): InkObject | null | undefined => {
  for (let hops = 0; value instanceof VariablePointerValue && hops <= frames.length; hops += 1) {
    value = value.isClosed
      ? value.closedValue
      : pointedScope(frames, value)?.get(value.variableName);
  }
  return value instanceof VariablePointerValue ? undefined : value;
};

const savedScopesOf = (frames: FrameMaps, scopes: readonly Map<string, InkObject>[]): SavedLocal[][] =>
  scopes.map((scope) => {
    const saved: SavedLocal[] = [];
    for (const [name, value] of scope) {
      if (!name.includes("$")) {
        const literal = literalOfValue(pointedValue(frames, value));
        saved.push(literal === undefined ? { name } : { name, value: literal });
      }
    }
    return saved;
  });

const scopeFlowsOf = (root: ProgramRoot, sequence: SequenceRow): string[] =>
  flowScopeOwners(root, sequence).map((symbol) => root.table.symbols[symbol] ?? "");

const linksOf = (frames: FrameMaps, index: number): FrameLink[] => {
  const scopes = frames[index]!;
  const seen = new Set<string>();
  const links: FrameLink[] = [];
  for (let s = scopes.length - 1; s >= 0; s -= 1) {
    for (const [name, value] of scopes[s]!) {
      if (seen.has(name) || name.includes("$")) {
        continue;
      }
      seen.add(name);
      const slot = value instanceof VariablePointerValue ? slotOf(frames, scopes[s]!, name) : undefined;
      const owner = slot ? frames.findIndex((maps) => maps.includes(slot.scope)) : -1;
      if (slot && owner >= 0 && owner !== index && slot.name === name) {
        links.push({ name, frame: owner, scope: frames[owner]!.indexOf(slot.scope) });
      }
    }
  }
  return links;
};

const liveFrames = (story: ProgramStory): { maps: FrameMaps; frames: SavedFrame[] } => {
  const state = story.state;
  const root = story.root;
  const elements = state.callStack.currentThread.callstack;
  const maps = elements.map((element) => element.temporaryScopes as Map<string, InkObject>[]);
  const frames = elements.map((_, i): SavedFrame => {
    const position =
      i === elements.length - 1
        ? state.position
        : state.frameOf(elements[i + 1]!)?.returnTo;
    const chunk = position?.sequence.arrays.chunks[position.entry];
    const address = position && chunk ? addressOf(chunkId(chunk), position.offset) : null;
    const flow = address === null ? undefined : root.flowAt(address);
    return {
      flow: flow && flow.flow >= 0 ? (root.table.symbols[flow.flow] ?? null) : null,
      address,
      scopes: savedScopesOf(maps, maps[i]!),
      scopeFlows: position ? scopeFlowsOf(root, position.sequence) : [],
      links: linksOf(maps, i),
    };
  });
  return { maps, frames };
};

export const readStoryValues = (
  story: ProgramStory,
): { values: SaveValue[]; frames: SavedFrame[] } => {
  const values: SaveValue[] = [];
  const targets = startingValueTargets(story);
  for (const [key, path] of targets.stores) {
    const value = literalOfValue(storeValue(story, path));
    if (value !== undefined) {
      values.push({ key, value });
    }
  }
  for (const [key, countId] of targets.counts) {
    const visits = story.state.VisitCount(countId);
    if (!isPlaceKey(key) || visits > 0) {
      values.push({ key, value: visits });
    }
  }
  values.push({ key: SEED_KEY, value: story.state.storySeed });
  return { values, frames: liveFrames(story).frames };
};

export const applySaveValueChanges = (
  story: ProgramStory,
  changes: readonly SaveValue[],
): void => {
  const state = story.state;
  const variables = state.variablesState;
  const targets = startingValueTargets(story);
  const maps = liveFrames(story).maps;
  for (const { key, value: literal } of changes) {
    if (key === SEED_KEY) {
      if (typeof literal === "number" && Number.isInteger(literal)) {
        state.storySeed = literal;
        state.previousRandom = 0;
      }
      continue;
    }
    const countId = isFormKey(key) ? countOfFormKey(story.root, key) : targets.counts.get(key);
    if (countId !== undefined) {
      if (typeof literal === "number" && Number.isInteger(literal) && literal >= 0) {
        const unvisited = state.VisitCount(countId) === 0;
        state.SetCount(
          countId,
          literal,
          literal > 0 && unvisited ? state.currentTurnIndex : null,
        );
      }
      continue;
    }
    const path = targets.stores.get(key);
    if (path) {
      const value = valueOfLiteral(literal);
      if (path.length === 1) {
        variables.SetGlobal(path[0]!, value);
        continue;
      }
      const table = storeValue(story, path.slice(0, -1));
      if (table instanceof ObjectValue) {
        variables.WriteBarrier(table);
        const map = table.value as Map<string, AbstractValue>;
        if (value instanceof NullValue) {
          map.delete(path.at(-1)!);
        } else {
          map.set(path.at(-1)!, value);
        }
      }
      continue;
    }
    const local = readLocalKey(key);
    const scopes = local ? maps[local.frame] : undefined;
    const slot = local && scopes ? localSlotOf(maps, scopes, local.name) : undefined;
    slot?.scope.set(slot.name, valueOfLiteral(literal));
  }
};

const localSlotOf = (
  frames: FrameMaps,
  scopes: readonly Map<string, InkObject>[],
  name: string,
): { scope: Map<string, InkObject>; name: string } | undefined => {
  for (let s = scopes.length - 1; s >= 0; s -= 1) {
    if (scopes[s]!.has(name)) {
      return slotOf(frames, scopes[s]!, name);
    }
  }
  return undefined;
};

const FORM_PREFIX = "form:";

export const isPlaceKey = (key: string): boolean => key.startsWith("place:");

export const isFormKey = (key: string): boolean => key.startsWith(FORM_PREFIX);

export const countFormKey = (root: ProgramRoot, countId: number): string =>
  `${FORM_PREFIX}${countsSave(root, new Map([["c", countId]]))}`;

export const countOfFormKey = (root: ProgramRoot, key: string): number | undefined =>
  placeCounts(root, key.slice(FORM_PREFIX.length)).get("c");

export const savedFrameValues = (
  story: ProgramStory,
  frames: readonly SavedFrameScopes[],
  edits: readonly (readonly [key: string, value: Literal])[] = [],
): SavedFrame[] => {
  const maps = frames.map(({ scopes }) =>
    (scopes as Map<string, InkObject>[]).map((scope) => new Map(scope)),
  );
  for (const [key, value] of edits) {
    const local = readLocalKey(key);
    const scopes = local ? maps[local.frame] : undefined;
    const slot = local && scopes ? localSlotOf(maps, scopes, local.name) : undefined;
    if (slot) {
      slot.scope.set(slot.name, valueOfLiteral(value));
    }
  }
  return frames.map(({ flow }, i): SavedFrame => {
    const sequence = flow ? story.root.flowNamed(flow) : undefined;
    return {
      flow: flow ?? null,
      address: null,
      scopes: savedScopesOf(maps, maps[i]!),
      scopeFlows: sequence ? scopeFlowsOf(story.root, sequence) : [],
      links: [],
    };
  });
};
