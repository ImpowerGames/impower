import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import type { FieldSource, FieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ArpeggioSteps } from "./ArpeggioSteps";
import { STEPS_PATH } from "./arpeggioStepOperations";
import { EnvelopePoints } from "./EnvelopePoints";
import { POINTS_PATH } from "./envelopePointOperations";
import { calculatedNote, recordAt, sourceOf, useChange } from "../inspector/fieldSources";
import { sameDefinitionDeclaration, type DefinitionDeclarationIdentity } from "../inspector/DefinitionPreviewController";
import { resetField, setField, valueAt, type DraftValues } from "../inspector/fieldOperations";
import type { SynthCommit, SynthPreviewState } from "./SynthPreviewController";
import { effectChain, moveEffect, REORDERABLE_EFFECTS, switchModulator } from "./synthFieldOperations";
import { synthParameterPlot } from "./synthParameterPlot";
import { HeldPlayButton } from "./HeldPlayButton";
import { repeatInterval } from "./syllableCadence";
import { rollChange, SYNTH_FAMILIES } from "./rollSynth";
import { SynthTracks } from "./SynthTracks";
import { FULL_WINDOW, type TrackWindow } from "./trackView";
import { TryNote } from "./TryNote";
import { WavePlot } from "./WavePlot";

export interface SynthEditor {
  beginGesture(paths: readonly string[]): void;
  draftValues(values: DraftValues, begin?: boolean): void;
  cancelDraft(): void;
  commit(change: SynthCommit): Promise<boolean>;
  restorable(group: string): DraftValues | undefined;
}

interface HeldSynth {
  declaration: DefinitionDeclarationIdentity;
  generation: number;
  window: TrackWindow;
  synth?: Record<string, unknown>;
  fields?: FieldSources;
  audio?: SynthPreviewState["audio"];
}

interface FieldSpec {
  key: string;
  label: string;
  unit?: string;
  scale?: number;
}

interface GroupSpec {
  key: string;
  title: string;
  fields: FieldSpec[];
}

const percent = { unit: "%", scale: 100 };
const percentPerSecond = { unit: "%/s", scale: 100 };
const semitoneRamp = { scale: 160 };

const modulator = (key: string, title: string): GroupSpec => ({
  key,
  title,
  fields: [
    { key: "shape", label: "Shape" },
    { key: "rate", label: "Rate", unit: "Hz" },
    { key: "rate_ramp", label: "Rate ramp", ...percentPerSecond },
    { key: "strength", label: "Strength", ...percent },
    { key: "strength_ramp", label: "Strength ramp", ...percentPerSecond },
  ],
});

