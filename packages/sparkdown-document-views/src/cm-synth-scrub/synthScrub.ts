import { isolateHistory } from "@codemirror/commands";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { getDocumentVersion, LSPPlugin } from "@impower/codemirror-vscode-lsp-client/src";
import type { SynthField, SynthFieldsResult } from "@impower/spark-editor-protocol/src/protocols/textDocument/SynthFieldsMessage";
import { formatSynthNumber } from "@impower/sparkdown/src/compiler/utils/formatSynthNumber";

export interface ScrubField {
  from: number;
  to: number;
  text: string;
  path: string;
  value: number;
  step: number;
  min: number;
  max: number;
}

export type SynthScrubEvent =
  | { kind: "draft"; uri: string; line: number; path: string; value: number }
  | { kind: "cancel"; uri: string; line: number; path: string }
  | { kind: "commit"; uri: string; line: number; path: string; value: number; version: number };

const VALUE_CLASS = "cm-synth-value";
const DRAFT_CLASS = "cm-synth-value-draft";
const PIXELS_PER_STEP = 2;
const DRAG_THRESHOLD = 3;
const REFRESH_DELAY = 250;

const setFields = StateEffect.define<{ fields: ScrubField[]; version: number }>();
const setDraft = StateEffect.define<{ from: number; to: number; text: string } | null>();

class DraftWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: DraftWidget) {
    return other.text === this.text;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = `${VALUE_CLASS} ${DRAFT_CLASS}`;
    span.textContent = this.text;
    return span;
  }

  override ignoreEvent() {
    return false;
  }
}

const valueMark = Decoration.mark({ class: VALUE_CLASS });

interface ScrubState {
  fields: ScrubField[];
  version: number;
  marks: DecorationSet;
  draft: DecorationSet;
}

const scrubField = StateField.define<ScrubState>({
  create: () => ({ fields: [], version: -1, marks: Decoration.none, draft: Decoration.none }),
  update(value, tr) {
    let { fields, version, marks, draft } = value;
    if (tr.docChanged) {
      fields = fields
        .map((field) => ({ ...field, from: tr.changes.mapPos(field.from, 1), to: tr.changes.mapPos(field.to, -1) }))
        .filter((field) => field.from < field.to && tr.state.doc.sliceString(field.from, field.to) === field.text);
      marks = Decoration.set(fields.map((field) => valueMark.range(field.from, field.to)), true);
      draft = Decoration.none;
    }
    for (const effect of tr.effects) {
      if (effect.is(setFields)) {
        fields = effect.value.fields;
        version = effect.value.version;
        marks = Decoration.set(fields.map((field) => valueMark.range(field.from, field.to)), true);
      } else if (effect.is(setDraft)) {
        draft = effect.value
          ? Decoration.set([Decoration.replace({ widget: new DraftWidget(effect.value.text) }).range(effect.value.from, effect.value.to)])
          : Decoration.none;
      }
    }
    return { fields, version, marks, draft };
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.marks),
    EditorView.decorations.from(field, (value) => value.draft),
  ],
});

export function synthFieldAt(view: EditorView, pos: number): ScrubField | undefined {
  const state = view.state.field(scrubField, false);
  if (!state || state.version !== getDocumentVersion(view.state)) return undefined;
  return state.fields.find((field) => field.from <= pos && pos < field.to);
}

export function scrubValue(field: ScrubField, deltaX: number): number {
  const steps = Math.trunc(deltaX / PIXELS_PER_STEP);
  if (steps === 0) return field.value;
  const next = Math.min(field.max, Math.max(field.min, field.value + steps * field.step));
  return Number(formatSynthNumber(next, field.step, field.text));
}

const toScrubFields = (plugin: LSPPlugin, view: EditorView, fields: readonly SynthField[]) =>
  fields.flatMap((field): ScrubField[] => {
    if (field.calculated) return [];
    const from = plugin.fromPosition(field.range.start, view.state.doc);
    const to = plugin.fromPosition(field.range.end, view.state.doc);
    if (from == null || to == null || view.state.doc.sliceString(from, to) !== field.text) return [];
    return [{ from, to, text: field.text, path: field.path, value: field.value, step: field.step, min: field.min, max: field.max }];
  });

