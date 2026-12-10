import { randomizeProperties } from "@impower/spark-engine/src/game/core/utils/randomizeProperties";
import { audioRandomDefinitions } from "@impower/spark-engine/src/game/modules/audio/audioRandomDefinitions";
import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { FieldOperation, FieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { fieldSetValue, valueAt, type DefinitionChange, type DraftValues } from "../inspector/fieldOperations";
import type { SynthCommitView } from "./SynthPreviewController";

type Table = Record<string, unknown>;

export interface SynthFamily {
  key: string;
  label: string;
}

const PRESETS = audioRandomDefinitions().synth;

const LABELS: Record<string, string> = { $random: "Any", powerup: "Power-up" };

export const SYNTH_FAMILIES: readonly SynthFamily[] = Object.keys(PRESETS).map((preset) => {
  const key = preset === "$random" ? "$random" : preset.slice("$random:".length);
  return { key, label: LABELS[key] ?? key[0]!.toUpperCase() + key.slice(1) };
});

const isTable = (value: unknown): value is Table => value != null && typeof value === "object" && !Array.isArray(value);

const hidden = (key: string) => key.startsWith("$");

const empty = (value: unknown) => (Array.isArray(value) || isTable(value)) && Object.keys(value).length === 0;

function same(a: unknown, b: unknown): boolean {
  if (a === b || (empty(a) && empty(b))) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]));
  }
  if (!isTable(a) || !isTable(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => same(a[key], b[key]));
}

function emptyTablesAsLists(table: Table): Table {
  return Object.fromEntries(Object.entries(table).map(([key, value]) => [
    key,
    hidden(key) || !isTable(value) ? value : empty(value) ? [] : emptyTablesAsLists(value),
  ]));
}

export function rollSynth(family: string, defaults: Table, rng?: () => number): Table {
  const preset = PRESETS[family === "$random" ? "$random" : `$random:${family}`];
  if (!preset) throw new Error(`Unknown synth family ${family}`);
  const synth = structuredClone(defaults);
  randomizeProperties(synth as unknown as Synth, schema_synth(), preset, undefined, rng);
  return emptyTablesAsLists(synth);
}

function localValues(rolled: Table, inherited: Table): Table {
  const local: Table = {};
  for (const key of Object.keys(rolled)) {
    if (hidden(key)) continue;
    const value = rolled[key];
    const parent = inherited[key];
    if (isTable(value)) {
      if (value["on"] === false) {
        if (isTable(parent) && parent["on"] === true) local[key] = { on: false };
        continue;
      }
      const nested = localValues(value, isTable(parent) ? parent : {});
      if (Object.keys(nested).length) local[key] = nested;
      continue;
    }
    if (!same(value, parent)) local[key] = value;
  }
  return local;
}

const childrenOf = (fields: FieldSources, path: string) =>
  Object.keys(fields).filter((key) => (path ? key.startsWith(`${path}.`) && !key.includes(".", path.length + 1) : !key.includes(".")))
    .map((key) => (path ? key.slice(path.length + 1) : key));

const join = (path: string, key: string) => (path ? `${path}.${key}` : key);

const disabled = (rolled: Table, path: string) => {
  const parts = path.split(".");
  return parts.slice(0, -1).some((_, index) => {
    const toggle = `${parts.slice(0, index + 1).join(".")}.on`;
    return toggle !== path && valueAt(rolled, toggle) === false;
  });
};

const containsExpression = (fields: FieldSources, path: string) =>
  Object.entries(fields).some(([key, source]) => (key === path || key.startsWith(`${path}.`)) && source.kind === "expression");

const calculatedAt = (fields: FieldSources, path: string) => {
  const found = Object.entries(fields).find(([key, source]) => (key === path || key.startsWith(`${path}.`)) && source.kind === "expression");
  const [key, source] = found!;
  return `${key} is calculated on line ${source.range.start.line + 1}. Edit it in the script.`;
};

interface Plan {
  operations: FieldOperation[];
  values: DraftValues;
}

function flatten(path: string, value: unknown, into: DraftValues) {
  if (isTable(value)) {
    for (const [key, item] of Object.entries(value)) flatten(join(path, key), item, into);
    return;
  }
  const written = fieldSetValue(value);
  if (written !== undefined) into[path] = written as DraftValues[string];
}

