import { useEffect, useRef, useState } from "preact/hooks";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";
import { isBlackKey, midiOf, noteName } from "./pitchNotes";
import { capturePointer } from "./pointerCapture";
import {
  canPanEarlier,
  canPanLater,
  canZoomIn,
  canZoomOut,
  columnExtrema,
  panWindow,
  zoomOf,
  zoomWindow,
  type TrackWindow,
} from "./trackView";

type Track = "wave" | "volume" | "pitch";

interface PitchRange {
  low: number;
  high: number;
}

const ZOOM_STEP = 2;
const PAN_STEP = 0.5;
const LINE_PIXELS = 16;

const spread = ([a, b]: { x: number; y: number }[]) => Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));

export function pitchRangeOf(pitch: ArrayLike<number>): PitchRange | undefined {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < pitch.length; i++) {
    const value = pitch[i] ?? 0;
    if (!(value > 0)) continue;
    const midi = midiOf(value);
    if (midi < low) low = midi;
    if (midi > high) high = midi;
  }
  if (!Number.isFinite(low)) return undefined;
  const center = (low + high) / 2;
  const half = Math.max(6, (high - low) / 2 + 2);
  return { low: Math.floor(center - half), high: Math.ceil(center + half) };
}

function drawTrack(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, track: Track, audio: RenderSynthResult, window: TrackWindow, range?: PitchRange) {
  const scale = globalThis.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(canvas.clientWidth * scale));
  const height = Math.max(1, Math.round(canvas.clientHeight * scale));
  canvas.width = width;
  canvas.height = height;
  const color = getComputedStyle(canvas).color;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = Math.max(1, scale);
  const values = track === "wave" ? audio.samples : track === "volume" ? audio.envelope : audio.pitch;
  const [min, max] = track === "wave" ? [-1, 1] : track === "volume" ? [0, 1] : [range?.low ?? 0, range?.high ?? 1];
  const y = (value: number) => (1 - (value - min) / (max - min)) * (height - 2) + 1;
  if (track === "wave") {
    context.globalAlpha = 0.25;
    context.beginPath();
    context.moveTo(0, y(0));
    context.lineTo(width, y(0));
    context.stroke();
  }
  if (track === "pitch" && range) {
    for (let midi = range.low; midi < range.high; midi++) {
      const top = y(midi + 1);
      const bottom = y(midi);
      if (isBlackKey(midi)) {
        context.globalAlpha = 0.08;
        context.fillRect(0, top, width, bottom - top);
      }
      if (((midi % 12) + 12) % 12 === 0) {
        context.globalAlpha = 0.3;
        context.fillRect(0, Math.round(bottom) - scale / 2, width, scale);
      }
    }
  }
  context.globalAlpha = 1;
  if (values.length === 0) return;
  const read = track === "pitch" ? (value: number) => (value > 0 ? midiOf(value) + 0.5 : NaN) : (value: number) => value;
  const { low, high } = columnExtrema(values, window, width, track === "pitch");
  context.beginPath();
  let drawing = false;
  for (let x = 0; x < width; x++) {
    const a = read(low[x]!);
    const b = read(high[x]!);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      drawing = false;
      continue;
    }
    const top = y(Math.max(a, b));
    const bottom = y(Math.min(a, b));
    if (bottom - top > scale) {
      context.moveTo(x + 0.5, bottom);
      context.lineTo(x + 0.5, top);
      drawing = false;
    } else if (drawing) {
      context.lineTo(x + 0.5, (top + bottom) / 2);
    } else {
      context.moveTo(x + 0.5, (top + bottom) / 2);
      drawing = true;
    }
  }
  context.stroke();
}

function TrackCanvas({ track, audio, window, range, label }: {
  track: Track;
  audio?: RenderSynthResult;
  window: TrackWindow;
  range?: PitchRange;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !audio) return;
    const draw = () => drawTrack(canvas, context, track, audio, window, range);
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
  }, [audio, track, window.start, window.end, range?.low, range?.high]);
  return <canvas ref={ref} data-track={track} role="img" aria-label={label} />;
}

const milliseconds = (seconds: number) => {
  const ms = seconds * 1000;
  return `${ms >= 100 ? Math.round(ms) : +ms.toFixed(1)} ms`;
};

