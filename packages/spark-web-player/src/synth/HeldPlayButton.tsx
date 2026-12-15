import { useEffect, useRef } from "preact/hooks";
import { capturePointer } from "./pointerCapture";

export const HOLD_THRESHOLD = 300;

export function HeldPlayButton({
  disabled,
  interval,
  onPlay,
  resetKey,
}: {
  disabled: boolean;
  interval: () => number;
  onPlay: () => void;
  resetKey: unknown;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const latest = useRef({ disabled, interval, onPlay });
  latest.current = { disabled, interval, onPlay };
  const held = useRef<{ pointer?: number; key?: string; timer?: ReturnType<typeof setTimeout>; due: number } | null>(null);

  const stop = () => {
    const current = held.current;
    if (!current) return;
    held.current = null;
    clearTimeout(current.timer);
    const button = ref.current;
    if (button) {
      delete button.dataset["held"];
      if (current.pointer != null && button.hasPointerCapture?.(current.pointer)) button.releasePointerCapture(current.pointer);
    }
  };

  const visible = () => {
    const button = ref.current;
    return button != null && button.isConnected && !document.hidden && button.getClientRects().length > 0;
  };

  const tick = () => {
    const current = held.current;
    if (!current) return;
    if (latest.current.disabled || !visible()) {
      stop();
      return;
    }
    const step = latest.current.interval();
    const now = performance.now();
    current.due = current.due + step < now + step / 2 ? now + step : current.due + step;
    latest.current.onPlay();
    current.timer = setTimeout(tick, Math.max(0, current.due - performance.now()));
  };

  const begin = (pointer?: number, key?: string) => {
    const button = ref.current;
    if (held.current || latest.current.disabled || !button) return;
    held.current = { pointer, key, due: performance.now() + Math.max(HOLD_THRESHOLD, latest.current.interval()) };
    button.dataset["held"] = "";
    latest.current.onPlay();
    held.current.timer = setTimeout(tick, Math.max(0, held.current.due - performance.now()));
  };

  useEffect(() => stop, []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);
  useEffect(() => {
    stop();
  }, [resetKey]);
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) stop();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && held.current) stop();
    };
    globalThis.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", onHidden);
    document.addEventListener("keydown", onEscape, true);
    return () => {
      globalThis.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", onHidden);
      document.removeEventListener("keydown", onEscape, true);
    };
  }, []);

  return (
    <button
      type="button"
      class="synth-play"
      ref={ref}
      disabled={disabled}
      aria-label="Play synth"
      aria-description="Hold to repeat the sound"
      title="Hold to repeat"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        begin(event.pointerId);
        capturePointer(event.currentTarget, event.pointerId);
      }}
      onPointerMove={(event) => {
        if (held.current?.pointer !== event.pointerId) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) stop();
      }}
      onPointerUp={(event) => {
        if (held.current?.pointer === event.pointerId) stop();
      }}
      onPointerCancel={(event) => {
        if (held.current?.pointer === event.pointerId) stop();
      }}
      onLostPointerCapture={(event) => {
        if (held.current?.pointer === event.pointerId) stop();
      }}
      onContextMenu={(event) => {
        if (held.current) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        if (!event.repeat) begin(undefined, event.key);
      }}
      onKeyUp={(event) => {
        if (event.key !== held.current?.key) return;
        event.preventDefault();
        stop();
      }}
      onClick={(event) => {
        if (event.detail === 0 && !held.current && !latest.current.disabled) latest.current.onPlay();
      }}
      onBlur={stop}
    >
      Play
    </button>
  );
}
