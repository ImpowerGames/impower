import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";

export type PreviewPlayMode = "visualNovel" | "interactiveFiction";

export interface PreviewSettingValues {
  followsCursor: boolean;
  followsPlayed: boolean;
  autoPlayBeats: boolean;
  playAudio: boolean;
  playInspectorAudio: boolean;
  startingMode: PreviewPlayMode;
}

export interface PreviewSettings extends PreviewSettingValues {
  autoPlayHeldOff: boolean;
}

export type PreviewSettingChange = {
  [K in keyof PreviewSettingValues]: {
    setting: K;
    value: PreviewSettingValues[K];
  };
}[keyof PreviewSettingValues];

export const ConfigurePreviewSettings = new MessageProtocolNotificationType<
  "preview/configureSettings",
  PreviewSettings
>("preview/configureSettings");

export const ChangePreviewSetting = new MessageProtocolNotificationType<
  "preview/changeSetting",
  PreviewSettingChange
>("preview/changeSetting");

export const OpenPreviewSettings = new MessageProtocolNotificationType<
  "preview/openSettings",
  Record<string, never>
>("preview/openSettings");
