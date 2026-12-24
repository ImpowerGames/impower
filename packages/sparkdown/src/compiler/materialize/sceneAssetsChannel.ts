import { setStructField } from "../../program/StructDefinition";
import { NUMBERED_SYNTHETIC_NAME } from "../../program/ProgramSymbols";
import { evaluatedIn, type PassWorkCounter } from "../diagnostics/passWork";
import type {
  SceneAssetCapture,
  SceneAssets,
  SparkProgram,
} from "../types/programTypes";

const CANONICAL_SYNTH_NAME = NUMBERED_SYNTHETIC_NAME;
const NAME_KEYS = ["image", "audio", "layouts", "loads"] as const;

type AssetNames = {
  image: string[];
  audio: string[];
  layouts: string[];
  loads: string[];
};

type OwnSceneAssets = AssetNames & {
  capture: SceneAssetCapture;
  successors: string[];
  calls: string[];
  functions: [string, boolean][];
};

type KeptSceneAssetEntry = {
  closure: [string, SceneAssetCapture | undefined][];
  functions: [string, boolean][];
  result: SceneAssets;
};

const addUnique = (list: string[], seen: Set<string>, value: string): void => {
  if (!seen.has(value)) {
    seen.add(value);
    list.push(value);
  }
};

const isInternalFlow = (
  name: string,
  functionNames: ReadonlySet<string>,
): boolean =>
  functionNames.has(name) ||
  CANONICAL_SYNTH_NAME.test(name) ||
  name.startsWith("__");

function collectOwnSceneAssets(
  name: string,
  capture: SceneAssetCapture,
  functionNames: ReadonlySet<string>,
): OwnSceneAssets {
  const entry: OwnSceneAssets = {
    capture,
    image: [],
    audio: [],
    layouts: [],
    loads: [],
    successors: [],
    calls: [],
    functions: [],
  };
  const seen = {
    image: new Set<string>(),
    audio: new Set<string>(),
    layouts: new Set<string>(),
    loads: new Set<string>(),
  };
  for (const beat of capture.beats) {
    for (const key of NAME_KEYS) {
      for (const n of beat[key] ?? []) {
        addUnique(entry[key], seen[key], n);
      }
    }
  }
  const seenSuccessors = new Set<string>();
  const seenCalls = new Set<string>();
  for (const edge of capture.edges) {
    if (edge.target === name) {
      continue;
    }
    if (!edge.call) {
      entry.functions.push([edge.target, functionNames.has(edge.target)]);
    }
    if (edge.call || isInternalFlow(edge.target, functionNames)) {
      addUnique(entry.calls, seenCalls, edge.target);
    } else {
      addUnique(entry.successors, seenSuccessors, edge.target);
    }
  }
  return entry;
}

function armsOf(
  entry: OwnSceneAssets,
  called: ReadonlySet<string>,
): SceneAssets["arms"] {
  const arms = new Map<string, [number, number][][]>();
  const always = new Set(called);
  const note = (name: string, scope: [number, number][] | undefined) => {
    if (!scope) {
      always.add(name);
      return;
    }
    const known = arms.get(name) ?? [];
    known.push(scope);
    arms.set(name, known);
  };
  for (const beat of entry.capture.beats) {
    for (const name of beat.loads ?? []) {
      note(name, beat.scope);
    }
  }
  for (const { target, scope } of entry.capture.edges) {
    if (entry.successors.includes(target)) {
      note(target, scope);
    }
  }
  const scoped = [...arms].filter(([name]) => !always.has(name));
  if (scoped.length === 0) {
    return undefined;
  }
  const result: NonNullable<SceneAssets["arms"]> = {};
  for (const [name, scopes] of scoped) {
    setStructField(result, name, scopes);
  }
  return result;
}