function planPath(
  path: string,
  wanted: unknown,
  view: { current: Table; rolled: Table; fields: FieldSources },
  plan: Plan,
): string | undefined {
  const { current, rolled, fields } = view;
  const source = fields[path];
  const relevant = !disabled(rolled, path);
  const effective = valueAt(rolled, path);
  if (source && containsExpression(fields, path)) {
    if (!relevant || same(valueAt(current, path), effective)) return undefined;
    if (source.kind === "table" && (wanted === undefined || isTable(wanted))) return planChildren(path, wanted as Table | undefined, view, plan);
    if (source.kind === "list" && Array.isArray(wanted)) {
      const written = childrenOf(fields, path);
      if (written.length === wanted.length) {
        for (const [index, item] of wanted.entries()) {
          const refused = planPath(join(path, String(index)), item, view, plan);
          if (refused) return refused;
        }
        return undefined;
      }
    }
    return calculatedAt(fields, path);
  }
  if (wanted === undefined) {
    if (!source) return undefined;
    plan.operations.push({ kind: "reset", path: path.split(".") });
    plan.values[path] = undefined;
    return undefined;
  }
  if (!source) {
    const written = fieldSetValue(wanted);
    if (written === undefined) return `${path} cannot be written.`;
    plan.operations.push({ kind: "set", path: path.split("."), value: written });
    flatten(path, wanted, plan.values);
    return undefined;
  }
  const items = childrenOf(fields, path);
  if (Array.isArray(wanted) && wanted.length && (source.kind === "list" || (source.kind === "table" && !items.length))) {
    return planItems(path, wanted, items.length, view, plan);
  }
  if (isTable(wanted) && source.kind === "table") return planChildren(path, wanted, view, plan);
  if (source.kind === "literal" && same(source.value, wanted)) return undefined;
  if (isTable(wanted)) return `${path} is written as a single value. Edit it in the script.`;
  const written = fieldSetValue(wanted);
  if (written === undefined) return `${path} cannot be written.`;
  plan.operations.push({ kind: "set", path: path.split("."), value: written });
  plan.values[path] = written as DraftValues[string];
  return undefined;
}

function planItems(
  path: string,
  wanted: readonly unknown[],
  written: number,
  view: { current: Table; rolled: Table; fields: FieldSources },
  plan: Plan,
): string | undefined {
  for (let index = 0; index < Math.min(written, wanted.length); index++) {
    const refused = planPath(join(path, String(index)), wanted[index], view, plan);
    if (refused) return refused;
  }
  for (let index = written - 1; index >= wanted.length; index--) {
    plan.operations.push({ kind: "reset", path: join(path, String(index)).split(".") });
  }
  for (let index = written; index < wanted.length; index++) {
    const value = fieldSetValue(wanted[index]);
    if (value === undefined) return `${join(path, String(index))} cannot be written.`;
    plan.operations.push({ kind: "insert", path: path.split("."), index, value });
  }
  for (const key of Object.keys(plan.values)) if (key.startsWith(`${path}.`)) delete plan.values[key];
  plan.values[path] = fieldSetValue(wanted) as DraftValues[string];
  return undefined;
}

function planChildren(
  path: string,
  wanted: Table | undefined,
  view: { current: Table; rolled: Table; fields: FieldSources },
  plan: Plan,
): string | undefined {
  const keys = [...new Set([...childrenOf(view.fields, path), ...Object.keys(wanted ?? {})])].filter((key) => !hidden(key));
  for (const key of keys) {
    const refused = planPath(join(path, key), wanted?.[key], view, plan);
    if (refused) return refused;
  }
  return undefined;
}

export function rollChange(
  family: SynthFamily,
  view: SynthCommitView,
  rng?: () => number,
): DefinitionChange | string | undefined {
  const { target, synth: current } = view;
  const defaults = target.defaults;
  if (!defaults || !target.fields) return `The ${family.label} family cannot be rolled for this synth.`;
  const rolled = rollSynth(family.key, defaults, rng);
  const wanted = localValues(rolled, target.inherited ?? defaults);
  const plan: Plan = { operations: [], values: {} };
  const refused = planChildren("", wanted, { current, rolled, fields: target.fields }, plan);
  if (refused) return `${refused} The ${family.label} roll was not written.`;
  if (!plan.operations.length) return undefined;
  return { label: `Roll ${family.label}`, operations: plan.operations, values: plan.values };
}