export function SynthTracks({
  audio,
  window,
  onWindow,
  stale,
  status,
}: {
  audio?: RenderSynthResult;
  window: TrackWindow;
  onWindow: (window: TrackWindow) => void;
  stale: boolean;
  status?: string;
}) {
  const plotsRef = useRef<HTMLDivElement>(null);
  const [panning, setPanning] = useState(false);
  const [scales, setScales] = useState(false);
  const latest = useRef({ window, onWindow });
  latest.current = { window, onWindow };
  const change = (next: (current: TrackWindow) => TrackWindow) => {
    const value = next(latest.current.window);
    latest.current.window = value;
    latest.current.onWindow(value);
  };
  const gesture = useRef<{
    pointers: Map<number, { x: number; y: number }>;
    origin: TrackWindow;
    anchorX?: number;
    distance?: number;
    anchor?: number;
  }>({ pointers: new Map(), origin: window });
  const zoomed = zoomOf(window) > 1 + 1e-9;
  const range = audio ? pitchRangeOf(audio.pitch) : undefined;
  const duration = audio ? audio.samples.length / audio.sampleRate : 0;

  const plotBox = () => {
    const plot = plotsRef.current?.querySelector(".synth-track-plot")?.getBoundingClientRect();
    return { left: plot?.left ?? 0, width: Math.max(1, plot?.width ?? 1) };
  };

  useEffect(() => {
    const plots = plotsRef.current;
    if (!plots) return;
    const onWheel = (event: WheelEvent) => {
      if (!audio || event.deltaY === 0) return;
      event.preventDefault();
      const { left, width } = plotBox();
      const anchor = Math.min(1, Math.max(0, (event.clientX - left) / width));
      const pixels = event.deltaY * (event.deltaMode === 1 ? LINE_PIXELS : event.deltaMode === 2 ? width : 1);
      change((current) => zoomWindow(current, 2 ** (-pixels / 240), anchor));
    };
    plots.addEventListener("wheel", onWheel, { passive: false });
    return () => plots.removeEventListener("wheel", onWheel);
  }, [audio != null]);

  const restart = () => {
    const state = gesture.current;
    state.origin = latest.current.window;
    const points = Array.from(state.pointers.values());
    state.anchorX = points.reduce((sum, { x }) => sum + x, 0) / Math.max(1, points.length);
    state.distance = points.length >= 2 ? spread(points) : undefined;
    const { left, width } = plotBox();
    state.anchor = Math.min(1, Math.max(0, (state.anchorX - left) / width));
  };
  const end = (event: PointerEvent) => {
    const state = gesture.current;
    if (!state.pointers.delete(event.pointerId)) return;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId);
    if (state.pointers.size === 0) setPanning(false);
    else restart();
  };

  return (
    <figure
      class="synth-wave synth-tracks"
      role="group"
      aria-label="Synth over time"
      data-stale={stale ? "" : undefined}
      data-zoomed={zoomed ? "" : undefined}
      data-panning={panning ? "" : undefined}
      data-scales={scales ? "" : undefined}
    >
      <div
        class="synth-track-plots"
        ref={plotsRef}
        onPointerDown={(event) => {
          const state = gesture.current;
          if (!audio || state.pointers.size >= 2) return;
          if (event.pointerType === "mouse" && event.button !== 0) return;
          if (state.pointers.size === 0 && !event.isPrimary) return;
          if (!(event.target as Element).closest?.(".synth-track-plot")) return;
          if (!zoomed && event.pointerType !== "touch") return;
          state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          restart();
          if (zoomed) setPanning(true);
          capturePointer(event.currentTarget, event.pointerId);
        }}
        onPointerMove={(event) => {
          const state = gesture.current;
          if (!state.pointers.has(event.pointerId)) return;
          state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const points = Array.from(state.pointers.values());
          const center = points.reduce((sum, { x }) => sum + x, 0) / points.length;
          const shift = -(center - (state.anchorX ?? center)) / plotBox().width;
          if (points.length >= 2 && state.distance) {
            const distance = spread(points);
            const pinched = zoomWindow(state.origin, distance / state.distance, state.anchor ?? 0.5);
            change(() => panWindow(pinched, shift));
            if (zoomOf(pinched) > 1 + 1e-9) setPanning(true);
            return;
          }
          if (zoomOf(state.origin) <= 1 + 1e-9) return;
          change(() => panWindow(state.origin, shift));
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <TrackRow track="wave" title="Wave" scale="−1 to 1" label="Sound waveform" audio={audio} window={window} />
        <TrackRow track="volume" title="Volume" scale="0 to 100%" label="Effective volume" audio={audio} window={window} />
        <TrackRow
          track="pitch"
          title="Pitch"
          scale={range ? `${noteName(range.low)} to ${noteName(range.high)}` : ""}
          label="Pitch on a piano roll"
          audio={audio}
          window={window}
          range={range}
        />
        <p class="synth-status" role="status" tabIndex={status ? 0 : undefined}>{status ?? ""}</p>
      </div>
      <div class="synth-time-axis">
        <button type="button" class="synth-scales" aria-pressed={scales} title="Show the scale of each graph" onClick={() => setScales((shown) => !shown)}>Scales</button>
        <span class="synth-time-start">{audio ? milliseconds(window.start * duration) : ""}</span>
        <div class="synth-track-view" role="group" aria-label="Zoom and pan all three graphs">
          <button type="button" class="synth-icon" aria-label="Pan earlier" title="Pan earlier" disabled={!audio || !canPanEarlier(window)} onClick={() => change((current) => panWindow(current, -PAN_STEP))}>‹</button>
          <button type="button" class="synth-icon" aria-label="Zoom out" title="Zoom out" disabled={!audio || !canZoomOut(window)} onClick={() => change((current) => zoomWindow(current, 1 / ZOOM_STEP))}>−</button>
          <output aria-label="Zoom level">{`${+zoomOf(window).toFixed(1)}×`}</output>
          <button type="button" class="synth-icon" aria-label="Zoom in" title="Zoom in" disabled={!audio || !canZoomIn(window)} onClick={() => change((current) => zoomWindow(current, ZOOM_STEP))}>+</button>
          <button type="button" class="synth-icon" aria-label="Pan later" title="Pan later" disabled={!audio || !canPanLater(window)} onClick={() => change((current) => panWindow(current, PAN_STEP))}>›</button>
        </div>
        <span class="synth-time-end">{audio ? milliseconds(window.end * duration) : ""}</span>
      </div>
    </figure>
  );
}

function TrackRow({ track, title, scale, label, audio, window, range }: {
  track: Track;
  title: string;
  scale: string;
  label: string;
  audio?: RenderSynthResult;
  window: TrackWindow;
  range?: PitchRange;
}) {
  return (
    <div class="synth-track" data-track-row={track}>
      <span class="synth-track-label" title={scale ? `${title}: ${scale}` : title}>
        <span>{title}</span>
        <small>{scale}</small>
      </span>
      <div class="synth-track-plot">
        {audio ? <TrackCanvas track={track} audio={audio} window={window} range={range} label={label} /> : null}
      </div>
    </div>
  );
}
