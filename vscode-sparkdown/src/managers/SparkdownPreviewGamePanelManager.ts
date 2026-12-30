import { ConnectMessage } from "@impower/jsonrpc/src/common/classes/ConnectMessage";
import { GameAspectRatioLockedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameAspectRatioLockedMessage";
import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { InitializeMessage } from "@impower/spark-editor-protocol/src/protocols/InitializeMessage";
import { ScrolledEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ScrolledEditorMessage";
import { SelectedEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/SelectedEditorMessage";
import { INTERNAL_ERROR } from "@impower/jsonrpc/src/common/utils/toResponseError";
import { ChangeRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import { ChangeStartingValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeStartingValuesMessage";
import { ConnectedPreviewMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ConnectedPreviewMessage";
import {
  advanceQueuedDefinitionPoints,
  currentQueuedDefinitionPoints,
  queueDefinitionPoint,
  DefinitionSourceGenerations,
  ApplyDefinitionEdit,
  AuditionDefinition,
  type AuditionDefinitionParams,
  ConfigureDefinitionPreview,
  EditDefinitionInPreview,
  ShowingDefinitionInspector,
  type ApplyDefinitionEditParams,
  type QueuedDefinitionPoint,
  type DefinitionPreviewPoint,
  type TypedDefinitionPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import {
  ChangePreviewSetting,
  OpenPreviewSettings,
} from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import { DeleteSavesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/DeleteSavesMessage";
import {
  DidChangeRouteTogglesMessage,
  type DidChangeRouteTogglesParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/DidChangeRouteTogglesMessage";
import { ListSavesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ListSavesMessage";
import { RenameSaveMessage } from "@impower/spark-editor-protocol/src/protocols/preview/RenameSaveMessage";
import { SetRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import {
  SetRouteTogglesMessage,
  type RouteTogglesParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRouteTogglesMessage";
import { RecordPlayedValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/RecordPlayedValuesMessage";
import { SetStartingValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetStartingValuesMessage";
import { WriteSaveMessage } from "@impower/spark-editor-protocol/src/protocols/preview/WriteSaveMessage";
import { ShowDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/window/ShowDocumentMessage";
import { HoveredOffPreviewMessage } from "@impower/spark-editor-protocol/src/protocols/preview/HoveredOffPreviewMessage";
import { HoveredOnPreviewMessage } from "@impower/spark-editor-protocol/src/protocols/preview/HoveredOnPreviewMessage";
import { ScrolledPreviewMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ScrolledPreviewMessage";
import { SelectedPreviewMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SelectedPreviewMessage";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import { DidSelectTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidSelectTextDocumentMessage";
import {
  PreviewCompletionMessage,
  type PreviewCompletionParams,
} from "@impower/spark-editor-protocol/src/protocols/textDocument/PreviewCompletionMessage";
import { DidChangeConfigurationMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeConfigurationMessage";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { ExecuteCommandMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/ExecuteCommandMessage";
import { Connection } from "@impower/spark-engine/src/game/core/classes/Connection";
import { startingDisplayModeRequest } from "../utils/previewStartingMode";
import { simulatedColorSchemeRequest } from "../utils/previewColorScheme";
import {
  autoPlayBeatsRequest,
  FOLLOWS_CURSOR_SETTING,
  playAudioRequest,
  playBeatRequest,
} from "../utils/previewBeatPlayback";
import {
  changePreviewSetting,
  openPreviewSettings,
  PLAY_INSPECTOR_AUDIO_SETTING,
  previewFollowsPlayed,
  previewSettingsNotification,
} from "../utils/previewSettings";
import { isSystemMotionReport } from "../utils/gamePreviewWebview";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import { isConsoleMessage } from "@impower/spark-debug-adapter/src/utils/isConsoleMessage";
import { GameExitedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExitedMessage";
import { GameToggledConsoleMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameToggledConsoleMessage";
import { GameWorkerRestartedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameWorkerRestartedMessage";
import { GameStartedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameStartedMessage";
import { GameExecutedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExecutedMessage";
import { GameRolledMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameRolledMessage";
import { GameSteppedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameSteppedMessage";
import { ResizeGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";
import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import * as vscode from "vscode";
import { ViewColumn, WebviewPanel, window } from "vscode";
import { executeLanguageCommand } from "../utils/executeLanguageCommand";
import { getClientRange } from "../utils/getClientRange";
import { getEditor } from "../utils/getEditor";
import { getNonce } from "../utils/getNonce";
import { getServerRange } from "../utils/getServerRange";
import { getSparkdownPreviewConfig } from "../utils/getSparkdownPreviewConfig";
import { getUri } from "../utils/getUri";
import { getWebviewUri } from "../utils/getWebviewUri";
import { getWorkspaceFileWatchers } from "../utils/getWorkspaceFileWatchers";
import { getWorkspaceFiles } from "../utils/getWorkspaceFiles";
import { SparkdownDebugManager } from "./SparkdownDebugManager";
import { SparkdownPreviewSavesManager } from "./SparkdownPreviewSavesManager";
import { setEditorSelections } from "../utils/authorSelection";
import { SparkdownAspectRatioLockManager } from "./SparkdownAspectRatioLockManager";
import { SparkdownRoutePinsManager } from "./SparkdownRoutePinsManager";
import {
  SparkdownStartingValuesManager,
  type KeptStartingValues,
} from "./SparkdownStartingValuesManager";

const isWebviewHello = (message: unknown) =>
  message != null &&
  typeof message === "object" &&
  Object.keys(message).length === 0;

const sourceCaret = (document: vscode.TextDocument, selection: vscode.Selection): DefinitionPreviewPoint => ({
  uri: document.uri.toString(),
  line: selection.active.line,
  character: selection.active.character,
});

const ROUTE_TOGGLES_STATE_KEY ="sparkdown.gamePreview.routeToggles";

const ROUTE_TAB_STATE_KEY = "sparkdown.gamePreview.routeTab";

export class SparkdownPreviewGamePanelManager {
  private static _instance: SparkdownPreviewGamePanelManager;
  static get instance(): SparkdownPreviewGamePanelManager {
    if (!this._instance) {
      this._instance = new SparkdownPreviewGamePanelManager();
    }
    return this._instance;
  }

  protected _panel?: WebviewPanel;
  get panel() {
    return this._panel;
  }

  get document(): vscode.TextDocument | undefined {
    const uri = this._selected?.uri;
    if (!uri) {
      return undefined;
    }
    return vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri);
  }

  _hovering = false;
  get hovering() {
    return this._hovering;
  }

  _connected = false;
  get connected() {
    return this._connected;
  }

  protected _workspaceFilesReading?: ReturnType<typeof getWorkspaceFiles>;

  protected _workspaceFilesStale = false;

  protected _initializations = 0;

  _fileWatchersRegistered = false;

  _connection = new Connection({
    onSend: (msg) => {
      this._panel?.webview.postMessage(msg);
    },
    onReceive: async () => undefined,
  });
  get connection() {
    return this._connection;
  }

  protected _messagesBeforeSession: NotificationMessage[] | undefined = [];

  protected _sessionStarts = 0;

  takeMessagesBeforeSession(): NotificationMessage[] {
    const messages = this._messagesBeforeSession ?? [];
    this._messagesBeforeSession = undefined;
    return messages;
  }

  notifyEndedDebugSession() {
    if (!this._gameRunning) {
      this._messagesBeforeSession ??= [];
    }
  }

  protected async startDebugSession() {
    this._sessionStarts += 1;
    const start = this._sessionStarts;
    let started: boolean | undefined;
    try {
      started = await vscode.commands.executeCommand<boolean>(
        "sparkdown.debugGame",
      );
    } finally {
      if (!started && start === this._sessionStarts) {
        this._messagesBeforeSession = this._gameRunning ? undefined : [];
      }
    }
  }

  protected _viewType = "sparkdown-preview-game";

  protected _panelTitle = "Game Preview";

  protected _panelTitles = new Set([this._panelTitle, "Synth Preview"]);

  protected showInspectorTitle(type: string | null) {
    if (this._panel) this._panel.title = type === "synth" ? "Synth Preview" : this._panelTitle;
  }

  protected _viewColumn = ViewColumn.Two;

  protected _selected?: {
    uri: string;
    version: number;
  };

  protected _listeners = new Set<(message: any) => void>();

  protected _gameRunning = false;
  protected _explicitDefinitions: QueuedDefinitionPoint<TypedDefinitionPoint>[] = [];
  protected _sourceGenerations = new DefinitionSourceGenerations();
  protected _lastSourceCaret?: DefinitionPreviewPoint;

  notifyDefinitionPreview() {
    const game = vscode.workspace.getConfiguration("sparkdown.game");
    const active = vscode.window.activeTextEditor;
    const editor = active?.document.languageId === "sparkdown" ? active
      : this._lastSourceCaret ? undefined
        : vscode.window.visibleTextEditors?.find(({ document }) => document.languageId === "sparkdown");
    const caret = editor
      ? sourceCaret(editor.document, editor.selection)
      : this._lastSourceCaret;
    if (editor && editor === active) this._lastSourceCaret = caret;
    const panel = this._panel;
    if (!panel) return;
    const visible = panel.visible;
    panel.webview.postMessage(ConfigureDefinitionPreview.notification({
      visible,
      followsCursor: game.get<boolean>(FOLLOWS_CURSOR_SETTING) !== false,
      playInspectorAudio: game.get<boolean>(PLAY_INSPECTOR_AUDIO_SETTING) !== false,
      ...(caret ? { caret } : {}),
    }));
    if (visible && this._connected && !this._gameRunning) {
      const queued = currentQueuedDefinitionPoints(this._explicitDefinitions, this._sourceGenerations);
      this._explicitDefinitions = [];
      for (const point of queued) panel.webview.postMessage(EditDefinitionInPreview.notification(point));
    }
  }

  auditionDefinition(params: AuditionDefinitionParams) {
    const panel = this._panel;
    if (!panel || !this._connected || this._gameRunning) return;
    panel.webview.postMessage(AuditionDefinition.request(params));
  }

  protected async applyDefinitionEdit(params: ApplyDefinitionEditParams): Promise<{ applied: boolean; version?: number }> {
    const { textDocument, edits } = params;
    const document = vscode.workspace.textDocuments.find(
      (candidate) => candidate.uri.toString() === textDocument.uri,
    );
    if (!document || document.version !== textDocument.version) return { applied: false };
    const edit = new vscode.WorkspaceEdit();
    edit.set(document.uri, edits.map(({ range, newText }) => new vscode.TextEdit(
      new vscode.Range(
        new vscode.Position(range.start.line, range.start.character),
        new vscode.Position(range.end.line, range.end.character),
      ),
      newText,
    )));
    const applied = await vscode.workspace.applyEdit(edit);
    return applied ? { applied, version: document.version } : { applied };
  }

  protected _onDidDisposePanel = new vscode.EventEmitter<void>();
  readonly onDidDisposePanel = this._onDidDisposePanel.event;

  protected _onDidConnectPanel = new vscode.EventEmitter<void>();
  readonly onDidConnectPanel = this._onDidConnectPanel.event;

  get canPreviewCompletions() {
    return this._panel != null && this._connected && !this._gameRunning;
  }

  protected _startFrom?: {
    file: string;
    line: number;
  };

  constructor() {
    SparkdownRoutePinsManager.instance.onDidChangeChoices((choices) =>
      this.sendRouteChoices(choices),
    );
    SparkdownStartingValuesManager.instance.onDidChangeValues((kept) =>
      this.sendStartingValues(kept),
    );
  }

  protected sendRouteChoices(
    choices = SparkdownRoutePinsManager.instance.choices,
  ) {
    this._panel?.webview.postMessage(
      SetRoutePinsMessage.type.request({
        ...choices,
        followPlayed: previewFollowsPlayed(),
      }),
    );
  }

  protected sendStartingValues({
    values,
    played,
  }: KeptStartingValues = SparkdownStartingValuesManager.instance) {
    this._panel?.webview.postMessage(
      SetStartingValuesMessage.type.request({ values, played }),
    );
  }

  protected sendStartingDisplayMode() {
    this._panel?.webview.postMessage(startingDisplayModeRequest());
  }

  protected sendAspectRatioLock() {
    const request = SparkdownAspectRatioLockManager.instance.resizeRequest();
    if (request) {
      this._panel?.webview.postMessage(request);
    }
    return request != null;
  }

  notifyChangedColorTheme() {
    this._panel?.webview.postMessage(simulatedColorSchemeRequest());
  }

  protected _systemReducesMotion = false;

  protected _beatPlaybackSent: { autoPlayBeats?: boolean; playAudio?: boolean } =
    {};

  notifyChangedMotion() {
    const request = autoPlayBeatsRequest(this._systemReducesMotion);
    if (request.params.enabled !== this._beatPlaybackSent.autoPlayBeats) {
      this._beatPlaybackSent.autoPlayBeats = request.params.enabled;
      this._panel?.webview.postMessage(request);
    }
    this._panel?.webview.postMessage(
      previewSettingsNotification(this._systemReducesMotion),
    );
  }

  protected sendBeatPlayback() {
    this.notifyChangedMotion();
    const request = playAudioRequest();
    if (request.params.enabled !== this._beatPlaybackSent.playAudio) {
      this._beatPlaybackSent.playAudio = request.params.enabled;
      this._panel?.webview.postMessage(request);
    }
  }

  replayBeat() {
    this._panel?.webview.postMessage(playBeatRequest());
  }

  protected async answerRequest<M extends string, P, R>(
    type: MessageProtocolRequestType<M, P, R>,
    id: string | number,
    answer: () => Promise<R>,
  ) {
    try {
      this.sendResponse(type, id, await answer());
    } catch (e) {
      this._panel?.webview.postMessage(
        type.error(id, {
          code: INTERNAL_ERROR,
          message: e instanceof Error ? e.message : String(e),
        }),
      );
    }
  }

  async showPanel(
    context: vscode.ExtensionContext,
    document: vscode.TextDocument | undefined,
    explicitDefinition?: TypedDefinitionPoint,
  ) {
    if (explicitDefinition && this._gameRunning) return;
    if (!explicitDefinition) this._explicitDefinitions = [];
    else this._explicitDefinitions = queueDefinitionPoint(this._explicitDefinitions, explicitDefinition.sourceVersion == null && document
      ? { ...explicitDefinition, sourceVersion: document.version }
      : explicitDefinition, this._sourceGenerations);
    if (this._panel) {
      const viewColumn = this._viewColumn;
      this._panel.reveal(viewColumn, !!explicitDefinition);
      this.notifyDefinitionPreview();
    } else {
      const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (activeTab && this._panelTitles.has(activeTab.label)) {
        vscode.window.tabGroups.close(activeTab);
      }
      return this.createPanel(context, document);
    }
  }

  protected async createPanel(
    context: vscode.ExtensionContext,
    document: vscode.TextDocument | undefined,
  ) {
    const viewType = this._viewType;
    const panelTitle = this._panelTitle;
    const viewColumn = this._viewColumn;
    const panel = window.createWebviewPanel(viewType, panelTitle, {
      viewColumn,
      preserveFocus: this._explicitDefinitions.length > 0,
    }, {
      enableScripts: true,
      retainContextWhenHidden: true,
      enableCommandUris: true,
    });
    return this.initializePanel(panel, context, document);
  }

  async initializePanel(
    panel: WebviewPanel,
    context: vscode.ExtensionContext,
    document: vscode.TextDocument | undefined,
    canvasHeight?: number,
  ) {
    this._panel = panel;
    this.showInspectorTitle(null);
    panel.iconPath = {
      light: vscode.Uri.joinPath(context.extensionUri, "icon-lang.png"),
      dark: vscode.Uri.joinPath(context.extensionUri, "icon-lang.png"),
    };
    panel.onDidDispose(() => {
      this._connection.receive(
        GameExitedMessage.type.notification({ reason: "quit" }),
      );
      this._panel = undefined;
      this._connected = false;
      this._explicitDefinitions = [];
      this._gameRunning = false;
      this._messagesBeforeSession = [];
      this._initializations += 1;
      this._onDidDisposePanel.fire();
    });
    panel.onDidChangeViewState(() => this.notifyDefinitionPreview());
    this.registerFileWatchers();
    this.readWorkspaceFiles();
    panel.webview.html = this.getWebviewContent(panel.webview, context);
    panel.webview.onDidReceiveMessage(async (message) => {
      if (ApplyDefinitionEdit.isRequest(message)) {
        await this.answerRequest(ApplyDefinitionEdit, message.id, () => this.applyDefinitionEdit(message.params));
        return;
      }
      if (ChangePreviewSetting.isNotification(message)) {
        await changePreviewSetting(message.params);
        return;
      }
      if (GameAspectRatioLockedMessage.type.isNotification(message)) {
        await SparkdownAspectRatioLockManager.instance.change(
          message.params.aspectRatio,
        );
        return;
      }
      if (OpenPreviewSettings.isNotification(message)) {
        await openPreviewSettings();
        return;
      }
      if (ShowingDefinitionInspector.isNotification(message)) {
        this.showInspectorTitle(message.params.type);
        return;
      }
      if (isWebviewHello(message)) {
        this._initializations += 1;
        this.showInspectorTitle(null);
        panel.webview.postMessage({});
      }
      if (isSystemMotionReport(message)) {
        this._systemReducesMotion = message.systemReducesMotion;
        this.notifyChangedMotion();
        return;
      }
      if (
        ConnectedPreviewMessage.type.isNotification(message) &&
        message.params.type === "game"
      ) {
        this._connected = false;
        this.sendRequest(SetRouteTogglesMessage.type, {
          toggles: context.globalState.get<RouteTogglesParams>(
            ROUTE_TOGGLES_STATE_KEY,
            {},
          ),
          tab: context.globalState.get<DidChangeRouteTogglesParams["tab"]>(
            ROUTE_TAB_STATE_KEY,
          ),
        }).catch(console.error);
        this.sendRouteChoices();
        this.sendStartingValues();
        this.sendStartingDisplayMode();
        const locked = this.sendAspectRatioLock();
        this.notifyChangedColorTheme();
        this._beatPlaybackSent = {};
        this.sendBeatPlayback();
        try {
          await this.connectAndInitializeWebview(
            document,
            locked ? undefined : canvasHeight,
          );
        } catch (e) {
          const reason =
            e instanceof Error ? e.message : (e as any)?.message ?? String(e);
          console.error("Game Preview could not start", e);
          vscode.window.showErrorMessage(
            `Game Preview could not start: ${reason}`,
          );
        }
      }
      if (DidChangeRouteTogglesMessage.type.isNotification(message)) {
        context.globalState.update(
          ROUTE_TOGGLES_STATE_KEY,
          message.params.toggles,
        );
        if (message.params.tab) {
          context.globalState.update(ROUTE_TAB_STATE_KEY, message.params.tab);
        }
      }
      if (ChangeRoutePinsMessage.type.isRequest(message)) {
        await this.answerRequest(
          ChangeRoutePinsMessage.type,
          message.id,
          () => SparkdownRoutePinsManager.instance.change(message.params),
        );
      }
      if (ChangeStartingValuesMessage.type.isRequest(message)) {
        await this.answerRequest(
          ChangeStartingValuesMessage.type,
          message.id,
          async () => {
            await SparkdownStartingValuesManager.instance.change(
              message.params,
            );
            return {};
          },
        );
      }
      if (RecordPlayedValuesMessage.type.isRequest(message)) {
        await this.answerRequest(
          RecordPlayedValuesMessage.type,
          message.id,
          async () => {
            await SparkdownStartingValuesManager.instance.recordPlayed(
              message.params.played,
            );
            return {};
          },
        );
      }
      if (ListSavesMessage.type.isRequest(message)) {
        await this.answerRequest(
          ListSavesMessage.type,
          message.id,
          async () => ({
            saves: await SparkdownPreviewSavesManager.instance.list(),
          }),
        );
      }
      if (WriteSaveMessage.type.isRequest(message)) {
        await this.answerRequest(WriteSaveMessage.type, message.id, async () => {
          await SparkdownPreviewSavesManager.instance.write(
            message.params.save,
          );
          return {};
        });
      }
      if (RenameSaveMessage.type.isRequest(message)) {
        const { id, name } = message.params;
        await this.answerRequest(
          RenameSaveMessage.type,
          message.id,
          async () => {
            await SparkdownPreviewSavesManager.instance.rename(id, name);
            return {};
          },
        );
      }
      if (DeleteSavesMessage.type.isRequest(message)) {
        await this.answerRequest(
          DeleteSavesMessage.type,
          message.id,
          async () => {
            await SparkdownPreviewSavesManager.instance.delete(
              message.params.ids,
            );
            return {};
          },
        );
      }
      if (ShowDocumentMessage.type.isRequest(message)) {
        const { uri, selection, takeFocus } = message.params;
        let success = false;
        try {
          const doc = await vscode.workspace.openTextDocument(getUri(uri));
          const shown = getEditor(doc.uri);
          const editor = await vscode.window.showTextDocument(doc, {
            viewColumn: shown?.viewColumn,
            preserveFocus: takeFocus === false,
          });
          if (selection) {
            const range = getClientRange(selection);
            setEditorSelections(editor, [new vscode.Selection(range.start, range.end)]);
            editor.revealRange(
              range,
              vscode.TextEditorRevealType.InCenterIfOutsideViewport,
            );
          }
          success = true;
        } catch (e) {
          console.error(e);
        }
        this.sendResponse(ShowDocumentMessage.type, message.id, { success });
      }
      if (ExecuteCommandMessage.type.isRequest(message)) {
        const params = message.params;
        const result = await executeLanguageCommand(params);
        this.sendResponse(
          ExecuteCommandMessage.type,
          message.id,
          result ?? null,
        );
      }
      if (HoveredOnPreviewMessage.type.isNotification(message)) {
        if (message.params.type === "game") {
          this._hovering = true;
        }
      }
      if (HoveredOffPreviewMessage.type.isNotification(message)) {
        if (message.params.type === "game") {
          this._hovering = false;
        }
      }
      if (ScrolledPreviewMessage.type.isNotification(message)) {
        if (message.params.type === "game") {
          const documentUri = getUri(message.params.textDocument.uri);
          const range = getClientRange(message.params.visibleRange);
          const cfg = getSparkdownPreviewConfig(documentUri);
          const syncedWithCursor = cfg.game_preview_synchronized_with_cursor;
          if (syncedWithCursor) {
            const editor = getEditor(documentUri);
            if (editor) {
              editor.revealRange(range, vscode.TextEditorRevealType.AtTop);
            }
          }
        }
      }
      if (SelectedPreviewMessage.type.isNotification(message)) {
        if (message.params.type === "game") {
          if (message.params.userEvent && !message.params.docChanged) {
            const documentUri = getUri(message.params.textDocument.uri);
            const range = getClientRange(message.params.selectedRange);
            let editor = getEditor(documentUri);
            if (editor === undefined) {
              const doc = await vscode.workspace.openTextDocument(documentUri);
              editor = await vscode.window.showTextDocument(doc);
            } else {
              await vscode.window.showTextDocument(
                editor.document,
                editor.viewColumn,
                false,
              );
            }
            setEditorSelections(editor, [new vscode.Selection(range.start, range.end)]);
            editor.revealRange(
              range,
              vscode.TextEditorRevealType.InCenterIfOutsideViewport,
            );
          }
        }
      }
      if (GameStartedMessage.type.isNotification(message)) {
        this._gameRunning = true;
        this._explicitDefinitions = [];
        this.sendStartingDisplayMode();
        this.notifyChangedColorTheme();
        if (vscode.debug.activeDebugSession) {
          this._messagesBeforeSession = undefined;
        } else {
          this.startDebugSession().catch(console.error);
        }
      }
      if (
        GameToggledConsoleMessage.type.isNotification(message) &&
        message.params.open
      ) {
        vscode.commands.executeCommand("workbench.debug.action.focusRepl");
      }
      if (
        GameExecutedMessage.type.isNotification(message) ||
        GameRolledMessage.type.isNotification(message) ||
        GameSteppedMessage.type.isNotification(message)
      ) {
        const history = message.params.history;
        if (history) {
          SparkdownDebugManager.instance?.setCanSkipForward(
            history.skipForwardRefusal === null,
          );
        }
      }
      if (GameExitedMessage.type.isNotification(message)) {
        this._gameRunning = false;
        this._messagesBeforeSession ??= [];
        SparkdownDebugManager.instance?.setCanSkipForward(false);
      }
      if (GameWorkerRestartedMessage.type.isNotification(message)) {
        const { location } = message.params;
        const showLine = "Show Line";
        vscode.window
          .showWarningMessage(
            message.params.message,
            ...(location ? [showLine] : []),
          )
          .then(async (choice) => {
            if (choice !== showLine || !location) {
              return;
            }
            const doc = await vscode.workspace.openTextDocument(
              getUri(location.uri),
            );
            const editor = await vscode.window.showTextDocument(doc);
            const range = getClientRange(location.range);
            setEditorSelections(editor, [new vscode.Selection(range.start, range.end)]);
            editor.revealRange(
              range,
              vscode.TextEditorRevealType.InCenterIfOutsideViewport,
            );
          });
      }
      if (message) {
        for (const listener of this._listeners) {
          listener(message);
        }
        if (this._messagesBeforeSession && isConsoleMessage(message)) {
          this._messagesBeforeSession.push(message);
        } else {
          this._connection.receive(message);
        }
      }
    });
  }

  async connectAndInitializeWebview(
    document: vscode.TextDocument | undefined,
    canvasHeight?: number,
  ) {
    const editor = document ? getEditor(document.uri) : undefined;
    const sparkdownConfig = vscode.workspace.getConfiguration("sparkdown");
    const settings = JSON.parse(JSON.stringify(sparkdownConfig));

    const initialization = ++this._initializations;
    const overtaken = () => initialization !== this._initializations;
    this.registerFileWatchers();
    const reading =
      this._workspaceFilesReading && !this._workspaceFilesStale
        ? this._workspaceFilesReading
        : getWorkspaceFiles();
    this._workspaceFilesReading = undefined;
    const files = await reading;
    if (overtaken()) {
      return;
    }
    await this.sendRequest(ConnectMessage.type, {});
    if (overtaken()) {
      return;
    }
    await this.sendRequest(InitializeMessage.type, {
      initializationOptions: {
        settings,
        files: Object.values(files).map((file) => ({
          ...file,
          src: file.src ?? this.getWebviewSrc(file.uri),
        })),
        definitions: {
          optionals: DEFAULT_OPTIONAL_DEFINITIONS,
          schemas: DEFAULT_SCHEMA_DEFINITIONS,
          descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
        },
        skipValidation: true,
        uri: document?.uri.toString(),
        ...(editor ? this.getGameConfiguration(editor) : {}),
      },
      capabilities: {},
      rootUri: null,
      processId: 0,
    });
    if (overtaken()) {
      return;
    }
    for (const openDocument of vscode.workspace.textDocuments) {
      this.notifyOpenedTextDocument(openDocument);
    }
    if (canvasHeight != null) {
      await this.sendRequest(ResizeGameMessage.type, {
        height: canvasHeight,
      });
      if (overtaken()) {
        return;
      }
    }
    this._connected = true;
    this.notifyDefinitionPreview();
    this._onDidConnectPanel.fire();
  }

  protected registerFileWatchers() {
    if (this._fileWatchersRegistered) {
      return;
    }
    this._fileWatchersRegistered = true;
    const notify = (type: FileChangeType, fileUri: vscode.Uri) => {
      this._workspaceFilesStale = true;
      const uri = fileUri.toString();
      if (type === FileChangeType.Deleted ||
          !vscode.workspace.textDocuments.some((document) => document.uri.toString() === uri)) {
        this._sourceGenerations.replace(uri);
      }
      this.sendNotification(DidChangeWatchedFilesMessage.type, {
        changes: [{ type, uri: fileUri.toString() }],
      });
    };
    for (const fileWatcher of getWorkspaceFileWatchers()) {
      fileWatcher.onDidCreate((fileUri) =>
        notify(FileChangeType.Created, fileUri),
      );
      fileWatcher.onDidChange((fileUri) =>
        notify(FileChangeType.Changed, fileUri),
      );
      fileWatcher.onDidDelete((fileUri) =>
        notify(FileChangeType.Deleted, fileUri),
      );
    }
  }

  protected readWorkspaceFiles() {
    this._workspaceFilesStale = false;
    const reading = getWorkspaceFiles();
    reading.catch(() => {});
    this._workspaceFilesReading = reading;
  }

  protected getWebviewSrc(uri: string) {
    return this._panel?.webview.asWebviewUri(vscode.Uri.parse(uri)).toString();
  }

  getGameConfiguration(editor: vscode.TextEditor) {
    const startFrom = {
      file: editor.document.uri.toString(),
      line: editor.selection.active.line ?? 0,
    };
    return {
      workspace: this.getWorkspace(editor.document.uri),
      startFrom,
      startingValues: SparkdownStartingValuesManager.instance.values,
    };
  }

  async notifyChangedActiveEditor(editor: vscode.TextEditor) {
    const document = editor.document;
    if (document.languageId !== "sparkdown") return;
    this._lastSourceCaret = sourceCaret(document, editor.selection);
    if (this._connected && this._panel?.visible && !this._gameRunning &&
        vscode.workspace.getConfiguration("sparkdown.game", document.uri)
          .get<boolean>(FOLLOWS_CURSOR_SETTING) !== false) {
      await this.notifySelectedEditor(document, editor.selection, true, editor);
    }
  }

  notifyOpenedTextDocument(document: vscode.TextDocument) {
    if (!this.isProjectScript(document)) {
      return;
    }
    this.sendNotification(DidOpenTextDocumentMessage.type, {
      textDocument: {
        uri: document.uri.toString(),
        languageId: document.languageId,
        version: document.version,
        text: document.getText(),
      },
    });
  }

  notifyClosedTextDocument(document: vscode.TextDocument) {
    const uri = document.uri.toString();
    if (this._lastSourceCaret?.uri === uri) this._lastSourceCaret = undefined;
    this._sourceGenerations.replace(uri);
    if (!this.isProjectScript(document)) {
      return;
    }
    this.sendNotification(DidCloseTextDocumentMessage.type, {
      textDocument: { uri },
    });
  }

  protected isProjectScript(document: vscode.TextDocument) {
    return (
      document.languageId === "sparkdown" &&
      vscode.workspace.getWorkspaceFolder(document.uri) !== undefined
    );
  }

  notifyChangedTextDocument(
    document: vscode.TextDocument,
    changes: readonly vscode.TextDocumentContentChangeEvent[],
    acceptsCompletion = false,
  ) {
    if (!changes.length || !this.isProjectScript(document)) {
      return;
    }
    const textDocument = {
      uri: document.uri.toString(),
      version: document.version,
    };
    const contentChanges = changes.map((c) => ({
      range: getServerRange(c.range),
      text: c.text,
    }));
    this._explicitDefinitions = advanceQueuedDefinitionPoints(this._explicitDefinitions, textDocument, contentChanges);
    this.sendNotification(DidChangeTextDocumentMessage.type, {
      textDocument,
      contentChanges,
      ...(acceptsCompletion ? { acceptsCompletion } : {}),
    });
  }

  notifyConfiguredWorkspace() {
    const sparkdownConfig = vscode.workspace.getConfiguration("sparkdown");
    const settings = JSON.parse(JSON.stringify(sparkdownConfig));
    this.sendNotification(DidChangeConfigurationMessage.type, {
      settings,
    });
    this.sendStartingDisplayMode();
    this.sendAspectRatioLock();
    this.sendBeatPlayback();
    this.sendRouteChoices();
    this.notifyDefinitionPreview();
  }

  async notifySelectedEditor(
    document: vscode.TextDocument,
    selectedRange: vscode.Selection,
    userEvent: boolean,
    editor: vscode.TextEditor,
  ) {
    if (editor === vscode.window.activeTextEditor) {
      this._lastSourceCaret = sourceCaret(document, selectedRange);
    }
    this.sendNotification(DidSelectTextDocumentMessage.type, {
      textDocument: { uri: document.uri.toString() },
      selectedRange: getServerRange(selectedRange),
      caret: { line: selectedRange.active.line, character: selectedRange.active.character },
      userEvent,
      docChanged:
        this._selected?.uri === document.uri.toString() &&
        this._selected.version != document.version,
    });
    this.sendNotification(SelectedEditorMessage.type, {
      textDocument: { uri: document.uri.toString() },
      selectedRange: getServerRange(selectedRange),
      userEvent,
      docChanged:
        this._selected?.uri === document.uri.toString() &&
        this._selected.version != document.version,
    });
    this._selected = {
      uri: document.uri.toString(),
      version: document.version,
    };
  }

  notifyPreviewCompletion(params: PreviewCompletionParams) {
    this.sendNotification(PreviewCompletionMessage.type, params);
  }

  notifyScrolledEditor(document: vscode.TextDocument, range: vscode.Range) {
    this.sendNotification(ScrolledEditorMessage.type, {
      textDocument: { uri: document.uri.toString() },
      visibleRange: getServerRange(range),
      target: "element",
    });
  }

  getWorkspace(uri: vscode.Uri | undefined) {
    if (!uri) {
      return undefined;
    }
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
    if (!workspaceFolder) {
      return undefined;
    }
    return workspaceFolder.uri.toString();
  }

  protected sendNotification<M extends string, P>(
    type: MessageProtocolNotificationType<M, P>,
    params: P,
  ): void {
    const notification = type.notification(params);
    this._panel?.webview.postMessage(notification);
  }

  protected async sendRequest<M extends string, P, R>(
    type: MessageProtocolRequestType<M, P, R>,
    params: P,
  ): Promise<R> {
    const request = type.request(params);
    return new Promise<R>((resolve, reject) => {
      const onResponse = (message: any) => {
        if (message) {
          if (message.method === request.method && message.id === request.id) {
            if (message.error !== undefined) {
              reject({ data: message.method, ...message.error });
              this._listeners.delete(onResponse);
            } else if (message.result !== undefined) {
              resolve(message.result);
              this._listeners.delete(onResponse);
            }
          }
        }
      };
      this._listeners.add(onResponse);
      this._panel?.webview.postMessage(request);
    });
  }

  protected sendResponse<M extends string, P, R>(
    type: MessageProtocolRequestType<M, P, R>,
    id: string | number,
    result: R,
  ): void {
    const response = type.response(id, result);
    this._panel?.webview.postMessage(response);
  }

  protected getWebviewContent(
    webview: vscode.Webview,
    context: vscode.ExtensionContext,
  ) {
    const jsMainUri = getWebviewUri(webview, context.extensionUri, [
      "out",
      "webviews",
      "game-webview.js",
    ]);
    const fontFamilyMono = "Courier Prime";
    const fontFormatMono = "truetype";
    const fontPathMono = getWebviewUri(webview, context.extensionUri, [
      "out",
      "data",
      "courier-prime.ttf",
    ]);
    const fontPathMonoBold = getWebviewUri(webview, context.extensionUri, [
      "out",
      "data",
      "courier-prime-bold.ttf",
    ]);
    const fontPathMonoItalic = getWebviewUri(webview, context.extensionUri, [
      "out",
      "data",
      "courier-prime-italic.ttf",
    ]);
    const fontPathMonoBoldItalic = getWebviewUri(
      webview,
      context.extensionUri,
      ["out", "data", "courier-prime-bold-italic.ttf"],
    );
    const fontFamilyEmoji = "Noto Color Emoji";
    const fontFormatEmoji = "truetype";
    const fontPathEmoji = getWebviewUri(webview, context.extensionUri, [
      "out",
      "data",
      "noto-color-emoji.ttf",
    ]);
    const styleNonce = getNonce();
    const scriptNonce = getNonce();
    return `
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; media-src ${webview.cspSource}; img-src ${webview.cspSource} https: data: blob: ; script-src 'nonce-${scriptNonce}' 'wasm-unsafe-eval'; worker-src blob:;">
          <title>Spark Game</title>
          <style nonce="${styleNonce}">
            @font-face {
              font-family: "${fontFamilyMono}";
              font-weight: 400;
              font-display: block;
              src: url("${fontPathMono}") format("${fontFormatMono}");
            }
            @font-face {
              font-family: "${fontFamilyMono}";
              font-weight: 700;
              font-display: block;
              src: url("${fontPathMonoBold}") format("${fontFormatMono}");
            }
            @font-face {
              font-family: "${fontFamilyMono}";
              font-style: italic;
              font-weight: 400;
              font-display: block;
              src: url("${fontPathMonoItalic}") format("${fontFormatMono}");
            }
            @font-face {
              font-family: "${fontFamilyMono}";
              font-style: italic;
              font-weight: 700;
              font-display: block;
              src: url("${fontPathMonoBoldItalic}") format("${fontFormatMono}");
            }
            @font-face {
              font-family: "${fontFamilyEmoji}";
              font-style: normal;
              font-weight: normal;
              font-display: swap;
              src: url("${fontPathEmoji}") format("${fontFormatEmoji}");
            }

            html {
              padding: 0;
              margin: 0;
              overflow-y: hidden;
              overflow-x: hidden;
              min-height: 100%;
              position: relative;
            }

            body {
              position: absolute;
              inset: 0;
              padding: 0;
              margin: 0;
              display: flex;
              flex-direction: column;
              font-family: var(--vscode-font-family);
              font-size: 12px;
              color: var(--vscode-foreground);
              background-color: var(--vscode-editor-background);
            }

            body > spark-web-player {
              --swp-background-color: var(--vscode-editor-background);
              --swp-run-color: var(--vscode-debugIcon-startForeground, #89d185);
              --swp-stop-color: var(--vscode-debugIcon-stopForeground, var(--swp-error-color));
              --swp-toolbar-border-color: var(--vscode-panel-border, rgba(255, 255, 255, 0.15));
              --swp-toolbar-button-hover-color: var(--vscode-toolbar-hoverBackground, color-mix(in srgb, var(--vscode-foreground) 12%, transparent));
              --swp-toolbar-button-active-color: var(--vscode-toolbar-activeBackground, color-mix(in srgb, var(--vscode-foreground) 18%, transparent));
              --swp-focus-color: var(--vscode-focusBorder, var(--swp-accent-color));
              --ink: var(--vscode-foreground);
              --muted: var(--vscode-descriptionForeground);
              --tab-ink: var(--ink);
              --tab-muted: var(--muted);
              --panel: var(--vscode-editor-background);
              --edge: var(--vscode-panel-border, var(--vscode-widget-border));
              --tint: var(--vscode-list-inactiveSelectionBackground, var(--swp-toolbar-button-active-color));
              --control-hover: var(--swp-toolbar-button-hover-color);
              --accent: var(--vscode-focusBorder);
              --accent-ink: var(--vscode-button-foreground, var(--vscode-editor-background));
              --field-edge: var(--vscode-input-border, var(--edge));
              --error: var(--vscode-errorForeground);
              --warning: var(--vscode-editorWarning-foreground);
              --float-shadow: 0 2px 8px var(--vscode-widget-shadow);
              --control-radius: 4px;
              --radius: 6px;
              --tab-height: 35px;
              --tab-padding-x: 12px;
              --tab-gap: 6px;
              --tab-font-size: var(--vscode-font-size);
              --panel-head-height: 35px;
              --panel-head-padding-x: 8px;
              --panel-head-gap: 4px;
              --list-row-compact-height: 22px;
              --list-row-compact-padding-x: 8px;
              --list-row-compact-padding-y: 0px;
              --list-row-compact-gap: 6px;
              --list-row-compact-font-size: var(--vscode-font-size);
              --list-row-compact-description-font-size: var(--vscode-font-size);
              --control-size: 22px;
              --popover-width: 320px;
              --swp-toolbar-color: var(--ink);
              --swp-route-field-background-color: var(--vscode-input-background);
              --swp-route-field-border-color: var(--vscode-input-border, var(--edge));
            }

            spark-web-player {
              opacity: 0;
            }

            body.ready spark-web-player {
              opacity: 1;
              transition: 0.25s opacity;
            }

            body > .preview-loading {
              position: absolute;
              top: 0;
              left: 0;
              right: 0;
              height: 2px;
              overflow: hidden;
              pointer-events: none;
            }

            body > .preview-loading::before {
              content: "";
              position: absolute;
              inset: 0;
              background-color: var(--vscode-progressBar-background);
              transform-origin: left;
              animation: loading-sweep 2.5s cubic-bezier(0.37, 0, 0.63, 1) infinite;
            }

            @keyframes loading-sweep {
              0% {
                transform: translateX(-50%) scaleX(0.5);
              }
              75%,
              100% {
                transform: translateX(100%) scaleX(0.5);
              }
            }

            body.ready > .preview-loading {
              display: none;
            }
          </style>
        </head>
        <body>
          <div class="preview-loading" role="progressbar" aria-busy="true" aria-label="Loading Game Preview"></div>
          <spark-web-player toolbar run-button replay-button placeholders></spark-web-player>
          <script type="module" nonce="${scriptNonce}" src="${jsMainUri}"></script>
        </body>
      </html>
    `;
  }
}
