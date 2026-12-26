import type { PreviewPlayMode } from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import { SetStartingDisplayModeMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetStartingDisplayModeMessage";
import * as vscode from "vscode";

export const PREVIEW_STARTING_MODE_SETTING = "previewStartingMode";

export const previewStartingMode = (): PreviewPlayMode =>
  vscode.workspace
    .getConfiguration("sparkdown.game")
    .get<PreviewPlayMode>(PREVIEW_STARTING_MODE_SETTING) ===
  "interactiveFiction"
    ? "interactiveFiction"
    : "visualNovel";

export const startingDisplayModeRequest = () =>
  SetStartingDisplayModeMessage.type.request({
    mode:
      previewStartingMode() === "interactiveFiction" ? "textstream" : "textbox",
  });
