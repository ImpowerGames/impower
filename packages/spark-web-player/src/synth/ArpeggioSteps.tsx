import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import type { FieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { useState } from "preact/hooks";
import {
  addArpeggioStep,
  arpeggioSteps,
  clearArpeggioStep,
  moveArpeggioStep,
  removeArpeggioStep,
  setArpeggioStep,
  STEPS_PATH,
  stepsWritten,
  type ArpeggioStepRecord,
  type StepKey,
} from "./arpeggioStepOperations";
import { calculatedNote, sourceOf, useChange } from "../inspector/fieldSources";
import { RecordList, type RecordColumn } from "../inspector/RecordList";
import { valueAt } from "../inspector/fieldOperations";
import type { SynthEditor } from "./SynthInspector";
import { moved, useRecordCommits, type RecordCommit, type RecordsView } from "./useRecordCommits";

interface StepColumn extends RecordColumn {
  key: StepKey;
  noun: string;
  unit?: string;
  scale?: number;
  bounds?: [number, number];
  fallback: number;
}

const COLUMNS: StepColumn[] = [
  { key: "tone", label: "Tone", description: "Tone in semitones above the synth's pitch", noun: "tone", unit: "semitones", fallback: 0 },
  { key: "level", label: "Level (%)", description: "Level as a percentage of the step's volume", noun: "level", unit: "%", scale: 100, bounds: [0, 1], fallback: 1 },
  { key: "phase", label: "Phase", description: "Phase offset where the step's wave starts", noun: "phase", fallback: 0 },
];

const SHAPE: RecordColumn = { label: "Shape", description: "Oscillator shape of the step", share: 1.75 };

const SHAPES = (valueAt(schema_synth(), `${STEPS_PATH}.0.shape`) as string[]);

const naturalTitle = (text: string) => text[0]!.toUpperCase() + text.slice(1);

const display = (value: unknown, scale = 1) =>
  typeof value === "number" && Number.isFinite(value) ? String(+(value * scale).toPrecision(12)) : "";

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

function StepInput({
  index,
  column,
  value,
  disabled,
  onCommit,
  onClear,
  onInvalid,
}: {
  index: number;
  column: StepColumn;
  value: unknown;
  disabled: boolean;
  onCommit(value: number): void;
  onClear(): void;
  onInvalid(message: string | undefined): void;
}) {
  const scale = column.scale ?? 1;
  const shown = display(value, scale);
  const ref = useChange<HTMLInputElement>((event) => {
    const input = event.currentTarget as HTMLInputElement;
    if (!input.value.trim()) {
      onInvalid(undefined);
      if (value !== undefined) onClear();
      return;
    }
    const typed = Number.parseFloat(input.value);
    const bounds = column.bounds?.map((bound) => bound * scale);
    if (!NUMBER.test(input.value) || !Number.isFinite(typed) || (bounds && (typed < bounds[0]! || typed > bounds[1]!))) {
      input.value = shown;
      onInvalid(bounds
        ? `Enter a ${column.noun} between ${bounds[0]} and ${bounds[1]} ${column.unit}, or clear it.`
        : `Enter a ${column.noun} as a number, or clear it.`);
      return;
    }
    onInvalid(undefined);
    const stored = +(typed / scale).toPrecision(12);
    if (display(stored, scale) === shown) {
      input.value = shown;
      return;
    }
    onCommit(stored);
  });
  return (
    <input
      ref={ref}
      class="synth-number synth-record-input"
      type="text"
      inputMode="decimal"
      value={shown}
      placeholder={display(column.fallback, scale)}
      disabled={disabled}
      data-record-field={column.key}
      aria-label={`Step ${index + 1} ${column.noun}${column.unit ? ` (${column.unit})` : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.currentTarget.value = shown;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function StepShape({
  index,
  value,
  inherited,
  disabled,
  onChoose,
}: {
  index: number;
  value: unknown;
  inherited: string;
  disabled: boolean;
  onChoose(shape: string | undefined): void;
}) {
  const current = typeof value === "string" ? value : "";
  const ref = useChange<HTMLSelectElement>((event) => {
    const chosen = (event.currentTarget as HTMLSelectElement).value;
    if (chosen !== current) onChoose(chosen || undefined);
  });
  return (
    <select
      ref={ref}
      class="synth-record-input"
      value={current}
      disabled={disabled}
      data-record-field="shape"
      data-inherited={current ? undefined : ""}
      aria-label={`Step ${index + 1} shape`}
    >
      <option value="">{`${naturalTitle(inherited)} (synth)`}</option>
      {SHAPES.map((shape) => <option key={shape} value={shape}>{naturalTitle(shape)}</option>)}
    </select>
  );
}

export function ArpeggioSteps({
  shown,
  fields,
  editable,
  editor,
  active,
  open,
  onToggle,
}: {
  shown: Record<string, unknown>;
  fields: FieldSources | undefined;
  editable: boolean;
  editor: SynthEditor;
  active?: number;
  open: boolean;
  onToggle(): void;
}) {
  const steps = arpeggioSteps(shown);
  const local = stepsWritten(fields);
  const listSource = sourceOf(fields, STEPS_PATH);
  const listCalculated = listSource?.kind === "expression";
  const canEdit = editable && !listCalculated;
  const shape = valueAt(shown, "shape");
  const synthShape = typeof shape === "string" && SHAPES.includes(shape) ? shape : "sine";
  const [invalid, setInvalid] = useState<{ index: number; message: string }>();
  const { addRef, commit, locate, since } = useRecordCommits(editor, (view) => ({
    synth: view.synth,
    records: arpeggioSteps(view.synth),
    local: stepsWritten(view.target.fields),
  }));
  const at = (index: number, make: (view: RecordsView, at: number) => RecordCommit | undefined) => {
    const from = since();
    const record = steps[index];
    void commit((view) => {
      const found = locate(view, index, from, record);
      return found === undefined ? moved("step") : make(view, found);
    });
  };
  const write = (index: number, key: StepKey, value: number | string | undefined) =>
    at(index, (view, found) => ({
      change: value === undefined
        ? clearArpeggioStep(view.records, view.local, found, key)
        : setArpeggioStep(view.records, view.local, found, key, value),
      landed: { kind: "set", index: found, key, value },
    }));
  const rows = steps.map((step: ArpeggioStepRecord, index) => {
    const notes: string[] = [];
    const sourceAt = (key: string) => (local ? sourceOf(fields, `${STEPS_PATH}.${index}.${key}`) : undefined);
    const calculated = (key: string, label: string) => {
      const source = sourceAt(key);
      if (source?.kind === "expression" && !listCalculated) {
        const note = source === sourceOf(fields, `${STEPS_PATH}.${index}`) ? calculatedNote(source) : `${label}: ${calculatedNote(source)}`;
        if (!notes.includes(note)) notes.push(note);
      }
      return source?.kind === "expression";
    };
    const cells = COLUMNS.map((column) => (
      <StepInput
        index={index}
        column={column}
        value={step[column.key]}
        disabled={!canEdit || calculated(column.key, column.label)}
        onCommit={(value) => write(index, column.key, value)}
        onClear={() => write(index, column.key, undefined)}
        onInvalid={(message) => setInvalid(message ? { index, message } : undefined)}
      />
    ));
    cells.push(
      <StepShape
        index={index}
        value={step["shape"]}
        inherited={synthShape}
        disabled={!canEdit || calculated("shape", SHAPE.label)}
        onChoose={(shape) => write(index, "shape", shape)}
      />,
    );
    if (invalid?.index === index) notes.push(invalid.message);
    return {
      cells,
      removeLabel: `Remove arpeggio step ${index + 1}`,
      moveLabels: { up: `Move arpeggio step ${index + 1} up`, down: `Move arpeggio step ${index + 1} down` },
      active: active === index,
      note: notes.length ? <small class="synth-field-note" role={invalid?.index === index ? "alert" : undefined}>{notes.join(" ")}</small> : undefined,
    };
  });
  return (
    <RecordList
      id="synth-arpeggio-steps"
      title="Arpeggio steps"
      addLabel="+ Add step"
      columns={[...COLUMNS, SHAPE]}
      rows={rows}
      open={open}
      editable={canEdit}
      wrap={2}
      addRef={addRef}
      note={listCalculated && listSource ? <small class="synth-field-note">{calculatedNote(listSource)}</small> : undefined}
      onToggle={onToggle}
      onAdd={() => {
        if (!open) onToggle();
        void commit((view) => {
          const change = addArpeggioStep(view.records, view.local);
          return { change, focus: { index: change.index }, landed: { kind: "insert", index: change.index } };
        });
      }}
      onRemove={(index) => {
        setInvalid(undefined);
        at(index, (view, found) => {
          const remaining = view.records.length - 1;
          return {
            change: removeArpeggioStep(view.records, view.local, found),
            focus: remaining ? { index: Math.min(found, remaining - 1) } : {},
            landed: { kind: "remove", index: found },
          };
        });
      }}
      onMove={(index, to) => {
        setInvalid(undefined);
        const direction = to < index ? -1 : 1;
        at(index, (view, found) => {
          const target = found + direction;
          if (target < 0 || target >= view.records.length) return undefined;
          return {
            change: moveArpeggioStep(view.records, view.local, found, target),
            focus: { index: target, control: `[data-record-move="${direction < 0 ? "up" : "down"}"]` },
            landed: { kind: "move", index: found, to: target },
          };
        });
      }}
    />
  );
}