const GROUPS: GroupSpec[] = [
  {
    key: "general",
    title: "General",
    fields: [
      { key: "shape", label: "Shape" },
      { key: "volume", label: "Volume", ...percent },
      { key: "phase", label: "Phase" },
    ],
  },
  {
    key: "envelope",
    title: "Envelope",
    fields: [
      { key: "offset", label: "Offset", unit: "s" },
      { key: "attack", label: "Attack", unit: "s" },
      { key: "decay", label: "Decay", unit: "s" },
      { key: "sustain", label: "Sustain", unit: "s" },
      { key: "release", label: "Release", unit: "s" },
      { key: "level", label: "Level", ...percent },
    ],
  },
  {
    key: "pitch",
    title: "Pitch",
    fields: [
      { key: "frequency", label: "Frequency", unit: "Hz" },
      { key: "frequency_ramp", label: "Ramp", unit: "st/s", ...semitoneRamp },
      { key: "frequency_torque", label: "Torque", unit: "st/s²", ...semitoneRamp },
      { key: "frequency_jerk", label: "Jerk", unit: "st/s³", ...semitoneRamp },
    ],
  },
  {
    key: "distortion",
    title: "Distortion",
    fields: [
      { key: "edge", label: "Edge", ...percent },
      { key: "edge_ramp", label: "Edge ramp", ...percentPerSecond },
      { key: "grit", label: "Grit", ...percent },
      { key: "grit_ramp", label: "Grit ramp", ...percentPerSecond },
    ],
  },
  modulator("vibrato", "Vibrato"),
  {
    key: "harmonics",
    title: "Harmonics",
    fields: [
      { key: "count", label: "Count" },
      { key: "count_ramp", label: "Count ramp", unit: "/s" },
      { key: "falloff", label: "Falloff", ...percent },
      { key: "falloff_ramp", label: "Falloff ramp", ...percentPerSecond },
    ],
  },
  {
    key: "fm",
    title: "FM",
    fields: [
      { key: "ratio", label: "Ratio", unit: "×" },
      { key: "ratio_ramp", label: "Ratio ramp", unit: "×/s" },
      { key: "strength", label: "Strength", ...percent },
      { key: "strength_ramp", label: "Strength ramp", ...percentPerSecond },
    ],
  },
  {
    key: "arpeggio",
    title: "Arpeggio",
    fields: [
      { key: "rate", label: "Rate", unit: "n/s" },
      { key: "rate_ramp", label: "Rate ramp", unit: "n/s²" },
      { key: "max_octaves", label: "Max octaves", unit: "oct" },
      { key: "max_notes", label: "Max notes" },
      { key: "glide", label: "Glide", unit: "s" },
      { key: "direction", label: "Direction" },
    ],
  },
  modulator("tremolo", "Tremolo"),
  modulator("ring", "Ring"),
  modulator("wahwah", "Wah-wah"),
  {
    key: "bitcrush",
    title: "Bitcrush",
    fields: [
      { key: "crush", label: "Crush", ...percent },
      { key: "crush_ramp", label: "Crush ramp", ...percentPerSecond },
      { key: "skip", label: "Skip", ...percent },
      { key: "skip_ramp", label: "Skip ramp", ...percentPerSecond },
    ],
  },
  {
    key: "delay",
    title: "Delay",
    fields: [
      { key: "length", label: "Length", unit: "s" },
      { key: "strength", label: "Strength", ...percent },
      { key: "feedback", label: "Feedback", ...percent },
    ],
  },
  {
    key: "reverb",
    title: "Reverb",
    fields: [
      { key: "room_size", label: "Room size", ...percent },
      { key: "mix", label: "Mix", ...percent },
      { key: "damping", label: "Damping", ...percent },
    ],
  },
  {
    key: "highpass",
    title: "High-pass",
    fields: [
      { key: "cutoff", label: "Cutoff", unit: "Hz" },
      { key: "cutoff_ramp", label: "Cutoff ramp", unit: "st/s", ...semitoneRamp },
    ],
  },
  {
    key: "lowpass",
    title: "Low-pass",
    fields: [
      { key: "cutoff", label: "Cutoff", unit: "Hz" },
      { key: "cutoff_ramp", label: "Cutoff ramp", unit: "st/s", ...semitoneRamp },
      { key: "resonance", label: "Resonance", ...percent },
    ],
  },
  {
    key: "bandpass",
    title: "Band-pass",
    fields: [
      { key: "frequency", label: "Frequency", unit: "Hz" },
      { key: "q", label: "Q" },
    ],
  },
];

type Tab = "edit" | "randomize";

const TABS: { key: Tab; label: string }[] = [
  { key: "edit", label: "Edit" },
  { key: "randomize", label: "Randomize" },
];

const schema = schema_synth() as Record<string, unknown>;
const gainRange = [0, 1] as const;
const reorderable = new Set<string>(REORDERABLE_EFFECTS);

const pathOf = (group: string, key: string) => (group === "general" ? key : `${group}.${key}`);

function rangeOf(path: string): [number, number, number] | undefined {
  const entry = valueAt(schema, path);
  return Array.isArray(entry) && entry.length >= 3 && entry.slice(0, 3).every((n) => typeof n === "number")
    ? (entry.slice(0, 3) as [number, number, number])
    : undefined;
}

