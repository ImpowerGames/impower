import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { schema_synth } from "@impower/spark-engine/src/game/modules/audio/constructors/schema_synth";
import { useEffect, useRef } from "preact/hooks";
import type { SynthPreviewState } from "./SynthPreviewController";
import { synthParameterPlot } from "./synthParameterPlot";

const SECTIONS = {
  envelope: "Envelope",
  pitch: "Pitch",
  harmonics: "Harmonics",
  fm: "FM",
  arpeggio: "Arpeggio",
  vibrato: "Vibrato",
  tremolo: "Tremolo",
  ring: "Ring",
  wahwah: "Wah-wah",
  distortion: "Distortion",
  bitcrush: "Bitcrush",
  delay: "Delay",
  reverb: "Reverb",
  lowpass: "Low-pass",
  bandpass: "Band-pass",
  highpass: "High-pass",
} as const;

const schema = schema_synth() as Record<string, unknown>;
const waveformRange = [-1, 1] as const;
const gainRange = [0, 1] as const;
const generalFields = ["shape", "volume", "phase"];

function WavePlot({
  values,
  min,
  max,
  label,
  local = false,
}: {
  values: ArrayLike<number>;
  min: number;
  max: number;
  label: string;
  local?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const draw = () => {
      const scale = window.devicePixelRatio;
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      canvas.width = width;
      canvas.height = height;
      const y = (value: number) => (1 - (value - min) / (max - min)) * (height - 2) + 1;
      context.strokeStyle = getComputedStyle(canvas).color;
      context.lineWidth = Math.max(1, scale);
      if (min < 0 && max > 0) {
        context.globalAlpha = 0.25;
        context.beginPath();
        context.moveTo(0, y(0));
        context.lineTo(width, y(0));
        context.stroke();
        context.globalAlpha = 1;
      }
      if (values.length === 0) return;
      context.beginPath();
      if (values.length <= width) {
        for (let i = 0; i < values.length; i++) {
          context.lineTo(i * width / Math.max(1, values.length - 1), y(values[i] ?? 0));
        }
      } else {
        for (let x = 0; x < width; x++) {
          const start = Math.floor(x * values.length / width);
          const end = Math.floor((x + 1) * values.length / width);
          let low = values[start] ?? 0;
          let high = low;
          for (let i = start + 1; i < end; i++) {
            const value = values[i] ?? 0;
            low = Math.min(low, value);
            high = Math.max(high, value);
          }
          context.moveTo(x + 0.5, y(low));
          context.lineTo(x + 0.5, y(high) - 1);
        }
      }
      context.stroke();
    };
    const size = new ResizeObserver(draw);
    size.observe(canvas);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true });
    theme.observe(document.body, { attributes: true });
    const forcedColors = matchMedia("(forced-colors: active)");
    forcedColors.addEventListener("change", draw);
    draw();
    return () => {
      size.disconnect();
      theme.disconnect();
      forcedColors.removeEventListener("change", draw);
    };
  }, [values, min, max]);
  return <canvas ref={ref} class={local ? "synth-plot-local" : ""} role="img" aria-label={label} />;
}

const naturalLabel = (key: string) =>
  key[0]?.toUpperCase() + key.slice(1).replaceAll("_", " ");

const milliseconds = new Set(["offset", "attack", "decay", "sustain", "release", "length", "glide"]);

function valueText(key: string, value: unknown): string {
  if (typeof value === "number") {
    if (milliseconds.has(key)) return `${+(value * 1000).toFixed(3)} ms`;
    if (key === "frequency" || key === "cutoff" || key === "rate") return `${+value.toFixed(3)} Hz`;
    if (key === "level" || key === "volume") return `${+(value * 100).toFixed(2)}%`;
    return String(+value.toFixed(4));
  }
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return `${value.length}`;
  return "—";
}

function Fields({ keys, values }: { keys: string[]; values: Record<string, unknown> }) {
  return <dl class="synth-fields">
    {keys.map((key) => <div key={key}>
      <dt>{naturalLabel(key)}</dt>
      <dd>{valueText(key, values[key])}</dd>
    </div>)}
  </dl>;
}

export function SynthInspector({
  state,
  onPlay,
  onBack,
}: {
  state: SynthPreviewState;
  onPlay: () => void;
  onBack: () => void;
}) {
  const fields = useRef<HTMLDivElement>(null);
  const { target, audio } = state;
  const synth = target.synth as unknown as Synth | undefined;
  useEffect(() => {
    if (!target.property || !fields.current) return;
    const section = generalFields.includes(target.property) ? "general" : target.property;
    const group = Array.from(fields.current.querySelectorAll<HTMLElement>("[data-synth-group]"))
      .find((element) => element.dataset["synthGroup"] === section);
    if (group) fields.current.scrollTop = group.offsetTop;
  }, [target.uri, target.name, target.property, synth != null]);
  return (
    <section class="synth-inspector" aria-label={`Synth inspector for ${target.name}`}>
      <header class="synth-inspector-header">
        <strong>{target.name}</strong>
        <span class="synth-inspector-tab" aria-current="true">Edit</span>
        <button type="button" disabled>Randomize</button>
        <button type="button" onClick={onPlay} disabled={!audio || state.muted}>Play</button>
        {state.explicit ? <button type="button" onClick={onBack}>Back to Game Preview</button> : null}
      </header>
      <figure class="synth-wave">
        <figcaption>Wave</figcaption>
        {audio ? (
          <>
            <WavePlot values={audio.samples} min={waveformRange[0]} max={waveformRange[1]} label="Waveform" />
            <div class="synth-time-axis">
              <span>0 ms</span>
              <span>{Math.round(1000 * audio.samples.length / audio.sampleRate)} ms</span>
            </div>
          </>
        ) : <p role="status">{state.message ?? (synth ? "Rendering waveform…" : "Waiting for synth definition…")}</p>}
      </figure>
      {audio && state.message ? <p class="synth-status" role="status">{state.message}</p> : null}
      <div class="synth-inspector-fields" ref={fields}>
        {synth ? <>
          <section class="synth-group" data-synth-group="general">
            <h3>General</h3>
            <Fields keys={generalFields} values={target.synth!} />
          </section>
          {Object.entries(SECTIONS).map(([key, title]) => {
            const values = target.synth?.[key] as Record<string, unknown> | undefined;
            const modulation = key !== "envelope" && key !== "pitch";
            const plot = key === "envelope" && audio ? {
              values: audio.envelope, min: gainRange[0], max: gainRange[1], label: "Envelope over time",
            } : key === "pitch" && audio ? {
              values: audio.pitch, min: 0, max: 1.1 * Math.max(1, ...audio.pitch), label: "Pitch over time",
            } : values?.["on"] ? synthParameterPlot(synth, key, audio?.sampleRate) : undefined;
            return (
              <section class="synth-group" key={key} data-synth-group={key}>
                <h3>{title}{modulation ? <small>{values?.["on"] ? "On" : "Off"}</small> : null}</h3>
                {!modulation || values?.["on"] ? <div class="synth-group-body">
                  <Fields keys={Object.keys(schema[key] as object)} values={values ?? {}} />
                  {plot ? <WavePlot local {...plot} /> : null}
                </div> : null}
              </section>
            );
          })}
        </> : null}
      </div>
    </section>
  );
}
