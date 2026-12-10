import * as vscode from "vscode";
import { SparkdownPreviewGamePanelManager } from "../managers/SparkdownPreviewGamePanelManager";
import { SparkdownPreviewGamePanelSerializer } from "../managers/SparkdownPreviewGamePanelSerializer";
import { SparkdownRoutePinsManager } from "../managers/SparkdownRoutePinsManager";
import { SparkdownStartingValuesManager } from "../managers/SparkdownStartingValuesManager";
import { definitionEditCommands } from "./definitionEditCommands";
import { getActiveSparkdownDocument } from "./getActiveSparkdownDocument";
import { getEditor } from "./getEditor";
import { getSparkdownPreviewConfig } from "./getSparkdownPreviewConfig";
import { REPLAY_BEAT_COMMAND } from "./previewBeatPlayback";
import { setPreviewStartingMode } from "./previewStartingMode";

const initializeEditCommand = Symbol();

export const activatePreviewGamePanel = async (
  context: vscode.ExtensionContext,
) => {
  context.subscriptions.push(
    vscode.commands.registerCommand("sparkdown.previewGame", () => {
      const uri = getActiveSparkdownDocument();
      const editor = uri ? getEditor(uri) : undefined;
      SparkdownPreviewGamePanelManager.instance.showPanel(
        context,
        editor?.document,
      );
    }),
  );
  for (const { command, type } of definitionEditCommands) {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, (argument?: unknown) => {
        if (argument === initializeEditCommand) return;
        const uri = getActiveSparkdownDocument();
        const editor = uri ? getEditor(uri) : undefined;
        if (!editor || !uri) return;
        return SparkdownPreviewGamePanelManager.instance.showPanel(context, editor.document, {
          type,
          uri: editor.document.uri.toString(),
          line: editor.selection.active.line,
          sourceVersion: editor.document.version,
        });
      }),
    );
  }
  context.subscriptions.push(
    vscode.debug.onDidChangeActiveDebugSession(() =>
      SparkdownPreviewGamePanelManager.instance.notifyDefinitionPreview(),
    ),
  );
  for (const { command } of definitionEditCommands) {
    // workaround(vscode): the first executeCommand of a contributed command awaits its activation event before the handler runs, so the editor selection can change in between (observed in 1.148.0, https://github.com/microsoft/vscode/blob/1.148.0/src/vs/workbench/services/commands/common/commandService.ts).
    void vscode.commands.executeCommand(command, initializeEditCommand);
  }
  context.subscriptions.push(
    vscode.commands.registerCommand("sparkdown.game.playAsVisualNovel", () =>
      setPreviewStartingMode("visualNovel"),
    ),
    vscode.commands.registerCommand(
      "sparkdown.game.playAsInteractiveFiction",
      () => setPreviewStartingMode("interactiveFiction"),
    ),
    vscode.commands.registerCommand(REPLAY_BEAT_COMMAND, () =>
      SparkdownPreviewGamePanelManager.instance.replayBeat(),
    ),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((change) => {
      if (change.affectsConfiguration("sparkdown")) {
        SparkdownPreviewGamePanelManager.instance.notifyConfiguredWorkspace();
      } else if (change.affectsConfiguration("workbench.reduceMotion")) {
        SparkdownPreviewGamePanelManager.instance.notifyChangedMotion();
      }
    }),
  );
  context.subscriptions.push(
    vscode.window.onDidChangeActiveColorTheme(() => {
      SparkdownPreviewGamePanelManager.instance.notifyChangedColorTheme();
    }),
  );
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor?.document.languageId === "sparkdown") {
        setTimeout(() => {
          if (vscode.window.activeTextEditor === editor) {
            SparkdownPreviewGamePanelManager.instance.notifyChangedActiveEditor(editor);
          }
        }, 10);
      }
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((document) => {
      SparkdownPreviewGamePanelManager.instance.notifyOpenedTextDocument(
        document,
      );
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((document) => {
      SparkdownPreviewGamePanelManager.instance.notifyClosedTextDocument(
        document,
      );
    }),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((change) => {
      SparkdownPreviewGamePanelManager.instance.notifyChangedTextDocument(
        change.document,
        change.contentChanges,
      );
      SparkdownRoutePinsManager.instance.moveThroughEdit(change);
      SparkdownStartingValuesManager.instance.moveThroughEdit(change);
    }),
  );
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((change) => {
      const editor = change.textEditor;
      const document = editor.document;
      if (document.languageId === "sparkdown") {
        const config = getSparkdownPreviewConfig(document.uri);
        if (config.game_preview_synchronized_with_cursor) {
          const range = change.selections[0];
          if (range) {
            SparkdownPreviewGamePanelManager.instance.notifySelectedEditor(
              document,
              range,
              change.kind === vscode.TextEditorSelectionChangeKind.Mouse ||
                change.kind === vscode.TextEditorSelectionChangeKind.Keyboard,
              editor,
            );
          }
        }
      }
    }),
  );
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorVisibleRanges((change) => {
      const document = change.textEditor.document;
      if (document.languageId === "sparkdown") {
        const range = change.visibleRanges[0];
        if (range) {
          if (!SparkdownPreviewGamePanelManager.instance.hovering) {
            SparkdownPreviewGamePanelManager.instance.notifyScrolledEditor(
              document,
              range,
            );
          }
        }
      }
    }),
  );
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(
      `sparkdown-preview-game`,
      new SparkdownPreviewGamePanelSerializer(context),
    ),
  );
};
