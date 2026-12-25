import { Fragment, type Ref } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
  gameStarting,
  playerBarLocation,
  replayBeatState,
  restartShown,
  runButtonState,
  skipRefusal,
  type PlayerBarState,
} from "./playerBarState";
import { GAME_STARTING_REASON, REPLAY_BEAT } from "./replayBeat";
import { useHoldRepeat } from "./useHoldRepeat";

export interface PlayerBarControls {
  run?: boolean;
  replay?: boolean;
  skip?: boolean;
  step?: boolean;
  fullscreen?: boolean;
  resize?: boolean;
}

export interface PlayerBarProps {
  state: PlayerBarState;
  controls: PlayerBarControls;
  workspace?: string;
  routeShown?: boolean;
  snapping?: boolean;
  toolbarRef?: Ref<HTMLDivElement>;
  routeButtonRef?: Ref<HTMLDivElement>;
  savesButtonRef?: Ref<HTMLDivElement>;
  runRefusal?: string;
  replayShortcut?: string;
  previewAudio?: { beat: boolean; inspector: boolean };
  onPreviewAudio?: (source: "beat" | "inspector", enabled: boolean) => void;
  onRun?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
  onReplayBeat?: () => void;
  onSkip?: (direction: -1 | 1) => void;
  onPause?: () => void;
  onResume?: () => void;
  onStep?: (traversal: "in" | "out") => void;
  onToggleFullscreen?: () => void;
}

const stopPointer = (e: PointerEvent) => e.stopPropagation();

const keepActivationKeys = (e: KeyboardEvent) => {
  if (e.key === " " || e.key === "Enter") {
    e.stopPropagation();
  }
};

function SkipButton({
  direction,
  reason,
  onSkip,
}: {
  direction: -1 | 1;
  reason?: string;
  onSkip?: (direction: -1 | 1) => void;
}) {
  const hold = useHoldRepeat(() => {
    if (reason == null) {
      onSkip?.(direction);
    }
  });
  const label = direction < 0 ? "Skip back" : "Skip forward";
  return (
    <button
      type="button"
      class="toolbar-button transport-button"
      aria-label={label}
      title={reason ?? label}
      disabled={reason != null}
      data-pressed={hold.pressed ? "" : undefined}
      onPointerDown={hold.onPointerDown}
      onPointerUp={hold.onPointerUp}
      onPointerCancel={hold.onPointerCancel}
      onPointerLeave={hold.onPointerLeave}
      onClick={hold.onClick}
    >
      <span
        class="transport-icon"
        data-icon={direction < 0 ? "skip-back" : "skip-forward"}
      />
    </button>
  );
}

function TransportButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      class="toolbar-button transport-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={stopPointer}
      onClick={() => onClick?.()}
    >
      <span class="transport-icon" data-icon={icon} />
    </button>
  );
}

const RUN_LABELS = {
  run: "Run",
  stop: "Stop",
} as const;

const RESTART = "Restart";

function LoadingRing() {
  return (
    <svg class="loading-ring" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" data-part="track" />
      <circle cx="8" cy="8" r="7" pathLength="4" data-part="turning" />
    </svg>
  );
}

function RestartButton({
  state,
  refusal,
  onRestart,
}: {
  state: PlayerBarState;
  refusal?: string;
  onRestart?: () => void;
}) {
  if (!restartShown(state)) {
    return null;
  }
  const reason = gameStarting(state) ? GAME_STARTING_REASON : refusal;
  const disabled = reason != null;
  return (
    <button
      type="button"
      id="restart-button"
      class="toolbar-button transport-button"
      title={reason ?? RESTART}
      aria-disabled={disabled ? "true" : undefined}
      aria-description={reason}
      onPointerDown={stopPointer}
      onClick={() => {
        if (!disabled) {
          onRestart?.();
        }
      }}
    >
      <span class="transport-icon" data-icon="restart" />
      <span id="restart-label">{RESTART}</span>
    </button>
  );
}

