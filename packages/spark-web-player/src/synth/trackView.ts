export interface TrackWindow {
  start: number;
  end: number;
}

export const FULL_WINDOW: TrackWindow = { start: 0, end: 1 };

export const MAX_ZOOM = 64;

export const zoomOf = ({ start, end }: TrackWindow) => 1 / (end - start);

const clampWindow = (start: number, span: number): TrackWindow => {
  const clamped = Math.min(1, Math.max(1 / MAX_ZOOM, span));
  const from = Math.min(1 - clamped, Math.max(0, start));
  return { start: from, end: from + clamped };
};

export function zoomWindow(window: TrackWindow, factor: number, anchor = 0.5): TrackWindow {
  const span = window.end - window.start;
  const next = Math.min(1, Math.max(1 / MAX_ZOOM, span / factor));
  if (next >= 1) return FULL_WINDOW;
  const at = window.start + anchor * span;
  return clampWindow(at - anchor * next, next);
}

export function panWindow(window: TrackWindow, delta: number): TrackWindow {
  const span = window.end - window.start;
  return clampWindow(window.start + delta * span, span);
}

export const canZoomIn = (window: TrackWindow) => zoomOf(window) < MAX_ZOOM - 1e-9;
export const canZoomOut = (window: TrackWindow) => window.end - window.start < 1;
export const canPanEarlier = (window: TrackWindow) => window.start > 0;
export const canPanLater = (window: TrackWindow) => window.end < 1;

export const sampleAt = (values: ArrayLike<number>, position: number) => {
  if (values.length === 0) return 0;
  const at = Math.min(values.length - 1, Math.max(0, position * (values.length - 1)));
  const low = Math.floor(at);
  const high = Math.min(values.length - 1, low + 1);
  const a = values[low] ?? 0;
  const b = values[high] ?? 0;
  return a + (b - a) * (at - low);
};

export function columnExtrema(values: ArrayLike<number>, window: TrackWindow, columns: number, positiveOnly = false) {
  const low = new Float32Array(columns);
  const high = new Float32Array(columns);
  const last = values.length - 1;
  const counts = (value: number) => !positiveOnly || value > 0;
  for (let x = 0; x < columns; x++) {
    const from = window.start + (window.end - window.start) * x / columns;
    const to = window.start + (window.end - window.start) * (x + 1) / columns;
    const first = Math.ceil(from * last);
    const final = Math.floor(to * last);
    let min = Infinity;
    let max = -Infinity;
    const include = (value: number) => {
      if (!counts(value)) return;
      if (value < min) min = value;
      if (value > max) max = value;
    };
    for (const edge of [from, to]) {
      const at = Math.min(last, Math.max(0, edge * last));
      if (counts(values[Math.floor(at)] ?? 0) && counts(values[Math.ceil(at)] ?? 0)) include(sampleAt(values, edge));
    }
    for (let i = Math.max(0, first); i <= Math.min(last, final); i++) include(values[i] ?? 0);
    low[x] = Number.isFinite(min) ? min : NaN;
    high[x] = Number.isFinite(max) ? max : NaN;
  }
  return { low, high };
}
