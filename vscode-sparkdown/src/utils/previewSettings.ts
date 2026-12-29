import {
  ConfigurePreviewSettings,
  type PreviewSettingChange,
} from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import * as vscode from "vscode";
import {
  AUTO_PLAY_BEATS_SETTING,
  autoPlayHeldOff,
  FOLLOWS_CURSOR_SETTING,
  PLAY_AUDIO_SETTING,
} from "./previewBeatPlayback";
import {
  PREVIEW_STARTING_MODE_SETTING,
  previewStartingMode,
} from "./previewStartingMode";

export const FOLLOWS_PLAYED_SETTING = "previewFollowsPlayed";

export const PLAY_INSPECTOR_AUDIO_SETTING = "previewPlayInspectorAudio";

const PREVIEW_SETTINGS_QUERY = "@ext:impowergames.sparkdown preview";

const SETTING_KEYS: Record<PreviewSettingChange["setting"], string> = {
  followsCursor: FOLLOWS_CURSOR_SETTING,
  followsPlayed: FOLLOWS_PLAYED_SETTING,
  autoPlayBeats: AUTO_PLAY_BEATS_SETTING,
  playAudio: PLAY_AUDIO_SETTING,
  playInspectorAudio: PLAY_INSPECTOR_AUDIO_SETTING,
  startingMode: PREVIEW_STARTING_MODE_SETTING,
};

export const previewFollowsPlayed = () =>
  vscode.workspace
    .getConfiguration("sparkdown.game")
    .get<boolean>(FOLLOWS_PLAYED_SETTING) !== false;

export const previewSettingsNotification = (systemReducesMotion: boolean) => {
  const game = vscode.workspace.getConfiguration("sparkdown.game");
  return ConfigurePreviewSettings.notification({
    followsCursor: game.get<boolean>(FOLLOWS_CURSOR_SETTING) !== false,
    followsPlayed: previewFollowsPlayed(),
    autoPlayBeats: game.get<boolean>(AUTO_PLAY_BEATS_SETTING) === true,
    playAudio: game.get<boolean>(PLAY_AUDIO_SETTING) === true,
    playInspectorAudio:
      game.get<boolean>(PLAY_INSPECTOR_AUDIO_SETTING) !== false,
    startingMode: previewStartingMode(),
    autoPlayHeldOff: autoPlayHeldOff(systemReducesMotion),
  });
};

export const changePreviewSetting = ({
  setting,
  value,
}: PreviewSettingChange) => {
  const game = vscode.workspace.getConfiguration("sparkdown.game");
  const key = SETTING_KEYS[setting];
  return game.update(
    key,
    value,
    game.inspect(key)?.workspaceValue === undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace,
  );
};

export const openPreviewSettings = () =>
  vscode.commands.executeCommand(
    "workbench.action.openSettings",
    PREVIEW_SETTINGS_QUERY,
  );