function choicesOf(path: string): string[] | undefined {
  const entry = valueAt(schema, path);
  return Array.isArray(entry) && entry.every((n) => typeof n === "string") ? (entry as string[]) : undefined;
}

const digitsOf = (value: number) => {
  const text = String(value);
  const exponent = text.match(/e-(\d+)$/);
  if (exponent) return Number(exponent[1]);
  return text.split(".")[1]?.length ?? 0;
};

const clean = (value: number, digits = 12) => +value.toFixed(Math.min(20, digits));

const naturalTitle = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function ResetIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function ChevronIcon({ up }: { up: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={up ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

interface FieldProps {
  path: string;
  label: string;
  group: string;
  spec: FieldSpec;
  base: unknown;
  shown: unknown;
  source?: FieldSource;
  editable: boolean;
  editor: SynthEditor;
}

function NumberField({ path, label, group, spec, base, shown, source, editable, editor }: FieldProps) {
  const range = rangeOf(path)!;
  const [step, min, max] = range;
  const scale = spec.scale ?? 1;
  const displayDigits = digitsOf(clean(step * scale));
  const display = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? clean(value * scale, Math.max(displayDigits, 6)) : "";
  const stored = (value: number) => clean(value / scale, digitsOf(step) + 2);
  const gesture = useRef<{ cancelled: boolean; moved: boolean } | null>(null);
  const id = `synth-field-${path.replace(".", "-")}`;
  const readOnly = !editable || source?.kind === "expression";
  const baseValue = typeof base === "number" ? base : undefined;
  const sliderValue = typeof shown === "number" ? Math.min(max, Math.max(min, shown)) : min;
  const cancel = (input?: HTMLInputElement) => {
    if (gesture.current) gesture.current.cancelled = true;
    editor.cancelDraft();
    if (input) input.value = String(display(baseValue));
  };
  const onSliderInput = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const begin = gesture.current == null;
    gesture.current ??= { cancelled: false, moved: false };
    if (gesture.current.cancelled) return;
    gesture.current.moved = true;
    editor.draftValues({ [path]: stored(Number(input.value)) }, begin);
  };
  const onSliderChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const current = gesture.current;
    gesture.current = null;
    if (current?.cancelled) {
      input.value = String(display(baseValue));
      return;
    }
    const value = stored(Number(input.value));
    if (value === baseValue) {
      editor.cancelDraft();
      return;
    }
    void editor.commit(setField(path, value, step));
  };
  const onNumberChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const typed = Number.parseFloat(input.value);
    if (!Number.isFinite(typed)) {
      input.value = String(display(baseValue));
      return;
    }
    const value = Math.min(max, Math.max(min, +(typed / scale).toPrecision(12)));
    if (value === baseValue) {
      input.value = String(display(baseValue));
      return;
    }
    void editor.commit(setField(path, value));
  };
  const sliderRef = useChange<HTMLInputElement>(onSliderChange);
  const numberRef = useChange<HTMLInputElement>(onNumberChange);
  return (
    <div class="synth-field" data-synth-field={path} data-source={source?.kind ?? "inherited"}>
      <label for={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min * scale}
        max={max * scale}
        step={clean(step * scale)}
        value={display(sliderValue)}
        disabled={readOnly}
        aria-valuetext={`${display(shown)}${spec.unit ? ` ${spec.unit}` : ""}`}
        onInput={onSliderInput}
        ref={sliderRef}
        onKeyDown={(event) => {
          if (event.key === "Escape" && gesture.current) {
            event.preventDefault();
            event.stopPropagation();
            cancel(event.currentTarget);
          }
        }}
        onPointerDown={() => {
          gesture.current = { cancelled: false, moved: false };
          editor.beginGesture([path]);
        }}
        onPointerUp={() => {
          if (gesture.current && !gesture.current.moved && !gesture.current.cancelled) gesture.current = null;
        }}
        onPointerCancel={(event) => cancel(event.currentTarget)}
        onBlur={(event) => {
          if (gesture.current) cancel(event.currentTarget);
          gesture.current = null;
        }}
      />
      <input
        class="synth-number"
        type="number"
        step="any"
        value={display(shown)}
        disabled={readOnly}
        aria-label={`${label}${spec.unit ? ` (${spec.unit})` : ""}`}
        ref={numberRef}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.currentTarget.value = String(display(baseValue));
            event.currentTarget.blur();
          }
        }}
      />
      <span class="synth-unit" aria-hidden="true">{spec.unit ?? ""}</span>
      <button
        type="button"
        class="synth-icon synth-reset"
        aria-label={`Reset ${naturalTitle(group)} ${label}`}
        title={`Reset ${label}`}
        disabled={!editable || !source}
        onClick={() => void editor.commit(resetField(path))}
      >
        <ResetIcon />
      </button>
      {source?.kind === "expression" ? <small class="synth-field-note">{calculatedNote(source)}</small> : null}
    </div>
  );
}

