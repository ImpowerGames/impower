import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import type { SynthFieldSource, SynthFieldSources } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import { useEffect, useRef, useState } from "preact/hooks";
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
import { RecordList, type RecordColumn } from "./RecordList";
import type { SynthEditor } from "./SynthInspector";
import { valueAt, type SynthChange } from "./synthFieldOperations";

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

const calculatedNote = (source: SynthFieldSource) =>
  `Calculated on line ${source.range.start.line + 1}. Edit it in the script.`;

function sourceAt(fields: SynthFieldSources | undefined, path: string): SynthFieldSource | undefined {
  const parts = path.split(".");
  for (let i = 1; i <= parts.length; i++) {
    const source = fields?.[parts.slice(0, i).join(".")];
    if (source?.kind === "expression" || i === parts.length) return source;
  }
  return undefined;
}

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
  const ref = useRef<HTMLInputElement>(null);
  const [min, max] = boundsOf(column.key);
  const shown = display(value, column.scale);
  const latest = useRef({ shown, onCommit, onInvalid });
  latest.current = { shown, onCommit, onInvalid };
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const change = () => {
      const { shown, onCommit, onInvalid } = latest.current;
      const typed = Number.parseFloat(input.value);
      const lowest = min * column.scale;
      const highest = max * column.scale;
      if (!/^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(input.value) || !Number.isFinite(typed) || typed < lowest || typed > highest) {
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
    };
    input.addEventListener("change", change);
    return () => input.removeEventListener("change", change);
  }, [column, min, max]);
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
          event.currentTarget.value = latest.current.shown;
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
  fields: SynthFieldSources | undefined;
  editable: boolean;
  editor: SynthEditor;
  active?: number;
  open: boolean;
  onToggle(): void;
}) {
  const points = envelopePoints(shown);
  const local = pointsWritten(fields);
  const listSource = sourceAt(fields, POINTS_PATH);
  const listCalculated = listSource?.kind === "expression";
  const canEdit = editable && !listCalculated;
  const [invalid, setInvalid] = useState<{ index: number; message: string }>();
  const focus = useRef<{ index?: number }>();
  const addRef = useRef<HTMLButtonElement>(null);
  const settleFocus = () => {
    const wanted = focus.current;
    if (!wanted) return;
    const target = wanted.index == null
      ? addRef.current
      : addRef.current?.closest(".synth-records")
        ?.querySelector<HTMLInputElement>(`[data-record-row="${wanted.index}"] [data-record-field="time"]`);
    if (!target) return;
    focus.current = undefined;
    target.focus();
  };
  useEffect(settleFocus);
  const commit = async (change: SynthChange, next?: { index?: number }) => {
    focus.current = next;
    const done = await editor.commit(change);
    if (!done) {
      focus.current = undefined;
      return;
    }
    settleFocus();
  };
  const [, maxTime] = boundsOf("time");
  const rows = points.map((point: EnvelopePoint, index) => {
    const notes: string[] = [];
    const cells = COLUMNS.map((column) => {
      const source = local ? sourceAt(fields, `${POINTS_PATH}.${index}.${column.key}`) : undefined;
      if (source?.kind === "expression" && !listCalculated) notes.push(`${column.label}: ${calculatedNote(source)}`);
      return (
        <PointInput
          index={index}
          column={column}
          value={point[column.key]}
          disabled={!canEdit || source?.kind === "expression"}
          onCommit={(value) => void commit(setEnvelopePoint(points, local, index, column.key, value))}
          onInvalid={(message) => setInvalid(message ? { index, message } : undefined)}
        />
      );
    });
    if (invalid?.index === index) notes.push(invalid.message);
    return {
      cells,
      removeLabel: `Remove envelope point ${index + 1}`,
      active: active === index,
      inherited: !local,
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
        const change = addEnvelopePoint(valueAt(shown, "envelope"), points, local, maxTime);
        if (!open) onToggle();
        void commit(change, { index: change.index });
      }}
      onRemove={(index) => {
        setInvalid(undefined);
        const remaining = points.length - 1;
        void commit(removeEnvelopePoint(points, local, index), remaining ? { index: Math.min(index, remaining - 1) } : {});
      }}
    />
  );
}