function expandSceneAssetClosure(
  name: string,
  entry: OwnSceneAssets,
  ownOf: (target: string) => OwnSceneAssets | undefined,
  functionNames: ReadonlySet<string>,
): KeptSceneAssetEntry {
  const closure: [string, SceneAssetCapture | undefined][] = [
    [name, entry.capture],
  ];
  const functions: [string, boolean][] = [
    [name, functionNames.has(name)],
    ...entry.functions,
  ];
  const names: AssetNames = {
    image: [...entry.image],
    audio: [...entry.audio],
    layouts: [...entry.layouts],
    loads: [...entry.loads],
  };
  const seen = {
    image: new Set(names.image),
    audio: new Set(names.audio),
    layouts: new Set(names.layouts),
    loads: new Set(names.loads),
  };
  let dynamic = entry.capture.dynamic;
  const dynamicBases = [...entry.capture.dynamicBases];
  const called = new Set<string>();
  const visited = new Set<string>([name]);
  const pending = [...entry.calls];
  while (pending.length > 0) {
    const callee = pending.pop()!;
    if (visited.has(callee)) {
      continue;
    }
    visited.add(callee);
    const c = ownOf(callee);
    closure.push([callee, c?.capture]);
    if (!c) {
      continue;
    }
    functions.push(...c.functions);
    for (const n of c.loads) {
      called.add(n);
    }
    for (const key of NAME_KEYS) {
      for (const n of c[key]) {
        addUnique(names[key], seen[key], n);
      }
    }
    if (c.capture.dynamic) {
      dynamic = true;
    }
    for (const b of c.capture.dynamicBases) {
      if (!dynamicBases.includes(b)) {
        dynamicBases.push(b);
      }
    }
    pending.push(...c.calls);
  }
  const result: SceneAssets = {
    kind: isInternalFlow(name, functionNames) ? "function" : "scene",
    beats: [...entry.capture.beats],
    ...names,
    successors: entry.successors,
    calls: entry.calls,
  };
  const arms = armsOf(entry, called);
  if (arms) {
    result.arms = arms;
  }
  if (dynamic) {
    result.dynamic = true;
    if (dynamicBases.length > 0) {
      result.dynamicBases = dynamicBases;
    }
  }
  return { closure, functions, result };
}

export class SceneAssetsChannel {
  protected _kept?: Map<string, KeptSceneAssetEntry>;

  populate(
    program: SparkProgram,
    commit: boolean,
    accum: Map<string, SceneAssetCapture> | undefined,
    passWork: PassWorkCounter,
    flows?: ReadonlyMap<string, { rows: readonly { uri: string }[] }>,
  ): void {
    const work = passWork.pass("populateSceneAssets", "keys");
    if (!accum) {
      return;
    }
    const functionNames = new Set(Object.keys(program.functionLocations ?? {}));
    const own = new Map<string, OwnSceneAssets>();
    const ownOf = (target: string): OwnSceneAssets | undefined => {
      const known = own.get(target);
      if (known) return known;
      const capture = accum.get(target);
      if (!capture) return undefined;
      const entry = collectOwnSceneAssets(target, capture, functionNames);
      own.set(target, entry);
      return entry;
    };
    const kept = this._kept;
    const byName = new Map<string, KeptSceneAssetEntry>();
    const sceneAssets: NonNullable<SparkProgram["sceneAssets"]> = {};
    for (const name of accum.keys()) {
      const previous = kept?.get(name);
      if (
        previous &&
        previous.closure.every(
          ([callee, capture]) => accum.get(callee) === capture,
        ) &&
        previous.functions.every(
          ([target, was]) => functionNames.has(target) === was,
        )
      ) {
        work.reused += 1;
        byName.set(name, previous);
        setStructField(sceneAssets, name, previous.result);
        continue;
      }
      const uri = flows?.get(name)?.rows[0]?.uri;
      if (uri) {
        evaluatedIn(work, uri);
      } else {
        work.evaluated += 1;
      }
      const computed = expandSceneAssetClosure(
        name,
        ownOf(name)!,
        ownOf,
        functionNames,
      );
      byName.set(name, computed);
      setStructField(sceneAssets, name, computed.result);
    }
    if (commit) {
      this._kept = byName;
    }
    program.sceneAssets = sceneAssets;
  }
}