function ChoiceField({ path, label, group, shown, source, editable, editor }: FieldProps) {
  const choices = choicesOf(path) ?? [];
  const id = `synth-field-${path.replace(".", "-")}`;
  const readOnly = !editable || source?.kind === "expression";
  const selectRef = useChange<HTMLSelectElement>((event) => {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value !== shown) void editor.commit(setField(path, value));
  });
  return (
    <div class="synth-field synth-choice" data-synth-field={path} data-source={source?.kind ?? "inherited"}>
      <label for={id}>{label}</label>
      <select
        id={id}
        value={typeof shown === "string" ? shown : ""}
        disabled={readOnly}
        ref={selectRef}
      >
        {choices.map((choice) => <option key={choice} value={choice}>{naturalTitle(choice)}</option>)}
      </select>
      <span class="synth-unit" aria-hidden="true" />
      <button
        type="button"
        class="synth-icon synth-reset"
        aria-label={`Reset ${naturalTitle(group)} ${label}`}
        title={`Reset ${label}`}
        disabled={!editable || !source}
        onClick={() => void editor.commit(resetField(path))}
      >
        <ResetIcon />
      </button>
      {source?.kind === "expression" ? <small class="synth-field-note">{calculatedNote(source)}</small> : null}
    </div>
  );
}

function GroupPlot({ group, synth, audio }: { group: string; synth: Synth; audio?: SynthPreviewState["audio"] }) {
  if (group === "envelope") {
    return audio ? <WavePlot values={audio.envelope} min={gainRange[0]} max={gainRange[1]} label="Envelope over time" /> : null;
  }
  if (group === "pitch") {
    return audio ? <WavePlot values={audio.pitch} min={0} max={1.1 * Math.max(1, ...audio.pitch)} label="Pitch over time" /> : null;
  }
  const plot = synthParameterPlot(synth, group, audio?.sampleRate);
  return plot ? <WavePlot {...plot} /> : null;
}

function useRevealRecord(
  fieldsRef: RefObject<HTMLDivElement>,
  list: string,
  active: number | undefined,
  open: boolean,
  setOpen: (open: boolean) => void,
  identity: readonly [string, string, boolean],
) {
  const revealed = useRef<string>();
  useEffect(() => {
    const container = fieldsRef.current;
    if (active == null) revealed.current = undefined;
    if (active == null || !container) return;
    const key = JSON.stringify([identity[0], identity[1], active]);
    if (revealed.current === key) return;
    if (!open) {
      setOpen(true);
      return;
    }
    const row = container.querySelector(`[data-records="${list}"] [data-record-row="${active}"]`);
    if (!row) return;
    revealed.current = key;
    const view = container.getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    if (top < view.top) container.scrollTop -= view.top - top + 6;
    else if (bottom > view.bottom) container.scrollTop += bottom - view.bottom + 6;
  }, [active, open, ...identity]);
}

