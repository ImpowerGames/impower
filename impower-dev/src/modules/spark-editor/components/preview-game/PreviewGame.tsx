import { useComputed } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import workspace, { takeRequestedDefinitionPreviews } from "../../workspace/WorkspaceStore";
import { WorkspaceConstants } from "../../workspace/WorkspaceConstants";
import workspaceSettings from "../../workspace/settings/WorkspaceSettings";
import workspaceShortcuts from "../../workspace/shortcuts/WorkspaceShortcuts";
import { previewAspectRatioFor } from "../../workspace/previewAspectRatio";
import { createAspectRatioSync } from "./aspectRatioSync";
import { showSnackbar } from "../../utils/snackbar";
import { createPlayerPreferenceSync, playerUrl } from "./playerPreferences";
import { installPreviewInspector } from "./previewInspect";
import { ApplyDefinitionEdit, ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { applyDefinitionEdit } from "../../workspace/applyDefinitionEdit";

const SPARKDOWN_PLAYER_ORIGIN =
  import.meta.env.VITE_SPARKDOWN_PLAYER_ORIGIN || "";

const SAME_ORIGIN_PREVIEW = !!import.meta.env.VITE_SAME_ORIGIN_PREVIEW;
const PLAYER_CONTROLS = "?host-display";
const PLAYER_SRC = SAME_ORIGIN_PREVIEW
  ? `/__player/${PLAYER_CONTROLS}`
  : `${SPARKDOWN_PLAYER_ORIGIN}/${PLAYER_CONTROLS}`;
const PLAYER_TARGET_ORIGIN = SAME_ORIGIN_PREVIEW
  ? typeof window !== "undefined"
    ? window.location.origin
    : ""
  : SPARKDOWN_PLAYER_ORIGIN;

export const propDefaults = { visible: true };
export type PreviewGameProps = Partial<typeof propDefaults>;

const STYLE = `
  .pg-iframe-wrap {
    position: relative;
    display: flex;
    flex: 1;
  }
  .pg-iframe-wrap > iframe {
    width: 100%;
    height: 100%;
    border: 0;
    pointer-events: auto;
  }
`;

const createGate = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

export default function PreviewGame({ visible = true }: PreviewGameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [playerSrc] = useState(() => playerUrl(PLAYER_SRC));
  const title = useComputed(
    () =>
      `${workspace.state.value.project?.name || WorkspaceConstants.DEFAULT_PROJECT_NAME} game preview`,
  ).value;

  const iframeChannelRef = useRef<any>(null);
  const initializedRef = useRef(false);
  const initializingRef = useRef<{ promise: Promise<void>; resolve: () => void }>();
  initializingRef.current ??= createGate();

  const onLoadRef = useRef<(() => void) | null>(null);
  const loadedBeforeReadyRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const preferences = workspaceSettings.preferences.value;
  const requestedDefinitions = workspace.requestedDefinitionPreviews.value;
  const configureInspectorRef = useRef<() => void>();
  useEffect(() => {
    configureInspectorRef.current?.();
  }, [visible, preferences.previewFollowsCursor, preferences.previewPlayInspectorAudio, requestedDefinitions]);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    const uninstallInspector = SAME_ORIGIN_PREVIEW
      ? installPreviewInspector()
      : undefined;

    Promise.all([
      import("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection"),
      import("@impower/jsonrpc/src/browser/classes/Port1MessageConnection"),
      import("@impower/spark-editor-protocol/src/protocols/InitializeMessage"),
      import("@impower/spark-editor-protocol/src/protocols/MessageProtocol"),
      import("@impower/spark-editor-protocol/src/protocols/workspace/ExecuteCommandMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/ChangeStartingValuesMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/RecordPlayedValuesMessage"),
      import("@impower/spark-editor-protocol/src/protocols/workspace/RuntimeDiagnosticsMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/ListSavesMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/WriteSaveMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/RenameSaveMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/DeleteSavesMessage"),
      import("@impower/spark-editor-protocol/src/protocols/preview/SkipBeatMessage"),
      import("@impower/spark-editor-protocol/src/protocols/textDocument/DidSelectTextDocumentMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/StartGameMessage"),
      import("@preact/signals"),
      import("@impower/spark-engine/src/game/core/classes/messages/FetchGameAssetMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameExecutedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameEndedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameExitedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameResizedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameStartedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameWorkerRestartedMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameAwaitingInteractionMessage"),
      import("@impower/spark-engine/src/game/core/classes/messages/GameChosePathToContinueMessage"),
      import("@impower/spark-engine/src/game/core/utils/executedLineRanges"),
      import("@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS"),
      import("@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS"),
      import("@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS"),
      import("../../workspace/Workspace"),
    ]).then(
      async ([
        { IFrameMessageConnection },
        { Port1MessageConnection },
        { InitializeMessage },
        { MessageProtocol, sendProtocolMessage },
        { ExecuteCommandMessage },
        { ChangeStartingValuesMessage },
        { RecordPlayedValuesMessage },
        { RuntimeDiagnosticsMessage },
        { ChangeRoutePinsMessage },
        { DidChangeGameStateMessage },
        { ListSavesMessage },
        { WriteSaveMessage },
        { RenameSaveMessage },
        { DeleteSavesMessage },
        { SkipBeatMessage },
        { DidSelectTextDocumentMessage },
        { StartGameMessage },
        { effect },
        { FetchGameAssetMessage },
        { GameExecutedMessage },
        { GameEndedMessage },
        { GameExitedMessage },
        { GameResizedMessage },
        { GameStartedMessage },
        { GameWorkerRestartedMessage },
        { ResizeGameMessage },
        { GameAwaitingInteractionMessage },
        { GameChosePathToContinueMessage },
        { expandLineRanges },
        { DEFAULT_DESCRIPTION_DEFINITIONS },
        { DEFAULT_OPTIONAL_DEFINITIONS },
        { DEFAULT_SCHEMA_DEFINITIONS },
        { Workspace },
      ]) => {
        if (cancelled) return;

        const getGameConfiguration = () => {
          const editor = Workspace.window.getActiveEditorForPane("logic");
          if (!editor) return {};
          const { uri, selectedRange } = editor;
          const startLine = selectedRange?.end?.line ?? 0;
          return {
            workspace: Workspace.window.store.project.directory,
            startFrom: { file: uri, line: startLine },
            startingValues: Workspace.window.startingValues,
          };
        };

        const skipBeat = (direction: -1 | 1, to?: "choice") =>
          Workspace.window.skipBeat(direction, to);

        let heldSelection: unknown = null;
        const releaseHeldSelection = () => {
          if (heldSelection) {
            iframeChannelRef.current?.postMessage(heldSelection);
            heldSelection = null;
            Workspace.window.syncHeldStart(null);
          }
        };
        const disposeFollowsCursor = effect(() => {
          if (workspaceSettings.preferences.value.previewFollowsCursor) {
            releaseHeldSelection();
          }
        });

        const preferences = createPlayerPreferenceSync(
          (message) => iframeChannelRef.current?.postMessage(message),
          () => Workspace.window.getRouteChoices(),
        );
        const sendRequestedDefinitions = () => {
          const connection = iframeChannelRef.current;
          if (!connection || !initializedRef.current || !visibleRef.current || !workspace.requestedDefinitionPreviews.peek().length) return;
          for (const point of takeRequestedDefinitionPreviews()) connection.postMessage(EditDefinitionInPreview.notification(point));
        };
        const configureInspector = (sendRequested = true) => {
          const current = workspaceSettings.preferences.peek();
          const connection = iframeChannelRef.current;
          if (!connection || !initializedRef.current) return;
          const editor = Workspace.window.getActiveEditorForPane("logic");
          connection.postMessage(ConfigureDefinitionPreview.notification({
            visible: visibleRef.current,
            followsCursor: current.previewFollowsCursor,
            playInspectorAudio: current.previewPlayInspectorAudio,
            ...(editor ? {
              caret: {
                uri: editor.uri,
                line: editor.selectedRange?.end?.line ?? 0,
                character: editor.selectedRange?.end?.character ?? 0,
              },
            } : {}),
          }));
          if (sendRequested) sendRequestedDefinitions();
        };
        configureInspectorRef.current = configureInspector;

        const aspectRatioSync = createAspectRatioSync(
          previewAspectRatioFor(
            workspaceSettings.projectSettings,
            workspaceSettings.preferences,
          ),
          (ratio) =>
            void iframeChannelRef.current?.sendRequest(ResizeGameMessage.type, {
              aspectRatio: ratio,
            }),
        );

        const onChannelMessage = async (e: MessageEvent) => {
          const message = e.data;
          preferences.received(message);
          if (ApplyDefinitionEdit.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, () => applyDefinitionEdit(message.params));
            return;
          }
          if (ChangeStartingValuesMessage.type.isRequest(message)) {
            Workspace.window.changeStartingValues(message.params);
            iframeChannelRef.current?.sendResponse(message, {});
            return;
          }
          if (RecordPlayedValuesMessage.type.isRequest(message)) {
            Workspace.window.recordPlayedValues(message.params.played);
            iframeChannelRef.current?.sendResponse(message, {});
            return;
          }
          if (ChangeRoutePinsMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, () =>
              Workspace.window.changeRoutePins(message.params),
            );
            return;
          }
          if (ListSavesMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, async () => ({
              saves: await Workspace.window.previewSaves.list(),
            }));
            return;
          }
          if (WriteSaveMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, async () => {
              await Workspace.window.previewSaves.write(message.params.save);
              return {};
            });
            return;
          }
          if (RenameSaveMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, async () => {
              const { id, name } = message.params;
              await Workspace.window.previewSaves.rename(id, name);
              return {};
            });
            return;
          }
          if (DeleteSavesMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, async () => {
              await Workspace.window.previewSaves.delete(message.params.ids);
              return {};
            });
            return;
          }
          if (SkipBeatMessage.type.isRequest(message)) {
            iframeChannelRef.current?.sendResponse(message, async () => ({
              moved: await skipBeat(message.params.direction),
            }));
            return;
          }
          if (ExecuteCommandMessage.type.is(message)) {
            const result = await Workspace.fs.executeCommand(message.params);
            iframeChannelRef.current?.sendResponse(message, result);
          }
          if (RuntimeDiagnosticsMessage.type.isNotification(message)) {
            Workspace.ls.connection.sendNotification(
              RuntimeDiagnosticsMessage.method,
              message.params,
            );
          }
          if (FetchGameAssetMessage.type.is(message)) {
            const { path } = message.params;
            const uri = Workspace.fs.getUriFromPath(path);
            const buffer = await Workspace.fs.readFile({ file: { uri } });
            iframeChannelRef.current?.sendResponse(
              message,
              { transfer: [buffer] },
              [buffer],
            );
          }
          sendProtocolMessage(message);
        };

        let setupInFlight = false;
        const onLoad = async () => {
          const iframe = iframeRef.current;
          if (!iframe) return;
          if (setupInFlight) return;
          setupInFlight = true;
          if (initializedRef.current) {
            initializedRef.current = false;
            initializingRef.current = createGate();
          }
          Workspace.window.disconnectPlayer();
          if (iframeChannelRef.current) {
            iframeChannelRef.current.removeEventListener?.(
              "message",
              onChannelMessage,
            );
          }
          if (!PLAYER_TARGET_ORIGIN) {
            console.error("no target origin specified");
          }
          const channel = new MessageChannel();
          const iframeWindowConnection = new IFrameMessageConnection(
            iframe,
            PLAYER_TARGET_ORIGIN,
          );
          const connection = new Port1MessageConnection(channel.port1);
          iframeChannelRef.current = connection;
          await connection.connect(iframeWindowConnection, channel.port2);
          connection.addEventListener("message", onChannelMessage);
          const projectId = Workspace.window.store.project.id;
          if (!projectId) {
            console.error("No project loaded");
            setupInFlight = false;
            return;
          }
          const files = await Workspace.fs.getFiles(projectId);
          const projectPath = await Workspace.fs.getDirectoryUri(projectId);
          const uri = Workspace.window.getOpenedDocumentUri();
          await connection.sendRequest(InitializeMessage.type, {
            rootUri: projectPath,
            processId: 0,
            initializationOptions: {
              settings: Workspace.configuration.settings,
              files: Object.values(files),
              definitions: {
                optionals: DEFAULT_OPTIONAL_DEFINITIONS,
                schemas: DEFAULT_SCHEMA_DEFINITIONS,
                descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
              },
              skipValidation: true,
              stripImageData: true,
              uriPathsAsWritten: true,
              uri,
              workspace: projectPath,
              ...getGameConfiguration(),
            },
            capabilities: {},
            workspaceFolders: [{ uri: projectPath, name: "Project" }],
          });
          preferences.initialized();
          initializedRef.current = true;
          configureInspector(false);
          aspectRatioSync.initialized();
          const gate = initializingRef.current!;
          gate.resolve();
          await gate.promise;
          if (!cancelled) sendRequestedDefinitions();
          setupInFlight = false;
          if (!cancelled) {
            Workspace.window.connectPlayer();
          }
        };

        const onProtocol = async (e: Event) => {
          if (!(e instanceof CustomEvent)) return;
          const message = e.detail;

          if (
            typeof message.method === "string" &&
            !("result" in message) && !("error" in message) &&
            (message.method.startsWith("game/") ||
              message.method.startsWith("preview/") ||
              (message.method.startsWith("workspace/") && !("id" in message)) ||
              (message.method.startsWith("textDocument/") &&
                !("id" in message) &&
                message.method !== "textDocument/didSave"))
          ) {
            while (!initializedRef.current) {
              await initializingRef.current!.promise;
            }
            if (
              DidSelectTextDocumentMessage.type.isNotification(message) &&
              !workspaceSettings.preferences.peek().previewFollowsCursor
            ) {
              heldSelection = message;
              const { textDocument, caret, selectedRange, userEvent } = message.params;
              Workspace.window.syncHeldStart(
                userEvent
                  ? { file: textDocument.uri, line: (caret ?? selectedRange.start).line }
                  : null,
              );
            } else {
              if (StartGameMessage.type.isRequest(message)) {
                releaseHeldSelection();
              }
              iframeChannelRef.current?.postMessage(message);
            }
          }

          if (GameStartedMessage.type.is(message)) {
            Workspace.window.syncGameStarted();
          }
          if (GameResizedMessage.type.isNotification(message)) {
            const { width, height, aspectRatio } = message.params;
            Workspace.window.syncGameSize({ width, height, aspectRatio });
          }
          if (GameExecutedMessage.type.is(message)) {
            const { executedLines, state, restarted } = message.params;
            const last = message.params.lastLocation;
            if (last) {
              Workspace.window.syncGamePosition({
                uri: last.uri,
                line: last.range.end.line,
              });
            }
            const executedMap: Record<string, number[]> = {};
            for (const [uri, lines] of Object.entries(executedLines ?? {})) {
              executedMap[uri] = expandLineRanges(lines.ranges);
            }
            Workspace.window.setHighlights(executedMap);
            if (state === "running" && !restarted) {
              Workspace.window.followExecutedLines(executedLines);
            }
          }
          if (GameAwaitingInteractionMessage.type.isNotification(message)) {
            Workspace.window.syncGameChoosing(!!message.params.choices);
          }
          if (GameChosePathToContinueMessage.type.isNotification(message)) {
            const { option } = message.params;
            Workspace.window.syncGameChose(
              option
                ? { uri: option.uri, line: option.range.start.line }
                : undefined,
            );
          }
          if (GameEndedMessage.type.is(message)) {
            Workspace.window.syncGameEnded(true);
          }
          if (DidChangeGameStateMessage.type.is(message)) {
            workspace.previewInspectingDefinition.value = message.params.inspectingDefinition === true;
            const {
              launchState,
              paused,
              beat,
              shownBeatDescription,
              startRefusal,
              awaitingPicture,
            } = message.params;
            Workspace.window.syncAwaitedPicture(awaitingPicture ?? null);
            Workspace.window.syncGamePaused(paused);
            Workspace.window.syncShownBeatDescription(shownBeatDescription ?? null);
            Workspace.window.syncStartRefusal(startRefusal ?? null);
            if (beat) {
              Workspace.window.syncPreviewBeat(beat);
            }
            if (launchState === "ended") {
              Workspace.window.syncGameEnded(true);
            } else if (launchState === "play" || launchState === "pause") {
              Workspace.window.syncGameEnded(false);
            }
          }
          if (GameExitedMessage.type.is(message)) {
            Workspace.window.setHighlights({});
            Workspace.window.syncGameExited();
          }
          if (GameWorkerRestartedMessage.type.isNotification(message)) {
            const { location } = message.params;
            showSnackbar({
              message: message.params.message,
              ...(location
                ? {
                    actionLabel: "Show line",
                    onAction: () => {
                      void Workspace.window.revealDocument(
                        location.uri,
                        location.range,
                      );
                    },
                  }
                : {}),
            });
          }
        };

        const onKeyDown = (e: KeyboardEvent) => {
          if (workspaceShortcuts.matches(e, "previousBeat")) {
            void skipBeat(-1);
          } else if (workspaceShortcuts.matches(e, "nextBeat")) {
            void skipBeat(1);
          } else if (workspaceShortcuts.matches(e, "previousChoice")) {
            void skipBeat(-1, "choice");
          } else if (workspaceShortcuts.matches(e, "nextChoice")) {
            void skipBeat(1, "choice");
          } else if (workspaceShortcuts.matches(e, "replayBeat")) {
            e.preventDefault();
            Workspace.window.playBeat();
          }
        };

        window.addEventListener(MessageProtocol.event, onProtocol);
        window.addEventListener("keydown", onKeyDown);

        onLoadRef.current = onLoad;
        iframeRef.current?.addEventListener("load", onLoad);
        if (loadedBeforeReadyRef.current) {
          loadedBeforeReadyRef.current = false;
          onLoad();
        }

        cleanup = () => {
          workspace.previewInspectingDefinition.value = false;
          configureInspectorRef.current = undefined;
          Workspace.window.disconnectPlayer();
          preferences.dispose();
          disposeFollowsCursor();
          aspectRatioSync.dispose();
          window.removeEventListener(MessageProtocol.event, onProtocol);
          window.removeEventListener("keydown", onKeyDown);
          iframeRef.current?.removeEventListener("load", onLoad);
          onLoadRef.current = null;
          iframeChannelRef.current?.removeEventListener?.(
            "message",
            onChannelMessage,
          );
        };
      },
    );

    return () => {
      cancelled = true;
      cleanup?.();
      uninstallInspector?.();
    };
  }, []);

  return (
    <>
      <style>{STYLE}</style>
      <div class="pg-iframe-wrap">
        <iframe
          ref={iframeRef}
          id="iframe"
          title={title}
          src={playerSrc}
          sandbox="allow-scripts allow-forms allow-same-origin"
          allow="autoplay"
          referrerpolicy="no-referrer"
          onLoad={() => {
            if (onLoadRef.current) {
              onLoadRef.current();
            } else {
              loadedBeforeReadyRef.current = true;
            }
          }}
        />
      </div>
    </>
  );
}
