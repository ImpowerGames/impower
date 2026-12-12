import type { ComponentChildren, Ref } from "preact";

export interface RecordColumn {
  label: string;
  description: string;
  share?: number;
}

interface RecordRow {
  cells: ComponentChildren[];
  removeLabel: string;
  moveLabels?: { up: string; down: string };
  active?: boolean;
  note?: ComponentChildren;
}

interface RecordListProps {
  id: string;
  title: string;
  addLabel: string;
  columns: RecordColumn[];
  rows: RecordRow[];
  open: boolean;
  editable: boolean;
  wrap?: number;
  note?: ComponentChildren;
  addRef?: Ref<HTMLButtonElement>;
  onToggle(): void;
  onAdd(): void;
  onRemove(index: number): void;
  onMove?(index: number, to: number): void;
}

function ChevronRight() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function RemoveIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  );
}

function MoveIcon({ up }: { up: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={up ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

export function RecordList({
  id,
  title,
  addLabel,
  columns,
  rows,
  open,
  editable,
  wrap,
  note,
  addRef,
  onToggle,
  onAdd,
  onRemove,
  onMove,
}: RecordListProps) {
  const shown = open && rows.length > 0;
  const actions = onMove ? 3 : 1;
  const tracks = columns.map(({ share = 1 }) => `minmax(0, ${share}fr)`).join(" ");
  const template = `var(--record-index-width) ${tracks} var(--record-actions-width)`;
  return (
    <div class="synth-records" data-records={id} data-wrap={wrap}>
      <div class="synth-records-bar">
        <button
          type="button"
          class="synth-records-toggle"
          aria-expanded={shown}
          aria-controls={id}
          disabled={!rows.length}
          onClick={onToggle}
        >
          <ChevronRight />
          <span>{title}</span>
          <span class="synth-records-count">({rows.length})</span>
        </button>
        <button type="button" class="synth-records-add" ref={addRef} disabled={!editable} onClick={onAdd}>
          {addLabel}
        </button>
      </div>
      {note}
      <div
        id={id}
        class="synth-records-table"
        role="table"
        aria-label={title}
        hidden={!shown}
        style={{ "--record-columns": template, "--record-actions-width": `calc(var(--record-action-width) * ${actions})` }}
      >
        <div class="synth-record synth-record-head" role="row">
          <span role="columnheader" aria-label="Number">#</span>
          {columns.map(({ label, description }, column) => (
            <span key={label} role="columnheader" aria-label={description} data-column={column}>{label}</span>
          ))}
          <span role="columnheader" aria-label={onMove ? "Actions" : "Remove"} data-actions="" />
        </div>
        {rows.map((row, index) => (
          <div
            key={index}
            class="synth-record"
            role="row"
            data-record-row={index}
            data-active={row.active ? "" : undefined}
          >
            <span class="synth-record-index" role="rowheader">{index + 1}</span>
            {row.cells.map((cell, column) => <span key={column} role="cell" data-column={column}>{cell}</span>)}
            <span role="cell" class="synth-record-actions" data-actions="">
              {onMove ? <>
                <button
                  type="button"
                  class="synth-icon synth-record-move"
                  data-record-move="up"
                  aria-label={row.moveLabels?.up}
                  title={row.moveLabels?.up}
                  disabled={!editable || index === 0}
                  onClick={() => onMove(index, index - 1)}
                >
                  <MoveIcon up />
                </button>
                <button
                  type="button"
                  class="synth-icon synth-record-move"
                  data-record-move="down"
                  aria-label={row.moveLabels?.down}
                  title={row.moveLabels?.down}
                  disabled={!editable || index === rows.length - 1}
                  onClick={() => onMove(index, index + 1)}
                >
                  <MoveIcon up={false} />
                </button>
              </> : null}
              <button
                type="button"
                class="synth-icon synth-record-remove"
                aria-label={row.removeLabel}
                title={row.removeLabel}
                disabled={!editable}
                onClick={() => onRemove(index)}
              >
                <RemoveIcon />
              </button>
            </span>
            {row.note ? <span class="synth-record-note" role="cell">{row.note}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