const fetcher = ViewPlugin.fromClass(
  class {
    timer?: ReturnType<typeof setTimeout>;
    attempts = 0;

    constructor(readonly view: EditorView) {
      this.schedule(0);
    }

    update(update: ViewUpdate) {
      if (update.docChanged) {
        this.attempts = 0;
        this.schedule(REFRESH_DELAY);
      }
    }

    schedule(delay: number) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.fetch(), delay);
    }

    async fetch() {
      const plugin = LSPPlugin.get(this.view);
      if (!plugin) {
        if (this.attempts++ < 20) this.schedule(REFRESH_DELAY);
        return;
      }
      const version = getDocumentVersion(this.view.state);
      let result: SynthFieldsResult;
      try {
        result = await plugin.client.request<{ textDocument: { uri: string } }, SynthFieldsResult, string>(
          "textDocument/synthFields",
          { textDocument: { uri: plugin.uri } },
        );
      } catch {
        if (this.attempts++ < 3) this.schedule(REFRESH_DELAY * 4);
        return;
      }
      if (LSPPlugin.get(this.view) !== plugin) return;
      if (!result || result.version !== version || getDocumentVersion(this.view.state) !== version) {
        if (getDocumentVersion(this.view.state) === version && this.attempts++ < 8) this.schedule(REFRESH_DELAY);
        return;
      }
      this.view.dispatch({ effects: setFields.of({ fields: toScrubFields(plugin, this.view, result.fields), version }) });
    }

    destroy() {
      clearTimeout(this.timer);
    }
  },
);

function startScrub(
  view: EditorView,
  event: MouseEvent,
  field: ScrubField,
  pos: number,
  report: (event: SynthScrubEvent) => void,
) {
  const plugin = LSPPlugin.get(view);
  const uri = plugin?.uri;
  if (!uri) return false;
  const startX = event.clientX;
  const startY = event.clientY;
  const line = view.state.doc.lineAt(field.from).number - 1;
  view.dispatch({ selection: { anchor: pos }, userEvent: "select.pointer" });
  view.focus();
  const version = getDocumentVersion(view.state);
  const unchanged = () => getDocumentVersion(view.state) === version;
  let mode: "pending" | "scrub" | "select" = "pending";
  let value = field.value;
  let finished = false;
  const owner = view.dom.ownerDocument;
  const win = owner.defaultView ?? window;
  const stop = () => {
    finished = true;
    win.removeEventListener("mousemove", onMove, true);
    win.removeEventListener("mouseup", onUp, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("blur", onCancel);
    win.removeEventListener("pointercancel", onCancel, true);
  };
  const clearDraft = () => {
    if (view.state.field(scrubField).draft.size) view.dispatch({ effects: setDraft.of(null) });
  };
  const cancel = () => {
    if (finished) return;
    stop();
    if (mode === "scrub") {
      clearDraft();
      report({ kind: "cancel", uri, line, path: field.path });
    }
  };
  const onMove = (move: MouseEvent) => {
    const dx = move.clientX - startX;
    const dy = move.clientY - startY;
    if (mode === "pending") {
      if (Math.abs(dx) >= DRAG_THRESHOLD && Math.abs(dx) >= Math.abs(dy)) {
        mode = "scrub";
      } else if (Math.abs(dy) >= DRAG_THRESHOLD) {
        mode = "select";
      } else {
        return;
      }
    }
    move.preventDefault();
    if (mode === "select") {
      const head = view.posAtCoords({ x: move.clientX, y: move.clientY }, false);
      view.dispatch({ selection: { anchor: pos, head }, userEvent: "select.pointer" });
      return;
    }
    const next = scrubValue(field, dx);
    if (next === value && view.state.field(scrubField).draft.size) return;
    value = next;
    if (!unchanged()) {
      cancel();
      return;
    }
    view.dispatch({ effects: setDraft.of({ from: field.from, to: field.to, text: formatSynthNumber(value, field.step, field.text) }) });
    report({ kind: "draft", uri, line, path: field.path, value });
  };
  const onUp = (up: MouseEvent) => {
    if (finished) return;
    stop();
    if (mode !== "scrub") return;
    up.preventDefault();
    clearDraft();
    if (value === field.value || view.state.readOnly || !unchanged()) {
      report({ kind: "cancel", uri, line, path: field.path });
      return;
    }
    view.dispatch({
      changes: { from: field.from, to: field.to, insert: formatSynthNumber(value, field.step, field.text) },
      userEvent: "input.scrub",
      annotations: isolateHistory.of("full"),
    });
    report({ kind: "commit", uri, line, path: field.path, value, version: getDocumentVersion(view.state) });
  };
  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    cancel();
  };
  const onCancel = () => cancel();
  win.addEventListener("mousemove", onMove, true);
  win.addEventListener("mouseup", onUp, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("blur", onCancel);
  win.addEventListener("pointercancel", onCancel, true);
  return true;
}

const scrubTheme = EditorView.baseTheme({
  [`.${VALUE_CLASS}`]: {
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textUnderlineOffset: "3px",
    cursor: "ew-resize",
  },
  [`.${DRAFT_CLASS}`]: {
    backgroundColor: "var(--editor-field-edge, rgb(128 128 128 / 0.25))",
    borderRadius: "2px",
  },
});

export function synthScrubbing(report: (event: SynthScrubEvent) => void): Extension {
  return [
    scrubField,
    fetcher,
    scrubTheme,
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0 || event.detail > 1 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
          return false;
        }
        if (view.state.readOnly) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos == null) return false;
        const field = synthFieldAt(view, pos);
        if (!field) return false;
        if (!startScrub(view, event, field, pos, report)) return false;
        event.preventDefault();
        return true;
      },
    }),
  ];
}