function RunButton({
  state,
  refusal,
  onRun,
  onStop,
}: {
  state: PlayerBarState;
  refusal?: string;
  onRun?: () => void;
  onStop?: () => void;
}) {
  const mode = runButtonState(state);
  const label = RUN_LABELS[mode];
  const stopping = mode === "stop";
  const reason = stopping ? undefined : refusal;
  const disabled = reason != null;
  const loading = state.awaitingPicture != null;
  return (
    <button
      type="button"
      id="run-button"
      class="toolbar-button transport-button"
      title={reason ?? label}
      aria-disabled={disabled ? "true" : undefined}
      aria-description={reason}
      data-loading={loading ? "" : undefined}
      onPointerDown={stopPointer}
      onClick={() => {
        if (!disabled) {
          (stopping ? onStop : onRun)?.();
        }
      }}
    >
      <span class="run-icon">
        <span class="transport-icon" data-icon={mode} />
        {loading ? <LoadingRing /> : null}
      </span>
      <span id="run-label">{label}</span>
    </button>
  );
}

function ReplayBeatButton({
  state,
  refusal,
  shortcut,
  onReplayBeat,
}: {
  state: PlayerBarState;
  refusal?: string;
  shortcut?: string;
  onReplayBeat?: () => void;
}) {
  const replay = replayBeatState(state, { runRefusal: refusal });
  if (!replay.shown) {
    return null;
  }
  const disabled = replay.reason != null;
  return (
    <button
      type="button"
      id="replay-beat-button"
      class="toolbar-button transport-button"
      aria-label={REPLAY_BEAT}
      title={replay.reason ?? (shortcut ? `${REPLAY_BEAT} (${shortcut})` : REPLAY_BEAT)}
      aria-pressed={replay.pressed ? "true" : "false"}
      aria-disabled={disabled ? "true" : undefined}
      aria-description={replay.reason}
      data-pressed={replay.pressed ? "" : undefined}
      onPointerDown={stopPointer}
      onClick={() => {
        if (!disabled) {
          onReplayBeat?.();
        }
      }}
    >
      <span class="transport-icon" data-icon="replay-beat" />
    </button>
  );
}

