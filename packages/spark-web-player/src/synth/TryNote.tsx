import { useEffect, useRef, useState } from "preact/hooks";
import { capturePointer } from "./pointerCapture";
import { exactNote, frequencyOf, isBlackKey, MAX_OCTAVE, MIN_OCTAVE, noteName, octaveFor } from "./pitchNotes";

const keyOf = (element: Element | null | undefined) => element?.closest<HTMLButtonElement>("button[data-midi]") ?? null;

export function TryNote({
  frequency,
  disabled,
  baseUnavailable,
  onTry,
  onPrepare,
  onUseBase,
}: {
  frequency: number | undefined;
  disabled: boolean;
  baseUnavailable?: string;
  onTry: (frequency: number) => void;
  onPrepare: (frequency: number) => void;
  onUseBase?: (frequency: number) => void;
}) {
  const [octave, setOctave] = useState(() => octaveFor(frequency));
  const [tried, setTried] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const keysRef = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ pointer?: number; key?: HTMLButtonElement | null; keyboard?: string }>({});
  const latest = useRef({ disabled, onTry });
  latest.current = { disabled, onTry };

  const first = (octave + 1) * 12;
  const midis = Array.from({ length: 24 }, (_, index) => first + index);
  const baseMidi = exactNote(frequency);
  const roving = focused != null && midis.includes(focused) ? focused : baseMidi != null && midis.includes(baseMidi) ? baseMidi : first;

  const mark = (key: HTMLButtonElement | null | undefined) => {
    for (const element of keysRef.current?.querySelectorAll<HTMLElement>("[data-held]") ?? []) {
      if (element !== key) delete element.dataset["held"];
    }
    if (key) key.dataset["held"] = "";
  };

  const sound = (key: HTMLButtonElement) => {
    if (latest.current.disabled) return;
    const midi = Number(key.dataset["midi"]);
    setTried(midi);
    latest.current.onTry(frequencyOf(midi));
  };

  const enter = (key: HTMLButtonElement | null) => {
    if (pressed.current.key === key) return;
    pressed.current.key = key;
    mark(key);
    if (key) sound(key);
  };

  const release = () => {
    const { pointer } = pressed.current;
    pressed.current = {};
    mark(null);
    const keys = keysRef.current;
    if (keys && pointer != null && keys.hasPointerCapture?.(pointer)) keys.releasePointerCapture(pointer);
  };

  useEffect(() => {
    if (disabled) release();
  }, [disabled]);
  useEffect(() => release, []);
  useEffect(() => {
    globalThis.addEventListener("blur", release);
    return () => globalThis.removeEventListener("blur", release);
  }, []);

  const changeOctave = (delta: number) => {
    release();
    setOctave((current) => Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, current + delta)));
  };

  const showAction = tried != null && frequencyOf(tried) !== frequency;
  const readout = frequency == null ? "" : baseMidi != null ? `Base pitch ${noteName(baseMidi)}` : `Base pitch ${+frequency.toFixed(2)} Hz`;
  const action = tried != null ? `Use ${noteName(tried)} as base pitch` : "";

  let white = 0;
  return (
    <div class="synth-piano">
      <div class="synth-piano-bar">
        <div class="synth-piano-range" role="group" aria-label="Keyboard range">
          <button type="button" class="synth-icon" aria-label="Lower keyboard octave" title="Lower octave" disabled={octave <= MIN_OCTAVE} onClick={() => changeOctave(-1)}>‹</button>
          <span aria-live="polite">{`C${octave}–B${octave + 1}`}</span>
          <button type="button" class="synth-icon" aria-label="Higher keyboard octave" title="Higher octave" disabled={octave >= MAX_OCTAVE} onClick={() => changeOctave(1)}>›</button>
        </div>
        <div class="synth-base">
          <span class="synth-base-readout" data-shown={showAction ? undefined : ""} aria-hidden={showAction}>{readout}</span>
          <button
            type="button"
            class="synth-base-action"
            data-shown={showAction ? "" : undefined}
            tabIndex={showAction ? undefined : -1}
            aria-hidden={!showAction}
            disabled={!showAction || !onUseBase}
            title={showAction && !onUseBase ? baseUnavailable : undefined}
            onClick={() => {
              if (tried != null) onUseBase?.(frequencyOf(tried));
            }}
          >
            <span>{action}</span>
          </button>
        </div>
      </div>
      <div
        class="synth-keys"
        role="group"
        aria-label="Try a note"
        ref={keysRef}
        data-disabled={disabled ? "" : undefined}
        onPointerDown={(event) => {
          const key = keyOf(event.target as Element);
          if (!key || disabled || !event.isPrimary || event.button !== 0 || pressed.current.pointer != null) return;
          pressed.current.pointer = event.pointerId;
          enter(key);
          capturePointer(event.currentTarget, event.pointerId);
        }}
        onPointerMove={(event) => {
          if (event.pointerId !== pressed.current.pointer) {
            const hovered = keyOf(event.target as Element);
            if (hovered && event.pointerType === "mouse" && !disabled) onPrepare(frequencyOf(Number(hovered.dataset["midi"])));
            return;
          }
          if (!(event.buttons & 1)) {
            release();
            return;
          }
          const keys = event.currentTarget;
          const points = event.getCoalescedEvents?.() ?? [];
          for (const point of [...points, event]) {
            const key = keyOf(keys.ownerDocument.elementFromPoint(point.clientX, point.clientY));
            enter(key && keys.contains(key) ? key : null);
          }
        }}
        onPointerUp={(event) => {
          if (event.pointerId === pressed.current.pointer) release();
        }}
        onPointerCancel={(event) => {
          if (event.pointerId === pressed.current.pointer) release();
        }}
        onLostPointerCapture={(event) => {
          if (event.pointerId === pressed.current.pointer) release();
        }}
        onTouchEnd={(event) => {
          if (event.cancelable && keyOf(event.target as Element)) event.preventDefault();
        }}
        onClick={(event) => {
          const key = keyOf(event.target as Element);
          if (key && event.detail === 0 && pressed.current.keyboard == null) sound(key);
        }}
        onKeyDown={(event) => {
          const key = keyOf(event.target as Element);
          if (!key) return;
          const midi = Number(key.dataset["midi"]);
          const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (move || event.key === "Home" || event.key === "End") {
            event.preventDefault();
            const next = event.key === "Home" ? first : event.key === "End" ? first + 23 : Math.min(first + 23, Math.max(first, midi + move));
            setFocused(next);
            keysRef.current?.querySelector<HTMLElement>(`[data-midi="${next}"]`)?.focus();
            return;
          }
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          if (event.repeat || disabled) return;
          pressed.current.keyboard = event.key;
          mark(key);
          sound(key);
        }}
        onKeyUp={(event) => {
          if (event.key !== pressed.current.keyboard) return;
          event.preventDefault();
          release();
        }}
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) release();
        }}
      >
        {midis.map((midi) => {
          const black = isBlackKey(midi);
          const at = white;
          if (!black) white++;
          const name = noteName(midi);
          return (
            <button
              key={midi}
              type="button"
              class={black ? "synth-key synth-key-black" : "synth-key synth-key-white"}
              data-midi={midi}
              data-base={midi === baseMidi ? "" : undefined}
              style={black ? { "--at": String(at) } : undefined}
              aria-label={name}
              title={`Play ${name}`}
              aria-disabled={disabled}
              tabIndex={midi === roving ? 0 : -1}
              onFocus={() => setFocused(midi)}
            >
              {!black && midi % 12 === 0 ? <span aria-hidden="true">{name}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
