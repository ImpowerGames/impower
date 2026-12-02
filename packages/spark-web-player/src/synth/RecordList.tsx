import type { ComponentChildren, Ref } from "preact";

export interface RecordColumn {
  label: string;
  description: string;
}

export interface RecordRow {
  cells: ComponentChildren[];
  removeLabel: string;
  active?: boolean;
  inherited?: boolean;
  note?: ComponentChildren;
}

export interface RecordListProps {
  id: string;
  title: string;
  addLabel: string;
  columns: RecordColumn[];
  rows: RecordRow[];
  open: boolean;
  editable: boolean;
  note?: ComponentChildren;
  addRef?: Ref<HTMLButtonElement>;
  onToggle(): void;
  onAdd(): void;
  onRemove(index: number): void;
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

export function RecordList({
  id,
  title,
  addLabel,
  columns,
  rows,
  open,
  editable,
  note,
  addRef,
  onToggle,
  onAdd,
  onRemove,
}: RecordListProps) {
  const shown = open && rows.length > 0;
  const template = `var(--record-index-width) repeat(${columns.length}, minmax(0, 1fr)) var(--record-action-width)`;
  return (
    <div class="synth-records" data-records={id}>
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
      <div id={id} class="synth-records-table" role="table" aria-label={title} hidden={!shown} style={{ "--record-columns": template }}>
        <div class="synth-record synth-record-head" role="row">
          <span role="columnheader" aria-label="Number">#</span>
          {columns.map(({ label, description }) => (
            <span key={label} role="columnheader" aria-label={description}>{label}</span>
          ))}
          <span role="columnheader" aria-label="Remove" />
        </div>
        {rows.map((row, index) => (
          <div
            key={index}
            class="synth-record"
            role="row"
            data-record-row={index}
            data-active={row.active ? "" : undefined}
            data-source={row.inherited ? "inherited" : undefined}
          >
            <span class="synth-record-index" role="rowheader">{index + 1}</span>
            {row.cells.map((cell, column) => <span key={column} role="cell">{cell}</span>)}
            <span role="cell">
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
