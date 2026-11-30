import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";

export interface SynthPreviewPoint {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export const ConfigureSynthPreview = new MessageProtocolNotificationType<
  "preview/configureSynth",
  { visible: boolean; followsCursor: boolean; playInspectorAudio: boolean; caret?: SynthPreviewPoint }
>("preview/configureSynth");

export const EditSynthInPreview = new MessageProtocolNotificationType<
  "preview/editSynth",
  SynthPreviewPoint
>("preview/editSynth");

export const ChangePreviewAudioPreference = new MessageProtocolNotificationType<
  "preview/changeAudioPreference",
  { source: "beat" | "inspector"; enabled: boolean }
>("preview/changeAudioPreference");
