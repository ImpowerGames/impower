import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import type { FieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { useState } from "preact/hooks";
import {
  addEnvelopePoint,
  envelopePoints,
  POINTS_PATH,
  pointsWritten,
  removeEnvelopePoint,
  setEnvelopePoint,
  type EnvelopePoint,
  type PointKey,
} from "./envelopePointOperations";
import { calculatedNote, sourceOf, useChange } from "../inspector/fieldSources";
import { RecordList, type RecordColumn } from "../inspector/RecordList";
import type { SynthEditor } from "./SynthInspector";
import { valueAt } from "../inspector/fieldOperations";
import { moved, useRecordCommits } from "./useRecordCommits";

interface PointColumn extends RecordColumn {
  key: PointKey;
  unit: string;
  scale: number;
  noun: string;
}

const COLUMNS: PointColumn[] = [
  { key: "time", label: "Time (ms)", description: "Time in milliseconds", unit: "ms", scale: 1000, noun: "time" },
  { key: "level", label: "Level (%)", description: "Level as a percentage of the volume envelope", unit: "%", scale: 100, noun: "level" },
];

const schema = schema_synth() as Record<string, unknown>;

const boundsOf = (key: PointKey): [number, number] => {
  const entry = valueAt(schema, `${POINTS_PATH}.0.${key}`) as number[];
  return [entry[1]!, entry[2]!];
};

const display = (value: unknown, scale: number) =>
  typeof value === "number" && Number.isFinite(value) ? String(+(value * scale).toPrecision(12)) : "";

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

function PointInput({
  index,
  column,
  value,
  disabled,
  onCommit,
  onInvalid,
}: {
  index: number;
  column: PointColumn;
  value: unknown;
  disabled: boolean;
  onCommit(value: number): void;
  onInvalid(message: string | undefined): void;
}) {
  const [min, max] = boundsOf(column.key);
  const shown = display(value, column.scale);
  const ref = useChange<HTMLInputElement>((event) => {
    const input = event.currentTarget as HTMLInputElement;
    const typed = Number.parseFloat(input.value);
    const lowest = min * column.scale;
    const highest = max * column.scale;
    if (!NUMBER.test(input.value) || !Number.isFinite(typed) || typed < lowest || typed > highest) {
      input.value = shown;
      onInvalid(`Enter a ${column.noun} between ${lowest} and ${highest} ${column.unit}.`);
      return;
    }
    onInvalid(undefined);
    const stored = +(typed / column.scale).toPrecision(12);
    if (display(stored, column.scale) === shown) {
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
      disabled={disabled}
      data-record-field={column.key}
      aria-label={`Point ${index + 1} ${column.noun} (${column.unit})`}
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

export function EnvelopePoints({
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
  const points = envelopePoints(shown);
  const local = pointsWritten(fields);
  const listSource = sourceOf(fields, POINTS_PATH);
  const listCalculated = listSource?.kind === "expression";
  const canEdit = editable && !listCalculated;
  const [invalid, setInvalid] = useState<{ index: number; message: string }>();
  const { addRef, commit, locate, since } = useRecordCommits(editor, (view) => ({
    synth: view.synth,
    records: envelopePoints(view.synth),
    local: pointsWritten(view.target.fields),
  }));
  const [, maxTime] = boundsOf("time");
  const rows = points.map((point: EnvelopePoint, index) => {
    const notes: string[] = [];
    const cells = COLUMNS.map((column) => {
      const source = local ? sourceOf(fields, `${POINTS_PATH}.${index}.${column.key}`) : undefined;
      if (source?.kind === "expression" && !listCalculated) notes.push(`${column.label}: ${calculatedNote(source)}`);
      return (
        <PointInput
          index={index}
          column={column}
          value={point[column.key]}
          disabled={!canEdit || source?.kind === "expression"}
          onCommit={(value) => {
            const from = since();
            void commit((view) => {
              const at = locate(view, index, from, point);
              if (at === undefined) return moved("point");
              return {
                change: setEnvelopePoint(view.records, view.local, at, column.key, value),
                landed: { kind: "set", index: at, key: column.key, value },
              };
            });
          }}
          onInvalid={(message) => setInvalid(message ? { index, message } : undefined)}
        />
      );
    });
    if (invalid?.index === index) notes.push(invalid.message);
    return {
      cells,
      removeLabel: `Remove envelope point ${index + 1}`,
      active: active === index,
      note: notes.length ? <small class="synth-field-note" role={invalid?.index === index ? "alert" : undefined}>{notes.join(" ")}</small> : undefined,
    };
  });
  return (
    <RecordList
      id="synth-envelope-points"
      title="Envelope points"
      addLabel="+ Add point"
      columns={COLUMNS}
      rows={rows}
      open={open}
      editable={canEdit}
      addRef={addRef}
      note={listCalculated && listSource ? <small class="synth-field-note">{calculatedNote(listSource)}</small> : undefined}
      onToggle={onToggle}
      onAdd={() => {
        if (!open) onToggle();
        void commit((view) => {
          const change = addEnvelopePoint(valueAt(view.synth, "envelope"), view.records, view.local, maxTime);
          return { change, focus: { index: change.index }, landed: { kind: "insert", index: change.index } };
        });
      }}
      onRemove={(index) => {
        setInvalid(undefined);
        const from = since();
        const record = points[index];
        void commit((view) => {
          const at = locate(view, index, from, record);
          if (at === undefined) return moved("point");
          const remaining = view.records.length - 1;
          return {
            change: removeEnvelopePoint(view.records, view.local, at),
            focus: remaining ? { index: Math.min(at, remaining - 1) } : {},
            landed: { kind: "remove", index: at },
          };
        });
      }}
    />
  );
}
