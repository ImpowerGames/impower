import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  GamePlayerController as GamePlayerControllerType,
  InspectorPreview,
  PlayerBarView,
} from "./GamePlayerController";
import ConsoleDrawer from "./components/PlayerConsole/ConsoleDrawer";
import PlayerBar, {
  type PlayerBarProps,
} from "./components/PlayerBar/PlayerBar";
import type { PreviewSettingsControl } from "./components/PlayerBar/PreviewSettingsMenu";
import { requestReplayBeat } from "./components/PlayerBar/replayBeat";
import {
  initialPlayerBarState,
  type PlayerBarState,
} from "./components/PlayerBar/playerBarState";

export const propDefaults = {
  toolbar: false,
  runButton: false,
  replayButton: false,
  replayShortcut: "",
  fullscreenButton: false,
  skipButtons: false,
  stepButtons: false,
  hostDisplay: false,
  placeholders: false,
  consoleDrawer: false,
};

export type SparkWebPlayerProps = Partial<typeof propDefaults>;

const flag = (v: unknown): boolean =>
  v !== false && v !== "false" && v != null;

type ControllerRef = RefObject<GamePlayerControllerType>;

const barCommands = (controller: ControllerRef): Partial<PlayerBarProps> => ({
  onRun: () => void controller.current?.run(),
  onStop: () => void controller.current?.stop(),
  onRestart: () => void controller.current?.restart(),
  onReplayBeat: requestReplayBeat,
  onSkip: (direction) => void controller.current?.skipBeat(direction),
  onPause: () => void controller.current?.pauseGame(),
  onResume: () => void controller.current?.resumeGame(),
  onStep: (traversal) => void controller.current?.stepGame(traversal),
  onToggleFullscreen: () => controller.current?.toggleFullscreen(),
});

const previewSettingsControl = (
  values: PlayerBarView["previewSettings"],
  menuHost: RefObject<HTMLElement>,
  controller: ControllerRef,
): PreviewSettingsControl | undefined =>
  values && {
    values,
    menuHost,
    onOpenMenu: () => controller.current?.closeSaves(),
    onChange: (change) => controller.current?.changePreviewSetting(change),
    onOpenSettings: () => controller.current?.openPreviewSettings(),
  };

export default function SparkWebPlayer({
  toolbar,
  runButton,
  replayButton,
  replayShortcut,
  fullscreenButton,
  skipButtons,
  stepButtons,
  hostDisplay,
  placeholders,
  consoleDrawer,
}: SparkWebPlayerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<HTMLDivElement>(null);
  const gameBackgroundRef = useRef<HTMLDivElement>(null);
  const gameViewRef = useRef<HTMLDivElement>(null);
  const gameUIRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const routeButtonRef = useRef<HTMLDivElement>(null);
  const routeListRef = useRef<HTMLDivElement>(null);
  const savesButtonRef = useRef<HTMLDivElement>(null);
  const savesMenuRef = useRef<HTMLDivElement>(null);
  const saveNoteRef = useRef<HTMLDivElement>(null);
  const previewSettingsMenuRef = useRef<HTMLDivElement>(null);

  const controllerRef = useRef<GamePlayerControllerType | null>(null);
  const [inspectorPreview, setInspectorPreview] = useState<InspectorPreview | null>(null);
  const strip = flag(toolbar) && !flag(hostDisplay);
  const [bar, setBar] = useState<{
    state: PlayerBarState;
    view: PlayerBarView;
  }>({
    state: initialPlayerBarState,
    view: { routeShown: false, snapping: false },
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    const game = gameRef.current;
    const gameBackground = gameBackgroundRef.current;
    const gameView = gameViewRef.current;
    const gameUI = gameUIRef.current;
    if (!viewport || !game || !gameBackground || !gameView || !gameUI) return;

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    import("./GamePlayerController").then(({ GamePlayerController }) => {
      if (cancelled) return;

      const realHost = viewport.closest<HTMLElement>("spark-web-player");
      if (!realHost) return;

      const controller = new GamePlayerController(
        realHost,
        {
          viewport,
          game,
          gameBackground,
          gameView,
          gameUI,
          toolbar: toolbarRef.current,
          routeButton: routeButtonRef.current,
          routeList: routeListRef.current,
          savesButton: savesButtonRef.current,
          savesMenu: savesMenuRef.current,
          saveNote: saveNoteRef.current,
        },
        {
          resizable: !flag(hostDisplay),
          hosted: flag(hostDisplay),
          placeholders: flag(placeholders),
          onInspectorPreview: setInspectorPreview,
        },
      );
      unsubscribe = controller.subscribeBar((state, view) =>
        setBar({ state, view }),
      );
      controller.setup();
      controllerRef.current = controller;
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [
    flag(toolbar),
    flag(fullscreenButton),
    flag(hostDisplay),
    flag(placeholders),
  ]);

  return (
    <div id="viewport" ref={viewportRef}>
      <div id="game" ref={gameRef}>
        <div id="game-background" ref={gameBackgroundRef} inert={inspectorPreview != null} />
        <div id="game-view" ref={gameViewRef} inert={inspectorPreview != null} />
        <div id="game-ui" ref={gameUIRef} inert={inspectorPreview != null} />
        {flag(toolbar) ? (
          <div
            id="save-note"
            ref={saveNoteRef}
            data-hosted={flag(hostDisplay) ? "" : undefined}
          />
        ) : null}
        {inspectorPreview ? (
          <inspectorPreview.Panel
            state={inspectorPreview.state as never}
            inspector={inspectorPreview.inspector}
            onBack={() => controllerRef.current?.backFromInspector()}
          />
        ) : null}
        {strip ? <div id="saves-menu" ref={savesMenuRef} /> : null}
        {strip ? (
          <div id="preview-settings-menu" ref={previewSettingsMenuRef} />
        ) : null}
        {flag(consoleDrawer) && !flag(hostDisplay) ? <ConsoleDrawer /> : null}
      </div>
      {strip ? (
        <PlayerBar
          state={bar.state}
          controls={{
            run: flag(runButton),
            replay: flag(replayButton),
            skip: flag(skipButtons),
            step: flag(stepButtons),
            fullscreen: flag(fullscreenButton),
            resize: true,
          }}
          workspace={bar.view.workspace}
          routeShown={bar.view.routeShown}
          snapping={bar.view.snapping}
          toolbarRef={toolbarRef}
          routeButtonRef={routeButtonRef}
          savesButtonRef={savesButtonRef}
          runRefusal={bar.view.runRefusal}
          previewSettings={previewSettingsControl(
            bar.view.previewSettings,
            previewSettingsMenuRef,
            controllerRef,
          )}
          replayShortcut={replayShortcut || undefined}
          {...barCommands(controllerRef)}
        />
      ) : null}
      {strip ? <div id="route-list" ref={routeListRef} hidden /> : null}
    </div>
  );
}

export { setWorkspace } from "./GamePlayerController";
