/* eslint-disable @typescript-eslint/no-unused-vars */
import * as vscode from "vscode";
import { activateContextService } from "./context/activateContextService";
import { activateDebugger } from "./debugger/activateDebugger";
import { SparkdownAspectRatioLockManager } from "./managers/SparkdownAspectRatioLockManager";
import { SparkdownPreviewSavesManager } from "./managers/SparkdownPreviewSavesManager";
import { SparkdownRoutePinsManager } from "./managers/SparkdownRoutePinsManager";
import { SparkdownStartingValuesManager } from "./managers/SparkdownStartingValuesManager";
import { fileSystemWatcherState } from "./state/fileSystemWatcherState";
import { activateAddAsset } from "./utils/activateAddAsset";
import { activateAutoFormatting } from "./utils/activateAutoFormatting";
import { activateCheatSheetView } from "./utils/activateCheatSheetView";
import { activateCommandView } from "./utils/activateCommandView";
import { activateCompletionPreview } from "./utils/activateCompletionPreview";
import { activateDocumentManager } from "./utils/activateDocumentManager";
import { activateDurationStatus } from "./utils/activateDurationStatus";
import { activateExecutionLineDecorator } from "./utils/activateExecutionLineDecorator";
import { activateFileDecorations } from "./utils/activateFileDecorations";
import { activateFileWatcher } from "./utils/activateFileWatcher";
import { activateInspector } from "./utils/activateInspector";
import { activateLanguageClient } from "./utils/activateLanguageClient";
import { activateOutlineView } from "./utils/activateOutlineView";
import { activatePreviewGamePanel } from "./utils/activatePreviewGamePanel";
import { activatePreviewScreenplayPanel } from "./utils/activatePreviewScreenplayPanel";
import { activateRuntimeDiagnostics } from "./utils/activateRuntimeDiagnostics";
import { activateVirtualDeclarations } from "./utils/activateVirtualDeclarations";
import { activatePortraitNormalization } from "./utils/activatePortraitNormalization";
import { activateSynthValueNudge } from "./utils/activateSynthValueNudge";

export function activate(context: vscode.ExtensionContext) {
  console.log("Sparkdown Activated");
  activateDocumentManager(context);
  activateAutoFormatting(context);
  activateContextService(context);
  activateFileDecorations(context);
  activateOutlineView(context);
  activateCommandView(context);
  activateCheatSheetView(context);
  activateDurationStatus(context);
  activatePreviewScreenplayPanel(context);
  SparkdownRoutePinsManager.instance.activate(context);
  SparkdownStartingValuesManager.instance.activate(context);
  SparkdownPreviewSavesManager.instance.activate(context);
  SparkdownAspectRatioLockManager.instance.activate(context);
  activatePreviewGamePanel(context);
  activateCompletionPreview(context);
  activateExecutionLineDecorator(context);
  activateFileWatcher(context);
  activateLanguageClient(context);
  activateRuntimeDiagnostics(context);
  activateDebugger(context);
  activateVirtualDeclarations(context);
  activateInspector(context);
  activatePortraitNormalization(context);
  activateSynthValueNudge(context);
  activateAddAsset(context);
}

export function deactivate() {
  console.log("Sparkdown Deactivated");
  Object.values(fileSystemWatcherState).forEach((v) => {
    if (v.scriptFilesWatcher) {
      v.scriptFilesWatcher.dispose();
    }
    if (v.outputFilesWatcher) {
      v.outputFilesWatcher.dispose();
    }
  });
}