export function SynthInspector({
  state,
  editor,
  onPlay,
  onBack,
  onTryNote,
  onPrepareNote,
}: {
  state: SynthPreviewState;
  editor?: SynthEditor;
  onPlay: () => void;
  onBack: () => void;
  onTryNote?: (frequency: number) => void;
  onPrepareNote?: (frequency: number) => void;
}) {
  const fieldsRef = useRef<HTMLDivElement>(null);
  const held = useRef<HeldSynth>({ declaration: state.target, generation: 0, window: FULL_WINDOW });
  const followed = useRef<{ line?: number; property?: string }>();
  const [pointsOpen, setPointsOpen] = useState(true);
  const [stepsOpen, setStepsOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("edit");
  const [, setWindow] = useState<TrackWindow>(FULL_WINDOW);
  const { target, draft } = state;
  const fresh = draft?.stale ? undefined : draft?.audio ?? state.audio;
  if (sameDefinitionDeclaration(held.current.declaration, target)) {
    held.current = { ...held.current, declaration: target };
  } else {
    held.current = { declaration: target, generation: held.current.generation + 1, window: FULL_WINDOW };
    followed.current = undefined;
  }
  if (target.synth) held.current = { ...held.current, synth: target.synth, fields: target.fields };
  if (fresh) held.current.audio = fresh;
  const pending = !target.synth;
  const audio = fresh ?? held.current.audio;
  const base = target.synth ?? held.current.synth;
  const shown = (draft?.synth ?? base) as Record<string, unknown> | undefined;
  const fields = pending ? held.current.fields : target.fields;
  const editable = editor != null && !pending && fields != null && !target.diagnostic;
  const status = state.message ?? (audio ? undefined : base ? "Rendering waveform…" : "Waiting for synth definition…");
  const noEditor: SynthEditor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit: async () => false, restorable: () => undefined };
  const edit = editor ?? noEditor;
  useEffect(() => {
    if (!fieldsRef.current || base == null) return;
    const property = target.property;
    const previous = followed.current;
    followed.current = { line: state.line, property };
    if (!property || (previous && (state.edited || previous.line === state.line || previous.property === property))) return;
    const section = GROUPS[0]!.fields.some(({ key }) => key === property) ? "general" : property;
    const group = Array.from(fieldsRef.current.querySelectorAll<HTMLElement>("[data-synth-group]"))
      .find((element) => element.dataset["synthGroup"] === section);
    if (group) fieldsRef.current.scrollTop = group.offsetTop;
  }, [target.uri, target.name, target.property, state.line, state.edited, base != null]);
  const activePoint = recordAt(fields, POINTS_PATH, state.line, state.character);
  const activeStep = recordAt(fields, STEPS_PATH, state.line, state.character);
  const identity = [target.uri, target.name, base != null] as const;
  useRevealRecord(fieldsRef, "synth-envelope-points", activePoint, pointsOpen, setPointsOpen, identity);
  useRevealRecord(fieldsRef, "synth-arpeggio-steps", activeStep, stepsOpen, setStepsOpen, identity);
  const chain = shown ? effectChain(shown) : [...REORDERABLE_EFFECTS];
  const ordered = [
    ...GROUPS.filter(({ key }) => !reorderable.has(key) && GROUPS.findIndex((g) => g.key === key) < GROUPS.findIndex((g) => g.key === "tremolo")),
    ...chain.map((key) => GROUPS.find((group) => group.key === key)!),
    ...GROUPS.filter(({ key }) => !reorderable.has(key) && GROUPS.findIndex((g) => g.key === key) > GROUPS.findIndex((g) => g.key === "tremolo")),
  ];
  const anyLocal = fields != null && Object.keys(fields).length > 0;
  const generation = held.current.generation;
  const cadence = target.cadence;
  const playDisabled = !fresh || state.muted;
  const frequencySource = sourceOf(fields, "pitch.frequency");
  const baseFrequency = valueAt(shown, "pitch.frequency");
  const baseEditable = editable && frequencySource?.kind !== "expression";
  return (
    <section class="synth-inspector" aria-label={`Synth inspector for ${target.name}`}>
      <header class="synth-inspector-header">
        <strong>{target.name}</strong>
        <div class="synth-inspector-tabs" role="tablist" aria-label="Synth inspector views">
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`synth-tab-${key}`}
              class="synth-inspector-tab"
              aria-selected={tab === key}
              aria-controls={`synth-panel-${key}`}
              tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
                event.preventDefault();
                const index = TABS.findIndex((entry) => entry.key === key);
                const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1
                  : (index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
                setTab(TABS[next]!.key);
                const tablist = event.currentTarget.parentElement;
                tablist?.querySelector<HTMLButtonElement>(`#synth-tab-${TABS[next]!.key}`)?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <HeldPlayButton
          disabled={playDisabled}
          interval={() => repeatInterval(shown, cadence)}
          onPlay={onPlay}
          resetKey={generation}
        />
        {state.explicit ? <button type="button" onClick={onBack}>Back to Game Preview</button> : null}
      </header>
      <SynthTracks
        key={generation}
        audio={audio}
        window={held.current.window}
        onWindow={(window) => {
          held.current.window = window;
          setWindow(window);
        }}
        stale={!fresh}
        status={status}
      />
      {tab === "randomize" ? (
        <div
          class="synth-inspector-fields synth-randomize"
          id="synth-panel-randomize"
          role="tabpanel"
          aria-labelledby="synth-tab-randomize"
          data-stale={pending ? "" : undefined}
        >
          <p id="synth-randomize-help" class="synth-randomize-help">
            Each press writes a new variation of that family into the script. Undo returns to the previous sound.
          </p>
          <div class="synth-families" role="group" aria-label="Roll a preset family" aria-describedby="synth-randomize-help">
            {SYNTH_FAMILIES.map((family) => (
              <button
                key={family.key}
                type="button"
                class="synth-family"
                data-synth-family={family.key}
                aria-disabled={editable ? undefined : "true"}
                onClick={() => {
                  if (!editable) return;
                  void edit.commit((view) => rollChange(family, view));
                }}
              >
                {family.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div
        class="synth-inspector-fields"
        ref={fieldsRef}
        id="synth-panel-edit"
        role="tabpanel"
        aria-labelledby="synth-tab-edit"
        hidden={tab !== "edit"}
        data-stale={pending ? "" : undefined}
      >
        {base && shown ? <>
          {ordered.map(({ key, title, fields: specs }) => {
            const general = key === "general";
            const switchable = !general && key !== "envelope" && key !== "pitch";
            const on = !switchable || valueAt(shown, `${key}.on`) === true;
            const groupSource = general ? undefined : fields?.[key];
            const onSource = switchable ? fields?.[`${key}.on`] : undefined;
            const groupLocal = general ? specs.some(({ key: field }) => fields?.[field]) : groupSource != null;
            const position = chain.indexOf(key);
            const move = (direction: -1 | 1) => {
              if (!moveEffect(shown, key, direction)?.operations.length) return;
              void edit.commit((view) => {
                const change = moveEffect(view.synth, key, direction);
                return change?.operations.length ? change : undefined;
              });
            };
            const toggle = () => void edit.commit((view) => {
              const next = valueAt(view.synth, `${key}.on`) !== true;
              return switchModulator(key, next, view.target.inherited, view.target.fields, next ? edit.restorable(key) : undefined);
            });
            const resetGroup = () => {
              if (!general) {
                void edit.commit(resetField(key));
                return;
              }
              void edit.commit((view) => {
                const local = specs.filter(({ key: field }) => view.target.fields?.[field]).map(({ key: field }) => field);
                return {
                  label: "Reset General",
                  operations: local.map((field) => ({ kind: "reset", path: [field] })),
                  values: Object.fromEntries(local.map((field) => [field, undefined])),
                };
              });
            };
            return (
              <section class="synth-group" key={key} data-synth-group={key} data-on={on ? "" : undefined}>
                <header class="synth-group-header">
                  {switchable ? (
                    <button
                      type="button"
                      role="switch"
                      class="synth-switch"
                      aria-checked={on}
                      aria-label={title}
                      disabled={!editable || groupSource?.kind === "expression" || onSource?.kind === "expression"}
                      onClick={toggle}
                    >
                      <span class="synth-switch-thumb" />
                    </button>
                  ) : null}
                  <h3>{title}</h3>
                  {reorderable.has(key) ? <>
                    <button
                      type="button"
                      class="synth-icon"
                      aria-label={`Move ${title} earlier in the effect chain`}
                      title="Earlier in the effect chain"
                      disabled={!editable || position <= 0}
                      onClick={() => move(-1)}
                    >
                      <ChevronIcon up />
                    </button>
                    <button
                      type="button"
                      class="synth-icon"
                      aria-label={`Move ${title} later in the effect chain`}
                      title="Later in the effect chain"
                      disabled={!editable || position < 0 || position >= chain.length - 1}
                      onClick={() => move(1)}
                    >
                      <ChevronIcon up={false} />
                    </button>
                  </> : null}
                  <button
                    type="button"
                    class="synth-icon synth-reset"
                    aria-label={`Reset ${title} to defaults`}
                    title={`Reset ${title}`}
                    disabled={!editable || !groupLocal}
                    onClick={resetGroup}
                  >
                    <ResetIcon />
                  </button>
                </header>
                {onSource?.kind === "expression" ? <small class="synth-field-note">{calculatedNote(onSource)}</small> : null}
                {on ? (
                  <div class="synth-group-body">
                    <div class="synth-fields">
                      {specs.map((spec) => {
                        const path = pathOf(key, spec.key);
                        const props: FieldProps = {
                          path,
                          label: spec.label,
                          group: title,
                          spec,
                          base: valueAt(base, path),
                          shown: valueAt(shown, path),
                          source: sourceOf(fields, path),
                          editable,
                          editor: edit,
                        };
                        return choicesOf(path)
                          ? <ChoiceField key={path} {...props} />
                          : rangeOf(path) ? <NumberField key={path} {...props} /> : null;
                      })}
                    </div>
                    {general ? null : <GroupPlot group={key} synth={shown as unknown as Synth} audio={audio} />}
                  </div>
                ) : null}
                {key === "pitch" ? (
                  <TryNote
                    key={generation}
                    frequency={typeof baseFrequency === "number" ? baseFrequency : undefined}
                    disabled={state.muted || !onTryNote || !base}
                    baseUnavailable={frequencySource?.kind === "expression" ? calculatedNote(frequencySource) : "The synth cannot be edited right now."}
                    onTry={(frequency) => onTryNote?.(frequency)}
                    onPrepare={(frequency) => onPrepareNote?.(frequency)}
                    onUseBase={baseEditable ? (frequency) => void edit.commit(setField("pitch.frequency", frequency)) : undefined}
                  />
                ) : null}
                {key === "arpeggio" && on ? (
                  <ArpeggioSteps
                    shown={shown}
                    fields={fields}
                    editable={editable}
                    editor={edit}
                    active={activeStep}
                    open={stepsOpen}
                    onToggle={() => setStepsOpen((open) => !open)}
                  />
                ) : null}
                {key === "envelope" ? (
                  <EnvelopePoints
                    shown={shown}
                    fields={fields}
                    editable={editable}
                    editor={edit}
                    active={activePoint}
                    open={pointsOpen}
                    onToggle={() => setPointsOpen((open) => !open)}
                  />
                ) : null}
              </section>
            );
          })}
          <footer class="synth-inspector-footer">
            <button
              type="button"
              class="synth-reset-all"
              disabled={!editable || !anyLocal}
              onClick={() => void edit.commit(resetField("", "Reset synth"))}
            >
              <ResetIcon />
              Reset synth to defaults
            </button>
          </footer>
        </> : null}
      </div>
    </section>
  );
}