function AudioMenu({
  previewAudio,
  onPreviewAudio,
}: {
  previewAudio: { beat: boolean; inspector: boolean };
  onPreviewAudio?: (source: "beat" | "inspector", enabled: boolean) => void;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOnOutsidePress = (e: PointerEvent) => {
      const menu = menuRef.current;
      if (menu?.open && !menu.contains(e.target as Node)) {
        menu.open = false;
      }
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      const menu = menuRef.current;
      if (e.key === "Escape" && menu?.open) {
        e.preventDefault();
        e.stopPropagation();
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, []);
  return (
    <details
      ref={menuRef}
      class="preview-audio-menu"
      onPointerDown={stopPointer}
    >
      <summary>Audio</summary>
      <div class="preview-audio-options">
        <label><input type="checkbox" checked={previewAudio.beat} onChange={(e) => onPreviewAudio?.("beat", e.currentTarget.checked)} />Play beat audio</label>
        <label><input type="checkbox" checked={previewAudio.inspector} onChange={(e) => onPreviewAudio?.("inspector", e.currentTarget.checked)} />Play inspector audio</label>
      </div>
    </details>
  );
}

export default function PlayerBar({
  state,
  controls,
  workspace,
  routeShown = false,
  snapping = false,
  toolbarRef,
  routeButtonRef,
  savesButtonRef,
  runRefusal,
  replayShortcut,
  previewAudio,
  onPreviewAudio,
  onRun,
  onStop,
  onRestart,
  onReplayBeat,
  onSkip,
  onPause,
  onResume,
  onStep,
  onToggleFullscreen,
}: PlayerBarProps) {
  const executed = state.executed;
  const location = executed ? playerBarLocation(executed, workspace) : null;
  const connection = location?.connection ?? null;
  const { completion, ending } = state.statuses;
  const paused = state.launchState === "pause";
  const size = state.size;
  const debugging =
    !!controls.step && state.playing && state.launchState !== "ended";
  const stepDisabled = !state.paused || state.stepping;
  return (
    <div
      id="toolbar"
      ref={toolbarRef}
      class={snapping ? "snapping" : undefined}
      onKeyDown={keepActivationKeys}
      onKeyUp={keepActivationKeys}
      onKeyPress={keepActivationKeys}
    >
      {controls.resize ? <div id="resize-handle" /> : null}
      {controls.run ? (
        <RunButton
          state={state}
          refusal={runRefusal}
          onRun={onRun}
          onStop={onStop}
        />
      ) : null}
      {controls.run ? (
        <RestartButton
          state={state}
          refusal={runRefusal}
          onRestart={onRestart}
        />
      ) : null}
      {controls.replay ? (
        <ReplayBeatButton
          state={state}
          refusal={runRefusal}
          shortcut={replayShortcut}
          onReplayBeat={onReplayBeat}
        />
      ) : null}
      {previewAudio && !state.playing ? (
        <AudioMenu previewAudio={previewAudio} onPreviewAudio={onPreviewAudio} />
      ) : null}
      {controls.skip || debugging ? (
        <div id="transport-items">
          {debugging ? (
            <TransportButton
              icon={state.paused ? "resume" : "pause"}
              label={state.paused ? "Resume" : "Pause"}
              onClick={state.paused ? onResume : onPause}
            />
          ) : null}
          {debugging ? (
            <TransportButton
              icon="step-into"
              label="Step Into"
              disabled={stepDisabled}
              onClick={() => onStep?.("in")}
            />
          ) : null}
          {controls.skip ? (
            <SkipButton
              direction={-1}
              reason={state.playing ? skipRefusal(state.runHistory.history, -1) : undefined}
              onSkip={onSkip}
            />
          ) : null}
          {controls.skip ? (
            <SkipButton
              direction={1}
              reason={state.playing ? skipRefusal(state.runHistory.history, 1) : undefined}
              onSkip={onSkip}
            />
          ) : null}
          {debugging ? (
            <TransportButton
              icon="step-out"
              label="Step Out"
              disabled={stepDisabled}
              onClick={() => onStep?.("out")}
            />
          ) : null}
        </div>
      ) : null}
      <div id="left-items" hidden={!location}>
        <div id="route-button" ref={routeButtonRef} hidden={!routeShown} />
        <div
          id="location-items"
          class={executed?.simulation === "fail" ? "error" : undefined}
          hidden={routeShown}
          title={location?.failure ?? undefined}
          aria-label={location?.failure ?? undefined}
        >
          <div id="launch-info">
            <span id="launch-label">{location?.launch ?? ""}</span>
          </div>
          <div id="execution-info" hidden={!connection}>
            <span id="connection-label">
              {connection ? "→" : null}
              {connection?.choices.map((choice, index) => (
                <Fragment key={index}>
                  <div>{`  [ ${choice} ]  `}</div>
                  {"→"}
                </Fragment>
              ))}
              {connection?.broken ? " 🞪 →" : null}
            </span>
            <span id="executed-label">{connection?.executed ?? ""}</span>
          </div>
        </div>
      </div>
      <div id="middle-items">
        <span
          id="completion-status"
          role="status"
          hidden={!completion}
          data-state={completion?.status}
        >
          {completion?.text ?? ""}
        </span>
        <span id="paused-status" role="status" hidden={!paused}>
          {paused ? "Paused" : ""}
        </span>
        <span
          id="ending-status"
          role="status"
          hidden={!ending}
          title={ending?.hover ?? ""}
          data-kind={ending?.kind}
        >
          {ending?.text ?? ""}
        </span>
      </div>
      <div id="right-items">
        <div id="saves-button" ref={savesButtonRef} />
        {controls.resize ? (
          <div id="aspect-ratio-label">
            {size?.aspectRatio ? `(${size.aspectRatio})` : ""}
          </div>
        ) : null}
        {controls.resize ? (
          <div id="size-label">
            {size ? `${Math.round(size.width)} × ${Math.round(size.height)}` : ""}
          </div>
        ) : null}
        {controls.fullscreen ? (
          <button
            type="button"
            id="fullscreen-button"
            class="toolbar-button"
            aria-label="Fullscreen"
            title="Fullscreen"
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              e.stopPropagation();
            }}
            onPointerUp={(e) => {
              (e.currentTarget as HTMLElement).releasePointerCapture(
                e.pointerId,
              );
            }}
            onClick={() => onToggleFullscreen?.()}
          >
            <span id="fullscreen-icon" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
