import type { FieldSetValue, FieldSources, FieldValue } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { fieldSetValue, valueAt, type DefinitionChange } from "../inspector/fieldOperations";

export const STEPS_PATH = "arpeggio.steps";

export const STEP_KEYS = ["tone", "level", "phase", "shape"] as const;

export type StepKey = (typeof STEP_KEYS)[number];

export type ArpeggioStepRecord = Record<string, unknown>;

const PATH = STEPS_PATH.split(".");

export function arpeggioSteps(synth: unknown): ArpeggioStepRecord[] {
  const steps = valueAt(synth, STEPS_PATH);
  return Array.isArray(steps)
    ? steps.map((step) => (step != null && typeof step === "object" && !Array.isArray(step) ? step as ArpeggioStepRecord : {}))
    : [];
}

export function stepsWritten(fields: FieldSources | undefined) {
  return fields?.[STEPS_PATH] != null;
}

function written(steps: ArpeggioStepRecord[]): FieldSetValue {
  return steps.map((step) => {
    const ordered = [...STEP_KEYS.filter((key) => key in step), ...Object.keys(step).filter((key) => !(STEP_KEYS as readonly string[]).includes(key))];
    return Object.fromEntries(ordered.flatMap((key) => {
      const value = fieldSetValue(step[key]);
      return value === undefined ? [] : [[key, value]];
    }));
  });
}

const whole = (next: ArpeggioStepRecord[]) => [{ kind: "set" as const, path: PATH, value: written(next) }];

export function setArpeggioStep(
  steps: ArpeggioStepRecord[],
  local: boolean,
  index: number,
  key: StepKey,
  value: FieldValue,
): DefinitionChange {
  const next = steps.map((step, i) => (i === index ? { ...step, [key]: value } : step));
  return {
    label: `Change arpeggio step ${index + 1} ${key}`,
    operations: local ? [{ kind: "set", path: [...PATH, String(index), key], value }] : whole(next),
    values: { [STEPS_PATH]: next },
  };
}

export function clearArpeggioStep(steps: ArpeggioStepRecord[], local: boolean, index: number, key: StepKey): DefinitionChange {
  const next = steps.map((step, i) => (i === index ? Object.fromEntries(Object.entries(step).filter(([k]) => k !== key)) : step));
  return {
    label: `Clear arpeggio step ${index + 1} ${key}`,
    operations: local ? [{ kind: "reset", path: [...PATH, String(index), key] }] : whole(next),
    values: { [STEPS_PATH]: next },
  };
}

export function addArpeggioStep(steps: ArpeggioStepRecord[], local: boolean): DefinitionChange & { index: number } {
  const index = steps.length;
  const next = [...steps, {}];
  return {
    index,
    label: "Add arpeggio step",
    operations: local ? [{ kind: "insert", path: PATH, index, value: {} }] : whole(next),
    values: { [STEPS_PATH]: next },
  };
}

export function removeArpeggioStep(steps: ArpeggioStepRecord[], local: boolean, index: number): DefinitionChange {
  const next = steps.filter((_, i) => i !== index);
  return {
    label: `Remove arpeggio step ${index + 1}`,
    operations: local && next.length ? [{ kind: "reset", path: [...PATH, String(index)] }] : whole(next),
    values: { [STEPS_PATH]: next },
  };
}

export function moveArpeggioStep(steps: ArpeggioStepRecord[], local: boolean, index: number, to: number): DefinitionChange {
  const next = [...steps];
  next.splice(to, 0, ...next.splice(index, 1));
  return {
    label: `Move arpeggio step ${index + 1} ${to < index ? "up" : "down"}`,
    operations: local ? [{ kind: "move", path: PATH, from: index, to }] : whole(next),
    values: { [STEPS_PATH]: next },
  };
}
